using System.Security.Cryptography;
using System.Text;
using Microsoft.Extensions.Options;

namespace IoTDeviceManager.Api.Infrastructure;

/// <summary>
/// Encrypts sensitive credentials (MQTT passwords, client certs, MFA secrets) with AES-256-GCM.
/// Stores key version prefix ("enc:v1:{nonce}:{tag}:{cipher}") so key rotation and unreadable
/// credential detection work cleanly without falling back to plaintext or anonymous access.
/// </summary>
public sealed class SecretProtector
{
    private const string Prefix = "enc:";
    private readonly byte[]? _key;
    private readonly string _keyId;

    public bool IsConfigured => _key is { Length: 32 };
    public string KeyId => _keyId;

    public SecretProtector(IOptions<SecurityOptions> options)
    {
        var opts = options.Value;
        _keyId = string.IsNullOrWhiteSpace(opts.CredentialEncryptionKeyId) ? "v1" : opts.CredentialEncryptionKeyId.Trim();
        if (!string.IsNullOrWhiteSpace(opts.CredentialEncryptionKey))
        {
            var raw = opts.CredentialEncryptionKey.Trim();
            try
            {
                var decoded = Convert.FromBase64String(raw);
                if (decoded.Length == 32)
                    _key = decoded;
            }
            catch (FormatException)
            {
                _key = null;
            }
        }
    }

    public string Protect(string plaintext)
    {
        if (string.IsNullOrEmpty(plaintext))
            return string.Empty;

        if (_key is null)
            throw new InvalidOperationException(
                "Credential encryption key is not configured. Set Security__CredentialEncryptionKey to a base64-encoded 32-byte key.");

        var nonce = RandomNumberGenerator.GetBytes(12);
        var plainBytes = Encoding.UTF8.GetBytes(plaintext);
        var cipherBytes = new byte[plainBytes.Length];
        var tag = new byte[16];

        using var aes = new AesGcm(_key, 16);
        aes.Encrypt(nonce, plainBytes, cipherBytes, tag);

        return $"{Prefix}{_keyId}:{Convert.ToBase64String(nonce)}:{Convert.ToBase64String(tag)}:{Convert.ToBase64String(cipherBytes)}";
    }

    public bool TryUnprotect(string? protectedValue, out string plaintext, out string? error)
    {
        plaintext = string.Empty;
        error = null;

        if (string.IsNullOrEmpty(protectedValue))
            return true;

        if (!protectedValue.StartsWith(Prefix, StringComparison.Ordinal))
        {
            error = "Stored credential is not in an encrypted format; re-entry required.";
            return false;
        }

        if (_key is null)
        {
            error = "Encryption key is unavailable; re-entry or matching key configuration required.";
            return false;
        }

        var parts = protectedValue[Prefix.Length..].Split(':');
        if (parts.Length != 4)
        {
            error = "Stored credential payload is malformed; re-entry required.";
            return false;
        }

        try
        {
            var nonce = Convert.FromBase64String(parts[1]);
            var tag = Convert.FromBase64String(parts[2]);
            var cipherBytes = Convert.FromBase64String(parts[3]);
            var plainBytes = new byte[cipherBytes.Length];

            using var aes = new AesGcm(_key, 16);
            aes.Decrypt(nonce, cipherBytes, tag, plainBytes);
            plaintext = Encoding.UTF8.GetString(plainBytes);
            return true;
        }
        catch (CryptographicException)
        {
            error = $"Stored credential encrypted with key '{parts[0]}' cannot be decrypted with active key '{_keyId}'; re-entry required.";
            return false;
        }
        catch (FormatException)
        {
            error = "Stored credential encoding is invalid; re-entry required.";
            return false;
        }
    }

    public static string GenerateBase64Key() => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
}

/// <summary>
/// Vetted PBKDF2-HMAC-SHA256 password hasher (600,000 iterations, 16-byte random salt, constant-time verify).
/// Also provides SHA-256 hashing for opaque session tokens, reset tokens, and recovery codes.
/// </summary>
public static class PasswordHasher
{
    private const int SaltSize = 16;
    private const int KeySize = 32;
    private const int DefaultIterations = 600_000;
    private const string FormatPrefix = "pbkdf2-sha256";

    public static string HashPassword(string password)
    {
        ArgumentException.ThrowIfNullOrEmpty(password);
        var salt = RandomNumberGenerator.GetBytes(SaltSize);
        var derived = Rfc2898DeriveBytes.Pbkdf2(
            Encoding.UTF8.GetBytes(password),
            salt,
            DefaultIterations,
            HashAlgorithmName.SHA256,
            KeySize);
        return $"{FormatPrefix}${DefaultIterations}${Convert.ToBase64String(salt)}${Convert.ToBase64String(derived)}";
    }

    public static bool VerifyPassword(string password, string? storedHash)
    {
        if (string.IsNullOrEmpty(password) || string.IsNullOrEmpty(storedHash))
            return false;

        var parts = storedHash.Split('$');
        if (parts.Length != 4 || parts[0] != FormatPrefix)
            return false;

        if (!int.TryParse(parts[1], out var iterations) || iterations < 10_000 || iterations > 5_000_000)
            return false;

        try
        {
            var salt = Convert.FromBase64String(parts[2]);
            var expected = Convert.FromBase64String(parts[3]);
            var actual = Rfc2898DeriveBytes.Pbkdf2(
                Encoding.UTF8.GetBytes(password),
                salt,
                iterations,
                HashAlgorithmName.SHA256,
                expected.Length);
            return CryptographicOperations.FixedTimeEquals(actual, expected);
        }
        catch (FormatException)
        {
            return false;
        }
    }

    public static string GenerateSecureToken(int byteLength = 32)
    {
        var bytes = RandomNumberGenerator.GetBytes(byteLength);
        return Convert.ToBase64String(bytes).Replace('+', '-').Replace('/', '_').TrimEnd('=');
    }

    public static string Sha256Hex(string value)
    {
        var hash = SHA256.HashData(Encoding.UTF8.GetBytes(value));
        return Convert.ToHexStringLower(hash);
    }

    public static string GenerateRecoveryCode()
    {
        const string alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
        var chars = new char[9];
        var bytes = RandomNumberGenerator.GetBytes(8);
        for (var i = 0; i < 4; i++)
            chars[i] = alphabet[bytes[i] % alphabet.Length];
        chars[4] = '-';
        for (var i = 0; i < 4; i++)
            chars[5 + i] = alphabet[bytes[4 + i] % alphabet.Length];
        return new string(chars);
    }

    public static string? ValidatePasswordPolicy(string password)
    {
        if (string.IsNullOrEmpty(password) || password.Length < 10)
            return "Password must be at least 10 characters long.";
        if (password.Length > 128)
            return "Password must be 128 characters or fewer.";
        if (!password.Any(char.IsUpper))
            return "Password must contain at least one uppercase letter.";
        if (!password.Any(char.IsLower))
            return "Password must contain at least one lowercase letter.";
        if (!password.Any(char.IsDigit))
            return "Password must contain at least one number.";
        if (!password.Any(c => !char.IsLetterOrDigit(c)))
            return "Password must contain at least one special character.";
        return null;
    }
}

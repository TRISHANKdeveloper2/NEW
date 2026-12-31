using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using IoTDeviceManager.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.Extensions.Options;
using MongoDB.Driver;
using OtpNet;

namespace IoTDeviceManager.Api.Endpoints;

public static class AuthEndpoints
{
    public sealed record LoginRequest(string Identifier, string Password, string? MfaCode = null, string? RecoveryCode = null);
    public sealed record ChangePasswordRequest(string CurrentPassword, string NewPassword);
    public sealed record ForgotPasswordRequest(string Identifier);
    public sealed record ResetPasswordRequest(string Token, string NewPassword);
    public sealed record MfaVerifyRequest(string Code);
    public sealed record MfaDisableRequest(string Password, string? Code);
    public sealed record UpdateProfileRequest(string DisplayName, string Email, string? Phone);
    public sealed record UpdatePreferencesRequest(
        string ThemeId,
        string Mode = "light",
        string? AccentColor = null,
        string? SidebarColor = null,
        string? SurfaceColor = null,
        string? BackgroundColor = null,
        int BorderRadius = 12,
        string Density = "comfortable");

    public static void MapAuthEndpoints(this IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/auth").WithTags("Auth");

        group.MapPost("/login", async (
            LoginRequest req,
            HttpContext http,
            MongoContext mongo,
            AccessControlService acl,
            AuditService audit,
            SecretProtector protector,
            IOptions<SecurityOptions> secOpts) =>
        {
            var opts = secOpts.Value;
            var ip = http.Connection.RemoteIpAddress?.ToString();
            var ua = http.Request.Headers.UserAgent.ToString();

            if (string.IsNullOrWhiteSpace(req.Identifier) || string.IsNullOrWhiteSpace(req.Password))
                return Results.Problem(title: "Invalid credentials", detail: "Username/email and password are required.", statusCode: 400);

            var norm = req.Identifier.Trim().ToLowerInvariant();
            var user = await mongo.Users
                .Find(u => (u.NormalizedUsername == norm || u.NormalizedEmail == norm) && !u.IsArchived)
                .FirstOrDefaultAsync(http.RequestAborted);

            // Constant-style response message to prevent account enumeration
            const string genericError = "Invalid username, email, or password.";
            if (user is null)
            {
                await audit.LogAsync(null, req.Identifier, "LoginFailed", "Auth", "Failed", summary: "Unknown account", ipAddress: ip);
                return Results.Problem(title: "Authentication Failed", detail: genericError, statusCode: 401);
            }

            if (!user.IsActive)
            {
                await audit.LogAsync(user.Id, user.Username, "LoginBlocked", "Auth", "Denied", "User", user.Id, summary: "Account disabled", ipAddress: ip);
                return Results.Problem(title: "Authentication Failed", detail: genericError, statusCode: 401);
            }

            var now = DateTime.UtcNow;
            if (user.LockoutUntilUtc.HasValue && user.LockoutUntilUtc.Value > now)
            {
                await audit.LogAsync(user.Id, user.Username, "LoginLocked", "Auth", "Denied", "User", user.Id, summary: "Account locked out", ipAddress: ip);
                return Results.Problem(
                    title: "Account Locked",
                    detail: $"Too many failed attempts. Try again after {user.LockoutUntilUtc.Value:u}.",
                    statusCode: 423);
            }

            if (!PasswordHasher.VerifyPassword(req.Password, user.PasswordHash))
            {
                var attempts = user.FailedLoginAttempts + 1;
                DateTime? lockoutUntil = attempts >= opts.MaxFailedLoginAttempts
                    ? now.AddMinutes(Math.Max(1, opts.LockoutMinutes))
                    : null;

                await mongo.Users.UpdateOneAsync(
                    u => u.Id == user.Id,
                    Builders<UserDocument>.Update
                        .Set(u => u.FailedLoginAttempts, lockoutUntil.HasValue ? 0 : attempts)
                        .Set(u => u.LockoutUntilUtc, lockoutUntil),
                    cancellationToken: http.RequestAborted);

                await audit.LogAsync(user.Id, user.Username, "LoginFailed", "Auth", "Failed", "User", user.Id,
                    summary: lockoutUntil.HasValue ? "Invalid password — account locked" : "Invalid password", ipAddress: ip);
                return Results.Problem(title: "Authentication Failed", detail: genericError, statusCode: 401);
            }

            // Verify MFA if enabled
            if (user.MfaEnabled)
            {
                if (string.IsNullOrWhiteSpace(req.MfaCode) && string.IsNullOrWhiteSpace(req.RecoveryCode))
                {
                    return Results.Json(new { mfaRequired = true, message = "Enter your 6-digit authenticator code or a recovery code." }, statusCode: 401);
                }

                var mfaOk = false;
                if (!string.IsNullOrWhiteSpace(req.MfaCode) && !string.IsNullOrEmpty(user.MfaSecretEncrypted))
                {
                    if (protector.TryUnprotect(user.MfaSecretEncrypted, out var secretB32, out _))
                    {
                        var totp = new Totp(Base32Encoding.ToBytes(secretB32));
                        mfaOk = totp.VerifyTotp(req.MfaCode.Trim(), out _, VerificationWindow.RfcSpecifiedNetworkDelay);
                    }
                }
                else if (!string.IsNullOrWhiteSpace(req.RecoveryCode))
                {
                    var codeHash = PasswordHasher.Sha256Hex(req.RecoveryCode.Trim().ToUpperInvariant());
                    if (user.RecoveryCodeHashes.Contains(codeHash))
                    {
                        mfaOk = true;
                        // Single-use recovery code: remove immediately
                        await mongo.Users.UpdateOneAsync(
                            u => u.Id == user.Id,
                            Builders<UserDocument>.Update.Pull(u => u.RecoveryCodeHashes, codeHash),
                            cancellationToken: http.RequestAborted);
                    }
                }

                if (!mfaOk)
                {
                    await audit.LogAsync(user.Id, user.Username, "MfaFailed", "Auth", "Failed", "User", user.Id, ipAddress: ip);
                    return Results.Problem(title: "Invalid MFA Code", detail: "The authenticator or recovery code is invalid.", statusCode: 401);
                }
            }

            // Create durable server-side session
            var rawSessionToken = PasswordHasher.GenerateSecureToken(32);
            var rawCsrfToken = PasswordHasher.GenerateSecureToken(24);
            var expiresAt = now.AddHours(Math.Clamp(opts.SessionHours, 1, 168));

            var session = new SessionDocument
            {
                Id = Guid.NewGuid().ToString(),
                TokenHash = PasswordHasher.Sha256Hex(rawSessionToken),
                CsrfTokenHash = PasswordHasher.Sha256Hex(rawCsrfToken),
                UserId = user.Id,
                SecurityStampVersion = user.SecurityStampVersion,
                IpAddress = ip,
                UserAgent = ua.Length > 256 ? ua[..256] : ua,
                CreatedAtUtc = now,
                LastSeenAtUtc = now,
                ExpiresAtUtc = expiresAt
            };
            await mongo.Sessions.InsertOneAsync(session, cancellationToken: http.RequestAborted);

            await mongo.Users.UpdateOneAsync(
                u => u.Id == user.Id,
                Builders<UserDocument>.Update
                    .Set(u => u.FailedLoginAttempts, 0)
                    .Set(u => u.LockoutUntilUtc, null)
                    .Set(u => u.LastLoginAtUtc, now),
                cancellationToken: http.RequestAborted);

            var isSecure = opts.CookieSecure && http.Request.IsHttps;
            // Respect explicit production CookieSecure when behind TLS proxy
            if (opts.CookieSecure && string.Equals(http.Request.Headers["X-Forwarded-Proto"], "https", StringComparison.OrdinalIgnoreCase))
                isSecure = true;

            http.Response.Cookies.Append(AuthConstants.SessionCookieName, rawSessionToken, new CookieOptions
            {
                HttpOnly = true,
                Secure = isSecure,
                SameSite = SameSiteMode.Lax,
                Path = "/",
                Expires = expiresAt
            });
            http.Response.Cookies.Append(AuthConstants.CsrfCookieName, rawCsrfToken, new CookieOptions
            {
                HttpOnly = false,
                Secure = isSecure,
                SameSite = SameSiteMode.Lax,
                Path = "/",
                Expires = expiresAt
            });

            var access = await acl.BuildContextAsync(user.Id, session.Id, http.RequestAborted);
            await audit.LogAsync(user.Id, user.Username, "LoginSuccess", "Auth", "Success", "User", user.Id, ipAddress: ip);

            return Results.Ok(ToMeDto(access!, rawCsrfToken));
        }).RequireRateLimiting("auth");

        group.MapPost("/logout", async (
            HttpContext http,
            MongoContext mongo,
            ConnectionRegistry registry,
            AuditService audit) =>
        {
            var access = http.TryGetAccessContext();
            if (access is not null)
            {
                await mongo.Sessions.UpdateOneAsync(
                    s => s.Id == access.SessionId,
                    Builders<SessionDocument>.Update
                        .Set(s => s.IsRevoked, true)
                        .Set(s => s.RevokedAtUtc, DateTime.UtcNow)
                        .Set(s => s.RevokedReason, "User logout"),
                    cancellationToken: http.RequestAborted);
                registry.EvictSession(access.SessionId);
                await audit.LogAsync(access.UserId, access.Username, "Logout", "Auth", "Success", "Session", access.SessionId,
                    ipAddress: http.Connection.RemoteIpAddress?.ToString());
            }

            http.Response.Cookies.Delete(AuthConstants.SessionCookieName, new CookieOptions { Path = "/" });
            http.Response.Cookies.Delete(AuthConstants.CsrfCookieName, new CookieOptions { Path = "/" });
            return Results.Ok(new { message = "Signed out." });
        });

        group.MapGet("/me", async (HttpContext http, RuntimeSettingsService runtimeSettings) =>
        {
            var access = http.GetAccessContext();
            var eff = await runtimeSettings.GetAsync(ct: http.RequestAborted);
            var csrf = http.Request.Cookies.TryGetValue(AuthConstants.CsrfCookieName, out var c) ? c : null;
            return Results.Ok(new
            {
                user = ToMeDto(access, csrf),
                runtime = new
                {
                    readOnly = eff.ReadOnly,
                    ingestionEnabled = eff.IngestionEnabled && !eff.ReadOnly,
                    simulatorsEnabled = eff.SimulatorsEnabled && !eff.ReadOnly,
                    realCommandsEnabled = eff.RealCommandsEnabled && !eff.ReadOnly,
                    commandTimeoutSeconds = eff.CommandTimeoutSeconds
                }
            });
        }).RequireAuthorization();

        group.MapPost("/change-password", async (
            ChangePasswordRequest req,
            HttpContext http,
            MongoContext mongo,
            ConnectionRegistry registry,
            AuditService audit) =>
        {
            var access = http.GetAccessContext();
            var user = await mongo.Users.Find(u => u.Id == access.UserId).FirstOrDefaultAsync(http.RequestAborted);
            if (user is null) return HttpContextAccessExtensions.NotFoundProblem("User not found.");

            if (!PasswordHasher.VerifyPassword(req.CurrentPassword, user.PasswordHash))
                return Results.Problem(title: "Invalid Password", detail: "Current password is incorrect.", statusCode: 400);

            var policyErr = PasswordHasher.ValidatePasswordPolicy(req.NewPassword);
            if (policyErr is not null)
                return Results.Problem(title: "Weak Password", detail: policyErr, statusCode: 400);

            var now = DateTime.UtcNow;
            var newStamp = user.SecurityStampVersion + 1;
            await mongo.Users.UpdateOneAsync(
                u => u.Id == user.Id,
                Builders<UserDocument>.Update
                    .Set(u => u.PasswordHash, PasswordHasher.HashPassword(req.NewPassword))
                    .Set(u => u.MustChangePassword, false)
                    .Set(u => u.PasswordChangedAtUtc, now)
                    .Set(u => u.SecurityStampVersion, newStamp)
                    .Set(u => u.UpdatedAtUtc, now),
                cancellationToken: http.RequestAborted);

            // Keep current session valid on new stamp; revoke all other sessions
            await mongo.Sessions.UpdateOneAsync(
                s => s.Id == access.SessionId,
                Builders<SessionDocument>.Update.Set(s => s.SecurityStampVersion, newStamp),
                cancellationToken: http.RequestAborted);

            await mongo.Sessions.UpdateManyAsync(
                s => s.UserId == user.Id && s.Id != access.SessionId && !s.IsRevoked,
                Builders<SessionDocument>.Update
                    .Set(s => s.IsRevoked, true)
                    .Set(s => s.RevokedAtUtc, now)
                    .Set(s => s.RevokedReason, "Password changed"),
                cancellationToken: http.RequestAborted);

            await audit.LogAsync(user.Id, user.Username, "PasswordChanged", "Auth", "Success", "User", user.Id);
            return Results.Ok(new { message = "Password updated. All other sessions have been signed out." });
        }).RequireAuthorization();

        group.MapPost("/forgot-password", async (
            ForgotPasswordRequest req,
            HttpContext http,
            MongoContext mongo,
            AuditService audit,
            IOptions<SmtpOptions> smtpOpts) =>
        {
            // Never enumerate accounts and never send email if SMTP is not explicitly configured
            if (!smtpOpts.Value.Enabled)
            {
                await audit.LogAsync(null, req.Identifier, "ForgotPasswordRequested", "Auth", "Success",
                    summary: "SMTP disabled; user directed to contact administrator for one-time reset link.",
                    ipAddress: http.Connection.RemoteIpAddress?.ToString());
                return Results.Ok(new
                {
                    message = "If your account exists, ask your administrator to issue a one-time password reset link (email delivery is not configured on this server)."
                });
            }

            // SMTP configured path creates token without disclosing existence
            if (!string.IsNullOrWhiteSpace(req.Identifier))
            {
                var norm = req.Identifier.Trim().ToLowerInvariant();
                var user = await mongo.Users.Find(u => (u.NormalizedUsername == norm || u.NormalizedEmail == norm) && u.IsActive && !u.IsArchived).FirstOrDefaultAsync();
                if (user is not null)
                {
                    var raw = PasswordHasher.GenerateSecureToken(32);
                    await mongo.PasswordResetTokens.InsertOneAsync(new PasswordResetTokenDocument
                    {
                        UserId = user.Id,
                        TokenHash = PasswordHasher.Sha256Hex(raw),
                        Purpose = "Reset",
                        ExpiresAtUtc = DateTime.UtcNow.AddHours(1)
                    });
                }
            }

            return Results.Ok(new { message = "If an active account matches that identifier, reset instructions have been processed." });
        }).RequireRateLimiting("auth");

        group.MapPost("/reset-password", async (
            ResetPasswordRequest req,
            HttpContext http,
            MongoContext mongo,
            ConnectionRegistry registry,
            AuditService audit) =>
        {
            if (string.IsNullOrWhiteSpace(req.Token) || string.IsNullOrWhiteSpace(req.NewPassword))
                return Results.Problem(title: "Invalid Request", detail: "Token and new password are required.", statusCode: 400);

            var policyErr = PasswordHasher.ValidatePasswordPolicy(req.NewPassword);
            if (policyErr is not null)
                return Results.Problem(title: "Weak Password", detail: policyErr, statusCode: 400);

            var hash = PasswordHasher.Sha256Hex(req.Token.Trim());
            var now = DateTime.UtcNow;

            // Atomically claim single-use token
            var tokenDoc = await mongo.PasswordResetTokens.FindOneAndUpdateAsync(
                t => t.TokenHash == hash && !t.IsUsed && t.ExpiresAtUtc > now,
                Builders<PasswordResetTokenDocument>.Update.Set(t => t.IsUsed, true).Set(t => t.UsedAtUtc, now),
                new FindOneAndUpdateOptions<PasswordResetTokenDocument> { ReturnDocument = ReturnDocument.After },
                http.RequestAborted);

            if (tokenDoc is null)
                return Results.Problem(title: "Invalid Token", detail: "This reset link is invalid, expired, or has already been used.", statusCode: 400);

            var user = await mongo.Users.FindOneAndUpdateAsync(
                u => u.Id == tokenDoc.UserId && !u.IsArchived,
                Builders<UserDocument>.Update
                    .Set(u => u.PasswordHash, PasswordHasher.HashPassword(req.NewPassword))
                    .Set(u => u.MustChangePassword, false)
                    .Set(u => u.FailedLoginAttempts, 0)
                    .Set(u => u.LockoutUntilUtc, null)
                    .Set(u => u.PasswordChangedAtUtc, now)
                    .Inc(u => u.SecurityStampVersion, 1)
                    .Set(u => u.UpdatedAtUtc, now),
                new FindOneAndUpdateOptions<UserDocument> { ReturnDocument = ReturnDocument.After },
                http.RequestAborted);

            if (user is not null)
            {
                await mongo.Sessions.UpdateManyAsync(
                    s => s.UserId == user.Id && !s.IsRevoked,
                    Builders<SessionDocument>.Update.Set(s => s.IsRevoked, true).Set(s => s.RevokedAtUtc, now).Set(s => s.RevokedReason, "Password reset"),
                    cancellationToken: http.RequestAborted);
                registry.EvictUser(user.Id);
                await audit.LogAsync(user.Id, user.Username, "PasswordResetCompleted", "Auth", "Success", "User", user.Id);
            }

            return Results.Ok(new { message = "Password has been reset. You can now sign in with your new password." });
        }).RequireRateLimiting("auth");

        group.MapGet("/sessions", async (HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            var sessions = await mongo.Sessions
                .Find(s => s.UserId == access.UserId)
                .SortByDescending(s => s.LastSeenAtUtc)
                .Limit(50)
                .ToListAsync(http.RequestAborted);

            return Results.Ok(sessions.Select(s => new
            {
                s.Id,
                isCurrent = s.Id == access.SessionId,
                s.IpAddress,
                s.UserAgent,
                s.IsRevoked,
                s.RevokedReason,
                s.CreatedAtUtc,
                s.LastSeenAtUtc,
                s.ExpiresAtUtc
            }));
        }).RequireAuthorization();

        group.MapPost("/sessions/{sessionId}/revoke", async (
            string sessionId, HttpContext http, MongoContext mongo, ConnectionRegistry registry, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            var res = await mongo.Sessions.UpdateOneAsync(
                s => s.Id == sessionId && s.UserId == access.UserId && !s.IsRevoked,
                Builders<SessionDocument>.Update
                    .Set(s => s.IsRevoked, true)
                    .Set(s => s.RevokedAtUtc, DateTime.UtcNow)
                    .Set(s => s.RevokedReason, "Revoked by user"),
                cancellationToken: http.RequestAborted);

            if (res.MatchedCount == 0) return HttpContextAccessExtensions.NotFoundProblem("Active session not found.");
            registry.EvictSession(sessionId);
            await audit.LogAsync(access.UserId, access.Username, "SessionRevoked", "Auth", "Success", "Session", sessionId);
            return Results.Ok(new { message = "Session revoked." });
        }).RequireAuthorization();

        // Recent sign-in activity for My Profile
        group.MapGet("/activity", async (HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            var logs = await mongo.AuditLogs
                .Find(a => a.Category == "Auth" && (a.TargetId == access.UserId || a.ActorUserId == access.UserId))
                .SortByDescending(a => a.TimestampUtc)
                .Limit(25)
                .ToListAsync(http.RequestAborted);
            return Results.Ok(logs);
        }).RequireAuthorization();

        // TOTP MFA setup
        group.MapPost("/mfa/setup", async (HttpContext http, MongoContext mongo, SecretProtector protector) =>
        {
            var access = http.GetAccessContext();
            if (!protector.IsConfigured)
                return Results.Problem(title: "Encryption Key Missing", detail: "Configure Security__CredentialEncryptionKey to enable MFA.", statusCode: 400);

            var secretBytes = KeyGeneration.GenerateRandomKey(20);
            var base32 = Base32Encoding.ToString(secretBytes);
            var encrypted = protector.Protect(base32);

            await mongo.Users.UpdateOneAsync(
                u => u.Id == access.UserId,
                Builders<UserDocument>.Update.Set(u => u.MfaPendingSecretEncrypted, encrypted),
                cancellationToken: http.RequestAborted);

            var issuer = Uri.EscapeDataString("IoTDeviceManager");
            var label = Uri.EscapeDataString(access.Email);
            var otpauthUri = $"otpauth://totp/{issuer}:{label}?secret={base32}&issuer={issuer}&digits=6&period=30";

            return Results.Ok(new { secret = base32, otpauthUri });
        }).RequireAuthorization();

        group.MapPost("/mfa/confirm", async (MfaVerifyRequest req, HttpContext http, MongoContext mongo, SecretProtector protector, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            var user = await mongo.Users.Find(u => u.Id == access.UserId).FirstOrDefaultAsync(http.RequestAborted);
            if (user is null || string.IsNullOrEmpty(user.MfaPendingSecretEncrypted))
                return Results.Problem(title: "MFA Setup Not Started", detail: "Start MFA setup before verifying a code.", statusCode: 400);

            if (!protector.TryUnprotect(user.MfaPendingSecretEncrypted, out var base32, out _))
                return Results.Problem(title: "MFA Error", detail: "Could not decrypt pending MFA secret.", statusCode: 500);

            var totp = new Totp(Base32Encoding.ToBytes(base32));
            if (!totp.VerifyTotp(req.Code.Trim(), out _, VerificationWindow.RfcSpecifiedNetworkDelay))
                return Results.Problem(title: "Invalid Code", detail: "The 6-digit code did not match. Check device clock and try again.", statusCode: 400);

            var recoveryCodes = Enumerable.Range(0, 8).Select(_ => PasswordHasher.GenerateRecoveryCode()).ToList();
            var hashes = recoveryCodes.Select(c => PasswordHasher.Sha256Hex(c.ToUpperInvariant())).ToList();

            await mongo.Users.UpdateOneAsync(
                u => u.Id == user.Id,
                Builders<UserDocument>.Update
                    .Set(u => u.MfaEnabled, true)
                    .Set(u => u.MfaSecretEncrypted, user.MfaPendingSecretEncrypted)
                    .Set(u => u.MfaPendingSecretEncrypted, null)
                    .Set(u => u.RecoveryCodeHashes, hashes),
                cancellationToken: http.RequestAborted);

            await audit.LogAsync(user.Id, user.Username, "MfaEnabled", "Auth", "Success", "User", user.Id);
            return Results.Ok(new { message = "MFA enabled. Store these recovery codes safely — they will only be shown once.", recoveryCodes });
        }).RequireAuthorization();

        group.MapPost("/mfa/disable", async (MfaDisableRequest req, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            var user = await mongo.Users.Find(u => u.Id == access.UserId).FirstOrDefaultAsync(http.RequestAborted);
            if (user is null) return HttpContextAccessExtensions.NotFoundProblem("User not found.");

            if (!PasswordHasher.VerifyPassword(req.Password, user.PasswordHash))
                return Results.Problem(title: "Invalid Password", detail: "Password confirmation failed.", statusCode: 400);

            await mongo.Users.UpdateOneAsync(
                u => u.Id == user.Id,
                Builders<UserDocument>.Update
                    .Set(u => u.MfaEnabled, false)
                    .Set(u => u.MfaSecretEncrypted, null)
                    .Set(u => u.MfaPendingSecretEncrypted, null)
                    .Set(u => u.RecoveryCodeHashes, []),
                cancellationToken: http.RequestAborted);

            await audit.LogAsync(user.Id, user.Username, "MfaDisabled", "Auth", "Success", "User", user.Id);
            return Results.Ok(new { message = "MFA disabled." });
        }).RequireAuthorization();

        group.MapPut("/profile", async (
            UpdateProfileRequest req, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (string.IsNullOrWhiteSpace(req.DisplayName) || string.IsNullOrWhiteSpace(req.Email))
                return Results.Problem(title: "Validation Error", detail: "Display name and email address are required.", statusCode: 400);

            var cleanEmail = req.Email.Trim();
            if (!cleanEmail.Contains('@') || !cleanEmail.Contains('.'))
                return Results.Problem(title: "Validation Error", detail: "Please enter a valid email address.", statusCode: 400);

            var normEmail = cleanEmail.ToLowerInvariant();
            try
            {
                var updated = await mongo.Users.FindOneAndUpdateAsync(
                    u => u.Id == access.UserId && !u.IsArchived,
                    Builders<UserDocument>.Update
                        .Set(u => u.DisplayName, req.DisplayName.Trim())
                        .Set(u => u.Email, cleanEmail)
                        .Set(u => u.NormalizedEmail, normEmail)
                        .Set(u => u.Phone, string.IsNullOrWhiteSpace(req.Phone) ? null : req.Phone.Trim())
                        .Set(u => u.UpdatedAtUtc, DateTime.UtcNow)
                        .Inc(u => u.Version, 1),
                    new FindOneAndUpdateOptions<UserDocument> { ReturnDocument = ReturnDocument.After },
                    http.RequestAborted);

                if (updated is null) return HttpContextAccessExtensions.NotFoundProblem("User not found.");

                await audit.LogAsync(access.UserId, access.Username, "ProfileUpdated", "Auth", "Success", "User", access.UserId,
                    summary: "Updated own profile details (username unchanged)",
                    changes: new { updated.DisplayName, updated.Email, updated.Phone });

                return Results.Ok(new
                {
                    message = "Profile updated.",
                    displayName = updated.DisplayName,
                    email = updated.Email,
                    phone = updated.Phone
                });
            }
            catch (MongoWriteException ex) when (ex.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                return Results.Problem(title: "Duplicate Email", detail: "That email address is already used by another account.", statusCode: 409);
            }
        }).RequireAuthorization();

        group.MapPut("/preferences", async (
            UpdatePreferencesRequest req, HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();

            static string? CleanHex(string? raw)
            {
                if (string.IsNullOrWhiteSpace(raw)) return null;
                var v = raw.Trim();
                return System.Text.RegularExpressions.Regex.IsMatch(v, "^#[0-9a-fA-F]{6}$") ? v.ToLowerInvariant() : null;
            }

            var prefs = new UserPreferencesDocument
            {
                ThemeId = string.IsNullOrWhiteSpace(req.ThemeId) ? "navionix" : req.ThemeId.Trim().ToLowerInvariant(),
                Mode = string.Equals(req.Mode, "dark", StringComparison.OrdinalIgnoreCase) ? "dark" : "light",
                AccentColor = CleanHex(req.AccentColor),
                SidebarColor = CleanHex(req.SidebarColor),
                SurfaceColor = CleanHex(req.SurfaceColor),
                BackgroundColor = CleanHex(req.BackgroundColor),
                BorderRadius = Math.Clamp(req.BorderRadius, 4, 20),
                Density = string.Equals(req.Density, "compact", StringComparison.OrdinalIgnoreCase) ? "compact" : "comfortable"
            };

            await mongo.Users.UpdateOneAsync(
                u => u.Id == access.UserId && !u.IsArchived,
                Builders<UserDocument>.Update
                    .Set(u => u.Preferences, prefs)
                    .Set(u => u.UpdatedAtUtc, DateTime.UtcNow),
                cancellationToken: http.RequestAborted);

            return Results.Ok(new { message = "Theme preferences saved to your account.", preferences = prefs });
        }).RequireAuthorization();
    }

    private static object ToMeDto(UserAccessContext a, string? csrfToken) => new
    {
        id = a.UserId,
        username = a.Username,
        displayName = a.DisplayName,
        email = a.Email,
        phone = a.Phone,
        preferences = a.Preferences,
        mustChangePassword = a.MustChangePassword,
        mfaEnabled = a.MfaEnabled,
        isSuperAdmin = a.IsSuperAdmin,
        dataScope = a.DataScope,
        allResourcesScope = a.AllResourcesScope,
        roles = a.Roles.Select(r => new { r.Id, r.Code, r.Name }).ToList(),
        permissions = a.Permissions.OrderBy(p => p).ToList(),
        siteIds = a.SiteIds.ToList(),
        brokerIds = a.BrokerIds.ToList(),
        deviceIds = a.DeviceIds.ToList(),
        csrfToken
    };
}

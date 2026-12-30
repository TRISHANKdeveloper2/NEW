using System.Net;
using System.Net.Sockets;
using Microsoft.Extensions.Options;

namespace IoTDeviceManager.Api.Infrastructure;

public sealed record DestinationValidationResult(bool Allowed, string? Error);

/// <summary>
/// Blocks unsafe MQTT broker destinations (cloud metadata endpoints, link-local, loopback,
/// and private RFC1918/ULA ranges unless explicitly permitted in development configuration).
/// </summary>
public sealed class DestinationGuard
{
    private readonly MqttOptions _options;

    public DestinationGuard(IOptions<MqttOptions> options)
    {
        _options = options.Value;
    }

    public async Task<DestinationValidationResult> ValidateAsync(string host, int port, CancellationToken ct = default)
    {
        if (string.IsNullOrWhiteSpace(host))
            return new(false, "Broker host is required.");

        var normalized = host.Trim();
        if (normalized.Contains("://") || normalized.Contains('/') || normalized.Contains(' '))
            return new(false, "Enter only a hostname or IP address without a scheme or path.");

        if (port is < 1 or > 65535)
            return new(false, "Port must be between 1 and 65535.");

        // Always reject cloud metadata hostnames/IPs regardless of dev flags
        if (normalized.Equals("metadata.google.internal", StringComparison.OrdinalIgnoreCase) ||
            normalized.Equals("metadata.goog", StringComparison.OrdinalIgnoreCase) ||
            normalized.Equals("169.254.169.254", StringComparison.OrdinalIgnoreCase))
            return new(false, "Cloud metadata endpoints are strictly forbidden.");

        // Check administrator host allowlist if configured
        var allowlist = ParseAllowlist(_options.AllowedBrokerHosts);
        if (allowlist.Count > 0 && !allowlist.Any(pattern => HostMatchesPattern(normalized, pattern)))
            return new(false, $"Broker host '{normalized}' is not in the administrator-approved destination list (Mqtt__AllowedBrokerHosts).");

        IPAddress[] addresses;
        if (IPAddress.TryParse(normalized, out var literal))
        {
            addresses = [literal];
        }
        else
        {
            try
            {
                addresses = await Dns.GetHostAddressesAsync(normalized, ct);
            }
            catch (SocketException ex)
            {
                return new(false, $"DNS resolution failed for '{normalized}': {ex.SocketErrorCode}.");
            }
        }

        if (addresses.Length == 0)
            return new(false, $"DNS returned no IP addresses for '{normalized}'.");

        foreach (var addr in addresses)
        {
            if (IsMetadataOrLinkLocal(addr))
                return new(false, $"Destination IP class for '{normalized}' is blocked (link-local or metadata range).");

            if (IPAddress.IsLoopback(addr) || addr.Equals(IPAddress.Any) || addr.Equals(IPAddress.IPv6Any))
            {
                if (!_options.AllowLoopbackDestinations)
                    return new(false, "Loopback/unspecified broker destinations are blocked in this environment. Enable Mqtt__AllowLoopbackDestinations only for explicit local development.");
            }
            else if (IsPrivateAddress(addr))
            {
                if (!_options.AllowPrivateDestinations)
                    return new(false, "Private network broker destinations are blocked in this environment. Enable Mqtt__AllowPrivateDestinations only for an approved private deployment.");
            }
        }

        return new(true, null);
    }

    private static bool IsMetadataOrLinkLocal(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            // 169.254.0.0/16 link-local & metadata
            if (b[0] == 169 && b[1] == 254) return true;
            // 0.0.0.0/8 except literal 0.0.0.0 handled above
            if (b[0] == 0) return true;
        }
        else if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            if (ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal) return true;
        }
        return false;
    }

    private static bool IsPrivateAddress(IPAddress ip)
    {
        if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
        if (ip.AddressFamily == AddressFamily.InterNetwork)
        {
            var b = ip.GetAddressBytes();
            if (b[0] == 10) return true;
            if (b[0] == 172 && b[1] >= 16 && b[1] <= 31) return true;
            if (b[0] == 192 && b[1] == 168) return true;
            if (b[0] == 100 && b[1] >= 64 && b[1] <= 127) return true; // CGNAT
        }
        else if (ip.AddressFamily == AddressFamily.InterNetworkV6)
        {
            var b = ip.GetAddressBytes();
            // fc00::/7 unique local
            if ((b[0] & 0xFE) == 0xFC) return true;
        }
        return false;
    }

    private static List<string> ParseAllowlist(string raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return [];
        return raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Select(s => s.ToLowerInvariant())
            .ToList();
    }

    private static bool HostMatchesPattern(string host, string pattern)
    {
        var h = host.ToLowerInvariant();
        if (pattern.StartsWith("*.", StringComparison.Ordinal))
            return h.EndsWith(pattern[1..], StringComparison.Ordinal);
        return h == pattern;
    }
}

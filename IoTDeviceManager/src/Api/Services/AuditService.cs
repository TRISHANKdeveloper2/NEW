using System.Text.Json;
using System.Text.RegularExpressions;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;

namespace IoTDeviceManager.Api.Services;

public sealed class AuditService
{
    private static readonly Regex SecretKeyRegex = new(
        "(password|secret|token|apikey|api_key|connectionstring|privatekey|pfx|authorization|cookie|mfa)",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private readonly MongoContext _mongo;
    private readonly ILogger<AuditService> _logger;

    public AuditService(MongoContext mongo, ILogger<AuditService> logger)
    {
        _mongo = mongo;
        _logger = logger;
    }

    public async Task LogAsync(
        string? actorUserId,
        string? actorUsername,
        string action,
        string category,
        string result,
        string? targetType = null,
        string? targetId = null,
        string? siteId = null,
        long? deviceId = null,
        string? summary = null,
        object? changes = null,
        string? ipAddress = null,
        string? correlationId = null,
        CancellationToken ct = default)
    {
        try
        {
            string? redactedJson = null;
            if (changes is not null)
            {
                redactedJson = RedactObjectToJson(changes);
            }

            await _mongo.AuditLogs.InsertOneAsync(new AuditLogDocument
            {
                ActorUserId = actorUserId,
                ActorUsername = actorUsername,
                Action = action,
                Category = category,
                Result = result,
                TargetType = targetType,
                TargetId = targetId,
                SiteId = siteId,
                DeviceId = deviceId,
                Summary = summary,
                ChangesJson = redactedJson,
                IpAddress = ipAddress,
                CorrelationId = correlationId,
                TimestampUtc = DateTime.UtcNow
            }, cancellationToken: ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to persist audit entry for action {Action}", action);
        }
    }

    public async Task LogAppAsync(
        string level,
        string category,
        string message,
        long? brokerId = null,
        long? deviceId = null,
        string? siteId = null,
        string? correlationId = null,
        CancellationToken ct = default)
    {
        try
        {
            var id = await _mongo.NextIdAsync(CollectionNames.ApplicationLogs, ct);
            await _mongo.ApplicationLogs.InsertOneAsync(new ApplicationLogDocument
            {
                Id = id,
                Level = level,
                Category = category,
                Message = message,
                BrokerId = brokerId,
                DeviceId = deviceId,
                SiteId = siteId,
                CorrelationId = correlationId,
                TimestampUtc = DateTime.UtcNow
            }, cancellationToken: ct);
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Failed to persist application log entry in {Category}", category);
        }
    }

    public static string RedactObjectToJson(object obj)
    {
        var raw = JsonSerializer.SerializeToElement(obj);
        var sanitized = RedactElement(raw);
        return JsonSerializer.Serialize(sanitized);
    }

    private static object? RedactElement(JsonElement el) => el.ValueKind switch
    {
        JsonValueKind.Object => el.EnumerateObject().ToDictionary(
            p => p.Name,
            p => SecretKeyRegex.IsMatch(p.Name) ? (object?)"[REDACTED]" : RedactElement(p.Value)),
        JsonValueKind.Array => el.EnumerateArray().Select(RedactElement).ToList(),
        JsonValueKind.String => el.GetString(),
        JsonValueKind.Number => el.TryGetInt64(out var l) ? l : el.GetDouble(),
        JsonValueKind.True => true,
        JsonValueKind.False => false,
        _ => null
    };
}

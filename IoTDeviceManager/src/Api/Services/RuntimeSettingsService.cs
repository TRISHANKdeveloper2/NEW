using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Services;

public sealed record EffectiveRuntimeSettings(
    bool ReadOnly,
    bool IngestionEnabled,
    bool SimulatorsEnabled,
    bool RealCommandsEnabled,
    int CommandTimeoutSeconds,
    int MaxFreshnessSeconds,
    int MaxPayloadBytes,
    int MaxMessagesPerExport,
    int TelemetryDaysPreview,
    int MessagesDaysPreview,
    int LogsDaysPreview,
    List<CustomSettingItem> CustomSettings,
    DateTime? UpdatedAtUtc,
    string? UpdatedByUsername);

/// <summary>
/// Manages durable Super-Admin runtime overrides stored in MongoDB (SystemSettings/_id="runtime-v1").
/// Environment variables remain initial boot defaults whenever an override is unset.
/// </summary>
public sealed class RuntimeSettingsService
{
    private const string DocId = "runtime-v1";
    private readonly MongoContext _mongo;
    private readonly AppModeOptions _modeDefaults;
    private readonly MqttOptions _mqttDefaults;
    private readonly SimulatorsOptions _simDefaults;
    private readonly SafetyOptions _safetyDefaults;
    private readonly LimitsOptions _limitsDefaults;
    private readonly RetentionOptions _retDefaults;
    private readonly ILogger<RuntimeSettingsService> _logger;

    private EffectiveRuntimeSettings _cached;
    private DateTime _lastLoadedUtc = DateTime.MinValue;
    private readonly SemaphoreSlim _lock = new(1, 1);

    public RuntimeSettingsService(
        MongoContext mongo,
        IOptions<AppModeOptions> modeOpts,
        IOptions<MqttOptions> mqttOpts,
        IOptions<SimulatorsOptions> simOpts,
        IOptions<SafetyOptions> safetyOpts,
        IOptions<LimitsOptions> limitsOpts,
        IOptions<RetentionOptions> retOpts,
        ILogger<RuntimeSettingsService> logger)
    {
        _mongo = mongo;
        _modeDefaults = modeOpts.Value;
        _mqttDefaults = mqttOpts.Value;
        _simDefaults = simOpts.Value;
        _safetyDefaults = safetyOpts.Value;
        _limitsDefaults = limitsOpts.Value;
        _retDefaults = retOpts.Value;
        _logger = logger;
        _cached = BuildFromDoc(null);
    }

    public EffectiveRuntimeSettings Current => _cached;

    public async Task<EffectiveRuntimeSettings> GetAsync(bool forceRefresh = false, CancellationToken ct = default)
    {
        if (!forceRefresh && (DateTime.UtcNow - _lastLoadedUtc).TotalSeconds < 15)
            return _cached;

        await _lock.WaitAsync(ct);
        try
        {
            if (!forceRefresh && (DateTime.UtcNow - _lastLoadedUtc).TotalSeconds < 15)
                return _cached;

            var doc = await _mongo.SystemSettings.Find(s => s.Id == DocId).FirstOrDefaultAsync(ct);
            _cached = BuildFromDoc(doc);
            _lastLoadedUtc = DateTime.UtcNow;
            return _cached;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Could not load SystemSettings override from MongoDB; using cached/env defaults.");
            return _cached;
        }
        finally
        {
            _lock.Release();
        }
    }

    public async Task<EffectiveRuntimeSettings> UpdateAsync(
        Func<SystemSettingsDocument, Task> mutate,
        string updatedByUsername,
        CancellationToken ct = default)
    {
        await _lock.WaitAsync(ct);
        try
        {
            var doc = await _mongo.SystemSettings.Find(s => s.Id == DocId).FirstOrDefaultAsync(ct)
                      ?? new SystemSettingsDocument { Id = DocId };

            await mutate(doc);
            doc.UpdatedAtUtc = DateTime.UtcNow;
            doc.UpdatedByUsername = updatedByUsername;

            await _mongo.SystemSettings.ReplaceOneAsync(
                s => s.Id == DocId,
                doc,
                new ReplaceOptions { IsUpsert = true },
                ct);

            _cached = BuildFromDoc(doc);
            _lastLoadedUtc = DateTime.UtcNow;
            return _cached;
        }
        finally
        {
            _lock.Release();
        }
    }

    private EffectiveRuntimeSettings BuildFromDoc(SystemSettingsDocument? doc) => new(
        ReadOnly: doc?.ReadOnly ?? _modeDefaults.ReadOnly,
        IngestionEnabled: doc?.IngestionEnabled ?? _mqttDefaults.IngestionEnabled,
        SimulatorsEnabled: doc?.SimulatorsEnabled ?? _simDefaults.Enabled,
        RealCommandsEnabled: doc?.RealCommandsEnabled ?? _safetyDefaults.RealCommandsEnabled,
        CommandTimeoutSeconds: Math.Clamp(doc?.CommandTimeoutSeconds ?? _safetyDefaults.CommandTimeoutSeconds, 5, 300),
        MaxFreshnessSeconds: Math.Clamp(doc?.MaxFreshnessSeconds ?? _safetyDefaults.MaxFreshnessSeconds, 15, 3600),
        MaxPayloadBytes: Math.Clamp(doc?.MaxPayloadBytes ?? _limitsDefaults.MaxPayloadBytes, 1024, 1_048_576),
        MaxMessagesPerExport: Math.Clamp(doc?.MaxMessagesPerExport ?? _limitsDefaults.MaxMessagesPerExport, 100, 100_000),
        TelemetryDaysPreview: Math.Clamp(doc?.TelemetryDaysPreview ?? _retDefaults.TelemetryDaysPreview, 1, 3650),
        MessagesDaysPreview: Math.Clamp(doc?.MessagesDaysPreview ?? _retDefaults.MessagesDaysPreview, 1, 3650),
        LogsDaysPreview: Math.Clamp(doc?.LogsDaysPreview ?? _retDefaults.LogsDaysPreview, 1, 3650),
        CustomSettings: doc?.CustomSettings ?? [],
        UpdatedAtUtc: doc?.UpdatedAtUtc,
        UpdatedByUsername: doc?.UpdatedByUsername);
}

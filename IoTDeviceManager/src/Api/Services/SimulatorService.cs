using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using Microsoft.Extensions.Options;
using MongoDB.Driver;
using MQTTnet;
using MQTTnet.Client;
using MQTTnet.Formatter;
using MQTTnet.Protocol;

namespace IoTDeviceManager.Api.Services;

/// <summary>
/// Persistent backend simulation lab worker. STRICTLY OFF by default (Simulators__Enabled=false).
/// Runs separate outbound MQTT client connections for ANY bench/simulated device (isolated sim/test topics
/// or devices explicitly flagged IsSimulated=true). Because state and logs live in MongoDB, refreshing
/// or closing the browser NEVER stops or resets a running virtual device.
/// </summary>
public sealed class SimulatorService : BackgroundService
{
    private readonly MongoContext _mongo;
    private readonly SimulatorsOptions _simOpts;
    private readonly AppModeOptions _modeOpts;
    private readonly SecretProtector _protector;
    private readonly RuntimeSettingsService _runtimeSettings;
    private readonly ILogger<SimulatorService> _logger;
    private readonly MqttFactory _factory = new();
    private readonly ConcurrentDictionary<string, RunnerHandle> _runners = new();
    private readonly Random _rng = new();

    private sealed class RunnerHandle
    {
        public required CancellationTokenSource Cts { get; init; }
        public IMqttClient? Client { get; set; }
        public required SimulationDeviceDocument Snapshot { get; set; }
    }

    public bool IsEnabled
    {
        get
        {
            var cur = _runtimeSettings.Current;
            return cur.SimulatorsEnabled && !cur.ReadOnly;
        }
    }

    public SimulatorService(
        MongoContext mongo,
        IOptions<SimulatorsOptions> simOpts,
        IOptions<AppModeOptions> modeOpts,
        SecretProtector protector,
        RuntimeSettingsService runtimeSettings,
        ILogger<SimulatorService> logger)
    {
        _mongo = mongo;
        _simOpts = simOpts.Value;
        _modeOpts = modeOpts.Value;
        _protector = protector;
        _runtimeSettings = runtimeSettings;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // Yield immediately so Kestrel binds PORT right away even if MongoDB Atlas is slow during cold start.
        await Task.Yield();
        try
        {
            await _runtimeSettings.GetAsync(forceRefresh: true, stoppingToken);
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            return;
        }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Initial simulator settings load failed; continuing with env defaults.");
        }

        _logger.LogInformation("Persistent Virtual Bench supervisor started (enabled={En}).", IsEnabled);
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await _runtimeSettings.GetAsync(ct: stoppingToken);
                if (!IsEnabled)
                {
                    foreach (var id in _runners.Keys.ToList())
                    {
                        if (_runners.TryRemove(id, out var handle))
                        {
                            handle.Cts.Cancel();
                            handle.Cts.Dispose();
                        }
                    }
                    await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
                    continue;
                }

                var sims = await _mongo.SimulationDevices.Find(s => s.IsRunning).ToListAsync(stoppingToken);
                var runningIds = sims.Select(s => s.Id).ToHashSet();

                foreach (var id in _runners.Keys.ToList())
                {
                    if (!runningIds.Contains(id) && _runners.TryRemove(id, out var handle))
                    {
                        handle.Cts.Cancel();
                        handle.Cts.Dispose();
                    }
                }

                foreach (var sim in sims)
                {
                    if (!_runners.ContainsKey(sim.Id))
                    {
                        var cts = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                        var handle = new RunnerHandle { Cts = cts, Snapshot = sim };
                        if (_runners.TryAdd(sim.Id, handle))
                            _ = Task.Run(() => RunVirtualDeviceAsync(sim.Id, handle, cts.Token), cts.Token);
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Error in simulator supervision loop");
            }
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(3), stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
        }
    }

    public async Task StartVirtualDeviceAsync(string id, CancellationToken ct = default)
    {
        await _mongo.SimulationDevices.UpdateOneAsync(
            s => s.Id == id,
            Builders<SimulationDeviceDocument>.Update
                .Set(s => s.IsRunning, true)
                .Set(s => s.LastError, null)
                .Set(s => s.UpdatedAtUtc, DateTime.UtcNow),
            cancellationToken: ct);
    }

    public async Task StopVirtualDeviceAsync(string id)
    {
        await _mongo.SimulationDevices.UpdateOneAsync(
            s => s.Id == id,
            Builders<SimulationDeviceDocument>.Update
                .Set(s => s.IsRunning, false)
                .Set(s => s.UpdatedAtUtc, DateTime.UtcNow));

        if (_runners.TryRemove(id, out var handle))
        {
            try
            {
                if (handle.Client?.IsConnected == true)
                {
                    var (_, statusTopic, _, _) = ResolveTopics(handle.Snapshot);
                    if (!string.IsNullOrEmpty(statusTopic))
                    {
                        var offPayload = JsonSerializer.Serialize(new { deviceId = handle.Snapshot.DeviceCode, status = "OFFLINE" });
                        await PublishRawAsync(handle.Client, statusTopic, offPayload);
                    }
                }
                handle.Cts.Cancel();
                handle.Cts.Dispose();
            }
            catch { /* ignore cleanup error */ }
        }
        await AppendLogAsync(id, "SYS", "", "Persistent virtual runner stopped.", CancellationToken.None);
    }

    public async Task<(bool Ok, string Message)> PublishOnceAsync(string id, string kind, CancellationToken ct = default)
    {
        var sim = await _mongo.SimulationDevices.Find(s => s.Id == id).FirstOrDefaultAsync(ct);
        if (sim is null) return (false, "Virtual device not found.");

        var (telTopic, statusTopic, _, _) = ResolveTopics(sim);
        if (!await IsTopicAllowedAsync(sim, telTopic, ct))
            return (false, "Blocked: virtual publishing is restricted to isolated sim/test topics or IsSimulated bench devices.");

        string topic;
        string payload;
        string dir = "OUT";

        switch (kind.ToLowerInvariant())
        {
            case "online":
                topic = statusTopic ?? telTopic;
                payload = JsonSerializer.Serialize(new { deviceId = sim.DeviceCode, status = "ONLINE" });
                break;
            case "offline":
                topic = statusTopic ?? telTopic;
                payload = JsonSerializer.Serialize(new { deviceId = sim.DeviceCode, status = "OFFLINE" });
                break;
            case "malformed":
                topic = telTopic;
                payload = "{bad json payload from virtual bench";
                dir = "ERR";
                break;
            case "spoof":
                topic = telTopic;
                payload = JsonSerializer.Serialize(new { deviceId = "SPOOF999", pumpStatus = "FAULT", status = "FAULT" });
                dir = "ERR";
                break;
            default:
                topic = telTopic;
                payload = BuildDynamicPayload(sim, sim.PumpStatus, applyJitter: false);
                break;
        }

        var (ok, err) = await PublishWithActiveOrTempClientAsync(sim, topic, payload, ct);
        if (!ok) return (false, err ?? "Publish failed.");

        await AppendLogAsync(id, dir, topic, payload, ct);
        if (kind.Equals("telemetry", StringComparison.OrdinalIgnoreCase) || string.IsNullOrEmpty(kind))
        {
            await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == id,
                Builders<SimulationDeviceDocument>.Update.Set(s => s.LastPublishedUtc, DateTime.UtcNow),
                cancellationToken: ct);
        }
        return (true, $"Published {kind} to '{topic}'.");
    }

    public async Task<(bool Ok, string Message)> ReleaseHeldAckAsync(string id, string status, CancellationToken ct = default)
    {
        var sim = await _mongo.SimulationDevices.Find(s => s.Id == id).FirstOrDefaultAsync(ct);
        if (sim is null) return (false, "Virtual device not found.");
        if (string.IsNullOrEmpty(sim.PendingCommandId)) return (false, "No held command waiting for ACK.");

        var (_, _, _, ackTopic) = ResolveTopics(sim);
        if (string.IsNullOrEmpty(ackTopic)) return (false, "This device has no ACK topic configured.");

        var normStatus = status.Trim().ToUpperInvariant() is "FAILED" ? "FAILED" : "SUCCESS";
        var nextState = sim.PumpStatus;
        if (normStatus == "SUCCESS")
            nextState = ApplyCommandToState(sim.PendingCommandName, sim.PumpStatus);

        var ackPayload = JsonSerializer.Serialize(new
        {
            deviceId = sim.DeviceCode,
            commandId = sim.PendingCommandId,
            status = normStatus,
            pumpStatus = nextState
        });

        var (ok, err) = await PublishWithActiveOrTempClientAsync(sim, ackTopic, ackPayload, ct);
        if (!ok) return (false, err ?? "ACK publish failed.");

        await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == id,
            Builders<SimulationDeviceDocument>.Update
                .Set(s => s.PumpStatus, nextState)
                .Set(s => s.PendingCommandId, null)
                .Set(s => s.PendingCommandName, null)
                .Set(s => s.PendingCommandAtUtc, null)
                .Set(s => s.UpdatedAtUtc, DateTime.UtcNow),
            cancellationToken: ct);

        await AppendLogAsync(id, "OUT", ackTopic, $"[ACK] {ackPayload}", ct);
        return (true, $"Sent {normStatus} ACK for {sim.PendingCommandName}.");
    }

    private async Task<(bool Ok, string? Error)> PublishWithActiveOrTempClientAsync(
        SimulationDeviceDocument sim, string topic, string payload, CancellationToken ct)
    {
        if (_runners.TryGetValue(sim.Id, out var handle) && handle.Client?.IsConnected == true)
        {
            await PublishRawAsync(handle.Client, topic, payload, ct);
            return (true, null);
        }

        var broker = await _mongo.Brokers.Find(b => b.Id == sim.BrokerId && !b.IsArchived).FirstOrDefaultAsync(ct);
        if (broker is null) return (false, "Configured broker not found.");

        using var temp = _factory.CreateMqttClient();
        try
        {
            var opts = BuildBrokerOptions(broker, sim.DeviceCode, statusTopic: null);
            await temp.ConnectAsync(opts, ct);
            await PublishRawAsync(temp, topic, payload, ct);
            await temp.DisconnectAsync(cancellationToken: ct);
            return (true, null);
        }
        catch (Exception ex)
        {
            return (false, ex.Message);
        }
    }

    private async Task RunVirtualDeviceAsync(string simId, RunnerHandle handle, CancellationToken ct)
    {
        using var client = _factory.CreateMqttClient();
        handle.Client = client;

        var sim = await _mongo.SimulationDevices.Find(s => s.Id == simId).FirstOrDefaultAsync(ct);
        if (sim is null) { _runners.TryRemove(simId, out _); return; }
        handle.Snapshot = sim;

        var (telTopic, statusTopic, cmdTopic, ackTopic) = ResolveTopics(sim);
        if (!await IsTopicAllowedAsync(sim, telTopic, ct))
        {
            await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == simId,
                Builders<SimulationDeviceDocument>.Update
                    .Set(s => s.IsRunning, false)
                    .Set(s => s.LastError, "Blocked: topic must be under sim/, test/, sandbox/, or linked to an IsSimulated bench device."),
                cancellationToken: CancellationToken.None);
            _runners.TryRemove(simId, out _);
            return;
        }

        var broker = await _mongo.Brokers.Find(b => b.Id == sim.BrokerId && !b.IsArchived).FirstOrDefaultAsync(ct);
        if (broker is null)
        {
            await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == simId,
                Builders<SimulationDeviceDocument>.Update.Set(s => s.IsRunning, false).Set(s => s.LastError, "Broker not found."),
                cancellationToken: CancellationToken.None);
            _runners.TryRemove(simId, out _);
            return;
        }

        client.ApplicationMessageReceivedAsync += async e =>
        {
            var raw = Encoding.UTF8.GetString(e.ApplicationMessage.PayloadSegment);
            var topic = e.ApplicationMessage.Topic ?? "";
            try
            {
                var current = await _mongo.SimulationDevices.Find(s => s.Id == simId).FirstOrDefaultAsync(ct);
                if (current is null) return;

                using var doc = JsonDocument.Parse(raw);
                var targetId = doc.RootElement.TryGetProperty("deviceId", out var didEl) ? didEl.GetString() : null;
                if (!string.IsNullOrEmpty(targetId) && !string.Equals(targetId, current.DeviceCode, StringComparison.Ordinal))
                    return;

                var cmdId = doc.RootElement.TryGetProperty("commandId", out var cidEl) ? cidEl.GetString() : null;
                var cmdName = doc.RootElement.TryGetProperty("command", out var cmdEl) ? cmdEl.GetString() : null;

                await AppendLogAsync(simId, "IN", topic, $"[CMD] {raw}", ct);
                await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == simId,
                    Builders<SimulationDeviceDocument>.Update.Set(s => s.LastCommandReceivedUtc, DateTime.UtcNow),
                    cancellationToken: ct);

                if (string.IsNullOrEmpty(ackTopic) || string.IsNullOrEmpty(cmdId)) return;

                var mode = (current.AckMode ?? "SUCCESS").ToUpperInvariant();
                if (mode == "HOLD")
                {
                    await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == simId,
                        Builders<SimulationDeviceDocument>.Update
                            .Set(s => s.PendingCommandId, cmdId)
                            .Set(s => s.PendingCommandName, cmdName)
                            .Set(s => s.PendingCommandAtUtc, DateTime.UtcNow),
                        cancellationToken: ct);
                    await AppendLogAsync(simId, "SYS", ackTopic, $"Held ACK for {cmdName} ({cmdId}) — release manually in Virtual Bench.", ct);
                    return;
                }

                var nextState = mode == "SUCCESS" ? ApplyCommandToState(cmdName, current.PumpStatus) : current.PumpStatus;
                await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == simId,
                    Builders<SimulationDeviceDocument>.Update.Set(s => s.PumpStatus, nextState),
                    cancellationToken: ct);

                var ack = JsonSerializer.Serialize(new
                {
                    deviceId = current.DeviceCode,
                    commandId = cmdId,
                    status = mode == "FAILED" ? "FAILED" : "SUCCESS",
                    pumpStatus = nextState
                });
                await PublishRawAsync(client, ackTopic, ack, ct);
                await AppendLogAsync(simId, "OUT", ackTopic, $"[ACK] {ack}", ct);
            }
            catch (Exception ex)
            {
                await AppendLogAsync(simId, "ERR", topic, $"Ignored command payload: {ex.Message}", CancellationToken.None);
            }
        };

        try
        {
            var opts = BuildBrokerOptions(broker, sim.DeviceCode, statusTopic);
            await client.ConnectAsync(opts, ct);
            await AppendLogAsync(simId, "SYS", $"{broker.Host}:{broker.Port}", $"Connected as persistent virtual client ({(broker.UseTls ? "TLS" : "Plain")}).", ct);

            if (!string.IsNullOrEmpty(cmdTopic))
            {
                await client.SubscribeAsync(cmdTopic, MqttQualityOfServiceLevel.AtLeastOnce, ct);
                await AppendLogAsync(simId, "SYS", cmdTopic, "Subscribed to command topic.", ct);
            }
            if (!string.IsNullOrEmpty(statusTopic))
            {
                await PublishRawAsync(client, statusTopic, JsonSerializer.Serialize(new { deviceId = sim.DeviceCode, status = "ONLINE" }), ct);
            }

            while (!ct.IsCancellationRequested && client.IsConnected)
            {
                var current = await _mongo.SimulationDevices.Find(s => s.Id == simId).FirstOrDefaultAsync(ct);
                if (current is null || !current.IsRunning) break;
                handle.Snapshot = current;

                if (current.Scenario == "Offline")
                {
                    await Task.Delay(TimeSpan.FromSeconds(3), ct);
                    continue;
                }

                var payload = current.Scenario switch
                {
                    "MalformedJson" => "{bad json from virtual bench",
                    "Fault" => BuildFaultPayload(current),
                    _ => BuildDynamicPayload(current, current.PumpStatus, applyJitter: current.JitterPercent > 0)
                };

                await PublishRawAsync(client, telTopic, payload, ct);
                await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == simId,
                    Builders<SimulationDeviceDocument>.Update
                        .Set(s => s.LastPublishedUtc, DateTime.UtcNow)
                        .Set(s => s.LastError, null),
                    cancellationToken: ct);
                await AppendLogAsync(simId, current.Scenario == "MalformedJson" ? "ERR" : "OUT", telTopic, payload, ct);

                await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(current.PublishIntervalSeconds, 2, 120)), ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Virtual bench runner {DeviceCode} exited", sim.DeviceCode);
            await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == simId,
                Builders<SimulationDeviceDocument>.Update.Set(s => s.LastError, ex.Message),
                cancellationToken: CancellationToken.None);
            await AppendLogAsync(simId, "ERR", "", $"Connection error: {ex.Message}", CancellationToken.None);
        }
        finally
        {
            handle.Client = null;
            _runners.TryRemove(simId, out _);
        }
    }

    private MqttClientOptions BuildBrokerOptions(MqttBrokerDocument broker, string deviceCode, string? statusTopic)
    {
        var optsBuilder = new MqttClientOptionsBuilder()
            .WithClientId($"vbench-{deviceCode}-{Guid.NewGuid():N}"[..24])
            .WithProtocolVersion(broker.ProtocolVersion == "V500" ? MqttProtocolVersion.V500 : MqttProtocolVersion.V311)
            .WithTcpServer(broker.Host, broker.Port);

        if (!string.IsNullOrEmpty(statusTopic))
        {
            optsBuilder
                .WithWillTopic(statusTopic)
                .WithWillPayload(JsonSerializer.Serialize(new { deviceId = deviceCode, status = "OFFLINE" }))
                .WithWillQualityOfServiceLevel(MqttQualityOfServiceLevel.AtLeastOnce)
                .WithWillRetain(false);
        }

        if (!string.IsNullOrEmpty(broker.Username) && !string.IsNullOrEmpty(broker.PasswordEncrypted))
        {
            if (_protector.TryUnprotect(broker.PasswordEncrypted, out var pw, out _))
                optsBuilder.WithCredentials(broker.Username, pw);
        }

        if (broker.UseTls)
            optsBuilder.WithTlsOptions(t => t.UseTls(true).WithAllowUntrustedCertificates(broker.AllowUntrustedCerts));

        return optsBuilder.Build();
    }

    private static (string Telemetry, string? Status, string? Command, string? Ack) ResolveTopics(SimulationDeviceDocument sim)
    {
        var ns = string.IsNullOrWhiteSpace(sim.TopicNamespace) ? "sim" : sim.TopicNamespace.Trim('/');
        var tel = !string.IsNullOrWhiteSpace(sim.TelemetryTopic) ? sim.TelemetryTopic.Trim() : $"{ns}/{sim.DeviceCode}/telemetry";
        var sts = sim.StatusTopic is null ? $"{ns}/{sim.DeviceCode}/status" : (string.IsNullOrWhiteSpace(sim.StatusTopic) ? null : sim.StatusTopic.Trim());
        var cmd = sim.CommandTopic is null ? $"{ns}/{sim.DeviceCode}/command" : (string.IsNullOrWhiteSpace(sim.CommandTopic) ? null : sim.CommandTopic.Trim());
        var ack = sim.AckTopic is null ? $"{ns}/{sim.DeviceCode}/ack" : (string.IsNullOrWhiteSpace(sim.AckTopic) ? null : sim.AckTopic.Trim());
        return (tel, sts, cmd, ack);
    }

    private async Task<bool> IsTopicAllowedAsync(SimulationDeviceDocument sim, string telemetryTopic, CancellationToken ct)
    {
        if (TopicMatcher.IsTestTopic(telemetryTopic)) return true;
        if (sim.LinkedDeviceId.HasValue)
        {
            var dev = await _mongo.Devices.Find(d => d.Id == sim.LinkedDeviceId.Value && !d.IsArchived).FirstOrDefaultAsync(ct);
            if (dev is not null && dev.IsSimulated) return true;
        }
        return false;
    }

    private string BuildDynamicPayload(SimulationDeviceDocument sim, string opState, bool applyJitter)
    {
        if (!string.IsNullOrWhiteSpace(sim.CustomPayloadJson))
        {
            try
            {
                var node = JsonNode.Parse(sim.CustomPayloadJson)?.AsObject();
                if (node is not null)
                {
                    if (node.ContainsKey("deviceId")) node["deviceId"] = sim.DeviceCode;
                    else if (node.ContainsKey("id")) node["id"] = sim.DeviceCode;
                    if (node.ContainsKey("pumpStatus")) node["pumpStatus"] = opState;
                    if (node.ContainsKey("timestamp")) node["timestamp"] = DateTime.UtcNow.ToString("O");
                    if (applyJitter && sim.JitterPercent > 0) ApplyNumericJitter(node, sim.JitterPercent / 100.0, opState);
                    return node.ToJsonString();
                }
            }
            catch { /* fall back to default */ }
        }

        return JsonSerializer.Serialize(new
        {
            deviceId = sim.DeviceCode,
            pumpStatus = opState,
            voltage = Math.Round(225 + _rng.NextDouble() * 10, 1),
            current = opState == "ON" ? Math.Round(3.8 + _rng.NextDouble() * 1.1, 2) : 0.0,
            pressure = opState == "ON" ? Math.Round(2.2 + _rng.NextDouble() * 0.6, 2) : 0.0,
            flowRate = opState == "ON" ? Math.Round(22 + _rng.NextDouble() * 6, 1) : 0.0,
            motorTemperature = Math.Round(35 + _rng.NextDouble() * 12, 1),
            waterLevel = Math.Round(60 + _rng.NextDouble() * 25, 0),
            faultCode = (string?)null,
            timestamp = DateTime.UtcNow.ToString("O")
        });
    }

    private static string BuildFaultPayload(SimulationDeviceDocument sim)
    {
        if (!string.IsNullOrWhiteSpace(sim.CustomPayloadJson))
        {
            try
            {
                var node = JsonNode.Parse(sim.CustomPayloadJson)?.AsObject();
                if (node is not null)
                {
                    if (node.ContainsKey("pumpStatus")) node["pumpStatus"] = "FAULT";
                    if (node.ContainsKey("status")) node["status"] = "FAULT";
                    if (node.ContainsKey("faultCode")) node["faultCode"] = "E_SIM_FAULT";
                    if (node.ContainsKey("timestamp")) node["timestamp"] = DateTime.UtcNow.ToString("O");
                    return node.ToJsonString();
                }
            }
            catch { /* fallback */ }
        }
        return JsonSerializer.Serialize(new { deviceId = sim.DeviceCode, pumpStatus = "FAULT", faultCode = "E_OVERCURRENT", timestamp = DateTime.UtcNow.ToString("O") });
    }

    private void ApplyNumericJitter(JsonObject obj, double fraction, string opState)
    {
        foreach (var kv in obj.ToList())
        {
            if (kv.Value is JsonObject child)
            {
                ApplyNumericJitter(child, fraction, opState);
            }
            else if (kv.Value is JsonValue val && val.TryGetValue<double>(out var num))
            {
                if (kv.Key.Equals("timestamp", StringComparison.OrdinalIgnoreCase)) continue;
                // Zero out pump current/flow/pressure cleanly when stopped
                if (opState == "OFF" && kv.Key is "current" or "pressure" or "flowRate")
                {
                    obj[kv.Key] = 0;
                    continue;
                }
                if (num == 0) continue;
                var delta = Math.Abs(num) * fraction;
                obj[kv.Key] = Math.Round(num + (_rng.NextDouble() * 2 - 1) * delta, 2);
            }
        }
    }

    private static string ApplyCommandToState(string? cmdName, string current) => (cmdName ?? "").Trim().ToUpperInvariant() switch
    {
        "START" or "ON" => "ON",
        "STOP" or "OFF" => "OFF",
        "RESET_FAULT" => "OFF",
        _ => current
    };

    private static async Task PublishRawAsync(IMqttClient client, string topic, string payload, CancellationToken ct = default)
    {
        var msg = new MqttApplicationMessageBuilder()
            .WithTopic(topic)
            .WithPayload(payload)
            .WithQualityOfServiceLevel(MqttQualityOfServiceLevel.AtLeastOnce)
            .WithRetainFlag(false)
            .Build();
        await client.PublishAsync(msg, ct);
    }

    private async Task AppendLogAsync(string simId, string direction, string topic, string summary, CancellationToken ct)
    {
        try
        {
            var entry = new SimLogEntry
            {
                TimestampUtc = DateTime.UtcNow,
                Direction = direction,
                Topic = topic,
                Summary = summary.Length > 360 ? summary[..360] + "..." : summary
            };
            await _mongo.SimulationDevices.UpdateOneAsync(
                s => s.Id == simId,
                Builders<SimulationDeviceDocument>.Update.PushEach(s => s.RecentLogs, [entry], position: 0, slice: 40),
                cancellationToken: ct);
        }
        catch { /* ignore log write errors */ }
    }
}

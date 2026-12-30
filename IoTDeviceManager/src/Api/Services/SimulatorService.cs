using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using Microsoft.Extensions.Options;
using MongoDB.Driver;
using MQTTnet;
using MQTTnet.Client;
using MQTTnet.Protocol;

namespace IoTDeviceManager.Api.Services;

/// <summary>
/// Optional simulation lab worker. STRICTLY OFF by default (Simulators__Enabled=false).
/// Communicates exclusively over separate MQTT client connections in an isolated namespace (sim/...).
/// Never writes simulated telemetry or status directly into the dashboard or operational collections.
/// </summary>
public sealed class SimulatorService : BackgroundService
{
    private readonly MongoContext _mongo;
    private readonly SimulatorsOptions _simOpts;
    private readonly AppModeOptions _modeOpts;
    private readonly SecretProtector _protector;
    private readonly ILogger<SimulatorService> _logger;
    private readonly MqttFactory _factory = new();
    private readonly ConcurrentDictionary<string, CancellationTokenSource> _runners = new();
    private readonly Random _rng = new();

    public bool IsEnabled => _simOpts.Enabled && !_modeOpts.ReadOnly;

    public SimulatorService(
        MongoContext mongo,
        IOptions<SimulatorsOptions> simOpts,
        IOptions<AppModeOptions> modeOpts,
        SecretProtector protector,
        ILogger<SimulatorService> logger)
    {
        _mongo = mongo;
        _simOpts = simOpts.Value;
        _modeOpts = modeOpts.Value;
        _protector = protector;
        _logger = logger;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        if (!IsEnabled)
        {
            _logger.LogInformation("Simulation lab is DISABLED (Simulators__Enabled={En}). Zero virtual device tasks started.", _simOpts.Enabled);
            return;
        }

        _logger.LogInformation("Simulation lab is ENABLED (isolated namespace only).");
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                var sims = await _mongo.SimulationDevices.Find(s => s.IsRunning).ToListAsync(stoppingToken);
                var runningIds = sims.Select(s => s.Id).ToHashSet();

                foreach (var id in _runners.Keys.ToList())
                {
                    if (!runningIds.Contains(id) && _runners.TryRemove(id, out var cts))
                    {
                        cts.Cancel();
                        cts.Dispose();
                    }
                }

                foreach (var sim in sims)
                {
                    if (!_runners.ContainsKey(sim.Id))
                    {
                        var cts = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
                        if (_runners.TryAdd(sim.Id, cts))
                            _ = Task.Run(() => RunVirtualDeviceAsync(sim.Id, cts.Token), cts.Token);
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
            await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
        }
    }

    public async Task StopVirtualDeviceAsync(string id)
    {
        if (_runners.TryRemove(id, out var cts))
        {
            cts.Cancel();
            cts.Dispose();
        }
        await _mongo.SimulationDevices.UpdateOneAsync(s => s.Id == id, Builders<SimulationDeviceDocument>.Update.Set(s => s.IsRunning, false));
    }

    private async Task RunVirtualDeviceAsync(string simId, CancellationToken ct)
    {
        using var client = _factory.CreateMqttClient();
        var sim = await _mongo.SimulationDevices.Find(s => s.Id == simId).FirstOrDefaultAsync(ct);
        if (sim is null) return;

        var broker = await _mongo.Brokers.Find(b => b.Id == sim.BrokerId && !b.IsArchived).FirstOrDefaultAsync(ct);
        if (broker is null) return;

        var ns = string.IsNullOrWhiteSpace(sim.TopicNamespace) ? "sim" : sim.TopicNamespace.Trim('/');
        if (!ns.StartsWith("sim", StringComparison.OrdinalIgnoreCase) && !ns.StartsWith("test", StringComparison.OrdinalIgnoreCase))
            ns = "sim/" + ns;

        var optsBuilder = new MqttClientOptionsBuilder()
            .WithClientId($"sim-{sim.DeviceCode}-{Guid.NewGuid():N}"[..24])
            .WithTcpServer(broker.Host, broker.Port)
            .WithWillTopic($"{ns}/{sim.DeviceCode}/status")
            .WithWillPayload(JsonSerializer.Serialize(new { deviceId = sim.DeviceCode, status = "OFFLINE" }));

        if (!string.IsNullOrEmpty(broker.Username) && !string.IsNullOrEmpty(broker.PasswordEncrypted))
        {
            if (_protector.TryUnprotect(broker.PasswordEncrypted, out var pw, out _))
                optsBuilder.WithCredentials(broker.Username, pw);
        }

        if (broker.UseTls)
            optsBuilder.WithTlsOptions(t => t.UseTls(true).WithAllowUntrustedCertificates(broker.AllowUntrustedCerts));

        var pumpStatus = sim.PumpStatus;
        client.ApplicationMessageReceivedAsync += async e =>
        {
            var raw = Encoding.UTF8.GetString(e.ApplicationMessage.PayloadSegment);
            try
            {
                using var doc = JsonDocument.Parse(raw);
                var cmdId = doc.RootElement.TryGetProperty("commandId", out var cidEl) ? cidEl.GetString() : null;
                var cmdName = doc.RootElement.TryGetProperty("command", out var cmdEl) ? cmdEl.GetString() : null;
                if (cmdName == "START") pumpStatus = "ON";
                else if (cmdName == "STOP") pumpStatus = "OFF";
                else if (cmdName == "RESET_FAULT") pumpStatus = "OFF";

                var ack = JsonSerializer.Serialize(new
                {
                    deviceId = sim.DeviceCode,
                    commandId = cmdId,
                    status = "SUCCESS",
                    pumpStatus
                });
                var ackMsg = new MqttApplicationMessageBuilder()
                    .WithTopic($"{ns}/{sim.DeviceCode}/ack")
                    .WithPayload(ack)
                    .WithQualityOfServiceLevel(MqttQualityOfServiceLevel.AtLeastOnce)
                    .WithRetainFlag(false)
                    .Build();
                await client.PublishAsync(ackMsg, ct);
            }
            catch { /* ignore malformed command */ }
        };

        try
        {
            await client.ConnectAsync(optsBuilder.Build(), ct);
            await client.SubscribeAsync($"{ns}/{sim.DeviceCode}/command", MqttQualityOfServiceLevel.AtLeastOnce, ct);

            while (!ct.IsCancellationRequested && client.IsConnected)
            {
                var current = await _mongo.SimulationDevices.Find(s => s.Id == simId).FirstOrDefaultAsync(ct);
                if (current is null || !current.IsRunning) break;

                if (current.Scenario == "Offline")
                {
                    await Task.Delay(TimeSpan.FromSeconds(5), ct);
                    continue;
                }

                var payload = current.Scenario switch
                {
                    "MalformedJson" => "{bad json from simulator",
                    "Custom" when !string.IsNullOrWhiteSpace(current.CustomPayloadJson) => current.CustomPayloadJson,
                    "Fault" => JsonSerializer.Serialize(new
                    {
                        deviceId = current.DeviceCode,
                        pumpStatus = "FAULT",
                        voltage = 248.5,
                        current = 11.4,
                        pressure = 0.2,
                        flowRate = 0.0,
                        motorTemperature = 88.2,
                        waterLevel = 12,
                        faultCode = "E_OVERCURRENT",
                        timestamp = DateTime.UtcNow.ToString("O")
                    }),
                    _ => JsonSerializer.Serialize(new
                    {
                        deviceId = current.DeviceCode,
                        pumpStatus,
                        voltage = Math.Round(225 + _rng.NextDouble() * 10, 1),
                        current = pumpStatus == "ON" ? Math.Round(3.8 + _rng.NextDouble() * 1.1, 2) : 0.0,
                        pressure = pumpStatus == "ON" ? Math.Round(2.2 + _rng.NextDouble() * 0.6, 2) : 0.0,
                        flowRate = pumpStatus == "ON" ? Math.Round(22 + _rng.NextDouble() * 6, 1) : 0.0,
                        motorTemperature = Math.Round(35 + _rng.NextDouble() * 12, 1),
                        waterLevel = Math.Round(60 + _rng.NextDouble() * 25, 0),
                        faultCode = (string?)null,
                        timestamp = DateTime.UtcNow.ToString("O")
                    })
                };

                await client.PublishAsync(new MqttApplicationMessageBuilder()
                    .WithTopic($"{ns}/{current.DeviceCode}/telemetry")
                    .WithPayload(payload)
                    .WithQualityOfServiceLevel(MqttQualityOfServiceLevel.AtLeastOnce)
                    .WithRetainFlag(false)
                    .Build(), ct);

                await _mongo.SimulationDevices.UpdateOneAsync(
                    s => s.Id == simId,
                    Builders<SimulationDeviceDocument>.Update.Set(s => s.LastPublishedUtc, DateTime.UtcNow).Set(s => s.PumpStatus, pumpStatus),
                    cancellationToken: ct);

                await Task.Delay(TimeSpan.FromSeconds(Math.Clamp(current.PublishIntervalSeconds, 2, 120)), ct);
            }
        }
        catch (OperationCanceledException) when (ct.IsCancellationRequested) { }
        catch (Exception ex)
        {
            _logger.LogWarning(ex, "Simulator {DeviceCode} exited", sim.DeviceCode);
        }
        finally
        {
            _runners.TryRemove(simId, out _);
        }
    }
}

using System.Collections.Concurrent;
using System.Net.Security;
using System.Net.Sockets;
using System.Security.Authentication;
using System.Security.Cryptography.X509Certificates;
using System.Text;
using System.Threading.Channels;
using IoTDeviceManager.Api.Hubs;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using Microsoft.Extensions.Options;
using MongoDB.Driver;
using MQTTnet;
using MQTTnet.Adapter;
using MQTTnet.Client;
using MQTTnet.Exceptions;
using MQTTnet.Formatter;
using MQTTnet.Protocol;

namespace IoTDeviceManager.Api.Services;

public sealed record BrokerTestResult(
    bool Success,
    string ErrorCategory, // None | DestinationBlocked | Dns | Tcp | Tls | Authentication | SubscriptionAuth | Timeout | CredentialError | Unknown
    string Message,
    long LatencyMs);

public sealed record MqttPublishResult(bool Success, string? Error);

/// <summary>
/// Per-broker asynchronous MQTT client manager running as a BackgroundService.
/// Enforces fenced MongoDB leases, bounded queues, exponential backoff with jitter,
/// dynamic subscriptions, heartbeat timeout monitoring, and pending command expiry.
/// </summary>
public sealed class MqttWorkerService : BackgroundService
{
    private readonly MongoContext _mongo;
    private readonly SecretProtector _protector;
    private readonly DestinationGuard _destGuard;
    private readonly TelemetryProcessor _processor;
    private readonly HubEventDispatcher _hub;
    private readonly AuditService _audit;
    private readonly MqttOptions _mqttOpts;
    private readonly AppModeOptions _modeOpts;
    private readonly SafetyOptions _safetyOpts;
    private readonly RuntimeSettingsService _runtimeSettings;
    private readonly ILogger<MqttWorkerService> _logger;
    private readonly string _instanceId = $"{Environment.MachineName}-{Guid.NewGuid():N}"[..24];
    private readonly MqttFactory _factory = new();

    private readonly ConcurrentDictionary<long, BrokerRuntime> _brokers = new();
    private readonly Channel<IncomingMqttMessage> _queue;
    private readonly ConcurrentDictionary<string, long> _consoleFilters = new(); // "brokerId|filter" -> brokerId

    public bool IsIngestionActive
    {
        get
        {
            var cur = _runtimeSettings.Current;
            return cur.IngestionEnabled && !cur.ReadOnly;
        }
    }
    public int QueueDepth => _queue.Reader.CanCount ? _queue.Reader.Count : 0;
    public int QueueCapacity => _mqttOpts.MaxQueueCapacity;
    public string InstanceId => _instanceId;

    private sealed class BrokerRuntime
    {
        public required long BrokerId { get; init; }
        public required IMqttClient Client { get; init; }
        public required CancellationTokenSource Cts { get; init; }
        public HashSet<string> Subscriptions { get; } = new(StringComparer.Ordinal);
        public long FenceToken { get; set; }
        public volatile bool Connected;
    }

    public MqttWorkerService(
        MongoContext mongo,
        SecretProtector protector,
        DestinationGuard destGuard,
        TelemetryProcessor processor,
        HubEventDispatcher hub,
        AuditService audit,
        IOptions<MqttOptions> mqttOpts,
        IOptions<AppModeOptions> modeOpts,
        IOptions<SafetyOptions> safetyOpts,
        RuntimeSettingsService runtimeSettings,
        ILogger<MqttWorkerService> logger)
    {
        _mongo = mongo;
        _protector = protector;
        _destGuard = destGuard;
        _processor = processor;
        _hub = hub;
        _audit = audit;
        _mqttOpts = mqttOpts.Value;
        _modeOpts = modeOpts.Value;
        _safetyOpts = safetyOpts.Value;
        _runtimeSettings = runtimeSettings;
        _logger = logger;

        _queue = Channel.CreateBounded<IncomingMqttMessage>(new BoundedChannelOptions(Math.Max(100, _mqttOpts.MaxQueueCapacity))
        {
            FullMode = BoundedChannelFullMode.Wait,
            SingleReader = false,
            SingleWriter = false
        });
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
            _logger.LogWarning(ex, "Initial runtime settings load failed; continuing with env defaults and retrying.");
        }

        _logger.LogInformation("MQTT ingestion worker started (active={Active}, instance={InstanceId}).", IsIngestionActive, _instanceId);

        // Start bounded queue consumer pool (supervision loop checks effective settings dynamically)
        var workers = Enumerable.Range(0, 2).Select(_ => Task.Run(() => ConsumeQueueAsync(stoppingToken), stoppingToken));
        var monitor = Task.Run(() => RunSupervisionLoopAsync(stoppingToken), stoppingToken);

        try
        {
            await Task.WhenAll(workers.Append(monitor));
        }
        catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
        {
            // Expected during graceful shutdown
        }
        catch (Exception ex)
        {
            _logger.LogError(ex, "MQTT worker loop terminated unexpectedly.");
        }
    }

    private async Task ConsumeQueueAsync(CancellationToken ct)
    {
        await foreach (var msg in _queue.Reader.ReadAllAsync(ct))
        {
            try
            {
                await _processor.ProcessAsync(msg, ct);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Error processing MQTT message on broker {BrokerId} topic {Topic}", msg.BrokerId, msg.Topic);
            }
        }
    }

    private async Task RunSupervisionLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await _runtimeSettings.GetAsync(ct: ct);
                if (!IsIngestionActive)
                {
                    foreach (var runningId in _brokers.Keys.ToList())
                        await DisconnectBrokerAsync(runningId, "MQTT ingestion paused in System Settings", ct);
                    await Task.Delay(TimeSpan.FromSeconds(5), ct);
                    continue;
                }

                var brokers = await _mongo.Brokers.Find(b => !b.IsArchived && b.IsActive).ToListAsync(ct);
                var activeIds = brokers.Select(b => b.Id).ToHashSet();

                // Disconnect removed/inactive brokers
                foreach (var runningId in _brokers.Keys.ToList())
                {
                    if (!activeIds.Contains(runningId))
                        await DisconnectBrokerAsync(runningId, "Broker deactivated or archived", ct);
                }

                // Ensure active brokers hold lease & connection
                foreach (var broker in brokers)
                {
                    if (_brokers.TryGetValue(broker.Id, out var existing))
                    {
                        var (renewed, _) = await _mongo.TryAcquireLeaseAsync(
                            broker.Id, _instanceId, TimeSpan.FromSeconds(Math.Max(15, _mqttOpts.LeaseSeconds)), ct);
                        if (!renewed)
                        {
                            await DisconnectBrokerAsync(broker.Id, "Lost ingestion lease to another instance", ct);
                        }
                        else if (existing.Connected)
                        {
                            await SyncSubscriptionsAsync(broker.Id, ct);
                        }
                    }
                    else
                    {
                        _ = Task.Run(() => ConnectBrokerWithBackoffAsync(broker.Id, ct), ct);
                    }
                }

                // Check heartbeat timeouts & pending command expiry
                await CheckHeartbeatsAndTimeoutsAsync(ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Error in MQTT supervision loop");
            }

            try
            {
                await Task.Delay(TimeSpan.FromSeconds(5), ct);
            }
            catch (OperationCanceledException) when (ct.IsCancellationRequested)
            {
                break;
            }
        }

        // Graceful shutdown with a bounded timeout so Render rolling restarts never hang waiting on MQTT/Atlas
        using var shutdownCts = new CancellationTokenSource(TimeSpan.FromSeconds(4));
        foreach (var id in _brokers.Keys.ToList())
        {
            try
            {
                await DisconnectBrokerAsync(id, "Service shutting down", shutdownCts.Token);
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Ignoring error while disconnecting broker {BrokerId} during shutdown.", id);
            }
        }
    }

    public async Task ConnectBrokerNowAsync(long brokerId, CancellationToken ct = default)
    {
        if (!IsIngestionActive)
            throw new InvalidOperationException("MQTT ingestion is disabled in current runtime configuration (Mqtt__IngestionEnabled=false or App__ReadOnly=true).");

        if (_brokers.TryGetValue(brokerId, out var rt) && rt.Connected)
            return;

        await DisconnectBrokerAsync(brokerId, "Manual reconnect requested", ct);
        _ = Task.Run(() => ConnectBrokerWithBackoffAsync(brokerId, CancellationToken.None), CancellationToken.None);
    }

    public async Task DisconnectBrokerAsync(long brokerId, string reason, CancellationToken ct = default)
    {
        if (_brokers.TryRemove(brokerId, out var rt))
        {
            try
            {
                rt.Cts.Cancel();
                if (rt.Client.IsConnected)
                    await rt.Client.DisconnectAsync(cancellationToken: ct);
                rt.Client.Dispose();
                rt.Cts.Dispose();
            }
            catch { /* best effort cleanup */ }
        }

        try { await _mongo.ReleaseLeaseAsync(brokerId, _instanceId, ct); } catch { /* best effort */ }
        try { await UpdateBrokerStateAsync(brokerId, "Disconnected", reason, null, ct); } catch { /* best effort */ }
    }

    public async Task SyncSubscriptionsAsync(long brokerId, CancellationToken ct = default)
    {
        if (!_brokers.TryGetValue(brokerId, out var rt) || !rt.Client.IsConnected)
            return;

        var devices = await _mongo.Devices.Find(d => d.BrokerId == brokerId && !d.IsArchived && d.IsActive).ToListAsync(ct);
        var desired = new HashSet<string>(StringComparer.Ordinal);
        foreach (var d in devices)
        {
            if (!string.IsNullOrWhiteSpace(d.TelemetryTopic)) desired.Add(d.TelemetryTopic);
            if (!string.IsNullOrWhiteSpace(d.StatusTopic)) desired.Add(d.StatusTopic);
            if (!string.IsNullOrWhiteSpace(d.AckTopic)) desired.Add(d.AckTopic);
        }
        foreach (var key in _consoleFilters.Keys)
        {
            if (key.StartsWith($"{brokerId}|", StringComparison.Ordinal))
                desired.Add(key[(key.IndexOf('|') + 1)..]);
        }

        var toAdd = desired.Except(rt.Subscriptions).ToList();
        var toRemove = rt.Subscriptions.Except(desired).ToList();

        foreach (var topic in toAdd)
        {
            try
            {
                var filterBuilder = new MqttTopicFilterBuilder()
                    .WithTopic(topic)
                    .WithAtLeastOnceQoS();
                if (rt.Client.Options.ProtocolVersion == MqttProtocolVersion.V500)
                    filterBuilder.WithRetainAsPublished(true);
                var filter = filterBuilder.Build();
                await rt.Client.SubscribeAsync(filter, ct);
                rt.Subscriptions.Add(topic);
            }
            catch (Exception ex)
            {
                _logger.LogWarning(ex, "Failed to subscribe to '{Topic}' on broker {BrokerId}", topic, brokerId);
            }
        }

        foreach (var topic in toRemove)
        {
            try
            {
                await rt.Client.UnsubscribeAsync(topic, ct);
                rt.Subscriptions.Remove(topic);
            }
            catch { /* ignore */ }
        }

        await _mongo.Brokers.UpdateOneAsync(
            b => b.Id == brokerId,
            Builders<MqttBrokerDocument>.Update.Set(b => b.ActiveSubscriptions, rt.Subscriptions.OrderBy(s => s).ToList()),
            cancellationToken: ct);
    }

    public async Task AddConsoleSubscriptionAsync(long brokerId, string filter, CancellationToken ct = default)
    {
        _consoleFilters[$"{brokerId}|{filter}"] = brokerId;
        await SyncSubscriptionsAsync(brokerId, ct);
    }

    public async Task RemoveConsoleSubscriptionAsync(long brokerId, string filter, CancellationToken ct = default)
    {
        _consoleFilters.TryRemove($"{brokerId}|{filter}", out _);
        await SyncSubscriptionsAsync(brokerId, ct);
    }

    private async Task ConnectBrokerWithBackoffAsync(long brokerId, CancellationToken appCt)
    {
        var (acquired, fenceToken) = await _mongo.TryAcquireLeaseAsync(
            brokerId, _instanceId, TimeSpan.FromSeconds(Math.Max(15, _mqttOpts.LeaseSeconds)), appCt);
        if (!acquired) return;

        var client = _factory.CreateMqttClient();
        var cts = CancellationTokenSource.CreateLinkedTokenSource(appCt);
        var rt = new BrokerRuntime { BrokerId = brokerId, Client = client, Cts = cts, FenceToken = fenceToken };
        if (!_brokers.TryAdd(brokerId, rt))
        {
            client.Dispose();
            cts.Dispose();
            return;
        }

        client.ApplicationMessageReceivedAsync += async e =>
        {
            var payloadBytes = e.ApplicationMessage.PayloadSegment.Array is null
                ? []
                : e.ApplicationMessage.PayloadSegment.ToArray();
            var raw = Encoding.UTF8.GetString(payloadBytes);
            var incoming = new IncomingMqttMessage(
                brokerId,
                e.ApplicationMessage.Topic ?? "",
                raw,
                payloadBytes.Length,
                (int)e.ApplicationMessage.QualityOfServiceLevel,
                e.ApplicationMessage.Retain,
                DateTime.UtcNow);
            await _queue.Writer.WriteAsync(incoming, cts.Token);
        };

        client.DisconnectedAsync += async e =>
        {
            rt.Connected = false;
            var reason = e.ReasonString ?? e.Reason.ToString();
            await UpdateBrokerStateAsync(brokerId, "Disconnected", reason, null, CancellationToken.None);
        };

        var attempt = 0;
        var rng = new Random();
        while (!cts.Token.IsCancellationRequested)
        {
            var broker = await _mongo.Brokers.Find(b => b.Id == brokerId && !b.IsArchived && b.IsActive).FirstOrDefaultAsync(cts.Token);
            if (broker is null) break;

            var dest = await _destGuard.ValidateAsync(broker.Host, broker.Port, cts.Token);
            if (!dest.Allowed)
            {
                await UpdateBrokerStateAsync(brokerId, "Error", dest.Error, null, cts.Token);
                await Task.Delay(TimeSpan.FromSeconds(30), cts.Token);
                continue;
            }

            if (broker.CredentialRequiresReentry)
            {
                await UpdateBrokerStateAsync(brokerId, "Error", "Stored credentials require re-entry before connecting.", null, cts.Token);
                await Task.Delay(TimeSpan.FromSeconds(30), cts.Token);
                continue;
            }

            var (options, credErr) = BuildClientOptions(broker, broker.ClientId);
            if (options is null)
            {
                await _mongo.Brokers.UpdateOneAsync(
                    b => b.Id == brokerId,
                    Builders<MqttBrokerDocument>.Update
                        .Set(b => b.CredentialRequiresReentry, true)
                        .Set(b => b.CredentialError, credErr),
                    cancellationToken: cts.Token);
                await UpdateBrokerStateAsync(brokerId, "Error", credErr, null, cts.Token);
                await Task.Delay(TimeSpan.FromSeconds(30), cts.Token);
                continue;
            }

            try
            {
                await UpdateBrokerStateAsync(brokerId, attempt == 0 ? "Connecting" : "Reconnecting", null, null, cts.Token);
                using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(cts.Token);
                timeoutCts.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(broker.ConnectTimeoutSeconds, 5, 60)));

                await client.ConnectAsync(options, timeoutCts.Token);
                rt.Connected = true;
                attempt = 0;

                await _mongo.Brokers.UpdateOneAsync(
                    b => b.Id == brokerId,
                    Builders<MqttBrokerDocument>.Update
                        .Set(b => b.ConnectionState, "Connected")
                        .Set(b => b.LastConnectedUtc, DateTime.UtcNow)
                        .Set(b => b.LastDisconnectReason, null)
                        .Set(b => b.NextRetryUtc, null)
                        .Set(b => b.OwnerInstanceId, _instanceId)
                        .Set(b => b.FenceToken, fenceToken),
                    cancellationToken: cts.Token);
                await _hub.SendBrokerStatusAsync(broker.SiteId, new { brokerId, connectionState = "Connected", lastConnectedUtc = DateTime.UtcNow }, cts.Token);
                await SyncSubscriptionsAsync(brokerId, cts.Token);

                // Wait until disconnected
                while (client.IsConnected && !cts.Token.IsCancellationRequested)
                    await Task.Delay(TimeSpan.FromSeconds(2), cts.Token);
            }
            catch (OperationCanceledException) when (cts.Token.IsCancellationRequested)
            {
                break;
            }
            catch (Exception ex)
            {
                attempt++;
                var (cat, msg) = ClassifyMqttError(ex);
                var baseSec = Math.Clamp(broker.ReconnectBaseSeconds, 1, 60);
                var maxSec = Math.Clamp(broker.ReconnectMaxSeconds, baseSec, 300);
                var exp = Math.Min(maxSec, baseSec * Math.Pow(2, Math.Min(attempt, 8)));
                var delaySec = exp + rng.NextDouble() * 2.0;
                var nextRetry = DateTime.UtcNow.AddSeconds(delaySec);

                _logger.LogWarning("Broker {BrokerId} connection error ({Category}): {Message}. Retrying in {Delay:0.1}s", brokerId, cat, msg, delaySec);
                await UpdateBrokerStateAsync(brokerId, "Error", $"{cat}: {msg}", nextRetry, cts.Token);
                await Task.Delay(TimeSpan.FromSeconds(delaySec), cts.Token);
            }
        }
    }

    /// <summary>
    /// Tests a broker configuration using a temporary unique client ID WITHOUT disconnecting any live client.
    /// </summary>
    public async Task<BrokerTestResult> TestConnectionAsync(MqttBrokerDocument broker, string? overridePassword = null, CancellationToken ct = default)
    {
        var sw = System.Diagnostics.Stopwatch.StartNew();
        var dest = await _destGuard.ValidateAsync(broker.Host, broker.Port, ct);
        if (!dest.Allowed)
            return new(false, "DestinationBlocked", dest.Error!, sw.ElapsedMilliseconds);

        var tempClientId = $"iotdm-probe-{Guid.NewGuid():N}"[..24];
        var (options, credErr) = BuildClientOptions(broker, tempClientId, overridePassword);
        if (options is null)
            return new(false, "CredentialError", credErr ?? "Credential could not be decrypted.", sw.ElapsedMilliseconds);

        using var client = _factory.CreateMqttClient();
        try
        {
            using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeoutCts.CancelAfter(TimeSpan.FromSeconds(Math.Clamp(broker.ConnectTimeoutSeconds, 3, 25)));
            var connResult = await client.ConnectAsync(options, timeoutCts.Token);
            if (connResult.ResultCode != MqttClientConnectResultCode.Success)
            {
                return new(false, "Authentication", $"Broker rejected connection: {connResult.ResultCode}.", sw.ElapsedMilliseconds);
            }

            // Probe harmless subscribe authorization on a dedicated probe topic
            var subRes = await client.SubscribeAsync(
                new MqttTopicFilterBuilder().WithTopic($"$iotdm/probe/{tempClientId}").WithAtMostOnceQoS().Build(),
                timeoutCts.Token);
            var subItem = subRes.Items.FirstOrDefault();
            if (subItem is not null && (int)subItem.ResultCode >= 0x80)
            {
                await client.DisconnectAsync(cancellationToken: ct);
                return new(false, "SubscriptionAuth", $"Connected, but broker denied subscription test ({subItem.ResultCode}).", sw.ElapsedMilliseconds);
            }

            await client.DisconnectAsync(cancellationToken: ct);
            return new(true, "None", $"Connected and authenticated cleanly to {broker.Host}:{broker.Port} ({(broker.UseTls ? "TLS" : "Plain")}).", sw.ElapsedMilliseconds);
        }
        catch (Exception ex)
        {
            var (cat, msg) = ClassifyMqttError(ex);
            return new(false, cat, msg, sw.ElapsedMilliseconds);
        }
    }

    public async Task<MqttPublishResult> PublishAsync(long brokerId, string topic, string payload, int qos, bool retain, CancellationToken ct = default)
    {
        if (!_brokers.TryGetValue(brokerId, out var rt) || !rt.Client.IsConnected)
            return new(false, "Broker is not currently connected.");

        try
        {
            var msg = new MqttApplicationMessageBuilder()
                .WithTopic(topic)
                .WithPayload(payload)
                .WithQualityOfServiceLevel((MqttQualityOfServiceLevel)Math.Clamp(qos, 0, 2))
                .WithRetainFlag(retain)
                .Build();

            var res = await rt.Client.PublishAsync(msg, ct);
            return res.IsSuccess
                ? new(true, null)
                : new(false, $"Broker rejected publish: {res.ReasonCode}.");
        }
        catch (Exception ex)
        {
            return new(false, ex.Message);
        }
    }

    private (MqttClientOptions? Options, string? Error) BuildClientOptions(
        MqttBrokerDocument broker, string clientId, string? overridePassword = null)
    {
        string password = "";
        if (overridePassword is not null)
        {
            password = overridePassword;
        }
        else if (!string.IsNullOrEmpty(broker.PasswordEncrypted))
        {
            if (!_protector.TryUnprotect(broker.PasswordEncrypted, out password, out var err))
                return (null, err);
        }

        var builder = new MqttClientOptionsBuilder()
            .WithClientId(clientId)
            .WithKeepAlivePeriod(TimeSpan.FromSeconds(Math.Clamp(broker.KeepAliveSeconds, 10, 600)))
            .WithCleanSession(broker.CleanStart)
            .WithProtocolVersion(broker.ProtocolVersion == "V500" ? MqttProtocolVersion.V500 : MqttProtocolVersion.V311);

        if (broker.Transport.Equals("WebSocket", StringComparison.OrdinalIgnoreCase))
        {
            var scheme = broker.UseTls ? "wss" : "ws";
            var path = string.IsNullOrWhiteSpace(broker.WebSocketPath) ? "/mqtt" : broker.WebSocketPath;
            builder.WithWebSocketServer(o => o.WithUri($"{scheme}://{broker.Host}:{broker.Port}{path}"));
        }
        else
        {
            builder.WithTcpServer(broker.Host, broker.Port);
        }

        if (!string.IsNullOrEmpty(broker.Username))
        {
            builder.WithCredentials(broker.Username, password);
        }

        if (broker.UseTls)
        {
            X509Certificate2? customCa = null;
            if (!string.IsNullOrEmpty(broker.CaCertificatePemEncrypted) &&
                _protector.TryUnprotect(broker.CaCertificatePemEncrypted, out var caPem, out _) &&
                !string.IsNullOrWhiteSpace(caPem))
            {
                customCa = X509Certificate2.CreateFromPem(caPem);
            }

            builder.WithTlsOptions(tls =>
            {
                tls.UseTls(true);
                tls.WithSslProtocols(SslProtocols.Tls12 | SslProtocols.Tls13);
                tls.WithAllowUntrustedCertificates(broker.AllowUntrustedCerts);
                tls.WithIgnoreCertificateChainErrors(broker.AllowUntrustedCerts);
                tls.WithIgnoreCertificateRevocationErrors(true);
                tls.WithCertificateValidationHandler(ctx =>
                {
                    if (broker.AllowUntrustedCerts) return true;
                    if (!broker.ValidateHostname && ctx.SslPolicyErrors == SslPolicyErrors.RemoteCertificateNameMismatch)
                        return true;
                    if (ctx.SslPolicyErrors == SslPolicyErrors.None)
                        return true;
                    if (customCa is not null && ctx.Certificate is not null)
                    {
                        using var chain = new X509Chain();
                        chain.ChainPolicy.ExtraStore.Add(customCa);
                        chain.ChainPolicy.VerificationFlags = X509VerificationFlags.AllowUnknownCertificateAuthority;
                        chain.ChainPolicy.RevocationMode = X509RevocationMode.NoCheck;
                        if (chain.Build(new X509Certificate2(ctx.Certificate)))
                        {
                            var root = chain.ChainElements[^1].Certificate;
                            return root.Thumbprint == customCa.Thumbprint;
                        }
                    }
                    return false;
                });
            });
        }

        return (builder.Build(), null);
    }

    private async Task CheckHeartbeatsAndTimeoutsAsync(CancellationToken ct)
    {
        var now = DateTime.UtcNow;

        // 1. Mark stale/offline devices whose heartbeat timed out
        var onlineDevices = await _mongo.Devices
            .Find(d => !d.IsArchived && d.IsActive && (d.AvailabilityState == "Online" || d.AvailabilityState == "Stale"))
            .ToListAsync(ct);

        foreach (var d in onlineDevices)
        {
            if (d.LastHeartbeatUtc is null) continue;
            var age = (now - d.LastHeartbeatUtc.Value).TotalSeconds;
            var timeout = Math.Max(15, d.HeartbeatTimeoutSeconds);

            if (d.AvailabilityState == "Online" && age > timeout)
            {
                await _mongo.Devices.UpdateOneAsync(
                    x => x.Id == d.Id,
                    Builders<DeviceDocument>.Update.Set(x => x.AvailabilityState, "Stale").Set(x => x.UpdatedAtUtc, now),
                    cancellationToken: ct);
                await _processor.RecordStatusChangeAsync(d, "Online", "Stale", d.OperationalState, $"No live heartbeat for {Math.Round(age)}s", false, now, ct);
            }
            else if (d.AvailabilityState == "Stale" && age > timeout * 2)
            {
                await _mongo.Devices.UpdateOneAsync(
                    x => x.Id == d.Id,
                    Builders<DeviceDocument>.Update.Set(x => x.AvailabilityState, "Offline").Set(x => x.UpdatedAtUtc, now),
                    cancellationToken: ct);
                await _processor.RecordStatusChangeAsync(d, "Stale", "Offline", d.OperationalState, $"Heartbeat timeout exceeded ({Math.Round(age)}s)", false, now, ct);
            }
        }

        // 2. Expire Pending/Published commands whose acknowledgement deadline passed
        var expiredCommands = await _mongo.Commands
            .Find(c => (c.Status == "Pending" || c.Status == "Published") && c.ExpiresAtUtc <= now)
            .Limit(100)
            .ToListAsync(ct);

        foreach (var cmd in expiredCommands)
        {
            await _mongo.Commands.UpdateOneAsync(
                c => c.Id == cmd.Id && (c.Status == "Pending" || c.Status == "Published"),
                Builders<DeviceCommandDocument>.Update
                    .Set(c => c.Status, "TimedOut")
                    .Set(c => c.ErrorMessage, "Command acknowledgement timed out. Physical outcome is UNKNOWN — inspect device status before retrying.")
                    .Set(c => c.CompletedAtUtc, now),
                cancellationToken: ct);

            await _hub.SendCommandUpdateAsync(cmd.DeviceId, new
            {
                commandId = cmd.CommandId,
                deviceId = cmd.DeviceId,
                status = "TimedOut",
                errorMessage = "Timed out — outcome unknown",
                completedAtUtc = now
            }, ct);
        }
    }

    private async Task UpdateBrokerStateAsync(long brokerId, string state, string? reason, DateTime? nextRetryUtc, CancellationToken ct)
    {
        var upd = Builders<MqttBrokerDocument>.Update
            .Set(b => b.ConnectionState, state)
            .Set(b => b.LastDisconnectReason, reason)
            .Set(b => b.NextRetryUtc, nextRetryUtc)
            .Set(b => b.UpdatedAtUtc, DateTime.UtcNow);
        if (state == "Disconnected")
            upd = upd.Set(b => b.LastDisconnectedUtc, DateTime.UtcNow);

        var broker = await _mongo.Brokers.FindOneAndUpdateAsync(
            b => b.Id == brokerId,
            upd,
            new FindOneAndUpdateOptions<MqttBrokerDocument> { ReturnDocument = ReturnDocument.After },
            ct);

        if (broker is not null)
        {
            await _hub.SendBrokerStatusAsync(broker.SiteId, new
            {
                brokerId,
                connectionState = state,
                lastDisconnectReason = reason,
                nextRetryUtc
            }, ct);
        }
    }

    private static (string Category, string Message) ClassifyMqttError(Exception ex)
    {
        if (ex is TaskCanceledException or TimeoutException)
            return ("Timeout", "Connection attempt timed out.");
        if (ex is AuthenticationException || ex.InnerException is AuthenticationException)
            return ("Tls", $"TLS certificate or handshake error: {ex.InnerException?.Message ?? ex.Message}");
        if (ex is MqttConnectingFailedException mcf)
        {
            if (mcf.ResultCode is MqttClientConnectResultCode.BadUserNameOrPassword or MqttClientConnectResultCode.NotAuthorized)
                return ("Authentication", $"Broker rejected credentials or authorization ({mcf.ResultCode}).");
            return ("Authentication", $"MQTT connect failed: {mcf.ResultCode}.");
        }
        if (ex is SocketException se || ex.InnerException is SocketException)
        {
            var inner = (ex as SocketException) ?? (SocketException)ex.InnerException!;
            if (inner.SocketErrorCode is SocketError.HostNotFound or SocketError.TryAgain or SocketError.NoData)
                return ("Dns", $"DNS lookup failed ({inner.SocketErrorCode}).");
            return ("Tcp", $"TCP connection failed ({inner.SocketErrorCode}).");
        }
        if (ex.Message.Contains("SSL", StringComparison.OrdinalIgnoreCase) || ex.Message.Contains("certificate", StringComparison.OrdinalIgnoreCase))
            return ("Tls", $"TLS validation error: {ex.Message}");
        return ("Unknown", ex.Message);
    }
}

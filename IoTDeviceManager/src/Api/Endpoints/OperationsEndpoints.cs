using System.Text;
using System.Text.Json;
using IoTDeviceManager.Api.Hubs;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using IoTDeviceManager.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Endpoints;

public static class OperationsEndpoints
{
    public sealed record SendCommandRequest(
        long DeviceId, string Command, bool ExplicitConfirmation, string? ConfirmDeviceCode, string? IdempotencyKey = null);

    public sealed record ConsoleSubscribeRequest(long BrokerId, string TopicFilter);
    public sealed record ConsolePublishRequest(long BrokerId, string Topic, string Payload, int Qos = 0, bool Retain = false);
    public sealed record SaveAlertRuleRequest(string Name, string? SiteId, long? DeviceId, string RuleType, string? FieldName, double? Threshold, string Severity = "Warning", bool IsActive = true);
    public sealed record SaveSimDeviceRequest(
        long? LinkedDeviceId = null,
        string? DeviceCode = null,
        string? Name = null,
        long BrokerId = 0,
        string TopicNamespace = "sim",
        string? TelemetryTopic = null,
        string? StatusTopic = null,
        string? CommandTopic = null,
        string? AckTopic = null,
        string Scenario = "Normal",
        string AckMode = "SUCCESS",
        string? CustomPayloadJson = null,
        double JitterPercent = 2.0,
        int PublishIntervalSeconds = 4);

    public sealed record UpdateSimDeviceRequest(
        string? Scenario = null,
        string? AckMode = null,
        string? CustomPayloadJson = null,
        double? JitterPercent = null,
        int? PublishIntervalSeconds = null,
        string? PumpStatus = null);

    public sealed record SimPublishRequest(string Kind = "telemetry");
    public sealed record SimReleaseAckRequest(string Status = "SUCCESS");
    public sealed record UpdateRuntimeSettingsRequest(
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
        bool ConfirmEnableRealCommands = false);
    public sealed record SaveCustomSettingRequest(string Key, string Value, string Category = "General", string? Description = null);

    public static void MapOperationsEndpoints(this IEndpointRouteBuilder app)
    {
        MapHealth(app);
        MapDashboard(app);
        MapTelemetryAndReports(app);
        MapCommands(app);
        MapConsole(app);
        MapAlerts(app);
        MapAuditAndSettings(app);
        MapSimulators(app);
    }

    private static void MapHealth(IEndpointRouteBuilder app)
    {
        app.MapGet("/health/live", () => Results.Ok(new { status = "Live", utc = DateTime.UtcNow }))
            .WithTags("Health").AllowAnonymous();

        app.MapGet("/health/ready", async (MongoContext mongo, MqttWorkerService worker, IOptions<AppModeOptions> modeOpts) =>
        {
            var mongoOk = await mongo.PingAsync();
            var status = mongoOk ? 200 : 503;
            return Results.Json(new
            {
                status = mongoOk ? "Ready" : "Unavailable",
                database = mongoOk ? "Connected" : "Unreachable",
                readOnly = modeOpts.Value.ReadOnly,
                ingestionEnabled = worker.IsIngestionActive,
                queueDepth = worker.QueueDepth,
                utc = DateTime.UtcNow
            }, statusCode: status);
        }).WithTags("Health").AllowAnonymous();
    }

    private static void MapDashboard(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/v1/dashboard", async (
            HttpContext http, MongoContext mongo, MqttWorkerService worker,
            IOptions<SafetyOptions> safetyOpts, IOptions<SimulatorsOptions> simOpts,
            string? siteId) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("devices.View") && !access.HasPermission("telemetry.View"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: devices.View");

            var devFilter = Builders<DeviceDocument>.Filter.Eq(d => d.IsArchived, false) & access.DeviceScopeFilter();
            if (!string.IsNullOrWhiteSpace(siteId))
                devFilter &= Builders<DeviceDocument>.Filter.Eq(d => d.SiteId, siteId);

            var devices = await mongo.Devices.Find(devFilter).ToListAsync(http.RequestAborted);
            var accessibleDevIds = devices.Select(d => d.Id).ToHashSet();
            var devBrokerIds = devices.Select(d => d.BrokerId).ToHashSet();

            var allBrokers = await mongo.Brokers.Find(b => !b.IsArchived).ToListAsync(http.RequestAborted);
            var visibleBrokers = allBrokers.Where(b => access.CanSeeBroker(b, devBrokerIds)).ToList();

            var since24h = DateTime.UtcNow.AddHours(-24);
            var msgFilter = Builders<MqttMessageDocument>.Filter.Gte(m => m.ReceivedAtUtc, since24h);
            if (!(access.IsSuperAdmin && access.AllResourcesScope))
            {
                msgFilter &= accessibleDevIds.Count > 0
                    ? Builders<MqttMessageDocument>.Filter.In(m => m.DeviceId, accessibleDevIds.Cast<long?>())
                    : Builders<MqttMessageDocument>.Filter.Eq(m => m.Id, -1L);
            }

            var recentMsgs = await mongo.Messages.Find(msgFilter).SortByDescending(m => m.ReceivedAtUtc).Limit(500).ToListAsync();
            var inboundCount = recentMsgs.Count(m => m.Direction == "Inbound");
            var outboundCount = recentMsgs.Count(m => m.Direction == "Outbound");

            // Group messages into hourly buckets (real counts only — zero fabricated data!)
            var rateSeries = recentMsgs
                .GroupBy(m => new DateTime(m.ReceivedAtUtc.Year, m.ReceivedAtUtc.Month, m.ReceivedAtUtc.Day, m.ReceivedAtUtc.Hour, 0, 0, DateTimeKind.Utc))
                .OrderBy(g => g.Key)
                .Select(g => new { hourUtc = g.Key, count = g.Count() })
                .ToList();

            var alertFilter = Builders<AlertDocument>.Filter.Ne(a => a.Status, "Recovered");
            if (!(access.IsSuperAdmin && access.AllResourcesScope))
            {
                alertFilter &= accessibleDevIds.Count > 0
                    ? Builders<AlertDocument>.Filter.In(a => a.DeviceId, accessibleDevIds)
                    : Builders<AlertDocument>.Filter.Eq(a => a.DeviceId, -1L);
            }
            var activeAlerts = await mongo.Alerts.Find(alertFilter).SortByDescending(a => a.TriggeredAtUtc).Limit(10).ToListAsync();

            return Results.Ok(new
            {
                totals = new
                {
                    brokersTotal = visibleBrokers.Count,
                    brokersConnected = visibleBrokers.Count(b => b.ConnectionState == "Connected"),
                    devicesTotal = devices.Count,
                    devicesOnline = devices.Count(d => d.AvailabilityState == "Online"),
                    devicesOffline = devices.Count(d => d.AvailabilityState == "Offline"),
                    devicesStale = devices.Count(d => d.AvailabilityState == "Stale"),
                    devicesUnknown = devices.Count(d => d.AvailabilityState is "WaitingForFirstMessage" or "Unknown"),
                    pumpsRunning = devices.Count(d => string.Equals(d.OperationalState, "ON", StringComparison.OrdinalIgnoreCase)),
                    pumpsStopped = devices.Count(d => string.Equals(d.OperationalState, "OFF", StringComparison.OrdinalIgnoreCase)),
                    faultsActive = devices.Count(d => d.HasFault),
                    messagesInbound24h = inboundCount,
                    messagesOutbound24h = outboundCount
                },
                messageRateSeries = rateSeries,
                latestAlerts = activeAlerts,
                recentDevices = devices.Take(8).Select(d => new
                {
                    d.Id, d.DeviceCode, d.Name, d.SiteId, d.DeviceTypeName,
                    d.AvailabilityState, d.OperationalState, d.HasFault, d.FaultCode, d.LastSeenUtc, d.LastMessageWasRetained
                }),
                runtimeHealth = new
                {
                    ingestionEnabled = worker.IsIngestionActive,
                    realCommandsEnabled = safetyOpts.Value.RealCommandsEnabled,
                    simulatorsEnabled = simOpts.Value.Enabled,
                    queueDepth = worker.QueueDepth,
                    queueCapacity = worker.QueueCapacity
                }
            });
        }).WithTags("Dashboard").RequireAuthorization();
    }

    private static void MapTelemetryAndReports(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/v1/telemetry", async (
            HttpContext http, MongoContext mongo,
            long? deviceId, string? siteId, long? brokerId, DateTime? fromUtc, DateTime? toUtc,
            int page = 1, int pageSize = 50) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("telemetry.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: telemetry.View");

            page = Math.Max(1, page);
            pageSize = Math.Clamp(pageSize, 1, 200);

            var allowedIds = await BuildScopedDeviceIdSetAsync(access, mongo, deviceId, siteId, brokerId);
            if (deviceId.HasValue && !allowedIds.Contains(deviceId.Value))
                return HttpContextAccessExtensions.ForbiddenProblem("Access to the requested device telemetry is denied.");

            var filter = allowedIds.Count > 0
                ? Builders<DeviceTelemetryDocument>.Filter.In(t => t.DeviceId, allowedIds)
                : Builders<DeviceTelemetryDocument>.Filter.Eq(t => t.DeviceId, -1L);

            if (fromUtc.HasValue) filter &= Builders<DeviceTelemetryDocument>.Filter.Gte(t => t.ReceivedAtUtc, fromUtc.Value.ToUniversalTime());
            if (toUtc.HasValue) filter &= Builders<DeviceTelemetryDocument>.Filter.Lte(t => t.ReceivedAtUtc, toUtc.Value.ToUniversalTime());

            var total = await mongo.Telemetry.CountDocumentsAsync(filter);
            var items = await mongo.Telemetry.Find(filter)
                .SortByDescending(t => t.ReceivedAtUtc).ThenByDescending(t => t.Id)
                .Skip((page - 1) * pageSize).Limit(pageSize)
                .ToListAsync(http.RequestAborted);

            return Results.Ok(new
            {
                total, page, pageSize,
                items = items.Select(t => new
                {
                    t.Id, t.BrokerId, t.SiteId, t.DeviceId, t.DeviceCode, t.Topic,
                    values = t.Values.ToDictionary(),
                    t.RawPayload, t.UnmappedFields, t.IsRetained, t.IsDuplicate,
                    t.DeviceTimestampUtc, t.ReceivedAtUtc
                })
            });
        }).WithTags("Telemetry").RequireAuthorization();

        app.MapGet("/api/v1/reports/export", async (
            HttpContext http, MongoContext mongo, IOptions<LimitsOptions> limits,
            string kind = "telemetry", string format = "json",
            long? deviceId = null, string? siteId = null, long? brokerId = null,
            DateTime? fromUtc = null, DateTime? toUtc = null) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("telemetry.Export") && !access.HasPermission("reports.Export"))
                return HttpContextAccessExtensions.ForbiddenProblem("Export requires explicit telemetry.Export or reports.Export permission.");

            var allowedIds = await BuildScopedDeviceIdSetAsync(access, mongo, deviceId, siteId, brokerId);
            if (deviceId.HasValue && !allowedIds.Contains(deviceId.Value))
                return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            var maxRows = Math.Clamp(limits.Value.MaxMessagesPerExport, 100, 50000);

            if (kind.Equals("messages", StringComparison.OrdinalIgnoreCase))
            {
                var mf = allowedIds.Count > 0
                    ? Builders<MqttMessageDocument>.Filter.In(m => m.DeviceId, allowedIds.Cast<long?>())
                    : Builders<MqttMessageDocument>.Filter.Eq(m => m.Id, -1L);
                if (fromUtc.HasValue) mf &= Builders<MqttMessageDocument>.Filter.Gte(m => m.ReceivedAtUtc, fromUtc.Value.ToUniversalTime());
                if (toUtc.HasValue) mf &= Builders<MqttMessageDocument>.Filter.Lte(m => m.ReceivedAtUtc, toUtc.Value.ToUniversalTime());

                var msgs = await mongo.Messages.Find(mf).SortByDescending(m => m.ReceivedAtUtc).Limit(maxRows).ToListAsync();
                if (format.Equals("csv", StringComparison.OrdinalIgnoreCase))
                {
                    var sb = new StringBuilder();
                    sb.AppendLine("Id,ReceivedAtUtc,Direction,BrokerId,DeviceCode,Topic,Qos,Retain,IsValidJson,PayloadRaw");
                    foreach (var m in msgs)
                        sb.AppendLine(string.Join(",", CsvSanitizer.Escape(m.Id), CsvSanitizer.Escape(m.ReceivedAtUtc), CsvSanitizer.Escape(m.Direction), CsvSanitizer.Escape(m.BrokerId), CsvSanitizer.Escape(m.DeviceCode), CsvSanitizer.Escape(m.Topic), CsvSanitizer.Escape(m.Qos), CsvSanitizer.Escape(m.Retain), CsvSanitizer.Escape(m.IsValidJson), CsvSanitizer.Escape(m.PayloadRaw)));
                    return Results.File(Encoding.UTF8.GetBytes(sb.ToString()), "text/csv", $"iotdm-messages-{DateTime.UtcNow:yyyyMMddHHmmss}.csv");
                }
                return Results.File(JsonSerializer.SerializeToUtf8Bytes(msgs, new JsonSerializerOptions { WriteIndented = true }), "application/json", $"iotdm-messages-{DateTime.UtcNow:yyyyMMddHHmmss}.json");
            }
            else
            {
                var tf = allowedIds.Count > 0
                    ? Builders<DeviceTelemetryDocument>.Filter.In(t => t.DeviceId, allowedIds)
                    : Builders<DeviceTelemetryDocument>.Filter.Eq(t => t.DeviceId, -1L);
                if (fromUtc.HasValue) tf &= Builders<DeviceTelemetryDocument>.Filter.Gte(t => t.ReceivedAtUtc, fromUtc.Value.ToUniversalTime());
                if (toUtc.HasValue) tf &= Builders<DeviceTelemetryDocument>.Filter.Lte(t => t.ReceivedAtUtc, toUtc.Value.ToUniversalTime());

                var rows = await mongo.Telemetry.Find(tf).SortByDescending(t => t.ReceivedAtUtc).Limit(maxRows).ToListAsync();
                if (format.Equals("csv", StringComparison.OrdinalIgnoreCase))
                {
                    var keys = rows.SelectMany(r => r.Values.Names).Distinct().OrderBy(k => k).ToList();
                    var sb = new StringBuilder();
                    sb.AppendLine(string.Join(",", new[] { "Id", "ReceivedAtUtc", "DeviceTimestampUtc", "DeviceCode", "Topic", "IsRetained" }.Concat(keys).Concat(["RawPayload"])));
                    foreach (var r in rows)
                    {
                        var cells = new List<string>
                        {
                            CsvSanitizer.Escape(r.Id), CsvSanitizer.Escape(r.ReceivedAtUtc), CsvSanitizer.Escape(r.DeviceTimestampUtc),
                            CsvSanitizer.Escape(r.DeviceCode), CsvSanitizer.Escape(r.Topic), CsvSanitizer.Escape(r.IsRetained)
                        };
                        foreach (var k in keys) cells.Add(CsvSanitizer.Escape(r.Values.TryGetValue(k, out var bv) ? BsonTypeMapper.MapToDotNetValue(bv) : null));
                        cells.Add(CsvSanitizer.Escape(r.RawPayload));
                        sb.AppendLine(string.Join(",", cells));
                    }
                    return Results.File(Encoding.UTF8.GetBytes(sb.ToString()), "text/csv", $"iotdm-telemetry-{DateTime.UtcNow:yyyyMMddHHmmss}.csv");
                }
                var dto = rows.Select(t => new { t.Id, t.BrokerId, t.SiteId, t.DeviceId, t.DeviceCode, t.Topic, values = t.Values.ToDictionary(), t.RawPayload, t.IsRetained, t.DeviceTimestampUtc, t.ReceivedAtUtc });
                return Results.File(JsonSerializer.SerializeToUtf8Bytes(dto, new JsonSerializerOptions { WriteIndented = true }), "application/json", $"iotdm-telemetry-{DateTime.UtcNow:yyyyMMddHHmmss}.json");
            }
        }).WithTags("Reports").RequireAuthorization();

        app.MapGet("/api/v1/reports/messages", async (
            HttpContext http, MongoContext mongo,
            long? brokerId, long? deviceId, string? siteId, string? direction, string? topic,
            DateTime? fromUtc, DateTime? toUtc, int page = 1, int pageSize = 50) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("reports.View") && !access.HasPermission("mqtt_console.View"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: reports.View");

            page = Math.Max(1, page);
            pageSize = Math.Clamp(pageSize, 1, 200);
            var allowedIds = await BuildScopedDeviceIdSetAsync(access, mongo, deviceId, siteId, brokerId);

            var filter = FilterDefinition<MqttMessageDocument>.Empty;
            if (!(access.IsSuperAdmin && access.AllResourcesScope))
            {
                filter &= allowedIds.Count > 0
                    ? Builders<MqttMessageDocument>.Filter.In(m => m.DeviceId, allowedIds.Cast<long?>())
                    : Builders<MqttMessageDocument>.Filter.Eq(m => m.Id, -1L);
            }
            if (brokerId.HasValue) filter &= Builders<MqttMessageDocument>.Filter.Eq(m => m.BrokerId, brokerId.Value);
            if (!string.IsNullOrWhiteSpace(direction)) filter &= Builders<MqttMessageDocument>.Filter.Eq(m => m.Direction, direction);
            if (!string.IsNullOrWhiteSpace(topic)) filter &= Builders<MqttMessageDocument>.Filter.Regex(m => m.Topic, new BsonRegularExpression(System.Text.RegularExpressions.Regex.Escape(topic.Trim()), "i"));
            if (fromUtc.HasValue) filter &= Builders<MqttMessageDocument>.Filter.Gte(m => m.ReceivedAtUtc, fromUtc.Value.ToUniversalTime());
            if (toUtc.HasValue) filter &= Builders<MqttMessageDocument>.Filter.Lte(m => m.ReceivedAtUtc, toUtc.Value.ToUniversalTime());

            var total = await mongo.Messages.CountDocumentsAsync(filter);
            var items = await mongo.Messages.Find(filter).SortByDescending(m => m.ReceivedAtUtc).ThenByDescending(m => m.Id)
                .Skip((page - 1) * pageSize).Limit(pageSize).ToListAsync();
            return Results.Ok(new { total, page, pageSize, items });
        }).WithTags("Reports").RequireAuthorization();

        app.MapGet("/api/v1/devices/{id:long}/status-history", async (long id, HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("devices.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: devices.View");
            var d = await mongo.Devices.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync();
            if (d is null) return HttpContextAccessExtensions.NotFoundProblem("Device not found.");
            if (!access.CanAccessDevice(d)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            var hist = await mongo.StatusHistory.Find(h => h.DeviceId == id).SortByDescending(h => h.ChangedAtUtc).ThenByDescending(h => h.Id).Limit(100).ToListAsync();
            return Results.Ok(hist);
        }).WithTags("Devices").RequireAuthorization();
    }

    private static void MapCommands(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/commands").WithTags("Commands").RequireAuthorization();

        group.MapGet("/", async (HttpContext http, MongoContext mongo, long? deviceId, string? siteId, int page = 1, int pageSize = 50) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("commands.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: commands.View");

            var allowedIds = await BuildScopedDeviceIdSetAsync(access, mongo, deviceId, siteId, null);
            if (deviceId.HasValue && !allowedIds.Contains(deviceId.Value))
                return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            var filter = allowedIds.Count > 0
                ? Builders<DeviceCommandDocument>.Filter.In(c => c.DeviceId, allowedIds)
                : Builders<DeviceCommandDocument>.Filter.Eq(c => c.DeviceId, -1L);
            var total = await mongo.Commands.CountDocumentsAsync(filter);
            var items = await mongo.Commands.Find(filter)
                .SortByDescending(c => c.RequestedAtUtc).ThenByDescending(c => c.Id)
                .Skip((Math.Max(1, page) - 1) * Math.Clamp(pageSize, 1, 100)).Limit(Math.Clamp(pageSize, 1, 100)).ToListAsync();
            return Results.Ok(new { total, items });
        });

        group.MapPost("/", async (
            SendCommandRequest req, HttpContext http, MongoContext mongo,
            MqttWorkerService worker, HubEventDispatcher hub, AuditService audit,
            RuntimeSettingsService runtimeSettings) =>
        {
            var eff = await runtimeSettings.GetAsync(ct: http.RequestAborted);
            var access = http.GetAccessContext();
            var cmd = req.Command.Trim().ToUpperInvariant();
            var neededPerm = cmd switch
            {
                "START" or "ON" => "commands.Start",
                "STOP" or "OFF" => "commands.Stop",
                "RESET_FAULT" => "commands.ResetFault",
                _ => "commands.Start"
            };

            if (!access.HasPermission(neededPerm))
                return HttpContextAccessExtensions.ForbiddenProblem($"Missing permission: {neededPerm}");

            var device = await mongo.Devices.Find(d => d.Id == req.DeviceId && !d.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (device is null) return HttpContextAccessExtensions.NotFoundProblem("Device not found.");
            if (!access.CanAccessDevice(device)) return HttpContextAccessExtensions.ForbiddenProblem("Access to this device is denied.");

            // Idempotency check
            if (!string.IsNullOrWhiteSpace(req.IdempotencyKey))
            {
                var dup = await mongo.Commands.Find(c => c.DeviceId == device.Id && c.IdempotencyKey == req.IdempotencyKey).FirstOrDefaultAsync();
                if (dup is not null) return Results.Ok(dup);
            }

            // Enforce hardware safety gates for REAL devices
            if (eff.ReadOnly)
                return Results.Problem(title: "Read-Only Mode", detail: "Commands are disabled in read-only mode.", statusCode: 403);

            if (!device.AllowCommands || string.IsNullOrWhiteSpace(device.CommandTopic))
                return Results.Problem(title: "Commands Disabled", detail: $"Device '{device.DeviceCode}' is configured as read-only / telemetry-only.", statusCode: 400);

            if (!device.PermittedCommands.Contains(cmd, StringComparer.OrdinalIgnoreCase))
                return Results.Problem(title: "Command Not Permitted", detail: $"Command '{cmd}' is not permitted on '{device.DeviceCode}'.", statusCode: 400);

            if (!req.ExplicitConfirmation || !string.Equals(req.ConfirmDeviceCode?.Trim(), device.DeviceCode, StringComparison.Ordinal))
                return Results.Problem(title: "Target Confirmation Required", detail: $"Confirm exact device code '{device.DeviceCode}' before issuing '{cmd}'.", statusCode: 400);

            var broker = await mongo.Brokers.Find(b => b.Id == device.BrokerId && !b.IsArchived).FirstOrDefaultAsync();
            if (broker is null) return Results.Problem(title: "Broker Missing", detail: "Associated broker not found.", statusCode: 400);

            if (!device.IsSimulated)
            {
                if (!eff.RealCommandsEnabled)
                    return Results.Problem(title: "Real Actuation Disabled", detail: "Real hardware commands are disabled. Super Admin can enable this in System Settings after safety checks.", statusCode: 403);
                if (!broker.UseTls || !broker.VerifiedPrivateTlsAcl)
                    return Results.Problem(title: "Safety Gate Blocked", detail: "Real commands require a private TLS broker with verified topic ACLs enabled in Broker Master.", statusCode: 403);
                if (!device.EquipmentReady)
                    return Results.Problem(title: "Equipment Not Ready", detail: "Equipment readiness is not confirmed on this device.", statusCode: 403);
                if (device.AvailabilityState != "Online" || device.LastHeartbeatUtc is null ||
                    (DateTime.UtcNow - device.LastHeartbeatUtc.Value).TotalSeconds > eff.MaxFreshnessSeconds)
                {
                    return Results.Problem(title: "Stale Device Status", detail: "Refusing real command because device status is not fresh/online.", statusCode: 409);
                }
            }

            // Create Pending record BEFORE publishing!
            var commandId = Guid.NewGuid().ToString();
            var now = DateTime.UtcNow;
            var timeoutSec = Math.Clamp(eff.CommandTimeoutSeconds, 5, 300);
            var payload = JsonSerializer.Serialize(new { deviceId = device.DeviceCode, commandId, command = cmd });
            var id = await mongo.NextIdAsync(CollectionNames.DeviceCommands, http.RequestAborted);

            var cmdDoc = new DeviceCommandDocument
            {
                Id = id,
                CommandId = commandId,
                IdempotencyKey = req.IdempotencyKey,
                BrokerId = device.BrokerId,
                SiteId = device.SiteId,
                DeviceId = device.Id,
                DeviceCode = device.DeviceCode,
                Command = cmd,
                Topic = device.CommandTopic!,
                PayloadJson = payload,
                IsSimulated = device.IsSimulated,
                Status = "Pending",
                RequestedByUserId = access.UserId,
                RequestedByUsername = access.Username,
                RequestedAtUtc = now,
                ExpiresAtUtc = now.AddSeconds(timeoutSec)
            };
            await mongo.Commands.InsertOneAsync(cmdDoc, cancellationToken: http.RequestAborted);

            // Publish non-retained command
            var pubRes = await worker.PublishAsync(device.BrokerId, device.CommandTopic!, payload, qos: 1, retain: false, ct: http.RequestAborted);
            if (!pubRes.Success)
            {
                await mongo.Commands.UpdateOneAsync(c => c.Id == id,
                    Builders<DeviceCommandDocument>.Update.Set(c => c.Status, "Failed").Set(c => c.ErrorMessage, pubRes.Error).Set(c => c.CompletedAtUtc, DateTime.UtcNow));
                await audit.LogAsync(access.UserId, access.Username, "CommandPublishFailed", "Commands", "Failed", "Device", device.Id.ToString(), device.SiteId, device.Id, summary: $"{cmd}: {pubRes.Error}", correlationId: commandId);
                return Results.Problem(title: "Publish Failed", detail: pubRes.Error, statusCode: 502);
            }

            // Record outbound message
            var msgId = await mongo.NextIdAsync(CollectionNames.MqttMessages, http.RequestAborted);
            await mongo.Messages.InsertOneAsync(new MqttMessageDocument
            {
                Id = msgId,
                BrokerId = device.BrokerId,
                SiteId = device.SiteId,
                DeviceId = device.Id,
                DeviceCode = device.DeviceCode,
                Direction = "Outbound",
                Topic = device.CommandTopic!,
                Qos = 1,
                Retain = false,
                PayloadRaw = payload,
                PayloadBytes = Encoding.UTF8.GetByteCount(payload),
                IsValidJson = true,
                CorrelationId = commandId,
                ReceivedAtUtc = now
            });

            // CRITICAL: Publish success != pump ON! Stay in Published state awaiting matching ACK.
            cmdDoc.Status = "Published";
            cmdDoc.PublishedAtUtc = DateTime.UtcNow;
            await mongo.Commands.UpdateOneAsync(c => c.Id == id,
                Builders<DeviceCommandDocument>.Update.Set(c => c.Status, "Published").Set(c => c.PublishedAtUtc, cmdDoc.PublishedAtUtc));

            await hub.SendCommandUpdateAsync(device.Id, new { commandId, deviceId = device.Id, status = "Published", command = cmd, publishedAtUtc = cmdDoc.PublishedAtUtc });
            await audit.LogAsync(access.UserId, access.Username, "CommandPublished", "Commands", "Success", "Device", device.Id.ToString(), device.SiteId, device.Id, summary: $"Issued {cmd} (awaiting ACK)", correlationId: commandId);

            return Results.Accepted($"/api/v1/commands?deviceId={device.Id}", cmdDoc);
        });
    }

    private static void MapConsole(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/console").WithTags("MqttConsole").RequireAuthorization();

        group.MapPost("/subscribe", async (ConsoleSubscribeRequest req, HttpContext http, MongoContext mongo, MqttWorkerService worker) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("mqtt_console.Subscribe")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: mqtt_console.Subscribe");
            var broker = await mongo.Brokers.Find(b => b.Id == req.BrokerId && !b.IsArchived).FirstOrDefaultAsync();
            if (broker is null) return HttpContextAccessExtensions.NotFoundProblem("Broker not found.");
            if (!access.CanManageBroker(broker)) return HttpContextAccessExtensions.ForbiddenProblem("Access to this broker console is denied.");
            if (!TopicMatcher.IsValidSubscriptionFilter(req.TopicFilter, out var err))
                return Results.Problem(title: "Invalid Filter", detail: err, statusCode: 400);

            await worker.AddConsoleSubscriptionAsync(req.BrokerId, req.TopicFilter.Trim(), http.RequestAborted);
            return Results.Ok(new { message = $"Subscribed to '{req.TopicFilter}'." });
        });

        group.MapPost("/unsubscribe", async (ConsoleSubscribeRequest req, HttpContext http, MongoContext mongo, MqttWorkerService worker) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("mqtt_console.Subscribe")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: mqtt_console.Subscribe");
            var broker = await mongo.Brokers.Find(b => b.Id == req.BrokerId && !b.IsArchived).FirstOrDefaultAsync();
            if (broker is null || !access.CanManageBroker(broker)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            await worker.RemoveConsoleSubscriptionAsync(req.BrokerId, req.TopicFilter.Trim(), http.RequestAborted);
            return Results.Ok(new { message = $"Unsubscribed from '{req.TopicFilter}'." });
        });

        group.MapPost("/publish", async (ConsolePublishRequest req, HttpContext http, MongoContext mongo, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("mqtt_console.TestPublish"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: mqtt_console.TestPublish");

            var broker = await mongo.Brokers.Find(b => b.Id == req.BrokerId && !b.IsArchived).FirstOrDefaultAsync();
            if (broker is null || !access.CanManageBroker(broker)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            if (!TopicMatcher.IsValidConcreteTopic(req.Topic, out var err))
                return Results.Problem(title: "Invalid Topic", detail: err, statusCode: 400);

            // CRITICAL: Block real actuation bypass through generic MQTT Console publish!
            if (!TopicMatcher.IsTestTopic(req.Topic))
            {
                await audit.LogAsync(access.UserId, access.Username, "ConsolePublishBlocked", "MqttConsole", "Denied", "Broker", broker.Id.ToString(), broker.SiteId,
                    summary: $"Blocked non-test publish to '{req.Topic}'");
                return Results.Problem(
                    title: "Test Topics Only",
                    detail: "MQTT Explorer publishing is restricted to isolated test topics (test/*, sim/*, sandbox/*). Real device commands must use the safety-gated Commands API.",
                    statusCode: 403);
            }

            // Double-check it does not alias any registered real device command topic
            var matchesRealCmd = await mongo.Devices.Find(d => !d.IsArchived && !d.IsSimulated && d.BrokerId == req.BrokerId && d.CommandTopic == req.Topic).AnyAsync();
            if (matchesRealCmd)
                return Results.Problem(title: "Real Command Topic Blocked", detail: "Generic publishing to a real device command topic is forbidden.", statusCode: 403);

            var res = await worker.PublishAsync(req.BrokerId, req.Topic, req.Payload, req.Qos, req.Retain, http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "ConsoleTestPublished", "MqttConsole", res.Success ? "Success" : "Failed", "Broker", broker.Id.ToString(), broker.SiteId, summary: $"Published to '{req.Topic}'");
            return res.Success ? Results.Ok(new { message = "Test message published." }) : Results.Problem(title: "Publish Failed", detail: res.Error, statusCode: 502);
        });
    }

    private static void MapAlerts(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/alerts").WithTags("Alerts").RequireAuthorization();

        group.MapGet("/", async (HttpContext http, MongoContext mongo, string? status) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("reports.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: reports.View");
            var allowedIds = await BuildScopedDeviceIdSetAsync(access, mongo, null, null, null);
            var filter = allowedIds.Count > 0
                ? Builders<AlertDocument>.Filter.In(a => a.DeviceId, allowedIds)
                : Builders<AlertDocument>.Filter.Eq(a => a.DeviceId, -1L);
            if (!string.IsNullOrWhiteSpace(status)) filter &= Builders<AlertDocument>.Filter.Eq(a => a.Status, status);
            return Results.Ok(await mongo.Alerts.Find(filter).SortByDescending(a => a.TriggeredAtUtc).Limit(100).ToListAsync());
        });

        group.MapPost("/{id}/acknowledge", async (string id, HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("reports.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: reports.Edit");
            await mongo.Alerts.UpdateOneAsync(a => a.Id == id,
                Builders<AlertDocument>.Update.Set(a => a.Status, "Acknowledged").Set(a => a.AcknowledgedAtUtc, DateTime.UtcNow).Set(a => a.AcknowledgedByUsername, access.Username));
            return Results.Ok(new { message = "Alert acknowledged." });
        });

        group.MapGet("/rules", async (HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("reports.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: reports.View");
            return Results.Ok(await mongo.AlertRules.Find(FilterDefinition<AlertRuleDocument>.Empty).SortByDescending(r => r.CreatedAtUtc).ToListAsync());
        });

        group.MapPost("/rules", async (SaveAlertRuleRequest req, HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("reports.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: reports.Edit");
            var rule = new AlertRuleDocument
            {
                Name = req.Name.Trim(), SiteId = req.SiteId, DeviceId = req.DeviceId,
                RuleType = req.RuleType, FieldName = req.FieldName?.Trim(),
                Threshold = req.Threshold, Severity = req.Severity, IsActive = req.IsActive
            };
            await mongo.AlertRules.InsertOneAsync(rule);
            return Results.Created($"/api/v1/alerts/rules/{rule.Id}", rule);
        });
    }

    private static void MapAuditAndSettings(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/v1/audit", async (HttpContext http, MongoContext mongo, string? category, string? result, int page = 1, int pageSize = 50) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("audit.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: audit.View");
            var filter = FilterDefinition<AuditLogDocument>.Empty;
            if (!string.IsNullOrWhiteSpace(category)) filter &= Builders<AuditLogDocument>.Filter.Eq(a => a.Category, category);
            if (!string.IsNullOrWhiteSpace(result)) filter &= Builders<AuditLogDocument>.Filter.Eq(a => a.Result, result);
            if (!(access.IsSuperAdmin && access.AllResourcesScope))
                filter &= Builders<AuditLogDocument>.Filter.Or(
                    Builders<AuditLogDocument>.Filter.In(a => a.SiteId, access.SiteIds),
                    Builders<AuditLogDocument>.Filter.Eq(a => a.ActorUserId, access.UserId));
            var total = await mongo.AuditLogs.CountDocumentsAsync(filter);
            var items = await mongo.AuditLogs.Find(filter).SortByDescending(a => a.TimestampUtc)
                .Skip((Math.Max(1, page) - 1) * Math.Clamp(pageSize, 1, 200)).Limit(Math.Clamp(pageSize, 1, 200)).ToListAsync();
            return Results.Ok(new { total, items });
        }).WithTags("Audit").RequireAuthorization();

        static bool IsForbiddenSettingKey(string key) =>
            key.Contains("password", StringComparison.OrdinalIgnoreCase) ||
            key.Contains("secret", StringComparison.OrdinalIgnoreCase) ||
            key.Contains("token", StringComparison.OrdinalIgnoreCase) ||
            key.Contains("connectionstring", StringComparison.OrdinalIgnoreCase) ||
            key.Contains("privatekey", StringComparison.OrdinalIgnoreCase) ||
            key.Contains("apikey", StringComparison.OrdinalIgnoreCase);

        app.MapGet("/api/v1/settings", async (
            HttpContext http, MongoContext mongo, SecretProtector protector, MqttWorkerService worker,
            RuntimeSettingsService runtimeSettings, IOptions<MqttOptions> mqttOpts) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("settings.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: settings.View");

            var eff = await runtimeSettings.GetAsync(ct: http.RequestAborted);
            return Results.Ok(new
            {
                database = mongo.DatabaseName,
                canEdit = access.IsSuperAdmin && access.HasPermission("settings.Edit"),
                readOnly = eff.ReadOnly,
                ingestionEnabled = eff.IngestionEnabled,
                simulatorsEnabled = eff.SimulatorsEnabled,
                realCommandsEnabled = eff.RealCommandsEnabled,
                commandTimeoutSeconds = eff.CommandTimeoutSeconds,
                maxFreshnessSeconds = eff.MaxFreshnessSeconds,
                allowPrivateDestinations = mqttOpts.Value.AllowPrivateDestinations,
                allowLoopbackDestinations = mqttOpts.Value.AllowLoopbackDestinations,
                encryptionKeyConfigured = protector.IsConfigured,
                encryptionKeyId = protector.KeyId,
                maxPayloadBytes = eff.MaxPayloadBytes,
                maxMessagesPerExport = eff.MaxMessagesPerExport,
                customSettings = eff.CustomSettings.OrderBy(c => c.Category).ThenBy(c => c.Key).ToList(),
                updatedAtUtc = eff.UpdatedAtUtc,
                updatedByUsername = eff.UpdatedByUsername,
                retentionPreview = new
                {
                    telemetryDays = eff.TelemetryDaysPreview,
                    messagesDays = eff.MessagesDaysPreview,
                    logsDays = eff.LogsDaysPreview,
                    telemetryCount = await mongo.Telemetry.EstimatedDocumentCountAsync(),
                    messagesCount = await mongo.Messages.EstimatedDocumentCountAsync(),
                    logsCount = await mongo.ApplicationLogs.EstimatedDocumentCountAsync()
                },
                worker = new { instanceId = worker.InstanceId, queueDepth = worker.QueueDepth, queueCapacity = worker.QueueCapacity }
            });
        }).WithTags("Settings").RequireAuthorization();

        app.MapPut("/api/v1/settings", async (
            UpdateRuntimeSettingsRequest req, HttpContext http,
            RuntimeSettingsService runtimeSettings, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.IsSuperAdmin || !access.HasPermission("settings.Edit"))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can modify Runtime & Safety Configuration.");

            var prev = await runtimeSettings.GetAsync(ct: http.RequestAborted);
            if (!prev.RealCommandsEnabled && req.RealCommandsEnabled && !req.ConfirmEnableRealCommands)
            {
                return Results.Problem(
                    title: "Safety Confirmation Required",
                    detail: "Explicit confirmation is required before enabling Real Hardware Commands.",
                    statusCode: 400);
            }

            var updated = await runtimeSettings.UpdateAsync(doc =>
            {
                doc.ReadOnly = req.ReadOnly;
                doc.IngestionEnabled = req.IngestionEnabled;
                doc.SimulatorsEnabled = req.SimulatorsEnabled;
                doc.RealCommandsEnabled = req.RealCommandsEnabled;
                doc.CommandTimeoutSeconds = Math.Clamp(req.CommandTimeoutSeconds, 5, 300);
                doc.MaxFreshnessSeconds = Math.Clamp(req.MaxFreshnessSeconds, 15, 3600);
                doc.MaxPayloadBytes = Math.Clamp(req.MaxPayloadBytes, 1024, 1_048_576);
                doc.MaxMessagesPerExport = Math.Clamp(req.MaxMessagesPerExport, 100, 100_000);
                doc.TelemetryDaysPreview = Math.Clamp(req.TelemetryDaysPreview, 1, 3650);
                doc.MessagesDaysPreview = Math.Clamp(req.MessagesDaysPreview, 1, 3650);
                doc.LogsDaysPreview = Math.Clamp(req.LogsDaysPreview, 1, 3650);
                return Task.CompletedTask;
            }, access.Username, http.RequestAborted);

            await audit.LogAsync(access.UserId, access.Username, "SystemSettingsUpdated", "Settings", "Success", "SystemSettings", "runtime-v1",
                summary: $"Updated runtime settings (ReadOnly={updated.ReadOnly}, Ingestion={updated.IngestionEnabled}, Simulators={updated.SimulatorsEnabled}, RealCommands={updated.RealCommandsEnabled})",
                changes: new
                {
                    updated.ReadOnly,
                    updated.IngestionEnabled,
                    updated.SimulatorsEnabled,
                    updated.RealCommandsEnabled,
                    updated.CommandTimeoutSeconds,
                    updated.MaxFreshnessSeconds,
                    updated.MaxPayloadBytes,
                    updated.MaxMessagesPerExport
                });

            return Results.Ok(new { message = "Runtime & Safety settings updated and applied immediately.", settings = updated });
        }).WithTags("Settings").RequireAuthorization();

        app.MapPost("/api/v1/settings/custom", async (
            SaveCustomSettingRequest req, HttpContext http,
            RuntimeSettingsService runtimeSettings, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.IsSuperAdmin || !access.HasPermission("settings.Edit"))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can add custom settings.");

            var key = (req.Key ?? "").Trim();
            if (string.IsNullOrWhiteSpace(key) || key.Length > 80)
                return Results.Problem(title: "Validation Error", detail: "Setting key is required (max 80 chars).", statusCode: 400);
            if (IsForbiddenSettingKey(key))
                return Results.Problem(title: "Secret Key Blocked", detail: "Do not store passwords, secrets, tokens, or connection strings in plain custom settings. Use server secrets.", statusCode: 400);

            var exists = false;
            await runtimeSettings.UpdateAsync(doc =>
            {
                if (doc.CustomSettings.Any(c => c.Key.Equals(key, StringComparison.OrdinalIgnoreCase)))
                {
                    exists = true;
                    return Task.CompletedTask;
                }
                doc.CustomSettings.Add(new CustomSettingItem
                {
                    Key = key,
                    Value = req.Value ?? "",
                    Category = string.IsNullOrWhiteSpace(req.Category) ? "General" : req.Category.Trim(),
                    Description = req.Description?.Trim(),
                    UpdatedAtUtc = DateTime.UtcNow,
                    UpdatedByUsername = access.Username
                });
                return Task.CompletedTask;
            }, access.Username, http.RequestAborted);

            if (exists)
                return Results.Problem(title: "Duplicate Key", detail: $"Setting '{key}' already exists. Edit it instead.", statusCode: 409);

            await audit.LogAsync(access.UserId, access.Username, "CustomSettingAdded", "Settings", "Success", "CustomSetting", key, summary: $"Added setting '{key}'");
            return Results.Created($"/api/v1/settings/custom/{Uri.EscapeDataString(key)}", new { message = $"Setting '{key}' added." });
        }).WithTags("Settings").RequireAuthorization();

        app.MapPut("/api/v1/settings/custom/{key}", async (
            string key, SaveCustomSettingRequest req, HttpContext http,
            RuntimeSettingsService runtimeSettings, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.IsSuperAdmin || !access.HasPermission("settings.Edit"))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can edit custom settings.");

            var decodedKey = Uri.UnescapeDataString(key).Trim();
            var found = false;
            await runtimeSettings.UpdateAsync(doc =>
            {
                var item = doc.CustomSettings.FirstOrDefault(c => c.Key.Equals(decodedKey, StringComparison.OrdinalIgnoreCase));
                if (item is null) return Task.CompletedTask;
                found = true;
                item.Value = req.Value ?? "";
                item.Category = string.IsNullOrWhiteSpace(req.Category) ? item.Category : req.Category.Trim();
                item.Description = req.Description?.Trim();
                item.UpdatedAtUtc = DateTime.UtcNow;
                item.UpdatedByUsername = access.Username;
                return Task.CompletedTask;
            }, access.Username, http.RequestAborted);

            if (!found) return HttpContextAccessExtensions.NotFoundProblem($"Setting '{decodedKey}' not found.");
            await audit.LogAsync(access.UserId, access.Username, "CustomSettingUpdated", "Settings", "Success", "CustomSetting", decodedKey, summary: $"Updated setting '{decodedKey}'");
            return Results.Ok(new { message = $"Setting '{decodedKey}' updated." });
        }).WithTags("Settings").RequireAuthorization();

        app.MapDelete("/api/v1/settings/custom/{key}", async (
            string key, HttpContext http,
            RuntimeSettingsService runtimeSettings, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.IsSuperAdmin || !access.HasPermission("settings.Edit"))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can delete custom settings.");

            var decodedKey = Uri.UnescapeDataString(key).Trim();
            var removed = 0;
            await runtimeSettings.UpdateAsync(doc =>
            {
                removed = doc.CustomSettings.RemoveAll(c => c.Key.Equals(decodedKey, StringComparison.OrdinalIgnoreCase));
                return Task.CompletedTask;
            }, access.Username, http.RequestAborted);

            if (removed == 0) return HttpContextAccessExtensions.NotFoundProblem($"Setting '{decodedKey}' not found.");
            await audit.LogAsync(access.UserId, access.Username, "CustomSettingDeleted", "Settings", "Success", "CustomSetting", decodedKey, summary: $"Deleted setting '{decodedKey}'");
            return Results.Ok(new { message = $"Setting '{decodedKey}' deleted." });
        }).WithTags("Settings").RequireAuthorization();
    }

    private static void MapSimulators(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/simulators").WithTags("Simulators").RequireAuthorization();

        group.MapGet("/", async (HttpContext http, MongoContext mongo, SimulatorService sim) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("simulators.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.View");

            var benchDevices = sim.IsEnabled
                ? await mongo.SimulationDevices.Find(FilterDefinition<SimulationDeviceDocument>.Empty).SortBy(s => s.DeviceCode).ToListAsync(http.RequestAborted)
                : [];

            var eligibleDevices = sim.IsEnabled
                ? await mongo.Devices.Find(d => !d.IsArchived && d.IsSimulated).SortBy(d => d.DeviceCode).ToListAsync(http.RequestAborted)
                : [];

            return Results.Ok(new
            {
                enabled = sim.IsEnabled,
                devices = benchDevices,
                eligibleDevices = eligibleDevices.Select(d => new
                {
                    d.Id,
                    d.DeviceCode,
                    d.Name,
                    d.DeviceTypeName,
                    d.BrokerId,
                    d.TelemetryTopic,
                    d.StatusTopic,
                    d.CommandTopic,
                    d.AckTopic,
                    d.AllowCommands,
                    d.PermittedCommands,
                    d.Mappings,
                    d.Units,
                    d.AvailabilityState,
                    d.OperationalState,
                    alreadyOnBench = benchDevices.Any(b => b.LinkedDeviceId == d.Id)
                })
            });
        });

        group.MapPost("/", async (SaveSimDeviceRequest req, HttpContext http, MongoContext mongo, SimulatorService sim) =>
        {
            if (!sim.IsEnabled) return Results.Problem(title: "Simulator Disabled", detail: "Simulation lab is disabled (Simulators__Enabled=false).", statusCode: 403);
            var access = http.GetAccessContext();
            if (!access.HasPermission("simulators.Create")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.Create");

            SimulationDeviceDocument doc;
            if (req.LinkedDeviceId.HasValue)
            {
                var linked = await mongo.Devices.Find(d => d.Id == req.LinkedDeviceId.Value && !d.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
                if (linked is null) return HttpContextAccessExtensions.NotFoundProblem("Linked device not found.");
                if (!linked.IsSimulated && !TopicMatcher.IsTestTopic(linked.TelemetryTopic))
                    return Results.Problem(title: "Real Device Blocked", detail: "Only devices marked 'Bench / Simulated' or using isolated sim/test topics can be added to the Virtual Bench.", statusCode: 403);

                var existing = await mongo.SimulationDevices.Find(s => s.LinkedDeviceId == linked.Id).FirstOrDefaultAsync(http.RequestAborted);
                if (existing is not null) return Results.Ok(existing);

                doc = new SimulationDeviceDocument
                {
                    LinkedDeviceId = linked.Id,
                    DeviceCode = linked.DeviceCode,
                    Name = linked.Name,
                    BrokerId = linked.BrokerId,
                    TopicNamespace = "sim",
                    TelemetryTopic = linked.TelemetryTopic,
                    StatusTopic = linked.StatusTopic ?? "",
                    CommandTopic = linked.AllowCommands ? (linked.CommandTopic ?? "") : "",
                    AckTopic = linked.AllowCommands ? (linked.AckTopic ?? "") : "",
                    Scenario = "Normal",
                    AckMode = "SUCCESS",
                    CustomPayloadJson = string.IsNullOrWhiteSpace(req.CustomPayloadJson) ? BuildSampleJsonFromDevice(linked) : req.CustomPayloadJson,
                    JitterPercent = Math.Clamp(req.JitterPercent, 0, 25),
                    PublishIntervalSeconds = Math.Clamp(req.PublishIntervalSeconds, 2, 120),
                    PumpStatus = linked.OperationalState ?? "OFF"
                };
            }
            else
            {
                if (string.IsNullOrWhiteSpace(req.DeviceCode) || req.BrokerId <= 0)
                    return Results.Problem(title: "Validation Error", detail: "DeviceCode and BrokerId are required.", statusCode: 400);

                var ns = string.IsNullOrWhiteSpace(req.TopicNamespace) ? "sim" : req.TopicNamespace.Trim('/');
                if (!ns.StartsWith("sim", StringComparison.OrdinalIgnoreCase) &&
                    !ns.StartsWith("test", StringComparison.OrdinalIgnoreCase) &&
                    !ns.StartsWith("sandbox", StringComparison.OrdinalIgnoreCase))
                {
                    ns = "sim/" + ns;
                }
                var code = req.DeviceCode.Trim();
                doc = new SimulationDeviceDocument
                {
                    DeviceCode = code,
                    Name = string.IsNullOrWhiteSpace(req.Name) ? code : req.Name.Trim(),
                    BrokerId = req.BrokerId,
                    TopicNamespace = ns,
                    TelemetryTopic = !string.IsNullOrWhiteSpace(req.TelemetryTopic) ? req.TelemetryTopic.Trim() : $"{ns}/{code}/telemetry",
                    StatusTopic = req.StatusTopic is not null ? req.StatusTopic.Trim() : $"{ns}/{code}/status",
                    CommandTopic = req.CommandTopic is not null ? req.CommandTopic.Trim() : $"{ns}/{code}/command",
                    AckTopic = req.AckTopic is not null ? req.AckTopic.Trim() : $"{ns}/{code}/ack",
                    Scenario = req.Scenario,
                    AckMode = req.AckMode,
                    CustomPayloadJson = req.CustomPayloadJson,
                    JitterPercent = Math.Clamp(req.JitterPercent, 0, 25),
                    PublishIntervalSeconds = Math.Clamp(req.PublishIntervalSeconds, 2, 120)
                };
            }

            await mongo.SimulationDevices.InsertOneAsync(doc, cancellationToken: http.RequestAborted);
            return Results.Created($"/api/v1/simulators/{doc.Id}", doc);
        });

        group.MapPut("/{id}", async (string id, UpdateSimDeviceRequest req, HttpContext http, MongoContext mongo, SimulatorService sim) =>
        {
            if (!sim.IsEnabled) return Results.Problem(title: "Simulator Disabled", statusCode: 403);
            if (!http.GetAccessContext().HasPermission("simulators.Edit"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.Edit");

            if (!string.IsNullOrWhiteSpace(req.CustomPayloadJson))
            {
                try { using var _ = JsonDocument.Parse(req.CustomPayloadJson); }
                catch (JsonException ex) { return Results.Problem(title: "Invalid JSON", detail: $"Custom payload must be valid JSON: {ex.Message}", statusCode: 400); }
            }

            var updates = new List<UpdateDefinition<SimulationDeviceDocument>>
            {
                Builders<SimulationDeviceDocument>.Update.Set(s => s.UpdatedAtUtc, DateTime.UtcNow)
            };
            if (!string.IsNullOrWhiteSpace(req.Scenario)) updates.Add(Builders<SimulationDeviceDocument>.Update.Set(s => s.Scenario, req.Scenario));
            if (!string.IsNullOrWhiteSpace(req.AckMode)) updates.Add(Builders<SimulationDeviceDocument>.Update.Set(s => s.AckMode, req.AckMode.ToUpperInvariant()));
            if (req.CustomPayloadJson is not null) updates.Add(Builders<SimulationDeviceDocument>.Update.Set(s => s.CustomPayloadJson, req.CustomPayloadJson));
            if (req.JitterPercent.HasValue) updates.Add(Builders<SimulationDeviceDocument>.Update.Set(s => s.JitterPercent, Math.Clamp(req.JitterPercent.Value, 0, 25)));
            if (req.PublishIntervalSeconds.HasValue) updates.Add(Builders<SimulationDeviceDocument>.Update.Set(s => s.PublishIntervalSeconds, Math.Clamp(req.PublishIntervalSeconds.Value, 2, 120)));
            if (!string.IsNullOrWhiteSpace(req.PumpStatus)) updates.Add(Builders<SimulationDeviceDocument>.Update.Set(s => s.PumpStatus, req.PumpStatus.Trim().ToUpperInvariant()));

            var updated = await mongo.SimulationDevices.FindOneAndUpdateAsync(
                s => s.Id == id,
                Builders<SimulationDeviceDocument>.Update.Combine(updates),
                new FindOneAndUpdateOptions<SimulationDeviceDocument> { ReturnDocument = ReturnDocument.After },
                http.RequestAborted);
            return updated is null ? HttpContextAccessExtensions.NotFoundProblem("Virtual device not found.") : Results.Ok(updated);
        });

        group.MapPost("/{id}/start", async (string id, HttpContext http, SimulatorService sim) =>
        {
            if (!sim.IsEnabled) return Results.Problem(title: "Simulator Disabled", statusCode: 403);
            if (!http.GetAccessContext().HasPermission("simulators.Start")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.Start");
            await sim.StartVirtualDeviceAsync(id, http.RequestAborted);
            return Results.Ok(new { message = "Persistent virtual runner started. Refreshing or closing the browser will NOT stop it." });
        });

        group.MapPost("/{id}/stop", async (string id, HttpContext http, SimulatorService sim) =>
        {
            if (!http.GetAccessContext().HasPermission("simulators.Stop")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.Stop");
            await sim.StopVirtualDeviceAsync(id);
            return Results.Ok(new { message = "Virtual device stopped." });
        });

        group.MapPost("/{id}/publish-now", async (string id, SimPublishRequest req, HttpContext http, SimulatorService sim) =>
        {
            if (!sim.IsEnabled) return Results.Problem(title: "Simulator Disabled", statusCode: 403);
            if (!http.GetAccessContext().HasPermission("simulators.Start")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.Start");
            var (ok, msg) = await sim.PublishOnceAsync(id, req.Kind ?? "telemetry", http.RequestAborted);
            return ok ? Results.Ok(new { message = msg }) : Results.Problem(title: "Publish Failed", detail: msg, statusCode: 400);
        });

        group.MapPost("/{id}/release-ack", async (string id, SimReleaseAckRequest req, HttpContext http, SimulatorService sim) =>
        {
            if (!sim.IsEnabled) return Results.Problem(title: "Simulator Disabled", statusCode: 403);
            if (!http.GetAccessContext().HasPermission("simulators.Start")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.Start");
            var (ok, msg) = await sim.ReleaseHeldAckAsync(id, req.Status ?? "SUCCESS", http.RequestAborted);
            return ok ? Results.Ok(new { message = msg }) : Results.Problem(title: "ACK Failed", detail: msg, statusCode: 400);
        });

        group.MapPost("/{id}/clear-logs", async (string id, HttpContext http, MongoContext mongo) =>
        {
            if (!http.GetAccessContext().HasPermission("simulators.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.Edit");
            await mongo.SimulationDevices.UpdateOneAsync(s => s.Id == id, Builders<SimulationDeviceDocument>.Update.Set(s => s.RecentLogs, []), cancellationToken: http.RequestAborted);
            return Results.Ok(new { message = "Logs cleared." });
        });

        group.MapDelete("/{id}", async (string id, HttpContext http, MongoContext mongo, SimulatorService sim) =>
        {
            if (!http.GetAccessContext().HasPermission("simulators.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: simulators.Edit");
            await sim.StopVirtualDeviceAsync(id);
            await mongo.SimulationDevices.DeleteOneAsync(s => s.Id == id, http.RequestAborted);
            return Results.Ok(new { message = "Virtual device removed from bench." });
        });
    }

    private static string BuildSampleJsonFromDevice(DeviceDocument d)
    {
        var root = new System.Text.Json.Nodes.JsonObject();
        void SetDotPath(System.Text.Json.Nodes.JsonObject target, string path, System.Text.Json.Nodes.JsonNode? value)
        {
            var parts = path.Split('.', StringSplitOptions.RemoveEmptyEntries);
            var curr = target;
            for (var i = 0; i < parts.Length - 1; i++)
            {
                var p = parts[i];
                if (curr[p] is not System.Text.Json.Nodes.JsonObject next)
                {
                    next = new System.Text.Json.Nodes.JsonObject();
                    curr[p] = next;
                }
                curr = next;
            }
            if (parts.Length > 0) curr[parts[^1]] = value;
        }

        if (d.Mappings is { Count: > 0 })
        {
            foreach (var (field, dotPath) in d.Mappings)
            {
                var lower = field.ToLowerInvariant();
                System.Text.Json.Nodes.JsonNode? val = lower switch
                {
                    "deviceid" or "id" => d.DeviceCode,
                    "pumpstatus" or "status" or "state" => d.AllowCommands ? "OFF" : "OK",
                    "faultcode" => null,
                    "timestamp" => DateTime.UtcNow.ToString("O"),
                    _ when lower.Contains("volt") => 230.0,
                    _ when lower.Contains("curr") || lower.Contains("amp") => d.AllowCommands ? 4.2 : 1.5,
                    _ when lower.Contains("temp") => 28.5,
                    _ when lower.Contains("hum") || lower.Contains("rh") => 58.0,
                    _ when lower.Contains("level") => 75.0,
                    _ when lower.Contains("press") => 2.5,
                    _ when lower.Contains("flow") => 24.0,
                    _ when lower.Contains("power") || lower.Contains("kw") => 3.2,
                    _ => 42.0
                };
                SetDotPath(root, dotPath, val);
            }
        }
        else
        {
            root["deviceId"] = d.DeviceCode;
            if (d.AllowCommands) root["pumpStatus"] = "OFF";
            root["value"] = 25.0;
            root["timestamp"] = DateTime.UtcNow.ToString("O");
        }
        return root.ToJsonString(new JsonSerializerOptions { WriteIndented = true });
    }

    private static async Task<HashSet<long>> BuildScopedDeviceIdSetAsync(
        UserAccessContext access, MongoContext mongo, long? deviceId, string? siteId, long? brokerId)
    {
        var filter = Builders<DeviceDocument>.Filter.Eq(d => d.IsArchived, false) & access.DeviceScopeFilter();
        if (deviceId.HasValue) filter &= Builders<DeviceDocument>.Filter.Eq(d => d.Id, deviceId.Value);
        if (!string.IsNullOrWhiteSpace(siteId)) filter &= Builders<DeviceDocument>.Filter.Eq(d => d.SiteId, siteId);
        if (brokerId.HasValue) filter &= Builders<DeviceDocument>.Filter.Eq(d => d.BrokerId, brokerId.Value);

        var ids = await mongo.Devices.Find(filter).Project(d => d.Id).ToListAsync();
        return ids.ToHashSet();
    }
}

using System.Collections.Concurrent;
using System.Text;
using System.Text.Json;
using IoTDeviceManager.Api.Hubs;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Services;

public sealed record IncomingMqttMessage(
    long BrokerId,
    string Topic,
    string PayloadRaw,
    int PayloadBytes,
    int Qos,
    bool Retain,
    DateTime ReceivedAtUtc);

/// <summary>
/// Processes real inbound MQTT messages from brokers:
/// - Matches broker, exact concrete topic, device identity, and UUID command correlation
/// - Preserves raw JSON (including malformed payloads for diagnostics)
/// - Keeps retained readings distinct from live liveness
/// - Handles false, 0, null, and missing fields distinctly
/// - Tracks duplicate deliveries and late command acknowledgements
/// - Dispatches updates strictly to authorized SignalR groups
/// </summary>
public sealed class TelemetryProcessor
{
    private readonly MongoContext _mongo;
    private readonly HubEventDispatcher _hub;
    private readonly AuditService _audit;
    private readonly LimitsOptions _limits;
    private readonly ILogger<TelemetryProcessor> _logger;
    private readonly ConcurrentDictionary<string, DateTime> _recentDedup = new();

    public TelemetryProcessor(
        MongoContext mongo,
        HubEventDispatcher hub,
        AuditService audit,
        IOptions<LimitsOptions> limits,
        ILogger<TelemetryProcessor> logger)
    {
        _mongo = mongo;
        _hub = hub;
        _audit = audit;
        _limits = limits.Value;
        _logger = logger;
    }

    public async Task ProcessAsync(IncomingMqttMessage msg, CancellationToken ct = default)
    {
        var now = msg.ReceivedAtUtc;
        var payload = msg.PayloadRaw;
        var truncated = false;
        if (msg.PayloadBytes > _limits.MaxPayloadBytes)
        {
            truncated = true;
            payload = payload[..Math.Min(payload.Length, _limits.MaxPayloadBytes)];
        }

        // Duplicate detection over short sliding window (broker + topic + sha256)
        var dedupKey = PasswordHasher.Sha256Hex($"{msg.BrokerId}|{msg.Topic}|{msg.Retain}|{payload}");
        var isDuplicate = false;
        if (_recentDedup.TryGetValue(dedupKey, out var prevSeen) && (now - prevSeen).TotalSeconds < 3 && !msg.Retain)
        {
            isDuplicate = true;
        }
        _recentDedup[dedupKey] = now;
        if (_recentDedup.Count > 5000)
        {
            var cutoff = now.AddSeconds(-10);
            foreach (var kv in _recentDedup)
            {
                if (kv.Value < cutoff) _recentDedup.TryRemove(kv.Key, out _);
            }
        }

        // Find matching devices on this broker
        var devices = await _mongo.Devices
            .Find(d => d.BrokerId == msg.BrokerId && !d.IsArchived)
            .ToListAsync(ct);

        var matchedTelemetry = devices.FirstOrDefault(d => d.TelemetryTopic == msg.Topic);
        var matchedStatus = devices.FirstOrDefault(d => !string.IsNullOrEmpty(d.StatusTopic) && d.StatusTopic == msg.Topic);
        var matchedAck = devices.FirstOrDefault(d => !string.IsNullOrEmpty(d.AckTopic) && d.AckTopic == msg.Topic);
        var primaryDevice = matchedTelemetry ?? matchedStatus ?? matchedAck;

        var isValidJson = false;
        string? parseError = truncated ? $"Payload exceeded max limit of {_limits.MaxPayloadBytes} bytes." : null;
        if (!truncated)
        {
            try
            {
                using var doc = JsonDocument.Parse(payload);
                isValidJson = true;
            }
            catch (JsonException ex)
            {
                parseError = $"Invalid JSON: {ex.Message}";
            }
        }

        // Persist raw MQTT message in MongoDB
        var msgId = await _mongo.NextIdAsync(CollectionNames.MqttMessages, ct);
        var msgDoc = new MqttMessageDocument
        {
            Id = msgId,
            BrokerId = msg.BrokerId,
            SiteId = primaryDevice?.SiteId,
            DeviceId = primaryDevice?.Id,
            DeviceCode = primaryDevice?.DeviceCode,
            Direction = "Inbound",
            Topic = msg.Topic,
            Qos = msg.Qos,
            Retain = msg.Retain,
            PayloadRaw = payload,
            PayloadBytes = msg.PayloadBytes,
            IsValidJson = isValidJson,
            IsDuplicate = isDuplicate,
            IsTestTraffic = TopicMatcher.IsTestTopic(msg.Topic),
            ParseError = parseError,
            DedupKey = dedupKey,
            ReceivedAtUtc = now
        };
        await _mongo.Messages.InsertOneAsync(msgDoc, cancellationToken: ct);

        // Update broker activity timestamp
        await _mongo.Brokers.UpdateOneAsync(
            b => b.Id == msg.BrokerId,
            Builders<MqttBrokerDocument>.Update.Set(b => b.LastActivityUtc, now),
            cancellationToken: ct);

        // Forward to authorized console subscribers for this broker
        await _hub.SendConsoleMessageAsync(msg.BrokerId, new
        {
            id = msgDoc.Id,
            brokerId = msg.BrokerId,
            deviceId = primaryDevice?.Id,
            deviceCode = primaryDevice?.DeviceCode,
            direction = "Inbound",
            topic = msg.Topic,
            qos = msg.Qos,
            retain = msg.Retain,
            payloadRaw = payload,
            isValidJson,
            parseError,
            isDuplicate,
            receivedAtUtc = now
        }, ct);

        if (primaryDevice is null)
            return;

        // Always update diagnostic activity metadata on matched device
        if (!isValidJson)
        {
            await _mongo.Devices.UpdateOneAsync(
                d => d.Id == primaryDevice.Id,
                Builders<DeviceDocument>.Update
                    .Set(d => d.LastMqttActivityUtc, now)
                    .Set(d => d.LastMatchedTopic, msg.Topic)
                    .Set(d => d.LastParseError, parseError)
                    .Set(d => d.LastRawPayload, payload),
                cancellationToken: ct);
            return;
        }

        if (matchedAck is not null)
        {
            await HandleAckMessageAsync(matchedAck, msg, payload, now, ct);
        }
        if (matchedStatus is not null)
        {
            await HandleStatusMessageAsync(matchedStatus, msg, payload, now, ct);
        }
        if (matchedTelemetry is not null)
        {
            await HandleTelemetryMessageAsync(matchedTelemetry, msg, payload, now, isDuplicate, ct);
        }
    }

    private async Task HandleTelemetryMessageAsync(
        DeviceDocument device, IncomingMqttMessage msg, string payload, DateTime now, bool isDuplicate, CancellationToken ct)
    {
        var result = JsonPathMapper.Extract(payload, device.Mappings);
        if (!result.IsValidJson)
        {
            await _mongo.Devices.UpdateOneAsync(
                d => d.Id == device.Id,
                Builders<DeviceDocument>.Update
                    .Set(d => d.LastMqttActivityUtc, now)
                    .Set(d => d.LastMatchedTopic, msg.Topic)
                    .Set(d => d.LastParseError, result.ParseError)
                    .Set(d => d.LastRawPayload, payload),
                cancellationToken: ct);
            return;
        }

        // Prevent cross-device spoofing: reject mismatched deviceId if present in payload
        if (!string.IsNullOrEmpty(result.ExtractedDeviceId) &&
            !string.Equals(result.ExtractedDeviceId, device.DeviceCode, StringComparison.Ordinal))
        {
            var mismatch = $"Payload deviceId '{result.ExtractedDeviceId}' does not match registered device '{device.DeviceCode}'.";
            await _mongo.Devices.UpdateOneAsync(
                d => d.Id == device.Id,
                Builders<DeviceDocument>.Update
                    .Set(d => d.LastMqttActivityUtc, now)
                    .Set(d => d.LastMatchedTopic, msg.Topic)
                    .Set(d => d.LastIdentifierMismatch, mismatch),
                cancellationToken: ct);
            await _audit.LogAppAsync("Warning", "Telemetry", mismatch, device.BrokerId, device.Id, device.SiteId, ct: ct);
            return;
        }

        var bsonValues = ToBsonDocument(result.MappedValues);

        // Save mapped telemetry reading alongside original raw JSON
        var telId = await _mongo.NextIdAsync(CollectionNames.DeviceTelemetry, ct);
        var telDoc = new DeviceTelemetryDocument
        {
            Id = telId,
            BrokerId = device.BrokerId,
            SiteId = device.SiteId,
            DeviceId = device.Id,
            DeviceCode = device.DeviceCode,
            Topic = msg.Topic,
            Values = bsonValues,
            RawPayload = payload,
            UnmappedFields = result.UnmappedPaths,
            IsRetained = msg.Retain,
            IsDuplicate = isDuplicate,
            IsSimulated = device.IsSimulated,
            DeviceTimestampUtc = result.DeviceTimestampUtc,
            ReceivedAtUtc = now
        };
        await _mongo.Telemetry.InsertOneAsync(telDoc, cancellationToken: ct);

        // Determine fault state cleanly (distinguishing null / empty / missing)
        var hasFault = false;
        string? faultCode = null;
        if (result.MappedValues.TryGetValue("faultCode", out var fcObj) && fcObj is not null)
        {
            var fcStr = fcObj.ToString();
            if (!string.IsNullOrWhiteSpace(fcStr) && !fcStr.Equals("NONE", StringComparison.OrdinalIgnoreCase) && fcStr != "0")
            {
                hasFault = true;
                faultCode = fcStr;
            }
        }

        // CRITICAL: Retained messages NEVER prove current liveness!
        var prevAvailability = device.AvailabilityState;
        var newAvailability = msg.Retain
            ? (device.HasReceivedLiveMessage ? device.AvailabilityState : "WaitingForFirstMessage")
            : "Online";

        var updateDef = Builders<DeviceDocument>.Update
            .Set(d => d.LastMqttActivityUtc, now)
            .Set(d => d.LastMatchedTopic, msg.Topic)
            .Set(d => d.LastParseError, null)
            .Set(d => d.LastIdentifierMismatch, null)
            .Set(d => d.LastRawPayload, payload)
            .Set(d => d.LastMessageWasRetained, msg.Retain)
            .Set(d => d.LastMappedValues, bsonValues)
            .Set(d => d.LastValidTelemetryUtc, now)
            .Set(d => d.HasFault, hasFault)
            .Set(d => d.FaultCode, faultCode)
            .Set(d => d.UpdatedAtUtc, now);

        if (!msg.Retain)
        {
            updateDef = updateDef
                .Set(d => d.AvailabilityState, "Online")
                .Set(d => d.HasReceivedLiveMessage, true)
                .Set(d => d.LastSeenUtc, now)
                .Set(d => d.LastHeartbeatUtc, now);
        }

        if (!string.IsNullOrWhiteSpace(result.ExtractedStatus))
        {
            updateDef = updateDef.Set(d => d.OperationalState, result.ExtractedStatus);
        }

        await _mongo.Devices.UpdateOneAsync(d => d.Id == device.Id, updateDef, cancellationToken: ct);

        if (newAvailability != prevAvailability && !msg.Retain)
        {
            await RecordStatusChangeAsync(device, prevAvailability, newAvailability, result.ExtractedStatus, "Live telemetry received", false, now, ct);
        }

        // Evaluate alert rules on non-retained live readings
        if (!msg.Retain && !isDuplicate)
        {
            await EvaluateAlertsAsync(device, result.MappedValues, hasFault, faultCode, now, ct);
        }

        await _hub.SendDeviceTelemetryAsync(device.Id, new
        {
            id = telDoc.Id,
            deviceId = device.Id,
            deviceCode = device.DeviceCode,
            siteId = device.SiteId,
            brokerId = device.BrokerId,
            topic = msg.Topic,
            values = result.MappedValues,
            unmappedFields = result.UnmappedPaths,
            availabilityState = newAvailability,
            operationalState = result.ExtractedStatus ?? device.OperationalState,
            hasFault,
            faultCode,
            isRetained = msg.Retain,
            isDuplicate,
            deviceTimestampUtc = result.DeviceTimestampUtc,
            receivedAtUtc = now
        }, ct);
    }

    private async Task HandleStatusMessageAsync(
        DeviceDocument device, IncomingMqttMessage msg, string payload, DateTime now, CancellationToken ct)
    {
        var result = JsonPathMapper.Extract(payload, null);
        if (!string.IsNullOrEmpty(result.ExtractedDeviceId) &&
            !string.Equals(result.ExtractedDeviceId, device.DeviceCode, StringComparison.Ordinal))
        {
            return;
        }

        var statusRaw = result.ExtractedStatus ?? result.MappedValues.GetValueOrDefault("status")?.ToString() ?? "";
        var lower = statusRaw.Trim().ToLowerInvariant();
        var prev = device.AvailabilityState;
        string nextAvailability;
        if (lower is "offline" or "disconnected" or "lwt" or "dead")
            nextAvailability = "Offline";
        else if (lower is "online" or "connected" or "alive" or "ok" or "on" or "off")
            nextAvailability = msg.Retain ? (device.HasReceivedLiveMessage ? device.AvailabilityState : "WaitingForFirstMessage") : "Online";
        else
            nextAvailability = device.AvailabilityState;

        var upd = Builders<DeviceDocument>.Update
            .Set(d => d.LastMqttActivityUtc, now)
            .Set(d => d.LastMatchedTopic, msg.Topic)
            .Set(d => d.LastRawPayload, payload)
            .Set(d => d.AvailabilityState, nextAvailability)
            .Set(d => d.UpdatedAtUtc, now);

        if (!msg.Retain && nextAvailability == "Online")
            upd = upd.Set(d => d.HasReceivedLiveMessage, true).Set(d => d.LastSeenUtc, now).Set(d => d.LastHeartbeatUtc, now);
        if (nextAvailability == "Offline")
            upd = upd.Set(d => d.LastMessageWasRetained, msg.Retain);

        await _mongo.Devices.UpdateOneAsync(d => d.Id == device.Id, upd, cancellationToken: ct);

        if (prev != nextAvailability)
        {
            var reason = nextAvailability == "Offline" ? "Device status/LWT reported offline" : "Device heartbeat/status online";
            await RecordStatusChangeAsync(device, prev, nextAvailability, device.OperationalState, reason, msg.Retain, now, ct);
        }
    }

    private async Task HandleAckMessageAsync(
        DeviceDocument device, IncomingMqttMessage msg, string payload, DateTime now, CancellationToken ct)
    {
        var result = JsonPathMapper.Extract(payload, null);
        if (!result.IsValidJson) return;

        // Require exact deviceId match if present
        if (!string.IsNullOrEmpty(result.ExtractedDeviceId) &&
            !string.Equals(result.ExtractedDeviceId, device.DeviceCode, StringComparison.Ordinal))
        {
            return;
        }

        var commandId = result.MappedValues.GetValueOrDefault("commandId")?.ToString();
        if (string.IsNullOrWhiteSpace(commandId)) return;

        // Retain acks are never valid fresh command acknowledgements
        if (msg.Retain) return;

        var cmd = await _mongo.Commands
            .Find(c => c.CommandId == commandId && c.DeviceId == device.Id && c.BrokerId == device.BrokerId)
            .FirstOrDefaultAsync(ct);
        if (cmd is null) return;

        var ackStatus = result.MappedValues.GetValueOrDefault("status")?.ToString()?.ToUpperInvariant() ?? "UNKNOWN";
        var reportedPump = result.MappedValues.GetValueOrDefault("pumpStatus")?.ToString();

        // Duplicate acknowledgement — ignore without changing state
        if (cmd.Status is "Acknowledged" or "Failed")
        {
            return;
        }

        // Late acknowledgement after timeout — record for audit, DO NOT falsely change current state!
        if (cmd.Status == "TimedOut" || now > cmd.ExpiresAtUtc)
        {
            await _mongo.Commands.UpdateOneAsync(
                c => c.Id == cmd.Id,
                Builders<DeviceCommandDocument>.Update
                    .Set(c => c.LateAckReceived, true)
                    .Set(c => c.LateAckAtUtc, now)
                    .Set(c => c.LateAckPayloadRaw, payload),
                cancellationToken: ct);

            await _hub.SendCommandUpdateAsync(device.Id, new
            {
                commandId = cmd.CommandId,
                deviceId = device.Id,
                status = cmd.Status,
                lateAckReceived = true,
                lateAckAtUtc = now,
                ackStatus
            }, ct);
            return;
        }

        var isSuccess = ackStatus is "SUCCESS" or "OK" or "ACCEPTED" or "COMPLETED";
        var nextStatus = isSuccess ? "Acknowledged" : "Failed";

        await _mongo.Commands.UpdateOneAsync(
            c => c.Id == cmd.Id,
            Builders<DeviceCommandDocument>.Update
                .Set(c => c.Status, nextStatus)
                .Set(c => c.AckStatus, ackStatus)
                .Set(c => c.AckPayloadRaw, payload)
                .Set(c => c.AckReportedPumpStatus, reportedPump)
                .Set(c => c.AcknowledgedAtUtc, now)
                .Set(c => c.CompletedAtUtc, now),
            cancellationToken: ct);

        await _hub.SendCommandUpdateAsync(device.Id, new
        {
            commandId = cmd.CommandId,
            deviceId = device.Id,
            status = nextStatus,
            ackStatus,
            ackReportedPumpStatus = reportedPump,
            acknowledgedAtUtc = now
        }, ct);
    }

    public async Task RecordStatusChangeAsync(
        DeviceDocument device,
        string previousState,
        string newState,
        string? operationalState,
        string reason,
        bool isRetained,
        DateTime now,
        CancellationToken ct)
    {
        var histId = await _mongo.NextIdAsync(CollectionNames.DeviceStatusHistory, ct);
        await _mongo.StatusHistory.InsertOneAsync(new DeviceStatusHistoryDocument
        {
            Id = histId,
            BrokerId = device.BrokerId,
            SiteId = device.SiteId,
            DeviceId = device.Id,
            DeviceCode = device.DeviceCode,
            PreviousState = previousState,
            NewState = newState,
            OperationalState = operationalState,
            Reason = reason,
            IsRetained = isRetained,
            ChangedAtUtc = now
        }, cancellationToken: ct);

        await _hub.SendDeviceStatusAsync(device.Id, new
        {
            deviceId = device.Id,
            deviceCode = device.DeviceCode,
            siteId = device.SiteId,
            previousState,
            availabilityState = newState,
            operationalState,
            reason,
            changedAtUtc = now
        }, ct);
    }

    private async Task EvaluateAlertsAsync(
        DeviceDocument device,
        Dictionary<string, object?> values,
        bool hasFault,
        string? faultCode,
        DateTime now,
        CancellationToken ct)
    {
        var rules = await _mongo.AlertRules.Find(r =>
            r.IsActive &&
            (r.DeviceId == null || r.DeviceId == device.Id) &&
            (r.SiteId == null || r.SiteId == device.SiteId)).ToListAsync(ct);

        foreach (var rule in rules)
        {
            var triggered = false;
            double? triggerVal = null;
            string message = "";

            if (rule.RuleType == "FaultCode")
            {
                triggered = hasFault;
                message = $"{device.DeviceCode} reported fault code '{faultCode}'.";
            }
            else if (rule.RuleType is "HighValue" or "Overcurrent" && !string.IsNullOrEmpty(rule.FieldName) && rule.Threshold.HasValue)
            {
                if (TryGetDouble(values, rule.FieldName, out var num))
                {
                    triggerVal = num;
                    triggered = num > rule.Threshold.Value;
                    message = $"{device.DeviceCode} {rule.FieldName} ({num:0.##}) exceeded threshold ({rule.Threshold.Value:0.##}).";
                }
            }
            else if (rule.RuleType == "LowValue" && !string.IsNullOrEmpty(rule.FieldName) && rule.Threshold.HasValue)
            {
                if (TryGetDouble(values, rule.FieldName, out var num))
                {
                    triggerVal = num;
                    triggered = num < rule.Threshold.Value;
                    message = $"{device.DeviceCode} {rule.FieldName} ({num:0.##}) dropped below threshold ({rule.Threshold.Value:0.##}).";
                }
            }

            var existingActive = await _mongo.Alerts.Find(a =>
                a.RuleId == rule.Id && a.DeviceId == device.Id && a.Status != "Recovered").FirstOrDefaultAsync(ct);

            if (triggered && existingActive is null)
            {
                var alert = new AlertDocument
                {
                    RuleId = rule.Id,
                    RuleName = rule.Name,
                    SiteId = device.SiteId,
                    DeviceId = device.Id,
                    DeviceCode = device.DeviceCode,
                    Severity = rule.Severity,
                    Message = message,
                    Status = "Active",
                    TriggerValue = triggerVal,
                    TriggeredAtUtc = now
                };
                await _mongo.Alerts.InsertOneAsync(alert, cancellationToken: ct);
                await _hub.SendAlertAsync(device.Id, alert, ct);
            }
            else if (!triggered && existingActive is not null)
            {
                await _mongo.Alerts.UpdateOneAsync(
                    a => a.Id == existingActive.Id,
                    Builders<AlertDocument>.Update
                        .Set(a => a.Status, "Recovered")
                        .Set(a => a.RecoveredAtUtc, now),
                    cancellationToken: ct);
            }
        }
    }

    private static bool TryGetDouble(Dictionary<string, object?> values, string key, out double result)
    {
        result = 0;
        if (!values.TryGetValue(key, out var val) || val is null) return false;
        switch (val)
        {
            case double d: result = d; return true;
            case long l: result = l; return true;
            case int i: result = i; return true;
            case string s when double.TryParse(s, out var parsed): result = parsed; return true;
            default: return false;
        }
    }

    private static BsonDocument ToBsonDocument(Dictionary<string, object?> dict)
    {
        var doc = new BsonDocument();
        foreach (var (k, v) in dict)
        {
            doc[k] = v switch
            {
                null => BsonNull.Value,
                bool b => new BsonBoolean(b),
                long l => new BsonInt64(l),
                int i => new BsonInt32(i),
                double d => new BsonDouble(d),
                string s => new BsonString(s),
                _ => new BsonString(v.ToString() ?? "")
            };
        }
        return doc;
    }
}

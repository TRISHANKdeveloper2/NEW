using MongoDB.Bson;
using MongoDB.Bson.Serialization.Attributes;

namespace IoTDeviceManager.Api.Models;

// ============================================================
// Operational collections (numeric BSON _id, UTC timestamps,
// [BsonExtraElements] preserves unknown fields on legacy docs)
// ============================================================

[BsonIgnoreExtraElements(Inherited = true)]
public class ManagerMetadataDocument
{
    [BsonId]
    public string Id { get; set; } = "iot-manager-v1";

    public long Sequence { get; set; } = 0;

    public bool Seeded { get; set; } = false;

    public int SchemaVersion { get; set; } = 2;

    public DateTime? InitializedAtUtc { get; set; }

    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;

    public Dictionary<string, long> CollectionSequences { get; set; } = new();

    [BsonExtraElements]
    public BsonDocument? ExtraElements { get; set; }
}

[BsonIgnoreExtraElements(Inherited = true)]
public class MqttBrokerDocument
{
    [BsonId]
    public long Id { get; set; }

    public string Name { get; set; } = "";
    public string? SiteId { get; set; }
    public string Host { get; set; } = "";
    public int Port { get; set; } = 8883;
    public string ClientId { get; set; } = "";
    public string ProtocolVersion { get; set; } = "V311"; // V311 | V500
    public string Transport { get; set; } = "Tcp"; // Tcp | WebSocket
    public string? WebSocketPath { get; set; }
    public bool UseTls { get; set; } = true;
    public bool AllowUntrustedCerts { get; set; } = false; // Dev only
    public bool ValidateHostname { get; set; } = true;
    public string? CaCertificatePemEncrypted { get; set; }
    public string? ClientCertificatePfxEncrypted { get; set; }
    public string? ClientCertificatePasswordEncrypted { get; set; }
    public string? Username { get; set; }
    public string? PasswordEncrypted { get; set; }
    public bool CredentialRequiresReentry { get; set; } = false;
    public string? CredentialError { get; set; }
    public int KeepAliveSeconds { get; set; } = 60;
    public int ConnectTimeoutSeconds { get; set; } = 15;
    public bool CleanStart { get; set; } = true;
    public int SessionExpirySeconds { get; set; } = 0;
    public int ReconnectBaseSeconds { get; set; } = 2;
    public int ReconnectMaxSeconds { get; set; } = 60;
    public bool IsActive { get; set; } = true;
    public bool IsArchived { get; set; } = false;
    public bool IsSimulationOnly { get; set; } = false;

    // Runtime & diagnostic status (never fake-connected)
    public string ConnectionState { get; set; } = "Disconnected"; // Disconnected | Connecting | Connected | Reconnecting | Error | Disabled
    public DateTime? LastConnectedUtc { get; set; }
    public DateTime? LastDisconnectedUtc { get; set; }
    public string? LastDisconnectReason { get; set; }
    public DateTime? LastActivityUtc { get; set; }
    public DateTime? NextRetryUtc { get; set; }
    public List<string> ActiveSubscriptions { get; set; } = [];
    public string? OwnerInstanceId { get; set; }
    public long FenceToken { get; set; }
    public bool VerifiedPrivateTlsAcl { get; set; } = false;

    public int Version { get; set; } = 1;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public string? CreatedByUserId { get; set; }

    [BsonExtraElements]
    public BsonDocument? ExtraElements { get; set; }
}

[BsonIgnoreExtraElements(Inherited = true)]
public class DeviceDocument
{
    [BsonId]
    public long Id { get; set; }

    public string DeviceCode { get; set; } = "";
    public string Name { get; set; } = "";
    public string? SiteId { get; set; }
    public string? DeviceTypeId { get; set; }
    public string DeviceTypeName { get; set; } = "Custom";
    public long BrokerId { get; set; }
    public bool IsSimulated { get; set; } = false;

    public string? Location { get; set; }
    public string? Description { get; set; }
    public string? SerialNumber { get; set; }
    public string? Model { get; set; }
    public string? FirmwareVersion { get; set; }

    public string TelemetryTopic { get; set; } = "";
    public string? CommandTopic { get; set; }
    public string? StatusTopic { get; set; }
    public string? AckTopic { get; set; }
    public int Qos { get; set; } = 1;
    public bool AllowCommands { get; set; } = false;
    public bool EquipmentReady { get; set; } = false;
    public List<string> PermittedCommands { get; set; } = [];
    public int ExpectedIntervalSeconds { get; set; } = 30;
    public int HeartbeatTimeoutSeconds { get; set; } = 120;

    // Preserved embedded Devices.Mappings (targetField -> jsonDotPath)
    public Dictionary<string, string> Mappings { get; set; } = new();

    public Dictionary<string, string> Units { get; set; } = new();
    public Dictionary<string, ThresholdRange> Thresholds { get; set; } = new();

    public bool IsActive { get; set; } = true;
    public bool IsArchived { get; set; } = false;

    // Real-time derived state — always starts WaitingForFirstMessage / Unknown
    public string AvailabilityState { get; set; } = "WaitingForFirstMessage"; // WaitingForFirstMessage | Online | Stale | Offline | Unknown
    public string? OperationalState { get; set; } // e.g., ON, OFF, FAULT (only from device telemetry/ack)
    public bool HasFault { get; set; } = false;
    public string? FaultCode { get; set; }
    public bool HasReceivedLiveMessage { get; set; } = false;
    public bool LastMessageWasRetained { get; set; } = false;
    public DateTime? LastSeenUtc { get; set; }
    public DateTime? LastValidTelemetryUtc { get; set; }
    public DateTime? LastHeartbeatUtc { get; set; }
    public DateTime? LastMqttActivityUtc { get; set; }
    public string? LastMatchedTopic { get; set; }
    public string? LastParseError { get; set; }
    public string? LastIdentifierMismatch { get; set; }
    public string? LastRawPayload { get; set; }
    public BsonDocument? LastMappedValues { get; set; }

    public int Version { get; set; } = 1;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public string? CreatedByUserId { get; set; }

    [BsonExtraElements]
    public BsonDocument? ExtraElements { get; set; }
}

public class ThresholdRange
{
    public double? Min { get; set; }
    public double? Max { get; set; }
}

[BsonIgnoreExtraElements(Inherited = true)]
public class MqttMessageDocument
{
    [BsonId]
    public long Id { get; set; }

    public long BrokerId { get; set; }
    public string? SiteId { get; set; }
    public long? DeviceId { get; set; }
    public string? DeviceCode { get; set; }
    public string Direction { get; set; } = "Inbound"; // Inbound | Outbound
    public string Topic { get; set; } = "";
    public int Qos { get; set; }
    public bool Retain { get; set; }
    public string PayloadRaw { get; set; } = "";
    public int PayloadBytes { get; set; }
    public bool IsValidJson { get; set; }
    public bool IsDuplicate { get; set; }
    public bool IsTestTraffic { get; set; }
    public string? ParseError { get; set; }
    public string? CorrelationId { get; set; }
    public string? DedupKey { get; set; }
    public DateTime ReceivedAtUtc { get; set; } = DateTime.UtcNow;

    [BsonExtraElements]
    public BsonDocument? ExtraElements { get; set; }
}

[BsonIgnoreExtraElements(Inherited = true)]
public class DeviceTelemetryDocument
{
    [BsonId]
    public long Id { get; set; }

    public long BrokerId { get; set; }
    public string? SiteId { get; set; }
    public long DeviceId { get; set; }
    public string DeviceCode { get; set; } = "";
    public string Topic { get; set; } = "";
    public BsonDocument Values { get; set; } = new();
    public string RawPayload { get; set; } = "";
    public List<string> UnmappedFields { get; set; } = [];
    public bool IsRetained { get; set; }
    public bool IsDuplicate { get; set; }
    public bool IsSimulated { get; set; }
    public DateTime? DeviceTimestampUtc { get; set; }
    public DateTime ReceivedAtUtc { get; set; } = DateTime.UtcNow;

    [BsonExtraElements]
    public BsonDocument? ExtraElements { get; set; }
}

[BsonIgnoreExtraElements(Inherited = true)]
public class DeviceCommandDocument
{
    [BsonId]
    public long Id { get; set; }

    // Standard UUID correlation ID
    public string CommandId { get; set; } = Guid.NewGuid().ToString();
    public string? IdempotencyKey { get; set; }
    public long BrokerId { get; set; }
    public string? SiteId { get; set; }
    public long DeviceId { get; set; }
    public string DeviceCode { get; set; } = "";
    public string Command { get; set; } = "";
    public string Topic { get; set; } = "";
    public string PayloadJson { get; set; } = "";
    public bool IsSimulated { get; set; } = false;

    // Pending | Published | Acknowledged | Failed | TimedOut | Rejected
    public string Status { get; set; } = "Pending";
    public string? AckStatus { get; set; }
    public string? AckPayloadRaw { get; set; }
    public string? AckReportedPumpStatus { get; set; }
    public string? ErrorMessage { get; set; }
    public bool LateAckReceived { get; set; } = false;
    public DateTime? LateAckAtUtc { get; set; }
    public string? LateAckPayloadRaw { get; set; }

    public string RequestedByUserId { get; set; } = "";
    public string RequestedByUsername { get; set; } = "";
    public DateTime RequestedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? PublishedAtUtc { get; set; }
    public DateTime ExpiresAtUtc { get; set; }
    public DateTime? AcknowledgedAtUtc { get; set; }
    public DateTime? CompletedAtUtc { get; set; }

    [BsonExtraElements]
    public BsonDocument? ExtraElements { get; set; }
}

[BsonIgnoreExtraElements(Inherited = true)]
public class DeviceStatusHistoryDocument
{
    [BsonId]
    public long Id { get; set; }

    public long BrokerId { get; set; }
    public string? SiteId { get; set; }
    public long DeviceId { get; set; }
    public string DeviceCode { get; set; } = "";
    public string PreviousState { get; set; } = "";
    public string NewState { get; set; } = "";
    public string? OperationalState { get; set; }
    public string Reason { get; set; } = "";
    public bool IsRetained { get; set; }
    public DateTime ChangedAtUtc { get; set; } = DateTime.UtcNow;

    [BsonExtraElements]
    public BsonDocument? ExtraElements { get; set; }
}

[BsonIgnoreExtraElements(Inherited = true)]
public class ApplicationLogDocument
{
    [BsonId]
    public long Id { get; set; }

    public string Level { get; set; } = "Information";
    public string Category { get; set; } = "";
    public string Message { get; set; } = "";
    public long? BrokerId { get; set; }
    public long? DeviceId { get; set; }
    public string? SiteId { get; set; }
    public string? CorrelationId { get; set; }
    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;

    [BsonExtraElements]
    public BsonDocument? ExtraElements { get; set; }
}

// ============================================================
// Supporting collections (string UUID _id)
// ============================================================

public class UserDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string Username { get; set; } = "";
    public string NormalizedUsername { get; set; } = "";
    public string Email { get; set; } = "";
    public string NormalizedEmail { get; set; } = "";
    public string DisplayName { get; set; } = "";
    public string? Phone { get; set; }
    public string PasswordHash { get; set; } = "";
    public bool MustChangePassword { get; set; } = false;
    public bool IsActive { get; set; } = true;
    public bool IsArchived { get; set; } = false;

    public int FailedLoginAttempts { get; set; } = 0;
    public DateTime? LockoutUntilUtc { get; set; }
    public DateTime? LastLoginAtUtc { get; set; }
    public DateTime? PasswordChangedAtUtc { get; set; }

    // MFA (TOTP + hashed recovery codes)
    public bool MfaEnabled { get; set; } = false;
    public string? MfaSecretEncrypted { get; set; }
    public string? MfaPendingSecretEncrypted { get; set; }
    public List<string> RecoveryCodeHashes { get; set; } = [];

    public int SecurityStampVersion { get; set; } = 1;
    public int Version { get; set; } = 1;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public string? CreatedByUserId { get; set; }
    public UserPreferencesDocument Preferences { get; set; } = new();
}

public class UserPreferencesDocument
{
    public string ThemeId { get; set; } = "navionix";
    public string Mode { get; set; } = "light"; // light | dark
    public string? AccentColor { get; set; }
    public string? SidebarColor { get; set; }
    public string? SurfaceColor { get; set; }
    public string? BackgroundColor { get; set; }
    public int BorderRadius { get; set; } = 12;
    public string Density { get; set; } = "comfortable"; // comfortable | compact
}

public class RoleDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string Code { get; set; } = "";
    public string NormalizedCode { get; set; } = "";
    public string Name { get; set; } = "";
    public string Description { get; set; } = "";
    public bool IsSystem { get; set; } = false;
    public bool IsPrivileged { get; set; } = false;
    public bool IsArchived { get; set; } = false;
    public string DataScope { get; set; } = "Assigned"; // Own | Assigned | All
    public List<string> Permissions { get; set; } = [];
    public int Version { get; set; } = 1;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class PermissionDocument
{
    [BsonId]
    public string Key { get; set; } = "";
    public string Module { get; set; } = "";
    public string Action { get; set; } = "";
    public string Description { get; set; } = "";
}

public class UserAssignmentDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string UserId { get; set; } = "";
    public List<string> RoleIds { get; set; } = [];
    public List<string> SiteIds { get; set; } = [];
    public List<long> BrokerIds { get; set; } = [];
    public List<long> DeviceIds { get; set; } = [];
    public string? DataScope { get; set; } // null = inherit from roles; otherwise Own | Assigned | All
    public bool AllResourcesScope { get; set; } = false;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public string? UpdatedByUserId { get; set; }
}

public class SessionDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string TokenHash { get; set; } = "";
    public string CsrfTokenHash { get; set; } = "";
    public string UserId { get; set; } = "";
    public int SecurityStampVersion { get; set; }
    public string? IpAddress { get; set; }
    public string? UserAgent { get; set; }
    public bool IsRevoked { get; set; } = false;
    public DateTime? RevokedAtUtc { get; set; }
    public string? RevokedReason { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime LastSeenAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAtUtc { get; set; }
}

public class PasswordResetTokenDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string UserId { get; set; } = "";
    public string TokenHash { get; set; } = "";
    public string Purpose { get; set; } = "Reset"; // Reset | Invite
    public bool IsUsed { get; set; } = false;
    public DateTime? UsedAtUtc { get; set; }
    public string? IssuedByUserId { get; set; }
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAtUtc { get; set; }
}

public class AuditLogDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string? ActorUserId { get; set; }
    public string? ActorUsername { get; set; }
    public string Action { get; set; } = "";
    public string Category { get; set; } = "";
    public string? TargetType { get; set; }
    public string? TargetId { get; set; }
    public string? SiteId { get; set; }
    public long? DeviceId { get; set; }
    public string Result { get; set; } = "Success"; // Success | Denied | Failed
    public string? Summary { get; set; }
    public string? ChangesJson { get; set; } // Redacted
    public string? IpAddress { get; set; }
    public string? CorrelationId { get; set; }
    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;
}

public class SiteDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string Code { get; set; } = "";
    public string NormalizedCode { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Location { get; set; }
    public double? Latitude { get; set; }
    public double? Longitude { get; set; }
    public string? Description { get; set; }
    public string TimeZoneId { get; set; } = "UTC";
    public bool IsActive { get; set; } = true;
    public bool IsArchived { get; set; } = false;
    public int Version { get; set; } = 1;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class DeviceTypeDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string Code { get; set; } = "";
    public string NormalizedCode { get; set; } = "";
    public string Name { get; set; } = "";
    public string? Description { get; set; }
    public string Category { get; set; } = "Sensor"; // Actuator | Sensor | Meter | Custom
    public bool SupportsCommands { get; set; } = false;
    public List<string> DefaultCommands { get; set; } = [];
    public Dictionary<string, string> DefaultUnits { get; set; } = new();
    public Dictionary<string, string> DefaultMappings { get; set; } = new();
    public bool IsBuiltIn { get; set; } = false;
    public bool IsArchived { get; set; } = false;
    public int Version { get; set; } = 1;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class AlertRuleDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string Name { get; set; } = "";
    public string? SiteId { get; set; }
    public long? DeviceId { get; set; }
    public string RuleType { get; set; } = "HighValue"; // Offline | HighValue | LowValue | FaultCode | Overcurrent
    public string? FieldName { get; set; }
    public double? Threshold { get; set; }
    public string Severity { get; set; } = "Warning"; // Info | Warning | Critical
    public bool IsActive { get; set; } = true;
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class AlertDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public string RuleId { get; set; } = "";
    public string RuleName { get; set; } = "";
    public string? SiteId { get; set; }
    public long DeviceId { get; set; }
    public string DeviceCode { get; set; } = "";
    public string Severity { get; set; } = "Warning";
    public string Message { get; set; } = "";
    public string Status { get; set; } = "Active"; // Active | Acknowledged | Recovered
    public double? TriggerValue { get; set; }
    public DateTime TriggeredAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime? AcknowledgedAtUtc { get; set; }
    public string? AcknowledgedByUsername { get; set; }
    public DateTime? RecoveredAtUtc { get; set; }
}

public class IngestionLeaseDocument
{
    [BsonId]
    public string BrokerKey { get; set; } = ""; // "broker:{brokerId}"

    public string OwnerInstanceId { get; set; } = "";
    public long FenceToken { get; set; }
    public DateTime AcquiredAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime ExpiresAtUtc { get; set; } = DateTime.UtcNow;
}

public class SimLogEntry
{
    public DateTime TimestampUtc { get; set; } = DateTime.UtcNow;
    public string Direction { get; set; } = "OUT"; // OUT | IN | SYS | ERR
    public string Topic { get; set; } = "";
    public string Summary { get; set; } = "";
}

public class SimulationDeviceDocument
{
    [BsonId]
    public string Id { get; set; } = Guid.NewGuid().ToString();

    public long? LinkedDeviceId { get; set; }
    public string DeviceCode { get; set; } = "";
    public string Name { get; set; } = "";
    public long BrokerId { get; set; }
    public string TopicNamespace { get; set; } = "sim";
    public string TelemetryTopic { get; set; } = "";
    public string? StatusTopic { get; set; }
    public string? CommandTopic { get; set; }
    public string? AckTopic { get; set; }
    public string Scenario { get; set; } = "Normal"; // Normal | Fault | MalformedJson | Offline | Custom
    public string AckMode { get; set; } = "SUCCESS"; // SUCCESS | FAILED | HOLD
    public string? CustomPayloadJson { get; set; }
    public double JitterPercent { get; set; } = 2.0;
    public int PublishIntervalSeconds { get; set; } = 4;
    public bool IsRunning { get; set; } = false;
    public string PumpStatus { get; set; } = "OFF";
    public string? PendingCommandId { get; set; }
    public string? PendingCommandName { get; set; }
    public DateTime? PendingCommandAtUtc { get; set; }
    public DateTime? LastPublishedUtc { get; set; }
    public DateTime? LastCommandReceivedUtc { get; set; }
    public string? LastError { get; set; }
    public List<SimLogEntry> RecentLogs { get; set; } = [];
    public DateTime CreatedAtUtc { get; set; } = DateTime.UtcNow;
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
}

public class CustomSettingItem
{
    public string Key { get; set; } = "";
    public string Value { get; set; } = "";
    public string Category { get; set; } = "General";
    public string? Description { get; set; }
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public string? UpdatedByUsername { get; set; }
}

public class SystemSettingsDocument
{
    [BsonId]
    public string Id { get; set; } = "runtime-v1";

    public bool? ReadOnly { get; set; }
    public bool? IngestionEnabled { get; set; }
    public bool? SimulatorsEnabled { get; set; }
    public bool? RealCommandsEnabled { get; set; }
    public int? CommandTimeoutSeconds { get; set; }
    public int? MaxFreshnessSeconds { get; set; }
    public int? MaxPayloadBytes { get; set; }
    public int? MaxMessagesPerExport { get; set; }
    public int? TelemetryDaysPreview { get; set; }
    public int? MessagesDaysPreview { get; set; }
    public int? LogsDaysPreview { get; set; }
    public List<CustomSettingItem> CustomSettings { get; set; } = [];
    public DateTime UpdatedAtUtc { get; set; } = DateTime.UtcNow;
    public string? UpdatedByUsername { get; set; }
}

namespace IoTDeviceManager.Api.Infrastructure;

public sealed class MongoOptions
{
    public const string Section = "Mongo";
    public string Database { get; set; } = "IoTDeviceManager";
}

public sealed class AppModeOptions
{
    public const string Section = "App";
    public bool ReadOnly { get; set; } = true;
    public string PublicBaseUrl { get; set; } = "";
    public string AllowedOrigins { get; set; } = "";
}

public sealed class MqttOptions
{
    public const string Section = "Mqtt";
    public bool IngestionEnabled { get; set; } = false;
    public int LeaseSeconds { get; set; } = 30;
    public int MaxQueueCapacity { get; set; } = 2000;
    public bool AllowPrivateDestinations { get; set; } = false;
    public bool AllowLoopbackDestinations { get; set; } = false;
    public string AllowedBrokerHosts { get; set; } = "";
}

public sealed class SimulatorsOptions
{
    public const string Section = "Simulators";
    public bool Enabled { get; set; } = false;
}

public sealed class SafetyOptions
{
    public const string Section = "Safety";
    public bool RealCommandsEnabled { get; set; } = false;
    public int CommandTimeoutSeconds { get; set; } = 30;
    public int MaxFreshnessSeconds { get; set; } = 120;
}

public sealed class SecurityOptions
{
    public const string Section = "Security";
    public string CredentialEncryptionKey { get; set; } = "";
    public string CredentialEncryptionKeyId { get; set; } = "v1";
    public string DataProtectionCollection { get; set; } = "DataProtectionKeys";
    public bool CookieSecure { get; set; } = true;
    public bool RequireMfaForPrivilegedRoles { get; set; } = false;
    public int MaxFailedLoginAttempts { get; set; } = 5;
    public int LockoutMinutes { get; set; } = 15;
    public int SessionHours { get; set; } = 12;
}

public sealed class LimitsOptions
{
    public const string Section = "Limits";
    public int MaxPayloadBytes { get; set; } = 65536;
    public int MaxMessagesPerExport { get; set; } = 50000;
}

public sealed class RetentionOptions
{
    public const string Section = "Retention";
    public int TelemetryDaysPreview { get; set; } = 90;
    public int MessagesDaysPreview { get; set; } = 30;
    public int LogsDaysPreview { get; set; } = 30;
}

public sealed class SmtpOptions
{
    public const string Section = "Smtp";
    public bool Enabled { get; set; } = false;
    public string Host { get; set; } = "";
    public int Port { get; set; } = 587;
    public bool UseTls { get; set; } = true;
    public string Username { get; set; } = "";
    public string Password { get; set; } = "";
    public string FromAddress { get; set; } = "";
}

public sealed class OpenApiOptions
{
    public const string Section = "OpenApi";
    public string Mode { get; set; } = "Off"; // Off | AdminOnly | DevOnly
}

public static class CollectionNames
{
    // Existing operational collections — preserved verbatim
    public const string MqttBrokers = "MqttBrokers";
    public const string Devices = "Devices";
    public const string MqttMessages = "MqttMessages";
    public const string DeviceTelemetry = "DeviceTelemetry";
    public const string DeviceCommands = "DeviceCommands";
    public const string DeviceStatusHistory = "DeviceStatusHistory";
    public const string ApplicationLogs = "ApplicationLogs";
    public const string ManagerMetadata = "ManagerMetadata";

    // Supporting collections
    public const string Users = "Users";
    public const string Roles = "Roles";
    public const string Permissions = "Permissions";
    public const string UserAssignments = "UserAssignments";
    public const string Sessions = "Sessions";
    public const string PasswordResetTokens = "PasswordResetTokens";
    public const string AuditLogs = "AuditLogs";
    public const string Sites = "Sites";
    public const string DeviceTypes = "DeviceTypes";
    public const string AlertRules = "AlertRules";
    public const string Alerts = "Alerts";
    public const string IngestionLeases = "IngestionLeases";
    public const string DataProtectionKeys = "DataProtectionKeys";
    public const string SimulationDevices = "SimulationDevices";
    public const string SystemSettings = "SystemSettings";

    public static readonly string[] Operational =
    [
        MqttBrokers, Devices, MqttMessages, DeviceTelemetry,
        DeviceCommands, DeviceStatusHistory, ApplicationLogs, ManagerMetadata
    ];

    public static readonly string[] Supporting =
    [
        Users, Roles, Permissions, UserAssignments, Sessions,
        PasswordResetTokens, AuditLogs, Sites, DeviceTypes,
        AlertRules, Alerts, IngestionLeases, DataProtectionKeys, SimulationDevices
    ];
}

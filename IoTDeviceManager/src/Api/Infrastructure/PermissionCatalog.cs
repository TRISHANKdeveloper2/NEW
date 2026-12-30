namespace IoTDeviceManager.Api.Infrastructure;

public sealed record PermissionDefinition(string Key, string Module, string Action, string Description);

public sealed record BuiltInRoleSeed(
    string Code,
    string Name,
    string Description,
    bool IsPrivileged,
    string[] Permissions);

/// <summary>
/// Canonical granular Permission Master &amp; built-in Role Master catalog.
/// Deny by default. Action and resource scope are always evaluated together.
/// </summary>
public static class PermissionCatalog
{
    public static readonly string[] Modules =
    [
        "users", "roles", "sites", "brokers", "devices",
        "telemetry", "reports", "commands", "mqtt_console",
        "simulators", "settings", "audit"
    ];

    public static readonly string[] Actions =
    [
        "View", "Create", "Edit", "Archive", "Assign",
        "Connect", "Subscribe", "TestPublish", "Export",
        "Start", "Stop", "ResetFault", "ManageCredentials"
    ];

    public static readonly IReadOnlyList<PermissionDefinition> All =
    [
        // Users
        new("users.View", "users", "View", "View user accounts and profiles within scope"),
        new("users.Create", "users", "Create", "Create new user accounts"),
        new("users.Edit", "users", "Edit", "Edit user details, unlock, reset password, revoke sessions"),
        new("users.Archive", "users", "Archive", "Deactivate or archive user accounts"),
        new("users.Assign", "users", "Assign", "Assign roles, sites, brokers, and devices to users"),

        // Roles
        new("roles.View", "roles", "View", "View roles and permission matrix"),
        new("roles.Create", "roles", "Create", "Create or clone custom roles"),
        new("roles.Edit", "roles", "Edit", "Edit custom role permissions"),
        new("roles.Archive", "roles", "Archive", "Archive unused custom roles"),

        // Sites
        new("sites.View", "sites", "View", "View assigned sites and device types"),
        new("sites.Create", "sites", "Create", "Create sites and device types"),
        new("sites.Edit", "sites", "Edit", "Edit sites and device types"),
        new("sites.Archive", "sites", "Archive", "Archive sites and device types"),

        // Brokers
        new("brokers.View", "brokers", "View", "View broker settings (never secrets) and status"),
        new("brokers.Create", "brokers", "Create", "Register new real MQTT brokers"),
        new("brokers.Edit", "brokers", "Edit", "Edit broker connection configuration"),
        new("brokers.Archive", "brokers", "Archive", "Archive brokers"),
        new("brokers.Connect", "brokers", "Connect", "Connect, disconnect, reconnect, and test brokers"),
        new("brokers.ManageCredentials", "brokers", "ManageCredentials", "Set or rotate broker credentials and certificates"),

        // Devices
        new("devices.View", "devices", "View", "View assigned devices and diagnostics"),
        new("devices.Create", "devices", "Create", "Register new devices"),
        new("devices.Edit", "devices", "Edit", "Edit device metadata, topics, and mappings"),
        new("devices.Archive", "devices", "Archive", "Archive devices"),
        new("devices.Assign", "devices", "Assign", "Manage device user assignments"),

        // Telemetry
        new("telemetry.View", "telemetry", "View", "View live sensor values and charts"),
        new("telemetry.Export", "telemetry", "Export", "Export telemetry and message JSON/CSV"),

        // Reports
        new("reports.View", "reports", "View", "View reports, alerts, and history"),
        new("reports.Edit", "reports", "Edit", "Create/edit alert rules and acknowledge alerts"),
        new("reports.Export", "reports", "Export", "Download report exports (JSON/CSV)"),

        // Commands
        new("commands.View", "commands", "View", "View device command history and outcomes"),
        new("commands.Start", "commands", "Start", "Request START command on assigned controllable devices"),
        new("commands.Stop", "commands", "Stop", "Request STOP command on assigned controllable devices"),
        new("commands.ResetFault", "commands", "ResetFault", "Request RESET_FAULT command on assigned devices"),

        // MQTT Console
        new("mqtt_console.View", "mqtt_console", "View", "Open MQTT Explorer for authorized brokers"),
        new("mqtt_console.Subscribe", "mqtt_console", "Subscribe", "Subscribe to scoped topic filters"),
        new("mqtt_console.TestPublish", "mqtt_console", "TestPublish", "Publish only to isolated test topics (test/*, sim/*)"),

        // Simulators
        new("simulators.View", "simulators", "View", "View optional simulation lab status"),
        new("simulators.Create", "simulators", "Create", "Create virtual simulation devices"),
        new("simulators.Start", "simulators", "Start", "Start simulation runners"),
        new("simulators.Stop", "simulators", "Stop", "Stop simulation runners"),
        new("simulators.Edit", "simulators", "Edit", "Configure simulation scenarios and payloads"),

        // Settings
        new("settings.View", "settings", "View", "View system flags, retention preview, and key status"),
        new("settings.Edit", "settings", "Edit", "Update permitted system settings"),

        // Audit
        new("audit.View", "audit", "View", "View audit logs and diagnostics"),
        new("audit.Export", "audit", "Export", "Export audit logs")
    ];

    public static readonly HashSet<string> ValidKeys = All.Select(p => p.Key).ToHashSet(StringComparer.Ordinal);

    public const string SuperAdminCode = "SUPER_ADMIN";
    public const string AdminCode = "ADMIN";
    public const string OperatorCode = "OPERATOR";
    public const string TechnicianCode = "TECHNICIAN";
    public const string ViewerCode = "VIEWER";

    public static readonly IReadOnlyList<BuiltInRoleSeed> BuiltInRoles =
    [
        new(
            SuperAdminCode,
            "Super Admin",
            "Manages the entire deployment, users, roles, security, and all resource assignments.",
            IsPrivileged: true,
            Permissions: All.Select(p => p.Key).ToArray()
        ),
        new(
            AdminCode,
            "Admin",
            "Manages permitted sites, ordinary users, devices, and brokers within assigned scope. Cannot grant roles or scopes beyond own authority.",
            IsPrivileged: true,
            Permissions:
            [
                "users.View", "users.Create", "users.Edit", "users.Archive", "users.Assign",
                "roles.View",
                "sites.View", "sites.Edit",
                "brokers.View", "brokers.Create", "brokers.Edit", "brokers.Connect",
                "devices.View", "devices.Create", "devices.Edit", "devices.Archive", "devices.Assign",
                "telemetry.View", "telemetry.Export",
                "reports.View", "reports.Edit", "reports.Export",
                "commands.View",
                "mqtt_console.View", "mqtt_console.Subscribe",
                "settings.View",
                "audit.View"
            ]
        ),
        new(
            OperatorCode,
            "Operator",
            "Monitors assigned devices and may request explicitly granted actions. No user or broker credential management.",
            IsPrivileged: false,
            Permissions:
            [
                "sites.View",
                "brokers.View",
                "devices.View",
                "telemetry.View",
                "reports.View", "reports.Edit",
                "commands.View", "commands.Start", "commands.Stop", "commands.ResetFault"
            ]
        ),
        new(
            TechnicianCode,
            "Technician",
            "Commissions assigned devices and diagnoses MQTT connections. No real actuation by default.",
            IsPrivileged: false,
            Permissions:
            [
                "sites.View",
                "brokers.View", "brokers.Connect",
                "devices.View", "devices.Create", "devices.Edit",
                "telemetry.View",
                "reports.View",
                "commands.View",
                "mqtt_console.View", "mqtt_console.Subscribe", "mqtt_console.TestPublish",
                "audit.View"
            ]
        ),
        new(
            ViewerCode,
            "Viewer",
            "Reads assigned device status and charts. Export requires a separate grant.",
            IsPrivileged: false,
            Permissions:
            [
                "sites.View",
                "devices.View",
                "telemetry.View",
                "reports.View",
                "commands.View"
            ]
        )
    ];

    public static bool IsProtectedSystemRole(string code) =>
        code is SuperAdminCode or AdminCode or OperatorCode or TechnicianCode or ViewerCode;
}

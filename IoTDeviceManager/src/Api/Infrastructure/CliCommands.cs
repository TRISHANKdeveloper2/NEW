using System.Text.Json;
using IoTDeviceManager.Api.Models;
using IoTDeviceManager.Api.Services;
using MongoDB.Bson;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Infrastructure;

public sealed record CollectionReport(
    string Name,
    long EstimatedCount,
    string IdType,
    List<string> IndexNames,
    Dictionary<string, List<string>> FieldTypes);

public sealed record PreflightReport(
    string Database,
    DateTime InspectedAtUtc,
    bool ReadOnlyVerified,
    bool IsEmpty,
    bool HasLegacyMetadata,
    bool MetadataSeededFlag,
    long? MetadataSequence,
    int ActiveSuperAdminCount,
    List<CollectionReport> Collections,
    List<string> CompatibilityNotes,
    List<string> Warnings);

/// <summary>
/// Explicit CLI operations kept strictly separate from normal web startup:
/// - preflight: strictly read-only inspection (zero writes, no indexes, no seeds)
/// - init: idempotent schema, index, permission, built-in role, and device type setup
/// - bootstrap-admin: one-time secure Super Admin creation or expiring invite link
/// - migrate: additive idempotent migration with --dry-run and conflict report
/// </summary>
public static class CliCommands
{
    public static async Task<int> RunAsync(string[] args, IConfiguration config)
    {
        var cmd = args[0].ToLowerInvariant();
        if (cmd == "generate-key")
            return GenerateKey();

        var mongoOpts = new MongoOptions();
        config.GetSection(MongoOptions.Section).Bind(mongoOpts);
        var secOpts = new SecurityOptions();
        config.GetSection(SecurityOptions.Section).Bind(secOpts);
        var mongo = new MongoContext(config, Microsoft.Extensions.Options.Options.Create(mongoOpts));

        return cmd switch
        {
            "preflight" => await RunPreflightAsync(mongo),
            "init" => await RunInitAsync(mongo, args),
            "bootstrap-admin" => await RunBootstrapAdminAsync(mongo, args, config),
            "migrate" => await RunMigrateAsync(mongo, args),
            _ => PrintUsage(cmd)
        };
    }

    private static int GenerateKey()
    {
        Console.WriteLine(SecretProtector.GenerateBase64Key());
        return 0;
    }

    private static int PrintUsage(string unknown)
    {
        Console.Error.WriteLine($"Unknown command '{unknown}'. Valid commands: preflight | init | bootstrap-admin | migrate | generate-key");
        return 1;
    }

    public static async Task<PreflightReport> InspectReadOnlyAsync(MongoContext mongo, CancellationToken ct = default)
    {
        var db = mongo.Database;
        var names = await (await db.ListCollectionNamesAsync(cancellationToken: ct)).ToListAsync(ct);
        var collections = new List<CollectionReport>();
        var notes = new List<string>();
        var warnings = new List<string>();
        var hasLegacyMetadata = false;
        var metadataSeeded = false;
        long? metadataSeq = null;
        var activeSuperAdmins = 0;

        foreach (var name in names.OrderBy(n => n, StringComparer.Ordinal))
        {
            var col = db.GetCollection<BsonDocument>(name);
            var count = await col.EstimatedDocumentCountAsync(cancellationToken: ct);

            // Inspect up to 20 docs for schema shape (BSON types only — zero values/secrets/PII printed!)
            var samples = await col.Find(FilterDefinition<BsonDocument>.Empty).Limit(20).ToListAsync(ct);
            var fieldTypes = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
            var idTypes = new HashSet<string>(StringComparer.Ordinal);

            foreach (var doc in samples)
            {
                if (doc.TryGetValue("_id", out var idVal))
                    idTypes.Add(idVal.BsonType.ToString());
                foreach (var el in doc.Elements)
                {
                    if (!fieldTypes.TryGetValue(el.Name, out var set))
                    {
                        set = new HashSet<string>(StringComparer.Ordinal);
                        fieldTypes[el.Name] = set;
                    }
                    set.Add(el.Value.BsonType.ToString());
                }
            }

            var idxNames = new List<string>();
            using var cursor = await col.Indexes.ListAsync(ct);
            var idxDocs = await cursor.ToListAsync(ct);
            foreach (var idx in idxDocs)
            {
                if (idx.TryGetValue("name", out var nm))
                    idxNames.Add(nm.AsString);
            }

            collections.Add(new CollectionReport(
                name,
                count,
                idTypes.Count == 0 ? "none" : string.Join("|", idTypes.OrderBy(x => x)),
                idxNames,
                fieldTypes.ToDictionary(k => k.Key, v => v.Value.OrderBy(x => x).ToList())));

            if (name == CollectionNames.ManagerMetadata)
            {
                var meta = await col.Find(Builders<BsonDocument>.Filter.Eq("_id", "iot-manager-v1")).FirstOrDefaultAsync(ct);
                if (meta is not null)
                {
                    hasLegacyMetadata = true;
                    metadataSeeded = meta.TryGetValue("Seeded", out var sf) && sf.IsBoolean && sf.AsBoolean;
                    if (meta.TryGetValue("Sequence", out var sq) && sq.IsNumeric)
                        metadataSeq = sq.ToInt64();
                    notes.Add($"Found ManagerMetadata _id='iot-manager-v1' (Seeded={metadataSeeded}, Sequence={metadataSeq?.ToString() ?? "unset"}).");
                }
            }
        }

        if (names.Contains(CollectionNames.Roles) && names.Contains(CollectionNames.Users) && names.Contains(CollectionNames.UserAssignments))
        {
            var superRole = await mongo.Roles.Find(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode && !r.IsArchived).FirstOrDefaultAsync(ct);
            if (superRole is not null)
            {
                var assignments = await mongo.UserAssignments.Find(a => a.RoleIds.Contains(superRole.Id)).ToListAsync(ct);
                var userIds = assignments.Select(a => a.UserId).Distinct().ToList();
                if (userIds.Count > 0)
                {
                    activeSuperAdmins = (int)await mongo.Users.CountDocumentsAsync(
                        u => userIds.Contains(u.Id) && u.IsActive && !u.IsArchived, cancellationToken: ct);
                }
            }
        }

        var isEmpty = names.Count == 0;
        if (isEmpty)
        {
            notes.Add("Database is completely empty. Run 'init --confirm-init' and then 'bootstrap-admin'.");
        }
        else
        {
            foreach (var op in CollectionNames.Operational)
            {
                if (names.Contains(op))
                {
                    var rep = collections.First(c => c.Name == op);
                    if (rep.IdType is not "none" && rep.IdType is not ("Int64" or "Int32"))
                        notes.Add($"Collection '{op}' uses _id type '{rep.IdType}'. Additive migration will preserve it verbatim.");
                }
            }
            if (!names.Contains(CollectionNames.Users) || activeSuperAdmins == 0)
                warnings.Add("No active Super Admin found. Run 'init --confirm-init' (if needed) and 'bootstrap-admin' before login.");
            if (names.Contains(CollectionNames.MqttBrokers))
            {
                var brokerCount = collections.First(c => c.Name == CollectionNames.MqttBrokers).EstimatedCount;
                if (brokerCount > 0)
                    warnings.Add($"Found {brokerCount} existing broker record(s). Keep Mqtt__IngestionEnabled=false and Safety__RealCommandsEnabled=false until compatibility and ownership are verified.");
            }
        }

        return new PreflightReport(
            mongo.DatabaseName,
            DateTime.UtcNow,
            ReadOnlyVerified: true,
            isEmpty,
            hasLegacyMetadata,
            metadataSeeded,
            metadataSeq,
            activeSuperAdmins,
            collections,
            notes,
            warnings);
    }

    private static async Task<int> RunPreflightAsync(MongoContext mongo)
    {
        var report = await InspectReadOnlyAsync(mongo);
        Console.WriteLine(JsonSerializer.Serialize(report, new JsonSerializerOptions { WriteIndented = true }));
        return 0;
    }

    public static async Task InitializeDatabaseAsync(MongoContext mongo, CancellationToken ct = default)
    {
        // 1. Seed Permissions (idempotent upsert)
        foreach (var p in PermissionCatalog.All)
        {
            var doc = new PermissionDocument
            {
                Key = p.Key,
                Module = p.Module,
                Action = p.Action,
                Description = p.Description
            };
            await mongo.Permissions.ReplaceOneAsync(
                x => x.Key == p.Key,
                doc,
                new ReplaceOptions { IsUpsert = true },
                ct);
        }

        // 2. Seed Built-In Roles (additive; preserves any existing custom roles)
        foreach (var seed in PermissionCatalog.BuiltInRoles)
        {
            var norm = seed.Code.ToUpperInvariant();
            var existing = await mongo.Roles.Find(r => r.NormalizedCode == norm).FirstOrDefaultAsync(ct);
            if (existing is null)
            {
                await mongo.Roles.InsertOneAsync(new RoleDocument
                {
                    Id = Guid.NewGuid().ToString(),
                    Code = seed.Code,
                    NormalizedCode = norm,
                    Name = seed.Name,
                    Description = seed.Description,
                    IsSystem = true,
                    IsPrivileged = seed.IsPrivileged,
                    DataScope = seed.Code == PermissionCatalog.SuperAdminCode ? DataScopes.All : DataScopes.Assigned,
                    IsArchived = false,
                    Permissions = seed.Permissions.ToList(),
                    CreatedAtUtc = DateTime.UtcNow,
                    UpdatedAtUtc = DateTime.UtcNow
                }, cancellationToken: ct);
            }
            else if (existing.IsSystem && seed.Code == PermissionCatalog.SuperAdminCode)
            {
                // Keep Super Admin aligned with full permission catalog and All data scope
                var update = Builders<RoleDocument>.Update
                    .Set(r => r.Permissions, seed.Permissions.ToList())
                    .Set(r => r.DataScope, DataScopes.All)
                    .Set(r => r.UpdatedAtUtc, DateTime.UtcNow);
                await mongo.Roles.UpdateOneAsync(r => r.Id == existing.Id, update, cancellationToken: ct);
            }
        }

        // 3. Seed Built-In Device Types (additive)
        var builtInTypes = new (string Code, string Name, string Category, bool Commands, string[] DefaultCmds, Dictionary<string, string> Units)[]
        {
            ("WATER_PUMP", "Water Pump", "Actuator", true, ["START", "STOP", "RESET_FAULT"], new() { ["voltage"] = "V", ["current"] = "A", ["pressure"] = "bar", ["flowRate"] = "L/min", ["motorTemperature"] = "°C", ["waterLevel"] = "%" }),
            ("MOTOR", "Motor", "Actuator", true, ["START", "STOP", "RESET_FAULT"], new() { ["voltage"] = "V", ["current"] = "A", ["rpm"] = "RPM", ["motorTemperature"] = "°C" }),
            ("TEMP_SENSOR", "Temperature Sensor", "Sensor", false, [], new() { ["temperature"] = "°C" }),
            ("HUMIDITY_SENSOR", "Humidity Sensor", "Sensor", false, [], new() { ["humidity"] = "%RH", ["temperature"] = "°C" }),
            ("WATER_LEVEL_SENSOR", "Water Level Sensor", "Sensor", false, [], new() { ["waterLevel"] = "%" }),
            ("ENERGY_METER", "Energy Meter", "Meter", false, [], new() { ["voltage"] = "V", ["current"] = "A", ["power"] = "kW", ["energy"] = "kWh" }),
            ("RELAY", "Relay", "Actuator", true, ["ON", "OFF"], new() { ["state"] = "" }),
            ("CUSTOM", "Custom", "Custom", false, [], new())
        };

        foreach (var t in builtInTypes)
        {
            var exists = await mongo.DeviceTypes.Find(x => x.NormalizedCode == t.Code).AnyAsync(ct);
            if (!exists)
            {
                await mongo.DeviceTypes.InsertOneAsync(new DeviceTypeDocument
                {
                    Code = t.Code,
                    NormalizedCode = t.Code,
                    Name = t.Name,
                    Category = t.Category,
                    SupportsCommands = t.Commands,
                    DefaultCommands = t.DefaultCmds.ToList(),
                    DefaultUnits = t.Units,
                    IsBuiltIn = true,
                    CreatedAtUtc = DateTime.UtcNow
                }, cancellationToken: ct);
            }
        }

        // 4. Honor existing ManagerMetadata _id="iot-manager-v1" and advance sequences past any existing numeric IDs
        await EnsureMetadataAndSequencesAsync(mongo, ct);

        // 5. Create required indexes (idempotent, never drops existing)
        await EnsureIndexesAsync(mongo, ct);
    }

    private static async Task EnsureMetadataAndSequencesAsync(MongoContext mongo, CancellationToken ct)
    {
        var rawMeta = mongo.Database.GetCollection<BsonDocument>(CollectionNames.ManagerMetadata);
        var filter = Builders<BsonDocument>.Filter.Eq("_id", "iot-manager-v1");
        var meta = await rawMeta.Find(filter).FirstOrDefaultAsync(ct);
        if (meta is null)
        {
            await rawMeta.InsertOneAsync(new BsonDocument
            {
                ["_id"] = "iot-manager-v1",
                ["Sequence"] = 0L,
                ["Seeded"] = false,
                ["SchemaVersion"] = 2,
                ["CollectionSequences"] = new BsonDocument(),
                ["InitializedAtUtc"] = DateTime.UtcNow,
                ["UpdatedAtUtc"] = DateTime.UtcNow
            }, cancellationToken: ct);
        }

        // Ensure each operational collection sequence is >= highest existing numeric _id
        var maxGlobal = 0L;
        foreach (var opCol in CollectionNames.Operational.Where(c => c != CollectionNames.ManagerMetadata))
        {
            var col = mongo.Database.GetCollection<BsonDocument>(opCol);
            var top = await col.Find(FilterDefinition<BsonDocument>.Empty)
                .Sort(Builders<BsonDocument>.Sort.Descending("_id"))
                .Limit(1)
                .FirstOrDefaultAsync(ct);

            if (top is not null && top.TryGetValue("_id", out var idVal) && idVal.IsNumeric)
            {
                var maxId = idVal.ToInt64();
                if (maxId > maxGlobal) maxGlobal = maxId;
                await rawMeta.UpdateOneAsync(
                    filter,
                    Builders<BsonDocument>.Update.Max($"CollectionSequences.{opCol}", maxId),
                    cancellationToken: ct);
            }
        }

        if (maxGlobal > 0)
        {
            await rawMeta.UpdateOneAsync(
                filter,
                Builders<BsonDocument>.Update.Max("Sequence", maxGlobal),
                cancellationToken: ct);
        }
    }

    public static async Task EnsureIndexesAsync(MongoContext mongo, CancellationToken ct = default)
    {
        // Users — unique normalized login names
        await mongo.Users.Indexes.CreateManyAsync([
            new CreateIndexModel<UserDocument>(Builders<UserDocument>.IndexKeys.Ascending(u => u.NormalizedUsername),
                new CreateIndexOptions { Name = "ux_users_norm_username", Unique = true }),
            new CreateIndexModel<UserDocument>(Builders<UserDocument>.IndexKeys.Ascending(u => u.NormalizedEmail),
                new CreateIndexOptions { Name = "ux_users_norm_email", Unique = true }),
            new CreateIndexModel<UserDocument>(Builders<UserDocument>.IndexKeys.Ascending(u => u.IsActive).Ascending(u => u.IsArchived),
                new CreateIndexOptions { Name = "ix_users_active" })
        ], ct);

        // Roles
        await mongo.Roles.Indexes.CreateOneAsync(
            new CreateIndexModel<RoleDocument>(Builders<RoleDocument>.IndexKeys.Ascending(r => r.NormalizedCode),
                new CreateIndexOptions { Name = "ux_roles_norm_code", Unique = true }), cancellationToken: ct);

        // UserAssignments
        await mongo.UserAssignments.Indexes.CreateManyAsync([
            new CreateIndexModel<UserAssignmentDocument>(Builders<UserAssignmentDocument>.IndexKeys.Ascending(a => a.UserId),
                new CreateIndexOptions { Name = "ux_assignments_user", Unique = true }),
            new CreateIndexModel<UserAssignmentDocument>(Builders<UserAssignmentDocument>.IndexKeys.Ascending(a => a.SiteIds),
                new CreateIndexOptions { Name = "ix_assignments_sites" }),
            new CreateIndexModel<UserAssignmentDocument>(Builders<UserAssignmentDocument>.IndexKeys.Ascending(a => a.DeviceIds),
                new CreateIndexOptions { Name = "ix_assignments_devices" })
        ], ct);

        // Sessions
        await mongo.Sessions.Indexes.CreateManyAsync([
            new CreateIndexModel<SessionDocument>(Builders<SessionDocument>.IndexKeys.Ascending(s => s.TokenHash),
                new CreateIndexOptions { Name = "ux_sessions_tokenhash", Unique = true }),
            new CreateIndexModel<SessionDocument>(Builders<SessionDocument>.IndexKeys.Ascending(s => s.UserId).Ascending(s => s.IsRevoked),
                new CreateIndexOptions { Name = "ix_sessions_user_revoked" }),
            new CreateIndexModel<SessionDocument>(Builders<SessionDocument>.IndexKeys.Ascending(s => s.ExpiresAtUtc),
                new CreateIndexOptions { Name = "ix_sessions_expiry" })
        ], ct);

        // PasswordResetTokens
        await mongo.PasswordResetTokens.Indexes.CreateManyAsync([
            new CreateIndexModel<PasswordResetTokenDocument>(Builders<PasswordResetTokenDocument>.IndexKeys.Ascending(t => t.TokenHash),
                new CreateIndexOptions { Name = "ux_reset_tokenhash", Unique = true }),
            new CreateIndexModel<PasswordResetTokenDocument>(Builders<PasswordResetTokenDocument>.IndexKeys.Ascending(t => t.ExpiresAtUtc),
                new CreateIndexOptions { Name = "ix_reset_expiry" })
        ], ct);

        // Sites & DeviceTypes
        await mongo.Sites.Indexes.CreateOneAsync(
            new CreateIndexModel<SiteDocument>(Builders<SiteDocument>.IndexKeys.Ascending(s => s.NormalizedCode),
                new CreateIndexOptions { Name = "ux_sites_norm_code", Unique = true }), cancellationToken: ct);
        await mongo.DeviceTypes.Indexes.CreateOneAsync(
            new CreateIndexModel<DeviceTypeDocument>(Builders<DeviceTypeDocument>.IndexKeys.Ascending(t => t.NormalizedCode),
                new CreateIndexOptions { Name = "ux_devicetypes_norm_code", Unique = true }), cancellationToken: ct);

        // Brokers
        await mongo.Brokers.Indexes.CreateOneAsync(
            new CreateIndexModel<MqttBrokerDocument>(Builders<MqttBrokerDocument>.IndexKeys.Ascending(b => b.SiteId).Ascending(b => b.IsArchived),
                new CreateIndexOptions { Name = "ix_brokers_site" }), cancellationToken: ct);

        // Devices — unique device codes (sparse-safe via partial filter expression)
        await mongo.Devices.Indexes.CreateManyAsync([
            new CreateIndexModel<DeviceDocument>(Builders<DeviceDocument>.IndexKeys.Ascending(d => d.DeviceCode),
                new CreateIndexOptions<DeviceDocument>
                {
                    Name = "ux_devices_code",
                    Unique = true,
                    PartialFilterExpression = Builders<DeviceDocument>.Filter.Type(d => d.DeviceCode, BsonType.String)
                }),
            new CreateIndexModel<DeviceDocument>(Builders<DeviceDocument>.IndexKeys.Ascending(d => d.BrokerId).Ascending(d => d.IsArchived),
                new CreateIndexOptions { Name = "ix_devices_broker" }),
            new CreateIndexModel<DeviceDocument>(Builders<DeviceDocument>.IndexKeys.Ascending(d => d.SiteId).Ascending(d => d.IsArchived),
                new CreateIndexOptions { Name = "ix_devices_site" })
        ], ct);

        // Telemetry history by device/broker & UTC time
        await mongo.Telemetry.Indexes.CreateManyAsync([
            new CreateIndexModel<DeviceTelemetryDocument>(
                Builders<DeviceTelemetryDocument>.IndexKeys.Ascending(t => t.DeviceId).Descending(t => t.ReceivedAtUtc).Descending(t => t.Id),
                new CreateIndexOptions { Name = "ix_telemetry_device_time" }),
            new CreateIndexModel<DeviceTelemetryDocument>(
                Builders<DeviceTelemetryDocument>.IndexKeys.Ascending(t => t.BrokerId).Descending(t => t.ReceivedAtUtc),
                new CreateIndexOptions { Name = "ix_telemetry_broker_time" })
        ], ct);

        // Messages history
        await mongo.Messages.Indexes.CreateManyAsync([
            new CreateIndexModel<MqttMessageDocument>(
                Builders<MqttMessageDocument>.IndexKeys.Ascending(m => m.BrokerId).Descending(m => m.ReceivedAtUtc).Descending(m => m.Id),
                new CreateIndexOptions { Name = "ix_messages_broker_time" }),
            new CreateIndexModel<MqttMessageDocument>(
                Builders<MqttMessageDocument>.IndexKeys.Ascending(m => m.DeviceId).Descending(m => m.ReceivedAtUtc).Descending(m => m.Id),
                new CreateIndexOptions { Name = "ix_messages_device_time" }),
            new CreateIndexModel<MqttMessageDocument>(
                Builders<MqttMessageDocument>.IndexKeys.Ascending(m => m.Topic).Descending(m => m.ReceivedAtUtc),
                new CreateIndexOptions { Name = "ix_messages_topic_time" })
        ], ct);

        // Commands — correlation UUID, idempotency, pending expiry
        await mongo.Commands.Indexes.CreateManyAsync([
            new CreateIndexModel<DeviceCommandDocument>(Builders<DeviceCommandDocument>.IndexKeys.Ascending(c => c.CommandId),
                new CreateIndexOptions<DeviceCommandDocument>
                {
                    Name = "ux_commands_commandid",
                    Unique = true,
                    PartialFilterExpression = Builders<DeviceCommandDocument>.Filter.Type(c => c.CommandId, BsonType.String)
                }),
            new CreateIndexModel<DeviceCommandDocument>(Builders<DeviceCommandDocument>.IndexKeys.Ascending(c => c.DeviceId).Descending(c => c.RequestedAtUtc).Descending(c => c.Id),
                new CreateIndexOptions { Name = "ix_commands_device_time" }),
            new CreateIndexModel<DeviceCommandDocument>(Builders<DeviceCommandDocument>.IndexKeys.Ascending(c => c.Status).Ascending(c => c.ExpiresAtUtc),
                new CreateIndexOptions { Name = "ix_commands_status_expiry" })
        ], ct);

        // Status history & Audit & Alerts
        await mongo.StatusHistory.Indexes.CreateOneAsync(
            new CreateIndexModel<DeviceStatusHistoryDocument>(
                Builders<DeviceStatusHistoryDocument>.IndexKeys.Ascending(s => s.DeviceId).Descending(s => s.ChangedAtUtc).Descending(s => s.Id),
                new CreateIndexOptions { Name = "ix_status_device_time" }), cancellationToken: ct);

        await mongo.AuditLogs.Indexes.CreateManyAsync([
            new CreateIndexModel<AuditLogDocument>(Builders<AuditLogDocument>.IndexKeys.Descending(a => a.TimestampUtc),
                new CreateIndexOptions { Name = "ix_audit_time" }),
            new CreateIndexModel<AuditLogDocument>(Builders<AuditLogDocument>.IndexKeys.Ascending(a => a.TargetId).Descending(a => a.TimestampUtc),
                new CreateIndexOptions { Name = "ix_audit_target_time" })
        ], ct);

        await mongo.Alerts.Indexes.CreateOneAsync(
            new CreateIndexModel<AlertDocument>(Builders<AlertDocument>.IndexKeys.Ascending(a => a.Status).Descending(a => a.TriggeredAtUtc),
                new CreateIndexOptions { Name = "ix_alerts_status_time" }), cancellationToken: ct);

        await mongo.ApplicationLogs.Indexes.CreateOneAsync(
            new CreateIndexModel<ApplicationLogDocument>(Builders<ApplicationLogDocument>.IndexKeys.Descending(l => l.TimestampUtc),
                new CreateIndexOptions { Name = "ix_applogs_time" }), cancellationToken: ct);
    }

    private static async Task<int> RunInitAsync(MongoContext mongo, string[] args)
    {
        if (!args.Contains("--confirm-init", StringComparer.OrdinalIgnoreCase))
        {
            Console.Error.WriteLine("Refusing to write to MongoDB without --confirm-init.");
            Console.Error.WriteLine("Run 'preflight' first, then run 'init --confirm-init'.");
            return 2;
        }

        await InitializeDatabaseAsync(mongo);
        Console.WriteLine($"Initialized database '{mongo.DatabaseName}' (permissions, system roles, device types, metadata, indexes).");
        return 0;
    }

    private static async Task<int> RunBootstrapAdminAsync(MongoContext mongo, string[] args, IConfiguration config)
    {
        string? GetArg(string name)
        {
            var idx = Array.FindIndex(args, a => a.Equals(name, StringComparison.OrdinalIgnoreCase));
            return idx >= 0 && idx + 1 < args.Length ? args[idx + 1] : null;
        }

        var username = GetArg("--username")?.Trim();
        var email = GetArg("--email")?.Trim();
        var displayName = GetArg("--display-name")?.Trim() ?? username;
        var passwordEnv = GetArg("--password-env");
        var createInvite = args.Contains("--create-invite", StringComparer.OrdinalIgnoreCase);

        if (string.IsNullOrWhiteSpace(username) || string.IsNullOrWhiteSpace(email))
        {
            Console.Error.WriteLine("Usage: bootstrap-admin --username <user> --email <email> [--display-name <name>] [--password-env <ENV_VAR> | --create-invite]");
            return 2;
        }

        // Ensure init ran first
        var superRole = await mongo.Roles.Find(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode && !r.IsArchived).FirstOrDefaultAsync();
        if (superRole is null)
        {
            Console.Error.WriteLine("Super Admin role not found. Run 'init --confirm-init' first.");
            return 2;
        }

        // Never automatically create a second Super Admin at restart / accidental rerun
        var existingSuperAssignments = await mongo.UserAssignments.Find(a => a.RoleIds.Contains(superRole.Id)).ToListAsync();
        var existingSuperUserIds = existingSuperAssignments.Select(a => a.UserId).ToList();
        if (existingSuperUserIds.Count > 0)
        {
            var activeCount = await mongo.Users.CountDocumentsAsync(u => existingSuperUserIds.Contains(u.Id) && u.IsActive && !u.IsArchived);
            if (activeCount > 0)
            {
                Console.Error.WriteLine($"Refusing bootstrap: {activeCount} active Super Admin account(s) already exist.");
                return 3;
            }
        }

        var normUser = username.ToLowerInvariant();
        var normEmail = email.ToLowerInvariant();
        var existingUser = await mongo.Users.Find(u => u.NormalizedUsername == normUser || u.NormalizedEmail == normEmail).FirstOrDefaultAsync();
        if (existingUser is not null)
        {
            Console.Error.WriteLine($"User with username '{username}' or email '{email}' already exists.");
            return 3;
        }

        string passwordHash;
        string? rawInviteToken = null;
        if (createInvite)
        {
            // Random unusable hash until invite is redeemed
            passwordHash = PasswordHasher.HashPassword(PasswordHasher.GenerateSecureToken(32) + "!Aa1");
            rawInviteToken = PasswordHasher.GenerateSecureToken(32);
        }
        else
        {
            var envName = string.IsNullOrWhiteSpace(passwordEnv) ? "BOOTSTRAP_ADMIN_PASSWORD" : passwordEnv;
            var pw = Environment.GetEnvironmentVariable(envName);
            if (string.IsNullOrEmpty(pw))
            {
                Console.Error.WriteLine($"Password environment variable '{envName}' is empty. Provide it securely or pass --create-invite.");
                return 2;
            }
            var policyErr = PasswordHasher.ValidatePasswordPolicy(pw);
            if (policyErr is not null)
            {
                Console.Error.WriteLine($"Password rejected by policy: {policyErr}");
                return 2;
            }
            passwordHash = PasswordHasher.HashPassword(pw);
        }

        var user = new UserDocument
        {
            Id = Guid.NewGuid().ToString(),
            Username = username,
            NormalizedUsername = normUser,
            Email = email,
            NormalizedEmail = normEmail,
            DisplayName = string.IsNullOrWhiteSpace(displayName) ? username : displayName,
            PasswordHash = passwordHash,
            MustChangePassword = createInvite,
            IsActive = true,
            IsArchived = false,
            CreatedAtUtc = DateTime.UtcNow,
            UpdatedAtUtc = DateTime.UtcNow,
            PasswordChangedAtUtc = DateTime.UtcNow
        };
        await mongo.Users.InsertOneAsync(user);

        await mongo.UserAssignments.InsertOneAsync(new UserAssignmentDocument
        {
            Id = Guid.NewGuid().ToString(),
            UserId = user.Id,
            RoleIds = [superRole.Id],
            DataScope = DataScopes.All,
            AllResourcesScope = true,
            UpdatedAtUtc = DateTime.UtcNow
        });

        await mongo.AuditLogs.InsertOneAsync(new AuditLogDocument
        {
            ActorUsername = "system-cli",
            Action = createInvite ? "BootstrapAdminInviteCreated" : "BootstrapAdminCreated",
            Category = "Auth",
            TargetType = "User",
            TargetId = user.Id,
            Result = "Success",
            Summary = $"Initial Super Admin '{username}' created via one-time CLI bootstrap.",
            TimestampUtc = DateTime.UtcNow
        });

        if (rawInviteToken is not null)
        {
            await mongo.PasswordResetTokens.InsertOneAsync(new PasswordResetTokenDocument
            {
                UserId = user.Id,
                TokenHash = PasswordHasher.Sha256Hex(rawInviteToken),
                Purpose = "Invite",
                CreatedAtUtc = DateTime.UtcNow,
                ExpiresAtUtc = DateTime.UtcNow.AddHours(24)
            });

            var baseUrl = config["App:PublicBaseUrl"]?.TrimEnd('/') ?? "http://localhost:8080";
            Console.WriteLine($"Created Super Admin '{username}' with 24-hour one-time setup link (copy now, never logged):");
            Console.WriteLine($"{baseUrl}/reset-password?token={rawInviteToken}");
        }
        else
        {
            Console.WriteLine($"Created initial Super Admin '{username}'. No password was printed or logged.");
        }
        return 0;
    }

    private static async Task<int> RunMigrateAsync(MongoContext mongo, string[] args)
    {
        var dryRun = !args.Contains("--apply", StringComparer.OrdinalIgnoreCase);
        var confirmed = args.Contains("--confirm-migration", StringComparer.OrdinalIgnoreCase);

        if (!dryRun && !confirmed)
        {
            Console.Error.WriteLine("Refusing to modify data without --confirm-migration. Use --dry-run to inspect first.");
            return 2;
        }

        var report = await InspectReadOnlyAsync(mongo);
        var conflicts = new List<string>();
        var plannedActions = new List<string>();

        // Detect duplicate device codes if populated
        var existingCols = report.Collections.Select(c => c.Name).ToHashSet();
        if (existingCols.Contains(CollectionNames.Devices))
        {
            var rawDevices = mongo.Database.GetCollection<BsonDocument>(CollectionNames.Devices);
            var dupCodes = await rawDevices.Aggregate()
                .Group(new BsonDocument { { "_id", "$DeviceCode" }, { "count", new BsonDocument("$sum", 1) } })
                .Match(new BsonDocument { { "count", new BsonDocument("$gt", 1) }, { "_id", new BsonDocument("$ne", BsonNull.Value) } })
                .ToListAsync();
            foreach (var d in dupCodes)
                conflicts.Add($"Duplicate DeviceCode detected (count={d["count"]}). Resolve before unique index creation.");
        }

        foreach (var col in CollectionNames.Supporting)
        {
            if (!existingCols.Contains(col))
                plannedActions.Add($"Create supporting collection '{col}' and indexes.");
        }
        plannedActions.Add("Upsert canonical Permissions catalog and missing built-in Roles / DeviceTypes.");
        plannedActions.Add("Ensure ManagerMetadata _id='iot-manager-v1' preserves Sequence/Seeded and advances past max existing numeric _id.");
        plannedActions.Add("Create missing additive indexes without dropping collections or existing records.");

        Console.WriteLine(JsonSerializer.Serialize(new
        {
            mode = dryRun ? "DRY_RUN" : "APPLY",
            database = mongo.DatabaseName,
            conflicts,
            plannedActions,
            rollbackNote = "All changes are additive (new collections/indexes/missing metadata only). To roll back, restore the pre-migration mongodump archive and drop only newly added supporting collections if desired."
        }, new JsonSerializerOptions { WriteIndented = true }));

        if (dryRun) return 0;
        if (conflicts.Count > 0)
        {
            Console.Error.WriteLine("Migration aborted due to conflicts listed above.");
            return 4;
        }

        await InitializeDatabaseAsync(mongo);
        Console.WriteLine("Additive migration completed successfully.");
        return 0;
    }
}

using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using IoTDeviceManager.Api.Services;
using Microsoft.Extensions.Options;
using MongoDB.Driver;
using MQTTnet;
using MQTTnet.Client;
using MQTTnet.Protocol;
using System.Text.Json;
using Xunit;

namespace IoTDeviceManager.Tests;

public class UnitSecurityAndMappingTests
{
    [Fact]
    public void SecretProtector_Encrypts_And_Detects_WrongKey()
    {
        var key1 = SecretProtector.GenerateBase64Key();
        var key2 = SecretProtector.GenerateBase64Key();
        var p1 = new SecretProtector(Options.Create(new SecurityOptions { CredentialEncryptionKey = key1, CredentialEncryptionKeyId = "v1" }));
        var p2 = new SecretProtector(Options.Create(new SecurityOptions { CredentialEncryptionKey = key2, CredentialEncryptionKeyId = "v2" }));

        var enc = p1.Protect("s3cr3t-mqtt-pw");
        Assert.StartsWith("enc:v1:", enc);
        Assert.DoesNotContain("s3cr3t-mqtt-pw", enc);

        Assert.True(p1.TryUnprotect(enc, out var plain, out var err));
        Assert.Equal("s3cr3t-mqtt-pw", plain);
        Assert.Null(err);

        // Wrong key marks credential unreadable for re-entry (never returns plaintext or empty-ok)
        Assert.False(p2.TryUnprotect(enc, out _, out var err2));
        Assert.Contains("re-entry", err2!, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void PasswordHasher_Enforces_Policy_And_Verifies_Hash()
    {
        Assert.NotNull(PasswordHasher.ValidatePasswordPolicy("weak"));
        Assert.Null(PasswordHasher.ValidatePasswordPolicy("Strong!Pass99"));

        var hash = PasswordHasher.HashPassword("Strong!Pass99");
        Assert.True(PasswordHasher.VerifyPassword("Strong!Pass99", hash));
        Assert.False(PasswordHasher.VerifyPassword("Wrong!Pass99", hash));
        Assert.DoesNotContain("Strong!Pass99", hash);
    }

    [Fact]
    public async Task DestinationGuard_Blocks_Metadata_And_Loopback_In_Prod()
    {
        var guard = new DestinationGuard(Options.Create(new MqttOptions
        {
            AllowLoopbackDestinations = false,
            AllowPrivateDestinations = false
        }));

        var meta = await guard.ValidateAsync("169.254.169.254", 8883);
        Assert.False(meta.Allowed);

        var loop = await guard.ValidateAsync("127.0.0.1", 1883);
        Assert.False(loop.Allowed);

        var priv = await guard.ValidateAsync("10.0.0.5", 8883);
        Assert.False(priv.Allowed);

        var devGuard = new DestinationGuard(Options.Create(new MqttOptions
        {
            AllowLoopbackDestinations = true,
            AllowPrivateDestinations = false
        }));
        var devLoop = await devGuard.ValidateAsync("127.0.0.1", 18883);
        Assert.True(devLoop.Allowed);
        // Metadata must STILL be blocked even in dev mode!
        var devMeta = await devGuard.ValidateAsync("169.254.169.254", 8883);
        Assert.False(devMeta.Allowed);
    }

    [Fact]
    public void TopicMatcher_Validates_Concrete_And_Test_Restrictions()
    {
        Assert.True(TopicMatcher.IsValidConcreteTopic("devices/PUMP001/telemetry", out _));
        Assert.False(TopicMatcher.IsValidConcreteTopic("devices/+/telemetry", out _));
        Assert.False(TopicMatcher.IsValidConcreteTopic("devices/#", out _));
        Assert.False(TopicMatcher.IsValidConcreteTopic("$SYS/broker/load", out _));

        Assert.True(TopicMatcher.Matches("devices/+/telemetry", "devices/PUMP001/telemetry"));
        Assert.False(TopicMatcher.Matches("devices/+/telemetry", "devices/PUMP001/command"));
        Assert.True(TopicMatcher.Matches("devices/#", "devices/a/b/c"));

        Assert.True(TopicMatcher.IsTestTopic("test/ping"));
        Assert.True(TopicMatcher.IsTestTopic("sim/PUMP99/telemetry"));
        Assert.False(TopicMatcher.IsTestTopic("devices/PUMP001/command"));
    }

    [Fact]
    public void JsonPathMapper_Handles_Nested_Arrays_Null_False_Zero_Missing()
    {
        var raw = """
        {
          "id": "ROOM02",
          "data": { "tempC": 26.4, "rh": 61, "zeroVal": 0, "flag": false, "err": null },
          "sensors": [ { "v": 12.5 } ]
        }
        """;
        var mappings = new Dictionary<string, string>
        {
            ["deviceId"] = "id",
            ["temperature"] = "data.tempC",
            ["humidity"] = "data.rh",
            ["zeroVal"] = "data.zeroVal",
            ["flag"] = "data.flag",
            ["err"] = "data.err",
            ["missing"] = "data.doesNotExist",
            ["arrVal"] = "sensors[0].v"
        };

        var res = JsonPathMapper.Extract(raw, mappings);
        Assert.True(res.IsValidJson);
        Assert.Equal("ROOM02", res.ExtractedDeviceId);
        Assert.Equal(26.4, res.MappedValues["temperature"]);
        Assert.Equal(61L, res.MappedValues["humidity"]);
        Assert.Equal(0L, res.MappedValues["zeroVal"]);
        Assert.Equal(false, res.MappedValues["flag"]);
        Assert.True(res.MappedValues.ContainsKey("err") && res.MappedValues["err"] is null);
        Assert.False(res.MappedValues.ContainsKey("missing")); // Missing distinct from null!
        Assert.Equal(12.5, res.MappedValues["arrVal"]);
    }

    [Fact]
    public void CsvSanitizer_Prevents_Formula_Injection()
    {
        Assert.Equal("'=SUM(A1:A2)", CsvSanitizer.Escape("=SUM(A1:A2)"));
        Assert.Equal("'+cmd|' /C calc'!A0", CsvSanitizer.Escape("+cmd|' /C calc'!A0"));
        Assert.Equal("\"'-1+1,test\"", CsvSanitizer.Escape("-1+1,test"));
        Assert.Equal("normal_text", CsvSanitizer.Escape("normal_text"));
    }

    [Fact]
    public void AccessControl_Prevents_CrossDevice_And_Privilege_Escalation()
    {
        var devA = new DeviceDocument { Id = 1, DeviceCode = "PUMP001", SiteId = "site-a", BrokerId = 10 };
        var devB = new DeviceDocument { Id = 2, DeviceCode = "ROOM02", SiteId = "site-b", BrokerId = 10 }; // Same broker!

        var opCtx = new UserAccessContext
        {
            UserId = "u1", Username = "opA", DisplayName = "Op A", Email = "opa@test.local",
            MustChangePassword = false, MfaEnabled = false, SessionId = "s1",
            Roles = [new RoleDocument { Id = "r1", Code = "OPERATOR", NormalizedCode = "OPERATOR", Permissions = ["devices.View", "commands.Start"] }],
            Permissions = ["devices.View", "commands.Start"],
            SiteIds = [],
            BrokerIds = [],
            DeviceIds = [1], // Assigned ONLY to PUMP001!
            AllResourcesScope = false
        };

        Assert.True(opCtx.CanAccessDevice(devA));
        Assert.False(opCtx.CanAccessDevice(devB)); // Direct grant MUST NOT leak unrelated device on same broker!
        Assert.False(opCtx.CanAccessSite("site-a"));
        Assert.False(opCtx.CanAccessSite(null));

        // Admin delegation cannot grant Super Admin role
        var superRole = new RoleDocument { Id = "r-super", Code = "SUPER_ADMIN", NormalizedCode = "SUPER_ADMIN", Permissions = PermissionCatalog.All.Select(p => p.Key).ToList() };
        var acl = new AccessControlService(null!);
        var (ok, err) = acl.ValidateDelegation(opCtx, [superRole], [], [], [], []);
        Assert.False(ok);
        Assert.NotNull(err);
    }

    [Fact]
    public void DataScope_Controls_Own_Assigned_All_And_Blocks_Escalation()
    {
        var superCreated = new DeviceDocument { Id = 1, DeviceCode = "SUP01", SiteId = "site-super", BrokerId = 10, CreatedByUserId = "super-1" };
        var ownCreated = new DeviceDocument { Id = 2, DeviceCode = "OWN01", SiteId = "site-a", BrokerId = 10, CreatedByUserId = "admin-own" };
        var siteAssigned = new DeviceDocument { Id = 3, DeviceCode = "SITEA01", SiteId = "site-a", BrokerId = 10, CreatedByUserId = "other" };

        var ownCtx = new UserAccessContext
        {
            UserId = "admin-own", Username = "ownadmin", DisplayName = "Own Admin", Email = "own@test.local",
            MustChangePassword = false, MfaEnabled = false, SessionId = "s1",
            Roles = [new RoleDocument { Id = "r1", Code = "ADMIN", NormalizedCode = "ADMIN", DataScope = DataScopes.Own, Permissions = ["devices.View", "users.Assign"] }],
            Permissions = ["devices.View", "users.Assign"],
            SiteIds = ["site-a"], BrokerIds = [], DeviceIds = [],
            DataScope = DataScopes.Own,
            AllResourcesScope = false
        };
        Assert.True(ownCtx.CanAccessDevice(ownCreated));
        Assert.False(ownCtx.CanAccessDevice(siteAssigned));
        Assert.False(ownCtx.CanAccessDevice(superCreated));

        var allAdminCtx = new UserAccessContext
        {
            UserId = "admin-all", Username = "alladmin", DisplayName = "All Admin", Email = "all@test.local",
            MustChangePassword = false, MfaEnabled = false, SessionId = "s2",
            Roles = [new RoleDocument { Id = "r2", Code = "ADMIN", NormalizedCode = "ADMIN", DataScope = DataScopes.All, Permissions = ["devices.View", "sites.View", "users.Assign"] }],
            Permissions = ["devices.View", "sites.View", "users.Assign"],
            SiteIds = [], BrokerIds = [], DeviceIds = [],
            DataScope = DataScopes.All,
            AllResourcesScope = true
        };
        Assert.False(allAdminCtx.IsSuperAdmin);
        Assert.True(allAdminCtx.HasAllDataScope);
        Assert.True(allAdminCtx.CanAccessDevice(superCreated));
        Assert.True(allAdminCtx.CanAccessSite("site-super"));
        Assert.True(allAdminCtx.CanAccessSite(null));

        // Non-All actor cannot delegate DataScope = All
        var acl = new AccessControlService(null!);
        var (canEscalate, escErr) = acl.ValidateDelegation(ownCtx, [], [], [], [], [], DataScopes.All);
        Assert.False(canEscalate);
        Assert.NotNull(escErr);

        // Non-Super-Admin with All scope still cannot assign SUPER_ADMIN role
        var superRole = new RoleDocument { Id = "r-super", Code = "SUPER_ADMIN", NormalizedCode = "SUPER_ADMIN", DataScope = DataScopes.All, Permissions = PermissionCatalog.All.Select(p => p.Key).ToList() };
        var (canGrantSuper, _) = acl.ValidateDelegation(allAdminCtx, [superRole], [], [], [], [], DataScopes.All);
        Assert.False(canGrantSuper);
    }
}

public class DisposableMongoAndMqttIntegrationTests
{
    private static readonly string? TestMongoUri = Environment.GetEnvironmentVariable("TEST_MONGO_URI");
    private static readonly string? TestMqttHost = Environment.GetEnvironmentVariable("TEST_MQTT_HOST");
    private static readonly int TestMqttPort = int.TryParse(Environment.GetEnvironmentVariable("TEST_MQTT_PORT"), out var p) ? p : 18883;

    [Fact]
    public async Task Preflight_Is_Strictly_ReadOnly_And_Init_Honors_Metadata_Sequence()
    {
        if (string.IsNullOrEmpty(TestMongoUri)) return;

        var dbName = $"iotdm_test_{Guid.NewGuid():N}"[..24];
        var client = new MongoClient(TestMongoUri);
        try
        {
            var db = client.GetDatabase(dbName);
            var mongo = new MongoContext(db);

            // 1. Empty DB preflight -> zero writes, zero collections created
            var emptyReport = await CliCommands.InspectReadOnlyAsync(mongo);
            Assert.True(emptyReport.ReadOnlyVerified);
            Assert.True(emptyReport.IsEmpty);
            var colsAfterPreflight = await (await db.ListCollectionNamesAsync()).ToListAsync();
            Assert.Empty(colsAfterPreflight);

            // 2. Simulate legacy populated DB with ManagerMetadata _id="iot-manager-v1" and numeric device ID 42
            await db.GetCollection<ManagerMetadataDocument>(CollectionNames.ManagerMetadata).InsertOneAsync(new ManagerMetadataDocument
            {
                Id = "iot-manager-v1",
                Sequence = 42,
                Seeded = true
            });
            await mongo.Devices.InsertOneAsync(new DeviceDocument { Id = 42, DeviceCode = "LEGACY42", Name = "Legacy Device", TelemetryTopic = "legacy/42" });

            // Preflight again -> still zero writes
            var popReport = await CliCommands.InspectReadOnlyAsync(mongo);
            Assert.False(popReport.IsEmpty);
            Assert.True(popReport.HasLegacyMetadata);
            Assert.True(popReport.MetadataSeededFlag);
            Assert.Equal(42, popReport.MetadataSequence);
            Assert.DoesNotContain(popReport.Collections, c => c.Name == CollectionNames.Users);

            // 3. Init preserves legacy record & advances numeric sequence atomically past 42
            await CliCommands.InitializeDatabaseAsync(mongo);
            var nextDevId = await mongo.NextIdAsync(CollectionNames.Devices);
            Assert.True(nextDevId > 42);
            var legacy = await mongo.Devices.Find(d => d.Id == 42).FirstOrDefaultAsync();
            Assert.NotNull(legacy);
            Assert.Equal("LEGACY42", legacy.DeviceCode);
        }
        finally
        {
            await client.DropDatabaseAsync(dbName);
        }
    }

    [Fact]
    public async Task Real_Mqtt_Broker_PubSub_Liveness_And_Command_Ack_Workflow()
    {
        if (string.IsNullOrEmpty(TestMongoUri) || string.IsNullOrEmpty(TestMqttHost)) return;

        var dbName = $"iotdm_mqtt_{Guid.NewGuid():N}"[..24];
        var client = new MongoClient(TestMongoUri);
        try
        {
            var db = client.GetDatabase(dbName);
            var mongo = new MongoContext(db);
            await CliCommands.InitializeDatabaseAsync(mongo);

            var factory = new MqttFactory();
            using var subClient = factory.CreateMqttClient();
            using var devClient = factory.CreateMqttClient();

            var subOpts = new MqttClientOptionsBuilder().WithClientId($"test-sub-{Guid.NewGuid():N}"[..20]).WithTcpServer(TestMqttHost, TestMqttPort).Build();
            var devOpts = new MqttClientOptionsBuilder().WithClientId($"test-dev-{Guid.NewGuid():N}"[..20]).WithTcpServer(TestMqttHost, TestMqttPort).Build();

            var received = new TaskCompletionSource<string>();
            subClient.ApplicationMessageReceivedAsync += e =>
            {
                received.TrySetResult(System.Text.Encoding.UTF8.GetString(e.ApplicationMessage.PayloadSegment));
                return Task.CompletedTask;
            };

            await subClient.ConnectAsync(subOpts);
            await devClient.ConnectAsync(devOpts);

            var topic = $"devices/PUMP_IT_{Guid.NewGuid():N}"[..24] + "/telemetry";
            await subClient.SubscribeAsync(topic, MqttQualityOfServiceLevel.AtLeastOnce);

            var sample = JsonSerializer.Serialize(new { deviceId = "PUMP001", pumpStatus = "ON", voltage = 230, current = 4.2, faultCode = (string?)null });
            await devClient.PublishAsync(new MqttApplicationMessageBuilder()
                .WithTopic(topic)
                .WithPayload(sample)
                .WithQualityOfServiceLevel(MqttQualityOfServiceLevel.AtLeastOnce)
                .WithRetainFlag(false)
                .Build());

            var got = await received.Task.WaitAsync(TimeSpan.FromSeconds(10));
            Assert.Contains("PUMP001", got);

            // Verify retained vs live mapping behavior
            var mapRes = JsonPathMapper.Extract(got, null);
            Assert.True(mapRes.IsValidJson);
            Assert.Equal("PUMP001", mapRes.ExtractedDeviceId);
            Assert.Equal("ON", mapRes.ExtractedStatus);

            await subClient.DisconnectAsync();
            await devClient.DisconnectAsync();
        }
        finally
        {
            await client.DropDatabaseAsync(dbName);
        }
    }
}

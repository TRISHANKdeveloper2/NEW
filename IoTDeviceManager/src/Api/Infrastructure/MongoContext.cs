using IoTDeviceManager.Api.Models;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Infrastructure;

public sealed class MongoContext
{
    private readonly IMongoClient _client;
    private readonly IMongoDatabase _database;
    public string DatabaseName { get; }

    public MongoContext(IConfiguration configuration, IOptions<MongoOptions> mongoOptions)
    {
        var connectionString = configuration.GetConnectionString("Mongo")
            ?? configuration["ConnectionStrings__Mongo"]
            ?? Environment.GetEnvironmentVariable("ConnectionStrings__Mongo");

        if (string.IsNullOrWhiteSpace(connectionString))
            throw new InvalidOperationException("MongoDB connection string is missing. Set ConnectionStrings__Mongo.");

        var dbName = string.IsNullOrWhiteSpace(mongoOptions.Value.Database)
            ? "IoTDeviceManager"
            : mongoOptions.Value.Database.Trim();

        DatabaseName = dbName;
        var settings = MongoClientSettings.FromConnectionString(connectionString);
        settings.ServerSelectionTimeout = TimeSpan.FromSeconds(10);
        settings.ConnectTimeout = TimeSpan.FromSeconds(10);
        settings.ApplicationName = "IoTDeviceManager";
        _client = new MongoClient(settings);
        _database = _client.GetDatabase(dbName);
    }

    public MongoContext(IMongoDatabase database)
    {
        _client = database.Client;
        _database = database;
        DatabaseName = database.DatabaseNamespace.DatabaseName;
    }

    public IMongoClient Client => _client;
    public IMongoDatabase Database => _database;

    public IMongoCollection<ManagerMetadataDocument> ManagerMetadata =>
        _database.GetCollection<ManagerMetadataDocument>(CollectionNames.ManagerMetadata);
    public IMongoCollection<MqttBrokerDocument> Brokers =>
        _database.GetCollection<MqttBrokerDocument>(CollectionNames.MqttBrokers);
    public IMongoCollection<DeviceDocument> Devices =>
        _database.GetCollection<DeviceDocument>(CollectionNames.Devices);
    public IMongoCollection<MqttMessageDocument> Messages =>
        _database.GetCollection<MqttMessageDocument>(CollectionNames.MqttMessages);
    public IMongoCollection<DeviceTelemetryDocument> Telemetry =>
        _database.GetCollection<DeviceTelemetryDocument>(CollectionNames.DeviceTelemetry);
    public IMongoCollection<DeviceCommandDocument> Commands =>
        _database.GetCollection<DeviceCommandDocument>(CollectionNames.DeviceCommands);
    public IMongoCollection<DeviceStatusHistoryDocument> StatusHistory =>
        _database.GetCollection<DeviceStatusHistoryDocument>(CollectionNames.DeviceStatusHistory);
    public IMongoCollection<ApplicationLogDocument> ApplicationLogs =>
        _database.GetCollection<ApplicationLogDocument>(CollectionNames.ApplicationLogs);

    public IMongoCollection<UserDocument> Users =>
        _database.GetCollection<UserDocument>(CollectionNames.Users);
    public IMongoCollection<RoleDocument> Roles =>
        _database.GetCollection<RoleDocument>(CollectionNames.Roles);
    public IMongoCollection<PermissionDocument> Permissions =>
        _database.GetCollection<PermissionDocument>(CollectionNames.Permissions);
    public IMongoCollection<UserAssignmentDocument> UserAssignments =>
        _database.GetCollection<UserAssignmentDocument>(CollectionNames.UserAssignments);
    public IMongoCollection<SessionDocument> Sessions =>
        _database.GetCollection<SessionDocument>(CollectionNames.Sessions);
    public IMongoCollection<PasswordResetTokenDocument> PasswordResetTokens =>
        _database.GetCollection<PasswordResetTokenDocument>(CollectionNames.PasswordResetTokens);
    public IMongoCollection<AuditLogDocument> AuditLogs =>
        _database.GetCollection<AuditLogDocument>(CollectionNames.AuditLogs);
    public IMongoCollection<SiteDocument> Sites =>
        _database.GetCollection<SiteDocument>(CollectionNames.Sites);
    public IMongoCollection<DeviceTypeDocument> DeviceTypes =>
        _database.GetCollection<DeviceTypeDocument>(CollectionNames.DeviceTypes);
    public IMongoCollection<AlertRuleDocument> AlertRules =>
        _database.GetCollection<AlertRuleDocument>(CollectionNames.AlertRules);
    public IMongoCollection<AlertDocument> Alerts =>
        _database.GetCollection<AlertDocument>(CollectionNames.Alerts);
    public IMongoCollection<IngestionLeaseDocument> IngestionLeases =>
        _database.GetCollection<IngestionLeaseDocument>(CollectionNames.IngestionLeases);
    public IMongoCollection<SimulationDeviceDocument> SimulationDevices =>
        _database.GetCollection<SimulationDeviceDocument>(CollectionNames.SimulationDevices);
    public IMongoCollection<SystemSettingsDocument> SystemSettings =>
        _database.GetCollection<SystemSettingsDocument>(CollectionNames.SystemSettings);

    /// <summary>
    /// Atomically reserves the next numeric BSON _id for an operational collection
    /// using ManagerMetadata (_id: "iot-manager-v1") without resetting counters or using max+1.
    /// </summary>
    public async Task<long> NextIdAsync(string collectionName, CancellationToken ct = default)
    {
        var filter = Builders<BsonDocument>.Filter.Eq("_id", "iot-manager-v1");
        var update = Builders<BsonDocument>.Update
            .Inc($"CollectionSequences.{collectionName}", 1L)
            .Inc("Sequence", 1L)
            .Set("UpdatedAtUtc", DateTime.UtcNow)
            .SetOnInsert("Seeded", false)
            .SetOnInsert("SchemaVersion", 2);

        var rawCol = _database.GetCollection<BsonDocument>(CollectionNames.ManagerMetadata);
        var result = await rawCol.FindOneAndUpdateAsync(
            filter,
            update,
            new FindOneAndUpdateOptions<BsonDocument>
            {
                IsUpsert = true,
                ReturnDocument = ReturnDocument.After
            },
            ct);

        if (result.TryGetValue("CollectionSequences", out var seqs) && seqs.IsBsonDocument &&
            seqs.AsBsonDocument.TryGetValue(collectionName, out var colVal))
        {
            return colVal.ToInt64();
        }
        return result.GetValue("Sequence", 1).ToInt64();
    }

    /// <summary>
    /// Acquires or renews a fenced broker ingestion lease for rolling deployments.
    /// Returns (acquired, fenceToken).
    /// </summary>
    public async Task<(bool Acquired, long FenceToken)> TryAcquireLeaseAsync(
        long brokerId, string instanceId, TimeSpan leaseDuration, CancellationToken ct = default)
    {
        var now = DateTime.UtcNow;
        var expires = now.Add(leaseDuration);
        var key = $"broker:{brokerId}";

        var filter = Builders<IngestionLeaseDocument>.Filter.And(
            Builders<IngestionLeaseDocument>.Filter.Eq(x => x.BrokerKey, key),
            Builders<IngestionLeaseDocument>.Filter.Or(
                Builders<IngestionLeaseDocument>.Filter.Eq(x => x.OwnerInstanceId, instanceId),
                Builders<IngestionLeaseDocument>.Filter.Lte(x => x.ExpiresAtUtc, now)));

        var update = Builders<IngestionLeaseDocument>.Update
            .Set(x => x.OwnerInstanceId, instanceId)
            .Set(x => x.ExpiresAtUtc, expires)
            .SetOnInsert(x => x.AcquiredAtUtc, now)
            .Inc(x => x.FenceToken, 1L);

        try
        {
            var doc = await IngestionLeases.FindOneAndUpdateAsync(
                filter,
                update,
                new FindOneAndUpdateOptions<IngestionLeaseDocument>
                {
                    IsUpsert = true,
                    ReturnDocument = ReturnDocument.After
                },
                ct);
            return (doc.OwnerInstanceId == instanceId, doc.FenceToken);
        }
        catch (MongoCommandException ex) when (ex.Code == 11000)
        {
            // Another instance holds a live lease
            return (false, 0);
        }
    }

    public async Task ReleaseLeaseAsync(long brokerId, string instanceId, CancellationToken ct = default)
    {
        var filter = Builders<IngestionLeaseDocument>.Filter.And(
            Builders<IngestionLeaseDocument>.Filter.Eq(x => x.BrokerKey, $"broker:{brokerId}"),
            Builders<IngestionLeaseDocument>.Filter.Eq(x => x.OwnerInstanceId, instanceId));
        await IngestionLeases.DeleteOneAsync(filter, ct);
    }

    public async Task<bool> PingAsync(CancellationToken ct = default)
    {
        try
        {
            await _database.RunCommandAsync<BsonDocument>(new BsonDocument("ping", 1), cancellationToken: ct);
            return true;
        }
        catch
        {
            return false;
        }
    }
}

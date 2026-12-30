using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using IoTDeviceManager.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using MongoDB.Bson;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Endpoints;

public static class BrokerAndDeviceEndpoints
{
    public sealed record SaveBrokerRequest(
        string Name, string? SiteId, string Host, int Port, string ClientId,
        string ProtocolVersion, string Transport, string? WebSocketPath,
        bool UseTls, bool AllowUntrustedCerts, bool ValidateHostname,
        string? CaCertificatePem, string? Username, string? Password,
        int KeepAliveSeconds = 60, int ConnectTimeoutSeconds = 15,
        bool CleanStart = true, int SessionExpirySeconds = 0,
        int ReconnectBaseSeconds = 2, int ReconnectMaxSeconds = 60,
        bool IsActive = true, bool VerifiedPrivateTlsAcl = false,
        bool IsSimulationOnly = false, int? Version = null);

    public sealed record RotateCredentialsRequest(string? Username, string? Password, string? CaCertificatePem);

    public sealed record SaveDeviceRequest(
        string DeviceCode, string Name, string? SiteId, string? DeviceTypeId, string DeviceTypeName,
        long BrokerId, string? Location, string? Description,
        string? SerialNumber, string? Model, string? FirmwareVersion,
        string TelemetryTopic, string? CommandTopic, string? StatusTopic, string? AckTopic,
        int Qos = 1, bool AllowCommands = false, bool EquipmentReady = false,
        List<string>? PermittedCommands = null,
        int ExpectedIntervalSeconds = 30, int HeartbeatTimeoutSeconds = 120,
        Dictionary<string, string>? Mappings = null,
        Dictionary<string, string>? Units = null,
        Dictionary<string, ThresholdRange>? Thresholds = null,
        bool IsActive = true, bool IsSimulated = false,
        List<string>? AssignUserIds = null, int? Version = null);

    public sealed record PreviewMappingRequest(string RawJson, Dictionary<string, string>? Mappings);

    public static void MapBrokerAndDeviceEndpoints(this IEndpointRouteBuilder app)
    {
        MapBrokers(app);
        MapDevices(app);
    }

    private static object ToBrokerDto(MqttBrokerDocument b, int deviceCount) => new
    {
        b.Id, b.Name, b.SiteId, b.Host, b.Port, b.ClientId,
        b.ProtocolVersion, b.Transport, b.WebSocketPath,
        b.UseTls, b.AllowUntrustedCerts, b.ValidateHostname,
        hasCaCertificate = !string.IsNullOrEmpty(b.CaCertificatePemEncrypted),
        b.Username,
        hasPassword = !string.IsNullOrEmpty(b.PasswordEncrypted),
        b.CredentialRequiresReentry,
        b.CredentialError,
        b.KeepAliveSeconds, b.ConnectTimeoutSeconds,
        b.CleanStart, b.SessionExpirySeconds,
        b.ReconnectBaseSeconds, b.ReconnectMaxSeconds,
        b.IsActive, b.IsSimulationOnly, b.VerifiedPrivateTlsAcl,
        b.ConnectionState,
        b.LastConnectedUtc, b.LastDisconnectedUtc, b.LastDisconnectReason,
        b.LastActivityUtc, b.NextRetryUtc,
        b.ActiveSubscriptions,
        b.OwnerInstanceId,
        deviceCount,
        b.Version, b.CreatedAtUtc, b.UpdatedAtUtc
    };

    private static void MapBrokers(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/brokers").WithTags("Brokers").RequireAuthorization();

        group.MapGet("/", async (HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.View"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.View");

            var allBrokers = await mongo.Brokers.Find(b => !b.IsArchived).SortBy(b => b.Id).ToListAsync(http.RequestAborted);
            var accessibleDevices = await mongo.Devices.Find(Builders<DeviceDocument>.Filter.Eq(d => d.IsArchived, false) & access.DeviceScopeFilter())
                .ToListAsync(http.RequestAborted);
            var deviceBrokerIds = accessibleDevices.Select(d => d.BrokerId).ToHashSet();

            var visible = allBrokers.Where(b => access.CanSeeBroker(b, deviceBrokerIds)).ToList();
            return Results.Ok(visible.Select(b => ToBrokerDto(b, accessibleDevices.Count(d => d.BrokerId == b.Id))));
        });

        group.MapGet("/{id:long}", async (long id, HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.View");

            var b = await mongo.Brokers.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (b is null) return HttpContextAccessExtensions.NotFoundProblem("Broker not found.");

            var accessibleDevices = await mongo.Devices.Find(Builders<DeviceDocument>.Filter.Eq(d => d.BrokerId, id) & Builders<DeviceDocument>.Filter.Eq(d => d.IsArchived, false) & access.DeviceScopeFilter()).ToListAsync();
            if (!access.CanSeeBroker(b, accessibleDevices.Select(d => d.BrokerId)))
                return HttpContextAccessExtensions.ForbiddenProblem("Access to this broker is denied.");

            return Results.Ok(ToBrokerDto(b, accessibleDevices.Count));
        });

        group.MapPost("/", async (
            SaveBrokerRequest req, HttpContext http, MongoContext mongo,
            SecretProtector protector, DestinationGuard destGuard, AuditService audit,
            IOptions<AppModeOptions> modeOpts) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.Create")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.Create");
            if (modeOpts.Value.ReadOnly) return Results.Problem(title: "Read-Only Mode", detail: "Application is in read-only mode (App__ReadOnly=true).", statusCode: 403);
            if (!access.HasAllDataScope && !access.CanAccessSite(req.SiteId))
                return HttpContextAccessExtensions.ForbiddenProblem("Cannot create broker for a site outside your scope.");

            var dest = await destGuard.ValidateAsync(req.Host, req.Port, http.RequestAborted);
            if (!dest.Allowed) return Results.Problem(title: "Blocked Destination", detail: dest.Error, statusCode: 400);

            if (!string.IsNullOrEmpty(req.Password) && !protector.IsConfigured)
                return Results.Problem(title: "Encryption Key Missing", detail: "Configure Security__CredentialEncryptionKey before storing MQTT passwords.", statusCode: 400);

            var id = await mongo.NextIdAsync(CollectionNames.MqttBrokers, http.RequestAborted);
            var broker = new MqttBrokerDocument
            {
                Id = id,
                Name = req.Name.Trim(),
                SiteId = string.IsNullOrWhiteSpace(req.SiteId) ? null : req.SiteId,
                Host = req.Host.Trim(),
                Port = req.Port,
                ClientId = string.IsNullOrWhiteSpace(req.ClientId) ? $"iotdm-srv-{id}-{Guid.NewGuid():N}"[..24] : req.ClientId.Trim(),
                ProtocolVersion = req.ProtocolVersion == "V500" ? "V500" : "V311",
                Transport = req.Transport == "WebSocket" ? "WebSocket" : "Tcp",
                WebSocketPath = req.WebSocketPath?.Trim(),
                UseTls = req.UseTls,
                AllowUntrustedCerts = req.AllowUntrustedCerts,
                ValidateHostname = req.ValidateHostname,
                CaCertificatePemEncrypted = !string.IsNullOrWhiteSpace(req.CaCertificatePem) ? protector.Protect(req.CaCertificatePem) : null,
                Username = req.Username?.Trim(),
                PasswordEncrypted = !string.IsNullOrEmpty(req.Password) ? protector.Protect(req.Password) : null,
                KeepAliveSeconds = Math.Clamp(req.KeepAliveSeconds, 10, 600),
                ConnectTimeoutSeconds = Math.Clamp(req.ConnectTimeoutSeconds, 5, 60),
                CleanStart = req.CleanStart,
                SessionExpirySeconds = Math.Max(0, req.SessionExpirySeconds),
                ReconnectBaseSeconds = Math.Clamp(req.ReconnectBaseSeconds, 1, 60),
                ReconnectMaxSeconds = Math.Clamp(req.ReconnectMaxSeconds, 2, 300),
                IsActive = req.IsActive,
                IsSimulationOnly = req.IsSimulationOnly,
                VerifiedPrivateTlsAcl = req.VerifiedPrivateTlsAcl,
                ConnectionState = "Disconnected",
                CreatedByUserId = access.UserId,
                CreatedAtUtc = DateTime.UtcNow,
                UpdatedAtUtc = DateTime.UtcNow
            };
            await mongo.Brokers.InsertOneAsync(broker, cancellationToken: http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "BrokerCreated", "Brokers", "Success", "Broker", id.ToString(), broker.SiteId,
                changes: new { broker.Name, broker.Host, broker.Port, broker.UseTls, broker.Transport });
            return Results.Created($"/api/v1/brokers/{id}", ToBrokerDto(broker, 0));
        });

        group.MapPut("/{id:long}", async (
            long id, SaveBrokerRequest req, HttpContext http, MongoContext mongo,
            SecretProtector protector, DestinationGuard destGuard, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.Edit");

            var existing = await mongo.Brokers.Find(b => b.Id == id && !b.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (existing is null) return HttpContextAccessExtensions.NotFoundProblem("Broker not found.");
            if (!access.CanManageBroker(existing)) return HttpContextAccessExtensions.ForbiddenProblem("Access to this broker is denied.");

            var dest = await destGuard.ValidateAsync(req.Host, req.Port, http.RequestAborted);
            if (!dest.Allowed) return Results.Problem(title: "Blocked Destination", detail: dest.Error, statusCode: 400);

            var destChanged = !string.Equals(existing.Host, req.Host.Trim(), StringComparison.OrdinalIgnoreCase) || existing.Port != req.Port;
            if (destChanged && !string.IsNullOrEmpty(existing.PasswordEncrypted) && string.IsNullOrEmpty(req.Password))
            {
                return Results.Problem(title: "Credential Re-entry Required",
                    detail: "Changing the broker destination host or port requires re-entering the broker password to prevent accidental credential leakage.",
                    statusCode: 400);
            }

            var newPwEnc = existing.PasswordEncrypted;
            var newReentry = existing.CredentialRequiresReentry;
            string? newCredErr = existing.CredentialError;
            if (!string.IsNullOrEmpty(req.Password))
            {
                if (!access.HasPermission("brokers.ManageCredentials"))
                    return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.ManageCredentials");
                newPwEnc = protector.Protect(req.Password);
                newReentry = false;
                newCredErr = null;
            }

            var newCaEnc = existing.CaCertificatePemEncrypted;
            if (!string.IsNullOrWhiteSpace(req.CaCertificatePem))
                newCaEnc = protector.Protect(req.CaCertificatePem);

            await mongo.Brokers.UpdateOneAsync(b => b.Id == id,
                Builders<MqttBrokerDocument>.Update
                    .Set(b => b.Name, req.Name.Trim())
                    .Set(b => b.SiteId, string.IsNullOrWhiteSpace(req.SiteId) ? null : req.SiteId)
                    .Set(b => b.Host, req.Host.Trim())
                    .Set(b => b.Port, req.Port)
                    .Set(b => b.ClientId, req.ClientId.Trim())
                    .Set(b => b.ProtocolVersion, req.ProtocolVersion == "V500" ? "V500" : "V311")
                    .Set(b => b.Transport, req.Transport == "WebSocket" ? "WebSocket" : "Tcp")
                    .Set(b => b.WebSocketPath, req.WebSocketPath?.Trim())
                    .Set(b => b.UseTls, req.UseTls)
                    .Set(b => b.AllowUntrustedCerts, req.AllowUntrustedCerts)
                    .Set(b => b.ValidateHostname, req.ValidateHostname)
                    .Set(b => b.CaCertificatePemEncrypted, newCaEnc)
                    .Set(b => b.Username, req.Username?.Trim())
                    .Set(b => b.PasswordEncrypted, newPwEnc)
                    .Set(b => b.CredentialRequiresReentry, newReentry)
                    .Set(b => b.CredentialError, newCredErr)
                    .Set(b => b.KeepAliveSeconds, Math.Clamp(req.KeepAliveSeconds, 10, 600))
                    .Set(b => b.ConnectTimeoutSeconds, Math.Clamp(req.ConnectTimeoutSeconds, 5, 60))
                    .Set(b => b.CleanStart, req.CleanStart)
                    .Set(b => b.SessionExpirySeconds, Math.Max(0, req.SessionExpirySeconds))
                    .Set(b => b.ReconnectBaseSeconds, Math.Clamp(req.ReconnectBaseSeconds, 1, 60))
                    .Set(b => b.ReconnectMaxSeconds, Math.Clamp(req.ReconnectMaxSeconds, 2, 300))
                    .Set(b => b.IsActive, req.IsActive)
                    .Set(b => b.IsSimulationOnly, req.IsSimulationOnly)
                    .Set(b => b.VerifiedPrivateTlsAcl, req.VerifiedPrivateTlsAcl)
                    .Set(b => b.UpdatedAtUtc, DateTime.UtcNow)
                    .Inc(b => b.Version, 1));

            if (worker.IsIngestionActive)
            {
                await worker.DisconnectBrokerAsync(id, "Broker configuration updated");
                if (req.IsActive) await worker.ConnectBrokerNowAsync(id);
            }

            await audit.LogAsync(access.UserId, access.Username, "BrokerUpdated", "Brokers", "Success", "Broker", id.ToString(), req.SiteId,
                changes: new { req.Name, req.Host, req.Port, req.UseTls, destChanged });
            return Results.Ok(new { message = "Broker updated." });
        });

        // Test connection with a temporary client ID (never disconnects live client)
        group.MapPost("/{id:long}/test", async (long id, HttpContext http, MongoContext mongo, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.Connect")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.Connect");

            var b = await mongo.Brokers.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (b is null) return HttpContextAccessExtensions.NotFoundProblem("Broker not found.");
            if (!access.CanManageBroker(b)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            var result = await worker.TestConnectionAsync(b, ct: http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "BrokerTested", "Brokers", result.Success ? "Success" : "Failed", "Broker", id.ToString(), b.SiteId, summary: $"{result.ErrorCategory}: {result.Message}");
            return Results.Ok(result);
        });

        // Test unsaved broker configuration before creating
        group.MapPost("/test-draft", async (SaveBrokerRequest req, HttpContext http, MqttWorkerService worker, SecretProtector protector) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.Connect") && !access.HasPermission("brokers.Create"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.Connect");

            var temp = new MqttBrokerDocument
            {
                Host = req.Host.Trim(),
                Port = req.Port,
                ProtocolVersion = req.ProtocolVersion == "V500" ? "V500" : "V311",
                Transport = req.Transport == "WebSocket" ? "WebSocket" : "Tcp",
                WebSocketPath = req.WebSocketPath?.Trim(),
                UseTls = req.UseTls,
                AllowUntrustedCerts = req.AllowUntrustedCerts,
                ValidateHostname = req.ValidateHostname,
                CaCertificatePemEncrypted = !string.IsNullOrWhiteSpace(req.CaCertificatePem) && protector.IsConfigured ? protector.Protect(req.CaCertificatePem) : null,
                Username = req.Username?.Trim(),
                ConnectTimeoutSeconds = Math.Clamp(req.ConnectTimeoutSeconds, 3, 25)
            };
            var result = await worker.TestConnectionAsync(temp, overridePassword: req.Password, ct: http.RequestAborted);
            return Results.Ok(result);
        });

        group.MapPost("/{id:long}/connect", async (long id, HttpContext http, MongoContext mongo, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.Connect")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.Connect");
            var b = await mongo.Brokers.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (b is null) return HttpContextAccessExtensions.NotFoundProblem("Broker not found.");
            if (!access.CanManageBroker(b)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");
            if (!worker.IsIngestionActive)
                return Results.Problem(title: "Ingestion Disabled", detail: "Set Mqtt__IngestionEnabled=true and App__ReadOnly=false to activate live broker connections.", statusCode: 400);

            await mongo.Brokers.UpdateOneAsync(x => x.Id == id, Builders<MqttBrokerDocument>.Update.Set(x => x.IsActive, true));
            await worker.ConnectBrokerNowAsync(id, http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "BrokerConnectRequested", "Brokers", "Success", "Broker", id.ToString(), b.SiteId);
            return Results.Ok(new { message = "Connection initiated." });
        });

        group.MapPost("/{id:long}/disconnect", async (long id, HttpContext http, MongoContext mongo, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.Connect")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.Connect");
            var b = await mongo.Brokers.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (b is null) return HttpContextAccessExtensions.NotFoundProblem("Broker not found.");
            if (!access.CanManageBroker(b)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            await worker.DisconnectBrokerAsync(id, $"Disconnected by {access.Username}", http.RequestAborted);
            await mongo.Brokers.UpdateOneAsync(x => x.Id == id, Builders<MqttBrokerDocument>.Update.Set(x => x.IsActive, false));
            await audit.LogAsync(access.UserId, access.Username, "BrokerDisconnected", "Brokers", "Success", "Broker", id.ToString(), b.SiteId);
            return Results.Ok(new { message = "Broker disconnected." });
        });

        group.MapPost("/{id:long}/rotate-credentials", async (
            long id, RotateCredentialsRequest req, HttpContext http, MongoContext mongo, SecretProtector protector, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.ManageCredentials")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.ManageCredentials");
            var b = await mongo.Brokers.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (b is null) return HttpContextAccessExtensions.NotFoundProblem("Broker not found.");
            if (!access.CanManageBroker(b)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            var upd = Builders<MqttBrokerDocument>.Update
                .Set(x => x.Username, req.Username?.Trim())
                .Set(x => x.CredentialRequiresReentry, false)
                .Set(x => x.CredentialError, null)
                .Set(x => x.UpdatedAtUtc, DateTime.UtcNow);
            if (!string.IsNullOrEmpty(req.Password))
                upd = upd.Set(x => x.PasswordEncrypted, protector.Protect(req.Password));
            if (!string.IsNullOrWhiteSpace(req.CaCertificatePem))
                upd = upd.Set(x => x.CaCertificatePemEncrypted, protector.Protect(req.CaCertificatePem));

            await mongo.Brokers.UpdateOneAsync(x => x.Id == id, upd);
            if (worker.IsIngestionActive && b.IsActive)
                await worker.ConnectBrokerNowAsync(id);
            await audit.LogAsync(access.UserId, access.Username, "BrokerCredentialsRotated", "Brokers", "Success", "Broker", id.ToString(), b.SiteId);
            return Results.Ok(new { message = "Broker credentials rotated." });
        });

        group.MapDelete("/{id:long}", async (long id, HttpContext http, MongoContext mongo, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("brokers.Archive")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: brokers.Archive");
            var b = await mongo.Brokers.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (b is null) return HttpContextAccessExtensions.NotFoundProblem("Broker not found.");
            if (!access.CanManageBroker(b)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            await worker.DisconnectBrokerAsync(id, "Broker archived");
            await mongo.Brokers.UpdateOneAsync(x => x.Id == id, Builders<MqttBrokerDocument>.Update.Set(x => x.IsArchived, true).Set(x => x.IsActive, false));
            await audit.LogAsync(access.UserId, access.Username, "BrokerArchived", "Brokers", "Success", "Broker", id.ToString(), b.SiteId);
            return Results.Ok(new { message = "Broker archived." });
        });
    }

    private static object ToDeviceDto(DeviceDocument d, string? siteName, string? brokerName, bool brokerTls) => new
    {
        d.Id, d.DeviceCode, d.Name, d.SiteId, siteName, d.DeviceTypeId, d.DeviceTypeName,
        d.BrokerId, brokerName, brokerTls, d.IsSimulated,
        d.Location, d.Description, d.SerialNumber, d.Model, d.FirmwareVersion,
        d.TelemetryTopic, d.CommandTopic, d.StatusTopic, d.AckTopic,
        d.Qos, d.AllowCommands, d.EquipmentReady, d.PermittedCommands,
        d.ExpectedIntervalSeconds, d.HeartbeatTimeoutSeconds,
        d.Mappings, d.Units, d.Thresholds,
        d.IsActive, d.AvailabilityState, d.OperationalState,
        d.HasFault, d.FaultCode, d.HasReceivedLiveMessage, d.LastMessageWasRetained,
        d.LastSeenUtc, d.LastValidTelemetryUtc, d.LastHeartbeatUtc, d.LastMqttActivityUtc,
        d.LastMatchedTopic, d.LastParseError, d.LastIdentifierMismatch, d.LastRawPayload,
        lastMappedValues = d.LastMappedValues?.ToDictionary(),
        d.Version, d.CreatedAtUtc, d.UpdatedAtUtc
    };

    private static void MapDevices(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/devices").WithTags("Devices").RequireAuthorization();

        group.MapGet("/", async (HttpContext http, MongoContext mongo, string? siteId, long? brokerId, string? search, string? state) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("devices.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: devices.View");

            var filter = Builders<DeviceDocument>.Filter.Eq(d => d.IsArchived, false) & access.DeviceScopeFilter();
            if (!string.IsNullOrWhiteSpace(siteId)) filter &= Builders<DeviceDocument>.Filter.Eq(d => d.SiteId, siteId);
            if (brokerId.HasValue) filter &= Builders<DeviceDocument>.Filter.Eq(d => d.BrokerId, brokerId.Value);
            if (!string.IsNullOrWhiteSpace(state)) filter &= Builders<DeviceDocument>.Filter.Eq(d => d.AvailabilityState, state);
            if (!string.IsNullOrWhiteSpace(search))
            {
                var q = System.Text.RegularExpressions.Regex.Escape(search.Trim());
                filter &= Builders<DeviceDocument>.Filter.Or(
                    Builders<DeviceDocument>.Filter.Regex(d => d.DeviceCode, new BsonRegularExpression(q, "i")),
                    Builders<DeviceDocument>.Filter.Regex(d => d.Name, new BsonRegularExpression(q, "i")));
            }

            var devices = await mongo.Devices.Find(filter).SortBy(d => d.DeviceCode).ToListAsync(http.RequestAborted);
            var sites = (await mongo.Sites.Find(FilterDefinition<SiteDocument>.Empty).ToListAsync()).ToDictionary(s => s.Id, s => s.Name);
            var brokers = (await mongo.Brokers.Find(FilterDefinition<MqttBrokerDocument>.Empty).ToListAsync()).ToDictionary(b => b.Id);

            return Results.Ok(devices.Select(d =>
            {
                brokers.TryGetValue(d.BrokerId, out var b);
                return ToDeviceDto(d, d.SiteId is not null && sites.TryGetValue(d.SiteId, out var sn) ? sn : null, b?.Name, b?.UseTls ?? false);
            }));
        });

        group.MapGet("/{id:long}", async (long id, HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("devices.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: devices.View");

            var d = await mongo.Devices.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (d is null) return HttpContextAccessExtensions.NotFoundProblem("Device not found.");
            if (!access.CanAccessDevice(d)) return HttpContextAccessExtensions.ForbiddenProblem("Access to this device is denied.");

            var site = d.SiteId is not null ? await mongo.Sites.Find(s => s.Id == d.SiteId).FirstOrDefaultAsync() : null;
            var broker = await mongo.Brokers.Find(b => b.Id == d.BrokerId).FirstOrDefaultAsync();
            var assignedUsers = await mongo.UserAssignments.Find(a => a.DeviceIds.Contains(id)).Project(a => a.UserId).ToListAsync();

            var latestMsg = await mongo.Messages.Find(m => m.DeviceId == id)
                .SortByDescending(m => m.ReceivedAtUtc).Limit(1).FirstOrDefaultAsync();

            return Results.Ok(new
            {
                device = ToDeviceDto(d, site?.Name, broker?.Name, broker?.UseTls ?? false),
                brokerConnection = broker is null ? null : new { broker.Id, broker.Name, broker.Host, broker.Port, broker.UseTls, broker.Transport, broker.ConnectionState },
                assignedUserIds = assignedUsers,
                diagnostics = new
                {
                    lastMqttActivityUtc = d.LastMqttActivityUtc,
                    lastMatchedTopic = d.LastMatchedTopic,
                    lastIdentifierMismatch = d.LastIdentifierMismatch,
                    lastParseError = d.LastParseError,
                    lastValidTelemetryUtc = d.LastValidTelemetryUtc,
                    lastHeartbeatUtc = d.LastHeartbeatUtc,
                    freshnessSeconds = d.LastHeartbeatUtc.HasValue ? (int?)(DateTime.UtcNow - d.LastHeartbeatUtc.Value).TotalSeconds : null,
                    lastMessageWasRetained = d.LastMessageWasRetained,
                    lastMessageRaw = latestMsg?.PayloadRaw
                }
            });
        });

        group.MapPost("/preview-mapping", (PreviewMappingRequest req, HttpContext http) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("devices.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: devices.View");

            var result = JsonPathMapper.Extract(req.RawJson, req.Mappings);
            return Results.Ok(result);
        });

        group.MapPost("/", async (
            SaveDeviceRequest req, HttpContext http, MongoContext mongo, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("devices.Create")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: devices.Create");

            if (!access.HasAllDataScope && !access.CanAccessSite(req.SiteId))
                return HttpContextAccessExtensions.ForbiddenProblem("Cannot register a device in a site outside your scope.");

            var broker = await mongo.Brokers.Find(b => b.Id == req.BrokerId && !b.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (broker is null) return Results.Problem(title: "Invalid Broker", detail: "Selected MQTT broker was not found.", statusCode: 400);

            if (!TopicMatcher.IsValidConcreteTopic(req.TelemetryTopic, out var telErr))
                return Results.Problem(title: "Invalid Telemetry Topic", detail: telErr, statusCode: 400);
            if (!string.IsNullOrWhiteSpace(req.CommandTopic) && !TopicMatcher.IsValidConcreteTopic(req.CommandTopic, out var cmdErr))
                return Results.Problem(title: "Invalid Command Topic", detail: cmdErr, statusCode: 400);
            if (!string.IsNullOrWhiteSpace(req.StatusTopic) && !TopicMatcher.IsValidConcreteTopic(req.StatusTopic, out var stErr))
                return Results.Problem(title: "Invalid Status Topic", detail: stErr, statusCode: 400);
            if (!string.IsNullOrWhiteSpace(req.AckTopic) && !TopicMatcher.IsValidConcreteTopic(req.AckTopic, out var ackErr))
                return Results.Problem(title: "Invalid Ack Topic", detail: ackErr, statusCode: 400);

            // Prevent telemetry topic collision on the same broker
            var collision = await mongo.Devices.Find(d =>
                !d.IsArchived && d.BrokerId == req.BrokerId && d.TelemetryTopic == req.TelemetryTopic.Trim()).AnyAsync();
            if (collision)
                return Results.Problem(title: "Topic Collision", detail: $"Another active device on this broker already uses telemetry topic '{req.TelemetryTopic}'.", statusCode: 409);

            var id = await mongo.NextIdAsync(CollectionNames.Devices, http.RequestAborted);
            var code = req.DeviceCode.Trim();
            var device = new DeviceDocument
            {
                Id = id,
                DeviceCode = code,
                Name = req.Name.Trim(),
                SiteId = string.IsNullOrWhiteSpace(req.SiteId) ? null : req.SiteId,
                DeviceTypeId = req.DeviceTypeId,
                DeviceTypeName = string.IsNullOrWhiteSpace(req.DeviceTypeName) ? "Custom" : req.DeviceTypeName.Trim(),
                BrokerId = req.BrokerId,
                IsSimulated = req.IsSimulated,
                Location = req.Location?.Trim(),
                Description = req.Description?.Trim(),
                SerialNumber = req.SerialNumber?.Trim(),
                Model = req.Model?.Trim(),
                FirmwareVersion = req.FirmwareVersion?.Trim(),
                TelemetryTopic = req.TelemetryTopic.Trim(),
                CommandTopic = string.IsNullOrWhiteSpace(req.CommandTopic) ? null : req.CommandTopic.Trim(),
                StatusTopic = string.IsNullOrWhiteSpace(req.StatusTopic) ? null : req.StatusTopic.Trim(),
                AckTopic = string.IsNullOrWhiteSpace(req.AckTopic) ? null : req.AckTopic.Trim(),
                Qos = Math.Clamp(req.Qos, 0, 2),
                AllowCommands = req.AllowCommands && !string.IsNullOrWhiteSpace(req.CommandTopic),
                EquipmentReady = req.EquipmentReady,
                PermittedCommands = req.AllowCommands ? (req.PermittedCommands ?? ["START", "STOP", "RESET_FAULT"]) : [],
                ExpectedIntervalSeconds = Math.Clamp(req.ExpectedIntervalSeconds, 1, 86400),
                HeartbeatTimeoutSeconds = Math.Clamp(req.HeartbeatTimeoutSeconds, 10, 86400),
                Mappings = req.Mappings ?? new(),
                Units = req.Units ?? new(),
                Thresholds = req.Thresholds ?? new(),
                IsActive = req.IsActive,
                AvailabilityState = "WaitingForFirstMessage", // NEVER infer online from a saved form!
                HasReceivedLiveMessage = false,
                CreatedByUserId = access.UserId,
                CreatedAtUtc = DateTime.UtcNow,
                UpdatedAtUtc = DateTime.UtcNow
            };

            try
            {
                await mongo.Devices.InsertOneAsync(device, cancellationToken: http.RequestAborted);
            }
            catch (MongoWriteException ex) when (ex.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                return Results.Problem(title: "Duplicate Device Code", detail: $"Device code '{code}' already exists.", statusCode: 409);
            }

            if (req.AssignUserIds is { Count: > 0 } && access.HasPermission("devices.Assign"))
            {
                await mongo.UserAssignments.UpdateManyAsync(
                    a => req.AssignUserIds.Contains(a.UserId),
                    Builders<UserAssignmentDocument>.Update.AddToSet(a => a.DeviceIds, id));
            }

            await worker.SyncSubscriptionsAsync(device.BrokerId, http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "DeviceCreated", "Devices", "Success", "Device", id.ToString(), device.SiteId, id,
                changes: new { device.DeviceCode, device.Name, device.BrokerId, device.TelemetryTopic, device.AllowCommands });

            return Results.Created($"/api/v1/devices/{id}", ToDeviceDto(device, null, broker.Name, broker.UseTls));
        });

        group.MapPut("/{id:long}", async (long id, SaveDeviceRequest req, HttpContext http, MongoContext mongo, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("devices.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: devices.Edit");

            var existing = await mongo.Devices.Find(d => d.Id == id && !d.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (existing is null) return HttpContextAccessExtensions.NotFoundProblem("Device not found.");
            if (!access.CanAccessDevice(existing)) return HttpContextAccessExtensions.ForbiddenProblem("Access to this device is denied.");

            if (!TopicMatcher.IsValidConcreteTopic(req.TelemetryTopic, out var telErr))
                return Results.Problem(title: "Invalid Topic", detail: telErr, statusCode: 400);

            await mongo.Devices.UpdateOneAsync(d => d.Id == id,
                Builders<DeviceDocument>.Update
                    .Set(d => d.Name, req.Name.Trim())
                    .Set(d => d.SiteId, string.IsNullOrWhiteSpace(req.SiteId) ? null : req.SiteId)
                    .Set(d => d.DeviceTypeName, req.DeviceTypeName)
                    .Set(d => d.BrokerId, req.BrokerId)
                    .Set(d => d.Location, req.Location?.Trim())
                    .Set(d => d.Description, req.Description?.Trim())
                    .Set(d => d.SerialNumber, req.SerialNumber?.Trim())
                    .Set(d => d.Model, req.Model?.Trim())
                    .Set(d => d.FirmwareVersion, req.FirmwareVersion?.Trim())
                    .Set(d => d.TelemetryTopic, req.TelemetryTopic.Trim())
                    .Set(d => d.CommandTopic, string.IsNullOrWhiteSpace(req.CommandTopic) ? null : req.CommandTopic.Trim())
                    .Set(d => d.StatusTopic, string.IsNullOrWhiteSpace(req.StatusTopic) ? null : req.StatusTopic.Trim())
                    .Set(d => d.AckTopic, string.IsNullOrWhiteSpace(req.AckTopic) ? null : req.AckTopic.Trim())
                    .Set(d => d.Qos, Math.Clamp(req.Qos, 0, 2))
                    .Set(d => d.AllowCommands, req.AllowCommands && !string.IsNullOrWhiteSpace(req.CommandTopic))
                    .Set(d => d.EquipmentReady, req.EquipmentReady)
                    .Set(d => d.PermittedCommands, req.AllowCommands ? (req.PermittedCommands ?? ["START", "STOP", "RESET_FAULT"]) : [])
                    .Set(d => d.ExpectedIntervalSeconds, Math.Clamp(req.ExpectedIntervalSeconds, 1, 86400))
                    .Set(d => d.HeartbeatTimeoutSeconds, Math.Clamp(req.HeartbeatTimeoutSeconds, 10, 86400))
                    .Set(d => d.Mappings, req.Mappings ?? new())
                    .Set(d => d.Units, req.Units ?? new())
                    .Set(d => d.Thresholds, req.Thresholds ?? new())
                    .Set(d => d.IsActive, req.IsActive)
                    .Set(d => d.UpdatedAtUtc, DateTime.UtcNow)
                    .Inc(d => d.Version, 1));

            await worker.SyncSubscriptionsAsync(existing.BrokerId, http.RequestAborted);
            if (req.BrokerId != existing.BrokerId) await worker.SyncSubscriptionsAsync(req.BrokerId, http.RequestAborted);

            await audit.LogAsync(access.UserId, access.Username, "DeviceUpdated", "Devices", "Success", "Device", id.ToString(), req.SiteId, id);
            return Results.Ok(new { message = "Device updated." });
        });

        group.MapDelete("/{id:long}", async (long id, HttpContext http, MongoContext mongo, MqttWorkerService worker, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("devices.Archive")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: devices.Archive");
            var existing = await mongo.Devices.Find(d => d.Id == id && !d.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (existing is null) return HttpContextAccessExtensions.NotFoundProblem("Device not found.");
            if (!access.CanAccessDevice(existing)) return HttpContextAccessExtensions.ForbiddenProblem("Access denied.");

            await mongo.Devices.UpdateOneAsync(d => d.Id == id, Builders<DeviceDocument>.Update.Set(d => d.IsArchived, true).Set(d => d.IsActive, false));
            await worker.SyncSubscriptionsAsync(existing.BrokerId, http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "DeviceArchived", "Devices", "Success", "Device", id.ToString(), existing.SiteId, id);
            return Results.Ok(new { message = "Device archived." });
        });
    }
}

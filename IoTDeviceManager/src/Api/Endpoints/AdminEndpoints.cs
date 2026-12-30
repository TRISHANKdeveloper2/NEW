using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using IoTDeviceManager.Api.Services;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Endpoints;

public static class AdminEndpoints
{
    public sealed record CreateUserRequest(
        string Username, string Email, string DisplayName, string? Phone,
        string? Password, bool MustChangePassword,
        List<string> RoleIds, List<string>? SiteIds, List<long>? BrokerIds, List<long>? DeviceIds,
        string? DataScope = null);

    public sealed record UpdateUserRequest(
        string DisplayName, string Email, string? Phone, int Version,
        List<string>? RoleIds = null, List<string>? SiteIds = null, List<long>? BrokerIds = null, List<long>? DeviceIds = null,
        string? DataScope = null);

    public sealed record AssignResourcesRequest(
        List<string> RoleIds, List<string> SiteIds, List<long> BrokerIds, List<long> DeviceIds,
        string? DataScope = null);

    public sealed record SaveRoleRequest(
        string Code, string Name, string Description, List<string> Permissions, int? Version = null,
        string? DataScope = null);

    public sealed record SaveSiteRequest(
        string Code,
        string Name,
        string? Location,
        string? Description,
        string? TimeZoneId,
        bool IsActive = true,
        double? Latitude = null,
        double? Longitude = null);

    public sealed record SaveDeviceTypeRequest(
        string Code,
        string Name,
        string Category,
        bool SupportsCommands,
        List<string>? DefaultCommands = null,
        Dictionary<string, string>? DefaultUnits = null,
        Dictionary<string, string>? DefaultMappings = null,
        string? Description = null);

    public static void MapAdminEndpoints(this IEndpointRouteBuilder app)
    {
        MapUsers(app);
        MapRolesAndPermissions(app);
        MapSitesAndTypes(app);
    }

    private static void MapUsers(IEndpointRouteBuilder app)
    {
        var group = app.MapGroup("/api/v1/users").WithTags("Users").RequireAuthorization();

        group.MapGet("/", async (
            HttpContext http, MongoContext mongo,
            string? search, string? roleId, string? siteId, bool? isActive,
            int page = 1, int pageSize = 20) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.View");

            page = Math.Max(1, page);
            pageSize = Math.Clamp(pageSize, 1, 100);

            var filter = Builders<UserDocument>.Filter.Eq(u => u.IsArchived, false);
            if (!string.IsNullOrWhiteSpace(search))
            {
                var q = search.Trim().ToLowerInvariant();
                filter &= Builders<UserDocument>.Filter.Or(
                    Builders<UserDocument>.Filter.Regex(u => u.NormalizedUsername, new MongoDB.Bson.BsonRegularExpression(System.Text.RegularExpressions.Regex.Escape(q))),
                    Builders<UserDocument>.Filter.Regex(u => u.NormalizedEmail, new MongoDB.Bson.BsonRegularExpression(System.Text.RegularExpressions.Regex.Escape(q))),
                    Builders<UserDocument>.Filter.Regex(u => u.DisplayName, new MongoDB.Bson.BsonRegularExpression(System.Text.RegularExpressions.Regex.Escape(q), "i")));
            }
            if (isActive.HasValue)
                filter &= Builders<UserDocument>.Filter.Eq(u => u.IsActive, isActive.Value);

            var allAssignments = await mongo.UserAssignments.Find(FilterDefinition<UserAssignmentDocument>.Empty).ToListAsync(http.RequestAborted);
            var assignByUser = allAssignments.ToDictionary(a => a.UserId);
            var roles = await mongo.Roles.Find(r => !r.IsArchived).ToListAsync(http.RequestAborted);
            var roleById = roles.ToDictionary(r => r.Id);
            var sites = await mongo.Sites.Find(s => !s.IsArchived).ToListAsync(http.RequestAborted);
            var siteById = sites.ToDictionary(s => s.Id);

            if (!string.IsNullOrWhiteSpace(roleId))
            {
                var matchingIds = allAssignments.Where(a => a.RoleIds.Contains(roleId)).Select(a => a.UserId).ToList();
                filter &= Builders<UserDocument>.Filter.In(u => u.Id, matchingIds);
            }
            string ComputeEffectiveScope(UserAssignmentDocument? a)
            {
                var uRoles = (a?.RoleIds ?? []).Where(roleById.ContainsKey).Select(rid => roleById[rid]).ToList();
                return ComputeEffectiveDataScope(uRoles, a);
            }

            if (!string.IsNullOrWhiteSpace(siteId))
            {
                var matchingIds = allAssignments
                    .Where(a => a.SiteIds.Contains(siteId) || ComputeEffectiveScope(a) == DataScopes.All)
                    .Select(a => a.UserId)
                    .ToList();
                filter &= Builders<UserDocument>.Filter.In(u => u.Id, matchingIds);
            }

            // Enforce DataScope on User Master visibility:
            // - All: can see all users
            // - Own: can only see self and users they created
            // - Assigned: can only see self and non-All users sharing assigned sites
            if (!access.HasAllDataScope)
            {
                if (access.HasOwnOnlyScope)
                {
                    filter &= Builders<UserDocument>.Filter.Or(
                        Builders<UserDocument>.Filter.Eq(u => u.Id, access.UserId),
                        Builders<UserDocument>.Filter.Eq(u => u.CreatedByUserId, access.UserId));
                }
                else
                {
                    var scopedUserIds = allAssignments
                        .Where(a => ComputeEffectiveScope(a) != DataScopes.All && a.SiteIds.Any(s => access.SiteIds.Contains(s)))
                        .Select(a => a.UserId)
                        .ToHashSet();
                    scopedUserIds.Add(access.UserId);
                    filter &= Builders<UserDocument>.Filter.In(u => u.Id, scopedUserIds);
                }
            }

            var total = await mongo.Users.CountDocumentsAsync(filter, cancellationToken: http.RequestAborted);
            var users = await mongo.Users.Find(filter)
                .SortByDescending(u => u.CreatedAtUtc)
                .Skip((page - 1) * pageSize)
                .Limit(pageSize)
                .ToListAsync(http.RequestAborted);

            var items = users.Select(u =>
            {
                assignByUser.TryGetValue(u.Id, out var a);
                var matchedRoles = (a?.RoleIds ?? []).Where(roleById.ContainsKey).Select(rid => roleById[rid]).ToList();
                var userRoles = matchedRoles.Select(r => new { id = r.Id, code = r.Code, name = r.Name }).ToList();
                var userSites = (a?.SiteIds ?? []).Where(siteById.ContainsKey).Select(sid => new { id = sid, name = siteById[sid].Name }).ToList();
                var isLocked = u.LockoutUntilUtc.HasValue && u.LockoutUntilUtc > DateTime.UtcNow;
                var effectiveScope = ComputeEffectiveDataScope(matchedRoles, a);
                return new
                {
                    u.Id,
                    u.Username,
                    u.Email,
                    u.DisplayName,
                    u.Phone,
                    u.IsActive,
                    isLocked,
                    u.LockoutUntilUtc,
                    u.MustChangePassword,
                    u.MfaEnabled,
                    u.LastLoginAtUtc,
                    u.CreatedAtUtc,
                    u.Version,
                    roles = userRoles,
                    sites = userSites,
                    brokerCount = a?.BrokerIds.Count ?? 0,
                    deviceCount = a?.DeviceIds.Count ?? 0,
                    dataScope = effectiveScope,
                    dataScopeOverride = a?.DataScope,
                    allResourcesScope = effectiveScope == DataScopes.All
                };
            });

            return Results.Ok(new { items, total, page, pageSize });
        });

        group.MapGet("/{id}", async (string id, HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.View") && access.UserId != id)
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.View");

            var user = await mongo.Users.Find(u => u.Id == id && !u.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (user is null) return HttpContextAccessExtensions.NotFoundProblem("User not found.");

            var assignment = await mongo.UserAssignments.Find(a => a.UserId == id).FirstOrDefaultAsync(http.RequestAborted);
            var roleIds = assignment?.RoleIds ?? [];
            var roles = roleIds.Count > 0 ? await mongo.Roles.Find(r => roleIds.Contains(r.Id) && !r.IsArchived).ToListAsync() : [];
            var effectiveScope = ComputeEffectiveDataScope(roles, assignment);

            if (!access.HasAllDataScope && access.UserId != id)
            {
                if (access.HasOwnOnlyScope && user.CreatedByUserId != access.UserId)
                    return HttpContextAccessExtensions.ForbiddenProblem("Access denied outside your Own data scope.");
                if (!access.HasOwnOnlyScope && (effectiveScope == DataScopes.All || !(assignment?.SiteIds.Any(s => access.SiteIds.Contains(s)) ?? false)))
                    return HttpContextAccessExtensions.ForbiddenProblem("Access denied outside your assigned site scope.");
            }

            var effectivePermissions = roles.SelectMany(r => r.Permissions).Distinct().OrderBy(p => p).ToList();

            var auditHistory = await mongo.AuditLogs.Find(a => a.TargetId == id || a.ActorUserId == id)
                .SortByDescending(a => a.TimestampUtc).Limit(25).ToListAsync();

            return Results.Ok(new
            {
                user.Id,
                user.Username,
                user.Email,
                user.DisplayName,
                user.Phone,
                user.IsActive,
                isLocked = user.LockoutUntilUtc.HasValue && user.LockoutUntilUtc > DateTime.UtcNow,
                user.LockoutUntilUtc,
                user.MustChangePassword,
                user.MfaEnabled,
                user.LastLoginAtUtc,
                user.CreatedAtUtc,
                user.UpdatedAtUtc,
                user.Version,
                dataScope = effectiveScope,
                assignment = new
                {
                    roleIds,
                    siteIds = assignment?.SiteIds ?? [],
                    brokerIds = assignment?.BrokerIds ?? [],
                    deviceIds = assignment?.DeviceIds ?? [],
                    dataScope = assignment?.DataScope,
                    allResourcesScope = effectiveScope == DataScopes.All
                },
                roles = roles.Select(r => new { r.Id, r.Code, r.Name, dataScope = r.NormalizedCode == PermissionCatalog.SuperAdminCode ? DataScopes.All : DataScopes.Normalize(r.DataScope) }),
                effectivePermissions,
                auditHistory
            });
        });

        group.MapPost("/", async (
            CreateUserRequest req, HttpContext http, MongoContext mongo, AccessControlService acl, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.Create")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.Create");

            if (string.IsNullOrWhiteSpace(req.Username) || string.IsNullOrWhiteSpace(req.Email) || string.IsNullOrWhiteSpace(req.DisplayName))
                return Results.Problem(title: "Validation Error", detail: "Username, email, and display name are required.", statusCode: 400);

            var normUser = req.Username.Trim().ToLowerInvariant();
            var normEmail = req.Email.Trim().ToLowerInvariant();

            var roleIds = (req.RoleIds ?? []).Distinct().ToList();
            var targetRoles = roleIds.Count > 0 ? await mongo.Roles.Find(r => roleIds.Contains(r.Id) && !r.IsArchived).ToListAsync() : [];
            if (targetRoles.Count != roleIds.Count)
                return Results.Problem(title: "Validation Error", detail: "One or more selected roles do not exist.", statusCode: 400);

            var siteIds = (req.SiteIds ?? []).Distinct().ToList();
            var brokerIds = (req.BrokerIds ?? []).Distinct().ToList();
            var deviceIds = (req.DeviceIds ?? []).Distinct().ToList();
            var resolvedDevices = deviceIds.Count > 0 ? await mongo.Devices.Find(d => deviceIds.Contains(d.Id)).ToListAsync() : [];

            var requestedScope = DataScopes.NormalizeOptional(req.DataScope);
            var (allowed, delErr) = acl.ValidateDelegation(access, targetRoles, siteIds, brokerIds, deviceIds, resolvedDevices, requestedScope);
            if (!allowed) return HttpContextAccessExtensions.ForbiddenProblem(delErr!);

            string passwordHash;
            var forceChange = req.MustChangePassword;
            if (!string.IsNullOrEmpty(req.Password))
            {
                var pErr = PasswordHasher.ValidatePasswordPolicy(req.Password);
                if (pErr is not null) return Results.Problem(title: "Weak Password", detail: pErr, statusCode: 400);
                passwordHash = PasswordHasher.HashPassword(req.Password);
            }
            else
            {
                // Generate random unusable secret and force reset link issuance
                passwordHash = PasswordHasher.HashPassword(PasswordHasher.GenerateSecureToken(24) + "!Aa1");
                forceChange = true;
            }

            var user = new UserDocument
            {
                Id = Guid.NewGuid().ToString(),
                Username = req.Username.Trim(),
                NormalizedUsername = normUser,
                Email = req.Email.Trim(),
                NormalizedEmail = normEmail,
                DisplayName = req.DisplayName.Trim(),
                Phone = req.Phone?.Trim(),
                PasswordHash = passwordHash,
                MustChangePassword = forceChange,
                IsActive = true,
                CreatedByUserId = access.UserId,
                CreatedAtUtc = DateTime.UtcNow,
                UpdatedAtUtc = DateTime.UtcNow
            };

            try
            {
                await mongo.Users.InsertOneAsync(user, cancellationToken: http.RequestAborted);
            }
            catch (MongoWriteException ex) when (ex.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                return Results.Problem(title: "Duplicate User", detail: "A user with that username or email already exists.", statusCode: 409);
            }

            var isSuper = targetRoles.Any(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode);
            var storedScopeOverride = isSuper ? DataScopes.All : requestedScope;
            await mongo.UserAssignments.InsertOneAsync(new UserAssignmentDocument
            {
                UserId = user.Id,
                RoleIds = roleIds,
                SiteIds = siteIds,
                BrokerIds = brokerIds,
                DeviceIds = deviceIds,
                DataScope = storedScopeOverride,
                AllResourcesScope = isSuper || storedScopeOverride == DataScopes.All,
                UpdatedAtUtc = DateTime.UtcNow,
                UpdatedByUserId = access.UserId
            }, cancellationToken: http.RequestAborted);

            await audit.LogAsync(access.UserId, access.Username, "UserCreated", "Users", "Success", "User", user.Id,
                summary: $"Created user '{user.Username}'", changes: new { user.Username, user.Email, roleIds, siteIds, brokerIds, deviceIds, dataScope = storedScopeOverride ?? "Inherit" });

            return Results.Created($"/api/v1/users/{user.Id}", new { id = user.Id, user.Username, user.Email });
        });

        group.MapPut("/{id}", async (
            string id, UpdateUserRequest req, HttpContext http, MongoContext mongo,
            AccessControlService acl, ConnectionRegistry registry, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.Edit");
            if (!access.IsSuperAdmin && await IsTargetSuperAdminAsync(mongo, id, http.RequestAborted))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can modify a Super Admin account.");

            var existing = await mongo.Users.Find(u => u.Id == id && !u.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (existing is null) return HttpContextAccessExtensions.NotFoundProblem("User not found.");
            if (existing.Version != req.Version)
                return Results.Problem(title: "Concurrency Conflict", detail: "This user was modified by another administrator. Refresh and try again.", statusCode: 409);

            var normEmail = req.Email.Trim().ToLowerInvariant();
            try
            {
                var updated = await mongo.Users.FindOneAndUpdateAsync(
                    u => u.Id == id && u.Version == req.Version,
                    Builders<UserDocument>.Update
                        .Set(u => u.DisplayName, req.DisplayName.Trim())
                        .Set(u => u.Email, req.Email.Trim())
                        .Set(u => u.NormalizedEmail, normEmail)
                        .Set(u => u.Phone, req.Phone?.Trim())
                        .Set(u => u.UpdatedAtUtc, DateTime.UtcNow)
                        .Inc(u => u.Version, 1),
                    new FindOneAndUpdateOptions<UserDocument> { ReturnDocument = ReturnDocument.After },
                    http.RequestAborted);

                if (updated is null)
                    return Results.Problem(title: "Concurrency Conflict", detail: "Concurrent edit detected. Refresh and try again.", statusCode: 409);
            }
            catch (MongoWriteException ex) when (ex.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                return Results.Problem(title: "Duplicate Email", detail: "Another user already uses that email address.", statusCode: 409);
            }

            if (req.RoleIds is not null)
            {
                var currentAssign = await mongo.UserAssignments.Find(a => a.UserId == id).FirstOrDefaultAsync(http.RequestAborted);
                var scopeToApply = req.DataScope is not null ? req.DataScope : currentAssign?.DataScope;
                var err = await ApplyAssignmentAsync(id, new AssignResourcesRequest(req.RoleIds, req.SiteIds ?? [], req.BrokerIds ?? [], req.DeviceIds ?? [], scopeToApply),
                    access, mongo, acl, registry, audit, http.RequestAborted);
                if (err is not null) return err;
            }

            await audit.LogAsync(access.UserId, access.Username, "UserUpdated", "Users", "Success", "User", id,
                changes: new { req.DisplayName, req.Email, req.Phone });
            return Results.Ok(new { message = "User updated." });
        });

        group.MapPut("/{id}/assignments", async (
            string id, AssignResourcesRequest req, HttpContext http, MongoContext mongo,
            AccessControlService acl, ConnectionRegistry registry, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.Assign")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.Assign");
            if (!access.IsSuperAdmin && await IsTargetSuperAdminAsync(mongo, id, http.RequestAborted))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can modify a Super Admin's scope.");

            var err = await ApplyAssignmentAsync(id, req, access, mongo, acl, registry, audit, http.RequestAborted);
            return err ?? Results.Ok(new { message = "Assignments updated and active live connections refreshed." });
        });

        group.MapPost("/{id}/status", async (
            string id, StatusToggleBody body, HttpContext http, MongoContext mongo,
            AccessControlService acl, ConnectionRegistry registry, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            var neededPerm = body.IsActive ? "users.Edit" : "users.Archive";
            if (!access.HasPermission(neededPerm) && !access.HasPermission("users.Edit"))
                return HttpContextAccessExtensions.ForbiddenProblem($"Missing permission: {neededPerm}");
            if (!access.IsSuperAdmin && await IsTargetSuperAdminAsync(mongo, id, http.RequestAborted))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can change a Super Admin account's status.");

            if (!body.IsActive)
            {
                var others = await acl.CountActiveSuperAdminsAsync(excludeUserId: id, http.RequestAborted);
                var assignment = await mongo.UserAssignments.Find(a => a.UserId == id).FirstOrDefaultAsync();
                var superRole = await mongo.Roles.Find(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode).FirstOrDefaultAsync();
                if (superRole is not null && (assignment?.RoleIds.Contains(superRole.Id) ?? false) && others == 0)
                    return Results.Problem(title: "Protected Account", detail: "Cannot disable the last active Super Admin.", statusCode: 400);
            }

            var upd = Builders<UserDocument>.Update
                .Set(u => u.IsActive, body.IsActive)
                .Set(u => u.UpdatedAtUtc, DateTime.UtcNow)
                .Inc(u => u.Version, 1);

            if (!body.IsActive)
                upd = upd.Inc(u => u.SecurityStampVersion, 1);

            await mongo.Users.UpdateOneAsync(u => u.Id == id && !u.IsArchived, upd, cancellationToken: http.RequestAborted);

            if (!body.IsActive)
            {
                await mongo.Sessions.UpdateManyAsync(
                    s => s.UserId == id && !s.IsRevoked,
                    Builders<SessionDocument>.Update.Set(s => s.IsRevoked, true).Set(s => s.RevokedAtUtc, DateTime.UtcNow).Set(s => s.RevokedReason, "Account deactivated"),
                    cancellationToken: http.RequestAborted);
                registry.EvictUser(id);
            }

            await audit.LogAsync(access.UserId, access.Username, body.IsActive ? "UserActivated" : "UserDeactivated", "Users", "Success", "User", id);
            return Results.Ok(new { message = body.IsActive ? "User activated." : "User deactivated and sessions revoked." });
        });

        group.MapPost("/{id}/unlock", async (string id, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.Edit");
            if (!access.IsSuperAdmin && await IsTargetSuperAdminAsync(mongo, id, http.RequestAborted))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can unlock a Super Admin account.");

            await mongo.Users.UpdateOneAsync(
                u => u.Id == id,
                Builders<UserDocument>.Update.Set(u => u.FailedLoginAttempts, 0).Set(u => u.LockoutUntilUtc, null),
                cancellationToken: http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "UserUnlocked", "Users", "Success", "User", id);
            return Results.Ok(new { message = "User account unlocked." });
        });

        group.MapPost("/{id}/revoke-sessions", async (string id, HttpContext http, MongoContext mongo, ConnectionRegistry registry, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.Edit");
            if (!access.IsSuperAdmin && await IsTargetSuperAdminAsync(mongo, id, http.RequestAborted))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can revoke a Super Admin's sessions.");

            await mongo.Users.UpdateOneAsync(u => u.Id == id, Builders<UserDocument>.Update.Inc(u => u.SecurityStampVersion, 1));
            await mongo.Sessions.UpdateManyAsync(
                s => s.UserId == id && !s.IsRevoked,
                Builders<SessionDocument>.Update.Set(s => s.IsRevoked, true).Set(s => s.RevokedAtUtc, DateTime.UtcNow).Set(s => s.RevokedReason, "Revoked by administrator"));
            var evicted = registry.EvictUser(id);
            await audit.LogAsync(access.UserId, access.Username, "UserSessionsRevoked", "Users", "Success", "User", id, summary: $"Evicted {evicted} live connections");
            return Results.Ok(new { message = "All active sessions revoked.", evictedLiveConnections = evicted });
        });

        // Admin-issued one-time expiring password reset link
        group.MapPost("/{id}/reset-link", async (string id, HttpContext http, MongoContext mongo, AuditService audit, IOptions<AppModeOptions> modeOpts) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.Edit");
            if (!access.IsSuperAdmin && await IsTargetSuperAdminAsync(mongo, id, http.RequestAborted))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can issue a reset link for a Super Admin account.");

            var user = await mongo.Users.Find(u => u.Id == id && !u.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (user is null) return HttpContextAccessExtensions.NotFoundProblem("User not found.");

            var rawToken = PasswordHasher.GenerateSecureToken(32);
            var expiresAt = DateTime.UtcNow.AddHours(24);
            await mongo.PasswordResetTokens.InsertOneAsync(new PasswordResetTokenDocument
            {
                UserId = id,
                TokenHash = PasswordHasher.Sha256Hex(rawToken),
                Purpose = "Reset",
                IssuedByUserId = access.UserId,
                ExpiresAtUtc = expiresAt
            }, cancellationToken: http.RequestAborted);

            await audit.LogAsync(access.UserId, access.Username, "AdminResetLinkIssued", "Users", "Success", "User", id);
            var baseUrl = string.IsNullOrWhiteSpace(modeOpts.Value.PublicBaseUrl)
                ? $"{http.Request.Scheme}://{http.Request.Host}"
                : modeOpts.Value.PublicBaseUrl.TrimEnd('/');
            return Results.Ok(new
            {
                resetUrl = $"{baseUrl}/reset-password?token={rawToken}",
                expiresAtUtc = expiresAt,
                note = "One-time link — share securely with the user. It is never stored in plaintext."
            });
        });

        group.MapDelete("/{id}", async (string id, HttpContext http, MongoContext mongo, AccessControlService acl, ConnectionRegistry registry, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("users.Archive")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: users.Archive");
            if (!access.IsSuperAdmin && await IsTargetSuperAdminAsync(mongo, id, http.RequestAborted))
                return HttpContextAccessExtensions.ForbiddenProblem("Only a Super Admin can archive a Super Admin account.");

            var assignment = await mongo.UserAssignments.Find(a => a.UserId == id).FirstOrDefaultAsync();
            var superRole = await mongo.Roles.Find(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode).FirstOrDefaultAsync();
            if (superRole is not null && (assignment?.RoleIds.Contains(superRole.Id) ?? false))
            {
                var others = await acl.CountActiveSuperAdminsAsync(excludeUserId: id, http.RequestAborted);
                if (others == 0)
                    return Results.Problem(title: "Protected Account", detail: "Cannot archive or delete the last active Super Admin.", statusCode: 400);
            }

            await mongo.Users.UpdateOneAsync(u => u.Id == id,
                Builders<UserDocument>.Update.Set(u => u.IsArchived, true).Set(u => u.IsActive, false).Inc(u => u.SecurityStampVersion, 1));
            await mongo.Sessions.UpdateManyAsync(s => s.UserId == id && !s.IsRevoked,
                Builders<SessionDocument>.Update.Set(s => s.IsRevoked, true).Set(s => s.RevokedAtUtc, DateTime.UtcNow).Set(s => s.RevokedReason, "User archived"));
            registry.EvictUser(id);
            await audit.LogAsync(access.UserId, access.Username, "UserArchived", "Users", "Success", "User", id);
            return Results.Ok(new { message = "User archived." });
        });
    }

    public sealed record StatusToggleBody(bool IsActive);

    private static string ComputeEffectiveDataScope(IEnumerable<RoleDocument> roles, UserAssignmentDocument? assignment)
    {
        var roleList = roles as IList<RoleDocument> ?? roles.ToList();
        if (roleList.Any(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode && !r.IsArchived))
            return DataScopes.All;
        if (!string.IsNullOrWhiteSpace(assignment?.DataScope))
            return DataScopes.Normalize(assignment.DataScope);
        if (assignment?.AllResourcesScope == true)
            return DataScopes.All;
        if (roleList.Count > 0)
            return roleList.Select(r => DataScopes.Normalize(r.DataScope)).OrderByDescending(DataScopes.Rank).First();
        return DataScopes.Assigned;
    }

    private static async Task<bool> IsTargetSuperAdminAsync(MongoContext mongo, string targetUserId, CancellationToken ct)
    {
        var superRole = await mongo.Roles.Find(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode && !r.IsArchived).FirstOrDefaultAsync(ct);
        if (superRole is null) return false;
        return await mongo.UserAssignments.Find(a => a.UserId == targetUserId && a.RoleIds.Contains(superRole.Id)).AnyAsync(ct);
    }

    private static async Task<IResult?> ApplyAssignmentAsync(
        string userId, AssignResourcesRequest req, UserAccessContext access,
        MongoContext mongo, AccessControlService acl, ConnectionRegistry registry, AuditService audit, CancellationToken ct)
    {
        var user = await mongo.Users.Find(u => u.Id == userId && !u.IsArchived).FirstOrDefaultAsync(ct);
        if (user is null) return HttpContextAccessExtensions.NotFoundProblem("User not found.");

        var roleIds = (req.RoleIds ?? []).Distinct().ToList();
        var targetRoles = roleIds.Count > 0 ? await mongo.Roles.Find(r => roleIds.Contains(r.Id) && !r.IsArchived).ToListAsync(ct) : [];
        if (targetRoles.Count != roleIds.Count)
            return Results.Problem(title: "Validation Error", detail: "One or more roles do not exist.", statusCode: 400);

        // Protect last active Super Admin from demotion
        var superRole = await mongo.Roles.Find(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode).FirstOrDefaultAsync(ct);
        var currentAssign = await mongo.UserAssignments.Find(a => a.UserId == userId).FirstOrDefaultAsync(ct);
        if (superRole is not null &&
            (currentAssign?.RoleIds.Contains(superRole.Id) ?? false) &&
            !roleIds.Contains(superRole.Id))
        {
            var others = await acl.CountActiveSuperAdminsAsync(excludeUserId: userId, ct);
            if (others == 0)
                return Results.Problem(title: "Protected Role", detail: "Cannot remove Super Admin role from the last active Super Admin.", statusCode: 400);
        }

        var siteIds = (req.SiteIds ?? []).Distinct().ToList();
        var brokerIds = (req.BrokerIds ?? []).Distinct().ToList();
        var deviceIds = (req.DeviceIds ?? []).Distinct().ToList();
        var resolvedDevices = deviceIds.Count > 0 ? await mongo.Devices.Find(d => deviceIds.Contains(d.Id)).ToListAsync(ct) : [];

        var requestedScope = DataScopes.NormalizeOptional(req.DataScope);
        var (allowed, delErr) = acl.ValidateDelegation(access, targetRoles, siteIds, brokerIds, deviceIds, resolvedDevices, requestedScope);
        if (!allowed) return HttpContextAccessExtensions.ForbiddenProblem(delErr!);

        var isSuper = targetRoles.Any(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode);
        var storedScopeOverride = isSuper ? DataScopes.All : requestedScope;
        await mongo.UserAssignments.ReplaceOneAsync(
            a => a.UserId == userId,
            new UserAssignmentDocument
            {
                Id = currentAssign?.Id ?? Guid.NewGuid().ToString(),
                UserId = userId,
                RoleIds = roleIds,
                SiteIds = siteIds,
                BrokerIds = brokerIds,
                DeviceIds = deviceIds,
                DataScope = storedScopeOverride,
                AllResourcesScope = isSuper || storedScopeOverride == DataScopes.All,
                UpdatedAtUtc = DateTime.UtcNow,
                UpdatedByUserId = access.UserId
            },
            new ReplaceOptions { IsUpsert = true },
            ct);

        // Evict active SignalR subscriptions immediately so scope changes take effect right away
        registry.EvictUser(userId);
        await audit.LogAsync(access.UserId, access.Username, "UserAssignmentsUpdated", "Users", "Success", "User", userId,
            changes: new { roleIds, siteIds, brokerIds, deviceIds, dataScope = storedScopeOverride ?? "Inherit" });
        return null;
    }

    private static void MapRolesAndPermissions(IEndpointRouteBuilder app)
    {
        app.MapGet("/api/v1/permissions", (HttpContext http) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("roles.View") && !access.HasPermission("users.View"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: roles.View");

            return Results.Ok(new
            {
                modules = PermissionCatalog.Modules,
                actions = PermissionCatalog.Actions,
                permissions = PermissionCatalog.All
            });
        }).WithTags("Roles").RequireAuthorization();

        var group = app.MapGroup("/api/v1/roles").WithTags("Roles").RequireAuthorization();

        group.MapGet("/", async (HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("roles.View") && !access.HasPermission("users.Assign"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: roles.View");

            var roles = await mongo.Roles.Find(r => !r.IsArchived).SortBy(r => r.Name).ToListAsync(http.RequestAborted);
            var assignments = await mongo.UserAssignments.Find(FilterDefinition<UserAssignmentDocument>.Empty).ToListAsync(http.RequestAborted);
            return Results.Ok(roles.Select(r => new
            {
                r.Id, r.Code, r.Name, r.Description, r.IsSystem, r.IsPrivileged, r.Permissions, r.Version, r.CreatedAtUtc, r.UpdatedAtUtc,
                dataScope = r.NormalizedCode == PermissionCatalog.SuperAdminCode ? DataScopes.All : DataScopes.Normalize(r.DataScope),
                assignedUserCount = assignments.Count(a => a.RoleIds.Contains(r.Id))
            }));
        });

        group.MapPost("/", async (SaveRoleRequest req, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("roles.Create")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: roles.Create");

            var validPerms = (req.Permissions ?? []).Where(PermissionCatalog.ValidKeys.Contains).Distinct().ToList();
            var dataScope = DataScopes.Normalize(req.DataScope, DataScopes.Assigned);
            // Anti-escalation: non-Super-Admins cannot grant permissions or wider DataScope beyond their own authority
            if (!access.IsSuperAdmin && validPerms.Any(p => !access.HasPermission(p)))
                return HttpContextAccessExtensions.ForbiddenProblem("Cannot create a role granting permissions beyond your own authority.");
            if (!access.IsSuperAdmin && DataScopes.Rank(dataScope) > DataScopes.Rank(access.DataScope))
                return HttpContextAccessExtensions.ForbiddenProblem($"Cannot create a role with DataScope '{dataScope}' wider than your own '{access.DataScope}' scope.");

            var norm = req.Code.Trim().ToUpperInvariant().Replace(' ', '_');
            var role = new RoleDocument
            {
                Code = norm,
                NormalizedCode = norm,
                Name = req.Name.Trim(),
                Description = req.Description?.Trim() ?? "",
                IsSystem = false,
                IsPrivileged = validPerms.Any(p => p.StartsWith("users.") || p.StartsWith("roles.") || p.StartsWith("brokers.ManageCredentials")),
                DataScope = dataScope,
                Permissions = validPerms
            };

            try
            {
                await mongo.Roles.InsertOneAsync(role, cancellationToken: http.RequestAborted);
            }
            catch (MongoWriteException ex) when (ex.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                return Results.Problem(title: "Duplicate Role", detail: $"Role code '{norm}' already exists.", statusCode: 409);
            }

            await audit.LogAsync(access.UserId, access.Username, "RoleCreated", "Roles", "Success", "Role", role.Id, changes: new { role.Code, role.DataScope, role.Permissions });
            return Results.Created($"/api/v1/roles/{role.Id}", role);
        });

        group.MapPost("/{id}/clone", async (string id, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("roles.Create")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: roles.Create");

            var src = await mongo.Roles.Find(r => r.Id == id && !r.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (src is null) return HttpContextAccessExtensions.NotFoundProblem("Role not found.");
            var srcScope = src.NormalizedCode == PermissionCatalog.SuperAdminCode ? DataScopes.All : DataScopes.Normalize(src.DataScope);
            if (!access.IsSuperAdmin && src.Permissions.Any(p => !access.HasPermission(p)))
                return HttpContextAccessExtensions.ForbiddenProblem("Cannot clone a role with permissions beyond your own authority.");
            if (!access.IsSuperAdmin && DataScopes.Rank(srcScope) > DataScopes.Rank(access.DataScope))
                return HttpContextAccessExtensions.ForbiddenProblem("Cannot clone a role with a wider DataScope than your own.");

            var suffix = Guid.NewGuid().ToString("N")[..5].ToUpperInvariant();
            var clone = new RoleDocument
            {
                Code = $"{src.Code}_COPY_{suffix}",
                NormalizedCode = $"{src.NormalizedCode}_COPY_{suffix}",
                Name = $"{src.Name} (Copy)",
                Description = src.Description,
                IsSystem = false,
                IsPrivileged = src.IsPrivileged,
                DataScope = srcScope,
                Permissions = src.Permissions.ToList()
            };
            await mongo.Roles.InsertOneAsync(clone, cancellationToken: http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "RoleCloned", "Roles", "Success", "Role", clone.Id, summary: $"Cloned from {src.Code}");
            return Results.Created($"/api/v1/roles/{clone.Id}", clone);
        });

        group.MapPut("/{id}", async (string id, SaveRoleRequest req, HttpContext http, MongoContext mongo, ConnectionRegistry registry, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("roles.Edit")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: roles.Edit");

            var role = await mongo.Roles.Find(r => r.Id == id && !r.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (role is null) return HttpContextAccessExtensions.NotFoundProblem("Role not found.");
            if (role.NormalizedCode == PermissionCatalog.SuperAdminCode)
                return Results.Problem(title: "Protected Role", detail: "Super Admin built-in invariants cannot be restricted.", statusCode: 400);

            var validPerms = (req.Permissions ?? []).Where(PermissionCatalog.ValidKeys.Contains).Distinct().ToList();
            var dataScope = DataScopes.Normalize(req.DataScope, DataScopes.Normalize(role.DataScope));
            if (!access.IsSuperAdmin && validPerms.Any(p => !access.HasPermission(p)))
                return HttpContextAccessExtensions.ForbiddenProblem("Cannot grant permissions beyond your own authority.");
            if (!access.IsSuperAdmin && DataScopes.Rank(dataScope) > DataScopes.Rank(access.DataScope))
                return HttpContextAccessExtensions.ForbiddenProblem($"Cannot set DataScope '{dataScope}' wider than your own '{access.DataScope}' scope.");

            await mongo.Roles.UpdateOneAsync(
                r => r.Id == id,
                Builders<RoleDocument>.Update
                    .Set(r => r.Name, req.Name.Trim())
                    .Set(r => r.Description, req.Description?.Trim() ?? "")
                    .Set(r => r.DataScope, dataScope)
                    .Set(r => r.Permissions, validPerms)
                    .Set(r => r.UpdatedAtUtc, DateTime.UtcNow)
                    .Inc(r => r.Version, 1),
                cancellationToken: http.RequestAborted);

            // Evict live SignalR connections for users holding this role so reduced/expanded scope & rights apply immediately
            var affected = await mongo.UserAssignments.Find(a => a.RoleIds.Contains(id)).Project(a => a.UserId).ToListAsync();
            foreach (var uid in affected) registry.EvictUser(uid);

            await audit.LogAsync(access.UserId, access.Username, "RoleUpdated", "Roles", "Success", "Role", id, changes: new { req.Name, dataScope, validPerms });
            return Results.Ok(new { message = "Role updated." });
        });

        group.MapDelete("/{id}", async (string id, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("roles.Archive")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: roles.Archive");

            var role = await mongo.Roles.Find(r => r.Id == id && !r.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (role is null) return HttpContextAccessExtensions.NotFoundProblem("Role not found.");
            if (role.IsSystem || PermissionCatalog.IsProtectedSystemRole(role.NormalizedCode))
                return Results.Problem(title: "Protected Role", detail: "Built-in system roles cannot be archived.", statusCode: 400);

            var inUse = await mongo.UserAssignments.CountDocumentsAsync(a => a.RoleIds.Contains(id));
            if (inUse > 0)
                return Results.Problem(title: "Role In Use", detail: $"Cannot archive role because {inUse} user(s) are assigned to it. Reassign them first.", statusCode: 409);

            await mongo.Roles.UpdateOneAsync(r => r.Id == id, Builders<RoleDocument>.Update.Set(r => r.IsArchived, true));
            await audit.LogAsync(access.UserId, access.Username, "RoleArchived", "Roles", "Success", "Role", id);
            return Results.Ok(new { message = "Role archived." });
        });
    }

    private static void MapSitesAndTypes(IEndpointRouteBuilder app)
    {
        var sites = app.MapGroup("/api/v1/sites").WithTags("Sites").RequireAuthorization();

        static string? ValidateLatLng(double? lat, double? lng)
        {
            if (lat.HasValue != lng.HasValue)
                return "Provide both Latitude and Longitude together, or leave both blank.";
            if (lat.HasValue && (double.IsNaN(lat.Value) || double.IsInfinity(lat.Value) || lat.Value < -90 || lat.Value > 90))
                return "Latitude must be between -90 and 90.";
            if (lng.HasValue && (double.IsNaN(lng.Value) || double.IsInfinity(lng.Value) || lng.Value < -180 || lng.Value > 180))
                return "Longitude must be between -180 and 180.";
            return null;
        }

        sites.MapGet("/", async (HttpContext http, MongoContext mongo) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("sites.View")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: sites.View");

            var filter = Builders<SiteDocument>.Filter.Eq(s => s.IsArchived, false) & access.SiteScopeFilter();
            var items = await mongo.Sites.Find(filter).SortBy(s => s.Name).ToListAsync(http.RequestAborted);
            var devices = await mongo.Devices.Find(d => !d.IsArchived).Project(d => d.SiteId).ToListAsync(http.RequestAborted);
            var brokers = await mongo.Brokers.Find(b => !b.IsArchived).Project(b => b.SiteId).ToListAsync(http.RequestAborted);

            return Results.Ok(items.Select(s => new
            {
                s.Id,
                s.Code,
                s.Name,
                s.Location,
                s.Latitude,
                s.Longitude,
                s.Description,
                s.TimeZoneId,
                s.IsActive,
                s.Version,
                s.CreatedAtUtc,
                s.UpdatedAtUtc,
                deviceCount = devices.Count(sid => sid == s.Id),
                brokerCount = brokers.Count(sid => sid == s.Id)
            }));
        });

        sites.MapPost("/", async (SaveSiteRequest req, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("sites.Create")) return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: sites.Create");

            if (string.IsNullOrWhiteSpace(req.Code) || string.IsNullOrWhiteSpace(req.Name))
                return Results.Problem(title: "Validation Error", detail: "Site code and name are required.", statusCode: 400);

            var coordErr = ValidateLatLng(req.Latitude, req.Longitude);
            if (coordErr is not null)
                return Results.Problem(title: "Invalid Coordinates", detail: coordErr, statusCode: 400);

            var norm = req.Code.Trim().ToUpperInvariant().Replace(' ', '_');
            var site = new SiteDocument
            {
                Code = norm,
                NormalizedCode = norm,
                Name = req.Name.Trim(),
                Location = req.Location?.Trim(),
                Latitude = req.Latitude,
                Longitude = req.Longitude,
                Description = req.Description?.Trim(),
                TimeZoneId = string.IsNullOrWhiteSpace(req.TimeZoneId) ? "UTC" : req.TimeZoneId.Trim(),
                IsActive = req.IsActive
            };
            try
            {
                await mongo.Sites.InsertOneAsync(site, cancellationToken: http.RequestAborted);
            }
            catch (MongoWriteException ex) when (ex.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                return Results.Problem(title: "Duplicate Site", detail: $"Site code '{norm}' already exists.", statusCode: 409);
            }
            await audit.LogAsync(access.UserId, access.Username, "SiteCreated", "Sites", "Success", "Site", site.Id, site.Id,
                changes: new { site.Code, site.Name, site.Location, site.Latitude, site.Longitude });
            return Results.Created($"/api/v1/sites/{site.Id}", site);
        });

        sites.MapPut("/{id}", async (string id, SaveSiteRequest req, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("sites.Edit") || !access.CanAccessSite(id))
                return HttpContextAccessExtensions.ForbiddenProblem("Cannot edit this site.");

            if (string.IsNullOrWhiteSpace(req.Name))
                return Results.Problem(title: "Validation Error", detail: "Site name is required.", statusCode: 400);

            var coordErr = ValidateLatLng(req.Latitude, req.Longitude);
            if (coordErr is not null)
                return Results.Problem(title: "Invalid Coordinates", detail: coordErr, statusCode: 400);

            var res = await mongo.Sites.UpdateOneAsync(s => s.Id == id && !s.IsArchived,
                Builders<SiteDocument>.Update
                    .Set(s => s.Name, req.Name.Trim())
                    .Set(s => s.Location, req.Location?.Trim())
                    .Set(s => s.Latitude, req.Latitude)
                    .Set(s => s.Longitude, req.Longitude)
                    .Set(s => s.Description, req.Description?.Trim())
                    .Set(s => s.TimeZoneId, string.IsNullOrWhiteSpace(req.TimeZoneId) ? "UTC" : req.TimeZoneId.Trim())
                    .Set(s => s.IsActive, req.IsActive)
                    .Set(s => s.UpdatedAtUtc, DateTime.UtcNow)
                    .Inc(s => s.Version, 1),
                cancellationToken: http.RequestAborted);
            if (res.MatchedCount == 0) return HttpContextAccessExtensions.NotFoundProblem("Site not found.");

            await audit.LogAsync(access.UserId, access.Username, "SiteUpdated", "Sites", "Success", "Site", id, id,
                changes: new { req.Name, req.Location, req.Latitude, req.Longitude });
            return Results.Ok(new { message = "Site updated." });
        });

        sites.MapDelete("/{id}", async (string id, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("sites.Archive") || !access.CanAccessSite(id))
                return HttpContextAccessExtensions.ForbiddenProblem("Cannot delete this site.");

            var existing = await mongo.Sites.Find(s => s.Id == id && !s.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (existing is null) return HttpContextAccessExtensions.NotFoundProblem("Site not found.");

            var activeDevices = await mongo.Devices.CountDocumentsAsync(d => !d.IsArchived && d.SiteId == id, cancellationToken: http.RequestAborted);
            var activeBrokers = await mongo.Brokers.CountDocumentsAsync(b => !b.IsArchived && b.SiteId == id, cancellationToken: http.RequestAborted);
            if (activeDevices > 0 || activeBrokers > 0)
            {
                return Results.Problem(
                    title: "Site In Use",
                    detail: $"Cannot delete '{existing.Name}' because {activeDevices} active device(s) and {activeBrokers} active broker(s) belong to it. Reassign or archive them first.",
                    statusCode: 409);
            }

            await mongo.Sites.UpdateOneAsync(s => s.Id == id,
                Builders<SiteDocument>.Update
                    .Set(s => s.IsArchived, true)
                    .Set(s => s.IsActive, false)
                    .Set(s => s.UpdatedAtUtc, DateTime.UtcNow),
                cancellationToken: http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "SiteArchived", "Sites", "Success", "Site", id, id,
                summary: $"Deleted/archived site '{existing.Name}' ({existing.Code})");
            return Results.Ok(new { message = "Site deleted." });
        });

        var types = app.MapGroup("/api/v1/device-types").WithTags("DeviceTypes").RequireAuthorization();

        types.MapGet("/", async (HttpContext http, MongoContext mongo) =>
        {
            var items = await mongo.DeviceTypes.Find(t => !t.IsArchived).SortBy(t => t.Name).ToListAsync(http.RequestAborted);
            var devices = await mongo.Devices.Find(d => !d.IsArchived)
                .Project(d => new { d.DeviceTypeId, d.DeviceTypeName })
                .ToListAsync(http.RequestAborted);

            return Results.Ok(items.Select(t => new
            {
                t.Id,
                t.Code,
                t.Name,
                t.Description,
                t.Category,
                t.SupportsCommands,
                t.DefaultCommands,
                t.DefaultUnits,
                t.DefaultMappings,
                t.IsBuiltIn,
                t.Version,
                t.CreatedAtUtc,
                t.UpdatedAtUtc,
                assignedDeviceCount = devices.Count(d => d.DeviceTypeId == t.Id || (string.IsNullOrEmpty(d.DeviceTypeId) && string.Equals(d.DeviceTypeName, t.Name, StringComparison.OrdinalIgnoreCase)))
            }));
        });

        types.MapGet("/{id}", async (string id, HttpContext http, MongoContext mongo) =>
        {
            var t = await mongo.DeviceTypes.Find(x => x.Id == id && !x.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            return t is null ? HttpContextAccessExtensions.NotFoundProblem("Device type not found.") : Results.Ok(t);
        });

        types.MapPost("/", async (SaveDeviceTypeRequest req, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("sites.Create") && !access.HasPermission("devices.Create"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: sites.Create or devices.Create");

            if (string.IsNullOrWhiteSpace(req.Code) || string.IsNullOrWhiteSpace(req.Name))
                return Results.Problem(title: "Validation Error", detail: "Device type code and name are required.", statusCode: 400);

            var norm = req.Code.Trim().ToUpperInvariant().Replace(' ', '_').Replace('-', '_');
            var normalizedCommands = (req.DefaultCommands ?? [])
                .Where(c => !string.IsNullOrWhiteSpace(c))
                .Select(c => c.Trim().ToUpperInvariant())
                .Distinct()
                .ToList();

            var doc = new DeviceTypeDocument
            {
                Code = norm,
                NormalizedCode = norm,
                Name = req.Name.Trim(),
                Description = req.Description?.Trim(),
                Category = string.IsNullOrWhiteSpace(req.Category) ? "Custom" : req.Category.Trim(),
                SupportsCommands = req.SupportsCommands,
                DefaultCommands = req.SupportsCommands ? normalizedCommands : [],
                DefaultUnits = req.DefaultUnits ?? new(),
                DefaultMappings = req.DefaultMappings ?? new(),
                IsBuiltIn = false,
                CreatedAtUtc = DateTime.UtcNow,
                UpdatedAtUtc = DateTime.UtcNow
            };

            try
            {
                await mongo.DeviceTypes.InsertOneAsync(doc, cancellationToken: http.RequestAborted);
            }
            catch (MongoWriteException ex) when (ex.WriteError.Category == ServerErrorCategory.DuplicateKey)
            {
                return Results.Problem(title: "Duplicate Device Type", detail: $"Device type code '{norm}' already exists.", statusCode: 409);
            }

            await audit.LogAsync(access.UserId, access.Username, "DeviceTypeCreated", "Devices", "Success", "DeviceType", doc.Id,
                summary: $"Created dynamic device type '{doc.Name}' ({doc.Code})",
                changes: new { doc.Code, doc.Name, doc.Category, doc.SupportsCommands, doc.DefaultCommands });
            return Results.Created($"/api/v1/device-types/{doc.Id}", doc);
        });

        types.MapPut("/{id}", async (string id, SaveDeviceTypeRequest req, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("sites.Edit") && !access.HasPermission("devices.Edit"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: sites.Edit or devices.Edit");

            var existing = await mongo.DeviceTypes.Find(t => t.Id == id && !t.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (existing is null) return HttpContextAccessExtensions.NotFoundProblem("Device type not found.");
            if (string.IsNullOrWhiteSpace(req.Name))
                return Results.Problem(title: "Validation Error", detail: "Device type name is required.", statusCode: 400);

            var normalizedCommands = (req.DefaultCommands ?? [])
                .Where(c => !string.IsNullOrWhiteSpace(c))
                .Select(c => c.Trim().ToUpperInvariant())
                .Distinct()
                .ToList();

            var upd = Builders<DeviceTypeDocument>.Update
                .Set(t => t.Name, req.Name.Trim())
                .Set(t => t.Description, req.Description?.Trim())
                .Set(t => t.Category, string.IsNullOrWhiteSpace(req.Category) ? existing.Category : req.Category.Trim())
                .Set(t => t.SupportsCommands, req.SupportsCommands)
                .Set(t => t.DefaultCommands, req.SupportsCommands ? normalizedCommands : [])
                .Set(t => t.DefaultUnits, req.DefaultUnits ?? new())
                .Set(t => t.DefaultMappings, req.DefaultMappings ?? new())
                .Set(t => t.UpdatedAtUtc, DateTime.UtcNow)
                .Inc(t => t.Version, 1);

            await mongo.DeviceTypes.UpdateOneAsync(t => t.Id == id, upd, cancellationToken: http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "DeviceTypeUpdated", "Devices", "Success", "DeviceType", id,
                summary: $"Updated device type '{req.Name.Trim()}' ({existing.Code})",
                changes: new { req.Name, req.Category, req.SupportsCommands, normalizedCommands });
            return Results.Ok(new { message = "Device type updated." });
        });

        types.MapDelete("/{id}", async (string id, HttpContext http, MongoContext mongo, AuditService audit) =>
        {
            var access = http.GetAccessContext();
            if (!access.HasPermission("sites.Archive") && !access.HasPermission("devices.Archive"))
                return HttpContextAccessExtensions.ForbiddenProblem("Missing permission: sites.Archive or devices.Archive");

            var existing = await mongo.DeviceTypes.Find(t => t.Id == id && !t.IsArchived).FirstOrDefaultAsync(http.RequestAborted);
            if (existing is null) return HttpContextAccessExtensions.NotFoundProblem("Device type not found.");
            if (existing.IsBuiltIn)
                return Results.Problem(title: "Protected Device Type", detail: "Built-in device types cannot be archived (you can edit their defaults or create a new custom type).", statusCode: 400);

            var inUse = await mongo.Devices.CountDocumentsAsync(d =>
                !d.IsArchived && (d.DeviceTypeId == id || (string.IsNullOrEmpty(d.DeviceTypeId) && d.DeviceTypeName == existing.Name)),
                cancellationToken: http.RequestAborted);
            if (inUse > 0)
                return Results.Problem(title: "Device Type In Use", detail: $"Cannot archive '{existing.Name}' because {inUse} active device(s) use it.", statusCode: 409);

            await mongo.DeviceTypes.UpdateOneAsync(t => t.Id == id,
                Builders<DeviceTypeDocument>.Update.Set(t => t.IsArchived, true).Set(t => t.UpdatedAtUtc, DateTime.UtcNow),
                cancellationToken: http.RequestAborted);
            await audit.LogAsync(access.UserId, access.Username, "DeviceTypeArchived", "Devices", "Success", "DeviceType", id,
                summary: $"Archived device type '{existing.Name}' ({existing.Code})");
            return Results.Ok(new { message = "Device type archived." });
        });
    }
}

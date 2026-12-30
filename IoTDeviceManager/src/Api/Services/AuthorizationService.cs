using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Services;

public sealed class UserAccessContext
{
    public required string UserId { get; init; }
    public required string Username { get; init; }
    public required string DisplayName { get; init; }
    public required string Email { get; init; }
    public required bool MustChangePassword { get; init; }
    public required bool MfaEnabled { get; init; }
    public required string SessionId { get; init; }
    public required List<RoleDocument> Roles { get; init; }
    public required HashSet<string> Permissions { get; init; }
    public required HashSet<string> SiteIds { get; init; }
    public required HashSet<long> BrokerIds { get; init; }
    public required HashSet<long> DeviceIds { get; init; }
    public required bool AllResourcesScope { get; init; }

    public bool IsSuperAdmin => Roles.Any(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode && !r.IsArchived);
    public bool IsPrivileged => IsSuperAdmin || Roles.Any(r => r.IsPrivileged && !r.IsArchived);

    public bool HasPermission(string permissionKey) =>
        IsSuperAdmin || Permissions.Contains(permissionKey);

    public bool CanAccessSite(string? siteId)
    {
        if (IsSuperAdmin && AllResourcesScope) return true;
        if (string.IsNullOrEmpty(siteId)) return false; // Unassigned visible only to Super Admin
        return SiteIds.Contains(siteId);
    }

    public bool CanAccessDevice(DeviceDocument device)
    {
        if (IsSuperAdmin && AllResourcesScope) return true;
        // Direct device assignment always grants access to that specific device ONLY
        if (DeviceIds.Contains(device.Id)) return true;
        // Site assignment grants access to devices belonging to that site (never unassigned!)
        if (!string.IsNullOrEmpty(device.SiteId) && SiteIds.Contains(device.SiteId)) return true;
        return false;
    }

    /// <summary>
    /// Broker visibility: direct broker grant, site grant, or having at least one device on that broker.
    /// NOTE: Having a device grant on a broker MUST NOT expose unrelated devices on that same broker.
    /// </summary>
    public bool CanSeeBroker(MqttBrokerDocument broker, IEnumerable<long>? userAccessibleDeviceBrokerIds = null)
    {
        if (IsSuperAdmin && AllResourcesScope) return true;
        if (BrokerIds.Contains(broker.Id)) return true;
        if (!string.IsNullOrEmpty(broker.SiteId) && SiteIds.Contains(broker.SiteId)) return true;
        if (userAccessibleDeviceBrokerIds is not null && userAccessibleDeviceBrokerIds.Contains(broker.Id)) return true;
        return false;
    }

    public bool CanManageBroker(MqttBrokerDocument broker)
    {
        if (IsSuperAdmin && AllResourcesScope) return true;
        if (BrokerIds.Contains(broker.Id)) return true;
        if (!string.IsNullOrEmpty(broker.SiteId) && SiteIds.Contains(broker.SiteId)) return true;
        return false;
    }

    /// <summary>
    /// Evaluates MongoDB filter matching only devices visible to this user.
    /// Returns an impossible filter when the user has zero scope.
    /// </summary>
    public FilterDefinition<DeviceDocument> DeviceScopeFilter()
    {
        if (IsSuperAdmin && AllResourcesScope)
            return FilterDefinition<DeviceDocument>.Empty;

        var parts = new List<FilterDefinition<DeviceDocument>>();
        if (DeviceIds.Count > 0)
            parts.Add(Builders<DeviceDocument>.Filter.In(d => d.Id, DeviceIds));
        if (SiteIds.Count > 0)
            parts.Add(Builders<DeviceDocument>.Filter.In(d => d.SiteId, SiteIds));

        if (parts.Count == 0)
            return Builders<DeviceDocument>.Filter.Eq(d => d.Id, -1L);

        return Builders<DeviceDocument>.Filter.Or(parts);
    }

    public FilterDefinition<SiteDocument> SiteScopeFilter()
    {
        if (IsSuperAdmin && AllResourcesScope)
            return FilterDefinition<SiteDocument>.Empty;
        if (SiteIds.Count == 0)
            return Builders<SiteDocument>.Filter.Eq(s => s.Id, "__none__");
        return Builders<SiteDocument>.Filter.In(s => s.Id, SiteIds);
    }
}

public sealed class AccessControlService
{
    private readonly MongoContext _mongo;

    public AccessControlService(MongoContext mongo)
    {
        _mongo = mongo;
    }

    public async Task<UserAccessContext?> BuildContextAsync(string userId, string sessionId, CancellationToken ct = default)
    {
        var user = await _mongo.Users.Find(u => u.Id == userId && u.IsActive && !u.IsArchived).FirstOrDefaultAsync(ct);
        if (user is null) return null;

        var assignment = await _mongo.UserAssignments.Find(a => a.UserId == userId).FirstOrDefaultAsync(ct);
        var roleIds = assignment?.RoleIds ?? [];
        var roles = roleIds.Count > 0
            ? await _mongo.Roles.Find(r => roleIds.Contains(r.Id) && !r.IsArchived).ToListAsync(ct)
            : [];

        var perms = new HashSet<string>(StringComparer.Ordinal);
        foreach (var role in roles)
        {
            foreach (var p in role.Permissions)
                perms.Add(p);
        }

        var isSuper = roles.Any(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode);

        return new UserAccessContext
        {
            UserId = user.Id,
            Username = user.Username,
            DisplayName = user.DisplayName,
            Email = user.Email,
            MustChangePassword = user.MustChangePassword,
            MfaEnabled = user.MfaEnabled,
            SessionId = sessionId,
            Roles = roles,
            Permissions = perms,
            SiteIds = (assignment?.SiteIds ?? []).ToHashSet(StringComparer.Ordinal),
            BrokerIds = (assignment?.BrokerIds ?? []).ToHashSet(),
            DeviceIds = (assignment?.DeviceIds ?? []).ToHashSet(),
            AllResourcesScope = isSuper || (assignment?.AllResourcesScope ?? false && isSuper)
        };
    }

    public async Task<int> CountActiveSuperAdminsAsync(string? excludeUserId = null, CancellationToken ct = default)
    {
        var superRole = await _mongo.Roles.Find(r => r.NormalizedCode == PermissionCatalog.SuperAdminCode && !r.IsArchived).FirstOrDefaultAsync(ct);
        if (superRole is null) return 0;

        var assignments = await _mongo.UserAssignments.Find(a => a.RoleIds.Contains(superRole.Id)).ToListAsync(ct);
        var userIds = assignments.Select(a => a.UserId).Where(id => id != excludeUserId).Distinct().ToList();
        if (userIds.Count == 0) return 0;

        return (int)await _mongo.Users.CountDocumentsAsync(
            u => userIds.Contains(u.Id) && u.IsActive && !u.IsArchived, cancellationToken: ct);
    }

    public async Task<List<long>> GetAccessibleDeviceIdsAsync(UserAccessContext ctx, CancellationToken ct = default)
    {
        if (ctx.IsSuperAdmin && ctx.AllResourcesScope)
        {
            return await _mongo.Devices.Find(d => !d.IsArchived).Project(d => d.Id).ToListAsync(ct);
        }

        var filter = Builders<DeviceDocument>.Filter.And(
            Builders<DeviceDocument>.Filter.Eq(d => d.IsArchived, false),
            ctx.DeviceScopeFilter());

        return await _mongo.Devices.Find(filter).Project(d => d.Id).ToListAsync(ct);
    }

    /// <summary>
    /// Ensures a non-Super-Admin cannot grant permissions, roles, sites, brokers, or devices beyond their own authority.
    /// </summary>
    public (bool Allowed, string? Error) ValidateDelegation(
        UserAccessContext actor,
        IEnumerable<RoleDocument> targetRoles,
        IEnumerable<string> siteIds,
        IEnumerable<long> brokerIds,
        IEnumerable<long> deviceIds,
        IEnumerable<DeviceDocument> resolvedDevices)
    {
        if (actor.IsSuperAdmin)
            return (true, null);

        foreach (var r in targetRoles)
        {
            if (r.NormalizedCode == PermissionCatalog.SuperAdminCode)
                return (false, "Only a Super Admin can assign the Super Admin role.");
            if (r.Permissions.Any(p => !actor.HasPermission(p)))
                return (false, $"Cannot assign role '{r.Name}' because it grants permissions beyond your own authority.");
        }

        foreach (var s in siteIds)
        {
            if (!actor.CanAccessSite(s))
                return (false, "Cannot assign a site outside your own scope.");
        }

        foreach (var b in brokerIds)
        {
            if (!actor.BrokerIds.Contains(b))
                return (false, "Cannot assign a broker outside your own scope.");
        }

        var devMap = resolvedDevices.ToDictionary(d => d.Id);
        foreach (var did in deviceIds)
        {
            if (!devMap.TryGetValue(did, out var d) || !actor.CanAccessDevice(d))
                return (false, $"Cannot assign device ID {did} outside your own scope.");
        }

        return (true, null);
    }
}

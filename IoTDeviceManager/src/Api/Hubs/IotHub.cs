using System.Security.Claims;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using IoTDeviceManager.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Hubs;

[Authorize]
public sealed class IotHub : Hub
{
    private readonly MongoContext _mongo;
    private readonly AccessControlService _acl;
    private readonly ConnectionRegistry _registry;

    public IotHub(MongoContext mongo, AccessControlService acl, ConnectionRegistry registry)
    {
        _mongo = mongo;
        _acl = acl;
        _registry = registry;
    }

    public override async Task OnConnectedAsync()
    {
        var userId = Context.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        var sessionId = Context.User?.FindFirstValue("sid");
        if (string.IsNullOrEmpty(userId) || string.IsNullOrEmpty(sessionId))
        {
            Context.Abort();
            return;
        }

        var access = await _acl.BuildContextAsync(userId, sessionId, Context.ConnectionAborted);
        if (access is null)
        {
            Context.Abort();
            return;
        }

        _registry.Register(Context.ConnectionId, userId, sessionId, () => Context.Abort());

        // Automatically subscribe only to authorized device/site groups
        var deviceIds = await _acl.GetAccessibleDeviceIdsAsync(access, Context.ConnectionAborted);
        foreach (var did in deviceIds)
            await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Device(did));

        if (access.IsSuperAdmin && access.AllResourcesScope)
            await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.SuperAdmin);
        else
        {
            foreach (var sid in access.SiteIds)
                await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Site(sid));
        }

        await base.OnConnectedAsync();
    }

    public override Task OnDisconnectedAsync(Exception? exception)
    {
        _registry.Unregister(Context.ConnectionId);
        return base.OnDisconnectedAsync(exception);
    }

    public async Task SubscribeDevice(long deviceId)
    {
        var access = await GetCurrentAccessAsync();
        if (access is null || !access.HasPermission("devices.View"))
            throw new HubException("Forbidden");

        var device = await _mongo.Devices.Find(d => d.Id == deviceId && !d.IsArchived).FirstOrDefaultAsync();
        if (device is null || !access.CanAccessDevice(device))
            throw new HubException("Forbidden");

        await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.Device(deviceId));
    }

    public async Task UnsubscribeDevice(long deviceId)
    {
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupNames.Device(deviceId));
    }

    public async Task SubscribeBrokerConsole(long brokerId)
    {
        var access = await GetCurrentAccessAsync();
        if (access is null || !access.HasPermission("mqtt_console.View"))
            throw new HubException("Forbidden");

        var broker = await _mongo.Brokers.Find(b => b.Id == brokerId && !b.IsArchived).FirstOrDefaultAsync();
        if (broker is null || !access.CanManageBroker(broker))
            throw new HubException("Forbidden");

        await Groups.AddToGroupAsync(Context.ConnectionId, GroupNames.BrokerConsole(brokerId));
    }

    public async Task UnsubscribeBrokerConsole(long brokerId)
    {
        await Groups.RemoveFromGroupAsync(Context.ConnectionId, GroupNames.BrokerConsole(brokerId));
    }

    private async Task<UserAccessContext?> GetCurrentAccessAsync()
    {
        var userId = Context.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        var sessionId = Context.User?.FindFirstValue("sid");
        if (string.IsNullOrEmpty(userId) || string.IsNullOrEmpty(sessionId)) return null;
        return await _acl.BuildContextAsync(userId, sessionId, Context.ConnectionAborted);
    }
}

public static class GroupNames
{
    public const string SuperAdmin = "role:superadmin";
    public static string Device(long deviceId) => $"device:{deviceId}";
    public static string Site(string siteId) => $"site:{siteId}";
    public static string BrokerConsole(long brokerId) => $"console:broker:{brokerId}";
}

/// <summary>
/// Dispatches real-time events strictly to authorized SignalR groups — never broadcasts globally.
/// </summary>
public sealed class HubEventDispatcher
{
    private readonly IHubContext<IotHub> _hub;

    public HubEventDispatcher(IHubContext<IotHub> hub)
    {
        _hub = hub;
    }

    public Task SendDeviceTelemetryAsync(long deviceId, object payload, CancellationToken ct = default) =>
        _hub.Clients.Group(GroupNames.Device(deviceId)).SendAsync("telemetryUpdated", payload, ct);

    public Task SendDeviceStatusAsync(long deviceId, object payload, CancellationToken ct = default) =>
        _hub.Clients.Group(GroupNames.Device(deviceId)).SendAsync("deviceStatusUpdated", payload, ct);

    public Task SendCommandUpdateAsync(long deviceId, object payload, CancellationToken ct = default) =>
        _hub.Clients.Group(GroupNames.Device(deviceId)).SendAsync("commandUpdated", payload, ct);

    public Task SendAlertAsync(long deviceId, object payload, CancellationToken ct = default) =>
        _hub.Clients.Group(GroupNames.Device(deviceId)).SendAsync("alertRaised", payload, ct);

    public Task SendConsoleMessageAsync(long brokerId, object payload, CancellationToken ct = default) =>
        _hub.Clients.Group(GroupNames.BrokerConsole(brokerId)).SendAsync("consoleMessage", payload, ct);

    public Task SendBrokerStatusAsync(string? siteId, object payload, CancellationToken ct = default)
    {
        var tasks = new List<Task>
        {
            _hub.Clients.Group(GroupNames.SuperAdmin).SendAsync("brokerStatusUpdated", payload, ct)
        };
        if (!string.IsNullOrEmpty(siteId))
            tasks.Add(_hub.Clients.Group(GroupNames.Site(siteId)).SendAsync("brokerStatusUpdated", payload, ct));
        return Task.WhenAll(tasks);
    }
}

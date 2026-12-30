using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text.Encodings.Web;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Models;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Options;
using MongoDB.Driver;

namespace IoTDeviceManager.Api.Services;

public static class AuthConstants
{
    public const string SchemeName = "SessionCookie";
    public const string SessionCookieName = "iotdm_session";
    public const string CsrfCookieName = "iotdm_csrf";
    public const string CsrfHeaderName = "X-CSRF-Token";
    public const string AccessContextItemKey = "IoTDeviceManager.AccessContext";
}

/// <summary>
/// Tracks active SignalR connection IDs per user/session so access revocation, disable,
/// role change, or assignment change disconnects live subscriptions immediately.
/// </summary>
public sealed class ConnectionRegistry
{
    private readonly ConcurrentDictionary<string, HashSet<string>> _byUser = new();
    private readonly ConcurrentDictionary<string, HashSet<string>> _bySession = new();
    private readonly ConcurrentDictionary<string, (string UserId, string SessionId, Action Abort)> _connections = new();
    private readonly object _lock = new();

    public void Register(string connectionId, string userId, string sessionId, Action abort)
    {
        lock (_lock)
        {
            _connections[connectionId] = (userId, sessionId, abort);
            if (!_byUser.TryGetValue(userId, out var uSet))
                _byUser[userId] = uSet = [];
            uSet.Add(connectionId);

            if (!_bySession.TryGetValue(sessionId, out var sSet))
                _bySession[sessionId] = sSet = [];
            sSet.Add(connectionId);
        }
    }

    public void Unregister(string connectionId)
    {
        lock (_lock)
        {
            if (!_connections.TryRemove(connectionId, out var info)) return;
            if (_byUser.TryGetValue(info.UserId, out var uSet))
            {
                uSet.Remove(connectionId);
                if (uSet.Count == 0) _byUser.TryRemove(info.UserId, out _);
            }
            if (_bySession.TryGetValue(info.SessionId, out var sSet))
            {
                sSet.Remove(connectionId);
                if (sSet.Count == 0) _bySession.TryRemove(info.SessionId, out _);
            }
        }
    }

    public int EvictUser(string userId)
    {
        List<Action> aborts = [];
        lock (_lock)
        {
            if (_byUser.TryGetValue(userId, out var uSet))
            {
                foreach (var cid in uSet.ToList())
                {
                    if (_connections.TryGetValue(cid, out var info))
                        aborts.Add(info.Abort);
                }
            }
        }
        foreach (var abort in aborts)
        {
            try { abort(); } catch { /* ignore */ }
        }
        return aborts.Count;
    }

    public int EvictSession(string sessionId)
    {
        List<Action> aborts = [];
        lock (_lock)
        {
            if (_bySession.TryGetValue(sessionId, out var sSet))
            {
                foreach (var cid in sSet.ToList())
                {
                    if (_connections.TryGetValue(cid, out var info))
                        aborts.Add(info.Abort);
                }
            }
        }
        foreach (var abort in aborts)
        {
            try { abort(); } catch { /* ignore */ }
        }
        return aborts.Count;
    }
}

public sealed class SessionAuthHandler : AuthenticationHandler<AuthenticationSchemeOptions>
{
    private readonly MongoContext _mongo;
    private readonly AccessControlService _acl;

    public SessionAuthHandler(
        IOptionsMonitor<AuthenticationSchemeOptions> options,
        ILoggerFactory logger,
        UrlEncoder encoder,
        MongoContext mongo,
        AccessControlService acl)
        : base(options, logger, encoder)
    {
        _mongo = mongo;
        _acl = acl;
    }

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (!Request.Cookies.TryGetValue(AuthConstants.SessionCookieName, out var rawToken) ||
            string.IsNullOrWhiteSpace(rawToken))
        {
            return AuthenticateResult.NoResult();
        }

        var tokenHash = PasswordHasher.Sha256Hex(rawToken);
        var now = DateTime.UtcNow;

        SessionDocument? session;
        try
        {
            session = await _mongo.Sessions
                .Find(s => s.TokenHash == tokenHash && !s.IsRevoked && s.ExpiresAtUtc > now)
                .FirstOrDefaultAsync(Context.RequestAborted);
        }
        catch
        {
            return AuthenticateResult.Fail("Session store unavailable.");
        }

        if (session is null)
            return AuthenticateResult.Fail("Invalid or expired session.");

        var user = await _mongo.Users
            .Find(u => u.Id == session.UserId && u.IsActive && !u.IsArchived)
            .FirstOrDefaultAsync(Context.RequestAborted);

        if (user is null || user.SecurityStampVersion != session.SecurityStampVersion)
            return AuthenticateResult.Fail("Session revoked.");

        // Enforce CSRF double-submit check on unsafe HTTP methods for API endpoints (skip auth/login/reset/SignalR negotiate)
        var method = Request.Method;
        var path = Request.Path.Value ?? "";
        var isUnsafe = HttpMethods.IsPost(method) || HttpMethods.IsPut(method) ||
                       HttpMethods.IsPatch(method) || HttpMethods.IsDelete(method);
        var skipCsrf = path.StartsWith("/api/v1/auth/login", StringComparison.OrdinalIgnoreCase) ||
                       path.StartsWith("/api/v1/auth/forgot-password", StringComparison.OrdinalIgnoreCase) ||
                       path.StartsWith("/api/v1/auth/reset-password", StringComparison.OrdinalIgnoreCase) ||
                       path.StartsWith("/hubs/", StringComparison.OrdinalIgnoreCase);

        if (isUnsafe && !skipCsrf && path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase))
        {
            var csrfHeader = Request.Headers[AuthConstants.CsrfHeaderName].FirstOrDefault();
            if (string.IsNullOrWhiteSpace(csrfHeader) ||
                PasswordHasher.Sha256Hex(csrfHeader) != session.CsrfTokenHash)
            {
                return AuthenticateResult.Fail("CSRF token missing or invalid.");
            }
        }

        var access = await _acl.BuildContextAsync(user.Id, session.Id, Context.RequestAborted);
        if (access is null)
            return AuthenticateResult.Fail("User inactive.");

        Context.Items[AuthConstants.AccessContextItemKey] = access;

        // Touch session last seen opportunistically (at most once per minute)
        if ((now - session.LastSeenAtUtc).TotalSeconds > 60)
        {
            _ = _mongo.Sessions.UpdateOneAsync(
                s => s.Id == session.Id,
                Builders<SessionDocument>.Update.Set(s => s.LastSeenAtUtc, now),
                cancellationToken: CancellationToken.None);
        }

        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, user.Id),
            new(ClaimTypes.Name, user.Username),
            new(ClaimTypes.Email, user.Email),
            new("sid", session.Id)
        };
        foreach (var r in access.Roles)
            claims.Add(new Claim(ClaimTypes.Role, r.Code));

        var identity = new ClaimsIdentity(claims, Scheme.Name);
        var principal = new ClaimsPrincipal(identity);
        return AuthenticateResult.Success(new AuthenticationTicket(principal, Scheme.Name));
    }
}

public static class HttpContextAccessExtensions
{
    public static UserAccessContext GetAccessContext(this HttpContext ctx)
    {
        if (ctx.Items.TryGetValue(AuthConstants.AccessContextItemKey, out var obj) && obj is UserAccessContext access)
            return access;
        throw new UnauthorizedAccessException("Authenticated access context missing.");
    }

    public static UserAccessContext? TryGetAccessContext(this HttpContext ctx) =>
        ctx.Items.TryGetValue(AuthConstants.AccessContextItemKey, out var obj) ? obj as UserAccessContext : null;

    public static IResult ForbiddenProblem(string detail) =>
        Results.Problem(
            title: "Forbidden",
            detail: detail,
            statusCode: StatusCodes.Status403Forbidden);

    public static IResult NotFoundProblem(string detail) =>
        Results.Problem(
            title: "Not Found",
            detail: detail,
            statusCode: StatusCodes.Status404NotFound);
}

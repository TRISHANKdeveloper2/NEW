using System.Threading.RateLimiting;
using IoTDeviceManager.Api.Endpoints;
using IoTDeviceManager.Api.Hubs;
using IoTDeviceManager.Api.Infrastructure;
using IoTDeviceManager.Api.Services;
using Microsoft.AspNetCore.Authentication;
using Microsoft.AspNetCore.DataProtection;
using Microsoft.AspNetCore.HttpOverrides;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.AspNetCore.StaticFiles;
using Scalar.AspNetCore;

// ------------------------------------------------------------------
// 1. Explicit CLI mode (preflight / init / bootstrap-admin / migrate)
//    Runs BEFORE web host startup so preflight has ZERO side effects.
// ------------------------------------------------------------------
var cliVerbs = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
{
    "preflight", "init", "bootstrap-admin", "migrate", "generate-key"
};
if (args.Length > 0 && cliVerbs.Contains(args[0]))
{
    var cliConfig = new ConfigurationBuilder()
        .SetBasePath(Directory.GetCurrentDirectory())
        .AddJsonFile("appsettings.json", optional: true)
        .AddJsonFile($"appsettings.{Environment.GetEnvironmentVariable("ASPNETCORE_ENVIRONMENT") ?? "Production"}.json", optional: true)
        .AddEnvironmentVariables()
        .Build();
    return await CliCommands.RunAsync(args, cliConfig);
}

var builder = WebApplication.CreateBuilder(args);

// Bind Kestrel on 0.0.0.0 using Render's PORT at runtime
var portEnv = Environment.GetEnvironmentVariable("PORT");
if (int.TryParse(portEnv, out var renderPort) && renderPort > 0)
{
    builder.WebHost.ConfigureKestrel(k => k.ListenAnyIP(renderPort));
}

// Strongly-typed options
builder.Services.Configure<MongoOptions>(builder.Configuration.GetSection(MongoOptions.Section));
builder.Services.Configure<AppModeOptions>(builder.Configuration.GetSection(AppModeOptions.Section));
builder.Services.Configure<MqttOptions>(builder.Configuration.GetSection(MqttOptions.Section));
builder.Services.Configure<SimulatorsOptions>(builder.Configuration.GetSection(SimulatorsOptions.Section));
builder.Services.Configure<SafetyOptions>(builder.Configuration.GetSection(SafetyOptions.Section));
builder.Services.Configure<SecurityOptions>(builder.Configuration.GetSection(SecurityOptions.Section));
builder.Services.Configure<LimitsOptions>(builder.Configuration.GetSection(LimitsOptions.Section));
builder.Services.Configure<RetentionOptions>(builder.Configuration.GetSection(RetentionOptions.Section));
builder.Services.Configure<SmtpOptions>(builder.Configuration.GetSection(SmtpOptions.Section));
builder.Services.Configure<OpenApiOptions>(builder.Configuration.GetSection(OpenApiOptions.Section));

// Core services
builder.Services.AddSingleton<MongoContext>();
builder.Services.AddSingleton<SecretProtector>();
builder.Services.AddSingleton<DestinationGuard>();
builder.Services.AddSingleton<AccessControlService>();
builder.Services.AddSingleton<AuditService>();
builder.Services.AddSingleton<ConnectionRegistry>();
builder.Services.AddSingleton<HubEventDispatcher>();
builder.Services.AddSingleton<TelemetryProcessor>();
builder.Services.AddSingleton<RuntimeSettingsService>();

builder.Services.Configure<HostOptions>(opts =>
{
    // A transient MongoDB/MQTT blip in a background worker must NEVER kill the web server (causes 502s).
    opts.BackgroundServiceExceptionBehavior = BackgroundServiceExceptionBehavior.Ignore;
    opts.ShutdownTimeout = TimeSpan.FromSeconds(8);
});

builder.Services.AddSingleton<MqttWorkerService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<MqttWorkerService>());

builder.Services.AddSingleton<SimulatorService>();
builder.Services.AddHostedService(sp => sp.GetRequiredService<SimulatorService>());

// Authentication & authorization (deny by default)
builder.Services.AddAuthentication(AuthConstants.SchemeName)
    .AddScheme<AuthenticationSchemeOptions, SessionAuthHandler>(AuthConstants.SchemeName, _ => { });
builder.Services.AddAuthorization();

// Data Protection (ephemeral-safe application name)
builder.Services.AddDataProtection().SetApplicationName("IoTDeviceManager");

// ProblemDetails & OpenAPI
builder.Services.AddProblemDetails();
builder.Services.AddOpenApi("v1");

// SignalR
builder.Services.AddSignalR(o =>
{
    o.EnableDetailedErrors = builder.Environment.IsDevelopment();
    o.MaximumReceiveMessageSize = 64 * 1024;
});

// Rate limiting (protects login & password reset endpoints)
builder.Services.AddRateLimiter(opts =>
{
    opts.RejectionStatusCode = StatusCodes.Status429TooManyRequests;
    opts.AddFixedWindowLimiter("auth", o =>
    {
        o.Window = TimeSpan.FromMinutes(1);
        o.PermitLimit = 20;
        o.QueueLimit = 0;
    });
    opts.GlobalLimiter = PartitionedRateLimiter.Create<HttpContext, string>(ctx =>
        RateLimitPartition.GetFixedWindowLimiter(
            ctx.Connection.RemoteIpAddress?.ToString() ?? "global",
            _ => new FixedWindowRateLimiterOptions { Window = TimeSpan.FromMinutes(1), PermitLimit = 300, QueueLimit = 0 }));
});

// CORS (only for explicitly configured origins — single-origin production needs none)
var allowedOriginsRaw = builder.Configuration["App:AllowedOrigins"] ?? "";
var allowedOrigins = allowedOriginsRaw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
builder.Services.AddCors(opts =>
{
    opts.AddPolicy("ConfiguredOrigins", p =>
    {
        if (allowedOrigins.Length > 0)
            p.WithOrigins(allowedOrigins).AllowAnyHeader().AllowAnyMethod().AllowCredentials();
    });
});

// Forwarded headers for Render TLS reverse proxy
builder.Services.Configure<ForwardedHeadersOptions>(opts =>
{
    opts.ForwardedHeaders = ForwardedHeaders.XForwardedFor | ForwardedHeaders.XForwardedProto;
    opts.KnownIPNetworks.Clear();
    opts.KnownProxies.Clear();
});

var app = builder.Build();

app.UseForwardedHeaders();
app.UseExceptionHandler();

// Security headers
app.Use(async (ctx, next) =>
{
    ctx.Response.Headers["X-Content-Type-Options"] = "nosniff";
    ctx.Response.Headers["X-Frame-Options"] = "DENY";
    ctx.Response.Headers["Referrer-Policy"] = "strict-origin-when-cross-origin";
    await next();
});

if (allowedOrigins.Length > 0)
    app.UseCors("ConfiguredOrigins");

app.UseRateLimiter();
app.UseAuthentication();
app.UseAuthorization();

// Optional OpenAPI / Scalar documentation (AdminOnly / DevOnly / Off)
var openApiMode = (builder.Configuration["OpenApi:Mode"] ?? "Off").ToLowerInvariant();
if (openApiMode == "devonly" && app.Environment.IsDevelopment())
{
    app.MapOpenApi("/openapi/v1.json");
    app.MapScalarApiReference("/docs/api");
}
else if (openApiMode == "adminonly")
{
    app.Use(async (ctx, next) =>
    {
        if (ctx.Request.Path.StartsWithSegments("/openapi") || ctx.Request.Path.StartsWithSegments("/docs/api"))
        {
            var access = ctx.TryGetAccessContext();
            if (access is null || (!access.IsSuperAdmin && !access.HasPermission("settings.View")))
            {
                ctx.Response.StatusCode = StatusCodes.Status403Forbidden;
                await ctx.Response.WriteAsJsonAsync(new { title = "Forbidden", detail = "OpenAPI documentation is restricted to administrators." });
                return;
            }
        }
        await next();
    });
    app.MapOpenApi("/openapi/v1.json");
    app.MapScalarApiReference("/docs/api");
}

// REST API endpoints & SignalR Hub
app.MapAuthEndpoints();
app.MapAdminEndpoints();
app.MapBrokerAndDeviceEndpoints();
app.MapOperationsEndpoints();
app.MapHub<IotHub>("/hubs/iot");

// Serve built React SPA from wwwroot
var contentTypes = new FileExtensionContentTypeProvider();
app.UseDefaultFiles();
app.UseStaticFiles(new StaticFileOptions { ContentTypeProvider = contentTypes });

// Never route failed /api/* or /hubs/* or /health/* requests to index.html!
app.MapFallback(async ctx =>
{
    var p = ctx.Request.Path.Value ?? "";
    if (p.StartsWith("/api/", StringComparison.OrdinalIgnoreCase) ||
        p.StartsWith("/hubs/", StringComparison.OrdinalIgnoreCase) ||
        p.StartsWith("/health/", StringComparison.OrdinalIgnoreCase))
    {
        ctx.Response.StatusCode = StatusCodes.Status404NotFound;
        ctx.Response.ContentType = "application/problem+json";
        await ctx.Response.WriteAsJsonAsync(new
        {
            type = "about:blank",
            title = "Not Found",
            status = 404,
            detail = $"Endpoint '{p}' was not found."
        });
        return;
    }

    var indexPath = Path.Combine(app.Environment.WebRootPath ?? Path.Combine(Directory.GetCurrentDirectory(), "wwwroot"), "index.html");
    if (File.Exists(indexPath))
    {
        ctx.Response.ContentType = "text/html; charset=utf-8";
        await ctx.Response.SendFileAsync(indexPath);
    }
    else
    {
        ctx.Response.StatusCode = StatusCodes.Status200OK;
        await ctx.Response.WriteAsync("IoTDeviceManager API is running. Build src/Web to serve the SPA from wwwroot.");
    }
});

app.Run();
return 0;

public partial class Program { }

using Microsoft.AspNetCore.Rewrite;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Data.Sqlite;
using SimuciokasUK.Helpers;
using SimuciokasUK.Repositories;
using System.Data;

var builder = WebApplication.CreateBuilder(args);

if (!builder.Environment.IsDevelopment())
{
    builder.Logging.ClearProviders();
    builder.Logging.AddJsonConsole(options =>
    {
        options.IncludeScopes = true;
        options.UseUtcTimestamp = true;
    });
}

// Don't advertise the server software.
builder.WebHost.ConfigureKestrel(options => options.AddServerHeader = false);

builder.Services.AddRazorPages();
builder.Services.AddHealthChecks();
builder.Services.AddScoped<FeedbackRepository>();
builder.Services.AddScoped<SuggestionRepository>();
builder.Services.AddSingleton<MapTiles>();
builder.Services.Configure<UploadOptions>(builder.Configuration.GetSection("Upload"));
builder.Services.Configure<TurnstileOptions>(builder.Configuration.GetSection("Turnstile"));

// One verifier; it short-circuits to `true` when Turnstile.Enabled=false. This
// avoids the startup branch needing a process restart when the flag is toggled
// at runtime via IOptionsMonitor.
builder.Services.AddHttpClient<ITurnstileVerifier, TurnstileVerifier>();

builder.Services.AddScoped<IDbConnection>(sp =>
    new SqliteConnection(builder.Configuration.GetConnectionString("DefaultConnection")
        ?? "Data Source=app.db"));

var app = builder.Build();

if (!app.Environment.IsDevelopment())
{
    app.UseExceptionHandler("/Error");
    app.UseHsts();
}

// Route non-2xx responses (404 in particular) through the Error razor page,
// preserving the original status code. The page reads `{code}` from the URL
// segment to swap copy between "not found" and the generic error message.
app.UseStatusCodePagesWithReExecute("/Error/{0}");

// TLS terminates at nginx/cloudflared upstream; Kestrel listens HTTP only, so
// app.UseHttpsRedirection() would just log "Failed to determine the https port".
app.UseSecurityHeaders();
app.UseStaticFiles(new StaticFileOptions
{
    // .NET doesn't know AVIF and answers 404 for file types it doesn't know.
    ContentTypeProvider = new FileExtensionContentTypeProvider { Mappings = { [".avif"] = "image/avif" } },
    OnPrepareResponse = StaticFileAliasExtensions.SetCacheControl,
});

var provider = new FileExtensionContentTypeProvider();
provider.Mappings[".zip"] = "application/x-msdownload";
provider.Mappings[".json"] = "application/json";
provider.Mappings[".webp"] = "image/webp";
provider.Mappings[".svg"] = "image/svg+xml";

// Order matters: register parent aliases before more-specific children so the
// child mounts act as fallbacks when the broader physical root doesn't contain
// the requested path.
var aliases = new (string RequestPath, string PhysicalRelativePath)[]
{
    ("/Data",                 "wwwroot/databases"),
    ("/MapImages",            "wwwroot/img/maps"),
    ("/Icons",                "wwwroot/img/icons"),
    ("/Map",                  "wwwroot"),
    ("/Map/Icons",            "wwwroot/img/icons"),
    ("/Map/Data",             "wwwroot/databases"),
};
foreach (var (requestPath, physicalPath) in aliases)
{
    var absolute = Path.Combine(app.Environment.ContentRootPath, physicalPath);
    if (Directory.Exists(absolute))
        app.UseStaticFileAlias(requestPath, absolute, provider);
}
app.Services.GetRequiredService<MapTiles>().Map(app);

// /MapNoOverlay is the old URL of /Map?overlay=false. 302 rather than 301,
// which browsers cache for good. Browsers keep the #/x/y/z coordinates across
// the redirect.
var rewriteOptions = new RewriteOptions()
    .AddRedirect(@"^Minescape/MapNoOverlay/?$", "Map?overlay=false", 301)
    .AddRedirect(@"^MapNoOverlay/?$", "Map?overlay=false", 302)
    .AddRedirect(@"^Minescape/Map/?$", "Map", 301);

app.UseRewriter(rewriteOptions);
app.UseRouting();
app.UseRequestScopeLogging();

using (var scope = app.Services.CreateScope())
{
    var connection = scope.ServiceProvider.GetRequiredService<IDbConnection>();
    SchemaMigrator.Run(connection);
}

app.MapHealthChecks("/healthz");
app.MapCspReportEndpoint();
app.MapSuggestionEndpoints();
app.MapFeedbackEndpoints();
app.MapRazorPages();
app.Run();

public partial class Program { }

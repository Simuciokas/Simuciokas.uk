using System.Globalization;
using Microsoft.AspNetCore.Diagnostics;
using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;

namespace SimuciokasUK.Helpers
{
    /// <summary>
    /// The site's own copies of the map's tiles, as AVIF, in map-tiles/ in the app
    /// folder. They exist only on the server, like uploads/. Each copy has a folder
    /// named after the day it was made (yyyy-MM-dd). The map shows the newest; the
    /// older ones stay as a history of the map. Without any, or in a browser that can't
    /// show AVIF (init-map.js), the map loads its tiles from the original host,
    /// map.minescape.net.
    /// </summary>
    public sealed class MapTiles
    {
        private const string RequestPath = "/map-tiles";
        private readonly string _root;

        public MapTiles(IWebHostEnvironment environment)
        {
            _root = Path.Combine(environment.ContentRootPath, "map-tiles");
        }

        /// <summary>
        /// The newest copy's URL ("/map-tiles/2026-01-31"), or null without one.
        /// Looked up each time, so a new copy shows without a restart.
        /// </summary>
        public string? Url
        {
            get
            {
                if (!Directory.Exists(_root)) return null;

                var newest = Directory.EnumerateDirectories(_root)
                    .Select(Path.GetFileName)
                    .Where(name => DateOnly.TryParseExact(name, "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
                    .Max(StringComparer.Ordinal);
                return newest == null ? null : $"{RequestPath}/{newest}";
            }
        }

        public void Map(IApplicationBuilder app)
        {
            if (!Directory.Exists(_root)) return;

            app.Map(RequestPath, tiles =>
            {
                tiles.UseStaticFiles(new StaticFileOptions
                {
                    FileProvider = new PhysicalFileProvider(_root),
                    // Not one of the file types ASP.NET knows and serves.
                    ContentTypeProvider = new FileExtensionContentTypeProvider(new Dictionary<string, string> { [".avif"] = "image/avif" }),
                    // A copy never changes; a new one has a new URL.
                    OnPrepareResponse = ctx => ctx.Context.Response.Headers.CacheControl = "public, max-age=31536000, immutable",
                });
                // The map's empty parts have no tiles, so these are common: a bare
                // 404 instead of the error page.
                tiles.Run(context =>
                {
                    if (context.Features.Get<IStatusCodePagesFeature>() is { } errorPages) errorPages.Enabled = false;
                    context.Response.StatusCode = StatusCodes.Status404NotFound;
                    context.Response.Headers.CacheControl = "public, max-age=86400";
                    return Task.CompletedTask;
                });
            });
        }
    }
}

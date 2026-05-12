using Microsoft.AspNetCore.StaticFiles;
using Microsoft.Extensions.FileProviders;

namespace SimuciokasUK.Helpers
{
    public static class StaticFileAliasExtensions
    {
        public static IApplicationBuilder UseStaticFileAlias(
            this IApplicationBuilder app,
            string requestPath,
            string absolutePhysicalPath,
            IContentTypeProvider provider)
        {
            return app.UseStaticFiles(new StaticFileOptions
            {
                FileProvider = new PhysicalFileProvider(absolutePhysicalPath),
                RequestPath = requestPath,
                ContentTypeProvider = provider,
                OnPrepareResponse = SetCacheControl,
            });
        }

        public static void SetCacheControl(StaticFileResponseContext ctx)
        {
            var path = ctx.File.PhysicalPath ?? string.Empty;

            // Files whose URL carries a content hash (?v=...) from asp-append-version,
            // or whose paths are versioned (any wwwroot/lib/...-<ver>-dist), can be
            // cached forever. The Bootstrap match is glob-shaped so a future
            // version bump (e.g. bootstrap-5.4.0-dist) doesn't silently demote to
            // the 1-hour bucket.
            var hasQueryVersion = ctx.Context.Request.Query.ContainsKey("v");
            var isVersionedLib = path.Contains("bootstrap-") && path.Contains("-dist");
            var isBundle = path.Contains($"{Path.DirectorySeparatorChar}dist{Path.DirectorySeparatorChar}");

            if (hasQueryVersion || isVersionedLib || isBundle)
            {
                ctx.Context.Response.Headers["Cache-Control"] = "public, max-age=31536000, immutable";
            }
            else
            {
                ctx.Context.Response.Headers["Cache-Control"] = "public, max-age=3600";
            }

            // The puzzle worker pulls in ndarray, which compiles tight inner loops
            // via `new Function(code)`. The document CSP forbids `'unsafe-eval'` —
            // serving the worker with its own permissive CSP lets it run without
            // weakening the main page.
            if (path.EndsWith("puzzle-solver.worker.js", StringComparison.Ordinal))
            {
                ctx.Context.Response.Headers["Content-Security-Policy"] =
                    "default-src 'self'; " +
                    "script-src 'self' 'unsafe-eval'; " +
                    "connect-src 'self'";
            }
        }
    }
}

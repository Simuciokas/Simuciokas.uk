namespace SimuciokasUK.Helpers
{
    public static class SecurityHeaders
    {
        // Defense-in-depth CSP for the whole site. Notes on the directives:
        //  * 'unsafe-inline' on style-src — Bootstrap toggles inline style
        //    attributes (modal display, navbar collapse) and our own JS sets
        //    element.style.X dynamically. A nonce-based tightening would be
        //    invasive; leave 'unsafe-inline' for now.
        //  * connect-src includes api.gameslabs.net — the GE solver hits it
        //    directly from the browser. No proxy.
        //  * connect-src includes 127.0.0.1:25588 — a program beside the game on
        //    the visitor's own PC tells the map where they stand
        //    (live-position.js).
        //  * img-src includes map.minescape.net — the map's tiles come from there
        //    when the server has no copy of its own (MapTiles) or the browser
        //    can't show AVIF.
        //  * worker-src includes blob: — esbuild emits the puzzle solver as a
        //    file at /dist/puzzle-solver.worker.js, but Bootstrap/other libs
        //    may use blob: workers internally.
        //  * frame-src 'self' — /Map?overlay=false iframes inside the solvers.
        private const string ContentSecurityPolicy =
            "default-src 'self'; " +
            "script-src 'self'; " +
            "style-src 'self' 'unsafe-inline'; " +
            "img-src 'self' data: blob: https://map.minescape.net; " +
            "font-src 'self'; " +
            "connect-src 'self' https://api.gameslabs.net http://127.0.0.1:25588; " +
            "frame-src 'self'; " +
            "worker-src 'self' blob:; " +
            "object-src 'none'; " +
            "base-uri 'self'; " +
            "form-action 'self'; " +
            // Auto-rewrite http:// asset URLs to https:// so a stray hardcoded
            // http resource can't trigger a mixed-content block on the live
            // site (which is HTTPS-only via Cloudflare anyway).
            "upgrade-insecure-requests";

        public static IApplicationBuilder UseSecurityHeaders(this IApplicationBuilder app)
        {
            return app.Use(async (context, next) =>
            {
                var headers = context.Response.Headers;

                if (!headers.ContainsKey("X-Content-Type-Options"))
                    headers["X-Content-Type-Options"] = "nosniff";

                if (!headers.ContainsKey("X-Frame-Options"))
                    headers["X-Frame-Options"] = "SAMEORIGIN";

                if (!headers.ContainsKey("Referrer-Policy"))
                    headers["Referrer-Policy"] = "strict-origin-when-cross-origin";

                if (!headers.ContainsKey("Permissions-Policy"))
                    headers["Permissions-Policy"] = "geolocation=(), microphone=(), camera=()";

                if (!headers.ContainsKey("Content-Security-Policy"))
                    headers["Content-Security-Policy"] = ContentSecurityPolicy;

                await next();
            });
        }
    }
}

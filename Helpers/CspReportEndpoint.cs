using System.Text.Json;

namespace SimuciokasUK.Helpers
{
    public static class CspReportEndpoint
    {
        // Maximum body size we'll read from a CSP report. Browsers cap their own
        // reports to a few KB; anything bigger is almost certainly garbage or an
        // attempt to spam the log. Read just enough to capture the violation
        // metadata.
        private const int MaxReportBytes = 8 * 1024;

        public static IEndpointRouteBuilder MapCspReportEndpoint(this IEndpointRouteBuilder app)
        {
            app.MapPost(SecurityHeaders.CspReportPath, async (HttpContext http, ILoggerFactory loggerFactory) =>
            {
                var logger = loggerFactory.CreateLogger("CspReport");
                var ip = ClientIp.Resolve(http);

                // Browsers send `application/csp-report` (legacy report-uri) or
                // `application/reports+json` (report-to). Accept either; the
                // body is JSON in both cases.
                using var ms = new MemoryStream();
                var buffer = new byte[1024];
                int read;
                while (ms.Length < MaxReportBytes &&
                       (read = await http.Request.Body.ReadAsync(buffer, http.RequestAborted)) > 0)
                {
                    ms.Write(buffer, 0, read);
                }

                var body = System.Text.Encoding.UTF8.GetString(ms.ToArray());
                if (string.IsNullOrWhiteSpace(body))
                    return Results.NoContent();

                // Parse-on-write so we get a tidy log entry rather than a raw blob.
                // If the body isn't valid JSON, log the raw text and move on.
                try
                {
                    using var doc = JsonDocument.Parse(body);
                    logger.LogWarning(
                        "CSP violation from {ClientIp}: {Report}",
                        ip, doc.RootElement.ToString());
                }
                catch (JsonException)
                {
                    logger.LogWarning("CSP violation from {ClientIp} (non-JSON body): {Body}", ip, body);
                }

                return Results.NoContent();
            })
            .DisableAntiforgery()
            .Accepts<string>("application/csp-report", "application/reports+json", "application/json");

            return app;
        }
    }
}

using SimuciokasUK.Models;
using SimuciokasUK.Repositories;

namespace SimuciokasUK.Helpers
{
    public static class FeedbackEndpoints
    {
        private const int MinRating = 1;
        private const int MaxRating = 10;
        private const int MaxNotesLength = 5000;
        private const int RecentFeedbackWindowDays = 90;

        public static IEndpointRouteBuilder MapFeedbackEndpoints(this IEndpointRouteBuilder app)
        {
            app.MapPost("/api/feedback", (HttpContext http, Feedback feedback, FeedbackRepository repo) =>
            {
                // Soft CSRF defense: same-origin fetch from main.js sets
                // X-Requested-With. A cross-site form POST can't add custom
                // headers without triggering a CORS preflight that we never
                // answer, so requiring the header blocks the simple-form attack.
                if (!http.Request.Headers.TryGetValue("X-Requested-With", out var xrw) ||
                    !string.Equals(xrw, "XMLHttpRequest", StringComparison.OrdinalIgnoreCase))
                    return Results.BadRequest(new { message = "Invalid request." });

                if (feedback.Rating < MinRating || feedback.Rating > MaxRating)
                    return Results.BadRequest(new
                    {
                        message = $"Rating must be between {MinRating} and {MaxRating}."
                    });

                if ((feedback.Notes ?? string.Empty).Length > MaxNotesLength)
                    return Results.BadRequest(new
                    {
                        message = $"Notes exceed {MaxNotesLength} characters."
                    });

                var ip = ClientIp.Resolve(http);
                var recentFeedback = repo.Get(ip);

                if (recentFeedback != null && recentFeedback.Created > DateTime.UtcNow.AddDays(-RecentFeedbackWindowDays))
                    return Results.Ok(new { message = "Feedback already submitted recently." });

                feedback.IPAddress = ip;
                feedback.Created = DateTime.UtcNow;
                repo.Insert(feedback);

                return Results.Ok(new { message = "Thank you for your feedback!" });
            })
            .WithName("SubmitFeedback");

            app.MapGet("/api/feedback/needed", (HttpContext http, FeedbackRepository repo) =>
            {
                var ip = ClientIp.Resolve(http);
                var recentFeedback = repo.Get(ip);

                return Results.Ok(new
                {
                    feedbackNeeded = recentFeedback == null ||
                                     recentFeedback.Created <= DateTime.UtcNow.AddDays(-RecentFeedbackWindowDays)
                });
            })
            .WithName("FeedbackNeeded");

            return app;
        }
    }
}

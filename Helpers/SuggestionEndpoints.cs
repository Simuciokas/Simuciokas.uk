using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Options;
using SimuciokasUK.Models;
using SimuciokasUK.Repositories;

namespace SimuciokasUK.Helpers
{
    public static class SuggestionEndpoints
    {
        private const string TurnstileTokenField = "cf-turnstile-response";
        private const string NoteField = "Note";
        private const string UploadsRoutePrefix = "/uploads/";
        private const string UploadsPhysicalDir = "uploads";
        private const int MaxNoteLength = 5000;

        // Headroom above MaxTotalSizeBytes for the multipart envelope, the Note
        // field, the Turnstile token, and form-encoding overhead.
        private const long FormOverheadBytes = 2 * 1024 * 1024;

        public static IEndpointRouteBuilder MapSuggestionEndpoints(this IEndpointRouteBuilder app)
        {
            var uploadOpts = app.ServiceProvider.GetRequiredService<IOptions<UploadOptions>>().Value;
            var maxRequestBytes = uploadOpts.MaxTotalSizeBytes + FormOverheadBytes;

            app.MapPost("/api/v2/suggestion/{type}", async (
                string type,
                SuggestionRepository repo,
                IConfiguration configuration,
                IOptions<UploadOptions> uploadOptions,
                ITurnstileVerifier turnstile,
                IHostEnvironment env,
                ILoggerFactory loggerFactory,
                HttpContext http) =>
            {
                var logger = loggerFactory.CreateLogger("SuggestionEndpoint");

                if (!SuggestionTypes.TryNormalize(type, out var normalizedType))
                {
                    logger.LogInformation("Rejecting suggestion: invalid type {SuggestionType}", type);
                    return Results.BadRequest(new { message = "Invalid suggestion type." });
                }

                var ip = ClientIp.Resolve(http);

                // Map pins are text only and people send them in series, so they
                // have a much higher limit than the types that can carry files.
                var isMapPin = normalizedType == SuggestionTypes.MapPin;
                var suggestionLimit = isMapPin
                    ? configuration.GetValue("MapPinLimitPerHour", 500)
                    : configuration.GetValue("SuggestionLimitPerHour", 5);
                if (repo.GetLastHourCount(ip, normalizedType) >= suggestionLimit)
                {
                    logger.LogWarning(
                        "Rate limit hit for {ClientIp} on {SuggestionType} (limit={Limit}/hr)",
                        ip, normalizedType, suggestionLimit);
                    return Results.BadRequest(new
                    {
                        message = $"Suggestion limit reached ({suggestionLimit} per hour). Please try again later."
                    });
                }

                var form = await http.Request.ReadFormAsync();

                var token = form[TurnstileTokenField].ToString();
                if (!await turnstile.VerifyAsync(token, ip, http.RequestAborted))
                {
                    logger.LogInformation("Turnstile challenge failed for {ClientIp}", ip);
                    return Results.BadRequest(new { message = "Challenge failed. Please try again." });
                }

                var note = form[NoteField].ToString();
                if (note.Length > MaxNoteLength)
                    return Results.BadRequest(new
                    {
                        message = $"Note exceeds {MaxNoteLength} characters."
                    });

                var opts = uploadOptions.Value;

                var files = (form.Files ?? Enumerable.Empty<IFormFile>())
                    .Where(f => f.Length > 0)
                    .ToList();

                if (isMapPin && files.Count > 0)
                    return Results.BadRequest(new { message = "Map pins can't have files attached." });

                if (files.Count > opts.MaxFilesPerRequest)
                    return Results.BadRequest(new
                    {
                        message = $"Too many files (max {opts.MaxFilesPerRequest})."
                    });

                if (files.Sum(f => f.Length) > opts.MaxTotalSizeBytes)
                    return Results.BadRequest(new
                    {
                        message = $"Total upload exceeds {opts.MaxTotalSizeBytes} bytes."
                    });

                foreach (var file in files)
                {
                    if (file.Length > opts.MaxFileSizeBytes)
                        return Results.BadRequest(new
                        {
                            message = $"File '{file.FileName}' exceeds {opts.MaxFileSizeBytes} bytes."
                        });

                    var ext = Path.GetExtension(file.FileName).ToLowerInvariant();
                    if (!opts.AllowedExtensions.Contains(ext))
                        return Results.BadRequest(new
                        {
                            message = $"File extension '{ext}' is not allowed."
                        });
                }

                var suggestion = new Suggestion
                {
                    Type = normalizedType,
                    Note = note,
                    Created = DateTime.UtcNow,
                    IPAddress = ip,
                    AttachmentPaths = new List<string>(),
                };

                var writtenFilePaths = new List<string>();
                if (files.Count > 0)
                {
                    var uploadsPath = Path.Combine(env.ContentRootPath, UploadsPhysicalDir);
                    Directory.CreateDirectory(uploadsPath);

                    foreach (var file in files)
                    {
                        var safeOriginalName = Path.GetFileName(file.FileName);
                        var uniqueFileName = $"{Guid.NewGuid()}_{safeOriginalName}";
                        var filePath = Path.Combine(uploadsPath, uniqueFileName);

                        await using var stream = new FileStream(filePath, FileMode.Create);
                        await file.CopyToAsync(stream);

                        writtenFilePaths.Add(filePath);
                        suggestion.AttachmentPaths.Add($"{UploadsRoutePrefix}{uniqueFileName}");
                    }
                }

                try
                {
                    repo.Insert(suggestion);
                }
                catch (Exception ex)
                {
                    // DB insert failed after we already wrote files to disk. Clean
                    // up so the uploads dir doesn't accumulate orphaned blobs.
                    foreach (var path in writtenFilePaths)
                    {
                        try { File.Delete(path); }
                        catch (Exception cleanupEx)
                        {
                            logger.LogWarning(cleanupEx,
                                "Failed to clean up orphaned upload {Path} after insert failure", path);
                        }
                    }
                    logger.LogError(ex,
                        "Suggestion insert failed for {SuggestionType} from {ClientIp}; cleaned up {OrphanCount} file(s)",
                        normalizedType, ip, writtenFilePaths.Count);
                    throw;
                }

                logger.LogInformation(
                    "Suggestion accepted for {SuggestionType} from {ClientIp} with {AttachmentCount} attachment(s)",
                    normalizedType, ip, suggestion.AttachmentPaths.Count);
                return Results.Ok(new { message = "Suggestion submitted successfully." });
            })
            .DisableAntiforgery()
            .WithMetadata(new RequestSizeLimitAttribute(maxRequestBytes));

            return app;
        }
    }
}

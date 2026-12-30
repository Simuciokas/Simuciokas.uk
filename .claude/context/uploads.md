# Suggestion uploads

Read this when changing the suggestion form, adding new clue features, or touching upload validation.

## Endpoint: `POST /api/v2/suggestion/{type}`

Defined in `Helpers/SuggestionEndpoints.cs`. Antiforgery is disabled on this route.

### Pipeline

1. **Resolve client IP** from `CF-Connecting-IP` (see `server.md`).
2. **Rate-limit check** BEFORE reading the form body — counts rows in `Suggestions` for this IP+type within the last hour. If ≥ `SuggestionLimitPerHour` (`MapPinLimitPerHour` for `MapPin`), return 400 immediately. Saves the body-read cost on a rate-limited client.
3. **Validate `{type}`** against `SuggestionTypes.Allowed` (case-insensitive). 400 if not in allowlist.
4. **ReadFormAsync** to materialize the multipart payload. The route has a `RequestSizeLimitAttribute` of `MaxTotalSizeBytes + 2 MB` headroom, so Kestrel rejects oversized requests before the body finishes streaming.
5. **Turnstile verifier** runs (short-circuits to `true` if `Turnstile.Enabled=false` or `SecretKey` is empty).
6. **Note length cap** — `form["Note"]` over `MaxNoteLength` (5000) → 400, before any disk I/O.
7. **Attachment validation** against `UploadOptions` (`MapPin` takes no files at all → 400):
   - `MaxFilesPerRequest` — too many files → 400
   - `MaxTotalSizeBytes` — sum of file sizes → 400
   - `MaxFileSizeBytes` — per-file → 400
   - `AllowedExtensions` — extension allowlist on `IFormFile.FileName` → 400
8. **Write files** to `uploads/` (relative to content root) as `<Guid>_<originalName>`. Comma-joined relative paths stored in `Suggestions.AttachmentPaths`.
9. **Insert** suggestion row via `SuggestionRepository`. If the insert throws, every file written in step 8 is deleted on the way out so `uploads/` doesn't accumulate orphans.
10. Log decision with named parameters `SuggestionType`, `ClientIp`, `AttachmentCount`.

### Allowed types

`SuggestionTypes.Allowed` (case-insensitive): `Map, Cypher, Anagram, Puzzle, Light, Beacon, Chest, HotCold, GE, Other, MapPin`. `Other` and `MapPin` are in `SuggestionTypes.WithoutTab`: `Other` comes from the Minescape page's suggestion button when no tab applies, `MapPin` from the `/Map` right-click menu (pin suggestions and pin reports; see map-pages.md).

When adding a new clue feature:
1. Add the type to `SuggestionTypes.Allowed`.
2. Add a corresponding `<input type="radio" name="suggestionType" value="...">` in `Pages/Minescape/Index.cshtml` nav.
3. `PageConsistencyTests` asserts these two stay in sync. A type sent from somewhere other than a tab goes in `SuggestionTypes.WithoutTab` instead of getting a radio.

### UploadOptions

Bound from the `Upload` config section:
- `MaxFileSizeBytes` — per-file cap.
- `MaxTotalSizeBytes` — aggregate cap across all files in the request.
- `MaxFilesPerRequest` — file count cap.
- `AllowedExtensions` — string array, lowercase, dot-prefixed (e.g. `[".png", ".jpg"]`).

### Attachment storage

`uploads/` directory at the content root. **Excluded from rsync deploys** (see `deploy.md`), so changes don't get wiped on deploy. Not served by any static file mount (intentional — no public access).

## Feedback endpoint (related)

`POST /api/feedback` (in `Helpers/FeedbackEndpoints.cs`) shares some of the same defensive shape:

- **Soft CSRF gate**: requires header `X-Requested-With: XMLHttpRequest`. Cross-origin form posts can't add this header without a CORS preflight that the endpoint never answers.
- **Rating bounds**: must be 1–10. Reject otherwise.
- **Notes length**: capped at 5000 chars.
- **Per-IP dedup window**: 90 days. A re-submit within the window returns 200 with "already submitted recently" and silently no-ops.

Client-side: nothing. The feedback toast was removed from `wwwroot/js/main.js`; the endpoint stays. Prod's older build accepted rating 0, which its toast sent on dismissal, so most existing `Feedback` rows are rating-0 dismissals, not ratings.

## Known gaps

- Extension allowlist trusts `IFormFile.FileName` — no magic-byte check.
- Filename written to disk is `Guid + "_" + Path.GetFileName(file.FileName)`. `Path.GetFileName` on Linux doesn't strip Windows separators, so `..\..\evil.png` is preserved verbatim. The Guid prefix keeps the path inside `uploads/` so traversal is contained, but the filename itself can contain garbage.

If you change upload code, fix the relevant one while you're there.

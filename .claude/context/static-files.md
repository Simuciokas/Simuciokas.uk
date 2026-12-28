# Static file routing

Read this when adding a new client asset path or debugging a 404 on `/Data/...`, `/Map/...`, etc.

## Aliases table

Aliases are declared as a `(RequestPath, PhysicalRelativePath)` tuple array in `Program.cs` and wired via `app.UseStaticFileAlias(...)` in order. The same physical directories are mounted under multiple URL prefixes so legacy client paths and the Razor Pages routes both resolve.

Current entries:

| URL prefix | Physical path |
|---|---|
| `/Data` | `wwwroot/databases` |
| `/MapImages` | `wwwroot/img/maps` |
| `/Icons` | `wwwroot/img/icons` |
| `/Map` | `wwwroot` |
| `/Map/Icons` | `wwwroot/img/icons` |
| `/Map/Data` | `wwwroot/databases` |

**Order matters.** Parent aliases (`/Map` → `wwwroot`) must come before more-specific children (`/Map/Data` → `wwwroot/databases`), so the child mounts act as fallbacks when the broader physical root doesn't contain the requested path.

Mounts are skipped (with no error) if their physical path doesn't exist — important for test runs and partial deployments.

`/map-tiles` is not in the table: `Helpers/MapTiles.cs` mounts a folder that exists only on the server, with its own cache header and 404s. See `map-pages.md`.

## Adding a new alias

Append a row to the table in `Program.cs`. The helper itself (`Helpers/StaticFileAliasExtensions.cs`) handles the file provider + cache headers + content-type provider.

## Custom content types

A shared `FileExtensionContentTypeProvider` forces:
- `.zip` → `application/x-msdownload` (browser will download instead of trying to render)
- `.json` → `application/json`
- `.webp` → `image/webp`
- `.svg` → `image/svg+xml`

## Cache-Control

`StaticFileAliasExtensions.SetCacheControl` runs on both the default static-file middleware and every aliased mount:

- `?v=...` query (from `asp-append-version`), OR path containing both `bootstrap-` and `-dist` (any Bootstrap version), OR anything under `wwwroot/dist/` → `Cache-Control: public, max-age=31536000, immutable`
- Everything else → `Cache-Control: public, max-age=3600`

The `_Layout.cshtml` and page-specific `<script>`/`<link>` tags use `asp-append-version="true"` for cache-busting, which combined with the immutable max-age gives one-fetch-forever per content hash and instant invalidation on deploy. Don't drop `asp-append-version` on assets that change.

**The 1-hour bucket isn't 1 hour on prod.** On simuciokas.uk (not dev) Cloudflare caches `/Data/*.json` and `/databases/...` files itself and sends browsers `max-age=31536000`, whatever the origin says. An unversioned URL therefore keeps its old content for returning visitors even after a deploy. Files fetched from JavaScript get versioned URLs from the page via `IFileVersionProvider.AddFileVersionToPath` on the physical `/databases/...` path, not the `/Data` alias, which the provider can't resolve:
- `/Minescape`: `DataUrl()` in `Pages/Minescape/Index.cshtml` puts the five lookup tables on the bundle's `<script id="minescape-solvers">` as `data-*` attributes and in the preload links; `data.js` reads them.
- `/Map`: the marker scripts' URLs are on `baseMarkers.js`'s script tag.
- Still unversioned: the Puzzle solver's pattern databases under `/Data/15/`, fetched by `puzzle-solver.worker.js`. They don't change.

## Per-worker CSP override

The puzzle solver worker (`/dist/puzzle-solver.worker.js`) needs `'unsafe-eval'` because of `ndarray`'s `new Function(code)` codegen — bundling that into the document CSP would weaken the whole page. `SetCacheControl` therefore emits a **separate, looser `Content-Security-Policy` header** specifically for that one response:

```
default-src 'self'; script-src 'self' 'unsafe-eval'; connect-src 'self'
```

Workers inherit their CSP from their own response, not the parent document's. Adding any other worker that needs different rules? Mirror this pattern and add the path check in `SetCacheControl`.

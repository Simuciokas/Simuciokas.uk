# Map pages (Leaflet + Overviewer)

Read this when changing `Pages/Map/Index.cshtml` or `Pages/MapNoOverlay/Index.cshtml`.

## Anatomy

Two near-identical pages render a Minecraft-style tile map via [Overviewer](https://overviewer.org/) + Leaflet:
- `/Map` — full map with overlay control visible.
- `/MapNoOverlay` — same map, but `overviewerConfig.map.hideOverlayControl = true`. Used as the iframe src by solver pages (so users see the location pin but not the overlay sidebar).

Both pages set `Layout = null` (no site chrome), inline `<head>` markup, and a `<div id="mcmap">` body.

The `<head>` scripts (all `defer`, all `asp-append-version="true"`):
1. `jquery.min.js` (3.7.1 — bumped from 1.11.3 which had CVEs; only `$.get` in `labels.js` actually uses jQuery)
2. `leaflet.js`
3. `overviewerConfig.js` — defines `overviewerConfig` global with tileset configs
4. `overviewer.js` — defines `overviewer.util.initialize`, `injectMarkerScript`, etc.
5. `baseMarkers.js` — calls `overviewer.util.injectMarkerScript(...)` for `markersDB.js`, `markers.js` and `regions.js`. The URLs come from `data-markers-db` / `data-markers` / `data-regions` on its own `<script>` tag, which the page fills via `IFileVersionProvider` with a content-hash `?v=`, so an edited marker file isn't served stale from the browser or Cloudflare cache. Marker groups are keyed by `groupName` from `markers.js`; a duplicated key in `markersDB.js` silently replaces the earlier group.
6. `labels.js`
7. `MovingMarker.js`
8. `init-map.js` (or `init-map-no-overlay.js` on the no-overlay page) — the per-page bootstrap, extracted out of inline `<script>` so the strict CSP (`script-src 'self'`) doesn't block it. See "Critical timing detail" below for what's inside.

**Tile images load from `https://map.minescape.net/...`** — third-party host. The site CSP explicitly allows that origin under `img-src` (see `Helpers/SecurityHeaders.cs`). If you change the tile source, update the CSP and `Pages/Privacy.cshtml`'s third-party section.

Static data files (markers, tiles) live under `wwwroot/databases/map/` and are mounted at `/Data/map/...` and `/Map/Data/map/...`. Case-insensitive on the live host. See `static-files.md`.

## Critical timing detail (do NOT regress this)

`baseMarkers.js` runs at module load (after all `defer` scripts finish) and calls:

```js
overviewer.util.injectMarkerScript(urls.markersDb);   // /databases/map/markersDB.js?v=<hash>
overviewer.util.injectMarkerScript(urls.markers);
overviewer.util.injectMarkerScript(urls.regions);
```

`injectMarkerScript` dynamically creates `<script>` elements with `async = false` and appends them. These execute AFTER all `defer` scripts AND AFTER `DOMContentLoaded`, but **delay the `window.load` event** until they finish (per the HTML spec — dynamically-inserted scripts with `async=false` are added to the document's in-order list, which delays `load`).

Consequence: `overviewer.util.initialize()` MUST be called on `window.load`, not on `DOMContentLoaded`. If called earlier, the global `markers` / `markersDB` variables those scripts define aren't there yet, and `initialize()` silently skips the marker-rendering loop (`if (typeof markers !== 'undefined')`).

That call lives in [`wwwroot/js/map/init-map.js`](../../wwwroot/js/map/init-map.js):

```js
window.addEventListener('load', () => overviewer.util.initialize());
```

`MapNoOverlay/Index.cshtml` uses [`init-map-no-overlay.js`](../../wwwroot/js/map/init-map-no-overlay.js) instead, which additionally sets `overviewerConfig.map.hideOverlayControl = true` on `DOMContentLoaded` (so it runs once `overviewerConfig.js` has executed, but before `initialize()`).

This was broken once already (changed to `DOMContentLoaded` during a refactor — markers vanished). Don't repeat it.

## Don't put this back inline

The init scripts were inline `<script>` blocks at the bottom of `<body>` before CSP rolled out. The site-wide `script-src 'self'` directive blocks any inline script tag, so they're now external files referenced like every other script. If you move logic back into the cshtml inline, the map will silently stop initializing because the script gets blocked — but the page still renders so the bug is easy to miss locally with cached state.

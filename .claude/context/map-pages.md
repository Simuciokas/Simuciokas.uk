# Map pages (Leaflet + Overviewer)

Read this when changing `Pages/Map/Index.cshtml` or anything under `wwwroot/js/map/` and `wwwroot/databases/map/`.

## Anatomy

One page renders a Minecraft-style tile map via [Overviewer](https://overviewer.org/) + Leaflet, in two modes:
- `/Map` — the top-right panels are shown, every category in `markers.js` starts selected, and a "Select all" / "Deselect all" button (`overviewer.util.addToggleAllButton`) sits above the category checkboxes.
- `/Map?overlay=false` (also `0`, `off`, `no`) — no panels (`#mcmap.no-overlay` in `overviewer.css`), and only the categories with `"showWithoutOverlay": true` in `markers.js` are drawn. A new category without the flag stays off this mode, so leave it off deliberately. The solver iframes use this mode (`_solution.js` `buildMapUrl`).

`init-map.js` turns the query string into `overviewerConfig.map.hideOverlayControl`; `overviewer.js` reads that flag when it builds the marker groups. The `#/x/y/z/...` hash only positions the map. Don't tie the mode to it: the map rewrites the hash as you pan, so a reload or a shared link would switch modes. `/MapNoOverlay` and `/Minescape/MapNoOverlay` redirect to `/Map?overlay=false` (rewrite rules in `Program.cs`), and browsers carry the hash across the redirect.

The page sets `Layout = null` (no site chrome), inline `<head>` markup, and a `<div id="mcmap">` body.

The `<head>` scripts (all `defer`, all `asp-append-version="true"`):
1. `jquery.min.js` (3.7.1 — bumped from 1.11.3 which had CVEs; only `$.get` in `labels.js` actually uses jQuery)
2. `leaflet.js`
3. `overviewerConfig.js` — defines `overviewerConfig` global with tileset configs
4. `overviewer.js` — defines `overviewer.util.initialize`, `injectMarkerScript`, etc.
5. `baseMarkers.js` — calls `overviewer.util.injectMarkerScript(...)` for `markersDB.js`, `markers.js` and `regions.js`. The URLs come from `data-markers-db` / `data-markers` / `data-regions` on its own `<script>` tag, which the page fills via `IFileVersionProvider` with a content-hash `?v=`, so an edited marker file isn't served stale from the browser or Cloudflare cache. Marker groups are keyed by `groupName` from `markers.js`; a duplicated key in `markersDB.js` silently replaces the earlier group.
6. `labels.js`
7. `MovingMarker.js`
8. `init-map.js` — the bootstrap (overlay mode from the query string, then `initialize()` on `load`), extracted out of inline `<script>` so the strict CSP (`script-src 'self'`) doesn't block it. See "Critical timing detail" below for what's inside.

**Tile images load from `https://map.minescape.net/...`** — third-party host. The site CSP explicitly allows that origin under `img-src` (see `Helpers/SecurityHeaders.cs`). If you change the tile source, update the CSP and `Pages/Privacy.cshtml`'s third-party section.

Static data files (markers, tiles) live under `wwwroot/databases/map/` and are mounted at `/Data/map/...` and `/Map/Data/map/...`. Case-insensitive on the live host. See `static-files.md`.

## Right-click menu

[`context-menu.js`](../../wwwroot/js/map/context-menu.js) (loaded on `/Map` in both modes) opens on right-click or long-press: copy a `/Map#/...` link to the spot, "Suggest a pin here…", and, when pins are drawn within 20 px of the click, "Something wrong with this pin?" with a picker showing each pin's icon, label and category. A "Copy position" entry (`x, y, z`, Y from `overviewer.util.hashY`) is commented out at the end of the list in `openMenu`; uncomment it to bring it back as the last entry. Both dialogs POST to `/api/v2/suggestion/MapPin` (the suggestion endpoint; 5 per hour per visitor; it would need a Turnstile token if `Turnstile:Enabled` is turned on, and the map page has no widget).

- Leaflet doesn't pass a right-click on a marker up to the map, so each pin gets its own `contextmenu` listener. Pins carry `options.pin` (`text`, `icon`, `category`, `groupName`, `x`, `y`, `z`), set where `overviewer.js` creates them.
- The "Linked location" marker uses `bubblingMouseEvents: true`, so a right-click on it opens the map's menu, which then offers to hide it.
- The menu, dialogs and toast are plain DOM appended to `<body>` (no Bootstrap on this page), styled by the `.ov-*` rules in `overviewer.css`. They follow the site's light/dark setting: the page doesn't load `main.js`, so `context-menu.js` reads the same `localStorage["theme"]` (light, dark, auto/unset = system), sets `<html data-bs-theme>`, and re-applies on `storage` and system-theme changes. The dark colours are Bootstrap 5.3's, as on `/Minescape`.

## Coordinates in the URL hash

`#/x/y/z/zoom/world/tileset` is turned into a map position by `fromWorldToLatLng` and written back from the map centre by `fromLatLngToWorld` on every `moveend`. The two must stay exact inverses:
- Both use the world top of **320** (`(320 - y)` in one, `320 - point.y` in the other). A mismatch shifts every URL, every click readout and every Hot/Cold input (which reads X/Z from a pasted `/Map` URL) by the difference on X and Z.
- A screen position can't tell heights apart, so the reverse conversion keeps `overviewer.util.hashY`, the Y the page was opened with (64 otherwise).
- `goToCoords` calls `setView(..., {reset: true})`: an animated pan moves in whole pixels, and zoomed out a pixel spans many blocks.

`Map_KeepsTheLinkedCoordinates` and `Map_ScreenToWorldConversion_InvertsWorldToScreen` pin this.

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

The overlay flag is set at the top of the same file, before `initialize()`; `overviewerConfig.js` has already run because `defer` scripts execute in order.

This was broken once already (changed to `DOMContentLoaded` during a refactor — markers vanished). Don't repeat it.

## Don't put this back inline

The init scripts were inline `<script>` blocks at the bottom of `<body>` before CSP rolled out. The site-wide `script-src 'self'` directive blocks any inline script tag, so they're now external files referenced like every other script. If you move logic back into the cshtml inline, the map will silently stop initializing because the script gets blocked — but the page still renders so the bug is easy to miss locally with cached state.

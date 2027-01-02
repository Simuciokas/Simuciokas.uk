# Map pages (Leaflet + Overviewer)

Read this when changing `Pages/Map/Index.cshtml` or anything under `wwwroot/js/map/` and `wwwroot/databases/map/`.

## Anatomy

One page renders a Minecraft-style tile map via [Overviewer](https://overviewer.org/) + Leaflet, in two modes:
- `/Map` — a sidebar (`category-panel.js`) floats over the map's right side with a row per category in `markers.js`, all shown at first. The ones a visitor hides stay hidden on the next visit (localStorage `mapHiddenCategories`, a list of display names, so a renamed category starts shown again). A click hides or shows a category; Ctrl + click or its Flash button makes its pins pulse, showing a hidden category just for that. The rows follow the order of `markers.js`. Names starting with "Teleports " or "Implings " go under that heading without the word (`HEADINGS`), the rest under "Other"; a click on a heading collapses its rows and leaves the pins as they are, and its Hide all / Show all covers just its rows (the one at the top covers every row). It starts closed on narrow screens. Opening or closing it never moves the map; what does move the map (a flash, a pop-up, connections) keeps clear of it with `coveredWidth()` and `freeView()`. Leaflet's own world selector stays hidden while there is one world (`overviewer.css`).
- `/Map?overlay=false` (also `0`, `off`, `no`) — no sidebar (`init-map.js` keeps it hidden), and only the categories with `"showWithoutOverlay": true` in `markers.js` are drawn. A new category without the flag stays off this mode, so leave it off deliberately. The solver iframes use this mode (`_solution.js` `buildMapUrl`).

`init-map.js` turns the query string into `overviewerConfig.map.hideOverlayControl`; `overviewer.js` reads that flag when it builds the marker groups. The `#/x/y/z/...` hash only positions the map. Don't tie the mode to it: the map rewrites the hash as you pan, so a reload or a shared link would switch modes. `/MapNoOverlay` and `/Minescape/MapNoOverlay` redirect to `/Map?overlay=false` (rewrite rules in `Program.cs`), and browsers carry the hash across the redirect.

The page sets `Layout = null` (no site chrome), inline `<head>` markup, and a `<div id="mcmap">` body.

The `<head>` scripts (all `defer`, all `asp-append-version="true"`):
1. `leaflet.js`
2. `overviewerConfig.js` — defines `overviewerConfig` global with tileset configs
3. `overviewer.js` — defines `overviewer.util.initialize`, `injectMarkerScript`, etc.
4. `category-panel.js` — the sidebar; `overviewer.js` calls its `render()` with the marker groups
5. `zones.js` — draws the zones of a category that has them instead of pins, see "Zones" below.
6. `baseMarkers.js` — calls `overviewer.util.injectMarkerScript(...)` for `markersDB.js`, `markers.js` and `regions.js`. The URLs come from `data-markers-db` / `data-markers` / `data-regions` on its own `<script>` tag, which the page fills via `IFileVersionProvider` with a content-hash `?v=`, so an edited marker file isn't served stale from the browser or Cloudflare cache. Marker groups are keyed by `groupName` from `markers.js`; a duplicated key in `markersDB.js` silently replaces the earlier group.
7. `labels.js` — place names from `labels.json`. They have their own Leaflet pane (`labels`, z-index 610 in `overviewer.css`) above the pins, and aren't interactive, so a pin under a label can still be hovered and clicked.
8. `pin-popup.js` — the content of the pin pop-ups: icon, name, category. Pins in `markersDB.js` with the same `"route"` are connected (charter boats, gliders): their pop-ups also list the others to jump to, and have a button that shows them with lines, everything else faded, until it is hidden or the pop-up closes. A pin with a single connection shows it as soon as its pop-up opens. A one-way boat has `"goesTo"` instead, the `text` of the pin where it lands, which gets no link back. Canoes only go downstream: pins with the same `"oneWayRoute"` lead only to those after them in the file, drawn from stop to stop, so keep them in river order. One-way lines have arrows, and the pop-up says "One-way" (or "Last stop"). The colours follow the site theme like the right-click menu's.
9. `map-search.js` — the search, see "Search" below.
10. `live-position.js` — the player's arrow, see "Live position" below.
11. `pins-in-view.js` — hides the pins and labels more than half a screen outside the view (`.ov-out-of-view`), since the browser works on every drawn one whenever the map moves. They stay in their Leaflet layers, so looking pins up and measuring distances still finds them; only their elements have no size. Pins that a pop-up connects or the sidebar flashes are always drawn.
12. `tiles-ahead.js` — keeps tiles ready so that dragging and zooming out don't uncover empty parts: one more ring of tiles around the view, two coarse copies of the map under the tiles (own pane, `coarse`, z-index 190; the whole map from zoom 2 and the surroundings from zoom 5) that show only while sharp tiles are missing, and the tiles for one step out, fetched at low priority once the view rests (not with the browser's data saver on). All of it starts after the first view has loaded, about 0.8 MB on a first visit, and only with the site's own tiles, never with the fallback host's. It also has every tile decoded (`img.decode()`) before it goes on the map: otherwise the browser holds the whole picture until it has decoded the new tiles, which freezes the start of a zoom-out for up to 50 ms, because those tiles come straight from the cache.
13. `smooth-zoom.js` — replaces Leaflet's wheel zoom with one continuous motion that speeds up towards the wheel's goal and brakes evenly, keeps the spot under the cursor in place, loses no steps, and loads the tiles of the final level right away. A touchpad's zoom settles on a whole level, onwards in the direction it was going. With the system's "reduce motion" setting it isn't installed, and `overviewer.js` turns off the zoom animation and the glide after a drag. Two things make a zoom look jittery where it is slow, at its start and end, so keep them out: creeping up to the goal (the fine texture flickers while the picture moves by fractions of a pixel), and Leaflet's rounding of the view, the tiles and each pin to whole pixels, which makes them twitch against each other. So everything is placed exactly while it moves, and leaves and reaches whole pixels gradually; `will-change` on the pins (`.ov-zooming` in `overviewer.css`) keeps the browser from redrawing them all in every frame, which would take up to 100 ms. The work at the end (`finish`) waits until the last step is on screen. It uses and overrides Leaflet internals (`_move`, `_moveStart`, `_moveEnd`, `_getNewPixelOrigin`, `GridLayer._setView`, `GridLayer._setZoomTransform`, `Marker.update`), so test it after a Leaflet update.
14. `init-map.js` — the bootstrap (overlay mode from the query string, then `initialize()` on `load`), extracted out of inline `<script>` so the strict CSP (`script-src 'self'`) doesn't block it. See "Critical timing detail" below for what's inside.

**Tile images** are the site's own copy, as AVIF (`Helpers/MapTiles.cs`), encoded with full colour (4:4:4): with halved colour, which is all lossy WebP has, single bright pixels such as red flowers fade into the grass. The copies lie in `map-tiles/` in the app folder, on the server only: like `uploads/`, it isn't in the repo and a deploy must leave it out (`--exclude=map-tiles`; it can be a link to a folder that dev and prod share). There is one folder per copy, named after the day it was made (`map-tiles/2026-01-31/base.avif`, `0.avif`, `0/3.avif`, …, nine levels deep). The page uses the newest name, looked up on every page view, so a new copy shows without a restart (only the `map-tiles` folder itself has to exist at startup); its URL is on `baseMarkers.js` (`data-tiles`). Older folders are kept as a history of the map and stay reachable under their own URL. Every copy is complete, but a tile that didn't change since the copy before is a hard link to it, so a copy only takes the space of its changed tiles. Tiles are cached for good, and an edit in place would reach the older copies too, so never change a copy: make a new folder, under another name until it is complete. A missing tile (the map's empty parts) gets a bare 404 rather than the error page.

The original PNGs from `https://map.minescape.net/...` are the fallback: without a `map-tiles` folder, as on a development machine, and in an older browser that can't show AVIF. `init-map.js` finds that out with a tiny 4:4:4 test image before it starts the map. The site CSP allows that origin under `img-src` for this (see `Helpers/SecurityHeaders.cs`), and `Pages/Privacy.cshtml` says when it is used.

Static data files (markers, tiles) live under `wwwroot/databases/map/` and are mounted at `/Data/map/...` and `/Map/Data/map/...`. Case-insensitive on the live host. See `static-files.md`.

## Pin icons

Each category's icon is an SVG in `wwwroot/img/icons/pins/`, named in `markers.js`. The map requests them with a `?v=` hash of the whole folder (`PinIconsVersion` in `Pages/Map/Index.cshtml`), since Cloudflare caches them; an edited icon shows up at once. They share one style, so a new category's icon should follow it:

- `width="32" height="32" viewBox="0 0 64 64"`. Pins are drawn at the image's own size, so the width and height must be there.
- A disc: radius 31 in `#1b1f24`, 29 in white, 25.5 in the category's colour, with a flat white symbol inside. `magic.svg` and `island.svg` use the same three layers as a square with cut corners, the shape of a teleport tablet.
- A colour no other category uses, except the jewellery, which takes its gemstone's: sapphire for `games.svg`, emerald for `dueling.svg`, dragonstone for both `glory.svg` and `skills.svg`. The three necklaces differ by their pendant.
- The impling icons are the exception: one symbol on a dark disc, coloured by tier (green, yellow, red) with one to three dots, so the tiers read as a set.

## Zones

The implings are drawn as zones, since one can appear anywhere in such an area: whole chunks (16 x 16 blocks) joined into one shape, coloured by tier (`zoneColor` in `markers.js`, the colour of the category's icon). In `markersDB.js` the group has `zones` in place of `raw`, and one `text` and `about` for all their pop-ups:

- `"chunks"`: the rows of the zone, `[chunk z, first chunk x, last chunk x]`; a chunk number is the block coordinate divided by 16, rounded down. The chunks of a zone touch each other along their sides, and a chunk belongs to one zone only.
- `"y"`: the usual height of the ground there. The map looks down at an angle, so a wrong height shifts the zone.

`zones.js` turns that into a Leaflet polygon per zone (`options.pin.zone` is true, and there is no `getLatLng()`, so code that goes through a marker group has to tell zones from pins) and dark lines around and inside it that come and go with it. Flashing, pop-ups, the search and the right-click report work as for pins; a report gives the spot that was clicked.

## Pin descriptions

A pin's `text` and `hovertext` in `markersDB.js` say what takes you there, not just the place: "Glory Amulet to Draynor", "Teleport Tablet to Varrock", "Teleport Scroll to Nardah", "Spirit Tree to Feldip Hills", "Respawn/Home at Falador", "Rellekka Island". Balloons name where they land and the log it takes: "Hot Air Balloon to Varrock (willow log)". Fallen stars name the place and its region, as the players' lists do: "Fallen Star at Catherby Bank, Kandarin". Beacons end with their short code, the one the Beacon solver uses: "Varrock Museum's beacon (Va-M)"; a beacon without one has no known code. Anything below y 58 says it is underground, or names a dungeon, cave or sewer; the same goes for the tips in `databases/*.json`.

## Search

[`map-search.js`](../../wwwroot/js/map/map-search.js) (both modes) opens a box beside the zoom buttons on Ctrl + F, Cmd + F or a click on the magnifier. A second Ctrl + F, with the box in use, is the browser's own search. It finds:

- **Pins**, by name and by what players call their category: `"search"` on an entry in `markers.js` ("fairy rings", "charter ships boats"), in the plural so that both forms match. A category whose pins or zones all have one name (the implings) is found only as a whole.
- **Categories**: choosing one flashes it, like the sidebar's button.
- **Place names** from `labels.json`: the map goes there and the name pulses.
- **Coordinates**: `x z`, `x, y, z`, as F3 shows them, or a `/Map#/...` link. The spot gets the marker that a link gets (`showLocation` in `overviewer.js`).

`rank()` puts exact names first and typing mistakes last. Choosing a pin never changes which categories are hidden: a pin that isn't on the map appears alone and leaves with its pop-up (`goToPin` in `pin-popup.js`). Every flight goes through `overviewer.util.flyTo`, which lets a new one replace an unfinished one and stops at a whole zoom level when the visitor takes hold of the map. The box stays open where the map has room for a pop-up between it and the sidebar, and closes otherwise, as on a phone.

## Live position

[`live-position.js`](../../wwwroot/js/map/live-position.js) (`/Map` only, and not on touch-only devices) shows where the visitor stands in the game, on a click on the button under the search. The position comes from a program beside the game on the same PC, over `http://127.0.0.1:25588/events` (an event stream, described at the top of the file), so it never reaches the site. `connect-src` allows that address, and the program answers only the map's own origins.

- **Hidden for now:** the program isn't given out, so the button exists only in a browser that has once opened `/Map?position=on` (`?position=off` takes it away). Opening the feature to everyone means removing `isOffered()`.
- **Permission:** Chrome asks the visitor before a page may reach a program on the same PC, so the map connects only after a click, or by itself on a later visit when the permission is already given. The page can't tell a refused permission from a game that isn't running by the error, so `lost()` looks at the permission's state. A page on `localhost` needs no permission, so test that part on dev.
- **The button:** the first click shows the arrow and follows it. Dragging the map, or going somewhere else on it, ends the following; the next click follows again, and a click while following switches it off.
- **Following** moves the map only when the arrow leaves the middle part of the view, since every move loads tiles and rewrites the address.
- **Smoothness:** updates come every 100 ms, and the arrow is drawn 150 ms in the past, evenly between two of them. Its marker stays off whole pixels (Leaflet rounds them, which makes a slow one twitch). What turns is the picture inside the marker, as the marker's own transform is its place on the map.
- **Only the main world** (`minecraft:legacy`) is on the map. Anywhere else the arrow is hidden and a note says why; Zanaris uses the same coordinates for another place.
- **Position:** `fromWorldToLatLng` takes a block and gives its middle, so a player's exact x and z go in less half a block.

## Right-click menu

[`context-menu.js`](../../wwwroot/js/map/context-menu.js) (loaded on `/Map` in both modes) opens on right-click or long-press: copy a `/Map#/...` link to the spot, "Suggest a pin here…", and, when pins are drawn within 20 px of the click, "Something wrong with this pin?" (or zone, when a zone was clicked) with a picker showing each pin's icon, label and category. A "Copy position" entry (`x, y, z`, Y from `overviewer.util.hashY`) is commented out at the end of the list in `openMenu`; uncomment it to bring it back as the last entry. Both dialogs close with Cancel, Escape or the × in their top-right corner, and POST to `/api/v2/suggestion/MapPin` (the suggestion endpoint; 500 per hour per visitor; it would need a Turnstile token if `Turnstile:Enabled` is turned on, and the map page has no widget).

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
window.addEventListener('load', () => avifChecked.then(() => overviewer.util.initialize()));
```

The overlay flag is set at the top of the same file, before `initialize()`; `overviewerConfig.js` has already run because `defer` scripts execute in order.

This was broken once already (changed to `DOMContentLoaded` during a refactor — markers vanished). Don't repeat it.

## Don't put this back inline

The init scripts were inline `<script>` blocks at the bottom of `<body>` before CSP rolled out. The site-wide `script-src 'self'` directive blocks any inline script tag, so they're now external files referenced like every other script. If you move logic back into the cshtml inline, the map will silently stop initializing because the script gets blocked — but the page still renders so the bug is easy to miss locally with cached state.

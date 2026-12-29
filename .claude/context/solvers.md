# Solver modules

Read this when adding/editing a clue solver under `wwwroot/js/minescape/`.

Each solver is an independent feature module imported by `_entry.js`. The only shared mutable state is the `database` object exported from `data.js`.

## Module table

| Module | What it does |
|---|---|
| [`anagram.js`](../../wwwroot/js/minescape/anagram.js) | 7-line call to `createTypeaheadSolver({ sourceKey: 'anagrams', solutionPrefix: 'anagram', renderName: true })`. Fuzzy typeahead over `anagrams.json`; on select, renders the decoded NPC name (capitalized), tip, location URL, and a `/Map?overlay=false` iframe pin. The `renderName: true` flag is anagram-only. |
| [`beacon.js`](../../wwwroot/js/minescape/beacon.js) | Same factory call, `sourceKey: 'beacons'`, no name rendering. |
| [`chest.js`](../../wwwroot/js/minescape/chest.js) | Same factory call, `sourceKey: 'chests'`, no name rendering. |
| [`cypher.js`](../../wwwroot/js/minescape/cypher.js) | Caesar-cipher decoder. As user types, runs all 26 shifts against the unique anagram ids; if exactly one matches, renders the solution (name, location, iframe). Multi-match shows "type more characters". Pre-computes the unique-anagrams array once at module load. |
| [`map.js`](../../wwwroot/js/minescape/map.js) | Difficulty-tier radio (Beginner / Easy / Medium / Hard / Elite). Renders one card per matching `maps.json` entry, with `img/maps/<name>.webp` or, for an entry without a `name`, `no_image.svg`; clicking a card swaps in the corresponding `/Map?overlay=false` iframe. |
| [`hotcold.js`](../../wwwroot/js/minescape/hotcold.js) | Iterative narrowing. User pastes a `/Map/#/x/y/z/...` URL and a "feet to target" number; clicking Solve filters `hotcold.json` to entries within step-distance of the given distance (tiered thresholds per difficulty). Each subsequent solve narrows the suggestions set. Renders cards; selecting one drops a `/Map?overlay=false` iframe. |
| [`puzzle.js`](../../wwwroot/js/minescape/puzzle.js) | Puzzle-box (15-tile sliding-puzzle) solver. Accepts an image via file input, drag-drop, or clipboard paste. Reads the screenshot with `puzzle-recognition.js` (below), puts the state read on `#solution` as `data-state`, then dispatches to a web worker that runs an IDA* search with pattern-database heuristics (see `puzzle-algorithm.js` and `puzzle-solver.worker.js`). The worker (`puzzle-async-solver.js` starts it) downloads and unzips the three pattern DBs itself (4.4 MB, 34 MB unpacked) and keeps them; the page sends only the tiles, with an id so a late answer for an older screenshot is dropped. The Puzzle tab is the default, so the worker starts on first use of the input (pointerdown, dragenter, focus, paste or an image), not on page load; the `Minescape_DownloadsPuzzleDatabases_OnlyWhenThePuzzleBoxIsUsed` test pins that. After 2 minutes without an answer the worker is replaced and the page says so. Random boards solve in 20 ms to 1 s; only near-80-move boards run out the clock. `showSolution` works out the tiles after every move once (`solutionStates`), so any step can be drawn: a click on the picture goes to the next one, the slider under it (0 to the number of moves) to any, and the arrow keys work after a click. **Each solved tile is pre-rendered to a small offscreen `<canvas>` in `solutionTileCanvases[]` after `Solve()`; `drawStep` paints those onto the step grid so the user sees the actual picture fragments rather than grey numbered squares.** The "click this tile" highlight is a translucent red wash + thick border so the underlying image stays readable. |
| [`puzzle-recognition.js`](../../wwwroot/js/minescape/puzzle-recognition.js) | `readPuzzle(imageData)` → `{ state, solvedCells }` or `{ error }`. Finds both grids from their black frame lines (each tile has a line on its left and top; the grids' right/bottom edges may have none and the empty cell breaks the lines beside it) and fits the tile pitch to a fraction of a pixel, so any GUI scale, resized screenshots and full-screen captures read alike. Only narrow dark bands bordered by solid light count as lines, which keeps dark world backgrounds out. Tiles are matched by 8×8 averaged colour patches, closest pairs first, then `isSolvable` checks the parity: a misread swap would otherwise leave the IDA* worker searching forever. Fixtures for every case are in the `Puzzle_ReadsTheGrid_AtAnyScale` test. |
| [`light.js`](../../wwwroot/js/minescape/light.js) | Light-box (light/dark grid) solver. Sequential 9-step upload flow: Initial view, then one screenshot per labelled button A–H. After each upload, OCRs the 6×6 light grid by sampling pixel positions. Says the box is solved as soon as a screenshot shows every bulb lit (pressing the buttons in order can solve it). Otherwise computes each button's XOR matrix and searches button combinations for one that lights all 36 bulbs: `TrySolveMidWay` over the buttons seen so far after every upload, the full A–H list after the last. |
| [`ge.js`](../../wwwroot/js/minescape/ge.js) | Grand Exchange browser — three views in one `#detailsTable`. See "GE views" below for the toggle semantics. Hits `https://api.gameslabs.net/1.0.0/exchange/` (item list), `/exchange/orders/MS.*/sell`, `/exchange/orders/MS.*/buy` at startup via `Promise.allSettled`; failed endpoints surface a banner and the rest still works. Sortable by clicking the column header (`headerKinds` map drives numeric/date/text comparator, `visibleHeaders.indexOf` keeps the row-cell mapping correct when columns hide). Search box does fuzzy or exact match. Selecting an item fetches the per-item buy/sell history and renders **candlestick + volume charts** via `chart.js` + `chartjs-chart-financial` — dynamic-imported on first chart render so the main bundle stays ~47 KB instead of 350+. The theme observer recolors charts on `data-bs-theme` flip. Module init is deferred via `onFirstShow('GE', Startup)` from `tabs.js` so opening the page without visiting GE never hits the network. |
| [`tabs.js`](../../wwwroot/js/minescape/tabs.js) | Visibility state machine for the radio nav. Hides all `.main` divs except the current one, syncs `window.location.hash` on tab change, and applies links on load and on `hashchange` (see "Links" below). Exports `onFirstShow(pageId, cb)` for deferred per-tab init (used by `ge.js`). On tab change, auto-focuses the input on Anagram/Beacon/Chest/Cypher/HotCold (and synthesizes a click on it so the typeahead opens its full candidate list without the user having to type). |
| [`data.js`](../../wwwroot/js/minescape/data.js) | Fetches the five JSON lookup tables at module init (`Promise.allSettled`), exports `database` object keyed by name. Shows a top-of-page warning banner on partial failures. Module init uses **top-level await** — see `client-bundle.md`. |

## Links

`#Tab` opens a tab; `#Tab/<value>` (URI-encoded) opens something on it. `tabs.js` parses the hash, switches tab without focusing its input (which would open a dropdown over the linked entry) and calls the handler the tab's module registered with `onRoute(pageId, handler)`; a link that arrives before its module registers waits in `pendingRoute`. Modules keep the address current with `setRoute(pageId, value)` (`replaceState`, so no history entries, like tab switches) and build shareable links with `routeUrl`.

| Tab | Value | Set when |
|---|---|---|
| GE | item symbol, e.g. `#GE/MS_ABYSSAL_WHIP` (a name also resolves) | an item is opened; back to `#GE` on View Latest Offers or a player's offers |
| Anagram, Beacon, Chest | the entry's key (anagram, beacon name, clue text) | an entry is picked from the dropdown (`createTypeaheadSolver` takes `pageId`) |

Symbols rather than names for GE items, because names repeat (two "Chef's Hat" listings). The GE route waits for `itemsReady`, which resolves once Startup has the item list; the latest offers aren't drawn when an item has been opened by then.

GE rows carry `data-symbol` and `data-price`; right-clicking one opens `.ge-row-menu` (Bootstrap `dropdown-menu`) with Copy link (`routeUrl('GE', symbol)`) and Copy text (`<name> - <price with thousands separators>`). Copying uses the Clipboard API with a hidden-textarea fallback and shows a `.ge-copy-toast`.

## Shared helper modules

- [`_search.js`](../../wwwroot/js/minescape/_search.js) — `levenshteinDistance`, `fuzzyMatch`, `exactMatch`, `normalize`. Used by anagram/beacon/chest typeaheads and by `ge.js`.
- [`_typeahead.js`](../../wwwroot/js/minescape/_typeahead.js) — `attachTypeahead({inputId, resultsId, candidates, onSelect})`. Wires input + results + keyboard nav + outside-click. Used directly by `_typeahead-solver.js` (the higher-level factory) — most new solvers should reach for the factory, not this primitive.
- [`_typeahead-solver.js`](../../wwwroot/js/minescape/_typeahead-solver.js) — `createTypeaheadSolver({sourceKey, inputId, resultsId, solutionPrefix, renderName?})`. Higher-level factory that ties a database slice to a `solution-{prefix}-tip` / `-name` / `-url` / `-map` block. Backs anagram/beacon/chest in 7 lines each.
- [`_solution.js`](../../wwwroot/js/minescape/_solution.js) — `renderMapIframe(containerId, location)` builds a safe `/Map?overlay=false` iframe (`createElement` + `setAttribute` + `encodeURIComponent`, never `innerHTML` interpolation). Use this rather than building iframe markup by hand.
- [`_dom.js`](../../wwwroot/js/minescape/_dom.js) — `onDomReady(fn)` (handles top-level-await timing, see `client-bundle.md`).
- [`_screenshot-tips.js`](../../wwwroot/js/minescape/_screenshot-tips.js) — words the screenshot and paste tips under the Puzzle and Light boxes (`.tip-screenshot`, `.tip-paste`) for the visitor's system, from the user agent. The markup has a general wording for any other system.
- [`_chart.js`](../../wwwroot/js/minescape/_chart.js) — isolated Chart.js setup with static named imports for tree-shaking. Only imported via `await import(...)` from `ge.js`.

## Pattern for new typeahead-style solvers

The factory in `_typeahead-solver.js` IS the template. New solvers should be a single call:

```js
import { createTypeaheadSolver } from './_typeahead-solver.js';
createTypeaheadSolver({
    sourceKey: 'foo',                 // key into the database object
    inputId: 'FooInput',
    resultsId: 'searchResultsFoo',
    solutionPrefix: 'foo',            // maps to solution-foo-tip / -url / -map
    renderName: false,                // true ⇒ also populates solution-foo-name
});
```

Required DOM in `Index.cshtml`: an input/results pair with the IDs above, plus a `solution-{prefix}-tip`, `solution-{prefix}-url` (`<a>`), and `solution-{prefix}-map` (container for the iframe). With `renderName: true`, also a `solution-{prefix}-name`.

## GE views

`showView('latest' | 'item' | 'player')` in `ge.js` switches `#detailsTable` between three modes: `display` on the column TH ids `detailsTableItem` (the Item column) and `detailsTableUser` (the User column), the `geLatestFilter`, `geNavigation` and `viewLatestOffers` controls, and the charts:

| View         | Trigger                       | Item col | User col | Toolbar buttons visible       |
|--------------|-------------------------------|----------|----------|-------------------------------|
| Latest       | Default + "View Latest Offers"| visible  | visible  | Items/All/Buy/Sell, "Refresh", Hide users |
| Per-item     | Click an Item cell or search  | hidden   | visible  | "View Latest Offers", "Refresh", Hide users |
| User-offers  | Click a User cell             | visible  | hidden   | "View Latest Offers", "Refresh", Hide users |

Per-item rows omit the Item TD; user-offers rows omit the User TD. The sort logic in `ge.js` accounts for this via `visibleHeaders.indexOf(clickedHeader)` rather than raw column-index math, so clicking a header in any view maps to the correct row cell.

A switch happens at once, on the click: whoever calls `showView` puts rows or a message (`showTableMessage`) into the table in the same step, because rows of the view before have the wrong columns. Then `fillView(what, loading, draw)` waits for the view's data and draws it in one go, unless another view or page was opened meanwhile (`viewCount`). On a change of page or filter, and on Refresh, the old rows stay, dimmed (`.ge-loading`), until the new ones are there.

### Kept data and Refresh

The exchange changes little (2026-12-29: 4,327 offers, 2 placed in a day), so `_kept.js` keeps what it answered for a day, also between visits, in the browser's Cache storage (`exchange-1`). Each view is one copy with one time, so that a view never mixes answers from different hours:

| Key                             | Holds                                     | Requests |
|---------------------------------|-------------------------------------------|----------|
| `items`                         | the item list                             | 1        |
| `latest <mode> <page> <number>` | a page of the latest offers               | 1 to 6   |
| `item <symbol>`                 | an item's offers and daily chart          | 3        |
| `all offers`                    | every offer, for the player views         | about 47 |

- **Refresh** (`#geRefresh`) loads the view on show again and shows the age of its data (`showAge`). Other views keep their copies and ages, except the other pages of the latest offers, which have to match the refreshed one. If a refresh fails, the rows and their copy stay and a pop-up says so.
- **Newer offers seen:** `noteOffers` remembers the newest offer of each item, each player and overall. A copy from before that offer isn't used, so an item's page never lacks an offer that the user has just clicked on.
- **Player names** take a request each. `_player-names.js` collects them in `localStorage` (`gePlayerNames`) for a year. A player who changes their name shows the old one until then.
- If the kept data changes its shape, `STORE` in `_kept.js` needs a new name, otherwise the page reads old copies for a day.
- What is kept is listed on the Privacy page.

### Offers far from the market (per-item view)

Absurd offers (1 gp buys on a 20M item, sells at 9.2 quintillion) are listed, not filtered: `findUnusualOffers` puts offers `UNUSUAL_FACTOR` (20) times off the market price into a collapsed row (`tr.ge-unusual-toggle`, rows below it `tr.ge-unusual`). The market price is the last real trade on the item's daily chart (`volume > 0`; the API returns a `close: -1` placeholder for untraded items). Without one, buys are compared with the cheapest sell and every sell stays visible, as the only sign of the price (the user's call, 2026-12-27). The cost: on the few untraded items where the sell is the absurd side (Garlic: buy 26, sell 1M), the realistic buy collapses. `applyUserFilter` hides collapsed rows unless `unusualShown`, and header sorting keeps the group under its row. Only the per-item view has an item's whole order book, so the latest and user-offers views don't collapse anything.

### Item offers (per-item view)

`fetchItemOffers` pages through `/exchange/orders/^<symbol>$/<buy|sell>` with the symbol escaped, because symbols hold brackets (`MS_BLACK_SHIELD_(H)`). `/exchange/symbol/<symbol>` returns only the 27 best-priced offers a side; checked over all 1,815 items on 2026-12-29, that left out 103 sell offers of 7 items (Iron Sword has 76). `orders` had every offer the per-item answers had, back to August 2019. It returns the newest first, so `fetchItemOffers` sorts by the best price.

### Item names

Items show their in-game names. `Startup` takes them from `_item-names.js`, by the exchange's item id; the exchange makes its own names up from its symbols ("Ranged Blue Dragonhide Body" is Blue d'hide body in game). The list is generated by a script outside the repo from names recorded in game, without the stack size, healing and "- Locked" the game adds to them; building blocks from the "broken" group end in "(broken)". It holds only the names that differ, and an item missing from it shows the exchange's name.

The search matches the in-game name, the symbol and the exchange's name (`exchangeName`), and shows the symbol beside each found name. `#GE/<name>` links take either name.

### Requests to the exchange

Every request goes through `askExchange(path)` in `_exchange.js`. The API refuses an address for 10 seconds after about 100 requests in 10 seconds (measured 2026-12-29: a steady 10 a second was fine, 12 a second was refused at 116 in 10 s; it counts with a delay, so a short burst gets further; `retry-after: 10`). Its 429 comes from Cloudflare without a CORS header, so the page can't read the status: it sees a failed fetch, as without a connection.

- **Fewer requests:** pages of offers load 100 at once (showing 300 items takes 6 requests), a page of fewer than 10 offers is taken as the last, and answers are kept for a day (see above).
- **Pacing:** at most 80 requests in 10 seconds; the rest wait their turn.
- **Refusals:** a request that failed twice, while nothing else was answered and shortly after the exchange was answering, counts as refused. All requests then wait 11 seconds.
- **Other failures** are tried again for 12 seconds, longer than a refusal can last, because another tab can have caused one before the page opened.
- Whenever requests have to wait for more than a second, `whenExchangeWaits` tells `ge.js`, which asks the user to slow down and counts down (`.ge-slow-down`).

On the first load the table says "still trying" after 1.5 seconds, and the "unavailable" banner comes only when the last try for the item list fails.

### Item pictures

In the latest-offers and player views and in the search suggestions each row has the item's picture before its name (`pictureSlot`), 32 px so that the game's 16 and 32 px pictures are shown at whole multiples. They load lazily: a player can have thousands of offers, and an empty search lists every item. Rows without a picture keep its place free.

In the per-item view, `#geItemPicture`, a small tile in the toolbar left of the buttons, shows the item's picture and enlarges on hover. It sits in the toolbar so that the offers don't move when a picture appears: from 992 px wide it is placed outside the centred buttons, below that it is a 40 px tile beside them. The pictures are drawn from the models in the server's resource pack by a script outside the repo, which writes `wwwroot/img/items/<path>.<avif|webp>` and the list `_item-images.js`. The path is the exchange's item id (`minescape.weapon.iron_sword` → `weapon/iron_sword`) without `_broken`; symbols and names don't work as paths, because Oak Log is both a woodcutting item and a building block.

- 1,811 of the 1,815 items have a picture, in 1,578 files of 2.5 MB. Black Cape, Grass, Ferret and Cooked Ferret have none, because the resource pack has no texture or model for them. The looks and dyes of armour come from data recorded in game; the pack alone doesn't say which item has which.
- 3D items are AVIF 70 at 192 px with full colour resolution (4:4:4): WebP of the same size has about twice the error in bright colours. Flat items are their own 16–128 px in lossless WebP, about 0.5 KB, enlarged with `image-rendering: pixelated` up to 32 px. AVIF of the flat ones is larger at every quality measured (50 to 100) and not exact.
- One file per picture and no sprite sheet: a page shows a few dozen pictures of about 2 KB, a sheet of all of them is over 2 MB, and HTTP/2 makes extra requests cheap.
- `_item-images.js` (8 KB compressed) and `_item-names.js` (14 KB) are chunks of their own, loaded when the tab opens. The first one's `version` is the `?v=` of every picture, so they are cached for a year. Items missing from it cause no request.
- `Program.cs` maps `.avif` for the static files; .NET answers 404 for file types it doesn't know.

### Click affordances on cells

- **Item cell** (`.ge-clickable-item` + `data-item-symbol`): clicking populates the search input with the item name and runs `selectItem` (same as picking from search results). One delegated `click` on `tbody` handles all rows.
- **User cell** (`.ge-clickable-user` + `data-user-id`): clicking opens the user-offers view via `displayUserOffers(userId, userName)`.
- **Amount + Price cells** carry a native `title` tooltip via `formatTotalTitle(amount, price)` — `Total: 1.2M (1,234,567)`.

Both clickable classes live in `wwwroot/css/site.css`, NOT in `Pages/Minescape/Index.cshtml.css`. Razor's CSS isolation appends a scope attribute to rules in the isolated file; JS-built rows don't carry that attribute, so isolated `cursor: pointer` wouldn't apply.

### User-offers view

The API can't filter offers by player (or look players up by name). It does page through all offers of all items: `/exchange/orders/MS.*/<buy|sell>?page=N&pageSize=100` (100 is its maximum, 10 the default). That is about 50 requests for some 4,300 offers (2026-12-29), so `loadPlayerOffers` loads them all and picks out the player's. Asking for each of the 1,800 items instead (`/exchange/symbol/<symbol>`) runs into the API's rate limit, and misses offers of the few items that aren't in the item list.

- If a page still fails after the retries, the view says so instead of showing part of the offers.
- `fetchOffers` stops at a page without new offers or with fewer than 10, not at any that is shorter than asked for: `pageSize` is undocumented, and if the API lowered its maximum, every page would be short.
- `shownPlayer` is the player on show, null in the other views.

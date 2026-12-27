import { fuzzyMatch, exactMatch, normalize } from './_search.js';
import { onDomReady } from './_dom.js';
import { onFirstShow, onRoute, setRoute, routeUrl } from './tabs.js';

// Chart.js + financial/zoom plugins are >100 KB and only used inside this
// module. Defer the cost until the GE tab actually renders a chart. The
// registration + named imports live in _chart.js so esbuild can tree-shake
// the unused Chart.js controllers/elements (LineController, BarController,
// etc.) that are otherwise pulled in by namespace-access patterns.
let Chart;
let chartReady;
const loadChartLibrary = () => {
    if (chartReady) return chartReady;
    chartReady = import('./_chart.js').then(mod => { Chart = mod.Chart; });
    return chartReady;
};

const units = [
    { value: 1e15, symbol: 'P' },  // Peta
    { value: 1e12, symbol: 'T' },  // Tera
    { value: 1e9, symbol: 'B' },  // Billion
    { value: 1e6, symbol: 'M' },  // Million
    { value: 1e3, symbol: 'k' }   // Thousand
];
let initialOffers = [];
let items = [];
const userCache = {};
let candleChart, volumeChart;

// Set of usernames the user has checked to filter OUT of the latest-offers
// table. Persists across mode/page changes within a session so toggling Buy
// only doesn't clear the user's filter. Stale entries (users no longer in the
// current offers) stay in the Set so the filter snaps back if the user
// reappears on a different page.
const hiddenUsers = new Set();
// Whether the per-item view shows the offers far from the market price. Each
// item opens with them collapsed.
let unusualShown = false;
// Symbol of the item the per-item view shows.
let currentItemSymbol = null;
// Resolves once Startup has the item list and has drawn the latest offers, so a
// link to an item isn't drawn over by the latest-offers table.
let markItemsReady;
const itemsReady = new Promise(resolve => { markItemsReady = resolve; });
const buyIcon = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#4caf50" width="20" height="20">
  <path d="M7 18c-1.1 0-1.99.9-1.99 2S5.9 22 7 22s2-.9 2-2-.9-2-2-2zm10-6V5H6v7H4v2h2v7h2v-7h8v7h2v-7h2v-2h-2zm-2 0H8V7h8v5z"/>
</svg>`;

const sellIcon = `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="#f44336" width="20" height="20">
  <path d="M19 13H5v-2h14v2z"/>
</svg>`;

const select = document.getElementById('geItemsPerType');
for (let i = 10; i <= 300; i += 10) {
    const option = document.createElement('option');
    option.value = i;
    option.textContent = i;
    if (i === 10) option.selected = true;
        select.appendChild(option);
}

let showingInitial = true;

// Three startup network calls to api.gameslabs.net only make sense if the user
// actually opens the GE tab. tabs.js fires this on first activation (or
// immediately if the user lands on #GE).
onFirstShow('GE', Startup);

async function ViewInitialOffers() {
    try {
        document.getElementById('detailsTableItem').style.display = ''
        document.getElementById('detailsTableUser').style.display = ''
        document.getElementById('refreshUserOffersCache').style.display = 'none'
        showingInitial = true
        const settings = GetSettings()
        const pages = Array.from({ length: settings.pageRange }, (_, i) => settings.page + i)

        const sellRequests = (settings.mode === 'sell' || settings.mode === 'both')
            ? pages.map(p => fetch(`https://api.gameslabs.net/1.0.0/exchange/orders/MS.*/sell?page=${p}`))
            : []

        const buyRequests = (settings.mode === 'buy' || settings.mode === 'both')
            ? pages.map(p => fetch(`https://api.gameslabs.net/1.0.0/exchange/orders/MS.*/buy?page=${p}`))
            : []
        

        const allRequests = [...sellRequests, ...buyRequests];
        const responses = await Promise.all(allRequests);
        const jsonData = await Promise.all(responses.map(res => res.json()));

        const combinedOffers = jsonData.flat().map(entry => ({
            symbol: entry.symbol,
            type: entry.type,
            price: entry.price,
            amount: entry.amount,
            user: entry.user,
            timestamp: entry.timestamp
        }));

        initialOffers = combinedOffers.sort((a, b) => b.timestamp - a.timestamp);

        await displayInitial();
    } catch (error) {
        console.error('Error fetching data:', error);
    }
}

async function Startup() {
    const endpoints = {
        exchange: 'https://api.gameslabs.net/1.0.0/exchange/',
        sell:     'https://api.gameslabs.net/1.0.0/exchange/orders/MS.*/sell',
        buy:      'https://api.gameslabs.net/1.0.0/exchange/orders/MS.*/buy',
    };

    const fetchJson = async (url) => {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
        return res.json();
    };

    const settled = await Promise.allSettled(
        Object.values(endpoints).map(fetchJson)
    );
    const [exchange, sell, buy] = settled;
    const failed = Object.keys(endpoints).filter((_, i) => settled[i].status !== 'fulfilled');

    if (exchange.status === 'fulfilled') {
        items = exchange.value.map(entry => ({
            symbol: entry.symbol,
            name: entry.buy.name,
        }));
    }

    if (sell.status === 'fulfilled' || buy.status === 'fulfilled') {
        const sellData = sell.status === 'fulfilled' ? sell.value : [];
        const buyData  = buy.status  === 'fulfilled' ? buy.value  : [];
        initialOffers = [...sellData, ...buyData].map(entry => ({
            symbol: entry.symbol,
            type: entry.type,
            price: entry.price,
            amount: entry.amount,
            user: entry.user,
            timestamp: entry.timestamp,
        })).sort((a, b) => b.timestamp - a.timestamp);
    }

    if (failed.length > 0) {
        failed.forEach((key, i) => console.warn(
            `GE: ${key} endpoint failed:`, settled[Object.keys(endpoints).indexOf(key)].reason
        ));
        showGEUnavailableBanner(failed);
    }

    try {
        await displayInitial();
    } finally {
        markItemsReady();
    }
}

// #GE/<symbol> opens that item's offers; a name works too, as typed into the
// search box.
onRoute('GE', async value => {
    await itemsReady;
    const item = items.find(i => i.symbol === value)
        ?? items.find(i => normalize(i.name) === normalize(value));
    if (item) selectItem(item);
});

function showGEUnavailableBanner(failedKeys) {
    onDomReady(() => {
        if (document.getElementById('ge-data-warning')) return;
        const ge = document.getElementById('GE');
        if (!ge) return;
        const banner = document.createElement('div');
        banner.id = 'ge-data-warning';
        banner.className = 'alert alert-warning';
        banner.setAttribute('role', 'alert');
        banner.textContent =
            `Live Grand Exchange data is unavailable right now (${failedKeys.join(', ')}). ` +
            `Search and the offers table will be empty. Try refreshing in a few minutes.`;
        ge.prepend(banner);
    });
}

function searchItems(query) {
    const normalizedQuery = normalize(query);
    const useFuzzy = document.getElementById('fuzzySearchToggle').checked;

    const results = items.filter(item => {
        const normalizedSymbol = normalize(item.symbol);
        const normalizedName = normalize(item.name);

        if (useFuzzy) {
            return fuzzyMatch(normalizedQuery, normalizedSymbol) || fuzzyMatch(normalizedQuery, normalizedName);
        } else {
            return exactMatch(normalizedQuery, normalizedSymbol) || exactMatch(normalizedQuery, normalizedName);
        }
    });

    displaySearchResults(results);
}

function displaySearchResults(results) {
    const searchResults = document.getElementById('searchResults');
    searchResults.innerHTML = '';

    if (results.length > 0) {
        searchResults.style.display = 'block';
        results.forEach(item => {
            const div = document.createElement('div');
            div.textContent = item.name;
            div.addEventListener('click', () => {
                selectItem(item);
            });
            searchResults.appendChild(div);
        });
    } else {
        searchResults.style.display = 'none';
    }
}

let currentIndex = -1;

function updateHighlight(items) {
    items.forEach(item => item.classList.remove('highlight'));
    if (currentIndex >= 0) {
        items[currentIndex].classList.add('highlight');
        items[currentIndex].scrollIntoView({ block: 'nearest' });
    }
}

document.getElementById('searchInput').addEventListener('keydown', (e) => {
    const items = document.getElementById('searchResults').querySelectorAll("div");
    if (items.length === 0) return;

    if (e.key === 'ArrowDown') {
        e.preventDefault();
        currentIndex = (currentIndex + 1) % items.length;
        updateHighlight(items);
    } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        currentIndex = (currentIndex - 1 + items.length) % items.length;
        updateHighlight(items);
    } else if (e.key === 'Enter') {
        if (currentIndex >= 0) {
            e.preventDefault();
            document.getElementById('searchInput').value = items[currentIndex].textContent;
            items[currentIndex].click();
        }
    }
});


async function selectItem(item) {
    document.getElementById('searchInput').value = item.name;
    document.getElementById('searchResults').style.display = 'none';
    currentItemSymbol = item.symbol;
    setRoute('GE', item.symbol);

    try {
        // Reuse the user-offers cache for the symbol details endpoint — it's the
        // exact same URL/response shape, so a recent user-offers scan already
        // has this data and we can skip the network round-trip. The candles
        // endpoint is per-item-history and not part of that cache; always fetch.
        const cachedDetails = getCachedItemOffers(item.symbol);
        const detailsPromise = cachedDetails
            ? Promise.resolve(cachedDetails)
            : fetch(`https://api.gameslabs.net/1.0.0/exchange/symbol/${item.symbol}`)
                .then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); })
                .then(d => { setCachedItemOffers(item.symbol, d); return d; });

        const candlesPromise = fetch(
            `https://api.gameslabs.net/1.0.0/exchange/symbol/${item.symbol}/candles?timeFrame=day`
        ).then(r => r.json());

        const [detailsData, candlesData] = await Promise.all([detailsPromise, candlesPromise]);

        await displayDetails(detailsData, candlesData);
        displayCandlestickChart(candlesData, item.name);

    } catch (error) {
        console.error('Error fetching item details or candles:', error);
    }
}

async function resolveUser(userId) {
    if (userCache[userId]) {
        return userCache[userId];
    }
    try {
        const response = await fetch(`https://api.gameslabs.net/1.0.0/users/${userId}`);
        const data = await response.json();
        userCache[userId] = data.name;
        return data.name;
    } catch (error) {
        console.error('Error resolving user:', error);
        return userId;
    }
}

function formatNumber(num) {

    for (let i = 0; i < units.length; i++) {
        if (num >= units[i].value) {
            return (num / units[i].value).toFixed(2).replace(/\.0$/, '') + units[i].symbol;
        }
    }

    return num.toString();
}

// Builds the hover tooltip for Amount + Price cells. Shows both the
// abbreviated total (matches the column styling) and the full integer with
// thousands separators (for when precision matters).
function formatTotalTitle(amount, price) {
    const total = Number(amount) * Number(price);
    if (!Number.isFinite(total)) return 'Total: n/a';
    return `Total: ${formatNumber(total)} (${total.toLocaleString()})`;
}

async function displayInitial() {
    document.getElementById('candlesChart').style.display = 'none';
    document.getElementById('volumeChart').style.display = 'none';
    const table = document.getElementById('detailsTable');
    const tbody = table.querySelector('tbody');
    tbody.innerHTML = '';

    await Promise.all(
        [...new Set(initialOffers.map(entry => entry.user))].map(entry => resolveUser(entry))
    );

    for (const entry of initialOffers) {
        const row = document.createElement('tr');
        const username = await resolveUser(entry.user);
        row.dataset.username = username;
        row.dataset.symbol = entry.symbol;
        row.dataset.price = entry.price;
        const typeIcon = entry.type === 'buy' ? buyIcon : sellIcon;
        const item = items.find(i => i.symbol === entry.symbol);
        const itemName = item ? item.name : entry.symbol;
        const totalTitle = formatTotalTitle(entry.amount, entry.price);
        // data-item-symbol / data-user-id on the cells are the hooks for the
        // delegated click listener below (drill into per-item view / user view).
        row.innerHTML = `
          <td>
                ${typeIcon}
                <span>${entry.type.charAt(0).toUpperCase() + entry.type.slice(1)}</span>
            </td>
          <td class="ge-clickable-item" data-item-symbol="${entry.symbol}">${itemName}</td>
          <td title="${totalTitle}">${formatNumber(entry.amount)}</td>
          <td title="${totalTitle}">${formatNumber(entry.price)}</td>
          <td class="ge-clickable-user" data-user-id="${entry.user}">${username}</td>
          <td data-timestamp="${entry.timestamp}">${new Date(entry.timestamp).toLocaleString()}</td>
        `;
        tbody.appendChild(row);
    }

    table.style.display = 'table';
    rebuildUserFilterDropdown(initialOffers.map(o => userCache[o.user] ?? o.user));
    applyUserFilter();
}

// Offers this far from the market price go into a collapsed row in the
// per-item view: buys at 1/UNUSUAL_FACTOR of it or less, sells at
// UNUSUAL_FACTOR times or more. They stay a click away rather than filtered out.
const UNUSUAL_FACTOR = 20;

// The market price is the item's last real trade on the daily chart (the chart
// can hold a placeholder candle with no volume). Without one, buys are measured
// against the cheapest sell and every sell stays visible: sells are the only
// sign of the item's price then.
function findUnusualOffers(data, candles) {
    const trades = Array.isArray(candles) ? candles.filter(c => c.volume > 0 && c.close > 0) : [];
    const lastTrade = trades.length
        ? trades.reduce((a, b) => (b.timestamp > a.timestamp ? b : a)).close
        : null;
    const cheapestSell = Math.min(...data.sell.map(o => o.price));
    const buyReference = lastTrade ?? (Number.isFinite(cheapestSell) ? cheapestSell : null);
    const offers = new Set([
        ...(buyReference ? data.buy.filter(o => o.price * UNUSUAL_FACTOR <= buyReference) : []),
        ...(lastTrade ? data.sell.filter(o => o.price >= UNUSUAL_FACTOR * lastTrade) : []),
    ]);
    return { offers, lastTrade };
}

// The collapsed row: how many offers are far from the market price, and a
// button that shows or hides them below it.
function unusualToggleRow({ offers, lastTrade }) {
    const row = document.createElement('tr');
    row.className = 'ge-unusual-toggle';
    const cell = document.createElement('td');
    cell.colSpan = 6;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn btn-link btn-sm p-0 align-baseline';
    const label = () => `${unusualShown ? '▾ Hide' : '▸ Show'} ${offers.size} `
        + `offer${offers.size === 1 ? '' : 's'} far from the market price`;
    button.textContent = label();
    button.setAttribute('aria-expanded', 'false');
    button.addEventListener('click', () => {
        unusualShown = !unusualShown;
        button.textContent = label();
        button.setAttribute('aria-expanded', String(unusualShown));
        applyUserFilter();
    });
    const note = document.createElement('span');
    note.className = 'text-body-secondary ms-2 small';
    note.textContent = lastTrade !== null
        ? `buys at 1/${UNUSUAL_FACTOR} or less, sells at ${UNUSUAL_FACTOR}× or more of the last trade (${formatNumber(lastTrade)})`
        : `no trades yet: buys at 1/${UNUSUAL_FACTOR} or less of the cheapest sell`;
    cell.append(button, note);
    row.appendChild(cell);
    return row;
}

async function displayDetails(data, candles) {
    await loadChartLibrary();
    showingInitial = false
    document.getElementById('detailsTableItem').style.display = 'none'
    // Restore User column in case we came from the user-offers view, which hides it.
    document.getElementById('detailsTableUser').style.display = ''
    document.getElementById('refreshUserOffersCache').style.display = 'none'
    document.getElementById('geLatestFilter').style.display = 'none'
    document.getElementById('geNavigation').classList.remove("d-flex")
    document.getElementById('geNavigation').classList.add("d-none")
    document.getElementById('viewLatestOffers').style.display = ''
    const table = document.getElementById('detailsTable')
    const tbody = table.querySelector('tbody')
    tbody.innerHTML = ''

    const combined = [...data.buy, ...data.sell]
    const unusual = findUnusualOffers(data, candles)
    unusualShown = false

    // Resolve usernames for THIS item's offers in parallel — the per-item buy/sell
    // history may include users we haven't seen on the latest-offers page.
    await Promise.all(
        [...new Set(combined.map(entry => entry.user))].map(entry => resolveUser(entry))
    )

    const offerRow = async entry => {
        const row = document.createElement('tr')
        const username = await resolveUser(entry.user)
        row.dataset.username = username
        row.dataset.symbol = entry.symbol ?? currentItemSymbol
        row.dataset.price = entry.price
        const typeIcon = entry.type === 'buy' ? buyIcon : sellIcon
        const totalTitle = formatTotalTitle(entry.amount, entry.price);
        row.innerHTML = `
          <td style="display: flex; align-items: center; gap: 6px;">
                ${typeIcon}
                <span>${entry.type.charAt(0).toUpperCase() + entry.type.slice(1)}</span>
            </td>
          <td title="${totalTitle}">${formatNumber(entry.amount)}</td>
          <td title="${totalTitle}">${formatNumber(entry.price)}</td>
          <td class="ge-clickable-user" data-user-id="${entry.user}">${username}</td>
          <td data-timestamp="${entry.timestamp}">${new Date(entry.timestamp).toLocaleString()}</td>
        `
        return row
    }

    // Offers near the market price first, then the collapsed row with the rest.
    for (const entry of combined.filter(e => !unusual.offers.has(e))) {
        tbody.appendChild(await offerRow(entry))
    }
    if (unusual.offers.size > 0) {
        tbody.appendChild(unusualToggleRow(unusual))
        for (const entry of combined.filter(e => unusual.offers.has(e))) {
            const row = await offerRow(entry)
            row.classList.add('ge-unusual')
            tbody.appendChild(row)
        }
    }

    table.style.display = 'table'
    // Per-item view shares the same hiddenUsers Set as the latest view, so a
    // filter applied here also applies after going back to View Latest Offers.
    rebuildUserFilterDropdown(combined.map(o => userCache[o.user] ?? o.user));
    applyUserFilter();
}

// ----- Per-item offer cache + rate-limit-aware fetch --------------------

// Twelve-hour LRU-ish cache of `/exchange/symbol/{s}` responses, keyed by
// symbol. Backed by localStorage so the cache survives reloads (the user
// view fans out one request per item, which is heavy without caching).
// Entries are JSON: { data, expiresAt }.
const ITEM_OFFER_TTL_MS = 12 * 60 * 60 * 1000;
const ITEM_OFFER_CACHE_PREFIX = 'geItemOffers:';

function getCachedItemOffers(symbol) {
    try {
        const raw = localStorage.getItem(ITEM_OFFER_CACHE_PREFIX + symbol);
        if (!raw) return null;
        const entry = JSON.parse(raw);
        if (!entry || typeof entry.expiresAt !== 'number' || Date.now() > entry.expiresAt) {
            localStorage.removeItem(ITEM_OFFER_CACHE_PREFIX + symbol);
            return null;
        }
        return entry.data;
    } catch { return null; }
}

function setCachedItemOffers(symbol, data) {
    try {
        localStorage.setItem(
            ITEM_OFFER_CACHE_PREFIX + symbol,
            JSON.stringify({ data, expiresAt: Date.now() + ITEM_OFFER_TTL_MS })
        );
    } catch (e) {
        // Quota or disabled storage — silently degrade to no caching.
        console.warn('GE cache write failed:', e);
    }
}

function clearItemOffersCache() {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k && k.startsWith(ITEM_OFFER_CACHE_PREFIX)) keys.push(k);
    }
    keys.forEach(k => localStorage.removeItem(k));
}

const sleep = ms => new Promise(r => setTimeout(r, ms));

// ----- Global rate-limit pause + probe -----------------------------------
//
// When ANY scanner-worker gets 429/503:
//   1. Sets `pausePromise` — the gate every worker awaits before its next fetch.
//   2. Aborts every currently-in-flight scanner request via AbortController, so
//      the other workers stop banging on the rate-limited API immediately
//      (they don't even wait for their own 429 to come back).
//   3. Runs a single-threaded probe loop on the triggering URL until the API
//      returns something other than 429/503.
//   4. Clears the gate. Aborted workers loop back and retry their items.
// Items only give up if they hit MAX_PAUSE_CYCLES rounds of "the probe finished
// but my retry still got 429" — meaning the API never gave a usable window.
let pausePromise = null;
const PROBE_DEADLINE_MS = 5 * 60 * 1000;

// Every scanner fetch registers its AbortController here so a pause-trigger
// can cancel all of them at once. The probe inside pauseAndProbe uses raw
// fetch (not fetchAbortable) and therefore CAN'T cancel itself.
const inFlightControllers = new Set();

async function fetchAbortable(url) {
    const controller = new AbortController();
    inFlightControllers.add(controller);
    try {
        return await fetch(url, { signal: controller.signal });
    } finally {
        inFlightControllers.delete(controller);
    }
}

function abortAllInFlight() {
    for (const c of inFlightControllers) {
        try { c.abort(); } catch { /* already aborted */ }
    }
}

async function waitForUnpaused() {
    while (pausePromise) await pausePromise;
}

// Returns true if the API recovered (or another worker already finished the
// probe), false if our own probe hit the deadline without recovering.
async function pauseAndProbe(probeUrl, initialWaitMs, onPauseChange) {
    if (pausePromise) {
        // Piggy-back on the ongoing probe instead of starting a new one.
        await pausePromise;
        return true;
    }

    let resolvePause;
    pausePromise = new Promise(r => { resolvePause = r; });
    onPauseChange?.(true);

    // Cancel everyone else's in-flight scanner requests so the API gets the
    // probe ONLY for the duration of recovery. Order matters: pausePromise must
    // be set BEFORE we abort, so aborted workers see the gate when they loop.
    abortAllInFlight();

    const deadline = Date.now() + PROBE_DEADLINE_MS;
    let recovered = false;

    try {
        // Initial wait honors whatever the server told us via Retry-After.
        await sleep(initialWaitMs);

        let attempt = 0;
        while (Date.now() < deadline) {
            try {
                const r = await fetch(probeUrl);
                if (r.status !== 429 && r.status !== 503) {
                    // Drain the body so the connection closes cleanly. We
                    // discard the value — workers will refetch through the
                    // normal cache path.
                    if (r.ok) await r.text().catch(() => {});
                    recovered = true;
                    return true;
                }
                const ra = parseInt(r.headers.get('Retry-After') || '', 10);
                const wait = Number.isFinite(ra) && ra > 0
                    ? ra * 1000
                    : Math.min((2 ** Math.min(attempt, 5)) * 1000, 30_000);
                attempt++;
                await sleep(wait);
            } catch {
                // Network blip during probe — keep trying within the deadline.
                await sleep(Math.min((2 ** Math.min(attempt, 5)) * 1000, 30_000));
                attempt++;
            }
        }
        return false;
    } finally {
        pausePromise = null;
        resolvePause();
        onPauseChange?.(false);
    }
}

// Fetch a single symbol's offers. Three failure modes, each retried differently:
//   * Aborted by the pause system → loop back, wait for the probe, retry. No
//     count against either budget (the cancel wasn't our fault).
//   * Network error → exponential backoff, up to maxRetries.
//   * 429/503 → trigger (or piggy-back on) the global pause. Counts toward
//     MAX_PAUSE_CYCLES; we give up after 3 rounds of recovered-then-still-429.
async function fetchItemOffersWithBackoff(symbol, maxRetries = 2, onPauseChange = null) {
    const MAX_PAUSE_CYCLES = 3;
    let networkAttempts = 0;
    let pauseCycles = 0;

    while (true) {
        await waitForUnpaused();

        let res;
        try {
            res = await fetchAbortable(`https://api.gameslabs.net/1.0.0/exchange/symbol/${symbol}`);
        } catch (err) {
            // AbortError = killed by the pause system; loop back and retry.
            if (err && err.name === 'AbortError') continue;
            if (networkAttempts >= maxRetries) throw err;
            networkAttempts++;
            await sleep((2 ** networkAttempts) * 500);
            continue;
        }

        if (res.status === 429 || res.status === 503) {
            if (pauseCycles >= MAX_PAUSE_CYCLES) {
                throw new Error(`Rate-limited (${pauseCycles} pause cycles)`);
            }
            pauseCycles++;
            const ra = parseInt(res.headers.get('Retry-After') || '', 10);
            const initialWait = Number.isFinite(ra) && ra > 0 ? ra * 1000 : 2000;
            await pauseAndProbe(
                `https://api.gameslabs.net/1.0.0/exchange/symbol/${symbol}`,
                initialWait,
                onPauseChange,
            );
            continue;
        }

        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
    }
}

// Run an array of () => Promise tasks with a concurrency cap. Returns settled
// results in input order, same shape as Promise.allSettled.
async function runWithConcurrency(tasks, concurrency) {
    const results = new Array(tasks.length);
    let next = 0;
    async function worker() {
        while (true) {
            const i = next++;
            if (i >= tasks.length) return;
            try {
                results[i] = { status: 'fulfilled', value: await tasks[i]() };
            } catch (reason) {
                results[i] = { status: 'rejected', reason };
            }
        }
    }
    await Promise.all(Array.from({ length: concurrency }, worker));
    return results;
}

// Remember the last user we scanned so the Refresh button can re-run for them.
let lastUserOffersTarget = null;

// ----- User-offers view --------------------------------------------------

// Scan every item's buy+sell history for offers from a single user. There's no
// API endpoint for "all offers by user X", so we issue one /symbol/{s} request
// per known item. Requests are concurrency-limited (5 in flight) with retry on
// 429/503, and successful responses cache for 12 hours in localStorage. The
// Refresh button clears the cache and re-runs this function.
async function displayUserOffers(userId, userName) {
    showingInitial = false;
    setRoute('GE', null);
    document.getElementById('candlesChart').style.display = 'none';
    document.getElementById('volumeChart').style.display = 'none';
    document.getElementById('detailsTableItem').style.display = '';
    document.getElementById('detailsTableUser').style.display = 'none';
    document.getElementById('geLatestFilter').style.display = 'none';
    document.getElementById('geNavigation').classList.remove('d-flex');
    document.getElementById('geNavigation').classList.add('d-none');
    document.getElementById('viewLatestOffers').style.display = '';
    document.getElementById('refreshUserOffersCache').style.display = '';

    lastUserOffersTarget = { userId, userName };

    const table = document.getElementById('detailsTable');
    const tbody = table.querySelector('tbody');

    if (!items.length) {
        tbody.innerHTML = '<tr><td colspan="6" class="text-center text-muted">No item list loaded — try View Latest Offers first.</td></tr>';
        table.style.display = 'table';
        return;
    }

    // Progress row. Single row that updates in place — innerHTML rewrites are
    // fine at this scale (one tick per item completion, ~hundreds of items).
    const total = items.length;
    let completed = 0;
    let cacheHits = 0;
    let rateLimitedFailures = 0;
    let pauseCount = 0;
    let isPaused = false;
    const renderProgress = () => {
        const cacheNote = cacheHits > 0 ? ` (${cacheHits} cached)` : '';
        const statusNote = isPaused
            ? ` — <span class="text-warning">API rate-limited, probing for recovery...</span>`
            : '';
        tbody.innerHTML = `<tr><td colspan="6" class="text-center text-muted">
            Scanning <span id="ge-user-scan-progress"></span> / ${total} items for <strong></strong>${cacheNote}${statusNote}
        </td></tr>`;
        tbody.querySelector('strong').textContent = userName;
        tbody.querySelector('#ge-user-scan-progress').textContent = completed;
    };
    renderProgress();
    table.style.display = 'table';

    // Single shared callback — the global pause flips at most one worker at a
    // time, so counting toggles is safe even without locking.
    const onPauseChange = (paused) => {
        isPaused = paused;
        if (paused) pauseCount++;
        renderProgress();
    };

    // One task per item. Cache hits resolve synchronously-fast; cache misses
    // go through the rate-limit-aware fetch that pauses ALL workers on 429.
    const tasks = items.map(item => async () => {
        const cached = getCachedItemOffers(item.symbol);
        if (cached) {
            cacheHits++;
            completed++;
            renderProgress();
            return { item, data: cached };
        }
        try {
            const data = await fetchItemOffersWithBackoff(item.symbol, 2, onPauseChange);
            setCachedItemOffers(item.symbol, data);
            return { item, data };
        } catch (e) {
            if (/Rate-limited/.test(String(e?.message))) rateLimitedFailures++;
            throw e;
        } finally {
            completed++;
            renderProgress();
        }
    });

    const responses = await runWithConcurrency(tasks, 5);

    const userOffers = [];
    let failedCount = 0;
    for (const res of responses) {
        if (res.status !== 'fulfilled') { failedCount++; continue; }
        const { item, data } = res.value;
        const all = [...(data.buy || []), ...(data.sell || [])];
        for (const offer of all) {
            if (offer.user !== userId) continue;
            userOffers.push({ ...offer, symbol: item.symbol, itemName: item.name });
        }
    }
    userOffers.sort((a, b) => b.timestamp - a.timestamp);

    tbody.innerHTML = '';

    if (failedCount > 0) {
        const note = document.createElement('tr');
        note.innerHTML = `<td colspan="6" class="text-center text-warning small"></td>`;
        const reason = rateLimitedFailures >= failedCount / 2
            ? `the API stayed rate-limited through ${pauseCount} recovery probes — Refresh to retry`
            : `network errors prevented some lookups`;
        note.querySelector('td').textContent =
            `${failedCount} of ${items.length} item lookups failed (${reason}). Results below may be incomplete.`;
        tbody.appendChild(note);
    }

    if (!userOffers.length) {
        const empty = document.createElement('tr');
        empty.innerHTML = `<td colspan="6" class="text-center text-muted"></td>`;
        empty.querySelector('td').textContent = `No active offers found for ${userName}.`;
        tbody.appendChild(empty);
        // Still rebuild the dropdown so the badge state stays consistent.
        rebuildUserFilterDropdown([userName]);
        applyUserFilter();
        return;
    }

    for (const entry of userOffers) {
        const row = document.createElement('tr');
        row.dataset.username = userName;
        row.dataset.symbol = entry.symbol;
        row.dataset.price = entry.price;
        const typeIcon = entry.type === 'buy' ? buyIcon : sellIcon;
        const totalTitle = formatTotalTitle(entry.amount, entry.price);
        row.innerHTML = `
          <td>
                ${typeIcon}
                <span>${entry.type.charAt(0).toUpperCase() + entry.type.slice(1)}</span>
            </td>
          <td class="ge-clickable-item" data-item-symbol="${entry.symbol}">${entry.itemName}</td>
          <td title="${totalTitle}">${formatNumber(entry.amount)}</td>
          <td title="${totalTitle}">${formatNumber(entry.price)}</td>
          <td data-timestamp="${entry.timestamp}">${new Date(entry.timestamp).toLocaleString()}</td>
        `;
        tbody.appendChild(row);
    }

    // The dropdown shows only this user; the filter persists across views so
    // if they were already hidden, the green dot stays lit (rows hide too).
    rebuildUserFilterDropdown([userName]);
    applyUserFilter();
}

const observer = new MutationObserver(() => {
    const newColors = getThemeColors();

    if (candleChart) {
        candleChart.options.scales.x.ticks.color = newColors.textColor;
        candleChart.options.scales.x.grid.color = newColors.gridColor;
        candleChart.options.scales.y.ticks.color = newColors.textColor;
        candleChart.options.scales.y.grid.color = newColors.gridColor;
        candleChart.options.plugins.tooltip.bodyColor = newColors.textColor;
        candleChart.options.plugins.tooltip.titleColor = newColors.textColor;
        candleChart.update();
    }

    if (volumeChart) {
        volumeChart.options.scales.x.ticks.color = newColors.textColor;
        volumeChart.options.scales.x.grid.color = newColors.gridColor;
        volumeChart.options.scales.y.ticks.color = newColors.textColor;
        volumeChart.options.scales.y.grid.color = newColors.gridColor;
        volumeChart.options.scales.y.title.color = newColors.textColor;
        volumeChart.options.plugins.tooltip.bodyColor = newColors.textColor;
        volumeChart.options.plugins.tooltip.titleColor = newColors.textColor;
        volumeChart.update();
    }
});

observer.observe(document.documentElement, {
    attributes: true,
    attributeFilter: ['data-bs-theme']
});

function isDarkTheme() {
    return document.documentElement.getAttribute('data-bs-theme') === 'dark';
}

function getThemeColors() {
    const isDark = isDarkTheme();
    return {
        textColor: isDark ? '#ffffff' : '#000000',
        textColorPopup: isDark ? '#ffffff' : '#ffffff',
        gridColor: isDark ? '#444444' : '#dddddd',
        bgColor: isDark ? '#1e1e1e' : '#ffffff'
    };
}

function displayCandlestickChart(candles, name) {
    const colors = getThemeColors();

    const ctx = document.getElementById('candlesChart').getContext('2d');

    const formattedData = candles.map(candle => {
        let open = candle.open;
        let close = candle.close;

        let adjustedOpen = open;
        let adjustedClose = close;
        if (open === close) {
            adjustedOpen += 0.5;
            adjustedClose -= 0.5;
        }

        return {
            x: candle.timestamp,
            o: adjustedOpen,
            h: candle.high,
            l: candle.low,
            c: adjustedClose,
            realO: open,
            realC: close
        };
    });

    if (candleChart) {
        candleChart.destroy();
    }

    candleChart = new Chart(ctx, {
        type: 'candlestick',
        data: {
            datasets: [{
                label: ``,
                data: formattedData,
                color: {
                    up: '#00ff00',
                    down: '#ff0000',
                    unchanged: '#999'
                }
            }]
        },
        options: {
            responsive: true,
            scales: {
                x: {
                    type: 'time',
                    time: {
                        unit: 'day'
                    },
                    ticks: {
                        color: colors.textColor
                    },
                    grid: {
                        color: colors.gridColor
                    }
                },
                y: {
                    ticks: {
                        color: colors.textColor
                    },
                    grid: {
                        color: colors.gridColor
                    }
                }
            },
            plugins: {
                legend: {
                    display: false
                },
                tooltip: {
                    callbacks: {
                        label: function (context) {
                            const dataPoint = context.raw;
                            return [
                                `Open: ${dataPoint.realO}`,
                                `High: ${dataPoint.h}`,
                                `Low: ${dataPoint.l}`,
                                `Close: ${dataPoint.realC}`
                            ];
                        }
                    },
                    bodyColor: colors.textColorPopup,
                    titleColor: colors.textColorPopup
                }
            },
            elements: {
                candlestick: {
                    borderWidth: {
                        top: 2,
                        bottom: 2
                    }
                }
            }
        }
    });

    document.getElementById('candlesChart').style.display = 'block';

    const volumectx = document.getElementById('volumeChart').getContext('2d');

    const formattedVolumeData = candles.map(candle => ({
        x: candle.timestamp,
        y: candle.volume
    }));

    if (volumeChart) {
        volumeChart.destroy();
    }

    volumeChart = new Chart(volumectx, {
        type: 'bar',
        data: {
            datasets: [{
                label: `Volume`,
                data: formattedVolumeData,
                backgroundColor: 'rgba(0, 123, 255, 0.5)',
                borderColor: 'rgba(0, 123, 255, 1)',
                borderWidth: 1
            }]
        },
        options: {
            responsive: true,
            scales: {
                x: {
                    type: 'time',
                    time: {
                        unit: 'day'
                    },
                    ticks: {
                        maxRotation: 0,
                        autoSkip: true,
                        color: colors.textColor
                    },
                    grid: {
                        color: colors.gridColor
                    }
                },
                y: {
                    beginAtZero: true,
                    title: {
                        display: true,
                        text: 'Volume'
                    },
                    ticks: {
                        color: colors.textColor
                    },
                    grid: {
                        color: colors.gridColor
                    }
                }
            },
            plugins: {
                zoom: {
                    zoom: {
                        wheel: {
                            enabled: true
                        },
                        mode: 'x',
                        onZoom: syncZoom
                    },
                    pan: {
                        enabled: true,
                        mode: 'x',
                        onPan: syncZoom
                    }
                },
                legend: {
                    display: false
                },
                tooltip: {
                    mode: 'index',
                    intersect: false,
                    bodyColor: colors.textColor,
                    titleColor: colors.textColor
                }
            }
        }
    });

    document.getElementById('volumeChart').style.display = 'block';
}

function syncZoom({ chart }) {
    const min = chart.scales.x.min;
    const max = chart.scales.x.max;

    if (chart === candleChart) {
        volumeChart.options.scales.x.min = min;
        volumeChart.options.scales.x.max = max;
        volumeChart.update('none');
    } else if (chart === volumeChart) {
        candleChart.options.scales.x.min = min;
        candleChart.options.scales.x.max = max;
        candleChart.update('none');
    }
}

function GetSettings() {
    const page = parseInt(document.querySelector('#geNavigation button:not(.generic).active')?.textContent) || 1
    const pageRange = parseInt(document.getElementById('geItemsPerType')?.value) / 10 || 1
    const selectedRadio = document.querySelector('input[name="GE"]:checked')
    let mode = 'both';
    if (selectedRadio) {
        if (selectedRadio.id === 'geSell') mode = 'sell'
        else if (selectedRadio.id === 'geBuy') mode = 'buy'
    }
    return { page, pageRange, mode }
}

function UpdateLabels() {
    const genericButtons = document.querySelectorAll('#geNavigation .generic')
    let currentPage = parseInt(document.querySelector('#geNavigation button:not(.generic).active')?.textContent) || 1
    const firstButton = genericButtons[0]
    const previousButton = genericButtons[1]

    firstButton.disabled = currentPage <= 1
    previousButton.disabled = currentPage <= 1
}

const genericButtons = document.querySelectorAll('#geNavigation .generic');
genericButtons.forEach(button => {
    button.addEventListener('click', function () {
        const buttonText = this.textContent

        let currentPage = parseInt(document.querySelector('#geNavigation button:not(.generic).active')?.textContent) || 1

        if (buttonText === 'First')
            currentPage = 1
        else if (buttonText === 'Previous' && currentPage > 1)
            currentPage--
        else if (buttonText === 'Next')
            currentPage++

        let startPage = currentPage <= 3 ? 1 : currentPage - 2

        numberedButtons.forEach((button, index) => {
            const pageNum = startPage + index

            if (pageNum === currentPage)
                button.classList.add('active')
            else
                button.classList.remove('active')

            button.textContent = pageNum
        });

        UpdateLabels()
        ViewInitialOffers()
    });
});

const numberedButtons = document.querySelectorAll('#geNavigation button:not(.generic)');
numberedButtons.forEach(button => {
    button.addEventListener('click', function () {
        //let currentPage = parseInt(document.querySelector('#geNavigation button:not(.generic).active')?.textContent) || 1;
        numberedButtons.forEach(btn => btn.classList.remove('active'))

        const newPage = parseInt(this.textContent) || 1
        let startPage = newPage <= 3 ? 1 : newPage - 2

        numberedButtons.forEach((button, index) => {
            const pageNum = startPage + index

            if (pageNum === newPage)
                button.classList.add('active')

            button.textContent = pageNum
        });

        UpdateLabels()
        ViewInitialOffers()
    });
});

const radioButtons = document.querySelectorAll('input[name="GE"]');
radioButtons.forEach(button => {
    button.addEventListener('change', function () {
        ViewInitialOffers();
    });
});

document.getElementById('geItemsPerType').addEventListener('change', function () {
    ViewInitialOffers();
});

document.getElementById('viewLatestOffers').addEventListener("click", function () {
    document.getElementById('geLatestFilter').style.display = '';
    document.getElementById('geNavigation').classList.remove("d-none")
    document.getElementById('geNavigation').classList.add("d-flex")
    document.getElementById('viewLatestOffers').style.display = 'none';
    setRoute('GE', null);
    ViewInitialOffers();
});

document.getElementById('refreshUserOffersCache').addEventListener('click', function () {
    if (!lastUserOffersTarget) return;
    clearItemOffersCache();
    displayUserOffers(lastUserOffersTarget.userId, lastUserOffersTarget.userName);
});

// Debounce the typeahead so fuzzyMatch over the full item list runs at most
// once per ~120ms of typing rather than on every keystroke.
let searchDebounce;
const debouncedSearch = (value) => {
    clearTimeout(searchDebounce);
    searchDebounce = setTimeout(() => searchItems(value), 120);
};

document.getElementById('searchInput').addEventListener('input', (e) => {
    debouncedSearch(e.target.value);
});

document.getElementById('searchInput').addEventListener('click', (e) => {
    clearTimeout(searchDebounce);
    searchItems(e.target.value);
    currentIndex = -1;
});

window.addEventListener('click', function (e) {
    if (!document.getElementById('searchInput').contains(e.target) &&
        !document.getElementById('searchResults').contains(e.target)) {
        document.getElementById('searchResults').style.display = 'none';
    }
});

document.getElementById('fuzzySearchToggle').addEventListener('change', () => {
    const currentQuery = document.getElementById('searchInput').value;
    document.getElementById('searchInput').focus();
    searchItems(currentQuery);
});

onDomReady(function () {
    const table = document.getElementById('detailsTable');
    const headers = Array.from(table.querySelectorAll('th'));

    // Each column's semantic role. Looking it up by header text keeps the sort
    // independent of column index, which differs between views: the latest view
    // shows all 6 columns, the per-item view hides Item, and the user-offers
    // view hides User. Rendered rows omit the hidden column's TD entirely, so
    // clicked-header index alone is unreliable.
    const headerKinds = {
        Type: 'text',
        Item: 'text',
        Amount: 'number',
        Price: 'number',
        User: 'text',
        Timestamp: 'date',
    };
    const headerText = h => h.textContent.replace(/[▲▼]/g, '').trim();

    // sortDirection is keyed by header NAME, not header index, so toggling
    // "Amount" stays consistent across views even though Amount's column
    // position changes when other columns hide.
    const sortDirection = {};

    headers.forEach(header => {
        header.style.cursor = 'pointer';
        header.addEventListener('click', () => {
            if (header.style.display === 'none') return;
            sortTableByHeader(header);
            updateSortIcons(header);
        });
    });

    function sortTableByHeader(clickedHeader) {
        const tbody = table.querySelector('tbody');
        const rowsArray = Array.from(tbody.querySelectorAll('tr:not(.ge-unusual-toggle)'));

        // Map the clicked header to its index AMONG VISIBLE HEADERS — that
        // matches the corresponding TD index in each row (rows have no cell
        // for hidden columns).
        const visibleHeaders = headers.filter(h => h.style.display !== 'none');
        const visIdx = visibleHeaders.indexOf(clickedHeader);
        if (visIdx < 0) return;

        const name = headerText(clickedHeader);
        const kind = headerKinds[name] || 'text';
        sortDirection[name] = !sortDirection[name];
        const asc = sortDirection[name];

        rowsArray.sort((a, b) => {
            const aCell = a.children[visIdx];
            const bCell = b.children[visIdx];
            if (!aCell || !bCell) return 0;

            if (kind === 'number') {
                const aNum = parseAbbreviatedNumber(aCell.innerText.trim());
                const bNum = parseAbbreviatedNumber(bCell.innerText.trim());
                return asc ? aNum - bNum : bNum - aNum;
            }
            if (kind === 'date') {
                const aTs = parseInt(aCell.getAttribute('data-timestamp'), 10) || 0;
                const bTs = parseInt(bCell.getAttribute('data-timestamp'), 10) || 0;
                return asc ? aTs - bTs : bTs - aTs;
            }
            return asc
                ? aCell.innerText.trim().localeCompare(bCell.innerText.trim())
                : bCell.innerText.trim().localeCompare(aCell.innerText.trim());
        });

        // Offers far from the market price stay grouped under their collapsed row.
        const isUnusual = row => row.classList.contains('ge-unusual');
        rowsArray.filter(row => !isUnusual(row)).forEach(row => tbody.appendChild(row));
        const toggle = tbody.querySelector('tr.ge-unusual-toggle');
        if (toggle) tbody.appendChild(toggle);
        rowsArray.filter(isUnusual).forEach(row => tbody.appendChild(row));
    }

    function updateSortIcons(activeHeader) {
        headers.forEach(h => h.querySelector('.sort-icon')?.remove());
        const icon = document.createElement('span');
        icon.className = 'sort-icon';
        icon.style.marginLeft = '5px';
        icon.style.position = 'absolute';
        icon.textContent = sortDirection[headerText(activeHeader)] ? '▲' : '▼';
        activeHeader.appendChild(icon);
    }
});

// ----- Clickable Item / User cells --------------------------------------

// Single delegated listener handles both Item and User clicks. Item-cell click
// drills into the per-item chart view; User-cell click opens the user-offers
// view that aggregates every offer from that user across all items.
document.getElementById('detailsTable').querySelector('tbody').addEventListener('click', (e) => {
    const itemCell = e.target.closest('td[data-item-symbol]');
    if (itemCell) {
        const item = items.find(i => i.symbol === itemCell.dataset.itemSymbol);
        if (!item) return;
        // Mirror the search-result-click flow: populate the search box so the
        // user sees what was selected, then drive the same selectItem pipeline.
        document.getElementById('searchInput').value = item.name;
        document.getElementById('searchResults').style.display = 'none';
        selectItem(item);
        return;
    }

    const userCell = e.target.closest('td[data-user-id]');
    if (userCell) {
        displayUserOffers(userCell.dataset.userId, userCell.textContent.trim());
    }
});

// ----- Right-click menu on offer rows ----------------------------------

// Every offer row carries data-symbol and data-price. "Copy link" copies the
// link to the row's item (#GE/<symbol>), "Copy text" the item name and price.
let rowMenu = null;

function closeRowMenu() {
    rowMenu?.remove();
    rowMenu = null;
}

document.getElementById('detailsTable').querySelector('tbody').addEventListener('contextmenu', (e) => {
    const row = e.target.closest('tr[data-symbol]');
    if (!row) return;
    e.preventDefault();
    closeRowMenu();

    const item = items.find(i => i.symbol === row.dataset.symbol);
    const name = item ? item.name : row.dataset.symbol;
    const price = Number(row.dataset.price).toLocaleString('en-US');

    const menu = document.createElement('div');
    menu.className = 'dropdown-menu show shadow-sm ge-row-menu';
    menu.setAttribute('role', 'menu');
    menu.style.position = 'fixed';
    const add = (label, text, done) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'dropdown-item';
        button.setAttribute('role', 'menuitem');
        button.textContent = label;
        button.addEventListener('click', () => {
            closeRowMenu();
            copyText(text, done);
        });
        menu.appendChild(button);
    };
    add('Copy link', routeUrl('GE', row.dataset.symbol), 'Link copied');
    add('Copy text', `${name} - ${price}`, 'Text copied');
    document.body.appendChild(menu);

    // Open at the pointer, kept inside the window.
    const box = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(0, Math.min(e.clientX, window.innerWidth - box.width - 4))}px`;
    menu.style.top = `${Math.max(0, Math.min(e.clientY, window.innerHeight - box.height - 4))}px`;
    rowMenu = menu;
});

document.addEventListener('click', (e) => {
    if (rowMenu && !rowMenu.contains(e.target)) closeRowMenu();
});
document.addEventListener('contextmenu', (e) => {
    if (!e.defaultPrevented) closeRowMenu();
});
document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeRowMenu();
});
window.addEventListener('scroll', closeRowMenu, true);
window.addEventListener('resize', closeRowMenu);

async function copyText(text, done) {
    try {
        await navigator.clipboard.writeText(text);
    } catch {
        // No Clipboard API (plain http, or permission refused): copy through a
        // hidden textarea instead.
        const area = document.createElement('textarea');
        area.value = text;
        area.setAttribute('readonly', '');
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
    }
    const toast = document.createElement('div');
    toast.className = 'ge-copy-toast position-fixed bottom-0 start-50 translate-middle-x mb-4 px-3 py-2 rounded small shadow';
    // The page's colours inverted, so it stands out in light and dark themes.
    toast.style.background = 'var(--bs-emphasis-color)';
    toast.style.color = 'var(--bs-body-bg)';
    toast.style.zIndex = '1080';
    toast.setAttribute('role', 'status');
    toast.textContent = done;
    document.body.appendChild(toast);
    setTimeout(() => toast.remove(), 1500);
}

// ----- User filter ------------------------------------------------------

function applyUserFilter() {
    const tbody = document.getElementById('detailsTable').querySelector('tbody');
    let hiddenCount = 0;
    tbody.querySelectorAll('tr').forEach(row => {
        const byUser = hiddenUsers.has(row.dataset.username ?? '');
        const collapsed = row.classList.contains('ge-unusual') && !unusualShown;
        row.style.display = byUser || collapsed ? 'none' : '';
        if (byUser) hiddenCount++;
    });

    // Bottom-row badge (next to page numbers; only rendered in latest view).
    const badge = document.getElementById('geHiddenCount');
    document.getElementById('geHiddenCountValue').textContent = hiddenCount;
    badge.style.visibility = hiddenCount > 0 ? '' : 'hidden';

    // Button indicator — small dot to the left of "Hide users". Always visible:
    // gray when no users are filtered, green when at least one is. Visible in
    // both latest and per-item views.
    const btnBadge = document.getElementById('geHideUsersCount');
    btnBadge.classList.toggle('bg-success', hiddenCount > 0);
    btnBadge.classList.toggle('bg-secondary', hiddenCount === 0);
}

// Takes the raw username array for the rows currently in the table (called by
// both displayInitial and displayDetails). Dedupes, sorts, and re-renders the
// dropdown contents while preserving the checked state from hiddenUsers.
function rebuildUserFilterDropdown(usernames) {
    const list = document.getElementById('geUserFilterList');
    const empty = document.getElementById('geUserFilterEmpty');
    list.innerHTML = '';

    const usernamesInView = [...new Set(usernames)].sort((a, b) => a.localeCompare(b));

    if (!usernamesInView.length) {
        empty.style.display = '';
        syncToggleAll();
        return;
    }
    empty.style.display = 'none';

    for (const name of usernamesInView) {
        // Use a <label> as the wrapper so clicking anywhere in the row toggles
        // the checkbox (labels associate with their nested input automatically).
        const wrapper = document.createElement('label');
        wrapper.className = 'd-flex align-items-center gap-2 py-1 mb-0 prevent-select';
        wrapper.style.cursor = 'pointer';

        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'form-check-input m-0 flex-shrink-0';
        input.checked = hiddenUsers.has(name);

        const text = document.createElement('span');
        text.className = 'small';
        text.textContent = name;

        wrapper.appendChild(input);
        wrapper.appendChild(text);

        input.addEventListener('change', () => {
            if (input.checked) hiddenUsers.add(name);
            else hiddenUsers.delete(name);
            syncToggleAll();
            applyUserFilter();
        });

        list.appendChild(wrapper);
    }
    syncToggleAll();
}

function syncToggleAll() {
    const toggleAll = document.getElementById('geUserFilterToggleAll');
    const checkboxes = document.querySelectorAll('#geUserFilterList .form-check-input');
    const total = checkboxes.length;
    const checked = [...checkboxes].filter(c => c.checked).length;
    toggleAll.checked = total > 0 && checked === total;
    toggleAll.indeterminate = checked > 0 && checked < total;
}

document.getElementById('geUserFilterToggleAll').addEventListener('change', function () {
    const newState = this.checked;
    document.querySelectorAll('#geUserFilterList .form-check-input').forEach(cb => {
        cb.checked = newState;
        const name = cb.nextElementSibling.textContent;
        if (newState) hiddenUsers.add(name);
        else hiddenUsers.delete(name);
    });
    this.indeterminate = false;
    applyUserFilter();
});

function parseAbbreviatedNumber(value) {
    const multipliers = {
        k: 1_000,
        m: 1_000_000,
        b: 1_000_000_000,
        t: 1_000_000_000_000,
        p: 1_000_000_000_000_000
    };

    const match = value.toLowerCase().match(/^([\d,.]+)([kmbtpe]?)$/);

    if (!match) return parseFloat(value.replace(/,/g, '')) || 0;

    const [, num, suffix] = match;
    const cleanNum = parseFloat(num.replace(/,/g, ''));

    return cleanNum * (multipliers[suffix] || 1);
}
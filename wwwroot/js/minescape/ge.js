import { fuzzyMatch, exactMatch, normalize } from './_search.js';
import { onDomReady } from './_dom.js';
import { onFirstShow, onRoute, setRoute, routeUrl } from './tabs.js';
import { askExchange, whenExchangeWaits } from './_exchange.js';
import { keep, dropOldCopies } from './_kept.js';
import { loadPlayerNames, playerName } from './_player-names.js';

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
// The exchange's items: symbol, name as in the game, the exchange's own name
// for it, and the address of its picture, null without one.
let items = [];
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
// Symbol of the item the per-item view shows, null in the other views.
let currentItemSymbol = null;
// Resolves once Startup has the item list, which links to items wait for.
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

// ----- Loading and drawing a view ----------------------------------------

// Counts the views and pages opened: what loads late must not draw over the one
// opened after it.
let viewCount = 0;
// The data on show as JSON, null while there is only a message or the rows of
// the page before.
let drawnData = null;
// When the data on show was loaded, null without any.
let loadedAt = null;

const refreshButton = document.getElementById('geRefresh');

// Switches the toolbar, the table's columns and the charts to a view: 'latest',
// 'item' or 'player'. Its rows follow at once or after a message, so that the
// rows of the view before never stay under it.
function showView(view) {
    const show = (id, shown) => { document.getElementById(id).style.display = shown ? '' : 'none'; };
    show('geLatestFilter', view === 'latest');
    show('viewLatestOffers', view !== 'latest');
    // The columns that would say the same in every row.
    show('detailsTableItem', view !== 'item');
    show('detailsTableUser', view !== 'player');
    show('candlesChart', false);
    show('volumeChart', false);
    const navigation = document.getElementById('geNavigation');
    navigation.classList.toggle('d-flex', view === 'latest');
    navigation.classList.toggle('d-none', view !== 'latest');
    document.getElementById('detailsTable').classList.remove('ge-loading');
    if (view !== 'item') hideItemPicture();
    drawnData = null;
    showAge(null);
    viewCount++;
}

// Draws what `loading` gives, as { data, at }, into the view just opened or
// refreshed. Until then, and if it fails, rows already on show stay.
async function fillView(what, loading, draw) {
    const count = viewCount;
    const isShown = () => count === viewCount;
    refreshButton.disabled = true;
    try {
        // Rows need the items' names.
        const [{ data, at }] = await Promise.all([loading, itemsReady]);
        if (!isShown()) return;
        // The same rows stay as they are: the user may have sorted them.
        const json = JSON.stringify(data);
        if (json !== drawnData) draw(data);
        drawnData = json;
        showAge(at);
    } catch (error) {
        console.error(`GE: loading ${what} failed:`, error);
        if (!isShown()) return;
        if (drawnData) {
            const toast = showToast("Couldn't load newer offers, the exchange isn't answering. Try again in a moment.", 'ge-refresh-failed');
            setTimeout(() => toast.remove(), 4000);
        } else {
            showTableMessage(`Couldn't load ${what}, the exchange isn't answering. Use Refresh to try again.`, 'text-warning');
        }
    }
    document.getElementById('detailsTable').classList.remove('ge-loading');
    refreshButton.disabled = false;
}

// The age on the Refresh button.
function showAge(at) {
    loadedAt = at;
    const minutes = Math.floor((Date.now() - at) / 60_000);
    const hours = Math.floor(minutes / 60);
    document.getElementById('geDataAge').textContent = at === null ? ''
        : minutes < 1 ? 'just now'
        : hours < 1 ? `${minutes} min ago`
        : hours < 24 ? `${hours} h ago`
        : `${Math.floor(hours / 24)} d ago`;
    refreshButton.title = at === null ? 'Load the offers again'
        : `Loaded ${new Date(at).toLocaleString()}. Click to load the offers again.`;
}
setInterval(() => showAge(loadedAt), 30_000);

refreshButton.addEventListener('click', () => {
    document.getElementById('detailsTable').classList.add('ge-loading');
    const now = Date.now();
    if (shownPlayer) fillPlayerView(shownPlayer, now);
    else if (currentItemSymbol) fillItemView(items.find(i => i.symbol === currentItemSymbol), now);
    // The first load failed.
    else if (!items.length) Startup();
    else fillLatestView(now);
});

// The time of the newest offer seen of each item (by symbol), player (by id) and
// of all. A copy from before that would hide an offer the user has just seen.
const newestSeen = new Map();

function noteOffers(offers) {
    for (const { symbol, user, timestamp } of offers) {
        for (const key of [symbol, user, 'all']) {
            if (timestamp > (newestSeen.get(key) ?? 0)) newestSeen.set(key, timestamp);
        }
    }
}

const newestOf = key => newestSeen.get(key) ?? 0;

// ----- Latest offers -----------------------------------------------------

// Pages loaded before the last refresh don't match those loaded after it.
let latestRefreshedAt = 0;

const latestKey = ({ page, itemsPerType, mode }) => `latest ${mode} ${page} ${itemsPerType}`;

async function loadLatest(settings, notBefore = 0) {
    // The API gives at most OFFERS_PER_PAGE at once, so a longer page comes in equal parts.
    const { page, itemsPerType, mode } = settings;
    let parts = Math.ceil(itemsPerType / OFFERS_PER_PAGE);
    while (itemsPerType % parts) parts++;
    const queries = Array.from({ length: parts }, (_, i) =>
        `page=${(page - 1) * parts + i + 1}&pageSize=${itemsPerType / parts}`);
    const types = mode === 'both' ? ['sell', 'buy'] : [mode];
    const copy = await keep(latestKey(settings), async () => {
        const loaded = await Promise.all(types.flatMap(type =>
            queries.map(query => askExchange(`exchange/orders/MS.*/${type}?${query}`))));
        return newestFirst(loaded.flat());
    }, Math.max(notBefore, latestRefreshedAt, newestOf('all')));
    latestRefreshedAt = Math.max(latestRefreshedAt, notBefore);
    noteOffers(copy.data);
    await loadPlayerNames(copy.data.map(offer => offer.user));
    return copy;
}

function newestFirst(entries) {
    return entries.map(({ symbol, type, price, amount, user, timestamp }) =>
        ({ symbol, type, price, amount, user, timestamp })).sort((a, b) => b.timestamp - a.timestamp);
}

function fillLatestView(notBefore) {
    return fillView('the offers', loadLatest(GetSettings(), notBefore), displayLatest);
}

// Shows the latest offers. On a change of page or filter the rows are dimmed
// until the new ones are there.
function ViewInitialOffers() {
    const returning = Boolean(currentItemSymbol || shownPlayer);
    shownPlayer = null;
    currentItemSymbol = null;
    showView('latest');
    if (returning) showTableMessage('Loading the latest offers…', 'text-muted');
    else document.getElementById('detailsTable').classList.add('ge-loading');
    fillLatestView();
}

async function Startup() {
    // Frees the browser's storage: it can hold over a thousand of these item
    // copies, and nothing reads them.
    try {
        for (const key of Object.keys(localStorage)) {
            if (key.startsWith('geItemOffers:')) localStorage.removeItem(key);
        }
    } catch { /* storage blocked */ }

    setTimeout(dropOldCopies, 5000);

    document.getElementById('ge-data-warning')?.remove();
    showView('latest');
    const count = viewCount;
    showTableMessage('Loading offers…', 'text-muted');
    const slowNotice = setTimeout(() => {
        if (count === viewCount) showTableMessage('The exchange is slow to answer, still trying…', 'text-muted');
    }, 1500);
    const filled = fillLatestView();

    // Without the lists the page works, only without pictures or in-game names.
    const [exchange, names, images] = await Promise.all([
        keep('items', () => askExchange('exchange/')).catch(error => {
            console.error('GE: loading the items failed:', error);
            showGEUnavailableBanner();
        }),
        import('./_item-names.js').then(list => list.names, () => ({})),
        import('./_item-images.js').catch(() => null),
    ]);
    items = (exchange?.data ?? []).map(entry => ({
        symbol: entry.symbol,
        name: names[entry.buy.item] ?? entry.buy.name,
        exchangeName: entry.buy.name,
        picture: images && pictureUrl(images, entry.buy.item),
    }));
    markItemsReady();
    await filled;
    clearTimeout(slowNotice);
}

// #GE/<symbol> opens that item's offers; its name in the game or on the
// exchange works too.
onRoute('GE', async value => {
    await itemsReady;
    const item = items.find(i => i.symbol === value)
        ?? items.find(i => [i.name, i.exchangeName].some(name => normalize(name) === normalize(value)));
    if (item) selectItem(item);
});

function showGEUnavailableBanner() {
    onDomReady(() => {
        if (document.getElementById('ge-data-warning')) return;
        const ge = document.getElementById('GE');
        if (!ge) return;
        const banner = document.createElement('div');
        banner.id = 'ge-data-warning';
        banner.className = 'alert alert-warning';
        banner.setAttribute('role', 'alert');
        banner.textContent =
            'Live Grand Exchange data is unavailable right now, so the search finds no items. ' +
            'Use Refresh to try again in a few minutes.';
        ge.prepend(banner);
    });
}

function searchItems(query) {
    const normalizedQuery = normalize(query);
    const useFuzzy = document.getElementById('fuzzySearchToggle').checked;

    const matches = useFuzzy ? fuzzyMatch : exactMatch;
    const results = items.filter(item => [item.symbol, item.name, item.exchangeName]
        .some(text => matches(normalizedQuery, normalize(text))));

    displaySearchResults(results);
}

// An item's row in the search suggestions. Each is built once: new rows on every
// key press would make the pictures blink and take longer.
const suggestionRows = new Map();

function suggestionRow(item) {
    let row = suggestionRows.get(item);
    if (!row) {
        row = document.createElement('div');
        const name = document.createElement('span');
        name.textContent = item.name;
        const symbol = document.createElement('span');
        symbol.className = 'ge-result-symbol';
        symbol.textContent = item.symbol;
        const text = document.createElement('span');
        text.className = 'ge-result-text';
        text.append(name, symbol);
        row.innerHTML = pictureSlot(item);
        row.append(text);
        row.addEventListener('click', () => selectItem(item));
        suggestionRows.set(item, row);
    }
    row.classList.remove('highlight');
    return row;
}

function displaySearchResults(results) {
    const searchResults = document.getElementById('searchResults');
    currentIndex = -1;
    searchResults.replaceChildren(...results.map(suggestionRow));
    searchResults.style.display = results.length > 0 ? 'block' : 'none';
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
            items[currentIndex].click();
        }
    }
});


// ----- Item pictures -----------------------------------------------------

// The address of an item's picture, null for an item without one, by the
// exchange's id ("minescape.weapon.iron_sword"). Items from the "broken" group
// of building blocks look like the whole block.
function pictureUrl({ version, avif, webp }, id) {
    const name = id?.replace(/^minescape\./, '').replace(/_broken$/, '').replaceAll('.', '/');
    const type = avif.includes(name) ? 'avif' : webp.includes(name) ? 'webp' : null;
    return type && `/img/items/${name}.${type}?v=${version}`;
}

// Pictures this small are the item's own pixels, which stay sharp when enlarged.
function keepPixelsSharp(image) {
    image.classList.toggle('ge-item-pixels', image.naturalWidth <= 32);
}

// An item's picture in a list. Without one its place stays free, so the names
// line up.
function pictureSlot(item) {
    const image = item?.picture
        ? `<img src="${item.picture}" alt="" loading="lazy" decoding="async" draggable="false">`
        : '';
    return `<span class="ge-row-picture">${image}</span>`;
}

// The Item cell of an offer row: the item's picture and name.
function itemCell(symbol) {
    const item = items.find(i => i.symbol === symbol);
    return `<td class="ge-clickable-item" data-item-symbol="${symbol}">
              <span class="ge-row-item">${pictureSlot(item)}<span>${item?.name ?? symbol}</span></span>
            </td>`;
}

// Both events only reach the lists while they are captured.
for (const list of [document.querySelector('#detailsTable tbody'), document.getElementById('searchResults')]) {
    list.addEventListener('load', e => keepPixelsSharp(e.target), true);
    // A browser that can't show the picture's format.
    list.addEventListener('error', e => e.target.remove(), true);
}

async function showItemPicture(item) {
    if (!item.picture) return hideItemPicture();
    const image = new Image();
    image.alt = item.name;
    image.src = item.picture;
    try {
        await image.decode();
    } catch {
        // A browser that can't show the picture's format.
        if (currentItemSymbol === item.symbol) hideItemPicture();
        return;
    }
    if (currentItemSymbol !== item.symbol) return;
    keepPixelsSharp(image);
    const slot = document.getElementById('geItemPicture');
    slot.replaceChildren(image);
    slot.hidden = false;
}

function hideItemPicture() {
    document.getElementById('geItemPicture').hidden = true;
}

function selectItem(item) {
    document.getElementById('searchInput').value = item.name;
    document.getElementById('searchResults').style.display = 'none';
    currentItemSymbol = item.symbol;
    shownPlayer = null;
    setRoute('GE', item.symbol);
    showView('item');
    showItemPicture(item);
    showTableMessage(`Loading offers for ${item.name}…`, 'text-muted');
    fillItemView(item);
}

function fillItemView(item, notBefore) {
    fillView(`the offers for ${item.name}`, loadItem(item.symbol, notBefore), ({ offers, candles }) => {
        displayDetails(offers, candles);
        if (!offers.buy.length && !offers.sell.length) {
            showTableMessage(`Nobody is buying or selling ${item.name} right now.`, 'text-muted');
        }
        displayCandlestickChart(candles, item.name);
    });
}

// An item's offers and daily chart, as { offers: { buy, sell }, candles }.
async function loadItem(symbol, notBefore = 0) {
    const load = async () => {
        const [offers, candles] = await Promise.all([
            fetchItemOffers(symbol),
            askExchange(`exchange/symbol/${symbol}/candles?timeFrame=day`),
        ]);
        return { offers, candles };
    };
    const [copy] = await Promise.all([
        keep(`item ${symbol}`, load, Math.max(notBefore, newestOf(symbol))),
        loadChartLibrary(),
    ]);
    const offers = [...copy.data.offers.buy, ...copy.data.offers.sell];
    noteOffers(offers);
    await loadPlayerNames(offers.map(offer => offer.user));
    return copy;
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

// A message in place of the offers.
function showTableMessage(text, style) {
    const table = document.getElementById('detailsTable');
    const tbody = table.querySelector('tbody');
    tbody.innerHTML = `<tr><td colspan="6" class="text-center ${style}"></td></tr>`;
    tbody.querySelector('td').textContent = text;
    table.style.display = 'table';
}

function displayLatest(offers) {
    const table = document.getElementById('detailsTable');
    const tbody = table.querySelector('tbody');
    tbody.innerHTML = '';

    for (const entry of offers) {
        const row = document.createElement('tr');
        const username = playerName(entry.user);
        row.dataset.username = username;
        row.dataset.symbol = entry.symbol;
        row.dataset.price = entry.price;
        const typeIcon = entry.type === 'buy' ? buyIcon : sellIcon;
        const totalTitle = formatTotalTitle(entry.amount, entry.price);
        // data-item-symbol / data-user-id on the cells are the hooks for the
        // delegated click listener below (drill into per-item view / user view).
        row.innerHTML = `
          <td>
                ${typeIcon}
                <span>${entry.type.charAt(0).toUpperCase() + entry.type.slice(1)}</span>
            </td>
          ${itemCell(entry.symbol)}
          <td title="${totalTitle}">${formatNumber(entry.amount)}</td>
          <td title="${totalTitle}">${formatNumber(entry.price)}</td>
          <td class="ge-clickable-user" data-user-id="${entry.user}">${username}</td>
          <td data-timestamp="${entry.timestamp}">${new Date(entry.timestamp).toLocaleString()}</td>
        `;
        tbody.appendChild(row);
    }

    table.style.display = 'table';
    rebuildUserFilterDropdown(offers.map(o => playerName(o.user)));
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

function displayDetails(data, candles) {
    const table = document.getElementById('detailsTable')
    const tbody = table.querySelector('tbody')
    tbody.innerHTML = ''

    const combined = [...data.buy, ...data.sell]
    const unusual = findUnusualOffers(data, candles)
    unusualShown = false

    const offerRow = entry => {
        const row = document.createElement('tr')
        const username = playerName(entry.user)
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
        tbody.appendChild(offerRow(entry))
    }
    if (unusual.offers.size > 0) {
        tbody.appendChild(unusualToggleRow(unusual))
        for (const entry of combined.filter(e => unusual.offers.has(e))) {
            const row = offerRow(entry)
            row.classList.add('ge-unusual')
            tbody.appendChild(row)
        }
    }

    table.style.display = 'table'
    // Per-item view shares the same hiddenUsers Set as the latest view, so a
    // filter applied here also applies after going back to View Latest Offers.
    rebuildUserFilterDropdown(combined.map(o => playerName(o.user)));
    applyUserFilter();
}

// ----- All offers on the exchange ----------------------------------------

const OFFERS_PER_PAGE = 100; // the most the API gives
const SHORTEST_FULL_PAGE = 10; // what the API gives when not asked for a size

// All buy or sell offers of the items whose symbol matches the pattern. Goes on
// until a page brings nothing new or fewer offers than any full page has. The
// size of the pages is up to the API, so fewer than asked for doesn't mean the end.
async function fetchOffers(symbolPattern, type, pagesAtOnce) {
    const offers = new Map(); // by id: an offer placed meanwhile moves the others down, so one can come twice
    const path = `exchange/orders/${encodeURIComponent(symbolPattern)}/${type}`;
    for (let first = 1; ; first += pagesAtOnce) {
        const pages = await Promise.all(Array.from({ length: pagesAtOnce }, (_, i) =>
            askExchange(`${path}?page=${first + i}&pageSize=${OFFERS_PER_PAGE}`)));
        for (const page of pages) {
            if (page.every(offer => offers.has(offer.id))) return [...offers.values()];
            for (const offer of page) offers.set(offer.id, offer);
            if (page.length < SHORTEST_FULL_PAGE) return [...offers.values()];
        }
    }
}

// One item's offers, the best price first. /exchange/symbol/<symbol> gives them
// too, but no more than 27 a side.
async function fetchItemOffers(symbol) {
    const pattern = `^${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
    const [buy, sell] = await Promise.all([fetchOffers(pattern, 'buy', 1), fetchOffers(pattern, 'sell', 1)]);
    const olderFirst = (a, b) => a.timestamp - b.timestamp;
    return {
        buy: buy.sort((a, b) => b.price - a.price || olderFirst(a, b)),
        sell: sell.sort((a, b) => a.price - b.price || olderFirst(a, b)),
    };
}

// ----- User-offers view --------------------------------------------------

// The player whose offers are shown, null in the other views.
let shownPlayer = null;

function displayUserOffers(userId, userName) {
    shownPlayer = { userId, userName };
    currentItemSymbol = null;
    setRoute('GE', null);
    showView('player');
    showTableMessage(`Looking for ${userName}'s offers…`, 'text-muted');
    fillPlayerView(shownPlayer);
}

function fillPlayerView({ userId, userName }, notBefore) {
    fillView(`${userName}'s offers`, loadPlayerOffers(userId, notBefore), offers => displayPlayer(userName, offers));
}

// The API can't filter offers by player, so this picks them out of all offers on
// the exchange, about 50 requests.
async function loadPlayerOffers(userId, notBefore = 0) {
    const { data, at } = await keep('all offers', async () =>
        (await Promise.all([fetchOffers('MS.*', 'buy', 3), fetchOffers('MS.*', 'sell', 3)])).flat(),
        Math.max(notBefore, newestOf(userId)));
    noteOffers(data);
    return { data: newestFirst(data.filter(offer => offer.user === userId)), at };
}

function displayPlayer(userName, userOffers) {
    const tbody = document.getElementById('detailsTable').querySelector('tbody');
    tbody.innerHTML = '';
    if (!userOffers.length) showTableMessage(`No active offers found for ${userName}.`, 'text-muted');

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
          ${itemCell(entry.symbol)}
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
    const itemsPerType = parseInt(document.getElementById('geItemsPerType')?.value) || 10
    const selectedRadio = document.querySelector('input[name="GE"]:checked')
    let mode = 'both';
    if (selectedRadio) {
        if (selectedRadio.id === 'geSell') mode = 'sell'
        else if (selectedRadio.id === 'geBuy') mode = 'buy'
    }
    return { page, itemsPerType, mode }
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
    setRoute('GE', null);
    ViewInitialOffers();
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
    const toast = showToast(done, 'ge-copy-toast');
    setTimeout(() => toast.remove(), 1500);
}

// A short message at the bottom of the window. The caller removes it.
function showToast(text, className) {
    const toast = document.createElement('div');
    toast.className = `${className} position-fixed bottom-0 start-50 translate-middle-x mb-4 px-3 py-2 rounded small shadow`;
    // The page's colours inverted, so it stands out in light and dark themes.
    toast.style.background = 'var(--bs-emphasis-color)';
    toast.style.color = 'var(--bs-body-bg)';
    toast.style.zIndex = '1080';
    // Without a width, half the window would be the most it gets.
    toast.style.width = 'max-content';
    toast.style.maxWidth = 'calc(100vw - 2rem)';
    toast.setAttribute('role', 'status');
    toast.textContent = text;
    document.body.appendChild(toast);
    return toast;
}

// Says that requests have to wait for the exchange's limit, and counts down.
let slowDownToast = null;
let slowDownUntil = 0;

whenExchangeWaits(until => {
    slowDownUntil = Math.max(slowDownUntil, until);
    if (slowDownToast) return;
    slowDownToast = showToast('Too many requests to the exchange, please slow down a little.', 'ge-slow-down');
    const countdown = document.createElement('span');
    countdown.setAttribute('aria-hidden', 'true'); // would be read out every second
    slowDownToast.append(countdown);
    const tick = () => {
        const left = Math.ceil((slowDownUntil - Date.now()) / 1000);
        if (left > 0) {
            countdown.textContent = ` Continuing in ${left} s…`;
            setTimeout(tick, 250);
        } else {
            slowDownToast.remove();
            slowDownToast = null;
        }
    };
    tick();
});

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
// both displayLatest and displayDetails). Dedupes, sorts, and re-renders the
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

// The exchange is only asked once the user opens the tab: tabs.js calls this then,
// or at once if the page opens on #GE. Last, as it uses all of the above.
onFirstShow('GE', Startup);

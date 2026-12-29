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
// The exchange's items: symbol, name as in the game, the exchange's own name
// for it, and id ("minescape.weapon.iron_sword").
let items = [];
// The list of item pictures (_item-images.js), null until it has loaded.
let itemImages = null;
// Counts the loads of the latest offers: one that answers late must not draw
// over the page opened after it.
let latestLoad = 0;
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
// Symbol of the item the per-item view shows, null in the other views.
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
    shownPlayer = null;
    currentItemSymbol = null;
    hideItemPicture();
    const load = ++latestLoad;
    try {
        document.getElementById('detailsTableItem').style.display = ''
        document.getElementById('detailsTableUser').style.display = ''
        document.getElementById('refreshUserOffers').style.display = 'none'
        showingInitial = true
        const settings = GetSettings()
        const pages = Array.from({ length: settings.pageRange }, (_, i) => settings.page + i)

        const sellRequests = (settings.mode === 'sell' || settings.mode === 'both')
            ? pages.map(p => fetchPatiently(`https://api.gameslabs.net/1.0.0/exchange/orders/MS.*/sell?page=${p}`))
            : []

        const buyRequests = (settings.mode === 'buy' || settings.mode === 'both')
            ? pages.map(p => fetchPatiently(`https://api.gameslabs.net/1.0.0/exchange/orders/MS.*/buy?page=${p}`))
            : []
        

        const jsonData = await Promise.all([...sellRequests, ...buyRequests]);
        // Another page or view was opened meanwhile.
        if (load !== latestLoad || currentItemSymbol || shownPlayer) return;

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
    // Frees the browser's storage: it can hold over a thousand of these item
    // copies, and nothing reads them.
    try {
        for (const key of Object.keys(localStorage)) {
            if (key.startsWith('geItemOffers:')) localStorage.removeItem(key);
        }
    } catch { /* storage blocked */ }

    const endpoints = {
        exchange: 'https://api.gameslabs.net/1.0.0/exchange/',
        sell:     'https://api.gameslabs.net/1.0.0/exchange/orders/MS.*/sell',
        buy:      'https://api.gameslabs.net/1.0.0/exchange/orders/MS.*/buy',
    };

    const load = ++latestLoad;
    const slowNotice = setTimeout(() => {
        if (load === latestLoad) showTableMessage('The exchange is slow to answer, still trying…', 'text-muted');
    }, 1500);
    const [settled, names] = await Promise.all([
        Promise.allSettled(Object.values(endpoints).map(fetchPatiently)),
        import('./_item-names.js').then(list => list.names, () => ({})),
        loadItemImages(),
    ]);
    clearTimeout(slowNotice);
    const [exchange, sell, buy] = settled;
    const failed = Object.keys(endpoints).filter((_, i) => settled[i].status !== 'fulfilled');

    if (exchange.status === 'fulfilled') {
        items = exchange.value.map(entry => ({
            symbol: entry.symbol,
            name: names[entry.buy.item] ?? entry.buy.name,
            exchangeName: entry.buy.name,
            id: entry.buy.item,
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
        if (load === latestLoad) await displayInitial();
    } finally {
        markItemsReady();
    }
}

// #GE/<symbol> opens that item's offers; its name in the game or on the
// exchange works too.
onRoute('GE', async value => {
    await itemsReady;
    const item = items.find(i => i.symbol === value)
        ?? items.find(i => [i.name, i.exchangeName].some(name => normalize(name) === normalize(value)));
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

    const matches = useFuzzy ? fuzzyMatch : exactMatch;
    const results = items.filter(item => [item.symbol, item.name, item.exchangeName]
        .some(text => matches(normalizedQuery, normalize(text))));

    displaySearchResults(results);
}

function displaySearchResults(results) {
    const searchResults = document.getElementById('searchResults');
    searchResults.innerHTML = '';

    if (results.length > 0) {
        searchResults.style.display = 'block';
        results.forEach(item => {
            const div = document.createElement('div');
            const name = document.createElement('span');
            name.textContent = item.name;
            const symbol = document.createElement('span');
            symbol.className = 'ge-result-symbol';
            symbol.textContent = item.symbol;
            div.append(name, symbol);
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
            items[currentIndex].click();
        }
    }
});


// ----- Item pictures -----------------------------------------------------

// Without the list the page works, only without pictures.
async function loadItemImages() {
    itemImages ??= await import('./_item-images.js').catch(() => null);
}

// The address of an item's picture, null for an item without one. Items from
// the "broken" group of building blocks look like the whole block.
function itemImageUrl(item) {
    if (!itemImages) return null;
    const { version, avif, webp } = itemImages;
    const name = item.id?.replace(/^minescape\./, '').replace(/_broken$/, '').replaceAll('.', '/');
    const type = avif.includes(name) ? 'avif' : webp.includes(name) ? 'webp' : null;
    return type && `/img/items/${name}.${type}?v=${version}`;
}

// Pictures this small are the item's own pixels, which stay sharp when enlarged.
function keepPixelsSharp(image) {
    image.classList.toggle('ge-item-pixels', image.naturalWidth <= 32);
}

// The Item cell of an offer row: the item's picture and name. Rows without a
// picture keep its place free, so the names line up.
function itemCell(symbol) {
    const item = items.find(i => i.symbol === symbol);
    const url = item && itemImageUrl(item);
    const picture = url ? `<img src="${url}" alt="" loading="lazy" decoding="async" draggable="false">` : '';
    return `<td class="ge-clickable-item" data-item-symbol="${symbol}">
              <span class="ge-row-item"><span class="ge-row-picture">${picture}</span><span>${item?.name ?? symbol}</span></span>
            </td>`;
}

// Both events only reach the table while they are captured.
const offerRows = document.getElementById('detailsTable').querySelector('tbody');
offerRows.addEventListener('load', e => keepPixelsSharp(e.target), true);
// A browser that can't show the picture's format.
offerRows.addEventListener('error', e => e.target.remove(), true);

async function showItemPicture(item) {
    const url = itemImageUrl(item);
    if (!url) return hideItemPicture();
    const image = new Image();
    image.alt = item.name;
    image.src = url;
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

async function selectItem(item) {
    document.getElementById('searchInput').value = item.name;
    document.getElementById('searchResults').style.display = 'none';
    currentItemSymbol = item.symbol;
    shownPlayer = null;
    setRoute('GE', item.symbol);

    try {
        const detailsPromise = fetchItemOffers(item.symbol);

        const candlesPromise = fetch(
            `https://api.gameslabs.net/1.0.0/exchange/symbol/${item.symbol}/candles?timeFrame=day`
        ).then(r => r.json());

        const [detailsData, candlesData] = await Promise.all([detailsPromise, candlesPromise]);
        // Another view was opened meanwhile.
        if (currentItemSymbol !== item.symbol) return;

        showItemPicture(item);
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

// A message in place of the offers.
function showTableMessage(text, style) {
    const table = document.getElementById('detailsTable');
    const tbody = table.querySelector('tbody');
    tbody.innerHTML = `<tr><td colspan="6" class="text-center ${style}"></td></tr>`;
    tbody.querySelector('td').textContent = text;
    table.style.display = 'table';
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
    document.getElementById('refreshUserOffers').style.display = 'none'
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

// ----- All offers on the exchange ----------------------------------------

const OFFERS_PER_PAGE = 100; // the most the API gives
const OFFERS_KEPT_MS = 2 * 60 * 1000;

const sleep = ms => new Promise(r => setTimeout(r, ms));

// Tries again after 1, 2 and 4 seconds. A page can't tell the API's rate limit
// from a network error: both can arrive as a failed fetch.
async function fetchPatiently(url) {
    for (let wait = 1000; ; wait *= 2) {
        try {
            const res = await fetch(url);
            if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
            return await res.json();
        } catch (error) {
            if (wait > 4000) throw error;
            await sleep(wait);
        }
    }
}

// All buy or sell offers of the items whose symbol matches the pattern. Goes on
// until a page brings nothing new: an empty one after the last offer. The size
// of the pages is up to the API, so a short one doesn't mean the end.
async function fetchOffers(symbolPattern, type, pagesAtOnce) {
    const offers = new Map(); // by id: an offer placed meanwhile moves the others down, so one can come twice
    const url = `https://api.gameslabs.net/1.0.0/exchange/orders/${encodeURIComponent(symbolPattern)}/${type}`;
    for (let first = 1; ; first += pagesAtOnce) {
        const pages = await Promise.all(Array.from({ length: pagesAtOnce }, (_, i) =>
            fetchPatiently(`${url}?page=${first + i}&pageSize=${OFFERS_PER_PAGE}`)));
        for (const page of pages) {
            if (page.every(offer => offers.has(offer.id))) return [...offers.values()];
            for (const offer of page) offers.set(offer.id, offer);
        }
    }
}

// One item's offers, the best price first. /exchange/symbol/<symbol> gives them
// too, but no more than 27 a side.
async function fetchItemOffers(symbol) {
    const pattern = `^${symbol.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
    const [buy, sell] = await Promise.all([fetchOffers(pattern, 'buy', 2), fetchOffers(pattern, 'sell', 2)]);
    const olderFirst = (a, b) => a.timestamp - b.timestamp;
    return {
        buy: buy.sort((a, b) => b.price - a.price || olderFirst(a, b)),
        sell: sell.sort((a, b) => a.price - b.price || olderFirst(a, b)),
    };
}

// Every offer on the exchange, about 50 requests. Kept for a short while, so
// looking at several players in a row loads them once.
let allOffers = null;
let allOffersLoadedAt = 0;

async function getAllOffers() {
    if (allOffers && Date.now() - allOffersLoadedAt < OFFERS_KEPT_MS) return allOffers;
    allOffers = (await Promise.all([fetchOffers('MS.*', 'buy', 3), fetchOffers('MS.*', 'sell', 3)])).flat();
    allOffersLoadedAt = Date.now();
    return allOffers;
}

// ----- User-offers view --------------------------------------------------

// The player whose offers are shown, null in the other views.
let shownPlayer = null;

// Shows a player's offers. The API can't filter offers by player, so this picks
// them out of all of them.
async function displayUserOffers(userId, userName) {
    const player = shownPlayer = { userId, userName };
    currentItemSymbol = null;
    hideItemPicture();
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
    document.getElementById('refreshUserOffers').style.display = '';

    const tbody = document.getElementById('detailsTable').querySelector('tbody');
    showTableMessage(`Looking for ${userName}'s offers…`, 'text-muted');

    let offers;
    try {
        offers = await getAllOffers();
    } catch (error) {
        console.warn('GE: loading all offers failed:', error);
        if (shownPlayer === player) showTableMessage("Couldn't load the offers, the exchange isn't answering. Use Refresh to try again.", 'text-warning');
        return;
    }
    // Another view was opened meanwhile.
    if (shownPlayer !== player) return;

    const userOffers = offers.filter(offer => offer.user === userId).sort((a, b) => b.timestamp - a.timestamp);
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

document.getElementById('refreshUserOffers').addEventListener('click', function () {
    if (!shownPlayer) return;
    allOffers = null;
    displayUserOffers(shownPlayer.userId, shownPlayer.userName);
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
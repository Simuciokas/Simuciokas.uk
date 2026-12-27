import { onDomReady } from './_dom.js';

var radios = document.getElementById("Navigation").querySelectorAll("input")
var currentPage = "Puzzle"

// One-shot init callbacks keyed by page id. Solvers with non-trivial startup
// cost (network fetches, large library loads) register here so the cost is
// only paid when the tab is actually visited. Registration happens at module
// load; the callback fires when changePage() lands on the page (or immediately
// if registration happens while that page is already visible).
const firstShowCallbacks = new Map();

// Links open a tab, or something on it: #Tab, or #Tab/<value> with the value
// URI-encoded (a GE item's symbol, a clue's text). Modules register a handler
// per tab with onRoute and keep the address current with setRoute, which, like
// a tab switch, replaces the address instead of adding a history entry.
const routeHandlers = new Map();
// A link applied before its tab's module registered a handler waits here.
let pendingRoute = null;

export function onRoute(pageId, handler) {
    routeHandlers.set(pageId, handler);
    if (pendingRoute && pendingRoute.page === pageId) {
        const { value } = pendingRoute;
        pendingRoute = null;
        handler(value);
    }
}

export function setRoute(pageId, value) {
    if (pageId !== currentPage) return;
    history.replaceState(null, '', routeHash(pageId, value));
}

// The full link to a tab, or to something on it.
export function routeUrl(pageId, value) {
    return location.origin + location.pathname + routeHash(pageId, value);
}

function routeHash(pageId, value) {
    return value == null || value === '' ? `#${pageId}` : `#${pageId}/${encodeURIComponent(value)}`;
}

export function onFirstShow(pageId, cb) {
    if (currentPage === pageId) {
        cb();
        return;
    }
    const existing = firstShowCallbacks.get(pageId);
    firstShowCallbacks.set(pageId, existing ? () => { existing(); cb(); } : cb);
}

resetPage();

function resetPage() {
    document.querySelectorAll(".main").forEach(x => x.style.display = "none");
    document.getElementById(currentPage).style.display = ""
    radios.forEach(x => x.checked = x.value == currentPage);
}

for (let i = 0; i < radios.length; i++) {
    radios[i].addEventListener('change', function () {
        changePage(this.value);
    });
}

// Tabs whose primary action is typing into a single text field — focus that
// input as soon as the tab is shown so the user can start typing immediately.
// Keyed by page id, value is the input element id.
const autoFocusInputs = {
    Anagram: 'AnagramInput',
    Cypher:  'CypherInput',
    Beacon:  'BeaconInput',
    Chest:   'ChestInput',
    HotCold: 'HotColdMap',
};

// `linked` is set when a link opens something on the page; the address then
// stays as the link has it, and the tab's input isn't focused, which would open
// its dropdown over what the link selected.
function changePage(page, linked = false) {
    if (currentPage == page)
        return;

    document.getElementById(currentPage).style.display = "none"
    document.getElementById(page).style.display = ""
    currentPage = page

    if (!linked) history.replaceState(null, null, `#${currentPage}`);

    const cb = firstShowCallbacks.get(page);
    if (cb) {
        firstShowCallbacks.delete(page);
        cb();
    }

    // Defer to rAF so the just-revealed tab is laid out before we focus —
    // calling .focus() on an element whose ancestor was display:none milliseconds
    // ago can otherwise no-op in some browsers. The synthesized .click() also
    // triggers any click-driven dropdown the tab wires up (Anagram/Beacon/Chest
    // typeaheads render their full candidate list against an empty query); on
    // tabs without such a handler it's a harmless no-op.
    const focusId = autoFocusInputs[page];
    if (focusId && !linked) {
        requestAnimationFrame(() => {
            const el = document.getElementById(focusId);
            if (!el) return;
            el.focus();
            el.click();
        });
    }
}

function applyLink() {
    const hash = window.location.hash.substring(1)
    if (!hash) return

    const slash = hash.indexOf('/')
    const page = slash < 0 ? hash : hash.slice(0, slash)
    let value = null
    if (slash >= 0) {
        try { value = decodeURIComponent(hash.slice(slash + 1)) } catch { value = null }
    }
    const radio = Array.from(radios).find(r => r.value === page)
    if (!radio) return

    radio.checked = true
    changePage(page, !!value)
    if (!value) return
    const handler = routeHandlers.get(page)
    if (handler) handler(value)
    else pendingRoute = { page, value }
}

onDomReady(applyLink);
// A link pasted into the address bar while the page is open.
window.addEventListener('hashchange', applyLink);

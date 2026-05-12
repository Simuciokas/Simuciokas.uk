import { onDomReady } from './_dom.js';

var radios = document.getElementById("Navigation").querySelectorAll("input")
var currentPage = "Puzzle"

// One-shot init callbacks keyed by page id. Solvers with non-trivial startup
// cost (network fetches, large library loads) register here so the cost is
// only paid when the tab is actually visited. Registration happens at module
// load; the callback fires when changePage() lands on the page (or immediately
// if registration happens while that page is already visible).
const firstShowCallbacks = new Map();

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

function changePage(page) {
    if (currentPage == page)
        return;

    document.getElementById(currentPage).style.display = "none"
    document.getElementById(page).style.display = ""
    currentPage = page

    history.replaceState(null, null, `#${currentPage}`);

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
    if (focusId) {
        requestAnimationFrame(() => {
            const el = document.getElementById(focusId);
            if (!el) return;
            el.focus();
            el.click();
        });
    }
}

onDomReady(() => {
    const hash = window.location.hash.substring(1)
    if (!hash) return

    const radio = document.querySelector(`input.navRadio[value="${hash}"]`)
    if (radio) {
        radio.checked = true
        changePage(hash)
    }
});

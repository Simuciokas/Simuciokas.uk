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

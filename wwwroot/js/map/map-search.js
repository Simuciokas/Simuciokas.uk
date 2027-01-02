// Search on /Map: Ctrl + F (Cmd + F on a Mac) or the magnifier under the zoom
// buttons opens a box that finds pins, place names, categories and typed
// coordinates. A pin is flown to and its pop-up opened, a category is flashed,
// a place name is flown to and pulsed. Nothing here changes which categories
// the visitor has hidden: a pin of a hidden one shows only while its pop-up is
// open (goToPin in pin-popup.js). Styles are in css/map/overviewer.css
// (.ov-search*, .ov-found).
(() => {
    'use strict';

    const MOST_LISTED = 100;
    // How close the map goes at least, in steps out from the closest zoom.
    const PIN_ZOOM = -2;
    const PLACE_ZOOM = -3;
    // Room to leave on both sides of what was found, in px: half a wide pop-up.
    const ROOM = 180;
    const FOUND_MS = 2400; // as long as the ov-found animation runs
    // With equal matches, in this order.
    const KINDS = ['position', 'place', 'category', 'pin'];

    const MAGNIFIER = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="m15 15 6 6"/></svg>';
    const PLACE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21.5C7.5 16 5 12.5 5 9.5a7 7 0 0 1 14 0c0 3-2.5 6.5-7 12z"/><circle cx="12" cy="9.5" r="2.5"/></svg>';

    let box, input, list, note, button;
    let opener = null; // what had the focus before the box opened
    let index = null; // { labels, entries }: labels is how many place names it has
    let results = [];
    let active = -1; // the result that Enter chooses

    overviewer.util.ready(() => {
        const keys = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘F' : 'Ctrl + F';
        build(`Search the map (${keys})`);
        document.addEventListener('keydown', onShortcut);
    });

    // Leaves the browser's own search to a second press, with the box already
    // in use, and to an open dialog, which the map is behind.
    function onShortcut(e) {
        // Keyboards without Latin letters report their own in e.key.
        const f = /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === 'f' : e.code === 'KeyF';
        if (!f || !(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
        if (document.activeElement === input || document.querySelector('dialog[open]')) return;
        e.preventDefault();
        open();
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function build(title) {
        const Control = L.Control.extend({
            onAdd() {
                const bar = el('div', 'leaflet-bar');
                button = el('a', 'ov-search-open');
                button.href = '#';
                button.title = title;
                button.setAttribute('role', 'button');
                button.setAttribute('aria-label', title);
                button.innerHTML = MAGNIFIER;
                L.DomEvent.disableClickPropagation(bar);
                button.addEventListener('click', e => {
                    e.preventDefault(); // the hash is the map's position
                    if (box.hidden) open(); else close(false);
                });
                bar.append(button);
                return bar;
            },
        });
        new Control({ position: 'topleft' }).addTo(overviewer.map);

        box = el('div', 'ov-search');
        box.hidden = true;
        box.setAttribute('role', 'search');

        const bar = el('div', 'ov-search-bar');
        input = el('input');
        input.type = 'text';
        input.placeholder = 'Pin, place or coordinates';
        input.autocomplete = 'off';
        input.spellcheck = false;
        input.setAttribute('enterkeyhint', 'go');
        input.setAttribute('role', 'combobox');
        input.setAttribute('aria-label', 'Search the map');
        input.setAttribute('aria-autocomplete', 'list');
        input.setAttribute('aria-controls', 'ov-search-results');
        const dismiss = el('button', 'ov-search-close', '×');
        dismiss.type = 'button';
        dismiss.title = 'Close the search';
        dismiss.setAttribute('aria-label', dismiss.title);
        dismiss.addEventListener('click', e => close(e.detail === 0));
        bar.append(input, dismiss);

        list = el('ul', 'ov-search-results');
        list.id = 'ov-search-results';
        list.setAttribute('role', 'listbox');
        list.setAttribute('aria-label', 'Results');
        note = el('p', 'ov-search-note');
        note.setAttribute('role', 'status');
        box.append(bar, list, note);
        document.body.append(box);

        input.addEventListener('input', update);
        box.addEventListener('keydown', onKey);
        // Keeps the focus, and with it the keyboard, in the box.
        list.addEventListener('mousedown', e => e.preventDefault());
        list.addEventListener('click', e => {
            const option = e.target.closest('[role="option"]');
            if (option) choose([...list.children].indexOf(option));
        });
        update();
    }

    function open() {
        if (box.hidden) {
            opener = document.activeElement;
            box.hidden = false;
            button.setAttribute('aria-expanded', 'true');
            update();
        }
        input.focus();
        input.select();
    }

    // Closed from the keyboard, the focus goes back to where it was.
    function close(byKeyboard) {
        box.hidden = true;
        button.setAttribute('aria-expanded', 'false');
        input.blur(); // hiding it does that only at the next redraw
        if (byKeyboard) opener?.focus({ preventScroll: true });
        opener = null;
    }

    function onKey(e) {
        if (e.key === 'Escape') {
            close(true);
        } else if (e.target !== input || e.isComposing) {
            return;
        } else if (e.key === 'Enter') {
            if (active >= 0) choose(active);
        } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            const count = list.children.length;
            if (count) activate((active + (e.key === 'ArrowDown' ? 1 : count - 1)) % count);
        } else {
            return;
        }
        e.preventDefault();
    }

    // ---- What can be found ----

    function tileset() {
        return overviewer.current_layer[overviewer.current_world].tileSetConfig;
    }

    // As people type it: "Legends' Guild" is "legends guild", "Al-Kharid" is
    // "al kharid".
    function plain(text) {
        return text.normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase()
            .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
    }

    function entry(kind, name, about, icon, go, more = '') {
        const words = plain(name);
        return {
            kind, name, about, icon, go, words,
            own: words.split(' '),
            squashed: words.replaceAll(' ', ''),
            all: `${words} ${plain(more)}`,
        };
    }

    function entries() {
        // labels.js adds the place names once they have loaded.
        if (index?.labels === locationLabels.length) return index.entries;
        const found = locationLabels.map(label =>
            entry('place', label.options.place, 'Place', null, () => goToPlace(label)));
        for (const [category, group] of Object.entries(tileset().marker_groups || {})) {
            const pins = group.getLayers().filter(marker => marker.options.pin);
            if (!pins.length) continue;
            const { icon, search } = group.options;
            const more = `${category} ${search || ''}`;
            const kind = pins[0].options.pin.zone ? 'zones' : 'pins';
            const whole = entry('category', category, `Category · flash its ${pins.length} ${kind}`, icon,
                () => flash(group), more);
            // What sets it apart: most categories start with "Teleports".
            whole.known = plain(more).split(' ').filter(word => word !== 'teleports');
            found.push(whole);
            // What all has one name, like the impling zones, is found as its category.
            if (pins.length > 1 && pins.every(marker => marker.options.pin.text === pins[0].options.pin.text)) continue;
            for (const marker of pins) {
                found.push(entry('pin', marker.options.pin.text, category, marker.options.pin.icon,
                    () => goToPin(marker), more));
            }
        }
        index = { labels: locationLabels.length, entries: found };
        return found;
    }

    // How well an entry matches, best first, or -1.
    function rank(item, query, words) {
        if (item.words === query) return 0;
        const begun = among => words.every(word => among.some(other => other.startsWith(word)));
        if (item.words.startsWith(query + ' ') || (item.known && begun(item.known))) return 1;
        if (` ${item.words} `.includes(` ${query} `)) return 2; // like a beacon's code, "Va-M"
        if (item.words.startsWith(query) || begun(item.own)) return 3;
        if (words.every(word => item.words.includes(word))) return 4;
        if (words.every(word => item.all.includes(word))) return 5;
        if (query.length >= 5 && item.squashed.includes(query.replaceAll(' ', ''))) return 6;
        // A typing mistake in the longer words.
        const every = item.all.split(' ');
        if (words.every(word => item.all.includes(word) ||
            (word.length >= 5 && every.some(other => oneEditApart(word, other))))) return 7;
        return -1;
    }

    // One letter wrong, missing or too many, or two swapped.
    function oneEditApart(a, b) {
        if (Math.abs(a.length - b.length) > 1) return false;
        let start = 0;
        while (start < a.length && a[start] === b[start]) start++;
        let end = 0;
        while (end < Math.min(a.length, b.length) - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
        const [left, right] = [a.slice(start, a.length - end), b.slice(start, b.length - end)];
        return (left.length <= 1 && right.length <= 1) ||
            (left.length === 2 && right.length === 2 && left[0] === right[1] && left[1] === right[0]);
    }

    function find(text) {
        const query = plain(text);
        if (!query) return [];
        const words = query.split(' ');
        const found = [];
        for (const item of entries()) {
            const score = rank(item, query, words);
            if (score >= 0) found.push({ item, score });
        }
        found.sort((a, b) => a.score - b.score ||
            KINDS.indexOf(a.item.kind) - KINDS.indexOf(b.item.kind) ||
            a.item.name.localeCompare(b.item.name));
        const position = positionIn(text);
        return [...(position ? [position] : []), ...found.map(({ item }) => item)];
    }

    // "x z", "x, y, z", as F3 shows them or as in the map's own links
    // (#/x/y/z/...); null for anything else and for spots off the map.
    function positionIn(text) {
        const link = text.match(/#\/(-?\d+\/-?\d+\/-?\d+)(\/|$)/);
        const bare = (link ? link[1] : text).replace(/\b[xyz]+\b\s*[:=]?/gi, ' ').trim();
        if (!/^-?\d+(\.\d+)?([\s,;/]+-?\d+(\.\d+)?){1,2}[\s,;/]*$/.test(bare)) return null;
        const numbers = bare.match(/-?\d+(\.\d+)?/g).map(Number).map(Math.floor);
        const [x, y, z] = numbers.length === 3 ? numbers : [numbers[0], 64, numbers[1]];
        const latlng = L.latLng(overviewer.util.fromWorldToLatLng(x, y, z, tileset()));
        const size = overviewerConfig.CONST.tileSize; // the whole map, at zoom 0
        if (!L.latLngBounds([-size, 0], [0, size]).contains(latlng)) return null;
        return entry('position', numbers.join(', '), numbers.length === 3 ? 'Go to this position' : 'Go to this X, Z', null, () => {
            overviewer.util.hashY = y; // so that the page's link names this position
            overviewer.util.showLocation(latlng, numbers.join(', '));
            flyTo(latlng, PIN_ZOOM, () => {});
        });
    }

    // ---- The list ----

    function update() {
        results = find(input.value);
        list.replaceChildren(...results.slice(0, MOST_LISTED).map(row));
        list.scrollTop = 0;
        input.setAttribute('aria-expanded', String(results.length > 0));
        note.textContent = results.length > MOST_LISTED ? `The first ${MOST_LISTED} of ${results.length} results`
            : results.length || !input.value.trim() ? '' : 'Nothing found';
        activate(results.length ? 0 : -1);
    }

    function row({ name, about, icon }, i) {
        const node = el('li');
        node.id = `ov-search-result-${i}`;
        node.setAttribute('role', 'option');
        const picture = el('span', 'ov-search-icon');
        if (icon) {
            const image = el('img');
            image.src = icon;
            image.alt = '';
            picture.append(image);
        } else {
            picture.innerHTML = PLACE_ICON;
        }
        const text = el('span', 'ov-search-text');
        text.append(el('span', null, name), el('small', null, about));
        node.append(picture, text);
        return node;
    }

    function activate(i) {
        list.children[active]?.removeAttribute('aria-selected');
        active = i;
        const node = list.children[i];
        if (!node) {
            input.removeAttribute('aria-activedescendant');
            return;
        }
        node.setAttribute('aria-selected', 'true');
        node.scrollIntoView({ block: 'nearest' });
        input.setAttribute('aria-activedescendant', node.id);
    }

    function choose(i) {
        activate(i);
        // The box stays open for the next result where the map has room beside it.
        if (!box.hidden && freeWidth() < 2 * ROOM) close(false);
        results[i].go();
    }

    // ---- Going there ----

    function coveredLeft() {
        return box.hidden ? 0 : box.getBoundingClientRect().right;
    }

    function freeWidth() {
        return overviewer.map.getSize().x - coveredLeft() - overviewer.categoryPanel.coveredWidth();
    }

    // The zoom to end at, and the map's centre there: the spot itself, or as far
    // beside it as keeps the spot clear of the box and the sidebar.
    function viewOf(latlng, steps) {
        const map = overviewer.map;
        const zoom = Math.max(Math.round(map.getZoom()), map.getMaxZoom() + steps);
        const middle = map.getSize().x / 2;
        const from = coveredLeft() + ROOM;
        const to = coveredLeft() + freeWidth() - ROOM;
        const x = from > to ? (from + to) / 2 : Math.min(to, Math.max(from, middle));
        return [map.unproject(map.project(latlng, zoom).add([middle - x, 0]), zoom), zoom];
    }

    function flyTo(latlng, steps, arrived) {
        overviewer.map.closePopup();
        overviewer.util.flyTo(...viewOf(latlng, steps), arrived);
    }

    function flash(group) {
        overviewer.util.cancelFlight();
        overviewer.map.closePopup(); // one that shows connections fades the other pins
        overviewer.categoryPanel.flash(group);
    }

    function goToPin(marker) {
        overviewer.goToPin(marker, ...viewOf(marker.getLatLng(), PIN_ZOOM));
    }

    function goToPlace(label) {
        flyTo(label.getLatLng(), PLACE_ZOOM, arrived => {
            if (!arrived) return;
            const node = label.getElement();
            node.classList.add('ov-found');
            setTimeout(() => node.classList.remove('ov-found'), FOUND_MS);
        });
    }
})();

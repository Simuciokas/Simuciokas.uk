// The sidebar floating over /Map with one row per pin category, under headings
// that collapse: a click on a row shows or hides its pins, Ctrl + click or the
// Flash button makes them pulse on the map.
// overviewer.js calls render() with the current layer's marker groups; init-map.js
// hides the sidebar for /Map?overlay=false. Styles are in css/map/overviewer.css
// (.ov-panel, .ov-cat, .ov-flash).
overviewer.categoryPanel = (() => {
    'use strict';

    const FLASH_MS = 2400; // as long as the ov-flash animation runs
    // A category named "<heading> ..." is listed under that heading without the
    // word, any other under Other.
    const HEADINGS = ['Teleports', 'Implings'];
    // The names of the categories the visitor has hidden, for the next visit. A
    // category added to the map later isn't among them, so it starts shown.
    const HIDDEN_KEY = 'mapHiddenCategories';

    let rows = []; // { node, toggle, group }
    let allButtons = []; // Hide all / Show all: { node, itsRows, heading }
    let flashing = null; // { group, hideAfter, start, icons, timer }

    const isShown = group => overviewer.map.hasLayer(group);

    function isRememberedHidden(name) {
        try {
            return JSON.parse(localStorage.getItem(HIDDEN_KEY)).includes(name);
        } catch {
            return false; // nothing stored, not a list, or storage blocked
        }
    }

    function rememberHidden() {
        const hidden = rows.filter(row => !isShown(row.group)).map(row => row.toggle.dataset.category);
        try { localStorage.setItem(HIDDEN_KEY, JSON.stringify(hidden)); } catch { /* storage blocked */ }
    }

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function button(className, text, action) {
        const node = el('button', className, text);
        node.type = 'button';
        node.addEventListener('click', action);
        return node;
    }

    function render(groups) {
        const panel = document.getElementById('ov-panel');
        if (!panel || panel.hidden) return;
        const sections = new Map([...HEADINGS, 'Other'].map(heading => [heading, []]));
        for (const [name, group] of Object.entries(groups)) {
            const heading = HEADINGS.find(heading => name.startsWith(heading + ' '));
            sections.get(heading || 'Other').push(row(name, heading ? name.slice(heading.length + 1) : name, group));
        }
        rows = [...sections.values()].flat();
        allButtons = [];

        const head = el('div', 'ov-panel-head');
        const close = button('ov-panel-button ov-panel-close', '×', () => setOpen(false));
        close.title = 'Close the sidebar';
        close.setAttribute('aria-label', close.title);
        head.append(el('h2', null, 'Pins'), allButton('ov-panel-button ov-toggle-all', rows), close);

        const list = el('div', 'ov-panel-list');
        for (const [heading, itsRows] of sections) {
            if (itsRows.length) list.append(section(heading, itsRows));
        }

        panel.replaceChildren(head, list);
        document.getElementById('ov-panel-open').onclick = () => setOpen(true);
        refresh();
    }

    // Rows under a heading that collapses them, with a button for all their pins.
    function section(heading, sectionRows) {
        const node = el('section', 'ov-section');
        const body = el('div');
        body.append(...sectionRows.map(row => row.node));
        const collapse = button('ov-section-name', heading, () => {
            body.hidden = !body.hidden;
            collapse.setAttribute('aria-expanded', String(!body.hidden));
        });
        collapse.setAttribute('aria-expanded', 'true');
        const head = el('div', 'ov-section-head');
        head.append(collapse, allButton('ov-row-button', sectionRows, heading));
        node.append(head, body);
        return node;
    }

    // Hides the rows' pins when all are on the map, or else shows them all.
    function allButton(className, itsRows, heading) {
        const node = button(className, '', () => {
            stopFlash();
            const show = !itsRows.every(row => isShown(row.group));
            for (const { group } of itsRows) setShown(group, show);
            rememberHidden();
            refresh();
        });
        allButtons.push({ node, itsRows, heading });
        return node;
    }

    function row(name, label, group) {
        const node = el('div', 'ov-cat-row');
        const toggle = button('ov-cat', undefined, e => {
            if (e.ctrlKey || e.metaKey) {
                flash(group);
                return;
            }
            stopFlash(); // may be all that shows a hidden category
            setShown(group, !isShown(group));
            rememberHidden();
            refresh();
        });
        toggle.dataset.category = name;
        const icon = el('span', 'ov-cat-icon');
        const image = el('img');
        image.src = group.options.icon;
        image.alt = '';
        icon.appendChild(image);
        toggle.append(icon, el('span', 'ov-cat-name', label));

        const flashButton = button('ov-row-button ov-cat-flash', 'Flash', () => flash(group));
        flashButton.setAttribute('aria-label', `Flash ${name} on the map`);
        flashButton.disabled = group.getLayers().length === 0;
        node.append(toggle, flashButton);
        return { node, toggle, group };
    }

    function setShown(group, show) {
        if (show) group.addTo(overviewer.map); else group.remove();
    }

    function refresh() {
        for (const { node, toggle, group } of rows) {
            const shown = isShown(group);
            node.classList.toggle('off', !shown);
            toggle.setAttribute('aria-pressed', String(shown));
            toggle.title = `Click to ${shown ? 'hide' : 'show'}, Ctrl + click to flash`;
        }
        for (const { node, itsRows, heading } of allButtons) {
            node.textContent = itsRows.every(row => isShown(row.group)) ? 'Hide all' : 'Show all';
            if (heading) node.setAttribute('aria-label', `${node.textContent} ${heading}`);
        }
    }

    // Pulses a category's pins. A hidden one appears just for the flash, and the
    // map moves only when none of the pins are in view. Clicks on a category that
    // is already flashing do nothing: a flash always runs once, start to end.
    function flash(group) {
        if (flashing?.group === group) return;
        stopFlash();
        const map = overviewer.map;
        const pins = group.getLayers();
        if (!pins.length) return;
        const hideAfter = !isShown(group);
        if (hideAfter) group.addTo(map);

        const start = () => {
            flashing.icons = pins.map(pin => pin.getElement()).filter(Boolean);
            for (const icon of flashing.icons) icon.classList.add('ov-flash');
            map.getContainer().classList.add('ov-flashing');
            flashing.timer = setTimeout(stopFlash, FLASH_MS);
        };
        flashing = { group, hideAfter, start, icons: [], timer: null };
        const view = freeView();
        const places = pins.map(pin => pin.options.pin.zone ? pin.getBounds() : L.latLngBounds([pin.getLatLng()]));
        if (places.some(place => view.intersects(place))) {
            start();
        } else {
            map.once('moveend', start);
            map.fitBounds(places.reduce((all, place) => all.extend(place), L.latLngBounds([])), {
                maxZoom: map.getZoom(), paddingTopLeft: [60, 60], paddingBottomRight: [60 + coveredWidth(), 60],
            });
        }
    }

    function stopFlash() {
        if (!flashing) return;
        overviewer.map.off('moveend', flashing.start); // the map may still be on its way
        clearTimeout(flashing.timer);
        for (const icon of flashing.icons) icon.classList.remove('ov-flash');
        overviewer.map.getContainer().classList.remove('ov-flashing');
        if (flashing.hideAfter) flashing.group.remove();
        flashing = null;
        refresh();
    }

    function setOpen(open) {
        document.body.classList.toggle('ov-panel-closed', !open);
        document.querySelector(open ? '.ov-panel-close' : '#ov-panel-open').focus();
    }

    // How much of the map's right side the sidebar hides, in px. On a phone it
    // leaves too little beside it to aim for, so there it counts as nothing.
    function coveredWidth() {
        const panel = document.getElementById('ov-panel');
        if (!panel?.offsetWidth || window.matchMedia('(max-width: 640px)').matches) return 0;
        return overviewer.map.getContainer().getBoundingClientRect().right - panel.getBoundingClientRect().left;
    }

    // The bounds of the map left of the sidebar.
    function freeView() {
        const map = overviewer.map;
        const { x, y } = map.getSize();
        return L.latLngBounds(map.containerPointToLatLng([0, y]), map.containerPointToLatLng([x - coveredWidth(), 0]));
    }

    return { render, isRememberedHidden, flash, stopFlash, coveredWidth, freeView };
})();

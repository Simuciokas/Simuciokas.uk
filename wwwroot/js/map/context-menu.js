// Right-click (long-press on touch) menu on /Map: copy the position under the
// cursor or a link to it, suggest a pin there, or report a pin under the
// cursor. Suggestions and reports go to the suggestion endpoint as type
// MapPin. Styles are in css/map/overviewer.css (.ov-menu, .ov-dialog).
(() => {
    'use strict';

    // Pin icons are 32 px and centred on their point, so this catches a click
    // on the icon or just beside it.
    const PIN_RADIUS_PX = 20;
    const NOTE_MAX = 5000;
    const ENDPOINT = '/api/v2/suggestion/MapPin';

    let menu = null;

    // Follow the site's light/dark setting, which main.js keeps in
    // localStorage "theme" (light, dark, or auto/unset = the system's), so the
    // menu and dialogs match /Minescape. The storage event also catches a
    // change made on /Minescape in another tab or in the page around an iframe.
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)');
    function applyTheme() {
        let stored = null;
        try { stored = localStorage.getItem('theme'); } catch { /* storage blocked */ }
        const dark = stored === 'dark' || (stored !== 'light' && systemDark.matches);
        document.documentElement.setAttribute('data-bs-theme', dark ? 'dark' : 'light');
    }
    applyTheme();
    systemDark.addEventListener('change', applyTheme);
    window.addEventListener('storage', e => { if (e.key === 'theme') applyTheme(); });

    overviewer.util.ready(() => {
        // Leaflet doesn't pass a right-click on a marker up to the map, so
        // the pins need their own listener.
        overviewer.map.on('contextmenu', e => openMenu(e.originalEvent));
        forEachPin(marker => marker.on('contextmenu', e => openMenu(e.originalEvent, marker.options.pin)));
        overviewer.map.on('movestart zoomstart', closeMenu);
        document.addEventListener('mousedown', e => {
            if (menu && !menu.contains(e.target)) closeMenu();
        });
        document.addEventListener('keydown', e => {
            if (e.key === 'Escape') closeMenu();
        });
    });

    function el(tag, className, text) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        if (text !== undefined) node.textContent = text;
        return node;
    }

    function tileset() {
        return overviewer.current_layer[overviewer.current_world].tileSetConfig;
    }

    function forEachPin(fn) {
        for (const layers of Object.values(overviewer.collections.mapTypes)) {
            for (const layer of Object.values(layers)) {
                for (const group of Object.values(layer.tileSetConfig.marker_groups || {})) {
                    group.eachLayer(marker => { if (marker.options.pin) fn(marker); });
                }
            }
        }
    }

    // Pins drawn within PIN_RADIUS_PX of a container point, nearest first.
    function pinsNear(point) {
        const map = overviewer.map;
        const found = [];
        for (const group of Object.values(tileset().marker_groups || {})) {
            group.eachLayer(marker => {
                if (!marker.options.pin || marker.options.pin.zone || !map.hasLayer(marker)) return;
                const distance = map.latLngToContainerPoint(marker.getLatLng()).distanceTo(point);
                if (distance <= PIN_RADIUS_PX) found.push({ pin: marker.options.pin, distance });
            });
        }
        return found.sort((a, b) => a.distance - b.distance).map(f => f.pin);
    }

    // The "Linked location" marker a #/x/y/z link drops; its icon sits above
    // its point, so test against the icon itself.
    function onLocationMarker(ev) {
        const marker = overviewer.collections.locationMarker;
        if (!marker || !overviewer.map.hasLayer(marker)) return false;
        const box = marker.getElement().getBoundingClientRect();
        return ev.clientX >= box.left - 4 && ev.clientX <= box.right + 4 &&
            ev.clientY >= box.top - 4 && ev.clientY <= box.bottom + 4;
    }

    const formatPosition = p => `${p.x}, ${p.y}, ${p.z}`;

    function parsePosition(text) {
        const parts = text.split(',').map(s => Number(s.trim()));
        if (parts.length !== 3 || parts.some(n => !Number.isInteger(n))) return null;
        return { x: parts[0], y: parts[1], z: parts[2] };
    }

    // Link to the full map (with its panel) centred on a position.
    function linkTo(p) {
        const ts = tileset();
        return location.origin + '/Map' + overviewer.util.formatHash(
            p.x, p.y, p.z, overviewer.util.hashZoom(ts), overviewer.current_world, ts.path);
    }

    // on: the pin or zone that was clicked, if any.
    function openMenu(ev, on) {
        closeMenu();
        const map = overviewer.map;
        const point = map.mouseEventToContainerPoint(ev);
        const latlng = map.containerPointToLatLng(point);
        // The map can't tell heights apart; use the one the link was opened with.
        const position = overviewer.util.fromLatLngToWorld(latlng.lat, latlng.lng, tileset(), overviewer.util.hashY);
        const pins = pinsNear(point);
        // A zone is reported at the spot that was clicked.
        if (on?.zone) pins.push({ ...on, ...position });

        menu = el('div', 'ov-menu');
        menu.setAttribute('role', 'menu');
        const item = (label, action) => {
            const button = el('button', 'ov-menu-item', label);
            button.type = 'button';
            button.setAttribute('role', 'menuitem');
            button.addEventListener('click', () => { closeMenu(); action(); });
            menu.appendChild(button);
        };
        item('Copy link to this position', () => copy(linkTo(position)));
        item('Suggest a pin here…', () => openSuggestDialog(position));
        if (pins.length === 1) item(`Something wrong with this ${kindOf(pins[0])}?`, () => openReportDialog(pins));
        if (pins.length > 1) item(`Something wrong with a pin here? (${pins.length})`, () => openReportDialog(pins));
        if (onLocationMarker(ev)) item('Hide the linked-location marker', () => overviewer.collections.locationMarker.remove());
        // Copy position is switched off for now; uncomment to bring it back.
        // item(`Copy position (${formatPosition(position)})`, () => copy(formatPosition(position)));

        menu.style.left = ev.clientX + 'px';
        menu.style.top = ev.clientY + 'px';
        document.body.appendChild(menu);
        const box = menu.getBoundingClientRect();
        if (box.right > window.innerWidth) menu.style.left = Math.max(0, window.innerWidth - box.width - 4) + 'px';
        if (box.bottom > window.innerHeight) menu.style.top = Math.max(0, window.innerHeight - box.height - 4) + 'px';
        menu.querySelector('button').focus();
    }

    function closeMenu() {
        if (menu) menu.remove();
        menu = null;
    }

    function toast(text) {
        const note = el('div', 'ov-toast', text);
        note.setAttribute('role', 'status');
        document.body.appendChild(note);
        setTimeout(() => note.remove(), 2500);
    }

    async function copy(text) {
        try {
            await navigator.clipboard.writeText(text);
        } catch {
            // No async clipboard (older browser, or not allowed): use a selection.
            const area = el('textarea');
            area.value = text;
            document.body.appendChild(area);
            area.select();
            const copied = document.execCommand('copy');
            area.remove();
            if (!copied) {
                toast('Could not copy: ' + text);
                return;
            }
        }
        toast('Copied: ' + text);
    }

    // A modal form. fill(fields) adds the inputs; noteFrom(form) returns the
    // suggestion text to send, or null to keep the dialog open.
    function openDialog(title, fill, noteFrom) {
        const dialog = el('dialog', 'ov-dialog');
        const form = el('form');
        form.appendChild(el('h2', null, title));
        const fields = el('div');
        fill(fields);
        form.appendChild(fields);

        const status = el('p', 'ov-status');
        status.setAttribute('role', 'status');
        form.appendChild(status);

        const buttons = el('div', 'ov-buttons');
        const cancel = el('button', null, 'Cancel');
        cancel.type = 'button';
        cancel.addEventListener('click', () => dialog.close());
        const submit = el('button', null, 'Send');
        submit.type = 'submit';
        buttons.append(cancel, submit);
        form.appendChild(buttons);

        form.addEventListener('submit', async e => {
            e.preventDefault();
            const note = noteFrom(form);
            if (note === null) return;
            submit.disabled = true;
            status.className = 'ov-status';
            status.textContent = 'Sending…';
            try {
                const body = new FormData();
                body.append('Note', note.slice(0, NOTE_MAX));
                const response = await fetch(ENDPOINT, { method: 'POST', body });
                const result = await response.json().catch(() => ({}));
                status.textContent = result.message ||
                    (response.ok ? 'Thank you!' : 'Something went wrong. Try again later.');
                status.className = response.ok ? 'ov-status ok' : 'ov-status error';
                if (response.ok) setTimeout(() => dialog.close(), 1500);
                else submit.disabled = false;
            } catch {
                status.textContent = 'Something went wrong. Try again later.';
                status.className = 'ov-status error';
                submit.disabled = false;
            }
        });

        // After the form, so opening the dialog still focuses its first field;
        // CSS puts it in the top-right corner.
        const close = el('button', 'ov-close', '×');
        close.type = 'button';
        close.title = 'Close';
        close.setAttribute('aria-label', 'Close');
        close.addEventListener('click', () => dialog.close());

        dialog.append(form, close);
        dialog.addEventListener('close', () => dialog.remove());
        document.body.appendChild(dialog);
        dialog.showModal();
    }

    function field(labelText, control, hint) {
        const label = el('label', null, labelText);
        label.appendChild(control);
        if (hint) label.appendChild(el('p', 'ov-hint', hint));
        return label;
    }

    function input(name, value, attrs) {
        const node = el('input');
        node.type = 'text';
        node.name = name;
        node.value = value || '';
        Object.assign(node, attrs || {});
        return node;
    }

    function textarea(name, attrs) {
        const node = el('textarea');
        node.name = name;
        Object.assign(node, attrs || {});
        return node;
    }

    function openSuggestDialog(position) {
        openDialog('Suggest a pin', fields => {
            fields.appendChild(field('Position (x, y, z)',
                input('position', formatPosition(position), { required: true, autocomplete: 'off' }),
                'Y (height) is a guess from the map; correct it if you know it.'));

            const category = el('select');
            category.name = 'category';
            category.required = true;
            category.appendChild(new Option('Choose a category', ''));
            for (const name of Object.keys(tileset().marker_groups || {})) category.appendChild(new Option(name, name));
            category.appendChild(new Option('Something else', 'Something else'));
            fields.appendChild(field('Category', category));

            fields.appendChild(field('Name', input('name', '', {
                required: true, maxLength: 200, placeholder: 'What the pin should say', autocomplete: 'off',
            })));
            fields.appendChild(field('Notes (optional)', textarea('notes', { maxLength: 3000 })));
        }, form => {
            const positionInput = form.elements.position;
            const parsed = parsePosition(positionInput.value);
            if (!parsed) {
                positionInput.setCustomValidity('Three whole numbers, like -2004, 64, -369');
                positionInput.reportValidity();
                positionInput.addEventListener('input', () => positionInput.setCustomValidity(''), { once: true });
                return null;
            }
            return [
                'Suggested pin',
                'Position: ' + formatPosition(parsed),
                'Category: ' + form.elements.category.value,
                'Name: ' + form.elements.name.value.trim(),
                'Notes: ' + form.elements.notes.value.trim(),
                'Map: ' + linkTo(parsed),
            ].join('\n');
        });
    }

    const kindOf = pin => pin.zone ? 'zone' : 'pin';

    function openReportDialog(pins) {
        openDialog(pins.length === 1 ? `Something wrong with this ${kindOf(pins[0])}?` : 'Something wrong with a pin?', fields => {
            const list = el('fieldset', 'ov-pins');
            list.appendChild(el('legend', null, pins.length > 1 ? 'Which pin?' : pins[0].zone ? 'Zone' : 'Pin'));
            pins.forEach((pin, i) => {
                const option = el('label', 'ov-pin');
                const radio = el('input');
                radio.type = 'radio';
                radio.name = 'pin';
                radio.value = String(i);
                radio.required = true;
                radio.checked = i === 0;
                const icon = el('img');
                icon.src = pin.icon;
                icon.alt = '';
                const text = el('span', null, pin.text);
                text.appendChild(el('small', null, ' ' + pin.category));
                option.append(radio, icon, text);
                list.appendChild(option);
            });
            fields.appendChild(list);
            fields.appendChild(field("What's wrong?", textarea('problem', {
                required: true, maxLength: 3000,
                placeholder: 'For example: wrong spot, wrong name, or it is gone in game',
            })));
        }, form => {
            const pin = pins[Number(form.elements.pin.value)];
            return [
                'Pin report',
                `Pin: ${pin.text} (${pin.category}, ${pin.groupName})`,
                'Pin position: ' + formatPosition(pin),
                'Problem: ' + form.elements.problem.value.trim(),
                'Map: ' + linkTo(pin),
            ].join('\n');
        });
    }
})();

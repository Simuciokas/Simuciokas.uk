// What a pin's pop-up shows: its icon, name and category and, when it's
// connected to others, a list of them to jump to and a button that shows them:
// lines to each, with the other pins and the place names faded and the pop-up
// cut down to its title, until it's hidden or the pop-up closes. A pin with a
// single connection shows it as soon as its pop-up opens. Styles are in
// css/map/overviewer.css (.ov-popup, .ov-route*, .ov-linked*, .ov-connections).
//
// Connections come from markersDB.js, by one of these on an entry:
//   "route": to every other pin with the same value (charter boats, gliders)
//   "oneWayRoute": to the pins with the same value that come after it (canoes,
//     which only go downstream), drawn from stop to stop
//   "goesTo": one way, to the pin with this text
(() => {
    'use strict';

    // The connections on show: { marker, lines, icons, view }. view is where to
    // go back to, or null when the map wasn't moved to fit them.
    let shown = null;
    // Set while go() opens a pop-up: it just moved the map, so leave it there.
    let arriving = false;
    let onTheWay = false; // go() has set off and isn't there yet
    // A pin of a hidden category that go() went to: on the map only while its
    // pop-up is open.
    let guest = null;

    overviewer.util.ready(() => {
        for (const layers of Object.values(overviewer.collections.mapTypes)) {
            for (const layer of Object.values(layers)) fillPopups(layer.tileSetConfig.marker_groups || {});
        }
        overviewer.map.on('popupclose', () => {
            clear();
            // Once Leaflet is done with the pop-up. Not on the way to a pin,
            // which may be this one.
            setTimeout(() => { if (!onTheWay && !guest?.isPopupOpen()) dismissGuest(); });
        });
    });

    function fillPopups(groups) {
        const pins = [];
        for (const group of Object.values(groups)) {
            group.eachLayer(marker => {
                if (marker.options.pin && marker.getPopup()) pins.push(marker);
            });
        }
        for (const marker of pins) {
            const { route, oneWayRoute, goesTo } = marker.options.pin;
            const others = pins.filter((other, index) => {
                const pin = other.options.pin;
                if (goesTo) return pin.text === goesTo;
                if (oneWayRoute) return pin.oneWayRoute === oneWayRoute && index > pins.indexOf(marker);
                return route && pin.route === route && other !== marker;
            });
            marker.setPopupContent(() => {
                // Leaflet reads this next, to move the map until the pop-up is in
                // view: clear of the sidebar too.
                marker.getPopup().options.autoPanPaddingBottomRight = [5 + overviewer.categoryPanel.coveredWidth(), 5];
                return content(marker, others);
            });
            if (others.length === 1) marker.on('popupopen', () => show(marker, others, !arriving));
        }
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
        node.addEventListener('click', e => {
            // The action may redraw the pop-up. Leaflet would then see a click on
            // a removed button as one on the map, and close the pop-up.
            e.stopPropagation();
            action();
        });
        return node;
    }

    function content(marker, others) {
        const pin = marker.options.pin;
        const popup = el('div', 'ov-popup');

        const head = el('div', 'ov-popup-head');
        const icon = el('img');
        icon.src = pin.icon;
        icon.alt = '';
        const title = el('div');
        const direction = !pin.goesTo && !pin.oneWayRoute ? '' : others.length ? ' · One-way' : ' · Last stop';
        title.append(el('strong', null, pin.text), el('small', null, (pin.about || pin.category) + direction));
        head.append(icon, title);
        popup.appendChild(head);

        const pair = others.length === 1;
        const onShow = shown?.marker === marker;
        if (onShow) {
            popup.appendChild(button('ov-route-show', pair ? 'Hide the other end' : 'Hide connections', () => hide(marker)));
        } else if (others.length) {
            popup.appendChild(button('ov-route-show', pair ? 'Show the other end' : `Show ${others.length === 2 ? 'both' : `all ${others.length}`} connections`,
                () => show(marker, others, true)));
        }
        if (others.length && (pair || !onShow)) {
            popup.appendChild(el('p', 'ov-route-label', 'Go to'));
            // By name, but a one-way route in the order of its stops.
            const listed = pin.oneWayRoute ? others
                : [...others].sort((a, b) => a.options.pin.text.localeCompare(b.options.pin.text));
            for (const other of listed) popup.appendChild(button('ov-route-go', other.options.pin.text, () => go(other)));
        }
        return popup;
    }

    // Flies to a pin and opens its pop-up, also for the search (map-search.js).
    // The pin comes to the middle of the map unless told otherwise.
    function go(marker, center = marker.getLatLng(), zoom = overviewer.map.getZoom()) {
        const map = overviewer.map;
        overviewer.categoryPanel.stopFlash(); // may be all that shows a hidden category
        overviewer.util.cancelFlight();
        map.closePopup();
        dismissGuest();
        if (!map.hasLayer(marker)) guest = marker.addTo(map);
        onTheWay = true;
        overviewer.util.flyTo(center, zoom, arrived => {
            onTheWay = false;
            if (!arrived) {
                dismissGuest();
                return;
            }
            arriving = true;
            marker.openPopup();
            arriving = false;
        });
    }
    overviewer.goToPin = go;

    // Its category may have been shown meanwhile, and then the pin stays.
    function dismissGuest() {
        if (!guest) return;
        const shownAnyway = Object.values(overviewer.current_layer[overviewer.current_world].tileSetConfig.marker_groups)
            .some(group => overviewer.map.hasLayer(group) && group.hasLayer(guest));
        if (!shownAnyway) guest.remove();
        guest = null;
    }

    function show(marker, others, fit) {
        clear();
        const map = overviewer.map;
        const from = marker.getLatLng();
        shown = {
            marker,
            lines: L.layerGroup().addTo(map),
            icons: [marker, ...others].map(pin => pin.getElement()).filter(Boolean),
            view: null,
        };
        const { goesTo, oneWayRoute } = marker.options.pin;
        others.forEach((other, i) => {
            const path = [oneWayRoute && i ? others[i - 1].getLatLng() : from, other.getLatLng()];
            L.polyline(path, { color: '#1b1f24', weight: 6, opacity: 0.7, interactive: false }).addTo(shown.lines);
            L.polyline(path, { color: '#fff', weight: 3, dashArray: '4 8', interactive: false }).addTo(shown.lines);
            if (goesTo || oneWayRoute) addArrows(...path, others.length === 1 ? [0.4, 0.62, 0.84] : [0.55]);
        });
        for (const icon of shown.icons) icon.classList.add(icon === marker.getElement() ? 'ov-linked-from' : 'ov-linked');
        map.getContainer().classList.add('ov-connections');

        const bounds = L.latLngBounds([from, ...others.map(other => other.getLatLng())]);
        const move = fit && !overviewer.categoryPanel.freeView().pad(-0.1).contains(bounds);
        if (fit) shown.view = [map.getCenter(), map.getZoom()];
        marker.getPopup().update();
        // Room for the pop-up at the top.
        if (move) {
            map.fitBounds(bounds, {
                maxZoom: map.getZoom(),
                paddingTopLeft: [140, 150],
                paddingBottomRight: [60 + overviewer.categoryPanel.coveredWidth(), 40],
            });
        }
    }

    // Arrowheads on a one-way line, at these parts of its length, toward its far
    // end. The map only scales, so the angle holds at every zoom.
    function addArrows(from, to, parts) {
        const map = overviewer.map;
        const a = map.latLngToLayerPoint(from);
        const b = map.latLngToLayerPoint(to);
        const angle = Math.atan2(b.y - a.y, b.x - a.x) * 180 / Math.PI;
        for (const part of parts) {
            const at = [from.lat + (to.lat - from.lat) * part, from.lng + (to.lng - from.lng) * part];
            const icon = L.divIcon({
                className: 'ov-route-arrow',
                iconSize: [22, 22],
                html: `<svg viewBox="0 0 22 22" style="transform: rotate(${angle.toFixed(1)}deg)"><path d="M5 3.5 19 11 5 18.5 8.5 11z"/></svg>`,
            });
            L.marker(at, { icon, pane: 'overlayPane', zIndexOffset: 10000, interactive: false, keyboard: false }).addTo(shown.lines);
        }
    }

    function hide(marker) {
        const view = shown.view;
        clear();
        marker.getPopup().update();
        if (view) overviewer.map.setView(...view);
    }

    function clear() {
        if (!shown) return;
        shown.lines.remove();
        for (const icon of shown.icons) icon.classList.remove('ov-linked', 'ov-linked-from');
        overviewer.map.getContainer().classList.remove('ov-connections');
        shown = null;
    }
})();

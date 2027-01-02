// Shows where the visitor stands in the game: an arrow at their position that
// turns with them, and a map that follows it. The button under the search asks
// for it. The position comes from a program beside the game on the same PC,
// over http://127.0.0.1:25588 (allowed in SecurityHeaders.cs), straight to the
// browser; it never goes to the site.
//
// GET /events is an event stream of
//   {"v":1,"world":"minecraft:legacy","x":-38.5,"y":70,"z":603.4,"yaw":12.3}
// about 10 times a second while something changes, else once a second. Yaw is
// in degrees, 0 = south, 90 = west. Outside a world, world is null.
// Styles are in css/map/overviewer.css (.ov-live*, .ov-player).
//
// The program isn't given out, so only a browser that has opened
// /Map?position=on has the button; ?position=off takes it away.
(() => {
    'use strict';

    const SOURCE = 'http://127.0.0.1:25588/events';
    const MAIN_WORLD = 'minecraft:legacy'; // the one on the map
    const ZANARIS = 'minecraft:minescape-zanaris';
    const ON_KEY = 'mapShowPlayer';
    const OFFERED_KEY = 'mapPositionButton';
    const RETRY_MS = 3000;
    const SILENT_MS = 4000; // without a message for this long, the connection is dead
    const STEP_MS = 100; // between two messages on the move
    // The arrow is drawn this far in the past, so that the next step is known.
    const DELAY_MS = 150;
    const TELEPORT = 20; // blocks in one step
    const ZOOM = -2; // how close the map goes at least, in steps out from the closest zoom
    const MIDDLE = 0.4; // the part of the view that the followed arrow may move in

    const ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5 3.5 10.5l7.4 2.6 2.6 7.4z"/></svg>';
    const ARROW = '<svg viewBox="-16 -16 32 32" aria-hidden="true"><path d="M13 0-9-10-4 0-9 10z"/></svg>';

    let map, button, note, marker, arrow;
    let on = false;
    let quiet = false; // switched on by itself: says nothing when the game isn't there
    let following = false, flyThere = false;
    let source = null, retry = 0, heard = 0, permission = null;
    let steps = []; // positions still to be drawn: { at, x, y, z, yaw }
    let drawn = null; // where the arrow is: a step
    let frameId = 0;
    let panning = false, flying = false, zooming = false;

    const offered = isOffered();

    overviewer.util.ready(() => {
        if (!offered) return;
        // The solvers embed the map without its controls, and the game doesn't
        // run on a phone.
        if (overviewerConfig.map.hideOverlayControl || !matchMedia('(any-pointer: fine)').matches) return;
        map = overviewer.map;
        build();
        map.on('zoomstart', () => { zooming = true; });
        map.on('movestart', () => { if (!panning && !flying && !zooming) follow(false); });
        map.on('dragstart', () => follow(false));
        map.on('moveend', onMoved);
        setInterval(() => {
            if (source && heard && performance.now() - heard > SILENT_MS) lost();
        }, 1000);
        resume();
    });

    // The parameter leaves the address again, so that a copied link doesn't pass
    // the button on.
    function isOffered() {
        const url = new URL(location.href);
        const wish = url.searchParams.get('position');
        if (wish !== null) {
            url.searchParams.delete('position');
            history.replaceState(history.state, '', url);
        }
        try {
            if (wish === 'on') {
                localStorage.setItem(OFFERED_KEY, '1');
            } else if (wish === 'off') {
                localStorage.removeItem(OFFERED_KEY);
                localStorage.removeItem(ON_KEY);
            }
            return localStorage.getItem(OFFERED_KEY) !== null;
        } catch {
            return wish === 'on'; // storage blocked
        }
    }

    function el(tag, className) {
        const node = document.createElement(tag);
        if (className) node.className = className;
        return node;
    }

    function build() {
        const Control = L.Control.extend({
            onAdd() {
                const bar = el('div', 'leaflet-bar ov-live');
                button = el('a', 'ov-live-button');
                button.href = '#';
                button.setAttribute('role', 'button');
                button.innerHTML = ICON;
                button.addEventListener('click', e => {
                    e.preventDefault(); // the hash is the map's position
                    press();
                });
                note = el('p', 'ov-live-note');
                note.setAttribute('role', 'status');
                note.hidden = true;
                L.DomEvent.disableClickPropagation(bar);
                bar.append(button, note);
                return bar;
            },
        });
        new Control({ position: 'topleft' }).addTo(map);

        map.createPane('player');
        // Leaflet puts a marker on whole pixels, which makes a slow one twitch.
        const Player = L.Marker.extend({
            update() {
                if (this._icon && this._map) {
                    this._setPos(map.project(this._latlng, map.getZoom()).subtract(map.getPixelOrigin()));
                }
                return this;
            },
        });
        const icon = L.divIcon({ className: 'ov-player', html: ARROW, iconSize: [32, 32] });
        marker = new Player([0, 0], { icon, pane: 'player', interactive: false, keyboard: false });
        show();
    }

    function show() {
        const title = !on || (quiet && !drawn) ? 'Show where I am in the game'
            : drawn && !following ? 'Follow me' : 'Stop showing where I am';
        button.title = title;
        button.setAttribute('aria-label', title);
        button.classList.toggle('on', on && !!drawn);
        button.classList.toggle('following', on && !!drawn && following);
    }

    function say(text) {
        note.hidden = !text || quiet;
        note.textContent = text || '';
    }

    function remember(value) {
        try {
            if (value) localStorage.setItem(ON_KEY, '1'); else localStorage.removeItem(ON_KEY);
        } catch { /* storage blocked */ }
    }

    // ---- On and off ----

    function press() {
        if (on && drawn && !following) {
            follow(true);
        } else if (on && !quiet || drawn) {
            stop();
            say('');
            remember(false);
        } else {
            remember(true);
            following = flyThere = true;
            start(false);
        }
    }

    function start(byItself) {
        on = true;
        quiet = byItself;
        say('Connecting to the game…');
        connect();
        show();
    }

    function stop() {
        on = following = flyThere = false;
        disconnect();
        hideArrow();
    }

    // Only where the browser wouldn't ask: a prompt needs a click to make sense.
    async function resume() {
        try { if (!localStorage.getItem(ON_KEY)) return; } catch { return; }
        if (await permissionState() === 'granted' && !on) start(true);
    }

    // Chrome's permission for pages that reach programs on the same PC; 'unknown'
    // in a browser without it.
    async function permissionState() {
        for (const name of ['loopback-network', 'local-network-access']) {
            if (permission) break;
            try {
                permission = await navigator.permissions.query({ name });
                permission.onchange = () => {
                    if (on && permission.state === 'granted') connect();
                };
            } catch { /* not a name this browser knows */ }
        }
        return permission?.state ?? 'unknown';
    }

    // ---- The connection ----

    function connect() {
        disconnect();
        source = new EventSource(SOURCE);
        source.onmessage = e => {
            heard = performance.now();
            receive(JSON.parse(e.data));
        };
        source.onerror = lost;
    }

    function disconnect() {
        clearTimeout(retry);
        source?.close();
        source = null;
        heard = 0;
    }

    // The browser doesn't tell a refused permission from a game that isn't there.
    async function lost() {
        const had = heard > 0;
        disconnect();
        hideArrow();
        const state = await permissionState();
        if (!on || source) return;
        if (state === 'denied') {
            say('Your browser doesn’t let this page reach the game. Allow “Local network access” or “Apps on device” for this site, in the menu left of the address, then try again.');
        } else if (state === 'prompt' && !had) {
            // Trying again by itself could ask the visitor over and over.
            stop();
            say('Can’t reach the game. Start Minecraft with the Map position script on, and click the button again. If the browser asks, allow the connection.');
        } else {
            say('Can’t reach the game. This needs Minecraft running on this PC with the Map position script on. Still trying…');
            retry = setTimeout(connect, RETRY_MS);
        }
    }

    function receive(position) {
        if (position.world !== MAIN_WORLD) {
            hideArrow();
            say(position.world === null ? 'Connected. Waiting for you to join the game…'
                : position.world === ZANARIS ? 'You’re in Zanaris, which isn’t on this map.'
                : 'You’re in a place that isn’t on this map.');
            return;
        }
        say('');
        addStep(position);
    }

    // ---- The arrow ----

    function addStep({ x, y, z, yaw }) {
        const now = performance.now();
        const last = steps.at(-1) ?? drawn;
        if (!last || Math.hypot(x - last.x, y - last.y, z - last.z) > TELEPORT) {
            steps = [];
            moveTo({ at: now, x, y, z, yaw });
            return;
        }
        // Messages come a little early or late; the steps are even.
        const due = last.at + STEP_MS;
        const at = Math.abs(now - due) < STEP_MS * 0.6 ? due + (now - due) * 0.1 : now;
        // After a rest, the move began one step ago, not at the last message.
        if (at - last.at > 2 * STEP_MS) steps.push({ ...last, at: at - STEP_MS });
        else if (!steps.length) steps.push(last);
        // The short way round.
        const turn = ((yaw - last.yaw) % 360 + 540) % 360 - 180;
        steps.push({ at, x, y, z, yaw: last.yaw + turn });
        if (!frameId) frameId = requestAnimationFrame(frame);
    }

    function frame() {
        frameId = 0;
        const now = performance.now() - DELAY_MS;
        while (steps.length > 1 && steps[1].at <= now) steps.shift();
        const [from, to] = steps;
        if (!from) return;
        if (!to) {
            steps = [];
            moveTo(from);
            return;
        }
        const part = Math.max(0, (now - from.at) / (to.at - from.at));
        const between = name => from[name] + (to[name] - from[name]) * part;
        moveTo({ at: now, x: between('x'), y: between('y'), z: between('z'), yaw: between('yaw') });
        frameId = requestAnimationFrame(frame);
    }

    function moveTo(step) {
        const isNew = !drawn;
        drawn = step;
        const tileset = overviewer.current_layer[overviewer.current_world].tileSetConfig;
        // fromWorldToLatLng takes a block and gives its middle.
        marker.setLatLng(overviewer.util.fromWorldToLatLng(step.x - 0.5, step.y, step.z - 0.5, tileset));
        if (isNew) {
            marker.addTo(map);
            arrow = marker.getElement().firstElementChild;
            show();
        }
        // North is up and to the right, seen at an angle. The marker's own
        // transform is its place on the map, so what turns is the picture in it.
        const yaw = step.yaw * Math.PI / 180;
        const [dx, dz] = [-Math.sin(yaw), Math.cos(yaw)];
        arrow.style.transform = `rotate(${Math.atan2(6 * (dx + dz), 12 * (dx - dz))}rad)`;
        keepInView();
    }

    function hideArrow() {
        cancelAnimationFrame(frameId);
        frameId = 0;
        steps = [];
        drawn = null;
        marker.remove();
        show();
    }

    // ---- Following ----

    function follow(value) {
        if (following === value) return;
        following = flyThere = value;
        show();
        if (value) keepInView();
    }

    // How far the arrow is from the middle of the map's free part, as a share of
    // that part's size.
    function offset() {
        const at = map.latLngToContainerPoint(marker.getLatLng());
        const size = map.getSize();
        const width = size.x - overviewer.categoryPanel.coveredWidth();
        const from = at.subtract([width / 2, size.y / 2]);
        return { from, share: Math.max(Math.abs(from.x) / width, Math.abs(from.y) / size.y) };
    }

    // Each move of the map loads tiles and rewrites the address, so it moves only
    // when the arrow leaves the middle.
    function keepInView() {
        if (!following || !drawn || panning || flying) return;
        if (flyThere) {
            flyToArrow();
            return;
        }
        // The visitor went somewhere else on the map.
        if (overviewer.util.flight) {
            follow(false);
            return;
        }
        if (zooming) return;
        const { from, share } = offset();
        if (share <= MIDDLE / 2) return;
        const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
        panning = true;
        map.panBy(from, { duration: 0.8, easeLinearity: 0.3, ...(still && { animate: false }) });
        if (!map._panAnim?._inProgress) panning = false;
    }

    function flyToArrow() {
        flyThere = false;
        flying = true;
        const zoom = Math.max(Math.round(map.getZoom()), map.getMaxZoom() + ZOOM);
        const center = map.project(marker.getLatLng(), zoom).add([overviewer.categoryPanel.coveredWidth() / 2, 0]);
        map.closePopup();
        overviewer.util.flyTo(map.unproject(center, zoom), zoom, arrived => {
            flying = false;
            zooming = false;
            if (!arrived) follow(false);
        });
    }

    function onMoved() {
        const byVisitor = !panning && !flying;
        panning = false;
        zooming = false;
        if (!following || !drawn || flying) return;
        // Zoomed in on something else.
        if (byVisitor && offset().share > 0.5) follow(false);
        else keepInView();
    }
})();

// Zooms with the mouse wheel or touchpad in one continuous motion. Leaflet's own
// wheel zoom plays a separate animation per step: each starts at full speed, and
// steps that come during one are lost. Here every step moves the goal, and the
// zoom speeds up towards it and brakes evenly. The spot under the cursor stays
// where it is.
//
// It must not creep up to the goal: while the picture moves by fractions of a
// pixel, its fine texture flickers.
//
// With "reduce motion" set in the system, the zoom doesn't move at all but
// switches (zoomAnimation in overviewer.js), so Leaflet's own handler stays.
{
    const TOP_SPEED = 7; // zoom levels per second
    const SPEED_UP = 60, BRAKE = 20; // levels per second, per second
    const NOTCH = 50; // what Leaflet measures for one step of a mouse wheel
    const SETTLE_AFTER = 140; // ms without the wheel until a touchpad's zoom goes to a whole level
    const ONWARD = 0.3; // how much of a level it takes less to settle onwards than to slide back

    // Leaflet rounds the position of the view, the tiles and each pin to whole
    // pixels, every one on its own, so in a slow zoom they would twitch against
    // each other. While this one moves, they are exact. At rest they are on whole
    // pixels: the fraction from and to there is spread over the first and the last
    // level of the way.
    let running = false;
    let startLevel = 0, restLevel = 0;
    const toWholePixel = (at, level) => [...new Set([startLevel, restLevel])].reduce((sum, still) => {
        const exactly = at(still);
        return sum.add(exactly.round().subtract(exactly).multiplyBy(Math.max(0, 1 - Math.abs(still - level))));
    }, L.point(0, 0));
    const exact = (owner, name, unrounded) => {
        const rounded = owner[name];
        owner[name] = function (...args) { return (running ? unrounded : rounded).apply(this, args); };
    };
    exact(L.Map.prototype, '_getNewPixelOrigin', function (center, zoom) {
        return this.project(center, zoom).subtract(this.getSize().divideBy(2)).add(this._getMapPanePos());
    });
    exact(L.Map.prototype, 'latLngToLayerPoint', function (at) {
        return this.project(at).subtract(this.getPixelOrigin());
    });
    exact(L.GridLayer.prototype, '_setZoomTransform', function (level, center, zoom) {
        const scale = this._map.getZoomScale(zoom, level.zoom);
        L.DomUtil.setTransform(level.el, level.origin.multiplyBy(scale).subtract(this._map._getNewPixelOrigin(center, zoom)), scale);
    });
    exact(L.Marker.prototype, 'update', function () {
        const map = this._map;
        if (!this._icon || !map) return this;
        this._setPos(map.latLngToLayerPoint(this._latlng).add(toWholePixel(level => map.project(this._latlng, level), map.getZoom())));
        return this;
    });

    overviewer.util.ready(() => {
        const map = overviewer.map;
        if (!map.options.zoomAnimation) return;
        map.scrollWheelZoom.disable();

        const limit = wanted => Math.max(map.getMinZoom(), Math.min(map.getMaxZoom(), wanted));
        let starting = false, zoom, goal, direction, speed, cursor, spot, loaded, lastFrame, lastWheel;

        // The whole level where the zoom comes to rest.
        const landing = () => limit(Math.round(goal + ONWARD * direction));
        // The map's top left corner, in pixels of that level, that keeps the spot
        // under the cursor.
        const cornerAt = level => map.project(spot, level).subtract(cursor);
        const centerAt = level => {
            restLevel = landing();
            const corner = cornerAt(level).add(toWholePixel(cornerAt, level));
            return map.unproject(corner.add(map.getSize().divideBy(2)), level);
        };
        // As a pinch, and without a "move" event: on that, Leaflet loads tiles for
        // the zoom of the moment.
        const show = () => map._move(centerAt(zoom), zoom, { pinch: true, round: false }, true);
        const eachTileLayer = action => map.eachLayer(layer => { if (layer instanceof L.GridLayer) action(layer); });

        // Leaflet would load the tiles of every level on the way. Load those of
        // the last one instead, as soon as it is known.
        const loadGoal = () => {
            const level = landing();
            if (level === loaded) return;
            loaded = level;
            map._zoom = level;
            eachTileLayer(layer => {
                layer.options.updateWhenZooming = false;
                layer._setView(centerAt(level), level, true);
            });
            map._zoom = zoom;
            show();
        };

        const stop = () => {
            running = false;
            map.getContainer().classList.remove('ov-zooming');
            cancelAnimationFrame(map._flyToFrame);
            eachTileLayer(layer => { layer.options.updateWhenZooming = true; });
        };
        const finish = () => {
            if (!running) return;
            stop();
            const level = landing();
            map._move(centerAt(level), level);
            map._moveEnd(true);
        };

        const advance = seconds => {
            const steps = Math.ceil(seconds * 1000), step = seconds / steps;
            for (let i = 0; i < steps; i++) {
                const left = goal - zoom;
                const wanted = Math.sign(left) * Math.min(TOP_SPEED, Math.sqrt(2 * BRAKE * Math.abs(left)));
                speed += Math.max(-SPEED_UP * step, Math.min(SPEED_UP * step, wanted - speed));
                if (Math.abs(left) <= Math.abs(speed * step) && Math.abs(speed) < 0.5) { zoom = goal; speed = 0; return; }
                zoom += speed * step;
            }
        };

        const frame = now => {
            // Finishing takes longer than a frame, so the last step is shown first.
            if (zoom === goal && Number.isInteger(goal)) { finish(); return; }
            const seconds = Math.min(0.05, Math.max(0.001, (now - lastFrame) / 1000));
            lastFrame = now;
            if (now - lastWheel > SETTLE_AFTER) goal = landing();
            loadGoal();
            advance(seconds);
            show();
            map._flyToFrame = requestAnimationFrame(frame);
        };

        map.getContainer().addEventListener('wheel', ev => {
            ev.preventDefault();
            const step = Math.max(-1, Math.min(1, L.DomEvent.getWheelDelta(ev) / NOTCH));
            const now = performance.now();
            if (!running) {
                if (limit(map.getZoom() + step) === map.getZoom()) return;
                map._stop();
                zoom = goal = loaded = startLevel = map.getZoom();
                speed = 0;
                cursor = null;
                lastFrame = now;
                starting = true;
                map._moveStart(true, false);
                starting = false;
                running = true;
                map.getContainer().classList.add('ov-zooming');
                map._flyToFrame = requestAnimationFrame(frame);
            }
            goal = limit(goal + step);
            direction = Math.sign(step);
            lastWheel = now;
            const at = map.mouseEventToContainerPoint(ev);
            if (!cursor || !at.equals(cursor)) {
                cursor = at;
                spot = map.containerPointToLatLng(at);
            }
        }, { passive: false });

        // Whatever comes next starts from a whole level.
        document.addEventListener('pointerdown', finish, true);
        document.addEventListener('keydown', finish, true);
        map.on('movestart', () => { if (running && !starting) stop(); });
    });
}

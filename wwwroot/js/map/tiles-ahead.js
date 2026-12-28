// Keeps the site's own tiles (MapTiles) ready for where the view goes next, so
// that dragging and zooming out don't uncover empty parts:
//  * one more tile is loaded on every side of the view;
//  * two coarse copies of the map lie under the tiles and show wherever a sharp
//    one is still missing: one for the surroundings, one of the whole map;
//  * the tiles for zooming out a step are fetched once the view rests.
//
// The original host's tiles are several times larger and not ours, so with them
// the map loads only what is in view.
//
// Every tile is decoded before it goes on the map. The browser otherwise decodes
// it when it first draws it, and the whole picture stands still until then.
{
    const putOnMap = L.TileLayer.prototype._tileOnLoad;
    L.TileLayer.prototype._tileOnLoad = function (done, tile) {
        const put = () => putOnMap.call(this, done, tile);
        if (tile.decode) tile.decode().then(put, put); else put();
    };

    const WHOLE_MAP_ZOOM = 2; // 8 tiles, 32 KB
    const SURROUNDINGS_ZOOM = 5;
    const FADE_IN = 250; // ms: Leaflet fades a loaded tile in over 200

    const WholeMapLayer = L.TileLayer.extend({
        _getTiledPixelBounds() {
            return L.bounds([0, 0], this.getTileSize().multiplyBy(2 ** WHOLE_MAP_ZOOM));
        },
    });

    const start = (map, layer) => {
        const tileSize = layer.getTileSize();

        // During a zoom, only the view itself: the surroundings can wait.
        let zooming = false;
        map.on('zoomstart', () => { zooming = true; });
        map.on('zoomend', () => { zooming = false; });
        const loadAround = (target, margin) => {
            const visible = target._getTiledPixelBounds; // the part of the map that Leaflet loads, in pixels
            target._getTiledPixelBounds = function (center) {
                const bounds = visible.call(this, center);
                if (zooming) return bounds;
                const extra = margin(bounds.getSize());
                return L.bounds(bounds.min.subtract(extra), bounds.max.add(extra));
            };
        };

        const coarseOptions = (tileZoom, minZoom, zIndex) => ({
            ...layer.options, minNativeZoom: tileZoom, maxNativeZoom: tileZoom, minZoom, zIndex,
            pane: 'coarse', className: 'ov-coarse', errorTileUrl: '',
        });
        const wholeMap = new WholeMapLayer('', coarseOptions(WHOLE_MAP_ZOOM, 0, 1));
        const surroundings = new L.TileLayer('', coarseOptions(SURROUNDINGS_ZOOM, SURROUNDINGS_ZOOM + 1, 2));
        wholeMap.getTileUrl = surroundings.getTileUrl = layer.getTileUrl;
        loadAround(surroundings, view => view.divideBy(2));
        wholeMap.addTo(map);
        surroundings.addTo(map);

        loadAround(layer, () => tileSize);
        layer._update();

        // Only while sharp tiles are missing: next to the map's edges and caves
        // the coarse copies would show as a blurred rim.
        const pane = map.getPane('coarse');
        let hiding;
        const showCoarse = () => { clearTimeout(hiding); pane.hidden = false; };
        const hideCoarse = () => {
            clearTimeout(hiding);
            hiding = setTimeout(() => { pane.hidden = !layer.isLoading(); }, FADE_IN);
        };
        map.on('zoomstart movestart', showCoarse);
        map.on('moveend', hideCoarse);
        layer.on('loading', showCoarse);
        layer.on('load', hideCoarse);

        if (navigator.connection?.saveData) return;
        const fetched = new Set();
        const fetchZoomedOut = () => {
            const zoom = map.getZoom() - 1;
            if (zoom < 0) return;
            const middle = map.project(map.getCenter(), zoom), half = map.getSize().divideBy(2), last = 2 ** zoom - 1;
            const from = middle.subtract(half).unscaleBy(tileSize).floor(), to = middle.add(half).unscaleBy(tileSize).floor();
            for (let x = Math.max(0, from.x); x <= Math.min(last, to.x); x++) {
                for (let y = Math.max(0, from.y); y <= Math.min(last, to.y); y++) {
                    const url = layer.getTileUrl({ x, y, z: zoom });
                    if (fetched.has(url)) continue;
                    fetched.add(url);
                    const image = new Image();
                    image.fetchPriority = 'low';
                    image.src = url;
                }
            }
        };
        let resting;
        const rest = () => { clearTimeout(resting); resting = setTimeout(fetchZoomedOut, 200); };
        map.on('moveend', rest);
        rest();
    };

    overviewer.util.ready(() => {
        if (!overviewer.collections.tilesUrl) return;
        const map = overviewer.map;
        map.createPane('coarse');
        const layer = overviewer.current_layer[overviewer.current_world];
        // The first view comes before everything else.
        if (layer.isLoading()) layer.once('load', () => start(map, layer)); else start(map, layer);
    });
}

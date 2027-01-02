// Draws a category's "zones" from markersDB.js, areas made of whole chunks
// (16 x 16 blocks): each zone is one shape with an edge and the lines between its chunks.
// overviewer.js calls create() for every zone. Styles are in
// css/map/overviewer.css (.ov-zone*).
overviewer.zones = (() => {
    'use strict';

    const CHUNK = 16;
    let renderer = null;

    // zone: { y, chunks: [[chunk z, first chunk x, last chunk x], ...] }, with y
    // the usual height of its ground. The map looks down at an angle, so a zone
    // at another height than its ground lies beside it.
    function create(zone, tileset, color, pin) {
        const { edges, lines } = trace(zone.chunks);
        const place = ([x, z]) => overviewer.util.fromWorldToLatLng(x * CHUNK, zone.y, z * CHUNK, tileset);
        const outline = rings(edges).map(ring => ring.map(place));
        const style = { renderer: itsRenderer(), smoothFactor: 0 };
        const shape = L.polygon(outline, {
            ...style, className: 'ov-zone', color, bubblingMouseEvents: false, pin,
        });
        // Dark lines, for zones as bright as their ground.
        const edge = L.polygon(outline, { ...style, className: 'ov-zone-edge', fill: false, interactive: false });
        const grid = L.polyline(lines.map(line => line.map(place)), { ...style, className: 'ov-zone-grid', interactive: false });
        shape.on('add', () => {
            edge.addTo(overviewer.map).bringToBack();
            grid.addTo(overviewer.map);
            const title = document.createElementNS('http://www.w3.org/2000/svg', 'title');
            title.textContent = pin.text;
            shape.getElement().replaceChildren(title);
        });
        shape.on('remove', () => {
            edge.remove();
            grid.remove();
        });
        return shape;
    }

    // All zones share one drawing under the pins. It reaches half a screen past
    // the view, so that dragging the map doesn't uncover undrawn ones.
    function itsRenderer() {
        if (renderer) return renderer;
        const map = overviewer.map;
        const pane = map.createPane('zones');
        renderer = L.svg({ pane: 'zones', padding: 0.5 });
        // Until a zoom ends, Leaflet stretches the finished drawing. This keeps
        // its lines about as thin as they are, in two steps per zoom level: each
        // one redraws the zones, which in every frame would make the zoom choppy.
        let shown = 0;
        const stretched = levels => {
            const step = Math.round(levels * 2) / 2;
            if (step === shown) return;
            shown = step;
            pane.style.setProperty('--ov-stretched', 2 ** step);
        };
        map.on('zoom', () => stretched(map.getZoom() - renderer._zoom));
        map.on('moveend', () => stretched(0));
        return renderer;
    }

    // The sides of the chunks: edges has those on the outside, by where they
    // start and all in the same sense of rotation, lines those between two chunks.
    function trace(rows) {
        const chunks = new Set(rows.flatMap(([z, from, to]) =>
            Array.from({ length: to - from + 1 }, (_, i) => `${from + i},${z}`)));
        const edges = new Map();
        const lines = [];
        for (const chunk of chunks) {
            const [x, z] = chunk.split(',').map(Number);
            const sides = [
                [x, z - 1, [x, z], [x + 1, z]],
                [x + 1, z, [x + 1, z], [x + 1, z + 1]],
                [x, z + 1, [x + 1, z + 1], [x, z + 1]],
                [x - 1, z, [x, z + 1], [x, z]],
            ];
            sides.forEach(([besideX, besideZ, start, end], i) => {
                if (!chunks.has(`${besideX},${besideZ}`)) {
                    edges.set(String(start), [...(edges.get(String(start)) || []), end]);
                } else if (i < 2) { // the chunk beside it has this side too
                    lines.push([start, end]);
                }
            });
        }
        return { edges, lines };
    }

    // Joins the edges end to end: the outline, and one ring for each hole.
    function rings(edges) {
        const found = [];
        while (edges.size) {
            const start = edges.keys().next().value;
            const ring = [];
            let at = start;
            do {
                const ends = edges.get(at);
                const end = ends.pop();
                if (!ends.length) edges.delete(at);
                ring.push(end);
                at = String(end);
            } while (at !== start);
            found.push(ring);
        }
        return found;
    }

    return { create };
})();

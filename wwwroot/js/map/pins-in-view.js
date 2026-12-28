// Leaves the pins and place names far outside the view undrawn: the browser
// works on every drawn one whenever the map moves. They stay on the map, so
// everything that looks pins up or measures distances still finds them.
//
// Styled in css/map/overviewer.css (.ov-out-of-view).
{
    const MARGIN = 0.5; // drawn around the view, as a part of its size
    let drawn = null; // the bounds inside which markers are drawn

    const mark = layer => {
        if (layer instanceof L.Marker) {
            layer.getElement()?.classList.toggle('ov-out-of-view', !drawn.contains(layer.getLatLng()));
        }
    };

    overviewer.util.ready(() => {
        const map = overviewer.map;
        const update = () => {
            drawn = map.getBounds().pad(MARGIN);
            map.eachLayer(mark);
        };
        update();
        map.on('layeradd', ev => mark(ev.layer));
        map.on('moveend', update);
        map.on('move zoom', () => { if (!drawn.contains(map.getBounds())) update(); });
    });
}

// Extracted from inline <script> in Pages/Map/Index.cshtml so the site CSP
// can stay 'script-src self'. See map-pages.md for why initialize() must run
// on `load` rather than `DOMContentLoaded`.
//
// /Map?overlay=false opens the map without its category sidebar and with only
// the categories markers.js flags showWithoutOverlay; the clue-solution iframes
// use it. overviewerConfig.js runs before this file (defer scripts keep order).
{
    const overlay = (new URLSearchParams(location.search).get('overlay') || '').toLowerCase();
    overviewerConfig.map.hideOverlayControl = ['false', '0', 'off', 'no'].includes(overlay);
    document.getElementById('ov-panel').hidden = overviewerConfig.map.hideOverlayControl;
    document.getElementById('ov-panel-open').hidden = overviewerConfig.map.hideOverlayControl;
    // On a phone the sidebar would cover most of the map.
    if (window.matchMedia('(max-width: 640px)').matches) document.body.classList.add('ov-panel-closed');
}
{
    // The site's own tiles are AVIF. A browser that can't show a tiny one, with
    // full colour (4:4:4) like the tiles, gets the original map's tiles instead.
    const avif = new Image();
    avif.src = 'data:image/avif;base64,AAAAIGZ0eXBhdmlmAAAAAGF2aWZtaWYxbWlhZk1BMUEAAADrbWV0YQAAAAAAAAAhaGRscgAAAAAAAAAAcGljdAAAAAAAAAAAAAAAAAAAAAAOcGl0bQAAAAAAAQAAAB5pbG9jAAAAAEQAAAEAAQAAAAEAAAETAAAAJwAAAChpaW5mAAAAAAABAAAAGmluZmUCAAAAAAEAAGF2MDFDb2xvcgAAAABqaXBycAAAAEtpcGNvAAAAFGlzcGUAAAAAAAAACAAAAAgAAAAQcGl4aQAAAAADCAgIAAAADGF2MUOBIAAAAAAAE2NvbHJuY2x4AAEADQAGgAAAABdpcG1hAAAAAAAAAAEAAQQBAoMEAAAAL21kYXQSAAoIOAi/aQENBpAyGUZQmMEw88880AAAkEDedEYwkAGcEz/bSIA=';
    const avifChecked = avif.decode().catch(() => { overviewer.collections.tilesUrl = ''; });
    window.addEventListener('load', () => avifChecked.then(() => overviewer.util.initialize()));
}

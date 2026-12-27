// Extracted from inline <script> in Pages/Map/Index.cshtml so the site CSP
// can stay 'script-src self'. See map-pages.md for why initialize() must run
// on `load` rather than `DOMContentLoaded`.
//
// /Map?overlay=false opens the map without its top-right panels and with only
// the categories markers.js flags showWithoutOverlay; the clue-solution iframes
// use it. overviewerConfig.js runs before this file (defer scripts keep order).
{
    const overlay = (new URLSearchParams(location.search).get('overlay') || '').toLowerCase();
    overviewerConfig.map.hideOverlayControl = ['false', '0', 'off', 'no'].includes(overlay);
}
window.addEventListener('load', () => overviewer.util.initialize());

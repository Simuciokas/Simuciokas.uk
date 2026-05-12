// Extracted from inline <script> in Pages/MapNoOverlay/Index.cshtml. The
// overlay-control flag must be set before initialize() runs but after
// overviewerConfig.js has executed; initialize() itself must wait for `load`
// because baseMarkers.js injects marker DB scripts dynamically. See
// map-pages.md for the full timing rationale.
document.addEventListener('DOMContentLoaded', () => {
    overviewerConfig.map.hideOverlayControl = true;
});
window.addEventListener('load', () => overviewer.util.initialize());

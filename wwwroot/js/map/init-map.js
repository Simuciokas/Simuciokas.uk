// Extracted from inline <script> in Pages/Map/Index.cshtml so the site CSP
// can stay 'script-src self'. See map-pages.md for why initialize() must run
// on `load` rather than `DOMContentLoaded`.
window.addEventListener('load', () => overviewer.util.initialize());

// if you wants signs, please see genPOI.py
// The page puts the data URLs on this script tag with a content-hash ?v= (the
// same stamp asp-append-version adds), so an edited marker file gets past the
// browser and Cloudflare caches. The pin icons share one such stamp.
{
    const urls = document.currentScript.dataset;
    overviewer.collections.pinIconsVersion = urls.pinIconsVersion;
    overviewer.collections.tilesUrl = urls.tiles; // the site's own copy, if it has one
    overviewer.util.injectMarkerScript(urls.markersDb);
    overviewer.util.injectMarkerScript(urls.markers);
    overviewer.util.injectMarkerScript(urls.regions);
}
overviewer.collections.haveSigns = true;

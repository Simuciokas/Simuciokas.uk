// One entry per category in the map's top-right panel. On /Map every category
// starts selected. /Map?overlay=false (the clue-solution maps) has no panel and
// shows only entries with "showWithoutOverlay": true, so leave it off a new
// category that shouldn't appear there.
var markers = {
    "minescape": [
        {
            "groupName": "beacons",
            "displayName": "Beacons",
            "icon": "icons/beacon.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGlory",
            "displayName": "Teleports Glory",
            "icon": "icons/glory.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGames",
            "displayName": "Teleports Games",
            "icon": "icons/games.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsDueling",
            "displayName": "Teleports Dueling",
            "icon": "icons/dueling.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsSkills",
            "displayName": "Teleports Skills",
            "icon": "icons/skills.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsMagic",
            "displayName": "Teleports Magic",
            "icon": "icons/tablet.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsFairy",
            "displayName": "Teleports Fairy",
            "icon": "icons/fairy4.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsClue",
            "displayName": "Teleports Clue",
            "icon": "icons/Digsite_teleport.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsIsland",
            "displayName": "Teleports Island",
            "icon": "icons/island.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCanoe",
            "displayName": "Teleports Canoe",
            "icon": "icons/canoe.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGlider",
            "displayName": "Teleports Glider",
            "icon": "icons/glider.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsAnchor",
            "displayName": "Teleports Anchor",
            "icon": "icons/home2.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsTree",
            "displayName": "Teleports Tree",
            "icon": "icons/tree.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCape",
            "displayName": "Teleports Cape",
            "icon": "icons/Max_cape.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCharter",
            "displayName": "Teleports Charter",
            "icon": "icons/charter.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsAbyss",
            "displayName": "Teleports Abyss",
            "icon": "icons/Rune_essence.png",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        }
    ],
};
markers.minescape = markers.minescape.sort((a, b) => a.displayName.localeCompare(b.displayName))

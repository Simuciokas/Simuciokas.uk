// One entry per category in the map's top-right panel. On /Map every category
// starts selected. /Map?overlay=false (the clue-solution maps) has no panel and
// shows only entries with "showWithoutOverlay": true, so leave it off a new
// category that shouldn't appear there.
var markers = {
    "minescape": [
        {
            "groupName": "beacons",
            "displayName": "Beacons",
            "icon": "icons/pins/beacon.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGlory",
            "displayName": "Teleports Glory",
            "icon": "icons/pins/glory.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGames",
            "displayName": "Teleports Games",
            "icon": "icons/pins/games.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsDueling",
            "displayName": "Teleports Dueling",
            "icon": "icons/pins/dueling.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsSkills",
            "displayName": "Teleports Skills",
            "icon": "icons/pins/skills.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsMagic",
            "displayName": "Teleports Magic",
            "icon": "icons/pins/magic.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsFairy",
            "displayName": "Teleports Fairy",
            "icon": "icons/pins/fairy.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsClue",
            "displayName": "Teleports Clue",
            "icon": "icons/pins/clue.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsIsland",
            "displayName": "Teleports Island",
            "icon": "icons/pins/island.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCanoe",
            "displayName": "Teleports Canoe",
            "icon": "icons/pins/canoe.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGlider",
            "displayName": "Teleports Glider",
            "icon": "icons/pins/glider.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsAnchor",
            "displayName": "Teleports Anchor",
            "icon": "icons/pins/anchor.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsTree",
            "displayName": "Teleports Tree",
            "icon": "icons/pins/tree.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCape",
            "displayName": "Teleports Cape",
            "icon": "icons/pins/cape.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCharter",
            "displayName": "Teleports Charter",
            "icon": "icons/pins/charter.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsAbyss",
            "displayName": "Teleports Abyss",
            "icon": "icons/pins/abyss.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        }
    ],
};
markers.minescape = markers.minescape.sort((a, b) => a.displayName.localeCompare(b.displayName))

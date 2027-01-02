// One entry per category of pins, in the order the /Map sidebar lists them. On
// /Map every category starts selected. /Map?overlay=false (the clue-solution
// maps) has no sidebar and shows only entries with "showWithoutOverlay": true,
// so leave it off a new category that shouldn't appear there. "search" is what
// else players call a category's pins, for the map's search. "zoneColor" is the
// colour of a category's zones, where it has zones instead of pins.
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
            "groupName": "fallenStars",
            "displayName": "Fallen Stars",
            "search": "shooting stars",
            "icon": "icons/pins/star.svg",
            "createInfoWindow": true
        },
        {
            "groupName": "implingsLow",
            "displayName": "Implings Low tier",
            "icon": "icons/pins/impling-low.svg",
            "zoneColor": "#6fe06f",
            "createInfoWindow": true
        },
        {
            "groupName": "implingsMiddle",
            "displayName": "Implings Middle tier",
            "icon": "icons/pins/impling-middle.svg",
            "zoneColor": "#ffd83d",
            "createInfoWindow": true
        },
        {
            "groupName": "implingsHigh",
            "displayName": "Implings High tier",
            "icon": "icons/pins/impling-high.svg",
            "zoneColor": "#ff6b5e",
            "createInfoWindow": true
        },
        {
            "groupName": "teleportsAbyss",
            "displayName": "Teleports Abyss",
            "icon": "icons/pins/abyss.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsAnchor",
            "displayName": "Teleports Anchor",
            "search": "home respawn points",
            "icon": "icons/pins/anchor.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsBalloon",
            "displayName": "Teleports Balloon",
            "search": "hot air balloons",
            "icon": "icons/pins/balloon.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCanoe",
            "displayName": "Teleports Canoe",
            "search": "canoes boats",
            "icon": "icons/pins/canoe.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCape",
            "displayName": "Teleports Cape",
            "search": "skill capes",
            "icon": "icons/pins/cape.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsCharter",
            "displayName": "Teleports Charter",
            "search": "charter ships boats",
            "icon": "icons/pins/charter.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsClue",
            "displayName": "Teleports Clue",
            "search": "clue scrolls",
            "icon": "icons/pins/clue.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsDueling",
            "displayName": "Teleports Dueling",
            "search": "rings of dueling",
            "icon": "icons/pins/dueling.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsFairy",
            "displayName": "Teleports Fairy",
            "search": "fairy rings",
            "icon": "icons/pins/fairy.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGames",
            "displayName": "Teleports Games",
            "search": "games necklaces",
            "icon": "icons/pins/games.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGlider",
            "displayName": "Teleports Glider",
            "search": "gnome gliders",
            "icon": "icons/pins/glider.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsGlory",
            "displayName": "Teleports Glory",
            "search": "glory amulets",
            "icon": "icons/pins/glory.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsIsland",
            "displayName": "Teleports Island",
            "search": "islands",
            "icon": "icons/pins/island.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsLever",
            "displayName": "Teleports Lever",
            "search": "levers",
            "icon": "icons/pins/lever.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsMagic",
            "displayName": "Teleports Magic",
            "search": "teleport tablets spells",
            "icon": "icons/pins/magic.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsSkills",
            "displayName": "Teleports Skills",
            "search": "skills necklaces",
            "icon": "icons/pins/skills.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        },
        {
            "groupName": "teleportsTree",
            "displayName": "Teleports Tree",
            "search": "spirit trees",
            "icon": "icons/pins/tree.svg",
            "createInfoWindow": true,
            "showWithoutOverlay": true
        }
    ],
};

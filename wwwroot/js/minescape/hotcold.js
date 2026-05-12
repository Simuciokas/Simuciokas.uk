import database from './data.js';
import { renderMapIframe } from './_solution.js';

let suggestions = [];

// Per-tier search tuning. `steps` are the step-size buckets used to filter
// candidate locations by how close their Euclidean distance is to what the
// player reported. `thresholds` is the upper bound for each bucket, in order.
// `limit` is a sentinel distance that triggers an "at-the-edge" inclusion
// rule (master's 600-tile cap). beginner and easy share the same tuning.
//
// Step values were widened on the smallest bucket (used to be step=1 for
// beginner/easy and step=50 for master) because the game's distance metric
// doesn't perfectly match our X/Z Euclidean — a few tiles of drift right
// after a teleport could push the real candidate just outside the old
// window. Larger buckets still narrow quickly across multiple solves.
const easyConfig = {
    steps: [50, 50, 10],
    thresholds: [Infinity, 100, 10],
    limit: null,
};
const config = {
    beginner: easyConfig,
    easy: easyConfig,
    master: {
        steps: [100, 100, 100],
        thresholds: [Infinity, 100, 50],
        limit: 600,
    },
};

Startup();

async function Startup() {
    document.getElementById('rBeginner').checked = true;
    Reset();
    UpdateLabels();
}

// Builds the DOM for a single candidate-location card. Returns a <label> the
// caller can append. Using DOM APIs (not innerHTML interpolation) keeps the
// data path safe even if `tip` or `location` ever picks up special chars.
function createHotColdCard(item) {
    const label = document.createElement('label');
    label.className = 'col d-flex h-100';

    const radio = document.createElement('input');
    radio.className = 'hotcoldRadio d-none';
    radio.type = 'radio';
    radio.name = 'hotcoldSelector';

    const outerCol = document.createElement('div');
    outerCol.className = 'col d-flex';

    const card = document.createElement('div');
    card.className = 'card h-100 w-100';

    const body = document.createElement('div');
    body.className = 'card-body d-flex flex-column';

    const tip = document.createElement('p');
    tip.className = 'card-text';
    tip.textContent = item.tip;

    const location = document.createElement('p');
    location.className = 'card-text';
    location.textContent = item.location;

    body.append(tip, location);
    card.appendChild(body);
    outerCol.appendChild(card);
    label.append(radio, outerCol);
    return label;
}

// Wire the radio-change handler on every card currently rendered. Called
// after each Reset()/TrySolve() that re-renders the list.
function attachCardListeners() {
    document.querySelectorAll('input.hotcoldRadio').forEach(radio => {
        radio.addEventListener('change', () => {
            document.querySelectorAll('#solution-hotcold div.card')
                .forEach(c => c.classList.remove('border-primary'));
            radio.nextElementSibling.querySelector('div').classList.add('border-primary');
            const locationText = radio.closest('label').querySelectorAll('.card-text')[1].textContent;
            renderMapIframe('solution-hotcold-map', locationText);
        });
    });
}

function renderCardList(items) {
    document.getElementById('solution-hotcold-header').textContent =
        `Possible Locations (${items.length})`;
    const solutionDiv = document.getElementById('solution-hotcold');
    solutionDiv.replaceChildren(...items.map(createHotColdCard));
    attachCardListeners();
}

function Reset() {
    suggestions = [];

    document.getElementById('solution-hotcold-map').replaceChildren();
    const tier = document.querySelector('#HotCold input.btn-check:checked').value.toLowerCase();
    const data = database.hotcold.filter(x => x.id === tier);
    renderCardList(data);
}

function UpdateLabels() {
    const map = document.getElementById('HotColdMap');
    const url = map.value;
    if (url !== '') {
        const regex = /#\/(-*\d+)\/-*\d+\/(-*\d+)/;
        const matches = url.match(regex);
        if (matches && matches.length >= 3) {
            map.classList.remove('is-invalid');
            document.getElementById('hotcold-location').textContent = matches[1] + ', ' + matches[2];
        } else {
            map.classList.add('is-invalid');
            document.getElementById('hotcold-location').textContent = 'not provided';
        }
    } else {
        document.getElementById('hotcold-location').textContent = 'not provided';
    }

    const distance = document.getElementById('HotColdDistance').value;
    const distanceNum = parseFloat(distance);

    // Distance 0 IS meaningful — it means the player is standing on (or
    // within rounding of) the clue. Don't blank it out as "not provided".
    document.getElementById('hotcold-distance').textContent =
        (distance === '' || Number.isNaN(distanceNum))
            ? 'not provided'
            : distance;
}

function GetSteps(thresholds, steps, distance) {
    let threshold, step;
    thresholds.forEach((val, ind) => {
        if (distance <= val) {
            threshold = val;
            step = steps[ind];
        }
    });
    return [threshold, step];
}

function GetClosestItems(locations, tier, location, distance) {
    const [targetX, targetZ] = location.split(', ').map(Number);
    const { thresholds, steps, limit } = config[tier];
    const [, step] = GetSteps(thresholds, steps, distance);
    const out = [];

    locations.filter(x => x.id === tier).forEach(item => {
        const [itemX, , itemZ] = item.location.split(', ').map(Number);
        // Math.round, not Math.floor — floor systematically biases distance
        // DOWN, so an item at sqrt 30.99 gets stored as 30 and a device
        // reading of 31 falls outside a tight step bucket. Rounding makes
        // the algorithm distance match the device's nearest-integer reading.
        item.distance = Math.round(Math.sqrt(
            Math.pow(targetX - itemX, 2) + Math.pow(targetZ - itemZ, 2)
        ));

        // Two ways an item can match:
        //   1. Standard: its computed distance is within `step` of what the
        //      device reported.
        //   2. Near-cap: if the device might be saturated at the tier's
        //      limit (e.g. master caps at 600), and the user's reading is
        //      within `step` of that limit, accept any item that could
        //      plausibly be beyond the cap. The old check required
        //      `distance === limit` exactly, which missed users reading
        //      e.g. 599 or 601.
        const withinStep = Math.abs(item.distance - distance) <= step;
        const nearCap = limit != null
            && distance + step >= limit
            && item.distance + step >= limit;

        if (withinStep || nearCap) out.push(item);
    });
    return out;
}

function TrySolve() {
    const distance = parseInt(document.getElementById('HotColdDistance').value, 10);
    const location = document.getElementById('hotcold-location').textContent;
    let skip = false;
    document.getElementById('HotColdDistance').classList.remove('is-invalid');
    document.getElementById('HotColdMap').classList.remove('is-invalid');

    if (Number.isNaN(distance)) {
        document.getElementById('HotColdDistance').classList.add('is-invalid');
        skip = true;
    }
    if (!location || location === 'not provided') {
        document.getElementById('HotColdMap').classList.add('is-invalid');
        skip = true;
    }
    if (skip) return;
    if (database.hotcold == null) return;

    const tier = document.querySelector('#HotCold input.btn-check:checked').value.toLowerCase();
    if (!tier) return;

    const source = suggestions.length === 0 ? database.hotcold : suggestions;
    const items = GetClosestItems(source, tier, location, distance);
    suggestions = items;

    renderCardList(items);

    // Auto-select the single remaining result (the iterative narrowing pattern
    // converges to a single card after a few solves).
    if (items.length === 1) {
        const radio = document.querySelector('input.hotcoldRadio');
        radio.checked = true;
        radio.dispatchEvent(new Event('change'));
    }
}

document.getElementById('HotColdDistance').addEventListener('change', UpdateLabels);
document.getElementById('HotColdMap').addEventListener('input', UpdateLabels);
document.getElementById('HotColdSolve').addEventListener('click', TrySolve);
document.getElementById('HotColdReset').addEventListener('click', () => {
    document.getElementById('HotColdMap').value = '';
    document.getElementById('HotColdDistance').value = '';
    UpdateLabels();
    Reset();
});

document.querySelectorAll('#HotCold input.btn-check').forEach(radio => {
    radio.addEventListener('change', Reset);
});

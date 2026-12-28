import database from './data.js';
import { renderMapIframe } from './_solution.js';

Startup();

async function Startup() {
    document.getElementById('rBeginnerM').checked = true;
    Reset();
}

// Build one card via DOM APIs. The image src and alt are set via the `img`
// element setters (URL-handled by the browser), and tip/location strings
// go through textContent — so map.json data can't inject markup even if a
// future entry contains special characters.
function createMapCard(item, index) {
    const label = document.createElement('label');

    const radio = document.createElement('input');
    radio.className = 'mapRadio d-none';
    radio.type = 'radio';
    radio.name = 'mapSelector';

    const card = document.createElement('div');
    card.className = 'card mb-3';
    card.style.cssText = 'width: 350px; height: 160px;';

    const row = document.createElement('div');
    row.className = 'row g-0';

    const imgCol = document.createElement('div');
    imgCol.className = 'col-md-4';

    const img = document.createElement('img');
    // An entry without a name has no picture of its clue yet.
    img.src = `/MapImages/${item.name ? item.name + '.webp' : 'no_image.svg'}`;
    img.alt = item.name ? item.name + '.webp' : 'No image';
    img.className = 'img-fluid rounded-start';
    img.width = 166;
    img.height = 166;
    imgCol.appendChild(img);

    const textCol = document.createElement('div');
    textCol.className = 'col-md-8';

    const body = document.createElement('div');
    body.className = 'card-body';

    const text = document.createElement('p');
    text.className = 'card-text';
    text.append(document.createTextNode(item.tip + ' '));

    const locationSpan = document.createElement('span');
    locationSpan.id = `map${index + 1}`;
    locationSpan.textContent = item.location;
    text.appendChild(locationSpan);

    body.appendChild(text);
    textCol.appendChild(body);

    row.append(imgCol, textCol);
    card.appendChild(row);
    label.append(radio, card);
    return label;
}

function Reset() {
    document.getElementById('solution-map-map').replaceChildren();
    const tier = document.querySelector('#Map input.btn-check:checked').value.toLowerCase();
    const data = database.maps.filter(x => x.id === tier);

    const solutionDiv = document.getElementById('solution-map');
    solutionDiv.replaceChildren(...data.map(createMapCard));

    document.querySelectorAll('input.mapRadio').forEach((radio, ind) => {
        radio.addEventListener('change', () => {
            document.querySelectorAll('#solution-map div.card')
                .forEach(c => c.classList.remove('border-primary'));
            radio.nextElementSibling.classList.add('border-primary');
            const locationText = document.getElementById(`map${ind + 1}`).textContent;
            renderMapIframe('solution-map-map', locationText);
        });
    });
}

document.querySelectorAll('#Map input.btn-check').forEach(radio => {
    radio.addEventListener('change', Reset);
});

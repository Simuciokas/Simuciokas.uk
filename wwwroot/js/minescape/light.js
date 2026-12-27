// Light-puzzle solver. Sequential 9-step upload flow (Initial + buttons A..H);
// each upload OCRs the 6×6 grid via pixel sampling, then a brute-force search
// over subsets of {A..H} finds the combination whose XOR turns the final
// state into all-on.

const TOTAL_STEPS = 9;          // Initial + A..H
const BUTTONS = ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'];

let matrices = new Array(TOTAL_STEPS);
let lightIndex = 0;
const debug = false;

// The full subset list of {A..H} (256 entries, including the empty string for
// "no buttons clicked") drives Solve()'s brute-force search. The order matters
// — Solve() picks the FIRST match, so we list shorter / "smaller letters
// first" subsets earlier. buildSubsetCombos() generates exactly the same
// sequence the old hand-written literal had, but lazily on first use so the
// array isn't allocated for visitors who never solve a Light puzzle.
let _solveCombos = null;
function getSolveCombos() {
    if (_solveCombos) return _solveCombos;
    let acc = [];
    for (const c of BUTTONS) {
        // for each existing subset s, also produce (c + s); then `c` alone
        acc = acc.concat(acc.map(s => c + s), [c]);
    }
    acc.push('');
    _solveCombos = acc;
    return _solveCombos;
}

function resetLightPuzzle() {
    lightIndex = 0;
    matrices = new Array(TOTAL_STEPS);

    document.getElementById('LightPreview').querySelectorAll('label').forEach(x => x.style.display = 'none');

    for (let i = 0; i < TOTAL_STEPS; i++) {
        document.getElementById('LightInput' + i).value = null;
        document.getElementById('LightInput' + i).style.display = 'none';
        const tip = document.getElementById('LightTip' + i);
        tip.textContent = '';
        tip.style.display = 'none';
        document.getElementById('LightDescription' + i).style.display = 'none';

        const canvas = document.getElementById('canvas-lb-' + i);
        canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
        canvas.style.display = 'none';

        const preview = document.getElementById('canvas-preview-' + i);
        preview.getContext('2d').clearRect(0, 0, preview.width, preview.height);
        // Bug-compatible behavior: previous code accidentally hid the canvas
        // again instead of the preview here. Hiding the preview matches the
        // visible reset state.
        preview.style.display = 'none';
    }

    const solution = document.getElementById('LightSolution');
    solution.style.display = 'none';
    solution.textContent = '';

    document.getElementById('LightInput0').style.display = '';
    const tip0 = document.getElementById('LightTip0');
    tip0.textContent = '';
    tip0.style.display = '';
    document.getElementById('LightDescription0').style.display = '';
}

document.getElementById('LightReset').addEventListener('click', resetLightPuzzle);

document.getElementById('LightInputZone').addEventListener('click', () => {
    if (document.getElementById('LightSolution').textContent.includes('reset')) resetLightPuzzle();
});

document.getElementById('LightSolution').addEventListener('click', function () {
    if (this.textContent.includes('reset')) resetLightPuzzle();
});

function imageOnLoad(img) {
    const canvas = document.getElementById('canvas-lb-' + lightIndex);
    canvas.width = img.width;
    canvas.height = img.height;
    const context = canvas.getContext('2d');
    context.drawImage(img, 0, 0);

    const preview = document.getElementById('canvas-preview-' + lightIndex);
    preview.height = img.height;
    preview.width = img.width;
    preview.getContext('2d').drawImage(img, 0, 0);
    document.getElementById('LightPreview').querySelectorAll('label')[lightIndex].style.display = '';

    const result = GetMatrix(lightIndex, context, img.width, img.height);
    if (result === '') {
        preview.style.display = '';
        document.getElementById('LightTip' + lightIndex).style.display = 'none';
        document.getElementById('LightInput' + lightIndex).style.display = 'none';
        document.getElementById('LightDescription' + lightIndex).style.display = 'none';

        // Pressing the buttons in screenshot order can itself solve the box
        // (a solution of A, AB, ABCD...). Nothing is left to press then.
        if (isAllOn(matrices[lightIndex])) {
            lightIndex = TOTAL_STEPS;
            showLightSolution('All lights are on, the box is solved.');
        } else if (lightIndex < TOTAL_STEPS - 1) {
            if (TrySolveMidWay()) {
                lightIndex = TOTAL_STEPS;
            } else {
                document.getElementById('LightInput' + (lightIndex + 1)).style.display = '';
                document.getElementById('LightDescription' + (lightIndex + 1)).style.display = '';
                lightIndex++;
            }
        } else {
            lightIndex = TOTAL_STEPS;
            Solve();
        }
    } else {
        // OCR failed for this image — surface the reason and don't advance.
        const tip = document.getElementById('LightTip' + lightIndex);
        tip.textContent = "Couldn't process the image, try again with a new screenshot: " + result;
        tip.style.display = '';
    }
}

function getCurrentPage() {
    return document.getElementById('Navigation').querySelectorAll('input:checked')[0].value;
}

window.addEventListener('paste', e => {
    if (getCurrentPage() !== 'Light' || lightIndex >= TOTAL_STEPS) return;
    const item = Array.from(e.clipboardData.items).find(x => /^image\//.test(x.type));
    if (!item) return;
    const blob = item.getAsFile();
    const img = new Image();
    img.onload = () => imageOnLoad(img);
    img.src = URL.createObjectURL(blob);
});

document.querySelectorAll('.lights-input').forEach(input => {
    input.addEventListener('change', e => {
        const reader = new FileReader();
        reader.onload = ev => {
            const img = new Image();
            img.onload = () => imageOnLoad(img);
            img.src = ev.target.result;
        };
        reader.readAsDataURL(e.target.files[0]);
    });
});

// Hide every LightInputN except the initial one. The change-handler above
// reveals the next as the user uploads.
document.querySelectorAll('.lights-input').forEach(input => {
    const n = input.id.replace('LightInput', '');
    if (n === '0') return;
    document.getElementById('LightInput' + n).style.display = 'none';
    document.getElementById('LightDescription' + n).style.display = 'none';
    document.getElementById('LightTip' + n).style.display = 'none';
});


function GetMatrix(index, context, width, height) {
    if (debug) console.log('canvas-lb-' + index);
    const imageData = context.getImageData(0, 0, width, height).data;

    const topLeftBlack = TopLeftBlack(imageData, width, height);
    if (debug) console.log('topLeftBlack', topLeftBlack);
    if (topLeftBlack === undefined) return 'Invalid Photo';

    const nextLeftBlack = GetNextTopLeftBlack(imageData, width, height, { x: topLeftBlack.x, y: topLeftBlack.y });
    if (debug) console.log('nextLeftBlack', nextLeftBlack);

    const distanceBetween = GetDistanceBetweenPos(topLeftBlack.x, nextLeftBlack.x);
    if (debug) console.log('distanceBetween', distanceBetween);
    if (distanceBetween === undefined) return 'Invalid Photo';

    const matrix = [];
    for (let i = 0; i < 6; i++) {
        const y = topLeftBlack.y + (distanceBetween * i);
        const row = [];
        for (let k = 0; k < 6; k++) {
            const x = topLeftBlack.x + (distanceBetween * k);
            row.push(IsOn(imageData, width, x, y + 1));
        }
        matrix.push(row);
    }

    if (debug) console.log('matrix', matrix);

    if (index > 0 && JSON.stringify(matrices[index - 1]) === JSON.stringify(matrix)) {
        return 'Matches Previous Image';
    }

    matrices[index] = matrix;
    return '';
}

function getRGBA(imageData, width, x, y) {
    const index = (y * width + x) * 4;
    return [
        imageData[index],
        imageData[index + 1],
        imageData[index + 2],
        imageData[index + 3],
    ];
}

function TopLeftBlack(imageData, width, height) {
    for (let y = 0; y < height - 1; y++) {
        for (let x = 0; x < width - 1; x++) {
            const rgba = getRGBA(imageData, width, x, y);
            if (rgba[0] < 5 && rgba[1] < 5 && rgba[2] < 5) {
                let btnRgba = getRGBA(imageData, width, x, y + 1);
                let i = 1;
                // Loop downward through black pixels until a non-black is reached.
                // Previously this only checked the red channel three times — a
                // dark-red pixel could slip through and the scanner walked past
                // the bulb. Check all three channels.
                while (btnRgba[0] < 16 && btnRgba[1] < 16 && btnRgba[2] < 16) {
                    i++;
                    btnRgba = getRGBA(imageData, width, x, y + i);
                }

                // Button color
                if (btnRgba[0] === 136 && btnRgba[1] === 136 && btnRgba[2] === 122) {
                    x = width;
                    continue;
                }
                // Button out-of-bounds color
                if (btnRgba[0] === 58 && btnRgba[1] === 51 && (btnRgba[2] >= 44 && btnRgba[2] <= 48)) {
                    x = width;
                    continue;
                }
                // Found light bulb
                return { x, y };
            }
        }
    }
}

function GetNextTopLeftBlack(imageData, width, height, pos) {
    const startX = pos.x;
    pos.x += 10;
    let rgba = getRGBA(imageData, width, pos.x, pos.y);
    while (rgba[0] > 5 || rgba[1] > 5 || rgba[2] > 5) {
        pos.x++;
        rgba = getRGBA(imageData, width, pos.x, pos.y);
        if (pos.x - startX > 200) return undefined;
    }
    return pos;
}

function GetDistanceBetweenPos(x1, x2) {
    return Math.abs(x1 - x2);
}

function IsOn(imageData, width, x, y) {
    let rgba = getRGBA(imageData, width, x, y);
    let i = 0;
    while (rgba[0] < 5 && rgba[1] < 5 && rgba[2] < 5) {
        i++;
        rgba = getRGBA(imageData, width, x, y + i);
    }
    if (debug) console.log('IsOn:', y, x, rgba);
    if (rgba[0] < 100 && rgba[1] < 100) return 0;
    return 1;
}

const xor_matrix = (m1, m2) =>
    range(0, 5).map(row => range(0, 5).map(col => m1[row][col] ^ m2[row][col]));

// Inclusive [start, end] range. Was recursive — flattened to Array.from.
function range(start, end) {
    return Array.from({ length: end - start + 1 }, (_, i) => i + start);
}

// The goal state: every bulb of the 6×6 grid lit.
function isAllOn(matrix) {
    return matrix.every(row => row.every(v => v === 1));
}

function showLightSolution(text) {
    const el = document.getElementById('LightSolution');
    el.textContent = text;
    el.style.display = '';
}

// Searches the buttons seen so far for presses that finish the box from the
// latest screenshot. Any match lights all 36 bulbs, so it is a full solution
// even before every button has been seen.
function TrySolveMidWay() {
    if (lightIndex === 0) return false;

    const chars = BUTTONS.slice(0, lightIndex);
    const data = {};
    const copyMatrices = { ...matrices };
    for (let i = 0; i < chars.length; i++) {
        data[chars[i]] = xor_matrix(copyMatrices[i], copyMatrices[i + 1]);
    }
    const lastState = copyMatrices[chars.length];

    const combosByChars = getAllUniqueStrings(chars);
    const solution = combosByChars.find(letters => {
        let m = lastState;
        for (const l of letters) m = xor_matrix(m, data[l]);
        return isAllOn(m);
    });

    if (solution) {
        showLightSolution('Solution found early: ' + solution);
        return true;
    }
    return false;
}

function permute(arr, size) {
    if (size === 1) return arr.map(x => [x]);
    const out = [];
    for (let i = 0; i < arr.length; i++) {
        const current = arr[i];
        const remaining = arr.slice(0, i).concat(arr.slice(i + 1));
        const remainingPermutations = permute(remaining, size - 1);
        for (const p of remainingPermutations) {
            out.push([current].concat(p));
        }
    }
    return out;
}

function getAllUniqueStrings(arr) {
    const seen = new Set();
    for (let size = 1; size <= arr.length; size++) {
        for (const p of permute(arr, size)) seen.add(p.join(''));
    }
    return [...seen];
}


function Solve() {
    const data = {};
    for (let i = 0; i < matrices.length - 1; i++) {
        data[BUTTONS[i]] = xor_matrix(matrices[i], matrices[i + 1]);
    }
    const lastState = matrices[matrices.length - 1];

    const combos = getSolveCombos();
    const solution = combos.find(letters => {
        let m = lastState;
        for (const l of letters) m = xor_matrix(m, data[l]);
        return isAllOn(m);
    });

    showLightSolution((solution !== undefined && solution !== '')
        ? 'Solution: ' + solution
        : 'No solution found. Click me to reset');
    if (debug) console.log(solution);
}

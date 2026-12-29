import { preparePuzzleSolver, solvePuzzle } from './puzzle-async-solver';
import { readPuzzle } from './puzzle-recognition.js';

const colors = {
    tile: '#ccc',
    highlight: '#f00',
    empty: '#000'
};


const canvas = document.getElementById('PuzzleOffscreenCanvas')
const ctx = canvas.getContext('2d')
const TILE_SIZE = 75
// The solution's moves, and the tiles before the first one and after each.
let solutionMoves = []
let solutionStates = []
// One pre-rendered <canvas> per solved-tile index. Lets drawStep paint the
// actual picture fragment for each cell instead of a numbered grey square.
// Rebuilt each time Solve() runs against a fresh upload.
var solutionTileCanvases = []

let debug = false
// Counts solves, so a slow earlier one can't replace a newer screenshot's answer.
let solveToken = 0
function getCurrentPage() {
    return document.getElementById("Navigation").querySelectorAll("input:checked")[0].value
}

function loadPuzzleImage(img) {
    const zone = document.getElementById("PuzzleInputZone");
    zone.classList.remove('dragover');

    const desc = document.getElementById("PuzzleInputDescription");
    desc.innerText = "Got another puzzle? Choose or drag it here";
    desc.style.textAlign = "right";
    desc.style.paddingRight = "5px";

    const puzzleCanvas = document.getElementById("PuzzleCanvas");
    puzzleCanvas.width = img.width;
    puzzleCanvas.height = img.height;
    zone.style.height = `${img.height + 6}px`;
    puzzleCanvas.getContext('2d').drawImage(img, 0, 0);

    canvas.width = img.width;
    canvas.height = img.height;
    ctx.drawImage(img, 0, 0);

    Solve();
}

window.addEventListener("paste", function (e) {
    if (getCurrentPage() != "Puzzle") return;
    const item = Array.from(e.clipboardData.items).find(x => /^image\//.test(x.type));
    if (!item) return;
    const blob = item.getAsFile();
    const img = new Image();
    img.onload = () => loadPuzzleImage(img);
    img.src = URL.createObjectURL(blob);
});

document.getElementById("PuzzleInput").addEventListener('change', function () {
    readFile(this);
});

document.getElementById("PuzzleInputZone").addEventListener('dragover', function (e) {
    e.preventDefault();
    e.stopPropagation();
    this.classList.add('dragover');
});

document.getElementById("PuzzleInputZone").addEventListener('dragleave', function (e) {
    e.preventDefault();
    e.stopPropagation();
    this.classList.remove('dragover');
});

// The Puzzle tab is the default one, so the solver's databases download when
// the visitor starts using the input rather than on every page view. Choosing a
// file takes long enough to cover most of the download; a paste starts it too.
for (const type of ['pointerdown', 'dragenter', 'focusin']) {
    document.getElementById("PuzzleInputZone").addEventListener(type, preparePuzzleSolver, { once: true });
}

function readFile(input) {
    if (!input.files || !input.files[0]) return;
    const reader = new FileReader();
    reader.onload = (event) => {
        const img = new Image();
        img.onload = () => loadPuzzleImage(img);
        img.src = event.target.result;
    };
    reader.readAsDataURL(input.files[0]);
}

function Solve() {
    const solutionDiv = document.getElementById('solution')
    const read = readPuzzle(ctx.getImageData(0, 0, canvas.width, canvas.height))
    if (read.error) {
        solveToken++
        delete solutionDiv.dataset.state
        solutionDiv.innerText = read.error
        return
    }
    const initialState = read.state
    // The state read, for checking a screenshot's reading without solving it.
    solutionDiv.dataset.state = initialState.join(',')

    // Pre-render each solved tile to its own small canvas so drawStep can
    // just drawImage() it, scaled.
    solutionTileCanvases = read.solvedCells.map(cell => {
        const size = Math.max(1, Math.round(cell.w))
        const tile = document.createElement('canvas')
        tile.width = size
        tile.height = size
        tile.getContext('2d').drawImage(canvas, cell.x, cell.y, cell.w, cell.h, 0, 0, size, size)
        return tile
    })

    const token = ++solveToken
    solutionDiv.innerText = 'Solving…'
    solvePuzzle(initialState, initialState.indexOf(15)).then(ans => {
        if (token !== solveToken) return
        showSolution(initialState, ans)
    }).catch(e => {
        if (token !== solveToken) return
        solutionDiv.innerText = e.message === 'timeout'
            ? 'No solution found within 2 minutes. Check that the screenshot shows the whole puzzle and try again.'
            : `The solver failed (${e.message}). Try again in a moment.`
        if (debug) console.error(e.message);
    });
}

// Which tile a move slides into the empty cell, counted from that cell.
const MOVED_TILE = { u: 4, d: -4, l: 1, r: -1 }

const movedTileIndex = (tiles, move) => tiles.indexOf(15) + MOVED_TILE[move]

function tilesAfter(tiles, move) {
    const next = [...tiles]
    const moved = movedTileIndex(tiles, move)
    next[tiles.indexOf(15)] = tiles[moved]
    next[moved] = 15
    return next
}

// Shows the solution as a picture of one step at a time. A click on it goes to
// the next step, the slider to any.
function showSolution(tiles, moves) {
    solutionMoves = moves
    solutionStates = [tiles]
    for (const move of moves) solutionStates.push(tilesAfter(solutionStates.at(-1), move))

    const solutionDiv = document.getElementById('solution')
    solutionDiv.innerHTML = `
        <span class="puzzle-steps">
            <span>Click the picture for the next step, or drag the slider to any step</span>
            <canvas width="${4 * TILE_SIZE}" height="${4 * TILE_SIZE}"></canvas>
            <input type="range" class="form-range" min="0" max="${moves.length}" value="0" aria-label="Step">
            <output></output>
        </span>`
    const picture = solutionDiv.querySelector('canvas')
    const slider = solutionDiv.querySelector('input')
    const label = solutionDiv.querySelector('output')

    const show = () => {
        const step = slider.valueAsNumber
        drawStep(picture.getContext('2d'), step)
        label.innerText = moves.length === 0 ? 'Already solved'
            : step === moves.length ? `Solved in ${moves.length} moves`
            : `Step ${step + 1} of ${moves.length}`
        slider.setAttribute('aria-valuetext', label.innerText)
    }
    slider.addEventListener('input', show)
    picture.addEventListener('click', () => {
        slider.stepUp()
        show()
        // From here the arrow keys go one step back or on.
        slider.focus({ preventScroll: true })
    })
    show()
}

// Draws the tiles after that many moves, with the next one to click marked.
function drawStep(context, step) {
    const tiles = solutionStates[step]
    context.clearRect(0, 0, context.canvas.width, context.canvas.height)
    for (let i = 0; i < tiles.length; i++) {
        const tile = tiles[i];
        const x = (i % 4) * TILE_SIZE;
        const y = Math.floor(i / 4) * TILE_SIZE;

        if (tile === 15) {
            // Empty slot — flat black, no image.
            context.fillStyle = colors.empty;
            context.fillRect(x, y, TILE_SIZE, TILE_SIZE);
            continue;
        }

        const tileCanvas = solutionTileCanvases[tile];
        if (tileCanvas) {
            // Paint the actual picture fragment from the original screenshot,
            // scaled up to the solution tile size.
            context.drawImage(tileCanvas, x, y, TILE_SIZE, TILE_SIZE);
        } else {
            // Fallback in case the canvases weren't built (shouldn't happen
            // after a successful Solve()): grey square + tile number.
            context.fillStyle = colors.tile;
            context.fillRect(x, y, TILE_SIZE, TILE_SIZE);
            context.fillStyle = '#000';
            context.font = '24px Arial';
            context.textAlign = 'center';
            context.textBaseline = 'middle';
            context.fillText(tile, x + TILE_SIZE / 2, y + TILE_SIZE / 2);
        }
    }

    if (step === solutionMoves.length) return
    const moved = movedTileIndex(tiles, solutionMoves[step])
    const x = (moved % 4) * TILE_SIZE;
    const y = Math.floor(moved / 4) * TILE_SIZE;

    // Translucent red wash + thick border so the underlying tile image
    // stays readable while still standing out as "click this one".
    context.fillStyle = 'rgba(255, 0, 0, 0.35)';
    context.fillRect(x, y, TILE_SIZE, TILE_SIZE);
    context.lineWidth = 4;
    context.strokeStyle = colors.highlight;
    context.strokeRect(x + 2, y + 2, TILE_SIZE - 4, TILE_SIZE - 4);
}

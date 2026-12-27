import { preparePuzzleSolver, solvePuzzle } from './puzzle-async-solver';
import { readPuzzle } from './puzzle-recognition.js';

const colors = {
    tile: '#ccc',
    highlight: '#f00',
    empty: '#000'
};


const canvas = document.getElementById('PuzzleOffscreenCanvas')
const ctx = canvas.getContext('2d')
var solutionContext = null
var solutionCanvas = null
var solutionTileSize = 75
var solutionInitial = null
var solutionStep = 0
var solutionSteps = null
// One pre-rendered <canvas> per solved-tile index. Lets DrawSolution paint the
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

    // Pre-render each solved tile to its own small canvas so DrawSolution can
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
        solutionInitial = initialState
        solutionSteps = ans
        ResetSolution()
    }).catch(e => {
        if (token !== solveToken) return
        solutionDiv.innerText = e.message === 'timeout'
            ? 'No solution found within 2 minutes. Check that the screenshot shows the whole puzzle and try again.'
            : `The solver failed (${e.message}). Try again in a moment.`
        if (debug) console.error(e.message);
    });
}

function ResetSolution() {
    let solutionDiv = document.getElementById('solution')
    solutionDiv.innerHTML = "<br /><span>Click on the drawing to show the next step</span><br />"
    solutionStep = 0
    let resetButton = document.createElement("button")
    resetButton.innerText = "Reset to beginning"

    resetButton.addEventListener('click', () => {
        ResetSolution()
    })

    solutionCanvas = document.createElement("canvas")
    solutionCanvas.width = 300
    solutionCanvas.height = 300
    solutionDiv.appendChild(solutionCanvas)
    //solutionDiv.appendChild(resetButton)
    solutionContext = solutionCanvas.getContext('2d');

    DrawSolution()

    solutionCanvas.addEventListener('click', () => {
        const direction = solutionSteps[solutionStep]
        moveTile(direction)
        solutionStep++
        DrawSolution()
    });
}

function DrawSolution() {
    solutionContext.clearRect(0, 0, solutionCanvas.width, solutionCanvas.height);
    // Draw each tile
    for (let i = 0; i < solutionInitial.length; i++) {
        const tile = solutionInitial[i];
        const x = (i % 4) * solutionTileSize;
        const y = Math.floor(i / 4) * solutionTileSize;

        if (tile === 15) {
            // Empty slot — flat black, no image.
            solutionContext.fillStyle = colors.empty;
            solutionContext.fillRect(x, y, solutionTileSize, solutionTileSize);
            continue;
        }

        const tileCanvas = solutionTileCanvases[tile];
        if (tileCanvas) {
            // Paint the actual picture fragment from the original screenshot,
            // scaled up to the solution tile size.
            solutionContext.drawImage(tileCanvas, x, y, solutionTileSize, solutionTileSize);
        } else {
            // Fallback in case the canvases weren't built (shouldn't happen
            // after a successful Solve()): grey square + tile number.
            solutionContext.fillStyle = colors.tile;
            solutionContext.fillRect(x, y, solutionTileSize, solutionTileSize);
            solutionContext.fillStyle = '#000';
            solutionContext.font = '24px Arial';
            solutionContext.textAlign = 'center';
            solutionContext.textBaseline = 'middle';
            solutionContext.fillText(tile, x + solutionTileSize / 2, y + solutionTileSize / 2);
        }
    }

    // Highlight the tile to move
    highlightMove();
}

// Function to highlight the tile to move
function highlightMove() {
    const emptyIndex = solutionInitial.indexOf(15);
    const direction = solutionSteps[solutionStep];
    let tileToMoveIndex;

    switch (direction) {
        case 'u':
            tileToMoveIndex = emptyIndex + 4;
            break;
        case 'd':
            tileToMoveIndex = emptyIndex - 4;
            break;
        case 'l':
            tileToMoveIndex = emptyIndex + 1;
            break;
        case 'r':
            tileToMoveIndex = emptyIndex - 1;
            break;
    }

    if (tileToMoveIndex !== undefined && tileToMoveIndex >= 0 && tileToMoveIndex < solutionInitial.length) {
        const x = (tileToMoveIndex % 4) * solutionTileSize;
        const y = Math.floor(tileToMoveIndex / 4) * solutionTileSize;

        // Translucent red wash + thick border so the underlying tile image
        // stays readable while still standing out as "click this one".
        solutionContext.fillStyle = 'rgba(255, 0, 0, 0.35)';
        solutionContext.fillRect(x, y, solutionTileSize, solutionTileSize);
        solutionContext.lineWidth = 4;
        solutionContext.strokeStyle = colors.highlight;
        solutionContext.strokeRect(x + 2, y + 2, solutionTileSize - 4, solutionTileSize - 4);
    }
}

// Function to move the tile in the specified direction
function moveTile(direction) {
    const emptyIndex = solutionInitial.indexOf(15);
    let tileToMoveIndex;

    switch (direction) {
        case 'u':
            tileToMoveIndex = emptyIndex + 4;
            break;
        case 'd':
            tileToMoveIndex = emptyIndex - 4;
            break;
        case 'l':
            tileToMoveIndex = emptyIndex + 1;
            break;
        case 'r':
            tileToMoveIndex = emptyIndex - 1;
            break;
    }

    if (tileToMoveIndex !== undefined && tileToMoveIndex >= 0 && tileToMoveIndex < solutionInitial.length) {
        // Swap the tiles
        [solutionInitial[emptyIndex], solutionInitial[tileToMoveIndex]] = [solutionInitial[tileToMoveIndex], solutionInitial[emptyIndex]];
    }
}

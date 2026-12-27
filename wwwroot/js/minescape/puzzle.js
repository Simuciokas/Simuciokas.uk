import Puzzle from './puzzle-async-solver';
import { readPuzzle } from './puzzle-recognition.js';
import { unzipSync } from 'fflate';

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

class PartitionData {
    constructor(tiles) {
        this.dbs = [];
        this.partitions = [];
        this.numTiles = 16;
        this._loadDatabase();
    }

    async _loadDatabase() {
        let response = await fetch(`../Data/15/info.json`);
        let json;
        if (response.ok) {
            json = await response.json();
        } else {
            throw new Error('Database info json could not be loaded');
        }

        let promises = [];

        for (let partition of json['partitions']) {
            let fileName = `15_`
                + partition.join(',')
                + '.zip';

            promises.push(fetch(`../Data/15/${fileName}`)
                .then(response => {
                    if (response.ok) {
                        return response.arrayBuffer();
                    } else {
                        throw new Error('Database could not be loaded');
                    }
                }).then(buffer => {

                    let decompressedData;
                    try {
                        let uint8Array = new Uint8Array(buffer);
                        decompressedData = unzipSync(uint8Array);
                    } catch (error) {
                        throw new Error(`Decompression failed: ${error}`);
                    }

                    let fileContent = decompressedData[Object.keys(decompressedData)[0]];

                    this.partitions.push(partition);
                    this.dbs.push(fileContent);
                }));
        }

        await Promise.all(promises);

    }
}

var partitionData = new PartitionData();

function Solve() {
    const solutionDiv = document.getElementById('solution')
    const read = readPuzzle(ctx.getImageData(0, 0, canvas.width, canvas.height))
    if (read.error) {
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

    Puzzle.solve(
        initialState,
        initialState.indexOf(15),
        partitionData.partitions,
        partitionData.dbs
    ).then(ans => {
        solutionInitial = initialState
        solutionSteps = ans
        ResetSolution()
        //document.getElementById('solution').innerText = "Solution: \n\n" + ans + "\n\nInstructions: \n\nu - tile goes up\nd - tile goes down\nr - tile goes right\nl - tile goes left";
    }).catch(e => {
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

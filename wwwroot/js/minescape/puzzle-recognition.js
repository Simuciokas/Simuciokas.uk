// Reads a Puzzle box screenshot: finds the unsolved grid and the solved picture
// to its right, and works out which solved tile each unsolved cell shows.
//
// Each tile has a black frame line on its left and top, so the tiles' left
// edges sit at x0 + k·pitch (k = 0..3 unsolved, 5..8 solved: one empty pitch
// separates the grids) and their top edges at y0 + k·pitch (k = 0..3). The
// grids' right and bottom edges don't always have a line, and the empty cell
// breaks the lines beside it, so a line is any narrow dark run at least two
// tiles long. The pitch is fitted to a fraction of a pixel, which reads every GUI
// scale and resized screenshots alike. Tiles are compared by averaged colour
// patches rather than exact pixels: at some GUI scales the game draws a tile's
// two copies a pixel column apart.

const DARK = 30;            // brightest channel value a frame-line pixel can have
const LINE_TILES = 1.75;    // a frame line runs at least this many tiles long
const MIN_PITCH = 8;        // smallest tile pitch searched, in pixels
const PATCHES = 8;          // colour patches per tile side
const INSET = 0.15;         // share of each tile edge skipped, to miss the lines
const MAX_COST = 24;        // mean colour difference above which tiles don't match
const MAX_LINE = 24;        // widest dark band counted as a line, in pixels

const COLUMN_LINES = [0, 1, 2, 3, 5, 6, 7, 8];
const ROW_LINES = [0, 1, 2, 3];

export const BAD_IMAGE = 'Bad image. Include a picture that contains Unsolved and Solved puzzle';

export function readPuzzle({ data, width, height }) {
    const dark = new Uint8Array(width * height);
    for (let i = 0, p = 0; i < dark.length; i++, p += 4) {
        dark[i] = Math.max(data[p], data[p + 1], data[p + 2]) <= DARK ? 1 : 0;
    }

    // Both grids span nine pitches across and four down. Tiles are square, so
    // the rows take the pitch fitted from the eight column lines.
    const cols = fitLines(lineRuns(dark, width, height, true), COLUMN_LINES, 9, width / 9);
    if (!cols) return { error: BAD_IMAGE };
    const rows = fitLines(lineRuns(dark, width, height, false), ROW_LINES, 4, null, cols.pitch);
    if (!rows) return { error: BAD_IMAGE };

    const cell = (gridCol, row) => ({
        x: cols.start + gridCol * cols.pitch,
        y: rows.start + row * rows.pitch,
        w: cols.pitch,
        h: rows.pitch,
    });
    const unsolvedCells = [], solvedCells = [];
    for (let r = 0; r < 4; r++) {
        for (let c = 0; c < 4; c++) {
            unsolvedCells.push(cell(c, r));
            solvedCells.push(cell(c + 5, r));
        }
    }
    const unsolved = unsolvedCells.map(c => patches(data, width, height, c));
    const solved = solvedCells.map(c => patches(data, width, height, c));

    const state = assign(unsolved, solved);
    if (!state || !isSolvable(state)) return { error: BAD_IMAGE };
    return { state, solvedCells };
}

// Longest run of line pixels in each column (vertical lines) or row. A line
// pixel is dark with light pixels within MAX_LINE on both sides across the
// line, which leaves out dark areas: the world behind the GUI, night scenes.
// Light pixels count only in pairs, so specks of light in a dark area don't
// turn the dark around them into lines. Where lines cross, the crossing line is
// a wide dark band, so a run carries on through up to MAX_LINE dark pixels.
function lineRuns(dark, width, height, vertical) {
    const across = vertical ? width : height;  // one profile entry per position across the lines
    const along = vertical ? height : width;
    const lane = new Uint8Array(across);       // dark pixels across the lines, at one point along them
    const solid = new Uint8Array(across);
    const fromLight = new Int32Array(across);
    const run = new Int32Array(across), gap = new Int32Array(across);
    const best = new Float64Array(across);
    for (let i = 0; i < along; i++) {
        for (let o = 0; o < across; o++) lane[o] = vertical ? dark[i * width + o] : dark[o * width + i];
        for (let o = 0; o < across; o++) {
            const lightBefore = o === 0 || !lane[o - 1], lightAfter = o === across - 1 || !lane[o + 1];
            solid[o] = !lane[o] && (lightBefore || lightAfter) ? 1 : 0;
        }
        // Distance to the nearest solid light before, then after, each position.
        let d = 0;
        for (let o = 0; o < across; o++) { d = solid[o] ? 0 : d + 1; fromLight[o] = d; }
        d = 0;
        for (let o = across - 1; o >= 0; o--) {
            d = solid[o] ? 0 : d + 1;
            if (lane[o] && d <= MAX_LINE && fromLight[o] <= MAX_LINE) {
                run[o] += gap[o] + 1;
                gap[o] = 0;
                if (run[o] > best[o]) best[o] = run[o];
            } else if (run[o] && lane[o] && gap[o] < MAX_LINE) {
                gap[o]++;
            } else {
                run[o] = 0;
                gap[o] = 0;
            }
        }
    }
    return best;
}

// Finds start and pitch such that a frame line lies at start + k·pitch for
// every k in `lines`, and `span` pitches from start fit in the image. Pitches
// from MIN_PITCH to maxPitch are tried in 0.05 px steps, or only `fixedPitch`.
function fitLines(runs, lines, span, maxPitch, fixedPitch) {
    const n = runs.length;
    const runNear = x => {
        const i = Math.round(x);
        let best = 0;
        for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < n && runs[j] > best) best = runs[j];
        return best;
    };
    const starts = [];
    for (let x = 0; x < n; x++) if (runs[x] >= LINE_TILES * MIN_PITCH) starts.push(x);

    let best = null;
    const tryPitch = pitch => {
        const minRun = LINE_TILES * pitch;
        for (const start of starts) {
            if (runs[start] < minRun) continue;
            if (start + span * pitch > n + INSET * pitch) break;
            // Grids with right and bottom edges also fit one pitch further on,
            // which would take the gap between the grids for a column of tiles.
            // Nothing lies one pitch before the first line.
            if (runNear(start - pitch) >= minRun) continue;
            // A frame line is at most four tiles long; longer runs score no more.
            let total = 0;
            for (const k of lines) {
                const r = runNear(start + k * pitch);
                if (r < minRun) { total = -1; break; }
                total += Math.min(r, 4.5 * pitch);
            }
            if (total > 0 && (!best || total > best.total)) best = { start, pitch, total };
        }
    };
    if (fixedPitch) tryPitch(fixedPitch);
    else for (let p = MIN_PITCH; p <= maxPitch; p += 0.05) tryPitch(p);

    return best && refine(runs, best, lines, !!fixedPitch);
}

// Least-squares fit through the far edges of the lines found (where each tile's
// picture starts), for a start and pitch to a fraction of a pixel; with
// keepPitch only the start. Not the line centres: tiles from the solved
// picture's right column and bottom row carry its border, a second band just
// before the next line.
function refine(runs, { start, pitch }, lines, keepPitch) {
    const minRun = LINE_TILES * pitch;
    const ks = [], edges = [];
    for (const k of lines) {
        const guess = start + k * pitch;
        let edge = -1;
        for (let x = Math.ceil(guess - pitch / 4); x <= Math.floor(guess + pitch / 4); x++) {
            if (x >= 0 && x < runs.length && runs[x] >= minRun) edge = x + 1;
        }
        if (edge >= 0) { ks.push(k); edges.push(edge); }
    }
    const m = ks.length;
    const mk = ks.reduce((a, b) => a + b, 0) / m;
    const me = edges.reduce((a, b) => a + b, 0) / m;
    let sxy = 0, sxx = 0;
    for (let i = 0; i < m; i++) {
        sxy += (ks[i] - mk) * (edges[i] - me);
        sxx += (ks[i] - mk) ** 2;
    }
    const fitted = keepPitch || sxx === 0 ? pitch : sxy / sxx;
    return { start: me - fitted * mk, pitch: fitted };
}

// PATCHES × PATCHES average colours from the inside of a cell.
function patches(data, width, height, { x, y, w, h }) {
    const out = new Float64Array(PATCHES * PATCHES * 3);
    const x0 = x + w * INSET, y0 = y + h * INSET;
    const pw = w * (1 - 2 * INSET) / PATCHES, ph = h * (1 - 2 * INSET) / PATCHES;
    for (let py = 0; py < PATCHES; py++) {
        for (let px = 0; px < PATCHES; px++) {
            const xa = Math.max(0, Math.floor(x0 + px * pw));
            const xb = Math.min(width, Math.max(xa + 1, Math.floor(x0 + (px + 1) * pw)));
            const ya = Math.max(0, Math.floor(y0 + py * ph));
            const yb = Math.min(height, Math.max(ya + 1, Math.floor(y0 + (py + 1) * ph)));
            let r = 0, g = 0, b = 0, num = 0;
            for (let yy = ya; yy < yb; yy++) {
                for (let xx = xa; xx < xb; xx++) {
                    const i = (yy * width + xx) * 4;
                    r += data[i]; g += data[i + 1]; b += data[i + 2]; num++;
                }
            }
            const o = (py * PATCHES + px) * 3;
            out[o] = r / num; out[o + 1] = g / num; out[o + 2] = b / num;
        }
    }
    return out;
}

function cost(a, b) {
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    return sum / a.length;
}

// Pairs each unsolved cell with a solved tile, closest pairs first. The empty
// cell pairs with the solved picture's empty corner, tile 15. Returns null when
// some cell matches no tile closely enough.
function assign(unsolved, solved) {
    const pairs = [];
    for (let u = 0; u < 16; u++) {
        for (let s = 0; s < 16; s++) pairs.push({ u, s, c: cost(unsolved[u], solved[s]) });
    }
    pairs.sort((a, b) => a.c - b.c);
    const state = new Array(16).fill(-1);
    const taken = new Array(16).fill(false);
    for (const { u, s, c } of pairs) {
        if (state[u] !== -1 || taken[s]) continue;
        if (c > MAX_COST) return null;
        state[u] = s;
        taken[s] = true;
    }
    return state;
}

// A 4×4 sliding puzzle can reach the solved order only if the inversions plus
// the empty cell's row (from the top) are odd, as in the solved state. A misread
// that swaps two tiles fails this, instead of leaving the solver searching.
export function isSolvable(state) {
    let inversions = 0;
    const tiles = state.filter(t => t !== 15);
    for (let i = 0; i < tiles.length; i++) {
        for (let j = i + 1; j < tiles.length; j++) if (tiles[i] > tiles[j]) inversions++;
    }
    return (inversions + Math.floor(state.indexOf(15) / 4)) % 2 === 1;
}

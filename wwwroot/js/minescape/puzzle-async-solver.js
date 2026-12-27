// Runs the Puzzle box solver in a worker, started on first use. The worker
// downloads and keeps the pattern databases itself, so only visitors who use
// the Puzzle box fetch them, and each solve sends just the 16 tiles.

const TIMEOUT_MS = 120000;

let worker = null;
let nextId = 0;
const pending = new Map();   // solve id -> { resolve, reject, timer }

// The worker's content hash, filled in by build.mjs, so a changed worker gets a
// new URL past the year-long cache on /dist files.
const WORKER_VERSION = typeof PUZZLE_WORKER_VERSION === 'string' ? PUZZLE_WORKER_VERSION : '';

function startWorker() {
    worker = new Worker(new URL(`./puzzle-solver.worker.js?v=${WORKER_VERSION}`, import.meta.url), { type: 'module' });
    worker.onmessage = e => {
        const { id, moves, error } = e.data;
        const job = pending.get(id);
        if (!job) return;
        pending.delete(id);
        clearTimeout(job.timer);
        if (error) job.reject(new Error(error));
        else job.resolve(moves);
    };
    // Resolved against the page: the worker's own URL is under /dist/.
    worker.postMessage({ type: 'load', base: new URL('../Data/15/', location.href).href });
}

// Starts the worker, and with it the database download, ahead of the first solve.
export function preparePuzzleSolver() {
    if (!worker) startWorker();
}

// Resolves with the moves; rejects with Error('timeout') when no solution comes
// within the time limit.
export function solvePuzzle(tiles, emptyPos, timeout = TIMEOUT_MS) {
    preparePuzzleSolver();
    return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
            // A running search can't be interrupted, so the worker goes; the
            // next solve starts a new one, which reloads the databases from the
            // browser cache.
            worker.terminate();
            worker = null;
            for (const job of pending.values()) {
                clearTimeout(job.timer);
                job.reject(new Error('timeout'));
            }
            pending.clear();
        }, timeout);
        pending.set(id, { resolve, reject, timer });
        worker.postMessage({ type: 'solve', id, tiles, emptyPos });
    });
}

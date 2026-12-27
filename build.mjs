import { build } from 'esbuild';
import { readFile, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';

const outDir = 'wwwroot/dist';

await rm(outDir, { recursive: true, force: true });

// Puzzle worker, built first. esbuild doesn't bundle `new Worker(new URL(...))`
// references automatically, so the worker is its own entry next to the main
// bundle. puzzle-async-solver.js loads it from /dist/puzzle-solver.worker.js
// with ?v=<content hash> (PUZZLE_WORKER_VERSION below): /dist files are cached
// for a year, so without it browsers and Cloudflare keep running an old worker
// against a new page.
await build({
    entryPoints: ['wwwroot/js/minescape/puzzle-solver.worker.js'],
    bundle: true,
    format: 'esm',
    outfile: `${outDir}/puzzle-solver.worker.js`,
    sourcemap: 'external',
    minify: true,
    target: ['es2022'],
    legalComments: 'none',
    logLevel: 'info',
});

const workerVersion = createHash('sha256')
    .update(await readFile(`${outDir}/puzzle-solver.worker.js`))
    .digest('base64url')
    .slice(0, 16);

// Main bundle. Code-splitting on so dynamic imports (e.g. chart.js inside
// ge.js) land in their own chunks loaded only when the GE tab renders.
await build({
    entryPoints: ['wwwroot/js/minescape/_entry.js'],
    bundle: true,
    format: 'esm',
    splitting: true,
    outdir: outDir,
    entryNames: 'minescape-solvers',
    chunkNames: 'chunks/[name]-[hash]',
    assetNames: 'chunks/[name]-[hash]',
    sourcemap: 'external',                 // .map emitted, no //# sourceMappingURL comment
    minify: true,
    target: ['es2022'],
    legalComments: 'none',
    logLevel: 'info',
    define: { PUZZLE_WORKER_VERSION: JSON.stringify(workerVersion) },
});

console.log(`built ${outDir}/minescape-solvers.js + puzzle-solver.worker.js`);

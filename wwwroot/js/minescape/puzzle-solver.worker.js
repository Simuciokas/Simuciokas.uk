import PuzzleSolver from './puzzle-algorithm'
import { unzipSync } from 'fflate'

// The page sends 'load' once, with the pattern databases' base URL, then one
// 'solve' per screenshot. The databases (4.4 MB of zips, 34 MB unpacked) stay
// in this worker; solves wait for them to finish loading.
let base = null
let databases = null

async function loadDatabases(baseUrl) {
    const response = await fetch(baseUrl + 'info.json')
    if (!response.ok) throw new Error('Database info json could not be loaded')
    const { partitions } = await response.json()
    const dbs = await Promise.all(partitions.map(async partition => {
        const res = await fetch(`${baseUrl}15_${partition.join(',')}.zip`)
        if (!res.ok) throw new Error('Database could not be loaded')
        const files = unzipSync(new Uint8Array(await res.arrayBuffer()))
        return files[Object.keys(files)[0]]
    }))
    return { partitions, dbs }
}

onmessage = async e => {
    const message = e.data
    if (message.type === 'load') {
        base = message.base
        databases = loadDatabases(base)
        databases.catch(() => {})   // reported to the solve that waits on it
        return
    }

    let loaded
    try {
        loaded = await (databases ??= loadDatabases(base))
    } catch (error) {
        databases = null   // the next solve tries the download again
        postMessage({ id: message.id, error: error.message })
        return
    }
    try {
        const moves = await new PuzzleSolver(message.tiles, message.emptyPos, loaded.partitions, loaded.dbs).solve()
        postMessage({ id: message.id, moves })
    } catch (error) {
        postMessage({ id: message.id, error: error.message })
    }
}

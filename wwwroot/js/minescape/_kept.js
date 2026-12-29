// Keeps what the exchange answered for a day, also between visits. It is in the
// browser's Cache storage, because localStorage has no room for all offers of
// the exchange. Where that is blocked, the copies last until the page is closed.

const DAY_MS = 24 * 60 * 60 * 1000;
// Needs a new name whenever the kept data gets another shape.
const STORE = 'exchange-1';

const inMemory = new Map(); // key -> { data, at }
const loading = new Map(); // key -> { result, notBefore }

const addressOf = key => `/kept/${encodeURIComponent(key)}`;
const timeOf = response => Number(response.headers.get('kept-at'));

async function read(key) {
    try {
        const response = await (await caches.open(STORE)).match(addressOf(key));
        return response && { data: await response.json(), at: timeOf(response) };
    } catch {
        return undefined;
    }
}

async function write(key, { data, at }) {
    try {
        const response = new Response(JSON.stringify(data), { headers: { 'kept-at': at } });
        await (await caches.open(STORE)).put(addressOf(key), response);
    } catch { /* storage blocked or full */ }
}

// What load() gives, as { data, at }, `at` being the time it was asked for. An
// earlier copy is used if it is less than a day old and not from before
// `notBefore`. If load() fails, the earlier copy stays.
export async function keep(key, load, notBefore = 0) {
    const now = Date.now();
    // A copy from the future: the computer's clock has been set back.
    const usable = copy => copy && copy.at >= Math.max(now - DAY_MS, notBefore) && copy.at <= now;
    if (usable(inMemory.get(key))) return inMemory.get(key);

    const running = loading.get(key);
    if (running?.notBefore >= notBefore) return running.result;

    const result = (async () => {
        let copy = await read(key);
        if (!usable(copy)) {
            copy = { data: await load(), at: now };
            write(key, copy);
        }
        inMemory.set(key, copy);
        return copy;
    })();
    loading.set(key, { result, notBefore });
    try {
        return await result;
    } finally {
        if (loading.get(key)?.result === result) loading.delete(key);
    }
}

// Frees the storage of copies that are too old to be used.
export async function dropOldCopies() {
    try {
        const store = await caches.open(STORE);
        for (const request of await store.keys()) {
            if (timeOf(await store.match(request)) < Date.now() - DAY_MS) await store.delete(request);
        }
    } catch { /* storage blocked */ }
}

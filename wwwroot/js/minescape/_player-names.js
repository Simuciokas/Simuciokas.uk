// The names of players, by the exchange's id for them. Each takes a request, so
// the browser collects them and asks for a name again only after a year.
import { askExchange } from './_exchange.js';

const STORAGE_KEY = 'gePlayerNames'; // id -> [name, when it was loaded]
const YEAR_MS = 365 * 24 * 60 * 60 * 1000;

const known = collected();
const asking = new Map(); // id -> promise

// What the storage holds. Another tab may have added to it.
function collected() {
    try {
        const entries = Object.entries(JSON.parse(localStorage.getItem(STORAGE_KEY)) ?? {});
        return Object.fromEntries(entries.filter(([, [, loadedAt]]) => loadedAt > Date.now() - YEAR_MS));
    } catch {
        return {};
    }
}

// The player's id until the name is loaded.
export const playerName = id => known[id]?.[0] ?? id;

async function ask(id) {
    try {
        const { name } = await askExchange(`users/${id}`, { patient: false });
        if (name) known[id] = [name, Date.now()];
    } catch (error) {
        console.error('GE: loading a player name failed:', error);
    } finally {
        asking.delete(id);
    }
}

// Loads the names that aren't known yet. Those that fail are asked for again the
// next time.
export async function loadPlayerNames(ids) {
    const missing = [...new Set(ids)].filter(id => !known[id]);
    if (!missing.length) return;
    await Promise.all(missing.map(id => {
        if (!asking.has(id)) asking.set(id, ask(id));
        return asking.get(id);
    }));
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...collected(), ...known }));
    } catch { /* storage blocked or full */ }
}

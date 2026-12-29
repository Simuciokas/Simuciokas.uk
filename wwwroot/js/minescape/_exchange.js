// Every request to the exchange's API goes through askExchange().
//
// The API refuses an address for 10 seconds once it has sent about 100 requests
// within 10 seconds. Its 429 has no CORS header, so the page sees only a failed
// fetch, the same as without a connection.

const API = 'https://api.gameslabs.net/1.0.0/';

// Stays below the limit: other tabs and people at the same address count too.
const WINDOW_MS = 10_000;
const MAX_PER_WINDOW = 80;

const REFUSAL_MS = 11_000;
// Together longer than a refusal, which can be there from the first request on.
const RETRY_WAITS = [1000, 2000, 4000, 5000];
const GIVE_UP_MS = 11_500;
// Answers this fresh are used again.
const KEPT_MS = 30_000;

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const sentAt = [];
let pausedUntil = 0;
let lastAnswerAt = 0;
let onWaiting = () => { };
const answers = new Map(); // path -> { answer, askedAt }

// The callback gets the time until which requests have to wait.
export function whenExchangeWaits(callback) {
    onWaiting = callback;
}

// Resolves when the next request may be sent.
async function myTurn() {
    for (; ;) {
        const now = Date.now();
        while (sentAt[0] <= now - WINDOW_MS) sentAt.shift();
        const windowFreeAt = sentAt.length < MAX_PER_WINDOW ? 0 : sentAt[0] + WINDOW_MS;
        const waitUntil = Math.max(pausedUntil, windowFreeAt);
        if (waitUntil <= now) {
            sentAt.push(now);
            return;
        }
        if (waitUntil - now > 1000) onWaiting(waitUntil);
        await sleep(waitUntil - now);
    }
}

async function load(path, patient) {
    const waits = patient ? [...RETRY_WAITS] : RETRY_WAITS.slice(0, 1);
    let failedAt = 0;
    for (; ;) {
        await myTurn();
        let error;
        let status = 0;
        try {
            const response = await fetch(API + path);
            status = response.status;
            if (response.ok) {
                const data = await response.json();
                lastAnswerAt = Date.now();
                return data;
            }
            error = new Error(`HTTP ${status} for ${path}`);
        } catch (e) {
            error = e;
        }
        // Asking again doesn't help, for example for an item that doesn't exist.
        if (status >= 400 && status < 500 && status !== 429) throw error;

        const now = Date.now();
        const failedBefore = failedAt > 0;
        failedAt ||= now;
        if (now - failedAt > GIVE_UP_MS) throw error;

        // A refusal: failed twice while nothing else got an answer, and shortly
        // before that the exchange was answering. Without an answer since the last
        // pause it isn't the limit, but the exchange that is down.
        const looksRefused = !status && navigator.onLine && failedBefore
            && lastAnswerAt < failedAt && failedAt - lastAnswerAt < KEPT_MS
            && lastAnswerAt > pausedUntil - REFUSAL_MS;
        if (status === 429 || looksRefused) {
            if (pausedUntil < now) pausedUntil = now + REFUSAL_MS;
            continue;
        }

        if (!waits.length) throw error;
        await sleep(waits.shift());
    }
}

// The JSON answer for a path below the API's address. A failed request is tried
// again for about 12 seconds, or once if it isn't worth holding up the page for.
export function askExchange(path, { patient = true } = {}) {
    const now = Date.now();
    for (const [key, { askedAt }] of answers) {
        if (now - askedAt > KEPT_MS) answers.delete(key);
    }
    const kept = answers.get(path);
    if (kept) return kept.answer;
    const entry = { answer: load(path, patient), askedAt: now };
    answers.set(path, entry);
    entry.answer.catch(() => {
        if (answers.get(path) === entry) answers.delete(path);
    });
    return entry.answer;
}

// Makes the next requests ask the exchange again.
export function forgetAnswers() {
    answers.clear();
}

/**
 * Millo — JSON persistence layer
 * ─────────────────────────────────────────────────────────────
 * A tiny, dependency-free data store with atomic writes.
 * Every mutation goes through `mutate()` so writes are serialised
 * and never interleave (no half-written files).
 *
 * For real production traffic swap this for Postgres — the whole
 * rest of the app talks to the small API surface at the bottom.
 */

'use strict';

const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');

const DEFAULT_DB = {
  users: [],
  products: [],
  orders: [],
  reviews: [],
  meta: {
    listingFeeCents: 2500,
    commissionRate: 5,
    platformName: 'Millo Marketplace',
    currency: 'CAD',
  },
};

let state = null;
let writeChain = Promise.resolve();
let flushTimer = null;

function emptyDb() {
  return JSON.parse(JSON.stringify(DEFAULT_DB));
}

function load(seedFn) {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  if (fs.existsSync(DB_FILE)) {
    try {
      const raw = fs.readFileSync(DB_FILE, 'utf8');
      const parsed = JSON.parse(raw);
      state = { ...emptyDb(), ...parsed };
      state.meta = { ...DEFAULT_DB.meta, ...(parsed.meta || {}) };
      return state;
    } catch (err) {
      console.error('⚠️  Could not read data/db.json — starting fresh:', err.message);
      try {
        fs.copyFileSync(DB_FILE, DB_FILE + '.corrupt-' + Date.now());
      } catch (_) { /* ignore */ }
    }
  }

  state = emptyDb();
  if (typeof seedFn === 'function') seedFn(state);
  persistNow();
  return state;
}

function getState() {
  if (!state) throw new Error('Store not initialised — call load() first');
  return state;
}

function persistNow() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

/** Queue a debounced-but-ordered flush to disk. */
function persist() {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    const snapshot = JSON.stringify(state, null, 2);
    writeChain = writeChain.then(async () => {
      const tmp = DB_FILE + '.tmp';
      await fs.promises.writeFile(tmp, snapshot);
      await fs.promises.rename(tmp, DB_FILE);
    }).catch(err => console.error('⚠️  Persist failed:', err.message));
  }, 10);
}

/** Run a mutation against the state and schedule a persist. */
function mutate(fn) {
  const result = fn(getState());
  persist();
  return result;
}

/** Flush pending writes (used on shutdown / tests). */
async function flush() {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
    persistNow();
  }
  await writeChain;
}

function nextId(collection) {
  const rows = getState()[collection] || [];
  return rows.reduce((max, row) => Math.max(max, Number(row.id) || 0), 0) + 1;
}

function findById(collection, id) {
  const numeric = Number(id);
  return (getState()[collection] || []).find(row => Number(row.id) === numeric) || null;
}

module.exports = {
  load,
  getState,
  mutate,
  flush,
  nextId,
  findById,
  persist,
  DB_FILE,
  DATA_DIR,
};

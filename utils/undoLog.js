/**
 * Run log with Undo, copied from the variant sync tool and widened for this app.
 * Every live run writes down what it created or changed, and what it was before, so Undo can put it back.
 *
 * Entry types (v1 defines the shape; each create step adds its own as it is built):
 *   product-created, collection-created, fabric-created, fabric-range-created,
 *   sample-variant-created, status, metafield-set (with the old value)
 * An entry records only what THIS run made. Undo never touches anything that was there before.
 *
 * Records are saved on the server (uploads/runs/<id>.json) AND offered as a download, because Render's
 * disk is wiped on restarts. A run file can be uploaded again later.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DIR = path.join(__dirname, '../uploads/runs');
fs.mkdirSync(DIR, { recursive: true });

const TYPE = 'bedsmith-import-run';
const newId = () => `run-${new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`;
const safeId = id => /^run-\d{14}-[0-9a-f]{6}$/.test(String(id || ''));
const file = id => path.join(DIR, `${id}.json`);

function startRun(kind, label, brand = null) {
  return { type: TYPE, version: 1, id: newId(), kind, label, brand, createdAt: new Date().toISOString(),
    store: process.env.SHOPIFY_STORE, entries: [] };
}

function add(run, entry) { run.entries.push({ ...entry, at: new Date().toISOString() }); }

/** Save now and after each step, so a run that fails halfway can still be undone */
function save(run) {
  if (!run.entries.length) return null;
  fs.writeFileSync(file(run.id), JSON.stringify(run, null, 2));
  return run.id;
}

function load(id) {
  if (!safeId(id)) return null;
  try { return JSON.parse(fs.readFileSync(file(id), 'utf8')); } catch (_) { return null; }
}

function importRun(obj) {
  if (!obj || obj.type !== TYPE || !safeId(obj.id) || !Array.isArray(obj.entries)) throw new Error('Not a Bed Smith run file');
  if (obj.store && process.env.SHOPIFY_STORE && obj.store !== process.env.SHOPIFY_STORE) {
    throw new Error(`This run file is for another store (${obj.store})`);
  }
  const existing = load(obj.id);   // keep "already undone" marks from the server copy
  const merged = existing ? { ...obj, entries: obj.entries.map((e, i) => ({ ...e, undoneAt: e.undoneAt || existing.entries[i]?.undoneAt })) } : obj;
  fs.writeFileSync(file(obj.id), JSON.stringify(merged, null, 2));
  return merged;
}

function summarise(r) {
  const counts = r.entries.reduce((a, e) => { a[e.type] = (a[e.type] || 0) + 1; return a; }, {});
  return { id: r.id, kind: r.kind, label: r.label, brand: r.brand || '', createdAt: r.createdAt,
    changes: r.entries.length, undone: r.entries.filter(e => e.undoneAt).length, counts };
}

function list() {
  return fs.readdirSync(DIR).filter(f => f.endsWith('.json')).map(f => load(f.replace(/\.json$/, ''))).filter(Boolean)
    .map(summarise).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function markUndone(run, indexes) {
  const now = new Date().toISOString();
  for (const i of indexes) if (run.entries[i]) run.entries[i].undoneAt = now;
  fs.writeFileSync(file(run.id), JSON.stringify(run, null, 2));
}

module.exports = { startRun, add, save, load, importRun, list, summarise, markUndone, safeId, file, TYPE };

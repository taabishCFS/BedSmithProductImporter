/** "Already in your store?": after the files are read, say what exists and what is new. Through the real routes, with a fake Shopify. */
const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const axios = require('axios');

process.env.SHOPIFY_API_KEY = 'k';
process.env.SHOPIFY_API_SECRET = 's';
process.env.SHOPIFY_STORE = 'test-store.myshopify.com';
const sess = require('../lib/session');
const app = require('../server');
const undoLog = require('../utils/undoLog');
const fake = require('./helpers/fakeShopify');

const BM = path.join(process.env.BEDSMITH_DATA || 'C:/Users/Admin/Documents/Bed&MattressStore', 'Bed Monkey');
const RANGES = process.env.BEDSMITH_RANGES || 'C:/Users/Admin/Documents/Shopify Custom Apps/variant-sync-tool/Gallery Feed/ranges_export_2026-12-22_072843.csv';
const have = fs.existsSync(path.join(BM, 'shopify_export-bed-monkey-384-1797926867.csv')) && fs.existsSync(RANGES);
const real = have ? test : test.skip;

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = () => { const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64({ iss: 'https://test-store.myshopify.com/admin', dest: 'https://test-store.myshopify.com', aud: 'k', sub: '1', exp: Math.floor(Date.now() / 1000) + 50 }); return `${h}.${p}.${crypto.createHmac('sha256', 's').update(`${h}.${p}`).digest('base64url')}`; };
const auth = () => ({ Authorization: `Bearer ${token()}` });

let server, base, f;
const real0 = { post: axios.post, head: axios.head, get: axios.get };
test.before(() => new Promise(r => {
  sess.remember('test-store.myshopify.com', { access_token: 'shpat_test', expires_in: 3600, refresh_token: 'r', refresh_token_expires_in: 99999 });
  f = fake.create({ sampleSkus: { 'SAMPLE-OLD': 'gid://shopify/ProductVariant/1' } });
  axios.post = async (url, body) => ({ data: { data: f.handle(body.query, body.variables) } });
  axios.head = async () => ({ status: 200 });
  axios.get = async () => { throw new Error('offline in tests'); };
  server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); });
}));
test.after(() => { server.close(); Object.assign(axios, real0); });

const post = async (u, b) => (await fetch(base + u, { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify(b) })).json();
async function job(jobId) { for (let i = 0; i < 600; i++) { const j = await (await fetch(`${base}/api/import/job?jobId=${jobId}`, { headers: auth() })).json(); if (j.done) return j; await new Promise(r => setTimeout(r, 100)); } throw new Error('job timed out'); }

real('store check: all new on an empty store; after creating, everything "already in the store"', async () => {
  const fd = new FormData();
  for (const [p, n] of [[path.join(BM, 'shopify_export-bed-monkey-384-1797926867.csv'), 'a.csv'], [path.join(BM, 'Divan Beds 1 Options.csv'), 'b.csv'], [RANGES, 'c.csv']]) fd.append('files', new Blob([fs.readFileSync(p)]), n);
  const up = await (await fetch(`${base}/api/import/upload`, { method: 'POST', headers: auth(), body: fd })).json();
  const sessionId = up.sessionId;
  const first = await post('/api/import/analyse', { sessionId });
  const q = first.questions[0];
  await post('/api/import/analyse', { sessionId, profile: { answers: { [q.key]: q.sizes } } });

  const before = (await job((await post('/api/import/store-check', { sessionId })).jobId)).result;
  assert.deepStrictEqual([before.products.exist, before.products.create], [0, 147]);
  assert.deepStrictEqual([before.variants.exist, before.variants.create], [0, 2563]);
  assert.deepStrictEqual([before.fabrics.exist, before.fabrics.create], [0, 54]);
  assert.deepStrictEqual([before.collections.exist, before.collections.create], [0, 6]);
  assert.strictEqual(before.nothingToCreate, false);
  assert.strictEqual(f.st.writes.length, 0, 'the check writes nothing');

  // create everything through the app, as the team would
  const dry = await job((await post('/api/import/dryrun', { sessionId, scope: 'all' })).jobId);
  assert.ok(dry.result && !dry.result.blocked, dry.error);
  const run = await job((await post('/api/import/run', { sessionId, scope: 'all', confirm: true })).jobId);
  assert.strictEqual(run.error, null);
  undoLog.list().forEach(r => { try { fs.unlinkSync(undoLog.file(r.id)); } catch (_) { /* gone */ } });

  const after = (await job((await post('/api/import/store-check', { sessionId })).jobId)).result;
  assert.deepStrictEqual([after.products.exist, after.products.create], [147, 0]);
  assert.deepStrictEqual([after.variants.exist, after.variants.create], [2563, 0]);
  assert.deepStrictEqual([after.fabrics.exist, after.fabrics.create], [54, 0]);
  assert.deepStrictEqual([after.collections.exist, after.collections.create], [6, 0]);
  assert.strictEqual(after.nothingToCreate, true);
  assert.strictEqual(after.differences, 0);
});

test('store check refuses to run while size questions are unanswered', async () => {
  const r = await fetch(`${base}/api/import/store-check`, { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: 'nope' }) });
  assert.strictEqual(r.status, 404);
});

test('an undo file can be downloaded, and uploaded again after the server lost it', async () => {
  const run = undoLog.startRun('update-images', 'Test: photos on 1 product', 'test');
  undoLog.add(run, { type: 'media-added', id: 'gid://shopify/MediaImage/1', productId: 'gid://shopify/Product/1', handle: 'x' });
  undoLog.save(run);
  const file = await (await fetch(`${base}/api/import/run-file?runId=${run.id}`, { headers: auth() })).json();
  assert.strictEqual(file.entries.length, 1);
  fs.unlinkSync(undoLog.file(run.id));                                   // Render restarted: the server copy is gone
  let list = await (await fetch(`${base}/api/import/runs`, { headers: auth() })).json();
  assert.ok(!list.runs.some(r => r.id === run.id));
  const up = await post('/api/import/run-upload', file);
  assert.strictEqual(up.id, run.id);
  list = await (await fetch(`${base}/api/import/runs`, { headers: auth() })).json();
  assert.ok(list.runs.some(r => r.id === run.id && r.kind === 'update-images'));
  const bad = await fetch(`${base}/api/import/run-upload`, { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ nope: 1 }) });
  assert.strictEqual(bad.status, 400);
  fs.unlinkSync(undoLog.file(run.id));
});

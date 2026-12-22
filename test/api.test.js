/** The import API through the real server, with a signed ID token and a stubbed Shopify. */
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

const DATA = process.env.BEDSMITH_DATA || 'C:/Users/Admin/Documents/Bed&MattressStore';
const BM = path.join(DATA, 'Bed Monkey');
const have = fs.existsSync(path.join(BM, 'shopify_export-bed-monkey-384-1797926867.csv'));
const real = have ? test : test.skip;

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken() {
  const h = b64({ alg: 'HS256', typ: 'JWT' });
  const p = b64({ iss: 'https://test-store.myshopify.com/admin', dest: 'https://test-store.myshopify.com', aud: 'k', sub: '1', exp: Math.floor(Date.now() / 1000) + 50 });
  return `${h}.${p}.${crypto.createHmac('sha256', 's').update(`${h}.${p}`).digest('base64url')}`;
}
const auth = () => ({ Authorization: `Bearer ${idToken()}` });

let server, base;
test.before(() => new Promise(r => {
  sess.remember('test-store.myshopify.com', { access_token: 'shpat_test', expires_in: 3600 });   // no network for the login
  server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); });
}));
test.after(() => server.close());

// A fake Shopify: remembers the brand setup metafield
let stored = null;
const realPost = axios.post;
test.beforeEach(() => {
  axios.post = async (url, body) => {
    const q = body.query || '';
    if (/metafieldsSet/.test(q)) { stored = body.variables.m[0].value; return { data: { data: { metafieldsSet: { userErrors: [] } } } }; }
    return { data: { data: { shop: { id: 'gid://shopify/Shop/1', metafield: stored ? { value: stored } : null } } } };
  };
});
test.afterEach(() => { axios.post = realPost; });

async function uploadFiles(names) {
  const fd = new FormData();
  for (const n of names) fd.append('files', new Blob([fs.readFileSync(path.join(BM, n))]), n);
  const r = await fetch(`${base}/api/import/upload`, { method: 'POST', headers: auth(), body: fd });
  return { status: r.status, body: await r.json() };
}
const post = async (url, body) => { const r = await fetch(base + url, { method: 'POST', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() }; };

real('upload recognises the files, whatever they are called, and says what is missing', async () => {
  const { status, body } = await uploadFiles(['shopify_export-bed-monkey-384-1797926867.csv', 'Divan Beds 1 Options.csv', 'Divan Beds 1 Product.csv', 'Divan Beds 1 Variant.csv']);
  assert.strictEqual(status, 200);
  assert.deepStrictEqual(body.files.map(f => f.kind), ['shopify-export', 'options', 'not-needed', 'not-needed']);
  assert.strictEqual(body.brand.id, '384');
  assert.strictEqual(body.brand.vendor, 'Bed Monkey');
  assert.strictEqual(body.products, 147);
  assert.strictEqual(body.optionProducts, 25);
  assert.deepStrictEqual(body.missing, ['The ranges export is needed for collections']);
});

real('analyse gives the preview, asks the one size question, and the answer completes it', async () => {
  const up = (await uploadFiles(['shopify_export-bed-monkey-384-1797926867.csv', 'Divan Beds 1 Options.csv'])).body;
  let r = await post('/api/import/analyse', { sessionId: up.sessionId });
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.body.questions.length, 1);
  assert.strictEqual(r.body.questions[0].choice, 'Wing Floor Standing');
  assert.strictEqual(r.body.stats.needAnswers, 5);

  const q = r.body.questions[0];
  r = await post('/api/import/analyse', { sessionId: up.sessionId, profile: { answers: { [q.key]: q.sizes } } });
  assert.strictEqual(r.body.stats.variants, 2563);
  assert.strictEqual(r.body.questions.length, 0);
  assert.strictEqual(r.body.rows.length, 147);
  const mat = r.body.rows.find(x => x.type === 'Mattress');
  assert.ok(mat && mat.variants >= 3 && mat.fabrics === 0);
  assert.ok(r.body.setup.choices.some(c => c.cfs === 'Side Ottoman Base' && c.store === 'Side lift ottoman'));
  assert.ok(r.body.rows.some(x => x.warnings.some(w => /Floating base: 6ft Queen Size/.test(w))), 'odd price warning');

  // one product in full, and the plan as CSV
  const sample = r.body.rows.find(x => x.handle.startsWith('amelia-naple-natural-velvet-fabric-divan'));
  const d = await (await fetch(`${base}/api/import/product?sessionId=${up.sessionId}&handle=${sample.handle}`, { headers: auth() })).json();
  assert.strictEqual(d.variants.length, 46);
  assert.strictEqual(d.fields.metafields['details.fabric_range'], 'bed-monkey');
  const csv = await (await fetch(`${base}/api/import/plan.csv?sessionId=${up.sessionId}`, { headers: auth() })).text();
  assert.strictEqual(csv.trim().split('\n').length > 2563, true);
});

real('the approved setup is saved per brand and comes back on the next upload', async () => {
  const first = (await uploadFiles(['shopify_export-bed-monkey-384-1797926867.csv', 'Divan Beds 1 Options.csv'])).body;
  const profile = { answers: {}, names: { 'Floating Base': 'Floating bed base' }, optionNames: { 'Select Base': 'Base type' } };
  const saved = await fetch(`${base}/api/import/setup`, { method: 'PUT', headers: { ...auth(), 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: first.sessionId, profile }) });
  assert.strictEqual(saved.status, 200);
  assert.deepStrictEqual(Object.keys(JSON.parse(stored)), ['bed-monkey']);

  const next = (await uploadFiles(['shopify_export-bed-monkey-384-1797926867.csv', 'Divan Beds 1 Options.csv'])).body;
  const r = await post('/api/import/analyse', { sessionId: next.sessionId });
  assert.strictEqual(r.body.savedSetup, true);
  assert.ok(r.body.setup.choices.some(c => c.cfs === 'Floating Base' && c.store === 'Floating bed base'));
  assert.ok(r.body.setup.optionNames.some(o => o.name === 'Base type'));
});

test('the import API needs a login and a known import', async () => {
  assert.strictEqual((await fetch(`${base}/api/import/plan.csv?sessionId=x`)).status, 401);
  assert.strictEqual((await post('/api/import/analyse', { sessionId: 'nope' })).status, 404);
  const fd = new FormData();
  const r = await fetch(`${base}/api/import/upload`, { method: 'POST', headers: auth(), body: fd });
  assert.strictEqual(r.status, 400);
});

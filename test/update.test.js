/** v3: dry run, create as drafts, activate, publish collections, undo, against an in-memory Shopify. */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const axios = require('axios');

process.env.SHOPIFY_STORE = 'test-store.myshopify.com';
const undoLog = require('../utils/undoLog');
const { readCsv } = require('../lib/cfs/csv');
const { readExport } = require('../lib/cfs/exportReader');
const { readOptionsFile } = require('../lib/cfs/optionsFile');
const { analyse } = require('../lib/cfs/engine');
const { buildFields, slug } = require('../lib/cfs/fields');
const { brandRanges, rangeCheck } = require('../lib/cfs/ranges');
const { readStoreState } = require('../lib/create/store');
const { buildPlan } = require('../lib/create/plan');
const { executePlan } = require('../lib/create/execute');
const lifecycle = require('../lib/create/lifecycle');
const { readBrandProducts } = require('../lib/update/read');
const { diffBrand } = require('../lib/update/diff');
const { applyUpdate } = require('../lib/update/apply');
const undo = require('../lib/create/undo');
const { fetchSwatches } = require('../lib/create/swatches');
const { suggestFamilies, sampleSku } = require('../lib/create/names');
const fake = require('./helpers/fakeShopify');

const DATA = process.env.BEDSMITH_DATA || 'C:/Users/Admin/Documents/Bed&MattressStore';
const BM = path.join(DATA, 'Bed Monkey');
const RANGES = process.env.BEDSMITH_RANGES || 'C:/Users/Admin/Documents/Shopify Custom Apps/variant-sync-tool/Gallery Feed/ranges_export_2026-12-22_072843.csv';
const have = fs.existsSync(path.join(BM, 'shopify_export-bed-monkey-384-1797926867.csv')) && fs.existsSync(RANGES);
const real = have ? test : test.skip;

const client = { url: 'https://test-store.myshopify.com/x', headers: {} };
const getClient = async () => client;
const runIds = [];
test.after(() => { for (const id of runIds) try { fs.unlinkSync(undoLog.file(id)); } catch (_) { /* gone */ } });

function brandData() {
  const c = readCsv(fs.readFileSync(path.join(BM, 'shopify_export-bed-monkey-384-1797926867.csv')));
  const optionsMap = readOptionsFile(readCsv(fs.readFileSync(path.join(BM, 'Divan Beds 1 Options.csv'))));
  const exportData = readExport(c, optionsMap);
  const first = analyse({ exportData, optionsMap });
  const answers = { [first.questions[0].key]: first.questions[0].sizes };
  const result = analyse({ exportData, optionsMap, profile: { answers } });
  const fields = new Map(result.products.map(p => [p.handle, buildFields(p.src, p, c.headers)]));
  const rx = readCsv(fs.readFileSync(RANGES));
  const prods = result.products.map(p => ({ handle: p.handle, range: fields.get(p.handle).range, tags: fields.get(p.handle).tags }));
  const ranges = rangeCheck(brandRanges(rx, { brandId: 384, vendor: 'Bed Monkey' }), prods);
  const names = [...new Set(result.products.flatMap(p => p.fabrics))];
  const swatches = new Map(names.map(n => [n, `https://img.example/${slug(n)}.jpg`]));
  return { brand: { vendor: 'Bed Monkey', key: 'bed-monkey', id: '384' }, result, fields, ranges, swatches, names };
}

function withFake(seed, fn) {
  const f = fake.create(seed);
  const realPost = axios.post, realHead = axios.head;
  axios.post = async (url, body) => ({ data: { data: f.handle(body.query, body.variables) } });
  axios.head = async () => ({ status: 200 });
  return Promise.resolve(fn(f)).finally(() => { axios.post = realPost; axios.head = realHead; });
}

const stateFor = (d) => readStoreState(client, { vendor: d.brand.vendor, collectionHandles: d.ranges.ranges.map(r => r.handle), rangeHandle: 'bed-monkey' });
const SEED = () => ({ sampleSkus: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`SAMPLE-OLD-${i}`, `gid://shopify/ProductVariant/${i + 1}`])) });


async function compare(d, result = d.result) {
  const state = await stateFor(d);
  const r = { ...d, result };
  const plan = buildPlan({ ...r, state, swatches: d.swatches });
  const existing = await readBrandProducts(client, 'Bed Monkey');
  const diff = diffBrand({ brand: d.brand, brandHandle: 'bed-monkey', result, fields: d.fields, existing, plan, rangeTitles: d.ranges.ranges.map(x => x.title) });
  return { state, plan, existing, diff };
}
async function seedStore(f, d) {
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches });
  const run = undoLog.startRun('import-brand', 'seed', 'bed-monkey'); runIds.push(run.id);
  await executePlan(plan, { getClient, run, state: await stateFor(d) });
  for (const p of f.st.products.values()) p.status = 'ACTIVE';   // as if the team had activated them
}
const find = (f, h) => [...f.st.products.values()].find(p => p.handle.startsWith(h));

real('update: a brand that matches the store gives no changes at all', () => withFake(SEED(), async f => {
  const d = brandData();
  await seedStore(f, d);
  const { diff } = await compare(d);
  assert.deepStrictEqual(diff.changes, []);
  assert.strictEqual(diff.unchanged, 147);
}));

real('update: finds price, title, tag, details, new variant, new, dropped; applies the ticked ones; Undo puts it all back', () => withFake(SEED(), async f => {
  const d = brandData();
  await seedStore(f, d);
  const divan = find(f, 'amelia-naple-natural-velvet-fabric-divan');
  const headboard = [...f.st.products.values()].find(p => p.productType === 'Headboard');
  const mattress = [...f.st.products.values()].find(p => p.productType === 'Mattress');
  const fabricBed = [...f.st.products.values()].find(p => p.title.startsWith('Penrynn'));
  const before = { price: divan.variants[5].price, title: headboard.title, tags: [...fabricBed.tags], lead: mattress.metafields.get('details.delivery_lead_time')?.value };
  divan.variants[5].price = '1.00';                                                    // CFS says otherwise
  headboard.title = 'Old headboard title';
  fabricBed.tags = fabricBed.tags.filter(t => t !== 'type-bed').concat('my-own-tag');  // one managed tag gone, one tag of the team's
  mattress.metafields.set('details.delivery_lead_time', { namespace: 'details', key: 'delivery_lead_time', type: 'single_line_text_field', value: '9–10 weeks' });
  const gone = divan.variants.pop();                                                   // a variant missing in the store
  const stray = { id: 'gid://shopify/Product/777', handle: 'old-bed-monkey-thing', title: 'Old thing', vendor: 'Bed Monkey', status: 'ACTIVE', productType: 'Bed', tags: [], descriptionHtml: '', seo: { title: '', description: '' }, optionNames: ['Size'], metafields: new Map(), variants: [{ id: 'gid://shopify/ProductVariant/778', sku: 'UD-999-1', price: '10.00', options: { Size: 'x' } }] };
  f.st.products.set(stray.id, stray);                                                  // in the store, not in CFS any more
  const newOne = [...f.st.products.values()].find(p => p.productType === 'Headboard' && p !== headboard);
  f.st.products.delete(newOne.id);                                                     // in CFS, not in the store yet

  const { plan, state, existing, diff } = await compare(d);
  const kinds = k => diff.changes.filter(c => c.kind === k);
  assert.strictEqual(kinds('price').length, 1);
  assert.deepStrictEqual([kinds('price')[0].before, kinds('price')[0].handle === divan.handle], ['£1.00', true]);
  assert.strictEqual(kinds('field').find(c => c.field === 'title').after, d.fields.get(headboard.handle).title);
  const tagChange = kinds('tags')[0];
  assert.deepStrictEqual(tagChange.addTags, ['type-bed']);
  assert.deepStrictEqual(tagChange.rmTags, [], 'the team\'s own tag is never removed');
  assert.strictEqual(kinds('metafield').filter(c => c.key === 'delivery_lead_time').length, 1);
  assert.strictEqual(kinds('new-variant').length, 1);
  assert.strictEqual(kinds('new-variant')[0].variant.sku, gone.sku);
  assert.deepStrictEqual(kinds('new-product').map(c => c.handle), [newOne.handle]);
  assert.deepStrictEqual(kinds('dropped').map(c => c.handle), ['old-bed-monkey-thing']);
  assert.strictEqual(kinds('dropped')[0].default, false, 'dropping is never ticked by default');

  // apply everything that is ticked by default, plus the dropped product
  const selected = new Set(diff.changes.filter(c => c.default || c.kind === 'dropped').map(c => c.id));
  const run = undoLog.startRun('update-brand', 'test', 'bed-monkey'); runIds.push(run.id);
  const out = await applyUpdate({ plan, diff, selected, getClient, run, state, ctx: { existingTags: new Map(existing.map(e => [e.id, e.tags])) } });
  assert.deepStrictEqual(out.failed, []);
  assert.strictEqual(divan.variants.find(v => v.sku === d.result.products.find(p => p.handle === divan.handle).variants[5].sku).price, d.result.products.find(p => p.handle === divan.handle).variants[5].price);
  assert.strictEqual(headboard.title, d.fields.get(headboard.handle).title);
  assert.ok(fabricBed.tags.includes('type-bed') && fabricBed.tags.includes('my-own-tag'));
  assert.notStrictEqual(mattress.metafields.get('details.delivery_lead_time').value, '9–10 weeks');
  assert.ok(divan.variants.some(v => v.sku === gone.sku), 'missing variant added back');
  assert.strictEqual(stray.status, 'DRAFT', 'dropped product is a draft, not deleted');
  assert.ok(find(f, newOne.handle) && find(f, newOne.handle).status === 'DRAFT', 'new product created as a draft');

  // nothing left to change except what was not applied
  const again = await compare(d);
  assert.deepStrictEqual(again.diff.changes.filter(c => c.kind !== 'new-product'), []);

  // Undo: every change goes back
  const res = await undo.undoRun(run, { getClient });
  assert.deepStrictEqual(res.failed, []);
  assert.strictEqual(divan.variants[5].price, '1.00');
  assert.strictEqual(headboard.title, 'Old headboard title');
  assert.ok(!fabricBed.tags.includes('type-bed') && fabricBed.tags.includes('my-own-tag'));
  assert.strictEqual(mattress.metafields.get('details.delivery_lead_time').value, '9–10 weeks');
  assert.ok(!divan.variants.some(v => v.sku === gone.sku));
  assert.strictEqual(stray.status, 'ACTIVE');
  assert.ok(![...f.st.products.values()].some(p => p.handle === newOne.handle));
}));

real('update: unticked changes are not applied; changed option names are reported, not applied', () => withFake(SEED(), async f => {
  const d = brandData();
  await seedStore(f, d);
  const divan = find(f, 'amelia-naple-natural-velvet-fabric-divan');
  divan.variants[0].price = '2.00';
  divan.optionNames = ['Size', 'Frame', 'Headboard'];
  const { plan, state, existing, diff } = await compare(d);
  const report = diff.changes.find(c => c.kind === 'report' && /Options differ/.test(c.label));
  assert.ok(report && report.disabled);
  const price = diff.changes.find(c => c.kind === 'price');
  const writes = f.st.writes.length;
  const run = undoLog.startRun('update-brand', 'test', 'bed-monkey'); runIds.push(run.id);
  await applyUpdate({ plan, diff, selected: new Set([report.id]), getClient, run, state, ctx: { existingTags: new Map() } });
  assert.strictEqual(f.st.writes.length, writes, 'a report line is never applied');
  assert.strictEqual(divan.variants[0].price, '2.00');
  await applyUpdate({ plan, diff, selected: new Set([price.id]), getClient, run, state, ctx: { existingTags: new Map() } });
  assert.notStrictEqual(divan.variants[0].price, '2.00');
}));

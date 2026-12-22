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

real('dry run: the plan for a new brand, and it writes nothing', () => withFake(SEED(), async f => {
  const d = brandData();
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches });
  assert.strictEqual(plan.blocked, false);
  assert.deepStrictEqual(plan.counts, { productsCreate: 147, productsExist: 0, productsSkipped: 0, variants: 2563, photos: plan.counts.photos,
    fabricsCreate: 54, fabricsExist: 0, samplesCreate: 54, rangeCreate: 1, collectionsCreate: 6, collectionsAdopt: 0, collectionsExist: 0 });
  assert.ok(plan.products.every(p => p.input.status === 'DRAFT'), 'every product is a draft');
  assert.strictEqual(plan.collections.length, 6);
  assert.strictEqual(f.st.writes.length, 0, 'a dry run never writes');
  // the sample product would go from 50 to 104 variants, as the plan says
  assert.ok(!plan.problems.some(x => x.level === 'stop'));
  const divan = plan.products.find(p => p.handle.startsWith('amelia-naple-natural-velvet-fabric-divan'));
  assert.strictEqual(divan.input.variants.length, 46);
  assert.deepStrictEqual(divan.input.productOptions.map(o => o.name), ['Size', 'Base', 'Headboard']);
  assert.ok(divan.input.variants.every(v => v.inventoryItem.tracked === false && v.inventoryPolicy === 'CONTINUE' && /^UD-\d+-\d+/.test(v.sku)));
  assert.ok(divan.input.metafields.some(m => m.namespace === 'details' && m.key === 'fabric_range' && m.value === 'bed-monkey'));
  const mattress = plan.products.find(p => p.type === 'Mattress');
  assert.ok(!mattress.input.metafields.some(m => m.key === 'fabric_range'), 'no fabric range on mattresses');
  assert.ok(mattress.input.metafields.some(m => m.namespace === 'mattress' && m.key === 'firmness'));
}));

real('a bad photo link is left out and counted', () => withFake(SEED(), async () => {
  const d = brandData();
  const p = d.result.products[0], url = d.fields.get(p.handle).images[0];
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches, photoStatus: new Map([[url, false]]) });
  const item = plan.products.find(x => x.handle === p.handle);
  assert.strictEqual(item.badPhotos, 1);
  assert.ok(!item.input.files.some(f => f.originalSource === url));
  assert.ok(plan.problems.some(x => /do(es)? not load/.test(x.text)));
}));

real('"one of each type" test run: one bed, one headboard, one mattress, no collections', () => withFake(SEED(), async () => {
  const d = brandData();
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches, scope: 'one-each' });
  assert.deepStrictEqual(plan.products.filter(p => p.action === 'create').map(p => p.type).sort(), ['Bed', 'Headboard', 'Mattress']);
  assert.strictEqual(plan.collections.length, 0);
  assert.strictEqual(plan.counts.fabricsCreate, 54, 'fabrics are made once, with the first run');
}));

real('a fabric name already on the sample product stops the run', () => withFake({ sampleSkus: { [sampleSku('Heritage Cedar')]: 'gid://shopify/ProductVariant/9' } }, async () => {
  const d = brandData();
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches });
  assert.strictEqual(plan.blocked, true);
  assert.ok(plan.problems.some(x => x.level === 'stop' && /Heritage Cedar/.test(x.text)));
}));

real('live run: fabrics, samples, range, draft products, unpublished collections; then activate, publish, undo', () => withFake(SEED(), async f => {
  const d = brandData();
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches });
  const run = undoLog.startRun('import-brand', 'test', 'bed-monkey'); runIds.push(run.id);
  const out = await executePlan(plan, { getClient, run, state: await stateFor(d) });
  assert.deepStrictEqual(out.failed, []);
  assert.deepStrictEqual(out.created, { samples: 54, fabrics: 54, range: 1, products: 147, collections: 6, adopted: 0 });
  assert.strictEqual(f.st.products.size, 147);
  assert.ok([...f.st.products.values()].every(p => p.status === 'DRAFT'));
  assert.strictEqual(f.st.sample.variants.size, 104, '50 + 54');
  assert.strictEqual(f.st.ranges.get('bed-monkey').fabrics.length, 54);
  const col = f.st.collections.get('bed-monkey-divan-bed');
  assert.deepStrictEqual(col.input.sources[0].source.inclusion.conditions[0].productTag.values, ['Bed Monkey Divan Bed']);
  assert.strictEqual(col.rangeId, '14311');
  assert.strictEqual(f.st.published.size, 0, 'nothing is published by the create run');

  // running again changes nothing: no duplicates
  const writes = f.st.writes.length;
  const again = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches });
  assert.strictEqual(again.counts.productsCreate, 0);
  assert.strictEqual(again.counts.productsExist, 147);
  assert.strictEqual(again.counts.fabricsCreate, 0);
  assert.strictEqual(again.counts.collectionsCreate + again.counts.collectionsAdopt, 0);
  await executePlan(again, { getClient, run: undoLog.startRun('x', 'x'), state: await stateFor(d) });
  assert.strictEqual(f.st.writes.length, writes, 'the second run wrote nothing');

  // activate: drafts of this brand become active and are put on the Online Store
  const state = await stateFor(d);
  const drafts = await lifecycle.listDrafts(client, 'Bed Monkey');
  assert.strictEqual(drafts.length, 147);
  const run2 = undoLog.startRun('activate-drafts', 'test', 'bed-monkey'); runIds.push(run2.id);
  const act = await lifecycle.activateDrafts({ getClient, vendor: 'Bed Monkey', publicationId: state.onlineStorePublicationId, products: drafts, run: run2 });
  assert.deepStrictEqual([act.activated, act.published, act.failed.length], [147, 147, 0]);
  assert.ok([...f.st.products.values()].every(p => p.status === 'ACTIVE'));
  assert.strictEqual(state.onlineStorePublicationId, 'gid://shopify/Publication/1', 'Online Store, not Point of Sale');
  assert.strictEqual((await lifecycle.listDrafts(client, 'Bed Monkey')).length, 0);

  // publish the unpublished collections
  const unpub = await lifecycle.listUnpublishedCollections(client, d.ranges.ranges.map(r => r.handle), state.onlineStorePublicationId);
  assert.strictEqual(unpub.length, 6);
  const run3 = undoLog.startRun('publish-collections', 'test', 'bed-monkey'); runIds.push(run3.id);
  const pub = await lifecycle.publishCollections({ getClient, collections: unpub, publicationId: state.onlineStorePublicationId, run: run3 });
  assert.deepStrictEqual([pub.published, pub.failed.length], [6, 0]);
  assert.strictEqual((await lifecycle.listUnpublishedCollections(client, d.ranges.ranges.map(r => r.handle), state.onlineStorePublicationId)).length, 0);

  // undo the publishing and the activation: back to draft, unpublished
  assert.strictEqual((await undo.undoRun(run3, { getClient })).undone, 6);
  assert.strictEqual((await lifecycle.listUnpublishedCollections(client, d.ranges.ranges.map(r => r.handle), state.onlineStorePublicationId)).length, 6);
  assert.strictEqual((await undo.undoRun(run2, { getClient })).failed.length, 0);
  assert.ok([...f.st.products.values()].every(p => p.status === 'DRAFT'));

  // undo the create run: everything it made goes, what was there before stays
  const before = undo.preview(run);
  assert.ok(before.pending > 0 && before.kinds.some(k => /delete product: 147/.test(k)));
  const res = await undo.undoRun(run, { getClient });
  assert.deepStrictEqual(res.failed, []);
  assert.strictEqual(f.st.products.size, 0);
  assert.strictEqual(f.st.fabrics.size, 0);
  assert.strictEqual(f.st.ranges.size, 0);
  assert.strictEqual(f.st.collections.size, 0);
  assert.strictEqual(f.st.sample.variants.size, 50, 'the 50 sample variants that were there before are untouched');
  assert.ok([...f.st.sample.variants.keys()].every(k => k.startsWith('SAMPLE-OLD-')));
  assert.strictEqual(undo.preview(undoLog.load(run.id)).pending, 0, 'nothing left to undo');
}));

real('one product failing does not stop the others, and is reported', () => withFake(SEED(), async f => {
  const d = brandData();
  const victim = d.result.products[3].handle;
  f.st.failProductHandle = victim;
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches, scope: 'all' });
  const run = undoLog.startRun('import-brand', 'test', 'bed-monkey'); runIds.push(run.id);
  const out = await executePlan(plan, { getClient, run, state: await stateFor(d) });
  assert.strictEqual(out.created.products, 146);
  assert.strictEqual(out.failed.length, 1);
  assert.match(out.failed[0].message, /Boom/);
  assert.ok(out.failed[0].what.includes(victim));
}));

real('stop button: the run stops between products and the log still allows undo', () => withFake(SEED(), async f => {
  const d = brandData();
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches });
  const run = undoLog.startRun('import-brand', 'test', 'bed-monkey'); runIds.push(run.id);
  let n = 0;
  const out = await executePlan(plan, { getClient, run, state: await stateFor(d), shouldStop: () => f.st.products.size >= 5 });
  assert.strictEqual(out.stopped, true);
  assert.strictEqual(f.st.products.size, 5);
  const res = await undo.undoRun(run, { getClient });
  assert.deepStrictEqual(res.failed, []);
  assert.strictEqual(f.st.products.size, 0);
  assert.strictEqual(f.st.sample.variants.size, 50);
}));

test('swatches are read from a CFS product page (search, first size, fabric list)', async () => {
  const pages = {
    'search?q=Penrynn': '<a href="/p/bed-monkey-penrynn-lace-bed">x</a><a href="/p/other-thing">y</a>',
    'p/bed-monkey-penrynn-lace-bed': '<select name="iVarIdDrop1" id="iVarIdDrop1"><option value="0">Select Size</option><option value="111">3ft</option><option value="222">4ft</option></select>',
    'getNextLevelData.php?iProAttrId=111': '<div><img src="/images/384/swatch-a.jpg" alt="French Beige"><img src="https://x.test/b.jpg" alt="Heritage &amp; Cedar"><img src="/logo.png"></div>',
  };
  const http = async url => { const k = Object.keys(pages).find(p => url.includes(p)); if (!k) throw new Error(`404 ${url}`); return pages[k]; };
  const r = await fetchSwatches({ title: 'Penrynn', brandHandle: 'bed-monkey', fabricNames: ['French Beige', 'Heritage & Cedar', 'Missing One'], http });
  assert.strictEqual(r.swatches.get('French Beige'), 'https://www.choicefurnituresuperstore.co.uk/images/384/swatch-a.jpg');
  assert.strictEqual(r.swatches.get('Heritage & Cedar'), 'https://x.test/b.jpg');
  assert.deepStrictEqual(r.missing, ['Missing One']);
  await assert.rejects(fetchSwatches({ title: 'Nothing', brandHandle: 'bed-monkey', fabricNames: [], http: async () => '<html></html>' }), /No product page/);
});

test('fabric family is the word several fabrics share; sample SKU is upper case', () => {
  const fam = suggestFamilies(['Dove Carina Linen', 'Stone Carina Linen', 'French Beige', 'French Ivory']);
  assert.strictEqual(fam.get('Dove Carina Linen'), 'Carina');
  assert.strictEqual(fam.get('French Ivory'), 'French');
  assert.strictEqual(sampleSku('Allora Grey'), 'SAMPLE-ALLORA-GREY');
});

const { suggestColour, groupFor } = require('../lib/create/colour');
const sharp = require('sharp');
const brandSetup = require('../lib/cfs/brandSetup');

test('colour is read from the middle of a swatch photo, and grouped like the store (Greys, Neutrals, Blues…)', async () => {
  const img = (hex) => sharp({ create: { width: 40, height: 40, channels: 3, background: hex } }).jpeg({ quality: 100 }).toBuffer();
  const blue = await suggestColour(await img('#19549D'));
  assert.strictEqual(blue.group, 'Blues');
  assert.ok(Math.abs(parseInt(blue.hex.slice(1, 3), 16) - 0x19) < 6);
  assert.strictEqual(groupFor('#8F92A4'), 'Greys');
  assert.strictEqual(groupFor('#C9C8CD'), 'Neutrals');
  assert.strictEqual(groupFor('#867D74'), 'Browns');
  assert.strictEqual(groupFor('#797A65'), 'Greens');
  assert.strictEqual(groupFor('#AC9A90'), 'Reds & pinks');
});

test('confirmed fabric values are cleaned and saved with the brand setup', () => {
  const c = brandSetup.cleanProfile({ fabrics: { 'Moss Velvet': { family: ' Velvet ', colour: '#aabbcc', colourGroup: 'Greens', swatchUrl: 'javascript:x' }, Bad: { colour: 'red' } } });
  assert.deepStrictEqual(c.fabrics, { 'Moss Velvet': { family: 'Velvet', colour: '#AABBCC', colourGroup: 'Greens' } });
});

real('confirmed fabric values reach the plan and the Fabric entry', () => withFake(SEED(), async f => {
  const d = brandData();
  const name = d.names[0];
  const plan = buildPlan({ ...d, state: await stateFor(d), swatches: d.swatches, fabricOverrides: { [name]: { family: 'Mine', colour: '#112233', colourGroup: 'Blues' } } });
  const fab = plan.fabrics.find(x => x.name === name);
  assert.deepStrictEqual([fab.family, fab.colour, fab.colourGroup], ['Mine', '#112233', 'Blues']);
  assert.ok(plan.problems.some(x => /no colour yet/.test(x.text)), 'unconfirmed fabrics are flagged');
  const run = undoLog.startRun('import-brand', 'test', 'bed-monkey'); runIds.push(run.id);
  await executePlan(plan, { getClient, run, state: await stateFor(d) });
  const made = f.st.fabrics.get(fab.handle).fields.map(x => `${x.key}=${x.value}`);
  assert.ok(made.includes('colour=#112233') && made.includes('colour_group=Blues') && made.includes('family=Mine'));
}));

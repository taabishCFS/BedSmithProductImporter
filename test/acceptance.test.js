/**
 * Acceptance tests from new-brand-import-plan.md section 10, run on the team's real CFS files.
 * They are skipped when the files are not on this machine (set BEDSMITH_DATA to the folder).
 */
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { readCsv } = require('../lib/cfs/csv');
const { readExport } = require('../lib/cfs/exportReader');
const { readOptionsFile, mergeOptions } = require('../lib/cfs/optionsFile');
const { analyse } = require('../lib/cfs/engine');
const { recogniseFile } = require('../lib/cfs/recognise');
const { brandRanges, rangeCheck } = require('../lib/cfs/ranges');
const { buildFields } = require('../lib/cfs/fields');

const DATA = process.env.BEDSMITH_DATA || 'C:/Users/Admin/Documents/Bed&MattressStore';
const f = (...p) => path.join(DATA, ...p);
const have = fs.existsSync(f('MA living', 'shopify_export-ma-living-382-1796808640.csv')) && fs.existsSync(f('Bed Monkey', 'shopify_export-bed-monkey-384-1797926867.csv'));
const real = have ? test : test.skip;
const load = (...p) => readCsv(fs.readFileSync(f(...p)));

// ── MA Living: the right answer is already live in the store ──
real('MA Living: asks only the four size questions, then matches the live store (72 products, 1,866 variants)', () => {
  const exportData = readExport(load('MA living', 'shopify_export-ma-living-382-1796808640.csv'));
  const optionsMap = readOptionsFile(load('MA living', 'BedFrames rauch type 2.csv'));
  const first = analyse({ exportData, optionsMap });
  assert.deepStrictEqual([...new Set(first.questions.map(q => q.choice))].sort(),
    ['Floor Standing Headboard', 'with 2 Drawer', 'with 4 Drawer', 'with Side Lift Ottoman']);

  const answers = {};
  for (const q of first.questions) {
    answers[q.key] = q.choice === 'with Side Lift Ottoman' ? ['4ft 6in Double', '5ft King Size']
      : q.choice === 'with 2 Drawer' ? ['3ft Single']
      : q.choice === 'with 4 Drawer' ? q.sizes.slice(1) : q.sizes;
  }
  const r = analyse({ exportData, optionsMap, profile: { answers } });
  assert.strictEqual(r.products.length, 72);
  assert.strictEqual(r.stats.variants, 1866);
  assert.strictEqual(r.questions.length, 0);

  const ref = load('MA Living - Shopify import (all 72).csv');
  const live = new Map();
  let h = null;
  for (const row of ref.rows) {
    if (row.Handle) h = row.Handle;
    if (!row['Variant SKU']) continue;
    if (!live.has(h)) live.set(h, new Map());
    live.get(h).set([row['Option1 Value'], row['Option2 Value'], row['Option3 Value']].join('|'), Number(row['Variant Price']).toFixed(2));
  }
  for (const p of r.products) {
    const mine = new Map(p.variants.map(v => [Object.values(v.options).concat(['', '']).slice(0, 3).join('|'), v.price]));
    assert.deepStrictEqual([...mine].sort(), [...live.get(p.handle)].sort(), p.handle);
  }
});

real('MA Living: SKUs use CFS numbers (product, size, add-on) and are unique', () => {
  const exportData = readExport(load('MA living', 'shopify_export-ma-living-382-1796808640.csv'));
  const r = analyse({ exportData, optionsMap: readOptionsFile(load('MA living', 'BedFrames rauch type 2.csv')), profile: { answers: {} } });
  const ok = r.products.filter(p => p.status === 'ready');
  for (const p of ok) {
    const skus = p.variants.map(v => v.sku);
    assert.strictEqual(new Set(skus).size, skus.length, p.handle);
    for (const s of skus) assert.match(s, /^UD-\d+-\d+(-\d+)*$/);
  }
});

real('MA Living: the preview lists add-ons made free by the same-price rule', () => {
  const exportData = readExport(load('MA living', 'shopify_export-ma-living-382-1796808640.csv'));
  const r = analyse({ exportData, optionsMap: readOptionsFile(load('MA living', 'BedFrames rauch type 2.csv')) });
  assert.ok(r.freeByRule.some(x => x.choice === 'with End Lift Ottoman'), 'End lift priced like the first size must be listed');
  assert.ok(r.freeByRule.every(x => x.products > 0));
});

real('MA Living: with the Shopify export alone it asks more size questions instead of guessing', () => {
  const exportData = readExport(load('MA living', 'shopify_export-ma-living-382-1796808640.csv'));
  const r = analyse({ exportData });
  assert.ok(r.questions.length >= 4);
  assert.ok(r.stats.needAnswers > 0 && r.stats.blocked === 0);
});

// ── Bed Monkey: the first new brand ──
real('Bed Monkey: 147 products, 2,563 variants, the plan\'s counts and price ranges', () => {
  const exportData = readExport(load('Bed Monkey', 'shopify_export-bed-monkey-384-1797926867.csv'));
  const optionsMap = readOptionsFile(load('Bed Monkey', 'Divan Beds 1 Options.csv'));
  const first = analyse({ exportData, optionsMap });
  // the only size question: Wing Floor Standing (one price, three sizes) on the 5 fabric beds
  assert.deepStrictEqual(first.questions.map(q => [q.choice, q.n, q.sizes.length, q.products.length]), [['Wing Floor Standing', 1, 3, 5]]);
  const answers = { [first.questions[0].key]: first.questions[0].sizes };
  const r = analyse({ exportData, optionsMap, profile: { answers } });
  assert.strictEqual(r.stats.products, 147);
  assert.strictEqual(r.stats.variants, 2563);

  const range = {};
  for (const p of r.products) (range[p.src.head['Mapped Range Name']] ||= []).push(p);
  const prices = ps => ps.flatMap(p => p.variants.map(v => Number(v.price)));
  const expect = {
    'Bed Monkey Divan Bed': [47, 46, 245.99, 1477.99],
    'Bed Monkey Fabric Bed': [5, 6, 769.99, 1266.99],
    'Bed Monkey Floor Standing Headboards': [35, 4, 179.99, 349.99],
    'Bed Monkey Floor Standing Wingback Headboards': [24, 4, 309.99, 529.99],
    'Bed Monkey 3 PC Floor Standing Headboards': [6, 3, 509.99, 859.99],
  };
  for (const [name, [n, each, lo, hi]] of Object.entries(expect)) {
    const ps = range[name];
    assert.strictEqual(ps.length, n, name);
    assert.ok(ps.every(p => p.variants.length === each), `${name}: ${each} variants each`);
    assert.strictEqual(Math.min(...prices(ps)), lo, name);
    assert.strictEqual(Math.max(...prices(ps)), hi, name);
  }
  const mattress = range['Bed Monkey Mattress'];
  assert.strictEqual(mattress.length, 30);
  assert.ok(mattress.every(p => p.options.length === 1 && p.fabrics.length === 0), 'mattresses are Size only, no fabrics');
  assert.deepStrictEqual([...new Set(mattress.map(p => p.variants.length))].sort(), [3, 4]);

  // fabrics: 54 free fabrics on all 117 beds and headboards, never a variant, never a price
  const beds = r.products.filter(p => p.fabrics.length);
  assert.strictEqual(beds.length, 117);
  assert.ok(beds.every(p => p.fabrics.length === 54 && p.options.every(o => !/fabric/i.test(o.name))));

  // no 3ft divan offers the 4-drawer base
  for (const p of range['Bed Monkey Divan Bed']) {
    assert.ok(!p.variants.some(v => v.options.Size === '3ft Single' && v.options.Base === '4-drawer base'), p.handle);
    assert.deepStrictEqual(p.options.map(o => o.name), ['Size', 'Base', 'Headboard']);
  }
  const amelia = range['Bed Monkey Divan Bed'].find(p => p.handle.startsWith('amelia-naple-natural-velvet-fabric-divan'));
  assert.strictEqual(amelia.variants.length, 46);
});

// ── Any brand ──
test('files are recognised by their columns, never their names', () => {
  assert.strictEqual(recogniseFile(['Handle', 'Option2 Value', 'Variant SKU', 'Variant Price', 'x']), 'shopify-export');
  assert.strictEqual(recogniseFile(['iRangeId', 'vTitle', 'vRangeURL']), 'ranges-export');
  assert.strictEqual(recogniseFile(['iProduct Id', 'Option', 'Price', 'iProAttrId', 'iProAttrParentId', 'headerTxt']), 'options');
  assert.strictEqual(recogniseFile(['iProduct Id', 'Option', 'Price', 'iProAttrParentId', 'headerTxt']), 'not-needed');   // CFS Variant file has no iProAttrId
  assert.strictEqual(recogniseFile(['iBrand Id', 'RangeID', 'Product Name']), 'not-needed');   // CFS Product file
  assert.strictEqual(recogniseFile(['iProduct Id', 'Option', 'Price', 'DisplayOrder']), 'not-needed');   // CFS Variant file
  assert.strictEqual(recogniseFile(['ProductId', 'Image']), 'not-needed');   // CFS Gallery file
  assert.strictEqual(recogniseFile(['Product Id', 'URL', 'Brand', 'Range', 'Brand Id', 'Range Id', 'Shopify SKU', 'Sale Price']), 'not-needed');   // CFS "Froogle Products" feed
  assert.strictEqual(recogniseFile(['a', 'b']), 'unknown');
});

test('a made-up brand with a new group ("Select Legs") works without a code change', () => {
  const sku = (pid, id) => `UD-${pid}-${id}`;
  const rows = [];
  const add = (handle, name, price, id) => rows.push({ Handle: handle, Title: rows.some(r => r.Handle === handle) ? '' : 'Test Sofa', Vendor: 'Made Up Co', 'Option2 Value': name, 'Variant SKU': sku(900, id), 'Variant Price': String(price), 'Mapped Range Name': 'Made Up Range', 'Internal Product ID (product.metafields.custom.iproductid)': '900' });
  add('test-sofa', '2 Seater', 500, 1); add('test-sofa', '3 Seater', 700, 2);
  add('test-sofa', 'Oak Legs', 40, 11); add('test-sofa', 'Oak Legs', 60, 12);       // priced, one row per size
  add('test-sofa', 'Black Legs', 500, 13); add('test-sofa', 'Black Legs', 700, 14); // same price as the size = free
  add('test-sofa', 'Moss Velvet', 500, 21); add('test-sofa', 'Moss Velvet', 700, 22);
  const headers = Object.keys(rows[0]);
  const optionsRows = { rows: [
    { 'iProduct Id': '900', Option: 'Oak Legs', Price: '40', iProAttrParentId: '1', headerTxt: 'Select Legs' },
    { 'iProduct Id': '900', Option: 'Oak Legs', Price: '60', iProAttrParentId: '2', headerTxt: 'Select Legs' },
    { 'iProduct Id': '900', Option: 'Black Legs', Price: '0', iProAttrParentId: '1,2', headerTxt: 'Select Legs' },
    { 'iProduct Id': '900', Option: 'Moss Velvet', Price: '0', iProAttrParentId: '1,2', headerTxt: 'Select Fabric' },
  ] };
  const optionsMap = readOptionsFile(optionsRows);
  // "2 Seater" is no known size word: the options file says which rows are sizes. Without it, use bed-style sizes.
  for (const om of [optionsMap]) {
    const exportData = readExport({ headers, rows }, om);
    const r = analyse({ exportData, optionsMap: om });
    assert.strictEqual(r.questions.length, 0);
    const p = r.products[0];
    assert.deepStrictEqual(p.options.map(o => o.name), ['Size', 'Legs']);
    assert.deepStrictEqual(p.fabrics, ['Moss Velvet']);
    assert.strictEqual(p.variants.length, 4);
    const price = (s, l) => p.variants.find(v => v.options.Size === s && v.options.Legs === l).price;
    assert.strictEqual(price('2 Seater', 'Oak Legs'), '540.00');
    assert.strictEqual(price('3 Seater', 'Oak Legs'), '760.00');
    assert.strictEqual(price('3 Seater', 'Black Legs'), '700.00');   // free
  }
});

test('a priced fabric is never made a variant silently', () => {
  const rows = [
    { Handle: 'x', Title: 'X', Vendor: 'V', 'Option2 Value': '3ft Single', 'Variant SKU': 'UD-1-1', 'Variant Price': '100', 'Internal Product ID (product.metafields.custom.iproductid)': '1' },
    { Handle: 'x', Title: '', Vendor: 'V', 'Option2 Value': 'Silk', 'Variant SKU': 'UD-1-2', 'Variant Price': '150', 'Internal Product ID (product.metafields.custom.iproductid)': '1' },
  ];
  const optionsMap = readOptionsFile({ rows: [{ 'iProduct Id': '1', Option: 'Silk', Price: '50', iProAttrParentId: '1', headerTxt: 'Select Fabric' }] });
  const r = analyse({ exportData: readExport({ headers: Object.keys(rows[0]), rows }), optionsMap });
  assert.strictEqual(r.products[0].status, 'blocked');
  assert.match(r.products[0].warnings.join(' '), /fabric has a price/i);
});

test('running the same files twice gives the same result', () => {
  const rows = [
    { Handle: 'y', Title: 'Y', Vendor: 'V', 'Option2 Value': '3ft Single', 'Variant SKU': 'UD-2-1', 'Variant Price': '100' },
    { Handle: 'y', Title: '', Vendor: 'V', 'Option2 Value': '4ft 6in Double', 'Variant SKU': 'UD-2-2', 'Variant Price': '120' },
  ];
  const ex = readExport({ headers: Object.keys(rows[0]), rows });
  const clean = r => JSON.stringify(r.products.map(p => ({ h: p.handle, v: p.variants })));
  assert.strictEqual(clean(analyse({ exportData: ex })), clean(analyse({ exportData: ex })));
});

// ── Collections: exactly the brand's active CFS ranges ──
const RANGES = process.env.BEDSMITH_RANGES || 'C:/Users/Admin/Documents/Shopify Custom Apps/variant-sync-tool/Gallery Feed/ranges_export_2026-12-22_072843.csv';
const haveRanges = have && fs.existsSync(RANGES);
(haveRanges ? test : test.skip)('collections: MA Living gives its 7 ranges and Bed Monkey its 6, with the plan\'s handles and counts', () => {
  const rx = readCsv(fs.readFileSync(RANGES));
  const check = (file, brandId, vendor) => {
    const c = readCsv(fs.readFileSync(file));
    const r = analyse({ exportData: readExport(c) });
    const prods = r.products.map(p => { const x = buildFields(p.src, p, c.headers); return { handle: p.handle, range: x.range, tags: x.tags }; });
    return rangeCheck(brandRanges(rx, { brandId, vendor }), prods);
  };
  const bm = check(f('Bed Monkey', 'shopify_export-bed-monkey-384-1797926867.csv'), 384, 'Bed Monkey');
  assert.deepStrictEqual(bm.problems, []);
  assert.deepStrictEqual(Object.fromEntries(bm.ranges.map(r => [r.handle, r.products])), {
    'bed-monkey-fabric-bed': 5, 'bed-monkey-divan-bed': 47, 'bed-monkey-floor-standing-headboards': 35,
    'bed-monkey-floor-standing-wingback-headboards': 24, 'bed-monkey-3pc-floor-standing-headboards': 6, 'bed-monkey-mattress': 30 });
  assert.strictEqual(bm.total, 147);
  const ma = check(f('MA living', 'shopify_export-ma-living-382-1796808640.csv'), 382, 'MA Living');
  assert.deepStrictEqual(ma.problems, []);
  assert.deepStrictEqual(ma.ranges.map(r => r.products).sort((a, b) => a - b), [3, 4, 12, 12, 12, 12, 17]);
  assert.strictEqual(ma.total, 72);
});

real('product types and tags: Bed Monkey 52 beds, 65 headboards, 30 mattresses; MA Living 54 beds, 18 headboards', () => {
  const types = file => {
    const c = readCsv(fs.readFileSync(file));
    const r = analyse({ exportData: readExport(c) });
    const t = {};
    for (const p of r.products) { const x = buildFields(p.src, p, c.headers).type; t[x] = (t[x] || 0) + 1; }
    return t;
  };
  assert.deepStrictEqual(types(f('Bed Monkey', 'shopify_export-bed-monkey-384-1797926867.csv')), { Bed: 52, Headboard: 65, Mattress: 30 });
  assert.deepStrictEqual(types(f('MA living', 'shopify_export-ma-living-382-1796808640.csv')), { Bed: 54, Headboard: 18 });
});

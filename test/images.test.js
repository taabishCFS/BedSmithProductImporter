const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { readCsv } = require('../lib/cfs/csv');
const { readImageFiles } = require('../lib/images/read');
const { diffImages, keyOf } = require('../lib/images/diff');

const csv = (headers, rows) => ({ headers, rows: rows.map(r => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? '']))) });
const U = n => `https://images.choicefurnituresuperstore.co.uk/images2/Beds/${n}.jpg`;
const S = n => `https://cdn.shopify.com/s/files/1/0/${n}.jpg?v=9`;
const prod = (pid, names) => ({ id: `gid://p/${pid}`, handle: `h${pid}`, title: `P${pid}`, variants: [{ sku: `UD-${pid}-1-2` }], media: names.map((n, i) => ({ id: `gid://m/${pid}/${i}`, url: S(n) })) });

test('files are recognised by their columns; names-only gallery files give no links', () => {
  const r = readImageFiles([
    { name: 'a.csv', parsed: csv(['Product Id', 'Brand', 'Shopify SKU', 'Thumb Image'], [['10', 'Acme', 'UD-10', U('main10')]]) },
    { name: 'b.csv', parsed: csv(['ProductId', 'Image'], [['10', 'Acme-Bed-01.jpg'], ['10', 'Acme-Bed-02.jpg']]) },
    { name: 'c.csv', parsed: csv(['iProductId', 'vSKU', 'Main Image', 'Gallery Count', 'Gallery Image1', 'Gallery Image2'], [['11', 'x', U('m11'), '2', U('g1'), U('g2')]]) },
    { name: 'd.csv', parsed: csv(['Product Id', 'Option', 'iProAttrId', 'headerTxt'], []) },
  ]);
  assert.deepStrictEqual(r.files.map(f => f.kind), ['products', 'gallery-names', 'feed', 'unknown']);
  assert.strictEqual(r.byPid.get('10').main, U('main10'));
  assert.strictEqual(r.byPid.get('10').gallery.length, 0);
  assert.strictEqual(r.byPid.get('10').names.length, 2);
  assert.deepStrictEqual(r.byPid.get('11').gallery, [U('g1'), U('g2')]);
});

test('the Shopify export gives the photo links; the Products file sets the main photo', () => {
  const H = ['Handle', 'Vendor', 'Variant SKU', 'Image Src', 'Image Position'];
  const exp = csv(H, [['h1', 'Acme', 'UD-10-1-2', U('a'), '1'], ['h1', '', 'UD-10-1-3', U('b'), '2'], ['h1', '', '', U('c'), '3']]);
  const r = readImageFiles([{ name: 'e.csv', parsed: exp }]).byPid.get('10');
  assert.deepStrictEqual([r.main, ...r.gallery], [U('a'), U('b'), U('c')]);
  const r2 = readImageFiles([{ name: 'e.csv', parsed: exp }, { name: 'p.csv', parsed: csv(['Product Id', 'Brand', 'Shopify SKU', 'Thumb Image'], [['10', 'Acme', 'UD-10', U('b')]]) }]).byPid.get('10');
  assert.strictEqual(r2.main, U('b'));
  assert.ok(!r2.gallery.includes(U('b')));
});

test('diff: adds missing photos, fixes the main photo and order, leaves complete products alone, only detaches old photos', () => {
  const byPid = new Map([
    ['1', { main: U('m'), gallery: [U('g1'), U('g2')], names: [], vendor: 'A' }],
    ['2', { main: U('m'), gallery: [U('g1')], names: [], vendor: 'A' }],
    ['3', { main: U('m'), gallery: [U('g1')], names: [], vendor: 'A' }],
    ['4', { main: U('m'), gallery: [], names: [], vendor: 'A' }],
    ['9', { main: U('z'), gallery: [], names: [], vendor: 'A' }],
  ]);
  const d = diffImages({ byPid, products: [prod('1', ['m']), prod('2', ['m', 'g1']), prod('3', ['g1', 'm']), prod('5', ['x'])] });
  assert.deepStrictEqual(d.changes.map(c => [c.pid, c.add.length, c.mainChange, c.reorder]), [['1', 2, false, true], ['3', 0, true, true]]);
  const old = diffImages({ byPid: new Map([['1', { main: U('m'), gallery: [], names: [] }]]), products: [prod('1', ['m', 'old1', 'old2'])] }).changes[0];
  assert.deepStrictEqual([old.add.length, old.detachIds.length], [0, 2]);   // old photos are listed to detach, nothing is deleted
  assert.deepStrictEqual(d.upToDate.map(x => x.title), ['P2']);
  assert.deepStrictEqual(d.noPhotosInFiles.map(x => x.pid), ['5']);
  assert.deepStrictEqual(d.notInStore.sort(), ['4', '9']);
  assert.strictEqual(keyOf(S('import-ab-2')), keyOf(U('import-ab-2')));
});

const BM = 'C:/Users/Admin/Documents/Bed&MattressStore/Bed Monkey/';
(fs.existsSync(path.join(BM, 'Beds Gallery.csv')) ? test : test.skip)('real Bed Monkey files', () => {
  const f = n => ({ name: n, parsed: readCsv(fs.readFileSync(BM + n)) });
  const r = readImageFiles([f('384_Froogle_Products_1797941240 1.csv'), f('Beds Gallery.csv'), f('shopify_export-bed-monkey-384-1797926867.csv')]);
  assert.ok(r.byPid.size >= 147);   // the gallery file may list a product that is not in the export
  const e = r.byPid.get('1285856');
  assert.strictEqual(e.main, 'https://images.choicefurnituresuperstore.co.uk/images2/Bedrooms/Beds/import-0ca41fc39dbaed91f2f603f56cc96aba-2.jpg');
  assert.strictEqual(e.gallery.length, 4);
  assert.strictEqual(e.names.length, 5);
});

test('dry run: nothing is sent, and the log lists every photo that would be added or taken off', async () => {
  const { applyImages } = require('../lib/images/apply');
  const byPid = new Map([['1', { main: U('m'), gallery: [U('g1')], names: [], vendor: 'A' }]]);
  const p = prod('1', ['m', 'old']); p.vendor = 'Bed Monkey';
  const diff = diffImages({ byPid, products: [p] });
  const out = await applyImages({ diff, selected: new Set(['img:1']), replace: true, dry: true, getClient: async () => { throw new Error('a dry run must not touch the store'); }, run: null });
  assert.deepStrictEqual([out.applied, out.added, out.detached, out.failed.length], [1, 1, 1, 0]);
  assert.deepStrictEqual(out.log.map(r => [r.mode, r.brand, r.action]), [['Dry run', 'Bed Monkey', 'Reuse photo'], ['Dry run', 'Bed Monkey', 'Add photo'], ['Dry run', 'Bed Monkey', 'Put photos in order'], ['Dry run', 'Bed Monkey', 'Take old photo off']]);
  assert.ok(out.log[3].photo.includes('old'));
});

test('per-photo plan: reuse, upload and detach, in the order the product will have', () => {
  const { photosOf } = require('../lib/images/diff');
  const byPid = new Map([['1', { main: U('m'), gallery: [U('g1')], names: [], vendor: 'A' }]]);
  const c = diffImages({ byPid, products: [prod('1', ['m', 'old'])] }).changes[0];
  assert.deepStrictEqual(photosOf(c).map(p => p.action), ['reuse', 'upload', 'detach']);
  assert.ok(photosOf(c)[0].url.includes('cdn.shopify.com'));   // a reused photo shows the store's copy
});

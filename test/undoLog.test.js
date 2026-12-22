const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
process.env.SHOPIFY_STORE = 'thebedsmith.myshopify.com';
const log = require('../utils/undoLog');

test('a run is saved after each step, so a half-finished run can still be undone', () => {
  const run = log.startRun('create', 'Bed Monkey test', 'Bed Monkey');
  assert.strictEqual(log.save(run), null, 'an empty run writes nothing');
  log.add(run, { type: 'fabric-created', id: 'gid://shopify/Metaobject/1' });
  log.save(run);
  log.add(run, { type: 'product-created', id: 'gid://shopify/Product/2' });
  log.save(run);
  const back = log.load(run.id);
  assert.strictEqual(back.entries.length, 2);
  assert.deepStrictEqual(log.summarise(back).counts, { 'fabric-created': 1, 'product-created': 1 });
  log.markUndone(back, [1]);
  assert.strictEqual(log.summarise(log.load(run.id)).undone, 1);
  fs.unlinkSync(log.file(run.id));
});

test('run files from another store or of another kind are refused', () => {
  assert.throws(() => log.importRun({ type: 'urban-deco-step3-undo', id: 'x', entries: [] }), /Not a Bed Smith run file/);
  const run = log.startRun('create', 'x'); run.store = 'urban-deco.myshopify.com'; run.entries.push({ type: 'status' });
  assert.throws(() => log.importRun(run), /another store/);
});

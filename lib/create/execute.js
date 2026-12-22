/**
 * Live run: follows the plan. Writes only what the plan lists, records every thing it makes in the run log
 * (saved after each step) so Undo works even after a run that stops halfway. Products are DRAFTS, collections unpublished.
 */
const axios = require('axios');
const { createGql } = require('../../utils/shopifyGql');
const undoLog = require('../../utils/undoLog');
const gql = createGql({ timeout: 90000, retryNetwork: true });

const M = {
  sampleVariants: `mutation($id: ID!, $v: [ProductVariantsBulkInput!]!) { productVariantsBulkCreate(productId: $id, variants: $v) {
    productVariants { id sku } userErrors { field message } } }`,
  file: `mutation($f: [FileCreateInput!]!) { fileCreate(files: $f) { files { id } userErrors { field message } } }`,
  metaobject: `mutation($m: MetaobjectCreateInput!) { metaobjectCreate(metaobject: $m) { metaobject { id handle } userErrors { field message } } }`,
  metaobjectUpdate: `mutation($id: ID!, $m: MetaobjectUpdateInput!) { metaobjectUpdate(id: $id, metaobject: $m) { metaobject { id } userErrors { field message } } }`,
  product: `mutation($i: ProductSetInput!) { productSet(input: $i, synchronous: true) { product { id handle } userErrors { field message code } } }`,
  collection: `mutation($c: CollectionCreateInput!) { collectionCreate(collection: $c) { collection { id handle } userErrors { field message } } }`,
  metafields: `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { metafields { id } userErrors { field message } } }`,
};
const fail = (what, errs) => { throw new Error(`${what}: ${errs.map(e => e.message).join('; ')}`); };
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));

async function pickCollectionImage(brandId, file, http = axios) {
  if (!file) return null;
  for (const size of [4, 3]) {
    const url = `https://images.choicefurnituresuperstore.co.uk/images/${brandId}/${size}-${encodeURIComponent(file)}`;
    try { const r = await http.head(url, { timeout: 15000 }); if (r.status === 200) return url; } catch (_) { /* try the next size */ }
  }
  return null;
}

/**
 * ctx: { getClient: async () => client, run, onStep(text), shouldStop() -> bool, onProgress({done,total,phase}) }
 * Returns { created: {...counts}, failed: [{what, message}], stopped }
 */
async function executePlan(plan, ctx) {
  const { run, shouldStop = () => false } = ctx;
  const out = { created: { samples: 0, fabrics: 0, range: 0, products: 0, collections: 0, adopted: 0 }, failed: [], stopped: false };
  const record = (entry) => { undoLog.add(run, entry); undoLog.save(run); };
  const step = t => ctx.onStep && ctx.onStep(t);
  const stop = () => { if (shouldStop()) { out.stopped = true; return true; } return false; };
  const attempt = async (what, fn) => { try { return await fn(await ctx.getClient()); } catch (e) { out.failed.push({ what, message: e.message }); return null; } };
  const total = plan.fabrics.length + plan.products.filter(p => p.action === 'create').length + plan.collections.length;
  let done = 0;
  const tick = phase => ctx.onProgress && ctx.onProgress({ done: ++done, total, phase });

  // 1. sample variants (need their ids for the fabric entries)
  const sampleIds = new Map();
  const needSamples = plan.fabrics.filter(f => f.action === 'create' && !f.hasSample);
  if (needSamples.length) {
    step(`Adding ${needSamples.length} fabric sample variants`);
    const sampleProduct = ctx.state.sample;
    for (const part of chunks(needSamples, 25)) {
      if (stop()) return out;
      const r = await attempt('Sample variants', async c => {
        const d = await gql(c, M.sampleVariants, { id: sampleProduct.id, v: part.map(f => ({
          optionValues: [{ optionName: sampleProduct.option, name: f.name }], price: '0.00', inventoryPolicy: 'CONTINUE', inventoryItem: { sku: f.sku, tracked: false } })) });
        const p = d.productVariantsBulkCreate;
        if (p.userErrors.length) fail('Sample variants', p.userErrors);
        return p.productVariants;
      });
      for (const v of r || []) { sampleIds.set(v.sku, v.id); out.created.samples++; record({ type: 'sample-variant-created', id: v.id, sku: v.sku, productId: sampleProduct.id }); }
    }
  }
  for (const f of plan.fabrics) if (f.hasSample && ctx.state.sample.bySku.has(f.sku)) sampleIds.set(f.sku, ctx.state.sample.bySku.get(f.sku));

  // 2 + 3. swatch files and Fabric entries
  const fabricIds = new Map(plan.fabrics.filter(f => f.id).map(f => [f.name, f.id]));
  for (const f of plan.fabrics.filter(x => x.action === 'create')) {
    if (stop()) return out;
    step(`Fabric: ${f.name}`);
    const id = await attempt(`Fabric ${f.name}`, async c => {
      let fileId = null;
      if (f.swatchUrl) {
        const d = await gql(c, M.file, { f: [{ originalSource: f.swatchUrl, contentType: 'IMAGE', alt: f.name, duplicateResolutionMode: 'APPEND_UUID' }] });
        if (d.fileCreate.userErrors.length) fail('Swatch photo', d.fileCreate.userErrors);
        fileId = d.fileCreate.files[0]?.id;
        if (fileId) record({ type: 'file-created', id: fileId, fabric: f.name });
      }
      const fields = [{ key: 'name', value: f.name }, { key: 'family', value: f.family }];
      if (f.colour) fields.push({ key: 'colour', value: f.colour });
      if (f.colourGroup) fields.push({ key: 'colour_group', value: f.colourGroup });
      if (fileId) fields.push({ key: 'swatch_image', value: fileId });
      if (sampleIds.get(f.sku)) fields.push({ key: 'sample_variant', value: sampleIds.get(f.sku) });
      const m = (await gql(c, M.metaobject, { m: { type: 'fabric', handle: f.handle, fields } })).metaobjectCreate;
      if (m.userErrors.length) fail(`Fabric ${f.name}`, m.userErrors);
      record({ type: 'fabric-created', id: m.metaobject.id, handle: f.handle });
      return m.metaobject.id;
    });
    if (id) { fabricIds.set(f.name, id); out.created.fabrics++; }
    tick('fabrics');
  }

  // 4. Fabric range
  if (plan.fabricRange && !stop()) {
    const ids = plan.fabrics.map(f => fabricIds.get(f.name)).filter(Boolean);
    if (ids.length === plan.fabrics.length) {
      step('Fabric range');
      await attempt('Fabric range', async c => {
        if (plan.fabricRange.action === 'create') {
          const m = (await gql(c, M.metaobject, { m: { type: 'fabric_range', handle: plan.fabricRange.handle, fields: [{ key: 'name', value: plan.fabricRange.name }, { key: 'fabrics', value: JSON.stringify(ids) }] } })).metaobjectCreate;
          if (m.userErrors.length) fail('Fabric range', m.userErrors);
          record({ type: 'fabric-range-created', id: m.metaobject.id, handle: plan.fabricRange.handle });
          out.created.range++;
        } else {
          const old = JSON.parse(ctx.state.range.fields.find(x => x.key === 'fabrics')?.value || '[]');
          const merged = [...new Set([...old, ...ids])];
          if (merged.length !== old.length) {
            const m = (await gql(c, M.metaobjectUpdate, { id: ctx.state.range.id, m: { fields: [{ key: 'fabrics', value: JSON.stringify(merged) }] } })).metaobjectUpdate;
            if (m.userErrors.length) fail('Fabric range', m.userErrors);
            record({ type: 'fabric-range-updated', id: ctx.state.range.id, oldFabrics: old });
          }
        }
      });
    } else out.failed.push({ what: 'Fabric range', message: 'Not every fabric was created, so the range was not made. Run again.' });
  }

  // 5. products as drafts
  for (const p of plan.products.filter(x => x.action === 'create')) {
    if (stop()) return out;
    step(`Product: ${p.title}`);
    const r = await attempt(`Product ${p.handle}`, async c => {
      let input = p.input;
      for (let tryNo = 0; tryNo < 2; tryNo++) {
        const d = (await gql(c, M.product, { i: input })).productSet;
        if (!d.userErrors.length) return d.product;
        const mediaProblem = d.userErrors.some(e => /file|media|image|source/i.test(`${e.field} ${e.message}`));
        if (tryNo === 0 && mediaProblem && input.files?.length) { input = { ...input, files: [] }; out.failed.push({ what: `Product ${p.handle}`, message: 'A photo could not be loaded: created without photos' }); continue; }
        fail(`Product ${p.handle}`, d.userErrors);
      }
    });
    if (r) { out.created.products++; record({ type: 'product-created', id: r.id, handle: r.handle }); }
    tick('products');
  }

  // 6. collections (unpublished)
  for (const col of plan.collections.filter(x => x.action !== 'exists')) {
    if (stop()) return out;
    step(`Collection: ${col.title}`);
    await attempt(`Collection ${col.handle}`, async c => {
      if (col.action === 'adopt') {
        const d = (await gql(c, M.metafields, { m: [{ ownerId: col.existingId, namespace: 'cfs', key: 'range_id', type: 'single_line_text_field', value: String(col.id) }] })).metafieldsSet;
        if (d.userErrors.length) fail('Collection', d.userErrors);
        record({ type: 'metafield-set', ownerId: col.existingId, namespace: 'cfs', key: 'range_id', oldValue: null });
        out.created.adopted++;
        return;
      }
      const image = await pickCollectionImage(col.brandId, col.image);
      const input = { title: col.title, handle: col.handle, descriptionHtml: col.description || '', seo: { title: col.seoTitle || null, description: col.seoDescription || null },
        metafields: [{ namespace: 'cfs', key: 'range_id', type: 'single_line_text_field', value: String(col.id) }],
        sources: [{ source: { title: col.title, inclusion: { matchType: 'ALL', conditions: [{ productTag: { matchType: 'ALL', relation: 'TAGGED_WITH', values: [col.title] } }] } } }] };
      if (image) input.image = { src: image, altText: col.title };
      const d = (await gql(c, M.collection, { c: input })).collectionCreate;
      if (d.userErrors.length) fail('Collection', d.userErrors);
      record({ type: 'collection-created', id: d.collection.id, handle: d.collection.handle });
      out.created.collections++;
    });
    tick('collections');
  }
  return out;
}

module.exports = { executePlan, pickCollectionImage };

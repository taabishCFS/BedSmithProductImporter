/**
 * Apply the changes the team ticked. New products, fabrics and collections go through the normal create step;
 * the rest are small updates, each recorded with its old value so Undo can put it back.
 */
const { createGql } = require('../../utils/shopifyGql');
const undoLog = require('../../utils/undoLog');
const { executePlan } = require('../create/execute');
const gql = createGql({ timeout: 90000, retryNetwork: true });

const M = {
  product: `mutation($i: ProductUpdateInput!) { productUpdate(product: $i) { product { id } userErrors { message } } }`,
  set: `mutation($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { message } } }`,
  del: `mutation($m: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $m) { userErrors { message } } }`,
  update: `mutation($p: ID!, $v: [ProductVariantsBulkInput!]!) { productVariantsBulkUpdate(productId: $p, variants: $v) { userErrors { message } } }`,
  create: `mutation($p: ID!, $v: [ProductVariantsBulkInput!]!) { productVariantsBulkCreate(productId: $p, variants: $v) { productVariants { id sku } userErrors { message } } }`,
};
const check = (r, k, what) => { const u = r[k].userErrors || []; if (u.length) throw new Error(`${what}: ${u.map(e => e.message).join('; ')}`); return r[k]; };

async function applyUpdate({ plan, diff, selected, getClient, run, state, ctx = {} }) {
  const out = { applied: 0, failed: [], created: null, stopped: false };
  const picked = diff.changes.filter(c => selected.has(c.id) && !c.disabled);
  const record = e => { undoLog.add(run, e); undoLog.save(run); };
  const step = t => ctx.onStep && ctx.onStep(t);

  // 1. new products, fabrics, collections: the normal create step, limited to what was ticked
  const has = k => picked.some(c => c.kind === k);
  if (has('new-product') || has('fabric') || has('collection')) {
    const fabrics = plan.fabrics.filter(f => f.action !== 'create' || selected.has(`fabric:${f.handle}`));
    const anyFabric = fabrics.some(f => f.action === 'create');
    const sub = { ...plan, fabrics,
      fabricRange: anyFabric ? plan.fabricRange : null,
      products: plan.products.map(p => (p.action === 'create' && !selected.has(`new-product:${p.handle}`) ? { ...p, action: 'later' } : p)),
      collections: plan.collections.filter(c => selected.has(`collection:${c.handle}`)) };
    out.created = await executePlan(sub, { getClient, run, state, onStep: ctx.onStep, onProgress: ctx.onProgress, shouldStop: ctx.shouldStop });
    out.failed.push(...out.created.failed.map(f => ({ what: f.what, message: f.message })));
    if (out.created.stopped) { out.stopped = true; return out; }
  }

  // 2. updates, product by product
  const byProduct = new Map();
  for (const c of picked) if (c.productId && c.kind !== 'new-product') (byProduct.get(c.productId) || byProduct.set(c.productId, []).get(c.productId)).push(c);
  for (const [productId, list] of byProduct) {
    if (ctx.shouldStop && ctx.shouldStop()) { out.stopped = true; return out; }
    const title = list[0].title;
    step(`Updating: ${title}`);
    const client = await getClient();
    const doing = async (what, fn) => { try { await fn(); out.applied++; } catch (e) { out.failed.push({ what: `${title}: ${what}`, message: e.message }); } };

    // fields, tags, status in one productUpdate
    const input = { id: productId }, old = {};
    for (const c of list.filter(x => x.kind === 'field')) {
      if (c.field === 'title') { input.title = c.after; old.title = c.before; }
      if (c.field === 'descriptionHtml') { input.descriptionHtml = c.value; old.descriptionHtml = c.oldHtml; }
      if (c.field === 'productType') { input.productType = c.after; old.productType = c.before; }
      if (c.field === 'seoTitle') { input.seo = { ...(input.seo || {}), title: c.after }; old.seo = { ...(old.seo || {}), title: c.before }; }
      if (c.field === 'seoDescription') { input.seo = { ...(input.seo || {}), description: c.after }; old.seo = { ...(old.seo || {}), description: c.before }; }
    }
    const tagChange = list.find(x => x.kind === 'tags');
    if (tagChange) { const cur = ctx.existingTags.get(productId) || []; input.tags = [...new Set([...cur.filter(t => !tagChange.rmTags.includes(t)), ...tagChange.addTags])]; old.tags = cur; }
    const dropped = list.find(x => x.kind === 'dropped');
    if (dropped) input.status = 'DRAFT';
    if (Object.keys(input).length > 1) await doing('product fields', async () => {
      check(await gql(client, M.product, { i: input }), 'productUpdate', 'Product update');
      if (dropped) record({ type: 'status', id: productId, handle: dropped.handle, from: dropped.oldStatus, to: 'DRAFT' });
      if (Object.keys(old).length) record({ type: 'product-updated', id: productId, handle: list[0].handle, old });
    });

    // details
    const sets = list.filter(x => x.kind === 'metafield' && !x.clear), clears = list.filter(x => x.kind === 'metafield' && x.clear);
    if (sets.length) await doing('details', async () => {
      check(await gql(client, M.set, { m: sets.map(c => ({ ownerId: productId, namespace: c.namespace, key: c.key, type: c.type, value: c.value })) }), 'metafieldsSet', 'Details');
      for (const c of sets) record({ type: 'metafield-changed', ownerId: productId, namespace: c.namespace, key: c.key, oldValue: c.oldValue, oldType: c.oldType });
    });
    if (clears.length) await doing('clear details', async () => {
      check(await gql(client, M.del, { m: clears.map(c => ({ ownerId: productId, namespace: c.namespace, key: c.key })) }), 'metafieldsDelete', 'Clear details');
      for (const c of clears) record({ type: 'metafield-changed', ownerId: productId, namespace: c.namespace, key: c.key, oldValue: c.oldValue, oldType: c.oldType });
    });

    // prices and SKUs
    const edits = new Map();
    for (const c of list.filter(x => x.kind === 'price' || x.kind === 'sku')) { const e = edits.get(c.variantId) || edits.set(c.variantId, { id: c.variantId }).get(c.variantId); if (c.kind === 'price') { e.price = c.price; e.oldPrice = c.oldPrice; } else { e.sku = c.sku; e.oldSku = c.oldSku; } }
    if (edits.size) await doing('prices', async () => {
      const v = [...edits.values()].map(e => ({ id: e.id, ...(e.price ? { price: e.price } : {}), ...(e.sku ? { inventoryItem: { sku: e.sku } } : {}) }));
      for (let i = 0; i < v.length; i += 50) check(await gql(client, M.update, { p: productId, v: v.slice(i, i + 50) }), 'productVariantsBulkUpdate', 'Prices');
      for (const e of edits.values()) record({ type: 'variant-updated', productId, id: e.id, oldPrice: e.oldPrice || null, oldSku: e.oldSku ?? null });
    });

    // new variants
    const news = list.filter(x => x.kind === 'new-variant');
    if (news.length) await doing('new variants', async () => {
      const r = check(await gql(client, M.create, { p: productId, v: news.map(c => ({ optionValues: Object.entries(c.variant.options).map(([optionName, name]) => ({ optionName, name })), price: c.variant.price, inventoryPolicy: 'CONTINUE', inventoryItem: { sku: c.variant.sku, tracked: false } })) }), 'productVariantsBulkCreate', 'New variants');
      for (const v of r.productVariants) record({ type: 'variant-created', productId, id: v.id, sku: v.sku });
    });
  }
  return out;
}

module.exports = { applyUpdate };

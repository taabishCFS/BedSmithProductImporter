/**
 * Undo one run: removes only what that run's log says it created, puts back what it changed.
 * Order (plan section 8): unpublish, status back to draft, products, collections, Fabric range, sample variants, Fabric entries, files.
 * A fabric that another Fabric range lists is kept and reported. Sample variants are not checked against orders
 * (the app has no permission to read orders): Shopify keeps the order lines either way.
 */
const { createGql } = require('../../utils/shopifyGql');
const undoLog = require('../../utils/undoLog');
const gql = createGql({ timeout: 60000, retryNetwork: true });

const ORDER = ['published', 'status', 'product-created', 'collection-created', 'metafield-set', 'fabric-range-updated', 'fabric-range-created', 'sample-variant-created', 'fabric-created', 'file-created'];
const WORDS = { published: 'unpublish', status: 'set back to draft', 'product-created': 'delete product', 'collection-created': 'delete collection', 'metafield-set': 'remove the range ID',
  'fabric-range-updated': 'restore the Fabric range list', 'fabric-range-created': 'delete Fabric range', 'sample-variant-created': 'delete sample variant', 'fabric-created': 'delete fabric', 'file-created': 'delete swatch photo' };

function preview(run) {
  const todo = run.entries.map((e, i) => ({ e, i })).filter(x => !x.e.undoneAt && WORDS[x.e.type]);
  const counts = {};
  for (const { e } of todo) counts[WORDS[e.type]] = (counts[WORDS[e.type]] || 0) + 1;
  return { id: run.id, label: run.label, pending: todo.length, counts, kinds: Object.entries(counts).map(([w, n]) => `${w}: ${n}`) };
}

async function fabricsInUse(client, ownIds) {
  const used = new Set(); let after = null;
  for (let i = 0; i < 20; i++) {
    const d = await gql(client, `query($after: String) { metaobjects(type: "fabric_range", first: 50, after: $after) { nodes { id fields { key value } } pageInfo { hasNextPage endCursor } } }`, { after });
    for (const r of d.metaobjects.nodes) if (!ownIds.has(r.id)) for (const id of JSON.parse(r.fields.find(f => f.key === 'fabrics')?.value || '[]')) used.add(id);
    if (!d.metaobjects.pageInfo.hasNextPage) break;
    after = d.metaobjects.pageInfo.endCursor;
  }
  return used;
}

async function undoRun(run, { getClient, onStep }) {
  const res = { undone: 0, kept: [], failed: [] };
  const rangeIds = new Set(run.entries.filter(e => e.type === 'fabric-range-created').map(e => e.id));
  let inUse = null;
  const todo = run.entries.map((e, i) => ({ e, i })).filter(x => !x.e.undoneAt && WORDS[x.e.type])
    .sort((a, b) => ORDER.indexOf(a.e.type) - ORDER.indexOf(b.e.type) || b.i - a.i);
  const ok = [];
  for (const { e, i } of todo) {
    const c = await getClient();
    try {
      const err = (r, k) => { const u = r[k].userErrors || []; if (u.length) throw new Error(u.map(x => x.message).join('; ')); };
      if (e.type === 'published') err(await gql(c, `mutation($id: ID!, $p: [PublicationInput!]!) { publishableUnpublish(id: $id, input: $p) { userErrors { message } } }`, { id: e.id, p: [{ publicationId: e.publicationId }] }), 'publishableUnpublish');
      else if (e.type === 'status') err(await gql(c, `mutation($id: ID!) { productUpdate(product: {id: $id, status: DRAFT}) { userErrors { message } } }`, { id: e.id }), 'productUpdate');
      else if (e.type === 'product-created') err(await gql(c, `mutation($id: ID!) { productDelete(input: {id: $id}) { userErrors { message } } }`, { id: e.id }), 'productDelete');
      else if (e.type === 'collection-created') err(await gql(c, `mutation($id: ID!) { collectionDelete(input: {id: $id}) { userErrors { message } } }`, { id: e.id }), 'collectionDelete');
      else if (e.type === 'metafield-set') err(await gql(c, `mutation($m: [MetafieldIdentifierInput!]!) { metafieldsDelete(metafields: $m) { userErrors { message } } }`, { m: [{ ownerId: e.ownerId, namespace: e.namespace, key: e.key }] }), 'metafieldsDelete');
      else if (e.type === 'fabric-range-updated') err(await gql(c, `mutation($id: ID!, $m: MetaobjectUpdateInput!) { metaobjectUpdate(id: $id, metaobject: $m) { userErrors { message } } }`, { id: e.id, m: { fields: [{ key: 'fabrics', value: JSON.stringify(e.oldFabrics) }] } }), 'metaobjectUpdate');
      else if (e.type === 'fabric-range-created' || e.type === 'fabric-created') {
        if (e.type === 'fabric-created') {
          inUse = inUse || await fabricsInUse(c, rangeIds);
          if (inUse.has(e.id)) { res.kept.push(`${e.handle}: another Fabric range uses it`); continue; }
        }
        err(await gql(c, `mutation($id: ID!) { metaobjectDelete(id: $id) { userErrors { message } } }`, { id: e.id }), 'metaobjectDelete');
      } else if (e.type === 'sample-variant-created') err(await gql(c, `mutation($p: ID!, $v: [ID!]!) { productVariantsBulkDelete(productId: $p, variantsIds: $v) { userErrors { message } } }`, { p: e.productId, v: [e.id] }), 'productVariantsBulkDelete');
      else if (e.type === 'file-created') err(await gql(c, `mutation($f: [ID!]!) { fileDelete(fileIds: $f) { userErrors { message } } }`, { f: [e.id] }), 'fileDelete');
      ok.push(i); res.undone++;
      if (res.undone % 10 === 0 && onStep) onStep(`${res.undone} of ${todo.length} undone`);
    } catch (err) {
      // something already gone counts as undone
      if (/not found|does not exist|could not be found/i.test(err.message)) { ok.push(i); res.undone++; } else res.failed.push(`${WORDS[e.type]} ${e.handle || e.sku || e.id}: ${err.message}`);
    }
  }
  undoLog.markUndone(run, ok);
  return res;
}

module.exports = { undoRun, preview };

/** Reads from the store: what already exists, so a run never makes a second copy. Writes live in execute.js. */
const { createGql } = require('../../utils/shopifyGql');
const gql = createGql({ timeout: 60000, retryNetwork: true });

const PRODUCTS = `query($q: String!, $after: String) { products(first: 100, after: $after, query: $q) {
  nodes { id handle title status variants(first: 1) { nodes { sku } } } pageInfo { hasNextPage endCursor } } }`;
const FABRICS = `query($after: String) { metaobjects(type: "fabric", first: 100, after: $after) { nodes { id handle } pageInfo { hasNextPage endCursor } } }`;
const SAMPLE = `query($after: String) { productByIdentifier(identifier: {handle: "fabric-sample"}) { id options { name }
  variantsCount { count } variants(first: 250, after: $after) { nodes { id sku } pageInfo { hasNextPage endCursor } } } }`;
const RANGE = `query($h: String!) { metaobjectByHandle(handle: {type: "fabric_range", handle: $h}) { id fields { key value } } }`;
const COLLECTION = `query($h: String!) { collectionByIdentifier(identifier: {handle: $h}) { id title handle metafield(namespace: "cfs", key: "range_id") { value } } }`;
const PUBS = `{ publications(first: 20) { nodes { id catalog { title } } } }`;

async function paged(client, query, vars, pick) {
  const out = []; let after = null;
  for (let i = 0; i < 100; i++) {
    const d = await gql(client, query, { ...vars, after });
    const c = pick(d);
    if (!c) break;
    out.push(...c.nodes);
    if (!c.pageInfo?.hasNextPage) break;
    after = c.pageInfo.endCursor;
  }
  return out;
}

async function readStoreState(client, { vendor, collectionHandles, rangeHandle }) {
  const products = await paged(client, PRODUCTS, { q: `vendor:'${vendor.replace(/'/g, "\\'")}'` }, d => d.products);
  const byHandle = new Map(products.map(p => [p.handle, p]));
  const byPid = new Map();
  for (const p of products) { const m = /^UD-(\d+)-/.exec(p.variants.nodes[0]?.sku || ''); if (m) byPid.set(m[1], p); }
  const fabrics = new Map((await paged(client, FABRICS, {}, d => d.metaobjects)).map(f => [f.handle, f.id]));

  // the Free fabric sample product: id, option name, every variant sku
  let sample = null;
  { let after = null; const variants = [];
    for (let i = 0; i < 20; i++) {
      const d = await gql(client, SAMPLE, { after });
      const p = d.productByIdentifier;
      if (!p) break;
      sample = sample || { id: p.id, option: p.options[0]?.name, count: p.variantsCount.count };
      variants.push(...p.variants.nodes);
      if (!p.variants.pageInfo.hasNextPage) break;
      after = p.variants.pageInfo.endCursor;
    }
    if (sample) sample.bySku = new Map(variants.map(v => [v.sku, v.id])); }

  const range = (await gql(client, RANGE, { h: rangeHandle })).metaobjectByHandle;
  const collections = new Map();
  for (const h of collectionHandles) { const c = (await gql(client, COLLECTION, { h })).collectionByIdentifier; if (c) collections.set(h, c); }
  const pubs = (await gql(client, PUBS)).publications.nodes;
  const online = pubs.find(p => /online store/i.test(p.catalog?.title || ''));
  return { products: byHandle, productsByPid: byPid, fabrics, sample, range, collections, onlineStorePublicationId: online?.id || null };
}

module.exports = { readStoreState, paged, gql };

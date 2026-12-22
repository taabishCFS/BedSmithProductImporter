/** An in-memory Shopify for tests: answers the exact queries and mutations the app sends, and keeps a log of writes. */
let n = 1000;
const gid = (t) => `gid://shopify/${t}/${++n}`;

function create(seed = {}) {
  const st = {
    products: new Map(), fabrics: new Map(), ranges: new Map(), collections: new Map(), files: new Map(),
    sample: { id: 'gid://shopify/Product/1', option: 'Fabric', variants: new Map(Object.entries(seed.sampleSkus || {})) },
    publications: [{ id: 'gid://shopify/Publication/1', catalog: { title: 'Channel Catalog 1 for Online Store' }, kind: 'x' }, { id: 'gid://shopify/Publication/2', catalog: { title: 'Channel Catalog 2 for Point of Sale' } }],
    published: new Map(),   // id -> Set(publication ids)
    writes: [], failProductHandle: seed.failProductHandle || null,
  };
  const write = (kind, detail) => st.writes.push({ kind, ...detail });
  const ids = q => [...q.matchAll(/id: "([^"]+)"/g)].map(m => m[1]);

  function handle(query, v = {}) {
    const q = query;
    if (/products\(first: 100, after: \$after, query: \$q\)/.test(q)) {
      const draftsOnly = /status:draft/.test(v.q);
      const vendor = /vendor:'([^']*)'/.exec(v.q)?.[1];
      const nodes = [...st.products.values()].filter(p => p.vendor === vendor && (!draftsOnly || p.status === 'DRAFT'))
        .map(p => ({ id: p.id, handle: p.handle, title: p.title, status: p.status, variants: { nodes: [{ sku: p.variants[0]?.sku || '' }] } }));
      return { products: { nodes, pageInfo: { hasNextPage: false } } };
    }
    if (/metaobjects\(type: "fabric", first/.test(q)) return { metaobjects: { nodes: [...st.fabrics.values()].map(f => ({ id: f.id, handle: f.handle })), pageInfo: { hasNextPage: false } } };
    if (/metaobjects\(type: "fabric_range"/.test(q)) return { metaobjects: { nodes: [...st.ranges.values()].map(r => ({ id: r.id, fields: [{ key: 'fabrics', value: JSON.stringify(r.fabrics) }] })), pageInfo: { hasNextPage: false } } };
    if (/productByIdentifier\(identifier: \{handle: "fabric-sample"\}\)/.test(q)) {
      const vs = [...st.sample.variants].map(([sku, id]) => ({ id, sku }));
      return { productByIdentifier: { id: st.sample.id, options: [{ name: st.sample.option }], variantsCount: { count: vs.length }, variants: { nodes: vs, pageInfo: { hasNextPage: false } } } };
    }
    if (/metaobjectByHandle/.test(q)) { const r = st.ranges.get(v.h); return { metaobjectByHandle: r ? { id: r.id, fields: [{ key: 'fabrics', value: JSON.stringify(r.fabrics) }] } : null }; }
    if (/collectionByIdentifier/.test(q)) {
      const c = st.collections.get(v.h);
      if (/publishedOnPublication/.test(q)) return { collectionByIdentifier: c ? { id: c.id, title: c.title, handle: c.handle, publishedOnPublication: !!st.published.get(c.id)?.has(v.p) } : null };
      return { collectionByIdentifier: c ? { id: c.id, title: c.title, handle: c.handle, metafield: c.rangeId ? { value: c.rangeId } : null } : null };
    }
    if (/publications\(first: 20\)/.test(q)) return { publications: { nodes: st.publications } };
    if (/productVariantsBulkCreate/.test(q)) {
      const out = v.v.map(x => { const id = gid('ProductVariant'); st.sample.variants.set(x.inventoryItem.sku, id); return { id, sku: x.inventoryItem.sku }; });
      write('sample-variants', { skus: out.map(o => o.sku) });
      return { productVariantsBulkCreate: { productVariants: out, userErrors: [] } };
    }
    if (/fileCreate/.test(q)) { const f = v.f.map(() => ({ id: gid('MediaImage') })); f.forEach(x => st.files.set(x.id, 1)); write('file', { n: f.length }); return { fileCreate: { files: f, userErrors: [] } }; }
    if (/metaobjectCreate/.test(q)) {
      const m = v.m, id = gid('Metaobject');
      if (m.type === 'fabric') st.fabrics.set(m.handle, { id, handle: m.handle, fields: m.fields });
      else st.ranges.set(m.handle, { id, fabrics: JSON.parse(m.fields.find(f => f.key === 'fabrics').value) });
      write('metaobject', { type: m.type, handle: m.handle });
      return { metaobjectCreate: { metaobject: { id, handle: m.handle }, userErrors: [] } };
    }
    if (/metaobjectUpdate/.test(q)) { for (const r of st.ranges.values()) if (r.id === v.id) r.fabrics = JSON.parse(v.m.fields[0].value); write('metaobject-update', {}); return { metaobjectUpdate: { metaobject: { id: v.id }, userErrors: [] } }; }
    if (/productSet\(/.test(q)) {
      const i = v.i;
      if (st.failProductHandle === i.handle) return { productSet: { product: null, userErrors: [{ field: ['input'], message: 'Boom', code: 'INVALID' }] } };
      const id = gid('Product');
      st.products.set(id, { id, handle: i.handle, title: i.title, vendor: i.vendor, status: i.status, variants: i.variants, input: i });
      write('product', { handle: i.handle, status: i.status });
      return { productSet: { product: { id, handle: i.handle }, userErrors: [] } };
    }
    if (/collectionCreate/.test(q)) {
      const c = v.c, id = gid('Collection');
      st.collections.set(c.handle, { id, handle: c.handle, title: c.title, rangeId: c.metafields[0].value, input: c });
      write('collection', { handle: c.handle });
      return { collectionCreate: { collection: { id, handle: c.handle }, userErrors: [] } };
    }
    if (/metafieldsSet/.test(q)) { for (const m of v.m) for (const c of st.collections.values()) if (c.id === m.ownerId) c.rangeId = m.value; write('metafield', {}); return { metafieldsSet: { metafields: [{ id: '1' }], userErrors: [] } }; }
    if (/a0: productUpdate/.test(q)) {
      const out = {};
      [...q.matchAll(/(a\d+): productUpdate\(product: \{id: "([^"]+)", status: ACTIVE\}\)/g)].forEach(([, a, id]) => { const p = st.products.get(id); p.status = 'ACTIVE'; write('activate', { handle: p.handle }); out[a] = { product: { id, status: 'ACTIVE' }, userErrors: [] }; });
      return out;
    }
    if (/productUpdate\(product: \{id: \$id, status: DRAFT\}\)/.test(q)) { st.products.get(v.id).status = 'DRAFT'; write('to-draft', {}); return { productUpdate: { userErrors: [] } }; }
    if (/publishablePublish/.test(q)) { (st.published.get(v.id) || st.published.set(v.id, new Set()).get(v.id)).add(v.p[0].publicationId); write('publish', { id: v.id }); return { publishablePublish: { userErrors: [] } }; }
    if (/publishableUnpublish/.test(q)) { st.published.get(v.id)?.delete(v.p[0].publicationId); write('unpublish', {}); return { publishableUnpublish: { userErrors: [] } }; }
    if (/productDelete/.test(q)) { st.products.delete(v.id); write('delete-product', {}); return { productDelete: { userErrors: [] } }; }
    if (/collectionDelete/.test(q)) { for (const [h, c] of st.collections) if (c.id === v.id) st.collections.delete(h); write('delete-collection', {}); return { collectionDelete: { userErrors: [] } }; }
    if (/metafieldsDelete/.test(q)) { for (const c of st.collections.values()) if (c.id === v.m[0].ownerId) c.rangeId = null; write('delete-metafield', {}); return { metafieldsDelete: { userErrors: [] } }; }
    if (/metaobjectDelete/.test(q)) { for (const [h, f] of st.fabrics) if (f.id === v.id) st.fabrics.delete(h); for (const [h, r] of st.ranges) if (r.id === v.id) st.ranges.delete(h); write('delete-metaobject', {}); return { metaobjectDelete: { userErrors: [] } }; }
    if (/productVariantsBulkDelete/.test(q)) { for (const [sku, id] of st.sample.variants) if (id === v.v[0]) st.sample.variants.delete(sku); write('delete-sample', {}); return { productVariantsBulkDelete: { userErrors: [] } }; }
    if (/fileDelete/.test(q)) { v.f.forEach(f => st.files.delete(f)); write('delete-file', {}); return { fileDelete: { userErrors: [] } }; }
    if (/currentAppInstallation/.test(q)) return { shop: { name: 'Fake' }, currentAppInstallation: { accessScopes: [] } };
    throw new Error(`fakeShopify: unhandled query ${q.slice(0, 80)}`);
  }
  return { st, handle };
}

module.exports = { create };

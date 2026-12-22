/** Read every product of a brand from the store, with what the update compares: fields, tags, details, variants. */
const { createGql } = require('../../utils/shopifyGql');
const gql = createGql({ timeout: 90000, retryNetwork: true });

const Q = `query($q: String!, $after: String) { products(first: 5, after: $after, query: $q) {
  nodes { id handle title status productType tags descriptionHtml seo { title description } options { name }
    metafields(first: 40) { nodes { namespace key type value } }
    variants(first: 100) { nodes { id sku price selectedOptions { name value } } pageInfo { hasNextPage } } }
  pageInfo { hasNextPage endCursor } } }`;

async function readBrandProducts(client, vendor, onProgress) {
  const out = []; let after = null;
  for (let i = 0; i < 200; i++) {
    const d = await gql(client, Q, { q: `vendor:'${vendor.replace(/'/g, "\\'")}'`, after });
    for (const n of d.products.nodes) {
      if (n.variants.pageInfo.hasNextPage) throw new Error(`${n.title} has more than 100 variants: the update tool cannot compare it`);
      out.push({
        id: n.id, handle: n.handle, title: n.title, status: n.status, productType: n.productType || '', tags: n.tags, descriptionHtml: n.descriptionHtml || '',
        seo: { title: n.seo?.title || '', description: n.seo?.description || '' }, optionNames: n.options.map(o => o.name),
        metafields: new Map(n.metafields.nodes.map(m => [`${m.namespace}.${m.key}`, { type: m.type, value: m.value }])),
        variants: n.variants.nodes.map(v => ({ id: v.id, sku: v.sku || '', price: v.price, options: Object.fromEntries(v.selectedOptions.map(o => [o.name, o.value])) })),
      });
    }
    onProgress && onProgress(out.length);
    if (!d.products.pageInfo.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }
  return out;
}

module.exports = { readBrandProducts };

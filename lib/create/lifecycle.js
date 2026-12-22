/**
 * After the team has checked the drafts: make them active and publish the collections.
 * Both only touch this brand, and only things still in the "before" state (drafts / unpublished).
 * Each change is recorded in the run log so Undo can put it back.
 */
const { createGql } = require('../../utils/shopifyGql');
const undoLog = require('../../utils/undoLog');
const gql = createGql({ timeout: 90000, retryNetwork: true });

const Q_DRAFTS = `query($q: String!, $after: String) { products(first: 100, after: $after, query: $q) {
  nodes { id title handle status } pageInfo { hasNextPage endCursor } } }`;
const chunks = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
const vendorQ = v => `vendor:'${v.replace(/'/g, "\\'")}'`;

async function listDrafts(client, vendor) {
  const out = []; let after = null;
  for (let i = 0; i < 50; i++) {
    const d = await gql(client, Q_DRAFTS, { q: `${vendorQ(vendor)} AND status:draft`, after });
    out.push(...d.products.nodes.filter(p => p.status === 'DRAFT'));
    if (!d.products.pageInfo.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }
  return out;
}

/** Collections of this brand's CFS ranges (by cfs.range_id or handle) that are not on the Online Store yet */
async function listUnpublishedCollections(client, handles, publicationId) {
  const out = [];
  for (const h of handles) {
    const d = await gql(client, `query($h: String!, $p: ID!) { collectionByIdentifier(identifier: {handle: $h}) { id title handle publishedOnPublication(publicationId: $p) } }`, { h, p: publicationId });
    const c = d.collectionByIdentifier;
    if (c && !c.publishedOnPublication) out.push({ id: c.id, title: c.title, handle: c.handle });
  }
  return out;
}

async function activateDrafts({ getClient, vendor, publicationId, products, run, onStep }) {
  const res = { activated: 0, published: 0, failed: [] };
  for (const part of chunks(products, 25)) {
    const client = await getClient();
    const aliases = part.map((p, i) => `a${i}: productUpdate(product: {id: "${p.id}", status: ACTIVE}) { product { id status } userErrors { message } }`).join('\n');
    let d;
    try { d = await gql(client, `mutation { ${aliases} }`); } catch (e) { part.forEach(p => res.failed.push({ title: p.title, message: e.message })); continue; }
    for (let i = 0; i < part.length; i++) {
      const r = d[`a${i}`], p = part[i];
      if (!r || r.userErrors?.length) { res.failed.push({ title: p.title, message: (r?.userErrors || []).map(e => e.message).join('; ') || 'no answer' }); continue; }
      res.activated++;
      undoLog.add(run, { type: 'status', id: p.id, handle: p.handle, from: 'DRAFT', to: 'ACTIVE' });
      if (publicationId) {
        try {
          const pub = (await gql(client, `mutation($id: ID!, $p: [PublicationInput!]!) { publishablePublish(id: $id, input: $p) { userErrors { message } } }`, { id: p.id, p: [{ publicationId }] })).publishablePublish;
          if (pub.userErrors.length) throw new Error(pub.userErrors.map(e => e.message).join('; '));
          res.published++;
          undoLog.add(run, { type: 'published', id: p.id, publicationId, kind: 'product' });
        } catch (e) { res.failed.push({ title: p.title, message: `Active, but not published on the Online Store: ${e.message}` }); }
      }
    }
    undoLog.save(run);
    onStep && onStep(`${res.activated} of ${products.length} products active`);
  }
  return res;
}

async function publishCollections({ getClient, collections, publicationId, run, onStep }) {
  const res = { published: 0, failed: [] };
  for (const c of collections) {
    try {
      const d = (await gql(await getClient(), `mutation($id: ID!, $p: [PublicationInput!]!) { publishablePublish(id: $id, input: $p) { userErrors { message } } }`, { id: c.id, p: [{ publicationId }] })).publishablePublish;
      if (d.userErrors.length) throw new Error(d.userErrors.map(e => e.message).join('; '));
      res.published++;
      undoLog.add(run, { type: 'published', id: c.id, handle: c.handle, publicationId, kind: 'collection' });
      undoLog.save(run);
      onStep && onStep(`${res.published} of ${collections.length} collections published`);
    } catch (e) { res.failed.push({ title: c.title, message: e.message }); }
  }
  return res;
}

module.exports = { listDrafts, listUnpublishedCollections, activateDrafts, publishCollections };

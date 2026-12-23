/**
 * Apply the ticked photo changes: add the missing photos, put them in the files' order, and (replace = true) take the old
 * photos off the product. Old photos are only detached (fileUpdate referencesToRemove), never deleted: they stay in Files and Undo re-attaches them.
 * They are detached only after every new photo was added without an error.
 */
const { createGql } = require('../../utils/shopifyGql');
const undoLog = require('../../utils/undoLog');
const { keyOf, photosOf } = require('./diff');
const gql = createGql({ timeout: 90000, retryNetwork: true });

const UPDATE = `mutation($p: ProductUpdateInput!, $m: [CreateMediaInput!]) { productUpdate(product: $p, media: $m) {
  product { id media(first: 100) { nodes { id } } } userErrors { message } } }`;
const DETACH = `mutation($f: [FileUpdateInput!]!) { fileUpdate(files: $f) { userErrors { message } } }`;
const REORDER = `mutation($id: ID!, $m: [MoveInput!]!) { productReorderMedia(id: $id, moves: $m) { mediaUserErrors { message } } }`;

async function applyImages({ diff, selected, getClient, run, replace = false, dry = false, ctx = {} }) {
  const out = { applied: 0, added: 0, detached: 0, failed: [], stopped: false, log: [] };
  const picked = diff.changes.filter(c => selected.has(c.id));
  let n = 0;
  for (const c of picked) {
    if (ctx.shouldStop && ctx.shouldStop()) { out.stopped = true; break; }
    ctx.onStep && ctx.onStep(`${c.title}: ${c.label}`);
    ctx.onProgress && ctx.onProgress({ done: n++, total: picked.length, phase: 'photos' });
    const row = (action, photo, result) => out.log.push({ time: new Date().toISOString(), mode: dry ? 'Dry run' : 'Live', brand: c.vendor, product: c.title, handle: c.handle, cfsId: c.pid, action, photo, result });
    for (const ph of photosOf(c)) if (ph.action === 'reuse') row('Reuse photo', ph.url, 'Already in the store: kept');
    if (dry) {
      for (const u of c.add) row('Add photo', u, 'Would be added');
      if (c.add.length || c.reorder) row('Put photos in order', '', c.mainChange ? 'Would set a new main photo' : 'Would reorder');
      if (replace) c.detachIds.forEach((id, i) => row('Take old photo off', (c.haveUrls[c.haveIds.indexOf(id)] || id), 'Would be taken off (kept in Files)'));
      out.applied++; out.added += c.add.length; if (replace) out.detached += c.detachIds.length;
      continue;
    }
    try {
      const client = await getClient();
      let ids = c.haveIds;
      const newIds = [];
      if (c.add.length) {
        const r = (await gql(client, UPDATE, { p: { id: c.productId }, m: c.add.map(u => ({ originalSource: u, mediaContentType: 'IMAGE', alt: c.title })) })).productUpdate;
        if (r.userErrors.length) throw new Error(r.userErrors.map(e => e.message).join('; '));
        const all = r.product.media.nodes.map(m => m.id);
        for (const id of all) if (!c.haveIds.includes(id)) newIds.push(id);
        ids = all;
        for (const id of newIds) { undoLog.add(run, { type: 'media-added', id, productId: c.productId, handle: c.handle }); }
        undoLog.save(run);
        out.added += newIds.length;
        c.add.forEach((u, i) => row('Add photo', u, newIds[i] ? 'Added' : 'Sent, id not returned'));
      }
      // target order: the files' photos first (new photos are in the order they were sent), then anything else
      const keyToId = new Map();
      c.haveIds.forEach((id, i) => { if (c.haveKeys[i]) keyToId.set(c.haveKeys[i], id); });
      c.add.forEach((u, i) => { if (newIds[i]) keyToId.set(keyOf(u), newIds[i]); });
      const target = [];
      for (const u of c.want) { const id = keyToId.get(keyOf(u)); if (id && !target.includes(id)) target.push(id); }
      for (const id of ids) if (!target.includes(id)) target.push(id);
      const moves = target.map((id, i) => ({ id, newPosition: String(i) })).filter((m, i) => ids[i] !== m.id);
      if (moves.length) {
        const r = (await gql(client, REORDER, { id: c.productId, m: moves })).productReorderMedia;
        if (r.mediaUserErrors.length) throw new Error(r.mediaUserErrors.map(e => e.message).join('; '));
        undoLog.add(run, { type: 'media-reordered', id: c.productId, handle: c.handle, before: c.haveIds });
        undoLog.save(run);
        row('Put photos in order', '', c.mainChange ? 'New main photo set' : 'Reordered');
      }
      if (replace && c.detachIds.length) {
        const r = (await gql(client, DETACH, { f: c.detachIds.map(id => ({ id, referencesToRemove: [c.productId] })) })).fileUpdate;
        if (r.userErrors.length) throw new Error(`New photos were added, but the old ones could not be taken off: ${r.userErrors.map(e => e.message).join('; ')}`);
        for (const id of c.detachIds) { undoLog.add(run, { type: 'media-detached', id, productId: c.productId, handle: c.handle }); row('Take old photo off', c.haveUrls[c.haveIds.indexOf(id)] || id, 'Taken off (kept in Files)'); }
        undoLog.save(run);
        out.detached += c.detachIds.length;
      }
      out.applied++;
    } catch (err) { out.failed.push({ what: c.title, message: err.message }); row('Product', '', `FAILED: ${err.message}`); }
  }
  ctx.onProgress && ctx.onProgress({ done: picked.length, total: picked.length, phase: 'photos' });
  return out;
}

module.exports = { applyImages };

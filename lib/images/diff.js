/** Compare the photos the files list with the photos on each store product. Photos that are in the store but not in the files are listed as `detach` (taken off the product, never deleted). */
const { pidOfSku } = require('./read');

// "…/import-bd6e…-2-source…-1-0.jpg?v=123" -> "import-bd6e…-2-source…-1-0": the same photo has the same name on CFS and in Shopify
const keyOf = u => { try { return decodeURIComponent(new URL(u).pathname.split('/').pop()).replace(/\.[a-z0-9]+$/i, '').toLowerCase(); } catch (_) { return String(u).toLowerCase(); } };

function diffImages({ byPid, products }) {
  const changes = [], upToDate = [], noPhotosInFiles = [], mismatched = [];
  const inStore = new Set();
  for (const p of products) {
    const pid = pidOfSku(p.variants?.[0]?.sku) || (p.pid || null);
    if (!pid) continue;
    inStore.add(pid);
    const entry = byPid.get(pid);
    if (!entry || (!entry.main && !entry.gallery.length)) { noPhotosInFiles.push({ title: p.title, pid, vendor: p.vendor || '' }); continue; }
    const wanted = [entry.main, ...entry.gallery].filter(Boolean);
    const seen = new Set(); const want = wanted.filter(u => { const k = keyOf(u); if (seen.has(k)) return false; seen.add(k); return true; });
    const have = p.media.map(m => ({ ...m, key: m.url ? keyOf(m.url) : null }));
    const haveKeys = new Set(have.map(m => m.key).filter(Boolean));
    const add = want.filter(u => !haveKeys.has(keyOf(u)));
    const first = have[0]?.key;
    const mainWrong = want.length > 0 && first !== keyOf(want[0]) && !add.includes(want[0]) ? true : (add.includes(want[0]));
    // the order the product should end up in: the files' photos first, anything else already there after
    const targetKeys = [...want.map(keyOf), ...have.filter(m => m.key && !seen.has(m.key)).map(m => m.key), ...have.filter(m => !m.key).map(() => null)];
    const currentKeys = have.map(m => m.key);
    const reorder = !add.length ? JSON.stringify(currentKeys) !== JSON.stringify(targetKeys.filter(k => k !== null).concat(have.filter(m => !m.key).map(() => null))) : true;
    if (entry.names.length && entry.names.length !== want.length - 1 && entry.names.length !== want.length) mismatched.push({ title: p.title, listed: entry.names.length, links: want.length });
    const detach = have.filter(m => m.key && !seen.has(m.key));
    if (!add.length && !reorder && !detach.length) { upToDate.push({ title: p.title, vendor: p.vendor || '' }); continue; }
    changes.push({ id: `img:${pid}`, pid, vendor: p.vendor || '', haveUrls: have.map(m => m.url), productId: p.id, handle: p.handle, title: p.title, add, want, haveCount: have.length, mainChange: first !== keyOf(want[0]),
      reorder, detachIds: detach.map(m => m.id), haveIds: have.map(m => m.id), haveKeys: currentKeys,
      label: [add.length ? `add ${add.length} photo${add.length > 1 ? 's' : ''}` : null, first !== keyOf(want[0]) ? 'set the main photo' : null, !add.length && reorder && first === keyOf(want[0]) ? 'fix the photo order' : null, detach.length ? `take off ${detach.length} old photo${detach.length > 1 ? 's' : ''}` : null].filter(Boolean).join(', ') });
  }
  const notInStore = [...byPid.keys()].filter(pid => !inStore.has(pid));
  return { changes, upToDate, noPhotosInFiles, notInStore, mismatched };
}

/** What happens to each photo of one product, in the order it will have: reuse (already in the store), upload (new), detach (old, taken off) */
function photosOf(c) {
  const keyUrl = new Map(c.haveKeys.map((k, i) => [k, c.haveUrls[i]]));
  const out = c.want.map(u => (c.add.includes(u) ? { action: 'upload', url: u } : { action: 'reuse', url: keyUrl.get(keyOf(u)) || u }));
  for (const id of c.detachIds) out.push({ action: 'detach', url: c.haveUrls[c.haveIds.indexOf(id)] || '' });
  return out;
}

module.exports = { diffImages, keyOf, photosOf };

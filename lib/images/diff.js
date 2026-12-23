/** Compare the photos the files list with the photos on each store product. Adds and reorders only: nothing is ever removed. */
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
    if (!entry || (!entry.main && !entry.gallery.length)) { noPhotosInFiles.push({ title: p.title, pid }); continue; }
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
    if (!add.length && !reorder) { upToDate.push(p.title); continue; }
    changes.push({ id: `img:${pid}`, pid, productId: p.id, handle: p.handle, title: p.title, add, want, haveCount: have.length, mainChange: first !== keyOf(want[0]),
      reorder, haveIds: have.map(m => m.id), haveKeys: currentKeys,
      label: [add.length ? `add ${add.length} photo${add.length > 1 ? 's' : ''}` : null, first !== keyOf(want[0]) ? 'set the main photo' : null, !add.length && reorder && first === keyOf(want[0]) ? 'fix the photo order' : null].filter(Boolean).join(', ') });
  }
  const notInStore = [...byPid.keys()].filter(pid => !inStore.has(pid));
  return { changes, upToDate, noPhotosInFiles, notInStore, mismatched };
}

module.exports = { diffImages, keyOf };

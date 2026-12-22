/**
 * Read a CFS Shopify export into one record per product.
 * The export lists every choice in one list under "Size" (Option2): sizes first, then each choice
 * repeated once per size (or once, when it has a single price), then the fabrics.
 */

const SIZE_RE = /(\b\d+(\.\d+)?\s*(ft|foot|feet|cm|mm)\b)|\b(single|double|small double|king|super ?king|queen|twin|emperor)\b/i;
const isSizeName = v => SIZE_RE.test(String(v || ''));

/** Find a column by its start: "bulletpoint1" matches "bulletpoint1 (product.metafields.custom.bulletpoint1)" */
function colFinder(headers) {
  const cache = new Map();
  return (...names) => {
    const key = names.join('|');
    if (cache.has(key)) return cache.get(key);
    let found = null;
    for (const n of names) {
      found = headers.find(h => h === n) || headers.find(h => h.toLowerCase().startsWith(`${n.toLowerCase()} (`));
      if (found) break;
    }
    cache.set(key, found);
    return found;
  };
}

const idTail = sku => {
  const m = /(\d+)\s*$/.exec(String(sku || ''));
  return m ? m[1] : null;
};

/**
 * -> { products: [ { handle, head, pid, vendor, sizes:[{name,price,id}], runs:[{name,rows:[{price,id,sku}]}], images:[...] } ], col }
 */
function readExport({ headers, rows }, optionsMap = new Map()) {
  const col = colFinder(headers);
  const pidCol = col('Internal Product ID');
  const byHandle = new Map();
  let handle = null;
  for (const r of rows) {
    if (r.Handle) handle = r.Handle;
    if (!handle) continue;
    if (!byHandle.has(handle)) byHandle.set(handle, []);
    byHandle.get(handle).push(r);
  }

  const products = [];
  for (const [h, prodRows] of byHandle) {
    const head = prodRows.find(r => r.Title) || prodRows[0];
    const optRows = prodRows.filter(r => r['Option2 Value'] !== undefined && String(r['Option2 Value']).trim() !== '' && r['Variant SKU']);
    const tails = optRows.map(r => idTail(r['Variant SKU'])).filter(Boolean);
    const pid = (pidCol && head[pidCol]) || (/UD-(\d+)-/.exec(optRows[0]?.['Variant SKU'] || '') || [])[1] || null;

    // sizes = leading rows that look like sizes, or (any brand) leading rows an options file names as sizes
    const cover = optionsMap.get(String(pid));
    const sizeIds = new Set(cover ? cover.groups.flatMap(g => g.choices.flatMap(c => c.entries.map(e => e.sizeId))) : []);
    const looksLikeSize = r => isSizeName(r['Option2 Value']) || sizeIds.has(idTail(r['Variant SKU']));
    const sizes = [];
    let i = 0;
    while (i < optRows.length && looksLikeSize(optRows[i])) {
      sizes.push({ name: optRows[i]['Option2 Value'].trim(), price: Number(optRows[i]['Variant Price']), id: idTail(optRows[i]['Variant SKU']) });
      i++;
    }
    // runs = consecutive rows with the same value
    const runs = [];
    for (; i < optRows.length; i++) {
      const name = optRows[i]['Option2 Value'].trim();
      const row = { price: Number(optRows[i]['Variant Price']), id: idTail(optRows[i]['Variant SKU']), sku: optRows[i]['Variant SKU'] };
      const last = runs[runs.length - 1];
      if (last && last.name === name) last.rows.push(row); else runs.push({ name, rows: [row] });
    }
    const images = prodRows.filter(r => r['Image Src']).sort((a, b) => Number(a['Image Position'] || 0) - Number(b['Image Position'] || 0))
      .map(r => r['Image Src']);
    products.push({ handle: h, head, pid, vendor: head.Vendor || '', sizes, runs, images, rowCount: prodRows.length, tails });
  }
  return { products, col };
}

module.exports = { readExport, isSizeName, idTail, colFinder, SIZE_RE };

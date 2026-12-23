/**
 * Photo sources for the Images tab. Every file is recognised by its columns, never by its name.
 *   export     : the brand's Shopify export. Image Src rows hold full photo links (main photo first)
 *   products   : the CFS "Froogle Products" feed. Thumb Image is the main photo (a full link)
 *   feed       : a gallery feed with full links: iProductId, Main Image, Gallery Image1..19
 *   gallery-links : ProductId + Image where Image is a full link
 *   gallery-names : ProductId + Image where Image is only a file name. No web address: it cannot be downloaded,
 *                   so it is only used to cross-check how many photos a product should have
 * -> Map<pid, { main, gallery: [url], names: [file], vendor }>
 */
const has = (h, ...c) => c.every(x => h.includes(x));
const isUrl = s => /^https?:\/\//i.test(String(s || '').trim());
const pidOfSku = sku => /^UD-(\d+)(?:-|$)/.exec(String(sku || ''))?.[1] || null;

function kindOf(headers) {
  if (has(headers, 'Handle', 'Image Src', 'Variant SKU')) return 'export';
  if (has(headers, 'Product Id', 'Thumb Image', 'Shopify SKU')) return 'products';
  if (has(headers, 'iProductId', 'Main Image')) return 'feed';
  if (has(headers, 'ProductId', 'Image') && headers.length <= 3) return 'gallery';
  return null;
}
const LABEL = { export: 'Shopify export (photo links)', products: 'CFS Products file (main photo)', feed: 'Gallery feed (full photo links)',
  'gallery-links': 'Gallery file (full photo links)', 'gallery-names': 'Gallery file (file names only)' };

function readImageFiles(files) {
  const by = new Map();
  const get = pid => { if (!by.has(pid)) by.set(pid, { main: '', gallery: [], names: [], vendor: '', exportImages: [] }); return by.get(pid); };
  const info = [];
  for (const f of files) {
    let kind = kindOf(f.parsed.headers);
    if (!kind) { info.push({ name: f.name, kind: 'unknown', label: has(f.parsed.headers, 'iProAttrId') || has(f.parsed.headers, 'headerTxt') ? 'An options file: not used here, ignored' : 'Not a photo file: ignored', rows: f.parsed.rows.length }); continue; }
    const rows = f.parsed.rows;
    if (kind === 'export') {
      const sorted = rows.filter(r => r['Image Src']).sort((a, b) => Number(a['Image Position'] || 0) - Number(b['Image Position'] || 0));
      let handle = null, pid = null; const seen = new Map();
      for (const r of rows) {   // each product's first row has the handle and the first SKU
        if (r.Handle) { handle = r.Handle; if (!seen.has(handle)) seen.set(handle, null); }
        if (!seen.get(handle)) { const p = pidOfSku(r['Variant SKU']); if (p) seen.set(handle, p); }
      }
      for (const r of sorted) { const p = seen.get(r.Handle); if (p && isUrl(r['Image Src'])) { const e = get(p); if (!e.exportImages.includes(r['Image Src'])) e.exportImages.push(r['Image Src']); if (r.Vendor) e.vendor = r.Vendor; } }
      for (const r of rows) if (r.Vendor && seen.get(r.Handle)) get(seen.get(r.Handle)).vendor = r.Vendor;
    } else if (kind === 'products') {
      for (const r of rows) { const e = get(String(r['Product Id']).trim()); if (isUrl(r['Thumb Image'])) e.main = r['Thumb Image'].trim(); if (r.Brand) e.vendor = r.Brand; }
    } else if (kind === 'feed') {
      for (const r of rows) {
        const e = get(String(r.iProductId).trim());
        if (isUrl(r['Main Image'])) e.main = r['Main Image'].trim();
        for (let i = 1; i <= 30; i++) { const u = r[`Gallery Image${i}`]; if (u && isUrl(u)) e.gallery.push(u.trim()); }
      }
    } else if (kind === 'gallery') {
      const links = rows.filter(r => isUrl(r.Image)).length;
      kind = links > rows.length / 2 ? 'gallery-links' : 'gallery-names';
      for (const r of rows) { const e = get(String(r.ProductId).trim()); if (isUrl(r.Image)) e.gallery.push(r.Image.trim()); else if (r.Image) e.names.push(r.Image.trim()); }
    }
    info.push({ name: f.name, kind, label: LABEL[kind], rows: rows.length });
  }
  for (const e of by.values()) {
    // links from a gallery feed win; otherwise the export's own links (its first photo is the main one)
    if (!e.gallery.length && e.exportImages.length) e.gallery = e.exportImages.slice(e.main && e.exportImages[0] === e.main ? 1 : (e.main ? 0 : 1));
    if (!e.main && e.exportImages.length) e.main = e.exportImages[0];
    e.gallery = e.gallery.filter(u => u !== e.main);
  }
  return { byPid: by, files: info };
}

module.exports = { readImageFiles, kindOf, pidOfSku, isUrl };

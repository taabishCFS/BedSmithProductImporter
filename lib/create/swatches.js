/**
 * Swatch photos from a CFS product page (plan section 5). Every product page shows all of the brand's fabrics,
 * each photo labelled with the fabric name:
 *   search page -> first /p/<brand>-... link -> first size id in <select id="iVarIdDrop1">
 *   -> /getNextLevelData.php?iProAttrId=<size id>&steps=2&mode=getNextLevelData  (the Fabric offcanvas)
 * `http` is injectable so tests need no network.
 */
const axios = require('axios');

const BASE = 'https://www.choicefurnituresuperstore.co.uk';
const decode = s => String(s).replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').trim();
const defaultHttp = async url => (await axios.get(url, { timeout: 30000, headers: { 'User-Agent': 'BedSmithImporter/1.0' }, responseType: 'text' })).data;

async function withRetry(fn, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) { try { return await fn(); } catch (e) { last = e; await new Promise(r => setTimeout(r, 800 * (i + 1))); } }
  throw last;
}

/** @returns {Promise<{swatches: Map<string,string>, page: string}>} fabric name -> absolute image URL */
async function fetchSwatches({ title, brandHandle, fabricNames, http = defaultHttp }) {
  const search = await withRetry(() => http(`${BASE}/search?q=${encodeURIComponent(title)}`));
  const link = [...String(search).matchAll(/href="([^"]*\/p\/[^"]+)"/g)].map(m => m[1]).find(h => new RegExp(`/p/${brandHandle}-`, 'i').test(h));
  if (!link) throw new Error(`No product page found on CFS for "${title}"`);
  const page = link.startsWith('http') ? link : BASE + (link.startsWith('/') ? '' : '/') + link;
  const html = String(await withRetry(() => http(page)));
  const sel = /<select[^>]*id="iVarIdDrop1"[^>]*>([\s\S]*?)<\/select>/i.exec(html);
  const sizeId = sel && [...sel[1].matchAll(/<option[^>]*value="(\d+)"/gi)].map(m => m[1]).find(v => Number(v) > 0);   // the first option is "Select Size" = 0
  if (!sizeId) throw new Error('Could not find the size list on the CFS product page');
  const frag = String(await withRetry(() => http(`${BASE}/getNextLevelData.php?iProAttrId=${sizeId}&steps=2&mode=getNextLevelData`)));
  const swatches = new Map();
  for (const m of frag.matchAll(/<img\b[^>]*>/gi)) {
    const src = /\bsrc="([^"]+)"/i.exec(m[0])?.[1], alt = /\balt="([^"]*)"/i.exec(m[0])?.[1];
    if (!src || !alt) continue;
    swatches.set(decode(alt), src.startsWith('http') ? src : src.startsWith('//') ? `https:${src}` : BASE + (src.startsWith('/') ? '' : '/') + src);
  }
  const missing = fabricNames.filter(n => !swatches.has(n));
  return { swatches, page, missing };
}

module.exports = { fetchSwatches, BASE };

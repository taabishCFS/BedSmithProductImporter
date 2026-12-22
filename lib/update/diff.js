/**
 * Compare fresh CFS data with what the store holds for the brand. Pure (no network).
 * Matching: product by the CFS product ID in the SKU (UD-<id>-), then by handle. Variants by SKU, then by option values.
 * Never changes a handle. Dropped products are only set to draft. Removed variants and changed option names are
 * reported but not applied (they need a person).
 */
const { productInput } = require('../create/plan');

const MANAGED_TAG = /^(type-|size-|bed-|mattress-)/;
const MANAGED_META = ['details.key_points', 'details.size_dimensions', 'details.materials', 'details.delivery_lead_time', 'details.delivery_note', 'details.fabric_range', 'mattress.firmness', 'mattress.type'];
const norm = s => String(s ?? '').replace(/\s+/g, ' ').trim();
const money = n => Number(n).toFixed(2);

function sameMeta(type, a, b) {
  if (/^list\./.test(type || '')) { try { return JSON.stringify(JSON.parse(a)) === JSON.stringify(JSON.parse(b)); } catch (_) { return a === b; } }
  return norm(a) === norm(b);
}
const show = (type, v) => { if (v == null) return ''; if (/^list\./.test(type || '')) { try { return JSON.parse(v).join(' | '); } catch (_) { /* plain */ } } return String(v); };

function diffBrand({ brand, brandHandle, result, fields, existing, plan, rangeTitles = [] }) {
  const changes = [];
  const add = c => changes.push({ default: true, ...c });
  const byId = new Map(existing.map(e => [e.id, e]));
  const planByHandle = new Map(plan.products.map(p => [p.handle, p]));
  const matched = new Set();

  for (const p of result.products) {
    const pl = planByHandle.get(p.handle);
    const f = fields.get(p.handle);
    if (p.status !== 'ready') continue;
    if (pl.action === 'create') {
      add({ id: `new-product:${p.handle}`, kind: 'new-product', handle: p.handle, title: f.title, label: `New product (${p.variants.length} variants), created as a draft` });
      continue;
    }
    const e = byId.get(pl.id);
    if (!e) continue;
    matched.add(e.id);
    const want = productInput(p, f, { brandHandle });
    const mk = (kind, key, label, before, after, extra = {}) => add({ id: `${kind}:${p.handle}:${key}`, kind, handle: p.handle, title: f.title, productId: e.id, label, before, after, ...extra });

    // fields
    if (norm(want.title) !== norm(e.title)) mk('field', 'title', 'Title', e.title, want.title, { field: 'title' });
    if (norm(want.descriptionHtml) !== norm(e.descriptionHtml)) mk('field', 'descriptionHtml', 'Description', `${norm(e.descriptionHtml).length} characters`, `${norm(want.descriptionHtml).length} characters`, { field: 'descriptionHtml', value: want.descriptionHtml, oldHtml: e.descriptionHtml });
    if (norm(want.seo.title) !== norm(e.seo.title)) mk('field', 'seoTitle', 'SEO title', e.seo.title, want.seo.title || '', { field: 'seoTitle' });
    if (norm(want.seo.description) !== norm(e.seo.description)) mk('field', 'seoDescription', 'SEO description', e.seo.description, want.seo.description || '', { field: 'seoDescription' });
    if (want.productType !== e.productType) mk('field', 'productType', 'Product type', e.productType, want.productType, { field: 'productType' });

    // tags: add what is missing; remove only tags this tool manages (type-, size-, bed-, mattress-, this brand's range names)
    const have = new Set(e.tags), wantTags = new Set(want.tags);
    const addTags = want.tags.filter(t => !have.has(t));
    const rmTags = e.tags.filter(t => !wantTags.has(t) && (MANAGED_TAG.test(t) || rangeTitles.includes(t)));
    if (addTags.length || rmTags.length) mk('tags', 'tags', 'Tags', rmTags.length ? `remove: ${rmTags.join(', ')}` : '', addTags.length ? `add: ${addTags.join(', ')}` : '', { addTags, rmTags });

    // details
    const wantMeta = new Map(want.metafields.map(m => [`${m.namespace}.${m.key}`, m]));
    for (const key of MANAGED_META) {
      const w = wantMeta.get(key), h = e.metafields.get(key);
      const [namespace, k] = key.split('.');
      if (w && (!h || !sameMeta(w.type, h.value, w.value))) mk('metafield', key, key, show(w.type, h?.value), show(w.type, w.value), { namespace, key: k, type: w.type, value: w.value, oldValue: h ? h.value : null, oldType: h?.type || null });
      else if (!w && h && String(h.value).trim() !== '') mk('metafield', key, `${key} (empty in CFS)`, show(h.type, h.value), '(cleared)', { namespace, key: k, clear: true, oldValue: h.value, oldType: h.type, default: false });
    }

    // variants
    const sameNames = JSON.stringify(e.optionNames) === JSON.stringify(want.productOptions.map(o => o.name));
    if (!sameNames) add({ id: `report:${p.handle}:structure`, kind: 'report', handle: p.handle, title: f.title, label: 'Options differ from the store', before: e.optionNames.join(', '), after: want.productOptions.map(o => o.name).join(', '), note: 'Not applied: change these by hand', default: false, disabled: true });
    const bySku = new Map(e.variants.filter(v => v.sku).map(v => [v.sku, v]));
    const keyOf = (opts, names) => names.map(n => opts[n]).join('|');
    const names = want.productOptions.map(o => o.name);
    const byOpts = new Map(sameNames ? e.variants.map(v => [keyOf(v.options, names), v]) : []);
    const used = new Set();
    for (const v of p.variants) {
      let ev = bySku.get(v.sku);
      if (!ev && sameNames) { const c = byOpts.get(keyOf(v.options, names)); if (c && !used.has(c.id) && !p.variants.some(x => x.sku === c.sku)) ev = c; }
      const desc = names.map(n => v.options[n]).join(' / ');
      if (ev) {
        used.add(ev.id);
        if (money(ev.price) !== money(v.price)) mk('price', v.sku, `Price: ${desc}`, `£${money(ev.price)}`, `£${money(v.price)}`, { variantId: ev.id, price: money(v.price), oldPrice: money(ev.price) });
        if (ev.sku !== v.sku) mk('sku', v.sku, `SKU: ${desc}`, ev.sku, v.sku, { variantId: ev.id, sku: v.sku, oldSku: ev.sku });
      } else if (sameNames) mk('new-variant', v.sku, `New variant: ${desc}`, '', `£${money(v.price)}`, { variant: v });
    }
    if (sameNames) for (const ev of e.variants) if (!used.has(ev.id)) add({ id: `report:${p.handle}:gone:${ev.id}`, kind: 'report', handle: p.handle, title: f.title, label: `Variant no longer in CFS: ${names.map(n => ev.options[n]).join(' / ')}`, before: `£${money(ev.price)}`, after: '', note: 'Not applied: remove it by hand if wanted', default: false, disabled: true });
  }

  // products in the store that CFS no longer has
  const inCfs = new Set(result.products.map(p => p.handle));
  const pids = new Set(result.products.map(p => String(p.src.pid)));
  for (const e of existing) {
    if (matched.has(e.id) || inCfs.has(e.handle)) continue;
    const pid = /^UD-(\d+)-/.exec(e.variants[0]?.sku || '')?.[1];
    if (pid && pids.has(pid)) continue;
    if (e.status === 'DRAFT' || e.status === 'ARCHIVED') continue;
    add({ id: `dropped:${e.handle}`, kind: 'dropped', handle: e.handle, title: e.title, productId: e.id, oldStatus: e.status, label: 'No longer in the CFS export: set to draft (never deleted)', default: false });
  }

  // fabrics and collections come from the create plan
  for (const f of plan.fabrics.filter(x => x.action === 'create')) add({ id: `fabric:${f.handle}`, kind: 'fabric', handle: f.handle, title: f.name, label: 'New fabric (with its sample variant and Fabric range entry)' });
  for (const c of plan.collections.filter(x => x.action !== 'exists')) add({ id: `collection:${c.handle}`, kind: 'collection', handle: c.handle, title: c.title, label: c.action === 'create' ? 'New collection (unpublished)' : 'Existing collection: add its CFS range ID' });

  const counts = {};
  for (const c of changes) counts[c.kind] = (counts[c.kind] || 0) + 1;
  const unchanged = result.products.filter(p => p.status === 'ready' && planByHandle.get(p.handle).action === 'exists' && !changes.some(c => c.handle === p.handle)).length;
  return { changes, counts, unchanged };
}

module.exports = { diffBrand, MANAGED_META, MANAGED_TAG };

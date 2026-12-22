/**
 * The plan: exactly what a run will create, from the analysed brand and what the store already holds.
 * Pure (no network). The dry run shows this plan; a live run follows it step by step.
 * Order: fabrics (+ sample variants) > Fabric range > products (drafts) > collections (unpublished).
 */
const { fabricHandle, sampleSku, suggestFamilies, MATTRESS_TYPE } = require('./names');
const { slug } = require('../cfs/fields');

const SAMPLE_WARN = 1800, SAMPLE_MAX = 2048;
const WARN = 'warning', STOP = 'stop';

function productInput(p, f, { brandHandle, badPhotos = new Set() }) {
  const meta = [];
  const add = (key, type, value) => { if (value !== '' && value != null && !(Array.isArray(value) && !value.length)) { const [namespace, k] = key.split('.'); meta.push({ namespace, key: k, type, value: typeof value === 'string' ? value : JSON.stringify(value) }); } };
  const m = f.metafields;
  add('details.key_points', 'list.single_line_text_field', m['details.key_points']);
  add('details.size_dimensions', 'multi_line_text_field', m['details.size_dimensions']);
  add('details.materials', 'multi_line_text_field', m['details.materials']);
  add('details.delivery_lead_time', 'single_line_text_field', m['details.delivery_lead_time']);
  add('details.delivery_note', 'multi_line_text_field', m['details.delivery_note']);
  add('details.fabric_range', 'single_line_text_field', m['details.fabric_range'] && brandHandle);
  if (f.type === 'Mattress') {
    add('mattress.firmness', 'number_integer', m['mattress.firmness'] != null ? String(m['mattress.firmness']) : '');
    add('mattress.type', 'single_line_text_field', MATTRESS_TYPE[f.mattress?.typeTag] || '');
  }
  const photos = f.images.filter(u => !badPhotos.has(u));
  return {
    title: f.title, handle: f.handle, vendor: f.vendor, productType: f.type, status: 'DRAFT', tags: f.tags,
    descriptionHtml: f.body || '', seo: { title: f.seo.title || null, description: f.seo.description || null },
    productOptions: p.options.map(o => ({ name: o.name, values: o.values.map(v => ({ name: v })) })),
    variants: p.variants.map(v => ({
      optionValues: Object.entries(v.options).map(([optionName, name]) => ({ optionName, name })),
      price: v.price, sku: v.sku, inventoryPolicy: 'CONTINUE', inventoryItem: { tracked: false },
    })),
    metafields: meta,
    files: photos.map((u, i) => ({ originalSource: u, alt: `${f.title}${photos.length > 1 ? ` - ${i + 1}` : ''}`, contentType: 'IMAGE' })),
  };
}

/** The "one of each type" test run (plan section 8, step 5) */
function pickOneEach(rows) {
  const seen = new Set(), out = new Set();
  for (const r of rows) if (r.status === 'ready' && !seen.has(r.type)) { seen.add(r.type); out.add(r.handle); }
  return out;
}

function buildPlan({ brand, result, fields, ranges, state, swatches, photoStatus, scope = 'all', exclude = [], fabricOverrides = {}, today = new Date() }) {
  const brandHandle = slug(brand.vendor);
  const problems = [];
  const prob = (level, text) => problems.push({ level, text });

  // ── products ──
  const rows = result.products.map(p => ({ handle: p.handle, status: p.status, type: fields.get(p.handle).type }));
  const wanted = scope === 'one-each' ? pickOneEach(rows) : null;
  const ex = new Set(exclude);
  const badPhotos = new Set([...(photoStatus || new Map())].filter(([, ok]) => ok === false).map(([u]) => u));
  const products = result.products.map(p => {
    const f = fields.get(p.handle);
    const existing = state.products.get(p.handle) || state.productsByPid.get(String(p.src.pid));
    const base = { handle: p.handle, title: f.title, type: f.type, range: f.range, variants: p.variants.length, photos: f.images.length, badPhotos: f.images.filter(u => badPhotos.has(u)).length, fabrics: p.fabrics.length };
    if (p.status !== 'ready') return { ...base, action: 'skip', reason: p.status === 'needs-answers' ? 'needs a size answer' : 'blocked: ' + (p.warnings[0] || 'see preview') };
    if (existing) return { ...base, action: 'exists', reason: `already in the store (${existing.status.toLowerCase()})`, id: existing.id };
    if (ex.has(p.handle)) return { ...base, action: 'skip', reason: 'unticked' };
    if (wanted && !wanted.has(p.handle)) return { ...base, action: 'later', reason: 'not part of the one-of-each test' };
    return { ...base, action: 'create', input: productInput(p, f, { brandHandle, badPhotos }) };
  });
  const toMake = products.filter(x => x.action === 'create');

  // ── fabrics: those used by the products that will exist (all ready ones, so a test run gets the whole range) ──
  const names = [...new Set(result.products.filter(p => p.status === 'ready').flatMap(p => p.fabrics))];
  const family = suggestFamilies(names);
  const sample = state.sample;
  const fabrics = names.map(name => {
    const handle = fabricHandle(brandHandle, name), sku = sampleSku(name);
    const hasFabric = state.fabrics.has(handle), hasSample = !!sample?.bySku.has(sku);
    const ov = fabricOverrides[name] || {};
    const swatchUrl = ov.swatchUrl || swatches?.get(name) || null;
    let action = 'create', reason = '';
    if (hasFabric) action = 'exists';
    else if (hasSample) { action = 'conflict'; reason = `"${sku}" is already on the Free fabric sample product: another brand may use this fabric name`; }
    else if (!swatchUrl) reason = 'no swatch photo found on the CFS page: add it later';
    return { name, handle, family: ov.family || family.get(name), colour: ov.colour || '', colourGroup: ov.colourGroup || '', sku, swatchUrl, action, reason, hasSample, id: state.fabrics.get(handle) || null };
  });
  const newSamples = fabrics.filter(x => x.action === 'create' && !x.hasSample).length;
  if (!sample) prob(STOP, 'The "Free fabric sample" product (handle fabric-sample) was not found in the store');
  else {
    if (sample.count + newSamples > SAMPLE_MAX) prob(STOP, `The Free fabric sample product would have ${sample.count + newSamples} variants (Shopify's limit is ${SAMPLE_MAX})`);
    else if (sample.count + newSamples > SAMPLE_WARN) prob(WARN, `The Free fabric sample product would have ${sample.count + newSamples} variants: close to Shopify's limit of ${SAMPLE_MAX}`);
  }
  for (const x of fabrics.filter(x => x.action === 'conflict')) prob(STOP, `Fabric "${x.name}": ${x.reason}`);
  const noColour = fabrics.filter(x => x.action === 'create' && !x.colour).length;
  if (noColour) prob(WARN, `${noColour} fabric${noColour > 1 ? 's have' : ' has'} no colour yet: open the Fabrics page, check the suggestions and save`);
  const noSwatch = fabrics.filter(x => x.action === 'create' && !x.swatchUrl).length;
  if (noSwatch) prob(WARN, `${noSwatch} fabric${noSwatch > 1 ? 's have' : ' has'} no swatch photo`);
  const fabricRange = names.length ? { handle: brandHandle, name: brand.vendor, action: state.range ? 'exists' : 'create', fabrics: names.length } : null;

  // ── collections: exactly the brand's active ranges ──
  const collections = (ranges?.ranges || []).map(r => {
    const found = state.collections.get(r.handle);
    const action = !found ? 'create' : found.metafield?.value === String(r.id) ? 'exists' : 'adopt';
    return { id: r.id, title: r.title, handle: r.handle, products: r.products, action, existingId: found?.id || null, image: r.image,
      description: r.description || '', seoTitle: r.metaTitle || '', seoDescription: r.metaDescription || '', brandId: r.brandId };
  });
  if (ranges?.problems?.length) for (const t of ranges.problems.slice(0, 20)) prob(WARN, t);
  if (!ranges) prob(WARN, 'No ranges export uploaded: collections will not be created');
  if (!state.onlineStorePublicationId) prob(WARN, 'The Online Store sales channel was not found: collections cannot be published from here');
  if (badPhotos.size) prob(WARN, `${badPhotos.size} photo link${badPhotos.size > 1 ? 's do' : ' does'} not load: those photos are left out`);
  const skipped = products.filter(x => x.action === 'skip' && x.reason !== 'unticked');
  if (skipped.length) prob(WARN, `${skipped.length} product${skipped.length > 1 ? 's' : ''} will not be created (${[...new Set(skipped.map(s => s.reason))].slice(0, 3).join('; ')})`);

  const counts = {
    productsCreate: toMake.length, productsExist: products.filter(x => x.action === 'exists').length, productsSkipped: products.filter(x => x.action === 'skip').length,
    variants: toMake.reduce((a, x) => a + x.variants, 0), photos: toMake.reduce((a, x) => a + x.photos - x.badPhotos, 0),
    fabricsCreate: fabrics.filter(x => x.action === 'create').length, fabricsExist: fabrics.filter(x => x.action === 'exists').length,
    samplesCreate: newSamples, rangeCreate: fabricRange?.action === 'create' ? 1 : 0,
    collectionsCreate: scope === 'one-each' ? 0 : collections.filter(x => x.action === 'create').length,
    collectionsAdopt: scope === 'one-each' ? 0 : collections.filter(x => x.action === 'adopt').length,
    collectionsExist: collections.filter(x => x.action === 'exists').length,
  };
  return { brand, brandHandle, scope, generatedAt: today.toISOString(), fabrics, fabricRange, products, collections: scope === 'one-each' ? [] : collections,
    problems, blocked: problems.some(x => x.level === STOP), counts };
}

module.exports = { buildPlan, productInput, pickOneEach };

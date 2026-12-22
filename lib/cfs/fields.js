/**
 * Product fields for The Bed Smith (new-brand-import-plan.md section 4 and 6).
 * "Empty means empty": nothing is invented when CFS has no value.
 */
const { colFinder } = require('./exportReader');

const slug = s => String(s || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// Size tag per CFS size name (6ft Queen Size = super king)
function sizeTag(name) {
  const n = name.toLowerCase();
  if (/small double/.test(n)) return 'size-small-double';
  if (/super ?king|6ft/.test(n)) return 'size-super-king';
  if (/king|5ft/.test(n)) return 'size-king';
  if (/double|4ft 6/.test(n)) return 'size-double';
  if (/single|3ft/.test(n)) return 'size-single';
  return null;
}

function productType(head, categories) {
  // CFS category path, e.g. "Bedroom Furniture | Beds | Fabric Beds | Divan Beds"
  const seg = String(categories).split('|').map(x => x.trim().toLowerCase());
  if (seg.includes('mattresses')) return 'Mattress';
  if (seg.includes('headboards')) return 'Headboard';
  if (seg.includes('beds')) return 'Bed';
  const t = `${head.Title || ''} ${head.Handle || ''}`.toLowerCase();
  if (/mattress/.test(t)) return 'Mattress';
  if (/headboard/.test(t) && !/\bbed\b/.test(t)) return 'Headboard';
  return 'Bed';
}

function mattressType(categories, title) {
  const c = categories.toLowerCase();
  if (/hybrid/.test(c)) return 'mattress-hybrid';
  if (/memory/.test(`${c} ${String(title).toLowerCase()}`)) return 'mattress-memory-foam';
  if (/foam/.test(c)) return 'mattress-foam';
  if (/pocket/.test(c)) return 'mattress-pocket-sprung';
  if (/open coil|open-coil/.test(c)) return 'mattress-open-coil';
  return null;
}

const FIRMNESS = { soft: 3, medium: 5, firm: 8 };

/** '<strong>3ft Single</strong><br>W 93cm x D 190cm<br>...' -> '3ft Single = W 93cm × D 190cm' per line; sizes with no measurements are dropped */
function cleanDimensions(raw, sizeNames) {
  if (!raw) return '';
  const lines = String(raw).replace(/<br\s*\/?>/gi, '\n').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .split('\n').map(l => l.trim()).filter(Boolean);
  const names = new Set(sizeNames.map(s => s.toLowerCase()));
  const out = [];
  let cur = null;
  for (const l of lines) {
    if (names.has(l.toLowerCase())) cur = sizeNames.find(s => s.toLowerCase() === l.toLowerCase());
    else if (cur && /\d/.test(l)) { out.push(`${cur} = ${l.replace(/\s+x\s+/gi, ' × ')}`); cur = null; }
  }
  return out.join('\n');
}

const sentence = s => (s ? s.charAt(0).toUpperCase() + s.slice(1).toLowerCase() : '');

function buildFields(src, analysed, headers) {
  const col = colFinder(headers);
  const g = (...names) => { const c = col(...names); return c ? String(src.head[c] || '').trim() : ''; };
  const head = src.head;
  const categories = head['Mapped Categories'] || '';
  const type = productType(head, categories);
  const sizes = src.sizes.map(s => s.name);
  const warnings = [];

  const tags = String(head.Tags || '').split(',').map(t => t.trim()).filter(Boolean);
  tags.push(`type-${type.toLowerCase()}`);
  for (const s of sizes) { const t = sizeTag(s); if (t) tags.push(t); else warnings.push(`No size tag for "${s}"`); }
  const choiceNames = analysed.groups.flatMap(gr => gr.choices.map(c => c.cfs));
  if (type === 'Bed') {
    if (/divan/i.test(`${head.Title} ${categories}`)) tags.push('bed-divan');
    if (choiceNames.some(n => /ottoman/i.test(n))) tags.push('bed-ottoman');
  }
  let mattress = null;
  if (type === 'Mattress') {
    const mt = mattressType(categories, head.Title);
    if (mt) tags.push(mt); else warnings.push('Mattress type not clear from its categories: choose it on the setup screen');
    const comfort = g('comfort').toLowerCase();
    mattress = { firmness: FIRMNESS[comfort] || null, comfort: g('comfort'), typeTag: mt };
    if (!mattress.firmness) warnings.push('No firmness in CFS data');
  }

  const bullets = [1, 2, 3, 4, 5, 6].map(i => g(`bulletpoint${i}`)).filter(Boolean);
  const mat = [];
  if (g('material')) mat.push(`Material = ${g('material')}`);
  if (g('finish')) mat.push(`Finish = ${g('finish')}`);
  if (g('Care guide')) mat.push(`Care = ${g('Care guide')}`);
  const lead = g('vNotificationTitle').replace(/-/g, '–').replace(/weeks?/i, m => m.toLowerCase());
  const assembly = g('assembly');
  const required = /^(yes|true|1)$/i.test(g('assembly required'));
  const note = assembly ? (required ? `Assembly = ${sentence(assembly)}, assembly required` : 'Assembly = Arrives assembled') : '';
  const dims = cleanDimensions(g('Dimension Details', 'Dimension'), sizes);

  const brandHandle = slug(src.vendor);
  const meta = {
    'details.key_points': bullets,
    'details.size_dimensions': dims,
    'details.materials': mat.join('\n'),
    'details.delivery_lead_time': lead,
    'details.delivery_note': note,
    'details.fabric_range': analysed.fabrics.length ? brandHandle : '',
  };
  if (type === 'Mattress' && mattress.firmness) meta['mattress.firmness'] = mattress.firmness;

  if (!dims) warnings.push('No measurements: the Dimensions tab will be hidden');
  if (src.images.length === 0) warnings.push('No photos');
  else if (src.images.length === 1) warnings.push('Only 1 photo');
  if (assembly && !required && /flat/i.test(assembly)) warnings.push('Assembly says flat packed but "assembly required" is No');

  return {
    title: head.Title, handle: src.handle, body: head['Body (HTML)'] || '', vendor: src.vendor, type,
    tags: [...new Set(tags)], images: src.images, range: head['Mapped Range Name'] || '', categories,
    seo: { title: head['SEO Title'] || '', description: head['SEO Description'] || '' },
    metafields: meta, mattress, warnings, brandHandle,
  };
}

module.exports = { buildFields, sizeTag, productType, cleanDimensions, slug };

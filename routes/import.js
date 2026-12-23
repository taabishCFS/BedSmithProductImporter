/**
 * Import brand (v2: reading and preview, nothing is written to the store)   mounted at /api/import
 *
 *   POST /upload   (multipart "files")  recognise each file by its columns, read the brand
 *   POST /analyse  { sessionId, profile? }  read the files with the team's setup -> counts, questions, preview rows
 *   GET  /product  ?sessionId&handle     one product: every variant, every field
 *   GET  /plan.csv ?sessionId            the plan, one row per variant
 *   PUT  /setup    { sessionId, profile } save the approved setup for this brand (shop metafield)
 *
 * The uploaded files are kept in memory only (Render wipes the disk). One saved setup per brand.
 */
const express = require('express');
const crypto = require('crypto');
const multer = require('multer');

const { readCsv } = require('../lib/cfs/csv');
const { recogniseFile, LABEL } = require('../lib/cfs/recognise');
const { readExport } = require('../lib/cfs/exportReader');
const { readOptionsFile, mergeOptions } = require('../lib/cfs/optionsFile');
const { analyse } = require('../lib/cfs/engine');
const { buildFields, slug } = require('../lib/cfs/fields');
const { brandRanges, rangeCheck } = require('../lib/cfs/ranges');
const brandSetup = require('../lib/cfs/brandSetup');
const session = require('../lib/session');
const undoLog = require('../utils/undoLog');
const { readStoreState } = require('../lib/create/store');
const { buildPlan } = require('../lib/create/plan');
const { fetchSwatches } = require('../lib/create/swatches');
const { checkPhotos } = require('../lib/create/photos');
const { executePlan } = require('../lib/create/execute');
const lifecycle = require('../lib/create/lifecycle');
const undo = require('../lib/create/undo');
const jobs = require('../lib/create/jobs');
const { readBrandProducts } = require('../lib/update/read');
const { diffBrand } = require('../lib/update/diff');
const { applyUpdate } = require('../lib/update/apply');
const axios = require('axios');
const { suggestFamilies } = require('../lib/create/names');
const { suggestColour } = require('../lib/create/colour');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024, files: 12 } });

const SESSION_MS = 2 * 60 * 60 * 1000;
const sessions = new Map();
// Memory is tight on a small Render instance: keep at most the current import and the one before it
function sweep() { const now = Date.now(); for (const [k, s] of sessions) if (now - s.touched > SESSION_MS) sessions.delete(k); while (sessions.size > 1) sessions.delete(sessions.keys().next().value); }
function getSession(id) {
  const s = sessions.get(String(id || ''));
  if (!s) { const e = new Error('This import has expired. Upload the files again.'); e.status = 404; throw e; }
  s.touched = Date.now();
  return s;
}

const money = n => (Math.round(n * 100) / 100).toFixed(2);

// ── upload ──
router.post('/upload', upload.array('files', 12), (req, res, next) => {
  try {
    sweep();
    if (!req.files?.length) { const e = new Error('No files were sent'); e.status = 400; throw e; }
    const id = crypto.randomBytes(8).toString('hex');
    const files = [];
    const s = { id, touched: Date.now(), files, profile: {}, exportParsed: null, optionsParts: [], rangesParsed: null, brand: null };
    for (const f of req.files) {
      let parsed;
      try { parsed = readCsv(f.buffer); } catch (err) { files.push({ name: f.originalname, kind: 'unknown', label: `Could not be read as a CSV (${err.message})`, rows: 0 }); continue; }
      const kind = recogniseFile(parsed.headers);
      files.push({ name: f.originalname, kind, label: LABEL[kind], rows: parsed.rows.length });
      if (kind === 'shopify-export') { if (!s.exportParsed) s.exportParsed = { ...parsed, name: f.originalname }; else files[files.length - 1].label += ' (a second export was ignored)'; }
      if (kind === 'options') s.optionsParts.push(parsed);
      if (kind === 'ranges-export') s.rangesParsed = parsed;
    }
    s.optionsMap = mergeOptions(s.optionsParts.map(readOptionsFile));
    s.optionsParts = [];
    if (s.exportParsed) {
      s.exportData = readExport(s.exportParsed, s.optionsMap);
      s.exportParsed = { headers: s.exportParsed.headers, name: s.exportParsed.name, rows: [] };   // the rows are no longer needed: free the memory
      const vendor = s.exportData.products[0]?.vendor || '';
      const idMatch = /-(\d+)-\d+\.csv$/i.exec(s.exportParsed.name);
      s.brand = { id: idMatch ? idMatch[1] : null, vendor, key: slug(vendor) };
    }
    if (s.rangesParsed && s.brand) {   // the ranges file covers every CFS brand: keep only this brand's rows
      const mine = s.rangesParsed.rows.filter(r => (s.brand.id && String(r.iBrandId) === String(s.brand.id)) || r['Brand Name'] === s.brand.vendor);
      s.rangesParsed = { headers: s.rangesParsed.headers, rows: mine, total: s.rangesParsed.rows.length };
    }
    sessions.set(id, s);
    res.json({ sessionId: id, files, brand: s.brand, products: s.exportData?.products.length || 0,
      optionProducts: s.optionsMap.size, hasRanges: !!s.rangesParsed,
      missing: [!s.exportParsed && 'The brand\'s Shopify export is needed', !s.rangesParsed && 'The ranges export is needed for collections'].filter(Boolean) });
  } catch (err) { next(err); }
});

// ── analyse ──
function rangesFor(s) {
  if (!s.rangesParsed) return null;
  const brand = s.brand || {};
  const br = brandRanges(s.rangesParsed, { brandId: brand.id, vendor: brand.vendor });
  const prods = s.result.products.map(p => ({ handle: p.handle, range: s.fields.get(p.handle).range, tags: s.fields.get(p.handle).tags }));
  return { ...rangeCheck(br, prods), skipped: br.skipped };
}

function summarise(s) {
  const r = s.result;
  const rows = r.products.map(p => {
    const f = s.fields.get(p.handle);
    const prices = p.variants.map(v => Number(v.price));
    return {
      handle: p.handle, title: f.title, type: f.type, range: f.range, status: p.status,
      options: p.options.map(o => `${o.name} (${o.values.length})`).join(' × '),
      variants: p.variants.length, priceMin: prices.length ? money(Math.min(...prices)) : '', priceMax: prices.length ? money(Math.max(...prices)) : '',
      photos: f.images.length, fabrics: p.fabrics.length, warnings: [...p.warnings, ...f.warnings],
    };
  });
  // The setup screen: every choice and option name the team can change
  const choices = new Map();
  const optionNames = new Map();
  for (const p of r.products) {
    for (const g of p.groups) for (const c of g.choices) {
      if (!choices.has(c.cfs)) choices.set(c.cfs, { cfs: c.cfs, store: c.store, known: c.known, note: c.note || '', products: 0 });
      choices.get(c.cfs).products++;
    }
    for (const o of p.optionNames || []) {
      if (!optionNames.has(o.key)) optionNames.set(o.key, { key: o.key, name: o.name, choices: o.choices.slice(0, 4), products: 0 });
      optionNames.get(o.key).products++;
    }
  }
  const brand = s.brand || {};
  const ranges = rangesFor(s);
  return {
    brand, stats: r.stats, questions: r.questions.map(q => ({ ...q, products: q.products.length, sampleTitles: q.products.slice(0, 3).map(h => s.fields.get(h)?.title || h) })),
    freeByRule: r.freeByRule, setup: { choices: [...choices.values()], optionNames: [...optionNames.values()] },
    profile: s.profile, rows, ranges,
    fabrics: [...new Set(r.products.flatMap(p => p.fabrics))].length,
    covered: r.products.filter(p => p.coveredByOptionsFile).length,
  };
}

router.post('/analyse', express.json({ limit: '2mb' }), async (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    if (!s.exportData) { const e = new Error('Upload the brand\'s Shopify export first'); e.status = 400; throw e; }
    if (req.body.profile) s.profile = brandSetup.cleanProfile(req.body.profile);
    else if (!s.profileLoaded && s.brand?.key) {
      s.profileLoaded = true;
      try { const saved = await brandSetup.load(req.shopify, s.brand.key); if (saved) s.profile = saved; s.savedSetup = !!saved; } catch (_) { /* not saved yet, or Shopify busy: carry on with an empty setup */ }
    }
    s.result = analyse({ exportData: s.exportData, optionsMap: s.optionsMap, profile: s.profile });
    s.fields = new Map(s.result.products.map(p => [p.handle, buildFields(p.src, p, s.exportParsed.headers)]));
    res.json({ ...summarise(s), savedSetup: !!s.savedSetup });
  } catch (err) { next(err); }
});

router.get('/product', (req, res, next) => {
  try {
    const s = getSession(req.query.sessionId);
    const p = s.result?.products.find(x => x.handle === req.query.handle);
    if (!p) { const e = new Error('Product not found'); e.status = 404; throw e; }
    const f = s.fields.get(p.handle);
    res.json({ handle: p.handle, status: p.status, options: p.options, variants: p.variants, fabrics: p.fabrics, groups: p.groups,
      warnings: [...p.warnings, ...f.warnings], fields: { ...f, body: undefined, bodyLength: f.body.length } });
  } catch (err) { next(err); }
});

const csvCell = v => { const t = String(v ?? ''); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
router.get('/plan.csv', (req, res, next) => {
  try {
    const s = getSession(req.query.sessionId);
    if (!s.result) { const e = new Error('Analyse the files first'); e.status = 400; throw e; }
    const lines = [['Handle', 'Title', 'Type', 'Range', 'Status', 'Option1 Name', 'Option1 Value', 'Option2 Name', 'Option2 Value', 'Option3 Name', 'Option3 Value', 'Variant SKU', 'Variant Price', 'Warnings']];
    for (const p of s.result.products) {
      const f = s.fields.get(p.handle);
      const w = [...p.warnings, ...f.warnings].join(' | ');
      if (!p.variants.length) lines.push([p.handle, f.title, f.type, f.range, p.status, '', '', '', '', '', '', '', '', w]);
      p.variants.forEach((v, i) => {
        const o = Object.entries(v.options);
        const cells = [0, 1, 2].flatMap(n => (o[n] ? [o[n][0], o[n][1]] : ['', '']));
        lines.push([p.handle, i ? '' : f.title, f.type, f.range, p.status, ...cells, v.sku, v.price, i ? '' : w]);
      });
    }
    res.type('text/csv').set('Content-Disposition', `attachment; filename="${s.brand?.key || 'brand'}-import-plan.csv"`).send(lines.map(l => l.map(csvCell).join(',')).join('\n'));
  } catch (err) { next(err); }
});

router.put('/setup', express.json({ limit: '2mb' }), async (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    if (!s.brand?.key) { const e = new Error('The brand is not known yet'); e.status = 400; throw e; }
    const saved = await brandSetup.save(req.shopify, s.brand.key, req.body.profile || s.profile);
    s.profile = saved;
    res.json({ saved: true, brand: s.brand.key });
  } catch (err) {
    if (err.response) { err.message = `Saving the setup failed (HTTP ${err.response.status}): ${JSON.stringify(err.response.data).slice(0, 200)}`; err.status = 502; }
    next(err);
  }
});


// ═════════════ v3: dry run, create, activate, publish, undo ═════════════
const getClient = async () => session.clientFor(await session.accessTokenForJob());
const need = s => { if (!s.result) { const e = new Error('Read the files and answer the size questions first'); e.status = 400; throw e; } };
const FRESH_MS = 60 * 60 * 1000;

async function ensureSwatches(s, names, brand, progress) {
  if (names.length && !s.swatch) {
    progress && progress('Reading swatch photos from the CFS product page');
    // CFS pages differ by product type and its search is fuzzy: try several products (divans first) until one gives the swatches
    const candidates = s.result.products.filter(p => p.fabrics.length).sort((a, b) => b.options.length - a.options.length).slice(0, 8);
    let lastError = 'no product with fabrics';
    for (const cand of candidates) {
      try { s.swatch = await fetchSwatches({ title: s.fields.get(cand.handle).title, brandHandle: slug(brand.vendor), fabricNames: names }); break; }
      catch (err) { lastError = err.message; }
    }
    if (!s.swatch) s.swatch = { swatches: new Map(), missing: names, error: lastError };
  }
}

async function buildFor(s, client, scope, exclude, progress, opts = {}) {
  const { photos = true, swatches = true } = opts;
  need(s);
  const brand = s.brand;
  const names = [...new Set(s.result.products.filter(p => p.status === 'ready').flatMap(p => p.fabrics))];
  if (swatches) await ensureSwatches(s, names, brand, progress);
  // photos: check the links of the products that will be made
  s.photoStatus = s.photoStatus || new Map();
  if (photos) {
    const urls = s.result.products.filter(p => p.status === 'ready').flatMap(p => s.fields.get(p.handle).images);
    progress && progress(`Checking ${new Set(urls).size} photo links`);
    await checkPhotos(urls, { known: s.photoStatus });
  }
  progress && progress('Reading what is already in the store');
  const ranges = rangesFor(s);
  const state = await readStoreState(client, { vendor: brand.vendor, collectionHandles: (ranges?.ranges || []).map(r => r.handle), rangeHandle: slug(brand.vendor) });
  const plan = buildPlan({ brand, result: s.result, fields: s.fields, ranges, state, swatches: s.swatch?.swatches, photoStatus: s.photoStatus, scope, exclude, fabricOverrides: s.profile.fabrics || {} });
  if (s.swatch?.error) plan.problems.push({ level: 'warning', text: `Swatch photos: ${s.swatch.error}` });
  else if (s.swatch?.missing?.length) plan.problems.push({ level: 'warning', text: `${s.swatch.missing.length} fabric names were not found on the CFS page: ${s.swatch.missing.slice(0, 4).join(', ')}${s.swatch.missing.length > 4 ? '…' : ''}` });
  return { plan, state, ranges };
}

function planSummary(plan, state) {
  return { scope: plan.scope, blocked: plan.blocked, problems: plan.problems, counts: plan.counts, generatedAt: plan.generatedAt,
    fabrics: plan.fabrics.map(f => ({ name: f.name, handle: f.handle, family: f.family, sku: f.sku, action: f.action, swatch: !!f.swatchUrl, reason: f.reason })),
    fabricRange: plan.fabricRange, collections: plan.collections.map(c => ({ title: c.title, handle: c.handle, action: c.action, products: c.products })),
    products: plan.products.map(p => ({ handle: p.handle, title: p.title, type: p.type, range: p.range, variants: p.variants, photos: p.photos, badPhotos: p.badPhotos, action: p.action, reason: p.reason || '' })),
    sample: state.sample ? { variants: state.sample.count } : null };
}

// Dry run: reads the store and the CFS page, writes nothing. Runs in the background; poll /job.
router.post('/dryrun', express.json({ limit: '1mb' }), (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    need(s);
    const scope = req.body.scope === 'one-each' ? 'one-each' : 'all';
    const exclude = Array.isArray(req.body.exclude) ? req.body.exclude.map(String) : [];
    const job = jobs.start('dry-run', async j => {
      const { plan, state } = await buildFor(s, await getClient(), scope, exclude, t => j.step(t));
      s.plan = { plan, state, scope, exclude, at: Date.now() };
      return planSummary(plan, state);
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

// Live run: only after a fresh dry run with the same choices. Creates drafts and unpublished collections.
router.post('/run', express.json({ limit: '1mb' }), (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    need(s);
    const scope = req.body.scope === 'one-each' ? 'one-each' : 'all';
    if (!req.body.confirm) { const e = new Error('Confirm the run first'); e.status = 400; throw e; }
    if (!s.plan || s.plan.scope !== scope || Date.now() - s.plan.at > FRESH_MS) { const e = new Error('Do a dry run first (it expires after an hour or when the scope changes)'); e.status = 409; throw e; }
    const exclude = s.plan.exclude;
    const job = jobs.start('create', async j => {
      // read the store again: the plan is built from what exists right now, not from the dry run
      const { plan, state } = await buildFor(s, await getClient(), scope, exclude, t => j.step(t));
      if (plan.blocked) throw new Error(`Stopped: ${plan.problems.filter(x => x.level === 'stop').map(x => x.text).join(' | ')}`);
      const run = undoLog.startRun('import-brand', `${s.brand.vendor}: ${scope === 'one-each' ? 'test of one of each type' : 'all products'}`, s.brand.key);
      j.runId = run.id;
      const out = await executePlan(plan, { getClient, run, state, onStep: t => j.step(t), onProgress: p => j.progress(p), shouldStop: () => j.stopRequested });
      undoLog.save(run);
      s.plan = null;
      return { runId: run.id, ...out };
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

// What "Activate" and "Publish" would touch: drafts and unpublished collections of this brand
router.get('/lifecycle', async (req, res, next) => {
  try {
    const s = getSession(req.query.sessionId);
    const client = req.shopify;
    const ranges = s.rangesParsed ? brandRanges(s.rangesParsed, { brandId: s.brand.id, vendor: s.brand.vendor }).active : [];
    const state = await readStoreState(client, { vendor: s.brand.vendor, collectionHandles: [], rangeHandle: slug(s.brand.vendor) });
    const drafts = await lifecycle.listDrafts(client, s.brand.vendor);
    const unpublished = state.onlineStorePublicationId ? await lifecycle.listUnpublishedCollections(client, ranges.map(r => r.handle), state.onlineStorePublicationId) : [];
    res.json({ drafts: drafts.map(d => ({ id: d.id, title: d.title })), collections: unpublished.map(c => ({ title: c.title, handle: c.handle })), canPublish: !!state.onlineStorePublicationId });
  } catch (err) { next(err); }
});

router.post('/activate', express.json({ limit: '1mb' }), (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    if (!req.body.confirm) { const e = new Error('Confirm first'); e.status = 400; throw e; }
    const job = jobs.start('activate', async j => {
      const client = await getClient();
      const state = await readStoreState(client, { vendor: s.brand.vendor, collectionHandles: [], rangeHandle: slug(s.brand.vendor) });
      let drafts = await lifecycle.listDrafts(client, s.brand.vendor);
      if (Array.isArray(req.body.handles)) { const only = new Set(req.body.handles); drafts = drafts.filter(d => only.has(d.handle)); }
      const run = undoLog.startRun('activate-drafts', `${s.brand.vendor}: activate ${drafts.length} drafts`, s.brand.key);
      j.runId = run.id;
      const out = await lifecycle.activateDrafts({ getClient, vendor: s.brand.vendor, publicationId: state.onlineStorePublicationId, products: drafts, run, onStep: t => j.step(t) });
      undoLog.save(run);
      return { runId: run.id, ...out, total: drafts.length };
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

router.post('/publish-collections', express.json({ limit: '1mb' }), (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    if (!req.body.confirm) { const e = new Error('Confirm first'); e.status = 400; throw e; }
    const job = jobs.start('publish-collections', async j => {
      const client = await getClient();
      const state = await readStoreState(client, { vendor: s.brand.vendor, collectionHandles: [], rangeHandle: slug(s.brand.vendor) });
      if (!state.onlineStorePublicationId) throw new Error('The Online Store sales channel was not found');
      const ranges = s.rangesParsed ? brandRanges(s.rangesParsed, { brandId: s.brand.id, vendor: s.brand.vendor }).active : [];
      const cols = await lifecycle.listUnpublishedCollections(client, ranges.map(r => r.handle), state.onlineStorePublicationId);
      const run = undoLog.startRun('publish-collections', `${s.brand.vendor}: publish ${cols.length} collections`, s.brand.key);
      j.runId = run.id;
      const out = await lifecycle.publishCollections({ getClient, collections: cols, publicationId: state.onlineStorePublicationId, run, onStep: t => j.step(t) });
      undoLog.save(run);
      return { runId: run.id, ...out, total: cols.length };
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

// Fabrics page: swatch, suggested family / colour / group; the team edits and saves (kept per brand with the setup)
router.get('/fabrics', async (req, res, next) => {
  try {
    const s = getSession(req.query.sessionId);
    need(s);
    const names = [...new Set(s.result.products.filter(p => p.status === 'ready').flatMap(p => p.fabrics))];
    await ensureSwatches(s, names, s.brand);
    const family = suggestFamilies(names);
    s.colours = s.colours || new Map();
    const todo = names.filter(n => !s.colours.has(n) && s.swatch?.swatches.get(n));
    let i = 0;
    await Promise.all(Array.from({ length: Math.min(6, todo.length) }, async () => {
      while (i < todo.length) {
        const n = todo[i++];
        try { const r = await axios.get(s.swatch.swatches.get(n), { responseType: 'arraybuffer', timeout: 30000 }); s.colours.set(n, await suggestColour(Buffer.from(r.data))); }
        catch (_) { s.colours.set(n, null); }
      }
    }));
    const saved = s.profile.fabrics || {};
    res.json({ error: s.swatch?.error || null, saved: Object.keys(saved).length,
      fabrics: names.map(n => ({ name: n, swatchUrl: s.swatch?.swatches.get(n) || '', suggested: { family: family.get(n), colour: s.colours.get(n)?.hex || '', colourGroup: s.colours.get(n)?.group || '' }, confirmed: saved[n] || null })),
      groups: ['Greys', 'Neutrals', 'Blues', 'Greens', 'Browns', 'Reds & pinks', 'Purples', 'Blacks'] });
  } catch (err) { next(err); }
});

router.put('/fabrics', express.json({ limit: '1mb' }), async (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    const cleaned = brandSetup.cleanProfile({ fabrics: req.body.fabrics }).fabrics;
    s.profile = { ...s.profile, fabrics: cleaned };
    const saved = await brandSetup.save(req.shopify, s.brand.key, s.profile);
    s.profile = saved;
    s.plan = null;   // the dry run is out of date
    res.json({ saved: Object.keys(saved.fabrics || {}).length });
  } catch (err) { next(err); }
});

// ═════════════ v4: update an existing brand ═════════════
// Compare fresh CFS files with the store. Reads only; /update/apply writes what was ticked.
router.post('/update/preview', express.json({ limit: '1mb' }), (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    need(s);
    const job = jobs.start('update-preview', async j => {
      const client = await getClient();
      const { plan, state, ranges } = await buildFor(s, client, 'all', [], t => j.step(t), { photos: false });
      j.step('Reading the brand\'s products from the store');
      const existing = await readBrandProducts(client, s.brand.vendor, n => j.step(`Read ${n} products from the store`));
      const diff = diffBrand({ brand: s.brand, brandHandle: plan.brandHandle, result: s.result, fields: s.fields, existing, plan, rangeTitles: (ranges?.ranges || []).map(r => r.title) });
      s.update = { plan, state, diff, existing, at: Date.now() };
      return { inStore: existing.length, inCfs: s.result.products.length, unchanged: diff.unchanged, counts: diff.counts, problems: plan.problems,
        changes: diff.changes.map(({ id, kind, handle, title, label, before, after, note, default: d, disabled }) => ({ id, kind, handle, title, label, before, after, note, default: d, disabled: !!disabled })) };
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

// Store check: right after the files are read, what is already in the store and what would be new. Reads only, quick.
router.post('/store-check', express.json({ limit: '1mb' }), (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    need(s);
    if (s.result.stats.needAnswers) { const e = new Error('Answer the size questions first'); e.status = 400; throw e; }
    const job = jobs.start('update-preview', async j => {
      const client = await getClient();
      const { plan, existing, diff, ranges } = await (async () => {
        const b = await buildFor(s, client, 'all', [], t => j.step(t), { photos: false, swatches: false });
        j.step('Reading the brand\'s products from the store');
        const ex = await readBrandProducts(client, s.brand.vendor);
        return { ...b, existing: ex, diff: diffBrand({ brand: s.brand, brandHandle: b.plan.brandHandle, result: s.result, fields: s.fields, existing: ex, plan: b.plan, rangeTitles: (b.ranges?.ranges || []).map(r => r.title) }) };
      })();
      const c = plan.counts, ready = s.result.products.filter(p => p.status === 'ready');
      const existingHandles = new Set(plan.products.filter(p => p.action === 'exists').map(p => p.handle));
      const variantsInCfs = ready.reduce((a, p) => a + p.variants.length, 0);
      const variantsOfExisting = ready.filter(p => existingHandles.has(p.handle)).reduce((a, p) => a + p.variants.length, 0);
      const newVariantsOnExisting = diff.changes.filter(x => x.kind === 'new-variant').length;
      const newVariantsOnNewProducts = variantsInCfs - variantsOfExisting;
      const details = diff.changes.filter(x => !['new-product', 'fabric', 'collection', 'report'].includes(x.kind)).length;
      return {
        products: { inCfs: ready.length, exist: c.productsExist, create: c.productsCreate, notReady: c.productsSkipped },
        variants: { inCfs: variantsInCfs, exist: variantsOfExisting - newVariantsOnExisting, create: newVariantsOnExisting + newVariantsOnNewProducts },
        fabrics: { total: plan.fabrics.length, exist: c.fabricsExist, create: c.fabricsCreate, range: plan.fabricRange ? plan.fabricRange.action : null },
        collections: { total: plan.collections.length, exist: c.collectionsExist, adopt: c.collectionsAdopt, create: c.collectionsCreate },
        differences: details, optionMismatch: diff.changes.filter(x => x.kind === 'report' && /Options differ/.test(x.label)).length,
        nothingToCreate: !c.productsCreate && !c.fabricsCreate && !c.collectionsCreate && !c.collectionsAdopt && !newVariantsOnExisting,
        problems: plan.problems.filter(p => p.level === 'stop') };
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

router.post('/update/apply', express.json({ limit: '2mb' }), (req, res, next) => {
  try {
    const s = getSession(req.body.sessionId);
    if (!req.body.confirm) { const e = new Error('Confirm first'); e.status = 400; throw e; }
    if (!s.update || Date.now() - s.update.at > FRESH_MS) { const e = new Error('Compare with the store first (the comparison expires after an hour)'); e.status = 409; throw e; }
    const selected = new Set((req.body.ids || []).map(String));
    if (!selected.size) { const e = new Error('Nothing is ticked'); e.status = 400; throw e; }
    const u = s.update;
    const job = jobs.start('update', async j => {
      if (u.plan.blocked) throw new Error(`Stopped: ${u.plan.problems.filter(x => x.level === 'stop').map(x => x.text).join(' | ')}`);
      const run = undoLog.startRun('update-brand', `${s.brand.vendor}: update ${selected.size} changes`, s.brand.key);
      j.runId = run.id;
      const out = await applyUpdate({ plan: u.plan, diff: u.diff, selected, getClient, run, state: u.state,
        ctx: { onStep: t => j.step(t), onProgress: p => j.progress(p), shouldStop: () => j.stopRequested, existingTags: new Map(u.existing.map(e => [e.id, e.tags])) } });
      undoLog.save(run);
      s.update = null;
      return { runId: run.id, applied: out.applied, created: out.created?.created || null, failed: out.failed, stopped: out.stopped };
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

router.get('/job', (req, res) => {
  const j = jobs.get(req.query.jobId);
  if (!j) return res.status(404).json({ error: 'Unknown job (the server may have restarted: check the run log on the Runs page)' });
  res.json(jobs.view(j));
});
router.post('/stop', express.json(), (req, res) => { const j = jobs.get(req.body.jobId); if (j) j.stopRequested = true; res.json({ stopping: !!j }); });

// Runs page: list, preview an undo, undo
router.get('/runs', (req, res) => res.json({ runs: undoLog.list() }));
// Put a saved run file back on the server (Render clears its disk when it restarts) so it can be undone
router.post('/run-upload', express.json({ limit: '30mb' }), (req, res, next) => {
  try {
    const r = undoLog.importRun(req.body);
    res.json({ ok: true, id: r.id, label: r.label, changes: r.entries.length, undone: r.entries.filter(e => e.undoneAt).length });
  } catch (err) { err.status = 400; next(err); }
});

router.get('/run-file', (req, res) => { const r = undoLog.load(req.query.runId); if (!r) return res.status(404).json({ error: 'Run not found' }); res.set('Content-Disposition', `attachment; filename="${r.id}.json"`).json(r); });
router.get('/undo-preview', (req, res) => { const r = undoLog.load(req.query.runId); if (!r) return res.status(404).json({ error: 'Run not found' }); res.json(undo.preview(r)); });
router.post('/undo', express.json(), (req, res, next) => {
  try {
    const r = undoLog.load(req.body.runId);
    if (!r) { const e = new Error('Run not found'); e.status = 404; throw e; }
    if (!req.body.confirm) { const e = new Error('Confirm first'); e.status = 400; throw e; }
    const job = jobs.start('undo', async j => ({ runId: r.id, ...(await undo.undoRun(r, { getClient, onStep: t => j.step(t) })) }));
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

module.exports = router;

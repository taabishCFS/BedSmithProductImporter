/**
 * Images tab (mounted at /api/images): update only the photos of products already in the store.
 *   POST /upload   (multipart "files")  read the photo files
 *   POST /preview  { sessionId, vendor? }  compare with the store (reads only)
 *   POST /apply    { sessionId, ids, confirm }  add the ticked photos and put them in order
 * Jobs are polled through GET /api/import/job.
 */
const express = require('express');
const crypto = require('crypto');
const multer = require('multer');
const { readCsv } = require('../lib/cfs/csv');
const { readImageFiles } = require('../lib/images/read');
const { diffImages, photosOf } = require('../lib/images/diff');
const { applyImages } = require('../lib/images/apply');
const { checkPhotos } = require('../lib/create/photos');
const { createGql } = require('../utils/shopifyGql');
const session = require('../lib/session');
const undoLog = require('../utils/undoLog');
const jobs = require('../lib/create/jobs');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024, files: 12 } });
const gql = createGql({ timeout: 90000, retryNetwork: true });
const getClient = async () => session.clientFor(await session.accessTokenForJob());
const FRESH_MS = 60 * 60 * 1000;
const sessions = new Map();
const get = id => { const s = sessions.get(String(id || '')); if (!s) { const e = new Error('These photo files have expired. Upload them again.'); e.status = 404; throw e; } s.touched = Date.now(); return s; };

const Q = `query($q: String!, $after: String) { products(first: 10, after: $after, query: $q) {
  nodes { id handle title vendor variants(first: 1) { nodes { sku } }
    media(first: 100) { nodes { id ... on MediaImage { image { url } } } pageInfo { hasNextPage } } }
  pageInfo { hasNextPage endCursor } } }`;

async function readStoreMedia(client, vendor, onProgress) {
  const out = []; let after = null;
  for (let i = 0; i < 200; i++) {
    const d = await gql(client, Q, { q: `vendor:'${vendor.replace(/'/g, "\\'")}'`, after });
    for (const n of d.products.nodes) {
      if (n.media.pageInfo.hasNextPage) throw new Error(`${n.title} has more than 100 photos: the Images tab cannot handle it`);
      out.push({ id: n.id, handle: n.handle, title: n.title, vendor: n.vendor, variants: n.variants.nodes, media: n.media.nodes.map(m => ({ id: m.id, url: m.image?.url || null })) });
    }
    onProgress && onProgress(out.length);
    if (!d.products.pageInfo.hasNextPage) break;
    after = d.products.pageInfo.endCursor;
  }
  return out;
}

// Brands in the store, for the brand drop-down
router.get('/vendors', async (req, res, next) => {
  try {
    const d = await gql(await getClient(), `{ productVendors(first: 250) { edges { node } } }`);
    res.json({ vendors: d.productVendors.edges.map(e => e.node).filter(Boolean).sort() });
  } catch (err) { next(err); }
});

router.post('/upload', upload.array('files', 12), (req, res, next) => {
  try {
    if (!req.files?.length) { const e = new Error('No files were sent'); e.status = 400; throw e; }
    for (const [k, s] of sessions) if (Date.now() - s.touched > 2 * 3600e3) sessions.delete(k);
    while (sessions.size > 1) sessions.delete(sessions.keys().next().value);
    const files = [];
    for (const f of req.files) { try { files.push({ name: f.originalname, parsed: readCsv(f.buffer) }); } catch (err) { files.push({ name: f.originalname, parsed: { headers: [], rows: [] } }); } }
    const { byPid, files: info } = readImageFiles(files);
    const vendors = {}; for (const e of byPid.values()) if (e.vendor) vendors[e.vendor] = (vendors[e.vendor] || 0) + 1;
    const vendor = Object.entries(vendors).sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    const id = crypto.randomBytes(8).toString('hex');
    sessions.set(id, { id, touched: Date.now(), byPid, info, vendor, diff: null });
    const withLinks = [...byPid.values()].filter(e => e.main || e.gallery.length).length;
    const namesOnly = [...byPid.values()].filter(e => e.names.length && !e.main && !e.gallery.length).length;
    const withGallery = [...byPid.values()].filter(e => e.gallery.length).length;
    res.json({ sessionId: id, files: info, vendor, products: byPid.size, withLinks, withGallery, namesOnly });
  } catch (err) { next(err); }
});

const csvCell = v => { const t = String(v == null ? '' : v); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
const hashOf = (ids, replace) => crypto.createHash('sha1').update(JSON.stringify([[...ids].sort(), !!replace])).digest('hex');

router.post('/preview', express.json({ limit: '1mb' }), (req, res, next) => {
  try {
    const s = get(req.body.sessionId);
    const vendors = [...new Set((req.body.vendors || []).map(v => String(v).trim()).filter(Boolean))];
    if (!vendors.length) { const e = new Error('Choose at least one brand'); e.status = 400; throw e; }
    s.vendors = vendors;
    const job = jobs.start('update-preview', async j => {
      const client = await getClient();
      const products = [];
      for (const v of vendors) {
        j.step(`Reading ${v}'s photos from the store`);
        const list = await readStoreMedia(client, v, n => j.step(`${v}: read ${n} products`));
        products.push(...list);
      }
      if (!products.length) throw new Error(`No products were found in the store for: ${vendors.join(', ')}`);
      const diff = diffImages({ byPid: s.byPid, products });
      const urls = diff.changes.flatMap(c => c.add);
      j.step(`Checking ${new Set(urls).size} new photo links`);
      const status = await checkPhotos(urls, { known: s.status = s.status || new Map() });
      const broken = [];
      for (const c of diff.changes) {
        const bad = c.add.filter(u => status.get(u) === false);
        if (bad.length) { broken.push({ title: c.title, vendor: c.vendor, urls: bad }); c.add = c.add.filter(u => !bad.includes(u)); c.want = c.want.filter(u => !bad.includes(u)); }
      }
      diff.changes = diff.changes.filter(c => c.add.length || c.reorder || c.detachIds.length);
      s.diff = { ...diff, at: Date.now() };
      s.dryKey = null; s.lastLog = null;
      const brands = vendors.map(v => {
        const inStore = products.filter(p => p.vendor === v).length;
        const update = diff.changes.filter(c => c.vendor === v).length;
        const same = diff.upToDate.filter(x => x.vendor === v).length;
        const none = diff.noPhotosInFiles.filter(x => x.vendor === v).length;
        const mine = diff.changes.filter(c => c.vendor === v);
        return { vendor: v, inStore, update, same, none, uploads: mine.reduce((a, c) => a + c.add.length, 0), reused: mine.reduce((a, c) => a + (c.want.length - c.add.length), 0), detach: mine.reduce((a, c) => a + c.detachIds.length, 0) };
      });
      return { brands, inStore: products.length, update: diff.changes.length, same: diff.upToDate.length, none: diff.noPhotosInFiles.length, mismatched: diff.mismatched.slice(0, 20), broken,
        changes: diff.changes.map(c => ({ id: c.id, vendor: c.vendor, title: c.title, handle: c.handle, label: c.label, add: c.add.length, reuse: c.want.length - c.add.length, detach: c.detachIds.length, have: c.haveCount, want: c.want.length, mainChange: c.mainChange, photos: photosOf(c) })) };
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

// dry: runs the same steps but writes nothing and keeps a log; a live run needs a dry run of the same ticks first
router.post('/apply', express.json({ limit: '1mb' }), (req, res, next) => {
  try {
    const s = get(req.body.sessionId);
    const dry = !!req.body.dry, replace = !!req.body.replace;
    if (!s.diff || Date.now() - s.diff.at > FRESH_MS) { const e = new Error('Compare with the store first (it expires after an hour)'); e.status = 409; throw e; }
    const selected = new Set((req.body.ids || []).map(String));
    if (!selected.size) { const e = new Error('Nothing is ticked'); e.status = 400; throw e; }
    const key = hashOf(selected, replace);
    if (!dry) {
      if (!req.body.confirm) { const e = new Error('Confirm first'); e.status = 400; throw e; }
      if (s.dryKey !== key || Date.now() - s.dryAt > FRESH_MS) { const e = new Error('Do a dry run first with the same ticks (it expires after an hour or when anything changes)'); e.status = 409; throw e; }
    }
    const d = s.diff;
    const brandKey = (s.vendors || []).join('-').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    const job = jobs.start(dry ? 'dry-run' : 'images', async j => {
      const run = dry ? null : undoLog.startRun('update-images', `${(s.vendors || []).join(', ')}: photos on ${selected.size} products`, brandKey);
      if (run) j.runId = run.id;
      const out = await applyImages({ diff: d, selected, getClient, run, replace, dry, ctx: { onStep: t => j.step(t), onProgress: p => j.progress(p), shouldStop: () => j.stopRequested } });
      if (run) undoLog.save(run);
      s.lastLog = out.log;
      if (dry) { s.dryKey = key; s.dryAt = Date.now(); } else { s.diff = null; s.dryKey = null; }
      return { dry, runId: run ? run.id : null, applied: out.applied, added: out.added, detached: out.detached, failed: out.failed, stopped: out.stopped };
    });
    res.json({ jobId: job.id });
  } catch (err) { next(err); }
});

// The log of the last dry run or live run, as a CSV that Excel opens
router.get('/log.csv', (req, res, next) => {
  try {
    const s = get(req.query.sessionId);
    if (!s.lastLog) { const e = new Error('There is no run to download yet'); e.status = 404; throw e; }
    const cols = [['time', 'Time'], ['mode', 'Dry run or live'], ['brand', 'Brand'], ['product', 'Product'], ['handle', 'Handle'], ['cfsId', 'CFS product ID'], ['action', 'Action'], ['photo', 'Photo'], ['result', 'Result']];
    const lines = [cols.map(c => c[1]).join(',')].concat(s.lastLog.map(r => cols.map(c => csvCell(r[c[0]])).join(',')));
    res.type('text/csv').send('\uFEFF' + lines.join('\r\n'));
  } catch (err) { next(err); }
});

module.exports = router;

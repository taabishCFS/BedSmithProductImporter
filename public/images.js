/* Images tab: read the photo files, compare with the store, add the ticked photos */
(function () {
  const $ = id => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (k === 'on') for (const [e, f] of Object.entries(v)) el.addEventListener(e, f); else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v); }
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
    return el;
  }
  const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
  const added = [];
  let sessionId = null, data = null;
  const boxes = new Map();

  function setStatus(kind, text) {
    const el = $('img-status');
    if (!kind) { el.hidden = true; return; }
    el.hidden = false; el.className = `status ${kind === 'busy' || kind === 'busy-ok' ? '' : kind}`; clear(el);
    if (kind === 'busy') el.append(h('span', { class: 'spin' }));
    el.append(h('span', {}, text));
  }

  function renderFiles(files) {
    const box = clear($('img-files-list'));
    for (const f of files) {
      const used = f.kind !== 'unknown';
      box.append(h('div', { class: `file ${used ? '' : 'pending'}` }, h('span', {}, h('b', {}, f.name), h('div', { class: 'muted' }, `${f.label} · ${f.rows.toLocaleString()} rows`)),
        h('s-button', { on: { click: () => { const i = added.findIndex(a => a.name === f.name); if (i >= 0) added.splice(i, 1); upload(); } } }, '✕')));
    }
  }

  async function upload() {
    if (!added.length) { clear($('img-files-list')); $('img-brand').hidden = true; setStatus(null); return; }
    setStatus('busy', `Reading ${added.map(f => f.name).join(', ')}…`);
    const fd = new FormData(); for (const f of added) fd.append('files', f);
    try {
      const r = await api('/api/images/upload', { method: 'POST', body: fd });
      sessionId = r.sessionId; renderFiles(r.files);
      $('img-brand').hidden = false;
      await showVendors(r.vendor ? [r.vendor] : []);
      const extra = r.namesOnly ? ` ${plural(r.namesOnly, 'product')} only have photo file names (no web addresses), so their photos cannot be added from these files.` : '';
      const noGal = r.withLinks && !r.withGallery ? ' No gallery photo links yet: add the Shopify export (or a gallery feed with full links) to update the gallery photos. Only the main photos can be updated from these files.' : '';
      setStatus(r.withLinks ? 'ok' : 'bad', r.withLinks ? `✓ ${plural(r.withLinks, 'product')} with photo links found (${plural(r.withGallery, 'product')} with gallery photos).${noGal}${extra}` : `No photo links found.${extra} Add the Shopify export, the CFS Products file or a gallery feed with full links.`);

    } catch (e) { setStatus('bad', `Upload failed: ${e.message}`); }
  }
  let vendorList = null;
  async function showVendors(fromFiles) {
    if (!vendorList) { try { vendorList = (await api('/api/images/vendors')).vendors; } catch (e) { vendorList = []; } }
    const box = clear($('img-vendors'));
    const keep = new Set([...box.querySelectorAll('input:checked')].map(i => i.value));
    const names = [...new Set([...vendorList, ...fromFiles])].sort();
    for (const v of names) {
      const cb = h('input', { type: 'checkbox', value: v }); cb.checked = keep.has(v) || fromFiles.includes(v);
      box.append(h('label', { class: 'chip' }, cb, ' ', v));
    }
    $('img-vendor-note').textContent = fromFiles.length ? `Brand taken from the files: ${fromFiles.join(', ')}. You can tick more.` : 'The gallery feed covers every CFS brand, so tick the brands in your store to update.';
  }
  function addFiles(list) {
    for (const f of list) if (!added.some(a => a.name === f.name && a.size === f.size)) added.push(f);
    return upload();
  }

  async function poll(jobId, label) {
    const panel = $('img-job'); panel.hidden = false;
    for (;;) {
      const j = await api(`/api/import/job?jobId=${jobId}`);
      const pr = j.progress;
      clear(panel).append(h('div', { class: 'q' }, h('b', {}, `${label}${j.done ? (j.error ? ': stopped with an error' : ': finished') : '…'}`),
        pr ? h('div', {}, h('progress', { max: pr.total, value: pr.done, style: 'width:100%' }), h('span', { class: 'muted' }, `${pr.done} of ${pr.total}`)) : null,
        ...j.steps.slice(-2).map(t => h('div', { class: 'muted' }, t)),
        !j.done ? h('s-button', { tone: 'critical', on: { click: () => api('/api/import/stop', { method: 'POST', body: JSON.stringify({ jobId }) }) } }, 'Stop') : null,
        j.error ? h('p', { class: 'warnlist' }, j.error) : null));
      if (j.done) return j;
      await new Promise(r => setTimeout(r, 1500));
    }
  }

  async function compare() {
    const vendors = [...$('img-vendors').querySelectorAll('input:checked')].map(i => i.value);
    if (!vendors.length) { showError('Tick at least one brand first'); return; }
    clear($('img-result')); $('img-confirm').hidden = true;
    try {
      const { jobId } = await api('/api/images/preview', { method: 'POST', body: JSON.stringify({ sessionId, vendors }) });
      const j = await poll(jobId, 'Comparing');
      if (j.result) { $('img-job').hidden = true; data = j.result; render(); }
    } catch (e) { showError(e.message); }
  }

  // ── results: summary per brand, then every product with a tick box, grouped by brand ──
  const vBoxes = new Map();   // vendor -> its "tick all" box
  let dryDone = false, lastRunId = null;

  function selected() { return [...boxes].filter(([, b]) => b.checked).map(([id]) => id); }
  function replaceOn() { return $('img-replace') ? $('img-replace').checked : true; }

  function count() {
    const ids = selected(), sel = data.changes.filter(c => ids.includes(c.id));
    const add = sel.reduce((a, c) => a + c.add, 0), old = replaceOn() ? sel.reduce((a, c) => a + c.detach, 0) : 0;
    const reuse = sel.reduce((a, c) => a + c.reuse, 0);
    $('img-sel').textContent = `${plural(ids.length, 'product')} ticked: ${add} new upload${add === 1 ? '' : 's'}, ${reuse} reused${replaceOn() ? `, ${old} to take off` : ''}.`;
    $('img-dry').disabled = !ids.length;
    $('img-apply').disabled = !ids.length || !dryDone;
    for (const [v, all] of vBoxes) { const mine = data.changes.filter(c => c.vendor === v); const n = mine.filter(c => boxes.get(c.id).checked).length; all.checked = n === mine.length && n > 0; all.indeterminate = n > 0 && n < mine.length; }
    $('img-all').checked = ids.length === data.changes.length;
  }
  function changed() { dryDone = false; $('img-dry-note').textContent = ''; count(); }

  // one line per photo, like the variant sync tool: REUSE (already there), UPLOAD (new), DETACH (old, taken off)
  const BADGE = { reuse: ['REUSE', '#1a7f37'], upload: ['UPLOAD', '#005bd3'], detach: ['TAKE OFF', '#b42318'] };
  function photoList(c) {
    return h('div', {}, ...c.photos.map((p, i) => { const [t, col] = BADGE[p.action];
      return h('div', { style: 'display:flex;align-items:center;gap:10px;margin:3px 0' },
        h('span', { style: `color:${col};font-weight:600;min-width:64px;font-size:12px` }, t),
        p.url ? h('img', { src: p.url, loading: 'lazy', style: 'width:44px;height:44px;object-fit:cover;border-radius:4px;border:1px solid #ddd' }) : null,
        h('span', { class: 'muted' }, p.action === 'detach' ? 'old photo' : `position ${i + 1}${i === 0 ? ' (main photo)' : ''}`)); }));
  }

  function render() {
    const d = data, box = clear($('img-result'));
    boxes.clear(); vBoxes.clear(); dryDone = false; lastRunId = null;
    box.append(h('div', { class: `status ${d.update ? '' : 'ok'}` }, h('span', {}, d.update
      ? `${plural(d.inStore, 'product')} checked: ${d.update} will be updated (${d.brands.reduce((a, b) => a + b.uploads, 0)} new uploads, ${d.brands.reduce((a, b) => a + b.reused, 0)} photos reused, ${d.brands.reduce((a, b) => a + b.detach, 0)} old photos to take off), ${d.same} will not change${d.none ? `, ${d.none} have no photos in the files and are left alone` : ''}.`
      : `✓ ${plural(d.inStore, 'product')} checked: all of them already have their photos. Nothing to update.`)));
    box.append(h('table', { class: 'grid' }, h('tr', {}, h('th', {}, 'Brand'), h('th', {}, 'Products in the store'), h('th', {}, 'Will be updated'), h('th', {}, 'Will not change'), h('th', {}, 'New uploads'), h('th', {}, 'Reused'), h('th', {}, 'Old photos off'), h('th', {}, 'Not in the files')),
      ...d.brands.map(b => h('tr', {}, h('td', {}, h('b', {}, b.vendor)), h('td', {}, b.inStore), h('td', {}, b.update ? h('b', {}, b.update) : 0), h('td', {}, b.same), h('td', {}, b.uploads), h('td', {}, b.reused), h('td', {}, b.detach), h('td', {}, b.none)))));
    if (d.mismatched.length) box.append(h('p', { class: 'warnlist' }, `The gallery file lists a different number of photos than the links for: ${d.mismatched.map(m => `${m.title} (${m.listed} listed, ${m.links} links)`).join('; ')}`));
    if (d.broken.length) box.append(h('p', { class: 'warnlist' }, `These photo links do not load and are skipped: ${d.broken.map(b => `${b.title} (${b.urls.length})`).join('; ')}`));
    if (!d.update) return;

    const all = h('input', { type: 'checkbox', id: 'img-all' }); all.checked = true;
    all.addEventListener('change', () => { for (const b of boxes.values()) b.checked = all.checked; changed(); });
    box.append(h('p', {}, h('label', {}, all, ' ', h('b', {}, 'Tick all products'))));
    for (const b of d.brands.filter(x => x.update)) {
      const mine = d.changes.filter(c => c.vendor === b.vendor);
      const vAll = h('input', { type: 'checkbox' }); vAll.checked = true; vBoxes.set(b.vendor, vAll);
      vAll.addEventListener('change', () => { for (const c of mine) boxes.get(c.id).checked = vAll.checked; changed(); });
      box.append(h('details', { open: true }, h('summary', {}, vAll, ' ', h('b', {}, b.vendor), h('span', { class: 'muted' }, `  ${b.update} to update, ${b.same} will not change`)),
        h('div', { class: 'scroll' }, h('table', { class: 'grid' },
          h('tr', {}, h('th', {}, ''), h('th', {}, 'Brand'), h('th', {}, 'Product'), h('th', {}, 'New uploads'), h('th', {}, 'Reused'), h('th', {}, 'Taken off'), h('th', {}, 'Photos now → after')),
          ...mine.flatMap(c => { const cb = h('input', { type: 'checkbox' }); cb.checked = true; cb.addEventListener('change', changed); boxes.set(c.id, cb);
            const detail = h('tr', { hidden: true }, h('td', {}), h('td', { colspan: 6 }, photoList(c)));
            const toggle = h('a', { href: '#', on: { click: e => { e.preventDefault(); detail.hidden = !detail.hidden; toggle.textContent = detail.hidden ? 'Show photos' : 'Hide photos'; } } }, 'Show photos');
            return [h('tr', {}, h('td', {}, cb), h('td', {}, c.vendor), h('td', {}, c.title, h('div', { class: 'muted' }, c.label, ' · ', toggle)),
              h('td', {}, c.add ? h('b', {}, c.add) : 0), h('td', {}, c.reuse), h('td', {}, c.detach), h('td', {}, `${c.have} → ${c.have + c.add}`)), detail]; })))));
    }
    const rep = h('input', { type: 'checkbox', id: 'img-replace' }); rep.checked = true; rep.addEventListener('change', changed);
    box.append(h('p', {}, h('label', {}, rep, ' Also take the old photos off the products (they are detached, not deleted, and Undo puts them back)')));
    box.append(h('p', { id: 'img-sel', class: 'muted' }, ''));
    box.append(h('div', { class: 'row' },
      h('s-button', { id: 'img-dry', on: { click: () => run(true) } }, 'Dry run (changes nothing)'),
      h('s-button', { id: 'img-apply', variant: 'primary', on: { click: askConfirm } }, 'Update the ticked products…'),
      h('s-button', { id: 'img-log', hidden: true, on: { click: downloadLog } }, 'Download the log (Excel)')));
    box.append(h('p', { id: 'img-dry-note', class: 'muted' }, 'First do a dry run: it shows and logs exactly what would happen. The update button works after a dry run of the same ticks.'));
    box.append(h('div', { id: 'img-done' }));
    count();
  }

  async function downloadLog() {
    const token = await shopify.idToken();
    const res = await fetch(`/api/images/log.csv?sessionId=${sessionId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return showError('There is no log to download yet.');
    const a = h('a', { href: URL.createObjectURL(await res.blob()), download: `photo-update-log-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv` });
    document.body.append(a); a.click(); a.remove();
  }

  async function run(dry) {
    const ids = selected();
    $('img-confirm').hidden = true;
    try {
      const { jobId } = await api('/api/images/apply', { method: 'POST', body: JSON.stringify({ sessionId, ids, replace: replaceOn(), dry, confirm: !dry }) });
      const j = await poll(jobId, dry ? 'Dry run' : 'Updating photos');
      if (!j.result) return;
      const r = j.result, done = clear($('img-done'));
      $('img-log').hidden = false;
      if (dry) {
        dryDone = true; count();
        $('img-dry-note').textContent = '';
        done.append(h('div', { class: 'status ok' }, h('span', {}, `Dry run finished, nothing was changed: ${plural(r.applied, 'product')} would get ${plural(r.added, 'photo')}${r.detached ? ` and have ${plural(r.detached, 'old photo')} taken off` : ''}. Download the log to check every photo, then press "Update the ticked products…".`)));
      } else {
        lastRunId = r.runId; dryDone = false; count();
        done.append(h('div', { class: `status ${r.failed.length ? 'bad' : 'ok'}` }, h('span', {}, `${r.stopped ? 'Stopped early. ' : ''}Done: ${plural(r.added, 'photo')} added to ${plural(r.applied, 'product')}${r.detached ? `, ${plural(r.detached, 'old photo')} taken off` : ''}${r.failed.length ? `, ${plural(r.failed.length, 'product')} failed` : ''}.`)));
        if (r.failed.length) done.append(h('ul', { class: 'warnlist' }, ...r.failed.map(f => h('li', {}, `${f.what}: ${f.message}`))));
        if (r.runId) downloadRunFile(r.runId).then(f => { done.append(h('p', { class: f ? 'muted' : 'warnlist' }, f ? `The undo file ${f} was saved to your computer. Keep it: you can upload it on the Runs page later to undo this run, even after the server restarts.` : 'The undo file could not be downloaded: use "Download undo file" on the Runs page.')); });
        if (r.runId) done.append(h('div', { class: 'row' }, h('s-button', { tone: 'critical', on: { click: () => askUndo(r.runId) } }, 'Undo this run…'), h('a', { href: '/runs' }, 'All runs')));
      }
    } catch (e) { showError(e.message); }
  }

  function askConfirm() {
    const ids = selected(), sel = data.changes.filter(c => ids.includes(c.id));
    const total = sel.reduce((a, c) => a + c.add, 0), old = replaceOn() ? sel.reduce((a, c) => a + c.detach, 0) : 0;
    const box = clear($('img-confirm')); box.hidden = false;
    box.append(h('p', {}, h('b', {}, `Add ${plural(total, 'photo')} to ${plural(ids.length, 'product')}? `), old ? `${plural(old, 'old photo')} will be taken off the products (kept in Shopify Files, not deleted). ` : 'No photo is taken off. ', 'You can undo this run.'),
      h('div', { class: 'row' }, h('s-button', { variant: 'primary', on: { click: () => run(false) } }, 'Yes, update the photos'), h('s-button', { on: { click: () => { box.hidden = true; } } }, 'Cancel')));
    box.scrollIntoView({ block: 'center' });
  }

  async function askUndo(runId) {
    const p = await api(`/api/import/undo-preview?runId=${runId}`);
    const box = clear($('img-confirm')); box.hidden = false;
    box.append(h('p', {}, h('b', {}, 'Undo this photo update? '), 'This will: ', p.kinds.join('; '), '.'),
      h('div', { class: 'row' }, h('s-button', { tone: 'critical', variant: 'primary', on: { click: () => doUndo(runId) } }, 'Yes, undo it'), h('s-button', { on: { click: () => { box.hidden = true; } } }, 'Cancel')));
    box.scrollIntoView({ block: 'center' });
  }
  async function doUndo(runId) {
    $('img-confirm').hidden = true;
    try {
      const { jobId } = await api('/api/import/undo', { method: 'POST', body: JSON.stringify({ runId, confirm: true }) });
      const j = await poll(jobId, 'Undoing');
      if (j.result) clear($('img-done')).append(h('div', { class: `status ${j.result.failed?.length ? 'bad' : 'ok'}` }, h('span', {}, `Undone: ${j.result.undone} step${j.result.undone === 1 ? '' : 's'}${j.result.failed?.length ? `, ${j.result.failed.length} failed: ${j.result.failed.slice(0, 3).join('; ')}` : ''}.`)));
    } catch (e) { showError(e.message); }
  }

  $('img-choose').addEventListener('click', () => $('img-files').click());
  $('img-files').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
  $('img-compare').addEventListener('click', compare);
  const drop = $('img-drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles([...e.dataTransfer.files]));
})();

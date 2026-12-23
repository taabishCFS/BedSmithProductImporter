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
      if (r.vendor) $('img-vendor').value = r.vendor;
      const extra = r.namesOnly ? ` ${plural(r.namesOnly, 'product')} only have photo file names (no web addresses), so their photos cannot be added from these files.` : '';
      const noGal = r.withLinks && !r.withGallery ? ' No gallery photo links yet: add the Shopify export (or a gallery feed with full links) to update the gallery photos. Only the main photos can be updated from these files.' : '';
      setStatus(r.withLinks ? 'ok' : 'bad', r.withLinks ? `✓ ${plural(r.withLinks, 'product')} with photo links found (${plural(r.withGallery, 'product')} with gallery photos).${noGal}${extra}` : `No photo links found.${extra} Add the Shopify export, the CFS Products file or a gallery feed with full links.`);

    } catch (e) { setStatus('bad', `Upload failed: ${e.message}`); }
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
    clear($('img-result')); $('img-confirm').hidden = true;
    try {
      const { jobId } = await api('/api/images/preview', { method: 'POST', body: JSON.stringify({ sessionId, vendor: $('img-vendor').value }) });
      const j = await poll(jobId, 'Comparing');
      if (j.result) { $('img-job').hidden = true; data = j.result; render(); }
    } catch (e) { showError(e.message); }
  }

  function count() { const n = [...boxes.values()].filter(b => b.checked).length; $('img-apply') && ($('img-apply').textContent = `Update photos on ${plural(n, 'product')}…`, $('img-apply').disabled = !n); }

  function render() {
    const d = data, box = clear($('img-result'));
    box.append(h('p', {}, `${plural(d.inStore, 'product')} in the store. ${d.upToDate} already have all their photos, ${plural(d.changes.length, 'product')} need photos.`));
    if (d.noPhotosInFiles) box.append(h('p', { class: 'muted' }, `${plural(d.noPhotosInFiles, 'store product')} ${d.noPhotosInFiles === 1 ? 'has' : 'have'} no photo links in the files, so they are left alone.`));
    if (d.notInStore) box.append(h('p', { class: 'muted' }, `${plural(d.notInStore, 'product')} in the files ${d.notInStore === 1 ? 'is' : 'are'} not in the store (the Images tab never creates products).`));
    if (d.mismatched.length) box.append(h('p', { class: 'warnlist' }, `The gallery file lists a different number of photos than the links for: ${d.mismatched.map(m => `${m.title} (${m.listed} listed, ${m.links} links)`).join('; ')}`));
    if (d.broken.length) box.append(h('p', { class: 'warnlist' }, `These photo links do not load and are skipped: ${d.broken.map(b => `${b.title} (${b.urls.length})`).join('; ')}`));
    if (!d.changes.length) { box.append(h('p', {}, h('b', {}, 'Every product already has its photos.'))); return; }
    boxes.clear();
    const all = h('input', { type: 'checkbox' }); all.checked = true;
    all.addEventListener('change', () => { for (const b of boxes.values()) b.checked = all.checked; count(); });
    box.append(h('div', { class: 'scroll' }, h('table', { class: 'grid' },
      h('tr', {}, h('th', {}, all), h('th', {}, 'Product'), h('th', {}, 'Change'), h('th', {}, 'Photos now → after')),
      ...d.changes.map(c => { const cb = h('input', { type: 'checkbox' }); cb.checked = true; cb.addEventListener('change', count); boxes.set(c.id, cb);
        return h('tr', {}, h('td', {}, cb), h('td', {}, c.title), h('td', {}, c.label), h('td', {}, `${c.have} → ${c.have + c.add}${c.detach ? ` (old photos: ${c.detach} to take off)` : ''}`)); }))));
    const rep = h('input', { type: 'checkbox', id: 'img-replace' }); rep.checked = true; rep.addEventListener('change', count);
    box.append(h('p', {}, h('label', {}, rep, ' Also take the old photos off the products (they are detached, not deleted, and Undo puts them back)')));
    box.append(h('div', { class: 'row' }, h('s-button', { id: 'img-apply', variant: 'primary', on: { click: askConfirm } }, '')));
    count();
  }

  function askConfirm() {
    const ids = [...boxes].filter(([, b]) => b.checked).map(([id]) => id);
    const sel = data.changes.filter(c => ids.includes(c.id)), total = sel.reduce((a, c) => a + c.add, 0);
    const replace = $('img-replace') && $('img-replace').checked, old = replace ? sel.reduce((a, c) => a + c.detach, 0) : 0;
    const box = clear($('img-confirm')); box.hidden = false;
    box.append(h('p', {}, h('b', {}, `Add ${plural(total, 'photo')} to ${plural(ids.length, 'product')}? `), old ? `${plural(old, 'old photo')} will be taken off the products (kept in Shopify Files, not deleted). ` : 'No photo is taken off. ', 'You can undo this from the Runs page.'),
      h('div', { class: 'row' }, h('s-button', { variant: 'primary', on: { click: () => apply(ids, replace) } }, 'Yes, add the photos'), h('s-button', { on: { click: () => { box.hidden = true; } } }, 'Cancel')));
    box.scrollIntoView({ block: 'center' });
  }

  async function apply(ids, replace) {
    $('img-confirm').hidden = true;
    try {
      const { jobId } = await api('/api/images/apply', { method: 'POST', body: JSON.stringify({ sessionId, ids, replace: !!replace, confirm: true }) });
      const j = await poll(jobId, 'Adding photos');
      const box = clear($('img-result'));
      if (j.result) {
        box.append(h('p', {}, h('b', {}, `Done: ${plural(j.result.added, 'photo')} added to ${plural(j.result.applied, 'product')}${j.result.detached ? `, ${plural(j.result.detached, 'old photo')} taken off` : ''}.`), j.result.stopped ? ' (stopped early)' : '', ' ', h('a', { href: '/runs' }, 'Undo from the Runs page')));
        if (j.result.failed.length) box.append(h('ul', { class: 'warnlist' }, ...j.result.failed.map(f => h('li', {}, `${f.what}: ${f.message}`))));
      }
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

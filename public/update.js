/* Update page: compare fresh CFS files with the store, tick the changes to apply */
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
  const KINDS = [['new-product', 'New products (created as drafts)'], ['price', 'Price changes'], ['new-variant', 'New variants'], ['sku', 'SKU changes'], ['field', 'Title, description, SEO and type'],
    ['tags', 'Tags'], ['metafield', 'Details (key points, materials, delivery, measurements…)'], ['fabric', 'New fabrics'], ['collection', 'Collections'], ['dropped', 'No longer in CFS (would become drafts)'], ['report', 'For you to check by hand (not applied)']];
  const sessionId = sessionStorage.getItem('bedsmith.session');
  let data = null;
  const boxes = new Map();

  if (!sessionId) $('up-note').textContent = 'Read the brand\'s files on the Import brand page first.';

  async function poll(jobId, label) {
    const panel = $('up-job'); panel.hidden = false;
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
    clear($('up-result')); $('up-confirm').hidden = true;
    const { jobId } = await api('/api/import/update/preview', { method: 'POST', body: JSON.stringify({ sessionId }) });
    const j = await poll(jobId, 'Comparing');
    if (j.result) { $('up-job').hidden = true; data = j.result; render(); }
  }

  function render() {
    const d = data, box = clear($('up-result'));
    boxes.clear();
    box.append(h('p', {}, `${plural(d.inStore, 'product')} in the store, ${plural(d.inCfs, 'product')} in CFS. ${d.unchanged} unchanged, ${plural(d.changes.filter(c => c.kind !== 'report').length, 'change')} found.`));
    if (d.problems.some(p => p.level === 'stop')) box.append(h('ul', { class: 'warnlist' }, ...d.problems.filter(p => p.level === 'stop').map(p => h('li', {}, `STOP: ${p.text}`))));
    if (!d.changes.length) { box.append(h('p', {}, h('b', {}, 'The store already matches CFS.'))); return; }
    for (const [kind, title] of KINDS) {
      const list = d.changes.filter(c => c.kind === kind);
      if (!list.length) continue;
      const applicable = list.filter(c => !c.disabled);
      const all = h('input', { type: 'checkbox' });
      all.checked = applicable.length > 0 && applicable.every(c => c.default);
      all.addEventListener('change', () => { for (const c of applicable) boxes.get(c.id).checked = all.checked; count(); });
      box.append(h('details', { open: list.length <= 12 }, h('summary', {}, applicable.length ? all : null, ' ', h('b', {}, `${title}: ${list.length}`)),
        h('div', { class: 'scroll' }, h('table', { class: 'grid' }, h('tr', {}, h('th', {}, ''), h('th', {}, 'Product'), h('th', {}, 'Change'), h('th', {}, 'Now in store'), h('th', {}, 'From CFS')),
          ...list.map(c => {
            const cb = h('input', { type: 'checkbox', disabled: c.disabled });
            cb.checked = !!c.default && !c.disabled; cb.addEventListener('change', count); boxes.set(c.id, cb);
            return h('tr', {}, h('td', {}, c.disabled ? '' : cb), h('td', {}, c.title), h('td', {}, c.label, c.note ? h('div', { class: 'muted' }, c.note) : null), h('td', {}, c.before), h('td', {}, c.after));
          })))));
    }
    box.append(h('div', { class: 'row' }, h('s-button', { id: 'btn-apply', variant: 'primary', on: { click: ask } }, 'Apply ticked changes…'), h('span', { id: 'up-count', class: 'muted' })));
    count();
  }

  const ticked = () => [...boxes].filter(([, cb]) => cb.checked).map(([id]) => id);
  function count() { const n = ticked().length; const el = $('up-count'); if (el) el.textContent = `${plural(n, 'change')} ticked`; }

  function ask() {
    const ids = ticked(), box = clear($('up-confirm'));
    if (!ids.length) { showError('Nothing is ticked.'); return; }
    box.hidden = false;
    const dropped = ids.filter(i => i.startsWith('dropped:')).length;
    box.append(h('p', {}, h('b', {}, `Apply ${plural(ids.length, 'change')}? `), 'They are written to the store now and recorded so the whole run can be undone.', dropped ? ` ${plural(dropped, 'product')} will be set to draft.` : ''),
      h('div', { class: 'row' }, h('s-button', { variant: 'primary', on: { click: () => apply(ids).catch(e => showError(e.message)) } }, 'Yes, apply'), h('s-button', { on: { click: () => { box.hidden = true; } } }, 'Cancel')));
  }

  async function apply(ids) {
    $('up-confirm').hidden = true;
    const { jobId } = await api('/api/import/update/apply', { method: 'POST', body: JSON.stringify({ sessionId, ids, confirm: true }) });
    const j = await poll(jobId, 'Updating');
    if (j.result) {
      const o = j.result;
      $('up-job').append(h('div', { class: 'q' }, h('b', {}, o.stopped ? 'Stopped. ' : 'Done. '), `${plural(o.applied, 'update')} applied${o.created ? `, ${o.created.products} new products, ${o.created.fabrics} new fabrics, ${o.created.collections} new collections` : ''}. Run ${o.runId} (Runs page has Undo). The undo file was saved to your computer: keep it.`,
        o.failed.length ? h('ul', { class: 'warnlist' }, ...o.failed.slice(0, 10).map(f => h('li', {}, `${f.what}: ${f.message}`))) : null));
      downloadRunFile(o.runId);
      clear($('up-result')).append(h('p', { class: 'muted' }, 'Press "Compare with the store" again to see what is left.'));
    }
  }

  $('btn-compare').addEventListener('click', () => compare().catch(e => showError(e.message)));
})();

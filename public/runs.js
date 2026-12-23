/* Runs page: list of runs and Undo */
(function () {
  const $ = id => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (k === 'on') for (const [e, f] of Object.entries(v)) el.addEventListener(e, f); else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v); }
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
    return el;
  }
  const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  const KIND = { 'import-brand': 'Create', 'activate-drafts': 'Activate', 'publish-collections': 'Publish', 'update-brand': 'Update', 'update-images': 'Photos' };

  async function load() {
    const { runs } = await api('/api/import/runs');
    const box = clear($('runs-list'));
    if (!runs.length) { box.append(h('span', { class: 'muted' }, 'No runs on this server yet. (Render clears them when it restarts: download run files to keep them.)')); return; }
    box.append(h('table', { class: 'grid' }, h('tr', {}, ...['When', 'Run', 'What', 'Changes', 'Undone', ''].map(x => h('th', {}, x))),
      ...runs.map(r => h('tr', {}, h('td', {}, new Date(r.createdAt).toLocaleString()), h('td', {}, KIND[r.kind] || r.kind), h('td', {}, r.label), h('td', {}, r.changes), h('td', {}, `${r.undone} of ${r.changes}`),
        h('td', {}, r.undone < r.changes ? h('s-button', { on: { click: () => ask(r).catch(e => showError(e.message)) } }, 'Undo…') : '')))));
  }

  async function ask(r) {
    const p = await api(`/api/import/undo-preview?runId=${r.id}`);
    const box = clear($('undo-confirm'));
    box.hidden = false;
    box.append(h('p', {}, h('b', {}, `Undo "${r.label}"? `), 'This will: ', p.kinds.join('; '), '. Fabrics used by another brand\'s Fabric range are kept.'),
      h('div', { class: 'row' }, h('s-button', { tone: 'critical', variant: 'primary', on: { click: () => go(r).catch(e => showError(e.message)) } }, 'Yes, undo it'), h('s-button', { on: { click: () => { box.hidden = true; } } }, 'Cancel')));
  }

  async function go(r) {
    $('undo-confirm').hidden = true;
    const { jobId } = await api('/api/import/undo', { method: 'POST', body: JSON.stringify({ runId: r.id, confirm: true }) });
    const panel = $('undo-job');
    panel.hidden = false;
    for (;;) {
      const j = await api(`/api/import/job?jobId=${jobId}`);
      clear(panel).append(h('div', { class: 'q' }, h('b', {}, j.done ? (j.error ? 'Undo stopped' : 'Undo finished') : 'Undoing…'), ...j.steps.slice(-2).map(t => h('div', { class: 'muted' }, t)), j.error ? h('p', { class: 'warnlist' }, j.error) : null,
        j.result ? h('div', {}, `${j.result.undone} undone.`, j.result.kept.length ? h('ul', {}, ...j.result.kept.map(k => h('li', {}, `Kept: ${k}`))) : null, j.result.failed.length ? h('ul', { class: 'warnlist' }, ...j.result.failed.map(k => h('li', {}, k))) : null) : null));
      if (j.done) break;
      await new Promise(x => setTimeout(x, 1500));
    }
    load().catch(() => {});
  }

  load().catch(e => showError(e.message));
})();

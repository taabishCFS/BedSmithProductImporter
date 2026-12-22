/* Fabrics page: confirm swatch, family, colour and colour group for the brand read on the Import page */
(function () {
  const $ = id => document.getElementById(id);
  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) { if (k === 'on') for (const [e, f] of Object.entries(v)) el.addEventListener(e, f); else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v); }
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
    return el;
  }
  const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  const rows = [];
  let sessionId = null;

  async function load() {
    sessionId = sessionStorage.getItem('bedsmith.session');
    if (!sessionId) { $('fab-note').textContent = 'Read a brand\'s files on the Import brand page first.'; return; }
    $('fab-note').textContent = 'Reading swatch photos from CFS and suggesting colours… (a few seconds)';
    const d = await api(`/api/import/fabrics?sessionId=${sessionId}`);
    $('fab-note').textContent = d.error ? `Swatch photos could not be read: ${d.error}. Paste the photo links by hand.` : `${d.fabrics.length} fabrics. ${d.saved ? `${d.saved} already confirmed.` : 'Not confirmed yet: the values below are suggestions.'}`;
    const dl = clear($('groups'));
    for (const g of d.groups) dl.append(h('option', { value: g }));
    const t = clear($('fab-table'));
    t.append(h('tr', {}, ...['Swatch', 'Fabric', 'Family', 'Colour', 'Colour group'].map(x => h('th', {}, x))));
    rows.length = 0;
    for (const f of d.fabrics) {
      const c = f.confirmed || {}, s = f.suggested;
      const family = h('input', { type: 'text', value: c.family || s.family });
      const colour = h('input', { type: 'color', value: (c.colour || s.colour || '#cccccc').toLowerCase() });
      const hex = h('span', { class: 'muted' }, (c.colour || s.colour || 'none').toUpperCase());
      colour.addEventListener('input', () => { hex.textContent = colour.value.toUpperCase(); colour.dataset.set = '1'; });
      colour.dataset.set = c.colour || s.colour ? '1' : '';
      const group = h('input', { type: 'text', list: 'groups', value: c.colourGroup || s.colourGroup });
      const url = h('input', { type: 'text', placeholder: 'https://… photo link', value: c.swatchUrl || '' });
      rows.push({ name: f.name, family, colour, group, url, hasSwatch: !!f.swatchUrl });
      t.append(h('tr', {}, h('td', {}, f.swatchUrl || c.swatchUrl ? h('img', { src: c.swatchUrl || f.swatchUrl, width: 44, height: 44, style: 'object-fit:cover;border-radius:6px' }) : h('span', { class: 'tag bad' }, 'missing')),
        h('td', {}, f.name, f.swatchUrl ? null : h('div', {}, url)), h('td', {}, family), h('td', {}, colour, ' ', hex), h('td', {}, group)));
    }
    $('btn-fab-save').hidden = false;
  }

  async function save() {
    const fabrics = {};
    for (const r of rows) {
      fabrics[r.name] = { family: r.family.value, colour: r.colour.dataset.set ? r.colour.value : '', colourGroup: r.group.value, swatchUrl: r.hasSwatch ? '' : r.url.value };
    }
    $('fab-status').textContent = 'Saving…';
    const r = await api('/api/import/fabrics', { method: 'PUT', body: JSON.stringify({ sessionId, fabrics }) });
    $('fab-status').textContent = `Saved ${r.saved} fabrics for this brand. Run the dry run again.`;
  }

  $('btn-fab-save').addEventListener('click', () => save().catch(e => { $('fab-status').textContent = ''; showError(e.message); }));
  load().catch(e => showError(e.message));
})();

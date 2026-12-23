/* Import brand page (v2): upload, brand setup, preview. Nothing here writes to the store. */
(function () {
  const $ = id => document.getElementById(id);
  const state = { sessionId: null, profile: { answers: {}, names: {}, optionNames: {} }, data: null };

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') el.className = v; else if (k === 'on') for (const [e, f] of Object.entries(v)) el.addEventListener(e, f); else if (v !== false && v != null) el.setAttribute(k, v === true ? '' : v);
    }
    for (const k of kids.flat()) if (k != null && k !== false) el.append(k.nodeType ? k : document.createTextNode(String(k)));
    return el;
  }
  const clear = el => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
  const busy = (btn, on) => { if (on) btn.setAttribute('loading', ''); else btn.removeAttribute('loading'); btn.disabled = on; };

  // ── 1. upload ──
  // The files the team has added so far. Every change uploads them all again (the server keeps nothing between uploads).
  const added = [];
  const SLOT = { 'shopify-export': 'export', 'ranges-export': 'ranges', options: 'options' };

  function setStatus(kind, text) {
    const el = $('upload-status');
    if (!kind) { el.hidden = true; return; }
    el.hidden = false;
    el.className = `status ${kind === 'busy' ? '' : kind}`;
    clear(el);
    if (kind === 'busy') el.append(h('span', { class: 'spin' }));
    el.append(h('span', {}, text));
  }
  function guessSlot(name) { return /ranges?[_ -]?export/i.test(name) ? 'ranges' : /options?/i.test(name) ? 'options' : /shopify[_ -]?export/i.test(name) ? 'export' : null; }
  function showPending(list, slot) {
    for (const f of list) {
      const target = slot || guessSlot(f.name);
      const box = target ? $(`files-${target}`) : $('upload-result');
      if (target) $(`slot-${target}`).classList.add('busy');
      box.append(h('div', { class: 'file pending' }, h('span', {}, f.name, h('div', { class: 'muted' }, 'Uploading…')), h('span', { class: 'spin' })));
    }
  }
  const expected = new Map();   // file name -> the box the team used for it
  function addFiles(list, slot) {
    if (!list.length) return Promise.resolve();
    const fresh = list.filter(f => !added.some(a => a.name === f.name && a.size === f.size));
    if (!fresh.length) { setStatus('ok', `${list.map(f => f.name).join(', ')} ${list.length > 1 ? 'were' : 'was'} already added.`); return Promise.resolve(); }
    for (const f of fresh) { added.push(f); if (slot) expected.set(f.name, slot); }
    $('files').value = '';
    showPending(fresh, slot);                                         // show the file straight away
    setStatus('busy', `Uploading ${fresh.map(f => f.name).join(', ')} (${(fresh.reduce((a, f) => a + f.size, 0) / 1048576).toFixed(1)} MB)…`);
    return upload(fresh);
  }

  async function upload(fresh = []) {
    if (!added.length) { renderSlots([]); setStatus(null); return; }
    const fd = new FormData();
    for (const f of added) fd.append('files', f);
    $('drop').classList.add('busy');
    try {
      const r = await api('/api/import/upload', { method: 'POST', body: fd });
      state.sessionId = r.sessionId;
      sessionStorage.setItem('bedsmith.session', r.sessionId);
      state.profile = { answers: {}, names: {}, optionNames: {} };
      state.hasOptions = r.optionProducts > 0;
      state.optionProducts = r.optionProducts;
      renderSlots(r.files, r);
      const kinds = fresh.map(f => { const x = r.files.find(y => y.name === f.name); return `${f.name} → ${x ? x.label : 'added'}`; });
      if (r.brand) {
        document.getElementById('app-error').hidden = true;
        setStatus('busy', `Files read. Working out the sizes, prices and variants for ${r.products} products…`);
        await analyse();
        setStatus('ok', `✓ ${kinds.length ? kinds.join('; ') + '. ' : ''}${r.brand.vendor}: ${r.products} products ready. ${r.missing.length ? 'Still needed: ' + r.missing.join('; ') + '.' : 'All files added.'}`);
      } else {
        $('setup-section').hidden = true; $('preview-section').hidden = true; $('create-section').hidden = true; $('live-section').hidden = true;
        setStatus('ok', `✓ ${kinds.join('; ') || 'Files added'}. Next: ${r.missing.join('; ') || 'add the remaining files'}.`);
      }
    } catch (err) { renderSlots([]); setStatus('bad', `Upload failed: ${err.message}`); showError(err.message); } finally { $('drop').classList.remove('busy'); }
  }

  function renderSlots(files, r) {
    const bySlot = { export: [], ranges: [], options: [] }, other = [];
    files.forEach(f => (SLOT[f.kind] ? bySlot[SLOT[f.kind]].push(f) : other.push(f)));
    const need = { export: true, ranges: true, options: false };
    for (const slot of ['export', 'ranges', 'options']) {
      const list = clear($(`files-${slot}`)), have = bySlot[slot].length > 0;
      $(`slot-${slot}`).className = `slot ${have ? 'ok' : need[slot] ? 'missing' : ''}`;
      $(`tag-${slot}`).textContent = have ? '✓ Added' : need[slot] ? 'Required: not added yet' : 'Optional';
      $(`tag-${slot}`).className = `tag ${have ? 'ok' : need[slot] ? 'need' : 'opt'}`;
      for (const f of bySlot[slot]) list.append(fileRow(f, `${f.rows.toLocaleString()} rows`));
    }
    const out = clear($('upload-result'));
    if (other.length) {
      out.append(h('p', { class: 'muted' }, 'Other files (not used):'), h('div', { class: 'slot-files' }, ...other.map(f => fileRow(f, f.kind === 'unknown' ? 'not recognised: is it a CFS export?' : 'not needed, the Shopify export already has this'))));
    }
    const LABELS = { export: 'Shopify export', ranges: 'ranges export', options: 'options file' };
    for (const f of files) {
      const want = expected.get(f.name), got = SLOT[f.kind];
      if (want && want !== got) out.append(h('p', { class: 'warnlist' }, got ? `"${f.name}" is not a ${LABELS[want]}: it is a ${LABELS[got]}, so it was put in that box.` : `"${f.name}" is not a ${LABELS[want]}, and the app does not need it.`));
    }
    if (r?.brand) out.append(h('p', {}, h('b', {}, `${r.brand.vendor}`), `${r.brand.id ? ` (CFS brand ${r.brand.id})` : ''}: ${r.products} products found${r.optionProducts ? `, ${r.optionProducts} covered by an options file` : ''}.`));
    else if (added.length) out.append(h('p', { class: 'warnlist' }, 'Add the brand\'s Shopify export to continue.'));
    if (r?.brand && !r.hasRanges) out.append(h('p', { class: 'warnlist' }, 'Add the ranges export too, otherwise the collections cannot be created.'));
  }

  function fileRow(f, note) {
    return h('div', { class: 'file' }, h('span', {}, f.name, h('div', { class: 'muted' }, note)),
      h('button', { class: 'x', title: 'Remove this file', on: { click: () => { const i = added.findIndex(a => a.name === f.name); if (i >= 0) added.splice(i, 1); upload().catch(e => showError(e.message)); } } }, '✕'));
  }

  // ── 2 + 3. analyse ──
  async function analyse(sendProfile) {
    const r = await api('/api/import/analyse', { method: 'POST', body: JSON.stringify({ sessionId: state.sessionId, ...(sendProfile ? { profile: state.profile } : {}) }) });
    state.data = r;
    state.profile = { answers: {}, names: {}, optionNames: {}, comboNames: {}, ...r.profile };
    render();
  }

  function render() {
    const d = state.data;
    $('setup-section').hidden = false;
    $('preview-section').hidden = false;
    $('setup-summary').textContent = `${d.brand.vendor}: ${d.stats.products} products, ${d.stats.variants} variants${d.savedSetup ? '. A saved setup for this brand was loaded.' : '. No saved setup for this brand yet.'}`;
    $('create-section').hidden = false;
    $('live-section').hidden = false;
    renderQuestions(d);
    renderNames(d);
    renderPreview(d);
    storeCheck(d).catch(e => { $('store-check').textContent = `Could not check the store: ${e.message}`; });
  }

  // What is already in the store, and what would be new (reads only)
  let checkToken = 0;
  async function storeCheck(d) {
    const section = $('check-section'), box = clear($('store-check'));
    const mine = ++checkToken;
    if (d.questions.length) { section.hidden = false; box.append(h('span', { class: 'muted' }, 'Answer the size questions above, then the app checks what is already in your store.')); return; }
    section.hidden = false;
    box.append(h('span', { class: 'status' }, h('span', { class: 'spin' }), h('span', {}, 'Checking your store: matching these products, variants, fabrics and collections…')));
    const { jobId } = await api('/api/import/store-check', { method: 'POST', body: JSON.stringify({ sessionId: state.sessionId }) });
    for (;;) {
      const j = await api(`/api/import/job?jobId=${jobId}`);
      if (mine !== checkToken) return;
      if (j.error) { clear(box).append(h('p', { class: 'warnlist' }, j.error)); return; }
      if (j.done) { renderStoreCheck(j.result); return; }
      await new Promise(r => setTimeout(r, 1200));
    }
  }

  function renderStoreCheck(r) {
    const box = clear($('store-check'));
    const n = x => Number(x).toLocaleString();
    const row = (what, exist, create, extra) => h('tr', {}, h('td', {}, what), h('td', {}, h('b', {}, n(exist)), ' already in the store'), h('td', {}, create ? h('b', {}, `${n(create)} new, will be created`) : h('span', { class: 'muted' }, 'none new')), h('td', { class: 'muted' }, extra || ''));
    box.append(h('div', { class: `status ${r.nothingToCreate ? 'ok' : ''}` }, h('span', {}, r.nothingToCreate ? `✓ Everything in these files is already in your store${r.differences ? `, but ${n(r.differences)} detail${r.differences > 1 ? 's differ' : ' differs'} from CFS. Open Update brand to review them.` : ', and nothing differs. There is nothing to do for this brand.'}` : `${n(r.products.create)} new product${r.products.create === 1 ? '' : 's'} would be created${r.products.exist ? `; ${n(r.products.exist)} already exist and are left alone` : ''}.`)),
      h('table', { class: 'grid' }, h('tr', {}, h('th', {}, ''), h('th', {}, 'Matched in your store'), h('th', {}, 'New'), h('th', {}, '')),
        row('Products', r.products.exist, r.products.create, `${n(r.products.inCfs)} in the CFS files`),
        row('Variants (size / base / headboard combinations)', r.variants.exist, r.variants.create, `${n(r.variants.inCfs)} in the CFS files`),
        row('Fabrics', r.fabrics.exist, r.fabrics.create, r.fabrics.range ? `Fabric range: ${r.fabrics.range === 'exists' ? 'already there' : 'new'}` : 'no fabrics'),
        row('Collections', r.collections.exist + r.collections.adopt, r.collections.create, r.collections.adopt ? `${r.collections.adopt} exist but still need their CFS range ID` : '')));
    if (r.optionMismatch) box.append(h('p', { class: 'warnlist' }, `${r.optionMismatch} product${r.optionMismatch > 1 ? 's have' : ' has'} different option names in the store (see Update brand).`));
    if (r.problems.length) box.append(h('ul', { class: 'warnlist' }, ...r.problems.map(p => h('li', {}, `STOP: ${p.text}`))));
    if (r.nothingToCreate && r.differences) box.append(h('p', {}, h('a', { href: '/update' }, 'Review the differences in Update brand →')));
    $('create-section').hidden = r.nothingToCreate;
    $('live-section').hidden = r.nothingToCreate && !r.products.exist;
  }

  function renderQuestions(d) {
    const box = clear($('questions'));
    const answered = Object.keys(state.profile.answers || {}).length;
    if (!d.questions.length) {
      box.append(h('div', { class: 'q done' }, h('b', {}, answered ? `✓ All ${answered} size question${answered > 1 ? 's' : ''} answered.` : '✓ No questions: every extra price could be matched to a size.'),
        answered ? h('div', {}, h('s-button', { on: { click: () => { state.profile.answers = {}; analyse(true).catch(e => showError(e.message)); } } }, 'Change my answers')) : null));
      return;
    }
    box.append(h('p', {}, h('b', {}, `${d.questions.length} quick question${d.questions.length > 1 ? 's' : ''} to answer`), answered ? ` (${answered} already answered)` : '',
      h('div', { class: 'muted' }, 'CFS lists the price of some extras but not which sizes they apply to. Nothing is guessed: tick the sizes, then confirm.',
        state.hasOptions ? '' : ' Tip: adding the CFS options file in step 1 answers most of these automatically.')));
    d.questions.forEach((q, qi) => {
      const sizes = q.sizes, n = q.n;
      const exactly = n > 1 && n <= sizes.length;
      const need = exactly ? n : 1;
      const status = h('span', { class: 'muted' });
      const confirm = h('s-button', { variant: 'primary', disabled: true, on: { click: () => {
        const t = ticked();
        if (!valid(t)) return;
        state.profile.answers[q.key] = t;
        analyse(true).catch(e => showError(e.message));
      } } }, 'Confirm this answer');
      const boxes = sizes.map(sz => {
        const input = h('input', { type: 'checkbox', 'data-size': sz });
        const label = h('label', { class: 'sizebox' }, input, sz);
        input.addEventListener('change', refresh);
        return label;
      });
      const inputs = () => boxes.map(l => l.querySelector('input'));
      const ticked = () => inputs().filter(i => i.checked).map(i => i.dataset.size);
      const valid = t => (exactly ? t.length === n : t.length >= 1);
      function setTicked(list) { inputs().forEach(i => { i.checked = list.includes(i.dataset.size); }); refresh(); }
      function refresh() {
        const t = ticked();
        boxes.forEach(l => l.classList.toggle('on', l.querySelector('input').checked));
        status.textContent = exactly ? `${t.length} of ${n} ticked${t.length > n ? ': too many' : ''}` : (t.length ? `${t.length} ticked` : 'Tick at least one size');
        if (valid(t)) confirm.removeAttribute('disabled'); else confirm.setAttribute('disabled', '');
      }
      const chips = [];
      if (!exactly || n === sizes.length) chips.push(['All sizes', sizes]);
      if (exactly && n === sizes.length - 1) chips.push([`All except ${sizes[0]}`, sizes.slice(1)], [`All except ${sizes[sizes.length - 1]}`, sizes.slice(0, -1)]);
      if (exactly && n < sizes.length - 1) chips.push([`The ${n} smallest`, sizes.slice(0, n)], [`The ${n} largest`, sizes.slice(-n)]);
      const priceText = n === 1 ? `one price, £${q.prices[0]}` : `${n} prices (${q.prices.map(p => `£${p}`).join(', ')})`;
      box.append(h('div', { class: 'q' },
        h('h4', {}, `${qi + 1}. Which sizes is the "${q.choice}" extra sold in?`),
        h('div', {}, `CFS gives ${priceText} for it, but this brand has ${sizes.length} sizes and the file doesn't say which ones it applies to.`,
          exactly ? ` Tick exactly ${n}: the prices go to the ticked sizes in order, smallest first.` : ' Every ticked size gets that price.'),
        state.hasOptions ? h('div', { class: 'muted' }, `Why is it still asked? The options file you added covers only ${state.optionProducts} of the ${d.stats.products} products, and not these ${q.products}. Answer once, press "Save setup for this brand", and it is not asked again for this brand.`) : null,
        h('div', { class: 'muted' }, `Affects ${q.products} product${q.products > 1 ? 's' : ''} in ${q.ranges.join(', ')}, for example ${q.sampleTitles.slice(0, 2).join('; ')}.`),
        h('div', { class: 'chips' }, h('span', { class: 'muted' }, 'Quick pick:'), ...chips.map(([label, list]) => h('button', { class: 'chip', on: { click: () => setTicked(list) } }, label))),
        h('div', { class: 'chips' }, ...boxes),
        h('div', { class: 'row' }, confirm, status)));
    });
  }

  function nameInput(value, placeholder) { return h('input', { type: 'text', value: value ?? '', placeholder: placeholder || '' }); }

  function renderNames(d) {
    const box = clear($('names'));
    const choiceInputs = [], optionInputs = [];
    box.append(h('p', { class: 'muted' }, 'Change a name and press "Update preview". Leave a default choice (like "without winged headboard") empty so it is not shown.'));
    const t1 = h('table', { class: 'grid' }, h('tr', {}, h('th', {}, 'CFS name'), h('th', {}, 'Store name'), h('th', {}, 'Products'), h('th', {}, '')));
    for (const c of d.setup.choices) {
      const inp = nameInput(c.store, '(default, not shown)');
      choiceInputs.push([c.cfs, c.store, inp]);
      t1.append(h('tr', {}, h('td', {}, c.cfs), h('td', {}, inp), h('td', {}, c.products), h('td', { class: 'muted' }, c.note || (c.known ? '' : 'new name: check it'))));
    }
    const t2 = h('table', { class: 'grid' }, h('tr', {}, h('th', {}, 'Option'), h('th', {}, 'Store name'), h('th', {}, 'Products')));
    for (const o of d.setup.optionNames) {
      const inp = nameInput(o.name);
      optionInputs.push([o.key, o.name, inp]);
      t2.append(h('tr', {}, h('td', {}, o.choices.join(', ') + (o.choices.length >= 4 ? ', …' : '')), h('td', {}, inp), h('td', {}, o.products)));
    }
    box.append(h('div', { class: 'scroll' }, t1), h('h4', {}, 'Option names'), t2);
    state.collectNames = () => {
      for (const [cfs, orig, inp] of choiceInputs) { const v = inp.value.trim(); if (v !== (orig ?? '')) state.profile.names[cfs] = v === '' ? null : v; }
      for (const [key, orig, inp] of optionInputs) { const v = inp.value.trim(); if (v && v !== orig) state.profile.optionNames[key] = v; }
    };
  }

  function renderPreview(d) {
    const warns = d.rows.filter(r => r.warnings.length).length;
    const stat = (n, label) => h('div', {}, h('b', {}, n), label);
    clear($('preview-stats')).append(stat(d.stats.products, 'products'), stat(d.stats.variants, 'variants'), stat(d.fabrics, 'fabrics (not variants)'),
      stat(d.stats.needAnswers, 'need a size answer'), stat(d.stats.blocked, 'blocked'), stat(warns, 'with warnings'));

    const rc = clear($('range-check'));
    if (d.ranges) {
      rc.append(h('h4', {}, `Collections: ${d.ranges.ranges.length} active CFS range${d.ranges.ranges.length === 1 ? '' : 's'}, ${d.ranges.total} products`),
        h('table', { class: 'grid' }, h('tr', {}, h('th', {}, 'Range'), h('th', {}, 'Handle'), h('th', {}, 'Products')),
          ...d.ranges.ranges.map(r => h('tr', {}, h('td', {}, r.title), h('td', {}, r.handle), h('td', {}, r.products)))));
      if (d.ranges.problems.length) rc.append(h('ul', { class: 'warnlist' }, ...d.ranges.problems.slice(0, 8).map(p => h('li', {}, p))));
      else rc.append(h('p', { class: 'muted' }, 'Count check passed: every product is in one active range.'));
    } else rc.append(h('p', { class: 'muted' }, 'Upload the ranges export to check the collections.'));

    const fr = clear($('free-rule'));
    if (d.freeByRule.length) {
      fr.append(h('details', {}, h('summary', {}, `${d.freeByRule.length} add-on price${d.freeByRule.length > 1 ? 's' : ''} treated as free (same price as the first size)`),
        h('p', { class: 'muted' }, 'CFS shows a free choice at the first size\'s price. If a real add-on happens to cost exactly that, it would be wrongly free: check these.'),
        h('ul', {}, ...d.freeByRule.map(f => h('li', {}, `${f.choice}: shown at £${f.price} on ${f.products} product${f.products > 1 ? 's' : ''}`)))));
    }
    drawTable();
  }

  function drawTable() {
    const d = state.data, f = $('filter').value;
    const rows = d.rows.filter(r => f === 'all' || (f === 'warn' && r.warnings.length) || (f === 'blocked' && r.status !== 'ready'));
    const t = clear($('preview-table'));
    t.className = 'grid';
    t.append(h('tr', {}, ...['Product', 'Type', 'Range', 'Options', 'Variants', 'Price range', 'Photos', 'Status'].map(x => h('th', {}, x))));
    for (const r of rows) {
      const tr = h('tr', { class: 'click', on: { click: () => showDetail(r.handle) } },
        h('td', {}, r.title, r.warnings.length ? h('ul', { class: 'warnlist' }, ...r.warnings.slice(0, 3).map(w => h('li', {}, w)), r.warnings.length > 3 ? h('li', {}, `+ ${r.warnings.length - 3} more`) : null) : null),
        h('td', {}, r.type), h('td', {}, r.range.replace(/^.* (?=\S+ Collection$)/, '')), h('td', {}, r.options), h('td', {}, r.variants),
        h('td', {}, r.variants ? `£${r.priceMin} to £${r.priceMax}` : ''), h('td', {}, r.photos),
        h('td', {}, h('span', { class: `tag ${r.status === 'ready' ? 'ok' : 'bad'}` }, r.status === 'ready' ? 'ready' : r.status === 'needs-answers' ? 'needs a size answer' : 'blocked')));
      t.append(tr);
    }
    if (!rows.length) t.append(h('tr', {}, h('td', { colspan: 8 }, 'Nothing to show.')));
  }

  async function showDetail(handle) {
    const box = clear($('detail'));
    box.append(h('p', { class: 'muted' }, 'Loading…'));
    try {
      const d = await api(`/api/import/product?sessionId=${state.sessionId}&handle=${encodeURIComponent(handle)}`);
      const f = d.fields, m = f.metafields;
      const optNames = d.options.map(o => o.name);
      clear(box).append(h('div', { class: 'detail' },
        h('h3', {}, f.title), h('p', { class: 'muted' }, `${f.type} · ${f.range} · handle: ${d.handle} · ${f.images.length} photo(s) · ${d.variants.length} variants`),
        d.warnings.length ? h('ul', { class: 'warnlist' }, ...d.warnings.map(w => h('li', {}, w))) : null,
        h('p', {}, h('b', {}, 'Options: '), d.options.map(o => `${o.name}: ${o.values.join(', ')}`).join('  |  ')),
        d.fabrics.length ? h('p', {}, h('b', {}, `Fabrics (${d.fabrics.length}, not variants, range "${m['details.fabric_range']}"): `), d.fabrics.slice(0, 12).join(', '), d.fabrics.length > 12 ? ', …' : '') : h('p', { class: 'muted' }, 'No fabrics on this product.'),
        h('p', {}, h('b', {}, 'Tags: '), f.tags.join(', ')),
        h('details', {}, h('summary', {}, 'Details fields'), h('pre', {}, Object.entries(m).map(([k, v]) => `${k}: ${Array.isArray(v) ? v.map(x => `\n   - ${x}`).join('') : v}`).join('\n'))),
        h('details', { open: true }, h('summary', {}, `Every variant (${d.variants.length})`),
          h('div', { class: 'scroll' }, h('table', { class: 'grid' }, h('tr', {}, ...optNames.map(n => h('th', {}, n)), h('th', {}, 'Price'), h('th', {}, 'SKU')),
            ...d.variants.map(v => h('tr', {}, ...optNames.map(n => h('td', {}, v.options[n])), h('td', {}, `£${v.price}`), h('td', {}, v.sku))))))));
      box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    } catch (err) { showError(err.message); }
  }

  async function downloadCsv() {
    const token = await shopify.idToken();
    const res = await fetch(`/api/import/plan.csv?sessionId=${state.sessionId}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return showError('Could not make the CSV.');
    const a = h('a', { href: URL.createObjectURL(await res.blob()), download: `${state.data.brand.vendor.toLowerCase().replace(/\W+/g, '-')}-import-plan.csv` });
    document.body.append(a); a.click(); a.remove();
  }

  async function save() {
    state.collectNames && state.collectNames();
    $('save-status').textContent = 'Saving…';
    try {
      await api('/api/import/setup', { method: 'PUT', body: JSON.stringify({ sessionId: state.sessionId, profile: state.profile }) });
      $('save-status').textContent = 'Saved for this brand.';
    } catch (err) { $('save-status').textContent = ''; showError(err.message); }
  }

  // ── 4. dry run and create; 5. go live ──
  async function pollJob(jobId, panel, label) {
    panel.hidden = false;
    const stopBtn = h('s-button', { tone: 'critical', on: { click: () => api('/api/import/stop', { method: 'POST', body: JSON.stringify({ jobId }) }).catch(e => showError(e.message)) } }, 'Stop');
    for (;;) {
      const j = await api(`/api/import/job?jobId=${jobId}`);
      const pr = j.progress;
      clear(panel).append(h('div', { class: 'q' },
        h('b', {}, `${label}${j.done ? (j.error ? ': stopped with an error' : ': finished') : '…'}`),
        pr ? h('div', {}, h('progress', { max: pr.total, value: pr.done, style: 'width:100%' }), h('span', { class: 'muted' }, `${pr.done} of ${pr.total} (${pr.phase})`)) : null,
        ...j.steps.slice(-3).map(t => h('div', { class: 'muted' }, t)),
        !j.done ? h('div', { class: 'row' }, stopBtn, j.stopping ? h('span', { class: 'muted' }, 'Stopping after the current item…') : null) : null,
        j.error ? h('p', { class: 'warnlist' }, j.error) : null));
      if (j.done) return j;
      await new Promise(r => setTimeout(r, 1500));
    }
  }

  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  function renderDry(r) {
    const c = r.counts, box = clear($('dry-result'));
    const rows = [
      ['Fabrics to create', c.fabricsCreate, `${c.fabricsExist} already there`], ['Sample variants to add', c.samplesCreate, 'on the Free fabric sample product' + (r.sample ? ` (${r.sample.variants} now)` : '')],
      ['Fabric range', c.rangeCreate, c.rangeCreate ? 'new' : 'already there'], ['Products to create (as drafts)', c.productsCreate, `${plural(c.variants, 'variant')}, ${plural(c.photos, 'photo')}`],
      ['Products already in the store', c.productsExist, 'left alone'], ['Products not created', c.productsSkipped, 'needs an answer or is blocked'],
      ['Collections to create (unpublished)', c.collectionsCreate, `${c.collectionsAdopt} existing to link by range ID, ${c.collectionsExist} already linked`]];
    box.append(h('h4', {}, `Dry run (${r.scope === 'one-each' ? 'test of one of each type' : 'everything'}): nothing was written`),
      h('table', { class: 'grid' }, ...rows.map(x => h('tr', {}, h('td', {}, x[0]), h('td', {}, h('b', {}, x[1])), h('td', { class: 'muted' }, x[2])))));
    if (r.problems.length) box.append(h('ul', { class: 'warnlist' }, ...r.problems.map(p => h('li', {}, `${p.level === 'stop' ? 'STOP: ' : ''}${p.text}`))));
    box.append(h('details', {}, h('summary', {}, `Products (${r.products.length})`), h('div', { class: 'scroll' }, h('table', { class: 'grid' }, h('tr', {}, ...['Product', 'Type', 'Variants', 'Photos', 'Will'].map(x => h('th', {}, x))),
        ...r.products.map(p => h('tr', {}, h('td', {}, p.title), h('td', {}, p.type), h('td', {}, p.variants), h('td', {}, p.photos - p.badPhotos), h('td', {}, p.action === 'create' ? 'create as draft' : `${p.action}${p.reason ? `: ${p.reason}` : ''}`)))))),
      h('details', {}, h('summary', {}, `Fabrics (${r.fabrics.length})`), h('div', { class: 'scroll' }, h('table', { class: 'grid' }, h('tr', {}, ...['Fabric', 'Family', 'Sample SKU', 'Swatch', 'Will'].map(x => h('th', {}, x))),
        ...r.fabrics.map(f => h('tr', {}, h('td', {}, f.name), h('td', {}, f.family), h('td', {}, f.sku), h('td', {}, f.swatch ? 'yes' : 'missing'), h('td', {}, f.action + (f.reason ? `: ${f.reason}` : ''))))))),
      h('details', {}, h('summary', {}, `Collections (${r.collections.length})`), h('table', { class: 'grid' }, h('tr', {}, ...['Collection', 'Handle', 'Products', 'Will'].map(x => h('th', {}, x))),
        ...r.collections.map(x => h('tr', {}, h('td', {}, x.title), h('td', {}, x.handle), h('td', {}, x.products), h('td', {}, x.action === 'create' ? 'create, unpublished' : x.action === 'adopt' ? 'already in the store: add range ID' : 'already linked'))))));
    state.dry = r;
    $('create-row').hidden = r.blocked || (r.counts.productsCreate + r.counts.fabricsCreate + r.counts.collectionsCreate + r.counts.collectionsAdopt === 0);
    $('create-confirm').hidden = true;
  }

  async function dryRun() {
    busy($('btn-dry'), true);
    $('create-row').hidden = true;
    try {
      const { jobId } = await api('/api/import/dryrun', { method: 'POST', body: JSON.stringify({ sessionId: state.sessionId, scope: $('scope').value }) });
      const j = await pollJob(jobId, $('job-panel'), 'Dry run');
      if (j.result) { $('job-panel').hidden = true; renderDry(j.result); }
    } finally { busy($('btn-dry'), false); }
  }

  function askCreate() {
    const r = state.dry, c = r.counts, box = clear($('create-confirm'));
    box.hidden = false;
    box.append(h('p', {}, h('b', {}, 'Create now? '), `${plural(c.productsCreate, 'draft product')} (${plural(c.variants, 'variant')}), ${plural(c.fabricsCreate, 'fabric')}, ${plural(c.samplesCreate, 'sample variant')}, ${plural(c.collectionsCreate, 'unpublished collection')}. Nothing goes live. The run can be undone from the Runs page.`),
      h('div', { class: 'row' }, h('s-button', { variant: 'primary', on: { click: () => doCreate().catch(e => showError(e.message)) } }, 'Yes, create'), h('s-button', { on: { click: () => { box.hidden = true; } } }, 'Cancel')));
  }

  async function doCreate() {
    $('create-confirm').hidden = true; $('create-row').hidden = true;
    const { jobId } = await api('/api/import/run', { method: 'POST', body: JSON.stringify({ sessionId: state.sessionId, scope: state.dry.scope, confirm: true }) });
    const j = await pollJob(jobId, $('job-panel'), 'Create');
    if (j.result) {
      const o = j.result, c = o.created;
      $('job-panel').append(h('div', { class: 'q' }, h('b', {}, o.stopped ? 'Stopped. ' : 'Done. '),
        `Created: ${plural(c.products, 'draft product')}, ${plural(c.fabrics, 'fabric')}, ${plural(c.samples, 'sample variant')}, ${plural(c.collections, 'collection')}${c.adopted ? `, ${c.adopted} existing collections linked` : ''}. Run ${o.runId} (Runs page has Undo).`,
        o.failed.length ? h('ul', { class: 'warnlist' }, ...o.failed.slice(0, 10).map(f => h('li', {}, `${f.what}: ${f.message}`))) : null,
        h('p', { class: 'muted' }, 'Check the drafts in Shopify admin, then go to step 5. The undo file was saved to your computer: keep it to undo this run later (Runs page).')));
      downloadRunFile(o.runId);
    }
  }

  async function checkLive() {
    busy($('btn-check-live'), true);
    try {
      const d = await api(`/api/import/lifecycle?sessionId=${state.sessionId}`);
      const box = clear($('live-result'));
      clear($('live-confirm')).hidden = true;
      box.append(h('p', {}, `${plural(d.drafts.length, 'draft product')} waiting to be made active. ${plural(d.collections.length, 'collection')} not yet published${d.canPublish ? '' : ' (Online Store channel not found)'}.`));
      const row = h('div', { class: 'row' });
      if (d.drafts.length) row.append(h('s-button', { variant: 'primary', on: { click: () => askLive('activate', d) } }, `Make ${d.drafts.length} drafts active…`));
      if (d.collections.length && d.canPublish) row.append(h('s-button', { variant: 'primary', on: { click: () => askLive('publish-collections', d) } }, `Publish ${d.collections.length} collections…`));
      box.append(row);
      if (d.drafts.length) box.append(h('details', {}, h('summary', {}, 'Which drafts'), h('ul', {}, ...d.drafts.slice(0, 200).map(x => h('li', {}, x.title)))));
      if (d.collections.length) box.append(h('details', {}, h('summary', {}, 'Which collections'), h('ul', {}, ...d.collections.map(x => h('li', {}, x.title)))));
    } finally { busy($('btn-check-live'), false); }
  }

  function askLive(kind, d) {
    const box = clear($('live-confirm'));
    box.hidden = false;
    const text = kind === 'activate'
      ? `Make ${plural(d.drafts.length, 'draft product')} of this brand active and put them on the Online Store. Customers will be able to buy them.`
      : `Publish ${plural(d.collections.length, 'collection')} on the Online Store. They will appear on the website.`;
    box.append(h('p', {}, h('b', {}, 'Are you sure? '), text),
      h('div', { class: 'row' }, h('s-button', { variant: 'primary', on: { click: () => doLive(kind).catch(e => showError(e.message)) } }, 'Yes, go live'), h('s-button', { on: { click: () => { box.hidden = true; } } }, 'Cancel')));
  }

  async function doLive(kind) {
    $('live-confirm').hidden = true;
    const { jobId } = await api(`/api/import/${kind}`, { method: 'POST', body: JSON.stringify({ sessionId: state.sessionId, confirm: true }) });
    const j = await pollJob(jobId, $('live-job'), kind === 'activate' ? 'Activate drafts' : 'Publish collections');
    if (j.result) {
      const o = j.result;
      $('live-job').append(h('div', { class: 'q' }, h('b', {}, 'Done. '), kind === 'activate' ? `${o.activated} of ${o.total} products are active (${o.published} on the Online Store).` : `${o.published} of ${o.total} collections published.`,
        ` Run ${o.runId}.`, o.failed.length ? h('ul', { class: 'warnlist' }, ...o.failed.slice(0, 10).map(f => h('li', {}, `${f.title}: ${f.message}`))) : null));
      downloadRunFile(o.runId);
      checkLive().catch(() => {});
    }
  }

  const when = (id, fn) => $(id).addEventListener('click', () => fn().catch(err => showError(err.message)));
  $('btn-choose').addEventListener('click', () => $('files').click());
  $('files').addEventListener('change', () => addFiles([...$('files').files]).catch(e => showError(e.message)));
  document.querySelectorAll('[data-pick]').forEach(b => b.addEventListener('click', () => document.querySelector(`[data-input="${b.dataset.pick}"]`).click()));
  document.querySelectorAll('[data-input]').forEach(i => i.addEventListener('change', () => { const list = [...i.files]; i.value = ''; addFiles(list, i.dataset.input).catch(e => showError(e.message)); }));
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles([...e.dataTransfer.files].filter(f => /\.csv$/i.test(f.name) || f.type === 'text/csv')).catch(err => showError(err.message)));
  when('btn-update', async () => { state.collectNames && state.collectNames(); await analyse(true); });
  when('btn-save', save);
  when('btn-csv', downloadCsv);
  when('btn-dry', dryRun);
  when('btn-create', async () => askCreate());
  when('btn-check-live', checkLive);
  $('filter').addEventListener('change', () => state.data && drawTable());
})();

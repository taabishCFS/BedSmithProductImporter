/**
 * Turn a CFS Shopify export (plus any CFS options files) into Bed Smith products and variants.
 * Nothing is brand-specific: choices, groups, sizes and prices are all read from the files.
 * Rules: new-brand-import-plan.md sections 2 and 3.
 *
 *   analyse({ exportData, optionsMap, profile }) -> { products, questions, freeByRule, groups, stats }
 *
 * profile (saved per brand): { names: {cfsName: storeName|null}, optionNames: {groupKey: name},
 *                              comboNames: {"A|B": name}, answers: {questionKey: [sizeName,...]} }
 */
const { suggestChoiceName, comboName, suggestOptionName } = require('./names');

const EPS = 0.005;
const near = (a, b) => Math.abs(a - b) < EPS;
const money = n => (Math.round(n * 100) / 100).toFixed(2);
const questionKey = (choice, sizes, n) => `${choice}|${sizes.join(',')}|${n}`;
const learnKey = (choice, sizes, prices) => `${choice}|${sizes.join(',')}|${prices.join(',')}`;

/** 1. Split a product's choices into groups */
function groupChoices(choices, coverage) {
  if (coverage) {
    const header = new Map();
    for (const g of coverage.groups) for (const c of g.choices) header.set(c.name, g.header);
    if (choices.every(c => header.has(c.name))) {
      const groups = [];
      for (const c of choices) {
        const h = header.get(c.name);
        let g = groups.find(x => x.header === h);
        if (!g) { g = { header: h, choices: [] }; groups.push(g); }
        g.choices.push(c);
      }
      return groups;
    }
  }
  // No options file: a free choice that follows a priced one starts a new group
  const groups = [];
  choices.forEach((c, i) => {
    const prev = choices[i - 1];
    if (!prev || (c.free && !prev.free)) groups.push({ header: null, choices: [] });
    groups[groups.length - 1].choices.push(c);
  });
  return groups;
}

/** 2. Match a choice's prices to sizes. Returns { map: Map<size,{price,id}>, how } or { question } */
function matchChoice(choice, product, ctx, coverage) {
  const sizes = product.sizes.map(s => s.name);
  const first = product.sizes[0].price;
  const rows = choice.rows;
  const n = rows.length;
  const idToSize = new Map(product.sizes.map(s => [s.id, s.name]));
  const mk = pairs => {
    const map = new Map();
    pairs.forEach(([size, row, price]) => map.set(size, { price: near(price, first) && price !== 0 && !choice.fromOptions ? 0 : price, rawPrice: price, id: row.id, freeByRule: near(price, first) && price !== 0 && !choice.fromOptions }));
    return map;
  };

  // (1) an options file covers this product: it names the size of every row
  if (coverage) {
    const cc = coverage.groups.flatMap(g => g.choices).find(c => c.name === choice.name);
    if (cc && cc.entries.length === n && cc.entries.every(e => idToSize.has(e.sizeId))) {
      const map = new Map();
      cc.entries.forEach((e, i) => map.set(idToSize.get(e.sizeId), { price: e.price, rawPrice: e.price, id: rows[i].id, freeByRule: false }));
      return { map, how: 'options-file' };
    }
  }
  // (2) an options file covered another product with the same sizes, choice and prices
  const learned = ctx.learned.get(learnKey(choice.name, sizes, rows.map(r => r.price)));
  if (learned && learned.length === n) return { map: mk(learned.map((s, i) => [s, rows[i], rows[i].price])), how: 'learned' };
  // (3) one price per size, in size order
  if (n === sizes.length) return { map: mk(sizes.map((s, i) => [s, rows[i], rows[i].price])), how: 'size-order' };
  // (4) a single free price applies to every size
  if (n === 1 && near(rows[0].price, first)) return { map: mk(sizes.map(s => [s, rows[0], rows[0].price])), how: 'one-free-price' };
  // (5) ask the team, once per choice, size list and number of prices
  const key = questionKey(choice.name, sizes, n);
  const ans = ctx.answers[key];
  if (Array.isArray(ans) && (ans.length === n || n === 1) && ans.every(s => sizes.includes(s))) {
    if (n === 1) return { map: mk(ans.map(s => [s, rows[0], rows[0].price])), how: 'answer' };
    return { map: mk(ans.map((s, i) => [s, rows[i], rows[i].price])), how: 'answer' };
  }
  return { question: { key, choice: choice.name, sizes, n, prices: rows.map(r => r.price) } };
}

const GENERIC = new Set(['base', 'ottoman', 'floor', 'standing', 'headboard', 'drawer', 'lift', 'electric', 'side', 'bottom', 'with', 'without', 'matching', 'manual', 'extras']);
/** Warnings for the preview: a bigger size with a cheaper add-on, and a title that names something also sold as an add-on */
function oddPriceWarnings(out, groups, sizes, product) {
  const title = String(product.head.Title || '').toLowerCase();
  for (const g of groups) for (const it of g.items) {
    let prev = null;
    for (const s of sizes) {
      const v = it.map.get(s);
      if (!v) continue;
      if (prev && v.price < prev.price - EPS) out.warnings.push(`${it.name || it.cfsName}: ${s} (£${money(v.price)}) costs less than ${prev.size} (£${money(prev.price)})`);
      prev = { size: s, price: v.price };
    }
    if (it.free) continue;
    const words = (it.name || it.cfsName).toLowerCase().split(/[^a-z]+/).filter(w => w.length > 3 && !GENERIC.has(w));
    const hit = words.map(w => w.replace(/(ed|ing)$/, '')).find(stem => stem.length > 2 && title.includes(stem));
    if (hit) out.warnings.push(`The title mentions "${hit}…" and "${it.name || it.cfsName}" is also sold as a paid add-on`);
  }
}

function analyseProduct(product, ctx) {
  const out = { handle: product.handle, pid: product.pid, warnings: [], status: 'ready', options: [], variants: [], fabrics: [], groups: [], questions: [] };
  if (!product.sizes.length) { out.status = 'blocked'; out.warnings.push('No sizes found: the first rows are not size names'); return out; }
  const first = product.sizes[0].price;
  const sizes = product.sizes.map(s => s.name);
  const coverage = ctx.optionsMap.get(String(product.pid));
  out.coveredByOptionsFile = !!coverage;

  const choices = product.runs.map(r => ({ name: r.name, rows: r.rows, free: r.rows.every(x => near(x.price, first)) }));
  let groups = groupChoices(choices, coverage);

  // The last group is the fabric group when every choice in it is free (or the options file calls it fabric)
  let fabricGroup = null;
  const last = groups[groups.length - 1];
  const lastIsFabricByName = last && last.header && /fabric|colou?r|finish/i.test(last.header);
  if (last && (lastIsFabricByName || last.choices.every(c => c.free))) {
    if (lastIsFabricByName && last.choices.some(c => !c.free) && !coverage) { /* priced: treated as options below */ }
    else if (lastIsFabricByName && coverage) {
      const priced = last.choices.some(c => coverage.groups.flatMap(g => g.choices).find(x => x.name === c.name)?.entries.some(e => e.price > EPS));
      if (priced) { out.status = 'blocked'; out.warnings.push('A fabric has a price: needs a decision (it would have to be a variant)'); }
      else { fabricGroup = last; groups = groups.slice(0, -1); }
    } else { fabricGroup = last; groups = groups.slice(0, -1); }
  }
  out.fabrics = fabricGroup ? fabricGroup.choices.map(c => c.name) : [];

  // Match every choice in the option groups to sizes
  const optGroups = [];
  for (const g of groups) {
    const items = [];
    for (const c of g.choices) {
      c.fromOptions = !!coverage;
      const m = matchChoice(c, product, ctx, coverage);
      if (m.question) { m.question.product = product.handle; out.questions.push(m.question); continue; }
      if (m.how === 'options-file') {
        // remember it so other products with the same sizes, choice and prices can reuse it
        ctx.learn(learnKey(c.name, sizes, c.rows.map(r => r.price)), [...m.map.keys()]);
      }
      const free = [...m.map.values()].every(v => v.price === 0);
      for (const v of m.map.values()) if (v.freeByRule) ctx.noteFree(c.name, v.rawPrice, product.handle);
      items.push({ cfsName: c.name, map: m.map, how: m.how, free, ...suggestChoiceName(c.name, ctx.profile.names || {}) });
    }
    optGroups.push({ header: g.header, items });
  }
  if (out.questions.length) { out.status = 'needs-answers'; return out; }

  // Shopify allows 3 options: Size plus at most two more. With more than two groups, everything after
  // the first is combined into one "Extras" option (as MA Living does with footend + winged headboard).
  const used = new Set(['Size']);
  out.optionNames = [];
  const nameOpt = (g, idx) => {
    const key = g.header || g.items.map(i => i.cfsName).join('|');
    let n = (ctx.profile.optionNames || {})[key] || suggestOptionName(g.items.map(i => i.cfsName), g.header) || `Option ${idx + 1}`;
    while (used.has(n)) n = `${n} ${idx + 1}`;
    used.add(n);
    out.optionNames.push({ key, name: n, choices: g.items.map(i => i.cfsName) });
    return n;
  };
  const groupsWithChoices = optGroups.filter(g => g.items.length);
  const separate = groupsWithChoices.length > 2 ? groupsWithChoices.slice(0, 1) : groupsWithChoices;
  const extras = groupsWithChoices.length > 2 ? groupsWithChoices.slice(1) : null;
  if (extras) out.warnings.push(`More than 3 options: ${extras.length} groups were combined into one "Extras" option`);

  // A slot is one Shopify option (after Size): a list of choices per size, each with a label, a price and SKU ids
  const slots = separate.map((g, i) => ({
    name: nameOpt(g, i),
    pick: size => g.items.filter(it => it.map.has(size)).map(it => {
      const v = it.map.get(size);
      return { label: it.name || it.cfsName, price: v.price, ids: [v.id] };
    }),
  }));
  if (extras) {
    used.add('Extras');
    slots.push({
      name: 'Extras',
      pick: size => {
        let acc = [{ parts: [], price: 0, ids: [] }];
        for (const g of extras) {
          const next = [];
          for (const a of acc) for (const it of g.items) {
            const v = it.map.get(size);
            if (!v) continue;
            // the plain default (e.g. "without winged headboard") adds no name and no SKU part
            next.push({ parts: it.free || !it.name ? a.parts : [...a.parts, it.name], price: a.price + v.price, ids: it.free ? a.ids : [...a.ids, v.id] });
          }
          acc = next;
        }
        return acc.map(a => ({ label: comboName(a.parts, ctx.profile.comboNames || {}), price: a.price, ids: a.ids }));
      },
    });
  }

  const sizePrice = Object.fromEntries(product.sizes.map(s => [s.name, s.price]));
  const sizeId = Object.fromEntries(product.sizes.map(s => [s.name, s.id]));
  const seen = new Set();
  const optionValues = { Size: sizes };
  for (const sl of slots) optionValues[sl.name] = [];
  const add = (list, v) => { if (!list.includes(v)) list.push(v); };

  for (const s of sizes) {
    // every combination of one choice per slot that exists for this size
    let acc = [{ opts: { Size: s }, price: sizePrice[s], ids: [] }];
    let sold = true;
    for (const sl of slots) {
      const picks = sl.pick(s);
      if (!picks.length) { out.warnings.push(`${s}: no ${sl.name} choice is sold in this size, so no variants`); sold = false; break; }
      acc = acc.flatMap(a => picks.map(p => ({ opts: { ...a.opts, [sl.name]: p.label }, price: a.price + p.price, ids: [...a.ids, ...p.ids] })));
    }
    if (!sold) continue;
    for (const a of acc) {
      const sku = ['UD', product.pid, sizeId[s], ...a.ids].join('-');
      if (seen.has(sku)) { out.warnings.push(`Duplicate variant SKU ${sku}`); continue; }
      seen.add(sku);
      for (const [k, v] of Object.entries(a.opts)) add(optionValues[k], v);
      out.variants.push({ options: a.opts, price: money(a.price), sku });
    }
  }
  out.options = Object.entries(optionValues).map(([name, values]) => ({ name, values }));
  out.groups = groupsWithChoices.map(g => ({ header: g.header, choices: g.items.map(i => ({ cfs: i.cfsName, store: i.name, how: i.how, known: i.known, note: i.note })) }));
  oddPriceWarnings(out, groupsWithChoices, sizes, product);
  if (!out.variants.length) { out.status = 'blocked'; out.warnings.push('No variants could be made'); }
  return out;
}

function analyse({ exportData, optionsMap = new Map(), profile = {} }) {
  const learned = new Map();
  const freeByRule = new Map();
  const ctx = {
    optionsMap, profile, answers: profile.answers || {}, learned,
    learn: (k, v) => { if (!learned.has(k)) learned.set(k, v); },
    noteFree: (choice, price, handle) => {
      const k = `${choice}|${price}`;
      if (!freeByRule.has(k)) freeByRule.set(k, { choice, price, products: new Set() });
      freeByRule.get(k).products.add(handle);
    },
  };
  // Pass 1: products covered by an options file teach the others
  const order = [...exportData.products].sort((a, b) => Number(optionsMap.has(String(b.pid))) - Number(optionsMap.has(String(a.pid))));
  const results = new Map();
  for (const p of order) results.set(p.handle, analyseProduct(p, ctx));
  const products = exportData.products.map(p => ({ ...results.get(p.handle), src: p }));

  // Questions: one per choice + size list + number of prices, with the products and ranges it covers
  const qmap = new Map();
  for (const p of products) for (const q of p.questions) {
    if (!qmap.has(q.key)) qmap.set(q.key, { ...q, products: [], ranges: new Set() });
    const e = qmap.get(q.key);
    e.products.push(p.handle);
    e.ranges.add(p.src.head['Mapped Range Name'] || '');
  }
  const questions = [...qmap.values()].map(q => ({ ...q, ranges: [...q.ranges] }));
  const stats = {
    products: products.length,
    variants: products.reduce((a, p) => a + p.variants.length, 0),
    needAnswers: products.filter(p => p.status === 'needs-answers').length,
    blocked: products.filter(p => p.status === 'blocked').length,
  };
  return { products, questions, freeByRule: [...freeByRule.values()].map(f => ({ ...f, products: f.products.size })), stats };
}

module.exports = { analyse, analyseProduct, groupChoices, questionKey, learnKey };

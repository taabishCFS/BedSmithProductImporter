/**
 * Read a CFS options file. It says which size each add-on price belongs to:
 *   iProduct Id, Option, Price, headerTxt (group name), iProAttrParentId (size ID, or a comma list of size IDs)
 * -> Map<productId, { groups: [{ header, choices: [{ name, entries: [{ sizeId, price }] }] }] }>
 * The first block of a product has a blank iProduct Id (its title row) and is skipped.
 */
function readOptionsFile({ rows }) {
  const out = new Map();
  for (const r of rows) {
    const pid = String(r['iProduct Id'] || r['Product Id'] || '').trim();   // the 'Froogle Variant' feed calls it Product Id
    const name = String(r.Option || '').trim();
    const header = String(r.headerTxt || '').trim();
    if (!pid || !name || !header) continue;
    if (!out.has(pid)) out.set(pid, { groups: [] });
    const prod = out.get(pid);
    let g = prod.groups.find(x => x.header === header);
    if (!g) { g = { header, choices: [] }; prod.groups.push(g); }
    let c = g.choices.find(x => x.name === name);
    if (!c) { c = { name, entries: [] }; g.choices.push(c); }
    const price = Number(r.Price || 0);
    String(r.iProAttrParentId || '').split(',').map(s => s.trim()).filter(Boolean)
      .forEach(sizeId => c.entries.push({ sizeId, price }));
  }
  return out;
}

/** Merge several options files (any number may be uploaded) */
function mergeOptions(maps) {
  const out = new Map();
  for (const m of maps) for (const [k, v] of m) if (!out.has(k)) out.set(k, v);
  return out;
}

module.exports = { readOptionsFile, mergeOptions };

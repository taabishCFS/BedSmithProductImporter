/** Small naming rules shared by the plan and the run: fabric handles, sample SKUs, fabric family. */
const { slug } = require('../cfs/fields');

const fabricHandle = (brandHandle, name) => `${brandHandle}-${slug(name)}`;
const sampleSku = name => `SAMPLE-${String(name).toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '')}`;

/** Family = the word shared by several fabrics ("Dove Carina Linen" -> Carina). The team can change it. */
function suggestFamilies(names) {
  const STOP = new Set(['fabric', 'the', 'and', 'of']);
  const words = n => n.split(/\s+/).filter(w => !STOP.has(w.toLowerCase()));
  const count = new Map();
  for (const n of names) for (const w of new Set(words(n).map(w => w.toLowerCase()))) count.set(w, (count.get(w) || 0) + 1);
  const out = new Map();
  for (const n of names) {
    const ws = words(n);
    const shared = ws.filter(w => count.get(w.toLowerCase()) >= 2).sort((a, b) => count.get(b.toLowerCase()) - count.get(a.toLowerCase()));
    out.set(n, shared[0] || ws[0] || n);
  }
  return out;
}

const MATTRESS_TYPE = { 'mattress-pocket-sprung': 'Pocket sprung', 'mattress-memory-foam': 'Memory foam', 'mattress-foam': 'Foam', 'mattress-hybrid': 'Hybrid', 'mattress-open-coil': 'Open coil' };

module.exports = { fabricHandle, sampleSku, suggestFamilies, MATTRESS_TYPE };

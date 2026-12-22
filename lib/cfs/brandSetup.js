/**
 * Saved brand setup: the store names and answers the team approved, kept per brand in a shop metafield
 * (bedsmith.brand_setups, JSON { "<brand key>": profile }) because Render's disk is wiped on every restart.
 */
const { createGql } = require('../../utils/shopifyGql');
const gql = createGql({ timeout: 30000, retryNetwork: true });

const NS = 'bedsmith', KEY = 'brand_setups';
const Q = `query { shop { id metafield(namespace: "${NS}", key: "${KEY}") { value } } }`;
const M = `mutation s($m: [MetafieldsSetInput!]!) { metafieldsSet(metafields: $m) { userErrors { field message } } }`;

/** Only these parts of a profile are saved */
function cleanProfile(p = {}) {
  const obj = o => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  const answers = {};
  for (const [k, v] of Object.entries(obj(p.answers))) if (Array.isArray(v) && v.every(x => typeof x === 'string')) answers[k] = v;
  const names = {};
  for (const [k, v] of Object.entries(obj(p.names))) if (v === null || typeof v === 'string') names[k] = v;
  const strMap = o => Object.fromEntries(Object.entries(obj(o)).filter(([, v]) => typeof v === 'string' && v.trim()).map(([k, v]) => [k, v.trim()]));
  const fabrics = {};
  for (const [name, f] of Object.entries(obj(p.fabrics))) {
    const o = {};
    if (typeof f?.family === 'string' && f.family.trim()) o.family = f.family.trim();
    if (typeof f?.colour === 'string' && /^#[0-9a-f]{6}$/i.test(f.colour.trim())) o.colour = f.colour.trim().toUpperCase();
    if (typeof f?.colourGroup === 'string' && f.colourGroup.trim()) o.colourGroup = f.colourGroup.trim();
    if (typeof f?.swatchUrl === 'string' && /^https:\/\//.test(f.swatchUrl.trim())) o.swatchUrl = f.swatchUrl.trim();
    if (Object.keys(o).length) fabrics[name] = o;
  }
  return { names, optionNames: strMap(p.optionNames), comboNames: strMap(p.comboNames), answers, fabrics };
}

async function readAll(client) {
  const d = await gql(client, Q);
  let all = {};
  try { all = JSON.parse(d.shop?.metafield?.value || '{}'); } catch (_) { all = {}; }
  return { shopId: d.shop.id, all };
}

async function load(client, brandKey) {
  const { all } = await readAll(client);
  return all[brandKey] ? cleanProfile(all[brandKey]) : null;
}

async function save(client, brandKey, profile) {
  const { shopId, all } = await readAll(client);
  all[brandKey] = { ...cleanProfile(profile), savedAt: new Date().toISOString() };
  const r = await gql(client, M, { m: [{ ownerId: shopId, namespace: NS, key: KEY, type: 'json', value: JSON.stringify(all) }] });
  const errs = r?.metafieldsSet?.userErrors || [];
  if (errs.length) throw new Error(`Saving the brand setup: ${errs.map(e => e.message).join('; ')}`);
  return cleanProfile(all[brandKey]);
}

module.exports = { load, save, cleanProfile, NS, KEY };

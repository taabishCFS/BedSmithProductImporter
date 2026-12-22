/**
 * Embedded-app login for The Bed Smith (no "Connect to Shopify" button).
 *
 * 1. App Bridge gives the page an ID token (a short-lived signed JWT, about 1 minute).
 * 2. The page sends it as "Authorization: Bearer <token>".
 * 3. verifyIdToken() checks it is genuine (HS256 with our client secret, plus exp, nbf, aud, iss, dest).
 * 4. exchangeToken() trades it once with Shopify for the store's offline access token ("token exchange").
 *    The access token is kept in memory only. After a restart the next request exchanges again,
 *    so nothing secret is stored on disk.
 *
 * Only the store in SHOPIFY_STORE is accepted, so no other store can use this app.
 */
const crypto = require('crypto');
const axios = require('axios');

const COMPACT_JWS = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
const CLOCK_SKEW_S = 10;
const tokens = new Map();   // shop -> access token (memory only)

const b64urlJson = s => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

function authError(message) {
  const e = new Error(message);
  e.status = 401;
  return e;
}

/** Returns the claims, or throws an error with status 401. */
function verifyIdToken(token, { secret = process.env.SHOPIFY_API_SECRET, apiKey = process.env.SHOPIFY_API_KEY,
  store = process.env.SHOPIFY_STORE, now = Date.now() } = {}) {
  // A stray space or line break pasted into Render's settings must not break the login
  secret = (secret || '').trim(); apiKey = (apiKey || '').trim(); store = (store || '').trim();
  if (!secret || !apiKey || !store) throw Object.assign(new Error('Server is not set up: SHOPIFY_API_KEY, SHOPIFY_API_SECRET and SHOPIFY_STORE are needed'), { status: 500 });
  if (typeof token !== 'string' || !COMPACT_JWS.test(token)) throw authError('Bad token format');
  const [h, p, sig] = token.split('.');
  let header, claims;
  try { header = b64urlJson(h); claims = b64urlJson(p); } catch (_) { throw authError('Bad token'); }
  if (header.alg !== 'HS256') throw authError('Bad token algorithm');

  const expected = crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest();
  const got = Buffer.from(sig, 'base64url');
  if (got.length !== expected.length || !crypto.timingSafeEqual(got, expected)) throw authError('Bad token signature');

  const nowS = Math.floor(now / 1000);
  if (typeof claims.exp !== 'number' || claims.exp + CLOCK_SKEW_S < nowS) throw authError('Token expired');
  if (typeof claims.nbf === 'number' && claims.nbf - CLOCK_SKEW_S > nowS) throw authError('Token not valid yet');
  if (claims.aud !== apiKey) throw authError('Token is for another app');
  const origin = `https://${store}`;
  if (claims.dest !== origin) throw authError('Token is for another store');
  if (claims.iss !== `${origin}/admin`) throw authError('Bad token issuer');
  return claims;
}

/** Turn an axios error into Shopify's own explanation (status + what Shopify said) */
function describeShopifyError(step, err) {
  const r = err.response;
  if (!r) return `${step}: ${err.message}`;
  let body = typeof r.data === 'string' ? r.data : JSON.stringify(r.data || {});
  body = body.replace(/\s+/g, ' ').slice(0, 300);
  return `${step} failed (HTTP ${r.status}): ${body}`;
}

const REFRESH_MARGIN_MS = 5 * 60 * 1000;   // renew when under 5 minutes are left

/** Keep a token pair in memory: { accessToken, refreshToken, expiresAt, refreshExpiresAt } */
function remember(store, data, now = Date.now()) {
  if (!data?.access_token) throw new Error('Shopify did not return an access token');
  const entry = {
    accessToken: data.access_token,
    refreshToken: data.refresh_token || null,
    expiresAt: data.expires_in ? now + data.expires_in * 1000 : null,
    refreshExpiresAt: data.refresh_token_expires_in ? now + data.refresh_token_expires_in * 1000 : null,
  };
  tokens.set(store, entry);
  return entry;
}

const form = o => new URLSearchParams(o).toString();
const FORM = { headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, timeout: 20000 };

async function callShopify(step, store, params) {
  try {
    const res = await axios.post(`https://${store}/admin/oauth/access_token`, form(params), FORM);
    return remember(store, res.data);
  } catch (err) {
    const e = new Error(describeShopifyError(step, err));
    e.status = 502;   // Shopify refused: logging in again will not help
    console.error(`  ✗ [login] ${e.message}`);
    throw e;
  }
}

/** ID token -> expiring offline access token (Shopify no longer accepts non-expiring ones) */
function exchangeToken(idToken, store = process.env.SHOPIFY_STORE) {
  return callShopify('Shopify token exchange', store, {
    client_id: process.env.SHOPIFY_API_KEY,
    client_secret: process.env.SHOPIFY_API_SECRET,
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: idToken,
    subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
    requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
    expiring: '1',
  });
}

/** Refresh token -> new pair. Use the new refresh token next time: Shopify retires the old one. */
function refreshToken(entry, store = process.env.SHOPIFY_STORE) {
  return callShopify('Shopify token refresh', store, {
    client_id: process.env.SHOPIFY_API_KEY,
    client_secret: process.env.SHOPIFY_API_SECRET,
    grant_type: 'refresh_token',
    refresh_token: entry.refreshToken,
  });
}

const fresh = (e, now) => e && (!e.expiresAt || e.expiresAt - REFRESH_MARGIN_MS > now);

/** For a request that carries an ID token: reuse the saved token while it is still good, else exchange again */
async function accessTokenFor(idToken, store = process.env.SHOPIFY_STORE, now = Date.now()) {
  const cur = tokens.get(store);
  if (fresh(cur, now)) return cur.accessToken;
  return (await exchangeToken(idToken, store)).accessToken;
}

/** For long jobs that run after the page is closed (no ID token): reuse or refresh the saved token */
async function accessTokenForJob(store = process.env.SHOPIFY_STORE, now = Date.now()) {
  const cur = tokens.get(store);
  if (fresh(cur, now)) return cur.accessToken;
  if (cur?.refreshToken && (!cur.refreshExpiresAt || cur.refreshExpiresAt > now)) return (await refreshToken(cur, store)).accessToken;
  const e = new Error('The saved Shopify login has expired. Open the app in Shopify admin and try again.');
  e.status = 401;
  throw e;
}

/** Forget the saved token (call when Shopify answers 401, so the next request exchanges again) */
function forgetToken(store = process.env.SHOPIFY_STORE) { tokens.delete(store); }

function clientFor(accessToken, store = process.env.SHOPIFY_STORE) {
  const version = process.env.SHOPIFY_API_VERSION || '2026-07';
  return { url: `https://${store}/admin/api/${version}/graphql.json`,
    headers: { 'X-Shopify-Access-Token': accessToken, 'Content-Type': 'application/json' } };
}

/** Express middleware for /api: checks the ID token, gets the access token, sets req.shopify (a client for utils/shopifyGql) */
async function requireSession(req, res, next) {
  try {
    const m = /^Bearer (.+)$/.exec(req.get('Authorization') || '');
    if (!m) throw authError('Missing token');
    const claims = verifyIdToken(m[1]);
    req.session = { shop: process.env.SHOPIFY_STORE, user: claims.sub || null };
    req.shopify = clientFor(await accessTokenFor(m[1]));
    next();
  } catch (err) {
    const status = err.status || (err.response && err.response.status >= 400 && err.response.status < 500 ? 401 : 500);
    if (status === 401) res.set('X-Shopify-Retry-Invalid-Session-Request', '1');
    res.status(status).json({ error: err.message });
  }
}

module.exports = { describeShopifyError, verifyIdToken, exchangeToken, refreshToken, accessTokenFor, accessTokenForJob, remember, forgetToken, _tokens: tokens, clientFor, requireSession };

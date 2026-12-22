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

async function exchangeToken(idToken, store = process.env.SHOPIFY_STORE) {
  let res;
  try { res = await _exchange(idToken, store); } catch (err) {
    const e = new Error(describeShopifyError('Shopify token exchange', err));
    e.status = 502;   // Shopify refused: logging in again will not help
    console.error(`  ✗ [login] ${e.message}`);
    throw e;
  }
  return res;
}

async function _exchange(idToken, store) {
  const res = await axios.post(`https://${store}/admin/oauth/access_token`, {
    client_id: process.env.SHOPIFY_API_KEY,
    client_secret: process.env.SHOPIFY_API_SECRET,
    grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange',
    subject_token: idToken,
    subject_token_type: 'urn:ietf:params:oauth:token-type:id_token',
    requested_token_type: 'urn:shopify:params:oauth:token-type:offline-access-token',
  }, { timeout: 20000 });
  if (!res.data?.access_token) throw new Error('Shopify did not return an access token');
  tokens.set(store, res.data.access_token);
  return res.data.access_token;
}

async function accessTokenFor(idToken, store = process.env.SHOPIFY_STORE) {
  return tokens.get(store) || exchangeToken(idToken, store);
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

module.exports = { describeShopifyError, verifyIdToken, exchangeToken, accessTokenFor, forgetToken, clientFor, requireSession };

const test = require('node:test');
const assert = require('node:assert');
const axios = require('axios');

process.env.SHOPIFY_API_KEY = 'k';
process.env.SHOPIFY_API_SECRET = 's';
const S = 'thebedsmith.myshopify.com';
const sess = require('../lib/session');

let calls;
function fakeShopify(replies) {
  calls = [];
  axios.post = async (url, body) => {
    const params = Object.fromEntries(new URLSearchParams(body));
    calls.push({ url, params });
    const r = replies.shift();
    if (r instanceof Error) throw r;
    return { data: r };
  };
}
const pair = (n, over = {}) => ({ access_token: `shpat_${n}`, expires_in: 3600, refresh_token: `shprt_${n}`, refresh_token_expires_in: 7776000, ...over });
test.beforeEach(() => sess.forgetToken(S));

test('the exchange asks for an expiring offline token', async () => {
  fakeShopify([pair(1)]);
  assert.strictEqual(await sess.accessTokenFor('id.tok.en', S), 'shpat_1');
  const p = calls[0].params;
  assert.strictEqual(p.expiring, '1');
  assert.strictEqual(p.requested_token_type, 'urn:shopify:params:oauth:token-type:offline-access-token');
  assert.strictEqual(p.subject_token, 'id.tok.en');
});

test('a good token is reused, a nearly expired one is exchanged again', async () => {
  fakeShopify([pair(1), pair(2)]);
  const t0 = Date.now();
  await sess.accessTokenFor('a.b.c', S, t0);
  assert.strictEqual(await sess.accessTokenFor('a.b.c', S, t0 + 30 * 60 * 1000), 'shpat_1');
  assert.strictEqual(calls.length, 1);
  assert.strictEqual(await sess.accessTokenFor('a.b.c', S, t0 + 56 * 60 * 1000), 'shpat_2');   // under 5 min left
  assert.strictEqual(calls.length, 2);
});

test('a long job refreshes with the refresh token, no ID token needed, and keeps the new pair', async () => {
  fakeShopify([pair(1), pair(2)]);
  const t0 = Date.now();
  await sess.accessTokenFor('a.b.c', S, t0);
  assert.strictEqual(await sess.accessTokenForJob(S, t0 + 58 * 60 * 1000), 'shpat_2');
  assert.strictEqual(calls[1].params.grant_type, 'refresh_token');
  assert.strictEqual(calls[1].params.refresh_token, 'shprt_1');
  assert.strictEqual(sess._tokens.get(S).refreshToken, 'shprt_2');
});

test('a job with no saved login, or an expired refresh token, asks the user to reopen the app', async () => {
  await assert.rejects(sess.accessTokenForJob(S), { status: 401 });
  fakeShopify([pair(1)]);
  const t0 = Date.now();
  await sess.accessTokenFor('a.b.c', S, t0);
  await assert.rejects(sess.accessTokenForJob(S, t0 + 91 * 24 * 3600 * 1000), { status: 401 });
});

test('Shopify refusing the exchange gives a clear error with its reason', async () => {
  const err = Object.assign(new Error('x'), { response: { status: 400, data: { error: 'invalid_request' } } });
  fakeShopify([err]);
  await assert.rejects(sess.accessTokenFor('a.b.c', S), e => e.status === 502 && /token exchange failed \(HTTP 400\).*invalid_request/.test(e.message));
});

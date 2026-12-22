const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

const ENV = { secret: 'test-secret', apiKey: 'test-key', store: 'thebedsmith.myshopify.com' };
const NOW = Date.UTC(2026, 11, 22, 12, 0, 0);
const { verifyIdToken } = require('../lib/session');

const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64url');
function sign(claims, { secret = ENV.secret, alg = 'HS256' } = {}) {
  const h = b64({ alg, typ: 'JWT' }), p = b64(claims);
  return `${h}.${p}.${crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`;
}
const good = (over = {}) => ({ iss: `https://${ENV.store}/admin`, dest: `https://${ENV.store}`, aud: ENV.apiKey, sub: '42',
  exp: Math.floor(NOW / 1000) + 50, nbf: Math.floor(NOW / 1000) - 5, ...over });
const check = t => verifyIdToken(t, { ...ENV, now: NOW });

test('a genuine token is accepted', () => assert.strictEqual(check(sign(good())).sub, '42'));
test('wrong signature is rejected', () => assert.throws(() => check(sign(good(), { secret: 'other' })), { status: 401 }));
test('expired token is rejected', () => assert.throws(() => check(sign(good({ exp: Math.floor(NOW / 1000) - 60 }))), { status: 401 }));
test('token for another app is rejected', () => assert.throws(() => check(sign(good({ aud: 'x' }))), { status: 401 }));
test('token for another store is rejected', () => assert.throws(() => check(sign(good({ dest: 'https://evil.myshopify.com', iss: 'https://evil.myshopify.com/admin' }))), { status: 401 }));
test('bad issuer is rejected', () => assert.throws(() => check(sign(good({ iss: `https://${ENV.store}` }))), { status: 401 }));
test('not valid yet is rejected', () => assert.throws(() => check(sign(good({ nbf: Math.floor(NOW / 1000) + 600 }))), { status: 401 }));
test('alg none / wrong algorithm is rejected', () => assert.throws(() => check(sign(good(), { alg: 'none' })), { status: 401 }));
test('padded or non-compact tokens are rejected', () => {
  assert.throws(() => check('a.b'), { status: 401 });
  assert.throws(() => check(sign(good()) + '='), { status: 401 });
  assert.throws(() => check(undefined), { status: 401 });
});
test('missing server settings is a server error, not a login error', () => {
  assert.throws(() => verifyIdToken(sign(good()), { secret: '', apiKey: '', store: '', now: NOW }), { status: 500 });
});

test('spaces around the settings do not break the check', () => {
  const tok = sign(good());
  assert.strictEqual(verifyIdToken(tok, { secret: ` ${ENV.secret}\n`, apiKey: ` ${ENV.apiKey} `, store: ` ${ENV.store} `, now: NOW }).sub, '42');
});

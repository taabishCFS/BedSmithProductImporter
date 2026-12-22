const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');

process.env.SHOPIFY_API_KEY = 'test-key';
process.env.SHOPIFY_API_SECRET = 'test-secret';
process.env.SHOPIFY_STORE = 'thebedsmith.myshopify.com';
const app = require('../server');

let server, base;
test.before(() => new Promise(r => { server = app.listen(0, () => { base = `http://127.0.0.1:${server.address().port}`; r(); }); }));
test.after(() => server.close());

test('health check answers without a login', async () => {
  const r = await fetch(`${base}/health`);
  assert.strictEqual(r.status, 200);
});

test('every page renders inside the shared layout with the app key and menu', async () => {
  for (const p of ['/', '/fabrics', '/collections', '/review', '/runs']) {
    const r = await fetch(base + p);
    const html = await r.text();
    assert.strictEqual(r.status, 200, p);
    assert.match(html, /name="shopify-api-key" content="test-key"/, p);
    assert.match(html, /<ui-nav-menu>.*Import brand.*Fabrics.*Collections.*Review.*Runs/s, p);
    assert.ok(!html.includes('%'), `${p} still has an unfilled %placeholder%`);
  }
});

test('pages may only be framed by Shopify admin and the store', async () => {
  const r = await fetch(base + '/');
  assert.strictEqual(r.headers.get('content-security-policy'), 'frame-ancestors https://thebedsmith.myshopify.com https://admin.shopify.com');
});

test('the API refuses requests without a valid token', async () => {
  let r = await fetch(`${base}/api/me`);
  assert.strictEqual(r.status, 401);
  assert.strictEqual(r.headers.get('x-shopify-retry-invalid-session-request'), '1');
  r = await fetch(`${base}/api/me`, { headers: { Authorization: 'Bearer abc.def.ghi' } });
  assert.strictEqual(r.status, 401);
});

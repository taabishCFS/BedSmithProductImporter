require('dotenv').config();
const express = require('express');
const path = require('path');
const fs = require('fs');

const { requireSession } = require('./lib/session');
const apiRoutes = require('./routes/api');

const app = express();
const PORT = process.env.PORT || 3000;
app.disable('x-powered-by');

// The app may only be shown inside The Bed Smith's Shopify admin
app.use((req, res, next) => {
  const store = process.env.SHOPIFY_STORE || '';
  res.set('Content-Security-Policy', `frame-ancestors https://${store} https://admin.shopify.com`);
  res.set('X-Content-Type-Options', 'nosniff');
  next();
});

app.use(express.json({ limit: '10mb' }));
app.use('/assets', express.static(path.join(__dirname, 'public'), { maxAge: '5m' }));

app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

// ── Pages: one shared layout (App Bridge, Polaris, sidebar menu) around each view ──
const PAGES = [
  { path: '/', view: 'import', title: 'Import brand', script: 'import.js' },
  { path: '/update', view: 'update', title: 'Update brand', script: 'update.js' },
  { path: '/images', view: 'images', title: 'Images', script: 'images.js' },
  { path: '/fabrics', view: 'fabrics', title: 'Fabrics', script: 'fabrics.js' },
  { path: '/collections', view: 'collections', title: 'Collections' },
  { path: '/review', view: 'review', title: 'Review' },
  { path: '/runs', view: 'runs', title: 'Runs', script: 'runs.js' },
];
const read = f => fs.readFileSync(path.join(__dirname, 'views', f), 'utf8');
const esc = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

function renderPage(page) {
  const nav = PAGES.map(p => `<a href="${p.path}"${p.path === '/' ? ' rel="home"' : ''}>${esc(p.title)}</a>`).join('');
  return read('layout.html')
    .replace(/%SHOPIFY_API_KEY%/g, esc(process.env.SHOPIFY_API_KEY || ''))
    .replace(/%TITLE%/g, esc(page.title))
    .replace('%NAV%', nav)
    .replace('%BODY%', () => read(`${page.view}.html`))
    .replace('%SCRIPTS%', page.script ? `  <script src="/assets/${page.script}"></script>` : '');
}
for (const page of PAGES) app.get(page.path, (req, res) => res.type('html').send(renderPage(page)));

// Managed installation needs no callback, but the app config lists one
app.get('/auth/callback', (req, res) => res.redirect('/'));

// ── API: every call needs a valid Shopify ID token ──
app.use('/api', requireSession, apiRoutes);

app.use((req, res) => res.status(404).type('text').send('Not found'));

// Safety net: an unexpected error must not leak internals
app.use((err, req, res, next) => {
  console.error(`  ✗ [server] ${req.method} ${req.path}: ${err.message}`);
  res.status(err.status || 500).json({ error: err.status ? err.message : 'Server error' });
});

if (require.main === module) {
  app.listen(PORT, () => console.log(`✅ Bed Smith Import running at http://localhost:${PORT}`));
}
module.exports = app;

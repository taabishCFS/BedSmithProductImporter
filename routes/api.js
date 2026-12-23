const express = require('express');
const { createGql } = require('../utils/shopifyGql');
const { forgetToken, describeShopifyError } = require('../lib/session');

const router = express.Router();
const gql = createGql({ timeout: 30000, retryNetwork: true });

// Permissions the app config asks for (must match shopify.app.toml)
const REQUIRED_SCOPES = ['read_products', 'write_products', 'read_files', 'write_files', 'read_publications', 'write_publications',
  'write_online_store_navigation', 'read_locations', 'read_metaobjects', 'write_metaobjects',
  'read_metaobject_definitions', 'write_metaobject_definitions'];

// Who am I connected to, and does the app have every permission it needs?
router.get('/me', async (req, res, next) => {
  try {
    const d = await gql(req.shopify, `{ shop { name myshopifyDomain currencyCode }
      currentAppInstallation { accessScopes { handle } } }`);
    const granted = (d.currentAppInstallation?.accessScopes || []).map(s => s.handle);
    // Shopify grants the read scope along with a write scope
    const has = s => granted.includes(s) || (s.startsWith('read_') && granted.includes(`write_${s.slice(5)}`));
    res.json({ shop: d.shop, user: req.session.user, missingScopes: REQUIRED_SCOPES.filter(s => !has(s)) });
  } catch (err) {
    if (err.response?.status === 401) forgetToken();   // token revoked: exchange again next time
    const e = new Error(describeShopifyError('Shopify request', err));
    e.status = 502;
    console.error(`  ✗ [api/me] ${e.message}`);
    next(e);
  }
});

router.use('/import', require('./import'));
router.use('/images', require('./images'));

module.exports = router;

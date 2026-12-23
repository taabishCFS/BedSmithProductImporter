/* Shared page script: authenticated API calls, errors, and the connection check. */
async function api(path, options = {}, retried = false) {
  if (typeof shopify === 'undefined' || !shopify.idToken) {
    throw new Error('This page is not running inside Shopify admin');
  }
  const token = await shopify.idToken();   // short-lived; fetched fresh for each call
  const res = await fetch(path, {
    ...options,
    headers: { ...(options.headers || {}), Authorization: `Bearer ${token}`,
      ...(options.body && !(options.body instanceof FormData) ? { 'Content-Type': 'application/json' } : {}) },
  });
  if (!retried && res.headers.get('X-Shopify-Retry-Invalid-Session-Request')) return api(path, options, true); // token was stale: ask for a new one, once
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || (res.status >= 502 && res.status <= 504 ? `The server did not answer (${res.status}). It may be restarting or busy: wait a minute and try again.` : `Request failed (${res.status})`));
  return data;
}

function showError(message) {
  const el = document.getElementById('app-error');
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
}

async function checkConnection() {
  const status = document.getElementById('conn-status');
  if (!status) return;
  try {
    const me = await api('/api/me');
    status.textContent = `Connected to ${me.shop.name} (${me.shop.myshopifyDomain}), prices in ${me.shop.currencyCode}.`;
    const warn = document.getElementById('scope-warning');
    if (me.missingScopes.length) {
      warn.textContent = `The app is missing permissions: ${me.missingScopes.join(', ')}. Update the app's access in the Partner Dashboard, then reopen it.`;
      warn.hidden = false;
    }
  } catch (err) {
    status.textContent = 'Not connected.';
    showError(`${err.message}. Open this app from Shopify admin: Apps > Bed Smith Import.`);
  }
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', checkConnection);
else checkConnection();


/** Save a run's undo file to the computer (the server's copy is lost when Render restarts). Returns the file name, or null. */
async function downloadRunFile(runId) {
  try {
    if (!runId) return null;
    const token = await shopify.idToken();
    const res = await fetch(`/api/import/run-file?runId=${encodeURIComponent(runId)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return null;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(await res.blob());
    a.download = `undo-${runId}.json`;
    document.body.append(a); a.click(); a.remove();
    return a.download;
  } catch (_) { return null; }
}

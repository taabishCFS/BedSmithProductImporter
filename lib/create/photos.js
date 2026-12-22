/** Check that photo links load (plan: "check each link loads"). Concurrency-limited, results cached by the caller. */
const axios = require('axios');

async function checkOne(url, http) {
  try { const r = await http.head(url, { timeout: 20000, validateStatus: () => true }); if (r.status === 200) return true; if (r.status !== 405 && r.status !== 403) return false; } catch (_) { /* fall through */ }
  try { const r = await http.get(url, { timeout: 20000, headers: { Range: 'bytes=0-0' }, validateStatus: () => true, responseType: 'arraybuffer' }); return r.status === 200 || r.status === 206; } catch (_) { return false; }
}

async function checkPhotos(urls, { http = axios, known = new Map(), concurrency = 8, onProgress } = {}) {
  const todo = [...new Set(urls)].filter(u => !known.has(u));
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, todo.length) }, async () => {
    while (i < todo.length) { const u = todo[i++]; known.set(u, await checkOne(u, http)); onProgress && onProgress(++done, todo.length); }
  }));
  return known;
}

module.exports = { checkPhotos };

/** Background jobs, in memory. One write job at a time (dry runs may overlap nothing but are quick). */
const crypto = require('crypto');
const jobs = new Map();
let active = null;

function start(kind, fn) {
  if (active && !active.finishedAt && kind !== 'dry-run' && kind !== 'update-preview') { const e = new Error(`Another job is running (${active.kind}). Wait for it or stop it.`); e.status = 409; throw e; }
  const j = { id: crypto.randomBytes(6).toString('hex'), kind, startedAt: Date.now(), finishedAt: null, steps: [], progressData: null, result: null, error: null, stopRequested: false,
    step(t) { this.steps.push(t); if (this.steps.length > 30) this.steps.shift(); }, progress(p) { this.progressData = p; } };
  jobs.set(j.id, j);
  if (kind !== 'dry-run' && kind !== 'update-preview') active = j;
  while (jobs.size > 20) jobs.delete(jobs.keys().next().value);
  Promise.resolve().then(() => fn(j)).then(r => { j.result = r; }).catch(e => { j.error = e.message || String(e); console.error(`  ✗ [job ${kind}] ${j.error}`); }).finally(() => { j.finishedAt = Date.now(); });
  return j;
}
const get = id => jobs.get(String(id || ''));
const view = j => ({ id: j.id, kind: j.kind, done: !!j.finishedAt, steps: j.steps.slice(-8), progress: j.progressData || null, result: j.result, error: j.error, runId: j.runId || null, stopping: j.stopRequested });

module.exports = { start, get, view };

// Read-only server observability for the Diagnostics panel (docs/WORKSPACE.md#diagnostics, batch feat/residuals-platform2):
// hub process memory against the hub budgets, event-loop delay (read from hub-metrics.mjs), the stall watch, source health as the server holds it and the
// redacted tail of runtime/desk/server.log / server.err.log. Reads only those two log files (bounded from their end); never a
// credential file or any other path. Served by GET /api/desk/observability (server/hub.mjs).
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { getHeapStatistics } from 'node:v8';
import { memoryReport } from './replay-budgets.mjs';

export const LOG_LINES = 200, ERR_LINES = 50, MAX_READ_BYTES = 256 * 1024;
const KEYS = '(?:access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|api[_-]?key|apikey|authorization|password|passwd|pwd|secret|token|credentials?)';
const QUOTED = new RegExp('("' + KEYS + '"\\s*:\\s*)"[^"]*"', 'gi');
const PLAIN = new RegExp('(\\b' + KEYS + '\\b\\s*[=:]\\s*)((?!(?:Bearer|Basic)\\s)(?:"[^"]*"|\'[^\']*\'|[^\\s,;&)}\\]]+))', 'gi');
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]+/gi;
const LONG = /[A-Za-z0-9+/_-]{32,}={0,2}/g;
/** A log line with secrets replaced by [redacted] (rules: docs/WORKSPACE.md#diagnostics). */
export function redact(line) {
  return String(line).replace(QUOTED, '$1"[redacted]"').replace(BEARER, '$1 [redacted]').replace(PLAIN, '$1[redacted]').replace(LONG, '[redacted]');
}
/** The last `lines` lines of a file, reading at most `maxBytes` from its end; redacted. */
export async function tail(path, lines, maxBytes = MAX_READ_BYTES) {
  let fh;
  try { fh = await open(path, 'r'); } catch (e) { return { file: path.split(/[\\/]/).pop(), lines: [], state: e.code === 'ENOENT' ? 'not written yet' : 'unreadable (' + e.code + ')' }; }
  try {
    const { size } = await fh.stat(), start = Math.max(0, size - maxBytes), len = size - start, buf = Buffer.alloc(len);
    if (len) await fh.read(buf, 0, len, start);
    let text = buf.toString('utf8'); const parts = text.split(/\r?\n/);
    if (start > 0) parts.shift(); // a partial first line
    if (parts.length && parts[parts.length - 1] === '') parts.pop();
    const out = parts.slice(-lines).map(redact);
    return { file: path.split(/[\\/]/).pop(), bytes: size, lines: out, truncated: start > 0 || parts.length > lines, state: 'read' };
  } finally { await fh.close(); }
}
/**
 * Event-loop delay as the hub's metrics measure it (server/desk/hub-metrics.mjs loopFigures; residuals-final item 8): one
 * measurement for both routes (GET /api/desk/metrics and this report). Without the metrics object: not measured (stated).
 */
export function loopDelay(metrics) {
  if (!metrics || typeof metrics.loopFigures !== 'function') return { p50: null, p99: null, max: null, samples: 0, window: 'not measured (hub metrics not running)', lastMinute: null, maxLagMs: null };
  return metrics.loopFigures();
}
/**
 * The observability report. desk: the DeskService (or null when the desk is disabled); deskDir: runtime/desk; metrics: the hub's
 * HubMetrics (its event-loop figures are reported, not measured again).
 * memory/heapLimit are injectable for tests.
 */
/** Each connected window's latest JS heap report (service.mjs noteWindowMemory), plain fields only; connections without one are skipped. */
export function windowReports(clients) {
  const out = [];
  for (const c of clients || []) { const w = c && typeof c === 'object' ? c.memory : null; if (w) out.push({ label: w.label, used: w.used, total: w.total, limit: w.limit, peak: w.peak, first: w.first, since: w.since, at: w.at }); }
  return out;
}
export async function observability({ desk, deskDir, metrics = null, memory = () => process.memoryUsage(), heapLimit = () => getHeapStatistics().heap_size_limit, now = () => Date.now() }) {
  const m = memory();
  const budgets = memoryReport({ heapUsed: m.heapUsed, rss: m.rss });
  const sw = desk?.stallWatch;
  const [log, errLog] = deskDir ? await Promise.all([tail(join(deskDir, 'server.log'), LOG_LINES), tail(join(deskDir, 'server.err.log'), ERR_LINES)]) : [null, null];
  const sources = {};
  for (const [name, s] of Object.entries(desk?.sourceStatus || {})) sources[name] = { state: s?.state ?? 'unknown', reason: s?.reason ?? '', detail: s?.detail ? redact(s.detail) : '' };
  return {
    at: new Date(now()).toISOString(), readOnly: true,
    process: { pid: process.pid, uptimeS: Math.round(process.uptime()), node: process.version },
    memory: { heapUsed: m.heapUsed, heapTotal: m.heapTotal, heapLimit: heapLimit(), rss: m.rss, external: m.external, postGc: false, heapBudget: budgets.heapBudget, heapOver: budgets.heapOver, rssBudget: budgets.rssBudget, rssOver: budgets.rssOver, pressure: budgets.pressure },
    eventLoop: loopDelay(metrics),
    stalls: sw ? { thresholdMs: sw.thresholdMs, running: sw.timer != null, last: sw.stalls.slice(-20) } : null,
    sources,
    recorder: desk?.recorder ? { enabled: desk.recorder.enabled, lines: desk.recorder.lines, failures: desk.recorder.failures, recovered: desk.recorder.recovered?.length ?? 0 } : null,
    markets: desk?.markets ? desk.markets.size : 0, clients: desk?.clients ? desk.clients.size : 0, windows: windowReports(desk?.clients),
    logs: { server: log, errors: errLog },
  };
}

// The hub's side of the launcher's supervisor (scripts/desk/supervisor.mjs; batch fix/launcher-supervision). When the hub
// runs under the supervisor it has an IPC channel (process.send): it reports 'ready' after it listens, 'stopping' when a
// stop was asked for (the launcher's shutdown request or a signal: no restart follows), and its memory figures every 10 s
// (logged by the supervisor if the hub dies unexpectedly). A hub restarted after an unexpected exit receives the notice
// TRADEDESK_RESTART_NOTICE and shows one line in the desk's Diagnostics. Without a supervisor all of this does nothing.
// Heartbeat (perf/start-and-live-budgets; docs/DEFINITIONS.md#hub-watchdog): the supervisor sends { t: 'ping', id } every 5 s
// and the hub answers { t: 'pong', id } from its event loop — a hub that is busy answers late, a hub whose event loop no
// longer runs never answers. 'ready' says the hub answers pings (heartbeat: 1), so a supervisor never watches a hub that
// cannot answer.
import { totalmem } from 'node:os';
import { getHeapStatistics } from 'node:v8';

export const METRICS_EVERY_MS = 10e3;
const two = n => String(n).padStart(2, '0');
/** HH:MM in the desk PC's local time. */
export const localHHMM = ms => { const d = new Date(ms); return two(d.getHours()) + ':' + two(d.getMinutes()); };

/** The one-line desk notice for a restart: "restarted after an unexpected exit at HH:MM (report: …)", or after a hub that stopped answering. */
export function restartNoticeText(n, hhmm = localHHMM) {
  if (n.cause === 'hung') return 'restarted at ' + hhmm(n.exitedAtMs) + ' after the hub stopped answering its heartbeat for ' + Math.round((n.silentMs ?? 0) / 1000) + ' s (ended by the supervisor)';
  return 'restarted after an unexpected exit at ' + hhmm(n.exitedAtMs) + ' (report: ' + (n.report || 'none written') + ')';
}
/** The restart notice the supervisor passed (JSON in TRADEDESK_RESTART_NOTICE), with its text; null when none or invalid. */
export function readRestartNotice(env = process.env, hhmm = localHHMM) {
  const raw = env.TRADEDESK_RESTART_NOTICE;
  if (!raw || raw.length > 4000) return null;
  let n; try { n = JSON.parse(raw); } catch { return null; }
  if (!n || typeof n !== 'object' || !Number.isFinite(n.exitedAtMs) || !(n.report === null || typeof n.report === 'string')) return null;
  const out = { exitedAtMs: n.exitedAtMs, code: Number.isInteger(n.code) ? n.code : null, signal: typeof n.signal === 'string' ? n.signal : null, report: n.report, restarts: Number.isInteger(n.restarts) ? n.restarts : null };
  if (n.cause === 'hung') Object.assign(out, { cause: 'hung', silentMs: Number.isFinite(n.silentMs) ? n.silentMs : null });
  return { ...out, text: restartNoticeText(out, hhmm) };
}
/** One startup line for server.log: Node version, the V8 heap limit the hub runs with, PC memory, supervision. */
export function startupLine({ execArgv = process.execArgv, heapLimit = getHeapStatistics().heap_size_limit, total = totalmem(), supervised = typeof process.send === 'function', version = process.version, threadpool = process.env.UV_THREADPOOL_SIZE } = {}) {
  const flag = execArgv.find(a => a.startsWith('--max-old-space-size='));
  return '[hub] Node ' + version + '; V8 heap limit ' + Math.round(heapLimit / 1048576).toLocaleString('en-US') + ' MB (' + (flag ? flag : 'Node default: no --max-old-space-size') + '); PC memory '
    + (total / 1024 ** 3).toFixed(1) + ' GB; ' + (supervised ? 'supervised by the launcher (automatic restart after an unexpected exit)' : 'not supervised (no automatic restart)')
    + (execArgv.includes('--report-on-fatalerror') ? '; crash reports on' : '')
    + (threadpool ? '; threadpool ' + threadpool + ' threads' : ''); // (UV_THREADPOOL_SIZE: the launcher sets it, perf/reopen-desk)
}
/** Wire the hub to its supervisor (no-op without an IPC channel). Returns { ready(), stopping(id), stop() }. */
export function connectSupervisor({ proc = process, metrics, everyMs = METRICS_EVERY_MS } = {}) {
  if (typeof proc.send !== 'function') return { supervised: false, ready() {}, stopping() {}, stop() {} };
  const post = m => { try { if (proc.connected !== false) proc.send(m); } catch { /* supervisor gone: the hub keeps running */ } };
  proc.channel?.unref?.(); // the channel never keeps the hub alive
  proc.on?.('disconnect', () => {}); // a supervisor that went away is not an error
  const timer = setInterval(() => post({ t: 'metrics', ...metrics.brief() }), everyMs); timer.unref?.();
  // The heartbeat: answered on the event loop (a message handler), so the answer comes as soon as the loop is free.
  proc.on?.('message', m => { if (m && m.t === 'ping') post({ t: 'pong', id: m.id }); });
  proc.channel?.unref?.(); // (a 'message' listener refs the channel; the explicit unref keeps it from holding the hub alive)
  return {
    supervised: true,
    ready: () => { post({ t: 'ready', pid: proc.pid, heartbeat: 1 }); post({ t: 'metrics', ...metrics.brief() }); },
    stopping: id => post({ t: 'stopping', id }),
    stop: () => clearInterval(timer),
  };
}
/**
 * Test mode for the desk checklist (TRADEDESK_CRASH_TEST; the supervisor passes it to the first hub only):
 * 'uncaught' throws an uncaught exception, 'oom' grows the heap until V8 fails (a fatal error). Both write a crash report.
 */
export function crashTest(mode, delayMs = 1000) {
  if (mode === 'uncaught') setTimeout(() => { throw Error('TradeDesk crash test (TRADEDESK_CRASH_TEST=uncaught)'); }, delayMs);
  else if (mode === 'oom') setTimeout(() => { const keep = []; const grow = () => { for (let i = 0; i < 20; i++) keep.push(new Array(1e5).fill(Math.random())); setImmediate(grow); }; grow(); }, delayMs);
  else return false;
  console.error('[hub] crash test ' + mode + ' armed (TRADEDESK_CRASH_TEST)');
  return true;
}

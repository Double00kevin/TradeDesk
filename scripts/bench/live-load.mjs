// A heavy live feed inside a DeskService, for measuring replay seeks under live load (perf/seek-under-load). Offline only:
// the desk's own simulator source ('sim', the reference adapter) at a high message rate on many instruments, watched with
// depth and MBO like the desk's live instruments, recorded by the desk's recorder (desk.start() must have run), and one
// live client window watching every live market (so the 50 ms flush sends their ticks as it does on the desk).
//
// Live latency here: a line's source time (the simulator stamps the time it was due) → the flush that sends that market's
// tick to the live window. It includes every delay the event loop adds: a late simulator pump (as a late read of the
// bridge pipe on the desk), a late flush, the time to apply the lines. Reported per phase (p50 / p95 / p99 / max, ms).
//
// options: N further recorded streams (as the desk's option contracts: up to 240 per futures gamma view, plus Schwab's),
// each `optionRate` quote lines a second written straight to the recorder — every stream is its own gzip member and file,
// flushed every 5 s (Recorder.flush). Threadpool wait: a trivial fs job queued every 50 ms (the libuv threadpool, 4 threads
// unless UV_THREADPOOL_SIZE says otherwise, also runs zlib, file reads/writes and Web Crypto digests); its time to complete.
//
// resnapshotMs: every so often the live window is sent a fresh snapshot of every live market (as after trade corrections, a
// backlogged window or a reconnect on the desk); a live market with a large tape builds its snapshot in pieces, so live
// snapshot builds are in flight much of the time — the background pieces a seek shares the event loop with.
import { SIM_CONTRACTS } from '../../server/desk/simulator.mjs';
import { access } from 'node:fs/promises';

/**
 * Start the live load. rate: the simulator's messages per second per unit activity (default desk 600; ES/NQ have activity 1);
 * n: live instruments (≤ 16). Returns { stop(), phase(label), report() }.
 */
export async function startLiveLoad(desk, { rate = 6000, n = 12, options = 0, optionRate = 5, resnapshotMs = 0 } = {}) {
  const sim = desk.sources.get('sim'); sim.rate = rate;
  const ids = SIM_CONTRACTS.slice(0, n).map(s => 'sim|' + (/^(CL|NG)/.test(s) ? 'NYMEX' : /^(GC|SI|HG)/.test(s) ? 'COMEX' : /^(ZN|ZB|YM)/.test(s) ? 'CBOT' : 'CME') + ':' + s);
  const stats = new Map(); let label = 'idle';
  const cur = () => { let s = stats.get(label); if (!s) stats.set(label, s = { lat: [], lines: 0, t0: performance.now(), ms: 0 }); return s; };
  // First line of each market since its last flush (source time, ms): what the next tick to the live window carries.
  const pending = new Map();
  const handle = desk.handle.bind(desk);
  desk.handle = (name, line) => {
    if (name === 'sim' && typeof line[1] === 'string' && !(line[0] === 'T' && line[2] === 'H')) { /* history rows are not live data */ cur().lines++; const id = 'sim|' + line[1]; if (!pending.has(id)) { const t = srcMs(line); if (t) pending.set(id, t); } }
    return handle(name, line);
  };
  const client = { name: 'live', watching: new Set(), stale: new Set(), ws: { bufferedAmount: 0, send: text => tick(String(text)), sendParts: () => {} }, send: () => {} };
  const tick = text => {
    const m = /^\{"t":"tick","id":"([^"]+)"/.exec(text); if (!m) return;
    const t = pending.get(m[1]); if (t == null) return;
    pending.delete(m[1]); cur().lat.push(Date.now() - t);
  };
  for (const id of ids) { await desk.addInstrument(id, { depth: true, mbo: true }); client.watching.add(id); let set = desk.watchers.get(id); if (!set) desk.watchers.set(id, set = new Set()); set.add(client); }
  const timers = [];
  if (options) {
    const keys = Array.from({ length: options }, (_, i) => 'CME:OPT' + String(i).padStart(4, '0'));
    let k = 0;
    timers.push(setInterval(() => { // optionRate lines per stream per second, spread over 20 ms ticks
      const per = Math.max(1, Math.round(options * optionRate / 50)), now = Date.now() * 1000;
      for (let j = 0; j < per; j++) { const key = keys[k++ % keys.length]; desk.recorder?.write('sim', ['BB', key, j & 1 ? 'A' : 'B', 10 + (k % 40) * 0.05, 1 + (k % 9), 1, 0, now, 'U']); }
    }, 20));
  }
  if (resnapshotMs) timers.push(setInterval(() => { for (const id of ids) if (!client.holding?.get(id)) client.stale.add(id); }, resnapshotMs));
  const dir = desk.runtime;
  timers.push(setInterval(() => { const t = performance.now(); void access(dir).then(() => { const s = cur(); (s.pool ??= []).push(performance.now() - t); }, () => {}); }, 50));
  const pct = (a, p) => a.length ? a[Math.min(a.length - 1, Math.floor(p * a.length))] : null;
  return {
    ids,
    phase(l) { const s = stats.get(label); if (s) s.ms += performance.now() - s.t0; label = l; cur().t0 = performance.now(); },
    report() {
      const out = {};
      for (const [k, s] of stats) {
        const a = [...s.lat].sort((x, y) => x - y), ms = s.ms + (k === label ? performance.now() - s.t0 : 0);
        const q = [...(s.pool || [])].sort((x, y) => x - y), r = x => x == null ? null : Math.round(x);
        out[k] = { linesPerS: Math.round(s.lines / Math.max(1e-3, ms / 1000)), ticks: a.length, p50: r(pct(a, 0.5)), p95: r(pct(a, 0.95)), p99: r(pct(a, 0.99)), max: r(a.length ? a[a.length - 1] : null),
          pool: { p50: r(pct(q, 0.5)), p95: r(pct(q, 0.95)), max: r(q.length ? q[q.length - 1] : null) } };
      }
      return out;
    },
    async stop() { for (const t of timers) clearInterval(t); for (const id of ids) await desk.removeInstrument(id).catch(() => {}); sim.stop?.(); desk.handle = handle; },
  };
}
/** Source time (ms) of a simulator line: its µs timestamp field (trade/quote/book lines), else null. */
function srcMs(line) {
  for (const i of [7, 3, 8, 9, 6, 5]) { const v = line[i]; if (typeof v === 'number' && v > 1.6e15 && v < 2.2e15) return v / 1000; }
  return null;
}

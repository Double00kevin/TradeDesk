// Shared fixtures for the replay tests: hand-built and simulated recordings, a test desk, a
// desk window over the public protocol, and state comparison helpers.
import assert from 'node:assert/strict';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Simulator } from '../../server/desk/simulator.mjs';
import { Recorder, readRange } from '../../server/desk/recorder.mjs';
import { DeskService } from '../../server/desk/service.mjs';

export const HOUR = 3600e6;
export const H13 = Date.UTC(2026, 9, 6, 13) * 1000; // 2026-10-06 13:00:00 UTC, µs
export const A = 'CME:ESZ6', B = 'CME:NQZ6';
export const temp = () => mkdtemp(join(tmpdir(), 'td-replay-'));
export const trade = (key, exchUs, price, size, side) => ['T', key, 'U', exchUs, price, size, side, '', '', '', exchUs, 0, 0, 0];

/** Write hand-built lines [receiveUs, message] with the real Recorder (gzip, hour files). */
export async function recordLines(root, lines, source = 'sim') {
  const rec = new Recorder(root);
  for (const [t, m] of lines) rec.write(source, m, t);
  await rec.close();
  // A write the recorder could not complete fails here with its details (not later as a puzzling coverage result).
  assert.equal(rec.failures, 0, 'recorder failures: ' + JSON.stringify(rec.errors));
}

/**
 * A realistic two-instrument recording from the simulator: book images, MBO, trades, history
 * fill, quotes. Recorded 13:00:05–14:00 and 15:00–15:20 UTC (the 14:00 hour is a recorder
 * outage, followed by GAP lines and a fresh book image), with the recorder restarted at 13:30
 * (a second segment of the 13:00 hour, 13.p001). Both instruments share each pump's receive time,
 * so receive-time ties across instruments are everywhere. Every 10 minutes an ES print arrives
 * with an exchange time 2 s earlier than the one before it (out of order).
 */
export async function recordSimulated(root, { corrections = 0 } = {}) {
  let now = H13 + 5e6;
  const sim = new Simulator({ seed: 7, rate: 1.2, historyHours: 0.2, clock: () => now, corrections });
  let rec = new Recorder(root), recording = true, lastEs = 6000;
  sim.onLine(l => { if (l[0] === 'T' && l[1] === A && l[2] !== 'H') lastEs = l[4]; if (recording) rec.write('sim', l, now); });
  const subscribe = () => { for (const [i, k] of [A, B].entries()) sim.send({ op: 'sub', id: 10 + i, ex: 'CME', sym: k.split(':')[1] }); };
  subscribe();
  for (const [i, k] of [A, B].entries()) sim.send({ op: 'trades', id: 20 + i, ex: 'CME', sym: k.split(':')[1], start: 0 });
  for (let t = H13 + 6e6; t <= H13 + 2 * HOUR + 20 * 60e6; t += 1e6) {
    now = t;
    if (t === H13 + 0.5 * HOUR) { await rec.close(); assert.equal(rec.failures, 0, JSON.stringify(rec.errors)); rec = new Recorder(root); } // desk restart: the hour's next segment
    if (t === H13 + HOUR) recording = false; // outage: the whole 14:00 hour is missing
    if (t === H13 + 2 * HOUR) { recording = true; for (const k of [A, B]) rec.write('sim', ['GAP', k, 'recorder-outage'], now); subscribe(); }
    sim.pump(t);
    if (recording && (t - H13) % 600e6 === 0) rec.write('sim', trade(A, t - 2e6, lastEs, 1, 'S'), t);
  }
  await rec.close(); assert.equal(rec.failures, 0, 'recorder failures: ' + JSON.stringify(rec.errors));
  return { firstHour: H13, endUs: H13 + 2 * HOUR + 20 * 60e6 };
}

export async function allLines(root, key, fromUs, toUs) { const out = []; for await (const l of readRange(root, 'sim', key, fromUs, toUs)) out.push(l); return out; }

/**
 * A test desk over a fixture runtime. Its recording retention is the longest the settings allow (3,650 days): the fixtures
 * are recorded on fixed dates (H13 = 2026-10-06), and a desk start prunes days beyond the retention window (30 days by
 * default), so from 2026-11-06 a started desk deleted the fixture before the test read it. The retention rule itself is
 * tested on the Recorder with an explicit clock (desk-core, desk-replay-keyframes). The override holds only while the runtime
 * has no desk/settings.json: start() replaces the settings with that file's when one exists (as for replayKeyframes), so a
 * test that writes one must put the retention in it.
 */
export const FIXTURE_RETENTION_DAYS = 3650;
export function deskFor(runtime) {
  const d = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
  d.settings.recorder.retentionDays = FIXTURE_RETENTION_DAYS;
  return d;
}
/** A test desk that never writes or uses persisted keyframes (for tests of the in-memory and per-replay checkpoint paths themselves). */
export function deskWithoutKeyframes(runtime) { const d = deskFor(runtime); d.settings.replayKeyframes = false; return d; }
/** Close a test desk's replays and wait for its pending saved-replay writes (before deleting its folder). */
// (Also the background seek-index builds a keyframe write-behind schedules: with the replay list now saved synchronously,
// a test reached its temp-folder removal while one was still writing — ENOTEMPTY; perf/start-and-live-budgets.)
export async function shutdown(...desks) { for (const d of desks) { for (const r of d.replays.values()) { clearTimeout(r.durableTimer); await r.durableWrite; while (r.keyframeBusy) await r.keyframeWrite; await r.keyframeWrite; r.session.close(); } await d.replayWrites; while (d.segmentIndexBusy) await d.segmentIndexing; } }
/** A desk window over the public message protocol: call(op, fields) → the reply. */
export function client(desk) {
  const waiting = new Map(); let rid = 0;
  const c = desk.attach({ bufferedAmount: 0, send(text) { const m = JSON.parse(text); if (m.t === 'reply') { waiting.get(m.rid)?.(m); waiting.delete(m.rid); } }, close() {}, onmessage: null, onclose: null });
  return { call: (op, fields = {}) => new Promise(res => { const id = ++rid; waiting.set(id, res); c.ws.onmessage(JSON.stringify({ op, rid: id, ...fields })); }) };
}
/**
 * The hand-built two-instrument fixture (used by several tests). t0 = 13:10:00.5 UTC.
 *   t0      ES B 2 @6000.25 | NQ S 1 @21000      (tie: ES first)
 *   t0+1s   ES S 3 @6000 (exchange time t0−0.5 s) | ES GAP   (tie)
 *   t0+2s   NQ B 4 @21000.25
 *   t0+125s ES B 1 @6000.5
 */
export const T0 = H13 + 600e6 + 500e3;
export function handLines() {
  return [
    [T0, trade(A, T0, 6000.25, 2, 'B')], [T0, trade(B, T0, 21000, 1, 'S')],
    [T0 + 1e6, trade(A, T0 - 500e3, 6000, 3, 'S')], [T0 + 1e6, ['GAP', A, 'bridge-reconnect']],
    [T0 + 2e6, trade(B, T0 + 2e6, 21000.25, 4, 'B')], [T0 + 125e6, trade(A, T0 + 125e6, 6000.5, 1, 'B')],
  ];
}
export const counts = (desk, r) => r.ids.map(id => desk.markets.get(id).tape.length);
/** The message the session will apply next (key + message), or null at the end. */
export const nextMessage = r => { const i = r.session.nextIndex(); return i < 0 ? null : r.session.keys[i] + ' ' + JSON.stringify(r.session.pending[i].slice(1)); };
export const digests = (desk, r) => r.ids.map(id => desk.markets.get(id).stateDigest());
/** Equal digests; on a difference, report the first differing path (much easier to read than two long strings). */
export function sameState(x, y) {
  for (let i = 0; i < x.length; i++) {
    if (x[i] === y[i]) continue;
    const walk = (a, b, path) => {
      if (JSON.stringify(a) === JSON.stringify(b)) return null;
      if (a && b && typeof a === 'object' && typeof b === 'object') { for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) { const d = walk(a[k], b[k], path + '.' + k); if (d) return d; } }
      return path + ': ' + JSON.stringify(a)?.slice(0, 200) + ' ≠ ' + JSON.stringify(b)?.slice(0, 200);
    };
    assert.fail('instrument ' + i + ' differs at ' + walk(JSON.parse(x[i]), JSON.parse(y[i]), '$'));
  }
}


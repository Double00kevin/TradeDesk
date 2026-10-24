// Own flow studies step 11a (docs/DEFINITIONS.md#flow, TD_DEFS 1): each definition's hand-worked validation example
// through the real calculation path, plus causality (a run on data truncated at C equals the incremental state at C),
// incremental = fresh, missing data (C2) and gaps (C7). Synthetic: offline evidence only, never acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { SpeedIndex, instantSpeed } from '../src/core/tapeflow.mjs';
import { PaceTracker, paceRun, SprintTracker, tapeSpeedBars, InstantSeries, stopSpotter, cumulativeIceStop, RollingQuantile, originalView, reconcileCorrections } from '../src/core/flowstudies.mjs';
import { WallTracker, ReloadTracker, LiquidityScan, LiquidityTracker, scanSample, scanWeight } from '../src/core/bookstudies.mjs';
import { computeStudy, OWN_STUDIES, OWN_FLOW_STUDIES } from '../src/core/studylib.mjs';

const S = 1e6, T = 36000 * S; // a whole second, µs
const tapeOf = rows => { const t = new Tape(64); for (const r of rows) t.push(...r); return t; };
/** A copy of the rows of `tape` with time ≤ cutUs (the recording truncated at C). */
const cutTape = (tape, cutUs) => { const t = new Tape(64); for (let i = 0; i < tape.length && tape.time[i] <= cutUs; i++) t.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]); return t; };
const plain = x => JSON.parse(JSON.stringify(x));

// ---- RollingQuantile ------------------------------------------------------------------------------------------------

test('rolling quantile: median and nearest rank equal a sort, through adds, removes and growth', () => {
  const q = new RollingQuantile(4), vals = [];
  let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
  for (let i = 0; i < 2000; i++) {
    const v = Math.floor(rnd() * (i < 1000 ? 50 : 5000)); q.add(v); vals.push(v);
    if (i % 3 === 0) { const j = Math.floor(rnd() * vals.length); q.remove(vals[j]); vals.splice(j, 1); }
    if (i % 97 === 0 && vals.length) {
      const s = vals.slice().sort((a, b) => a - b), m = s.length >> 1;
      assert.equal(q.median(), s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
      assert.equal(q.rank(95), s[Math.max(0, Math.ceil(0.95 * s.length) - 1)]);
    }
  }
});

// ---- E08 TD Pace & Pressure -----------------------------------------------------------------------------------------

/** DEFINITIONS #td-pace validation: baseline 20/s for 40 minutes, the burst in the second before t, then the slowdown. */
function paceFixture() {
  const rows = [];
  for (let s = -2400; s <= -11; s++) rows.push([T + s * S + 0.5 * S, 5009, 20, s % 2 ? 1 : -1]);
  rows.push([T - 15 * S + 0.2 * S, 5009, 50, 1]); // r(t − 10 s) = (200 + 50) ÷ 10 = 25
  rows.sort((a, b) => a[0] - b[0]);
  // (t − 10 s, t]: first trade 5009 (sell 70), buys 200 @5010, 150 @5011, 30 @5012, unknown 30 @5011.
  rows.push([T - 0.5 * S, 5009, 70, -1], [T - 0.4 * S, 5010, 200, 1], [T - 0.3 * S, 5011, 150, 1], [T - 0.25 * S, 5011, 30, 0], [T - 0.2 * S, 5012, 30, 1]);
  const after = j => j < 20 ? 20 : j < 28 ? 16 : j === 28 ? 12 : j === 29 ? 0 : 20;
  for (let j = 0; j < 40; j++) if (after(j)) rows.push([T + j * S + 0.5 * S, 5010, after(j), j % 2 ? 1 : -1]);
  return rows;
}
test('TD Pace (E08): the validation example — buy acceleration at t (I 2.4, P 0.6889), level 5010 not absorption, slowdown and exhaustion at t + 30 s', () => {
  const tape = tapeOf(paceFixture()), r = new PaceTracker().update(tape).result();
  const at = r.t.indexOf(T);
  assert.equal(r.r[at], 48); assert.equal(r.b[at], 20); assert.ok(Math.abs(r.I[at] - 2.4) < 1e-12); assert.ok(Math.abs(r.P[at] - 310 / 450) < 1e-12);
  const acc = r.events.filter(e => e.kind === 'accel');
  assert.equal(acc.length, 1); assert.equal(acc[0].t, T); assert.equal(acc[0].d, 1);
  assert.equal(acc[0].level, 5010); assert.equal(acc[0].first, 5009); assert.equal(acc[0].extreme, 5012); assert.equal(acc[0].advance, 3); assert.equal(acc[0].absorption, false);
  assert.deepEqual(r.events.filter(e => e.kind !== 'accel').map(e => [e.kind, (e.t - T) / S, Math.round(e.I * 100) / 100]), [['slowdown', 30, 0.7], ['exhaustion', 30, 0.7]]);
  assert.deepEqual(r.levels.map(l => [l.tick, l.d, l.absorption, l.end]), [[5010, 1, false, null]]);
});
test('TD Pace: unknown-side volume changes the rate, not the pressure (C2); a 6 s gap in the window suppresses evaluation until a full window follows it (C7)', () => {
  const rows = paceFixture().map(r => r[3] === 0 ? [r[0], r[1], 60, 0] : r); // unknown 30 → 60
  const r = new PaceTracker().update(tapeOf(rows)).result(), at = r.t.indexOf(T);
  assert.equal(r.r[at], 51); assert.ok(Math.abs(r.P[at] - 310 / 450) < 1e-12);
  const gaps = [[(T - 8 * S) / 1000, (T - 2 * S) / 1000]];
  const g = new PaceTracker({}, () => 0, gaps).update(tapeOf(paceFixture())).result();
  assert.equal(g.events.length, 0, 'no acceleration: the baseline restarted at the gap');
  assert.ok(!g.t.some(t => t > T - 8 * S && t < T + 8 * S) && g.t.includes(T - 8 * S), 'no second whose window reaches into the gap is evaluated');
  assert.ok(g.t.includes(T + 8 * S) && g.I[g.t.indexOf(T + 8 * S)] === null, 'the first full window after the gap: baseline warming up again');
});
test('TD Pace: incremental equals fresh, and a run on the tape cut at C equals the state seen at C (three positions)', () => {
  const rows = paceFixture(), tape = new Tape(64), tr = new PaceTracker(), cuts = [T - 300 * S, T + 0.1 * S, T + 31 * S];
  let c = 0;
  for (const row of rows) {
    tape.push(...row); tr.update(tape);
    while (c < cuts.length && row[0] <= cuts[c] && (rows[rows.indexOf(row) + 1]?.[0] ?? Infinity) > cuts[c]) { assert.deepEqual(plain(tr.result()), plain(new PaceTracker().update(cutTape(tape, cuts[c])).result()), 'cut ' + c); c++; }
  }
  assert.equal(c, 3);
  assert.deepEqual(plain(tr.result()), plain(new PaceTracker().update(tapeOf(rows)).result()));
});
test('TD Pace (C6): a corrected print in the acceleration window marks the event revised; a cancel that removes it keeps it as withdrawn', () => {
  const tape = tapeOf(paceFixture()), i = tape.lowerBound(T - 0.4 * S); // buy 200 @5010
  tape.amend(i, 5010, 150, 1, FLAG.CORRECTED);
  let r = paceRun(tape);
  let acc = r.events.find(e => e.kind === 'accel'); assert.equal(acc.status, 'revised (correction)'); assert.equal(acc.r, 43);
  tape.amend(i, 5010, 200, 1, FLAG.CANCELLED); // cancelled: r = 28 → I 1.4, no acceleration now
  r = paceRun(tape); acc = r.events.find(e => e.kind === 'accel');
  assert.equal(acc.status, 'withdrawn (correction)'); assert.equal(acc.t, T);
  assert.equal(originalView(tapeOf([[1, 1, 1, 1]])), null);
});

// ---- Volume/Delta Sprint --------------------------------------------------------------------------------------------

function sprintRows(burst) {
  const rows = [];
  for (let s = -2400; s < -1; s++) { const odd = Math.abs(s) % 2; rows.push([T + s * S + 0.3 * S, 5000, odd ? 11 : 10, 1], [T + s * S + 0.6 * S, 5000, odd ? 4 : 5, -1]); }
  // Window (t − 10, t] = 9 normal seconds + the burst second t − 1.
  let buy = 0, sell = 0; for (let s = -10; s < -1; s++) { const odd = Math.abs(s) % 2; buy += odd ? 11 : 10; sell += odd ? 4 : 5; }
  const X = (burst.V - buy - sell + burst.D - (buy - sell)) / 2, Y = burst.V - buy - sell - X;
  rows.push([T - 0.7 * S, 5001, X, 1], [T - 0.4 * S, 5000, Y, -1], [T + 2 * S, 5000, 1, 1]);
  return rows;
}
test('Volume/Delta Sprint: median V 150 and |Δ| 60; V 520 → volume sprint, Δ +260 → buy delta sprint; Δ +170 → none', () => {
  const r = new SprintTracker().update(tapeOf(sprintRows({ V: 520, D: 260 }))).result(), at = r.t.indexOf(T);
  assert.deepEqual([r.V[at], r.D[at], r.medV[at], r.medD[at]], [520, 260, 150, 60]);
  assert.deepEqual(r.events.map(e => [e.kind, (e.t - T) / S, e.d]), [['volume', 0, 0], ['delta', 0, 1]]);
  const q = new SprintTracker().update(tapeOf(sprintRows({ V: 300, D: 170 }))).result();
  assert.equal(q.D[q.t.indexOf(T)], 170); assert.deepEqual(q.events, []);
  // Missing data (C2): no market → nulls with a reason, never 0.
  const off = computeStudy('tdsprint', [{ start: T, first: -1, last: -1, open: 1, high: 1, low: 1, close: 1, volume: 0 }]);
  assert.deepEqual(off.V, [null]); assert.match(off._status, /no market/);
});

// ---- Speed of Tape --------------------------------------------------------------------------------------------------

test('Speed of Tape: a 1-minute bar with 1,260 prints → 21 prints/s; a cancelled print is not counted; a correction changes no count', () => {
  const rows = []; for (let k = 0; k < 1261; k++) rows.push([T + Math.floor(k * 60 * S / 1261), 5000, 2, k % 2 ? 1 : -1]);
  const tape = tapeOf(rows); tape.amend(5, 5000, 2, 1, FLAG.CANCELLED); tape.amend(9, 5001, 7, 1, FLAG.CORRECTED);
  const bars = [{ start: T, first: 0, last: 1260 }];
  assert.deepEqual(tapeSpeedBars(bars, tape, 'prints', 60 * S), [21]);
  assert.deepEqual(tapeSpeedBars(bars, tape, 'contracts', 60 * S), [(1260 * 2 + 5) / 60]);
  // A non-time bar: start to the next bar's start; the forming bar: to its last print.
  const two = [{ start: T, first: 0, last: 9 }, { start: T + 10 * S, first: 10, last: 19 }];
  assert.equal(tapeSpeedBars(two, tape, 'prints')[0], 9 / ((two[1].start - T) / S));
  assert.equal(tapeSpeedBars([{ start: T, first: -1, last: -1 }], tape, 'prints')[0], null, 'history bars: unknown');
});
test('Speed of Tape (Instant): 48 prints in the last second against a p95 of 40 → 48/s, highlighted; the series equals instantSpeed at every sample', () => {
  const rows = []; for (let k = 0; k < 11 * 60 * 40; k++) rows.push([T + k * 25000, 5000, 1, k % 3 ? 1 : -1]);
  const end = T + 11 * 60 * S; for (let k = 0; k < 48; k++) rows.push([end + Math.floor(k * S / 48) + 1, 5000, 1, 1]);
  rows.push([end + 1.5 * S, 5000, 1, 1]);
  const tape = tapeOf(rows), s = new InstantSeries('prints').update(tape), j = s.s.indexOf(end + S);
  assert.deepEqual([s.v[j], s.p95[j], s.burst[j]], [48, 40, true]);
  const idx = new SpeedIndex(tape);
  for (const k of [0, 100, 2641, j - 3, j]) { const x = instantSpeed(idx, 'prints', s.s[k]); assert.deepEqual([s.v[k], s.p95[k], s.burst[k]], [x.value, x.p95, x.burst], 'sample ' + k); }
  // Incremental = fresh.
  const inc = new InstantSeries('orders'), grow = new Tape(64);
  for (const r of rows) { grow.push(...r); if (grow.length % 997 === 0) inc.update(grow); }
  inc.update(grow); const fresh = new InstantSeries('orders').update(tape);
  assert.deepEqual([inc.s, inc.v, inc.p95, inc.burst], [fresh.s, fresh.v, fresh.p95, fresh.burst]);
});

// ---- Stop Spotter ---------------------------------------------------------------------------------------------------

function stopFixture(endOffset = 40) {
  const rows = [[T - 600 * S, 5010, 1, 1], [T - 300 * S, 5020, 2, 1], [T - 5 * S, 5019, 1, -1]];
  const sweeps = [];
  for (let k = 0; k < 20; k++) sweeps.push({ id: 's' + k, kind: 'sweep', time: T - 590 * S + k * S, at: T - 590 * S + k * S, side: -1, size: k < 18 ? 100 : k === 18 ? 250 : 300, detail: { from: 4990, to: 4986, levels: 5 } });
  sweeps.push({ id: 'run', kind: 'sweep', time: T, at: T + 1000, side: 1, size: 380, detail: { from: 5019, to: 5022, levels: 4, stopRun: true } });
  rows.push([T, 5019, 100, 1], [T + 1, 5022, 280, 1], [T + 20 * S, 5023, 1, 1]);
  if (endOffset > 30) rows.push([T + endOffset * S, 5023, 1, 1]);
  return { tape: tapeOf(rows.sort((a, b) => a[0] - b[0])), sweeps };
}
test('Stop Spotter: session high 5020, buy sweep 5019→5022 of 380 with p95 250 → probable stop run through the session high; +30 s at 5023 → run continued', () => {
  const { tape, sweeps } = stopFixture(), ev = stopSpotter(sweeps, tape, [], () => 0, 'CME');
  const e = ev.find(x => x.id === 'run');
  assert.deepEqual([e.qualifies, e.pool, e.tick, e.p95, e.outcome, e.price], [true, 'session high', 5020, 250, 'run continued', 5023]);
  // Before +30 s of data the follow-through is pending (no future data); a size below p95 does not qualify.
  const early = stopFixture(25); assert.equal(stopSpotter(early.sweeps, early.tape, [], () => 0).find(x => x.id === 'run').outcome, 'pending');
  const small = stopFixture(); small.sweeps[20].size = 200; assert.equal(stopSpotter(small.sweeps, small.tape, [], () => 0).find(x => x.id === 'run').qualifies, false);
  // Fewer than 20 earlier sweeps: warming up (C8).
  const few = stopFixture(); few.sweeps.splice(0, 2); assert.equal(stopSpotter(few.sweeps, few.tape, [], () => 0).find(x => x.id === 'run').warming, true);
});

// ---- E19 cumulative iceberg / stop ----------------------------------------------------------------------------------

test('E19: iceberg cum 10:00 +40, 10:01 +20 (A\'s 70 counted once), stop −120; a correction at 10:02:05 reducing B to 35 books +15 there, cum 35, revised', () => {
  const m = 60 * S, base = T, bars = [0, 1, 2].map(k => ({ start: base + k * m }));
  const A = { id: 'A', kind: 'iceberg', side: 1, time: base + 5 * S, size: 70, hist: [[base + 5 * S, 40], [base + m + 10 * S, 70]] };
  const B = { id: 'B', kind: 'iceberg', side: -1, time: base + m + 30 * S, size: 50, hist: [[base + m + 30 * S, 50]] };
  const stop = { id: 'S', kind: 'sweep', side: -1, time: base + 40 * S, size: 120, detail: { stopRun: true } };
  let r = cumulativeIceStop([A, B, stop], bars);
  assert.deepEqual([r.iceCum, r.stopCum, r.revised], [[40, 20, 20], [-120, -120, -120], [false, false, false]]);
  r = cumulativeIceStop([A, { ...B, revisions: [[base + 2 * m + 5 * S, 35]] }, stop], bars);
  assert.deepEqual([r.iceInc, r.iceCum, r.revised], [[40, -20, 15], [40, 20, 35], [false, false, true]]);
  r = cumulativeIceStop([A, { ...B, withdrawn: base + 2 * m + 5 * S }, stop], bars);
  assert.deepEqual(r.iceCum, [40, 20, 70], 'withdrawn: B\'s −50 is reversed at the correction time');
  r = cumulativeIceStop([A, B, stop], bars, { mboAvailable: false });
  assert.deepEqual([r.iceCum, r.stopCum], [[null, null, null], [-120, -120, -120]], 'no MBO: iceberg series null, stops still work');
  r = cumulativeIceStop([A, B, stop], bars, { reset: 'anchor', anchorUs: base + m });
  assert.deepEqual([r.iceCum, r.stopCum], [[null, -20, -20], [null, 0, 0]]);
});

// ---- book fixtures --------------------------------------------------------------------------------------------------

/** Keyframe heat columns every `stepMs` from t0 to t1 (ms), levels from `book(tMs)` → [[tick, bid, ask], …]. */
function columnsOf(t0, t1, stepMs, book, e = 10) { const out = []; for (let t = t0; t <= t1 + 1e-9; t = Math.round((t + stepMs) * 1000) / 1000) { const r = []; for (const [k, b, a] of book(t)) r.push(k, b, a); out.push({ t, k: 1, r, e }); } return out; }
const Tms = T / 1000;

// ---- E10 TD Wall ----------------------------------------------------------------------------------------------------

function wallFixture(variant) {
  const book = t => {
    const s = (t - Tms) / 1000, lv = [];
    const wall = variant === 'pulled' ? (s < 11.75 ? 260 : 40) : s < 13 ? 260 : s < 14 ? 170 : s < 15.75 ? 100 : 50;
    const near = variant === 'pulled' ? true : s < 12 || s >= 18;
    if (near) lv.push([5002, 40, 0], [5001, 40, 0]);
    if (s >= 18 && variant !== 'pulled') lv.push([5004, 40, 0], [5003, 40, 0]);
    lv.push([5000, wall, 0]); for (let k = 4999; k >= 4990; k--) lv.push([k, 40, 0]);
    for (let k = 5005; k <= 5014; k++) lv.push([k, 0, 40]);
    return lv;
  };
  const cols = columnsOf(Tms, Tms + 25000, 250, book);
  const rows = variant === 'pulled' ? [[T + 11.5 * S, 5000, 20, -1]] : [[T + 12.5 * S, 5000, 90, -1], [T + 13.5 * S, 5000, 70, -1], [T + 15.5 * S, 5000, 50, -1]];
  for (let k = 0; k <= 52; k++) rows.push([T + k * 0.5 * S + 0.1 * S, 5005, 1, 1]); // other prints at the ask: the tape clock moves
  return { cols, tape: tapeOf(rows.sort((a, b) => a[0] - b[0])) };
}
test('TD Wall (E10): best-10 median 40 → threshold 200; 260 at 5000 confirmed at 10 s; 160 traded → absorbed 0.615, not pulled; 210 traded and best bid 5004 → held', () => {
  const { cols, tape } = wallFixture('held'), r = new WallTracker().update(cols, 0, tape).result(tape);
  const w = r.walls.filter(x => x.side === 0);
  assert.equal(w.length, 1);
  assert.deepEqual([w[0].tick, w[0].thr, w[0].peak, (w[0].conf - Tms) / 1000, w[0].end, (w[0].endAt - Tms) / 1000, w[0].traded], [5000, 200, 260, 10, 'held', 18, 210]);
  // Absorbed 160 / 260 at 14 s (before the third sell): from the state seen then.
  const mid = new WallTracker().update(cols.filter(c => c.t <= Tms + 14000), 0, tape).result();
  assert.ok(Math.abs(mid.walls[0].absorbed - 160 / 260) < 1e-12); assert.equal(mid.walls[0].end, null);
});
test('TD Wall: 260 → 40 within one second with 20 traded → pulled; a candidate is provisional until 10 s and the cut-at-C runs equal the incremental state', () => {
  const { cols, tape } = wallFixture('pulled'), r = new WallTracker().update(cols, 0, tape).result();
  assert.deepEqual(r.walls.filter(x => x.side === 0).map(w => [w.tick, w.end, (w.endAt - Tms) / 1000]), [[5000, 'pulled', 12]]);
  // Causality: at 5 s (inside the provisional candidate), 10.5 s and 13 s.
  const h = wallFixture('held'), inc = new WallTracker(), grow = new Tape(64); let ri = 0;
  for (const C of [5, 10.5, 13, 30].map(x => Tms + x * 1000)) {
    while (ri < h.tape.length && h.tape.time[ri] <= C * 1000 + 2 * S) { grow.push(h.tape.time[ri], h.tape.tick[ri], h.tape.size[ri], h.tape.side[ri], h.tape.flags[ri]); ri++; }
    const cols = h.cols.filter(c => c.t <= C), a = inc.update(cols, 0, grow).result(grow), b = new WallTracker().update(cols, 0, cutTape(grow, Infinity)).result(grow);
    assert.deepEqual(plain(a), plain(b), 'C ' + C);
    if (C === Tms + 5000) assert.deepEqual(a.walls.map(w => [w.tick, w.state]), [[5000, 'candidate']]);
  }
  // Gap (C7): a 6 s hole in the columns cancels the candidate; no wall is confirmed before 10 s after it.
  const g = new WallTracker().update(h.cols.filter(c => c.t < Tms + 4000 || c.t > Tms + 10000), 0, h.tape).result();
  assert.ok(g.walls.every(w => w.conf == null || w.conf >= Tms + 10250 + 10000));
});

// ---- F13.03 / E15 TD Reload -----------------------------------------------------------------------------------------

function reloadFixture(shift = 0, opts = {}) {
  const t0 = Tms + shift * 1000;
  const size = s => s < 0.4 ? 150 : s < 2 ? 40 : s < 10 ? 120 : s < 13 ? 20 : 90;
  const book = t => { const s = (t - t0) / 1000, lv = []; for (let k = 4981; k <= 4999; k++) lv.push([k, 30, 0]); lv.push([5000, s < 0 ? 30 : size(s), 0]); for (let k = 5001; k <= 5021; k++) lv.push([k, 0, 30]); return lv; };
  const cols = columnsOf(t0 - shift * 1000, t0 + 30000, 100, book);
  const tape = tapeOf([[t0 * 1000 + 0.3 * S, 5000, 20, -1], [t0 * 1000 + 31 * S, 5001, 1, 1]]);
  return { cols, tape, t0, opts };
}
test('TD Reload (E15): threshold 90; removal 110 at 0.4 s (consumed 20, pulled 90), reload at 2.0 s, removal 100 at 10.0 s, reload at 13.0 s → band at 13.0 s', () => {
  const { cols, tape, t0 } = reloadFixture(), r = new ReloadTracker({ threshold: 90 }).update(cols, 0, tape).result();
  const rel = s => Math.round((s - t0) / 100) / 10;
  assert.deepEqual(r.removals.map(x => [x.tick, rel(x.t), x.A, x.consumed, x.pulled]), [[5000, 0.4, 110, 20, 90], [5000, 10, 100, 0, 100]]);
  assert.deepEqual(r.reloads.map(x => [x.tick, rel(x.t)]), [[5000, 2], [5000, 13]]);
  assert.deepEqual(r.bands.map(b => [b.tick, b.side, rel(b.from), b.reloads, b.pulled, b.consumed, b.end]), [[5000, 0, 13, 2, 190, 20, null]]);
  // A book image at 11 s instead: all tracking restarts → no band.
  const g = new ReloadTracker({ threshold: 90 }, { images: [t0 + 11000] }).update(cols, 0, tape).result();
  assert.deepEqual(g.bands, []); assert.deepEqual(g.reloads.map(x => rel(x.t)), [2]);
});
test('TD Reload: auto threshold = max(20, 3 × median 30) = 90 after the warm-up, same events; none while warming up', () => {
  const { cols, tape, t0 } = reloadFixture(100), r = new ReloadTracker().update(cols, 0, tape).result();
  assert.equal(r.threshold, 90);
  assert.deepEqual(r.bands.map(b => [Math.round((b.from - t0) / 100) / 10, b.reloads]), [[13, 2]]);
  const w = reloadFixture(30), q = new ReloadTracker().update(w.cols, 0, w.tape).result();
  assert.ok(q.removals.every(x => x.t - (Tms) >= 60000), 'no removal before 60 s of threshold samples');
  // Incremental (columns and prints arriving together) = fresh.
  const inc = new ReloadTracker({ threshold: 90 }), f = reloadFixture();
  for (let k = 50; k <= f.cols.length; k += 50) inc.update(f.cols.slice(0, k), 0, f.tape);
  assert.deepEqual(plain(inc.result()), plain(new ReloadTracker({ threshold: 90 }).update(f.cols, 0, f.tape).result()));
});

// ---- F13.04 / E16 TD Liquidity Scan ---------------------------------------------------------------------------------

test('TD Liquidity Scan (E16): D 3 linear (1, 2/3, 1/3): bids 100/60/90 → 170, asks 50/120/30 → 140, difference 30; EMA n 3 from 10 → 20; empty tick 0; minimum age', () => {
  assert.deepEqual([1, 2, 3].map(k => scanWeight(k, 3)), [1, 2 / 3, 1 / 3]);
  const lv = (b, a) => new Map([[100, [b[0], 0]], [99, [b[1], 0]], [98, [b[2], 0]], [101, [0, a[0]]], [102, [0, a[1]]], [103, [0, a[2]]]]);
  const o = { depth: 3, weighting: 'linear', halfLife: 5, smoothing: 3, reference: 'peak', minAge: 0 };
  const x = scanSample(lv([100, 60, 90], [50, 120, 30]), o);
  assert.ok(Math.abs(x.B - 170) < 1e-9 && Math.abs(x.A - 140) < 1e-9 && Math.abs(x.diff - 30) < 1e-9);
  assert.ok(Math.abs(scanSample(lv([100, 0, 90], [50, 120, 30]), o).B - 130) < 1e-9, 'an empty second tick contributes 0');
  const col = (t, b, a) => ({ t, k: 1, r: [100, b[0], 0, 99, b[1], 0, 98, b[2], 0, 101, 0, a[0], 102, 0, a[1], 103, 0, a[2]], e: 10 });
  const s = new LiquidityScan(o).update([col(Tms, [90, 60, 60], [50, 120, 30]), col(Tms + 250, [100, 60, 90], [50, 120, 30])], 0);
  assert.ok(Math.abs(s.sD[0] - 10) < 1e-9 && Math.abs(s.sD[1] - 20) < 1e-9);
  // Minimum age 5 s: an order added 2 s ago at the best bid is excluded.
  const orders = (side, tick) => side === 0 && tick === 100 ? [{ size: 60, born: Tms - 10000 }, { size: 40, born: Tms - 2000 }] : [{ size: (side ? { 101: 50, 102: 120, 103: 30 } : { 99: 60, 98: 90 })[tick] || 0, born: 0 }];
  assert.ok(Math.abs(scanSample(lv([100, 60, 90], [50, 120, 30]), { ...o, minAge: 5 }, Tms, orders).B - 130) < 1e-9);
  assert.throws(() => new LiquidityScan({ minAge: 5 }).update([], 0), /unavailable: the minimum order age needs per-order/);
});

// ---- E20 TD Liquidity Tracker ---------------------------------------------------------------------------------------

test('TD Liquidity Tracker (E20): median depth 2,000; depth 900 for 6 s → d 0.45, "thin" once it has held 5 s; a gap restarts the median', () => {
  const book = t => { const s = (t - Tms) / 1000, d = s >= 720 && s < 726 ? 900 : 2000; return [[5000, d / 2, 0], [5001, 0, d / 2]]; };
  const cols = columnsOf(Tms, Tms + 730000, 250, book), r = new LiquidityTracker().update(cols, 0);
  const at = r.t.indexOf(Tms + 720000);
  assert.equal(r.med[at], 2000); assert.equal(r.d[at], 0.45);
  assert.deepEqual(r.events.map(e => [e.kind, (e.t - Tms) / 1000, e.d]), [['thin', 725, 0.45]]);
  assert.equal(r.d[r.t.indexOf(Tms + 599750)], null, 'warming up below 10 minutes');
  const g = new LiquidityTracker().update(cols.filter(c => c.t < Tms + 300000 || c.t > Tms + 306000), 0);
  assert.equal(g.d[g.t.indexOf(Tms + 720000)], null, 'restarted at the gap: 10 minutes not yet reached');
  // Incremental = fresh.
  const inc = new LiquidityTracker(); for (let k = 1000; k < cols.length; k += 1000) inc.update(cols.slice(0, k), 0); inc.update(cols, 0);
  assert.deepEqual(plain([inc.t, inc.d, inc.events]), plain([r.t, r.d, r.events]));
});

// ---- registration, chart outputs and missing data -------------------------------------------------------------------

test('registration: every 11a study is a chart study with null outputs and a reason without a market; book studies say "unavailable" on a market without depth', () => {
  const bars = [{ start: T, first: 0, last: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 }];
  for (const id of ['tdpace', 'tdsprint', 'tdspeed', 'tdspeedi', 'tdstops', 'tdicestop', 'tdwall', 'tdreload', 'tdscan', 'tdtracker']) {
    const def = OWN_FLOW_STUDIES[id]; assert.ok(def && def.flow && !OWN_STUDIES[id] && /TradeDesk definition/.test(def.label), id);
    const v = computeStudy(id, bars); for (const [k] of def.outputs) assert.deepEqual(v[k], [null], id + '.' + k);
  }
  const market = { tape: tapeOf([[T, 5000, 1, 1]]), fine: [], fineBase: 0, coarse: [], coarseBase: 0, signals: new Map(), mboState: 'empty', inst: { exchange: 'CME', source: 'rithmic' }, resets: 1 };
  for (const id of ['tdwall', 'tdreload', 'tdscan', 'tdtracker']) assert.throws(() => computeStudy(id, bars, { market }), /unavailable: needs market depth/, id);
  const l1 = { ...market, tape: tapeOf([[T, 5000, 100, 0]]), inst: { exchange: 'NYSE', source: 'schwab' } };
  assert.throws(() => computeStudy('tdpace', bars, { market: l1 }), /unavailable: needs tape with aggressor sides/);
  // On the validation fixture, the chart outputs: the signed intensity at the bar of t and the marks.
  const pm = { ...market, tape: tapeOf(paceFixture()), resets: 2 }, pb = [{ start: T - 59 * S, high: 5012, low: 5009 }, { start: T + S, high: 5010, low: 5010 }, { start: T + 61 * S, high: 5010, low: 5010 }];
  const v = computeStudy('tdpace', pb, { market: pm });
  assert.ok(Math.abs(v.I[0] - 2.4) < 1e-9, 'the bar [t − 59 s, t + 1 s): its last evaluated second is t');
  assert.deepEqual(v._marks.map(m => [m.index, m.label.slice(0, 2), m.glyph ?? null]), [[0, '▲ ', null], [1, '◇ ', 'diamond'], [1, '✕ ', 'cross']]); // the bar glyph: ▲ / ◇ / ✕ (DEFINITIONS#td-pace Drawn) assert.deepEqual([v._zones[0].top, v._zones[0].from, v._zones[0].to], [5010, 0, null]);
});

test('DOM summary (domFlow): the confirmed wall\'s row is W (candidate w before 10 s); no depth → book parts unavailable with a reason', async () => {
  const { domFlow } = await import('../src/core/ownflow.mjs');
  const h = wallFixture('held'), mk = (cutS, resets) => ({ tape: cutTape(h.tape, T + (cutS + 0.6) * S), fine: h.cols.filter(c => c.t <= Tms + cutS * 1000), fineBase: 0, coarse: [], coarseBase: 0, signals: new Map(), mboState: 'ready', inst: { exchange: 'CME', source: 'rithmic' }, resets });
  assert.equal(domFlow(mk(5, 11), T + 5 * S).rows.get(5000).wall, 'w');
  const d = domFlow(mk(14, 12), T + 14 * S);
  assert.deepEqual([d.rows.get(5000).wall, d.rows.get(5000).wallSide], ['W', 0]);
  assert.ok(d.speed && d.speed.value >= 0 && d.scan && d.scan.B > 0);
  const none = domFlow({ ...mk(14, 13), fine: [] }, T + 14 * S);
  assert.equal(none.scan, null); assert.match(none.notes.join(), /needs market depth/);
});

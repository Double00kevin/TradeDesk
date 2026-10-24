// TD Wall thresholds (fix/wall-threshold; docs/DEFINITIONS.md#td-wall): an even-count best-10 median is the mean of the two
// middle values, and the study's newest thresholds are those of the newest second before the tape clock even while the
// order feed's rows are not complete yet (its 1 s reconcile window) — the walls' own walk still waits for them. A wall's
// label threshold is the one at its newest evaluated second (candidate and active: current; ended: at its end second).
// Hand-worked values through the real call paths (WallTracker, the chart study); synthetic columns only (offline evidence,
// never acceptance). The book is the one of the 2026-10-12 CME:ESZ6 replay at 11:27:02 / 11:27:03 CT (looks F13.05).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape } from '../src/core/tape.mjs';
import { OrderMirror } from '../src/core/orderfeed.mjs';
import { WallTracker, wallThreshold, BOOK_STUDIES_VERSION } from '../src/core/bookstudies.mjs';
import { computeStudy } from '../src/core/studylib.mjs';
import { WallReading, wallThreshold as harnessThreshold } from '../scripts/acceptance/lib/expect-studies.mjs';

const S = 1e6, T = 36000 * S, Tms = T / 1000;
const keyframe = (t, levels) => { const r = []; for (const [k, b, a] of levels) r.push(k, b, a); return { t, k: 1, r, e: 10 }; };
const mapOf = levels => new Map(levels.map(([k, b, a]) => [k, [b, a]]));
// Ticks of 0.25 (ESZ6 7856.75 = 31427). Asks from the best up, bids from the best down, in price order as the DOM shows them.
const asks = sizes => sizes.map((q, i) => [31427 + i, 0, q]);
const bids = sizes => sizes.map((q, i) => [31426 - i, q, 0]);
// 11:27:03: asks 74 140 119 121 146 124 109 133 107 109 → sorted …, 119, 121, … → median 120 → 600 (lower middle 595, upper 605).
const ASK_03 = [74, 140, 119, 121, 146, 124, 109, 133, 107, 109], ASK_02 = [103, 141, 118, 120, 147, 125, 108, 133, 109, 112];
// Bids 48 71 108 114 576 115 110 100 118 113 → sorted 48 71 100 108 110 113 114 115 118 576 → (110 + 113) ÷ 2 = 111.5 → 557.5.
const BID = [48, 71, 108, 114, 576, 115, 110, 100, 118, 113];

test('even-count best-10 median = mean of the two middle values: asks 600 (not 595 / 605), bids 557.5 — desk and harness alike', () => {
  const lv = mapOf([...bids(BID), ...asks(ASK_03)]);
  assert.equal(wallThreshold(lv, 1), 600);
  assert.equal(wallThreshold(lv, 0), 557.5);
  assert.equal(harnessThreshold(lv, 1), 600);
  assert.equal(harnessThreshold(lv, 0), 557.5);
  // ASK_02 sorted: 103 108 109 112 118 120 125 133 141 147 → (118 + 120) ÷ 2 = 119 → 595: the second before differs.
  assert.equal(wallThreshold(mapOf(asks(ASK_02)), 1), 595);
  // An empty side: no threshold.
  assert.equal(wallThreshold(mapOf(bids(BID)), 1), null);
  // Through the tracker on one column held a second.
  const cols = [keyframe(Tms, [...bids(BID), ...asks(ASK_03)]), keyframe(Tms + 1000, [...bids(BID), ...asks(ASK_03)])];
  const tape = new Tape(64); tape.push(T + 1.5 * S, 31430, 1, 1, 0);
  const r = new WallTracker().update(cols, 0, tape).result(tape);
  assert.deepEqual([r.thr, (r.thrClock - Tms) / 1000, (r.clock - Tms) / 1000], [[557.5, 600], 1, 1]);
  assert.ok(BOOK_STUDIES_VERSION >= 2);
});

/** Columns every 250 ms over [T, T + 4 s]: the 11:27:02 asks before T + 3 s, the 11:27:03 asks from it; prints to T + 3.179 s. */
function feedFixture() {
  const cols = []; for (let i = 0; i <= 16; i++) { const t = Tms + i * 250; cols.push(keyframe(t, [...bids(BID), ...asks(t < Tms + 3000 ? ASK_02 : ASK_03)])); }
  const tape = new Tape(64); for (const [dt, tick, side] of [[0.2, 31426, -1], [1.3, 31427, 1], [2.684, 31427, 1], [3.179, 31427, 1]]) tape.push(T + dt * S, tick, 1, side, 0);
  return { cols, tape };
}
const mirrorOf = (fromUs, throughUs) => { const o = new OrderMirror(); o.reset({ from: fromUs, through: throughUs, base: [], rows: [] }); return o; };

test('the order feed\'s reconcile window holds the walls back, not the thresholds: 600 at T + 3 s with or without the feed, wherever it began', () => {
  const { cols, tape } = feedFixture();
  const bare = new WallTracker().update(cols, 0, tape).result(tape);
  assert.deepEqual([bare.thr, (bare.thrClock - Tms) / 1000, (bare.clock - Tms) / 1000], [[557.5, 600], 3, 3], 'no feed: the newest second before the tape clock (T + 3.179 s)');
  // The feed attached 30 s before (a replay seek's run-forward), complete through T + 2.923 s (data clock − 1 s): the column at
  // T + 3 s waits for the walls — their clock stays at T + 2 s — but the thresholds are those of T + 3 s (before: 595).
  const fed = new WallTracker().update(cols, 0, tape, mirrorOf(T - 30 * S, T + 2.923 * S)).result(tape);
  assert.deepEqual([fed.thr, (fed.thrClock - Tms) / 1000, (fed.clock - Tms) / 1000], [[557.5, 600], 3, 2]);
  // The feed attached at the newest print (after the column): nothing waits.
  const late = new WallTracker().update(cols, 0, tape, mirrorOf(T + 3.179 * S, T + 3.179 * S)).result(tape);
  assert.deepEqual([late.thr, (late.clock - Tms) / 1000], [[557.5, 600], 3]);
  // The tape clock still gates the thresholds: prints only to T + 2.684 s → the newest second is T + 2 s → 595.
  const cut = new Tape(64); for (let i = 0; i < 3; i++) cut.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]);
  const early = new WallTracker().update(cols, 0, cut).result(cut);
  assert.deepEqual([early.thr, (early.thrClock - Tms) / 1000], [[557.5, 595], 2]);
  // Incremental (the feed's rows completing later, the tape growing) equals a fresh walk at each step.
  const inc = new WallTracker(), feed = mirrorOf(T - 30 * S, T + 2.923 * S);
  const a = inc.update(cols, 0, cut, feed).result(cut);
  assert.deepEqual(a.thr, [557.5, 595]);
  feed.append([], T + 3.9 * S); const b = inc.update(cols, 0, tape, feed).result(tape), fresh = new WallTracker().update(cols, 0, tape, feed).result(tape);
  assert.deepEqual(JSON.parse(JSON.stringify(b)), JSON.parse(JSON.stringify(fresh)));
  assert.deepEqual([b.thr, (b.clock - Tms) / 1000], [[557.5, 600], 3]);
});

test('the chart study (legend values) with the order feed attached mid-way: bid / ask thresholds 557.5 / 600 at the newest bar', () => {
  const { cols, tape } = feedFixture();
  const market = { tape, fine: cols, fineBase: 0, coarse: [], coarseBase: 0, signals: new Map(), mboState: 'ready', wantOrders() {}, orders: mirrorOf(T - 30 * S, T + 2.923 * S), inst: { exchange: 'CME', source: 'rithmic' }, resets: 7 };
  const bars = [{ start: T - 60 * S, first: 0, last: 0, open: 1, high: 1, low: 1, close: 1, volume: 1 }, { start: T, first: 0, last: 3, open: 1, high: 1, low: 1, close: 1, volume: 4 }];
  const v = computeStudy('tdwall', bars, { market });
  assert.deepEqual([v.bidThr, v.askThr], [[null, 557.5], [null, 600]]);
});

test('a wall\'s label threshold: the current one while a candidate or active, the one at its end second once ended — desk and harness alike', () => {
  // Bid levels 40 (threshold 200) with a 260 wall at 5000 from 0 s; the other bids become 44 at 5 s (220) and 48 at 11 s (240);
  // the wall is pulled at 12 s (260 → 40, nothing traded). Asks 40 above.
  const book = s => { const o = s < 5 ? 40 : s < 11 ? 44 : 48, lv = [[5002, o, 0], [5001, o, 0], [5000, s < 11.75 ? 260 : 40, 0]]; for (let k = 4999; k >= 4990; k--) lv.push([k, o, 0]); for (let k = 5005; k <= 5014; k++) lv.push([k, 0, 40]); return lv; };
  const cols = []; for (let i = 0; i <= 100; i++) cols.push(keyframe(Tms + i * 250, book(i / 4)));
  const tape = new Tape(64); for (let k = 0; k <= 52; k++) tape.push(T + k * 0.5 * S + 0.1 * S, 5005, 1, 1, 0);
  const at = C => { const t = new Tape(64); for (let i = 0; i < tape.length && tape.time[i] <= C * S + T; i++) t.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.flags[i]); return t; };
  const desk = C => new WallTracker().update(cols, 0, at(C)).result().walls.filter(w => w.side === 0).map(w => [w.state, w.end, w.thr]);
  const harness = C => { const r = new WallReading(), tp = at(C); for (let i = 0; i < tp.length; i++) r.trade(tp.time[i], tp.tick[i], tp.size[i], tp.side[i]); for (const c of cols) if (c.t * 1000 < tp.time[tp.length - 1]) { const lv = new Map(); for (let j = 0; j < c.r.length; j += 3) lv.set(c.r[j], [c.r[j + 1], c.r[j + 2]]); r.sample(c.t, lv); } return r.result().walls.filter(w => w.side === 0).map(w => [w.state, w.end, w.thr]); };
  // 7.2 s: a candidate whose threshold rose to 220 at 5 s shows 220 (before: 200, its first second's).
  assert.deepEqual(desk(7.2), [['candidate', null, 220]]);
  // 10.6 s: confirmed at 10 s, active: 220. 20 s: ended (pulled at 12 s): 240, the threshold at its end second.
  assert.deepEqual(desk(10.6), [['confirmed', null, 220]]);
  assert.deepEqual(desk(20), [['confirmed', 'pulled', 240]]);
  for (const C of [7.2, 10.6, 20]) assert.deepEqual(harness(C), desk(C), 'harness at ' + C);
});

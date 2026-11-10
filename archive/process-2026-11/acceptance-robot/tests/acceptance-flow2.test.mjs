// acceptance/flow2 expected side (scripts/acceptance/lib/flow-expect.mjs additions): hand-worked examples, most of them the
// validation examples of docs/DEFINITIONS.md, for the re-derivations scripts/acceptance/checks/flow2.mjs compares the desk
// with. Imports no desk code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { withAggressorIds, aggressiveOrders, bigTradeRowsExp, deltaBarsExp, cvdExp, bookSpeedExp, spreadStripExp, iceStopExp, pocDynamicExp, sessionImbalanceExp, tickBars, zigzagSwings, volumeSwingExp, vwapPeriodExp, signalMarksExp, burstOf, rawBubbles } from '../scripts/acceptance/lib/flow-expect.mjs';
import { valueArea } from '../scripts/acceptance/lib/expect.mjs';
import { FLOW_CHECKS } from '../scripts/acceptance/checks/flow.mjs';
import { FLOW2_CHECKS } from '../scripts/acceptance/checks/flow2.mjs';
import { CHECKS, ROWS } from '../scripts/acceptance/matrix.mjs';

const K = 'CME:ESZ6';
const row = (t, tick, size, side, agg = '', srcT = t) => ({ t, srcT, price: tick * 0.25, tick, size, side, agg, hist: false });

test('aggressor ids zip onto live rows; orders by id, else time + side; big trades at the volume-weighted tick', () => {
  const T = (rx, src, price, size, side, agg, cb = 'U') => [rx, 'T', K, cb, src, price, size, side, agg, '', '', rx];
  const lines = [T(1, 10, 100, 2, 'B', 'A'), T(2, 0, 100, 1, 'B', 'H1', 'H'), T(3, 11, 100.25, 3, 'S', '')];
  const rows = [{ t: 9, srcT: 9, price: 100, size: 1, side: 1, hist: true }, { t: 10, srcT: 10, price: 100, size: 2, side: 1, hist: false }, { t: 11, srcT: 11, price: 100.25, size: 3, side: -1, hist: false }];
  const z = withAggressorIds(rows, lines, 0.25);
  assert.deepEqual(z.rows.map(r => [r.tick, r.agg]), [[400, ''], [400, 'A'], [401, '']]);
  assert.deepEqual([z.live, z.ids], [2, 2], 'history rows and H lines skipped');
  assert.equal(withAggressorIds(rows, lines, 0.25, 1).rows[1].agg, '', 'ids only for the newest `keep` rows');
  // The browser keeps ids for its newest `keep` LIVE prints; history (back-fill) rows carry none and never use up the count (October 23).
  const rows2 = [rows[1], { t: 10.5, srcT: 10.5, price: 100, size: 4, side: 1, hist: true }, rows[2]];
  assert.deepEqual(withAggressorIds(rows2, lines, 0.25, 2).rows.map(r => r.agg), ['A', '', ''], 'a history row among the newest does not drop an older live print\'s id');
  assert.deepEqual(withAggressorIds(rows2, ['A', ''], 0.25, 1).rows.map(r => r.agg), ['', '', ''], 'ids given directly; keep 1: only the newest live print');
  // DEFINITIONS R1 example: buy 5 (A), 3 (A), 4 (B), 2 (no id), 1 (no id) at T; sell 6 (C) T+1, 2 (C) T+2; no side 9 at T+2.
  const t0 = 1000, R = [row(t0, 400, 5, 1, 'A'), row(t0, 401, 3, 1, 'A'), row(t0, 401, 4, 1, 'B'), row(t0, 401, 2, 1), row(t0, 401, 1, 1), row(t0 + 1, 399, 6, -1, 'C'), row(t0 + 2, 398, 2, -1, 'C'), row(t0 + 2, 398, 9, 0, 'D')];
  assert.deepEqual(aggressiveOrders(R).map(o => [o.volume, o.side, o.grouping, o.tick]), [[8, 1, 'id', 400], [4, 1, 'id', 401], [3, 1, 'time', 401], [8, -1, 'id', 399], [9, 0, null, 398]]);
  // (5·400 + 3·401) / 8 = 400.375 → 400; C: (6·399 + 2·398) / 8 = 398.75 → 399.
  const big = bigTradeRowsExp(R, 0, 8);
  assert.deepEqual([...big.rows].sort((a, b) => a[0] - b[0]), [[398, { buy: 0, sell: 0, unknown: 1, largest: 9, largestSide: 0 }], [399, { buy: 0, sell: 1, unknown: 0, largest: 8, largestSide: -1 }], [400, { buy: 1, sell: 0, unknown: 0, largest: 8, largestSide: 1 }]]);
  assert.deepEqual(big.grouping, { id: 2, time: 0 }, 'the no-side print is no order of either rule');
  assert.equal(bigTradeRowsExp(R, t0 + 1, 1).rows.size, 2, 'from the first row placed at or after fromUs');
});

test('Delta Bar and CVD strips: aligned buckets, null before the start, DEFINITIONS R7 size filters', () => {
  const B = 30e6, s = 3 * B; // session start on a bucket edge
  const R = [row(s + 1, 400, 5, 1, 'A'), row(s + 2, 400, 3, 1, 'A'), row(s + 3, 401, 12, -1, 'B'), row(s + B + 1, 401, 2, 1, 'C'), row(s + B + 2, 401, 7, 0)];
  assert.deepEqual(deltaBarsExp(R, s, s + B + 5, 30, 3), [[s - B, null, 0], [s, -4, 0], [s + B, 2, 7]]);
  // R7: minimum 4 → prints −7, orders −4; maximum 10 per print → +10; unknown 7 each time.
  assert.equal(cvdExp(R, s, s + B + 5, 30, 3, { unit: 'print', min: 4 }).value, -7);
  assert.equal(cvdExp(R, s, s + B + 5, 30, 3, { unit: 'order', min: 4 }).value, -4);
  const m = cvdExp(R, s, s + B + 5, 30, 3, { unit: 'print', max: 10 });
  assert.deepEqual([m.value, m.unknown, m.points], [10, 7, [null, 8, 10]]);
});

test('Book Speed (R8 coverage) and Spread (R9 EMA) strips', () => {
  // R8: 10 s window, 16 + 4 counted columns of 40, one gap, data from 92.0 s → "coverage 50% of 10 s, 1 gap".
  const cols = []; for (let i = 0; i < 16; i++) cols.push({ t: 92000 + i * 250, e: 4 }); for (let i = 0; i < 4; i++) cols.push({ t: 97000 + i * 250, e: 8 });
  const r = bookSpeedExp(cols, 100000, 10000, 4);
  assert.equal(r.coverage.text, 'coverage 50% of 10 s, 1 gap'); assert.equal(r.coverage.startsAt, 92000); assert.equal(r.current, 8); assert.equal(r.gaps, 1);
  // R9: 1, 1, 3, one-sided, 5, gap, 3, 1 with EMA 3 → 1, 1, 2, —, 3.5, gap, 3, 2.
  const sp = [1, 1, 3, null, 5].map((s, i) => ({ t: 1000 + i * 250, s })).concat([3, 1].map((s, i) => ({ t: 3000 + i * 250, s })));
  const e = spreadStripExp(sp, 3250, 10000, { kind: 'ema', n: 3 });
  assert.deepEqual(e.points, [1, 1, 2, null, 3.5, null, 3, 2]);
  assert.deepEqual([e.current, e.last, e.min, e.max, e.gaps], [2, 1, 1, 5, 1]); assert.equal(e.mean, 14 / 6, 'raw samples, one-sided left out');
  assert.deepEqual(spreadStripExp(sp, 3250, 10000, { kind: 'sma', n: 2 }).points, [null, 1, 2, null, 4, null, null, 2]);
});

test('E19 ledger on buckets: the DEFINITIONS example (without the correction), each signal once, nothing after the clock', () => {
  const m = h => Date.UTC(2026, 9, 12, 10, ...h) * 1000, S0 = m([0, 0]);
  const sig = [{ kind: 'iceberg', side: 1, time: m([0, 5]), at: m([0, 5]), size: 70, hist: [[m([0, 5]), 40], [m([1, 10]), 70]] }, { kind: 'iceberg', side: -1, time: m([1, 30]), at: m([1, 30]), size: 50, hist: [[m([1, 30]), 50]] },
    { kind: 'sweep', side: -1, time: m([0, 40]), at: m([0, 40]), size: 120, detail: { stopRun: true } }, { kind: 'sweep', side: 1, time: m([0, 50]), size: 99, detail: { stopRun: false } }];
  const r = iceStopExp(sig, S0, m([1, 59]), 60, 5, true);
  assert.deepEqual(r.ice, [40, 20]); assert.deepEqual(r.stop, [-120, -120]); assert.deepEqual([r.iceNow, r.stopNow], [20, -120]);
  assert.deepEqual(iceStopExp(sig, S0, m([1, 20]), 60, 5, true).ice, [40, 70], 'B not yet known');
  assert.deepEqual(iceStopExp(sig, S0, m([1, 59]), 60, 5, false).ice, [null, null], 'no MBO: null, never 0');
});

test('POC Dynamic (R3 example), Session Imbalance (definition example), signal marks, burst', () => {
  const M = 60e6, base = 1000 * M, at = (min, s) => base + min * M + s * 1e6;
  const R = [row(at(0, 1), 20000, 700, 1), row(at(1, 1), 20001, 1457, 1), row(at(1, 2), 20002, 620, -1), row(at(1, 3), 20003, 510, 1)];
  const p = pocDynamicExp(R, base, at(2, 0), 70, valueArea);
  assert.deepEqual([p.poc, p.vah, p.val, p.total], [20001, 20003, 20001, 3287]);
  assert.deepEqual(p.path, [{ at: at(1, 0), from: null, to: 20000 }, { at: at(2, 0), from: 20000, to: 20001 }]);
  assert.equal(pocDynamicExp(R, base, at(1, 59), 70, valueArea).path.length, 1, 'the current minute is final only once the clock passes its end');
  // Rows bid/ask: 5000 400/300, 5001 100/1,350, 5002 120/500, 5003 90/420 → buy 5001–5003 stacked; ratio 1,860/3,280 = 0.567.
  const I = [[20000, 400, 300], [20001, 100, 1350], [20002, 120, 500], [20003, 90, 420]].flatMap(([k, b, a], i) => [row(base + i * 10 + 1, k, b, -1), row(base + i * 10 + 2, k, a, 1)]);
  const si = sessionImbalanceExp(I, base);
  assert.deepEqual([si.buy, si.sell, si.stackedBuy, si.stackedSell], [[20001, 20002, 20003], [], [[20001, 20003]], []]);
  assert.equal(si.ratio.toFixed(3), '0.567'); // (2,570 − 710) ÷ 3,280
  const marks = signalMarksExp([{ kind: 'A', time: 10, tick: 5 }, { kind: 'A', time: 11, tick: 5 }, { kind: 'W', time: 12, tick: 5 }, { kind: 'S', time: 3, tick: 6 }, { kind: 'I', time: 13, tick: 7 }], 12, 5);
  assert.deepEqual([...marks], [[5, 'A2 W']], 'window (now − lookback, now]');
  assert.deepEqual([burstOf(9, 9), burstOf(8, 9), burstOf(0, 0), burstOf(5, null)], [true, false, false, false]);
});

test('Zig Zag swings and DOM Volume Swing marks: the E04 example', () => {
  const B = (high, low, volume = 0) => ({ high, low, volume });
  const bars = [B(10, 8, 100), B(14, 11, 200), B(13, 9, 300), B(12, 7, 500), B(12, 10, 2)];
  // E04: swing high b1 confirmed at b2, swing low b3 confirmed at b4, completed leg b2–b3 = 800. Before them the first swing
  // is the earlier extreme once the range reaches the reversal: the low of b0, confirmed at b1 (b1's high 14 − 8 ≥ 4).
  const z = zigzagSwings(bars, 4);
  assert.deepEqual(z.swings, [{ kind: 'low', index: 0, tick: 8, confirmedAt: 1 }, { kind: 'high', index: 1, tick: 14, confirmedAt: 2 }, { kind: 'low', index: 3, tick: 7, confirmedAt: 4 }]);
  const v = volumeSwingExp(bars, 4);
  assert.deepEqual(v.marks, [{ tick: 14, kind: 'high', confirmed: true, text: 'H 200' }, { tick: 7, kind: 'low', confirmed: true, text: 'L 800' }, { tick: 12, kind: 'high', confirmed: false, text: 'h 2…' }]);
  assert.deepEqual(zigzagSwings(bars.slice(0, 4), 4).swings.map(x => x.index), [0, 1], 'before b4 completes b2–b3 are the developing leg');
  assert.equal(volumeSwingExp(bars.slice(0, 4), 4).marks.at(-1).text, 'l 800…');
  assert.deepEqual(zigzagSwings([B(10, 8), B(11, 9), B(11, 10)], 4).swings, [], 'range < reversal: no swing');
  assert.deepEqual(tickBars([row(61e6, 3, 2, 1), row(62e6, 5, 1, -1), row(121e6, 4, 7, 0)], 0, 60).map(b => [b.start, b.high, b.low, b.volume, b.unknown]), [[60e6, 5, 3, 3, 0], [120e6, 4, 4, 7, 7]]);
});

test('DOM VWAP periods: session, RTH segment, week / month by trading date, anchored, rolling, orders, envelopes', () => {
  const R = [row(100, 10, 1, 1), row(200, 20, 3, -1), row(200, 30, 1, -1), row(300, 40, 1, 1)];
  const o = { nowUs: 300, sessionStartOf: () => 150, rthSegmentStartOf: () => 250, tradingDateOf: t => t < 150 ? '2026-10-11' : '2026-10-12', bands: [1, 0, 0] };
  const s = vwapPeriodExp(R, { ...o, mode: 'session' }); // rows 200, 200, 300: (60 + 30 + 40) / 5 = 26
  assert.equal(s.mid, 26); assert.equal(s.rows, 3); assert.ok(Math.abs(s.upper[0] - (26 + Math.sqrt((1200 + 900 + 1600) / 5 - 676))) < 1e-9);
  assert.equal(vwapPeriodExp(R, { ...o, mode: 'rth' }).mid, 40);
  assert.equal(vwapPeriodExp(R, { ...o, mode: 'week' }).rows, 3, 'trading date 2026-10-11 (a Sunday) is in the week of Monday 2026-10-05, not of the 12th');
  assert.equal(vwapPeriodExp(R, { ...o, mode: 'month' }).rows, 4);
  assert.equal(vwapPeriodExp(R, { ...o, mode: 'anchored', anchorUs: 250 }).mid, 40);
  assert.equal(vwapPeriodExp(R, { ...o, mode: 'seconds', value: 0.0001 }).rows, 1, 'window (tLast − 100 µs, tLast]: the row at 300 only');
  assert.equal(vwapPeriodExp(R, { ...o, mode: 'seconds', value: 0.000101 }).rows, 3, '(199, 300]: the rows at 200 too');
  assert.equal(vwapPeriodExp(R, { ...o, mode: 'orders', value: 2 }).rows, 3, 'last 2 runs: (200, sell) ×2 rows and (300, buy)');
  assert.equal(vwapPeriodExp(R, { ...o, mode: 'orders', value: 9 }), null, 'fewer than N orders');
  const pc = vwapPeriodExp(R, { ...o, mode: 'session', envelope: 'percent', bands: [10, 0, 0] });
  assert.deepEqual([pc.upper[0], pc.lower[0]].map(x => +x.toFixed(9)), [28.6, 23.4]);
});

test('raw bubbles record the reference count per minute; flow2 checks are in the suite and the matrix', () => {
  const rows = []; for (let i = 0; i < 120; i++) rows.push({ t: i * 1e6, size: 1 + (i % 5), side: 1 });
  const r = rawBubbles(rows, 60e6, { threshold: 'auto', minSample: 50, sessionOf: () => 0 });
  assert.equal(r.refs.get(60e6), 60); assert.equal(r.thresholds.get(60e6), 10, 'floor 10');
  for (const id of Object.keys(FLOW2_CHECKS)) { assert.ok(FLOW_CHECKS[id], id + ' in FLOW_CHECKS'); assert.equal(CHECKS[id]?.suite, 'flow', id + ' in the matrix checks'); }
  const listed = new Set(ROWS.flatMap(r => r[3]));
  for (const id of ['FL-BUBBLE-HOVER', 'FL-TAPE-BURST', 'FL-DOM-RESIZE', 'FL-DOM-PROFILE-PLAY', 'FL-HEAT-PIXELS', 'FL-LIQFLOW-DRAW', 'FL-REGIME-STRIP', 'FL-HEAT-POPOUT', 'FL-SIG-EVIDENCE', 'FL-SIG-CUMTEXT', 'FL-DEEPDELTA-CHART', 'FL-DOM-SIGCOL', 'FL-DOM-ICESTOP']) assert.ok(listed.has(id), id + ' on a matrix row');
});

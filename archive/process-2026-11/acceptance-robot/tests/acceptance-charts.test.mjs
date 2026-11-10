// Chart acceptance suite (scripts/acceptance/checks/charts.mjs): the independent expected side, hand-worked from the documented
// rules (docs/CHART.md, docs/STUDIES.md, docs/DEFINITIONS.md), and the suite's registration. No desk code is imported here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rangeBars, renkoBricks, volBars, pnfColumns, countdownText, deepDelta, firstTouch, boxProfile, footprintCells, imbalances, cot, lastConfirmedSwings, tapeSpeedAt, tdEffort, paceAt, rsi, ema, sma } from '../scripts/acceptance/lib/expect-charts.mjs';
import { parseBarsCsv } from '../scripts/acceptance/lib/chart-ui.mjs';
import { CHECKS, ROWS } from '../scripts/acceptance/matrix.mjs';
import { CHECK_ORDER, SUITE } from '../scripts/acceptance/checks/charts.mjs';

const T = (t, ticks, size = 1, side = 1) => ({ t: t * 1e6, price: ticks * 0.25, size, side });
const rows = specs => specs.map(([t, k, size, side]) => T(t, k, size, side));

test('range bars: close when the range is reached; a trade that would exceed it opens the next bar', () => {
  const b = rangeBars(rows([[1, 100], [2, 102], [3, 104], [4, 101], [5, 106], [6, 105]]), 0.25, 4);
  // 100,102,104 → range 4 reached (closed); 101 opens bar 2; 106 would make 5 > 4 → bar 3; 105 joins it.
  assert.deepEqual(b.map(x => [x.open, x.high, x.low, x.close, x.trades]), [[100, 104, 100, 104, 3], [101, 101, 101, 101, 1], [106, 106, 105, 105, 2]]);
});

test('Renko: N-tick bricks, 2N reversal, multi-brick moves with empty bricks, forming brick at its level', () => {
  // N = 2 from 100: 102 completes 100→102; 107 completes 102→104 (with 107's trade) and 104→106 empty; forming from 106.
  const b = renkoBricks(rows([[1, 100], [2, 102], [3, 107], [4, 105], [5, 102]]), 0.25, 2);
  // 105: no brick (down needs 106 − 4 = 102); 102 completes a reversal brick 104→102 (open 106 − 2 = 104).
  assert.deepEqual(b.map(x => [x.open, x.close, x.trades]), [[100, 102, 2], [102, 104, 1], [104, 106, 0], [104, 102, 2], [102, 102, 0]]);
  assert.equal(b[1].high, 107); // traded extreme inside the brick (wick)
});

test('vol bars: no close before the target; then the first trade reversal ticks back from the newest extreme opens the next bar', () => {
  const b = volBars(rows([[1, 100], [2, 103], [3, 101], [4, 104], [5, 106], [6, 103], [7, 102]]), 0.25, 4, 3);
  // 100,103,101 (range 3 < 4: no close), 104 (range 4: target), 106 (new high), 103 = 106 − 3 → next bar; 102 joins it.
  assert.deepEqual(b.map(x => [x.open, x.high, x.low, x.close, x.trades]), [[100, 106, 100, 106, 5], [103, 103, 102, 102, 2]]);
});

test('point and figure: box edges, direction, reversal into a new column one box beyond', () => {
  // box 4, reversal 3: 100 (box 25), 108 (box 27 → X up, top 27), 96 (box 24 ≤ 27 − 3 → O column, top 26, bottom 24).
  const c = pnfColumns(rows([[1, 100], [2, 108], [3, 96]]), 0.25, 4, 3);
  assert.equal(c.length, 2);
  assert.deepEqual([c[0].open, c[0].high, c[0].low, c[0].close, c[0].trades], [100, 111, 100, 111, 2]);
  assert.deepEqual([c[1].open, c[1].high, c[1].low, c[1].close, c[1].trades], [107, 107, 96, 96, 1]);
});

test('countdown, first touch, box profile, deep delta, speed of tape, pace', () => {
  assert.equal(countdownText(0, 300, 178e6), '2:02'); assert.equal(countdownText(0, 300, 300e6), 'ended'); assert.equal(countdownText(0, 7200, 1e6), '1:59:59');
  const r = rows([[1, 100, 2, 1], [2, 103, 5, -1], [3, 97, 1, 1], [4, 104, 20, 1], [4, 104, 3, 1], [5, 100, 7, 0]]);
  assert.deepEqual(firstTouch(r, 0.25, 2e6, { target: 104, stop: 97, long: true }), { first: 'stop', t: 3e6, tick: 97 });
  const bp = boxProfile(r, 0.25, 1e6, 5e6, 100, 104); assert.equal(bp.total, 30); assert.equal(bp.poc, 104);
  assert.deepEqual(deepDelta(r, [[1, 5], [5, 0]], 'volume'), [{ delta: 2 + 1 + 3, unknown: 0 }, { delta: -5 + 20, unknown: 7 }]);
  assert.deepEqual(deepDelta(r, [[1, 5], [5, 0]], 'aggregate'), [{ delta: 2 + 1, unknown: 0 }, { delta: -5 + 23, unknown: 7 }]); // 20 + 3 at t 4 buy: one order of 23
  assert.deepEqual(tapeSpeedAt(r, 4e6, 2), { prints: 3 / 2, volume: 24 / 2 });
  assert.deepEqual(paceAt(r, 5e6, 2), { r: 30 / 2, P: 1 }); // (3, 5]: 20 + 3 buy, 7 no side
});

test('footprint rows, size filter by prints / orders, diagonal imbalances, COT', () => {
  const r = rows([[1, 100, 12, -1], [1, 100, 4, -1], [2, 101, 30, 1], [3, 103, 9, 1], [3, 103, 3, 1], [4, 104, 2, 0]]);
  assert.deepEqual([...footprintCells(r, 0.25, 4).cells], [[100, [16, 42, 0]], [104, [0, 0, 2]]]); // ticks 100–103 in one 4-tick row
  assert.deepEqual([...footprintCells(r, 0.25, 1, { minSize: 10 }).cells], [[100, [12, 0, 0]], [101, [0, 30, 0]]]);
  assert.deepEqual([...footprintCells(r, 0.25, 1, { minSize: 10, unit: 'order' }).cells], [[100, [16, 0, 0]], [101, [0, 30, 0]], [103, [0, 12, 0]]]);
  // Worked example of docs/STUDIES.md (profile imbalances): 101 bid 2 ask 9; 100 bid 3 ask 1 → 101 buy imbalance; 100 bid under the minimum.
  const cells = new Map([[101, [2, 9, 0]], [100, [3, 1, 0]]]);
  assert.deepEqual(imbalances(cells, 1, { ratio: 3, min: 5 }), { buy: [101], sell: [], stackedBuy: [], stackedSell: [] });
  const st = new Map([[10, [0, 15, 0]], [11, [0, 20, 0]], [12, [0, 30, 0]]]); // zero opposite: counts at min × ratio = 15
  assert.deepEqual(imbalances(st, 1, { ratio: 3, min: 5, stacked: 3 }).stackedBuy, [[10, 12]]);
  // COT: the high (104) is the last print, no side → 0 of 2 contracts; from the low 100: first print −12 − 4 + 30 + 9 + 3, last print −4 + 30 + 9 + 3.
  const c = cot(r, 'first'); assert.equal(c.cotHigh, 0); assert.equal(c.cotHighPct, 0);
  assert.equal(c.cotLow, 26); assert.ok(Math.abs(c.cotLowPct - 26 / 60 * 100) < 1e-12);
  assert.equal(cot(r, 'last').cotLow, 38);
});

test('studies: swing points, TD Effort, RSI / EMA conventions', () => {
  const b = [5, 6, 7, 9, 7, 6, 5, 6].map(h => ({ high: h, low: h - 2 }));
  assert.deepEqual(lastConfirmedSwings(b, 3, 3), { high: 9, low: null }); // bar 3 confirmed at bar 6
  // DEFINITIONS F08.07 validation: mean E of the previous 20 = 50; open 18000, close 18003, volume 600, buy 420, sell 170 → E 200, z 4, buy.
  const prev = Array.from({ length: 20 }, () => ({ open: 0, close: 0, volume: 50, buy: 25, sell: 25 }));
  const e = tdEffort([...prev, { open: 18000 * 0.25, close: 18003 * 0.25, volume: 600, buy: 420, sell: 170 }], 0.25).at(-1);
  assert.deepEqual(e, { effort: 200, z: 4, dir: 1 });
  assert.equal(rsi([1, 1, 1, 1], 2).at(-1), 50); // no gains and no losses → 50 (docs/STUDIES.md)
  assert.deepEqual(ema([1, 2, 3], 2), [null, 1 + 2 / 3 * (2 - 1), 1 + 2 / 3 + 2 / 3 * (3 - (1 + 2 / 3))]);
  assert.deepEqual(sma([1, 2, 3, 4], 2), [null, 1.5, 2.5, 3.5]);
});

test('bars CSV parse (chart Export → Visible bars as CSV)', () => {
  const csv = 'start_utc,end_utc,start_exchange,open,high,low,close,volume,buy,sell,no_side,trades,state,source\n2026-10-12T16:55:00.000Z,2026-10-12T16:57:00.000Z,2026-10-12 11:55:00,6490.25,6491.00,6489.75,6490.50,120,70,40,10,33,complete,tick tape\n2026-10-12T16:57:00.000Z,,2026-10-12 11:57:00,,,,,0,,,,0,forming,tick tape\n';
  const b = parseBarsCsv(csv, 0.25);
  assert.deepEqual([b[0].open, b[0].high, b[0].low, b[0].close, b[0].volume, b[0].noSide, b[0].trades], [25961, 25964, 25959, 25962, 120, 10, 33]);
  assert.equal(b[1].open, null); assert.equal(b[1].buy, null); assert.equal(b[0].start, Date.parse('2026-10-12T16:55:00Z') * 1000);
});

test('chart suite registered: every check id it reports is in the matrix (suite charts) and every listed row uses one', () => {
  assert.equal(SUITE.name, 'charts'); assert.equal(typeof SUITE.run, 'function'); assert.equal(typeof SUITE.printExpected, 'function');
  assert.ok(CHECK_ORDER.length >= 20);
  const ids = Object.entries(CHECKS).filter(([, c]) => c.suite === 'charts').map(([id]) => id);
  assert.ok(ids.length >= 30);
  for (const id of ids) if (id !== 'CHARTS-RESTORE') assert.ok(ROWS.some(r => r[3].includes(id)), id + ' used by a row');
  for (const row of ['F02 accessible chart identity', 'F03 chart-library patch evaluation', 'F06.03', 'F06.04', 'F06.05', 'F06.06', 'F07.01', 'F07.02', 'F07.03', 'F07.04', 'F07.05', 'F07.06', 'F07.07', 'F08.01', 'F08.02', 'F08.03', 'F08.04', 'F08.05', 'F08.06', 'F08.07', 'F08.08', 'F08.09', 'F09.02', 'F09.03', 'F09.04', 'F09.05', 'F09.06', 'F09.07', 'F09.08'])
    assert.ok(ROWS.find(r => r[0] === row)[3].some(c => CHECKS[c]?.suite === 'charts'), row + ' has a chart-suite check');
});

// PROJECT ordered-plan step 3 — footprint variants (F09.01–F09.03 / E02), bar statistics and the COT percentage (F09.07) and
// the overlays' session reset including custom windows (F09.08). Every expected value is worked by hand in the comments
// from the raw trades and the rules in docs/STUDIES.md (#footprint, #bar-statistics, #session-reset) — never taken from the
// functions under test. Where two implementations exist (the RTH split versus a 08:30–15:00 custom window; the old and new
// imbalance code with default options) they are compared against each other as an independent check.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { imbalances } from '../src/core/orderflow.mjs';

const { Bar, BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { footprintCells, footprintImbalances, footprintPoc, dominantSide, cellNumber, formatCount, histogramSpans, filterText, readFootprintSettings, defaultFootprintSettings } = await import('../src/desk/footprint.ts');
const { barStats, sessionStats, imbalanceZones, unfinishedLevels, STAT_DEFS } = await import('../src/desk/studies.ts');
const { customSegmentStart, resetSegmentStart, readReset } = await import('../src/desk/resets.ts');

const us = iso => Date.parse(iso) * 1000;
const ms = iso => Date.parse(iso);
/** trades: [iso, tick, size, side, flags?] */
const tapeOf = trades => { const t = new Tape(4); for (const [iso, tick, size, side, flags] of trades) t.push(us(iso), tick, size, side, flags ?? 0); return t; };
const barsOf = (spec, tape, s0 = 0) => { const b = new BarBuilder(spec, s0); b.update(tape); return b.bars; };
const sorted = m => [...m].sort((a, b) => a[0] - b[0]).map(([k, r]) => [k, ...r]);
const close = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;

/** The imbalance rule as it was before this batch (verbatim), for the default-options equivalence check. */
function oldImbalances(fp, ratio = 3, minVolume = 5, step = 1, stack = 3) {
  const buy = new Set(), sell = new Set();
  for (const [t, r] of fp) {
    const ask = r[1], bid = r[0];
    const below = fp.get(t - step)?.[0] ?? 0, above = fp.get(t + step)?.[1] ?? 0;
    if (ask >= minVolume && ask >= ratio * Math.max(below, 1e-9) && (below > 0 || ask >= minVolume * ratio)) buy.add(t);
    if (bid >= minVolume && bid >= ratio * Math.max(above, 1e-9) && (above > 0 || bid >= minVolume * ratio)) sell.add(t);
  }
  const stacked = set => { const out = [], s = [...set].sort((a, b) => a - b); let run = []; for (const t of s) { if (run.length && t - run[run.length - 1] !== step) { if (run.length >= stack) out.push([run[0], run[run.length - 1]]); run = []; } run.push(t); } if (run.length >= stack) out.push([run[0], run[run.length - 1]]); return out; };
  return { buy, sell, stackedBuy: stacked(buy), stackedSell: stacked(sell) };
}

test('imbalances: diagonal versus same-price comparison and the three zero policies, by hand; defaults unchanged (seeded equivalence)', () => {
  // Rows [bid (sell), ask (buy), no side]: 100 [2, 10, 0], 101 [0, 9, 0], 102 [6, 0, 1], 103 [1, 20, 0]; ratio 3, minimum 5.
  const fp = new Map([[100, [2, 10, 0]], [101, [0, 9, 0]], [102, [6, 0, 1]], [103, [1, 20, 0]]]);
  const run = (o, stack = 3) => { const r = imbalances(fp, 3, 5, 1, stack, o); return [[...r.buy].sort(), [...r.sell].sort(), r.stackedBuy, r.stackedSell]; };
  // Diagonal, zero "minimum": buy 100 ask 10 vs bid(99) none → zero → needs 5 × 3 = 15: no. 101 ask 9 vs bid(100) 2 → 9 ≥ 6: buy.
  // 102 ask 0: never. 103 ask 20 vs bid(102) 6 → 20 ≥ 18: buy. Sells: 100 bid 2 < 5; 101 bid 0; 102 bid 6 vs ask(103) 20 → 6 < 60; 103 bid 1 < 5.
  assert.deepEqual(run({}), [[101, 103], [], [], []]);
  assert.deepEqual(run({ compare: 'diagonal', zero: 'minimum' }), run({}));
  // "skip": a zero opposite is never an imbalance — the same here (100 was not one either).
  assert.deepEqual(run({ zero: 'skip' }), [[101, 103], [], [], []]);
  // "any": 100's ask 10 ≥ minimum 5 against zero counts → buys 100, 101, 103; with stacks of 2: 100–101 (102 breaks the run).
  assert.deepEqual(run({ zero: 'any' }, 2), [[100, 101, 103], [], [[100, 101]], []]);
  // Same price, "minimum": buy 100 ask 10 vs bid 2 → 10 ≥ 6: buy; 101 ask 9 vs bid 0 → zero → 9 < 15: no; 103 ask 20 vs bid 1: buy.
  // Sells: 102 bid 6 vs ask 0 → zero → 6 < 15: no.
  assert.deepEqual(run({ compare: 'horizontal' }), [[100, 103], [], [], []]);
  // Same price, "any": 101 (9 ≥ 5 vs 0) buys too; 102 sells (6 ≥ 5 vs 0). Same price, "skip": only real ratios: 100, 103.
  assert.deepEqual(run({ compare: 'horizontal', zero: 'any' }), [[100, 101, 103], [102], [], []]); // 100–101 is a run of 2, not a stack of 3
  assert.deepEqual(run({ compare: 'horizontal', zero: 'skip' }), [[100, 103], [], [], []]);
  // The imbalanced side must be above 0: minimum 0 and "any" never flag an empty side.
  assert.deepEqual([...imbalances(new Map([[5, [0, 0, 4]]]), 3, 0, 1, 3, { zero: 'any' }).buy], []);
  // Defaults equal the previous code over 3,000 seeded footprints (row steps 1 and 4, ratios 1.5–5, minimums 0–8).
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  for (let k = 0; k < 3000; k++) {
    const step = k % 2 ? 4 : 1, m = new Map(), n = 1 + rnd(9);
    for (let j = 0; j < n; j++) m.set((rnd(12) - 4) * step, [rnd(4) ? rnd(30) : 0, rnd(4) ? rnd(30) : 0, rnd(3) ? 0 : rnd(5)]);
    const ratio = 1.5 + rnd(8) / 2, min = rnd(9), stack = 2 + rnd(3), a = imbalances(m, ratio, min, step, stack), b = oldImbalances(m, ratio, min, step, stack);
    assert.deepEqual([[...a.buy].sort(), [...a.sell].sort(), a.stackedBuy, a.stackedSell], [[...b.buy].sort(), [...b.sell].sort(), b.stackedBuy, b.stackedSell], JSON.stringify([...m]));
  }
});

test('footprint cells: rows anchored at tick 0 (negative ticks too), sides kept apart, volume conserved, POC ties to the lower row', () => {
  // One 60 s bar: (tick, size, side) −5 3 buy, −4 2 sell, −1 7 no side, 0 4 buy, 3 1 sell, 4 10 buy. Volume 27.
  const T = '2026-10-07T14:00:';
  const tape = tapeOf([[T + '01Z', -5, 3, 1], [T + '02Z', -4, 2, -1], [T + '03Z', -1, 7, 0], [T + '04Z', 0, 4, 1], [T + '05Z', 3, 1, -1], [T + '06Z', 4, 10, 1]]);
  const [bar] = barsOf({ kind: 'time', seconds: 60 }, tape);
  // Row size 4: ⌊−5/4⌋·4 = −8 (−8…−5), ⌊−4/4⌋·4 = −4 and ⌊−1/4⌋·4 = −4 (−4…−1), 0 and 3 → 0, 4 → 4.
  const c = footprintCells(bar, 4);
  assert.deepEqual(sorted(c.rows), [[-8, 0, 3, 0], [-4, 2, 0, 7], [0, 1, 4, 0], [4, 0, 10, 0]]);
  assert.deepEqual([c.filter, c.shown, c.total, c.priced], ['off', { volume: 27, units: 6 }, { volume: 27, units: 6 }, 27]);
  // Conservation: 3 + 9 + 5 + 10 = 27 = the bar's volume; no-side 7 never in a side.
  assert.equal([...c.rows.values()].reduce((s, r) => s + r[0] + r[1] + r[2], 0), bar.volume);
  // Row volumes −8: 3, −4: 9, 0: 5, 4: 10 → POC 4. Row size 1 rows: −5 3, −4 2, −1 7, 0 4, 3 1, 4 10 → POC 4.
  assert.equal(footprintPoc(c.rows), 4);
  // A tie: 100 traded first (5), then 99 (5) → the lower row 99 (the desk's finishProfile rule), not the first-traded one.
  const [tie] = barsOf({ kind: 'time', seconds: 60 }, tapeOf([[T + '01Z', 100, 5, 1], [T + '02Z', 99, 5, -1]]));
  assert.equal(footprintPoc(footprintCells(tie, 1).rows), 99);
  // Dominant side per row: [2, 0] sell, [1, 4] buy, [3, 3] neither (no side ignored).
  assert.deepEqual([dominantSide([2, 0, 7]), dominantSide([1, 4, 0]), dominantSide([3, 3, 9])], [-1, 1, 0]);
});

test('size filter: prints versus aggressive orders (grouped inside the bar), cancelled prints excluded, totals disclosed; history bars unavailable', () => {
  const T = '2026-10-07T14:00:';
  // A (1 s, buy): 10×4, 11×3 → order 7 · B (2 s, sell): 10×8, 9×2 → order 10 · C (3 s, no side): 10×6 · a cancelled 11×5 (4 s) ·
  // D (5 s, buy): 11×1. Volume 4 + 3 + 8 + 2 + 6 + 1 = 24 in 6 prints and 4 orders (the cancelled print counts for nothing).
  const tape = tapeOf([[T + '01Z', 10, 4, 1], [T + '01Z', 11, 3, 1], [T + '02Z', 10, 8, -1], [T + '02Z', 9, 2, -1], [T + '03Z', 10, 6, 0], [T + '04Z', 11, 5, 1, FLAG.CANCELLED], [T + '05Z', 11, 1, 1]]);
  const [bar] = barsOf({ kind: 'time', seconds: 60 }, tape);
  assert.deepEqual([bar.volume, bar.trades, bar.orders], [24, 6, 4]);
  // Prints ≥ 5: 8 (sell at 10) and 6 (no side at 10) → row 10 [8, 0, 6]; 14 of 24 contracts in 2 of 6 prints.
  const p = footprintCells(bar, 1, { minSize: 5, unit: 'print', tape });
  assert.deepEqual([sorted(p.rows), p.filter, p.shown, p.total], [[[10, 8, 0, 6]], 'applied', { volume: 14, units: 2 }, { volume: 24, units: 6 }]);
  assert.equal(filterText(p, { minSize: 5, filterUnit: 'print', numbers: 'full' }), 'filter ≥ 5 prints: 14 of 24 contracts in 2 of 6 prints');
  // Orders ≥ 7: A (7) and B (10) → 9 [2, 0, 0], 10 [8, 4, 0], 11 [0, 3, 0]; 17 of 24 contracts in 2 of 4 orders. C (6), D (1) out.
  const o = footprintCells(bar, 1, { minSize: 7, unit: 'order', tape });
  assert.deepEqual([sorted(o.rows), o.shown, o.total], [[[9, 2, 0, 0], [10, 8, 4, 0], [11, 0, 3, 0]], { volume: 17, units: 2 }, { volume: 24, units: 4 }]);
  // Orders ≥ 11: none; nothing drawn, all disclosed.
  const none = footprintCells(bar, 1, { minSize: 11, unit: 'order', tape });
  assert.deepEqual([none.rows.size, none.shown, none.total], [0, { volume: 0, units: 0 }, { volume: 24, units: 4 }]);
  // Filter with row size 2: prints ≥ 5 → 8 sell at 10 and 6 no side at 10 → row 10 (10…11).
  assert.deepEqual(sorted(footprintCells(bar, 2, { minSize: 5, tape }).rows), [[10, 8, 0, 6]]);
  // An order split by a tick-bar boundary counts as two parts: 1-trade bars of A's prints (4, then 3) — neither part reaches 5.
  const split = tapeOf([[T + '01Z', 10, 4, 1], [T + '01Z', 11, 3, 1]]), ticks = barsOf({ kind: 'tick', count: 1 }, split);
  assert.deepEqual(ticks.map(b => footprintCells(b, 1, { minSize: 5, unit: 'order', tape: split }).shown), [{ volume: 0, units: 0 }, { volume: 0, units: 0 }]);
  // A history bar has no trade sizes: no cells under a filter (never the unfiltered ones), its volume disclosed.
  const S0 = us('2026-10-06T22:00:00Z'), start = us('2026-10-07T14:00:00Z');
  const [h] = historyBars([['BAR', 1, 'CME:ESZ6', 'minute', start, start + 60e6, 25, 25.25, 25, 25.25, 9, 3, 5, 4, 25.1, null, '2026-10-07', [[25, 0, 5, 0], [25.25, 0, 0, 4]]]], 0.25, 60, S0);
  const hc = footprintCells(h, 1, { minSize: 2, tape });
  assert.deepEqual([hc.filter, hc.rows.size, hc.total], ['unavailable', 0, { volume: 9, units: null }]);
  assert.equal(filterText(hc, { minSize: 2, filterUnit: 'print', numbers: 'full' }), 'filter ≥ 2 prints: no trade sizes (history bar: 9 contracts not shown)');
  // Unfiltered, the history bar's profile rows (25.00 = tick 100: buy 5; 25.25 = tick 101: sell 4).
  assert.deepEqual(sorted(footprintCells(h, 1).rows), [[100, 0, 5, 0], [101, 4, 0, 0]]);
});

test('numbers, zero display and histogram geometry by hand; saved footprint settings (older charts, malformed values)', () => {
  const s = { numbers: 'compact', zeros: 'show' };
  assert.deepEqual([cellNumber(0, s), cellNumber(0, { ...s, zeros: 'blank' }), cellNumber(0, { ...s, zeros: 'dash' })], ['0', '', '–']);
  // 12,345 compact: ≥ 10,000 → 12.345 thousand to one decimal = 12.3K; full: 12345. Signed: +5, −12.3K.
  assert.deepEqual([formatCount(12345, 'compact'), formatCount(12345, 'full'), cellNumber(5, s, true), cellNumber(-12345, s, true), cellNumber(0, s, true)], ['12.3K', '12345', '+5', '-12.3K', '0']);
  // Row [sell 2, buy 6, no side 2]; scales: volume 20, side 8, delta 4. Volume 10 / 20 = 0.5 from the left.
  const r = [2, 6, 2], sc = { maxVol: 20, maxSide: 8, maxDelta: 4 };
  assert.deepEqual(histogramSpans('volume', r, sc), [{ x: 0, w: 0.5, kind: 'volume' }]);
  // Bid × ask from the centre: sell 0.5 × 2/8 = 0.125 to the left (x 0.375), buy 0.5 × 6/8 = 0.375 to the right.
  assert.deepEqual(histogramSpans('bidask', r, sc), [{ x: 0.375, w: 0.125, kind: 'sell' }, { x: 0.5, w: 0.375, kind: 'buy' }]);
  // Delta +4: 0.5 × 4/4 = 0.5 to the right; a delta of −2 (row [3, 1, 0]): 0.5 × 2/4 = 0.25 to the left (x 0.25).
  assert.deepEqual(histogramSpans('delta', r, sc), [{ x: 0.5, w: 0.5, kind: 'buy' }]);
  assert.deepEqual(histogramSpans('delta', [3, 1, 0], sc), [{ x: 0.25, w: 0.25, kind: 'sell' }]);
  // Delta + volume: volume 10/20 = 0.5 and the delta part 4/20 = 0.2 on the same scale, in the buy colour.
  assert.deepEqual(histogramSpans('deltaVolume', r, sc), [{ x: 0, w: 0.5, kind: 'volume' }, { x: 0, w: 0.2, kind: 'buy' }]);
  // An older chart's saved footprint (the nine original fields) keeps them and gets every new field's default, silently.
  const old = { mode: 'delta', rowTicks: 4, colorBy: 'volume', imbalanceRatio: 2.5, imbalanceMin: 10, showPoc: false, showImbalance: true, showCandle: false, stacked: 4 };
  const read = readFootprintSettings(old);
  assert.deepEqual(read, { settings: { ...defaultFootprintSettings(), ...old }, problems: [] });
  assert.deepEqual([read.settings.display, read.settings.minSize, read.settings.compare, read.settings.zeroPolicy, read.settings.highlight, read.settings.textBy], ['boxes', 0, 'diagonal', 'minimum', 'imbalance', 'imbalance']);
  // Malformed values are reported, one problem each, and replaced by the default.
  const bad = readFootprintSettings({ mode: 'heat', rowTicks: 0, minSize: -1, compare: 'up', zeroPolicy: 0, imbalanceRatio: 1, stacked: 2.5, showPoc: 'yes' });
  assert.deepEqual(bad.settings, defaultFootprintSettings());
  assert.equal(bad.problems.length, 8);
  // Footprint imbalances use the chosen options on the drawn rows (row size 2: rows 100 and 102, one row = 2 ticks apart).
  const rows = new Map([[100, [1, 9, 0]], [102, [0, 2, 0]]]);
  // Diagonal: buy at 102 ask 2 < 5; buy at 100 ask 9 vs bid(98) none → zero "minimum" 9 < 15: none. Same price: 100 ask 9 ≥ 3 × 1: buy.
  assert.deepEqual([...footprintImbalances(rows, { ...defaultFootprintSettings() }, 2).buy], []);
  assert.deepEqual([...footprintImbalances(rows, { ...defaultFootprintSettings(), compare: 'horizontal' }, 2).buy], [100]);
});

test('bar statistics by hand: sides, orders, duration, rates, ratios, delta path, COT from the first and the last print at the extreme, COT %', () => {
  const T = '2026-10-07T14:00:';
  // p0 2 s 100×5 buy · p1 5 s 102×3 sell · p2 5 s 102×2 sell (same order) · p3 9 s 101×4 no side · p4 12 s 102×6 buy (re-test)
  // · p5 20 s 99×1 sell · p6 30 s 100×2 buy.
  const tape = tapeOf([[T + '02Z', 100, 5, 1], [T + '05Z', 102, 3, -1], [T + '05Z', 102, 2, -1], [T + '09Z', 101, 4, 0], [T + '12Z', 102, 6, 1], [T + '20Z', 99, 1, -1], [T + '30Z', 100, 2, 1]]);
  const [bar] = barsOf({ kind: 'time', seconds: 60 }, tape);
  const st = barStats(bar, tape);
  // Volume 23; buy 5 + 6 + 2 = 13; sell 3 + 2 + 1 = 6; no side 4; delta 7; delta % 7/23 × 100.
  assert.deepEqual([st.volume, st.buy, st.sell, st.unknown, st.delta], [23, 13, 6, 4, 7]);
  assert.ok(close(st.deltaPct, 700 / 23));
  // Trades 7; orders: p0 | p1+p2 | p3 | p4 | p5 | p6 = 6. Duration: the minute's start 14:00:00 to the last trade 14:00:30 = 30 s.
  assert.deepEqual([st.trades, st.orders, st.duration], [7, 6, 30]);
  // Rates and ratios: 23/30 contracts/s, 7/30 trades/s, 23/7 per trade, 23/6 per order, buy ÷ sell 13/6.
  assert.ok(close(st.volRate, 23 / 30) && close(st.tradeRate, 7 / 30) && close(st.avgTrade, 23 / 7) && close(st.avgOrder, 23 / 6) && close(st.buySell, 13 / 6));
  // Running delta after each print: 5, 2, 0, 0, 6, 5, 7 → high 7, low 0.
  assert.deepEqual([st.maxDelta, st.minDelta], [7, 0]);
  // High 102 first made by p1: COT = −3 −2 +0 +6 −1 +2 = 2 over 3+2+4+6+1+2 = 18 contracts → 11.11 %.
  // Low 99 (only p5): −1 + 2 = 1 over 1 + 2 = 3 → 33.33 %.
  assert.deepEqual([st.cotHigh, st.cotLow], [2, 1]);
  assert.ok(close(st.cotHighPct, 200 / 18) && close(st.cotLowPct, 100 / 3));
  // From the LAST print at the high (p4): 6 − 1 + 2 = 7 over 6 + 1 + 2 = 9 → 77.78 %; the low is unchanged (one print there).
  const last = barStats(bar, tape, { cotFrom: 'last' });
  assert.deepEqual([last.cotHigh, last.cotLow], [7, 1]);
  assert.ok(close(last.cotHighPct, 700 / 9) && close(last.cotLowPct, 100 / 3));
  // A cancelled print at a new high (103) is not the anchor: the same COT as without it.
  const tc = tapeOf([[T + '02Z', 100, 5, 1], [T + '05Z', 102, 3, -1], [T + '06Z', 103, 9, 1, FLAG.CANCELLED], [T + '09Z', 101, 4, -1]]);
  const [bc] = barsOf({ kind: 'time', seconds: 60 }, tc), sc = barStats(bc, tc);
  // High 102 by the second print: −3 − 4 = −7 over 3 + 4 = 7 → −100 %. Volume 12 (the cancelled 9 excluded).
  assert.deepEqual([bc.volume, sc.cotHigh, sc.cotHighPct], [12, -7, -100]);
  // One trade exactly at the bar's start: duration 0 → rates unknown (null), not infinite.
  const [one] = barsOf({ kind: 'time', seconds: 60 }, tapeOf([[T + '00Z', 100, 3, 1]]));
  const so = barStats(one, tapeOf([[T + '00Z', 100, 3, 1]]));
  assert.deepEqual([so.duration, so.volRate, so.tradeRate, so.buySell, so.avgTrade], [0, null, null, null, 3]); // sell 0: one-sided, no finite ratio
});

test('bar statistics: unknown is null, never 0 — history bars without sides, history delta extremes, empty Renko bricks', () => {
  const S0 = us('2026-10-06T22:00:00Z'), start = us('2026-10-07T14:00:00Z');
  // A history minute whose source sent no aggressor split (buy −1): sides, delta, no-side, ratio and delta % unknown; orders and COT unknown.
  const [na] = historyBars([['BAR', 1, 'CME:ESZ6', 'minute', start, start + 60e6, 25, 25.25, 25, 25.25, 9, 3, -1, -1, 25.1, null, '2026-10-07', null]], 0.25, 60, S0);
  const sn = barStats(na);
  assert.deepEqual([sn.volume, sn.trades, sn.buy, sn.sell, sn.unknown, sn.delta, sn.deltaPct, sn.buySell, sn.orders, sn.maxDelta, sn.minDelta, sn.cotHigh, sn.cotHighPct], [9, 3, null, null, null, null, null, null, null, null, null, null, null]);
  // Duration of a history bar: the minute's start to the end of its source row = 60 s (minute resolution).
  assert.equal(sn.duration, 60);
  // A 5-minute bar from two history minutes with sides: delta known (5 − 4 + 1 − 3 = −1), but its delta high/low are only known
  // at minute ends (1, then −1), not along the path: unknown.
  const rows = [['BAR', 1, 'K', 'minute', start, start + 60e6, 25, 25, 25, 25, 9, 2, 5, 4, 25, null, 'd', null], ['BAR', 2, 'K', 'minute', start + 60e6, start + 120e6, 25, 25, 25, 25, 4, 2, 1, 3, 25, null, 'd', null]];
  const [h5] = historyBars(rows, 0.25, 300, S0), s5 = barStats(h5);
  assert.deepEqual([s5.delta, s5.maxDelta, s5.minDelta, s5.buy, s5.sell], [-1, null, null, 6, 7]);
  // Renko 2-tick bricks: 100 → 104 in one trade completes bricks 100–102 and 102–104; the second brick has no trade of its own.
  const T = '2026-10-07T14:00:', tr = tapeOf([[T + '01Z', 100, 1, 1], [T + '02Z', 104, 2, 1]]), rk = barsOf({ kind: 'renko', ticks: 2 }, tr);
  const empty = rk.find(b => b.trades === 0);
  assert.ok(empty, 'an empty brick exists');
  const se = barStats(empty, tr);
  assert.deepEqual([se.volume, se.duration, se.volRate, se.deltaPct, se.avgTrade, se.cotHigh], [0, null, null, null, null, null]);
  // Every grid row has a definition, a label and a display kind.
  for (const [k, d] of Object.entries(STAT_DEFS)) assert.ok(d.label && d.short && d.def && ['count', 'signed', 'pct', 'seconds', 'rate', 'ratio'].includes(d.kind), k);
});

test('custom reset segments by hand: same-day and overnight windows, clipping at the session open, CDT/CST, EUREX; the RTH window equals the RTH split', () => {
  // CME trading date 2026-10-07 (CDT, UTC−5): session opens 10-06 17:00 = 22:00Z. Window 08:00–11:30 = 13:00Z–16:30Z.
  const seg = (iso, f, t, ex = 'CME') => new Date(customSegmentStart(ex, ms(iso), f, t)).toISOString();
  assert.equal(seg('2026-10-07T12:59:00Z', 480, 690), '2026-10-06T22:00:00.000Z');
  assert.equal(seg('2026-10-07T13:00:00Z', 480, 690), '2026-10-07T13:00:00.000Z');
  assert.equal(seg('2026-10-07T16:29:00Z', 480, 690), '2026-10-07T13:00:00.000Z');
  assert.equal(seg('2026-10-07T16:30:00Z', 480, 690), '2026-10-07T16:30:00.000Z');
  assert.equal(seg('2026-10-07T20:59:00Z', 480, 690), '2026-10-07T16:30:00.000Z');
  // Overnight 18:00–02:00 for 10-07: 10-06 18:00 CDT = 23:00Z → 10-07 02:00 CDT = 07:00Z.
  assert.equal(seg('2026-10-06T22:30:00Z', 1080, 120), '2026-10-06T22:00:00.000Z');
  assert.equal(seg('2026-10-06T23:00:00Z', 1080, 120), '2026-10-06T23:00:00.000Z');
  assert.equal(seg('2026-10-07T06:59:00Z', 1080, 120), '2026-10-06T23:00:00.000Z');
  assert.equal(seg('2026-10-07T07:00:00Z', 1080, 120), '2026-10-07T07:00:00.000Z');
  // 16:00–10:00 for 10-07 starts 10-06 16:00 CDT = 21:00Z, before the session open (22:00Z): the window part begins at the open.
  assert.equal(seg('2026-10-06T22:00:00Z', 960, 600), '2026-10-06T22:00:00.000Z');
  assert.equal(seg('2026-10-07T14:59:00Z', 960, 600), '2026-10-06T22:00:00.000Z');
  assert.equal(seg('2026-10-07T15:00:00Z', 960, 600), '2026-10-07T15:00:00.000Z');
  // 16:15–16:45 lies after the session's close (16:00 CDT = 21:00Z): the session is not split.
  assert.equal(seg('2026-10-07T20:00:00Z', 975, 1005), '2026-10-06T22:00:00.000Z');
  // CST after the November change: Monday 2026-11-02, 08:00 CST = 14:00Z (session opened Sunday 17:00 CST = 23:00Z).
  assert.equal(seg('2026-11-02T13:59:00Z', 480, 690), '2026-11-01T23:00:00.000Z');
  assert.equal(seg('2026-11-02T14:00:00Z', 480, 690), '2026-11-02T14:00:00.000Z');
  // Fall back: 01:30–01:00 for 11-02 starts 11-01 01:30 (first occurrence, CDT = 06:30Z), before the session open 23:00Z → clipped;
  // it ends 11-02 01:00 CST = 07:00Z.
  assert.equal(seg('2026-11-02T06:59:00Z', 90, 60), '2026-11-01T23:00:00.000Z');
  assert.equal(seg('2026-11-02T07:00:00Z', 90, 60), '2026-11-02T07:00:00.000Z');
  // EUREX (Berlin, CEST UTC+2; session opens 01:10): 10:00–12:00 on 2026-10-07 = 08:00Z–10:00Z.
  assert.equal(seg('2026-10-07T07:59:00Z', 600, 720, 'EUREX'), '2026-10-06T23:10:00.000Z');
  assert.equal(seg('2026-10-07T09:30:00Z', 600, 720, 'EUREX'), '2026-10-07T08:00:00.000Z');
  assert.equal(seg('2026-10-07T10:00:00Z', 600, 720, 'EUREX'), '2026-10-07T10:00:00.000Z');
  // Independent cross-check: the session table's RTH window as a custom window gives exactly the RTH split, every 7 minutes over a
  // CDT week, the CST week after the change, and EUREX (09:00–17:30) across the late-October European change.
  for (const [ex, f, t, from, to] of [['CME', 510, 900, '2026-10-04T21:00:00Z', '2026-10-10T00:00:00Z'], ['CME', 510, 900, '2026-11-01T21:00:00Z', '2026-11-07T00:00:00Z'], ['EUREX', 540, 1050, '2026-10-23T00:00:00Z', '2026-10-31T00:00:00Z']])
    for (let m = ms(from); m < ms(to); m += 7 * 60e3) assert.equal(customSegmentStart(ex, m, f, t), segmentStart(ex, m, 'rth'), ex + ' ' + new Date(m).toISOString());
  // resetSegmentStart: ETH / RTH are the session table's; an unusable custom window falls back to ETH.
  const m = ms('2026-10-07T14:00:00Z');
  assert.equal(resetSegmentStart('CME', m, 'rth'), segmentStart('CME', m, 'rth'));
  assert.equal(resetSegmentStart('CME', m, 'custom', { from: '08:00', to: '11:30' }), ms('2026-10-07T13:00:00Z'));
  assert.equal(resetSegmentStart('CME', m, 'custom', { from: '9am', to: '11:30' }), segmentStart('CME', m, 'eth'));
  // Saved settings: older charts (no window) → ETH and the default window; malformed → reported, ETH.
  assert.deepEqual(readReset(undefined, undefined), { mode: 'eth', window: { from: '08:30', to: '11:30' }, problems: [] });
  assert.deepEqual(readReset('rth', undefined).mode, 'rth');
  assert.deepEqual(readReset('custom', { from: '18:00', to: '02:00' }), { mode: 'custom', window: { from: '18:00', to: '02:00' }, problems: [] });
  const bad = readReset('custom', { from: '25:00', to: '08:30' });
  assert.deepEqual([bad.mode, bad.problems.length], ['eth', 2]); // 25:00 refused → 08:30 used → 08:30–08:30 empty → ETH
  assert.equal(readReset('weekly', undefined).problems.length, 1);
});

test('session statistics at ETH, RTH and custom resets by hand: totals, partial segments, unresolved corrections, unknown sides', () => {
  // CME 2026-10-07 (CDT): 13:00Z buy 4 · 13:20Z sell 1 · 13:35Z buy 2 (unresolved correction) · 13:50Z no side 5; 15-minute bars
  // 13:00, 13:15, 13:30, 13:45. Session opened 10-06 22:00Z; the data starts 13:00Z → the ETH segment is partial.
  const tape = tapeOf([['2026-10-07T13:00:00Z', 100, 4, 1], ['2026-10-07T13:20:00Z', 101, 1, -1], ['2026-10-07T13:35:00Z', 102, 2, 1, FLAG.UNCERTAIN], ['2026-10-07T13:50:00Z', 103, 5, 0]]);
  const bars = barsOf({ kind: 'time', seconds: 900 }, tape), loaded = us('2026-10-07T13:00:00Z');
  const run = (mode, w) => sessionStats(bars, u => resetSegmentStart('CME', u / 1000, mode, w), loaded).map(x => [x.volume, x.delta, x.partial, x.uncertain]);
  // ETH: volume 4, 5, 7, 12; delta 4, 3, 5, 5; all partial; uncertain from the 13:30 bar on.
  assert.deepEqual(run('eth'), [[4, 4, true, false], [5, 3, true, false], [7, 5, true, true], [12, 5, true, true]]);
  // RTH split (open 08:30 CDT = 13:30Z): overnight 4, 5 (delta 4, 3; partial); RTH from 13:30: 2, 7 (delta 2, 2; complete, uncertain).
  assert.deepEqual(run('rth'), [[4, 4, true, false], [5, 3, true, false], [2, 2, false, true], [7, 2, false, true]]);
  // Custom 08:15–08:45 CDT = 13:15Z–13:45Z: before (13:00 bar) 4/4 partial; window (13:15, 13:30) 1/−1 then 3/1, uncertain from
  // 13:30; after (13:45 from 13:45Z) 5/0 — a new segment, so the earlier correction does not carry into it.
  assert.deepEqual(run('custom', { from: '08:15', to: '08:45' }), [[4, 4, true, false], [1, -1, false, false], [3, 1, false, true], [5, 0, false, false]]);
  // A bar without sides makes the session delta unknown from it to the segment's end (as the CVD pane), the volume still adds up.
  const a = new Bar(); a.start = us('2026-10-07T13:00:00Z'); a.add(a.start, 100, 3, 1);
  const b = new Bar(); b.start = us('2026-10-07T13:15:00Z'); b.add(b.start, 100, 2, 0); b.noAggressor = true;
  const c = new Bar(); c.start = us('2026-10-07T13:45:00Z'); c.add(c.start, 100, 1, 1);
  const seg = u => resetSegmentStart('CME', u / 1000, 'custom', { from: '08:15', to: '08:45' });
  assert.deepEqual(sessionStats([a, b, c], seg, loaded).map(x => [x.volume, x.delta]), [[3, 3], [2, null], [1, 1]]); // b's segment is the window; c starts the next
  assert.deepEqual(sessionStats([a, b, c], u => segmentStart('CME', u / 1000), loaded).map(x => [x.volume, x.delta]), [[3, 3], [5, null], [6, null]]);
});

test('trackers: imbalance zones and unfinished-auction levels end at the chart reset when chosen, otherwise only when revisited', () => {
  // Bars (CME, CDT): 0 at 13:00Z trades 100 (ask 10), 101 (ask 10), 102 (bid 1, ask 10) — stacked buy imbalance 100–102 (ratio 3,
  // minimum 2: each ask 10 against a zero bid one row below → 10 ≥ 2 × 3; at 102 against bid(101) = 0 too) and an unfinished high
  // at 102 (both sides traded there). 1 at 13:15Z trades 95; 2 at 13:30Z (RTH open) 96; 3 at 13:45Z 103 (above 102: repairs the
  // high, no overlap with 100–102); 4 at 14:00Z 101 (revisits the zone).
  const mk = (iso, trades) => { const b = new Bar(); b.start = us(iso); for (const [tick, size, side] of trades) b.add(b.start, tick, size, side); return b; };
  const bars = [mk('2026-10-07T13:00:00Z', [[100, 10, 1], [101, 10, 1], [102, 10, 1], [102, 1, -1]]), mk('2026-10-07T13:15:00Z', [[95, 1, 1]]), mk('2026-10-07T13:30:00Z', [[96, 1, 1]]), mk('2026-10-07T13:45:00Z', [[103, 1, 1]]), mk('2026-10-07T14:00:00Z', [[101, 1, 1]])];
  const rth = u => segmentStart('CME', u / 1000, 'rth'), eth = u => segmentStart('CME', u / 1000, 'eth');
  const z = o => imbalanceZones(bars, 3, 2, 3, o).map(x => [x.from, x.to, x.lo, x.hi, x.side, !!x.reset]);
  assert.deepEqual(z({}), [[0, 4, 100, 102, 1, false]]);                 // revisited by bar 4
  assert.deepEqual(z({ segmentOf: eth }), [[0, 4, 100, 102, 1, false]]); // one ETH session: unchanged
  assert.deepEqual(z({ segmentOf: rth }), [[0, 2, 100, 102, 1, true]]);  // the RTH segment begins at bar 2
  const u = s => unfinishedLevels(bars, s).map(x => [x.from, x.to, x.tick, x.side, !!x.reset]);
  assert.deepEqual(u(), [[0, 3, 102, 1, false]]);
  assert.deepEqual(u(rth), [[0, 2, 102, 1, true]]);
  // Custom window 08:45–09:00 CDT (13:45Z–14:00Z): bar 3 starts a new segment → both end there (the level would have been repaired
  // by bar 3 anyway: the reset is checked first and marks it).
  const cw = v => resetSegmentStart('CME', v / 1000, 'custom', { from: '08:45', to: '09:00' });
  assert.deepEqual(z({ segmentOf: cw }), [[0, 3, 100, 102, 1, true]]);
  // Same-price comparison through the tracker: 102 has ask 10 vs bid 1 at the same price → 10 ≥ 3; 100, 101 vs bid 0 → 10 ≥ 6: still 100–102.
  assert.deepEqual(z({ compare: 'horizontal' }), [[0, 4, 100, 102, 1, false]]);
});

/** A footprint chart on the minimal DOM: the given tape (CME ESZ6, tick 0.25), settings and stats rows. */
async function fpChart(tape, footprint, extra = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], autoScale: false, scaleView: { top: 112, tickPx: 14 }, style: 'footprint', studies: [],
    footprint: { ...defaultChartConfig().footprint, rowTicks: 1, ...footprint }, ...extra }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: us('2026-10-06T22:00:00Z'), tape, ready: true, version: 1 });
  // Drawing calls: every fillText with its position and colour (the minimal DOM's canvas draws nothing).
  c.texts = []; const base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (t, x, y) => c.texts.push([String(t), x, y, o.fillStyle]) : k === 'measureText' ? () => ({ width: 7 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame();
  return c;
}
/** The texts drawn inside bar i's footprint cell (the price plot, within the bar's spacing), sorted by row (top first) then left to right. */
const cellTexts = (c, i) => c.texts.filter(([, x, y]) => Math.abs(x - c.x(i)) < c.view.spacing / 2 && y < c.layout.plot.h).sort((a, b) => a[2] - b[2] || a[1] - b[1]);

test('the chart: filtered cells, imbalances and dominant side in the inspection data; hover discloses row bounds, no side and the filter', async () => {
  const T = '2026-10-07T14:00:';
  const trades = [[T + '01Z', 100, 4, 1], [T + '01Z', 101, 3, 1], [T + '02Z', 100, 8, -1], [T + '02Z', 99, 2, -1], [T + '03Z', 100, 6, 0], [T + '05Z', 101, 1, 1]];
  // Filter: orders ≥ 7 (the size-filter test's bar without its cancelled print): rows 99 [2,0,0], 100 [8,4,0], 101 [0,3,0].
  let c = await fpChart(tapeOf(trades), { minSize: 7, filterUnit: 'order', imbalanceMin: 1, imbalanceRatio: 2 });
  try {
    const d = JSON.parse(c.canvas.dataset.footprint), b0 = d.bars[0];
    assert.deepEqual([d.rowTicks, d.mode, d.display, b0.filter, b0.shown, b0.total], [1, 'bidask', 'boxes', 'applied', { volume: 17, units: 2 }, { volume: 24, units: 4 }]);
    assert.deepEqual(b0.rows, [[99, 2, 0, 0], [100, 8, 4, 0], [101, 0, 3, 0]]);
    // Diagonal, ratio 2, minimum 1: buy 101 ask 3 vs bid(100) 8 → no; buy 100 ask 4 vs bid(99) 2 → 4 ≥ 4: buy. Sell 100 bid 8 vs ask(101) 3
    // → 8 ≥ 6: sell; sell 99 bid 2 vs ask(100) 4 → no. POC: volumes 2, 12, 3 → 100.
    assert.deepEqual([b0.buy, b0.sell, b0.poc], [[100], [100], 100]);
    // Hover row 100: sides, the comparison and the filter disclosure.
    c.hover = { x: c.x(0), y: c.y(100) }; c.renderOverlay();
    assert.equal(c.tooltip.innerHTML, '<b>25.00</b><br>Bid 8 × Ask 4<br>Δ -4 · Vol 12<br>buy imbalance: ask 4 ≥ 2 × bid 2 one row below<br>sell imbalance: bid 8 ≥ 2 × ask 3 one row above<br>filter ≥ 7 orders: 17 of 24 contracts in 2 of 4 orders');
  } finally { c.dispose(); }
  // Unfiltered, row size 2, dominant side, full numbers: rows 98 (98–99) [2,0,0], 100 (100–101) [8,8,6]. The no-side 6 is in the volume.
  c = await fpChart(tapeOf(trades), { rowTicks: 2, highlight: 'dominant', numbers: 'full', mode: 'deltaVolume', display: 'histogram' });
  try {
    const d = JSON.parse(c.canvas.dataset.footprint), b0 = d.bars[0];
    assert.deepEqual([d.mode, d.display, b0.filter, b0.rows, b0.dominant, b0.buy], ['deltaVolume', 'histogram', 'off', [[98, 2, 0, 0], [100, 8, 8, 6]], [[98, -1], [100, 0]], undefined]);
    c.hover = { x: c.x(0), y: c.y(101) }; c.renderOverlay();
    assert.equal(c.tooltip.innerHTML, '<b>25.00–25.25</b> · 2 ticks<br>Bid 8 × Ask 8 · no side 6<br>Δ +0 · Vol 22');
  } finally { c.dispose(); }
});

test('the chart: statistics grid values and flags for the new rows; hover states definitions and why a value is unknown; session column at the reset', async () => {
  const T = '2026-10-07T14:00:';
  const tape = tapeOf([[T + '02Z', 100, 5, 1], [T + '05Z', 102, 3, -1], [T + '05Z', 102, 2, -1], [T + '09Z', 101, 4, 0], [T + '12Z', 102, 6, 1], [T + '20Z', 99, 1, -1], [T + '30Z', 100, 2, 1],
    ['2026-10-07T14:01:10Z', 100, 4, -1]]);
  const rows = ['unknown', 'orders', 'buySell', 'cotHighPct', 'sessionVolume', 'sessionDelta'];
  const c = await fpChart(tape, {}, { stats: { enabled: true, rows, cotFrom: 'last' }, sessionMode: 'custom', sessionWindow: { from: '09:00', to: '09:01' } });
  try {
    const s = JSON.parse(c.canvas.dataset.stats);
    // Bar 0 (the statistics test's bar): no side 4, 6 orders, buy ÷ sell 13/6, COT % high from the last print at 102 = 700/9.
    // Bar 1 (14:01:10, one sell 4): no side 0, 1 order, buy ÷ sell 0/4 = 0, COT % high −4/4 = −100.
    assert.deepEqual([s.values.unknown, s.values.orders], [[4, 0], [6, 1]]);
    assert.ok(close(s.values.buySell[0], 13 / 6) && s.values.buySell[1] === 0);
    assert.ok(close(s.values.cotHighPct[0], 700 / 9) && s.values.cotHighPct[1] === -100);
    // Custom window 09:00–09:01 CDT = 14:00Z–14:01Z: bar 0 is the window segment (volume 23, delta 7); bar 1 (14:01) starts the
    // after-window segment (4, −4). The data starts at 14:00Z = the window open → not partial; the after segment starts later → not partial.
    assert.deepEqual([s.values.sessionVolume, s.values.sessionDelta, s.flags.sessionVolume], [[23, 4], [7, -4], ['', '']]);
    // Hover: definition and anchor wording; an unknown value says why.
    const L = c.layout, yOf = j => L.stats.y + 1 + j * 15 + 5;
    c.hover = { x: c.x(0), y: yOf(3) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /^<b>Close of trade from high %<\/b>: 77\.78 %<br>COT high ÷ the volume of the same prints × 100<br>anchor: the last print at the bar's high$/);
    c.hover = { x: c.x(0), y: yOf(4) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<br>reset: the chart's custom window 09:00–09:01 exchange time/);
  } finally { c.dispose(); }
  // The session column at an RTH reset is the newest RTH segment's profile: trades at 14:00–14:01Z are after the 13:30Z RTH open:
  // all 27 contracts; 100 has 5 + 2 + 4 = 11 and 102 has 3 + 2 + 6 = 11 → POC the lower, 100. At ETH it is the market's running
  // session profile (unchanged path).
  const c2 = await fpChart(tape, {}, { sessionMode: 'rth' });
  try { const p = c2.resetProfile(); assert.deepEqual([p.total, p.poc], [27, 100]); } finally { c2.dispose(); }
});

test('no later data: each bar\'s filtered cells and statistics equal those computed when the tape ends at its own last print (every bar type)', () => {
  // 400 seeded prints over 20 minutes (several sharing a timestamp and side, some without a side, some cancelled). For every bar
  // of every type, the cells under both filters and the statistics from the whole tape must equal those from the tape cut at the
  // bar's last print — so nothing after a bar (a later bar's prints) can enter it.
  let seed = 11; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const rows = []; let t = us('2026-10-07T14:00:00Z'), tick = 100;
  for (let k = 0; k < 400; k++) { if (rnd(3)) t += rnd(6) * 1e6; tick += rnd(3) - 1; rows.push([t, tick, 1 + rnd(9), [1, -1, 0][rnd(3)], rnd(25) ? 0 : FLAG.CANCELLED]); }
  const full = new Tape(4); for (const r of rows) full.push(...r);
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'tick', count: 13 }, { kind: 'volume', size: 40 }, { kind: 'range', ticks: 3 }, { kind: 'renko', ticks: 2 }, { kind: 'delta', size: 15 }]) {
    const bars = barsOf(spec, full);
    bars.forEach((bar, i) => {
      if (bar.first < 0 || i === bars.length - 1) return; // empty Renko bricks have no prints; the forming bar is not complete
      const cut = new Tape(4); for (let k = 0; k <= bar.last; k++) cut.push(...rows[k]);
      const again = barsOf(spec, cut).find(b => b.start === bar.start && b.first === bar.first);
      assert.ok(again, JSON.stringify(spec) + ' bar ' + i);
      for (const o of [{ minSize: 4, unit: 'print' }, { minSize: 9, unit: 'order' }]) {
        const a = footprintCells(bar, 2, { ...o, tape: full }), b = footprintCells(again, 2, { ...o, tape: cut });
        assert.deepEqual([sorted(a.rows), a.shown, a.total], [sorted(b.rows), b.shown, b.total], JSON.stringify(spec) + ' bar ' + i + ' ' + o.unit);
      }
      for (const cotFrom of ['first', 'last']) assert.deepEqual(barStats(bar, full, { cotFrom }), barStats(again, cut, { cotFrom }), JSON.stringify(spec) + ' bar ' + i);
    });
  }
});

test('the chart drawing calls: numbers per mode (bid × ask, delta + volume, the two profiles), zero display, and text colour independent of the background', async () => {
  const { theme } = await import('../src/desk/theme.ts');
  const T = '2026-10-07T14:00:';
  // 100 buy 4, 100 sell 8, 101 buy 3, 99 sell 2, 100 no side 6 → rows 101 [0, 3, 0], 100 [8, 4, 6], 99 [2, 0, 0] (top to bottom).
  const trades = [[T + '01Z', 100, 4, 1], [T + '02Z', 100, 8, -1], [T + '03Z', 101, 3, 1], [T + '04Z', 99, 2, -1], [T + '05Z', 100, 6, 0]];
  const run = async fp => { const c = await fpChart(tapeOf(trades), fp); try { return cellTexts(c, 0).map(([t, , , color]) => [t, color]); } finally { c.dispose(); } };
  const th = theme();
  // Bid × Ask, zeros shown: per row sell then buy — 0 3 · 8 4 · 2 0; no imbalance at ratio 3 / minimum 5 → plain text.
  assert.deepEqual((await run({})).map(x => x[0]), ['0', '3', '8', '4', '2', '0']);
  // Zero display "–" and "blank" (a blank zero draws an empty string).
  assert.deepEqual((await run({ zeros: 'dash' })).map(x => x[0]), ['–', '3', '8', '4', '2', '–']);
  assert.deepEqual((await run({ zeros: 'blank' })).map(x => x[0]), ['', '3', '8', '4', '2', '']);
  // Text by side, background unchanged: sell numbers in the sell colour, buy numbers in the buy colour.
  const side = await run({ textBy: 'side' });
  assert.deepEqual(side.map(x => x[1]), [th.imbalanceBid, th.imbalanceAsk, th.imbalanceBid, th.imbalanceAsk, th.imbalanceBid, th.imbalanceAsk]);
  // Delta + volume: "volume · ±delta" with no side in the volume: 101 3 · +3; 100 18 · −4; 99 2 · −2. Plain text by default.
  const dv = await run({ mode: 'deltaVolume' });
  assert.deepEqual(dv.map(x => x[0]), ['3 · +3', '18 · -4', '2 · -2']);
  assert.ok(dv.every(x => x[1] === th.text));
  // Histogram presentation keeps the numbers on top.
  assert.deepEqual((await run({ mode: 'deltaVolume', display: 'histogram' })).map(x => x[0]), ['3 · +3', '18 · -4', '2 · -2']);
  // The per-bar profiles keep each row's volume number (every side): 3, 18, 2.
  assert.deepEqual((await run({ mode: 'volume' })).map(x => x[0]), ['3', '18', '2']);
  assert.deepEqual((await run({ mode: 'profile' })).map(x => x[0]), ['3', '18', '2']);
  // Delta: +3, −4, −2 in the sign colour (default), plain with "plain".
  const d = await run({ mode: 'delta' });
  assert.deepEqual(d, [['+3', th.imbalanceAsk], ['-4', th.imbalanceBid], ['-2', th.imbalanceBid]]);
  assert.ok((await run({ mode: 'delta', textBy: 'plain' })).every(x => x[1] === th.text));
});

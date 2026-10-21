// PROJECT ordered-plan step 4, part 1 — bars, series, markers and navigation (F06.01–F06.07). Rules: docs/CHART.md#bars,
// #series, #markers, #navigation. Every expected value is worked by hand in the comments from the raw trades (dates and
// zone offsets were checked independently with Python's zoneinfo), never taken from the functions under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';

const { Bar, BarBuilder, periodOf, readSpec, parseSpec, specLabel, periodHistoryBars, joinPeriodBars, overshoot, isIntraday } = await import('../src/desk/bars.ts');
const { barState, progressText, prevSessionClose, candleTone, volumeWidths, periodEnd, clockText } = await import('../src/desk/chart/series.ts');

const us = iso => Date.parse(iso) * 1000;
/** trades: [iso or µs, tick, size, side, flags?] */
const tapeOf = trades => { const t = new Tape(4); for (const [w, tick, size, side, flags] of trades) t.push(typeof w === 'number' ? w : us(w), tick, size, side, flags ?? 0); return t; };
const build = (spec, tape, exchange = 'CME', s0 = 0) => { const b = new BarBuilder(spec, s0, exchange); b.update(tape); return b; };
const ohlcv = b => [b.open, b.high, b.low, b.close, b.volume];
const iso = u => new Date(u / 1000).toISOString();

// CME, autumn 2026 (DST ends Sunday 2026-11-01 02:00): A Thu 10-29 17:30 CDT (evening session → trading date Fri 10-30),
// B Fri 10-30 14:00 CDT (10-30), C Sun 11-01 17:30 CST (Sunday evening → Mon 11-02), D Mon 11-02 09:00 CST (11-02).
const WEEKEND = [['2026-10-29T22:30:00Z', 100, 5, 1], ['2026-10-30T19:00:00Z', 104, 3, -1], ['2026-11-01T23:30:00Z', 102, 2, 1], ['2026-11-02T15:00:00Z', 98, 4, -1]];

test('day / week / month bars by trading date across a weekend, a month end and the DST change', () => {
  const tape = tapeOf(WEEKEND);
  // Day: 10-30 (A, B) starts 10-30 00:00 CDT = 05:00Z; 11-02 (C, D) starts 11-02 00:00 CST = 06:00Z.
  let bars = build({ kind: 'period', unit: 'day', count: 1 }, tape).bars;
  assert.deepEqual(bars.map(b => [iso(b.start), ...ohlcv(b), b.lastDate]), [['2026-10-30T05:00:00.000Z', 100, 104, 100, 104, 8, '2026-10-30'], ['2026-11-02T06:00:00.000Z', 102, 102, 98, 98, 6, '2026-11-02']]);
  // Week: Monday 10-26 (00:00 CDT = 05:00Z) and Monday 11-02 (06:00Z).
  bars = build({ kind: 'period', unit: 'week', count: 1 }, tape).bars;
  assert.deepEqual(bars.map(b => [iso(b.start), b.volume]), [['2026-10-26T05:00:00.000Z', 8], ['2026-11-02T06:00:00.000Z', 6]]);
  // Two weeks: weeks 2964 and 2965 since 1970-01-05 are group 1482 → one bar from 10-26.
  bars = build({ kind: 'period', unit: 'week', count: 2 }, tape).bars;
  assert.deepEqual(bars.map(b => [iso(b.start), ...ohlcv(b)]), [['2026-10-26T05:00:00.000Z', 100, 104, 98, 98, 14]]);
  // Month: A and B are October (trading date 10-30), C and D November: 10-01 05:00Z and 11-01 00:00 CDT = 05:00Z.
  bars = build({ kind: 'period', unit: 'month', count: 1 }, tape).bars;
  assert.deepEqual(bars.map(b => [iso(b.start), b.volume]), [['2026-10-01T05:00:00.000Z', 8], ['2026-11-01T05:00:00.000Z', 6]]);
  // Two months: October is month 681 since January 1970 → group 340 (September–October); November 682 → 341 (November–December).
  bars = build({ kind: 'period', unit: 'month', count: 2 }, tape).bars;
  assert.deepEqual(bars.map(b => iso(b.start)), ['2026-09-01T05:00:00.000Z', '2026-11-01T05:00:00.000Z']);
  assert.deepEqual(periodOf('2026-10-30', 'week', 2), { index: 1482, first: '2026-10-26' });
  // A cancelled trade counts for nothing but is noted on its period's bar.
  bars = build({ kind: 'period', unit: 'day', count: 1 }, tapeOf([...WEEKEND.slice(0, 2), ['2026-10-30T19:30:00Z', 110, 9, 1, FLAG.CANCELLED]])).bars;
  assert.deepEqual([bars.length, bars[0].high, bars[0].volume, bars[0].corrected], [1, 104, 8, 1]);
});

test('saved and typed specs: whole-day time specs become day bars; labels round-trip; malformed is refused', () => {
  assert.deepEqual(readSpec({ kind: 'time', seconds: 86400 }), { kind: 'period', unit: 'day', count: 1 });
  assert.deepEqual(readSpec({ kind: 'time', seconds: 172800 }), { kind: 'period', unit: 'day', count: 2 });
  assert.deepEqual(readSpec({ kind: 'time', seconds: 300 }), { kind: 'time', seconds: 300 });
  for (const bad of [null, {}, { kind: 'vol', target: 0, reversal: 2 }, { kind: 'pnf', box: 2.5, reversal: 3 }, { kind: 'period', unit: 'year', count: 1 }]) assert.equal(readSpec(bad), null);
  for (const t of ['1D', '2W', '1Mo', '10/4VB', '4x3PF', '5m', '377T']) assert.equal(specLabel(parseSpec(t)), t);
  assert.deepEqual(parseSpec('1D'), { kind: 'period', unit: 'day', count: 1 });
  assert.deepEqual([isIntraday(parseSpec('4h')), isIntraday(parseSpec('1D')), isIntraday({ kind: 'time', seconds: 86400 }), isIntraday(parseSpec('4x3PF'))], [true, false, false, true]);
});

test('daily history rows grouped by trading date; the current week joins history and tape into one mixed bar', () => {
  // Rows ['BAR', id, key, type, startUs, endUs, o, h, l, c, volume, trades, buy, sell, vwap, settle, date, profile]; prices × 4 = ticks.
  const row = (date, o, h, l, c, v, buy, sell) => ['BAR', 1, 'CME:ESZ6', 'daily', 0, 0, o / 4, h / 4, l / 4, c / 4, v, 10, buy, sell, 0, 0, date, null];
  // Monday 10-26 and Tuesday 10-27 (week of 10-26) and Friday 10-23 (week of 10-19).
  const rows = [row('20261023', 90, 95, 89, 94, 100, 60, 40), row('20261026', 94, 99, 93, 96, 50, 20, 30), row('20261027', 96, 101, 92, 100, 70, 40, 30)];
  const hist = periodHistoryBars(rows, 0.25, 'week', 1, 'CME');
  assert.deepEqual(hist.map(b => [iso(b.start), ...ohlcv(b), b.buy, b.sell, b.history, b.lastDate]), [
    ['2026-10-19T05:00:00.000Z', 90, 95, 89, 94, 100, 60, 40, true, '2026-10-23'],
    ['2026-10-26T05:00:00.000Z', 94, 101, 92, 100, 120, 60, 60, true, '2026-10-27']]);
  // Today's tape (Wed 10-28, trading date 10-28): 103 ×5 buy, 91 ×2 sell → live week bar O103 H103 L91 C91 V7.
  const live = build({ kind: 'period', unit: 'week', count: 1 }, tapeOf([['2026-10-28T14:00:00Z', 103, 5, 1], ['2026-10-28T15:00:00Z', 91, 2, -1]])).bars;
  const j = joinPeriodBars(hist[1], live[0]);
  // Joined: open from history 94, high max(101, 103) = 103, low min(92, 91) = 91, close from the tape 91, volume 127, buy 65, sell 62.
  assert.deepEqual([iso(j.start), ...ohlcv(j), j.buy, j.sell, j.mixed, j.history, j.orders], ['2026-10-26T05:00:00.000Z', 94, 103, 91, 91, 127, 65, 62, true, false, null]);
  assert.deepEqual([hist[1].volume, live[0].volume], [120, 7], 'inputs unchanged');
});

test('vol bars (target 4, reversal 2) and point and figure (box 2, reversal 3) by hand; bars hold only traded prices', () => {
  const ticks = [100, 102, 104, 103, 102, 101, 99, 98, 100, 101, 99, 104, 102];
  const tape = tapeOf(ticks.map((t, k) => [us('2026-10-07T14:00:00Z') + k * 1e6, t, 1, 1]));
  // 100 102 104 (range 4: target; newest extreme the high) 103 (> 104 − 2) | 102 (≤ 102: reversal, opens bar 2) 101 99 98
  // (range 4; newest extreme the low) | 100 (≥ 98 + 2) 101 99 (range 2 < 4: no reversal check) 104 (range 5, newest the high) | 102.
  const vb = build({ kind: 'vol', target: 4, reversal: 2 }, tape);
  assert.deepEqual(vb.bars.map(b => [...ohlcv(b), b.first, b.last]), [[100, 104, 100, 103, 4, 0, 3], [102, 102, 98, 98, 4, 4, 7], [100, 104, 99, 104, 4, 8, 11], [102, 102, 102, 102, 1, 12, 12]]);
  // Point and figure, box 2 (box k = ticks 2k..2k+1), reversal 3 boxes:
  // 100 (k50) 101 (k50) 102 (k51: X, top 51) 106 (k53) 103 (k51: 51 > 53 − 3) | 101 (k50 ≤ 50: O column, top 52, bottom 50)
  // 99 (k49) | 104 (k52 ≥ 49 + 3: X column, bottom 50, top 52) 105 (k52).
  const pf = build({ kind: 'pnf', box: 2, reversal: 3 }, tapeOf([100, 101, 102, 106, 103, 101, 99, 104, 105].map((t, k) => [us('2026-10-07T14:00:00Z') + k * 1e6, t, 1, 1])));
  // X 50–53: low 100, high 107, open 100, close 107; O 49–52: high 105, low 98, open 105, close 98; X 50–52: 100–105.
  assert.deepEqual(pf.bars.map(b => [...ohlcv(b), [...b.fp.keys()].sort((a, c) => a - c)]), [[100, 107, 100, 107, 5, [100, 101, 102, 103, 106]], [105, 105, 98, 98, 2, [99, 101]], [100, 105, 100, 105, 2, [104, 105]]]);
  assert.deepEqual(pf.state().pnf, { dir: 1, top: 52, bottom: 50 });
  // Progress of the forming X column: next box up k53 = tick 106; an O needs k ≤ 52 − 3 = 49 → tick ≤ 99.
  assert.equal(progressText({ kind: 'pnf', box: 2, reversal: 3 }, pf.bars[2], 0, 'CME', String, pf.state()), 'X ↑ 106 · O ≤ 99');
});

test('volume and delta bars: a trade is never split (overshoot), the total is preserved; delta bars count sided volume only', () => {
  // Size 10: 4 + 4 + 4 = 12 (closes, overshoot 2); 25 alone (the bar before is full; overshoot 15); 3 (forming).
  const t0 = us('2026-10-07T14:00:00Z'), v = build({ kind: 'volume', size: 10 }, tapeOf([4, 4, 4, 25, 3].map((s, k) => [t0 + k * 1e6, 100, s, 1]))).bars;
  assert.deepEqual(v.map(b => b.volume), [12, 25, 3]);
  assert.deepEqual(v.map(b => overshoot({ kind: 'volume', size: 10 }, b)), [2, 15, 0]);
  assert.equal(v.reduce((a, b) => a + b.volume, 0), 40); // 4 + 4 + 4 + 25 + 3
  // Delta size 5: buy 3, no side 4, buy 2 (|Δ| = 5: closes) | sell 1. The no-side 4 is in the volume, not in delta.
  const d = build({ kind: 'delta', size: 5 }, tapeOf([[t0, 100, 3, 1], [t0 + 1e6, 100, 4, 0], [t0 + 2e6, 101, 2, 1], [t0 + 3e6, 100, 1, -1]])).bars;
  assert.deepEqual(d.map(b => [b.volume, b.delta, b.volume - b.buy - b.sell]), [[9, 5, 4], [1, -1, 0]]);
  // Renko 2 ticks: 100 then 107 — the first brick holds both trades (wick to 107); bricks 102–104 and 104–106 hold no trades.
  const r = build({ kind: 'renko', ticks: 2 }, tapeOf([[t0, 100, 1, 1], [t0 + 1e6, 107, 1, 1]])).bars;
  assert.deepEqual(r.map(b => [b.open, b.close, b.volume, b.first]), [[100, 102, 2, 0], [102, 104, 0, -1], [104, 106, 0, -1], [106, 106, 0, -1]]);
  assert.equal(r[0].high, 107);
});

test('no later data: vol, point-and-figure and day bars equal those built from the tape cut at each bar\'s last trade', () => {
  let seed = 7; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const rows = []; let t = us('2026-10-29T20:00:00Z'), tick = 100;
  for (let k = 0; k < 500; k++) { t += rnd(2400) * 1e6; tick += rnd(5) - 2; rows.push([t, tick, 1 + rnd(5), [1, -1, 0][rnd(3)], rnd(30) ? 0 : FLAG.CANCELLED]); }
  const full = new Tape(4); for (const r of rows) full.push(...r);
  for (const spec of [{ kind: 'vol', target: 6, reversal: 3 }, { kind: 'pnf', box: 2, reversal: 3 }, { kind: 'period', unit: 'day', count: 1 }]) {
    const bars = build(spec, full).bars; assert.ok(bars.length > 3, JSON.stringify(spec));
    bars.forEach((bar, i) => {
      if (i === bars.length - 1) return;
      const cut = new Tape(4); for (let k = 0; k <= bar.last; k++) cut.push(...rows[k]);
      const again = build(spec, cut).bars.find(b => b.first === bar.first);
      assert.ok(again, JSON.stringify(spec) + ' ' + i);
      // A closed bar's contents never depend on later trades (point and figure: a column's shape is final once the next starts).
      assert.deepEqual([again.volume, again.buy, again.sell, again.trades, [...again.fp]], [bar.volume, bar.buy, bar.sell, bar.trades, [...bar.fp]], JSON.stringify(spec) + ' bar ' + i);
    });
  }
});

test('bar state, countdown / progress, previous-session close, candle tone and volume width by hand', () => {
  const t0 = us('2026-10-07T14:00:00Z'), spec = { kind: 'time', seconds: 60 };
  const bars = build(spec, tapeOf([[t0 + 1e6, 100, 1, 1], [t0 + 61e6, 101, 1, 1]])).bars; // two one-minute bars 14:00, 14:01
  assert.equal(barState(spec, bars, 0, t0 + 70e6, 'CME'), 'complete');
  assert.equal(barState(spec, bars, 1, t0 + 90.5e6, 'CME'), 'forming');
  assert.equal(barState(spec, bars, 1, t0 + 120e6, 'CME'), 'complete');
  // 14:01:30.5 → 29.5 s left → "0:29"; at 14:02:00 → "ended".
  assert.equal(progressText(spec, bars[1], t0 + 90.5e6, 'CME', String), '0:29');
  assert.equal(progressText(spec, bars[1], t0 + 120e6, 'CME', String), 'ended');
  assert.equal(clockText(3723e6), '1:02:03');
  // Day bar end: 10-30 (CDT) ends at 10-31 00:00 CDT = 05:00Z; the week of 10-26 at 11-02 00:00 CST = 06:00Z; October at 11-01 05:00Z.
  const day = build({ kind: 'period', unit: 'day', count: 1 }, tapeOf(WEEKEND)).bars[0];
  assert.equal(iso(periodEnd({ kind: 'period', unit: 'day', count: 1 }, day, 'CME')), '2026-10-31T05:00:00.000Z');
  assert.equal(iso(periodEnd({ kind: 'period', unit: 'week', count: 1 }, build({ kind: 'period', unit: 'week', count: 1 }, tapeOf(WEEKEND)).bars[0], 'CME')), '2026-11-02T06:00:00.000Z');
  assert.equal(iso(periodEnd({ kind: 'period', unit: 'month', count: 1 }, build({ kind: 'period', unit: 'month', count: 1 }, tapeOf(WEEKEND)).bars[0], 'CME')), '2026-11-01T05:00:00.000Z');
  // Progress of other types.
  const vb = new Bar(); vb.add(t0, 100, 7, 1); vb.add(t0, 103, 5, -1);
  assert.deepEqual([progressText({ kind: 'volume', size: 20 }, vb, 0, 'CME', String), progressText({ kind: 'tick', count: 50 }, vb, 0, 'CME', String), progressText({ kind: 'delta', size: 10 }, vb, 0, 'CME', String), progressText({ kind: 'range', ticks: 8 }, vb, 0, 'CME', String)],
    ['12/20 V', '2/50 T', '2/10 Δ', '3/8 ticks']);
  // Previous session's last trade: one-minute bars of the 10-29 session (close 104 at 15:59 CDT) and the 10-30 session (opens 17:00 CDT).
  const sb = build(spec, tapeOf([['2026-10-29T20:59:00Z', 104, 1, 1], ['2026-10-29T22:01:00Z', 106, 1, 1], ['2026-10-29T22:02:00Z', 105, 1, 1]])).bars;
  const sessionOf = u => segmentStart('CME', u / 1000);
  assert.deepEqual([prevSessionClose(sb, 2, sessionOf).tick, prevSessionClose(sb, 1, sessionOf).tick, prevSessionClose(sb, 0, sessionOf)], [104, 104, null]);
  // Tone by delta: buy 7 sell 5 → up although close (103) is above open... and by direction; no sides → neutral.
  const down = new Bar(); down.add(t0, 105, 7, 1); down.add(t0, 100, 5, -1); // close < open, delta +2
  assert.deepEqual([candleTone(down, 'direction'), candleTone(down, 'delta')], ['down', 'up']);
  const none = new Bar(); none.add(t0, 100, 3, 0); assert.equal(candleTone(none, 'delta'), 'neutral');
  // A history bar whose source gave no aggressor for part of it: its delta is unknown → neutral, even with some buy volume counted.
  const partial = new Bar(); partial.history = true; partial.noAggressor = true; partial.buy = 5; partial.volume = 9; assert.equal(candleTone(partial, 'delta'), 'neutral');
  // Widths: volumes 10, 40, 0 → 10/40 = 0.25, 1, minimum 0.2.
  const w = [10, 40, 0].map(v => { const b = new Bar(); b.volume = v; return b; });
  assert.deepEqual(volumeWidths(w, 0, 2), [0.25, 1, 0.2]);
});

/** A chart on the minimal DOM with the given tape and config; history rows from `history` (recorded calls). */
async function chartOf(tape, extra = {}, history = null) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const calls = [];
  const c = new Chart(root, { ...defaultChartConfig(), panes: [], profiles: [], studies: [], ...extra }, { requestHistory: async (s, days, seconds, end) => { calls.push([days, seconds, end]); return history ?? []; }, onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' }, sessionStart: tape.length ? tape.time[0] : 0, tape, ready: true, version: 1 });
  c.setStore(store); c.frame();
  return { c, calls, store };
}
const settle = () => new Promise(r => setTimeout(r, 0));

test('the chart: day bars join history and tape (mixed), the readout states it; tick precision requests no history; history band', async () => {
  const row = (date, o, h, l, c, v) => ['BAR', 1, 'CME:ESZ6', 'daily', 0, 0, o / 4, h / 4, l / 4, c / 4, v, 10, -1, -1, 0, 0, date, null];
  const tape = tapeOf([['2026-10-28T14:00:00Z', 103, 5, 1], ['2026-10-28T15:00:00Z', 91, 2, -1]]);
  let { c, calls } = await chartOf(tape, { spec: { kind: 'period', unit: 'week', count: 1 }, periodDays: 90 }, [row('20261023', 90, 95, 89, 94, 100), row('20261026', 94, 99, 93, 96, 50)]);
  try {
    await settle(); c.frame();
    assert.deepEqual(calls.map(x => [x[0], x[1]]), [[90, 86400]]); // daily rows over the period window
    // Week of 10-19 (history), week of 10-26 = Monday history + Wednesday tape, joined.
    assert.deepEqual(c.bars.map(b => [iso(b.start), b.volume, b.mixed, b.history]), [['2026-10-19T05:00:00.000Z', 100, false, true], ['2026-10-26T05:00:00.000Z', 57, true, false]]);
    c.clock = () => us('2026-10-28T16:00:00Z');
    const spans = c.markerSpans(1).map(x => x[1]);
    assert.equal(spans[0], 'forming · history + tape');
    assert.equal(spans[1], 'to 10-28');
    // The previous session's last trade is the 10-26 history... in the same bar's session? No: prev session close of bar 1 is
    // the newest earlier-session bar, the week of 10-19 (close 94 → 23.50); 91 − 94 = −3 ticks = −0.75, −3/94 = −3.19 %.
    assert.equal(spans[2], 'vs prev close 23.50 (10-19): −0.75 (−3.19%)');
    assert.equal(c.canvas.dataset.historyBand, '[0,0]');
  } finally { c.dispose(); }
  ({ c, calls } = await chartOf(tape, { spec: { kind: 'time', seconds: 60 }, historyPrecision: 'tick' }, [row('20261023', 90, 95, 89, 94, 100)]));
  try { await settle(); c.frame(); assert.deepEqual(calls, []); assert.equal(c.bars.every(b => !b.history), true); assert.equal(c.canvas.dataset.historyBand, ''); } finally { c.dispose(); }
  ({ c, calls } = await chartOf(tape, { spec: { kind: 'time', seconds: 60 }, historyDays: 3 }));
  try { await settle(); assert.deepEqual(calls.map(x => [x[0], x[1]]), [[3, 60]]); c.setConfig({ historyPrecision: 'tick' }); c.setConfig({ historyPrecision: 'minute', historyDays: 5 }); await settle(); assert.deepEqual(calls.map(x => x[0]), [3, 5]); } finally { c.dispose(); }
});

test('the chart: series modes and colour / width are presentation only — study values are identical; body and hidden draw no wicks / no series', async () => {
  let seed = 3; const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const t0 = us('2026-10-07T14:00:00Z'), tape = tapeOf(Array.from({ length: 300 }, (_, k) => [t0 + k * 7e6, 100 + rnd(9), 1 + rnd(4), [1, -1, 0][rnd(3)]]));
  const studies = [{ id: 'e', type: 'ema', enabled: true, settings: { length: 5 } }, { id: 'v', type: 'vwap', enabled: true, settings: { bands: [1] } }];
  let ref = null;
  for (const [style, seriesColor, volumeWidth] of [['candles', 'direction', false], ['body', 'delta', true], ['hidden', 'delta', false], ['line', 'direction', true], ['bars', 'delta', true]]) {
    const { c } = await chartOf(tape, { studies, style, seriesColor, volumeWidth, historyDays: 0 });
    try {
      const v = JSON.stringify(c.studyValues());
      if (ref === null) ref = v; else assert.equal(v, ref, style);
      // Candle-coloured rectangles drawn: two per visible bar (wick + body), one in body-only mode, none when hidden (plus the axis tag).
      if (style === 'candles' || style === 'body' || style === 'hidden') {
        const { theme } = await import('../src/desk/theme.ts'), th = theme(), colors = new Set([th.candleUp, th.candleDown, th.wickUp, th.wickDown, th.unknown]);
        let n = 0; const base = c.ctx; c.ctx = new Proxy(base, { get: (o, k) => k === 'fillRect' ? () => { if (colors.has(o.fillStyle)) n++; } : o[k], set: (o, k, x) => { o[k] = x; return true; } });
        c.invalidate(); c.frame();
        const [a, b] = c.visibleRange(), shown = b - a + 1;
        assert.equal(n, (style === 'candles' ? 2 * shown : style === 'body' ? shown : 0) + 1, style); // + the last-price tag on the axis
      }
    } finally { c.dispose(); }
  }
});

test('navigation: fit all, follow, keys through the keymap; a vertical pan turns auto scale off; nothing reaches the host but the config', async () => {
  const t0 = us('2026-10-07T14:00:00Z'), { c } = await chartOf(tapeOf(Array.from({ length: 40 }, (_, k) => [t0 + k * 60e6, 100 + (k % 7), 1, 1])), { historyDays: 0 });
  try {
    const W = c.layout.plot.w;
    // Fit all: (plot width − right margin 80) / 40 bars per bar.
    c.fitAll(); assert.ok(Math.abs(c.view.spacing - (W - 80) / 40) < 1e-9); assert.equal(c.view.follow, true);
    c.runAction('follow'); assert.equal(c.view.follow, false); c.runAction('follow'); assert.equal(c.view.follow, true);
    // Keys: "f" fit all after zooming; PageUp a page left (follow off); ArrowUp pans prices and turns auto scale off.
    c.view.spacing = 30; c.key({ key: 'f' }); assert.ok(Math.abs(c.view.spacing - (W - 80) / 40) < 1e-9);
    const right = c.view.rightIndex, page = Math.floor(W / c.view.spacing); c.key({ key: 'PageUp' }); assert.equal(c.view.rightIndex, right - page); assert.equal(c.view.follow, false);
    assert.equal(c.config.autoScale, true); const top = c.view.top; c.key({ key: 'ArrowUp' });
    assert.equal(c.config.autoScale, false); assert.ok(Math.abs(c.view.top - (top + c.layout.plot.h / 10 / c.view.tickPx)) < 1e-9);
    c.key({ key: 'a' }); assert.equal(c.config.autoScale, true);
    // A drag that is clearly vertical (dy 60, dx 5) pans prices and turns auto scale off; a horizontal one does not.
    c.pointerDown({ offsetX: 300, offsetY: 200, pointerId: 1 }); c.pointerMove({ offsetX: 305, offsetY: 260 }); c.pointerUp({ pointerId: 1 });
    assert.equal(c.config.autoScale, false);
    c.config.autoScale = true; c.pointerDown({ offsetX: 300, offsetY: 200, pointerId: 1 }); c.pointerMove({ offsetX: 360, offsetY: 210 }); c.pointerUp({ pointerId: 1 });
    assert.equal(c.config.autoScale, true);
    // A key the keymap does not have does nothing; a panel action is passed on as an event.
    let passed = null; c.root.addEventListener('chart-action', e => { passed = e.detail; });
    c.keymap = { ...c.keymap, s: 'screenshot' }; c.key({ key: 's' }); assert.equal(passed, 'screenshot');
  } finally { c.dispose(); }
});

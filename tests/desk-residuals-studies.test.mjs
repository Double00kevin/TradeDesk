// Batch feat/residuals-platform2 — register studies whose controls remained (docs/DEFINITIONS.md#residuals-platform2):
// Important Levels, Absolute Levels, Delta % Highlight, Ratio Highlight, Bar POC, Delta Bar / CVD variants, Imbalance Tracker,
// Unfinished Auction, Market Statistics, On Candle Stats, Overlay Chart, Annotations Overlay, Text on Chart, E05 Profile
// Values, and F08.03 settings / units. Every expected value is the definition's validation example worked by hand (in the
// comments), never read back from the implementation; then no future data (every output on every prefix equals the full run),
// registration in the chart's study types, and drawing on a chart.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { computeStudy, studyDef, outputUnit, checkStudyParams, STUDYLIB } from '../src/core/studylib.mjs';
import { REGISTER_STUDIES, REGISTER_STUDIES_VERSION, profileValues, barPoc, candleStatText, parseLevelList, parseNotes } from '../src/core/registerstudies.mjs';
import { paramLabel, studyUnitsLine } from '../src/core/study-labels.mjs';

const sd = await import('../src/desk/chart/study-defs.ts');
const us = iso => Date.parse(iso) * 1000;
const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
/** A bar (prices in ticks). rows: [[tick, bid (sell), ask (buy), unknown], …]; sides from the rows unless given; sides: false → unknown. */
function bar(i, o = {}) {
  const fp = new Map((o.rows || []).map(([t, s, b, u]) => [t, [s, b, u || 0]]));
  let buy = 0, sell = 0, vol = 0; for (const r of fp.values()) { sell += r[0]; buy += r[1]; vol += r[0] + r[1] + r[2]; }
  const high = o.high ?? (fp.size ? Math.max(...fp.keys()) : 0), low = o.low ?? (fp.size ? Math.min(...fp.keys()) : 0);
  return { start: o.start ?? i * 60e6, end: o.end ?? (o.start ?? i * 60e6), open: o.open ?? low, high, low, close: o.close ?? high, volume: o.volume ?? vol, trades: o.trades ?? 1,
    buy: o.buy ?? buy, sell: o.sell ?? sell, noAggressor: o.sides === false, fp, fpMissing: !fp.size, deltaMax: o.deltaMax ?? -Infinity, deltaMin: o.deltaMin ?? Infinity };
}
/** A plain OHLC bar without price rows. */
const ohlc = (i, o, h, l, c, extra = {}) => bar(i, { open: o, high: h, low: l, close: c, volume: 100, buy: 50, sell: 50, ...extra });
const lib = (id, bars, p = {}, extra = {}) => computeStudy(id, bars, { p, ...extra });

test('register studies: one registry, resolved by studyDef / computeStudy, every output declares its unit, version 1', () => {
  assert.equal(REGISTER_STUDIES_VERSION, 1);
  for (const [id, d] of Object.entries(REGISTER_STUDIES)) {
    assert.equal(studyDef(id), d, id);
    assert.ok(!STUDYLIB[id], id + ' is not a conventional study');
    for (const [k] of d.outputs) assert.ok(['level', 'distance', 'volume', 'count', 'none'].includes(d.units[k]), id + '.' + k + ' unit');
    for (const [k] of d.outputs) assert.equal(outputUnit(id, k), d.units[k]);
  }
  // Typed lists are validated (an unreadable list is an error, never guessed).
  assert.deepEqual(checkStudyParams('tdimportant', { custom: '5012.25 Big; 5000' }), []);
  assert.equal(checkStudyParams('tdimportant', { custom: 'five thousand' }).length, 1);
  assert.equal(checkStudyParams('tdnotes', { notes: '2026-10-12 08:30 | 5012.25' }).length, 1);
  assert.deepEqual(parseLevelList('5012.25 Big figure; 5000').levels, [{ price: 5012.25, label: 'Big figure' }, { price: 5000, label: '' }]);
});

// ---- shared profile rules R1–R4 (E05) -----------------------------------------------------------------------------------

test('E05 Profile Values: POC, value area by pairs, HVN / LVN, high / low / mid — the DEFINITIONS example', () => {
  // Rows 100:10 101:30 102:50 103:20 104:40 105:5 (155). POC 102 (50). VA 70 % = 108.5: above 103+104 = 60 > below 101+100 = 40
  // → 102–104 holds 50 + 60 = 110 ≥ 108.5 → VAH 104, VAL 102. Peaks: 102 (POC), 104 (40 > 20, > 5) → HVN 104 (40 ≥ 5); LVN: smallest
  // strictly between 102 and 104 → 103. High 105, low 100, mid 102.5.
  const prof = new Map([[100, 10], [101, 30], [102, 50], [103, 20], [104, 40], [105, 5]]);
  assert.deepEqual(profileValues(prof), { poc: 102, vah: 104, val: 102, inside: 110, total: 155, hvn: 104, lvn: 103, high: 105, low: 100, mid: 102.5 });
  // Tie rule R3: rows 100:30 101:10 102:30 (mid 101) → low 100, high 102, center: both 1 tick from 101 → the lower, 100.
  const tie = new Map([[100, 30], [101, 10], [102, 30]]);
  assert.equal(profileValues(tie, { tie: 'low' }).poc, 100); assert.equal(profileValues(tie, { tie: 'high' }).poc, 102); assert.equal(profileValues(tie, { tie: 'center' }).poc, 100);
  // R2 tie: 99:20 100:20 101:50 102:20 103:20 at VA 60 % (78): above 40 = below 40 → the upper pair → VAH 103, VAL 101 (90).
  const even = profileValues(new Map([[99, 20], [100, 20], [101, 50], [102, 20], [103, 20]]), { va: 60 });
  assert.deepEqual([even.vah, even.val, even.inside], [103, 101, 90]);
  // minPct 90: the 40 peak is under 90 % of 50 → no HVN, no LVN.
  assert.equal(profileValues(prof, { minPct: 90 }).hvn, null); assert.equal(profileValues(prof, { minPct: 90 }).lvn, null);
  assert.equal(profileValues(new Map()), null);
});

test('E05 Profile Values study: developing per bar, prior session constant, each value on/off', () => {
  // Session 0: bar 0 rows 100:10, 101:30, 102:50 → POC 102; bar 1 adds 103:20, 104:40, 105:5 → the example (POC 102, VAH 104, VAL 102).
  // Session 1: bar 2 rows 200:5 → its own POC 200; prior basis shows session 0's final values on bar 2.
  const rows = (...xs) => xs.map(([t, v]) => [t, v, 0]);
  const bars = [bar(0, { rows: rows([100, 10], [101, 30], [102, 50]) }), bar(1, { rows: rows([103, 20], [104, 40], [105, 5]) }), bar(2, { rows: rows([200, 5]) })];
  const segmentOf = s => s < 120e6 ? 0 : 1;
  const cur = lib('tdprofvals', bars, { hvn: 1, lvn: 1, mid: 1 }, { segmentOf, sessionOf: segmentOf });
  // Bar 0 alone: total 90, target 63; from POC 102 (50) nothing above, the pair below 101 + 100 = 40 → 90 → VAH 102, VAL 100.
  assert.deepEqual(cur.poc, [102, 102, 200]); assert.deepEqual(cur.vah, [102, 104, 200]); assert.deepEqual(cur.val, [100, 102, 200]);
  assert.deepEqual(cur.hvn, [null, 104, null]); assert.deepEqual(cur.lvn, [null, 103, null]); assert.deepEqual(cur.mid, [101, 102.5, 200]);
  assert.deepEqual(cur.high, [null, null, null], 'profile high off by default');
  const prior = lib('tdprofvals', bars, { basis: 'prior' }, { segmentOf, sessionOf: segmentOf });
  assert.deepEqual(prior.poc, [null, null, 102]); assert.deepEqual(prior.vah, [null, null, 104]); assert.deepEqual(prior.val, [null, null, 102]);
});

// ---- Important Levels ---------------------------------------------------------------------------------------------------

test('Important Levels: prior high / low / close, open, current, until touched — the DEFINITIONS example', () => {
  // S1 (o12 h20 l10 c15), (o15 h25 l14 c22); S2 (o21 h24 l18 c22), (o23 h30 l23 c29), (o28 h28 l26 c27).
  const bars = [ohlc(0, 12, 20, 10, 15), ohlc(1, 15, 25, 14, 22), ohlc(2, 21, 24, 18, 22), ohlc(3, 23, 30, 23, 29), ohlc(4, 28, 28, 26, 27)];
  const sessionOf = s => s < 120e6 ? 0 : 1;
  const r = lib('tdimportant', bars, { current: 1 }, { sessionOf });
  assert.deepEqual(r.pdh, [null, null, 25, 25, 25]); assert.deepEqual(r.pdl, [null, null, 10, 10, 10]); assert.deepEqual(r.pdc, [null, null, 22, 22, 22]);
  assert.deepEqual(r.open, [12, 12, 21, 21, 21]);
  assert.deepEqual(r.high, [20, 25, 24, 30, 30]); assert.deepEqual(r.low, [10, 10, 18, 18, 18]);
  // No price rows → no prior POC / value area (unknown, not 0).
  assert.deepEqual(r.ppoc, [null, null, null, null, null]);
  // Until touched: PDH 25 touched by bar 3 (23–30) → drawn on bars 2 and 3, null on bar 4; PDL 10 never touched.
  const t = lib('tdimportant', bars, { touched: 1 }, { sessionOf });
  assert.deepEqual(t.pdh, [null, null, 25, 25, null]); assert.deepEqual(t.pdl, [null, null, 10, 10, 10]);
  // Current high / low are off by default.
  assert.deepEqual(lib('tdimportant', bars, {}, { sessionOf }).high, [null, null, null, null, null]);
  // Typed levels: lines with price labels at tick 0.25.
  const c = lib('tdimportant', bars, { custom: '5012.25 Big' }, { sessionOf, tickSize: 0.25 });
  assert.deepEqual(c._zones.map(z => [z.top, z.label]), [[20049, 'Big 5012.25']]);
});

test('Important Levels: prior POC / VAH / VAL from price rows; overnight high / low before the CME RTH open', () => {
  const rows = (...xs) => xs.map(([t, v]) => [t, v, 0]);
  // S1 profile = the E05 example → prior POC 102, VAH 104, VAL 102 on S2.
  const bars = [bar(0, { rows: rows([100, 10], [101, 30], [102, 50]) }), bar(1, { rows: rows([103, 20], [104, 40], [105, 5]) }), bar(2, { rows: rows([110, 5]) })];
  const r = lib('tdimportant', bars, {}, { sessionOf: s => s < 120e6 ? 0 : 1 });
  assert.deepEqual([r.ppoc[2], r.pvah[2], r.pval[2]], [102, 104, 102]);
  // Overnight: 2026-10-11 17:00 CDT (22:00Z, trading date 10-12) bar h30 l20; 2026-10-12 08:30 CDT (13:30Z, RTH open) bar h35 l25.
  const on = [ohlc(0, 25, 30, 20, 28, { start: us('2026-10-11T22:00:00Z') }), ohlc(1, 28, 35, 25, 33, { start: us('2026-10-12T13:30:00Z') })];
  const o = lib('tdimportant', on, { overnight: 1 }, { sessionOf: () => 0, exchange: 'CME' });
  assert.deepEqual(o.onh, [30, 30]); assert.deepEqual(o.onl, [20, 20]);
});

// ---- Absolute Levels ----------------------------------------------------------------------------------------------------

test('Absolute Levels: grid below / above, major levels, drawn grid, typed prices — the DEFINITIONS example', () => {
  // Tick 0.25, step 25 → 100 ticks. Close 20030 → below 20000 (5000; 200 ÷ 4 → major), above 20100. N 2 → 19900, 20000, 20100, 20200.
  const bars = [ohlc(0, 20010, 20040, 20000, 20000), ohlc(1, 20000, 20040, 20000, 20030)];
  const r = lib('tdabsolute', bars, { step: 25, count: 2, custom: '5012.25' }, { tickSize: 0.25 });
  assert.deepEqual(r.below, [20000, 20000]); assert.deepEqual(r.above, [20100, 20100]); // close exactly 20000 → below 20000, above 20100
  assert.deepEqual(r._zones.slice(0, 4).map(z => z.top), [19900, 20000, 20100, 20200]);
  assert.deepEqual(r._zones.slice(0, 4).map(z => z.major), [false, true, false, false]);
  assert.equal(r._zones[1].label, '5000.00 (major)');
  assert.equal(r._zones[4].top, 20049);
  assert.deepEqual(r.loadedHigh, [20040, 20040]); assert.deepEqual(r.loadedLow, [20000, 20000]);
  // Auto step = 100 ticks.
  assert.deepEqual(lib('tdabsolute', bars, {}, { tickSize: 0.25 }).below, [20000, 20000]);
});

// ---- Delta % Highlight, Ratio Highlight -------------------------------------------------------------------------------

test('Delta % Highlight: +30 % at T 25 marked, not at T 35, V 250 or side sell; unknown sides null', () => {
  // Volume 200, buy 130, sell 70 → +60 / 200 = +30 %.
  const b = [bar(0, { open: 10, high: 12, low: 9, close: 11, volume: 200, buy: 130, sell: 70 }), bar(1, { open: 11, high: 12, low: 9, close: 10, volume: 200, buy: 130, sell: 70 })];
  const r = lib('tddeltapct', b, { threshold: 25 });
  assert.deepEqual(r.pct, [30, 30]); assert.equal(r._marks.length, 2);
  assert.deepEqual([r._marks[0].tick, r._marks[0].kind, r._marks[0].label, r._marks[0].confirmed, r._marks[1].confirmed], [9, 'low', '+30%', true, false]);
  assert.equal(lib('tddeltapct', b, { threshold: 35 })._marks.length, 0);
  assert.equal(lib('tddeltapct', b, { minVolume: 250 })._marks.length, 0);
  assert.equal(lib('tddeltapct', b, { side: 'sell' })._marks.length, 0);
  const u = lib('tddeltapct', [bar(0, { high: 2, low: 1, volume: 200, sides: false })]);
  assert.deepEqual(u.pct, [null]); assert.equal(u._marks.length, 0);
});

test('Ratio Highlight: top 8 ÷ 40 = 0.2 thin, bottom 30 ÷ 60 = 0.5; denominator under V → null', () => {
  const b = bar(0, { rows: [[100, 30, 5], [101, 60, 20], [103, 10, 40], [104, 2, 8]] });
  const r = lib('tdratio', [b, bar(1, { rows: [[100, 1, 1]] })]);
  assert.ok(near(r.top[0], 0.2)); assert.ok(near(r.bottom[0], 0.5));
  assert.deepEqual(r._marks.filter(m => m.index === 0).map(m => [m.kind, m.tick, m.label]), [['high', 104, 'thin 0.20']]);
  assert.equal(lib('tdratio', [b], { minVolume: 50 }).top[0], null);
  assert.ok(near(lib('tdratio', [b], { minVolume: 50 }).bottom[0], 0.5));
  // Heavy at ≥ 0.4 marks the bottom (0.5) as heavy too.
  assert.ok(lib('tdratio', [b], { heavy: 0.4 })._marks.some(m => m.kind === 'low' && m.label === 'heavy 0.50'));
});

// ---- Bar POC ------------------------------------------------------------------------------------------------------------

test('Bar POC: basis and tie variants, naked POCs until traded — the DEFINITIONS example', () => {
  // Rows bid/ask 100 10/20 (30), 101 25/5 (30), 102 3/4 (7), close 102.
  const b0 = bar(0, { rows: [[100, 10, 20], [101, 25, 5], [102, 3, 4]], close: 102 });
  assert.equal(barPoc(b0, 'volume', 'low'), 100); assert.equal(barPoc(b0, 'volume', 'high'), 101); assert.equal(barPoc(b0, 'volume', 'close'), 101);
  assert.equal(barPoc(b0, 'bid'), 101); assert.equal(barPoc(b0, 'ask'), 100); assert.equal(barPoc(b0, 'delta'), 101);
  // Naked (tie high): POC 101 at bar 0; bar 1 103–106 does not trade it; bar 2 (low 101) does.
  const bars = [b0, bar(1, { rows: [[103, 1, 1], [106, 1, 1]] }), bar(2, { rows: [[101, 1, 1], [104, 1, 1]] })];
  const r = lib('tdbarpoc', bars, { tie: 'high', naked: 1 });
  assert.deepEqual(r.poc, [101, 106, 104]); // bars 1 and 2: two rows of 2 each → the higher (tie high)
  const z0 = r._zones.find(z => z.from === 0); assert.deepEqual([z0.top, z0.to, z0.filled], [101, 2, true]);
});

// ---- Delta Bar / CVD ----------------------------------------------------------------------------------------------------

test('Delta Bar / CVD variants: session / none reset, delta mode, high / low band — the DEFINITIONS example', () => {
  // Deltas +50, −20, +30 (session 1), +10 (session 2); bar 0 intrabar max 60, min −5.
  const d = (i, delta, o = {}) => bar(i, { high: 10, low: 5, volume: 100, buy: 50 + delta / 2, sell: 50 - delta / 2, ...o });
  const bars = [d(0, 50, { deltaMax: 60, deltaMin: -5 }), d(1, -20), d(2, 30), d(3, 10)];
  const sessionOf = s => s < 180e6 ? 0 : 1;
  assert.deepEqual(lib('tdcvd', bars, { reset: 'session' }, { sessionOf }).hist, [50, 30, 60, 10]);
  assert.deepEqual(lib('tdcvd', bars, { reset: 'none' }, { sessionOf }).hist, [50, 30, 60, 70]);
  assert.deepEqual(lib('tdcvd', bars, { mode: 'delta' }, { sessionOf }).hist, [50, -20, 30, 10]);
  const band = lib('tdcvd', bars, { reset: 'session', style: 'band' }, { sessionOf });
  assert.deepEqual([band.line[0], band.high[0], band.low[0]], [50, 60, -5]); assert.deepEqual(band.hist, [null, null, null, null]);
  // A bar whose running delta never went below +3 (min +3) at CVD open 50: low = 50 + min(0, 3) = 50, not 53.
  const pos = lib('tdcvd', [d(0, 50), d(1, 10, { deltaMax: 12, deltaMin: 3 })], { style: 'band' }, { sessionOf });
  assert.deepEqual([pos.low[1], pos.high[1]], [50, 62]);
  // A bar without sides: unknown until the next reset (never treated as 0).
  const u = lib('tdcvd', [d(0, 50), d(1, 0, { sides: false }), d(2, 30), d(3, 10)], { reset: 'session' }, { sessionOf });
  assert.deepEqual(u.hist, [50, null, null, 10]);
});

// ---- Imbalance Tracker, Unfinished Auction ----------------------------------------------------------------------------

test('Imbalance Tracker: zone 101–103, side filter, revisit, expiry — the DEFINITIONS example', () => {
  // Rows bid/ask 100 10/0, 101 10/40, 102 10/40, 103 5/40: ask(p) 40 ≥ 3 × bid(p − 1) 10 at 101, 102, 103 → stacked buy 101–103.
  const b0 = bar(0, { rows: [[100, 10, 0], [101, 10, 40], [102, 10, 40], [103, 5, 40]] });
  const bars = [b0, bar(1, { rows: [[110, 1, 1], [115, 1, 1]] }), bar(2, { rows: [[102, 1, 1], [108, 1, 1]] })];
  const r = lib('tdimbtrack', bars);
  assert.deepEqual(r._zones.map(z => [z.bottom, z.top, z.kind, z.to, z.filled]), [[101, 103, 'bull', 2, true]]);
  assert.deepEqual(r.open, [1, 1, 0]);
  assert.equal(lib('tdimbtrack', bars, { side: 'sell' })._zones.length, 0);
  const e = lib('tdimbtrack', bars, { expire: 1 });
  assert.deepEqual([e._zones[0].to, e._zones[0].label], [1, 'buy imb 3 rows (expired)']); assert.deepEqual(e.open, [1, 0, 0]);
  assert.equal(lib('tdimbtrack', bars, { showFilled: 0 })._zones.length, 0, 'revisited zones hidden');
  // Overlap includes touching the zone's edge: a bar 95–101 (high = zone bottom 101) revisits it.
  assert.equal(lib('tdimbtrack', [b0, bar(1, { rows: [[95, 1, 1], [101, 1, 1]] })])._zones[0].to, 1);
  // End at the next session: zone ends at bar 1 when bar 1 is a new session.
  const s = lib('tdimbtrack', bars, { endAtReset: 1 }, { segmentOf: x => x < 60e6 ? 0 : 1 });
  assert.equal(s._zones[0].to, 1);
});

test('Unfinished Auction: both sides at the extreme ≥ V, repaired when traded beyond — the DEFINITIONS example', () => {
  // High 105 bid/ask 3/2 → unfinished at V 1, not at V 3; low 100 ask 0 → finished; bar 1 high 106 > 105 → repaired at bar 1.
  const b0 = bar(0, { rows: [[100, 4, 0], [102, 5, 5], [105, 3, 2]] });
  const bars = [b0, bar(1, { rows: [[103, 1, 0], [106, 1, 0]] })];
  const r = lib('tdunfinished', bars, { showFilled: 1 });
  assert.deepEqual(r._zones.map(z => [z.top, z.to, z.label]), [[105, 1, 'unfinished high (repaired)']]);
  assert.deepEqual(r.openHighs, [1, 0]); assert.deepEqual(r.openLows, [0, 0]);
  assert.equal(lib('tdunfinished', bars, { minVolume: 3, showFilled: 1 })._zones.length, 0);
  assert.equal(lib('tdunfinished', bars)._zones.length, 0, 'repaired hidden by default (open only)');
  assert.equal(lib('tdunfinished', [b0], { side: 'low' })._zones.length, 0);
});

// ---- Market Statistics, On Candle Stats -------------------------------------------------------------------------------

test('Market Statistics: cumulative rates and ratios, unknown-side share — the DEFINITIONS example', () => {
  // Bar 0: 0 → 30 s, volume 100 (60 / 30 / 10 unknown), 20 trades. Bar 1: 60 → 120 s, volume 50 (10 / 40), 10 trades.
  const bars = [bar(0, { high: 2, low: 1, start: 0, end: 30e6, volume: 100, buy: 60, sell: 30, trades: 20 }), bar(1, { high: 2, low: 1, start: 60e6, end: 120e6, volume: 50, buy: 10, sell: 40, trades: 10 })];
  const st = p => lib('tdmstats', bars, p, { sessionOf: () => 0 });
  assert.deepEqual(st({ stat: 'volRate' }).value, [200, 75]);       // 100 ÷ 0.5 min; 150 ÷ 2 min
  assert.deepEqual(st({ stat: 'delta' }).value, [30, 0]);
  assert.deepEqual(st({ stat: 'deltaPct' }).value, [30, 0]);
  assert.deepEqual(st({ stat: 'buySell' }).value, [2, 1]);
  assert.deepEqual(st({ stat: 'avgTrade' }).value, [5, 5]);
  assert.deepEqual(st({ stat: 'tradeRate' }).value, [40, 15]);
  const q = st({ quality: 1 });
  assert.equal(q.unknownPct[0], 10); assert.ok(near(q.unknownPct[1], 100 * 10 / 150)); assert.deepEqual(q.noRows, [1, 2], 'neither bar has price rows');
  assert.deepEqual(st({}).unknownPct, [null, null], 'quality outputs off by default');
  // Rolling last 1 bar: bar 1 alone → 50 ÷ 1 min (60 → 120 s).
  assert.deepEqual(st({ stat: 'volRate', reset: 'bars', bars: 1 }).value, [200, 50]);
});

test('On Candle Stats: "V 1.2k · Δ +60", Δ% +4.9, position, minimum volume, every Nth bar', () => {
  const b = bar(0, { high: 12, low: 9, volume: 1234, buy: 647, sell: 587 }); // delta +60; 60 ÷ 1234 = 4.86 % → +4.9
  assert.equal(candleStatText(b, 'deltaPct'), 'Δ% +4.9');
  const r = lib('tdcandlestats', [b, bar(1, { high: 12, low: 9, volume: 10, buy: 5, sell: 5 })]);
  assert.deepEqual(r._marks.map(m => [m.index, m.tick, m.kind, m.label]), [[0, 12, 'high', 'V 1.2k · Δ +60'], [1, 12, 'high', 'V 10 · Δ 0']]);
  assert.deepEqual(lib('tdcandlestats', [b], { position: 'below' })._marks[0].tick, 9);
  assert.equal(lib('tdcandlestats', [b, bar(1, { high: 12, low: 9, volume: 10 })], { minVolume: 100 })._marks.length, 1);
  assert.deepEqual(lib('tdcandlestats', [b, b, b], { every: 2 }).shown, [1, 0, 1]);
  assert.equal(candleStatText(bar(0, { high: 1, low: 1, volume: 10, sides: false }), 'delta'), 'Δ —');
});

// ---- Overlay Chart, Annotations, Text on Chart -----------------------------------------------------------------------

test('Overlay Chart: the 2-minute period\'s OHLC so far and the previous period\'s high / low — the DEFINITIONS example', () => {
  const bars = [ohlc(0, 10, 12, 9, 11), ohlc(1, 11, 14, 10, 13), ohlc(2, 13, 13, 8, 9), ohlc(3, 9, 15, 9, 14)];
  const r = lib('tdoverlay', bars, { minutes: 2 }, { sessionOf: () => 0 });
  assert.deepEqual(r.open, [10, 10, 13, 13]); assert.deepEqual(r.high, [12, 14, 13, 15]); assert.deepEqual(r.low, [9, 9, 8, 8]); assert.deepEqual(r.close, [11, 13, 9, 14]);
  assert.deepEqual(r.prevHigh, [null, null, 14, 14]); assert.deepEqual(r.prevLow, [null, null, 9, 9]); assert.deepEqual(r.mid, [10.5, 11.5, 10.5, 11.5]);
});

test('Annotations Overlay: placed at the bar its exchange time falls in, shown once reached; earlier notes counted', () => {
  // CME 2026-10-12 08:30 CDT = 13:30Z; 5012.25 ÷ 0.25 = 20049.
  const t0 = us('2026-10-12T13:29:00Z');
  const bars = [0, 1, 2].map(k => bar(k, { start: t0 + k * 60e6, end: t0 + k * 60e6 + 50e6, high: 20050, low: 20040 }));
  const notes = '2026-10-12 08:30 | 5012.25 | Open drive; 2026-10-01 09:00 | 5000 | Old; 2026-10-12 08:31:55 | 5020 | Gap';
  assert.equal(parseNotes(notes, 'CME').notes[0].us, us('2026-10-12T13:30:00Z'));
  const r = lib('tdnotes', bars, { notes }, { tickSize: 0.25, exchange: 'CME', sessionOf: () => 0 });
  const open = r._marks.find(m => m.label === 'Open drive'); assert.deepEqual([open.index, open.tick, open.known], [1, 20049, 1]);
  // 08:31:55 falls in the 13:31Z bar after its last print (13:31:50) → known from bar 3, beyond the data: not drawn yet.
  const gap = r._marks.find(m => m.label === 'Gap'); assert.deepEqual([gap.index, gap.known], [2, 3]);
  assert.deepEqual(r.count, [0, 1, 1]); assert.deepEqual(r.outside, [1, 1, 1]);
});

test('Text on Chart: pinned at the newest bar to a price, or to the newest close', () => {
  const bars = [0, 1, 2, 3, 4].map(k => ohlc(k, 20000, 20012, 19998, 20010));
  const r = lib('tdtext', bars, { text: 'Watch 5000', price: 5000 }, { tickSize: 0.25 });
  assert.deepEqual([r._marks[0].index, r._marks[0].tick, r._marks[0].label], [4, 20000, 'Watch 5000']);
  assert.equal(lib('tdtext', bars, { text: 'x' }, { tickSize: 0.25 })._text.tick, 20010);
  assert.deepEqual(lib('tdtext', bars, { text: 'x', line: 1 }, { tickSize: 0.25 })._zones[0].from, 4);
  assert.equal(lib('tdtext', bars, { text: 'x', at: 'session' }, { tickSize: 0.25, sessionOf: s => s < 120e6 ? 0 : 1 })._text.index, 2);
});

// ---- no future data: every output on every prefix equals the full run --------------------------------------------------

test('register studies: every output at bar k on the prefix ending at k equals the full run (no future data)', () => {
  const rows = (k) => [[100 + k, 10 + k, 40 - k], [101 + k, 10, 40], [102 + k, 10 + 2 * k, 40], [103 + k, 5, 40 + k], [104 + (k % 3), 3, 2]];
  const bars = Array.from({ length: 12 }, (_, k) => bar(k, { rows: rows(k % 5), start: us('2026-10-11T22:00:00Z') + k * 3600e6, end: us('2026-10-11T22:00:00Z') + k * 3600e6 + 1800e6, deltaMax: 20, deltaMin: -10, sides: k === 7 ? false : undefined }));
  const sessionOf = s => Math.floor((s - bars[0].start) / (5 * 3600e6)), ex = { sessionOf, segmentOf: sessionOf, tickSize: 0.25, exchange: 'CME' };
  const params = { tdimportant: { current: 1, overnight: 1, touched: 1 }, tdabsolute: { step: 1 }, tdmstats: { quality: 1 }, tdprofvals: { hvn: 1, lvn: 1, high: 1, low: 1, mid: 1 }, tdnotes: { notes: '2026-10-12 03:30 | 25 | a; 2026-10-12 05:10 | 26 | b' }, tdcvd: { style: 'band' } };
  for (const id of Object.keys(REGISTER_STUDIES)) {
    const p = params[id] || {}, outs = REGISTER_STUDIES[id].outputs.map(o => o[0]), full = computeStudy(id, bars, { p, ...ex });
    for (let k = 0; k < bars.length; k++) {
      const part = computeStudy(id, bars.slice(0, k + 1), { p, ...ex });
      for (const o of outs) assert.deepEqual(part[o][k], full[o][k], `${id}.${o} at ${k}`);
    }
  }
});

// ---- chart registration and F08.03 settings / units ------------------------------------------------------------------

test('chart study types: every register study is a lib:<id> type with its settings; conventional keys and defaults unchanged', () => {
  for (const id of Object.keys(REGISTER_STUDIES)) {
    const def = sd.STUDY_DEFS['lib:' + id]; assert.ok(def, id);
    for (const k of Object.keys(REGISTER_STUDIES[id].params)) { const f = def.fields.find(x => x.key === k); assert.ok(f, id + '.' + k); assert.notEqual(f.label, k, id + '.' + k + ' named in words'); }
  }
  assert.equal(sd.STUDY_DEFS['lib:tdimportant'].fields.find(f => f.key === 'custom').type, 'text');
  // F08.03: conventional fields keep their keys and defaults; their labels gain words and units.
  const boll = sd.STUDY_DEFS['lib:bollinger'];
  assert.deepEqual(boll.fields.filter(f => ['length', 'mult', 'maType', 'sample'].includes(f.key)).map(f => f.key), ['length', 'mult', 'maType', 'sample']);
  assert.equal(boll.defaults.length, 20); assert.equal(boll.fields.find(f => f.key === 'length').label, 'Length (bars)');
  assert.equal(sd.STUDY_DEFS['lib:pml'].fields.find(f => f.key === 'time').label, 'Base time (HH:MM exchange time)');
  for (const [id, d] of Object.entries(STUDYLIB)) {
    const def = sd.STUDY_DEFS[d.input === 'tape' ? id : 'lib:' + id]; if (!def) continue;
    for (const k of Object.keys(d.params)) assert.ok(paramLabel(id, k), 'label for ' + id + '.' + k);
    for (const k of Object.keys(d.params)) assert.notEqual(def.fields.find(f => f.key === k)?.label, k, id + '.' + k);
  }
  // Output units in words for the configured input (DEFINITIONS #study-units).
  assert.equal(studyUnitsLine('rsi'), 'RSI — unit-free'); assert.equal(studyUnitsLine('atr'), 'ATR — price difference'); assert.equal(studyUnitsLine('ma', 'volume'), 'Average — contracts');
  assert.equal(sd.studyUnitsText('lib:ma', { src: 'volume' }), 'Units: Average — contracts');
  assert.equal(sd.studyUnitsText('lib:ma', { src: 'close' }), 'Units: Average — price');
  assert.equal(sd.studyUnitsText('ema', {}), '');
});

test('chart: register studies compute and draw on a chart without error (overlay lines / zones, a pane with price marks)', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const T0 = us('2026-10-07T14:00:00Z'), tape = new Tape(4);
  [[1, 100, 1, 1], [2, 100, 3, -1], [61, 108, 2, 1], [62, 107, 4, -1], [121, 112, 3, 1], [181, 116, 4, 1], [241, 113, 5, -1]].forEach(([s, t, z, side]) => tape.push(T0 + s * 1e6, t, z, side, 0));
  const ids = Object.keys(REGISTER_STUDIES);
  const settings = { tdtext: { text: 'Watch' }, tdnotes: { notes: '2026-10-07 09:01 | 27 | note' }, tddeltapct: { threshold: 1 } };
  const studies = ids.map(id => ({ id, type: 'lib:' + id, enabled: true, settings: { ...sd.STUDY_DEFS['lib:' + id].defaults, ...(settings[id] || {}) } }));
  const panes = ids.filter(id => REGISTER_STUDIES[id].place === 'pane').map(id => ({ study: 'study:' + id, height: 0.1 }));
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 700; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes, profiles: [], studies, autoScale: false, scaleView: { top: 120, tickPx: 10 } }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' }, sessionStart: T0, tape, ready: true, version: 1 });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  const v = c.studyValues();
  for (const id of ids) assert.equal(v[id].error, undefined, id + ': ' + v[id].error);
  for (const id of ids.filter(x => REGISTER_STUDIES[x].place === 'overlay')) assert.ok(c.canvas.dataset['ovl_' + id], id + ' overlay drawn');
  for (const id of ids.filter(x => REGISTER_STUDIES[x].place === 'pane')) assert.ok(c.canvas.dataset['pane_' + id] !== undefined, id + ' pane drawn');
  assert.equal(v.tdtext.values._marks[0].label, 'Watch');
  assert.equal(v.tdbarpoc.values.poc.length, c.bars.length);
});

// TPO periods (PROJECT F09.06; src/desk/tpo.ts and the chart's TPO column): configurable period length, period
// identity kept through periods without a bar, a price counted once per period, observed (traded) prices versus the
// separately named range-filled TPO≈, bars that span two periods (split by trade time, or left out and reported),
// alphabet overflow as explicit cycles, coverage notes, letters/blocks display and saved settings.
// Expected values are worked by hand in the comments and re-derived independently from the raw trades.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { computeTpo, tpoDigest, readTpoSettings, defaultTpoSettings, tpoLetter, TPO_ALPHABET } = await import('../src/desk/tpo.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
// CME trading day 2026-10-06 opens 2026-10-05 22:00 UTC (17:00 CDT).
const S0 = us('2026-10-05T22:00:00Z');
// Trades (UTC; tick, size, side). 30-minute periods from 22:00: A 22:00, B 22:30, C 23:00, D 23:30.
//   A: 22:00:10 @100, 22:00:40 @102 (101 never trades), 22:05:10 @100 again, 22:05:20 @103
//   B: nothing
//   C: 23:01:00 @101, 23:01:30 @102
//   D: 23:35:00 @102
const TRADES = [['2026-10-05T22:00:10Z', 100], ['2026-10-05T22:00:40Z', 102], ['2026-10-05T22:05:10Z', 100], ['2026-10-05T22:05:20Z', 103],
  ['2026-10-05T23:01:00Z', 101], ['2026-10-05T23:01:30Z', 102], ['2026-10-05T23:35:00Z', 102]];
const tapeOf = (trades = TRADES) => { const t = new Tape(4); trades.forEach(([iso, tick], i) => t.push(us(iso), tick, 1 + (i % 3), i % 2 ? 1 : -1, 0)); return t; };
const barsOf = (spec, tape = tapeOf()) => { const b = new BarBuilder(spec, S0); b.update(tape); return b.bars; };
/** Independent: prices per period straight from the trade list (observed rule). */
function independent(trades, minutes) {
  const per = new Map();
  for (const [iso, tick] of trades) { const k = Math.floor((us(iso) - S0) / (minutes * MIN)); (per.get(k) || per.set(k, new Set()).get(k)).add(tick); }
  const rows = new Map(); for (const k of [...per.keys()].sort((a, b) => a - b)) for (const t of per.get(k)) (rows.get(t) || rows.set(t, []).get(t)).push(k);
  return [...rows].sort((a, b) => b[0] - a[0]).map(([t, ks]) => [t, ks.map(k => TPO_ALPHABET[k % 52]).join(''), ks.length]);
}

test('observed prices: once per period, letters keep their period identity through a period without a bar', () => {
  const r = computeTpo(barsOf({ kind: 'time', seconds: 60 }), { periodMinutes: 30, anchorUs: S0 });
  const d = tpoDigest(r);
  // 103 A · 102 A C D · 101 C (101 never traded in A: not filled) · 100 A (two A bars traded it: counted once)
  assert.deepEqual(d.rows, [[103, 'A', 1], [102, 'ACD', 3], [101, 'C', 1], [100, 'A', 1]]);
  assert.deepEqual(d.rows, independent(TRADES, 30));
  assert.deepEqual(r.rows.get(100), [0]);
  assert.equal(r.poc, 102); assert.equal(r.max, 3); assert.equal(r.high, 103); assert.equal(r.low, 100);
  // B (k 1) has no bar: C is still C, its own period (k 2), never re-lettered B.
  assert.deepEqual(d.periods, [[0, 'A', 0, S0, 3, 2], [2, 'C', 0, S0 + 60 * MIN, 2, 1], [3, 'D', 0, S0 + 90 * MIN, 1, 1]]);
  assert.deepEqual(d.skipped, [1]);
  assert.deepEqual(d.notes, ['info: 1 of 4 period(s) from the first to the last bar have no bar (no trades recorded or loaded there): their letters are skipped, not reused — B 22:30']);
});

test('range-filled TPO≈ is a separate, named rule: every price between a period\'s low and high', () => {
  const d = tpoDigest(computeTpo(barsOf({ kind: 'time', seconds: 60 }), { periodMinutes: 30, anchorUs: S0, source: 'range' }));
  // A 100–103 (101 now counted), C 101–102, D 102.
  assert.deepEqual(d.rows, [[103, 'A', 1], [102, 'ACD', 3], [101, 'AC', 2], [100, 'A', 1]]);
  assert.equal(d.poc, 102); assert.equal(d.source, 'range');
  assert.match(d.notes[0], /^info: TPO≈ range-filled approximation: every price between each period's low and high counts, traded there or not$/);
});

test('the result does not depend on the chart bar type: nested bars, and bars spanning two periods split by their trades\' own times', () => {
  const one = tpoDigest(computeTpo(barsOf({ kind: 'time', seconds: 60 }), { periodMinutes: 30, anchorUs: S0 }));
  const tape = tapeOf();
  // 5-minute bars nest in 30-minute periods.
  assert.deepEqual(tpoDigest(computeTpo(barsOf({ kind: 'time', seconds: 300 }, tape), { periodMinutes: 30, anchorUs: S0, tape, barSeconds: 300 })), one);
  // 3-trade tick bars: the second bar (22:05:20 @103, 23:01:00 @101, 23:01:30 @102) spans A and C; its trades are placed by their own times.
  const tick = barsOf({ kind: 'tick', count: 3 }, tape); assert.equal(tick.length, 3);
  assert.deepEqual(tpoDigest(computeTpo(tick, { periodMinutes: 30, anchorUs: S0, tape })), one);
  // Without the tape such a bar could not be split: it is left out and reported, never assigned to a guessed period.
  const noTape = tpoDigest(computeTpo(tick, { periodMinutes: 30, anchorUs: S0 }));
  assert.ok(noTape.notes.some(n => /1 bar\(s\) span two periods \(or the session open\) and are left out \(no trade times inside them to split by\)/.test(n)));
  // 7-minute periods with 5-minute time bars: the 22:05 bar spans 22:00–22:07 / 22:07–22:14 (its trades 22:05:10, 22:05:20 are in the first).
  const seven = tpoDigest(computeTpo(barsOf({ kind: 'time', seconds: 300 }, tape), { periodMinutes: 7, anchorUs: S0, tape, barSeconds: 300 }));
  assert.deepEqual(seven, tpoDigest(computeTpo(barsOf({ kind: 'time', seconds: 60 }, tape), { periodMinutes: 7, anchorUs: S0, tape, barSeconds: 60 })));
  assert.deepEqual(seven.rows, independent(TRADES, 7));
  // 7-minute letters: 22:00 A (k0), 23:01 → k 8 'I', 23:35 → k 13 'N'.
  assert.deepEqual(seven.rows, [[103, 'A', 1], [102, 'AIN', 3], [101, 'I', 1], [100, 'A', 1]]);
});

test('history bars: a bar spanning two periods is left out and reported; volume without price detail adds no price (observed)', () => {
  // 20-minute history bars from minute rows (price 25.00 = tick 100 at tick size 0.25):
  //   22:10 row → bar 22:00–22:20 (inside A): profile 25.00
  //   22:25 row → bar 22:20–22:40 (spans A/B): profile 25.50 — left out
  //   22:45 row (4 traded, no profile; low 24.75 high 25.25) + 22:50 row (profile 24.75) → bar 22:40–23:00 (inside B)
  const row = (iso, o, hi, lo, c, vol, prof) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, o, hi, lo, c, vol, 3, 1, 1, null, null, '', prof];
  const H = [row('2026-10-05T22:10:00Z', 25, 25, 25, 25, 3, [[25, 0, 2, 1]]), row('2026-10-05T22:25:00Z', 25.5, 25.5, 25.5, 25.5, 1, [[25.5, 0, 1, 0]]),
    row('2026-10-05T22:45:00Z', 25, 25.25, 24.75, 25, 4, null), row('2026-10-05T22:50:00Z', 24.75, 24.75, 24.75, 24.75, 2, [[24.75, 0, 1, 1]])];
  const bars = historyBars(H, 0.25, 1200, S0); assert.deepEqual(bars.map(b => (b.start - S0) / MIN), [0, 20, 40]);
  const d = tpoDigest(computeTpo(bars, { periodMinutes: 30, anchorUs: S0, barSeconds: 1200 }));
  assert.deepEqual(d.rows, [[100, 'A', 1], [99, 'B', 1]]); // 102 (25.50) is not placed anywhere
  // The 22:40 bar: 6 contracts reported (4 + 2), 2 located (the 22:50 profile) → 4 without a price.
  assert.deepEqual(d.notes, ['warn: 1 bar(s) had traded volume without price detail (4 of 6 contracts in them have no price): only the prices the source located are counted; the rest are not filled from the bar range',
    'warn: 1 bar(s) span two periods (or the session open) and are left out (no trade times inside them to split by), e.g. 22:20: choose a chart bar size that divides the 30-minute period']);
  // TPO≈: the no-profile bar's low–high (99–101) is used, and said so.
  const r = tpoDigest(computeTpo(bars, { periodMinutes: 30, anchorUs: S0, barSeconds: 1200, source: 'range' }));
  assert.deepEqual(r.rows, [[101, 'B', 1], [100, 'AB', 2], [99, 'B', 1]]);
  assert.ok(r.notes.includes('warn: 1 bar(s) had traded volume without price detail (4 of 6 contracts in them have no price): their located prices and low–high range are used (TPO≈)'));
  // 10-minute bars divide the period: nothing is left out.
  const ten = tpoDigest(computeTpo(historyBars(H, 0.25, 600, S0), { periodMinutes: 30, anchorUs: S0, barSeconds: 600 }));
  assert.deepEqual(ten.rows, [[102, 'A', 1], [100, 'A', 1], [99, 'B', 1]]);
  assert.ok(!ten.notes.some(n => /span two periods/.test(n)));
});

test('alphabet overflow: from the 53rd period letters repeat as cycle 2 — kept with each period and stated, never silently wrapped', () => {
  // One trade a minute for 60 minutes at 100, 101, 102, 100 …; 1-minute periods: k 0–59.
  const trades = []; for (let m = 0; m < 60; m++) trades.push([new Date((S0 + m * MIN + 5e6) / 1000).toISOString(), 100 + (m % 3)]);
  const tape = tapeOf(trades), r = computeTpo(barsOf({ kind: 'time', seconds: 60 }, tape), { periodMinutes: 1, anchorUs: S0, tape, barSeconds: 60 }), d = tpoDigest(r);
  assert.deepEqual([tpoLetter(25), tpoLetter(26), tpoLetter(51), tpoLetter(52), tpoLetter(53), tpoLetter(104)], [{ letter: 'Z', cycle: 0 }, { letter: 'a', cycle: 0 }, { letter: 'z', cycle: 0 }, { letter: 'A', cycle: 1 }, { letter: 'B', cycle: 1 }, { letter: 'A', cycle: 2 }]);
  assert.deepEqual(d.periods.slice(51, 54).map(p => p.slice(0, 4)), [[51, 'z', 0, S0 + 51 * MIN], [52, 'A', 1, S0 + 52 * MIN], [53, 'B', 1, S0 + 53 * MIN]]);
  // Price 100: periods 0, 3, … 57 (20 of them); the last two are cycle-2 C (54) and F (57).
  assert.deepEqual(d.rows.find(x => x[0] === 100), [100, 'ADGJMPSVYbehknqtwzCF', 20]);
  assert.deepEqual(r.rows.get(100).slice(-2), [54, 57]);
  assert.ok(d.notes.includes('info: more than 52 periods: letters repeat from period A(2) 22:52 on, as cycle 2 (drawn in a second colour)'));
});

test('coverage: data starting inside the session, periods before the first bar, the last period in progress', () => {
  const tape = tapeOf([['2026-10-05T23:20:00Z', 100]]), bars = barsOf({ kind: 'time', seconds: 60 }, tape);
  const inside = tpoDigest(computeTpo(bars, { periodMinutes: 30, anchorUs: S0, tape, barSeconds: 60, dataStartUs: S0 + 75 * MIN, latest: true }));
  assert.deepEqual(inside.notes, ['warn: the loaded data starts inside this session (23:15, after the session open 22:00): earlier periods may be missing — the profile starts at period C 23:00',
    'info: the last period (C 23:00) may still be in progress']);
  const before = tpoDigest(computeTpo(bars, { periodMinutes: 30, anchorUs: S0, tape, barSeconds: 60, dataStartUs: S0 - 86400e6 }));
  assert.deepEqual(before.notes, ['info: 2 period(s) from the session open (22:00) to the first bar (period C 23:00) have no bar (no trades recorded or loaded there)']);
  assert.deepEqual(before.periods, [[2, 'C', 0, S0 + 60 * MIN, 1, 1]]);
  // No bars at all: an empty profile, no notes invented.
  const none = computeTpo([], { periodMinutes: 30, anchorUs: S0 }); assert.equal(none.poc, null); assert.equal(none.rows.size, 0); assert.deepEqual(none.notes, []);
});

test('partly missing history price detail is disclosed: known prices kept, nothing invented (GPT review, line 8449)', () => {
  // GPT's real-shaped minute row: 7 contracts reported (low 25.00, high 25.25), the profile locates only 4 of them, at 25.00 (tick 100).
  const S = us('2026-10-06T22:00:00Z'), row = (start, vol, prof, lo = 25, hi = 25.25) => ['BAR', 1, 'CME:ESZ6', 'minute', start, start + MIN, 25, hi, lo, 25, vol, 3, 3, 1, null, null, '', prof];
  const H = [row(S + MIN, 7, [[25, 0, 3, 1]])];
  // Independent: reported − located, from the raw row.
  const reported = H[0][10], located = H[0][17].reduce((n, [, none, buy, sell]) => n + none + buy + sell, 0);
  assert.deepEqual([reported, located], [7, 4]);
  const bars = historyBars(H, 0.25, 60, S); assert.equal(bars[0].fpMissing, false, 'the source sent a profile, so the old rule saw nothing missing');
  const d = tpoDigest(computeTpo(bars, { periodMinutes: 30, anchorUs: S, barSeconds: 60 }));
  assert.deepEqual(d.rows, [[100, 'A', 1]]); // the located price is kept; 101 (the high) is not invented
  assert.deepEqual(d.notes, ['warn: 1 bar(s) had traded volume without price detail (' + (reported - located) + ' of ' + reported + ' contracts in them have no price): only the prices the source located are counted; the rest are not filled from the bar range']);
  // TPO≈ (named approximation) keeps its rule: the bar's low–high, 100–101, and says so.
  const r = tpoDigest(computeTpo(bars, { periodMinutes: 30, anchorUs: S, barSeconds: 60, source: 'range' }));
  assert.deepEqual(r.rows, [[101, 'A', 1], [100, 'A', 1]]);
  assert.ok(r.notes.includes('warn: 1 bar(s) had traded volume without price detail (3 of 7 contracts in them have no price): their located prices and low–high range are used (TPO≈)'));
  // Two bars: a complete minute (5 of 5 located) is not reported; a partial one (2 of 9) is. 5-minute bars aggregate a complete and a partial minute.
  const H2 = [row(S + MIN, 5, [[25, 0, 3, 2]]), row(S + 2 * MIN, 9, [[25.25, 1, 1, 0]]), row(S + 40 * MIN, 5, [[24.75, 5, 0, 0]], 24.75, 24.75)];
  const one = tpoDigest(computeTpo(historyBars(H2, 0.25, 60, S), { periodMinutes: 30, anchorUs: S, barSeconds: 60 }));
  assert.deepEqual(one.rows, [[101, 'A', 1], [100, 'A', 1], [99, 'B', 1]]);
  assert.deepEqual(one.notes.filter(n => /price detail/.test(n)), ['warn: 1 bar(s) had traded volume without price detail (7 of 9 contracts in them have no price): only the prices the source located are counted; the rest are not filled from the bar range']);
  const five = tpoDigest(computeTpo(historyBars(H2, 0.25, 300, S), { periodMinutes: 30, anchorUs: S, barSeconds: 300 }));
  assert.deepEqual(five.rows, one.rows);
  assert.deepEqual(five.notes.filter(n => /price detail/.test(n)), ['warn: 1 bar(s) had traded volume without price detail (7 of 14 contracts in them have no price): only the prices the source located are counted; the rest are not filled from the bar range']);
});

test('a bar crossing the ETH open: the newest session is the open\'s session and only its trades count (GPT review, line 8449)', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const { newestSessionBars, lastObservationUs } = await import('../src/desk/tpo.ts');
  // CME trading day 2026-10-07 opens 2026-10-06 22:00 UTC (17:00 CDT). GPT's tape: 16:59:50 CDT @100 (previous session), 17:00:10 @101.
  const S = us('2026-10-06T22:00:00Z');
  assert.equal(segmentStart('CME', S / 1000 - 10e3) * 1000, S - 86400e6); assert.equal(segmentStart('CME', S / 1000 + 10e3) * 1000, S);
  const chartOn = (tape, spec) => {
    const store = new MarketStore('sim|CME:ESZ6');
    Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S, tape, ready: true, version: 1 });
    const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
    const c = new Chart(root, { ...defaultChartConfig(), spec, historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width: 130 }] }, { requestHistory: async () => [], onConfig() {} });
    c.setStore(store); c.frame(); return c;
  };
  const t1 = new Tape(4); t1.push(S - 10e6, 100, 1, 1, 0); t1.push(S + 10e6, 101, 1, 1, 0);
  const tick = chartOn(t1, { kind: 'tick', count: 100 }), minute = chartOn(t1, { kind: 'time', seconds: 60 });
  try {
    assert.equal(tick.bars.length, 1); assert.ok(tick.bars[0].start < S && tick.bars[0].end > S, 'one bar crosses the open');
    const a = tpoDigest(tick.tpoProfile()), b = tpoDigest(minute.tpoProfile());
    assert.equal(a.anchorUs, S); assert.deepEqual(a.rows, [[101, 'A', 1]]); assert.equal(a.poc, 101);
    assert.deepEqual(a.periods, [[0, 'A', 0, S, 1, 1]]);
    assert.deepEqual(a, b, 'tick chart = 1-minute chart on the same tape');
    assert.deepEqual(JSON.parse(tick.canvas.dataset.tpo).rows, [[101, 'A', 1]]);
  } finally { tick.dispose(); minute.dispose(); }
  // Several trades either side; the crossing bar is not the last bar. Independent: the trades at or after S, by period.
  const trades = [[-1800e6 + 5e6, 96], [-60e6, 97], [-5e6, 98], [3e6, 99], [8e6, 98], [1810e6, 100], [1820e6, 101], [3700e6, 102]];
  const t2 = new Tape(4); trades.forEach(([dt, k]) => t2.push(S + dt, k, 2, -1, 0));
  const c4 = chartOn(t2, { kind: 'tick', count: 4 }), c1 = chartOn(t2, { kind: 'time', seconds: 60 });
  try {
    assert.equal(c4.bars.length, 2); assert.ok(c4.bars[0].start < S && c4.bars[0].end >= S);
    const expected = new Map(); for (const [dt, k] of trades) if (dt >= 0) { const p = Math.floor(dt / 1800e6); (expected.get(k) || expected.set(k, []).get(k)).push(p); }
    const exp = [...expected].sort((x, y) => y[0] - x[0]).map(([k, ps]) => [k, [...new Set(ps)].map(p => 'ABC'[p]).join(''), new Set(ps).size]);
    assert.deepEqual(exp, [[102, 'C', 1], [101, 'B', 1], [100, 'B', 1], [99, 'A', 1], [98, 'A', 1]]);
    assert.deepEqual(tpoDigest(c4.tpoProfile()).rows, exp);
    // Same profile as the 1-minute chart (only the per-period bar counts differ with the bar type).
    const noBars = d => ({ ...d, periods: d.periods.map(p => p.slice(0, 5)) });
    assert.deepEqual(noBars(tpoDigest(c4.tpoProfile())), noBars(tpoDigest(c1.tpoProfile())));
  } finally { c4.dispose(); c1.dispose(); }
  // Selection helper: by newest observation; a history bar crossing the open cannot be split — left out and reported, never guessed.
  const hb = historyBars([['BAR', 1, 'CME:ESZ6', 'minute', S - 20 * MIN, S - 19 * MIN, 24, 24, 24, 24, 3, 1, 1, 1, null, null, '', [[24, 0, 2, 1]]],
    ['BAR', 1, 'CME:ESZ6', 'minute', S + 5 * MIN, S + 6 * MIN, 25, 25, 25, 25, 2, 1, 1, 1, null, null, '', [[25, 0, 1, 1]]]], 0.25, 2700, S - 20 * MIN);
  // 45-minute bars aligned 20 minutes before the open (as a chart's history aligns to its own store's session): one bar 21:40–22:25 UTC.
  assert.equal(hb.length, 1); assert.equal(hb[0].start, S - 20 * MIN); assert.equal(lastObservationUs(hb[0]), S + 6 * MIN - 1);
  const sel = newestSessionBars(hb, t => segmentStart('CME', t / 1000) * 1000);
  assert.equal(sel.anchorUs, S); assert.equal(sel.bars.length, 1);
  const h = tpoDigest(computeTpo(sel.bars, { periodMinutes: 30, anchorUs: S, barSeconds: 2700 }));
  assert.deepEqual(h.rows, []);
  assert.ok(h.notes.some(n => /^warn: 1 bar\(s\) span two periods \(or the session open\) and are left out/.test(n)), JSON.stringify(h.notes));
});

test('POC: most periods; a tie goes to the price nearest the middle of the profile range, then the lower price', () => {
  const at = (min, tick) => [new Date((S0 + min * MIN) / 1000).toISOString(), tick];
  // A: 100, 104 · B: 100, 104 · C: 101 → 100 and 104 have 2; middle 102: both 2 away → lower: 100.
  let t = tapeOf([at(1, 100), at(2, 104), at(31, 100), at(32, 104), at(61, 101)]);
  assert.equal(computeTpo(barsOf({ kind: 'time', seconds: 60 }, t), { periodMinutes: 30, anchorUs: S0, tape: t }).poc, 100);
  // + D: 103 · E: 103 → 100, 103, 104 have 2; 103 is nearest the middle (1 away).
  t = tapeOf([at(1, 100), at(2, 104), at(31, 100), at(32, 104), at(61, 101), at(91, 103), at(121, 103)]);
  assert.equal(computeTpo(barsOf({ kind: 'time', seconds: 60 }, t), { periodMinutes: 30, anchorUs: S0, tape: t }).poc, 103);
});

test('saved TPO settings are read back safely: anything malformed is reported and replaced by the default', () => {
  assert.deepEqual(readTpoSettings(undefined), { settings: defaultTpoSettings(), problems: [] });
  // A chart saved before the value area existed: its settings read back with the value-area defaults, no problem reported.
  assert.deepEqual(readTpoSettings({ periodMinutes: 15, display: 'blocks', source: 'range' }), { settings: { version: 1, periodMinutes: 15, display: 'blocks', source: 'range', vaPercent: 70, vaShow: 'column', layout: 'combined', session: 'eth', scope: 'current', sessions: 3, customFrom: '', customTo: '', levels: false, singleMin: 2, windowFrom: '08:30', windowTo: '11:30', ledgeMin: 3, nakedPoc: false, nakedMax: 5, ib: false, ibPeriods: 2 }, problems: [] });
  const bad = readTpoSettings({ periodMinutes: 7.5, display: 'stars', source: 'volume' });
  assert.deepEqual(bad.settings, defaultTpoSettings());
  assert.deepEqual(bad.problems, ['TPO period must be a whole number of minutes 1–240: 30 used', 'unknown TPO display "stars": letters used', 'unknown TPO price rule "volume": observed used']);
  assert.equal(readTpoSettings({ periodMinutes: 241 }).settings.periodMinutes, 30);
  assert.equal(readTpoSettings({ periodMinutes: 240 }).settings.periodMinutes, 240);
});

test('the chart\'s TPO column: settings drive period/letters/blocks/price rule, saved with the chart; label, notes and hover identity', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  assert.equal(segmentStart('CME', S0 / 1000 + 3600e3) * 1000, S0, 'the CME session of these trades opens at S0');
  const tape = tapeOf();
  const store = { id: 'sim|CME:ESZ6', ready: true, resets: 0, version: 1, heatVersion: 0, signalsVersion: 0, sessionStart: S0, tape, inst: { key: 'CME:ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, last: 102, fine: [], coarse: [], fineBase: 0, coarseBase: 0, bids: new Map(), asks: new Map(), profile: new Map(), session: { index: 0, volume: 0, buy: 0, sell: 0, unknown: 0, trades: 0, largest: 0, pv: 0, high: null, low: null, open: null }, signals: new Map(), replayAt: null, bbo: { bid: null, bidSize: 0, ask: null, askSize: 0 }, stats: {}, corrections: { log: [] }, bidsN: new Map(), asksN: new Map(), profileVersion: 0, tradesVersion: 1, mboBid: new Map(), mboAsk: new Map(), mboState: 'off' };
  const saved = [];
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, autoScale: false, scaleView: { top: 110, tickPx: 12 }, panes: [], profiles: [{ column: 'tpo', width: 130 }] }, { requestHistory: async () => [], onConfig: x => saved.push(x) });
  // Record what the column draws.
  const texts = []; const base = c.ctx;
  c.ctx = new Proxy(base, { get: (t, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y, t.fillStyle]) : k === 'measureText' ? () => ({ width: 7 }) : t[k], set: (t, k, v) => { t[k] = v; return true; } });
  c.setStore(store); c.frame();
  let info = JSON.parse(c.canvas.dataset.tpo);
  assert.equal(info.shown, 'letters'); assert.deepEqual(info.settings, defaultTpoSettings());
  assert.equal(info.rowCount, 4); assert.deepEqual(info.rows, [[103, 'A', 1], [102, 'ACD', 3], [101, 'C', 1], [100, 'A', 1]]);
  assert.deepEqual(info.periods.map(p => p.slice(0, 3)), [[0, 'A', 0], [2, 'C', 0], [3, 'D', 0]]);
  // Exchange-time (CDT) labels in the notes: B 17:30; the newest session's last period may be in progress.
  assert.deepEqual(info.notes, ['info: 1 of 4 period(s) from the first to the last bar have no bar (no trades recorded or loaded there): their letters are skipped, not reused — B 17:30', 'info: the last period (D 18:30) may still be in progress']);
  const L = c.layout, col = L.profiles[0];
  const row102 = texts.filter(([s, x, y]) => y === c.y(102) && x >= col.x && x < col.x + col.w).map(([s]) => s);
  assert.deepEqual(row102, ['A', 'C', 'D']);
  assert.ok(texts.some(([s]) => s === 'TPO 30m · VA 70% ⓘ2'), 'column label');
  // Hover over the column: the price's periods with their letters and start times.
  c.hover = { x: col.x + 20, y: c.y(102) }; c.renderOverlay();
  assert.equal(c.tooltip.dataset.tpo, '102');
  // 102 is also the value area high (70 %: POC 102 [3], then the lower pair 101–100 [2] → 5 of 6).
  assert.match(c.tooltip.innerHTML, /3 period\(s\) · POC · VAH<br>A 17:00, C 18:00, D 18:30/);
  // Settings: 60-minute blocks, range-filled; saved through onConfig with the chart.
  texts.length = 0; c.setConfig({ tpo: { version: 1, periodMinutes: 60, display: 'blocks', source: 'range' } }); c.frame();
  info = JSON.parse(c.canvas.dataset.tpo);
  assert.equal(info.shown, 'blocks'); assert.deepEqual(saved.at(-1).tpo, { version: 1, periodMinutes: 60, display: 'blocks', source: 'range', vaPercent: 70, vaShow: 'column', layout: 'combined', session: 'eth', scope: 'current', sessions: 3, customFrom: '', customTo: '', levels: false, singleMin: 2, windowFrom: '08:30', windowTo: '11:30', ledgeMin: 3, nakedPoc: false, nakedMax: 5, ib: false, ibPeriods: 2 });
  assert.deepEqual(JSON.parse(c.canvas.dataset.tpo).periods.map(p => p.slice(0, 2)), [[0, 'A'], [1, 'B']]);
  assert.ok(texts.some(([s]) => s === 'TPO≈ 60m · blocks · VA 70% ⓘ2'));
  // A malformed value (e.g. an old template) is replaced by the default, never used.
  c.setConfig({ tpo: { periodMinutes: 0, display: 'x' } }); c.frame();
  assert.deepEqual(saved.at(-1).tpo, defaultTpoSettings());
  // Letters need rows ≥ 9 px: shorter rows draw blocks and the label says so.
  texts.length = 0; c.view.tickPx = 8; c.dirty = true; c.frame();
  assert.equal(JSON.parse(c.canvas.dataset.tpo).shown, 'blocks');
  assert.ok(texts.some(([s]) => s === 'TPO 30m · blocks (zoom for letters) · VA 70% ⓘ2'));
  // Daily bars: no periods inside a bar.
  texts.length = 0; c.setConfig({ spec: { kind: 'time', seconds: 86400 } }); c.frame();
  assert.equal(c.canvas.dataset.tpo, ''); assert.ok(texts.some(([s]) => s === 'TPO needs intraday bars'));
  c.dispose();
});

test('letters chosen, rows under 9 px: blocks drawn and both label forms say "zoom"; zooming the price axis (wheel) to ≥ 9 px draws the letters (acceptance/looks, run-191533)', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const store = { id: 'sim|CME:ESZ6', ready: true, resets: 0, version: 1, heatVersion: 0, signalsVersion: 0, sessionStart: S0, tape: tapeOf(), inst: { key: 'CME:ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, last: 102, fine: [], coarse: [], fineBase: 0, coarseBase: 0, bids: new Map(), asks: new Map(), profile: new Map(), session: { index: 0, volume: 0, buy: 0, sell: 0, unknown: 0, trades: 0, largest: 0, pv: 0, high: null, low: null, open: null }, signals: new Map(), replayAt: null, bbo: { bid: null, bidSize: 0, ask: null, askSize: 0 }, stats: {}, corrections: { log: [] }, bidsN: new Map(), asksN: new Map(), profileVersion: 0, tradesVersion: 1, mboBid: new Map(), mboAsk: new Map(), mboState: 'off' };
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  // The desk run's split layout at 10 minutes, rows 4 px tall (a wide session range at auto scale).
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, autoScale: false, scaleView: { top: 110, tickPx: 4 }, panes: [], profiles: [{ column: 'tpo', width: 130 }], tpo: { ...defaultTpoSettings(), periodMinutes: 10, layout: 'split', display: 'letters' } }, { requestHistory: async () => [], onConfig: () => {} });
  const texts = [], base = c.ctx; let charW = 2; // 2 px per character: the full label fits the 130 px column
  c.ctx = new Proxy(base, { get: (t, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y]) : k === 'measureText' ? s => ({ width: String(s).length === 1 ? 7 : String(s).length * charW }) : t[k], set: (t, k, v) => { t[k] = v; return true; } });
  try {
    c.setStore(store); c.frame();
    const col = () => c.layout.profiles[0], letters = () => texts.filter(([s, x]) => /^[A-Za-z]$/.test(s) && x >= col().x && x < col().x + col().w).map(([s]) => s);
    let info = JSON.parse(c.canvas.dataset.tpo);
    assert.equal(info.settings.display, 'letters'); assert.equal(info.shown, 'blocks', 'rows of 4 px: blocks');
    assert.deepEqual(letters(), [], 'no letter drawn in the column');
    assert.ok(texts.some(([s]) => s === 'TPO 10m · blocks (zoom for letters) · split · VA 70% ⓘ2'), texts.map(x => x[0]).join(' | '));
    // A column too narrow for the full label (6 px per character here): the short form still says so — it is not the "Blocks" setting's "blk".
    texts.length = 0; charW = 6; c.dirty = true; c.frame();
    assert.ok(texts.some(([s]) => s === 'TPO 10m blk (zoom) spl VA70% ⓘ2'), texts.map(x => x[0]).join(' | '));
    c.setConfig({ tpo: { ...c.config.tpo, display: 'blocks' } }); texts.length = 0; c.frame();
    assert.ok(texts.some(([s]) => s === 'TPO 10m blk spl VA70% ⓘ2'), texts.map(x => x[0]).join(' | '));
    // Letters again; the wheel over the price axis zooms the rows (exp(100 / 400) per notch) until they are ≥ 9 px: letters drawn.
    c.setConfig({ tpo: { ...c.config.tpo, display: 'letters' } }); charW = 2; c.frame();
    const axisX = c.layout.plot.w + 20, y102 = c.y(102); let notches = 0;
    while (c.view.tickPx < 9 && notches < 20) { c.wheel({ offsetX: axisX, offsetY: y102, deltaY: -100, ctrlKey: false, shiftKey: false, preventDefault() {} }); notches++; }
    assert.equal(notches, Math.ceil(Math.log(9 / 4) / 0.25), 'notches from 4 px to ≥ 9 px');
    texts.length = 0; c.dirty = true; c.frame();
    info = JSON.parse(c.canvas.dataset.tpo);
    assert.equal(info.shown, 'letters');
    // 10-minute periods from 22:00: A (22:00–22:10) at 103 / 102 / 100, G (23:00) at 102 / 101, J (23:30) at 102; B–F, H, I have no bar (dotted gaps).
    assert.deepEqual(letters().sort(), ['A', 'A', 'A', 'G', 'G', 'J']);
    assert.ok(texts.some(([s]) => s === 'TPO 10m · split · VA 70% ⓘ2'), texts.map(x => x[0]).join(' | '));
  } finally { c.dispose(); }
});

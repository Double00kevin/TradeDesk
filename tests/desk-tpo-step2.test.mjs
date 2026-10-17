// Profile step 2 remainder — the TPO column (PROJECT F09.06 / F18.01; src/desk/tpo.ts): custom daily session windows,
// initial balance on the TPO, excess and ledges, naked TPO POCs, and split-column scrolling. Expected values come from the
// rules in docs/STUDIES.md#tpo-periods and the CME / EUREX session table, worked by hand in the comments from the raw trades
// (and, for the IB, cross-checked against the separate Initial Balance study) — never from the functions under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { anchorText } from '../src/core/vwap.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { tpoSessionProfile, tpoScopeProfile, tpoCustomWindow, tpoCustomWindowFor, previousTradingDate, tpoIb, tpoNakedPocs, tpoLevels, tpoSplitWindow, readTpoSettings, defaultTpoSettings } = await import('../src/desk/tpo.ts');
const { computeIb } = await import('../src/desk/ib.ts');

const us = iso => Date.parse(iso) * 1000;
const tapeOf = trades => { const t = new Tape(4); for (const [iso, tick, size, side] of trades) t.push(us(iso), tick, size, side, 0); return t; };
const barsOf = (spec, tape, s0) => { const b = new BarBuilder(spec, s0); b.update(tape); return b.bars; };
const open = u => segmentStart('CME', u / 1000) * 1000;
const rows = r => [...r.rows].sort((a, b) => a[0] - b[0]);
const S0 = us('2026-10-05T22:00:00Z'); // CME session open for trading date 2026-10-06 (17:00 CDT)

test('custom windows by hand: same-day and overnight windows, the previous trading date, DST skipped and repeated times, EUREX', () => {
  // 08:00–11:30 CDT (UTC−5) on 2026-10-07 = 13:00Z–16:30Z.
  assert.deepEqual(tpoCustomWindowFor('CME', '2026-10-07', 8 * 60, 11 * 60 + 30), { startUs: us('2026-10-07T13:00:00Z'), endUs: us('2026-10-07T16:30:00Z'), date: '2026-10-07', previousDay: false, notes: [] });
  // 18:00–02:00 for Monday 2026-10-12 starts the calendar day before: Sunday 18:00 CDT = 23:00Z → Monday 02:00 CDT = 07:00Z.
  assert.deepEqual(tpoCustomWindowFor('CME', '2026-10-12', 18 * 60, 2 * 60), { startUs: us('2026-10-11T23:00:00Z'), endUs: us('2026-10-12T07:00:00Z'), date: '2026-10-12', previousDay: false, notes: [] });
  // Monday's previous trading date is Friday's; Wednesday's Tuesday's.
  assert.equal(previousTradingDate('CME', '2026-10-12'), '2026-10-09');
  assert.equal(previousTradingDate('CME', '2026-10-07'), '2026-10-06');
  // Before the window of the newest observation's trading date: the previous trading date's window (07:00 CDT 10-07 → 10-06's).
  assert.deepEqual(tpoCustomWindow('CME', us('2026-10-07T12:00:00Z'), 8 * 60, 11 * 60 + 30), { startUs: us('2026-10-06T13:00:00Z'), endUs: us('2026-10-06T16:30:00Z'), date: '2026-10-06', previousDay: true, notes: [] });
  assert.equal(tpoCustomWindow('CME', us('2026-10-07T13:00:00Z'), 8 * 60, 11 * 60 + 30).startUs, us('2026-10-07T13:00:00Z')); // at its open: begun
  // Spring forward 2026-03-08 (02:00 CST → 03:00 CDT): 02:30–02:00 for Monday 03-09 starts on 03-08 02:30, which does not
  // exist → 03:00 CDT = 08:00Z; it ends 03-09 02:00 CDT = 07:00Z.
  assert.deepEqual(tpoCustomWindowFor('CME', '2026-03-09', 2 * 60 + 30, 2 * 60), { startUs: us('2026-03-08T08:00:00Z'), endUs: us('2026-03-09T07:00:00Z'), date: '2026-03-09', previousDay: false, notes: ['2026-03-08 02:30 does not exist (clocks spring forward): 03:00 is used'] });
  // Fall back 2026-11-01 (02:00 CDT → 01:00 CST): 01:30 occurs twice — the first (CDT) = 06:30Z; 2026-11-02 01:00 CST = 07:00Z.
  assert.deepEqual(tpoCustomWindowFor('CME', '2026-11-02', 90, 60), { startUs: us('2026-11-01T06:30:00Z'), endUs: us('2026-11-02T07:00:00Z'), date: '2026-11-02', previousDay: false, notes: ['2026-11-01 01:30 occurs twice (clocks fall back): the first occurrence is used'] });
  // EUREX (Berlin, CEST UTC+2): 09:00–17:30 on 2026-10-07 = 07:00Z–15:30Z.
  assert.deepEqual(tpoCustomWindowFor('EUREX', '2026-10-07', 9 * 60, 17 * 60 + 30), { startUs: us('2026-10-07T07:00:00Z'), endUs: us('2026-10-07T15:30:00Z'), date: '2026-10-07', previousDay: false, notes: [] });
});

// Custom window 08:00–11:30 CDT = 13:00Z–16:30Z, 30-minute periods from 08:00 (A = 13:00Z, B = 13:30Z, … G = 16:00Z).
//  10-06: 13:10Z 110 → A; 14:20Z 111 → C (14:00–14:30).
//  10-07: 12:59Z 100 (07:59, before) — out; 13:00:00Z 101 → A (a trade exactly at the open counts); 13:45Z 102 → B;
//         16:29:59Z 103 → G; 16:30:00Z 104 (the end, exclusive) — out.
const CW = [['2026-10-06T13:10:00Z', 110, 1, 1], ['2026-10-06T14:20:00Z', 111, 1, -1],
  ['2026-10-07T12:59:00Z', 100, 1, 1], ['2026-10-07T13:00:00Z', 101, 1, 1], ['2026-10-07T13:45:00Z', 102, 1, -1], ['2026-10-07T16:29:59Z', 103, 1, 1], ['2026-10-07T16:30:00Z', 104, 1, 1]];
const cwOpts = (tape, barSeconds, extra = {}) => ({ session: 'custom', exchange: 'CME', sessionOpenUs: open, periodMinutes: 30, tape, barSeconds, windowFrom: '08:00', windowTo: '11:30', ...extra });

test('a custom-window TPO profile re-derived from the raw trades: edges exact, periods from the window open, the same on 1- and 60-minute bars, previous window', () => {
  const tape = tapeOf(CW);
  for (const seconds of [60, 3600]) {
    // 60-minute bars: the 13:00Z bar spans A and B, the 16:00Z bar holds 16:29:59 and 16:30:00 (crossing the end) — both split by trade time.
    const bars = barsOf({ kind: 'time', seconds }, tape, S0), r = tpoSessionProfile(bars, cwOpts(tape, seconds));
    assert.deepEqual(rows(r.result), [[101, [0]], [102, [1]], [103, [6]]], String(seconds));
    // POC: every price once → the one nearest the middle (101–103 → 102).
    assert.deepEqual([r.result.poc, r.result.anchorUs, r.window.startUs, r.window.endUs, r.window.complete, r.window.date], [102, us('2026-10-07T13:00:00Z'), us('2026-10-07T13:00:00Z'), us('2026-10-07T16:30:00Z'), true, '2026-10-07']);
    assert.match(r.result.notes[0].text, /^custom window 08:00–11:30 exchange time \(daily, trading date 2026-10-07; the session table's trading dates, no holiday or early-close calendar\); periods from the window open/);
    // Previous scope: 10-06's window → 110 in A, 111 in C (k = 2), labelled with its trading date.
    const prev = tpoScopeProfile(bars, cwOpts(tape, seconds, { scope: 'previous' }));
    assert.deepEqual([rows(prev.units[0].result), prev.units[0].label, prev.window.startUs], [[[110, [0]], [111, [2]]], '2026-10-06', us('2026-10-06T13:00:00Z')], String(seconds));
  }
});

test('an overnight custom window (18:00–02:00) belongs to the next trading date and ignores the 17:00 CME session open', () => {
  // Trading date 10-08: 10-07 18:00 CDT = 23:00Z → 10-08 02:00 CDT = 07:00Z. 22:30Z (17:30, after the 17:00 open but before 18:00) — out;
  // 23:10Z → A; 06:59Z (01:59) → (7 h 59 min) / 30 min = period 15 (P); 07:00Z — out.
  const tape = tapeOf([['2026-10-07T22:30:00Z', 200, 1, 1], ['2026-10-07T23:10:00Z', 201, 1, 1], ['2026-10-08T06:59:00Z', 202, 1, 1], ['2026-10-08T07:00:00Z', 203, 1, 1]]);
  const bars = barsOf({ kind: 'time', seconds: 60 }, tape, us('2026-10-07T22:00:00Z'));
  const r = tpoSessionProfile(bars, cwOpts(tape, 60, { windowFrom: '18:00', windowTo: '02:00' }));
  assert.deepEqual([rows(r.result), r.window.startUs, r.window.endUs, r.window.date], [[[201, [0]], [202, [15]]], us('2026-10-07T23:00:00Z'), us('2026-10-08T07:00:00Z'), '2026-10-08']);
  assert.match(r.result.notes[0].text, /trading date 2026-10-08, starting the calendar day before/);
});

test('saved custom-window settings: times checked, an empty window falls back to ETH (stated), older charts get the defaults', () => {
  const d = defaultTpoSettings();
  assert.deepEqual([d.windowFrom, d.windowTo, d.ledgeMin, d.nakedPoc, d.nakedMax, d.ib, d.ibPeriods], ['08:30', '11:30', 3, false, 5, false, 2]);
  assert.deepEqual(readTpoSettings({ session: 'custom', windowFrom: '9:05', windowTo: '13:00' }), { settings: { ...d, session: 'custom', windowFrom: '9:05', windowTo: '13:00' }, problems: [] });
  const bad = readTpoSettings({ session: 'custom', windowFrom: '25:00', windowTo: '11:30' });
  // 25:00 is not a time: 08:30 kept; 08:30–11:30 is a usable window.
  assert.deepEqual([bad.settings.session, bad.settings.windowFrom, bad.problems], ['custom', '08:30', ['TPO custom window start "25:00" is not a time of day (HH:MM): 08:30 used']]);
  const empty = readTpoSettings({ session: 'custom', windowFrom: '10:00', windowTo: '10:00' });
  assert.deepEqual([empty.settings.session, empty.problems], ['eth', ['TPO custom window 10:00–10:00 is empty (start = end; use ETH for a whole session): ETH used']]);
  const lv = readTpoSettings({ ledgeMin: 1, nakedMax: 21, ibPeriods: 9, ib: 'on' });
  assert.deepEqual([lv.settings.ledgeMin, lv.settings.nakedMax, lv.settings.ibPeriods, lv.settings.ib, lv.problems.length], [3, 5, 2, false, 4]);
});

// RTH (CME 08:30–15:00 CDT = 13:30Z–20:00Z) on 2026-10-07, 30-minute periods: A = 13:30Z, B = 14:00Z, C = 14:30Z, D = 15:00Z.
//  13:00Z 95 (overnight: before the RTH open, so the loaded data starts before it — no late-start warning);
//  13:35Z 100 (A), 13:50Z 106 (A), 14:05Z 98 (B), 14:29:59Z 104 (B), 14:30:00Z 120 (C), 15:00Z 90 (D).
// IB of 2 periods (A–B, the first hour): high 106, low 98, range 8 ticks; 120 (C) and 90 (D) are outside it.
const RTH = [['2026-10-07T13:00:00Z', 95, 1, 1], ['2026-10-07T13:35:00Z', 100, 1, 1], ['2026-10-07T13:50:00Z', 106, 1, 1], ['2026-10-07T14:05:00Z', 98, 1, -1],
  ['2026-10-07T14:29:59Z', 104, 1, 1], ['2026-10-07T14:30:00Z', 120, 1, 1], ['2026-10-07T15:00:00Z', 90, 1, -1]];
const rthOf = (trades, extra = {}) => { const tape = tapeOf(trades), bars = barsOf({ kind: 'time', seconds: 60 }, tape, us('2026-10-06T22:00:00Z'));
  return { tape, bars, sc: tpoScopeProfile(bars, { session: 'rth', exchange: 'CME', sessionOpenUs: open, periodMinutes: 30, tape, barSeconds: 60, ...extra }) }; };

test('IB on the TPO by hand, equal to the Initial Balance study for the same window: completed, developing, incomplete; none on composites', () => {
  let { tape, bars, sc } = rthOf(RTH);
  const at = bars => Math.max(...bars.map(b => b.end));
  let x = tpoIb(sc.units[0], 2, at(bars));
  assert.deepEqual([x.ib.high, x.ib.low, x.ib.range, x.ib.status, x.ib.first, x.ib.last], [106, 98, 8, 'completed', 'A', 'B']);
  let ib = computeIb(bars, { exchange: 'CME', anchor: 'rth', minutes: 60, tape });
  assert.deepEqual([ib.high, ib.low, ib.status], [x.ib.high, x.ib.low, 'completed']);
  // One period: A only → 106 / 100.
  assert.deepEqual([tpoIb(sc.units[0], 1, at(bars)).ib.high, tpoIb(sc.units[0], 1, at(bars)).ib.low], [106, 100]);
  // Developing: the data ends at 14:05Z, inside B → high 106, low 98 so far, developing (the IB study agrees).
  ({ tape, bars, sc } = rthOf(RTH.slice(0, 4)));
  x = tpoIb(sc.units[0], 2, at(bars)); ib = computeIb(bars, { exchange: 'CME', anchor: 'rth', minutes: 60, tape });
  assert.deepEqual([x.ib.high, x.ib.low, x.ib.status, ib.status], [106, 98, 'developing', 'developing']);
  // Incomplete: the loaded data starts at 13:50Z, after the 13:30Z open (a late-start warning) — the IB study says incomplete too.
  ({ tape, bars, sc } = rthOf(RTH.slice(2)));
  x = tpoIb(sc.units[0], 2, at(bars)); ib = computeIb(bars, { exchange: 'CME', anchor: 'rth', minutes: 60, tape });
  assert.deepEqual([x.ib.high, x.ib.low, x.ib.status, ib.status], [106, 98, 'incomplete', 'incomplete']);
  // A custom range from 08:50 CDT (13:50Z) cuts period A: incomplete, stated.
  ({ tape, bars, sc } = rthOf(RTH, { scope: 'custom', customFrom: '2026-10-07 08:50', customTo: '2026-10-07 10:00' }));
  x = tpoIb(sc.units[0], 2, at(bars));
  assert.deepEqual([x.ib.high, x.ib.low, x.ib.status, x.ib.notes[0].text], [106, 98, 'incomplete', 'the range starts after the window open: the IB periods are cut, the initial balance is incomplete']);
  // A composite: none, with the reason.
  ({ sc } = rthOf(RTH, { scope: 'composite', sessions: 2 }));
  assert.deepEqual(tpoIb(sc.units[0], 2, 0), { ib: null, reason: 'a composite has no single initial balance: not drawn (use last N side by side for each session\'s)' });
});

/** A TPO result with these TPO counts at consecutive prices from `low` (only rows, high and low are read by tpoLevels). */
const counts = (low, list) => { const r = new Map(); list.forEach((c, i) => { if (c) r.set(low + i, Array.from({ length: c }, (_, k) => k)); }); return { rows: r, high: low + list.length - 1, low }; };

test('excess and ledges by hand', () => {
  // STUDIES example: counts from the low 1 3 3 3 5 2 (prices 100–105). 101–103 (3) drops below (1 < 3), not above (5) → ledge
  // "below". High 105 has 2 TPOs → poor; low 100: one TPO, run of 1 < 2 → neither.
  let l = tpoLevels(counts(100, [1, 3, 3, 3, 5, 2]), 2, false, 3);
  assert.deepEqual([l.ledges, l.high, l.low], [[{ from: 101, to: 103, count: 3, drop: 'below' }], 'poor', 'neither']);
  // 2 1 4 4 (100–103): 102–103 (4) at the high, drop below (1) → a ledge at length 2, not at 3; poor high (4) and poor low (2).
  l = tpoLevels(counts(100, [2, 1, 4, 4]), 2, false, 2);
  assert.deepEqual([l.ledges, l.high, l.low], [[{ from: 102, to: 103, count: 4, drop: 'below' }], 'poor', 'poor']);
  assert.deepEqual(tpoLevels(counts(100, [2, 1, 4, 4]), 2, false, 3).ledges, []);
  // 1 1 3 3 1 (100–104), run 2: 100–101 a buying tail → excess low; the high's single print is one price (< 2) → neither;
  // 102–103 (3) drops both ways → "both" at length 2.
  l = tpoLevels(counts(100, [1, 1, 3, 3, 1]), 2, false, 2);
  assert.deepEqual([l.ledges, l.high, l.low], [[{ from: 102, to: 103, count: 3, drop: 'both' }], 'neither', 'excess']);
  // A price without a TPO counts 0: 3 3 0 3 3 3 → 103–105 drops below (0), the high is the edge → "below"; 100–101 is too short.
  l = tpoLevels(counts(100, [3, 3, 0, 3, 3, 3]), 2, false, 3);
  assert.deepEqual(l.ledges, [{ from: 103, to: 105, count: 3, drop: 'below' }]);
  // Count 1 runs are never ledges (single prints); a one-price profile is neither / neither.
  assert.deepEqual(tpoLevels(counts(100, [1, 1, 1, 1]), 2, false, 2).ledges, []);
  l = tpoLevels(counts(100, [3]), 2, false, 2); assert.deepEqual([l.high, l.low], ['neither', 'neither']);
});

// Naked TPO POCs, ETH, 30-minute periods. S1 (trading date 10-06, open 10-05 22:00Z): 22:00:30 101 (A), 22:05 100 (A),
// 22:35 100 (B), 23:05 100 (C) → 100 has 3 TPOs, 101 one → POC 100. The first trade's minute is the open: no late start.
// S2 (10-07, open 10-06 22:00Z): 22:05 105 (A), 22:40 105 (B), 23:10 101 (C), 23:15 106 (C) → POC 105. S3 (10-08, the
// current session, open 10-07 22:00Z): 22:05 103, 10-08 13:00 100, 13:05 104. One-minute bars: S1 0–3, S2 4–7, S3 8–10.
const NK = [['2026-10-05T22:00:30Z', 101, 1, 1], ['2026-10-05T22:05:00Z', 100, 1, 1], ['2026-10-05T22:35:00Z', 100, 1, 1], ['2026-10-05T23:05:00Z', 100, 1, -1],
  ['2026-10-06T22:05:00Z', 105, 1, 1], ['2026-10-06T22:40:00Z', 105, 1, 1], ['2026-10-06T23:10:00Z', 101, 1, -1], ['2026-10-06T23:15:00Z', 106, 1, 1],
  ['2026-10-07T22:05:00Z', 103, 1, 1], ['2026-10-08T13:00:00Z', 100, 1, 1], ['2026-10-08T13:05:00Z', 104, 1, -1]];

test('naked TPO POCs by hand: complete windows newest first, touched by a later trade at the price; the windows checked are stated', () => {
  const tape = tapeOf(NK), bars = barsOf({ kind: 'time', seconds: 60 }, tape, S0), o = { session: 'eth', exchange: 'CME', sessionOpenUs: open, periodMinutes: 30, tape, barSeconds: 60 };
  // The current ETH session is never complete. S2's POC 105 is never traded again; S1's POC 100 trades again at 10-08 13:00 (bar 9).
  // A third window (10-05) ends at S1's open, before the loaded data: not checked, stated.
  const r = tpoNakedPocs(bars, { ...o, max: 5 });
  assert.deepEqual(r.levels.map(l => [l.label, l.tick, l.endUs, l.touchedAt, l.partial]), [['2026-10-07', 105, us('2026-10-07T22:00:00Z'), null, false], ['2026-10-06', 100, us('2026-10-06T22:00:00Z'), 9, false]]);
  assert.ok(r.notes.some(n => n.text === 'naked TPO POCs: only 2 of 5 window(s) checked — the loaded data does not reach earlier ones (load more history days)'));
  assert.deepEqual(tpoNakedPocs(bars, { ...o, max: 1 }).levels.map(l => l.tick), [105]);
  // The same on 5-minute bars (13:00 is bar 9 there too: one trade per 5-minute bucket).
  const b5 = barsOf({ kind: 'time', seconds: 300 }, tape, S0);
  assert.deepEqual(tpoNakedPocs(b5, { ...o, barSeconds: 300, max: 5 }).levels.map(l => [l.tick, l.touchedAt]), [[105, null], [100, 9]]);
});

test('naked TPO POC of an RTH window: complete after the close, and a post-close trade at the price touches it', () => {
  // 10-07 RTH 13:30Z–20:00Z: 13:00Z 299 (overnight), 14:00Z 300 (B), 14:35Z 300 (C), 19:59Z 301 (M) → POC 300 (2 TPOs).
  // 20:30Z (15:30 CDT, after the close, same trading date) 300 → the first trade at 300 from the close on: bar 4.
  const tape = tapeOf([['2026-10-07T13:00:00Z', 299, 1, 1], ['2026-10-07T14:00:00Z', 300, 1, 1], ['2026-10-07T14:35:00Z', 300, 1, -1], ['2026-10-07T19:59:00Z', 301, 1, 1], ['2026-10-07T20:30:00Z', 300, 1, 1]]);
  const bars = barsOf({ kind: 'time', seconds: 60 }, tape, us('2026-10-06T22:00:00Z'));
  const r = tpoNakedPocs(bars, { session: 'rth', exchange: 'CME', sessionOpenUs: open, periodMinutes: 30, tape, barSeconds: 60, max: 3 });
  assert.deepEqual(r.levels.map(l => [l.label, l.tick, l.endUs, l.touchedAt]), [['2026-10-07', 300, us('2026-10-07T20:00:00Z'), 4]]);
});

test('split-column scrolling by hand: the offset counts newer columns hidden; both markers keep a cell; clamped', () => {
  // 20 columns of 7 px in 70 px → 10 fit.
  assert.deepEqual(tpoSplitWindow(20, 7, 70, 0), { from: 11, count: 9, hidden: 11, later: 0, offset: 0 });
  // 3 back: 10 − 1 (newer marker) = 9 cells, 17 columns left of them → 8 shown after the earlier marker: from 20 − 3 − 8 = 9.
  assert.deepEqual(tpoSplitWindow(20, 7, 70, 3), { from: 9, count: 8, hidden: 9, later: 3, offset: 3 });
  // At most 20 − (10 − 1) = 11 back: the first 9 columns with the newer marker only.
  assert.deepEqual(tpoSplitWindow(20, 7, 70, 100), { from: 0, count: 9, hidden: 0, later: 11, offset: 11 });
  assert.deepEqual(tpoSplitWindow(20, 7, 70, -2), tpoSplitWindow(20, 7, 70, 0));
  assert.deepEqual(tpoSplitWindow(8, 7, 70, 5), { from: 0, count: 8, hidden: 0, later: 0, offset: 0 }); // all fit: no scrolling
});

test('the chart: wheel over the split columns scrolls them (clamped, back at once), markers hovered; custom-window label; IB, ledges and naked lines drawn and inspected', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  // 40 one-minute periods from the 17:00 CDT open (22:00Z), one trade each at 100 + k.
  const trades = Array.from({ length: 40 }, (_, k) => [new Date(S0 / 1000 + k * 60e3 + 1000).toISOString(), 100 + (k % 7), 1, 1]);
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape: tapeOf(trades), ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width: 130 }], tpo: { ...defaultTpoSettings(), periodMinutes: 1, layout: 'split' } }, { requestHistory: async () => [], onConfig() {} });
  c.setStore(store); c.frame();
  try {
    const col = c.layout.profiles[0], wheel = deltaY => { c.wheel({ offsetX: col.x + 40, offsetY: 60, deltaY, ctrlKey: false, shiftKey: false, preventDefault() {} }); c.frame(); };
    // Letters 7 px in 130 − 6 = 124 px → 17 fit; 40 columns: the newest 16 after the ‹24 marker.
    assert.deepEqual(c.tpoSplitView(), { from: 24, count: 16, hidden: 24, later: 0, columns: 40, offset: 0 });
    const spacing = c.view.spacing;
    wheel(-100); // away from you: one earlier
    assert.deepEqual(c.tpoSplitView(), { from: 24, count: 15, hidden: 24, later: 1, columns: 40, offset: 1 });
    assert.equal(c.view.spacing, spacing); // the chart did not zoom
    for (let i = 0; i < 50; i++) wheel(-100); // clamped at 40 − 16 = 24
    assert.deepEqual(c.tpoSplitView(), { from: 0, count: 16, hidden: 0, later: 24, columns: 40, offset: 24 });
    wheel(100); // toward you: one newer, at once
    assert.deepEqual(c.tpoSplitView(), { from: 2, count: 15, hidden: 2, later: 23, columns: 40, offset: 23 });
    // Hover the newer marker (right of the shown columns): periods 18 … 40 (R … n, cycle 1) scrolled out of view.
    const sg = JSON.parse(c.canvas.dataset.tpo).split;
    c.hover = { x: sg.x0 + sg.count * sg.cell + 2, y: c.y(102) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /^23 newer period\(s\) scrolled out of view \(R 17:17–17:18 … n 17:39–17:40\): scroll toward you/);
    // Custom-window label.
    c.setConfig({ tpo: { ...c.config.tpo, session: 'custom', windowFrom: '17:00', windowTo: '17:30', layout: 'combined' } }); c.frame();
    assert.match(c.tpoLabel(), /^TPO 1m 17:00–17:30 /);
    assert.equal(JSON.parse(c.canvas.dataset.tpo).window.startUs, S0);
    // IB of 2 one-minute periods: period k trades 100 + k % 7 → A 100, B 101 → IB 100–101 (1 tick); the data runs past B → completed.
    c.setConfig({ tpo: { ...c.config.tpo, session: 'eth', ib: true, ibPeriods: 2, levels: true, ledgeMin: 2 } }); c.frame();
    const info = JSON.parse(c.canvas.dataset.tpo);
    assert.deepEqual(info.ib, { high: 101, low: 100, range: 1, status: 'completed', periods: 2 });
    // 40 periods over 100–106 (k % 7): 100–104 get 6 TPOs (k ≤ 39 → 6 each for residues 0–4), 105 and 106 get 5 → 100–104 is a
    // ledge (equal 6s) with a drop above (5); the high 106 (5 TPOs) and low 100 (6) are poor.
    assert.deepEqual([info.levels.ledges, info.levels.high, info.levels.low], [[[100, 104, 6, 'above']], 'poor', 'poor']);
    c.hover = { x: col.x + 20, y: c.y(100) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, / · ledge \(6 TPOs, drop above\) · in IB</);
  } finally { c.dispose(); }
});

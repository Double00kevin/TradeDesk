// Initial Balance (PROJECT F09.06; src/desk/ib.ts and the chart's IB study): the high, low and range of a configurable
// opening window anchored explicitly to the RTH or ETH open, with developing / completed / incomplete status, window
// boundaries placed by trade time (a boundary-spanning history bar left out, never guessed), coverage notes, saved
// settings and no future data. Expected values are worked by hand in the comments and re-derived from the raw trades.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { computeIb, ibDigest, ibWindow, readIbSettings, defaultIbSettings } = await import('../src/desk/ib.ts');
const { studySettings, applyStudyForm, studyFormProblems, STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
// CME trading day 2026-10-07 (CDT, UTC−5): ETH opens 2026-10-06 22:00 UTC (17:00), RTH 13:30–20:00 UTC (08:30–15:00).
const ETH = us('2026-10-06T22:00:00Z'), RTH = us('2026-10-07T13:30:00Z');
// Trades (UTC; tick). RTH 60-minute window [13:30, 14:30):
//   13:29:50 @200 (before the window) · 13:30:05 @205 · 13:45:00 @210 (high) · 14:10:00 @198 (low) · 14:29:59 @207
//   14:30:00 @220 (at the window end: outside, the end is exclusive) · 14:31:00 @195 (after)
const T = [['2026-10-07T13:29:50Z', 200], ['2026-10-07T13:30:05Z', 205], ['2026-10-07T13:45:00Z', 210], ['2026-10-07T14:10:00Z', 198],
  ['2026-10-07T14:29:59Z', 207], ['2026-10-07T14:30:00Z', 220], ['2026-10-07T14:31:00Z', 195]];
const tapeOf = (trades = T) => { const t = new Tape(4); trades.forEach(([iso, tick], i) => t.push(us(iso), tick, 1 + i, i % 2 ? 1 : -1, 0)); return t; };
const barsOf = (spec, tape) => { const b = new BarBuilder(spec, ETH); b.update(tape); return b.bars; };
const ib = (bars, tape, o = {}) => ibDigest(computeIb(bars, { exchange: 'CME', anchor: 'rth', minutes: 60, tape, ...o }));
/** Independent: extremes of the trades inside [w0, w1) that are in the data (at or before `upTo`). */
function independent(trades, w0, w1, upTo = Infinity) {
  const inside = trades.map(([iso, k]) => [us(iso), k]).filter(([t]) => t >= w0 && t < w1 && t <= upTo);
  const hi = inside.reduce((a, b) => b[1] > a[1] ? b : a), lo = inside.reduce((a, b) => b[1] < a[1] ? b : a);
  return { high: hi[1], highUs: hi[0], low: lo[1], lowUs: lo[0], range: hi[1] - lo[1], minutes: new Set(inside.map(([t]) => Math.floor((t - w0) / MIN))).size };
}

test('RTH 60-minute Initial Balance: completed; prices only inside [open, open + 60 min); same result for any bar type', () => {
  const tape = tapeOf(), d = ib(barsOf({ kind: 'time', seconds: 60 }, tape), tape);
  const x = independent(T, RTH, RTH + 60 * MIN);
  assert.deepEqual([x.high, x.low, x.range], [210, 198, 12]);
  assert.equal(d.status, 'completed'); assert.equal(d.startUs, RTH); assert.equal(d.endUs, RTH + 60 * MIN);
  assert.deepEqual([d.high, d.highUs, d.low, d.lowUs, d.range], [x.high, x.highUs, x.low, x.lowUs, x.range]); // 200 (before) and 220 (at the end) are outside
  // Minutes with a trade: 13:30, 13:45, 14:10, 14:29 → 56 of 60 without one (information only).
  assert.equal(x.minutes, 4); assert.equal(d.emptyMinutes, 56); assert.equal(d.minutesSoFar, 60);
  assert.deepEqual(d.notes, ['info: 56 of 60 minute(s) of the window have no trade (no trades recorded or loaded there)']);
  // Tick bars (3 trades: two cross the window boundaries), 5-minute bars, 60-minute bars (13:00–14:00 crosses the open): trades placed by their own times.
  for (const spec of [{ kind: 'tick', count: 3 }, { kind: 'time', seconds: 300 }, { kind: 'time', seconds: 3600 }, { kind: 'range', ticks: 4 }]) {
    const bars = barsOf(spec, tape);
    assert.deepEqual(ib(bars, tape), d, JSON.stringify(spec)); // coverage from the first loaded trade (13:29:50), not a bucket start
  }
});

test('developing while the data ends inside the window; no future data: each prefix gives the extremes of its own trades', () => {
  const full = tapeOf();
  for (let n = 2; n <= T.length; n++) {
    const tape = tapeOf(T.slice(0, n)), d = ib(barsOf({ kind: 'time', seconds: 60 }, tape), tape), upTo = us(T[n - 1][0]);
    const x = independent(T, RTH, RTH + 60 * MIN, upTo);
    assert.deepEqual([d.high, d.low, d.range], [x.high, x.low, x.range], 'prefix ' + n);
    // Completed only once a trade at or after the window end (14:30:00) is in the data.
    assert.equal(d.status, upTo >= RTH + 60 * MIN ? 'completed' : 'developing', 'prefix ' + n);
  }
  const tape = tapeOf(T.slice(0, 4)), d = ib(barsOf({ kind: 'time', seconds: 60 }, tape), tape); // newest data 14:10:00
  assert.equal(d.status, 'developing'); assert.equal(d.minutesSoFar, 41); assert.equal(d.emptyMinutes, 38); // 13:30–14:10 is 41 minutes; 3 with trades
  assert.deepEqual(d.notes, ['info: the window is still developing: the newest data (14:10) is before its end (14:30)', 'info: 38 of 41 minute(s) of the window so far have no trade (no trades recorded or loaded there)']);
  void full;
});

test('incomplete: loaded data starting after the window start; the RTH window of the previous trading day before today\'s RTH open', () => {
  // Data from 2026-10-06 13:35 UTC: that day's RTH window 13:30–14:30 starts before it. Newest data 2026-10-07 01:00 UTC is in
  // trading day 10-07's overnight, before its RTH open → the newest RTH window that has begun is 10-06's.
  const trades = [['2026-10-06T13:35:00Z', 300], ['2026-10-06T14:00:00Z', 305], ['2026-10-06T14:40:00Z', 290], ['2026-10-07T01:00:00Z', 310]];
  const tape = tapeOf(trades), bars = barsOf({ kind: 'time', seconds: 60 }, tape), W0 = us('2026-10-06T13:30:00Z');
  const d = ib(bars, tape);
  assert.equal(d.startUs, W0); assert.equal(d.status, 'incomplete');
  assert.deepEqual([d.high, d.low, d.range], [305, 300, 5]); // 290 (14:40) and 310 (overnight) are outside
  // Minutes before the data start are not loaded (the warning); after it, 53 of the 55 minutes 13:35–14:29 have no trade.
  assert.deepEqual(d.notes, ['warn: the loaded data starts at 13:35 (first loaded trade), after the window start 13:30: the opening range may be missing prices (incomplete)',
    'info: 53 of 55 minute(s) of the window after the data start have no trade (no trades recorded or loaded there)']);
  // The same data with loading starting before the window: completed.
  assert.equal(ib(bars, tape, { loadedFromUs: us('2026-10-06T13:00:00Z') }).status, 'completed');
  // Window helper: before the RTH open → previous trading day; after it → today; ETH → the session open.
  assert.deepEqual(ibWindow('CME', 'rth', 60, us('2026-10-07T01:00:00Z')), { startUs: W0, endUs: W0 + 60 * MIN, cut: false });
  assert.deepEqual(ibWindow('CME', 'rth', 60, RTH + 1), { startUs: RTH, endUs: RTH + 60 * MIN, cut: false });
  assert.deepEqual(ibWindow('CME', 'eth', 30, us('2026-10-07T01:00:00Z')), { startUs: ETH, endUs: ETH + 30 * MIN, cut: false });
});

test('ETH anchor and DST: the window starts at the session open in the exchange\'s own time (CDT and CST)', () => {
  // ETH 30-minute window from 2026-10-06 22:00 UTC (17:00 CDT): 22:00:30 @100, 22:29:59 @104, 22:30:00 @90 (outside), 23:00 @95.
  const trades = [['2026-10-06T21:59:59Z', 120], ['2026-10-06T22:00:30Z', 100], ['2026-10-06T22:29:59Z', 104], ['2026-10-06T22:30:00Z', 90], ['2026-10-06T23:00:00Z', 95]];
  const tape = tapeOf(trades), d = ib(barsOf({ kind: 'time', seconds: 60 }, tape), tape, { anchor: 'eth', minutes: 30 });
  assert.deepEqual([d.startUs, d.endUs, d.status, d.high, d.low, d.range], [ETH, ETH + 30 * MIN, 'completed', 104, 100, 4]); // 21:59:59 belongs to the previous session
  // After the DST change (2026-11-01): trading day 2026-11-03 opens 2026-11-02 23:00 UTC (17:00 CST); RTH 14:30 UTC (08:30 CST).
  assert.deepEqual(ibWindow('CME', 'eth', 60, us('2026-11-03T02:00:00Z')).startUs, us('2026-11-02T23:00:00Z'));
  assert.deepEqual(ibWindow('CME', 'rth', 60, us('2026-11-03T15:00:00Z')).startUs, us('2026-11-03T14:30:00Z'));
  // An RTH window longer than regular hours would be cut at the close (COMEX regular hours 07:20–12:30 CT = 310 minutes; 240 fits).
  assert.equal(ibWindow('COMEX', 'rth', 240, us('2026-10-07T15:00:00Z')).cut, false);
});

test('history bars: inside the window their source high/low count; a bar spanning a window boundary is left out and the IB is incomplete', () => {
  // Minute rows (price 25.00 = tick 100): 13:30 (h 25.50, l 25.00), 14:00 (h 26.00, l 25.25), 14:45 (after).
  const row = (iso, h, l, prof) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, l, h, l, h, 5, 2, 2, 3, null, null, '', prof];
  const H = [row('2026-10-07T13:30:00Z', 25.5, 25, [[25, 0, 2, 1]]), row('2026-10-07T14:00:00Z', 26, 25.25, null), row('2026-10-07T14:45:00Z', 27, 24, [[24, 0, 3, 2]])];
  const one = historyBars(H, 0.25, 60, ETH), d = ib(one, null); // coverage from the first source row: 13:30, the window start
  // 1-minute bars: high 104 (26.00, from a row without a profile: its traded high is still a source price), low 100.
  assert.deepEqual([d.status, d.high, d.low, d.range], ['completed', 104, 100, 4]);
  // Occurrence: only the source minute is known (no exact time is claimed).
  assert.deepEqual([d.highUs, d.lowUs], [null, null]);
  assert.deepEqual(d.highAt, { kind: 'interval', fromUs: us('2026-10-07T14:00:00Z'), toUs: us('2026-10-07T14:01:00Z'), source: 'history row' });
  assert.deepEqual(d.lowAt, { kind: 'interval', fromUs: us('2026-10-07T13:30:00Z'), toUs: us('2026-10-07T13:31:00Z'), source: 'history row' });
  assert.deepEqual([d.loadedFromUs, d.loadedFrom], [RTH, 'history row']);
  // 45-minute bars aligned to the 22:00 open: buckets 13:00–13:45 · 13:45–14:30 · 14:30–15:15. The 13:00 bucket holds only
  // the 13:30 source row: its data lies inside the window (judged by the source rows, not the 13:00 bucket start) → used.
  const fortyFive = historyBars(H, 0.25, 2700, ETH); assert.deepEqual(fortyFive.map(b => (b.start - ETH) / MIN), [900, 945, 990]);
  const e = ib(fortyFive, null);
  assert.deepEqual([e.status, e.high, e.low], ['completed', 104, 100]);
  // A bucket whose source rows really span the window start (13:20 and 13:40 in 13:00–13:45) cannot be split: left out,
  // incomplete, the 13:20/13:40 prices are not guessed into or out of the window.
  const H2 = [row('2026-10-07T13:20:00Z', 27, 27, null), row('2026-10-07T13:40:00Z', 25.5, 25, [[25, 0, 2, 1]]), ...H.slice(1)];
  const f = ib(historyBars(H2, 0.25, 2700, ETH), null);
  assert.deepEqual([f.status, f.high, f.low], ['incomplete', 104, 101]);
  assert.ok(f.notes.includes('warn: 1 history bar(s) span a window boundary and are left out (no times inside them to split by), e.g. 13:20: incomplete — choose a chart bar size that fits the window'), JSON.stringify(f.notes));
});

test('saved Initial Balance settings: read back safely; the chart settings form clamps and keeps the anchor choice', () => {
  assert.deepEqual(readIbSettings(undefined), { settings: defaultIbSettings(), problems: [] });
  assert.deepEqual(readIbSettings({ session: 'eth', minutes: 30, extend: false, color: '#29b6f6' }).settings, { session: 'eth', minutes: 30, extend: false, color: '#29b6f6', extensions: false, multiples: '1, 2' });
  const bad = readIbSettings({ session: 'globex', minutes: 0 });
  assert.deepEqual(bad.settings, defaultIbSettings());
  assert.deepEqual(bad.problems, ['unknown Initial Balance session "globex": RTH used', 'Initial Balance window must be a whole number of minutes 1–240: 60 used']);
  assert.deepEqual(studySettings('ib', { session: 'eth', minutes: 500, extend: true, color: '' }), { session: 'eth', minutes: 240, extend: true, color: '', extensions: false, multiples: '1, 2' });
  assert.deepEqual(studySettings('ib', { session: 'x', minutes: '', extend: false, color: '' }), { session: 'rth', minutes: 60, extend: false, color: '', extensions: false, multiples: '1, 2' });
  // The Studies dialog's save path (found by the container UI check: with the key 'anchor' the chart's anchor-time rule
  // rejected "eth" and silently kept RTH). ETH must be kept, with no problem reported.
  assert.deepEqual(applyStudyForm('ib', { session: 'rth', minutes: 60, extend: true, color: '' }, { session: 'eth', minutes: 30, extend: true, color: '' }, 'CME'), { session: 'eth', minutes: 30, extend: true, color: '', extensions: false, multiples: '1, 2' });
  assert.deepEqual(studyFormProblems('ib', { session: 'eth', minutes: 30 }, 'CME'), []);
  assert.equal(STUDY_DEFS.ib.describe(STUDY_DEFS.ib.defaults), 'IB RTH 60m');
});

test('the chart\'s Initial Balance study: drawn from the chart\'s data with status, notes and saved settings', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const make = (trades, studies) => {
    const store = new MarketStore('sim|CME:ESZ6');
    Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: ETH, tape: tapeOf(trades), ready: true, version: 1 });
    const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
    const saved = [], c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 230, tickPx: 10 }, studies }, { requestHistory: async () => [], onConfig: x => saved.push(x) });
    const texts = []; const base = c.ctx;
    c.ctx = new Proxy(base, { get: (t, k) => k === 'fillText' ? s => texts.push(String(s)) : k === 'measureText' ? () => ({ width: 7 }) : t[k], set: (t, k, v) => { t[k] = v; return true; } });
    c.setStore(store); c.frame(); return { c, texts, saved };
  };
  const st = (id, settings) => ({ id, type: 'ib', enabled: true, settings });
  const { c, texts, saved } = make(T, [st('ib-1', { session: 'rth', minutes: 60, extend: true, color: '' })]);
  try {
    const info = JSON.parse(c.canvas.dataset.ib_ib_1);
    assert.deepEqual([info.status, info.high, info.low, info.range, info.startUs], ['completed', 210, 198, 12, RTH]);
    assert.deepEqual(info.problems, []);
    // Label (exchange time; price precision of the instrument): high 52.50, low 49.50, range 3.00 points = 12 ticks.
    assert.ok(texts.includes('IBH 52.50  ·  IB RTH 60m 3.00 (12t) completed ⓘ1'), texts.join(' | '));
    assert.ok(texts.includes('IBL 49.50'));
    assert.deepEqual(c.ibInfo().map(x => x.result.status), ['completed']);
    // Settings changed (saved with the chart): ETH 30 minutes → the 17:00 CT session-open window; this data starts at 08:29 CT,
    // after it: incomplete, no price (nothing guessed).
    texts.length = 0; c.setConfig({ studies: [st('ib-1', { session: 'eth', minutes: 30, extend: true, color: '' })] }); c.frame();
    const eth = JSON.parse(c.canvas.dataset.ib_ib_1);
    assert.equal(eth.startUs, ETH); assert.equal(eth.high, null); assert.equal(eth.status, 'incomplete');
    assert.deepEqual(eth.notes, ['warn: the loaded data starts at 08:29 (first loaded trade), after the window start 17:00: the opening range may be missing prices (incomplete)', 'warn: no trade inside the window in the loaded data']);
    assert.deepEqual(saved.at(-1).studies[0].settings, { session: 'eth', minutes: 30, extend: true, color: '' });
    // A malformed saved setting is reported with the result, never guessed into another window.
    c.setConfig({ studies: [st('ib-1', { session: 'overnight', minutes: 60 })] }); c.frame();
    const bad = JSON.parse(c.canvas.dataset.ib_ib_1);
    assert.deepEqual(bad.problems, ['unknown Initial Balance session "overnight": RTH used']); assert.equal(bad.startUs, RTH);
  } finally { c.dispose(); }
  // Developing (data ends at 14:10) and incomplete (data starts at 13:45) on the chart's label.
  const dev = make(T.slice(0, 4), [st('ib-2', { session: 'rth', minutes: 60 })]);
  try { assert.ok(dev.texts.some(s => /^IBH 52\.50 {2}· {2}IB RTH 60m 3\.00 \(12t\) developing ⓘ2$/.test(s)), dev.texts.join(' | ')); } finally { dev.c.dispose(); }
  const inc = make(T.slice(2), [st('ib-3', { session: 'rth', minutes: 60 })]);
  try {
    const x = JSON.parse(inc.c.canvas.dataset.ib_ib_3);
    assert.deepEqual([x.status, x.high, x.low], ['incomplete', 210, 198]);
    assert.ok(inc.texts.some(s => s.includes('⚠ incomplete')));
  } finally { inc.c.dispose(); }
});

test('coverage origin is the first loaded observation, not a rounded chart bucket; history extremes carry a source interval, never an invented time (GPT review, line 8835)', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const chartOn = (tape, seconds) => {
    const store = new MarketStore('sim|CME:ESZ6');
    Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: ETH, tape, ready: true, version: 1 });
    const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
    const c = new Chart(root, { ...defaultChartConfig(), spec: { kind: 'time', seconds }, historyDays: 0, panes: [], autoScale: false, scaleView: { top: 120, tickPx: 12 }, studies: [{ id: 'ib-x', type: 'ib', enabled: true, settings: { session: 'rth', minutes: 60, extend: true, color: '' } }] }, { requestHistory: async () => [], onConfig() {} });
    c.setStore(store); c.frame(); return c;
  };
  const tapeAt = list => { const t = new Tape(4); for (const [dt, tick] of list) t.push(RTH + dt, tick, 1, 1, 0); return t; };
  // 1. GPT's tape: first trade 08:35 CT (5 minutes after the 08:30 open), 09:10 @110, exactly 09:30 @99 (outside: the end is exclusive).
  for (const [label, list, status] of [['data from 08:35', [[5 * MIN, 100], [40 * MIN, 110], [60 * MIN, 99]], 'incomplete'], ['data from 08:20 (before the open)', [[-10 * MIN, 120], [5 * MIN, 100], [40 * MIN, 110], [60 * MIN, 99]], 'completed']]) {
    const t = tapeAt(list), m = chartOn(t, 60), h = chartOn(t, 3600);
    try {
      if (label.startsWith('data from 08:35')) assert.equal(h.bars[0].start, RTH - 30 * MIN, 'the 60-minute bucket starts at 08:00 — not evidence of loading from 08:00');
      const a = ibDigest(m.ibInfo()[0].result), b = ibDigest(h.ibInfo()[0].result);
      assert.deepEqual([a.status, b.status], [status, status], label + ': the same status on the 1-minute and the 60-minute chart');
      assert.deepEqual([a.high, a.low, a.range, a.loadedFromUs, a.loadedFrom], [110, 100, 10, RTH + list[0][0], 'trade'], label);
      assert.deepEqual(b, a, label + ': 60-minute chart = 1-minute chart (bar-independent)');
      assert.deepEqual([a.highAt, a.lowAt], [{ kind: 'exact', us: RTH + 40 * MIN }, { kind: 'exact', us: RTH + 5 * MIN }]);
      if (status === 'incomplete') assert.equal(a.notes[0], 'warn: the loaded data starts at 08:35 (first loaded trade), after the window start 08:30: the opening range may be missing prices (incomplete)');
      else assert.ok(!a.notes.some(n => /loaded data starts/.test(n)));
    } finally { m.dispose(); h.dispose(); }
  }
  // The same through history rows: a 60-minute history bar from 08:00 whose first source row starts 08:35 does not cover the open.
  const row = (dt, o, hi, lo, c) => ['BAR', 1, 'CME:ESZ6', 'minute', RTH + dt, RTH + dt + MIN, o, hi, lo, c, 5, 2, 2, 3, null, null, '', null];
  const late = historyBars([row(5 * MIN, 25, 25, 25, 25), row(40 * MIN, 27.5, 27.5, 27.5, 27.5), row(70 * MIN, 25, 25, 25, 25)], 0.25, 3600, ETH);
  assert.equal(late[0].start, RTH - 30 * MIN); assert.equal(late[0].sourceStart, RTH + 5 * MIN);
  const lh = ib(late, null);
  assert.deepEqual([lh.status, lh.loadedFromUs, lh.loadedFrom], ['incomplete', RTH + 5 * MIN, 'history row']);
  assert.equal(lh.notes[0], 'warn: the loaded data starts at 13:35 (first loaded history row), after the window start 13:30: the opening range may be missing prices (incomplete)');
  // 2. GPT's history case: source minutes 08:30, 09:12 (high 27.50 = 110, low 24.75 = 99) and 09:31 CT, as 10-minute history bars.
  const H = [row(0, 25, 25.5, 25, 25.5), row(42 * MIN, 24.75, 27.5, 24.75, 27.5), row(61 * MIN, 28, 28, 28, 28)];
  const ten = historyBars(H, 0.25, 600, ETH), d = ib(ten, null);
  // Independent: the extremes and the row they come from, straight from the raw rows inside [08:30, 09:30).
  const inside = H.filter(r => r[4] >= RTH && r[5] <= RTH + 60 * MIN), hiRow = inside.reduce((a, r) => r[7] > a[7] ? r : a), loRow = inside.reduce((a, r) => r[8] < a[8] ? r : a);
  assert.deepEqual([d.high, d.low], [Math.round(hiRow[7] / 0.25), Math.round(loRow[8] / 0.25)]); assert.deepEqual([d.high, d.low, d.range, d.status], [110, 99, 11, 'completed']);
  assert.deepEqual(d.highAt, { kind: 'interval', fromUs: hiRow[4], toUs: hiRow[5], source: 'history row' }); // 09:12–09:13, not the 09:10 bucket start
  assert.deepEqual(d.lowAt, { kind: 'interval', fromUs: loRow[4], toUs: loRow[5], source: 'history row' });
  assert.deepEqual([d.highUs, d.lowUs], [null, null]);
  assert.ok(d.notes.includes('info: from history, only the source interval is known for the high and low (14:12–14:13 history minute), not the exact time'));
});

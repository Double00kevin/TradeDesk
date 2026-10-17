// Independent review checks for the profile-scopes batch (PROJECT F09.04 / F09.05; src/desk/profiles.ts and the chart's
// "Session volume profiles" study). Expected values come from the documented rules (docs/STUDIES.md#session-volume-
// profiles, the CME session table in src/core/session.mjs, the Zig Zag rule in docs/STUDIES.md) worked by hand in the
// comments, or summed directly from the raw trades — never from the functions under test. They cover what the
// package's own tests do not: more than 50 chosen RTH segments, a typed range and a chosen date across the November DST
// change, swing legs on bars with a real high–low range (and a swing confirmed only inside the forming bar), the exact
// first and last visible bar at fractional scroll positions, and right-edge profiles whose bars are scrolled away.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart, tradingDate } from '../src/core/session.mjs';
import { anchorText } from '../src/core/vwap.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { sessionLevels } = await import('../src/desk/levels.ts');
const { finishProfile } = await import('../src/desk/studies.ts');
const { datesLayout, rangesLayout, swingsLayout, defaultLayoutSettings } = await import('../src/desk/profiles.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
const tapeOf = trades => { const t = new Tape(4); for (const [iso, tick, size, side] of trades) t.push(typeof iso === 'number' ? iso : us(iso), tick, size, side, 0); return t; };
const barsOf = (spec, tape, s0) => { const b = new BarBuilder(spec, s0); b.update(tape); return b.bars; };
const set = x => ({ ...defaultLayoutSettings(), ...x });
const rows = d => [...d.profile.rows].sort((a, b) => b[0] - a[0]);
/** Per-price [sell, buy, unknown] of the raw trades with from ≤ t < to (each trade once), highest price first. */
const rawRows = (trades, from, to) => { const m = new Map(); for (const [iso, tick, size, side] of trades) { const t = typeof iso === 'number' ? iso : us(iso); if (t < from || t >= to) continue; let r = m.get(tick); if (!r) m.set(tick, r = [0, 0, 0]); r[side < 0 ? 0 : side > 0 ? 1 : 2] += size; } return [...m].sort((a, b) => b[0] - a[0]); };
const total = rs => rs.reduce((s, [, r]) => s + r[0] + r[1] + r[2], 0);

test('chosen dates with the RTH split: 20 dates are 60 segments — the newest 50 are used and the cut is stated, never silent', () => {
  // 20 weekday trading dates 2026-09-21 … 2026-10-16 (CDT, UTC−5). Per trading date D, one trade in each RTH-split segment:
  // overnight 18:00 CT on the calendar day before (23:00Z), regular hours 10:00 CT (15:00Z), post-close 15:30 CT (20:30Z).
  const dates = [], d0 = Date.UTC(2026, 8, 21);
  for (let i = 0; dates.length < 20; i++) { const x = new Date(d0 + i * 864e5); if (x.getUTCDay() % 6) dates.push(x.toISOString().slice(0, 10)); }
  assert.deepEqual([dates[0], dates[3], dates[19]], ['2026-09-21', '2026-09-24', '2026-10-16']);
  const prevDay = d => new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
  const trades = dates.flatMap((d, k) => [[prevDay(d) + 'T23:00:00Z', 1000 + 3 * k, 1 + 3 * k, -1], [d + 'T15:00:00Z', 1001 + 3 * k, 2 + 3 * k, 1], [d + 'T20:30:00Z', 1002 + 3 * k, 3 + 3 * k, 0]]);
  const tape = tapeOf(trades), s0 = us('2026-09-20T22:00:00Z'), bars = barsOf({ kind: 'time', seconds: 60 }, tape, s0);
  const ss = sessionLevels(bars, { segmentOf: u => segmentStart('CME', u / 1000, 'rth'), keyUs: 1000, tape, loadedFromUs: s0, developing: false }).sessions;
  assert.equal(ss.length, 60);
  const label = u => 'L' + u, dateOf = u => tradingDate('CME', u / 1000);
  // Segments oldest first: 60 − 50 = 10 dropped = dates 0–2 (9 segments) and date 3's overnight segment, so the newest 50
  // start at date 3's regular-hours open, 2026-09-24 08:30 CT = 13:30Z.
  const each = datesLayout(ss, set({ layout: 'dates', dates: dates.join(',') }), dateOf, label);
  assert.equal(each.profiles.length, 50);
  assert.equal(each.profiles[0].startUs, us('2026-09-24T13:30:00Z'));
  assert.ok(each.notes.some(n => n.level === 'warn' && n.text === 'dates: 60 sessions chosen (with the RTH split a date has up to three): only the newest 50 are used, from L' + us('2026-09-24T13:30:00Z')), each.notes.map(n => n.text).join('\n'));
  // Combined: one composite of those 50 segments = the raw trades from 2026-09-24 13:30Z on.
  const want = rawRows(trades, us('2026-09-24T13:30:00Z'), Infinity), one = datesLayout(ss, set({ layout: 'dates', dates: dates.join(','), combine: true }), dateOf, label).profiles;
  assert.deepEqual([one.length, one[0].keys.length, rows(one[0]), one[0].profile.total], [1, 50, want, total(want)]);
  // One date combined = its whole trading day (17:00 CT the day before → 17:00 CT): 2026-10-07 is k = 12 → ticks 1036–1038, sizes 37 + 38 + 39.
  const oct7 = datesLayout(ss, set({ layout: 'dates', dates: '2026-10-07', combine: true }), dateOf, label).profiles;
  assert.deepEqual(rows(oct7[0]), [[1038, [0, 0, 39]], [1037, [0, 38, 0]], [1036, [37, 0, 0]]]);
  // At or under 50 no cut is stated.
  assert.ok(!datesLayout(ss, set({ layout: 'dates', dates: dates.slice(-16).join(',') }), dateOf, label).notes.some(n => n.text.includes('only the newest 50')));
});

test('a typed range and a chosen date across the November DST change (CDT → CST) use exchange time at each edge', () => {
  // 2026-11-01 02:00 CDT → 01:00 CST (a Sunday, market closed). Exchange-time edges:
  //   2026-10-30 15:00 CDT = 20:00Z;  2026-11-01 17:00 CST = 23:00Z;  2026-11-01 18:00 CST = 2026-11-02 00:00Z.
  const T = [['2026-10-30T19:59:00Z', 99, 6, 1],   // Fri 14:59 CDT: before the range
    ['2026-10-30T20:59:00Z', 100, 1, -1],            // Fri 15:59 CDT: in
    ['2026-11-01T23:00:00Z', 102, 3, 1],             // Sun 17:00 CST, the reopen: in
    ['2026-11-01T23:59:00Z', 103, 4, -1],            // Sun 17:59 CST: in
    ['2026-11-02T00:00:00Z', 104, 5, 1]];            // Sun 18:00 CST: exactly at the end — out
  // (Had the end been read as CDT, 18:00 would be 23:00Z and the two Sunday trades inside would be lost.)
  const tape = tapeOf(T), s0 = us('2026-10-29T22:00:00Z');
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'time', seconds: 3600 }, { kind: 'tick', count: 2 }, { kind: 'volume', size: 9 }]) {
    const bars = barsOf(spec, tape, s0);
    const r = rangesLayout(bars, set({ layout: 'ranges', ranges: '2026-10-30 15:00 → 2026-11-01 18:00' }), { exchange: 'CME', tape, loadedFromUs: s0, fmt: u => anchorText(u, 'CME') }).profiles;
    assert.deepEqual(rows(r[0]), [[103, [4, 0, 0]], [102, [0, 3, 0]], [100, [1, 0, 0]]], JSON.stringify(spec));
    assert.deepEqual(rows(r[0]), rawRows(T, us('2026-10-30T20:00:00Z'), us('2026-11-02T00:00:00Z')));
    // POC: 103 (4). The range ends inside the loaded data (the 00:00Z trade is later): not developing.
    assert.deepEqual([r[0].profile.poc, r[0].developing, r[0].unsplit], [103, false, 0], JSON.stringify(spec));
    // Chosen trading date 2026-11-02: the session opening Sunday 17:00 CST (23:00Z) → 102 + 103 + 104 = 12; 2026-10-30: the Friday trades.
    const ss = sessionLevels(bars, { segmentOf: u => segmentStart('CME', u / 1000, 'eth'), keyUs: 1000, tape, loadedFromUs: s0, developing: false }).sessions;
    const dl = datesLayout(ss, set({ layout: 'dates', dates: '2026-10-30, 2026-11-02' }), u => tradingDate('CME', u / 1000)).profiles;
    assert.deepEqual(dl.map(d => [d.startUs, d.profile.total]), [[us('2026-10-29T22:00:00Z'), 7], [us('2026-11-01T23:00:00Z'), 12]], JSON.stringify(spec));
  }
});

test('swing legs on bars with a high–low range: legs, POC and volumes by hand; leg sums equal the raw trades of their bars', () => {
  // One-minute bars, two trades each (first sell, then buy; sizes 1, 2, …). Zig Zag reversal 4 ticks (docs/STUDIES.md):
  // min  trades        H    L
  //  0   100×1 102×2  102  100   start
  //  1   104×3 103×4  104  103   104 − 100 = 4 → swing low @0, confirmed at 1; leg up
  //  2   106×5 101×6  106  101   a new high only extends the leg (the 101 is not a reversal)
  //  3   103×7 101×8  103  101   106 − 101 = 5 → swing high @2, confirmed at 3; leg down
  //  4    99×9 100×10 100   99   new low 99
  //  5   102×11 104×12 104 102   104 − 99 = 5 → swing low @4, confirmed at 5; leg up
  //  6   105×13 103×14 105 103   new high 105 (developing)
  // Legs: bars 1–2 (swing @0 → @2), bars 3–4 (@2 → @4), developing bars 5–6.
  //   1–2: 104 sell 3, 103 buy 4, 106 sell 5, 101 buy 6 → total 18, POC 101.
  //   3–4: 103 sell 7, 101 buy 8, 99 sell 9, 100 buy 10 → total 34, POC 100.
  //   5–6: 102 sell 11, 104 buy 12, 105 sell 13, 103 buy 14 → total 50, POC 103.
  const S0 = us('2026-10-05T22:00:00Z'), P = [[100, 102], [104, 103], [106, 101], [103, 101], [99, 100], [102, 104], [105, 103]];
  const T = P.flatMap(([a, b], m) => [[S0 + (m + 1) * MIN, a, 2 * m + 1, -1], [S0 + (m + 1) * MIN + 30e6, b, 2 * m + 2, 1]]);
  const tape = tapeOf(T), bars = barsOf({ kind: 'time', seconds: 60 }, tape, S0);
  assert.equal(bars.length, 7);
  const r = swingsLayout(bars, set({ layout: 'swings', reversal: 4, sessions: 10 }));
  assert.deepEqual(r.profiles.map(d => [d.first, d.last, d.profile.poc, d.profile.total, d.sell, d.buy, d.developing]),
    [[1, 2, 101, 18, 8, 10, false], [3, 4, 100, 34, 16, 18, false], [5, 6, 103, 50, 24, 26, true]]);
  for (const d of r.profiles) {
    const want = rawRows(T, bars[d.first].start, bars[d.last + 1]?.start ?? Infinity);
    assert.deepEqual(rows(d), want);
    const f = finishProfile(new Map(want.map(([t, x]) => [t, [...x]])), total(want), 0.7);
    assert.deepEqual([d.profile.val, d.profile.vah], [f.val, f.vah]);
  }
});

test('swing legs: a swing confirmed only inside the still-forming bar can revert in that bar (documented Zig Zag limit)', () => {
  // Bars 0–2 as above; then minute 3 trades 101 first (106 − 101 = 5: the high @2 is confirmed) and then 107 (a new high:
  // the leg is only extended — the same bar cannot both reverse and extend). Completed bars never revert.
  const S0 = us('2026-10-05T22:00:00Z'), P = [[100, 102], [104, 103], [106, 101]];
  const T = P.flatMap(([a, b], m) => [[S0 + (m + 1) * MIN, a, 1, -1], [S0 + (m + 1) * MIN + 30e6, b, 1, 1]]);
  const live = tapeOf(T), lb = new BarBuilder({ kind: 'time', seconds: 60 }, S0); lb.update(live);
  const legs = () => swingsLayout(lb.bars, set({ layout: 'swings', reversal: 4 })).profiles.map(d => [d.first, d.last, d.developing]);
  live.push(S0 + 4 * MIN, 101, 1, -1, 0); lb.update(live);
  assert.deepEqual(legs(), [[1, 2, false], [3, 3, true]]); // the high @2 confirmed by the forming bar 3
  live.push(S0 + 4 * MIN + 30e6, 107, 1, 1, 0); lb.update(live);
  assert.deepEqual(legs(), [[1, 3, true]]); // bar 3 made a new high: the leg up continues, no completed leg yet
});

/** A chart with one session-profiles study on a simulated store; ctx drawing recorded (as the package's chart tests). */
async function chartWith(settings, trades, s0) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [],
    studies: [{ id: 'vp', type: 'vprofiles', enabled: true, settings: { ...STUDY_DEFS.vprofiles.defaults, ...settings } }] }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: s0, tape: tapeOf(trades), ready: true, version: 1 });
  c.setStore(store); c.frame();
  return c;
}
// Three trading sessions, one trade a minute (the layouts fixture's times): A = bars 0–3, B = 4–6, C = 7–9.
const S0 = us('2026-10-05T22:00:00Z');
const TRADES = [['2026-10-05T22:10:00Z', 100, 5, -1], ['2026-10-05T22:20:00Z', 101, 2, 1], ['2026-10-05T22:30:00Z', 100, 3, 1], ['2026-10-05T23:00:00Z', 102, 10, -1],
  ['2026-10-06T22:05:00Z', 105, 4, 1], ['2026-10-06T22:06:00Z', 106, 4, -1], ['2026-10-07T14:00:00Z', 104, 1, 0],
  ['2026-10-07T22:01:00Z', 103, 2, -1], ['2026-10-08T13:00:00Z', 102, 1, 1], ['2026-10-08T13:01:00Z', 107, 1, 1]];

test('the chart, visible bars: exactly the bars whose centre is inside the plot, at whole and fractional scroll positions', async () => {
  const c = await chartWith({ layout: 'visible' }, TRADES, S0);
  try {
    const n = c.bars.length; assert.equal(n, 10);
    for (const [spacing, right] of [[100, 9], [100, 8.4], [100, 8.6], [130, 5.5], [250, 3.2], [80, 12]]) {
      c.view.spacing = spacing; c.view.rightIndex = right; c.view.follow = false; c.dirty = true; c.frame();
      // Bar i's centre: plot width − (rightIndex − i) × spacing − spacing / 2 (the chart's x axis); inside means 0 ≤ centre ≤ width.
      const W = c.layout.plot.w, inView = [...Array(n).keys()].filter(i => { const x = W - (right - i) * spacing - spacing / 2; return x >= 0 && x <= W; });
      const d = JSON.parse(c.canvas.dataset.vprofiles_vp).profiles[0], tag = spacing + '/' + right;
      assert.deepEqual([d.first, d.last], [inView[0], inView[inView.length - 1]], tag);
      assert.deepEqual(d.rows.map(([lo, , s, b, u]) => [lo, [s, b, u]]), rawRows(TRADES, c.bars[d.first].start, c.bars[d.last + 1]?.start ?? Infinity), tag);
      assert.equal(d.developing, d.last === n - 1, tag);
    }
  } finally { c.dispose(); }
});

test('the chart, right-edge placement: every profile stays at the right edge when its bars are scrolled out of view; at-bar placement does not', async () => {
  for (const placement of ['right', 'end']) {
    const c = await chartWith({ layout: 'multiple', sessions: 3, placement, width: 0.5 }, TRADES, S0);
    try {
      // One bar per plot width: the drawing range is bars 7–9 (session C); sessions A (0–3) and B (4–6) are off-screen.
      const W = c.layout.plot.w; c.view.spacing = W; c.view.rightIndex = 9; c.view.follow = false; c.dirty = true; c.frame();
      const geom = JSON.parse(c.canvas.dataset.vprofiles_vp).geom;
      // At its bars (end placement): only C, its box ending at bar 9's right edge (= the plot's right edge here).
      if (placement === 'end') { assert.deepEqual(geom.map(g => g.i), [2]); assert.ok(Math.abs(geom[0].x1 - W) < 1e-6); continue; }
      // Each box is 0.5 × 40 % of the plot wide, side by side, oldest left, the newest ending at the right edge.
      const w = Math.max(24, W * 0.5 * 0.4);
      assert.deepEqual(geom.map(g => g.i), [0, 1, 2]);
      geom.forEach((g, k) => assert.ok(Math.abs(g.x0 - (W - w * (3 - k))) < 1e-6 && Math.abs(g.x1 - g.x0 - w) < 1e-6, JSON.stringify(g)));
      // Hovering session A's row 100 at the right edge, though its bars are off-screen. A: 100 sell 5 + buy 3, 101 buy 2,
      // 102 sell 10 → POC 102; 70 % of 20 = 14: above 103 + 104 = 0 < below 101 + 100 = 10 → 20 → VA 100–102.
      c.hover = { x: geom[0].x0 + 1, y: c.y(100) }; c.renderOverlay();
      assert.match(c.tooltip.innerHTML, /<b>25\.00<\/b> · VAL · in value area<br>bid 5 · ask 3 · total 8 · Δ -2$/);
    } finally { c.dispose(); }
  }
});

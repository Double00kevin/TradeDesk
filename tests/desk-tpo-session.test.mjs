// TPO session filter (PROJECT F09.06 / F09.08; src/desk/tpo.ts tpoSessionProfile / tpoRthWindow and the chart's TPO
// column): the whole session (ETH, periods from the session open — unchanged) or regular hours only (RTH: the desk's
// exchange session table, periods from the RTH open, trades before the open or from the close on not counted), applied
// to one result that every view uses (combined, split, POC, value area, hover, notes). Windows and expected profiles
// are worked by hand in the comments and re-derived independently from the raw trades.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { sessionStart, rthWindow } from '../src/core/session.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { computeTpo, newestSessionBars, tpoSessionProfile, tpoRthWindow, tpoDigest, tpoValueArea, tpoSplit, tpoSplitDigest, readTpoSettings, defaultTpoSettings, TPO_ALPHABET } = await import('../src/desk/tpo.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
// CME trading day 2026-10-06 (CDT, UTC−5): session opens 2026-10-05 22:00Z (17:00 CT); RTH 08:30–15:00 CT = 13:30Z–20:00Z.
const S0 = us('2026-10-05T22:00:00Z'), OPEN = us('2026-10-06T13:30:00Z'), CLOSE = us('2026-10-06T20:00:00Z');
const FIRST = us('2026-10-06T08:00:00Z'); // the first loaded trade of TRADES (the coverage origin)
//   08:00Z (03:00 CT) @100 overnight · 13:29:59Z @101 one second before the RTH open · 13:30:00Z @102 (A, the first RTH period)
//   13:59:59Z @103 (A) · 14:00:00Z @104 (B) · 19:59:59Z @105 (M: 6 h 29 m 59 s after the open → period 12) · 20:00:00Z @106 (at the
//   close: not RTH) · 20:30Z @107 (after the close)
const TRADES = [['2026-10-06T08:00:00Z', 100], ['2026-10-06T13:29:59Z', 101], ['2026-10-06T13:30:00Z', 102], ['2026-10-06T13:59:59Z', 103],
  ['2026-10-06T14:00:00Z', 104], ['2026-10-06T19:59:59Z', 105], ['2026-10-06T20:00:00Z', 106], ['2026-10-06T20:30:00Z', 107]];
const tapeOf = trades => { const t = new Tape(4); trades.forEach(([iso, tick], i) => t.push(typeof iso === 'number' ? iso : us(iso), tick, 1, i % 2 ? 1 : -1, 0)); return t; };
const barsOf = (spec, tape) => { const b = new BarBuilder(spec, S0); b.update(tape); return b.bars; };
const openOf = u => sessionStart('CME', u / 1000) * 1000;
const profile = (bars, tape, session, extra = {}) => tpoSessionProfile(bars, { session, exchange: 'CME', sessionOpenUs: openOf, periodMinutes: 30, tape, barSeconds: 60, ...extra }); // coverage origin derived (tpoLoadedFrom), as the chart does
const clock = u => new Date(u / 1000 - 5 * 3600e3).toISOString().slice(11, 16); // CDT, for readable notes
/** Independent RTH profile from the raw trades: the window by the rule (newest trade's trading day, or the previous one before its RTH open). */
function independentRth(trades, minutes = 30) {
  const times = trades.map(([iso]) => typeof iso === 'number' ? iso : us(iso)), at = Math.max(...times);
  let [o, c] = rthWindow('CME', at / 1000); if (o * 1000 > at) [o, c] = rthWindow('CME', sessionStart('CME', at / 1000) - 1);
  const per = new Map();
  trades.forEach(([, tick], i) => { const t = times[i]; if (t >= o * 1000 && t < c * 1000) { const k = Math.floor((t - o * 1000) / (minutes * MIN)); (per.get(k) || per.set(k, new Set()).get(k)).add(tick); } });
  const rows = new Map(); for (const k of [...per.keys()].sort((a, b) => a - b)) for (const t of per.get(k)) (rows.get(t) || rows.set(t, []).get(t)).push(k);
  return { open: o * 1000, close: c * 1000, rows: [...rows].sort((a, b) => b[0] - a[0]).map(([t, ks]) => [t, ks.map(k => TPO_ALPHABET[k % 52]).join(''), ks.length]) };
}

test('the RTH window comes from the desk session table: open/close, the previous day before the open, DST, other exchanges', () => {
  // During RTH and after the close: that trading day's 13:30Z–20:00Z.
  for (const at of ['2026-10-06T15:00:00Z', '2026-10-06T21:00:00Z']) assert.deepEqual(tpoRthWindow('CME', us(at)), { startUs: OPEN, endUs: CLOSE, previousDay: false }, at);
  assert.deepEqual(tpoRthWindow('CME', OPEN), { startUs: OPEN, endUs: CLOSE, previousDay: false }); // the open itself
  // Before the RTH open (overnight, and the evening after the next session's 17:00 CT open): the previous trading day's RTH.
  assert.deepEqual(tpoRthWindow('CME', OPEN - 1), { startUs: us('2026-10-05T13:30:00Z'), endUs: us('2026-10-05T20:00:00Z'), previousDay: true });
  assert.deepEqual(tpoRthWindow('CME', us('2026-10-06T23:00:00Z')), { startUs: OPEN, endUs: CLOSE, previousDay: true });
  // CST (after the 2026-11-01 DST change): 08:30–15:00 CT = 14:30Z–21:00Z.
  assert.deepEqual(tpoRthWindow('CME', us('2026-11-10T16:00:00Z')), { startUs: us('2026-11-10T14:30:00Z'), endUs: us('2026-11-10T21:00:00Z'), previousDay: false });
  // NYMEX 08:00–13:30 CT; EUREX 09:00–17:30 Berlin (CEST, UTC+2).
  assert.deepEqual(tpoRthWindow('NYMEX', us('2026-10-06T15:00:00Z')), { startUs: us('2026-10-06T13:00:00Z'), endUs: us('2026-10-06T18:30:00Z'), previousDay: false });
  assert.deepEqual(tpoRthWindow('EUREX', us('2026-10-06T10:00:00Z')), { startUs: us('2026-10-06T07:00:00Z'), endUs: us('2026-10-06T15:30:00Z'), previousDay: false });
});

test('RTH by hand: periods from the RTH open, trades before the open or from the close on not counted; ETH unchanged', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 60 }, tape);
  const { result: r, window: w } = profile(bars, tape, 'rth', { clock });
  assert.deepEqual(w, { session: 'rth', startUs: OPEN, endUs: CLOSE, previousDay: false, complete: true, loadedFromUs: FIRST, loadedFrom: 'trade' });
  const d = tpoDigest(r);
  // 105 M · 104 B · 103 A · 102 A (100, 101, 106, 107 are outside 13:30Z–20:00Z).
  assert.deepEqual(d.rows, [[105, 'M', 1], [104, 'B', 1], [103, 'A', 1], [102, 'A', 1]]);
  assert.deepEqual(d.rows, independentRth(TRADES).rows);
  assert.equal(d.anchorUs, OPEN); assert.deepEqual(d.periods.map(p => [p[0], p[1], p[3]]), [[0, 'A', OPEN], [1, 'B', OPEN + 30 * MIN], [12, 'M', OPEN + 360 * MIN]]);
  assert.deepEqual(d.skipped, [2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
  assert.deepEqual(d.notes, [
    'info: RTH only: 08:30–15:00 (the desk\'s exchange session table; no holiday or early-close calendar); periods from the RTH open; trades before the open or from the close on are not counted',
    'info: 10 of 13 period(s) from the first to the last bar have no bar (no trades recorded or loaded there): their letters are skipped, not reused — C 09:30, D 10:00, E 10:30, F 11:00, G 11:30, H 12:00 …']);
  // POC: every price 1 TPO → nearest the middle (103.5) → 103 (lower on the tie); 70 % of 4 → 2.8: 103 + (104+105 = 2 ≥ 102 = 1) → 3: VAL 103, VAH 105.
  assert.equal(r.poc, 103); assert.deepEqual(['val', 'vah', 'inside', 'total'].map(k => tpoValueArea(r, 70)[k]), [103, 105, 3, 4]);
  assert.deepEqual(tpoSplitDigest(tpoSplit(r)).map(c => [c[1], c[4]]), [['A', 2], ['B', 1], ...'CDEFGHIJKL'.split('').map(l => [l, 'empty']), ['M', 1]]);
  // ETH: exactly the installed rule (newestSessionBars + computeTpo from the session open, latest) — every trade, periods from 17:00 CT.
  const eth = profile(bars, tape, 'eth', { clock });
  const direct = computeTpo(newestSessionBars(bars, openOf).bars, { periodMinutes: 30, anchorUs: S0, tape, barSeconds: 60, dataStartUs: bars[0].start, latest: true, clock });
  assert.deepEqual(tpoDigest(eth.result), tpoDigest(direct));
  assert.deepEqual(eth.window, { session: 'eth', startUs: S0, endUs: null, previousDay: false, complete: false, loadedFromUs: FIRST, loadedFrom: 'trade' });
  assert.deepEqual(tpoDigest(eth.result).rows.map(x => x[0]), [107, 106, 105, 104, 103, 102, 101, 100]);
});

test('every bar type gives the same RTH profile: bars crossing the open or close are split by their trades\' times', () => {
  const tape = tapeOf(TRADES), want = tpoDigest(profile(barsOf({ kind: 'time', seconds: 60 }, tape), tape, 'rth').result);
  // 45-minute bars (anchored at the session open): 13:00–13:45Z crosses the RTH open, 19:45–20:30Z the close. Tick bars of 3 trades too.
  for (const [spec, secs] of [[{ kind: 'time', seconds: 2700 }, 2700], [{ kind: 'tick', count: 3 }, null], [{ kind: 'time', seconds: 3600 }, 3600]]) {
    const bars = barsOf(spec, tape), got = tpoDigest(profile(bars, tape, 'rth', { barSeconds: secs }).result);
    const noBars = d => d.periods.map(p => p.slice(0, 5)); // [k, letter, cycle, start, prices] — how many bars fed a period depends on the bar type
    assert.deepEqual([got.rows, noBars(got), got.notes], [want.rows, noBars(want), want.notes], JSON.stringify(spec));
  }
});

test('the close inside a period: a bar holding trades on both sides of the close counts only the trades before it', () => {
  // 7-minute periods: 390 RTH minutes are not a whole number of periods, so period 55 (19:55–20:02Z) contains the close.
  // Tick bars of 2 trades: [13:30 @102, 13:31 @103] · [19:59:59 @105, 20:01 @108] — the second bar sits inside period 55 but
  // reaches past the close: 105 counts, 108 does not.
  const trades = [['2026-10-06T13:30:00Z', 102], ['2026-10-06T13:31:00Z', 103], ['2026-10-06T19:59:59Z', 105], ['2026-10-06T20:01:00Z', 108]];
  const tape = tapeOf(trades), bars = barsOf({ kind: 'tick', count: 2 }, tape), r = profile(bars, tape, 'rth', { periodMinutes: 7, barSeconds: null }).result;
  assert.deepEqual(tpoDigest(r).rows, [[105, TPO_ALPHABET[55 % 52], 1], [103, 'A', 1], [102, 'A', 1]]);
  assert.deepEqual(tpoDigest(r).rows, independentRth(trades, 7).rows);
  // computeTpo with the window end directly: bars wholly from the close on add nothing and are not reported.
  const H = [['BAR', 1, 'CME:ESZ6', 'minute', us('2026-10-06T19:58:00Z'), us('2026-10-06T19:59:00Z'), 26, 26, 26, 26, 1, 1, 0, 1, null, null, '', [[26, 0, 1, 0]]],
    ['BAR', 1, 'CME:ESZ6', 'minute', us('2026-10-06T20:05:00Z'), us('2026-10-06T20:06:00Z'), 27, 27, 27, 27, 1, 1, 0, 1, null, null, '', [[27, 0, 1, 0]]]];
  const d = tpoDigest(computeTpo(historyBars(H, 0.25, 60, S0), { periodMinutes: 30, anchorUs: OPEN, endUs: CLOSE, barSeconds: 60, openName: 'RTH open', scopeName: 'RTH window', clock }));
  assert.deepEqual([d.rows, d.notes], [[[104, 'M', 1]], ['info: 12 period(s) from the RTH open (08:30) to the first bar (period M 14:30) have no bar (no trades recorded or loaded there)']]);
});

test('history: bars spanning the RTH open or close are left out and reported; unknown price detail stays unknown', () => {
  // Provider minute rows: 13:29Z (before the open) · 13:30Z with profile · 13:31Z 10 contracts WITHOUT profile · 19:59Z · 20:00Z (at the close).
  const row = (iso, price, size, profile) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, price, price, price, price, size, 1, 0, size, null, null, '', profile];
  const H = [row('2026-10-06T13:29:00Z', 25.25, 1, [[25.25, 0, 1, 0]]), row('2026-10-06T13:30:00Z', 25.5, 1, [[25.5, 0, 1, 0]]), row('2026-10-06T13:31:00Z', 25.75, 10, []),
    row('2026-10-06T19:59:00Z', 26, 1, [[26, 0, 1, 0]]), row('2026-10-06T20:00:00Z', 26.25, 1, [[26.25, 0, 1, 0]])];
  // 1-minute bars: each row is inside or outside: 102 A (13:30), 104 M (19:59); 13:31 counts no price (warned, not filled).
  const one = historyBars(H, 0.25, 60, S0), r1 = profile(one, null, 'rth', { clock }).result, d1 = tpoDigest(r1);
  assert.deepEqual(d1.rows, [[104, 'M', 1], [102, 'A', 1]]);
  assert.ok(!d1.notes.some(x => /span two periods/.test(x)), 'rows before the open or from the close on are outside, not "left out"');
  assert.ok(d1.notes.includes('warn: 1 bar(s) had traded volume without price detail (10 of 10 contracts in them have no price): only the prices the source located are counted; the rest are not filled from the bar range'), d1.notes.join('\n'));
  assert.deepEqual(tpoSplit(r1).slice(0, 1).map(c => [c.letter, c.noPrice, c.ticks]), [['A', false, [102]]]);
  // 45-minute buckets (from 17:00 CT): 13:00–13:45Z holds 13:29/13:30/13:31 (spans the open), 19:45–20:30Z holds 19:59/20:00 (spans the
  // close): both left out and reported — never guessed into a period. Nothing is left in the window.
  const coarse = historyBars(H, 0.25, 2700, S0), r45 = profile(coarse, null, 'rth', { barSeconds: 2700, clock }).result;
  assert.deepEqual(tpoDigest(r45).rows, []);
  assert.ok(r45.notes.some(n => n.level === 'warn' && n.text.startsWith('2 bar(s) span two periods (or the RTH open or close) and are left out (no trade times inside them to split by), e.g. 08:00, 14:45')), r45.notes.map(n => n.text).join('\n'));
});

test('before today\'s RTH opens: the previous trading day\'s RTH, complete, with that stated', () => {
  // The same day plus the next session's overnight trades up to 07:00 CT on 10-07.
  const trades = [...TRADES, ['2026-10-06T23:00:00Z', 110], ['2026-10-07T12:00:00Z', 111]];
  const tape = tapeOf(trades), bars = barsOf({ kind: 'time', seconds: 60 }, tape), { result: r, window: w } = profile(bars, tape, 'rth', { clock });
  assert.deepEqual(w, { session: 'rth', startUs: OPEN, endUs: CLOSE, previousDay: true, complete: true, loadedFromUs: FIRST, loadedFrom: 'trade' });
  assert.deepEqual(tpoDigest(r).rows, [[105, 'M', 1], [104, 'B', 1], [103, 'A', 1], [102, 'A', 1]]);
  assert.deepEqual(tpoDigest(r).rows, independentRth(trades).rows);
  assert.match(r.notes[0].text, / — today's RTH has not opened yet: the previous trading day's RTH is shown$/);
  assert.ok(!r.notes.some(n => /may still be in progress/.test(n.text)), 'a finished window is not "in progress"');
  // During RTH the last period may still be in progress.
  const live = TRADES.slice(0, 5), lt = tapeOf(live), lr = profile(barsOf({ kind: 'time', seconds: 60 }, lt), lt, 'rth', { clock });
  assert.deepEqual([lr.window.complete, lr.result.notes.at(-1).text], [false, 'the last period (B 09:00) may still be in progress']);
});

test('no future data: at every trade the RTH and ETH profiles use only trades up to it, built live or from scratch', () => {
  // One trade every 7 minutes from 06:00Z to 22:00Z on 10-06 (overnight, the RTH open, the close, after the close).
  const all = []; for (let t = us('2026-10-06T06:00:00Z'); t <= us('2026-10-06T22:00:00Z'); t += 7 * MIN + 13e6) all.push([t, 1000 + Math.round(8 * Math.sin(t / 3e9))]);
  const tape = new Tape(4), live = new BarBuilder({ kind: 'time', seconds: 300 }, S0), memo = new WeakMap();
  let rthSeen = 0;
  for (let i = 0; i < all.length; i++) {
    tape.push(all[i][0], all[i][1], 1, 1, 0); live.update(tape);
    const upto = all.slice(0, i + 1), fresh = tapeOf(upto), freshBars = barsOf({ kind: 'time', seconds: 300 }, fresh);
    for (const session of ['rth', 'eth']) {
      const a = profile(live.bars, tape, session, { barSeconds: 300, memo }), b = profile(freshBars, fresh, session, { barSeconds: 300 });
      assert.deepEqual([tpoDigest(a.result), a.window, tpoSplitDigest(tpoSplit(a.result))], [tpoDigest(b.result), b.window, tpoSplitDigest(tpoSplit(b.result))], session + ' at trade ' + i);
      if (session === 'rth') { assert.deepEqual(tpoDigest(a.result).rows, independentRth(upto).rows, 'independent at trade ' + i); if (a.result.rows.size && !a.window.previousDay) rthSeen++; }
      assert.ok(a.result.periods.every(p => p.startUs <= all[i][0]), 'no period after the clock');
    }
  }
  assert.ok(rthSeen > 40, 'the RTH window was exercised (' + rthSeen + ')');
});

test('saved session filter: ETH by default, older charts get it silently, anything malformed is reported', () => {
  assert.equal(defaultTpoSettings().session, 'eth');
  assert.deepEqual(readTpoSettings({ periodMinutes: 15, layout: 'split' }), { settings: { ...defaultTpoSettings(), periodMinutes: 15, layout: 'split' }, problems: [] });
  assert.equal(readTpoSettings({ session: 'rth' }).settings.session, 'rth');
  const bad = readTpoSettings({ session: 'regular' });
  assert.equal(bad.settings.session, 'eth'); assert.deepEqual(bad.problems, ['unknown TPO session "regular": ETH (whole session) used']);
});

test('the chart column: RTH applies to the combined and split views, POC, value area, hover, label and notes; saved with the chart', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = tapeOf(TRADES), store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape, ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const saved = [], c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width: 200 }], tpo: { ...defaultTpoSettings(), layout: 'both' } }, { requestHistory: async () => [], onConfig: x => saved.push(x) });
  const texts = [], base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y]) : k === 'measureText' ? () => ({ width: 7 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame();
  try {
    const eth = JSON.parse(c.canvas.dataset.tpo);
    assert.deepEqual(eth.window, { session: 'eth', startUs: S0, endUs: null, previousDay: false, complete: false, loadedFromUs: FIRST, loadedFrom: 'trade' });
    assert.equal(eth.rows.length, 8);
    texts.length = 0; c.setConfig({ tpo: { ...c.config.tpo, session: 'rth' } }); c.frame();
    assert.equal(saved.at(-1).tpo.session, 'rth');
    const rth = JSON.parse(c.canvas.dataset.tpo), want = profile(c.bars, tape, 'rth', { clock: u => c.timeLabel(u, 60) }).result;
    assert.deepEqual(rth.window, { session: 'rth', startUs: OPEN, endUs: CLOSE, previousDay: false, complete: true, loadedFromUs: FIRST, loadedFrom: 'trade' });
    for (const k of ['rows', 'periods', 'skipped', 'notes', 'poc', 'anchorUs']) assert.deepEqual(rth[k], tpoDigest(want)[k], k);
    assert.deepEqual([rth.va.val, rth.va.vah, rth.va.poc, rth.va.total], [103, 105, 103, 4]);
    assert.deepEqual(rth.split.digest, tpoSplitDigest(tpoSplit(want)));
    assert.ok(texts.some(([s]) => s === 'TPO 30m RTH · split + combined · VA 70% ⓘ2'), texts.map(x => x[0]).join(' | '));
    // Hovers name the periods from the RTH open: combined (right) and split (left).
    const col = c.layout.profiles[0], g = c.tpoGeom.split;
    c.hover = { x: col.x + col.w - 10, y: c.y(102) }; c.renderOverlay(); assert.match(c.tooltip.innerHTML, /^<b>25\.50<\/b> · 1 period\(s\)<br>A 08:30$/);
    c.hover = { x: g.x0 + g.cell * 12 + 1, y: c.y(105) }; c.renderOverlay(); assert.match(c.tooltip.innerHTML, /^<b>M 14:30–15:00<\/b> · 1 price\(s\) 26\.25–26\.25<br>26\.25: counted in this period/);
  } finally { c.dispose(); }
});

test('loaded coverage comes from the first loaded trade or history row, not the chart bucket: the same warning on 1-minute and 60-minute charts (GPT review, line 9997)', async () => {
  // GPT's tape: RTH opens 08:30 CT (13:30Z); first loaded trade 08:35 (13:35Z), then 08:50 and 09:05. The 60-minute bucket starts at 08:00.
  // Control: the same tape with a trade loaded at 08:20 (before the open).
  const late = [['2026-10-06T13:35:00Z', 100], ['2026-10-06T13:50:00Z', 101], ['2026-10-06T14:05:00Z', 102]], early = [['2026-10-06T13:20:00Z', 99], ...late];
  const warnLate = 'warn: the loaded data starts inside this RTH window (08:35, after the RTH open 08:30): earlier periods may be missing';
  for (const [trades, warned] of [[late, true], [early, false]]) {
    const tape = tapeOf(trades), seen = [];
    for (const seconds of [60, 3600]) {
      const bars = barsOf({ kind: 'time', seconds }, tape), { result: r, window: w } = profile(bars, tape, 'rth', { barSeconds: seconds, clock }), d = tpoDigest(r);
      if (seconds === 3600) assert.equal(bars[0].start, us('2026-10-06T13:00:00Z'), 'the 60-minute bucket starts before the open');
      // The coverage origin is the first loaded trade's minute at both bar sizes; the numbers are unchanged.
      assert.deepEqual([w.loadedFromUs, w.loadedFrom], [us(trades[0][0]), 'trade'], seconds + 's');
      assert.deepEqual(d.rows, [[102, 'B', 1], [101, 'A', 1], [100, 'A', 1]]);
      assert.deepEqual(['poc', 'val', 'vah'].map(k => k === 'poc' ? r.poc : tpoValueArea(r, 70)[k]), [101, 100, 102]);
      assert.equal(d.notes.includes(warnLate), warned, seconds + 's: ' + d.notes.join(' | '));
      assert.equal(d.notes.filter(n => n.startsWith('warn:')).length, warned ? 1 : 0);
      seen.push(d);
    }
    const same = d => ({ ...d, periods: d.periods.map(p => p.slice(0, 5)) }); // how many bars fed a period depends on the bar size
    assert.deepEqual(same(seen[0]), same(seen[1]), 'the same profile and notes at 1 and 60 minutes');
  }
  // ETH the same way: first loaded trade 17:35 CT after the 17:00 session open, 60-minute bucket from 17:00 — warned at both sizes.
  const ethTape = tapeOf([['2026-10-05T22:35:00Z', 100], ['2026-10-05T23:05:00Z', 101]]);
  for (const seconds of [60, 3600]) {
    const r = profile(barsOf({ kind: 'time', seconds }, ethTape), ethTape, 'eth', { barSeconds: seconds, clock }).result;
    assert.ok(tpoDigest(r).notes.includes('warn: the loaded data starts inside this session (17:35, after the session open 17:00): earlier periods may be missing — the profile starts at period B 17:30'), seconds + 's');
  }
  // History: provider rows from 08:35 as 1-minute and 30-minute history bars (the 30-minute bucket starts exactly at the 08:30 open, so a
  // bucket-based origin would hide the gap) — the coverage origin is the first source row, not the bucket. (A 60-minute history bucket
  // 08:00–09:00 spans the open and is left out and reported, as before.)
  const row = (iso, price) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, price, price, price, price, 1, 1, 0, 1, null, null, '', [[price, 0, 1, 0]]];
  const H = [row('2026-10-06T13:35:00Z', 25), row('2026-10-06T13:50:00Z', 25.25)];
  assert.equal(historyBars(H, 0.25, 1800, S0)[0].start, OPEN);
  for (const seconds of [60, 1800]) {
    const { result: r, window: w } = profile(historyBars(H, 0.25, seconds, S0), null, 'rth', { barSeconds: seconds, clock });
    assert.deepEqual([w.loadedFromUs, w.loadedFrom], [us('2026-10-06T13:35:00Z'), 'history row']);
    assert.ok(tpoDigest(r).notes.includes(warnLate), 'history ' + seconds + 's');
  }
  // Without trade times (tape-built bars, tape not given): the bar's last observation, said to be conservative — never the bucket start.
  // (30-minute bars: the first, 08:30–09:00, holds 08:35 and 08:50; its bucket start equals the open and would hide the gap.)
  const lt = tapeOf(late), r0 = profile(barsOf({ kind: 'time', seconds: 1800 }, lt), null, 'rth', { barSeconds: 1800, clock });
  assert.deepEqual([r0.window.loadedFromUs, r0.window.loadedFrom], [us('2026-10-06T13:50:00Z'), 'bar (no tape: conservative)']); // the first bar's last trade, 08:50
  assert.ok(tpoDigest(r0.result).notes.some(n => n.startsWith('warn: the loaded data starts inside this RTH window (08:50 (no trade times available: taken conservatively), after the RTH open 08:30)')));

  // GPT's setup on the real Chart: 1-minute and 60-minute charts give the same warning (late) and none (loaded from 08:20).
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const draw = (trades, seconds) => {
    const { doc } = installFakeDom(), root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
    const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape: tapeOf(trades), ready: true, version: 1 });
    const c = new Chart(root, { ...defaultChartConfig(), spec: { kind: 'time', seconds }, historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width: 180 }], tpo: { ...defaultTpoSettings(), session: 'rth', layout: 'both' } }, { requestHistory: async () => [], onConfig() {} });
    c.setStore(store); c.frame();
    try { const d = JSON.parse(c.canvas.dataset.tpo); return { bucket: c.bars[0].start, from: d.window.loadedFromUs, rows: d.rows, va: [d.va.poc, d.va.val, d.va.vah], warnings: d.notes.filter(n => n.startsWith('warn:')) }; } finally { c.dispose(); }
  };
  const [l1, l60, e1, e60] = [draw(late, 60), draw(late, 3600), draw(early, 60), draw(early, 3600)];
  assert.deepEqual([l1.bucket, l60.bucket], [us('2026-10-06T13:35:00Z'), us('2026-10-06T13:00:00Z')]);
  for (const x of [l1, l60, e1, e60]) assert.deepEqual([x.rows, x.va], [[[102, 'B', 1], [101, 'A', 1], [100, 'A', 1]], [101, 100, 102]]);
  assert.deepEqual([l1.from, l60.from, e1.from, e60.from], [us('2026-10-06T13:35:00Z'), us('2026-10-06T13:35:00Z'), us('2026-10-06T13:20:00Z'), us('2026-10-06T13:20:00Z')]);
  assert.equal(l1.warnings.length, 1); assert.deepEqual(l60.warnings, l1.warnings); assert.match(l60.warnings[0], /^warn: the loaded data starts inside this RTH window \(08:35, after the RTH open 08:30\)/);
  assert.deepEqual([e1.warnings, e60.warnings], [[], []]);
});

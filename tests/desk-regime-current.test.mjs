// feat/regime-current (td-regime v2; docs/DEFINITIONS.md#td-liquidity-regime, #r2-regime-input; docs/HEATMAP.md#regime): a gap
// or session start clears the CURRENT regime — it is current again only after 2 consecutive classified minutes since that
// restart — while the last confirmed regime stays as labelled history; one display rule (regimeDisplayState) for the chart
// readout, the DOM line and the acceptance hook, judged on the data clock (live: wall clock; replay: its position) with the
// exchange calendar's market state; rule / alert class outputs unknown until reconfirmation. Expected values are worked by hand
// from the definitions in the comments, through the real paths (RegimeTracker, RegimeReplay + regimeValue, inputSeries, the
// server AlertEngine on a Market, the chart's strip and readout). Synthetic fixtures only: offline evidence, not acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { RegimeTracker, regimeDisplayState, regimeDisplayText, REGIME_MODEL } from '../src/core/regime.mjs';
import { RegimeReplay, regimeValue } from '../src/core/flow-inputs.mjs';
import { PATTERN_VERSION } from '../src/core/pattern.mjs';
import { Calendar, installCalendar } from '../src/core/calendar.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';
import { AlertEngine } from '../server/desk/alerts.mjs';
import { Market } from '../server/desk/market.mjs';

const MIN = 60000;
const B = Date.UTC(2026, 9, 13, 14, 0); // Tue 2026-10-13 09:00 CDT (CME open, regular hours), ms
const at = (m, s = 0) => B + m * MIN + s * 1000;
const TABLE = JSON.parse(readFileSync(new URL('../data/calendar/exchange-calendar.v1.json', import.meta.url), 'utf8'));
const CAL = new Calendar(TABLE);

/**
 * One keyframe column per second (bid 100 / ask 101 holding `depth`, `e` updates/s) and two prints spanning `range` ticks per
 * minute. Base minute: depth 2,000, 400 updates/s, range 6 → once warmed up d = u = v = 1 → Normal. Active: range 12 → v 2.
 * `skip`: [from s, to s) of a minute without columns (a feed gap). A last column at the start of minute `n` completes minute n − 1.
 */
function day(minutes) {
  const cols = [], tape = new Tape(1024);
  minutes.forEach((x, m) => {
    const { depth = 2000, e = 400, range = 6, skip = null } = x || {};
    for (let s = 0; s < 60; s++) if (!skip || s < skip[0] || s >= skip[1]) cols.push({ t: at(m, s), k: 1, r: [100, depth / 2, 0, 101, 0, depth / 2], e });
    tape.push(at(m, 10) * 1000, 1000, 1, -1); tape.push(at(m, 20) * 1000, 1000 + range, 1, 1);
  });
  cols.push({ t: at(minutes.length), k: 1, r: [100, 1000, 0, 101, 0, 1000], e: 400 });
  return { cols, tape };
}
const base = n => Array.from({ length: n }, () => ({}));
/** Gap mid-session: minutes 0–14 base, minute 15 has no columns 15:20–15:28 (9 s apart > 5 s: C7), 16–25 base, 26–27 `after`. */
const gapDay = (after = {}) => day([...base(15), { skip: [20, 28] }, ...base(10), after, after]);
/** The arrays as known at data clock C (ms): columns at or before C, prints at or before C. */
function cut({ cols, tape }, C) { const t = new Tape(1024); for (let i = 0; i < tape.length; i++) if (tape.time[i] <= C * 1000) t.push(tape.time[i], tape.tick[i], tape.size[i], tape.side[i]); return { cols: cols.filter(c => c.t <= C), tape: t }; }
const evalAt = (d, C, sessionOf) => { const x = cut(d, C), r = new RegimeTracker({}, sessionOf); r.addColumns(x.cols, 0); return r.evaluate(x.tape); };
const byMinute = out => new Map(out.minutes.map(m => [(m.start - B) / MIN, m]));
const show = (ev, C, market = 'open') => regimeDisplayState(ev, { dataClockMs: C, marketState: market });

test('td-regime model version 2', () => assert.deepEqual([REGIME_MODEL.id, REGIME_MODEL.version], ['td-regime', 2]));

test('gap mid-session: NO DATA at the gap, current none through warm-up and the first classified minute, reconfirmed at the end of the 2nd; last confirmed kept', () => {
  const d = gapDay(), out = evalAt(d, at(28)), m = byMinute(out);
  // Before the gap: warming 0–9, Normal candidate at 10, confirmed at the end of 11 (12:00); 12–14 current Normal (history keeps its colour).
  assert.deepEqual([m.get(10).cls, m.get(10).regime, m.get(11).regime, m.get(11).confirmedAt], ['Normal', null, 'Normal', at(12)]);
  for (const k of [12, 13, 14]) assert.equal(m.get(k).regime, 'Normal', 'pre-gap minute ' + k + ' keeps its regime');
  // The gap minute: no data, current cleared, history kept.
  assert.deepEqual([m.get(15).status, m.get(15).regime, m.get(15).lastConfirmed, m.get(15).lastConfirmedAt, m.get(15).restart], ['no data', null, 'Normal', at(12), 'gap']);
  // Ten warming minutes after it (medians from the minutes after the gap only): current none, last confirmed Normal.
  for (let k = 16; k <= 25; k++) assert.deepEqual([m.get(k).status, m.get(k).regime, m.get(k).lastConfirmed], ['warming', null, 'Normal'], 'minute ' + k);
  // First classified minute after the restart: Normal but unconfirmed (the pre-gap Normal does not count).
  assert.deepEqual([m.get(26).status, m.get(26).cls, m.get(26).regime, m.get(26).lastConfirmed], ['ok', 'Normal', null, 'Normal']);
  // Second: current Normal, confirmed at the end of minute 27.
  assert.deepEqual([m.get(27).regime, m.get(27).confirmedAt, m.get(27).lastConfirmedAt], ['Normal', at(28), at(28)]);
  assert.deepEqual([out.regime, out.lastConfirmed, out.restart, out.restartAt], ['Normal', 'Normal', 'gap', at(15)]);
});

test('display states through a gap at the data clock (open market): CURRENT → STALE inside the gap → NO DATA → WARMING → UNCONFIRMED → CURRENT', () => {
  const d = gapDay(), st = C => show(evalAt(d, C), C);
  assert.deepEqual([st(at(15, 10)).state, st(at(15, 10)).regime], ['CURRENT', 'Normal']);
  // Inside the gap: newest column 15:19, data clock 15:25 → 6 s > 5 s while open.
  const stale = st(at(15, 25)); assert.deepEqual([stale.state, stale.ageMs, stale.lastConfirmed, stale.lastConfirmedAt], ['STALE', 6000, 'Normal', at(12)]);
  assert.equal(st(at(15, 24)).state, 'CURRENT'); // 5 s: not yet (more than staleMs)
  // The gap revealed (column 15:28) in the forming minute: the current regime is cleared at once.
  const nd = st(at(15, 40)); assert.deepEqual([nd.state, nd.regime, nd.lastConfirmed], ['NO DATA', null, 'Normal']);
  assert.equal(st(at(16, 30)).state, 'NO DATA'); // minute 15 completed "no data"
  assert.equal(st(at(20, 30)).state, 'WARMING');
  const un = st(at(27, 30)); assert.deepEqual([un.state, un.candidate, un.run, un.lastConfirmed], ['UNCONFIRMED', 'Normal', 1, 'Normal']);
  assert.deepEqual([st(at(28)).state, st(at(28)).regime], ['CURRENT', 'Normal']);
  const hhmm = ms => new Date(ms).toISOString().slice(11, 16);
  assert.equal(regimeDisplayText(nd, hhmm), 'Regime: no data (gap) · last confirmed Normal 14:12');
  assert.equal(regimeDisplayText(un, hhmm), 'Regime: none — Normal 1 of 2 min since the gap (forming: Normal) · last confirmed Normal 14:12');
  assert.equal(regimeDisplayText(stale, hhmm), 'Regime: stale — no book data for over 5 s · last confirmed Normal 14:12');
});

test('state recovery after a gap: a different class (Active) confirmed afresh; last confirmed moves to it', () => {
  const m = byMinute(evalAt(gapDay({ range: 12 }), at(28)));
  // Minute 26: v = 12 ÷ median 6 of minutes 16–25 = 2 → Active (candidate); 27: median of 16–26 still 6 → Active → confirmed at 28:00.
  assert.deepEqual([m.get(26).cls, m.get(26).v, m.get(26).regime, m.get(26).lastConfirmed], ['Active', 2, null, 'Normal']);
  assert.deepEqual([m.get(27).cls, m.get(27).regime, m.get(27).lastConfirmed, m.get(27).lastConfirmedAt], ['Active', 'Active', 'Active', at(28)]);
});

test('session boundary without a gap: the new session clears the current regime and needs a fresh confirmation', () => {
  const d = day(base(33)), sessionOf = t => (t >= at(20) ? 1 : 0), m = byMinute(evalAt(d, at(33), sessionOf));
  assert.equal(m.get(19).regime, 'Normal');
  assert.deepEqual([m.get(20).status, m.get(20).regime, m.get(20).restart, m.get(20).restartAt, m.get(20).lastConfirmed], ['warming', null, 'session', at(20), 'Normal']);
  for (let k = 20; k <= 29; k++) assert.deepEqual([m.get(k).status, m.get(k).regime], ['warming', null], 'minute ' + k);
  assert.deepEqual([m.get(30).cls, m.get(30).regime], ['Normal', null]);
  assert.deepEqual([m.get(31).regime, m.get(31).confirmedAt], ['Normal', at(32)]);
  // The forming minute 20 is in the new session: no current regime from its start (WARMING, the last minute 19 was the old session's).
  const ev = evalAt(d, at(20, 30), sessionOf), ds = show(ev, at(20, 30));
  assert.deepEqual([ev.regime, ev.last.regime, ds.state, ds.lastConfirmed], [null, 'Normal', 'WARMING', 'Normal']);
});

test('cold start: WARMING then UNCONFIRMED then CURRENT; no history yet', () => {
  const d = day(base(12)), st = C => show(evalAt(d, C), C);
  const w = st(at(5, 30)); assert.deepEqual([w.state, w.lastConfirmed], ['WARMING', null]);
  assert.equal(regimeDisplayText(w), 'Regime: warming up (10 min of data)');
  assert.deepEqual([st(at(11, 30)).state, st(at(11, 30)).restart], ['UNCONFIRMED', null]);
  assert.deepEqual([st(at(12)).state, st(at(12)).regime], ['CURRENT', 'Normal']);
  assert.equal(show(new RegimeTracker().evaluate(new Tape(4)), at(0)).state, 'NO DATA'); // nothing at all (range-only, no prints)
});

test('market closure from the exchange calendar → MARKET CLOSED (never STALE); unknown calendar → never closed', () => {
  const ev = evalAt(gapDay(), at(28)); // newest column Tue 09:28 CDT
  const closedAt = iso => { const ms = Date.parse(iso), mk = CAL.marketState('CME', 'ES', ms); return [mk.state, show(ev, ms, mk).state]; };
  assert.deepEqual(closedAt('2026-10-24T17:00:00Z'), ['closed', 'MARKET CLOSED']); // Saturday
  assert.deepEqual(closedAt('2026-10-13T21:10:00Z'), ['closed', 'MARKET CLOSED']); // 16:10 CDT: the daily maintenance break
  assert.deepEqual(closedAt('2026-10-13T21:50:00Z'), ['pre-open', 'MARKET CLOSED']); // 16:50 CDT: pre-open before 17:00 — not a stale feed
  assert.deepEqual(closedAt('2026-12-25T18:00:00Z'), ['closed', 'MARKET CLOSED']); // Christmas Day (calendar row)
  assert.deepEqual(closedAt('2026-11-26T19:00:00Z'), ['closed', 'MARKET CLOSED']); // Thanksgiving holiday halt
  const ds = show(ev, Date.parse('2026-10-24T17:00:00Z'), CAL.marketState('CME', 'ES', Date.parse('2026-10-24T17:00:00Z')));
  assert.deepEqual([ds.regime, ds.lastConfirmed, ds.lastConfirmedAt], [null, 'Normal', at(28)]);
  assert.equal(regimeDisplayText(ds, ms => new Date(ms).toISOString().slice(11, 16)), 'Regime: market closed · last confirmed Normal 14:28');
  assert.equal(show(ev, at(40), 'halted').state, 'MARKET CLOSED');
  // 'unknown' (no calendar) or none: staleness rules instead, never closed.
  for (const mk of ['unknown', null]) { assert.equal(show(ev, Date.parse('2026-10-24T17:00:00Z'), mk).state, 'STALE'); assert.equal(show(ev, at(28, 2), mk).state, 'CURRENT'); }
  assert.equal(show(ev, at(28, 2), CAL.marketState('CME', 'ES', at(28, 2))).state, 'CURRENT'); // open
});

// ---- desk: the shared display state (heat-derived regimeDisplayOf) on the data clock ---------------------------------------

async function storeOf(d, id = 'sim|CME:ESZ6') {
  const { MarketStore } = await import('../src/desk/store.ts');
  const s = new MarketStore(id);
  Object.assign(s, { inst: { key: 'CME:ESZ6', exchange: 'CME', root: 'ES', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2 }, tape: d.tape, coarse: d.cols, coarseBase: 0, fine: d.cols.slice(-40), fineBase: 0, ready: true, version: 1, heatVersion: 1 });
  return s;
}

test('desk display: pause / replay on the data clock — a paused replay never turns STALE; a recorded stall does; live and replay at one clock agree', async () => {
  installFakeDom();
  const { regimeDisplayOf } = await import('../src/desk/chart/heat-derived.ts');
  const { domClockUs } = await import('../src/desk/dom.ts');
  installCalendar(TABLE);
  const d = cut(gapDay(), at(15, 10)), live = await storeOf(d), replay = await storeOf(d, 'replay-1|sim|CME:ESZ6'); // newest column 15:10, regime Normal
  const last = at(15, 10), wall = last + 3600e3;
  // Paused replay: its position (and the hub's replay clock) stays at 15:10.5 while the wall clock is an hour later.
  replay.replayAt = { lines: 10, clockUs: (last + 500) * 1000 };
  const paused = regimeDisplayOf(replay, domClockUs(replay.id, replay.replayAt.clockUs, (last + 500) * 1000, wall) / 1000);
  assert.deepEqual([paused.state, paused.regime], ['CURRENT', 'Normal']);
  // Replay through a recorded stall: the replay clock 6 s after the last column (open session) → STALE, as live was at that clock.
  const stalled = regimeDisplayOf(replay, domClockUs(replay.id, replay.replayAt.clockUs, (last + 6000) * 1000, wall) / 1000);
  const liveThen = regimeDisplayOf(live, domClockUs(live.id, null, null, last + 6000) / 1000);
  assert.deepEqual([stalled.state, stalled.ageMs], ['STALE', 6000]);
  assert.deepEqual(stalled, liveThen);
  // Same arrays, same data clock: identical state live and replay.
  assert.deepEqual(regimeDisplayOf(replay, last + 500), regimeDisplayOf(live, last + 500));
  // A live market uses the wall clock: an hour after the last column on a Tuesday 10:10 CDT (open) → STALE.
  assert.equal(regimeDisplayOf(live, domClockUs(live.id, null, null, wall) / 1000).state, 'STALE');
  // The weekend at the data clock → MARKET CLOSED from the installed calendar.
  assert.equal(regimeDisplayOf(live, Date.parse('2026-10-24T17:00:00Z')).market, 'closed');
});

// ---- rules and alerts ---------------------------------------------------------------------------------------------------------

test('rules: RegimeReplay + regimeValue class outputs unknown through the gap, warm-up and the unconfirmed minute, then 1 / 0; d / u / v and prov unchanged', () => {
  const d = gapDay(), ends = Array.from({ length: 29 }, (_, k) => at(k + 1) * 1000); // 1-minute bars 0–28, end = next minute (exclusive)
  const states = new RegimeReplay(() => 0).at(ends, { columns: d.cols, base: 0 }, d.tape);
  const v = f => states.map(st => regimeValue(st, f));
  // A minute's regime is read by the first bar ending after the column that completes it (R2): minute 11's Normal from bar 12.
  // Bar 15 (columns before 16:00): the gap at 15:19–15:28 is in the forming minute → unknown; bar 16: minute 15 "no data";
  // bars 17–26: warming after the restart; bar 27: minute 26 unconfirmed; bar 28: minute 27 confirmed Normal.
  const N = null, normal = [N, N, N, N, N, N, N, N, N, N, N, N, 1, 1, 1, N, N, N, N, N, N, N, N, N, N, N, N, N, 1];
  assert.deepEqual(v('normal'), normal);
  assert.deepEqual(v('active'), normal.map(x => (x === 1 ? 0 : x)));
  // d (last completed minute's ratio): known where that minute is ok — bar 15's last minute 14 is ok (unchanged), 16–26 not.
  assert.deepEqual(v('d'), [N, N, N, N, N, N, N, N, N, N, N, 1, 1, 1, 1, 1, N, N, N, N, N, N, N, N, N, N, N, 1, 1]);
  // Provisional (the forming minute's class): unknown while its minute holds a gap (bar 15) or is warming (bars 16–25).
  const prov = new RegimeReplay(() => 0).at(ends, { columns: d.cols, base: 0 }, d.tape, null, true).map(st => regimeValue(st, 'normal', true));
  assert.deepEqual([prov[13], prov[15], prov[16], prov[25], prov[26], prov[27]], [1, N, N, N, 1, 1]);
});

test('alerts: a "Regime is Active" pattern alert does not fire on bars after a gap until reconfirmation, then fires on the first bar after it', async () => {
  // Minutes 0–9 base (warming), 10–14 Active (range 12; medians 6) → Active confirmed at 12:00; gap in minute 15; 16–25 base
  // (warming); 26–27 Active → reconfirmed at 28:00; 28–29 base. 1-minute bars; the bar k regime is the one known at its end.
  const d = day([...base(10), ...Array(5).fill({ range: 12 }), { skip: [20, 28] }, ...base(10), { range: 12 }, { range: 12 }, {}, {}]);
  const runtime = await mkdtemp(join(tmpdir(), 'td-regime-'));
  try {
    const store = new PatternStore(runtime); await store.load();
    const saved = await store.save({ name: 'Active', rule: { version: PATTERN_VERSION, name: 'Active', trigger: 'every', expr: { k: 'cmp', op: '>', a: { k: 'regime', f: 'active' }, b: { k: 'num', v: 0.5 } } } });
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e) });
    const m = new Market('CME:ESZ6'); m.id = 'sim|CME:ESZ6'; m.sessionStart = segmentStart('CME', B) * 1000;
    const feed = (us, ticks) => m.apply(['T', 'CME:ESZ6', 'U', us, ticks * 0.25, 1, 'B', '', '', '', us, 0, 0, 0]);
    feed(at(0, 1) * 1000, 4000);
    await engine.upsert({ id: 'ra', market: m.id, kind: 'pattern', params: { ruleId: saved.id, seconds: 60 }, repeat: 'cooldown', cooldownSec: 0 });
    engine.evaluate(new Map([[m.id, m]]), 0); // armed at 09:00:01
    for (let i = 0; i < d.tape.length; i++) feed(d.tape.time[i], d.tape.tick[i]);
    feed(at(30, 1) * 1000, 4000); // bar 29 completes
    m.coarse = { columns: d.cols, base: 0 }; // the market's 2 s heat columns (synthetic, one per second)
    engine.evaluate(new Map([[m.id, m]]), 1);
    // Fires: bars 12–14 (Active current), not 15 (gap in its minute) nor 16–27, then 28 (first after reconfirmation) and 29.
    assert.deepEqual(fired.map(e => (e.time / 1000 - B) / MIN), [12, 13, 14, 28, 29]);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- the chart: strip cells and readout -------------------------------------------------------------------------------------

test('chart strip and readout: history cells keep their colour, unconfirmed cells are provisional (faint), readout says the state with the last confirmed regime', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const d = cut(gapDay(), at(27, 30)), s = await storeOf(d);
  s.sessionStart = segmentStart('CME', B) * 1000;
  const root = doc.createElement('div'); root.clientWidth = 1400; root.clientHeight = 500; doc.body.append(root);
  let clockUs = at(27, 30) * 1000;
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], regimeAlways: true, autoScale: false, scaleView: { top: 1100, tickPx: 10 } },
    { requestHistory: async () => [], onConfig() {}, dataClockUs: () => clockUs });
  const fills = []; const ctx0 = c.ctx; c.ctx = new Proxy(ctx0, { get: (o, k) => k === 'fillRect' ? (x, y, w, h) => fills.push([x, y, w, h, o.fillStyle]) : typeof o[k] === 'function' ? o[k].bind(o) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  try {
    c.setStore(s); c.frame(); c.view.spacing = 30; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
    const strip = JSON.parse(c.canvas.dataset.regimeStrip), cell = k => strip.cells.find(x => x[0] === at(k));
    assert.deepEqual(cell(12).slice(2), ['Normal', 'current']);
    assert.deepEqual(cell(15).slice(2), ['no data']);
    assert.deepEqual(cell(20).slice(2), ['warming']);
    assert.deepEqual(cell(26).slice(2), ['Normal', 'unconfirmed']);
    const styleAt = k => fills.filter(f => Math.round(f[0]) === cell(k)[1] && f[1] === strip.y + 1).at(-1)?.[4];
    // Confirmed colour (solid 0.85) vs the provisional style (round 7: hollow — faint fill, its last op at the cell's top-left an
    // edge in the class colour 0.9).
    assert.match(styleAt(12), /,0\.85\)$/); assert.equal(styleAt(26), 'rgba(122,122,122,0.9)');
    assert.match(strip.label, /^Regime: none — Normal 1 of 2 min since the gap \(forming: Normal\) · last confirmed Normal \d\d:12$/);
    assert.ok(c.markerSpans(c.bars.length - 1).some(([k, t]) => k === 'dim chart-regime' && t === strip.label));
    // The data clock moves 6 s past a stalled feed: STALE, without any new data.
    clockUs = (d.cols.at(-1).t + 6000) * 1000; c.frame(); c.invalidate(); c.frame();
    assert.match(JSON.parse(c.canvas.dataset.regimeStrip).label, /^Regime: stale — no book data for over 5 s · last confirmed Normal/);
  } finally { c.dispose(); }
});

test('round 6 #7 / round 7 #2 — TD Regime strip: "no data" hatched, warming dim with a dotted line, provisional hollow in its class colour — distinct styles', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const d = cut(gapDay(), at(27, 30)), s = await storeOf(d);
  s.sessionStart = segmentStart('CME', B) * 1000;
  const root = doc.createElement('div'); root.clientWidth = 1400; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], regimeAlways: true, autoScale: false, scaleView: { top: 1100, tickPx: 10 } },
    { requestHistory: async () => [], onConfig() {}, dataClockUs: () => at(27, 30) * 1000 });
  const fills = [], strokes = []; let path = []; const ctx0 = c.ctx;
  c.ctx = new Proxy(ctx0, { get: (o, k) => k === 'fillRect' ? (x, y, w, h) => fills.push([x, y, w, h, o.fillStyle]) : k === 'beginPath' ? () => { path = []; } : k === 'moveTo' || k === 'lineTo' ? (x, y) => path.push([x, y])
    : k === 'stroke' ? () => strokes.push({ path, style: o.strokeStyle }) : typeof o[k] === 'function' ? o[k].bind(o) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  try {
    c.setStore(s); c.frame(); c.view.spacing = 30; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); fills.length = 0; strokes.length = 0; c.frame();
    const strip = JSON.parse(c.canvas.dataset.regimeStrip), cell = k => strip.cells.find(x => x[0] === at(k));
    assert.deepEqual([cell(15).slice(2), cell(20).slice(2), cell(26).slice(2)], [['no data'], ['warming'], ['Normal', 'unconfirmed']]);
    // A cell's ops: its fills inside its own x range (30 px bars = one minute: x0 … x0 + 29.5) in the strip band.
    const opsAt = k => fills.filter(f => f[0] >= cell(k)[1] - 0.5 && f[0] < cell(k)[1] + 29 && f[1] >= strip.y && f[1] < strip.y + strip.h);
    const main = k => opsAt(k).find(f => f[1] === strip.y + 1 && f[3] === strip.h - 2 && f[2] > 4)?.[4];
    const hatch = k => strokes.filter(p => p.path.length >= 4 && p.path.some(q => Math.abs(q[0] - cell(k)[1] - 15) < 15) && p.path.every(q => q[1] >= strip.y && q[1] <= strip.y + strip.h));
    // No data: almost clear, diagonal hatch (rising left to right).
    assert.match(main(15), /,0\.06\)$/); assert.ok(hatch(15).length >= 1 && /,0\.65\)$/.test(hatch(15)[0].style), 'no data: diagonal hatch');
    const p = hatch(15)[0].path; assert.ok(p[1][0] > p[0][0] && p[1][1] < p[0][1]);
    // Warming: textDim (138) at 0.1, no hatch, a dotted centre line (1 × 1 px dots at the middle row, 3 px apart, textDim 0.6).
    assert.equal(main(20), 'rgba(138,138,138,0.1)'); assert.equal(hatch(20).length, 0, 'warming: no hatch');
    const dots = opsAt(20).filter(f => f[2] === 1 && f[3] === 1); assert.ok(dots.length >= 9 && dots.every(f => f[4] === 'rgba(138,138,138,0.6)' && f[1] === strip.y + 1 + 2));
    // Provisional Normal: Normal's grey (122) at 0.22 inside, 1 px edges at 0.9 top, bottom and sides — never the warming style.
    assert.equal(main(26), 'rgba(122,122,122,0.22)');
    const edges = opsAt(26).filter(f => f[4] === 'rgba(122,122,122,0.9)');
    assert.deepEqual(edges.map(f => [f[1] - strip.y, f[3], f[2] === 1]).sort(), [[1, 1, false], [1, 5, true], [1, 5, true], [5, 1, false]]);
    assert.equal(opsAt(26).filter(f => f[2] === 1 && f[3] === 1).length, 0, 'no dots');
    // Composite over the chart colour (13): provisional Normal inside 13 + 0.22 × 109 = 37, edge 111; warming 13 + 0.1 × 125 = 25.5.
    const over = (style) => { const [r, , , a] = style.match(/[\d.]+/g).map(Number); return 13 + a * (r - 13); };
    assert.notEqual(Math.round(over(main(26))), Math.round(over(main(20))));
  } finally { c.dispose(); }
});

test('round 7 #2 — regimeCellPaint: for every class the provisional style differs from warming and no data, and from its current style', async () => {
  const { regimeCellPaint, REGIME_COLORS } = await import('../src/desk/chart/heat-derived.ts');
  const dim = '#8a8a8a', warm = regimeCellPaint({ status: 'warming' }, dim), none = regimeCellPaint({ status: 'no data' }, dim);
  assert.deepEqual([warm.style, warm.edge, !!warm.dots, none.style, !!none.hatch], ['warming', undefined, true, 'no data', true]);
  for (const [cls, hex] of Object.entries(REGIME_COLORS)) {
    const prov = regimeCellPaint({ status: 'classified', cls, regime: null }, dim), cur = regimeCellPaint({ status: 'classified', cls, regime: cls }, dim);
    const [r, g, b] = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
    assert.equal(prov.style, 'provisional'); assert.equal(prov.edge, `rgba(${r},${g},${b},0.9)`, cls + ': edges in its class colour');
    assert.equal(prov.fill, `rgba(${r},${g},${b},0.22)`); assert.equal(cur.fill, `rgba(${r},${g},${b},0.85)`); assert.equal(cur.edge, undefined);
    assert.notEqual(prov.fill, warm.fill); assert.ok(!prov.dots && !prov.hatch, cls + ': no warming dots, no hatch');
  }
  // The regime in force colours the cell (a current Normal minute classified Active is Normal; its class is in the hover).
  assert.equal(regimeCellPaint({ status: 'classified', cls: 'Active', regime: 'Normal' }, dim).fill, 'rgba(122,122,122,0.85)');
});

test('round 7 #7 — heatmap coverage: the gap label ("no depth samples (gap)" / "stale book …") is drawn on an opaque chip in the text colour', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { readHeatSettings } = await import('../src/core/heat-view.mjs');
  // Minute 15 has no columns from 15:05 to 15:50 (45 s > 5 s: a gap); at 120 px a minute it is ≈ 90 px wide (> 60: labelled).
  const d = day([...base(15), { skip: [5, 50] }, ...base(4)]), s = await storeOf(d);
  s.sessionStart = segmentStart('CME', B) * 1000;
  const root = doc.createElement('div'); root.clientWidth = 1400; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], heatmap: readHeatSettings({ enabled: true, legend: true }).settings, autoScale: false, scaleView: { top: 1100, tickPx: 10 } }, // legend: true = an older saved layout
    { requestHistory: async () => [], onConfig() {}, dataClockUs: () => at(20) * 1000 });
  const ops = []; const ctx0 = c.ctx;
  c.ctx = new Proxy(ctx0, { get: (o, k) => k === 'fillRect' ? (x, y, w, h) => ops.push({ op: 'rect', x, y, w, h, style: o.fillStyle }) : k === 'fillText' ? (t, x, y) => ops.push({ op: 'text', s: String(t), x, y, style: o.fillStyle }) : k === 'measureText' ? t => ({ width: String(t).length * 5 }) : typeof o[k] === 'function' ? o[k].bind(o) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  try {
    c.setStore(s); c.frame(); c.view.spacing = 120; c.view.follow = false; c.view.rightIndex = c.bars.findIndex(b => b.start >= at(15) * 1000) + 3; c.invalidate(); ops.length = 0; c.frame();
    const heat = JSON.parse(c.canvas.dataset.heat), labels = heat.coverageLabels;
    assert.ok(heat.coverage.some(g => g.kind === 'no samples'), 'the gap is in the coverage');
    assert.ok(labels?.length >= 1, 'a gap label');
    // The legend box is gone (Kevin, 2026-11-16), also for a saved layout that still carries legend: true: no legend in the
    // inspection hook and none of its lines drawn.
    assert.equal('legend' in heat, false, 'no legend in the inspection hook');
    assert.ok(heat.drawn > 0, 'the heatmap itself is drawn');
    assert.deepEqual(ops.filter(o => o.op === 'text' && /resting contracts|top colour at|size filter|^depth: |samples \(|^book: /.test(o.s)).map(o => o.s), [], 'no legend line is drawn');
    for (const [text, x] of labels) {
      const ti = ops.findIndex(o => o.op === 'text' && o.s === text && Math.round(o.x) === x), txt = ops[ti], chip = ops[ti - 1];
      assert.ok(ti > 0); assert.equal(txt.style, '#d9d9d9', 'the text colour (Deep Dark), not the dim grey');
      assert.equal(chip.op, 'rect'); assert.equal(chip.style, 'rgba(13,13,13,0.94)', 'an opaque chip of the chart colour');
      assert.ok(chip.x <= txt.x && chip.x + chip.w >= txt.x + text.length * 5 && chip.y <= txt.y && chip.y + chip.h >= txt.y + 10, 'the chip covers the text');
    }
  } finally { c.dispose(); }
});

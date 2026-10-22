// Final residuals (`feat/residuals-final`, October 22, 2026): Deep Delta Order in the chart / DOM forms, option panes over
// earlier days, server option alerts on replays, the chart's session group, auction prints in the chart and own flow studies,
// Overlay Symbol, one event-loop measurement, and the partly-held history group rule. Expected values are worked by hand in
// the comments from docs/DEFINITIONS.md#residuals-final — never read from the code under test. Synthetic fixtures only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, planHistory } from '../src/core/tape.mjs';
import { segmentStart, setSessionCalendar } from '../src/core/session.mjs';
import { Calendar } from '../src/core/calendar.mjs';
import { deepDelta, ORDER_UNIT_REASON } from '../src/core/deepdelta.mjs';
import { SERIES_FIELDS } from '../src/core/gex.mjs';
import { tdSpeedStudy, tdPaceStudy, auctionMaskedTape } from '../src/core/ownflow.mjs';
import { studyParams } from '../src/core/studylib.mjs';
import { AuctionPrints } from '../src/core/auctions.mjs';
import { tapeFrom } from '../scripts/acceptance/lib/recording.mjs';
import { PatternStore } from '../server/desk/patterns.mjs';
import { AlertEngine, normaliseRule, capOptionSeries } from '../server/desk/alerts.mjs';
import { GexService } from '../server/desk/gex.mjs';
import { Market } from '../server/desk/market.mjs';
import { observability, loopDelay } from '../server/desk/observability.mjs';
import { HubMetrics } from '../server/desk/hub-metrics.mjs';

const calendar = new Calendar(createRequire(import.meta.url)('../data/calendar/exchange-calendar.v1.json'));
const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', root: 'ES', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const tapeOf = (trades, t0) => { const t = new Tape(4); for (const [s, tick, size, side, flags] of trades) t.push(t0 + s * 1e6, tick, size, side ?? 0, flags ?? 0); return t; };

/** A chart on the minimal DOM (as tests/desk-residuals-chart2.test.mjs). */
async function chartWith({ trades = [], config = {}, host = {}, inst = ES, id = 'sim|CME:ESZ6', t0, store: extra = {} } = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 20100, tickPx: 10 }, ...config },
    { requestHistory: async () => [], onConfig() {}, ...host });
  const store = new MarketStore(id);
  Object.assign(store, { inst, sessionStart: segmentStart(inst.exchange, t0 / 1000) * 1000, tape: tapeOf(trades, t0), ready: true, version: 1, ...extra });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  return { c, store, doc };
}

// ---- 1. Deep Delta "Order" unit selectable in the chart and the DOM (H7) ------------------------------------------------

test('Deep Delta Order: offered by the chart study and the DOM strip; the form keeps it; without the feed the reason, with it the value', async () => {
  const { STUDY_DEFS, studySettings, deepDeltaConfig, DEEPDELTA_UNIT_OPTIONS } = await import('../src/desk/chart/study-defs.ts');
  const def = STUDY_DEFS.deepdelta, set = v => studySettings('deepdelta', { ...def.defaults, ...v });
  assert.deepEqual(DEEPDELTA_UNIT_OPTIONS.map(o => o[0]), ['volume', 'aggregate', 'trades', 'order']);
  assert.equal(def.fields.find(f => f.key === 'input').options.some(o => o[0] === 'order'), true);
  assert.equal(set({ input: 'order' }).input, 'order'); // reverted: 'volume' (Order was not offered)
  assert.equal(deepDeltaConfig(set({ input: 'order', mode: 'classic' })).input, 'order');
  assert.equal(set({ input: 'bogus' }).input, 'volume');
  const { ddUnit } = await import('../src/desk/panels/dom-panel.ts');
  assert.equal(ddUnit('order'), 'order'); assert.equal(ddUnit('trades'), 'trades'); assert.equal(ddUnit('nope'), 'volume');
  // A chart with an Order-unit Deep Delta and no feed: the pane's values carry the reason; the store was asked for the feed.
  const t0 = us('2026-10-07T14:00:00Z');
  const { c, store } = await chartWith({ t0, trades: [[1, 20000, 1, 1], [61, 20001, 1, 1]], config: { studies: [{ id: 'd1', type: 'deepdelta', enabled: true, settings: set({ input: 'order', mode: 'classic' }) }] } });
  let asked = 0; store.requestOrders = () => asked++; store.attachOrders(); // a snapshot attaches the feed hooks to the tape
  c.cache.studies = undefined;
  assert.match(c.studyValues().d1.error, new RegExp(ORDER_UNIT_REASON.slice(0, 30)));
  assert.ok(asked >= 1, 'the feed is asked for');
  // A new order-feed message invalidates the studies (book-study throttle), even without a print.
  c.wallNow = () => 1e14; c.frame(); const before = c.cache.studies; assert.ok(before);
  store.ordersVersion++; c.wallNow = () => 2e14; c.frame();
  assert.notEqual(c.cache.studies, before, 'recomputed on the feed message'); // reverted: the same cached object until the next print
});

test('Deep Delta Order: every calculation renews the store\'s demand for the feed (the store drops an unrequested feed after 2 minutes)', () => {
  // H7 validation: one bar [0, 60 s); a bid of 7 added at 10 s, 3 of it pulled at 20 s, an ask of 5 added at 30 s → (7 − 3) − 5 = −1.
  const t0 = 1e15, bars = [{ start: t0, first: 0, last: 0 }];
  let renewed = 0;
  const mirror = { from: t0, through: t0 + 61e6, rows: [], base: new Map(), deltaBars: null };
  const tape = new Tape(4); tape.push(t0 + 1e6, 100, 1, 1, 0); tape.wantOrders = () => renewed++;
  tape.orders = mirror;
  try { deepDelta(bars, tape, { mode: 'classic', input: 'order' }); } catch { /* the mirror stub may not be readable; only the renewal is checked here */ }
  assert.equal(renewed, 1); // reverted: 0 (asked only while no feed was present)
});

// ---- 2. Option panes over earlier days (H2) -----------------------------------------------------------------------------

test('option panes: the earlier days asked for, joined before the current series, capped at the data clock', async () => {
  const { optionPastRange, joinOptionSeries } = await import('../src/desk/chart/options-chart.ts');
  const ny = (d, hh, mm) => Date.parse(d + 'T' + String(hh).padStart(2, '0') + ':' + String(mm).padStart(2, '0') + ':00-04:00'); // EDT
  const clock = ny('2026-10-14', 10, 0);
  assert.deepEqual(optionPastRange(ny('2026-10-13', 9, 30), clock), { from: ny('2026-10-13', 9, 30), until: ny('2026-10-14', 0, 0) - 1 });
  assert.equal(optionPastRange(ny('2026-10-14', 9, 30), clock), null, 'the chart starts on the clock\'s day');
  assert.deepEqual(optionPastRange(ny('2026-10-08', 9, 30), clock), { from: ny('2026-10-14', 0, 0) - 1 - 3 * 86400e3 + 1, until: ny('2026-10-14', 0, 0) - 1 }, 'at most 3 days');
  const row = (t, coi) => SERIES_FIELDS.map(f => f === 't' ? t : f === 'coi' ? coi : null);
  const past = { date: '2026-10-13', fields: SERIES_FIELDS, rows: [row(ny('2026-10-13', 15, 0), 2), row(ny('2026-10-13', 10, 0), 1)] };
  const cur = { date: '2026-10-14', fields: SERIES_FIELDS, rows: [row(ny('2026-10-14', 9, 31), 3), row(ny('2026-10-14', 9, 45), 4), row(ny('2026-10-14', 10, 5), 5)] };
  const j = joinOptionSeries(past, cur, clock);
  assert.deepEqual(j.rows.map(r => r[SERIES_FIELDS.indexOf('coi')]), [1, 2, 3, 4]);
  assert.equal(joinOptionSeries(null, null, clock), null);
  // Past rows in another field order are mapped by name.
  const swapped = { date: 'x', fields: ['coi', 't'], rows: [[9, ny('2026-10-13', 11, 0)]] };
  assert.equal(joinOptionSeries(swapped, cur, clock).rows[0][SERIES_FIELDS.indexOf('coi')], 9);
});

test('option panes on a chart: the pane asks for the earlier days from its first bar and draws without a gamma result', async () => {
  const t0 = us('2026-10-13T14:00:00Z'), asked = [];
  const row = (t, coi, poi) => SERIES_FIELDS.map(f => f === 't' ? t : f === 'coi' ? coi : f === 'poi' ? poi : null);
  const { c } = await chartWith({ t0, trades: [[1, 20000, 1, 1], [61, 20001, 1, 1]], config: { panes: [{ study: 'opt:oi', height: 0.2 }] },
    host: { gex: () => null, optionHistory: from => { asked.push(from); return { series: { date: '2026-10-13', fields: SERIES_FIELDS, rows: [row(t0 / 1000 + 30e3, 100, 80)] } }; } } });
  c.invalidate(); c.frame();
  assert.equal(asked.at(-1), t0 / 1000, 'from the chart\'s first bar (ms)');
  assert.deepEqual(JSON.parse(c.canvas.dataset.opt_opt_oi), { i: 0, start: t0, a: 100, b: 80, regime: null });
});

// ---- 3. Server option alerts on replays (H3) ---------------------------------------------------------------------------

test('replay option alerts: accepted; the series is capped at the replay clock; fires on the completed bar only', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-final-'));
  try {
    const MIN = 60e6, T = Date.UTC(2026, 9, 6, 15) * 1000, id = 'replay-1|CME:ESZ6';
    const opt = { market: id, kind: 'study', replay: true, params: { study: 'opt:summary', out: 'summary', subject: 'value', condition: 'below', value: -0.1, seconds: 60 } };
    assert.equal(normaliseRule(opt).replay, true); // reverted: refused ("no option series for replayed markets")
    const S = (t, r) => SERIES_FIELDS.map(f => f === 't' ? t / 1000 : f === 'net' ? r * 50 : f === 'gross' ? 50 : null);
    // Samples 15:00:30 (0.2), 15:01:30 (−0.6) and one already loaded for a later clock, 15:02:30 (−0.9).
    const rows = [S(T + 30e6, 0.2), S(T + MIN + 30e6, -0.6), S(T + 2 * MIN + 30e6, -0.9)];
    let clockMs = (T + MIN + 40e6) / 1000;
    const store = new PatternStore(runtime); await store.load();
    const fired = [], engine = new AlertEngine(runtime, { patterns: store, onFire: e => fired.push(e), replayGate: () => ({ playing: true, epoch: 1 }),
      optionSeries: x => x === id ? { date: '2026-10-06', fields: SERIES_FIELDS, rows } : null });
    const m = new Market('CME:ESZ6'); m.id = id; m.sessionStart = T - 3600e6; m.replayClock = () => clockMs;
    const feed = (time, price) => m.apply(['T', 'CME:ESZ6', 'U', time, price, 1, 'B', '', '', '', time, 0, 0, 0]);
    const markets = new Map([[id, m]]);
    feed(T - 10e6, 6000);
    await engine.upsert({ id: 'r1', ...opt, repeat: 'cooldown', cooldownSec: 0 }); engine.evaluate(markets, 0);
    // The context the rule reads: rows at or before the replay clock only (15:01:40 → two rows).
    const st = engine.state.get('r1');
    assert.equal(engine.ruleContext(engine.rules[0], m, st, engine.rules[0].params, 0).optionSeries.rows.length, 2); // reverted: no series on replays
    feed(T + 5e6, 6000); feed(T + MIN + 5e6, 6001); engine.evaluate(markets, 1);
    assert.deepEqual(fired, [], 'the 15:01 bar has not completed');
    clockMs = (T + 2 * MIN + 10e3) / 1000; feed(T + 2 * MIN + 5e6, 6002); engine.evaluate(markets, 2);
    assert.deepEqual(fired.map(e => e.time), [T + MIN]);
    await engine.idle();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('capOptionSeries and the gamma service\'s replay series reader: rows after the replay clock never reach a reader', async () => {
  const row = t => SERIES_FIELDS.map(f => f === 't' ? t : 0);
  assert.deepEqual(capOptionSeries({ fields: SERIES_FIELDS, rows: [row(1), row(5), row(9)] }, 5).rows.map(r => r[0]), [1, 5]);
  assert.equal(capOptionSeries(null, 5), null);
  const capMs = Date.UTC(2026, 9, 6, 15, 1, 40), id = 'replay-2|CME:ESZ6';
  const g = new GexService({ markets: new Map([[id, { replayClock: () => capMs, stats: {} }]]) });
  assert.equal(g.seriesOf(id), null, 'nothing loaded, no captures');
  g.results.set(id, { series: { date: '2026-10-06', fields: SERIES_FIELDS, rows: [row(capMs - 70e3), row(capMs - 10e3), row(capMs + 50e3)], until: capMs + 50e3 } }); // built for a later clock (a backward seek)
  const s = g.seriesOf(id);
  assert.deepEqual(s.rows.map(r => r[0]), [capMs - 70e3, capMs - 10e3]); // reverted: the 15:02:30 row too
  assert.equal(s.until, capMs);
});

// ---- 4. The chart's session group (H4) ----------------------------------------------------------------------------------

test('chart sessions: grains and YM use their session group; ES the bare exchange', async () => {
  const t0 = us('2026-10-05T23:30:00Z'); // Monday 18:30 CDT
  const ZC = { key: 'CBOT:ZCZ6', exchange: 'CBOT', symbol: 'ZCZ6', root: 'ZC', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
  const { c } = await chartWith({ t0, inst: ZC, id: 'sim|CBOT:ZCZ6', trades: [[1, 1700, 1, 1]] });
  assert.equal(c.sessKey(), 'CBOT:ZC');
  const cmeOpen = Date.UTC(2026, 9, 5, 22); // Monday 17:00 CDT: the bare CBOT (CME) table's session start at 18:30
  assert.notEqual(c.sessionOf(t0 + 1e6), cmeOpen); // reverted: 17:00 CT (the chart passed the bare exchange)
  assert.equal(c.sessionOf(t0 + 1e6), segmentStart('CBOT:ZC', (t0 + 1e6) / 1000));
  const { c: ym } = await chartWith({ t0, inst: { ...ZC, key: 'CBOT:YMZ6', symbol: 'YMZ6', root: 'YM', tickSize: 1 }, id: 'sim|CBOT:YMZ6', trades: [[1, 42000, 1, 1]] });
  assert.equal(ym.sessKey(), 'CBOT:YM');
  const { c: es } = await chartWith({ t0, trades: [[1, 20000, 1, 1]] });
  assert.equal(es.sessKey(), 'CME'); assert.equal(es.sessionOf(t0 + 1e6), cmeOpen);
});

// ---- 5. Auction prints in the footprint, profiles and own flow studies (H5) ---------------------------------------------

// ESZ6, Tuesday 2026-10-06 17:00 CDT (22:00 UTC) is the session open of trade date 2026-10-07 (the Globex opening auction).
const AT = us('2026-10-06T22:00:00Z');
const AUCTION_TRADES = [[0.2, 20000, 40, 0], [0.5, 20000, 3, 1], [1.4, 20001, 2, 0]];
test('auction prints excluded from the chart\'s footprint rows and profiles; included by default (H5 validation)', async () => {
  setSessionCalendar(calendar);
  try {
    const sc = new AuctionPrints({ exchange: 'CME', root: 'ES', cal: calendar }).scan(tapeOf(AUCTION_TRADES, AT));
    assert.deepEqual([...sc.rows], [0], 'the 17:00:00.200 print only (17:00:01.400 is ≥ 1 s after the auction)');
    const inc = await chartWith({ t0: AT, trades: AUCTION_TRADES });
    assert.deepEqual([...inc.c.fpBars()[0].fp].sort(), [[20000, [0, 3, 40]], [20001, [0, 0, 2]]]);
    assert.equal(inc.c.fpBars(), inc.c.bars, 'include: the bars themselves (results unchanged)');
    const { c } = await chartWith({ t0: AT, trades: AUCTION_TRADES, config: { auctions: 'exclude' } });
    const b = c.fpBars()[0];
    assert.deepEqual([...b.fp].sort(), [[20000, [0, 3, 0]], [20001, [0, 0, 2]]]); // reverted: [0, 3, 40] at 20000
    assert.equal(b.volume, 5); assert.equal(b.trades, 2);
    assert.equal(c.bars[0].volume, 45, 'the candle\'s bar is unchanged');
    // The footprint cells (no filter) and the size filter's tape path (min 2, prints): 40 is out either way.
    assert.deepEqual([...c.footprintCellsOf(0, 1).rows].sort(), [[20000, [0, 3, 0]], [20001, [0, 0, 2]]]);
    c.config.footprint = { ...c.config.footprint, minSize: 2, filterUnit: 'print' };
    assert.deepEqual([...c.footprintCellsOf(0, 1).rows].sort(), [[20000, [0, 3, 0]], [20001, [0, 0, 2]]]);
    c.config.footprint = { ...c.config.footprint, minSize: 2, filterUnit: 'order' };
    assert.deepEqual([...c.footprintCellsOf(0, 1).rows].sort(), [[20000, [0, 3, 0]], [20001, [0, 0, 2]]]);
    // A visible-bars profile reads the same bars: total 5 at the two prices.
    const { profile } = await import('../src/desk/studies.ts');
    assert.equal(profile(c.fpBars().slice(0, 1)).total, 5);
  } finally { setSessionCalendar(null); }
});

test('own flow studies: the auctions setting excludes auction prints as cancelled prints; the default is unchanged', async () => {
  setSessionCalendar(calendar);
  try {
    const tape = tapeOf([...AUCTION_TRADES, [30, 20000, 1, -1]], AT), market = { tape, inst: ES, resets: 0, fine: [], coarse: [] };
    const bars = [{ start: AT, first: 0, last: 3 }];
    const spec = { kind: 'time', seconds: 60 };
    // Prints per second of the 60 s bar: include 4 / 60; exclude 3 / 60.
    assert.equal(tdSpeedStudy({ bars, p: studyParams('tdspeed', {}), market, spec }).speed[0], 4 / 60);
    const ex = tdSpeedStudy({ bars, p: studyParams('tdspeed', { auctions: 'exclude' }), market, spec });
    assert.equal(ex.speed[0], 3 / 60); // reverted: 4 / 60 (no auctions setting)
    assert.match(ex._status, /auction prints excluded \(1 found/);
    assert.equal(studyParams('tdpace', {}).auctions, 'include');
    assert.doesNotThrow(() => tdPaceStudy({ bars, p: studyParams('tdpace', { auctions: 'exclude' }), market }));
    // The masked view: same rows, the auction print flagged cancelled; one view object advanced in place.
    const v1 = auctionMaskedTape(tape, new AuctionPrints({ exchange: 'CME', root: 'ES', cal: calendar }));
    assert.equal(v1.length, 4); assert.equal(v1.flags[0] & 8, 8); assert.equal(v1.flags[1] & 8, 0); assert.equal(v1.size[0], 40);
  } finally { setSessionCalendar(null); }
});

// ---- 6. Overlay Symbol (H6) ---------------------------------------------------------------------------------------------

test('Overlay Symbol: ratio / % / indexed on the price scale, own scale, FX; no future prints; refusals (H6 validation)', async () => {
  const { overlayLine, alignCloses, readOverlaySettings, overlayMarketId } = await import('../src/desk/chart/overlay-symbol.ts');
  const t0 = 1e15, M = 60e6;
  const bars = [{ start: t0, close: 20000 }, { start: t0 + M, close: 20040 }, { start: t0 + 2 * M, close: 20080 }]; // 5000, 5010, 5020 at 0.25
  const ot = new Tape(4); for (const [s, tick] of [[10, 80000], [70, 80400], [130, 79600], [200, 1]]) ot.push(t0 + s * 1e6, tick, 1, 1, 0); // 20000, 20100, 19900; a print after the clock
  const clock = t0 + 150e6;
  assert.deepEqual(alignCloses(bars, ot, 0.25, clock), [20000, 20100, 19900]);
  const other = { tape: ot, tickSize: 0.25, symbol: 'NQZ6', currency: 'USD' }, base = { symbol: 'ESZ6', currency: 'USD' };
  const set = m => readOverlaySettings({ key: 'CME:NQZ6', mode: m });
  const r = overlayLine(bars, 0.25, other, base, set('ratio'), clock);
  assert.equal(r.ok, true); assert.equal(r.factor, 0.25); assert.deepEqual(r.values, [5000, 5025, 4975]); assert.equal(r.anchor.index, 0);
  const pct = overlayLine(bars, 0.25, other, base, set('percent'), clock);
  assert.deepEqual(pct.values, [5000, 5025, 4975]); assert.equal(pct.latest.text, 'NQZ6 -0.50% · ESZ6 +0.40%');
  assert.equal(overlayLine(bars, 0.25, other, base, set('indexed'), clock).latest.text, 'NQZ6 99.50 · ESZ6 100.40');
  const own = overlayLine(bars, 0.25, other, base, set('price'), clock);
  assert.equal(own.onPrice, false); assert.deepEqual(own.own, { lo: 19900, hi: 20100 }); assert.deepEqual(own.values, [20000, 20100, 19900]);
  // FX: an EUR overlay on a USD chart at 1.1 (ECB, as of 2026-10-21) → 20000 → 22000.
  const fx = readOverlaySettings({ key: 'EUREX:FDXZ6', mode: 'fx', fx: { rate: 1.1, from: 'EUR', to: 'USD', source: 'ECB', asOf: Date.UTC(2026, 9, 21) } });
  const f = overlayLine(bars, 0.25, { ...other, symbol: 'FDXZ6', currency: 'EUR' }, base, fx, clock);
  assert.equal(f.ok, true); assert.ok(Math.abs(f.values[0] - 22000) < 1e-9);
  assert.equal(overlayLine(bars, 0.25, other, base, readOverlaySettings({ key: 'CME:NQZ6', mode: 'fx' }), clock).ok, false, 'FX without a stated rate is refused');
  assert.equal(overlayLine(bars, 0.25, { ...other, symbol: 'ESZ6' }, base, set('ratio'), clock).ok, false, 'the chart\'s own instrument');
  assert.equal(overlayLine(bars, 0.25, null, base, set('ratio'), clock).ok, false, 'not received');
  assert.equal(overlayMarketId('replay-3|CME:ESZ6', 'CME:NQZ6'), 'replay-3|CME:NQZ6');
  assert.equal(readOverlaySettings({ key: 'bad key' }), null);
});

test('Overlay Symbol on a chart: drawn from the host\'s overlay store; the inspection hook names the mapping', async () => {
  const t0 = us('2026-10-07T14:00:00Z');
  const { MarketStore } = await import('../src/desk/store.ts');
  const o = new MarketStore('sim|CME:NQZ6'); Object.assign(o, { inst: { ...ES, key: 'CME:NQZ6', symbol: 'NQZ6', root: 'NQ' }, ready: true, tape: tapeOf([[10, 80000, 1, 1], [70, 80400, 1, 1]], t0) });
  const { c } = await chartWith({ t0, trades: [[1, 20000, 1, 1], [61, 20040, 1, 1]], config: { overlay: { key: 'CME:NQZ6', mode: 'ratio' } }, host: { overlayStore: () => o } });
  c.invalidate(); c.frame();
  const d = JSON.parse(c.canvas.dataset.overlay);
  assert.equal(d.ok, true); assert.equal(d.factor, 0.25); assert.equal(d.onPrice, true);
});

// ---- 8. One event-loop measurement (hub-metrics → observability) --------------------------------------------------------

test('observability reports the hub metrics\' event-loop figures (one measurement); none without them', async () => {
  const figures = { p50: 1.5, p99: 9, max: 30, samples: 100, window: 'this minute so far', lastMinute: { maxMs: 40 }, maxLagMs: 12 };
  const o = await observability({ desk: null, deskDir: null, metrics: { loopFigures: () => figures } });
  assert.deepEqual(o.eventLoop, figures);
  assert.equal(loopDelay(null).window, 'not measured (hub metrics not running)');
  const hm = new HubMetrics();
  assert.equal(hm.loopFigures().window, 'hub metrics not started');
  hm.start();
  try { await new Promise(r => setTimeout(r, 60)); const f = hm.loopFigures(); assert.equal(f.window, 'this minute so far'); assert.equal(typeof f.samples, 'number'); }
  finally { hm.stop(); }
});

// ---- 9. A partly-held history group that cannot be made up exactly (H1) -------------------------------------------------

test('partly-held history group: the desk and the acceptance reader insert the same exact subset and count it ambiguous', () => {
  const H = Date.UTC(2026, 9, 12, 14) * 1000;
  const T = (recv, src, price, size, side, extra = {}) => [recv, 'T', 'CME:ESZ6', extra.cb || 'U', src, price, size, side, 'A', 'P', '', recv, 0, 0, extra.req ?? 0];
  // Tape holds 6 at (t, 6000, buy); history 5, 3, 2, 4. Missing 8; no row equals 6; 14 ≠ 8 → ambiguous; first subset making 8: {5, 3}.
  const recs = [T(H + 1, H + 1, 6000, 6, 'B'), [H + 2, 'HTO', 'CME:ESZ6', 'gap', 0, 8], T(H + 3, H + 9, 6001, 1, 'B'),
    ...[5, 3, 2, 4].map(q => T(H + 4, H + 1, 6000, q, 'B', { cb: 'H', req: 8 })), [H + 5, 'HTE', 8, 'CME:ESZ6', 0]];
  const r = tapeFrom(recs);
  assert.equal(r.ambiguous, 1);
  assert.deepEqual(r.rows.map(x => [x.srcT - H, x.size, x.hist]), [[1, 6, false], [1, 5, true], [1, 3, true], [9, 1, false]]); // reverted reader: no 5 / 3 rows
  // The desk's planHistory on the same tape: the same rows, the same count.
  const tape = new Tape(4); tape.push(H + 1, 24000, 6, 1, 0); tape.push(H + 9, 24004, 1, 1, 0);
  const plan = planHistory([5, 3, 2, 4].map(q => [H + 1, 24000, q, 1, 0]), tape, 1);
  assert.equal(plan.ambiguous, 1); assert.deepEqual(plan.inserts.map(([p, h]) => [p, h[2]]), [[1, 5], [1, 3]]);
  // Rows 7, 7 against a held 5: missing 9, no subset makes 9 → nothing inserted, ambiguous 1 (both).
  const none = tapeFrom([T(H + 1, H + 1, 6000, 5, 'B'), [H + 2, 'HTO', 'CME:ESZ6', 'gap', 0, 8], T(H + 3, H + 9, 6001, 1, 'B'), T(H + 4, H + 1, 6000, 7, 'B', { cb: 'H', req: 8 }), T(H + 4, H + 1, 6000, 7, 'B', { cb: 'H', req: 8 }), [H + 5, 'HTE', 8, 'CME:ESZ6', 0]]);
  assert.equal(none.ambiguous, 1); assert.equal(none.rows.length, 2);
  const t2 = new Tape(4); t2.push(H + 1, 24000, 5, 1, 0); t2.push(H + 9, 24004, 1, 1, 0);
  const p2 = planHistory([[H + 1, 24000, 7, 1, 0], [H + 1, 24000, 7, 1, 0]], t2, 1);
  assert.equal(p2.ambiguous, 1); assert.equal(p2.inserts.length, 0);
});

// Batch feat/chart-studies-final (docs/DEFINITIONS.md#chart-studies-final): C7 gaps in Auction Gap Tracker, Confluence
// Identifier and Volume Swing (F08.09, OWN_STUDIES_VERSION 3); the Volume definition (chart pane and DOM VP column);
// Overlay Symbol over earlier history bars; tick history of earlier sessions (F06.04); auction prints out of the built-in
// VWAP and the DOM columns (F18.02); watchlist / scanner confluence. Hand-worked values from the definitions' validation
// examples. Synthetic: offline evidence only, never acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart, setSessionCalendar } from '../src/core/session.mjs';
import { Calendar } from '../src/core/calendar.mjs';
import { AuctionPrints } from '../src/core/auctions.mjs';
import { auctionMaskedTape } from '../src/core/ownflow.mjs';
import { OWN_STUDIES_VERSION, auctionGaps, confluence, legStats, legLabel, volumeSwingLegs } from '../src/core/ownstudies.mjs';
import { volumeSeries, domVolumeColumn, readVolumeSettings } from '../src/core/volumestudy.mjs';
import { earlierSessions, tickHistoryRequest, TICK_HISTORY_LIMITS } from '../server/desk/tick-history.mjs';
import { DeskService } from '../server/desk/service.mjs';

const calendar = new Calendar(createRequire(import.meta.url)('../data/calendar/exchange-calendar.v1.json'));
const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', root: 'ES', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const NQ = { key: 'CME:NQZ6', exchange: 'CME', symbol: 'NQZ6', root: 'NQ', tickSize: 0.25, priceDecimals: 2, pointValue: 20, currency: 'USD' };
const tapeOf = (trades, t0) => { const t = new Tape(4); for (const [s, tick, size, side, flags] of trades) t.push(t0 + s * 1e6, tick, size, side ?? 0, flags ?? 0); return t; };
const settle = async () => { for (let k = 0; k < 6; k++) await new Promise(r => setImmediate(r)); };

async function chartWith({ trades = [], config = {}, host = {}, inst = ES, id = 'sim|CME:ESZ6', t0 } = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 20100, tickPx: 10 }, ...config },
    { requestHistory: async () => [], onConfig() {}, ...host });
  const store = new MarketStore(id);
  Object.assign(store, { inst, sessionStart: segmentStart(inst.exchange, t0 / 1000) * 1000, tape: tapeOf(trades, t0), ready: true, version: 1 });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  return { c, store, doc, MarketStore };
}

/** A plain bar (prices in ticks). */
const bar = (start, o) => ({ start, end: start, open: o.open ?? o.low, high: o.high, low: o.low, close: o.close ?? o.high, volume: o.volume ?? 100, trades: 1,
  buy: o.buy ?? 50, sell: o.sell ?? 50, noAggressor: false, fp: o.fp ?? new Map(), fpMissing: !o.fp });
const DAY = 86400e6, dayOf = u => Math.floor(u / DAY);

// ---- F1. C7 in Auction Gap Tracker, Confluence Identifier, Volume Swing ---------------------------------------------------

test('own studies version 3 (C7 in Auction Gap, Confluence, Volume Swing changed calculations)', () => {
  assert.equal(OWN_STUDIES_VERSION, 3); // reverted: 2
});

test('C7 Auction Gap Tracker: a recording gap while unfilled makes the fill unknown and leaves the session out of the statistics; a gapped open is not tracked', () => {
  // Day 1: previous close 4500.00 (18000); day 2 opens 4510.00 (18040), low 4504.00 (18016) → +40 ticks, 60 %; then a flagged
  // bar; then a low of 4499.75 (17999). Day 3 opens 18010 over day 2's close 18000: +10 ticks; day 2 (+40, filled) is a
  // same-direction gap at least this size → 100 % past fill without gaps; unknown with the gap.
  const bars = [bar(0, { high: 18000, low: 18000, close: 18000 }),
    bar(DAY, { open: 18040, high: 18040, low: 18016, close: 18030 }), bar(DAY + 60e6, { high: 18030, low: 18020, close: 18025 }), bar(DAY + 120e6, { high: 18025, low: 17999, close: 18000 }),
    bar(2 * DAY, { open: 18010, high: 18012, low: 18008, close: 18010 })];
  const p = { basis: 'eth', minTicks: 4, history: 60 };
  const plain = auctionGaps(bars, p, dayOf, 'CME'), gapped = auctionGaps(bars, p, dayOf, 'CME', [false, false, true, false, false]);
  assert.deepEqual(plain.fillPct.slice(1, 4), [60, 60, 100]); assert.deepEqual(plain.filled.slice(1, 4), [0, 0, 1]); assert.equal(plain.histFill[4], 100);
  assert.deepEqual(gapped.fillPct.slice(1, 4), [60, null, null]); assert.deepEqual(gapped.filled.slice(1, 4), [0, null, null]); // reverted: 60, 100 / 0, 1
  assert.equal(gapped.gap[2], 40, 'the gap itself stays known');
  assert.equal(gapped._zones[0].label, 'gap +40t · recording gap: fill unknown');
  assert.equal(gapped.histFill[4], null, 'day 2 is neither filled nor unfilled in the statistics'); // reverted: 100
  // The open bar flagged: no known open, no gap tracked.
  const open = auctionGaps(bars, p, dayOf, 'CME', [false, true, false, false, false]);
  assert.deepEqual(open.gap.slice(1, 4), [null, null, null]); assert.equal(open._zones.length, 1, 'only day 3');
  // A fill before the gap stays.
  const late = auctionGaps(bars, p, dayOf, 'CME', [false, false, false, false, true]);
  assert.deepEqual(late.filled.slice(1, 4), [0, 0, 1]);
});

test('C7 Confluence Identifier: a gapped previous session gives no high / low / profile levels; VWAP left out after a gap; naked POCs dropped', () => {
  // S1 (day 0) rows put its POC, VAH and VAL at 20049 (5012.25), high 20051 (5012.75), low and close 20040; S2 trades 20045–20046.
  // Call wall 5011.75 (20047) from the gamma result. Without gaps: call wall + previous POC / VAH / VAL (+ VWAP) cluster.
  const fp = new Map([[20049, [5, 5, 0]], [20051, [0, 1, 0]], [20040, [1, 0, 0]]]);
  const bars = [bar(0, { high: 20051, low: 20040, close: 20040, fp, volume: 12 }), bar(60e6, { high: 20049, low: 20049, close: 20049, fp: new Map([[20049, [0, 0, 0]]]), volume: 0 }),
    bar(DAY, { high: 20046, low: 20045, close: 20045, fp: new Map([[20045, [1, 0, 0]], [20046, [0, 1, 0]]]), volume: 2 }), bar(DAY + 60e6, { high: 20046, low: 20045, close: 20046, fp: new Map([[20046, [0, 2, 0]]]), volume: 2 })];
  bars[1].trades = 0;
  const gamma = { levels: [{ tick: 20047, type: 'callWall', name: 'call wall' }], fromUs: 0 };
  const p = { tolerance: 4, minTypes: 3, prior: 1, profile: 1, naked: 1, ib: 0, ibMinutes: 60, vwap: 1, dpoc: 0, orp: 0, gamma: 1 };
  const plain = confluence(bars, p, dayOf, 'CME', gamma);
  assert.ok(plain.score[2] >= 3); assert.ok(plain._zones.some(z => /call wall/.test(z.label) && /prev POC/.test(z.label)));
  const gapped = confluence(bars, p, dayOf, 'CME', gamma, [false, true, false, false]); // S1's bar 1 follows a recording gap
  assert.deepEqual(gapped.score.slice(2), [null, null]); // reverted: ≥ 3 (previous high / POC used)
  const types = gapped._levels.map(l => l.type);
  assert.ok(!types.includes('prevHigh') && !types.includes('prevLow') && !types.includes('prevPoc') && !types.includes('prevVah'));
  assert.ok(types.includes('prevClose'), 'the close stays');
  // VWAP: present before a gap in the session, left out from the flagged bar on.
  assert.ok(confluence(bars, p, dayOf, 'CME', gamma, [false, false, false, false])._levels.some(l => l.type === 'vwap'));
  assert.ok(!confluence(bars, p, dayOf, 'CME', gamma, [false, false, false, true])._levels.some(l => l.type === 'vwap')); // reverted: VWAP kept
});

test('C7 Volume Swing: a leg holding a flagged bar has unknown volume, delta and per-tick; travel and duration stay', () => {
  // Leg bars 2–3 (volume 300 + 500 = 800) from a swing low at 7 to a swing high at 14: 7 ticks → 114.29 per tick.
  const bars = [bar(0, { high: 9, low: 7 }), bar(60e6, { high: 8, low: 7 }), bar(120e6, { high: 11, low: 8, volume: 300, buy: 200, sell: 100 }), bar(180e6, { high: 14, low: 10, volume: 500, buy: 300, sell: 200 })];
  const leg = { a: 2, b: 3, from: { price: 7, kind: 'low' }, to: { price: 14, kind: 'high' } };
  const s = legStats(bars, leg);
  assert.equal(s.volume, 800); assert.equal(s.ticks, 7); assert.equal(+s.perTick.toFixed(2), 114.29); assert.equal(s.delta, 200);
  const g = legStats(bars, leg, [false, false, false, true]);
  assert.equal(g.volume, null); assert.equal(g.delta, null); assert.equal(g.perTick, null); assert.equal(g.ticks, 7); assert.equal(g.seconds, s.seconds); // reverted: 800
  assert.match(legLabel(g), /^recording gap: V and Δ unknown · /);
  // The first bar of the leg flagged (the gap lies between the swing bar and it): also unknown; a gap before the leg is not.
  assert.equal(legStats(bars, leg, [false, false, true, false]).volume, null);
  assert.equal(legStats(bars, leg, [false, true, false, false]).volume, 800);
  // Through the study: the completed leg's outputs null while the gap is inside it.
  const swing = [7, 14, 7, 14, 7].flatMap((x, k) => [bar(k * 120e6, { high: x, low: x, volume: 100 }), bar(k * 120e6 + 60e6, { high: x, low: x, volume: 100 })]);
  const p = { mode: 'ticks', reversal: 5, percent: 0.1, atrMult: 3, atrLength: 14 };
  const v0 = volumeSwingLegs(swing, p), flags = swing.map((_, i) => i === 3), v1 = volumeSwingLegs(swing, p, flags);
  const k = v0.lastVolume.findIndex(x => x != null); assert.ok(k >= 0);
  assert.ok(v1._marks.some(m => /recording gap/.test(m.label)));
});

// ---- F2. Volume definition (chart pane and DOM column) -------------------------------------------------------------------

test('Volume: value, parts, colours, no-side exclusion and average (DEFINITIONS #volume-study validation)', () => {
  const b = (o) => ({ start: 0, open: 1, close: 2, volume: 200, buy: 120, sell: 60, noAggressor: false, ...o });
  const v = volumeSeries([b({}), b({ volume: 100, buy: 50, sell: 50 }), b({ volume: 300, buy: 100, sell: 150 })], { average: 2 });
  assert.deepEqual(v.value, [200, 100, 300]); assert.deepEqual(v.parts[0], { volume: 200, buy: 120, sell: 60, none: 20, unknown: false });
  assert.deepEqual(v.colour, ['up', 'up', 'down']); assert.deepEqual(v.avg, [null, 150, 200]);
  assert.deepEqual(volumeSeries([b({})], { noSide: 'exclude' }).value, [180]);
  const hist = b({ volume: 50, buy: 0, sell: 0, noAggressor: true });
  assert.deepEqual(volumeSeries([hist], {}).value, [50]); assert.equal(volumeSeries([hist], {}).parts[0].unknown, true); assert.equal(volumeSeries([hist], {}).colour[0], 'neutral');
  assert.deepEqual(volumeSeries([hist], { noSide: 'exclude' }).value, [null]);
  assert.deepEqual(volumeSeries([b({}), b({ open: 3, close: 1 })], { colour: 'direction' }).colour, ['up', 'down']);
  assert.deepEqual(readVolumeSettings({ colour: 'bogus', average: 9999 }), { colour: 'delta', noSide: 'include', average: 500 });
  // DOM VP column: row sell 30, buy 50, no side 20 in a session of 400 with 40 no side.
  const rows = new Map([[1, [30, 50, 20]], [2, [100, 150, 20]], [3, [10, 20, 0]]]); // total 400, no side 40
  const inc = domVolumeColumn(rows, { unit: 'percent' }), exc = domVolumeColumn(rows, { unit: 'percent', noSide: 'exclude' });
  assert.equal(inc.value(rows.get(1)), 100); assert.equal(inc.text(rows.get(1), String), '25.0%');
  assert.equal(exc.value(rows.get(1)), 80); assert.equal(exc.text(rows.get(1), String), '22.2%');
  assert.equal(domVolumeColumn(rows, {}).text(rows.get(1), String), '100');
  assert.deepEqual(domVolumeColumn(rows, { colour: 'side' }).segments(rows.get(1), 100).map(s => s.kind), ['sell', 'buy', 'none']);
});

test('Volume pane on the chart: its settings are read (no-side left out, average) and drawn in the instrument\'s units', async () => {
  const t0 = us('2026-10-07T14:00:00Z');
  const { c } = await chartWith({ t0, trades: [[1, 20000, 5, 1], [2, 20000, 3, -1], [3, 20000, 2, 0], [61, 20001, 4, 1]], config: { spec: { kind: 'time', seconds: 60 }, panes: [{ study: 'volume', height: 0.2, settings: { noSide: 'exclude', average: 2 } }] } });
  c.invalidate(); c.frame();
  const v = JSON.parse(c.canvas.dataset.volumePane);
  assert.deepEqual(v.values, [8, 4]); assert.deepEqual(v.avg, [null, 6]); assert.equal(v.unit, 'contracts'); // reverted: no dataset (plain volume pane)
});

// ---- F3. Overlay Symbol over earlier history bars ------------------------------------------------------------------------

test('Overlay Symbol: history bars give values before the overlay\'s tape (DEFINITIONS #overlay-history validation)', async () => {
  const { alignCloses, overlayLine, overlayHistory } = await import('../src/desk/chart/overlay-symbol.ts');
  const T = us('2026-10-07T14:00:00Z'), bars = [{ start: T, close: 20000 }, { start: T + 60e6, close: 20040 }, { start: T + 120e6, close: 20080 }]; // 5000, 5010, 5020
  const hist = overlayHistory([{ start: T, end: T + 60e6, close: 80000 }, { start: T + 60e6, end: T + 120e6, close: 80400 }], 60);
  const tape = tapeOf([[130, 79600, 1, 1]], T);
  assert.deepEqual(alignCloses(bars, tape, 0.25, T + 180e6, hist), [20000, 20100, 19900]);
  assert.deepEqual(alignCloses(bars, tape, 0.25, T + 180e6), [null, null, 19900]);
  const set = { key: 'CME:NQZ6', mode: 'ratio', fx: null, color: '#ff8a3d' };
  const line = overlayLine(bars, 0.25, { tape, tickSize: 0.25, symbol: 'NQZ6', history: hist }, { symbol: 'ESZ6' }, set, T + 180e6);
  assert.equal(line.ok, true); assert.deepEqual(line.values, [5000, 5025, 4975]); assert.equal(line.anchor.index, 0);
  assert.equal(overlayLine(bars, 0.25, { tape, tickSize: 0.25, symbol: 'NQZ6' }, { symbol: 'ESZ6' }, set, T + 180e6).anchor.index, 2);
  // A history bar's close is not known before its end: at a clock inside the first bar nothing yet.
  assert.deepEqual(alignCloses(bars.slice(0, 1), null, 0.25, T + 30e6, hist), [null]);
});

test('Overlay Symbol on a chart: the overlay\'s history is requested with the chart\'s window and used for the earlier bars', async () => {
  const T = us('2026-10-07T14:00:00Z'), M = 60e6;
  const row = (sym, m, c) => ['BAR', 1, 'CME:' + sym, 'minute', T + m * M, T + (m + 1) * M, c, c, c, c, 5, 1, 3, 2, null, null, '', [[c, 2, 3, 0]]];
  const asked = [];
  const { MarketStore } = await import('../src/desk/store.ts');
  const other = new MarketStore('sim|CME:NQZ6');
  Object.assign(other, { inst: NQ, sessionStart: segmentStart('CME', T / 1000) * 1000, tape: tapeOf([[130, 79600, 1, 1]], T), ready: true, version: 1 });
  const { c } = await chartWith({ t0: T + 120e6, trades: [[1, 20080, 1, 1]], config: { spec: { kind: 'time', seconds: 60 }, historyDays: 1, overlay: { key: 'CME:NQZ6', mode: 'ratio' } },
    host: { overlayStore: () => other, requestHistory: async (store, days, seconds) => { asked.push([store.id, days, seconds]); return store.id === 'sim|CME:NQZ6' ? [row('NQZ6', 0, 20000), row('NQZ6', 1, 20100)] : [row('ESZ6', 0, 5000), row('ESZ6', 1, 5010)]; } } });
  c.clock = () => T + 180e6;
  for (let k = 0; k < 3; k++) { c.invalidate(); c.frame(); await settle(); }
  assert.ok(asked.some(a => a[0] === 'sim|CME:NQZ6' && a[1] === 1 && a[2] === 60), 'overlay history asked with the chart\'s days and bar size'); // reverted: never asked
  assert.equal(c.bars.length, 3);
  const line = c.overlayNow(0, 2);
  assert.deepEqual(line.values, [5000, 5025, 4975]); assert.equal(line.anchor.index, 0);
});

// ---- F4. Tick history of earlier sessions (F06.04) -----------------------------------------------------------------------

test('tick history: windows of earlier sessions, newest first (session table)', () => {
  const start = us('2026-10-21T22:00:00Z'); // Wednesday 17:00 CDT
  assert.deepEqual(earlierSessions('CME', start, 2), [{ fromUs: us('2026-10-20T22:00:00Z'), toUs: start }, { fromUs: us('2026-10-19T22:00:00Z'), toUs: us('2026-10-20T22:00:00Z') }]);
  assert.equal(TICK_HISTORY_LIMITS.maxSessions, 5); assert.equal(TICK_HISTORY_LIMITS.maxPrints, 1_000_000);
});

/** A desk with a fake Rithmic source answering `trades` requests from per-window rows. */
function deskWith(rowsFor) {
  const d = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' }), sent = [];
  const market = d.marketFor('rithmic|CME:ESZ6'); market.sessionStart = us('2026-10-21T22:00:00Z');
  d.sources.set('rithmic', { send: cmd => { sent.push(cmd); if (cmd.op === 'trades') setImmediate(() => {
    for (const [t, price, size, side, type = 'T'] of rowsFor(cmd)) { const l = new Array(14).fill(null); Object.assign(l, { 0: type, 1: 'CME:ESZ6', 2: 'H', 3: t, 4: price, 5: size, 6: side, 13: cmd.id }); d.handle('rithmic', l); }
    d.handle('rithmic', ['HTE', cmd.id, 'CME:ESZ6', 0]);
  }); return true; } });
  return { d, sent, market };
}
test('tick history through the hub: one replayTrades request per earlier session; prints kept inside their window, not merged into the market, condition trades counted', async () => {
  const w1 = us('2026-10-20T22:00:00Z'), w0 = us('2026-10-19T22:00:00Z');
  const { d, sent, market } = deskWith(cmd => cmd.start === w1 / 1e6
    ? [[w1 - 1e6, 5000, 9, 'B'], [w1 + 5e6, 5000.25, 2, 'B'], [w1 + 1e6, 5000, 3, ''], [w1 + 7e6, 5000.5, 4, 'S', 'TC']] // one row outside, one condition trade
    : [[w0 + 2e6, 4990, 1, 'S']]);
  const r = await tickHistoryRequest(d, { id: 'rithmic|CME:ESZ6', sessions: 2 });
  assert.deepEqual(sent.filter(c => c.op === 'trades').map(c => [c.start, c.end]), [[w1 / 1e6, us('2026-10-21T22:00:00Z') / 1e6], [w0 / 1e6, w1 / 1e6]], 'newest first, each with its end');
  assert.deepEqual(r.sessions.map(s => [s.fromUs, s.status, s.prints]), [[w0, 'ok', 1], [w1, 'ok', 2]]); // oldest first in the reply
  const s1 = r.sessions[1];
  assert.deepEqual([s1.time, s1.tick, s1.size, s1.side], [[w1 + 1e6, w1 + 5e6], [20000, 20001], [3, 2], [0, 1]]); // sorted; '' → no side
  assert.equal(s1.condition, 1); assert.equal(s1.outside, 1);
  assert.equal(market.tape.length, 0, 'never merged into the market\'s tape'); assert.equal(d.tickHistory.open.size, 0);
  // Limit: 5 prints in all; sessions of 3 and 4 prints → the newest (3) kept, the older left out.
  const lim = deskWith(cmd => cmd.start === w1 / 1e6 ? [[w1 + 1e6, 5000, 1, 'B'], [w1 + 2e6, 5000, 1, 'B'], [w1 + 3e6, 5000, 1, 'B']] : [[w0 + 1e6, 5000, 1, 'B'], [w0 + 2e6, 5000, 1, 'B'], [w0 + 3e6, 5000, 1, 'B'], [w0 + 4e6, 5000, 1, 'B']]);
  const r2 = await tickHistoryRequest(lim.d, { id: 'rithmic|CME:ESZ6', sessions: 2 }, { maxSessions: 5, maxPrints: 5, timeoutMs: 1000 });
  assert.deepEqual(r2.sessions.map(s => [s.status, s.prints]), [['limit', 0], ['ok', 3]]); assert.equal(r2.truncated, true);
  // Through the hub's request handler: 'tick-history' replies; a replay market refuses.
  const got = await new Promise(res => { const c = d.attach({ bufferedAmount: 0, send(text) { const m = JSON.parse(text); if (m.t === 'reply') res(m); }, close() {}, onmessage: null, onclose: null }); c.ws.onmessage(JSON.stringify({ op: 'tick-history', rid: 1, id: 'rithmic|CME:ESZ6', sessions: 1 })); });
  assert.equal(got.ok, true); assert.equal(got.sessions.length, 1); // reverted: unknown op
  await assert.rejects(tickHistoryRequest(d, { id: 'replay-1|CME:ESZ6', sessions: 1 }), /not offered on a replay chart/);
});

test('tick history on a chart (tick precision): bars of the earlier sessions before the session tape, tick precision, outside the store tape', async () => {
  const t0 = us('2026-10-07T14:00:00Z'), prev = t0 - DAY, asked = [];
  const reply = { truncated: false, total: 3, limits: TICK_HISTORY_LIMITS, sessions: [{ fromUs: prev - 3600e6, toUs: t0 - 3600e6, status: 'ok', prints: 3, condition: 0, time: [prev, prev + 1e6, prev + 61e6], tick: [19990, 19991, 19992], size: [2, 3, 4], side: [1, -1, 0] }] };
  const { c } = await chartWith({ t0, trades: [[1, 20000, 1, 1]], config: { spec: { kind: 'time', seconds: 60 }, historyPrecision: 'tick', tickSessions: 1 }, host: { requestTickHistory: async (store, n) => { asked.push([store.id, n]); return reply; } } });
  await settle(); c.frame();
  assert.deepEqual(asked, [['sim|CME:ESZ6', 1]]); // reverted: tick precision asked for nothing
  assert.equal(c.bars.length, 3);
  assert.deepEqual(c.bars.slice(0, 2).map(b => [b.volume, b.buy, b.sell, b.tickHistory, b.first, b.history]), [[5, 2, 3, true, -1, false], [4, 0, 0, true, -1, false]]);
  assert.deepEqual([...c.bars[0].fp], [[19990, [0, 2, 0]], [19991, [3, 0, 0]]]);
  assert.ok(c.tickNotes.some(n => /3 prints from the provider/.test(n)));
  c.setConfig({ tickSessions: 0 }); await settle(); assert.equal(c.bars.length, 1);
});

// ---- F5. Auction prints in the built-in VWAP and the DOM columns ---------------------------------------------------------

const AT = us('2026-10-06T22:00:00Z'), AUCTION_TRADES = [[0.2, 20000, 40, 0], [0.5, 20000, 3, 1], [1.4, 20001, 2, 0]];
test('auction prints out of the chart\'s built-in VWAP and VWAP studies when the chart excludes them (DEFINITIONS #auction-vwap-dom)', async () => {
  setSessionCalendar(calendar);
  try {
    const studies = [{ id: 'v', type: 'vwap', enabled: true, settings: { bands: [1] } }, { id: 'x', type: 'vwapx', enabled: true, settings: { mode: 'session', value: 30, band1: 1 } }];
    const inc = (await chartWith({ t0: AT, trades: AUCTION_TRADES, config: { spec: { kind: 'time', seconds: 60 }, studies } })).c;
    assert.equal(+(inc.studyValues().v.mid[0] * 0.25).toFixed(4), 5000.0111);
    const { c } = await chartWith({ t0: AT, trades: AUCTION_TRADES, config: { spec: { kind: 'time', seconds: 60 }, studies, auctions: 'exclude' } });
    assert.equal(+(c.studyValues().v.mid[0] * 0.25).toFixed(4), 5000.1); // reverted: 5000.0111
    assert.equal(+(c.studyValues().x.mid[0] * 0.25).toFixed(4), 5000.1);
  } finally { setSessionCalendar(null); }
});

test('auction prints out of the DOM executed columns: the masked tape reads by time; VP and No side conserve volume', async () => {
  const { TradedSince } = await import('../src/desk/dom.ts');
  const tape = tapeOf(AUCTION_TRADES, AT), sc = new AuctionPrints({ exchange: 'CME', root: 'ES', cal: calendar });
  const masked = auctionMaskedTape(tape, sc);
  assert.equal(masked.lowerBound(AT + 0.4e6), 1); // reverted: lowerBound missing on the masked view (the DOM's accumulators throw)
  const inc = new TradedSince().update(tape, AT, 'k'), exc = new TradedSince().update(masked, AT, 'k|xa');
  const vp = rows => domVolumeColumn(rows, {});
  assert.equal(vp(inc).value(inc.get(20000)), 43); assert.equal(vp(exc).value(exc.get(20000)), 3);
  assert.equal(inc.get(20000)[2], 40); assert.equal(exc.get(20000)[2], 0);
  const sum = rows => [...rows.values()].reduce((s, r) => s + r[0] + r[1] + r[2], 0);
  assert.equal(sum(inc), 45); assert.equal(sum(exc) + sc.count().volume, 45, 'kept + excluded = all');
});

// ---- F6. Watchlist and scanner confluence --------------------------------------------------------------------------------

test('watchlist / scanner confluence: the cluster rule over the row\'s levels (DEFINITIONS #watchlist-confluence validation)', async () => {
  const { rowConfluence, METRICS, scanRows, readScan } = await import('../src/desk/scanner-filter.ts');
  const m = { id: 'sim|CME:ESZ6', symbol: 'ESZ6', last: 20012, settle: 20000, open: 20002, vwap: 20003, high: 20040, low: 19960 };
  const c = rowConfluence(m);
  assert.deepEqual([c.price, c.distance, c.score, c.confirmed, c.text], [20002, -10, 3, false, '~−10t ×3']);
  assert.deepEqual(c.members, ['prior settle', 'open', 'VWAP']);
  assert.equal(rowConfluence({ ...m, vwap: null }), null);
  const g = rowConfluence({ ...m, vwap: null }, [{ type: 'callWall', name: 'call wall', tick: 20004 }]);
  assert.deepEqual([g.price, g.confirmed, g.text], [20002, true, '−10t ×3']);
  assert.equal(rowConfluence({ ...m, last: null }), null);
  // The scanner filter metric: |distance|.
  assert.equal(METRICS.conf.value({ confluence: c }), 10);
  const rows = scanRows([{ ...m, confluence: c }, { ...m, id: 'sim|CME:NQZ6', symbol: 'NQZ6', confluence: null }], readScan({ conditions: [{ key: 'conf', max: 12 }] }), () => 'TSQDMHG', () => '');
  assert.deepEqual(rows.map(r => r.symbol), ['ESZ6']);
});

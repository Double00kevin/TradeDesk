// TraderBot read-only desk snapshot — the read model (server/desk/snapshot.mjs) over a real DeskService through the real
// line path (DeskService.handle → applyLine → Market.apply). Expected values are worked by hand in the comments; the
// shared calculations (TimeBarBuilder, footprintCells, imbalances, finishProfile) are cross-checked against the browser's
// BarBuilder / footprint functions with the same settings. Synthetic lines only: nothing here is live acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { Market } from '../server/desk/market.mjs';
import { SnapshotReadModel, LIMITS, SYNC_ROWS, SLICE_MS, PRESET, revisionOf, isLiveMarket, fixedCode, boundedLabel } from '../server/desk/snapshot.mjs';
import { TimeBarBuilder } from '../src/core/timebars.mjs';
import { GEX_METHOD } from '../src/core/gex.mjs';
import { serialize } from 'node:v8';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { footprintCells, footprintPoc, footprintImbalances } = await import('../src/desk/footprint.ts');

const MIN = 60e6, S = 1e6;
/** 2026-10-06 13:00:00 UTC in µs (08:00 CDT; the CME session that opened 2026-10-05 17:00 CDT = 22:00 UTC). */
const H13 = Date.UTC(2026, 9, 6, 13, 0, 0) * 1000;
const at = (h, m, s = 0, msPart = 0) => H13 + (h - 13) * 3600e6 + m * MIN + s * S + msPart * 1000;
const A = 'CME:MNQZ6', ID = 'rithmic|' + A, N = 'CME:NQZ6', NID = 'rithmic|' + N;
/** A trade line (docs/LIVE_PROTOCOL.md): key, cb, sourceTime, price, size, side, aggressorId, passiveId, condition, receiveTime, bought, sold, request, tradeId. */
const T = (key, time, price, size, side, id = '', agg = '', pass = '') => ['T', key, 'U', time, price, size, side, agg, pass, '', time + 300, 0, 0, 0, id];
const TX = (key, time, id) => ['TX', key, 'U', time, id, 'bust', time];
const TR = (key, time, id, price, size, side) => ['TR', key, 'U', time, id, price, size, side, 'correction', time];
const BB = (key, side, price, size, time) => ['BB', key, side, price, size, 0, 0, time, 'U'];
const QI = (key, time, bids, asks) => ['QI', key, 0, time, bids, asks];

async function deskWith(now, { reuseMs = 0 } = {}) { // reuseMs 0: these tests hold the clock still; the reuse window is tested where it is passed
  const runtime = await mkdtemp(join(tmpdir(), 'td-snapshot-'));
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' });
  desk.sourceStatus.rithmic = { state: 'connected', reason: 'login-complete', detail: 'direct-feed', since: 1 };
  desk.sourceStatus.schwab = { state: 'connected', reason: 'login-complete', detail: 'schwab-stream', since: 1 };
  const clock = { now: now ?? Date.now() };
  const model = new SnapshotReadModel(desk, { now: () => clock.now, log: () => {}, reuseMs });
  const live = id => { const m = desk.marketFor(id); m.subscribed = true; m.subscription = { state: 'subscribed', reason: '' }; return m; };
  return { desk, model, clock, live, runtime, close: () => rm(runtime, { recursive: true, force: true }) };
}
const ctx = (model, id) => { const r = model.marketContext(id); assert.equal(r.status, 200, JSON.stringify(r.body)); return r.body; };
const waitWarm = async model => { for (let i = 0; i < 10000 && model.warming; i++) await new Promise(r => setImmediate(r)); assert.equal(model.warming, null, 'warm job finished'); };
/** The expected bars of `seconds` from the market's tape now (a fresh TimeBarBuilder: what the cache must equal after any change). */
const freshBars = (m, seconds, count) => { const b = new TimeBarBuilder(seconds, m.sessionStart); b.update(m.tape, 'fresh'); return b.bars.slice(-count).map(x => [x.start, x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell, x.trades]); };
const gotBars = (section, inst) => section.data.map(x => [x.startMs * 1000, x.open / inst.tickSize, x.high / inst.tickSize, x.low / inst.tickSize, x.close / inst.tickSize, x.volume, x.buy, x.sell, x.trades]);

test('prices: tick-to-price for MNQ, NQ, a stock and a variable-tick grid; same price on two contracts never aliases; prior close withheld, settle and CL labelled', async () => {
  const d = await deskWith(at(13, 10, 6) / 1000);
  try {
    const { desk, model, live } = d;
    live(ID); live(NID);
    // MNQ and NQ both print 25000.25 = tick 100001 on the 0.25 grid; each context names its own contract.
    for (const key of [A, N]) { desk.handle('rithmic', T(key, at(13, 10, 5), 25000.25, 2, 'B', 'p1')); desk.handle('rithmic', BB(key, 'B', 25000, 7, at(13, 10, 5, 500))); desk.handle('rithmic', BB(key, 'A', 25000.25, 3, at(13, 10, 5, 500))); }
    desk.handle('rithmic', ['SP', A, 24990, 0, '2026-10-05']); // settlement: labelled as such, never a prior close
    desk.handle('rithmic', ['CL', A, 24980.5, at(13, 0)]);      // a provider close value inside the current session: its session is stated
    const a = ctx(model, ID), n = ctx(model, NID);
    assert.deepEqual([a.market.id, a.market.symbol, a.market.exchange, a.market.tickSize, a.market.priceDecimals, a.market.quantityUnit], [ID, 'MNQZ6', 'CME', 0.25, 2, 'contracts']);
    assert.deepEqual([n.market.id, n.market.symbol], [NID, 'NQZ6']);
    assert.notEqual(a.responseId, n.responseId);
    const p = a.sections.price;
    assert.equal(p.state, 'ok');
    assert.deepEqual([p.data.last.price, p.data.last.tick, p.data.last.size, p.data.last.side, p.data.last.provenance], [25000.25, 100001, 2, 1, 'live-print']);
    assert.deepEqual([p.data.last.sourceTimeMs, p.data.last.sourceTimeUs, p.data.last.receivedMs], [at(13, 10, 5) / 1000, at(13, 10, 5), at(13, 10, 5) / 1000]); // receive µs = source + 300 µs → the same ms
    assert.equal(typeof p.data.last.observedMs, 'number'); // the desk's own application time of the live line
    assert.deepEqual([p.data.bid.price, p.data.bid.size, p.data.ask.price, p.data.ask.size, p.data.bid.sourceTimeMs, p.data.bidAskTimesIndependent], [25000, 7, 25000.25, 3, at(13, 10, 5, 500) / 1000, false]);
    assert.deepEqual([p.data.spreadTicks, p.data.spread], [1, 0.25]);
    assert.deepEqual([p.data.priorClose, p.data.changePercent, p.data.priorCloseReason], [null, null, 'prior-close-identity-unproven']);
    assert.deepEqual([p.data.settle.price, p.data.settle.date, p.data.close.price, p.data.close.current, p.data.close.sessionStartMs], [24990, '2026-10-05', 24980.5, true, Date.UTC(2026, 9, 5, 22)]);
    assert.deepEqual([p.data.session.open.price, p.data.session.open.provenance, p.data.session.high.price, p.data.session.high.provenance], [25000.25, 'observed-session-tape', 25000.25, 'observed-session-tape']);
    // A provider high for the current session wins and says so; the observed value is not relabelled.
    desk.handle('rithmic', ['HI', A, 25010, at(13, 10)]);
    assert.deepEqual([ctx(model, ID).sections.price.data.session.high.price, ctx(model, ID).sections.price.data.session.high.provenance], [25010, 'provider']);
    // A stock on the 0.01 grid: a level-1 last price 612.34 is tick 61234; quantities are shares.
    const q = live('schwab|US:QQQ');
    desk.handle('schwab', ['LP', 'US:QQQ', 612.34, at(13, 10, 5)]);
    const s = ctx(model, 'schwab|US:QQQ');
    assert.deepEqual([q.inst.tickSize, s.market.quantityUnit, s.sections.price.data.last.price, s.sections.price.data.last.tick, s.sections.price.data.last.provenance, s.sections.price.data.last.size], [0.01, 'shares', 612.34, 61234, 'level-1-last-price', null]);
    // A variable-tick instrument: increments 0.1 below 1000 and 0.25 above → the engine grid is their gcd 0.05; tick 20005 = 1000.25 exactly.
    const v = live('rithmic|CBOT:ZSX6');
    assert.equal(v.setIncrements([[null, null, 1000, null, 0.1, 1], [1000, null, null, null, 0.25, 2]]), true);
    assert.deepEqual([v.inst.tickSize, v.inst.priceDecimals], [0.05, 2]);
    desk.handle('rithmic', T('CBOT:ZSX6', at(13, 10, 5), 1000.25, 1, 'S', 'z1'));
    const z = ctx(model, 'rithmic|CBOT:ZSX6');
    assert.deepEqual([z.market.variableTick, z.sections.price.data.last.tick, z.sections.price.data.last.price], [true, 20005, 1000.25]);
    // Price identity: a different source with the same key is a different market id and is 404 until watched.
    assert.equal(model.marketContext('schwab|' + A).status, 404);
  } finally { await d.close(); }
});

test('sessions: observed totals with unknown-side volume, VWAP between ticks, price-to-VWAP, µs→ms, Chicago dates in CDT and CST', async () => {
  const d = await deskWith(at(13, 10, 21) / 1000);
  try {
    const { desk, model, live } = d;
    live(ID);
    // 2 B @25000 (100000), 3 S @25000.25 (100001), 5 unknown side @25000.50 (100002):
    // volume 10, buy 2, sell 3, unknown 5, delta −1; Σ tick×size = 200000 + 300003 + 500010 = 1,000,013 → 100001.3 ticks → VWAP 25000.325
    // (between ticks, not rounded onto the grid); last 100002 − 100001.3 = 0.7 ticks = 0.175 above VWAP.
    desk.handle('rithmic', T(A, at(13, 10, 5, 499), 25000, 2, 'B', 'a'));
    desk.handle('rithmic', T(A, at(13, 10, 10, 500), 25000.25, 3, 'S', 'b'));
    desk.handle('rithmic', T(A, at(13, 10, 20), 25000.5, 5, '', 'c'));
    const b = ctx(model, ID), s = b.sections.session;
    assert.equal(s.state, 'ok');
    assert.deepEqual([s.data.volume, s.data.buy, s.data.sell, s.data.unknown, s.data.delta, s.data.trades], [10, 2, 3, 5, -1, 3]);
    assert.deepEqual([s.data.vwap, s.data.vwapTicks, s.data.priceToVwapTicks, s.data.priceToVwap], [25000.325, 100001.3, 0.7, 0.175]);
    assert.match(s.data.vwapBasis, /cancelled prints excluded/);
    assert.equal(s.data.coverage, 'observed tape totals (history back-fill + live prints); not exchange totals');
    // The engine session: opened 2026-10-05 17:00 CDT = 22:00 UTC; trading date 2026-10-06; RTH 08:30–15:00 CDT = 13:30–20:00 UTC.
    assert.deepEqual([s.data.startMs, s.data.start, s.data.tradingDate, s.data.zone], [Date.UTC(2026, 9, 5, 22), '2026-10-05T22:00:00.000Z', '2026-10-06', 'America/Chicago']);
    assert.deepEqual(b.analysisPreset.session.rth.map(x => x.iso), ['2026-10-06T13:30:00.000Z', '2026-10-06T20:00:00.000Z']);
    assert.equal(b.timeZone, 'America/Chicago');
    // µs → ms: 13:10:05.000499 → 13:10:05.000; the tape's placement time is the max of source times, so the last print's own time is used.
    const p = b.sections.price.data.last;
    assert.deepEqual([p.sourceTimeMs, p.sourceTimeUs], [at(13, 10, 20) / 1000, at(13, 10, 20)]);
    assert.equal(b.sections.bars1m.data[0].startMs, at(13, 10) / 1000);
    // After the clocks go back (2026-11-01): a Monday 09:00 CST print belongs to the session that opened Sunday 17:00 CST = 23:00 UTC; RTH 14:30–21:00 UTC.
    const w = live(NID), nov = Date.UTC(2026, 10, 2, 15, 0, 0) * 1000;
    desk.handle('rithmic', T(N, nov, 25000, 1, 'B', 'n1'));
    const c = ctx(model, NID);
    assert.deepEqual([c.sections.session.data.start, c.sections.session.data.tradingDate], ['2026-11-01T23:00:00.000Z', '2026-11-02']);
    assert.deepEqual(c.analysisPreset.session.rth.map(x => x.iso), ['2026-11-02T14:30:00.000Z', '2026-11-02T21:00:00.000Z']);
    assert.equal(w.sessionStart, Date.UTC(2026, 10, 1, 23) * 1000);
    // Exchange volume is a separate provider figure, named as such, never the tape total.
    desk.handle('rithmic', ['TV', A, 123456, at(13, 10, 20)]);
    assert.deepEqual(ctx(model, ID).sections.session.data.exchangeVolume, { value: 123456, source: 'exchange', meaning: 'provider session volume (TV / minute bars) for the current session; not the observed tape total' });
    // No session established: a market with nothing applied has no session figures.
    const e = live('rithmic|CME:ESZ6'); e.sessionStart = 0;
    assert.deepEqual([ctx(model, 'rithmic|CME:ESZ6').sections.session.state, ctx(model, 'rithmic|CME:ESZ6').sections.session.reason], ['unavailable', 'no-session-established']);
  } finally { await d.close(); }
});

test('bars and footprint: literal OHLC / volume / delta / POC / imbalances; forming vs completed by the data clock; missing intervals; agree with the browser calculations', async () => {
  const d = await deskWith(at(13, 15, 0) / 1000 + 1000);
  try {
    const { desk, model, live, clock } = d;
    const m = live(ID);
    // 13:10:05 2 B @6000.00 (24000) · 13:10:40 3 S @6000.25 (24001) · 13:11:10 1 B @6000.50 (24002) · 13:14:59 4 S @6000.25 (24001)
    desk.handle('rithmic', T(A, at(13, 10, 5), 6000, 2, 'B', 'a')); desk.handle('rithmic', T(A, at(13, 10, 40), 6000.25, 3, 'S', 'b'));
    desk.handle('rithmic', T(A, at(13, 11, 10), 6000.5, 1, 'B', 'c')); desk.handle('rithmic', T(A, at(13, 14, 59), 6000.25, 4, 'S', 'd'));
    let b = ctx(model, ID);
    const b1 = b.sections.bars1m, b5 = b.sections.bars5m, f = b.sections.footprint5m;
    assert.equal(b1.state, 'ok');
    // 1 m bars: 13:10 o 6000 h 6000.25 l 6000 c 6000.25 vol 5 buy 2 sell 3 Δ −1 trades 2 · 13:11 1 B @6000.50 · 13:14 4 S @6000.25; 13:12 and 13:13 are missing, not flat.
    assert.deepEqual(b1.data.map(x => [x.start.slice(11, 16), x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell, x.unknown, x.delta, x.trades, x.state]), [
      ['13:10', 6000, 6000.25, 6000, 6000.25, 5, 2, 3, 0, -1, 2, 'completed'], ['13:11', 6000.5, 6000.5, 6000.5, 6000.5, 1, 1, 0, 0, 1, 1, 'completed'], ['13:14', 6000.25, 6000.25, 6000.25, 6000.25, 4, 0, 4, 0, -4, 1, 'forming']]); // the data clock is 13:14:59: the 13:14 bar is still forming
    assert.deepEqual([b1.data[0].endMs, b1.data[0].lastPrintMs, b1.coverage.missingIntervalsInWindow, b1.coverage.returned, b1.coverage.fewerBecause, b1.coverage.noFlatBars], [at(13, 11) / 1000, at(13, 10, 40) / 1000, 2, 3, 'session-has-fewer-bars', true]);
    // 5 m bar 13:10: o 6000 h 6000.50 l 6000 c 6000.25 vol 10 buy 3 sell 7 Δ −4; the data clock is 13:14:59 so it is still forming.
    assert.deepEqual(b5.data.map(x => [x.start.slice(11, 16), x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell, x.delta, x.trades, x.state]), [['13:10', 6000, 6000.5, 6000, 6000.25, 10, 3, 7, -4, 4, 'forming']]);
    // Footprint (1-tick rows): 24000 [sell 0, buy 2], 24001 [7, 0], 24002 [0, 1]; POC 24001 (7); sell imbalance at 24001 (bid 7 ≥ 3 × ask(24002) 1, and ≥ min 5); no buy imbalance (ask 2 and 1 < 5); no stack of 3.
    assert.equal(f.state, 'ok');
    assert.deepEqual([f.data.barStart.slice(11, 16), f.data.state, f.data.poc, f.data.barDelta, f.data.sessionCumulativeDelta, f.data.barVolume, f.data.prints], ['13:10', 'forming', 6000.25, -4, -4, 10, 4]);
    assert.deepEqual(f.data.rows, [{ price: 6000.25, tick: 24001, sell: 7, buy: 0, unknown: 0, buyImbalance: false, sellImbalance: true }]);
    assert.deepEqual([f.data.stacks, f.data.coverage.profileComplete, f.data.settings.imbalanceRatio, f.data.settings.imbalanceMin, f.data.settings.stack, f.data.settings.rowTicks], [{ buy: [], sell: [] }, true, 3, 5, 3, 1]);
    // The browser's BarBuilder (time 60 / 300) and footprint functions with the same settings give the same figures.
    const ui = new BarBuilder({ kind: 'time', seconds: 60 }, m.sessionStart); ui.update(m.tape);
    assert.deepEqual(ui.bars.map(x => [x.start, x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell]), b1.data.map(x => [x.startMs * 1000, x.open * 4, x.high * 4, x.low * 4, x.close * 4, x.volume, x.buy, x.sell]));
    const ui5 = new BarBuilder({ kind: 'time', seconds: 300 }, m.sessionStart); ui5.update(m.tape);
    const cells = footprintCells(ui5.bars[0], 1, { minSize: 0 });
    assert.equal(footprintPoc(cells.rows), f.data.pocTick);
    const imb = footprintImbalances(cells.rows, { imbalanceRatio: 3, imbalanceMin: 5, stacked: 3, compare: 'diagonal', zeroPolicy: 'minimum' }, 1);
    assert.deepEqual([[...imb.buy], [...imb.sell]], [[], [24001]]);
    // The exact edge: a BBO at 13:15:00.000 moves the data clock to the bar's end → the 13:10 bars complete; the current 5 m bar is 13:15 with no prints (an observed empty profile, not unavailable).
    desk.handle('rithmic', BB(A, 'B', 6000, 1, at(13, 15, 0)));
    clock.now = at(13, 15, 0) / 1000 + 1000;
    b = ctx(model, ID);
    assert.deepEqual([b.sections.bars5m.data[0].state, b.sections.bars1m.data.at(-1).state, b.readModel.dataTimeMs], ['completed', 'completed', at(13, 15, 0) / 1000]);
    assert.deepEqual([b.sections.footprint5m.state, b.sections.footprint5m.reason, b.sections.footprint5m.data.barStart.slice(11, 16), b.sections.footprint5m.data.rows, b.sections.footprint5m.data.prints, b.sections.footprint5m.data.sessionCumulativeDelta], ['ok', 'no-prints-in-current-bar', '13:15', [], 0, -4]);
    // Elapsed wall time alone never completes a bar: without new data the clock may be far ahead and the last bar still reads by the data clock.
    desk.handle('rithmic', T(A, at(13, 15, 30), 6000, 1, 'B', 'e'));
    clock.now = at(14, 0, 0) / 1000;
    b = ctx(model, ID);
    assert.deepEqual([b.sections.bars1m.data.at(-1).start.slice(11, 16), b.sections.bars1m.data.at(-1).state, b.sections.price.state, b.sections.price.reason, b.sections.price.data.stale], ['13:15', 'forming', 'stale', 'age-over-threshold', { last: true, bbo: true }]);
    assert.deepEqual([b.freshness.status, b.freshness.stale, b.freshness.unavailable], ['stale', ['price'], ['book', 'gex']]); // no book image was ever applied: unavailable, not stale
  } finally { await d.close(); }
});

test('quote-only stock: OHLC from level-1 last prices, volume only from provider minute bars, no aggressor delta, no VWAP, no footprint', async () => {
  const d = await deskWith(at(13, 12, 0) / 1000);
  try {
    const { desk, model, live } = d;
    live('schwab|US:QQQ');
    // Last prices 612.34 (13:10:05), 612.40 (13:10:30), 612.31 (13:11:10); Schwab minute bars: 13:10 volume 1500, none yet for 13:11.
    desk.handle('schwab', ['LP', 'US:QQQ', 612.34, at(13, 10, 5)]); desk.handle('schwab', ['LP', 'US:QQQ', 612.4, at(13, 10, 30)]); desk.handle('schwab', ['LP', 'US:QQQ', 612.31, at(13, 11, 10)]);
    desk.handle('schwab', ['MB', 'US:QQQ', at(13, 10), 612.3, 612.4, 612.3, 612.4, 1500]);
    const b = ctx(model, 'schwab|US:QQQ'), b1 = b.sections.bars1m, s = b.sections.session;
    assert.deepEqual([b1.state, b1.reason, b1.coverage.quoteOnly], ['partial', 'quote-only-source', true]);
    assert.deepEqual(b1.data.map(x => [x.start.slice(11, 16), x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell, x.delta, x.volumeSource, x.volumeComplete]), [['13:10', 612.34, 612.4, 612.34, 612.4, 1500, null, null, null, 'provider-minute-bars', true], ['13:11', 612.31, 612.31, 612.31, 612.31, null, null, null, null, null, false]]);
    assert.deepEqual([s.state, s.reason, s.data.volume, s.data.vwap, s.data.priceToVwap, s.data.quoteOnly, s.data.exchangeVolume.value, s.data.exchangeVolume.source], ['partial', 'quote-only-source', null, null, null, true, 1500, 'minute bars']);
    assert.deepEqual([b.sections.footprint5m.state, b.sections.footprint5m.reason, b.sections.footprint5m.data], ['unavailable', 'quote-only-source', null]);
    assert.deepEqual([b.sections.bars5m.data[0].volume, b.sections.bars5m.data[0].volumeMinutes, b.sections.bars5m.data[0].volumeComplete], [1500, 1, false]);
  } finally { await d.close(); }
});

test('replacement and corrections: history insertion, cancel, correction, session rollover, remove / re-add and an invalidation during a warm job each give the fresh calculation', async () => {
  const d = await deskWith(at(13, 20, 0) / 1000);
  try {
    const { desk, model, live, clock } = d;
    let m = live(ID);
    desk.handle('rithmic', T(A, at(13, 10, 5), 6000, 2, 'B', 'a')); desk.handle('rithmic', T(A, at(13, 12, 5), 6000.5, 1, 'B', 'c')); desk.handle('rithmic', T(A, at(13, 14, 59), 6000.25, 4, 'S', 'd'));
    let b = ctx(model, ID);
    assert.deepEqual(gotBars(b.sections.bars1m, m.inst), freshBars(m, 60, 30));
    const rev0 = b.readModel.revision.key;
    // History insertion: request 7 brings 13:10:40 3 S @6000.25 and 13:11:10 5 B @6000.75 (not yet on the tape); after HTE the 13:10 and 13:11 bars change.
    desk.openHistoryWindow('rithmic', m, 'subscribe', 0, 7);
    desk.handle('rithmic', ['T', A, 'H', at(13, 11, 10), 6000.75, 5, 'B', '', '', '', at(13, 11, 10), 0, 0, 7, 'h2']);
    desk.handle('rithmic', ['T', A, 'H', at(13, 10, 40), 6000.25, 3, 'S', '', '', '', at(13, 10, 40), 0, 0, 7, 'h1']);
    desk.handle('rithmic', ['HTE', 7, A, 0]);
    assert.deepEqual([m.historyState, m.historyLast.inserted, m.insertSeq], ['merged', 2, 1]);
    b = ctx(model, ID);
    assert.notEqual(b.readModel.revision.key, rev0);
    assert.deepEqual(gotBars(b.sections.bars1m, m.inst), freshBars(m, 60, 30));
    assert.deepEqual(b.sections.bars1m.data.map(x => [x.start.slice(11, 16), x.volume, x.delta, x.history]), [['13:10', 5, -1, true], ['13:11', 5, 5, true], ['13:12', 1, 1, false], ['13:14', 4, -4, false]]);
    // A cancel of d (4 S @6000.25): the 13:14 bar loses its only print → it is no longer a bar (cancelled prints count for nothing).
    desk.handle('rithmic', TX(A, at(13, 15), 'd'));
    b = ctx(model, ID);
    assert.deepEqual(gotBars(b.sections.bars1m, m.inst), freshBars(m, 60, 30));
    assert.deepEqual(b.sections.bars1m.data.map(x => x.start.slice(11, 16)), ['13:10', '13:11', '13:12']);
    assert.deepEqual([b.sections.session.data.volume, b.sections.session.data.corrections], [11, 1]); // 2 + 1 + 4 + 5 + 3 = 15, minus the cancelled 4
    // A correction of c (1 B @6000.50 → 3 S @6000.00): the 13:12 bar is now 3 S @6000, delta −3; the session delta follows.
    desk.handle('rithmic', TR(A, at(13, 15, 1), 'c', 6000, 3, 'S'));
    b = ctx(model, ID);
    assert.deepEqual(gotBars(b.sections.bars1m, m.inst), freshBars(m, 60, 30));
    assert.deepEqual([b.sections.bars1m.data[2].open, b.sections.bars1m.data[2].volume, b.sections.bars1m.data[2].delta, b.sections.bars1m.data[2].corrected, b.sections.session.data.delta], [6000, 3, -3, 1, 2 + 5 - 3 - 3]);
    // Session rollover: a print in the next session (2026-10-06 17:30 CDT = 22:30 UTC) restarts the session figures; the bars restart with it.
    const next = Date.UTC(2026, 9, 6, 22, 30) * 1000;
    desk.handle('rithmic', T(A, next, 6010, 2, 'B', 'n'));
    clock.now = next / 1000 + 500;
    b = ctx(model, ID);
    assert.deepEqual([b.sections.session.data.start, b.sections.session.data.volume, b.sections.session.data.tradingDate], ['2026-10-06T22:00:00.000Z', 2, '2026-10-07']);
    assert.deepEqual(b.sections.bars1m.data.map(x => [x.start.slice(0, 16), x.volume, x.priorSession]), [['2026-10-06T13:10', 5, true], ['2026-10-06T13:11', 5, true], ['2026-10-06T13:12', 3, true], ['2026-10-06T22:30', 2, false]]); // the tape keeps the earlier session: its bars are marked, not dropped
    assert.equal(b.sections.bars1m.coverage.priorSessionBars, 3);
    assert.deepEqual(gotBars(b.sections.bars1m, m.inst), freshBars(m, 60, 30));
    // Remove and re-add: the new Market object replaces the entry; its empty tape gives no bars, never the old market's.
    await desk.removeInstrument(ID);
    assert.equal(model.marketContext(ID).status, 404);
    m = live(ID);
    b = ctx(model, ID);
    assert.deepEqual([b.sections.bars1m.state, b.sections.bars1m.data, b.sections.price.state], ['unavailable', [], 'unavailable']);
    assert.equal(model.entries.get(ID).market, m);
    // Invalidation while a build is in progress: a tape beyond SYNC_ROWS warms cooperatively; a correction during the job
    // changes the revision; the finished bars equal a fresh calculation at the new revision, never the old plan.
    const base = Date.UTC(2026, 9, 7, 14, 0) * 1000;
    for (let i = 0; i < SYNC_ROWS + 15000; i++) desk.handle('rithmic', T(A, base + i * 60000, 6000 + ((i * 7) % 40) * 0.25, 1 + (i % 3), i % 2 ? 'B' : 'S', 'k' + i));
    clock.now = (base + (SYNC_ROWS + 15000) * 60000) / 1000;
    b = ctx(model, ID);
    assert.deepEqual([b.sections.bars1m.state, b.sections.bars1m.reason, b.sections.footprint5m.state, b.readModel.bars, b.freshness.warming], ['warming', 'read-model-warming', 'warming', 'warming', ['bars1m', 'bars5m', 'footprint5m']]);
    assert.ok(model.warming, 'a warm job is scheduled');
    await new Promise(r => setImmediate(r)); // one piece has run
    desk.handle('rithmic', TX(A, clock.now * 1000, 'k100')); // revision changes while warming
    const revMid = revisionOf(m);
    await waitWarm(model);
    b = ctx(model, ID);
    assert.deepEqual([b.sections.bars1m.state, b.readModel.revision.key], ['ok', revMid]);
    assert.deepEqual(gotBars(b.sections.bars1m, m.inst), freshBars(m, 60, 30));
    assert.deepEqual(gotBars(b.sections.bars5m, m.inst), freshBars(m, 300, 12));
    assert.equal(b.sections.bars1m.data.length, 30);
    assert.equal(model.metrics().warmJobs, 1);
  } finally { await d.close(); }
});

test('signals: growth under one id, revision / withdrawal / reinstatement, side meanings and evidence, > 25 rows truncated by update order, nothing drained', async () => {
  const d = await deskWith(at(13, 20, 0) / 1000);
  try {
    const { desk, model, live } = d;
    const m = live(ID);
    // A sweep: aggressor order 'x' trades 3 levels (24000, 24001, 24002: 2 + 1 + 1); the group closes when order 'y' prints.
    desk.handle('rithmic', T(A, at(13, 10, 5), 6000, 2, 'B', 'x1', 'x')); desk.handle('rithmic', T(A, at(13, 10, 5), 6000.25, 1, 'B', 'x2', 'x')); desk.handle('rithmic', T(A, at(13, 10, 5), 6000.5, 1, 'B', 'x3', 'x'));
    desk.handle('rithmic', T(A, at(13, 10, 6), 6000.5, 1, 'S', 'y1', 'y'));
    let f = ctx(model, ID).sections.orderFlow;
    assert.equal(f.state, 'ok');
    let sw = f.data.signals.find(s => s.kind === 'sweep');
    assert.deepEqual([sw.id, sw.side, sw.size, sw.price, sw.detail.fromPrice, sw.detail.toPrice, sw.detail.levels, sw.detail.grouping, sw.evidence, sw.status, sw.eventTimeMs], ['s1', 1, 4, 6000.5, 6000, 6000.5, 3, 'order-id', 'native-order-id', 'active', at(13, 10, 5) / 1000]);
    assert.match(sw.sideMeaning, /^aggressor direction/);
    // Absorption: 25 contracts of sell aggression at 6000.00 within the window, never traded through → side +1 (buyers absorbed selling); size grows with the same id.
    for (let i = 0; i < 5; i++) desk.handle('rithmic', T(A, at(13, 11, i), 6000, 5, 'S', 'ab' + i, 'z' + i));
    f = ctx(model, ID).sections.orderFlow;
    let ab = f.data.signals.find(s => s.kind === 'absorption');
    assert.deepEqual([ab.id, ab.side, ab.size, ab.price, ab.evidence, ab.status], ['a2', 1, 25, 6000, 'mbp-volume-rule', 'active']); // ids share one sequence: s1 then a2
    assert.match(ab.sideMeaning, /resting buyers at the bid absorbed sell aggression/);
    desk.handle('rithmic', T(A, at(13, 11, 6), 6000, 5, 'S', 'ab5', 'z5'));
    f = ctx(model, ID).sections.orderFlow; ab = f.data.signals.find(s => s.id === 'a2');
    assert.deepEqual([ab.size, ab.sizeChanges], [30, 2]);
    // A cancel of ab5 (5) keeps it (25 ≥ threshold 25): revised; a cancel of ab4 (20 < 25): withdrawn; a correction reinstating ab4 at 10: revised again, 30.
    desk.handle('rithmic', TX(A, at(13, 11, 7), 'ab5'));
    ab = ctx(model, ID).sections.orderFlow.data.signals.find(s => s.id === 'a2');
    assert.deepEqual([ab.status, ab.size, ab.revisions, ab.corrections], ['revised', 25, 1, 1]);
    desk.handle('rithmic', TX(A, at(13, 11, 8), 'ab4'));
    ab = ctx(model, ID).sections.orderFlow.data.signals.find(s => s.id === 'a2');
    assert.deepEqual([ab.status, ab.size, ab.withdrawnAtMs], ['withdrawn', 25, at(13, 11, 8) / 1000]); // a withdrawn signal keeps its last qualifying size (signals.mjs revise)
    desk.handle('rithmic', TR(A, at(13, 11, 9), 'ab4', 6000, 10, 'S'));
    ab = ctx(model, ID).sections.orderFlow.data.signals.find(s => s.id === 'a2');
    assert.deepEqual([ab.status, ab.size, ab.withdrawnAtMs, ab.lastRevision], ['revised', 30, null, { atMs: at(13, 11, 9) / 1000, size: 30 }]);
    // The withdrawn sweep: cancelling x1 leaves 2 levels → withdrawn (correction); its update revision moved it to the front of the window.
    desk.handle('rithmic', TX(A, at(13, 11, 10), 'x1'));
    f = ctx(model, ID).sections.orderFlow; sw = f.data.signals[0];
    assert.deepEqual([sw.id, sw.status, sw.detail.levels], ['s1', 'withdrawn', 2]);
    // 30 more sweeps (distinct aggressor ids, 3 levels each): 25 rows, highest update revision first, truncated, counts intact; the engine's dirty set is not drained.
    for (let k = 0; k < 30; k++) for (let j = 0; j < 3; j++) desk.handle('rithmic', T(A, at(13, 12, k), 6001 + j * 0.25, 1, 'B', 'g' + k + j, 'g' + k));
    desk.handle('rithmic', T(A, at(13, 13), 6001, 1, 'S', 'end', 'end'));
    const dirtyBefore = m.signals.dirty.size, versionBefore = m.signals.version;
    f = ctx(model, ID).sections.orderFlow;
    assert.deepEqual([f.data.signals.length, f.truncated, f.data.counts.sweep, f.data.counts.absorption, f.data.kept], [25, true, 31, 1, 32]);
    for (let i = 1; i < f.data.signals.length; i++) assert.ok(f.data.signals[i - 1].updateRevision > f.data.signals[i].updateRevision, 'descending update revision');
    assert.deepEqual([m.signals.dirty.size, m.signals.version], [dirtyBefore, versionBefore]);
    assert.ok(dirtyBefore > 0, 'the engine still has undrained changes for its clients');
    assert.match(f.data.dedupe, /identify a signal by id/);
    assert.ok(!JSON.stringify(f).includes('"orders":['), 'no raw order ids in the response');
    assert.ok(!JSON.stringify(f).includes('"corrections":["'), 'no raw trade ids in the response');
  } finally { await d.close(); }
});

test('GEX: cached result only, chain age over the 5-minute policy despite a recent computation, projection stated, absent is not-cached, no fetch / subscribe / refresh', async () => {
  const d = await deskWith(at(13, 20, 0) / 1000);
  try {
    const { desk, model, live, clock } = d;
    live(ID); live(NID);
    let calls = 0; for (const name of ['refresh', 'chainFor', 'add', 'tick', 'captureTick', 'seriesFor', 'heatmapFor']) desk.gex[name] = () => { calls++; throw Error('GET must not call GexService.' + name); };
    for (const s of desk.sources.values()) s.send = () => { calls++; throw Error('GET must not send to a source'); };
    assert.deepEqual([ctx(model, ID).sections.gex.state, ctx(model, ID).sections.gex.reason, ctx(model, ID).sections.gex.data], ['unavailable', 'not-cached', null]);
    // A result computed one minute after a chain captured 7 minutes ago: its own status said ok at compute time; the section is stale by chain age.
    const capturedAt = clock.now - 7 * 60e3, levels = Array.from({ length: 25 }, (_, i) => ({ kind: 'call_conc_' + (i + 1), label: 'Call Concentration #' + (i + 1), source: 610 + i, price: (610 + i) * 40.8, zeroDte: false }));
    desk.gex.results.set(ID, { market: ID, source: 'schwab', status: 'ok', label: 'QQQ options (Schwab) → MNQZ6', reason: 'chain 13:13:00 UTC · 2026-10-09, 2026-10-16 · MNQZ6 last / QQQ last', computedAt: capturedAt + 60e3, stamp: 's', capturedAt, underlying: 'QQQ', spot: 612.34, ratio: 40.8, projectedTo: 'MNQZ6', chainSymbol: 'QQQ',
      method: { ...GEX_METHOD, greeks: 'provider gamma and open interest (Schwab chain)', selection: 'nearest 2 expirations × 40 strikes within 45 days (TTD-V2 near2_40)', projection: 'ETF strike × (futures last / ETF last)' },
      levels, profile: new Array(80).fill(0), totals: { call: 1.5e9, put: -2.5e9, net: -1e9 }, contracts: 80, delayed: false, analytics: null, series: null, liveOptions: null });
    const g = ctx(model, ID).sections.gex;
    assert.deepEqual([g.state, g.reason, g.truncated, g.data.levels.length, g.data.levelCount, g.data.chainAgeMs, g.data.capturedAtMs, g.data.computedAtMs, g.data.status], ['stale', 'chain-age-over-threshold', true, 20, 25, 7 * 60e3, capturedAt, capturedAt + 60e3, 'ok']);
    assert.deepEqual(g.data.levels[0], { kind: 'call_conc_1', label: 'Call Concentration #1', sourceStrike: 610, price: 24888, zeroDte: false, value: null });
    assert.match(g.data.basis, /^projected ETF signed-GEX proxy: option strikes of QQQ mapped onto MNQZ6/);
    assert.deepEqual([g.data.method.id, g.data.method.sign, g.data.ratio, g.data.totals.net, g.data.profileStrikes, g.data.capturedAtMeaning], ['cumulative_strike_gex_proxy_v1', GEX_METHOD.sign, 40.8, -1e9, 80, 'chain receipt at the desk, not an exchange quote time']);
    assert.ok(!('analytics' in g.data) && !('series' in g.data) && !('profile' in g.data), 'whitelisted fields only');
    // Within the policy: a fresh chain is ok; a delayed flag passes through; a loading status is warming with no data claimed.
    desk.gex.results.get(ID).capturedAt = clock.now - 60e3; desk.gex.results.get(ID).delayed = true;
    assert.deepEqual([ctx(model, ID).sections.gex.state, ctx(model, ID).sections.gex.data.delayed], ['ok', true]);
    desk.gex.results.set(NID, { market: NID, source: 'schwab-fop', status: 'loading', reason: 'no priced futures options yet', levels: [], profile: [], delayed: null });
    assert.deepEqual([ctx(model, NID).sections.gex.state, ctx(model, NID).sections.gex.reason, ctx(model, NID).sections.gex.data.levels], ['warming', 'result-loading', []]);
    assert.equal(calls, 0, 'no provider, fetch, subscribe or refresh call from any read');
    assert.equal(desk.gex.watch.size, 0);
  } finally { await d.close(); }
});

test('read-only and coherence: repeated reads change nothing the desk owns; a missing section differs from an observed empty one; book levels and freshness', async () => {
  const d = await deskWith(at(13, 10, 7) / 1000, { reuseMs: LIMITS.reuseMs });
  try {
    const { desk, model, live, clock } = d;
    const m = live(ID);
    m.snapshot = () => { throw Error('market.snapshot() must not be called by a read'); };
    desk.handle('rithmic', QI(A, at(13, 10, 5), Array.from({ length: 30 }, (_, i) => [6000 - i * 0.25, i === 7 ? 90 : i === 2 ? 50 : 10 + i, 2, 0]), Array.from({ length: 30 }, (_, i) => [6000.25 + i * 0.25, i === 25 ? 300 : i === 1 ? 70 : 10 + i, 1, 0])));
    desk.handle('rithmic', BB(A, 'B', 6000, 10, at(13, 10, 6))); desk.handle('rithmic', BB(A, 'A', 6000.25, 11, at(13, 10, 6)));
    desk.handle('rithmic', T(A, at(13, 10, 6), 6000.25, 1, 'B', 't1'));
    const before = JSON.stringify([desk.settings, desk.markets.size, desk.watchers.size, desk.clients.size, m.flushedTrades, m.flushedFine, m.signals.dirty.size, m.statsDirty, m.bboDirty, m.book.changed.size, m.subscription, m.historyState, desk.gex.watch.size, desk.requests.size]);
    const b1 = ctx(model, ID), b2 = ctx(model, ID);
    assert.equal(JSON.stringify([desk.settings, desk.markets.size, desk.watchers.size, desk.clients.size, m.flushedTrades, m.flushedFine, m.signals.dirty.size, m.statsDirty, m.bboDirty, m.book.changed.size, m.subscription, m.historyState, desk.gex.watch.size, desk.requests.size]), before);
    assert.equal(b2.capturedAtMs, b1.capturedAtMs, 'a read within 250 ms reuses the capture and keeps its time');
    assert.notEqual(b2.responseId, b1.responseId);
    assert.ok(m.book.changed.size > 0 && m.flushedTrades === 0, 'the clients\' pending deltas are still pending');
    // Book: the 5 largest bids and asks within the nearest 20 levels per side; a level beyond the window (ask depth 26 = 300) is not seen.
    const bk = b1.sections.book;
    assert.equal(bk.state, 'ok');
    assert.deepEqual(bk.data.bids.map(x => [x.price, x.size, x.depth]), [[5998.25, 90, 8], [5999.5, 50, 3], [5995.25, 29, 20], [5995.5, 28, 19], [5995.75, 27, 18]]);
    assert.deepEqual(bk.data.asks.map(x => [x.price, x.size, x.depth]), [[6000.5, 70, 2], [6005, 29, 20], [6004.75, 28, 19], [6004.5, 27, 18], [6004.25, 26, 17]]);
    assert.deepEqual([bk.data.levelsAvailable, bk.data.levelsInWindow, bk.data.bbo.bid, bk.data.bbo.ask, bk.data.imageTimeMs, bk.data.levelsSourceTimeMs], [{ bids: 30, asks: 30 }, { bids: 20, asks: 20 }, { price: 6000, size: 10 }, { price: 6000.25, size: 11 }, at(13, 10, 5) / 1000, null]);
    assert.ok(!/"(heat|fine|coarse|tapeNotes|times|mbo levels|originals|lateSource|meta)":/.test(JSON.stringify(b1)) && !('levels' in b1.sections.book.data), 'no full book, heat series or tape in the response');
    // Observed empty vs missing: the order-flow list is observed empty ([]); GEX is unavailable (null + reason); a missing book side is partial.
    assert.deepEqual([b1.sections.orderFlow.state, b1.sections.orderFlow.data.signals, b1.sections.gex.state, b1.sections.gex.data], ['ok', [], 'unavailable', null]);
    assert.deepEqual([b1.freshness.status, b1.freshness.unavailable, b1.freshness.stale], ['partial', ['gex'], []]);
    // A feed gap: the price book waits for its image → the section is unavailable, not an empty valid book; the stale last values keep their times.
    desk.handle('rithmic', ['GAP', A]); clock.now += 300;
    const b3 = ctx(model, ID);
    assert.deepEqual([b3.sections.book.state, b3.sections.book.reason, b3.sections.book.data, b3.sections.price.data.last.sourceTimeMs], ['partial', 'book-rebuilding', b3.sections.book.data, at(13, 10, 6) / 1000]);
    assert.equal(b3.sections.book.data.wait.reason, 'feed gap');
    m.book.state = 'empty'; m.bookWait = { reason: 'subscribe', atUs: null };
    clock.now += 300;
    assert.deepEqual([ctx(model, ID).sections.book.state, ctx(model, ID).sections.book.reason], ['unavailable', 'awaiting-image']);
    // No ms rounding of an old quote onto now: the stale labels name the original times. Both components are 6 s old → stale.
    clock.now = at(13, 10, 6) / 1000 + 6000;
    const b4 = ctx(model, ID);
    assert.deepEqual([b4.sections.price.state, b4.sections.price.reason, b4.sections.price.data.stale, b4.sections.price.data.ageMs, b4.sections.price.data.last.sourceTimeMs, b4.ageMs < 5], ['stale', 'age-over-threshold', { last: true, bbo: true }, 6000, at(13, 10, 6) / 1000, true]);
    // A thin contract: a live quote with a print 8 s old is ok with the reason naming the old component; a market with a quote and no print yet is partial, its print staleness null.
    desk.handle('rithmic', BB(A, 'B', 6000, 10, clock.now * 1000)); clock.now += 2000;
    const b5 = ctx(model, ID);
    assert.deepEqual([b5.sections.price.state, b5.sections.price.reason, b5.sections.price.data.stale, b5.freshness.status === 'stale'], ['ok', 'last-print-age-over-threshold', { last: true, bbo: false }, false]);
    const qo = live('rithmic|CME:RTYZ6'); desk.handle('rithmic', BB('CME:RTYZ6', 'B', 2000, 1, clock.now * 1000)); void qo;
    assert.deepEqual([ctx(model, 'rithmic|CME:RTYZ6').sections.price.state, ctx(model, 'rithmic|CME:RTYZ6').sections.price.reason, ctx(model, 'rithmic|CME:RTYZ6').sections.price.data.stale], ['partial', 'no-print-yet', { last: null, bbo: false }]);
    // A simulated or replayed market is never a live market, by identity.
    const sim = desk.marketFor('sim|CME:ESZ6'); assert.equal(isLiveMarket(desk, 'sim|CME:ESZ6', sim), false);
    const rep = new Market(A); rep.source = 'rithmic'; rep.id = 'replay-1|' + A; rep.replayClock = () => 0; desk.markets.set(rep.id, rep);
    assert.equal(isLiveMarket(desk, rep.id, rep), false);
    assert.deepEqual([model.marketContext('sim|CME:ESZ6').status, model.marketContext('sim|CME:ESZ6').body.reason, model.marketContext(rep.id).body.reason], [404, 'market-not-live', 'market-not-live']);
    const disc = model.discovery();
    assert.deepEqual([disc.markets.map(x => x.id), disc.excluded, disc.readOnly, disc.mode], [[ID, 'rithmic|CME:RTYZ6'], { replays: 1, simulators: 1, other: 0 }, true, 'live']); // sorted by id; the thin-contract fixture above is live too
    // A malformed live market (no instrument object) is skipped, counted and logged, never fatal to the list; the count follows the markets the list could describe.
    const bad = live('rithmic|CME:YMZ6'); bad.inst = null; clock.now += 300;
    const d2 = model.discovery();
    assert.deepEqual([d2.markets.map(x => x.id), d2.marketCount, d2.truncated, d2.excluded.malformed], [[ID, 'rithmic|CME:RTYZ6'], 2, false, 1]);
    desk.markets.delete('rithmic|CME:YMZ6');
    // The book observation clock: a rejected first image (rp 5, no rows) stamps nothing; an applied image stamps; a later rejected one leaves it.
    const eu = live('rithmic|CME:6EZ6');
    desk.handle('rithmic', ['QI', 'CME:6EZ6', 5, at(13, 10, 7), [], []]);
    assert.deepEqual([model.observedOf(eu).bookMs, ctx(model, 'rithmic|CME:6EZ6').sections.book.state], [null, 'unavailable']);
    clock.now += 100; desk.handle('rithmic', ['QI', 'CME:6EZ6', 0, null, [[1.1, 5, 1, 0]], [[1.1005, 5, 1, 0]]]); // an applied image without a time still counts (the call site passes the image count from before the line)
    const stampedAt = model.observedOf(eu).bookMs; assert.equal(stampedAt, clock.now);
    // An image applied before the observer saw the market: a later print stamps no book time; a later applied image does.
    const pre = desk.marketFor('rithmic|CME:6JZ6'); pre.subscribed = true; pre.book.image([[1, 1, 1]], [[2, 1, 1]], at(13, 10, 7)); clock.now += 100;
    desk.handle('rithmic', T('CME:6JZ6', at(13, 10, 8), 0.0065, 1, 'B', 'j1'));
    assert.deepEqual([model.observedOf(pre).bookMs, model.observedOf(pre).tradeMs], [null, clock.now]);
    clock.now += 100; desk.handle('rithmic', ['QI', 'CME:6JZ6', 0, at(13, 10, 7), [[0.0065, 2, 1, 0]], [[0.00655, 2, 1, 0]]]); // same source time as the earlier image
    assert.equal(model.observedOf(pre).bookMs, clock.now);
    clock.now += 100; desk.handle('rithmic', ['QI', 'CME:6EZ6', 5, at(13, 10, 9), [], []]);
    assert.deepEqual([model.observedOf(eu).bookMs, ctx(model, 'rithmic|CME:6EZ6').sections.book.state, ctx(model, 'rithmic|CME:6EZ6').sections.book.reason], [stampedAt, 'unavailable', 'book-refused']); // the refused image keeps the earlier stamp and marks the book refused (DeskService.bookImageResult)
  } finally { await d.close(); }
});

test('budgets: cooperative slices, 4 cached markets, a removed market ends its job, 250 ms reuse, 2/s with a burst of 4, every bound inside 64 KiB, bounded derived memory', async () => {
  const d = await deskWith(at(13, 20, 0) / 1000);
  try {
    const { desk, model, live, clock } = d;
    const keys = ['CME:MNQZ6', 'CME:NQZ6', 'CME:ESZ6', 'CME:MESZ6', 'CME:RTYZ6'], base = Date.UTC(2026, 9, 6, 13, 0) * 1000;
    const heap0 = process.memoryUsage().heapUsed;
    for (const k of keys) { live('rithmic|' + k); for (let i = 0; i < 100000; i++) desk.handle('rithmic', T(k, base + i * 50000, 6000 + ((i * 7) % 60) * 0.25, 1 + (i % 5), i % 3 === 0 ? '' : i % 2 ? 'B' : 'S', k + i)); }
    const heapTapes = process.memoryUsage().heapUsed;
    clock.now = (base + 100000 * 50000) / 1000;
    // Five markets through the 4-entry cache: every first read warms; the slices stay short; the oldest entry is evicted.
    const slices = [];
    const origSlice = model.slice.bind(model); model.slice = e => { const t0 = performance.now(); const r = origSlice(e); slices.push(performance.now() - t0); return r; };
    for (const k of keys) { const r = ctx(model, 'rithmic|' + k); assert.equal(r.sections.bars1m.state, 'warming'); await waitWarm(model); assert.equal(ctx(model, 'rithmic|' + k).sections.bars1m.state, 'ok'); }
    assert.equal(model.entries.size, LIMITS.entries);
    assert.equal(model.entries.has('rithmic|CME:MNQZ6'), false, 'the least recently used entry was evicted');
    assert.ok(slices.length >= keys.length, 'every first read warmed in a job: ' + slices.length + ' slices'); // 100 k synthetic prints take one or two 5 ms slices on this PC; a full day takes many
    assert.ok(Math.max(...slices) < SLICE_MS * 8, 'longest slice ' + Math.max(...slices).toFixed(1) + ' ms'); // SLICE_MS plus one chunk's overshoot (CI machines vary)
    for (const e of model.entries.values()) { assert.ok(e.bars60.builder.bars.length <= LIMITS.bars1m + 2 && e.bars300.builder.bars.length <= LIMITS.bars5m + 2, 'bars trimmed to the window'); }
    // Derived storage is measured, not inferred from a heap delta (which GC makes noise): the serialized size of every cached entry's bars and footprint maps.
    let derivedBytes = 0; for (const e of model.entries.values()) { const { market: _m, ...derived } = e; derivedBytes += serialize(derived).length; }
    // 4 markets × (32 + 14) bars with footprint maps and a cached response: well under 2 MiB; a builder that retained per-row state for 100,000 prints would exceed it.
    assert.ok(derivedBytes > 0 && derivedBytes < 2 * 1024 * 1024, 'derived state for 4 markets: ' + derivedBytes + ' bytes');
    const heapDerived = derivedBytes; void heap0; void heapTapes;
    // A market removed during its warm job: the job stops at its next piece and nothing is kept for it.
    const victim = 'rithmic|CME:MNQZ6'; const m = desk.markets.get(victim);
    desk.handle('rithmic', TX('CME:MNQZ6', clock.now * 1000, 'CME:MNQZ60')); // revision change: the next read warms again
    assert.equal(ctx(model, victim).sections.bars1m.state, 'warming');
    assert.equal(model.warming?.id, victim);
    await desk.removeInstrument(victim);
    await new Promise(r => setImmediate(r)); await new Promise(r => setImmediate(r));
    assert.equal(model.warming, null, 'the warm job ended when its market went');
    model.discovery(); // any read sweeps entries whose market is gone (no timer does)
    assert.equal(model.entries.has(victim), false);
    assert.equal(desk.markets.has(victim), false); void m;
    // 250 ms reuse keeps the capture; past it a new capture is taken (with a fresh revision check).
    model.reuseMs = LIMITS.reuseMs; const a1 = ctx(model, 'rithmic|CME:NQZ6'); clock.now += 200; const a2 = ctx(model, 'rithmic|CME:NQZ6'); clock.now += 100; const a3 = ctx(model, 'rithmic|CME:NQZ6');
    assert.deepEqual([a2.capturedAtMs === a1.capturedAtMs, a2.ageMs, a3.capturedAtMs > a1.capturedAtMs, a3.ageMs], [true, 200, true, 0]); model.reuseMs = 0;
    // Rate limit: a burst of 4 is admitted, the 5th waits ≥ 1 s; half a second later one more token has accrued.
    model.bucket = { tokens: LIMITS.burst, at: clock.now };
    assert.deepEqual([model.admit(), model.admit(), model.admit(), model.admit(), model.admit()], [0, 0, 0, 0, 1]);
    clock.now += 500; assert.deepEqual([model.admit(), model.admit()], [0, 1]);
    // Every bound at once stays inside 64 KiB: 30 + 12 bars, 20 imbalance rows, 25 signals, 5 + 5 levels, 20 GEX levels, long labels.
    const k = 'CME:ESZ6', id = 'rithmic|' + k, e = desk.markets.get(id);
    for (let j = 0; j < 30; j++) for (let l = 0; l < 3; l++) desk.handle('rithmic', T(k, clock.now * 1000 + j * 1000, 6020 + l * 0.25, 9, 'B', 'sw' + j + l, 'sw' + j));
    desk.handle('rithmic', T(k, clock.now * 1000 + 31000, 6020, 1, 'S', 'swend', 'swend'));
    for (let r = 0; r < 40; r++) { desk.handle('rithmic', T(k, clock.now * 1000 + 40000 + r * 10, 6030 + r * 0.25, 30, 'B', 'imb' + r)); desk.handle('rithmic', T(k, clock.now * 1000 + 40000 + r * 10 + 5, 6030 + r * 0.25, 1, 'S', 'imbs' + r)); }
    desk.handle('rithmic', QI(k, clock.now * 1000, Array.from({ length: 40 }, (_, i) => [6030 - i * 0.25, 100 + i, 3, 0]), Array.from({ length: 40 }, (_, i) => [6030.25 + i * 0.25, 100 + i, 3, 0])));
    desk.handle('rithmic', BB(k, 'B', 6030, 100, clock.now * 1000)); desk.handle('rithmic', BB(k, 'A', 6030.25, 100, clock.now * 1000));
    desk.gex.results.set(id, { market: id, source: 'schwab', status: 'ok', label: 'SPY options (Schwab) → ESZ6 with a long label '.repeat(2), reason: 'chain 13:00:00 UTC · 2026-10-09, 2026-10-16 · ESZ6 last / SPY last · '.repeat(3), computedAt: clock.now, capturedAt: clock.now, underlying: 'SPY', spot: 600, ratio: 10, projectedTo: 'ESZ6', chainSymbol: 'SPY', method: { ...GEX_METHOD, greeks: 'g'.repeat(120), selection: 's'.repeat(120), projection: 'p'.repeat(80) },
      levels: Array.from({ length: 25 }, (_, i) => ({ kind: 'call_conc_' + (i + 1), label: 'Call Concentration #' + (i + 1) + ' with a long label', source: 600 + i, price: 6000 + i * 10, zeroDte: i % 2 === 0, value: 1e9 + i })), profile: [], totals: { call: 1, put: -1, net: 0 }, contracts: 80, delayed: false, liveOptions: { symbols: 'SPY', at: clock.now, updated: true, flow: {} } });
    clock.now += 60000; await waitWarm(model); let full = ctx(model, id); if (full.sections.bars1m.state === 'warming') { await waitWarm(model); full = ctx(model, id); }
    const text = JSON.stringify(full);
    assert.deepEqual([full.sections.bars1m.data.length, full.sections.bars5m.data.length, full.sections.orderFlow.data.signals.length, full.sections.book.data.bids.length, full.sections.gex.data.levels.length], [LIMITS.bars1m, LIMITS.bars5m, LIMITS.signals, LIMITS.bookLevels, LIMITS.gexLevels]);
    assert.ok(full.sections.footprint5m.data.rows.length === LIMITS.footprintRows && full.sections.footprint5m.truncated, 'footprint rows at the bound: ' + full.sections.footprint5m.data.rows.length);
    assert.ok(text.length < LIMITS.responseBytes, 'response bytes ' + text.length + ' < ' + LIMITS.responseBytes);
    assert.ok(text.length > 20000, 'a real worst case was built: ' + text.length);
    assert.ok(!/NaN|Infinity/.test(text), 'finite numbers only');
    void e;
    console.log('[budgets] worst-case response ' + text.length + ' bytes; derived state for 4 markets ' + heapDerived + ' bytes (serialized bars); ' + slices.length + ' warm slices, longest ' + Math.max(...slices).toFixed(1) + ' ms');
  } finally { await d.close(); }
});

test('source text never reaches a response: refusal text, source reasons, book reasons, GEX text and a hostile instrument description are withheld as fixed codes', async () => {
  const d = await deskWith(at(13, 10, 6) / 1000);
  try {
    const { desk, model, live, clock } = d;
    const m = live(ID);
    const hostile = 'Rithmic SDK exception: mrv error : 13 at C:\\bridge\\x.cs <script>alert(1)</script> token=abc.def';
    desk.handle('rithmic', T(A, at(13, 10, 5), 25000, 1, 'B', 'p1')); desk.handle('rithmic', BB(A, 'B', 25000, 1, at(13, 10, 5))); desk.handle('rithmic', BB(A, 'A', 25000.25, 1, at(13, 10, 5)));
    desk.handle('rithmic', ['S', 'degraded', hostile, hostile, hostile, 13]); // the source status carries the SDK text (service.mjs sourceState)
    m.subscription = { state: 'refused', reason: hostile }; m.subscribed = false; // an ACK refusal's text
    m.bookWait = { reason: hostile, atUs: at(13, 10, 5) }; m.book.state = 'rebuilding';
    m.sourceAlert = { detail: hostile, message: hostile, code: 13, at: clock.now };
    m.inst = { ...m.inst, description: 'bad\u0007desc ' + hostile, type: 'Future\u0000' };
    desk.gex.results.set(ID, { market: ID, source: 'schwab', status: 'ok', label: hostile, reason: hostile, computedAt: clock.now, capturedAt: clock.now, underlying: hostile, chainSymbol: 'QQQ', projectedTo: 'MNQZ6', spot: 1, ratio: 2, method: { ...GEX_METHOD, greeks: hostile }, levels: [{ kind: hostile, label: hostile, source: 1, price: 2, zeroDte: false }], profile: [], totals: null, contracts: 1, delayed: null, liveOptions: { symbols: hostile, at: clock.now, updated: true } });
    const b = ctx(model, ID), text = JSON.stringify(b), disc = JSON.stringify(model.discovery());
    for (const needle of ['mrv error', 'C:\\\\', '<script>', 'token=', 'SDK exception', 'bad\u0007']) { assert.ok(!text.includes(needle), 'context carries ' + needle); assert.ok(!disc.includes(needle), 'discovery carries ' + needle); }
    assert.deepEqual([b.feeds.rithmic.state, b.feeds.rithmic.reason, b.subscription, b.sourceAlert.code, b.sections.book.data.wait.reason, b.market.description, b.market.type], ['degraded', 'source-text-withheld', { state: 'refused', reason: 'source-refused', subscribed: false }, 13, 'source-text-withheld', 'label-withheld', 'label-withheld']);
    assert.deepEqual([b.sections.gex.data.label, b.sections.gex.data.summaryWithheld, b.sections.gex.data.underlying, b.sections.gex.data.method.greeks, b.sections.gex.data.levels[0].kind, b.sections.gex.data.levels[0].label, b.sections.gex.data.liveOptions.symbols], ['label-withheld', true, null, 'label-withheld', 'source-text-withheld', 'label-withheld', null]);
    // Ordinary desk ids and labels pass unchanged: source reasons, book reasons, mixed-case market modes, level kinds, the GEX unit text, expected-move labels, the futures-option label.
    assert.deepEqual([fixedCode('login-complete'), fixedCode('feed gap'), fixedCode(null), fixedCode('Pre-Open'), fixedCode('em_day_hi_1'), boundedLabel('Micro E-mini Nasdaq-100 Dec 2026'), boundedLabel('QQQ options (Schwab) → MNQZ6'), boundedLabel(GEX_METHOD.units), boundedLabel('EM Day +1σ'), boundedLabel('EM 30m −1σ'), boundedLabel('NQ futures options (Schwab stream · Black-76 by TradeDesk)')],
      ['login-complete', 'feed gap', null, 'Pre-Open', 'em_day_hi_1', 'Micro E-mini Nasdaq-100 Dec 2026', 'QQQ options (Schwab) → MNQZ6', GEX_METHOD.units, 'EM Day +1σ', 'EM 30m −1σ', 'NQ futures options (Schwab stream · Black-76 by TradeDesk)']);
    desk.handle('rithmic', ['MM', A, 'Pre-Open']);
    assert.equal(ctx(model, ID).sections.price.data.session.marketMode, 'Pre-Open');
    // The observation clock moves only when Market.apply accepted a print: a history row (cb H), a dropped print (no size), a trade image and a
    // level update before the book's image stamp nothing; a Schwab last price (LP) does.
    const before = ctx(model, ID).sections.price.data.last.observedMs; clock.now += 1000;
    desk.openHistoryWindow('rithmic', m, 'subscribe', 0, 9); desk.handle('rithmic', ['T', A, 'H', at(13, 9, 0), 24999, 1, 'B', '', '', '', at(13, 9, 0), 0, 0, 9, 'h9']);
    desk.handle('rithmic', ['T', A, 'U', at(13, 10, 7), 24999, 0, 'B', '', '', '', at(13, 10, 7), 0, 0, 0, 'drop']); desk.handle('rithmic', ['T', A, 'I', 0, 24990, null, '', '', '', '', 0, 0, 0, 0, '']);
    assert.equal(ctx(model, ID).sections.price.data.last.observedMs, before);
    const q = live('schwab|US:QQQ'); desk.handle('schwab', ['LP', 'US:QQQ', 612.34, at(13, 10, 5)]);
    assert.equal(ctx(model, 'schwab|US:QQQ').sections.price.data.last.observedMs, clock.now); void q;
    // The last price is one retained observation: a correction of the last trade shows the corrected price, size and flag together (never Market.lastTick with a corrected row).
    desk.handle('rithmic', TR(A, at(13, 10, 8), 'p1', 25010, 3, 'S'));
    const lp = ctx(model, ID).sections.price.data.last;
    assert.deepEqual([lp.price, lp.size, lp.side, lp.flags.corrected, lp.provenance, m.lastTick], [25010, 3, -1, true, 'live-print', 99960]); // lastTick is still the trade image's 24990: not used
    // A trade image alone (no print yet) is a price reference without times or size.
    const img = live('rithmic|CME:ESZ6'); desk.handle('rithmic', ['T', 'CME:ESZ6', 'I', 0, 6000, null, '', '', '', '', 0, 0, 0, 0, '']); img.bbo.time = 0;
    const il = ctx(model, 'rithmic|CME:ESZ6').sections.price.data.last;
    assert.deepEqual([il.price, il.provenance, il.sourceTimeMs, il.size, il.flags], [6000, 'trade-image', null, null, null]);
    // A futures-option result is classified by its source, not by comparing symbol conventions (/NQZ26 vs NQZ6).
    desk.gex.results.set('rithmic|CME:ESZ6', { market: 'rithmic|CME:ESZ6', source: 'schwab-fop', status: 'ok', label: 'ES futures options (Schwab stream)', computedAt: clock.now, capturedAt: clock.now, underlying: '/ESZ26', spot: 6000, ratio: 1, projectedTo: 'ESZ6', method: GEX_METHOD, levels: [], profile: [], delayed: false });
    assert.match(ctx(model, 'rithmic|CME:ESZ6').sections.gex.data.basis, /^options on the future \(Schwab futures-option quotes/);
  } finally { await d.close(); }
});

test('preset and revision are declared, not inferred from a chart window', () => {
  assert.deepEqual([PRESET.id, PRESET.bars, PRESET.sizeFilter, PRESET.footprint.rowTicks, PRESET.footprint.imbalanceRatio, PRESET.footprint.imbalanceMin, PRESET.footprint.stack, PRESET.footprint.compare, PRESET.footprint.zero], ['traderbot-live-v1', [60, 300], 0, 1, 3, 5, 3, 'diagonal', 'minimum']);
  const m = new Market(A); m.source = 'rithmic'; m.id = ID; m.sessionStart = H13;
  assert.equal(revisionOf(m), '0:0:' + H13 + ':CME:MNQZ6:0.25');
});

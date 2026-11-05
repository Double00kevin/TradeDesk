// Futures through Schwab as desk markets (Kevin, November 3, 2026). The rows and records below are Schwab's real replies from that evening
// (docs/handoff/2026-11-03-schwab-samples.md); the expected desk lines are worked out from them by hand, not from the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { temp, deskFor, shutdown } from './helpers/replay-fixtures.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { MemoryCredStore } from '../server/desk/credstore.mjs';
import { Market } from '../server/desk/market.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { GexService } from '../server/desk/gex.mjs';
import { Recorder } from '../server/desk/recorder.mjs';
import { DayKeyframes, dayRange, dayContext } from '../server/desk/day-keyframes.mjs';
import { readKeyframe, readDayManifest } from '../server/desk/keyframes.mjs';
import { replayInstrument } from '../server/desk/replay-worker.mjs';
import { decodeState } from '../server/desk/checkpoint.mjs';
import { applyReplayLine, seedInstrument } from '../server/desk/replay-apply.mjs';
import { SchwabSource, schwabFutureName, deskFutureSymbol, futureCloseDate, futureFields, futureChartBar } from '../server/desk/schwab.mjs';
import { capabilityMatrix, regimeUnavailableText } from '../src/core/capabilities.mjs';
import { contractInfo } from '../src/core/reference.mjs';
import { makeInstrument } from '../src/core/instrument.mjs';

const NOV3 = Date.UTC(2026, 10, 3, 18), settle = (ms = 5) => new Promise(r => setTimeout(r, ms));
// GET /quotes for /ES, real but for the times.
const ES = { assetMainType: 'FUTURE', realtime: true, ssid: 75392056, symbol: '/ESZ26',
  quote: { askPrice: 7541.75, askSize: 5, bidPrice: 7541.25, bidSize: 9, closePrice: 7596.75, highPrice: 7633.5, lastPrice: 7541.5, lastSize: 7, lowPrice: 7535.75, mark: 7540.75, netChange: -55.25, openInterest: 1963799, openPrice: 7610.25, quoteTime: 1793755883249, securityStatus: 'Normal', tick: 0.25, tickAmount: 12.5, totalVolume: 106537, tradeTime: 1793755883199 },
  reference: { description: 'E-mini S&P 500 Index Futures,Dec-2026,ETH', exchange: '@', exchangeName: 'XCME', futureExpirationDate: 1797570000000, futureIsActive: true, futureMultiplier: 50, futurePriceFormat: 'D,D', futureSettlementPrice: 7596.75, futureTradingHours: 'CME_EQUITIES()', product: '/ES' } };
const PL = { assetMainType: 'FUTURE', realtime: true, symbol: '/PLF27', quote: { lastPrice: 1428, tick: 0.1, bidPrice: 1427.9, askPrice: 1428.1, closePrice: 1420 }, reference: { description: 'Platinum Futures,Jan-2027, ETH', exchangeName: 'XNYM', futureExpirationDate: 1800000000000, futureMultiplier: 50, product: '/PL' } };
const ZS = { assetMainType: 'FUTURE', symbol: '/ZSF27', quote: { lastPrice: 1207, tick: 0.25 }, reference: { description: 'Soybean Futures,Jan-2027,ETH', exchangeName: 'XCBT', futureExpirationDate: 1799902800000, futureMultiplier: 50, product: '/ZS' } };
// LEVELONE_FUTURES and CHART_FUTURES, real records.
const ES_L1 = { 1: 7540.75, 2: 7541, 3: 7541, 4: 6, 5: 4, 6: '?', 7: '?', 8: 106526, 9: 2, 10: 1793755882027, 11: 1793755881777, 12: 7633.5, 13: 7535.75, 14: 7596.75, 15: '@', 16: 'E-mini S&P 500 Index Futures,Dec-2026,ETH', 17: '?', 18: 7610.25, 19: -55.75, 20: -0.73386646, 21: 'XCME', 22: 'Normal', 23: 1963799, 24: 7540.75, 25: 0.25, 26: 12.5, 27: '/ES', 28: 'D,D', 29: 'CME_EQUITIES()', 30: false, 31: 50, 32: true, 33: 7596.75, 34: '', 35: 1797570000000, key: '/ESZ26', delayed: false, assetMainType: 'FUTURE' };
const ZN_L1 = { 1: 106.8125, 2: 106.828125, 3: 106.8125, 4: 267, 5: 833, 8: 176669, 9: 1, 10: 1793755879901, 11: 1793755879248, 12: 106.890625, 13: 106.390625, 14: 106.5, 18: 106.421875, 19: 0.3125, 22: 'Normal', 23: 5971869, 24: 106.8125, 25: 0.015625, key: '/ZNZ26', delayed: false };
const J6_L1 = { 1: 0.006349, 2: 0.0063495, 3: 0.0063495, 4: 34, 5: 6, 8: 27420, 9: 6, 10: 1793755880956, 11: 1793755877235, 12: 0.006351, 13: 0.006319, 14: 0.00632, 18: 0.0063215, 23: 378538, 25: 5e-7, key: '/6JZ26', delayed: false };
const ZN_CHART = { 1: 1793755800000, 2: 106.8125, 3: 106.8125, 4: 106.796875, 5: 106.796875, 6: 739, seq: 2757, key: '/ZNZ26' };

/** A source on a fake stream, with Schwab's /quotes answering from `rows` by contract or root. */
function source({ rows = { '/ESZ26': ES, '/ES': ES, '/PLF27': PL, '/PL': PL, '/ZSF27': ZS, '/ZS': ZS }, now = NOV3 } = {}) {
  const s = new SchwabSource({ store: new MemoryCredStore(), fetch: async () => { throw Error('no network in this test'); }, WebSocketImpl: null, log: () => {}, now: () => now });
  const stream = { subs: [], unsubs: [], subscribe(service, key, fields) { this.subs.push([service, key, fields]); }, unsubscribe(service, key) { this.unsubs.push([service, key]); }, subscribeMany() {}, unsubscribeMany() {}, close() {} };
  const lines = [], asked = []; s.stream = stream; s.onLine(l => lines.push(l));
  s.api.quotes = async syms => { asked.push(syms); const out = {}; for (const n of syms) { if (rows[n] === 'fail') throw Error('http-500'); if (rows[n]) out[rows[n].symbol] = rows[n]; else (out.errors ??= { invalidSymbols: [] }).invalidSymbols.push(n); } return out; };
  return { s, stream, lines, asked };
}
const of = (lines, type) => lines.filter(l => l[0] === type);
const sub = async (x, ex, sym, id = 5) => { x.s.send({ op: 'sub', id, ex, sym }); await settle(); };

test('names: the desk\'s contract and Schwab\'s, both ways, in the years the desk reads', () => {
  for (const [desk, name] of [['ESZ6', '/ESZ26'], ['6EH7', '/6EH27'], ['M2KZ6', '/M2KZ26'], ['ZSF7', '/ZSF27'], ['10YX6', '/10YX26'], ['esz6', '/ESZ26'], ['ESZ26', '/ESZ26'], ['ESZ5', '/ESZ25']]) assert.equal(schwabFutureName(desk, NOV3), name, desk);
  for (const notOne of ['ES', '6E', 'SPY', 'M2K', '', null]) assert.equal(schwabFutureName(notOne, NOV3), null, String(notOne));
  assert.equal(schwabFutureName('ESZ6', Date.UTC(2027, 0, 5, 18)), '/ESZ26', 'in January the old contract is still last year');
  for (const [name, desk] of [['/ESZ26', 'ESZ6'], ['/ZSF27', 'ZSF7'], ['/6EZ26', '6EZ6'], ['/10YX26', '10YX6'], ['/CLZ26', 'CLZ6']]) assert.equal(deskFutureSymbol(name, NOV3), desk, name);
  for (const notOne of ['/ES', 'ESZ26', '/ESZ26:XCME', 'EUR/USD', null]) assert.equal(deskFutureSymbol(notOne, NOV3), null, String(notOne));
  // Every contract Schwab listed, far ones too, comes back to itself, and the desk's own table reads the year Schwab means.
  for (const name of ['/ESZ26', '/ESZ31', '/GCM32', '/GCZ29', '/GCV28', '/ZSX30', '/ZSQ29', '/EMDZ27', '/PLF27']) {
    const desk = deskFutureSymbol(name, NOV3), info = contractInfo(desk, { today: new Date(NOV3) });
    assert.equal(schwabFutureName(desk, NOV3), name, name + ' as ' + desk);
    assert.equal(info.year, 2000 + Number(name.slice(-2)), name + ' as ' + desk + ' reads ' + info.label);
    assert.equal(info.status === 'ambiguous', false, name);
  }
});

test('a market: Schwab\'s real records become lines under the desk\'s own name, nothing under US', async () => {
  const x = source(); await sub(x, 'CME', 'ESZ6');
  assert.deepEqual(x.asked[0], ['/ESZ26']);
  assert.deepEqual(of(x.lines, 'ACK').at(-1), ['ACK', 5, 'sub', true, '']);
  assert.deepEqual(x.stream.subs.map(r => [r[0], r[1]]), [['LEVELONE_FUTURES', '/ESZ26'], ['CHART_FUTURES', '/ESZ26']]);
  const ref = of(x.lines, 'REF')[0][3];
  assert.deepEqual(ref.slice(0, 9), ['CME', 'ESZ6', 'E-mini S&P 500 Index Futures,Dec-2026,ETH', 'ES', 'Future', '20261218', '', 'USD', 50]);
  assert.deepEqual(ref.slice(13, 15), ['CME', 'ESZ6']);
  assert.equal(of(x.lines, 'INC').length, 0, 'ES is in the desk\'s table');
  assert.equal(of(x.lines, 'BB').length, 2, 'the first REST quote');
  x.lines.length = 0;
  // A price change only: fields arrive when they change.
  x.s.data('LEVELONE_FUTURES', 1793755882100, [ES_L1]);
  const t = 1793755882027 * 1000, key = 'CME:ESZ6';
  assert.deepEqual(x.lines.find(l => l[0] === 'BB' && l[2] === 'B'), ['BB', key, 'B', 7540.75, 6, 0, 0, t, 'U']);
  assert.deepEqual(x.lines.find(l => l[0] === 'BB' && l[2] === 'A'), ['BB', key, 'A', 7541, 4, 0, 0, t, 'U']);
  assert.deepEqual(of(x.lines, 'LP'), [['LP', key, 7541, 1793755881777 * 1000]]);
  assert.deepEqual(of(x.lines, 'TV'), [['TV', key, 106526, t, 'U']]);
  assert.equal(x.lines.some(l => typeof l[1] === 'string' && l[1].startsWith('US:')), false);
  assert.equal(x.lines.some(l => JSON.stringify(l).includes('/ESZ26')), false, 'Schwab\'s name stays inside the connection');
  x.lines.length = 0;
  x.s.data('LEVELONE_FUTURES', 1793755883000, [{ key: '/ESZ26', 3: 7541.25, 11: 1793755882900 }]);
  assert.deepEqual(x.lines.map(l => l[0]), ['LP'], 'only what changed');
  assert.deepEqual(of(x.lines, 'LP')[0], ['LP', key, 7541.25, 1793755882900 * 1000]);
  // What the page reads for this market is under the name in its market id.
  assert.equal(x.s.facts.delayed.ESZ6, false); assert.equal(x.s.facts.quotes.ESZ6.status, 'Normal');
  assert.equal('/ESZ26' in x.s.facts.delayed, false);
});

test('lines reach the real market on the right grid: a treasury in 64ths, the yen, and minute volume', () => {
  const zn = new Market('CBOT:ZNZ6', {}), j6 = new Market('CME:6JZ6', {});
  const x = source(); x.s.named.set('/ZNZ26', { key: 'CBOT:ZNZ6', exchange: 'CBOT', symbol: 'ZNZ6', root: 'ZN' }); x.s.named.set('/6JZ26', { key: 'CME:6JZ6', exchange: 'CME', symbol: '6JZ6', root: '6J' }); x.s.subs.add('/ZNZ26'); x.s.subs.add('/6JZ26');
  x.s.data('LEVELONE_FUTURES', 1793755880000, [ZN_L1, J6_L1]); x.s.data('CHART_FUTURES', 1793755880000, [ZN_CHART]);
  for (const l of x.lines) (l[1] === 'CBOT:ZNZ6' ? zn : j6).apply(l);
  // 106.8125 is 106 and 52/64 = 6836 ticks of 1/64; 106.828125 one tick above. 0.0063495 is 12699 ticks of 0.0000005.
  assert.equal(zn.tape.tick[zn.tape.length - 1], 6836); assert.equal(zn.bbo.bid, 6836); assert.equal(zn.bbo.ask, 6837);
  assert.equal(j6.tape.tick[j6.tape.length - 1], 12699); assert.equal(j6.bbo.bid, 12698);
  assert.equal(zn.tape.flags[zn.tape.length - 1], 4, 'a price-only print: no size and no side are invented');
  assert.equal(zn.minuteVolume.get(1793755800000 * 1000), 739);
  assert.deepEqual(x.lines.filter(l => l[0] === 'MB'), [['MB', 'CBOT:ZNZ6', 1793755800000 * 1000, 106.8125, 106.8125, 106.796875, 106.796875, 739]]);
  assert.equal(zn.stats.openInterest, 5971869);
  assert.deepEqual(futureChartBar({ key: '/ESZ26' }), null);
  assert.deepEqual(futureFields({ 1: 'x', 22: ' ', 3: 5 }), { last: 5 });
});

test('a product outside the desk\'s table: the tick from Schwab comes before any price, and the market draws on it', async () => {
  const x = source(); await sub(x, 'NYMEX', 'PLF7');
  const order = x.lines.map(l => l[0]);
  assert.ok(order.indexOf('INC') >= 0 && order.indexOf('INC') < order.indexOf('REF'), order.join());
  assert.ok(order.indexOf('LP') < 0 || order.indexOf('INC') < order.indexOf('LP'), order.join());
  assert.deepEqual(of(x.lines, 'INC')[0], ['INC', 5, 'NYMEX:PLF7', 0, [[null, '', null, '', 0.1, 1]]]);
  // Through the service's own handling: the tick, the decimals and the point value.
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' }); desk.saveSettings = async () => {};
  const market = desk.marketFor('schwab|NYMEX:PLF7'); market.subscribed = true;
  for (const l of x.lines) desk.handle('schwab', l);
  assert.equal(market.inst.tickSize, 0.1); assert.equal(market.inst.priceDecimals, 1); assert.equal(market.inst.pointValue, 50);
  assert.equal(market.tape.tick[market.tape.length - 1], 14280);
});

test('what Schwab said about a product outside the table is kept: after a restart, and in a replay that never sees those lines', async () => {
  const x = source(); await sub(x, 'NYMEX', 'PLF7');
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' }); let saves = 0; desk.saveSettings = async () => { saves++; };
  desk.marketFor('schwab|NYMEX:PLF7');
  for (const l of x.lines) desk.handle('schwab', l);
  const kept = desk.settings.futureReferences['NYMEX:PLF7'];
  assert.deepEqual(kept.inc, [[null, '', null, '', 0.1, 1]]); assert.equal(kept.ref[8], 50); assert.equal(kept.ref[3], 'PL');
  assert.equal(saves, 2);
  for (const l of x.lines) desk.handle('schwab', l); assert.equal(saves, 2, 'nothing new, nothing saved');
  // A restart: the settings, no lines yet. On the right grid at once.
  const later = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' }); later.settings.futureReferences = JSON.parse(JSON.stringify(desk.settings.futureReferences));
  const market = later.marketFor('schwab|NYMEX:PLF7');
  assert.deepEqual([market.inst.tickSize, market.inst.priceDecimals, market.inst.pointValue, market.inst.root], [0.1, 1, 50, 'PL']);
  // A later day's replay: no INC and no REF in range. 1428.1 is 14281 ticks of 0.1, and reads back as 1428.1.
  const replayed = new Market('NYMEX:PLF7', {}); seedInstrument(replayed, later.recordedReference('schwab', 'NYMEX:PLF7'));
  const t = Date.UTC(2026, 10, 5, 15) * 1000; applyReplayLine(replayed, ['LP', 'NYMEX:PLF7', 1428.1, t], () => {});
  assert.equal(replayed.tape.tick[0], 14281); assert.equal(replayed.tape.tick[0] * replayed.inst.tickSize, 1428.1000000000001);
  // A range that crosses a restart: the INC again, after prices. Nothing moves, so no spike.
  applyReplayLine(replayed, x.lines.find(l => l[0] === 'INC'), () => {}); applyReplayLine(replayed, ['LP', 'NYMEX:PLF7', 1428.2, t + 1e6], () => {});
  assert.deepEqual([replayed.tape.tick[0], replayed.tape.tick[1]], [14281, 14282]);
  // Only a recording from Schwab, and other sources are as they were: Rithmic's own market on the same name, and a product in the table.
  assert.equal(later.recordedReference('rithmic', 'NYMEX:PLF7'), null);
  assert.equal(later.marketFor('rithmic|NYMEX:PLF7').inst.tickSize, 0.01);
  desk.handle('rithmic', ['INC', 1, 'NYMEX:PLF7', 0, [[null, '', null, '', 0.1, 1]]]); assert.equal(saves, 2);
  const y = source(); await sub(y, 'CME', 'ESZ6'); desk.marketFor('schwab|CME:ESZ6'); for (const l of y.lines) desk.handle('schwab', l);
  assert.equal(desk.settings.futureReferences['CME:ESZ6'], undefined, 'the table has it');
});

test('a real recording of a later day, with no tick in it, replays on the right prices: the desk\'s replay and the seek worker', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-schwab-future-')), root = join(runtime, 'live-store'), key = 'NYMEX:PLF7', DAY = '2026-11-05', at = Date.parse(DAY + 'T15:00:00Z') * 1000;
  try {
    const rec = new Recorder(root);
    rec.write('schwab', ['LP', key, 1428.1, at], at); rec.write('schwab', ['LP', key, 1428.2, at + 1e6], at + 1e6); rec.write('schwab', ['BB', key, 'B', 1428.1, 3, 0, 0, at + 2e6, 'U'], at + 2e6);
    await rec.flush(); await rec.close?.();
    const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' }); desk.settings.replayKeyframes = false; desk.saveSettings = async () => {};
    const x = source(); await sub(x, 'NYMEX', 'PLF7'); desk.marketFor('schwab|' + key); for (const l of x.lines.filter(l => l[0] === 'INC' || l[0] === 'REF')) desk.handle('schwab', l);
    desk.markets.delete('schwab|' + key);
    const o = await desk.openReplay({ day: DAY, source: 'schwab', key });
    await desk.controlReplay({ id: o.id, action: 'seek', value: at + 3e6 });
    const m = desk.markets.get(o.id);
    assert.deepEqual([m.inst.tickSize, m.inst.priceDecimals, m.inst.pointValue, m.inst.source], [0.1, 1, 50, 'schwab']);
    assert.deepEqual(Array.from({ length: m.tape.length }, (_, i) => m.tape.tick[i]), [14281, 14282]); assert.equal(m.bbo.bid, 14281);
    for (const r of desk.replays.values()) { clearTimeout(r.durableTimer); await r.durableWrite; await r.keyframeWrite; r.session.close(); }
    await desk.replayWrites;
    // The seek worker builds its own market, from the job.
    const job = { root, source: 'schwab', key, id: o.id, fromUs: at - 1e6, toUs: at + 3600e6, gridUs: 3600e6, firstUs: at, targetUs: at + 3e6, options: { includeConditionTrades: true, heatHalfWindow: 400, signals: { corrections: false } }, reference: desk.recordedReference('schwab', key), correctionSupport: 'x', sideBasis: 'x', start: { kind: 'fresh', nextGridUs: at + 3600e6 }, keyframes: null, chain: null };
    const done = await replayInstrument(job), state = Market.adopt(decodeState(done.raw));
    assert.equal(state.inst.tickSize, 0.1); assert.deepEqual(Array.from({ length: state.tape.length }, (_, i) => state.tape.tick[i]), [14281, 14282]);
    // Without what the desk kept, this is the defect: 1428.1 on a grid of 0.01.
    const without = Market.adopt(decodeState((await replayInstrument({ ...job, reference: null })).raw)); assert.equal(without.tape.tick[0], 142810);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a closed day\'s saved snapshots keep the tick too: a replay stays right after a seek, the one path that starts from them', async () => {
  const key = 'NYMEX:HEZ6', DAY = '2026-11-02', at = Date.parse(DAY + 'T15:00:00Z') * 1000, MIN = 60e6, tick = 0.025;
  const row = ['NYMEX', 'HEZ6', 'Lean Hog Futures', 'HE', 'Future', '20261214', '', 'USD', 400, '', '', null, 'false', 'NYMEX', 'HEZ6', 1, 1, '', '', null, null, null];
  const kept = { inc: [[null, '', null, '', tick, 3]], ref: row }, ticks = i => 3413 + (i % 40), price = i => ticks(i) * tick; // 85.325 and up, finer than 0.01
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const rec = new Recorder(store);
    for (let i = 0; i < 50 * 60; i++) { const t = at + i * 1e6; rec.write('schwab', ['LP', key, price(i), t], t); }
    await rec.close();
    const { fromUs, toUs } = dayRange(DAY), d = deskFor(runtime); d.saveSettings = async () => {}; d.settings.futureReferences = { [key]: kept };
    d.dayKeyframes = new DayKeyframes(d, { startDelayMs: 0, quietMs: 0 }); await d.dayKeyframes.idle();
    const manifest = await readDayManifest(store, dayContext({ source: 'schwab', key, fromUs, toUs, settings: d.settings, signals: d.replaySignalOptions() }));
    assert.ok(manifest?.times?.length, 'the job built the day set');
    const saved = Market.adopt((await readKeyframe(store, manifest.context, manifest.times[0])).state);
    assert.deepEqual([saved.inst.tickSize, saved.inst.pointValue, saved.inst.source], [tick, 400, 'schwab']);
    const o = await d.openReplay({ source: 'schwab', keys: [key], fromUs, toUs }), r = d.replays.get(o.group);
    await d.controlReplay({ id: r.ids[0], action: 'seek', value: at + 45 * MIN });
    const m = d.markets.get(r.ids[0]);
    assert.deepEqual([m.inst.tickSize, m.inst.pointValue], [tick, 400]);
    assert.equal(m.lastTick, ticks(45 * 60), 'the price at 45 minutes, on the grid of 0.025');
    assert.deepEqual([m.lastTick * m.inst.tickSize], [price(45 * 60)]);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('refused, each with its reason shown on the market', async () => {
  const reason = async (ex, sym, rows) => { const x = source(rows ? { rows } : {}); await sub(x, ex, sym); return [of(x.lines, 'ACK').at(-1).slice(3), x.stream.subs.length, x.s.named.size, x.s.subs.size]; };
  assert.deepEqual(await reason('EUREX', 'FDAXZ6'), [[false, 'Schwab has no EUREX futures: it carries CME, CBOT, NYMEX and COMEX'], 0, 0, 0]);
  assert.deepEqual(await reason('ICE', 'BRNF7'), [[false, 'Schwab has no ICE futures: it carries CME, CBOT, NYMEX and COMEX'], 0, 0, 0]);
  assert.deepEqual(await reason('CME', 'ES'), [[false, 'ES is not a futures contract'], 0, 0, 0]);
  assert.deepEqual(await reason('CME', 'ESU6'), [[false, 'Schwab has no contract /ESU26: it may have expired'], 0, 0, 0]);
  assert.deepEqual(await reason('CME', 'GCZ6'), [[false, 'GC trades on COMEX, not CME'], 0, 0, 0]);
  // Outside the table the venue comes from Schwab.
  assert.deepEqual(await reason('CME', 'PLF7'), [[false, 'PL trades on NYMEX, not CME'], 0, 0, 0]);
  // Schwab not answering: a product in the table goes on; one outside it has no grid to draw on.
  const x = source({ rows: { '/ESZ26': 'fail', '/PLF27': 'fail' } });
  await sub(x, 'CME', 'ESZ6');
  assert.deepEqual(of(x.lines, 'ACK').at(-1).slice(3), [true, '']);
  assert.deepEqual(of(x.lines, 'REF')[0][3].slice(0, 9), ['CME', 'ESZ6', 'E-mini S&P 500', 'ES', 'Future', '', '', 'USD', 50]);
  assert.equal(x.stream.subs.length, 2);
  await sub(x, 'NYMEX', 'PLF7', 6);
  assert.deepEqual(of(x.lines, 'ACK').at(-1).slice(3), [false, 'Schwab did not answer for /PLF27, and its tick size is not in the desk\'s table']);
  assert.equal(x.stream.subs.length, 2); assert.equal(x.s.named.has('/PLF27'), false);
  // The same contract under two names has one stream key: the second is refused, and leaves the first alone.
  const y = source(); await sub(y, 'CME', 'ESZ6'); await sub(y, 'CME', 'ESZ26', 7);
  assert.deepEqual(of(y.lines, 'ACK').at(-1).slice(3), [false, 'already on the desk as ESZ6']);
  y.s.send({ op: 'unsub', id: 8, ex: 'CME', sym: 'ESZ26' });
  assert.equal(y.s.subs.has('/ESZ26'), true, 'removing the refused name does not unsubscribe the real one'); assert.deepEqual(y.stream.unsubs, []);
  assert.equal(y.s.keyOf('/ESZ26'), 'CME:ESZ6');
});

test('removed: the stream keys go, stocks are untouched, and a removal during Schwab\'s answer subscribes nothing', async () => {
  const x = source(); await sub(x, 'CME', 'ESZ6'); x.s.send({ op: 'sub', id: 6, ex: 'US', sym: 'SPY' }); await settle();
  x.s.data('LEVELONE_FUTURES', 1793755882100, [ES_L1]);
  x.s.send({ op: 'unsub', id: 9, ex: 'CME', sym: 'ESZ6' });
  assert.deepEqual(x.stream.unsubs, [['LEVELONE_FUTURES', '/ESZ26'], ['CHART_FUTURES', '/ESZ26']]);
  assert.equal(x.s.subs.has('/ESZ26'), false); assert.equal(x.s.named.size, 0); assert.equal(x.s.subs.has('SPY'), true);
  assert.equal('ESZ6' in x.s.facts.delayed, false);
  x.lines.length = 0; x.s.data('LEVELONE_FUTURES', 1793755882200, [{ key: '/ESZ26', 3: 7600 }]); assert.deepEqual(x.lines, [], 'a late record goes nowhere');
  // A stock on the same connection still subscribes its own services, books as well.
  assert.deepEqual(x.stream.subs.filter(r => r[1] === 'SPY').map(r => r[0]), ['LEVELONE_EQUITIES', 'CHART_EQUITY']);
  const quick = source(); quick.s.send({ op: 'sub', id: 5, ex: 'CME', sym: 'ESZ6' }); quick.s.send({ op: 'unsub', id: 6, ex: 'CME', sym: 'ESZ6' }); await settle();
  assert.deepEqual(quick.stream.subs, []); assert.equal(quick.s.subs.size, 0); assert.equal(quick.s.named.size, 0);
  // Asked again while Schwab answers (a reconnect): one subscription, and the market stays.
  const twice = source(); twice.s.send({ op: 'sub', id: 5, ex: 'CME', sym: 'ESZ6' }); twice.s.send({ op: 'sub', id: 6, ex: 'CME', sym: 'ESZ6' }); await settle();
  assert.equal(twice.s.subs.has('/ESZ26'), true); assert.equal(twice.s.named.size, 1); assert.equal(of(twice.lines, 'ACK').filter(l => l[3] === false).length, 0);
  // Books never go to a future, when the account's level 2 arrives later too.
  twice.s.facts.level2 = true; twice.s.subscribeBooks('/ESZ26');
  assert.equal(twice.stream.subs.some(r => /BOOK/.test(r[0])), false);
});

test('a poll that answers after the market was removed feeds nothing, and leaves nothing to block adding it back', async () => {
  const x = source(); await sub(x, 'CME', 'ESZ6'); await settle(); x.lines.length = 0;
  let answer; x.s.api.quotes = () => new Promise(r => { answer = r; });
  x.s.polling = false; const polling = x.s.poll();
  x.s.send({ op: 'unsub', id: 9, ex: 'CME', sym: 'ESZ6' }); x.lines.length = 0;
  answer({ '/ESZ26': ES }); await polling;
  assert.deepEqual(x.lines, []); assert.equal(x.s.quote.has('/ESZ26'), false); assert.equal('/ESZ26' in x.s.facts.quotes, false);
  // Added back: the session values come again.
  x.s.api.quotes = async () => ({ '/ESZ26': ES }); await sub(x, 'CME', 'ESZ6', 10);
  assert.ok(of(x.lines, 'SP').length === 1 && of(x.lines, 'OP').length === 1 && of(x.lines, 'HI').length === 1, x.lines.map(l => l[0]).join());
  x.s.send({ op: 'unsub', id: 13, ex: 'CME', sym: 'ESZ6' });
  // The same for minute bars, when the stream is down.
  await sub(x, 'CME', 'ESZ6', 11); x.s.stream = null; x.lines.length = 0;
  let bars; x.s.api.history = () => new Promise(r => { bars = r; });
  const minutes = x.s.pollMinutes(); await settle();
  x.s.send({ op: 'unsub', id: 12, ex: 'CME', sym: 'ESZ6' }); x.lines.length = 0;
  bars({ candles: [{ datetime: Date.now(), open: 1, high: 1, low: 1, close: 1, volume: 1 }] }); await minutes;
  assert.deepEqual(x.lines, []); assert.equal(x.s.lastMinute.has('/ESZ26'), false);
  x.s.stream = x.stream; x.s.api.history = async () => ({ candles: [] });
});

test('reconnect: the new connection asks for the future under the futures services', () => {
  const x = source(); x.s.named.set('/ESZ26', { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', root: 'ES' }); x.s.subs.add('/ESZ26'); x.s.subs.add('SPY');
  const fresh = { asked: [], subscribe(service, key) { this.asked.push([service, key]); } };
  for (const sym of x.s.subs) x.s.subscribeLive(fresh, sym);
  assert.deepEqual(fresh.asked, [['LEVELONE_FUTURES', '/ESZ26'], ['CHART_FUTURES', '/ESZ26'], ['LEVELONE_EQUITIES', 'SPY'], ['CHART_EQUITY', 'SPY']]);
});

test('history asks Schwab\'s name and answers under the desk\'s; a stock\'s previous-close inputs stay out of it', async () => {
  const x = source(); await sub(x, 'CME', 'ESZ6'); const asked = []; x.lines.length = 0;
  x.s.api.history = async (sym, type, start, end, frequency) => { asked.push([sym, type, frequency]); return { previousClose: 1, previousCloseDate: 1793685600000, candles: [{ open: 7584, high: 7623.75, low: 7546, close: 7609.25, volume: 1579393, datetime: 1793685600000 }] }; };
  x.s.send({ op: 'bars', id: 11, ex: 'CME', sym: 'ESZ6', type: 'minute', period: 5, start: 1793600000, end: 1793700000 }); await settle();
  x.s.send({ op: 'bars', id: 12, ex: 'CME', sym: 'ESZ6', type: 'daily', start: 1793600000, end: 1793700000 }); await settle();
  assert.deepEqual(asked, [['/ESZ26', 'minute', 5], ['/ESZ26', 'daily', 1]]);
  assert.deepEqual(of(x.lines, 'BAR')[0].slice(0, 11), ['BAR', 11, 'CME:ESZ6', 'minute', 1793685600000000, 1793685900000000, 7584, 7623.75, 7546, 7609.25, 1579393]);
  assert.deepEqual(of(x.lines, 'BARE').map(l => [l[1], l[2], l[3]]), [[11, 'CME:ESZ6', 0], [12, 'CME:ESZ6', 0]]);
  assert.equal(of(x.lines, 'SP').length, 0); assert.equal(x.s.pc.size, 0);
  // Not subscribed, as a replay's chart asks: the same.
  x.s.send({ op: 'bars', id: 13, ex: 'NYMEX', sym: 'CLZ6', type: 'minute', start: 1, end: 2 }); await settle();
  assert.deepEqual(asked.at(-1), ['/CLZ26', 'minute', 1]); assert.equal(of(x.lines, 'BARE').at(-1)[2], 'NYMEX:CLZ6');
  // An exchange Schwab does not carry answers at once.
  x.s.send({ op: 'bars', id: 14, ex: 'EUREX', sym: 'FDAXZ6', type: 'minute', start: 1, end: 2 });
  assert.deepEqual(of(x.lines, 'BARE').at(-1), ['BARE', 14, 'EUREX:FDAXZ6', 7]); assert.equal(asked.length, 3);
  x.s.send({ op: 'trades', id: 15, ex: 'CME', sym: 'ESZ6', start: 1, end: 0 });
  assert.deepEqual(of(x.lines, 'HTE').at(-1), ['HTE', 15, 'CME:ESZ6', 0]);
});

test('polling, when the stream is down: quotes and minute bars under the desk\'s name, from the future\'s own session', async () => {
  const now = Date.UTC(2026, 10, 3, 19, 0), x = source({ now }); x.s.stream = null; const asked = [];
  x.s.api.history = async (sym, type, from) => { asked.push([sym, from]); return { previousClose: 1, candles: [{ open: 1, high: 2, low: 1, close: 2, volume: 9, datetime: from + 60000 }] }; };
  await sub(x, 'CME', 'ESZ6');
  assert.equal(of(x.lines, 'LP')[0][1], 'CME:ESZ6'); assert.equal(of(x.lines, 'OI')[0][2], 1963799);
  // The CME session of 13:00 CT on November 3 opened at 17:00 CT on November 2: 23:00 UTC.
  assert.deepEqual(asked, [['/ESZ26', Date.UTC(2026, 10, 2, 23, 0)]]);
  assert.deepEqual(of(x.lines, 'MB')[0], ['MB', 'CME:ESZ6', (Date.UTC(2026, 10, 2, 23, 0) + 60000) * 1000, 1, 2, 1, 2, 9]);
  assert.equal(of(x.lines, 'SP').every(l => l[3] === 'previous-close' && l[2] === 7596.75), true, 'the quote\'s close, not history\'s');
});

test('the close is dated by the future\'s own session', async () => {
  const at = (h, m = 0, day = 3) => Date.UTC(2026, 10, day, h + 6, m); // Central time in November
  const d = (sk, t, prev, v) => futureCloseDate(sk, t, prev, v);
  // Tuesday November 3. During the regular session it is Monday's close.
  assert.equal(d('CME', at(10), null, 7596.75), '2026-11-02');
  // After 15:00 CT a change is today's; a value first seen then can't be dated.
  assert.equal(d('CME', at(16), 7500, 7596.75), '2026-11-03'); assert.equal(d('CME', at(16), null, 7596.75), '');
  // After the evening reopen it is the new trading date's session, 04 November: a change is Tuesday's close.
  assert.equal(d('CME', at(19, 30), 7500, 7596.75), '2026-11-03');
  // The night of November 4, as recorded: Schwab held November 3's 7596.75 until 18:20:36 CT, then 7720.5. First seen before that
  // change the old value must not read November 4; so it stays undated for 3 hours after the 17:00 reopen, then takes the previous trading date.
  const night = (h, m = 0, s = 0) => at(h, m, 4) + s * 1000;
  assert.equal(d('CME', night(17, 30), null, 7596.75), '', 'first seen after the reopen, before the change');
  assert.equal(d('CME', night(18, 20), 7596.75, 7720.5), '2026-11-04', 'the change itself');
  assert.equal(d('CME', night(19), null, 7720.5), '', 'first seen after the change: right value, but the desk can not tell');
  assert.equal(d('CME', night(19, 59), null, 7720.5), '');
  // A pair: its session rolls at 16:00 CT and Schwab held yesterday's close through the pause to 17:00 CT (recorded November 4: prices back at 17:00:06,
  // the new close first seen on the 17:00:35 poll, so the window runs 5 minutes past the pause).
  assert.equal(d('FX', night(16, 30), null, 1.11847), '', 'first seen in the pause');
  assert.equal(d('FX', night(16, 59), null, 1.11847), '');
  assert.equal(d('FX', night(17, 0, 6), null, 1.11847), '', 'prices are back, the new close not yet read');
  assert.equal(d('FX', night(17, 4, 59), null, 1.11847), '');
  assert.equal(d('FX', night(17, 5), null, 1.12286), '2026-11-04', 'the window ends');
  assert.equal(d('FX', night(17, 0, 35), 1.11847, 1.12286), '2026-11-04', 'the change at the end of the pause');
  assert.equal(d('FX', night(17, 30), null, 1.12286), '2026-11-04', 'first seen after the pause');
  assert.equal(d('CME', night(20), null, 7720.5), '2026-11-04', 'three hours after the reopen');
  assert.equal(d('CME', Date.UTC(2026, 10, 5, 15), null, 7720.5), '2026-11-04', 'in the morning, as before');
  // Grains have their own hours: their regular session ends at 13:20 CT.
  assert.equal(d('CBOT:ZC', at(13, 0), null, 441), '2026-11-02'); assert.equal(d('CBOT:ZC', at(13, 30), 440, 441), '2026-11-03');
  // First seen between the close and the reopen: undated then and for 3 hours after the reopen; the same value then gets its date, once.
  const y = source({ now: at(16) }); await sub(y, 'CME', 'ESZ6');
  assert.deepEqual(of(y.lines, 'SP').map(l => [l[2], l[4]]), [[7596.75, '']]);
  y.s.data('LEVELONE_FUTURES', at(16, 5), [ES_L1]); assert.equal(of(y.lines, 'SP').length, 1, 'still undated before the reopen');
  y.s.now = () => at(18); y.s.data('LEVELONE_FUTURES', at(18), [{ key: '/ESZ26', 3: 7600 }]); assert.equal(of(y.lines, 'SP').length, 1, 'still undated after the reopen');
  y.s.now = () => at(20); y.s.data('LEVELONE_FUTURES', at(20), [{ key: '/ESZ26', 3: 7600.25 }]);
  assert.deepEqual(of(y.lines, 'SP').map(l => [l[2], l[4]]), [[7596.75, ''], [7596.75, '2026-11-03']]);
  y.s.data('LEVELONE_FUTURES', at(20, 1), [{ key: '/ESZ26', 3: 7601 }]); assert.equal(of(y.lines, 'SP').length, 2);
  // A future added to a running desk before Schwab's change: undated, and the change brings the right value and date.
  const z = source({ now: at(17, 30, 4) }); await sub(z, 'CME', 'ESZ6');
  assert.deepEqual(of(z.lines, 'SP').map(l => [l[2], l[4]]), [[7596.75, '']]);
  z.s.now = () => at(18, 20, 4); z.s.data('LEVELONE_FUTURES', at(18, 20, 4), [{ key: '/ESZ26', 14: 7720.5 }]);
  assert.deepEqual(of(z.lines, 'SP').map(l => [l[2], l[4]]), [[7596.75, ''], [7720.5, '2026-11-04']]);
  // On the line, and a repeat of the value says nothing new.
  const x = source({ now: at(20, 30) }); await sub(x, 'CME', 'ESZ6');
  assert.deepEqual(of(x.lines, 'SP').map(l => [l[1], l[2], l[3], l[4]]), [['CME:ESZ6', 7596.75, 'previous-close', '2026-11-03']]);
  x.s.data('LEVELONE_FUTURES', at(20, 31), [ES_L1]);
  assert.equal(of(x.lines, 'SP').length, 1);
});

test('a product\'s active contract and a contract\'s reference', async () => {
  const x = source(), ref = async (ex, sym, id) => { x.s.send({ op: 'ref', id, ex, sym }); await settle(); return of(x.lines, 'REF').find(l => l[1] === id); };
  const es = await ref('CME', 'ES', 21);
  assert.equal(es[2], 0); assert.deepEqual(es[3].slice(0, 9), ['CME', 'ESZ6', 'E-mini S&P 500 Index Futures,Dec-2026,ETH', 'ES', 'Future', '20261218', '', 'USD', 50]); assert.deepEqual(es[3].slice(13, 15), ['CME', 'ESZ6']);
  assert.deepEqual(x.asked.at(-1), ['/ES']);
  const zs = await ref('CBOT', 'ZS', 22); assert.deepEqual(zs[3].slice(0, 2), ['CBOT', 'ZSF7'], 'Schwab\'s active contract, not the calendar\'s');
  const asContract = await ref('CME', 'ESZ6', 23); assert.deepEqual(asContract[3].slice(0, 2), ['CME', 'ESZ6']); assert.deepEqual(x.asked.at(-1), ['/ESZ26']);
  assert.equal((await ref('CME', 'ESU6', 24))[2], 7);
  assert.equal((await ref('EUREX', 'FDAX', 25))[2], 7);
  const asks = x.asked.length; await ref('CME', 'SOME WORDS', 26); assert.equal(x.asked.length, asks, 'nothing to ask');
});

test('search: contracts on an exchange, nearest first, without another product that starts the same; names through the desk\'s table', async () => {
  const x = source(), said = []; x.s.api.search = async (term, projection) => {
    said.push([term, projection]);
    if (term === '/GC.*') return { instruments: [{ symbol: '/GCZ29:XCEC', assetType: 'FUTURE', exchange: 'XCEC', description: 'Gold Futures,Dec-2029, ETH' }, { symbol: '/GCX26:XCEC', assetType: 'FUTURE', exchange: 'XCEC', description: 'Gold Futures,Nov-2026, ETH' }, { symbol: '/GCX26:XCEC', assetType: 'FUTURE', exchange: 'XCEC', description: 'Gold Futures,Nov-2026, ETH' }] };
    if (term === '/MGC.*') return { instruments: [{ symbol: '/MGCZ26:XCEC', assetType: 'FUTURE', exchange: 'XCEC', description: 'E-micro Gold Futures,Dec-2026,ETH' }] };
    if (term === '/ES.*') return { instruments: [{ symbol: '/ESKZ26:XCME', assetType: 'FUTURE', exchange: 'XCME', description: 'EUR/SEK' }, { symbol: '/ESH27:XCME', assetType: 'FUTURE', exchange: 'XCME', description: 'E-mini Mar-2027' }, { symbol: '/ESZ26:XCME', assetType: 'FUTURE', exchange: 'XCME', description: 'E-mini Dec-2026' }] };
    if (term === '/EM.*') return { instruments: [{ symbol: '/EMDZ26:XCME', assetType: 'FUTURE', exchange: 'XCME', description: 'E-mini S&P MidCap 400' }] };
    return { instruments: [] };
  };
  const ask = async (ex, term, id = 31) => { x.lines.length = 0; said.length = 0; x.s.send({ op: 'search', id, ex, terms: [{ term }] }); await settle(); const sr = of(x.lines, 'SR')[0]; assert.equal(sr[3], 0); return sr[4]; };
  assert.deepEqual((await ask('CME', 'ES')).map(r => r.slice(0, 5)), [['CME', 'ESZ6', 'E-mini Dec-2026', 'ES', 'Future'], ['CME', 'ESH7', 'E-mini Mar-2027', 'ES', 'Future']]);
  assert.deepEqual(said, [['/ES.*', 'symbol-regex']]);
  assert.deepEqual((await ask('COMEX', 'GC')).map(r => r[1]), ['GCX6', 'GCZ9']);
  // Schwab finds no futures by name: "gold" goes through the desk's table, on the chosen exchange only.
  assert.deepEqual((await ask('COMEX', 'GOLD')).map(r => r[1]), ['GCX6', 'MGCZ6', 'GCZ9']);
  assert.deepEqual(said.map(r => r[0]).sort(), ['/GC.*', '/GOLD.*', '/MGC.*']);
  assert.deepEqual(await ask('CME', 'GOLD'), []);
  assert.deepEqual((await ask('CME', 'EM')).map(r => [r[1], r[3]]), [['EMDZ6', 'EMD']], 'no product called EM: what starts with it');
  assert.deepEqual(await ask('COMEX', 'ES'), [], 'another exchange\'s rows are not listed');
  // A contract typed in full, with or without its slash.
  assert.deepEqual((await ask('CME', 'ESZ6')).map(r => r.slice(0, 2)), [['CME', 'ESZ6']]); assert.deepEqual(said, []);
  assert.deepEqual((await ask('NYMEX', 'ESZ6')), []);
  assert.deepEqual((await ask('CME', '/ES')).map(r => r[1]), ['ESZ6', 'ESH7']);
  // An exchange Schwab does not carry: an answer with nothing in it, not a failure.
  assert.deepEqual(await ask('EUREX', 'FDAX'), []); assert.deepEqual(said, []);
  // Failed, not empty.
  x.s.api.search = async () => { throw Error('http-500'); }; x.lines.length = 0; x.s.send({ op: 'search', id: 32, ex: 'COMEX', terms: [{ term: 'GC' }] }); await settle();
  assert.deepEqual(of(x.lines, 'SR')[0], ['SR', 32, 'COMEX', 7, []]);
  // The exchanges Schwab carries.
  x.lines.length = 0; x.s.send({ op: 'exchanges', id: 33 }); assert.deepEqual(of(x.lines, 'EX')[0][3], ['US', 'CME', 'CBOT', 'NYMEX', 'COMEX', 'FX']);
});

test('search under US equities: a future\'s row is the desk\'s contract; a stock search is unchanged', async () => {
  const x = source(); x.s.api.search = async (term, projection) => (projection === 'symbol-regex' && term === '/ES.*' ? { instruments: [{ symbol: '/ESZ26:XCME', assetType: 'FUTURE', exchange: 'XCME', description: 'E-mini Dec-2026' }, { symbol: '/ZZZ:XXXX', assetType: 'FUTURE', exchange: 'XXXX', description: 'unknown venue' }] } : { instruments: term.startsWith('SPY') ? [{ symbol: 'SPY', assetType: 'ETF', description: 'SPDR' }] : [] });
  const ask = async term => { x.lines.length = 0; x.s.send({ op: 'search', id: 41, ex: 'US', terms: [{ term }] }); await settle(); return of(x.lines, 'SR')[0][4]; };
  assert.deepEqual((await ask('/ES')).map(r => r.slice(0, 5)), [['CME', 'ESZ6', 'E-mini Dec-2026', 'ES', 'Future']]);
  // A contract typed under US equities is found on its exchange, so the picker does not make it a stock.
  assert.deepEqual((await ask('ESZ6')).map(r => r.slice(0, 2)), [['CME', 'ESZ6']]);
  // A real ticker with a contract's shape: its own row comes back, and only that one.
  const search = x.s.api.search; x.s.api.search = async (term, projection) => (projection === 'symbol-regex' ? { instruments: [{ symbol: 'QQQ3', assetType: 'ETF', description: 'A fund' }, { symbol: 'QQQ30', assetType: 'ETF' }] } : { instruments: [] });
  assert.deepEqual((await ask('QQQ3')).map(r => r.slice(0, 2)), [['US', 'QQQ3']]);
  x.s.api.search = search;
  x.asked.length = 0;
  assert.deepEqual((await ask('SPY')).map(r => r.slice(0, 5)), [['US', 'SPY', 'SPDR', 'SPY', 'ETF']]);
  assert.deepEqual(x.asked, [], 'a stock\'s search asks for no contract');
});

test('what a Schwab future can do, in words: no trades, no side, no book, whatever the account\'s level 2 says', () => {
  const inst = makeInstrument('CME', 'ESZ6'), m = capabilityMatrix('schwab', inst, { level2: true, delayed: false, hours: { source: 'schwab', phase: 'regular', date: '2026-11-03' } });
  assert.equal(m.asset, 'future');
  assert.deepEqual(['trades', 'side', 'depth', 'mbo', 'tradeHistory', 'quotes', 'barHistory'].map(k => m.get(k).state), ['no', 'no', 'no', 'no', 'no', 'yes', 'yes']);
  assert.match(m.get('depth').reason, /no book for futures/);
  assert.match(m.get('session').reason, /exchange session table/, 'not Schwab\'s hours for stocks');
  assert.match(m.get('realtime').reason, /real time/); assert.doesNotMatch(m.get('realtime').reason, /SIP/);
  assert.match(regimeUnavailableText(m), /^Heatmap: not fed on this source/);
  // A replay of such a recording does not claim the stocks' book snapshots.
  assert.equal(regimeUnavailableText(capabilityMatrix('replay-1', inst, {}, 'schwab')), null);
  // Stocks are as they were.
  const spy = capabilityMatrix('schwab', makeInstrument('US', 'SPY'), { level2: true, delayed: false });
  assert.equal(spy.get('depth').state, 'conditional'); assert.match(spy.get('realtime').reason, /SIP/);
});

test('two feeds, one contract: a Schwab line reaches the Schwab market only, and a Rithmic line the Rithmic one', () => {
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
  const schwab = desk.marketFor('schwab|CME:ESZ6'), rithmic = desk.marketFor('rithmic|CME:ESZ6');
  assert.notEqual(schwab, rithmic); assert.equal(schwab.inst.tickSize, 0.25); assert.equal(schwab.inst.pointValue, 50);
  assert.equal(schwab.sessionStart, rithmic.sessionStart, 'the same session table');
  const t = Date.now() * 1000;
  desk.handle('schwab', ['LP', 'CME:ESZ6', 7541, t]);
  assert.equal(schwab.tape.length, 1); assert.equal(rithmic.tape.length, 0);
  desk.handle('rithmic', ['LP', 'CME:ESZ6', 7542, t]);
  assert.equal(schwab.tape.length, 1); assert.equal(rithmic.tape.length, 1); assert.equal(rithmic.tape.tick[0], 30168);
});

test('gamma on a Schwab future: ES goes to SPY as it does on Rithmic; no chain means a reason, never options quotes on a feed that isn\'t there', async () => {
  const sent = [], ES_ID = 'schwab|CME:ESZ6', CL_ID = 'schwab|NYMEX:CLZ6', market = (ex, sym, tick) => ({ inst: makeInstrument(ex, sym), lastTick: tick, center: () => null, stats: {} });
  const service = { markets: new Map([[ES_ID, market('CME', 'ESZ6', 30164)], [CL_ID, market('NYMEX', 'CLZ6', 9600)]]), sources: new Map([['schwab', { send: c => sent.push(c) }]]), sent, nextRequest: 1, sourceStatus: { schwab: { state: 'connected' } }, request: async () => ({ instruments: [] }), settings: { schwab: { chainSchedule: { enabled: true, maxSymbols: 6 } } } };
  const gex = new GexService(service), asked = []; gex.log = () => {};
  gex.fromSchwab = async (id, future, etf) => { asked.push([id, future, etf]); return { market: id, source: 'schwab', status: 'ok', reason: 'chain', levels: [], profile: [], computedAt: Date.now(), stamp: 'x' }; };
  const es = await gex.refresh(ES_ID, 'auto');
  assert.equal(es.source, 'schwab'); assert.deepEqual(asked, [[ES_ID, 'ESZ6', 'SPY']]); assert.equal(gex.boards.has(ES_ID), false);
  const cl = await gex.refresh(CL_ID, 'auto');
  assert.equal(cl.status, 'unavailable'); assert.match(cl.reason, /no automatic gamma source for CLZ6: choose "Schwab futures options"/);
  assert.equal(gex.boards.has(CL_ID), false); assert.deepEqual(sent, []);
  gex.close();
});

test('the picker: a Schwab product button and a typed contract make a futures market; Eurex is not offered; a contract under US equities waits for its row', async () => {
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { DeskContext, quickProductsShown } = await import('../src/desk/context.ts');
  const wait = (ms = 15) => new Promise(r => setTimeout(r, ms)), calls = [];
  const row = { exchange: 'CME', symbol: 'ESZ6', description: 'E-mini Dec-2026', product: 'ES', type: 'Future', pointValue: 50, currency: 'USD' };
  const conn = { request: async (op, args) => { calls.push([op, args]); if (op === 'resolve') return { symbol: 'ESZ6', exchange: 'CME', ref: row }; if (op === 'search') return { results: /ES/.test(args.text) ? [row] : [] }; return {}; } };
  const ctx = new DeskContext(conn, { status: { sources: { schwab: { state: 'connected' } } }, stores: new Map() });
  const open = async (exchangeName, text) => {
    const pending = ctx.pickInstrument(doc, undefined, {}); await wait();
    const m = doc.body.querySelector('.modal'), [source, exchange] = m.querySelectorAll('select'), query = m.querySelector('input');
    source.value = 'schwab'; source.dispatchEvent({ type: 'change' });
    if (exchangeName) { exchange.value = exchangeName; exchange.dispatchEvent({ type: 'change' }); }
    if (text) { query.value = text; query.dispatchEvent({ type: 'input' }); await wait(350); await wait(); }
    return { pending, m };
  };
  assert.deepEqual([quickProductsShown('schwab', 'CME'), quickProductsShown('schwab', 'US')], [true, false]);
  const chips = await open('CME');
  const buttons = chips.m.querySelectorAll('.chip');
  assert.equal(buttons.find(b => b.textContent === 'FDAX').style.display, 'none'); assert.equal(buttons.find(b => b.textContent === 'ES').style.display, '');
  buttons.find(b => b.textContent === 'ES').click();
  assert.equal(await chips.pending, 'schwab|CME:ESZ6');
  assert.deepEqual(calls.at(-1), ['resolve', { source: 'schwab', root: 'ES', exchange: 'CME' }]);
  // A row from a slash search chooses its exchange, not US.
  const slash = await open(null, '/ES');
  const listed = slash.m.querySelector('.pick-results').querySelector('.pick-row');
  assert.doesNotMatch(listed.textContent, /details only/); listed.click();
  assert.equal(await slash.pending, 'schwab|CME:ESZ6');
  // ESZ6 typed under US equities: found on CME.
  const typed = await open(null, 'ESZ6');
  doc.querySelector('.modal-shade .btn.primary').click();
  assert.equal(await typed.pending, 'schwab|CME:ESZ6');
  // Before the search answers Select adds nothing, rather than a stock called ESZ6.
  const slow = conn.request; let answer; conn.request = (op, args) => (op === 'search' ? new Promise(r => { answer = () => r({ results: [] }); }) : slow(op, args));
  const early = await open(null, 'ESZ6');
  assert.equal(early.m.querySelector('.pick-row.typed'), null);
  doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await early.pending, null);
  answer(); await wait(); conn.request = slow;
  // A contract Schwab doesn't have, typed under US equities, does not become a stock called ESU6.
  const missing = await open(null, 'CLU6');
  assert.equal(missing.m.querySelector('.pick-row.typed'), null);
  doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await missing.pending, null);
  // Found on CME (no row for it there in this fake), then switched to US equities: what was found was for the other exchange.
  const switched = await open('CME', 'CLU6');
  const [, ex2] = switched.m.querySelectorAll('select'); ex2.value = 'US'; ex2.dispatchEvent({ type: 'change' });
  doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await switched.pending, null);
  // Select with a slash still typed: nothing, and it says what to do.
  const unpicked = await open(null, '/ES');
  doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await unpicked.pending, null);
  assert.match(doc.body.textContent, /pick the contract from the list/);
});

test('details: a future\'s market asks Schwab by exchange and desk name', async () => {
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { showInstrumentInfo } = await import('../src/desk/instrument-info.ts');
  const asked = [], request = async (op, args) => { asked.push([op, args]); return { details: { assetMainType: 'FUTURE', quote: { lastPrice: 7541.5 }, reference: { futureMultiplier: 50 }, regular: {}, extended: {}, fundamental: {}, company: {}, indicative: null } }; };
  const pending = showInstrumentInfo({ id: 'schwab|CME:ESZ6' }, { sources: { schwab: { state: 'connected', facts: { delayed: { ESZ6: false }, quotes: { ESZ6: { status: 'Normal' } } } } }, markets: [] }, doc, request);
  await settle(15);
  assert.deepEqual(asked, [['schwab-details', { symbol: 'ESZ6', exchange: 'CME' }]]);
  const modal = doc.body.querySelector('.modal'); assert.match(modal.textContent, /no book for futures/); assert.match(modal.textContent, /marks these quotes real time/);
  doc.body.querySelector('.modal-shade').querySelectorAll('button').find(b => b.textContent === 'Close').click(); await pending;
  const x = source(); assert.equal(x.s.futureName('CME', 'ESZ6'), '/ESZ26'); assert.equal(x.s.futureName('EUREX', 'FDAXZ6'), null);
});

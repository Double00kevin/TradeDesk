// Mega-caps watch panel: the rules (src/core/megacaps.mjs) and the Schwab reader behind them (server/desk/breadth.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MEGA_BENCHMARK, MEGA_DEFAULTS, megaBoard, megaRead } from '../src/core/megacaps.mjs';
import { BREADTH_QUOTES, BreadthReader, readQuotes } from '../server/desk/breadth.mjs';

const MIN = 60e3, ct = (day, h, m = 0, s = 0) => Date.UTC(2026, 10, day, h + 6, m, s); // November 2026 is CST: CT = UTC − 6
const OPEN = ct(12, 8, 30), CLOSE = ct(12, 15); // Thursday 2026-11-12
const bars = (from, count, price) => Array.from({ length: count }, (_, i) => ({ datetime: from + i * MIN, open: price, high: price, low: price, close: price, volume: 1000 }));
const dailyBar = (day, close) => ({ datetime: ct(day, 0), open: close, high: close, low: close, close, volume: 1e6 });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, a + ' is not ' + b);
const SYMS = MEGA_DEFAULTS.map(f => f.symbol);

test('the starting list is the seven (Kevin, 2026-11-13), measured against QQQ', () => {
  assert.deepEqual(SYMS, ['NVDA', 'AAPL', 'MSFT', 'AMZN', 'GOOGL', 'META', 'TSLA']); assert.equal(MEGA_BENCHMARK, 'QQQ');
  assert.deepEqual(MEGA_DEFAULTS[0], { symbol: 'NVDA', label: 'Nvidia', group: '' });
});

test('the read: narrow when QQQ is up but fewer than half are; holding up the other way round; a 0.00% move is flat', () => {
  const state = (pcts, q, total) => megaRead(pcts, q, total).state;
  assert.equal(state([1, 1, 1, -1, -1, -1, -1], 0.4), 'narrow'); assert.equal(state([1, 1, 1, 1, -1, -1, -1], 0.4), 'broad-up');
  assert.equal(state([1, 1, 1, 1, -1, -1, -1, -1], 0.4), 'broad-up', 'exactly half up is not narrow');
  assert.equal(state([1, 1, 1, 1, -1, -1, -1], -0.4), 'holding'); assert.equal(state([1, 1, 1, -1, -1, -1, -1], -0.4), 'broad-down');
  assert.equal(state([1, 1, 1, 1, 1, 1, 1], 0.004), 'flat', 'QQQ shows 0.00%');
  assert.deepEqual(megaRead([0.004, -0.004, 1, null], 1), { state: 'narrow', up: 1, down: 0, flat: 2, of: 3, qqq: 1 });
  assert.equal(state([1, 1, 1, null, null, null, null], 1), 'unknown', 'fewer than half known'); assert.equal(state([1, 1, 1, 1], null), 'unknown'); assert.equal(state([], 1), 'unknown');
});

function marketAt(now, last) {
  const n = Math.floor((now - OPEN) / MIN), all = [...SYMS, 'QQQ'];
  return { now, open: true, stocks: MEGA_DEFAULTS, minutes: 15, staleSeconds: 20,
    quotes: Object.fromEntries(all.map(s => [s, { last: last[s], prevClose: 100, t: now - 1000, tradeT: now - 1000, regularLast: last[s] }])),
    minute: Object.fromEntries(all.map(s => [s, bars(OPEN, n, 100)])), daily: {} };
}

test('in market hours: Sectors-style rows against QQQ, and the read in words', () => {
  const now = OPEN + 60 * MIN + 30e3, last = { QQQ: 100.5, NVDA: 103, AAPL: 99.5, MSFT: 99.8, AMZN: 99.9, GOOGL: 100, META: 99, TSLA: 101 };
  const b = megaBoard(marketAt(now, last)), row = s => b.rows.find(r => r.symbol === s);
  assert.deepEqual(b.rows.map(r => r.symbol), ['NVDA', 'TSLA', 'GOOGL', 'AMZN', 'MSFT', 'AAPL', 'META'], 'ranked by the day');
  near(row('NVDA').pct, 3); near(row('NVDA').rel, 2.5); assert.equal(row('NVDA').above, true); assert.equal(row('META').above, false); near(row('TSLA').pctRecent, 1); assert.equal(row('NVDA').ext, null);
  assert.equal(b.read.state, 'narrow'); assert.deepEqual([b.read.up, b.read.down, b.read.flat, b.read.of, b.read.aboveVwap, b.read.vwapKnown], [2, 4, 1, 7, 2, 7]);
  assert.deepEqual(b.words, ['Narrow: QQQ is up 0.50% but only 2 of 7 mega-caps are up (Nvidia, Tesla).', '2 of 7 up today; 2 of 7 above VWAP.']); assert.equal(b.ext, null);
  assert.equal(megaBoard(marketAt(now, { ...last, AAPL: 100.4, MSFT: 100.2 })).words[0], 'Broad: QQQ is up 0.50% and 4 of 7 mega-caps are up with it.');
  assert.equal(megaBoard(marketAt(now, { ...last, QQQ: 99.5, AAPL: 100.4, MSFT: 100.2 })).words[0], 'Holding up: QQQ is down 0.50% but only 2 of 7 mega-caps are down (Amazon, Meta).');
  assert.equal(megaBoard(marketAt(now, { ...last, QQQ: 99.5 })).words[0], 'Broad: QQQ is down 0.50% and 4 of 7 mega-caps are down with it.');
  assert.equal(megaBoard(marketAt(now, { ...last, NVDA: 99, TSLA: 99 })).words[0], 'Narrow: QQQ is up 0.50% but none of 7 mega-caps are up.');
  const few = marketAt(now, last); for (const s of ['AAPL', 'MSFT', 'AMZN', 'GOOGL']) delete few.quotes[s];
  const u = megaBoard(few); assert.equal(u.read.state, 'unknown'); assert.equal(u.words[0], 'No read yet: waiting for QQQ and the mega-caps.');
});

// Schwab's real replies on Friday 2026-11-13 at 8:10 AM CT: each stock's regular close (Thursday) and its live premarket last trade.
const SAMPLE = { NVDA: [166.19, 170.3399], AAPL: [354.88, 356.42], MSFT: [523, 517.94], AMZN: [267.44, 269.82], GOOGL: [298.7, 303.3], META: [623.61, 625.5], TSLA: [397.45, 403.49], QQQ: [688.17, 689.6] };
function closedAt(now, tradeT) {
  const all = Object.keys(SAMPLE);
  return { now, open: false, stocks: MEGA_DEFAULTS, minutes: 15,
    quotes: Object.fromEntries(all.map(s => [s, { last: SAMPLE[s][1], prevClose: SAMPLE[s][0], t: now - 500, tradeT, regularLast: SAMPLE[s][0] }])),
    minute: Object.fromEntries(all.map(s => [s, bars(OPEN, 390, SAMPLE[s][0])])), daily: Object.fromEntries(all.map(s => [s, [dailyBar(10, SAMPLE[s][0]), dailyBar(11, SAMPLE[s][0] / 1.01)]])) };
}

test('outside regular hours: the row keeps the session close, and the premarket or after-hours move sits beside it, tagged', () => {
  const now = ct(13, 8, 10, 48), b = megaBoard(closedAt(now, now - 2000)), row = s => b.rows.find(r => r.symbol === s);
  assert.equal(row('NVDA').last, 166.19, 'the close, not the premarket trade'); near(row('NVDA').pct, 1, 1e-9);
  assert.deepEqual(row('NVDA').ext, { last: 170.3399, pct: (170.3399 / 166.19 - 1) * 100, base: 166.19, time: now - 2000 });
  assert.deepEqual(SYMS.map(s => row(s).ext.pct.toFixed(2)), ['2.50', '0.43', '-0.97', '0.89', '1.54', '0.30', '1.52'], 'the same numbers Schwab showed as its own % change');
  assert.equal(b.ext.when, 'premarket'); assert.equal(b.ext.asOf, now - 2000); near(b.ext.qqq.pct, (689.6 / 688.17 - 1) * 100); assert.deepEqual([b.ext.read.state, b.ext.read.up, b.ext.read.of], ['broad-up', 6, 7]);
  assert.deepEqual([b.words[0], b.words[2]], ['Broad: QQQ is up 1.00% and 7 of 7 mega-caps are up with it.', 'Premarket, broad: QQQ is up 0.21% and 6 of 7 mega-caps are up with it.']); assert.match(b.words[1], /^7 of 7 up on the day; \d of 7 above VWAP\.$/);
  // The same evening the trade is after hours.
  const eve = ct(12, 17), e = megaBoard(closedAt(eve, eve - 1000)); assert.equal(e.ext.when, 'after hours'); assert.match(e.words[2], /^After hours, broad:/);
  // No trade since the close: nothing extra is shown.
  const none = megaBoard(closedAt(eve, CLOSE - 1000)); assert.equal(none.ext, null); assert.equal(none.rows.every(r => r.ext == null), true); assert.equal(none.words.length, 2);
  // Without Schwab's regular-hours last price the move is measured from the close shown.
  const m = closedAt(now, now - 2000); for (const q of Object.values(m.quotes)) q.regularLast = null; near(megaBoard(m).rows.find(r => r.symbol === 'MSFT').ext.pct, (517.94 / 523 - 1) * 100);
  // A premarket where QQQ is up on one stock.
  const n = closedAt(now, now - 2000); for (const s of SYMS.slice(1)) n.quotes[s].last = SAMPLE[s][0] * 0.99;
  assert.equal(megaBoard(n).words[2], 'Premarket, narrow: QQQ is up 0.21% but only 1 of 7 mega-caps is up (Nvidia).');
  // In regular hours there is never an extended-hours column.
  assert.equal(megaBoard({ ...closedAt(now, now - 2000), open: true, now: OPEN + 390 * MIN - 1 }).ext, null);
});

test('the reader: the stocks ride in the one quote request and the paced history queue; the close is re-read two minutes after the bell', async () => {
  let now = CLOSE - 4 * MIN; const asked = [], saved = { megacaps: [{ symbol: 'NVDA', label: 'Nvidia' }], themes: [{ symbol: 'SMH', label: 'Semis' }], sectors: [{ symbol: 'XLK', label: 'Technology' }] };
  const api = {
    quotes: async list => Object.fromEntries(list.map(s => [s, { quote: { lastPrice: 101, closePrice: 100, openPrice: 100, tradeTime: now - 700, quoteTime: now - 500 }, regular: { regularMarketLastPrice: 100.5 } }])),
    priceHistory: async sym => { asked.push(sym); return { candles: bars(OPEN, 386, 100) }; },
    history: async () => ({ candles: [dailyBar(10, 90), dailyBar(11, 100)] }),
  };
  assert.deepEqual(readQuotes(await api.quotes(['NVDA'])).NVDA, { last: 101, open: 100, prevClose: 100, t: now - 500, tradeT: now - 700, regularLast: 100.5 });
  const r = new BreadthReader({ api: () => api, connected: () => true, settings: () => saved, now: () => now, window: () => [OPEN, CLOSE], log: () => {} });
  assert.deepEqual(r.fundSymbols(), ['XLK', 'SMH', 'NVDA']);
  const step = async ms => { now += ms; await r.tick(); await new Promise(y => setImmediate(y)); }, count = sym => asked.filter(s => s === sym).length;
  for (let i = 0; i < 79; i++) await step(3000); // to three seconds before the bell
  const s = r.snapshot(); assert.equal(s.state, 'open'); assert.deepEqual(s.megacaps.funds, [{ symbol: 'NVDA', label: 'Nvidia', group: '' }]); near(s.megacaps.rows[0].pct, 1); assert.equal(s.megacaps.rows[0].above, true);
  const before = [count('NVDA'), count('SPY'), count('XLK')]; assert.ok(before.every(n => n >= 1));
  await step(4000); for (let i = 0; i < 30; i++) await step(3000); // 91 seconds after the bell
  assert.deepEqual([count('NVDA'), count('SPY'), count('XLK')], before, 'not yet: the last minute may not be in');
  for (let i = 0; i < 20; i++) await step(3000);
  assert.deepEqual([count('NVDA'), count('SPY'), count('XLK')], before.map(n => n + 1), 'once more, two minutes after the bell');
  for (let i = 0; i < 20; i++) await step(3000);
  assert.deepEqual([count('NVDA'), count('SPY'), count('XLK')], before.map(n => n + 1), 'and only once');
  assert.equal(r.snapshot().state, 'closed'); r.stop();
  // No saved list: the seven, after the 37 funds.
  const plain = new BreadthReader({ api: () => api, connected: () => true, settings: () => undefined, now: () => now });
  assert.equal(plain.fundSymbols().length, 44); assert.deepEqual(plain.snapshot().megacaps.funds.map(f => f.symbol), SYMS); assert.ok(!BREADTH_QUOTES.includes('NVDA'));
});

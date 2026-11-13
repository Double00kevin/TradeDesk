// Sectors and Themes watch panels: the rules (src/core/rotation.mjs) and the Schwab reader behind them (server/desk/breadth.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MAX_FUNDS, SECTOR_DEFAULTS, THEME_DEFAULTS, fundsFromText, fundsToText, normaliseFunds, rotationBoard } from '../src/core/rotation.mjs';
import { BREADTH_DEFAULTS, normaliseBreadthSettings } from '../src/core/breadth.mjs';
import { BREADTH_QUOTES, BreadthReader } from '../server/desk/breadth.mjs';

const MIN = 60e3, DAY = 86400e3, ct = (day, h, m = 0) => Date.UTC(2026, 10, day, h + 6, m); // November 2026 is CST: CT = UTC − 6
const OPEN = ct(12, 8, 30); // Thursday 2026-11-12, 8:30 AM CT
/** `count` one-minute bars from `from`, the price moving `step` a minute from `start`; `skip` leaves minutes out (a thin fund). */
const bars = (from, count, start, step = 0, { volume = 1000, skip = () => false } = {}) => Array.from({ length: count }, (_, i) => ({ datetime: from + i * MIN, open: start + i * step, high: start + i * step, low: start + i * step, close: start + i * step, volume })).filter((_, i) => !skip(i));
const dailyBar = (day, close) => ({ datetime: ct(day, 0), open: close, high: close, low: close, close, volume: 1e6 });
const near = (a, b, eps = 1e-9) => assert.ok(Math.abs(a - b) < eps, a + ' is not ' + b);

test('the starting lists are Kevin\'s (2026-11-12): 11 sectors and 26 themes, with his five changes', () => {
  assert.equal(SECTOR_DEFAULTS.length, 11); assert.equal(THEME_DEFAULTS.length, 26);
  const themes = THEME_DEFAULTS.map(f => f.symbol);
  for (const gone of ['KBE', 'IWM', 'ICLN']) assert.equal(themes.includes(gone), false, gone + ' is not on the list');
  for (const kept of ['KBWB', 'TAN', 'QTUM', 'SMH']) assert.ok(themes.includes(kept), kept);
  assert.equal(THEME_DEFAULTS.find(f => f.symbol === 'XOP').label, 'Oil and gas producers'); assert.equal(THEME_DEFAULTS.find(f => f.symbol === 'KBWB').label, 'Big banks');
  assert.deepEqual([...new Set(THEME_DEFAULTS.map(f => f.group))], ['Tech and growth', 'Momentum stories', 'Health', 'Money and rates', 'Real economy', 'Markets']);
  assert.equal(new Set([...SECTOR_DEFAULTS, ...THEME_DEFAULTS].map(f => f.symbol)).size, 37);
});

test('a saved fund list: plain symbols only, no repeats, at most 40; an empty or broken list falls back to the starting one', () => {
  const got = normaliseFunds([{ symbol: ' smh ', label: 'Semis', group: 'Tech' }, { symbol: 'SMH', label: 'again' }, { symbol: '/ES', label: 'a future' }, { symbol: '$TICK' }, { symbol: 'BRK.B' }, { symbol: 'ARKK', label: 'x'.repeat(80), group: 'a | b' }, null], SECTOR_DEFAULTS);
  assert.deepEqual(got.map(f => f.symbol), ['SMH', 'BRK.B', 'ARKK']);
  assert.deepEqual(got[0], { symbol: 'SMH', label: 'Semis', group: 'Tech' }); assert.equal(got[1].label, 'BRK.B'); assert.equal(got[2].label.length, 30); assert.equal(got[2].group, 'a b');
  assert.equal(normaliseFunds(Array.from({ length: 60 }, (_, i) => ({ symbol: 'A' + i })), SECTOR_DEFAULTS).length, MAX_FUNDS);
  for (const bad of [null, [], 'XLK', [{ symbol: '' }], [{ symbol: 'drop table' }]]) assert.deepEqual(normaliseFunds(bad, SECTOR_DEFAULTS), SECTOR_DEFAULTS.map(f => ({ ...f })));
  // The settings box: one fund per line, and back again.
  assert.equal(fundsToText(THEME_DEFAULTS.slice(0, 2)), 'SMH | Semis | Tech and growth\nIGV | Software | Tech and growth'); assert.equal(fundsToText(SECTOR_DEFAULTS.slice(0, 1)), 'XLK | Technology');
  assert.deepEqual(normaliseFunds(fundsFromText(fundsToText(THEME_DEFAULTS)), []), THEME_DEFAULTS.map(f => ({ ...f })));
  assert.deepEqual(normaliseFunds(fundsFromText('arkk | Innovation\n\n  \nXLK'), []), [{ symbol: 'ARKK', label: 'Innovation', group: '' }, { symbol: 'XLK', label: 'XLK', group: '' }]);
  assert.equal(normaliseBreadthSettings({}).rotationMinutes, 15); assert.equal(normaliseBreadthSettings({ rotationMinutes: 5 }).rotationMinutes, 5); assert.equal(normaliseBreadthSettings({ rotationMinutes: 99 }).rotationMinutes, BREADTH_DEFAULTS.rotationMinutes);
});

const FUNDS = [{ symbol: 'AAA', label: 'Alpha', group: 'One' }, { symbol: 'BBB', label: 'Beta', group: 'One' }, { symbol: 'CCC', label: 'Gamma', group: 'Two' }, { symbol: 'DDD', label: 'Delta', group: 'Two' }, { symbol: 'EEE', label: 'Thin one', group: '' }];
function marketAt(now) {
  const n = Math.floor((now - OPEN) / MIN), q = (last, prevClose, age = 1000) => ({ last, prevClose, t: now - age });
  return {
    now, open: true, funds: FUNDS, benchmark: 'QQQ', minutes: 15, staleSeconds: 20,
    quotes: { QQQ: q(101, 100), AAA: q(103, 100), BBB: q(99, 100), CCC: q(101.5, 100), DDD: q(100.2, 100), EEE: q(50, 50, 45e3), FFF: q(50, 50, 6 * MIN) },
    minute: { QQQ: bars(OPEN, n, 100.5), AAA: bars(OPEN, n, 100, 0.05), BBB: bars(OPEN, n, 100, -0.02), CCC: bars(OPEN, n, 102), DDD: bars(OPEN, n, 100), EEE: bars(OPEN, n, 50, 0, { skip: i => i % 2 === 1 }) },
    daily: { AAA: [dailyBar(10, 90), dailyBar(11, 100)] },
  };
}

test('in market hours: today from the prior close, against the benchmark, against VWAP, the last 15 minutes, ranked', () => {
  const now = OPEN + 60 * MIN + 30e3, b = rotationBoard(marketAt(now)), row = s => b.rows.find(r => r.symbol === s);
  assert.deepEqual(b.rows.map(r => r.symbol), ['AAA', 'CCC', 'DDD', 'EEE', 'BBB']); assert.deepEqual(b.rows.map(r => r.rank), [1, 2, 3, 4, 5]);
  near(b.benchmark.pct, 1); near(row('AAA').pct, 3); near(row('AAA').rel, 2); near(row('BBB').pct, -1); near(row('BBB').rel, -2); near(row('DDD').rel, -0.8, 1e-6);
  assert.equal(row('AAA').prev, 100, 'the daily bar before today'); assert.equal(row('BBB').prev, 100, 'no daily bars yet: Schwab\'s previous close, on the session\'s own day');
  // VWAP: AAA climbed from 100 to 102.95, so its VWAP is their middle; last 103 is above it. CCC sat at 102 and is now below.
  near(row('AAA').vwap, 100 + 0.05 * 59 / 2); assert.equal(row('AAA').above, true); assert.equal(row('CCC').above, false); near(row('CCC').vsVwap, (101.5 / 102 - 1) * 100);
  // 15 minutes ago = 9:15:30; the newest minute that had ended by then is the 9:14 bar (index 44).
  near(row('AAA').ago, 100 + 0.05 * 44); near(row('AAA').pctRecent, (103 / 102.2 - 1) * 100); near(row('BBB').pctRecent, (99 / (100 - 0.02 * 44) - 1) * 100);
  assert.deepEqual(b.leading, ['AAA', 'CCC']); assert.deepEqual(b.lagging, ['BBB', 'EEE']);
  assert.deepEqual(b.words, ['Leading: Alpha, Gamma. Lagging: Beta, Thin one.', '2 of 5 ahead of QQQ; 2 of 5 above VWAP.']);
  assert.deepEqual(b.groups.map(g => g.name), ['One', 'Two']); near(b.groups[0].pct, 1); near(b.groups[1].pct, 0.85, 1e-6); assert.deepEqual(b.groups[0].symbols, ['AAA', 'BBB']);
  // A fund that trades every other minute is tagged thin. Its quote can sit for a while with the feed fine: 45 seconds is not
  // stale, 6 minutes is.
  assert.equal(row('EEE').thin, true); assert.equal(row('AAA').thin, false); assert.equal(row('EEE').stale, false); assert.equal(row('AAA').stale, false);
  assert.equal(rotationBoard({ ...marketAt(now), funds: [{ symbol: 'FFF', label: 'Quiet', group: '' }] }).rows[0].stale, true);
});

test('early and missing numbers show as not known, never as a guess', () => {
  const early = rotationBoard(marketAt(OPEN + 10 * MIN)), a = early.rows.find(r => r.symbol === 'AAA');
  assert.equal(a.ago, null, '15 minutes ago is before the open'); assert.equal(a.pctRecent, null); near(a.pct, 3);
  const m = marketAt(OPEN + 60 * MIN); delete m.quotes.CCC; m.minute.DDD = bars(OPEN - DAY, 390, 100); m.minute.QQQ = [];
  const b = rotationBoard(m), row = s => b.rows.find(r => r.symbol === s);
  assert.equal(row('CCC').pct, null); assert.equal(row('CCC').rank, null); assert.equal(row('CCC').stale, true); assert.equal(b.rows.at(-1).symbol, 'CCC', 'unranked rows go last');
  assert.equal(row('DDD').vwap, null, 'yesterday\'s bars are not today\'s session'); assert.equal(row('DDD').above, null); near(row('DDD').pct, 0.2, 1e-6);
  assert.equal(rotationBoard({ ...m, feedStale: true }).rows.every(r => r.stale), true);
  assert.deepEqual(rotationBoard({ now: OPEN, open: true, funds: FUNDS, benchmark: 'QQQ' }).words, []);
});

test('outside regular hours every price is the session close, and the change stays right before the next open', () => {
  const session = sym => ({ QQQ: bars(OPEN, 390, 100, 0.01), AAA: bars(OPEN, 390, 100, 0.02), BBB: bars(OPEN, 390, 100, -0.01), CCC: bars(OPEN, 390, 102), DDD: bars(OPEN, 390, 100), EEE: bars(OPEN, 390, 50) })[sym];
  const minute = Object.fromEntries(['QQQ', 'AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map(s => [s, session(s)]));
  const daily = Object.fromEntries(['QQQ', 'AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map(s => [s, [dailyBar(10, 90), dailyBar(11, 100)]]));
  // 6:00 PM CT the same day: after-hours trades (the quotes) are ignored.
  const evening = ct(12, 18), quotes = Object.fromEntries(['QQQ', 'AAA', 'BBB', 'CCC', 'DDD', 'EEE'].map(s => [s, { last: 500, prevClose: 100, t: evening - 1000 }]));
  const b = rotationBoard({ now: evening, open: false, funds: FUNDS, benchmark: 'QQQ', quotes, minute, daily }), a = b.rows.find(r => r.symbol === 'AAA');
  near(a.last, 100 + 0.02 * 389); near(a.pct, 0.02 * 389); near(b.benchmark.pct, 0.01 * 389); assert.equal(a.time, ct(12, 15)); assert.equal(a.stale, false);
  near(a.ago, 100 + 0.02 * 374, 1e-9); // the last 15 minutes of the session: the 2:44 PM bar
  // 7:00 AM CT the next morning: Schwab's previous close has moved on to yesterday's close, and today's daily bar list now
  // includes yesterday. The change shown is still yesterday's session against the day before it.
  const morning = ct(13, 7), next = Object.fromEntries(Object.entries(daily).map(([s, list]) => [s, [...list, dailyBar(12, session(s).at(-1).close)]]));
  const moved = Object.fromEntries(Object.entries(quotes).map(([s, q]) => [s, { ...q, prevClose: session(s).at(-1).close, t: morning - 1000 }]));
  const m = rotationBoard({ now: morning, open: false, funds: FUNDS, benchmark: 'QQQ', quotes: moved, minute, daily: next }).rows.find(r => r.symbol === 'AAA');
  near(m.pct, 0.02 * 389); assert.equal(m.prev, 100);
  // With no daily bars that morning the change is not known: Schwab's previous close would give a false 0%.
  assert.equal(rotationBoard({ now: morning, open: false, funds: FUNDS, benchmark: 'QQQ', quotes: moved, minute, daily: {} }).rows[0].pct, null);
});

test('the reader: the funds ride in the one quote request; their history is asked one request at a time, 3 seconds apart', async () => {
  let now = OPEN + 60 * MIN; const asked = { quotes: [], minute: [], daily: [] }, saved = { themes: [{ symbol: 'SMH', label: 'Semis', group: 'Tech' }, { symbol: 'ARKK', label: 'Innovation', group: 'Tech' }], sectors: [{ symbol: 'XLK', label: 'Technology' }], megacaps: [{ symbol: 'XLK', label: 'the mega-caps list has its own test; here it repeats XLK' }] };
  const api = {
    quotes: async list => { asked.quotes.push(list); return Object.fromEntries(list.filter(s => !s.startsWith('/')).map(s => [s, { quote: { lastPrice: 101, closePrice: 100, openPrice: 100, tradeTime: now - 500, quoteTime: now - 500 } }])); },
    priceHistory: async sym => { asked.minute.push(sym); if (sym === 'XLK' && asked.minute.filter(s => s === 'XLK').length === 1) throw Error('boom'); return { candles: bars(OPEN, 60, 100) }; },
    history: async sym => { asked.daily.push(sym); return { candles: [dailyBar(10, 90), dailyBar(11, 100)] }; },
  };
  const logs = [], r = new BreadthReader({ api: () => api, connected: () => true, settings: () => saved, now: () => now, window: () => [OPEN, OPEN + 390 * MIN], log: t => logs.push(t) });
  r.slow = async () => {}; // the other panels' history is not under test here
  await r.tick(); await new Promise(y => setImmediate(y));
  assert.deepEqual(asked.quotes[0], [...BREADTH_QUOTES, 'XLK', 'ARKK'], 'SMH is already an anchor: asked once');
  // The Macro panel's history is first in the same queue: its five futures, then its four index and fund symbols (tests/macro.test.mjs).
  const step = async ms => { now += ms; await r.tick(); await new Promise(y => setImmediate(y)); };
  assert.deepEqual(asked.minute, ['/CL'], 'one request');
  await step(1000); assert.equal(asked.minute.length, 1, 'nothing more inside the pause');
  await step(2000); for (let i = 0; i < 7; i++) await step(3000);
  assert.deepEqual(asked.minute, ['/CL', '/GC', '/BTC', '/ZN', '/6E', '$TNX', '$TYX', 'UUP', 'HYG']);
  const funds = () => asked.minute.slice(9);
  await step(3000); assert.deepEqual([funds(), asked.daily], [['XLK'], []], 'one request, and XLK failed');
  assert.match(logs[0], /XLK minute history not read: boom/);
  await step(3000); assert.equal(funds().length, 1, 'a failure pauses the queue');
  await step(12e3); assert.deepEqual(funds(), ['XLK', 'ARKK'], 'minute bars first; SMH\'s come with the anchors');
  for (let i = 0; i < 7; i++) await step(3000);
  assert.deepEqual(asked.daily, ['$TNX', '$TYX', 'UUP', 'HYG', 'XLK', 'SMH', 'ARKK'], 'then daily bars, once a day');
  await step(3000); assert.deepEqual(funds(), ['XLK', 'ARKK', 'XLK'], 'the failed one is asked again (30 seconds had passed)');
  await step(3000); await step(3000); assert.equal(funds().length, 3, 'then nothing is due');
  await step(5 * MIN); for (let i = 0; i < 5; i++) await step(3000);
  assert.deepEqual(funds().slice(3), ['$TNX', '$TYX', 'UUP', 'HYG', 'ARKK', 'XLK'], 'after 5 minutes: the oldest first');
  r.minute.QQQ = bars(OPEN, 60, 100); r.minute.SPY = bars(OPEN, 60, 100); r.minute.SMH = bars(OPEN, 60, 100);
  const s = r.snapshot();
  assert.deepEqual(s.rotation.themes.funds, [{ symbol: 'SMH', label: 'Semis', group: 'Tech' }, { symbol: 'ARKK', label: 'Innovation', group: 'Tech' }]); assert.equal(s.rotation.themes.benchmark.symbol, 'QQQ'); assert.equal(s.rotation.sectors.benchmark.symbol, 'SPY');
  near(s.rotation.themes.rows.find(x => x.symbol === 'ARKK').pct, 1); assert.equal(s.rotation.themes.rows.find(x => x.symbol === 'SMH').above, true, 'SMH uses the anchors\' minute bars');
  assert.equal(s.rotation.sectors.rows[0].vwap, 100); assert.equal(s.rotation.themes.minutes, 15);
  r.stop();
  // No saved lists: Kevin's starting lists.
  const plain = new BreadthReader({ api: () => api, connected: () => true, settings: () => undefined, now: () => now });
  assert.equal(plain.fundSymbols().length, 44, 'the 37 funds and the 7 mega-cap stocks'); assert.equal(plain.snapshot().rotation.themes.rows.length, 26); assert.equal(plain.snapshot().rotation.sectors.rows.length, 11);
});

test('outside regular hours the price is Schwab\'s official close, not the last minute before the bell (seen 2026-11-13)', () => {
  const open = Date.UTC(2026, 10, 13, 14, 30), min = (i, close) => ({ datetime: open + i * 60e3, open: close, high: close, low: close, close, volume: 1000 });
  const minute = { SPY: [min(0, 700), min(389, 701)], META: [min(0, 630), min(389, 641.99)] }, daily = { META: [{ datetime: Date.UTC(2026, 10, 12, 5), close: 623.61 }] };
  const board = q => rotationBoard({ now: open + 400 * 60e3, open: false, funds: [{ symbol: 'META', label: 'Meta', group: '' }], benchmark: 'SPY', quotes: { META: q }, minute, daily }).rows[0];
  assert.equal(board({ last: 638.38, regularLast: 641.69 }).last, 641.69); assert.ok(Math.abs(board({ last: 638.38, regularLast: 641.69 }).pct - (641.69 / 623.61 - 1) * 100) < 1e-9);
  assert.equal(board({ last: 638.38 }).last, 641.99, 'no regular close from Schwab: the last minute');
  assert.equal(board({ last: 638.38, regularLast: 600 }).last, 641.99, 'a regular close more than 1% from the last minute is not trusted');
  assert.equal(rotationBoard({ now: open + 100 * 60e3, open: true, funds: [{ symbol: 'META', label: 'Meta', group: '' }], benchmark: 'SPY', quotes: { META: { last: 640, regularLast: 641.69, t: open + 100 * 60e3 } }, minute, daily }).rows[0].last, 640, 'in regular hours: the live price');
});

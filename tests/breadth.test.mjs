// Watch panels: Kevin's breadth rules (src/core/breadth.mjs) and the Schwab reader behind them (server/desk/breadth.mjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { ANCHORS, BREADTH_DEFAULTS, adRead, anchorsRead, breadthSnapshot, combineReads, cumulativeTick, dailyRead, fearRead, intradayRead, isOverflow, lastSession, normaliseBreadthSettings, openingRange, sessionVwap, termStructure, valueAgo } from '../src/core/breadth.mjs';
import { BREADTH_QUOTES, BreadthReader, readQuotes } from '../server/desk/breadth.mjs';

const OPEN = Date.UTC(2026, 10, 11, 14, 30), MIN = 60e3, DAY = 86400e3; // 8:30 CT on Wednesday November 11, 2026
const bar = (i, close, volume = 1000, from = OPEN) => ({ datetime: from + i * MIN, open: close, high: close + 1, low: close - 1, close, volume });
const flat = (n, close, volume = 1000) => Array.from({ length: n }, (_, i) => bar(i, close, volume));
const S = BREADTH_DEFAULTS;

test('defaults are Kevin\'s numbers, and settings outside their limits fall back to them', () => {
  assert.deepEqual({ ...S }, { smaDays: 20, openingRangeMinutes: 15, anchorsGreen: 5, anchorsRed: 2, nqWeight: 2, nqGreen: 6, nqRed: 3, lookbackMinutes: 15, staleSeconds: 20, futuresMinutes: 15, rotationMinutes: 15, macroMinutes: 15, creditHygPct: 0.1, creditQqqPct: 0.1, macroMovePct: 0.02, macroMoveYield: 0.5, macroHoldSeconds: 30 });
  assert.deepEqual(normaliseBreadthSettings(null), { ...S });
  assert.equal(normaliseBreadthSettings({ lookbackMinutes: 5 }).lookbackMinutes, 5);
  assert.equal(normaliseBreadthSettings({ lookbackMinutes: 500 }).lookbackMinutes, 15);
  assert.equal(normaliseBreadthSettings({ smaDays: 'x', extra: 1 }).smaDays, 20);
  assert.equal('extra' in normaliseBreadthSettings({ extra: 1 }), false);
  const crossed = normaliseBreadthSettings({ anchorsGreen: 2, anchorsRed: 4 }); // red at or above green makes no sense
  assert.deepEqual([crossed.anchorsGreen, crossed.anchorsRed], [5, 2]);
});

test('daily regime: above the average and yesterday\'s high is bullish, below both lows is bearish, between is mixed', () => {
  const y = { average: 100, prevHigh: 102, prevLow: 98 };
  assert.equal(dailyRead({ last: 103, ...y }), 'bullish');
  assert.equal(dailyRead({ last: 97, ...y }), 'bearish');
  assert.equal(dailyRead({ last: 101, ...y }), 'mixed'); // above the average, not above yesterday's high
  assert.equal(dailyRead({ last: 99, ...y }), 'mixed');
  assert.equal(dailyRead({ last: 103, average: null, prevHigh: 102, prevLow: 98 }), 'unknown');
  assert.equal(combineReads(['bullish', 'bullish']), 'bullish');
  assert.equal(combineReads(['bullish', 'mixed']), 'mixed');
  assert.equal(combineReads(['bullish', 'bearish']), 'mixed'); // SPY and QQQ disagree
  assert.equal(combineReads(['bullish', 'unknown']), 'unknown');
});

test('intraday regime: VWAP and the 8:30–8:45 CT opening range; "forming" until the range is complete', () => {
  const bars = [...flat(15, 100), bar(15, 110), bar(16, 110)];
  const forming = openingRange(bars, 15, OPEN + 10 * MIN), done = openingRange(bars, 15, OPEN + 15 * MIN);
  assert.deepEqual([done.high, done.low, done.complete, forming.complete], [101, 99, true, false]); // the 110 bars are after 8:45
  assert.equal(intradayRead({ last: 105, vwap: 100, range: forming }), 'forming');
  assert.equal(intradayRead({ last: 105, vwap: 100, range: done }), 'bullish');
  assert.equal(intradayRead({ last: 95, vwap: 100, range: done }), 'bearish');
  assert.equal(intradayRead({ last: 100.5, vwap: 100, range: done }), 'mixed'); // above VWAP, inside the range
  assert.equal(intradayRead({ last: 105, vwap: null, range: done }), 'unknown');
});

test('VWAP is volume-weighted and starts at the newest session\'s first regular-hours bar', () => {
  assert.equal(sessionVwap([bar(0, 100, 100), bar(1, 200, 300)]), 175);
  assert.equal(sessionVwap([bar(0, 100, 0)]), null);
  const yesterday = [bar(0, 50, 1000, OPEN - DAY), bar(1, 50, 1000, OPEN - DAY)], today = [bar(0, 100), bar(1, 100)];
  const session = lastSession([...today, ...yesterday]);
  assert.deepEqual(session.map(b => b.datetime), [OPEN, OPEN + MIN]); // yesterday's bars are not in today's VWAP
  assert.equal(sessionVwap(session), 100);
  assert.deepEqual(lastSession(null), []);
});

test('anchors check: ES read counts the seven equally; NQ read counts QQQ and SMH twice', () => {
  const up = (...names) => Object.fromEntries(ANCHORS.map(s => [s, names.includes(s)]));
  let r = anchorsRead(up('SPY', 'QQQ', 'IWM', 'DIA', 'SMH'), S);
  assert.deepEqual([r.es.count, r.es.of, r.es.colour], [5, 7, 'green']);
  assert.deepEqual([r.nq.count, r.nq.of, r.nq.colour], [7, 9, 'green']);
  r = anchorsRead(up('SPY', 'IWM'), S); assert.deepEqual([r.es.colour, r.nq.count, r.nq.colour], ['red', 2, 'red']);
  r = anchorsRead(up('SPY', 'IWM', 'DIA', 'RSP'), S); assert.deepEqual([r.es.count, r.es.colour, r.nq.count, r.nq.colour], [4, 'yellow', 4, 'yellow']);
  r = anchorsRead(up('QQQ', 'SMH', 'SPY'), S); assert.deepEqual([r.es.count, r.es.colour, r.nq.count, r.nq.colour], [3, 'yellow', 5, 'yellow']);
  r = anchorsRead(up('QQQ', 'SMH', 'SPY', 'QQQE'), S); assert.deepEqual([r.es.colour, r.nq.count, r.nq.colour], ['yellow', 6, 'green']); // the two reads can differ
  r = anchorsRead({ ...up('SPY'), SMH: null }, S); assert.deepEqual([r.es.colour, r.nq.colour], ['unknown', 'unknown']); // an anchor without a VWAP yet
  assert.equal(anchorsRead(up(...ANCHORS), { ...S, nqWeight: 3 }).nq.of, 11);
});

test('A/D and fear checks use the 15-minute look-back; term structure names contango and backwardation', () => {
  assert.equal(adRead(500, 300), 'green'); assert.equal(adRead(-500, -300), 'red');
  assert.equal(adRead(-100, -300), 'yellow'); // rising but still negative: a turn, not yet green
  assert.equal(adRead(300, 500), 'yellow'); assert.equal(adRead(300, null), 'unknown');
  assert.equal(fearRead(17, 18, 17.5), 'green'); assert.equal(fearRead(19, 18, 18.5), 'red');
  assert.equal(fearRead(17.8, 18, 17.5), 'yellow'); // below the open but higher than 15 minutes ago
  assert.equal(fearRead(17, null, 17.5), 'unknown');
  assert.deepEqual(termStructure(17.49, 19.24).state, 'contango'); assert.equal(termStructure(25, 22).state, 'backwardation'); assert.equal(termStructure(null, 22), null);
  const samples = [{ t: 0, v: 1 }, { t: 10 * MIN, v: 2 }, { t: 20 * MIN, v: 3 }];
  assert.equal(valueAgo(samples, 26 * MIN, 15), 2); // newest sample at least 15 minutes old
  assert.equal(valueAgo(samples, 10 * MIN, 15), null); // not enough history yet
  assert.equal(valueAgo([{ t: 0, v: 1 }], 60 * MIN, 15), null); // the only sample is far too old to stand for "15 minutes ago"
  assert.equal(cumulativeTick([bar(-1, 900), bar(0, 200), bar(1, -50)], OPEN), 150); // the bar before the open is left out
});

test('the overflow number Schwab sent for Nasdaq up volume is refused, never shown as a volume', () => {
  assert.equal(isOverflow(92233720368.54776), true); assert.equal(isOverflow(36962617547), false);
  const now = OPEN + 60 * MIN, q = (last, extra = {}) => ({ last, open: last, prevClose: last, t: now - 1000, ...extra });
  const s = breadthSnapshot({ now, state: 'open', quotesAt: now, settings: S, quotes: { $UVOQE: q(92233720368.54776), $DVOQE: q(39550062461), $UVOL: q(36962617547), $DVOL: q(22992520751) } });
  assert.deepEqual([s.internals.voldQ.value, s.internals.voldQ.bad], [null, true]);
  assert.deepEqual([s.internals.voldN.value, s.internals.voldN.bad], [13970096796, false]); // $VOLD itself returns 0: up − down
});

function fullInput(now, state = 'open') {
  const q = (last, open = last) => ({ last, open, prevClose: last, t: now - 2000 });
  const minute = Object.fromEntries(ANCHORS.map(s => [s, flat(60, 100)])); minute.$TICK = flat(60, 10);
  const days = n => Array.from({ length: n }, (_, i) => ({ datetime: OPEN - (n - i) * DAY, open: 90, high: 95, low: 85, close: 90, volume: 1 }));
  const quotes = { ...Object.fromEntries(ANCHORS.map(s => [s, q(105)])), IWM: q(95), RSP: q(95), $TICK: q(412), $TICQE: q(120), $ADVN: q(2000), $DECN: q(800), $ADVQE: q(3000), $DECQE: q(1500), $UVOL: q(3e9), $DVOL: q(1e9), $UVOQE: q(5e9), $DVOQE: q(2e9), $TRIN: q(0.71), $TRIQE: q(0.26), $VIX: q(17.49, 18.81), $VXN: q(27), $VIX9D: q(16.06), $VIX3M: q(19.24) };
  const ago = now - 16 * MIN, samples = { vix: [{ t: ago, v: 17.9 }], adN: [{ t: ago, v: 900 }], adQ: [{ t: ago, v: 1800 }] };
  return { now, state, quotes, minute, daily: { SPY: days(25), QQQ: days(25) }, samples, settings: S, quotesAt: now };
}

test('one snapshot carries everything the four panels show', () => {
  const now = OPEN + 60 * MIN, s = breadthSnapshot(fullInput(now));
  assert.equal(s.vwapFrom, OPEN); assert.equal(s.session, '2026-11-11'); assert.equal(s.source, 'Schwab');
  assert.deepEqual(s.anchors.rows.map(r => r.above), [true, true, false, true, false, true, true]);
  assert.deepEqual([s.anchors.reads.es.count, s.anchors.reads.es.colour, s.anchors.reads.nq.count, s.anchors.reads.nq.colour], [5, 'green', 7, 'green']);
  assert.equal(s.regime.daily.read, 'bullish'); assert.equal(s.regime.daily.parts[0].average, 90); assert.equal(s.regime.daily.parts[0].prevHigh, 95);
  assert.equal(s.regime.intraday.read, 'bullish'); assert.equal(s.regime.note, null);
  assert.deepEqual(s.regime.checks, { anchors: { es: 'green', nq: 'green' }, ad: { es: 'green', nq: 'yellow' }, fear: 'green' }); // Nasdaq A/D 1500 is positive but below 1800
  assert.deepEqual([s.internals.addN.value, s.internals.addQ.value, s.internals.tickCum, s.internals.ad.es.ago], [1200, 1500, 600, 900]);
  assert.deepEqual([s.fear.term.state, s.fear.vixOpen, s.fear.vixAgo, s.fear.colour], ['contango', 18.81, 17.9, 'green']);
  assert.equal(s.internals.tick.stale, false);
});

test('a bullish daily read with a bearish intraday read carries Kevin\'s dip-buy note', () => {
  const now = OPEN + 60 * MIN, input = fullInput(now);
  input.quotes.SPY = { ...input.quotes.SPY, last: 96 }; input.quotes.QQQ = { ...input.quotes.QQQ, last: 96 }; // above the 90 average and 95 high, below VWAP 100 and the range low 99
  const s = breadthSnapshot(input);
  assert.deepEqual([s.regime.daily.read, s.regime.intraday.read], ['bullish', 'bearish']);
  assert.match(s.regime.note, /dip-buy day, not a chase day/);
});

test('stale numbers are flagged in market hours; old bars are never used as today\'s VWAP', () => {
  const now = OPEN + 60 * MIN, input = fullInput(now);
  input.quotes.QQQE = { ...input.quotes.QQQE, t: now - 5 * MIN };
  let s = breadthSnapshot(input);
  assert.deepEqual(s.anchors.rows.map(r => r.stale), [false, false, false, false, false, true, false]);
  s = breadthSnapshot({ ...input, quotesAt: now - 60e3 }); assert.equal(s.feedStale, true); assert.equal(s.anchors.rows.every(r => r.stale), true); // the reader stopped: everything is old
  s = breadthSnapshot({ ...input, error: 'Schwab is not connected' }); assert.equal(s.feedStale, true); assert.equal(s.error, 'Schwab is not connected');
  // The first seconds after the open: the minute bars held are still yesterday's, so there is no VWAP yet.
  const nextDay = fullInput(OPEN + DAY + 20e3); nextDay.samples = { vix: [], adN: [], adQ: [] };
  s = breadthSnapshot(nextDay);
  assert.equal(s.vwapFrom, null); assert.equal(s.anchors.rows[0].vwap, null); assert.equal(s.anchors.reads.es.colour, 'unknown'); assert.equal(s.regime.checks.fear, 'unknown');
  // After the close the last session's numbers stay, and nothing is called stale just for being after hours.
  const closed = fullInput(OPEN + 9 * 3600e3, 'closed'); closed.samples.vix = [{ t: OPEN + 370 * MIN, v: 17.9 }, { t: OPEN + 390 * MIN, v: 17.5 }];
  s = breadthSnapshot(closed);
  assert.equal(s.state, 'closed'); assert.equal(s.anchors.rows[0].stale, false); assert.equal(s.vwapFrom, OPEN); assert.equal(s.fear.vixAgo, 17.9);
});

test('outside regular hours the price is the session close, not an after-hours or premarket trade', () => {
  // After the close: quotes drift (105 after hours), the session closed at 100.5 against a VWAP of 100.
  const after = fullInput(OPEN + 8 * 3600e3, 'closed');
  for (const sym of ANCHORS) after.minute[sym] = [...flat(389, 100), bar(389, 100.5)];
  after.quotes.SPY = { ...after.quotes.SPY, last: 99 }; // an after-hours trade below VWAP changes nothing
  let s = breadthSnapshot(after);
  assert.equal(s.closedAsOf, OPEN + 390 * MIN, 'as of 3:00 PM CT');
  assert.deepEqual([s.anchors.rows[0].last, s.anchors.rows[0].above, s.anchors.rows[0].time, s.anchors.rows[0].stale], [100.5, true, OPEN + 390 * MIN, false]);
  assert.equal(s.anchors.reads.es.count, 7); assert.equal(s.regime.intraday.parts[0].last, 100.5); assert.equal(s.regime.daily.parts[0].last, 100.5);
  // Premarket the next morning: still yesterday's closing picture, and "yesterday" stays the day before that session.
  const pre = fullInput(OPEN + DAY - 3600e3, 'closed'); pre.minute = after.minute;
  pre.daily.SPY = [...pre.daily.SPY, { datetime: OPEN, open: 100, high: 500, low: 99, close: 100.5, volume: 1 }]; // the session's own daily bar is now complete
  s = breadthSnapshot(pre);
  assert.deepEqual([s.session, s.closedAsOf, s.anchors.rows[0].last], ['2026-11-11', OPEN + 390 * MIN, 100.5]);
  assert.equal(s.regime.daily.parts[0].prevHigh, 95, 'not the session\'s own high');
  // In market hours the live quote is used and there is no closed tag.
  s = breadthSnapshot(fullInput(OPEN + 60 * MIN)); assert.equal(s.closedAsOf, null); assert.equal(s.anchors.rows[0].last, 105);
});

test('outside regular hours Anchors and Regime show the official Schwab close, not the last minute before the bell', () => {
  const after = fullInput(OPEN + 8 * 3600e3, 'closed');
  for (const sym of ANCHORS) after.minute[sym] = [...flat(389, 100), bar(389, 100.5)];
  after.quotes.SPY = { ...after.quotes.SPY, last: 99, regularLast: 100.62 }; after.quotes.QQQ = { ...after.quotes.QQQ, regularLast: 99.97 }; after.quotes.IWM = { ...after.quotes.IWM, regularLast: 80 };
  let s = breadthSnapshot(after);
  assert.deepEqual([s.anchors.rows[0].last, s.anchors.rows[0].above, s.anchors.rows[0].time], [100.62, true, OPEN + 390 * MIN]);
  assert.deepEqual([s.regime.daily.parts[0].last, s.regime.intraday.parts[0].last], [100.62, 100.62]);
  assert.deepEqual([s.anchors.rows[1].last, s.anchors.rows[1].above], [99.97, false], 'the closing print decides above or below VWAP');
  assert.equal(s.anchors.rows[2].last, 100.5, 'a regular close more than 1% from the last minute is not trusted');
  assert.equal(s.anchors.rows[3].last, 100.5, 'no regular close from Schwab: the last minute');
  const live = fullInput(OPEN + 60 * MIN); live.quotes.SPY = { ...live.quotes.SPY, regularLast: 100.62 };
  assert.equal(breadthSnapshot(live).anchors.rows[0].last, 105, 'in regular hours: the live price');
});

test('reader: one quote request a tick for every symbol, history through the same api, a snapshot to each open panel', async () => {
  let now = OPEN + 60 * MIN; const calls = [];
  const quoteReply = Object.fromEntries(BREADTH_QUOTES.map(s => [s, { quote: { lastPrice: s === '$VIX' ? 17 : 105, openPrice: 18, closePrice: 104, tradeTime: now - 1000, quoteTime: now - 500 } }]));
  const api = {
    quotes: async symbols => { calls.push(['quotes', symbols.length]); return quoteReply; },
    history: async sym => { calls.push(['daily', sym]); return { candles: Array.from({ length: 25 }, (_, i) => ({ datetime: OPEN - (25 - i) * DAY, open: 90, high: 95, low: 85, close: 90, volume: 1 })) }; },
    priceHistory: async (sym, params) => { calls.push(['minute', sym, params.needExtendedHoursData]); return { candles: flat(60, sym === '$VIX' ? 17.5 : 100) }; },
  };
  let connected = true; const sent = [], client = { send: v => sent.push(v) };
  const reader = new BreadthReader({ api: () => api, connected: () => connected, settings: () => ({ lookbackMinutes: 15 }), now: () => now, pollMs: 1e9, window: () => [OPEN, OPEN + 390 * MIN], log: () => {} });
  assert.equal(readQuotes(quoteReply).$VIX.t, now - 500);
  reader.add(client);
  await new Promise(r => setTimeout(r, 30));
  // The 37 Sectors and Themes funds and the 7 mega-cap stocks ride in the same request; SMH is already an anchor.
  assert.deepEqual(calls[0], ['quotes', BREADTH_QUOTES.length + 43]);
  assert.deepEqual(calls.filter(c => c[0] === 'daily').map(c => c[1]), ['SPY', 'QQQ']);
  const minuteSyms = calls.filter(c => c[0] === 'minute' && !c[1].startsWith('/')); assert.equal(minuteSyms.every(c => c[2] === 'false'), true, 'regular hours only');
  assert.deepEqual(calls.filter(c => c[0] === 'minute' && c[1].startsWith('/')), [['minute', '/CL', 'true'], ['minute', '/ES', 'true'], ['minute', '/NQ', 'true'], ['minute', '/RTY', 'true'], ['minute', '/YM', 'true']], 'the four futures: every hour counts (/CL is the Macro panel\'s first paced request)');
  for (const sym of [...ANCHORS, '$TICK', '$VIX', '$ADVN', '$DECN', '$ADVQE', '$DECQE']) assert.ok(minuteSyms.some(c => c[1] === sym), sym);
  await reader.tick(); // the history has arrived: the next snapshot has it
  const s = sent.at(-1);
  assert.equal(s.t, 'breadth'); assert.equal(s.state, 'open'); assert.equal(s.vwapFrom, OPEN); assert.equal(s.anchors.reads.es.colour, 'green');
  assert.equal(s.fear.vixAgo, 17.5, 'the look-back is filled from history, with no 15-minute wait after a restart');
  assert.equal(s.fear.colour, 'green'); assert.equal(s.regime.daily.read, 'bullish');
  const before = calls.length; now += 1000; await reader.tick(); await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(calls.slice(before), [['quotes', BREADTH_QUOTES.length + 43]], 'a second later: the quote only, no history again');
  connected = false; await reader.tick(); assert.equal(sent.at(-1).error, 'Schwab is not connected'); assert.equal(sent.at(-1).feedStale, true);
  reader.remove(client); assert.equal(reader.timer, null, 'no panel open: the reader stops asking Schwab');
});

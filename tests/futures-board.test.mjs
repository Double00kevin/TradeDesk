// Futures watch panel: Kevin's rules (src/core/futures-board.mjs), the Schwab reader behind them (server/desk/breadth.mjs),
// the ratio at the close (server/desk/close-ratio.mjs) and the chart gamma levels' use of it (server/desk/gex.mjs).
// The prices are the real Schwab replies sampled through the running desk on 2026-11-11 at 5:11 PM CT.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FUTURES, FUTURE_QUOTES, coachingWords, contractOf, futuresBoard, futuresState, futuresTrading, settlementState } from '../src/core/futures-board.mjs';
import { installCalendar } from '../src/core/calendar.mjs';
import { setSessionCalendar } from '../src/core/session.mjs';
import { BREADTH_QUOTES, BreadthReader, readQuotes } from '../server/desk/breadth.mjs';
import { closeRatio } from '../server/desk/close-ratio.mjs';
import { GexService } from '../server/desk/gex.mjs';

const MIN = 60e3, ct = (day, h, m = 0) => Date.UTC(2026, 10, day, h + 6, m); // November 2026 is CST: CT = UTC − 6
const NOW = ct(11, 17, 11); // Wednesday 5:11 PM CT
const REAL = { // last, prior settlement (Schwab's closePrice), Schwab's key
  ES: [7608.75, 7544.25, '/ESZ26'], NQ: [28196.5, 27835.25, '/NQZ26'], RTY: [2847.7, 2828.9, '/RTYZ26'], YM: [52620, 52315, '/YMZ26'],
};
const reply = (now = NOW) => ({
  ...Object.fromEntries(Object.values(REAL).map(([last, close, key]) => [key, { assetMainType: 'FUTURE', quote: { lastPrice: last, closePrice: close, openPrice: last, tradeTime: now - 1000, quoteTime: now - 500 }, reference: { futureExpirationDate: 1797570000000 } }])),
  QQQ: { quote: { lastPrice: 683.44, closePrice: 674.76, tradeTime: now - 1000, quoteTime: now - 500 } }, SPY: { quote: { lastPrice: 756.0801, closePrice: 749.92, tradeTime: now - 1000, quoteTime: now - 500 } },
});
const FROZEN = { NQ: { ratio: 28459 / 690.38, future: 28459, etf: 690.38, at: ct(11, 15), session: '2026-11-11' }, ES: { ratio: 7639 / 759.81, future: 7639, etf: 759.81, at: ct(11, 15), session: '2026-11-11' } };

test('Schwab keys a future by its front contract: filed under the name asked, with the desk\'s contract name', () => {
  assert.deepEqual(contractOf('/ESZ26'), { root: 'ES', contract: 'ESZ6' }); assert.deepEqual(contractOf('/RTYH27'), { root: 'RTY', contract: 'RTYH7' });
  assert.deepEqual(contractOf('/YM'), { root: 'YM', contract: null }); assert.equal(contractOf('/CLZ26'), null); assert.equal(contractOf('SPY'), null);
  const q = readQuotes(reply());
  assert.deepEqual(q['/ES'], { last: 7608.75, open: 7608.75, prevClose: 7544.25, t: NOW - 500, tradeT: NOW - 1000, regularLast: null, contract: 'ESZ6', expiry: 1797570000000 });
  assert.equal(q.QQQ.last, 683.44); assert.equal('/ESZ26' in q, false);
  assert.deepEqual(FUTURE_QUOTES, ['/ES', '/NQ', '/RTY', '/YM']); for (const s of FUTURE_QUOTES) assert.ok(BREADTH_QUOTES.includes(s), s + ' rides in the one quote request');
});

test('futures hours and the evening settlement window, in CT', () => {
  assert.equal(futuresTrading(ct(11, 15, 30)), true); assert.equal(futuresTrading(ct(11, 16, 30)), false, 'the daily 4:00–5:00 PM break'); assert.equal(futuresTrading(ct(11, 17)), true);
  assert.equal(futuresTrading(ct(13, 15, 59)), true); assert.equal(futuresTrading(ct(13, 16)), false, 'Friday 4:00 PM'); assert.equal(futuresTrading(ct(14, 12)), false, 'Saturday');
  assert.equal(futuresTrading(ct(15, 16, 59)), false); assert.equal(futuresTrading(ct(15, 17)), true, 'Sunday 5:00 PM');
  assert.equal(settlementState(NOW, null), 'pending', 'after the reopen, no change seen');
  assert.equal(settlementState(NOW, ct(10, 18, 20)), 'pending', 'the change seen was last night\'s');
  assert.equal(settlementState(ct(11, 18, 30), ct(11, 18, 20)), 'in', 'seen changing this evening');
  assert.equal(settlementState(ct(11, 19, 30), null), 'in', 'after 7:30 PM CT');
  assert.equal(settlementState(ct(11, 16, 30), null), 'in', 'before the reopen it is still the right settlement');
  assert.equal(settlementState(ct(13, 17, 30), null), 'in', 'Friday evening: closed');
});

test('change from the prior settlement, the day rank, and the frozen ratios outside stock hours (real sample)', () => {
  const b = futuresBoard({ now: NOW, rth: false, quotes: readQuotes(reply()), frozen: FROZEN, minutes: 15, staleSeconds: 20 });
  assert.deepEqual(b.rows.map(r => r.contract), ['ESZ6', 'NQZ6', 'RTYZ6', 'YMZ6']);
  assert.deepEqual(b.rows.map(r => r.change), [64.5, 361.25, 2847.7 - 2828.9, 305]); // Schwab's own netChange for the four: 64.5, 361.25, 18.8, 305
  assert.deepEqual(b.rows.map(r => Number(r.pct.toFixed(3))), [0.855, 1.298, 0.665, 0.583]); // Schwab's futurePercentChange: 0.855, 1.298, 0.665, 0.583
  assert.deepEqual(b.rows.map(r => r.rank), [2, 1, 3, 4]); assert.deepEqual([b.strongest, b.weakest], ['NQ', 'YM']);
  assert.deepEqual([b.leading, b.lagging], [null, null], 'no look-back prices yet');
  assert.equal(b.rows.every(r => !r.stale), true); assert.equal(b.trading, true);
  assert.equal(b.settlement, 'pending'); assert.match(b.notes[0], /day-before's settlement/);
  assert.deepEqual(b.ratios.map(r => [r.future, r.etf, r.mode, r.at, r.session, r.stale]), [['NQ', 'QQQ', 'close', ct(11, 15), '2026-11-11', false], ['ES', 'SPY', 'close', ct(11, 15), '2026-11-11', false]]);
  assert.equal(b.ratios[0].ratio, 28459 / 690.38, 'the close ratio, not the after-hours 28196.5 ÷ 683.44');
  assert.deepEqual(b.words.slice(0, 2), ['All four are up on the day: a broad move.', 'NQ is strongest and YM is weakest, 0.71 percentage points apart.']);
  // After a desk restart the reader has not seen the settlement change. A settlement next to the future's price at the close
  // is the new one all the same (the real numbers from 6:39 PM CT that evening).
  const settled = readQuotes(reply()); settled['/ES'].prevClose = 7640.5; settled['/NQ'].prevClose = 28473.25; settled['/RTY'].prevClose = 2853.7; settled['/YM'].prevClose = 52578;
  const atClose = { NQ: { ...FROZEN.NQ, future: 28484 }, ES: { ...FROZEN.ES, future: 7642.5 } };
  const restarted = futuresBoard({ now: NOW, rth: false, quotes: settled, frozen: atClose });
  assert.equal(restarted.settlement, 'in'); assert.equal(restarted.notes.length, 0); assert.equal(restarted.rows[0].change, 7608.75 - 7640.5);
  assert.equal(futuresBoard({ now: NOW, rth: false, quotes: settled, frozen: { NQ: atClose.NQ } }).settlement, 'pending', 'without both close prices it stays cautious');
  const waiting = futuresBoard({ now: NOW, rth: false, quotes: readQuotes(reply()), frozen: {} });
  assert.deepEqual(waiting.ratios.map(r => [r.mode, r.ratio]), [['none', null], ['none', null]], 'no close prices yet: nothing is made up');
});

test('in stock hours the ratios are live, from prices of the same request', () => {
  const now = ct(11, 10), b = futuresBoard({ now, rth: true, quotes: readQuotes(reply(now)), frozen: FROZEN });
  assert.deepEqual(b.ratios.map(r => [r.mode, r.ratio, r.stale]), [['live', 28196.5 / 683.44, false], ['live', 7608.75 / 756.0801, false]]);
  assert.equal(b.settlement, 'in'); assert.equal(b.notes.length, 0);
  const q = readQuotes(reply(now)); q.QQQ.t = now - 5 * MIN;
  assert.equal(futuresBoard({ now, rth: true, quotes: q }).ratios[0].stale, true, 'an old QQQ price makes the ratio stale');
});

test('who is leading over the last minutes, and the coaching words', () => {
  const now = ct(11, 10), ago = now - 16 * MIN, samples = { ES: [{ t: ago, v: 7600 }], NQ: [{ t: ago, v: 28250 }], RTY: [{ t: ago, v: 2840 }], YM: [{ t: ago, v: 52600 }] };
  const b = futuresBoard({ now, rth: true, quotes: readQuotes(reply(now)), samples, minutes: 15 });
  assert.deepEqual(b.rows.map(r => r.ago), [7600, 28250, 2840, 52600]);
  assert.deepEqual([b.leading, b.lagging], ['RTY', 'NQ']); // RTY +0.27 %, ES +0.12 %, YM +0.04 %, NQ −0.19 %
  assert.equal(b.words.at(-1), 'Over the last 15 minutes RTY is leading, not NQ: the day\'s leader is not leading right now.');
  const row = (root, pct, pctRecent = null) => ({ root, pct, pctRecent });
  assert.deepEqual(coachingWords([row('ES', -0.2), row('NQ', -0.9), row('RTY', -0.1), row('YM', -0.3)], 15), ['All four are down on the day: broad weakness.', 'RTY is strongest and NQ is weakest, 0.80 percentage points apart.', 'RTY leads: small caps are taking part.']);
  assert.deepEqual(coachingWords([row('ES', 0.2, 0.1), row('NQ', 0.9, 0.3), row('RTY', -0.4, 0), row('YM', 0.1, 0.1)], 5), ['Mixed day: 3 up, 1 down.', 'NQ is strongest and RTY is weakest, 1.30 percentage points apart.', 'NQ leads and RTY lags: a narrow, tech-led move.', 'NQ also leads over the last 5 minutes.']);
  assert.deepEqual(coachingWords([row('ES', 0.2), row('NQ', null), row('RTY', 0.1), row('YM', 0.1)], 15), ['Waiting for all four futures.']);
  for (const line of [...b.words, ...coachingWords([row('ES', -0.2), row('NQ', -0.9), row('RTY', -0.1), row('YM', -0.3)], 15)]) assert.doesNotMatch(line, /\b(buy|sell|long|short|enter|exit)\b/i, 'coaching words only');
});

test('stale prices are flagged while futures trade, not in the daily break; a contract change and a near expiry are noted', () => {
  const q = readQuotes(reply()); q['/RTY'].t = NOW - 2 * MIN;
  let b = futuresBoard({ now: NOW, rth: false, quotes: q, staleSeconds: 20 });
  assert.deepEqual(b.rows.map(r => r.stale), [false, false, true, false]);
  assert.equal(futuresBoard({ now: NOW, rth: false, quotes: q, feedStale: true }).rows.every(r => r.stale), true, 'the reader stopped: everything is old');
  const pause = ct(11, 16, 30), paused = readQuotes(reply(pause - 20 * MIN));
  b = futuresBoard({ now: pause, rth: false, quotes: paused });
  assert.equal(b.rows.some(r => r.stale), false); assert.equal(b.trading, false); assert.match(b.notes.at(-1), /not trading now/);
  const missing = readQuotes(reply()); delete missing['/YM'];
  b = futuresBoard({ now: NOW, rth: false, quotes: missing });
  assert.deepEqual([b.rows[3].last, b.rows[3].stale, b.strongest, b.rows[0].rank], [null, true, null, null], 'no rank until all four are known');
  b = futuresBoard({ now: NOW, rth: false, quotes: readQuotes(reply()), rolled: { ES: { from: 'ESZ6', to: 'ESH7', at: NOW } } });
  assert.ok(b.notes.some(n => /ES changed contract \(ESZ6 → ESH7\)/.test(n)));
  const near = 1797570000000 - 3 * 86400e3; // three days before the December 18 expiry
  assert.ok(futuresBoard({ now: near, rth: false, quotes: readQuotes(reply(near)) }).notes.some(n => /ESZ6 expires in 3 days/.test(n)));
});

test('holidays, holiday halts and early closes come from the desk\u2019s exchange calendar, not the weekly rule', () => {
  assert.deepEqual(futuresState(ct(26, 12, 30)), { trading: true, reason: null, source: 'weekly hours', calendarEnds: null }, 'no calendar installed: the weekly rule calls Thanksgiving afternoon open');
  installCalendar(JSON.parse(readFileSync(new URL('../data/calendar/exchange-calendar.v1.json', import.meta.url), 'utf8')));
  try {
    const dec = (day, h, m = 0) => Date.UTC(2026, 11, day, h + 6, m), state = ms => { const s = futuresState(ms); return [s.trading, s.source]; };
    // Ordinary days agree with the weekly rule.
    for (const ms of [ct(11, 10), ct(11, 16, 30), ct(11, 17, 5), ct(13, 16, 30), ct(14, 12), ct(15, 16, 30), ct(15, 17, 5)]) assert.deepEqual(state(ms), [futuresTrading(ms), 'calendar']);
    // Thanksgiving (Thursday November 26): trading halts at 12:00 CT and reopens at 5:00 PM.
    assert.deepEqual(state(ct(26, 10)), [true, 'calendar']); assert.deepEqual(state(ct(26, 12, 30)), [false, 'calendar']); assert.deepEqual(state(ct(26, 17, 5)), [true, 'calendar']);
    assert.match(futuresState(ct(26, 12, 30)).reason, /Thanksgiving Day holiday halt/);
    // The day after: an early close at 12:15 CT.
    assert.deepEqual(state(ct(27, 10)), [true, 'calendar']); assert.deepEqual(state(ct(27, 12, 30)), [false, 'calendar']); assert.match(futuresState(ct(27, 12, 30)).reason, /early close 12:15/);
    // Christmas Eve closes early; Christmas Day and New Year's Day are shut (the weekly rule would call both open).
    assert.deepEqual(state(dec(24, 11)), [true, 'calendar']); assert.deepEqual(state(dec(24, 12, 30)), [false, 'calendar']);
    assert.deepEqual(state(dec(25, 10)), [false, 'calendar']); assert.equal(futuresTrading(dec(25, 10)), true);
    assert.deepEqual(state(Date.UTC(2027, 0, 1, 16)), [false, 'calendar']);
    // The panel on Thanksgiving afternoon: not trading, old prices are not called stale, and the reason is given.
    const halt = ct(26, 12, 30), b = futuresBoard({ now: halt, rth: false, quotes: readQuotes(reply(halt - 20 * MIN)) });
    assert.equal(b.trading, false); assert.equal(b.hours, 'calendar'); assert.equal(b.rows.some(r => r.stale), false);
    assert.match(b.notes.at(-1), /Futures are not trading now \(Thanksgiving Day holiday halt, reopens 2026-11-26 17:00 for trade date 2026-11-27, CT\)/);
    // 2027 (calendar v4, CME's own 2027 table): Martin Luther King Jr. Day halts at 12:00 CT and reopens at 5:00 PM; Good Friday
    // and Friday December 24 are shut; Thursday December 23 is a normal day.
    const jan = (day, h, m = 0) => Date.UTC(2027, 0, day, h + 6, m);
    assert.deepEqual(state(jan(18, 10)), [true, 'calendar']); assert.deepEqual(state(jan(18, 12, 30)), [false, 'calendar']); assert.deepEqual(state(jan(18, 17, 5)), [true, 'calendar']);
    assert.match(futuresState(jan(18, 12, 30)).reason, /Martin Luther King Jr\. Day holiday halt/);
    assert.deepEqual(state(Date.UTC(2027, 2, 26, 15)), [false, 'calendar']);
    assert.deepEqual(state(Date.UTC(2027, 11, 23, 16)), [true, 'calendar']); assert.deepEqual(state(Date.UTC(2027, 11, 24, 16)), [false, 'calendar']);
    // Past the calendar's end (2028-01-02) holidays are not known: the weekly hours, and the panel says so.
    const mlk = Date.UTC(2028, 0, 17, 16), after = futuresState(mlk);
    assert.deepEqual([after.trading, after.source, after.calendarEnds], [true, 'not covered', '2028-01-02']);
    assert.match(futuresBoard({ now: mlk, rth: true, quotes: readQuotes(reply(mlk)) }).notes.at(-1), /Holidays are not known for this date: the desk calendar ends 2028-01-02/);
  } finally { setSessionCalendar(null); }
});

const candle = (datetime, close) => ({ datetime, open: close, high: close, low: close, close, volume: 10 });
test('the ratio at the close: the future\'s price in the minute of the ETF\'s last regular-hours bar', async () => {
  const last = ct(11, 14, 59), asked = [];
  const api = { priceHistory: async (sym, p) => { asked.push([sym, p.needExtendedHoursData, Number(p.startDate)]); return sym === 'QQQ' ? { candles: [candle(ct(10, 14, 59), 674.76), candle(ct(11, 14, 58), 690), candle(last, 690.38)] } : { candles: [candle(last - MIN, 28450), candle(last, 28459), candle(last + MIN, 28300), candle(NOW, 28196.5)] }; } };
  const r = await closeRatio(api, '/NQ', 'QQQ', NOW);
  assert.deepEqual(r, { ratio: 28459 / 690.38, future: 28459, etf: 690.38, at: ct(11, 15), session: '2026-11-11' });
  assert.deepEqual(asked.map(a => a.slice(0, 2)), [['QQQ', 'false'], ['/NQ', 'true']]); assert.equal(asked[1][2], last - 5 * MIN);
  const held = await closeRatio(api, '/NQ', 'QQQ', NOW, candle(last, 690.38)); assert.equal(held.ratio, r.ratio); assert.equal(asked.length, 3, 'the ETF bar the caller holds is not asked again');
  assert.equal(await closeRatio({ priceHistory: async sym => sym === 'QQQ' ? { candles: [candle(last, 690.38)] } : { candles: [candle(last - 30 * MIN, 28000)] } }, '/NQ', 'QQQ', NOW), null, 'no future price near the close: no ratio');
  assert.equal(await closeRatio({ priceHistory: async () => ({ candles: [] }) }, '/NQ', 'QQQ', NOW), null);
  assert.equal(await closeRatio(api, '/NQ', 'QQQ', NOW + 6 * 86400e3), null, 'a close from six days ago is not the last session');
});

test('reader: the futures ride in the one quote request; outside stock hours the close ratios are read once', async () => {
  let now = NOW; const calls = [], open = ct(11, 8, 30), lastBar = ct(11, 14, 59);
  const session = close => Array.from({ length: 390 }, (_, i) => candle(open + i * MIN, close));
  const api = {
    quotes: async symbols => { calls.push(['quotes', symbols.length]); return { ...reply(now), $VIX: { quote: { lastPrice: 17, openPrice: 18, closePrice: 17.5, tradeTime: now - 1000 } } }; },
    history: async () => ({ candles: [] }),
    priceHistory: async (sym, p) => {
      calls.push(['minute', sym, p.needExtendedHoursData, Number(p.startDate)]);
      if (sym === '/NQ' || sym === '/ES') return { candles: Number(p.startDate) === lastBar - 5 * MIN ? [candle(lastBar, sym === '/NQ' ? 28459 : 7639)] : [candle(now - 20 * MIN, sym === '/NQ' ? 28250 : 7600), candle(now - 2 * MIN, 1)] };
      if (sym.startsWith('/')) return { candles: [candle(now - 20 * MIN, sym === '/RTY' ? 2840 : 52600)] };
      return { candles: session(sym === 'QQQ' ? 690.38 : sym === 'SPY' ? 759.81 : 100) };
    },
  };
  const sent = [], client = { send: v => sent.push(v) };
  const reader = new BreadthReader({ api: () => api, connected: () => true, settings: () => ({}), now: () => now, pollMs: 1e9, window: () => [open, ct(11, 15)], log: () => {} });
  reader.add(client); await new Promise(r => setTimeout(r, 40)); await reader.tick();
  const f = sent.at(-1).futures;
  assert.deepEqual(f.rows.map(r => [r.contract, r.rank]), [['ESZ6', 2], ['NQZ6', 1], ['RTYZ6', 3], ['YMZ6', 4]]);
  assert.deepEqual(f.rows.map(r => r.ago), [7600, 28250, 2840, 52600], 'the look-back is filled from history, with no 15-minute wait after a restart');
  assert.deepEqual(f.ratios.map(r => [r.mode, r.ratio, r.at]), [['close', 28459 / 690.38, ct(11, 15)], ['close', 7639 / 759.81, ct(11, 15)]]);
  assert.equal(f.settlement, 'pending'); assert.equal(sent.at(-1).state, 'closed'); assert.equal(sent.at(-1).settings.futuresMinutes, 15);
  assert.equal(calls.filter(c => c[0] === 'minute' && c[3] === lastBar - 5 * MIN).length, 2, 'NQ and ES at the close, once');
  const before = calls.length; now += 1000; await reader.tick(); await new Promise(r => setTimeout(r, 10));
  assert.deepEqual(calls.slice(before), [['quotes', BREADTH_QUOTES.length + 43]], 'a second later: the quote only (the 36 Sectors and Themes funds that are not anchors and the 7 mega-cap stocks ride in it)');
  // Schwab brings the new settlement in: the reader saw it change, so the change is measured from the right one.
  const fresh = reply(now + 1000); fresh['/ESZ26'].quote.closePrice = 7640; fresh['/NQZ26'].quote.closePrice = 28460; fresh['/RTYZ26'].quote.closePrice = 2850; fresh['/YMZ26'].quote.closePrice = 52600;
  api.quotes = async () => fresh; now += 1000; await reader.tick();
  assert.equal(sent.at(-1).futures.settlement, 'in'); assert.equal(sent.at(-1).futures.rows[0].change, 7608.75 - 7640);
  // The front contract changes: noted.
  const rolledReply = { ...fresh, '/ESH27': fresh['/ESZ26'] }; delete rolledReply['/ESZ26'];
  api.quotes = async () => rolledReply; now += 1000; await reader.tick();
  assert.ok(sent.at(-1).futures.notes.some(n => /ES changed contract \(ESZ6 → ESH7\)/.test(n)));
  reader.remove(client);
});

test('chart gamma levels: outside stock hours the ratio is the one at the close; in stock hours it is live; never for a replay', async () => {
  const lastBar = ct(11, 14, 59), asked = [];
  const schwab = { futureName: (ex, sym) => ex === 'CME' && sym === 'NQZ6' ? '/NQZ26' : null,
    api: { priceHistory: async (sym, p) => { asked.push(sym); return sym === 'QQQ' ? { candles: [candle(lastBar, 690.38)] } : { candles: [candle(lastBar, 28459)] }; } } };
  const service = { settings: {}, sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, markets: new Map() };
  const gex = new GexService(service), id = 'rithmic|CME:NQZ6';
  assert.equal(gex.frozenRatio(id, 'QQQ', NOW), null, 'asked; the live ratio stands in until Schwab answers');
  assert.equal(gex.frozenRatio(id, 'QQQ', NOW), null); await new Promise(r => setTimeout(r, 20));
  assert.deepEqual(asked, ['QQQ', '/NQZ26'], 'one request each, for the charted contract');
  const held = gex.closeRatios.get(id + '|QQQ'); held.at = NOW; // the answer's time, on the test's clock
  assert.deepEqual(gex.frozenRatio(id, 'QQQ', NOW + 1000), { ratio: 28459 / 690.38, future: 28459, etf: 690.38, at: ct(11, 15), session: '2026-11-11' });
  assert.equal(asked.length, 2);
  assert.equal(gex.frozenRatio('replay-1|CME:NQZ6', 'QQQ', NOW), null); assert.equal(gex.frozenRatio('sim|CME:NQZ6', 'QQQ', NOW), null);
  assert.deepEqual([...gex.closeRatios.keys()], [id + '|QQQ'], 'nothing was asked for the replay or the simulator');
  assert.equal(gex.frozenRatio(id, 'QQQ', ct(12, 10)), null, 'regular hours: live'); assert.equal(gex.closeRatios.size, 0, 'and yesterday\'s close is dropped');
  assert.deepEqual(FUTURES, ['ES', 'NQ', 'RTY', 'YM']);
});

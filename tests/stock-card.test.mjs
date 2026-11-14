// Stock card: the rules (src/core/stock-card.mjs) and the Schwab reader behind them (server/desk/stock-card.mjs).
// The NMAX numbers are Schwab's own replies of Friday 2026-11-13, read on Saturday the 14th.
import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY_END, MOMO_RULES, cardSymbol, catalystLines, ctMinuteText, dollarsText, normalBy, nyClock, nyMoment, paceProfile, pctText, phaseAt, phaseText, priceText, sessionDayFor, sessionStats, sharesText, stockCard, timesText } from '../src/core/stock-card.mjs';
import { MAX_SYMBOLS, StockCardReader } from '../server/desk/stock-card.mjs';
import { normaliseDetails } from '../server/desk/schwab.mjs';

const MIN = 60e3, et = (day, h, m = 0, s = 0) => Date.UTC(2026, 10, day, h + 5, m, s); // November 2026 is EST: New York = UTC − 5
const near = (a, b, eps = 1e-6) => assert.ok(a != null && Math.abs(a - b) < eps, a + ' is not ' + b);
const bar = (t, volume, price = 10, high = price, low = price) => ({ datetime: t, open: price, high, low, close: price, volume });
/** A day of 5-minute bars, 4:00 to 20:00 New York, the same volume in each. */
const flatDay = (day, volume) => Array.from({ length: 192 }, (_, i) => bar(et(day, 4) + i * 5 * MIN, volume));

const NMAX = {
  quotes: { NMAX: { assetMainType: 'EQUITY', assetSubType: 'COE', realtime: true,
    reference: { description: 'NEWSMAX INC B', exchangeName: 'NYSE', isHardToBorrow: true, isShortable: true, htbRate: 0 },
    quote: { '52WeekHigh': 12.11, '52WeekLow': 5.11, closePrice: 9.58, highPrice: 9.99, lowPrice: 8.45, lastPrice: 9.45, netChange: -0.13, netPercentChange: -1.35699374, openPrice: 9.25, totalVolume: 5080084, tradeTime: 1794617945726, quoteTime: 1794618000197 },
    regular: { regularMarketLastPrice: 9.58, regularMarketNetChange: 2.29, regularMarketPercentChange: 31.41289438, regularMarketTradeTime: 1794614400002 },
    fundamental: { avg10DaysVolume: 717006, avg1YearVolume: 1134218, lastEarningsDate: '2026-08-13T00:00:00Z', sharesOutstanding: 89921348 } } },
  instruments: { instruments: [{ symbol: 'NMAX', fundamental: { symbol: 'NMAX', high52: 12.11, sharesOutstanding: 89921348, marketCapFloat: 21541998.74149, shortIntToFloat: 0, avg10DaysVolume: 770017, avg1DayVolume: 1132628, avg3MonthVolume: 949670 } }] },
};
const details = () => normaliseDetails('NMAX', NMAX.quotes, NMAX.instruments);
const ruleOf = (card, id) => card.rules.find(r => r.id === id);

test('New York\'s clock, winter and summer, and the parts of the stock day', () => {
  assert.deepEqual(nyClock(et(13, 9, 30)), { day: '2026-11-13', minute: 570, weekday: 'Fri' });
  assert.deepEqual(nyClock(Date.UTC(2026, 6, 15, 13, 30)), { day: '2026-07-15', minute: 570, weekday: 'Wed' }); // daylight time: UTC − 4
  assert.equal(nyMoment('2026-11-13', 240), et(13, 4)); assert.equal(nyMoment('2026-07-15', 570), Date.UTC(2026, 6, 15, 13, 30));
  const phase = t => phaseAt(t).phase;
  assert.equal(phase(et(13, 3, 59)), 'closed'); assert.equal(phase(et(13, 4)), 'premarket'); assert.equal(phase(et(13, 9, 29)), 'premarket');
  assert.equal(phase(et(13, 9, 30)), 'regular'); assert.equal(phase(et(13, 15, 59)), 'regular'); assert.equal(phase(et(13, 16)), 'after');
  assert.equal(phase(et(13, 19, 59)), 'after'); assert.equal(phase(et(13, 20)), 'closed'); assert.equal(phase(et(14, 11)), 'closed', 'Saturday');
});

test('the day the card shows: today from 4:00 New York on a weekday, otherwise the last day with bars', () => {
  assert.equal(sessionDayFor(et(13, 5), '2026-11-12'), '2026-11-13'); assert.equal(sessionDayFor(et(13, 21), '2026-11-12'), '2026-11-13', 'the evening still shows today');
  assert.equal(sessionDayFor(et(13, 3), '2026-11-12'), '2026-11-12', 'before the premarket: yesterday');
  assert.equal(sessionDayFor(et(14, 11), '2026-11-13'), '2026-11-13', 'Saturday: Friday'); assert.equal(sessionDayFor(et(16, 2), '2026-11-13'), '2026-11-13', 'Monday 2:00: Friday');
  assert.equal(sessionDayFor(et(14, 11), null), null);
});

test('the normal volume by a time of day: the average of the last sessions, a part-finished step in proportion', () => {
  const bars = [...flatDay(10, 100), ...flatDay(11, 200), ...flatDay(12, 300), ...flatDay(13, 9999), bar(et(14, 10), 5000) /* a Saturday bar is ignored */];
  const p = paceProfile(bars, { before: '2026-11-13' });
  assert.equal(p.sessions, 3); assert.deepEqual(p.days, ['2026-11-10', '2026-11-11', '2026-11-12']);
  near(p.cum[0], 200); near(p.cum.at(-1), 200 * 192);
  near(normalBy(p, 240), 0); near(normalBy(p, 245), 200); near(normalBy(p, 252.5), 500); near(normalBy(p, DAY_END), 38400); near(normalBy(p, 2000), 38400); near(normalBy(p, 0), 0);
  assert.equal(paceProfile(bars, { before: '2026-11-13', sessions: 2 }).cum[0], 250, 'the last two sessions only');
  // A day with no premarket trades still counts: it pulls the premarket average down.
  const thin = paceProfile([...flatDay(11, 100), bar(et(12, 9, 30), 100)], { before: '2026-11-13' });
  assert.equal(thin.sessions, 2); near(normalBy(thin, 300), 600); near(normalBy(thin, 575), (67 * 100 + 100) / 2);
  assert.equal(paceProfile([], { before: '2026-11-13' }).sessions, 0); assert.equal(normalBy(paceProfile([]), 600), null); assert.equal(normalBy(null, 600), null);
});

test('one day from its minute bars: volume, dollars, and the highs of each part of the day', () => {
  const s = sessionStats([bar(et(13, 3, 59), 100, 50), bar(et(13, 8), 1000, 9, 9.8, 8.9), bar(et(13, 9, 30), 2000, 9.5, 9.99, 9.4), bar(et(13, 15, 59), 500, 9.58, 9.6, 9.5), bar(et(13, 16, 5), 300, 9.45, 9.5, 9.4), bar(et(12, 10), 7777, 20)], '2026-11-13');
  assert.equal(s.volume, 3800); assert.equal(s.bars, 4); assert.equal(s.lastBarAt, et(13, 16, 5));
  assert.deepEqual(s.pre, { high: 9.8, low: 8.9, volume: 1000 }); assert.deepEqual(s.reg, { high: 9.99, low: 9.4, volume: 2500 }); assert.deepEqual(s.post, { high: 9.5, low: 9.4, volume: 300 });
  near(s.dollars, 1000 * (9.8 + 8.9 + 9) / 3 + 2000 * (9.99 + 9.4 + 9.5) / 3 + 500 * (9.6 + 9.5 + 9.58) / 3 + 300 * (9.5 + 9.4 + 9.45) / 3);
  assert.deepEqual(sessionStats([], '2026-11-13').reg, { high: null, low: null, volume: 0 });
});

test('NMAX on Saturday: Friday\'s numbers, the day\'s change apart from the after-hours move', () => {
  const now = et(14, 11), history = [...flatDay(9, 2500), ...flatDay(10, 2500), ...flatDay(11, 2500), ...flatDay(12, 2500)]; // a normal full day: 480,000
  const friday = [bar(et(13, 8), 100000, 8.9, 9.1, 8.8), bar(et(13, 10), 4000000, 9.3, 9.99, 8.45), bar(et(13, 15, 59), 900000, 9.58, 9.6, 9.5), bar(et(13, 18), 80000, 9.45, 9.5, 9.44)];
  const c = stockCard({ now, symbol: 'NMAX', details: details(), profile: paceProfile(history, { before: '2026-11-13' }), bars: friday, barsAt: now, sessionDay: '2026-11-13' });
  assert.equal(c.kind, 'stock'); assert.equal(c.phase, 'closed'); assert.equal(c.sessionDay, '2026-11-13'); assert.equal(c.today, '2026-11-14'); assert.equal(phaseText(c), 'CLOSED · Friday\'s numbers');
  assert.equal(c.name, 'NEWSMAX INC B'); assert.equal(c.exchange, 'NYSE'); assert.equal(c.hardToBorrow, true); assert.equal(c.lastEarnings, '2026-08-13');
  assert.equal(c.price.value, 9.58); near(c.change.pct, 31.41289438); near(c.ext.pct, (9.45 / 9.58 - 1) * 100); assert.equal(c.ext.last, 9.45);
  near(c.float.shares, 21541998.74149); assert.equal(c.float.outstanding, 89921348);
  assert.equal(c.volume.total, 5080084); assert.equal(c.volume.avg, 949670, 'the 3-month average, not either 10-day figure'); near(c.volume.simple, 5080084 / 949670);
  assert.equal(c.volume.pace.today, 5080000); near(c.volume.pace.normal, 480000); near(c.volume.pace.ratio, 5080000 / 480000); assert.equal(c.volume.pace.asOf, DAY_END, 'a finished day is measured against a full day');
  assert.deepEqual([c.high.basis, c.high.value, c.high.pre, c.high.week52], ['day high', 9.99, 9.1, 12.11]); near(c.volume.dollars, (100000 * 26.8 / 3 + 4000000 * 27.74 / 3 + 900000 * 28.68 / 3 + 80000 * 28.39 / 3) / 5080000 * 5080084, 1e-3); near(c.high.from, (9.58 / 9.99 - 1) * 100); near(c.high.from52, (9.58 / 12.11 - 1) * 100);
  assert.deepEqual(c.rules.map(r => [r.id, r.pass]), [['price', true], ['change', true], ['pace', true], ['dollars', true], ['float', true]]); assert.equal(c.passed, 5); assert.equal(c.known, 5);
  // No bars read yet: Schwab's own high stands in, and the pace and dollar volume are unknown, not failed.
  const bare = stockCard({ now, symbol: 'NMAX', details: details(), sessionDay: '2026-11-13' });
  assert.equal(bare.high.value, 9.99); assert.equal(bare.volume.pace.ratio, null); assert.equal(bare.volume.dollars, null); assert.equal(ruleOf(bare, 'pace').pass, null); assert.equal(ruleOf(bare, 'dollars').pass, null); assert.equal(bare.passed, 3); assert.equal(bare.known, 3);
});

test('regular hours and premarket: the pace is like for like, and the premarket high is not the day high', () => {
  const history = [...flatDay(9, 1000), ...flatDay(10, 1000), ...flatDay(11, 1000), ...flatDay(12, 1000)], profile = paceProfile(history, { before: '2026-11-13' });
  const live = normaliseDetails('NMAX', { NMAX: { ...NMAX.quotes.NMAX, quote: { ...NMAX.quotes.NMAX.quote, closePrice: 7.29, lastPrice: 9.3, highPrice: 9.8, totalVolume: 2100000, netPercentChange: 27.57 }, regular: { regularMarketLastPrice: 9.3, regularMarketPercentChange: 27.57 } } }, NMAX.instruments);
  const today = [bar(et(13, 8), 60000, 9, 9.8, 8.9), ...Array.from({ length: 90 }, (_, i) => bar(et(13, 9, 30) + i * MIN, 1666, 9.2, 9.4, 9.1))];
  const now = et(13, 11, 0, 30), c = stockCard({ now, symbol: 'NMAX', details: live, profile, bars: today, barsAt: et(13, 11), sessionDay: '2026-11-13' });
  assert.equal(c.phase, 'regular'); assert.equal(phaseText(c), 'REGULAR HOURS'); assert.equal(c.ext, null); near(c.change.pct, (9.3 / 7.29 - 1) * 100); assert.equal(c.change.word, 'today');
  assert.equal(c.volume.pace.asOf, 660, 'measured when the bars were read'); near(c.volume.pace.normal, 84 * 1000); near(c.volume.pace.ratio, (60000 + 90 * 1666) / 84000);
  assert.deepEqual([c.high.basis, c.high.value, c.high.pre], ['day high', 9.4, 9.8]); near(c.high.from, (9.3 / 9.4 - 1) * 100);
  const barsDollars = 60000 * (9.8 + 8.9 + 9) / 3 + 90 * 1666 * (9.4 + 9.1 + 9.2) / 3, barsVolume = 60000 + 90 * 1666;
  near(c.volume.dollars, barsDollars / barsVolume * 2100000, 1e-3); assert.equal(ruleOf(c, 'dollars').pass, true, 'Schwab\'s larger total at the bars\' average price: about $19M'); assert.equal(ruleOf(c, 'pace').pass, true); assert.equal(c.passed, 5);
  // A new high inside the minute still forming shows through the live last price.
  const spike = stockCard({ now, symbol: 'NMAX', details: { ...live, quote: { ...live.quote, lastPrice: 9.6 } }, profile, bars: today, barsAt: et(13, 11), sessionDay: '2026-11-13' });
  assert.equal(spike.high.value, 9.6); near(spike.high.from, 0);

  const early = et(13, 8, 30), pre = normaliseDetails('NMAX', { NMAX: { ...NMAX.quotes.NMAX, quote: { ...NMAX.quotes.NMAX.quote, closePrice: 7.29, lastPrice: 9, totalVolume: 60000 }, regular: { regularMarketLastPrice: 7.29, regularMarketPercentChange: -2 } } }, NMAX.instruments);
  const p = stockCard({ now: early, symbol: 'NMAX', details: pre, profile, bars: [bar(et(13, 8), 60000, 9, 9.8, 8.9)], barsAt: early, sessionDay: '2026-11-13' });
  assert.equal(p.phase, 'premarket'); assert.equal(p.change.word, 'gap'); near(p.change.pct, (9 / 7.29 - 1) * 100); assert.equal(ruleOf(p, 'change').label, 'Gap');
  assert.deepEqual([p.high.basis, p.high.value], ['premarket high', 9.8]); near(p.high.from, (9 / 9.8 - 1) * 100);
  near(p.volume.pace.normal, 54 * 1000); near(p.volume.pace.ratio, 60000 / 54000);
  // Nothing normally trades this early: the pace is unknown and says why, it is not a huge number.
  const quiet = stockCard({ now: early, symbol: 'NMAX', details: pre, profile: paceProfile([bar(et(12, 10), 5000)], { before: '2026-11-13' }), bars: [bar(et(13, 8), 60000, 9)], barsAt: early, sessionDay: '2026-11-13' });
  assert.equal(quiet.volume.pace.ratio, null); assert.equal(quiet.volume.pace.why, 'nothing normally trades by this time'); assert.equal(ruleOf(quiet, 'pace').pass, null);
});

test('the rules are Kevin\'s momo scan; a fund has no float rule; anything else is not a stock', () => {
  assert.deepEqual(MOMO_RULES, { priceMin: 2, priceMax: 250, changeMin: 5, paceMin: 2, dollarMin: 5e6, floatMax: 100e6 });
  const now = et(14, 11), d = details();
  const big = stockCard({ now, symbol: 'NMAX', details: { ...d, company: { ...d.company, marketCapFloat: 415683873 }, regular: { regularMarketLastPrice: 1.91, regularMarketPercentChange: 4.99 } }, sessionDay: '2026-11-13' });
  assert.deepEqual(big.rules.map(r => r.pass), [false, false, null, null, false]);
  const none = stockCard({ now, symbol: 'NMAX', details: { ...d, company: { ...d.company, marketCapFloat: 0 } }, sessionDay: '2026-11-13' });
  assert.equal(none.float.shares, null, 'a float of 0 is "not given", never a tiny float'); assert.equal(ruleOf(none, 'float').pass, null);
  const fund = stockCard({ now, symbol: 'SPY', details: { ...d, assetSubType: 'ETF' }, sessionDay: '2026-11-13' }); assert.equal(fund.kind, 'fund'); assert.equal(fund.lastEarnings, null);
  // After the close the high is Schwab's own regular-hours high, even when a bar carries a higher odd print.
  assert.equal(stockCard({ now, symbol: 'NMAX', details: d, bars: [bar(et(13, 10), 1000, 9.5, 10.02, 9.4)], sessionDay: '2026-11-13' }).high.value, 9.99); assert.equal(ruleOf(fund, 'float').pass, null); assert.equal(ruleOf(fund, 'float').why, 'a fund has no float');
  assert.deepEqual(stockCard({ now, symbol: '/ES', details: { assetMainType: 'FUTURE' } }), { symbol: '/ES', kind: 'other', assetType: 'FUTURE', at: now });
  assert.equal(stockCard({ now, symbol: 'ZZZZ', details: normaliseDetails('ZZZZ', {}, null) }).kind, 'other');
});

test('how the card writes its numbers, and which stock it shows', () => {
  assert.deepEqual([21541998, 949670, 24147000000, 5080084, 12345678, 812, null].map(sharesText), ['21.5M', '950K', '24.15B', '5.08M', '12.3M', '812', '—']);
  assert.deepEqual([9.58, 0.8818, 161.04, 1.755, 3.615, 754.37, 9.5, null].map(priceText), ['9.58', '0.8818', '161.04', '1.755', '3.615', '754.37', '9.50', '—']);
  assert.deepEqual([47e6, 1.9e6, 4.01e12, 250000, null].map(dollarsText), ['$47M', '$1.9M', '$4010.00B', '$250K', '—']);
  assert.deepEqual([31.41289, -1.357, 0, -20.9, null].map(pctText), ['+31.4%', '−1.36%', '0.00%', '−20.9%', '—']);
  assert.deepEqual([5.35, 2, 431.7, 0.043, null].map(timesText), ['5.3×', '2.0×', '432×', '0.04×', '—']);
  assert.deepEqual([570, 660.5, 240, 780, 1199].map(ctMinuteText), ['8:30 AM', '10:00 AM', '3:00 AM', '12:00 PM', '6:59 PM']);
  assert.equal(phaseText({ phase: 'closed', sessionDay: '2026-11-13', today: '2026-11-13' }), 'CLOSED · today\'s numbers'); assert.equal(phaseText({ phase: 'after' }), 'AFTER HOURS');
  assert.deepEqual(cardSymbol('schwab|US:NMAX'), { symbol: 'NMAX', why: '' }); assert.deepEqual(cardSymbol('schwab|US:BRK/B'), { symbol: 'BRK/B', why: '' });
  assert.equal(cardSymbol('rithmic|CME:ESZ6').symbol, null); assert.match(cardSymbol('rithmic|CME:ESZ6').why, /^Stocks only\. ESZ6/);
  assert.match(cardSymbol('replay-3|US:SPY').why, /replay/); assert.match(cardSymbol(null).why, /^Pick a stock/);
});

test('one stock\'s halt, filing, headline and earnings lines out of the panels\' feeds', () => {
  const cat = { mine: ['NMAX'], halts: { rows: [{ symbol: 'NMAX', haltAt: 10 }, { symbol: 'NMAX', haltAt: 30 }, { symbol: 'SOUN', haltAt: 50 }] }, filings: { mine: [{ tickers: ['NMAX'], at: 5, label: 'old' }, { tickers: ['SOUN', 'NMAX'], at: 9, label: 'new' }, { tickers: ['SOUN'], at: 99 }] } };
  const news = { mineItems: [{ tickers: ['NMAX'], at: 3, title: 'a' }, { tickers: ['NMAX', 'X'], at: 8, title: 'b' }] }, cal = { earnings: [{ symbol: 'NMAX', date: '2026-11-19' }, { symbol: 'NMAX', date: '2026-11-17' }, { symbol: 'SOUN', date: '2026-11-16' }] };
  const l = catalystLines('NMAX', cat, news, cal);
  assert.equal(l.followed, true); assert.equal(l.halt.haltAt, 30); assert.equal(l.filing.label, 'new'); assert.equal(l.headline.title, 'b'); assert.equal(l.earnings.date, '2026-11-17');
  assert.deepEqual(catalystLines('HOLO', cat, news, cal), { followed: false, halt: null, filing: null, headline: null, earnings: null });
  assert.deepEqual(catalystLines('NMAX', null, null, null), { followed: null, halt: null, filing: null, headline: null, earnings: null });
});

test('the reader asks Schwab only what is due: company and past sessions once, the quote every 15 s, the day\'s bars once a minute', async () => {
  let now = et(13, 11), on = true; const asked = [], sent = [], log = [];
  const api = {
    instrumentFundamental: async sym => { asked.push('company ' + sym); return NMAX.instruments; },
    quoteDetails: async sym => { asked.push('quote ' + sym); if (sym === 'GONE') return {}; return { [sym]: { ...NMAX.quotes.NMAX, quote: { ...NMAX.quotes.NMAX.quote, closePrice: 7.29, lastPrice: 9.3 } } }; },
    priceHistory: async (sym, p) => {
      asked.push((p.frequency === '5' ? 'past ' : 'today ') + sym); assert.equal(p.needExtendedHoursData, 'true'); assert.equal(p.frequencyType, 'minute');
      if (p.frequency === '5') { assert.equal(Number(p.endDate) - Number(p.startDate), 35 * 86400e3); return { candles: [...flatDay(11, 1000), ...flatDay(12, 1000)] }; }
      assert.equal(Number(p.startDate), et(13, 4)); assert.equal(Number(p.endDate), now);
      return { candles: Array.from({ length: 420 }, (_, i) => bar(et(13, 4) + i * MIN, 500, 9.2)) };
    },
  };
  const r = new StockCardReader({ api: () => api, connected: () => on, now: () => now, log: t => log.push(t), tickMs: 3600e3 });
  const client = { send: m => sent.push(m) }, settle = async () => { for (let i = 0; i < 6; i++) await new Promise(y => setImmediate(y)); }, step = async ms => { now += ms; r.tick(); await settle(); };
  const first = r.add(client, 'NMAX'); assert.equal(first.state, 'starting'); assert.equal(first.card, null); assert.equal(first.symbol, 'NMAX');
  await settle();
  assert.deepEqual(asked, ['company NMAX', 'quote NMAX', 'past NMAX', 'today NMAX']);
  const s = sent.at(-1); assert.equal(s.t, 'stock-card'); assert.equal(s.state, 'ok'); assert.equal(s.card.phase, 'regular'); assert.equal(s.card.sessionDay, '2026-11-13');
  near(s.card.volume.pace.ratio, 420 * 500 / 84000); near(s.card.float.shares, 21541998.74149); assert.equal(s.card.volume.pace.sessions, 2);
  await step(5000); await step(5000); assert.equal(asked.length, 4, 'nothing is due for 15 s');
  await step(5000); assert.deepEqual(asked.slice(4), ['quote NMAX']);
  await step(15000); await step(15000); await step(15000); assert.deepEqual(asked.slice(4), ['quote NMAX', 'quote NMAX', 'quote NMAX', 'quote NMAX', 'today NMAX']);
  // A second window on the same stock costs nothing more; a second stock is read on its own.
  const other = { send: () => {} }; assert.equal(r.add(other, 'NMAX').state, 'ok'); await settle(); assert.equal(asked.length, 9);
  r.remove(other, 'NMAX'); assert.equal(r.entries.size, 1);
  // A stock Schwab does not know: said plainly, tried again later, the other card untouched.
  r.add(other, 'GONE'); await settle(); const gone = r.snapshot(r.entries.get('GONE'));
  assert.equal(gone.state, 'error'); assert.match(gone.note, /Schwab did not answer: quote \(Schwab has no quote for GONE\)/); assert.equal(gone.card, null); assert.equal(log.length, 1);
  r.drop(other); assert.deepEqual([...r.entries.keys()], ['NMAX']);
  // Schwab disconnected: the last card stays, marked as not updating.
  on = false; const before = asked.length; await step(15000); assert.equal(asked.length, before); assert.equal(sent.at(-1).state, 'error'); assert.equal(sent.at(-1).note, 'Schwab is not connected'); assert.ok(sent.at(-1).card);
  on = true; await step(15000); assert.equal(sent.at(-1).state, 'ok');
  // At most MAX_SYMBOLS stocks at once.
  for (let i = 1; i < MAX_SYMBOLS; i++) r.add(other, 'S' + i);
  assert.throws(() => r.add(other, 'ONEMORE'), /at most 6 stock cards/);
  r.drop(other); r.remove(client, 'NMAX'); assert.equal(r.entries.size, 0); assert.equal(r.timer, null, 'nothing is read with no card open');
});

test('a closed market: the day\'s bars are read once and the quote once a minute', async () => {
  let now = et(14, 11); const asked = [];
  const api = {
    instrumentFundamental: async () => { asked.push('company'); return NMAX.instruments; }, quoteDetails: async () => { asked.push('quote'); return NMAX.quotes; },
    priceHistory: async (sym, p) => { asked.push(p.frequency === '5' ? 'past' : 'today'); if (p.frequency === '5') return { candles: [...flatDay(12, 1000), ...flatDay(13, 2000)] }; assert.equal(Number(p.startDate), et(13, 4)); assert.equal(Number(p.endDate), et(13, 20)); return { candles: flatDay(13, 2000) }; },
  };
  const r = new StockCardReader({ api: () => api, connected: () => true, now: () => now, log: () => {}, tickMs: 3600e3 }), sent = [], client = { send: m => sent.push(m) };
  const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(y => setImmediate(y)); };
  r.add(client, 'NMAX'); await settle();
  assert.deepEqual(asked, ['company', 'quote', 'past', 'today']);
  const c = sent.at(-1).card; assert.equal(c.phase, 'closed'); assert.equal(c.sessionDay, '2026-11-13'); assert.equal(c.volume.pace.sessions, 1, 'Friday itself is not in its own average'); near(c.volume.pace.ratio, 2);
  for (let i = 0; i < 8; i++) { now += 15000; r.tick(); await settle(); }
  assert.deepEqual(asked.slice(4), ['quote', 'quote']);
  r.drop(client);
});

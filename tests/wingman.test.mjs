// AI wingman (Kevin, 2026-11-15): the rules (src/core/wingman.mjs), the desk views of the read-only summary
// (server/desk/wingman.mjs, GET /api/desk/snapshot?view=…) and the connector for Claude (scripts/desk/wingman-mcp.mjs).
// Everything here is made up: the stock ZZZT, its company, every headline, filing, halt, trade and account number.
// The real readers are used with pretend sources; nothing reaches a network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile, readFile, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './helpers/ts.mjs';
import { READING_RULES, closedTrips, ctDay, ctText, dayResult, isXPost, parseRules, shareSize, tidy, withoutLongNumbers } from '../src/core/wingman.mjs';
import { VIEWS, VIEW_LIMITS, WingmanViews } from '../server/desk/wingman.mjs';
import { LIMITS, SnapshotReadModel, snapshotRoute } from '../server/desk/snapshot.mjs';
import { BreadthReader } from '../server/desk/breadth.mjs';
import { StockCardReader } from '../server/desk/stock-card.mjs';
import { CatalystReader } from '../server/desk/catalysts.mjs';
import { NewsReader } from '../server/desk/news.mjs';
import { CalendarReader } from '../server/desk/events-calendar.mjs';
import { ALPACA_FEED, mergeNews } from '../src/core/news.mjs';
import { businessDays } from '../src/core/events-calendar.mjs';
import { PREP_KEY } from '../src/core/prep.mjs';
import { INSTRUCTIONS, SUMMARY, TOOLS, handle, queryFor, readSummary } from '../scripts/desk/wingman-mcp.mjs';

const { roundTrips } = await import('../src/desk/journal.ts');
const repo = resolve(fileURLToPath(new URL('..', import.meta.url)));
const MIN = 60e3, DAY = 86400e3, pause = ms => new Promise(r => setTimeout(r, ms));
/** 8:30 AM Central on Wednesday November 11, 2026 (the regular open), and an hour into that session. */
const OPEN = Date.UTC(2026, 10, 11, 14, 30), NOW = OPEN + 60 * MIN;
const RULES_TEXT = ['# Rules (made up for the test)', '', '## Stocks (long only)', '', '- Risk per trade: $250.', '- Sizing: shares = $250 / stop distance, rounded down. Position cap $25,000. Target 2:1.',
  '- Done for the day: -$500, counted on closed trades only.', '', '## Futures', '', '- MNQ: $250 risk per trade.', '', '## Not written yet', '', '- A regime-to-size table', '- Reference 123456789 must never be passed on.'].join('\n');

// ---- the rules ---------------------------------------------------------------------------------------------------------
test('share size: risk divided by the stop distance, rounded down; the $25,000 cap is applied and said; the 2:1 target', () => {
  const rules = parseRules(RULES_TEXT);
  assert.deepEqual(rules, { risk: 250, cap: 25000, targetRatio: 2, dailyStop: -500, missing: [] });
  // $10.00 entry, $9.50 stop: 250 / 0.50 = 500 shares, $5,000, target 10 + 2 x 0.50 = 11.
  const a = shareSize({ entry: 10, stop: 9.5, rules });
  assert.deepEqual([a.ok, a.shares, a.stopDistance, a.positionCost, a.lossAtStop, a.target, a.gainAtTarget, a.capApplies, a.notes.length], [true, 500, 0.5, 5000, 250, 11, 500, false, 0]);
  // $12.34 entry, $12.07 stop: 250 / 0.27 = 925.9 -> 925 shares (rounded down), loss 249.75.
  const b = shareSize({ entry: 12.34, stop: 12.07, rules });
  assert.deepEqual([b.shares, b.stopDistance, b.lossAtStop, b.target, b.capApplies], [925, 0.27, 249.75, 12.88, false]);
  // $100 entry, $99.50 stop: the risk allows 500 shares = $50,000; the cap allows 25,000 / 100 = 250.
  const c = shareSize({ entry: 100, stop: 99.5, rules });
  assert.deepEqual([c.shares, c.sharesByRisk, c.sharesByCap, c.capApplies, c.positionCost, c.lossAtStop], [250, 500, 250, true, 25000, 125]);
  assert.match(c.notes[0], /\$25,000 position cap applies: the risk alone would allow 500 shares, the cap allows 250/);
  // A stop $300 away is more than the risk: no share fits, and it says why.
  const d = shareSize({ entry: 400, stop: 100, rules }); assert.equal(d.shares, 0); assert.match(d.notes.at(-1), /not even one share fits/);
  assert.equal(shareSize({ entry: 5, stop: 6, rules }).reason, 'stop-not-below-entry'); assert.equal(shareSize({ entry: 5, stop: 5, rules }).ok, false);
  assert.equal(shareSize({ entry: 0, stop: 0, rules }).reason, 'entry-and-stop-needed');
  // A figure the rules file does not state is never assumed.
  const thin = parseRules('## Stocks\n- Position cap $25,000. Target 2:1.\n');
  assert.deepEqual(thin.missing, ['risk', 'dailyStop']);
  const e = shareSize({ entry: 10, stop: 9.5, rules: thin }); assert.deepEqual([e.ok, e.reason, e.missing], [false, 'rules-file-figure-missing', ['risk']]); assert.match(e.note, /Not written yet/);
  assert.deepEqual(parseRules('').missing, ['risk', 'cap', 'targetRatio', 'dailyStop']);
  assert.equal(parseRules('## Futures\n- Risk per trade: $999.\n').risk, null, 'only the Stocks section is read');
});

test('closed trades: the same round trips as the journal panel, with no account in them; the day against the -$500 stop', () => {
  const t = (h, m) => Date.UTC(2026, 10, 11, h, m), table = { ZZZT: { pointValue: 1, currency: 'USD' }, YYYT: { pointValue: 1, currency: 'USD' } };
  const fills = [
    { id: 'a', time: t(15, 0), symbol: 'ZZZT', side: 1, qty: 100, price: 10, commission: 0, account: '123456789' },
    { id: 'b', time: t(15, 5), symbol: 'ZZZT', side: 1, qty: 100, price: 10.2, commission: 0, account: '123456789' },
    { id: 'c', time: t(15, 20), symbol: 'ZZZT', side: -1, qty: 200, price: 9.6, commission: 0, account: '123456789' }, // (9.6 - 10.1) x 200 = -100
    { id: 'd', time: t(15, 30), symbol: 'YYYT', side: 1, qty: 50, price: 20, commission: null, account: '123456789' },
    { id: 'e', time: t(15, 40), symbol: 'YYYT', side: -1, qty: 80, price: 12, commission: null, account: '123456789' },  // closes 50: (12 - 20) x 50 = -400, then short 30
    { id: 'f', time: t(15, 50), symbol: 'YYYT', side: 1, qty: 30, price: 11, commission: null, account: '123456789' },   // (12 - 11) x 30 = +30
    { id: 'g', time: t(16, 0), symbol: 'MNQZ6', side: 1, qty: 1, price: 25000, commission: 0.5 },
    { id: 'h', time: t(16, 1), symbol: 'MNQZ6', side: -1, qty: 1, price: 25010, commission: 0.5 },                      // 10 points x $2 = 20, net 19
    { id: 'x', time: t(16, 2), symbol: 'ZZZT', side: 1, qty: 9, price: 1, commission: 0, status: 'superseded' },
    { id: 'i', time: t(16, 5), symbol: 'QQQQ', side: 1, qty: 10, price: 3, commission: 0 },                              // still open
    { id: 'j', time: t(16, 6), symbol: 'ZZZT', side: 1, qty: 10, price: 5, commission: 0, account: 'OTHER' },
    { id: 'k', time: t(16, 7), symbol: 'ZZZT', side: -1, qty: 10, price: 5.5, commission: 0, account: 'OTHER' },         // +5, a different account
    { id: 'l', time: t(16, 8), symbol: 'NOPE', side: 1, qty: 1, price: 5, commission: 0 }, { id: 'm', time: t(16, 9), symbol: 'NOPE', side: -1, qty: 1, price: 6, commission: 0 }, // no multiplier known
  ];
  const { trips, open } = closedTrips(fills, table), panel = roundTrips(fills, table);
  const key = x => [x.symbol, x.direction, x.qty, x.entry, x.exit, x.entryTime, x.exitTime, x.points, x.pnl, x.commission, x.net, x.fills, x.currency];
  assert.deepEqual(trips.map(key), panel.map(key), 'the server and the journal panel pair fills the same way');
  assert.deepEqual(trips.map(x => [x.symbol, x.direction, x.pnl == null ? null : Math.round(x.pnl * 100) / 100]), [['ZZZT', 1, -100], ['YYYT', 1, -400], ['YYYT', -1, 30], ['MNQZ6', 1, 20], ['ZZZT', 1, 5], ['NOPE', 1, null]]);
  assert.deepEqual(open, [{ symbol: 'QQQQ', qty: 10 }]);
  assert.equal(JSON.stringify(trips).includes('123456789') || JSON.stringify(trips).includes('account'), false, 'no account in a closed trade');
  const day = dayResult(trips, ctDay(t(15, 0)), -500);
  assert.deepEqual([day.closedTrades, day.wins, day.losses, day.gross, day.net, day.notPriced, day.stopReached, day.roomLeft], [6, 3, 2, -445, null, 1, false, 55]);
  assert.match(day.basis, /gross/);
  const worse = dayResult([...trips, { symbol: 'ZZZT', exitTime: t(17, 0), pnl: -60, net: -60, currency: 'USD' }], ctDay(t(15, 0)), -500);
  assert.deepEqual([worse.gross, worse.stopReached, worse.roomLeft], [-505, true, -5]);
  const none = dayResult(trips, '2026-11-12', -500); assert.deepEqual([none.closedTrades, none.gross, none.stopReached], [0, null, null]);
});

test('X posts are recognised widely; text is cut and cleaned; account-shaped numbers are withheld; times read in Central', () => {
  assert.equal(isXPost({ url: 'https://x.com/someone/status/1', feeds: ['stn'], sources: ['Made Up Wire'] }), true);
  assert.equal(isXPost({ url: 'https://mobile.twitter.com/a/status/2', feeds: [], sources: [] }), true);
  assert.equal(isXPost({ url: 'https://example.com/a', feeds: ['xsquawk'], sources: ['Squawk'] }), true);
  assert.equal(isXPost({ url: 'https://example.com/a', feeds: ['stn'], sources: ['Made Up Wire', '@someone'] }), true, 'one X source among several is enough');
  assert.equal(isXPost({ url: 'https://example.com/a', feeds: ['stn'], sources: ['Made Up Wire (X)'] }), true);
  assert.equal(isXPost({ url: 'https://example.com/exxon-news', feeds: ['stocktitan', 'alpaca'], sources: ['Stock Titan', 'Benzinga via Alpaca'] }), false);
  assert.equal(isXPost({ url: 'https://www.sec.gov/x.com-is-not-the-host', feeds: ['prnewswire'], sources: ['PR Newswire'] }), false);
  const bell = String.fromCharCode(7), out = tidy({ a: 1 / 3, b: Infinity, c: 'bad' + bell + 'text\nhere', d: 'x'.repeat(400), keep: [1, 2, 3, 4], secret: 'no', deep: { deeper: { deepest: { v: 1 } } }, f() {} }, { text: 20, list: 2, depth: 3, omit: ['secret'] });
  assert.deepEqual(out, { a: 0.33333333, b: null, c: 'bad text here', d: 'x'.repeat(19) + String.fromCodePoint(0x2026), keep: [1, 2], deep: { deeper: { deepest: null } } });
  assert.equal(withoutLongNumbers('Account 123456789 and 2026-11-15, $25,000, doc 1guO2U_Oy12345678Vh'), 'Account [number withheld] and 2026-11-15, $25,000, doc 1guO2U_Oy12345678Vh');
  assert.equal(ctText(Date.UTC(2026, 10, 13, 19, 39, 15)), 'Fri 2026-11-13 1:39:15 PM CT'); assert.equal(ctText(Date.UTC(2026, 6, 15, 13, 30)), 'Wed 2026-07-15 8:30:00 AM CT', 'daylight time');
  assert.equal(ctText(null), null); assert.equal(ctText(0), null); assert.equal(ctDay(Date.UTC(2026, 10, 12, 3, 0)), '2026-11-11');
  assert.ok(READING_RULES.length >= 6 && READING_RULES.some(r => /Never give a trade instruction/.test(r)) && READING_RULES.some(r => /not written yet/.test(r)) && READING_RULES.some(r => /Central time/.test(r)) && READING_RULES.some(r => /warning/.test(r)) && READING_RULES.some(r => /cannot see/.test(r)));
});

// ---- the views -----------------------------------------------------------------------------------------------------------
const flat = (n, close, from = OPEN) => Array.from({ length: n }, (_, i) => ({ datetime: from + i * MIN, open: close, high: close + 1, low: close - 1, close, volume: 1000 }));
/** A pretend desk: the real panel readers over pretend sources, a scratch runtime folder, one clock. */
async function world({ breadthSettings = {} } = {}) {
  const runtime = await mkdtemp(join(tmpdir(), 'td-wingman-')), clock = { now: NOW }, w = { runtime, clock, connected: true, quoteAge: 500, vix: 17, calls: [] };
  await mkdir(join(runtime, 'desk'), { recursive: true });
  const schwab = {
    quotes: async symbols => { w.calls.push('quotes'); return Object.fromEntries(symbols.map(s => [s, { quote: { lastPrice: s === '$VIX' ? w.vix : s === '$UVOQE' ? 92233720368.54776 : 105, openPrice: 18, closePrice: 104, tradeTime: clock.now - w.quoteAge - 500, quoteTime: clock.now - w.quoteAge } }])); },
    history: async () => ({ candles: Array.from({ length: 25 }, (_, i) => ({ datetime: OPEN - (25 - i) * DAY, open: 90, high: 95, low: 85, close: 90, volume: 1 })) }),
    priceHistory: async (sym, p) => { w.calls.push('history ' + sym); return sym === 'ZZZT' && p.frequency === '5' ? { candles: flat(60, 9, OPEN - DAY) } : { candles: flat(60, sym === '$VIX' ? 17.5 : 100) }; },
    quoteDetails: async sym => ({ [sym]: { assetMainType: 'EQUITY', assetSubType: 'COE', reference: { description: 'ZZZT MADE UP CORP', exchangeName: 'NASDAQ', isHardToBorrow: false },
      quote: { '52WeekHigh': 15, closePrice: 8, highPrice: 10.5, lowPrice: 8.2, lastPrice: 10, netPercentChange: 25, totalVolume: 4000000, tradeTime: clock.now - 2000, quoteTime: clock.now - 1000 }, regular: { regularMarketLastPrice: 10, regularMarketPercentChange: 25 }, fundamental: { sharesOutstanding: 50000000 } } }),
    instrumentFundamental: async sym => ({ instruments: [{ symbol: sym, fundamental: { symbol: sym, marketCapFloat: 20000000, avg3MonthVolume: 900000, sharesOutstanding: 50000000 } }] }),
  };
  const never = () => new Promise(() => {}), settings = () => ({ contact: 'made-up-contact@example.com', symbols: ['ZZZT'] }), quiet = { now: () => clock.now, log: () => {} };
  const desk = { runtime,
    breadth: new BreadthReader({ api: () => schwab, connected: () => w.connected, settings: () => breadthSettings, pollMs: 1e9, window: () => [OPEN, OPEN + 390 * MIN], ...quiet }),
    stockCards: new StockCardReader({ api: () => schwab, connected: () => w.connected, tickMs: 3600e3, ...quiet }),
    catalysts: new CatalystReader({ settings, fetch: never, tickMs: 3600e3, ...quiet }),
    news: new NewsReader({ settings, stream: ALPACA_FEED, fetch: never, tickMs: 3600e3, ...quiet }),
    eventsCalendar: new CalendarReader({ settings, megacaps: () => ['MEGA'], fetch: never, tickMs: 3600e3, ...quiet }) };
  // The pretend sources are never asked: the readers hold what the test gives them.
  const c = desk.catalysts; c.sec.tryAt = Infinity; c.hl.tryAt = Infinity; c.historyBusy = true;
  for (const s of Object.values(desk.news.src)) s.tryAt = Infinity;
  for (const s of Object.values(desk.eventsCalendar.src)) s.tryAt = Infinity; desk.eventsCalendar.earn.blockedUntil = Infinity;
  w.desk = desk; w.views = new WingmanViews({ desk, now: () => clock.now });
  w.settle = async () => { for (let i = 0; i < 8; i++) await new Promise(r => setImmediate(r)); await pause(15); };
  w.close = async () => { w.views.stop(); for (const r of [desk.breadth, desk.catalysts, desk.news, desk.eventsCalendar, desk.stockCards]) r.stop(); await rm(runtime, { recursive: true, force: true }); };
  return w;
}
const bytes = v => Buffer.byteLength(JSON.stringify(v), 'utf8');
const NINE = ['regime', 'anchors', 'internals', 'fear', 'futures', 'sectors', 'themes', 'macro', 'megacaps'];

test('query: one known view, its own parameters only, checked before anything is read', () => {
  const q = s => WingmanViews.parse(new URLSearchParams(s));
  assert.deepEqual(q('view=watch'), { view: 'watch', params: { symbol: null, entry: null, stop: null } });
  assert.deepEqual(q('view=stock&symbol=ZZZT').params.symbol, 'ZZZT'); assert.deepEqual(q('view=news&symbol=BRK.B').params.symbol, 'BRK.B');
  assert.deepEqual(q('view=size&entry=10&stop=9.5').params, { symbol: null, entry: 10, stop: 9.5 });
  for (const [bad, reason] of [['view=orders', 'unknown-view'], ['view=', 'unknown-view'], ['', 'unknown-view'], ['view=watch&view=news', 'repeated-parameter'], ['view=watch&market=x', 'unknown-parameter'], ['view=watch&symbol=ZZZT', 'unknown-parameter'],
    ['view=stock&symbol=zzzt', 'malformed-symbol'], ['view=stock&symbol=' + encodeURIComponent('ZZ ZT'), 'malformed-symbol'], ['view=stock&symbol=' + encodeURIComponent('../../x'), 'malformed-symbol'], ['view=watch&entry=1', 'unknown-parameter'],
    ['view=size', 'malformed-price'], ['view=size&entry=10', 'malformed-price'], ['view=size&entry=-1&stop=1', 'malformed-price'], ['view=size&entry=1e9&stop=1', 'malformed-price'], ['view=size&entry=10&stop=abc', 'malformed-price']]) assert.deepEqual(q(bad), { error: reason }, bad);
  assert.deepEqual(VIEWS, ['rules', 'watch', 'stock', 'catalysts', 'news', 'calendar', 'prep', 'journal', 'positions', 'size']);
});

test('watch panels: a sleeping reader is woken like an open panel, then nine sections with their data time, warnings and stale marks', async () => {
  const w = await world();
  try {
    const { views, desk, clock } = w;
    assert.equal(desk.breadth.timer, null); assert.equal(w.calls.length, 0);
    const first = await views.build('watch');
    assert.deepEqual(Object.keys(first.sections), NINE); assert.equal(first.freshness.status, 'partial');
    for (const n of NINE) { assert.deepEqual([first.sections[n].state, first.sections[n].reason, first.sections[n].data], ['warming', 'reader-starting', null]); assert.match(first.sections[n].warnings[0], /ask again in a few seconds/); }
    assert.ok(desk.breadth.timer, 'the view watches the reader, as an open panel would'); assert.equal(desk.breadth.watchers.size, 1);
    await w.settle(); await desk.breadth.tick(); await w.settle(); await desk.breadth.tick();
    const b = await views.build('watch'), s = b.sections;
    assert.equal(desk.breadth.watchers.size, 1, 'a second read renews the same watch; it does not add one');
    for (const n of NINE) { assert.ok(['ok', 'partial'].includes(s[n].state), n + ' ' + s[n].state + ' ' + s[n].reason); assert.equal(s[n].dataTimeMs, desk.breadth.quotesAt); assert.equal(s[n].dataTimeCT, ctText(desk.breadth.quotesAt)); assert.ok(s[n].data); }
    assert.equal(s.regime.dataTimeCT, 'Wed 2026-11-11 9:30:00 AM CT');
    assert.deepEqual([s.regime.data.daily.read, s.regime.data.marketHours, s.regime.data.thresholds.smaDays, s.anchors.data.reads.es.colour, s.fear.data.colour], ['bullish', 'open', 20, 'green', 'green']);
    assert.deepEqual([s.regime.state, s.regime.asOfCloseMs, s.futures.asOfCloseMs], ['ok', null, undefined]);
    // The desk's own "bad data" mark (Schwab's overflow number for Nasdaq up volume) is passed on as a warning, by name.
    assert.equal(s.internals.state, 'partial'); assert.equal(s.internals.reason, 'bad-data-marked'); assert.match(s.internals.warnings.join(' '), /Bad data from Schwab .*voldQ/);
    assert.equal('funds' in s.sectors.data, false); assert.equal('hold' in s.macro.data, false); assert.ok(s.sectors.data.rows.length >= 10 && s.megacaps.data.rows.length === 7);
    assert.ok(bytes(b) < LIMITS.responseBytes / 2, bytes(b) + ' bytes'); assert.deepEqual(b.reading, READING_RULES); assert.equal(b.nowCT, ctText(clock.now));
    // Quotes older than the desk's 20-second limit: every section says stale, with the time of what it holds.
    w.quoteAge = 0; clock.now += 1000; await desk.breadth.tick(); w.connected = false; clock.now += 30e3; await desk.breadth.tick();
    const old = await views.build('watch');
    assert.equal(old.freshness.status, 'stale'); assert.deepEqual(old.freshness.stale, NINE);
    assert.deepEqual([old.sections.regime.state, old.sections.regime.reason, old.sections.regime.ageMs], ['stale', 'schwab-not-answering', 30e3]); assert.match(old.sections.regime.warnings[0], /Schwab: Schwab is not connected/);
    // The watch ends by itself three minutes after the last read; a real panel's watch is not touched.
    const panel = { send() {} }; desk.breadth.add(panel); clock.now += VIEW_LIMITS.leaseMs + 1; views.sweep();
    assert.deepEqual([desk.breadth.watchers.size, desk.breadth.watchers.has(panel), views.leases.size, views.timer], [1, true, 0, null]);
    desk.breadth.remove(panel); assert.equal(desk.breadth.timer, null, 'nothing left watching: the reader stops asking Schwab');
    // No panel open and nothing read for a while: the last picture is given as stale with its own time, and the reader is woken.
    w.connected = true; clock.now += 10 * MIN; const idle = await views.build('watch');
    assert.deepEqual([idle.sections.anchors.state, idle.sections.anchors.reason], ['stale', 'reader-was-idle']); assert.match(idle.sections.anchors.warnings[0], /This is the picture the desk last held, from Wed 2026-11-11 9:30:31 AM CT.*Ask again in a few seconds/);
  } finally { await w.close(); }
});

test('watch panels: closed hours say "as of the close"; the fullest fund lists still fit the reply', async () => {
  const funds = n => Array.from({ length: 40 }, (_, i) => ({ symbol: n + String.fromCharCode(65 + (i % 26)) + String.fromCharCode(65 + Math.floor(i / 26)), label: 'A long made-up fund label number ' + i, group: 'Group ' + (i % 5) }));
  const w = await world({ breadthSettings: { sectors: funds('S'), themes: funds('T'), megacaps: funds('M') } });
  try {
    const { views, desk, clock } = w;
    await views.build('watch'); await w.settle(); await desk.breadth.tick(); await w.settle();
    for (const sym of desk.breadth.fundSymbols()) { desk.breadth.fundBars[sym] = flat(60, 100); desk.breadth.fundAt[sym] = clock.now; } await desk.breadth.tick();
    const open = await views.build('watch');
    assert.deepEqual([open.sections.sectors.data.rows.length, open.sections.themes.data.rows.length, open.sections.megacaps.data.rows.length], [40, 40, 40]);
    assert.ok(bytes(open) + 1024 < LIMITS.responseBytes, 'the fullest watch reply is ' + bytes(open) + ' bytes; the limit is ' + LIMITS.responseBytes);
    clock.now = OPEN + 400 * MIN; await desk.breadth.tick(); // ten minutes after the 3:00 PM CT close
    const shut = (await views.build('watch')).sections;
    assert.deepEqual([shut.anchors.state, shut.anchors.reason, shut.anchors.asOfCloseCT], ['ok', 'as-of-the-close', 'Wed 2026-11-11 9:30:00 AM CT']); // the pretend bars end an hour after the open
    assert.match(shut.anchors.warnings.join(' '), /Regular stock hours are closed: this panel shows the picture as of the close \(Wed 2026-11-11 9:30:00 AM CT\)/);
    assert.equal(shut.futures.warnings.some(x => /as of the close/.test(x)), false, 'futures trade on: no close note');
  } finally { await w.close(); }
});

test('stock card: the open cards, or one named stock read for a while; the limit of cards is respected', async () => {
  const w = await world();
  try {
    const { views, desk, clock } = w;
    const none = await views.build('stock', {}); assert.deepEqual([none.sections.cards.state, none.sections.cards.reason], ['unavailable', 'no-card-open']);
    const first = await views.build('stock', { symbol: 'ZZZT' }); assert.deepEqual([first.sections.ZZZT.state, first.sections.ZZZT.reason, first.sections.ZZZT.data], ['warming', 'card-starting', null]);
    await w.settle();
    const s = (await views.build('stock', { symbol: 'ZZZT' })).sections.ZZZT;
    assert.deepEqual([s.state, s.reason, s.dataTimeMs, s.data.symbol, s.data.kind, s.data.name, s.data.price.value, s.data.float.shares, s.data.shownInAPanel], ['ok', null, clock.now, 'ZZZT', 'stock', 'ZZZT MADE UP CORP', 10, 20000000, false]);
    assert.equal(s.data.rules.length, 5); assert.match(s.data.rulesMeaning, /not a signal to trade/); assert.equal(desk.stockCards.entries.size, 1);
    assert.deepEqual(Object.keys((await views.build('stock', {})).sections), ['ZZZT'], 'with no symbol: every card being read');
    // A view holds at most two cards of its own: the earliest asked is let go.
    await views.build('stock', { symbol: 'YYYT' }); await views.build('stock', { symbol: 'XXXT' });
    assert.deepEqual([...desk.stockCards.entries.keys()], ['YYYT', 'XXXT']);
    // Six cards open in panels: a seventh is refused in plain words, and no panel loses its card.
    const panel = { send() {} }; for (const sym of ['AAAT', 'BBBT', 'CCCT', 'DDDT', 'YYYT', 'XXXT']) desk.stockCards.add(panel, sym);
    const full = await views.build('stock', { symbol: 'EEET' });
    assert.deepEqual([full.sections.EEET.state, full.sections.EEET.reason], ['unavailable', 'card-limit']); assert.match(full.sections.EEET.warnings[0], /at most six stock cards/); assert.equal(desk.stockCards.entries.has('AAAT'), true);
    // An old quote says so.
    clock.now += 10 * MIN; const old = (await views.build('stock', { symbol: 'YYYT' })).sections.YYYT;
    assert.deepEqual([old.state, old.reason], ['stale', 'quote-old']); assert.match(old.warnings.join(' '), /The quote is from Wed 2026-11-11 9:30:00 AM CT/);
    clock.now += VIEW_LIMITS.leaseMs; views.sweep(); assert.deepEqual([...desk.stockCards.entries.keys()], ['YYYT', 'XXXT', 'AAAT', 'BBBT', 'CCCT', 'DDDT'], 'the view lets go; the panel\'s cards stay');
  } finally { await w.close(); }
});

test('filings and halts, headlines and the calendar: bounded rows with Central times; X posts left out; sources that are off are named', async () => {
  const w = await world();
  try {
    const { views, desk, clock } = w, now = clock.now, c = desk.catalysts, n = desk.news, cal = desk.eventsCalendar;
    // Nothing read yet: said so, never an empty "ok".
    const cold = await views.build('catalysts');
    assert.deepEqual([cold.sections.filings.state, cold.sections.halts.state, cold.sections.halts.reason, cold.sections.halts.data], ['warming', 'warming', 'reader-starting', null]); assert.equal(c.watchers.size, 1);
    c.maps = { byCik: new Map([[1, ['ZZZT']], [2, ['OTHR']]]), byTicker: new Map([['ZZZT', 1], ['OTHR', 2]]) };
    c.filings.set('0000000001-26-000001', { accession: '0000000001-26-000001', form: '8-K', at: now - 10 * MIN, link: 'https://www.sec.gov/made-up-1', items: [{ n: '2.02', text: 'Made-up results' }], parties: [{ name: 'Zzzt Made Up Corp', cik: 1, role: 'Filer' }], seen: now - 9 * MIN, live: true });
    c.filings.set('0000000002-26-000002', { accession: '0000000002-26-000002', form: '424B5', at: now - 20 * MIN, link: 'https://www.sec.gov/made-up-2', items: [], parties: [{ name: 'Othr Made Up Inc', cik: 2, role: 'Filer' }], seen: now - 19 * MIN, live: true });
    Object.assign(c.sec, { state: 'ok', lastOk: now - 1000, seeded: true });
    c.halts = [{ key: 'OTHR|1', symbol: 'OTHR', name: 'Othr Made Up Inc', market: 'NASDAQ', code: 'T1', kind: 'news', reason: 'News pending', haltAt: now - 5 * MIN, resumeQuoteAt: null, resumeTradeAt: null, reopening: false, source: 'nasdaq' },
      { key: 'ZZZT|1', symbol: 'ZZZT', name: 'Zzzt Made Up Corp', market: 'NASDAQ', code: 'LUDP', kind: 'volatility', reason: 'Volatility pause', haltAt: now - 30 * MIN, resumeQuoteAt: now - 25 * MIN, resumeTradeAt: now - 25 * MIN, reopening: false, source: 'nasdaq' }];
    Object.assign(c.hl, { state: 'ok', lastOk: now - 2000, source: 'nasdaq', seeded: true }); c.publish();
    const cat = await views.build('catalysts'), f = cat.sections.filings, h = cat.sections.halts;
    assert.deepEqual([f.state, f.dataTimeMs, f.dataTimeCT, f.ageMs, h.state, h.dataTimeMs], ['ok', now - 1000, 'Wed 2026-11-11 9:29:59 AM CT', 1000, 'ok', now - 2000]);
    assert.deepEqual(f.data.mine.map(r => [r.form, r.tickers, r.company, r.mine, r.items, r.atCT, r.kind]), [['8-K', ['ZZZT'], 'Zzzt Made Up Corp', true, ['2.02'], 'Wed 2026-11-11 9:20:00 AM CT', 'news']]);
    assert.deepEqual(f.data.offerings.map(r => [r.form, r.tickers, r.kind, r.mine]), [['424B5', ['OTHR'], 'offering', false]]);
    assert.deepEqual(h.data.rows.map(r => [r.symbol, r.reason, r.mine, r.haltAtCT, r.resumeTradeAtCT]), [['ZZZT', 'Volatility pause', true, 'Wed 2026-11-11 9:00:00 AM CT', 'Wed 2026-11-11 9:05:00 AM CT'], ['OTHR', 'News pending', false, 'Wed 2026-11-11 9:25:00 AM CT', null]], 'his own stock first');
    assert.equal(JSON.stringify(cat).includes('made-up-contact@example.com'), false, 'the SEC contact address is never in a reply');
    clock.now += 5 * MIN; const late = await views.build('catalysts');
    assert.deepEqual([late.sections.filings.state, late.sections.filings.reason, late.sections.halts.state], ['stale', 'source-not-answering', 'stale']); assert.match(late.sections.filings.warnings.join(' '), /has not answered since Wed 2026-11-11 9:29:59 AM CT/);
    clock.now = now;

    // Headlines: three made-up stories and three that are or came through an X post.
    const story = (title, url, at, tickers, more = {}) => ({ feed: 'stn', name: 'Made Up Wire', title, url, at, tickers, press: false, macro: false, ...more });
    mergeNews(n.store, [story('Zzzt Made Up Corp wins a made-up contract', 'https://example.com/a', now - 3 * MIN, ['ZZZT'], { press: true }), story('Othr Made Up Inc names a made-up chief', 'https://example.com/b', now - 4 * MIN, ['OTHR']),
      story('Made-up rate decision due Wednesday', 'https://example.com/c', now - 6 * MIN, [], { macro: true, feed: 'financialjuice', name: 'Made Up Squawk' }),
      story('A made-up post about ZZZT', 'https://x.com/someone/status/1', now - 1 * MIN, ['ZZZT']), story('A made-up squawk post', 'https://example.com/d', now - 2 * MIN, ['OTHR'], { feed: 'xsquawk', name: 'Squawk' }),
      story('A made-up repost about ZZZT', 'https://example.com/e', now - 2 * MIN, ['ZZZT'], { name: '@someone' })], now, true);
    for (const id of ['stn', 'stocktitan', 'seekingalpha', 'prnewswire']) Object.assign(n.src[id], { state: 'ok', lastOk: now - 5000 });
    n.streamState('error', 'the keys were refused'); n.publish();
    const news = (await views.build('news', {})).sections.headlines, text = JSON.stringify(news);
    assert.deepEqual([news.state, news.reason, news.dataTimeMs, news.data.excludedXPosts, news.data.held], ['partial', 'some-sources-not-answering', now - 5000, 3, 3]);
    assert.deepEqual(news.data.mine.map(r => [r.title, r.tickers, r.sources, r.pressRelease, r.atCT]), [['Zzzt Made Up Corp wins a made-up contract', ['ZZZT'], ['Made Up Wire'], true, 'Wed 2026-11-11 9:27:00 AM CT']]);
    assert.deepEqual([news.data.stocks.map(r => r.title), news.data.macro.map(r => r.title)], [['Othr Made Up Inc names a made-up chief'], ['Made-up rate decision due Wednesday']]);
    assert.equal(/made-up post|squawk post|repost|x\.com/i.test(text), false, 'no X post, in any list');
    assert.deepEqual(news.data.sourcesOff, ['Benzinga', 'FinancialJuice']); assert.ok(news.warnings.some(x => /^Benzinga is off: /.test(x)) && news.warnings.some(x => /^FinancialJuice is off: /.test(x)) && news.warnings.some(x => /^Alpaca \(live\) is not answering \(error\): the keys were refused/.test(x)));
    assert.equal(text.includes('"url"') || text.includes('example.com'), false, 'headline, time, tickers and source only: no link');
    const one = (await views.build('news', { symbol: 'OTHR' })).sections.headlines.data; assert.deepEqual([one.symbol, one.items.map(r => r.title)], ['OTHR', ['Othr Made Up Inc names a made-up chief']]);

    // The calendar: today's releases, the next high-importance one, and who reports.
    const ev = (at, title, importance, more = {}) => ({ id: 'ff|' + at + '|' + title, at, title, importance, forecast: '', previous: '', source: 'ff', ...more });
    Object.assign(cal.src.ff, { state: 'ok', lastOk: now - 60e3, count: 3, events: [ev(now - 30 * MIN, 'Made-up Price Index', 'high', { forecast: '0.3%', previous: '0.2%' }), ev(now + 90 * MIN, 'Made-up Sentiment', 'medium'), ev(now + 2 * DAY, 'Made-up Jobs Report', 'high'), ev(now + 20 * DAY, 'Far away', 'low')], week: { from: now - 3 * DAY, to: now + 4 * DAY } });
    for (const id of ['bls', 'bea', 'fed', 'treasury']) Object.assign(cal.src[id], { state: 'ok', lastOk: now - 3600e3, events: [], count: 0 });
    const day = businessDays(now, 7)[0];
    cal.earn.days.set(day, [{ date: day, when: 'after', symbol: 'BIGG', name: 'Bigg Made Up Co', cap: 9e11, eps: '$1.00', ests: 9 }, { date: day, when: 'before', symbol: 'ZZZT', name: 'Zzzt Made Up Corp', cap: 1e8, eps: '', ests: 0 }, { date: day, when: 'after', symbol: 'MEGA', name: 'Mega Made Up', cap: 2e12, eps: '$2.00', ests: 30 }]);
    Object.assign(cal.earn, { state: 'ok', lastOk: now - 120e3 }); cal.publish();
    const k = (await views.build('calendar')).sections;
    assert.deepEqual([k.economic.state, k.economic.dataTimeMs, k.earnings.state, k.earnings.dataTimeCT], ['ok', now - 60e3, 'ok', 'Wed 2026-11-11 9:28:00 AM CT']);
    assert.deepEqual([k.economic.data.todayCT, k.economic.data.today.map(e => [e.title, e.importance, e.atCT, e.forecast, e.previous])], ['2026-11-11', [['Made-up Price Index', 'high', 'Wed 2026-11-11 9:00:00 AM CT', '0.3%', '0.2%'], ['Made-up Sentiment', 'medium', 'Wed 2026-11-11 11:00:00 AM CT', null, null]]]);
    assert.deepEqual([k.economic.data.nextHighImportance.title, k.economic.data.events.map(e => e.title)], ['Made-up Jobs Report', ['Made-up Price Index', 'Made-up Sentiment', 'Made-up Jobs Report']]); assert.match(k.economic.data.meaning, /never an "actual"/);
    assert.deepEqual(k.earnings.data.rows.map(r => [r.symbol, r.when, r.mine, r.megaCap]), [['ZZZT', 'before', true, false], ['MEGA', 'after', false, true], ['BIGG', 'after', false, false]]);
    cal.src.fed.state = 'error'; cal.src.fed.note = 'did not answer (http 500)'; cal.publish(); const part = (await views.build('calendar')).sections.economic;
    assert.deepEqual([part.state, part.reason], ['partial', 'some-sources-not-answering']); assert.match(part.warnings[0], /^Federal Reserve is not answering \(error\): did not answer \(http 500\)/);
    for (const v of [cat, { news }, k]) assert.ok(bytes(v) < LIMITS.responseBytes / 2);
  } finally { await w.close(); }
});

test('rules, share size, prep, journal and positions: files read as they are, with their dates; never an account number or a file name', async () => {
  const w = await world();
  try {
    const { views, runtime, clock } = w, saved = OPEN - 2 * 3600e3, desk = join(runtime, 'desk');
    const missing = await views.build('rules'); assert.deepEqual([missing.sections.rules.state, missing.sections.rules.reason], ['unavailable', 'rules-file-missing']); assert.match(missing.sections.rules.warnings[0], /not written yet/);
    assert.equal((await views.build('size', { entry: 10, stop: 9.5 })).sections.shareSize.reason, 'rules-file-missing', 'no rules file: no size is guessed');
    await writeFile(join(desk, 'kevin-rules.md'), RULES_TEXT); await utimes(join(desk, 'kevin-rules.md'), saved / 1000, saved / 1000);
    const r = (await views.build('rules')).sections.rules;
    assert.deepEqual([r.state, r.dataTimeMs, r.data.lastChangedCT, r.data.figures.risk, r.data.figures.dailyStop, r.data.truncated], ['ok', saved, 'Wed 2026-11-11 6:30:00 AM CT', 250, -500, false]);
    assert.ok(r.data.text.includes('- Risk per trade: $250.') && r.data.text.includes('## Not written yet')); assert.equal(r.data.text.includes('123456789'), false); assert.ok(r.data.text.includes('[number withheld]'));
    const size = (await views.build('size', { entry: 100, stop: 99.5 })).sections.shareSize;
    assert.deepEqual([size.state, size.data.shares, size.data.capApplies, size.data.risk, size.data.rulesLastChangedCT, size.dataTimeMs], ['ok', 250, true, 250, 'Wed 2026-11-11 6:30:00 AM CT', saved]); assert.match(size.warnings[0], /position cap applies/); assert.match(size.data.meaning, /not advice/);
    assert.deepEqual([(await views.build('size', { entry: 5, stop: 6 })).sections.shareSize.state, (await views.build('size', { entry: 5, stop: 6 })).sections.shareSize.reason], ['unavailable', 'stop-not-below-entry']);
    // Kevin edits the file: the next read has the new figure and the new date.
    await writeFile(join(desk, 'kevin-rules.md'), RULES_TEXT.replace('Risk per trade: $250', 'Risk per trade: $200')); await utimes(join(desk, 'kevin-rules.md'), (saved + 60e3) / 1000, (saved + 60e3) / 1000);
    const again = (await views.build('size', { entry: 10, stop: 9.5 })).sections.shareSize; assert.deepEqual([again.data.shares, again.data.risk, again.dataTimeMs], [400, 200, saved + 60e3]);

    // Prep: the browser's copy as the desk last received it.
    assert.equal((await views.build('prep')).sections.prep.reason, 'no-browser-copy');
    const prep = (version, notes) => ({ id: 'MNQZ6@2026-11-11#' + version, market: 'rithmic|CME:MNQZ6', symbol: 'MNQZ6', exchange: 'CME', date: '2026-11-11', source: 'Rithmic', version, savedAt: saved + version * MIN, bias: 'long',
      levels: { status: 'available', date: '2026-11-10', mode: 'eth', open: 25000, high: 25100, low: 24900, close: 25050, poc: 25010, vah: 25080, val: 24950, coverage: 'from the open' }, keyLevels: [{ price: 25100, tick: 100400, label: 'made-up prior high' }], notes });
    const mirror = keys => writeFile(join(desk, 'browser-state.json'), JSON.stringify({ version: 1, savedAt: new Date(saved + 5 * MIN).toISOString(), keys }));
    await mirror({ 'tradedesk.desk.workspace.v3': '{}' }); const empty = (await views.build('prep')).sections.prep; assert.deepEqual([empty.state, empty.reason, empty.data.preps], ['ok', 'no-prep-saved', []]);
    await pause(20); await mirror({ [PREP_KEY]: JSON.stringify({ version: 1, preps: [prep(1, 'first made-up plan'), prep(2, 'made-up plan: wait for the retest; ref 987654321'), { ...prep(1, 'older'), date: '2026-11-10', id: 'x' }], reviews: {} }), 'tradedesk.desk.workspace.v3': '{}' });
    const p = (await views.build('prep')).sections.prep;
    assert.deepEqual([p.state, p.reason, p.dataTimeMs, p.data.total, p.data.preps.map(x => [x.forSession, x.version, x.versions, x.bias])], ['ok', null, saved + 5 * MIN, 2, [['2026-11-11', 2, 2, 'long'], ['2026-11-10', 1, 1, 'long']]]);
    assert.deepEqual([p.data.preps[0].priorSessionLevels.high, p.data.preps[0].priorSessionLevels.poc, p.data.preps[0].keyLevels, p.data.preps[0].notes, p.data.preps[0].savedAtCT], [25100, 25010, [{ price: 25100, label: 'made-up prior high' }], 'made-up plan: wait for the retest; ref [number withheld]', 'Wed 2026-11-11 6:32:00 AM CT']);
    assert.match(p.warnings[0], /copy the desk last received \(Wed 2026-11-11 6:35:00 AM CT\)/);

    // Journal: closed trades from the imported fills. The account and the import's file name never leave the desk.
    assert.equal((await views.build('journal')).sections.journal.reason, 'no-journal-yet');
    const t = m => OPEN + m * MIN, fill = (id, at, side, qty, price) => ({ id, time: at, symbol: 'ZZZT', side, qty, price, commission: 0, account: '123456789' });
    await writeFile(join(desk, 'journal.json'), JSON.stringify({ version: 2, file: '2026-11-11-AccountStatement-123456789.csv', importedAt: OPEN + 45 * MIN, imports: [{ file: 'Statement-123456789.csv' }],
      executions: [fill('a', t(5), 1, 500, 10), fill('b', t(15), -1, 500, 9.5), fill('c', t(20), 1, 1000, 4), fill('d', t(30), -1, 1000, 3.7), fill('e', t(40), 1, 100, 6)], settings: { method: 'fifo', instruments: { ZZZT: { pointValue: 1, currency: 'USD' } }, fx: [], marks: {} } }));
    const j = (await views.build('journal')).sections.journal, all = JSON.stringify(j);
    assert.deepEqual([j.state, j.dataTimeMs, j.data.fills, j.data.lastImportCT, j.data.totals], ['ok', OPEN + 45 * MIN, 5, 'Wed 2026-11-11 9:15:00 AM CT', { closedTrades: 2, withDollarResult: 2, wins: 0, losses: 2, gross: -550, notPriced: 0 }]);
    assert.deepEqual(j.data.trades.map(x => [x.symbol, x.direction, x.qty, x.entry, x.exit, Math.round(x.result), x.exitCT]), [['ZZZT', 'long', 1000, 4, 3.7, -300, 'Wed 2026-11-11 9:00:00 AM CT'], ['ZZZT', 'long', 500, 10, 9.5, -250, 'Wed 2026-11-11 8:45:00 AM CT']]);
    assert.deepEqual([j.data.today.day, j.data.today.gross, j.data.today.dailyStop, j.data.today.stopReached, j.data.today.roomLeft, j.data.notClosedInJournal], ['2026-11-11', -550, -500, true, -50, [{ symbol: 'ZZZT', qty: 100 }]]);
    assert.match(j.warnings[0], /not a live figure/); assert.equal(/123456789|AccountStatement|Statement-|account/i.test(all), false, 'no account number, no file name');
    await writeFile(join(desk, 'journal.json'), '{ not json'); assert.equal((await views.build('journal')).sections.journal.reason, 'journal-unreadable');

    const pos = (await views.build('positions')).sections; assert.deepEqual([pos.positions.state, pos.positions.reason, pos.positions.data, pos.fills.reason], ['unavailable', 'no-account-reader', null, 'no-account-reader']); // the reader itself: tests/wingman-schwab.test.mjs
    assert.deepEqual((await views.build('positions')).freshness.status, 'unavailable'); assert.equal(clock.now, NOW);
  } finally { await w.close(); }
});

test('the route: the same read-only envelope, rate limit and size bound as the market snapshot; errors carry no detail', async () => {
  const w = await world();
  try {
    const clock = { now: NOW }, model = new SnapshotReadModel({ markets: new Map(), sourceStatus: {} }, { now: () => clock.now, log: () => {} });
    const call = async (query, method = 'GET') => { const out = { headers: {} }, res = { setHeader: (k, v) => { out.headers[k] = v; }, writeHead: (status, h) => { out.status = status; Object.assign(out.headers, h); }, end: text => { out.body = JSON.parse(text); } };
      await snapshotRoute({ req: { method }, res, url: new URL('http://127.0.0.1/api/desk/snapshot' + query), desk: w.desk, model, views: w.views, send: (status, body) => { out.status = status; out.body = body; } }); return out; };
    const ok = await call('?view=positions');
    assert.deepEqual([ok.status, ok.headers['Content-Type'], ok.body.schemaVersion, ok.body.readOnly, ok.body.view, ok.body.timeZone, ok.body.generatedAtMs, ok.body.capturedAtMs], [200, 'application/json; charset=utf-8', 1, true, 'positions', 'America/Chicago', NOW, NOW]);
    assert.deepEqual([(await call('?view=orders')).body, (await call('?view=watch&market=x')).body.reason, (await call('?view=size&entry=1')).body.reason], [{ error: 'invalid-query', reason: 'unknown-view', views: VIEWS }, 'unknown-parameter', 'malformed-price']);
    assert.equal((await call('?view=rules', 'POST')).status, 405);
    // Four at once are allowed; a fifth and sixth in the same instant are told to wait (the market snapshot shares the allowance).
    assert.deepEqual([(await call('?view=positions')).status, (await call('?view=positions')).status, (await call('?view=positions')).status], [200, 200, 200]);
    const refused = await call('?view=positions'); assert.deepEqual([refused.status, refused.body.reason, refused.headers['Retry-After']], [429, 'rate-limited', '1']); assert.equal((await call('')).status, 429);
    clock.now += 2000; const disc = await call(''); assert.deepEqual([disc.status, disc.body.deskViews.names, disc.body.deskViews.parameter], [200, VIEWS, 'view']);
    // A failure inside a view is a plain 500 with a fixed reason, and a reply over the size bound is refused, not sent.
    clock.now += 5000; w.views.positionsView = async () => { throw new Error('C:\\secret\\path token=abc'); }; const broke = await call('?view=positions'); assert.deepEqual([broke.status, broke.body], [500, { error: 'internal', reason: 'internal-error' }]);
    w.views.positionsView = async now => ({ big: { state: 'ok', reason: null, data: 'x'.repeat(LIMITS.responseBytes) } }); assert.deepEqual((await call('?view=positions')).body, { error: 'internal', reason: 'response-too-large' });
    const m = model.metrics(); assert.deepEqual([m.readOnly, m.views, m.rateLimited, m.badRequest, m.internal], [true, 4, 2, 4, 2]);
  } finally { await w.close(); }
});

// ---- the connector for Claude ---------------------------------------------------------------------------------------------
test('connector: read-only tools only, each one GET of the summary on this PC; arguments are checked before they become a query', async () => {
  assert.match(SUMMARY, /^http:\/\/127\.0\.0\.1:\d+\/api\/desk\/snapshot$/);
  assert.deepEqual(TOOLS.map(t => t.name), ['desk_rules', 'desk_markets', 'desk_market', 'desk_watch_panels', 'desk_stock_card', 'desk_filings_and_halts', 'desk_headlines', 'desk_calendar', 'desk_prep', 'desk_journal', 'desk_positions', 'share_size']);
  for (const t of TOOLS) { assert.deepEqual([t.annotations.readOnlyHint, t.annotations.destructiveHint, t.annotations.openWorldHint, t.inputSchema.type, t.inputSchema.additionalProperties], [true, false, false, 'object', false], t.name); assert.match(t.description, /Read-only\./); }
  for (const rule of READING_RULES) assert.ok(INSTRUCTIONS.includes(rule));
  assert.deepEqual([queryFor('desk_watch_panels').query, queryFor('desk_markets').query, queryFor('desk_stock_card', {}).query, queryFor('desk_stock_card', { symbol: ' zzzt ' }).query, queryFor('desk_headlines', { symbol: 'BRK.B' }).query, queryFor('share_size', { entry: 10, stop: 9.5 }).query, queryFor('share_size', { entry: '12.345678', stop: 12 }).query, queryFor('desk_market', { market: 'rithmic|CME:MNQZ6' }).query],
    ['view=watch', '', 'view=stock', 'view=stock&symbol=ZZZT', 'view=news&symbol=BRK.B', 'view=size&entry=10&stop=9.5', 'view=size&entry=12.3457&stop=12', 'market=rithmic%7CCME%3AMNQZ6']);
  for (const [name, args] of [['desk_stock_card', { symbol: 'ZZ&view=rules' }], ['desk_stock_card', { symbol: '../x' }], ['desk_market', { market: 'x' }], ['desk_market', {}], ['share_size', { entry: 10 }], ['share_size', { entry: -1, stop: 1 }], ['share_size', { entry: 'ten', stop: 9 }], ['desk_do_something', {}]]) assert.ok(queryFor(name, args).refuse, name + ' ' + JSON.stringify(args));

  const asked = [], reply = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
  const say = (id, method, params) => handle({ jsonrpc: '2.0', id, method, params }, { fetch: async (url, o) => { asked.push([url, o?.method ?? 'GET']); return reply(200, { nowCT: 'Wed 2026-11-11 9:30:00 AM CT', view: 'positions', freshness: { status: 'unavailable' }, sections: { positions: { state: 'unavailable', reason: 'schwab-account-read-not-built' } }, reading: READING_RULES }); }, wait: async () => {} });
  const init = await say(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
  assert.deepEqual([init.result.protocolVersion, init.result.capabilities, init.result.serverInfo.name, init.result.instructions], ['2025-06-18', { tools: {} }, 'tradedesk-wingman', INSTRUCTIONS]);
  assert.equal((await say(2, 'initialize', { protocolVersion: '1999-01-01' })).result.protocolVersion, '2025-06-18');
  assert.equal(await handle({ jsonrpc: '2.0', method: 'notifications/initialized' }), null); assert.deepEqual((await say(3, 'ping')).result, {}); assert.equal((await say(4, 'tools/list')).result.tools.length, 12);
  assert.equal((await say(5, 'resources/list')).error.code, -32601);
  const res = await say(6, 'tools/call', { name: 'desk_positions', arguments: {} });
  assert.deepEqual([asked, res.result.isError], [[[SUMMARY + '?view=positions', 'GET']], false]);
  assert.match(res.result.content[0].text, /^TradeDesk summary, read Wed 2026-11-11 9:30:00 AM CT\. Read-only\. Overall: unavailable\.\n\{/); assert.equal(res.result.content[0].text.includes('"reading"'), false);
  const bad = await say(7, 'tools/call', { name: 'desk_stock_card', arguments: { symbol: 'ZZ&view=rules' } }); assert.deepEqual([bad.result.isError, asked.length], [true, 1], 'a bad argument never reaches the desk');
  assert.equal((await say(8, 'tools/call', { name: 'desk_do_something', arguments: {} })).result.isError, true);

  // A reader that was asleep: read again a few seconds later, so the first question has current numbers.
  const seq = [reply(429, { retryAfterS: 1 }), reply(200, { sections: { a: { state: 'warming' } } }), reply(200, { sections: { a: { state: 'stale', reason: 'reader-was-idle' } } }), reply(200, { nowCT: 'x', sections: { a: { state: 'ok' } } })], waits = [];
  const woke = await readSummary('view=watch', { fetch: async () => seq.shift(), wait: async ms => { waits.push(ms); } });
  assert.deepEqual([woke.ok, waits, seq.length, /waking up/.test(woke.text)], [true, [1000, 4000, 4000], 0, false]);
  const still = await readSummary('view=watch', { fetch: async () => reply(200, { nowCT: 'x', sections: { a: { state: 'warming' } } }), wait: async () => {} }); assert.match(still.text, /still waking up: say so/);
  const down = await readSummary('view=watch', { fetch: async () => { throw new Error('ECONNREFUSED'); } }); assert.deepEqual([down.ok, /probably not running; Kevin starts it/.test(down.text)], [false, true]);
  const gone = await readSummary('market=rithmic%7CCME%3AMNQZ6', { fetch: async () => reply(404, { error: 'market-not-watched', reason: 'market-not-watched' }) }); assert.match(gone.text, /refused this read \(404, market-not-watched\).*desk_markets lists/);
});

test('end to end: Claude\'s connector, as its own program, reads a real hub on this PC and nothing else', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-wingman-hub-')), port = 20000 + Math.floor(Math.random() * 20000);
  await mkdir(join(runtime, 'desk'), { recursive: true }); await writeFile(join(runtime, 'desk', 'kevin-rules.md'), RULES_TEXT);
  const env = { ...process.env, TRADEDESK_PORT: String(port), TRADEDESK_DESK_RUNTIME: runtime, TRADEDESK_DESK_AUTOCONNECT: '0', TRADEDESK_DAY_KEYFRAMES: '0' };
  const hub = spawn(process.execPath, ['server/hub.mjs'], { cwd: repo, env, stdio: ['ignore', 'pipe', 'pipe'] }), hubExit = new Promise(r => hub.once('exit', r));
  let hubOut = ''; hub.stdout.on('data', d => { hubOut += d; });
  const base = 'http://127.0.0.1:' + port; let up = false;
  for (let i = 0; i < 300 && !up; i++) { try { up = (await fetch(base + '/api/health')).ok; } catch { await pause(100); } }
  const mcp = spawn(process.execPath, ['scripts/desk/wingman-mcp.mjs'], { cwd: repo, env, stdio: ['pipe', 'pipe', 'pipe'] }), mcpExit = new Promise(r => mcp.once('exit', r));
  try {
    assert.equal(up, true, 'the scratch hub started');
    const waiting = new Map(); let buffer = '';
    mcp.stdout.on('data', d => { buffer += d; let i; while ((i = buffer.indexOf('\n')) >= 0) { const m = JSON.parse(buffer.slice(0, i)); buffer = buffer.slice(i + 1); waiting.get(m.id)?.(m); waiting.delete(m.id); } });
    let id = 0; const ask = (method, params) => new Promise(res => { const n = ++id; waiting.set(n, res); mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: n, method, params }) + '\n'); });
    const init = await ask('initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'test', version: '0' } }); assert.equal(init.result.protocolVersion, '2024-11-05');
    mcp.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const text = async (name, args = {}) => { const r = await ask('tools/call', { name, arguments: args }); return [r.result.isError, r.result.content[0].text]; };
    const [e1, size] = await text('share_size', { entry: 100, stop: 99.5 }); assert.equal(e1, false); const sized = JSON.parse(size.slice(size.indexOf('\n') + 1));
    assert.deepEqual([sized.readOnly, sized.view, sized.sections.shareSize.data.shares, sized.sections.shareSize.data.capApplies], [true, 'size', 250, true]);
    const [e2, rules] = await text('desk_rules'); assert.equal(e2, false); assert.ok(rules.includes('- Risk per trade: $250.') && !rules.includes('123456789'));
    const [e3, markets] = await text('desk_markets'); assert.equal(e3, false); assert.ok(markets.includes('"markets":[]') && markets.includes('"deskViews"')); assert.match(markets, /^TradeDesk summary, read \w{3} \d{4}-\d\d-\d\d \d+:\d\d:\d\d [AP]M CT\. Read-only\. The times inside this reply are UTC .*convert them to Central time/);
    const [e4, missing] = await text('desk_market', { market: 'rithmic|CME:MNQZ6' }); assert.equal(e4, true); assert.match(missing, /market-not-watched/);
    await pause(1500); // the summary allows two reads a second
    const [e5, watch] = await text('desk_watch_panels'); assert.equal(e5, false); assert.match(watch, /"regime":\{"state":"unavailable","reason":"schwab-not-answering"/); assert.match(watch, /Schwab is not connected/);
    assert.equal(/\[snapshot\]/.test(hubOut), false, 'a good read logs nothing');
  } finally {
    mcp.stdin.end(); await Promise.race([mcpExit, pause(5000)]); mcp.kill();
    const token = await readFile(join(runtime, 'desk', 'control.token'), 'utf8').catch(() => '');
    await fetch(base + '/api/desk/shutdown', { method: 'POST', headers: { 'x-tradedesk-token': token } }).catch(() => {}); await Promise.race([hubExit, pause(20000)]); hub.kill();
    await rm(runtime, { recursive: true, force: true });
  }
});

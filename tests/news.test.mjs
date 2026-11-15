// News panel: the headline rules (src/core/news.mjs) and the reader (server/desk/news.mjs), against the real replies saved
// on 2026-11-13 at 1:54 PM CT (tests/fixtures/news, each cut to its first few items).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BROAD_FUNDS, NEWS_FEEDS, activeFeeds, cashtags, namesMine, exchangeTickers, feedText, mergeNews, newsStore, parseFeed, pruneNews, stories, titleKey, urlKey } from '../src/core/news.mjs';
import { NewsReader } from '../server/desk/news.mjs';

const fx = id => readFileSync(new URL('./fixtures/news/' + id + (id === 'stn' ? '.json' : '.xml'), import.meta.url), 'utf8');
const BODY = Object.fromEntries(NEWS_FEEDS.map(f => [f.id, fx(f.id)])), SAMPLED = Date.parse('2026-11-13T19:54:19Z');
const feed = id => parseFeed(id, BODY[id]);

test('the six feeds, and text out of a feed', () => {
  assert.deepEqual(NEWS_FEEDS.map(f => f.id), ['stn', 'stocktitan', 'seekingalpha', 'benzinga', 'prnewswire', 'financialjuice']);
  assert.equal(feedText('<![CDATA[<p>A &amp; B&nbsp;said &#8220;hi&#8221; &#xA9;</p>]]>'), 'A & B said “hi” ©');
  assert.equal(feedText('Tom &amp;amp; Jerry &lt;b&gt;x&lt;/b&gt;'), 'Tom & Jerry x', 'twice-encoded text');
});

test('tickers only where the text names them', () => {
  assert.deepEqual(exchangeTickers('Acme Corp (NASDAQ: ACME) and Beta (NYSE American: BTA; TSX: BT) with Nasdaq:GAMA'), ['ACME', 'BTA', 'GAMA']);
  assert.deepEqual(exchangeTickers('Apple and Microsoft rallied'), [], 'never from a company name');
  assert.deepEqual(cashtags('Watching $META and $AMD after $5 move'), ['META', 'AMD']);
});

test('each feed reads as headlines with time, link, tickers and source', () => {
  const stn = feed('stn');
  assert.deepEqual(stn[0], { feed: 'stn', name: 'Benzinga', title: 'Cerebras Stock Jumps on Q3 Cloud Revenue Up 265%, Raised Outlook (CORRECTED)', url: 'https://www.benzinga.com/markets/earnings/26/11/63224006/cerebras-stock-jumps-on-q3-cloud-revenue-up-265-despite-missed-guidance', at: Date.parse('2026-11-13T19:52:55Z'), tickers: ['CBRS'], press: false, macro: false });
  assert.deepEqual([stn[1].name, stn[1].tickers], ['Stock Trader Network', ['HOOD', 'COIN', 'DKNG', 'FLUT']]);
  assert.equal(JSON.parse(BODY.stn).items.filter(x => x.xUsername).length, 3); assert.equal(stn.length, 22); assert.equal(stn.some(x => / on X$/.test(x.name) || x.title.startsWith('$DKNG Meta Employees')), false, 'the feed\'s X posts are left out (Kevin, 2026-11-15)');
  assert.deepEqual([stn[2].name, stn[2].tickers], ['CNBC', []], 'the feed\'s "MKT" placeholder is not a stock');
  const st = feed('stocktitan')[0];
  assert.deepEqual([st.title, st.tickers, st.press, st.at], ['U.S. Export-Import Bank Features NioCorp\'s Elk Creek Critical Minerals Project in EXIM\'s Factory Floor Fridays Initiative', ['NB'], true, Date.parse('2026-11-13T19:15:00Z')]);
  assert.deepEqual(feed('seekingalpha').slice(0, 2).map(x => [x.tickers, x.at]), [[['AZN'], Date.parse('2026-11-13T14:51:26-05:00')], [['RMIX'], Date.parse('2026-11-13T14:46:05-05:00')]]);
  assert.deepEqual(feed('benzinga').map(x => x.tickers), [['CBRS'], ['KLAR'], ['AMD', 'AMDL'], ['NVDA', 'AMD', 'DELL']], 'the tickers the story marks in its first lines');
  const pr = feed('prnewswire'); assert.equal(pr.every(x => x.press), true); assert.deepEqual(pr[0].tickers, []);
  const fj = feed('financialjuice')[0]; assert.deepEqual([fj.title, fj.tickers, fj.macro], ['Meta is testing a new prediction-market app with employees - WSJ. $META', ['META'], true]);
});

test('a reply that is not the feed reads as nothing, not as an empty feed', () => {
  assert.equal(parseFeed('stn', '<html>Rate limited</html>'), null); assert.equal(parseFeed('stn', '{"error":"x"}'), null);
  assert.equal(parseFeed('stocktitan', '<html>Access Denied</html>'), null); assert.equal(parseFeed('unknown', BODY.stocktitan), null);
  assert.deepEqual(parseFeed('stocktitan', '<rss version="2.0"><channel></channel></rss>'), []);
});

test('the same story from several feeds is one line: earliest time, every source, tickers together', () => {
  assert.equal(urlKey('https://www.Benzinga.com/a/b/?utm_source=x#top'), 'benzinga.com/a/b'); assert.equal(titleKey('Short one'), '', 'a short headline is not matched by its words');
  assert.equal(titleKey('*BOFA ECONOMISTS ADD THIRD RATE HIKE TO FED VIEW BY MARCH 2027'), titleKey('BofA economists add third rate hike to Fed view by March 2027.'));
  const store = newsStore(); let total = 0;
  for (const f of NEWS_FEEDS) { const items = feed(f.id); total += items.length; mergeNews(store, items, SAMPLED, false); }
  const all = stories(store), merged = all.filter(s => s.sources.length > 1);
  assert.equal(total, 55); assert.equal(all.length, 53); assert.equal(all[0].at >= all[1].at, true, 'newest first');
  assert.deepEqual(merged.map(s => [s.sources, s.tickers, s.press]), [[['Stock Titan', 'PR Newswire'], ['CNC'], true]]);
  const cbrs = all.find(s => s.tickers[0] === 'CBRS'); assert.deepEqual([cbrs.sources, cbrs.feeds], [['Benzinga'], ['stn', 'benzinga']], 'Benzinga direct and through Stock Trader Network: one line, one source name');
  assert.equal(mergeNews(store, feed('stn'), SAMPLED + 60e3, true).length, 0, 'asked again: nothing is new');
  pruneNews(store, Date.parse('2026-11-13T19:50:00Z')); assert.equal(stories(store).every(s => s.at >= Date.parse('2026-11-13T19:50:00Z')), true);
});

// ---- The reader, with the network replaced by the saved replies -----------------------------------------------------
function world({ symbols = [], instruments = [], routes = {}, newsOn = ['benzinga', 'financialjuice'] } = {}) {
  const calls = [], clock = { now: SAMPLED }, logs = [], table = { ...Object.fromEntries(NEWS_FEEDS.map(f => [f.url, { body: BODY[f.id], etag: f.id === 'stn' ? 'W/"1"' : '' }])), ...routes };
  const fetch = async (url, opts) => {
    calls.push({ url, agent: opts.headers['user-agent'], etag: opts.headers['if-none-match'] || '' }); const r = table[url];
    if (typeof r === 'number') return { ok: r >= 200 && r < 300, status: r, text: async () => '', headers: { get: () => null } };
    return { ok: true, status: 200, text: async () => r.body, headers: { get: k => (k === 'etag' ? r.etag || null : null) } };
  };
  const reader = new NewsReader({ settings: () => ({ symbols, newsOn }), instruments: () => instruments, fetch, now: () => clock.now, log: t => logs.push(t) });
  const readAll = async () => { for (const f of NEWS_FEEDS) await reader.read(f, clock.now); };
  return { reader, calls, clock, logs, table, readAll, url: id => NEWS_FEEDS.find(f => f.id === id).url };
}

test('the first read fills the panel; Kevin\'s stocks are his desk stocks and typed tickers; wire releases that name no stock stay out of "All"', async () => {
  const w = world({ symbols: ['CNC'], instruments: [{ id: 'schwab|US:CBRS' }, { id: 'rithmic|CME:ESZ6' }] });
  await w.readAll(); const s = w.reader.snapshot();
  assert.deepEqual(w.calls.map(c => c.agent), Array(6).fill('TradeDesk personal desk')); assert.deepEqual(s.mine, ['CBRS', 'CNC']);
  assert.deepEqual(s.sources.map(x => [x.id, x.state, x.items]), [['stn', 'ok', 22], ['stocktitan', 'ok', 8], ['seekingalpha', 'ok', 7], ['benzinga', 'ok', 4], ['prnewswire', 'ok', 5], ['financialjuice', 'ok', 9]]);
  assert.deepEqual(s.mineItems.map(x => [x.tickers[0], x.press, x.live, x.mine]), [['CBRS', false, false, true], ['CNC', true, false, true]]);
  assert.equal(s.total, 53); assert.equal(s.macro.length, 9); assert.equal(s.items.some(x => x.title.startsWith('HNTB named')), false); assert.equal(s.items.some(x => x.tickers[0] === 'CNC'), true);
  assert.equal(s.sources.every(x => x.delay.n === 0), true, 'headlines already there when the desk looked are not timed');
});

test('a headline that appears later is new and timed; an unchanged feed is not read twice', async () => {
  const w = world({ symbols: ['ZZZT'] }); await w.readAll();
  const j = JSON.parse(BODY.stn); j.items.unshift({ title: 'Test Co wins contract', url: 'https://example.com/zzzt-contract', source: 'Benzinga', publishedAt: '2026-11-13T19:55:00.000Z', ticker: 'ZZZT' });
  w.table[w.url('stn')] = { body: JSON.stringify(j), etag: 'W/"2"' }; w.clock.now = Date.parse('2026-11-13T19:55:45Z');
  await w.reader.read(NEWS_FEEDS[0], w.clock.now);
  assert.equal(w.calls.at(-1).etag, 'W/"1"', 'the feed is asked whether it changed');
  const s = w.reader.snapshot(); assert.deepEqual([s.mineItems[0].title, s.mineItems[0].live, s.mineItems[0].seen - s.mineItems[0].at], ['Test Co wins contract', true, 45e3]); assert.deepEqual(s.sources[0].delay, { n: 1, median: 45, p90: 45, max: 45 });
  w.table[w.url('stn')] = 304; w.clock.now += 60e3; await w.reader.read(NEWS_FEEDS[0], w.clock.now);
  assert.equal(w.reader.snapshot().sources[0].state, 'ok'); assert.equal(w.reader.snapshot().total, s.total);
});

test('a feed that refuses is left alone for 10 minutes; one that sends something else is marked; the others carry on', async () => {
  const w = world(); w.table[w.url('benzinga')] = 403; w.table[w.url('stocktitan')] = { body: '<html>Access Denied</html>' };
  await w.readAll(); const s = w.reader.snapshot(), by = Object.fromEntries(s.sources.map(x => [x.id, x]));
  assert.equal(by.benzinga.state, 'blocked'); assert.match(by.benzinga.note, /left alone for 10 minutes/); assert.equal(w.reader.src.benzinga.tryAt, w.clock.now + 10 * 60e3);
  assert.equal(by.stocktitan.state, 'error'); assert.match(by.stocktitan.note, /not the feed/); assert.equal(by.stn.state, 'ok'); assert.equal(s.items.length > 20, true);
  w.clock.now += 5 * 60e3; assert.equal(w.reader.snapshot().sources.find(x => x.id === 'stn').state, 'stale', 'no answer for five minutes');
});

test('market news tagged only with an index fund is not "about one of Kevin\'s stocks"', async () => {
  const mine = new Set(['SPY', 'QQQ', 'NVDA']);
  assert.equal(namesMine({ tickers: ['SPY', 'QQQ'] }, mine), false); assert.equal(namesMine({ tickers: ['NVDA', 'SPY'] }, mine), true); assert.equal(namesMine({ tickers: ['AMD'] }, mine), false); assert.ok(BROAD_FUNDS.includes('QQQ'));
  const w = world({ instruments: [{ id: 'schwab|US:SPY' }, { id: 'schwab|US:QQQ' }, { id: 'schwab|US:SPCX' }] }); await w.readAll(); const s = w.reader.snapshot();
  assert.deepEqual(s.mine, ['SPY', 'QQQ', 'SPCX']); assert.deepEqual(s.mineItems.map(x => x.tickers), [['SPCX']], 'the SPY, QQQ market headline stays under All');
  assert.equal(s.items.some(x => x.tickers.join() === 'SPY,QQQ' && !x.mine), true);
});

test('feeds with an open terms question stay off until Kevin switches them on', async () => {
  assert.deepEqual(activeFeeds(NEWS_FEEDS).map(f => f.id), ['stn', 'stocktitan', 'seekingalpha', 'prnewswire']); assert.deepEqual(activeFeeds(NEWS_FEEDS, ['financialjuice']).map(f => f.id), ['stn', 'stocktitan', 'seekingalpha', 'prnewswire', 'financialjuice']);
  const w = world({ newsOn: [] }), client = { send() {} };
  w.reader.add(client); for (let i = 0; i < 8; i++) { await new Promise(r => setTimeout(r, 10)); w.clock.now += 15e3; await w.reader.tick(); } w.reader.remove(client);
  assert.deepEqual([...new Set(w.calls.map(c => c.url))].sort(), ['stn', 'stocktitan', 'seekingalpha', 'prnewswire'].map(w.url).sort(), 'the two are never asked');
  const s = w.reader.snapshot(), by = Object.fromEntries(s.sources.map(x => [x.id, x]));
  assert.equal(by.benzinga.state, 'off'); assert.match(by.benzinga.note, /terms of use could not be read/); assert.equal(by.financialjuice.state, 'off'); assert.match(by.financialjuice.note, /written permission/);
  assert.equal(s.macro.length, 0); assert.deepEqual(s.settings, { symbols: [], contactSet: false, newsOn: [], calendarWarn: 5 });
});

test('one feed at a time, spread across the minute, only while a window watches', async () => {
  const w = world(), sent = [], client = { send: m => sent.push(m) };
  const first = w.reader.add(client); assert.equal(first.sources.every(x => x.state === 'starting'), true);
  await new Promise(r => setTimeout(r, 30)); assert.deepEqual(w.calls.map(c => c.url), [w.url('stn')], 'only the first feed at the start');
  w.clock.now += 10e3; await w.reader.tick(); await new Promise(r => setTimeout(r, 30)); assert.deepEqual(w.calls.map(c => c.url), [w.url('stn'), w.url('stocktitan')]);
  assert.equal(sent.at(-1).t, 'news'); w.reader.remove(client); assert.equal(w.reader.timer, null);
});

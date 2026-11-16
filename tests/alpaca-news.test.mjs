// Alpaca's live headlines (Kevin, 2026-11-15): the rule that reads them (src/core/news.mjs), the reader taking them in
// (server/desk/news.mjs) and the connection (server/desk/alpaca-news.mjs), with the network replaced by a pretend one.
// The sample (tests/fixtures/news/alpaca.json) is made up in the shape of a real reply sampled on 2026-11-15: Alpaca's
// terms do not let its real headlines be passed on, so none is kept here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ALPACA_FEED, NEWS_FEEDS, alpacaItems, mergeNews, newsStore, stories } from '../src/core/news.mjs';
import { NewsReader } from '../server/desk/news.mjs';
import { ALPACA_LATEST, ALPACA_STREAM, AlpacaNews, alpacaKeys } from '../server/desk/alpaca-news.mjs';

const SAMPLE = JSON.parse(readFileSync(new URL('./fixtures/news/alpaca.json', import.meta.url), 'utf8')), SAMPLED = Date.parse('2026-11-13T19:54:19Z');
const settle = () => new Promise(r => setTimeout(r, 5));

test('an Alpaca headline reads as headline, link, time, tickers and "publisher via Alpaca"; it makes no sound of its own', () => {
  const items = alpacaItems(SAMPLE.news);
  assert.equal(items.length, 3, 'the one with no link is not kept');
  assert.deepEqual(items.map(x => [x.feed, x.name, x.tickers, x.press, x.macro]), [['alpaca', 'fiscal.ai via Alpaca', ['ZZZT'], false, false], ['alpaca', 'fiscal.ai via Alpaca', ['YYYT'], false, false], ['alpaca', 'Benzinga via Alpaca', ['NVDA', 'AMD'], false, false]]);
  assert.equal(items[2].title, 'Sample Chip Maker Faces Earnings as Options Signal a Big Move & More'); assert.equal(items[0].at, Date.parse('2026-11-13T19:54:05Z'));
  assert.deepEqual(Object.keys(items[0]).sort(), ['at', 'feed', 'key', 'macro', 'name', 'press', 'tickers', 'title', 'url'], 'never the story text, summary or pictures');
  assert.deepEqual(alpacaItems(null), []); assert.deepEqual(alpacaItems([{ headline: 'x', url: 'javascript:alert(1)', created_at: '2026-11-13T19:54:05Z' }]), [], 'only a web link is kept');
});

test('two stories whose links differ only after the "?" stay two lines; the same Benzinga story from another feed is one line', () => {
  const items = alpacaItems(SAMPLE.news), store = newsStore();
  assert.deepEqual([items[0].key, items[1].key, items[2].key], ['streetinsider.com/newsfile?before_id=900000004', 'streetinsider.com/newsfile?before_id=900000003', undefined], 'the tracking tail is dropped, the story number kept');
  assert.equal(mergeNews(store, items, SAMPLED, true).length, 3);
  const same = { feed: 'stn', name: 'Benzinga', title: 'Sample Chip Maker Faces Earnings', url: 'https://www.benzinga.com/markets/equities/26/11/900000002/sample-chip-maker-faces-earnings?utm_source=x', at: Date.parse('2026-11-13T19:52:30Z'), tickers: ['NVDA'], press: false, macro: false };
  assert.equal(mergeNews(store, [same], SAMPLED + 40e3, true).length, 0, 'not a new story');
  const all = stories(store), nvda = all.find(s => s.tickers.includes('NVDA'));
  assert.equal(all.length, 3); assert.deepEqual([nvda.sources, nvda.feeds, nvda.seen], [['Benzinga via Alpaca', 'Benzinga'], ['alpaca', 'stn'], SAMPLED], 'both sources named; first seen through Alpaca');
});

test('the keys file is read either way round and never guessed', () => {
  assert.deepEqual(alpacaKeys('ALPACA_KEY=PKABC\nALPACA_SECRET=s3cr3t\n'), { key: 'PKABC', secret: 's3cr3t' });
  assert.deepEqual(alpacaKeys('ALPACA_KEY = "s3cr3t"\r\nALPACA_SECRET = PKABC\r\n'), { key: 'PKABC', secret: 's3cr3t' }, 'pasted the other way round');
  assert.equal(alpacaKeys('ALPACA_KEY=\nALPACA_SECRET=\n'), null); assert.equal(alpacaKeys('ALPACA_KEY=PKABC\n'), null); assert.equal(alpacaKeys(''), null);
});

function reader(opts = {}) {
  const clock = { now: SAMPLED }, logs = [];
  const r = new NewsReader({ settings: () => ({ symbols: ['ZZZT'] }), instruments: () => [], stream: ALPACA_FEED, fetch: async () => { throw new Error('no network in this test'); }, now: () => clock.now, log: t => logs.push(t), ...opts });
  return { r, clock, logs };
}

test('the reader takes live headlines with no window watching; a live one is timed, a fill is not', () => {
  const { r, clock } = reader();
  assert.deepEqual(r.snapshot().sources.map(x => x.id), [...NEWS_FEEDS.map(f => f.id), 'alpaca']); assert.equal(r.snapshot().sources.at(-1).state, 'starting');
  r.streamState('ok'); assert.equal(r.ingest(SAMPLE.news.slice(1), false), 2, 'the fill after connecting: two new');
  clock.now = Date.parse('2026-11-13T19:54:08Z'); assert.equal(r.ingest([SAMPLE.news[0]], true), 1); assert.equal(r.ingest([SAMPLE.news[0]], true), 0, 'sent twice: not new');
  const s = r.snapshot(), a = s.sources.at(-1);
  assert.deepEqual([a.id, a.name, a.live, a.state, a.items, a.delay.n, a.delay.median], ['alpaca', 'Alpaca (live)', true, 'ok', 2, 1, 3], 'one headline timed: 3 s after it was published');
  assert.deepEqual(s.mineItems.map(x => [x.tickers, x.live, x.press, x.sources]), [[['ZZZT'], true, false, ['fiscal.ai via Alpaca']]]);
  assert.equal(s.total, 3); assert.equal(r.timer, null, 'no window watches: the asked feeds stay unasked');
  assert.equal(new NewsReader({ settings: () => ({}) }).snapshot().sources.length, 6, 'a desk without the live source has the six feeds only');
});

test('the live source says why it is not working; a connection silent for 7 minutes is "stale"', () => {
  const { r, clock } = reader();
  r.streamState('off', 'Off: no Alpaca keys.'); assert.deepEqual([r.snapshot().sources.at(-1).state, r.snapshot().sources.at(-1).note], ['off', 'Off: no Alpaca keys.']);
  r.streamState('error', 'Alpaca refused the keys'); assert.equal(r.snapshot().sources.at(-1).state, 'error');
  r.streamState('ok'); clock.now += 6 * 60e3; assert.equal(r.snapshot().sources.at(-1).state, 'ok'); clock.now += 2 * 60e3; assert.equal(r.snapshot().sources.at(-1).state, 'stale');
  r.streamState('ok'); assert.equal(r.snapshot().sources.at(-1).state, 'ok', 'a good check clears it');
});

// ---- The connection, with a pretend socket, clock and timers -----------------------------------------------------------
function world({ keys = { key: 'PKTEST', secret: 'sec' }, latest = () => ({ news: [] }) } = {}) {
  const w = { sockets: [], timers: [], items: [], states: [], logs: [], calls: [], clock: { now: SAMPLED }, keys, latest, fresh: 0 };
  class Socket { constructor(url) { this.url = url; this.sent = []; this.closed = false; w.sockets.push(this); } send(t) { this.sent.push(JSON.parse(t)); } close() { this.closed = true; } say(...m) { this.onmessage({ data: JSON.stringify(m) }); } }
  w.news = new AlpacaNews({
    keys: async () => w.keys, onItems: (list, live) => { w.items.push({ list, live }); return w.fresh; }, onState: (state, note) => w.states.push([state, note]),
    WebSocket: Socket, now: () => w.clock.now, log: t => w.logs.push(t),
    fetch: async (url, o) => { w.calls.push({ url, headers: o.headers }); const body = w.latest(); return typeof body === 'number' ? { ok: false, status: body } : { ok: true, status: 200, json: async () => body }; },
    setTimer: (fn, ms) => { const t = { fn, ms, on: true }; w.timers.push(t); return t; }, clearTimer: t => { if (t) t.on = false; },
  });
  w.fire = async ms => { const t = w.timers.find(x => x.on && x.ms === ms); assert.ok(t, 'a timer of ' + ms + ' ms is waiting'); t.on = false; t.fn(); await settle(); };
  w.signIn = async () => { const s = w.sockets.at(-1); s.say({ T: 'success', msg: 'connected' }); s.say({ T: 'success', msg: 'authenticated' }); s.say({ T: 'subscription', news: ['*'] }); await settle(); return s; };
  return w;
}

test('it connects, signs in with the keys, asks for every headline, fills from the latest, then passes headlines on as they come', async () => {
  const w = world({ latest: () => SAMPLE }); w.news.start(); await settle();
  const s = w.sockets[0]; assert.equal(s.url, ALPACA_STREAM); assert.deepEqual(w.states.at(-1), ['starting', '']);
  s.say({ T: 'success', msg: 'connected' }); assert.deepEqual(s.sent, [{ action: 'auth', key: 'PKTEST', secret: 'sec' }]);
  s.say({ T: 'success', msg: 'authenticated' }); assert.deepEqual(s.sent[1], { action: 'subscribe', news: ['*'] });
  s.say({ T: 'subscription', news: ['*'] }); await settle();
  assert.deepEqual(w.states.at(-1), ['ok', '']); assert.deepEqual(w.calls.map(c => [c.url, c.headers['APCA-API-KEY-ID'], c.headers['APCA-API-SECRET-KEY']]), [[ALPACA_LATEST, 'PKTEST', 'sec']]);
  assert.deepEqual(w.items.map(x => [x.list.length, x.live]), [[4, false]], 'the fill is not "live"');
  s.say({ T: 'n', id: 1, headline: 'One' }, { T: 'n', id: 2, headline: 'Two' }); assert.deepEqual([w.items.at(-1).list.map(x => x.id), w.items.at(-1).live], [[1, 2], true]);
  assert.equal(w.logs.some(t => /PKTEST|sec\b/.test(t)), false, 'the keys are never logged'); assert.ok(w.logs.includes('[news] Alpaca live headlines connected'));
  w.news.stop(); assert.equal(s.closed, true); assert.equal(w.timers.some(t => t.on), false, 'stopped: nothing left waiting');
});

test('a lost connection is tried again after 5 s, then 10 s; refused keys wait 10 minutes; no keys is "off" and looked for again each minute', async () => {
  const w = world(); w.news.start(); await settle(); await w.signIn();
  w.sockets[0].onclose(); assert.equal(w.states.at(-1)[0], 'error'); assert.match(w.states.at(-1)[1], /connecting again/);
  await w.fire(5000); assert.equal(w.sockets.length, 2); w.sockets[1].onclose(); await w.fire(10000); assert.equal(w.sockets.length, 3);
  w.sockets[2].say({ T: 'success', msg: 'connected' }); w.sockets[2].say({ T: 'error', code: 402, msg: 'auth failed' });
  assert.match(w.states.at(-1)[1], /^Alpaca refused the keys; trying again in 10 minutes$/); assert.equal(w.sockets[2].closed, true);
  w.keys = null; await w.fire(600e3); assert.equal(w.sockets.length, 3, 'no keys: no connection'); assert.equal(w.states.at(-1)[0], 'off'); assert.match(w.states.at(-1)[1], /\.env\.alpaca/);
  w.keys = { key: 'PKNEW', secret: 'new' }; await w.fire(60e3); assert.equal(w.sockets.length, 4); w.sockets[3].say({ T: 'success', msg: 'connected' });
  assert.deepEqual(w.sockets[3].sent, [{ action: 'auth', key: 'PKNEW', secret: 'new' }], 'new keys are picked up without a restart');
  w.news.stop();
});

test('every two minutes the latest headlines are asked again; one the connection never sent means a new connection', async () => {
  const w = world({ latest: () => SAMPLE }); w.news.start(); await settle(); await w.signIn();
  w.clock.now += 120e3; await w.fire(120e3); assert.equal(w.calls.length, 2); assert.equal(w.sockets.length, 1, 'nothing missed: the connection stays');
  w.fresh = 1; w.clock.now += 120e3; await w.fire(120e3);
  assert.ok(w.logs.some(t => /missed 1 headline/.test(t))); assert.equal(w.sockets.length, 2, 'a new connection is opened'); assert.equal(w.sockets[0].closed, true);
  await w.signIn(); w.clock.now += 120e3; await w.fire(120e3); assert.equal(w.sockets.length, 2, 'not again within 10 minutes');
  w.clock.now = Date.parse('2026-11-13T19:54:20Z'); w.fresh = 0; w.latest = () => SAMPLE; await w.fire(120e3);
  assert.deepEqual(w.items.at(-1).list.map(x => x.id), [900000003, 900000002, 900000001], 'a headline under 30 s old may still be on its way: not counted as missed');
  w.latest = () => 500; await w.fire(120e3); assert.ok(w.logs.some(t => /latest headlines not read: http 500/.test(t))); assert.equal(w.states.at(-1)[0], 'ok', 'a failed check alone does not mark the source');
  w.news.stop();
});

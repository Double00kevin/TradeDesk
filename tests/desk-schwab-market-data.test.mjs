// Schwab market-data capabilities added November 3, 2026 (Kevin: fully use the Schwab market-data APIs): every quote node and company
// fundamentals, CUSIP lookup, streamed screeners and an option's level 2 book. Field names follow docs/SCHWAB_TRADER_API_REFERENCE.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom, FakeElement } from './helpers/fake-dom.mjs';
import { MemoryCredStore } from '../server/desk/credstore.mjs';
import { anchorChain } from '../src/core/gex.mjs';
import { SchwabApi, SchwabSource, chainSummary, normaliseChain, normaliseDetails, normaliseMovers, quoteOnlySymbol, historyFrequency, screenerKey, screenerRecord } from '../server/desk/schwab.mjs';

const source = () => {
  const s = new SchwabSource({ store: new MemoryCredStore(), fetch: async () => { throw Error('no network in this test'); }, WebSocketImpl: null, log: () => {} });
  const stream = { subs: [], unsubs: [], subscribe(service, key, fields) { this.subs.push([service, key, fields]); }, unsubscribe(service, key) { this.unsubs.push([service, key]); }, subscribeMany() {}, unsubscribeMany() {}, close() {} };
  s.stream = stream;
  return { s, stream };
};

test('quote details: every node Schwab sends, plain values only; the ETF indicative value; company fundamentals by symbol', () => {
  const d = normaliseDetails('SPY', {
    SPY: { assetMainType: 'EQUITY', assetSubType: 'ETF', quoteType: 'NBBO', realtime: true,
      quote: { '52WeekHigh': 780.5, lastPrice: 755.48, nested: { no: 1 }, bad: NaN },
      reference: { description: 'SPDR S&P 500', isShortable: true, htbRate: 0, exchange: '' },
      regular: { regularMarketLastPrice: 755.1, regularMarketTradeTime: 1793731200000 },
      extended: { lastPrice: 755.9, totalVolume: 1200 },
      fundamental: { divYield: 1.2, eps: 0 } },
    '$SPY.IV': { quote: { lastPrice: 755.55 } },
  }, { instruments: [{ symbol: 'QQQ', fundamental: { peRatio: 9 } }, { symbol: 'SPY', fundamental: { peRatio: 25.4, pbRatio: 1.5, dividendDate: '2026-12-19' } }] });
  assert.deepEqual(d, { symbol: 'SPY', assetMainType: 'EQUITY', assetSubType: 'ETF', quoteType: 'NBBO', realtime: true,
    reference: { description: 'SPDR S&P 500', isShortable: true, htbRate: 0 }, quote: { '52WeekHigh': 780.5, lastPrice: 755.48 },
    regular: { regularMarketLastPrice: 755.1, regularMarketTradeTime: 1793731200000 }, extended: { lastPrice: 755.9, totalVolume: 1200 },
    fundamental: { divYield: 1.2, eps: 0 }, company: { peRatio: 25.4, pbRatio: 1.5, dividendDate: '2026-12-19' }, indicative: { lastPrice: 755.55 } });
  // An index: no fundamentals, no indicative value, and nothing invented.
  const ix = normaliseDetails('$SPX', { $SPX: { assetMainType: 'INDEX', quote: { lastPrice: 7577 } } }, null);
  assert.deepEqual([ix.fundamental, ix.company, ix.extended, ix.indicative], [{}, {}, {}, null]);
});

test('details: fundamentals failing leaves that node empty; the quote failing is the error', async () => {
  const { s } = source();
  s.api = { quoteDetails: async sym => ({ [sym]: { assetMainType: 'EQUITY', quote: { lastPrice: 1 } } }), instrumentFundamental: async () => { throw Error('http-400'); } };
  assert.deepEqual((await s.details('META')).company, {});
  s.api.quoteDetails = async () => { throw Error('http-500'); };
  await assert.rejects(s.details('META'), /http-500/);
});

test('search: nine characters with a digit look up a CUSIP; a ticker and a name search as before', async () => {
  const { s } = source(), calls = [], lines = [];
  s.onLine(l => lines.push(l));
  // GET /instruments/{cusip} answers one object in the docs (§10.6).
  s.api = { instrumentByCusip: async c => { calls.push(['cusip', c]); if (c === '000000000') throw Error('http-404'); return { cusip: c, symbol: 'SPY', description: 'SPDR', assetType: 'ETF' }; },
    search: async (t, p = 'desc-regex') => { calls.push([p, t]); return { instruments: p === 'symbol-regex' ? [{ symbol: 'SPYD', description: 'SPDR Dividend', assetType: 'ETF' }, { symbol: 'SPY', description: 'SPDR', assetType: 'ETF' }] : [{ symbol: 'SGP', description: 'SPYGLASS PHARMA', assetType: 'EQUITY' }, { symbol: 'SPY', description: 'SPY', assetType: 'ETF' }] }; } };
  const search = async term => { lines.length = 0; s.send({ op: 'search', id: 1, terms: [{ term }] }); await new Promise(r => setTimeout(r, 5)); return lines.find(l => l[0] === 'SR'); };
  assert.ok(JSON.stringify((await search('78462F103'))[4]).includes('"SPY"'), 'the row the CUSIP found');
  assert.deepEqual(calls.splice(0), [['cusip', '78462F103']]);
  // A ticker: both searches, the exact ticker first, each symbol once.
  const sr = await search('SPY');
  assert.deepEqual(calls.splice(0), [['symbol-regex', 'SPY.*'], ['desc-regex', 'SPY.*']]);
  assert.deepEqual(sr[4].map(row => row.find(v => ['SPY', 'SPYD', 'SGP'].includes(v))), ['SPY', 'SPYD', 'SGP']);
  // Nine characters with a digit that are no CUSIP: a name search.
  await search('000000000'); assert.deepEqual(calls.splice(0), [['cusip', '000000000'], ['desc-regex', '000000000']]);
  // Words: a name search as before.
  await search('S&P 500 INDEX'); assert.deepEqual(calls.splice(0), [['desc-regex', 'S&P 500 INDEX']]);
  // Every search failing is a failed answer.
  s.api.search = async () => { throw Error('http-500'); };
  assert.equal((await search('SPY'))[3], 7);
});

test('screener keys: (PREFIX)_(SORTFIELD)_(FREQUENCY), the option prefixes on their own service, nothing unlisted', () => {
  assert.deepEqual(screenerKey('$SPX', 'VOLUME', 0), { service: 'SCREENER_EQUITY', key: '$SPX_VOLUME_0' });
  assert.deepEqual(screenerKey('OPTION_CALL', 'AVERAGE_PERCENT_VOLUME', 5), { service: 'SCREENER_OPTION', key: 'OPTION_CALL_AVERAGE_PERCENT_VOLUME_5' });
  assert.equal(screenerKey('$RUT', 'VOLUME', 0), null); assert.equal(screenerKey('$SPX', 'PRICE', 0), null); assert.equal(screenerKey('$SPX', 'VOLUME', 2), null);
});

test('screener record: a row as Schwab sent it on November 3; the change is a percent, the volume the symbol\'s own; a broken row and the "N/A" filler are left out', () => {
  // INTC last 60.275, up 0.305: 0.305 / (60.275 - 0.305) = 0.5086%, sent as 0.005086. totalVolume was the same on every row of this list; 811157 / 24009993 = 3.3784% is the share.
  assert.deepEqual(screenerRecord({ key: '$SPX_VOLUME_5', 1: 1793732790909, 2: 'VOLUME', 3: 5, 4: [{ symbol: 'intc', description: 'INTEL CORP', lastPrice: 60.275, netChange: 0.305, netPercentChange: 0.005086, totalVolume: 24009993, volume: 811157, trades: 6771, marketShare: 3.378414 }, { description: 'no symbol' }, { symbol: 'N/A', description: 'N/A', lastPrice: 0, netChange: 0, netPercentChange: 0, totalVolume: 0, volume: 0, trades: 0, marketShare: 0 }] }),
    { time: 1793732790909, sort: 'VOLUME', frequency: 5, rows: [{ symbol: 'INTC', description: 'INTEL CORP', last: 60.275, netChange: 0.305, change: 0.5086, volume: 811157, trades: 6771, share: 3.378414 }] });
});

test('movers REST: read by the stream\'s field names, the documented shape still reads', () => {
  assert.deepEqual(normaliseMovers({ screeners: [{ symbol: 'intc', description: 'INTEL CORP', lastPrice: 60.27, netChange: 0.3, netPercentChange: 0.0049, totalVolume: 1529164007, volume: 91181201, trades: 685725, marketShare: 5.96 }, { symbol: 'N/A' }] }),
    [{ symbol: 'INTC', description: 'INTEL CORP', last: 60.27, netChange: 0.3, change: 0.49, direction: null, volume: 91181201, trades: 685725, share: 5.96 }]);
  assert.deepEqual(normaliseMovers({ screeners: [{ symbol: 'DJI', description: 'Dow', direction: 'up', last: 100, change: 10, totalVolume: 100 }] }),
    [{ symbol: 'DJI', description: 'Dow', last: 100, netChange: null, change: 10, direction: 'up', volume: 100, trades: null, share: null }]);
});

test('details: an ETF without its indicative value in the reply asks for it by name; anything else does not', async () => {
  const { s } = source(), asked = [];
  s.api = { instrumentFundamental: async () => null, quoteDetails: async sym => { asked.push(sym); return sym === '$SPY.IV' ? { [sym]: { assetMainType: 'INDEX', quote: { lastPrice: 755.962 } } } : sym === '$QQQ.IV' ? {} : { [sym]: { assetMainType: 'EQUITY', assetSubType: sym === 'META' ? 'COE' : 'ETF', quote: { lastPrice: 1 } } }; } };
  assert.deepEqual((await s.details('SPY')).indicative, { lastPrice: 755.962 }); assert.deepEqual(asked.splice(0), ['SPY', '$SPY.IV']);
  assert.equal((await s.details('META')).indicative, null); assert.deepEqual(asked.splice(0), ['META']);
  // The second ask failing or finding nothing costs only that section.
  assert.equal((await s.details('QQQ')).indicative, null); assert.deepEqual(asked.splice(0), ['QQQ', '$QQQ.IV']);
  const quote = s.api.quoteDetails; s.api.quoteDetails = async sym => { if (sym.startsWith('$')) throw Error('http-400'); return quote(sym); };
  const d = await s.details('SPY'); assert.equal(d.indicative, null); assert.equal(d.quote.lastPrice, 1);
  // Already in the reply: no second ask.
  asked.length = 0; s.api.quoteDetails = async sym => { asked.push(sym); return { [sym]: { assetSubType: 'ETF', quote: { lastPrice: 1 } }, ['$' + sym + '.IV']: { quote: { lastPrice: 2 } } }; };
  assert.deepEqual((await s.details('SPY')).indicative, { lastPrice: 2 }); assert.deepEqual(asked, ['SPY']);
});

test('on demand: the first ask subscribes once and waits for the first record; the stream keeps it fresh; idle unsubscribes', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { s, stream } = source();
  const first = s.screener('$SPX', 'VOLUME', 0), record = (last, ts) => s.data('SCREENER_EQUITY', ts, [{ key: '$SPX_VOLUME_0', 1: ts, 2: 'VOLUME', 3: 0, 4: [{ symbol: 'SPY', lastPrice: last }] }]);
  assert.deepEqual(stream.subs, [['SCREENER_EQUITY', '$SPX_VOLUME_0', '0,1,2,3,4']]);
  record(755, 1000);
  const a = await first;
  assert.deepEqual([a.at, a.service, a.rows.map(r => r.last)], [1000, 'SCREENER_EQUITY', [755]]);
  record(756, 2000);
  const b = await s.screener('$SPX', 'VOLUME', 0);
  assert.deepEqual([b.at, b.rows[0].last, stream.subs.length], [2000, 756, 1], 'no second subscription, the newer record');
  // A record with no list says nothing about the rows; an empty list replaces them.
  s.data('SCREENER_EQUITY', 2500, [{ key: '$SPX_VOLUME_0', 1: 2500 }]);
  const noList = await s.screener('$SPX', 'VOLUME', 0); assert.deepEqual([noList.at, noList.rows[0].last], [2000, 756]);
  s.data('SCREENER_EQUITY', 2600, [{ key: '$SPX_VOLUME_0', 1: 2600, 4: [] }]);
  const emptied = await s.screener('$SPX', 'VOLUME', 0); assert.deepEqual([emptied.at, emptied.rows, emptied.snapshotTime], [2600, [], 2600]);
  s.data('SCREENER_EQUITY', 3000, [{ key: 'NOT_ASKED_FOR', 1: 3000, 4: [] }]); // ignored
  // Asked again at 50 s: the idle clock starts over; at 60 s after that it unsubscribes.
  t.mock.timers.tick(50000); await s.screener('$SPX', 'VOLUME', 0); t.mock.timers.tick(59999); assert.deepEqual(stream.unsubs, []);
  t.mock.timers.tick(1); assert.deepEqual(stream.unsubs, [['SCREENER_EQUITY', '$SPX_VOLUME_0']]); assert.equal(s.demand.size, 0);
  // Schwab sends nothing (outside its hours): the ask answers after the wait, with no rows.
  const quiet = s.screener('NYSE', 'TRADES', 1); await Promise.resolve(); t.mock.timers.tick(5000);
  const q = await quiet; assert.deepEqual([q.rows, q.at], [[], null]);
});

test('screener and option book need the stream; an invalid request and an account without level 2 are refused plainly', async () => {
  const { s } = source();
  await assert.rejects(s.screener('$SPX', 'PRICE', 0), /invalid screener request/);
  await assert.rejects(s.optionBook('SPY'), /not a Schwab option symbol/);
  s.facts.level2 = false; await assert.rejects(s.optionBook('SPY   261106C00760000'), /no level 2 permission/);
  s.facts.level2 = true; s.stream = null;
  await assert.rejects(s.optionBook('SPY   261106C00760000'), /stream is not connected/);
  await assert.rejects(s.screener('$SPX', 'VOLUME', 0), /stream is not connected/);
});

test('option book: bids highest first, asks lowest first, participants largest first', async () => {
  const { s, stream } = source(), key = 'SPY   261106C00760000';
  s.facts.level2 = true;
  const ask = s.optionBook(key);
  assert.deepEqual(stream.subs[0], ['OPTIONS_BOOK', key, '0,1,2,3']);
  s.data('OPTIONS_BOOK', 5000, [{ key, 1: 4900, 2: [{ 0: 1.2, 1: 10, 2: 1, 3: [{ 0: 'CBOE', 1: 10, 2: 7 }] }, { 0: 1.25, 1: 30, 2: 2, 3: [{ 0: 'ISE', 1: 5, 2: 8 }, { 0: 'AMEX', 1: 25, 2: 9 }] }], 3: [{ 0: 1.4, 1: 5, 2: 1, 3: [] }, { 0: 1.3, 1: 7, 2: 1, 3: [] }] }]);
  const r = await ask;
  assert.deepEqual([r.at, r.time], [5000, 4900]);
  assert.deepEqual(r.bids, [[1.25, 30, 2, [['AMEX', 25, 9], ['ISE', 5, 8]]], [1.2, 10, 1, [['CBOE', 10, 7]]]]);
  assert.deepEqual(r.asks.map(l => l[0]), [1.3, 1.4]);
  await s.stop(true); assert.equal(s.demand.size, 0);
});

test('instrument dialog: plain labels, New York times, yes and no; a node Schwab did not send is left out', async () => {
  const { doc } = installFakeDom();
  const { schwabDetails, detailLabel, detailValue } = await import('../src/desk/instrument-info.ts');
  assert.deepEqual(['peRatio', 'dividendAmount', '52WeekHigh', 'regularMarketLastPrice'].map(detailLabel), ['P/E', 'Dividend Amount', '52-week high', 'Regular Market Last Price']);
  assert.equal(detailValue('isShortable', true), 'yes'); assert.equal(detailValue('isShortable', false), 'no');
  assert.equal(detailValue('lastPrice', 755.5), '755.5');
  assert.equal(detailValue('regularMarketTradeTime', Date.parse('2026-11-03T21:00:00Z')), '11/3/2026, 16:00:00 New York');
  const el = schwabDetails({ reference: { description: 'SPDR' }, regular: {}, extended: {}, quote: {}, fundamental: {}, company: { peRatio: 25.4 }, indicative: null }, doc);
  assert.match(el.textContent, /^Company/); // no Instrument section without those fields
  assert.match(el.textContent, /Company fundamentals/); assert.doesNotMatch(el.textContent, /Regular session|Extended hours|indicative/);
  assert.match(el.textContent, /P\/E25\.4/);
  // The instrument's own facts, an empty one left out.
  const inst = schwabDetails({ assetMainType: 'EQUITY', assetSubType: 'ETF', quoteType: '', realtime: false, reference: {}, regular: {}, extended: {}, quote: {}, fundamental: {}, company: {}, indicative: { lastPrice: 755.55 } }, doc);
  assert.match(inst.textContent, /^Instrument/); assert.match(inst.textContent, /Asset Main TypeEQUITY/); assert.match(inst.textContent, /Realtimeno/); assert.doesNotMatch(inst.textContent, /Quote Type/);
  assert.match(inst.textContent, /ETF indicative valueLast Price755\.55/);
});

test('option-book choices: Schwab option symbols not yet expired, the next three expiries, the ten strikes nearest the price', async () => {
  const { optionBookChoices } = await import('../src/core/gex.mjs');
  const row = (exp, k, pc) => ({ symbol: 'SPY   ' + exp.slice(2).replace(/-/g, '') + (pc === 'CALL' ? 'C' : 'P') + String(k * 1000).padStart(8, '0'), expiration: exp, settlement: 'P', putCall: pc, strike: k });
  const contracts = []; for (const exp of ['2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-09']) for (let k = 740; k <= 770; k++) for (const pc of ['CALL', 'PUT']) contracts.push(row(exp, k, pc));
  contracts.push({ symbol: 'E1AX6 P7685', expiration: '2026-11-04', settlement: 'P', putCall: 'PUT', strike: 755 }); // a futures option: not this book
  const before = optionBookChoices({ spot: 755.3, contracts }, Date.parse('2026-11-03T18:00:00Z'));
  assert.deepEqual([...new Set(before.map(c => c.expiration))], ['2026-11-03', '2026-11-04', '2026-11-05']);
  assert.equal(before.length, 3 * 10 * 2);
  assert.deepEqual(before.slice(0, 4).map(c => [c.strike, c.putCall]), [[755, 'CALL'], [755, 'PUT'], [756, 'CALL'], [756, 'PUT']]);
  assert.deepEqual([...new Set(before.filter(c => c.expiration === '2026-11-04').map(c => c.strike))].sort((a, b) => a - b), [751, 752, 753, 754, 755, 756, 757, 758, 759, 760]);
  // After the close the day's contracts are gone and the next expiry comes in.
  assert.deepEqual([...new Set(optionBookChoices({ spot: 755.3, contracts }, Date.parse('2026-11-03T21:00:00Z')).map(c => c.expiration))], ['2026-11-04', '2026-11-05', '2026-11-06']);
  assert.deepEqual(optionBookChoices(null, 0), []);
});

test('movers: the stream first, REST when it has nothing or fails; Avg % volume has no REST list and says why', async () => {
  installFakeDom();
  const { fetchMovers, moversAsOf, moversRefresh } = await import('../src/desk/panels/scanner-panels.ts');
  const ask = { index: '$SPX', sort: 'VOLUME', frequency: 5 }, calls = [];
  const req = answers => (op, a) => { calls.push(op); const x = answers[op]; return x instanceof Error ? Promise.reject(x) : Promise.resolve(x); };
  const streamed = { service: 'SCREENER_EQUITY', at: Date.parse('2026-11-03T15:00:00Z'), rows: [{ symbol: 'SPY' }] }, rest = { at: 5, rows: [{ symbol: 'QQQ' }] };
  assert.equal(await fetchMovers(req({ 'schwab-screener': streamed, 'schwab-movers': rest }), ask), streamed); assert.deepEqual(calls.splice(0), ['schwab-screener']);
  assert.equal(await fetchMovers(req({ 'schwab-screener': { rows: [] }, 'schwab-movers': rest }), ask), rest); assert.deepEqual(calls.splice(0), ['schwab-screener', 'schwab-movers']);
  assert.equal(await fetchMovers(req({ 'schwab-screener': Error('no stream'), 'schwab-movers': rest }), ask), rest); calls.length = 0;
  const avg = await fetchMovers(req({ 'schwab-screener': Error('the Schwab stream is not connected') }), { ...ask, sort: 'AVERAGE_PERCENT_VOLUME' });
  assert.deepEqual(calls, ['schwab-screener']); assert.deepEqual(avg.rows, []);
  assert.equal(moversAsOf(avg), 'Stream: the Schwab stream is not connected');
  assert.match(moversAsOf(streamed), /^Streamed, as of /); assert.match(moversAsOf(rest), /^Schwab list as of .* \(not streaming; this list came back in the same order for every sort and window tried on November 3\)$/);
  assert.equal(moversAsOf({ service: 'SCREENER_EQUITY', at: null }), 'Streamed: nothing from Schwab yet');
  // An empty list the stream sent is an answer: no REST call when the dialog opens, and the rows go on a refresh.
  const empty = { service: 'SCREENER_EQUITY', at: Date.parse('2026-11-03T15:01:00Z'), rows: [] };
  calls.length = 0; assert.equal(await fetchMovers(req({ 'schwab-screener': empty, 'schwab-movers': rest }), ask), empty); assert.deepEqual(calls, ['schwab-screener']);
  const cleared = moversRefresh(empty, 3, streamed); assert.deepEqual(cleared.rows, []); assert.match(cleared.line, /^Streamed, as of /);
  // Nothing sent yet: the rows on screen stay and the line says they are not new.
  const nothing = { service: 'SCREENER_EQUITY', at: null, rows: [] }, kept = moversRefresh(nothing, 3, streamed);
  assert.equal(kept.rows, null); assert.match(kept.line, /^The stream has sent nothing new\. Streamed, as of /);
  assert.deepEqual(moversRefresh(nothing, 0, streamed), { rows: null, line: 'Streamed: nothing from Schwab yet' });
  assert.equal(moversRefresh(streamed, 3, rest).rows, streamed.rows);
});

test('the Movers dialog: a real row reads in percent with the symbol\'s own volume; an empty list empties the table and hides "Scan these"', async t => {
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  Object.defineProperty(FakeElement.prototype, 'selectedOptions', { configurable: true, get() { return [this.options.find(o => o.value === this.value) ?? this.options[0]]; } });
  t.after(() => { delete FakeElement.prototype.selectedOptions; });
  const { DeskContext } = await import('../src/desk/context.ts'), { createScannerPanel } = await import('../src/desk/panels/scanner-panels.ts');
  const realInterval = globalThis.setInterval; let tick = null;
  globalThis.setInterval = (fn, ms) => { if (ms === 5000) { tick = fn; return 777; } return realInterval(fn, ms); };
  t.after(() => { globalThis.setInterval = realInterval; });
  const settle = () => new Promise(r => setTimeout(r, 15));
  const full = screenerRecord({ 1: 1793732790909, 4: [{ symbol: 'INTC', description: 'INTEL CORP', lastPrice: 60.275, netChange: 0.305, netPercentChange: 0.005086, totalVolume: 24009993, volume: 811157, trades: 6771, marketShare: 3.378414 }] });
  const answers = [{ service: 'SCREENER_EQUITY', at: 1793732791000, rows: full.rows }, { service: 'SCREENER_EQUITY', at: 1793732796000, rows: [] }];
  const ctx = new DeskContext({ request: async () => answers.shift() }, { status: { sources: {}, replays: [], markets: [] }, onStatus: () => () => {} });
  const panel = createScannerPanel(ctx, {}, doc, () => {}); doc.body.append(panel.element);
  panel.element.querySelectorAll('button').find(b => b.textContent === 'Movers').click(); await settle();
  const cells = () => doc.querySelectorAll('.modal-shade td').map(c => c.textContent), scan = () => doc.querySelector('.scan-movers-list').parentNode.style.display;
  assert.deepEqual(doc.querySelectorAll('.modal-shade th').map(c => c.textContent), ['Symbol', 'Description', 'Last', 'Change %', 'Volume', 'Trades', 'Share %', '']);
  assert.deepEqual(cells(), ['INTC', 'INTEL CORP', '60.275', '+0.51', '811.2K', '6771', '3.38', 'Show']); assert.equal(scan(), '');
  tick(); await settle();
  assert.deepEqual(cells(), ['Schwab returned no movers.']); assert.equal(scan(), 'none');
  doc.querySelector('.modal-shade .btn.primary').click(); await settle();
  // Opening on a list of nothing but filler: the same, and no REST request (`answers` holds only this one).
  const filler = screenerRecord({ 1: 1793732800000, 4: [{ symbol: 'N/A', description: 'N/A', lastPrice: 0 }] });
  answers.push({ service: 'SCREENER_EQUITY', at: 1793732800000, rows: filler.rows });
  panel.element.querySelectorAll('button').find(b => b.textContent === 'Movers').click(); await settle();
  assert.deepEqual(cells(), ['Schwab returned no movers.']); assert.equal(scan(), 'none'); assert.equal(answers.length, 0);
  doc.querySelector('.modal-shade .btn.primary').click(); await settle(); panel.dispose();
});

test('a look at Schwab: the raw quote; a stream read merged across changed fields and released when idle; history and chain sizes; bad requests refused', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { s, stream } = source(), asked = [], lines = [];
  s.onLine(l => lines.push(l));
  s.api = { quoteDetails: async sym => { asked.push(['quote', sym]); return { [sym]: { assetMainType: 'FUTURE', quote: { lastPrice: 7600.25, tick: 0.25 } } }; },
    search: async (term, projection) => { asked.push(['search', term, projection]); return { instruments: Array.from({ length: 12 }, (_, i) => ({ symbol: 'S' + i })) }; },
    priceHistory: async (sym, params) => { asked.push(['history', sym, params]); return { empty: false, candles: [{ datetime: 1 }, { datetime: 2 }, { datetime: 3 }], previousClose: 9 }; },
    chainLook: async (sym, params) => { asked.push(['chain', sym, params]); return { status: 'SUCCESS', strategy: 'SINGLE', numberOfContracts: 3, callExpDateMap: { '2026-11-06:3': { '750.0': [{ putCall: 'CALL', gamma: 0.01 }], '760.0': [{ putCall: 'CALL', gamma: 0.02 }] } }, putExpDateMap: { '2027-01-15:73': { '700.0': [{ putCall: 'PUT' }] } } }; } };
  assert.deepEqual(await s.look('quote', { symbol: 'eur/usd' }), { symbol: 'EUR/USD', reply: { 'EUR/USD': { assetMainType: 'FUTURE', quote: { lastPrice: 7600.25, tick: 0.25 } } } });
  const found = await s.look('search', { symbol: '/ES.*', projection: 'symbol-regex' }); assert.deepEqual([found.found, found.rows.length], [12, 10]); assert.deepEqual(asked.at(-1), ['search', '/ES.*', 'symbol-regex']);
  // A stream: the first ask subscribes every field and waits; a later record with only changed fields keeps the others.
  const first = s.look('stream', { symbol: '/esz26', service: 'LEVELONE_FUTURES' });
  await Promise.resolve();
  assert.equal(stream.subs.at(-1)[0], 'LEVELONE_FUTURES'); assert.equal(stream.subs.at(-1)[1], '/ESZ26'); assert.equal(stream.subs.at(-1)[2].split(',').length, 41);
  s.data('LEVELONE_FUTURES', 1000, [{ key: '/ESZ26', 1: 7600, 25: 0.25 }]);
  assert.deepEqual((await first).record, { key: '/ESZ26', 1: 7600, 25: 0.25 });
  s.data('LEVELONE_FUTURES', 2000, [{ key: '/ESZ26', 1: 7601 }]);
  const later = await s.look('stream', { symbol: '/ESZ26', service: 'LEVELONE_FUTURES' }); assert.deepEqual([later.at, later.record[1], later.record[25]], [2000, 7601, 0.25]);
  t.mock.timers.tick(60000); assert.deepEqual(stream.unsubs.at(-1), ['LEVELONE_FUTURES', '/ESZ26']);
  // A record under a key nobody asked for, while a look waits, is named, in case Schwab answers a root under its contract.
  const quiet = s.look('stream', { symbol: '/ES', service: 'LEVELONE_FUTURES' }); await Promise.resolve();
  s.data('LEVELONE_FUTURES', 3000, [{ key: '/ESH27', 1: 7700 }, { 1: 7701 }]); t.mock.timers.tick(5000);
  const named = await quiet; assert.deepEqual([named.record, named.answer, named.otherKey], [null, null, '/ESH27']);
  t.mock.timers.tick(60000);
  // One arriving with no look waiting, such as a late record after a release, says nothing about the next look.
  s.data('LEVELONE_FUTURES', 3100, [{ key: '/ES', 1: 7702 }]);
  const next = s.look('stream', { symbol: '/NQ', service: 'LEVELONE_FUTURES' }); await Promise.resolve(); t.mock.timers.tick(5000);
  assert.equal((await next).otherKey, null);
  // A look that has returned is no longer waiting, though its key is held for 60 seconds: what arrives then, or was seen earlier, is not for the next look.
  const held = s.look('stream', { symbol: '/CL', service: 'LEVELONE_FUTURES' }); await Promise.resolve();
  s.data('LEVELONE_FUTURES', 3200, [{ key: '/CLZ26', 1: 60 }]); t.mock.timers.tick(5000);
  assert.equal((await held).otherKey, '/CLZ26'); assert.equal(s.lookWaiting('LEVELONE_FUTURES'), false);
  s.data('LEVELONE_FUTURES', 3300, [{ key: '/GCZ26', 1: 4000 }]);
  const after = s.look('stream', { symbol: '/YM', service: 'LEVELONE_FUTURES' }); await Promise.resolve(); t.mock.timers.tick(5000);
  assert.equal((await after).otherKey, null);
  t.mock.timers.tick(60000);
  // A pair and a chart key reach their own services.
  void s.look('stream', { symbol: 'EUR/USD', service: 'LEVELONE_FOREX' }); void s.look('stream', { symbol: '/ESZ26', service: 'CHART_FUTURES' }); await Promise.resolve();
  assert.deepEqual(stream.subs.slice(-2).map(x => [x[0], x[1], x[2].split(',').length]), [['LEVELONE_FOREX', 'EUR/USD', 30], ['CHART_FUTURES', '/ESZ26', 7]]);
  t.mock.timers.tick(5000);
  // Sizes, not the whole reply; numbers go to Schwab as sent.
  const h = await s.look('history', { symbol: 'SPY', params: { periodType: 'day', frequencyType: 'minute', frequency: 5, needExtendedHoursData: true } });
  assert.deepEqual(h, { symbol: 'SPY', empty: false, count: 3, first: { datetime: 1 }, last: { datetime: 3 }, previousClose: 9 });
  assert.deepEqual(asked.at(-1), ['history', 'SPY', { periodType: 'day', frequencyType: 'minute', frequency: '5', needExtendedHoursData: 'true' }]);
  const c = await s.look('chain', { symbol: 'SPY', params: { strikeCount: 200, toDate: '2027-01-15' } });
  assert.deepEqual([c.expiries, c.firstExpiry, c.lastExpiry, c.contracts, c.lowestStrike, c.highestStrike], [2, '2026-11-06:3', '2027-01-15:73', 3, 700, 760]);
  assert.deepEqual(c.contractFields, ['putCall', 'gamma']); assert.deepEqual(c.topLevel, ['status', 'strategy', 'numberOfContracts']);
  // Only what the list allows reaches Schwab.
  const before = asked.length;
  await assert.rejects(s.look('quote', { symbol: 'SPY&x=1' }), /invalid look symbol/);
  await assert.rejects(s.look('quote', { symbol: '/ES.*' }), /invalid look symbol/);
  await assert.rejects(s.look('search', { symbol: 'SPY&x=1' }), /invalid look symbol/);
  for (const service of ['ACCT_ACTIVITY', 'constructor', '__proto__', 'toString', 'hasOwnProperty', ['LEVELONE_FOREX'], null]) await assert.rejects(s.look('stream', { symbol: 'SPY', service }), /invalid look service/);
  for (const name of ['constructor', 'toString']) await assert.rejects(s.look('history', { symbol: 'SPY', params: { [name]: 1 } }), /invalid look parameter/);
  assert.equal(stream.subs.filter(x => !['LEVELONE_FUTURES', 'LEVELONE_FOREX', 'CHART_FUTURES'].includes(x[0])).length, 0, 'nothing else subscribed');
  await assert.rejects(s.look('history', { symbol: 'SPY', params: { accountNumber: 1 } }), /invalid look parameter accountNumber/);
  await assert.rejects(s.look('chain', { symbol: 'SPY', params: { strategy: 'VERTICAL' } }), /invalid look parameter strategy/);
  await assert.rejects(s.look('orders', { symbol: 'SPY' }), /invalid look kind/);
  assert.equal(asked.length, before);
  // A look feeds nothing: a record on a symbol the desk is watching produces no line for its market.
  s.subs.add('SPY'); const sameKey = s.look('stream', { symbol: 'SPY', service: 'LEVELONE_FUTURES' }); await Promise.resolve();
  s.data('LEVELONE_FUTURES', 4000, [{ key: 'SPY', 1: 1, 2: 2, 3: 3 }]); await sameKey;
  assert.deepEqual(lines, []); assert.equal(s.quote.has('SPY'), false);
  t.mock.timers.tick(60000);
});

test('a chain summary of nothing is empty, not an error', () => {
  const none = chainSummary({ status: 'FAILED' });
  assert.deepEqual([none.status, none.expiries, none.contracts, none.lowestStrike, none.highestStrike, none.contractFields], ['FAILED', 0, 0, null, null, []]);
  assert.equal(chainSummary(null).contracts, 0);
});

test('a chain Schwab says it cut short says so in the gamma reason; one that it did not stays silent', async () => {
  const { schwabResult } = await import('../server/desk/gex.mjs');
  const contract = { putCall: 'CALL', symbol: 'SPY   261106C00750000', strikePrice: 750, expirationDate: '2026-11-06T21:00:00.000+00:00', gamma: 0.01, openInterest: 10, multiplier: 100, delta: 0.5, volatility: 20, bid: 1, ask: 1.1, last: 1, daysToExpiration: 3 };
  const reply = extra => ({ symbol: 'SPY', underlyingPrice: 750, callExpDateMap: { '2026-11-06:3': { '750.0': [contract] } }, putExpDateMap: {}, ...extra });
  const at = 1793737920000;
  assert.equal(normaliseChain(reply({ isChainTruncated: true }), 'SPY', at).truncated, true);
  assert.equal(normaliseChain(reply({ isChainTruncated: false }), 'SPY', at).truncated, false);
  assert.equal(normaliseChain(reply({}), 'SPY', at).truncated, false);
  const reason = chain => schwabResult('schwab|US:SPY', { ...chain, spot: 750 }, { contracts: [{ putCall: 'CALL', strike: 750, gamma: 0.01, openInterest: 10, multiplier: 100, dte: 3 }], expirations: ['2026-11-06'] }, { now: at }).reason;
  assert.match(reason(anchorChain(normaliseChain(reply({ isChainTruncated: true }), 'SPY', at))), /Schwab says it cut this chain short, so strikes or expiries may be missing/);
  assert.doesNotMatch(reason(normaliseChain(reply({ isChainTruncated: false }), 'SPY', at)), /cut this chain short/);
  assert.equal(chainSummary({ isChainTruncated: false }).isChainTruncated, false); assert.equal(chainSummary({}).isChainTruncated, null);
});

test('details: a root answers under its contract; a future asks for no company fundamentals; the row is not a market', async () => {
  const { s, stream } = source(), asked = [], lines = [];
  s.onLine(l => lines.push(l));
  s.api = { instrumentFundamental: async sym => { asked.push(['fundamental', sym]); return null; }, quoteDetails: async sym => { asked.push(['quote', sym]); return sym === '/ES' ? { '/ESZ26': { assetMainType: 'FUTURE', symbol: '/ESZ26', quote: { lastPrice: 7594.25, tick: 0.25 }, reference: { futureMultiplier: 50, product: '/ES' } } } : { [sym]: { assetMainType: 'FOREX', quote: { lastPrice: 1.1192, '52WeekHigh': 1.12 } } }; } };
  const es = await s.details('/ES'); assert.equal(es.assetMainType, 'FUTURE'); assert.deepEqual(es.quote, { lastPrice: 7594.25, tick: 0.25 }); assert.equal(es.reference.futureMultiplier, 50);
  const fx = await s.details('EUR/USD'); assert.equal(fx.assetMainType, 'FOREX');
  assert.deepEqual(asked, [['quote', '/ES'], ['quote', 'EUR/USD'], ['fundamental', 'EUR/USD']]); // a class share such as BRK/B has fundamentals, and its symbol looks like a pair's
  for (const sym of ['/ESZ26', 'EUR/USD', 'USD/JPY', 'EUR/MXN#', '$BTC/USD']) assert.equal(quoteOnlySymbol(sym), true, sym);
  for (const sym of ['SPY', '$SPX', 'BRK.B', 'BRK/B', 'BF/B', 'JPM/PRJ']) assert.equal(quoteOnlySymbol(sym), false, sym);
  // Refused as a market, so it can't be streamed as a stock by accident.
  for (const sym of ['/ESZ26', 'EUR/USD', '$BTC/USD']) { lines.length = 0; s.send({ op: 'sub', id: 9, ex: 'US', sym }); assert.deepEqual(lines.find(l => l[0] === 'ACK').slice(1, 4), [9, 'sub', false], sym); }
  assert.equal(s.subs.size, 0); assert.deepEqual(stream.subs, []);
});

test('search: a term with a slash asks by symbol, nearest contract first without the venue; those rows carry their type', async () => {
  const { s } = source(), calls = [], lines = [];
  s.onLine(l => lines.push(l));
  s.api = { search: async (t, p) => { calls.push([p, t]); return { instruments: t.startsWith('/') ? [{ symbol: '/ESZ31:XCME', assetType: 'FUTURE', description: 'E-mini Dec-2031' }, { symbol: '/ESH27:XCME', assetType: 'FUTURE', description: 'E-mini Mar-2027' }, { symbol: '/ESZ26:XCME', assetType: 'FUTURE', description: 'E-mini Dec-2026' }] : [{ symbol: 'EUR/USD', assetType: 'FOREX', description: 'Euro/USDollar Spot' }] }; } };
  const ask = async term => { lines.length = 0; s.send({ op: 'search', id: 1, terms: [{ term }] }); await new Promise(r => setTimeout(r, 5)); return lines.find(l => l[0] === 'SR')[4]; };
  assert.deepEqual((await ask('/ES')).map(r => [r[1], r[4], r[2]]), [['/ESZ26', 'Future', 'E-mini Dec-2026'], ['/ESH27', 'Future', 'E-mini Mar-2027'], ['/ESZ31', 'Future', 'E-mini Dec-2031']]);
  assert.deepEqual((await ask('EUR/USD')).map(r => [r[1], r[4]]), [['EUR/USD', 'Forex']]);
  assert.deepEqual(calls, [['symbol-regex', '/ES.*'], ['symbol-regex', 'EUR/USD.*']]);
  // As seen on November 3: another product with the same start, and one contract listed twice.
  s.api.search = async () => ({ instruments: [{ symbol: '/ESKZ26:XCME', assetType: 'FUTURE', description: 'Euro/Swedish Krona' }, { symbol: '/ESZ26:XCME', assetType: 'FUTURE', description: 'E-mini' }, { symbol: '/ESZ26:XCME', assetType: 'FUTURE', description: 'E-mini' }, { symbol: '/ESH27:XCME', assetType: 'FUTURE', description: 'E-mini' }, { symbol: '/ESKH27:XCME', assetType: 'FUTURE', description: 'Euro/Swedish Krona' }] });
  assert.deepEqual((await ask('/ES')).map(r => r[1]), ['/ESZ26', '/ESH27', '/ESKZ26', '/ESKH27']);
});

test('search: only a term with a slash lists futures and pairs; a stock search is as before; what is typed is taken literally', async () => {
  const { s } = source(), calls = [], lines = [];
  s.onLine(l => lines.push(l));
  let reply = () => ({ instruments: [] });
  s.api = { search: async (t, p = 'desc-regex') => { calls.push([p, t]); return reply(t, p); }, instrumentByCusip: async () => null };
  const ask = async term => { lines.length = 0; calls.length = 0; s.send({ op: 'search', id: 1, terms: [{ term }] }); await new Promise(r => setTimeout(r, 5)); return lines.find(l => l[0] === 'SR')[4]; };
  // A name search that also returns a future with no slash and a pair: only the stock comes through, so nothing else can be picked as a stock.
  const many = [...Array.from({ length: 120 }, (_, i) => ({ symbol: 'F' + i, assetType: 'FUTURE', description: 'future' })), { symbol: 'ESZ26', assetType: 'FUTURE', description: 'E-mini' }, { symbol: 'XAUUSD', assetType: 'FOREX', description: 'Gold' }, { symbol: 'GLD', assetType: 'ETF', description: 'SPDR Gold' }];
  reply = () => ({ instruments: many });
  assert.deepEqual((await ask('GOLD TRUST')).map(r => r[1]), ['GLD']);
  // Another listing's venue stays on its symbol, so it is not taken for the US one.
  reply = () => ({ instruments: [{ symbol: 'TD:CA', assetType: 'EQUITY', description: 'Toronto Dominion Canada' }] });
  assert.deepEqual((await ask('TORONTO DOMINION')).map(r => r[1]), ['TD:CA']);
  // A name with a slash and no such symbol: the name search still finds it.
  reply = (t, p) => ({ instruments: p === 'desc-regex' ? [{ symbol: 'NVO', assetType: 'EQUITY', description: 'NOVO NORDISK A/S' }] : [] });
  assert.deepEqual((await ask('A/S')).map(r => r[1]), ['NVO']); assert.deepEqual(calls, [['symbol-regex', 'A/S.*'], ['desc-regex', 'A/S']]);
  assert.deepEqual((await ask('NOVO NORDISK A/S')).map(r => r[1]), ['NVO']); assert.deepEqual(calls, [['desc-regex', 'NOVO NORDISK A/S']]);
  // Regex characters are literal; a row with no symbol is left out; a symbol search failing is not the end.
  reply = (t, p) => ({ instruments: p === 'symbol-regex' ? [{ symbol: '$BTC/USD', assetType: 'INDEX', description: 'Bitcoin' }, { assetType: 'INDEX' }] : [] });
  assert.deepEqual((await ask('$BTC/USD')).map(r => r[1]), ['$BTC/USD']); assert.deepEqual(calls[0], ['symbol-regex', '\\$BTC/USD.*']);
  await ask('/ES|'); assert.deepEqual(calls[0], ['symbol-regex', '/ES\\|.*']);
  reply = (t, p) => { if (p === 'symbol-regex') throw Error('http-500'); return { instruments: [{ symbol: 'NVO', assetType: 'EQUITY' }] }; };
  assert.deepEqual((await ask('A/S')).map(r => r[1]), ['NVO']);
  // Both finding nothing with the symbol search failed: that failure is the answer, not "nothing found".
  reply = (t, p) => { if (p === 'symbol-regex') throw Error('http-500'); return { instruments: [] }; };
  lines.length = 0; s.send({ op: 'search', id: 1, terms: [{ term: '/ES' }] }); await new Promise(r => setTimeout(r, 5)); assert.equal(lines.find(l => l[0] === 'SR')[3], 7);
  // A future found by name loses its venue too, so its details can be asked for.
  reply = (t, p) => ({ instruments: p === 'desc-regex' ? [{ symbol: '/ESZ26:XCME', assetType: 'FUTURE', description: 'A/S' }] : [] });
  assert.deepEqual((await ask('A/S')).map(r => r[1]), ['/ESZ26']);
});

test('the picker shows a future as details only: a click opens Schwab\'s details, Select adds nothing; a stock row still chooses', async () => {
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { DeskContext } = await import('../src/desk/context.ts');
  const settle = (ms = 15) => new Promise(r => setTimeout(r, ms)), calls = [];
  const conn = { request: async (op, args) => { calls.push([op, args]); if (op === 'search') return { results: args.text.includes('/') ? [{ exchange: 'US', symbol: '/ESZ26', description: 'E-mini Dec-2026', type: 'Future' }] : [{ exchange: 'US', symbol: 'SPY', description: 'SPDR', type: 'ETF' }, { exchange: 'US', symbol: 'SPYG', description: 'SPDR Growth', type: 'ETF' }] }; if (op === 'schwab-details') return { details: { assetMainType: 'FUTURE', quote: { lastPrice: 7594.25 }, reference: { futureMultiplier: 50 } } }; return {}; }, send() {} };
  const ctx = new DeskContext(conn, { status: { sources: { schwab: { state: 'connected' } } }, stores: new Map() });
  const pending = ctx.pickInstrument(doc, undefined, {}); await settle();
  const modal = doc.body.querySelector('.modal'), [source] = modal.querySelectorAll('select'), query = modal.querySelector('input');
  source.value = 'schwab'; source.dispatchEvent({ type: 'change' });
  query.value = '/ES'; query.dispatchEvent({ type: 'input' }); await settle(350); await settle();
  const results = modal.querySelector('.pick-results'), row = results.querySelector('.pick-row');
  assert.match(row.textContent, /\/ESZ26/); assert.match(row.textContent, /details only for now/); assert.equal(results.querySelector('.pick-row.typed'), null);
  row.click(); await settle();
  assert.deepEqual(calls.at(-1), ['schwab-details', { symbol: '/ESZ26' }]);
  const dialogs = doc.body.querySelectorAll('.modal'), details = dialogs.at(-1);
  assert.match(details.textContent, /can't go on a chart or a watchlist yet/); assert.match(details.textContent, /ReferenceFuture Multiplier50/); assert.doesNotMatch(details.textContent, /Company|Asset\s*stock/);
  doc.body.querySelectorAll('.modal-shade').at(-1).querySelectorAll('button').find(b => b.textContent === 'Close').click(); await settle();
  // Select with the slash still typed: nothing is chosen.
  doc.querySelector('.modal-shade .btn.primary').click();
  assert.equal(await pending, null);
  // A stock is unchanged.
  const again = ctx.pickInstrument(doc, undefined, {}); await settle();
  const modal2 = doc.body.querySelector('.modal'), [source2] = modal2.querySelectorAll('select'), query2 = modal2.querySelector('input');
  source2.value = 'schwab'; source2.dispatchEvent({ type: 'change' });
  query2.value = 'SPY'; query2.dispatchEvent({ type: 'input' }); await settle(350); await settle();
  modal2.querySelector('.pick-results').querySelectorAll('.pick-row').find(r => r.textContent.includes('SPYG')).click();
  assert.equal(await again, 'schwab|US:SPYG');
});

test('details only is Schwab only: the same row on another source still chooses, and a future there keeps its own path', async () => {
  const { quoteOnlyRow } = await import('../src/desk/instrument-info.ts');
  assert.equal(quoteOnlyRow({ symbol: '/ESZ26', type: 'Future' }, 'schwab'), true);
  assert.equal(quoteOnlyRow({ exchange: 'US', symbol: 'ESZ26', type: 'Future' }, 'schwab'), true);
  assert.equal(quoteOnlyRow({ exchange: 'US', symbol: 'EURUSD', type: 'Forex' }, 'schwab'), true);
  assert.equal(quoteOnlyRow({ exchange: 'CME', symbol: 'ESZ6', type: 'Future' }, 'schwab'), false, 'the desk\'s own contract list keeps its table');
  assert.equal(quoteOnlyRow({ symbol: 'SPY', type: 'ETF' }, 'schwab'), false);
  assert.equal(quoteOnlyRow({ symbol: 'ESZ6', type: 'Future' }, 'rithmic'), false);
  assert.equal(quoteOnlyRow({ symbol: 'ES/NQ', type: 'Spread' }, 'rithmic'), false);
});

test('details: a symbol Schwab has no quote for says so; a future\'s expiry reads as a date', async () => {
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { showInstrumentInfo, detailValue } = await import('../src/desk/instrument-info.ts');
  const settle = () => new Promise(r => setTimeout(r, 15));
  const pending = showInstrumentInfo({ row: { symbol: 'EUR/MXN#', type: 'Forex' }, source: 'schwab' }, {}, doc, async () => ({ details: { assetMainType: null, quote: {}, reference: {}, regular: {}, extended: {}, fundamental: {}, company: {}, indicative: null } }));
  await settle();
  assert.match(doc.body.querySelector('.modal').textContent, /Schwab has no quote for EUR\/MXN#\./);
  doc.body.querySelector('.modal-shade').querySelectorAll('button').find(b => b.textContent === 'Close').click(); await pending;
  assert.match(detailValue('futureExpirationDate', 1797570000000), /New York$/);
  assert.equal(detailValue('dividendDate', '2026-12-19'), '2026-12-19');
});

test('forex details leave out the 52-week figures, which equal the day\'s; stocks keep them', async () => {
  const { doc } = installFakeDom();
  const { schwabDetails } = await import('../src/desk/instrument-info.ts');
  const empty = { regular: {}, extended: {}, fundamental: {}, company: {}, indicative: null };
  const fx = schwabDetails({ ...empty, assetMainType: 'FOREX', reference: { description: 'Euro' }, quote: { lastPrice: 1.1192, '52WeekHigh': 1.12, '52WeekLow': 1.11 } }, doc);
  assert.doesNotMatch(fx.textContent, /52-week/); assert.match(fx.textContent, /Last Price1\.1192/); assert.match(fx.textContent, /^InstrumentAsset Main TypeFOREXReference/);
  const st = schwabDetails({ ...empty, assetMainType: 'EQUITY', reference: { description: 'SPDR' }, quote: { '52WeekHigh': 780 } }, doc);
  assert.match(st.textContent, /52-week high780/); assert.match(st.textContent, /Company/);
});

test('history: a chart asks Schwab for the largest bar that fits its size, and rows say how long they are; a daily or 1-minute request is as before', async () => {
  assert.deepEqual([1, 2, 3, 5, 7, 10, 15, 20, 30, 45, 60].map(historyFrequency), [1, 1, 1, 5, 1, 10, 15, 10, 30, 15, 30]);
  assert.equal(historyFrequency(undefined), 1); assert.equal(historyFrequency(1.5), 1);
  const { s } = source(), asked = [], lines = [];
  s.onLine(l => lines.push(l));
  const at = 1793581200000;
  s.api = { history: async (...a) => { asked.push(a); return { candles: [{ datetime: at, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }] }; } };
  const bars = async c => { lines.length = 0; await s.bars({ id: 3, start: 100, end: 200, ...c }, 'US:SPY', 'SPY'); return lines.find(l => l[0] === 'BAR'); };
  const five = await bars({ type: 'minute', period: 5 });
  assert.deepEqual(asked.at(-1), ['SPY', 'minute', 100000, 200000, 5]);
  assert.deepEqual([five[3], five[4], five[5]], ['minute', at * 1000, (at + 5 * 60e3) * 1000]);
  const hour = await bars({ type: 'minute', period: 60 }); assert.equal(asked.at(-1)[4], 30); assert.equal(hour[5], (at + 30 * 60e3) * 1000);
  const one = await bars({ type: 'minute', period: 1 }); assert.equal(asked.at(-1)[4], 1); assert.equal(one[5], (at + 60e3) * 1000);
  const none = await bars({ type: 'minute' }); assert.equal(asked.at(-1)[4], 1); assert.equal(none[5], (at + 60e3) * 1000);
  const day = await bars({ type: 'daily', period: 1 }); assert.deepEqual(asked.at(-1).slice(1, 2), ['daily']); assert.equal(day[5], (at + 86400e3) * 1000);
});

test('history reaches the real request: the frequency goes to Schwab; a 5-minute row builds one 5-minute chart bar, and a 60-minute bar from 30s adds up', async () => {
  const urls = [], api = new SchwabApi({ accessToken: async () => 'T' }, { fetch: async url => { urls.push(String(url)); return { ok: true, status: 200, json: async () => ({ candles: [] }) }; } });
  await api.history('SPY', 'minute', 1000, 2000, 5);
  assert.match(urls[0], /frequencyType=minute&frequency=5&startDate=1000&endDate=2000/);
  await api.history('SPY', 'minute', 1000, 2000); assert.match(urls[1], /frequency=1&/);
  const { historyBars } = await import('../src/desk/bars.ts');
  const start = 1793581200000 - (1793581200000 % 3600000), row = (t, step, o, h, l, c, v) => ['BAR', 3, 'US:SPY', 'minute', t * 1000, (t + step) * 1000, o, h, l, c, v, 0, -1, -1, null, null, '', null].slice(0);
  const [five] = historyBars([row(start, 300e3, 10, 12, 9, 11, 100)], 0.01, 300, 0);
  assert.deepEqual([five.start, five.open, five.high, five.low, five.close, five.volume], [start * 1000, 1000, 1200, 900, 1100, 100]);
  const hourly = historyBars([row(start, 1800e3, 10, 12, 9, 11, 100), row(start + 1800e3, 1800e3, 11, 15, 10, 14, 50)], 0.01, 3600, 0);
  assert.equal(hourly.length, 1); assert.deepEqual([hourly[0].open, hourly[0].high, hourly[0].low, hourly[0].close, hourly[0].volume], [1000, 1500, 900, 1400, 150]);
});

test('a chart asks for a bar that divides its size and the hour, so no row crosses a chart bar: 150 minutes on a 75-minute chart is 75 and 75', async () => {
  installFakeDom();
  const { chartBarsRequest, historyPeriod } = await import('../src/desk/panels/chart-panel.ts'), { historyBars } = await import('../src/desk/bars.ts');
  // Sizes that divide the hour ask for themselves, as before.
  for (const m of [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60]) assert.equal(historyPeriod(m), m);
  assert.deepEqual([7, 25, 40, 45, 50, 65, 75, 78, 90, 100, 120, 130, 195, 240].map(historyPeriod), [1, 5, 20, 15, 10, 5, 15, 6, 30, 20, 60, 10, 15, 60]);
  // Each divides its chart size and the hour, for every size up to a day.
  for (let m = 1; m < 1440; m++) { const p = historyPeriod(m); assert.equal(m % p, 0, m + ' by ' + p); assert.equal(60 % p, 0, '60 by ' + p); const f = historyFrequency(p); assert.equal(m % f, 0, m + ' by Schwab bar ' + f); }
  const req = chartBarsRequest('schwab|US:SPY', 3, 75 * 60, Date.UTC(2026, 10, 3, 9, 0) / 1000, true); // 04:00 New York, the stock session's open
  assert.deepEqual([req.type, req.period], ['minute', 15]);
  const f = historyFrequency(req.period); assert.equal(f, 15);
  const open = 1793581200000, rows = Array.from({ length: 150 / f }, (_, i) => { const t = open + i * f * 60e3; return ['BAR', 1, 'US:SPY', 'minute', t * 1000, (t + f * 60e3) * 1000, 10, 11, 9, 10, f, 0, -1, -1, null, null, '', null]; });
  assert.deepEqual(historyBars(rows, 0.01, 75 * 60, open * 1000).map(b => b.volume), [75, 75]);
  // A bar that does not divide the size puts the volume in the wrong bar.
  const thirty = Array.from({ length: 5 }, (_, i) => { const t = open + i * 30 * 60e3; return ['BAR', 1, 'US:SPY', 'minute', t * 1000, (t + 30 * 60e3) * 1000, 10, 11, 9, 10, 30, 0, -1, -1, null, null, '', null]; });
  assert.deepEqual(historyBars(thirty, 0.01, 75 * 60, open * 1000).map(b => b.volume), [90, 60]);
  // As measured on Rithmic ES: its 45-minute rows start on the clock, 15 minutes after the 17:00 Chicago open, and spill over a chart bar counted from the open. 15-minute rows do not. Prices rise then fall, so an open, high, low or close from the wrong minute shows.
  const price = i => 100 + (i < 90 ? i : 180 - i) / 4;
  const barsAt = (open, chartMin, period) => {
    const minutes = Array.from({ length: 180 }, (_, i) => ({ t: open + i * 60e3, i })), by = new Map();
    for (const m of minutes) { const k = Math.floor(m.t / (period * 60e3)) * period * 60e3; const x = by.get(k); if (x) { x[7] = Math.max(x[7], price(m.i)); x[8] = Math.min(x[8], price(m.i)); x[9] = price(m.i); x[10] += 1; } else by.set(k, ['BAR', 1, 'x', 'minute', k * 1000, (k + period * 60e3) * 1000, price(m.i), price(m.i), price(m.i), price(m.i), 1, 0, -1, -1, null, null, '', null]); }
    return historyBars([...by.values()], 0.01, chartMin * 60, open * 1000).map(b => [b.open, b.high, b.low, b.close, b.volume]);
  };
  const truth = (open, chartMin) => barsAt(open, chartMin, 1);
  const cme = Date.UTC(2026, 10, 2, 23, 0); // 17:00 Chicago
  assert.deepEqual(barsAt(cme, 45, historyPeriod(45, cme / 1000)), truth(cme, 45)); assert.notDeepEqual(barsAt(cme, 45, 45), truth(cme, 45));
  assert.deepEqual(barsAt(cme, 75, historyPeriod(75, cme / 1000)), truth(cme, 75)); assert.notDeepEqual(barsAt(cme, 75, 60), truth(cme, 75));
  // An open that is not on the hour: Eurex at 01:10 Berlin. The size must fit the open's minutes too, including on multiples of the hour.
  const eurex = Date.UTC(2026, 10, 3, 0, 10);
  assert.deepEqual([45, 75, 90, 120, 240, 7].map(m => historyPeriod(m, eurex / 1000)), [5, 5, 10, 10, 10, 1]);
  for (const m of [45, 75, 90, 120]) assert.deepEqual(barsAt(eurex, m, historyPeriod(m, eurex / 1000)), truth(eurex, m), m + ' minutes from 01:10');
  // The request reads the open from its own end, which is a session open, so a replay's first event can't change it.
  assert.equal(chartBarsRequest('rithmic|EUREX:FDAX1226', 3, 45 * 60, eurex / 1000, true).period, 5);
  assert.equal(chartBarsRequest('replay-1|US:SPY', 3, 45 * 60, Date.UTC(2026, 10, 3, 9, 0) / 1000, true).period, 15);
  assert.notDeepEqual(barsAt(eurex, 45, historyPeriod(45)), truth(eurex, 45));
  // A chart size that divides the hour counts from the hour, so the open makes no difference.
  for (const m of [1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60]) assert.equal(historyPeriod(m, eurex / 1000), m);
  // Daily is one; another feed's days stay capped.
  assert.equal(chartBarsRequest('schwab|US:SPY', 365, 86400, 1793600000, false).period, 1);
  const r = chartBarsRequest('rithmic|CME:ESZ6', 250, 300, 1793600000, true); assert.equal(r.start, 1793600000 - 60 * 86400);
});

test('intraday days: Schwab may ask far back, any other feed stays at 60', async () => {
  installFakeDom();
  const { intradayHistoryDays } = await import('../src/desk/panels/chart-panel.ts');
  assert.equal(intradayHistoryDays('schwab|US:SPY', 250), 250); assert.equal(intradayHistoryDays('schwab|US:SPY', 900), 260);
  assert.equal(intradayHistoryDays('rithmic|CME:ESZ6', 250), 60); assert.equal(intradayHistoryDays('rithmic|CME:ESZ6', 3), 3); assert.equal(intradayHistoryDays('replay-1|US:SPY', 250), 60);
});

test('a stock written with a slash is a market like any other: it subscribes, its lines carry its name, and a preferred is not taken for a pair', async () => {
  const { s, stream } = source(), lines = [];
  s.onLine(l => lines.push(l)); s.facts.level2 = true;
  s.api = { quotes: async syms => Object.fromEntries(syms.map(x => [x, { quote: { lastPrice: 557.07, bidPrice: 557, askPrice: 557.1, totalVolume: 1000 } }])), history: async () => ({ candles: [] }) };
  s.send({ op: 'sub', id: 1, ex: 'US', sym: 'BRK/B' }); s.send({ op: 'sub', id: 2, ex: 'US', sym: 'jpm/prj' });
  assert.deepEqual(lines.filter(l => l[0] === 'ACK').map(l => l.slice(1, 4)), [[1, 'sub', true], [2, 'sub', true]]);
  assert.deepEqual(stream.subs.filter(x => x[1] === 'BRK/B').map(x => x[0]), ['LEVELONE_EQUITIES', 'CHART_EQUITY', 'NASDAQ_BOOK', 'NYSE_BOOK']);
  assert.ok(s.subs.has('JPM/PRJ'));
  // The stream's record reaches the market by the same name.
  s.data('LEVELONE_EQUITIES', 1793700000000, [{ key: 'BRK/B', 3: 557.25, 34: 1793700000000, 35: 1793700000000 }]);
  assert.ok(lines.some(l => l[0] === 'LP' && l[1] === 'US:BRK/B' && l[2] === 557.25));
  // Its history and its removal.
  lines.length = 0; await s.bars({ id: 5, type: 'minute', period: 5, start: 100, end: 200 }, 'US:BRK/B', 'BRK/B'); assert.deepEqual(lines.at(-1), ['BARE', 5, 'US:BRK/B', 0]);
  s.send({ op: 'unsub', id: 6, sym: 'BRK/B' }); assert.equal(s.subs.has('BRK/B'), false); assert.ok(stream.unsubs.some(x => x[0] === 'LEVELONE_EQUITIES' && x[1] === 'BRK/B'));
});

test('search: BRK.B finds BRK/B, which is how Schwab writes it; a stock with a slash comes back as a stock', async () => {
  const { s } = source(), calls = [], lines = [];
  s.onLine(l => lines.push(l));
  s.api = { search: async (t, p = 'desc-regex') => { calls.push([p, t]); return { instruments: p === 'symbol-regex' ? [{ symbol: 'BRK/B', assetType: 'EQUITY', description: 'BERKSHIRE HATHAWAY Class B' }] : [] }; } };
  const ask = async term => { lines.length = 0; calls.length = 0; s.send({ op: 'search', id: 1, terms: [{ term }] }); await new Promise(r => setTimeout(r, 5)); return lines.find(l => l[0] === 'SR')[4]; };
  for (const term of ['BRK.B', 'BRK/B']) { const rows = await ask(term); assert.deepEqual(calls[0], ['symbol-regex', 'BRK/B.*'], term); assert.deepEqual(rows.map(r => [r[1], r[4]]), [['BRK/B', 'Stock']], term); }
  // A pair found that way is not the stock asked for: the name search still runs.
  s.api.search = async (t, p = 'desc-regex') => { calls.push([p, t]); return { instruments: p === 'symbol-regex' ? [{ symbol: 'EUR/USD', assetType: 'FOREX' }] : [] }; };
  await ask('EUR.U'); assert.deepEqual(calls[0], ['symbol-regex', 'EUR/U.*']); assert.equal(calls.length, 3);
  // A dotted term with no such stock is a name, as typed.
  s.api.search = async (t, p = 'desc-regex') => { calls.push([p, t]); return { instruments: p === 'desc-regex' && t === 'A.O.*' ? [{ symbol: 'AOS', assetType: 'EQUITY', description: 'A.O. SMITH' }] : [] }; };
  assert.deepEqual((await ask('A.O')).map(r => r[1]), ['AOS']); assert.deepEqual(calls, [['symbol-regex', 'A/O.*'], ['symbol-regex', 'A.O.*'], ['desc-regex', 'A.O.*']]);
});

test('the picker: a stock with a slash can be chosen from its row, as typed and by its dotted name; a pair still can\'t', async () => {
  const { doc } = installFakeDom(); doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { DeskContext } = await import('../src/desk/context.ts');
  const settle = (ms = 15) => new Promise(r => setTimeout(r, ms));
  const conn = { request: async (op, args) => (op === 'search' ? { results: /BRK/.test(args.text) ? [{ exchange: 'US', symbol: 'BRK/B', description: 'BERKSHIRE HATHAWAY Class B', type: 'Stock' }] : [{ exchange: 'US', symbol: 'EUR/USD', description: 'Euro', type: 'Forex' }] } : {}), send() {} };
  const ctx = new DeskContext(conn, { status: { sources: { schwab: { state: 'connected' } } }, stores: new Map() });
  const open = async text => { const pending = ctx.pickInstrument(doc, undefined, {}); await settle(); const m = doc.body.querySelector('.modal'), [source] = m.querySelectorAll('select'), query = m.querySelector('input'); source.value = 'schwab'; source.dispatchEvent({ type: 'change' }); query.value = text; query.dispatchEvent({ type: 'input' }); await settle(350); await settle(); return { pending, m }; };
  const row = await open('BRK/B');
  assert.doesNotMatch(row.m.querySelector('.pick-results').textContent, /details only/);
  row.m.querySelector('.pick-results').querySelector('.pick-row').click(); assert.equal(await row.pending, 'schwab|US:BRK/B');
  const dotted = await open('BRK.B');
  assert.match(dotted.m.querySelector('.pick-row.typed').textContent, /BRK\/B.*Schwab writes it with a slash/);
  dotted.m.querySelector('.pick-row.typed').click(); assert.equal(await dotted.pending, 'schwab|US:BRK/B');
  const select = await open('BRK.B');
  doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await select.pending, 'schwab|US:BRK/B');
  // Before the search answers: no row for the dotted name, and Select adds nothing rather than a market Schwab calls invalid.
  let answer; const slow = conn.request; conn.request = (op, args) => (op === 'search' ? new Promise(res => { answer = () => res({ results: [] }); }) : slow(op, args));
  const early = await open('BRK.B');
  assert.equal(early.m.querySelector('.pick-row.typed'), null);
  doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await early.pending, null);
  answer(); await settle(); conn.request = slow;
  const pair = await open('EUR/USD');
  assert.match(pair.m.querySelector('.pick-results').textContent, /details only/);
  doc.querySelector('.modal-shade .btn.primary').click(); assert.equal(await pair.pending, null);
});

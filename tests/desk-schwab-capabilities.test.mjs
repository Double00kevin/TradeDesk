// Schwab capabilities batch (feat/schwab-capabilities): fixtures mirror the field tables in
// docs/SCHWAB_TRADER_API_REFERENCE.md (§9–§11), against a stand-in Schwab on loopback. Offline only:
// no Schwab call, no credential. Expected values are written from the documented tables, not from the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acceptUpgrade } from '../server/desk/ws.mjs';
import { MemoryCredStore } from '../server/desk/credstore.mjs';
import {
  SCHWAB_TARGET, bundle, nyDate, SchwabSource, SchwabApi, SchwabAuth, normaliseChain, normaliseExpirationChain, normaliseMarketHours, hoursPhase, MarketCalendar,
  normaliseMovers, entitlementFacts, loginFacts, chartEquityBar, chartLayoutsMatching, CHART_EQUITY_LAYOUTS, EQUITY_QUOTE_FIELDS, equityFields, optionFields, OPTION_FIELDS, bookSnapshot, mergeBooks, BOOK_STALE_MS,
} from '../server/desk/schwab.mjs';
import { bookEventCode } from '../server/desk/book-events.mjs';
import { lineChecker } from '../server/desk/adapters.mjs';
import { canonical } from '../server/desk/market.mjs';
import { GexService, liveOptionKeys, INDEX_FOR_FUTURE, schwabResult } from '../server/desk/gex.mjs';
import { boundedLabel, fixedCode } from '../server/desk/snapshot.mjs';
import { capabilityMatrix, featureState } from '../src/core/capabilities.mjs';
import { makeInstrument } from '../src/core/instrument.mjs';
import { Market } from '../server/desk/market.mjs';

const CONFIG = { client_id: 'APPKEY123', client_secret: 'sec:ret', redirect_uri: 'https://127.0.0.1:8182', scopes: '' };
const DAY = 86400e3;
const iso = ms => new Date(ms).toISOString().replace('Z', '+00:00');
const tokenAt = ms => bundle(CONFIG, { access_token: 'A0', refresh_token: 'R0', expires_at: iso(ms + 25 * 60e3), received_at: iso(ms), scope: null, refresh_expiry: 'unknown', refresh_issued_at: iso(ms - DAY) });
const token = () => tokenAt(Date.now());
/** A source whose clock is pinned to `ms` (its saved token is minted at that time, so the login is valid under the pinned clock). */
const pinned = ms => ({ now: () => ms, store: new MemoryCredStore({ [SCHWAB_TARGET]: tokenAt(ms) }) });
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw Error('timeout'); await new Promise(r => setTimeout(r, 20)); } };

/** Stand-in Schwab: REST routes from `routes` (path → (url) => [status, body]) and a streamer whose LOGIN answers `loginReply`. */
function fakeSchwab({ routes = {}, pref = {}, loginReply = { code: 0, msg: 'server=s0166bdv-1;status=NP' } } = {}) {
  const calls = { api: [], ws: [] }, sockets = new Set();
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://x'), send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    calls.api.push(url.pathname + url.search);
    if (url.pathname === '/trader/v1/userPreference') return send(200, { streamerInfo: [{ streamerSocketUrl: 'ws://127.0.0.1:' + server.address().port + '/ws', schwabClientCustomerId: 'CUST', schwabClientCorrelId: 'CORR', schwabClientChannel: 'N9', schwabClientFunctionId: 'APIAPP' }], ...pref });
    const route = routes[url.pathname]; if (route) { const [status, body] = route(url); return send(status, body); }
    if (url.pathname === '/marketdata/v1/quotes') { const out = {}; for (const s of url.searchParams.get('symbols').split(',')) out[s] = { symbol: s, realtime: true, quote: { bidPrice: 100, askPrice: 100.02, lastPrice: 100.01, bidSize: 1, askSize: 1, totalVolume: 1, quoteTime: Date.now(), tradeTime: Date.now() } }; return send(200, out); }
    send(404, {});
  });
  server.on('upgrade', (req, socket) => {
    const ws = acceptUpgrade(req, socket, { origin: 'x' }); if (!ws) return; sockets.add(ws);
    ws.onmessage = text => { const r = JSON.parse(text).requests[0]; calls.ws.push(r); if (r.command === 'LOGIN') ws.send(JSON.stringify({ response: [{ service: 'ADMIN', command: 'LOGIN', requestid: r.requestid, content: loginReply }] })); };
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    const base = 'http://127.0.0.1:' + server.address().port;
    resolve({ calls, urls: { token: base + '/v1/oauth/token', authorize: base + '/authorize', api: base }, push: m => { for (const s of sockets) s.send(JSON.stringify(m)); }, close: () => { for (const s of sockets) s.socket.destroy(); server.close(); } });
  }));
}
async function startSource(f, opts = {}) {
  const logs = [], lines = [];
  const src = new SchwabSource({ store: new MemoryCredStore({ [SCHWAB_TARGET]: token() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, pollMs: 60e3, factsDelayMs: 10, log: t => logs.push(t), ...opts });
  src.onLine(l => lines.push(l)); await src.start();
  return { src, lines, logs, facts: () => lines.filter(l => l[0] === 'SCAP').at(-1)?.[1] };
}

// ---- (1) CHART_EQUITY ------------------------------------------------------------------------
test('CHART_EQUITY: starts on the live-verified legacy layout, adopts the layout the first decisive live frame matches unless one is pinned, and logs once', async () => {
  const minute = Math.floor(Date.now() / 60e3) * 60e3;
  // A frame laid out as Schwab's table says: open 749.0, high 750.0, low 748.5, close 749.6, volume 50000, sequence 641, chart day 20383.
  const docsFrame = { key: 'QQQ', 1: 749.0, 2: 750.0, 3: 748.5, 4: 749.6, 5: 50000, 6: 641, 7: minute, 8: 20383 };
  // The same minute in the legacy (TTD-V2) layout: sequence first, volume in 6.
  const legacyFrame = { key: 'QQQ', 1: 641, 2: 749.0, 3: 750.0, 4: 748.5, 5: 749.6, 6: 50000, 7: minute, 8: 20383 };
  assert.deepEqual(chartEquityBar(docsFrame), { time: minute, open: 749, high: 750, low: 748.5, close: 749.6, volume: 50000, sequence: 641 });
  assert.deepEqual(chartEquityBar(legacyFrame, 'legacy'), { time: minute, open: 749, high: 750, low: 748.5, close: 749.6, volume: 50000, sequence: 641 });
  assert.deepEqual(chartLayoutsMatching(docsFrame, minute + 20e3), ['docs']);
  assert.deepEqual(chartLayoutsMatching(legacyFrame, minute + 20e3), ['legacy']);
  assert.deepEqual(chartLayoutsMatching({ ...docsFrame, 1: 749, 2: 749, 3: 749, 4: 749, 5: 749, 6: 749 }, minute + 1), ['docs', 'legacy']); // flat minute: undecided
  assert.deepEqual(chartLayoutsMatching(docsFrame, minute + 10 * 60e3), []); // receive time far outside the minute
  assert.deepEqual(chartLayoutsMatching({ ...docsFrame, 7: minute + 1500 }, minute + 20e3), []); // not a whole minute
  assert.equal(CHART_EQUITY_LAYOUTS.docs.volume, '5'); assert.equal(CHART_EQUITY_LAYOUTS.legacy.volume, '6');

  const f = await fakeSchwab(), { src, lines, logs, facts } = await startSource(f);
  src.send({ op: 'sub', id: 1, ex: 'US', sym: 'QQQ' });
  await until(() => f.calls.ws.some(r => r.command === 'ADD' && r.service === 'CHART_EQUITY'));
  const m = new Market('US:QQQ'); src.onLine(l => { if (l[1] === 'US:QQQ') m.apply(l); });
  f.push({ data: [{ service: 'CHART_EQUITY', timestamp: Date.now(), content: [{ ...docsFrame, 1: 749, 2: 749, 3: 749, 4: 749, 5: 10, 6: 640, 7: minute }] }] }); // flat: no decision yet
  f.push({ data: [{ service: 'CHART_EQUITY', timestamp: Date.now(), content: [docsFrame] }] });
  f.push({ data: [{ service: 'CHART_EQUITY', timestamp: Date.now(), content: [docsFrame] }] });
  await until(() => lines.filter(l => l[0] === 'MB').length === 3 && facts()?.chartLayout?.matched);
  const mb = lines.filter(l => l[0] === 'MB').at(-1);
  assert.deepEqual(mb, ['MB', 'US:QQQ', minute * 1000, 749, 750, 748.5, 749.6, 50000]);
  assert.equal(m.minuteVolume.get(minute * 1000), 50000); // the minute's volume, not the sequence number
  const layoutLogs = logs.filter(t => /CHART_EQUITY layout check/.test(t));
  assert.equal(layoutLogs.length, 1); assert.match(layoutLogs[0], /matches "docs".*the desk reads "docs" \(switched from "legacy": no layout pinned/);
  assert.doesNotMatch(layoutLogs[0], /MISMATCH/);
  assert.deepEqual([facts().chartLayout.matched, facts().chartLayout.reads], ['docs', 'docs']);
  await src.stop(); f.close();
  // settings.schwab.chartEquityLayout 'legacy' reads the old layout; a docs-shaped frame is then reported as a mismatch.
  const g = await fakeSchwab(), s2 = await startSource(g, { chartEquityLayout: 'legacy' });
  s2.src.send({ op: 'sub', id: 1, ex: 'US', sym: 'QQQ' });
  await until(() => g.calls.ws.some(r => r.command === 'ADD' && r.service === 'CHART_EQUITY'));
  g.push({ data: [{ service: 'CHART_EQUITY', timestamp: Date.now(), content: [legacyFrame] }] });
  g.push({ data: [{ service: 'CHART_EQUITY', timestamp: Date.now(), content: [docsFrame] }] });
  await until(() => s2.lines.filter(l => l[0] === 'MB').length === 2);
  assert.deepEqual(s2.lines.filter(l => l[0] === 'MB')[0], ['MB', 'US:QQQ', minute * 1000, 749, 750, 748.5, 749.6, 50000]);
  assert.match(s2.logs.find(t => /layout check/.test(t)), /matches "legacy".*reads "legacy"$/);
  await s2.src.stop(); g.close();
  // No setting and a legacy feed (what Kevin's account sent on October 22): read as legacy from the first frame, no switch.
  const k = await fakeSchwab(), s4 = await startSource(k);
  s4.src.send({ op: 'sub', id: 1, ex: 'US', sym: 'QQQ' }); await until(() => k.calls.ws.some(r => r.command === 'ADD' && r.service === 'CHART_EQUITY'));
  k.push({ data: [{ service: 'CHART_EQUITY', timestamp: Date.now(), content: [legacyFrame] }] });
  await until(() => s4.lines.some(l => l[0] === 'MB') && s4.logs.some(t => /layout check/.test(t)));
  assert.deepEqual(s4.lines.find(l => l[0] === 'MB'), ['MB', 'US:QQQ', minute * 1000, 749, 750, 748.5, 749.6, 50000]);
  assert.match(s4.logs.find(t => /layout check/.test(t)), /matches "legacy".*reads "legacy"$/);
  await s4.src.stop(); k.close();
  const h = await fakeSchwab(), s3 = await startSource(h, { chartEquityLayout: 'legacy' });
  s3.src.send({ op: 'sub', id: 1, ex: 'US', sym: 'QQQ' }); await until(() => h.calls.ws.some(r => r.service === 'CHART_EQUITY'));
  h.push({ data: [{ service: 'CHART_EQUITY', timestamp: Date.now(), content: [docsFrame] }] });
  await until(() => s3.logs.some(t => /layout check/.test(t)));
  assert.match(s3.logs.find(t => /layout check/.test(t)), /MISMATCH: settings.schwab.chartEquityLayout pins "legacy"; set it to "docs" or remove it/);
  await s3.src.stop(); h.close();
});

// ---- (2) chain field names -------------------------------------------------------------------
test('chain contracts: the spec names bidPrice/askPrice/lastPrice/markPrice are read (preferred over bid/ask/last/mark)', () => {
  const base = { putCall: 'CALL', symbol: 'SPY   261023C00580000', strikePrice: 580, multiplier: 100, delta: 0.5, gamma: 0.02, theta: -0.1, vega: 0.2, rho: 0.01, openInterest: 1200, daysToExpiration: 1, expirationType: 'W' };
  const payload = c => ({ symbol: 'SPY', underlyingPrice: 580.4, isDelayed: false, isIndex: false, callExpDateMap: { '2026-10-23:1': { '580.0': [c] } }, putExpDateMap: {} });
  const spec = normaliseChain(payload({ ...base, bidPrice: 1.21, askPrice: 1.25, lastPrice: 1.23, markPrice: 1.23 }), 'SPY', 1).contracts[0];
  assert.deepEqual([spec.bid, spec.ask, spec.last, spec.mark, spec.expiration_type], [1.21, 1.25, 1.23, 1.23, 'W']);
  const old = normaliseChain(payload({ ...base, bid: 1.1, ask: 1.2, last: 1.15 }), 'SPY', 1).contracts[0];
  assert.deepEqual([old.bid, old.ask, old.last, old.mark], [1.1, 1.2, 1.15, null]);
  const both = normaliseChain(payload({ ...base, bidPrice: 2, bid: 9, askPrice: 3, ask: 9, lastPrice: 2.5, last: 9 }), 'SPY', 1).contracts[0];
  assert.deepEqual([both.bid, both.ask, both.last], [2, 3, 2.5]);
  // An index chain answered as "SPX" for a "$SPX" request is the same chain.
  assert.equal(normaliseChain({ ...payload(base), symbol: 'SPX', isIndex: true }, '$SPX', 1).isIndex, true);
  assert.throws(() => normaliseChain(payload(base), 'QQQ', 1), /chain-symbol-mismatch/);
});

// ---- (3) expiration chain --------------------------------------------------------------------
test('expiration chain: `expiration` (schema) and `expirationDate` (example) both read, with expiration and settlement types', async () => {
  const list = normaliseExpirationChain({ status: 'SUCCESS', expirationList: [
    { expirationDate: '2026-11-20', daysToExpiration: 29, expirationType: 'S', standard: true, settlementType: 'P', optionRoots: 'SPY' },
    { expiration: '2026-10-23', daysToExpiration: 1, expirationType: 'W', standard: true, settlementType: 'P', optionRoots: 'SPY' },
    { expiration: '2026-10-30', daysToExpiration: 8, expirationType: 'M', standard: false, settlementType: 'A', optionRoots: 'SPX,SPXW' },
    { expiration: 'bad', expirationType: 'W' } ] });
  assert.deepEqual(list.map(x => [x.date, x.dte, x.type, x.settlement, x.standard]), [['2026-10-23', 1, 'W', 'PM', true], ['2026-10-30', 8, 'M', 'AM', false], ['2026-11-20', 29, 'S', 'PM', true]]);
  assert.equal(list[1].typeLabel, 'end of month'); assert.deepEqual(list[1].roots, ['SPX', 'SPXW']);
  assert.deepEqual(normaliseExpirationChain({}), []);
  const f = await fakeSchwab({ routes: { '/marketdata/v1/expirationchain': u => [200, { expirationList: [{ expirationDate: '2026-10-23', expirationType: 'W', settlementType: 'P' }], symbol: u.searchParams.get('symbol') }] } });
  const { src } = await startSource(f);
  assert.deepEqual((await src.expirations('QQQ')).map(x => [x.date, x.type, x.settlement]), [['2026-10-23', 'W', 'PM']]);
  assert.ok(f.calls.api.some(c => c === '/marketdata/v1/expirationchain?symbol=QQQ'));
  await src.stop(); f.close();
});

// ---- (4) market hours ------------------------------------------------------------------------
test('market hours: equity/option/future for today…+1 year, cached per day; past dates keep the configured table', async () => {
  // The spec's GET /markets example (2022-04-14), plus a closed future product.
  const example = { equity: { EQ: { date: '2022-04-14', marketType: 'EQUITY', product: 'EQ', productName: 'equity', isOpen: true, sessionHours: {
    preMarket: [{ start: '2022-04-14T07:00:00-04:00', end: '2022-04-14T09:30:00-04:00' }], regularMarket: [{ start: '2022-04-14T09:30:00-04:00', end: '2022-04-14T16:00:00-04:00' }], postMarket: [{ start: '2022-04-14T16:00:00-04:00', end: '2022-04-14T20:00:00-04:00' }] } } },
    option: { IND: { date: '2022-04-14', productName: 'index option', isOpen: true, sessionHours: { regularMarket: [{ start: '2022-04-14T09:30:00-04:00', end: '2022-04-14T16:15:00-04:00' }] } } },
    future: { '/ES': { date: '2022-04-15', productName: 'E-mini S&P 500', isOpen: false } } };
  const h = normaliseMarketHours(example), eq = h.equity.EQ;
  assert.deepEqual(eq.sessions.regular, [[Date.UTC(2022, 3, 14, 13, 30), Date.UTC(2022, 3, 14, 20, 0)]]);
  assert.equal(hoursPhase(eq, Date.UTC(2022, 3, 14, 12, 0)), 'pre'); // 08:00 New York
  assert.equal(hoursPhase(eq, Date.UTC(2022, 3, 14, 13, 30)), 'regular'); // 09:30 exactly
  assert.equal(hoursPhase(eq, Date.UTC(2022, 3, 14, 20, 0)), 'post'); // 16:00 exactly
  assert.equal(hoursPhase(eq, Date.UTC(2022, 3, 15, 0, 0)), 'closed'); // 20:00
  assert.equal(hoursPhase(h.option.IND, Date.UTC(2022, 3, 14, 20, 10)), 'regular'); // index options to 16:15
  assert.equal(hoursPhase(h.future['/ES'], Date.UTC(2022, 3, 15, 14, 0)), 'closed'); // Good Friday: isOpen false
  // The calendar: one request per date; past and > 1 year ahead are not asked (configured table).
  const asked = [], now = Date.UTC(2026, 9, 22, 14, 0), api = { marketHours: async (markets, date) => { asked.push(markets.join(',') + ' ' + date); return { equity: { EQ: { ...example.equity.EQ, date } } }; } };
  const cal = new MarketCalendar(api, { now: () => now });
  assert.equal((await cal.day('2026-10-22')).hours.equity.EQ.date, '2026-10-22');
  await cal.day('2026-10-22'); await cal.day('2027-10-22');
  assert.equal(await cal.day('2026-10-21'), null); // yesterday
  assert.equal(await cal.day('2027-10-24'), null); // beyond one year
  assert.deepEqual(asked, ['equity,option,future 2026-10-22', 'equity,option,future 2027-10-22']);
  // A failure returns null (configured table) and is not retried for 10 minutes.
  let t = now; const bad = new MarketCalendar({ marketHours: async () => { asked.push('x'); throw Error('http-500'); } }, { now: () => t });
  assert.equal(await bad.day(), null); assert.equal(await bad.day(), null); assert.equal(bad.error(), 'http-500');
  t += 11 * 60e3; await bad.day(); assert.equal(asked.filter(a => a === 'x').length, 2);
  // The source puts today's phases (or the configured fallback) into its facts, and the capability matrix states them.
  const f = await fakeSchwab({ routes: { '/marketdata/v1/markets': u => [200, { equity: { EQ: { date: u.searchParams.get('date'), productName: 'equity', isOpen: true, sessionHours: { regularMarket: [{ start: iso(Date.now() - 3600e3), end: iso(Date.now() + 3600e3) }] } } } }] } });
  const s = await startSource(f);
  await until(() => s.facts()?.hours?.source === 'schwab');
  assert.ok(f.calls.api.some(c => c.startsWith('/marketdata/v1/markets?markets=equity%2Coption%2Cfuture&date=' + nyDate(Date.now()))));
  assert.equal(s.facts().hours.products['equity:EQ'].phase, 'regular');
  const aapl = makeInstrument('US', 'AAPL', { type: 'Stock' });
  const row = capabilityMatrix('schwab', aapl, { hours: { source: 'schwab', date: s.facts().hours.date, phase: 'regular', name: 'equity' } }).get('session');
  assert.equal(row.state, 'yes'); assert.match(row.reason, /Schwab market hours for .* regular session/);
  assert.equal(capabilityMatrix('schwab', aapl, { hours: { source: 'configured', reason: 'Schwab market hours unavailable: http-404' } }).get('session').state, 'conditional');
  assert.match(capabilityMatrix('schwab', aapl, { hours: { source: 'schwab', date: 'd', phase: 'regular' }, securityStatus: 'Halted' }).get('session').reason, /security status Halted/);
  await s.src.stop(); f.close();
});

// ---- (5) LEVELONE_EQUITIES -------------------------------------------------------------------
test('LEVELONE_EQUITIES: fields 9–12, 17, 18, 32, 33 and the delayed flag per symbol', async () => {
  for (const n of [9, 10, 11, 12, 17, 18, 32, 33]) assert.ok(EQUITY_QUOTE_FIELDS.split(',').includes(String(n)), 'field ' + n);
  assert.deepEqual(equityFields({ key: 'SCHW', delayed: true, 9: 300, 10: 151.48, 11: 146.15, 12: 142.41, 17: 146.43, 18: 7.401, 32: 'Halted', 33: 149.811 }),
    { lastSize: 300, high: 151.48, low: 146.15, close: 142.41, open: 146.43, netChange: 7.401, mark: 149.811, status: 'Halted', delayed: true });
  const f = await fakeSchwab(), { src, lines, facts } = await startSource(f, pinned(Date.UTC(2026, 10, 3, 15))); // the source's clock: Tuesday November 3, 10:00 ET (inside the session)
  src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); src.send({ op: 'sub', id: 2, ex: 'US', sym: 'AAPL' });
  await until(() => f.calls.ws.filter(r => r.service === 'LEVELONE_EQUITIES').length === 2);
  assert.equal(f.calls.ws.find(r => r.service === 'LEVELONE_EQUITIES').parameters.fields, EQUITY_QUOTE_FIELDS);
  const m = new Market('US:SPY'); src.onLine(l => { if (l[1] === 'US:SPY') m.apply(l); });
  const t = Date.now();
  f.push({ data: [{ service: 'LEVELONE_EQUITIES', timestamp: t, content: [
    { key: 'SPY', delayed: false, assetMainType: 'EQUITY', 1: 512.3, 2: 512.32, 3: 512.31, 4: 8, 5: 1, 8: 72756709, 9: 200, 10: 512.55, 11: 509.1, 12: 510.0, 17: 510.5, 18: 2.31, 32: 'Normal', 33: 512.31, 34: t, 35: t },
    { key: 'AAPL', delayed: true, 3: 183.8, 12: 180, 32: 'Halted' }] }] });
  await until(() => facts()?.delayed?.AAPL === true && m.stats.settle != null);
  assert.equal(facts().delayed.SPY, false); assert.equal(facts().quotes.AAPL.status, 'Halted'); assert.equal(facts().quotes.SPY.mark, 512.31);
  assert.deepEqual([m.stats.high, m.stats.low, m.stats.open, m.stats.settle], [51255, 50910, 51050, 51000]); // ticks of 0.01
  // Field 12 arrives undated; seen inside Tuesday's session it is dated Monday November 2 (tests/desk-schwab-previous-close.test.mjs has the Monday and weekend cases).
  assert.deepEqual(lines.find(l => l[0] === 'SP' && l[1] === 'US:SPY'), ['SP', 'US:SPY', 510, 'previous-close', '2026-11-02', t * 1000, 'U']);
  // A 0 high/low/open (no regular-session trade yet) is not sent.
  f.push({ data: [{ service: 'LEVELONE_EQUITIES', timestamp: t, content: [{ key: 'AAPL', 10: 0, 17: 0 }] }] });
  await new Promise(r => setTimeout(r, 60));
  assert.ok(!lines.some(l => (l[0] === 'HI' || l[0] === 'OP') && l[1] === 'US:AAPL'));
  // Real time / delayed per symbol in the capability matrix.
  const aapl = makeInstrument('US', 'AAPL', { type: 'Stock' }), spy = makeInstrument('US', 'SPY', { type: 'ETF' });
  assert.equal(capabilityMatrix('schwab', aapl, { delayed: facts().delayed.AAPL }).get('realtime').state, 'conditional');
  assert.equal(capabilityMatrix('schwab', spy, { delayed: facts().delayed.SPY }).get('realtime').state, 'yes');
  await src.stop(); f.close();
});

// ---- (6) entitlement and streamer codes ------------------------------------------------------
test('entitlement facts: LOGIN status, level2Permissions, mktDataPermission; codes 12, 19 and 30 with clear messages', async () => {
  assert.deepEqual(loginFacts('server=s0166bdv-1;status=PN'), { status: 'PN', server: 's0166bdv-1' });
  assert.deepEqual(loginFacts('ok'), { status: null, server: null });
  assert.deepEqual(entitlementFacts({ offers: [{ level2Permissions: false, mktDataPermission: 'NP' }, { level2Permissions: true }] }), { level2: true, mktData: 'NP' });
  assert.deepEqual(entitlementFacts({ offers: { level2Permissions: false } }), { level2: false, mktData: null });
  assert.deepEqual(entitlementFacts({}), { level2: null, mktData: null });
  const f = await fakeSchwab({ pref: { offers: [{ level2Permissions: false, mktDataPermission: 'NP' }] } }), s = await startSource(f);
  await until(() => s.facts()?.login);
  assert.deepEqual([s.facts().login.status, s.facts().login.text, s.facts().level2, s.facts().mktData], ['NP', 'Non-Professional', false, 'NP']);
  const aapl = makeInstrument('US', 'AAPL', { type: 'Stock' });
  const cm = capabilityMatrix('schwab', aapl, { login: s.facts().login, level2: false, mktData: 'NP' });
  assert.equal(cm.get('entitlement').state, 'yes'); assert.match(cm.get('entitlement').reason, /LOGIN status NP \(Non-Professional\) · mktDataPermission NP · level2Permissions false/);
  assert.equal(cm.get('depth').state, 'no'); assert.match(featureState(cm, 'dom').reason, /level2Permissions false/);
  // Code 19: symbol limit on an ADD — the refused keys are named.
  s.src.send({ op: 'sub', id: 1, ex: 'US', sym: 'IBM' });
  await until(() => f.calls.ws.some(r => r.service === 'CHART_EQUITY' && r.parameters.keys === 'IBM'));
  const add = f.calls.ws.find(r => r.service === 'CHART_EQUITY' && r.parameters.keys === 'IBM');
  f.push({ response: [{ service: 'CHART_EQUITY', command: 'ADD', requestid: add.requestid, content: { code: 19, msg: 'REACHED_SYMBOL_LIMIT' } }] });
  await until(() => s.facts()?.symbolLimit);
  assert.deepEqual([s.facts().symbolLimit.service, s.facts().symbolLimit.keys], ['CHART_EQUITY', ['IBM']]);
  assert.ok(s.logs.some(t => /symbol limit reached \(code 19\).*CHART_EQUITY: IBM/.test(t)));
  // Code 30: streaming stopped — reported, back to polling, and the streamer is retried.
  s.src.retryDelays = [0.05];
  f.push({ response: [{ service: 'ADMIN', command: 'LOGIN', requestid: '0', content: { code: 30, msg: 'Stop streaming due to empty subscription' } }] });
  await until(() => s.lines.some(l => l[0] === 'S' && /code 30/.test(l[3] || '')));
  await until(() => f.calls.ws.filter(r => r.command === 'LOGIN').length === 2); // retried
  assert.equal(s.facts().notice.code, 30);
  // Code 12: another connection took over — reported, no automatic retry (it would close the other connection).
  await until(() => s.src.streaming());
  f.push({ response: [{ service: 'ADMIN', command: 'NOTIFY', requestid: '0', content: { code: 12, msg: 'Max connections reached' } }] });
  await until(() => s.lines.some(l => l[0] === 'S' && /another connection took over/.test(l[3] || '')));
  await new Promise(r => setTimeout(r, 300));
  assert.equal(f.calls.ws.filter(r => r.command === 'LOGIN').length, 2);
  assert.equal(s.src.streaming(), false); assert.equal(s.facts().notice.code, 12);
  await s.src.stop(); f.close();
  // Code 12 on LOGIN itself: same handling.
  const g = await fakeSchwab({ loginReply: { code: 12, msg: 'Max connections reached' } }), s2 = await startSource(g);
  assert.ok(s2.lines.some(l => l[0] === 'S' && l[1] === 'connected' && /another connection took over/.test(l[3])));
  await new Promise(r => setTimeout(r, 200)); assert.equal(g.calls.ws.filter(r => r.command === 'LOGIN').length, 1);
  await s2.src.stop(); g.close();
});

// ---- (7) LEVELONE_OPTIONS near-ATM subset ----------------------------------------------------
test('LEVELONE_OPTIONS: small near-ATM subset, live IV/Greeks/OI/volume between chain polls, unsigned call/put flow', async () => {
  // §11.9: 10 volatility (percent), 9 open interest, 8 volume, 28–32 Greeks.
  assert.deepEqual(optionFields({ key: 'SPY   261022C00580000', 2: 1.2, 3: 1.25, 8: 150, 9: 4200, 10: 18.5, 28: 0.52, 29: 0.031, 30: -0.4, 31: 0.05, 32: 0.01, delayed: false }),
    { key: 'SPY   261022C00580000', bid: 1.2, ask: 1.25, volume: 150, oi: 4200, iv: 0.185, delta: 0.52, gamma: 0.031, theta: -0.4, vega: 0.05, rho: 0.01, delayed: false, putCall: 'CALL' });
  const now = Date.parse('2026-11-04T15:00:00Z'), today = nyDate(now), next = nyDate(now + 7 * DAY), yymmdd = d => d.slice(2).replace(/-/g, ''); // Wednesday, 10:00 New York
  const sym = (exp, pc, k) => 'SPY   ' + yymmdd(exp) + pc + String(k * 1000).padStart(8, '0');
  const contracts = [];
  for (const exp of [today, next]) for (let k = 570; k <= 590; k++) for (const pc of ['C', 'P'])
    contracts.push({ symbol: sym(exp, pc, k), expiration_date: exp, put_call: pc === 'C' ? 'CALL' : 'PUT', strike: k, multiplier: 100, delta: 0.5, gamma: 0.01, theta: -0.1, vega: 0.1, rho: 0.01, open_interest: 100, volume: 10, iv: 0.2, non_standard: false });
  contracts.push({ symbol: 'SPY 2026-10-22C580', expiration_date: today, put_call: 'CALL', strike: 580, multiplier: 100 }); // not a Schwab option symbol: never subscribed
  const chain = { underlying: 'SPY', spot: 580.3, capturedAt: now - 1000, contracts };
  const keys = liveOptionKeys(chain, { strikes: 3, expirations: 1, now });
  assert.deepEqual(keys.sort(), [579, 580, 581].flatMap(k => [sym(today, 'C', k), sym(today, 'P', k)]).sort()); // 0DTE, 3 strikes nearest 580.3, calls and puts
  assert.equal(liveOptionKeys(chain, { strikes: 2, expirations: 2, now }).length, 8);
  // After the close the day's contracts are expired: the subset moves to the next expiry.
  assert.ok(liveOptionKeys(chain, { strikes: 3, expirations: 1, now: Date.parse('2026-11-04T21:30:00Z') }).every(k => k.includes(yymmdd(next))));
  // GexService wiring with a stand-in streamer source.
  const watched = new Map(), released = [];
  const schwab = { streaming: () => true, watchOptions(ks, fn) { for (const k of ks) watched.set(k, fn); return sub => { for (const k of sub) { watched.delete(k); released.push(k); } }; } };
  const service = { settings: { schwab: { optionStream: { strikes: 3 } } }, sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, markets: new Map() };
  const gex = new GexService(service), entry = { chain, at: now - 1000 };
  gex.liveOptions('SPY', entry);
  assert.equal(watched.size, 6);
  const k580c = sym(today, 'C', 580), k580p = sym(today, 'P', 580);
  watched.get(k580c)({ key: k580c, putCall: 'CALL', volume: 100, oi: 5000, gamma: 0.05, iv: 0.25 }, now);
  watched.get(k580c)({ key: k580c, putCall: 'CALL', volume: 130 }, now + 1000);
  watched.get(k580p)({ key: k580p, putCall: 'PUT', volume: 40 }, now + 1000);
  watched.get(k580p)({ key: k580p, putCall: 'PUT', volume: 45 }, now + 2000);
  watched.get(k580p)({ key: k580p, putCall: 'PUT', volume: 3 }, now + 3000); // session restarted: +3
  const live = gex.applyLive('SPY', entry);
  const c = contracts.find(x => x.symbol === k580c);
  assert.deepEqual([c.gamma, c.open_interest, c.iv, c.volume], [0.05, 5000, 0.25, 130]);
  assert.equal(live.updated, 2); assert.equal(live.symbols, 6);
  const flowTotals = live.flow.rows.reduce((a, r) => [a[0] + r[1], a[1] + r[2]], [0, 0]);
  assert.deepEqual(flowTotals, [30, 8]); // calls 100→130; puts 40→45, then a restart to 3
  // The chain recentres (spot moved): the subset follows; settings off → everything released.
  gex.liveOptions('SPY', { chain: { ...chain, spot: 586.2 }, at: now });
  assert.ok(watched.has(sym(today, 'C', 586)) && !watched.has(k580c)); assert.equal(watched.size, 6);
  service.settings.schwab.optionStream.enabled = false; gex.liveOptions('SPY', entry);
  assert.equal(watched.size, 0);
  // QQQ/SPY only by default; another underlying gets no subset.
  service.settings.schwab.optionStream = {}; assert.equal(gex.liveOptions('AAPL', entry), null); assert.equal(watched.size, 0);
  // The source subscribes LEVELONE_OPTIONS with the documented fields and routes records.
  const f = await fakeSchwab(), s = await startSource(f), got = [];
  const release = s.src.watchOptions([k580c, 'not-an-option'], r => got.push(r));
  await until(() => f.calls.ws.some(r => r.service === 'LEVELONE_OPTIONS'));
  const req = f.calls.ws.find(r => r.service === 'LEVELONE_OPTIONS');
  assert.deepEqual([req.parameters.keys, req.parameters.fields], [k580c, OPTION_FIELDS]);
  f.push({ data: [{ service: 'LEVELONE_OPTIONS', timestamp: now, content: [{ key: k580c, 9: 7000, 29: 0.04 }] }] });
  await until(() => got.length === 1); assert.deepEqual([got[0].oi, got[0].gamma], [7000, 0.04]);
  release(); await until(() => f.calls.ws.some(r => r.service === 'LEVELONE_OPTIONS' && r.command === 'UNSUBS'));
  await s.src.stop(); f.close();
});

// ---- (8) index chains ------------------------------------------------------------------------
function indexChain(symbol, spot) {
  const today = nyDate(Date.now() + 3 * DAY), map = side => {
    const strikes = {};
    for (let k = Math.round(spot / 5) * 5 - 100; k <= Math.round(spot / 5) * 5 + 100; k += 5) strikes[k.toFixed(1)] = [{ putCall: side, symbol: 'SPXW  ' + today.slice(2).replace(/-/g, '') + side[0] + String(k * 1000).padStart(8, '0'), strikePrice: k, multiplier: 100, delta: 0.5, gamma: 0.002 * Math.exp(-(((k - spot) / 40) ** 2)), theta: -1, vega: 1, rho: 0.1, openInterest: 1000 + (side === 'CALL' ? (k > spot ? 4000 : 0) : (k < spot ? 4000 : 0)), daysToExpiration: 0, bidPrice: 1, askPrice: 1.1 }];
    return { [today + ':0']: strikes };
  };
  return { symbol, underlyingPrice: spot, isIndex: true, isDelayed: false, underlying: { last: spot }, callExpDateMap: map('CALL'), putExpDateMap: map('PUT') };
}
test('ES/NQ gamma: SPY/QQQ only as installed; with index chains turned on, $SPX/$NDX used when the capability check passes (no ETF ratio), otherwise stated and the ETF route used', async () => {
  assert.deepEqual(INDEX_FOR_FUTURE, { ES: '$SPX', MES: '$SPX', NQ: '$NDX', MNQ: '$NDX' });
  let spxPrice = 5800, spxOiZero = false;
  const zeroOi = ch => { for (const m of [ch.callExpDateMap, ch.putExpDateMap]) for (const e of Object.values(m)) for (const rows of Object.values(e)) for (const c of rows) c.openInterest = 0; return ch; };
  const f = await fakeSchwab({ routes: {
    '/marketdata/v1/chains': u => { const s = u.searchParams.get('symbol'); return s === '$SPX' ? [200, spxOiZero ? zeroOi(indexChain('$SPX', spxPrice)) : indexChain('$SPX', spxPrice)] : s === '$NDX' ? [400, { errors: [{ status: '400', title: 'not entitled' }] }] : [404, {}]; },
  } });
  // Quotes: $SPX near ES; $NDX near NQ (its chain then fails).
  const dir = mkdtempSync(join(tmpdir(), 'schwabix-'));
  const { DeskService } = await import('../server/desk/service.mjs');
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const svc = new DeskService({ runtime: dir, bridgeExe: '/none', bridgeConfig: '/none', simulatorOptions: { historyHours: 0.1 }, schwabOptions: { store: new MemoryCredStore({ [SCHWAB_TARGET]: token() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, log: () => {} } });
  svc.sources.get('schwab').api.quotes = async syms => Object.fromEntries(syms.map(s => [s, { quote: { lastPrice: s === '$SPX' ? spxPrice : s === '$NDX' ? 20500 : 100 } }]));
  await svc.start(); await svc.connect('schwab');
  const es = new Market('CME:ESZ6'); es.id = 'rithmic|CME:ESZ6'; es.source = 'rithmic'; svc.markets.set(es.id, es);
  es.apply(['T', 'CME:ESZ6', 'U', Date.now() * 1000, 5830, 1, 'B', '', '', '', 0, 0, 0, 0]);
  // As installed (Kevin, 2026-11-11): ES converts from SPY and NQ from QQQ, always. The index chain is never asked.
  const asInstalled = await svc.gex.refresh(es.id, 'schwab');
  assert.match(asInstalled.reason, /SPY chain: http-404/); assert.doesNotMatch(asInstalled.reason, /\$SPX/); assert.equal(svc.gex.indexCaps.size, 0);
  assert.equal(f.calls.api.filter(c => c.includes('symbol=%24SPX')).length, 0);
  // Turned on (settings.schwab.indexChains true): the index chain is tried first.
  svc.settings.schwab.indexChains = true; svc.gex.chains.clear();
  const r = await svc.gex.refresh(es.id, 'schwab');
  assert.equal(r.status, 'ok', r.reason); assert.equal(r.chainSymbol, '$SPX'); assert.equal(r.ratio, 1);
  assert.match(r.reason, /levels at \$SPX strikes \(index options, no ETF ratio; ESZ6 − \$SPX = 30\.00 basis not applied\)/);
  assert.match(r.method.projection, /index strikes/);
  const wall = r.levels.find(l => l.kind === 'call_wall'); assert.equal(wall.price, wall.source); // no projection
  assert.equal(svc.gex.indexCaps.get('$SPX').state, 'works');
  const ch = await svc.gex.chainFor(es.id); assert.equal(ch.underlying, '$SPX'); assert.ok(ch.chain); assert.equal(ch.ratio, 1);
  // NQ: the $NDX chain is refused → failed for INDEX_RETRY_MS, stated; the QQQ route answers (here: no QQQ chain → unavailable, with both reasons).
  const nq = new Market('CME:NQZ6'); nq.id = 'rithmic|CME:NQZ6'; nq.source = 'rithmic'; svc.markets.set(nq.id, nq);
  nq.apply(['T', 'CME:NQZ6', 'U', Date.now() * 1000, 20600, 1, 'B', '', '', '', 0, 0, 0, 0]);
  const n = await svc.gex.refresh(nq.id, 'schwab');
  assert.equal(n.status, 'unavailable'); assert.match(n.reason, /QQQ chain: http-404 · \$NDX chain not used: \$NDX chain: http-400/);
  assert.equal(svc.gex.indexCaps.get('$NDX').state, 'failed');
  const before = f.calls.api.filter(c => c.includes('symbol=%24NDX')).length;
  await svc.gex.refresh(nq.id, 'schwab'); // the failure holds for now: no new $NDX request
  assert.equal(f.calls.api.filter(c => c.includes('symbol=%24NDX')).length, before);
  // An index far from the future fails the check before any chain request (e.g. a wrong mapping or a bad quote).
  svc.gex.indexCaps.clear(); svc.gex.chains.clear(); spxPrice = 3000;
  const far = await svc.gex.fromIndex(es.id, 'ESZ6', '$SPX');
  assert.match(far.reason, /\$SPX 3000 is not within 5 % of ESZ6 5830/);
  // An index chain whose contracts carry no open interest (Schwab's $NDX chain on October 21: OI on 19 of 4,614) would give a
  // zero GEX profile: the check fails, it is stated, and the ETF route answers.
  svc.gex.indexCaps.clear(); svc.gex.chains.clear(); spxPrice = 5800; spxOiZero = true;
  const noOi = await svc.gex.fromIndex(es.id, 'ESZ6', '$SPX');
  assert.match(noOi.reason, /\$SPX chain has open interest on only 0 of \d+ selected contracts/); assert.equal(svc.gex.indexCaps.get('$SPX').state, 'failed');
  spxOiZero = false;
  // Turned off again: the ETF route only.
  svc.settings.schwab.indexChains = false; svc.gex.indexCaps.clear(); spxPrice = 5800;
  const etfOnly = await svc.gex.refresh(es.id, 'schwab'); assert.doesNotMatch(etfOnly.reason, /\$SPX/); assert.equal(svc.gex.indexCaps.size, 0);
  await svc.stop(); f.close(); rmSync(dir, { recursive: true });
});

// ---- (9) previous close, (10) movers ---------------------------------------------------------
test('price history asks needPreviousClose and gives the previous close; movers are the top 10', async () => {
  // The source's clock is pinned to Tuesday November 3, 2026, 10:00 ET; the stand-in answers Monday's close (16:00 EST = 21:00Z) — a previous close dated
  // any other day is no longer sent dated (tests/desk-schwab-previous-close.test.mjs), so a clock-dependent expectation would fail at a weekend.
  const prev = '2026-11-02', pcDate = Date.UTC(2026, 10, 2, 21);
  const f = await fakeSchwab({ routes: {
    '/marketdata/v1/pricehistory': u => [200, { symbol: u.searchParams.get('symbol'), previousClose: 579.12, previousCloseDate: pcDate, candles: [{ datetime: 1791000000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }] }],
    '/marketdata/v1/movers/%24SPX': u => [200, { screeners: Array.from({ length: 12 }, (_, i) => ({ symbol: 'S' + i, description: 'Name ' + i, direction: 'up', last: 10 + i, change: 1.5 + i, totalVolume: 1000 * (12 - i) })), sort: u.searchParams.get('sort') }],
  } });
  const { src, lines } = await startSource(f, pinned(Date.UTC(2026, 10, 3, 15)));
  src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' });
  src.send({ op: 'bars', id: 9, ex: 'US', sym: 'SPY', type: 'minute', start: 1790999000, end: 1791000100 });
  src.send({ op: 'bars', id: 10, ex: 'US', sym: 'SPY', type: 'daily', start: 1790000000, end: 1791000100 });
  await until(() => lines.some(l => l[0] === 'BARE' && l[1] === 10));
  const hist = f.calls.api.filter(c => c.startsWith('/marketdata/v1/pricehistory'));
  assert.ok(hist.length >= 2 && hist.every(c => new URL('http://x' + c).searchParams.get('needPreviousClose') === 'true'));
  assert.deepEqual(lines.find(l => l[0] === 'SP' && l[3] === 'previous-close' && l[4]), ['SP', 'US:SPY', 579.12, 'previous-close', prev, pcDate * 1000, 'H']);
  const m = new Market('US:SPY'); m.apply(lines.find(l => l[0] === 'SP' && l[4])); assert.equal(m.stats.settle, 57912); assert.equal(m.stats.settleDate, prev);
  const mv = await src.movers('$SPX', { sort: 'PERCENT_CHANGE_UP' });
  assert.equal(mv.rows.length, 10); assert.deepEqual(mv.rows[0], { symbol: 'S0', description: 'Name 0', last: 10, netChange: null, change: 1.5, direction: 'up', volume: 12000, trades: null, share: null });
  assert.ok(f.calls.api.some(c => c === '/marketdata/v1/movers/%24SPX?sort=PERCENT_CHANGE_UP&frequency=0'));
  await assert.rejects(src.movers('$NOPE'), /unknown movers index/);
  await assert.rejects(src.movers('$SPX', { frequency: 7 }), /invalid movers request/);
  assert.deepEqual(normaliseMovers({ screeners: [{ symbol: 'x', lastPrice: 2, netPercentChange: -0.01, volume: 5 }] })[0], { symbol: 'X', description: '', last: 2, netChange: null, change: -1, direction: null, volume: 5, trades: null, share: null });
  await src.stop(); f.close();
});

// ---- (11) level-2 books ----------------------------------------------------------------------
test('BOOK snapshot parsing keeps each level\'s market makers (§11.13 sub-field 3: id, size, quote time), largest first; array and object forms', () => {
  const t = 1761840000000; // 2025-10-30T16:00:00Z, ms
  // Level 183.74: makers NSDQ 200 then ARCA 100 (array form); 183.75: object-form makers EDGX 50, NSDQ 450 (out of size order) and one without an id (dropped).
  const rec = { key: 'AAPL', 1: t, 2: [{ 0: 183.74, 1: 300, 2: 2, 3: [['NSDQ', 200, t + 1], ['ARCA', 100, t + 2]] }, { 0: 183.75, 1: 500, 2: 3, 3: [{ 0: 'EDGX', 1: 50, 2: t + 3 }, { 0: 'NSDQ', 1: 450, 2: t + 4 }, { 1: 7, 2: t }] }],
    3: [[183.8, 200, 1, []], [183.76, 100, 1], [0, 0, 0, []]] }; // an ask level without sub-field 3, and a zero level (dropped)
  assert.deepEqual(bookSnapshot(rec), { time: t,
    bids: [[183.75, 500, 3, [['NSDQ', 450, t + 4], ['EDGX', 50, t + 3]]], [183.74, 300, 2, [['NSDQ', 200, t + 1], ['ARCA', 100, t + 2]]]],
    asks: [[183.76, 100, 1, []], [183.8, 200, 1, []]] });
});

test('mergeBooks: two venues added per price (overlapping and disjoint levels), counts summed, makers tagged and ordered, a stale venue left out', () => {
  const tQ = 1761840000000, tN = tQ + 400;
  // Nasdaq (received at 1,000 ms): bids 100.00 = 300 in 2 quotes (NSDQ 200, ARCA 100), 99.99 = 50 (NSDQ 50); ask 100.01 = 120 (NSDQ 120).
  // NYSE (received at 1,500 ms): bids 100.00 = 400 in 1 quote (ARCX 400), 99.98 = 10 (no maker list); ask 100.02 = 70 (NYSE 70).
  const Q = { snap: { time: tQ, bids: [[100, 300, 2, [['NSDQ', 200, tQ], ['ARCA', 100, tQ]]], [99.99, 50, 1, [['NSDQ', 50, tQ]]]], asks: [[100.01, 120, 1, [['NSDQ', 120, tQ]]]] }, recvMs: 1000 };
  const N = { snap: { time: tN, bids: [[100, 400, 1, [['ARCX', 400, tN]]], [99.98, 10, 1, []]], asks: [[100.02, 70, 1, [['NYSE', 70, tN]]]] }, recvMs: 1500 };
  // Both fresh (now 2,000 ms): 100.00 → 300 + 400 = 700 shares in 2 + 1 = 3 quotes, makers largest first ARCX 400 (N), NSDQ 200 (Q), ARCA 100 (Q);
  // 99.99 and 99.98 one venue each; asks 100.01 then 100.02 (lowest first); time = the newer snapshot (NYSE).
  const both = mergeBooks(new Map([['Q', Q], ['N', N]]), 2000);
  assert.deepEqual(both, { time: tN, venues: { Q: tQ, N: tN }, stale: [],
    bids: [[100, 700, 3, [['N', 'ARCX', 400, tN], ['Q', 'NSDQ', 200, tQ], ['Q', 'ARCA', 100, tQ]]], [99.99, 50, 1, [['Q', 'NSDQ', 50, tQ]]], [99.98, 10, 1, []]],
    asks: [[100.01, 120, 1, [['Q', 'NSDQ', 120, tQ]]], [100.02, 70, 1, [['N', 'NYSE', 70, tN]]]] });
  // Nasdaq's snapshot is 15,001 ms old at 16,001 ms: over the 15 s window → left out; NYSE (14,501 ms) stays. Exactly 15,000 ms old (at 16,000) is still in.
  assert.equal(BOOK_STALE_MS, 15000);
  const one = mergeBooks({ Q, N }, 16001);
  assert.deepEqual(one, { time: tN, venues: { N: tN }, stale: ['Q'], bids: [[100, 400, 1, [['N', 'ARCX', 400, tN]]], [99.98, 10, 1, []]], asks: [[100.02, 70, 1, [['N', 'NYSE', 70, tN]]]] });
  assert.deepEqual(mergeBooks({ Q, N }, 16000).stale, []);
  // A custom window: 400 ms → both out at 2,000 (ages 1,000 and 500): an empty merge, both named stale.
  assert.deepEqual(mergeBooks({ Q, N }, 2000, 400), { time: 0, venues: {}, stale: ['Q', 'N'], bids: [], asks: [] });
});

test('NASDAQ_BOOK + NYSE_BOOK only with level2Permissions: the merged image with makers, one a second per symbol; a silent venue drops out, every venue silent empties the book, a reconnect starts over; venue facts; old-format lines unchanged', async () => {
  const t = 1761840000000, clock = { now: Date.now() };
  // Nasdaq: bids 183.75 = 500 in 3 quotes (NSDQ 300, EDGX 150, BATS 50), 183.74 = 300 in 2 (no list); asks 183.80 = 200, 183.76 = 100 (NSDQ 100).
  const nasdaq = { key: 'AAPL', 1: t, 2: [{ 0: 183.74, 1: 300, 2: 2, 3: [] }, { 0: 183.75, 1: 500, 2: 3, 3: [['NSDQ', 300, t], ['EDGX', 150, t + 1], ['BATS', 50, t + 2]] }], 3: [[183.8, 200, 1, []], [183.76, 100, 1, [['NSDQ', 100, t + 3]]], [0, 0, 0, []]] };
  // NYSE (snapshot 400 ms later): bids 183.75 = 250 in 1 quote (ARCA 250), 183.73 = 40; ask 183.76 = 60 (ARCA 60).
  const nyse = { key: 'AAPL', 1: t + 400, 2: [[183.75, 250, 1, [['ARCA', 250, t + 400]]], [183.73, 40, 1, []]], 3: [[183.76, 60, 1, [['ARCA', 60, t + 401]]]] };
  // The coalescing window is 200 ms here (1,000 ms on the desk): a second venue's snapshot inside the window goes out at the window's end.
  const f = await fakeSchwab({ pref: { offers: [{ level2Permissions: true, mktDataPermission: 'NP' }] } }), s = await startSource(f, { now: () => clock.now, bookCoalesceMs: 200 });
  s.src.send({ op: 'sub', id: 1, ex: 'US', sym: 'AAPL' });
  await until(() => f.calls.ws.filter(r => r.service === 'NASDAQ_BOOK' || r.service === 'NYSE_BOOK').length === 2);
  const m = new Market('US:AAPL'); s.src.onLine(l => { if (l[1] === 'US:AAPL') m.apply(l); });
  const qi = () => s.lines.filter(l => l[0] === 'QI');
  f.push({ data: [{ service: 'NASDAQ_BOOK', timestamp: t, content: [nasdaq] }] });
  await until(() => qi().length === 1);
  // One venue: its own levels, makers tagged Q with quote times in µs, field 6 names the venue with its snapshot time (µs).
  assert.deepEqual(qi()[0], ['QI', 'US:AAPL', 0, t * 1000,
    [[183.75, 500, 3, 0, [['Q', 'NSDQ', 300, t * 1000], ['Q', 'EDGX', 150, (t + 1) * 1000], ['Q', 'BATS', 50, (t + 2) * 1000]]], [183.74, 300, 2, 0, []]],
    [[183.76, 100, 1, 0, [['Q', 'NSDQ', 100, (t + 3) * 1000]]], [183.8, 200, 1, 0, []]], { Q: t * 1000 }]);
  f.push({ data: [{ service: 'NYSE_BOOK', timestamp: t + 400, content: [nyse] }] });
  await until(() => qi().length === 2);
  // Both venues: 183.75 → 500 + 250 = 750 shares in 3 + 1 = 4 quotes (NSDQ 300, ARCA 250, EDGX 150, BATS 50); 183.76 → 100 + 60 = 160 in 2; 183.73 NYSE only; time = the newer snapshot.
  assert.deepEqual(qi()[1], ['QI', 'US:AAPL', 0, (t + 400) * 1000,
    [[183.75, 750, 4, 0, [['Q', 'NSDQ', 300, t * 1000], ['N', 'ARCA', 250, (t + 400) * 1000], ['Q', 'EDGX', 150, (t + 1) * 1000], ['Q', 'BATS', 50, (t + 2) * 1000]]], [183.74, 300, 2, 0, []], [183.73, 40, 1, 0, []]],
    [[183.76, 160, 2, 0, [['Q', 'NSDQ', 100, (t + 3) * 1000], ['N', 'ARCA', 60, (t + 401) * 1000]]], [183.8, 200, 1, 0, []]], { Q: t * 1000, N: (t + 400) * 1000 }]);
  await until(() => m.book.bids.get(18375) === 750);
  assert.deepEqual([m.book.bids.get(18375), m.book.bidOrders.get(18375), m.book.bids.get(18373), m.book.asks.get(18376), m.book.askOrders.get(18376), m.book.images], [750, 4, 40, 160, 2, 2]);
  // Facts: both venues delivering, one snapshot each, the latest levels per side; the staleness window stated.
  await until(() => s.facts()?.books?.AAPL?.N);
  assert.deepEqual(s.facts().books.AAPL, { Q: { state: 'delivering', snapshots: 1, lastMs: clock.now, gapMs: null, levels: [2, 2] }, N: { state: 'delivering', snapshots: 1, lastMs: clock.now, gapMs: null, levels: [2, 1] } });
  assert.equal(s.facts().bookStaleMs, 15000);
  // 20 s later Nasdaq sends again (1 quote fewer at 183.75) and NYSE has been silent for 20 s > 15 s: the image is Nasdaq alone; the facts say NYSE is stale and give Nasdaq's interval.
  clock.now += 20000;
  f.push({ data: [{ service: 'NASDAQ_BOOK', timestamp: t + 20000, content: [{ ...nasdaq, 1: t + 20000, 2: [nasdaq[2][0], { 0: 183.75, 1: 450, 2: 2, 3: [['NSDQ', 300, t], ['EDGX', 150, t + 1]] }] }] }] });
  await until(() => qi().length === 3);
  assert.deepEqual(qi()[2].slice(3), [(t + 20000) * 1000, [[183.75, 450, 2, 0, [['Q', 'NSDQ', 300, t * 1000], ['Q', 'EDGX', 150, (t + 1) * 1000]]], [183.74, 300, 2, 0, []]], [[183.76, 100, 1, 0, [['Q', 'NSDQ', 100, (t + 3) * 1000]]], [183.8, 200, 1, 0, []]], { Q: (t + 20000) * 1000 }]);
  await until(() => m.book.bids.get(18375) === 450);
  assert.ok(!m.book.bids.has(18373) && m.book.asks.get(18376) === 100);
  await until(() => s.facts()?.books?.AAPL?.N?.state === 'stale');
  assert.deepEqual([s.facts().books.AAPL.Q.snapshots, s.facts().books.AAPL.Q.gapMs, s.facts().books.AAPL.N.snapshots], [2, null, 1]); // a 20 s silence does not enter the smoothed interval: it starts over
  // Readers of the old 4-field levels: the engine's image, the book-event code and the adapter checker all take the new line; an old-format line of the same levels gives the identical book state.
  const line = qi()[1], old = [line[0], line[1], line[2], line[3], line[4].map(l => l.slice(0, 4)), line[5].map(l => l.slice(0, 4))];
  const a = new Market('US:AAPL'), b = new Market('US:AAPL'); a.apply(old); b.apply(line);
  assert.equal(canonical(a.snapshot().book), canonical(b.snapshot().book)); assert.equal(a.stateDigest(), b.stateDigest());
  assert.deepEqual([bookEventCode(line), bookEventCode(old)], ['Q', 'Q']);
  const chk = lineChecker({ id: 'x', capabilities: { depth: ['conditional', ''] } }); chk.feed(['S', 'connected', 'login-complete', null]); chk.feed(line); assert.deepEqual(chk.errors, []); assert.equal(chk.counts.book, 1);
  assert.equal(JSON.parse(JSON.stringify(line)).length, 7, 'one JSON array per line');
  // Capability text: the combined-books sentence, never the whole market, with the venues' delivery from the facts.
  const cm = capabilityMatrix('schwab', makeInstrument('US', 'AAPL', { type: 'Stock' }), { level2: true, book: 'ready', books: s.facts().books.AAPL });
  assert.equal(cm.get('depth').state, 'conditional');
  assert.equal(cm.get('depth').reason, 'Schwab NYSE and Nasdaq book services combined: participant quotes, shown at most once a second — not the whole market; throttled aggregated snapshots by price, not event-by-event: Nasdaq book delivering (2+2 levels, 2 snapshots) · NYSE book stale (2+1 levels, 1 snapshot).');
  assert.match(capabilityMatrix('schwab', makeInstrument('US', 'AAPL', { type: 'Stock' }), { level2: true, book: 'ready' }).get('depth').reason, /combined.*not the whole market.*\(no venue has delivered on this connection yet\)\.$/);
  assert.equal(featureState(cm, 'dom').state, 'limited');
  // Coalescing: NYSE arrives 100 ms after the image just sent and Nasdaq again 50 ms later (183.75 = 400 in 2: NSDQ 300, EDGX 100): one image at the window's end with both latest snapshots —
  // 183.75 → 400 + 250 = 650 in 3 quotes (NSDQ 300, ARCA 250, EDGX 100); not two images. Nasdaq's interval restarts at 150 ms; NYSE's 20.1 s silence gives no interval.
  clock.now += 100; f.push({ data: [{ service: 'NYSE_BOOK', timestamp: t + 20100, content: [{ ...nyse, 1: t + 20100 }] }] });
  clock.now += 50; f.push({ data: [{ service: 'NASDAQ_BOOK', timestamp: t + 20150, content: [{ ...nasdaq, 1: t + 20150, 2: [nasdaq[2][0], { 0: 183.75, 1: 400, 2: 2, 3: [['NSDQ', 300, t], ['EDGX', 100, t + 1]] }] }] }] });
  await until(() => qi().length === 4);
  await new Promise(r => setTimeout(r, 250)); assert.equal(qi().length, 4, 'one image for two arrivals inside the window');
  assert.deepEqual(qi()[3].slice(3, 5), [(t + 20150) * 1000, [[183.75, 650, 3, 0, [['Q', 'NSDQ', 300, t * 1000], ['N', 'ARCA', 250, (t + 400) * 1000], ['Q', 'EDGX', 100, (t + 1) * 1000]]], [183.74, 300, 2, 0, []], [183.73, 40, 1, 0, []]]]);
  assert.deepEqual(qi()[3][6], { Q: (t + 20150) * 1000, N: (t + 20100) * 1000 });
  await until(() => s.facts()?.books?.AAPL?.N?.snapshots === 2);
  assert.deepEqual([s.facts().books.AAPL.Q.snapshots, s.facts().books.AAPL.Q.gapMs, s.facts().books.AAPL.N.gapMs, s.facts().books.AAPL.N.state], [3, 150, null, 'delivering']);
  // Every venue silent for 20 s: the tick empties the book once (an image with no levels and no venue), the facts say both are stale; a second tick adds nothing.
  clock.now += 20000; s.src.bookTick();
  await until(() => qi().length === 5);
  assert.deepEqual(qi()[4], ['QI', 'US:AAPL', 0, clock.now * 1000, [], [], {}]);
  await until(() => m.book.images === 5); assert.deepEqual([m.book.bids.size, m.book.asks.size], [0, 0]);
  s.src.bookTick(); await new Promise(r => setTimeout(r, 30)); assert.equal(qi().length, 5);
  await until(() => s.facts()?.books?.AAPL?.Q?.state === 'stale' && s.facts().books.AAPL.N.state === 'stale');
  // The streamer connection ends: every venue must deliver again before it counts (its facts are gone); the first snapshot of the new connection stands alone — the old Nasdaq levels are not added to it.
  const stream = s.src.stream; s.src.streamClosed(stream);
  await until(() => s.facts()?.books && !('AAPL' in s.facts().books));
  clock.now += 1000; f.push({ data: [{ service: 'NYSE_BOOK', timestamp: t + 41150, content: [nyse] }] }); // the fake still delivers on the old socket: the source does not check which connection a record came from
  await until(() => qi().length === 6);
  assert.deepEqual(qi()[5].slice(4), [[[183.75, 250, 1, 0, [['N', 'ARCA', 250, (t + 400) * 1000]]], [183.73, 40, 1, 0, []]], [[183.76, 60, 1, 0, [['N', 'ARCA', 60, (t + 401) * 1000]]]], { N: (t + 400) * 1000 }]);
  await until(() => s.facts()?.books?.AAPL?.N?.snapshots === 1); assert.ok(!('Q' in s.facts().books.AAPL));
  s.src.stream = stream; // the fake's socket never closed: re-attach it so the unsubscribe below goes out on it
  s.src.send({ op: 'unsub', id: 2, ex: 'US', sym: 'AAPL' });
  await until(() => f.calls.ws.filter(r => r.command === 'UNSUBS' && /BOOK/.test(r.service)).length === 2);
  await until(() => s.facts()?.books && !('AAPL' in s.facts().books));
  await s.src.stop(); f.close();
  const g = await fakeSchwab({ pref: { offers: [{ level2Permissions: false }] } }), s2 = await startSource(g);
  s2.src.send({ op: 'sub', id: 1, ex: 'US', sym: 'AAPL' });
  await until(() => g.calls.ws.some(r => r.service === 'CHART_EQUITY'));
  await new Promise(r => setTimeout(r, 50));
  assert.ok(!g.calls.ws.some(r => /BOOK/.test(r.service)));
  await s2.src.stop(); g.close();
});

test('service keeps the Schwab facts on the source status and answers movers/hours/expirations requests', async () => {
  const f = await fakeSchwab({ pref: { offers: [{ level2Permissions: false, mktDataPermission: 'NP' }] }, routes: {
    '/marketdata/v1/movers/%24COMPX': () => [200, { screeners: [{ symbol: 'NVDA', description: 'NVIDIA', last: 1, change: 2, direction: 'up', totalVolume: 3 }] }],
    '/marketdata/v1/expirationchain': () => [200, { expirationList: [{ expiration: '2026-10-23', expirationType: 'W', settlementType: 'P' }] }],
    '/marketdata/v1/pricehistory': () => [200, { candles: [{ datetime: 1793581200000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }] }],
  } });
  const dir = mkdtempSync(join(tmpdir(), 'schwabsvc-'));
  const { DeskService } = await import('../server/desk/service.mjs');
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const svc = new DeskService({ runtime: dir, bridgeExe: '/none', bridgeConfig: '/none', simulatorOptions: { historyHours: 0.1 }, schwabOptions: { store: new MemoryCredStore({ [SCHWAB_TARGET]: token() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, log: () => {}, factsDelayMs: 5 } });
  await svc.start(); await svc.connect('schwab');
  await until(() => svc.sourceStatus.schwab.facts?.login);
  assert.equal(svc.sourceStatus.schwab.facts.login.status, 'NP'); assert.equal(svc.sourceStatus.schwab.facts.level2, false);
  assert.equal(svc.status().sources.schwab.facts.mktData, 'NP'); // broadcast with the 1 Hz status
  const replies = [], client = { send: v => replies.push(v), watching: new Set() };
  await svc.clientMessage(client, JSON.stringify({ op: 'schwab-movers', rid: 1, index: '$COMPX' }));
  await svc.clientMessage(client, JSON.stringify({ op: 'schwab-expirations', rid: 2, symbol: 'qqq' }));
  await svc.clientMessage(client, JSON.stringify({ op: 'schwab-hours', rid: 3 }));
  await svc.clientMessage(client, JSON.stringify({ op: 'schwab-expirations', rid: 4, symbol: 'bad symbol' }));
  await svc.clientMessage(client, JSON.stringify({ op: 'schwab-look', rid: 5, kind: 'quote', symbol: 'eur/usd' }));
  await svc.clientMessage(client, JSON.stringify({ op: 'schwab-look', rid: 6, kind: 'stream', symbol: 'SPY', service: 'constructor' }));
  assert.deepEqual(replies[0].rows.map(r => r.symbol), ['NVDA']);
  assert.deepEqual(replies[1].expirations.map(x => x.date), ['2026-10-23']);
  assert.equal(replies[2].hours.source, 'configured'); assert.match(replies[2].hours.reason, /http-404/);
  assert.equal(replies[3].ok, false);
  assert.equal(replies[4].ok, true); assert.equal(replies[4].reply['EUR/USD'].quote.lastPrice, 100.01);
  assert.ok(f.calls.api.includes('/marketdata/v1/quotes?symbols=EUR%2FUSD&indicative=true'));
  assert.equal(replies[5].ok, false); assert.match(replies[5].error, /invalid look kind/);
  // The period a 75-minute chart asks for, through the service: Schwab gets 15-minute bars.
  await svc.clientMessage(client, JSON.stringify({ op: 'bars', rid: 7, id: 'schwab|US:QQQ', type: 'minute', period: 15, start: 1793500000, end: 1793600000 }));
  assert.equal(replies[6].ok, true); assert.equal(replies[6].rows[0][5] - replies[6].rows[0][4], 15 * 60e6);
  assert.ok(f.calls.api.some(c => c.startsWith('/marketdata/v1/pricehistory?symbol=QQQ') && c.includes('frequency=15&')));
  await svc.stop(); f.close(); rmSync(dir, { recursive: true });
});

test('the credential helper allows exactly the Schwab token: anything else is refused', async () => {
  const { readFile } = await import('node:fs/promises');
  const { SCHWAB_TARGET } = await import('../server/desk/schwab.mjs');
  const cs = await readFile(new URL('../scripts/desk/CredStore.cs', import.meta.url), 'utf8');
  assert.deepEqual([...cs.match(/Allowed = \{([^}]*)\}/)[1].matchAll(/"([^"]+)"/g)].map(m => m[1]), [SCHWAB_TARGET]);
});

// ---- November 3, 2026: the audit's defects, on the real call paths --------------------------------------------------------------

test('gamma outliers: the QQQ 710 put of November 2 (6.814, the call 0.005) is replaced by the model; a real near-expiry pair the model misses stays', async () => {
  const { selectNear, selectChain, computeGex, gexLevels, bsGamma } = await import('../src/core/gex.mjs');
  // Recorded at 2026-11-02T19:29:39.238Z: spot 686.12. T for the Nov 3 16:00 New York close = 25h 30m 21s of a 365-day year.
  const capturedAt = Date.parse('2026-11-02T19:29:39.238Z'), spot = 686.12, exp = '2026-11-03';
  const row = (k, pc, gamma, oi, iv) => ({ symbol: 'Q' + k + pc, expiration_date: exp, put_call: pc, strike: k, multiplier: 100, delta: pc === 'CALL' ? 0.5 : -0.5, theta: -1, vega: 1, rho: 0.1, gamma, open_interest: oi, iv, days_to_expiration: 1, settlement_type: 'P' });
  const contracts = [row(710, 'PUT', 6.814, 1929, 0.32433), row(710, 'CALL', 0.005, 5346, 0.32433), row(690, 'PUT', 0.03, 5000, 0.3), row(690, 'CALL', 0.03, 9000, 0.3), row(680, 'PUT', 0.026, 9268, 0.37), row(680, 'CALL', 0.026, 100, 0.37)];
  const near = selectNear({ capturedAt, spot, contracts });
  assert.equal(near.replaced, 1);
  const T = (Date.parse('2026-11-03T21:00:00Z') - capturedAt) / (365 * 86400e3), d1 = (Math.log(spot / 710) + 0.5 * 0.32433 * 0.32433 * T) / (0.32433 * Math.sqrt(T)), want = Math.exp(-0.5 * d1 * d1) / Math.sqrt(2 * Math.PI) / (spot * 0.32433 * Math.sqrt(T));
  const fixed = near.contracts.find(c => c.strike === 710 && c.putCall === 'PUT');
  assert.ok(Math.abs(fixed.gamma - want) < 1e-12, 'independent gamma ' + want + ', got ' + fixed.gamma);
  assert.equal(fixed.gamma, bsGamma(spot, 710, T, 0.32433));
  assert.equal(near.contracts.find(c => c.strike === 710 && c.putCall === 'CALL').gamma, 0.005, 'the other side is untouched');
  const levels = gexLevels(computeGex(near.contracts, spot)), peak = levels.find(l => l.kind === 'peak');
  assert.equal(peak.price, 680, 'the largest absolute net at a strike: 680, (0.026 × (100 − 9268)) against 690 (0.03 × (9000 − 5000)), not 710');
  // Raw values stay on the chain as Schwab sent them (the capture keeps them).
  assert.equal(contracts[0].gamma, 6.814);
  // The panels' selection reads the same way and says it did.
  const packed = contracts.map(c => ({ symbol: c.symbol, expiration: exp, settlement: 'P', putCall: c.put_call, strike: c.strike, multiplier: 100, nonStandard: false, gamma: c.gamma, iv: c.iv, openInterest: c.open_interest, volume: 0 }));
  const sel = selectChain({ capturedAt, spot, standardMultiplier: 100, contracts: packed });
  assert.equal(sel.coverage.gammaReplaced, 1);
  const inPanel = sel.contracts.find(c => c.strike === 710 && c.putCall === 'PUT');
  assert.equal(inPanel.gammaSource, 'modelled'); assert.equal(inPanel.gamma, fixed.gamma);
  // Recorded October 30, 19:51 UTC, nine minutes before the close: call and put 759 both 0.061, the model 0.0112. They agree: kept.
  const close = Date.parse('2026-10-30T19:51:00Z'), real = selectNear({ capturedAt: close, spot: 755.89, contracts: ['CALL', 'PUT'].map(pc => ({ ...row(759, pc, 0.061, 1195, 0.4), expiration_date: '2026-10-30' })) });
  assert.equal(real.replaced, 0); assert.deepEqual(real.contracts.map(c => c.gamma), [0.061, 0.061]);
  // After the close the day's contracts leave the selection: SPY 757 put, October 30, 23:16:56 UTC, 3.984 with OI 8,679 kept moving the levels otherwise.
  const after = selectNear({ capturedAt: Date.parse('2026-10-30T23:16:56Z'), spot: 755.72, contracts: [...['CALL', 'PUT'].map(pc => ({ ...row(757, pc, pc === 'PUT' ? 3.984 : 0.02, 8679, 0.3), expiration_date: '2026-10-30' })), ...['CALL', 'PUT'].map(pc => ({ ...row(760, pc, 0.02, 100, 0.3), expiration_date: '2026-11-02' }))] });
  assert.deepEqual(after.contracts.map(c => c.strike), [760, 760]); assert.deepEqual(after.expirations, ['2026-11-02']);
  // No other side at that strike: the model alone decides.
  assert.equal(selectNear({ capturedAt, spot, contracts: [row(710, 'PUT', 6.814, 1, 0.32433)] }).replaced, 1);
  // No volatility: nothing to check against, the value stays.
  assert.equal(selectNear({ capturedAt, spot, contracts: [row(710, 'PUT', 6.814, 1, null)] }).replaced, 0);
});

test('a streamed gamma reaches the levels and profile before the next chain request, and the result says what follows it', async () => {
  const now = Date.now(), next = nyDate(now + 3 * DAY), yymmdd = d => d.slice(2).replace(/-/g, '');
  const sym = (pc, k) => 'SPY   ' + yymmdd(next) + pc + String(k * 1000).padStart(8, '0');
  const contracts = []; for (const k of [579, 580, 581]) for (const pc of ['C', 'P']) contracts.push({ symbol: sym(pc, k), expiration_date: next, put_call: pc === 'C' ? 'CALL' : 'PUT', strike: k, multiplier: 100, delta: 0.5, gamma: 0.01, theta: -0.1, vega: 0.1, rho: 0.01, open_interest: 1000, volume: 0, days_to_expiration: 3, iv: 0.2, settlement_type: 'P' });
  const chain = { underlying: 'SPY', spot: 580.3, capturedAt: now - 1000, contracts };
  const { selectNear } = await import('../src/core/gex.mjs');
  const watched = new Map(), schwab = { streaming: () => true, watchOptions(ks, fn) { for (const k of ks) watched.set(k, fn); return () => {}; } };
  const service = { settings: { schwab: { optionStream: { strikes: 3, expirations: 1 } } }, sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, markets: new Map() };
  const gex = new GexService(service), entry = { chain, selected: selectNear(chain), at: now - 1000 };
  gex.liveOptions('SPY', entry);
  // The order GexService.fromSchwab uses: fold the live records in, then compute from the selection.
  const result = () => { const live = gex.applyLive('SPY', entry); return schwabResult('schwab|US:SPY', entry.chain, entry.selected, { basis: 'x', live }); };
  const profile = () => result().profile.find(p => p.strike === 580);
  // Before any record: 0.01 × (1000 calls − 1000 puts) nets to zero at 580.
  assert.equal(profile().net ?? 0, 0);
  // The 580 call's gamma goes to 0.03 on the stream. Independent expected net at 580: (0.03 − 0.01) × 1000 × 100 × 580.3² = 673,496,180.
  const expected = (0.03 - 0.01) * 1000 * 100 * 580.3 * 580.3;
  watched.get(sym('C', 580))({ key: sym('C', 580), putCall: 'CALL', gamma: 0.03 }, now);
  const p = profile();
  assert.ok(Math.abs(p.net - expected) < 1e-3, 'net ' + p.net + ', expected ' + expected);
  const r = result();
  assert.match(r.method.greeks, /follow LEVELONE_OPTIONS between chain polls for the GEX levels and the chart profile/);
  assert.notEqual(boundedLabel(r.method.greeks), 'label-withheld', 'the snapshot API keeps it');
  // Same record again: the selection is not rebuilt.
  const kept = entry.selected; gex.applyLive('SPY', entry); assert.equal(entry.selected, kept);
  // A second record in the same millisecond still reaches the levels.
  watched.get(sym('C', 580))({ key: sym('C', 580), putCall: 'CALL', gamma: 0.04 }, now);
  assert.ok(Math.abs(profile().net - (0.04 - 0.01) * 1000 * 100 * 580.3 * 580.3) < 1e-3);
  // A field sent before the chain does not overwrite it, when a later record about another field arrives (chain at T: gamma 0.03; stream at T − 1 h: gamma 0.01; stream at T + 1 s: volume only).
  const c579 = chain.contracts.find(c => c.symbol === sym('C', 579)); c579.gamma = 0.03;
  watched.get(sym('C', 579))({ key: sym('C', 579), putCall: 'CALL', gamma: 0.01, oi: 1 }, entry.at - 3600e3);
  watched.get(sym('C', 579))({ key: sym('C', 579), putCall: 'CALL', volume: 7 }, now + 1);
  result(); assert.deepEqual([c579.gamma, c579.open_interest, c579.volume], [0.03, 1000, 7]);
  // A streamed zero or an empty IV does not replace what the chain has.
  const c580 = chain.contracts.find(c => c.symbol === sym('C', 581));
  watched.get(sym('C', 581))({ key: sym('C', 581), putCall: 'CALL', gamma: 0, oi: 0, iv: null }, now + 1);
  result(); assert.deepEqual([c580.gamma, c580.open_interest, c580.iv], [0.01, 1000, 0.2]);
});

test('mergeBooks: the same firm, size and quote time in both services counts once, tagged with both; anything else stays two quotes', () => {
  // SPY, November 2, 2026, 15:00:05 UTC, ask 760.31: NSDQ 40 at 36004176 ms in both N and Q was shown as 80 shares in 2 quotes.
  const t = 36004176;
  const N = { snap: { time: 1, bids: [], asks: [[760.31, 40, 1, [['NSDQ', 40, t]]], [760.32, 100, 2, [['NSDQ', 60, t], ['ARCX', 40, t]]], [760.33, 40, 1, [['nsdq', 40, 0]]]] }, recvMs: 1 };
  const Q = { snap: { time: 1, bids: [], asks: [[760.31, 40, 1, [['NSDQ', 40, t]]], [760.32, 60, 1, [['nsdq', 60, t]]], [760.33, 40, 1, [['NSDQ', 40, 0]]], [760.34, 50, 1, [['NSDQ', 50, t]]]] }, recvMs: 1 };
  const { asks } = mergeBooks({ N, Q }, 2);
  assert.deepEqual(asks[0], [760.31, 40, 1, [['N+Q', 'NSDQ', 40, t]]], 'one quote, 40 shares');
  assert.deepEqual(asks[1], [760.32, 100, 2, [['N+Q', 'NSDQ', 60, t], ['N', 'ARCX', 40, t]]], 'matched ignoring the id case; the other firm stays');
  assert.deepEqual(asks[2], [760.33, 80, 2, [['N', 'nsdq', 40, 0], ['Q', 'NSDQ', 40, 0]]], 'no quote time: nothing proves they are one quote');
  assert.deepEqual(asks[3], [760.34, 50, 1, [['Q', 'NSDQ', 50, t]]]);
  // The tag does not depend on which venue came first, and the snapshot API keeps it.
  assert.equal(mergeBooks({ Q, N }, 2).asks[0][3][0][0], 'N+Q'); assert.equal(fixedCode('N+Q'), 'N+Q');
  // A different size or time at the same price stays two quotes.
  const a = { snap: { time: 1, bids: [[1, 40, 1, [['G', 40, 5]]]], asks: [] }, recvMs: 1 }, b = { snap: { time: 1, bids: [[1, 41, 1, [['G', 41, 5]]]], asks: [] }, recvMs: 1 }, c = { snap: { time: 1, bids: [[1, 40, 1, [['G', 40, 6]]]], asks: [] }, recvMs: 1 };
  assert.equal(mergeBooks({ N: a, Q: b }, 2).bids[0][1], 81);
  assert.equal(mergeBooks({ N: a, Q: c }, 2).bids[0][1], 80);
});

test('index check: a failure stands for 15 minutes, then the index is asked again and can recover the same day', async () => {
  const { INDEX_RETRY_MS, GexService: G } = await import('../server/desk/gex.mjs');
  assert.equal(INDEX_RETRY_MS, 900000);
  let quotes = 0, chains = 0, withOi = 0;
  const contracts = () => { const out = []; const d = nyDate(Date.now()); for (const k of [5800, 5810]) for (const pc of ['CALL', 'PUT']) out.push({ symbol: pc + k, expiration_date: d, put_call: pc, strike: k, multiplier: 100, delta: 0.5, gamma: 0.001, theta: -1, vega: 1, rho: 0.1, open_interest: withOi, days_to_expiration: 0, settlement_type: 'P' }); return out; };
  const schwab = { api: { quotes: async () => { quotes++; return { $SPX: { quote: { lastPrice: 5805 } } }; } } };
  const market = { lastTick: 23240, inst: { tickSize: 0.25, priceDecimals: 2 } };
  const service = { settings: {}, sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, markets: new Map([['m', market]]) };
  const gex = new G(service);
  gex.chain = async () => { chains++; return { chain: { underlying: '$SPX', spot: 5805, capturedAt: Date.now(), contracts: contracts() }, selected: { contracts: contracts().map(c => ({ putCall: c.put_call, strike: c.strike, gamma: c.gamma, openInterest: c.open_interest, multiplier: 100, dte: 0 })), expirations: [] }, at: Date.now() }; };
  const t0 = Date.parse('2026-11-04T15:00:00Z'); // a Wednesday, 10:00 New York
  const first = await gex.fromIndex('m', 'ESZ6', '$SPX', t0);
  assert.match(first.reason, /open interest on only 0 of 4/);
  assert.deepEqual([quotes, chains], [1, 1]);
  await gex.fromIndex('m', 'ESZ6', '$SPX', t0 + INDEX_RETRY_MS - 1); // still inside the window: no request
  assert.deepEqual([quotes, chains], [1, 1]);
  withOi = 500; // regular hours: the chain has open interest now
  const later = await gex.fromIndex('m', 'ESZ6', '$SPX', t0 + INDEX_RETRY_MS);
  assert.deepEqual([quotes, chains], [2, 2]);
  assert.ok(later.result, later.reason); assert.equal(gex.indexCaps.get('$SPX').state, 'works');
  // A check that works stands for the day: no second quote.
  await gex.fromIndex('m', 'ESZ6', '$SPX', t0 + 2 * INDEX_RETRY_MS);
  assert.equal(quotes, 2);
  // The chain stops passing: the ETF route for 15 minutes, not chain by chain.
  withOi = 0; const off = await gex.fromIndex('m', 'ESZ6', '$SPX', t0 + 3 * INDEX_RETRY_MS);
  assert.match(off.reason, /open interest on only 0 of 4/); assert.equal(gex.indexCaps.get('$SPX').state, 'failed');
  withOi = 500; const c0 = chains; await gex.fromIndex('m', 'ESZ6', '$SPX', t0 + 3 * INDEX_RETRY_MS + 1000);
  assert.equal(chains, c0, 'still on the ETF route, no new chain');
  // A retry that is due is not used up while the future has no price yet.
  gex.indexCaps.set('$SPX', { date: '2026-11-04', state: 'failed', reason: 'due', at: t0 });
  market.lastTick = null; const q1 = quotes;
  assert.match((await gex.fromIndex('m', 'ESZ6', '$SPX', t0 + INDEX_RETRY_MS)).reason, /waiting for a live ESZ6 price/);
  market.lastTick = 23240; await gex.fromIndex('m', 'ESZ6', '$SPX', t0 + INDEX_RETRY_MS + 1000); assert.equal(quotes, q1 + 1);
  // Outside 08:00–16:15 New York a failure stands: no capture every 15 minutes overnight.
  const q0 = quotes; gex.indexCaps.set('$SPX', { date: '2026-11-04', state: 'failed', reason: 'r', at: Date.parse('2026-11-04T22:00:00Z') });
  assert.equal((await gex.fromIndex('m', 'ESZ6', '$SPX', Date.parse('2026-11-04T23:30:00Z'))).reason, 'r'); assert.equal(quotes, q0);
  // Nor on a weekend (Saturday, November 7, 11:00 New York).
  gex.indexCaps.set('$SPX', { date: '2026-11-07', state: 'failed', reason: 's', at: Date.parse('2026-11-07T15:00:00Z') });
  assert.equal((await gex.fromIndex('m', 'ESZ6', '$SPX', Date.parse('2026-11-07T16:00:00Z'))).reason, 's'); assert.equal(quotes, q0);
});

test('a Schwab future over the real stream: asked for under the futures services, again after the connection drops, and when added during the login', async () => {
  const row = { assetMainType: 'FUTURE', symbol: '/ESZ26', realtime: true, quote: { lastPrice: 7541.5, bidPrice: 7541.25, askPrice: 7541.75, tick: 0.25, closePrice: 7596.75 }, reference: { description: 'E-mini', exchangeName: 'XCME', futureMultiplier: 50, product: '/ES' } };
  const nq = { ...row, symbol: '/NQZ26', reference: { ...row.reference, product: '/NQ', futureMultiplier: 20 } };
  const f = await fakeSchwab({ routes: { '/marketdata/v1/quotes': url => [200, Object.fromEntries(url.searchParams.get('symbols').split(',').map(s => [s, s === '/NQZ26' ? nq : row]))] } });
  const { src, lines } = await startSource(f, { retryDelays: [0.01] });
  await until(() => src.stream?.open);
  src.send({ op: 'sub', id: 5, ex: 'CME', sym: 'ESZ6' });
  const asks = (service, key) => f.calls.ws.filter(r => r.service === service && r.parameters?.keys?.split(',').includes(key) && (r.command === 'ADD' || r.command === 'SUBS'));
  await until(() => asks('LEVELONE_FUTURES', '/ESZ26').length === 1 && asks('CHART_FUTURES', '/ESZ26').length === 1);
  f.push({ data: [{ service: 'LEVELONE_FUTURES', timestamp: 1793755882100, content: [{ key: '/ESZ26', 3: 7541, 11: 1793755881777, delayed: false }] }] });
  await until(() => lines.some(l => l[0] === 'LP' && l[1] === 'CME:ESZ6' && l[2] === 7541));
  f.push({ data: [{ service: 'CHART_FUTURES', timestamp: 1793755882100, content: [{ key: '/ESZ26', seq: 1, 1: 1793755800000, 2: 7540, 3: 7542, 4: 7539, 5: 7541, 6: 500 }] }] });
  await until(() => lines.some(l => l[0] === 'MB' && l[1] === 'CME:ESZ6' && l[7] === 500));
  assert.equal(asks('LEVELONE_EQUITIES', '/ESZ26').length, 0);
  // The connection drops: the new one asks for it again, and not as a stock.
  const first = src.stream; first.ws.close();
  await until(() => src.stream && src.stream !== first && src.stream.open && asks('LEVELONE_FUTURES', '/ESZ26').length >= 2, 6000);
  assert.equal(asks('LEVELONE_EQUITIES', '/ESZ26').length, 0);
  // A market that finishes being added while the next connection logs in: the login's list didn't hold it.
  const entitlement = src.entitlement; src.entitlement = stream => { entitlement.call(src, stream); if (stream.open && !src.named.has('/NQZ26')) { src.named.set('/NQZ26', { key: 'CME:NQZ6', exchange: 'CME', symbol: 'NQZ6', root: 'NQ' }); src.subs.add('/NQZ26'); } };
  const second = src.stream; second.ws.close();
  await until(() => src.stream && src.stream !== second && src.stream.open && asks('LEVELONE_FUTURES', '/NQZ26').length === 1 && asks('CHART_FUTURES', '/NQZ26').length === 1, 6000);
  await src.stop(); f.close();
});

test('streamed movers over the real stream: asked for, delivered, and subscribed again after the connection drops', async () => {
  const f = await fakeSchwab(), { src } = await startSource(f, { retryDelays: [0.01] });
  await until(() => src.stream?.open);
  const ask = src.screener('$SPX', 'VOLUME', 0);
  const adds = () => f.calls.ws.filter(r => r.service === 'SCREENER_EQUITY' && (r.command === 'ADD' || r.command === 'SUBS'));
  await until(() => adds().length === 1);
  assert.equal(adds()[0].parameters.keys, '$SPX_VOLUME_0'); assert.equal(adds()[0].parameters.fields, '0,1,2,3,4');
  f.push({ data: [{ service: 'SCREENER_EQUITY', timestamp: 1000, command: 'SUBS', content: [{ key: '$SPX_VOLUME_0', 1: 1000, 2: 'VOLUME', 3: 0, 4: [{ symbol: 'SPY', lastPrice: 755.5, totalVolume: 99, volume: 10 }] }] }] });
  const r = await ask; assert.deepEqual(r.rows.map(x => [x.symbol, x.last, x.volume]), [['SPY', 755.5, 10]]);
  const stream = src.stream; stream.ws.close();
  await until(() => src.stream && src.stream !== stream && src.stream.open && adds().length === 2, 6000);
  assert.equal(adds()[1].parameters.keys, '$SPX_VOLUME_0');
  await src.stop(); f.close();
});

test('a screener key dropped while the stream logs in again is released when the login completes; a wanted one stays', async () => {
  const f = await fakeSchwab(), { src } = await startSource(f, { retryDelays: [0.01] });
  await until(() => src.stream?.open);
  void src.screener('$SPX', 'VOLUME', 0); void src.screener('$DJI', 'VOLUME', 0);
  const pref = src.api.userPreference.bind(src.api);
  // The idle time running out in the login window: the entry goes while no stream exists to unsubscribe it.
  src.api.userPreference = async () => { const id = 'SCREENER_EQUITY|$SPX_VOLUME_0', e = src.demand.get(id); if (e) { clearTimeout(e.idle); src.demand.delete(id); } return pref(); };
  const seen = f.calls.ws.length, stream = src.stream; stream.ws.close();
  await until(() => src.stream && src.stream !== stream && src.stream.open, 6000);
  await until(() => f.calls.ws.slice(seen).some(r => r.service === 'SCREENER_EQUITY' && r.command === 'UNSUBS'));
  const after = f.calls.ws.slice(seen).filter(r => r.service === 'SCREENER_EQUITY');
  assert.deepEqual(after.filter(r => r.command === 'UNSUBS').map(r => r.parameters.keys), ['$SPX_VOLUME_0']);
  // On the new connection: the wanted key is subscribed, the dropped one is not.
  assert.deepEqual([...src.stream.subs.get('SCREENER_EQUITY').keys], ['$DJI_VOLUME_0']);
  assert.ok(src.demand.has('SCREENER_EQUITY|$DJI_VOLUME_0'));
  await src.stop(); f.close();
});

test('a look over the real connection: the URLs Schwab gets, and a refused stream request told from a quiet one', async () => {
  const f = await fakeSchwab({ routes: {
    '/marketdata/v1/pricehistory': () => [200, { empty: false, previousClose: 7, candles: [{ datetime: 1 }, { datetime: 2 }] }],
    '/marketdata/v1/chains': () => [200, { status: 'SUCCESS', callExpDateMap: { '2026-11-06:3': { '750.0': [{ putCall: 'CALL' }] } } }],
  } });
  const { src } = await startSource(f);
  await until(() => src.stream?.open);
  const h = await src.look('history', { symbol: '/esz26', params: { periodType: 'day', frequencyType: 'minute', frequency: 5, needPreviousClose: true } });
  assert.deepEqual([h.count, h.previousClose], [2, 7]);
  assert.ok(f.calls.api.includes('/marketdata/v1/pricehistory?symbol=%2FESZ26&periodType=day&frequencyType=minute&frequency=5&needPreviousClose=true'));
  const c = await src.look('chain', { symbol: '$SPX', params: { strikeCount: 200, toDate: '2027-01-15' } }); assert.equal(c.contracts, 1);
  assert.ok(f.calls.api.includes('/marketdata/v1/chains?symbol=%24SPX&strikeCount=200&toDate=2027-01-15'));
  await src.stop(); f.close();
});

test('a wider chain: the request Schwab gets, one fetch per symbol and size in 5 minutes, no level or capture touched, and a refusal falls back to the standard chain', async () => {
  const { GexService, CHAIN_SIZES } = await import('../server/desk/gex.mjs');
  const urls = [], day = new Date(Date.now() + 2 * 86400e3).toISOString().slice(0, 10);
  const api = new SchwabApi({ accessToken: async () => 'T' }, { fetch: async url => { urls.push(String(url)); return { ok: true, status: 200, json: async () => ({ callExpDateMap: { d: { '1.0': [{}] } }, putExpDateMap: { d: { '1.0': [{}] } } }) }; } });
  await api.chainSized('SPY', CHAIN_SIZES.days400, Date.parse('2026-11-03T15:00:00Z'));
  assert.match(urls[0], /\/marketdata\/v1\/chains\?symbol=SPY&strikeCount=80&fromDate=2026-11-03&toDate=2027-12-08&includeUnderlyingQuote=true$/);
  await api.chainSized('SPY', CHAIN_SIZES.allStrikes, Date.parse('2026-11-03T15:00:00Z'));
  assert.doesNotMatch(urls[0], /contractType/);
  assert.equal(urls.length, 3, 'all strikes is two requests');
  assert.match(urls[1], /symbol=SPY&range=ALL&contractType=CALL&fromDate=2026-11-03&toDate=2026-12-18&includeUnderlyingQuote=true$/); assert.match(urls[2], /symbol=SPY&range=ALL&contractType=PUT&fromDate=2026-11-03&toDate=2026-12-18&includeUnderlyingQuote=true$/); assert.doesNotMatch(urls[1], /strikeCount/);
  const contract = strike => ({ putCall: 'CALL', symbol: 'SPY   ' + day.slice(2).replace(/-/g, '') + 'C00' + strike + '000', strikePrice: strike, expirationDate: day + 'T21:00:00.000+00:00', gamma: 0.01, openInterest: 10, multiplier: 100, volatility: 20, bid: 1, ask: 1.1, last: 1, daysToExpiration: 2 });
  const asked = []; let fail = null, truncated = false;
  const reply = n => ({ symbol: 'SPY', underlyingPrice: 750, isChainTruncated: truncated, callExpDateMap: { [day + ':2']: Object.fromEntries(Array.from({ length: n }, (_, i) => [(700 + i) + '.0', [contract(700 + i)]])) }, putExpDateMap: {} });
  const schwab = { streaming: () => false, api: { chainSized: async (sym, spec) => { asked.push([sym, spec.label]); if (fail) throw Error(fail); return reply(spec.days === 400 ? 30 : 20); } } };
  const service = { settings: {}, sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, markets: new Map() };
  const gex = new GexService(service); let t = Date.now(); gex.clock = () => t;
  const id = 'schwab|US:SPY';
  let saves = 0; gex.captures = { save() { saves++; }, recent: async () => [] };
  // Not before the market is on a Schwab chain: nothing is asked for, and the ratio is not guessed.
  assert.equal((await gex.chainFor(id, null, 'days400')).wide, undefined); assert.deepEqual(asked, []);
  gex.results.set('rithmic|CME:ESZ6', { source: 'cme', status: 'ok' }); assert.equal((await gex.chainFor('rithmic|CME:ESZ6', null, 'days400')).wide, undefined); assert.deepEqual(asked, []);
  // Never on a replay: today's chain would be future data there.
  gex.results.set('replay-1|US:SPY', { source: 'schwab', status: 'ok', ratio: 1 });
  gex.replayCap = () => 0; const onReplay = await gex.chainFor('replay-1|US:SPY', null, 'days400'); assert.equal(onReplay.wide, undefined); assert.deepEqual(asked, []);
  gex.results.set(id, { source: 'schwab', status: 'ok', ratio: 1 });
  // Nor while Schwab is not connected.
  service.sourceStatus.schwab.state = 'disconnected'; assert.equal((await gex.chainFor(id, null, 'days400')).wide, undefined); assert.deepEqual(asked, []); service.sourceStatus.schwab.state = 'connected';
  const a = await gex.chainFor(id, null, 'days400');
  assert.deepEqual(asked, [['SPY', '80 strikes, 400 days']]); assert.equal(a.chain.rows.length, 30); assert.deepEqual([a.wide.size, a.wide.days, a.wide.truncated], ['days400', 400, false]); assert.equal(a.note, '');
  // The same size again within 5 minutes is the same chain; another size or symbol is its own, and the 5 minutes end.
  await gex.chainFor(id, null, 'days400'); assert.equal(asked.length, 1);
  assert.equal((await gex.chainFor(id, null, 'days120')).chain.rows.length, 20); assert.equal(asked.length, 2);
  t += 5 * 60e3; truncated = true; const later = await gex.chainFor(id, null, 'days400'); assert.equal(asked.length, 3); assert.equal(later.wide.truncated, true);
  // Nothing else moves: no capture, standard chain, series or live subset, and the level results are only the ones this test set.
  assert.equal(saves, 0); assert.equal(gex.captureError, null); assert.equal(gex.chains.size, 0); assert.equal(gex.series.size, 0); assert.equal(gex.live.size, 0); assert.equal(gex.results.size, 3);
  // Without a size there is no wider chain.
  const standard = await gex.chainFor(id); assert.equal(standard.wide, undefined); assert.equal(asked.length, 3);
  // Refused, as $SPX with all strikes was: the panel is told, the standard chain stands, and it is not asked again at once.
  fail = 'http-502'; const stdPacked = { v: 1 }; gex.chains.set('SPY', { packed: stdPacked, at: t });
  const refused = await gex.chainFor(id, null, 'allStrikes');
  assert.equal(refused.chain, stdPacked); assert.equal(refused.wide, undefined); assert.match(refused.note, /Schwab did not answer SPY with all strikes, 45 days \(http-502\); showing the standard chain\./);
  const n = asked.length; await gex.chainFor(id, null, 'allStrikes'); assert.equal(asked.length, n);
  t += 60e3; await gex.chainFor(id, null, 'allStrikes'); assert.equal(asked.length, n + 1);
  // No standard chain yet: the note does not claim one.
  t += 60e3; gex.chains.clear(); assert.match((await gex.chainFor(id, null, 'allStrikes')).note, /\(http-502\); no standard chain yet\./);
  // Two asks at once share one request.
  fail = null; t += 5 * 60e3; const before = asked.length; await Promise.all([gex.chainFor(id, null, 'days120'), gex.chainFor(id, null, 'days120')]); assert.equal(asked.length, before + 1);
  // A slow answer: the panel gets the standard chain in time, and the wider one when it has come.
  t += 5 * 60e3; let release; const slow = schwab.api.chainSized; schwab.api.chainSized = (sym, spec) => new Promise(res => { release = () => res(reply(30)); });
  gex.wideWaitMs = 5; gex.chains.set('SPY', { packed: stdPacked, at: t }); const waited = await gex.chainFor(id, null, 'days400');
  assert.equal(waited.chain, stdPacked); assert.match(waited.note, /no answer yet\); showing the standard chain\./);
  // The wait runs from when the request started: asked again later, the same request answers at once, however often it is asked.
  t += 1000; gex.wideWaitMs = 60000; t += 60000; const t0 = performance.now(); const again = await gex.chainFor(id, null, 'days400'); assert.equal(again.chain, stdPacked); assert.ok(performance.now() - t0 < 1000); gex.wideWaitMs = 5;
  release(); await new Promise(r => setTimeout(r, 5)); gex.wideWaitMs = 20e3; schwab.api.chainSized = slow;
  assert.equal((await gex.chainFor(id, null, 'days400')).chain.rows.length, 30);
  gex.closed = true;
});

test('a chain capture for a stock with a slash lands in one folder, reads back and is pruned; the safety check refuses a path; the recording name comes back right', async () => {
  const { ChainStore } = await import('../server/desk/gex.mjs'), { recordingKey } = await import('../server/desk/recorder.mjs');
  const dir = mkdtempSync(join(tmpdir(), 'chains-')), store = new ChainStore(dir);
  const packed = { v: 1, underlying: 'BRK/B', capturedAt: Date.parse('2026-11-03T15:00:00Z'), spot: 557, fields: ['strike'], rows: [[550]] };
  await store.save(packed);
  assert.deepEqual(readdirSync(dir), ['BRK~B']);
  assert.deepEqual(await store.times('BRK/B', '2026-11-03'), [packed.capturedAt]);
  assert.equal((await store.at('BRK/B', packed.capturedAt + 1)).underlying, 'BRK/B');
  assert.equal((await store.recent('BRK/B', packed.capturedAt + 1)).length, 1);
  for (const bad of ['../x', '../X', '..', 'A/B/C', 'A/../B', 'a/b']) assert.throws(() => store.dir(bad, '2026-11-03'), /bad symbol/, bad);
  // Retention reaches the same folder: an old date goes, today's stays.
  const old = { ...packed, capturedAt: Date.parse('2026-08-01T15:00:00Z') }; await store.save(old); await store.prune('BRK/B', '2026-11-03');
  assert.deepEqual(await store.dates('BRK/B'), ['2026-11-03']);
  rmSync(dir, { recursive: true });
  // The folder a recording goes in, and the market it comes back as.
  const { folderKey } = await import('./helpers/independent/recording.mjs');
  for (const [folder, key] of [['US_BRK_B', 'US:BRK/B'], ['US_JPM_PRJ', 'US:JPM/PRJ'], ['US_SPY', 'US:SPY'], ['US__SPX', 'US:_SPX'], ['CME_ESZ6', 'CME:ESZ6'], ['CME_ES_Z6', 'CME:ES_Z6'], ['plain', 'plain']]) { assert.equal(recordingKey(folder), key, folder); assert.equal(folderKey(folder), key, 'acceptance ' + folder); }
});

test('all strikes on an index: Schwab refuses the whole chain and answers calls and puts apart, as measured on $SPX on November 5; a failed or empty side never leaves half a chain', async () => {
  const { GexService, CHAIN_SIZES } = await import('../server/desk/gex.mjs');
  const { mergeChainSides, normaliseChain } = await import('../server/desk/schwab.mjs');
  const day = new Date(Date.now() + 2 * 86400e3).toISOString().slice(0, 10), strikes = [7300, 7400, 7500];
  const contract = (side, strike) => ({ putCall: side, symbol: 'SPXW  ' + day.slice(2).replace(/-/g, '') + side[0] + '0' + strike + '000', strikePrice: strike, expirationDate: day + 'T20:00:00.000+00:00', gamma: 0.001, openInterest: 100, multiplier: 100, volatility: 20, bid: 1, ask: 1.1, last: 1, daysToExpiration: 2 });
  const map = side => ({ [day + ':2']: Object.fromEntries(strikes.map(s => [s + '.0', [contract(side, s)]])) });
  // A one-sided request: the other side has no contracts (counted on the real replies on November 5, which show only half the chain each).
  const side = type => ({ symbol: '$SPX', status: 'SUCCESS', underlyingPrice: 7425, underlying: { last: 7424.5, quoteTime: 1793894400000 }, isDelayed: false, isChainTruncated: false, numberOfContracts: strikes.length, callExpDateMap: type === 'CALL' ? map('CALL') : {}, putExpDateMap: type === 'PUT' ? map('PUT') : {} });
  let urls = [], refuse = null, answer = side;
  const api = new SchwabApi({ accessToken: async () => 'T' }, { fetch: async url => {
    urls.push(String(url)); const type = new URL(url).searchParams.get('contractType');
    if (!type || type === refuse) return { ok: false, status: 502, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => answer(type) };
  } });
  // The whole chain against the same fake Schwab is refused, as the real one does, so the request below only works because it is two.
  await assert.rejects(api.chainLook('$SPX', { range: 'ALL' }), /http-502/); urls = [];
  const merged = await api.chainSized('$SPX', CHAIN_SIZES.allStrikes);
  assert.equal(urls.length, 2); assert.equal(merged.numberOfContracts, 6);
  const normal = normaliseChain(merged, '$SPX', Date.now()), contracts = normal.contracts;
  assert.deepEqual(contracts.map(c => [c.put_call, c.strike]), [...strikes.map(s => ['CALL', s]), ...strikes.map(s => ['PUT', s])]);
  // The underlying survives the join: the chain's price and quote time come from it.
  assert.deepEqual([normal.spot, normal.last, normal.quoteTime], [7425, 7424.5, 1793894400000]);
  // Through the panel's real path.
  const gex = new GexService({ settings: {}, sources: new Map([['schwab', { streaming: () => false, api }]]), sourceStatus: { schwab: { state: 'connected' } }, markets: new Map() });
  let t = Date.now(); gex.clock = () => t; gex.captures = { save() {}, recent: async () => [] };
  assert.equal((await gex.wideChain('$SPX', 'allStrikes')).packed.rows.length, 6);
  // One side refused: the whole answer fails, and the panel's note names it.
  t += 6 * 60e3; refuse = 'PUT'; await assert.rejects(gex.wideChain('$SPX', 'allStrikes'), /http-502/); refuse = null;
  // One side empty, as if Schwab said FAILED for it: never half a chain. Both empty: not an empty chain in place of the standard one.
  t += 6 * 60e3; answer = type => (type === 'PUT' ? { ...side('PUT'), putExpDateMap: {} } : side(type)); await assert.rejects(gex.wideChain('$SPX', 'allStrikes'), /chain-side-empty/); answer = side;
  // Either side cut short or delayed marks the chain.
  assert.equal(mergeChainSides({ ...side('CALL'), isChainTruncated: true }, side('PUT')).isChainTruncated, true);
  assert.equal(mergeChainSides(side('CALL'), { ...side('PUT'), isChainTruncated: true }).isChainTruncated, true);
  assert.equal(mergeChainSides(side('CALL'), { ...side('PUT'), isDelayed: true }).isDelayed, true);
  assert.equal(mergeChainSides({ ...side('CALL'), isDelayed: true }, side('PUT')).isDelayed, true);
  assert.equal(mergeChainSides(side('CALL'), side('PUT')).isChainTruncated, false);
  assert.throws(() => mergeChainSides({ ...side('CALL'), callExpDateMap: {} }, { ...side('PUT'), putExpDateMap: {} }), /chain-side-empty/);
  assert.throws(() => mergeChainSides({ ...side('CALL'), callExpDateMap: {} }, side('PUT')), /chain-side-empty/, 'calls empty');
  // A date with no strikes, or a strike with no contracts, is still no contracts.
  assert.throws(() => mergeChainSides(side('CALL'), { ...side('PUT'), putExpDateMap: { [day + ':2']: {} } }), /chain-side-empty/);
  assert.throws(() => mergeChainSides({ ...side('CALL'), callExpDateMap: { [day + ':2']: { '7300.0': [] } } }, side('PUT')), /chain-side-empty/);
  // Each side is taken only from the reply that asked for it: a stray map on the other reply does not double the chain or replace it.
  const stray = mergeChainSides({ ...side('CALL'), putExpDateMap: { other: { '1.0': [contract('PUT', 1)] } } }, { ...side('PUT'), callExpDateMap: { other: { '1.0': [contract('CALL', 1)] } } });
  assert.deepEqual(normaliseChain(stray, '$SPX', Date.now()).contracts.map(c => [c.put_call, c.strike]), [...strikes.map(s => ['CALL', s]), ...strikes.map(s => ['PUT', s])]);
  gex.closed = true;
});

// TradeDesk's own Schwab connection against a stand-in Schwab (HTTP token/REST + streamer
// WebSocket on loopback): token bundle compatibility, automatic renewal, 7-day login rule,
// streaming and polling quotes, history bars, and gamma from Schwab chains projected onto NQ.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { acceptUpgrade } from '../server/desk/ws.mjs';
import { MemoryCredStore } from '../server/desk/credstore.mjs';
import { SCHWAB_TARGET, pyJson, configHash, bundle, parseBundle, loginState, normaliseToken, SchwabAuth, SchwabSource, callbackCode, authorizationUrl, nyDate } from '../server/desk/schwab.mjs';
import { Market } from '../server/desk/market.mjs';

const CONFIG = { client_id: 'APPKEY123', client_secret: 'sec:ret', redirect_uri: 'https://127.0.0.1:8182', scopes: '' };
const DAY = 86400e3;
function savedToken({ expiresInMs = 25 * 60e3, issuedAgo = DAY } = {}) {
  const now = Date.now();
  return bundle(CONFIG, { access_token: 'A0', refresh_token: 'R0', expires_at: new Date(now + expiresInMs).toISOString().replace('Z', '+00:00'), received_at: new Date(now).toISOString().replace('Z', '+00:00'), scope: null, refresh_expiry: 'unknown', refresh_issued_at: new Date(now - issuedAgo).toISOString().replace('Z', '+00:00') });
}

function chainFor(symbol, spot) {
  const today = nyDate(Date.now()), next = nyDate(Date.now() + 3 * DAY), map = side => {
    const out = {};
    for (const [exp, dte] of [[today, 0], [next, 3]]) {
      const strikes = {};
      for (let k = Math.round(spot) - 50; k <= Math.round(spot) + 50; k++) {
        const m = (k - spot) / spot, gamma = 0.05 * Math.exp(-((m / 0.02) ** 2)), oi = Math.round(1000 + 5000 * Math.exp(-((m / 0.03) ** 2)) * (side === 'CALL' ? (m > 0 ? 1.5 : 0.5) : (m < 0 ? 1.6 : 0.4)));
        strikes[k.toFixed(1)] = [{ putCall: side, symbol: `${symbol} ${exp}${side[0]}${k}`, strikePrice: k, multiplier: 100, delta: 0.5, gamma, theta: -0.1, vega: 0.2, rho: 0.01, openInterest: oi, daysToExpiration: dte, bid: 1, ask: 1.1, last: 1.05 }];
      }
      out[exp + ':' + dte] = strikes;
    }
    return out;
  };
  return { symbol, status: 'SUCCESS', underlyingPrice: spot, underlying: { last: spot }, isDelayed: false, isChainRealtime: true, callExpDateMap: map('CALL'), putExpDateMap: map('PUT') };
}

function fakeSchwab({ preferenceStatus = 200, refreshStatus = 200 } = {}) {
  const calls = { token: [], api: [], ws: [] }, sockets = new Set();
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'), send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    if (url.pathname === '/v1/oauth/token') {
      let body = ''; for await (const c of req) body += c;
      calls.token.push({ auth: req.headers.authorization, form: Object.fromEntries(new URLSearchParams(body)) });
      return refreshStatus === 200 ? send(200, { access_token: 'A' + calls.token.length, refresh_token: 'R0', token_type: 'Bearer', expires_in: 1800, scope: 'api', id_token: 'x' }) : send(refreshStatus, { error: 'invalid_grant' });
    }
    calls.api.push(url.pathname + url.search + ' ' + req.headers.authorization);
    if (req.headers.authorization === 'Bearer A0' && calls.api.filter(x => x.endsWith('Bearer A0')).length === 1 && url.pathname === '/marketdata/v1/quotes' && url.searchParams.get('symbols') === 'EXPIRE') return send(401, {});
    if (url.pathname === '/trader/v1/userPreference') return preferenceStatus === 200 ? send(200, { streamerInfo: [{ streamerSocketUrl: 'ws://127.0.0.1:' + server.address().port + '/ws', schwabClientCustomerId: 'CUST', schwabClientCorrelId: 'CORR', schwabClientChannel: 'N9', schwabClientFunctionId: 'APIAPP' }] }) : send(preferenceStatus, {});
    if (url.pathname === '/marketdata/v1/quotes') { const out = {}; for (const s of url.searchParams.get('symbols').split(',')) out[s] = { symbol: s, quote: { bidPrice: 749.1, askPrice: 749.3, lastPrice: 749.2, bidSize: 3, askSize: 4, totalVolume: 1000, quoteTime: Date.now(), tradeTime: Date.now() }, reference: { description: s + ' Trust' } }; return send(200, out); }
    if (url.pathname === '/marketdata/v1/pricehistory') return send(200, { symbol: url.searchParams.get('symbol'), candles: [{ datetime: 1791000000000, open: 1, high: 2, low: 0.5, close: 1.5, volume: 10 }, { datetime: 1791000060000, open: 1.5, high: 2.5, low: 1, close: 2, volume: 20 }] });
    if (url.pathname === '/marketdata/v1/chains') return send(200, chainFor(url.searchParams.get('symbol'), 749.2));
    send(404, {});
  });
  server.on('upgrade', (req, socket) => {
    const ws = acceptUpgrade(req, socket, { origin: 'x' }); if (!ws) return; sockets.add(ws);
    ws.onmessage = text => {
      const r = JSON.parse(text).requests[0]; calls.ws.push(r);
      if (r.command === 'LOGIN') ws.send(JSON.stringify({ response: [{ service: 'ADMIN', command: 'LOGIN', requestid: r.requestid, content: { code: r.parameters.Authorization.startsWith('A') ? 0 : 3, msg: 'ok' } }] }));
    };
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    const base = 'http://127.0.0.1:' + server.address().port;
    resolve({ server, calls, urls: { token: base + '/v1/oauth/token', authorize: base + '/authorize', api: base }, push: m => { for (const s of sockets) s.send(JSON.stringify(m)); }, close: () => { for (const s of sockets) s.socket.destroy(); server.close(); } });
  }));
}
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw Error('timeout'); await new Promise(r => setTimeout(r, 20)); } };

test('token bundle matches the Python engine format; 7-day login rule; callback checks', () => {
  assert.equal(pyJson({ scopes: '', client_id: 'a', redirect_uri: 'https://127.0.0.1:8182', client_secret: 'é/' }), '{"client_id":"a","client_secret":"\\u00e9/","redirect_uri":"https://127.0.0.1:8182","scopes":""}');
  const t = parseBundle(savedToken());
  assert.equal(t.client_config_sha256, configHash(CONFIG)); assert.equal(t.client_config.client_id, 'APPKEY123');
  assert.equal(loginState(null), 'login-needed');
  assert.equal(loginState(parseBundle(savedToken({ issuedAgo: 2 * DAY }))), 'ok');
  assert.equal(loginState(parseBundle(savedToken({ issuedAgo: 6.5 * DAY }))), 'expiring');
  assert.equal(loginState(parseBundle(savedToken({ issuedAgo: 7.1 * DAY }))), 'login-needed');
  const legacy = { ...parseBundle(savedToken()), refresh_issued_at: undefined, received_at: new Date(Date.now() - 8 * DAY).toISOString() };
  assert.equal(loginState(legacy), 'login-needed'); // last renewal over 7 days ago → refresh certainly expired
  const renewed = normaliseToken({ access_token: 'N', token_type: 'Bearer', expires_in: 1800 }, Date.now(), { refresh_token: 'R0', refresh_issued_at: 'X' });
  assert.equal(renewed.refresh_token, 'R0'); assert.equal(renewed.refresh_issued_at, 'X'); assert.match(renewed.expires_at, /\+00:00$/);
  const url = new URL(authorizationUrl(CONFIG, 'STATE123'));
  assert.equal(url.searchParams.get('client_id'), 'APPKEY123'); assert.equal(url.searchParams.get('redirect_uri'), CONFIG.redirect_uri);
  assert.equal(callbackCode('https://127.0.0.1:8182/?code=C0DE%40abc&session=s&state=STATE123', CONFIG.redirect_uri, 'STATE123'), 'C0DE@abc');
  assert.throws(() => callbackCode('https://127.0.0.1:8182/?code=x&state=OTHER', CONFIG.redirect_uri, 'STATE123'), /state-mismatch/);
  assert.throws(() => callbackCode('https://evil.example/?code=x&state=STATE123', CONFIG.redirect_uri, 'STATE123'), /callback-mismatch/);
});

test('access token renews automatically before expiry and on a 401; refused refresh means login needed', async () => {
  const f = await fakeSchwab(), store = new MemoryCredStore({ [SCHWAB_TARGET]: savedToken({ expiresInMs: 60e3 }) });
  const issued = parseBundle(await store.read(SCHWAB_TARGET)).refresh_issued_at;
  const auth = new SchwabAuth({ store, urls: f.urls });
  assert.equal(await auth.accessToken(), 'A1'); // < 2 min left → renewed first
  assert.equal(f.calls.token[0].form.grant_type, 'refresh_token'); assert.equal(f.calls.token[0].form.refresh_token, 'R0');
  assert.equal(f.calls.token[0].auth, 'Basic ' + Buffer.from('APPKEY123:sec:ret').toString('base64'));
  const stored = parseBundle(await store.read(SCHWAB_TARGET));
  assert.equal(stored.access_token, 'A1'); assert.equal(stored.refresh_token, 'R0'); assert.equal(stored.client_config_sha256, configHash(CONFIG));
  assert.equal(stored.refresh_issued_at, issued); // renewal does not restart Schwab's 7-day clock
  f.close();
  const h = await fakeSchwab(), store3 = new MemoryCredStore({ [SCHWAB_TARGET]: savedToken() });
  const { SchwabApi } = await import('../server/desk/schwab.mjs');
  const auth3 = new SchwabAuth({ store: store3, urls: h.urls }), api = new SchwabApi(auth3, { urls: h.urls });
  const q = await api.quotes(['EXPIRE']); // first answer 401 → renew → retried with the new token
  assert.ok(q.EXPIRE); assert.equal(h.calls.token.length, 1); assert.ok(h.calls.api.at(-1).endsWith('Bearer A1'));
  h.close();
  const g = await fakeSchwab({ refreshStatus: 400 }), store2 = new MemoryCredStore({ [SCHWAB_TARGET]: savedToken({ expiresInMs: 10e3 }) });
  const auth2 = new SchwabAuth({ store: store2, urls: g.urls });
  await assert.rejects(auth2.accessToken(), /login-needed/); assert.equal(auth2.state(), 'login-needed');
  g.close();
});

test('Schwab source: stream login, level-1 quotes and minute bars become desk lines; history bars; search', async () => {
  const f = await fakeSchwab(), store = new MemoryCredStore({ [SCHWAB_TARGET]: savedToken() });
  const src = new SchwabSource({ store, urls: f.urls, WebSocketImpl: globalThis.WebSocket, pollMs: 60e3 }), lines = [];
  src.onLine(l => lines.push(l));
  await src.start();
  assert.ok(lines.some(l => l[0] === 'S' && l[1] === 'connected' && l[3] === 'schwab-stream'));
  const login = f.calls.ws.find(r => r.command === 'LOGIN');
  assert.equal(login.parameters.Authorization, 'A0'); assert.equal(login.SchwabClientCustomerId, 'CUST');
  src.send({ op: 'sub', id: 5, ex: 'US', sym: 'QQQ' });
  await until(() => f.calls.ws.some(r => r.command === 'ADD' && r.service === 'CHART_EQUITY' && r.parameters.keys === 'QQQ'));
  const m = new Market('US:QQQ'); src.onLine(l => { if (l[1] === 'US:QQQ') m.apply(l); });
  f.push({ data: [{ service: 'LEVELONE_EQUITIES', timestamp: Date.now(), content: [{ key: 'QQQ', 1: 749.5, 2: 749.6, 3: 749.55, 4: 2, 5: 3, 8: 2000000, 35: Date.now() }] }] });
  f.push({ data: [{ service: 'LEVELONE_EQUITIES', timestamp: Date.now(), content: [{ key: 'QQQ', 3: 749.6 }] }] });
  f.push({ data: [{ service: 'CHART_EQUITY', timestamp: Date.now(), content: [{ key: 'QQQ', 1: 10, 2: 749, 3: 750, 4: 748, 5: 749.6, 6: 50000, 7: 1791000000000, 8: 1 }] }] });
  await until(() => m.lastTick === 74960);
  assert.equal(m.bbo.bid, 74950); assert.equal(m.bbo.ask, 74960); assert.equal(m.stats.exchangeVolume, 2000000); assert.equal(m.inst.type, 'Stock');
  src.send({ op: 'bars', id: 9, ex: 'US', sym: 'QQQ', type: 'minute', start: 1790999000, end: 1791000100 });
  await until(() => lines.some(l => l[0] === 'BARE' && l[1] === 9));
  const bars = lines.filter(l => l[0] === 'BAR' && l[1] === 9);
  assert.deepEqual(bars.map(b => [b[4], b[6], b[9], b[10]]), [[1791000000000000, 1, 1.5, 10], [1791000060000000, 1.5, 2, 20]]);
  src.send({ op: 'sub', id: 6, ex: 'EUREX', sym: 'FDAXZ6' }); // an exchange Schwab does not carry; a future it does is in desk-schwab-futures.test.mjs
  assert.ok(lines.some(l => l[0] === 'ACK' && l[1] === 6 && l[3] === false));
  await src.stop(); f.close();
});

test('without the streamer (userPreference refused) quotes are polled; no login means a clear login-needed status', async () => {
  const f = await fakeSchwab({ preferenceStatus: 403 }), store = new MemoryCredStore({ [SCHWAB_TARGET]: savedToken() });
  const src = new SchwabSource({ store, urls: f.urls, WebSocketImpl: globalThis.WebSocket, pollMs: 50, minutePollMs: 60000, retryDelays: [60] }), lines = [];
  src.onLine(l => lines.push(l));
  await src.start();
  assert.ok(lines.some(l => l[0] === 'S' && l[1] === 'connected' && /polling/.test(l[3])));
  // The stand-in's minute candles are 2026-09-22 16:00 and 16:01 UTC; pretend "now" is 16:00:30 that day
  // (the token clock is unaffected) so they fall inside the 04:00 New York session.
  src.now = () => 1791000030000;
  src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' });
  await until(() => lines.some(l => l[0] === 'LP' && l[1] === 'US:SPY' && l[2] === 749.2));
  // Polling mode also delivers minute bars (volume per minute) as MB lines, like the streamer's CHART_EQUITY.
  await until(() => lines.filter(l => l[0] === 'MB').length >= 2);
  assert.deepEqual(lines.filter(l => l[0] === 'MB').map(l => [l[1], l[2], l[7]]), [['US:SPY', 1791000000000 * 1000, 10], ['US:SPY', 1791000060000 * 1000, 20]]);
  await src.stop(); f.close();
  const none = new SchwabSource({ store: new MemoryCredStore(), urls: f.urls }), got = [];
  none.onLine(l => got.push(l)); await none.start();
  assert.ok(got.some(l => l[0] === 'S' && l[1] === 'stopped' && l[2] === 'login-needed'));
});

test('gamma for NQ from Schwab QQQ options, projected with the live NQ/QQQ ratio; QQQ itself at its strikes', async () => {
  const f = await fakeSchwab(), dir = mkdtempSync(join(tmpdir(), 'schwabgex-'));
  const { DeskService } = await import('../server/desk/service.mjs');
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const s = new DeskService({ runtime: dir, bridgeExe: '/none', bridgeConfig: '/none', simulatorOptions: { historyHours: 0.1 }, schwabOptions: { store: new MemoryCredStore({ [SCHWAB_TARGET]: savedToken() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket } });
  await s.start(); await s.connect('schwab');
  assert.equal(s.sourceStatus.schwab.state, 'connected');
  const nq = new Market('CME:NQZ6'); nq.id = 'rithmic|CME:NQZ6'; nq.source = 'rithmic'; s.markets.set(nq.id, nq);
  nq.apply(['T', 'CME:NQZ6', 'U', Date.now() * 1000, 31060, 1, 'B', '', '', '', 0, 0, 0, 0]);
  const client = { send() {} }; s.gex.add(client, nq.id, 'auto');
  let r = await s.gex.refresh(nq.id, 'auto'); // QQQ market is added on demand
  await until(() => s.markets.get('schwab|US:QQQ')?.lastTick != null);
  s.gex.chains.clear(); nq.apply(['T', 'CME:NQZ6', 'U', Date.now() * 1000, 31060, 1, 'B', '', '', '', 0, 0, 0, 0]);
  r = await s.gex.refresh(nq.id, 'auto');
  assert.equal(r.source, 'schwab'); assert.equal(r.status, 'ok'); assert.match(r.reason, /live ratio/);
  const ratio = 31060 / 749.2, wall = r.levels.find(l => l.kind === 'call_wall');
  assert.ok(Math.abs(r.ratio - ratio) < 1e-9 && Math.abs(wall.price - wall.source * ratio) < 1e-6);
  const q = await s.gex.refresh('schwab|US:QQQ', 'auto');
  assert.equal(q.status, 'ok'); assert.equal(q.ratio, 1); assert.equal(q.levels.find(l => l.kind === 'call_wall').price, q.levels.find(l => l.kind === 'call_wall').source);
  assert.equal(f.calls.api.filter(c => c.startsWith('/marketdata/v1/chains')).length, 2); // cached between refreshes
  await s.stop(); f.close(); rmSync(dir, { recursive: true });
});

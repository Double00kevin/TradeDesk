// Alpaca equities trade feed (server/desk/alpaca.mjs) against a stand-in Alpaca on loopback (HTTP historical endpoints +
// the WebSocket stream). Fixtures are the message examples of Alpaca's official docs as captured in
// docs/ALPACA_MARKET_DATA_REFERENCE.md; expected values are worked by hand from those examples and the quote rule, not
// read from the code. Offline only: no Alpaca call, no key. Synthetic lines are never live acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SCHWAB_TARGET } from '../server/desk/schwab.mjs';
import { acceptUpgrade } from '../server/desk/ws.mjs';
import { MemoryCredStore } from '../server/desk/credstore.mjs';
import {
  ALPACA_TARGET, FEEDS, keysBundle, parseKeys, keysState, validateKeys, rfc3339Us, conditionClass, inferSide, tradeLine, quoteOf, barOf, tradeIdOf, QuoteRing, isoUs,
  AlpacaApi, AlpacaSource, alpacaAdapter, STREAM_ERRORS,
} from '../server/desk/alpaca.mjs';
import { checkAdapter, lineChecker, AdapterRegistry } from '../server/desk/adapters.mjs';
import { capabilityMatrix, featureState, ALPACA_EQUITY, CAPS } from '../src/core/capabilities.mjs';
import { makeInstrument } from '../src/core/instrument.mjs';
import { sideBasisText } from '../src/core/source-status.mjs';

const KEYS = { key_id: 'PKTESTKEYID', secret_key: 'test-secret-value' };
const bundleText = () => keysBundle(KEYS);
const until = async (fn, ms = 4000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw Error('timeout waiting'); await new Promise(r => setTimeout(r, 10)); } };
const pause = ms => new Promise(r => setTimeout(r, ms));
const US = (h, m, s = 0, ms = 0, micro = 0) => Date.UTC(2026, 9, 30, h, m, s, ms) * 1000 + micro; // 2026-10-30 UTC (a Friday; 13:30 UTC = 09:30 ET)
const iso = us => isoUs(us);

/**
 * Stand-in Alpaca: HTTP historical endpoints (trades, quotes, bars, quotes/latest, each answered by `rest(path, url)`) and a
 * WebSocket server on `/v2/<feed>` speaking the documented control messages: connected → auth (402 on a wrong key) →
 * authenticated; subscribe → the whole subscription list, or error 405 for symbols in `limit`; `push(list)` sends data.
 */
function fakeAlpaca({ rest = () => [404, {}], limit = new Set(), mute = new Set(), muteOnce = new Set(), slow = new Set(), feedAllowed = () => true, rateHeaders = null } = {}) {
  const calls = { api: [], ws: [], paths: [] }, sockets = new Set(); let subs = { trades: [], quotes: [], bars: [] };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x'); calls.api.push({ path: url.pathname, params: Object.fromEntries(url.searchParams), key: req.headers['apca-api-key-id'], secret: req.headers['apca-api-secret-key'] });
    const send = (status, body, extra = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...extra }); res.end(JSON.stringify(body)); };
    if (req.headers['apca-api-key-id'] !== KEYS.key_id) return send(403, { message: 'forbidden' });
    const [status, body, extra] = (await rest(url.pathname, url, calls.api.length)) || [404, {}];
    send(status, body, { ...(rateHeaders || {}), ...(extra || {}) });
  });
  server.on('upgrade', (req, socket) => {
    calls.paths.push(new URL(req.url, 'http://x').pathname);
    const ws = acceptUpgrade(req, socket, { origin: undefined }); if (!ws) return; sockets.add(ws); ws.authed = false;
    ws.onclose = () => sockets.delete(ws);
    ws.send(JSON.stringify([{ T: 'success', msg: 'connected' }]));
    ws.onmessage = text => {
      const m = JSON.parse(text); calls.ws.push(m);
      if (m.action === 'auth') {
        if (m.key !== KEYS.key_id || m.secret !== KEYS.secret_key) { ws.send(JSON.stringify([{ T: 'error', code: 402, msg: 'auth failed' }])); return; }
        if (!feedAllowed(calls.paths.at(-1))) { ws.send(JSON.stringify([{ T: 'error', code: 409, msg: 'insufficient subscription' }])); return; }
        ws.authed = true; ws.send(JSON.stringify([{ T: 'success', msg: 'authenticated' }])); return;
      }
      if (m.action === 'subscribe' || m.action === 'unsubscribe') {
        const over = (m.trades || []).find(s => limit.has(s));
        if (m.action === 'subscribe' && (m.trades || []).some(s => mute.has(s))) return; // never answered
        if (m.action === 'subscribe' && (m.trades || []).some(s => muteOnce.has(s))) { for (const s of m.trades) muteOnce.delete(s); return; } // the first attempt is lost
        if (m.action === 'subscribe' && over) { ws.send(JSON.stringify([{ T: 'error', code: 405, msg: 'symbol limit exceeded' }])); return; }
        for (const ch of ['trades', 'quotes', 'bars']) { const list = new Set(subs[ch]); for (const s of m[ch] || []) m.action === 'subscribe' ? list.add(s) : list.delete(s); subs[ch] = [...list]; }
        const answer = () => ws.send(JSON.stringify([{ T: 'subscription', ...subs, updatedBars: [], dailyBars: [], statuses: [], lulds: [], corrections: subs.trades, cancelErrors: subs.trades }]));
        if ((m.trades || []).some(s => slow.has(s))) setTimeout(answer, 60); else answer();
      }
    };
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    resolve({ calls, subs: () => subs, urls: { data: 'http://127.0.0.1:' + port, stream: 'ws://127.0.0.1:' + port }, sockets,
      push: list => { for (const s of sockets) if (s.authed) s.send(JSON.stringify(list)); },
      dropAll: () => { for (const s of sockets) s.close(1006); },
      close: () => { for (const s of sockets) s.socket.destroy(); server.close(); } });
  }));
}
async function startSource(f, opts = {}) {
  const logs = [], lines = [];
  const src = new AlpacaSource({ store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, retryDelays: [0.05, 0.05], factsDelayMs: 5, stallCheckMs: 60e3, log: t => logs.push(t), ...opts });
  src.onLine(l => lines.push(l)); await src.start();
  return { src, lines, logs, facts: () => lines.filter(l => l[0] === 'SCAP').at(-1)?.[1], of: type => lines.filter(l => l[0] === type) };
}
// Official examples (reference §3.1–§3.4).
const T_AAPL = { T: 't', i: 96921, S: 'AAPL', x: 'D', p: 126.55, s: 1, t: '2021-02-22T15:51:44.208Z', c: ['@', 'I'], z: 'C' };
const Q_AMD = { T: 'q', S: 'AMD', bx: 'U', bp: 87.66, bs: 1, ax: 'Q', ap: 87.68, as: 4, t: '2021-02-22T15:51:45.335689322Z', c: ['R'], z: 'C' };
const B_SPY = { T: 'b', S: 'SPY', o: 388.985, h: 389.13, l: 388.975, c: 389.12, v: 49378, n: 461, vw: 389.062639, t: '2021-02-22T19:15:00Z' };
const C_EEM = { T: 'c', S: 'EEM', x: 'M', oi: 52983525033527, op: 39.1582, os: 440000, oc: [' ', '7'], ci: 52983525034326, cp: 39.1809, cs: 440000, cc: [' ', '7'], z: 'B', t: '2023-04-06T14:25:06.542305024Z' };
const X_GOOGL = { T: 'x', S: 'GOOGL', i: 465, x: 'D', p: 105.31, s: 300, a: 'C', z: 'C', t: '2023-04-06T13:15:42.83540958Z' };

// ---- pure rules ---------------------------------------------------------------------------------
// The real helper (runtime\desk\bin\TradeDesk.CredStore.exe, built from scripts/desk/CredStore.cs by the launcher) refuses
// any target outside its allow list with exit 2 — on October 31, 2026 the list named only the Schwab token, so
// `TradeDesk.cmd alpaca-keys` ended with "Windows Credential Manager refused the write". The tests use MemoryCredStore,
// so the list is checked here against the targets the desk code actually uses.
test('credential helper: the allow list in scripts/desk/CredStore.cs names exactly the Alpaca and Schwab targets the desk uses', () => {
  const src = readFileSync(new URL('../scripts/desk/CredStore.cs', import.meta.url), 'utf8');
  const m = src.match(/static readonly string\[\] Allowed = \{([^}]*)\}/);
  assert.ok(m, 'the Allowed list is in CredStore.cs');
  const names = [...m[1].matchAll(/"([^"]+)"/g)].map(x => x[1]).sort();
  assert.deepEqual(names, [ALPACA_TARGET, SCHWAB_TARGET].sort());
});

test('keys bundle: validated, saved as JSON for the credential store, read back; an empty bundle means keys-needed', () => {
  const k = parseKeys(bundleText());
  assert.deepEqual([k.key_id, k.secret_key, typeof k.saved_at], ['PKTESTKEYID', 'test-secret-value', 'string']);
  assert.equal(keysState(k), 'ok'); assert.equal(keysState(null), 'keys-needed');
  assert.throws(() => validateKeys({ key_id: 'has space', secret_key: 'x' }), /invalid-alpaca-key-id/);
  assert.throws(() => validateKeys({ key_id: 'ok', secret_key: 'ctl\u0001' }), /invalid-alpaca-secret/);
  assert.throws(() => parseKeys('{}'), /invalid-alpaca-keys/); // --forget writes an empty bundle
});

test('RFC-3339 nanosecond timestamps → whole µs (nanoseconds truncated); the docs examples', () => {
  // 2021-02-22T15:51:45.335689322Z: ms 1614009105335 → µs …335689 (the 322 ns are dropped).
  assert.equal(rfc3339Us('2021-02-22T15:51:45.335689322Z'), Date.UTC(2021, 1, 22, 15, 51, 45, 335) * 1000 + 689);
  assert.equal(rfc3339Us('2021-02-22T15:51:44.208Z'), Date.UTC(2021, 1, 22, 15, 51, 44, 208) * 1000);
  assert.equal(rfc3339Us('2021-02-22T19:15:00Z'), Date.UTC(2021, 1, 22, 19, 15) * 1000);
  assert.equal(rfc3339Us('2023-04-06T13:15:42.83540958Z'), Date.UTC(2023, 3, 6, 13, 15, 42, 835) * 1000 + 409);
  assert.equal(rfc3339Us('2026-10-30T09:30:00-04:00'), Date.UTC(2026, 9, 30, 13, 30) * 1000);
  assert.equal(rfc3339Us('not a time'), null); assert.equal(rfc3339Us(''), null);
  assert.equal(iso(US(13, 30, 0, 0, 7)), '2026-10-30T13:30:00.000007Z');
  assert.equal(iso(US(13, 30, 0, 0, 7) + 0.6), '2026-10-30T13:30:00.000008Z'); // whole µs on the wire (a fractional quote age would otherwise make a malformed time)
});

test('trade conditions: the FAQ minute-bar table decides price-updating vs volume-only vs not-counted (strictest rule, per tape)', () => {
  assert.deepEqual(conditionClass(['@'], 'C'), { price: true, volume: true });          // regular sale
  assert.deepEqual(conditionClass(['@', 'I'], 'C'), { price: false, volume: true });    // odd lot: volume only (the docs' own example)
  assert.deepEqual(conditionClass(['@', '4', 'I'], 'C'), { price: false, volume: true }); // the FAQ example: @, 4, I → only volume
  assert.deepEqual(conditionClass(['@', '4'], 'C'), { price: false, volume: true });    // derivatively priced: no price on a minute bar
  assert.deepEqual(conditionClass(['@', 'F', 'T', 'I'], 'C'), { price: false, volume: true }); // the wscat sample's AAPL trades
  assert.deepEqual(conditionClass(['@', 'F', 'T'], 'C'), { price: true, volume: true }); // sweep + extended hours: regular on a minute bar
  assert.deepEqual(conditionClass(['B'], 'C'), { price: true, volume: true });          // B on tape C = Bunched Trade (updates)
  assert.deepEqual(conditionClass(['B'], 'A'), { price: false, volume: true });         // B on tape A = Average Price Trade (no price)
  assert.deepEqual(conditionClass(['B'], ''), { price: false, volume: true });          // no tape: the strictest reading
  assert.deepEqual(conditionClass(['M'], 'A'), { price: false, volume: false });        // official close: neither
  assert.deepEqual(conditionClass(['Q'], 'C'), { price: false, volume: false });        // official open: neither
  assert.deepEqual(conditionClass([' ', '7'], 'B'), { price: false, volume: true });    // the EEM correction's conditions (blank + qualified contingent)
  assert.deepEqual(conditionClass([], 'A'), { price: true, volume: true });             // no condition = regular sale (tapes A/B)
  assert.deepEqual(conditionClass(['?'], 'A'), { price: true, volume: true });          // an unknown code is not in the table: regular
});

test('quote rule, hand-worked: at/above ask = buy, at/below bid = sell, inside = unknown; locked, crossed, stale, missing and later quotes = unknown', () => {
  const q = { bid: 100.00, ask: 100.02, time: 1_000_000 };
  const s = (p, quote = q, t = 1_000_500) => inferSide(p, quote, t, 30e6);
  assert.deepEqual(s(100.02), { side: 'B', basis: 'at-or-above-ask' });
  assert.deepEqual(s(100.05), { side: 'B', basis: 'at-or-above-ask' });
  assert.deepEqual(s(100.00), { side: 'S', basis: 'at-or-below-bid' });
  assert.deepEqual(s(99.99), { side: 'S', basis: 'at-or-below-bid' });
  assert.deepEqual(s(100.01), { side: '', basis: 'inside-spread' });
  assert.deepEqual(s(100.05, null), { side: '', basis: 'no-quote' });
  assert.deepEqual(s(100.05, { bid: null, ask: null, time: 1 }), { side: '', basis: 'no-quote' });
  assert.deepEqual(s(100.05, q, 1_000_000 + 30e6 + 1), { side: '', basis: 'stale-quote' });   // 30 s + 1 µs after the quote
  assert.deepEqual(s(100.05, q, 1_000_000 + 30e6), { side: 'B', basis: 'at-or-above-ask' });  // exactly 30 s: still counts
  assert.deepEqual(s(100.05, q, 999_999), { side: '', basis: 'quote-after-trade' });           // the only quote held is later than the trade
  assert.deepEqual(s(100.05, { afterTrade: true }), { side: '', basis: 'quote-after-trade' });
  assert.deepEqual(s(100.02, { bid: 100.03, ask: 100.01, time: 1_000_000 }), { side: '', basis: 'crossed' });
  const locked = { bid: 100, ask: 100, time: 1_000_000 };
  assert.deepEqual(s(100, locked), { side: '', basis: 'locked' });
  assert.deepEqual(s(100.01, locked), { side: 'B', basis: 'at-or-above-ask' });
  assert.deepEqual(s(99.99, locked), { side: 'S', basis: 'at-or-below-bid' });
  assert.deepEqual(s(99, { bid: 100, ask: null, time: 1_000_000 }), { side: 'S', basis: 'at-or-below-bid' });
  assert.deepEqual(s(101, { bid: 100, ask: null, time: 1_000_000 }), { side: '', basis: 'one-sided-quote' });
  assert.equal(sideBasisText('inferred-quote-rule').startsWith('INFERRED by the quote rule'), true);
});

test('trade line from the docs examples: odd lot → TC with the raw codes; regular → T; official close → not a print; id = exchange:id; fields 15–18 kept', () => {
  const quote = { bid: 126.50, ask: 126.55, time: rfc3339Us('2021-02-22T15:51:44.000Z') };
  const tc = tradeLine('US:AAPL', T_AAPL, { receiveUs: 7, quote });
  // 126.55 at the ask → buy; ['@','I'] does not update the price → condition trade, codes '@,I' in field 9 and 15.
  assert.deepEqual(tc, ['TC', 'US:AAPL', 'U', Date.UTC(2021, 1, 22, 15, 51, 44, 208) * 1000, 126.55, 1, 'B', '', '', '@,I', 7, 0, 0, 0, 'D:96921', '@,I', 'D', 'C', 'at-or-above-ask']);
  const t = tradeLine('US:AAPL', { ...T_AAPL, c: ['@'], i: 628, x: 'K' }, { receiveUs: 7, quote: { ...quote, bid: 126.56, ask: 126.60 } });
  assert.deepEqual(t.slice(0, 10), ['T', 'US:AAPL', 'U', Date.UTC(2021, 1, 22, 15, 51, 44, 208) * 1000, 126.55, 1, 'S', '', '', '']);
  assert.deepEqual(t.slice(14), ['K:628', '@', 'K', 'C', 'at-or-below-bid']);
  assert.equal(tradeLine('US:AAPL', { ...T_AAPL, c: ['M'] }, { receiveUs: 7, quote }), null); // neither price nor volume: not a tape print
  assert.equal(tradeLine('US:AAPL', { ...T_AAPL, s: 0 }, { receiveUs: 7, quote }), null);
  assert.equal(tradeLine('US:AAPL', { ...T_AAPL, t: 'bad' }, { receiveUs: 7, quote }), null);
  const h = tradeLine('US:AAPL', T_AAPL, { cb: 'H', receiveUs: 7, requestId: 42, quote: null });
  assert.deepEqual([h[2], h[6], h[13], h[18]], ['H', '', 42, 'no-quote']);
  assert.equal(tradeIdOf('D', 96921), 'D:96921'); assert.equal(tradeIdOf(undefined, 5), ':5');
  // Quote: sizes in round lots → shares; bar: the SPY example.
  assert.deepEqual(quoteOf(Q_AMD), { time: Date.UTC(2021, 1, 22, 15, 51, 45, 335) * 1000 + 689, bid: 87.66, ask: 87.68, bidSize: 100, askSize: 400, bx: 'U', ax: 'Q' });
  assert.deepEqual(barOf(B_SPY), { time: Date.UTC(2021, 1, 22, 19, 15) * 1000, open: 388.985, high: 389.13, low: 388.975, close: 389.12, volume: 49378, trades: 461, vwap: 389.062639 });
  const ring = new QuoteRing(3);
  for (const time of [10, 30, 20, 40]) ring.push({ time, bid: time, ask: time + 1 });
  assert.deepEqual(ring.rows.map(r => r.time), [20, 30, 40]); // sorted, bounded
  assert.equal(ring.at(35).time, 30); assert.equal(ring.at(40).time, 40); assert.deepEqual(ring.at(5), { afterTrade: true }); assert.equal(new QuoteRing().at(5), null);
  // Binary search agrees with a linear scan on 5,000 random times; the time-bounded live ring keeps the quote age only (the newest always kept).
  const big = new QuoteRing(Infinity), times = Array.from({ length: 5000 }, () => Math.floor(Math.random() * 1e6)).sort((a, b) => a - b);
  for (const time of times) big.push({ time });
  for (const t of [-1, 0, 123456, 999999, 1e6, 5e5]) { const lin = times.filter(x => x <= t).at(-1); assert.equal(big.at(t)?.time ?? (big.at(t)?.afterTrade ? 'after' : null), lin ?? 'after', 'at ' + t); }
  const live = new QuoteRing(4096, 30e6);
  for (const time of [0, 10e6, 50e6]) live.push({ time });
  assert.deepEqual(live.rows.map(r => r.time), [50e6]); // 0 and 10 s are older than 50 s − 30 s
  live.push({ time: 70e6 }); live.push({ time: 75e6 }); assert.deepEqual(live.rows.map(r => r.time), [50e6, 70e6, 75e6]);
});

test('capability facts: side is inferred (conditional, named rule), depth / MBO / order ids no → iceberg and absorption say what they still need; footprint, delta, sweep limited; feed and 405 observed', () => {
  const inst = makeInstrument('US', 'SPY');
  assert.ok(CAPS.every(([k]) => Array.isArray(ALPACA_EQUITY[k])), 'every capability declared');
  const m = capabilityMatrix('alpaca', inst);
  assert.equal(m.get('trades').state, 'yes'); assert.equal(m.get('side').state, 'conditional'); assert.match(m.get('side').reason, /quote rule.*at or above the ask = buy.*never mixed with Rithmic/i);
  assert.deepEqual([m.get('depth').state, m.get('mbo').state, m.get('orderIds').state, m.get('corrections').state, m.get('conditions').state, m.get('quotes').state], ['no', 'no', 'no', 'yes', 'yes', 'yes']);
  const f = k => featureState(m, k);
  assert.equal(f('footprint').state, 'limited'); assert.match(f('footprint').reason, /Inferred by the quote rule/);
  assert.equal(f('delta').state, 'limited'); assert.equal(f('sweep').state, 'limited'); assert.equal(f('tape').state, 'enabled'); assert.equal(f('vwap').state, 'enabled'); assert.equal(f('profile').state, 'enabled');
  assert.equal(f('iceberg').state, 'disabled'); assert.match(f('iceberg').reason, /market by order.*order ids|order ids.*market by order/i); assert.match(f('iceberg').reason, /iceberg signal needs market-by-order data/i);
  assert.equal(f('absorption').state, 'disabled'); assert.match(f('absorption').reason, /no market by price.*absorption/i);
  assert.equal(f('dom').state, 'disabled'); assert.equal(f('gamma').state, 'disabled');
  const basic = capabilityMatrix('alpaca', inst, { feed: 'iex', plan: { name: 'Basic', coverage: 'IEX exchange only (about 2.5 % of US volume)', symbolLimit: 30, restPerMinute: 200, realtime: true, delayed: false } });
  assert.equal(basic.get('realtime').state, 'conditional'); assert.match(basic.get('realtime').reason, /iex \(Basic plan\): IEX exchange only/);
  assert.equal(basic.get('entitlement').state, 'yes'); assert.match(basic.get('entitlement').reason, /Basic plan on feed iex \(30 streamed symbols, 200 REST/);
  const plus = capabilityMatrix('alpaca', inst, { feed: 'sip', plan: { name: 'Algo Trader Plus', coverage: 'all US stock exchanges (consolidated tape)', symbolLimit: null, restPerMinute: 10000, realtime: true, delayed: false } });
  assert.equal(plus.get('realtime').state, 'yes'); assert.match(plus.get('entitlement').reason, /unlimited symbols/);
  const over = capabilityMatrix('alpaca', inst, { feed: 'iex', plan: { name: 'Basic', symbolLimit: 30, coverage: 'x', restPerMinute: 200 }, refused: { code: 405, message: 'symbol limit exceeded' } });
  assert.equal(over.get('entitlement').state, 'no'); assert.match(over.get('entitlement').reason, /symbol limit exceeded \(405\).*30 symbols/);
  const counted = capabilityMatrix('alpaca', inst, { side: { maxAgeS: 30 }, sideStats: { B: 7, S: 5, 'inside-spread': 2, 'no-quote': 1 } });
  assert.match(counted.get('side').reason, /12 prints with an inferred side, 3 unknown \(inside the spread 2, no usable quote 1\)/);
  const replay = capabilityMatrix('replay-2', inst, {}, 'alpaca');
  assert.equal(replay.get('trades').state, 'recorded'); assert.equal(replay.get('side').state, 'recorded'); assert.match(replay.get('side').reason, /As recorded.*Inferred by the quote rule/);
  const registry = new AdapterRegistry();
  assert.throws(() => registry.register(alpacaAdapter()), /reserved for a built-in source/);
  registry.register(alpacaAdapter(), { builtin: true });
  assert.equal(registry.describe('alpaca').adapter.label, 'Stocks / ETFs trades (Alpaca)');
});

// ---- the stream against the stand-in ---------------------------------------------------------------
test('stream: auth, subscribe confirmation, quotes → BB (shares), trades → T/TC with the inferred side, official prints counted not emitted, corrections and cancels by id, bar cross-check and MB, facts', async () => {
  const f = await fakeAlpaca();
  const { src, lines, logs, facts, of } = await startSource(f);
  try {
    assert.deepEqual(lines.filter(l => l[0] === 'S').map(l => l.slice(0, 3)), [['S', 'connecting', 'alpaca-auth'], ['S', 'connected', 'login-complete']]);
    assert.match(of('S')[1][3], /alpaca-stream iex \(Basic: IEX exchange only/);
    assert.equal(f.calls.paths[0], '/v2/iex');
    assert.equal(f.calls.ws[0].action, 'auth'); assert.equal(f.calls.ws[0].key, KEYS.key_id);
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'spy', depth: true, mbo: true });
    await until(() => of('ACK').length);
    assert.deepEqual(of('ACK')[0], ['ACK', 1, 'sub', true, '']);
    assert.deepEqual(of('REF')[0].slice(0, 3), ['REF', 1, 0]); assert.deepEqual([of('REF')[0][3][1], of('REF')[0][3][2]], ['SPY', 'SPY (Alpaca iex)']); // the feed is in the recorded reference row
    assert.deepEqual(of('INC')[0], ['INC', 1, 'US:SPY', 0, [[null, 'None', null, 'None', 0.01, 2]]]);
    assert.deepEqual(f.calls.ws[1], { action: 'subscribe', trades: ['SPY'], quotes: ['SPY'], bars: ['SPY'] });
    assert.deepEqual(f.subs().trades, ['SPY']);
    const t0 = US(13, 31, 0);
    // A quote (1 lot bid, 4 lots ask), then prints: at the ask (buy), at the bid (sell), inside (unknown), an odd lot at the ask (TC), an official close (not a print).
    f.push([{ T: 'q', S: 'SPY', bx: 'V', bp: 500.00, bs: 1, ax: 'V', ap: 500.02, as: 4, t: iso(t0), c: ['R'], z: 'B' }]);
    f.push([{ T: 't', S: 'SPY', i: 1, x: 'V', p: 500.02, s: 100, t: iso(t0 + 1000), c: ['@'], z: 'B' }, { T: 't', S: 'SPY', i: 2, x: 'V', p: 500.00, s: 200, t: iso(t0 + 2000), c: ['@'], z: 'B' }]);
    f.push([{ T: 't', S: 'SPY', i: 3, x: 'V', p: 500.01, s: 50, t: iso(t0 + 3000), c: ['@'], z: 'B' }, { T: 't', S: 'SPY', i: 4, x: 'V', p: 500.02, s: 7, t: iso(t0 + 4000), c: ['@', 'I'], z: 'B' }, { T: 't', S: 'SPY', i: 5, x: 'V', p: 500.00, s: 1000, t: iso(t0 + 5000), c: ['M'], z: 'B' }]);
    await until(() => of('TC').length === 1 && logs.some(l => /print not counted/.test(l)));
    assert.deepEqual(of('BB').map(l => l.slice(0, 5)), [['BB', 'US:SPY', 'B', 500, 100], ['BB', 'US:SPY', 'A', 500.02, 400]]);
    assert.equal(of('BB')[0][7], t0);
    const T = of('T');
    assert.deepEqual(T.map(l => [l[3], l[4], l[5], l[6], l[9], l[14], l[18]]), [[t0 + 1000, 500.02, 100, 'B', '', 'V:1', 'at-or-above-ask'], [t0 + 2000, 500, 200, 'S', '', 'V:2', 'at-or-below-bid'], [t0 + 3000, 500.01, 50, '', '', 'V:3', 'inside-spread']]);
    assert.ok(T.every(l => l[2] === 'U' && Number.isInteger(l[10]) && l[10] > 1e15), 'live, with a receive time');
    assert.deepEqual(of('TC')[0].slice(3, 10), [t0 + 4000, 500.02, 7, 'B', '', '', '@,I']);
    assert.equal(lines.some(l => (l[0] === 'T' || l[0] === 'TC') && l[14] === 'V:5'), false, 'the official close is not a tape print');
    assert.match(logs.find(l => /print not counted/.test(l)), /SPY: print not counted on the tape \(condition M/);
    // Correction naming V:1 (price 500.03, size 100, corrected id 9 → remembered); cancel of 9 names V:1 on the tape; cancel of V:2 directly.
    f.push([{ T: 'c', S: 'SPY', x: 'V', oi: 1, op: 500.02, os: 100, oc: ['@'], ci: 9, cp: 500.03, cs: 100, cc: ['@'], z: 'B', t: iso(t0 + 6000) }]);
    f.push([{ T: 'x', S: 'SPY', i: 9, x: 'V', p: 500.03, s: 100, a: 'C', z: 'B', t: iso(t0 + 7000) }, { T: 'x', S: 'SPY', i: 2, x: 'V', p: 500, s: 200, a: 'E', z: 'B', t: iso(t0 + 8000) }]);
    f.push([{ T: 'c', S: 'SPY', x: 'V', oi: 3, op: 500.01, os: 50, oc: ['@'], ci: 3, cp: 500.01, cs: 50, cc: ['M'], z: 'B', t: iso(t0 + 9000) }]); // corrected into an official close: no longer a tape print
    await until(() => of('TX').length === 3);
    assert.deepEqual(of('TR')[0].slice(0, 9), ['TR', 'US:SPY', 'U', t0 + 6000, 'V:1', 500.03, 100, 'B', 'alpaca-correction']);
    assert.deepEqual(of('TX').map(l => l.slice(0, 6)), [['TX', 'US:SPY', 'U', t0 + 7000, 'V:1', 'alpaca-cancel'], ['TX', 'US:SPY', 'U', t0 + 8000, 'V:2', 'alpaca-error'], ['TX', 'US:SPY', 'U', t0 + 9000, 'V:3', 'alpaca-corrected-to-summary-print']]);
    // The minute bar for 13:31: the desk's prints that update volume are 100 + 200 + 50 + 7 = 357 in 4 trades; the provider says 400 / 5 (it saw one more) → logged, MB still sent.
    f.push([{ T: 'b', S: 'SPY', o: 500.02, h: 500.02, l: 500, c: 500.01, v: 400, n: 5, vw: 500.01, t: iso(US(13, 31)) }]);
    await until(() => of('MB').length);
    assert.deepEqual(of('MB')[0], ['MB', 'US:SPY', US(13, 31), 500.02, 500.02, 500, 500.01, 400]);
    assert.match(logs.find(l => /bar check/.test(l)), /provider volume 400 \/ 5 trades, the desk's own prints 357 \/ 4/);
    f.push([{ T: 'b', S: 'SPY', o: 1, h: 1, l: 1, c: 1, v: 0, n: 0, vw: 1, t: iso(US(13, 32)) }]); // a minute the desk did not see: no claim
    await until(() => of('MB').length === 2);
    await until(() => facts()?.barChecks?.SPY?.disagreed === 1);
    const fx = facts();
    assert.deepEqual([fx.feed, fx.plan.name, fx.plan.symbolLimit, fx.plan.restPerMinute, fx.keys, fx.auth, fx.side.rule, fx.side.maxAgeS, fx.subscribed], ['iex', 'Basic', 30, 200, 'saved', 'authenticated', 'quote-rule', 30, ['SPY']]);
    assert.deepEqual(fx.sideStats.SPY, { B: 2, S: 1, 'inside-spread': 1, 'no-quote': 0, 'stale-quote': 0, 'quote-after-trade': 0, crossed: 0, locked: 0, 'one-sided-quote': 0, 'same-as-live-print': 0 });
    // A late correction (long after the 30 s quote ring) keeps the print's live side when its price is unchanged; corrected ids are per symbol.
    f.push([{ T: 'c', S: 'SPY', x: 'V', oi: 1, op: 500.03, os: 100, oc: ['@'], ci: 1, cp: 500.03, cs: 90, cc: ['@'], z: 'B', t: iso(t0 + 300e6) }]);
    await until(() => of('TR').length === 2);
    assert.deepEqual(of('TR')[1].slice(4, 8), ['V:1', 500.03, 90, 'B']);
    assert.deepEqual(fx.summaryPrints.SPY, { M: 1 }); assert.equal(fx.conditionPrints.SPY, 1);
    // The official close V:5 (1000 shares, condition M) fell in 13:31 and was excluded by the condition rule, so the check says so instead of claiming a delivery gap.
    assert.deepEqual(fx.barChecks.SPY.last, { minute: US(13, 31), provider: { volume: 400, trades: 5 }, desk: { volume: 357, trades: 4, excluded: 1 }, why: 'the provider\'s bar counts 1 print / 43 shares more; 1 print of the minute was excluded by the condition rule' });
    // Unsubscribe clears the symbol; the stream is told.
    src.send({ op: 'unsub', id: 2, ex: 'US', sym: 'SPY' });
    await until(() => f.calls.ws.some(m => m.action === 'unsubscribe'));
    assert.deepEqual(of('ACK')[1], ['ACK', 2, 'unsub', true, '']);
    src.send({ op: 'search', id: 3, terms: [{ term: 'SPY' }] });
    assert.deepEqual(of('ACK')[2], ['ACK', 3, 'search', false, 'unsupported-on-alpaca']);
    await src.stop();
    assert.deepEqual(of('S').at(-1), ['S', 'stopped', 'operator-stop', 'alpaca']);
  } finally { await src.stop(true); f.close(); }
});

test('symbol limit (405): the subscription is refused on its ACK, an SE line names the instrument, the facts carry the plan limit and the keys; other symbols are unaffected', async () => {
  const f = await fakeAlpaca({ limit: new Set(['OVER']) });
  const { src, logs, facts, of } = await startSource(f);
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'AAPL' }); src.send({ op: 'sub', id: 2, ex: 'US', sym: 'OVER' }); src.send({ op: 'sub', id: 3, ex: 'US', sym: 'MSFT' });
    await until(() => of('ACK').length === 3);
    assert.deepEqual(of('ACK').map(l => [l[1], l[3]]), [[1, true], [2, false], [3, true]]);
    assert.match(of('ACK')[1][4], /^symbol limit exceeded \(Alpaca Basic plan: 30 symbols\): not subscribed$/);
    assert.deepEqual(of('SE')[0], ['SE', 'US:OVER', 'market-data', of('ACK')[1][4], 405]);
    assert.deepEqual(f.subs().trades, ['AAPL', 'MSFT']);
    await until(() => facts()?.symbolLimit);
    assert.deepEqual([facts().symbolLimit.code, facts().symbolLimit.limit, facts().symbolLimit.keys, facts().refused.OVER.code], [405, 30, ['OVER'], 405]);
    assert.match(logs.find(l => /symbol limit/.test(l)), /OVER/);
    src.send({ op: 'sub', id: 4, ex: 'CME', sym: 'ESZ6' });
    assert.deepEqual(of('ACK')[3], ['ACK', 4, 'sub', false, 'US stocks and ETFs only (exchange US)']);
  } finally { await src.stop(true); f.close(); }
});

test('history back-fill: paged trades with the side from the quotes of the window, request id on every row, rows after the end dropped, end capped at now, HTE; a failed request ends with HTE 1 (failed)', async () => {
  const now = US(14, 0, 0), t0 = US(13, 30, 0);
  const trades = [
    { t: iso(t0 + 1e6), x: 'V', p: 500.02, s: 100, c: ['@'], i: 1, z: 'B' },        // quote at t0: 500.00 / 500.02 → at the ask → B
    { t: iso(t0 + 61e6), x: 'V', p: 499.99, s: 300, c: ['@'], i: 2, z: 'B' },       // quote at t0+60 s: 499.99 / 500.01 → at the bid → S
    { t: iso(t0 + 62e6), x: 'V', p: 500.00, s: 5, c: ['@', 'I'], i: 3, z: 'B' },    // inside → '', odd lot → TC
    { t: iso(t0 + 200e6), x: 'V', p: 500.10, s: 10, c: ['@'], i: 4, z: 'B' },       // 140 s after the last quote → stale → ''
    { t: iso(t0 + 201e6), x: 'V', p: 500.10, s: 10, c: ['M'], i: 5, z: 'B' },       // official close: not counted
    { t: iso(now + 5e6), x: 'V', p: 500.10, s: 10, c: ['@'], i: 6, z: 'B' },        // after now: dropped (no future data)
  ];
  const quotes = [{ t: iso(t0), bp: 500.00, bs: 1, ap: 500.02, as: 1, bx: 'V', ax: 'V', c: ['R'], z: 'B' }, { t: iso(t0 + 60e6), bp: 499.99, bs: 1, ap: 500.01, as: 1, bx: 'V', ax: 'V', c: ['R'], z: 'B' }];
  let fail = false;
  const f = await fakeAlpaca({ rest: (path, url) => {
    if (fail) return [500, { message: 'boom' }];
    if (path === '/v2/stocks/quotes') return [200, { quotes: { SPY: quotes }, next_page_token: null }];
    if (path === '/v2/stocks/trades') { const page = url.searchParams.get('page_token'); return page ? [200, { trades: { SPY: trades.slice(3) }, next_page_token: null }] : [200, { trades: { SPY: trades.slice(0, 3) }, next_page_token: 'p2' }]; }
    return [404, {}];
  } });
  const { src, facts, of } = await startSource(f, { now: () => now / 1000 });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length);
    src.send({ op: 'trades', id: 7, ex: 'US', sym: 'SPY', start: Math.floor(t0 / 1e6), end: 0 });
    await until(() => of('HTE').length);
    assert.deepEqual(of('HTE')[0], ['HTE', 7, 'US:SPY', 0]);
    const rows = [...of('T'), ...of('TC')].filter(l => l[2] === 'H').sort((a, b) => a[3] - b[3]);
    assert.deepEqual(rows.map(l => [l[0], l[3], l[4], l[5], l[6], l[13], l[14], l[18]]), [
      ['T', t0 + 1e6, 500.02, 100, 'B', 7, 'V:1', 'at-or-above-ask'], ['T', t0 + 61e6, 499.99, 300, 'S', 7, 'V:2', 'at-or-below-bid'],
      ['TC', t0 + 62e6, 500, 5, '', 7, 'V:3', 'inside-spread'], ['T', t0 + 200e6, 500.1, 10, '', 7, 'V:4', 'stale-quote']]);
    const api = f.calls.api.filter(c => c.path === '/v2/stocks/trades');
    assert.equal(api.length, 2); assert.equal(api[1].params.page_token, 'p2');
    assert.deepEqual([api[0].params.symbols, api[0].params.feed, api[0].params.sort, api[0].params.limit, api[0].params.start, api[0].params.end], ['SPY', 'iex', 'asc', '10000', iso(t0), iso(now)]); // end = now, never later
    // The quotes of each trade page's own window: page 1 (t0 + 1 s … t0 + 62 s) → [t0 − 29 s, t0 + 62 s] (the 30 s look-back may reach before the request start: past quotes); page 2 → [t0 + 170 s, now].
    const qapi = f.calls.api.filter(c => c.path === '/v2/stocks/quotes');
    assert.deepEqual(qapi.map(c => [c.params.start, c.params.end]), [[iso(t0 - 29e6), iso(t0 + 62e6)], [iso(t0 + 170e6), iso(now)]]);
    assert.deepEqual(f.calls.api.map(c => c.path).slice(0, 4), ['/v2/stocks/trades', '/v2/stocks/quotes', '/v2/stocks/trades', '/v2/stocks/quotes']); // trades page, then its quotes
    await until(() => facts()?.history?.SPY?.result === 'ok');
    const h = facts().history.SPY;
    assert.deepEqual([h.rows, h.pages, h.quotePages, h.quotes, h.quoteWindowsCut, h.sideInferred, h.sideFromLive, h.sideUnknown, h.notCounted, h.droppedAfterEnd, h.endUs], [4, 2, 2, 4, 0, 2, 0, 2, 1, 1, now]);
    fail = true;
    src.send({ op: 'trades', id: 8, ex: 'US', sym: 'SPY', start: Math.floor(t0 / 1e6), end: 0 });
    await until(() => of('HTE').length === 2);
    assert.deepEqual(of('HTE')[1], ['HTE', 8, 'US:SPY', 1]); // 1 = failed (7 would read as "no data, not a failure" in the engine)
    await until(() => /^failed/.test(facts()?.history?.SPY?.result || ''));
  } finally { await src.stop(true); f.close(); }
});

test('history bars: 1Min / 1Day pages → BAR rows (volume, trades, VWAP) and BARE; a bar after the end is dropped; a failure is BARE 1', async () => {
  const now = US(15, 0), t0 = US(13, 30);
  const f = await fakeAlpaca({ rest: (path, url) => {
    if (path !== '/v2/stocks/bars') return [404, {}];
    if (url.searchParams.get('timeframe') === '1Day') return [500, {}];
    return [200, { bars: { SPY: [{ t: iso(t0), o: 500, h: 501, l: 499, c: 500.5, v: 1000, n: 20, vw: 500.2 }, { t: iso(now + 60e6), o: 1, h: 1, l: 1, c: 1, v: 1, n: 1, vw: 1 }] }, next_page_token: null }];
  } });
  const { src, of } = await startSource(f, { now: () => now / 1000 });
  try {
    src.send({ op: 'bars', id: 5, ex: 'US', sym: 'SPY', type: 'minute', period: 1, start: Math.floor(t0 / 1e6), end: Math.floor(now / 1e6) });
    await until(() => of('BARE').length);
    assert.deepEqual(of('BAR'), [['BAR', 5, 'US:SPY', 'minute', t0, t0 + 60e6, 500, 501, 499, 500.5, 1000, 20, -1, -1, 500.2, null, '', null]]);
    assert.deepEqual(of('BARE')[0], ['BARE', 5, 'US:SPY', 0]);
    assert.deepEqual([f.calls.api[0].params.timeframe, f.calls.api[0].params.adjustment, f.calls.api[0].params.feed], ['1Min', 'raw', 'iex']);
    src.send({ op: 'bars', id: 6, ex: 'US', sym: 'SPY', type: 'daily', period: 1, start: 0, end: 0 });
    await until(() => of('BARE').length === 2);
    assert.deepEqual(of('BARE')[1], ['BARE', 6, 'US:SPY', 1]);
  } finally { await src.stop(true); f.close(); }
});

test('REST limiter: the plan cap per minute, a 429 waits for X-RateLimit-Reset then retries once; 403 "subscription does not permit" is feed-not-in-plan', async () => {
  let clock = 1_000_000, hits = 0; const slept = [];
  const f = await fakeAlpaca({ rest: path => { hits++; if (path === '/v2/stocks/quotes/latest') return hits === 1 ? [429, { message: 'too many' }, { 'X-RateLimit-Reset': String(Math.floor(clock / 1000) + 2) }] : [200, { quotes: {} }]; if (path === '/v2/stocks/trades') return [403, { message: 'subscription does not permit querying recent SIP data' }]; return [404, {}]; } });
  const api = new AlpacaApi({ keys: KEYS, urls: f.urls, now: () => clock, perMinute: 4, sleep: async ms => { slept.push(ms); clock += ms; } });
  try {
    await api.latestQuotes(['SPY'], 'iex'); // the 429 and its retry: two of the minute's slots
    assert.equal(hits, 2); assert.ok(slept[0] >= 2000 - 1000 && slept[0] <= 2050, 'waited for the reset: ' + slept[0]);
    await api.latestQuotes(['SPY'], 'iex'); await api.latestQuotes(['SPY'], 'iex'); // 4 slots used in this minute
    const before = slept.length; await api.latestQuotes(['SPY'], 'iex');
    assert.ok(slept.length > before && slept.at(-1) > 50e3, 'the fourth request waited for the minute to pass');
    await assert.rejects(api.trades('SPY', 0, 1e6, 'sip'), /feed-not-in-plan/);
  } finally { f.close(); }
});

test('reconnect: a dropped stream is reconnecting, then connected "resubscribed"; the desk re-sends the subscription and the new session subscribes again', async () => {
  const f = await fakeAlpaca();
  const { src, of } = await startSource(f, { retryDelays: [0.05] });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length);
    f.dropAll();
    await until(() => of('S').some(l => l[1] === 'reconnecting'));
    assert.deepEqual(of('S').find(l => l[1] === 'reconnecting').slice(0, 3), ['S', 'reconnecting', 'stream-closed']);
    await until(() => of('S').filter(l => l[1] === 'connected').length === 2);
    assert.equal(of('S').filter(l => l[1] === 'connected')[1][2], 'resubscribed');
    assert.equal(f.calls.paths.length, 2);
    assert.deepEqual(f.calls.ws.filter(m => m.action === 'subscribe').length, 1, 'the new session subscribes only when the desk re-sends');
    src.send({ op: 'sub', id: 2, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length === 2);
    assert.equal(f.calls.ws.filter(m => m.action === 'subscribe').length, 2);
    assert.deepEqual(f.subs().trades, ['SPY']);
    await until(() => src.facts.stream.reconnects === 1);
  } finally { await src.stop(true); f.close(); }
});

test('refusals: wrong keys → stopped keys-rejected (no retry); a feed outside the plan → stopped feed-not-in-plan; no keys → keys-needed and not ready', async () => {
  const f = await fakeAlpaca({ feedAllowed: path => path !== '/v2/sip' });
  try {
    const wrong = new AlpacaSource({ store: new MemoryCredStore({ [ALPACA_TARGET]: keysBundle({ key_id: 'OTHER', secret_key: 'x' }) }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, retryDelays: [0.05], log: () => {} });
    const lines = []; wrong.onLine(l => lines.push(l)); await wrong.start();
    assert.deepEqual(lines.at(-1).slice(0, 3), ['S', 'stopped', 'keys-rejected']); assert.equal(lines.at(-1)[5], 402); assert.equal(wrong.wanted, false);
    const sip = new AlpacaSource({ store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, feed: 'sip', retryDelays: [0.05], log: () => {} });
    const l2 = []; sip.onLine(l => l2.push(l)); await sip.start();
    assert.deepEqual(l2.at(-1).slice(0, 3), ['S', 'stopped', 'feed-not-in-plan']); assert.match(l2.at(-1)[3], /needs Algo Trader Plus/); assert.equal(f.calls.paths.at(-1), '/v2/sip');
    const none = new AlpacaSource({ store: new MemoryCredStore({}), urls: f.urls, WebSocketImpl: globalThis.WebSocket, log: () => {} });
    assert.equal(await none.ready(), false);
    const l3 = []; none.onLine(l => l3.push(l)); await none.start();
    assert.deepEqual(l3.at(-1).slice(0, 3), ['S', 'stopped', 'keys-needed']); assert.equal(none.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }), false);
    assert.equal(STREAM_ERRORS[405], 'symbol limit exceeded');
  } finally { f.close(); }
});

test('stall watch: silence while REST shows newer quotes reconnects; silence in a quiet market (no newer REST quote) does not', async () => {
  let latest = US(13, 0); const now = US(13, 10);
  const f = await fakeAlpaca({ rest: path => path === '/v2/stocks/quotes/latest' ? [200, { quotes: { SPY: { t: iso(latest), bp: 1, ap: 2, bs: 1, as: 1 } } }] : [404, {}] });
  let clock = now;
  const { src, of } = await startSource(f, { now: () => clock / 1000, stallMs: 1000, retryDelays: [0.05] });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length);
    clock += 5000 * 1000; await src.stallCheck(); // quiet: the REST quote (13:00) is older than the connect → no stall
    assert.equal(of('S').some(l => l[2] === 'stream-stalled'), false);
    latest = clock + 10e6; clock += 2000 * 1000; await src.stallCheck(); // REST shows a quote newer than anything the stream gave → stall
    await until(() => of('S').some(l => l[2] === 'stream-stalled'));
    await until(() => of('S').filter(l => l[1] === 'connected').length === 2);
    assert.equal(src.facts.stream.stalls, 1);
  } finally { await src.stop(true); f.close(); }
});

test('conformance (docs/ADAPTERS.md): the Alpaca adapter passes every rule against the stand-in, including history rows, bars, SE and MB lines', async () => {
  const now = US(14, 0);
  let timer = null; const quotes = [{ t: iso(US(13, 59)), bp: 499.99, bs: 1, ap: 500.01, as: 1 }];
  const f = await fakeAlpaca({ rest: path => path === '/v2/stocks/trades' ? [200, { trades: { SPY: [{ t: iso(US(13, 59, 1)), x: 'V', p: 500.01, s: 10, c: ['@'], i: 1, z: 'B' }] }, next_page_token: null }]
    : path === '/v2/stocks/quotes' ? [200, { quotes: { SPY: quotes }, next_page_token: null }]
    : path === '/v2/stocks/bars' ? [200, { bars: { SPY: [{ t: iso(US(13, 59)), o: 500, h: 500.02, l: 499.99, c: 500.01, v: 10, n: 1, vw: 500.01 }] }, next_page_token: null }] : [404, {}] });
  const adapter = alpacaAdapter({ store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, now: () => now / 1000 + (Date.now() % 1000) / 1000, log: () => {}, factsDelayMs: 5 });
  // Once the stand-in has the subscription, it streams a quote and a trade every 50 ms (source times increasing).
  let n = 0; timer = setInterval(() => { if (!f.subs().trades.length) return; n++; const t = now + n * 50e3; f.push([{ T: 'q', S: 'SPY', bx: 'V', bp: 500, bs: 1, ax: 'V', ap: 500.02, as: 2, t: iso(t), c: ['R'], z: 'B' }, { T: 't', S: 'SPY', i: n, x: 'V', p: n % 2 ? 500.02 : 500, s: 1 + n % 3, c: ['@'], t: iso(t + 10), z: 'B' }]); if (n === 5) f.push([{ T: 'b', S: 'SPY', o: 500, h: 500.02, l: 500, c: 500.02, v: 9, n: 5, vw: 500.01, t: iso(now) }]); }, 50);
  try {
    const r = await checkAdapter(adapter, { runMs: 700, realTime: true });
    assert.deepEqual(r.errors, []); assert.equal(r.ok, true);
    assert.ok(r.counts.trades >= 5 && r.counts.history === 1, JSON.stringify(r.counts));
  } finally { clearInterval(timer); f.close(); }
});

// ---- the desk --------------------------------------------------------------------------------------
test('desk: the Alpaca source is a built-in registered adapter; prints reach the tape with the inferred side; the market, status, snapshot message and read-only snapshot API label the side inferred; the feed setting reconnects on the new path', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-alpaca-'));
  const { DeskService, SIDE_BASIS } = await import('../server/desk/service.mjs');
  const { SnapshotReadModel } = await import('../server/desk/snapshot.mjs');
  const histGate = { waiting: false, release: null, open: null }, histT0 = Date.now() * 1000 - 120e6; histGate.open = new Promise(r => { histGate.release = r; });
  const f = await fakeAlpaca({ rest: async (path, url) => {
    const sym = url.searchParams.get('symbols');
    if (sym === 'FAIL') return [500, { message: 'boom' }];
    if (sym === 'HIST' && path === '/v2/stocks/trades') { histGate.waiting = true; await histGate.open; return [200, { trades: { HIST: [{ t: iso(histT0 + 1e6), x: 'D', p: 100.02, s: 20, c: ['@'], i: 42, z: 'C' }, { t: iso(histT0 + 2e6), x: 'D', p: 100.50, s: 30, c: ['@'], i: 43, z: 'C' }] }, next_page_token: null }]; }
    if (sym === 'HIST' && path === '/v2/stocks/quotes') return [200, { quotes: { HIST: [{ t: iso(histT0), bp: 100, bs: 1, ap: 100.02, as: 1 }] }, next_page_token: null }];
    return path === '/v2/stocks/trades' || path === '/v2/stocks/quotes' ? [200, { trades: { SPY: [] }, quotes: { SPY: [] }, next_page_token: null }] : [404, {}];
  } });
  const autoconnect = process.env.TRADEDESK_DESK_AUTOCONNECT; delete process.env.TRADEDESK_DESK_AUTOCONNECT;
  process.env.TRADEDESK_DAY_KEYFRAMES = '0';
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { historyHours: 0.05 }, alpacaOptions: { store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, retryDelays: [0.05], factsDelayMs: 5, log: () => {} } });
  try {
    assert.deepEqual(SIDE_BASIS, { rithmic: 'exchange-stated', sim: 'synthetic', schwab: 'none', alpaca: 'inferred-quote-rule' });
    assert.equal(desk.sourceStatus.alpaca.adapter.label, 'Stocks / ETFs trades (Alpaca)'); assert.equal(desk.sourceStatus.alpaca.capabilities.side[0], 'conditional');
    await desk.start(); // auto-connects: keys are saved
    await until(() => desk.sourceStatus.alpaca.state === 'connected').catch(() => { throw Error('alpaca did not connect: ' + JSON.stringify({ ...desk.sourceStatus.alpaca, facts: undefined, capabilities: undefined })); });
    assert.equal(desk.publicSettings().alpaca.feed, 'iex');
    const m = await desk.addInstrument('alpaca|US:SPY', { depth: false, mbo: false });
    await until(() => m.subscription.state === 'subscribed' && m.historyState !== 'loading');
    assert.equal(m.sideBasis, 'inferred-quote-rule'); assert.equal(m.inst.tickSize, 0.01); assert.equal(m.correctionSupport, 'stream corrections and cancels (Alpaca c / x messages, by trade id)');
    const t0 = Date.now() * 1000 - 5e6;
    f.push([{ T: 'q', S: 'SPY', bx: 'V', bp: 500, bs: 1, ax: 'V', ap: 500.02, as: 4, t: iso(t0), c: ['R'], z: 'B' }]);
    f.push([{ T: 't', S: 'SPY', i: 1, x: 'V', p: 500.02, s: 100, t: iso(t0 + 1e6), c: ['@'], z: 'B' }, { T: 't', S: 'SPY', i: 2, x: 'V', p: 500.00, s: 40, t: iso(t0 + 2e6), c: ['@'], z: 'B' }, { T: 't', S: 'SPY', i: 3, x: 'V', p: 500.01, s: 7, t: iso(t0 + 3e6), c: ['@'], z: 'B' }]);
    await until(() => m.tape.length === 3);
    assert.deepEqual([...m.tape.side.subarray(0, 3)], [1, -1, 0]); assert.deepEqual([m.tape.buyVolume, m.tape.sellVolume, m.tape.volume], [100, 40, 147]);
    assert.deepEqual([m.bbo.bid, m.bbo.ask, m.bbo.bidSize, m.bbo.askSize], [50000, 50002, 100, 400]);
    const st = desk.status();
    assert.equal(st.markets.find(x => x.id === 'alpaca|US:SPY').sideBasis, 'inferred-quote-rule');
    await until(() => st.sources.alpaca.facts?.sideStats?.SPY?.B === 1 || desk.status().sources.alpaca.facts?.sideStats?.SPY?.B === 1);
    assert.equal(desk.snapshotMessage(m).sideBasis, 'inferred-quote-rule');
    // The read-only snapshot API: discovery and the market context carry the provenance as fixed codes.
    const model = new SnapshotReadModel(desk, { log: () => {}, reuseMs: 0 });
    const disc = model.discovery(); assert.equal(disc.readOnly, true);
    const row = disc.markets.find(x => x.id === 'alpaca|US:SPY');
    assert.deepEqual([row.capabilities.trades, row.capabilities.side, row.source], ['trades', 'inferred-quote-rule', 'alpaca']);
    const c = model.marketContext('alpaca|US:SPY'); assert.equal(c.status, 200, JSON.stringify(c.body));
    const sec = c.body.sections;
    assert.deepEqual([sec.price.data.last.sideBasis, sec.price.data.last.side, sec.price.data.last.provenance], ['inferred-quote-rule', 0, 'live-print']);
    assert.deepEqual([sec.session.data.sideBasis, sec.session.data.buy, sec.session.data.sell, sec.session.data.unknown, sec.session.data.quoteOnly], ['inferred-quote-rule', 100, 40, 7, false]);
    assert.match(sec.session.data.unknownSideMeaning, /INFERRED, not exchange-stated/);
    for (let i = 0; i < 10000 && model.warming; i++) await new Promise(r => setImmediate(r)); // the first read warms the bar builders in slices
    Object.assign(sec, model.marketContext('alpaca|US:SPY').body.sections); assert.equal(sec.bars1m.state, 'ok', JSON.stringify(sec.bars1m).slice(0, 200));
    assert.equal(sec.bars1m.coverage.sideBasis, 'inferred-quote-rule'); assert.match(sec.bars1m.coverage.capability, /INFERRED by the quote rule/);
    assert.equal(sec.footprint5m.data?.coverage?.sideBasis, 'inferred-quote-rule', JSON.stringify(sec.footprint5m).slice(0, 200));
    assert.deepEqual([sec.session.data.history.state, sec.session.data.history.failed], ['merged', false]);
    // A symbol whose back-fill fails (REST 500): the engine marks the history failed and the snapshot API says so (HTE 1, never 7).
    const bad = await desk.addInstrument('alpaca|US:FAIL', { depth: false, mbo: false });
    await until(() => bad.historyState === 'failed');
    const failed = model.marketContext('alpaca|US:FAIL'); assert.equal(failed.status, 200); // the engine keeps historyState 'failed' (historyFailed itself resets once no window is open)
    assert.deepEqual([failed.body.sections.session.state, failed.body.sections.session.reason, failed.body.sections.session.data?.history?.state], ['partial', 'no-session-volume', 'failed']); // no prints at all: the volume reason comes first, the history state still says failed
    await desk.removeInstrument('alpaca|US:FAIL');
    // Codex P1: back-filled prints keep their trade ids through the merge, so a cancel of a recovered print is applied — whether it
    // arrives after the back-fill (D:42) or before it (D:43, applied late when the merge registers the id).
    const hm = await desk.addInstrument('alpaca|US:HIST', { depth: false, mbo: false });
    await until(() => histGate.waiting);
    f.push([{ T: 'x', S: 'HIST', i: 43, x: 'D', p: 100.02, s: 30, a: 'C', z: 'C', t: iso(Date.now() * 1000) }]); // before the rows exist: pending
    await until(() => hm.corrections.length === 1 && hm.corrections[0].status === 'unmatched');
    histGate.release();
    await until(() => hm.historyState === 'merged' && hm.tape.length === 2);
    assert.deepEqual([hm.tradeIds.get('D:42'), hm.tradeIds.get('D:43'), hm.tape.volume], [0, 1, 20]); // 20 + 30 inserted, D:43's 30 already cancelled late inside the merge
    assert.deepEqual([hm.corrections[0].status, hm.tape.size[1], hm.tape.volume], ['applied-late', 0, 20]); // D:43 cancelled late: its 30 shares gone
    // The cancelled row (100.50) was the session high: the figures are those of the tape after the late cancel — high 100.02 (tick 10002), VWAP 100.02 — not the merge's precomputed ones.
    assert.deepEqual([hm.sessionHigh, hm.sessionLow, Math.round(hm.pv / hm.tape.volume), hm.summary().high, hm.summary().vwap], [10002, 10002, 10002, 10002, 10002]);
    f.push([{ T: 'x', S: 'HIST', i: 42, x: 'D', p: 100.02, s: 20, a: 'C', z: 'C', t: iso(Date.now() * 1000) }]);
    await until(() => hm.corrections.length === 2 && hm.corrections[1].status === 'applied');
    assert.deepEqual([hm.tape.size[0], hm.tape.volume, hm.correctionSummary().byStatus], [0, 0, { 'applied-late': 1, applied: 1 }]);
    await desk.removeInstrument('alpaca|US:HIST');
    // The feed setting: sip → the source reconnects on /v2/sip (the stand-in allows it here) and the settings say so.
    const client = { send() {}, watching: new Set(), stale: new Set() };
    await desk.clientMessage(client, JSON.stringify({ op: 'settings', rid: 1, patch: { alpaca: { feed: 'sip' } } }));
    await until(() => f.calls.paths.length === 2);
    assert.equal(f.calls.paths[1], '/v2/sip'); assert.equal(desk.publicSettings().alpaca.feed, 'sip');
    await until(() => desk.sourceStatus.alpaca.state === 'connected' && desk.sourceStatus.alpaca.facts?.feed === 'sip');
    await desk.clientMessage(client, JSON.stringify({ op: 'settings', rid: 2, patch: { alpaca: { enabled: false } } }));
    await until(() => desk.sourceStatus.alpaca.state === 'stopped');
    assert.equal(desk.sourceStatus.alpaca.reason, 'operator-stop');
  } finally {
    await desk.stop().catch(() => {}); f.close(); await rm(runtime, { recursive: true, force: true });
    if (autoconnect !== undefined) process.env.TRADEDESK_DESK_AUTOCONNECT = autoconnect;
  }
});

test('line checker: a stream run of the Alpaca source is a valid adapter run (every line type it emits is known)', async () => {
  const f = await fakeAlpaca();
  const check = lineChecker(alpacaAdapter());
  const src = new AlpacaSource({ store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, log: () => {}, factsDelayMs: 5 });
  src.onLine(l => check.feed(l)); await src.start();
  try {
    const cmd = { op: 'sub', id: 1, ex: 'US', sym: 'SPY' }; check.sent(cmd); src.send(cmd);
    await until(() => f.subs().trades.length);
    f.push([{ T: 'q', S: 'SPY', bx: 'V', bp: 1, bs: 1, ax: 'V', ap: 1.02, as: 1, t: iso(US(13, 0)), c: ['R'], z: 'B' }, { T: 't', S: 'SPY', i: 1, x: 'V', p: 1.02, s: 1, c: ['@'], t: iso(US(13, 0, 1)), z: 'B' }, { T: 'b', S: 'SPY', o: 1, h: 1.02, l: 1, c: 1.02, v: 1, n: 1, vw: 1.02, t: iso(US(13, 0)) }]);
    await pause(100);
    const r = check.finish({ waitHistory: false });
    assert.deepEqual(r.errors, []); assert.equal(r.counts.trades, 1);
  } finally { await src.stop(true); f.close(); }
});

test('an unanswered subscribe times out as pending (ACK true, logged), never hangs the queue; the stream is one connect at a time: a feed change while a retry is pending opens one session on the new path', async () => {
  const f = await fakeAlpaca({ mute: new Set(['MUTE']) });
  const { src, logs, of } = await startSource(f, { answerTimeoutMs: 60, retryDelays: [0.25] });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'MUTE' }); src.send({ op: 'sub', id: 2, ex: 'US', sym: 'SPY' });
    await until(() => of('ACK').length === 2);
    assert.deepEqual(of('ACK').map(l => [l[1], l[3], l[4]]).sort((a, b) => a[0] - b[0]), [[1, true, ''], [2, true, '']]); // SPY is confirmed while MUTE is retried, so its ACK comes first
    assert.equal(src.facts.refused.MUTE, undefined); assert.deepEqual(of('SE').map(l => [l[1], l[4]]), [['US:MUTE', 0]]); // not a refusal: a provider message that the stream never confirmed it
    assert.ok(logs.find(l => /MUTE/.test(l))?.includes('subscription no answer from the stream (3 attempts); subscribed again when the stream is back'), logs.join('\n'));
    assert.deepEqual(f.subs().trades, ['SPY']); // SPY was confirmed after MUTE timed out: the queue moved on
    // The stream drops; while the 250 ms retry is pending the feed changes: exactly one new session, on /v2/sip.
    f.dropAll(); await until(() => of('S').some(l => l[1] === 'reconnecting'));
    src.configure({ feed: 'sip' });
    await until(() => of('S').filter(l => l[1] === 'connected').length === 2);
    await pause(400); // past the old retry
    assert.deepEqual(f.calls.paths, ['/v2/iex', '/v2/sip']);
    assert.equal(f.sockets.size, 1);
    assert.equal(src.retryTimer, null);
  } finally { await src.stop(true); f.close(); }
});

test('reconnect seam: a print already emitted live keeps its live side in the back-fill (same trade id), so the merge matches it instead of counting it twice', async () => {
  const now = US(14, 0), t0 = US(13, 50);
  // REST quotes put the print inside the spread (would infer unknown); the live stream had it at the ask (buy).
  const f = await fakeAlpaca({ rest: path => path === '/v2/stocks/trades' ? [200, { trades: { SPY: [{ t: iso(t0 + 1e6), x: 'V', p: 500.01, s: 100, c: ['@'], i: 1, z: 'B' }, { t: iso(t0 + 2e6), x: 'V', p: 500.01, s: 100, c: ['@'], i: 2, z: 'B' }] }, next_page_token: null }]
    : path === '/v2/stocks/quotes' ? [200, { quotes: { SPY: [{ t: iso(t0), bp: 500.00, bs: 1, ap: 500.02, as: 1 }] }, next_page_token: null }] : [404, {}] });
  const { src, facts, of } = await startSource(f, { now: () => now / 1000 });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length);
    f.push([{ T: 'q', S: 'SPY', bx: 'V', bp: 500.00, bs: 1, ax: 'V', ap: 500.01, as: 1, t: iso(t0), c: ['R'], z: 'B' }, { T: 't', S: 'SPY', i: 1, x: 'V', p: 500.01, s: 100, c: ['@'], t: iso(t0 + 1e6), z: 'B' }]);
    await until(() => of('T').length === 1);
    assert.equal(of('T')[0][6], 'B');
    src.send({ op: 'trades', id: 5, ex: 'US', sym: 'SPY', start: Math.floor(t0 / 1e6), end: 0 });
    await until(() => of('HTE').length);
    const rows = of('T').filter(l => l[2] === 'H');
    assert.deepEqual(rows.map(l => [l[14], l[6], l[18]]), [['V:1', 'B', 'same-as-live-print'], ['V:2', '', 'inside-spread']]);
    await until(() => facts()?.history?.SPY?.result === 'ok');
    assert.deepEqual([facts().history.SPY.sideFromLive, facts().history.SPY.sideUnknown], [1, 1]);
    // A size-only correction of a recovered print long after its quotes: the side the back-fill gave it (B for V:1; '' for V:2) is kept, not wiped.
    f.push([{ T: 'c', S: 'SPY', x: 'V', oi: 1, op: 500.01, os: 100, oc: ['@'], ci: 1, cp: 500.01, cs: 70, cc: ['@'], z: 'B', t: iso(t0 + 900e6) }]);
    await until(() => of('TR').length === 1);
    assert.deepEqual(of('TR')[0].slice(4, 8), ['V:1', 500.01, 70, 'B']);
  } finally { await src.stop(true); f.close(); }
});

test('a back-fill in progress is aborted by stop (HTE 1, result failed: stopped) and nothing is emitted after it', async () => {
  const now = US(14, 0), t0 = US(13, 30);
  let release; const gate = new Promise(r => { release = r; });
  const f = await fakeAlpaca({ rest: async path => { if (path === '/v2/stocks/trades') { await gate; return [200, { trades: { SPY: [{ t: iso(t0 + 1e6), x: 'V', p: 1, s: 1, c: ['@'], i: 1, z: 'B' }] }, next_page_token: null }]; } return [404, {}]; } });
  const { src, facts, of } = await startSource(f, { now: () => now / 1000 });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length);
    src.send({ op: 'trades', id: 9, ex: 'US', sym: 'SPY', start: Math.floor(t0 / 1e6), end: 0 });
    await until(() => f.calls.api.some(c => c.path === '/v2/stocks/trades'));
    await src.stop(); release();
    await until(() => of('HTE').length);
    assert.deepEqual(of('HTE')[0], ['HTE', 9, 'US:SPY', 1]);
    assert.equal(of('T').length, 0);
    assert.equal(src.facts.history.SPY, undefined); // a stopped source shows no per-symbol facts (the HTE 1 above is the abort's record)
    void facts;
  } finally { f.close(); }
});

test('a stream reconnect does not abort a REST back-fill in progress: the second page is still fetched and emitted, HTE 0', async () => {
  const now = US(14, 0), t0 = US(13, 30);
  let release; const gate = new Promise(r => { release = r; });
  const f = await fakeAlpaca({ rest: async (path, url) => {
    if (path === '/v2/stocks/quotes') return [200, { quotes: { SPY: [] }, next_page_token: null }];
    if (path !== '/v2/stocks/trades') return [404, {}];
    if (url.searchParams.get('page_token')) { await gate; return [200, { trades: { SPY: [{ t: iso(t0 + 2e6), x: 'V', p: 1, s: 2, c: ['@'], i: 2, z: 'B' }] }, next_page_token: null }]; }
    return [200, { trades: { SPY: [{ t: iso(t0 + 1e6), x: 'V', p: 1, s: 1, c: ['@'], i: 1, z: 'B' }] }, next_page_token: 'p2' }];
  } });
  const { src, facts, of } = await startSource(f, { now: () => now / 1000, retryDelays: [0.05] });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length);
    src.send({ op: 'trades', id: 9, ex: 'US', sym: 'SPY', start: Math.floor(t0 / 1e6), end: 0 });
    await until(() => f.calls.api.filter(c => c.path === '/v2/stocks/trades').length === 2); // page 2 in flight
    f.dropAll(); await until(() => of('S').filter(l => l[1] === 'connected').length === 2); // reconnected meanwhile
    release();
    await until(() => of('HTE').length);
    assert.deepEqual(of('HTE')[0], ['HTE', 9, 'US:SPY', 0]);
    assert.deepEqual(of('T').filter(l => l[2] === 'H').map(l => l[14]), ['V:1', 'V:2']);
    await until(() => facts()?.history?.SPY?.result === 'ok'); // the facts line follows the HTE after factsDelayMs
  } finally { await src.stop(true); f.close(); }
});

test('corrected trade ids are kept per symbol: a correction on one symbol never redirects a cancel of the same id on another', async () => {
  const f = await fakeAlpaca();
  const { src, of } = await startSource(f);
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'AAA' }); src.send({ op: 'sub', id: 2, ex: 'US', sym: 'BBB' }); await until(() => of('ACK').length === 2);
    const t = US(13, 31);
    f.push([{ T: 'c', S: 'AAA', x: 'D', oi: 500, op: 10, os: 1, oc: ['@'], ci: 480, cp: 10.01, cs: 1, cc: ['@'], z: 'C', t: iso(t) }, { T: 'x', S: 'BBB', i: 480, x: 'D', p: 20, s: 1, a: 'C', z: 'C', t: iso(t + 1) }, { T: 'x', S: 'AAA', i: 480, x: 'D', p: 10.01, s: 1, a: 'C', z: 'C', t: iso(t + 2) }]);
    await until(() => of('TX').length === 2);
    assert.deepEqual(of('TX').map(l => [l[1], l[4]]), [['US:BBB', 'D:480'], ['US:AAA', 'D:500']]); // BBB's own D:480 stays D:480 (a global alias map would have sent D:500); AAA's D:480 maps back to its original D:500
  } finally { await src.stop(true); f.close(); }
});

test('a subscribe whose first attempt gets no answer is retried on the same session and confirmed; the server list is the truth', async () => {
  const f = await fakeAlpaca({ muteOnce: new Set(['RETRY']) });
  const { src, logs, of } = await startSource(f, { answerTimeoutMs: 60 });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'RETRY' }); await until(() => of('ACK').length);
    assert.deepEqual(of('ACK')[0], ['ACK', 1, 'sub', true, '']);
    assert.deepEqual(f.subs().trades, ['RETRY']); assert.ok(f.calls.ws.filter(m => m.action === 'subscribe').length >= 2, 'retried at least once');
    assert.equal(logs.some(l => /no answer/.test(l)), false);
    assert.deepEqual([...src.stream.subscribed], ['RETRY']);
  } finally { await src.stop(true); f.close(); }
});

test('an unsubscribe while that symbol\'s subscribe is in flight waits its turn: the server ends with no subscription for it', async () => {
  const f = await fakeAlpaca();
  const { src, of } = await startSource(f);
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'AAA' }); src.send({ op: 'unsub', id: 2, ex: 'US', sym: 'AAA' }); // the unsub arrives before the server answers the sub
    await until(() => f.calls.ws.some(m => m.action === 'unsubscribe'));
    await until(() => f.subs().trades.length === 0);
    assert.deepEqual(f.calls.ws.filter(m => m.action !== 'auth').map(m => m.action), ['subscribe', 'unsubscribe']);
    assert.deepEqual([...src.stream.subscribed], []);
    assert.deepEqual(of('ACK').map(l => [l[1], l[3], l[4]]).sort((a, b) => a[0] - b[0]), [[1, false, 'unwatched'], [2, true, '']]); // the sub of a symbol no longer wanted is refused as unwatched (so the desk's request entry is settled)
  } finally { await src.stop(true); f.close(); }
});

test('a symbol the stream never confirms on a healthy session carries a provider message and is retried later; a back-fill past the source deadline ends failed', async () => {
  const f = await fakeAlpaca({ mute: new Set(['MUTE']), rest: async path => { if (path === '/v2/stocks/quotes') return [200, { quotes: { SPY: [] }, next_page_token: null }]; if (path !== '/v2/stocks/trades') return [404, {}]; await pause(30); return [200, { trades: { SPY: [{ t: iso(US(13, 30, 1)), x: 'V', p: 1, s: 1, c: ['@'], i: 1, z: 'B' }] }, next_page_token: 'more' }]; } });
  const { src, facts, of } = await startSource(f, { answerTimeoutMs: 40, subscribeRetries: 2, unconfirmedRetryMs: 120, historyDeadlineMs: 10 });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'MUTE' });
    await until(() => of('SE').length);
    assert.deepEqual(of('SE')[0].slice(0, 3), ['SE', 'US:MUTE', 'market-data']); assert.match(of('SE')[0][3], /^subscription not confirmed by the Alpaca stream after 2 attempts \(no answer from the stream\); retried about every 0 s$/);
    assert.deepEqual(of('ACK')[0], ['ACK', 1, 'sub', true, '']);
    await until(() => facts()?.unconfirmed?.MUTE?.attempts >= 4, 2000); // the later retry ran (2 more attempts) and the symbol is still unconfirmed
    // The deadline (10 ms): the first page (30 ms) is fetched past it and still emitted; the second is not requested; the window ends failed with that row.
    src.send({ op: 'sub', id: 2, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length === 2);
    src.send({ op: 'trades', id: 9, ex: 'US', sym: 'SPY', start: Math.floor(US(13, 30) / 1e6), end: 0 });
    await until(() => of('HTE').length);
    assert.deepEqual(of('HTE')[0], ['HTE', 9, 'US:SPY', 1]);
    await until(() => /^failed/.test(facts()?.history?.SPY?.result || '')); // the facts line follows the HTE after factsDelayMs
    assert.match(facts().history.SPY.result, /^failed: deadline 0 s$/); assert.deepEqual([facts().history.SPY.rows, facts().history.SPY.pages, of('T').filter(l => l[2] === 'H').length], [1, 1, 1], JSON.stringify(facts().history));
  } finally { await src.stop(true); f.close(); }
});

test('a large back-fill never evicts live sides: a size-only correction of a live print keeps its side after the back-fill passed the bound', async () => {
  const now = US(14, 0), t0 = US(13, 50);
  const rows = Array.from({ length: 5 }, (_, i) => ({ t: iso(t0 + (i + 10) * 1e6), x: 'V', p: 500.01, s: 1, c: ['@'], i: 100 + i, z: 'B' }));
  const f = await fakeAlpaca({ rest: path => path === '/v2/stocks/trades' ? [200, { trades: { SPY: rows }, next_page_token: null }] : path === '/v2/stocks/quotes' ? [200, { quotes: { SPY: [] }, next_page_token: null }] : [404, {}] });
  const { src, of } = await startSource(f, { now: () => now / 1000, liveSidesMax: 2 });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' }); await until(() => of('ACK').length);
    f.push([{ T: 'q', S: 'SPY', bx: 'V', bp: 500.00, bs: 1, ax: 'V', ap: 500.02, as: 1, t: iso(t0), c: ['R'], z: 'B' }, { T: 't', S: 'SPY', i: 1, x: 'V', p: 500.02, s: 100, c: ['@'], t: iso(t0 + 1e6), z: 'B' }]);
    await until(() => of('T').length === 1);
    src.send({ op: 'trades', id: 5, ex: 'US', sym: 'SPY', start: Math.floor(t0 / 1e6), end: 0 }); await until(() => of('HTE').length);
    assert.equal(of('T').filter(l => l[2] === 'H').length, 5); // five back-filled rows went through a bound of two
    f.push([{ T: 'c', S: 'SPY', x: 'V', oi: 1, op: 500.02, os: 100, oc: ['@'], ci: 1, cp: 500.02, cs: 90, cc: ['@'], z: 'B', t: iso(t0 + 600e6) }]);
    await until(() => of('TR').length === 1);
    assert.deepEqual(of('TR')[0].slice(4, 8), ['V:1', 500.02, 90, 'B']); // the live side survived the back-fill
    assert.deepEqual([src.liveSides.size, src.historySides.size], [1, 2]);
  } finally { await src.stop(true); f.close(); }
});

test('a subscription confirmed after its attempt timed out is cleared from the unconfirmed facts by the later retry; a re-subscribe during an in-flight unsubscribe is sent, not short-cut', async () => {
  const f = await fakeAlpaca({ slow: new Set(['LATE']) });
  const { src, facts, of } = await startSource(f, { answerTimeoutMs: 30, subscribeRetries: 1, unconfirmedRetryMs: 100 });
  try {
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'LATE' });
    await until(() => of('SE').length === 1); // timed out at 30 ms: "not confirmed"; the server answers at 60 ms
    await until(() => f.subs().trades.includes('LATE'));
    await until(() => of('SE').some(l => /confirmed by the stream on a later attempt/.test(l[3])) && facts()?.unconfirmed && !facts().unconfirmed.LATE, 3000); // the retry resolved at once (already subscribed) and cleared it
    // sub AAA (confirmed), unsub AAA, sub AAA again before the unsubscribe is answered: the second sub is queued, so the server ends subscribed.
    src.send({ op: 'sub', id: 2, ex: 'US', sym: 'AAA' }); await until(() => f.subs().trades.includes('AAA'));
    src.send({ op: 'unsub', id: 3, ex: 'US', sym: 'AAA' }); src.send({ op: 'sub', id: 4, ex: 'US', sym: 'AAA' });
    await until(() => of('ACK').filter(l => l[1] === 4).length);
    assert.deepEqual(f.calls.ws.filter(m => m.action !== 'auth' && (m.trades || [])[0] === 'AAA').map(m => m.action), ['subscribe', 'unsubscribe', 'subscribe']);
    assert.deepEqual(f.subs().trades.includes('AAA'), true); assert.deepEqual([...src.stream.subscribed].includes('AAA'), true);
  } finally { await src.stop(true); f.close(); }
});

test('engine: an id registered again by a later back-fill drops its older tape-order entry, so a later merge shifts it once (the recovered print keeps its id)', async () => {
  const { Market } = await import('../server/desk/market.mjs');
  const m = new Market('US:SPY', { depth: false, mbo: false });
  m.sessionStart = US(13, 30);
  const T = (cb, time, size, side, id, req = 0) => ['T', 'US:SPY', cb, time, 100.02, size, side, '', '', '', time, 0, 0, req, id];
  m.apply(T('U', US(13, 40, 2), 5, 'B', 'X')); // live X at index 0
  m.openHistoryWindow(m.tape.length, 1);
  m.apply(T('H', US(13, 40, 1), 4, 'S', 'X', 1)); // the same id back-filled a second earlier with another side: the tape holds this print already → dropped, never a duplicate
  m.mergeHistory(1, 0);
  assert.deepEqual([m.tape.length, m.tradeIds.get('X'), m.historyKnownIds, m.duplicateTradeIds, m.tradeIdKeys], [1, 0, 1, 0, ['X']]);
  m.openHistoryWindow(0, 2);
  m.apply(T('H', US(13, 40, 0), 1, 'B', 'A', 2)); m.apply(T('H', US(13, 40, 0, 500), 1, 'B', 'B', 2)); m.apply(T('H', US(13, 40, 0, 600), 1, 'B', 'A', 2)); // two rows before everything; a second row with id A in the same window registers A once more (the older entry dropped)
  m.mergeHistory(2, 0);
  assert.deepEqual([m.tape.length, m.tradeIds.get('X'), m.tape.size[m.tradeIds.get('X')], m.tradeIdIndex, m.tradeIdKeys, m.tradeIds.get('A')], [4, 3, 5, [1, 2, 3], ['B', 'A', 'X'], 2]); // X moved once (by the three inserted rows); A names its newest row, no stale entry
  m.apply(['TX', 'US:SPY', 'U', US(13, 41), 'X', 'test', US(13, 41)]);
  assert.deepEqual([m.tape.size[3], m.corrections[0].status], [0, 'applied']); // the cancel hits the row the id names
});

test('a session that confirms nothing and sends nothing is detected as a stall by the probe (unconfirmed symbols are probed; refused ones are skipped); a restart holds no subscription from before', async () => {
  let latest = US(13, 0), clock = US(13, 10);
  const f = await fakeAlpaca({ mute: new Set(['MUTE']), limit: new Set(['OVER']), rest: (path, url) => path === '/v2/stocks/quotes/latest' ? [200, { quotes: { [url.searchParams.get('symbols')]: { t: iso(latest), bp: 1, ap: 2, bs: 1, as: 1 } } }] : [404, {}] });
  const { src, facts, of } = await startSource(f, { now: () => clock / 1000, stallMs: 1000, retryDelays: [0.05], answerTimeoutMs: 30, subscribeRetries: 1, unconfirmedRetryMs: 100000 });
  try {
    // A refused symbol (405) with a newer REST quote is never probed: no stall from it.
    src.send({ op: 'sub', id: 1, ex: 'US', sym: 'OVER' }); await until(() => of('ACK').length);
    assert.equal(of('ACK')[0][3], false);
    latest = clock + 10e6; clock += 5000 * 1000; await src.stallCheck();
    assert.deepEqual([src.facts.stream.stalls, f.calls.api.filter(c => c.path === '/v2/stocks/quotes/latest').length], [0, 0]);
    // An unconfirmed symbol on a silent session is probed: the newer REST quote is a stall.
    src.send({ op: 'sub', id: 2, ex: 'US', sym: 'MUTE' });
    await until(() => facts()?.unconfirmed?.MUTE);
    latest = clock + 10e6; clock += 5000 * 1000; await src.stallCheck(); // REST shows a quote newer than anything the silent session gave
    await until(() => of('S').some(l => l[2] === 'stream-stalled'));
    assert.equal(src.facts.stream.stalls, 1);
    assert.equal(f.calls.api.filter(c => c.path === '/v2/stocks/quotes/latest')[0].params.symbols, 'MUTE');
    // Stop (an unsub of MUTE cannot reach a stopped source), start again, and the desk re-sends OVER only: MUTE is gone from the subscriptions and the facts.
    await until(() => of('S').filter(l => l[1] === 'connected').length === 2);
    await src.stop(); assert.equal(src.send({ op: 'unsub', id: 3, ex: 'US', sym: 'MUTE' }), false);
    await src.start(); src.send({ op: 'sub', id: 4, ex: 'US', sym: 'OVER' }); await until(() => of('ACK').filter(l => l[1] === 4).length);
    assert.deepEqual([[...src.subs], src.facts.unconfirmed, Object.keys(src.facts.refused)], [['OVER'], {}, ['OVER']]);
    latest = clock + 20e6; clock += 5000 * 1000; src.probeAt = 0; await src.stallCheck(); // only the refused OVER is held: nothing to probe, no stall
    assert.equal(src.facts.stream.stalls, 1);
  } finally { await src.stop(true); f.close(); }
});

test('desk: Save with the toggle on reconnects a source that stopped itself (feed not in the plan); a back-fill aborted by the stop gets one refill from the session start beside the seam request, merged without duplicates', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-alpaca2-'));
  const { DeskService } = await import('../server/desk/service.mjs');
  let gate = null; const histT0 = Date.now() * 1000 - 300e6, liveT = Date.now() * 1000 - 100e6;
  // The REST tape of the session: an early print (histT0 + 1 s) the aborted back-fill never delivered, and the live print the desk already holds (same time, price, side).
  const sessionRows = [{ t: iso(histT0 + 1e6), x: 'V', p: 500.01, s: 10, c: ['@'], i: 1, z: 'B' }, { t: iso(liveT), x: 'V', p: 500.02, s: 100, c: ['@'], i: 7, z: 'B' }];
  const f = await fakeAlpaca({ feedAllowed: path => path !== '/v2/sip', rest: async (path, url) => {
    if (path === '/v2/stocks/quotes') return [200, { quotes: { SPY: [{ t: iso(histT0), bp: 500.00, bs: 1, ap: 500.01, as: 1 }] }, next_page_token: null }];
    if (path !== '/v2/stocks/trades') return [404, {}];
    if (gate) { const g = gate; gate = null; await g; } // the first page of the first back-fill waits for the stop
    const startUs = rfc3339Us(url.searchParams.get('start')) ?? 0; // the stand-in honours the request window
    return [200, { trades: { SPY: sessionRows.filter(r => rfc3339Us(r.t) >= startUs) }, next_page_token: null }];
  } });
  const autoconnect = process.env.TRADEDESK_DESK_AUTOCONNECT; delete process.env.TRADEDESK_DESK_AUTOCONNECT; process.env.TRADEDESK_DAY_KEYFRAMES = '0';
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { historyHours: 0.05 }, alpacaOptions: { store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, retryDelays: [0.05], factsDelayMs: 5, log: () => {} } });
  const client = { send() {}, watching: new Set(), stale: new Set() };
  try {
    await desk.start(); await until(() => desk.sourceStatus.alpaca.state === 'connected');
    let release; gate = new Promise(r => { release = r; });
    const m = await desk.addInstrument('alpaca|US:SPY', { depth: false, mbo: false });
    await until(() => m.subscription.state === 'subscribed' && f.calls.api.some(c => c.path === '/v2/stocks/trades'));
    // A live print arrives while the session back-fill is still paging (so the tape is not empty at the restart).
    f.push([{ T: 'q', S: 'SPY', bx: 'V', bp: 500.00, bs: 1, ax: 'V', ap: 500.02, as: 1, t: iso(liveT - 1000), c: ['R'], z: 'B' }, { T: 't', S: 'SPY', i: 7, x: 'V', p: 500.02, s: 100, c: ['@'], t: iso(liveT), z: 'B' }]);
    await until(() => m.tape.length === 1);
    // The feed goes to sip (not in the plan): the source stops itself and the back-fill in progress is aborted → the history reads failed.
    await desk.clientMessage(client, JSON.stringify({ op: 'settings', rid: 1, patch: { alpaca: { feed: 'sip' } } }));
    await until(() => desk.sourceStatus.alpaca.reason === 'feed-not-in-plan');
    release(); await until(() => m.historyState === 'failed');
    assert.equal(desk.publicSettings().alpaca.enabled, true);
    // Save with the toggle still on and the feed back to iex: the source connects again, the desk re-sends SPY, and the back-fill starts at the session start (not the last tape time).
    const before = f.calls.api.filter(c => c.path === '/v2/stocks/trades').length;
    await desk.clientMessage(client, JSON.stringify({ op: 'settings', rid: 2, patch: { alpaca: { enabled: true, feed: 'iex' } } }));
    await until(() => desk.sourceStatus.alpaca.state === 'connected' && m.historyState === 'merged' && m.tape.length === 2, 6000);
    const again = f.calls.api.filter(c => c.path === '/v2/stocks/trades').slice(before).map(c => c.params.start).sort();
    // Two requests: the seam from the last tape time (floor second) and the refill from the session start.
    assert.deepEqual(again, [iso(Math.floor(m.sessionStart / 1e6) * 1e6), iso(Math.floor(liveT / 1e6) * 1e6)].sort());
    // The union, no duplicate: the early print inserted once, the live print held once (the refill and the seam both returned it).
    assert.deepEqual([[...m.tape.size.subarray(0, 2)], m.tape.volume, m.tape.buyVolume, m.historySideConflicts, m.tradeIds.get('V:1'), m.tradeIds.get('V:7')], [[10, 100], 110, 110, 0, 0, 1]);
    assert.equal(desk.sourceStatus.alpaca.facts.stream.reconnects, 0); // the restart after the 409 is not counted as a reconnect
    // A second reconnect in the same session: the seam request only (one refill per session).
    const n = f.calls.api.filter(c => c.path === '/v2/stocks/trades').length;
    f.dropAll(); await until(() => desk.sourceStatus.alpaca.facts?.stream?.reconnects === 1 && m.historyState === 'merged' && f.calls.api.filter(c => c.path === '/v2/stocks/trades').length > n, 6000);
    assert.equal(f.calls.api.filter(c => c.path === '/v2/stocks/trades').length - n, 1);
  } finally { await desk.stop().catch(() => {}); f.close(); await rm(runtime, { recursive: true, force: true }); if (autoconnect !== undefined) process.env.TRADEDESK_DESK_AUTOCONNECT = autoconnect; }
});

test('desk: a failed HTE that lands after the reconnect still triggers the refill; a refill that fails leaves the history failed and a second reconnect sends only the seam request; a row the tape already holds by id is dropped', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-alpaca3-'));
  const { DeskService } = await import('../server/desk/service.mjs');
  let gate = null; const histT0 = Date.now() * 1000 - 300e6, liveT = Date.now() * 1000 - 100e6;
  const rows = [{ t: iso(histT0 + 1e6), x: 'V', p: 500.01, s: 10, c: ['@'], i: 1, z: 'B' }, { t: iso(liveT), x: 'V', p: 500.02, s: 100, c: ['@'], i: 7, z: 'B' }];
  let refillFails = true; const starts = [];
  const f = await fakeAlpaca({ rest: async (path, url) => {
    if (path === '/v2/stocks/quotes') return [200, { quotes: { SPY: [] }, next_page_token: null }];
    if (path !== '/v2/stocks/trades') return [404, {}];
    const startUs = rfc3339Us(url.searchParams.get('start')) ?? 0; starts.push(startUs);
    if (gate) { const g = gate; gate = null; await g; }
    if (refillFails && startUs <= histT0) return [500, { message: 'boom' }]; // the refill (from the session start) fails
    return [200, { trades: { SPY: rows.filter(r => rfc3339Us(r.t) >= startUs) }, next_page_token: null }];
  } });
  const autoconnect = process.env.TRADEDESK_DESK_AUTOCONNECT; delete process.env.TRADEDESK_DESK_AUTOCONNECT; process.env.TRADEDESK_DAY_KEYFRAMES = '0';
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { historyHours: 0.05 }, alpacaOptions: { store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, retryDelays: [0.05], factsDelayMs: 5, log: () => {} } });
  desk.mergePiecesFrom = 1; // every merge runs in pieces (the production path of a large tape): the refill must follow the failed merge there too
  const client = { send() {}, watching: new Set(), stale: new Set() };
  try {
    await desk.start(); await until(() => desk.sourceStatus.alpaca.state === 'connected');
    let release; gate = new Promise(r => { release = r; });
    const m = await desk.addInstrument('alpaca|US:SPY', { depth: false, mbo: false });
    await until(() => m.subscription.state === 'subscribed' && starts.length === 1); // the session back-fill is paging (held)
    f.push([{ T: 'q', S: 'SPY', bx: 'V', bp: 500.00, bs: 1, ax: 'V', ap: 500.02, as: 1, t: iso(liveT - 1000), c: ['R'], z: 'B' }, { T: 't', S: 'SPY', i: 7, x: 'V', p: 500.02, s: 100, c: ['@'], t: iso(liveT), z: 'B' }]);
    await until(() => m.tape.length === 1);
    const sessionUs = m.sessionStart;
    // A feed change to sip (allowed by this stand-in): the source reconnects on the new feed and the desk re-sends SPY (the seam) while the aborted page is still held.
    await desk.clientMessage(client, JSON.stringify({ op: 'settings', rid: 1, patch: { alpaca: { feed: 'sip' } } }));
    await until(() => desk.sourceStatus.alpaca.state === 'connected' && desk.sourceStatus.alpaca.facts?.feed === 'sip' && starts.length === 2).catch(() => { throw Error('after the feed change: ' + JSON.stringify({ state: desk.sourceStatus.alpaca.state, reason: desk.sourceStatus.alpaca.reason, feed: desk.sourceStatus.alpaca.facts?.feed, starts, sub: m.subscription, subscribed: m.subscribed, history: m.historyState })); });
    assert.equal(starts[1], Math.floor(liveT / 1e6) * 1e6); // the seam only so far
    release(); // the abort's HTE 1 lands now, after the reconnect: the refill is issued at once (from the session start) — and fails (500)
    await until(() => starts.length === 3 && m.historyState === 'failed' && m.historyWindows.size === 0, 6000).catch(() => { throw Error('after the release: ' + JSON.stringify({ starts, history: m.historyState, windows: m.historyWindows.size, refill: m.historyRefillSession, needs: m.historyNeedsRefill, facts: desk.sourceStatus.alpaca.facts?.history })); });
    assert.equal(starts[2], sessionUs); assert.equal(m.historyRefillSession, sessionUs);
    // A second reconnect in the same session: the seam request only (the refill is attempted once per session). The seam window succeeds, so the
    // history reads merged again although the early print is still missing: the stated limit (LIVE_PROTOCOL), not a second refill.
    f.dropAll(); await until(() => desk.sourceStatus.alpaca.facts?.stream?.reconnects === 1 && starts.length === 4 && m.historyWindows.size === 0, 6000).catch(() => { throw Error('after the drop: ' + JSON.stringify({ starts, reconnects: desk.sourceStatus.alpaca.facts?.stream, state: desk.sourceStatus.alpaca.state, history: m.historyState, windows: m.historyWindows.size, sub: m.subscription })); });
    assert.equal(starts[3], Math.floor(liveT / 1e6) * 1e6); assert.deepEqual([m.historyState, m.historyRefillSession, m.historyNeedsRefill], ['merged', sessionUs, false]);
    assert.deepEqual([m.tape.length, m.historyKnownIds || 0], [1, 2]); // the seam returned the live print twice (V:7 by id): dropped, never a duplicate
  } finally { await desk.stop().catch(() => {}); f.close(); await rm(runtime, { recursive: true, force: true }); if (autoconnect !== undefined) process.env.TRADEDESK_DESK_AUTOCONNECT = autoconnect; }
});

test('engine: a back-filled row the tape holds by id claims its print, so a missing sibling at the same time, price and side is still inserted; a corrected print is never duplicated; an older session\'s id names a new print', async () => {
  const { Market } = await import('../server/desk/market.mjs');
  const T = (cb, time, size, side, id, req = 0, price = 100.02) => ['T', 'US:SPY', cb, time, price, size, side, '', '', '', time, 0, 0, req, id];
  for (const arrayPath of [false, true]) { // the plain-row (columnar) planner and the array planner give the same result (the pieces path of a large merge uses the columnar planner)
    const m = new Market('US:SPY', { depth: false, mbo: false }); m.sessionStart = US(13, 30);
    m.apply(T('U', US(13, 40, 2), 100, 'B', 'A')); // live A; its sibling B (one sweep's second fill, same µs, price and side) was missed
    m.openHistoryWindow(m.tape.length, 1);
    m.apply(T('H', US(13, 40, 2), 100, 'B', 'A', 1)); m.apply(T('H', US(13, 40, 2), 100, 'B', 'B', 1));
    if (arrayPath) m.historyWindowFor(1).rows = m.historyWindowFor(1).rows.toArray(); // force the array path
    m.mergeHistory(1, 0);
    assert.deepEqual([m.tape.length, m.tape.volume, m.historyKnownIds, m.tradeIds.get('A'), m.tradeIds.get('B'), m.historySideConflicts], [2, 200, 1, 0, 1, 0], 'arrayPath ' + arrayPath);
    // A corrected live print: the back-fill returns it under its original values and under its corrected values — neither is counted again.
    m.apply(['TR', 'US:SPY', 'U', US(13, 40, 3), 'A', 100.05, 90, 'B', 'correction', US(13, 40, 3)]);
    m.openHistoryWindow(m.tape.length, 2);
    m.apply(T('H', US(13, 40, 2), 100, 'B', 'A', 2)); m.apply(T('H', US(13, 40, 2), 90, 'B', 'A', 2, 100.05));
    m.mergeHistory(2, 0);
    assert.deepEqual([m.tape.length, m.tape.volume, m.historyKnownIds], [2, 190, 3], 'arrayPath ' + arrayPath);
    // An id held by a print of an earlier session (by the exchange calendar: the next trading day, Monday November 2; a Saturday folds into Friday's session) names a new print: inserted, the id re-registered to it.
    const monday = Date.UTC(2026, 10, 2, 13, 55) * 1000; m.openHistoryWindow(m.tape.length, 3);
    m.apply(T('H', monday, 7, 'S', 'A', 3)); m.mergeHistory(3, 0);
    assert.deepEqual([m.tape.length, m.tape.size[2], m.tradeIds.get('A'), m.historyKnownIds], [3, 7, 2, 3], 'arrayPath ' + arrayPath);
  }
});

test('engine: the id claim does not depend on the market\'s seed — a replay market seeded at its first recorded line claims exactly as the live market (equal state digests)', async () => {
  const { Market } = await import('../server/desk/market.mjs');
  const T = (cb, time, size, side, id, req = 0) => ['T', 'US:SPY', cb, time, 100.02, size, side, '', '', '', time, 0, 0, req, id];
  const run = seed => {
    const m = new Market('US:SPY', { depth: false, mbo: false }); m.sessionStart = seed;
    m.openHistoryWindow(m.tape.length, 1); m.apply(T('H', US(13, 40), 100, 'B', 'A', 1)); m.mergeHistory(1, 1); // a failed first window holds A (before the first live print)
    m.apply(T('U', US(13, 45), 3, 'S', 'Z'));
    m.openHistoryWindow(m.tape.length, 2); m.apply(T('H', US(13, 40), 100, 'B', 'B', 2)); m.apply(T('H', US(13, 40), 100, 'B', 'A', 2)); // the refill: B is new, A is held
    const open = m.stateDigest(); m.mergeHistory(2, 0);
    return { open, after: m.stateDigest(), len: m.tape.length, known: m.historyKnownIds, A: m.tradeIds.get('A'), B: m.tradeIds.get('B') };
  };
  const live = run(US(13, 30)), replayAtFirstLine = run(US(13, 45)), replayLater = run(US(13, 45) + 1);
  assert.deepEqual([live.len, live.known, live.A, live.B], [3, 1, 0, 1]);
  assert.deepEqual([replayAtFirstLine.open, replayAtFirstLine.after], [live.open, live.after]);
  assert.deepEqual([replayLater.open, replayLater.after], [live.open, live.after]);
});

test('desk: a short minute is fetched back alone and merged by id; the next minute stays out; a failed repair leaves the history merged with no refill; the recording replays to the same tape', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-alpaca-short-'));
  const { DeskService } = await import('../server/desk/service.mjs'), { Market } = await import('../server/desk/market.mjs'), { applyReplayLine } = await import('../server/desk/replay-apply.mjs');
  const minute = Math.floor((Date.now() * 1000 - 300e6) / 60e6) * 60e6, at = s => minute + s * 1e6, row = (i, s, size) => ({ t: iso(at(s)), x: 'V', p: 500.02, s: size, c: ['@'], i, z: 'B' });
  // The provider's tape: five prints in the minute, one at the next minute's first microsecond and one later (they must stay out).
  const rows = [row(1, 1, 100), row(2, 2, 200), row(3, 3, 300), row(4, 4, 400), row(5, 5, 500), row(6, 60, 600), row(7, 61, 700)];
  let armed = false, fail = false;
  const f = await fakeAlpaca({ rest: async (path, url) => {
    if (path === '/v2/stocks/quotes') return [200, { quotes: { SPY: [] }, next_page_token: null }];
    if (path !== '/v2/stocks/trades') return [404, {}];
    if (!armed) return [200, { trades: { SPY: [] }, next_page_token: null }]; // the session back-fill finds nothing, so only the repair can bring rows
    if (fail) return [400, { message: 'boom' }];
    const a = rfc3339Us(url.searchParams.get('start')), b = rfc3339Us(url.searchParams.get('end'));
    return [200, { trades: { SPY: rows.filter(r => rfc3339Us(r.t) >= a && rfc3339Us(r.t) <= b) }, next_page_token: null }];
  } });
  const autoconnect = process.env.TRADEDESK_DESK_AUTOCONNECT; delete process.env.TRADEDESK_DESK_AUTOCONNECT; process.env.TRADEDESK_DAY_KEYFRAMES = '0';
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { historyHours: 0.05 }, alpacaOptions: { store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, retryDelays: [0.05], factsDelayMs: 5, log: () => {} } });
  desk.shortMinuteDelayMs = 20;
  const printed = []; const log = console.log; console.log = (...a) => { if (/short minute/.test(String(a[0]))) printed.push(a[0]); else log(...a); };
  try {
    await desk.start(); await until(() => desk.sourceStatus.alpaca.state === 'connected');
    assert.ok(desk.recorder, 'the test exercises the recording');
    const recorded = [], write = desk.recorder.write.bind(desk.recorder); desk.recorder.write = (n, l) => { if (n === 'alpaca') recorded.push(l); return write(n, l); };
    const m = await desk.addInstrument('alpaca|US:SPY', { depth: false, mbo: false });
    await until(() => m.subscription.state === 'subscribed' && m.historyState === 'merged');
    m.sessionStart = Math.min(m.sessionStart, minute);
    const trade = r => ({ T: 't', S: 'SPY', ...r }), bar = (v, n, t = minute) => ({ T: 'b', S: 'SPY', o: 500, h: 500, l: 500, c: 500, v, n, vw: null, t: iso(t) });
    const tradesAsked = () => f.calls.api.filter(c => c.path === '/v2/stocks/trades');
    // An agreeing minute first: nothing is asked for.
    const earlier = minute - 60e6, asked0 = tradesAsked().length; armed = true;
    f.push([{ T: 't', S: 'SPY', i: 90, x: 'V', p: 500.02, s: 50, c: ['@'], t: iso(earlier + 1e6), z: 'B' }, bar(50, 1, earlier)]);
    await until(() => m.tape.length === 1); await pause(80);
    assert.equal(tradesAsked().length, asked0, 'an agreeing bar asks for nothing');
    // The stream delivers prints 1, 3 and 5 of the minute; the bar counts five.
    f.push([trade(rows[0]), trade(rows[2]), trade(rows[4]), bar(1500, 5)]);
    await until(() => m.tape.length === 6, 6000);
    const asked = tradesAsked().slice(asked0);
    assert.equal(asked.length, 1); assert.deepEqual([asked[0].params.start, asked[0].params.end], [iso(minute), iso(minute + 60e6 - 1)]);
    assert.deepEqual([...m.tape.size.subarray(0, 6)], [50, 100, 200, 300, 400, 500], 'the two missing prints in time order; prints 6 and 7 stayed out; no print twice');
    assert.deepEqual([m.tape.volume, m.historyState, m.historyLast.inserted], [1550, 'merged', 2]);
    await until(() => printed.length === 1); assert.match(printed[0], /short minute US:SPY \d\d:\d\dZ: the bar said 2 missing, inserted 2/);
    // Print 2 reaches the live stream after the repair fetched it: the same id and stamp is the same print, not a second one. The same id with another stamp (per-symbol ids can repeat on another day) is a new print.
    f.push([trade(rows[1])]);
    await until(() => desk.sourceStatus.alpaca.facts?.barChecks?.SPY?.lateAfterRepair === 1);
    assert.deepEqual([m.tape.length, m.tape.volume], [6, 1550]);
    assert.ok(recorded.some(l => l[0] === 'HTO' && l[2] === 'short-minute'), 'the window is recorded where it opened'); assert.ok(!recorded.some(l => l[0] === 'TS'), 'the request is not');
    const r = new Market('US:SPY', { depth: false, mbo: false }); r.sessionStart = m.sessionStart;
    for (const l of recorded) if (['T', 'TC', 'HTO', 'HTE'].includes(l[0])) await applyReplayLine(r, l, () => {});
    assert.deepEqual([[...r.tape.size.subarray(0, r.tape.length)], r.tape.volume], [[...m.tape.size.subarray(0, m.tape.length)], m.tape.volume], 'a replay of the recording gives the same tape');
    // A failing repair: logged, the tape as it was, the history still merged, no refill from the session start.
    fail = true; const asked1 = tradesAsked().length, later = minute + 60e6;
    f.push([{ T: 't', S: 'SPY', i: 95, x: 'V', p: 500.02, s: 10, c: ['@'], t: iso(later + 1e6), z: 'B' }, bar(900, 3, later)]);
    await until(() => tradesAsked().length > asked1 && m.historyWindows.size === 0 && printed.length === 2, 6000); await pause(80);
    assert.deepEqual([m.tape.length, m.historyState], [7, 'merged']);
    assert.ok(tradesAsked().slice(asked1).every(c => c.params.start === iso(later)), 'no refill from the session start');
    await until(() => /^failed/.test(desk.sourceStatus.alpaca.facts?.history?.['SPY #short-minute']?.result ?? ''));
  } finally { console.log = log; await desk.stop().catch(() => {}); f.close(); await rm(runtime, { recursive: true, force: true }); if (autoconnect !== undefined) process.env.TRADEDESK_DESK_AUTOCONNECT = autoconnect; }
});

test('desk: a short minute waits through a real reconnect; a partial answer is asked once more; a timeout closes the window without marking the history failed; a standing failed state stays failed; a removed market is not fetched', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-alpaca-short2-'));
  const { DeskService } = await import('../server/desk/service.mjs');
  const base = Math.floor((Date.now() * 1000 - 900e6) / 60e6) * 60e6, minuteAt = k => base + k * 60e6, row = (k, i, s) => ({ t: iso(minuteAt(k) + 1e6 * (1 + (i % 50))), x: 'V', p: 500.02, s, c: ['@'], i: 1000 * (k + 1) + i, z: 'B' });
  const tape = new Map(); for (let k = 0; k < 8; k++) tape.set(k, [row(k, 1, 10), row(k, 2, 20), row(k, 3, 30)]);
  let answer = rows => rows, armed = false, hang = null;
  const f = await fakeAlpaca({ rest: async (path, url) => {
    if (path === '/v2/stocks/quotes') return [200, { quotes: { SPY: [] }, next_page_token: null }];
    if (path !== '/v2/stocks/trades') return [404, {}];
    if (!armed) return [200, { trades: { SPY: [] }, next_page_token: null }];
    const a = rfc3339Us(url.searchParams.get('start')), b = rfc3339Us(url.searchParams.get('end'));
    if (b - a >= 60e6) return [200, { trades: { SPY: [] }, next_page_token: null }]; // only a one-minute repair brings rows, never a session or seam window
    if (hang) await hang;
    const rows = [...tape.values()].flat().filter(r => rfc3339Us(r.t) >= a && rfc3339Us(r.t) <= b);
    return [200, { trades: { SPY: answer(rows) }, next_page_token: null }];
  } });
  const autoconnect = process.env.TRADEDESK_DESK_AUTOCONNECT; delete process.env.TRADEDESK_DESK_AUTOCONNECT; process.env.TRADEDESK_DAY_KEYFRAMES = '0';
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { historyHours: 0.05 }, alpacaOptions: { store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, retryDelays: [1.5], factsDelayMs: 5, log: () => {} } });
  desk.shortMinuteDelayMs = 60; desk.shortMinuteRetryMs = 60; desk.shortMinuteTimeoutMs = 5000;
  const printed = []; const log = console.log; console.log = (...a) => { if (/short minute/.test(String(a[0]))) printed.push(a[0]); else log(...a); };
  const asked = k => f.calls.api.filter(c => c.path === '/v2/stocks/trades' && c.params.start === iso(minuteAt(k)) && c.params.end === iso(minuteAt(k) + 60e6 - 1)).length;
  const short = k => [{ T: 't', S: 'SPY', ...tape.get(k)[0] }, { T: 'b', S: 'SPY', o: 500, h: 500, l: 500, c: 500, v: 60, n: 3, vw: null, t: iso(minuteAt(k)) }];
  try {
    await desk.start(); await until(() => desk.sourceStatus.alpaca.state === 'connected');
    const m = await desk.addInstrument('alpaca|US:SPY', { depth: false, mbo: false });
    await until(() => m.subscription.state === 'subscribed' && m.historyState === 'merged');
    m.sessionStart = Math.min(m.sessionStart, base); armed = true;
    // The stream drops inside the delay: the minute waits and is fetched after the reconnect, with the two missing prints.
    desk.shortMinuteDelayMs = 500;
    f.push(short(0)); await until(() => m.shortMinutes?.pending.size === 1);
    f.dropAll(); await until(() => m.shortMinutes.waits > 0, 6000); // the timer fired while the source was down: nothing asked, nothing forgotten
    assert.equal(asked(0), 0);
    await until(() => m.tape.length === 3, 6000);
    assert.equal(asked(0), 1); assert.deepEqual([...m.tape.size.subarray(0, 3)], [10, 20, 30]); assert.equal(m.shortMinutes.waits, 0);
    desk.shortMinuteDelayMs = 60; await until(() => m.historyState === 'merged');
    // A partial answer (the provider's history not yet holding the newest prints): asked once more, then whole. Asked no third time.
    let calls = 0; answer = rows => (++calls === 1 ? rows.slice(0, 2) : rows);
    f.push(short(1)); await until(() => m.tape.length === 6, 6000); await pause(250);
    assert.equal(asked(1), 2); answer = rows => rows;
    // A request that never answers: closed at its time limit; the history is not failed and no refill from the session start follows.
    let release; hang = new Promise(r => { release = r; }); const before = f.calls.api.filter(c => c.path === '/v2/stocks/trades').length; desk.shortMinuteTimeoutMs = 200;
    f.push(short(2)); await until(() => printed.filter(p => /not completed/.test(p)).length === 2, 6000); await until(() => m.historyWindows.size === 0); // asked once more, then given up
    await until(() => asked(2) === 2); assert.deepEqual([m.tape.length, m.historyState], [7, 'merged']);
    hang = null; release(); await pause(120); desk.shortMinuteTimeoutMs = 5000;
    assert.deepEqual([m.tape.length, m.historyState], [7, 'merged'], 'the late answer changes nothing');
    assert.equal(f.calls.api.filter(c => c.path === '/v2/stocks/trades').length - before, 2, 'no refill');
    // A failed session stays failed although a minute was repaired.
    m.historyState = 'failed';
    f.push(short(3)); await until(() => m.tape.length === 10, 6000); await until(() => !m.shortMinutes.running);
    assert.equal(m.historyState, 'failed');
    // The same when the merge runs in pieces and the request times out (the production path of a large tape).
    desk.mergePiecesFrom = 1; hang = new Promise(r => { release = r; }); desk.shortMinuteTimeoutMs = 200; const n0 = printed.filter(p => /not completed/.test(p)).length;
    f.push(short(5)); await until(() => printed.filter(p => /not completed/.test(p)).length === n0 + 2 && !m.shortMinutes.running, 6000); await until(() => m.historyWindows.size === 0 && !m.merging);
    assert.equal(m.historyState, 'failed', 'a timed-out repair merged in pieces does not clear it'); hang = null; release(); await pause(60); desk.mergePiecesFrom = undefined; desk.shortMinuteTimeoutMs = 5000; m.historyState = 'merged';
    // A market removed inside the delay is not fetched and leaves no window in the recording.
    desk.shortMinuteDelayMs = 1500; f.push(short(6)); await until(() => m.shortMinutes.pending.size === 1);
    await desk.removeInstrument('alpaca|US:SPY'); await pause(1800);
    assert.equal(asked(6), 0);
  } finally { console.log = log; await desk.stop().catch(() => {}); f.close(); await rm(runtime, { recursive: true, force: true }); if (autoconnect !== undefined) process.env.TRADEDESK_DESK_AUTOCONNECT = autoconnect; }
});

test('conformance A3: no SCAP before the start\'s first S connected — the start-time facts (keys saved) are held through the handshake and follow the connected line; a source that never connects emits none', async () => {
  const f = await fakeAlpaca();
  try {
    const src = new AlpacaSource({ store: new MemoryCredStore({ [ALPACA_TARGET]: bundleText() }), urls: f.urls, WebSocketImpl: globalThis.WebSocket, retryDelays: [0.05], factsDelayMs: 0, log: () => {} });
    const lines = []; src.onLine(l => lines.push(l)); await src.start();
    await until(() => lines.some(l => l[0] === 'SCAP'));
    assert.deepEqual(lines.slice(0, 3).map(l => l[0] + (l[0] === 'S' ? ' ' + l[1] : '')), ['S connecting', 'S connected', 'SCAP']);
    assert.equal(lines.find(l => l[0] === 'SCAP')[1].keys, 'saved');
    await src.stop(true);
    const none = new AlpacaSource({ store: new MemoryCredStore({}), urls: f.urls, WebSocketImpl: globalThis.WebSocket, factsDelayMs: 0, log: () => {} });
    const l2 = []; none.onLine(l => l2.push(l)); await none.start(); await new Promise(r => setTimeout(r, 20));
    assert.deepEqual(l2.map(l => l[0] + ' ' + l[1]), ['S connecting', 'S stopped']);
  } finally { f.close(); }
});

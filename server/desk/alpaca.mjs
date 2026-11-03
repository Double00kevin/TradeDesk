// Alpaca Market Data inside TradeDesk (US stocks and ETFs, exchange "US"): the second stock source
// beside Schwab, added because Schwab's Trader API publishes no trade-by-trade stock data (docs/handoff/
// 2026-10-30-us-equities-trade-data-research.md). It streams trades, quotes and minute bars over
// Alpaca's WebSocket, back-fills trades from the historical REST endpoints, and speaks the same line
// protocol as the Rithmic bridge (docs/LIVE_PROTOCOL.md), so the recorder, session tape, footprint,
// delta, VWAP, tape panel and the sweep signal run unchanged.
//
// Facts this follows are captured with their sources in docs/ALPACA_MARKET_DATA_REFERENCE.md (official
// docs only, 2026-10-30). The feed name is one setting: `iex` (Basic plan: IEX exchange only, 30 symbols,
// 200 REST requests a minute) or `sip` (Algo Trader Plus: every US exchange, unlimited symbols,
// 10,000 a minute) — the same code, one path segment and one query parameter changed.
//
// TradeDesk's own rules (not Alpaca facts; reference §5–§6): the US consolidated tape carries no
// aggressor side, so the side is INFERRED by the quote rule from the latest quote at or before the
// trade (at or above the ask = buy, at or below the bid = sell, inside the spread = unknown) and is
// labelled inferred everywhere it surfaces — never mixed with Rithmic's exchange-stated side.
// Keys: Kevin's, stored by him in Windows Credential Manager (TradeDesk.cmd alpaca-keys); read at
// start, sent only in the auth message and the two REST headers, never logged. Market data only:
// no trading, account or asset endpoint is called.

import { ALPACA_EQUITY } from '../../src/core/capabilities.mjs';

export const ALPACA_TARGET = 'com.tradedesk.local.alpaca/api_keys';
export const ALPACA_URLS = Object.freeze({ data: 'https://data.alpaca.markets', stream: 'wss://stream.data.alpaca.markets' });
/**
 * Feeds the desk can be set to (reference §1, §3): the plan each belongs to and that plan's documented limits. The 15-minute
 * delayed SIP stream is not offered: the historical trades and bars endpoints take no `delayed_sip` feed (reference §4), so
 * its back-fill could not match its stream.
 */
export const FEEDS = Object.freeze({
  iex: Object.freeze({ path: 'v2/iex', plan: 'Basic', coverage: 'IEX exchange only (about 2.5 % of US volume)', symbolLimit: 30, perMinute: 200, realtime: true, delayed: false }),
  sip: Object.freeze({ path: 'v2/sip', plan: 'Algo Trader Plus', coverage: 'all US stock exchanges (consolidated tape)', symbolLimit: null, perMinute: 10000, realtime: true, delayed: false }),
});
export const DEFAULT_FEED = 'iex';
export const SYMBOL = /^[A-Z][A-Z0-9.\-]{0,11}$/;
/** A repair's own limit, under the desk's 60 s for the request: no row of a closed window is sent. */
const REPAIR_DEADLINE_MS = 45000;
/** HTE / BARE result codes as the desk reads them (server/desk/market.mjs mergeHistory, service.mjs finish): 0 done, 7 no data in the range (not a failure), anything else a failure. */
export const RP = Object.freeze({ ok: 0, empty: 7, failed: 1 });
const KEYS_NEEDED = 'Alpaca keys needed — run TradeDesk.cmd alpaca-keys';

// ---- saved keys (Windows Credential Manager bundle) ------------------------------------------------
/** The stored bundle: { key_id, secret_key, saved_at }. Throws 'invalid-alpaca-keys' on anything else. */
export function validateKeys(keys) {
  if (!keys || typeof keys !== 'object' || typeof keys.key_id !== 'string' || typeof keys.secret_key !== 'string') throw Error('invalid-alpaca-keys');
  const id = keys.key_id.trim(), secret = keys.secret_key;
  if (!id || id.length > 128 || /[\s\x00-\x1f\x7f]/.test(id)) throw Error('invalid-alpaca-key-id');
  if (!secret.trim() || secret.length > 256 || /[\x00-\x1f\x7f]/.test(secret)) throw Error('invalid-alpaca-secret');
  return { key_id: id, secret_key: secret, saved_at: typeof keys.saved_at === 'string' ? keys.saved_at : null };
}
export function keysBundle(keys, nowMs = Date.now()) {
  const text = JSON.stringify({ ...validateKeys(keys), saved_at: new Date(nowMs).toISOString() });
  if (Buffer.byteLength(text) > 2560) throw Error('Windows-credential-size-refused');
  return text;
}
export function parseKeys(text) { if (!text) return null; return validateKeys(JSON.parse(text)); }
/** 'ok' when a usable bundle is saved, else 'keys-needed'. */
export function keysState(keys) { return keys ? 'ok' : 'keys-needed'; }

// ---- times, conditions, side inference (pure; tested in tests/desk-alpaca.test.mjs) -----------------
const RFC3339 = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/;
/** RFC-3339 with up to nanosecond precision → whole µs since epoch (nanoseconds truncated); null when invalid. */
export function rfc3339Us(text) {
  const m = RFC3339.exec(String(text || '')); if (!m) return null;
  const ms = Date.parse(m[1] + m[3]); if (!Number.isFinite(ms)) return null;
  const ns = Number((m[2] || '').padEnd(9, '0'));
  return ms * 1000 + Math.floor(ns / 1000);
}
/**
 * Minute-bar update rules per condition code and tape (reference §5, Alpaca's FAQ table): the tapes on which the code
 * does NOT update the price (open/close and high/low), and those on which it does not update the volume either.
 */
const PRICE_NOT_UPDATED = { B: 'AB', C: 'ABCO', G: 'C', H: 'ABC', I: 'ABCO', M: 'ABC', N: 'ABCO', P: 'ABCO', Q: 'ABC', R: 'ABCO', U: 'ABCO', V: 'ABC', W: 'CO', Z: 'ABC', 4: 'ABC', 7: 'ABC', 9: 'ABC' };
const VOLUME_NOT_UPDATED = { M: 'ABC', Q: 'ABC', 9: 'ABC' };
/**
 * What a trade's conditions let it do on a minute bar: { price, volume } (true = updates). Several conditions → the
 * strictest rule; an unknown tape → the strictest reading of each code across tapes; unknown codes → regular.
 */
export function conditionClass(codes, tape = '') {
  let price = true, volume = true;
  const applies = tapes => !tape || tapes.includes(tape);
  for (const raw of Array.isArray(codes) ? codes : []) {
    const c = String(raw).trim(); if (!c) continue;
    if (PRICE_NOT_UPDATED[c] && applies(PRICE_NOT_UPDATED[c])) price = false;
    if (VOLUME_NOT_UPDATED[c] && applies(VOLUME_NOT_UPDATED[c])) volume = false;
  }
  return { price, volume };
}
/**
 * The quote rule (TradeDesk's rule, reference §6): the side of a trade at `price` against `quote` { bid, ask, time }
 * — the latest quote at or before the trade. Returns { side: 'B' | 'S' | '', basis }; basis names the branch taken.
 * Unknown when there is no quote, the quote is stamped after the trade, older than maxAgeUs, crossed (bid > ask), or the
 * trade is at a locked quote; inside the spread is unknown too.
 */
export function inferSide(price, quote, tradeUs, maxAgeUs = 30e6) {
  if (!quote) return { side: '', basis: 'no-quote' };
  if (quote.afterTrade || (quote.time != null && tradeUs != null && quote.time > tradeUs)) return { side: '', basis: 'quote-after-trade' };
  const bid = quote.bid > 0 ? quote.bid : null, ask = quote.ask > 0 ? quote.ask : null;
  if (bid == null && ask == null) return { side: '', basis: 'no-quote' };
  if (quote.time != null && tradeUs != null && tradeUs - quote.time > maxAgeUs) return { side: '', basis: 'stale-quote' };
  if (bid != null && ask != null && bid > ask) return { side: '', basis: 'crossed' };
  if (bid != null && ask != null && bid === ask) return price > ask ? { side: 'B', basis: 'at-or-above-ask' } : price < bid ? { side: 'S', basis: 'at-or-below-bid' } : { side: '', basis: 'locked' };
  if (ask != null && price >= ask) return { side: 'B', basis: 'at-or-above-ask' };
  if (bid != null && price <= bid) return { side: 'S', basis: 'at-or-below-bid' };
  return { side: '', basis: bid != null && ask != null ? 'inside-spread' : 'one-sided-quote' };
}
/** The desk's trade id for an Alpaca trade: exchange code + id (ids repeat across exchanges; reference §3.1). */
export const tradeIdOf = (exchange, id) => (exchange == null ? '' : String(exchange)) + ':' + String(id ?? '');

/**
 * Quotes of one symbol in time order, bounded by count (`max`) and, when `keepUs` is set, by age (rows older than the
 * newest by more than keepUs are dropped, the newest always kept). `at(tUs)` = the latest quote stamped at or before tUs,
 * by binary search; `{ afterTrade: true }` when only later quotes are held; null when empty.
 */
export class QuoteRing {
  constructor(max = 4096, keepUs = null) { this.max = max; this.keepUs = keepUs; this.rows = []; }
  push(q) {
    const rows = this.rows;
    if (rows.length && q.time < rows[rows.length - 1].time) { let i = rows.length - 1; while (i > 0 && rows[i - 1].time > q.time) i--; rows.splice(i, 0, q); } else rows.push(q);
    if (this.keepUs != null) { const floor = rows[rows.length - 1].time - this.keepUs; let n = 0; while (n < rows.length - 1 && rows[n].time < floor) n++; if (n) rows.splice(0, n); }
    if (rows.length > this.max) rows.splice(0, rows.length - this.max);
  }
  at(tUs) {
    const rows = this.rows; if (!rows.length) return null;
    let lo = 0, hi = rows.length; // first index with time > tUs
    while (lo < hi) { const mid = (lo + hi) >> 1; if (rows[mid].time <= tUs) lo = mid + 1; else hi = mid; }
    return lo ? rows[lo - 1] : { afterTrade: true };
  }
  get latest() { return this.rows.length ? this.rows[this.rows.length - 1] : null; }
  clear() { this.rows = []; }
}
const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

/**
 * One Alpaca trade (stream or historical row) → the desk's trade line, or null for a print the tape must not count
 * (conditions that update neither price nor volume: M, Q, 9 — reported by the caller, never dropped silently).
 *   ['T'|'TC', key, cb, sourceUs, price, size, side, '', '', condition, receiveUs, 0, 0, requestId, tradeId, rawCodes, exchange, tape, sideBasis]
 * Price-not-updating conditions make it a condition trade ('TC', the raw codes in field 9); the raw codes, the exchange
 * code, the tape and the side-inference basis ride along in fields 15–18 (recorded with the line). `side` (a side already
 * emitted live for the same trade id) overrides the inference, so a back-fill row matches its live print.
 */
export function tradeLine(key, t, { cb = 'U', receiveUs, requestId = 0, quote = null, maxAgeUs = 30e6, side = null, tradeId = null }) {
  const price = num(t?.p), size = num(t?.s), time = rfc3339Us(t?.t);
  if (!(price > 0) || !(Number.isInteger(size) && size > 0) || time == null) return null;
  const codes = (Array.isArray(t.c) ? t.c : []).map(c => String(c).trim()).filter(Boolean), tape = typeof t.z === 'string' ? t.z : '';
  const cls = conditionClass(codes, tape);
  if (!cls.volume) return null;
  const inferred = side != null ? { side, basis: 'same-as-live-print' } : inferSide(price, quote, time, maxAgeUs);
  const raw = codes.join(',');
  return [cls.price ? 'T' : 'TC', key, cb, time, price, size, inferred.side, '', '', cls.price ? '' : raw, receiveUs ?? time, 0, 0, requestId, tradeId ?? tradeIdOf(t.x, t.i), raw, typeof t.x === 'string' ? t.x : '', tape, inferred.basis];
}
/** Alpaca quote (stream or historical row) → { time, bid, ask, bidSize, askSize } (sizes in shares: round lots × 100), or null. */
export function quoteOf(q) {
  const time = rfc3339Us(q?.t); if (time == null) return null;
  const lots = v => { const n = num(v); return n == null ? 0 : Math.max(0, Math.round(n)) * 100; };
  return { time, bid: num(q.bp) > 0 ? num(q.bp) : null, ask: num(q.ap) > 0 ? num(q.ap) : null, bidSize: lots(q.bs), askSize: lots(q.as), bx: typeof q.bx === 'string' ? q.bx : '', ax: typeof q.ax === 'string' ? q.ax : '' };
}
/** Alpaca bar (stream or historical) → { time (µs), open, high, low, close, volume, trades, vwap }, or null. */
export function barOf(b) {
  const time = rfc3339Us(b?.t), o = num(b?.o), h = num(b?.h), l = num(b?.l), c = num(b?.c);
  if (time == null || !(o > 0 && h > 0 && l > 0 && c > 0)) return null;
  return { time, open: o, high: h, low: l, close: c, volume: Math.max(0, Math.round(num(b.v) ?? 0)), trades: Math.max(0, Math.round(num(b.n) ?? 0)), vwap: num(b.vw) };
}

// ---- REST ----------------------------------------------------------------------------------------
/** Historical REST with the plan's documented cap per minute, the X-RateLimit headers and 429 honoured (reference §4). */
export class AlpacaApi {
  constructor({ keys, fetch: fetchImpl = globalThis.fetch, urls = ALPACA_URLS, now = () => Date.now(), perMinute = 200, sleep = ms => new Promise(r => setTimeout(r, ms)), alive = () => true }) {
    this.keys = keys; this.fetch = fetchImpl; this.urls = urls; this.now = now; this.perMinute = perMinute; this.sleep = sleep; this.alive = alive; this.sent = []; this.resetAt = 0; this.remaining = null;
  }
  async slot(alive = null) {
    for (;;) {
      if (!this.alive() || (alive && !alive())) throw Error('stopped'); // a request that waited for a slot is not sent after a stop (or, per request, a feed change / unsubscribe)
      const t = this.now(); while (this.sent.length && t - this.sent[0] > 60e3) this.sent.shift();
      if (this.resetAt > t) { await this.sleep(this.resetAt - t + 50); continue; }
      if (this.sent.length < this.perMinute) { this.sent.push(t); return; }
      await this.sleep(60e3 - (t - this.sent[0]) + 5);
    }
  }
  async get(path, params = {}, retried = false, alive = null) {
    await this.slot(alive);
    const k = typeof this.keys === 'function' ? this.keys() : this.keys; if (!k) throw Error('keys-needed');
    const q = Object.entries(params).filter(([, v]) => v != null && v !== '');
    const res = await this.fetch(this.urls.data + path + (q.length ? '?' + new URLSearchParams(q) : ''), { headers: { 'APCA-API-KEY-ID': k.key_id, 'APCA-API-SECRET-KEY': k.secret_key, Accept: 'application/json' }, redirect: 'error' });
    const remaining = num(res.headers?.get?.('x-ratelimit-remaining')), reset = num(res.headers?.get?.('x-ratelimit-reset'));
    if (remaining != null) this.remaining = remaining;
    if (res.status === 429) { this.resetAt = reset > 0 ? reset * 1000 : this.now() + 1000; if (!retried) return this.get(path, params, true, alive); throw Error('throttle'); }
    if (remaining === 0 && reset > 0) this.resetAt = reset * 1000;
    if (res.status === 401 || res.status === 403) { let body = ''; try { body = JSON.stringify(await res.json()); } catch { /* no body */ } throw Error(/subscription does not permit/.test(body) ? 'feed-not-in-plan' : 'keys-rejected'); }
    if (!res.ok) throw Error('http-' + res.status);
    return res.json();
  }
  trades(symbol, startUs, endUs, feed, pageToken = null, limit = 10000, alive = null) { return this.get('/v2/stocks/trades', { symbols: symbol, start: isoUs(startUs), end: isoUs(endUs), limit, feed, sort: 'asc', page_token: pageToken }, false, alive); }
  quotes(symbol, startUs, endUs, feed, pageToken = null, limit = 10000, alive = null) { return this.get('/v2/stocks/quotes', { symbols: symbol, start: isoUs(startUs), end: isoUs(endUs), limit, feed, sort: 'asc', page_token: pageToken }, false, alive); }
  bars(symbol, timeframe, startUs, endUs, feed, pageToken = null, limit = 10000, alive = null) { return this.get('/v2/stocks/bars', { symbols: symbol, timeframe, start: isoUs(startUs), end: isoUs(endUs), limit, feed, adjustment: 'raw', sort: 'asc', page_token: pageToken }, false, alive); }
  latestQuotes(symbols, feed) { return this.get('/v2/stocks/quotes/latest', { symbols: symbols.join(','), feed }); }
}
/** µs → RFC-3339 with microseconds (what the start/end parameters take). */
export const isoUs = us => { us = Math.round(us); const ms = Math.floor(us / 1000), micro = us - ms * 1000; return new Date(ms).toISOString().replace('Z', String(micro).padStart(3, '0') + 'Z'); };

// ---- stream ----------------------------------------------------------------------------------------
const CONTROL = new Set(['success', 'error', 'subscription']);
export const STREAM_ERRORS = { 400: 'invalid syntax', 401: 'not authenticated', 402: 'auth failed', 403: 'already authenticated', 404: 'auth timeout', 405: 'symbol limit exceeded', 406: 'connection limit exceeded', 407: 'slow client', 409: 'insufficient subscription', 410: 'invalid subscribe action for this feed', 500: 'internal error' };
/**
 * One WebSocket session on `wss://stream.data.alpaca.markets/{feed path}` (reference §3): connect, authenticate by message,
 * then subscribe one symbol at a time (trades + quotes + bars), each confirmed by the server's `subscription` list or
 * refused by the next error (405 symbol limit, 409 feed not in the plan, 400 bad symbol). A request without an answer
 * within answerTimeoutMs, or pending when the stream closes, resolves { ok: false, code: 0 } (the desk re-sends on the
 * next session; nothing waits forever).
 */
export class AlpacaStream {
  constructor({ url, keys, WebSocketImpl = globalThis.WebSocket, onData = () => {}, onClose = () => {}, onError = () => {}, authTimeoutMs = 10000, answerTimeoutMs = 10000, now = () => Date.now() }) {
    this.url = url; this.keys = keys; this.WS = WebSocketImpl; this.onData = onData; this.onClose = onClose; this.onError = onError; this.authTimeoutMs = authTimeoutMs; this.answerTimeoutMs = answerTimeoutMs; this.now = now;
    this.ws = null; this.open = false; this.subscribed = new Set(); this.queue = []; this.inFlight = null; this.closeCode = null; this.lastMessageAt = 0;
  }
  connect() {
    return new Promise((resolve, reject) => {
      let ws; try { ws = new this.WS(this.url); } catch { reject(Error('stream-connect-failed')); return; }
      this.ws = ws;
      try { ws.binaryType = 'arraybuffer'; } catch { /* text frames are the documented default */ }
      const timer = setTimeout(() => { reject(Error('stream-auth-timeout')); try { ws.close(); } catch { /* closing */ } }, this.authTimeoutMs);
      const fail = e => { clearTimeout(timer); reject(e); };
      ws.onerror = () => { if (!this.open) fail(Error('stream-connect-failed')); };
      ws.onclose = ev => {
        clearTimeout(timer); const was = this.open; this.open = false; this.settlePending('stream closed');
        if (!was) reject(Error(this.closeCode ? 'stream-error-' + this.closeCode : 'stream-closed')); else this.onClose(ev?.code ?? null, this.closeCode);
      };
      ws.onmessage = event => {
        let list; try { list = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')); } catch { return; }
        if (!Array.isArray(list)) return;
        this.lastMessageAt = this.now();
        const data = [];
        for (const m of list) {
          if (!m || typeof m !== 'object') continue;
          if (!CONTROL.has(m.T)) { data.push(m); continue; }
          if (m.T === 'success' && m.msg === 'connected') { ws.send(JSON.stringify({ action: 'auth', key: this.keys.key_id, secret: this.keys.secret_key })); }
          else if (m.T === 'success' && m.msg === 'authenticated') { clearTimeout(timer); this.open = true; resolve(); this.pump(); }
          else if (m.T === 'error') {
            const code = Number(m.code) || 0;
            if (!this.open) { this.closeCode = code; fail(Error('stream-error-' + code)); try { ws.close(); } catch { /* closing */ } }
            else if (this.inFlight && [400, 405, 409, 410].includes(code)) this.answer({ ok: false, code, message: String(m.msg || STREAM_ERRORS[code] || 'error') });
            else { this.closeCode = code; this.onError({ code, message: String(m.msg || STREAM_ERRORS[code] || 'error') }); }
          } else if (m.T === 'subscription') {
            const trades = new Set(Array.isArray(m.trades) ? m.trades : []), f = this.inFlight;
            this.subscribed = trades; // the server always sends the whole list (reference §3): it is the truth, whichever request it answers
            if (f) { const ok = f.op === 'unsubscribe' ? !trades.has(f.sym) : trades.has(f.sym); this.answer({ ok, code: 0, message: ok ? '' : 'not in the subscription list' }); }
          }
        }
        if (data.length) this.onData(data);
      };
    });
  }
  /** Subscribe trades, quotes and bars for one symbol; resolves { ok, code, message } from the server's answer (or at once when already subscribed). */
  subscribe(sym) { return this.enqueue('subscribe', sym); }
  unsubscribe(sym) { return this.enqueue('unsubscribe', sym); }
  enqueue(op, sym) {
    if (op === 'subscribe' && this.subscribed.has(sym) && !this.queue.some(q => q.sym === sym) && this.inFlight?.sym !== sym) return Promise.resolve({ ok: true, code: 0, message: '' });
    if (op === 'unsubscribe' && !this.subscribed.has(sym) && !this.queue.some(q => q.sym === sym) && this.inFlight?.sym !== sym) return Promise.resolve({ ok: true, code: 0, message: '' });
    return new Promise(resolve => { this.queue.push({ op, sym, resolve }); this.pump(); });
  }
  pump() {
    if (!this.open || this.inFlight || !this.queue.length) return;
    const f = this.queue.shift(); this.inFlight = f;
    f.timer = setTimeout(() => { if (this.inFlight === f) this.answer({ ok: false, code: 0, message: 'no answer from the stream' }); }, this.answerTimeoutMs);
    try { this.ws.send(JSON.stringify({ action: f.op, trades: [f.sym], quotes: [f.sym], bars: [f.sym] })); }
    catch { this.answer({ ok: false, code: 0, message: 'send failed' }); }
  }
  answer(result) { const f = this.inFlight; if (!f) return; this.inFlight = null; clearTimeout(f.timer); f.resolve(result); this.pump(); }
  settlePending(message) {
    const pending = [this.inFlight, ...this.queue].filter(Boolean); this.inFlight = null; this.queue = [];
    for (const f of pending) { clearTimeout(f.timer); f.resolve({ ok: false, code: 0, message }); }
  }
  close() {
    const ws = this.ws; this.ws = null; this.open = false; this.settlePending('stream closed');
    if (ws) { try { ws.onclose = null; ws.close(); } catch { /* closing */ } }
  }
}

// ---- desk source ----------------------------------------------------------------------------------
const emptyStats = () => ({ B: 0, S: 0, 'inside-spread': 0, 'no-quote': 0, 'stale-quote': 0, 'quote-after-trade': 0, crossed: 0, locked: 0, 'one-sided-quote': 0, 'same-as-live-print': 0 });
export const LIVE_SIDES_MAX = 200000; // trade ids whose side is remembered for the back-fill seam and for corrections (about the last minutes of a busy tape); live and back-filled prints each have their own map of this size
/**
 * The Alpaca source: same interface as the Rithmic bridge supervisor and the Schwab source (onLine, start, stop, send,
 * ready). Lines: 'T'/'TC' trades with the inferred side, 'BB' quotes, 'MB' provider minute volume, 'TR'/'TX' corrections
 * and cancels, 'BAR'/'BARE' history bars, 'REF'/'INC' reference rows (the REF description names the feed, so a
 * recording says which feed it holds), 'SE' per-instrument refusals, 'SCAP' facts (feed, plan limits, side rule and
 * per-symbol inference counts, refused symbols, bar cross-checks, history figures, stream state).
 */
export class AlpacaSource {
  constructor({ store, fetch: fetchImpl = globalThis.fetch, WebSocketImpl = globalThis.WebSocket, urls = ALPACA_URLS, now = () => Date.now(), retryDelays = [1, 2, 5, 10, 30, 60], feed = DEFAULT_FEED, sideQuoteMaxAgeS = 30, stallMs = 90000, stallCheckMs = 15000, historyQuotePages = 3, historyPageLimit = 10000, log = text => console.log(text), factsDelayMs = 200, sleep = ms => new Promise(r => setTimeout(r, ms)), answerTimeoutMs = 10000, historyDeadlineMs = 280000, subscribeRetries = 3, unconfirmedRetryMs = 60000, liveSidesMax = LIVE_SIDES_MAX } = {}) {
    this.store = store; this.fetchImpl = fetchImpl; this.WebSocketImpl = WebSocketImpl; this.urls = urls; this.now = now; this.retryDelays = retryDelays; this.log = log; this.sleep = sleep; this.answerTimeoutMs = answerTimeoutMs; this.historyDeadlineMs = historyDeadlineMs; this.subscribeRetries = subscribeRetries; this.unconfirmedRetryMs = unconfirmedRetryMs;
    this.feed = FEEDS[feed] ? feed : DEFAULT_FEED; this.sideQuoteMaxAgeUs = Math.round(Math.max(1, Number(sideQuoteMaxAgeS) || 30) * 1e6); this.stallMs = stallMs; this.stallCheckMs = stallCheckMs; this.historyQuotePages = historyQuotePages; this.historyPageLimit = historyPageLimit;
    this.keys = null; this.api = new AlpacaApi({ keys: () => this.keys, fetch: fetchImpl, urls, now, perMinute: FEEDS[this.feed].perMinute, sleep, alive: () => this.wanted });
    this.listeners = new Set(); this.subs = new Set(); this.wanted = false; this.stream = null; this.mode = 'stopped'; this.attempt = 0; this.retryTimer = null; this.timers = []; this.gen = 0; this.restGen = 0; // gen: one connect at a time; restGen: a stop or a feed change aborts REST work (a stream reconnect does not)
    this.quotes = new Map(); // symbol → QuoteRing of live quotes (the side rule), kept for sideQuoteMaxAge
    this.bbo = new Map(); // symbol → last emitted { bid, ask, bidSize, askSize }
    this.minute = new Map(); // symbol → Map(minuteUs → { v, n, x }) of the live trades emitted and excluded (the bar cross-check)
    this.repaired = new Map(); // 'SYM|tradeId' → source stamp of a print a repair fetched and the live stream had not delivered
    this.subAt = new Map(); // symbol → µs of its subscription (a bar of the minute it was subscribed in is short for that reason, not a delivery gap)
    this.aliases = new Map(); // 'SYM|corrected trade id' → the original id the tape holds (bounded; ids repeat across symbols and exchanges)
    this.liveSides = new Map(); this.historySides = new Map(); // 'SYM|tradeId' → the side emitted live / by the back-fill, reused by the back-fill for the same print and kept for corrections (two bounded FIFOs: a large back-fill never evicts live sides)
    this.liveSidesMax = Number(liveSidesMax) > 0 ? Number(liveSidesMax) : LIVE_SIDES_MAX;
    this.facts = { feed: this.feed, plan: planFacts(this.feed), keys: 'not-loaded', auth: null, side: { rule: 'quote-rule', maxAgeS: this.sideQuoteMaxAgeUs / 1e6, text: SIDE_RULE_TEXT }, subscribed: [], refused: {}, unconfirmed: {}, symbolLimit: null, sideStats: {}, summaryPrints: {}, conditionPrints: {}, barChecks: {}, history: {}, stream: { connectedAt: null, lastMessageAt: null, reconnects: 0, stalls: 0 }, notice: null, at: null };
    this.factsDelayMs = factsDelayMs; this.factsTimer = null; this.factsOpen = false; this.everConnected = false; this.probeAt = 0; this.probeIndex = 0; this.subTokens = new Map(); this.startGen = 0; this.loggedSummary = new Set(); this.loggedBars = new Set(); this.loggedUnanswered = new Set();
  }
  /** Settings (settings.alpaca): feed (iex | sip), sideQuoteMaxAgeS, stallMs. A feed change while running reconnects on the new feed (the desk re-subscribes and back-fills). */
  configure(settings = {}) {
    const feed = FEEDS[settings?.feed] ? settings.feed : this.feed, changed = feed !== this.feed;
    this.feed = feed; this.api.perMinute = FEEDS[feed].perMinute; this.facts.feed = feed; this.facts.plan = planFacts(feed);
    if (Number(settings?.sideQuoteMaxAgeS) > 0) { this.sideQuoteMaxAgeUs = Math.round(Number(settings.sideQuoteMaxAgeS) * 1e6); this.facts.side.maxAgeS = Number(settings.sideQuoteMaxAgeS); for (const r of this.quotes.values()) r.keepUs = this.sideQuoteMaxAgeUs; }
    if (Number(settings?.stallMs) >= 10000) this.stallMs = Number(settings.stallMs);
    this.noteFacts();
    if (changed && this.wanted) {
      this.log('[desk] alpaca feed changed to ' + feed + ' (' + FEEDS[feed].plan + '): reconnecting; the tape keeps the prints of the previous feed until the desk is restarted');
      clearTimeout(this.retryTimer); this.retryTimer = null; this.restGen++; this.stream?.close(); this.stream = null; this.attempt = 0; this.clearFeedState(); this.fresh = true; void this.openStream(); // an operator's feed change is not a reconnect
    }
  }
  onLine(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(line) { for (const fn of this.listeners) fn(line); }
  /** Keys saved (so the desk can start the source without the operator). */
  async ready() { if (!this.store?.available()) return false; try { return Boolean(parseKeys(await this.store.read(ALPACA_TARGET))); } catch { return false; } }
  status(state, reason, detail = null, message = null, code = null) { this.mode = state; this.emit(message != null || code != null ? ['S', state, reason, detail, message, code] : ['S', state, reason, detail]); }
  noteFacts() { if (this.factsTimer) return; this.factsTimer = setTimeout(() => { this.factsTimer = null; this.emitFacts(); }, this.factsDelayMs); }
  /** One 'SCAP' line — never before the start's first 'S connected' (docs/ADAPTERS.md A3): until then nothing goes out, and the facts as they stand follow that line. */
  emitFacts() { if (!this.factsOpen) return; this.facts.at = this.now(); this.facts.subscribed = [...this.subs]; this.emit(['SCAP', structuredClone(this.facts)]); }
  async start() {
    if (this.wanted) return; this.wanted = true; this.attempt = 0; clearTimeout(this.retryTimer); this.retryTimer = null;
    const startGen = ++this.startGen; this.factsOpen = false; // no SCAP before this start's first S connected
    this.status('connecting', 'alpaca-auth', this.feed);
    try { this.keys = parseKeys(await this.store.read(ALPACA_TARGET)); } catch { this.keys = null; }
    if (!this.wanted || startGen !== this.startGen) return; // stopped (or stopped and started again) while the keys were being read
    this.fresh = true; // the next connect is a start, not a reconnect
    if (!this.keys) { this.wanted = false; this.facts.keys = 'missing'; this.noteFacts(); this.status('stopped', 'keys-needed', KEYS_NEEDED); return; }
    this.facts.keys = 'saved'; this.noteFacts();
    // A fresh start holds no subscriptions: the desk re-sends every watched instrument on 'login-complete' / 'resubscribed' (DeskService.sourceState),
    // and a symbol removed while the source was stopped (its unsub could not reach a stopped source) must not linger in the
    // probe rotation or the facts.
    this.clearSymbols();
    this.timers.push(setInterval(() => { void this.stallCheck(); }, this.stallCheckMs));
    await this.openStream();
  }
  /** One connect at a time: a connect generation; a connect that resolves after a newer one started, a stop or a feed change is closed and ignored. */
  async openStream() {
    if (!this.wanted) return;
    const gen = ++this.gen, current = () => gen === this.gen && this.wanted;
    const stream = new AlpacaStream({ url: this.urls.stream + '/' + FEEDS[this.feed].path, keys: this.keys, WebSocketImpl: this.WebSocketImpl, now: this.now, answerTimeoutMs: this.answerTimeoutMs,
      onData: d => { if (this.stream === stream) this.data(d); }, onClose: (code, err) => this.streamClosed(stream, code, err), onError: e => this.streamError(stream, e) });
    try {
      await stream.connect();
      if (!current()) { stream.close(); return; }
      this.stream = stream; this.attempt = 0; this.facts.auth = 'authenticated'; this.facts.stream.connectedAt = this.now(); if (this.everConnected && !this.fresh) this.facts.stream.reconnects++; this.fresh = false;
      const reason = this.everConnected ? 'resubscribed' : 'login-complete'; this.everConnected = true; // a restart says 'resubscribed' too: the desk re-sends every instrument, refused ones included
      // Live again: the desk re-sends every subscription on 'resubscribed' (DeskService.sourceState) and back-fills from the last tape time.
      this.status('connected', reason, 'alpaca-stream ' + this.feed + ' (' + FEEDS[this.feed].plan + ': ' + FEEDS[this.feed].coverage + ')');
      this.factsOpen = true; this.emitFacts(); // the connect facts (and any change held since the start) follow the S connected line
    } catch (e) {
      stream.close();
      if (!current()) return;
      const code = /^stream-error-(\d+)$/.exec(e.message)?.[1];
      if (code === '402') { await this.stop(true); this.facts.auth = 'refused'; this.noteFacts(); this.status('stopped', 'keys-rejected', 'Alpaca refused the saved keys (402 auth failed) — run TradeDesk.cmd alpaca-keys', 'auth failed', 402); return; }
      if (code === '409') { await this.stop(true); this.facts.auth = 'refused'; this.noteFacts(); this.status('stopped', 'feed-not-in-plan', 'feed ' + this.feed + ' is not in the Alpaca plan (409 insufficient subscription): ' + (this.feed === 'sip' ? 'the consolidated tape needs Algo Trader Plus; set settings.alpaca.feed to iex' : 'check the plan'), 'insufficient subscription', 409); return; }
      const reason = code === '406' ? 'connection-limit' : code ? 'stream-error' : e.message === 'stream-auth-timeout' ? 'auth-timeout' : 'connect-failed';
      this.status('reconnecting', reason, code === '406' ? 'Alpaca connection limit (406): another application holds the stream; retrying' : e.message, code ? STREAM_ERRORS[code] || null : null, code ? Number(code) : null);
      this.scheduleRetry();
    }
  }
  streamError(stream, e) { // a post-auth error the server does not tie to a request (407 slow client, 500, …): kept as a notice; the close that follows reconnects
    if (this.stream !== stream) return;
    this.facts.notice = { code: e.code, text: STREAM_ERRORS[e.code] || 'error', message: e.message, at: this.now() }; this.noteFacts();
    this.log('[desk] alpaca stream error ' + e.code + ' (' + (STREAM_ERRORS[e.code] || 'error') + ')' + (e.message ? ': ' + e.message : ''));
  }
  streamClosed(stream, code, err) {
    if (this.stream !== stream) return;
    this.stream = null;
    if (!this.wanted) return;
    this.status('reconnecting', err === 407 ? 'slow-client' : 'stream-closed', 'Alpaca stream closed' + (code != null ? ' (code ' + code + ')' : '') + '; reconnecting');
    this.scheduleRetry();
  }
  scheduleRetry() {
    clearTimeout(this.retryTimer); if (!this.wanted) return;
    const delay = this.retryDelays[Math.min(this.attempt++, this.retryDelays.length - 1)], gen = this.gen;
    this.retryTimer = setTimeout(() => { this.retryTimer = null; if (this.wanted && !this.stream && gen === this.gen) void this.openStream(); }, delay * 1000);
  }
  async stop(silent = false) {
    this.wanted = false; this.gen++; this.restGen++; for (const t of this.timers) { clearInterval(t); clearTimeout(t); } this.timers = []; clearTimeout(this.retryTimer); this.retryTimer = null; clearTimeout(this.factsTimer); this.factsTimer = null;
    this.stream?.close(); this.stream = null;
    this.clearSymbols(); this.emitFacts(); // a stopped source shows no per-symbol facts (a source that never connected holds its facts until it does)
    if (!silent) this.status('stopped', 'operator-stop', 'alpaca');
  }
  /** Forget every symbol's state: subscriptions, tokens, quote rings, minute aggregates and the per-symbol facts. */
  clearSymbols() {
    this.subs.clear(); this.subTokens.clear(); this.quotes.clear(); this.bbo.clear(); this.minute.clear();
    for (const k of ['sideStats', 'summaryPrints', 'conditionPrints', 'barChecks', 'history', 'refused', 'unconfirmed']) this.facts[k] = {};
    this.facts.symbolLimit = null;
  }
  /** A feed change keeps the subscriptions (the desk re-sends them) but not the previous feed's quotes, aggregates or per-symbol facts. */
  clearFeedState() {
    this.quotes.clear(); this.bbo.clear(); this.minute.clear(); this.loggedBars.clear();
    for (const k of ['sideStats', 'summaryPrints', 'conditionPrints', 'barChecks', 'refused', 'unconfirmed']) this.facts[k] = {};
    this.facts.symbolLimit = null;
  }
  /**
   * Stall watch: no message for stallMs while symbols are subscribed → one REST probe of the latest quote for one symbol;
   * only a REST quote newer than anything the stream gave since it connected by more than the window counts as a stall
   * (a quiet market is not).
   */
  async stallCheck() {
    const s = this.stream; if (!s?.open || !this.subs.size) return;
    const now = this.now(), silent = now - Math.max(s.lastMessageAt || 0, this.facts.stream.connectedAt || 0);
    if (silent < this.stallMs || now - this.probeAt < this.stallMs) return;
    this.probeAt = now;
    const candidates = [...this.subs].filter(s => !this.facts.refused[s]); if (!candidates.length) return; // a refused symbol has no stream quotes by its own state; an unconfirmed one is probed (a session that confirms nothing and sends nothing is a stall)
    const sym = candidates[this.probeIndex++ % candidates.length]; // a different symbol each time
    let latest = null;
    try { const r = await this.api.latestQuotes([sym], this.feed); latest = quoteOf(r?.quotes?.[sym]); } catch { return; } // the probe failing proves nothing
    const base = Math.max(this.quotes.get(sym)?.latest?.time ?? 0, (this.facts.stream.connectedAt || 0) * 1000);
    if (latest && latest.time - base > this.stallMs * 1000 && this.stream === s) {
      this.facts.stream.stalls++; this.noteFacts();
      this.log('[desk] alpaca stream stalled: no message for ' + Math.round(silent / 1000) + ' s while REST shows a newer ' + sym + ' quote; reconnecting');
      this.status('reconnecting', 'stream-stalled', 'no stream message for ' + Math.round(silent / 1000) + ' s while REST shows newer quotes; reconnecting');
      s.close(); this.stream = null; this.scheduleRetry();
    }
  }
  /** Stream data points → desk lines. */
  data(list) {
    const receiveUs = this.now() * 1000;
    this.facts.stream.lastMessageAt = this.now();
    for (const m of list) {
      const sym = String(m.S || '').toUpperCase(); if (!sym || !this.subs.has(sym)) continue;
      const key = 'US:' + sym;
      switch (m.T) {
        case 'q': this.quote(sym, key, m); break;
        case 't': this.trade(sym, key, m, receiveUs); break;
        case 'b': this.bar(sym, key, m); break;
        case 'c': this.correction(sym, key, m, receiveUs); break;
        case 'x': this.cancel(sym, key, m, receiveUs); break;
        default: break; // 'u', 'd', 's', 'l', 'i': not subscribed in this batch
      }
    }
  }
  quote(sym, key, m) {
    const q = quoteOf(m); if (!q) return;
    let ring = this.quotes.get(sym); if (!ring) this.quotes.set(sym, ring = new QuoteRing(4096, this.sideQuoteMaxAgeUs));
    ring.push(q);
    const prev = this.bbo.get(sym) || {};
    if (q.bid !== prev.bid || q.bidSize !== prev.bidSize) this.emit(['BB', key, 'B', q.bid, q.bidSize, 0, 0, q.time, 'U']);
    if (q.ask !== prev.ask || q.askSize !== prev.askSize) this.emit(['BB', key, 'A', q.ask, q.askSize, 0, 0, q.time, 'U']);
    this.bbo.set(sym, q);
  }
  trade(sym, key, m, receiveUs) {
    const time = rfc3339Us(m.t), quote = time == null ? null : this.quoteAt(sym, time);
    const line = tradeLine(key, m, { cb: 'U', receiveUs, quote, maxAgeUs: this.sideQuoteMaxAgeUs });
    if (!line) { this.notCounted(sym, m); return; }
    // A print the stream delivers after a repair already fetched it (same id and same stamp: per-symbol ids can repeat on another day) is that print, not a second one.
    if (this.repaired.get(sym + '|' + line[14]) === line[3]) { const c = this.facts.barChecks[sym] ||= { agreed: 0, disagreed: 0, last: null }; c.lateAfterRepair = (c.lateAfterRepair || 0) + 1; this.noteFacts(); return; }
    this.countSide(sym, line[18]); if (line[0] === 'TC') this.facts.conditionPrints[sym] = (this.facts.conditionPrints[sym] || 0) + 1;
    this.rememberSide(sym, line[14], line[6]);
    this.emit(line); this.noteFacts(); // the per-symbol inference counts (one SCAP per factsDelayMs at most)
    // The bar cross-check: what the desk's own minute holds of the trades this source emitted (volume-updating prints only).
    const agg = this.minuteAgg(sym, line[3]); agg.v += line[5]; agg.n++;
  }
  /** The bar cross-check's record of a minute: { v, n } of the prints emitted and x of the prints the condition rule excluded (ten minutes kept per symbol). */
  minuteAgg(sym, timeUs) {
    const minute = Math.floor(timeUs / 60e6) * 60e6; let per = this.minute.get(sym); if (!per) this.minute.set(sym, per = new Map());
    let agg = per.get(minute); if (!agg) { per.set(minute, agg = { v: 0, n: 0, x: 0 }); if (per.size > 10) { const oldest = Math.min(...per.keys()); per.delete(oldest); } }
    return agg;
  }
  /** The side emitted live for a trade id, so the back-fill's row of the same print carries the same side (planHistory groups by time, price and side). */
  rememberSide(sym, tradeId, side, map = this.liveSides) {
    if (!tradeId) return;
    const k = sym + '|' + tradeId; if (map.has(k)) map.delete(k);
    map.set(k, side);
    if (map.size > this.liveSidesMax) map.delete(map.keys().next().value);
  }
  /** The side the desk holds for a trade id (live first, then back-filled), or undefined. */
  sideOf(sym, tradeId) { const k = sym + '|' + tradeId; return this.liveSides.get(k) ?? this.historySides.get(k); }
  /** The latest quote at or before tUs (null = none; { afterTrade } = only later quotes held). */
  quoteAt(sym, tUs) { const ring = this.quotes.get(sym); if (!ring) return null; return ring.at(tUs); }
  countSide(sym, basis) { const s = this.facts.sideStats[sym] ||= emptyStats(); if (basis === 'at-or-above-ask') s.B++; else if (basis === 'at-or-below-bid') s.S++; else s[basis] = (s[basis] || 0) + 1; }
  /** A print the tape must not count (M, Q, 9: neither price nor volume), or a malformed trade: counted and logged once per symbol and code. */
  notCounted(sym, m) {
    const codes = (Array.isArray(m?.c) ? m.c : []).map(c => String(c).trim()).filter(Boolean), label = codes.length ? codes.join(',') : 'malformed';
    const per = this.facts.summaryPrints[sym] ||= {}; per[label] = (per[label] || 0) + 1;
    const time = rfc3339Us(m?.t); if (time != null) this.minuteAgg(sym, time).x++; // so the bar cross-check can tell an excluded print from one never delivered
    if (!this.loggedSummary.has(sym + '|' + label)) { this.loggedSummary.add(sym + '|' + label); this.log('[desk] alpaca ' + sym + ': print not counted on the tape (condition ' + label + ': ' + (codes.length ? 'updates neither price nor volume per Alpaca\'s bar rules' : 'no usable price, size or time') + '); counted in the source facts'); }
    this.noteFacts();
  }
  /**
   * Minute bar from the stream: cross-checked against the trades this source emitted for that minute (logged when they
   * differ, with the reason the desk can establish — docs/ALPACA_MARKET_DATA_REFERENCE.md §6), then sent as 'MB' (provider
   * minute volume). The desk's own bars are used either way.
   */
  bar(sym, key, m) {
    const b = barOf(m); if (!b) return;
    const agg = this.minute.get(sym)?.get(b.time), check = this.facts.barChecks[sym] ||= { agreed: 0, disagreed: 0, last: null };
    const subUs = this.subAt.get(sym), subscribedInside = subUs != null && subUs >= b.time && subUs < b.time + 60e6;
    if (agg) {
      const same = agg.v === b.volume && agg.n === b.trades;
      if (same) check.agreed++; else {
        const why = barCheckReason(b, agg, subscribedInside);
        check.disagreed++; check.last = { minute: b.time, provider: { volume: b.volume, trades: b.trades }, desk: { volume: agg.v, trades: agg.n, excluded: agg.x }, why };
        if (!this.loggedBars.has(sym + b.time)) { this.loggedBars.add(sym + b.time); if (this.loggedBars.size > 2000) this.loggedBars.clear(); this.log('[desk] alpaca bar check ' + sym + ' ' + new Date(b.time / 1000).toISOString().slice(11, 16) + 'Z: provider volume ' + b.volume + ' / ' + b.trades + ' trades, the desk\'s own prints ' + agg.v + ' / ' + agg.n + ' — ' + why + '; the desk\'s own bars are used'); }
      }
      this.noteFacts();
    }
    this.emit(['MB', key, b.time, b.open, b.high, b.low, b.close, b.volume]);
    // The bar counts prints the stream did not deliver (a whole minute lost has no record at all): the desk fetches that minute back
    // (DeskService.repairShortMinute), also after a subscription inside the minute: a reconnect's seam window starts at the last tape print, after any hole. The merge drops what the tape holds.
    const held = agg ? agg.n : 0, subscribed = agg || (subUs != null && subUs < b.time);
    if (b.trades > held && subscribed) this.emit(['TS', key, b.time, b.trades - held]);
  }
  /**
   * Trade correction → 'TR' naming the original trade (the corrected id is remembered for a later cancel). A correction
   * whose corrected conditions make the print one the tape must not count (M, Q, 9) is a cancel of the original ('TX').
   */
  correction(sym, key, m, receiveUs) {
    const time = rfc3339Us(m.t), price = num(m.cp), size = num(m.cs); if (time == null) return;
    const original = tradeIdOf(m.x, m.oi), corrected = tradeIdOf(m.x, m.ci), target = this.aliases.get(sym + '|' + original) || original;
    if (m.ci != null && corrected !== original) { this.aliases.set(sym + '|' + corrected, target); if (this.aliases.size > 10000) this.aliases.delete(this.aliases.keys().next().value); }
    if (!conditionClass(Array.isArray(m.cc) ? m.cc : [], typeof m.z === 'string' ? m.z : '').volume) { this.emit(['TX', key, 'U', time, target, 'alpaca-corrected-to-summary-print', receiveUs]); return; }
    // The side: the print's live side unless the price changed and a usable quote at the correction's time says otherwise (a correction
    // usually arrives long after the trade, when no quote of that time is held; an empty TR side would mean unknown, not unchanged).
    const known = this.sideOf(sym, target), changed = price > 0 && num(m.op) !== price, inferred = changed ? inferSide(price, this.quoteAt(sym, time), time, this.sideQuoteMaxAgeUs).side : '';
    const side = inferred || known || '';
    if (side) this.rememberSide(sym, target, side, this.liveSides.has(sym + '|' + target) ? this.liveSides : this.historySides);
    this.emit(['TR', key, 'U', time, target, price > 0 ? price : null, Number.isInteger(size) && size > 0 ? size : null, side, 'alpaca-correction', receiveUs]);
  }
  /** Trade cancel (a 'C') or error (a 'E') → 'TX'. */
  cancel(sym, key, m, receiveUs) {
    const time = rfc3339Us(m.t); if (time == null) return;
    const id = tradeIdOf(m.x, m.i);
    this.emit(['TX', key, 'U', time, this.aliases.get(sym + '|' + id) || id, m.a === 'E' ? 'alpaca-error' : 'alpaca-cancel', receiveUs]);
  }
  /** Reference row; the description names the feed, so the recording (REF is recorded under the market's key) says which feed its prints come from. */
  refRow(sym) { return ['US', sym, sym + ' (Alpaca ' + this.feed + ')', sym, 'Stock', '', '', 'USD', 1, '', '', null, 'false', 'US', sym, 1, 1, '', '', null, null, null]; }
  /** Source command interface (the objects the Rithmic bridge accepts; docs/ADAPTERS.md §2). */
  send(c) {
    if (!this.wanted) return false;
    const ack = (ok, error = '') => this.emit(['ACK', c.id || 0, c.op, ok, error]);
    const sym = String(c.sym || '').toUpperCase(), key = 'US:' + sym;
    switch (c.op) {
      case 'sub': {
        if (c.ex !== 'US' || !SYMBOL.test(sym)) { ack(false, 'US stocks and ETFs only (exchange US)'); return true; }
        if (!this.subs.has(sym)) this.subAt.set(sym, this.now() * 1000);
        this.subs.add(sym); delete this.facts.refused[sym];
        this.emit(['REF', c.id || 0, 0, this.refRow(sym)]);
        this.emit(['INC', c.id || 0, key, 0, [[null, 'None', null, 'None', 0.01, 2]]]); // Reg NMS minimum increment; sub-penny prints are placed on the cent grid by the market
        if (!this.stream?.open) { ack(true); this.noteFacts(); return true; } // subscribed when the stream is back (the desk re-sends on 'resubscribed')
        const token = {}; this.subTokens.set(sym, token); // this subscription's retry chain (an unsub + re-sub starts a new one; the old chain stops)
        const attempt = (stream, tries) => void stream.subscribe(sym).then(r => {
          if (!this.wanted) return; // resolved by the stop's close: the source is stopped, the desk already marked its markets waiting
          if (!this.subs.has(sym) || this.subTokens.get(sym) !== token) { if (r.ok && !this.subs.has(sym) && stream === this.stream && stream.open && !stream.queue.some(q => q.sym === sym) && stream.inFlight?.sym !== sym) void stream.unsubscribe(sym); if (!this.subs.has(sym)) ack(false, 'unwatched'); return; } // unwatched meanwhile with no unsubscribe queued: undo the server-side subscription
          if (r.ok) { this.subAt.set(sym, this.now() * 1000); if (this.facts.unconfirmed[sym]) { delete this.facts.unconfirmed[sym]; this.emit(['SE', key, 'market-data', 'subscription confirmed by the stream on a later attempt', 0]); } ack(true); this.noteFacts(); return; } // subAt: when the stream confirmed (each time, so a reconnect's minute is worded as a subscription, not a gap)
          if (!r.code) { // no answer, or the stream closed meanwhile: not a refusal
            if (stream === this.stream && stream.open && tries < this.subscribeRetries) { attempt(stream, tries + 1); return; } // the same session, again (bounded)
            if (!this.loggedUnanswered.has(sym)) { this.loggedUnanswered.add(sym); this.log('[desk] alpaca ' + sym + ': subscription ' + r.message + ' (' + tries + ' attempt' + (tries === 1 ? '' : 's') + '); subscribed again when the stream is back'); }
            if (stream === this.stream && stream.open) { // a healthy session that never confirmed this symbol: say so on the market and keep trying
              const attempts = (this.facts.unconfirmed[sym]?.attempts || 0) + tries;
              this.facts.unconfirmed[sym] = { attempts, at: this.now(), message: r.message };
              this.emit(['SE', key, 'market-data', 'subscription not confirmed by the Alpaca stream after ' + attempts + ' attempt' + (attempts === 1 ? '' : 's') + ' (' + r.message + '); retried about every ' + Math.round((this.unconfirmedRetryMs + this.subscribeRetries * this.answerTimeoutMs) / 1000) + ' s', 0]);
              // Later: subscribe again (an already-confirmed symbol resolves at once, clearing the message above); the timer belongs to this chain and removes itself.
              const timer = setTimeout(() => { this.timers = this.timers.filter(t => t !== timer); if (this.subs.has(sym) && this.subTokens.get(sym) === token && stream === this.stream && stream.open) attempt(stream, 1); }, this.unconfirmedRetryMs);
              this.timers.push(timer);
            }
            ack(true); this.noteFacts(); return;
          }
          delete this.facts.unconfirmed[sym]; // a refusal is the answer (the desk's market keeps 'subscribed' when this comes on a later retry: stated limit, the SE names the refusal)
          const limit = FEEDS[this.feed].symbolLimit, text = r.code === 405 ? 'symbol limit exceeded (Alpaca ' + FEEDS[this.feed].plan + ' plan' + (limit ? ': ' + limit + ' symbols' : '') + '): not subscribed' : r.code === 409 ? 'not in the Alpaca plan (insufficient subscription)' : r.code === 400 ? 'Alpaca refused the symbol (invalid syntax)' : 'not subscribed: ' + r.message;
          this.facts.refused[sym] = { code: r.code, message: r.message, at: this.now() };
          if (r.code === 405) { this.facts.symbolLimit = { code: 405, limit, feed: this.feed, keys: Object.keys(this.facts.refused).filter(k => this.facts.refused[k].code === 405), at: this.now(), message: r.message }; this.log('[desk] alpaca ' + text + ' — ' + sym); }
          ack(false, text); this.emit(['SE', key, 'market-data', text, r.code || null]); this.noteFacts();
        });
        attempt(this.stream, 1);
        return true;
      }
      case 'unsub':
        this.subs.delete(sym); this.subAt.delete(sym); this.quotes.delete(sym); this.bbo.delete(sym); this.minute.delete(sym);
        for (const k of ['sideStats', 'summaryPrints', 'conditionPrints', 'barChecks', 'history', 'refused', 'unconfirmed']) delete this.facts[k][sym];
        for (const k of Object.keys(this.facts.history)) if (k.startsWith(sym + ' #')) delete this.facts.history[k];
        this.subTokens.delete(sym);
        if (this.stream?.open) void this.stream.unsubscribe(sym);
        ack(true); this.noteFacts(); return true;
      case 'trades': ack(true); void this.history(c, key, sym); return true;
      case 'bars': ack(true); void this.bars(c, key, sym); return true;
      case 'ref': ack(true); this.emit(['REF', c.id, 0, this.refRow(sym)]); return true;
      case 'exchanges': ack(true); this.emit(['EX', c.id, 0, ['US']]); return true;
      default: ack(false, 'unsupported-on-alpaca'); return true;
    }
  }
  /**
   * Trade back-fill (the desk's 'trades' request on every subscription and reconnect): GET /v2/stocks/trades from start
   * to end — never later than now (no future data) — paged. For each page of trades the quotes of that page's window
   * (first trade − sideQuoteMaxAge … last trade; at most historyQuotePages pages, then discarded) give the side by the
   * same quote rule; a print whose live side this source emitted (same trade id) keeps that side, so the merge matches it.
   * Rows after the end are dropped. Ends with HTE 0, HTE 7 for an empty window, or HTE 1 on a failure (the desk marks
   * the history failed); a stop or a feed change aborts it (HTE 1).
   */
  async history(c, key, sym) {
    const nowUs = this.now() * 1000, endUs = Math.min(nowUs, (c.end > 0 ? c.end : Infinity) * 1e6 - (c.repair ? 1 : 0)), startUs = Math.max(0, (c.start || 0) * 1e6), gen = this.restGen, began = this.now(); // a repair's end is the next minute's first microsecond, not part of the window
    const running = c.repair ? null : this.facts.history[sym]; if (running?.result === 'loading') { for (const k of Object.keys(this.facts.history)) if (k.startsWith(sym + ' #')) delete this.facts.history[k]; this.facts.history[sym + ' #' + running.request] = running; } // a reconnect back-fill while the session one still runs: both stay visible (one archived entry per symbol)
    const h = this.facts.history[c.repair ? sym + ' #short-minute' : sym] = { request: c.id, rows: 0, pages: 0, quotePages: 0, quotes: 0, quoteWindowsCut: 0, sideInferred: 0, sideFromLive: 0, sideUnknown: 0, notCounted: 0, droppedAfterEnd: 0, startUs, endUs, result: 'loading' };
    // A stop, a feed change or an unsubscribe aborts; a stream reconnect does not (the REST back-fill does not depend on the stream). An
    // aborted window reads failed, and the desk asks for it once more from the session start on the next reconnect (DeskService.subscribe,
    // one refill per session). The desk abandons a request after 300 s: past the source's own deadline the rows fetched so far are
    // ended as failed rather than fetched for nothing.
    const alive = () => this.wanted && gen === this.restGen && this.subs.has(sym);
    const live = (deadline = true) => { if (!this.wanted || gen !== this.restGen || !this.subs.has(sym)) throw Error('stopped'); if ((deadline || c.repair) && this.now() - began > (c.repair ? Math.min(REPAIR_DEADLINE_MS, this.historyDeadlineMs) : this.historyDeadlineMs)) throw Error('deadline ' + Math.round((c.repair ? Math.min(REPAIR_DEADLINE_MS, this.historyDeadlineMs) : this.historyDeadlineMs) / 1000) + ' s'); }; // the deadline is checked before a request, never after a fetched page (its rows are always emitted), except a repair, whose rows stop at its own limit
    try {
      if (!(endUs > startUs)) { h.result = 'empty'; this.emit(['HTE', c.id, key, RP.empty]); this.noteFacts(); return; }
      const ring = new QuoteRing(Infinity);
      let token = null;
      do {
        live();
        const r = await this.api.trades(sym, startUs, endUs, this.feed, token, this.historyPageLimit, alive); h.pages++;
        live(false);
        const rows = (r?.trades?.[sym] || []).map(row => ({ row, t: rfc3339Us(row?.t) })).filter(x => x.t != null);
        if (rows.length) { // the quotes of this page's window, then discarded
          ring.clear();
          const qStart = Math.max(0, rows[0].t - this.sideQuoteMaxAgeUs), qEnd = Math.min(endUs, rows[rows.length - 1].t); // the look-back may reach before the window start (past quotes, not future data)
          let qToken = null, qPages = 0;
          do { const q = await this.api.quotes(sym, qStart, qEnd, this.feed, qToken, this.historyPageLimit, alive); qPages++; h.quotePages++; live(false); for (const qr of q?.quotes?.[sym] || []) { const qq = quoteOf(qr); if (qq) { ring.push(qq); h.quotes++; } } qToken = q?.next_page_token || null; } while (qToken && qPages < this.historyQuotePages);
          if (qToken) h.quoteWindowsCut++;
          const lastQuoteUs = qToken ? (ring.latest?.time ?? -1) : Infinity; // the quote pages stopped: no quote is known for later trades of this page
          for (const { row, t } of rows) {
            if (t > endUs) { h.droppedAfterEnd++; continue; }
            const rowId = tradeIdOf(row.x, row.i), tradeId = this.aliases.get(sym + '|' + rowId) || rowId; // a row returned under a corrected id names the original print the tape holds
            const known = this.sideOf(sym, tradeId); // live first, then an earlier back-fill of the same print
            let quote = known == null ? ring.at(t) : null;
            if (quote && !quote.afterTrade && t > lastQuoteUs) quote = null;
            const line = tradeLine(key, row, { cb: 'H', receiveUs: t, requestId: c.id, quote, maxAgeUs: this.sideQuoteMaxAgeUs, side: known == null ? null : known, tradeId });
            if (!line) { h.notCounted++; continue; }
            if (known != null) h.sideFromLive++; else if (line[6]) h.sideInferred++; else h.sideUnknown++;
            if (known == null) this.rememberSide(sym, line[14], line[6], this.historySides); // a later correction of this recovered print keeps its side
            if (c.repair) { const k = sym + '|' + line[14]; this.repaired.delete(k); this.repaired.set(k, t); if (this.repaired.size > 20000) this.repaired.delete(this.repaired.keys().next().value); }
            h.rows++; this.emit(line);
          }
        }
        token = r?.next_page_token || null;
      } while (token);
      h.result = h.rows ? 'ok' : 'empty'; this.emit(['HTE', c.id, key, h.rows ? RP.ok : RP.empty]);
    } catch (e) {
      h.result = 'failed: ' + String(e.message || e); this.emit(['HTE', c.id, key, c.repair ? RP.empty : RP.failed]); // a failed repair of one minute does not mark the market's history failed: the log and the facts say so
      if (e.message !== 'stopped') this.log('[desk] alpaca ' + sym + ' back-fill failed after ' + h.rows + ' rows (' + h.pages + ' trade pages): ' + String(e.message || e));
      if (e.message === 'keys-rejected') { this.status('stopped', 'keys-rejected', 'Alpaca refused the saved keys on a REST request — run TradeDesk.cmd alpaca-keys'); void this.stop(true); }
    } finally { this.noteFacts(); }
  }
  /** History bars (minute or daily) → BAR rows (fields as the Rithmic bridge: volume, trades, no aggressor volume, VWAP) and BARE (0, or 1 on a failure or a stop). */
  async bars(c, key, sym) {
    const gen = this.restGen;
    try {
      const daily = c.type === 'daily', nowUs = this.now() * 1000, endUs = Math.min(nowUs, (c.end > 0 ? c.end : Infinity) * 1e6), startUs = (c.start > 0 ? c.start : endUs / 1e6 - 5 * 86400) * 1e6;
      const step = daily ? 86400e6 : 60e6;
      let token = null;
      do {
        if (!this.wanted || gen !== this.restGen) throw Error('stopped');
        const r = await this.api.bars(sym, daily ? '1Day' : '1Min', startUs, endUs, this.feed, token, this.historyPageLimit, () => this.wanted && gen === this.restGen);
        if (!this.wanted || gen !== this.restGen) throw Error('stopped');
        for (const row of r?.bars?.[sym] || []) { const b = barOf(row); if (!b || b.time > endUs) continue; this.emit(['BAR', c.id, key, daily ? 'daily' : 'minute', b.time, b.time + step, b.open, b.high, b.low, b.close, b.volume, b.trades, -1, -1, b.vwap, null, '', null]); }
        token = r?.next_page_token || null;
      } while (token);
      this.emit(['BARE', c.id, key, RP.ok]);
    } catch { this.emit(['BARE', c.id, key, RP.failed]); }
  }
}
/**
 * Why a provider minute bar and the desk's own prints of that minute differ, as far as the desk can tell: `b` the bar
 * ({ volume, trades }), `agg` the minute's record ({ v, n } emitted, x excluded by the condition rule). Nothing on the desk
 * drops a delivered print silently (an excluded one is counted in x), so prints the bar counts beyond the delivered and
 * the excluded ones were never delivered by the stream — on November 2, 2026 the opening minute was short 73 prints on
 * SPCX and 23 on SPY while delivery lagged the source stamps by up to four seconds (docs/ALPACA_MARKET_DATA_REFERENCE.md §6).
 */
export function barCheckReason(b, agg, subscribedInside = false) {
  const short = b.trades - agg.n, shortV = b.volume - agg.v, excluded = agg.x || 0, n = (k, w) => k + ' ' + w + (k === 1 ? '' : 's'), was = k => (k === 1 ? 'was' : 'were');
  if (short > 0 && subscribedInside) return 'the desk subscribed to the stream inside this minute, so ' + n(short, 'print') + ' / ' + n(shortV, 'share') + ' before that were not streamed (the desk fetches them)' + (excluded ? '; ' + n(excluded, 'print') + ' excluded by the condition rule' : '');
  if (short > 0 && !excluded) return n(short, 'print') + ' / ' + n(shortV, 'share') + ' were not delivered by the live stream (none excluded by the condition rule): a delivery gap while the stream ran late; the desk fetches that minute back';
  if (short > 0) return 'the provider\'s bar counts ' + n(short, 'print') + ' / ' + n(shortV, 'share') + ' more; ' + n(excluded, 'print') + ' of the minute ' + was(excluded) + ' excluded by the condition rule' + (short > excluded ? ' and at least ' + n(short - excluded, 'print') + ' ' + was(short - excluded) + ' not delivered by the stream' : '');
  return 'the desk holds ' + (short < 0 ? n(-short, 'print') + ' more' : 'the same prints') + ' and ' + (shortV < 0 ? n(-shortV, 'share') + ' more' : shortV > 0 ? n(shortV, 'share') + ' fewer' : 'the same shares') + ' than the provider\'s bar' + (excluded ? ' (' + n(excluded, 'print') + ' excluded by the condition rule)' : '');
}
export const SIDE_RULE_TEXT = 'inferred by the quote rule from the latest quote at or before the trade: at or above the ask = buy, at or below the bid = sell, inside the spread = unknown (no exchange-stated side on the US consolidated tape)';
function planFacts(feed) { const f = FEEDS[feed]; return { name: f.plan, feed, coverage: f.coverage, symbolLimit: f.symbolLimit, restPerMinute: f.perMinute, realtime: f.realtime, delayed: f.delayed }; }

/** The adapter declaration (docs/ADAPTERS.md §1): the desk registers it as a built-in source beside Rithmic, Schwab and the simulator. */
export function alpacaAdapter(options = {}) {
  return Object.freeze({
    api: 1, id: 'alpaca', version: '0.1.0', label: 'Stocks / ETFs trades (Alpaca)',
    capabilities: Object.fromEntries(Object.entries(ALPACA_EQUITY).map(([k, v]) => [k, [v[0], v[1]]])),
    exchanges: ['US'], example: { ex: 'US', sym: 'SPY' },
    latePrints: true, connectOnWatch: false,
    create: (extra = {}) => new AlpacaSource({ ...options, ...extra }),
  });
}

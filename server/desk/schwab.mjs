// Schwab inside TradeDesk: its own OAuth token (Windows Credential Manager target
// com.tradedesk.local.schwab/oauth_token — the same entry the project's Python engine uses),
// automatic access-token renewal, market-data REST (quotes, minute/daily history, option
// chains, instrument search) and the streamer (level-1 quotes and one-minute bars). Market
// data only: no account, order or trading endpoint is called (userPreference supplies the
// streamer address and ids, nothing else).
//
// Schwab rules this follows: access tokens last 30 minutes and are renewed with the refresh
// token; the refresh token lasts 7 days, after which Kevin logs in again (TradeDesk.cmd
// schwab-login); about 120 market-data requests per minute.

import { createHash } from 'node:crypto';
import { sessionStart } from '../../src/core/session.mjs';

export const SCHWAB_TARGET = 'com.tradedesk.local.schwab/oauth_token';
export const SCHWAB_URLS = Object.freeze({ token: 'https://api.schwabapi.com/v1/oauth/token', authorize: 'https://api.schwabapi.com/v1/oauth/authorize', api: 'https://api.schwabapi.com' });
export const REFRESH_DAYS = 7;
const DAY = 86400e3;

// ---- token bundle (format shared with engine/schwab_oauth.py) ---------------------------------
/** Python json.dumps(sort_keys=True, separators=(',',':')) of a flat string dict (ensure_ascii). */
export function pyJson(obj) {
  const esc = s => JSON.stringify(s).replace(/[\u007f-￿]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
  return '{' + Object.keys(obj).sort().map(k => esc(k) + ':' + esc(obj[k])).join(',') + '}';
}
export const configHash = config => createHash('sha256').update(pyJson(config)).digest('hex');
export const isoUtc = ms => new Date(ms).toISOString().replace('Z', '+00:00');

export function validateConfig(config) {
  if (!config || typeof config !== 'object' || Object.keys(config).sort().join() !== 'client_id,client_secret,redirect_uri,scopes' || Object.values(config).some(v => typeof v !== 'string')) throw Error('invalid-client-config');
  if (!config.client_id || /[\s:]/.test(config.client_id)) throw Error('invalid-client-id');
  if (!config.client_secret.trim() || /[\x00-\x1f\x7f]/.test(config.client_secret)) throw Error('invalid-client-secret');
  let u; try { u = new URL(config.redirect_uri); } catch { throw Error('invalid-redirect'); }
  if (u.protocol !== 'https:' || u.hostname !== '127.0.0.1' || u.username || u.password || u.search || u.hash || u.port === '0') throw Error('registered-https-loopback-redirect-required');
  return config;
}
/** Token response → stored bundle fields (mirrors engine/schwab_oauth.normalized_token). */
export function normaliseToken(response, nowMs, previous = null) {
  const access = response?.access_token, refresh = response?.refresh_token ?? previous?.refresh_token, duration = response?.expires_in;
  if (![access, refresh].every(v => typeof v === 'string' && v && !/\s/.test(v))) throw Error('invalid-token-response');
  if (String(response.token_type || '').toLowerCase() !== 'bearer' || typeof duration !== 'number' || !(duration > 60 && duration <= 86400)) throw Error('invalid-token-response');
  const scope = response.scope ?? null;
  if (scope !== null && typeof scope !== 'string') throw Error('invalid-token-response');
  const newRefresh = !previous || refresh !== previous.refresh_token;
  return { access_token: access, refresh_token: refresh, expires_at: isoUtc(nowMs + duration * 1000), received_at: isoUtc(nowMs), scope,
    refresh_expiry: 'unknown; provider refusal requires user reauthorization', refresh_issued_at: newRefresh ? isoUtc(nowMs) : (previous.refresh_issued_at ?? null) };
}
export function bundle(config, token) {
  const out = { ...token, client_config_sha256: configHash(config), client_config: config };
  const text = JSON.stringify(out);
  if (Buffer.byteLength(text) > 2560) throw Error('Windows-credential-size-refused');
  return text;
}
export function parseBundle(text) {
  if (!text) return null;
  const t = JSON.parse(text);
  validateConfig(t.client_config);
  if (t.client_config_sha256 !== configHash(t.client_config)) throw Error('owned-client-token-binding-mismatch');
  if (typeof t.access_token !== 'string' || !t.access_token || !Number.isFinite(Date.parse(t.expires_at))) throw Error('owned-credential-invalid');
  return t;
}
/**
 * 'login-needed' when there is no token or the refresh token is known to be past 7 days;
 * 'expiring' within a day of that; otherwise 'ok'. Bundles written before TradeDesk tracked
 * the refresh issue time only prove an upper bound (received_at), so they count as unknown.
 */
export function loginState(token, now = Date.now()) {
  if (!token) return 'login-needed';
  const issued = Date.parse(token.refresh_issued_at || ''), lastSeen = Date.parse(token.received_at || '');
  if (Number.isFinite(issued)) { const left = issued + REFRESH_DAYS * DAY - now; return left <= 0 ? 'login-needed' : left < DAY ? 'expiring' : 'ok'; }
  if (Number.isFinite(lastSeen) && now - lastSeen > REFRESH_DAYS * DAY) return 'login-needed';
  return 'ok';
}

async function tokenPost(fetchImpl, urls, config, form) {
  const res = await fetchImpl(urls.token, { method: 'POST', redirect: 'error', body: new URLSearchParams(form).toString(),
    headers: { Authorization: 'Basic ' + Buffer.from(config.client_id + ':' + config.client_secret).toString('base64'), 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' } });
  if (res.status === 400 || res.status === 401) throw Error('token-refused');
  if (!res.ok) throw Error('token-http-' + res.status);
  return res.json();
}
/** Authorization-code exchange for the login script. */
export async function exchangeCode(config, code, { fetch: fetchImpl = globalThis.fetch, urls = SCHWAB_URLS, now = Date.now() } = {}) {
  validateConfig(config);
  return normaliseToken(await tokenPost(fetchImpl, urls, config, { grant_type: 'authorization_code', code, redirect_uri: config.redirect_uri }), now);
}
export function authorizationUrl(config, state) {
  const q = new URLSearchParams({ response_type: 'code', client_id: config.client_id, redirect_uri: config.redirect_uri, state });
  if (config.scopes) q.set('scope', config.scopes);
  return SCHWAB_URLS.authorize + '?' + q;
}
/** Returned browser address → authorization code (state and callback address checked). */
export function callbackCode(returned, redirectUri, state) {
  let a, e; try { a = new URL(returned.trim()); e = new URL(redirectUri); } catch { throw Error('invalid-callback'); }
  if (a.protocol !== e.protocol || a.host !== e.host || (a.pathname || '/') !== (e.pathname || '/')) throw Error('callback-mismatch');
  if (a.searchParams.get('error') || a.searchParams.getAll('code').length !== 1 || !a.searchParams.get('code')) throw Error('callback-refused');
  if (a.searchParams.get('state') !== state) throw Error('state-mismatch');
  return a.searchParams.get('code');
}

export class SchwabAuth {
  constructor({ store, fetch: fetchImpl = globalThis.fetch, urls = SCHWAB_URLS, now = () => Date.now() }) {
    this.store = store; this.fetch = fetchImpl; this.urls = urls; this.now = now; this.token = null; this.renewing = null; this.error = null;
  }
  async load() {
    try { this.token = parseBundle(await this.store.read(SCHWAB_TARGET)); this.error = null; }
    catch (e) { this.token = null; this.error = String(e.message || e); }
    return this.state();
  }
  state() { return this.error && !this.token ? 'login-needed' : loginState(this.token, this.now()); }
  expiresAt() { return this.token ? Date.parse(this.token.expires_at) : null; }
  async accessToken() {
    if (!this.token) await this.load();
    if (!this.token) throw Error('login-needed');
    if (Date.parse(this.token.expires_at) - this.now() < 120e3) await this.renew();
    return this.token.access_token;
  }
  /** Renew the access token (single flight); the refresh token's 7-day life is not extended. */
  renew() {
    if (this.renewing) return this.renewing;
    this.renewing = (async () => {
      try {
        const previous = this.token || parseBundle(await this.store.read(SCHWAB_TARGET));
        if (!previous) throw Error('login-needed');
        const response = await tokenPost(this.fetch, this.urls, previous.client_config, { grant_type: 'refresh_token', refresh_token: previous.refresh_token });
        const token = normaliseToken(response, this.now(), previous);
        await this.store.write(SCHWAB_TARGET, bundle(previous.client_config, token));
        this.token = { ...token, client_config: previous.client_config, client_config_sha256: previous.client_config_sha256 }; this.error = null;
        return this.token;
      } catch (e) {
        if (e.message === 'token-refused' || e.message === 'login-needed') { this.token = null; this.error = 'login-needed'; throw Error('login-needed'); }
        throw e;
      } finally { this.renewing = null; }
    })();
    return this.renewing;
  }
}

// ---- REST -----------------------------------------------------------------------------------
export class SchwabApi {
  constructor(auth, { fetch: fetchImpl = globalThis.fetch, urls = SCHWAB_URLS, maxPerMinute = 110, now = () => Date.now() } = {}) {
    this.auth = auth; this.fetch = fetchImpl; this.urls = urls; this.max = maxPerMinute; this.now = now; this.sent = [];
  }
  async slot() {
    for (;;) {
      const t = this.now(); while (this.sent.length && t - this.sent[0] > 60e3) this.sent.shift();
      if (this.sent.length < this.max) { this.sent.push(t); return; }
      await new Promise(r => setTimeout(r, 60e3 - (t - this.sent[0]) + 5));
    }
  }
  async get(path, params = {}, retried = false) {
    await this.slot();
    const token = await this.auth.accessToken();
    const url = this.urls.api + path + (Object.keys(params).length ? '?' + new URLSearchParams(params) : '');
    const res = await this.fetch(url, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' }, redirect: 'error' });
    if (res.status === 401 && !retried) { await this.auth.renew(); return this.get(path, params, true); }
    if (res.status === 429) throw Error('throttle');
    if (!res.ok) throw Error('http-' + res.status);
    return res.json();
  }
  quotes(symbols) { return this.get('/marketdata/v1/quotes', { symbols: symbols.join(','), fields: 'quote,reference' }); }
  history(symbol, type, startMs, endMs) {
    return type === 'daily'
      ? this.get('/marketdata/v1/pricehistory', { symbol, periodType: 'year', frequencyType: 'daily', frequency: 1, startDate: startMs, endDate: endMs })
      : this.get('/marketdata/v1/pricehistory', { symbol, periodType: 'day', frequencyType: 'minute', frequency: 1, startDate: startMs, endDate: endMs, needExtendedHoursData: 'true' });
  }
  /** Option chain: 80 strikes around the price, expirations within 45 days (TTD-V2's capture window). */
  chain(symbol, nowMs = this.now()) {
    const day = nyDate(nowMs), to = nyDate(nowMs + 45 * DAY);
    return this.get('/marketdata/v1/chains', { symbol, strikeCount: 80, fromDate: day, toDate: to, includeUnderlyingQuote: 'true' });
  }
  userPreference() { return this.get('/trader/v1/userPreference'); }
  search(text) { return this.get('/marketdata/v1/instruments', { symbol: text, projection: /^[A-Z.\-]{1,10}$/.test(text) ? 'symbol-regex' : 'desc-regex' }); }
}
export function nyDate(ms) { return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms)); }

/** Schwab chain JSON → { underlying, spot, last, capturedAt, contracts[] } (contract fields as the V2 capture stores them). */
export function normaliseChain(payload, symbol, receivedMs) {
  if (!payload || typeof payload !== 'object' || String(payload.symbol || '').toUpperCase() !== symbol) throw Error('chain-symbol-mismatch');
  const spot = Number(payload.underlyingPrice);
  if (!(spot > 0)) throw Error('chain-without-underlying-price');
  const contracts = [];
  for (const [map, side] of [['callExpDateMap', 'CALL'], ['putExpDateMap', 'PUT']]) {
    for (const [expKey, strikes] of Object.entries(payload[map] || {})) {
      const exp = expKey.split(':')[0];
      for (const [strikeKey, list] of Object.entries(strikes || {})) for (const c of [].concat(list)) {
        if (!c || typeof c !== 'object') continue;
        const num = v => v == null || v === 'NaN' || !Number.isFinite(Number(v)) ? null : Number(v);
        contracts.push({ symbol: String(c.symbol || ''), expiration_date: exp, put_call: c.putCall || side, strike: num(c.strikePrice ?? strikeKey), multiplier: num(c.multiplier),
          delta: num(c.delta), gamma: num(c.gamma), theta: num(c.theta), vega: num(c.vega), rho: num(c.rho), open_interest: Number.isInteger(c.openInterest) ? c.openInterest : null,
          days_to_expiration: Number.isInteger(c.daysToExpiration) ? c.daysToExpiration : null, bid: num(c.bid), ask: num(c.ask), last: num(c.last),
          // Read-only additions for option profiles (docs/OPTIONS.md): session volume, IV as a decimal (Schwab sends percent; ≤ 0 / −999 = none), settlement style, non-standard flag
          // (schema names totalVolume, volatility, settlementType, isNonStandard — docs/SCHWAB_TRADER_API_REFERENCE.md; not yet checked against a live chain response).
          volume: Number.isInteger(c.totalVolume) && c.totalVolume >= 0 ? c.totalVolume : null, iv: num(c.volatility) > 0 ? num(c.volatility) / 100 : null,
          settlement_type: c.settlementType === 'A' ? 'A' : 'P', non_standard: c.isNonStandard === true || c.nonStandard === true });
      }
    }
  }
  return { underlying: symbol, spot, last: Number(payload.underlying?.last) || null, capturedAt: receivedMs, realtime: payload.isChainRealtime ?? null, delayed: payload.isDelayed ?? null, contracts };
}

// ---- streamer ---------------------------------------------------------------------------------
export const EQUITY_QUOTE_FIELDS = '0,1,2,3,4,5,8,34,35';
export const EQUITY_CHART_FIELDS = '0,1,2,3,4,5,6,7,8';
/** LEVELONE_FUTURES_OPTIONS fields read (docs/SCHWAB_TRADER_API_REFERENCE.md §11.11; Schwab sends no Greeks for futures options). */
export const FUTURES_OPTION_FIELDS = '0,1,2,3,4,5,8,10,11,14,18,19,22,23,24,25,26,27,28,29';
const numOrNull = v => v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v);
/**
 * One LEVELONE_FUTURES_OPTIONS record (a Change delivery: only changed fields) → the fields it carries,
 * named. Unsent fields are left out so a caller can merge records into its per-symbol cache.
 */
export function futuresOptionFields(r) {
  const out = { key: String(r.key || '').toUpperCase() };
  const map = { 1: 'bid', 2: 'ask', 3: 'last', 4: 'bidSize', 5: 'askSize', 8: 'volume', 10: 'quoteTime', 11: 'tradeTime', 14: 'close', 18: 'oi', 19: 'mark', 22: 'multiplier', 23: 'settle', 25: 'strike', 26: 'expiryMs' };
  for (const [f, name] of Object.entries(map)) if (f in r) { const v = numOrNull(r[f]); if (v != null) out[name] = v; }
  if ('24' in r && r['24']) out.underlying = String(r['24']).toUpperCase();
  if ('27' in r && r['27']) out.style = String(r['27']);
  if ('28' in r && r['28']) { const c = String(r['28']).toUpperCase()[0]; if (c === 'C' || c === 'P') out.putCall = c === 'C' ? 'CALL' : 'PUT'; }
  if ('29' in r && r['29']) out.status = String(r['29']);
  if (typeof r.delayed === 'boolean') out.delayed = r.delayed;
  if (r.assetMainType) out.assetMainType = String(r.assetMainType);
  if ('oi' in out) out.oi = Math.round(out.oi); // field 18 is typed double
  if ('volume' in out) out.volume = Math.round(out.volume);
  return out;
}

export class SchwabStream {
  constructor({ api, auth, WebSocketImpl = globalThis.WebSocket, onData = () => {}, onClose = () => {} }) {
    this.api = api; this.auth = auth; this.WS = WebSocketImpl; this.onData = onData; this.onClose = onClose;
    this.ws = null; this.info = null; this.requestId = 1; this.subs = new Map(); this.open = false;
  }
  async connect() {
    const pref = await this.api.userPreference();
    const info = Array.isArray(pref?.streamerInfo) ? pref.streamerInfo[0] : pref?.streamerInfo;
    if (!info?.streamerSocketUrl || !info.schwabClientCustomerId) throw Error('streamer-info-unavailable');
    this.info = info;
    const token = await this.auth.accessToken();
    const ws = new this.WS(info.streamerSocketUrl); this.ws = ws;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => { reject(Error('streamer-login-timeout')); try { ws.close(); } catch { /* closing */ } }, 15000);
      ws.onopen = () => this.send('ADMIN', 'LOGIN', { Authorization: token, SchwabClientChannel: info.schwabClientChannel, SchwabClientFunctionId: info.schwabClientFunctionId });
      ws.onerror = () => { clearTimeout(timer); reject(Error('streamer-connect-failed')); };
      ws.onclose = () => { clearTimeout(timer); if (!this.open) reject(Error('streamer-closed')); else { this.open = false; this.onClose(); } };
      ws.onmessage = event => {
        let m; try { m = JSON.parse(typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')); } catch { return; }
        for (const r of m.response || []) {
          if (r.command === 'LOGIN' && !this.open) {
            clearTimeout(timer);
            const code = r.content?.code;
            if (code === 0 || code == null) { this.open = true; resolve(); for (const [service, s] of this.subs) this.send(service, 'ADD', { keys: [...s.keys].join(','), fields: s.fields }); }
            else reject(Error(code === 3 || code === 30 ? 'streamer-login-denied' : 'streamer-login-refused-' + code));
          } else if (r.command === 'LOGOUT' || (r.service === 'ADMIN' && r.content?.code === 12)) { try { ws.close(); } catch { /* closing */ } }
        }
        for (const block of m.data || []) this.onData(block.service, Number(block.timestamp) || Date.now(), block.content || []);
      };
    });
  }
  send(service, command, parameters) {
    const i = this.info;
    this.ws?.send(JSON.stringify({ requests: [{ service, command, requestid: String(this.requestId++), SchwabClientCustomerId: i.schwabClientCustomerId, SchwabClientCorrelId: i.schwabClientCorrelId, parameters }] }));
  }
  subscribe(service, key, fields) {
    let s = this.subs.get(service); if (!s) this.subs.set(service, s = { keys: new Set(), fields });
    s.keys.add(key); if (this.open) this.send(service, 'ADD', { keys: key, fields });
  }
  /** Several keys in one ADD request (futures options: up to a few hundred symbols). */
  subscribeMany(service, keys, fields) {
    if (!keys.length) return;
    let s = this.subs.get(service); if (!s) this.subs.set(service, s = { keys: new Set(), fields });
    for (const k of keys) s.keys.add(k); if (this.open) this.send(service, 'ADD', { keys: keys.join(','), fields });
  }
  unsubscribe(service, key) { this.subs.get(service)?.keys.delete(key); if (this.open) this.send(service, 'UNSUBS', { keys: key }); }
  unsubscribeMany(service, keys) { if (!keys.length) return; const s = this.subs.get(service); for (const k of keys) s?.keys.delete(k); if (this.open) this.send(service, 'UNSUBS', { keys: keys.join(',') }); }
  close() { const ws = this.ws; this.ws = null; this.open = false; if (ws) { try { this.info && ws.readyState === 1 && this.send('ADMIN', 'LOGOUT', {}); } catch { /* closing */ } try { ws.close(); } catch { /* closing */ } } }
}

// ---- desk source ------------------------------------------------------------------------------
const SYMBOL = /^[A-Z$/][A-Z0-9.\-]{0,11}$/;

/**
 * Equities/ETFs (exchange "US") from Schwab, speaking the same line protocol as the Rithmic
 * bridge: 'BB' best bid/offer, 'LP' last price (level 1: no trade size or aggressor), 'TV' day
 * volume, 'MB' one-minute bars, plus history bars, search and reference rows. Streams when
 * the streamer is available, otherwise polls quotes (every 2 s).
 */
export class SchwabSource {
  constructor({ store, fetch: fetchImpl, WebSocketImpl, urls = SCHWAB_URLS, pollMs = 2000, minutePollMs = 60000, now = () => Date.now(), retryDelays = [5, 10, 30, 60] }) {
    this.auth = new SchwabAuth({ store, fetch: fetchImpl, urls, now });
    this.api = new SchwabApi(this.auth, { fetch: fetchImpl, urls, now });
    this.WebSocketImpl = WebSocketImpl; this.pollMs = pollMs; this.now = now; this.retryDelays = retryDelays;
    this.listeners = new Set(); this.subs = new Set(); this.wanted = false; this.stream = null; this.mode = 'stopped';
    this.quote = new Map(); this.timers = []; this.retryTimer = null; this.attempt = 0; this.store = store;
    this.minutePollMs = minutePollMs; this.lastMinute = new Map(); // symbol → start (ms) of the newest minute bar emitted while polling
    this.fop = new Map(); // futures option key → Set of record listeners (LEVELONE_FUTURES_OPTIONS; streamer only)
  }
  /** True while the streamer is logged in (futures options are streamed only; there is no futures-option chain request). */
  streaming() { return Boolean(this.stream?.open); }
  /**
   * Stream LEVELONE_FUTURES_OPTIONS for `keys` ('./' + code + month + YY + C/P + strike); `onRecord(fields, ts)`
   * gets each record's named fields (futuresOptionFields). Returns release(keys = all of them). Subscriptions
   * are kept and re-sent when the streamer reconnects.
   */
  watchFuturesOptions(keys, onRecord) {
    const added = [];
    for (const k of keys) { let set = this.fop.get(k); if (!set) { this.fop.set(k, set = new Set()); added.push(k); } set.add(onRecord); }
    if (this.stream) this.stream.subscribeMany('LEVELONE_FUTURES_OPTIONS', added, FUTURES_OPTION_FIELDS);
    return (subset = keys) => {
      const gone = [];
      for (const k of subset) { const set = this.fop.get(k); if (!set) continue; set.delete(onRecord); if (!set.size) { this.fop.delete(k); gone.push(k); } }
      if (this.stream) this.stream.unsubscribeMany('LEVELONE_FUTURES_OPTIONS', gone);
    };
  }
  onLine(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(line) { for (const fn of this.listeners) fn(line); }
  async ready() { return this.store.available(); }
  status(state, reason, detail = null) { this.mode = state; this.emit(['S', state, reason, detail]); }
  async start() {
    if (this.wanted) return; this.wanted = true;
    this.status('connecting', 'schwab-login', null);
    const state = await this.auth.load();
    if (state === 'login-needed') { this.wanted = false; this.status('stopped', 'login-needed', 'Schwab login needed — run TradeDesk.cmd schwab-login'); return; }
    try { await this.auth.accessToken(); }
    catch (e) { this.wanted = false; this.status('stopped', e.message === 'login-needed' ? 'login-needed' : 'token-renewal-failed', e.message === 'login-needed' ? 'Schwab login expired — run TradeDesk.cmd schwab-login' : String(e.message)); return; }
    // Keep the access token renewed ahead of expiry (Schwab: 30 minutes).
    this.timers.push(setInterval(() => { void this.auth.accessToken().catch(e => { if (e.message === 'login-needed') { this.status('stopped', 'login-needed', 'Schwab login expired — run TradeDesk.cmd schwab-login'); void this.stop(true); } }); }, 60e3));
    this.timers.push(setInterval(() => { if (this.wanted && !this.stream?.open) void this.poll(); }, this.pollMs));
    // Without the streamer, minute bars (volume per minute) come from price history once a minute.
    this.timers.push(setInterval(() => { if (this.wanted && !this.stream?.open) void this.pollMinutes(); }, this.minutePollMs));
    await this.openStream();
  }
  async openStream() {
    if (!this.wanted || !this.WebSocketImpl) { this.status('connected', 'login-complete', 'schwab-rest-polling'); return; }
    const stream = new SchwabStream({ api: this.api, auth: this.auth, WebSocketImpl: this.WebSocketImpl, onData: (s, ts, c) => this.data(s, ts, c), onClose: () => this.streamClosed() });
    for (const sym of this.subs) { stream.subscribe('LEVELONE_EQUITIES', sym, EQUITY_QUOTE_FIELDS); stream.subscribe('CHART_EQUITY', sym, EQUITY_CHART_FIELDS); }
    stream.subscribeMany('LEVELONE_FUTURES_OPTIONS', [...this.fop.keys()], FUTURES_OPTION_FIELDS);
    try {
      await stream.connect();
      if (!this.wanted) { stream.close(); return; }
      this.stream = stream; this.attempt = 0; this.status('connected', 'login-complete', 'schwab-stream');
    } catch (e) {
      stream.close();
      if (e.message === 'streamer-login-denied') { try { await this.auth.renew(); } catch { /* reported by the renewal timer */ } }
      this.status('connected', 'login-complete', 'schwab-rest-polling (' + e.message + ')');
      this.scheduleRetry();
    }
  }
  streamClosed() { this.stream = null; if (this.wanted) { this.status('connected', 'login-complete', 'schwab-rest-polling (stream closed)'); this.scheduleRetry(); } }
  scheduleRetry() {
    clearTimeout(this.retryTimer); if (!this.wanted) return;
    const delay = this.retryDelays[Math.min(this.attempt++, this.retryDelays.length - 1)];
    this.retryTimer = setTimeout(() => { if (this.wanted && !this.stream) void this.openStream(); }, delay * 1000);
  }
  async stop(silent = false) {
    this.wanted = false; for (const t of this.timers) clearInterval(t); this.timers = []; clearTimeout(this.retryTimer);
    this.stream?.close(); this.stream = null;
    if (!silent) this.status('stopped', 'operator-stop', 'schwab');
  }
  /** Streamer data blocks → desk lines. Fields arrive only when they change. */
  data(service, ts, content) {
    if (service === 'LEVELONE_FUTURES_OPTIONS') {
      for (const r of content) { const f = futuresOptionFields(r), set = this.fop.get(f.key); if (set) for (const fn of set) fn(f, ts); }
      return;
    }
    for (const r of content) {
      const sym = String(r.key || '').toUpperCase(); if (!sym || !this.subs.has(sym)) continue;
      if (service === 'LEVELONE_EQUITIES') this.level1(sym, { bid: r['1'], ask: r['2'], last: r['3'], bidSize: r['4'], askSize: r['5'], volume: r['8'], quoteTime: r['34'], tradeTime: r['35'] }, ts);
      else if (service === 'CHART_EQUITY' && Number.isFinite(r['7'])) this.emit(['MB', 'US:' + sym, r['7'] * 1000, r['2'], r['3'], r['4'], r['5'], r['6'] ?? 0]);
    }
  }
  level1(sym, q, ts) {
    const key = 'US:' + sym, prev = this.quote.get(sym) || {}, cur = { ...prev };
    for (const [k, v] of Object.entries(q)) if (v != null && Number.isFinite(Number(v))) cur[k] = Number(v);
    this.quote.set(sym, cur);
    const t = (cur.quoteTime || ts) * 1000;
    if (cur.bid !== prev.bid || cur.bidSize !== prev.bidSize) this.emit(['BB', key, 'B', cur.bid > 0 ? cur.bid : null, cur.bidSize ?? 0, 0, 0, t, 'U']);
    if (cur.ask !== prev.ask || cur.askSize !== prev.askSize) this.emit(['BB', key, 'A', cur.ask > 0 ? cur.ask : null, cur.askSize ?? 0, 0, 0, t, 'U']);
    if (cur.last > 0 && (cur.last !== prev.last || cur.tradeTime !== prev.tradeTime)) this.emit(['LP', key, cur.last, (cur.tradeTime || ts) * 1000]);
    if (cur.volume != null && cur.volume !== prev.volume) this.emit(['TV', key, cur.volume, t, 'U']);
  }
  async poll() {
    if (!this.subs.size || this.polling) return; this.polling = true;
    try {
      const res = await this.api.quotes([...this.subs]);
      for (const [sym, row] of Object.entries(res || {})) {
        const q = row?.quote; if (!q) continue;
        this.level1(sym.toUpperCase(), { bid: q.bidPrice, ask: q.askPrice, last: q.lastPrice, bidSize: q.bidSize, askSize: q.askSize, volume: q.totalVolume, quoteTime: q.quoteTime, tradeTime: q.tradeTime }, Date.now());
      }
    } catch (e) { if (e.message === 'login-needed') { this.status('stopped', 'login-needed', 'Schwab login expired — run TradeDesk.cmd schwab-login'); void this.stop(true); } }
    finally { this.polling = false; }
  }
  /**
   * Polling mode's minute bars: today's 1-minute price history (from the 04:00 New York
   * session open) for each subscribed symbol, emitted as the same 'MB' lines the streamer's
   * CHART_EQUITY gives. The newest minute is re-sent each time, since it is still forming.
   */
  async pollMinutes() {
    if (!this.subs.size || this.pollingMinutes) return; this.pollingMinutes = true;
    try {
      const now = this.now(), open = sessionStart('US', now);
      for (const sym of [...this.subs]) {
        const from = Math.max(open, this.lastMinute.get(sym) ?? open);
        const r = await this.api.history(sym, 'minute', from, now);
        for (const k of r?.candles || []) {
          if (!(k.datetime >= from)) continue;
          this.emit(['MB', 'US:' + sym, k.datetime * 1000, k.open, k.high, k.low, k.close, k.volume ?? 0]);
          this.lastMinute.set(sym, Math.max(this.lastMinute.get(sym) ?? 0, k.datetime));
        }
      }
    } catch (e) { if (e.message === 'login-needed') { this.status('stopped', 'login-needed', 'Schwab login expired — run TradeDesk.cmd schwab-login'); void this.stop(true); } }
    finally { this.pollingMinutes = false; }
  }
  refRow(sym, description = '') { return ['US', sym, description || sym, sym, 'Stock', '', '', 'USD', 1, '', '', null, 'false', 'US', sym, 1, 1, '', '', null, null, null]; }
  /** Source command interface (same objects the Rithmic bridge accepts). */
  send(c) {
    const ack = (ok, error = '') => this.emit(['ACK', c.id || 0, c.op, ok, error]);
    const sym = String(c.sym || '').toUpperCase(), key = 'US:' + sym;
    switch (c.op) {
      case 'sub':
        if (c.ex !== 'US' || !SYMBOL.test(sym)) { ack(false, 'equities and ETFs only (exchange US)'); return true; }
        this.subs.add(sym);
        if (this.stream) { this.stream.subscribe('LEVELONE_EQUITIES', sym, EQUITY_QUOTE_FIELDS); this.stream.subscribe('CHART_EQUITY', sym, EQUITY_CHART_FIELDS); }
        ack(true); this.emit(['REF', c.id || 0, 0, this.refRow(sym)]);
        void this.poll(); // first quote immediately
        if (!this.stream) void this.pollMinutes(); // and today's minute bars when not streaming
        return true;
      case 'unsub':
        this.subs.delete(sym); this.quote.delete(sym); this.lastMinute.delete(sym);
        if (this.stream) { this.stream.unsubscribe('LEVELONE_EQUITIES', sym); this.stream.unsubscribe('CHART_EQUITY', sym); }
        ack(true); return true;
      case 'trades': ack(true); this.emit(['HTE', c.id, key, 0]); return true; // Schwab has no tick history
      case 'bars': ack(true); void this.bars(c, key, sym); return true;
      case 'ref': ack(true); void this.api.quotes([sym]).then(r => this.emit(['REF', c.id, r?.[sym] ? 0 : 7, this.refRow(sym, r?.[sym]?.reference?.description)])).catch(() => this.emit(['REF', c.id, 7, this.refRow(sym)])); return true;
      case 'search': {
        ack(true); const term = String(c.terms?.[0]?.term || '').toUpperCase();
        void this.api.search(/^[A-Z.\-]{1,10}$/.test(term) ? term + '.*' : term).then(r => this.emit(['SR', c.id, 'US', 0, (r?.instruments || []).filter(x => ['EQUITY', 'ETF', 'INDEX'].includes(x.assetType)).slice(0, 100).map(x => { const row = this.refRow(x.symbol, x.description); row[4] = x.assetType === 'ETF' ? 'ETF' : x.assetType === 'INDEX' ? 'Index' : 'Stock'; return row; })]))
          .catch(() => this.emit(['SR', c.id, 'US', 7, []]));
        return true;
      }
      case 'exchanges': ack(true); this.emit(['EX', c.id, 0, ['US']]); return true;
      default: ack(false, 'unsupported-on-schwab'); return true;
    }
  }
  async bars(c, key, sym) {
    try {
      const daily = c.type === 'daily', end = (c.end || Math.floor(this.now() / 1000)) * 1000, start = (c.start || (end / 1000 - 5 * 86400)) * 1000;
      const r = await this.api.history(sym, daily ? 'daily' : 'minute', start, end);
      const step = daily ? 86400e6 : 60e6;
      for (const k of r?.candles || []) this.emit(['BAR', c.id, key, daily ? 'daily' : 'minute', k.datetime * 1000, k.datetime * 1000 + step, k.open, k.high, k.low, k.close, k.volume ?? 0, 0, -1, -1, null, null, '', null]);
      this.emit(['BARE', c.id, key, 0]);
    } catch { this.emit(['BARE', c.id, key, 7]); }
  }
}

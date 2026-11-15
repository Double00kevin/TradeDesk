// Schwab inside TradeDesk: its own OAuth token (Windows Credential Manager target
// com.tradedesk.local.schwab/oauth_token; this file is the desk's only Schwab code — the early Python tools were removed 2026-11-10),
// automatic access-token renewal, market-data REST (quotes, minute/daily history, option
// chains, instrument search) and the streamer (level-1 quotes and one-minute bars). No order
// or trading endpoint is called, ever. userPreference supplies the streamer address and ids; since
// 2026-11-15 (Kevin) positions and executed trades are read, GET only (SchwabApi, "Account reads").
//
// Schwab rules this follows: access tokens last 30 minutes and are renewed with the refresh
// token; the refresh token lasts 7 days, after which Kevin logs in again (TradeDesk.cmd
// schwab-login). Schwab publishes no market-data REST rate limit: 110 requests per minute is
// TradeDesk's own cap (HTTP 429 is still handled). One streamer connection per Schwab login
// (a second one gets code 12 and the first is closed). Field layouts and rules:
// docs/SCHWAB_TRADER_API_REFERENCE.md (market data OpenAPI 3.0.3, trading 3.0.1).

import { createHash } from 'node:crypto';
import { sessionStart, tradingDate, sessionKey, rthWindow } from '../../src/core/session.mjs';
import { PRODUCTS, parseFutureSymbol, decimalsFor, makeInstrument } from '../../src/core/instrument.mjs';
import { contractInfo } from '../../src/core/reference.mjs';

export const SCHWAB_TARGET = 'com.tradedesk.local.schwab/oauth_token';
export const SCHWAB_URLS = Object.freeze({ token: 'https://api.schwabapi.com/v1/oauth/token', authorize: 'https://api.schwabapi.com/v1/oauth/authorize', api: 'https://api.schwabapi.com' });
export const REFRESH_DAYS = 7;
const DAY = 86400e3;

// ---- token bundle (the stored format; unchanged since the early Python tools wrote it) --------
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
/** Token response → stored bundle fields. */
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
  // `regular` carries the regular-hours last price: the close the Mega-caps panel measures a premarket or after-hours move from.
  quotes(symbols) { return this.get('/marketdata/v1/quotes', { symbols: symbols.join(','), fields: 'quote,reference,regular' }); }
  /** Candles; needPreviousClose adds previousClose / previousCloseDate (the previous-close change). */
  history(symbol, type, startMs, endMs, frequency = 1) {
    return type === 'daily'
      ? this.get('/marketdata/v1/pricehistory', { symbol, periodType: 'year', frequencyType: 'daily', frequency: 1, startDate: startMs, endDate: endMs, needPreviousClose: 'true' })
      : this.get('/marketdata/v1/pricehistory', { symbol, periodType: 'day', frequencyType: 'minute', frequency, startDate: startMs, endDate: endMs, needExtendedHoursData: 'true', needPreviousClose: 'true' });
  }
  /** Option expirations only (no contracts): dates, expiration and settlement types. */
  expirationChain(symbol) { return this.get('/marketdata/v1/expirationchain', { symbol }); }
  /** Market hours for `markets` (equity, option, future, …) on `date` (YYYY-MM-DD; Schwab: today to one year ahead). */
  marketHours(markets, date) { return this.get('/marketdata/v1/markets', { markets: markets.join(','), date }); }
  /** One price history request, as `look` passes it. */
  priceHistory(symbol, params) { return this.get('/marketdata/v1/pricehistory', { symbol, ...params }); }
  /** One option chain request, as `look` passes it. */
  chainLook(symbol, params) { return this.get('/marketdata/v1/chains', { symbol, ...params }); }
  /** Top 10 movers for an index or exchange ($DJI, $COMPX, $SPX, NYSE, NASDAQ, …). */
  movers(index, { sort = 'VOLUME', frequency = 0 } = {}) {
    if (!MOVER_INDEXES.includes(index)) throw Error('unknown movers index ' + index);
    if (!MOVER_SORTS.includes(sort) || !MOVER_FREQUENCIES.includes(frequency)) throw Error('invalid movers request');
    return this.get('/marketdata/v1/movers/' + encodeURIComponent(index), { sort, frequency });
  }
  /** Option chain: 80 strikes around the price, expirations within 45 days (TTD-V2's capture window). */
  chain(symbol, nowMs = this.now()) {
    const day = nyDate(nowMs), to = nyDate(nowMs + 45 * DAY);
    return this.get('/marketdata/v1/chains', { symbol, strikeCount: 80, fromDate: day, toDate: to, includeUnderlyingQuote: 'true' });
  }
  /**
   * A chain of another size, for the gamma panel's own view (GexService.wideChain). All strikes takes two requests, calls and puts: Schwab refuses $SPX and $NDX
   * as one (http-502, November 3 and 5) and answers each side (November 5: $SPX 7,244 + 7,244 contracts, the same total as four date ranges added up).
   */
  async chainSized(symbol, { strikeCount, range, days }, nowMs = this.now()) {
    const ask = side => this.get('/marketdata/v1/chains', { symbol, ...(strikeCount ? { strikeCount } : {}), ...(range ? { range } : {}), ...side, fromDate: nyDate(nowMs), toDate: nyDate(nowMs + days * DAY), includeUnderlyingQuote: 'true' });
    if (range !== 'ALL') return ask({});
    const [calls, puts] = await Promise.all([ask({ contractType: 'CALL' }), ask({ contractType: 'PUT' })]);
    return mergeChainSides(calls, puts);
  }
  /** Every root node of one symbol's quote (quote, reference, fundamental, extended, regular), and the ETF's indicative value if this reply carries it (`details` asks by name otherwise). */
  quoteDetails(symbol) { return this.get('/marketdata/v1/quotes', { symbols: symbol, indicative: 'true' }); }
  /** Company fundamentals (GET /instruments, projection fundamental). */
  instrumentFundamental(symbol) { return this.get('/marketdata/v1/instruments', { symbol, projection: 'fundamental' }); }
  /** One instrument by CUSIP (GET /instruments/{cusip}). */
  instrumentByCusip(cusip) { return this.get('/marketdata/v1/instruments/' + encodeURIComponent(cusip)); }
  userPreference() { return this.get('/trader/v1/userPreference'); }
  // Account reads (Kevin, 2026-11-15): positions and executed trades, for the journal and the AI wingman. Reading only: this
  // client has one verb, GET, and no address that places, changes or cancels anything. The replies also carry balances and
  // account numbers; the one reader of these calls (schwab-account.mjs) keeps neither.
  /** The linked accounts' path ids ([{ accountNumber, hashValue }]): the hashValue goes in a path, never the number. */
  accountNumbers() { return this.get('/trader/v1/accounts/accountNumbers'); }
  /** Every linked account with its positions (GET /accounts?fields=positions). */
  accountsWithPositions() { return this.get('/trader/v1/accounts', { fields: 'positions' }); }
  /** One account's executed trades in [startMs, endMs] (GET /accounts/{hash}/transactions, types TRADE; newest first, seen 2026-11-15). */
  accountTrades(hash, startMs, endMs) { return this.get('/trader/v1/accounts/' + encodeURIComponent(hash) + '/transactions', { startDate: new Date(startMs).toISOString(), endDate: new Date(endMs).toISOString(), types: 'TRADE' }); }
  search(text, projection = 'desc-regex') { return this.get('/marketdata/v1/instruments', { symbol: text, projection }); }
}
const NY_DATE = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
export function nyDate(ms) { return NY_DATE.format(new Date(ms)); }
/** The US trading date before the one `ms` falls in (the weekday table, or the exchange calendar when one is installed): Friday on a Monday. */
export function previousTradingDate(ms) { return tradingDate('US', sessionStart('US', ms) - 1); }
/**
 * Which previous close a US stock's 'SP' line carries (docs/LIVE_PROTOCOL.md#schwab-previous-close). Up to three inputs
 * are known: Schwab's previousClose / previousCloseDate from price history (`history`), the completed daily bars
 * (`dailyBars`, each { value, date }: the chart's own reference) and the quote's closePrice (`quote` { value, date }:
 * streamer field 12 / REST closePrice, dated by quoteCloseDate; '' when its date could not be established). The first
 * value dated the previous trading date wins, in the order history, quote (both Schwab's official close), daily bar (the
 * chart's reference, for a restart that left the quote undated); null when none is — a value dated any other day is never
 * used (Schwab's daily call answered SPCX's close of October 26 as "previous" from October 30 to November 2, 2026), so the
 * line then goes out undated and the DOM falls back to the tape's previous-session last trade.
 */
export function resolvePreviousClose({ today, prevDate, history = null, dailyBars = [], quote = null }) {
  if (!prevDate || (today && !(prevDate < today))) return null;
  const cands = [];
  if (history?.value > 0 && history.date) cands.push({ value: history.value, date: history.date, basis: 'history' });
  if (quote?.value > 0 && quote.date) cands.push({ value: quote.value, date: quote.date, basis: 'quote' });
  for (const d of dailyBars) if (d?.value > 0 && d.date) cands.push({ value: d.value, date: d.date, basis: 'daily-bar' });
  return cands.find(c => c.date === prevDate) || null;
}
/**
 * The date of the quote's closePrice (field 12), which Schwab sends undated. Observed October 29 – November 2, 2026: it is
 * the official regular-session close of the last completed session, constant through the whole session (04:00–20:00 ET)
 * and rolled overnight between about 01:30 and 03:05 ET, never at the bell. So a value seen inside the session is the
 * previous trading day's close; a value change seen outside the session is the roll, i.e. the close of the session just
 * completed (today's trading date); a value first seen outside the session (a restart overnight or at the weekend) cannot
 * be dated ('') — the dated price-history answer or a daily bar then decides.
 */
export function quoteCloseDate(tMs, previousValue, value) {
  const inSession = tMs - sessionStart('US', tMs) < 16 * 3600e3; // 04:00 … 20:00 New York
  if (inSession) return previousTradingDate(tMs);
  return previousValue > 0 && previousValue !== value ? tradingDate('US', tMs) : '';
}
export const MOVER_INDEXES = ['$DJI', '$COMPX', '$SPX', 'NYSE', 'NASDAQ', 'OTCBB', 'INDEX_ALL', 'EQUITY_ALL', 'OPTION_ALL', 'OPTION_PUT', 'OPTION_CALL'];
export const MOVER_SORTS = ['VOLUME', 'TRADES', 'PERCENT_CHANGE_UP', 'PERCENT_CHANGE_DOWN'];
export const MOVER_FREQUENCIES = [0, 1, 5, 10, 30, 60];
/** The streamed screeners' sort fields (§11.16): the movers' and one more. */
export const SCREENER_SORTS = [...MOVER_SORTS, 'AVERAGE_PERCENT_VOLUME'];

// ---- REST payloads → TradeDesk shapes ---------------------------------------------------------
const finite = v => v == null || v === '' || v === 'NaN' || !Number.isFinite(Number(v)) ? null : Number(v);
const EXPIRATION_TYPES = { M: 'end of month', Q: 'quarterly', S: 'standard (3rd Friday)', W: 'weekly' };

/**
 * GET /expirationchain → [{ date, dte, type, typeLabel, standard, settlement, roots }] sorted by date. The spec's
 * Expiration schema names the date `expiration`; its example sends `expirationDate` — both are accepted.
 */
export function normaliseExpirationChain(payload) {
  const list = Array.isArray(payload?.expirationList) ? payload.expirationList : [];
  const out = [];
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const date = String(e.expiration ?? e.expirationDate ?? '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const type = typeof e.expirationType === 'string' && EXPIRATION_TYPES[e.expirationType] ? e.expirationType : null;
    out.push({ date, dte: Number.isInteger(e.daysToExpiration) ? e.daysToExpiration : null, type, typeLabel: type ? EXPIRATION_TYPES[type] : 'unknown',
      standard: typeof e.standard === 'boolean' ? e.standard : null, settlement: e.settlementType === 'A' ? 'AM' : e.settlementType === 'P' ? 'PM' : null,
      roots: typeof e.optionRoots === 'string' && e.optionRoots ? e.optionRoots.split(',').map(s => s.trim()).filter(Boolean) : [] });
  }
  return out.sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
}

const SESSION_KEYS = { preMarket: 'pre', regularMarket: 'regular', postMarket: 'post' };
/**
 * GET /markets → { market: { product: { date, isOpen, name, sessions: { pre|regular|post|<other>: [[startMs, endMs]] } } } }.
 * Interval times are ISO-8601 with an offset (Date.parse keeps the instant). A closed day (holiday) has isOpen false.
 */
export function normaliseMarketHours(payload) {
  const out = {};
  for (const [market, products] of Object.entries(payload && typeof payload === 'object' ? payload : {})) {
    if (!products || typeof products !== 'object') continue;
    for (const [product, h] of Object.entries(products)) {
      if (!h || typeof h !== 'object') continue;
      const sessions = {};
      for (const [k, list] of Object.entries(h.sessionHours && typeof h.sessionHours === 'object' ? h.sessionHours : {})) {
        const spans = (Array.isArray(list) ? list : []).map(i => [Date.parse(i?.start), Date.parse(i?.end)]).filter(([s, e]) => Number.isFinite(s) && Number.isFinite(e) && e > s);
        if (spans.length) sessions[SESSION_KEYS[k] || k] = spans;
      }
      (out[market] ||= {})[product] = { date: String(h.date || '').slice(0, 10), isOpen: h.isOpen === true, name: String(h.productName || product), sessions };
    }
  }
  return out;
}
/** Phase of one product's day at `ms`: the session it is in ('pre', 'regular', 'post', …) or 'closed'. */
export function hoursPhase(day, ms) {
  if (!day?.isOpen) return 'closed';
  for (const [phase, spans] of Object.entries(day.sessions)) if (spans.some(([s, e]) => ms >= s && ms < e)) return phase;
  return 'closed';
}

const plainFields = o => Object.fromEntries(Object.entries(o && typeof o === 'object' ? o : {}).filter(([, v]) => typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || (typeof v === 'string' && v !== '' && v.length <= 120)));
/**
 * GET /quotes (all nodes, indicative) and GET /instruments (fundamental) for one symbol → what the instrument dialog shows, node by
 * node, each with Schwab's own field names and only plain values. A node Schwab did not send is an empty object.
 */
export function normaliseDetails(symbol, quotes, instruments) {
  // A future's root answers under its front contract (/ES as /ESZ26, seen November 3).
  const row = quotes?.[symbol] ?? (symbol.startsWith('/') ? Object.values(quotes ?? {}).find(x => x?.assetMainType === 'FUTURE') : null) ?? {}, iv = quotes?.['$' + symbol + '.IV'], list = Array.isArray(instruments?.instruments) ? instruments.instruments : Array.isArray(instruments) ? instruments : [];
  const inst = list.find(x => String(x?.symbol || '').toUpperCase() === symbol) ?? null;
  return { symbol, assetMainType: row.assetMainType ?? null, assetSubType: row.assetSubType ?? null, quoteType: row.quoteType ?? null, realtime: typeof row.realtime === 'boolean' ? row.realtime : null,
    reference: plainFields(row.reference), quote: plainFields(row.quote), regular: plainFields(row.regular), extended: plainFields(row.extended), fundamental: plainFields(row.fundamental),
    company: plainFields(inst?.fundamental), indicative: iv ? plainFields(iv.quote) : null };
}
/** A screener key's parts → (PREFIX)_(SORTFIELD)_(FREQUENCY) and its service (§11.16), or null when any part is not one Schwab lists. */
export function screenerKey(index, sort, frequency) {
  if (!MOVER_INDEXES.includes(index) || !SCREENER_SORTS.includes(sort) || !MOVER_FREQUENCIES.includes(frequency)) return null;
  return { service: index.startsWith('OPTION_') ? 'SCREENER_OPTION' : 'SCREENER_EQUITY', key: index + '_' + sort + '_' + frequency };
}
/** A movers `netPercentChange` is a fraction on the stream and on REST (seen November 3: INTC up 0.305 from 59.97 came as 0.005086); the desk's `change` is a percent. */
const fractionToPercent = v => { const f = finite(v); return f == null ? null : +(f * 100).toFixed(6); };
/** A movers row Schwab really filled: option lists also carry rows with the symbol "N/A" and zeros (seen November 3). */
const realMover = x => x && typeof x.symbol === 'string' && x.symbol && x.symbol !== 'N/A';
/**
 * One SCREENER record (§11.16) → { time, sort, frequency, rows: { symbol, description, last, netChange, change (percent), volume and trades (the symbol's own, in the frequency window), share } };
 * null when it carries no list, which is not the same as an empty list. `totalVolume` is not the symbol's: on the volume and trades sorts it is the same total on every row (seen November 3).
 */
export function screenerRecord(r) {
  const items = r?.['4'];
  if (!Array.isArray(items)) return null;
  return { time: finite(r?.['1']), sort: r?.['2'] ?? null, frequency: finite(r?.['3']), rows: items.filter(realMover).map(x => ({ symbol: x.symbol.toUpperCase(), description: String(x.description || ''),
    last: finite(x.lastPrice), netChange: finite(x.netChange), change: fractionToPercent(x.netPercentChange), volume: finite(x.volume), trades: finite(x.trades), share: finite(x.marketShare) })) };
}
/** GET /movers → the top 10 rows: { symbol, description, last, netChange, change (percent), direction, volume, trades, share }. Read by the stream's item fields, which real replies are expected to carry; the documented `change` and `totalVolume` are the fallback. */
export function normaliseMovers(payload) {
  const rows = Array.isArray(payload?.screeners) ? payload.screeners : Array.isArray(payload) ? payload : [];
  return rows.filter(realMover).slice(0, 10).map(r => ({ symbol: r.symbol.toUpperCase(), description: String(r.description || ''),
    last: finite(r.last ?? r.lastPrice), netChange: finite(r.netChange), change: r.netPercentChange != null ? fractionToPercent(r.netPercentChange) : finite(r.change), direction: r.direction === 'up' || r.direction === 'down' ? r.direction : null,
    volume: finite(r.volume ?? r.totalVolume), trades: finite(r.trades), share: finite(r.marketShare) }));
}

/**
 * userPreference → market-data entitlement facts: `level2` is true when any offer has level2Permissions true
 * (false when offers say false; null when there are no offers); `mktData` the mktDataPermission value(s).
 */
export function entitlementFacts(pref) {
  const offers = [].concat(pref?.offers ?? []).filter(o => o && typeof o === 'object');
  const flags = offers.map(o => o.level2Permissions).filter(v => typeof v === 'boolean');
  const perms = [...new Set(offers.map(o => o.mktDataPermission).filter(v => typeof v === 'string' && v))];
  return { level2: flags.length ? flags.some(Boolean) : null, mktData: perms.length ? perms.join(',') : null };
}
/** LOGIN response message → { status: 'PN' | 'NP' | 'PP' | null, server }; PN Non-Paying Pro, NP Non-Pro, PP Paying Pro. */
export function loginFacts(msg) {
  const text = String(msg ?? ''), status = /status=([A-Z]{2})/.exec(text)?.[1] ?? null, server = /server=([^;]+)/.exec(text)?.[1] ?? null;
  return { status: ['PN', 'NP', 'PP'].includes(status) ? status : null, server };
}
export const LOGIN_STATUS_TEXT = { PN: 'Non-Paying Professional', NP: 'Non-Professional', PP: 'Paying Professional' };

/**
 * Market calendar from GET /markets (F18.01, F18.02): equity, option and future hours for one New York date, fetched once per
 * date and cached. Schwab answers from today to one year ahead only: past dates (and failures) return null, and the caller
 * keeps the configured session table (src/core/session.mjs).
 */
export class MarketCalendar {
  constructor(api, { now = () => Date.now(), markets = ['equity', 'option', 'future'] } = {}) { this.api = api; this.now = now; this.markets = markets; this.days = new Map(); }
  inRange(date) { const today = nyDate(this.now()), last = nyDate(Date.parse(today + 'T12:00:00Z') + 365 * 86400e3); return date >= today && date <= last; }
  /** Hours for `date` ({ date, hours, fetchedAt }) or null (outside today…+1 year, or not available). */
  async day(date = nyDate(this.now())) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !this.inRange(date)) return null;
    let d = this.days.get(date);
    if (d?.hours || d?.pending) return d.pending ? d.pending : d;
    if (d?.error && this.now() - d.at < 10 * 60e3) return null; // a failure is retried after 10 minutes
    const pending = this.api.marketHours(this.markets, date).then(p => { const v = { date, hours: normaliseMarketHours(p), fetchedAt: this.now() }; this.days.set(date, v); return v; })
      .catch(e => { this.days.set(date, { error: String(e.message || e), at: this.now() }); return null; });
    this.days.set(date, { pending });
    for (const k of this.days.keys()) if (k < nyDate(this.now())) this.days.delete(k); // past days are not kept
    return pending;
  }
  /** Cached hours for `date` (no request), or null. */
  cached(date = nyDate(this.now())) { return this.days.get(date)?.hours ? this.days.get(date) : null; }
  error(date = nyDate(this.now())) { return this.days.get(date)?.error ?? null; }
}

const NY_CLOCK = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' });
const nyClock = ms => { const o = {}; for (const p of NY_CLOCK.formatToParts(new Date(ms))) o[p.type] = p.value; return o.hour + ':' + o.minute; };
/**
 * One New York date's US-equities day row for the exchange calendar (src/core/calendar.mjs day-row format) from normalised
 * /markets hours: null = normal hours (regular 09:30–16:00 ET) or a weekend; { status 'closed' } when Schwab says the equity
 * market is not open on a weekday; { status 'early-close', close, postClose } when the regular session ends before 16:00;
 * { status 'modified' } for other regular hours (times stated, normal times used — the table's rule). undefined: no
 * equity answer for that date (the table is used).
 */
export function usEquityDayRow(hours, date) {
  const eq = hours?.equity?.EQ ?? hours?.equity?.equity ?? (hours?.equity ? Object.values(hours.equity)[0] : null);
  if (!eq || (eq.date && eq.date !== date)) return undefined;
  const weekday = new Date(Date.parse(date + 'T12:00:00Z')).getUTCDay();
  if (weekday === 0 || weekday === 6) return null;
  const base = { basis: 'schwab-markets', verified: true, name: 'Schwab market hours', note: 'GET /markets equity hours for ' + date };
  if (!eq.isOpen) return { ...base, status: 'closed' };
  const reg = eq.sessions?.regular?.[0], post = eq.sessions?.post?.[eq.sessions.post.length - 1];
  if (!reg) return undefined;
  const open = nyClock(reg[0]), close = nyClock(reg[1]);
  if (open === '09:30' && close === '16:00') return null;
  if (open === '09:30' && close < '16:00') return { ...base, status: 'early-close', close, ...(post ? { postClose: nyClock(post[1]) } : {}) };
  return { ...base, status: 'modified', note: base.note + ': regular ' + open + '–' + close + ' ET' };
}
/**
 * Schwab market hours as the exchange calendar's live-hours provider (src/core/calendar.mjs Calendar.setLiveHours; F18.01,
 * sessions step 10b hook): hoursFor(group, date) answers the 'us-equities' group from GET /markets days already fetched
 * (MarketCalendar), for today … today + 365 days (MarketCalendar.inRange). It is synchronous: a date not fetched yet
 * answers undefined (the checked-in table is used) and is queued; the queue is fetched one request at a time, at most
 * `perMinute` a minute, and `onChange` runs when an answer arrives. Futures groups are not answered: Schwab's futures hours
 * carry no CME holiday trade-date (merged) rule, so the table keeps them (stated limit).
 */
export class SchwabHoursProvider {
  constructor(calendar, { perMinute = 20, onChange = () => {}, setTimer = (fn, ms) => setTimeout(fn, ms) } = {}) {
    this.calendar = calendar; this.perMinute = perMinute; this.onChange = onChange; this.setTimer = setTimer;
    this.queue = []; this.queued = new Set(); this.busy = false; this.sent = []; this.answers = new Map(); this.active = false;
  }
  covers(gid) { return gid === 'us-equities'; }
  hoursFor(gid, date) {
    if (!this.covers(gid) || !this.active || !this.calendar.inRange(date)) return undefined;
    const d = this.calendar.cached(date);
    if (!d) { this.want(date); return undefined; }
    const row = usEquityDayRow(d.hours, date);
    this.answers.set(date, row ?? null);
    return row;
  }
  /** Queue dates for fetching (deduplicated; ignored outside today … +365 days or while inactive). */
  want(...dates) {
    if (!this.active) return;
    for (const d of dates) if (this.calendar.inRange(d) && !this.queued.has(d) && !this.calendar.cached(d)) { this.queued.add(d); this.queue.push(d); }
    this.pump();
  }
  pump() {
    if (this.busy || !this.active || !this.queue.length) return;
    const now = this.calendar.now(); this.sent = this.sent.filter(t => now - t < 60e3);
    if (this.sent.length >= this.perMinute) { this.busy = true; this.setTimer(() => { this.busy = false; this.pump(); }, 60e3 - (now - this.sent[0]) + 10); return; }
    const date = this.queue.shift(); this.sent.push(now); this.busy = true;
    void Promise.resolve(this.calendar.day(date)).catch(() => null).then(d => {
      this.busy = false; this.queued.delete(date);
      if (d?.hours && this.active) { const row = usEquityDayRow(d.hours, date); if (JSON.stringify(row ?? null) !== JSON.stringify(this.answers.get(date) ?? null) || !this.answers.has(date)) { this.answers.set(date, row ?? null); this.onChange(date, row); } }
      this.pump();
    });
  }
  start() { this.active = true; }
  stop() { this.active = false; this.queue = []; this.queued.clear(); }
  /** Answers given so far (date → row | null), for the desk status and the browser pages' calendars. */
  rows() { return Object.fromEntries([...this.answers].sort((a, b) => (a[0] < b[0] ? -1 : 1))); }
}

/** Schwab chain JSON → { underlying, spot, last, capturedAt, contracts[] } (contract fields as the V2 capture stores them). */
export function normaliseChain(payload, symbol, receivedMs) {
  // An index chain ($SPX) may come back named with or without the '$'.
  const named = String(payload?.symbol || '').toUpperCase();
  if (!payload || typeof payload !== 'object' || !(named === symbol || (symbol.startsWith('$') && named === symbol.slice(1)))) throw Error('chain-symbol-mismatch');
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
          // Prices: the spec's OptionContract names (bidPrice/askPrice/lastPrice/markPrice) first; bid/ask/last/mark (the
          // TTD-V2-era names) are still accepted (docs/SCHWAB_TRADER_API_REFERENCE.md §10.2, §13 #19).
          days_to_expiration: Number.isInteger(c.daysToExpiration) ? c.daysToExpiration : null, bid: num(c.bidPrice ?? c.bid), ask: num(c.askPrice ?? c.ask), last: num(c.lastPrice ?? c.last), mark: num(c.markPrice ?? c.mark),
          // Schwab's own quote time of the contract (OptionContract quoteTimeInLong, ms; §10.2) — kept beside TradeDesk's receive time.
          quote_time: num(c.quoteTimeInLong) > 0 ? num(c.quoteTimeInLong) : null,
          expiration_type: typeof c.expirationType === 'string' && /^[MQSW]$/.test(c.expirationType) ? c.expirationType : null,
          // Read-only additions for option profiles (docs/OPTIONS.md): session volume, IV as a decimal (Schwab sends percent; ≤ 0 / −999 = none), settlement style, non-standard flag
          // (schema names totalVolume, volatility, settlementType, isNonStandard — docs/SCHWAB_TRADER_API_REFERENCE.md; not yet checked against a live chain response).
          volume: Number.isInteger(c.totalVolume) && c.totalVolume >= 0 ? c.totalVolume : null, iv: num(c.volatility) > 0 ? num(c.volatility) / 100 : null,
          settlement_type: c.settlementType === 'A' ? 'A' : 'P', non_standard: c.isNonStandard === true || c.nonStandard === true });
      }
    }
  }
  // The chain's quote time: the underlying's quoteTime (ms) when Schwab sends it, else the newest contract quote time; null when neither.
  const uq = Number(payload.underlying?.quoteTime), cq = contracts.reduce((m, c) => (c.quote_time > m ? c.quote_time : m), 0);
  return { underlying: symbol, truncated: payload.isChainTruncated === true, spot, last: Number(payload.underlying?.last) || null, capturedAt: receivedMs, quoteTime: uq > 0 ? uq : cq > 0 ? cq : null, quoteTimeBasis: uq > 0 ? 'underlying quoteTime' : cq > 0 ? 'newest contract quoteTimeInLong' : null, realtime: payload.isChainRealtime ?? null, delayed: payload.isDelayed ?? null, isIndex: payload.isIndex ?? null, contracts };
}

/** Calls and puts asked for separately → one chain reply. One side alone would give a wrong net gamma and no sides would replace the standard chain with nothing, so a side with no contracts is a failure. */
export function mergeChainSides(calls, puts) {
  const has = map => Object.values(map || {}).some(strikes => Object.values(strikes || {}).some(list => [].concat(list).length > 0));
  if (!has(calls?.callExpDateMap) || !has(puts?.putExpDateMap)) throw Error('chain-side-empty');
  return { ...calls, callExpDateMap: calls?.callExpDateMap ?? {}, putExpDateMap: puts?.putExpDateMap ?? {}, numberOfContracts: (calls?.numberOfContracts || 0) + (puts?.numberOfContracts || 0),
    isChainTruncated: calls?.isChainTruncated === true || puts?.isChainTruncated === true, isDelayed: calls?.isDelayed || puts?.isDelayed };
}

// ---- streamer ---------------------------------------------------------------------------------
/**
 * LEVELONE_EQUITIES fields read (§11.8): 1 bid, 2 ask, 3 last, 4/5 bid/ask size (lots), 8 total volume, 9 last size,
 * 10/11 regular-session high/low (0 = none yet), 12 previous close, 17 regular open (0 = none), 18 net change,
 * 32 security status (Normal/Halted/Closed), 33 mark, 34/35 quote/trade time. Every record also carries `delayed`.
 */
export const EQUITY_QUOTE_FIELDS = '0,1,2,3,4,5,8,9,10,11,12,17,18,32,33,34,35';
export const EQUITY_CHART_FIELDS = '0,1,2,3,4,5,6,7,8';
/**
 * CHART_EQUITY field layouts. `docs` is Schwab's streamer table (§11.14): 1–5 open, high, low, close, volume; 6 sequence;
 * 7 chart time (ms); 8 chart day. `legacy` is the layout TradeDesk read before (TTD-V2's observation, also the layout of
 * CHART_FUTURES): 1 sequence, 2–5 OHLC, 6 volume. The desk follows `docs` unless settings.schwab.chartEquityLayout says
 * 'legacy'; the first sane live frame is checked against both and the result is written to server.log once.
 * October 22 (Kevin's desk, first live frame QQQ 12:23Z): Schwab sends `legacy`. So the desk now starts on `legacy` and,
 * unless settings.schwab.chartEquityLayout pins a layout, adopts whichever layout the first decisive live frame matches.
 */
export const CHART_EQUITY_LAYOUTS = Object.freeze({
  docs: Object.freeze({ open: '1', high: '2', low: '3', close: '4', volume: '5', sequence: '6', time: '7', day: '8', label: 'Schwab docs: 1–5 OHLCV, 6 sequence, 7 chart time, 8 chart day' }),
  legacy: Object.freeze({ sequence: '1', open: '2', high: '3', low: '4', close: '5', volume: '6', time: '7', day: '8', label: 'legacy (TTD-V2): 1 sequence, 2–5 OHLC, 6 volume' }),
});
/** One CHART_EQUITY record → { time (ms), open, high, low, close, volume, sequence } under `layout`, or null without a chart time. */
export function chartEquityBar(r, layout = 'docs') {
  const L = CHART_EQUITY_LAYOUTS[layout] || CHART_EQUITY_LAYOUTS.docs, time = finite(r?.[L.time]);
  if (time == null) return null;
  return { time, open: finite(r[L.open]), high: finite(r[L.high]), low: finite(r[L.low]), close: finite(r[L.close]), volume: finite(r[L.volume]), sequence: finite(r[L.sequence]) };
}
/**
 * Layouts a live CHART_EQUITY record is consistent with: prices positive with high ≥ open/close ≥ low, volume ≥ 0, and a
 * chart time that is a whole minute with the frame's receive time inside that minute (or up to two minutes after it,
 * for a minute that just closed). Several names → the frame does not tell them apart (e.g. a flat minute).
 */
export function chartLayoutsMatching(r, receivedMs = null) {
  return Object.keys(CHART_EQUITY_LAYOUTS).filter(name => {
    const b = chartEquityBar(r, name);
    if (!b || [b.open, b.high, b.low, b.close].some(v => !(v > 0)) || !(b.volume >= 0)) return false;
    if (!(b.high >= Math.max(b.open, b.close) && Math.min(b.open, b.close) >= b.low)) return false;
    if (b.time % 60000 !== 0) return false;
    return receivedMs == null || (receivedMs >= b.time && receivedMs < b.time + 180e3);
  });
}
/** Level-1 equity record → the named fields it carries (a Change delivery: only changed fields arrive). */
/** LEVELONE_FUTURES fields (from Schwab's real records, November 3, 2026; prices are decimals, a treasury's too). */
export function futureFields(r) {
  const map = { 1: 'bid', 2: 'ask', 3: 'last', 4: 'bidSize', 5: 'askSize', 8: 'volume', 9: 'lastSize', 10: 'quoteTime', 11: 'tradeTime', 12: 'high', 13: 'low', 14: 'close', 18: 'open', 19: 'netChange', 23: 'openInterest', 24: 'mark' };
  const out = {};
  for (const [f, name] of Object.entries(map)) if (f in r) { const v = finite(r[f]); if (v != null) out[name] = v; }
  if ('22' in r && typeof r['22'] === 'string' && r['22'].trim()) out.status = r['22'].trim();
  if (typeof r.delayed === 'boolean') out.delayed = r.delayed;
  return out;
}
/** CHART_FUTURES: { 1: minute start (ms), 2: open, 3: high, 4: low, 5: close, 6: volume }. */
export function futureChartBar(r) {
  const time = finite(r?.[1]); if (!(time > 0)) return null;
  return { time, open: finite(r[2]), high: finite(r[3]), low: finite(r[4]), close: finite(r[5]), volume: finite(r[6]) ?? 0 };
}
/** A pair's REST quote as level1 reads it. */
export function pairQuote(row) {
  const q = row.quote;
  return { bid: q.bidPrice, ask: q.askPrice, last: q.lastPrice, quoteTime: q.quoteTime, tradeTime: q.tradeTime, high: q.highPrice, low: q.lowPrice, open: q.openPrice, close: q.closePrice, mark: q.mark, netChange: q.netChange, delayed: typeof row.realtime === 'boolean' ? !row.realtime : undefined };
}
/** LEVELONE_FOREX: bid, ask, last (their midpoint), times, the day's high and low, mark. Sizes are always 1,000,000 and volume always 0: not market data, so not read. */
export function forexFields(r) {
  const map = { 1: 'bid', 2: 'ask', 3: 'last', 8: 'quoteTime', 9: 'tradeTime', 10: 'high', 11: 'low', 29: 'mark' };
  const out = {};
  for (const [f, name] of Object.entries(map)) if (f in r) { const v = finite(r[f]); if (v != null) out[name] = v; }
  if (typeof r.delayed === 'boolean') out.delayed = r.delayed;
  return out;
}
export function equityFields(r) {
  const map = { 1: 'bid', 2: 'ask', 3: 'last', 4: 'bidSize', 5: 'askSize', 8: 'volume', 9: 'lastSize', 10: 'high', 11: 'low', 12: 'close', 17: 'open', 18: 'netChange', 33: 'mark', 34: 'quoteTime', 35: 'tradeTime' };
  const out = {};
  for (const [f, name] of Object.entries(map)) if (f in r) { const v = finite(r[f]); if (v != null) out[name] = v; }
  if ('32' in r && typeof r['32'] === 'string' && r['32'].trim()) out.status = r['32'].trim();
  if (typeof r.delayed === 'boolean') out.delayed = r.delayed;
  return out;
}
/**
 * LEVELONE_OPTIONS fields read (§11.9): 2/3/4 bid/ask/last, 8 total volume, 9 open interest, 10 volatility (percent, as in
 * the chain), 16/17 bid/ask size, 27 days to expiration, 28–32 delta/gamma/theta/vega/rho, 35 underlying price, 37 mark,
 * 38/39 quote/trade time.
 */
export const OPTION_FIELDS = '0,2,3,4,8,9,10,16,17,27,28,29,30,31,32,35,37,38,39';
/** One LEVELONE_OPTIONS record → its named fields (only those sent); iv as a decimal, ≤ 0 = none. */
export function optionFields(r) {
  const out = { key: String(r.key || '').toUpperCase() };
  const map = { 2: 'bid', 3: 'ask', 4: 'last', 8: 'volume', 9: 'oi', 16: 'bidSize', 17: 'askSize', 27: 'dte', 28: 'delta', 29: 'gamma', 30: 'theta', 31: 'vega', 32: 'rho', 35: 'underlyingPrice', 37: 'mark', 38: 'quoteTime', 39: 'tradeTime' };
  for (const [f, name] of Object.entries(map)) if (f in r) { const v = finite(r[f]); if (v != null) out[name] = v; }
  if ('10' in r) { const v = finite(r['10']); if (v != null) out.iv = v > 0 ? v / 100 : null; }
  if ('volume' in out) out.volume = Math.round(out.volume);
  if ('oi' in out) out.oi = Math.round(out.oi);
  if (typeof r.delayed === 'boolean') out.delayed = r.delayed;
  const pc = /^[A-Z./]{1,6} *\d{6}([CP])\d{8}$/.exec(out.key)?.[1]; if (pc) out.putCall = pc === 'C' ? 'CALL' : 'PUT';
  return out;
}
/** Schwab option symbol: root padded to 6, YYMMDD, C/P, strike × 1000 in 8 digits (`SPY   261023C00580000`). */
export const OPTION_SYMBOL = /^[A-Z./]{1,6} {0,5}\d{6}[CP]\d{8}$/;
/** Level-2 BOOK fields (NASDAQ_BOOK / NYSE_BOOK, delivery Whole: throttled aggregated snapshots by price). */
export const BOOK_FIELDS = '0,1,2,3';
export const BOOK_SERVICES = ['NASDAQ_BOOK', 'NYSE_BOOK'];
/** Streamed only while someone asks for them: a key nobody asked for in ON_DEMAND_IDLE_MS is unsubscribed. */
const ON_DEMAND_SERVICES = ['SCREENER_EQUITY', 'SCREENER_OPTION', 'OPTIONS_BOOK'];
const ON_DEMAND_IDLE_MS = 60000, ON_DEMAND_WAIT_MS = 5000;
const LOOK_SYMBOL = /^[A-Z0-9$/.\- ]{1,30}$/, LOOK_SEARCH = /^[A-Z0-9$/.\-* ]{1,30}$/;
const LOOK_HISTORY = { periodType: /^(day|month|year|ytd)$/, period: /^\d{1,2}$/, frequencyType: /^(minute|daily|weekly|monthly)$/, frequency: /^\d{1,2}$/, startDate: /^\d{1,14}$/, endDate: /^\d{1,14}$/, needExtendedHoursData: /^(true|false)$/, needPreviousClose: /^(true|false)$/ };
const LOOK_CHAIN = { strikeCount: /^\d{1,3}$/, range: /^(ITM|NTM|OTM|SAK|SBK|SNK|ALL)$/, fromDate: /^\d{4}-\d{2}-\d{2}$/, toDate: /^\d{4}-\d{2}-\d{2}$/, contractType: /^(CALL|PUT|ALL)$/, strategy: /^(SINGLE|ANALYTICAL)$/, expMonth: /^(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC|ALL)$/ };
/** The allowed parameters of a look request, each as Schwab's text; anything else is refused. */
const lookParams = (allowed, given) => Object.fromEntries(Object.entries(given || {}).map(([k, v]) => { if (!Object.hasOwn(allowed, k) || !allowed[k].test(String(v))) throw Error('invalid look parameter ' + k); return [k, String(v)]; }));
/** GET /chains → its size: how far a request reaches, and the names of one contract's fields. */
export function chainSummary(c) {
  const sides = [c?.callExpDateMap, c?.putExpDateMap].filter(m => m && typeof m === 'object');
  const expiries = [...new Set(sides.flatMap(m => Object.keys(m)))].sort(), strikes = sides.flatMap(m => Object.values(m).flatMap(e => Object.keys(e).map(Number))).filter(Number.isFinite);
  const contracts = sides.flatMap(m => Object.values(m).flatMap(e => Object.values(e).flat()));
  return { status: c?.status ?? null, strategy: c?.strategy ?? null, isDelayed: c?.isDelayed ?? null, isChainTruncated: c?.isChainTruncated ?? null, numberOfContracts: c?.numberOfContracts ?? null, underlyingPrice: c?.underlyingPrice ?? null, expiries: expiries.length, firstExpiry: expiries[0] ?? null, lastExpiry: expiries.at(-1) ?? null,
    contracts: contracts.length, lowestStrike: strikes.length ? strikes.reduce((a, b) => Math.min(a, b)) : null, highestStrike: strikes.length ? strikes.reduce((a, b) => Math.max(a, b)) : null, topLevel: Object.keys(c || {}).filter(k => !k.endsWith('ExpDateMap')), contractFields: contracts[0] ? Object.keys(contracts[0]) : [] };
}
/** Venue code per BOOK service (the SIP participant letters: Q Nasdaq, N NYSE), as written into 'QI' maker rows and the venue field. */
export const BOOK_VENUES = { NASDAQ_BOOK: 'Q', NYSE_BOOK: 'N' };
export const BOOK_VENUE_NAMES = { Q: 'Nasdaq', N: 'NYSE' };
/**
 * How long (ms) a venue's latest snapshot stays in the merged book without a newer one. Schwab sends about one snapshot a
 * second per venue (measured October 30: median 1,004 ms, longest gap 4 s on SPY / QQQ / META, 12 s on the thin NCPL), so
 * 15 s separates a venue that stopped delivering from one that is merely quiet; a venue dropped here comes back with its
 * next snapshot.
 */
export const BOOK_STALE_MS = 15000;
const sub = (x, i, name) => (Array.isArray(x) ? x[i] : x?.[String(i)] ?? x?.[name]);
/**
 * One BOOK record → { time (ms), bids [[price, size, count, makers]], asks } (levels as arrays or objects keyed "0".."3";
 * §11.13 sub-fields 0 price, 1 aggregate size, 2 market-maker count, 3 the market makers [id, size, quote time ms]).
 * Makers are kept as [id, size, quoteTimeMs], largest first; a maker without an id or size is left out.
 */
export function bookSnapshot(r) {
  const maker = m => { const id = sub(m, 0, 'id'), size = finite(sub(m, 1, 'size')), t = finite(sub(m, 2, 'quoteTime')); return id != null && String(id) !== '' && size > 0 ? [String(id), size, t ?? 0] : null; };
  const level = l => {
    const p = finite(sub(l, 0, 'price')), s = finite(sub(l, 1, 'size')), n = finite(sub(l, 2, 'count')), raw = sub(l, 3, 'makers');
    return p > 0 && s > 0 ? [p, s, n ?? 0, (Array.isArray(raw) ? raw : []).map(maker).filter(Boolean).sort((a, b) => b[1] - a[1])] : null;
  };
  const side = v => (Array.isArray(v) ? v : []).map(level).filter(Boolean);
  return { time: finite(r?.['1']), bids: side(r?.['2']).sort((a, b) => b[0] - a[0]), asks: side(r?.['3']).sort((a, b) => a[0] - b[0]) };
}
/**
 * The merged book of one symbol from its venues' latest snapshots: `venues` maps a venue code to { snap (bookSnapshot),
 * recvMs }. A venue whose snapshot was received more than `staleMs` before `nowMs` is left out. Per price the sizes and the
 * market-maker counts are summed and the makers of both venues are listed, each tagged with its venue: [venue, id, size,
 * quoteTimeMs], largest first. The same firm with the same size and quote time in both services is one quote (SPY, November 2,
 * 2026: NSDQ 40 at the same time in N and Q): counted once and tagged with both venues, 'N+Q'. A firm with a different size or
 * time in the other service stays a second quote: no order id exists to say otherwise. Bids are
 * sorted highest first, asks lowest first. Returns { time (the newest snapshot time, ms), bids, asks, venues { code →
 * snapshot time ms } (the venues in the merge), stale [codes left out] }.
 */
export function mergeBooks(venues, nowMs, staleMs = BOOK_STALE_MS) {
  const used = {}, stale = [], sides = [new Map(), new Map()]; let time = 0;
  for (const [code, v] of venues instanceof Map ? venues : Object.entries(venues)) {
    if (!v?.snap) continue;
    if (nowMs - v.recvMs > staleMs) { stale.push(code); continue; }
    used[code] = v.snap.time || 0; if (v.snap.time > time) time = v.snap.time;
    [v.snap.bids, v.snap.asks].forEach((levels, side) => {
      for (const [p, s, n, makers] of levels) {
        const at = sides[side].get(p) || [p, 0, 0, []];
        at[1] += s; at[2] += n || 0;
        for (const m of makers || []) {
          const same = m[2] > 0 ? at[3].find(x => !x[0].split('+').includes(code) && String(x[1]).toLowerCase() === String(m[0]).toLowerCase() && x[2] === m[1] && x[3] === m[2]) : null;
          if (same) { same[0] = [...same[0].split('+'), code].sort().join('+'); at[1] -= m[1]; if (n) at[2]--; } else at[3].push([code, m[0], m[1], m[2]]);
        }
        sides[side].set(p, at);
      }
    });
  }
  const finish = (map, cmp) => [...map.values()].map(l => { l[3].sort((a, b) => b[2] - a[2]); return l; }).sort(cmp);
  return { time, bids: finish(sides[0], (a, b) => b[0] - a[0]), asks: finish(sides[1], (a, b) => a[0] - b[0]), venues: used, stale };
}
/** Streamer response codes TradeDesk acts on (§11.5). */
export const STREAMER_CODES = {
  12: 'another connection took over the Schwab streamer (one streamer connection per Schwab login): TradeDesk stays on REST polling and does not take it back by itself — reconnect Schwab to take it back',
  19: 'Schwab streamer symbol limit reached (code 19): these symbols were not subscribed',
  30: 'Schwab stopped streaming (code 30: admin action, inactivity or slowness — typically no subscriptions)',
};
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
  constructor({ api, auth, WebSocketImpl = globalThis.WebSocket, onData = () => {}, onClose = () => {}, onNotice = () => {} }) {
    this.api = api; this.auth = auth; this.WS = WebSocketImpl; this.onData = onData; this.onClose = onClose; this.onNotice = onNotice;
    this.ws = null; this.info = null; this.requestId = 1; this.subs = new Map(); this.open = false;
    this.pref = null; this.login = null; this.closeCode = null; this.sent = new Map(); // requestid → { service, keys } (ADD/SUBS, for code 19)
    this.answers = new Map(); // service|key → Schwab's last answer to an ADD/SUBS for that key: { code, message } (a refusal is not a quiet market)
  }
  async connect() {
    const pref = await this.api.userPreference();
    this.pref = pref;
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
          const code = r.content?.code, msg = r.content?.msg;
          if (r.command === 'LOGIN' && !this.open) {
            clearTimeout(timer);
            if (code === 0 || code == null) {
              this.open = true; this.login = loginFacts(msg); resolve();
              for (const [service, s] of this.subs) if (s.keys.size) this.send(service, 'ADD', { keys: [...s.keys].join(','), fields: s.fields });
            } else { this.closeCode = code; reject(Error(code === 3 ? 'streamer-login-denied' : code === 12 ? 'streamer-taken-over' : code === 30 ? 'streamer-stopped' : 'streamer-login-refused-' + code)); }
          } else if (code === 12 || code === 30) { // the streamer severs the connection (§11.5)
            this.closeCode = code; this.onNotice({ code, service: r.service, message: String(msg ?? '') });
            try { ws.close(); } catch { /* closing */ }
          } else if (code === 19) { // symbol limit: these keys were not subscribed
            const req = this.sent.get(String(r.requestid));
            this.onNotice({ code, service: r.service ?? req?.service, keys: req?.keys ?? [], message: String(msg ?? '') });
          } else if (r.command === 'LOGOUT') { try { ws.close(); } catch { /* closing */ } }
          const asked = r.requestid != null ? this.sent.get(String(r.requestid)) : null;
          if (asked && code != null) for (const k of asked.keys) { this.answers.set(asked.service + '|' + k, { code, message: String(msg ?? '') }); if (this.answers.size > 500) this.answers.delete(this.answers.keys().next().value); }
          if (r.requestid != null) this.sent.delete(String(r.requestid));
        }
        for (const block of m.data || []) this.onData(block.service, Number(block.timestamp) || Date.now(), block.content || []);
      };
    });
  }
  send(service, command, parameters) {
    const i = this.info, requestid = String(this.requestId++);
    if ((command === 'ADD' || command === 'SUBS') && parameters?.keys) { this.sent.set(requestid, { service, keys: String(parameters.keys).split(',') }); if (this.sent.size > 500) this.sent.delete(this.sent.keys().next().value); }
    this.ws?.send(JSON.stringify({ requests: [{ service, command, requestid, SchwabClientCustomerId: i.schwabClientCustomerId, SchwabClientCorrelId: i.schwabClientCorrelId, parameters }] }));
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
  unsubscribe(service, key) { const s = this.subs.get(service); if (!s?.keys.has(key)) return; s.keys.delete(key); if (this.open) this.send(service, 'UNSUBS', { keys: key }); }
  unsubscribeMany(service, keys) { if (!keys.length) return; const s = this.subs.get(service); for (const k of keys) s?.keys.delete(k); if (this.open) this.send(service, 'UNSUBS', { keys: keys.join(',') }); }
  close() { const ws = this.ws; this.ws = null; this.open = false; if (ws) { try { this.info && ws.readyState === 1 && this.send('ADMIN', 'LOGOUT', {}); } catch { /* closing */ } try { ws.close(); } catch { /* closing */ } } }
}

// ---- desk source ------------------------------------------------------------------------------
const SYMBOL = /^[A-Z$/][A-Z0-9.\-]{0,11}$/;
/**
 * The largest bar Schwab has that divides the period a chart asks for (chart-panel historyPeriod): 5 for 5, 30 for 60, 10 for 20, 1 for 6. Bigger
 * bars reach further back (1 minute about six weeks, 5 about seven months, 10 to 30 about eight and a half). Against the sum of Schwab's own
 * 1-minute bars over 8 days on November 3: prices identical in 5,986 bars; volume a few shares higher in 508 of them, 7 at most where measured.
 */
export const historyFrequency = period => [30, 15, 10, 5].find(f => Number.isInteger(period) && period % f === 0) ?? 1;
const SEARCH_TYPES = { ETF: 'ETF', INDEX: 'Index', FUTURE: 'Future', FOREX: 'Forex' };
/** Currency codes, to tell a pair from a preferred share: EUR/USD against JPM/PRJ have the same shape. */
const CURRENCIES = new Set(['USD', 'EUR', 'JPY', 'GBP', 'AUD', 'CAD', 'CHF', 'NZD', 'HKD', 'SGD', 'SEK', 'NOK', 'DKK', 'MXN', 'ZAR', 'TRY', 'PLN', 'CZK', 'HUF', 'CNH', 'CNY', 'THB', 'ILS', 'RON', 'RUB', 'INR', 'KRW', 'BRL']);
/** A stock Schwab writes with a slash: class shares and preferreds (BRK/B, BF/B, JPM/PRJ). Seen as EQUITY November 3, where BRK.B is an invalid symbol. */
export const slashedStock = sym => { const m = /^([A-Z][A-Z0-9]{0,5})\/([A-Z]{1,4})$/.exec(String(sym)); return Boolean(m) && !(CURRENCIES.has(m[1]) && CURRENCIES.has(m[2])); };
/** A future, a currency pair or the like: details and quotes through Schwab, not yet a market on the desk. */
export const quoteOnlySymbol = sym => String(sym).includes('/') && !slashedStock(sym);
/** A search term with a slash and no spaces names a future, a pair or a slashed stock. Only such a term lists futures and pairs, so a stock search is not crowded by them. */
const quoteOnlyTerm = term => String(term).includes('/') && !/\s/.test(term);
/** Sort key of a future's symbol by its expiry; anything else sorts last in its given order. */
const FUTURE_MONTHS = 'FGHJKMNQUVXZ';
const futureRoot = sym => /^(\/[A-Z0-9]+?)[FGHJKMNQUVXZ]\d{2}$/.exec(sym)?.[1] ?? null;
const contractOrder = sym => { const m = /^\/[A-Z0-9]+([FGHJKMNQUVXZ])(\d{2})$/.exec(sym); return m ? Number(m[2]) * 12 + FUTURE_MONTHS.indexOf(m[1]) : Infinity; };
const LOGIN_EXPIRED = 'Schwab login expired — run TradeDesk.cmd schwab-login';

/**
 * Futures at Schwab. A market keeps the desk's own name (CME:ESZ6), so the desk's tables for tick, point value and session apply; the
 * connection speaks Schwab's name (/ESZ26) underneath. Schwab's replies name these four venues; asked on November 3, 2026, it had nothing
 * for ICE (/KC, /CC, /SB, /CT, /DX), CFE (/VX) or Eurex (/FDAX, /FESX, /FGBL).
 */
const FUTURE_VENUES = { XCME: 'CME', XCBT: 'CBOT', XNYM: 'NYMEX', XCEC: 'COMEX' };
const FUTURE_EXCHANGES = new Set(Object.values(FUTURE_VENUES));
/** LEVELONE_FUTURES and CHART_FUTURES fields the desk reads: see futureFields and futureChartBar. */
const FUTURE_QUOTE_FIELDS = '0,1,2,3,4,5,8,9,10,11,12,13,14,18,19,22,23,24';
const FUTURE_CHART_FIELDS = '0,1,2,3,4,5,6';
/**
 * Currency pairs (real replies, November 4, 2026). A market is schwab|FX:EUR/USD. LEVELONE_FOREX fields the desk reads: see forexFields. The stream's close
 * (field 12) is wrong (EUR/USD 1.1599 with the real close 1.11847), so are its net changes, its tick (0 for USD/HKD) and its digits (always 2); its open
 * differs from REST's. So the open and close come from REST (pollPairs), and the price grid is the desk's own rule (src/core/instrument.mjs).
 */
const FOREX_QUOTE_FIELDS = '0,1,2,3,8,9,10,11,29';
const PAIR = /^[A-Z]{3}\/[A-Z]{3}$/;
const yearOf = nowMs => Number(nyDate(nowMs).slice(0, 4));
/** The desk's contract name as Schwab writes it: ESZ6 is /ESZ26, in the same years the desk's table reads for a one-digit year. Null for anything else. */
export function schwabFutureName(symbol, nowMs) {
  const p = parseFutureSymbol(String(symbol ?? '').toUpperCase()); if (!p) return null;
  if (p.year.length === 2) return '/' + p.root + p.month + p.year;
  let y = yearOf(nowMs) - 1; while (y % 10 !== Number(p.year)) y++;
  return '/' + p.root + p.month + String(y % 100).padStart(2, '0');
}
/** Schwab's name as the desk writes it: /ESZ26 is ESZ6. A year the desk's table would not read from one digit keeps both digits. Null for anything else. */
export function deskFutureSymbol(name, nowMs) {
  const m = /^\/([A-Z0-9]+?)([FGHJKMNQUVXZ])(\d{2})$/.exec(String(name ?? '').toUpperCase()); if (!m) return null;
  const year = 2000 + Number(m[3]), one = m[1] + m[2] + (year % 10), info = contractInfo(one, { today: new Date(nowMs) });
  return info.status !== 'ambiguous' && info.year === year ? one : m[1] + m[2] + m[3];
}
/** The future in a /quotes reply: a root (/ES) comes back under its contract (/ESZ26); an unknown or expired contract comes back as errors.invalidSymbols. */
const futureRowOf = reply => Object.values(reply ?? {}).find(x => x?.assetMainType === 'FUTURE') ?? null;
/**
 * How long after a session reopens an unchanged close the desk has only just seen stays undated. A future: the latest final settlement recorded
 * was about 2 h 25 m after a 17:00 CT reopen. A pair: Schwab holds yesterday's close through the hour's pause after the roll, and the desk reads the
 * new one on its once-a-minute poll (first seen 60 m 35 s after the roll on November 4), so this leaves a few minutes beyond the pause.
 */
const CLOSE_UNCERTAIN_MS = 3 * 3600e3, PAIR_CLOSE_UNCERTAIN_MS = 65 * 60e3;
/**
 * The date of a future's close (LEVELONE_FUTURES field 14, closePrice), which Schwab sends undated: before this session's regular close it
 * is the previous trading date's. A change after that close is today's. A value first seen then can't be dated, as with a stock (quoteCloseDate).
 * Nor can one first seen in the hours after the session reopens: Schwab changes the value with the final settlement, which came about 1 to 2.5 hours
 * after a 17:00 CT reopen on the weeknights recorded, so until then it may still be the day before's (docs/LIVE_PROTOCOL.md#schwab-futures).
 */
export function futureCloseDate(session, tMs, previousValue, value) {
  const changed = previousValue > 0 && previousValue !== value;
  if (tMs < rthWindow(session, tMs)[1]) {
    const open = sessionStart(session, tMs);
    return changed || tMs >= open + (session === 'FX' ? PAIR_CLOSE_UNCERTAIN_MS : CLOSE_UNCERTAIN_MS) ? tradingDate(session, open - 1) : '';
  }
  return changed ? tradingDate(session, tMs) : '';
}

/**
 * Equities/ETFs (exchange "US") from Schwab, speaking the same line protocol as the Rithmic
 * bridge: 'BB' best bid/offer, 'LP' last price (level 1: no trade size or aggressor), 'TV' day
 * volume, 'HI'/'LO'/'OP' regular-session high/low/open, 'SP' previous close, 'MB' one-minute
 * bars, 'QI' level-2 book images (only with level2Permissions: the NYSE and Nasdaq books merged per price, with each
 * level's market makers — docs/LIVE_PROTOCOL.md#schwab-books), plus history bars, search and
 * reference rows. Streams when the streamer is available, otherwise polls quotes (every 2 s).
 * Entitlement and data-state facts (LOGIN status, offers, real-time/delayed per symbol, security
 * status, market hours, streamer notices) go to the desk as one 'SCAP' line whenever they change.
 */
export class SchwabSource {
  constructor({ store, fetch: fetchImpl, WebSocketImpl, urls = SCHWAB_URLS, pollMs = 2000, minutePollMs = 60000, now = () => Date.now(), retryDelays = [5, 10, 30, 60], chartEquityLayout = null, log = text => console.log(text), factsDelayMs = 200, bookStaleMs = BOOK_STALE_MS, bookFactsMs = 30000, bookTickMs = 5000, bookCoalesceMs = 1000 }) {
    this.auth = new SchwabAuth({ store, fetch: fetchImpl, urls, now });
    this.api = new SchwabApi(this.auth, { fetch: fetchImpl, urls, now });
    this.WebSocketImpl = WebSocketImpl; this.pollMs = pollMs; this.now = now; this.retryDelays = retryDelays;
    this.listeners = new Set(); this.subs = new Set(); this.wanted = false; this.stream = null; this.mode = 'stopped';
    this.quote = new Map(); this.timers = []; this.retryTimer = null; this.attempt = 0; this.store = store;
    this.minutePollMs = minutePollMs; this.lastMinute = new Map(); // symbol → start (ms) of the newest minute bar emitted while polling
    this.pc = new Map(); this.pcToday = ''; // symbol → { history, dailyBars, quote, sent }: the previous-close inputs (resolvePreviousClose) and the last 'SP' sent; pcToday: the trading date the lines were last resolved for
    this.named = new Map(); // Schwab's contract name → { key, exchange, symbol, root }: the desk market it feeds
    this.fop = new Map(); // futures option key → Set of record listeners (LEVELONE_FUTURES_OPTIONS; streamer only)
    this.opt = new Map(); // option key → Set of record listeners (LEVELONE_OPTIONS; streamer only)
    this.demand = new Map(); // service|key → { service, key, fields, parse, latest, at, waiters, idle } (screeners and option books, while asked for)
    this.log = log; this.chartLayout = CHART_EQUITY_LAYOUTS[chartEquityLayout] ? chartEquityLayout : 'legacy'; this.layoutPinned = Boolean(CHART_EQUITY_LAYOUTS[chartEquityLayout]); this.layoutCheck = { state: 'waiting', frames: 0 };
    this.calendar = new MarketCalendar(this.api, { now });
    // Live hours for the exchange calendar (installed by the desk while Schwab is connected; DeskService.useSchwabHours).
    this.hours = new SchwabHoursProvider(this.calendar, { onChange: (date, row) => this.onHours?.(date, row) });
    // Level 2: per symbol, each venue's latest snapshot (code → { snap, recvMs, count, gapMs }) and whether an image with levels was ever emitted.
    // bookEmpty: symbols whose last emitted image had no levels (an empty image is emitted once, not every arrival); bookFactsAt: the last periodic facts refresh (ms).
    this.books = new Map(); this.bookSeen = new Set(); this.bookEmpty = new Set(); this.bookStaleMs = bookStaleMs; this.bookFactsMs = bookFactsMs; this.bookTickMs = bookTickMs; this.bookFactsAt = 0;
    // One merged image per symbol per bookCoalesceMs at most: an arrival inside the window updates the image that goes out at its end (bookPending: symbol → timer; bookLastEmit: symbol → ms).
    this.bookCoalesceMs = bookCoalesceMs; this.bookLastEmit = new Map(); this.bookPending = new Map();
    this.facts = { login: null, level2: null, mktData: null, delayed: {}, quotes: {}, chartLayout: { reads: this.chartLayout, matched: null }, notice: null, symbolLimit: null, hours: null, books: {}, bookStaleMs, at: null };
    this.factsDelayMs = factsDelayMs; this.factsTimer = null;
  }
  /** Settings (settings.schwab): chartEquityLayout 'docs' or 'legacy' pins the layout; absent: start on 'legacy', follow the live check. */
  configure(settings = {}) {
    if (CHART_EQUITY_LAYOUTS[settings?.chartEquityLayout]) { this.chartLayout = settings.chartEquityLayout; this.layoutPinned = true; this.facts.chartLayout.reads = this.chartLayout; this.noteFacts(); }
  }
  /** True while the streamer is logged in (futures options are streamed only; there is no futures-option chain request). */
  streaming() { return Boolean(this.stream?.open); }
  /** Level-2 entitlement from userPreference offers: true, false, or null (not known yet). */
  level2() { return this.facts.level2; }
  /**
   * Stream LEVELONE_FUTURES_OPTIONS for `keys` ('./' + code + month + YY + C/P + strike); `onRecord(fields, ts)`
   * gets each record's named fields (futuresOptionFields). Returns release(keys = all of them). Subscriptions
   * are kept and re-sent when the streamer reconnects.
   */
  watchFuturesOptions(keys, onRecord) { return this.watchKeys(this.fop, 'LEVELONE_FUTURES_OPTIONS', FUTURES_OPTION_FIELDS, keys, onRecord); }
  /** Stream LEVELONE_OPTIONS for Schwab option symbols (OPTION_SYMBOL); same contract as watchFuturesOptions (records: optionFields). */
  watchOptions(keys, onRecord) { return this.watchKeys(this.opt, 'LEVELONE_OPTIONS', OPTION_FIELDS, keys.filter(k => OPTION_SYMBOL.test(k)), onRecord); }
  watchKeys(map, service, fields, keys, onRecord) {
    const added = [];
    for (const k of keys) { let set = map.get(k); if (!set) { map.set(k, set = new Set()); added.push(k); } set.add(onRecord); }
    if (this.stream) this.stream.subscribeMany(service, added, fields);
    return (subset = keys) => {
      const gone = [];
      for (const k of subset) { const set = map.get(k); if (!set) continue; set.delete(onRecord); if (!set.size) { map.delete(k); gone.push(k); } }
      if (this.stream) this.stream.unsubscribeMany(service, gone);
    };
  }
  onLine(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(line) { for (const fn of this.listeners) fn(line); }
  async ready() { return this.store.available(); }
  status(state, reason, detail = null) { this.mode = state; this.emit(['S', state, reason, detail]); }
  /** Facts changed: one 'SCAP' line shortly after (several changes in one burst → one line). */
  noteFacts() {
    if (this.factsTimer) return;
    this.factsTimer = setTimeout(() => { this.factsTimer = null; this.emitFacts(); }, this.factsDelayMs);
  }
  emitFacts() { this.facts.at = this.now(); this.emit(['SCAP', structuredClone(this.facts)]); }
  async start() {
    if (this.wanted) return; this.wanted = true;
    this.status('connecting', 'schwab-login', null);
    const state = await this.auth.load();
    if (state === 'login-needed') { this.wanted = false; this.status('stopped', 'login-needed', 'Schwab login needed — run TradeDesk.cmd schwab-login'); return; }
    try { await this.auth.accessToken(); }
    catch (e) { this.wanted = false; this.status('stopped', e.message === 'login-needed' ? 'login-needed' : 'token-renewal-failed', e.message === 'login-needed' ? LOGIN_EXPIRED : String(e.message)); return; }
    // Keep the access token renewed ahead of expiry (Schwab: 30 minutes).
    this.timers.push(setInterval(() => { void this.auth.accessToken().catch(e => { if (e.message === 'login-needed') { this.status('stopped', 'login-needed', LOGIN_EXPIRED); void this.stop(true); } }); }, 60e3));
    this.timers.push(setInterval(() => { if (this.wanted && !this.stream?.open) void this.poll(); }, this.pollMs));
    // Without the streamer, minute bars (volume per minute) come from price history once a minute.
    this.timers.push(setInterval(() => { if (this.wanted && !this.stream?.open) void this.pollMinutes(); }, this.minutePollMs));
    // Market hours (today's, cached per day) and the open/closed phase, refreshed each minute.
    this.timers.push(setInterval(() => { if (this.wanted) { void this.refreshHours(); this.pcDayRoll(); void this.pollPairs(); } }, 60e3));
    // Books: a venue that fell silent goes stale without an arrival to notice it — the tick expires an image whose every venue is
    // stale and refreshes the venue facts (states at once, the rates every bookFactsMs).
    this.timers.push(setInterval(() => { if (this.wanted && this.books.size) this.bookTick(); }, this.bookTickMs));
    this.hours.start(); // answers the exchange calendar for today … +1 year from fetched days (the next 7 are fetched now)
    void this.refreshHours();
    await this.openStream();
  }
  /** Today's market hours from Schwab (F18.01/F18.02) and each product's phase now; the configured table when unavailable. */
  async refreshHours() {
    const now = this.now(), day = await this.calendar.day(nyDate(now)).catch(() => null);
    if (this.hours.active) this.hours.want(...Array.from({ length: 8 }, (_, k) => nyDate(Date.parse(nyDate(now) + 'T12:00:00Z') + k * 86400e3)));
    const products = {};
    for (const [market, list] of Object.entries(day?.hours || {})) for (const [product, d] of Object.entries(list)) products[market + ':' + product] = { name: d.name, isOpen: d.isOpen, phase: hoursPhase(d, now), sessions: d.sessions };
    const next = day ? { date: day.date, source: 'schwab', fetchedAt: day.fetchedAt, products } : { date: nyDate(now), source: 'configured', reason: this.calendar.error() ? 'Schwab market hours unavailable: ' + this.calendar.error() : 'Schwab market hours not fetched', products: {} };
    if (JSON.stringify(next) !== JSON.stringify(this.facts.hours)) { this.facts.hours = next; this.noteFacts(); }
    return next;
  }
  async openStream() {
    if (!this.wanted || !this.WebSocketImpl) { this.status('connected', 'login-complete', 'schwab-rest-polling'); return; }
    const stream = new SchwabStream({ api: this.api, auth: this.auth, WebSocketImpl: this.WebSocketImpl, onData: (s, ts, c) => this.data(s, ts, c), onClose: () => this.streamClosed(stream), onNotice: n => this.notice(n) });
    for (const sym of this.subs) this.subscribeLive(stream, sym);
    stream.subscribeMany('LEVELONE_FUTURES_OPTIONS', [...this.fop.keys()], FUTURES_OPTION_FIELDS);
    stream.subscribeMany('LEVELONE_OPTIONS', [...this.opt.keys()], OPTION_FIELDS);
    for (const e of this.demand.values()) stream.subscribe(e.service, e.key, e.fields);
    try {
      await stream.connect();
      // A key dropped while this connection was logging in was subscribed with it: released now.
      for (const service of ON_DEMAND_SERVICES) for (const key of [...(stream.subs.get(service)?.keys ?? [])]) if (!this.demand.has(service + '|' + key)) stream.unsubscribe(service, key);
      this.entitlement(stream);
      if (!this.wanted) { stream.close(); return; }
      this.stream = stream; this.attempt = 0;
      // A market added while this connection was logging in wasn't in its list.
      for (const sym of this.subs) if (!stream.subs.get(this.liveService(sym))?.keys.has(sym)) this.subscribeLive(stream, sym);
      if (this.facts.level2) for (const sym of this.subs) this.subscribeBooks(sym); // level 2 only when entitled
      this.status('connected', 'login-complete', 'schwab-stream');
    } catch (e) {
      stream.close(); this.entitlement(stream);
      if (e.message === 'streamer-login-denied') { try { await this.auth.renew(); } catch { /* reported by the renewal timer */ } }
      if (e.message === 'streamer-taken-over') { this.takenOver(); return; }
      this.status('connected', 'login-complete', 'schwab-rest-polling (' + (e.message === 'streamer-stopped' ? STREAMER_CODES[30] : e.message) + ')');
      this.scheduleRetry();
    }
  }
  /** Entitlement facts from the streamer bootstrap: userPreference offers and the LOGIN status (PN/NP/PP). */
  entitlement(stream) {
    if (stream.pref) Object.assign(this.facts, entitlementFacts(stream.pref));
    if (stream.login) this.facts.login = { ...stream.login, text: stream.login.status ? LOGIN_STATUS_TEXT[stream.login.status] : 'not stated (no entitlement: NFL/delayed quotes)' };
    this.noteFacts();
  }
  /** Streamer notices: 12 (connection taken over), 19 (symbol limit), 30 (streaming stopped). */
  notice(n) {
    const text = STREAMER_CODES[n.code] || 'Schwab streamer code ' + n.code;
    if (n.code === 19) {
      this.facts.symbolLimit = { service: n.service ?? null, keys: (n.keys || []).slice(0, 50), count: (n.keys || []).length, at: this.now(), message: n.message || '' };
      this.log('[desk] schwab ' + text + ' — ' + (n.service || 'service unknown') + ': ' + (n.keys || []).slice(0, 10).join(',') + ((n.keys || []).length > 10 ? ' …' : '') + (n.message ? ' (' + n.message + ')' : ''));
    } else {
      this.facts.notice = { code: n.code, text, message: n.message || '', at: this.now() };
      this.log('[desk] schwab streamer closed: ' + text + (n.message ? ' (' + n.message + ')' : ''));
    }
    this.noteFacts();
  }
  takenOver() {
    this.facts.notice = { code: 12, text: STREAMER_CODES[12], message: '', at: this.now() }; this.noteFacts();
    clearTimeout(this.retryTimer); // no automatic retry: a retry would close the other connection in turn
    this.status('connected', 'login-complete', 'schwab-rest-polling (' + STREAMER_CODES[12] + ')');
  }
  streamClosed(stream) {
    if (this.stream && this.stream !== stream) return;
    this.stream = null; this.resetBooks();
    if (!this.wanted) return;
    if (stream?.closeCode === 12) { this.takenOver(); return; }
    this.status('connected', 'login-complete', 'schwab-rest-polling (' + (stream?.closeCode === 30 ? STREAMER_CODES[30] : 'stream closed') + ')');
    this.scheduleRetry();
  }
  scheduleRetry() {
    clearTimeout(this.retryTimer); if (!this.wanted) return;
    const delay = this.retryDelays[Math.min(this.attempt++, this.retryDelays.length - 1)];
    this.retryTimer = setTimeout(() => { if (this.wanted && !this.stream) void this.openStream(); }, delay * 1000);
  }
  async stop(silent = false) {
    this.wanted = false; for (const t of this.timers) clearInterval(t); this.timers = []; clearTimeout(this.retryTimer); this.hours.stop();
    clearTimeout(this.factsTimer); this.factsTimer = null;
    for (const e of this.demand.values()) { clearTimeout(e.idle); for (const fn of e.waiters.splice(0)) fn(); } this.demand.clear();
    this.stream?.close(); this.stream = null; this.resetBooks();
    if (!silent) this.status('stopped', 'operator-stop', 'schwab');
  }
  /** A market's level 1 and minute bars on a stream connection. */
  subscribeLive(stream, sym) {
    if (this.isPair(sym)) { stream.subscribe('LEVELONE_FOREX', sym, FOREX_QUOTE_FIELDS); return; }
    if (this.named.has(sym)) { stream.subscribe('LEVELONE_FUTURES', sym, FUTURE_QUOTE_FIELDS); stream.subscribe('CHART_FUTURES', sym, FUTURE_CHART_FIELDS); return; }
    stream.subscribe('LEVELONE_EQUITIES', sym, EQUITY_QUOTE_FIELDS); stream.subscribe('CHART_EQUITY', sym, EQUITY_CHART_FIELDS);
  }
  unsubscribeLive(stream, sym) {
    if (this.isPair(sym)) { stream.unsubscribe('LEVELONE_FOREX', sym); return; }
    if (this.named.has(sym)) { stream.unsubscribe('LEVELONE_FUTURES', sym); stream.unsubscribe('CHART_FUTURES', sym); return; }
    stream.unsubscribe('LEVELONE_EQUITIES', sym); stream.unsubscribe('CHART_EQUITY', sym); for (const s of BOOK_SERVICES) stream.unsubscribe(s, sym);
  }
  isPair(sym) { return this.named.get(sym)?.exchange === 'FX'; }
  /** The stream service holding a market's quotes. */
  liveService(sym) { return this.isPair(sym) ? 'LEVELONE_FOREX' : this.named.has(sym) ? 'LEVELONE_FUTURES' : 'LEVELONE_EQUITIES'; }
  /** The desk market a Schwab symbol feeds, and the name its facts are kept under: what the page looks up from a market id. */
  keyOf(sym) { return this.named.get(sym)?.key ?? 'US:' + sym; }
  factKey(sym) { return this.named.get(sym)?.symbol ?? sym; }
  sessionOf(sym) { const f = this.named.get(sym); return f ? sessionKey(f.exchange, f.root) : 'US'; }
  /** Schwab's name for a desk future; null on an exchange Schwab does not carry. */
  futureName(exchange, symbol) { return FUTURE_EXCHANGES.has(exchange) ? schwabFutureName(symbol, this.now()) : null; }
  subscribeBooks(sym) { if (this.named.has(sym)) return; if (this.stream && this.facts.level2 === true) for (const s of BOOK_SERVICES) this.stream.subscribe(s, sym, BOOK_FIELDS); }
  /** Streamer data blocks → desk lines. Fields arrive only when they change. */
  data(service, ts, content) {
    if (ON_DEMAND_SERVICES.includes(service)) {
      for (const r of content) { const e = this.demand.get(service + '|' + String(r.key || '').toUpperCase()); if (!e) continue; const parsed = e.parse(r); if (!parsed) continue; e.latest = parsed; e.at = ts; for (const fn of e.waiters.splice(0)) fn(); }
      return;
    }
    if (service === 'LEVELONE_FUTURES_OPTIONS' || service === 'LEVELONE_OPTIONS') {
      const [map, parse] = service === 'LEVELONE_OPTIONS' ? [this.opt, optionFields] : [this.fop, futuresOptionFields];
      for (const r of content) { const f = parse(r), set = map.get(f.key); if (set) for (const fn of set) fn(f, ts); }
      return;
    }
    for (const r of content) {
      const sym = String(r.key || '').toUpperCase(); if (!sym || !this.subs.has(sym)) continue;
      if (service === 'LEVELONE_EQUITIES') this.level1(sym, equityFields(r), ts);
      else if (service === 'LEVELONE_FUTURES') this.level1(sym, futureFields(r), ts);
      else if (service === 'LEVELONE_FOREX') this.level1(sym, forexFields(r), ts);
      else if (service === 'CHART_EQUITY') this.chartBar(sym, r, ts);
      else if (service === 'CHART_FUTURES') { const b = futureChartBar(r); if (b) this.emit(['MB', this.keyOf(sym), b.time * 1000, b.open, b.high, b.low, b.close, b.volume]); }
      else if (BOOK_SERVICES.includes(service)) this.book(service, sym, r, ts);
    }
  }
  /** CHART_EQUITY → 'MB' under the configured layout; the first live frames are checked against both layouts (logged once). */
  chartBar(sym, r, ts) {
    if (this.layoutCheck.state === 'waiting' && this.layoutCheck.frames++ < 200) {
      const m = chartLayoutsMatching(r, ts);
      if (m.length === 1 || this.layoutCheck.frames === 200) {
        const matched = m.length === 1 ? m[0] : null, minute = chartEquityBar(r, 'docs')?.time;
        this.layoutCheck = { state: 'done', matched };
        const adopt = matched && matched !== this.chartLayout && !this.layoutPinned, before = this.chartLayout;
        if (adopt) this.chartLayout = matched;
        this.facts.chartLayout = { reads: this.chartLayout, matched, symbol: sym, at: this.now() }; this.noteFacts();
        this.log('[desk] schwab CHART_EQUITY layout check: first live frame (' + sym + (minute ? ' ' + new Date(minute).toISOString().slice(0, 16) + 'Z' : '') + ') matches '
          + (matched ? '"' + matched + '" (' + CHART_EQUITY_LAYOUTS[matched].label + ')' : 'neither layout in 200 frames') + '; the desk reads "' + this.chartLayout + '"'
          + (adopt ? ' (switched from "' + before + '": no layout pinned in settings.schwab.chartEquityLayout)' : '')
          + (matched && matched !== this.chartLayout ? ' — MISMATCH: settings.schwab.chartEquityLayout pins "' + this.chartLayout + '"; set it to "' + matched + '" or remove it' : ''));
      }
    }
    const b = chartEquityBar(r, this.chartLayout);
    if (b) this.emit(['MB', 'US:' + sym, b.time * 1000, b.open, b.high, b.low, b.close, b.volume ?? 0]);
  }
  /**
   * BOOK snapshot (one venue) → the symbol's merged 'QI' image of every venue's latest snapshot (mergeBooks: sizes and
   * market-maker counts summed per price; a venue silent for bookStaleMs leaves the merge). Each level is
   * [price, size, count, 0, makers] — makers [venue, id, size, quoteTimeUs], largest first — and field 6 names the venues in
   * the image with their snapshot times (µs); old readers use fields 0–3 of a level and ignore field 6
   * (docs/LIVE_PROTOCOL.md#schwab-books). Empty snapshots before the first level of a symbol are not images (as before).
   */
  book(service, sym, r, ts) {
    const venue = BOOK_VENUES[service]; if (!venue || !this.wanted) return; // a record a closing socket still delivers after stop() must not revive the symbol's book
    const snap = bookSnapshot(r), now = this.now();
    let perVenue = this.books.get(sym); if (!perVenue) this.books.set(sym, perVenue = new Map());
    const prev = perVenue.get(venue), gap = prev ? now - prev.recvMs : null;
    // gapMs: the inter-arrival time smoothed (EMA, weight 0.2) — the measured snapshot rate the facts report; a silence past the staleness window starts it over.
    perVenue.set(venue, { snap, recvMs: now, count: (prev?.count || 0) + 1, gapMs: gap == null || gap > this.bookStaleMs ? null : prev.gapMs == null ? gap : Math.round(prev.gapMs * 0.8 + gap * 0.2) });
    if (this.bookFacts(now, sym)) this.noteFacts();
    const since = now - (this.bookLastEmit.get(sym) ?? -Infinity);
    if (since >= this.bookCoalesceMs) { clearTimeout(this.bookPending.get(sym)); this.bookPending.delete(sym); this.emitBook(sym, ts); return; } // a timer due this instant would send the same image again
    // Inside the window: the merged image goes out at the window's end with every venue's latest snapshot (one line a second per symbol, as each venue sends).
    if (!this.bookPending.has(sym)) this.bookPending.set(sym, setTimeout(() => { this.bookPending.delete(sym); if (this.books.has(sym)) this.emitBook(sym, null); }, this.bookCoalesceMs - since));
  }
  /** The symbol's merged image now (mergeBooks over its venues' latest snapshots). An empty merge is an image only while the book shows levels. */
  emitBook(sym, ts) {
    const now = this.now(), perVenue = this.books.get(sym); if (!perVenue) return;
    const merged = mergeBooks(perVenue, now, this.bookStaleMs), empty = !merged.bids.length && !merged.asks.length;
    if (empty && (!this.bookSeen.has(sym) || this.bookEmpty.has(sym))) return; // nothing to show and nothing shown: no image
    this.bookSeen.add(sym); if (empty) this.bookEmpty.add(sym); else this.bookEmpty.delete(sym);
    const level = ([p, s, n, makers]) => [p, s, n, 0, makers.map(([v, id, size, t]) => [v, id, size, t * 1000])];
    const venues = {}; for (const [code, t] of Object.entries(merged.venues)) venues[code] = t * 1000;
    this.bookLastEmit.set(sym, now);
    this.emit(['QI', 'US:' + sym, 0, (merged.time || ts || now) * 1000, merged.bids.map(level), merged.asks.map(level), venues]);
  }
  /** An empty image for a symbol whose image had levels: the book is gone (every venue stale, or the connection ended). Emitted once. */
  emptyBook(sym, nowMs) {
    clearTimeout(this.bookPending.get(sym)); this.bookPending.delete(sym);
    if (!this.bookSeen.has(sym) || this.bookEmpty.has(sym)) return;
    this.bookEmpty.add(sym); this.bookLastEmit.set(sym, nowMs); this.emit(['QI', 'US:' + sym, 0, nowMs * 1000, [], [], {}]);
  }
  /**
   * The timer (bookTickMs): a symbol whose every venue is stale gets its empty image now (an arrival would have dropped the
   * stale venues; without arrivals nothing else would), and the venue facts go out when a state changed or bookFactsMs passed.
   */
  bookTick() {
    const now = this.now(); let changed = false;
    for (const [sym, perVenue] of this.books) {
      if (this.bookFacts(now, sym)) changed = true;
      if ([...perVenue.values()].every(v => now - v.recvMs > this.bookStaleMs)) this.emptyBook(sym, now);
    }
    if (changed || now - this.bookFactsAt >= this.bookFactsMs) { this.bookFactsAt = now; this.noteFacts(); }
  }
  /**
   * facts.books[symbol][venue] = { state ('delivering' | 'stale'), snapshots, lastMs, gapMs (smoothed inter-arrival, ms),
   * levels [bids, asks] of the latest snapshot }, so the live check sees which venues deliver and how often. Returns true when
   * a venue first appears or changes state (the caller sends the facts then; the rates ride on the periodic refresh).
   */
  bookFacts(now, sym) {
    const perVenue = this.books.get(sym); if (!perVenue) return false;
    const before = this.facts.books[sym], next = {};
    for (const [code, v] of perVenue) next[code] = { state: now - v.recvMs > this.bookStaleMs ? 'stale' : 'delivering', snapshots: v.count, lastMs: v.recvMs, gapMs: v.gapMs, levels: [v.snap.bids.length, v.snap.asks.length] };
    this.facts.books[sym] = next;
    return !before || Object.keys(next).some(c => next[c].state !== before[c]?.state) || Object.keys(before).length !== Object.keys(next).length;
  }
  /**
   * The streamer connection ended (closed or stopped): every venue must deliver again before it counts — an old venue's
   * snapshot must not be added to a new connection's first image — so the per-venue state and facts go, and each symbol
   * that showed levels gets its empty image.
   */
  resetBooks() {
    const now = this.now();
    for (const sym of this.books.keys()) this.emptyBook(sym, now);
    for (const t of this.bookPending.values()) clearTimeout(t);
    this.books.clear(); this.bookSeen.clear(); this.bookEmpty.clear(); this.bookPending.clear(); this.bookLastEmit.clear();
    if (Object.keys(this.facts.books).length) { this.facts.books = {}; this.noteFacts(); }
  }
  level1(sym, q, ts) {
    const key = this.keyOf(sym), fact = this.factKey(sym), future = this.named.get(sym), prev = this.quote.get(sym) || {}, cur = { ...prev };
    for (const [k, v] of Object.entries(q)) if (k !== 'delayed' && k !== 'status' && v != null && Number.isFinite(Number(v))) cur[k] = Number(v);
    this.quote.set(sym, cur);
    const t = (cur.quoteTime || ts) * 1000;
    if (cur.bid !== prev.bid || cur.bidSize !== prev.bidSize) this.emit(['BB', key, 'B', cur.bid > 0 ? cur.bid : null, cur.bidSize ?? 0, 0, 0, t, 'U']);
    if (cur.ask !== prev.ask || cur.askSize !== prev.askSize) this.emit(['BB', key, 'A', cur.ask > 0 ? cur.ask : null, cur.askSize ?? 0, 0, 0, t, 'U']);
    if (cur.last > 0 && (cur.last !== prev.last || cur.tradeTime !== prev.tradeTime)) this.emit(['LP', key, cur.last, (cur.tradeTime || ts) * 1000]);
    if (cur.volume != null && cur.volume !== prev.volume) this.emit(['TV', key, cur.volume, t, 'U']);
    // Regular-session high/low/open (0 = none yet); the previous close (Schwab field 12 / closePrice, undated) is one input of the 'SP' line.
    for (const [f, line] of [['high', 'HI'], ['low', 'LO'], ['open', 'OP']]) if (cur[f] > 0 && cur[f] !== prev[f]) this.emit([line, key, cur[f], t, 'U']);
    if (future) {
      // A close that couldn't be dated gets its date once it can be (futureCloseDate): the next quote after the uncertain time ends.
      const changed = cur.close > 0 && cur.close !== prev.close;
      if (changed || (cur.close > 0 && prev.closeDate === '')) {
        cur.closeDate = futureCloseDate(this.sessionOf(sym), this.now(), changed ? prev.close ?? null : null, cur.close);
        if (changed || cur.closeDate) this.emit(['SP', key, cur.close, 'previous-close', cur.closeDate, t, 'U']);
      }
      if (cur.openInterest >= 0 && cur.openInterest !== prev.openInterest) this.emit(['OI', key, cur.openInterest, t]);
    } else if (cur.close > 0 && cur.close !== prev.close) { this.pcState(sym).quote = { value: cur.close, date: quoteCloseDate(this.now(), prev.close ?? null, cur.close) }; this.emitPreviousClose(sym, t); }
    else this.pcDayRoll();
    // Per-symbol facts: real time (SIP) or delayed/NFL, security status, mark, net change, last size.
    const f = this.facts.quotes[fact] || {}, next = { ...f };
    if (typeof q.status === 'string') next.status = q.status;
    for (const k of ['mark', 'netChange', 'lastSize']) if (cur[k] != null) next[k] = cur[k];
    const delayedChanged = typeof q.delayed === 'boolean' && this.facts.delayed[fact] !== q.delayed;
    if (delayedChanged) this.facts.delayed[fact] = q.delayed;
    if (delayedChanged || next.status !== f.status) { this.facts.quotes[fact] = next; this.noteFacts(); } else this.facts.quotes[fact] = next; // mark/net change ride along with the next fact change
  }
  async poll() {
    if (!this.subs.size || this.polling) return; this.polling = true;
    try {
      const res = await this.api.quotes([...this.subs]);
      for (const [sym, row] of Object.entries(res || {})) {
        const q = row?.quote; if (!q || !this.subs.has(sym.toUpperCase())) continue; // removed while this was asked
        if (this.isPair(sym.toUpperCase())) { this.level1(sym.toUpperCase(), pairQuote(row), Date.now()); continue; }
        const status = typeof q.securityStatus === 'string' ? q.securityStatus : undefined;
        // REST quotes carry `realtime` (true = real time); the stream's `delayed` flag is its opposite.
        this.level1(sym.toUpperCase(), { bid: q.bidPrice, ask: q.askPrice, last: q.lastPrice, bidSize: q.bidSize, askSize: q.askSize, volume: q.totalVolume, quoteTime: q.quoteTime, tradeTime: q.tradeTime,
          high: q.highPrice, low: q.lowPrice, open: q.openPrice, close: q.closePrice, openInterest: q.openInterest, mark: q.mark, netChange: q.netChange, lastSize: q.lastSize, status, delayed: typeof row.realtime === 'boolean' ? !row.realtime : undefined }, Date.now());
      }
    } catch (e) { if (e.message === 'login-needed') { this.status('stopped', 'login-needed', LOGIN_EXPIRED); void this.stop(true); } }
    finally { this.polling = false; }
  }
  /** While streaming: the open and close of the pairs from REST, once a minute. The stream's are not the real ones. */
  async pollPairs() {
    const pairs = [...this.subs].filter(sym => this.isPair(sym)); if (!pairs.length || !this.stream || this.pollingPairs) return; this.pollingPairs = true;
    try {
      const res = await this.api.quotes(pairs);
      for (const [sym, row] of Object.entries(res || {})) { const q = row?.quote, s = sym.toUpperCase(); if (q && this.subs.has(s) && this.isPair(s)) this.level1(s, { open: q.openPrice, close: q.closePrice, quoteTime: Math.max(this.quote.get(s)?.quoteTime ?? 0, finite(q.quoteTime) ?? 0) || undefined }, Date.now()); } // at the later of REST's time and the stream's: the stream's last quote can be yesterday's session, and REST can be seconds behind it
    } catch { /* the next minute asks again */ } finally { this.pollingPairs = false; }
  }
  /**
   * Polling mode's minute bars: today's 1-minute price history (from the 04:00 New York
   * session open) for each subscribed symbol, emitted as the same 'MB' lines the streamer's
   * CHART_EQUITY gives. The newest minute is re-sent each time, since it is still forming.
   */
  async pollMinutes() {
    if (!this.subs.size || this.pollingMinutes) return; this.pollingMinutes = true;
    try {
      const now = this.now();
      for (const sym of [...this.subs]) {
        if (this.isPair(sym)) continue; // Schwab has no history for a pair
        const open = sessionStart(this.sessionOf(sym), now), from = Math.max(open, this.lastMinute.get(sym) ?? open);
        const r = await this.api.history(sym, 'minute', from, now);
        if (!this.subs.has(sym)) continue; // removed while this was asked
        for (const k of r?.candles || []) {
          if (!(k.datetime >= from)) continue;
          this.emit(['MB', this.keyOf(sym), k.datetime * 1000, k.open, k.high, k.low, k.close, k.volume ?? 0]);
          this.lastMinute.set(sym, Math.max(this.lastMinute.get(sym) ?? 0, k.datetime));
        }
        if (!this.named.has(sym)) this.previousClose('US:' + sym, r);
      }
    } catch (e) { if (e.message === 'login-needed') { this.status('stopped', 'login-needed', LOGIN_EXPIRED); void this.stop(true); } }
    finally { this.pollingMinutes = false; }
  }
  /** pricehistory with needPreviousClose → Schwab's previousClose / previousCloseDate, one input of the 'SP' line (emitPreviousClose). */
  previousClose(key, r) {
    const pc = finite(r?.previousClose), at = finite(r?.previousCloseDate), sym = key.slice(3), s = this.pcState(sym), date = at ? nyDate(at) : '';
    // The newest-dated answer is kept: on November 2, 2026 the minute call answered Friday at 05:10 ET and the daily call (a year of candles
    // ending Friday) answered the close before its last candle — Thursday — at 10:36 ET; the later answer must not replace the better one.
    if (pc > 0 && (!s.history || date >= s.history.date)) s.history = { value: pc, date };
    this.emitPreviousClose(sym, (at || this.now()) * 1000);
  }
  pcState(sym) { let s = this.pc.get(sym); if (!s) this.pc.set(sym, s = { history: null, dailyBars: [], quote: null, sent: '' }); return s; }
  /** The trading date rolled (04:00 New York): every subscribed symbol's line is resolved again — a daily bar or a dated value that was "today" is now before today. */
  pcDayRoll() {
    const now = this.now(), today = tradingDate('US', now); if (today === this.pcToday) return;
    const first = !this.pcToday; this.pcToday = today;
    if (!first) for (const sym of this.subs) this.emitPreviousClose(sym, now * 1000);
  }
  /**
   * The symbol's 'SP' previous-close line from what is known (resolvePreviousClose): Schwab's dated previous close when its
   * date is the previous trading date (a normal weekday); else the quote's closePrice when it could be dated
   * (quoteCloseDate); else the daily bar of that day (what the chart loads). On Monday November 2, 2026 the daily
   * price-history call answered Thursday's date and close and overwrote the minute call's Friday answer; the DOM read
   * Thursday while the chart read Friday. Nothing dated the previous trading day → the value undated (the quote's, else
   * Schwab's): the DOM says such a line is not used and falls back to the tape, as before the change — never a close
   * from another day under a date. Sent again only when the value or the date changes; resolved again when the trading
   * date rolls (pcDayRoll).
   */
  emitPreviousClose(sym, tUs) {
    const s = this.pc.get(sym); if (!s) return;
    const now = this.now(), today = tradingDate('US', now), prevDate = previousTradingDate(now); this.pcToday = today;
    const r = resolvePreviousClose({ today, prevDate, history: s.history, dailyBars: s.dailyBars, quote: s.quote })
      || (s.quote ? { value: s.quote.value, date: '', basis: 'quote' } : s.history ? { value: s.history.value, date: '', basis: 'history' } : null);
    if (!r) return;
    const stamp = r.value + '|' + r.date; if (stamp === s.sent) return; s.sent = stamp;
    this.emit(['SP', 'US:' + sym, r.value, 'previous-close', r.date, tUs, r.basis === 'quote' ? 'U' : 'H']);
  }
  refRow(sym, description = '') { return ['US', sym, description || sym, sym, 'Stock', '', '', 'USD', 1, '', '', null, 'false', 'US', sym, 1, 1, '', '', null, null, null]; }
  /** A future's reference row; `row` is Schwab's reply for it, or null to go by the desk's own table. */
  futureRefRow(exchange, symbol, root, row) {
    const r = row?.reference ?? {}, known = PRODUCTS[root], expiry = finite(r.futureExpirationDate);
    return [exchange, symbol, r.description || known?.name || symbol, root, 'Future', expiry ? nyDate(expiry).replace(/-/g, '') : '', '', known?.currency || 'USD', finite(r.futureMultiplier) ?? known?.pointValue ?? 1, '', '', null, 'false', exchange, symbol, 1, 1, '', '', null, null, null];
  }
  /**
   * A future becomes a market once Schwab has answered for it. The answer says whether the contract exists and on which venue, and gives the
   * tick of a product outside the desk's table before any price: the desk stores prices as tick counts. If Schwab doesn't answer, a product in
   * the table goes on with the table's values and one outside it is refused with the reason.
   */
  async subFuture(c, ack, exchange, symbol, name, key) {
    if (!FUTURE_EXCHANGES.has(exchange)) { ack(false, 'Schwab has no ' + exchange + ' futures: it carries CME, CBOT, NYMEX and COMEX'); return; }
    if (!name) { ack(false, symbol + ' is not a futures contract'); return; }
    const root = parseFutureSymbol(symbol).root, known = PRODUCTS[root], held = this.named.get(name);
    if (known && known.exchange !== exchange) { ack(false, root + ' trades on ' + known.exchange + ', not ' + exchange); return; }
    if (held && held.key !== key) { ack(false, 'already on the desk as ' + held.symbol); return; }
    const entry = { key, exchange, symbol, root }; this.named.set(name, entry);
    const drop = why => { if (this.named.get(name) === entry && !this.subs.has(name)) this.named.delete(name); ack(false, why); };
    let row = null, failed = false;
    try { row = futureRowOf(await this.api.quotes([name])); } catch { failed = true; }
    if (this.named.get(name) !== entry) { ack(this.named.has(name), this.named.has(name) ? '' : 'removed'); return; } // removed, or asked again, while Schwab answered
    if (!row && !failed) { drop('Schwab has no contract ' + name + ': it may have expired'); return; }
    if (!row && !known) { drop('Schwab did not answer for ' + name + ', and its tick size is not in the desk\'s table'); return; }
    const venue = row ? FUTURE_VENUES[row.reference?.exchangeName] : exchange;
    if (venue !== exchange) { drop(root + ' trades on ' + (venue || row.reference?.exchangeName || 'another exchange') + ', not ' + exchange); return; }
    const tick = finite(row?.quote?.tick);
    if (!known && !(tick > 0)) { drop('Schwab gave no tick size for ' + name); return; }
    ack(true);
    if (!known) this.emit(['INC', c.id || 0, key, 0, [[null, '', null, '', tick, decimalsFor(tick)]]]);
    this.emit(['REF', c.id || 0, 0, this.futureRefRow(exchange, symbol, root, row)]);
    this.subs.add(name);
    if (this.stream) this.subscribeLive(this.stream, name);
    void this.poll();
    if (!this.stream) void this.pollMinutes();
  }
  /** Reference data for a contract (ESZ6) or a product's active contract (ES). */
  async futureRef(c, exchange, raw) {
    const contract = this.futureName(exchange, raw), root = parseFutureSymbol(raw)?.root ?? raw;
    const name = contract ?? (FUTURE_EXCHANGES.has(exchange) && /^[A-Z0-9]{1,6}$/.test(raw) ? '/' + raw : null);
    const none = () => this.emit(['REF', c.id, 7, this.futureRefRow(exchange, raw, root, null)]);
    if (!name) { none(); return; }
    try {
      const row = futureRowOf(await this.api.quotes([name])), venue = FUTURE_VENUES[row?.reference?.exchangeName];
      const symbol = contract ? raw : deskFutureSymbol(row?.symbol, this.now());
      if (!venue || !symbol) { none(); return; }
      this.emit(['REF', c.id, 0, this.futureRefRow(venue, symbol, String(row.reference?.product || '').replace(/^\//, '') || root, row)]);
    } catch { none(); }
  }
  /** One row of Schwab's search (/ESZ26:XCME) as the desk's contract. Null for a venue or a symbol the desk can't name. */
  futureSearchRow(x) {
    const [name, listed] = String(x?.symbol ?? '').split(':'), root = futureRoot(name)?.slice(1), venue = FUTURE_VENUES[x?.exchange ?? listed];
    return root && venue ? this.futureRefRow(venue, deskFutureSymbol(name, this.now()), root, { reference: { description: x.description } }) : null;
  }
  /** A contract typed in full (ESZ6), as its row, or null. */
  async typedContract(term) {
    const name = schwabFutureName(term, this.now()); if (!name) return null;
    try {
      const row = futureRowOf(await this.api.quotes([name])), venue = FUTURE_VENUES[row?.reference?.exchangeName]; if (!venue) return null;
      return this.futureRefRow(venue, term, String(row.reference?.product || '').replace(/^\//, '') || parseFutureSymbol(term).root, row);
    } catch { return null; }
  }
  /**
   * The contracts on one futures exchange for what was typed: a contract, a product, or part of a product's name. Schwab's search does not find
   * futures by name ("crude" and "Gold" found none on November 3, 2026), so a name goes through the desk's product table. A product's own
   * contracts come first: /ES also matches /ESK, the euro against the krona. If a typed product has none, whatever starts with it is listed.
   */
  async futureSearchRows(term, exchange) {
    if (!FUTURE_EXCHANGES.has(exchange)) return [];
    const typed = term.replace(/^\//, ''), contract = await this.typedContract(typed);
    if (contract) return contract[0] === exchange ? [contract] : [];
    const token = /^[A-Z0-9]{1,6}$/.test(typed) ? typed : null;
    const named = typed.length >= 3 ? Object.entries(PRODUCTS).filter(([r, p]) => p.exchange === exchange && p.name.toUpperCase().includes(typed)).map(([r]) => r) : [];
    const roots = [...new Set([token, ...named])].filter(Boolean).slice(0, 6);
    const replies = await Promise.allSettled(roots.map(r => this.api.search('/' + r + '.*', 'symbol-regex')));
    if (replies.length && replies.every(r => r.status === 'rejected')) throw replies[0].reason;
    const seen = new Set(), found = [];
    replies.forEach((reply, i) => {
      const all = (reply.value?.instruments ?? []).filter(x => x?.assetType === 'FUTURE'), own = all.filter(x => futureRoot(String(x.symbol).split(':')[0]) === '/' + roots[i]);
      for (const x of own.length || roots[i] !== token ? own : all) { const name = String(x.symbol).split(':')[0]; if (!seen.has(name) && seen.add(name)) found.push(x); }
    });
    return found.sort((a, b) => contractOrder(String(a.symbol).split(':')[0]) - contractOrder(String(b.symbol).split(':')[0])).map(x => this.futureSearchRow(x)).filter(row => row?.[0] === exchange).slice(0, 100);
  }
  /** A pair's reference row. Its grid and currency are the desk's own rule (makeInstrument); a row with a # has no quote and stays out of here. */
  pairRow(sym, description = '') { return ['FX', sym, description || sym, sym, 'Forex', '', '', sym.split('/')[1], 1, '', '', null, 'false', 'FX', sym, 1, 1, '', '', null, null, null]; }
  /** A pair becomes a market once Schwab has answered for it. A pair Schwab has no quote for today (USD/TRY, USD/INR answered zeros) goes on, and says so: it may start later. */
  async subPair(c, ack, raw, sym, key) {
    if (!sym) { ack(false, raw + ' is not a currency pair: write it as EUR/USD'); return; }
    const entry = { key, exchange: 'FX', symbol: sym, root: sym }; this.named.set(sym, entry);
    let row = null, failed = false;
    try { row = Object.values(await this.api.quotes([sym]) ?? {}).find(x => x?.assetMainType === 'FOREX') ?? null; } catch { failed = true; }
    if (this.named.get(sym) !== entry) { ack(this.named.has(sym), this.named.has(sym) ? '' : 'removed'); return; }
    if (!row && !failed) { if (!this.subs.has(sym)) this.named.delete(sym); ack(false, 'Schwab has no pair ' + sym); return; }
    // The tape holds prices as 32-bit tick counts: a price too large for the grid would wrap to nonsense, so it is refused. None of Schwab's pairs was near this on November 4.
    const top = Math.max(0, ...[row?.quote?.bidPrice, row?.quote?.askPrice, row?.quote?.lastPrice, row?.quote?.closePrice].map(v => finite(v) ?? 0));
    if (top / makeInstrument('FX', sym).tickSize >= 2 ** 31) { if (!this.subs.has(sym)) this.named.delete(sym); ack(false, sym + ' at ' + top + ' is beyond the desk\'s price grid'); return; }
    const silent = row && !(row.quote?.bidPrice > 0) && !(row.quote?.askPrice > 0) && !(row.quote?.lastPrice > 0);
    ack(true, silent ? 'Schwab had no live price for ' + sym + ' when this was added' : '');
    this.emit(['REF', c.id || 0, 0, this.pairRow(sym, row?.reference?.description)]);
    this.subs.add(sym);
    if (this.stream) this.subscribeLive(this.stream, sym);
    // Schwab's answer is the first quote: the open and close are in it. A poll may already be running, and would then not ask for this pair until the next one.
    if (row?.quote) this.level1(sym, pairQuote(row), Date.now()); else void this.poll();
  }
  async pairRef(c, raw, sym) {
    const none = () => this.emit(['REF', c.id, 7, this.pairRow(sym ?? raw)]);
    if (!sym) { none(); return; }
    try { const row = Object.values(await this.api.quotes([sym]) ?? {}).find(x => x?.assetMainType === 'FOREX'); if (row) this.emit(['REF', c.id, 0, this.pairRow(sym, row.reference?.description)]); else none(); } catch { none(); }
  }
  /**
   * The pairs for what was typed: the start of a pair (EUR/U), or a currency code on either side (EUR). Schwab's symbol search takes a pattern, and a name
   * search does not find pairs. Pairs with a # (the "(Commission)" ones) answer no quote, so they are left out.
   */
  async pairSearchRows(term) {
    const letters = term.replace(/[^A-Z/]/g, ''), t = /^[A-Z]{6}$/.test(letters) ? letters.slice(0, 3) + '/' + letters.slice(3) : letters; if (t.length < 2) return [];
    const asks = t.includes('/') ? [t + '.*'] : t.length === 3 ? [t + '/.*', '.*/' + t] : [t + '.*/.*'];
    const replies = await Promise.allSettled(asks.map(a => this.api.search(a, 'symbol-regex')));
    if (replies.every(r => r.status === 'rejected')) throw replies[0].reason;
    const seen = new Set(), rows = [];
    for (const r of replies) for (const x of r.value?.instruments ?? []) if (x?.assetType === 'FOREX' && PAIR.test(x.symbol) && !seen.has(x.symbol) && seen.add(x.symbol)) rows.push(x);
    return rows.sort((a, b) => (a.symbol < b.symbol ? -1 : 1)).slice(0, 100).map(x => this.pairRow(x.symbol, x.description));
  }
  /** The picker's rows for one exchange: stocks and whatever else Schwab finds on US, contracts on a futures exchange. */
  async searchRows(term, exchange) {
    if (exchange === 'FX') return this.pairSearchRows(term);
    if (exchange !== 'US') return this.futureSearchRows(term, exchange);
    // A ticker with a digit goes to the name search only: if it has a contract's shape, its own row must be found, or the picker can't tell QQQ3 from an expired contract.
    const shaped = schwabFutureName(term, this.now()) != null;
    const [found, contract, own] = await Promise.all([this.findInstruments(term), this.typedContract(term), shaped ? this.api.search(term, 'symbol-regex').catch(() => null) : null]);
    for (const x of own?.instruments ?? []) if (x?.symbol === term && !found.some(y => y?.symbol === term)) found.unshift(x);
    const types = quoteOnlyTerm(term) ? ['EQUITY', 'ETF', 'INDEX', 'FUTURE', 'FOREX'] : ['EQUITY', 'ETF', 'INDEX'];
    const rows = found.filter(x => types.includes(x.assetType)).slice(0, 100).map(x => {
      if (x.assetType === 'FUTURE') return this.futureSearchRow(x);
      if (x.assetType === 'FOREX' && PAIR.test(x.symbol)) return this.pairRow(x.symbol, x.description);
      const row = this.refRow(x.symbol, x.description); row[4] = SEARCH_TYPES[x.assetType] ?? 'Stock'; return row;
    }).filter(Boolean);
    return contract ? [contract, ...rows] : rows;
  }
  /** Expirations for an optionable symbol (GET /expirationchain), normalised. */
  async expirations(symbol) { return normaliseExpirationChain(await this.api.expirationChain(symbol)); }
  /** Top 10 movers (F17.05 discovery). */
  async movers(index = '$SPX', opts = {}) { return { index, sort: opts.sort || 'VOLUME', frequency: opts.frequency ?? 0, at: this.now(), rows: normaliseMovers(await this.api.movers(index, opts)) }; }
  /**
   * The picker's search. Nine characters with a digit may be a CUSIP (GET /instruments/{cusip}, a single object in the docs; the list
   * shape is accepted too), and a name search when it finds nothing. A ticker-like term asks both by symbol and by name, the exact
   * ticker first, then symbols, then names (a search for SPY listed Spyglass Pharma first). A term with a slash is a future or a currency pair,
   * which only a symbol search finds (futures come as /ESZ31:XCME, nearest contract first here). Anything else is a name search.
   */
  async findInstruments(term) {
    const rows = r => Array.isArray(r?.instruments) ? r.instruments : Array.isArray(r) ? r : r?.symbol ? [r] : [];
    // BRK.B is BRK/B at Schwab. If that finds nothing the dots are part of a name, such as A.O SMITH, and the term goes on as typed.
    const dotted = /^([A-Z]{1,6})\.([A-Z]{1,2})$/.exec(term);
    if (dotted) { const found = rows(await this.api.search(dotted[1] + '/' + dotted[2] + '.*', 'symbol-regex').catch(() => null)).filter(x => x?.symbol && (x.assetType === 'EQUITY' || x.assetType === 'ETF')); if (found.length) return found; }
    if (quoteOnlyTerm(term)) {
      const asRegex = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '.*'; // what was typed is the symbol's start, $ included
      // Each symbol once (Schwab listed /ESZ26 twice); the product typed first, so /ES lists the E-mini before /ESK, nearest contract first.
      const seen = new Set(), typed = sym => futureRoot(sym) === term;
      const tidy = list => list.filter(x => x?.symbol).map(x => (x.assetType === 'FUTURE' ? { ...x, symbol: String(x.symbol).split(':')[0], exchange: x.exchange ?? String(x.symbol).split(':')[1] } : x)).filter(x => !seen.has(x.symbol) && seen.add(x.symbol)).sort((a, b) => (typed(b.symbol) - typed(a.symbol)) || (contractOrder(a.symbol) - contractOrder(b.symbol)));
      let bySymbol = null, failed = null;
      try { bySymbol = tidy(rows(await this.api.search(asRegex, 'symbol-regex'))); } catch (e) { failed = e; }
      if (bySymbol?.length) return bySymbol;
      const byName = tidy(rows(await this.api.search(term))); // a name with a slash, such as NOVO NORDISK A/S
      if (!byName.length && failed) throw failed; // a failed search is not "nothing found"
      return byName;
    }
    if (/^(?=.*\d)[0-9A-Z]{9}$/.test(term)) { const found = rows(await this.api.instrumentByCusip(term).catch(() => null)); if (found.length) return found; }
    if (!/^[A-Z.\-]{1,10}$/.test(term)) return rows(await this.api.search(term));
    const [bySymbol, byName] = await Promise.all([this.api.search(term + '.*', 'symbol-regex').catch(() => null), this.api.search(term + '.*').catch(() => null)]);
    if (!bySymbol && !byName) throw Error('search failed');
    const seen = new Set(), rank = x => (x.symbol === term ? 0 : 1);
    return [...rows(bySymbol).sort((a, b) => rank(a) - rank(b)), ...rows(byName)].filter(x => x?.symbol && !seen.has(x.symbol) && seen.add(x.symbol));
  }
  /** Quote nodes and company fundamentals for the instrument dialog. Fundamentals missing (an index, a fund) leaves that node empty. */
  async details(symbol) {
    const [quotes, instruments] = await Promise.all([this.api.quoteDetails(symbol), symbol.startsWith('/') ? null : this.api.instrumentFundamental(symbol).catch(() => null)]);
    const d = normaliseDetails(symbol, quotes, instruments);
    // `indicative=true` did not bring $SPY.IV back on November 3, as the docs say it should; asked for by name it answers.
    if (d.assetSubType === 'ETF' && !d.indicative) { const iv = '$' + symbol + '.IV', q = await this.api.quoteDetails(iv).catch(() => null); if (q?.[iv]?.quote) d.indicative = plainFields(q[iv].quote); }
    return d;
  }
  /**
   * The latest record of an on-demand stream key. The first ask subscribes and waits up to ON_DEMAND_WAIT_MS for the first record
   * (Schwab sends none outside its hours: then { latest: null }); every ask keeps it subscribed for ON_DEMAND_IDLE_MS more.
   */
  async onDemand(service, key, fields, parse, waitMs = ON_DEMAND_WAIT_MS) {
    if (!this.stream) throw Error('the Schwab stream is not connected');
    const id = service + '|' + key; let e = this.demand.get(id);
    if (!e) { e = { service, key, fields, parse, latest: null, at: 0, waiters: [], idle: null }; this.demand.set(id, e); this.stream.subscribe(service, key, fields); }
    clearTimeout(e.idle); e.idle = setTimeout(() => { this.demand.delete(id); this.stream?.unsubscribe(service, key); for (const fn of e.waiters.splice(0)) fn(); }, ON_DEMAND_IDLE_MS); e.idle.unref?.();
    if (!e.latest) await new Promise(resolve => { const w = () => { clearTimeout(t); resolve(); }, t = setTimeout(() => { e.waiters.splice(e.waiters.indexOf(w), 1); resolve(); }, waitMs); t.unref?.(); e.waiters.push(w); });
    return { key, at: e.at || null, latest: e.latest };
  }
  /** Streamed movers (SCREENER_EQUITY, SCREENER_OPTION). */
  async screener(index, sort, frequency) {
    const k = screenerKey(index, sort, frequency); if (!k) throw Error('invalid screener request');
    const r = await this.onDemand(k.service, k.key, '0,1,2,3,4', screenerRecord);
    return { index, sort, frequency, key: k.key, service: k.service, at: r.at, rows: r.latest?.rows ?? [], snapshotTime: r.latest?.time ?? null };
  }
  /** One option's level 2 book (OPTIONS_BOOK), market makers kept. Needs the account's level 2 permission. */
  async optionBook(symbol) {
    if (!OPTION_SYMBOL.test(symbol)) throw Error('not a Schwab option symbol');
    if (this.facts.level2 === false) throw Error('this Schwab account has no level 2 permission');
    const r = await this.onDemand('OPTIONS_BOOK', symbol, BOOK_FIELDS, bookSnapshot);
    return { symbol, at: r.at, time: r.latest?.time ?? null, bids: r.latest?.bids ?? [], asks: r.latest?.asks ?? [] };
  }
  /**
   * A read-only look at what Schwab really sends for a service the desk has no screen for yet, so the screen can be built from it (the
   * documentation was wrong or silent several times on November 3). Nothing here is shown, recorded or fed to a market.
   */
  async look(kind, { symbol, service, params, projection } = {}) {
    const sym = String(symbol ?? '').toUpperCase(); if (!(kind === 'search' ? LOOK_SEARCH : LOOK_SYMBOL).test(sym)) throw Error('invalid look symbol');
    if (kind === 'quote') return { symbol: sym, reply: await this.api.quoteDetails(sym) };
    if (kind === 'search') { const r = await this.api.search(sym, projection === 'symbol-regex' ? projection : 'desc-regex'); return { symbol: sym, found: (r?.instruments ?? []).length, rows: (r?.instruments ?? []).slice(0, 10) }; }
    if (kind === 'history') {
      const r = await this.api.priceHistory(sym, lookParams(LOOK_HISTORY, params)), candles = Array.isArray(r?.candles) ? r.candles : [];
      return { symbol: sym, empty: r?.empty ?? null, count: candles.length, first: candles[0] ?? null, last: candles.at(-1) ?? null, previousClose: r?.previousClose ?? null };
    }
    if (kind === 'chain') return { symbol: sym, ...chainSummary(await this.api.chainLook(sym, lookParams(LOOK_CHAIN, params))) };
    throw Error('invalid look kind');
  }
  /** Source command interface (same objects the Rithmic bridge accepts). */
  send(c) {
    const ack = (ok, error = '') => this.emit(['ACK', c.id || 0, c.op, ok, error]);
    const raw = String(c.sym || '').toUpperCase(), exchange = c.ex && c.ex !== 'US' ? String(c.ex) : 'US', isPair = exchange === 'FX', isFuture = exchange !== 'US' && !isPair;
    const sym = isPair ? (PAIR.test(raw) ? raw : null) : isFuture ? this.futureName(exchange, raw) : raw, key = exchange + ':' + raw;
    switch (c.op) {
      case 'sub':
        if (isPair) { void this.subPair(c, ack, raw, sym, key); return true; }
        if (isFuture) { void this.subFuture(c, ack, exchange, raw, sym, key); return true; }
        if (c.ex !== 'US' || !(SYMBOL.test(sym) || slashedStock(sym)) || quoteOnlySymbol(sym)) { ack(false, 'equities and ETFs only (exchange US)'); return true; }
        this.subs.add(sym);
        if (this.stream) { this.stream.subscribe('LEVELONE_EQUITIES', sym, EQUITY_QUOTE_FIELDS); this.stream.subscribe('CHART_EQUITY', sym, EQUITY_CHART_FIELDS); this.subscribeBooks(sym); }
        ack(true); this.emit(['REF', c.id || 0, 0, this.refRow(sym)]);
        void this.poll(); // first quote immediately
        if (!this.stream) void this.pollMinutes(); // and today's minute bars when not streaming
        return true;
      case 'unsub': {
        if ((isFuture || isPair) && this.named.get(sym)?.key !== key) { ack(true); return true; } // not this market's: nothing of it is held
        const fact = this.factKey(sym);
        this.subs.delete(sym); this.quote.delete(sym); this.lastMinute.delete(sym); this.pc.delete(sym); this.books.delete(sym); this.bookSeen.delete(sym); this.bookEmpty.delete(sym); clearTimeout(this.bookPending.get(sym)); this.bookPending.delete(sym); this.bookLastEmit.delete(sym);
        if (fact in this.facts.delayed || fact in this.facts.quotes || fact in this.facts.books) { delete this.facts.delayed[fact]; delete this.facts.quotes[fact]; delete this.facts.books[fact]; this.noteFacts(); }
        if (this.stream) this.unsubscribeLive(this.stream, sym);
        this.named.delete(sym);
        ack(true); return true;
      }
      case 'trades': ack(true); this.emit(['HTE', c.id, key, 0]); return true; // Schwab has no tick history
      case 'bars': ack(true); if (isPair && sym) this.emit(['BARE', c.id, key, 0]); /* Schwab answers nothing for a pair */ else if (!sym) this.emit(['BARE', c.id, key, 7]); else void this.bars(c, key, sym); return true;
      case 'ref': ack(true); if (isPair) { void this.pairRef(c, raw, sym); return true; } if (isFuture) { void this.futureRef(c, exchange, raw); return true; } void this.api.quotes([sym]).then(r => this.emit(['REF', c.id, r?.[sym] ? 0 : 7, this.refRow(sym, r?.[sym]?.reference?.description)])).catch(() => this.emit(['REF', c.id, 7, this.refRow(sym)])); return true;
      case 'search': {
        ack(true); const term = String(c.terms?.[0]?.term || '').toUpperCase();
        void this.searchRows(term, exchange).then(rows => this.emit(['SR', c.id, exchange, 0, rows])).catch(() => this.emit(['SR', c.id, exchange, 7, []]));
        return true;
      }
      case 'exchanges': ack(true); this.emit(['EX', c.id, 0, ['US', ...FUTURE_EXCHANGES, 'FX']]); return true;
      default: ack(false, 'unsupported-on-schwab'); return true;
    }
  }
  async bars(c, key, sym) {
    try {
      const daily = c.type === 'daily', end = (c.end || Math.floor(this.now() / 1000)) * 1000, start = (c.start || (end / 1000 - 5 * 86400)) * 1000;
      const frequency = daily ? 1 : historyFrequency(c.period);
      const r = await this.api.history(sym, daily ? 'daily' : 'minute', start, end, frequency);
      const step = daily ? 86400e6 : frequency * 60e6;
      for (const k of r?.candles || []) this.emit(['BAR', c.id, key, daily ? 'daily' : 'minute', k.datetime * 1000, k.datetime * 1000 + step, k.open, k.high, k.low, k.close, k.volume ?? 0, 0, -1, -1, null, null, '', null]);
      this.emit(['BARE', c.id, key, 0]);
      if (daily && this.subs.has(sym) && !this.named.has(sym)) { // the newest five daily bars held and answered, merged by date (a request for an older window, or a replay's routed through this source, adds nothing newer)
        const s = this.pcState(sym), byDate = new Map(s.dailyBars.map(b => [b.date, b])), now = this.now();
        const forming = now - sessionStart('US', now) < 16 * 3600e3 ? tradingDate('US', now) : null; // today's candle while its session runs: its close is the last print so far, not a close
        for (const k of r?.candles || []) if (finite(k.close) > 0 && nyDate(k.datetime) !== forming) byDate.set(nyDate(k.datetime), { value: Number(k.close), date: nyDate(k.datetime) });
        s.dailyBars = [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)).slice(-5);
      }
      if (this.subs.has(sym) && !this.named.has(sym)) this.previousClose(key, r);
    } catch { this.emit(['BARE', c.id, key, 7]); }
  }
}

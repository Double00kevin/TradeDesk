// Trading-session boundaries. Times are handled in UTC; exchange-local wall clock is
// derived through the platform time-zone database (Intl), so DST is correct. `exchange` arguments are session keys
// (an exchange code, or exchange + root for a product with its own session group: SESSION_GROUPS).

/** Session definitions by exchange: local open time of the trading day and time zone. */
export const SESSIONS = {
  CME: { zone: 'America/Chicago', openHour: 17, openMinute: 0, rthOpen: [8, 30], rthClose: [15, 0] },
  CBOT: { zone: 'America/Chicago', openHour: 17, openMinute: 0, rthOpen: [8, 30], rthClose: [15, 0] },
  NYMEX: { zone: 'America/Chicago', openHour: 17, openMinute: 0, rthOpen: [8, 0], rthClose: [13, 30] },
  COMEX: { zone: 'America/Chicago', openHour: 17, openMinute: 0, rthOpen: [7, 20], rthClose: [12, 30] },
  EUREX: { zone: 'Europe/Berlin', openHour: 1, openMinute: 10, rthOpen: [9, 0], rthClose: [17, 30] },
  // US stocks/ETFs (Schwab): the trading day starts with pre-market at 04:00 New York time;
  // regular hours 09:30–16:00; post-market runs to 20:00 (19:00 Central).
  US: { zone: 'America/New_York', openHour: 4, openMinute: 0, rthOpen: [9, 30], rthClose: [16, 0] },
  // Currency pairs (Schwab): the market's day runs from 17:00 New York, Sunday to Friday (TradeDesk's own table: no holidays). The regular hours are the ones Schwab's own record names, 08:30–16:00.
  FX: { zone: 'America/New_York', openHour: 17, openMinute: 0, rthOpen: [8, 30], rthClose: [16, 0] },
};
/**
 * Session groups (residuals-hub2, F18.01; docs/SESSIONS.md#groups): products of an exchange whose hours or calendar group
 * differ from the exchange's table. Every function below takes a *session key*: an exchange code ('CBOT', as before) or
 * 'EXCHANGE:ROOT' / an instrument key 'EXCHANGE:SYMBOL' ('CBOT:ZC', 'CBOT:ZCZ6'); a key whose root is in no group is the
 * plain exchange (same table, same calendar group). `calendarGroup` is the exchange-calendar group the session hook uses.
 * Grain hours: CME Group published hours (Sun–Fri 19:00–07:45 CT, Mon–Fri 08:30–13:20 CT), transcribed, not re-checked
 * against the exchange in this batch (unconfirmed). YM/MYM (CBOT) trade CME equity-index hours and calendar.
 */
export const SESSION_GROUPS = {
  'cbot-grains': { exchange: 'CBOT', roots: ['ZC', 'ZS', 'ZW', 'ZM', 'ZL', 'KE', 'ZO', 'ZR', 'XC', 'XK', 'XW'], calendarGroup: 'cbot-grains',
    session: { zone: 'America/Chicago', openHour: 19, openMinute: 0, rthOpen: [8, 30], rthClose: [13, 20], breaks: [[[7, 45], [8, 30]]], group: 'cbot-grains', basis: 'CME Group published grain hours (unconfirmed)' } },
  'cbot-equity': { exchange: 'CBOT', roots: ['YM', 'MYM'], calendarGroup: 'cme-equity',
    session: { ...SESSIONS.CME, group: 'cbot-equity', basis: 'CME equity-index hours' } },
};
const groupOfRoot = new Map(); for (const [id, g] of Object.entries(SESSION_GROUPS)) for (const r of g.roots) groupOfRoot.set(g.exchange + ':' + r, id);
const ROOT = /^([A-Z0-9]{1,6}?)([FGHJKMNQUVXZ])(\d{1,2})$/; // as instrument.mjs parseFutureSymbol
const resolved = new Map();
/**
 * A session key → { exchange, root, group (SESSION_GROUPS id or null), session (the table), key (canonical: the bare
 * exchange unless the root is in a group) }.
 * @param {string} key @returns {{ exchange: string, root: string|null, group: string|null, session: any, key: string }}
 */
export function resolveSession(key) {
  let r = resolved.get(key); if (r) return r;
  const k = String(key ?? ''), i = k.indexOf(':'), exchange = i < 0 ? k : k.slice(0, i), sym = i < 0 ? '' : k.slice(i + 1);
  const root = sym ? (groupOfRoot.has(exchange + ':' + sym) ? sym : ROOT.exec(sym)?.[1] ?? sym) : null;
  const group = root ? groupOfRoot.get(exchange + ':' + root) ?? null : null;
  r = { exchange, root, group, session: group ? SESSION_GROUPS[group].session : SESSIONS[exchange] || SESSIONS.CME, key: group ? exchange + ':' + root : exchange };
  if (resolved.size > 5000) resolved.clear();
  resolved.set(key, r); return r;
}
/**
 * The session key of an instrument (exchange + root or symbol): 'CBOT:ZC' for a grain, the bare exchange otherwise.
 * @param {string} exchange @param {string|null} [rootOrSymbol] @returns {string}
 */
export const sessionKey = (exchange, rootOrSymbol = null) => rootOrSymbol ? resolveSession(exchange + ':' + rootOrSymbol).key : exchange;
/** Session definition for a session key. Exchanges without an entry use the CME table (labelled assumption). */
export const sessionFor = exchange => SESSIONS[exchange] || resolveSession(exchange).session;
export const hasSession = exchange => Object.prototype.hasOwnProperty.call(SESSIONS, resolveSession(exchange).exchange);

const formatters = new Map();
function parts(ms, zone) {
  let f = formatters.get(zone);
  if (!f) formatters.set(zone, f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short' }));
  const out = {};
  for (const p of f.formatToParts(new Date(ms))) out[p.type] = p.value;
  return { year: +out.year, month: +out.month, day: +out.day, hour: +out.hour, minute: +out.minute, second: +out.second, weekday: out.weekday };
}
/** UTC offset of `zone` at instant `ms`, in minutes (e.g. -300 for CDT). */
export function zoneOffset(ms, zone) {
  const p = parts(ms, zone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60000);
}
/** UTC ms of a local wall-clock time in `zone`. */
export function localToUtc(year, month, day, hour, minute, zone) {
  let guess = Date.UTC(year, month - 1, day, hour, minute);
  for (let i = 0; i < 3; i++) guess = Date.UTC(year, month - 1, day, hour, minute) - zoneOffset(guess, zone) * 60000;
  return guess;
}
/**
 * Start (UTC ms) of the trading session containing `ms` for the exchange. The result is the same for every instant of one
 * UTC minute (sessions open on whole minutes and zone offsets are whole minutes), and timestamps mostly arrive in time
 * order, so the last result per exchange is kept for its minute: computing it takes several Intl time-zone conversions
 * (about 35 µs), which was most of the cost of an exchange-volume update in replay (item 5, Oct 16).
 */
const lastStart = new Map(); // exchange → [UTC minute, session start]
/**
 * Exchange calendar hook (sessions step 10b; table and rules in src/core/calendar.mjs, docs/SESSIONS.md). null (the default):
 * the plain weekday table above. When installed — the desk's browser pages, and the desk server since the server-residuals
 * batch (server/desk/exchange-calendar.mjs, replay engine v11) — holidays, merged holiday trade dates and early closes
 * adjust sessionStart, tradingDate and rthWindow.
 */
let calendar = null;
export function setSessionCalendar(c) { calendar = c || null; lastStart.clear(); }
export const sessionCalendar = () => calendar;
export function sessionStart(exchange, ms = Date.now()) {
  const minute = Math.floor(ms / 60000), hit = lastStart.get(exchange);
  if (hit && hit[0] === minute) return hit[1];
  const start = computeSessionStart(exchange, ms);
  lastStart.set(exchange, [minute, start]);
  return start;
}
/** sessionStart without the per-minute reuse (the computation itself). */
export function computeSessionStart(exchange, ms) {
  const start = plainSessionStart(exchange, ms);
  return calendar ? calendar.sessionStart(exchange, ms, start) : start;
}
/** The weekday table's session start (no calendar). */
export function plainSessionStart(exchange, ms) {
  const s = sessionFor(exchange), p = parts(ms, s.zone);
  let day = p.day;
  let start = localToUtc(p.year, p.month, day, s.openHour, s.openMinute, s.zone);
  if (start > ms) start = localToUtc(p.year, p.month, --day, s.openHour, s.openMinute, s.zone);
  // No session opens on Friday/Saturday evening (evening-open exchanges) or on
  // Saturday/Sunday (morning-open exchanges): fall back to the last real open.
  const closed = s.openHour >= 12 ? ['Fri', 'Sat'] : ['Sat', 'Sun'];
  for (let i = 0; i < 3 && closed.includes(parts(start, s.zone).weekday); i++) start = localToUtc(p.year, p.month, --day, s.openHour, s.openMinute, s.zone);
  return start;
}
/** Trading date (YYYY-MM-DD) a timestamp belongs to: sessions opening in the evening count toward the next day. */
export function tradingDate(exchange, ms = Date.now()) {
  const s = sessionFor(exchange), start = sessionStart(exchange, ms);
  if (calendar) return calendar.tradingDate(exchange, start);
  return plainDateOfStart(exchange, start);
}
/** The weekday table's trading date of a session opening at `start`. */
export function plainDateOfStart(exchange, start) {
  const s = sessionFor(exchange);
  const p = parts(start + (s.openHour >= 12 ? 12 * 3600e3 : 0), s.zone);
  return p.year + '-' + String(p.month).padStart(2, '0') + '-' + String(p.day).padStart(2, '0');
}
/** Regular trading hours window [startMs, endMs] for the trading date containing `ms`. @returns {[number, number]} */
export function rthWindow(exchange, ms = Date.now()) {
  const s = sessionFor(exchange), date = tradingDate(exchange, ms), [y, m, d] = date.split('-').map(Number);
  const w = [localToUtc(y, m, d, s.rthOpen[0], s.rthOpen[1], s.zone), localToUtc(y, m, d, s.rthClose[0], s.rthClose[1], s.zone)];
  return calendar ? calendar.rthWindow(exchange, date, w) : w;
}
/** Wall-clock parts in the exchange zone (for axis labels in exchange time). */
export function exchangeClock(exchange, ms) { return parts(ms, sessionFor(exchange).zone); }
/**
 * Start of the session segment containing `ms`. mode 'eth': the whole electronic session
 * (one segment per trading day). mode 'rth': the trading day split into overnight
 * (session open → RTH open), regular hours and post-close segments, so studies that
 * reset per segment (VWAP, CVD, session profile) restart at the RTH open.
 */
export function segmentStart(exchange, ms, mode = 'eth') {
  const start = sessionStart(exchange, ms);
  if (mode !== 'rth') return start;
  const [open, close] = rthWindow(exchange, ms);
  return ms < open ? start : ms < close ? open : close;
}

/**
 * Detects trading-session changes along a non-decreasing stream of trade times (ms).
 * `update(ms)` returns true exactly when `ms` falls in a later session than the one
 * already seen; the first call only establishes the current session. The session start
 * is recomputed at most once per minute of stream time, so it is cheap per trade.
 * Times earlier than the current session (late or back-filled prints) never move it back.
 */
export class SessionTracker {
  constructor(exchange) { this.exchange = exchange; this.start = null; this.minute = null; }
  update(ms) {
    const minute = Math.floor(ms / 60000);
    if (minute === this.minute) return false;
    this.minute = minute;
    const start = sessionStart(this.exchange, ms);
    if (this.start === null) { this.start = start; return false; }
    if (start > this.start) { this.start = start; return true; }
    return false;
  }
}

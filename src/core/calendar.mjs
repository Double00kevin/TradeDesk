// Exchange calendar (sessions step 10b: PROJECT F18.01, F18.02; rules in docs/SESSIONS.md). The desk's browser pages and
// (since the server-residuals batch, replay engine v11) the desk server install it into src/core/session.mjs
// (setSessionCalendar), which makes sessionStart / tradingDate / rthWindow — and through them every chart overlay, profile,
// TPO, IB, statistics row, reset, server session rollover and alert segment — follow holidays, merged holiday trade dates
// and early closes. A replay-engine source (keyframes.mjs REPLAY_ENGINE_SOURCES); the table's identity is in keyframe contexts.
//
// The table (data/calendar/exchange-calendar.v1.json) is checked in, versioned and dated, with a source for every day and an
// explicit end date per group. Dates after a group's end are not covered: they get the plain weekday table and every
// answer says "not covered" (never extrapolated). A live-hours provider (Schwab /markets while Schwab is connected:
// server/desk/schwab.mjs SchwabHoursProvider, US equities) may override dates from today to today + 365 days; past dates
// always use the table.

import { plainSessionStart, plainDateOfStart, sessionFor, localToUtc, exchangeClock, setSessionCalendar, sessionCalendar, resolveSession, sessionKey, SESSION_GROUPS } from './session.mjs';

export const CALENDAR_FORMAT = 'tradedesk-exchange-calendar';
const STATUSES = ['closed', 'merged', 'early-close', 'modified', 'open'];
const DATE = /^\d{4}-\d{2}-\d{2}$/, CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const dayNo = d => Math.round(Date.parse(d + 'T00:00:00Z') / 864e5);
const dateOfNo = n => new Date(n * 864e5).toISOString().slice(0, 10);
export const shiftDate = (d, days) => dateOfNo(dayNo(d) + days);
const minutesOf = t => +t.slice(0, 2) * 60 + +t.slice(3, 5);
const pad = n => String(n).padStart(2, '0');
const ymd = p => p.year + '-' + pad(p.month) + '-' + pad(p.day);
/** UTC ms of wall clock HH:MM on calendar date d in zone. */
export function wallMs(zone, d, clock) { const [y, m, dd] = d.split('-').map(Number), mm = minutesOf(clock); return localToUtc(y, m, dd, Math.floor(mm / 60), mm % 60, zone); }

/** Validate a calendar table; returns a list of problems (empty = valid). */
export function validateTable(t) {
  const out = [];
  if (!t || t.format !== CALENDAR_FORMAT) return ['not a ' + CALENDAR_FORMAT + ' table'];
  if (!Number.isInteger(t.version) || t.version < 1) out.push('version must be a positive integer');
  if (!DATE.test(t.published || '')) out.push('published date missing');
  const sources = new Set((t.sources || []).map(s => s.id));
  for (const [id, g] of Object.entries(t.groups || {})) {
    try { new Intl.DateTimeFormat('en-US', { timeZone: g.zone }).format(0); } catch { out.push(id + ': unknown time zone ' + g.zone); }
    if (!DATE.test(g.starts || '') || !DATE.test(g.ends || '') || g.starts > g.ends) out.push(id + ': starts/ends missing or reversed');
    if (!CLOCK.test(g.normalClose || '')) out.push(id + ': normalClose must be HH:MM');
    let last = '';
    for (const e of t.days?.[id] || []) {
      const where = id + ' ' + e.date + ': ';
      if (!DATE.test(e.date || '')) { out.push(where + 'bad date'); continue; }
      if (e.date <= last) out.push(where + 'dates must be strictly increasing (duplicate or out of order)'); last = e.date;
      if (e.date < g.starts || e.date > g.ends) out.push(where + 'outside the group coverage ' + g.starts + '…' + g.ends);
      if (!STATUSES.includes(e.status)) out.push(where + 'unknown status ' + e.status);
      if (!sources.has(e.basis)) out.push(where + 'basis ' + e.basis + ' is not a listed source');
      if (typeof e.verified !== 'boolean') out.push(where + 'verified must be true or false');
      if (e.status === 'early-close' && !CLOCK.test(e.close || '')) out.push(where + 'early close needs close HH:MM');
      if (e.status === 'merged' && (!DATE.test(e.into || '') || e.into <= e.date)) out.push(where + 'merged needs a later `into` trade date');
      if (e.status === 'merged' && e.haltFrom != null && !CLOCK.test(e.haltFrom)) out.push(where + 'haltFrom must be HH:MM or null');
    }
  }
  for (const [ex, g] of Object.entries(t.exchangeDefaults || {})) if (!t.groups?.[g]) out.push('exchange default ' + ex + ' → unknown group ' + g);
  return out;
}

/** Text for a group's coverage and basis (notes on every calendar-dependent result). */
export const coverageText = (cal, gid) => { const g = cal.groups[gid]; return g ? cal.label + ' · ' + g.label + ' covered ' + g.starts + ' to ' + g.ends : 'no exchange calendar'; };

/**
 * A loaded calendar. groupFor resolves an instrument (root first, then the exchange default); entry gives a covered date's
 * row (null = a normal weekday or not covered — see covered()). The session-hook methods (sessionStart / tradingDate /
 * rthWindow) get a session key (session.mjs): a product with its own session group (grains, YM/MYM) uses that group's
 * calendar group; any other key the exchange's default group, as before.
 */
export class Calendar {
  constructor(table) {
    const problems = validateTable(table); if (problems.length) throw Error('Exchange calendar refused: ' + problems.slice(0, 5).join('; '));
    this.table = table; this.version = table.version; this.published = table.published; this.groups = table.groups; this.sources = table.sources;
    this.label = 'exchange calendar v' + table.version + ' (' + table.published + ')';
    this.byDate = new Map(Object.entries(table.days || {}).map(([g, days]) => [g, new Map(days.map(e => [e.date, e]))]));
    this.dayNos = new Map(Object.entries(table.days || {}).map(([g, days]) => [g, days.map(e => dayNo(e.date))]));
    this.rootGroup = new Map(); for (const [id, g] of Object.entries(table.groups)) for (const r of g.roots || []) for (const ex of g.exchanges) if (!this.rootGroup.has(ex + ':' + r)) this.rootGroup.set(ex + ':' + r, id);
    this.live = null; this.now = () => Date.now();
  }
  /** The group of an instrument: { id, basis } — by its root on its exchange, else the exchange's default; null = none. */
  /** @param {string} exchange @param {string|null} [root] @returns {{ id: string, basis: string }|null} */
  groupFor(exchange, root = null) {
    if (exchange && exchange.includes(':')) { const k = resolveSession(exchange); exchange = k.exchange; root = root ?? k.root; }
    if (root && !this.rootGroup.has(exchange + ':' + root)) { const k = resolveSession(exchange + ':' + root); if (k.group) root = k.root; } // a session-group contract (ZCZ6) → its root; others as before
    if (root && this.rootGroup.has(exchange + ':' + root)) return { id: this.rootGroup.get(exchange + ':' + root), basis: 'product' };
    const d = this.table.exchangeDefaults?.[exchange]; return d ? { id: d, basis: root ? 'exchange default (' + root + ' not listed in a group)' : 'exchange default' } : null;
  }
  /** 'covered' | 'before' | 'after' | 'none' for a group's date. */
  covered(gid, date) { const g = this.groups[gid]; return !g ? 'none' : date < g.starts ? 'before' : date > g.ends ? 'after' : 'covered'; }
  /**
   * Live-hours provider (Schwab /markets for US equities: SchwabHoursProvider). provider.hoursFor(groupId, date) returns a day
   * row in the table's format, null for "normal day", or undefined for "no answer" (the table is used). It is consulted
   * only for dates from today (in the group's zone) to today + 365 days; past dates always use the table. An optional
   * provider.covers(groupId) === false keeps the table's cheap near() test for groups the provider never answers.
   */
  setLiveHours(provider) { this.live = provider || null; this.liveChanged(); }
  /** An answer of the live provider changed (or it was removed): forget cached session starts. */
  liveChanged() { if (sessionCalendar() === this) setSessionCalendar(this); }
  todayIn(gid) { return ymd(exchangeClockZone(this.now(), this.groups[gid].zone)); }
  /** The day row for a group's date (null: a normal day, or not covered). */
  entry(gid, date) {
    if (this.live && this.groups[gid]) {
      const today = this.todayIn(gid);
      if (date >= today && date <= shiftDate(today, 365)) { const r = this.live.hoursFor(gid, date); if (r !== undefined) return r ? { ...r, date, basis: r.basis || 'live provider', verified: r.verified ?? true, live: true } : null; }
    }
    return this.byDate.get(gid)?.get(date) ?? null;
  }
  /** True when the group has a table row within `days` of the UTC date of ms (cheap test before the full rules). */
  near(gid, ms, days = 7) { if (this.live && this.live.covers?.(gid) !== false) return true; const n = Math.floor(ms / 864e5), a = this.dayNos.get(gid); if (!a) return false; let lo = 0, hi = a.length; while (lo < hi) { const m = (lo + hi) >> 1; if (a[m] < n - days) lo = m + 1; else hi = m; } return lo < a.length && a[lo] <= n + days; }

  // ---- session rules for a group (docs/SESSIONS.md#rules) --------------------------------------------------------------
  /**
   * Start of the session containing ms: the weekday table's open, moved back over opens that do not happen — an open whose
   * trade date is closed (the market stays shut; ms belongs to the last session that opened, as on a weekend) and a reopen
   * after a merged holiday's halt (still the session that opened before the holiday).
   */
  startFor(gid, exchange, ms, plain = plainSessionStart(exchange, ms)) {
    if (!this.near(gid, ms)) return plain;
    let start = plain;
    for (let i = 0; i < 14; i++) {
      const e = this.entry(gid, plainDateOfStart(exchange, start));
      if (e?.status === 'closed') { start = plainSessionStart(exchange, start - 1); continue; }
      const prev = plainSessionStart(exchange, start - 1);
      if (this.entry(gid, plainDateOfStart(exchange, prev))?.status === 'merged') { start = prev; continue; }
      break;
    }
    return start;
  }
  /** Trade date of a session opening at start: its weekday-table date, carried forward through merged holiday dates. */
  dateFor(gid, exchange, start) {
    let d = plainDateOfStart(exchange, start);
    for (let i = 0; i < 7; i++) { const e = this.entry(gid, d); if (e?.status !== 'merged') break; d = e.into; }
    return d;
  }
  /** The merged holiday dates folded into a session that opened at start (their halts are inside it). */
  mergedIn(gid, exchange, start) {
    const out = []; let d = plainDateOfStart(exchange, start);
    for (let i = 0; i < 7; i++) { const e = this.entry(gid, d); if (e?.status !== 'merged') break; out.push(e); d = e.into; }
    return out;
  }
  /** RTH window of a trade date clipped by an early close (empty — [close, close] — when it closes before the RTH open). */
  rthFor(gid, date, [open, close]) {
    const e = this.entry(gid, date);
    if (e?.status !== 'early-close') return [open, close];
    const c = Math.min(close, wallMs(this.groups[gid].zone, date, e.close));
    return c <= open ? [c, c] : [open, c];
  }
  // ---- session.mjs hook (session key → its group's calendar group, else the exchange default) ---------------------------
  /** The calendar group the session hook uses for a session key (null: none, the weekday table). */
  hookGroup(key) {
    const d = this.table.exchangeDefaults?.[key]; if (d) return d;
    const k = resolveSession(key), g = k.group ? SESSION_GROUPS[k.group].calendarGroup : null;
    return g && this.groups[g] ? g : this.table.exchangeDefaults?.[k.exchange] ?? null;
  }
  sessionStart(exchange, ms, plain) { const g = this.hookGroup(exchange); return g ? this.startFor(g, exchange, ms, plain) : plain; }
  tradingDate(exchange, start) { const g = this.hookGroup(exchange); return g ? this.dateFor(g, exchange, start) : plainDateOfStart(exchange, start); }
  rthWindow(exchange, date, w) { const g = this.hookGroup(exchange); return g ? this.rthFor(g, date, w) : w; }

  /**
   * The schedule of one trade date for an instrument: open (the session start), close (early close, or the normal close),
   * halts (merged holidays inside the session), RTH, status and notes. status 'closed' / 'not a trade date' / 'weekend' have
   * open = close = null.
   */
  /** @returns {any} */
  daySchedule(exchange, root, date) {
    ({ exchange, root } = splitKey(exchange, root)); const sk = sessionKey(exchange, root);
    const g = this.groupFor(exchange, root), s = sessionFor(sk), gid = g?.id;
    const cov = gid ? this.covered(gid, date) : 'none', e = gid ? this.entry(gid, date) : null, notes = [];
    if (!gid) notes.push('no exchange calendar for ' + exchange + ': the weekday session table only (holidays not known)');
    else if (cov === 'after') notes.push(date + ' is after the calendar end (' + this.groups[gid].ends + '): not covered — the weekday session table is used, holidays not known');
    else if (cov === 'before') notes.push(date + ' is before the calendar start (' + this.groups[gid].starts + '): not covered — the weekday session table is used');
    const weekday = new Date(Date.parse(date + 'T12:00:00Z')).getUTCDay();
    const base = { date, group: gid ?? null, groupBasis: g?.basis ?? null, covered: cov, entry: e, notes };
    if (weekday === 0 || weekday === 6) return { ...base, status: 'weekend', open: null, close: null, halts: [], breaks: [], rth: null };
    if (e?.status === 'closed') return { ...base, status: 'closed', open: null, close: null, halts: [], breaks: [], rth: null, name: e.name };
    if (e?.status === 'merged') return { ...base, status: 'not a trade date', into: e.into, open: null, close: null, halts: [], breaks: [], rth: null, name: e.name };
    // The weekday-table open of this date's own session (evening exchanges: the calendar day before), moved back by the rules.
    const evening = s.openHour >= 12, ownOpen = localToUtc(...shiftDate(date, evening ? -1 : 0).split('-').map(Number), s.openHour, s.openMinute, s.zone);
    const open = gid ? this.startFor(gid, sk, ownOpen, ownOpen) : ownOpen;
    const zone = gid ? this.groups[gid].zone : s.zone, normalClose = gid ? this.groups[gid].normalClose : FALLBACK_CLOSE[exchange] ?? (evening ? '16:00' : null);
    if (!gid && normalClose) notes.push('daily close ' + normalClose + ' is TradeDesk\'s assumption for ' + exchange);
    let close = normalClose ? wallMs(zone, date, normalClose) : null;
    if (e?.status === 'early-close') close = wallMs(zone, date, e.postClose ?? e.close);
    const halts = gid ? this.mergedIn(gid, sk, open).map(m => ({ name: m.name, date: m.date, from: m.haltFrom ? wallMs(zone, m.date, m.haltFrom) : null, to: nextPlainOpenAfter(sk, m.haltFrom ? wallMs(zone, m.date, m.haltFrom) : wallMs(zone, m.date, '12:00')), verified: m.verified && m.haltFrom != null, note: m.note })) : [];
    const [y, mo, d] = date.split('-').map(Number), rth0 = [localToUtc(y, mo, d, s.rthOpen[0], s.rthOpen[1], s.zone), localToUtc(y, mo, d, s.rthClose[0], s.rthClose[1], s.zone)];
    const rth = gid ? this.rthFor(gid, date, rth0) : rth0;
    const status = e?.status === 'early-close' ? 'early close' : e?.status === 'modified' ? 'modified hours (times not confirmed)' : halts.length ? 'holiday halt inside' : 'normal';
    // Daily breaks of a session group (grains 07:45–08:30 CT) on the trade date, before the close.
    const breaks = (s.breaks || []).map(([[h1, m1], [h2, m2]]) => ({ from: localToUtc(y, mo, d, h1, m1, s.zone), to: localToUtc(y, mo, d, h2, m2, s.zone) })).filter(b => close == null || b.from < close);
    if (s.basis && s !== sessionFor(exchange)) notes.push('session hours: ' + s.basis);
    if (e && !e.verified) notes.push((e.name || 'holiday') + ': ' + (e.note || 'not confirmed by a primary source'));
    for (const h of halts) if (!h.verified) notes.push(h.name + ' (' + h.date + '): ' + (h.note || 'halt time not confirmed'));
    return { ...base, status, open, close, halts, breaks, rth, name: e?.name ?? (halts[0]?.name ?? null), earlyClose: e?.status === 'early-close' ? e.close : null };
  }

  /**
   * Market state of an instrument at ms (F18.02): 'open' | 'pre-open' | 'closed' | 'halted' | 'unknown', with the phase
   * (overnight / regular / pre-market / post-market), the trade date, the schedule and the reason. `observed` is the
   * exchange's own market mode ({ mode, atMs }) — used only when it was received at or before ms (no future data) and
   * inside the current session; it wins over the schedule and a disagreement is stated. Missing data never means closed.
   */
  /** @param {string} exchange @param {string|null} root @param {number} ms @param {{ mode: string, atMs: number }|null} [observed] */
  marketState(exchange, root, ms, observed = null) {
    ({ exchange, root } = splitKey(exchange, root)); const sk = sessionKey(exchange, root);
    const g = this.groupFor(exchange, root), gid = g?.id;
    const start = gid ? this.startFor(gid, sk, ms) : plainSessionStart(sk, ms);
    const date = gid ? this.dateFor(gid, sk, start) : plainDateOfStart(sk, start);
    const day = this.daySchedule(exchange, root, date), notes = [...day.notes];
    let state = 'open', phase = null, reason = '', next = null;
    const preOpen = (gid ? this.groups[gid].preOpenMinutes : 0) * 60e3;
    const nextOpen = () => nextRealOpen(this, gid, sk, ms);
    if (day.open == null || day.close == null) { state = 'unknown'; reason = day.close == null ? 'no daily close known for ' + exchange : 'no session'; }
    else if (ms >= day.close) { next = nextOpen(); state = next != null && ms >= next - preOpen ? 'pre-open' : 'closed'; reason = state === 'pre-open' ? 'pre-open before the ' + clockText(exchange, next) + ' open' : (day.earlyClose ? 'early close ' + day.earlyClose + (day.name ? ' (' + day.name + ')' : '') : 'after the session close') + (next != null ? '; next open ' + clockText(exchange, next) : ''); }
    else {
      const h = day.halts.find(x => x.from != null && ms >= x.from && ms < x.to), br = day.breaks.find(x => ms >= x.from && ms < x.to);
      if (br) { next = br.to; state = ms >= br.to - preOpen ? 'pre-open' : 'closed'; reason = 'daily break ' + clockText(exchange, br.from).slice(11) + '–' + clockText(exchange, br.to).slice(11) + (state === 'pre-open' ? '; pre-open before the ' : '; the day session opens ') + clockText(exchange, br.to); }
      else if (h) { next = h.to; state = ms >= h.to - preOpen ? 'pre-open' : 'closed'; reason = h.name + ' holiday halt, reopens ' + clockText(exchange, h.to) + ' for trade date ' + date; }
      else {
        const unknownHalt = day.halts.find(x => x.from == null && sameDate(exchange, ms, x.date));
        if (unknownHalt) notes.push(unknownHalt.name + ': trading halts early today; the time is not confirmed — shown as open until the exchange says otherwise');
        if (exchange === 'US') phase = ms < day.rth[0] ? 'pre-market' : ms < day.rth[1] ? 'regular' : 'post-market';
        else phase = day.rth && ms >= day.rth[0] && ms < day.rth[1] ? 'regular' : 'overnight';
        reason = phase + (day.earlyClose ? '; early close ' + day.earlyClose + (day.name ? ' (' + day.name + ')' : '') : '');
      }
    }
    let source = 'calendar';
    if (observed?.mode && observed.atMs != null && observed.atMs <= ms && observed.atMs >= start) {
      const o = mapMode(observed.mode);
      if (o && o !== state) { notes.push('exchange market mode "' + observed.mode + '" (received ' + clockText(exchange, observed.atMs) + ') — the calendar expects ' + state); state = o; source = 'exchange'; reason = 'exchange market mode: ' + observed.mode; }
      else if (o) source = 'calendar + exchange';
      else notes.push('exchange market mode "' + observed.mode + '" not recognised (shown as received)');
    }
    return { state, phase, reason, tradeDate: date, sessionStart: start, close: day.close, next, day, source, notes };
  }
  /** Calendar rows of an instrument's group from date on (upcoming holidays / early closes), at most n. */
  /** @returns {any[]} */
  upcoming(exchange, root, fromDate, n = 6) {
    const g = this.groupFor(exchange, root); if (!g) return [];
    return (this.table.days[g.id] || []).filter(e => e.date >= fromDate && e.status !== 'open').slice(0, n);
  }
  /**
   * Scheduled auctions of a trade date (F18.02): the session open (futures: the Globex opening auction; US: the opening
   * cross at 09:30) and, for US stocks, the closing cross at the regular close (13:00 on early-close days).
   */
  auctions(exchange, root, date) {
    ({ exchange, root } = splitKey(exchange, root));
    const d = this.daySchedule(exchange, root, date); if (d.open == null) return [];
    if (exchange === 'US') return [{ kind: 'opening cross', ms: d.rth[0] }, { kind: 'closing cross', ms: d.rth[1] }];
    return [{ kind: 'opening auction', ms: d.open }, ...d.breaks.filter(b => d.close == null || b.to < d.close).map(b => ({ kind: 'day-session opening', ms: b.to })), ...d.halts.filter(h => h.to != null && h.from != null).map(h => ({ kind: 'reopening auction (' + h.name + ')', ms: h.to }))];
  }
}

/** (exchange, root) from a session key given as the exchange ('CBOT:ZC', null → 'CBOT', 'ZC'). */
function splitKey(exchange, root) { if (exchange && exchange.includes(':')) { const k = resolveSession(exchange); return { exchange: k.exchange, root: root ?? k.root }; } return { exchange, root }; }
/** Daily close for exchanges without a calendar group (TradeDesk's assumption, stated). */
const FALLBACK_CLOSE = { EUREX: '22:00', FX: '17:00' };
function exchangeClockZone(ms, zone) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit' });
  const o = {}; for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value; return { year: +o.year, month: +o.month, day: +o.day };
}
const sameDate = (exchange, ms, date) => ymd(exchangeClock(exchange, ms)) === date;
const clockText = (exchange, ms) => { const p = exchangeClock(exchange, ms); return ymd(p) + ' ' + pad(p.hour) + ':' + pad(p.minute); };
/** The first weekday-table open strictly after ms. */
function nextPlainOpenAfter(exchange, ms) {
  for (let k = 0; k < 10; k++) { const o = plainSessionStart(exchange, ms + k * 864e5 + 1); if (o > ms) return o; }
  return null;
}
/** The first real session open after ms (an open the calendar rules keep). */
function nextRealOpen(cal, gid, exchange, ms) {
  let t = ms;
  for (let k = 0; k < 14; k++) { const o = nextPlainOpenAfter(exchange, t); if (o == null) return null; if (!gid || cal.startFor(gid, exchange, o, o) === o) return o; t = o; }
  return null;
}
/** Exchange market-mode text → state (Rithmic MM strings; unknown text → null). */
export function mapMode(text) {
  const t = String(text || '').toLowerCase().replace(/[\s_-]+/g, '');
  if (!t) return null;
  if (/halt|pause|suspend|freeze/.test(t)) return 'halted';
  if (/preopen|premarket|preclose/.test(t)) return 'pre-open';
  if (/clos|endofday|nottrading/.test(t)) return 'closed';
  if (/open|trading|continuous/.test(t)) return 'open';
  return null;
}
/**
 * TradeDesk auction-print rule (F18.02 auction inclusion/exclusion): a trade with no aggressor side whose time is within
 * [auction, auction + toleranceMs) of a scheduled auction. Labelled TradeDesk's rule: the feeds carry no auction flag.
 */
export function isAuctionPrint(ms, side, auctions, toleranceMs = 1000) {
  return side === 0 && auctions.some(a => ms >= a.ms && ms < a.ms + toleranceMs);
}

/** Load a table and install it into session.mjs (the desk's browser pages). Returns the calendar. */
export function installCalendar(table) { const cal = table instanceof Calendar ? table : new Calendar(table); setSessionCalendar(cal); return cal; }

// Futures board rules (the Futures watch panel). Pure: numbers in, reads out, shared by the server reader
// (server/desk/breadth.mjs) and the tests. Kevin's decisions (VISION.md, 2026-11-11): change is measured from the prior
// settlement; strength is the rank by that change plus the move over the last minutes; the NQ ÷ QQQ and ES ÷ SPY ratios are
// live in regular hours and frozen at the session close outside them. The board shows reads in coaching words; it never
// says what to do.

import { usable, valueAgo } from './breadth.mjs';
import { sessionCalendar } from './session.mjs';

export const FUTURES = ['ES', 'NQ', 'RTY', 'YM'];
/** The symbols asked of Schwab; it answers each keyed by the front contract (/ESZ26). */
export const FUTURE_QUOTES = FUTURES.map(r => '/' + r);
/** The conversions shown: the future ÷ the ETF its option levels come from. */
export const RATIO_PAIRS = [{ future: 'NQ', etf: 'QQQ' }, { future: 'ES', etf: 'SPY' }];

/** Schwab's key for a future ('/ESZ26', or the bare '/ES') → { root, contract } with the desk's name (ESZ6; null when bare). */
export function contractOf(key) {
  const m = /^\/(ES|NQ|RTY|YM)(?:([FGHJKMNQUVXZ])\d?(\d))?$/.exec(String(key || ''));
  return m ? { root: m[1], contract: m[2] ? m[1] + m[2] + m[3] : null } : null;
}

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const ctClock = ms => { const p = Object.fromEntries(CT.formatToParts(new Date(ms)).map(x => [x.type, x.value])); return { day: p.weekday, minutes: Number(p.hour) * 60 + Number(p.minute) }; };
/**
 * The plain weekly hours of CME equity index futures: Sunday 5:00 PM to Friday 4:00 PM CT, less the daily 4:00–5:00 PM
 * break. Holidays are not known here: futuresState below asks the desk's exchange calendar first and uses this only when
 * no calendar is installed.
 */
export function futuresTrading(ms) {
  const { day, minutes } = ctClock(ms);
  if (day === 'Sat') return false;
  if (day === 'Sun') return minutes >= 17 * 60;
  if (day === 'Fri') return minutes < 16 * 60;
  return minutes < 16 * 60 || minutes >= 17 * 60;
}
/**
 * Whether the four futures trade at a time, from the desk's own exchange calendar (src/core/calendar.mjs, the one behind the
 * Sessions panel and the stock-hours check): full holidays, holiday halts and early closes of the CME equity index group
 * (ES, NQ, RTY and YM are all in it, so ES answers for the four). { trading, reason, source, calendarEnds }:
 *   source 'calendar'      the calendar covers this date
 *   source 'not covered'   the date is past the calendar's end: the plain weekly hours, holidays not known (calendarEnds says when it ended)
 *   source 'weekly hours'  no calendar installed: the plain weekly hours
 */
export const futuresState = ms => futureHours('CME', 'ES', ms);
/** The same answer for any future the calendar knows (the Macro panel: NYMEX CL, COMEX GC, CME BTC, CBOT ZN, CME 6E; the same weekly hours). */
export function futureHours(exchange, root, ms) {
  const cal = sessionCalendar();
  if (cal?.marketState) {
    try {
      const s = cal.marketState(exchange, root, ms), covered = s.day?.covered === 'covered';
      if (s.state !== 'unknown') return { trading: s.state === 'open', reason: s.reason || null, source: covered ? 'calendar' : 'not covered', calendarEnds: covered ? null : cal.groups?.[s.day?.group]?.ends ?? null };
    } catch { /* a calendar that cannot answer: the weekly hours below */ }
  }
  return { trading: futuresTrading(ms), reason: null, source: 'weekly hours', calendarEnds: null };
}
/**
 * Schwab keeps the day-before's settlement as the "prior settlement" after the 5:00 PM CT reopen until the final
 * settlement arrives (seen between 6:07 and 7:24 PM CT). 'pending' = inside that window (Monday to Thursday, 5:00 to
 * 7:30 PM CT) and the reader has not seen the settlement change since 4:00 PM CT; otherwise 'in'.
 */
export function settlementState(now, changedAt) {
  const { day, minutes } = ctClock(now);
  if (day === 'Sat' || day === 'Sun' || day === 'Fri' || minutes < 17 * 60 || minutes >= 19 * 60 + 30) return 'in';
  const fourPm = now - (minutes - 16 * 60) * 60e3;
  return changedAt != null && changedAt >= fourPm ? 'in' : 'pending';
}

/** The coaching lines under the table: what the four are doing, in plain words. Never an instruction. */
export function coachingWords(rows, minutes) {
  if (rows.some(r => r.pct == null)) return ['Waiting for all four futures.'];
  const up = rows.filter(r => r.pct > 0).length, down = rows.filter(r => r.pct < 0).length;
  const sorted = [...rows].sort((a, b) => b.pct - a.pct), top = sorted[0], bottom = sorted.at(-1), lines = [];
  lines.push(up === rows.length ? 'All four are up on the day: a broad move.' : down === rows.length ? 'All four are down on the day: broad weakness.' : `Mixed day: ${up} up, ${down} down.`);
  if (top.pct !== bottom.pct) lines.push(`${top.root} is strongest and ${bottom.root} is weakest, ${(top.pct - bottom.pct).toFixed(2)} percentage points apart.`);
  if (top.root === 'NQ' && bottom.root === 'RTY') lines.push('NQ leads and RTY lags: a narrow, tech-led move.');
  else if (top.root === 'RTY') lines.push('RTY leads: small caps are taking part.');
  if (rows.every(r => r.pctRecent != null)) {
    const lead = [...rows].sort((a, b) => b.pctRecent - a.pctRecent)[0];
    lines.push(lead.root === top.root ? `${top.root} also leads over the last ${minutes} minutes.` : `Over the last ${minutes} minutes ${lead.root} is leading, not ${top.root}: the day's leader is not leading right now.`);
  }
  return lines;
}

/**
 * Everything the Futures panel shows.
 *   rth        whether the stock market is in regular hours (the ratios are live only then)
 *   quotes     { '/ES': { last, prevClose, t, contract, expiry }, …, QQQ: { last, t }, SPY: { last, t } }
 *   samples    { ES: [{ t, v }], … }   each future's recent prices, oldest first (the look-back)
 *   frozen     { NQ: { ratio, future, etf, at, session }, ES: … }   the ratios at the last session close
 *   settleChangedAt  { ES: ms | null, … }   when the reader last saw Schwab's prior settlement change
 *   rolled     { ES: { from, to, at }, … }   a contract change the reader saw
 */
export function futuresBoard({ now, rth, quotes = {}, samples = {}, frozen = {}, settleChangedAt = {}, rolled = {}, minutes = 15, staleSeconds = 20, feedStale = false }) {
  const hours = futuresState(now), trading = hours.trading, old = t => !(t > 0) || now - t > staleSeconds * 1000;
  const rows = FUTURES.map(root => {
    const q = quotes['/' + root], last = usable(q?.last) ? q.last : null, settle = usable(q?.prevClose) && q.prevClose > 0 ? q.prevClose : null;
    const ago = valueAgo(samples[root], now, minutes), expiresInDays = q?.expiry > 0 ? Math.max(0, Math.ceil((q.expiry - now) / 86400e3)) : null;
    return { root, contract: q?.contract ?? null, last, settle, change: last != null && settle != null ? last - settle : null, pct: last != null && settle != null ? (last - settle) / settle * 100 : null,
      ago, pctRecent: last != null && ago != null && ago > 0 ? (last - ago) / ago * 100 : null, time: q?.t > 0 ? q.t : null, stale: !q || feedStale || (trading && old(q.t)), expiresInDays, rank: null };
  });
  const order = key => rows.every(r => r[key] != null) ? [...rows].sort((a, b) => b[key] - a[key]).map(r => r.root) : null;
  const day = order('pct'), recent = order('pctRecent');
  if (day) for (const r of rows) r.rank = day.indexOf(r.root) + 1;
  const ratios = RATIO_PAIRS.map(({ future, etf }) => {
    const f = quotes['/' + future], e = quotes[etf];
    if (rth) {
      const ok = usable(f?.last) && usable(e?.last) && e.last > 0;
      return { future, etf, mode: 'live', ratio: ok ? f.last / e.last : null, futurePrice: f?.last ?? null, etfPrice: e?.last ?? null, at: ok ? Math.min(f.t || 0, e.t || 0) || null : null, session: null, stale: !ok || feedStale || old(f.t) || old(e.t) };
    }
    const z = frozen[future];
    return z?.ratio > 0 ? { future, etf, mode: 'close', ratio: z.ratio, futurePrice: z.future, etfPrice: z.etf, at: z.at, session: z.session, stale: false }
      : { future, etf, mode: 'none', ratio: null, futurePrice: null, etfPrice: null, at: null, session: null, stale: false };
  });
  // The settlement of these futures is struck at the stock close: one within 0.2 % of the future's price at that close is
  // the new one (seen 2026-11-11: ES settled 7640.5 against 7642.5 at the close, NQ 28473.25 against 28484; the day-before's
  // was 1.3 % away). This is how the board knows after a desk restart, when the reader did not see the change happen.
  const atClose = RATIO_PAIRS.every(({ future }) => { const z = frozen[future], s = rows.find(r => r.root === future)?.settle; return z?.future > 0 && s != null && Math.abs(s - z.future) / z.future <= 0.002; });
  const settlement = !atClose && rows.some(r => settlementState(now, settleChangedAt[r.root] ?? null) === 'pending') ? 'pending' : 'in';
  const notes = [];
  if (settlement === 'pending') notes.push('Change may still be measured from the day-before\'s settlement: Schwab brings in the new one between about 6 and 7:30 PM CT.');
  for (const r of rows) {
    const x = rolled[r.root];
    if (x) notes.push(`${r.root} changed contract (${x.from} → ${x.to}): the next contract costs more, so its change and ratio step on that day.`);
    else if (r.expiresInDays != null && r.expiresInDays <= 8) notes.push(`${r.contract || r.root} expires in ${r.expiresInDays} day${r.expiresInDays === 1 ? '' : 's'}: the ratio steps up when the contract changes.`);
  }
  if (!trading) notes.push('Futures are not trading now' + (hours.reason ? ' (' + hours.reason + ', CT)' : ' (daily break or weekend)') + ': these are the last prices.');
  if (hours.source === 'not covered') notes.push('Holidays are not known for this date: the desk calendar ends ' + (hours.calendarEnds || 'earlier') + ', so the plain weekly hours are used.');
  return { trading, hours: hours.source, minutes, rows, strongest: day?.[0] ?? null, weakest: day?.at(-1) ?? null, leading: recent?.[0] ?? null, lagging: recent?.at(-1) ?? null, settlement, ratios, words: coachingWords(rows, minutes), notes };
}

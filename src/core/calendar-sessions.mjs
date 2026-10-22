// Custom sessions and segment definitions (sessions step 10b: PROJECT F18.03 as scoped for this batch; rules in
// docs/SESSIONS.md#custom-sessions). A definition is a named list of daily segments in one time zone (the exchange's by
// default, or e.g. Europe/London for a London segment). Each trade date's segments are resolved against the exchange
// calendar: no segments on a closed day or a merged holiday date, cut at an early close, and every DST edge (a skipped or
// repeated wall time) is stated. Not a replay-engine source.

import { localToUtc, sessionFor } from './session.mjs';
import { shiftDate } from './calendar.mjs';

const CLOCK = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const parseHHMM = t => { const m = CLOCK.exec(String(t ?? '').trim()); return m ? +m[1] * 60 + +m[2] : null; };
const pad = n => String(n).padStart(2, '0');
const clock = m => pad(Math.floor(m / 60)) + ':' + pad(m % 60);
const fmt = new Map();
function wall(ms, zone) {
  let f = fmt.get(zone); if (!f) fmt.set(zone, f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }));
  const o = {}; for (const p of f.formatToParts(new Date(ms))) o[p.type] = p.value;
  return o.year + '-' + o.month + '-' + o.day + ' ' + o.hour + ':' + o.minute;
}
/**
 * The instant of wall clock `minutes` on calendar date d in zone. A time the clocks skip (spring forward) is the first
 * instant after the gap (the next whole hour: US and EU changes skip whole hours); a time that occurs twice (fall back) is
 * its first occurrence. Both are stated in `note`. (The same rule as the TPO custom window, docs/STUDIES.md.)
 */
export function wallInstant(zone, d, minutes) {
  const [y, m, dd] = d.split('-').map(Number), text = d + ' ' + clock(minutes);
  const guess = localToUtc(y, m, dd, Math.floor(minutes / 60), minutes % 60, zone);
  const hits = [guess - 3600e3, guess, guess + 3600e3].filter(t => wall(t, zone) === text);
  if (hits.length) return { ms: Math.min(...hits), note: hits.length > 1 ? text + ' ' + zone + ' occurs twice (clocks fall back): the first occurrence is used' : null };
  for (let h = Math.floor(minutes / 60) + 1; h <= 24; h++) {
    const day = h === 24 ? shiftDate(d, 1) : d, t2 = day + ' ' + pad(h % 24) + ':00', [a, b, c] = day.split('-').map(Number), g = localToUtc(a, b, c, h % 24, 0, zone);
    const ok = [g - 3600e3, g, g + 3600e3].filter(t => wall(t, zone) === t2);
    if (ok.length) return { ms: Math.min(...ok), note: text + ' ' + zone + ' does not exist (clocks spring forward): ' + pad(h % 24) + ':00 is used' };
  }
  return { ms: guess, note: text + ' ' + zone + ' could not be resolved exactly' };
}

/** TradeDesk presets (labelled as TradeDesk's own; times in the exchange zone unless a zone is given). */
export const SESSION_PRESETS = {
  'cme-globex': { name: 'CME Globex: Asia / London / US / post (TradeDesk preset)', segments: [{ name: 'Asia', from: '17:00', to: '02:00' }, { name: 'London', from: '02:00', to: '08:30' }, { name: 'US regular', from: '08:30', to: '15:00' }, { name: 'Post', from: '15:00', to: '16:00' }] },
  'cme-london-local': { name: 'London open 08:00–12:00 London time (TradeDesk preset)', zone: 'Europe/London', segments: [{ name: 'London morning', from: '08:00', to: '12:00' }] },
  'us-extended': { name: 'US stocks: pre-market / regular / post-market (TradeDesk preset)', segments: [{ name: 'Pre-market', from: '04:00', to: '09:30' }, { name: 'Regular', from: '09:30', to: '16:00' }, { name: 'Post-market', from: '16:00', to: '20:00' }] },
};

/**
 * Validate a definition for an exchange: { name, zone?, dayStart?, segments: [{ name, from, to }] }. dayStart (default:
 * the exchange's session open time, 17:00 for CME, 04:00 for US) splits the clock: a segment time at or after dayStart
 * belongs to the calendar day before the trade date (evening exchanges only; morning exchanges use the trade date). A
 * segment with from > to crosses midnight (from on the day before). Segments must not overlap and from ≠ to.
 * Returns { def, problems } — def is null when unusable.
 */
/** @param {any} raw @param {string} exchange @returns {{ def: any, problems: string[] }} */
export function readDefinition(raw, exchange) {
  const problems = [], s = sessionFor(exchange);
  const name = String(raw?.name ?? '').trim() || 'Custom session';
  let zone = raw?.zone || s.zone;
  try { new Intl.DateTimeFormat('en-US', { timeZone: zone }).format(0); } catch { problems.push('unknown time zone ' + JSON.stringify(zone) + ': the exchange zone ' + s.zone + ' is used'); zone = s.zone; }
  const evening = s.openHour >= 12, dayStart = parseHHMM(raw?.dayStart) ?? (evening ? s.openHour * 60 + s.openMinute : 0);
  const segs = [], names = new Set();
  for (const [i, x] of (Array.isArray(raw?.segments) ? raw.segments : []).entries()) {
    const f = parseHHMM(x?.from), t = parseHHMM(x?.to), n = String(x?.name ?? '').trim() || 'Segment ' + (i + 1);
    if (f === null || t === null) { problems.push(n + ': from/to must be HH:MM (got ' + JSON.stringify(x?.from) + '–' + JSON.stringify(x?.to) + '): left out'); continue; }
    if (f === t) { problems.push(n + ': empty (from = to): left out'); continue; }
    if (names.has(n)) { problems.push(n + ': duplicate name: left out'); continue; }
    names.add(n); segs.push({ name: n, from: f, to: t });
  }
  // Overlap on the session clock (minutes after dayStart; a midnight-crossing segment is one interval on it).
  const off = m => evening ? (m - dayStart + 1440) % 1440 : m;
  const iv = segs.map(x => { const a = off(x.from); let b = off(x.to); if (b <= a) b += 1440; return { x, a, b }; }).sort((p, q) => p.a - q.a);
  const keep = [];
  for (const v of iv) { const prev = keep[keep.length - 1]; if (prev && v.a < prev.b) problems.push(v.x.name + ' overlaps ' + prev.x.name + ': left out'); else keep.push(v); }
  if (!keep.length) problems.push('no usable segment');
  return { def: keep.length ? { name, zone, dayStart, evening, segments: keep.map(v => v.x) } : null, problems };
}

/**
 * The segments of trade date `date` (UTC ms windows), clipped to that date's session from the calendar's day schedule
 * (`cal` may be null: the weekday table, stated). Each: { name, start, end, notes, clipped }. Also { schedule, notes }.
 */
/** @param {any} def @param {string} exchange @param {string|null} root @param {string} date @param {any} [cal] @returns {{ segments: any[], notes: string[], schedule: any }} */
export function segmentWindows(def, exchange, root, date, cal = null) {
  const notes = [], out = [];
  const sched = cal ? cal.daySchedule(exchange, root, date) : null;
  if (sched) notes.push(...sched.notes);
  else notes.push('no exchange calendar installed: weekday session table only (holidays and early closes not known)');
  if (sched && sched.open == null) { notes.push(date + ': ' + sched.status + (sched.name ? ' (' + sched.name + ')' : '') + (sched.into ? ' — its trading counts for ' + sched.into : '') + ': no segments'); return { segments: [], notes, schedule: sched }; }
  const wd = new Date(Date.parse(date + 'T12:00:00Z')).getUTCDay();
  if (!sched && (wd === 0 || wd === 6)) { notes.push(date + ' is a weekend: no segments'); return { segments: [], notes, schedule: null }; }
  for (const seg of def.segments) {
    const dayOf = m => def.evening && m >= def.dayStart ? shiftDate(date, -1) : date;
    const fromDay = seg.from > seg.to && !(def.evening && seg.from >= def.dayStart) ? shiftDate(date, -1) : dayOf(seg.from);
    const a = wallInstant(def.zone, fromDay, seg.from), b = wallInstant(def.zone, dayOf(seg.to), seg.to);
    const sn = [a.note, b.note].filter(Boolean);
    let start = a.ms, end = b.ms, clipped = null;
    if (sched?.open != null && start < sched.open) { start = sched.open; clipped = 'starts at the session open'; }
    if (sched?.close != null && end > sched.close) { end = sched.close; clipped = (clipped ? clipped + '; ' : '') + (sched.earlyClose ? 'cut at the early close ' + sched.earlyClose : 'cut at the session close'); }
    if (end <= start) { notes.push(seg.name + ': outside the session of ' + date + (sched?.earlyClose ? ' (early close ' + sched.earlyClose + ')' : '') + ': left out'); continue; }
    for (const h of sched?.halts || []) if (h.from != null && h.from < end && h.to > start) sn.push('includes the ' + h.name + ' halt');
    out.push({ name: seg.name, start, end, notes: sn, clipped });
  }
  return { segments: out, notes, schedule: sched };
}

/** The segment containing ms (null when ms is between segments or outside the session), with its trade date. */
/** @param {any} def @param {string} exchange @param {string|null} root @param {number} ms @param {(ms: number) => string} tradeDateOf @param {any} [cal] */
export function segmentAt(def, exchange, root, ms, tradeDateOf, cal = null) {
  const date = tradeDateOf(ms), r = segmentWindows(def, exchange, root, date, cal);
  const seg = r.segments.find(s => ms >= s.start && ms < s.end) || null;
  return { date, segment: seg, notes: r.notes };
}

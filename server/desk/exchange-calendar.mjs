// The exchange calendar on the desk server (server-residuals batch; rules in docs/handoff/2026-10-22-server-residuals.md#calendar).
//
// The checked-in table (data/calendar/exchange-calendar.v1.json, sessions step 10b) is installed into src/core/session.mjs
// when the market engine loads, so the server's session rules — replay and live market rollovers, Session stats'
// exchange-value session checks, server alert segment resets, GEX expiry days — follow holidays, merged holiday trade
// dates and early closes exactly as the desk's browser pages do. This file is a replay-engine source: which calendar
// is installed determines replay state.
//
// A calendar edit is detectable: `calendarIdentity` (table version + SHA-256 of the table text + a digest of any live
// provider answers inside a range) is part of every persisted keyframe's context and of every durable replay checkpoint,
// so state built under another table is never resumed — it is rebuilt by replay. No engine-version bump is needed for a
// table edit; one is needed only when these rules change.

import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { installCalendar, shiftDate } from '../../src/core/calendar.mjs';
import { sessionKey } from '../../src/core/session.mjs';

const TABLE_URL = new URL('../../data/calendar/exchange-calendar.v1.json', import.meta.url);
let installed = null;

/**
 * Load and install the checked-in table (once per process). Returns { calendar, version, published, sha256, error }. A
 * process that may not read data/ (the permission-restricted acceptance hubs) or a missing/invalid table gets no calendar:
 * the weekday session table, stated in `error` (server.log, status) and in the identity (version null), so state built
 * without the calendar is never mixed with state built with it.
 */
export function serverCalendar() {
  if (installed) return installed;
  try {
    const text = readFileSync(TABLE_URL, 'utf8').replace(/\r\n/g, '\n');
    const calendar = installCalendar(JSON.parse(text));
    installed = { calendar, version: calendar.version, published: calendar.published, sha256: createHash('sha256').update(text).digest('hex'), error: null };
  } catch (e) {
    installed = { calendar: null, version: null, published: null, sha256: null, error: 'exchange calendar not loaded (' + String(e.code || e.message || e) + '): weekday session table only' };
  }
  return installed;
}

const isoDate = ms => new Date(ms).toISOString().slice(0, 10);
/**
 * The calendar groups whose rules a market of each instrument key ('CME:MNQZ6') can read: the group its session key uses
 * (Calendar.hookGroup, the session rules) and its product's or exchange's group (Calendar.groupFor). Null without a calendar.
 */
export function calendarGroupsFor(keys) {
  const { calendar } = serverCalendar(); if (!calendar) return null;
  const out = new Set();
  for (const key of keys) {
    const i = key.indexOf(':'), exchange = key.slice(0, i), symbol = key.slice(i + 1);
    const a = calendar.hookGroup(sessionKey(exchange, symbol)), b = calendar.groupFor(exchange, symbol)?.id;
    if (a) out.add(a); if (b) out.add(b);
  }
  return [...out].sort();
}
/**
 * What a replay's session rules depended on: { version, sha256, live }. `live` is null without a live-hours provider;
 * otherwise a SHA-256 over the provider's answers (per group) for the UTC dates of [fromMs − 1 day, toMs + 1 day] that
 * the provider covers (today … today + 365 days). Two replays with equal identities saw the same calendar for that range.
 * `groups` (calendarGroupsFor the replay's instruments): only those groups' answers count — Schwab's market hours answer the
 * US equities group only, so a futures replay of today's recording does not depend on them (fix/full-day-replay: it was
 * kept off the worker threads and replayed on the desk's event loop); null = every group.
 */
export function calendarIdentity(fromMs = null, toMs = null, groups = null) {
  const { calendar, version, sha256 } = serverCalendar();
  if (!calendar?.live || fromMs == null || toMs == null) return { version, sha256, live: null };
  const h = createHash('sha256'); let any = false;
  const first = shiftDate(isoDate(fromMs), -1), last = shiftDate(isoDate(toMs), 1);
  for (const gid of Object.keys(calendar.groups)) {
    if (groups && !groups.includes(gid)) continue;
    const today = calendar.todayIn(gid), end = shiftDate(today, 365);
    for (let d = first > today ? first : today, n = 0; d <= last && d <= end && n < 400; d = shiftDate(d, 1), n++) {
      const row = calendar.live.hoursFor(gid, d);
      if (row === undefined) continue;
      any = true; h.update(gid + ' ' + d + ' ' + JSON.stringify(row) + '\n');
    }
  }
  return { version, sha256, live: any ? h.digest('hex') : null };
}
/** Short text for logs and status: "exchange calendar v1 (2026-10-22) sha256 1a2b3c4d…". */
export const calendarText = () => { const c = serverCalendar(); return c.error ? c.error : 'exchange calendar v' + c.version + ' (' + c.published + ') sha256 ' + c.sha256.slice(0, 12); };

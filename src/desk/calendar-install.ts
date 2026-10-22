// Installs the checked-in exchange calendar (data/calendar, src/core/calendar.mjs) into the session rules of this desk
// page, before any panel runs: every chart, profile, TPO, IB, statistics row and reset on the page then follows holidays,
// merged holiday trade dates and early closes. The desk server installs the same table (server/desk/exchange-calendar.mjs),
// so replay and live state follow the same rules. Imported first by every desk entry point (main.ts, popout.ts).
import table from '../../data/calendar/exchange-calendar.v1.json' with { type: 'json' };
import { installCalendar } from '../core/calendar.mjs';

export const deskCalendar = installCalendar(table);

let liveText = '';
/**
 * The hub's calendar status (status.calendar): while Schwab is connected the hub answers US-equity dates from Schwab's
 * market hours (today … +1 year); the same answers are used here, so the page's sessions match the server's. null / no
 * live rows: the checked-in table only.
 */
export function applyHubCalendar(cal: { live?: { group: string; rows: Record<string, any> } | null } | null | undefined) {
  const live = cal?.live && cal.live.rows && typeof cal.live.rows === 'object' ? cal.live : null, text = live ? JSON.stringify(live) : '';
  if (text === liveText) return;
  liveText = text;
  deskCalendar.setLiveHours(live ? { covers: (gid: string) => gid === live.group, hoursFor: (gid: string, date: string) => (gid === live.group && Object.prototype.hasOwnProperty.call(live.rows, date) ? live.rows[date] : undefined) } : null);
}

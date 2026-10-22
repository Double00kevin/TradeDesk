// Installs the checked-in exchange calendar (data/calendar, src/core/calendar.mjs) into the session rules of this desk
// page, before any panel runs: every chart, profile, TPO, IB, statistics row and reset on the page then follows holidays,
// merged holiday trade dates and early closes. The desk server does not install it (replay state unchanged). Imported first
// by every desk entry point (main.ts, popout.ts).
import table from '../../data/calendar/exchange-calendar.v1.json' with { type: 'json' };
import { installCalendar } from '../core/calendar.mjs';

export const deskCalendar = installCalendar(table);

// The provider history window of a time chart: whole days before the open of the store's session.
import { sessionStart as sessionOpenAt } from '../../core/session.mjs';

/**
 * End (seconds) of a chart's history request: the open of the session holding `sessionStartUs`.
 * A replay store holds a seed (its first recorded event, replay.firstUs) until the first print
 * establishes the session; the seed and the established start give the same end. 0 without a session.
 */
export function historyEndS(exchange: string, sessionStartUs: number): number {
  return sessionStartUs > 0 ? Math.floor(sessionOpenAt(exchange || 'CME', sessionStartUs / 1000) / 1000) : 0;
}

/** A gap at least this long between the history (or the session start) and the first loaded trade is reported (µs). */
export const HISTORY_GAP_US = 5 * 60e6;
/** Days a reply may start after the window asked, or end before it, without a note: a weekend and a holiday. */
export const HISTORY_SLACK_DAYS = 4;

/**
 * Notes about a history reply itself (V1 reconciliation 7A3, November 6, 2026: a short, empty or refused reply was not
 * said on the chart). `rows` are provider rows ([…, startUs, endUs, …] at 4 / 5); `rows.refused` is the provider's
 * non-zero reply code when it refused the request after sending some or none (rp 7, "no data", is not a refusal).
 * The window asked is [endS − days × 86,400 s, endS). Nothing is said for a reply that covers it within the slack.
 */
export function historyFetchNotes(rows: any[] & { refused?: number | null }, o: { what: string; days: number; endS: number; exchange: string; day: (us: number) => string; window?: boolean }): string[] {
  const out: string[] = [];
  if (rows.refused != null) out.push(o.what + ': the provider refused the request (code ' + rows.refused + ') after ' + rows.length + ' row(s)');
  if (!rows.length) { if (o.exchange !== 'FX') out.push('no ' + o.what + ' returned for the ' + o.days + ' day(s) asked' + (o.days <= HISTORY_SLACK_DAYS ? ' (a window without trading, such as a weekend or a holiday, has none)' : '')); return out; }
  if (o.window === false) return out; // rows built from several sources (a continuous series): no single window to check
  let first = Infinity, last = -Infinity;
  for (const r of rows) { if (r[4] < first) first = r[4]; if (r[5] > last) last = r[5]; }
  const fromUs = (o.endS - o.days * 86400) * 1e6, toUs = o.endS * 1e6, slack = HISTORY_SLACK_DAYS * 86400e6;
  // Worded by what was returned, not as a fault: a young contract or a provider's own depth (Schwab keeps about six weeks of
  // minutes) is a normal reason for a later start.
  if (first > fromUs + slack) out.push('the ' + o.what + ' that came back starts ' + o.day(first) + '; the ' + o.days + '-day window asked began ' + o.day(fromUs) + ' (nothing earlier came back)');
  if (last < toUs - slack) out.push('the ' + o.what + ' that came back ends ' + o.day(last) + '; the window asked ended ' + o.day(toUs) + ' (nothing later came back)');
  return out;
}

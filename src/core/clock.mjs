// The desk's display clock: which time zone the "exchange" clock uses (tape, Pattern Builder hits and reports) and a
// wall-clock formatter. Kept out of session.mjs on purpose: session.mjs is a replay-engine source fingerprinted by
// tests/desk-replay-engine-lock.test.mjs, and display helpers must not change the engine fingerprint.

/** Zone of the desk's "exchange" clock: Berlin for EUREX, otherwise Chicago. */
export const clockZone = exchange => exchange === 'EUREX' ? 'Europe/Berlin' : 'America/Chicago';

const formatters = new Map();
/** Wall-clock date and time of UTC ms `ms` in `zone`, as 'YYYY-MM-DD HH:MM:SS' (seconds truncated). */
export function wallClock(ms, zone) {
  let f = formatters.get(zone);
  if (!f) formatters.set(zone, f = new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  const p = {};
  for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
  return p.year + '-' + p.month + '-' + p.day + ' ' + p.hour + ':' + p.minute + ':' + p.second;
}

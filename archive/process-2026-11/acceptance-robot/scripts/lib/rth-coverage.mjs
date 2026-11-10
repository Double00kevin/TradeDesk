// The endurance contract is one regular weekday, 08:30–15:00 America/Chicago (DEFINITIONS resource budgets).
// This checks measured intervals, not a duration sum or the requested runtime. Holiday-calendar acceptance is separate.
import { zoneParts, zoneTime } from './expect.mjs';

export function rthWindowFor(atMs) {
  if (!Number.isFinite(atMs)) return null;
  const p = zoneParts(atMs * 1000);
  const date = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
  return { date, zone: 'America/Chicago', weekday: !['Sat', 'Sun'].includes(p.wd),
    openMs: zoneTime({ ...p, h: 8, mi: 30, s: 0 }) / 1000,
    closeMs: zoneTime({ ...p, h: 15, mi: 0, s: 0 }) / 1000 };
}

/** Default full runs launched before the open must not end before the close. Short diagnostic runs stay short. */
export function enduranceEndMs(startMs, hours) {
  if (!Number.isFinite(startMs) || !Number.isFinite(hours) || hours <= 0) throw Error('hours must be finite and greater than zero');
  const window = rthWindowFor(startMs), requested = startMs + hours * 3600e3;
  return hours >= 6.5 && window.weekday && startMs <= window.openMs ? Math.max(requested, window.closeMs) : requested;
}

/** Samples must form consecutive measured intervals through the close, with no skipped/duplicated minute or long pause. */
export function rthCoverage(start, samples) {
  const window = rthWindowFor(start?.atMs), reasons = [];
  if (!window) return { complete: false, window: null, coveredMs: 0, reasons: ['missing or invalid run start'] };
  if (!window.weekday) reasons.push('the run starts on a Chicago weekend');
  if (start.atMs > window.openMs) reasons.push('sampling started after 08:30 CT');
  // Old start records always used a 60-second default; retain them without assuming missing sample intervals.
  const everyS = start.everyS === undefined ? 60 : start.everyS;
  if (!Number.isFinite(everyS) || everyS <= 0 || everyS > 60) reasons.push('acceptance requires a positive sampling cadence of at most 60 seconds');
  const maxIntervalMs = Math.min(everyS, 60) * 2000; // diagnostics cannot widen the minute-sampling acceptance contract
  let previous = null, through = window.openMs, coveredMs = 0;
  for (const s of samples) {
    if (![s.sinceMs, s.atMs, s.elapsedMs].every(Number.isFinite) || s.atMs <= s.sinceMs ||
        Math.abs(s.elapsedMs - (s.atMs - s.sinceMs)) > 1) { reasons.push('invalid measured sample interval'); continue; }
    if (s.elapsedMs > maxIntervalMs) reasons.push('sample interval exceeds two requested sampling periods');
    if (previous != null && s.sinceMs !== previous) reasons.push('sample intervals have a gap, overlap or are out of order');
    previous = s.atMs;
    const from = Math.max(s.sinceMs, window.openMs), to = Math.min(s.atMs, window.closeMs);
    if (to <= from) continue;
    if (from > through) reasons.push('measured intervals leave an RTH coverage gap');
    const added = Math.max(0, to - Math.max(from, through));
    coveredMs += added; through = Math.max(through, to);
  }
  if (!samples.length) reasons.push('no measured samples');
  if (through < window.closeMs) reasons.push('sampling did not cover through 15:00 CT');
  return { complete: reasons.length === 0, window, coveredMs, reasons: [...new Set(reasons)] };
}

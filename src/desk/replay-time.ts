// Replay times: one formatter/parser for the replay panel and the REPLAY badges on market
// panels, in the time zone the user chose (this computer's local time, or UTC).

export type ReplayTz = 'local' | 'utc';
const KEY = 'tradedesk.replay.tz';

export function replayTz(): ReplayTz { try { return localStorage.getItem(KEY) === 'utc' ? 'utc' : 'local'; } catch { return 'local'; } }
export function setReplayTz(tz: ReplayTz) { try { localStorage.setItem(KEY, tz); } catch { /* storage unavailable: default stays */ } }
export function tzLabel(tz: ReplayTz = replayTz()) {
  if (tz === 'utc') return 'UTC';
  try { return new Intl.DateTimeFormat(undefined, { timeZoneName: 'short' }).formatToParts(new Date()).find(p => p.type === 'timeZoneName')?.value || 'local'; } catch { return 'local'; }
}

const pad = (n: number, w = 2) => String(n).padStart(w, '0');
/** "YYYY-MM-DD HH:MM:SS.mmm" (date optional) for a µs time in the chosen zone. */
export function fmtReplayTime(us: number | null | undefined, tz: ReplayTz = replayTz(), withDate = true) {
  if (us == null || !Number.isFinite(us)) return '—';
  const d = new Date(Math.floor(us / 1000)), utc = tz === 'utc';
  const date = (utc ? d.getUTCFullYear() : d.getFullYear()) + '-' + pad((utc ? d.getUTCMonth() : d.getMonth()) + 1) + '-' + pad(utc ? d.getUTCDate() : d.getDate());
  const time = pad(utc ? d.getUTCHours() : d.getHours()) + ':' + pad(utc ? d.getUTCMinutes() : d.getMinutes()) + ':' + pad(utc ? d.getUTCSeconds() : d.getSeconds()) + '.' + pad(utc ? d.getUTCMilliseconds() : d.getMilliseconds(), 3);
  return withDate ? date + ' ' + time : time;
}
/** Value for an <input type="datetime-local" step="1"> ("YYYY-MM-DDTHH:MM:SS"). */
export function toInputValue(us: number, tz: ReplayTz = replayTz()) { return fmtReplayTime(us, tz).slice(0, 19).replace(' ', 'T'); }
/** µs time from a datetime-local value in the chosen zone; null when the value is not a valid time. */
export function fromInputValue(value: string, tz: ReplayTz = replayTz()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(value.trim()); if (!m) return null;
  const [y, mo, d, hh, mi, ss, ms] = [m[1], m[2], m[3], m[4], m[5], m[6] || '0', (m[7] || '0').padEnd(3, '0')].map(Number);
  const t = tz === 'utc' ? Date.UTC(y, mo - 1, d, hh, mi, ss, ms) : new Date(y, mo - 1, d, hh, mi, ss, ms).getTime();
  if (!Number.isFinite(t)) return null;
  // Refuse impossible dates (e.g. Feb 31) instead of letting them roll over into the next month.
  const back = new Date(t), utc = tz === 'utc';
  if ((utc ? back.getUTCFullYear() : back.getFullYear()) !== y || (utc ? back.getUTCMonth() : back.getMonth()) !== mo - 1 || (utc ? back.getUTCDate() : back.getDate()) !== d) return null;
  return t * 1000;
}

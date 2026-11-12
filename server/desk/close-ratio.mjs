// The futures ÷ ETF ratio at the last regular-hours close, from Schwab's 1-minute history: the future's price in the same
// minute as the ETF's last regular-hours bar (3:00 PM CT on a full day, earlier on a half day). Outside regular hours the
// Futures board and the chart gamma levels both use this ratio (Kevin, 2026-11-11), so a QQQ or SPY level stays on the same
// futures price all night. Read-only market data.

import { lastSession, nyDay } from '../../src/core/breadth.mjs';

const MINUTE = { periodType: 'day', frequencyType: 'minute', frequency: '1' };

/** The ETF's last regular-hours minute bar of its newest session. Meant for outside regular hours. */
export async function etfCloseBar(api, etf, now) {
  const r = await api.priceHistory(etf, { ...MINUTE, needExtendedHoursData: 'false', startDate: String(now - 5 * 86400e3), endDate: String(now) });
  return lastSession(r?.candles).at(-1) ?? null;
}
/**
 * { ratio, future, etf, at, session } at the close, or null when either price is missing. `future` is Schwab's name
 * (/NQ for the front contract, /NQZ26 for one contract). `etfBar` saves the ETF request when the caller holds the bar.
 */
export async function closeRatio(api, future, etf, now, etfBar = null) {
  const e = etfBar || await etfCloseBar(api, etf, now);
  // A close more than 5 days back (or in the future) is not the last session's: no ratio rather than an old one.
  if (!(e?.close > 0) || !(e.datetime <= now) || now - e.datetime > 5 * 86400e3) return null;
  const r = await api.priceHistory(future, { ...MINUTE, needExtendedHoursData: 'true', startDate: String(e.datetime - 5 * 60e3), endDate: String(e.datetime + 5 * 60e3) });
  let f = null; // the future's bar of the same minute, else the newest one up to 5 minutes before it
  for (const b of r?.candles || []) if (b.datetime <= e.datetime && e.datetime - b.datetime <= 5 * 60e3 && (!f || b.datetime > f.datetime)) f = b;
  if (!(f?.close > 0)) return null;
  return { ratio: f.close / e.close, future: f.close, etf: e.close, at: e.datetime + 60e3, session: nyDay(e.datetime) };
}

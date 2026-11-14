// Events calendar: economic releases and earnings dates. The rules, with no network and no clock of their own. The reader
// is server/desk/events-calendar.mjs; the panel is in src/desk/panels/catalyst-panels.ts. (The exchange trading calendar,
// with sessions and holidays, is a different thing: src/core/calendar.mjs.)
//
// Every source becomes the same small record, so a source can be swapped or added without touching the panel:
//   event    { id, at (ms), title, importance: 'high' | 'medium' | 'low' | 'holiday', forecast, previous, source }
//   earning  { date 'YYYY-MM-DD', when: 'before' | 'after' | 'unknown', symbol, name, cap, eps, ests }
//
// Sources (each sampled live on 2026-11-14; the samples are in tests/fixtures/events-calendar):
//   ff        Forex Factory's weekly file: the current week only, with importance, forecast and previous. Unofficial.
//   bls       Bureau of Labor Statistics release schedule (CPI, jobs, PPI): answers a request that names a contact.
//   bea       Bureau of Economic Analysis release dates (GDP, personal income and outlays).
//   fed       The Federal Reserve Board's calendar (meetings, minutes, Beige Book, speeches).
//   treasury  TreasuryDirect's upcoming auctions.
//   nasdaq    Nasdaq.com's earnings calendar, one day per request. Unofficial; a date is not marked confirmed or projected.
// No source gives the released number fast enough to show: the panel never shows an "actual".

import { nyParts, nyToMs } from './catalysts.mjs';

export const CALENDAR_SOURCES = [
  { id: 'ff', name: 'Forex Factory', url: 'https://nfs.faireconomy.media/ff_calendar_thisweek.json', everyMs: 3600e3, retryMs: 600e3 },
  { id: 'bls', name: 'Bureau of Labor Statistics', url: 'https://www.bls.gov/schedule/news_release/bls.ics', everyMs: 24 * 3600e3, retryMs: 3600e3, named: true },
  { id: 'bea', name: 'Bureau of Economic Analysis', url: 'https://apps.bea.gov/API/signup/release_dates.json', everyMs: 24 * 3600e3, retryMs: 3600e3 },
  { id: 'fed', name: 'Federal Reserve', url: 'https://www.federalreserve.gov/json/calendar.json', everyMs: 12 * 3600e3, retryMs: 3600e3 },
  { id: 'treasury', name: 'Treasury auctions', url: 'https://www.treasurydirect.gov/TA_WS/securities/upcoming?format=json', everyMs: 12 * 3600e3, retryMs: 3600e3 },
];
export const NASDAQ_EARNINGS = date => 'https://api.nasdaq.com/api/calendar/earnings?date=' + date;

const DAY = 86400e3;
const text = s => String(s ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)).replace(/&amp;/g, '&').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
const event = (source, at, title, importance, more = {}) => Number.isFinite(at) && title ? { id: source + '|' + at + '|' + title, at, title, importance, forecast: '', previous: '', source, ...more } : null;

/** Forex Factory's week: US events. A reply that is not the list (its "rate limited" page arrives as a normal answer) gives null. */
export function parseForexFactory(body) {
  let j; try { j = JSON.parse(body); } catch { return null; } if (!Array.isArray(j)) return null;
  const level = { High: 'high', Medium: 'medium', Low: 'low', Holiday: 'holiday' };
  return j.filter(x => x?.country === 'USD').map(x => event('ff', Date.parse(x.date), text(x.title), level[x.impact] || 'low', { forecast: text(x.forecast), previous: text(x.previous) })).filter(Boolean).sort((a, b) => a.at - b.at);
}
/** The Sunday-to-Sunday week (New York days) a Forex Factory file covers, from every event in it (any country). */
export function forexFactoryWeek(body) {
  let j; try { j = JSON.parse(body); } catch { return null; } if (!Array.isArray(j) || !j.length) return null;
  const first = Math.min(...j.map(x => Date.parse(x.date)).filter(Number.isFinite)); if (!Number.isFinite(first)) return null;
  const p = nyParts(first), back = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(p.weekday), start = nyToMs(p.y, p.m, p.d - back);
  return { from: start, to: start + 7 * DAY + 2 * 3600e3 }; // two hours of slack for the clock-change weeks
}

// How much each official release matters to an index-futures day trader. Anything not named is low.
const BLS_LEVEL = { 'Employment Situation': 'high', 'Consumer Price Index': 'high', 'Producer Price Index': 'medium', 'Job Openings and Labor Turnover Survey': 'medium', 'Employment Cost Index': 'medium', 'Productivity and Costs': 'medium', 'U.S. Import and Export Price Indexes': 'medium', 'Real Earnings': 'low' };
const BEA_LEVEL = { 'Gross Domestic Product': 'high', 'Personal Income and Outlays': 'high', 'U.S. International Trade in Goods and Services': 'medium' };

/** The Bureau of Labor Statistics schedule (iCalendar; times are New York clock times). */
export function parseBls(body) {
  if (!/BEGIN:VCALENDAR/.test(String(body || ''))) return null;
  return String(body).replace(/\r/g, '').split('BEGIN:VEVENT').slice(1).map(e => {
    const t = /DTSTART[^:\n]*:(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})/.exec(e), title = text((/SUMMARY:(.*)/.exec(e) || [])[1]).replace(/\\,/g, ',');
    return t ? event('bls', nyToMs(+t[1], +t[2], +t[3], +t[4], +t[5]), title, BLS_LEVEL[title] || 'low') : null;
  }).filter(Boolean).sort((a, b) => a.at - b.at);
}
/** The Bureau of Economic Analysis release dates ({ name: { release_dates: [ISO…] } }). */
export function parseBea(body) {
  let j; try { j = JSON.parse(body); } catch { return null; } if (!j || typeof j !== 'object' || Array.isArray(j)) return null;
  const out = []; for (const [name, v] of Object.entries(j)) for (const d of [...new Set(v?.release_dates || [])]) { const e = event('bea', Date.parse(d), text(name), BEA_LEVEL[name] || 'low'); if (e) out.push(e); }
  return out.sort((a, b) => a.at - b.at);
}
/** The Federal Reserve Board's calendar: meetings, minutes, the Beige Book and speeches. Its statistical releases are left out. */
export function parseFed(body) {
  let j; try { j = JSON.parse(String(body || '').replace(/^﻿/, '')); } catch { return null; } if (!Array.isArray(j?.events)) return null;
  const out = [];
  for (const e of j.events) {
    if (!['FOMC', 'Beige', 'Speeches'].includes(e?.type)) continue;
    const ym = /^(\d{4})-(\d{2})$/.exec(e.month || ''), day = Number(String(e.days || '').split(/[-,]/).pop()), t = /^(\d{1,2}):(\d{2})\s*([ap])\.?m/i.exec(String(e.time || '').trim());
    if (!ym || !(day > 0) || !t) continue;
    const hour = (+t[1] % 12) + (t[3].toLowerCase() === 'p' ? 12 : 0), title = text(e.title);
    const level = e.type === 'FOMC' ? (/minutes/i.test(title) ? 'medium' : 'high') : e.type === 'Beige' ? 'medium' : /- Chair /.test(title) ? 'medium' : 'low';
    const made = event('fed', nyToMs(+ym[1], +ym[2], day, hour, +t[2]), title + (e.type === 'Speeches' && e.description ? ': ' + text(text(e.description)) : ''), level); if (made) out.push(made);
  }
  return out.sort((a, b) => a.at - b.at);
}
/** TreasuryDirect's upcoming auctions: the close of competitive bidding (New York time). Notes and bonds matter more than bills. */
export function parseTreasury(body) {
  let j; try { j = JSON.parse(body); } catch { return null; } if (!Array.isArray(j)) return null;
  return j.map(a => {
    const d = /^(\d{4})-(\d{2})-(\d{2})/.exec(a?.competitiveAuctionCloseDate || a?.auctionDate || ''), t = /^(\d{1,2}):(\d{2})\s*([AP])M/i.exec(a?.competitiveAuctionCloseTime || ''); if (!d || !a?.securityTerm) return null;
    const bill = a.securityType === 'Bill', hour = t ? (+t[1] % 12) + (t[3].toUpperCase() === 'P' ? 12 : 0) : bill ? 11 : 13, minute = t ? +t[2] : bill ? 30 : 0, size = Number(a.offeringAmount) > 0 ? ' ($' + Math.round(Number(a.offeringAmount) / 1e9) + ' billion)' : '';
    return event('treasury', nyToMs(+d[1], +d[2], +d[3], hour, minute), 'Treasury auction: ' + a.securityTerm + ' ' + String(a.securityType || '').toLowerCase() + size, bill ? 'low' : 'medium');
  }).filter(Boolean).sort((a, b) => a.at - b.at);
}
export const CALENDAR_PARSERS = { ff: parseForexFactory, bls: parseBls, bea: parseBea, fed: parseFed, treasury: parseTreasury };

/**
 * One list from the sources. Inside the week Forex Factory covers, its events are the list (they carry the forecast and
 * importance, and include the same releases, speakers and auctions); outside it, and whenever it is missing, the official
 * schedules are. `ffWeek` is { from, to } or null.
 */
export function buildEvents({ ff = null, ffWeek = null, official = [], from, to }) {
  const inWeek = e => ff && ffWeek && e.at >= ffWeek.from && e.at < ffWeek.to;
  return [...(ff || []), ...official.filter(e => !inWeek(e))].filter(e => e.at >= from && e.at < to).sort((a, b) => a.at - b.at || a.title.localeCompare(b.title));
}
/** The next high-importance release still ahead. */
export const nextHigh = (events, now) => events.find(e => e.importance === 'high' && e.at > now) || null;
/** High-importance releases inside their warning window: `minutes` before the release until it happens. 0 = no warning. */
export function dueWarnings(events, now, minutes) { return minutes > 0 ? events.filter(e => e.importance === 'high' && now < e.at && now >= e.at - minutes * 60e3) : []; }

/** New York weekdays from `now`, as 'YYYY-MM-DD': today (when a weekday) and the following ones, `count` in all. */
export function businessDays(now, count) {
  const out = []; let p = nyParts(now), t = nyToMs(p.y, p.m, p.d, 12);
  while (out.length < count) { p = nyParts(t); if (p.weekday !== 'Sat' && p.weekday !== 'Sun') out.push(p.y + '-' + String(p.m).padStart(2, '0') + '-' + String(p.d).padStart(2, '0')); t += DAY; }
  return out;
}
/** Nasdaq.com's earnings calendar for one day. A reply that is not the calendar gives null; a day with nobody reporting gives []. */
export function parseNasdaqEarnings(body, date) {
  let j; try { j = JSON.parse(body); } catch { return null; } if (!j?.data || j.status?.rCode !== 200) return null;
  const when = { 'time-pre-market': 'before', 'time-after-hours': 'after' };
  return (j.data.rows || []).filter(r => r?.symbol).map(r => ({ date, when: when[r.time] || 'unknown', symbol: String(r.symbol).toUpperCase(), name: text(r.name), cap: Number(String(r.marketCap || '').replace(/[^0-9.]/g, '')) || 0, eps: text(r.epsForecast), ests: Number(r.noOfEsts) || 0 }));
}
/** Earnings in the order shown: by day, then Kevin's stocks, then the mega-caps, then the biggest companies first. */
export function orderEarnings(rows, mine, mega) {
  const rank = r => (mine.has(r.symbol) ? 0 : mega.has(r.symbol) ? 1 : 2);
  return rows.map(r => ({ ...r, mine: mine.has(r.symbol), mega: mega.has(r.symbol) })).sort((a, b) => a.date.localeCompare(b.date) || rank(a) - rank(b) || b.cap - a.cap);
}

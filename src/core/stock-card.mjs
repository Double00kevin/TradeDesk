// Stock card: the first numbers Kevin checks on a stock (VISION.md, "Stock card", 2026-11-14). Pure: Schwab's replies and
// minute bars in, the card out, so the server reader (server/desk/stock-card.mjs) and the tests share one set of rules.
// The card shows numbers and which of Kevin's five momo scan rules they meet; it never says what to trade.
//
// What Schwab sends was sampled live on 2026-11-14 (docs/SCHWAB_TRADER_API_REFERENCE.md, live test findings):
//   float          GET /instruments `marketCapFloat`, in shares, with no date on it
//   average day    GET /instruments `avg3MonthVolume` (Schwab's two 10-day figures disagree with each other)
//   short interest `shortIntToFloat` is 0 on every stock sampled: not shown as a number
//   after the close `quote.netPercentChange` is the after-hours move; the day's move is `regular.regularMarketPercentChange`
// The premarket high, the pace and the dollar volume are worked out from Schwab's 1-minute bars, premarket and after-hours
// included. Seen live on 2026-11-14: the bars carry less volume than Schwab's own total (NMAX 4.43 of 5.08 million, SPY 30.0
// of 38.7 million), so the pace compares bars with bars, and the dollar volume is the bars' average price × the larger of
// the two volumes. After the close Schwab's `highPrice` is the regular-hours high (SOUN 3.615 with a premarket high of 3.67);
// during the day the high comes from the bars until `highPrice` has been checked live.

import { nyParts, nyToMs } from './catalysts.mjs';

/** Kevin's momo scan (VISION.md, the Scanner row). */
export const MOMO_RULES = Object.freeze({ priceMin: 2, priceMax: 250, changeMin: 5, paceMin: 2, dollarMin: 5e6, floatMax: 100e6 });
export const PACE_SESSIONS = 20, PACE_BUCKET = 5;
/** Minutes after midnight, New York: premarket from 4:00, the open, the close, the end of after-hours trading. */
export const DAY_START = 240, REG_OPEN = 570, REG_CLOSE = 960, DAY_END = 1200;

const num = v => typeof v === 'number' && Number.isFinite(v);
const pos = v => num(v) && v > 0;
const pctOf = (now, then) => pos(now) && pos(then) ? (now / then - 1) * 100 : null;
const maxOf = (...v) => { const k = v.filter(pos); return k.length ? Math.max(...k) : null; };

// New York's distance from UTC, looked up once per 6 hours of bars: the clocks change on a Sunday at 2:00, when nothing trades.
const offsets = new Map();
function nyOffset(ms) {
  const key = Math.floor(ms / 21600e3); let o = offsets.get(key);
  if (o == null) { const p = nyParts(ms); o = Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000; offsets.set(key, o); if (offsets.size > 4000) offsets.clear(); }
  return o;
}
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** A moment on New York's clock: { day: 'YYYY-MM-DD', minute (after midnight, with the seconds as a fraction), weekday }. */
export function nyClock(ms) {
  const d = new Date(ms + nyOffset(ms));
  return { day: d.toISOString().slice(0, 10), minute: d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60, weekday: WEEKDAYS[d.getUTCDay()] };
}
/** The moment of a New York day and minute. */
export function nyMoment(day, minute) { const [y, m, d] = day.split('-').map(Number); return nyToMs(y, m, d, Math.floor(minute / 60), minute % 60); }

/**
 * Where the stock market's day is: premarket (4:00 to 9:30 New York), regular, after (16:00 to 20:00) or closed.
 * By the clock and the weekday only: on a market holiday this says premarket and regular, and the card shows no trades.
 */
export function phaseAt(now) {
  const c = nyClock(now), weekend = c.weekday === 'Sat' || c.weekday === 'Sun';
  const phase = weekend || c.minute < DAY_START || c.minute >= DAY_END ? 'closed' : c.minute < REG_OPEN ? 'premarket' : c.minute < REG_CLOSE ? 'regular' : 'after';
  return { ...c, phase, weekend };
}
/** The trading day the card shows: today from 4:00 New York on a weekday, otherwise the latest day Schwab has bars for. */
export function sessionDayFor(now, lastBarDay) {
  const p = phaseAt(now);
  return !p.weekend && p.minute >= DAY_START ? p.day : lastBarDay && lastBarDay < p.day ? lastBarDay : null;
}

/**
 * The normal volume by each time of day: the average, over the last `sessions` trading days before `before`, of the volume
 * traded from 4:00 New York up to the end of each 5-minute step. A day counts even when nothing had traded by that time.
 *   bars     Schwab's 5-minute bars, premarket and after-hours included: { datetime, volume }
 * Returns { sessions, days, cum } with cum[i] = the average volume by the end of step i; sessions 0 when there are no bars.
 */
export function paceProfile(bars, { before, sessions = PACE_SESSIONS, bucket = PACE_BUCKET } = {}) {
  const steps = (DAY_END - DAY_START) / bucket, byDay = new Map();
  for (const b of bars || []) {
    if (!num(b?.datetime) || !pos(b.volume)) continue;
    const c = nyClock(b.datetime); if (c.weekday === 'Sat' || c.weekday === 'Sun' || c.minute < DAY_START || c.minute >= DAY_END || (before && c.day >= before)) continue;
    let d = byDay.get(c.day); if (!d) byDay.set(c.day, d = new Array(steps).fill(0));
    d[Math.floor((c.minute - DAY_START) / bucket)] += b.volume;
  }
  const days = [...byDay.keys()].sort().slice(-sessions), cum = new Array(steps).fill(0);
  for (const day of days) { let run = 0; const d = byDay.get(day); for (let i = 0; i < steps; i++) { run += d[i]; cum[i] += run; } }
  return { sessions: days.length, days, bucket, cum: days.length ? cum.map(v => v / days.length) : cum };
}
/** The normal volume by `minute` (after midnight, New York): the profile read at that time, a part-finished step counted in proportion. */
export function normalBy(profile, minute) {
  if (!profile?.sessions) return null;
  const x = (Math.min(Math.max(minute, DAY_START), DAY_END) - DAY_START) / profile.bucket, i = Math.floor(x), cum = profile.cum;
  if (i >= cum.length) return cum.at(-1);
  const from = i ? cum[i - 1] : 0;
  return from + (cum[i] - from) * (x - i);
}

/**
 * One trading day from its 1-minute bars: the volume and the dollars traded (each bar's volume × the average of its high,
 * low and close), and the high and low of the premarket, the regular session and after hours.
 */
export function sessionStats(bars, day) {
  const part = () => ({ high: null, low: null, volume: 0 }), s = { volume: 0, dollars: 0, pre: part(), reg: part(), post: part(), bars: 0, lastBarAt: null };
  for (const b of bars || []) {
    if (!num(b?.datetime) || !pos(b.high) || !pos(b.low) || !pos(b.close)) continue;
    const c = nyClock(b.datetime); if (c.day !== day || c.minute < DAY_START || c.minute >= DAY_END) continue;
    const v = pos(b.volume) ? b.volume : 0, p = c.minute < REG_OPEN ? s.pre : c.minute < REG_CLOSE ? s.reg : s.post;
    p.high = p.high == null ? b.high : Math.max(p.high, b.high); p.low = p.low == null ? b.low : Math.min(p.low, b.low); p.volume += v;
    s.volume += v; s.dollars += v * (b.high + b.low + b.close) / 3; s.bars++; s.lastBarAt = Math.max(s.lastBarAt ?? 0, b.datetime);
  }
  return s;
}

const rule = (id, label, needs, pass, why = '') => ({ id, label, needs, pass, why });

/**
 * Everything the card shows.
 *   details     normaliseDetails' object (server/desk/schwab.mjs): Schwab's quote nodes and company fundamentals
 *   profile     paceProfile of the days before `sessionDay`
 *   bars        1-minute bars of `sessionDay`;  barsAt  when they were read (the pace is measured at that moment)
 * `kind` 'other' (not a stock or fund Schwab knows) carries nothing else. A number Schwab did not send is null, never 0.
 */
export function stockCard({ now, symbol, details, profile = null, bars = [], barsAt = null, sessionDay = null }) {
  const d = details || {}, q = d.quote || {}, r = d.regular || {}, co = d.company || {}, ref = d.reference || {};
  if (d.assetMainType !== 'EQUITY') return { symbol, kind: 'other', assetType: d.assetMainType ?? null, at: now };
  const ph = phaseAt(now), fund = d.assetSubType === 'ETF' || d.assetSubType === 'ETN' || d.assetSubType === 'CEF';
  const live = ph.phase !== 'closed' && sessionDay === ph.day, phase = live ? ph.phase : 'closed';
  const last = pos(q.lastPrice) ? q.lastPrice : null, regularLast = pos(r.regularMarketLastPrice) ? r.regularMarketLastPrice : pos(q.closePrice) ? q.closePrice : null;
  const stats = sessionDay ? sessionStats(bars, sessionDay) : sessionStats([], '');

  // The price the rules read, the day's change, and the move outside regular hours.
  let price, change, ext = null;
  if (phase === 'premarket') { price = last; change = { pct: pctOf(last, regularLast), from: regularLast, word: 'gap' }; }
  else if (phase === 'regular') { price = last; change = { pct: pctOf(last, q.closePrice) ?? (num(q.netPercentChange) ? q.netPercentChange : null), from: pos(q.closePrice) ? q.closePrice : null, word: 'today' }; }
  else {
    price = regularLast; change = { pct: num(r.regularMarketPercentChange) ? r.regularMarketPercentChange : null, from: null, word: 'day' };
    const pct = pctOf(last, regularLast); if (pct != null && last !== regularLast) ext = { last, pct, time: num(q.tradeTime) ? q.tradeTime : null };
  }

  // Highs: from the bars, so premarket trades are counted only where they belong. The live last price covers the minute still forming.
  const preHigh = phase === 'premarket' ? maxOf(stats.pre.high, last) : stats.pre.high;
  const dayHigh = phase === 'premarket' ? null : phase === 'regular' ? maxOf(stats.reg.high ?? q.highPrice, last) : pos(q.highPrice) ? q.highPrice : stats.reg.high;
  const main = phase === 'premarket' ? { basis: 'premarket high', value: preHigh } : { basis: 'day high', value: dayHigh };
  const week52 = pos(q['52WeekHigh']) ? q['52WeekHigh'] : pos(co.high52) ? co.high52 : null;
  const high = { ...main, from: pctOf(price, main.value), pre: preHigh, week52, from52: pctOf(price, week52) };

  // Volume: Schwab's own total, and ours from the bars for the pace and the dollars (like for like with the profile).
  const total = num(q.totalVolume) && q.totalVolume >= 0 ? q.totalVolume : null, avg = pos(co.avg3MonthVolume) ? co.avg3MonthVolume : null;
  const asOf = phase === 'closed' ? DAY_END : nyClock(barsAt ?? now).minute, normal = normalBy(profile, asOf);
  const pace = { ratio: stats.bars && pos(normal) ? stats.volume / normal : null, today: stats.bars ? stats.volume : null, normal, sessions: profile?.sessions ?? 0, asOf,
    why: !profile?.sessions ? 'no past sessions from Schwab yet' : !stats.bars ? 'no trades yet in this session' : !pos(normal) ? 'nothing normally trades by this time' : '' };
  const dollars = stats.bars && stats.volume > 0 ? stats.dollars / stats.volume * Math.max(stats.volume, total ?? 0) : null;
  const volume = { total, avg, simple: total != null && avg ? total / avg : null, dollars, pace };

  const float = { shares: pos(co.marketCapFloat) ? co.marketCapFloat : null, outstanding: pos(co.sharesOutstanding) ? co.sharesOutstanding : pos(d.fundamental?.sharesOutstanding) ? d.fundamental.sharesOutstanding : null };
  const R = MOMO_RULES, test = (v, ok) => v == null ? null : ok(v);
  const rules = [
    rule('price', 'Price', '$' + R.priceMin + ' to $' + R.priceMax, test(price, v => v >= R.priceMin && v <= R.priceMax)),
    rule('change', phase === 'premarket' ? 'Gap' : 'Change', R.changeMin + '% or more', test(change.pct, v => v >= R.changeMin)),
    rule('pace', 'Pace', R.paceMin + '× or more', test(pace.ratio, v => v >= R.paceMin), pace.why),
    rule('dollars', 'Dollar volume', '$' + R.dollarMin / 1e6 + 'M or more', test(volume.dollars, v => v >= R.dollarMin)),
    rule('float', 'Float', 'under ' + R.floatMax / 1e6 + 'M shares', fund ? null : test(float.shares, v => v < R.floatMax), fund ? 'a fund has no float' : float.shares == null ? 'Schwab sent no float' : ''),
  ];
  return {
    symbol, kind: fund ? 'fund' : 'stock', at: now, name: ref.description || '', exchange: ref.exchangeName || '', phase, sessionDay, today: ph.day,
    price: { value: price, last, regularLast }, change, ext, float, volume, high, rules,
    passed: rules.filter(x => x.pass === true).length, known: rules.filter(x => x.pass != null).length,
    hardToBorrow: typeof ref.isHardToBorrow === 'boolean' ? ref.isHardToBorrow : null,
    lastEarnings: !fund && typeof d.fundamental?.lastEarningsDate === 'string' ? d.fundamental.lastEarningsDate.slice(0, 10) : null,
    quoteTime: maxOf(q.quoteTime, q.tradeTime),
  };
}

// ---- How the card writes its numbers, and which stock it shows -------------------------------------------------------
const UTC_WEEKDAY = new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long' });
const shown = v => typeof v === 'number' && Number.isFinite(v);
/** Shares or volume: 21.54M, 950K, 24.15B. */
export function sharesText(v) {
  if (!shown(v)) return '—';
  return v >= 1e9 ? (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? (v / 1e6).toFixed(v < 1e7 ? 2 : 1) + 'M' : v >= 1e3 ? Math.round(v / 1e3) + 'K' : String(Math.round(v));
}
/** A price: two decimals, or up to four when it has them (a stock under $1, a half-cent print such as 1.755). */
export function priceText(v) { return !shown(v) ? '—' : v < 1 ? v.toFixed(4) : Math.abs(v * 100 - Math.round(v * 100)) > 1e-6 ? String(Number(v.toFixed(4))) : v.toFixed(2); }
export function dollarsText(v) {
  if (!shown(v)) return '—';
  return v >= 1e9 ? '$' + (v / 1e9).toFixed(2) + 'B' : v >= 1e6 ? '$' + (v / 1e6).toFixed(v < 1e7 ? 1 : 0) + 'M' : '$' + Math.round(v / 1e3) + 'K';
}
export function pctText(v) { return !shown(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(Math.abs(v) < 10 ? 2 : 1) + '%'; }
export function timesText(v) { return !shown(v) ? '—' : (v >= 100 ? String(Math.round(v)) : v.toFixed(v < 1 ? 2 : 1)) + '×'; }
/** A New York minute of the day as a Central time: 600 → "9:00 AM". New York is always one hour ahead of Chicago. */
export function ctMinuteText(nyMinute) { const m = Math.floor(nyMinute) - 60, hh = Math.floor(m / 60), mm = m % 60; return (hh % 12 || 12) + ':' + String(mm).padStart(2, '0') + (hh < 12 ? ' AM' : ' PM'); }
/** The weekday of a trading day ('2026-11-13' → 'Friday'). */
export function weekdayOf(day) { return UTC_WEEKDAY.format(new Date(day + 'T12:00:00Z')); }
/** The tag beside the name: which part of the day the numbers are from. */
export function phaseText(card) {
  if (card.phase === 'premarket') return 'PREMARKET';
  if (card.phase === 'regular') return 'REGULAR HOURS';
  if (card.phase === 'after') return 'AFTER HOURS';
  return 'CLOSED' + (card.sessionDay ? ' · ' + (card.sessionDay === card.today ? 'today' : weekdayOf(card.sessionDay)) + '\'s numbers' : '');
}
/** The stock a market id names ({ symbol, why: '' }), or why the card has nothing to show for it ({ symbol: null, why }). */
export function cardSymbol(marketId) {
  if (!marketId) return { symbol: null, why: 'Pick a stock: press "Select instrument", or put this card in the same link group as a chart.' };
  const [source, key = ''] = marketId.split('|'), [exchange, symbol = ''] = key.split(':');
  if (source.startsWith('replay-')) return { symbol: null, why: 'The stock card shows live numbers only; this is a replay.' };
  if (exchange !== 'US') return { symbol: null, why: 'Stocks only. ' + symbol + ' is not a US stock, so there is no float or stock volume to show.' };
  return { symbol, why: '' };
}
/**
 * One stock's lines out of the Filings and Halts, News and Calendar snapshots (null = that feed has not answered yet):
 * its newest halt, filing and headline, its next earnings date, and whether the feeds follow it (it is on the desk).
 */
export function catalystLines(symbol, cat, news, cal) {
  const newest = (rows, key) => rows.reduce((best, r) => !best || r[key] > best[key] ? r : best, null);
  return {
    followed: cat ? (cat.mine || []).includes(symbol) : null,
    halt: cat ? newest((cat.halts?.rows || []).filter(r => r.symbol === symbol), 'haltAt') : null,
    filing: cat ? newest((cat.filings?.mine || []).filter(r => (r.tickers || []).includes(symbol)), 'at') : null,
    headline: news ? newest((news.mineItems || []).filter(r => (r.tickers || []).includes(symbol)), 'at') : null,
    earnings: cal ? (cal.earnings || []).filter(r => r.symbol === symbol).sort((a, b) => a.date.localeCompare(b.date))[0] || null : null,
  };
}

// Sectors and Themes watch panels: where the money is going today. Pure: numbers in, a ranked board out, so the server
// reader (server/desk/breadth.mjs) and the tests share one set of rules. One fund stands for each sector or theme; the
// lists are Kevin's (2026-11-12) and can be changed from each panel's settings. Sectors are measured against SPY, themes
// against QQQ. The panels show who is leading and lagging; they never say what to trade.

import { nyDay, sessionVwap, usable } from './breadth.mjs';

export const SECTOR_BENCHMARK = 'SPY', THEME_BENCHMARK = 'QQQ';
export const SECTOR_DEFAULTS = Object.freeze([
  ['XLK', 'Technology'], ['XLC', 'Communications'], ['XLY', 'Consumer discretionary'], ['XLF', 'Financials'], ['XLI', 'Industrials'], ['XLV', 'Health care'],
  ['XLE', 'Energy'], ['XLB', 'Materials'], ['XLP', 'Consumer staples'], ['XLU', 'Utilities'], ['XLRE', 'Real estate'],
].map(([symbol, label]) => Object.freeze({ symbol, label, group: '' })));
const THEME_GROUPS = {
  'Tech and growth': [['SMH', 'Semis'], ['IGV', 'Software'], ['CIBR', 'Cybersecurity'], ['SKYY', 'Cloud'], ['BOTZ', 'Robotics and AI'], ['QTUM', 'Quantum'], ['FDN', 'Internet']],
  'Momentum stories': [['IBIT', 'Bitcoin'], ['WGMI', 'Crypto miners'], ['UFO', 'Space'], ['URA', 'Uranium and nuclear'], ['TAN', 'Solar'], ['LIT', 'Lithium and batteries']],
  'Health': [['XBI', 'Biotech'], ['IHI', 'Medical devices']],
  'Money and rates': [['KRE', 'Regional banks'], ['KBWB', 'Big banks'], ['XHB', 'Homebuilders']],
  'Real economy': [['ITA', 'Defense'], ['IYT', 'Transports'], ['XRT', 'Retail'], ['XOP', 'Oil and gas producers'], ['GDX', 'Gold miners'], ['SLV', 'Silver'], ['COPX', 'Copper']],
  'Markets': [['KWEB', 'China']],
};
export const THEME_DEFAULTS = Object.freeze(Object.entries(THEME_GROUPS).flatMap(([group, list]) => list.map(([symbol, label]) => Object.freeze({ symbol, label, group }))));

export const MAX_FUNDS = 40;
const SYMBOL = /^[A-Z][A-Z0-9.]{0,9}$/, clean = (v, max) => String(v ?? '').replace(/[\u0000-\u001f|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
/** A saved fund list as { symbol, label, group } rows: plain stock/ETF symbols only, no repeats, at most 40. An empty or broken list falls back. */
export function normaliseFunds(input, fallback) {
  const out = [], seen = new Set();
  for (const x of Array.isArray(input) ? input : []) {
    const symbol = String(x?.symbol ?? '').trim().toUpperCase();
    if (!SYMBOL.test(symbol) || seen.has(symbol) || out.length >= MAX_FUNDS) continue;
    seen.add(symbol); out.push({ symbol, label: clean(x.label, 30) || symbol, group: clean(x.group, 30) });
  }
  return out.length ? out : fallback.map(f => ({ ...f }));
}
/** The settings box text, one fund per line: "SMH | Semis | Tech and growth". */
export const fundsToText = funds => funds.map(f => [f.symbol, f.label, f.group].filter((x, i) => i < 2 || x).join(' | ')).join('\n');
export const fundsFromText = text => String(text ?? '').split(/\r?\n/).map(line => line.split('|').map(x => x.trim())).filter(p => p[0]).map(([symbol, label, group]) => ({ symbol, label, group }));

/** A thin fund's quote can sit unchanged for a minute or more while the feed is fine (LIT and UFO, live, 2026-11-12): a fund is stale only past this. */
export const FUND_QUIET_MS = 5 * 60e3;
const pctOf = (now, then) => usable(now) && usable(then) && then > 0 ? (now / then - 1) * 100 : null;

/**
 * One board (Sectors or Themes).
 *   open       regular hours now. Outside them every price is the session's close: Schwab's regular-hours close (the closing
 *              print, which the last minute bar does not hold), or the last regular-hours minute when Schwab gives none or
 *              gives one more than 1% away from it. "The last N minutes" is the last N minutes of that session.
 *   funds      [{ symbol, label, group }]      benchmark   the fund they are measured against (SPY or QQQ)
 *   quotes     { symbol: { last, prevClose, t, regularLast } }
 *   minute     { symbol: the newest regular-hours session's 1-minute bars }   (VWAP from the 8:30 CT open, the price N minutes ago)
 *   daily      { symbol: completed daily bars, oldest first }                  (the close before the session shown)
 */
export function rotationBoard({ now, open, funds, benchmark, quotes = {}, minute = {}, daily = {}, minutes = 15, staleSeconds = 20, feedStale = false }) {
  const bars = sym => { const b = minute[sym] || []; return b.length && !(open && nyDay(b[0].datetime) !== nyDay(now)) ? b : []; };
  const bench = bars(benchmark), sessionOpen = bench[0]?.datetime ?? null, sessionDay = sessionOpen ? nyDay(sessionOpen) : nyDay(now);
  const asOf = open ? now : bench.length ? bench.at(-1).datetime + 60e3 : now;
  const one = ({ symbol, label, group }) => {
    const b = bars(symbol), q = quotes[symbol], lastBar = b.at(-1);
    const official = usable(q?.regularLast) && lastBar && Math.abs(q.regularLast / lastBar.close - 1) < 0.01 ? q.regularLast : null; // seen 2026-11-13: up to 0.08% from the last minute
    const last = open ? (usable(q?.last) ? q.last : null) : official ?? lastBar?.close ?? null;
    // The close before the session shown: from the daily bars, so it is still right before the next open, when Schwab's own
    // "previous close" has already moved on to the session shown. Schwab's is used only on that session's own day.
    const before = (daily[symbol] || []).filter(d => nyDay(d.datetime) < sessionDay).at(-1)?.close;
    const prev = usable(before) ? before : nyDay(now) === sessionDay && usable(q?.prevClose) ? q.prevClose : null;
    const vwap = sessionVwap(b);
    // The price N minutes ago: the close of the newest minute that ended by then (a thin fund can skip minutes; not more than 10 back).
    const target = asOf - minutes * 60e3; let ago = null;
    if (sessionOpen != null && target >= sessionOpen) for (const x of b) { const end = x.datetime + 60e3; if (end > target) break; if (target - end <= 10 * 60e3) ago = x.close; }
    // Thin: the fund traded in fewer than 8 of every 10 minutes so far. Its day number is sound; its minute-by-minute ones jump.
    const span = sessionOpen != null && lastBar ? (lastBar.datetime - sessionOpen) / 60e3 + 1 : 0;
    return { symbol, label, group, last, prev, pct: pctOf(last, prev), vwap, above: last != null && vwap != null ? last > vwap : null, vsVwap: pctOf(last, vwap),
      ago, pctRecent: pctOf(last, ago), thin: span >= 10 && b.length / span < 0.8,
      time: open ? (q?.t > 0 ? q.t : null) : lastBar ? lastBar.datetime + 60e3 : null, stale: open && (feedStale || !q || !(q.t > 0) || now - q.t > Math.max(staleSeconds * 1000, FUND_QUIET_MS)) };
  };
  const base = one({ symbol: benchmark, label: benchmark, group: '' });
  const rows = funds.map(one).map(r => ({ ...r, rel: r.pct != null && base.pct != null ? r.pct - base.pct : null, rank: null }));
  const ranked = rows.filter(r => r.pct != null).sort((a, b) => b.pct - a.pct); ranked.forEach((r, i) => { r.rank = i + 1; });
  const order = [...ranked, ...rows.filter(r => r.pct == null)], n = ranked.length, pick = n >= 4 ? 2 : n >= 2 ? 1 : 0;
  const leading = ranked.slice(0, pick).map(r => r.symbol), lagging = pick ? ranked.slice(-pick).reverse().map(r => r.symbol) : [];
  const known = rows.filter(r => r.rel != null), ahead = known.filter(r => r.rel > 0).length, aboveVwap = rows.filter(r => r.above === true).length, vwapKnown = rows.filter(r => r.above != null).length;
  const name = sym => rows.find(r => r.symbol === sym)?.label || sym, words = [];
  if (pick) words.push('Leading: ' + leading.map(name).join(', ') + '. Lagging: ' + lagging.map(name).join(', ') + '.');
  if (known.length) words.push(ahead + ' of ' + known.length + ' ahead of ' + benchmark + (vwapKnown ? '; ' + aboveVwap + ' of ' + vwapKnown + ' above VWAP' : '') + '.');
  const avg = list => list.length ? list.reduce((a, b) => a + b, 0) / list.length : null;
  const groups = [...new Set(rows.map(r => r.group).filter(Boolean))].map(g => { const inside = order.filter(r => r.group === g); return { name: g, pct: avg(inside.map(r => r.pct).filter(v => v != null)), rel: avg(inside.map(r => r.rel).filter(v => v != null)), symbols: inside.map(r => r.symbol) }; })
    .sort((a, b) => (b.pct ?? -Infinity) - (a.pct ?? -Infinity));
  return { benchmark: { symbol: benchmark, last: base.last, pct: base.pct, pctRecent: base.pctRecent }, minutes, rows: order, leading, lagging, ahead, of: known.length, groups, words };
}

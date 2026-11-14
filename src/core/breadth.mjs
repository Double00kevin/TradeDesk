// Breadth reads for the watch panels (Regime, Anchors, Internals, Fear). Pure: numbers in, reads out, so the server reader
// (server/desk/breadth.mjs) and the tests share one set of rules. The rules and their starting values are Kevin's
// (VISION.md, "Breadth defaults", 2026-11-11); every number in BREADTH_DEFAULTS can be changed from a panel's settings.
// The panels show reads; they never say what size to trade.

export const ANCHORS = ['SPY', 'QQQ', 'IWM', 'DIA', 'RSP', 'QQQE', 'SMH'];
/** The anchors that lead NQ: they count more than once in the NQ read. */
export const NQ_LEADERS = ['QQQ', 'SMH'];
/** The two symbols the regime reads are taken from. */
export const REGIME_SYMBOLS = ['SPY', 'QQQ'];

export const BREADTH_DEFAULTS = Object.freeze({
  smaDays: 20,             // daily regime: the moving average, in completed days
  openingRangeMinutes: 15, // intraday regime: the opening range, from the 8:30 CT open
  anchorsGreen: 5,         // ES read: green at this many of the 7 anchors above VWAP, or more
  anchorsRed: 2,           // ES read: red at this many, or fewer
  nqWeight: 2,             // NQ read: how many times QQQ and SMH count
  nqGreen: 6,              // NQ read: green at this many points, or more (9 points at weight 2)
  nqRed: 3,                // NQ read: red at this many, or fewer
  lookbackMinutes: 15,     // A/D and fear checks: compared with the value this many minutes ago
  staleSeconds: 20,        // a number older than this in market hours is shown as stale
  futuresMinutes: 15,      // Futures board: each future's move over this many minutes (who is leading now)
  rotationMinutes: 15,     // Sectors and Themes: each fund's move over this many minutes (gaining or fading)
  macroMinutes: 15,        // Macro: each row's move over this many minutes (rising or falling now)
  creditHygPct: 0.1,       // Macro, "credit not confirming": HYG down this many % or more on the day...
  creditQqqPct: 0.1,       // ...while QQQ is up this many % or more
  macroMovePct: 0.02,      // Macro: a move over those minutes smaller than this many % is flat, not rising or falling (0 = any move counts)
  macroMoveYield: 0.5,     // ...and for a yield, smaller than this many hundredths of a percent
  macroHoldSeconds: 30,    // Macro: the read changes only after the new one has held this many seconds (0 = at once)
});
/** The settings that are not whole numbers: kept to two decimals. */
const DECIMAL_LIMITS = { creditHygPct: [0.01, 5], creditQqqPct: [0.01, 5], macroMovePct: [0, 1], macroMoveYield: [0, 10] };
const LIMITS = { macroHoldSeconds: [0, 300], futuresMinutes: [1, 30], rotationMinutes: [1, 30], macroMinutes: [1, 30], smaDays: [2, 30], openingRangeMinutes: [1, 120], anchorsGreen: [1, 7], anchorsRed: [0, 6], nqWeight: [1, 5], nqGreen: [1, 17], nqRed: [0, 16], lookbackMinutes: [1, 30], staleSeconds: [5, 600] };
/** Settings as whole numbers inside their limits; anything missing, unknown or out of range falls back to the default. */
export function normaliseBreadthSettings(input) {
  const out = { ...BREADTH_DEFAULTS };
  for (const [k, [lo, hi]] of Object.entries(LIMITS)) { const v = Number(input?.[k]); if (input?.[k] != null && input[k] !== '' && Number.isInteger(v) && v >= lo && v <= hi) out[k] = v; }
  for (const [k, [lo, hi]] of Object.entries(DECIMAL_LIMITS)) { const v = Math.round(Number(input?.[k]) * 100) / 100; if (input?.[k] != null && input[k] !== '' && Number.isFinite(v) && v >= lo && v <= hi) out[k] = v; }
  if (out.anchorsRed >= out.anchorsGreen) { out.anchorsGreen = BREADTH_DEFAULTS.anchorsGreen; out.anchorsRed = BREADTH_DEFAULTS.anchorsRed; }
  if (out.nqRed >= out.nqGreen) { out.nqGreen = BREADTH_DEFAULTS.nqGreen; out.nqRed = BREADTH_DEFAULTS.nqRed; }
  return out;
}

/** Schwab sent 92233720368.54776 for Nasdaq up volume on 2026-11-11: the largest 64-bit whole number ÷ 100,000,000, not a volume. */
export const isOverflow = v => typeof v === 'number' && v >= 92233720368 && v < 92233720369;
export const usable = v => typeof v === 'number' && Number.isFinite(v) && !isOverflow(v);

const NY_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' });
/** The New York calendar date (YYYY-MM-DD) of a time. */
export const nyDay = ms => NY_DAY.format(new Date(ms));
/** The bars of the newest day in a list of minute bars ({ datetime, open, high, low, close, volume }), oldest first. */
export function lastSession(bars) {
  const list = (Array.isArray(bars) ? bars : []).filter(b => b && b.datetime > 0).sort((a, b) => a.datetime - b.datetime);
  if (!list.length) return [];
  const day = nyDay(list.at(-1).datetime);
  return list.filter(b => nyDay(b.datetime) === day);
}
/** Volume-weighted average price of minute bars, each bar priced at (high + low + close) ÷ 3. null with no volume. */
export function sessionVwap(bars) {
  let pv = 0, vol = 0;
  for (const b of bars || []) { if (!(b.volume > 0)) continue; pv += (b.high + b.low + b.close) / 3 * b.volume; vol += b.volume; }
  return vol > 0 ? pv / vol : null;
}
/** High and low of the first `minutes` of a session's bars; complete once `asOf` is past the end of that range. */
export function openingRange(bars, minutes, asOf) {
  const open = bars?.[0]?.datetime; if (!(open > 0)) return null;
  const end = open + minutes * 60e3, inside = bars.filter(b => b.datetime < end);
  return { high: Math.max(...inside.map(b => b.high)), low: Math.min(...inside.map(b => b.low)), complete: asOf >= end };
}
/** Daily read of one symbol: above the average and yesterday's high = bullish; below the average and yesterday's low = bearish. */
export function dailyRead({ last, average, prevHigh, prevLow }) {
  if (![last, average, prevHigh, prevLow].every(usable)) return 'unknown';
  return last > average && last > prevHigh ? 'bullish' : last < average && last < prevLow ? 'bearish' : 'mixed';
}
/** Intraday read of one symbol: above VWAP and the opening range high = bullish; below VWAP and its low = bearish. */
export function intradayRead({ last, vwap, range }) {
  if (!usable(last) || !usable(vwap) || !range) return 'unknown';
  if (!range.complete) return 'forming';
  return last > vwap && last > range.high ? 'bullish' : last < vwap && last < range.low ? 'bearish' : 'mixed';
}
/** One read for several symbols: the read they all share, else mixed (unknown or forming when any of them is). */
export function combineReads(reads) {
  if (!reads.length || reads.includes('unknown')) return 'unknown';
  if (reads.includes('forming')) return 'forming';
  return reads.every(r => r === reads[0]) ? reads[0] : 'mixed';
}
const colour = (count, green, red) => count >= green ? 'green' : count <= red ? 'red' : 'yellow';
/** The two anchor reads. `above` maps each anchor to true / false / null (not known yet). */
export function anchorsRead(above, settings) {
  const known = ANCHORS.every(s => typeof above[s] === 'boolean');
  const es = ANCHORS.filter(s => above[s] === true).length;
  const nq = ANCHORS.reduce((n, s) => n + (above[s] === true ? (NQ_LEADERS.includes(s) ? settings.nqWeight : 1) : 0), 0);
  const nqOf = ANCHORS.length + NQ_LEADERS.length * (settings.nqWeight - 1);
  return { es: { count: es, of: ANCHORS.length, colour: known ? colour(es, settings.anchorsGreen, settings.anchorsRed) : 'unknown' },
    nq: { count: nq, of: nqOf, colour: known ? colour(nq, settings.nqGreen, settings.nqRed) : 'unknown' } };
}
/** A/D check: green = higher than the look-back value and positive; red = lower and negative; otherwise yellow. */
export function adRead(now, ago) {
  if (!usable(now) || !usable(ago)) return 'unknown';
  return now > ago && now > 0 ? 'green' : now < ago && now < 0 ? 'red' : 'yellow';
}
/** Fear check: green = VIX below today's open and lower than the look-back value; red = above and higher; otherwise yellow. */
export function fearRead(vix, open, ago) {
  if (!usable(vix) || !usable(open) || !usable(ago)) return 'unknown';
  return vix < open && vix < ago ? 'green' : vix > open && vix > ago ? 'red' : 'yellow';
}
/** VIX (30 days) against VIX3M (3 months): contango when the 3-month is higher (the usual calm state), backwardation when lower. */
export function termStructure(vix, vix3m) {
  if (!usable(vix) || !usable(vix3m)) return null;
  return { state: vix3m > vix ? 'contango' : vix3m < vix ? 'backwardation' : 'flat', gap: vix3m - vix };
}
/** The newest sample ({ t, v }, oldest first) at least `minutes` before `asOf`, and not more than 10 minutes older than that. */
export function valueAgo(samples, asOf, minutes) {
  const target = asOf - minutes * 60e3; let hit = null;
  for (const s of samples || []) { if (s.t <= target) hit = s; else break; }
  return hit && target - hit.t <= 10 * 60e3 && usable(hit.v) ? hit.v : null;
}
/** Cumulative TICK: the sum of each minute's closing TICK since the session opened. */
export function cumulativeTick(bars, fromMs) {
  const inside = (bars || []).filter(b => b.datetime >= fromMs && usable(b.close));
  return inside.length ? inside.reduce((n, b) => n + b.close, 0) : null;
}

/**
 * Everything the four panels show, from what the reader holds:
 *   quotes   { symbol: { last, open, prevClose, t, regularLast } }   t = the quote's own time (ms); regularLast = Schwab's regular-hours close
 *   minute   { symbol: bars of the newest regular-hours session }   (the anchors and $TICK)
 *   daily    { SPY, QQQ: completed daily bars, oldest first }
 *   samples  { vix, adN, adQ: [{ t, v }] }   the rolling history behind the look-back checks
 *   state    'open' | 'closed' (regular hours)
 */
export function breadthSnapshot({ now, state, quotes = {}, minute = {}, daily = {}, samples = {}, settings, quotesAt = null, error = null }) {
  const s = normaliseBreadthSettings(settings);
  const feedStale = Boolean(error) || !(quotesAt > 0) || now - quotesAt > Math.max(5000, s.staleSeconds * 1000);
  const cell = (sym, field = 'last') => {
    const x = quotes[sym], raw = x?.[field], bad = raw != null && !usable(raw);
    return { value: usable(raw) ? raw : null, time: x?.t > 0 ? x.t : null, bad, stale: !x || feedStale || (state === 'open' && (!(x.t > 0) || now - x.t > s.staleSeconds * 1000)) };
  };
  const minus = (a, b) => ({ value: a.value != null && b.value != null ? a.value - b.value : null, time: a.time && b.time ? Math.min(a.time, b.time) : null, bad: a.bad || b.bad, stale: a.stale || b.stale });

  // The session the minute bars belong to. In market hours, bars left over from an earlier day are not today's session.
  const session = sym => { const bars = minute[sym] || []; const open = bars[0]?.datetime ?? null; return open && !(state === 'open' && nyDay(open) !== nyDay(now)) ? { bars, open } : { bars: [], open: null }; };
  const spy = session('SPY'), asOf = state === 'open' ? now : Infinity;
  // Outside regular hours a price is the session's closing price, never an after-hours or premarket trade: the panels then
  // show the picture as of the close, unchanged until the next 8:30 CT open (Kevin, 2026-11-11). The close is Schwab's
  // regular-hours close (the closing print, which the last minute bar does not hold), or the last regular-hours minute when
  // Schwab gives none or gives one more than 1% away from it: the same rule as Sectors, Themes and Mega-caps.
  const closed = state !== 'open', sessionDay = spy.open ? nyDay(spy.open) : nyDay(now);
  const price = sym => { const b = closed ? session(sym).bars.at(-1) : null, r = quotes[sym]?.regularLast; return b ? { value: usable(r) && Math.abs(r / b.close - 1) < 0.01 ? r : b.close, time: b.datetime + 60e3, bad: false, stale: false } : cell(sym); };

  const anchors = ANCHORS.map(sym => { const c = price(sym), ses = session(sym), vwap = sessionVwap(ses.bars); return { symbol: sym, last: c.value, vwap, above: c.value != null && vwap != null ? c.value > vwap : null, time: c.time, stale: c.stale }; });
  const anchorReads = anchorsRead(Object.fromEntries(anchors.map(a => [a.symbol, a.above])), s);

  const dailyParts = REGIME_SYMBOLS.map(sym => {
    // "Yesterday" is the day before the session shown: before the open, that session is the previous trading day.
    const done = (daily[sym] || []).filter(b => nyDay(b.datetime) < sessionDay), prev = done.at(-1), closes = done.slice(-s.smaDays).map(b => b.close);
    const average = done.length >= s.smaDays ? closes.reduce((a, b) => a + b, 0) / closes.length : null, last = price(sym).value;
    return { symbol: sym, last, average, prevHigh: prev?.high ?? null, prevLow: prev?.low ?? null, read: dailyRead({ last, average, prevHigh: prev?.high, prevLow: prev?.low }) };
  });
  const intradayParts = REGIME_SYMBOLS.map(sym => {
    const ses = session(sym), vwap = sessionVwap(ses.bars), range = openingRange(ses.bars, s.openingRangeMinutes, asOf), last = price(sym).value;
    return { symbol: sym, last, vwap, rangeHigh: range?.high ?? null, rangeLow: range?.low ?? null, read: intradayRead({ last, vwap, range }) };
  });
  const dailyAll = combineReads(dailyParts.map(p => p.read)), intradayAll = combineReads(intradayParts.map(p => p.read));

  const addN = minus(cell('$ADVN'), cell('$DECN')), addQ = minus(cell('$ADVQE'), cell('$DECQE'));
  const lastT = list => (list || []).at(-1)?.t ?? now;
  const ago = (list) => valueAgo(list, state === 'open' ? now : lastT(list), s.lookbackMinutes);
  const adN = { now: addN.value, ago: ago(samples.adN), colour: 'unknown' }, adQ = { now: addQ.value, ago: ago(samples.adQ), colour: 'unknown' };
  adN.colour = adRead(adN.now, adN.ago); adQ.colour = adRead(adQ.now, adQ.ago);

  const vix = cell('$VIX'), vixOpen = cell('$VIX', 'open').value, vixAgo = ago(samples.vix), vix3m = cell('$VIX3M');
  const fearColour = fearRead(vix.value, vixOpen, vixAgo);

  return {
    at: now, state, source: 'Schwab', error: error || null, feedStale, settings: s,
    session: spy.open ? nyDay(spy.open) : null, vwapFrom: spy.open, closedAsOf: closed && spy.bars.length ? spy.bars.at(-1).datetime + 60e3 : null,
    regime: { daily: { read: dailyAll, parts: dailyParts }, intraday: { read: intradayAll, parts: intradayParts },
      note: dailyAll === 'bullish' && intradayAll === 'bearish' ? 'Bullish daily, bearish intraday: a dip-buy day, not a chase day.' : null,
      checks: { anchors: { es: anchorReads.es.colour, nq: anchorReads.nq.colour }, ad: { es: adN.colour, nq: adQ.colour }, fear: fearColour } },
    anchors: { rows: anchors, reads: anchorReads },
    internals: { tick: cell('$TICK'), tickCum: spy.open ? cumulativeTick(minute.$TICK, spy.open) : null, tickQ: cell('$TICQE'),
      addN, addQ, voldN: minus(cell('$UVOL'), cell('$DVOL')), voldQ: minus(cell('$UVOQE'), cell('$DVOQE')), trinN: cell('$TRIN'), trinQ: cell('$TRIQE'), ad: { es: adN, nq: adQ } },
    fear: { vix, vixOpen, vixAgo, vxn: cell('$VXN'), vix9d: cell('$VIX9D'), vix3m, term: termStructure(vix.value, vix3m.value), colour: fearColour },
  };
}

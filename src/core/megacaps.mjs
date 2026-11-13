// Mega-caps watch panel: is the move broad, or are a few giant stocks carrying the index? Pure: numbers in, a board out, so
// the server reader (server/desk/breadth.mjs) and the tests share one set of rules. The list and the rules are Kevin's
// (VISION.md, "Mega-caps", 2026-11-13); the list can be changed from the panel's settings. Measured against QQQ. The panel
// shows a read in coaching words; it never says what to trade.
//
// Each row is a Sectors-style row (src/core/rotation.mjs): last, today, against QQQ, against VWAP, the last minutes. Outside
// regular hours the row shows the session's close like every watch panel, and next to it the stock's premarket or
// after-hours move, tagged: Schwab's live last trade against its regular-hours close (sampled live, 2026-11-13 8:10 AM CT).

import { nyDay, usable } from './breadth.mjs';
import { rotationBoard } from './rotation.mjs';

export const MEGA_BENCHMARK = 'QQQ';
export const MEGA_DEFAULTS = Object.freeze([['NVDA', 'Nvidia'], ['AAPL', 'Apple'], ['MSFT', 'Microsoft'], ['AMZN', 'Amazon'], ['GOOGL', 'Alphabet'], ['META', 'Meta'], ['TSLA', 'Tesla']]
  .map(([symbol, label]) => Object.freeze({ symbol, label, group: '' })));

/** A direction is read from the number as the panel shows it: a move that shows as 0.00% is flat. */
const shown = v => v == null ? null : Math.round(v * 100) / 100 || 0;
const pctOf = (now, then) => usable(now) && usable(then) && then > 0 ? (now / then - 1) * 100 : null;

/**
 * The read from each stock's % move and QQQ's.
 *   broad-up / broad-down   QQQ is up (down) and at least half of the stocks are with it
 *   narrow                  QQQ is up but fewer than half of the stocks are up: a few names are carrying it
 *   holding                 QQQ is down but fewer than half of the stocks are down
 *   flat                    QQQ shows 0.00%          unknown   QQQ or more than half of the stocks not known yet
 */
export function megaRead(pcts, qqqPct, total = pcts.length) {
  const known = pcts.map(shown).filter(v => v != null), up = known.filter(v => v > 0).length, down = known.filter(v => v < 0).length, of = known.length, q = shown(qqqPct);
  const state = q == null || !of || of * 2 < total ? 'unknown' : q > 0 ? (up * 2 < of ? 'narrow' : 'broad-up') : q < 0 ? (down * 2 < of ? 'holding' : 'broad-down') : 'flat';
  return { state, up, down, flat: of - up - down, of, qqq: q };
}
const amount = v => Math.abs(v).toFixed(2) + '%';
function sentence(r, names, lead = '') {
  const q = r.qqq, list = side => names(side).join(', '), cap = t => lead ? lead + t : t[0].toUpperCase() + t.slice(1);
  if (r.state === 'narrow') return cap(`narrow: QQQ is up ${amount(q)} but ${r.up ? 'only ' + r.up : 'none'} of ${r.of} mega-caps ${r.up === 1 ? 'is' : 'are'} up${r.up ? ' (' + list(1) + ')' : ''}.`);
  if (r.state === 'holding') return cap(`holding up: QQQ is down ${amount(q)} but ${r.down ? 'only ' + r.down : 'none'} of ${r.of} mega-caps ${r.down === 1 ? 'is' : 'are'} down${r.down ? ' (' + list(-1) + ')' : ''}.`);
  if (r.state === 'broad-up') return cap(`broad: QQQ is up ${amount(q)} and ${r.up} of ${r.of} mega-caps are up with it.`);
  if (r.state === 'broad-down') return cap(`broad: QQQ is down ${amount(q)} and ${r.down} of ${r.of} mega-caps are down with it.`);
  if (r.state === 'flat') return cap(`QQQ is flat; ${r.up} of ${r.of} mega-caps are up and ${r.down} down.`);
  return cap('no read yet: waiting for QQQ and the mega-caps.');
}

/**
 * Everything the Mega-caps panel shows. Inputs as rotationBoard's, with `stocks` for the list; a quote may also carry
 *   tradeT        the time of the last trade (not of the last quote)
 *   regularLast   Schwab's regular-hours last price: the official close once the session has ended
 * Each row is a rotationBoard row plus `ext`: null in regular hours or with no trade since the close shown, else
 *   { last, pct, base, time }   the last premarket or after-hours trade, its % move from the regular close, and when it traded.
 * `ext` on the board: null, or { when: 'premarket' | 'after hours', asOf, qqq, read } for the stocks that have one.
 */
export function megaBoard({ now, open, stocks, quotes = {}, minute = {}, daily = {}, minutes = 15, staleSeconds = 20, feedStale = false }) {
  const b = rotationBoard({ now, open, funds: stocks, benchmark: MEGA_BENCHMARK, quotes, minute, daily, minutes, staleSeconds, feedStale });
  const bench = minute[MEGA_BENCHMARK] || [], closeAt = bench.length ? bench.at(-1).datetime + 60e3 : null, sessionDay = bench.length ? nyDay(bench[0].datetime) : null;
  const extOf = (sym, close) => {
    const q = quotes[sym]; if (open || !q || closeAt == null || !(q.tradeT > closeAt) || !usable(q.last)) return null;
    const base = usable(q.regularLast) ? q.regularLast : close, pct = pctOf(q.last, base);
    return pct == null ? null : { last: q.last, pct, base, time: q.tradeT };
  };
  const rows = b.rows.map(r => ({ ...r, ext: extOf(r.symbol, r.last) }));
  const name = r => r.label || r.symbol, names = (field) => side => rows.filter(r => { const v = shown(field(r)); return v != null && Math.sign(v) === side; }).map(name);
  const read = megaRead(rows.map(r => r.pct), b.benchmark.pct, rows.length);
  const aboveVwap = rows.filter(r => r.above === true).length, vwapKnown = rows.filter(r => r.above != null).length;
  const words = [sentence(read, names(r => r.pct))];
  if (read.of) words.push(`${read.up} of ${read.of} up ${open ? 'today' : 'on the day'}` + (vwapKnown ? `; ${aboveVwap} of ${vwapKnown} above VWAP.` : '.'));

  let ext = null; const qqqExt = extOf(MEGA_BENCHMARK, b.benchmark.last), withExt = rows.filter(r => r.ext);
  if (withExt.length) {
    const asOf = Math.max(...withExt.map(r => r.ext.time), qqqExt?.time ?? 0), when = sessionDay && nyDay(asOf) > sessionDay ? 'premarket' : 'after hours';
    const r = megaRead(withExt.map(x => x.ext.pct), qqqExt?.pct ?? null, rows.length);
    ext = { when, asOf, qqq: qqqExt, read: r };
    words.push(sentence(r, names(x => x.ext?.pct), when[0].toUpperCase() + when.slice(1) + ', '));
  }
  return { benchmark: { ...b.benchmark, ext: qqqExt }, minutes: b.minutes, rows, read: { ...read, aboveVwap, vwapKnown }, ext, words };
}

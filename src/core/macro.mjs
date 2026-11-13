// Macro watch panel: what rates, the dollar, commodities, bitcoin and credit are doing. Pure: numbers in, a board out, so the
// server reader (server/desk/breadth.mjs) and the tests share one set of rules. The rules are Kevin's (VISION.md, "Macro",
// 2026-11-12). The panel shows a read in coaching words; it never says what to trade.
//
// Seven rows: 10-year yield ($TNX), 30-year yield ($TYX), dollar (UUP), oil (/CL), gold (/GC), bitcoin (/BTC), junk bonds (HYG).
// The read (headwind, tailwind, mixed) comes from the 10-year yield and the dollar only. When the stock market is closed
// those two rows read the 10-year note future (/ZN) and the euro future (/6E), flipped: the note future falling means the
// yield is rising, the euro falling means the dollar is rising. Then they show a direction and the future's own % move, never
// a made-up yield or dollar price. The yield indexes stop at 2:00 PM CT, an hour before the stock close (live, 2026-11-12):
// from then the 10-year row reads the note future too.

import { usable, valueAgo } from './breadth.mjs';
import { futureHours, settlementState } from './futures-board.mjs';
import { FUND_QUIET_MS, rotationBoard } from './rotation.mjs';

/** The futures the panel reads, with the exchange the desk calendar files each under. */
export const MACRO_FUTURES = Object.freeze([{ root: 'CL', exchange: 'NYMEX' }, { root: 'GC', exchange: 'COMEX' }, { root: 'BTC', exchange: 'CME' }, { root: 'ZN', exchange: 'CBOT' }, { root: '6E', exchange: 'CME' }]);
export const MACRO_ROOTS = MACRO_FUTURES.map(f => f.root);
/** The index and fund symbols: their minute and daily bars are read like a Sectors or Themes fund's. */
export const MACRO_FUNDS = ['$TNX', '$TYX', 'UUP', 'HYG'];
/** Everything asked of Schwab for the panel; QQQ (the credit check) is already an anchor. */
export const MACRO_QUOTES = [...MACRO_FUNDS, ...MACRO_ROOTS.map(r => '/' + r)];
export const MACRO_BENCHMARK = 'QQQ';
const YIELD_QUIET_MS = 90e3;

/** Schwab's key for one of the panel's futures ('/CLZ26', '/BTCX26', or the bare '/CL') → { root, contract } (CLZ6; null when bare). */
export function macroContractOf(key) {
  const m = /^\/(CL|GC|BTC|ZN|6E)(?:([FGHJKMNQUVXZ])\d?(\d))?$/.exec(String(key || ''));
  return m ? { root: m[1], contract: m[2] ? m[1] + m[2] + m[3] : null } : null;
}

/** A direction is read from the number as the panel shows it: yields to a tenth of a hundredth, % moves to two decimals. A move too small to show is flat. */
const shown = (v, digits) => v == null ? null : Math.round(v * 10 ** digits) / 10 ** digits || 0;
// `floor`: the smallest move that counts (the move over the last minutes only). Measured live on 2026-11-12: the 10-year note
// future moves in steps of 0.015% and four in ten of its 15-minute moves were under 0.02%, so without a floor the read flickers.
const dir = (v, digits = 2, floor = 0) => { const x = shown(v, digits); return x == null ? null : Math.abs(x) < floor - 1e-9 ? 0 : x > 0 ? 1 : x < 0 ? -1 : 0; }, flip = v => v == null ? null : -v || 0;
const LABEL = { headwind: 'Headwind', tailwind: 'Tailwind', mixed: 'Mixed' };
/**
 * The read as shown: a new read (headwind, tailwind, mixed) replaces the one shown only after it has held for `seconds`.
 * Seen live on 2026-11-13: the euro future's 15-minute move sat on the 0.02% floor and the read flipped twice in a minute.
 * "No read" is never held back, in or out. `prev` is the record this returned last time (null at the start; one older than
 * a minute is not used). Returns { shown, pending, since, at }: pending is the read waiting to take over, since when.
 */
export function holdRead(prev, raw, now, seconds) {
  if (!prev || now - prev.at > 60e3 || !(seconds > 0) || raw === 'unknown' || prev.shown === 'unknown' || raw === prev.shown) return { shown: raw, pending: null, since: null, at: now };
  const since = prev.pending === raw ? prev.since : now;
  return now - since >= seconds * 1000 ? { shown: raw, pending: null, since: null, at: now } : { shown: prev.shown, pending: raw, since, at: now };
}
const DAY_WORD = { 1: 'up today', '-1': 'down today', 0: 'flat today' }, NOW_WORD = { 1: 'rising', '-1': 'falling', 0: 'flat' };

/**
 * Everything the Macro panel shows.
 *   open      regular stock hours now
 *   quotes    { $TNX, $TYX, UUP, HYG, QQQ: { last, prevClose, t }, '/CL': { last, prevClose, t, contract }, … }
 *   minute    { symbol: the newest regular-hours session's 1-minute bars }   ($TNX, $TYX, UUP, HYG and QQQ)
 *   daily     { symbol: completed daily bars, oldest first }
 *   samples   { CL: [{ t, v }], … }   each future's recent prices, oldest first (the look-back)
 *   settleChangedAt  { CL: ms | null, … }   when the reader last saw Schwab's prior settlement change
 *   held, holdSeconds   the hold record returned last time (`hold`), and how long a new read must hold before it is shown
 * Each row: { key, label, source, mode, tag, value, base, change, recent, unit, day, now, time, stale }
 *   mode    'live'    the row's own number, updating
 *           'close'   its last close (stock market closed, or a yield index after its 2:00 PM CT stop)
 *           'future'  read from a future, flipped: value is null, change and recent are the future's own % moves
 *   unit    'yield': value in %, change and recent in hundredths of a percent (+11 = the yield rose 0.11). 'price': change and recent in %
 *   day, now   the row's direction today and over the last minutes: 1 up, −1 down, 0 flat, null not known (already flipped for 'future').
 *              `now` is flat when the move is smaller than movePct (% moves) or moveYield (yields, in hundredths of a percent).
 *              Taken from the number as shown, so a move that shows as 0.00% is flat
 */
export function macroBoard({ now, open, quotes = {}, minute = {}, daily = {}, samples = {}, settleChangedAt = {}, minutes = 15, creditHygPct = 0.1, creditQqqPct = 0.1, movePct = 0.02, moveYield = 0.5, holdSeconds = 30, held = null, staleSeconds = 20, feedStale = false }) {
  const quiet = Math.max(staleSeconds * 1000, FUND_QUIET_MS);
  const board = rotationBoard({ now, open, funds: MACRO_FUNDS.map(symbol => ({ symbol, label: symbol, group: '' })), benchmark: MACRO_BENCHMARK, quotes, minute, daily, minutes, staleSeconds, feedStale });
  const fund = sym => board.rows.find(r => r.symbol === sym);
  const futures = Object.fromEntries(MACRO_FUTURES.map(({ root, exchange }) => {
    const q = quotes['/' + root], last = usable(q?.last) ? q.last : null, settle = usable(q?.prevClose) && q.prevClose > 0 ? q.prevClose : null, hours = futureHours(exchange, root, now);
    const ago = valueAgo(samples[root], now, minutes);
    return [root, { root, contract: q?.contract ?? null, last, settle, ago, pct: last != null && settle != null ? (last - settle) / settle * 100 : null, pctRecent: last != null && ago != null && ago > 0 ? (last - ago) / ago * 100 : null,
      time: q?.t > 0 ? q.t : null, trading: hours.trading, stale: !q || feedStale || (hours.trading && (!(q.t > 0) || now - q.t > quiet)) }];
  }));
  // A yield index is "updating" in stock hours while its quote is not older than this. It ticks every 10 to 20 seconds and
  // stops at 2:00 PM CT (its last tick on 2026-11-12 was 1:59:54 PM), so 90 seconds of silence means it has stopped.
  const yieldQuiet = Math.max(staleSeconds * 1000, YIELD_QUIET_MS);
  const updating = sym => open && quotes[sym]?.t > 0 && now - quotes[sym].t <= yieldQuiet && fund(sym).last != null;

  const yieldRow = (key, label, sym, stand) => {
    const f = fund(sym), live = updating(sym);
    if (!live && stand) return stand();
    const change = f.last != null && f.prev != null ? (f.last - f.prev) * 10 : null, recent = live && f.ago != null ? (f.last - f.ago) * 10 : null;
    return { key, label, source: sym, mode: live ? 'live' : 'close', tag: live ? null : open ? 'stopped for the day' : 'closed', unit: 'yield', value: f.last != null ? f.last / 10 : null, base: f.prev != null ? f.prev / 10 : null,
      change, recent, day: dir(change, 1), now: dir(recent, 1, moveYield), time: f.time, stale: live ? f.stale : false };
  };
  const priceRow = (key, label, sym, stand) => {
    const f = fund(sym);
    if (!open && stand) return stand();
    return { key, label, source: sym, mode: open ? 'live' : 'close', tag: open ? null : 'closed', unit: 'price', value: f.last, base: f.prev, change: f.pct, recent: open ? f.pctRecent : null, day: dir(f.pct), now: open ? dir(f.pctRecent, 2, movePct) : null, time: f.time, stale: f.stale };
  };
  const futureRow = (key, label, root) => {
    const f = futures[root];
    return { key, label, source: f.contract ? '/' + f.contract : '/' + root, mode: 'live', tag: f.trading ? null : 'not trading now', unit: 'price', value: f.last, base: f.settle, change: f.pct, recent: f.pctRecent, day: dir(f.pct), now: dir(f.pctRecent, 2, movePct), time: f.time, stale: f.stale };
  };
  /** A row read from a future, flipped. */
  const standIn = (key, label, root, words) => () => {
    const f = futures[root];
    return { key, label, source: f.contract ? '/' + f.contract : '/' + root, mode: 'future', tag: 'from the ' + words, unit: 'price', value: null, base: f.settle, change: f.pct, recent: f.pctRecent,
      day: flip(dir(f.pct)), now: flip(dir(f.pctRecent, 2, movePct)), time: f.time, stale: f.stale, trading: f.trading };
  };

  const rows = [
    yieldRow('yield10', '10-year yield', '$TNX', standIn('yield10', '10-year yield', 'ZN', '10-year note future')),
    yieldRow('yield30', '30-year yield', '$TYX', null),
    priceRow('dollar', 'Dollar', 'UUP', standIn('dollar', 'Dollar', '6E', 'euro future')),
    futureRow('oil', 'Oil', 'CL'), futureRow('gold', 'Gold', 'GC'), futureRow('bitcoin', 'Bitcoin', 'BTC'),
    priceRow('credit', 'Junk bonds', 'HYG', null),
  ];

  // The read: the 10-year yield and the dollar only. Oil, gold and bitcoin are context.
  const y = rows[0], d = rows[2], four = [y.day, y.now, d.day, d.now], viaFutures = [y, d].filter(r => r.mode === 'future');
  // A future that is not trading (daily break, weekend, holiday) gives no read: its last move is not a move now.
  const raw = viaFutures.some(r => !r.trading) || four.some(v => v == null) ? 'unknown' : four.every(v => v > 0) ? 'headwind' : four.every(v => v < 0) ? 'tailwind' : 'mixed';
  const hold = holdRead(held, raw, now, holdSeconds), state = hold.shown, words = [];
  const detail = raw === 'headwind' ? `the 10-year yield and the dollar are both up today and both rising over the last ${minutes} minutes.`
    : raw === 'tailwind' ? `the 10-year yield and the dollar are both down today and both falling over the last ${minutes} minutes.`
    : `the 10-year yield is ${DAY_WORD[y.day]} and ${NOW_WORD[y.now]} over the last ${minutes} minutes; the dollar is ${DAY_WORD[d.day]} and ${NOW_WORD[d.now]}.`;
  if (raw !== 'unknown' && state === raw) words.push(LABEL[raw] + ': ' + detail);
  else if (raw !== 'unknown') words.push(`${LABEL[state]}, may be changing: it switches to ${LABEL[raw]} if that holds for ${holdSeconds} seconds.`, 'Right now: ' + detail);
  else words.push(viaFutures.some(r => !r.trading) ? 'No read: the note and euro futures are not trading now (daily break, weekend or holiday).' : 'No read yet: waiting for the 10-year yield and the dollar, today and ' + minutes + ' minutes ago.');
  if (viaFutures.length === 2) words.push('Read from the 10-year note and euro futures, flipped, because the stock market is closed.');
  else if (viaFutures.length === 1) words.push('The yield side is read from the 10-year note future, flipped: the yield index stops at 2:00 PM CT.');

  // Credit: junk bonds falling while QQQ rises. Regular hours only.
  const hyg = fund('HYG').pct, qqq = board.benchmark.pct, eps = 1e-9;
  const credit = { hyg: open ? hyg : null, qqq: open ? qqq : null, notConfirming: Boolean(open && hyg != null && qqq != null && hyg <= -creditHygPct + eps && qqq >= creditQqqPct - eps) };
  if (credit.notConfirming) words.push(`Credit not confirming: junk bonds (HYG) are down ${Math.abs(hyg).toFixed(2)}% while QQQ is up ${qqq.toFixed(2)}%.`);

  const notes = [];
  if (MACRO_ROOTS.some(r => futures[r].trading && settlementState(now, settleChangedAt[r] ?? null) === 'pending')) notes.push('The futures\' change may still be measured from the day-before\'s settlement: Schwab brings in the new one in the evening.');
  return { minutes, movePct, moveYield, holdSeconds, open, rows, hold, read: { state, raw, changing: hold.pending != null, from: viaFutures.length === 2 ? 'futures' : viaFutures.length ? 'yield from the note future' : 'yield and dollar' }, credit, words, notes };
}

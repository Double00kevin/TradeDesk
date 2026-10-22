// VWAP configurations (PROJECT F08.04, "VWAP + Envelopes"; definitions in docs/STUDIES.md#vwap).
// Each one is a different configuration, not the same line with a new name:
//   session   — cumulative from each session (or RTH segment) start: indicators.vwap (footprint).
//   anchored  — cumulative from a chosen instant: trades at or after it (tape), or whole history
//               bars that start at or after it.
//   seconds   — rolling: trades with time in (t − W, t], t = the bar's last trade.
//   orders    — rolling: the prints of the last N aggressive orders (consecutive prints with the
//               same time and side are one order, as bars count them).
// Weighting: every traded contract counts once at its trade price (cancelled prints excluded,
// corrected prints at their corrected values). Deviation: volume-weighted population standard
// deviation of trade prices about the VWAP, √(Σq·p²/Σq − VWAP²) — the same estimator as the
// session bands. Envelopes: VWAP ± k·σ, or VWAP × (1 ± k/100) for percentage envelopes.
// Unknown is null: a rolling window that reaches before the first trade the desk holds, or into
// bars without trades (history), has no value; anchored values after a history bar that
// straddles the anchor or lacks a volume profile are unknown to the end.
import { vwap as sessionVwap } from './indicators.mjs';
import { FLAG } from './tape.mjs';
import { sessionFor, exchangeClock, zoneOffset, tradingDate } from './session.mjs';

/**
 * Parse an anchor typed as exchange-local 'YYYY-MM-DD HH:MM[:SS]'. Policy (docs/STUDIES.md#vwap):
 *  - not in that form, or not a real calendar date/time (2026-02-31, 2026-04-31, 2026-02-29, 24:00) → error;
 *  - with an exchange: a wall time the clocks skip (spring-forward gap) → error; a wall time that
 *    occurs twice (fall-back overlap) → the first occurrence, with a note saying so.
 * Without an exchange only the form and the calendar are checked (us is then null).
 * @param {string} text @param {string} [exchange]
 * @returns {{ us: number | null, error: string | null, note: string | null, empty: boolean }}
 */
export function parseAnchor(text, exchange) {
  const x = String(text ?? '').trim(), out = (us, error = null, note = null) => ({ us, error, note, empty: false });
  if (!x) return { us: null, error: null, note: null, empty: true };
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?$/.exec(x);
  if (!m) return out(null, '"' + x + '" is not in the form YYYY-MM-DD HH:MM (or HH:MM:SS)');
  const [y, mo, d, h, mi] = m.slice(1, 6).map(Number), se = Number(m[6] || 0);
  if (mo < 1 || mo > 12) return out(null, x + ': there is no month ' + mo);
  const days = new Date(Date.UTC(y, mo, 0)).getUTCDate();
  if (d < 1 || d > days) return out(null, x + ': ' + y + '-' + m[2] + ' has ' + days + ' days');
  if (h > 23 || mi > 59 || se > 59) return out(null, x + ': not a time of day');
  if (!exchange) return out(null);
  const zone = sessionFor(exchange).zone, wall = Date.UTC(y, mo - 1, d, h, mi, se);
  const offsets = new Set([-86400e3, 0, 86400e3].map(k => zoneOffset(wall + k, zone)));
  const hits = [...new Set([...offsets].map(o => wall - o * 60000))].filter(ms => { const p = exchangeClock(exchange, ms); return p.year === y && p.month === mo && p.day === d && p.hour === h && p.minute === mi && p.second === se; }).sort((a, b) => a - b);
  if (!hits.length) return out(null, x + ' does not exist in ' + zone + ' (the clocks skip that hour)');
  return out(hits[0] * 1000, null, hits.length > 1 ? x + ' occurs twice in ' + zone + ' (the clocks go back); the first occurrence is used' : null);
}
/** An anchor setting → µs UTC, or null when unset or invalid (see parseAnchor). */
export function anchorToUs(text, exchange) { return parseAnchor(text, exchange).us; }
/** A bar start (µs) as an anchor setting in exchange-local time (seconds only when not on a minute). */
export function anchorText(us, exchange) {
  const p = exchangeClock(exchange, Math.floor(us / 1000)), z = n => String(n).padStart(2, '0');
  return p.year + '-' + z(p.month) + '-' + z(p.day) + ' ' + z(p.hour) + ':' + z(p.minute) + (p.second ? ':' + z(p.second) : '');
}

export const VWAP_VERSION = 2; // 2: weekly and monthly anchors (docs/STUDIES.md#vwap)
export const VWAP_MODES = ['session', 'week', 'month', 'anchored', 'seconds', 'minutes', 'orders'];
/**
 * The week or month a bar belongs to, by the trading date of its session (Monday–Sunday weeks, so a Sunday-evening open
 * counts for Monday; calendar months). The trading date is looked up once per session (`sessionOf` changes).
 * @param {'week' | 'month'} period @param {(startUs: number) => any} sessionOf @param {string} [exchange]
 */
export function calendarOf(period, sessionOf, exchange = 'CME') {
  let prevS, prevKey = null;
  return startUs => {
    const s = sessionOf(startUs);
    if (s !== prevS || prevKey === null) { prevS = s; const [y, m, d] = tradingDate(exchange || 'CME', startUs / 1000).split('-').map(Number); prevKey = period === 'month' ? y * 12 + m - 1 : Math.floor((Date.UTC(y, m - 1, d) / 864e5 - 4) / 7); }
    return prevKey;
  };
}
/**
 * Coverage of a VWAP configuration (docs/STUDIES.md#vwap): whether the newest value rests on all the data its definition
 * needs, and a sentence saying from when the desk holds data. Session / week / month: complete when the loaded bars reach
 * back before the current period (a bar of an earlier period exists) and no bar of it lacks price detail. Anchored:
 * complete when the tape (or a history bar starting at or after the anchor) covers the anchor. Rolling: complete once the
 * newest value exists (the window lies inside the tape).
 * @param {any[]} bars @param {any} tape @param {{ mode: string, value?: number, anchorUs?: number | null }} cfg
 * @param {{ mid: (number | null)[], segment: any[] }} r  the vwapConfig result @param {(us: number) => string} [clock]
 * @returns {{ complete: boolean, text: string }}
 */
export function vwapCoverage(bars, tape, cfg, r, clock = us => new Date(us / 1000).toISOString().slice(0, 16).replace('T', ' ') + ' UTC') {
  const n = bars.length; if (!n) return { complete: false, text: 'no data' };
  const f = tape && tape.length ? firstCounted(tape) : -1, from = bars[0].history ? 'history from ' + clock(bars[0].start) : f >= 0 ? 'tape from ' + clock(tape.time[f]) : 'no trades';
  const last = r.mid[n - 1];
  if (cfg.mode === 'session' || cfg.mode === 'week' || cfg.mode === 'month') {
    const key = r.segment[n - 1], first = r.segment.indexOf(key), started = first > 0;
    const noPrice = bars.slice(first).some(b => b.fpMissing || (b.volume > 0 && !b.fp?.size));
    const what = cfg.mode === 'session' ? 'session' : cfg.mode;
    return { complete: started && !noPrice && last != null, text: from + (started ? '; the current ' + what + ' starts inside the loaded data' : '; the current ' + what + ' may have started before the loaded data (load more history days): the value starts late') + (noPrice ? '; a bar without price detail makes it unknown' : '') };
  }
  if (cfg.mode === 'anchored') {
    if (cfg.anchorUs == null) return { complete: false, text: 'no anchor set' };
    const covered = (f >= 0 && tape.time[f] <= cfg.anchorUs) || bars.some(b => b.history && b.start >= cfg.anchorUs);
    return { complete: covered && last != null, text: from + (covered ? '; covers the anchor ' + clock(cfg.anchorUs) : '; the anchor ' + clock(cfg.anchorUs) + ' is before the loaded data') };
  }
  const w = cfg.mode === 'orders' ? cfg.value + ' aggressive orders' : cfg.value + (cfg.mode === 'minutes' ? ' min' : ' s');
  return { complete: last != null, text: from + '; rolling ' + w + (last != null ? ' inside the tape' : ': unknown until the window lies inside the tape (history bars have no trade times)') };
}
/**
 * @param {any[]} bars  chart bars (live bars carry first/last tape indices; history bars only a footprint)
 * @param {any} tape
 * @param {{ mode: string, value?: number, anchorUs?: number | null, envelope?: 'sd' | 'percent', bands?: number[], sessionOf?: (startUs: number) => any, exchange?: string, skip?: { has: (i: number) => boolean } | null }} cfg
 *   skip: tape rows left out (auction prints when excluded, src/core/auctions.mjs); null/absent = every counted print (default).
 * @param {Record<string, any>} [cache]  optional object kept by the caller between calls: completed bars are
 *   not recomputed while the tape object, the settings and the completed bars are the same (see resumable()).
 * @returns {{ mid: (number | null)[], sd: (number | null)[], upper: (number | null)[][], lower: (number | null)[][], segment: any[] }}
 */
export function vwapConfig(bars, tape, cfg, cache) {
  const bands = (cfg.bands || []).filter(b => b > 0), env = cfg.envelope === 'percent' ? 'percent' : 'sd';
  let mid, sd, segment;
  if (cfg.mode === 'session' || cfg.mode === 'week' || cfg.mode === 'month') {
    // Weekly / monthly anchor: the session calculation over the week or month the bar's session belongs to.
    const of = cfg.mode === 'session' ? cfg.sessionOf || (() => 0) : calendarOf(cfg.mode, cfg.sessionOf || (() => 0), cfg.exchange);
    const r = sessionVwap(bars, of, [1], tape, cfg.skip || null);
    mid = r.mid; segment = r.segment; sd = r.mid.map((m, i) => m == null ? null : r.upper[0][i] - m);
  } else {
    let step;
    const skip = cfg.skip || null;
    if (cfg.mode === 'anchored') step = anchoredStep(tape, cfg.anchorUs ?? null, skip);
    else if (cfg.mode === 'seconds' || cfg.mode === 'minutes') step = rollingStep(tape, 'time', (cfg.value ?? 0) * (cfg.mode === 'minutes' ? 60e6 : 1e6), skip);
    else if (cfg.mode === 'orders') step = rollingStep(tape, 'orders', Math.round(cfg.value ?? 0), skip);
    else throw Error('unknown VWAP mode ' + cfg.mode);
    ({ mid, sd } = resumable(bars, tape, cfg.mode + '|' + cfg.value + '|' + cfg.anchorUs + (skip ? '|skip' : ''), step, cache));
    segment = bars.map(() => 0);
  }
  const upper = bands.map(k => mid.map((m, i) => m == null ? null : env === 'percent' ? m * (1 + k / 100) : sd[i] == null ? null : m + k * sd[i]));
  const lower = bands.map(k => mid.map((m, i) => m == null ? null : env === 'percent' ? m * (1 - k / 100) : sd[i] == null ? null : m - k * sd[i]));
  return { mid, sd, upper, lower, segment };
}

/**
 * Run a step function over the bars, resuming after the completed bars of the previous call when
 * nothing they depend on changed: the same tape object (the desk replaces it on every snapshot, so
 * corrections and history inserts start over), the same settings, the same first bar and the same
 * last completed bar object with the same last trade. Only the forming bar(s) after it are recomputed.
 */
function resumable(bars, tape, key, step, cache) {
  let from = 0, mid = [], sd = [];
  const k = cache?.done ?? 0;
  if (cache && cache.tape === tape && cache.key === key && k > 0 && bars.length > k && bars[0] === cache.first && bars[k - 1] === cache.lastBar && bars[k - 1].last === cache.lastIdx) {
    from = k; mid = cache.mid.slice(0, k); sd = cache.sd.slice(0, k); step.restore(cache.state);
  }
  for (let j = from; j < bars.length; j++) {
    const r = step.bar(bars[j]); mid.push(r ? r[0] : null); sd.push(r ? r[1] : null);
    if (cache && j === bars.length - 2) Object.assign(cache, { tape, key, done: j + 1, first: bars[0], lastBar: bars[j], lastIdx: bars[j].last, mid: mid.slice(), sd: sd.slice(), state: step.save() });
  }
  return { mid, sd };
}

/**
 * A bar without trades on the tape: a history bar (only a footprint). The desk server's time bars
 * mark bars of back-filled tape trades as history too, but those have tape rows (last ≥ 0) and are
 * scanned like any other. A bar with no rows and no volume (an intermediate Renko brick) is empty.
 */
const tapeLess = bar => bar.last < 0 && (bar.history || bar.volume > 0);
const countedRow = (tape, i) => !(tape.flags[i] & FLAG.CANCELLED) && tape.size[i] > 0;
// Sums are kept relative to a reference tick: ticks and sizes are integers, so the sums stay exact
// integers (no drift when a rolling window drops prints) while they are below 2^53.
const result = (pv, v, p2v, ref) => { const m = pv / v; return [ref + m, Math.sqrt(Math.max(0, p2v / v - m * m))]; };
const firstCounted = tape => { for (let i = 0; i < tape.length; i++) if (countedRow(tape, i)) return i; return -1; };

function anchoredStep(tape, A, skip = null) {
  const counted = (tape, i) => countedRow(tape, i) && !(skip && skip.has(i));
  const f = firstCounted(tape), ref = f >= 0 ? tape.tick[f] : 0; let st = { pv: 0, v: 0, p2v: 0, unknown: false, next: 0 };
  return {
    save: () => ({ ...st }), restore: x => { st = { ...x }; },
    bar(bar) {
      if (A == null) return null;
      if (tapeLess(bar)) {
        // A history bar has no trade times: it counts whole if it starts at or after the anchor,
        // makes the rest unknown if it straddles the anchor, and is ignored if it ends before it.
        const end = bar.end || bar.start;
        if (bar.start >= A) { if (bar.fpMissing || (bar.volume > 0 && !bar.fp.size)) st.unknown = true; for (const [tick, r] of bar.fp) { const t = tick - ref, q = r[0] + r[1] + r[2]; st.pv += t * q; st.v += q; st.p2v += t * t * q; } }
        else if (end > A && bar.volume > 0) st.unknown = true;
      } else if (bar.last >= 0) {
        // Each tape row is consumed once, in order, whatever indices a bar claims (bars built from the
        // tape cover it contiguously; a bar without trades of its own, e.g. a Renko brick, adds nothing).
        for (let i = Math.max(st.next, bar.first < 0 ? st.next : bar.first); i <= bar.last; i++) if (tape.time[i] >= A && counted(tape, i)) { const t = tape.tick[i] - ref, q = tape.size[i]; st.pv += t * q; st.v += q; st.p2v += t * t * q; }
        st.next = Math.max(st.next, bar.last + 1);
      }
      return !st.v || st.unknown ? null : result(st.pv, st.v, st.p2v, ref);
    },
  };
}

function rollingStep(tape, kind, size, skip = null) {
  const counted = (tape, i) => countedRow(tape, i) && !(skip && skip.has(i));
  // A window [lo, hi] of tape indices, moved forward as each bar's last trade is reached.
  const first = firstCounted(tape), ref = first >= 0 ? tape.tick[first] : 0;
  let orderStarts = []; // tape indices where an aggressive order starts (counted prints only); entries at ≥ st.n are stale
  let st = { lo: 0, hi: -1, pv: 0, v: 0, p2v: 0, os: 0, n: 0, prevTime: NaN, prevSide: NaN, last: null };
  const add = i => { const t = tape.tick[i] - ref, q = tape.size[i]; st.pv += t * q; st.v += q; st.p2v += t * t * q; };
  const drop = i => { const t = tape.tick[i] - ref, q = tape.size[i]; st.pv -= t * q; st.v -= q; st.p2v -= t * t * q; };
  return {
    save: () => ({ ...st, orderStarts }),
    restore: x => { st = { ...x }; delete st.orderStarts; orderStarts = x.orderStarts; },
    bar(bar) {
      if (!(size > 0) || tapeLess(bar)) return null;
      if (bar.first < 0 || bar.last < 0) return st.last; // a bar without trades of its own (Renko brick): the value so far
      while (st.hi < bar.last) {
        const i = ++st.hi; if (!counted(tape, i)) continue;
        add(i);
        if (tape.time[i] !== st.prevTime || tape.side[i] !== st.prevSide) { orderStarts[st.n++] = i; st.prevTime = tape.time[i]; st.prevSide = tape.side[i]; }
      }
      let ok;
      if (kind === 'time') {
        const t = tape.time[bar.last];
        while (st.lo <= st.hi && (!counted(tape, st.lo) || tape.time[st.lo] <= t - size)) { if (counted(tape, st.lo)) drop(st.lo); st.lo++; }
        ok = first >= 0 && tape.time[first] <= t - size; // covered only if the desk holds trades from before the window
      } else {
        while (st.n - st.os > size) { const next = orderStarts[st.os + 1]; while (st.lo < next) { if (counted(tape, st.lo)) drop(st.lo); st.lo++; } st.os++; }
        ok = st.n - st.os === size;
      }
      st.last = ok && st.v > 0 ? result(st.pv, st.v, st.p2v, ref) : null;
      return st.last;
    },
  };
}

/**
 * Ladder (DOM) marks for one VWAP value and its envelopes: price row (nearest tick) → labels, e.g.
 * 6489.25 → ['VWAP'], 6492.00 → ['+1σ']. Rows where several fall together carry all their labels.
 * @param {{ mid: number, bands: number[], upper: (number | null)[], lower: (number | null)[] }} v
 * @param {'sd' | 'percent'} envelope @returns {Map<number, string[]>}
 */
export function ladderMarks(v, envelope) {
  const marks = new Map(), add = (x, label) => { if (x == null) return; const k = Math.round(x); let l = marks.get(k); if (!l) marks.set(k, l = []); l.push(label); };
  add(v.mid, 'VWAP');
  v.bands.forEach((b, j) => { const unit = envelope === 'percent' ? b + '%' : b + 'σ'; add(v.upper[j], '+' + unit); add(v.lower[j], '−' + unit); });
  return marks;
}

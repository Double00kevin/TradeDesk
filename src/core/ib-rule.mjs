// Initial Balance levels as Pattern Builder rule and alert inputs (F09.06; docs/DEFINITIONS.md#r3-ib-input). The window
// and the price rules are the Initial Balance study's (src/desk/ib.ts computeIb / ibWindow / ibExtensions: the same
// session rules, prints by their own time, history bars only when wholly inside, coverage from the first loaded
// observation, extensions rounded to the nearest tick with an exact half away from the IB) — tested equal to it at every
// bar end. Evaluated per bar on the data known by the bar's end: prints with time before it, bars up to it.
// Pure; shared by the browser (backtests) and the desk server (pattern and study alerts).

import { FLAG } from './tape.mjs';
import { sessionStart, rthWindow } from './session.mjs';

export const IB_RULE_VERSION = 1;
/** Outputs: name → [label, unit]. */
export const IB_OUTPUTS = { high: ['IB high', 'level'], low: ['IB low', 'level'], range: ['IB range (ticks)', 'distance'], mid: ['IB midpoint', 'level'], extUp: ['IB extension above (high + multiple × range)', 'level'], extDown: ['IB extension below (low − multiple × range)', 'level'] };
export const IB_DEFAULTS = Object.freeze({ session: 'rth', minutes: 60, multiple: 1 });
/** Problems with an `ib` part's settings (messages; [] when valid). */
export function checkIbParams(p) {
  if (p === undefined) return [];
  if (!p || typeof p !== 'object' || Array.isArray(p)) return ['Initial Balance settings must be an object'];
  const e = [];
  for (const [k, v] of Object.entries(p)) {
    if (k === 'session') { if (v !== 'rth' && v !== 'eth') e.push('session must be rth or eth'); }
    else if (k === 'minutes') { if (!Number.isInteger(v) || v < 1 || v > 240) e.push('minutes must be a whole number 1–240'); }
    else if (k === 'multiple') { if (typeof v !== 'number' || !(v > 0) || v > 10 || Math.round(v * 100) !== v * 100) e.push('multiple must be a number above 0 and at most 10 with up to two decimals'); }
    else e.push('unknown setting ' + k);
  }
  return e;
}
/** The Initial Balance window for the newest observation at atUs (µs): the study's ibWindow (src/desk/ib.ts), same rules. */
export function ibWindowAt(exchange, anchor, minutes, atUs) {
  const ms = Math.floor(atUs / 1000), len = minutes * 60e6;
  if (anchor === 'eth') { const s = sessionStart(exchange, ms) * 1000; return { startUs: s, endUs: s + len }; }
  let [open, close] = rthWindow(exchange, ms);
  if (open * 1000 > atUs) [open, close] = rthWindow(exchange, sessionStart(exchange, ms) - 1);
  const s = open * 1000; return { startUs: s, endUs: Math.min(s + len, close * 1000) };
}
/** Extension tick for a multiple (the study's ibExtensions rounding: hundredths of a tick, nearest, a half away from the IB). */
export function ibExtTick(high, low, multiple, up) {
  const range = high - low; if (!(range > 0)) return null;
  const d = Math.round(multiple * 100) * range;
  return up ? Math.floor((high * 100 + d + 50) / 100) : Math.ceil((low * 100 - d - 50) / 100);
}
const histFrom = b => b.sourceStart ?? b.start, histEnd = b => b.history ? b.end : Math.max(b.start, b.end) + 1;
/**
 * Per bar: { status: 'completed' | 'developing' | 'incomplete' | null, high, low } of the Initial Balance known at the bar's
 * end (ends[i], exclusive; null = unknown → null). tape: prints by their own time (needs lowerBound); without a tape, bars
 * wholly inside the window are used (history rule). The run's coverage starts at its first observation.
 */
export function ibStates(bars, ends, { exchange = 'CME', session = 'rth', minutes = 60, tape = null } = {}) {
  const n = bars.length, out = new Array(n).fill(null); if (!n) return out;
  const b0 = bars[0];
  let loadedFrom = b0.history ? histFrom(b0) : null;
  if (loadedFrom == null && tape && b0.first >= 0) for (let i = b0.first; i <= b0.last && i < tape.length; i++) if (!(tape.flags[i] & FLAG.CANCELLED)) { loadedFrom = tape.time[i]; break; }
  if (loadedFrom == null) loadedFrom = b0.history ? b0.start : Math.max(b0.start, b0.end); // no trade times: conservative (as the study)
  const wins = new Map();
  for (let k = 0; k < n; k++) {
    const E = ends[k]; if (E == null) continue;
    const w = ibWindowAt(exchange, session, minutes, E - 1), W0 = w.startUs, W1 = w.endUs;
    let s = wins.get(W0);
    if (!s) { s = { cursor: tape ? tape.lowerBound(W0) : 0, high: null, low: null, left: false, seen: -1 }; wins.set(W0, s); }
    // Bars up to k: history (or tape-less) bars wholly inside the window give their extremes; one spanning an edge is left out (incomplete).
    for (let j = s.seen + 1; j <= k; j++) {
      const b = bars[j]; s.seen = j;
      if (!(b.history || !tape)) continue;
      const from = b.history ? histFrom(b) : b.start, end = histEnd(b);
      if (end <= W0 || from >= W1) continue;
      if (from >= W0 && end <= W1) { if (Number.isFinite(b.high) && Number.isFinite(b.low) && (b.volume > 0 || b.trades > 0)) { s.high = s.high == null ? b.high : Math.max(s.high, b.high); s.low = s.low == null ? b.low : Math.min(s.low, b.low); } }
      else s.left = true;
    }
    // Prints inside the window known by the bar's end.
    if (tape) { const stop = Math.min(W1, E); while (s.cursor < tape.length && tape.time[s.cursor] < stop) { const i = s.cursor++; if (tape.time[i] < W0 || (tape.flags[i] & FLAG.CANCELLED)) continue; const x = tape.tick[i]; s.high = s.high == null ? x : Math.max(s.high, x); s.low = s.low == null ? x : Math.min(s.low, x); } }
    const status = loadedFrom > W0 || s.left ? 'incomplete' : E >= W1 ? 'completed' : 'developing';
    out[k] = { status, high: s.high, low: s.low, startUs: W0, endUs: W1 };
  }
  return out;
}
/** One output from a state; unknown (null) when incomplete, without prices, or developing unless provisional values are chosen. */
export function ibValue(st, f, p = {}, prov = false) {
  if (!st || st.high == null || st.low == null || st.status === 'incomplete' || (st.status === 'developing' && !prov)) return null;
  const m = p.multiple ?? IB_DEFAULTS.multiple, { high, low } = st;
  switch (f) {
    case 'high': return high; case 'low': return low; case 'range': return high - low; case 'mid': return (high + low) / 2;
    case 'extUp': return ibExtTick(high, low, m, true); case 'extDown': return ibExtTick(high, low, m, false);
  }
  return null;
}

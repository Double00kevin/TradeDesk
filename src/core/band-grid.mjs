// Band-tick helpers for chart bar sizes, the price axis and the spread pane on variable-tick instruments (F17.02 / F01;
// docs/DEFINITIONS.md#band-tick-bars). A variable-tick instrument's prices are indices of one exact engine grid (the gcd
// of its increments, server priceGrid); its tick bands are grid-index bands { lo, hi, step } (instrument.mjs gridBands).
// "N ticks" in a bar size means N BAND ticks: the tick that applies where the price is. These helpers map a grid index to
// its band-tick ordinal (band ticks from price 0) and back, so the box-size bar rules run unchanged in ordinal space and
// their prices stay exact grid indices. A fixed-tick instrument has no bands (null): every helper is the identity, so its
// bars, axis and spread never change. Not a replay-engine source (instrument.mjs is; this file only reads its helpers).

import { bandOffset, bandTicks } from './instrument.mjs';

/** Band-tick ordinal of grid index k: signed band ticks from index 0 (bands null → k). */
export const bandOrdinal = (bands, k) => bands ? bandTicks(bands, 0, k) : k;
/** Grid index of band-tick ordinal o (inverse of bandOrdinal for tradable prices; bands null → o). */
export const ordinalIndex = (bands, o) => bands ? bandOffset(bands, 0, o) : o;

/** The band containing grid index k (moves up from k), or null. */
export function bandAt(bands, k) { return bands ? bands.find(x => (x.lo == null || k >= x.lo) && (x.hi == null || k < x.hi)) ?? null : null; }

/** Nearest tradable price (grid index) of its band to a (possibly fractional) grid index; bands null → Math.round. */
export function snapToBand(bands, k) {
  if (!bands) return Math.round(k);
  const o = bandOrdinal(bands, Math.floor(k)), a = ordinalIndex(bands, o), lo = a > k ? ordinalIndex(bands, o - 1) : a, hi = ordinalIndex(bands, bandOrdinal(bands, lo) + 1);
  return k - lo <= hi - k ? lo : hi;
}

const gcd = (a, b) => { while (b) [a, b] = [b, a % b]; return Math.abs(a); };
/** Least common multiple of the bands' steps (grid units): a price step that is a multiple of it lands on every band's grid. */
export function bandStepLcm(bands) { if (!bands) return 1; let l = 1; for (const b of bands) l = l / gcd(l, b.step) * b.step; return l; }

/** Band ticks between grid indices a ≤ b … signed (b − a when fixed tick). Re-exported for the desk's callers. */
export { bandTicks };

/**
 * Spread in band ticks for a grid spread `s` starting at best bid `bid` (grid index): bandTicks(bid, bid + s). null when s
 * or bid is null. Fixed tick: s.
 */
export function bandSpread(bands, bid, s) {
  if (s == null) return null;
  if (!bands) return s;
  if (bid == null) return null;
  return bandTicks(bands, bid, bid + s);
}

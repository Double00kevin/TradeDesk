// E28 — TD GEX Heatmap, classic (docs/DEFINITIONS.md#td-gex-heatmap; TradeDesk's own definition from
// chain snapshots TradeDesk records itself — no vendor equivalence; licensed historical options data
// is not used). Time × strike tiles of the classic signed GEX proxy:
//
//   bucket [start, end) (default 5 min, epoch-aligned — New York offsets are whole hours, so the
//   buckets are also aligned to New York wall-clock time across DST); each bucket uses its LAST
//   capture received in it and ≤ the cap (replay clock / now). No capture → blank tile row, never
//   interpolated or carried forward. Tile = net GEX at the strike from that capture by computeGex
//   (±gamma × OI × multiplier × spot², +call/−put, per 1.0 underlying move), strikes from the
//   capture's own selection (so expiry rolls follow the captures); NQ/ES strikes are projected with
//   the capture's own recorded ratio. Completed buckets are final; the bucket holding the cap is
//   provisional until its end.

import { computeGex, selectChain, anchorChain } from './gex.mjs';

export const GEX_HEATMAP_VERSION = 'td_gex_heatmap_classic_v1';
export const HEATMAP_BUCKET_MS = 5 * 60e3;

/**
 * Bucket plan over [from, until]: per bucket { start, end, capturedAt (last capture time in
 * [start, end) and ≤ until, else null), final (end ≤ until) }. `times`: capture times (ms), any order.
 */
export function heatmapBuckets(times, { from, until, bucketMs = HEATMAP_BUCKET_MS } = {}) {
  if (!(bucketMs > 0) || !Number.isFinite(from) || !Number.isFinite(until) || until < from) return [];
  const sorted = times.filter(t => Number.isFinite(t) && t <= until).sort((a, b) => a - b), out = [];
  let i = 0;
  for (let start = Math.floor(from / bucketMs) * bucketMs; start <= until; start += bucketMs) {
    const end = start + bucketMs; let last = null;
    while (i < sorted.length && sorted[i] < end) { if (sorted[i] >= start) last = sorted[i]; i++; }
    out.push({ start, end, capturedAt: last, final: end <= until });
  }
  return out;
}

/**
 * Tiles of one capture: [{ strike, price, value }] (value = classic net GEX per 1.0 move, computeGex),
 * with the selection's coverage. `ratio` projects strikes (null → strikes stay in the chain's units).
 * A capture with no usable contract gives { tiles: [], error }.
 */
export function captureTiles(chain, { sel = {}, ratio = null } = {}) {
  chain = anchorChain(chain); // the same anchor price as the panel and the server levels (docs/OPTIONS.md §7)
  const picked = selectChain(chain, sel), project = (/** @type {number} */ k) => ratio > 0 ? k * ratio : k;
  const out = { capturedAt: chain.capturedAt, spot: chain.spot, ratio: ratio > 0 ? ratio : null, expiries: picked.chosen, partial: picked.coverage.partial, coverage: picked.coverage, tiles: [], error: null };
  const usable = picked.contracts.filter(c => c.gamma != null && Number.isInteger(c.openInterest));
  if (!usable.length) { out.error = 'no contract with gamma and open interest in the selection'; return out; }
  try {
    const g = computeGex(usable.map(c => ({ putCall: c.putCall, strike: c.strike, gamma: c.gamma, openInterest: c.openInterest, multiplier: c.multiplier, dte: c.dte })), chain.spot);
    out.tiles = g.strikes.map(s => ({ strike: s.strike, price: project(s.strike), value: s.net }));
  } catch (e) { out.error = String(/** @type {Error} */ (e).message || e); }
  return out;
}

/** Symmetric colour scale: ± the largest |value| among the given (visible) tiles; 0 when none. */
export function heatScale(buckets, { low = -Infinity, high = Infinity } = {}) {
  let max = 0;
  for (const b of buckets) for (const t of b.tiles || []) { const y = t.price ?? t.strike; if (y >= low && y <= high && Math.abs(t.value) > max) max = Math.abs(t.value); }
  return max;
}

// Spread in BAND ticks for the chart's spread pane on a variable-tick instrument (F17.02 / F01;
// docs/DEFINITIONS.md#band-tick-bars). A heat column's `s` is the inside spread in engine-grid units (ask − bid indices,
// server Market.spreadTicks). With variable ticks the band-tick count depends on where the spread sits, so each column's
// levels are decoded (HeatCursor) and the spread is counted from its best bid: bandTicks(bid, bid + s). Columns decoded once,
// incrementally, per column array (fine / coarse) and per band table; a fixed-tick instrument never uses this (s is already
// ticks). A column before the first keyframe of the array, or with no bid level, has no value (null — never filled in).

import { HeatCursor } from '../../core/heatmap.mjs';
import { bandSpread } from '../../core/band-grid.mjs';

type Col = { k?: number; r: number[]; s?: number | null };
export class BandSpreadCache {
  private cursor = new HeatCursor();
  private next = -1;
  private vals = new Map<number, number | null>();
  constructor(public bands: any) {}
  /** Decode columns [base, base + cols.length) not yet seen. */
  update(cols: Col[], base: number) {
    if (this.next < base || this.next > base + cols.length) { // first use, or trimmed past what was decoded: restart at the first keyframe
      this.cursor = new HeatCursor(); this.vals.clear();
      let i = 0; while (i < cols.length && !cols[i].k) i++;
      this.next = base + i;
    }
    for (let i = this.next - base; i < cols.length; i++) {
      const levels: Map<number, [number, number]> = this.cursor.apply(cols[i]);
      let bb = -Infinity; for (const [t, l] of levels) if (l[0] > 0 && t > bb) bb = t;
      this.vals.set(base + i, bandSpread(this.bands, bb === -Infinity ? null : bb, cols[i].s ?? null));
    }
    this.next = base + cols.length;
    if (this.vals.size > cols.length + 1024) for (const k of this.vals.keys()) { if (k >= base) break; this.vals.delete(k); }
  }
  /** Band-tick spread of the column at lifetime index i (null: unknown). */
  get(i: number) { return this.vals.get(i) ?? null; }
}
const caches = new WeakMap<object, BandSpreadCache>();
/** The cache for one column array and band table (a new array — snapshot, seek — or another table starts a new one). */
export function bandSpreadFor(cols: Col[], base: number, bands: any) {
  let c = caches.get(cols); if (!c || c.bands !== bands) caches.set(cols, c = new BandSpreadCache(bands));
  c.update(cols, base); return c;
}

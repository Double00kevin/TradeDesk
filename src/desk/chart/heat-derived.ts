// Heatmap-derived series shared by every window showing the same market (F12.04, F12.03, F12.05; docs/HEATMAP.md).
// One regime tracker and one liquidity-flow tracker per market store (per flow depth), fed incrementally from the
// store's coarse heat columns and rebuilt when the store is reset (snapshot, seek, replay rebind) or its columns were
// trimmed past what was applied. Several charts (and pop-out windows reading the same store) reuse one result
// instead of recomputing it each.

import type { MarketStore } from '../store';
import { RegimeTracker, regimeDisplayState } from '../../core/regime.mjs';
import { FlowTracker } from '../../core/heat-flow.mjs';
import { HEAT_PALETTES } from '../../core/heat-view.mjs';
import { sessionStart, sessionCalendar } from '../../core/session.mjs';
import { gridBands } from '../../core/instrument.mjs';
import { rgb, heatLut, type Theme } from '../theme';

type FlowEntry = { tracker: FlowTracker; key: string; out: any[] | null; at: number; side: string };
type Entry = { resets: number; bands: unknown; regime: RegimeTracker; regimeOut: any; regimeKey: string; regimeAt: number; flows: Map<number, FlowEntry> };
const cache = new WeakMap<MarketStore, Entry>();
const EVAL_MS = 1000; // re-evaluate at most once a second per market (minutes complete once a minute)
/** Columns applied per call: a full session (≈ 41,000 coarse columns) is spread over frames instead of one long task. */
export const COLUMN_BUDGET = 1000;

function entry(store: MarketStore): Entry {
  let e = cache.get(store);
  const bands = gridBands(store.inst); // a variable-tick instrument: TD Regime's near depth is ±near BAND ticks (F17.02)
  if (!e || e.resets !== store.resets || e.bands !== bands) {
    const ex = store.inst?.exchange || 'CME';
    e = { resets: store.resets, bands, regime: new RegimeTracker({ bands }, (t: number) => sessionStart(ex, t)), regimeOut: null, regimeKey: '', regimeAt: 0, flows: new Map() };
    cache.set(store, e);
  }
  return e;
}
const dataKey = (s: MarketStore) => s.heatVersion + ':' + s.tradesVersion + ':' + s.tape.length;

/** The TD Regime evaluation for this market (RegimeTracker.evaluate), refreshed at most once a second. */
export function regimeOf(store: MarketStore, now = Date.now()) {
  const e = entry(store), key = dataKey(store);
  if (e.regimeOut && !e.regime.pending && (e.regimeKey === key || now - e.regimeAt < EVAL_MS)) return e.regimeOut;
  if (!e.regime.addColumns(store.coarse, store.coarseBase, COLUMN_BUDGET)) { cache.delete(store); return regimeOf(store, now); }
  if (e.regime.pending) return { ...(e.regimeOut || { minutes: [], regime: null, provisional: null, mode: 'book', last: null, gaps: [] }), pending: true }; // still catching up: next frame continues
  e.regimeOut = e.regime.evaluate(store.tape); e.regimeKey = key; e.regimeAt = now;
  return e.regimeOut;
}

/**
 * The TD Regime display state for this market at a data clock (core regime.mjs regimeDisplayState; docs/HEATMAP.md#regime):
 * shared by the chart readout / strip, the DOM own-studies line and the acceptance hook. dataClockMs: live the wall clock, a
 * replay its data clock (dom.ts domClockUs) — never elapsed real time. Market state: the installed exchange calendar at that
 * clock with the market's own mode, as the status bar (market-state.ts marketStateOf); no calendar → 'unknown' (never closed).
 */
export function regimeDisplayOf(store: MarketStore, dataClockMs: number, r: any = regimeOf(store)) {
  const inst: any = store.inst, cal: any = sessionCalendar(), mode = (store as any).stats?.marketMode;
  const market = cal && inst?.exchange ? cal.marketState(inst.exchange, inst.root || null, dataClockMs, mode ? { mode, atMs: dataClockMs } : null) : null;
  const newest = Math.max(store.fine.length ? store.fine[store.fine.length - 1].t : -Infinity, store.coarse.length ? store.coarse[store.coarse.length - 1].t : -Infinity);
  return regimeDisplayState(r, { dataClockMs, marketState: market, ...(r.mode === 'book' && Number.isFinite(newest) ? { lastColumnMs: newest } : {}) });
}

/** Liquidity added / removed steps (FlowTracker.evaluate) on the coarse columns, for one depth and side; `pending` while still catching up. */
export function flowOf(store: MarketStore, depthTicks: number, side: string, now = Date.now()): { steps: any[]; pending: boolean } {
  const e = entry(store);
  let f = e.flows.get(depthTicks);
  if (!f) { f = { tracker: new FlowTracker({ depthTicks }), key: '', out: null, at: 0, side }; e.flows.set(depthTicks, f); }
  const key = dataKey(store);
  if (f.out && !f.tracker.pending && f.side === side && (f.key === key || now - f.at < EVAL_MS)) return { steps: f.out, pending: false };
  if (!f.tracker.addColumns(store.coarse, store.coarseBase, COLUMN_BUDGET)) { e.flows.delete(depthTicks); return flowOf(store, depthTicks, side, now); }
  if (f.tracker.pending) return { steps: f.out || [], pending: true };
  f.out = f.tracker.evaluate(store.tape, side); f.key = key; f.at = now; f.side = side;
  return { steps: f.out, pending: false };
}

/** 256-entry RGBA lookup tables for a palette: { lut } or, for the by-side palette, { bid, ask }. */
export function paletteLuts(name: string, t: Theme): { lut: Uint32Array; bid?: Uint32Array; ask?: Uint32Array } {
  const to32 = (l: Uint8ClampedArray) => { const o = new Uint32Array(256); for (let i = 0; i < 256; i++) o[i] = (l[i * 4 + 3] << 24) | (l[i * 4 + 2] << 16) | (l[i * 4 + 1] << 8) | l[i * 4]; return o; };
  const p = (HEAT_PALETTES as any)[name] || HEAT_PALETTES.theme;
  if (p.sided) { const bg = t.chartBg || '#000000'; return { lut: to32(heatLut(t)), bid: to32(ramp([bg, t.candleUp || '#13d813'])), ask: to32(ramp([bg, t.candleDown || '#e0384a'])) }; }
  return { lut: to32(p.stops ? ramp(p.stops) : heatLut(t)) };
}
/** Same interpolation and alpha ramp as theme heatLut, over arbitrary stops. */
export function ramp(stops: string[]): Uint8ClampedArray {
  const c = stops.map(s => rgb(s)), lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const x = i / 255 * (c.length - 1), k = Math.min(c.length - 2, Math.floor(x)), f = x - k, a = c[k], b = c[k + 1];
    lut[i * 4] = a[0] + (b[0] - a[0]) * f; lut[i * 4 + 1] = a[1] + (b[1] - a[1]) * f; lut[i * 4 + 2] = a[2] + (b[2] - a[2]) * f;
    lut[i * 4 + 3] = i === 0 ? 0 : Math.min(255, 70 + i * 1.2);
  }
  return lut;
}
/** CSS colour of palette level i (legend swatches). */
export function lutColor(lut: Uint32Array, i: number) { const v = lut[Math.max(0, Math.min(255, i))]; return `rgba(${v & 255},${(v >>> 8) & 255},${(v >>> 16) & 255},${((v >>> 24) & 255) / 255})`; }

export const REGIME_COLORS: Record<string, string> = { Stressed: '#e0384a', Thin: '#e0a138', Active: '#3aa0ff', Thick: '#2fbf71', Normal: '#7a7a7a', Quiet: '#4a4a6a' };
/**
 * How one TD Regime strip cell is painted (docs/HEATMAP.md#regime; round 7 review: a provisional Normal cell — grey at 0.35 —
 * was the same RGB as a warming cell, so "provisional" could not be seen for Normal). Four styles that differ for every class:
 * - current (a regime is in force at that minute): its regime colour, solid (`fill` 0.85);
 * - provisional (classified, no regime confirmed since the last restart): its class colour hollow — a faint fill (0.22) with
 *   1 px edges in the class colour (`edge` 0.9: top and bottom always, the sides when the cell is at least 4 px wide);
 * - warming: a dim neutral (`fill` textDim 0.1) with a dotted centre line (`dots` textDim 0.6), no class colour;
 * - no data: almost clear (`fill` textDim 0.06), hatched with diagonal strokes (`hatch` textDim 0.65).
 */
export type RegimeCellPaint = { style: 'current' | 'provisional' | 'warming' | 'no data'; fill: string; edge?: string; dots?: string; hatch?: string };
export function regimeCellPaint(m: { status?: string; cls?: string | null; regime?: string | null }, textDim: string): RegimeCellPaint {
  const a = (hex: string, x: number) => { const [r, g, b] = rgb(hex); return `rgba(${r},${g},${b},${x})`; };
  if (m.status === 'no data') return { style: 'no data', fill: a(textDim, 0.06), hatch: a(textDim, 0.65) };
  if (m.status === 'warming') return { style: 'warming', fill: a(textDim, 0.1), dots: a(textDim, 0.6) };
  if (m.regime) return { style: 'current', fill: a(REGIME_COLORS[m.regime] || textDim, 0.85) };
  const c = REGIME_COLORS[m.cls ?? ''] || textDim;
  return { style: 'provisional', fill: a(c, 0.22), edge: a(c, 0.9) };
}

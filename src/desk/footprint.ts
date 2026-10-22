// Footprint cells and their display settings (PROJECT F09.01–F09.03 / E02). Pure functions over a bar (and, for the size
// filter, the store tape it was built from), so they are testable and identical live and in replay.
//
// Rules (our implementation; docs/STUDIES.md#footprint):
//  * A cell is [sell aggressor (at bid), buy aggressor (at ask), no side] at a row. No-side volume is never given a side.
//  * Row of tick t for row size n: ⌊t / n⌋ × n (anchored at tick 0). Grouping never changes a price.
//  * Size filter: only prints (or aggressive orders, grouped inside the bar by core/orderflow.mjs aggressiveOrders) of at
//    least N contracts are counted; the shown and total contracts and prints (orders) are returned for disclosure. A bar
//    without trade detail (history) cannot be filtered: no cells, filter 'unavailable' — never shown unfiltered instead.
//  * Imbalances: core/orderflow.mjs imbalances on the drawn rows with the chosen comparison and zero policy.
//  * Bar POC: the desk's one rule (studies.ts finishProfile): most volume, ties → the lower row.

import type { Bar } from './bars';
import { FLAG, type Tape } from '../core/tape.mjs';
import { imbalances, aggressiveOrders } from '../core/orderflow.mjs';
import { formatVolume } from '../core/instrument.mjs';
import { finishProfile } from './studies';

export const FOOTPRINT_VERSION = 1;
export type FootprintMode = 'bidask' | 'delta' | 'volume' | 'profile' | 'deltaVolume';
export type FootprintSettings = {
  mode: FootprintMode; rowTicks: number | 'auto'; colorBy: 'delta' | 'volume' | 'none'; imbalanceRatio: number; imbalanceMin: number;
  showPoc: boolean; showImbalance: boolean; showCandle: boolean; stacked: number;
  /** Boxes (cells with numbers) or histograms (bars ∝ value) for bid × ask, delta, volume and delta + volume. */
  display: 'boxes' | 'histogram';
  /** Size filter: 0 = off; otherwise only prints / aggressive orders of at least this many contracts are counted. */
  minSize: number; filterUnit: 'print' | 'order';
  numbers: 'compact' | 'full'; zeros: 'show' | 'blank' | 'dash';
  /** Text colour, independent of the background (colorBy). */
  textBy: 'imbalance' | 'side' | 'plain';
  compare: 'diagonal' | 'horizontal'; zeroPolicy: 'minimum' | 'skip' | 'any';
  highlight: 'imbalance' | 'dominant';
  /** Colour per cell part (F09.02; absent = the theme's): bid / ask bars and delta backgrounds, POC, volume, plain text, imbalance marks. */
  colors?: FootprintColors;
};
export type FootprintColors = { bid?: string; ask?: string; poc?: string; volume?: string; text?: string; imbBid?: string; imbAsk?: string };
export const FOOTPRINT_COLOR_PARTS: [keyof FootprintColors, string][] = [['bid', 'Bid (sell aggressor) bars and negative delta'], ['ask', 'Ask (buy aggressor) bars and positive delta'], ['poc', 'Point of control'], ['volume', 'Volume bars and background'], ['text', 'Plain text'], ['imbBid', 'Sell imbalance text / marks'], ['imbAsk', 'Buy imbalance text / marks']];
/** The footprint's colours: each part the user chose, else the theme's (ranges by delta stay the theme's unless bid / ask are chosen). */
export function footprintPalette(t: Record<string, string>, c?: FootprintColors) {
  return { bid: c?.bid || t.profileSell, ask: c?.ask || t.profileBuy, poc: c?.poc || t.poc, volume: c?.volume || t.profileVolume, text: c?.text || t.text, imbBid: c?.imbBid || t.imbalanceBid, imbAsk: c?.imbAsk || t.imbalanceAsk, chosenSides: !!(c?.bid || c?.ask) };
}
export const defaultFootprintSettings = (): FootprintSettings => ({ mode: 'bidask', rowTicks: 'auto', colorBy: 'delta', imbalanceRatio: 3, imbalanceMin: 5, showPoc: true, showImbalance: true, showCandle: true, stacked: 3,
  display: 'boxes', minSize: 0, filterUnit: 'print', numbers: 'compact', zeros: 'show', textBy: 'imbalance', compare: 'diagonal', zeroPolicy: 'minimum', highlight: 'imbalance' });
const CHOICES: Record<string, readonly string[]> = { mode: ['bidask', 'delta', 'volume', 'profile', 'deltaVolume'], colorBy: ['delta', 'volume', 'none'], display: ['boxes', 'histogram'], filterUnit: ['print', 'order'],
  numbers: ['compact', 'full'], zeros: ['show', 'blank', 'dash'], textBy: ['imbalance', 'side', 'plain'], compare: ['diagonal', 'horizontal'], zeroPolicy: ['minimum', 'skip', 'any'], highlight: ['imbalance', 'dominant'] };

/** Saved footprint settings: missing fields (older charts) take the defaults silently; malformed ones are reported and replaced. */
export function readFootprintSettings(x: any): { settings: FootprintSettings; problems: string[] } {
  const s = defaultFootprintSettings(), problems: string[] = [];
  if (!x || typeof x !== 'object') return { settings: s, problems };
  for (const k of Object.keys(CHOICES)) if (x[k] !== undefined) { if (CHOICES[k].includes(x[k])) (s as any)[k] = x[k]; else problems.push('footprint: unknown ' + k + ' ' + JSON.stringify(x[k]) + ': ' + (s as any)[k] + ' used'); }
  if (x.rowTicks !== undefined) { const n = Number(x.rowTicks); if (x.rowTicks === 'auto') s.rowTicks = 'auto'; else if (Number.isInteger(n) && n >= 1 && n <= 1000) s.rowTicks = n; else problems.push('footprint: row size must be auto or a whole number 1–1000: auto used'); }
  const num = (k: 'imbalanceRatio' | 'imbalanceMin' | 'stacked' | 'minSize', lo: number, hi: number, whole: boolean, what: string) => {
    if (x[k] === undefined) return; const n = Number(x[k]);
    if (Number.isFinite(n) && n >= lo && n <= hi && (!whole || Number.isInteger(n))) s[k] = n; else problems.push('footprint: ' + what + ' must be ' + (whole ? 'a whole number ' : '') + lo + '–' + hi + ': ' + s[k] + ' used'); };
  num('imbalanceRatio', 1.1, 20, false, 'imbalance ratio'); num('imbalanceMin', 0, 1e9, false, 'imbalance minimum volume'); num('stacked', 2, 10, true, 'stacked rows'); num('minSize', 0, 1e9, true, 'size filter');
  for (const k of ['showPoc', 'showImbalance', 'showCandle'] as const) if (x[k] !== undefined) { if (typeof x[k] === 'boolean') s[k] = x[k]; else problems.push('footprint: ' + k + ' must be on or off: ' + (s[k] ? 'on' : 'off') + ' used'); }
  // Per-part colours (absent in older charts: the theme's, silently); a colour that is not #rgb / #rrggbb is reported and dropped.
  if (x.colors !== undefined && x.colors !== null && typeof x.colors === 'object') {
    const c: FootprintColors = {};
    for (const [k] of FOOTPRINT_COLOR_PARTS) { const v = x.colors[k]; if (v === undefined || v === '') continue; if (typeof v === 'string' && /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(v)) c[k] = v; else problems.push('footprint: colour of ' + k + ' must be #rgb or #rrggbb: the theme\'s used'); }
    if (Object.keys(c).length) s.colors = c;
  } else if (x.colors !== undefined && x.colors !== null) problems.push('footprint: colours must be a set of part colours: the theme\'s used');
  return { settings: s, problems };
}

export type FpRow = [number, number, number];
export type FootprintCells = {
  /** Row start tick → [sell, buy, no side] (after grouping and the size filter). */
  rows: Map<number, FpRow>;
  filter: 'off' | 'applied' | 'unavailable';
  /** Contracts in the rows and the prints (filterUnit order: orders) counted in them. */
  shown: { volume: number; units: number };
  /** The bar's volume and its prints (orders); units null when not known (a history bar's orders, or its prints under a filter). */
  total: { volume: number; units: number | null };
  /** Unfiltered: contracts the source located at a price (less than the volume on an incomplete history footprint). */
  priced: number;
};
const rowOf = (t: number, n: number) => Math.floor(t / n) * n;
const addTo = (rows: Map<number, FpRow>, key: number, size: number, side: number) => {
  let r = rows.get(key); if (!r) rows.set(key, r = [0, 0, 0]);
  if (side > 0) r[1] += size; else if (side < 0) r[0] += size; else r[2] += size;
};

/** The cells of one bar for row size n and the size filter (rules in the header). */
export function footprintCells(bar: Bar, rowTicks: number, o: { minSize?: number; unit?: 'print' | 'order'; tape?: Tape | null } = {}): FootprintCells {
  const n = Math.max(1, Math.floor(rowTicks)), rows = new Map<number, FpRow>(), min = o.minSize ?? 0;
  if (!(min > 0)) {
    let priced = 0;
    for (const [t, r] of bar.fp) { const key = rowOf(t, n); let row = rows.get(key); if (!row) rows.set(key, row = [0, 0, 0]); row[0] += r[0]; row[1] += r[1]; row[2] += r[2]; priced += r[0] + r[1] + r[2]; }
    return { rows, filter: 'off', shown: { volume: priced, units: bar.trades }, total: { volume: bar.volume, units: bar.trades }, priced };
  }
  const tape = o.tape;
  if (bar.history || bar.first < 0 || !tape) return { rows, filter: 'unavailable', shown: { volume: 0, units: 0 }, total: { volume: bar.volume, units: null }, priced: 0 };
  let shownVol = 0, shownUnits = 0, units = 0, priced = 0;
  const end = Math.min(bar.last, tape.length - 1);
  if (o.unit === 'order') {
    let from = bar.first;
    aggressiveOrders(tape, bar.first, end + 1, (_time: number, _side: number, size: number, _prints: number, _lo: number, _hi: number, _last: number, j: number) => {
      units++; priced += size;
      if (size >= min) { shownUnits++; for (let i = from; i < j; i++) if (!(tape.flags[i] & FLAG.CANCELLED)) { addTo(rows, rowOf(tape.tick[i], n), tape.size[i], tape.side[i]); shownVol += tape.size[i]; } }
      from = j;
    });
  } else {
    for (let i = bar.first; i <= end; i++) {
      if (tape.flags[i] & FLAG.CANCELLED) continue;
      const size = tape.size[i]; units++; priced += size;
      if (size >= min) { shownUnits++; shownVol += size; addTo(rows, rowOf(tape.tick[i], n), size, tape.side[i]); }
    }
  }
  return { rows, filter: 'applied', shown: { volume: shownVol, units: shownUnits }, total: { volume: bar.volume, units }, priced };
}

/** Imbalances on the drawn rows with the chosen comparison, zero policy and stacking (docs/STUDIES.md#footprint). */
export function footprintImbalances(rows: Map<number, FpRow>, s: Pick<FootprintSettings, 'imbalanceRatio' | 'imbalanceMin' | 'stacked' | 'compare' | 'zeroPolicy'>, rowTicks: number) {
  return imbalances(rows, s.imbalanceRatio, s.imbalanceMin, Math.max(1, rowTicks), s.stacked, { compare: s.compare, zero: s.zeroPolicy }) as { buy: Set<number>; sell: Set<number>; stackedBuy: [number, number][]; stackedSell: [number, number][] };
}
/** The dominant side of a cell: 1 buy, −1 sell, 0 neither (equal sides; no-side volume ignored). */
export const dominantSide = (r: FpRow) => r[1] > r[0] ? 1 : r[0] > r[1] ? -1 : 0;
/** The bar's point of control on the drawn rows (finishProfile: most volume, ties → the lower row); null without rows. */
export function footprintPoc(rows: Map<number, FpRow>): number | null {
  let total = 0; for (const r of rows.values()) total += r[0] + r[1] + r[2];
  return finishProfile(rows, total).poc;
}
/** A count in the chosen number format: compact (12.3K) or the exact whole number. */
export const formatCount = (v: number, numbers: FootprintSettings['numbers']) => numbers === 'full' ? String(v) : formatVolume(v);
/** A cell number with the zero display: 0 → "0", "" or "–"; a signed value (delta) gets "+" when above 0. */
export function cellNumber(v: number, s: Pick<FootprintSettings, 'numbers' | 'zeros'>, signed = false): string {
  if (v === 0) return s.zeros === 'blank' ? '' : s.zeros === 'dash' ? '–' : '0';
  return (signed && v > 0 ? '+' : '') + formatCount(v, s.numbers);
}
export type Span = { x: number; w: number; kind: 'volume' | 'sell' | 'buy' };
/**
 * Histogram geometry of one row as fractions of the cell width (docs/STUDIES.md#footprint "Presentation"): volume from the
 * left ∝ volume / maxVol; bid × ask from the centre, sell left and buy right ∝ side / maxSide; delta from the centre ∝ |Δ| /
 * maxDelta; delta + volume a volume bar with the delta part (∝ |Δ| / maxVol, on the same scale) over its first part.
 */
export function histogramSpans(mode: FootprintMode, r: FpRow, scale: { maxVol: number; maxSide: number; maxDelta: number }): Span[] {
  const vol = r[0] + r[1] + r[2], d = r[1] - r[0], f = (v: number, m: number) => m > 0 ? v / m : 0;
  if (mode === 'bidask') { const ws = 0.5 * f(r[0], scale.maxSide), wb = 0.5 * f(r[1], scale.maxSide); return [{ x: 0.5 - ws, w: ws, kind: 'sell' }, { x: 0.5, w: wb, kind: 'buy' }]; }
  if (mode === 'delta') { const w = 0.5 * f(Math.abs(d), scale.maxDelta); return [d >= 0 ? { x: 0.5, w, kind: 'buy' } : { x: 0.5 - w, w, kind: 'sell' }]; }
  if (mode === 'deltaVolume') return [{ x: 0, w: f(vol, scale.maxVol), kind: 'volume' }, { x: 0, w: f(Math.abs(d), scale.maxVol), kind: d >= 0 ? 'buy' : 'sell' }];
  return [{ x: 0, w: f(vol, scale.maxVol), kind: 'volume' }];
}
/** The filter disclosure of one bar ("filter ≥ 10 prints: 340 of 1210 contracts in 12 of 96 prints"), or '' when off. */
export function filterText(c: FootprintCells, s: Pick<FootprintSettings, 'minSize' | 'filterUnit' | 'numbers'>): string {
  if (c.filter === 'off') return '';
  const unit = s.filterUnit === 'order' ? 'orders' : 'prints', head = 'filter ≥ ' + s.minSize + ' ' + unit + ': ';
  if (c.filter === 'unavailable') return head + 'no trade sizes (history bar: ' + formatCount(c.total.volume, s.numbers) + ' contracts not shown)';
  return head + formatCount(c.shown.volume, s.numbers) + ' of ' + formatCount(c.total.volume, s.numbers) + ' contracts in ' + c.shown.units + ' of ' + c.total.units + ' ' + unit;
}

// Overlay Symbol (register row Overlay Chart/Symbol, F17.05; residuals-final item 6): a second instrument's prices drawn on a
// chart with the reference step's scale mappings (core/overlay.mjs, docs/REFERENCE.md#overlay-scales). Definition and
// validation example: docs/DEFINITIONS.md#overlay-symbol. Pure: the chart draws what this returns; tested without a browser.
//
// - Each chart bar's overlay value is the overlay instrument's last traded price (cancelled prints skipped) at or before the
//   bar's end: before the next bar's start, the newest bar at or before the data clock — never a later print (no future data).
//   Bars before the overlay's first known print are empty (null), never 0.
// - The anchor is the first loaded bar where both instruments have a price (its time is shown).
// - % change, indexed = 100 and mapped by ratio put the overlay on the chart's price scale by the same factor (chart price at
//   the anchor ÷ overlay price at the anchor): on a price scale the three are the same line; the readout gives each mode's own
//   numbers. Mapped by FX multiplies by the user's stated rate (pair, source and as-of required; refused otherwise). Own price
//   scale draws the overlay on its own scale (its visible high / low) with its own labels: no comparability implied.
import { overlay } from '../../core/overlay.mjs';

export const OVERLAY_MODES: [string, string][] = [['percent', '% change from the anchor'], ['indexed', 'Indexed (anchor = 100)'], ['ratio', 'Mapped by ratio at the anchor'], ['price', 'Own price scale'], ['fx', 'Mapped by an FX rate (stated)']];
export type OverlayMode = 'percent' | 'indexed' | 'ratio' | 'price' | 'fx';
export type OverlayFx = { rate: number; from: string; to: string; source: string; asOf: number };
export type OverlaySettings = { key: string; mode: OverlayMode; fx: OverlayFx | null; color: string };
const CANCELLED = 8; // FLAG.CANCELLED (core/tape.mjs)

/** Saved overlay settings, or null (none / unreadable). `key`: 'EXCHANGE:SYMBOL' of the overlay instrument. */
export function readOverlaySettings(x: any): OverlaySettings | null {
  if (!x || typeof x !== 'object' || typeof x.key !== 'string' || !/^[A-Z0-9]{1,12}:[A-Z0-9.$/\-_]{1,24}$/i.test(x.key)) return null;
  const mode = (OVERLAY_MODES.map(m => m[0]) as string[]).includes(x.mode) ? x.mode as OverlayMode : 'percent';
  const f = x.fx, fx = f && Number(f.rate) > 0 && typeof f.from === 'string' && typeof f.to === 'string' ? { rate: Number(f.rate), from: f.from.toUpperCase(), to: f.to.toUpperCase(), source: String(f.source || ''), asOf: Number(f.asOf) } : null;
  return { key: x.key.toUpperCase(), mode, fx, color: typeof x.color === 'string' && /^#[0-9a-f]{6}$/i.test(x.color) ? x.color : '#ff8a3d' };
}
/** The overlay instrument's market id on the chart's source ('rithmic|CME:NQZ6'; a replay chart: the same replay's market). */
export function overlayMarketId(chartMarketId: string | null | undefined, key: string): string | null {
  if (!chartMarketId || !key) return null; const source = chartMarketId.split('|')[0]; return source ? source + '|' + key : null;
}

type TapeLike = { length: number; time: ArrayLike<number>; tick: ArrayLike<number>; flags: ArrayLike<number> };
/** An overlay history bar (DEFINITIONS #overlay-history): its close (ticks) is known at `knownAt` (its end, µs). */
export type OverlayHistoryBar = { start: number; close: number; knownAt: number };
/**
 * The overlay's history bars from the provider's rows (bars.ts historyBars output): close known at the bar's end
 * (start + bar size, or its own end when earlier), sorted by that time.
 */
export function overlayHistory(bars: { start: number; end?: number; close: number; trades?: number; volume?: number }[], seconds: number): OverlayHistoryBar[] {
  const period = seconds * 1e6;
  return bars.filter(b => Number.isFinite(b.close) && (b.volume ?? 1) > 0).map(b => ({ start: b.start, close: b.close, knownAt: (b.end && b.end > b.start ? Math.min(b.end, b.start + period) : b.start + period) - 1 })).sort((a, b) => a.knownAt - b.knownAt);
}
/**
 * Per chart bar: the overlay's newest known price (price units) before the bar's end — the next bar's start (exclusive),
 * the newest bar's at or before `clockUs`: its last traded price (cancelled prints skipped) or, before its tape, the close of
 * its newest history bar known by then (`history`, DEFINITIONS #overlay-history). null before the first known price.
 */
export function alignCloses(bars: { start: number }[], tape: TapeLike | null, tickSize: number, clockUs: number, history: OverlayHistoryBar[] | null = null): (number | null)[] {
  const n = bars.length, out: (number | null)[] = new Array(n).fill(null); if ((!tape || !tape.length) && !history?.length || !n) return out;
  let j = 0, h = 0, lastT = -Infinity, last: number | null = null, histT = -Infinity, hist: number | null = null;
  const tl = tape?.length ?? 0, hl = history?.length ?? 0;
  for (let i = 0; i < n; i++) {
    const end = i + 1 < n ? bars[i + 1].start : clockUs + 1; // exclusive
    while (j < tl && tape!.time[j] < end && tape!.time[j] <= clockUs) { if (!(tape!.flags[j] & CANCELLED)) { last = tape!.tick[j] * tickSize; lastT = tape!.time[j]; } j++; }
    while (h < hl && history![h].knownAt < end && history![h].knownAt <= clockUs) { hist = history![h].close * tickSize; histT = history![h].knownAt; h++; }
    out[i] = last != null && lastT >= histT ? last : hist ?? last; // the newer of the two (the tape's print on a tie)
  }
  return out;
}

export type OverlayLine =
  | { ok: true; mode: OverlayMode; onPrice: boolean; values: (number | null)[]; own: { lo: number; hi: number } | null; anchor: { index: number; time: number | null; base: number; other: number } | null;
      factor: number | null; label: string; latest: { index: number; text: string } | null; notes: string[] }
  | { ok: false; reason: string };

/**
 * The overlay line on a chart: `values` per bar in the chart's price units (onPrice) or the overlay's own units (own scale,
 * with `own` its high / low over bars [a, b]). Inputs: the chart's bars (close in ticks × baseTick), the overlay's tape.
 */
export function overlayLine(bars: { start: number; close: number }[], baseTick: number, other: { tape: TapeLike | null; tickSize: number; symbol: string; currency?: string; history?: OverlayHistoryBar[] | null } | null,
  base: { symbol: string; currency?: string }, set: OverlaySettings, clockUs: number, a = 0, b = bars.length - 1, fmt: (us: number) => string = us => new Date(us / 1000).toISOString()): OverlayLine {
  if (!other) return { ok: false, reason: 'waiting for ' + set.key + ' (not received yet; a replay chart overlays only instruments of the same replay)' };
  if (other.symbol === base.symbol) return { ok: false, reason: set.key + ' is the chart\'s own instrument' };
  const baseCloses = bars.map(x => x.close * baseTick), oth = alignCloses(bars, other.tape, other.tickSize, clockUs, other.history ?? null);
  if (!oth.some(v => v != null)) return { ok: false, reason: 'no ' + other.symbol + ' trades at or before the chart\'s bars yet' };
  const insts = [{ symbol: base.symbol, currency: base.currency }, { symbol: other.symbol, currency: other.currency }], times = bars.map(x => x.start);
  const notes: string[] = [];
  if (set.mode === 'price') {
    const vis = oth.slice(Math.max(0, a), b + 1).filter((v): v is number => v != null);
    const lo = vis.length ? Math.min(...vis) : 0, hi = vis.length ? Math.max(...vis) : 1;
    const k = lastIndex(oth, b);
    return { ok: true, mode: 'price', onPrice: false, values: oth, own: { lo, hi: hi > lo ? hi : lo + other.tickSize }, anchor: null, factor: null,
      label: other.symbol + ' on its own price scale (no comparability implied)', latest: k < 0 ? null : { index: k, text: other.symbol + ' ' + +oth[k]!.toFixed(6) }, notes };
  }
  const mapped: any = overlay([baseCloses, oth], { mode: set.mode === 'fx' ? 'fx' : 'ratio', times, insts, fx: set.fx ?? undefined });
  if (!mapped.ok) return { ok: false, reason: mapped.reason };
  notes.push(...(mapped.warnings || []));
  const an = mapped.anchor, anchor = an ? { index: an.index, time: an.time, base: an.prices[0], other: an.prices[1] } : null;
  const factor = mapped.mappings?.[1]?.factor ?? null, k = lastIndex(oth, b);
  let label: string, latest: { index: number; text: string } | null = null;
  if (set.mode === 'fx') {
    const m = mapped.mappings[1];
    label = other.symbol + ' × ' + m.rate + ' (' + m.pair + ', ' + (m.source || 'source not given') + ', as of ' + fmt(m.asOf * 1000) + ') in ' + (base.currency || 'base') + ' price units';
    if (k >= 0) latest = { index: k, text: other.symbol + ' ' + +oth[k]!.toFixed(6) + ' → ' + +mapped.values[1][k].toFixed(6) };
  } else {
    const when = anchor?.time != null ? fmt(anchor.time) : '?';
    const view: any = overlay([baseCloses, oth], { mode: set.mode, times, insts });
    label = set.mode === 'ratio' ? other.symbol + ' × ' + +factor!.toPrecision(6) + ' (ratio at ' + when + ')' : other.symbol + ' ' + (set.mode === 'percent' ? '% change' : 'indexed = 100') + ' from ' + when + ', drawn on the chart\'s price scale (× ' + +factor!.toPrecision(6) + ')';
    if (k >= 0) latest = { index: k, text: set.mode === 'ratio' ? other.symbol + ' ' + +oth[k]!.toFixed(6) + ' → ' + +mapped.values[1][k].toFixed(6)
      : set.mode === 'percent' ? other.symbol + ' ' + fmtSigned(view.values[1][k]) + '% · ' + base.symbol + ' ' + (view.values[0][k] == null ? '—' : fmtSigned(view.values[0][k]) + '%')
      : other.symbol + ' ' + view.values[1][k].toFixed(2) + ' · ' + base.symbol + ' ' + (view.values[0][k] == null ? '—' : view.values[0][k].toFixed(2)) };
  }
  return { ok: true, mode: set.mode, onPrice: true, values: mapped.values[1], own: null, anchor, factor, label, latest, notes };
}
const lastIndex = (v: (number | null)[], b: number) => { for (let i = Math.min(b, v.length - 1); i >= 0; i--) if (v[i] != null) return i; return -1; };
const fmtSigned = (x: number) => (x > 0 ? '+' : '') + x.toFixed(2);

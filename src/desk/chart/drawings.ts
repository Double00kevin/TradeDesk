// Drawing geometry, measurements and the annotation file (docs/CHART.md#drawings). Everything here works in the
// instrument's units — time in µs, prices in ticks — so zooming, panning or another bar type never moves an anchor.
// The chart converts to pixels; nothing here draws.
import type { Drawing, DrawingType } from './types';
import { FLAG, type Tape } from '../../core/tape.mjs';
import type { Bar } from '../bars';
import { bandTickCount } from '../../core/reference.mjs';

export type Pt = { time: number; tick: number };
export type Inst = { key?: string; exchange: string; symbol: string; tickSize: number; priceDecimals?: number; pointValue?: number; currency?: string };

/** Points a drawing type takes (docs/CHART.md#drawings table). */
export function pointsNeeded(type: DrawingType): 1 | 2 | 3 {
  return type === 'hline' || type === 'hray' || type === 'vline' || type === 'text' ? 1 : type === 'channel' || type === 'fibext' || type === 'rr' ? 3 : 2;
}
export const DRAWING_TYPES: DrawingType[] = ['hline', 'hray', 'vline', 'trend', 'ray', 'channel', 'rect', 'fib', 'fibext', 'fan', 'text', 'measure', 'vprange', 'rr'];

export const FIB_RETRACEMENT = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1];
export const FIB_PROJECTION = [0, 0.618, 1, 1.618, 2.618];
export const FAN_RATIOS = [1 / 3, 0.5, 2 / 3, 1];

/** Fibonacci retracement: tick = A + (B − A) × r (fractional ticks kept). */
export function fibRetracement(a: Pt, b: Pt) { return FIB_RETRACEMENT.map(r => ({ ratio: r, tick: a.tick + (b.tick - a.tick) * r })); }
/** Fibonacci projection: tick = C + (B − A) × r. */
export function fibProjection(a: Pt, b: Pt, c: Pt) { return FIB_PROJECTION.map(r => ({ ratio: r, tick: c.tick + (b.tick - a.tick) * r })); }
/** The tick of line A–B at a time (linear in time; A and B at the same time: A's tick). */
export function lineTickAt(a: Pt, b: Pt, time: number) { return b.time === a.time ? a.tick : a.tick + (b.tick - a.tick) * (time - a.time) / (b.time - a.time); }
/** Parallel channel: the line A–B moved by C's offset from it at C's time. */
export function channelLine(a: Pt, b: Pt, c: Pt): [Pt, Pt] { const off = c.tick - lineTickAt(a, b, c.time); return [{ time: a.time, tick: a.tick + off }, { time: b.time, tick: b.tick + off }]; }
/** Price fan: from A through (B's time, A + (B − A) × r) for r = 1/3, 1/2, 2/3, 1. */
export function fanRays(a: Pt, b: Pt) { return FAN_RATIOS.map(r => ({ ratio: r, to: { time: b.time, tick: a.tick + (b.tick - a.tick) * r } })); }

export type RewardRisk = { side: 'long' | 'short'; riskTicks: number; rewardTicks: number; ratio: number; risk: number; reward: number; riskValue: number | null; rewardValue: number | null } | { error: string };
/**
 * Reward / risk from entry, stop and target (docs/CHART.md#drawings): long when target > entry, short when target < entry;
 * the stop must be on the other side. Price amounts are × tick size, currency per contract × point value.
 */
export function rewardRisk(entry: number, stop: number, target: number, inst: Inst): RewardRisk {
  if (target === entry) return { error: 'target equals entry' };
  const side = target > entry ? 'long' : 'short';
  if (side === 'long' ? stop >= entry : stop <= entry) return { error: 'the stop must be ' + (side === 'long' ? 'below' : 'above') + ' the entry for a ' + side };
  // Amounts and the ratio from the price distance (engine grid units × tick size); the tick counts are band ticks (F17.02:
  // variable tick tables count each band's own ticks; one band: the same numbers).
  const riskGrid = Math.abs(entry - stop), rewardGrid = Math.abs(target - entry), per = inst.pointValue ? inst.tickSize * inst.pointValue : null;
  const riskTicks = Math.abs(bandTickCount(inst, stop, entry) ?? riskGrid), rewardTicks = Math.abs(bandTickCount(inst, entry, target) ?? rewardGrid);
  return { side, riskTicks, rewardTicks, ratio: rewardGrid / riskGrid, risk: riskGrid * inst.tickSize, reward: rewardGrid * inst.tickSize, riskValue: per === null ? null : riskGrid * per, rewardValue: per === null ? null : rewardGrid * per };
}
export type FirstTouch = { first: 'target' | 'stop' | 'neither' | 'both-in-bar'; time: number | null; exact: boolean };
/**
 * Which of target or stop traded first after `fromUs` (docs/CHART.md#drawings): exact prints from the tape where it covers
 * the time; earlier, minute-history bars per bar (a bar reaching both is "both-in-bar", order unknown). Cancelled prints
 * do not count.
 */
export function firstTouch(side: 'long' | 'short', stop: number, target: number, fromUs: number, tape: Tape | null, bars: Bar[]): FirstTouch {
  const hitT = (tick: number) => side === 'long' ? tick >= target : tick <= target, hitS = (tick: number) => side === 'long' ? tick <= stop : tick >= stop;
  const tapeFrom = tape && tape.length ? tape.time[0] : Infinity;
  for (const b of bars) {
    if (!b.history || b.start < fromUs || b.start >= tapeFrom) continue; // history bars after the entry, before the tape
    const t = hitT(b.high) || hitT(b.low), s = hitS(b.low) || hitS(b.high);
    if (t && s) return { first: 'both-in-bar', time: b.start, exact: false };
    if (t || s) return { first: t ? 'target' : 'stop', time: b.start, exact: false };
  }
  if (tape) for (let i = 0; i < tape.length; i++) {
    if (tape.time[i] < fromUs || (tape.flags[i] & FLAG.CANCELLED)) continue;
    const k = tape.tick[i];
    if (hitT(k)) return { first: 'target', time: tape.time[i], exact: true };
    if (hitS(k)) return { first: 'stop', time: tape.time[i], exact: true };
  }
  return { first: 'neither', time: null, exact: true };
}

export type BoxProfile = { rows: Map<number, [number, number, number]>; total: number; poc: number | null; history: boolean };
/**
 * Volume profile of a time/price box (docs/CHART.md#drawings): trades with time in [t0, t1) and tick in [lo, hi] from the
 * tape; minute-history bars inside [t0, t1) before the tape add their minute profiles (history: true). POC: the largest
 * row, ties to the lower price.
 */
export function boxProfile(a: Pt, b: Pt, tape: Tape | null, bars: Bar[]): BoxProfile {
  const t0 = Math.min(a.time, b.time), t1 = Math.max(a.time, b.time), lo = Math.ceil(Math.min(a.tick, b.tick) - 1e-9), hi = Math.floor(Math.max(a.tick, b.tick) + 1e-9);
  const rows = new Map<number, [number, number, number]>(); let total = 0, history = false;
  const put = (tick: number, sell: number, buy: number, none: number) => { if (tick < lo || tick > hi) return; let r = rows.get(tick); if (!r) rows.set(tick, r = [0, 0, 0]); r[0] += sell; r[1] += buy; r[2] += none; total += sell + buy + none; };
  const tapeFrom = tape && tape.length ? tape.time[0] : Infinity;
  for (const bar of bars) if (bar.history && bar.start >= t0 && bar.start < t1 && bar.start < tapeFrom) { history = true; for (const [t, r] of bar.fp) put(t, r[0], r[1], r[2]); }
  if (tape) for (let i = 0; i < tape.length; i++) {
    const tm = tape.time[i]; if (tm < t0 || tm >= t1 || (tape.flags[i] & FLAG.CANCELLED)) continue;
    const s = tape.side[i], z = tape.size[i]; put(tape.tick[i], s < 0 ? z : 0, s > 0 ? z : 0, s === 0 ? z : 0);
  }
  let poc: number | null = null, max = -1;
  for (const [t, r] of [...rows].sort((x, y) => x[0] - y[0])) { const v = r[0] + r[1] + r[2]; if (v > max) { max = v; poc = t; } }
  return { rows, total, poc, history };
}

// ---- copy between charts and the annotation file (F07.03) ----------------------------------------------------------------

export const ANNOTATION_FORMAT = 'tradedesk-annotations', ANNOTATION_VERSION = 1;
export const instKey = (i: Inst) => i.key || i.exchange + ':' + i.symbol;
const price = (tick: number, inst: Inst) => Number((tick * inst.tickSize).toFixed((inst.priceDecimals ?? 2) + 4));

/** The annotation file (JSON text) of these drawings on this instrument. */
export function exportAnnotations(drawings: Drawing[], inst: Inst, now = Date.now()): string {
  return JSON.stringify({ format: ANNOTATION_FORMAT, version: ANNOTATION_VERSION, exportedAt: new Date(now).toISOString(),
    instrument: { key: instKey(inst), exchange: inst.exchange, symbol: inst.symbol, tickSize: inst.tickSize, priceDecimals: inst.priceDecimals ?? 2 },
    drawings: drawings.map(d => ({ ...d, prices: d.points.map(p => price(p.tick, inst)) })) }, null, 1);
}
export type Placed = { drawings: Drawing[]; problems: string[]; transformed: boolean };
/**
 * Drawings from one instrument placed on another (docs/CHART.md#drawings "Copy between charts"): the same instrument as
 * they are (new ids); another instrument only with keepPrices, each tick = price ÷ the target's tick size, refused unless
 * every price is exactly on the target's tick grid.
 */
export function placeDrawings(list: Drawing[], from: Inst, to: Inst, keepPrices: boolean, newId: () => string): Placed {
  const fresh = (d: Drawing, points: Pt[]): Drawing => ({ ...d, id: newId(), points, locked: d.locked });
  if (instKey(from) === instKey(to)) {
    if (from.tickSize !== to.tickSize) return { drawings: [], problems: ['tick size differs for the same instrument (' + from.tickSize + ' vs ' + to.tickSize + '): refused'], transformed: false };
    return { drawings: list.map(d => fresh(d, d.points.map(p => ({ ...p })))), problems: [], transformed: false };
  }
  if (!keepPrices) return { drawings: [], problems: ['drawings of ' + instKey(from) + ' cannot go on ' + instKey(to) + ' as they are: choose "keep prices" to place them at the same prices (no roll adjustment)'], transformed: false };
  const out: Drawing[] = [];
  for (const d of list) {
    const pts: Pt[] = [];
    for (const p of d.points) {
      const t = p.tick * from.tickSize / to.tickSize, r = Math.round(t);
      if (Math.abs(t - r) > 1e-6) return { drawings: [], problems: ['price ' + price(p.tick, from) + ' is not on ' + instKey(to) + '\'s tick grid (' + to.tickSize + '): refused'], transformed: false };
      pts.push({ time: p.time, tick: r });
    }
    out.push(fresh(d, pts));
  }
  return { drawings: out, problems: [], transformed: true };
}

const NUM = (v: any) => typeof v === 'number' && Number.isFinite(v);
/** One drawing record as this build reads it, or a reason it is refused. */
export function readDrawing(x: any): { drawing: Drawing } | { error: string } {
  if (!x || typeof x !== 'object') return { error: 'not an object' };
  if (!DRAWING_TYPES.includes(x.type)) return { error: 'unknown drawing type "' + String(x.type) + '"' };
  if (!Array.isArray(x.points) || x.points.length !== pointsNeeded(x.type) || !x.points.every((p: any) => p && NUM(p.time) && NUM(p.tick))) return { error: x.type + ': needs ' + pointsNeeded(x.type) + ' points with numeric time and tick' };
  const d: Drawing = { id: typeof x.id === 'string' && x.id ? x.id : '', type: x.type, points: x.points.map((p: any) => ({ time: p.time, tick: p.tick })),
    color: typeof x.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(x.color) ? x.color : '#3ec3ff', width: NUM(x.width) ? Math.max(0.5, Math.min(6, x.width)) : 1.5, dash: NUM(x.dash) ? Math.max(0, Math.min(8, x.dash)) : 0 };
  if (typeof x.text === 'string' && x.text) d.text = x.text.slice(0, 500);
  if (x.extend === true) d.extend = true; if (x.locked === true) d.locked = true;
  if (NUM(x.fill)) d.fill = Math.max(0, Math.min(1, x.fill)); if (NUM(x.textSize)) d.textSize = Math.max(8, Math.min(48, x.textSize));
  if (typeof x.style === 'string') d.style = x.style.slice(0, 60);
  return { drawing: d };
}
export type ParsedAnnotations = { instrument: Inst; drawings: Drawing[]; problems: string[]; version: number };
/**
 * Read an annotation file (docs/CHART.md#drawings). Refuses another format or a newer version; every drawing is validated —
 * a refused one is reported with its position and reason, never dropped silently. Older versions are migrated and each
 * drawing keeps its original record as `origin`.
 */
export function parseAnnotations(text: string): ParsedAnnotations | { error: string } {
  let j: any; try { j = JSON.parse(text); } catch { return { error: 'not a JSON file' }; }
  if (!j || j.format !== ANNOTATION_FORMAT) return { error: 'not a TradeDesk annotation file' };
  if (!Number.isInteger(j.version) || j.version < 1) return { error: 'unknown file version' };
  if (j.version > ANNOTATION_VERSION) return { error: 'file version ' + j.version + ' is newer than this desk reads (' + ANNOTATION_VERSION + ')' };
  const i = j.instrument;
  if (!i || typeof i.exchange !== 'string' || typeof i.symbol !== 'string' || !(NUM(i.tickSize) && i.tickSize > 0)) return { error: 'the file names no usable instrument' };
  const inst: Inst = { key: i.exchange + ':' + i.symbol, exchange: i.exchange, symbol: i.symbol, tickSize: i.tickSize, priceDecimals: NUM(i.priceDecimals) ? i.priceDecimals : 2 };
  const out: Drawing[] = [], problems: string[] = [];
  (Array.isArray(j.drawings) ? j.drawings : []).forEach((x: any, k: number) => {
    const r = readDrawing(x);
    if ('error' in r) problems.push('drawing ' + (k + 1) + ': ' + r.error);
    else { // the stored prices win over the ticks when both are present and disagree: the file's own instrument units
      const pr = Array.isArray(x.prices) && x.prices.length === r.drawing.points.length && x.prices.every(NUM) ? x.prices as number[] : null;
      if (pr) r.drawing.points = r.drawing.points.map((p, n) => ({ time: p.time, tick: Math.abs(pr[n] / inst.tickSize - p.tick) < 1e-6 ? p.tick : pr[n] / inst.tickSize }));
      out.push(r.drawing);
    }
  });
  return { instrument: inst, drawings: out, problems, version: j.version };
}

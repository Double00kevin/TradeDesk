// Analytical pattern scanner: finds bars matching a set of order-flow conditions and
// measures what price did afterwards. No orders, fills, slippage or commissions are
// modelled — results describe forward price movement only.

import type { Bar } from './bars';
import { vwap, imbalances, unfinished } from './studies';
import { evaluateRule, ruleHits, validateRule, withParam, describeNode, tapeInputs, normalizeCosts } from '../core/pattern.mjs';
import { clockZone, wallClock } from '../core/clock.mjs';
import { FLAG } from '../core/tape.mjs';
import { OrderMirror } from '../core/orderfeed.mjs';

export type Condition =
  | { type: 'delta'; op: '>=' | '<='; value: number }
  | { type: 'deltaPct'; op: '>=' | '<='; value: number }
  | { type: 'volume'; op: '>=' | '<='; value: number }
  | { type: 'vwap'; where: 'above' | 'below' }
  | { type: 'stacked'; side: 'buy' | 'sell'; rows: number; ratio: number; minVolume: number }
  | { type: 'unfinished'; where: 'high' | 'low' }
  | { type: 'breakout'; where: 'high' | 'low' }
  | { type: 'closePos'; op: '>=' | '<='; value: number } // close location in bar range 0..1
  | { type: 'signal'; kind: 'iceberg' | 'sweep' | 'absorption' | 'any'; minSize: number };

export type Scan = { conditions: Condition[]; direction: 1 | -1; horizon: number; minGap: number };
export type Hit = { index: number; time: number; entry: number; exit: number; ret: number; mfe: number; mae: number };
export type ScanResult = { hits: Hit[]; count: number; wins: number; winRate: number; avg: number; median: number; avgMfe: number; avgMae: number; total: number; equity: number[]; profitFactor: number };

export function describe(c: Condition) {
  switch (c.type) {
    case 'delta': return `bar delta ${c.op} ${c.value}`;
    case 'deltaPct': return `delta % ${c.op} ${c.value}`;
    case 'volume': return `volume ${c.op} ${c.value}`;
    case 'vwap': return `close ${c.where} VWAP`;
    case 'stacked': return `${c.rows}+ stacked ${c.side} imbalances (${c.ratio}:1, min ${c.minVolume})`;
    case 'unfinished': return `unfinished auction at ${c.where}`;
    case 'breakout': return c.where === 'high' ? 'close above previous high' : 'close below previous low';
    case 'closePos': return `close in ${c.op === '>=' ? 'top' : 'bottom'} ${Math.round((c.op === '>=' ? 1 - c.value : c.value) * 100)}% of range`;
    case 'signal': return `${c.kind === 'any' ? 'any signal' : c.kind}${c.minSize ? ' ≥ ' + c.minSize : ''} in bar`;
  }
}

/**
 * Evaluate on completed bars (the last bar is still forming: never a signal or exit bar).
 * Entry = signal bar close; exit = close `horizon` bars later (horizon ≥ 1). Returns in ticks, signed by
 * direction. MFE/MAE use highs/lows of the following bars. `minGap` bars must separate hits.
 */
export function scan(bars: Bar[], spec: Scan, sessionOf: (start: number) => number, signals: { time: number; kind: string; size: number }[] = []): ScanResult {
  const needsVwap = spec.conditions.some(c => c.type === 'vwap');
  const vw = needsVwap ? vwap(bars, sessionOf, []).mid : [];
  const sig = signals.slice().sort((a, b) => a.time - b.time);
  const hits: Hit[] = []; let last = -Infinity;
  const lastComplete = bars.length - 2; // bars[length-1] is still forming
  for (let i = 0; i + spec.horizon <= lastComplete; i++) {
    if (i - last < spec.minGap) continue;
    const bar = bars[i]; if (!bar.trades && !bar.history) continue;
    if (!spec.conditions.every(c => match(c, bars, i, vw, sig))) continue;
    const j = i + spec.horizon;
    let hi = -Infinity, lo = Infinity; for (let k = i + 1; k <= j; k++) { if (bars[k].high > hi) hi = bars[k].high; if (bars[k].low < lo) lo = bars[k].low; }
    const entry = bar.close, exit = bars[j].close, d = spec.direction;
    const ret = (exit - entry) * d, mfe = spec.horizon ? Math.max(0, (d > 0 ? hi - entry : entry - lo)) : 0, mae = spec.horizon ? Math.max(0, (d > 0 ? entry - lo : hi - entry)) : 0;
    hits.push({ index: i, time: bar.start, entry, exit, ret, mfe, mae }); last = i;
  }
  return stats(hits);
}

/** Summary statistics of forward returns (ticks) for a list of hits. */
export function stats(hits: Hit[]): ScanResult {
  const rets = hits.map(h => h.ret), wins = rets.filter(r => r > 0).length;
  const sorted = rets.slice().sort((a, b) => a - b), total = rets.reduce((a, b) => a + b, 0);
  const gain = rets.filter(r => r > 0).reduce((a, b) => a + b, 0), loss = -rets.filter(r => r < 0).reduce((a, b) => a + b, 0);
  let run = 0; const equity = rets.map(r => (run += r));
  const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
  return { hits, count: hits.length, wins, winRate: hits.length ? wins / hits.length : 0, avg: mean(rets), median: sorted.length ? (sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2) : 0,
    avgMfe: mean(hits.map(h => h.mfe)), avgMae: mean(hits.map(h => h.mae)), total, equity, profitFactor: loss ? gain / loss : gain ? Infinity : 0 };
}

function cmp(op: '>=' | '<=', a: number, b: number) { return op === '>=' ? a >= b : a <= b; }
function match(c: Condition, bars: Bar[], i: number, vw: (number | null)[], sig: { time: number; kind: string; size: number }[]) {
  const bar = bars[i];
  switch (c.type) {
    case 'delta': return cmp(c.op, bar.delta, c.value);
    case 'deltaPct': return bar.volume > 0 && cmp(c.op, bar.delta / bar.volume * 100, c.value);
    case 'volume': return cmp(c.op, bar.volume, c.value);
    case 'vwap': { const v = vw[i]; return v != null && (c.where === 'above' ? bar.close > v : bar.close < v); }
    case 'stacked': { if (!bar.fp.size) return false; const imb = imbalances(bar.fp, c.ratio, c.minVolume, 1, c.rows); return (c.side === 'buy' ? imb.stackedBuy : imb.stackedSell).length > 0; }
    case 'unfinished': { if (!bar.fp.size) return false; const u = unfinished(bar); return c.where === 'high' ? u.high : u.low; }
    case 'breakout': { const prev = bars[i - 1]; return Boolean(prev) && (c.where === 'high' ? bar.close > prev.high : bar.close < prev.low); }
    case 'closePos': { const range = bar.high - bar.low; return range > 0 && cmp(c.op, (bar.close - bar.low) / range, c.value); }
    case 'signal': {
      const end = bars[i + 1]?.start ?? Infinity;
      let lo = 0, hi = sig.length; while (lo < hi) { const m = (lo + hi) >> 1; if (sig[m].time < bar.start) lo = m + 1; else hi = m; }
      for (let k = lo; k < sig.length && sig[k].time < end; k++) if ((c.kind === 'any' || sig[k].kind === c.kind) && sig[k].size >= c.minSize) return true;
      return false;
    }
  }
}

// ---- Pattern Builder rules (src/core/pattern.mjs) -------------------------------------------------

export type RuleRun = {
  all: ScanResult; inSample: ScanResult | null; outSample: ScanResult | null; splitUs: number | null;
  bars: number; evaluated: number; warmup: number; unavailable: number; flags: string[];
  /** Matching bars left out of every statistic because their exit bar (`horizon` bars later) is not complete yet. */
  exitPending: number;
  /** Held-out split by sessions (docs/PATTERN.md#heldout): first ⌊0.7 N⌋ sessions vs the rest; null with fewer than 2 sessions. */
  heldOut?: HeldOut | null;
  /** The same hits as hypothetical orders under `opts.costs` (docs/BACKTEST.md); null when the run had no cost settings. */
  costed?: CostedRun | null;
};
export type RuleRunOptions = { direction: 1 | -1; horizon: number; minGap: number; splitUs?: number | null; oosSeenAt?: number | null; editedAt?: number | null;
  /** Simulated-cost settings (rule.costs, defaults filled in). Absent: no costed result. */
  costs?: Costs | null;
  /** Currency per tick per contract/share (tick size × point value); null/absent when the point value is unknown. */
  tickValue?: number | null };
/** periodUs: time bars' length (their intervals end at start + period); otherwise a bar ends where the next one starts. */
type Ctx = { sessionOf: (startUs: number) => number; toTick?: (price: number) => number; tickSize?: number; signals?: { time: number; at?: number; kind: string; size: number; side?: number; hist?: [number, number][]; histGap?: [number, number]; detail?: any }[]; resolveRule?: (id: string) => any; periodUs?: number;
  /** The trade tape (tape-input studies: VWAP rolling/anchored) and the exchange (anchor time zone). */
  tape?: FrozenTape | null; exchange?: string | null;
  /** Step 7b inputs (docs/PATTERN.md): MBO book present, heat columns, option series, exchange calendar and instrument root, and why one is missing. */
  mbo?: boolean; mboReason?: string; heat?: { columns: any[]; base: number } | null; heatReason?: string; optionSeries?: any; optionReason?: string; calendar?: any; root?: string | null;
  /** Residuals batch (docs/DEFINITIONS.md#residuals-pattern2): the market the 11a flow studies read (the panel hands its store; captureRun freezes the parts a rule reads). */
  market?: any;
  /** The heat columns come from the desk engine, which records on each column whether MBO was in use (R6: MBO availability by time). */
  mboByTime?: boolean;
  /** Deep Delta "Order" (DEFINITIONS B1): the per-order MBO feed (an OrderMirror; captureRun takes its own copy) and why it is missing. */
  orders?: any; ordersReason?: string };
/** A copy of a tape's rows (what tape-input studies read). */
export type FrozenTape = { length: number; time: Float64Array; tick: Int32Array; size: Int32Array; side: Int8Array; flags: Uint8Array; lowerBound(t: number): number;
  /** Late prints' source times and corrected rows' first observations (row index → …), copied for the rows kept (flow studies read them). */
  lateSource: Map<number, number>; originals: Map<number, any> };
/** An independent copy of a tape's first `length` rows (with the Tape's lowerBound: first row with time ≥ t). */
export function freezeTape(t: { length: number; time: Float64Array; tick: Int32Array; size: Int32Array; side: Int8Array; flags: Uint8Array; lateSource?: Map<number, number>; originals?: Map<number, any> }): FrozenTape {
  const n = t.length, time = t.time.slice(0, n), keep = <V>(m?: Map<number, V>) => new Map([...(m || [])].filter(([i]) => i < n).map(([i, v]) => [i, Array.isArray(v) ? [...v] as any : v]));
  return { length: n, time, tick: t.tick.slice(0, n), size: t.size.slice(0, n), side: t.side.slice(0, n), flags: t.flags.slice(0, n), lateSource: keep(t.lateSource), originals: keep(t.originals),
    lowerBound(x: number) { let lo = 0, hi = n; while (lo < hi) { const m = (lo + hi) >> 1; if (time[m] < x) lo = m + 1; else hi = m; } return lo; } };
}
export const HELD_OUT_RULE = 'sessions in order: the first max(1, floor(0.7 × N)) in-sample, the rest held out (N ≥ 2)';
export type HeldOut = { sessions: number; inSessions: number; fromUs: number; inSample: ScanResult; outSample: ScanResult; costedIn: CostedSummary | null; costedOut: CostedSummary | null };
/**
 * Held-out split by sessions (docs/PATTERN.md#heldout; DEFINITIONS F15.04): the complete bars' sessions in order; with N ≥ 2,
 * the first max(1, ⌊0.7 N⌋) are in-sample and the rest held out. Returns the in/out session index of each bar, or null.
 */
export function heldOutSplit(complete: Bar[], sessionOf: (startUs: number) => unknown): { sessions: number; inSessions: number; fromUs: number; isOut: (barIndex: number) => boolean } | null {
  const keys: unknown[] = [], first: number[] = [], of = new Array(complete.length);
  complete.forEach((b, i) => { const k = sessionOf(b.start); if (!keys.length || keys[keys.length - 1] !== k) { keys.push(k); first.push(b.start); } of[i] = keys.length - 1; });
  const N = keys.length; if (N < 2) return null;
  const inN = Math.max(1, Math.floor(0.7 * N));
  return { sessions: N, inSessions: inN, fromUs: first[inN], isOut: (i: number) => of[i] >= inN };
}

/**
 * Run a rule over bars (the last bar is still forming and is never evaluated). A hit enters at
 * the signal bar's close and exits at the close `horizon` bars later; hits whose exit bar is not
 * complete yet are left out (counted in `exitPending` and stated in `flags`). With `splitUs`,
 * hits entering before it are in-sample and the rest out-of-sample. `flags` explain what limits the result (data gaps, small samples, hindsight).
 */
export function runRule(rule: any, bars: Bar[], ctx: Ctx, o: RuleRunOptions): RuleRun {
  const complete = bars.slice(0, Math.max(0, bars.length - 1));
  const signals = (ctx.signals || []).slice().sort((a, b) => a.time - b.time);
  // Every complete bar has a known end: start + period for time bars, else the next bar's start (the forming bar is never evaluated).
  const barEnds = ctx.periodUs ? undefined : bars.slice(1, complete.length + 1).map(b => b.start);
  const { values, warmup, deepDelta: dd, notes } = evaluateRule(rule, complete, { ...ctx, signals, barEnds }) as { values: (boolean | null)[]; warmup: number; deepDelta?: { noDetail: number[]; unknownSide: number[] }; notes?: string[] };
  const hitIdx = ruleHits(rule, values, Math.max(1, o.minGap));
  const lastComplete = complete.length - 1, d = o.direction, hits: Hit[] = [];
  let exitPending = 0;
  for (const i of hitIdx) {
    const j = i + o.horizon; if (j > lastComplete) { exitPending++; continue; }
    const bar = complete[i];
    let hi = -Infinity, lo = Infinity; for (let k = i + 1; k <= j; k++) { if (complete[k].high > hi) hi = complete[k].high; if (complete[k].low < lo) lo = complete[k].low; }
    const entry = bar.close, exit = complete[j].close, ret = (exit - entry) * d;
    hits.push({ index: i, time: bar.start, entry, exit, ret, mfe: Math.max(0, d > 0 ? hi - entry : entry - lo), mae: Math.max(0, d > 0 ? entry - lo : hi - entry) });
  }
  const split = o.splitUs ?? null;
  const inS = split == null ? null : stats(hits.filter(h => h.time < split)), outS = split == null ? null : stats(hits.filter(h => h.time >= split));
  const check = validateRule(rule, ctx.resolveRule);
  const flags: string[] = [];
  const unavailable = values.filter((v, i) => v === null && i >= warmup).length;
  if (warmup) flags.push('First ' + Math.min(warmup, complete.length) + ' bar(s) are warm-up for the rule\'s inputs and are not evaluated.');
  if (exitPending) flags.push(exitPending + ' matching bar(s) left out: the exit bar (' + o.horizon + ' bar(s) later) is not complete yet. Statistics count only hits with a completed exit bar.');
  const noAgg = complete.filter(b => b.noAggressor).length, noFp = complete.filter(b => b.fpMissing || (b.volume > 0 && !b.fp.size)).length;
  if (check.needs.has('aggressor') && noAgg) flags.push(noAgg + ' history bar(s) have no aggressor sides: delta/buy/sell inputs are unavailable there (not zero).');
  if (check.needs.has('footprint') && noFp) flags.push(noFp + ' history bar(s) have no or an incomplete footprint: footprint/VWAP/imbalance inputs are unavailable there.');
  const noTape = complete.filter(b => b.last < 0 && (b.history || b.volume > 0)).length;
  const reads = tapeInputs(rule, ctx.resolveRule);
  if (reads.tapeStudy && (noTape || !ctx.tape)) flags.push((ctx.tape ? noTape + ' history bar(s) have' : 'This run has') + ' no trade tape: rolling/anchored VWAP inputs are unavailable there (not zero).');
  // Deep Delta (the chart/DOM calculation): bars without trade detail are unavailable, never zero; unknown-side executions are counted apart.
  if (reads.deepDelta && dd) {
    if (!ctx.tape) flags.push('This run has no trade tape: Deep Delta inputs are unavailable on every bar (not zero).');
    else if (dd.noDetail.length) flags.push(dd.noDetail.length + ' bar(s) have no trade-by-trade detail for a Deep Delta input (history bars; classic volume uses the source\'s buy/sell volume where given, without the running high/low): unavailable there, not zero.');
    if (dd.unknownSide.length) flags.push(dd.unknownSide.length + ' bar(s) hold executions of unknown aggressor side in a Deep Delta input: they are counted in its "unknown side" output, never in its delta, buy or sell.');
  }
  for (const note of notes || []) flags.push(/^unavailable/.test(note) ? 'An input is ' + note + ': it is unknown on every bar (not zero).' : note);
  if (unavailable) flags.push(unavailable + ' bar(s) after warm-up could not be evaluated (an input was unavailable).');
  const corrected = complete.filter(b => b.corrected > 0).length, uncertain = complete.filter(b => b.uncertain).length, late = complete.filter(b => b.late > 0).length;
  if (corrected) flags.push(corrected + ' bar(s) contain trades cancelled or corrected by the source; values use the corrections known when the bars were built (a correction received later revises a bar after it completed).');
  if (uncertain) flags.push(uncertain + ' bar(s) contain a trade whose correction could not be applied: the rule is unknown from each such bar to the end of its session.');
  if (late) flags.push(late + ' bar(s) contain late prints (source time earlier than the previous print); a late print is placed at the previous print\'s time — usually the bar open when it arrived, not necessarily.');
  if (split != null) {
    if ((outS?.count ?? 0) < 30) flags.push('Out-of-sample has ' + (outS?.count ?? 0) + ' hit(s): fewer than 30, so its statistics are not reliable.');
    if ((inS?.count ?? 0) < 30) flags.push('In-sample has ' + (inS?.count ?? 0) + ' hit(s): fewer than 30.');
    if (o.oosSeenAt != null && o.editedAt != null && o.editedAt > o.oosSeenAt) flags.push('The rule was edited after its out-of-sample results were shown: the out-of-sample period is no longer independent (hindsight).');
  }
  if (rule.trigger !== 'edge') flags.push('Trigger: every matching bar (with the minimum gap); overlapping hits share price paths.');
  // Each complete bar's end (exclusive): start + period for time bars, else the next bar's start (the forming bar's for the last).
  const ends = complete.map((b, k) => ctx.periodUs ? b.start + ctx.periodUs : bars[k + 1].start);
  const costed = o.costs ? simulateCosts(complete, hits, o, normalizeCosts(o.costs) as Costs, o.tickValue ?? null, ctx.sessionOf, { tape: ctx.tape ?? null, ends }) : null;
  // Held-out split by sessions (always computed beside the optional date split).
  const ho = heldOutSplit(complete, ctx.sessionOf);
  let heldOut: HeldOut | null = null;
  if (ho) {
    const outH = hits.filter(h => ho.isOut(h.index)), inH = hits.filter(h => !ho.isOut(h.index));
    heldOut = { sessions: ho.sessions, inSessions: ho.inSessions, fromUs: ho.fromUs, inSample: stats(inH), outSample: stats(outH),
      costedIn: costed ? costedSummary(costed.hits.filter(c => !ho.isOut(c.index)), costed.tickValue) : null, costedOut: costed ? costedSummary(costed.hits.filter(c => ho.isOut(c.index)), costed.tickValue) : null };
    if (outH.length < 30) flags.push('Held-out sessions (last ' + (ho.sessions - ho.inSessions) + ' of ' + ho.sessions + ') have ' + outH.length + ' hit(s): fewer than 30, so their statistics are not reliable.');
  } else flags.push('Held-out split: the run covers ' + (complete.length ? 'one session' : 'no session') + ' (needs at least 2).');
  return { all: stats(hits), inSample: inS, outSample: outS, splitUs: split, bars: complete.length, evaluated: Math.max(0, complete.length - warmup), warmup, unavailable, flags, exitPending, heldOut, ...(costed ? { costed } : {}) };
}

// ---- simulated costs (docs/BACKTEST.md; F15.05 / E13) ----------------------------------------------

export type FillRule = 'touch' | 'through';
/** rule.costs with every setting given (src/core/pattern.mjs normalizeCosts). */
export type Costs = { version: 1; quantity: number; feePerUnit: number; slippageTicks: number; fill: FillRule; delayBars: number;
  /** Optional (DEFINITIONS R8; absent = 'bars' / 0): fills from the recorded prints where the run holds them, and a delay in seconds. */
  fills?: 'bars' | 'prints'; delaySeconds?: number };
export type CostStatus = 'filled' | 'partial' | 'unfilled' | 'unknown';
export type UnfilledReason = 'not-reached' | 'delay-past-exit' | 'session-ended';
/**
 * A hit as a hypothetical order. `ret` (for the statistics) is net ticks per contract/share filled:
 * gross ticks after slippage, minus fees in ticks when the tick value is known; 0 when nothing filled.
 */
export type CostedHit = Hit & {
  status: CostStatus; reason: UnfilledReason | 'volume-unknown' | null; quantity: number; filled: number;
  /** [bar index, quantity] of each fill, in order. */
  fills: [number, number][];
  /** Entry / exit fill prices in ticks (with slippage); null when nothing filled. */
  entryFill: number | null; exitFill: number | null;
  /** Ticks per unit after slippage, before fees. */
  grossTicks: number | null;
  /** Fees (currency) and value after slippage and fees (currency) for the filled quantity; null when unknown. */
  fees: number | null; value: number | null;
  /** A fill bar holds a trade whose correction could not be applied. */
  uncertain: boolean;
  /** Prints fills (DEFINITIONS R8): how this hit was simulated — 'prints' or 'bars' (with the reason for the fallback) — and how it exited. Absent in bars mode. */
  basis?: string; exitBasis?: string;
  /** Prints fills: each fill's print time (µs), in the order of `fills`. */
  fillTimes?: number[];
};
export type CostedSummary = ScanResult & { units: number; totalValue: number | null; totalFees: number | null };
export type CostedRun = {
  costs: Costs; tickValue: number | null; hits: CostedHit[];
  all: CostedSummary; inSample: CostedSummary | null; outSample: CostedSummary | null;
  counts: { filled: number; partial: number; unfilled: number; unknown: number; notReached: number; delayPastExit: number; sessionEnded: number };
  flags: string[];
};
/** Currency per tick per contract/share, or null when the point value is unknown. */
export function tickValueOf(tickSize: number, pointValue: number | null | undefined): number | null {
  return pointValue == null || !(pointValue > 0) || !(tickSize > 0) ? null : Number((tickSize * pointValue).toPrecision(12));
}
const cents = (v: number) => Math.round(v * 100) / 100;
/** Volume traded at a tick in a bar (every side), or null when the bar's footprint is missing or incomplete. */
function volumeAt(b: Bar, tick: number): number | null {
  if (b.fpMissing || (b.volume > 0 && !b.fp.size)) return null;
  const r = b.fp.get(tick); return r ? r[0] + r[1] + r[2] : 0;
}
/**
 * Simulate each hit as a hypothetical limit order at its entry price (docs/BACKTEST.md): working
 * from bar i+1+delay to the exit bar j inside the signal bar's session; a bar that traded beyond
 * the price fills the rest, a bar that only touched it fills up to the volume traded there (touch
 * rule); the filled quantity exits at bar j's close; slippage on each fill, fees per side. Reads
 * only bars index ≤ j of each hit (all complete).
 */
export function simulateCosts(complete: Bar[], hits: Hit[], o: { direction: 1 | -1; horizon: number; splitUs?: number | null }, costs: Costs, tickValue: number | null, sessionOf: (startUs: number) => unknown,
  x: { tape?: FrozenTape | null; ends?: number[] } = {}): CostedRun {
  const d = o.direction, c = costs, Q = c.quantity, slip = c.slippageTicks, delayUs = (c.delaySeconds ?? 0) * 1e6, prints = c.fills === 'prints';
  const feeTicks = tickValue == null ? null : 2 * c.feePerUnit / tickValue;
  const out: CostedHit[] = [];
  const endOf = (k: number) => x.ends?.[k] ?? complete[k + 1]?.start ?? null;
  let printHits = 0; const fallback = new Map<string, number>();
  for (const h of hits) {
    const i = h.index, j = i + o.horizon, P = h.entry, session = sessionOf(complete[i].start);
    // Fills from the recorded prints where the run holds them (DEFINITIONS R8); otherwise the bar rules below, labelled.
    if (prints) {
      const why = printsCover(complete, i, j, x.tape ?? null, endOf);
      if (!why) { const r = simulatePrints(h, j, P, d, c, complete, x.tape!, endOf, sessionOf, session, slip, feeTicks, tickValue); if (r.basis === 'prints') printHits++; else fallback.set(r.exitBasis!, (fallback.get(r.exitBasis!) || 0) + 1); out.push(r); continue; }
      fallback.set(why, (fallback.get(why) || 0) + 1);
    }
    let remaining = Q, reason: CostedHit['reason'] = null, uncertain = false; const fills: [number, number][] = [];
    let first = i + 1 + c.delayBars;
    // A delay in seconds on bars: the first bar that starts at or after the signal bar's end + delay (a bar cannot be split; conservative).
    if (delayUs > 0) { const t0 = (endOf(i) ?? complete[i].start) + delayUs; while (first <= j && complete[first].start < t0) first++; }
    if (first > j) reason = 'delay-past-exit';
    for (let k = first; k <= j && remaining > 0; k++) {
      const b = complete[k];
      if (sessionOf(b.start) !== session) { if (!fills.length) reason = 'session-ended'; break; }
      const through = d > 0 ? b.low < P : b.high > P, touched = d > 0 ? b.low === P : b.high === P;
      let q = 0;
      if (through) q = remaining;
      else if (touched && c.fill === 'touch') { const v = volumeAt(b, P); if (v == null) { reason = 'volume-unknown'; break; } q = Math.min(remaining, v); }
      if (q > 0) { fills.push([k, q]); remaining -= q; if (b.uncertain) uncertain = true; }
    }
    const filled = Q - remaining;
    const status: CostStatus = reason === 'volume-unknown' ? 'unknown' : filled === Q ? 'filled' : filled > 0 ? 'partial' : 'unfilled';
    if (status === 'unfilled' && !reason) reason = 'not-reached';
    if (status === 'filled' || status === 'partial') reason = null;
    const known = status === 'filled' || status === 'partial';
    const entryFill = known ? P + d * slip : null, exitFill = known ? complete[j].close - d * slip : null;
    const gross = known ? (exitFill! - entryFill!) * d : null;
    const fees = known && tickValue != null ? cents(2 * c.feePerUnit * filled) : null;
    const value = known && tickValue != null ? cents(gross! * tickValue * filled - 2 * c.feePerUnit * filled) : null;
    let mfe = 0, mae = 0;
    if (known) {
      let hi = -Infinity, lo = Infinity; for (let k = fills[fills.length - 1][0] + 1; k <= j; k++) { if (complete[k].high > hi) hi = complete[k].high; if (complete[k].low < lo) lo = complete[k].low; }
      if (hi > -Infinity) { mfe = Math.max(0, d > 0 ? hi - entryFill! : entryFill! - lo); mae = Math.max(0, d > 0 ? entryFill! - lo : hi - entryFill!); }
    }
    const ret = known ? Number((gross! - (feeTicks ?? 0)).toFixed(6)) : 0;
    out.push({ index: i, time: h.time, entry: h.entry, exit: h.exit, ret, mfe, mae, status, reason, quantity: Q, filled, fills, entryFill, exitFill, grossTicks: gross, fees, value, uncertain,
      ...(prints ? { basis: 'bars', exitBasis: 'bar close' } : {}) });
  }
  const summary = (xs: CostedHit[]) => costedSummary(xs, tickValue);
  const split = o.splitUs ?? null;
  const n = (f: (x: CostedHit) => boolean) => out.filter(f).length;
  const counts = { filled: n(x => x.status === 'filled'), partial: n(x => x.status === 'partial'), unfilled: n(x => x.status === 'unfilled'), unknown: n(x => x.status === 'unknown'),
    notReached: n(x => x.reason === 'not-reached'), delayPastExit: n(x => x.reason === 'delay-past-exit'), sessionEnded: n(x => x.reason === 'session-ended') };
  const flags: string[] = ['Hypothetical: each hit simulated as a limit order at the signal close (' + Q + ' per hit, ' + (c.fill === 'touch' ? 'fills on a trade at the price, up to the volume traded there' : 'fills only when price trades beyond it') + ', delay ' + c.delayBars + ' bar(s)' + (delayUs ? ' and ' + c.delaySeconds + ' s' : '') + '); not real trades or fills.'];
  if (prints) {
    flags.push('Fills from recorded prints (DEFINITIONS R8): ' + printHits + ' of ' + out.length + ' hit(s) simulated on the prints (entry from the signal bar\'s end' + (delayUs ? ' + ' + c.delaySeconds + ' s' : '') + ', exit at the first print at or after the exit bar\'s end' + (delayUs ? ' + ' + c.delaySeconds + ' s' : '') + ').');
    for (const [why, k] of fallback) flags.push(k + ' hit(s): ' + why + '.');
  }
  if (counts.unfilled) flags.push(counts.unfilled + ' hit(s) not filled (' + [counts.notReached && counts.notReached + ' price not reached', counts.delayPastExit && counts.delayPastExit + ' delay past the exit bar', counts.sessionEnded && counts.sessionEnded + ' session ended first'].filter(Boolean).join(', ') + '): left out of the costed statistics.');
  if (counts.partial) flags.push(counts.partial + ' hit(s) only partly filled (limited to the volume traded at the price); their values use the filled quantity.');
  if (counts.unknown) flags.push(counts.unknown + ' hit(s) unknown: a bar only touched the price and its volume at the price is not known (history bar without a volume profile): left out of the costed statistics, never guessed.');
  if (c.fill === 'touch') flags.push('Touch fills assume every contract/share traded at the price reached this order (queue position not modelled): an upper bound.');
  if (tickValue == null) flags.push('The contract value is unknown: fees cannot be applied; costed ticks are after slippage only and values are empty.');
  const unc = n(x => x.uncertain); if (unc) flags.push(unc + ' costed hit(s) filled in a bar holding a trade whose correction could not be applied: those fills may be wrong.');
  return { costs: { ...c }, tickValue, hits: out, all: summary(out), inSample: split == null ? null : summary(out.filter(x => x.time < split)), outSample: split == null ? null : summary(out.filter(x => x.time >= split)), counts, flags };
}
/** Why a hit cannot be simulated on the recorded prints (DEFINITIONS R8), or null. */
function printsCover(complete: Bar[], i: number, j: number, tape: FrozenTape | null, endOf: (k: number) => number | null): string | null {
  if (!tape || !tape.length) return 'bar fills (the run holds no recorded prints)';
  for (let k = i + 1; k <= j; k++) { const b = complete[k]; if (b.history || (b.trades > 0 && b.first < 0)) return 'bar fills (a working bar has no recorded prints: history)'; }
  if (endOf(i) == null || endOf(j) == null) return 'bar fills (a bar end is unknown)';
  return null;
}
/**
 * One hit as a hypothetical order on the recorded prints (DEFINITIONS R8): entry limit at P from the signal bar's end + delay
 * (and delayBars), only before the exit print and inside the signal bar's session; exit at the first print at or after the
 * exit bar's end + delay (the triggering print), or the session's last print when that print is in a later session, or the
 * exit bar's close when the run's data has no such print (labelled). Each fill reads only prints up to its own time.
 */
function simulatePrints(h: Hit, j: number, P: number, d: 1 | -1, c: Costs, complete: Bar[], tape: FrozenTape, endOf: (k: number) => number | null, sessionOf: (startUs: number) => unknown, session: unknown, slip: number, feeTicks: number | null, tickValue: number | null): CostedHit {
  const i = h.index, Q = c.quantity, delayUs = (c.delaySeconds ?? 0) * 1e6, cxl = (k: number) => (tape.flags[k] & FLAG.CANCELLED) !== 0;
  const firstBar = i + 1 + c.delayBars, t0 = Math.max(endOf(i)! + delayUs, firstBar <= j ? complete[firstBar].start : Infinity);
  // The triggering print of the exit (the exit bar completes at its end; the order reaches the market `delay` later).
  const trigger = endOf(j)! + delayUs; let xi = tape.lowerBound(trigger); while (xi < tape.length && cxl(xi)) xi++;
  let exitIdx = -1, exitTick: number, exitTime: number, exitBasis: string;
  if (xi < tape.length && sessionOf(tape.time[xi]) === sessionOf(complete[j].start)) { exitIdx = xi; exitTick = tape.tick[xi]; exitTime = tape.time[xi]; exitBasis = 'triggering print'; }
  else if (xi < tape.length) { let k = xi - 1; while (k >= 0 && (cxl(k) || tape.time[k] >= trigger)) k--; exitIdx = k; exitTick = k >= 0 ? tape.tick[k] : complete[j].close; exitTime = k >= 0 ? tape.time[k] : endOf(j)!; exitBasis = 'session\'s last print (the triggering print is in a later session)'; }
  else { exitTick = complete[j].close; exitTime = endOf(j)!; exitBasis = 'bar close (no print after the exit trigger in the run\'s data)'; }
  let remaining = Q, reason: CostedHit['reason'] = null, uncertain = false, lastFill = -1; const fills: [number, number][] = [], fillTimes: number[] = [];
  if (firstBar > j) reason = 'delay-past-exit';
  else for (let k = tape.lowerBound(t0); k < tape.length && remaining > 0 && tape.time[k] < exitTime; k++) {
    if (cxl(k)) continue;
    if (sessionOf(tape.time[k]) !== session) { if (!fills.length) reason = 'session-ended'; break; }
    const tk = tape.tick[k], through = d > 0 ? tk < P : tk > P, q = through ? remaining : tk === P && c.fill === 'touch' ? Math.min(remaining, tape.size[k]) : 0;
    if (q > 0) { let bi = j; while (bi > i + 1 && complete[bi].start > tape.time[k]) bi--; fills.push([bi, q]); fillTimes.push(tape.time[k]); remaining -= q; lastFill = k; if (tape.flags[k] & FLAG.UNCERTAIN) uncertain = true; }
  }
  const filled = Q - remaining, status: CostStatus = filled === Q ? 'filled' : filled > 0 ? 'partial' : 'unfilled';
  if (status === 'unfilled' && !reason) reason = 'not-reached'; if (status !== 'unfilled') reason = null;
  const known = status !== 'unfilled', entryFill = known ? P + d * slip : null, exitFill = known ? exitTick - d * slip : null, gross = known ? (exitFill! - entryFill!) * d : null;
  let mfe = 0, mae = 0;
  if (known) {
    let hi = -Infinity, lo = Infinity; const stop = exitIdx >= 0 ? exitIdx : tape.lowerBound(exitTime) - 1;
    for (let k = lastFill + 1; k <= stop && k < tape.length; k++) if (!cxl(k)) { if (tape.tick[k] > hi) hi = tape.tick[k]; if (tape.tick[k] < lo) lo = tape.tick[k]; }
    if (hi > -Infinity) { mfe = Math.max(0, d > 0 ? hi - entryFill! : entryFill! - lo); mae = Math.max(0, d > 0 ? entryFill! - lo : hi - entryFill!); }
  }
  const fees = known && tickValue != null ? cents(2 * c.feePerUnit * filled) : null, value = known && tickValue != null ? cents(gross! * tickValue * filled - 2 * c.feePerUnit * filled) : null;
  const ret = known ? Number((gross! - (feeTicks ?? 0)).toFixed(6)) : 0;
  return { index: i, time: h.time, entry: h.entry, exit: h.exit, ret, mfe, mae, status, reason, quantity: Q, filled, fills, entryFill, exitFill, grossTicks: gross, fees, value, uncertain,
    basis: exitBasis === 'triggering print' || exitBasis.startsWith('session') ? 'prints' : 'prints (exit at bar close)', exitBasis, fillTimes };
}
/** Costed statistics of some hits: filled and partial hits only, ticks per unit filled, value and fees in currency. */
export function costedSummary(xs: CostedHit[], tickValue: number | null): CostedSummary {
  const done = xs.filter(x => x.status === 'filled' || x.status === 'partial');
  return { ...stats(done), units: done.reduce((a, x) => a + x.filled, 0), totalValue: tickValue == null ? null : cents(done.reduce((a, x) => a + (x.value ?? 0), 0)), totalFees: tickValue == null ? null : cents(done.reduce((a, x) => a + (x.fees ?? 0), 0)) };
}
/** One line naming the cost settings a result used. */
export function describeCosts(c: Costs, currency: string | null) {
  return c.quantity + ' per hit · fee ' + c.feePerUnit + (currency ? ' ' + currency : '') + ' per contract/share per side · slippage ' + c.slippageTicks + ' tick(s) per fill · ' + (c.fill === 'touch' ? 'fill on touch' : 'fill on trade-through') + ' · delay ' + c.delayBars + ' bar(s)'
    + (c.delaySeconds ? ' + ' + c.delaySeconds + ' s' : '') + (c.fills === 'prints' ? ' · fills from recorded prints (bar fills where none), exit on the triggering print' : '');
}

// ---- parameter comparison ---------------------------------------------------------------------------

export type Variant = { value: number; run: RuleRun | null; error: string | null };
/**
 * Run one rule with the number at `path` set to each of `values` (same bars, same settings).
 * Comparing several variants on the same data favours whichever fits that data best, so the
 * result carries that warning; judge variants on their out-of-sample columns.
 */
export function compareParams(rule: any, path: (string | number)[], values: number[], bars: Bar[], ctx: Ctx, o: RuleRunOptions): { variants: Variant[]; flags: string[] } {
  if (!values.length || values.length > 50) throw Error('Compare 1 to 50 values');
  const variants = values.map(value => {
    const r = withParam(rule, path, value), v = validateRule(r, ctx.resolveRule);
    if (!v.ok) return { value, run: null, error: v.errors.map(e => e.message).join('; ') };
    return { value, run: runRule(r, bars, ctx, o), error: null };
  });
  const flags = ['Comparing ' + values.length + ' variants on the same bars: the best in-sample result is partly luck (multiple testing). Judge variants on the out-of-sample columns.'];
  if (o.splitUs == null) flags.push('No out-of-sample split is set: there is no independent check of any variant.');
  return { variants, flags };
}

// ---- report export ------------------------------------------------------------------------------------

/** A hit's time on the desk's exchange clock, with the date in that same zone: 'HH:MM:SS MM-DD'. */
export function hitClock(us: number, exchange: string | null | undefined) { const w = wallClock(us / 1000, clockZone(exchange)); return w.slice(11) + ' ' + w.slice(5, 10); }

/** exchange: picks the zone of the exchange-time columns (the desk clock's zone, clockZone). */
export type ReportMeta = { symbol: string; market: string; exchange?: string | null; tickSize: number; pointValue: number | null; currency: string | null; priceDecimals: number; spec: string; ruleName: string; ruleId: string | null; revision: number | null; generatedAt: number;
  /** Start (UTC µs) of each complete bar the run read, for costed fill times; optional. */
  barTimes?: number[];
  /** Append the journal-import columns to the hits CSV (DEFINITIONS R9; the panel's export sets it). */
  journalColumns?: boolean };
/** The exported result format (docs/BACKTEST.md#result-export-journal-import-format-step-9b--f1604): journal import reads it. */
export const RESULT_FORMAT = 'tradedesk.backtest-result', RESULT_FORMAT_VERSION = 1;
export const HYPOTHETICAL_LABEL = 'Hypothetical results — simulated on recorded/historical bars; not real trades or fills';
const csvCell = (v: unknown) => { const t = v == null ? '' : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
export const toCsv = (rows: unknown[][]) => rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
/**
 * A rule run as a report: JSON (rule, settings, statistics per sample, flags, every hit) and CSV
 * (one row per hit). Hit times in UTC and on the exchange clock (date and time both in its zone).
 * Prices in the instrument's units; returns in ticks and, when the contract value is known, in its
 * currency per contract. The no-cost part has no fills, slippage or fees; with cost settings a
 * costed part (hypothetical orders, docs/BACKTEST.md) is added beside it. Every result is hypothetical.
 */
export function ruleReport(rule: any, run: RuleRun, o: RuleRunOptions, meta: ReportMeta, resolveRule: (id: string) => any = () => null) {
  const price = (tick: number) => (tick * meta.tickSize).toFixed(meta.priceDecimals);
  const value = (ticks: number) => meta.pointValue == null ? null : Number((ticks * meta.tickSize * meta.pointValue).toFixed(2));
  const sample = (t: number) => run.splitUs == null ? 'all' : t < run.splitUs ? 'in' : 'out';
  const zone = clockZone(meta.exchange), local = (us: number) => wallClock(us / 1000, zone);
  const summary = (r: ScanResult | null) => r && { hits: r.count, winRate: r.winRate, avgTicks: r.avg, medianTicks: r.median, totalTicks: r.total, totalValue: value(r.total), avgMfeTicks: r.avgMfe, avgMaeTicks: r.avgMae, profitFactor: r.profitFactor === Infinity ? 'Infinity' : r.profitFactor };
  const json: any = {
    format: RESULT_FORMAT, formatVersion: RESULT_FORMAT_VERSION, hypothetical: true, label: HYPOTHETICAL_LABEL,
    kind: 'TradeDesk pattern report', note: 'Analysis only — forward price movement after each hit; no fills, slippage, fees or orders.',
    generatedAt: new Date(meta.generatedAt).toISOString(), market: meta.market, symbol: meta.symbol, bars: meta.spec,
    rule: { id: meta.ruleId, name: meta.ruleName, revision: meta.revision, reads: describeNode(rule.expr, resolveRule), definition: rule },
    settings: { direction: o.direction > 0 ? 'long' : 'short', exitAfterBars: o.horizon, minGapBars: o.minGap, trigger: rule.trigger || 'every', outOfSampleFrom: run.splitUs == null ? null : new Date(run.splitUs / 1000).toISOString() },
    instrument: { tickSize: meta.tickSize, pointValue: meta.pointValue, currency: meta.currency, exchangeTimeZone: zone },
    coverage: { completeBars: run.bars, evaluated: run.evaluated, warmup: run.warmup, unavailable: run.unavailable, exitPending: run.exitPending },
    results: { all: summary(run.all), inSample: summary(run.inSample), outOfSample: summary(run.outSample),
      // Held-out split by sessions (docs/PATTERN.md#heldout): additive field; null with fewer than 2 sessions.
      heldOut: run.heldOut ? { rule: HELD_OUT_RULE, sessions: run.heldOut.sessions, inSessions: run.heldOut.inSessions, heldOutFrom: new Date(run.heldOut.fromUs / 1000).toISOString(), inSample: summary(run.heldOut.inSample), heldOut: summary(run.heldOut.outSample) } : null }, flags: run.flags,
    hits: run.all.hits.map(h => ({ time: new Date(h.time / 1000).toISOString(), timeExchange: local(h.time), sample: sample(h.time), entry: price(h.entry), exit: price(h.exit), ticks: h.ret, value: value(h.ret), mfeTicks: h.mfe, maeTicks: h.mae })),
  };
  const cs = run.costed || null, cur = meta.currency ? '_' + meta.currency : '';
  // Costed results (docs/BACKTEST.md): added beside the no-cost ones, never replacing them. Hits line up one to one.
  if (cs) {
    const csum = (r: CostedSummary | null) => r && { ...summary(r), units: r.units, totalValue: r.totalValue, totalFees: r.totalFees };
    json.settings.costs = { version: cs.costs.version, quantity: cs.costs.quantity, feePerUnit: cs.costs.feePerUnit, feeBasis: 'per side', slippageTicks: cs.costs.slippageTicks, slippageBasis: 'per fill', fill: cs.costs.fill, delayBars: cs.costs.delayBars,
      ...(cs.costs.fills === 'prints' ? { fills: 'prints' } : {}), ...(cs.costs.delaySeconds ? { delaySeconds: cs.costs.delaySeconds } : {}) }; // optional settings only when used (R8)
    json.instrument.tickValue = cs.tickValue;
    json.costed = { all: csum(cs.all), inSample: csum(cs.inSample), outOfSample: csum(cs.outSample), counts: cs.counts, units: cs.all.units, totalValue: cs.all.totalValue, totalFees: cs.all.totalFees, flags: cs.flags,
      heldOut: run.heldOut ? { inSample: csum(run.heldOut.costedIn), heldOut: csum(run.heldOut.costedOut) } : null };
    json.hits.forEach((x: any, k: number) => { const c = cs.hits[k]; x.costed = costedHitJson(c, price, meta.barTimes); });
  }
  const head = ['time_utc', 'time_exchange', 'sample', 'entry', 'exit', 'ticks', 'value_per_contract' + cur, 'mfe_ticks', 'mae_ticks'];
  // Journal-import columns (DEFINITIONS R9), appended on every row when asked: the CSV then imports as a hypothetical book.
  const jc = meta.journalColumns ? ['format', 'symbol', 'market', 'bars', 'rule_name', 'rule_id', 'rule_revision', 'direction', 'exit_after_bars', 'tick_size', 'point_value', 'currency', 'costed_quantity', ...(cs ? [] : ['hypothetical'])] : [];
  const jv = (c: CostedHit | null) => meta.journalColumns ? [RESULT_FORMAT + '/' + RESULT_FORMAT_VERSION, meta.symbol, meta.market, meta.spec, meta.ruleName, meta.ruleId ?? '', meta.revision ?? '', o.direction > 0 ? 'long' : 'short', o.horizon, meta.tickSize, meta.pointValue ?? '', meta.currency ?? '', c ? c.quantity : '', ...(cs ? [] : ['yes'])] : [];
  const csv = toCsv([cs ? [...head, 'costed_status', 'costed_reason', 'costed_filled', 'costed_entry', 'costed_exit', 'costed_net_ticks', 'costed_value' + cur, 'costed_fees' + cur, 'hypothetical', ...jc] : [...head, ...jc],
    ...run.all.hits.map((h, k) => {
      const row: unknown[] = [new Date(h.time / 1000).toISOString(), local(h.time), sample(h.time), price(h.entry), price(h.exit), h.ret, value(h.ret), h.mfe, h.mae];
      if (cs) { const c = cs.hits[k], known = c.entryFill != null; row.push(c.status, c.reason ?? '', c.filled, known ? price(c.entryFill!) : '', known ? price(c.exitFill!) : '', known ? c.ret : '', c.value, c.fees, 'yes'); }
      row.push(...jv(cs ? cs.hits[k] : null));
      return row;
    })]);
  return { json, csv };
}
/** The costed part of one exported hit (fill times in UTC when the bar starts are given). */
function costedHitJson(c: CostedHit, price: (t: number) => string, barTimes?: number[]) {
  const known = c.entryFill != null;
  // Prints fills (R8): each fill at its print's time, and how the hit was simulated; bars mode exports as before.
  const at = (k: number, n: number) => c.fillTimes ? new Date(c.fillTimes[n] / 1000).toISOString() : barTimes && barTimes[k] != null ? new Date(barTimes[k] / 1000).toISOString() : null;
  return { status: c.status, reason: c.reason, quantity: c.quantity, filled: c.filled, fills: c.fills.map(([k, q], n) => [at(k, n), q]),
    entryFill: known ? price(c.entryFill!) : null, exitFill: known ? price(c.exitFill!) : null, grossTicks: c.grossTicks, netTicks: known ? c.ret : null, fees: c.fees, value: c.value, mfeTicks: known ? c.mfe : null, maeTicks: known ? c.mae : null,
    ...(c.basis ? { basis: c.basis, exitBasis: c.exitBasis } : {}) };
}
/** The comparison table as CSV (one row per value). */
export function comparisonCsv(label: string, cmp: { variants: Variant[] }) {
  const col = (r: ScanResult | null | undefined) => r ? [r.count, r.count ? Number((r.winRate * 100).toFixed(2)) : '', Number(r.avg.toFixed(4)), r.total] : ['', '', '', ''];
  // With cost settings: costed columns appended (hits filled, average and total net ticks, total value), and a hypothetical marker.
  const costed = cmp.variants.some(v => v.run?.costed);
  const ccol = (r: CostedSummary | null | undefined) => r ? [r.count, Number(r.avg.toFixed(4)), Number(r.total.toFixed(4)), r.totalValue ?? ''] : ['', '', '', ''];
  const head = ['parameter', 'value', 'hits', 'win_rate_pct', 'avg_ticks', 'total_ticks', 'oos_hits', 'oos_win_rate_pct', 'oos_avg_ticks', 'oos_total_ticks', 'error'];
  return toCsv([costed ? [...head, 'costed_hits', 'costed_avg_ticks', 'costed_total_ticks', 'costed_total_value', 'oos_costed_hits', 'oos_costed_avg_ticks', 'oos_costed_total_ticks', 'oos_costed_total_value', 'hypothetical'] : head,
    ...cmp.variants.map(v => [label, v.value, ...col(v.run?.all), ...col(v.run?.outSample), v.error || '', ...(costed ? [...ccol(v.run?.costed?.all), ...ccol(v.run?.costed?.outSample), 'yes'] : [])])]);
}

// ---- a run, frozen ------------------------------------------------------------------------------------

/**
 * Everything a set of results depends on, copied when the run happens: the rule as run and
 * every saved rule it references (at their revisions then), market, instrument, bar type,
 * options, bars and inputs. Reports, comparisons, chart markers and the journal handoff use
 * this snapshot, so later edits, loads or saves can never be attached to earlier results.
 */
/** The captured instrument values a run uses (never the live instrument object). */
export type RunInst = { symbol: string; exchange: string; tickSize: number; pointValue: number | null; currency: string | null; priceDecimals: number; display?: any };
/**
 * Everything a Run depends on, captured at the moment Run is pressed (before any waiting): rule
 * and referenced saved rules, market, instrument values, bar spec, settings and the signals then
 * known. Deep copies throughout — nothing here changes when the panel, its store or the saved
 * rules change afterwards.
 */
export type RunRequest = {
  rule: any; refs: Record<string, any>; ruleName: string; ruleId: string | null; revision: number | null;
  market: string; inst: RunInst; spec: string; opts: RuleRunOptions; ctx: Ctx; historyDays: number | null;
  /** Replay markets: the replay availability position the inputs were read at (store.replayAt); null for live markets. */
  replayAt: ReplayPosition | null;
};
/** A replay availability position: recorded messages applied (every kind, ties in recorded order) and the replay clock. */
export type ReplayPosition = { lines: number; clockUs: number };
export type RunSnapshot = RunRequest & {
  bars: Bar[]; run: RuleRun; ranAt: number;
  /** The data the run covered: first bar start, last complete bar start (UTC µs), days of minute history asked for. */
  data: { firstBarUs: number | null; lastCompleteBarUs: number | null; historyDays: number | null; lastDataUs: number | null };
};
/** An independent copy of a bar: same class, its own footprint map and rows. */
export function cloneBar(b: Bar): Bar {
  const c = Object.assign(Object.create(Object.getPrototypeOf(b)), b) as Bar;
  c.fp = new Map([...b.fp].map(([k, r]) => [k, [r[0], r[1], r[2]] as [number, number, number]]));
  return c;
}
/**
 * Capture a run's inputs. `ctx.sessionOf` must depend only on values captured with it (the panel
 * passes one bound to the exchange name); price → tick conversion is built here from the captured
 * tick size, never from the caller's instrument object.
 */
export function captureRun(a: { rule: any; resolveRule: (id: string) => any; ruleName: string; ruleId: string | null; revision: number | null; market: string; inst: any; spec: string; opts: RuleRunOptions; ctx: Ctx; historyDays?: number | null; replayAt?: ReplayPosition | null }): RunRequest {
  const rule = structuredClone(a.rule), refs: Record<string, any> = {};
  const collect = (r: any) => { for (const id of validateRule(r, a.resolveRule).refs) if (!refs[id]) { const x = a.resolveRule(id); if (x) { refs[id] = structuredClone(x); collect(refs[id]); } } };
  collect(rule);
  const inst: RunInst = { symbol: a.inst.symbol, exchange: a.inst.exchange, tickSize: a.inst.tickSize, pointValue: a.inst.pointValue ?? null, currency: a.inst.currency ?? null, priceDecimals: a.inst.priceDecimals,
    display: a.inst.display == null ? a.inst.display : structuredClone(a.inst.display) };
  const tickSize = inst.tickSize;
  // A rule that reads the trade tape (rolling/anchored VWAP) gets its own copy, taken now with the bars.
  let readsTape = validateRule(rule, a.resolveRule).needs.has('tape'); for (const id of Object.keys(refs)) if (validateRule(refs[id], a.resolveRule).needs.has('tape')) readsTape = true;
  const needs = new Set<string>(); for (const r of [rule, ...Object.values(refs)]) for (const x of validateRule(r, a.resolveRule).needs) needs.add(x);
  if (a.opts.costs?.fills === 'prints') readsTape = true; // fills from the recorded prints (R8)
  const c = a.ctx;
  const tape = (readsTape || needs.has('flow')) && c.tape ? freezeTape(c.tape) : null;
  const ctx: Ctx = { sessionOf: c.sessionOf, periodUs: c.periodUs, signals: structuredClone(c.signals || []), toTick: (p: number) => Math.round(p / tickSize), tickSize, resolveRule: (id: string) => refs[id] || null,
    tape, exchange: c.exchange ?? inst.exchange ?? null,
    // Step 7b inputs, captured now (heat columns are never changed once sampled: the list is copied, not the columns).
    mbo: Boolean(c.mbo), ...(c.mboReason ? { mboReason: c.mboReason } : {}), ...(c.mboByTime ? { mboByTime: true } : {}),
    // Heat columns also for TD Regime and for MBO availability by time (R2, R6).
    heat: (needs.has('heat') || needs.has('mbo') || needs.has('regime')) && c.heat ? { columns: c.heat.columns.slice(), base: c.heat.base } : null, ...(c.heatReason ? { heatReason: c.heatReason } : {}),
    // The 11a flow studies' market (R1): the frozen tape, copies of both heat-column lists and the signals, the MBO state and the instrument's source.
    ...(needs.has('flow') && c.market ? { market: { tape, fine: (c.market.fine || []).slice(), fineBase: c.market.fineBase ?? 0, coarse: (c.market.coarse || []).slice(), coarseBase: c.market.coarseBase ?? 0,
      signals: structuredClone(c.signals || []), mboState: c.market.mboState, source: c.market.source || c.market.inst?.source || '', inst: { exchange: inst.exchange, tickSize, source: c.market.inst?.source || c.market.source || '' }, resets: 0 } } : {}),
    optionSeries: needs.has('options') && c.optionSeries ? structuredClone(c.optionSeries) : null, ...(c.optionReason ? { optionReason: c.optionReason } : {}),
    calendar: c.calendar, root: c.root ?? (a.inst.root || null),
    // Deep Delta "Order" (DEFINITIONS B1): the store keeps (or starts) its per-order feed, and the run reads a copy of its rows taken now.
    ...(needs.has('orders') ? { orders: copyOrders(c.orders ?? (c.tape as any)?.orders), ...(c.ordersReason ? { ordersReason: c.ordersReason } : {}) } : {}) };
  if (needs.has('orders')) { const w = (c.market as any)?.wantOrders ?? (c.tape as any)?.wantOrders; if (typeof w === 'function') w.call((c.market as any)?.wantOrders ? c.market : c.tape); }
  return { rule, refs, ruleName: a.ruleName, ruleId: a.ruleId, revision: a.revision, market: a.market, inst, spec: a.spec, opts: { ...a.opts, ...(a.opts.costs ? { costs: { ...a.opts.costs } } : {}) }, ctx, historyDays: a.historyDays ?? null,
    replayAt: a.replayAt ? { lines: a.replayAt.lines, clockUs: a.replayAt.clockUs } : null };
}
/**
 * Whether a replay moved back before the position a run's inputs were read at. Any input kind
 * counts — trades, corrections and cancels, reference data, signals, gaps — because the position
 * counts every recorded message applied, with receive-time ties in recorded order. The data's
 * source times are not used: a correction or reference change can arrive later without a new
 * trade. Unknown positions (a live market, or no position received yet) never clear results.
 */
export function replayRewound(snap: Pick<RunSnapshot, 'replayAt'>, now: ReplayPosition | null): boolean {
  return Boolean(snap.replayAt && now && now.lines < snap.replayAt.lines);
}
/** An independent copy of an order feed's window (rows and the resting orders at its start), or null. */
export function copyOrders(m: any): OrderMirror | null {
  if (!m || !Array.isArray(m.rows)) return null;
  const c = new OrderMirror(); c.reset({ from: m.from, through: m.through, base: [...m.base].map(([id, o]: [string, any[]]) => [id, ...o]), rows: m.rows.map((r: any[]) => r.slice()) });
  return c;
}
/** Run a captured request on bars; the snapshot owns independent copies of the bars. */
export function finishRun(req: RunRequest, bars: Bar[], now = Date.now()): RunSnapshot {
  const own = bars.map(cloneBar);
  // lastDataUs: the latest data time the run read (the last print of any bar given, the forming one included).
  const data = { firstBarUs: own.length ? own[0].start : null, lastCompleteBarUs: own.length > 1 ? own[own.length - 2].start : null, historyDays: req.historyDays, lastDataUs: own.length ? Math.max(...own.map(b => b.end)) : null };
  return { ...req, bars: own, run: runRule(req.rule, own, req.ctx, req.opts), ranAt: now, data };
}
/** Capture and run in one step (inputs already at hand). */
export function freezeRun(a: Parameters<typeof captureRun>[0] & { bars: Bar[]; now?: number }): RunSnapshot { return finishRun(captureRun(a), a.bars, a.now ?? Date.now()); }
/**
 * Which pending Run may still show its result: each Run takes a ticket; a newer Run, a market
 * change or closing the panel invalidates older tickets, so a late completion is dropped.
 */
export class RunGate {
  private gen = 0;
  begin() { return ++this.gen; }
  invalidate() { this.gen++; }
  current(ticket: number) { return ticket === this.gen; }
}
/** The report of a frozen run (the rule, references and settings exactly as run). */
export function snapshotReport(s: RunSnapshot, generatedAt = Date.now()) {
  const iso = (us: number | null) => us == null ? null : new Date(us / 1000).toISOString();
  const r = ruleReport(s.rule, s.run, s.opts, { symbol: s.inst.symbol, market: s.market, exchange: s.inst.exchange, tickSize: s.inst.tickSize, pointValue: s.inst.pointValue, currency: s.inst.currency, priceDecimals: s.inst.priceDecimals,
    spec: s.spec, ruleName: s.ruleName, ruleId: s.ruleId, revision: s.revision, generatedAt, barTimes: s.bars.slice(0, Math.max(0, s.bars.length - 1)).map(b => b.start), journalColumns: true }, id => s.refs[id] || null);
  Object.assign(r.json.coverage, { firstBar: iso(s.data.firstBarUs), lastCompleteBar: iso(s.data.lastCompleteBarUs), historyDays: s.data.historyDays, ranAt: new Date(s.ranAt).toISOString(),
    replayPosition: s.replayAt ? { lines: s.replayAt.lines, clock: iso(s.replayAt.clockUs) } : null }); // replays: the availability position the inputs were read at
  if (Object.keys(s.refs).length) (r.json.rule as any).references = s.refs; // saved rules it uses, as they were when run
  return r;
}
/** Variants of the frozen run's rule on the frozen bars and inputs. */
export function snapshotCompare(s: RunSnapshot, path: (string | number)[], values: number[]) { return compareParams(s.rule, path, values, s.bars, s.ctx, s.opts); }
/** The journal analysis record of a frozen run. */
export function snapshotRecord(s: RunSnapshot) {
  const r = snapshotReport(s), split = s.run.splitUs, cs = s.run.costed || null;
  return { rule: { id: s.ruleId, name: s.ruleName, revision: s.revision, reads: r.json.rule.reads }, market: s.market, symbol: s.inst.symbol, bars: s.spec, direction: s.opts.direction, horizon: s.opts.horizon,
    splitUs: split, tickSize: s.inst.tickSize, pointValue: s.inst.pointValue, currency: s.inst.currency, results: r.json.results, flags: s.run.flags,
    replayPosition: s.replayAt ? { lines: s.replayAt.lines, clockUs: s.replayAt.clockUs } : null,
    hits: s.run.all.hits.map((x, k) => ({ time: x.time, entryTick: x.entry, exitTick: x.exit, ticks: x.ret, sample: split == null ? 'all' : x.time < split ? 'in' : 'out',
      ...(cs ? { costed: costedHitRecord(cs.hits[k], s.bars) } : {}) })),
    // Costed results (hypothetical; docs/BACKTEST.md), kept by the journal store beside the no-cost ones (docs/JOURNAL.md#analysis-costed).
    hypothetical: true, costs: r.json.settings.costs ?? null, costedResults: r.json.costed ?? null, tickValue: cs ? cs.tickValue : null };
}
/** One hit's costed part for the journal record: prices in ticks, fill times in UTC µs (the fill bar's start). */
function costedHitRecord(c: CostedHit, bars: Bar[]) {
  const known = c.entryFill != null;
  return { status: c.status, reason: c.reason, quantity: c.quantity, filled: c.filled, fills: c.fills.map(([k, q]) => [bars[k]?.start ?? null, q]),
    entryFillTick: c.entryFill, exitFillTick: c.exitFill, grossTicks: c.grossTicks, netTicks: known ? c.ret : null, fees: c.fees, value: c.value, mfeTicks: known ? c.mfe : null, maeTicks: known ? c.mae : null };
}

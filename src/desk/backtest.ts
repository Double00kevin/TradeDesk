// Analytical pattern scanner: finds bars matching a set of order-flow conditions and
// measures what price did afterwards. No orders, fills, slippage or commissions are
// modelled — results describe forward price movement only.

import type { Bar } from './bars';
import { vwap, imbalances, unfinished } from './studies';
import { evaluateRule, ruleHits, validateRule, withParam, describeNode, tapeInputs } from '../core/pattern.mjs';
import { clockZone, wallClock } from '../core/session.mjs';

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
};
export type RuleRunOptions = { direction: 1 | -1; horizon: number; minGap: number; splitUs?: number | null; oosSeenAt?: number | null; editedAt?: number | null };
/** periodUs: time bars' length (their intervals end at start + period); otherwise a bar ends where the next one starts. */
type Ctx = { sessionOf: (startUs: number) => number; toTick?: (price: number) => number; tickSize?: number; signals?: { time: number; at?: number; kind: string; size: number; hist?: [number, number][]; histGap?: [number, number] }[]; resolveRule?: (id: string) => any; periodUs?: number;
  /** The trade tape (tape-input studies: VWAP rolling/anchored) and the exchange (anchor time zone). */
  tape?: FrozenTape | null; exchange?: string | null };
/** A copy of a tape's rows (what tape-input studies read). */
export type FrozenTape = { length: number; time: Float64Array; tick: Int32Array; size: Int32Array; side: Int8Array; flags: Uint8Array };
/** An independent copy of a tape's first `length` rows. */
export function freezeTape(t: { length: number; time: Float64Array; tick: Int32Array; size: Int32Array; side: Int8Array; flags: Uint8Array }): FrozenTape {
  const n = t.length; return { length: n, time: t.time.slice(0, n), tick: t.tick.slice(0, n), size: t.size.slice(0, n), side: t.side.slice(0, n), flags: t.flags.slice(0, n) };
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
  const { values, warmup, deepDelta: dd } = evaluateRule(rule, complete, { ...ctx, signals, barEnds }) as { values: (boolean | null)[]; warmup: number; deepDelta?: { noDetail: number[]; unknownSide: number[] } };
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
  return { all: stats(hits), inSample: inS, outSample: outS, splitUs: split, bars: complete.length, evaluated: Math.max(0, complete.length - warmup), warmup, unavailable, flags, exitPending };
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
export type ReportMeta = { symbol: string; market: string; exchange?: string | null; tickSize: number; pointValue: number | null; currency: string | null; priceDecimals: number; spec: string; ruleName: string; ruleId: string | null; revision: number | null; generatedAt: number };
const csvCell = (v: unknown) => { const t = v == null ? '' : String(v); return /[",\n\r]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; };
export const toCsv = (rows: unknown[][]) => rows.map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
/**
 * A rule run as a report: JSON (rule, settings, statistics per sample, flags, every hit) and CSV
 * (one row per hit). Hit times in UTC and on the exchange clock (date and time both in its zone).
 * Prices in the instrument's units; returns in ticks and, when the contract value is known, in its
 * currency per contract. Analysis only: no fills, slippage or fees.
 */
export function ruleReport(rule: any, run: RuleRun, o: RuleRunOptions, meta: ReportMeta, resolveRule: (id: string) => any = () => null) {
  const price = (tick: number) => (tick * meta.tickSize).toFixed(meta.priceDecimals);
  const value = (ticks: number) => meta.pointValue == null ? null : Number((ticks * meta.tickSize * meta.pointValue).toFixed(2));
  const sample = (t: number) => run.splitUs == null ? 'all' : t < run.splitUs ? 'in' : 'out';
  const zone = clockZone(meta.exchange), local = (us: number) => wallClock(us / 1000, zone);
  const summary = (r: ScanResult | null) => r && { hits: r.count, winRate: r.winRate, avgTicks: r.avg, medianTicks: r.median, totalTicks: r.total, totalValue: value(r.total), avgMfeTicks: r.avgMfe, avgMaeTicks: r.avgMae, profitFactor: r.profitFactor === Infinity ? 'Infinity' : r.profitFactor };
  const json = {
    kind: 'TradeDesk pattern report', note: 'Analysis only — forward price movement after each hit; no fills, slippage, fees or orders.',
    generatedAt: new Date(meta.generatedAt).toISOString(), market: meta.market, symbol: meta.symbol, bars: meta.spec,
    rule: { id: meta.ruleId, name: meta.ruleName, revision: meta.revision, reads: describeNode(rule.expr, resolveRule), definition: rule },
    settings: { direction: o.direction > 0 ? 'long' : 'short', exitAfterBars: o.horizon, minGapBars: o.minGap, trigger: rule.trigger || 'every', outOfSampleFrom: run.splitUs == null ? null : new Date(run.splitUs / 1000).toISOString() },
    instrument: { tickSize: meta.tickSize, pointValue: meta.pointValue, currency: meta.currency, exchangeTimeZone: zone },
    coverage: { completeBars: run.bars, evaluated: run.evaluated, warmup: run.warmup, unavailable: run.unavailable, exitPending: run.exitPending },
    results: { all: summary(run.all), inSample: summary(run.inSample), outOfSample: summary(run.outSample) }, flags: run.flags,
    hits: run.all.hits.map(h => ({ time: new Date(h.time / 1000).toISOString(), timeExchange: local(h.time), sample: sample(h.time), entry: price(h.entry), exit: price(h.exit), ticks: h.ret, value: value(h.ret), mfeTicks: h.mfe, maeTicks: h.mae })),
  };
  const csv = toCsv([['time_utc', 'time_exchange', 'sample', 'entry', 'exit', 'ticks', 'value_per_contract' + (meta.currency ? '_' + meta.currency : ''), 'mfe_ticks', 'mae_ticks'],
    ...run.all.hits.map(h => [new Date(h.time / 1000).toISOString(), local(h.time), sample(h.time), price(h.entry), price(h.exit), h.ret, value(h.ret), h.mfe, h.mae])]);
  return { json, csv };
}
/** The comparison table as CSV (one row per value). */
export function comparisonCsv(label: string, cmp: { variants: Variant[] }) {
  const col = (r: ScanResult | null | undefined) => r ? [r.count, r.count ? Number((r.winRate * 100).toFixed(2)) : '', Number(r.avg.toFixed(4)), r.total] : ['', '', '', ''];
  return toCsv([['parameter', 'value', 'hits', 'win_rate_pct', 'avg_ticks', 'total_ticks', 'oos_hits', 'oos_win_rate_pct', 'oos_avg_ticks', 'oos_total_ticks', 'error'],
    ...cmp.variants.map(v => [label, v.value, ...col(v.run?.all), ...col(v.run?.outSample), v.error || ''])]);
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
  const ctx: Ctx = { sessionOf: a.ctx.sessionOf, periodUs: a.ctx.periodUs, signals: structuredClone(a.ctx.signals || []), toTick: (p: number) => Math.round(p / tickSize), tickSize, resolveRule: (id: string) => refs[id] || null,
    tape: readsTape && a.ctx.tape ? freezeTape(a.ctx.tape) : null, exchange: a.ctx.exchange ?? inst.exchange ?? null };
  return { rule, refs, ruleName: a.ruleName, ruleId: a.ruleId, revision: a.revision, market: a.market, inst, spec: a.spec, opts: { ...a.opts }, ctx, historyDays: a.historyDays ?? null,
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
    spec: s.spec, ruleName: s.ruleName, ruleId: s.ruleId, revision: s.revision, generatedAt }, id => s.refs[id] || null);
  Object.assign(r.json.coverage, { firstBar: iso(s.data.firstBarUs), lastCompleteBar: iso(s.data.lastCompleteBarUs), historyDays: s.data.historyDays, ranAt: new Date(s.ranAt).toISOString(),
    replayPosition: s.replayAt ? { lines: s.replayAt.lines, clock: iso(s.replayAt.clockUs) } : null }); // replays: the availability position the inputs were read at
  if (Object.keys(s.refs).length) (r.json.rule as any).references = s.refs; // saved rules it uses, as they were when run
  return r;
}
/** Variants of the frozen run's rule on the frozen bars and inputs. */
export function snapshotCompare(s: RunSnapshot, path: (string | number)[], values: number[]) { return compareParams(s.rule, path, values, s.bars, s.ctx, s.opts); }
/** The journal analysis record of a frozen run. */
export function snapshotRecord(s: RunSnapshot) {
  const r = snapshotReport(s), split = s.run.splitUs;
  return { rule: { id: s.ruleId, name: s.ruleName, revision: s.revision, reads: r.json.rule.reads }, market: s.market, symbol: s.inst.symbol, bars: s.spec, direction: s.opts.direction, horizon: s.opts.horizon,
    splitUs: split, tickSize: s.inst.tickSize, pointValue: s.inst.pointValue, currency: s.inst.currency, results: r.json.results, flags: s.run.flags,
    replayPosition: s.replayAt ? { lines: s.replayAt.lines, clockUs: s.replayAt.clockUs } : null,
    hits: s.run.all.hits.map(x => ({ time: x.time, entryTick: x.entry, exitTick: x.exit, ticks: x.ret, sample: split == null ? 'all' : x.time < split ? 'in' : 'out' })) };
}

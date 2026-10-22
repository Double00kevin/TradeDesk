// History adjustments drawn in the main chart (docs/CHART.md#adjusted-history): the user's corporate actions on a US stock's
// history rows (F18.04; rules docs/SESSIONS.md#corporate-actions, factors from core/corporate-actions.mjs adjustBars) and a
// futures product's continuous series as the history of a day / week / month chart (F18.03; core/roll.mjs buildContinuous).
// Both are display copies: the provider's rows, the tape, depth and footprint of the actual instrument are never changed.
// Rows have the server's history layout (bars.ts historyBars): ['BAR', id, key, type, startUs, endUs, o, h, l, c, volume,
// trades, buy, sell, vwap, settle, date, profile | null]. Pure: tested without a browser.
import { adjustBars } from '../../core/corporate-actions.mjs';
import { tradingDate } from '../../core/session.mjs';
import { buildContinuous, defaultRollRule, rollByActivity } from '../../core/roll.mjs';

/** A row's trade date (YYYY-MM-DD): its `date` field when present, else the trading date of its start. */
export function rowDate(r: any[], exchange: string) {
  const d = String(r[16] ?? '');
  return /^\d{8}$/.test(d) ? d.slice(0, 4) + '-' + d.slice(4, 6) + '-' + d.slice(6) : tradingDate(exchange, r[4] / 1000 + (r[3] === 'daily' ? 3600e3 : 0));
}

export type CorporateMode = 'off' | 'splits' | 'splitsDividends';
/**
 * Corporate actions on history rows. Only actions with an ex-date on or before `clockDate` (the chart's data clock's trade
 * date) apply — a later ex-date has not happened yet at that clock (replay: no future data). The factors are
 * core/corporate-actions.mjs adjustBars' (splits: prices ÷ ratio and volume × ratio before the ex-date; dividends when
 * chosen: prices × (1 − D ÷ the previous close)), applied to OHLC, VWAP, volume and the per-price profile (prices × factor,
 * sizes × the volume factor) of every row before the ex-date. The chart then places prices on its tick grid (rounded, stated).
 */
export function adjustHistoryRows(rows: any[][], symbol: string, actions: any[], o: { mode: CorporateMode; clockDate: string; exchange: string }) {
  const notes: string[] = [];
  if (o.mode === 'off' || !rows.length) return { rows, factors: [] as any[], notes, applied: 0 };
  const due = actions.filter(a => a.exDate <= o.clockDate), later = actions.filter(a => a.exDate > o.clockDate && (a.symbol === String(symbol).toUpperCase()));
  if (later.length) notes.push(later.length + ' action(s) with an ex-date after ' + o.clockDate + ' not applied yet (the data clock is before them)');
  const dates = rows.map(r => rowDate(r, o.exchange));
  const bars = rows.map((r, i) => ({ t: Math.floor(r[4] / 1000), date: dates[i], o: r[6], h: r[7], l: r[8], c: r[9], v: r[10] }));
  const adj = adjustBars(bars, symbol, due, { splits: true, dividends: o.mode === 'splitsDividends' });
  notes.push(...adj.notes);
  if (!adj.factors.length) return { rows, factors: adj.factors, notes, applied: 0 };
  let applied = 0;
  const out = rows.map((r, i) => {
    let p = 1, v = 1; for (const f of adj.factors) if (dates[i] < f.exDate) { p *= f.price; v *= f.volume; }
    if (p === 1 && v === 1) return r;
    applied++;
    const x = r.slice(), px = (y: any) => typeof y === 'number' ? y * p : y, vx = (y: any) => typeof y === 'number' && y >= 0 ? y * v : y;
    x[6] = px(r[6]); x[7] = px(r[7]); x[8] = px(r[8]); x[9] = px(r[9]); x[10] = vx(r[10]); x[12] = vx(r[12]); x[13] = vx(r[13]); x[14] = px(r[14]);
    if (Array.isArray(r[17])) x[17] = r[17].map(([pr, none, buy, sell]: number[]) => [pr * p, none * v, buy * v, sell * v]);
    return x;
  });
  return { rows: out, factors: adj.factors, notes, applied };
}

/**
 * History rows of a continuous series (buildContinuous' result) from the contracts' own daily rows: each series bar takes
 * its contract's row at the same start, with the series' (adjusted) prices; volume, trades and aggressor volumes stay the
 * contract's (never adjusted). The row is tagged with its contract (index 18) and whether it is adjusted (19); its
 * per-price profile is dropped for adjusted rows (a daily row's profile is not transformed).
 */
export function continuousRows(res: { bars: { t: number; o: number; h: number; l: number; c: number; contract: string; adjusted: boolean }[] }, rowsByContract: Record<string, any[][]>) {
  const index = new Map<string, Map<number, any[]>>();
  for (const [c, rows] of Object.entries(rowsByContract)) index.set(c, new Map(rows.filter(r => r && r[6] != null).map(r => [Math.floor(r[4] / 1000), r])));
  const out: any[][] = [];
  for (const b of res.bars) {
    const r = index.get(b.contract)?.get(b.t); if (!r) continue;
    const x = r.slice(0, 18); while (x.length < 18) x.push(null);
    x[6] = b.o; x[7] = b.h; x[8] = b.l; x[9] = b.c; if (b.adjusted) { x[14] = null; x[17] = null; }
    x[18] = b.contract; x[19] = b.adjusted;
    out.push(x);
  }
  return out;
}

/**
 * The rolls of a continuous series ending at the chart's own contract: the roll calendar's rows (oldest first) up to the
 * data clock's trade date, cut where the chain reaches `symbol` (a chart of an older contract ends at it; the newest
 * contract of the series is always the chart's, so today's tape joins it unadjusted). Null with a reason when the chart's
 * contract is not in the chain.
 */
export function rollsToContract(rows: { from: string; to: string; rollDate: string }[], symbol: string, clockDate: string): { rows: { from: string; to: string; rollDate: string }[] } | { error: string } {
  if (!rows.some(r => r.from === symbol || r.to === symbol)) return { error: symbol + ' is not a contract of the roll calendar: no continuous series' };
  const due = rows.filter(r => r.rollDate <= clockDate), out: typeof rows = [];
  for (const r of due) { if (r.from === symbol) break; out.push(r); if (r.to === symbol) break; }
  if (out.length && out[out.length - 1].to !== symbol) return { error: symbol + ' is not in the roll calendar\'s chain up to ' + clockDate + ': no continuous series ends at it' };
  return { rows: out };
}

/**
 * The continuous history of a day / week / month chart (docs/CHART.md#adjusted-history): the roll calendar's rows cut to end
 * at the chart's contract by the data clock (rollsToContract), each contract's daily rows (`fetch`, the desk's history
 * request) up to the clock only, buildContinuous, then continuousRows. `rollAt`: a roll date's switch instant (ms; the session
 * open of the roll date by the exchange calendar). Refusals come back as { error }.
 */
export async function continuousHistoryOf(o: { symbol: string; exchange: string; root: string; tickSize: number; clockMs: number; mode: 'unadjusted' | 'back' | 'ratio';
  rollRows: { from: string; to: string; rollDate: string; expiry?: string }[]; rollAt: (date: string) => number; fetch: (contract: string) => Promise<any[][]>;
  rule?: string; nextTradeDate?: (date: string) => string; intraday?: { fetch: (contract: string) => Promise<any[][]> } }) {
  const clockDate = tradingDate(o.exchange, o.clockMs), chain = rollsToContract(o.rollRows, o.symbol, clockDate); if ('error' in chain) return chain;
  const contracts = chain.rows.length ? [chain.rows[0].from, ...chain.rows.map(x => x.to)] : [o.symbol], rowsBy: Record<string, any[][]> = {}, bars: Record<string, any[]> = {};
  for (const c of contracts) {
    rowsBy[c] = (await o.fetch(c) || []).filter(x => x && x[6] != null && x[4] / 1000 <= o.clockMs); // nothing after the data clock (replay: no future data)
    bars[c] = rowsBy[c].map(x => ({ t: Math.floor(x[4] / 1000), o: x[6], h: x[7], l: x[8], c: x[9], v: x[10] }));
  }
  let rolls = chain.rows.map(x => ({ from: x.from, to: x.to, at: o.rollAt(x.rollDate) }));
  const extra: string[] = [];
  // The Sessions panel's volume rule (docs/SESSIONS.md#rolls): each roll on the trade date after the next contract's daily
  // volume first exceeds the current one's (rollByActivity, the panel's calculation), forced at the last trading day; only
  // decisions made by the data clock's trade date are used. The contract chain is the date rule's.
  if (o.rule === 'volume') {
    const act = rollByActivity(contracts.flatMap(c => rowsBy[c].map(x => ({ date: rowDate(x, o.exchange), contract: c, volume: x[10] }))), contracts,
      { field: 'volume', expiries: Object.fromEntries(o.rollRows.filter(x => x.expiry).map(x => [x.from, x.expiry!])), nextTradeDate: o.nextTradeDate ?? ((d: string) => d) });
    rolls = act.rolls.filter(r => r.effective <= clockDate).map(r => ({ from: r.from, to: r.to, at: o.rollAt(r.effective) }));
    if (rolls.length < chain.rows.length) return { error: 'volume rule: ' + (chain.rows.length - rolls.length) + ' roll(s) of the chain not decided by ' + clockDate + ' (' + (act.skipped.slice(0, 2).join('; ') || 'no volume crossover yet') + ')' };
    extra.push('rolls by the volume rule: ' + act.rolls.map(r => r.from + '→' + r.to + ' effective ' + r.effective + ' (' + r.reason + ')').join('; '));
  }
  const res: any = buildContinuous({ root: o.root, bars, rolls, mode: o.mode, tickSize: o.tickSize, untilMs: o.clockMs });
  if (res.error) return { error: res.error as string };
  const info = { label: res.label as string + (o.rule === 'volume' ? ' · volume rule' : ''), notes: [...res.notes as string[], ...extra], rolls: res.adjustments.map((a: any) => ({ from: a.from, to: a.to, atMs: a.at, diff: a.diff, ratio: a.ratio })) };
  if (!o.intraday) return { rows: continuousRows(res, rowsBy), ...info };
  // Intraday (docs/CHART.md#adjusted-history): each contract's own intraday rows over the time it is the series' contract,
  // [previous roll, this roll), transformed by the same daily adjustments (difference added / ratio multiplied by every later
  // roll's), the newest contract unadjusted; per-price rows and VWAP dropped from adjusted rows. Volume never adjusted.
  const out: any[][] = [], adj = res.adjustments as any[];
  for (let k = 0; k < contracts.length; k++) {
    const lo = k === 0 ? -Infinity : rolls[k - 1].at, hi = k < rolls.length ? rolls[k].at : Infinity;
    let add = 0, mul = 1; for (let j = k; j < adj.length; j++) { add += adj[j].diff ?? 0; mul *= adj[j].ratio ?? 1; }
    const adjusted = o.mode !== 'unadjusted' && k < adj.length, f = o.mode === 'back' ? (x: number) => x + add : o.mode === 'ratio' ? (x: number) => x * mul : (x: number) => x;
    for (const r of await o.intraday.fetch(contracts[k]) || []) {
      if (!r || r[6] == null) continue; const t = r[4] / 1000; if (t < lo || t >= hi || t > o.clockMs) continue;
      const x = r.slice(0, 18); while (x.length < 18) x.push(null);
      x[6] = f(r[6]); x[7] = f(r[7]); x[8] = f(r[8]); x[9] = f(r[9]); if (adjusted) { x[14] = null; x[17] = null; }
      x[18] = contracts[k]; x[19] = adjusted; out.push(x);
    }
  }
  out.sort((a, b) => a[4] - b[4]);
  return { rows: out, ...info, label: info.label + ' · intraday' };
}

/**
 * Exact prices of ratio-adjusted bars (F18.03): a history bar keeps grid ticks for its calculations (profiles, studies), and
 * also carries its exact open / high / low / close in ticks (price ÷ tick size, not rounded) from the rows it was built
 * from — the open of its first row, the high / low of the rows that made them, the close of its last row — for drawing and
 * the readout. Rows are matched by their start (index 4) and end (index 5).
 */
export function exactOhlc(bar: { sourceStart: number | null; highRow?: [number, number] | null; lowRow?: [number, number] | null; end: number }, rows: any[][], tickSize: number) {
  const byStart = new Map<number, any[]>(), byEnd = new Map<number, any[]>();
  for (const r of rows) { byStart.set(r[4], r); byEnd.set(r[5], r); }
  const o = bar.sourceStart != null ? byStart.get(bar.sourceStart) : null, h = bar.highRow ? byStart.get(bar.highRow[0]) : null, l = bar.lowRow ? byStart.get(bar.lowRow[0]) : null, c = byEnd.get(bar.end);
  if (!o || !h || !l || !c) return null;
  return { open: o[6] / tickSize, high: h[7] / tickSize, low: l[8] / tickSize, close: c[9] / tickSize };
}

/** Roll rules a chart's continuous series can use: the Sessions panel's choices (docs/SESSIONS.md#rolls). */
export const CHART_ROLL_RULES: [string, string][] = [['default', 'TradeDesk default date rule'], ['cal8', '8 calendar days before expiry'], ['bd5', '5 business days before expiry'], ['fnd2', '2 business days before first notice (est.)'], ['volume', 'Volume crossover (the Sessions panel\'s volume rule)']];
/** The date rule behind a rule key (the volume rule's contract chain uses the product's default date rule). */
export function chartRollRule(key: string | undefined, root: string): any {
  switch (key) {
    case 'cal8': return { kind: 'date', days: 8, unit: 'calendar', from: 'expiry' };
    case 'bd5': return { kind: 'date', days: 5, unit: 'business', from: 'expiry' };
    case 'fnd2': return { kind: 'date', days: 2, unit: 'business', from: 'first-notice' };
    default: return defaultRollRule(root);
  }
}


// ---- F18.04 symbol changes and mergers joined in the chart (docs/CHART.md#adjusted-history, DEFINITIONS #merger) ----------

export type SymbolJoin = { kind: 'symbol' | 'merger'; oldSymbol: string; newSymbol: string; exDate: string; ratio: number; cash: number };
/**
 * The joins that make `symbol`'s history (newest first): a symbol change or merger into `symbol` effective on or before
 * `clockDate` (a later one has not happened at the data clock), then the same for its old symbol with an earlier date, up
 * to 5 links. A symbol appearing twice ends the chain.
 */
export function symbolJoins(actions: any[], symbol: string, clockDate: string): SymbolJoin[] {
  const out: SymbolJoin[] = [], seen = new Set([String(symbol).toUpperCase()]);
  let sym = String(symbol).toUpperCase(), before = '9999-12-31';
  for (let k = 0; k < 5; k++) {
    const a = actions.filter(x => (x.type === 'symbol' || x.type === 'merger') && x.newSymbol === sym && x.exDate <= clockDate && x.exDate < before).sort((x, y) => y.exDate.localeCompare(x.exDate))[0];
    if (!a || seen.has(a.oldSymbol)) break;
    out.push({ kind: a.type, oldSymbol: a.oldSymbol, newSymbol: a.newSymbol, exDate: a.exDate, ratio: a.type === 'merger' ? a.ratio : 1, cash: a.type === 'merger' ? a.cash ?? 0 : 0 });
    seen.add(a.oldSymbol); sym = a.oldSymbol; before = a.exDate;
  }
  return out;
}
/**
 * One history across the joins (newest first, from symbolJoins): the chart symbol's own rows from the newest join's date,
 * each older symbol's rows from the next older join's date to the date it changed, tagged with their symbol (index 18).
 * A symbol change joins rows as they are (same company, another ticker). A merger joins the old symbol's rows only when the
 * new symbol has no rows before the merger date (a new company formed by it); its prices become new-share equivalents
 * (price − cash) ÷ ratio, volume × ratio (also VWAP and per-price rows), cumulative over older mergers. A merger into a symbol
 * with its own earlier history (an acquirer) is not joined — the acquirer's own history stands, stated.
 */
export function joinSymbolRows(rowsBy: Record<string, any[][]>, symbol: string, joins: SymbolJoin[], exchange: string): { rows: any[][]; notes: string[]; joined: SymbolJoin[] } {
  const notes: string[] = [], joined: SymbolJoin[] = [], own = rowsBy[String(symbol).toUpperCase()] || [];
  for (const j of joins) {
    const newer = joined.length ? rowsBy[j.newSymbol] || [] : own;
    if (j.kind === 'merger' && newer.some(r => rowDate(r, exchange) < j.exDate)) { notes.push('merger ' + j.oldSymbol + ' → ' + j.newSymbol + ' ' + j.exDate + ': not joined (' + j.newSymbol + ' has its own history before it — an acquirer\'s history stands)'); break; }
    joined.push(j);
    notes.push(j.kind === 'merger' ? 'merger ' + j.oldSymbol + ' → ' + j.newSymbol + ' from ' + j.exDate + ': ' + j.oldSymbol + ' as ' + j.newSymbol + '-share equivalents ((price − ' + j.cash + ') ÷ ' + j.ratio + ', volume × ' + j.ratio + ')' : 'symbol change ' + j.oldSymbol + ' → ' + j.newSymbol + ' from ' + j.exDate + ' joined');
  }
  if (!joined.length) return { rows: own, notes, joined };
  const out: any[][] = [];
  // Oldest first: symbol k's rows from the next older join's date to its own join's date, prices through every merger from it to the chart symbol.
  for (let k = joined.length - 1; k >= 0; k--) {
    const j = joined[k], lo = k + 1 < joined.length ? joined[k + 1].exDate : '';
    let p = (x: number) => x, v = 1; for (let m = k; m >= 0; m--) { const q = joined[m], prev = p; if (q.kind === 'merger') { p = (x: number) => (prev(x) - q.cash) / q.ratio; v *= q.ratio; } }
    const changed = v !== 1 || p(1) !== 1 || p(0) !== 0;
    for (const r of rowsBy[j.oldSymbol] || []) {
      const d = rowDate(r, exchange); if (d >= j.exDate || d < lo) continue;
      const x = r.slice(0, 18); while (x.length < 18) x.push(null);
      if (changed) {
        const px = (y: any) => typeof y === 'number' ? p(y) : y, vx = (y: any) => typeof y === 'number' && y >= 0 ? y * v : y;
        x[6] = px(r[6]); x[7] = px(r[7]); x[8] = px(r[8]); x[9] = px(r[9]); x[10] = vx(r[10]); x[12] = vx(r[12]); x[13] = vx(r[13]); x[14] = px(r[14]);
        if (Array.isArray(r[17])) x[17] = r[17].map(([pr, none, buy, sell]: number[]) => [p(pr), none * v, buy * v, sell * v]);
      }
      x[18] = j.oldSymbol; out.push(x);
    }
  }
  const from = joined[0].exDate;
  for (const r of own) if (rowDate(r, exchange) >= from) out.push(r);
  return { rows: out, notes, joined };
}

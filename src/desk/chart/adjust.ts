// History adjustments drawn in the main chart (docs/CHART.md#adjusted-history): the user's corporate actions on a US stock's
// history rows (F18.04; rules docs/SESSIONS.md#corporate-actions, factors from core/corporate-actions.mjs adjustBars) and a
// futures product's continuous series as the history of a day / week / month chart (F18.03; core/roll.mjs buildContinuous).
// Both are display copies: the provider's rows, the tape, depth and footprint of the actual instrument are never changed.
// Rows have the server's history layout (bars.ts historyBars): ['BAR', id, key, type, startUs, endUs, o, h, l, c, volume,
// trades, buy, sell, vwap, settle, date, profile | null]. Pure: tested without a browser.
import { adjustBars } from '../../core/corporate-actions.mjs';
import { tradingDate } from '../../core/session.mjs';
import { buildContinuous } from '../../core/roll.mjs';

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
  rollRows: { from: string; to: string; rollDate: string }[]; rollAt: (date: string) => number; fetch: (contract: string) => Promise<any[][]> }) {
  const clockDate = tradingDate(o.exchange, o.clockMs), chain = rollsToContract(o.rollRows, o.symbol, clockDate); if ('error' in chain) return chain;
  const contracts = chain.rows.length ? [chain.rows[0].from, ...chain.rows.map(x => x.to)] : [o.symbol], rowsBy: Record<string, any[][]> = {}, bars: Record<string, any[]> = {};
  for (const c of contracts) {
    rowsBy[c] = (await o.fetch(c) || []).filter(x => x && x[6] != null && x[4] / 1000 <= o.clockMs); // nothing after the data clock (replay: no future data)
    bars[c] = rowsBy[c].map(x => ({ t: Math.floor(x[4] / 1000), o: x[6], h: x[7], l: x[8], c: x[9], v: x[10] }));
  }
  const res: any = buildContinuous({ root: o.root, bars, rolls: chain.rows.map(x => ({ from: x.from, to: x.to, at: o.rollAt(x.rollDate) })), mode: o.mode, tickSize: o.tickSize, untilMs: o.clockMs });
  if (res.error) return { error: res.error as string };
  return { rows: continuousRows(res, rowsBy), label: res.label as string, notes: res.notes as string[], rolls: res.adjustments.map((a: any) => ({ from: a.from, to: a.to, atMs: a.at, diff: a.diff, ratio: a.ratio })) };
}


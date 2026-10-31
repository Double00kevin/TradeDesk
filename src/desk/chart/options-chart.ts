// Options studies on the price chart (docs/CHART.md#options-on-chart): the F14.04 / E29 TD Hedging Profile as a price-pane
// side column, the E28 TD GEX Heatmap as an overlay of the plot, and the Call/Put Volume pane's choice between the live
// Schwab option-subset flow and the chain-sample increments. Definitions: docs/DEFINITIONS.md#td-hedging and
// #td-gex-heatmap (TradeDesk's own, classic). The calculations are the shared ones (core/hedging.mjs, core/gex-heatmap.mjs,
// core/gex.mjs — the gamma panel's); this module only selects inputs, places results on the chart's price / time axes and
// keeps the no-future-data rule. Pure: tested without a browser.
import { selectChain, unpackChain, anchorChain, nyDateOf, zonedTimeMs } from '../../core/gex.mjs';
import { hedgingProfile, hedgingCaption } from '../../core/hedging.mjs';
import { heatScale } from '../../core/gex-heatmap.mjs';
import { toTick } from '../../core/instrument.mjs';

/** The chain selection the definitions name as the default (the desk's `selectNear`: 2 expiries, 40 strikes, ≤ 45 days). */
export const CHART_CHAIN_SELECTION = { expiries: 'near', strikes: 'count', count: 40, pct: 5, minDte: 0, maxDte: 45 };

export type ChartInst = { tickSize: number; exchange?: string; pointValue?: number; priceDecimals?: number };
export type HedgingRow = { tick: number; price: number; x: number; change: number; changeFutures: number | null; cls: string };
export type ChartHedging =
  | { status: 'ok'; rows: HedgingRow[]; crossings: { tick: number; price: number }[]; spotTick: number | null; caption: string; asOf: number | null; cls: string; units: string; model: string; used: number; excluded: any; band: number; source: string; ratio: number; snapshotAt: number; choice: string }
  | { status: 'unavailable'; reason: string };

/**
 * The TD Hedging Profile of a chain reply (the gamma panel's request `gex-chain`: live, or for a replay the capture at or
 * before its clock) on a chart: the shared calculation with the definition's defaults (Black–Scholes for Schwab stock / ETF
 * chains, Black-76 for options on the future; r = q = 0; S0 ± 5 % in 41 points), every grid price projected onto the chart's
 * instrument by the reply's ratio and placed on its tick grid. `clockMs`: the chart's data clock — a chain captured after it
 * is refused (no hindsight; the server already caps a replay's request there).
 */
/**
 * The gamma panel's chain selection and carry for a market (docs/CHART.md#options-on-chart): the hedging column and the
 * E28 overlay follow them when a gamma panel shows that market; otherwise the definition's defaults (CHART_CHAIN_SELECTION,
 * r = q = 0). `from` names which applies (shown in the column's hover and the overlay's note).
 */
export type GammaChoice = { sel: typeof CHART_CHAIN_SELECTION; r: number; q: number; from: 'gamma panel' | 'definition default' };
export function gammaChoiceOf(c: { sel?: any; r?: number; q?: number } | null | undefined): GammaChoice {
  const ok = c && c.sel && typeof c.sel === 'object';
  return ok ? { sel: { ...CHART_CHAIN_SELECTION, ...c!.sel }, r: Number.isFinite(c!.r) ? Number(c!.r) : 0, q: Number.isFinite(c!.q) ? Number(c!.q) : 0, from: 'gamma panel' }
    : { sel: CHART_CHAIN_SELECTION, r: 0, q: 0, from: 'definition default' };
}
/** One line naming the selection and carry used. */
export function gammaChoiceText(g: GammaChoice) {
  const s: any = g.sel, pct = (x: number) => +(x * 100).toFixed(2) + ' %';
  return (g.from === 'gamma panel' ? 'gamma panel\'s selection: ' : 'default selection: ') + 'expiries ' + s.expiries + ', ' + (s.strikes === 'count' ? s.count + ' strikes' : s.strikes === 'pct' ? '± ' + s.pct + ' %' : 'all strikes') + ', DTE ' + s.minDte + '–' + s.maxDte + ' · carry r ' + pct(g.r) + ' / q ' + pct(g.q);
}

export function chartHedging(reply: any, inst: ChartInst | null, clockMs: number, choice: GammaChoice = gammaChoiceOf(null)): ChartHedging {
  if (!inst) return { status: 'unavailable', reason: 'no instrument' };
  if (!reply?.chain) return { status: 'unavailable', reason: 'needs an option chain with IV (' + (reply?.note || 'no chain yet') + ')' };
  const chain = anchorChain(Array.isArray(reply.chain.contracts) ? reply.chain : unpackChain(reply.chain)); // the same anchor price as the panel and the server levels (docs/OPTIONS.md §7)
  if (!(chain.capturedAt <= clockMs)) return { status: 'unavailable', reason: 'the chain was captured after the chart\'s data clock: not used (no hindsight)' };
  const ratio = reply.ratio > 0 ? reply.ratio : 1, model = chain.source === 'schwab' ? 'bs' : 'black76';
  const fut = chain.source === 'schwab' && inst.exchange && inst.exchange !== 'US' && reply.ratio > 0 && (inst.pointValue ?? 0) > 0 ? { ratio: Number(reply.ratio), pointValue: Number(inst.pointValue) } : null;
  const picked = selectChain(chain, choice.sel);
  const hp: any = hedgingProfile(picked.contracts, { spot: chain.spot, asOf: chain.capturedAt, model, r: choice.r, q: choice.q, underlyingPointValue: chain.underlyingPointValue ?? 1, project: (x: number) => x * ratio, futures: fut });
  if (hp.status !== 'ok') return { status: 'unavailable', reason: hp.reason };
  const rows: HedgingRow[] = hp.grid.map((g: any) => ({ tick: toTick(inst, g.price), price: g.price, x: g.x, change: g.change, changeFutures: g.changeFutures, cls: g.cls })).sort((a: HedgingRow, b: HedgingRow) => b.price - a.price);
  return { status: 'ok', rows, crossings: hp.crossings.map((c: any) => ({ tick: toTick(inst, c.price), price: c.price })), spotTick: toTick(inst, chain.spot * ratio), caption: hedgingCaption(hp.asOf), asOf: hp.asOf, cls: hp.atSpot.cls,
    units: hp.units, model, used: hp.used, excluded: hp.excluded, band: hp.band, source: chain.source, ratio, snapshotAt: chain.capturedAt, choice: gammaChoiceText(choice) };
}

/** Row bands of the hedging column: each grid price's tick and the half-distance to its neighbours (ticks), for drawing and hover. */
export function hedgingBands(rows: HedgingRow[]): { row: HedgingRow; hi: number; lo: number }[] {
  return rows.map((row, i) => {
    const up = i > 0 ? rows[i - 1].tick : null, dn = i < rows.length - 1 ? rows[i + 1].tick : null;
    const half = (a: number | null, b: number | null) => a !== null ? Math.abs(a - row.tick) / 2 : b !== null ? Math.abs(row.tick - b) / 2 : 0.5;
    return { row, hi: row.tick + half(up, dn), lo: row.tick - half(dn, up) };
  });
}

export type HeatTile = { strike: number; price: number | null; value: number };
export type HeatBucket = { start: number; end: number; final: boolean; capturedAt: number | null; tiles: HeatTile[] };
export type HeatOverlayCell = { start: number; end: number; tick: number; hi: number; lo: number; value: number; strike: number; capturedAt: number; final: boolean };

/**
 * E28 tiles placed on the chart: every bucket with a capture at or before the data clock (blank buckets stay blank — never
 * carried forward), each tile at its projected price on the chart's tick grid, spanning half the distance to the
 * neighbouring strikes of the same bucket. A bucket whose capture lacks the futures ratio has no projected prices and is
 * left out (counted in `unplaced`). Buckets after the clock or ending after it are provisional (`final` false).
 */
export function heatOverlayCells(buckets: HeatBucket[], inst: ChartInst, clockMs: number): { cells: HeatOverlayCell[]; unplaced: number; later: number } {
  const cells: HeatOverlayCell[] = []; let unplaced = 0, later = 0;
  for (const b of buckets || []) {
    if (b.capturedAt == null) continue;
    if (b.capturedAt > clockMs || b.start > clockMs) { later++; continue; } // no hindsight
    const placed = b.tiles.filter(t => t.price != null && Number.isFinite(t.price)).map(t => ({ t, tick: toTick(inst, t.price!) })).sort((x, y) => y.tick - x.tick);
    if (!placed.length && b.tiles.length) { unplaced++; continue; }
    placed.forEach((p, i) => {
      const up = i > 0 ? placed[i - 1].tick : null, dn = i < placed.length - 1 ? placed[i + 1].tick : null;
      const gap = up !== null && dn !== null ? Math.min(up - p.tick, p.tick - dn) : up !== null ? up - p.tick : dn !== null ? p.tick - dn : 2;
      cells.push({ start: b.start, end: b.end, tick: p.tick, hi: p.tick + gap / 2, lo: p.tick - gap / 2, value: p.t.value, strike: p.t.strike, capturedAt: b.capturedAt!, final: b.final && b.end <= clockMs });
    });
  }
  return { cells, unplaced, later };
}
/** The symmetric colour scale over the tiles in view (± the largest |value|; the gamma panel's heatScale on the visible prices). */
export function heatOverlayScale(buckets: HeatBucket[], lowPrice: number, highPrice: number) { return heatScale(buckets, { low: lowPrice, high: highPrice }); }

/**
 * The Call/Put Volume pane's series (F14.07 / E32; docs/OPTIONS.md §15): the live Schwab near-ATM option subset's unsigned
 * per-minute call / put volume (`liveOptions.flow`, LEVELONE_OPTIONS increments) when the gamma result carries rows for it,
 * else the chain-sample increments (`series`). Never both: the subset and the whole selection are different populations.
 */
export function optionVolumeSource(g: any): { series: any | null; source: 'live' | 'chain' | 'none'; note: string; from: number | null; symbols: number | null } {
  const flow = g?.liveOptions?.flow;
  if (flow && Array.isArray(flow.rows) && flow.rows.length && Array.isArray(flow.fields)) {
    const it = flow.fields.indexOf('t');
    return { series: flow, source: 'live', from: flow.rows[0][it] ?? null, symbols: g.liveOptions.symbols ?? null,
      note: 'live subset: unsigned call / put contract volume per minute on ' + (g.liveOptions.symbols ?? '?') + ' near-ATM contracts (Schwab level 1; no aggressor side)' };
  }
  if (g?.series) return { series: g.series, source: 'chain', from: null, symbols: null, note: 'chain samples: volume increments between chain polls (whole selection)' };
  return { series: null, source: 'none', from: null, symbols: null, note: '' };
}

// ---- option panes over past days (residuals-final item 2; docs/OPTIONS.md §15, DEFINITIONS #residuals-final) ---------------
const DAY_MS = 86400e3;
/**
 * The range of earlier New York days a chart's option panes ask the server for (request `gex-series`, built from TradeDesk's
 * own stored chain captures): from the chart's first bar to the end of the day before the data clock's New York day (that
 * day comes from the gamma result's own series, live or the replay's, already capped at the clock). At most the 3 days the
 * server serves (the earliest days are dropped). null: the chart starts on the clock's day (nothing earlier to ask for).
 */
export function optionPastRange(firstBarMs: number | null | undefined, clockMs: number): { from: number; until: number } | null {
  if (firstBarMs == null || !Number.isFinite(firstBarMs) || !Number.isFinite(clockMs)) return null;
  const dayStart = zonedTimeMs(nyDateOf(clockMs), 0, 0), until = dayStart - 1;
  if (!(firstBarMs <= until)) return null;
  return { from: Math.max(firstBarMs, until - 3 * DAY_MS + 1), until };
}
type Series = { date: string; fields: string[]; rows: (number | null)[][] } | null | undefined;
/**
 * The series an option pane reads: the earlier days' rows (`past`, from gex-series) before the first row of the current
 * series, then the current series' rows — every row at or before the data clock `clockMs` (no future data, even if a reply
 * was built for a later clock). Rows of `past` are mapped to the current series' field order by name. Each New York day keeps
 * its own first increment null (the server starts every day fresh), so the join adds no volume across days.
 */
export function joinOptionSeries(past: Series, current: Series, clockMs: number): Series {
  const fields = current?.fields ?? past?.fields; if (!fields) return current ?? null;
  const it = fields.indexOf('t'), cur = (current?.rows ?? []).filter(r => (r[it] as number) <= clockMs);
  if (!past?.rows?.length) return current ? { ...current, rows: cur } : null;
  const map = fields.map(f => past.fields.indexOf(f)), pt = past.fields.indexOf('t'), first = cur.length ? (cur[0][it] as number) : Infinity;
  const early = past.rows.filter(r => (r[pt] as number) < first && (r[pt] as number) <= clockMs).map(r => map.map(k => k < 0 ? null : r[k]));
  early.sort((a, b) => (a[it] as number) - (b[it] as number));
  return { date: current?.date ?? past.date, fields, rows: [...early, ...cur] };
}

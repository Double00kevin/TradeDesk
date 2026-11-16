// Canvas chart: candles / footprint / bars / line, liquidity heatmap, big-trade bubbles,
// studies, lower panes, per-bar stats grid, right-side profile columns and drawings.
// X is bar-index space (variable-duration bars supported); Y is the instrument tick grid.

import { Bar, BarBuilder, historyBars, periodHistoryBars, joinPeriodBars, overshoot, readSpec, isIntraday, specLabel, dateStartUs } from '../bars';
import { barState, progressText, prevSessionClose, prevSessionCloseFrom, candleTone, volumeWidths, exchangeDate, seriesPalette, readSeriesColors, silentTapeHalt, wrapLines } from './series';
import { FLAG, Tape } from '../../core/tape.mjs';
import { inspectBar, inspectionHtml, type BarInspection, type StudyAt } from './inspect';
import { pointsNeeded, channelLine, lineTickAt, fibRetracement, fibProjection, fanRays, rewardRisk, firstTouch, boxProfile, type Pt } from './drawings';
import type { MarketStore, GexResult } from '../store';
import { readHeatSettings, chooseResolution, heatScaleOf, heatCoverage, HeatFrames, HEAT_ROW_FILTERED, HEAT_ROW_ASK } from '../../core/heat-view.mjs';
import { smoothSeries } from '../../core/regime.mjs';
import { flowBars, FLOW_LABELS } from '../../core/heat-flow.mjs';
import { regimeOf, regimeDisplayOf, flowOf, paletteLuts, regimeCellPaint } from './heat-derived';
import { regimeDisplayText, REGIME_STATES } from '../../core/regime.mjs';
import { formatTick, formatVolume, toTick, gridBands } from '../../core/instrument.mjs';
import { bandOrdinal, ordinalIndex, snapToBand, bandStepLcm } from '../../core/band-grid.mjs';
import { bandSpreadFor } from './band-spread';
import { segmentStart, exchangeClock, tradingDate, rthWindow, sessionKey, sessionStart as sessionOpenOf } from '../../core/session.mjs';
import { historyEndS, historyFetchNotes, HISTORY_GAP_US } from './history';
import { vwapConfig, anchorToUs, anchorText, vwapCoverage } from '../../core/vwap.mjs';
import { theme, rgba, rangeColor, heatLut, onTheme } from '../theme';
import { BigTradeTracker, bubbleRadius, readBubbleSettings, signalShown } from '../../core/tapeflow.mjs';
import { VwapKeeper } from '../../core/indicators.mjs';
import { barQuality, vwap, ema, sma, cvd, profile, finishProfile, barStats, sessionStats, STAT_DEFS, higherTimeframe, sessionBucket, unfinished, imbalanceZones, unfinishedLevels, type Profile, type Stat, type SessionStat } from '../studies';
import { footprintCells, footprintImbalances, footprintPoc, dominantSide, cellNumber, formatCount, histogramSpans, filterText, readFootprintSettings, footprintPalette, type FootprintCells } from '../footprint';
import { resetSegmentStart, resetText, readReset } from '../resets';
import { tpoLoadedFrom, tpoLevels, type TpoLevels, tpoIb, tpoNakedPocs, tpoCompositeNaked, lastObservationUs, type TpoIb, type TpoNaked, tpoScopeProfile, tpoKeyInfo, TPO_KEY_BASE, tpoDigest, tpoValueArea, readTpoSettings, tpoSplit, tpoSplitWindow, tpoSplitDigest, type TpoResult, type TpoValueArea, type TpoSplitColumn, type TpoWindow, type TpoScoped, type TpoUnit, type TpoNote } from '../tpo';
import { profileLayout, datesLayout, rangesLayout, swingsLayout, barsProfile, developingWholeBars, developingKeys, sizeFilteredProfile, variantRows, variantValue, variantMax, readLayoutSettings, layoutDigest, layoutLevels, rowRatio, rowImbalances, type DrawnProfile, type VariantRow, type LayoutNote, type LayoutSettings, type ProfileLevels } from '../profiles';
import { sessionLevels, nakedLevels, volumeNodes, readLevelSettings, type LevelsCache, type NakedKind, type LevelNote } from '../levels';
import { computeIb, ibDigest, readIbSettings, parseIbMultiples, ibExtensions, ibExtensionsDigest, type IbResult } from '../ib';
import type { ChartConfig, Drawing, DrawingType, StudyConfig } from './types';
import { frameLoop } from '../frame';
import { renderInfo, type RenderInfo } from '../render-info';
import { fitScale, initialManualScale } from './scale';
import { computeStudy, studyDef, needsPriceInput, checkStudyParams, studyParams, isPriceUnit } from '../../core/studylib.mjs';
import { mboSourcePart, parseMonitoredPrices, syncStudyPanes, libPlace, libInputUnit, libDisplayValues, deepDeltaConfig, STUDY_DEFS, isDrawn, outputStyle, studyTitle, keptStateIds, pruneInstanceCaches, chartOutputUnit, dashPattern, OPTION_PANES, LICENSED_PANE_NOTE, optionPaneValues, SUMMARY_REGIME_BAND } from './study-defs';
import { deepDelta } from '../../core/deepdelta.mjs';
import { barsWithoutAuctions, auctionScanner, maskedTape, readAuctionSetting } from './auction-bars';
import { overlayLine, readOverlaySettings, overlayHistory, type OverlayLine, type OverlayHistoryBar } from './overlay-symbol';
import { chartHedging, gammaChoiceOf, gammaChoiceText, hedgingBands, heatOverlayCells, heatOverlayScale, optionVolumeSource, joinOptionSeries, type ChartHedging, type HeatBucket } from './options-chart';
import { adjustHistoryRows, exactOhlc, symbolJoins, joinSymbolRows, type CorporateMode, type SymbolJoin } from './adjust';
import { sessionImbalanceEdge } from './edge-marks';
import { LabelSpace, markGlyph, markPaths, markShape, fitLabelX, glyphBox, GLYPH_STACK, GLYPH_HALO_ALPHA, GLYPH_PLATE_ALPHA, MIN_BAND_W, MIN_BAND_H, LABEL_PRIO, LABEL_PAD, LABEL_CHIP_ALPHA, COMPACT_SPAN, compactLabel, type Box, type LabelSpot } from './mark-labels';
import { legLabel } from '../../core/ownstudies.mjs';
import { volumeSeries, minuteVolumeBars } from '../../core/volumestudy.mjs';
import { onBandGrid } from '../../core/reference.mjs';
import { featureState, gammaFeatureState, regimeUnavailableText, REGIME_SCHWAB_BOOKS_TEXT } from '../../core/capabilities.mjs';
import { mboSeries, mboNeedsBook, MBO_REASON } from '../../core/rule-inputs.mjs';
import { OWN_STUDIES } from '../../core/ownstudies.mjs';
import { confirmedSnapshot, diffSnapshots, applyRevisions, type Snapshot, type Revisions } from './revisions';

/** Input series of a study-library study from bar values (src: close/open/high/low/hl2/hlc3/ohlc4/volume/delta/trades). */
export function chartSource(bars: Bar[], src: string): (number | null)[] {
  return bars.map(b => src === 'hl2' ? (b.high + b.low) / 2 : src === 'hlc3' ? (b.high + b.low + b.close) / 3 : src === 'ohlc4' ? (b.open + b.high + b.low + b.close) / 4 : src === 'delta' ? (b.noAggressor ? null : b.delta) : (b as any)[src] ?? null);
}
/** Outputs of an overlay study that are not prices (drawn in no price line). */
const NOT_PRICE = new Set(['trend', 'dir', 'slope', 'adr', 'signal', 'fill', 'count', 'gap', 'leg', 'lastLeg']);

type Rect = { x: number; y: number; w: number; h: number };
type Layout = { width: number; height: number; plot: Rect; axis: Rect; time: Rect; panes: Rect[]; stats: Rect | null; profiles: Rect[]; regime: Rect | null };

/**
 * TD Wall band thickness (DEFINITIONS E10 "thickness by peak size", TradeDesk rule): w = peak ÷ the wall's size threshold;
 * 2 px at w ≤ 1 rising linearly to 14 px at w ≥ 5, whatever the zoom (the band stays centred on the wall price).
 */
export function wallBandPx(w: number) { return 2 + 12 * Math.min(1, Math.max(0, (w - 1) / 4)); }
/**
 * A grouped footprint row's size as the hover states it (F17.02): its rt grid ticks; with variable tick bands, the
 * tradable prices of their bands inside the row (bandTickCount's grid), e.g. "4 ticks" or "2 prices (4 grid ticks)".
 */
export function rowTickText(inst: any, key: number, rt: number) {
  let n = 0; for (let k = key; k < key + rt; k++) if (onBandGrid(inst, k)) n++;
  return n === rt ? rt + ' ticks' : n + ' price' + (n === 1 ? '' : 's') + ' (' + rt + ' grid ticks)';
}
/** A floating profile's settings as session-profile layout settings (its scope's layout; ranges and sessions combined). */
export function floatLayout(s: Record<string, any>) {
  const scope = String(s.scope || 'visible');
  return { layout: scope === 'latest' ? 'latest' : scope === 'composite' ? 'composite' : scope === 'ranges' ? 'ranges' : 'visible', sessions: s.sessions ?? 3, ranges: s.ranges ?? '', combine: true, variant: s.variant || 'volume', vaPercent: s.vaPercent ?? 70, color: s.color || '', placement: 'start' };
}
/** A bar's open / high / low / close in ticks for drawing: exact (ratio-adjusted continuous rows) when carried, else its grid ticks. */
export function ohlcOf(b: Bar): { open: number; high: number; low: number; close: number } { return (b as any).exact ?? b; }
/** An exact price for display: up to 6 decimals, trailing zeros dropped (never rounded to the tick grid). */
export function exactPriceText(p: number) { return String(+p.toFixed(6)); }
/** Book / signal studies (bookStudyRefresh): ids, and the recompute throttle (ms of wall time). */
const BOOK_STUDIES = new Set(['tdwall', 'tdreload', 'tdscan', 'tdtracker']), SIGNAL_STUDIES = new Set(['tdstops', 'tdicestop']);
export const BOOK_STUDY_MS = 500;
const AXIS_W = 66, HEADER_H = 18, TIME_H = 22, STAT_ROW = 15, REGIME_H = 7, FONT = '11px "Segoe UI", system-ui, sans-serif', FONT_SMALL = '10px "Segoe UI", system-ui, sans-serif';
const PANE_LABELS: Record<string, string> = { volume: 'Volume', delta: 'Delta', cvd: 'Cumulative delta', cvdh: 'Cumulative delta (histogram)', trades: 'Trades', deltaPct: 'Delta %', speed: 'Book speed (updates/s)', spread: 'Spread (ticks, mean per bar)', liqflow: 'Liquidity added − removed (contracts)' };
/** Short names of a lower pane's values in its status line and axis captions (round 6 review: TD Pace's "−1.08 / −0.17 / 18.00 / 16.60" were unlabelled), by library id and output key — the study's own output names (DEFINITIONS#td-pace I, P, r, b). */
const PANE_VALUE_NAMES: Record<string, Record<string, string>> = { tdpace: { I: 'I', P: 'P', r: 'rate', b: 'baseline' } };

/** A linked crosshair's instrument and price: shown by charts of the same instrument only (docs/CHART.md#inspection). */
export type CrosshairAt = { key: string; tick: number | null };
export type DrawingStyle = { name?: string; color?: string; width?: number; dash?: number; fill?: number; textSize?: number; extend?: boolean };
export type ChartHost = { drawingStyle?: (type: DrawingType) => DrawingStyle | null; requestHistory: (store: MarketStore, days: number, seconds: number, endS: number, opts?: { profile?: boolean }) => Promise<any[]>; onConfig: (c: ChartConfig) => void; onCrosshair?: (time: number | null, at?: CrosshairAt) => void; onInspect?: (info: BarInspection | null) => void; alertLevels?: () => { tick: number; label: string }[]; markers?: () => { time: number; tick: number; side: number; label: string; color?: string }[]; gex?: () => GexResult | null;
  /** True while the host watches this market's gamma but the service has not answered yet (the gamma feature is loading, not disabled). */
  gexPending?: () => boolean;
  /** The option chain behind the TD Hedging Profile column (the gamma panel's `gex-chain` reply: live, or a replay's capture ≤ its clock). */
  optionChain?: () => any | null;
  /** The Overlay Symbol's market store (config.overlay; the panel watches it), or null while none is received (residuals-final item 6). */
  overlayStore?: () => MarketStore | null;
  /** Option series of the earlier New York days from `fromMs` (the chart's first bar) — the server's `gex-series` reply, or null while none (residuals-final item 2). */
  optionHistory?: (fromMs: number) => { series: any; note?: string } | null;
  /** The gamma panel's chain selection and carry for this market (null: none shows it; the definition's defaults apply). */
  gammaChoice?: () => { sel?: any; r?: number; q?: number } | null;
  /** E28 TD GEX Heatmap buckets for the overlay (the gamma panel's `gex-heatmap` reply; a replay's capped at its clock). */
  gexHeat?: () => { buckets: HeatBucket[]; note?: string; underlying?: string | null; projectedTo?: string | null; missingRatio?: number; bucketMs?: number } | null;
  /** The exchange calendar's market state at the store's clock (desk/market-state.ts; the exchange's mode wins when received). */
  marketState?: () => { state: string; phase?: string | null; reason?: string | null; source?: string } | null;
  /** The market's data clock (µs; dom.ts domClockUs): replay → its position (also through a recorded stall), live → now. TD Regime freshness uses it. */
  dataClockUs?: () => number;
  /** The market's capability matrix (core/capabilities.mjs capabilityMatrix; F17.03 disabled-feature reasons). */
  capabilities?: () => any | null;
  /** Tick history of N earlier sessions (F06.04; the hub's 'tick-history' reply, DEFINITIONS #tick-history). */
  requestTickHistory?: (store: MarketStore, sessions: number) => Promise<{ sessions: any[]; truncated: boolean; total: number; limits: any }>;
  /** Another symbol's history rows of the same window (symbol changes / mergers into a stock, F18.04). */
  requestSymbolHistory?: (store: MarketStore, symbol: string, days: number, seconds: number, endS: number) => Promise<any[]>;
  /** The user's corporate-actions table (Sessions panel; core/corporate-actions.mjs readActions form). */
  corporateActions?: () => any[];
  /** A continuous series of the chart's product as day / week / month history rows (docs/CHART.md#adjusted-history). */
  continuousHistory?: (store: MarketStore, mode: 'unadjusted' | 'back' | 'ratio', days: number, endS: number, opts?: { seconds?: number; rule?: string }) => Promise<{ rows: any[]; label: string; notes: string[]; rolls: { from: string; to: string; atMs: number; diff: number | null; ratio: number | null }[] } | { error: string }>;
};

/** Where the TPO column's parts were last drawn: the newest slice's split / combined areas and every slice (scope "multiple"). */
type TpoGeom = {
  split: null | { x: number; w: number; x0: number; cell: number; from: number; count: number; hidden: number; later: number; n: number };
  combined: null | { x: number; w: number };
  units: { x: number; w: number; i: number; split: TpoGeom['split']; combined: TpoGeom['combined'] }[];
};
/** The first n prints of a tape, as the bar builder reads them (length and the column arrays; nothing copied). */
function sliceTape(t: any, n: number): any { return { length: n, time: t.time, tick: t.tick, size: t.size, side: t.side, flags: t.flags }; }
/** The volume of a tape's counted prints in [fromUs, toUs), and whether any of them is price-only (no trade size). */
function tapeVolume(t: any, fromUs: number, toUs: number) { let volume = 0, priceOnly = false; for (let i = t.lowerBound(fromUs), e = toUs === Infinity ? t.length : t.lowerBound(toUs); i < e; i++) { const f = t.flags[i]; if (f & FLAG.PRICE_ONLY) priceOnly = true; if (!(f & FLAG.CANCELLED)) volume += t.size[i]; } return { volume, priceOnly }; }

export class Chart {
  readonly canvas = document.createElement('canvas');
  readonly overlay = document.createElement('canvas');
  readonly readout = document.createElement('div');
  readonly tooltip = document.createElement('div');
  private ctx: CanvasRenderingContext2D; private octx: CanvasRenderingContext2D;
  store: MarketStore | null = null;
  private builder: BarBuilder; private history: Bar[] = []; bars: Bar[] = [];
  private seenVersion = -1; private seenResets = -1; private seenHeat = -1; private seenSignals = -1; private historyKey = ''; private seenSession = -1;
  view = { rightIndex: 0, spacing: 8, top: 0, tickPx: 4, follow: true };
  layout!: Layout;
  private dpr = 1; private dirty = true; private overlayDirty = true; private raf = 0; private disposed = false;
  private hover: { x: number; y: number } | null = null;
  private drag: any = null;
  /** Zoom selection in progress (CSS px, docs/CHART.md#inspection). */
  zoomBox: { x0: number; y0: number; x1: number; y1: number } | null = null;
  tool: DrawingType | null = null; private draft: Drawing | null = null; selected: string | null = null;
  private undo: Drawing[][] = []; private redo: Drawing[][] = [];
  private lut = heatLut(theme()); private offTheme: () => void;
  private cache: { sessionProfile?: Profile; sessionProfileVersion?: number | string; studies?: any; sessionStats?: SessionStat[]; resetProfile?: Profile; tpo?: { key: string; scoped: TpoScoped | null; naked?: { key: string; value: { levels: TpoNaked[]; notes: TpoNote[] } } } } = {};
  /** Per-bar TPO contributions (unchanged bars are not recomputed each frame). */
  private tpoMemo = new WeakMap<Bar, any>();
  /** Where the TPO column's parts were last drawn (split columns and combined profile): used by the hover. */
  private tpoGeom: TpoGeom = { split: null, combined: null, units: [] };
  /** Split TPO columns scrolled back from the newest (view state, not saved; ../tpo.ts tpoSplitWindow). */
  tpoSplitOffset = 0;
  /** Side-by-side TPO sessions (scope 'multiple') scrolled back from the newest (view state, not saved; F09.06 residual). */
  tpoMultiOffset = 0;
  private tpoSplitCache = new WeakMap<TpoResult, TpoSplitColumn[]>();
  crosshairTime: number | null = null;
  /** Time (µs) shown by another chart in the same link group; drawn as a vertical line when this chart is not hovered. */
  private linkedTime: number | null = null; private emittedTime: number | null = null; private emittedTick: number | null = null; private linkedTick: number | null = null; private inspectedIndex = -1;
  syncNow() { return this.syncData(); } // bars up to date without drawing: an Inspector opened from a chart in a hidden tab (workspace step 10c)
  /** The inspection record of bar i (docs/CHART.md#inspection; ./inspect.ts). */
  inspect(i: number): BarInspection | null {
    const s = this.store, bar = this.bars[i]; if (!s || !bar) return null;
    const spec = this.config.spec, state = barState(spec, this.bars, i, this.clock(), this.sessKey());
    // Time bars: durationUs is the period (labelled so); the statistics grid's duration (bar start to last print) is inspectBar's spanUs.
    const duration = bar.history ? null : spec.kind === 'time' ? this.barDuration(i) : bar.trades ? bar.end - bar.start : null;
    return inspectBar({ bar, index: i, market: s.id.split('|')[1] || s.id, spec: specLabel(spec), state, tape: s.tape, tickSize: s.inst.tickSize, decimals: s.inst.priceDecimals ?? 2, replayClockUs: s.replayAt?.clockUs ?? null,
      durationUs: duration, durationIsPeriod: !bar.history && spec.kind === 'time', studies: this.studiesAt(i), threshold: typeof this.config.bubbles.threshold === 'number' ? this.config.bubbles.threshold : null, periodBars: spec.kind === 'period' });
  }
  /** The chart's line-study values at bar i: moving averages and VWAPs as prices, library studies in their display units. */
  studiesAt(i: number): StudyAt[] {
    const vals = this.studyValues(), out: StudyAt[] = [], at = (a: any) => Array.isArray(a) && a[i] != null && Number.isFinite(a[i]) ? a[i] : null;
    for (const st of this.config.studies) {
      if (!st.enabled) continue; const v = vals[st.id]; if (!v) continue;
      // A renamed instance shows its name; a hidden one (computed, not drawn) is marked (docs/STUDIES.md#instances).
      const named = (base: string) => (st.name?.trim() ? st.name.trim() : base) + (st.hidden ? ' (hidden)' : '');
      if (st.type === 'ema' || st.type === 'sma') out.push({ label: named(st.type.toUpperCase() + ' ' + (st.settings.length || (st.type === 'ema' ? 20 : 50))), values: [['', at(v)]], unit: 'price' });
      else if ((st.type === 'vwap' || st.type === 'vwapx') && v.mid) out.push({ label: named(st.type === 'vwap' ? 'VWAP' : 'VWAP (' + (st.settings.mode || 'custom') + ')') + (v.coverage && !v.coverage.complete ? ' ⚠ ' + v.coverage.text : ''), values: [['', at(v.mid)], ...(v.upper || []).map((u: any, j: number) => ['+' + (j + 1), at(u)] as [string, number | null]), ...(v.lower || []).map((l: any, j: number) => ['−' + (j + 1), at(l)] as [string, number | null])], unit: 'price' });
      else if (this.libIdOf(st.type) && v.values && v.def) {
        const shown = libDisplayValues(st.type, st.settings, v.values, this.store?.inst.tickSize || 1, this.config.studies).values;
        const marks = ((v.values._marks ?? []) as any[]).filter(m => m.index === i && m.known < this.bars.length && m.label).map(m => String(m.label)); // full labels (drawn short at narrow zoom: round 6)
        const bands = this.libIdOf(st.type) === 'tdconfluence' ? this.confluenceBandsAt(v.values, i) : [];
        out.push({ label: named(v.def.label), values: Object.keys(shown).map(k => [k, at(shown[k])] as [string, number | null]), unit: 'none', ...(marks.length ? { marks } : {}), ...(bands.length ? { bands } : {}) });
      } else if (st.type === 'dpoc' && v.poc) out.push({ label: named('Dynamic POC'), values: [['POC', at(v.poc)], ...(v.vah ? [['VAH', at(v.vah)], ['VAL', at(v.val)]] as [string, number | null][] : [])], unit: 'price' });
      else { const lv = this.levelStudyAt(st, v, i); if (lv) out.push({ ...lv, label: named(lv.label) }); }
    }
    return out;
  }
  /**
   * The Confluence Identifier bands drawn at bar i (its `_zones`: the newest bar's clusters across the session) with their
   * members, name and price in ticks (round 7 review; DEFINITIONS#confluence-identifier "hover lists members"): the newest
   * bar's levels (`_levels`) inside the band's price range — a greedy cluster is exactly the sorted levels from its lowest to
   * its highest member. Study output unchanged.
   */
  private confluenceBandsAt(values: any, i: number): { label: string; members: [string, number][] }[] {
    const zones = (values._zones ?? []) as any[], levels = (values._levels ?? []) as any[], n = this.bars.length;
    return zones.filter(z => z.known < n && i >= z.from && (z.to == null || i <= z.to)).map(z => ({
      label: String(z.label ?? ''),
      members: levels.filter(l => Number.isFinite(l.price) && l.price >= z.bottom && l.price <= z.top).sort((a, b) => a.price - b.price).map(l => [String(l.name || l.type), l.price] as [string, number]),
    }));
  }
  /**
   * The Confluence Identifier band(s) under the pointer — bar i, price `tick` inside a band drawn there — as hover lines
   * (DEFINITIONS#confluence-identifier "hover lists members"; looks round 8 review): the band's label and its members with
   * their prices, wherever the band is drawn over a bar — ahead of the bar's own row tooltip (which covers the bar's price range,
   * where a band usually lies) and alone outside it. The bar details on hover and the Inspector list them too. Study output unchanged.
   */
  private confluenceBandLines(i: number, tick: number): string[] {
    const inst = this.store?.inst, vals = this.studyValues(), out: string[] = []; if (!inst) return out;
    const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    for (const st of this.config.studies) {
      if (!isDrawn(st) || this.libIdOf(st.type) !== 'tdconfluence') continue; const v = vals[st.id]; if (!v?.values) continue; // drawn instances only: a hidden one has no band on screen
      const zones = (v.values._zones ?? []) as any[], n = this.bars.length, drawn = zones.filter(z => z.known < n && i >= z.from && (z.to == null || i <= z.to));
      const bands = this.confluenceBandsAt(v.values, i); // the same zones, in the same order, with their members
      drawn.forEach((z, k) => {
        if (!(tick >= z.bottom - 0.5 && tick <= z.top + 0.5)) return; // the drawn extent (drawZones: y(top + 0.5) … y(bottom − 0.5)): every tick cell the band covers, the cluster's rounded price included
        const members = bands[k]?.members ?? [];
        out.push('<b>' + esc((st.name?.trim() || 'Confluence') + ' ' + String(z.label ?? '')) + '</b>' + (members.length ? ' · members ' + members.map(([nm, tk]) => esc(nm) + ' ' + formatTick(inst, tk)).join(', ') : ''));
      });
    }
    return out;
  }
  /**
   * Profile / level studies at bar i (F07.05; docs/CHART.md#inspection "Study values"): the value each had at that bar, as
   * drawn — profile levels' developing POC / value area and the naked levels still untraded there; the session profile that
   * holds the bar (POC / VAH / VAL, and its developing levels when on); the Initial Balance of that session; session levels
   * of the current session; the higher-timeframe candle holding the bar. Prices in ticks; null = not defined at that bar.
   */
  private levelStudyAt(st: StudyConfig, v: any, i: number): StudyAt | null {
    const bar = this.bars[i]; if (!bar || !v) return null;
    if (st.type === 'plevels') {
      const dv = v.developing, vals: [string, number | null][] = [];
      if (dv && v.set.developing) vals.push(['dPOC', dv.poc[i] ?? null]);
      if (dv && v.set.developingVa) vals.push(['dVAH', dv.vah[i] ?? null], ['dVAL', dv.val[i] ?? null]);
      for (const l of v.naked?.levels ?? []) if (l.fromIndex < i && (l.touchedAt === null || l.touchedAt >= i)) vals.push([(l.kind === 'poc' ? 'nPOC' : l.kind === 'vah' ? 'nVAH' : 'nVAL') + ' ' + this.timeLabel(l.startUs, 86400), l.tick]);
      return vals.length ? { label: 'Profile levels', values: vals, unit: 'price' } : null;
    }
    if (st.type === 'vprofiles') {
      const shown = (this.layoutDrawn.get(st.id) ?? v) as ReturnType<Chart['layoutValues']>, k = shown.profiles.findIndex(d => i >= d.first && i <= d.last); if (k < 0) return null;
      const d = shown.profiles[k], vals: [string, number | null][] = [['POC', d.profile.poc], ['VAH', d.profile.vah], ['VAL', d.profile.val]];
      if (shown.set.developing) { const dv = this.developingOf(st.id, d, shown.set); if (dv) vals.push(['dPOC', dv.poc[i - d.first] ?? null], ['dVAH', dv.vah[i - d.first] ?? null], ['dVAL', dv.val[i - d.first] ?? null]); }
      return { label: 'Session profile ' + this.timeLabel(d.startUs, 86400) + (d.developing ? ' (developing)' : ''), values: vals, unit: 'price' };
    }
    if (st.type === 'ib') {
      const r: IbResult | null = v.result; if (!r || bar.start < this.sessionOf(r.startUs) * 1000 || this.sessionOf(bar.start) !== this.sessionOf(r.startUs)) return null;
      return { label: 'Initial Balance (' + r.status + ')', values: [['IBH', r.high], ['IBL', r.low], ...((v.extensions?.levels ?? []) as any[]).map(e => [e.name ?? (e.side === 'up' ? 'IBH+' : 'IBL−') + e.multiple + '×', e.tick] as [string, number | null])], unit: 'price' };
    }
    if (st.type === 'session') {
      const last = this.bars[this.bars.length - 1]; if (!last || this.sessionOf(bar.start) !== this.sessionOf(last.start) || !v.length) return null;
      return { label: 'Session levels (current session)', values: v.map((l: any) => [l.label, l.tick] as [string, number]), unit: 'price' };
    }
    if (st.type === 'htf') {
      const box = (v as any[]).find(x => i >= x.first && i <= x.last); if (!box) return null;
      return { label: 'HTF ' + specLabel({ kind: 'time', seconds: Number(st.settings.seconds) || 3600 }) + ' candle', values: [['O', box.open], ['H', box.high], ['L', box.low], ['C', box.close]], unit: 'price' };
    }
    return null;
  }
  private showHoverDetail(i: number, x: number, y: number) {
    const info = this.inspect(i); if (!info) return; const L = this.layout;
    this.tooltip.innerHTML = inspectionHtml(info, us => this.timeLabel(us, 1)); this.tooltip.dataset.detail = String(i);
    this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.min(x + 14, L.width - 280) + 'px'; this.tooltip.style.top = Math.max(0, y - 120) + 'px';
  }
  /** Keyboard bar cursor (F02): the bar index it is on (null: none), and the live region that reads it. */
  kbCursor: number | null = null; readonly live = document.createElement('div');
  /** The plot's accessible name: instrument, bar type, style, bar count, follow and the keys (docs/CHART.md#keyboard). */
  accessibleName() {
    const s = this.store, bars = this.bars.length;
    return (s ? (s.ready ? this.instKey().split(':')[1] + ' (' + this.instKey().split(':')[0] + ')' : 'loading ' + s.id.split('|')[1]) : 'no instrument') + ' · ' + specLabel(this.config.spec) + ' ' + this.config.style + ' chart · ' + bars + ' bar' + (bars === 1 ? '' : 's')
      + (this.view.follow ? ' · following the newest bar' : '') + '. Shift+Left / Right: previous / next bar, Shift+Home / End: first / newest bar, Escape: leave the bar cursor; arrows pan, + / − zoom.';
  }
  /**
   * Move the keyboard bar cursor (F02): to bar `to` (clamped), scrolling it into view; the crosshair, readout, Inspector
   * and linked charts follow it as they follow the pointer, and the live region reads the bar (barSpeech).
   */
  barCursor(to: number) {
    if (!this.bars.length || !this.layout) return;
    const i = Math.max(0, Math.min(this.bars.length - 1, Math.round(to))), v = this.view, vis = Math.floor(this.layout.plot.w / v.spacing);
    if (i > v.rightIndex - 0.5) v.rightIndex = Math.max(i + 0.5, v.rightIndex);
    if (i < v.rightIndex - vis + 1) { v.rightIndex = i + vis - 1; }
    if (i < this.bars.length - 1) { v.follow = false; this.userView(); }
    this.kbCursor = i; const b = this.bars[i], p = ohlcOf(b);
    this.hover = { x: this.x(i), y: Math.max(0, Math.min(this.layout.plot.h - 1, this.y(p.close))) };
    this.dirty = true; this.overlayDirty = true; this.updateReadout();
    this.live.textContent = this.barSpeech(i);
  }
  /** What the live region reads for bar i: time, open / high / low / close, volume, delta (unknown said as unknown). */
  barSpeech(i: number) {
    const b = this.bars[i], s = this.store; if (!b || !s) return '';
    const p = ohlcOf(b), f = (t: number) => (b as any).exact && !Number.isInteger(t) ? exactPriceText(t * s.inst.tickSize) : formatTick(s.inst, t);
    return 'Bar ' + (i + 1) + ' of ' + this.bars.length + ', ' + this.timeLabel(b.start, 1) + (b.trades || b.history ? ': open ' + f(p.open) + ', high ' + f(p.high) + ', low ' + f(p.low) + ', close ' + f(p.close) + ', volume ' + formatVolume(b.volume) + ', delta ' + (b.noAggressor ? 'unknown' : (b.delta >= 0 ? '+' : '') + formatVolume(b.delta)) : ': no trades');
  }
  instKey() { const i = this.store?.inst; return i ? String(i.key || i.exchange + ':' + i.symbol) : ''; }

  constructor(public root: HTMLElement, public config: ChartConfig, private host: ChartHost) {
    // A caller's older config may lack the newer footprint / reset fields: take their defaults (the chart panel reports problems).
    const reset = readReset(config.sessionMode, config.sessionWindow);
    config.footprint = readFootprintSettings(config.footprint).settings; config.sessionMode = reset.mode; config.sessionWindow = reset.window;
    readChartView(config);
    root.classList.add('chart-root');
    this.canvas.className = 'chart-canvas'; this.overlay.className = 'chart-overlay';
    this.readout.className = 'chart-readout'; this.tooltip.className = 'chart-tooltip';
    // F02 keyboard access: the plot is focusable, named, and a polite live region reads the keyboard bar cursor (barCursor).
    this.live.className = 'chart-live'; this.live.setAttribute('aria-live', 'polite');
    Object.assign(this.live.style, { position: 'absolute', width: '1px', height: '1px', overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap' });
    this.overlay.setAttribute('role', 'application'); this.overlay.setAttribute('aria-roledescription', 'chart');
    this.overlay.setAttribute('aria-keyshortcuts', 'Shift+ArrowLeft Shift+ArrowRight Shift+Home Shift+End Escape ArrowLeft ArrowRight ArrowUp ArrowDown + -');
    root.append(this.canvas, this.overlay, this.readout, this.tooltip, this.live);
    this.ctx = this.canvas.getContext('2d')!; this.octx = this.overlay.getContext('2d')!;
    this.builder = new BarBuilder(config.spec);
    this.offTheme = onTheme(t => { this.lut = heatLut(t); this.dirty = true; });
    this.bindEvents();
    this.stopLoop = frameLoop(root, () => { if (!this.disposed) this.frame(); }); // follows the chart between windows (frame.ts)
  }
  private stopLoop: () => void;
  dispose() { this.disposed = true; this.offTheme(); this.stopLoop(); this.root.replaceChildren(); }

  // ---- data ----------------------------------------------------------------------------------
  /**
   * A new store (instrument switch): follow the latest bar, footprint spacing on the first data. keepView — the SAME
   * instrument of a replay that replaced this one (a reopened replay; workspace.rebindReplays): the data is rebuilt from
   * the new store, but the horizontal view is the user's — zoom (bar spacing), follow choice and, when not following, the
   * time at the right edge — and is kept (GPT FIX10 review, finding 2). The price scale follows the existing rules
   * (auto, or the saved manual view).
   */
  setStore(store: MarketStore | null, opts: { keepView?: boolean } = {}) {
    const keep = !!opts.keepView;
    this.keepSpacing = keep;
    // A right-edge time still waiting for its history (an earlier retarget) is kept: the bars now drawn may not hold it yet.
    this.anchor = !keep ? null : this.anchor ?? this.wanted ?? (!this.view.follow && this.bars.length ? this.timeAnchor() : null);
    if (!keep) this.wanted = null;
    if (!keep || this.store?.id !== store?.id) { this.revSnaps.clear(); this.revs.clear(); } // corrections are tracked per market
    this.store = store; this.scaleReady = false; this.seenResets = -1; this.history = []; this.historyRows = null; this.historyNotes = []; this.fetchNotes = []; this.clearReplyState(); this.historyKey = ''; this.refHistory = []; this.refRows = null; this.refKey = '';
    if (!keep) { this.view.follow = true; this.tpoMultiOffset = 0; }
    // A horizontal view saved with the workspace (F19.01; restoreView): applied to the first market the chart gets.
    const pv = this.pendingView; if (pv && store) { this.pendingView = null; this.view.spacing = pv.spacing; this.keepSpacing = true; this.view.follow = pv.follow; this.anchor = pv.follow ? null : pv.right; this.wanted = null; }
    this.rebuild();
  }
  /**
   * The horizontal view to save with the workspace (F19.01, docs/CHART.md#navigation): bar spacing, follow, and when not
   * following the time at the right edge (bar start + offset in bars) — a time, so it holds when more bars arrive.
   */
  viewState(): TimeView { return { spacing: this.view.spacing, follow: this.view.follow, right: this.view.follow ? null : this.anchor ?? this.wanted ?? (this.bars.length ? this.timeAnchor() : null) }; }
  private pendingView: TimeView | null = null;
  /** A saved horizontal view (readTimeView), applied when the chart next gets a market (setStore); a malformed one is ignored. */
  restoreView(v: unknown) { const r = readTimeView(v); if (r) { this.pendingView = r; if (this.store) { const s = this.store; this.setStore(null); this.setStore(s); } } return r !== null; }
  /** Same-instrument retarget: the time at the right edge (bar start) and the offset from that bar, kept until the new data holds it. */
  private anchor: { t: number; d: number } | null = null; private keepSpacing = false; private historySettled = true;
  /**
   * A right-edge time that was placed only approximately (the bars held no bar starting at it: history not covering it yet).
   * Used again when more history arrives (e.g. a reopened replay asks for history twice: its seed's session, then the first
   * print's), until the user moves the view (userView) or it is placed exactly.
   */
  private wanted: { t: number; d: number } | null = null;
  /** The user moved the view horizontally: kept right-edge times no longer apply. */
  private userView() { this.anchor = null; this.wanted = null; }
  private timeAnchor() { const i = Math.max(0, Math.min(this.bars.length - 1, Math.floor(this.view.rightIndex))); return { t: this.bars[i].start, d: this.view.rightIndex - i }; }
  /** Place the kept right-edge time in the rebuilt bars. Final once the bars reach back to it (or no more history comes). */
  private placeAnchor(historyPending: boolean) {
    const a = this.anchor; if (!a || !this.bars.length || this.view.follow) { if (this.view.follow) this.userView(); return; }
    let lo = 0, hi = this.bars.length - 1; // last bar starting at or before the anchor time
    if (this.bars[0].start > a.t) { this.view.rightIndex = a.d; if (!historyPending) { this.anchor = null; this.wanted = a; } this.dirty = true; return; }
    while (lo < hi) { const m = (lo + hi + 1) >> 1; if (this.bars[m].start <= a.t) lo = m; else hi = m - 1; }
    this.view.rightIndex = lo + a.d; this.anchor = null; this.wanted = this.bars[lo].start === a.t ? null : a; this.dirty = true;
  }
  setConfig(patch: Partial<ChartConfig>) {
    if (patch.spec) patch = { ...patch, spec: readSpec(patch.spec) ?? this.config.spec }; // a typed / saved spec as this build reads it (docs/CHART.md#bars)
    const specChanged = patch.spec && JSON.stringify(patch.spec) !== JSON.stringify(this.config.spec);
    // Only the settings in this bar type's history request (docs/CHART.md#bars): intraday days for time bars, period days for
    // day / week / month bars (the desk's case: "History days" 10 → 3 on 1D re-requested the same daily window).
    const kind = (patch.spec ?? this.config.spec).kind, windowKeys = ['historyPrecision', 'tickSessions', kind === 'period' ? 'periodDays' : 'historyDays'] as const;
    const historyChanged = windowKeys.some(k => patch[k] !== undefined && patch[k] !== this.config[k]);
    const continuousChanged = (patch.continuous !== undefined && (patch.continuous ?? 'off') !== (this.config.continuous ?? 'off')) || (patch.rollRule !== undefined && patch.rollRule !== (this.config.rollRule ?? 'default') && (this.config.continuous ?? 'off') !== 'off'), corporateChanged = patch.corporate !== undefined && patch.corporate !== (this.config.corporate ?? 'splits');
    this.config = { ...this.config, ...patch }; readChartView(this.config);
    // Another history window (docs/CHART.md#navigation "History arriving or replaced"): requested once; the view keeps
    // following, or keeps the time at its right edge while the bars are replaced.
    if ((historyChanged || continuousChanged) && !specChanged) { this.holdView(); this.history = []; this.historyRows = null; this.historyNotes = []; this.fetchNotes = []; this.clearReplyState(); this.historyKey = ''; this.refHistory = []; this.refRows = null; this.refKey = ''; this.combine(); this.requestHistory(); this.placeView(); }
    if (corporateChanged && !specChanged && !continuousChanged) { this.holdView(); this.buildHistory(); this.buildReference(); this.combine(); this.placeView(); } // the kept rows, adjusted again (no new request)
    if (patch.tpo) this.config.tpo = readTpoSettings(patch.tpo).settings; // a template or caller may carry an older/malformed value
    if (patch.footprint) this.config.footprint = readFootprintSettings(patch.footprint).settings; // likewise: older templates lack the newer footprint fields
    if (patch.sessionMode !== undefined || patch.sessionWindow !== undefined) { const r = readReset(this.config.sessionMode, this.config.sessionWindow); this.config.sessionMode = r.mode; this.config.sessionWindow = r.window; }
    if (patch.autoScale === false && this.scaleReady) this.rememberScale(); // turned off: the current view is the manual one
    if (patch.autoScale === true) this.config.scaleView = undefined;
    // Another bar type: rebuilt from the tape, following, and its history requested again (docs/CHART.md#bars, October 21
    // fix 1 — before, the history of the new bar type was only requested on a store reset or a new session).
    if (specChanged) { this.history = []; this.historyRows = null; this.historyNotes = []; this.fetchNotes = []; this.clearReplyState(); this.historyKey = ''; this.refHistory = []; this.refRows = null; this.refKey = ''; this.rebuild(); this.view.follow = true; this.userView(); this.requestHistory(); }
    // Panes, profile columns and the stats grid change the layout even when the size does not.
    if (patch.studies) this.config.panes = syncStudyPanes(this.config.panes, this.config.studies); // a study-library study shown in a pane gets its own pane
    // A removed or turned-off instance's resumable state goes with it (docs/STUDIES.md#instances).
    if (patch.studies) pruneInstanceCaches([this.vwapCaches, this.ddCaches, this.levelCaches] as Map<string, unknown>[], keptStateIds(this.config.studies));
    if (patch.panes || patch.profiles || patch.stats || patch.studies || patch.heatmap || patch.style || patch.regimeAlways !== undefined) this.layoutStale = true;
    this.cache = {}; this.dirty = true; this.host.onConfig(this.config);
  }
  private layoutStale = false;
  private rebuild() {
    this.builder = new BarBuilder(this.config.spec, this.store?.sessionStart || 0, this.sessKey(), this.bandsNow());
    this.seenVersion = -1; this.cache = {}; this.dirty = true;
    this.levelCaches.clear(); this.layoutGeom = []; this.layoutDrawn.clear(); // owned by the bars being replaced (another instrument, a snapshot after corrections, another bar type)
    // The bars are the new builder's (none yet) and the history kept: the previous store's or bar type's bars are not drawn,
    // nor used to place a kept right-edge time, while the new tape is still empty (October 21, investigation 8).
    this.combine();
  }
  private syncData() {
    const s = this.store; if (!s?.ready) return false;
    if (s.resets !== this.seenResets) {
      const first = this.seenResets === -1; this.seenResets = s.resets;
      if (this.historyRows && s.sessionStart !== this.seenSession && this.countsFromSession()) this.buildHistory(); // the kept rows on the new grid
      this.seenSession = s.sessionStart; this.rebuild(); this.requestHistory();
      if (first && this.config.style === 'footprint' && !this.keepSpacing) this.view.spacing = 96;
      this.keepSpacing = false;
    }
    if (this.builder.bands !== this.bandsNow()) this.rebuild(); // the instrument's tick bands arrived or changed (INC): box sizes are band ticks
    if (s.sessionStart !== this.seenSession) {
      this.seenSession = s.sessionStart;
      // A size that counts from the session start (not dividing the hour) gets its bars again from the new start — the live bars
      // and the kept history rows — as a chart opened now would (V1 reconciliation 7A, November 6, 2026: a fresh replay's chart
      // kept its first recorded event as the start after the first print, and a chart left open across the roll kept the old
      // grid, its last history bar overlapping its first live bar).
      if (this.countsFromSession()) { this.holdView(); if (this.historyRows) this.buildHistory(); this.rebuild(); } // the update below reads the tape and places a kept view (placeAnchor)
      this.requestHistory(); // same session open: same key, no request
    }
    if (s.version === this.seenVersion) return s.heatVersion !== this.seenHeat;
    this.seenVersion = s.version;
    const before = this.bars.length;
    const changed = this.builder.update(s.tape);
    if (changed || this.bars.length === 0) { if (this.historyRows && this.historyCutNow() !== this.historyCut) this.buildHistory(); this.combine(); }
    if (this.view.follow && this.bars.length !== before) this.view.rightIndex = this.bars.length - 1 + this.marginBars();
    else if (this.anchor) this.placeAnchor(this.historyKey !== '' && !this.historySettled);
    return true;
  }
  private combine() {
    const live = this.builder.bars, first = live.length ? live[0].start : Infinity;
    const hist = this.config.historyPrecision === 'tick' ? this.tickBars() : this.history;
    // Day / week / month: the current period's earlier days (history) and today's trades (tape) are one bar (docs/CHART.md#bars).
    // Time bars: history is kept only before the first loaded trade (buildHistory / tickBars cut it there, on the live bars'
    // grid), so a history bar can share only the first live bar's period — its part before that trade; they are one bar
    // (history + tape), the volume counted once (V1 reconciliation 7A; before, that history bar was dropped unreported, or —
    // on another grid — kept beside an overlapping live bar and counted twice).
    const join = live.length && (this.config.spec.kind === 'period' || this.historyCutNow() !== Infinity || this.config.historyPrecision === 'tick') ? hist.find(b => b.start === first) : undefined;
    this.bars = join ? hist.filter(b => b.start < first).concat([joinPeriodBars(join, live[0])], live.slice(1)) : hist.filter(b => b.start < first).concat(live);
    this.cache.sessionProfile = undefined; this.cache.studies = undefined; this.cache.sessionStats = undefined; this.cache.resetProfile = undefined;
  }
  /** Day / week / month chart of a futures contract with a continuous series chosen and a host that builds it (docs/CHART.md#adjusted-history). */
  continuousMode(): 'off' | 'unadjusted' | 'back' | 'ratio' {
    const m = this.config.continuous, inst: any = this.store?.inst;
    const sp = this.config.spec, kindOk = sp.kind === 'period' || (sp.kind === 'time' && sp.seconds % 60 === 0); // intraday: minute history rows (F18.03)
    return m && m !== 'off' && kindOk && this.host.continuousHistory && inst && inst.exchange !== 'US' ? m : 'off';
  }
  /** Corporate actions apply to US stocks / ETFs (splits by default; docs/SESSIONS.md#corporate-actions). */
  corporateMode(): CorporateMode { const inst: any = this.store?.inst; return inst?.exchange === 'US' && this.host.corporateActions ? (this.config.corporate ?? 'splits') : 'off'; }
  /** The provider's history rows as received (before corporate actions), the continuous series' facts, and the readout notes. */
  private historyRows: any[] | null = null; continuousInfo: { label: string; notes: string[]; rolls: { from: string; to: string; atMs: number; diff: number | null; ratio: number | null }[]; error?: string } | null = null;
  historyNotes: string[] = []; private corporateKey = ''; private corporateCheck = 0;
  /** What the corporate adjustment depends on: the mode, the actions for this symbol and the data clock's trade date. */
  private corporateDigest() {
    const mode = this.corporateMode(), s = this.store; if (mode === 'off' || !s) return 'off';
    const sym = String(s.inst.symbol || '').toUpperCase(), joined = new Set(this.joins().map(j => j.oldSymbol)), acts = (this.host.corporateActions?.() || []).filter((a: any) => a.symbol === sym || joined.has(a.symbol));
    return mode + '|' + tradingDate(this.sessKey(), this.clock() / 1000) + '|' + JSON.stringify(acts) + '|' + this.joinsKey();
  }
  /** Symbol changes / mergers into this stock due at the data clock (adjust.ts symbolJoins; F18.04). */
  joins(): SymbolJoin[] {
    const s = this.store; if (!s || this.corporateMode() === 'off' || !this.host.requestSymbolHistory) return [];
    return symbolJoins(this.host.corporateActions?.() || [], String(s.inst.symbol || '').toUpperCase(), tradingDate(this.sessKey(), this.clock() / 1000));
  }
  private joinsKey() { return JSON.stringify(this.joins()); }
  /** The joins the kept rows were loaded with, and their notes. */
  private historyJoins = '[]'; private joinNotes: string[] = []; private joinedSymbols: string[] = [];
  /** The joins of the history request that is out (null with none): the once-a-second corporate check compares with them, so a
   *  pending request is not sent again every second (review of 6415955, B1). */
  private requestedJoins: string | null = null;
  /** The state that describes the kept rows (joins, continuous series), cleared with them. */
  private clearReplyState() { this.continuousInfo = null; this.historyJoins = '[]'; this.joinNotes = []; this.joinedSymbols = []; }
  /** Bars from the kept history rows: corporate actions applied (US), then the bar type's history bars. */
  private buildHistory() {
    const s = this.store, spec = this.config.spec, rows0 = this.historyRows; if (!s || !rows0) { this.history = []; return; }
    const notes: string[] = []; let rows = rows0;
    const mode = this.corporateMode(); this.corporateKey = this.corporateDigest();
    if (mode !== 'off') {
      const sym = String(s.inst.symbol || '').toUpperCase(), ex = String(s.inst.exchange);
      // Splits / dividends entered under a joined older symbol apply to its rows (they are before the change).
      const acts = (this.host.corporateActions?.() || []).map((a: any) => this.joinedSymbols.includes(a.symbol) ? { ...a, symbol: sym } : a);
      const r = adjustHistoryRows(rows0, sym, acts, { mode, clockDate: tradingDate(ex, this.clock() / 1000), exchange: ex });
      rows = r.rows;
      if (r.factors.length) notes.push((mode === 'splitsDividends' ? 'split- and dividend-adjusted' : 'split-adjusted') + ' history: ' + r.factors.map((f: any) => (f.type === 'split' ? 'split ' + f.ratio + ':1' : 'dividend ' + f.amount) + ' ex ' + f.exDate).join(', ') + ' · ' + r.applied + ' row(s) before the ex-date(s), prices on the tick grid' + (r.notes.length ? ' · ' + r.notes.join('; ') : ''));
      else if (r.notes.length) notes.push(r.notes.join('; '));
    }
    notes.push(...this.joinNotes);
    if (!rows.length && String(s.inst.exchange) === 'FX') notes.push('Schwab has no price history for currency pairs: this chart holds only the prices the desk has seen');
    if (this.continuousInfo) notes.push(this.continuousInfo.error ? 'continuous series refused: ' + this.continuousInfo.error + ' — the contract\'s own history is shown' : this.continuousInfo.label + '');
    notes.push(...this.fetchNotes);
    // Intraday history is kept only before the first loaded trade: from it on, the tape counts every print. A row that ends
    // after that trade but starts before it holds prints the tape also has, and its own prints before that trade cannot be
    // told apart from them: it is left out and reported (V1 reconciliation 7A; before, the history bar holding the first
    // trade's period was dropped unreported, and a history bar on another grid could overlap the first live bar).
    const cut = this.historyCut = this.historyCutNow();
    if (cut !== Infinity && spec.kind === 'period') rows = this.cutDailyRows(rows, cut, notes);
    else if (cut !== Infinity) {
      const kept: any[] = []; let lastEnd = -Infinity; const tape = s.tape, when = (us: number) => this.timeLabel(us, 86400) + ' ' + this.timeLabel(us, 1);
      for (const r of rows) {
        if (r[5] <= cut) { kept.push(r); if (r[5] > lastEnd) lastEnd = r[5]; continue; }
        if (!(r[4] < cut)) continue; // after the first loaded trade: the tape's
        // Spanning the first loaded trade: the tape holds this row's prints from that trade on. Only what the row holds beyond
        // them traded before that trade and is not shown (a tape back-filled from the session open usually holds all of it).
        // A tape without trade sizes (Schwab's level-1 last prices, flagged price-only) cannot be compared: nothing is said.
        const t = tapeVolume(tape, cut, r[5]);
        const missing = (r[10] || 0) - t.volume;
        if (!t.priceOnly && missing > 0) notes.push('history row ' + when(r[4]) + '–' + this.timeLabel(r[5], 1) + ' spans the first loaded trade (' + when(cut) + '): ' + formatVolume(missing) + ' of its volume is not in the loaded trades and is not shown (the row cannot be split)');
      }
      rows = kept;
      // Nothing between the history (or the session start) and the first loaded trade: the tape starts late in its session.
      const from = Math.max(lastEnd, sessionOpenOf(this.sessKey(), cut / 1000) * 1000); // the first trade's own session (after a roll the store's is later)
      if (Number.isFinite(from) && cut - from >= HISTORY_GAP_US) notes.push('nothing loaded from ' + when(from) + ' to ' + when(cut) + ' (between the end of the history, or the session start, and the first loaded trade)');
    }
    this.historyNotes = notes;
    this.history = spec.kind === 'period' ? periodHistoryBars(rows, s.inst.tickSize, spec.unit, spec.count, this.sessKey())
      : historyBars(rows, s.inst.tickSize, (spec as any).seconds, s.sessionStart);
    // Ratio-adjusted continuous rows are not on the tick grid: the bars keep grid ticks for calculations and carry their exact
    // open / high / low / close for drawing and the readout (adjust.ts exactOhlc; never rounded there).
    if (this.continuousInfo && !this.continuousInfo.error && this.config.continuous === 'ratio') {
      const adj = rows.filter((r: any[]) => r[19] === true); let off = 0;
      if (adj.length) for (const b of this.history) { const e = exactOhlc(b as any, adj, s.inst.tickSize); if (e) { (b as any).exact = e; if (e.open !== b.open || e.high !== b.high || e.low !== b.low || e.close !== b.close) off++; } }
      if (off) notes.push(off + ' ratio-adjusted bar(s) drawn at exact prices (off the tick grid); profiles and studies use the nearest tick');
    }
  }
  private requestHistory() {
    const s = this.store, spec = this.config.spec; if (!s?.ready) return; // not ready: the first reset asks
    if (this.config.historyPrecision === 'tick') { this.refHistory = []; this.refRows = null; this.refKey = ''; this.requestTickHistory(); return; } // tick precision: the tape only (docs/CHART.md#bars), plus the earlier sessions' prints when asked (F06.04)
    if (spec.kind !== 'time' && spec.kind !== 'period') return;
    const seconds = spec.kind === 'period' ? 86400 : spec.seconds, days = spec.kind === 'period' ? this.config.periodDays : this.config.historyDays;
    if (days <= 0) return;
    if (seconds % 60 !== 0 && seconds < 86400) { this.requestReferenceHistory(s, days); return; } // sub-minute bars: no drawable history; the previous-close reference only
    // History ends at the open of the store's session. A replay store holds a seed (its first recorded
    // event, replay.firstUs) until the first print establishes the session, so the seed is taken to its
    // session's open; when the session changes (first print in a later session, a roll) history is
    // requested again for the new session (Oct 12: a fresh replay asked for 3 days before firstUs,
    // a reopened one for 3 days before the session open; 288 vs 1,380 ES history minutes).
    const endS = historyEndS(this.sessKey(), s.sessionStart), cont = this.continuousMode();
    // Symbol changes / mergers into a stock (F18.04): the older symbols' rows of the same window are joined before it (adjust.ts joinSymbolRows).
    const joins = cont === 'off' ? this.joins() : [], jk = JSON.stringify(joins);
    const rule = this.config.rollRule ?? 'default', key = s.id + '|' + s.inst.tickSize + '|' + JSON.stringify(spec) + '|' + days + '|' + endS + '|' + cont + (cont !== 'off' ? '|' + rule : '') + (joins.length ? '|' + jk : ''); if (key === this.historyKey) return; this.historyKey = key; this.historySettled = false;
    // A continuous series (day / week / month of a future): the host builds it from the contracts' daily rows; refused → the contract's own history.
    const own = () => this.host.requestHistory(s, days, seconds, endS);
    // A reply's own state — its rows, the symbol-join notes and joined symbols, the continuous series — is taken only when the
    // reply is accepted, so a failed or unreadable reply keeps the earlier load with the state it was built with (review of
    // 2003821, L2: the join state was cleared when the request went out and a failure rebuilt the earlier rows without it).
    type Reply = { rows: any[]; joinNotes: string[]; joinedSymbols: string[]; continuousInfo: any };
    const plain = (rows: any[], continuousInfo: any = null): Reply => ({ rows, joinNotes: [], joinedSymbols: [], continuousInfo });
    const loadOwn = (): Promise<Reply> => !joins.length ? own().then(rows => plain(rows)) : Promise.all([own(), ...joins.map(j => this.host.requestSymbolHistory!(s, j.oldSymbol, days, seconds, endS).catch(() => [] as any[]))]).then(([mine, ...olds]) => {
      const by: Record<string, any[][]> = { [String(s.inst.symbol).toUpperCase()]: mine }; joins.forEach((j, k) => { by[j.oldSymbol] = olds[k]; });
      const r = joinSymbolRows(by, String(s.inst.symbol), joins, String(s.inst.exchange)), out: any = r.rows;
      if ((mine as any).refused != null) out.refused = (mine as any).refused; if ((mine as any).askedDays != null) out.askedDays = (mine as any).askedDays;
      return { rows: out, joinNotes: r.notes, joinedSymbols: r.joined.map(x => x.oldSymbol), continuousInfo: null };
    });
    const load: Promise<Reply> = cont === 'off' ? loadOwn()
      : this.host.continuousHistory!(s, cont, days, endS, { seconds: spec.kind === 'time' ? seconds : undefined, rule }).then(r => 'error' in r
        ? this.host.requestHistory(s, days, seconds, endS).then(rows => plain(rows, { label: '', notes: [], rolls: [], error: r.error }))
        : plain(r.rows, r));
    const what = spec.kind === 'period' ? 'daily history' : 'minute history';
    this.requestedJoins = jk;
    const kept = () => ({ rows: this.historyRows, joins: this.historyJoins, joinNotes: this.joinNotes, joinedSymbols: this.joinedSymbols, continuousInfo: this.continuousInfo });
    // History stays optional, but a failed request — or a reply that cannot be read — is said on the chart, and the rows shown
    // before it stay (V1 reconciliation 7A3: a timeout after 300 s, a refused or lost connection left the chart without history
    // and without a word). A reply is kept only once its notes and bars are built, so a malformed one cannot fail every frame.
    const fail = (text: string, earlier: ReturnType<typeof kept>) => {
      this.historyRows = earlier.rows; this.historyJoins = earlier.joins; this.joinNotes = earlier.joinNotes; this.joinedSymbols = earlier.joinedSymbols; this.continuousInfo = earlier.continuousInfo;
      this.requestedJoins = null;
      const none = () => { this.historyRows = null; this.clearReplyState(); this.fetchNotes = [what + ' ' + text + ' — none is shown']; this.history = []; this.historyNotes = [...this.fetchNotes]; };
      if (this.historyRows) { this.fetchNotes = [what + ' ' + text + ' — an earlier load is shown']; try { this.buildHistory(); } catch (e) { console.warn('[chart] earlier history could not be rebuilt', e); none(); } } else none();
      this.historyCut = this.historyCutNow(); this.combine(); this.historySettled = true; this.placeView();
    };
    void load.then(reply => {
      if (this.historyKey !== key || !this.store) return;
      const earlier = kept();
      try {
        this.fetchNotes = historyFetchNotes(reply.rows, { what, days: (reply.rows as any).askedDays ?? days, endS, exchange: String(s.inst.exchange), day: us => this.timeLabel(us, 86400), window: cont === 'off' });
        this.requestedJoins = null; this.historyRows = reply.rows; this.historyJoins = jk; this.joinNotes = reply.joinNotes; this.joinedSymbols = reply.joinedSymbols; this.continuousInfo = reply.continuousInfo;
        this.buildHistory();
      } catch (e) { console.warn('[chart] history reply could not be read', e); fail('could not be read (the reply was malformed)', earlier); return; }
      // Following: the newest bar at the right margin; otherwise the time at the right edge stays there (October 21 fixes 2
      // and 8 — before, the view moved by the change in the bar count, past the data or towards the newest bars).
      this.holdView(); this.combine(); this.historySettled = true; this.placeView();
    }, e => { if (this.historyKey === key) fail('failed: ' + String(e?.message || e), kept()); })
      .catch(e => { console.warn('[chart] history', e); if (this.historyKey === key) { this.historySettled = true; this.placeView(); } }); // after the reply was taken: no failed-request note
  }
  /** Notes about the last history reply itself (refused, empty, shorter than asked); kept across rebuilds of its bars. */
  private fetchNotes: string[] = [];
  /** The first loaded trade's time (µs), Infinity with none: intraday history is kept only before it (buildHistory). */
  private tapeStartUs() { const t = this.store?.tape; return t && t.length ? t.time[0] : Infinity; }
  /** The cut buildHistory uses: the first loaded trade for intraday time bars, none (Infinity) for day-plus sizes and day / week / month bars. */
  private historyCutNow() { const sp = this.config.spec; return sp.kind === 'period' || (sp.kind === 'time' && sp.seconds < 86400) ? this.tapeStartUs() : Infinity; }
  /**
   * Day / week / month history meets the tape (V1 reconciliation 7A, review of ac4dc1e): the hub keeps the previous session's
   * trades across the roll while the daily history asked then can hold that whole day, so the day was counted twice. Daily
   * rows are kept for trading dates before the first loaded trade's; that date's row is the tape's (its shortfall, when the
   * tape holds less of that date than the row, is said); later rows are the tape's. A tape without trade sizes (Schwab's
   * level-1 last prices) cannot replace a daily row's volume: its rows are all kept, as before.
   */
  private cutDailyRows(rows: any[], cut: number, notes: string[]) {
    const s = this.store!, tape = s.tape, ex = this.sessKey(), cutDate = tradingDate(ex, cut / 1000);
    // The trading date of a daily row: its date field (YYYYMMDD), else the date of its start (as bars.ts periodHistoryBars).
    const rowDate = (r: any[]) => /^\d{8}$/.test(String(r[16] ?? '')) ? String(r[16]).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : tradingDate(ex, r[4] / 1000 + 3600e3);
    // The loaded trades of the cut's trading date: [cut, end of that date), found by bisection (dates rise with time).
    let lo = tape.lowerBound(cut), hi = tape.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tradingDate(ex, tape.time[mid] / 1000) === cutDate) lo = mid + 1; else hi = mid; }
    const t = tapeVolume(tape, cut, lo < tape.length ? tape.time[lo] : Infinity);
    if (t.priceOnly) return rows;
    const kept: any[] = [];
    for (const r of rows) {
      const d = rowDate(r);
      if (d < cutDate) { kept.push(r); continue; }
      if (d === cutDate && (r[10] || 0) > t.volume) {
        // The tape holds only part of that date: the row gives the day's open, high and low, and only the volume the tape does
        // not hold, sides unknown, so the day bar (history + tape) has the row's prices and its total volume (review of 2003821, L1).
        const missing = (r[10] || 0) - t.volume; kept.push([...r.slice(0, 10), missing, 0, -1, -1, ...r.slice(14)]);
        notes.push('daily history row ' + d + ': ' + formatVolume(missing) + ' of its volume is not in the loaded trades — added to the day bar (buy / sell unknown); its open, high and low are the row\'s');
      }
    }
    return kept;
  }
  /** The cut the kept history bars were built with (tapeStartUs then). */
  private historyCut = Infinity;
  /** Time bars of a size that does not divide the hour: they count from the session start (bars.ts bucket). */
  private countsFromSession() { const sp = this.config.spec; return sp.kind === 'time' && 3600 % sp.seconds !== 0; }
  /**
   * The previous-close reference of a sub-minute chart (Monday November 2 item 15: a 15-second chart said "prev close: not
   * loaded" while the 5-minute chart of the same instrument showed "vs prev close 7614.50"). A minute row cannot be split
   * into 15-second bars, so the minute history the minute charts load is kept apart from the drawn bars and used only for
   * the readout's "vs prev close" (series.ts prevSessionCloseFrom): the same reference, the same request (1-minute rows).
   */
  private refHistory: Bar[] = []; private refRows: any[] | null = null; private refKey = '';
  private requestReferenceHistory(s: MarketStore, days: number) {
    const endS = historyEndS(this.sessKey(), s.sessionStart), key = s.id + '|ref|' + days + '|' + endS; if (key === this.refKey) return; this.refKey = key;
    void this.host.requestHistory(s, days, 60, endS, { profile: false }).then(rows => { // no per-price profiles: the provider need not build what the reference drops
      if (this.refKey !== key || !this.store) return;
      this.refRows = rows || []; this.buildReference(); this.dirty = true;
    }).catch(() => { /* reference optional, like the drawn history */ });
  }
  /** The reference bars from the kept rows: split / dividend-adjusted like the drawn history (adjust.ts), then only start and close. */
  private buildReference() {
    const s = this.store, rows0 = this.refRows; if (!s || !rows0) { this.refHistory = []; return; }
    const mode = this.corporateMode(); let rows = rows0;
    if (mode !== 'off') this.corporateKey = this.corporateDigest(); // the once-a-second check (frame) rebuilds only on a change
    if (mode !== 'off') rows = adjustHistoryRows(rows0, String(s.inst.symbol || '').toUpperCase(), this.host.corporateActions?.() || [], { mode, clockDate: tradingDate(String(s.inst.exchange), this.clock() / 1000), exchange: String(s.inst.exchange) }).rows;
    this.refHistory = historyBars(rows, s.inst.tickSize, 60, s.sessionStart).map(b => ({ start: b.start, close: b.close, history: true, trades: 0 } as Bar));
  }
  // ---- tick history of earlier sessions (F06.04; DEFINITIONS #tick-history) ----------------------------------------------
  /** The earlier sessions' prints (one tape, oldest first), their bars for the current bar type, and the notes. */
  private tickHist: { key: string; tape: any; from: number; bars: Bar[] | null; spec: string } | null = null; private tickKey = ''; tickNotes: string[] = [];
  /** Bars of the kept tick history for the chart's bar type (built once per bar type); none when not asked. */
  private tickBars(): Bar[] {
    const th = this.tickHist, n = Math.max(0, Math.min(5, Math.floor(Number(this.config.tickSessions) || 0)));
    if (!th || !n || !this.store || th.key !== this.tickKey) return [];
    // On the live bars' grid (the store's session start, as the bar builder) and only the prints before the first loaded trade,
    // so a tick-history bar can share only the first live bar's period and is joined to it (combine; V1 reconciliation 7A —
    // before, these bars counted from the oldest loaded session's open and kept every print, so on a size that does not
    // divide a day the last one could overlap the first live bar).
    const anchor = this.store.sessionStart || th.from, cut = this.tapeStartUs(), spec = JSON.stringify(this.config.spec) + '|' + anchor + '|' + cut;
    if (!th.bars || th.spec !== spec) {
      const b = new BarBuilder(this.config.spec, anchor, this.sessKey()), src = th.tape;
      const n = cut === Infinity ? src.length : src.lowerBound(cut);
      b.update(n === src.length ? src : sliceTape(src, n));
      // Their prints are in their own tape: no row of the store's tape (auction / VWAP skips and tape readers leave them alone).
      for (const bar of b.bars) { bar.first = -1; bar.last = -1; (bar as any).tickHistory = true; }
      th.bars = b.bars; th.spec = spec;
    }
    return th.bars;
  }
  private requestTickHistory() {
    const s = this.store, n = Math.max(0, Math.min(5, Math.floor(Number(this.config.tickSessions) || 0)));
    if (!s || !n || !this.host.requestTickHistory || !s.sessionStart) { if (this.tickHist) { this.tickHist = null; this.tickNotes = []; this.combine(); } return; }
    const key = s.id + '|' + n + '|' + s.sessionStart; if (key === this.tickKey) { this.combine(); return; } this.tickKey = key; this.historySettled = false;
    this.tickNotes = ['tick history: asking the provider for ' + n + ' earlier session(s)…'];
    void this.host.requestTickHistory(s, n).then(r => {
      if (this.tickKey !== key || !this.store) return;
      const tape = new Tape(Math.max(1024, r.total || 0)), notes: string[] = []; let from = 0;
      for (const ss of r.sessions || []) {
        const when = this.timeLabel(ss.fromUs, 86400);
        if (ss.status !== 'ok') { notes.push('tick history ' + when + ': ' + (ss.reason || ss.status)); continue; }
        if (!from) from = ss.fromUs;
        for (let i = 0; i < ss.time.length; i++) tape.push(ss.time[i], ss.tick[i], ss.size[i], ss.side[i], 0);
        notes.push('tick history ' + when + ': ' + formatVolume(ss.prints) + ' prints from the provider' + (ss.condition ? ' (' + ss.condition + ' condition trades left out)' : ''));
      }
      if (r.truncated) notes.push('tick history limit: ' + formatVolume(r.limits?.maxPrints ?? 0) + ' prints, ' + (r.limits?.maxSessions ?? 5) + ' sessions');
      this.tickHist = { key, tape, from: from || s.sessionStart, bars: null, spec: '' }; this.tickNotes = notes;
      this.holdView(); this.combine(); this.historySettled = true; this.placeView();
    }).catch(e => { if (this.tickKey === key) { this.tickNotes = ['tick history unavailable: ' + String(e?.message || e)]; this.historySettled = true; this.placeView(); } });
  }
  /** A view that does not follow keeps the time at its right edge across a change of the bars (placed by placeView). */
  private holdView() { if (!this.view.follow && !this.anchor) this.anchor = this.wanted ?? (this.bars.length ? this.timeAnchor() : null); }
  /** Following: the newest bar at the right margin; else the kept right-edge time (final unless history is still due). */
  private placeView() {
    if (this.view.follow) { this.anchor = null; this.view.rightIndex = this.bars.length - 1 + this.marginBars(); }
    else if (this.anchor) this.placeAnchor(this.historyKey !== '' && !this.historySettled);
    this.dirty = true;
  }

  // ---- geometry ------------------------------------------------------------------------------
  private computeLayout(width: number, height: number): Layout {
    const profilesW = this.config.profiles.reduce((n, p) => n + p.width, 0);
    const statsH = this.config.stats.enabled ? this.config.stats.rows.length * STAT_ROW + 2 : 0;
    const panesH = this.config.panes.map(p => Math.max(40, Math.round(height * p.height)));
    // The TD Regime strip has its own band directly under the price plot (docs/HEATMAP.md#regime): it never covers bars.
    const regimeH = this.regimeShown() ? REGIME_H : 0;
    const plotH = Math.max(60, height - TIME_H - statsH - regimeH - panesH.reduce((a, b) => a + b, 0));
    const plotW = Math.max(60, width - AXIS_W - profilesW);
    const plot = { x: 0, y: 0, w: plotW, h: plotH };
    const regime = regimeH ? { x: 0, y: plotH, w: plotW, h: regimeH } : null;
    let y = plotH + regimeH; const panes = panesH.map(h => { const r = { x: 0, y, w: plotW, h }; y += h; return r; });
    const stats = statsH ? { x: 0, y, w: plotW, h: statsH } : null; y += statsH;
    let px = plotW + AXIS_W; const profiles = this.config.profiles.map(p => { const r = { x: px, y: 0, w: p.width, h: plotH }; px += p.width; return r; });
    return { width, height, plot, axis: { x: plotW, y: 0, w: AXIS_W, h: plotH }, time: { x: 0, y, w: plotW, h: TIME_H }, panes, stats, profiles, regime };
  }
  x(i: number) { return this.layout.plot.w - (this.view.rightIndex - i) * this.view.spacing - this.view.spacing / 2; }
  indexAt(x: number) { return Math.round(this.view.rightIndex - (this.layout.plot.w - this.view.spacing / 2 - x) / this.view.spacing); }
  y(tick: number) { return (this.view.top - tick) * this.view.tickPx; }
  tickAt(y: number) { return this.view.top - y / this.view.tickPx; }
  private barIndexAtTime(t: number) {
    let lo = 0, hi = this.bars.length - 1;
    if (hi < 0 || t < this.bars[0].start) return -1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (this.bars[mid].start <= t) lo = mid; else hi = mid - 1; }
    return lo;
  }
  private barDuration(i: number) {
    const s = this.config.spec;
    if (s.kind === 'time') return s.seconds * 1e6;
    const next = this.bars[i + 1];
    return next ? next.start - this.bars[i].start : Math.max(1, (this.store?.tape.length ? this.store.tape.time[this.store.tape.length - 1] : this.bars[i].end) - this.bars[i].start + 1e6);
  }
  xForTime(t: number) {
    const i = this.barIndexAtTime(t);
    if (i < 0) return this.x(0) - this.view.spacing / 2;
    const f = Math.min(1, Math.max(0, (t - this.bars[i].start) / this.barDuration(i)));
    return this.x(i) - this.view.spacing / 2 + f * this.view.spacing;
  }
  /** Start of the bar under x (null outside the bars). */
  barStartForX(x: number): number | null {
    const i = Math.floor(this.view.rightIndex - (this.layout.plot.w - this.view.spacing / 2 - x) / this.view.spacing + 0.5);
    return i >= 0 && i < this.bars.length ? this.bars[i].start : null;
  }
  timeForX(x: number) {
    const raw = this.view.rightIndex - (this.layout.plot.w - this.view.spacing / 2 - x) / this.view.spacing + 0.5;
    const i = Math.floor(raw), f = raw - i;
    if (!this.bars.length) return Date.now() * 1000;
    if (i < 0) return this.bars[0].start;
    if (i >= this.bars.length) { const last = this.bars.length - 1; return this.bars[last].start + (i - last + f) * this.barDuration(last); }
    return this.bars[i].start + f * this.barDuration(i);
  }
  visibleRange() { const a = Math.max(0, Math.floor(this.view.rightIndex - this.layout.plot.w / this.view.spacing) - 1), b = Math.min(this.bars.length - 1, Math.ceil(this.view.rightIndex) + 1); return [a, b]; }
  /** Manual scale: whether the view has been set for this instrument (restored, fitted once, or fitted by auto scale). */
  private scaleReady = false;
  private autoscale() {
    if (!this.bars.length || (!this.config.autoScale && this.scaleReady)) return;
    const [a, b] = this.visibleRange(); let hi = -Infinity, lo = Infinity;
    for (let i = a; i <= b; i++) { const bar = this.bars[i]; if (bar.high > hi) hi = bar.high; if (bar.low < lo) lo = bar.low; }
    if (!isFinite(hi)) { const last = this.store?.last; if (last == null) return; hi = last + 10; lo = last - 10; }
    const h = this.layout.plot.h; if (!(h > 0)) return;
    const v = this.config.autoScale ? fitScale(hi, lo, h) : initialManualScale(this.config.scaleView, hi, lo, h);
    this.view.tickPx = v.tickPx; this.view.top = v.top; this.scaleReady = true;
    if (!this.config.autoScale) this.rememberScale();
  }
  /** Keep the manual view in the config, so a restored layout reopens at the same prices. */
  private rememberScale() { if (!this.config.autoScale) this.config.scaleView = { top: this.view.top, tickPx: this.view.tickPx }; }
  private rowTicks() {
    const r = this.config.footprint.rowTicks;
    if (r !== 'auto') return Math.max(1, r);
    // Pick the smallest row size that keeps rows at least 13 px tall.
    for (const n of [1, 2, 4, 5, 8, 10, 20, 25, 40, 50, 100, 200, 500, 1000]) if (n * this.view.tickPx >= 13) return n;
    return 1000;
  }

  // ---- frame ---------------------------------------------------------------------------------
  private frame() {
    const w = this.root.clientWidth, h = this.root.clientHeight;
    if (!w || !h) return;
    const dpr = (this.root.ownerDocument.defaultView || window).devicePixelRatio || 1;
    if (!this.layout || this.layoutStale || this.layout.width !== w || this.layout.height !== h || dpr !== this.dpr) {
      this.layoutStale = false;
      this.dpr = dpr;
      for (const c of [this.canvas, this.overlay]) { c.width = Math.round(w * dpr); c.height = Math.round(h * dpr); c.style.width = w + 'px'; c.style.height = h + 'px'; }
      this.layout = this.computeLayout(w, h); this.dirty = true; this.overlayDirty = true;
    }
    if (this.syncData()) this.dirty = true;
    // Corporate actions edited in the Sessions panel, or the data clock passing an ex-date: the kept rows are adjusted again (checked once a second).
    if (this.historyRows && (this.corporateKey !== 'off' || this.corporateMode() !== 'off')) { const now = Date.now(); if (now - this.corporateCheck >= 1000) { this.corporateCheck = now; if (this.corporateDigest() !== this.corporateKey) { if (this.joinsKey() !== (this.requestedJoins ?? this.historyJoins)) { this.historyKey = ''; this.requestHistory(); } else { this.holdView(); this.buildHistory(); this.combine(); this.placeView(); } } } }
    // A sub-minute chart keeps no drawn rows; its reference follows the same actions (once a second at most).
    else if (this.refRows && this.corporateMode() !== 'off') { const now = Date.now(); if (now - this.corporateCheck >= 1000) { this.corporateCheck = now; const d = this.corporateDigest(); if (d !== this.corporateKey) { this.corporateKey = d; this.buildReference(); this.dirty = true; } } }
    // Time bars: the countdown moves with the clock (once a second; docs/CHART.md#markers).
    // Also for other bar types while the host gives a market state: the silent-tape inference moves with the clock (F06.06).
    if ((this.config.spec.kind === 'time' || this.host.marketState) && this.store?.ready) { const sec = Math.floor(this.clock() / 1e6); if (sec !== this.clockSec) { this.clockSec = sec; this.dirty = true; } }
    // TD Regime freshness (STALE / MARKET CLOSED) moves with the market's data clock, also while no data arrives.
    if (this.regimeShown() && this.store?.ready) { const sec = Math.floor(this.regimeClockUs() / 1e6); if (sec !== this.regimeSec) { this.regimeSec = sec; this.dirty = true; } }
    if (this.store && this.store.heatVersion !== this.seenHeat) { this.seenHeat = this.store.heatVersion; if (this.config.heatmap.enabled || this.config.style === 'heatmap' || this.config.panes.some(p => p.study === 'speed' || p.study === 'spread' || p.study === 'liqflow')) this.dirty = true; }
    this.bookStudyRefresh();
    // A new gamma result recomputes a Confluence Identifier that takes gamma levels (confluenceMarket).
    if (this.config.studies.some(st => st.enabled && st.type === 'lib:tdconfluence' && st.settings.gamma !== 0)) { const g = this.host.gex?.(), k = g ? String(g.stamp ?? g.capturedAt ?? '') + g.status : ''; if (k !== this.seenGammaKey) { this.seenGammaKey = k; this.cache.studies = undefined; this.dirty = true; } }
    if (this.config.overlay) { const o = this.host.overlayStore?.(), v = o ? o.id + ':' + o.version : ''; if (v !== this.seenOverlay) { this.seenOverlay = v; this.dirty = true; } } // the overlay instrument's prints redraw the chart
    if (this.store && this.store.signalsVersion !== this.seenSignals) { this.seenSignals = this.store.signalsVersion; if (this.config.signals?.enabled) this.dirty = true; }
    if (this.dirty) {
      this.dirty = false; this.overlayDirty = true; this.render(); this.updateReadout();
      const name = this.accessibleName(); if (this.overlay.getAttribute('aria-label') !== name) this.overlay.setAttribute('aria-label', name);
      const s = this.store, v = this.view;
      this.rendered = renderInfo(s, this.rendered, { top: v.top, bottom: v.top - this.layout.plot.h / v.tickPx, tickPx: v.tickPx, bars: this.bars.length, autoScale: this.config.autoScale, last: s?.last ?? null,
        spacing: v.spacing, rightIndex: v.rightIndex, rightTime: this.bars[Math.max(0, Math.min(this.bars.length - 1, Math.floor(v.rightIndex)))]?.start ?? null, follow: v.follow,
        // Inspection only (acceptance/flow2 pixel probes): the plot, regime band and lower panes as drawn, CSS px of the canvas.
        layout: { plot: { ...this.layout.plot }, regime: this.layout.regime ? { ...this.layout.regime } : null, panes: this.layout.panes.map((r, k) => ({ ...r, study: this.config.panes[k]?.study ?? null })) } });
    }
    if (this.overlayDirty) { this.overlayDirty = false; this.renderOverlay(); }
  }
  invalidate() { this.dirty = true; }
  /** Wall clock (ms) of the book-study throttle (tests replace it). */
  wallNow = () => Date.now();
  private seenOverlay = ''; private seenGammaKey = ''; private studyHeat = -1; private studySignals = -1; private studyRecalcAt = -Infinity;
  /**
   * Studies that read the book (TD Wall, TD Reload, TD Liquidity Scan, TD Liquidity Tracker) or the hub's signals (Stop
   * Spotter, cumulative iceberg / stop, MBO-derived inputs) recompute when only the book or the signals changed — not only
   * on a print — at most once per BOOK_STUDY_MS of wall time; a change held back is applied by a later frame
   * (docs/STUDIES.md#own-flow-studies).
   */
  private bookStudyRefresh() {
    const s = this.store; if (!s) return;
    const hv = s.heatVersion, sv = s.signalsVersion, ov = s.ordersVersion ?? 0;
    if (hv === this.studyHeat && sv === this.studySignals && ov === this.studyOrders) return;
    const want = (hv !== this.studyHeat && this.studiesRead('book')) || (sv !== this.studySignals && this.studiesRead('signals')) || (ov !== this.studyOrders && this.studiesRead('orders'));
    if (!want) { this.studyHeat = hv; this.studySignals = sv; this.studyOrders = ov; return; }
    const now = this.wallNow(); if (now - this.studyRecalcAt < BOOK_STUDY_MS) return;
    this.studyHeat = hv; this.studySignals = sv; this.studyOrders = ov; this.studyRecalcAt = now; this.cache.studies = undefined; this.dirty = true;
  }
  private studyOrders = -1;
  /** Whether an enabled study reads the book columns or the hub's signals (directly or as its MBO-derived input). */
  studiesRead(what: 'book' | 'signals' | 'orders') {
    return this.config.studies.some(st => {
      if (!st.enabled) return false;
      // The per-order feed (store.ordersVersion): Deep Delta's Order unit and the book studies that use it (Wall pull, Reload refresh, Scan age).
      if (what === 'orders') return (st.type === 'deepdelta' && st.settings?.input === 'order') || BOOK_STUDIES.has(this.libIdOf(st.type) || '');
      if (st.type === 'deepdelta') return false;
      const id = this.libIdOf(st.type); if (!id) return false;
      if (what === 'book') return BOOK_STUDIES.has(id);
      return SIGNAL_STUDIES.has(id) || String(st.settings?.src || '').startsWith('mbo:');
    });
  }
  private clockSec = 0; private regimeSec = 0;
  /** The last completed draw (render-info.ts). */
  rendered: RenderInfo | null = null;

  // ---- rendering -----------------------------------------------------------------------------
  private render() {
    const ctx = this.ctx, t = theme(), L = this.layout;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = t.chartBg; ctx.fillRect(0, 0, L.width, L.height);
    this.canvas.dataset.markers = String(this.host.markers?.().length ?? 0); // analysis markers this chart was given (read by the browser checks)
    if (!this.store?.ready) { ctx.fillStyle = t.textDim; ctx.font = FONT; ctx.fillText(this.store ? 'Loading ' + this.store.id.split('|')[1] + '…' : 'Choose an instrument', 12, 20); return; }
    this.autoscale();
    const [a, b] = this.visibleRange();
    ctx.save(); ctx.beginPath(); ctx.rect(L.plot.x, L.plot.y, L.plot.w, L.plot.h); ctx.clip();
    if (this.config.heatmap.enabled || this.config.style === 'heatmap') this.drawHeat();
    if (this.config.showGrid) this.drawGrid(a, b);
    if (this.config.gexHeat?.enabled) this.drawGexHeat(); else { this.gexHeatDrawn = []; this.canvas.dataset.gexHeat = ''; }
    this.drawHistoryBand(a, b);
    this.drawSessionBreaks(a, b);
    this.drawRollMarks(a, b);
    this.drawStudies(a, b, 'under');
    if (this.config.style === 'footprint' && this.view.spacing >= 18) this.drawFootprint(a, b);
    else if (this.config.style === 'footprint') this.drawCandles(a, b);
    else if (this.deltaWithoutSides()) this.drawNotice('Delta bars need aggressor sides: this market\'s trades have none, so no delta bar can close (docs/CHART.md#bars)');
    else if (this.config.spec.kind === 'pnf' && (this.config.style === 'candles' || this.config.style === 'body')) this.drawPnf(a, b);
    else if (this.config.style === 'bars') this.drawOhlc(a, b);
    else if (this.config.style === 'line') this.drawLine(a, b);
    else if (this.config.style === 'candles') this.drawCandles(a, b);
    else if (this.config.style === 'body') this.drawCandles(a, b, true);
    // 'hidden': no price series (studies, profiles and drawings are still drawn; docs/CHART.md#series)
    else if (this.config.style === 'heatmap') this.drawLine(a, b, true);
    this.drawStudies(a, b, 'over');
    if (this.config.overlay) this.drawOverlaySymbol(a, b);
    if (this.config.bubbles.enabled) this.drawBubbles(a, b);
    if (this.config.signals?.enabled) this.drawSignals();
    if (this.config.gex?.enabled) this.drawGex();
    if (this.config.alertLines !== false) this.drawAlertLines();
    this.drawMarkers();
    this.drawDrawings();
    this.drawLastPrice();
    this.drawMarkLabels(a, b); // library-study mark / zone labels, drawing labels, then the glyphs: on top of the price series and every overlay (mark-labels.ts)
    if (this.config.heatmap.enabled || this.config.style === 'heatmap') this.drawHeatDecor(a, b);
    ctx.restore();
    this.drawDisabledFeatures();
    this.drawRegimeStrip();
    this.drawPriceAxis();
    this.drawTimeAxis(a, b);
    L.panes.forEach((r, i) => this.drawPane(r, this.config.panes[i].study, a, b, this.config.panes[i].settings));
    if (L.stats) this.drawStats(L.stats, a, b);
    this.tpoGeom = { split: null, combined: null, units: [] }; // set again by the TPO column when it is drawn
    L.profiles.forEach((r, i) => this.drawProfile(r, this.config.profiles[i].column, a, b));
    this.drawTpoLines();
    // Separators
    ctx.strokeStyle = t.panelBorder; ctx.lineWidth = 1; ctx.beginPath();
    ctx.moveTo(L.plot.w + 0.5, 0); ctx.lineTo(L.plot.w + 0.5, L.height);
    for (const r of [...L.panes, ...(L.stats ? [L.stats] : []), L.time]) { ctx.moveTo(0, r.y + 0.5); ctx.lineTo(L.plot.w, r.y + 0.5); }
    for (const r of L.profiles) { ctx.moveTo(r.x + 0.5, 0); ctx.lineTo(r.x + 0.5, r.h); }
    ctx.stroke();
  }
  private drawGrid(a: number, b: number) {
    const ctx = this.ctx, t = theme(), L = this.layout, step = this.priceStep();
    ctx.strokeStyle = t.grid; ctx.lineWidth = 1; ctx.beginPath();
    const top = Math.floor(this.view.top / step) * step;
    for (let k = top; this.y(k) < L.plot.h; k -= step) { const y = Math.round(this.y(k)) + 0.5; ctx.moveTo(0, y); ctx.lineTo(L.plot.w, y); }
    for (const [x] of this.timeTicks(a, b)) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, L.plot.h); }
    ctx.stroke();
  }
  /** Grid bands of a variable-tick instrument (core/instrument.mjs gridBands; null = fixed tick). F17.02 / F01. */
  bandsNow() { return gridBands(this.store?.inst); }
  /** The tradable price (grid index) nearest a fractional index: band ticks on a variable-tick instrument, else rounding. */
  snapTick(k: number) { return snapToBand(this.bandsNow(), k); }
  private priceStep() {
    const minPx = 26; const inst = this.store!.inst, lcm = bandStepLcm(this.bandsNow()); // variable tick: steps that land on every band's grid
    for (const m of [1, 2, 4, 5, 10, 20, 25, 40, 50, 100, 200, 250, 400, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000, 100000]) {
      if (m % lcm) continue;
      // Prefer round price steps (e.g. whole points) when the tick is fractional.
      if (m * this.view.tickPx >= minPx && (Math.abs(m * inst.tickSize * 1e6 - Math.round(m * inst.tickSize) * 1e6) < 1 || m * inst.tickSize < 1)) return m;
    }
    return 100000;
  }
  /**
   * The chart's session key (residuals-final item 4, F18.01; docs/SESSIONS.md#groups): the exchange plus the root for a product
   * with its own session group (CBOT grains 19:00 / 13:20 CT with the 07:45–08:30 break; YM / MYM on CME equity hours), else
   * the bare exchange — the key the hub's markets and the store's session tracker use, so the chart's session lines, resets,
   * trade dates, bar periods, IB / TPO windows and countdowns agree with them.
   */
  sessKey(): string { const inst: any = this.store?.inst; return inst ? sessionKey(String(inst.exchange || 'CME'), inst.root || inst.symbol || null) : 'CME'; }
  // ---- Overlay Symbol (residuals-final item 6; overlay-symbol.ts, DEFINITIONS #overlay-symbol) -----------------------------
  /** The overlay line of the visible bars (also read by tests and the browser checks through canvas.dataset.overlay). */
  overlayNow(a: number, b: number): OverlayLine | null {
    const set = readOverlaySettings(this.config.overlay); if (!set || !this.store) return null;
    const o = this.host.overlayStore?.() ?? null, oi: any = o?.ready ? o.inst : null, bi: any = this.store.inst;
    if (o?.ready) this.requestOverlayHistory(o);
    const hist = o && this.overlayHist && this.overlayHist.id === o.id ? this.overlayHist.bars : null;
    return overlayLine(this.bars, bi.tickSize, oi ? { tape: o!.tape, tickSize: oi.tickSize, symbol: String(oi.symbol), currency: oi.currency, history: hist } : null, { symbol: String(bi.symbol), currency: bi.currency }, set, this.clock(), a, b, us => this.timeLabel(us, 86400) + ' ' + this.timeLabel(us, 60));
  }
  private drawOverlaySymbol(a: number, b: number) {
    const ctx = this.ctx, t = theme(), L = this.layout, set = readOverlaySettings(this.config.overlay)!, line = this.overlayNow(a, b);
    ctx.font = FONT_SMALL; ctx.textBaseline = 'top';
    if (!line || !line.ok) { const why = line && !line.ok ? line.reason : 'no overlay'; ctx.fillStyle = t.warn; ctx.fillText('Overlay ' + set.key + ': ' + why, L.plot.x + 6, L.plot.y + L.plot.h - 30); this.canvas.dataset.overlay = JSON.stringify({ ok: false, reason: why }); return; }
    const tick = this.store!.inst.tickSize, own = line.own, h = L.plot.h;
    const yOf = (v: number) => line.onPrice ? this.y(v / tick) : 6 + (own!.hi - v) / (own!.hi - own!.lo) * (h - 12);
    ctx.strokeStyle = set.color; ctx.lineWidth = 1.5; ctx.beginPath(); let on = false;
    for (let i = a; i <= b && i < line.values.length; i++) { const v = line.values[i]; if (v == null) { on = false; continue; } const x = this.x(i), y = yOf(v); if (on) ctx.lineTo(x, y); else { ctx.moveTo(x, y); on = true; } }
    ctx.stroke();
    if (own) { ctx.fillStyle = set.color; ctx.fillText(String(+own.hi.toFixed(6)), L.plot.x + 4, L.plot.y + 4); ctx.textBaseline = 'bottom'; ctx.fillText(String(+own.lo.toFixed(6)), L.plot.x + 4, L.plot.y + h - 4); ctx.textBaseline = 'top'; }
    ctx.fillStyle = set.color; ctx.fillText('⊕ ' + line.label + (line.latest ? ' · ' + line.latest.text : '') + (line.notes.length ? ' · ' + line.notes.join(' ') : ''), L.plot.x + 6, L.plot.y + h - 30);
    this.canvas.dataset.overlay = JSON.stringify({ ok: true, mode: line.mode, onPrice: line.onPrice, factor: line.factor, anchor: line.anchor, latest: line.latest, label: line.label }); // inspection hook
  }
  /**
   * The overlay instrument's history bars of the chart's window (DEFINITIONS #overlay-history): the chart's own history request
   * (days, bar size) for the overlay's store, ending at its session open; asked once per overlay / window. Tick-precision charts ask none.
   */
  private overlayHist: { key: string; id: string; bars: OverlayHistoryBar[] } | null = null; private overlayHistKey = '';
  private requestOverlayHistory(o: MarketStore) {
    const spec = this.config.spec; if (this.config.historyPrecision === 'tick' || (spec.kind !== 'time' && spec.kind !== 'period')) return;
    const seconds = spec.kind === 'period' ? 86400 : spec.seconds, days = spec.kind === 'period' ? this.config.periodDays : this.config.historyDays;
    if (days <= 0 || (seconds % 60 !== 0 && seconds < 86400) || !o.sessionStart) return;
    const endS = historyEndS(sessionKey(String(o.inst.exchange), (o.inst as any).root || String(o.inst.symbol)), o.sessionStart), key = o.id + '|' + seconds + '|' + days + '|' + endS;
    if (key === this.overlayHistKey) return; this.overlayHistKey = key;
    void this.host.requestHistory(o, days, seconds, endS).then(rows => {
      if (this.overlayHistKey !== key) return;
      const bars = spec.kind === 'period' ? historyBars(rows, o.inst.tickSize, 86400, o.sessionStart) : historyBars(rows, o.inst.tickSize, seconds, o.sessionStart);
      this.overlayHist = { key, id: o.id, bars: overlayHistory(bars, seconds) }; this.dirty = true;
    }).catch(() => { /* history optional: the overlay starts at its tape */ });
  }
  // ---- auction prints in the footprint and volume profiles (residuals-final item 5; auction-bars.ts) ----------------------
  /** Whether the chart leaves auction prints out of its footprint and volume profiles (config.auctions 'exclude'). */
  auctionsOut() { return readAuctionSetting(this.config.auctions) === 'exclude' && !!this.store; }
  /** The store tape's auction scanner (TradeDesk's rule; null when the chart includes them). */
  auctionScan() { const s = this.store; return this.auctionsOut() && s ? auctionScanner(s.tape, String(s.inst.exchange || 'CME'), (s.inst as any).root || null) : null; }
  private fpCache: { bars: Bar[]; n: number; last: number; vol: number; rows: number; tape: unknown; out: Bar[] } | null = null;
  /** The bars the footprint and volume profiles read: this.bars, or (exclude) copies of the bars holding auction prints without them. */
  fpBars(): Bar[] {
    const sc = this.auctionScan(); if (!sc || !this.store) return this.bars;
    const tape = this.store.tape, b = this.bars, lb = b[b.length - 1], c = this.fpCache;
    if (c && c.bars === b && c.n === b.length && c.last === (lb?.last ?? -1) && c.vol === (lb?.volume ?? 0) && c.rows === sc.rows.size && c.tape === tape) return c.out;
    const out = barsWithoutAuctions(b, tape, sc.rows).bars;
    this.fpCache = { bars: b, n: b.length, last: lb?.last ?? -1, vol: lb?.volume ?? 0, rows: sc.rows.size, tape, out }; return out;
  }
  /** The tape the footprint size filter and trade-time profile edges read: the store's, or (exclude) its auction-masked view. */
  fpTape(): any { const s = this.store; if (!s) return null; const sc = this.auctionScan(); return sc ? maskedTape(s.tape, sc) : s.tape; }
  /** The session column (ETH reset): the store's session profile, less the session's auction prints when they are excluded. */
  private sessionColumnProfile(): Profile {
    const s = this.store!, rows = new Map([...s.profile].map(([k, r]) => [k, [r[0], r[1], r[2]] as [number, number, number]])); let total = s.session.volume;
    const sc = this.auctionScan();
    if (sc) for (const i of sc.rows) { if (i >= s.tape.length || s.tape.time[i] < s.sessionStart) continue; const row = rows.get(s.tape.tick[i]); if (!row) continue; const q = Math.min(row[2], s.tape.size[i]); row[2] -= q; total -= q; if (row[0] + row[1] + row[2] === 0) rows.delete(s.tape.tick[i]); }
    return finishProfile(rows, total);
  }
  // Session boundaries are whole minutes, so results are memoised per minute (Intl lookups are slow).
  // Keyed by exchange + mode (+ custom window), then by the minute (numbers: no string per call); the last answer per mode is
  // kept apart, as consecutive calls mostly ask for the same minute.
  private sessionMemo = new Map<string, Map<number, number>>(); private sessionMemoSize = 0;
  private sessKeyInst: unknown = undefined; private sessKeyValue = 'CME';
  private lastSeg: Record<string, { prefix: string; minute: number; value: number }> = {};
  /** sessKey(), kept per instrument object. */
  private sessKeyNow() { const inst = this.store?.inst; if (inst !== this.sessKeyInst) { this.sessKeyInst = inst; this.sessKeyValue = this.sessKey(); } return this.sessKeyValue; }
  private memoSegment(start: number, mode: 'eth' | 'rth' | 'custom') {
    const exchange = this.sessKeyNow(), minute = Math.floor(start / 60e6), w = this.config.sessionWindow;
    const prefix = mode === 'custom' ? exchange + mode + w.from + '-' + w.to : exchange + mode, last = this.lastSeg[mode];
    if (last && last.minute === minute && last.prefix === prefix) return last.value;
    let byMinute = this.sessionMemo.get(prefix); if (!byMinute) this.sessionMemo.set(prefix, byMinute = new Map());
    let v = byMinute.get(minute);
    if (v === undefined) {
      if (this.sessionMemoSize > 200000) { this.sessionMemo.clear(); this.sessionMemoSize = 0; this.sessionMemo.set(prefix, byMinute = new Map()); }
      v = mode === 'custom' ? resetSegmentStart(exchange, minute * 60e3, 'custom', w) : segmentStart(exchange, minute * 60e3, mode); byMinute.set(minute, v!); this.sessionMemoSize++;
    }
    this.lastSeg[mode] = { prefix, minute, value: v! };
    return v!;
  }
  /** Trading-session start (ms) of a bar start (µs), not the reset split: prior-day levels, IB, higher-timeframe buckets. */
  private sessionOf = (start: number) => this.memoSegment(start, 'eth');
  /** Reset segment for VWAP / CVD / profiles / stats session rows / trackers (docs/STUDIES.md#session-reset): ETH, the RTH split or a custom window. */
  private segmentOf = (start: number) => this.memoSegment(start, this.config.sessionMode);
  /** How the overlays reset (their notes). */
  private resetWords() { return resetText(this.config.sessionMode, this.config.sessionWindow); }
  private drawSessionBreaks(a: number, b: number) {
    if (!isIntraday(this.config.spec)) return;
    const ctx = this.ctx, t = theme(); ctx.strokeStyle = rgba(t.textDim, 0.35); ctx.setLineDash([3, 4]); ctx.beginPath();
    // A view whose left edge is past the last bar (zoomed or panned beyond the data) draws no bars: a > b, and bars[a - 1]
    // may not exist (it threw on every frame and blanked the chart; found in the FIX11 normal-UI run).
    if (a > b) { ctx.setLineDash([]); return; }
    // Breaks mark the reset segments (docs/CHART.md "dashed session breaks at each reset segment"): segmentOf, the same split
    // VWAP / CVD / profiles reset on (RTH split or custom window included), not the trading session.
    let prev = a > 0 ? this.segmentOf(this.bars[a - 1].start) : NaN;
    for (let i = a; i <= b; i++) { const s = this.segmentOf(this.bars[i].start); if (s !== prev && !Number.isNaN(prev)) { const x = Math.round(this.x(i) - this.view.spacing / 2) + 0.5; ctx.moveTo(x, 0); ctx.lineTo(x, this.layout.plot.h); } prev = s; }
    ctx.stroke(); ctx.setLineDash([]);
  }
  /** Candles (bodyOnly: no wicks), coloured by direction or delta and optionally as wide as their volume (docs/CHART.md#series). */
  private drawCandles(a: number, b: number, bodyOnly = false) {
    const ctx = this.ctx, t = theme(), sp = this.view.spacing, full = Math.max(1, Math.min(sp * 0.72, sp - 1));
    const widths = this.config.volumeWidth && a <= b ? volumeWidths(this.bars, a, b) : null;
    const pal = seriesPalette(t, this.config.seriesColors), tones = { up: [pal.wickUp, pal.up], down: [pal.wickDown, pal.down], neutral: [pal.neutral, pal.neutral] };
    for (let i = a; i <= b; i++) {
      const bar = this.bars[i]; if (!bar.trades && !bar.history && !(this.config.spec.kind === 'renko' && bar.first < 0)) continue;
      const up = bar.close >= bar.open, x = this.x(i), tone = tones[candleTone(bar, this.config.seriesColor)], bw = widths ? Math.max(1, full * widths[i - a]) : full, p = ohlcOf(bar);
      if (!bodyOnly && bar.trades) { ctx.fillStyle = tone[0]; const yh = this.y(p.high + 0.5), yl = this.y(p.low - 0.5); ctx.fillRect(Math.round(x) - 0.5, yh, 1, yl - yh); }
      const yo = this.y(p.open + (up ? -0.5 : 0.5)), yc = this.y(p.close + (up ? 0.5 : -0.5));
      ctx.fillStyle = tone[1];
      ctx.fillRect(Math.round(x - bw / 2), Math.min(yo, yc), Math.max(1, Math.round(bw)), Math.max(1, Math.abs(yc - yo)));
    }
  }
  /**
   * Higher-timeframe candles (docs/CHART.md#inspection F07.06): boxes or vertical candles from the chart's own bars, the newest
   * N, the previous completed candle's values extended, and the forming candle dashed and labelled (bars so far only).
   */
  private drawHtf(st: StudyConfig, all: { start: number; first: number; last: number; open: number; high: number; low: number; close: number }[], a: number, b: number) {
    const ctx = this.ctx, t = theme(), set = st.settings, sec = Number(set.seconds) || 3600, n = all.length;
    const formingOf = (box: typeof all[number], k: number) => k === n - 1 && (sec >= 86400 ? this.sessionOf(this.clock()) * 1000 <= box.start : this.clock() < box.start + sec * 1e6);
    const shown = set.limit > 0 ? all.slice(Math.max(0, n - set.limit)) : all, off = n - shown.length;
    this.canvas.dataset['htf_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify(shown.map((x, k) => [x.start, x.open, x.high, x.low, x.close, formingOf(x, k + off)])); // inspection hook
    shown.forEach((box, k) => {
      if (box.last < a || box.first > b) return;
      const forming = formingOf(box, k + off), x0 = this.x(box.first) - this.view.spacing / 2, x1 = this.x(box.last) + this.view.spacing / 2, up = box.close >= box.open, color = up ? t.candleUp : t.candleDown;
      ctx.lineWidth = 1; ctx.setLineDash(forming ? [2, 3] : [4, 3]);
      if (set.mode === 'vertical') {
        ctx.strokeStyle = rgba(t.textDim, 0.5); ctx.beginPath(); ctx.moveTo(Math.round(x0) + 0.5, 0); ctx.lineTo(Math.round(x0) + 0.5, this.layout.plot.h); ctx.stroke(); ctx.setLineDash(forming ? [2, 3] : []);
        const cx = (x0 + x1) / 2, w = Math.max(3, (x1 - x0) * 0.6);
        ctx.strokeStyle = rgba(color, 0.8); ctx.beginPath(); ctx.moveTo(cx, this.y(box.high + 0.5)); ctx.lineTo(cx, this.y(box.low - 0.5)); ctx.stroke();
        ctx.fillStyle = rgba(color, forming ? 0.12 : 0.22); const yb = this.y(Math.max(box.open, box.close) + 0.5); ctx.fillRect(cx - w / 2, yb, w, Math.abs(this.y(box.open) - this.y(box.close)) + this.view.tickPx); ctx.strokeRect(cx - w / 2, yb, w, Math.abs(this.y(box.open) - this.y(box.close)) + this.view.tickPx);
      } else {
        ctx.strokeStyle = rgba(color, forming ? 0.45 : 0.7);
        ctx.strokeRect(x0 + 0.5, this.y(box.high + 0.5), x1 - x0, this.y(box.low - 0.5) - this.y(box.high + 0.5));
        ctx.fillStyle = rgba(color, 0.05); ctx.fillRect(x0, this.y(Math.max(box.open, box.close) + 0.5), x1 - x0, Math.abs(this.y(box.open) - this.y(box.close)) + this.view.tickPx);
      }
      ctx.setLineDash([]);
      if (forming) { ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.fillText('forming', x0 + 3, this.y(box.high + 0.5) - 3); }
    });
    // The previous completed candle's open / high / low / close across the current (newest) period.
    if (set.extendPrior && n >= 2) {
      const prev = all[n - 2], cur = all[n - 1], x0 = this.x(cur.first) - this.view.spacing / 2, W = this.layout.plot.w, inst = this.store!.inst;
      ctx.setLineDash([6, 4]); ctx.font = FONT_SMALL;
      for (const [label, tick] of [['pO', prev.open], ['pH', prev.high], ['pL', prev.low], ['pC', prev.close]] as [string, number][]) {
        const y = Math.round(this.y(tick)) + 0.5; ctx.strokeStyle = rgba(t.textDim, 0.7); ctx.beginPath(); ctx.moveTo(Math.max(0, x0), y); ctx.lineTo(W, y); ctx.stroke();
        ctx.fillStyle = t.textDim; ctx.fillText(label + ' ' + formatTick(inst, tick), W - 70, y - 2);
      }
      ctx.setLineDash([]);
    }
  }
  /** Point and figure columns: an X (up) or O (down) per box from the column's low to its high (docs/CHART.md#bars). */
  private drawPnf(a: number, b: number) {
    const spec = this.config.spec; if (spec.kind !== 'pnf') return;
    const ctx = this.ctx, pal = seriesPalette(theme(), this.config.seriesColors), box = spec.box, B = this.bandsNow(), ord = (k: number) => bandOrdinal(B, k), idx = (o: number) => ordinalIndex(B, o);
    const h = (B ? idx(box) - idx(0) : box) * this.view.tickPx, w = Math.min(this.view.spacing * 0.8, Math.max(4, h)); // boxes of `box` band ticks (F17.02)
    ctx.lineWidth = 1.2;
    for (let i = a; i <= b; i++) {
      const bar = this.bars[i], x = this.x(i), dn = bar.close < bar.open; ctx.strokeStyle = dn ? pal.down : pal.up; ctx.beginPath();
      for (let k = Math.floor(ord(bar.low) / box); k * box <= ord(bar.high); k++) {
        const y0 = this.y(idx((k + 1) * box) - 0.5), y1 = this.y(idx(k * box) - 0.5), cy = (y0 + y1) / 2, r = Math.max(1.5, Math.min(w, Math.abs(y1 - y0)) / 2 - 1);
        if (dn) { ctx.moveTo(x + r, cy); ctx.arc(x, cy, r, 0, Math.PI * 2); } else { ctx.moveTo(x - r, cy - r); ctx.lineTo(x + r, cy + r); ctx.moveTo(x + r, cy - r); ctx.lineTo(x - r, cy + r); }
      }
      ctx.stroke();
    }
  }
  /** Delta bars on a market with no sided trade at all: none can close (docs/CHART.md#bars). */
  deltaWithoutSides() { return this.config.spec.kind === 'delta' && this.bars.length > 0 && this.bars.every(b => b.buy + b.sell === 0); }
  /** Desk features this chart's settings use (core/capabilities.mjs FEATURES keys). */
  featuresInUse(): string[] {
    const c = this.config, out: string[] = [];
    if (c.style === 'footprint') out.push('footprint');
    if (c.heatmap.enabled || c.style === 'heatmap') out.push('heatmap');
    if (c.panes.some(p => ['delta', 'cvd', 'cvdh', 'deltaPct'].includes(p.study)) || c.profiles.some(p => p.column === 'delta')) out.push('delta');
    // The session / visible profile columns need individual trades (Monday Nov 2 item 10: a Schwab chart showed an empty
    // session profile with no word why). The volume pane needs trades or the source's own bars (2026-11-16: drawVolumePane).
    if (c.panes.some(p => p.study === 'volume')) out.push('volume');
    if (c.profiles.some(p => p.column === 'session' || p.column === 'visible')) out.push('profile');
    if (c.profiles.some(p => p.column === 'book')) out.push('dom');
    if (c.signals?.enabled) out.push('iceberg', 'sweep', 'absorption');
    if (c.gex?.enabled || c.gexHeat?.enabled || c.profiles.some(p => p.column === 'gex' || p.column === 'hedging')) out.push('gamma');
    return out;
  }
  /**
   * F17.03: the features in use that this market's capability matrix (host `capabilities`, the instrument details' matrix)
   * disables or limits, each with featureState's reason. Disabled ones are written on the plot; all are in the canvas data.
   */
  featureStates(): { feature: string; state: string; reason: string }[] {
    const m = this.host.capabilities?.(); if (!m) return [];
    // Gamma is judged with the gamma service's answer, not the trade source's row alone (Monday Nov 2 item 1: a trade-only
    // chart said "Disabled — Gamma / options needs option greeks" over the Schwab levels it was drawing). While the host is
    // still waiting for the service's first answer (gexPending) the feature is loading, so no warning flashes on open.
    const g = this.host.gex?.() ?? (this.host.gexPending?.() ? { status: 'loading' } : null);
    return this.featuresInUse().map(f => ({ feature: f, ...(f === 'gamma' ? gammaFeatureState(m, g) : featureState(m, f)) })).filter(x => x.state !== 'enabled');
  }
  private drawDisabledFeatures() {
    const list = this.featureStates(), off = list.filter(x => x.state === 'disabled'); this.canvas.dataset.features = list.length ? JSON.stringify(list) : '';
    if (!off.length) return;
    const ctx = this.ctx, t = theme(), W = this.layout.plot.w; ctx.font = FONT_SMALL; ctx.fillStyle = t.warn;
    // A long reason wraps onto a second line at a word boundary before it is cut (Monday Nov 2 item 10: the sentence saying
    // where prints come from fell off the end of a single line on a 900 px plot).
    let y = 58;
    for (const x of off) for (const line of wrapLines('Disabled — ' + x.reason, Math.max(20, Math.floor((W - 24) / 5.6)), 2)) { ctx.fillText(line, 12, y); y += 14; }
  }
  private drawNotice(text: string) { const ctx = this.ctx; ctx.font = FONT; ctx.fillStyle = theme().warn; ctx.fillText(text, 12, 40); this.canvas.dataset.notice = text; }
  /**
   * Minute-history bars on a shaded band, labelled at the boundary with the tick tape (docs/CHART.md#bars "History
   * precision"): history footprints are minute profiles with no intrabar order.
   */
  private drawHistoryBand(a: number, b: number) {
    if (a > b) { this.canvas.dataset.historyBand = ''; return; }
    let last = -1; for (let i = a; i <= b; i++) if (this.bars[i].history) last = i;
    let first = -1; for (let i = a; i <= b; i++) if (this.bars[i].history) { first = i; break; }
    this.canvas.dataset.historyBand = first < 0 ? '' : JSON.stringify([first, last]); // inspection hook
    if (first < 0) return;
    const ctx = this.ctx, t = theme(), x0 = this.x(first) - this.view.spacing / 2, x1 = this.x(last) + this.view.spacing / 2;
    ctx.fillStyle = rgba(t.textDim, 0.07); ctx.fillRect(x0, 0, x1 - x0, this.layout.plot.h);
    ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; const label = this.config.spec.kind === 'period' ? 'daily history' : 'minute history';
    ctx.fillText(label, Math.max(4, x1 - ctx.measureText(label).width - 4), this.layout.plot.h - 6);
  }
  private drawOhlc(a: number, b: number) {
    const ctx = this.ctx, sp = this.view.spacing, pal = seriesPalette(theme(), this.config.seriesColors); ctx.lineWidth = 1;
    for (let i = a; i <= b; i++) {
      const bar = this.bars[i]; if (!bar.trades && !bar.history) continue; const x = Math.round(this.x(i)) + 0.5, tone = candleTone(bar, this.config.seriesColor);
      ctx.strokeStyle = tone === 'up' ? pal.up : tone === 'down' ? pal.down : pal.neutral; ctx.beginPath();
      const p = ohlcOf(bar); ctx.moveTo(x, this.y(p.high)); ctx.lineTo(x, this.y(p.low));
      ctx.moveTo(x - sp * 0.35, this.y(p.open)); ctx.lineTo(x, this.y(p.open)); ctx.moveTo(x, this.y(p.close)); ctx.lineTo(x + sp * 0.35, this.y(p.close));
      ctx.stroke();
    }
  }
  private drawLine(a: number, b: number, thin = false) {
    const ctx = this.ctx, t = theme(); ctx.strokeStyle = thin ? rgba(t.text, 0.8) : seriesPalette(t, this.config.seriesColors).line; ctx.lineWidth = thin ? 1 : 1.5; ctx.beginPath();
    for (let i = a; i <= b; i++) { const p = [this.x(i), this.y(ohlcOf(this.bars[i]).close)] as const; if (i === a) ctx.moveTo(...p); else ctx.lineTo(...p); }
    ctx.stroke();
  }
  /** The visible bars' footprint cells (rules in ../footprint.ts), kept for the hover. */
  private fpCells = new Map<number, FootprintCells>();
  private footprintCellsOf(i: number, rt: number) {
    const fp = this.config.footprint;
    return footprintCells(this.fpBars()[i] ?? this.bars[i], rt, { minSize: fp.minSize, unit: fp.filterUnit, tape: this.fpTape() });
  }
  private drawFootprint(a: number, b: number) {
    const ctx = this.ctx, t = theme(), fp = this.config.footprint, pal = footprintPalette(t, fp.colors), sp = this.view.spacing, rt = this.rowTicks();
    const rowPx = rt * this.view.tickPx, colW = Math.max(2, sp - 3), candleW = fp.showCandle && colW > 24 ? 4 : 0;
    const showText = rowPx >= 9 && colW >= 34, fontPx = Math.max(8, Math.min(12, Math.floor(rowPx - 2))), font = (bold: boolean) => (bold ? 'bold ' : '') + fontPx + 'px "Segoe UI", system-ui, sans-serif';
    const histogram = fp.display === 'histogram' && fp.mode !== 'volume' && fp.mode !== 'profile';
    // Cells per bar (grouping and the size filter) and scales across the visible range.
    this.fpCells.clear();
    let maxVol = 1, maxDelta = 1, maxSide = 1;
    for (let i = a; i <= b; i++) {
      const c = this.footprintCellsOf(i, rt); this.fpCells.set(i, c);
      for (const r of c.rows.values()) { const v = r[0] + r[1] + r[2]; if (v > maxVol) maxVol = v; const d = Math.abs(r[1] - r[0]); if (d > maxDelta) maxDelta = d; if (r[0] > maxSide) maxSide = r[0]; if (r[1] > maxSide) maxSide = r[1]; }
    }
    const scale = { maxVol, maxSide, maxDelta }, inspect: any[] = [];
    ctx.textBaseline = 'middle'; ctx.font = font(false);
    for (let i = a; i <= b; i++) {
      const bar = this.bars[i], c = this.fpCells.get(i)!, g = c.rows, left = this.x(i) - sp / 2 + 1.5, cellX = left + candleW + (candleW ? 1 : 0), cellW = colW - candleW - (candleW ? 1 : 0);
      if (candleW) {
        const up = bar.close >= bar.open, sp2 = seriesPalette(t, this.config.seriesColors); ctx.fillStyle = up ? sp2.up : sp2.down;
        const yo = this.y(Math.max(bar.open, bar.close) + 0.5), yc = this.y(Math.min(bar.open, bar.close) - 0.5);
        ctx.fillRect(left, yo, candleW, Math.max(1, yc - yo));
        ctx.fillRect(left + candleW / 2 - 0.5, this.y(bar.high + 0.5), 1, this.y(bar.low - 0.5) - this.y(bar.high + 0.5));
      }
      if (c.filter === 'unavailable') {
        // Size filter on a bar without trade sizes (history): no cells — never the unfiltered ones — and a mark over its range.
        ctx.fillStyle = rgba(t.textDim, 0.12); const y0 = this.y(bar.high + 0.5); ctx.fillRect(cellX, y0, cellW, this.y(bar.low - 0.5) - y0);
        if (showText) { ctx.textAlign = 'center'; ctx.fillStyle = t.textDim; ctx.font = font(false); ctx.fillText('no trade sizes', cellX + cellW / 2, this.y((bar.high + bar.low) / 2)); }
        inspect.push({ i, filter: c.filter, total: c.total });
        continue;
      }
      const imb = fp.showImbalance && fp.highlight === 'imbalance' ? footprintImbalances(g, fp, rt) : null;
      const pocKey = footprintPoc(g);
      for (const [k, r] of g) {
        const y0 = this.y(k + rt - 0.5), y1 = this.y(k - 0.5), h = Math.max(1, y1 - y0 - (rowPx > 6 ? 1 : 0)), ym = (y0 + y1) / 2;
        const vol = r[0] + r[1] + r[2], delta = r[1] - r[0];
        if (fp.mode === 'profile' || fp.mode === 'volume') {
          const len = cellW * vol / maxVol;
          if (fp.mode === 'profile') { const sellW = vol ? len * r[0] / vol : 0; ctx.fillStyle = pal.bid; ctx.fillRect(cellX, y0, sellW, h); ctx.fillStyle = pal.ask; ctx.fillRect(cellX + sellW, y0, len - sellW, h); }
          else { ctx.fillStyle = k === pocKey ? pal.poc : pal.volume; ctx.globalAlpha = 0.85; ctx.fillRect(cellX, y0, len, h); ctx.globalAlpha = 1; }
        } else if (histogram) {
          for (const s of histogramSpans(fp.mode, r, scale)) { ctx.fillStyle = s.kind === 'volume' ? rgba(pal.volume, 0.6) : s.kind === 'buy' ? pal.ask : pal.bid; ctx.fillRect(cellX + s.x * cellW, y0, s.w * cellW, h); }
        } else if (fp.colorBy !== 'none') {
          ctx.fillStyle = fp.colorBy === 'volume' ? rgba(pal.volume, 0.12 + 0.75 * vol / maxVol) : (pal.chosenSides ? rgba(delta >= 0 ? pal.ask : pal.bid, 0.12 + 0.7 * Math.abs(delta) / maxDelta) : rangeColor(t, delta >= 0 ? 'ask' : 'bid', Math.abs(delta) / maxDelta));
          ctx.fillRect(cellX, y0, cellW, h);
        }
        const buyImb = !!imb?.buy.has(k), sellImb = !!imb?.sell.has(k), dom = fp.highlight === 'dominant' ? dominantSide(r) : 0;
        if (showText && (fp.mode === 'volume' || fp.mode === 'profile')) {
          // The per-bar profiles keep their volume number in each row (every side), plain text as before.
          ctx.textAlign = 'center'; ctx.font = font(false); ctx.fillStyle = pal.text; ctx.fillText(cellNumber(vol, fp), cellX + cellW / 2, ym);
        } else if (showText) {
          // Text colour is its own setting (textBy), independent of the background: imbalance / dominant marks are bold in their side's colour.
          const sideColor = (side: 1 | -1, marked: boolean) => marked || fp.textBy === 'side' ? (side > 0 ? pal.imbAsk : pal.imbBid) : pal.text;
          if (fp.mode === 'bidask') {
            const mid = cellX + cellW / 2, sellMark = sellImb || dom < 0, buyMark = buyImb || dom > 0;
            ctx.textAlign = 'right'; ctx.fillStyle = sideColor(-1, sellMark); ctx.font = font(sellMark); ctx.fillText(cellNumber(r[0], fp), mid - 3, ym);
            ctx.textAlign = 'left'; ctx.fillStyle = sideColor(1, buyMark); ctx.font = font(buyMark); ctx.fillText(cellNumber(r[1], fp), mid + 3, ym);
          } else {
            const text = fp.mode === 'delta' ? cellNumber(delta, fp, true) : cellNumber(vol, fp) + ' · ' + cellNumber(delta, fp, true);
            ctx.textAlign = 'center'; ctx.font = font(false);
            // Delta keeps its sign colour unless plain; delta + volume is coloured only with "side".
            ctx.fillStyle = fp.textBy === 'plain' || (fp.textBy === 'imbalance' && fp.mode === 'deltaVolume') ? pal.text : delta >= 0 ? pal.imbAsk : pal.imbBid;
            ctx.fillText(text, cellX + cellW / 2, ym);
          }
        } else if (buyImb || sellImb) {
          ctx.fillStyle = buyImb ? pal.imbAsk : pal.imbBid; ctx.fillRect(cellX + cellW - 2, y0, 2, h);
        }
        // No-side volume: a dot on the centre line (bid × ask and delta never include it; the hover gives the amount).
        if (r[2] > 0 && (fp.mode === 'bidask' || fp.mode === 'delta') && rowPx >= 5) { ctx.fillStyle = t.textDim; ctx.fillRect(cellX + cellW / 2 - 1, ym - 1, 2, 2); }
        else if (fp.mode === 'bidask' && showText && !histogram) { ctx.fillStyle = rgba(t.textDim, 0.6); ctx.fillRect(cellX + cellW / 2 - 0.5, y0 + 2, 1, h - 3); }
        if (fp.showPoc && k === pocKey && fp.mode !== 'volume') { ctx.strokeStyle = pal.poc; ctx.lineWidth = 1; ctx.strokeRect(cellX + 0.5, y0 + 0.5, cellW - 1, h - 1); }
      }
      if (imb) for (const [lo, hi] of [...imb.stackedBuy, ...imb.stackedSell]) {
        const buy = imb.stackedBuy.some(s => s[0] === lo && s[1] === hi);
        ctx.fillStyle = buy ? pal.imbAsk : pal.imbBid; ctx.fillRect(cellX + cellW + 0.5, this.y(hi + rt - 0.5), 2, this.y(lo - 0.5) - this.y(hi + rt - 0.5));
      }
      // Unfinished auction marks
      const ua = unfinished(bar);
      if (ua.high || ua.low) { ctx.fillStyle = t.warn; if (ua.high) ctx.fillRect(cellX, this.y(bar.high + 0.5) - 2, cellW, 2); if (ua.low) ctx.fillRect(cellX, this.y(bar.low - 0.5), cellW, 2); }
      const sorted = [...g].sort((x, y) => x[0] - y[0]);
      inspect.push({ i, filter: c.filter, shown: c.shown, total: c.total, poc: pocKey, rows: sorted.map(([k, r]) => [k, ...r]),
        ...(imb ? { buy: [...imb.buy].sort((x, y) => x - y), sell: [...imb.sell].sort((x, y) => x - y), stackedBuy: imb.stackedBuy, stackedSell: imb.stackedSell } : {}),
        ...(fp.highlight === 'dominant' ? { dominant: sorted.map(([k, r]) => [k, dominantSide(r)]) } : {}) });
    }
    this.canvas.dataset.footprint = JSON.stringify({ rowTicks: rt, mode: fp.mode, display: histogram ? 'histogram' : 'boxes', bars: inspect }); // inspection hook (tests, browser checks)
    ctx.textAlign = 'left';
  }
  /**
   * Liquidity heatmap (docs/HEATMAP.md): fine (250 ms) or coarse (2 s) columns per the time-resolution setting,
   * aggregated into buckets when asked, projected through the depth / price-row / side / size-filter rules and coloured
   * by the chosen palette on the stated scale. The legend, coverage and regime strip are drawn by drawHeatDecor.
   */
  private drawHeat() {
    const s = this.store!, L = this.layout, hs = this.config.heatmap;
    const t0 = this.timeForX(0), t1 = this.timeForX(L.plot.w);
    const res = chooseResolution(hs, t1 - t0, s), cols = res.cols;
    this.heatInfo = { res, scale: null, drawn: 0 };
    if (!cols.length) return;
    const w = Math.max(1, Math.round(L.plot.w * this.dpr)), h = Math.max(1, Math.round(L.plot.h * this.dpr)), dpr = this.dpr;
    const topTick = this.tickAt(0), bottomTick = this.tickAt(L.plot.h), rowSpan = hs.priceRows, luts = this.heatLuts();
    const nowUs = Date.now() * 1000, minExt = Math.max(60e6, res.bucketMs * 1000), sp = this.config.spec, lastBar = this.bars[this.bars.length - 1];
    // Everything the frames and their pixel columns depend on, but the wall clock (the newest frame reaches to now).
    const key = [s.heatVersion, s.resets, res.which, res.bucketMs, res.resMs, cols.length, cols[0]?.t, t0, t1, w, h, dpr, topTick, bottomTick, this.view.spacing, this.view.rightIndex,
      this.bars.length, this.bars[0]?.start, lastBar?.start, sp.kind === 'time' ? sp.seconds : s.tape.length + ':' + lastBar?.end, JSON.stringify(hs), this.lutKey].join('|');
    let k = this.heatKept;
    if (k && k.key === key && k.cols === cols) {
      // Nothing changed but the time: only the newest frame's right edge can move.
      const n = k.frames.length, f = k.frames[n - 1];
      if (!n) { this.heatStats.kept++; this.blitHeat(k, hs); return; }
      const ct = f.t * 1000, next = Math.min(Math.max(f.t1 * 1000, nowUs), ct + minExt);
      if (next < t0 || Math.min(w, Math.ceil(this.xForTime(next) * dpr)) === k.xs[2 * n - 1]) { this.heatStats.kept++; this.blitHeat(k, hs); return; }
    }
    // Frames (kept per column: core/heat-view.mjs HeatFrames — the same frames as aggregate()) and their pixel columns.
    const rowLo = Math.floor(bottomTick) - rowSpan - 1, rowHi = Math.ceil(topTick) + 1;
    const frames = this.heatFrames.frames(cols, t0 / 1000, t1 / 1000, res.bucketMs, res.resMs, hs, rowLo, rowHi), n = frames.length;
    const xs = new Int32Array(2 * n);
    for (let i = 0; i < n; i++) {
      const f = frames[i], ct = f.t * 1000, next = Math.min(i + 1 < n ? frames[i + 1].t * 1000 : Math.max(f.t1 * 1000, nowUs), ct + minExt);
      if (next < t0) { xs[2 * i] = 0; xs[2 * i + 1] = -1; continue; } // not drawn
      xs[2 * i] = Math.max(0, Math.floor(this.xForTime(ct) * dpr)); xs[2 * i + 1] = Math.min(w, Math.ceil(this.xForTime(next) * dpr));
    }
    // What can be kept from the last image: the frames before the first one that changed (same frame, same pixel columns).
    const geom = [w, h, dpr, topTick, bottomTick, rowSpan, JSON.stringify(hs), this.lutKey, t0].join('|');
    const same = k && k.geom === geom && k.cols === cols ? k : null;
    let c = 0;
    if (same) { const m = Math.min(n, same.frames.length); while (c < m && frames[c] === same.frames[c] && xs[2 * c] === same.xs[2 * c] && xs[2 * c + 1] === same.xs[2 * c + 1]) c++; }
    else c = 0;
    // Scale reference: visible rows of every third frame (as before); 'remove'd rows are already gone, 'hide'd ones count.
    let raw = same ? same.raw : new Float64Array(4096), cum = new Int32Array(n + 1), nv = 0;
    if (same && c > 0) { cum.set(same.cum.subarray(0, c + 1)); nv = cum[c]; }
    const topRow = topTick, bottomRow = bottomTick;
    for (let i = c; i < n; i++) {
      const f = frames[i];
      if (!(f.t1 * 1000 < t0 || i % 3)) {
        const keys = f.keys, vals = f.vals;
        if (nv + keys.length > raw.length) { let len = raw.length; while (len < nv + keys.length) len *= 2; const nb = new Float64Array(len); nb.set(raw.subarray(0, nv)); raw = nb; }
        for (let j = 0; j < keys.length; j++) { const row = keys[j]; if (row <= topRow && row + rowSpan - 1 >= bottomRow) raw[nv++] = vals[j]; }
      }
      cum[i + 1] = nv;
    }
    let scale: any;
    if (same && c === n && nv === same.nv) scale = same.scale;
    else { const buf = this.heatScratch.length >= nv ? this.heatScratch : (this.heatScratch = new Float64Array(Math.max(nv, 2 * this.heatScratch.length))); buf.set(raw.subarray(0, nv)); scale = heatScaleOf(buf, nv, hs); }
    this.heatInfo.scale = scale;
    if (!scale) { this.heatKept = null; return; }
    // Same scale: repaint from the first changed frame's pixel column on; else everything.
    const keepPixels = !!same && same.scale && same.scale.sat === scale.sat && same.w === w && same.h === h;
    if (keepPixels) scale = same!.scale; // the same level function
    let X = 0, from = 0;
    if (keepPixels) {
      X = w; for (let i = c; i < n; i++) if (xs[2 * i + 1] > xs[2 * i]) { X = Math.min(X, xs[2 * i]); break; }
      for (let i = c; i < same!.frames.length; i++) if (same!.xs[2 * i + 1] > same!.xs[2 * i]) { X = Math.min(X, same!.xs[2 * i]); break; }
      from = c; while (from > 0 && xs[2 * (from - 1) + 1] > X) from--; // earlier frames reaching into the repainted columns
    }
    const image = keepPixels ? same!.image : this.ctx.createImageData(w, h), px = keepPixels ? same!.px : new Uint32Array(image.data.buffer);
    const perDrawn = new Int32Array(n); if (keepPixels) perDrawn.set(same!.perDrawn.subarray(0, Math.min(c, same!.perDrawn.length)));
    if (keepPixels && X < w) for (let y = 0; y < h; y++) px.fill(0, y * w + X, y * w + w);
    // Row → pixel rows (as before: floor / ceil of the row's edges) and value → colour level (pure; kept per value).
    const ylo = rowLo, Y0 = new Int32Array(rowHi - rowLo + 1), Y1 = new Int32Array(rowHi - rowLo + 1);
    for (let row = rowLo; row <= rowHi; row++) { Y0[row - ylo] = Math.max(0, Math.floor(this.y(row + rowSpan - 0.5) * dpr)); Y1[row - ylo] = Math.min(h, Math.ceil(this.y(row - 0.5) * dpr)); }
    const levelOf = this.heatLevelCache(scale), lutAsk = luts.ask || luts.lut, lutBid = luts.bid || luts.lut, top1 = topTick + 1, bottom1 = bottomTick - 1;
    for (let i = keepPixels ? from : 0; i < n; i++) {
      const x0 = xs[2 * i], x1 = xs[2 * i + 1];
      if (x1 <= x0) continue;
      const f = frames[i], keys = f.keys, vals = f.vals, flags = f.flags, xa = Math.max(x0, X), count = i >= c || !keepPixels;
      let d = 0;
      for (let j = 0; j < keys.length; j++) {
        const row = keys[j];
        if ((flags[j] & HEAT_ROW_FILTERED) || row > top1 || row + rowSpan - 1 < bottom1) continue;
        d++;
        if (xa >= x1) continue;
        const color = (flags[j] & HEAT_ROW_ASK ? lutAsk : lutBid)[levelOf(vals[j])], y0 = Y0[row - ylo], y1 = Y1[row - ylo];
        if (x1 - xa < 8) { for (let y = y0; y < y1; y++) { const o = y * w; for (let x = xa; x < x1; x++) px[o + x] = color; } }
        else for (let y = y0; y < y1; y++) px.fill(color, y * w + xa, y * w + x1);
      }
      if (count) perDrawn[i] = d;
    }
    let drawn = 0; for (let i = 0; i < n; i++) drawn += perDrawn[i];
    if (keepPixels) this.heatStats.partial++; else this.heatStats.full++;
    this.heatInfo.drawn = drawn;
    const off = this.heatCanvas || (this.heatCanvas = document.createElement('canvas'));
    if (off.width !== w || off.height !== h) { off.width = w; off.height = h; }
    if (keepPixels) { if (X < w) off.getContext('2d')!.putImageData(image, 0, 0, X, 0, w - X, h); } else off.getContext('2d')!.putImageData(image, 0, 0);
    k = this.heatKept = { key, geom, cols, frames, xs, raw, cum, nv, scale, image, px, perDrawn, w, h, drawn, res };
    this.blitHeat(k, hs);
  }
  /** The kept heat image onto the chart (and the inspection numbers of the last draw). */
  private blitHeat(k: { scale: any; drawn: number; res: any }, hs: any) {
    this.heatInfo = { res: this.heatInfo?.res ?? k.res, scale: k.scale, drawn: k.drawn };
    this.ctx.save(); this.ctx.setTransform(1, 0, 0, 1, 0, 0); this.ctx.globalAlpha = hs.opacity; this.ctx.drawImage(this.heatCanvas!, 0, 0); this.ctx.restore();
  }
  private heatFrames = new HeatFrames();
  /** Heatmap draws: kept image (nothing changed), partly repainted (from the first changed column), drawn in full. */
  heatStats = { kept: 0, partial: 0, full: 0 };
  private heatKept: any = null;
  private heatScratch = new Float64Array(4096);
  private levelScale: any = null; private levelMemo = new Int16Array(0);
  /** scale.level, remembered for whole values below 65,536 (sizes); others computed. */
  private heatLevelCache(scale: any) {
    if (this.levelScale !== scale) { this.levelScale = scale; if (!this.levelMemo.length) this.levelMemo = new Int16Array(65536); this.levelMemo.fill(-1); }
    const memo = this.levelMemo, level = scale.level;
    return (v: number) => { if (v >= 0 && v < 65536 && (v | 0) === v) { let l = memo[v]; if (l < 0) l = memo[v] = level(v); return l; } return level(v); };
  }
  private heatInfo: { res: any; scale: any; drawn: number } | null = null;
  private lutKey = ''; private luts: { lut: Uint32Array; bid?: Uint32Array; ask?: Uint32Array } | null = null;
  private heatLuts() {
    const k = this.config.heatmap.palette + '|' + this.lut.length + '|' + this.lut[255 * 4] + ',' + this.lut[255 * 4 + 1];
    if (!this.luts || k !== this.lutKey) { this.luts = paletteLuts(this.config.heatmap.palette, theme()); this.lutKey = k; }
    return this.luts;
  }
  /**
   * Heatmap coverage (shaded: no depth recorded / no samples / stale book), the TD Regime strip along the plot's bottom
   * edge (one cell per completed minute, "no data" grey, warming hatched) with its status label. No legend box is drawn
   * (removed 2026-11-16). Inspection hook: canvas.dataset.heat (browser checks).
   */
  private drawHeatDecor(a: number, b: number) {
    const ctx = this.ctx, t = theme(), L = this.layout, hs = this.config.heatmap, s = this.store!;
    const t0 = this.timeForX(0), t1 = this.timeForX(L.plot.w), inspect: any = { coverage: [], regime: null };
    if (hs.coverage) {
      const cov = heatCoverage(s, t0 / 1000, t1 / 1000);
      ctx.save(); ctx.font = FONT_SMALL; ctx.textBaseline = 'top';
      for (const g of cov.intervals) {
        const x0 = Math.max(0, this.xForTime(g.from * 1000)), x1 = Math.min(L.plot.w, this.xForTime(g.to * 1000));
        if (x1 - x0 < 1) continue;
        ctx.fillStyle = rgba(t.textDim, g.kind === 'stale' ? 0.10 : 0.16); ctx.fillRect(x0, 0, x1 - x0, L.plot.h);
        // Its label below the readout line, on an opaque chip of the chart colour in the text colour (round 7 review: grey on the
        // orange heat it read faintly).
        if (x1 - x0 > 60) {
          const text = g.kind === 'stale' ? 'stale book (no updates ≥ 5 s)' : g.kind === 'no samples' ? 'no depth samples (gap)' : 'no depth recorded', w = ctx.measureText(text).width;
          ctx.fillStyle = rgba(t.chartBg, LABEL_CHIP_ALPHA); ctx.fillRect(x0 + 2, 43, w + 4, 13); ctx.fillStyle = t.text; ctx.fillText(text, x0 + 4, 44);
          inspect.coverageLabels = [...(inspect.coverageLabels ?? []), [text, Math.round(x0 + 4)]];
        }
        inspect.coverage.push(g);
      }
      if (cov.fineFrom != null && this.heatInfo?.res.which === 'fine' && cov.fineFrom * 1000 > t0) { const x = this.xForTime(cov.fineFrom * 1000); ctx.strokeStyle = rgba(t.textDim, 0.6); ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(x + 0.5, 0); ctx.lineTo(x + 0.5, L.plot.h); ctx.stroke(); ctx.setLineDash([]); }
      ctx.restore();
    }
    if (hs.regime) { const r = this.regimeNow(); if (r) inspect.regime = r.digest; } // drawn in its own band under the plot (drawRegimeStrip)
    void a; void b;
    this.canvas.dataset.heat = JSON.stringify({ ...inspect, drawn: this.heatInfo?.drawn ?? 0, res: this.heatInfo?.res ? { which: this.heatInfo.res.which, bucketMs: this.heatInfo.res.bucketMs } : null, sat: this.heatInfo?.scale?.sat ?? null });
  }
  private heatCanvas: HTMLCanvasElement | null = null;
  /** The TD Regime strip is shown with the heatmap (its "TD Regime strip" setting) or, chosen, without it (docs/HEATMAP.md#regime). */
  regimeShown() { const hs = this.config.heatmap; return hs.regime !== false && (hs.enabled || this.config.style === 'heatmap' || this.config.regimeAlways === true); }
  /** The TD Regime data clock (µs): the host's market data clock (replay position, live now), else the chart's clock. */
  regimeClockUs() { return this.host.dataClockUs?.() ?? this.clock(); }
  /**
   * The market's shared regime tracker (heat-derived.ts regimeOf) with its display state at the data clock (core regime.mjs
   * regimeDisplayState: CURRENT / STALE / MARKET CLOSED / NO DATA / WARMING / UNCONFIRMED / PENDING), readout label and
   * inspection digest; null without a store.
   */
  regimeNow() {
    const s = this.store; if (!s) return null;
    const r = regimeOf(s), ds = regimeDisplayOf(s, this.regimeClockUs() / 1000, r);
    if (r.pending) this.dirty = true; // a long session is applied over several frames
    // On a source whose depth is not a continuous feed the regime can read "no data" for ever (Schwab's one-second book
    // snapshots each restart it as a new image): the readout says why instead of "Regime: no data (gap)" (Monday Nov 2
    // item 12). Only while the regime genuinely has no data: a regime that forms — including the range-only regime a
    // trade-only feed classifies from its prints without any depth — is shown as such (Codex, PR #129).
    // A replay with no heat column at all keeps its coverage label ("no depth recorded"): a Schwab recording from before the books were recorded holds none.
    const noCols = !s.coarse.length && !s.fine.length, replay = s.id.startsWith('replay-');
    // Only when the regime has no data for a feed reason: book mode (every Schwab snapshot restarts it) or no print at all; a
    // print-less minute on a trade-only feed keeps the regime's own "no data (gap) · range only" label.
    const feed = ds.state === REGIME_STATES.NO_DATA && (r.mode === 'book' || !s.tape.length) && !(noCols && replay) ? regimeUnavailableText(this.host.capabilities?.() ?? null) : null;
    // The Schwab-books sentence is not shown on the chart (Kevin, 2026-11-16): the status line then carries no regime text at
    // all (label ''), nothing in its place. Only the hover over the regime strip still gives the reason (hover).
    const quiet = feed === REGIME_SCHWAB_BOOKS_TEXT;
    const label = quiet ? '' : (feed ?? regimeDisplayText(ds, ms => this.timeLabel(ms * 1000, 60))) + (r.mode === 'range' && !feed ? ' · range only (no book)' : '');
    return { r, ds, label, hover: quiet ? feed! : label, digest: { state: ds.state, regime: r.regime, lastConfirmed: ds.lastConfirmed, lastConfirmedAt: ds.lastConfirmedAt, provisional: r.provisional, mode: r.mode, minutes: r.minutes.length, last: r.last ? { start: r.last.start, cls: r.last.cls, status: r.last.status } : null } };
  }
  /**
   * The TD Regime strip (E20 "Drawn"; docs/HEATMAP.md#regime): one cell per completed minute in its own band directly under
   * the price plot — never over the bars — (regimeCellPaint: current solid, provisional hollow in its class colour, warming dim
   * with a dotted line, "no data" hatched); its label is in the readout (the chart's status
   * line). Inspection hook: canvas.dataset.regimeStrip.
   */
  private drawRegimeStrip() {
    const L = this.layout, R = L.regime; if (!R) { this.canvas.dataset.regimeStrip = ''; return; }
    const ctx = this.ctx, t = theme(), x = this.regimeNow(); if (!x) return;
    ctx.save(); ctx.beginPath(); ctx.rect(R.x, R.y, R.w, R.h); ctx.clip();
    ctx.fillStyle = t.chartBg; ctx.fillRect(R.x, R.y, R.w, R.h);
    // Cells: [minute start, x, class / status, 'current' | 'unconfirmed' for a classified minute]; a classified minute without a
    // regime confirmed since the last restart is drawn in the faint provisional style (td-regime v2), never in a carried colour.
    const t0 = this.timeForX(0), t1 = this.timeForX(L.plot.w), cells: [number, number, string, string?][] = [];
    for (const m of x.r.minutes) {
      if ((m.start + 60000) * 1000 < t0 || m.start * 1000 > t1) continue;
      const x0 = this.xForTime(m.start * 1000), x1 = this.xForTime((m.start + 60000) * 1000);
      // Each cell shows the regime in force at its minute (round 7 wording, E20 "Drawn"); its own minute's class is in the hover.
      // Four styles distinct for every class (regimeCellPaint; round 7 review: a provisional Normal cell — grey 0.35 — was the
      // warming grey's RGB): current solid regime colour; provisional hollow (faint fill, edges in the class colour); warming a
      // dim neutral with a dotted centre line; "no data" hatched (diagonal strokes on an almost clear cell).
      const cw = Math.max(1, x1 - x0 - 0.5), cy = R.y + 1, ch = R.h - 2, paint = regimeCellPaint(m, t.textDim);
      ctx.fillStyle = paint.fill; ctx.fillRect(x0, cy, cw, ch);
      if (paint.edge) { ctx.fillStyle = paint.edge; ctx.fillRect(x0, cy, cw, 1); ctx.fillRect(x0, cy + ch - 1, cw, 1); if (cw >= 4) { ctx.fillRect(x0, cy, 1, ch); ctx.fillRect(x0 + cw - 1, cy, 1, ch); } }
      if (paint.dots) { ctx.fillStyle = paint.dots; for (let dx = x0 + 1; dx < x0 + cw; dx += 3) ctx.fillRect(dx, cy + Math.floor(ch / 2), 1, 1); }
      if (paint.hatch) { ctx.save(); ctx.beginPath(); ctx.rect(x0, cy, cw, ch); ctx.clip(); ctx.strokeStyle = paint.hatch; ctx.lineWidth = 1; ctx.beginPath(); for (let hx = x0 - R.h; hx < x0 + cw; hx += 3) { ctx.moveTo(hx, R.y + R.h - 1); ctx.lineTo(hx + R.h - 2, R.y + 1); } ctx.stroke(); ctx.restore(); }
      cells.push(m.status === 'no data' || m.status === 'warming' ? [m.start, Math.round(x0), m.status] : [m.start, Math.round(x0), m.regime ?? m.cls, m.regime ? 'current' : 'unconfirmed']);
    }
    ctx.restore();
    this.canvas.dataset.regimeStrip = JSON.stringify({ y: R.y, h: R.h, label: x.label, cells }); // inspection hook (tests, browser checks)
  }
  private visibleSpanUs() { return this.timeForX(this.layout.plot.w) - this.timeForX(0); }
  /**
   * Big-trade bubbles (docs/TAPE.md#bubbles; core/tapeflow.mjs bigTradeBubbles): grouping, mode, execution-size filter,
   * manual or trailing-auto threshold, visual-size filter and marker style. Radii are relative to each bubble's own
   * threshold, so zooming or scrolling never changes a bubble's size or the set of bubbles. Provisional (still growing)
   * groups are drawn dashed. Drawn positions are kept for the hover (bubbleHover).
   */
  private drawBubbles(a: number, b: number) {
    const s = this.store!, ctx = this.ctx, t = theme(); if (a > b) return;
    const set = readBubbleSettings(this.config.bubbles), fromUs = Math.floor(this.bars[a].start / 60e6) * 60e6;
    // Kept between frames: only prints added since the last frame are grouped (core/tapeflow.mjs BigTradeTracker; the same
    // result as bigTradeBubbles). The session rule depends on the instrument's session key.
    const result = this.bubbleTracker.update(s.tape, fromUs, set, { sessionOf: this.sessionOfMs, key: s.resets + ':' + this.sessKey() });
    this.bubblesDrawn = [];
    const list = result.bubbles; if (!list.length) return;
    ctx.font = FONT_SMALL; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const colorOf = (dir: number) => dir > 0 ? t.bubbleBuy : dir < 0 ? t.bubbleSell : t.bubbleUnknown; // no aggressor reported: neutral, never a side
    for (const o of list) {
      const x = this.xForTime(o.place), y = this.y(o.tick); if (x < -20 || x > this.layout.plot.w + 20) continue;
      const r = bubbleRadius(o.q, o.threshold, set);
      ctx.lineWidth = set.outline; if (o.provisional) ctx.setLineDash([3, 2]);
      if (set.mode === 'split' && o.volume > 0) {
        // Bid/ask split: buy, sell and no-side shares of the circle by contracts (never a side for unknown).
        let start = -Math.PI / 2;
        for (const [v, c] of [[o.buy, t.bubbleBuy], [o.sell, t.bubbleSell], [o.unknown, t.bubbleUnknown]] as [number, string][]) {
          if (!v) continue; const end = start + 2 * Math.PI * v / o.volume;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.arc(x, y, r, start, end); ctx.closePath(); ctx.fillStyle = rgba(c, set.opacity); ctx.fill(); start = end;
        }
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.strokeStyle = t.text; if (set.outline > 0) ctx.stroke();
      } else {
        const color = colorOf(o.dir);
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = rgba(color, o.provisional ? set.opacity / 2 : set.opacity); ctx.fill();
        ctx.strokeStyle = color; if (set.outline > 0) ctx.stroke();
      }
      ctx.setLineDash([]);
      if (set.showText && r >= 9) { ctx.fillStyle = t.text; ctx.fillText((set.mode === 'delta' ? (o.dir < 0 ? '−' : '+') : '') + formatVolume(o.q), x, y); }
      this.bubblesDrawn.push({ x, y, r, b: o });
    }
    ctx.textAlign = 'left';
    this.canvas.dataset.bubbles = String(this.bubblesDrawn.length); // inspection hook (browser checks)
  }
  private bubblesDrawn: { x: number; y: number; r: number; b: any }[] = [];
  private bubbleTracker = new BigTradeTracker();
  /** Session start (ms) of a time in ms (big-trade bubbles' same-session rule). */
  private sessionOfMs = (ms: number) => this.sessionOf(ms * 1000);
  /** Hover text of the big-trade bubble under the pointer (docs/TAPE.md#bubbles), or ''. */
  private bubbleHover(x: number, y: number) {
    if (!this.config.bubbles.enabled) return '';
    let best: { x: number; y: number; r: number; b: any } | null = null, bestD = Infinity;
    for (const d of this.bubblesDrawn) { const dd = Math.hypot(x - d.x, y - d.y); if (dd <= Math.max(4, d.r) && dd < bestD) { best = d; bestD = dd; } }
    if (!best) return '';
    const o = best.b, inst = this.store!.inst, set = readBubbleSettings(this.config.bubbles), f = (v: number) => formatVolume(v);
    const what = set.group === 'raw' ? 'print' : set.group === 'order' ? (o.prints > 1 ? 'aggressive order (same time and side; no order ids in the browser)' : 'aggressive order') : set.windowMs + ' ms window';
    const price = o.lo === o.hi ? formatTick(inst, o.lo) : formatTick(inst, o.lo) + '–' + formatTick(inst, o.hi) + ' (avg ' + formatTick(inst, o.tick) + ')';
    const basis = o.basis === 'manual' ? 'manual ≥ ' + f(o.threshold) : 'auto ' + o.basis.pct + 'th pct of ' + o.basis.n + ' groups, trailing ' + o.basis.minutes + ' min (same session) = ' + f(o.threshold);
    const flags = [o.late ? o.late + ' late' : '', o.corrected ? o.corrected + ' corrected' : '', o.uncertain ? o.uncertain + ' uncertain' : '', (o.flags & 1) ? 'back-filled' : ''].filter(Boolean);
    return `<b>Big trade</b> · ${what}${o.provisional ? ' · provisional (may still grow)' : ''}<br>${this.timeLabel(o.time, 1)}.${String(Math.floor(o.time / 1000) % 1000).padStart(3, '0')} · ${price}`
      + `<br>${set.mode === 'delta' ? 'Δ ' + (o.dir < 0 ? '−' : '+') + f(o.q) + ' · ' : ''}${f(o.volume)} contracts · buy ${f(o.buy)} · sell ${f(o.sell)}${o.unknown ? ' · no side ' + f(o.unknown) : ''} · ${o.prints} print(s)`
      + `<br>threshold: ${basis}${set.execMin || set.execMax ? '<br>execution filter ' + (set.execMin || 0) + '–' + (set.execMax || '∞') + ' per print' : ''}${flags.length ? '<br>' + flags.join(' · ') : ''}`;
  }
  /** Order-flow signal markers: iceberg ◆, sweep ↕, inferred stop run (bold, its own controls), absorption □ (broken: faded / dashed / hidden per the E17 controls). */
  private drawSignals() {
    const s = this.store!, ctx = this.ctx, t = theme(), cfg = this.config.signals, L = this.layout; if (!s.signals.size || !this.bars.length) return;
    const t0 = this.timeForX(-20), t1 = this.timeForX(L.plot.w + 20);
    ctx.font = FONT_SMALL; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    for (const sig of s.signals.values()) {
      if (sig.time < t0 || sig.time > t1) continue;
      const shown = signalShown(sig, cfg, cfg.filters); if (!shown) continue;
      const x = this.xForTime(sig.time), y = this.y(sig.tick);
      if (shown.faded) ctx.globalAlpha = 0.4;
      if (sig.kind === 'iceberg') {
        const r = Math.max(4, Math.min(11, 3 + Math.sqrt(sig.size) * 0.6));
        ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x + r, y); ctx.lineTo(x, y + r); ctx.lineTo(x - r, y); ctx.closePath();
        ctx.fillStyle = rgba(t.signalIceberg, 0.35); ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = t.signalIceberg; ctx.stroke();
        if (this.view.tickPx >= 6) { ctx.fillStyle = t.signalIceberg; ctx.fillText('ICE ' + formatVolume(sig.size), x + r + 3, y); }
      } else if (sig.kind === 'sweep') {
        const y0 = this.y(sig.detail.from), y1 = this.y(sig.detail.to), dir = sig.side > 0 ? -1 : 1;
        ctx.strokeStyle = t.signalSweep; ctx.fillStyle = t.signalSweep; ctx.lineWidth = sig.detail.stopRun ? 3 : 1.5;
        ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(x, y1 + dir * 6); ctx.lineTo(x - 4, y1 - dir * 1); ctx.lineTo(x + 4, y1 - dir * 1); ctx.closePath(); ctx.fill();
        // "STOP RUN?" — inferred (sweep through the session high / low); the source sends no stop flags.
        if (sig.detail.stopRun || this.view.tickPx >= 6) ctx.fillText((sig.detail.stopRun ? 'STOP RUN? ' : '') + formatVolume(sig.size), x + 6, y1);
      } else {
        const r = Math.max(4, Math.min(10, this.view.tickPx / 2 + 2));
        ctx.strokeStyle = t.signalAbsorption; ctx.lineWidth = 1.5; if (sig.detail.broken) ctx.setLineDash([2, 2]);
        ctx.strokeRect(x - r, y - r, 2 * r, 2 * r); ctx.setLineDash([]);
        if (this.view.tickPx >= 6) { ctx.fillStyle = t.signalAbsorption; ctx.fillText('ABS ' + formatVolume(sig.size), x + r + 3, y); }
      }
      ctx.globalAlpha = 1;
    }
  }
  /** Markers from analysis panels (backtest hits, journal executions). */
  private drawMarkers() {
    const list = this.host.markers?.() || []; if (!list.length || !this.bars.length) return;
    const ctx = this.ctx, t = theme(), W = this.layout.plot.w; ctx.font = FONT_SMALL; ctx.textAlign = 'center';
    for (const m of list) {
      const x = this.xForTime(m.time); if (x < -10 || x > W + 10) continue;
      const y = this.y(m.tick), color = m.color || (m.side > 0 ? t.candleUp : m.side < 0 ? t.candleDown : t.studyA);
      ctx.fillStyle = color; ctx.beginPath();
      if (m.side > 0) { ctx.moveTo(x, y + 4); ctx.lineTo(x - 5, y + 12); ctx.lineTo(x + 5, y + 12); }
      else if (m.side < 0) { ctx.moveTo(x, y - 4); ctx.lineTo(x - 5, y - 12); ctx.lineTo(x + 5, y - 12); }
      else ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      if (m.label && this.view.spacing >= 10) { ctx.textBaseline = m.side < 0 ? 'bottom' : 'top'; ctx.fillText(m.label, x, m.side < 0 ? y - 13 : y + 13); }
    }
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }
  /** Options gamma levels (DeepGamma-style): walls, zero-cross, peak, concentrations, air pockets. */
  private drawGex() {
    const g = this.host.gex?.(); if (!g || !g.levels.length) return;
    const ctx = this.ctx, t = theme(), W = this.layout.plot.w, inst = this.store!.inst, cfg = this.config.gex;
    const color = (k: string) => k.includes('call_wall') ? t.candleUp : k.includes('put_wall') ? t.candleDown : k.includes('flip') ? t.vwap : k.includes('peak') ? t.studyC : k.includes('call_conc') ? rgba(t.candleUp, 0.6) : k.includes('put_conc') ? rgba(t.candleDown, 0.7) : t.textDim;
    ctx.font = FONT_SMALL; ctx.textBaseline = 'bottom';
    const stale = g.status !== 'ok';
    for (const lv of g.levels) {
      if (lv.zeroDte && !cfg.zeroDte) continue;
      if (!cfg.concentrations && lv.kind.includes('_conc_')) continue;
      if (lv.kind.startsWith('pocket')) {
        if (!cfg.pockets) continue;
        const m = /\((.+)–(.+)\)/.exec(lv.label), ratio = lv.source ? lv.price / lv.source : 1;
        if (m) { const lo = toTick(inst, Number(m[1]) * ratio), hi = toTick(inst, Number(m[2]) * ratio); ctx.fillStyle = rgba(t.textDim, 0.07); ctx.fillRect(0, this.y(hi), W, this.y(lo) - this.y(hi)); }
        continue;
      }
      const tick = toTick(inst, lv.price), y = Math.round(this.y(tick)) + 0.5; if (y < -2 || y > this.layout.plot.h + 2) continue;
      const major = /^(0dte_)?(call_wall|put_wall|flip|peak)$/.test(lv.kind);
      ctx.strokeStyle = color(lv.kind); ctx.lineWidth = major ? 1.6 : 1; ctx.globalAlpha = stale ? 0.55 : 1;
      ctx.setLineDash(lv.zeroDte ? [2, 3] : lv.kind === 'flip_near' ? [6, 4] : major ? [] : [3, 3]);
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); ctx.setLineDash([]);
      if (major || this.view.tickPx >= 3) { const text = lv.label + ' ' + formatTick(inst, tick), w = ctx.measureText(text).width; ctx.fillStyle = rgba(t.chartBg, LABEL_CHIP_ALPHA); ctx.fillRect(W - w - 8, y - 13, w + 4, 12); ctx.fillStyle = color(lv.kind); ctx.fillText(text, W - w - 6, y - 2); } // on a chip: a wick under it never crosses its text (round 6)
      ctx.globalAlpha = 1;
    }
    ctx.textBaseline = 'alphabetic';
  }
  private drawAlertLines() {
    const levels = this.host.alertLevels?.() || []; if (!levels.length) return;
    const ctx = this.ctx, t = theme(); ctx.font = FONT_SMALL; ctx.textBaseline = 'bottom';
    for (const lv of levels) {
      const y = Math.round(this.y(lv.tick)) + 0.5; if (y < 0 || y > this.layout.plot.h) continue;
      ctx.strokeStyle = t.alertLine; ctx.lineWidth = 1; ctx.setLineDash([8, 3, 2, 3]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.layout.plot.w, y); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = t.alertLine; ctx.fillText('🔔 ' + lv.label, 4, y - 1);
    }
    ctx.textBaseline = 'alphabetic';
  }
  /** Mean book update rate (from heat columns) per visible bar. */
  private bookSpeed(a: number, b: number) { return this.heatMean(a, b, 'e').map(v => v ?? 0); }
  /**
   * Mean of a heat-column field per visible bar (book speed 'e', spread 's'). null for a bar
   * with no sample of that field (spread unknown) — never filled in.
   */
  heatMean(a: number, b: number, field: 'e' | 's') {
    const s = this.store!, out: (number | null)[] = [];
    const cols = s.fine.length && this.bars[a] && s.fine[0].t * 1000 <= this.bars[a].start ? s.fine : s.coarse.length ? s.coarse : s.fine;
    // Spread on a variable-tick instrument: band ticks counted from each column's best bid (band-spread.ts; F17.02), not grid units.
    const B = field === 's' ? gridBands(s.inst) : null, base = cols === s.fine ? s.fineBase : s.coarseBase, bs = B ? bandSpreadFor(cols as any, base, B) : null;
    let k = 0, lo = 0, hi = cols.length;
    if (this.bars[a]) { while (lo < hi) { const mid = (lo + hi) >> 1; if (cols[mid].t * 1000 < this.bars[a].start) lo = mid + 1; else hi = mid; } k = lo; }
    for (let i = a; i <= b; i++) {
      const end = i + 1 < this.bars.length ? this.bars[i + 1].start : Infinity; let sum = 0, n = 0;
      while (k < cols.length && cols[k].t * 1000 < end) { const v = bs ? bs.get(base + k) : cols[k][field]; if (v != null) { sum += v; n++; } k++; }
      out.push(n ? sum / n : null);
    }
    return out;
  }
  /**
   * heatMean with the heatmap's smoothing setting and gap handling: a bar containing a heat gap (column gap or stale
   * book, docs/HEATMAP.md#coverage) is null and the smoothing restarts after it.
   */
  heatSmoothed(a: number, b: number, field: 'e' | 's') {
    const hs = this.config.heatmap, raw = this.heatMean(a, b, field), s = this.store!;
    const gaps = heatCoverage(s, this.bars[a] ? this.bars[a].start / 1000 : 0, (this.bars[b + 1]?.start ?? Infinity) / 1000).intervals.filter(g => g.kind !== 'no depth recorded');
    const gap = raw.map((_, k) => { const st = this.bars[a + k]?.start / 1000, en = (this.bars[a + k + 1]?.start ?? Infinity) / 1000; return gaps.some(g => g.from < en && g.to > st); });
    return smoothSeries(raw, gap, { kind: hs.smoothing, n: hs.smoothN });
  }
  /** Liquidity added − removed per bar (F12.03, core/heat-flow.mjs) with the cumulative line's reset/decay in the inspection hook. */
  private liquidityFlow(a: number, b: number) {
    const t = theme(), fs = this.config.heatmap.flow, s = this.store!;
    const flow = flowOf(s, fs.depthTicks, fs.side), steps = flow.steps, starts = this.bars.map(x => x.start);
    if (flow.pending) this.dirty = true; // a long session is applied over several frames
    const fb = flowBars(steps, starts, { series: fs.series || 'net', reset: fs.reset, decaySec: fs.decaySec, anchorMs: fs.anchorUs / 1000, segmentOf: (us: number) => this.segmentOf(us) });
    const part = fb.bars.slice(a, b + 1), values = part.map(x => x ? x.net : 0);
    const colors = part.map(x => !x || x.gap ? 'transparent' : x.net >= 0 ? rgba(t.candleUp, 0.7) : rgba(t.candleDown, 0.7));
    this.canvas.dataset.liqflow = JSON.stringify({ depthTicks: fs.depthTicks, side: fs.side, reset: fs.reset, decaySec: fs.decaySec, bars: part.map((x, k) => x ? { i: a + k, ...x, cumulative: fb.cumulative[a + k] } : null).filter(Boolean),
      note: 'removal not linked to a print at that price and side is unknown cause (' + FLOW_LABELS.unknown + '); 2 s samples' });
    return { values, colors };
  }
  /** Session VWAP per study instance, kept between recomputes (core/indicators.mjs VwapKeeper). */
  private vwapKeepers = new Map<string, VwapKeeper>();
  private studyValues() {
    if (this.cache.studies) return this.cache.studies;
    const closes = this.bars.map(b => b.close), out: any = {};
    for (const st of this.config.studies) {
      if (!st.enabled) continue;
      // Auction prints (DEFINITIONS #auction-vwap-dom): the chart's Exclude setting takes them out of the VWAP sums too (skip rows).
      if (st.type === 'vwap') { let k = this.vwapKeepers.get(st.id); if (!k) this.vwapKeepers.set(st.id, k = new VwapKeeper()); const sc = this.auctionScan(); out[st.id] = k.update(this.bars, this.segmentOf, st.settings.bands || [1, 2], sc ? this.store!.tape : null, sc ? sc.rows : null, this.sessKey() + '|' + this.config.sessionMode + '|' + JSON.stringify(this.config.sessionWindow)); } // = vwap(), resumed at the newest bar
      if (st.type === 'vwapx') out[st.id] = this.vwapxValues(st.id, st.settings);
      if (st.type === 'deepdelta') out[st.id] = this.deepDeltaValues(st.id, st.settings);
      if (st.type === 'ema') out[st.id] = ema(closes, st.settings.length || 20);
      if (st.type === 'sma') out[st.id] = sma(closes, st.settings.length || 50);
      if (st.type === 'htf') { const sec = st.settings.seconds || 3600; out[st.id] = higherTimeframe(this.bars, sec, t => sessionBucket(t, sec, this.sessionOf)); }
      if (st.type === 'session') out[st.id] = this.sessionLevels(st.settings);
      if (st.type === 'ib') out[st.id] = this.ibValues(st.settings);
      if (st.type === 'plevels') out[st.id] = this.levelValues(st.id, st.settings);
      if (st.type === 'vprofiles') out[st.id] = this.layoutValues(st.id, st.settings);
      if (st.type === 'vpvisible') out[st.id] = null; // computed per frame
      if (st.type === 'vpfloat') out[st.id] = st.settings.scope === 'visible' ? null : this.layoutValues(st.id, floatLayout(st.settings)); // visible bars: per frame
      // Trackers: the footprint's imbalance comparison / zero policy; End at the session reset ends unrevisited zones at the chart's next reset segment.
      if (st.type === 'imbtracker') out[st.id] = imbalanceZones(this.bars, st.settings.ratio ?? this.config.footprint.imbalanceRatio, st.settings.minVolume ?? this.config.footprint.imbalanceMin, st.settings.stack ?? this.config.footprint.stacked,
        { segmentOf: st.settings.endAtReset ? this.segmentOf : undefined, compare: this.config.footprint.compare, zero: this.config.footprint.zeroPolicy });
      if (st.type === 'uatracker') out[st.id] = unfinishedLevels(this.bars, st.settings.endAtReset ? this.segmentOf : undefined);
      if (st.type === 'dpoc') out[st.id] = this.dpocValues(st.id, st.settings);
      if (st.type === 'sessmark') out[st.id] = this.sessionMarks(st.settings);
    }
    // Library studies last, each after the instance it reads (a study input, docs/STUDIES.md#chart-inputs); cycles are refused.
    const visiting = new Set<string>(), lib = (st: StudyConfig): any => {
      if (st.id in out) return out[st.id];
      if (visiting.has(st.id)) return { error: 'input cycle: ' + studyTitle(st) + ' reads itself through its inputs' };
      visiting.add(st.id); const r = this.libValues(st, out, lib); visiting.delete(st.id); return out[st.id] = r;
    };
    for (const st of this.config.studies) if (st.enabled && this.libIdOf(st.type)) lib(st);
    return this.cache.studies = out;
  }
  /** The study-library id of a chart study type: 'lib:<id>', or a tape study drawn as its own type (e.g. 'tapespeed'); null for others. */
  libIdOf(type: string): string | null {
    if (type.startsWith('lib:')) return type.slice(4);
    return (studyDef(type) as any)?.chart ? type : null;
  }
  /**
   * Another instance's output as an input series (src 'study:<id>#<output>', docs/STUDIES.md#chart-inputs): values in the
   * computing units (prices in ticks), and their unit. Null with a reason when the instance is missing, off or failed.
   */
  private studyInput(src: string, out: Record<string, any>, lib: (st: StudyConfig) => any): { x: (number | null)[] | null; unit: string; error?: string } {
    const m = /^study:(.+)#(\w+)$/.exec(src); if (!m) return { x: null, unit: 'none', error: 'unknown input ' + src };
    const ref = this.config.studies.find(x => x.id === m[1]);
    if (!ref) return { x: null, unit: 'none', error: 'input study removed' };
    if (!ref.enabled) return { x: null, unit: 'none', error: 'input study "' + studyTitle(ref) + '" is off' };
    const v = this.libIdOf(ref.type) ? lib(ref) : out[ref.id], key = m[2];
    if (!v || v.error) return { x: null, unit: 'none', error: 'input study "' + studyTitle(ref) + '": ' + (v?.error || 'no values') };
    const unit = chartOutputUnit(ref, key, this.config.studies);
    if (this.libIdOf(ref.type)) return v.values?.[key] ? { x: v.values[key], unit } : { x: null, unit, error: 'unknown output ' + key };
    if (ref.type === 'ema' || ref.type === 'sma') return { x: v, unit };
    if (ref.type === 'vwapx') return { x: key === 'mid' ? v.mid : key === 'upper' ? v.upper?.[0] ?? null : key === 'lower' ? v.lower?.[0] ?? null : key === 'sd' ? v.sd ?? null : null, unit };
    if (ref.type === 'dpoc') return { x: v[key] ?? null, unit };
    if (ref.type === 'deepdelta') { const k = Number(key.slice(1)) - 1, j = v.ranges?.findIndex((r: any) => r.index === k); return j >= 0 ? { x: v.series[j].map((c: any) => c ? c.delta : null), unit } : { x: null, unit, error: 'Deep Delta range ' + (k + 1) + ' is not on' }; }
    return { x: null, unit, error: 'unsupported input study' };
  }
  /** A study-library study on this chart's bars (same definitions Pattern Builder evaluates); an error is shown, not thrown. */
  /** Anchor setting (exchange-local 'YYYY-MM-DD HH:MM') → µs UTC; null when unset or invalid. */
  anchorUs(text: string): number | null {
    return this.store ? anchorToUs(text, this.store.inst.exchange) : null;
  }
  /** Per-study resumable state (core/vwap.mjs): completed bars are not recomputed on every print. */
  private vwapCaches = new Map<string, Record<string, any>>();
  private vwapxValues(id: string, s: Record<string, any>) {
    if (!this.store) return null;
    let cache = this.vwapCaches.get(id); if (!cache) this.vwapCaches.set(id, cache = {});
    const bands = [s.band1, s.band2, s.band3].filter((b: any) => typeof b === 'number' && b > 0);
    try {
      const sc = this.auctionScan(); // auction prints out when the chart excludes them (DEFINITIONS #auction-vwap-dom)
      const cfg = { mode: s.mode || 'minutes', value: s.value, anchorUs: this.anchorUs(s.anchor), envelope: s.envelope, bands, sessionOf: s.mode === 'week' || s.mode === 'month' ? this.sessionOf : this.segmentOf, exchange: this.sessKey(), skip: sc ? sc.rows : null };
      const r = vwapConfig(this.bars, this.store.tape, cfg, cache);
      return { ...r, coverage: vwapCoverage(this.bars, this.store.tape, cfg, r, us => this.timeLabel(us, 60)) };
    }
    catch { return null; }
  }
  private ddCaches = new Map<string, Record<string, any>>();
  private deepDeltaValues(id: string, s: Record<string, any>) {
    if (!this.store) return null;
    let cache = this.ddCaches.get(id); if (!cache) this.ddCaches.set(id, cache = {});
    try { return deepDelta(this.bars, this.store.tape, deepDeltaConfig(s) as any, cache); } catch (e) { return { error: (e as Error).message }; }
  }
  private libValues(st: StudyConfig, out: Record<string, any> = {}, lib: (st: StudyConfig) => any = () => null) {
    const id = this.libIdOf(st.type)!, def = studyDef(id) as any; if (!def) return { error: 'unknown study ' + id };
    const src = String(st.settings.src || def.defaultSrc || 'close');
    let x: (number | null)[] | undefined;
    if (def.input === 'series') {
      if (src.startsWith('study:')) { const r = this.studyInput(src, out, lib); if (r.error || !r.x) return { error: r.error || 'no input' }; x = r.x; if (needsPriceInput(id) && r.unit !== 'level') return { error: def.label + ' needs a price input (settings)' }; }
      else if (src.startsWith('mbo:')) { if (needsPriceInput(id)) return { error: def.label + ' needs a price input (settings)' }; const r = this.mboInput(src); if (r.error) return { error: r.error }; x = r.x!; }
      else { if (needsPriceInput(id) && libInputUnit(st.type, st.settings) !== 'level') return { error: def.label + ' needs a price input (settings)' }; x = chartSource(this.bars, src); }
    }
    const p: Record<string, any> = {}; for (const k of Object.keys(def.params)) if (st.settings[k] !== undefined) p[k] = st.settings[k];
    // TD Reload's monitored prices (a chart setting, F13.03): ticks on this instrument's grid; an invalid list is an error, never ignored.
    // It is not a study-library parameter (rules / alerts do not carry it): the definition's calculation is called with the
    // checked library parameters plus the list (ReloadTracker `monitored`).
    if (id === 'tdreload' && String(st.settings.monitored ?? '').trim()) {
      const r = parseMonitoredPrices(st.settings.monitored, this.store?.inst.tickSize || 0); if (r.errors.length) return { error: 'monitored prices: ' + r.errors.join('; ') };
      const errors = checkStudyParams(id, p); if (errors.length) return { error: def.label + ': ' + errors.join('; ') };
      try {
        const values = def.compute({ bars: this.bars, p: { ...studyParams(id, p), monitored: r.ticks }, sessionOf: this.sessionOf, segmentOf: this.segmentOf, tickSize: this.store?.inst.tickSize || 1, tape: this.store?.tape ?? null, exchange: this.store?.inst.exchange ?? null, market: this.store ?? null, spec: this.config.spec });
        values._status = (values._status ? values._status + ' · ' : '') + 'monitored: ' + r.ticks.length + ' listed price(s)';
        return { values, def, p };
      }
      catch (e) { return { error: (e as Error).message }; }
    }
    try { const values = computeStudy(id, this.bars, { p, x, sessionOf: this.sessionOf, segmentOf: this.segmentOf, tickSize: this.store?.inst.tickSize || 1, tape: this.store?.tape ?? null, exchange: this.store?.inst.exchange ?? null, market: id === 'tdconfluence' ? this.confluenceMarket() : this.store ?? null, spec: this.config.spec });
      return { values: id in OWN_STUDIES ? this.trackRevisions(st.id, values) : values, def, p };
    }
    catch (e) { return { error: (e as Error).message }; }
  }
  /** C6 on the 11b bar studies (revisions.ts): per instance, the last confirmed marks / zones and the revisions corrections made. */
  private revSnaps = new Map<string, Snapshot>(); private revs = new Map<string, Revisions>();
  private trackRevisions(id: string, values: any) {
    const s = this.store; if (!s) return values;
    const starts = this.bars.map(b => b.start), seq = s.corrections?.seq ?? 0, snap = confirmedSnapshot(values, starts, seq), prev = this.revSnaps.get(id);
    let rev = this.revs.get(id);
    if (prev && seq > prev.seq) { rev = diffSnapshots(prev, snap, rev); this.revs.set(id, rev); } // a correction arrived since: what it changed
    this.revSnaps.set(id, snap);
    return applyRevisions(values, starts, rev);
  }
  /**
   * The Confluence Identifier's gamma levels (DEFINITIONS #confluence-identifier "gamma levels (call / put walls, zero
   * cross)"): the chart's gamma result (host gex) as call wall / put wall / zero-cross sources at their chart prices, known
   * from its capture time (bars before it never see them). Null without a gamma result.
   */
  confluenceMarket() {
    const g = this.host.gex?.(), s = this.store; if (!s) return null;
    if (!g || g.status === 'unavailable' || !g.levels?.length) return { confluenceGamma: null };
    const map: [RegExp, string, string][] = [[/call_wall/, 'callWall', 'call wall'], [/put_wall/, 'putWall', 'put wall'], [/flip|zero/, 'zeroGamma', 'zero γ']];
    const levels = g.levels.filter(l => !l.zeroDte).map(l => { const m = map.find(([re]) => re.test(l.kind)); return m ? { type: m[1], name: m[2], tick: toTick(s.inst, l.price) } : null; }).filter(Boolean);
    return { confluenceGamma: levels.length ? { levels, fromUs: (g.capturedAt ?? g.computedAt ?? 0) * 1000, stale: g.status !== 'ok' } : null };
  }
  /**
   * An MBO-derived input series (F08.02, docs/STUDIES.md#chart-inputs): Pattern Builder's `mboSeries` on this chart's bars
   * and the market's signals. Bar ends: time bars start + period, other bars the next bar's start (the newest: unknown, so
   * nothing is booked in it until the next bar starts). Iceberg parts need the market's MBO book (refused with the reason).
   */
  mboInput(src: string): { x: (number | null)[] | null; error?: string } {
    const part = mboSourcePart(src), s = this.store; if (!part) return { x: null, error: 'unknown input ' + src };
    if (!s) return { x: null, error: 'no market' };
    const mbo = s.mboState === 'ready';
    if (mboNeedsBook(part) && !mbo) return { x: null, error: MBO_REASON + ' (MBO ' + s.mboState + ')' };
    const spec = this.config.spec, n = this.bars.length;
    const ends = this.bars.map((b, i) => spec.kind === 'time' ? b.start + spec.seconds * 1e6 : i + 1 < n ? this.bars[i + 1].start : null);
    return { x: mboSeries(this.bars, [...s.signals.values()], part.f, part.p, { ends, sessionOf: this.sessionOf, mbo } as any) };
  }
  /** Dynamic POC (docs/STUDIES.md#dynamic-poc): the developing POC / value area of profile levels (../levels sessionLevels), one calculation. */
  private dpocValues(id: string, settings: Record<string, any>) {
    const s = this.store; if (!s || !this.bars.length) return { poc: [], vah: null, val: null, key: [] };
    const va = Math.min(95, Math.max(50, Number(settings.vaPercent) || 70)) / 100;
    let cache = this.levelCaches.get(id); if (!cache) this.levelCaches.set(id, cache = new Map());
    const r = sessionLevels(this.bars, { segmentOf: us => this.segmentOf(us), keyUs: 1000, tape: s.tape, valueArea: va, loadedFromUs: tpoLoadedFrom(this.bars, s.tape).us, cache });
    return { poc: r.developing.poc, vah: settings.va ? r.developing.vah : null, val: settings.va ? r.developing.val : null, key: r.developing.key, sessions: r.sessions };
  }
  /** Initial Balance of the newest data (../ib.ts): settings read safely (problems are reported with the result, never guessed). */
  private ibValues(settings: Record<string, any>): { result: IbResult | null; problems: string[]; color: string; extend: boolean; extensions: ReturnType<typeof ibExtensions> | null } {
    const read = readIbSettings(settings), s = this.store;
    const result = s ? computeIb(this.bars, { exchange: this.sessKey(), anchor: read.settings.session, minutes: read.settings.minutes, tape: s.tape, clock: us => this.timeLabel(us, 60) }) : null;
    // Range extensions: only from this result (no second opening-range calculation), with its status.
    // The window's open (extension reference 'open'): the first bar starting inside the window that traded (its open; a tape bar's first trade).
    let openTick: number | null = null; if (result && read.settings.extRef === 'open') { const b = this.bars.find(x => x.start >= result.startUs && x.start < result.endUs && (x.trades > 0 || x.history)); openTick = b ? b.open : null; }
    const extensions = read.settings.extensions ? ibExtensions(result, parseIbMultiples(read.settings.multiples).multiples, { ref: read.settings.extRef, openTick }) : null;
    return { result, problems: read.problems, color: read.settings.color, extend: read.settings.extend, extensions };
  }
  /** Per-study resumable state for profile levels (sessions whose bars are unchanged are not recomputed). */
  private levelCaches = new Map<string, LevelsCache>(); // keyed by study id ('layout:' + id for session profiles); cleared on rebuild
  /**
   * Profile levels (../levels.ts): the sessions of the chart's bars at the chart's reset (VWAP / CVD), their developing
   * POC / value area, naked levels of earlier sessions and the current session's volume nodes, with coverage notes.
   */
  private levelValues(id: string, settings: Record<string, any>) {
    const read = readLevelSettings(settings), set = read.settings, s = this.store;
    if (!s || !this.bars.length) return { set, problems: read.problems, sessions: [], developing: null, naked: null, nodes: [], notes: [] as LevelNote[] };
    let cache = this.levelCaches.get(id); if (!cache) this.levelCaches.set(id, cache = new Map());
    const segmentOf = (us: number) => this.segmentOf(us), lf = tpoLoadedFrom(this.bars, s.tape);
    const r = sessionLevels(this.bars, { segmentOf, keyUs: 1000, tape: s.tape, valueArea: set.vaPercent / 100, loadedFromUs: lf.us, cache });
    const kinds: NakedKind[] = set.nakedVa ? ['poc', 'vah', 'val'] : ['poc'];
    const naked = set.naked ? nakedLevels(this.bars, r.sessions, { kinds, max: set.nakedMax, tape: s.tape, segmentOf }) : null;
    const cur = r.sessions[r.sessions.length - 1], nodes = set.nodes && cur ? volumeNodes(cur.profile, { smooth: set.smooth, minPct: set.minPct }).nodes : [];
    const notes: LevelNote[] = [];
    const reset = this.resetWords();
    notes.push({ level: 'info', text: 'sessions reset at ' + reset + ', as VWAP and CVD do; volume of every side (unknown included), POC ties to the lower price, value area ' + set.vaPercent + '% grown by price pairs' });
    if (cur && !cur.complete) notes.push({ level: 'info', text: 'the current session is still developing: its POC, value area and nodes can change; it has no naked levels yet' });
    for (const x of r.sessions) {
      const when = this.timeLabel(x.startUs, 86400) + ' ' + this.timeLabel(x.startUs, 60);
      if (x.partial) notes.push({ level: 'warn', text: 'session from ' + when + ': the loaded data starts after its open (' + this.timeLabel(lf.us, 60) + '): its levels may differ from the full session\'s — load more history days' });
      if (x.noPrice) notes.push({ level: 'warn', text: 'session from ' + when + ': ' + x.noPrice + ' bar(s) had traded volume without price detail (' + x.unlocated + ' contracts): its levels come from the located prices only' });
      if (x.unsplit) notes.push({ level: 'warn', text: 'session from ' + when + ': ' + x.unsplit + ' bar(s) span a session boundary without trade times to split by and are left out — choose a bar size that aligns with the session open' });
    }
    if (naked) notes.push(...naked.notes.filter(n => !/partly loaded|without price detail/.test(n.text)));
    return { set, problems: read.problems, sessions: r.sessions, developing: r.developing, naked, nodes, notes };
  }
  /**
   * Session volume profiles on the chart (../profiles.ts): the same session profiles as the levels (sessionLevels at the
   * chart's reset, without per-bar developing values), laid out as the latest, each recent, or one composite profile.
   */
  private layoutValues(id: string, settings: Record<string, any>) {
    const read = readLayoutSettings(settings), set = read.settings, s = this.store;
    if (!s || !this.bars.length) return { set, problems: read.problems, profiles: [] as DrawnProfile[], notes: [] as LayoutNote[], rows: [] as VariantRow[][], levels: null as ProfileLevels[] | null, levelNotes: [] as LayoutNote[] };
    const exchange = this.sessKey(), loadedFromUs = tpoLoadedFrom(this.bars, s.tape).us, label = (us: number) => this.timeLabel(us, 86400) + ' ' + this.timeLabel(us, 60);
    const defn = 'POC and value area ' + set.vaPercent + '% from all volume (every side), the desk\'s one profile definition';
    let out: { profiles: DrawnProfile[]; notes: LayoutNote[] };
    if (set.layout === 'visible') out = { profiles: [], notes: [{ level: 'info', text: 'the visible bars (whole bars), recomputed as the chart scrolls; ' + defn }] };
    else if (set.layout === 'ranges') {
      out = rangesLayout(this.fpBars(), set, { exchange, tape: this.fpTape(), loadedFromUs, fmt: us => anchorText(us, exchange) });
      out.notes.unshift({ level: 'info', text: 'ranges in ' + exchange + ' exchange time, each [start, end): every trade counts by its own time; ' + defn });
    } else if (set.layout === 'swings') { out = swingsLayout(this.fpBars(), set, { fmt: us => this.timeLabel(us, 60) }); out.notes.push({ level: 'info', text: defn }); }
    else {
      const ck = 'layout:' + id + (this.auctionsOut() ? ':xa' : ''); let cache = this.levelCaches.get(ck); if (!cache) this.levelCaches.set(ck, cache = new Map());
      const r = sessionLevels(this.fpBars(), { segmentOf: us => this.segmentOf(us), keyUs: 1000, tape: this.fpTape(), valueArea: set.vaPercent / 100, loadedFromUs, cache, developing: false });
      out = set.layout === 'dates' ? datesLayout(r.sessions, set, us => tradingDate(exchange, us / 1000), label) : profileLayout(r.sessions, set, label);
      const reset = this.resetWords();
      out.notes.unshift({ level: 'info', text: 'sessions reset at ' + reset + ', as VWAP and CVD do; ' + defn });
    }
    if (set.placement === 'column' && !this.config.profiles.some(p => p.column === 'layouts')) out.notes.push({ level: 'warn', text: 'placed in the fixed profile column, which is off: nothing is drawn — turn on Profile columns → Session profiles (VP-LAY)' });
    return { set, problems: read.problems, profiles: out.profiles, notes: out.notes, rows: out.profiles.map(d => variantRows(d.profile, set.rowTicks)), ...this.layoutLevelsFor(out.profiles, set) };
  }
  /** Levels on drawn profiles (../profiles.ts layoutLevels): naked POC (VAH / VAL) of complete profiles and each profile's nodes; null when both are off. */
  private layoutLevelsFor(profiles: DrawnProfile[], set: LayoutSettings): { levels: ProfileLevels[] | null; levelNotes: LayoutNote[] } {
    if (!(set.naked || set.nodes) || !this.store) return { levels: null, levelNotes: [] };
    const r = layoutLevels(this.fpBars(), profiles, { naked: set.naked, kinds: set.nakedVa ? ['poc', 'vah', 'val'] : ['poc'], nodes: set.nodes ? { smooth: set.smooth, minPct: set.minPct } : null, tape: this.fpTape(), segmentOf: us => this.segmentOf(us) });
    return { levels: r.levels, levelNotes: r.notes };
  }
  /** Each enabled session-profiles study's profiles and notes (status dialog). */
  layoutInfo() {
    const values = this.studyValues();
    return this.config.studies.filter(st => st.type === 'vprofiles' && st.enabled).map(st => ({ id: st.id, ...(this.layoutDrawn.get(st.id) ?? values[st.id] as ReturnType<Chart['layoutValues']>) }));
  }
  /** Where each session-profiles study's profiles were last drawn (hover), and what was drawn (the visible-bars profile is made per frame). */
  /** Label boxes of library-study marks / zones drawn in this frame (mark-labels.ts; reset at each frame's 'over' layer). */
  private markLabels = new LabelSpace();
  /** Drawing labels of this frame (drawDrawings), drawn over the candles on chips with the mark labels (drawMarkLabels; round 6). */
  private drawingLabels: { text: string; x: number; y: number; color: string; font: string; size: number }[] = [];
  /** Right-edge value labels of this frame (valueLabel), merged by price and placed with the mark labels (drawMarkLabels). */
  private valueLabels: { name: string; tick: number; color: string }[] = [];
  /** The OHLC readout's measured height (px; −1: measure again — its text changed). */
  private readoutH = -1;
  private readoutKey = '';
  /**
   * The chart's header line: the top of the price plot where the OHLC / state readout (an HTML line over the canvas, wrapping
   * in a narrow chart) is drawn. No study label is placed there (round 4 review: a TD Wall label pinned over the header read
   * as an in-view wall).
   */
  headerH() {
    if (this.readoutH < 0) { const h = Number(this.readout.offsetHeight); this.readoutH = Number.isFinite(h) && h > 0 ? h : 0; }
    return Math.min(Math.max(HEADER_H, this.readoutH + 6), Math.round(this.layout.plot.h / 3));
  }
  private layoutGeom: { id: string; i: number; x0: number; x1: number; w: number; set: ReturnType<typeof readLayoutSettings>['settings'] }[] = [];
  private layoutDrawn = new Map<string, ReturnType<Chart['layoutValues']>>();
  /** Each enabled profile-levels study's current values and notes (status dialog). */
  levelsInfo() {
    const values = this.studyValues();
    return this.config.studies.filter(st => st.type === 'plevels' && st.enabled).map(st => ({ id: st.id, ...(values[st.id] as ReturnType<Chart['levelValues']>) }));
  }
  /** Each enabled Initial Balance study's current result (coverage dialog). */
  ibInfo() {
    const values = this.studyValues();
    return this.config.studies.filter(st => st.type === 'ib' && st.enabled).map(st => ({ id: st.id, settings: st.settings, ...(values[st.id] as ReturnType<Chart['ibValues']>) }));
  }
  private sessionLevels(settings: Record<string, any> = {}) {
    // Prior session high/low/close (PDH/PDL/PDC) and current session open/high/low (Open/SH/SL), from the chart's bars.
    const levels: { label: string; tick: number; color: string }[] = []; const t = theme();
    if (!this.bars.length) return levels;
    const sessions = new Map<number, Bar[]>(); for (const bar of this.bars) { const s = this.sessionOf(bar.start); let l = sessions.get(s); if (!l) sessions.set(s, l = []); l.push(bar); }
    const keys = [...sessions.keys()].sort((x, y) => x - y);
    const prev = sessions.get(keys[keys.length - 2]), cur = sessions.get(keys[keys.length - 1])!;
    if (prev && settings.prior !== false) { levels.push({ label: 'PDH', tick: Math.max(...prev.map(b => b.high)), color: t.studyA }, { label: 'PDL', tick: Math.min(...prev.map(b => b.low)), color: t.studyA }, { label: 'PDC', tick: prev[prev.length - 1].close, color: t.studyB }); }
    if (settings.current !== false) levels.push({ label: 'Open', tick: cur[0].open, color: t.studyC }, { label: 'SH', tick: Math.max(...cur.map(b => b.high)), color: t.studyC }, { label: 'SL', tick: Math.min(...cur.map(b => b.low)), color: t.studyC });
    return levels;
  }
  private drawStudies(a: number, b: number, layer: 'under' | 'over') {
    const ctx = this.ctx, t = theme(), values = this.studyValues();
    if (layer === 'over') { this.markLabels = new LabelSpace({ w: this.layout.plot.w, h: this.layout.plot.h, top: this.headerH() }); this.valueLabels = []; }
    if (layer === 'under') { // session profiles of studies no longer drawn (disabled, removed) are not hovered
      const on = new Set(this.config.studies.filter(st => isDrawn(st) && st.type === 'vprofiles').map(st => st.id));
      const fl = new Set(this.config.studies.filter(st => isDrawn(st) && st.type === 'vpfloat').map(st => st.id)); this.floatGeom = this.floatGeom.filter(g => fl.has(g.id));
      this.layoutGeom = this.layoutGeom.filter(g => on.has(g.id)); for (const k of [...this.layoutDrawn.keys()]) if (!on.has(k)) this.layoutDrawn.delete(k);
    }
    for (const st of this.config.studies) {
      if (!isDrawn(st)) continue; const v = values[st.id]; // hidden: computed (hover, Inspector) but not drawn
      if ((st.type === 'vwap' || st.type === 'vwapx') && v) {
        const vs = outputStyle(st, 'mid', { color: st.type === 'vwapx' && st.settings.color ? st.settings.color : t.vwap, width: 1.6 }), bs = outputStyle(st, 'bands', { color: vs.color, width: 1, dash: [4, 3] });
        const vc = vs.color;
        // Each reset segment (session or RTH split) is drawn separately: no line across a reset.
        const breaks = (i: number) => i > a && v.segment[i] !== v.segment[i - 1];
        if (layer === 'under' && st.settings.showBands !== false && bs.show) v.upper.forEach((upper: (number | null)[], j: number) => {
          const lower = v.lower[j]; ctx.fillStyle = rgba(vc, j === 0 ? 0.06 : 0.035);
          let from = a;
          for (let i = a; i <= b + 1; i++) {
            if (i <= b && !breaks(i)) continue;
            ctx.beginPath(); let started = false;
            for (let k = from; k < i; k++) { if (upper[k] == null) continue; const p = [this.x(k), this.y(upper[k]!)] as const; if (!started) { ctx.moveTo(...p); started = true; } else ctx.lineTo(...p); }
            for (let k = i - 1; k >= from; k--) { if (lower[k] == null) continue; ctx.lineTo(this.x(k), this.y(lower[k]!)); }
            if (started) ctx.fill(); from = i;
          }
          this.line(upper, a, b, rgba(bs.color, 0.45), bs.width, bs.dash, breaks); this.line(lower, a, b, rgba(bs.color, 0.45), bs.width, bs.dash, breaks);
        });
        if (layer === 'over' && vs.show) { this.line(v.mid, a, b, vc, vs.width, vs.dash, breaks); if (st.labels !== false) this.valueLabel(v.mid, a, b, vc, studyTitle(st) + (v.coverage && !v.coverage.complete ? ' ⚠' : '')); }
        if (layer === 'over' && v.coverage) this.canvas.dataset['vwapcov_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify(v.coverage); // inspection hook: coverage (also in hover details)
        if (layer === 'over' && st.type === 'vwapx') { // inspection hook (browser checks): latest value, its first envelope and the tape index it was computed at
          let k = this.bars.length - 1; while (k > 0 && v.mid[k] == null) k--;
          this.canvas.dataset['vwapx_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')] = [v.mid[k], v.upper[0]?.[k], v.lower[0]?.[k], this.bars[k]?.last, this.anchorUs(st.settings.anchor)].map(x => x == null ? '' : String(x)).join('|');
        }
      }
      if ((st.type === 'ema' || st.type === 'sma') && layer === 'over' && v) {
        const os = outputStyle(st, 'value', { color: st.settings.color || (st.type === 'ema' ? t.studyA : t.studyB), width: 1.3 });
        if (os.show) { this.line(v, a, b, os.color, os.width, os.dash); if (st.labels !== false) this.valueLabel(v, a, b, os.color, studyTitle(st)); }
      }
      if (st.type === 'dpoc' && layer === 'over' && v) this.drawDpoc(st, v, a, b);
      if (st.type === 'sessmark' && layer === 'under' && v) this.drawSessionMarks(st, v, a, b);
      if (st.type === 'htf' && layer === 'under' && v) this.drawHtf(st, v, a, b);
      if (st.type === 'ib' && layer === 'over' && v) {
        const r: IbResult | null = v.result, key = 'ib_' + st.id.replace(/[^a-zA-Z0-9]/g, '_');
        this.canvas.dataset[key] = JSON.stringify({ ...ibDigest(r), problems: v.problems, extensions: v.extensions && ibExtensionsDigest(v.extensions) }); // inspection hook (tests, browser checks)
        if (r && r.high !== null && r.low !== null && this.bars.length) {
          const W = this.layout.plot.w, inst = this.store!.inst, color = v.color || t.studyB;
          const x0 = Math.max(0, this.xForTime(r.startUs)), x1 = Math.min(W, this.xForTime(r.endUs)), yH = Math.round(this.y(r.high)) + 0.5, yL = Math.round(this.y(r.low)) + 0.5;
          if (x1 > x0) { ctx.fillStyle = rgba(color, 0.07); ctx.fillRect(x0, this.y(r.high + 0.5), x1 - x0, this.y(r.low - 0.5) - this.y(r.high + 0.5)); }
          // Completed: solid · developing: dashed · incomplete: dotted (the label says which).
          ctx.strokeStyle = color; ctx.lineWidth = 1.2; ctx.setLineDash(r.status === 'completed' ? [] : r.status === 'developing' ? [6, 3] : [2, 3]);
          const xe = v.extend ? W : x1;
          for (const y of [yH, yL]) { ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(Math.max(x0, xe), y); ctx.stroke(); }
          ctx.setLineDash([]); ctx.font = FONT_SMALL; ctx.fillStyle = color;
          const nNotes = r.notes.length + v.problems.length, pts = ((r.range ?? 0) * inst.tickSize).toFixed(inst.priceDecimals);
          ctx.fillText('IBH ' + formatTick(inst, r.high) + '  ·  IB ' + (r.anchor === 'eth' ? 'ETH' : 'RTH') + ' ' + r.minutes + 'm ' + pts + ' (' + r.range + 't) ' + (r.status === 'incomplete' ? '⚠ ' : '') + r.status + (nNotes ? ' ⓘ' + nNotes : ''), x0 + 4, yH - 3);
          ctx.fillText('IBL ' + formatTick(inst, r.low), x0 + 4, yL + 11);
          // Range extensions: the same extent and status style as the IB lines, thinner; labelled with the multiple and the
          // drawn (tick-rounded) price — "≈" when rounded. Inside the price plot's clip like every overlay study.
          if (v.extensions?.levels.length) {
            ctx.lineWidth = 1; ctx.strokeStyle = rgba(color, 0.75); ctx.setLineDash(r.status === 'completed' ? [3, 2] : r.status === 'developing' ? [6, 3] : [2, 3]);
            for (const e of v.extensions.levels) {
              const y = Math.round(this.y(e.tick)) + 0.5; ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(Math.max(x0, xe), y); ctx.stroke();
              const name = e.name ?? (e.side === 'up' ? 'IBH+' : 'IBL−') + e.multiple + '×';
              ctx.fillText(name + ' ' + (e.rounded ? '≈' : '') + formatTick(inst, e.tick) + (r.status === 'completed' ? '' : r.status === 'developing' ? ' (developing)' : ' ⚠'), x0 + 4, e.side === 'up' ? y - 3 : y + 11);
            }
            ctx.setLineDash([]);
          }
        }
      }
      if (st.type === 'plevels' && layer === 'over' && v) this.drawLevels(st.id, v, a, b);
      if (st.type === 'vprofiles' && layer === 'under' && v) this.drawLayouts(st.id, v, a, b);
      if (st.type === 'session' && layer === 'over' && v) {
        ctx.font = FONT_SMALL;
        for (const lv of v) { const y = Math.round(this.y(lv.tick)) + 0.5; ctx.strokeStyle = lv.color; ctx.setLineDash([6, 4]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.layout.plot.w, y); ctx.stroke(); ctx.setLineDash([]); ctx.fillStyle = lv.color; ctx.fillText(lv.label, 4, y - 3); }
      }
      if (st.type === 'imbtracker' && layer === 'under' && v) {
        const W = this.layout.plot.w, sp = this.view.spacing;
        for (const z of v) {
          if (z.from > b || (z.to != null && z.to < a)) continue;
          if (st.settings.openOnly && z.to != null) continue;
          const x0 = this.x(z.from) + sp / 2, x1 = z.to == null ? W : this.x(z.to), y0 = this.y(z.hi + 0.5), y1 = this.y(z.lo - 0.5), color = z.side > 0 ? t.imbalanceAsk : t.imbalanceBid;
          ctx.fillStyle = rgba(color, z.to == null ? 0.16 : 0.07); ctx.fillRect(x0, y0, Math.max(1, x1 - x0), y1 - y0);
          ctx.strokeStyle = rgba(color, z.to == null ? 0.8 : 0.35); ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(1, x1 - x0) - 1, y1 - y0 - 1);
        }
      }
      if (st.type === 'uatracker' && layer === 'over' && v) {
        // At the tick's centre (round 4 review: highs on the tick's top edge and lows on its bottom edge put a low at P + 1 and
        // a high at P on one pixel row); highs dashed with a cap pointing up, lows dotted with a cap pointing down; each on a
        // halo of the chart colour, and a short (repaired soon) line at least half-strong, so it reads over a candle body.
        const W = this.layout.plot.w, sp = this.view.spacing, halo = rgba(t.chartBg, 0.85), drawn: [number, number, number, number][] = [];
        for (const l of v) {
          if (l.from > b || (l.to != null && l.to < a)) continue;
          if (st.settings.openOnly !== false && l.to != null) continue;
          const y = Math.round(this.y(l.tick)) + 0.5, x0 = this.x(l.from) - sp / 2, x1 = l.to == null ? W : this.x(l.to), short = x1 - x0 <= 2.5 * sp, dash = l.side > 0 ? [5, 3] : [1.5, 2.5];
          const alpha = l.to == null ? 0.95 : short ? 0.6 : 0.35, cap = l.side > 0 ? -4 : 4;
          ctx.lineWidth = 3; ctx.strokeStyle = halo; ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.moveTo(x0 + 0.5, y); ctx.lineTo(x0 + 0.5, y + cap); ctx.stroke();
          ctx.lineWidth = 1.2; ctx.strokeStyle = rgba(t.warn, alpha); ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke();
          ctx.setLineDash([]); ctx.beginPath(); ctx.moveTo(x0 + 0.5, y); ctx.lineTo(x0 + 0.5, y + cap); ctx.stroke();
          drawn.push([l.from, l.tick, l.side, y]);
        }
        ctx.setLineDash([]);
        this.canvas.dataset['ua_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify(drawn); // inspection hook (tests): from, tick, side, y drawn
      }
      if (this.libIdOf(st.type) && layer === 'over' && v?.values && libPlace(st.type, st.settings, this.config.studies) === 'overlay') this.drawLibOverlay(st, v, a, b);
      else if (this.libIdOf(st.type) && layer === 'over' && v?.values && v.def?.priceMarks) this.drawLibMarks(st, v, this.libColors(st)); // own studies in a lower pane: their zones / marks on the price pane
      if (st.type === 'vpfloat' && layer === 'over') this.drawFloatProfile(st, v, a, b);
      if (st.type === 'vpvisible' && layer === 'under') {
        // The footprint's size filter on this profile when chosen (F09.02 for other studies; profiles.ts sizeFilteredProfile).
        const fpf = this.config.footprint, sf = st.settings.sizeFilter === true && fpf.minSize > 0 ? sizeFilteredProfile(this.fpBars(), a, b, { minSize: fpf.minSize, unit: fpf.filterUnit, tape: this.fpTape() }) : null;
        const p = sf ? sf.profile : profile(this.fpBars().slice(a, b + 1));
        this.canvas.dataset.vpvisible = JSON.stringify({ poc: p.poc, val: p.val, vah: p.vah, total: p.total, filter: sf ? { minSize: fpf.minSize, unit: fpf.filterUnit, shown: sf.shown, all: sf.all, unfiltered: sf.unfiltered } : st.settings.sizeFilter ? 'off (footprint size filter is 0)' : null });
        if (!p.total) continue;
        const width = this.layout.plot.w * (st.settings.width || 0.22), right = this.layout.plot.w;
        if (sf) { ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; const txt = 'VP filter ≥ ' + fpf.minSize + (fpf.filterUnit === 'order' ? ' orders' : ' prints') + ': ' + formatVolume(sf.shown) + ' of ' + formatVolume(sf.all) + (sf.unfiltered ? ' · ' + sf.unfiltered + ' bar(s) without trade sizes left out' : ''); ctx.fillText(txt, Math.max(4, right - ctx.measureText(txt).width - 6), 54); }
        for (const [tick, r] of p.rows) {
          const v2 = r[0] + r[1] + r[2], len = width * v2 / p.max, y0 = this.y(tick + 0.5), hgt = Math.max(1, this.view.tickPx - 1);
          ctx.fillStyle = rgba(tick === p.poc ? t.poc : tick >= p.val! && tick <= p.vah! ? t.profileVolume : t.textDim, tick === p.poc ? 0.55 : 0.28);
          ctx.fillRect(right - len, y0, len, hgt);
        }
      }
    }
  }
  /**
   * Profile levels: developing POC (solid) / VAH-VAL (dashed) as steps per bar, broken at each session; naked levels from
   * their session's last bar to the right edge (or, when shown, up to the bar that traded at them, dimmed); the current
   * session's volume nodes (HVN solid, LVN dotted) from its first bar. Labels at the right edge give the price.
   */
  private drawLevels(id: string, v: ReturnType<Chart['levelValues']>, a: number, b: number) {
    const ctx = this.ctx, t = theme(), inst = this.store!.inst, W = this.layout.plot.w, half = this.view.spacing / 2, color = v.set.color || t.poc;
    const key = 'plevels_' + id.replace(/[^a-zA-Z0-9]/g, '_');
    this.canvas.dataset[key] = JSON.stringify({ sessions: v.sessions.map(s => [s.key, s.first, s.last, s.profile.poc, s.profile.val, s.profile.vah, s.profile.total, s.complete, s.partial, s.noPrice, s.unsplit]),
      developing: v.developing && { poc: v.developing.poc, vah: v.developing.vah, val: v.developing.val }, naked: v.naked?.levels.map(l => [l.kind, l.tick, l.key, l.fromIndex, l.touchedAt, l.partial, l.noPrice]),
      nodes: v.nodes.map(n => [n.kind, n.tick, n.volume]), notes: v.notes.map(n => n.level + ': ' + n.text), problems: v.problems }); // inspection hook (tests, browser checks)
    const steps = (vals: (number | null)[], dash: number[], width: number, c: string) => {
      const keyOf = v.developing!.key; ctx.strokeStyle = c; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
      for (let i = a; i <= b; i++) {
        const y = vals[i]; if (y == null) continue; const yy = Math.round(this.y(y)) + 0.5, x0 = this.x(i) - half, x1 = this.x(i) + half;
        const prev = i > 0 ? vals[i - 1] : null;
        if (prev != null && i > a && keyOf[i - 1] === keyOf[i]) ctx.lineTo(x0, yy); else ctx.moveTo(x0, yy);
        ctx.lineTo(x1, yy);
      }
      ctx.stroke(); ctx.setLineDash([]);
    };
    const label = (text: string, tick: number, c: string, dy = -3) => { ctx.font = FONT_SMALL; ctx.fillStyle = c; ctx.fillText(text, W - 130, Math.round(this.y(tick)) + dy); };
    if (v.developing && v.set.developing) {
      steps(v.developing.poc, [], 1.4, color);
      const k = this.bars.length - 1, last = v.developing.poc[k]; if (last != null) label('dPOC ' + formatTick(inst, last), last, color);
    }
    if (v.developing && v.set.developingVa) {
      steps(v.developing.vah, [5, 3], 1, rgba(color, 0.8)); steps(v.developing.val, [5, 3], 1, rgba(color, 0.8));
      const k = this.bars.length - 1, h = v.developing.vah[k], l = v.developing.val[k];
      if (h != null) label('dVAH ' + formatTick(inst, h), h, rgba(color, 0.9)); if (l != null) label('dVAL ' + formatTick(inst, l), l, rgba(color, 0.9), 11);
    }
    if (v.naked) for (const l of v.naked.levels) {
      if (l.touchedAt !== null && !v.set.touched) continue;
      const x0 = this.x(l.fromIndex) + half, x1 = l.touchedAt === null ? W : this.x(l.touchedAt), y = Math.round(this.y(l.tick)) + 0.5;
      if (x1 < 0 || x0 > W) continue;
      const c = l.touchedAt === null ? color : rgba(color, 0.35), name = (l.kind === 'poc' ? 'nPOC' : l.kind === 'vah' ? 'nVAH' : 'nVAL') + ' ' + this.timeLabel(l.startUs, 86400);
      ctx.strokeStyle = c; ctx.lineWidth = l.kind === 'poc' ? 1.2 : 1; ctx.setLineDash(l.partial || l.noPrice ? [2, 3] : l.kind === 'poc' ? [8, 3] : [3, 3]);
      ctx.beginPath(); ctx.moveTo(Math.max(0, x0), y); ctx.lineTo(Math.min(W, x1), y); ctx.stroke(); ctx.setLineDash([]);
      if (l.touchedAt === null) { ctx.font = FONT_SMALL; ctx.fillStyle = c; ctx.fillText(name + ' ' + formatTick(inst, l.tick) + (l.partial || l.noPrice ? ' ⚠' : ''), Math.max(4, Math.min(W - 160, x0 + 4)), y - 3); }
    }
    const cur = v.sessions[v.sessions.length - 1];
    if (cur && v.nodes.length) {
      const x0 = Math.max(0, this.x(cur.first) - half);
      for (const n of v.nodes) {
        const y = Math.round(this.y(n.tick)) + 0.5; ctx.strokeStyle = rgba(n.kind === 'hvn' ? color : t.textDim, 0.8); ctx.lineWidth = 1; ctx.setLineDash(n.kind === 'hvn' ? [] : [1, 3]);
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(W, y); ctx.stroke(); ctx.setLineDash([]);
        label((n.kind === 'hvn' ? 'HVN ' : 'LVN ') + formatTick(inst, n.tick), n.tick, rgba(n.kind === 'hvn' ? color : t.textDim, 0.95), n.kind === 'hvn' ? -3 : 11);
      }
    }
    if (v.notes.some(n => n.level === 'warn') || v.problems.length) { ctx.font = FONT_SMALL; ctx.fillStyle = t.warn; ctx.fillText('⚠ profile levels: ' + (v.notes.filter(n => n.level === 'warn').length + v.problems.length) + ' warning(s) — right-click P-LVL', 4, this.layout.plot.h - 6); }
  }
  /**
   * Session profiles at their bars, rows of the chosen size; volume / bid / ask / bid-ask stacked / delta (centred). Placement:
   * start — from the first bar's left edge to the right, as long as the chosen share of its time span (at least 24 px);
   * end — the same length ending at the last bar's right edge, rows growing left; right — at the plot's right edge (the
   * chosen share of 40% of the plot width; several profiles side by side, newest rightmost), rows growing left.
   * POC row in the POC colour, value-area rows stronger; optional POC / VAH / VAL lines across the profile's span and box.
   * The visible-bars layout is computed here, per frame, from the bars in view.
   */
  private drawLayouts(id: string, v0: ReturnType<Chart['layoutValues']>, a: number, b: number) {
    const ctx = this.ctx, t = theme(), set = v0.set, half = this.view.spacing / 2, W = this.layout.plot.w;
    let v = v0;
    if (set.layout === 'visible') {
      // The bars whose centre is inside the plot (the drawing range a..b also holds a partly or wholly off-screen bar each side).
      const R = this.view.rightIndex, sp = this.view.spacing, lo = Math.max(0, a, Math.ceil(R - (W - sp / 2) / sp)), hi = Math.min(this.bars.length - 1, b, Math.floor(R + 0.5)), profiles = lo <= hi ? [barsProfile(this.fpBars(), lo, hi, set.vaPercent / 100, hi === this.bars.length - 1)] : [];
      v = { ...v0, profiles, rows: profiles.map(d => variantRows(d.profile, set.rowTicks)), ...this.layoutLevelsFor(profiles, set) };
    }
    this.layoutDrawn.set(id, v);
    const key = 'vprofiles_' + id.replace(/[^a-zA-Z0-9]/g, '_');
    this.layoutGeom = this.layoutGeom.filter(g => g.id !== id);
    const common = set.scale === 'common' ? variantMax(v.rows, set.variant) : 0, toLeft = set.placement !== 'start';
    // In the fixed column the profiles are drawn there (drawLayoutColumn); naked levels stay on the price plot.
    if (set.placement !== 'column') {
      // At the right edge a profile does not sit at its bars, so it stays drawn when they are scrolled out of view.
      const shown = v.profiles.map((d, i) => [d, i] as const).filter(([d]) => set.placement === 'right' || !(d.last < a || d.first > b));
      shown.forEach(([d, i], k) => {
        const xs = this.x(d.first) - half, xe = this.x(d.last) + half, span = xe - xs;
        let x0: number, w: number;
        if (set.placement === 'right') { w = Math.max(24, W * set.width * 0.4); x0 = W - w * (shown.length - k); }
        else { w = Math.max(24, span * set.width); x0 = set.placement === 'end' ? xe - w : xs; }
        const x1 = x0 + w;
        if (x1 < 0 || x0 > W) return;
        this.layoutGeom.push({ id, i, x0, x1, w, set });
        const rows = v.rows[i], max = Math.max(1e-9, set.scale === 'common' ? common : variantMax([rows], set.variant));
        this.drawLayoutBox(d, rows, x0, w, set, max, toLeft, v.levels?.[i] ?? null);
        const p = d.profile;
        if (set.pocVa && p.poc !== null) {
          const la = Math.min(x0, xs), lb = Math.max(x1, xe);
          for (const [tick, c, dash] of [[p.poc, t.poc, []], [p.vah!, rgba(t.profileValueArea, 0.9), [4, 3]], [p.val!, rgba(t.profileValueArea, 0.9), [4, 3]]] as [number, string, number[]][]) {
            const yy = Math.round(this.y(tick)) + 0.5; ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.setLineDash(dash); ctx.beginPath(); ctx.moveTo(la, yy); ctx.lineTo(lb, yy); ctx.stroke();
          }
          ctx.setLineDash([]);
        }
        // Label at the top: its sessions, what is shown, and state.
        ctx.font = FONT_SMALL; ctx.fillStyle = d.notes.some(n => n.level === 'warn') ? t.warn : t.textDim;
        const top = rows.length ? this.y(rows[0].hi + 0.5) - 3 : 12;
        ctx.fillText(this.layoutBoxLabel(d, set), x0 + 2, Math.max(10, top));
      });
    }
    this.drawLayoutNaked(v);
    // E04 (DEFINITIONS #e04 item 1): the developing swing leg outlined dashed at its bars until its end swing is confirmed.
    const outlines: [number, number, number, number][] = [];
    if (set.layout === 'swings') for (const d of v.profiles) if (d.developing && !(d.last < a || d.first > b)) {
      let hi = -Infinity, lo = Infinity; for (let i = d.first; i <= d.last; i++) { const x = this.bars[i]; if (x && (x.trades || x.history)) { hi = Math.max(hi, x.high); lo = Math.min(lo, x.low); } }
      if (!Number.isFinite(hi)) continue;
      const x0 = this.x(d.first) - half, x1 = this.x(d.last) + half, y0 = this.y(hi + 0.5), y1 = this.y(lo - 0.5);
      ctx.strokeStyle = rgba(set.color || t.textDim, 0.85); ctx.lineWidth = 1; ctx.setLineDash([5, 4]); ctx.strokeRect(Math.round(x0) + 0.5, Math.round(y0) + 0.5, Math.max(1, x1 - x0 - 1), Math.max(1, y1 - y0 - 1)); ctx.setLineDash([]);
      ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.fillText('developing leg (provisional)', Math.max(2, x0 + 2), Math.max(10, y1 + 11));
      outlines.push([d.first, d.last, hi, lo]);
    }
    // Developing (per-bar) POC / VAH / VAL on the scope (F09.04 / F09.05): steps per bar inside each profile, nothing later.
    const dev = set.developing ? this.layoutDeveloping(id, v, a, b) : [];
    // Inspection hook (tests, browser checks): what was drawn and where, with each profile's levels.
    this.canvas.dataset[key] = JSON.stringify({ ...layoutDigest({ profiles: v.profiles, notes: v.notes }, set.rowTicks), problems: v.problems, settings: set, geom: this.layoutGeom.filter(g => g.id === id).map(g => ({ i: g.i, x0: g.x0, x1: g.x1 })),
      levels: v.levels && v.levels.map(l => ({ naked: l.naked.map(n => [n.kind, n.tick, n.touchedAt, n.byRange]), nodes: l.nodes.map(n => [n.kind, n.tick]) })), levelNotes: v.levelNotes.map(n => n.level + ': ' + n.text),
      ...(outlines.length ? { outline: outlines } : {}), ...(set.developing ? { developing: dev } : {}) });
  }
  private devCache = new WeakMap<DrawnProfile, { poc: (number | null)[]; vah: (number | null)[]; val: (number | null)[] } | null>();
  /** Per-bar developing levels of one drawn profile (every scope; composites and typed ranges by developingKeys). */
  developingOf(id: string, d: DrawnProfile, set: LayoutSettings) {
    if (this.devCache.has(d)) return this.devCache.get(d)!;
    let r: { poc: (number | null)[]; vah: (number | null)[]; val: (number | null)[] } | null = null;
    if (set.layout === 'visible' || set.layout === 'swings') r = developingWholeBars(this.fpBars(), d.first, d.last, set.vaPercent / 100);
    // Typed ranges (each or combined) and composites of several sessions (DEFINITIONS #developing-composite): every member
    // segment's trades up to each bar, split as the profile is (profiles.ts developingKeys).
    else if (set.layout === 'ranges' && d.devScope && this.store) { const sc = d.devScope; r = developingKeys(this.fpBars().slice(sc.i0, sc.i1), { segmentOf: sc.segmentOf, keyUs: 1, tape: this.fpTape() }, sc.keys, d.first - sc.i0, d.last - sc.i0, set.vaPercent / 100); }
    else if (set.layout !== 'ranges' && d.keys.length > 1 && this.store) r = developingKeys(this.fpBars(), { segmentOf: us => this.segmentOf(us), keyUs: 1000, tape: this.fpTape() }, d.keys, d.first, d.last, set.vaPercent / 100);
    else if (set.layout !== 'ranges' && d.keys.length <= 1 && this.store) {
      // A session's developing levels are the profile levels' (sessionLevels developing): trade-time splitting at the reset, as its profile.
      let cache = this.levelCaches.get('layoutdev:' + id); if (!cache) this.levelCaches.set('layoutdev:' + id, cache = new Map());
      const all = sessionLevels(this.bars, { segmentOf: us => this.segmentOf(us), keyUs: 1000, tape: this.store.tape, valueArea: set.vaPercent / 100, loadedFromUs: tpoLoadedFrom(this.bars, this.store.tape).us, cache }).developing;
      r = all ? { poc: all.poc.slice(d.first, d.last + 1), vah: all.vah.slice(d.first, d.last + 1), val: all.val.slice(d.first, d.last + 1) } : null;
    }
    this.devCache.set(d, r); return r;
  }
  private layoutDeveloping(id: string, v: ReturnType<Chart['layoutValues']>, a: number, b: number) {
    const ctx = this.ctx, t = theme(), set = v.set, half = this.view.spacing / 2, color = set.color || t.poc, out: any[] = [];
    v.profiles.forEach((d, k) => {
      const dv = this.developingOf(id, d, set); if (!dv) { out.push([k, null]); return; }
      if (!(d.last < a || d.first > b)) for (const [vals, dash, w, c] of [[dv.poc, [], 1.3, color], [dv.vah, [4, 3], 1, rgba(color, 0.8)], [dv.val, [4, 3], 1, rgba(color, 0.8)]] as [(number | null)[], number[], number, string][]) {
        ctx.strokeStyle = c; ctx.lineWidth = w; ctx.setLineDash(dash); ctx.beginPath(); let on = false;
        for (let j = 0; j < vals.length; j++) { const i = d.first + j, y = vals[j]; if (y == null || i < a - 1 || i > b + 1) { on = false; continue; } const yy = Math.round(this.y(y)) + 0.5; if (on) ctx.lineTo(this.x(i) - half, yy); else ctx.moveTo(this.x(i) - half, yy); ctx.lineTo(this.x(i) + half, yy); on = true; }
        ctx.stroke(); ctx.setLineDash([]);
      }
      const n = dv.poc.length - 1; out.push([k, n < 0 ? null : [dv.poc[n], dv.vah[n], dv.val[n]]]);
    });
    return out;
  }
  private layoutBoxLabel(d: DrawnProfile, set: LayoutSettings) {
    const scope = ({ dates: 'date', ranges: 'range', visible: 'visible', swings: 'swing' } as Record<string, string>)[set.layout];
    return (scope ? scope + ' · ' : '') + (d.keys.length > 1 ? 'composite ' + d.keys.length + ' · ' : '') + ({ volume: 'vol', bid: 'bid', ask: 'ask', bidask: 'bid/ask', delta: 'Δ', ratio: 'ratio', imbalance: 'imb' } as Record<string, string>)[set.variant] + (d.developing ? ' · developing' : '') + (d.notes.some(n => n.level === 'warn') ? ' ⚠' : '');
  }
  /**
   * One profile's rows in a box [x0, x0 + w): volume / bid / ask / bid-ask stacked / imbalances (stacked, with the diagonal
   * rule's marks at the outer edge and a bracket beside stacked runs) grow from the left (or the right with toLeft); delta
   * and ratio from the centre. POC row in the POC colour, value-area rows stronger; nodes as short lines across the box.
   */
  private drawLayoutBox(d: DrawnProfile, rows: VariantRow[], x0: number, w: number, set: LayoutSettings, max: number, toLeft: boolean, lv: ProfileLevels | null) {
    const ctx = this.ctx, t = theme(), x1 = x0 + w, mid = x0 + w / 2, base = set.color || t.profileVolume, rowH = (n: number) => Math.max(1, this.view.tickPx * n - (this.view.tickPx > 4 ? 1 : 0));
    for (const r of rows) {
      const y = this.y(r.hi + 0.5), h = rowH(r.hi - r.lo + 1), alpha = r.inValue ? 0.55 : 0.3;
      if (set.variant === 'bidask' || set.variant === 'imbalance') {
        let x = toLeft ? x1 : x0; for (const [val, c] of [[r.sell, t.profileSell], [r.buy, t.profileBuy], [r.unknown, t.textDim]] as [number, string][]) { const len = w * val / max; ctx.fillStyle = rgba(c, r.poc ? 0.85 : alpha + 0.1); if (toLeft) { x -= len; ctx.fillRect(x, y, len, h); } else { ctx.fillRect(x, y, len, h); x += len; } }
      } else if (set.variant === 'delta') {
        const len = (w / 2) * Math.abs(r.delta) / max; ctx.fillStyle = rgba(r.delta >= 0 ? t.profileBuy : t.profileSell, r.poc ? 0.85 : alpha + 0.1); ctx.fillRect(r.delta >= 0 ? mid : mid - len, y, len, h);
      } else if (set.variant === 'ratio') {
        // Toward the larger side, (ratio − 1) / (cap − 1) of the half width (one-sided rows full; equal sides or no side: nothing).
        const q = rowRatio(r, set.ratioCap), len = (w / 2) * q.len;
        if (q.side && len > 0) { ctx.fillStyle = rgba(q.side === 'ask' ? t.profileBuy : t.profileSell, r.poc ? 0.85 : alpha + 0.1); ctx.fillRect(q.side === 'ask' ? mid : mid - len, y, len, h); }
      } else {
        const c = set.variant === 'bid' ? t.profileSell : set.variant === 'ask' ? t.profileBuy : base, len = w * variantValue(r, set.variant) / max;
        ctx.fillStyle = r.poc ? rgba(t.poc, 0.8) : rgba(c, alpha); ctx.fillRect(toLeft ? x1 - len : x0, y, len, h);
      }
    }
    if ((set.variant === 'delta' || set.variant === 'ratio') && rows.length) { ctx.fillStyle = rgba(t.textDim, 0.6); ctx.fillRect(Math.round(mid), this.y(rows[0].hi + 0.5), 1, Math.max(1, this.y(rows[rows.length - 1].lo - 0.5) - this.y(rows[0].hi + 0.5))); }
    if (set.variant === 'imbalance' && rows.length) {
      // The footprint's diagonal rule on the display rows: buy marks at the outer edge, sell marks just inside them; a bracket beside stacked runs.
      const imb = rowImbalances(rows, set.rowTicks, set.imbRatio, set.imbMin, set.imbStack), outer = toLeft ? x0 : x1 - 3, inner = toLeft ? x0 + 3 : x1 - 6, n = Math.max(1, set.rowTicks);
      for (const r of rows) {
        const y = this.y(r.hi + 0.5), h = rowH(r.hi - r.lo + 1);
        if (imb.buy.has(r.lo)) { ctx.fillStyle = t.profileBuy; ctx.fillRect(outer, y, 3, h); }
        if (imb.sell.has(r.lo)) { ctx.fillStyle = t.profileSell; ctx.fillRect(inner, y, 3, h); }
      }
      const bx = toLeft ? x0 - 2 : x1 + 1;
      for (const [runs, c] of [[imb.stackedBuy, t.profileBuy], [imb.stackedSell, t.profileSell]] as [[number, number][], string][]) for (const [lo, hi] of runs) { const yt = this.y(hi + n - 0.5); ctx.fillStyle = c; ctx.fillRect(bx, yt, 1, Math.max(1, this.y(lo - 0.5) - yt)); }
    }
    if (lv?.nodes.length) {
      const color = set.color || t.poc, inst = this.store!.inst;
      for (const nd of lv.nodes) {
        const y = Math.round(this.y(nd.tick)) + 0.5, c = rgba(nd.kind === 'hvn' ? color : t.textDim, 0.85); ctx.strokeStyle = c; ctx.lineWidth = 1; ctx.setLineDash(nd.kind === 'hvn' ? [] : [1, 3]);
        ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(x1, y); ctx.stroke(); ctx.setLineDash([]);
        if (w >= 70) { ctx.font = FONT_SMALL; ctx.fillStyle = c; ctx.fillText((nd.kind === 'hvn' ? 'HVN ' : 'LVN ') + formatTick(inst, nd.tick), x0 + 2, nd.kind === 'hvn' ? y - 2 : y + 10); }
      }
    }
  }
  /** Where floating profiles were drawn (their title strips move them; pointerDown). */
  floatGeom: { id: string; x0: number; x1: number; y0: number; y1: number }[] = [];
  /**
   * F09.04 floating profile (DEFINITIONS #floating-profile): the scope's profile (visible bars: whole bars, per frame; the
   * newest session, the last N combined or the typed ranges combined: the session-profile layouts' calculation) in a box
   * at a share of the plot width, its rows at their prices on the chart's price axis; a title strip names it and moves it.
   */
  private drawFloatProfile(st: StudyConfig, v: any, a: number, b: number) {
    const s = this.store!, set = readLayoutSettings(floatLayout(st.settings)).settings, W = this.layout.plot.w, t = theme(), ctx = this.ctx;
    const fpf = this.config.footprint, filt = st.settings.scope === 'visible' && st.settings.sizeFilter === true && fpf.minSize > 0;
    let d: DrawnProfile | null = st.settings.scope === 'visible' ? (a <= b ? barsProfile(this.fpBars(), a, b, set.vaPercent / 100, b === this.bars.length - 1) : null) : v?.profiles?.[v.profiles.length - 1] ?? null;
    // The footprint's size filter (visible scope; F09.02 for other studies): the same bars' filtered rows.
    if (filt && d) { const f = sizeFilteredProfile(this.fpBars(), a, b, { minSize: fpf.minSize, unit: fpf.filterUnit, tape: this.fpTape(), va: set.vaPercent / 100 }); d = { ...d, profile: f.profile, notes: [...d.notes, { level: 'info', text: 'size filter ≥ ' + fpf.minSize + ' ' + fpf.filterUnit + 's: ' + f.shown + ' of ' + f.all + ' contracts' + (f.unfiltered ? '; ' + f.unfiltered + ' bar(s) without trade sizes left out' : '') }] }; }
    const key = 'vpfloat_' + st.id.replace(/[^a-zA-Z0-9]/g, '_');
    this.floatGeom = this.floatGeom.filter(g => g.id !== st.id);
    if (!d || !d.profile.total) { this.canvas.dataset[key] = JSON.stringify({ empty: true, notes: (v?.notes || []).map((n: any) => n.text) }); return; }
    const rows = variantRows(d.profile, 1), max = Math.max(1, variantMax([rows], set.variant));
    const w = Math.max(20, W * Math.max(0.05, Math.min(0.6, Number(st.settings.width) || 0.2))), x0 = Math.max(0, Math.min(W - w, W * (Number(st.settings.left) || 0)));
    const top = Math.max(16, this.y(rows[0].hi + 0.5)), bottom = Math.min(this.layout.plot.h, this.y(rows[rows.length - 1].lo - 0.5));
    ctx.fillStyle = rgba(t.chartBg, 0.55); ctx.fillRect(x0, top, w, Math.max(0, bottom - top));
    this.drawLayoutBox(d, rows, x0, w, set, max, false, null);
    ctx.strokeStyle = rgba(t.text, 0.35); ctx.lineWidth = 1; ctx.strokeRect(x0 + 0.5, top + 0.5, w - 1, Math.max(0, bottom - top - 1));
    const label = 'Float VP · ' + ({ visible: 'visible', latest: 'newest session', composite: d.keys.length + ' sessions', ranges: 'ranges' } as Record<string, string>)[String(st.settings.scope)] + ' · POC ' + (d.profile.poc != null ? formatTick(s.inst, d.profile.poc) : '—');
    ctx.fillStyle = rgba(t.panelBorder, 0.9); ctx.fillRect(x0, top - 14, w, 14); ctx.font = FONT_SMALL; ctx.fillStyle = t.text; ctx.textBaseline = 'middle'; ctx.fillText(label.length > w / 5.5 ? label.slice(0, Math.max(4, Math.floor(w / 5.5) - 1)) + '…' : label, x0 + 3, top - 7); ctx.textBaseline = 'alphabetic';
    this.floatGeom.push({ id: st.id, x0, x1: x0 + w, y0: top - 14, y1: top });
    this.canvas.dataset[key] = JSON.stringify({ scope: st.settings.scope, filtered: filt, notes: d.notes.map(n => n.text), first: d.first, last: d.last, keys: d.keys, poc: d.profile.poc, vah: d.profile.vah, val: d.profile.val, total: d.profile.total, x0, w, label });
  }
  /** Naked POC (VAH / VAL) of the drawn profiles: from the profile's last bar to the bar that traded at it (dimmed, when shown) or the right edge. */
  private drawLayoutNaked(v: ReturnType<Chart['layoutValues']>) {
    const set = v.set; if (!v.levels || !set.naked) return;
    const ctx = this.ctx, t = theme(), inst = this.store!.inst, W = this.layout.plot.w, half = this.view.spacing / 2, color = set.color || t.poc;
    v.profiles.forEach((d, i) => { for (const l of v.levels![i]?.naked ?? []) {
      if (l.touchedAt !== null && !set.touched) continue;
      const x0 = this.x(d.last) + half, x1 = l.touchedAt === null ? W : this.x(l.touchedAt), y = Math.round(this.y(l.tick)) + 0.5;
      if (x1 < 0 || x0 > W) continue;
      const warn = d.partial || d.noPriceVolume > 0, c = l.touchedAt === null ? color : rgba(color, 0.35);
      ctx.strokeStyle = c; ctx.lineWidth = l.kind === 'poc' ? 1.2 : 1; ctx.setLineDash(warn ? [2, 3] : l.kind === 'poc' ? [8, 3] : [3, 3]);
      ctx.beginPath(); ctx.moveTo(Math.max(0, x0), y); ctx.lineTo(Math.min(W, x1), y); ctx.stroke(); ctx.setLineDash([]);
      if (l.touchedAt === null) { ctx.font = FONT_SMALL; ctx.fillStyle = c; ctx.fillText((l.kind === 'poc' ? 'nPOC' : l.kind === 'vah' ? 'nVAH' : 'nVAL') + ' ' + this.timeLabel(d.startUs, 86400) + ' ' + formatTick(inst, l.tick) + (warn ? ' ⚠' : ''), Math.max(4, Math.min(W - 170, x0 + 4)), y - 3); }
    } });
  }
  /**
   * The fixed profile column (Session profiles, VP-LAY): every enabled study placed there, its profiles side by side in equal
   * slices (oldest left, at least 24 px each; when more than fit the newest are shown and ‹N counts the earlier), rows
   * growing right from each slice's left edge, POC / VAH / VAL marks at the slice's right edge, its start date on top.
   */
  private drawLayoutColumn(r: Rect) {
    const ctx = this.ctx, t = theme(), values = this.studyValues();
    const slices: { id: string; i: number; v: ReturnType<Chart['layoutValues']> }[] = [];
    for (const st of this.config.studies) {
      if (st.type !== 'vprofiles' || !st.enabled) continue;
      const v = (this.layoutDrawn.get(st.id) ?? values[st.id]) as ReturnType<Chart['layoutValues']> | undefined;
      if (v && v.set.placement === 'column') v.profiles.forEach((_, i) => slices.push({ id: st.id, i, v }));
    }
    if (!slices.length) {
      ctx.fillStyle = t.textDim; ctx.font = FONT_SMALL; ctx.fillText('no profile placed here', r.x + 4, 14); ctx.fillText('(VP-LAY → Placement)', r.x + 4, 28);
      this.canvas.dataset.vplayColumn = JSON.stringify({ slices: [], hidden: 0 }); return;
    }
    const MIN = 24, gap = 2, fit = Math.max(1, Math.floor((r.w - 4 + gap) / (MIN + gap)));
    const hidden = slices.length > fit ? slices.length - Math.max(1, fit - 1) : 0, shown = slices.slice(hidden), lead = hidden ? MIN : 0;
    const sw = (r.w - 4 - lead - gap * (shown.length - 1)) / shown.length, out: { id: string; i: number; x0: number; x1: number }[] = [];
    shown.forEach((q, k) => {
      const x0 = r.x + 2 + lead + k * (sw + gap), set = q.v.set, d = q.v.profiles[q.i], rows = q.v.rows[q.i];
      const max = Math.max(1e-9, set.scale === 'common' ? variantMax(q.v.rows, set.variant) : variantMax([rows], set.variant));
      if (k > 0) { ctx.fillStyle = rgba(t.textDim, 0.5); ctx.fillRect(x0 - gap / 2 - 0.5, 0, 1, r.h); }
      this.drawLayoutBox(d, rows, x0, sw, set, max, false, q.v.levels?.[q.i] ?? null);
      const p = d.profile;
      if (p.poc !== null) for (const [tick, c] of [[p.poc, t.poc], [p.vah!, t.profileValueArea], [p.val!, t.profileValueArea]] as [number, string][]) { ctx.fillStyle = c; ctx.fillRect(x0 + sw - 6, Math.round(this.y(tick)), 6, 1); }
      ctx.font = FONT_SMALL; ctx.fillStyle = d.notes.some(n => n.level === 'warn') ? t.warn : t.textDim; ctx.fillText(this.timeLabel(d.startUs, 86400) + (d.developing ? '·' : ''), x0 + 1, 10);
      this.layoutGeom.push({ id: q.id, i: q.i, x0, x1: x0 + sw, w: sw, set });
      out.push({ id: q.id, i: q.i, x0, x1: x0 + sw });
    });
    // "‹N" at the column's bottom-left on its own background: the chart's OHLC / time readout runs along the top and,
    // in a narrow window, over this column (October 18 acceptance).
    if (hidden) {
      const text = '‹' + hidden; ctx.font = FONT_SMALL; const w = ctx.measureText(text).width + 4;
      ctx.fillStyle = rgba(t.chartBg, 0.85); ctx.fillRect(r.x + 1, r.h - 15, w, 13);
      ctx.fillStyle = t.textDim; ctx.textBaseline = 'alphabetic'; ctx.fillText(text, r.x + 3, r.h - 5);
    }
    this.canvas.dataset.vplayColumn = JSON.stringify({ slices: out, hidden }); // inspection hook (tests, browser checks)
  }
  /** Colors for a study's outputs: the chosen color for the first, then theme study colors. */
  private libColors(st: { settings: Record<string, any> }) { const t = theme(); return [st.settings.color || t.studyA, t.studyB, t.studyC, t.vwap, t.candleUp, t.candleDown, t.textDim]; }
  private drawLibOverlay(st: StudyConfig, v: any, a: number, b: number) {
    const ctx = this.ctx, colors = this.libColors(st), def = v.def, shift = def.displayShift ? def.displayShift(v.p) : {}, labels: string[] = [];
    // Session-level studies with "draw only the newest N sessions": the first bar of the N-th newest session (0 = all).
    let cutFrom = 0; const keepN = Math.floor(Number(st.settings.lastSessions) || 0);
    if (def.steps && keepN > 0 && this.bars.length) { let seen = 0, prev: any; for (let i = this.bars.length - 1; i >= 0; i--) { const k = this.sessionOf(this.bars[i].start); if (k !== prev) { if (++seen > keepN) { cutFrom = i + 1; break; } prev = k; } } }
    // Value labels read one bar for every output: the newest bar in view at which the study has any value (a Confluence
    // Identifier whose newest bar has no cluster — count 0 — labels no "strongest" price left over from an earlier band).
    const statusAt = this.paneStatusBar(def.outputs.map(([k]: [string]) => (v.values[k] ?? []) as (number | null)[]), a, b, false);
    // Own-definition studies declare units: only price levels are drawn on the price scale (counts, ratios: rules / a lower pane).
    def.outputs.filter(([k]: [string]) => !NOT_PRICE.has(k) && (!def.units || def.units[k] === 'level')).forEach(([k, label]: [string, string], j: number) => {
      const vals: (number | null)[] = v.values[k]; if (!vals) return;
      const os = outputStyle(st, k, { color: colors[j % colors.length], width: 1.2, dash: k === 'upper' || k === 'lower' ? [4, 3] : [] }); if (!os.show) return;
      const s = shift[k] || 0;
      let shown = s ? this.bars.map((_, i) => vals[i - s] ?? null) : vals; // display shift only (e.g. Ichimoku lagging line drawn back)
      if (cutFrom > 0) shown = shown.map((x, i) => i < cutFrom ? null : x); // "draw only the newest N sessions" (display only)
      if (def.steps) this.stepLine(shown, a, b, os.color, os.width, os.dash.length ? os.dash : [6, 3]); else this.line(shown, a, b, os.color, os.width, os.dash);
      // Value label at the right edge: the output's name and its latest visible value (off with the instance's value labels).
      if (st.labels !== false) { const lab = this.valueLabel(shown, a, b, os.color, label.split(' (')[0], s ? undefined : statusAt); if (lab) labels.push(lab); } // a display-shifted line: its latest drawn value
    });
    this.drawLibMarks(st, v, colors);
    this.canvas.dataset['ovl_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify({ title: studyTitle(st), labels, ...(cutFrom ? { from: cutFrom } : {}) }); // inspection hook (tests, browser checks)
    if (v.values._pivots) { // zig zag: lines between confirmed swings (drawn at the swing bar once confirmed), dashed to the current leg's extreme
      const piv = v.values._pivots as { index: number; price: number }[]; ctx.strokeStyle = colors[0]; ctx.lineWidth = 1.4; ctx.beginPath();
      piv.forEach((q, i) => { const x = this.x(q.index), y = this.y(q.price); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); }); ctx.stroke();
    }
  }
  /**
   * Zones and marks a library study returns besides its value series (docs/STUDIES.md#context-studies): `_zones`
   * [{ from, to, top, bottom, kind, filled }] — boxes from bar `from` to bar `to` (null: still open, to the right edge),
   * prices in ticks; `_marks` [{ index, tick, kind, confirmed, label }] — a triangle at a bar (hollow while provisional).
   * Each item appears only from the bar it became known at (`known`), so nothing is drawn before it is known.
   * Glyphs (docs/STUDIES.md#mark-glyphs, mark-labels.ts): kind 'low' / 'bull' under its price, 'high' / 'bear' over it — a
   * ▲ / ▼ triangle, or the mark's own `glyph` (◇ 'diamond', ✕ 'cross': TD Pace slowdown / exhaustion); several glyphs on
   * one side of one bar stack outwards.
   * Labels share the frame's label space (docs/STUDIES.md#mark-glyphs, round 4): a mark's centred on its own bar over / under
   * its glyph, a level band's beside its end once ended, else just over (under) it, none off the price axis; kept inside the
   * plot and out of the header line; an overlapping label is moved outwards by whole lines (with a leader line to its glyph /
   * band) or to an alternative place, else left out (events before levels, newest first); placed labels are drawn at the end
   * of the plot on a background (drawMarkLabels). A study
   * whose marks are provisional only because their bar is forming (`def.formingMarks`) draws the newest bar's marks solid
   * once the chart shows that bar complete (the clock has passed its end).
   */
  private drawLibMarks(st: StudyConfig, v: any, colors: string[]) {
    const ctx = this.ctx, t = theme(), zones = v.values._zones as any[] | undefined, marks = v.values._marks as any[] | undefined, W = this.layout.plot.w, H = this.layout.plot.h, n = this.bars.length, sp = this.view.spacing;
    const space = this.markLabels, top = space.bounds?.top ?? 0, LH = 11;
    const labels: { text: string; w: number; spot: LabelSpot; alts: LabelSpot[]; anchor: Box; color: string; prio: number; max?: number; order: number }[] = [];
    ctx.font = FONT_SMALL;
    if (zones) zones.forEach((z, k) => {
      if (z.known >= n) return;
      let x0 = this.x(z.from) - sp / 2, x1 = z.to == null ? W : this.x(z.to) + sp / 2;
      if (x1 < 0 || x0 > W) return;
      const up = z.kind === 'up' || z.kind === 'bull', c = z.withdrawn ? t.textDim : up ? t.candleUp : t.candleDown;
      // A level band (one price: TD Wall, TD Reload, TD Pace levels, swing / unfinished lines) — drawn by its state (round 4
      // review): active solid and strong; ended filled lighter, solid outline and an end cap; a TD Wall candidate (provisional)
      // hollow and dashed (DEFINITIONS E10 "Candidate (provisional, hollow) → confirmed → held / broken / pulled / expired").
      // At least MIN_BAND_W × MIN_BAND_H px, so a band that ended within its bar is still seen beside its label.
      const thin = z.top === z.bottom, open = z.to == null, ended = thin && z.filled && !open, candidate = thin && z.weight != null && z.filled && open;
      if (thin && !open && x1 - x0 < MIN_BAND_W) { const m = (x0 + x1) / 2; x0 = m - MIN_BAND_W / 2; x1 = m + MIN_BAND_W / 2; }
      // A band with a weight (TD Wall: peak ÷ threshold) is drawn centred on its price with its thickness by that weight (wallBandPx); others span their ticks.
      const wpx = z.weight != null && thin ? wallBandPx(z.weight) : null, yc = this.y(z.top);
      let y0 = wpx != null ? yc - wpx / 2 : this.y(z.top + 0.5), y1 = wpx != null ? yc + wpx / 2 : this.y(z.bottom - 0.5);
      if (thin && wpx == null && y1 - y0 < MIN_BAND_H) { y0 = yc - MIN_BAND_H / 2; y1 = yc + MIN_BAND_H / 2; }
      const bx0 = Math.max(0, x0), bw = Math.min(W, x1) - bx0;
      if (!thin) {
        ctx.fillStyle = rgba(c, z.filled ? 0.05 : 0.13); ctx.fillRect(bx0, y0, bw, y1 - y0);
        ctx.strokeStyle = rgba(c, z.filled ? 0.25 : 0.6); ctx.lineWidth = 1; ctx.setLineDash(z.filled ? [2, 3] : []); ctx.strokeRect(bx0 + 0.5, y0 + 0.5, bw - 1, y1 - y0 - 1); ctx.setLineDash([]);
      } else {
        const wt = wpx != null; // a weighted (TD Wall) band is a few px thick: stronger fill than a tick-tall one
        if (!candidate) { ctx.fillStyle = rgba(c, ended ? (wt ? 0.22 : 0.1) : (wt ? 0.45 : 0.2)); ctx.fillRect(bx0, y0, bw, y1 - y0); }
        ctx.strokeStyle = rgba(c, candidate ? 0.75 : ended ? (wt ? 0.55 : 0.45) : (wt ? 0.9 : 0.7)); ctx.lineWidth = 1; ctx.setLineDash(candidate ? [3, 2] : []);
        ctx.strokeRect(bx0 + 0.5, y0 - 0.5, Math.max(1, bw - 1), y1 - y0 + 1); ctx.setLineDash([]); // the outline just outside the band
        if (ended && x1 <= W) { ctx.fillStyle = rgba(c, 0.85); ctx.fillRect(x1 - 2, y0 - 3, 2, y1 - y0 + 6); } // end cap: where it ended
      }
      // Its label: none when the band is off the price axis (round 4: an off-axis wall's label pinned at the top read as in view);
      // a level band's label beside the band's end once it ended, else just above it (below when above is under the header);
      // a box's label inside its top. Never over the band itself.
      if (!z.label || st.labels === false || y1 < 0 || y0 > H) return;
      const w = ctx.measureText(z.label).width, anchor = { x: bx0, y: y0, w: Math.max(1, bw), h: y1 - y0 }, lx = fitLabelX(bx0 + 2, w, W);
      const above: LabelSpot = { x: lx, y: y0 - 2 - LH, dir: -1 }, below: LabelSpot = { x: lx, y: y1 + 2, dir: 1 }, vert = y0 - 2 - LH < top ? [below, above] : [above, below];
      // A Confluence Identifier band (a price band of its members' prices, DEFINITIONS#confluence-identifier) is labelled as a
      // level band — over it (under it near the header), never inside it (round 7 review; STUDIES#mark-glyphs).
      const levelBand = thin || this.libIdOf(st.type) === 'tdconfluence';
      let spot: LabelSpot, alts: LabelSpot[];
      if (!levelBand) { spot = { x: lx, y: y0 + 1, dir: 1 }; alts = []; }
      else if (!open && x1 + 3 + w <= W - LABEL_PAD) { spot = { x: x1 + 3, y: (y0 + y1) / 2 - LH / 2, dir: 1 }; alts = vert; }
      else { spot = vert[0]; alts = [vert[1]]; }
      labels.push({ text: z.label, w, spot, alts, anchor, color: rgba(c, 0.9), prio: LABEL_PRIO.zone, order: z.known * 2 + k / zones.length });
    });
    const newestDone = !!v.def?.formingMarks && n > 0 && barState(this.config.spec, this.bars, n - 1, this.clock(), this.sessKey()) === 'complete';
    const stacked = new Map<string, number>(); // glyphs already drawn on one side of one bar (index|above)
    if (marks) marks.forEach((m, k) => {
      if (m.known >= n || m.index < 0 || m.index >= n) return;
      const x = this.x(m.index); if (x < -8 || x > W + 8) return;
      const g = markGlyph(m.kind), sk = m.index + (g.above ? '|a' : '|b'), nth = stacked.get(sk) ?? 0; stacked.set(sk, nth + 1);
      // Round 7: kept clear of every glyph already on this bar (either side, any study): moved outwards by whole stack steps.
      const y = space.stackGlyph(m.index, this.y(m.tick) + (g.above ? -1 : 1) * (8 + nth * GLYPH_STACK), g.above ? -1 : 1, yy => glyphBox(markPaths(x, yy, m).runs));
      const c = m.withdrawn ? rgba(t.textDim, 0.7) : m.color || (g.above ? t.candleDown : t.candleUp);
      const gp = markPaths(x, y, m), hollow = m.confirmed === false && !(newestDone && m.index === n - 1), box = glyphBox(gp.runs);
      space.glyph({ shape: gp.shape, runs: gp.runs, color: c, hollow, box, plate: this.glyphOnBody(m.index, box), bar: m.index }); // drawn in the final pass, over the candles and the labels (drawMarkLabels)
      // Its label (round 4 review): centred on its own bar, over the glyph (▼) or under it (▲), moved outwards by whole lines
      // when taken — joined to its glyph by a leader line then — and only then beside the glyph; none for a bar outside the plot.
      if (!m.label || st.labels === false || x < 0 || x > W || box.y + box.h < 0 || box.y > H) return;
      // Round 6: a label wider than its bar's column (it would reach into a neighbour's body) is drawn short — glyph and value
      // ("▲ 3.3×"); the full text is in the bar's hover / Inspector (studiesAt "marks").
      const wFull = ctx.measureText(m.label).width, short = wFull > COMPACT_SPAN * sp ? compactLabel(m.label) : null, text = short ?? m.label;
      const w = short ? ctx.measureText(short).width : wFull, cx = fitLabelX(x - w / 2, w, W), dir: -1 | 1 = g.above ? -1 : 1;
      const spot: LabelSpot = g.above ? { x: cx, y: box.y - 1 - LH, dir } : { x: cx, y: box.y + box.h + 1, dir };
      const alts: LabelSpot[] = [];
      if (x + 7 + w <= W - LABEL_PAD) alts.push({ x: x + 7, y: y - LH / 2, dir });
      if (x - 7 - w >= LABEL_PAD) alts.push({ x: x - 7 - w, y: y - LH / 2, dir });
      labels.push({ text, w, spot, alts, anchor: box, color: c, prio: LABEL_PRIO.mark, max: 3, order: Math.max(m.known, m.index) * 2 + 1 + k / marks.length });
    });
    // Labels, newest first within the study, each inside the plot; placed by priority (values, events, levels) in a free place
    // of the frame's label space (or left out) once every glyph of the frame is known (they are obstacles), and drawn at the
    // end of the plot (drawMarkLabels).
    const owner = st.id.replace(/[^a-zA-Z0-9]/g, '_');
    for (const l of labels.sort((p, q) => q.order - p.order)) space.pending.push({ text: l.text, x: l.spot.x, y: l.spot.y, w: l.w, h: LH, dir: l.spot.dir, color: l.color, owner, prio: l.prio, alts: l.alts, anchor: l.anchor, max: l.max, soft: true }); // off other bars' candle bodies where possible (round 6)
    void colors;
  }
  /** The visible bars' candle bodies (candles, body and footprint styles; none for other styles): the label space's soft obstacles. */
  private bodyBoxes(a: number, b: number): Box[] {
    const style = this.config.style, out: Box[] = []; if (style !== 'candles' && style !== 'body' && style !== 'footprint') return out;
    const sp = this.view.spacing, bw = Math.max(1, Math.min(sp * 0.72, sp - 1));
    for (let j = Math.max(0, a); j <= Math.min(this.bars.length - 1, b); j++) {
      const bar = this.bars[j]; if (!bar || (!bar.trades && !bar.history)) continue;
      const p = ohlcOf(bar), yt = this.y(Math.max(p.open, p.close) + 0.5), yb = this.y(Math.min(p.open, p.close) - 0.5);
      out.push({ x: this.x(j) - bw / 2, y: yt, w: bw, h: yb - yt });
    }
    return out;
  }
  /** Whether a glyph's box lies over a candle body (its bar's or a neighbour's): it is then drawn on a backing plate of the chart colour. */
  private glyphOnBody(i: number, box: Box): boolean {
    const style = this.config.style; if (style !== 'candles' && style !== 'body' && style !== 'footprint') return false;
    const sp = this.view.spacing, bw = Math.max(1, Math.min(sp * 0.72, sp - 1));
    for (let j = Math.max(0, i - 1); j <= Math.min(this.bars.length - 1, i + 1); j++) {
      const bar = this.bars[j]; if (!bar || (!bar.trades && !bar.history)) continue;
      const p = ohlcOf(bar), xb = this.x(j) - bw / 2, yt = this.y(Math.max(p.open, p.close) + 0.5), yb = this.y(Math.min(p.open, p.close) - 0.5);
      if (box.x < xb + bw && xb < box.x + box.w && box.y < yb && yt < box.y + box.h) return true;
    }
    return false;
  }
  /**
   * The frame's queued value / mark / zone labels (valueLabel, drawLibMarks), drawn after the price series and every other
   * overlay of the plot, each on a background of the chart colour so it reads over a candle, a band or a line; a label moved
   * away from its glyph or band has a leader line to it (docs/STUDIES.md#mark-glyphs). Then the glyphs, a glyph over a
   * candle body on a backing plate.
   */
  private drawMarkLabels(a: number, b: number) {
    this.queueValueLabels();
    const space = this.markLabels;
    if (space.pending.length) space.soft = this.bodyBoxes(a, b); // mark / zone labels keep off the candle bodies where they can (round 6)
    const counts = space.placePending(); // every glyph's box is an obstacle: no label lies over another mark's glyph
    for (const [owner, c] of counts) this.canvas.dataset['marklabels_' + owner] = JSON.stringify(c); // inspection hook (placed / hidden)
    const dl = this.drawingLabels; this.drawingLabels = [];
    const q = space.queue, gl = space.glyphs; if (!q.length && !gl.length && !dl.length) return;
    const ctx = this.ctx, t = theme(), bg = rgba(t.chartBg, LABEL_CHIP_ALPHA);
    ctx.lineWidth = 1;
    for (const l of q) if (l.leader) { const [x1, y1, x2, y2] = l.leader; ctx.strokeStyle = rgba(l.color, 0.7); ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke(); }
    ctx.font = FONT_SMALL; ctx.textBaseline = 'middle';
    for (const l of q) { ctx.fillStyle = bg; ctx.fillRect(l.x - 1, l.y, l.w + 2, l.h); ctx.fillStyle = l.color; ctx.fillText(l.text, l.x, l.y + l.h / 2); }
    ctx.textBaseline = 'alphabetic';
    // Drawing labels (fib / fan levels, measure, reward / risk, price and range texts; round 6 review: drawn bare, they read as
    // under the candles they crossed): in this final pass over the candles and overlays, each on a chip of the chart colour,
    // where the drawing puts them (left-aligned, alphabetic baseline) — never moved or left out, they are the user's own.
    for (const l of dl) {
      ctx.font = l.font; const w = ctx.measureText(l.text).width, fs = l.size;
      ctx.fillStyle = bg; ctx.fillRect(l.x - 2, l.y - fs, w + 4, fs + 3); ctx.fillStyle = l.color; ctx.fillText(l.text, l.x, l.y);
    }
    if (dl.length) this.canvas.dataset.drawingLabels = JSON.stringify(dl.map(l => [l.text, Math.round(l.x), Math.round(l.y)])); // inspection hook (tests)
    // Glyphs last: over the candles, every overlay and the labels; each first outlined in the chart colour (GLYPH_HALO) so a ▲ on
    // a candle body of its own colour still reads — and over a candle body on a plate of the chart colour (round 4: a ▼ on a
    // down candle read as an outline only).
    // Every plate first, then the glyphs (round 7 review: a ▼'s plate drawn after a ▲ at a close price hid it), so no plate lies
    // over another glyph.
    const halo = rgba(t.chartBg, GLYPH_HALO_ALPHA), plate = rgba(t.chartBg, GLYPH_PLATE_ALPHA);
    for (const g of gl) if (g.plate) { ctx.fillStyle = plate; ctx.fillRect(g.box.x - 2, g.box.y - 2, g.box.w + 4, g.box.h + 4); }
    for (const g of gl) {
      ctx.beginPath();
      for (const run of g.runs) { ctx.moveTo(run[0][0], run[0][1]); for (let j = 1; j < run.length; j++) ctx.lineTo(run[j][0], run[j][1]); if (g.shape !== 'cross') ctx.closePath(); }
      ctx.lineJoin = 'round'; ctx.strokeStyle = halo; ctx.lineWidth = g.shape === 'cross' ? 4 : 3; ctx.stroke();
      if (g.shape === 'triangle') { if (g.hollow) { ctx.strokeStyle = g.color; ctx.lineWidth = 1; ctx.stroke(); } else { ctx.fillStyle = g.color; ctx.fill(); } }
      else { ctx.strokeStyle = g.color; ctx.lineWidth = g.shape === 'cross' ? 2 : 1.6; ctx.setLineDash(g.hollow ? [2, 2] : []); ctx.stroke(); ctx.setLineDash([]); } // ◇ / ✕ are line glyphs (dashed while provisional)
      ctx.lineJoin = 'miter';
    }
  }
  /** Marks a pane study returns (`_marks` with `value` in the pane's units, e.g. divergence ends): drawn on its scale. */
  private drawLibPaneMarks(st: StudyConfig, v: any, r: Rect, a: number, b: number, yOf: (x: number) => number) {
    const ctx = this.ctx, t = theme(), marks = v.values._paneMarks as any[] | undefined; if (!marks) return;
    for (const m of marks) {
      if (m.known >= this.bars.length || m.index < a || m.index > b || m.value == null) continue;
      const x = this.x(m.index), y = yOf(m.value), c = m.kind === 'bear' ? t.candleDown : t.candleUp;
      if (m.fromIndex != null && m.fromValue != null) { ctx.strokeStyle = c; ctx.lineWidth = 1.2; ctx.beginPath(); ctx.moveTo(this.x(m.fromIndex), yOf(m.fromValue)); ctx.lineTo(x, y); ctx.stroke(); }
      ctx.fillStyle = c; ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill();
      if (m.label && st.labels !== false) { ctx.font = FONT_SMALL; ctx.textBaseline = 'middle'; ctx.fillText(m.label, x + 5, y); }
    }
    void r;
  }
  /** Dynamic POC (docs/STUDIES.md#dynamic-poc): steps per bar, broken at each new session; developing VAH / VAL optional. */
  private drawDpoc(st: StudyConfig, v: any, a: number, b: number) {
    const t = theme(), key = v.key as (number | null)[], breaks = (i: number) => i > a && key[i] !== key[i - 1];
    const ps = outputStyle(st, 'poc', { color: st.settings.color || t.studyC, width: 1.6 }), hs = outputStyle(st, 'vah', { color: ps.color, width: 1, dash: [4, 3] }), ls = outputStyle(st, 'val', { color: ps.color, width: 1, dash: [4, 3] });
    const step = (vals: (number | null)[], s: typeof ps) => {
      const ctx = this.ctx, half = this.view.spacing / 2; ctx.strokeStyle = s.color; ctx.lineWidth = s.width; ctx.setLineDash(s.dash); ctx.beginPath(); let prev: number | null = null;
      for (let i = a; i <= b; i++) { const x = vals[i]; if (x == null) { prev = null; continue; } const y = this.y(x), px = this.x(i); if (prev == null || breaks(i)) ctx.moveTo(px - half, y); else ctx.lineTo(px - half, y); ctx.lineTo(px + half, y); prev = x; }
      ctx.stroke(); ctx.setLineDash([]);
    };
    if (ps.show) { step(v.poc, ps); if (st.labels !== false) this.valueLabel(v.poc, a, b, ps.color, st.name?.trim() || 'dPOC'); }
    if (v.vah && hs.show) { step(v.vah, hs); if (st.labels !== false) this.valueLabel(v.vah, a, b, hs.color, 'dVAH'); }
    if (v.val && ls.show) { step(v.val, ls); if (st.labels !== false) this.valueLabel(v.val, a, b, ls.color, 'dVAL'); }
    let k = b; while (k > 0 && v.poc[k] == null) k--;
    this.canvas.dataset['dpoc_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify({ i: k, poc: v.poc[k] ?? null, vah: v.vah?.[k] ?? null, val: v.val?.[k] ?? null }); // inspection hook
  }
  /**
   * Session Marker (docs/STUDIES.md#context-studies): the bars that begin a session (ETH open), the RTH open or close, a
   * trading week or a month, by the exchange calendar (the desk's session table; no holiday calendar). A boundary is drawn
   * before the first bar at or after it; a bar spanning one (a long bar) is marked at the next bar.
   */
  sessionMarks(s: Record<string, any>): { index: number; kind: string; label: string }[] {
    const out: { index: number; kind: string; label: string }[] = [], ex = this.sessKey();
    const dayNo = (date: string) => { const [y, m, d] = date.split('-').map(Number); return Date.UTC(y, m - 1, d) / 864e5; };
    let prevEth: number | null = null, date = '', prevDate = '', win: [number, number] = [0, 0], prevPart = -1;
    this.bars.forEach((b, i) => {
      const eth = this.sessionOf(b.start);
      // The trading date and its RTH window: once per session (the time-zone work is per session, not per bar).
      if (eth !== prevEth) { prevDate = date; date = tradingDate(ex, b.start / 1000); win = rthWindow(ex, b.start / 1000).map(x => x * 1000) as [number, number]; }
      const part = b.start < win[0] ? 0 : b.start < win[1] ? 1 : 2; // before, inside, after the regular hours
      if (i > 0) {
        if (eth !== prevEth) {
          const label = s.label === 'none' ? '' : s.label === 'weekday' ? ['Thu', 'Fri', 'Sat', 'Sun', 'Mon', 'Tue', 'Wed'][((dayNo(date) % 7) + 7) % 7] : date;
          if (s.month && date.slice(0, 7) !== prevDate.slice(0, 7)) out.push({ index: i, kind: 'month', label: date.slice(0, 7) });
          else if (s.week && Math.floor((dayNo(date) - 4) / 7) !== Math.floor((dayNo(prevDate) - 4) / 7)) out.push({ index: i, kind: 'week', label: 'week ' + date });
          else if (s.eth) out.push({ index: i, kind: 'eth', label });
        }
        if (part !== prevPart && eth === prevEth && part > 0) { const k = part === 1 ? 'rthOpen' : 'rthClose'; if (s[k]) out.push({ index: i, kind: k, label: part === 1 ? 'RTH' : 'RTH close' }); }
      }
      prevEth = eth; prevPart = part;
    });
    return out;
  }
  private drawSessionMarks(st: StudyConfig, v: { index: number; kind: string; label: string }[], a: number, b: number) {
    const ctx = this.ctx, t = theme(), color = st.settings.color || t.textDim, H = this.layout.plot.h, half = this.view.spacing / 2;
    ctx.font = FONT_SMALL; ctx.textBaseline = 'top';
    for (const m of v) {
      if (m.index < a || m.index > b + 1) continue;
      const x = Math.round(this.x(m.index) - half) + 0.5, strong = m.kind === 'month' || m.kind === 'week';
      ctx.strokeStyle = rgba(color, strong ? 0.9 : m.kind === 'eth' ? 0.7 : 0.5); ctx.lineWidth = strong ? 1.5 : 1; ctx.setLineDash(dashPattern(Number(st.settings.dash), [4, 3]));
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, H); ctx.stroke();
      if (m.label && st.labels !== false) { ctx.fillStyle = color; ctx.fillText(m.label, x + 3, 14); }
    }
    ctx.setLineDash([]); ctx.textBaseline = 'alphabetic';
    this.canvas.dataset['sessmark_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify(v.map(m => [m.index, m.kind])); // inspection hook
  }
  /** Per-instance resumable state the chart keeps (tests: removal drops it, docs/STUDIES.md#instances). */
  instanceStateIds() { return { vwap: [...this.vwapCaches.keys()], deepDelta: [...this.ddCaches.keys()], levels: [...this.levelCaches.keys()] }; }
  /**
   * The price marks and zones the chart's library studies computed (read-only; the acceptance hook's studyMarks reads them
   * for the browser checks — e.g. TD Pace's acceleration / slowdown / exhaustion marks): per enabled study, each mark's bar
   * index and start, kind, glyph drawn on the bar (triangle / diamond / cross), price tick, confirmed flag and label.
   */
  studyMarks(): { id: string; type: string; marks: { index: number; start: number | null; kind: string; glyph: string; tick: number | null; confirmed: boolean; label: string }[]; zones: number }[] {
    const vals = this.studyValues(), out: { id: string; type: string; marks: any[]; zones: number }[] = [];
    for (const st of this.config.studies) {
      const v = st.enabled ? vals[st.id] : null, marks = v?.values?._marks, zones = v?.values?._zones;
      if (!Array.isArray(marks) && !Array.isArray(zones)) continue;
      out.push({ id: st.id, type: st.type, zones: Array.isArray(zones) ? zones.length : 0, marks: (Array.isArray(marks) ? marks : []).map((m: any) => ({ index: m.index, start: this.bars[m.index]?.start ?? null, kind: String(m.kind ?? ''), glyph: markShape(m), tick: m.tick ?? null, confirmed: m.confirmed !== false, label: String(m.label ?? '') })) });
    }
    return out;
  }
  /** A right-edge value label: the name and the latest visible value (price units). Returns the text drawn, or null. */
  /**
   * A line's value label at the plot's right edge: its name and latest visible value. Queued (valueLabels) and placed with the
   * frame's mark labels (drawMarkLabels): just above its line, never struck through by it (round 4: "Strongest confluence"),
   * on a background; labels of several lines at one price are merged into one ("Session high · ONH 7887.00", Important Levels)
   * and nearby ones stacked. Returns the label's own text (inspection).
   */
  private valueLabel(values: (number | null)[], a: number, b: number, color: string, name: string, at?: number): string | null {
    let last = null as number | null;
    if (at != null) last = at >= a && at <= b ? values[at] ?? null : null; // the value at that bar only (none there: no label)
    else for (let i = b; i >= a && last == null; i--) last = values[i] ?? null;
    if (last == null || !this.store) return null;
    const inst = this.store.inst, text = name + ' ' + (last * inst.tickSize).toFixed(inst.priceDecimals ?? 2);
    this.valueLabels.push({ name, tick: last, color });
    return text;
  }
  /** The frame's value labels as pending labels of the label space: one per price (names joined), above its line (else below). */
  private queueValueLabels() {
    const inst = this.store?.inst; if (!inst || !this.valueLabels.length) return;
    const ctx = this.ctx, W = this.layout.plot.w, H = this.layout.plot.h, LH = 11, groups = new Map<string, { names: string[]; tick: number; color: string }>();
    for (const v of this.valueLabels) { const k = v.tick.toFixed(6), g = groups.get(k); if (g) { if (!g.names.includes(v.name)) g.names.push(v.name); } else groups.set(k, { names: [v.name], tick: v.tick, color: v.color }); }
    ctx.font = FONT_SMALL;
    for (const g of groups.values()) {
      const y = this.y(g.tick); if (y < 0 || y > H) continue; // off the price axis: no label
      const text = g.names.join(' · ') + ' ' + (g.tick * inst.tickSize).toFixed(inst.priceDecimals ?? 2), w = ctx.measureText(text).width, x = fitLabelX(W - w - 4, w, W);
      this.markLabels.pending.push({ text, x, y: y - 1 - LH, w, h: LH, dir: -1, color: g.color, owner: '_values', prio: LABEL_PRIO.value, alts: [{ x, y: y + 1, dir: 1 }], anchor: { x, y: y - 0.5, w, h: 1 }, max: 3 });
    }
    this.valueLabels = [];
  }
  private stepLine(values: (number | null)[], a: number, b: number, color: string, width = 1, dash: number[] = [6, 3]) {
    const ctx = this.ctx, half = this.view.spacing / 2; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath();
    for (let i = a; i <= b; i++) { const v = values[i]; if (v == null) continue; const y = this.y(v); ctx.moveTo(this.x(i) - half, y); ctx.lineTo(this.x(i) + half, y); }
    ctx.stroke(); ctx.setLineDash([]);
  }
  private line(values: (number | null)[], a: number, b: number, color: string, width: number, dash: number[] = [], breakAt?: (i: number) => boolean) {
    const ctx = this.ctx; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.setLineDash(dash); ctx.beginPath(); let started = false;
    for (let i = a; i <= b; i++) { const v = values[i]; if (v == null) { started = false; continue; } if (breakAt?.(i)) started = false; const p = [this.x(i), this.y(v)] as const; if (!started) { ctx.moveTo(...p); started = true; } else ctx.lineTo(...p); }
    ctx.stroke(); ctx.setLineDash([]);
  }
  /**
   * The price axis's tags and countdown as drawn this frame (y: drawn centre; h: height): the crosshair's and a linked
   * crosshair's price labels are stacked with them on the overlay (stackAxisOverlay; round 7).
   */
  private axisItems: { kind: 'last' | 'bid' | 'ask' | 'countdown'; y: number; h: number; text: string; bg: string; fg: string }[] = [];
  private drawLastPrice() {
    const last = this.store?.last; if (last == null) return; const ctx = this.ctx, t = theme(), y = Math.round(this.y(last)) + 0.5;
    ctx.strokeStyle = rgba(t.lastPrice, 0.55); ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(this.layout.plot.w, y); ctx.stroke(); ctx.setLineDash([]);
  }
  private drawPriceAxis() {
    const ctx = this.ctx, t = theme(), L = this.layout, inst = this.store!.inst, step = this.priceStep();
    ctx.fillStyle = t.chartBg; ctx.fillRect(L.axis.x, 0, L.axis.w, L.plot.h);
    ctx.font = FONT; ctx.fillStyle = t.axisText; ctx.textBaseline = 'middle'; ctx.textAlign = 'left';
    // Tags (last price, bid / ask) and the newest bar's countdown first worked out, so no grid price is printed under them and
    // the countdown sits below the last-price tag and any bid / ask tag next to it (above them near the plot's bottom; round 4
    // review: the countdown overprinted the price label under the last-price tag).
    const last = this.store!.last, bbo = this.store!.bbo, inPlot = (y: number) => y >= 0 && y <= L.plot.h;
    const tags: { tick: number; y: number; at: number; bg: string; fg: string; side: -1 | 0 | 1 }[] = [];
    if (bbo.bid != null && this.view.tickPx >= 6) tags.push({ tick: bbo.bid, y: this.y(bbo.bid), at: this.y(bbo.bid), bg: rgba(t.domBid, 0.25), fg: t.text, side: 1 });
    if (bbo.ask != null && this.view.tickPx >= 6) tags.push({ tick: bbo.ask, y: this.y(bbo.ask), at: this.y(bbo.ask), bg: rgba(t.domAsk, 0.25), fg: t.text, side: -1 });
    if (last != null) { const bar = this.bars[this.bars.length - 1]; tags.push({ tick: last, y: this.y(last), at: this.y(last), bg: bar && bar.close < bar.open ? t.candleDown : t.candleUp, fg: '#000', side: 0 }); }
    // Stacked (round 6 review: an ask one tick from the last price was hidden under the last-price tag): the last-price tag stays
    // at its price; a bid / ask tag that would overlap a tag already placed moves away from it — the ask up, the bid down — by
    // whole tag heights, with a notch at its own price on the axis edge.
    { const placed: number[] = []; for (const g of [...tags].sort((p, q) => Math.abs(p.side) - Math.abs(q.side) || Math.abs(p.at - (last != null ? this.y(last) : p.at)) - Math.abs(q.at - (last != null ? this.y(last) : q.at)))) {
      if (g.side) for (let k = 0; k < 4 && placed.some(y => Math.abs(y - g.y) < 16); k++) { const hit = placed.filter(y => Math.abs(y - g.y) < 16); g.y = g.side < 0 ? Math.min(...hit) - 16 : Math.max(...hit) + 16; }
      placed.push(g.y);
    } }
    const n = this.bars.length - 1, ex = this.sessKey(), forming = last != null && n >= 0 && barState(this.config.spec, this.bars, n, this.clock(), ex) === 'forming';
    let cd: { text: string; y: number } | null = null;
    if (forming) {
      const text = progressText(this.config.spec, this.bars[n], this.clock(), ex, tk => formatTick(inst, tk), this.builder.state()), ly = this.y(last!);
      this.canvas.dataset.progress = text; // inspection hook
      // Below: under the last-price tag and every tag touching the space under it; above (mirrored) when that runs off the plot.
      let below = ly + 8; for (let moved = true; moved;) { moved = false; for (const g of tags) if (g.y - 8 < below + 15 && g.y + 8 > below) { below = g.y + 8; moved = true; } }
      let above = ly - 8; for (let moved = true; moved;) { moved = false; for (const g of tags) if (g.y + 8 > above - 15 && g.y - 8 < above) { above = g.y - 8; moved = true; } }
      const y = below + 8 <= L.plot.h - 8 ? below + 8 : above - 8;
      if (y > 8 && y < L.plot.h - 8) cd = { text, y };
    } else this.canvas.dataset.progress = '';
    const taken = [...tags.filter(g => inPlot(g.y)).map(g => [g.y - 8, g.y + 8]), ...(cd ? [[cd.y - 7, cd.y + 7]] : [])];
    for (let k = Math.floor(this.view.top / step) * step; this.y(k) < L.plot.h; k -= step) { const y = this.y(k); if (y > 6 && !taken.some(([p, q]) => y + 6 > p && y - 6 < q)) ctx.fillText(formatTick(inst, k), L.axis.x + 6, y); }
    for (const g of tags) {
      if (!inPlot(g.y)) continue;
      ctx.fillStyle = g.bg; ctx.fillRect(L.axis.x + 1, g.y - 8, L.axis.w - 2, 16); ctx.fillStyle = g.fg; ctx.fillText(formatTick(inst, g.tick), L.axis.x + 6, g.y);
      if (Math.abs(g.y - g.at) >= 1 && inPlot(g.at)) { ctx.fillStyle = g.side < 0 ? t.domAsk : t.domBid; ctx.fillRect(L.axis.x, Math.round(g.at) - 1, 4, 2); } // notch at its own price
    }
    this.axisItems = tags.filter(g => inPlot(g.y)).map(g => ({ kind: g.side === 0 ? 'last' as const : g.side < 0 ? 'ask' as const : 'bid' as const, y: g.y, h: 16, text: formatTick(inst, g.tick), bg: g.bg, fg: g.fg }));
    if (cd) this.axisItems.push({ kind: 'countdown', y: cd.y, h: 14, text: cd.text, bg: t.chartBg, fg: t.axisText });
    if (cd) { ctx.font = FONT_SMALL; ctx.fillStyle = t.chartBg; ctx.fillRect(L.axis.x + 1, cd.y - 7, L.axis.w - 2, 14); ctx.fillStyle = t.axisText; ctx.fillText(cd.text, L.axis.x + 4, cd.y); }
    this.canvas.dataset.axisTags = JSON.stringify({ tags: tags.filter(g => inPlot(g.y)).map(g => g.y), at: tags.filter(g => inPlot(g.y)).map(g => g.at), countdown: cd?.y ?? null }); // inspection hook (tests): drawn y and price y of each tag
    ctx.textBaseline = 'alphabetic';
  }
  private timeTicks(a: number, b: number): [number, string][] {
    const out: [number, string][] = []; if (!this.bars.length || a > b) return out;
    const steps = [1, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 14400, 21600, 43200, 86400, 172800, 604800, 1209600, 2592000, 7776000, 31536000];
    const span = (this.timeForX(this.layout.plot.w) - this.timeForX(0)) / 1e6, perPx = span / this.layout.plot.w;
    const step = steps.find(s => s / perPx >= 80) || 31536000;
    let prevBucket = -1;
    for (let i = a; i <= b; i++) {
      const tsec = this.bars[i].start / 1e6, local = this.clockSeconds(tsec), bucket = Math.floor(local / step);
      if (bucket !== prevBucket && prevBucket !== -1) out.push([this.x(i) - this.view.spacing / 2, this.timeLabel(this.bars[i].start, step)]);
      prevBucket = bucket;
    }
    return out;
  }
  /**
   * Exchange wall-clock seconds of a time (s): the whole second's wall clock in the exchange zone, read as UTC. The zone's
   * offset is kept per UTC minute (zone offsets change on whole minutes): the second plus that minute's offset is the same
   * value as reading the second's own wall clock (an Intl conversion per call, per visible bar for the time axis).
   */
  private clockMemo = new Map<number, number>(); private clockMemoKey = '';
  private clockSeconds(tsec: number) {
    if (this.config.timeZone === 'UTC') return tsec;
    if (this.config.timeZone === 'local') return tsec - new Date(tsec * 1000).getTimezoneOffset() * 60;
    const key = this.sessKeyNow(); if (key !== this.clockMemoKey) { this.clockMemoKey = key; this.clockMemo.clear(); }
    const ms = Math.trunc(tsec * 1000); // as new Date(tsec * 1000)
    if (!(ms >= 0)) { const p = exchangeClock(key, tsec * 1000); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000; }
    const sec = Math.floor(ms / 1000), minute = Math.floor(sec / 60);
    let off = this.clockMemo.get(minute);
    if (off === undefined) {
      const p = exchangeClock(key, minute * 60000); off = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000 - minute * 60;
      if (this.clockMemo.size > 100000) this.clockMemo.clear(); this.clockMemo.set(minute, off);
    }
    return sec + off;
  }
  timeLabel(us: number, step = 60) {
    const sec = this.clockSeconds(us / 1e6), d = new Date(sec * 1000);
    const hh = String(d.getUTCHours()).padStart(2, '0'), mm = String(d.getUTCMinutes()).padStart(2, '0'), ss = String(d.getUTCSeconds()).padStart(2, '0');
    if (step >= 2592000) return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0');
    if (step >= 86400) return (d.getUTCMonth() + 1) + '/' + d.getUTCDate();
    if (step < 60) return hh + ':' + mm + ':' + ss;
    return d.getUTCHours() === 0 && d.getUTCMinutes() === 0 ? (d.getUTCMonth() + 1) + '/' + d.getUTCDate() : hh + ':' + mm;
  }
  private drawTimeAxis(a: number, b: number) {
    const ctx = this.ctx, t = theme(), L = this.layout;
    ctx.fillStyle = t.chartBg; ctx.fillRect(0, L.time.y, L.width, L.time.h);
    ctx.font = FONT; ctx.fillStyle = t.axisText; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    // The bottom-right caption ("1m · CME time") in full: at the plot's right edge + 4 when it fits the axis column, else ending
    // 2 px inside the column's right edge and reaching left under the plot (round 7 review: "1m · CME tim" lost its last letter
    // at the canvas edge). A time label that would reach it (within 2 px) is left out (round 6: "11:49" overprinted it).
    ctx.font = FONT_SMALL; const caption = specLabel(this.config.spec) + ' · ' + (this.config.timeZone === 'exchange' ? this.store!.inst.exchange + ' time' : this.config.timeZone);
    const capW = ctx.measureText(caption).width, capX = Math.min(L.plot.w + 4, L.plot.w + AXIS_W - 2 - capW);
    ctx.font = FONT; const shown: string[] = [];
    for (const [x, label] of this.timeTicks(a, b)) { if (x + ctx.measureText(label).width / 2 > Math.min(L.plot.w + 2, capX - 2)) continue; ctx.fillText(label, x, L.time.y + L.time.h / 2); shown.push(label); }
    this.canvas.dataset.timeLabels = shown.join('|'); // inspection hook (tests)
    ctx.textAlign = 'left'; ctx.fillStyle = t.textDim; ctx.font = FONT_SMALL;
    ctx.fillText(caption, capX, L.time.y + L.time.h / 2);
    this.canvas.dataset.timeCaption = JSON.stringify([caption, capX, capW]); // inspection hook (tests)
    ctx.textBaseline = 'alphabetic';
  }
  /** A lower pane's axis column, cleared before its value labels: scrolled back, the bar right of the plot's edge
   *  (visibleRange keeps one beyond it) would otherwise paint into it — the same rule as the statistics grid. */
  private clearPaneAxis(r: Rect) { this.ctx.fillStyle = theme().chartBg; this.ctx.fillRect(r.x + r.w + 1, r.y + 1, AXIS_W - 1, r.h - 1); }
  private drawPane(r: Rect, study: string, a: number, b: number, settings?: Record<string, any>) {
    const ctx = this.ctx, t = theme(); ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w + AXIS_W, r.h); ctx.clip();
    ctx.fillStyle = t.chartBg; ctx.fillRect(r.x, r.y, r.w + AXIS_W, r.h);
    if (study.startsWith('study:')) {
      const st = this.config.studies.find(x => x.id === study.slice(6));
      if (st?.type === 'deepdelta') { this.drawDeepDeltaPane(r, st, a, b); this.clearPaneAxis(r); } else this.drawLibPane(r, study.slice(6), a, b);
      ctx.restore(); ctx.textBaseline = 'alphabetic'; return;
    }
    if (study.startsWith('opt:')) { this.drawOptionPane(r, study, a, b); this.clearPaneAxis(r); ctx.restore(); ctx.textBaseline = 'alphabetic'; return; }
    let values: number[] = [], colors: string[] = [], line: ({ open: number; close: number; high: number; low: number } | null)[] | null = null;
    if (study === 'cvd') { const all = cvd(this.bars, this.segmentOf); const part = all.slice(a, b + 1); line = part; values = part.flatMap(c => c ? [c.high, c.low] : []); } // null = unknown (history without aggressor sides): not drawn
    else if (study === 'cvdh') { // cumulative delta at each bar's close as a histogram from zero; same reset and unknowns as the candles (docs/STUDIES.md#variants)
      const all = cvd(this.bars, this.segmentOf).slice(a, b + 1); values = all.map(c => c ? c.close : 0); colors = all.map(c => c == null ? 'transparent' : c.close >= 0 ? rgba(t.candleUp, 0.75) : rgba(t.candleDown, 0.75));
      this.canvas.dataset.cvdh = all.map(c => c == null ? '' : String(c.close)).join('|'); // inspection hook
    }
    else if (study === 'speed' || study === 'spread') { // smoothing and gap handling: docs/HEATMAP.md#smoothing (gap bars drawn empty, smoothing restarts after them)
      const raw = this.heatSmoothed(a, b, study === 'speed' ? 'e' : 's'); values = raw.map(v => v ?? 0);
      if (study === 'spread') this.canvas.dataset.spreadBars = String(raw.filter(v => v != null).length); /* inspection hook */
      this.canvas.dataset[study + 'Series'] = raw.map(v => v == null ? '' : String(Math.round(v * 100) / 100)).join('|');
      const top = Math.max(1, ...values); colors = raw.map(v => v == null ? 'transparent' : study === 'speed' ? rgba(t.signalSweep, 0.25 + 0.7 * v / top) : rgba(t.studyA, 0.3 + 0.6 * Math.min(1, v / top)));
    }
    else if (study === 'liqflow') { const f = this.liquidityFlow(a, b); values = f.values; colors = f.colors; line = null; }
    else if (study === 'volume') { this.drawVolumePane(r, a, b, settings); ctx.restore(); ctx.textBaseline = 'alphabetic'; return; }
    else for (let i = a; i <= b; i++) {
      const bar = this.bars[i];
      const v = study === 'volume' ? bar.volume : study === 'delta' ? bar.delta : study === 'trades' ? bar.trades : bar.volume ? bar.delta / bar.volume * 100 : 0;
      values.push(v); colors.push(study === 'volume' ? (bar.delta >= 0 ? rgba(t.candleUp, 0.55) : rgba(t.candleDown, 0.6)) : v >= 0 ? t.candleUp : t.candleDown);
    }
    const max = Math.max(1e-9, ...values.map(Math.abs)), min = Math.min(0, ...values), top = Math.max(0, ...values);
    const span = (top - min) || 1, yOf = (v: number) => r.y + 4 + (top - v) / span * (r.h - 8);
    if (line) {
      line.forEach((c, k) => { if (!c) return; const i = a + k, x = this.x(i), up = c.close >= c.open; ctx.fillStyle = up ? t.candleUp : t.candleDown;
        ctx.fillRect(Math.round(x) - 0.5, yOf(c.high), 1, yOf(c.low) - yOf(c.high));
        const bw = Math.max(1, this.view.spacing * 0.6); ctx.fillRect(Math.round(x - bw / 2), Math.min(yOf(c.open), yOf(c.close)), bw, Math.max(1, Math.abs(yOf(c.close) - yOf(c.open)))); });
    } else {
      const zero = yOf(0), bw = Math.max(1, this.view.spacing * 0.72);
      values.forEach((v, k) => { ctx.fillStyle = colors[k]; const y = yOf(v); ctx.fillRect(Math.round(this.x(a + k) - bw / 2), Math.min(y, zero), bw, Math.max(1, Math.abs(zero - y))); });
    }
    ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.textBaseline = 'top'; ctx.fillText(PANE_LABELS[study] || study, 4, r.y + 3);
    this.clearPaneAxis(r); ctx.textBaseline = 'middle'; ctx.fillStyle = t.axisText; ctx.fillText(formatVolume(Math.round(top)), r.w + 6, r.y + 8); if (min < 0) ctx.fillText(formatVolume(Math.round(min)), r.w + 6, r.y + r.h - 8);
    void max; ctx.restore(); ctx.textBaseline = 'alphabetic';
  }
  /**
   * Volume pane (DEFINITIONS #volume-study; core/volumestudy.mjs): V per bar in the instrument's units (auction prints left
   * out when the chart excludes them: the footprint bars), coloured by delta (default), stacked buy / sell / no side, by bar
   * direction or plain; no-side volume included or not; an optional simple average. Unknown values are not drawn.
   */
  /**
   * The Volume pane's source of bar totals on a market whose prints carry no size (the tape has prints and its total size is
   * 0: Schwab's last-price prints): the source's one-minute bar volumes (none yet: an empty map), the bar size in seconds
   * when whole minutes below a day can build it (else null: tick precision, seconds, tick / range / Renko bars, day / week /
   * month), and the first loaded print. null on every market with trade sizes.
   */
  private minuteVolumeMode(): { minutes: Map<number, number>; seconds: number | null; cutUs: number } | null {
    const s = this.store; if (!s || !s.tape.length || s.tape.volume !== 0) return null;
    const sp = this.config.spec, ok = sp.kind === 'time' && sp.seconds >= 60 && sp.seconds % 60 === 0 && sp.seconds < 86400 && this.config.historyPrecision !== 'tick';
    return { minutes: s.minuteVolume, seconds: ok ? (sp as { seconds: number }).seconds : null, cutUs: this.tapeStartUs() };
  }
  private drawVolumePane(r: Rect, a: number, b: number, settings?: Record<string, any>) {
    // A source without individual trades (Schwab): the tape's prints have no size, so the bars' totals come from the source's
    // one-minute bar volumes where the bar size is whole minutes; otherwise the tape bars' volume is unknown (not drawn as 0).
    const mv = this.minuteVolumeMode(), bars = mv ? minuteVolumeBars(this.fpBars(), mv.minutes, mv) : this.fpBars();
    const ctx = this.ctx, t = theme(), v = volumeSeries(bars, settings), set = v.settings;
    let top = 1; for (let i = a; i <= b; i++) { const x = v.value[i]; if (x != null && x > top) top = x; const m = v.avg[i]; if (m != null && m > top) top = m; }
    const yOf = (x: number) => r.y + 4 + (top - x) / top * (r.h - 8), zero = yOf(0), bw = Math.max(1, this.view.spacing * 0.72);
    for (let i = a; i <= b; i++) {
      const x = v.value[i]; if (x == null || i >= bars.length) continue;
      const x0 = Math.round(this.x(i) - bw / 2), p = v.parts[i], c = v.colour[i];
      if (c === 'stack' && !p.unknown) { // sell at the bottom, then buy, then no side (included only)
        let y = zero; for (const [q, col] of [[p.sell!, rgba(t.candleDown, 0.7)], [p.buy!, rgba(t.candleUp, 0.6)], [set.noSide === 'exclude' ? 0 : p.none!, rgba(t.unknown, 0.6)]] as [number, string][]) {
          if (!q) continue; const h = zero - yOf(q); ctx.fillStyle = col; ctx.fillRect(x0, y - h, bw, Math.max(1, h)); y -= h; }
        continue;
      }
      ctx.fillStyle = c === 'up' ? rgba(t.candleUp, 0.55) : c === 'down' ? rgba(t.candleDown, 0.6) : rgba(p.unknown ? t.unknown : t.textDim, 0.55);
      const y = yOf(x); ctx.fillRect(x0, Math.min(y, zero), bw, Math.max(1, Math.abs(zero - y)));
    }
    if (set.average > 0) { ctx.strokeStyle = t.studyA; ctx.lineWidth = 1.2; ctx.beginPath(); let on = false;
      for (let i = a; i <= b; i++) { const m = v.avg[i]; if (m == null) { on = false; continue; } const X = this.x(i), Y = yOf(m); if (on) ctx.lineTo(X, Y); else ctx.moveTo(X, Y); on = true; }
      ctx.stroke(); }
    const unit = String((this.store?.inst as any)?.type || '').toLowerCase().includes('stock') || (this.store?.inst as any)?.exchange === 'US' ? 'shares' : 'contracts';
    const mvNote = !mv ? '' : !mv.minutes.size ? ' · this source sends no trade sizes and has sent no minute-bar volume: nothing to draw for the bars built from its prices'
      : mv.seconds == null ? ' · this source sends volume per whole minute only: no volume for the bars it has not sent as history at this bar size'
      : set.noSide === 'exclude' ? ' · this source sends bar totals only (buy / sell unknown): turn "no-side left out" off to see them' : ' · bar totals from the source\'s minute bars (buy / sell unknown)';
    const label = 'Volume (' + unit + ')' + (set.noSide === 'exclude' ? ' · no-side left out' : '') + (set.average > 0 ? ' · avg ' + set.average : '') + (this.auctionsOut() ? ' · auction prints out' : '') + mvNote;
    ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.textBaseline = 'top'; ctx.fillText(label, 4, r.y + 3);
    this.canvas.dataset.volumePane = JSON.stringify({ settings: set, unit, values: v.value.slice(a, b + 1), avg: v.avg.slice(a, b + 1), ...(mv ? { minuteBars: mv.seconds != null, label } : {}) }); // inspection hook
    this.clearPaneAxis(r); ctx.textBaseline = 'middle'; ctx.fillStyle = t.axisText; ctx.fillText(formatVolume(Math.round(top)), r.w + 6, r.y + 8);
  }
  /**
   * Option panes (F14.07 / E32 / E33; docs/OPTIONS.md §15) from the gamma result's series: Call/Put Volume (calls up, puts
   * down), Call/Put OI (two lines), Summary (net ÷ gross classic GEX with the regime band) and Summary GEX history (net $ per 1 %).
   * Licensed rows (Option Delta, classified Summary GEX) draw a notice only. Bars without a sample stay empty.
   */
  private drawOptionPane(r: Rect, study: string, a: number, b: number) {
    const ctx = this.ctx, t = theme(), def = OPTION_PANES[study], g: any = this.host.gex?.();
    ctx.font = FONT_SMALL; ctx.textBaseline = 'top';
    const head = (def?.label ?? study) + (g?.label ? ' · ' + g.label : '') + (g?.delayed === true ? ' · DELAYED' : '');
    if (!def || def.licensed) { ctx.fillStyle = t.textDim; ctx.fillText((def?.label ?? study) + ' — ' + LICENSED_PANE_NOTE, 4, r.y + 3); return; }
    // Call/Put Volume: the live Schwab option subset's per-minute flow when the gamma result has it, else chain-sample increments (options-chart.ts).
    // Earlier days in view (live and replay charts): the server's capture-based series of those days (host.optionHistory →
    // gex-series), joined before the current series and capped at the data clock (options-chart.ts joinOptionSeries). Not for
    // the live near-ATM subset (another population than the chain samples).
    const clockMs = this.clock() / 1000, past = this.bars.length ? this.host.optionHistory?.(this.bars[0].start / 1000) ?? null : null;
    const vs0 = study === 'opt:volume' ? optionVolumeSource(g) : { series: g?.series ?? null, source: g?.series ? 'chain' as const : 'none' as const, note: '', from: null, symbols: null };
    const vs = vs0.source === 'live' ? vs0 : { ...vs0, series: joinOptionSeries(past?.series, vs0.series, clockMs), source: vs0.series || past?.series?.rows?.length ? 'chain' as const : 'none' as const };
    if (!vs.series) { ctx.fillStyle = t.warn; ctx.fillText(def.label + ' — unavailable: ' + (!g ? 'needs a gamma source with chain samples (turn on gamma levels)' : 'no chain samples (option series come only from TradeDesk\'s own chain captures)') + (g?.reason ? ' · ' + g.reason : '') + (past?.note ? ' · ' + past.note : ''), 4, r.y + 3); return; }
    const v = optionPaneValues(vs.series, this.bars, study), key = study.replace(/[^a-z]/g, '_');
    const nums: number[] = [0];
    for (let i = a; i <= b; i++) { const x = v.a[i], y = v.b[i]; if (x != null) nums.push(x); if (y != null) nums.push(study === 'opt:volume' ? -y : y); }
    if (study === 'opt:summary') nums.push(1, -1);
    let lo = Math.min(...nums), hi = Math.max(...nums); if (hi === lo) { hi += 1; lo -= 1; }
    const top = r.y + 16, yOf = (x: number) => top + (hi - x) / (hi - lo) * (r.h - 20), zero = yOf(0), bw = Math.max(1, this.view.spacing * 0.6);
    ctx.strokeStyle = rgba(t.textDim, 0.5); ctx.beginPath(); ctx.moveTo(0, Math.round(zero) + 0.5); ctx.lineTo(r.w, Math.round(zero) + 0.5); ctx.stroke();
    if (study === 'opt:volume' || study === 'opt:gex' || study === 'opt:summary') {
      if (study === 'opt:summary') { ctx.setLineDash([3, 3]); ctx.strokeStyle = t.warn; for (const l of [SUMMARY_REGIME_BAND, -SUMMARY_REGIME_BAND]) { const y = Math.round(yOf(l)) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(r.w, y); ctx.stroke(); } ctx.setLineDash([]); }
      for (let i = a; i <= b; i++) {
        const x0 = Math.round(this.x(i) - bw / 2), up = v.a[i], down = study === 'opt:volume' ? v.b[i] : null;
        if (up != null) { const y = yOf(up); ctx.fillStyle = study === 'opt:summary' ? (v.regime[i] === 'positive' ? rgba(t.candleUp, 0.8) : v.regime[i] === 'negative' ? rgba(t.candleDown, 0.8) : rgba(t.textDim, 0.6)) : up >= 0 ? rgba(t.candleUp, 0.75) : rgba(t.candleDown, 0.75); ctx.fillRect(x0, Math.min(y, zero), bw, Math.max(1, Math.abs(zero - y))); }
        if (down != null) { const y = yOf(-down); ctx.fillStyle = rgba(t.candleDown, 0.75); ctx.fillRect(x0, zero, bw, Math.max(1, y - zero)); }
      }
    } else { // opt:oi — call and put OI lines
      for (const [vals, color] of [[v.a, t.candleUp], [v.b, t.candleDown]] as [(number | null)[], string][]) {
        ctx.strokeStyle = color; ctx.lineWidth = 1.3; ctx.beginPath(); let on = false;
        for (let i = a; i <= b; i++) { const x = vals[i]; if (x == null) { on = false; continue; } const px = this.x(i), py = yOf(x); if (on) ctx.lineTo(px, py); else { ctx.moveTo(px, py); on = true; } }
        ctx.stroke();
      }
    }
    let at = -1; for (let i = b; i >= a; i--) if (v.a[i] != null || v.b[i] != null) { at = i; break; }
    const fmt = (x: number | null) => x == null ? '—' : study === 'opt:summary' ? x.toFixed(2) : formatVolume(Math.round(x));
    const latest = at < 0 ? 'no sample in view' : study === 'opt:volume' ? 'calls ' + fmt(v.a[at]) + ' / puts ' + fmt(v.b[at]) : study === 'opt:oi' ? 'call OI ' + fmt(v.a[at]) + ' / put OI ' + fmt(v.b[at]) : study === 'opt:summary' ? fmt(v.a[at]) + ' ' + (v.regime[at] ?? '') : '$' + fmt(v.a[at]) + ' per 1%';
    const srcText = study !== 'opt:volume' ? '' : vs.source === 'live' ? ' · live near-ATM subset (' + (vs.symbols ?? '?') + ' contracts, unsigned, per minute' + (vs.from != null ? ' from ' + this.timeLabel(vs.from * 1000, 60) : '') + ')' : ' · chain samples';
    ctx.fillStyle = t.textDim; ctx.fillText(head + srcText + ' · ' + latest, 4, r.y + 3);
    this.clearPaneAxis(r); ctx.textBaseline = 'middle'; ctx.fillStyle = t.axisText; ctx.fillText(fmt(hi), r.w + 6, r.y + 8); ctx.fillText(fmt(lo), r.w + 6, r.y + r.h - 8); ctx.textBaseline = 'top';
    this.canvas.dataset['opt_' + key] = at < 0 ? '' : JSON.stringify({ i: at, start: this.bars[at].start, a: v.a[at], b: v.b[at], regime: v.regime[at], ...(study === 'opt:volume' ? { source: vs.source } : {}) }); // inspection hook (browser checks)
  }
  /** A study-library study in its own pane: one line per output (histogram for MACD's and Super Trend Difference's bars), reference levels, auto scale. */
  /**
   * Deep Delta pane: per bar, one slim bar per enabled range side by side (never stacked: ranges are
   * independent filters, not parts of a total), its intrabar high/low as a thin shadow, threshold
   * lines, and markers (two-sided push ▲ in the marker colour, opposite ranges ◆) above the bar.
   */
  private drawDeepDeltaPane(r: Rect, st: { id: string; settings: Record<string, any> }, a: number, b: number) {
    const ctx = this.ctx, t = theme(), v: any = this.studyValues()[st.id], s = st.settings;
    ctx.font = FONT_SMALL; ctx.textBaseline = 'top';
    if (!v || v.error) { ctx.fillStyle = t.warn; ctx.fillText(v?.error || 'Deep Delta not available (no market)', 4, r.y + 3); return; }
    const n = v.series.length, colors = [1, 2, 3, 4].map((k, j) => s['r' + k + 'Color'] || [t.studyA, t.studyB, t.vwap, t.studyC][j]); // per-range colours (settings)
    if (!n) { ctx.fillStyle = t.warn; ctx.fillText('Deep Delta: no range is on (settings)', 4, r.y + 3); return; }
    const nums: number[] = [0]; for (const ser of v.series) for (let i = a; i <= b; i++) { const x = ser[i]; if (x) nums.push(x.delta, x.max ?? x.delta, x.min ?? x.delta); }
    if (s.upper > 0) nums.push(s.upper); if (s.lower > 0) nums.push(-s.lower);
    let lo = Math.min(...nums), hi = Math.max(...nums); if (hi === lo) { hi += 1; lo -= 1; }
    const top = r.y + 26, yOf = (x: number) => top + (hi - x) / (hi - lo) * (r.h - 30), zero = yOf(0); // label row, marker row, then the bars
    ctx.strokeStyle = rgba(t.textDim, 0.5); ctx.beginPath(); ctx.moveTo(0, Math.round(zero) + 0.5); ctx.lineTo(r.w, Math.round(zero) + 0.5); ctx.stroke();
    ctx.setLineDash([4, 3]); ctx.strokeStyle = t.warn;
    for (const lv of [s.upper > 0 ? s.upper : null, s.lower > 0 ? -s.lower : null]) if (lv != null) { const y = Math.round(yOf(lv)) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(r.w, y); ctx.stroke(); }
    ctx.setLineDash([]);
    const slot = Math.max(1, this.view.spacing * 0.8 / n);
    for (let i = a; i <= b; i++) {
      const x0 = this.x(i) - this.view.spacing * 0.4;
      v.series.forEach((ser: any[], k: number) => {
        const x = ser[i]; if (!x) return;
        const cx = x0 + slot * (k + 0.5), color = colors[v.ranges[k].index % colors.length];
        if (x.max != null && x.min != null) { ctx.strokeStyle = rgba(color, 0.55); ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(Math.round(cx) + 0.5, yOf(x.max)); ctx.lineTo(Math.round(cx) + 0.5, yOf(x.min)); ctx.stroke(); }
        const y = yOf(x.delta); ctx.fillStyle = rgba(color, x.delta >= 0 ? 0.95 : 0.6); ctx.fillRect(cx - Math.max(1, slot * 0.4), Math.min(y, zero), Math.max(1, slot * 0.8), Math.max(1, Math.abs(zero - y)));
      });
      const m = v.markers[i]; if (!m) continue;
      if (m.twoSided.length) { ctx.fillStyle = t.warn; ctx.fillText('▲', this.x(i) - 4, r.y + 13); }
      if (m.opposite.length) { ctx.fillStyle = t.studyB; ctx.fillText('◆', this.x(i) + 2, r.y + 13); }
    }
    // Label: settings and the latest bar's values per range (unknown-side volume disclosed).
    const k = Math.min(b, this.bars.length - 1), latest = v.series.map((ser: any[]) => ser[k]);
    const lab = (STUDY_DEFS.deepdelta?.describe(s) || 'Deep Delta') + ' · ' + latest.map((x: any, j: number) => 'R' + (v.ranges[j].index + 1) + ' ' + (x ? (x.delta > 0 ? '+' : '') + x.delta + (x.unknown ? ' (?' + x.unknown + ')' : '') : '—')).join('  ');
    ctx.fillStyle = t.textDim; ctx.fillText(lab, 4, r.y + 2);
    this.canvas.dataset['dd_' + st.id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify({ i: k, start: this.bars[k]?.start, last: this.bars[k]?.last, ranges: v.ranges.map((x: any) => x.index), values: latest.map((x: any) => x && [x.delta, x.max, x.min, x.unknown]), markers: v.markers[k] }); // inspection hook (browser checks)
  }
  private drawLibPane(r: Rect, id: string, a: number, b: number) {
    const ctx = this.ctx, t = theme(), st = this.config.studies.find(s => s.id === id);
    let v = st ? this.studyValues()[st.id] : null;
    ctx.font = FONT_SMALL; ctx.textBaseline = 'top';
    if (!st || !v || v.error || !v.values) { ctx.fillStyle = t.warn; ctx.fillText(v?.error || 'study not available', 4, r.y + 3); return; }
    const def = v.def, colors = this.libColors(st), outs = def.outputs.map((o: [string, string]) => o[0]).filter((k: string) => v.values[k] && outputStyle(st, k, { color: '', width: 1 }).show);
    // Price levels and price distances are computed in ticks; a pane shows them in price units.
    // A study of volume or counts keeps their units: only prices and price differences are × tick size.
    const disp = libDisplayValues(st.type, st.settings, Object.fromEntries(outs.map((k: string) => [k, v.values[k]])), this.store?.inst.tickSize || 1, this.config.studies);
    v = { ...v, values: disp.values };
    // Scales (round 4 review): the histogram outputs and the study's guide levels (TD Pace: intensity with its accel / slow
    // lines) have their own scale when the other lines' range is far larger (TD Pace rate and baseline, contracts/s) — the
    // lines then get a second scale over the same pane height (its range on the axis in the first such line's colour), so the
    // histogram is never squeezed into a few pixels. A line whose range fits the histogram scale stays on it (pressure −1 … 1).
    const isHist = (k: string) => k === 'hist' || def.histogram === true || (Array.isArray(def.histogram) && def.histogram.includes(k));
    const rangeOf = (keys: string[], extra: number[] = []) => { let lo = Infinity, hi = -Infinity; for (const x of extra) { lo = Math.min(lo, x); hi = Math.max(hi, x); } for (const k of keys) for (let i = a; i <= b; i++) { const x = v.values[k][i]; if (x != null) { lo = Math.min(lo, x); hi = Math.max(hi, x); } } return lo <= hi ? [lo, hi] as [number, number] : null; };
    const all = rangeOf(outs, def.levels || []);
    if (!all) { ctx.fillStyle = t.textDim; ctx.fillText(def.label + ' — no values yet (warm-up)', 4, r.y + 3); return; }
    const hk = outs.filter(isHist), hr = hk.length && (def.levels?.length || outs.length > hk.length) ? rangeOf(hk, def.levels || []) : null;
    let second: string[] = [], sr: [number, number] | null = null;
    if (hr) {
      const span = Math.max(1e-9, hr[1] - hr[0]), fits = (k: string) => { const q = rangeOf([k]); return !q || (q[0] >= hr[0] - span / 2 && q[1] <= hr[1] + span / 2); };
      const rest = outs.filter((k: string) => !isHist(k) && !fits(k)), rr = rangeOf(rest);
      if (rr && Math.max(rr[1], hr[1]) - Math.min(rr[0], hr[0]) > 3 * span) { second = rest; sr = rr; } // together they would squeeze the histogram to under a third of the pane
    } else {
      // Round 7 review (Confluence Identifier in a pane: its price ≈ 7853 and score / count 0 … 4 on one axis flattened the small
      // values): price levels beside other values get the second scale when one scale would squeeze the others under a third.
      const lv = outs.filter((k: string) => disp.units[k] === 'level'), rest = outs.filter((k: string) => disp.units[k] !== 'level');
      const lr = lv.length && rest.length ? rangeOf(lv) : null, or = lr ? rangeOf(rest, def.levels || []) : null;
      if (lr && or && Math.max(lr[1], or[1]) - Math.min(lr[0], or[0]) > 3 * Math.max(1e-9, or[1] - or[0])) { second = lv; sr = lr; }
    }
    const scaleOf = (q: [number, number]) => { let [lo, hi] = q; if (hi === lo) { hi += 1; lo -= 1; } return { lo, hi, y: (x: number) => r.y + 6 + (hi - x) / (hi - lo) * (r.h - 12) }; };
    const main = scaleOf(sr ? rangeOf(outs.filter((k: string) => !second.includes(k)), def.levels || [])! : all), sub = sr ? scaleOf(sr) : null;
    const { lo, hi } = main, yOf = main.y;
    ctx.strokeStyle = rgba(t.textDim, 0.5); ctx.setLineDash([3, 3]); for (const l of def.levels || []) { const y = Math.round(yOf(l)) + 0.5; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(r.w, y); ctx.stroke(); } ctx.setLineDash([]);
    outs.forEach((k: string, j: number) => {
      const vals = v.values[k] as (number | null)[], os = outputStyle(st, k, { color: colors[def.outputs.findIndex((o: [string, string]) => o[0] === k) % colors.length], width: 1.3 }), yk = sub && second.includes(k) ? sub.y : yOf;
      if (isHist(k)) { const zero = yOf(Math.max(lo, Math.min(hi, 0))), bw = Math.max(1, this.view.spacing * 0.6), styled = !!st.styles?.[k]?.color; for (let i = a; i <= b; i++) { const x = vals[i]; if (x == null) continue; ctx.fillStyle = styled ? rgba(os.color, x >= 0 ? 0.8 : 0.5) : x >= 0 ? rgba(t.candleUp, 0.7) : rgba(t.candleDown, 0.7); const y = yOf(x); ctx.fillRect(Math.round(this.x(i) - bw / 2), Math.min(y, zero), bw, Math.max(1, Math.abs(zero - y))); } return; }
      ctx.strokeStyle = os.color; ctx.lineWidth = os.width; ctx.setLineDash(os.dash); ctx.beginPath(); let on = false;
      for (let i = a; i <= b; i++) { const x = vals[i]; if (x == null) { on = false; continue; } const px = this.x(i), py = yk(x); if (on) ctx.lineTo(px, py); else { ctx.moveTo(px, py); on = true; } }
      ctx.stroke(); ctx.setLineDash([]); void j;
    });
    // Guide levels named at their lines' right end (on a background), on the histogram's scale.
    if (sub) { ctx.textBaseline = 'middle'; for (const l of def.levels || []) { const txt = String(l), w = ctx.measureText(txt).width, y = yOf(l); ctx.fillStyle = rgba(t.chartBg, 0.82); ctx.fillRect(r.w - w - 6, y - 6, w + 4, 12); ctx.fillStyle = t.textDim; ctx.fillText(txt, r.w - w - 4, y); } ctx.textBaseline = 'top'; }
    this.canvas.dataset['paneScale_' + id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify({ main: [lo, hi], second: sub ? { keys: second, range: [sub.lo, sub.hi] } : null }); // inspection hook (tests)
    this.drawLibPaneMarks(st, v, r, a, b, yOf);
    // Name (or the instance's name), settings and the values at one bar (value labels; off: the name only): the keyboard
    // cursor's bar when it is in view, else the newest bar in view at which the study has any value — every output read at
    // that same bar ("—" where it has none), never an older value of one output beside a newer one of another (a Confluence
    // Identifier with no cluster at the newest bar reads "— / — / 0 / —"). Prices in the instrument's decimals, whole counts as integers.
    const at = this.paneStatusBar(outs.map((k: string) => v.values[k] as (number | null)[]), a, b);
    const latest = outs.map((k: string) => at < 0 ? null : v.values[k][at] ?? null);
    const head = st.name?.trim() ? st.name.trim() : def.label + ' ' + Object.values(v.p).join(' ');
    const dec = this.store?.inst.priceDecimals ?? 2, fmt = (x: number | null, k: string) => x == null ? '—' : isPriceUnit(disp.units[k]) ? x.toFixed(dec) : disp.units[k] === 'count' && Number.isInteger(x) ? String(x) : Math.abs(x) >= 1000 ? x.toFixed(0) : x.toFixed(2);
    // Round 6 review: a study with named values (PANE_VALUE_NAMES, TD Pace "I −1.08 · P −0.17 · rate 18.00 · baseline 16.60")
    // reads each value with its name; others as before ("a / b / c").
    const names = PANE_VALUE_NAMES[this.libIdOf(st.type) ?? ''];
    const valuesText = names ? latest.map((x: number | null, j: number) => (names[outs[j]] ?? outs[j]) + ' ' + fmt(x, outs[j])).join(' · ') : latest.map((x: number | null, j: number) => fmt(x, outs[j])).join(' / ');
    this.paneStatusText(head + (st.labels === false ? '' : ' · ' + valuesText), 4, r.y + 3, t.textDim);
    // The axis: the main scale's hi / lo; with a second scale (round 4 #1) each scale's readouts carry its caption — the main
    // one's histogram name in the axis colour, the second one's first line name in that line's colour (round 6 review: "78.4" /
    // "8.8" beside "−5.64" read as unexplained numbers).
    // Round 7 review ("threshold 64." cut at the column's edge): both readouts of a scale fit the axis column, the caption
    // shortened alike for both (axisReadouts), never clipped.
    const mainKey = hk[0] ?? outs.find((k: string) => !second.includes(k)), mainCap = sub && mainKey ? names?.[mainKey] ?? mainKey : '';
    this.clearPaneAxis(r); ctx.textBaseline = 'middle'; ctx.fillStyle = t.axisText;
    const mr = this.axisReadouts(mainCap, [hi.toFixed(2), lo.toFixed(2)]); ctx.fillText(mr[0], r.w + 6, r.y + 8); ctx.fillText(mr[1], r.w + 6, r.y + r.h - 8);
    const readouts = [...mr];
    if (sub && r.h >= 52) { // the lines' second scale
      const k0 = second[0], sc = outputStyle(st, k0, { color: colors[def.outputs.findIndex((o: [string, string]) => o[0] === k0) % colors.length], width: 1.3 }).color, price = disp.units[k0] === 'level';
      const sr2 = this.axisReadouts(names?.[k0] ?? k0, [price ? sub.hi.toFixed(dec) : sub.hi.toFixed(sub.hi >= 100 ? 0 : 1), price ? sub.lo.toFixed(dec) : sub.lo.toFixed(sub.lo <= -100 ? 0 : 1)]);
      ctx.fillStyle = sc; ctx.fillText(sr2[0], r.w + 6, r.y + 21); ctx.fillText(sr2[1], r.w + 6, r.y + r.h - 21); readouts.push(...sr2);
    }
    this.canvas.dataset['paneAxis_' + id.replace(/[^a-zA-Z0-9]/g, '_')] = JSON.stringify(readouts); // inspection hook (tests)
    this.canvas.dataset['pane_' + id.replace(/[^a-zA-Z0-9]/g, '_')] = latest.map((x: number | null) => x == null ? '' : String(x)).join('|'); // inspection hook (browser checks)
    { let at = -1; for (let i = b; i >= a; i--) if (v.values[outs[0]][i] != null) { at = i; break; } this.canvas.dataset['paneAt_' + id.replace(/[^a-zA-Z0-9]/g, '_')] = at < 0 ? '' : String(this.bars[at].start); this.canvas.dataset['paneLast_' + id.replace(/[^a-zA-Z0-9]/g, '_')] = at < 0 ? '' : String(this.bars[at].last); }
  }
  /**
   * The bar a lower pane's status line reads: the keyboard bar cursor when it is in [a, b] (`cursor`), else the newest bar in
   * [a, b] at which any of `series` has a value (−1: none). An overlay's right-edge value labels use it without the cursor.
   */
  private paneStatusBar(series: (number | null)[][], a: number, b: number, cursor = true): number {
    if (cursor && this.kbCursor != null && this.kbCursor >= a && this.kbCursor <= b) return this.kbCursor;
    for (let i = b; i >= a; i--) if (series.some(s => s[i] != null)) return i;
    return -1;
  }
  /**
   * A pane scale's axis readouts ("caption value"), each fitting the axis column (AXIS_W − 8 px from its x, r.w + 6): with the
   * caption in full when both fit; else the caption cut to the longest prefix (at least 2 letters, "thres.") with which both fit;
   * else the values alone (round 7 review: "threshold 64." was clipped). One caption length for both readouts of a scale.
   */
  private axisReadouts(caption: string, values: string[]): string[] {
    const ctx = this.ctx, room = AXIS_W - 8, fit = (c: string) => values.every(v => ctx.measureText(c + v).width <= room);
    if (!caption) return values;
    if (fit(caption + ' ')) return values.map(v => caption + ' ' + v);
    for (let k = caption.length - 1; k >= 2; k--) { const c = caption.slice(0, k).replace(/\s+$/, '') + '. '; if (fit(c)) return values.map(v => c + v); }
    return values;
  }
  /** A lower pane's status text on a background of the chart colour, so the pane's own lines never run through it. */
  private paneStatusText(text: string, x: number, y: number, color: string) {
    const ctx = this.ctx, w = ctx.measureText(text).width;
    ctx.fillStyle = rgba(theme().chartBg, LABEL_CHIP_ALPHA); ctx.fillRect(x - 2, y - 1, w + 4, 12); // opaque chip (round 6: TD Pace's intensity line read through it)
    ctx.fillStyle = color; ctx.fillText(text, x, y);
  }
  /** The session column's profile at an RTH / custom reset: the newest reset segment (../levels sessionLevels: trade-time splitting at its edges). */
  resetProfile(): Profile {
    if (this.cache.resetProfile) return this.cache.resetProfile;
    const s = this.store; if (!s || !this.bars.length) return finishProfile(new Map(), 0);
    const r = sessionLevels(this.fpBars(), { segmentOf: us => this.segmentOf(us), keyUs: 1000, tape: this.fpTape(), valueArea: 0.7, loadedFromUs: tpoLoadedFrom(this.bars, s.tape).us, developing: false });
    return this.cache.resetProfile = r.sessions[r.sessions.length - 1]?.profile ?? finishProfile(new Map(), 0);
  }
  /** Session totals of every bar at the chart's reset (../studies sessionStats), recomputed when the bars change. */
  private sessionStatsNow(): SessionStat[] {
    if (this.cache.sessionStats) return this.cache.sessionStats;
    const s = this.store; if (!s || !this.bars.length) return [];
    return this.cache.sessionStats = sessionStats(this.bars, this.segmentOf, tpoLoadedFrom(this.bars, s.tape).us);
  }
  /** One statistics-grid cell (docs/STUDIES.md#bar-statistics): its value (null = unknown) and the bar's data flags. */
  statCell(key: string, i: number, stat?: Stat): { value: number | null; partial: boolean; uncertain: boolean } {
    const bar = this.bars[i];
    if (key === 'sessionVolume' || key === 'sessionDelta') { const x = this.sessionStatsNow()[i]; return { value: x ? (key === 'sessionVolume' ? x.volume : x.delta) : null, partial: !!x?.partial, uncertain: !!x?.uncertain }; }
    const st = stat ?? barStats(bar, bar.first >= 0 ? this.store?.tape : undefined, { cotFrom: this.config.stats.cotFrom });
    return { value: (st as any)[key] ?? null, partial: false, uncertain: bar.uncertain };
  }
  private statText(key: string, v: number) {
    const kind = STAT_DEFS[key]?.kind ?? 'count', a = Math.abs(v);
    if (kind === 'pct') return v.toFixed(0);
    if (kind === 'seconds') return a < 10 ? v.toFixed(1) + 's' : Math.round(v) + 's';
    if (kind === 'ratio') return v.toFixed(2);
    if (kind === 'rate') return a >= 100 ? formatVolume(Math.round(v)) : v.toFixed(1);
    return (kind === 'signed' && v > 0 ? '+' : '') + formatVolume(Math.round(v));
  }
  /**
   * barStats of a bar, kept per bar object while everything it reads is unchanged (a completed bar's prints never change in
   * place in the browser tape; a resnapshot is another tape): only the forming bar is computed again on a new print.
   */
  private statMemo = new WeakMap<Bar, { tape: unknown; key: string; stat: Stat }>();
  private statOf(bar: Bar, tape: any, cotFrom: 'first' | 'last' | undefined): Stat {
    const end = tape ? Math.min(bar.last, tape.length - 1) : -1, b: any = bar;
    const key = [bar.start, bar.end, bar.volume, bar.buy, bar.sell, bar.trades, b.orders, bar.first, bar.last, end, b.history ? 1 : 0, b.noAggressor ? 1 : 0, b.deltaMax, b.deltaMin, cotFrom].join(',');
    const m = this.statMemo.get(bar);
    if (m && m.tape === tape && m.key === key) return m.stat;
    const stat = barStats(bar, tape, { cotFrom });
    this.statMemo.set(bar, { tape, key, stat });
    return stat;
  }
  private drawStats(r: Rect, a: number, b: number) {
    const ctx = this.ctx, t = theme(), rows = this.config.stats.rows, s = this.store!;
    ctx.fillStyle = t.chartBg; ctx.fillRect(r.x, r.y, r.w + AXIS_W, r.h);
    const stats: Stat[] = []; for (let i = a; i <= b; i++) stats.push(this.statOf(this.bars[i], this.bars[i].first >= 0 ? s.tape : undefined, this.config.stats.cotFrom));
    const inspect: Record<string, (number | null)[]> = {}, flags: Record<string, string[]> = {};
    ctx.font = FONT_SMALL; ctx.textBaseline = 'middle'; ctx.textAlign = 'center';
    // The cells are clipped to the plot's width: scrolled back, the bars right of the plot's edge (visibleRange keeps one
    // beyond it) must not paint over the row labels or into the axis / profile-column area. The labels are drawn after.
    ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    rows.forEach((key, j) => {
      const def = STAT_DEFS[key], kind = def?.kind ?? 'count', y = r.y + 1 + j * STAT_ROW;
      const cells = stats.map((st, k) => this.statCell(key, a + k, st)), vals = cells.map(c => c.value);
      // Ratios are scaled by their distance from 1 (log), everything else by its size.
      const mag = (v: number) => kind === 'ratio' ? Math.abs(Math.log(Math.max(1e-9, v))) : Math.abs(v), max = Math.max(1e-9, ...vals.map(v => v == null ? 0 : mag(v)));
      inspect[key] = vals; flags[key] = cells.map(c => (c.partial ? 'p' : '') + (c.uncertain ? 'u' : ''));
      cells.forEach((c, k) => {
        const v = c.value, x = this.x(a + k) - this.view.spacing / 2 + 0.5, w = this.view.spacing - 1;
        if (v == null) { ctx.fillStyle = rgba(t.textDim, 0.08); ctx.fillRect(x, y, w, STAT_ROW - 1); if (w >= 26) { ctx.fillStyle = t.textDim; ctx.fillText('—', x + w / 2, y + STAT_ROW / 2); } } // unknown, never 0
        else {
          const intensity = mag(v) / max, up = kind === 'ratio' ? v >= 1 : v >= 0;
          ctx.fillStyle = kind === 'count' || kind === 'rate' || kind === 'seconds' ? rgba(t.profileVolume, 0.12 + 0.6 * intensity) : rangeColor(t, up ? 'ask' : 'bid', intensity);
          ctx.fillRect(x, y, w, STAT_ROW - 1);
          if (w >= 26) { ctx.fillStyle = t.text; ctx.fillText((c.partial ? '*' : '') + this.statText(key, v), x + w / 2, y + STAT_ROW / 2); }
        }
        // Data flags: an unresolved correction (this bar, or for session rows also an earlier one of its segment).
        if (c.uncertain) { ctx.fillStyle = t.warn; ctx.fillRect(x + w - 4, y, 4, 4); }
      });
    });
    ctx.restore();
    ctx.textAlign = 'left'; ctx.fillStyle = t.axisText;
    rows.forEach((key, j) => ctx.fillText(STAT_DEFS[key]?.short ?? key, r.w + 6, r.y + 1 + j * STAT_ROW + STAT_ROW / 2));
    this.canvas.dataset.stats = JSON.stringify({ from: a, values: inspect, flags }); // inspection hook (tests, browser checks)
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
  }
  /** Hover text of a statistics-grid cell: value, definition and the bar's data flags (docs/STUDIES.md#bar-statistics). */
  statHover(key: string, i: number): string {
    const def = STAT_DEFS[key], bar = this.bars[i], c = this.statCell(key, i); if (!def || !bar) return '';
    // The hover gives the value exactly (the cell rounds): whole contracts, two decimals for percentages, three for rates and ratios.
    const exact = (v: number) => def.kind === 'pct' ? v.toFixed(2) + ' %' : def.kind === 'ratio' || def.kind === 'rate' ? v.toFixed(3) : def.kind === 'seconds' ? v.toFixed(3) + ' s' : (def.kind === 'signed' && v > 0 ? '+' : '') + String(v);
    const lines = ['<b>' + def.label + '</b>: ' + (c.value == null ? 'unknown' : exact(c.value)), def.def];
    if (c.value == null) lines.push(bar.noAggressor ? 'unknown: the source sent no aggressor sides for this bar' : bar.history || bar.first < 0 ? 'unknown: history bar (minute rows, no trade detail)' : bar.trades === 0 ? 'unknown: the bar has no trade' : 'unknown: a zero or missing denominator');
    if (key === 'cotHigh' || key === 'cotLow' || key === 'cotHighPct' || key === 'cotLowPct') lines.push('anchor: the ' + (this.config.stats.cotFrom === 'last' ? 'last' : 'first') + ' print at the bar\'s ' + (key.startsWith('cotHigh') ? 'high' : 'low') + (i === this.bars.length - 1 ? ' (forming bar: provisional)' : ''));
    if (key === 'sessionVolume' || key === 'sessionDelta') { lines.push('reset: ' + this.resetWords()); if (c.partial) lines.push('⚠ partial: the segment began before the loaded data — load more history days'); }
    if (c.uncertain) lines.push('⚠ an unresolved trade correction' + (key.startsWith('session') ? ' in this segment so far' : ' in this bar') + ': the value may be wrong');
    if (bar.corrected) lines.push(bar.corrected + ' corrected or cancelled print(s): values use the corrected trades');
    if (bar.late) lines.push(bar.late + ' late print(s)');
    return lines.join('<br>');
  }
  /**
   * The TPO column's profile(s) for the chosen scope (settings in config.tpo; rules in ../tpo.ts): the current, previous,
   * last N (side by side), composite or custom-range profile, every one built from the same session (ETH) or RTH windows.
   * null without bars, or on daily bars (no periods inside a bar).
   */
  tpoScoped(): TpoScoped | null {
    const s = this.store, spec = this.config.spec as any, last = this.bars[this.bars.length - 1];
    if (!s || !last || !isIntraday(spec)) return null;
    const set = this.config.tpo, key = [set.periodMinutes, set.source, set.session, set.windowFrom, set.windowTo, set.scope, set.sessions, set.customFrom, set.customTo, set.dates, set.datesCombine, set.scope === 'multiple' ? this.tpoMultiOffset : 0, this.sessKey(), this.bars.length, this.bars[0].start, last.start, last.trades, last.last, last.end, last.volume, last.fp.size, this.config.timeZone].join('|');
    if (this.cache.tpo?.key === key) return this.cache.tpo.scoped;
    // The session filter (ETH: sessions from their open; RTH: RTH windows) — the windows every scope is built from; the
    // current one is that of the newest observation (not of the last bar's start: a bar may cross the session open).
    // Coverage starts at the first loaded trade or history row (tpoLoadedFrom), not at the first chart bucket.
    const scoped = tpoScopeProfile(this.bars, { session: set.session, exchange: this.sessKey(), sessionOpenUs: us => this.sessionOf(us) * 1000, periodMinutes: set.periodMinutes, source: set.source, tape: s.tape,
      barSeconds: spec.kind === 'time' ? spec.seconds : null, clock: us => this.timeLabel(us, 60), memo: this.tpoMemo, scope: set.scope, sessions: set.sessions, customFrom: set.customFrom, customTo: set.customTo, windowFrom: set.windowFrom, windowTo: set.windowTo, dates: set.dates, datesCombine: set.datesCombine, offset: set.scope === 'multiple' ? this.tpoMultiOffset : 0 });
    this.cache.tpo = { key, scoped, naked: undefined }; return scoped;
  }
  /** Naked TPO POCs of the session filter's earlier windows (../tpo.ts tpoNakedPocs); null when off. Cached with the TPO profile. */
  tpoNakedNow(): { levels: TpoNaked[]; notes: TpoNote[] } | null {
    const set = this.config.tpo, s = this.store, spec = this.config.spec as any; if (!set.nakedPoc || !s || !this.tpoScoped()) return null;
    const c = this.cache.tpo!, key = set.nakedMax + '|' + set.session + '|' + (set.nakedVa ? set.vaPercent : ''); if (c.naked && c.naked.key === key) return c.naked.value;
    const value = tpoNakedPocs(this.bars, { session: set.session, exchange: this.sessKey(), sessionOpenUs: us => this.sessionOf(us) * 1000, periodMinutes: set.periodMinutes, source: set.source, tape: s.tape,
      barSeconds: spec.kind === 'time' ? spec.seconds : null, clock: us => this.timeLabel(us, 60), memo: this.tpoMemo, windowFrom: set.windowFrom, windowTo: set.windowTo, max: set.nakedMax, vaPercent: set.nakedVa ? set.vaPercent : null });
    // A composite TPO profile (composite / dates combined / custom range): its own naked levels first (tpoCompositeNaked).
    const comp = tpoCompositeNaked(this.bars, this.tpoScoped(), { tape: s.tape, vaPercent: set.nakedVa ? set.vaPercent : null });
    const all = comp.levels.length || comp.notes.length ? { levels: [...comp.levels, ...value.levels], notes: [...comp.notes, ...value.notes] } : value;
    c.naked = { key, value: all }; return all;
  }
  /** The initial balance on one drawn TPO profile (../tpo.ts tpoIb); null when the setting is off. */
  tpoIbOf(u: TpoUnit): ReturnType<typeof tpoIb> | null {
    if (!this.config.tpo.ib || !this.bars.length) return null;
    return tpoIb(u, this.config.tpo.ibPeriods, lastObservationUs(this.bars[this.bars.length - 1]));
  }
  /** The profile every TPO value uses: the scope's one profile (multiple: the newest session's). */
  tpoProfile(): TpoResult | null { return this.tpoScoped()?.result ?? null; }
  /** The window of that profile (ETH session, RTH window or custom range) — null without a profile. */
  tpoWindowNow(): TpoWindow | null { return this.tpoScoped()?.window ?? null; }
  /** The profiles drawn side by side (one, or each of the last N sessions, oldest first). */
  tpoUnitsNow(): TpoUnit[] { return this.tpoScoped()?.units ?? []; }
  /** Every coverage note of what is drawn: the profile's, or (multiple) each session's, labelled with its trading date. */
  tpoNotesNow(): TpoNote[] {
    const sc = this.tpoScoped(); if (!sc) return [];
    // With TPO levels on, each profile's level notes follow its own notes.
    const of = (u: TpoUnit) => [...u.result.notes, ...(this.tpoLevelsOf(u)?.notes ?? [])];
    return sc.units.length > 1 ? sc.units.flatMap(u => of(u).map(n => ({ level: n.level, text: '[' + u.label + '] ' + n.text }))) : of(sc.units[0]);
  }
  /** Single prints, tails and poor highs / lows of one drawn profile (../tpo.ts tpoLevels); null when the setting is off. */
  tpoLevelsOf(u: TpoUnit): TpoLevels | null {
    if (!this.config.tpo.levels) return null;
    const key = this.config.tpo.singleMin + '|' + this.config.tpo.ledgeMin + '|' + u.window.complete, hit = this.tpoLevelCache.get(u.result);
    if (hit && hit.key === key) return hit.levels;
    const levels = tpoLevels(u.result, this.config.tpo.singleMin, !u.window.complete, this.config.tpo.ledgeMin); this.tpoLevelCache.set(u.result, { key, levels }); return levels;
  }
  private tpoLevelCache = new WeakMap<TpoResult, { key: string; levels: TpoLevels }>();
  /** The TPO column's display as drawn: letters need rows at least 9 px tall, otherwise blocks are drawn (and the label says so). */
  tpoShown(): 'letters' | 'blocks' { return this.config.tpo.display === 'letters' && this.view.tickPx >= 9 ? 'letters' : 'blocks'; }
  /** The TPO value area for the column's profile (TPO counts; null when off or without a profile). */
  tpoValueAreaNow(): TpoValueArea | null { return this.tpoValueAreaOf(this.tpoProfile()); }
  /** The TPO value area of one drawn profile (multiple: each session's own). */
  private tpoValueAreaOf(res: TpoResult | null): TpoValueArea | null { return res && this.config.tpo.vaShow !== 'off' ? tpoValueArea(res, this.config.tpo.vaPercent) : null; }
  /**
   * VAH / VAL across the price chart (setting "column and chart lines"); labelled TPO VAH / VAL with the share.
   * Each line is drawn at its own labelled price (y of that tick, pixel-rounded) — not at the column's bin edge — and
   * everything is clipped to the price plot: a level scrolled out of the plot is not drawn (never into a lower pane).
   * The VAH label sits above its line and the VAL label below its own, so both stay readable when VAH = VAL.
   */
  private drawTpoLines() {
    if (!this.config.profiles.some(p => p.column === 'tpo')) return;
    this.drawTpoNaked();
    if (this.config.tpo.vaShow !== 'lines') return;
    const va = this.tpoValueAreaNow(); if (!va) return;
    const ctx = this.ctx, t = theme(), plot = this.layout.plot, W = plot.w, H = plot.h, inst = this.store!.inst, src = this.config.tpo.source === 'range' ? 'TPO≈' : 'TPO';
    ctx.save(); ctx.beginPath(); ctx.rect(plot.x, plot.y, W, H); ctx.clip(); // the price plot, as render() clips it
    ctx.strokeStyle = rgba(t.profileValueArea, 0.9); ctx.lineWidth = 1; ctx.setLineDash([5, 4]); ctx.font = FONT_SMALL; ctx.fillStyle = t.profileValueArea;
    for (const [tick, name, dy] of [[va.vah, 'VAH', -3], [va.val, 'VAL', 11]] as [number, string, number][]) {
      const y = Math.round(this.y(tick)) + 0.5; if (y < 0 || y > H) continue; // outside the price plot: not drawn
      if (!(name === 'VAL' && va.val === va.vah)) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); } // one line when VAH = VAL
      ctx.fillText(src + ' ' + name + ' ' + formatTick(inst, tick) + ' (' + va.pct + '%)', W - 150, y + dy);
    }
    ctx.setLineDash([]); ctx.restore();
  }
  /**
   * Naked TPO POCs on the price chart: from each window's end to the right edge, dashed (dotted with ⚠ when the window has
   * coverage warnings), labelled "nTPO <date> <price>"; levels traded again are not drawn (the dialog lists them).
   */
  private drawTpoNaked() {
    const nk = this.tpoNakedNow(); if (!nk) { this.canvas.dataset.tpoNaked = ''; return; }
    const ctx = this.ctx, t = theme(), plot = this.layout.plot, W = plot.w, H = plot.h, inst = this.store!.inst;
    ctx.save(); ctx.beginPath(); ctx.rect(plot.x, plot.y, W, H); ctx.clip();
    ctx.font = FONT_SMALL;
    for (const l of nk.levels) {
      if (l.touchedAt !== null) continue;
      const x0 = Math.max(0, this.xForTime(l.endUs)), y = Math.round(this.y(l.tick)) + 0.5; if (x0 > W || y < 0 || y > H) continue;
      ctx.strokeStyle = rgba(t.studyC, l.kind && l.kind !== 'poc' ? 0.6 : 0.9); ctx.lineWidth = 1; ctx.setLineDash(l.partial ? [2, 3] : l.kind && l.kind !== 'poc' ? [3, 3] : [6, 3]); ctx.beginPath(); ctx.moveTo(x0, y); ctx.lineTo(W, y); ctx.stroke();
      ctx.fillStyle = t.studyC; ctx.fillText('nTPO ' + (l.kind && l.kind !== 'poc' ? l.kind.toUpperCase() + ' ' : '') + (/^\d{4}-\d\d-\d\d$/.test(l.label) ? l.label.slice(5) : l.label) + ' ' + formatTick(inst, l.tick) + (l.partial ? ' ⚠' : ''), Math.max(4, Math.min(W - 150, x0 + 4)), l.kind === 'val' ? y + 11 : y - 3);
    }
    ctx.setLineDash([]); ctx.restore();
    this.canvas.dataset.tpoNaked = JSON.stringify({ levels: nk.levels.map(l => l.kind ? [l.label, l.tick, l.endUs, l.touchedAt, l.byRange, l.partial, l.kind] : [l.label, l.tick, l.endUs, l.touchedAt, l.byRange, l.partial]), notes: nk.notes.map(n => n.level + ': ' + n.text) }); // inspection hook
  }
  /** The split columns as last drawn (which are shown, how many earlier / newer ones are not); null when the split is not drawn. */
  tpoSplitView() { const g = this.tpoGeom.split; return g && { from: g.from, count: g.count, hidden: g.hidden, later: g.later, columns: g.n, offset: this.tpoSplitOffset }; }
  /** The TPO profile split into one column per period (display only; tpoSplit in ../tpo.ts), cached with the profile. */
  tpoSplitNow(): TpoSplitColumn[] { return this.tpoSplitOf(this.tpoProfile()); }
  private tpoSplitOf(res: TpoResult | null): TpoSplitColumn[] {
    if (!res) return [];
    let cols = this.tpoSplitCache.get(res); if (!cols) this.tpoSplitCache.set(res, cols = tpoSplit(res));
    return cols;
  }
  /**
   * The TPO column: one profile, or (scope "multiple") each session's profile in its own slice, oldest at the left, each
   * with its own POC and value area and its trading date at the top. The newest slice's geometry is kept as tpoGeom.split /
   * .combined (the hover and the split view use the slice under the pointer).
   */
  private drawTpo(r: Rect) {
    const ctx = this.ctx, t = theme(), sc = this.tpoScoped();
    const spec = this.config.spec as any;
    this.tpoGeom = { split: null, combined: null, units: [] };
    if (!sc) { ctx.fillStyle = t.textDim; ctx.font = FONT_SMALL; ctx.fillText(!isIntraday(spec) ? 'TPO needs intraday bars' : 'no data', r.x + 4, 14); this.canvas.dataset.tpo = ''; return; }
    const n = sc.units.length, gapW = n > 1 ? 3 : 0, uw = Math.floor((r.w - gapW * (n - 1)) / n), out: any[] = [];
    sc.units.forEach((u, i) => {
      const ur: Rect = n === 1 ? r : { x: r.x + i * (uw + gapW), y: r.y, w: i === n - 1 ? r.x + r.w - (r.x + i * (uw + gapW)) : uw, h: r.h };
      if (i > 0) { ctx.fillStyle = rgba(t.textDim, 0.7); ctx.fillRect(ur.x - 2, 0, 1, r.h); } // session separator
      const g = this.drawTpoUnit(ur, u.result, this.tpoLevelsOf(u), this.tpoIbOf(u));
      if (n > 1) { ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.textAlign = 'right'; ctx.fillText(u.label.slice(5), ur.x + ur.w - 2, 10); ctx.textAlign = 'left'; } // its trading date (MM-DD)
      this.tpoGeom.units.push({ x: ur.x, w: ur.w, split: g.split, combined: g.combined, i });
      out.push(g.data);
    });
    const newest = this.tpoGeom.units[n - 1]; this.tpoGeom.split = newest.split; this.tpoGeom.combined = newest.combined;
    const top = out[n - 1];
    this.canvas.dataset.tpo = JSON.stringify({ shown: top.shown, settings: this.config.tpo, rowCount: top.rowCount, ...top.digest, va: top.va, split: top.split, window: this.tpoWindowNow(), scope: sc.scope,
      units: sc.units.map((u, i) => ({ label: u.label, window: u.window, rowCount: out[i].rowCount, ...out[i].digest, va: out[i].va, split: out[i].split && { columns: out[i].split.columns, hidden: out[i].split.hidden, digest: out[i].split.digest }, notes: u.result.notes.length, levels: out[i].levels, ib: out[i].ib })),
      levels: top.levels, ib: top.ib }); // inspection hook (tests, browser checks)
  }
  /** One profile's slice of the TPO column: combined, split or both, its value-area marks; returns its geometry and inspection data. */
  private drawTpoUnit(r: Rect, res: TpoResult, lv: TpoLevels | null = null, ibr: ReturnType<typeof tpoIb> | null = null) {
    const ctx = this.ctx, t = theme();
    const shown = this.tpoShown(), layout = this.config.tpo.layout, va = this.tpoValueAreaOf(res);
    const inVa = (tick: number) => !va || (tick >= va.val && tick <= va.vah);
    ctx.font = Math.min(11, Math.floor(this.view.tickPx)) + 'px Consolas, "Cascadia Mono", monospace';
    const letterW = Math.max(5, ctx.measureText('M').width || 7);
    let maxN = 1; for (const ks of res.rows.values()) maxN = Math.max(maxN, ks.length);
    // Layout: combined only; split only; or split at the left and the combined profile at the right, as wide as its
    // longest row needs (at most half the column).
    let combinedR: Rect | null = r, splitR: Rect | null = null;
    if (layout === 'split') { splitR = r; combinedR = null; }
    else if (layout === 'both') {
      const cw = Math.max(24, Math.min(Math.floor(r.w / 2), maxN * (shown === 'letters' ? letterW : 4) + 8));
      combinedR = { x: r.x + r.w - cw, y: r.y, w: cw, h: r.h }; splitR = { x: r.x, y: r.y, w: r.w - cw - 3, h: r.h };
      ctx.fillStyle = rgba(t.textDim, 0.5); ctx.fillRect(combinedR.x - 2, 0, 1, r.h); // separator
    }
    let split: any = null, splitGeom: TpoGeom['split'] = null, combined: TpoGeom['combined'] = null;
    if (splitR) ({ data: split, geom: splitGeom } = this.drawTpoSplit(splitR, res, shown, letterW, inVa, va));
    if (combinedR) { this.drawTpoCombined(combinedR, res, shown, letterW, maxN, inVa, va); combined = { x: combinedR.x, w: combinedR.w }; }
    if (va) {
      // VAH / VAL marks at the slice's right edge.
      ctx.font = FONT_SMALL; ctx.fillStyle = t.profileValueArea; ctx.textAlign = 'right';
      const yH = Math.round(this.y(va.vah + 0.5)) + 0.5, yL = Math.round(this.y(va.val - 0.5)) + 0.5;
      ctx.fillRect(r.x + r.w - 26, yH, 24, 1); ctx.fillRect(r.x + r.w - 26, yL, 24, 1);
      ctx.fillText('VAH', r.x + r.w - 2, yH - 2); ctx.fillText('VAL', r.x + r.w - 2, yL + 10); ctx.textAlign = 'left';
    }
    if (lv) {
      // Single prints / tails: a bar at the slice's left edge over their prices; poor high / low: a dotted line at the extreme's outer edge, labelled.
      for (const run of lv.runs) {
        const y0 = Math.round(this.y(run.to + 0.5)), y1 = Math.round(this.y(run.from - 0.5));
        ctx.fillStyle = run.kind === 'single' ? t.warn : t.studyA; ctx.fillRect(r.x, y0, 2, Math.max(1, y1 - y0));
      }
      ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.strokeStyle = rgba(t.textDim, 0.9); ctx.setLineDash([2, 2]);
      for (const [tick, up] of [[lv.poorHigh, true], [lv.poorLow, false]] as [number | null, boolean][]) {
        if (tick === null) continue; const y = Math.round(this.y(up ? tick + 0.5 : tick - 0.5)) + 0.5;
        ctx.beginPath(); ctx.moveTo(r.x + 3, y); ctx.lineTo(r.x + r.w - 28, y); ctx.stroke(); ctx.fillText(up ? 'poor high' : 'poor low', r.x + 4, up ? y - 2 : y + 10);
      }
      ctx.setLineDash([]);
      // Ledges: a bar beside the single-print bar, in a third colour.
      for (const g of lv.ledges) { const y0 = Math.round(this.y(g.to + 0.5)), y1 = Math.round(this.y(g.from - 0.5)); ctx.fillStyle = t.studyC; ctx.fillRect(r.x + 7, y0, 2, Math.max(1, y1 - y0)); }
    }
    const ib = ibr?.ib ?? null;
    if (ib) {
      // Initial balance on the TPO: a 3-pixel bar from IBL to IBH beside the single-print bar — solid completed, dashed developing, dotted incomplete.
      const y0 = Math.round(this.y(ib.high + 0.5)), y1 = Math.round(this.y(ib.low - 0.5)), step = ib.status === 'completed' ? 0 : ib.status === 'developing' ? 6 : 2;
      ctx.fillStyle = t.studyB;
      if (!step) ctx.fillRect(r.x + 3, y0, 3, Math.max(1, y1 - y0)); else for (let y = y0; y < y1; y += step * 2) ctx.fillRect(r.x + 3, y, 3, Math.min(step, y1 - y));
      ctx.font = FONT_SMALL; ctx.fillText('IB' + (ib.status === 'incomplete' ? ' ⚠' : ''), r.x + 3, Math.max(10, y0 - 2));
    }
    return { split: splitGeom, combined, data: { shown, rowCount: res.rows.size, digest: tpoDigest(res), va: va && { pct: va.pct, total: va.total, inside: va.inside, insidePct: va.insidePct, val: va.val, vah: va.vah, poc: va.poc }, split,
      levels: lv && { runs: lv.runs.map(x => [x.from, x.to, x.kind]), poorHigh: lv.poorHigh, poorLow: lv.poorLow, untraded: lv.untraded, provisional: lv.provisional, high: lv.high, low: lv.low, ledges: lv.ledges.map(g => [g.from, g.to, g.count, g.drop]) },
      ib: ibr && (ib ? { high: ib.high, low: ib.low, range: ib.range, status: ib.status, periods: ib.periods } : { none: ibr.reason }) } };
  }
  /**
   * Split display: one column per period from the first to the last period with a bar (an empty period keeps its
   * column, drawn as a dotted gap). When not all fit, the newest are shown and "‹N" marks the earlier ones not shown.
   * Colours as in the combined profile (POC price, cycle 2+, value area); every count is the combined profile's.
   */
  private drawTpoSplit(r: Rect, res: TpoResult, shown: 'letters' | 'blocks', letterW: number, inVa: (tick: number) => boolean, va: TpoValueArea | null) {
    const ctx = this.ctx, t = theme(), cols = this.tpoSplitOf(res), n = cols.length, rowH = Math.max(1, this.view.tickPx - (this.view.tickPx > 4 ? 1 : 0));
    const lastK = n ? cols[n - 1].k : 0;
    // Block shade from the first period (light) to the last (dark); composite / custom: by column order across the sessions.
    const shade = (j: number, k: number) => res.keys ? (n > 1 ? j / (n - 1) : 1) : lastK ? k / lastK : 1;
    const cell = shown === 'letters' ? letterW : Math.max(2, Math.min(8, Math.floor((r.w - 6) / Math.max(1, n))));
    const win = tpoSplitWindow(n, cell, r.w - 6, this.tpoSplitOffset), x0 = r.x + 3 + (win.hidden ? cell : 0), gap = shown === 'blocks' && cell >= 4 ? 1 : 0;
    const geom = { x: r.x, w: r.w, x0, cell, from: win.from, count: win.count, hidden: win.hidden, later: win.later, n };
    const yTop = res.high !== null ? this.y(res.high + 0.5) : 0, yBot = res.low !== null ? this.y(res.low - 0.5) : r.h;
    if (shown === 'letters') { ctx.font = Math.min(11, Math.floor(this.view.tickPx)) + 'px Consolas, "Cascadia Mono", monospace'; ctx.textBaseline = 'middle'; }
    for (let j = 0; j < win.count; j++) {
      const c = cols[win.from + j], x = x0 + j * cell;
      if (c.sessionStart) { ctx.fillStyle = rgba(t.textDim, 0.7); ctx.fillRect(x - 1, 0, 1, r.h); } // composite / custom: a later session's first column
      if (c.empty) { // a period without a bar: an empty, dotted column (its letter is skipped, not reused)
        ctx.fillStyle = rgba(t.textDim, 0.6); for (let y = Math.max(0, yTop); y < Math.min(r.h, yBot); y += 4) ctx.fillRect(x + Math.floor(cell / 2), y, 1, 1);
        continue;
      }
      for (const tick of c.ticks) {
        if (shown === 'letters') {
          const y = this.y(tick); if (y < -10 || y > r.h + 10) continue;
          ctx.fillStyle = tick === res.poc ? t.poc : c.cycle % 2 ? t.profileBuy : inVa(tick) ? t.text : t.textDim; ctx.fillText(c.letter, x, y);
        } else {
          const y = this.y(tick + 0.5); if (y < -10 || y > r.h) continue;
          ctx.fillStyle = tick === res.poc ? t.poc : rgba(t.profileVolume, (inVa(tick) ? 1 : 0.45) * (0.3 + 0.65 * shade(win.from + j, c.k))); ctx.fillRect(x, y, cell - gap, rowH);
        }
      }
    }
    ctx.textBaseline = 'alphabetic';
    if (win.hidden) { ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.fillText('‹' + win.hidden, r.x + 2, 10); } // earlier periods not shown at this width
    if (win.later) { ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.textAlign = 'right'; ctx.fillText(win.later + '›', r.x + r.w - 2, 10); ctx.textAlign = 'left'; } // newer periods scrolled out of view
    return { geom, data: { layout: this.config.tpo.layout, columns: n, cell, from: win.from, count: win.count, hidden: win.hidden, later: win.later, offset: win.offset, shown: cols.slice(win.from, win.from + win.count).map(c => c.k), empty: cols.filter(c => c.empty).map(c => c.k), noPrice: cols.filter(c => c.noPrice).map(c => c.k), x0, digest: tpoSplitDigest(cols) } };
  }
  /** Combined display: one row of period letters (or blocks) per price — all periods of the session together. */
  private drawTpoCombined(r: Rect, res: TpoResult, shown: 'letters' | 'blocks', letterW: number, maxN: number, inVa: (tick: number) => boolean, _va: TpoValueArea | null) {
    const ctx = this.ctx, t = theme(), rowH = Math.max(1, this.view.tickPx - (this.view.tickPx > 4 ? 1 : 0));
    const lastK = res.periods.length ? res.periods[res.periods.length - 1].k : 0;
    // Block shade from the first period (light) to the last (dark); composite / custom: by period order across the sessions.
    const order = res.keys ? new Map(res.periods.map((p, i) => [p.k, i])) : null, np = Math.max(1, res.periods.length - 1);
    const shade = (k: number) => order ? (order.get(k) ?? 0) / np : lastK ? k / lastK : 1;
    if (shown === 'letters') {
      ctx.font = Math.min(11, Math.floor(this.view.tickPx)) + 'px Consolas, "Cascadia Mono", monospace'; ctx.textBaseline = 'middle';
      const cw = letterW, room = Math.max(1, Math.floor((r.w - 6) / cw));
      for (const [tick, ks] of res.rows) {
        const y = this.y(tick); if (y < -10 || y > r.h + 10) continue;
        const n = ks.length > room ? room - 1 : ks.length;
        // Inside the value area: full colour; outside it: dimmed (POC and cycle-2 letters keep their colours).
        for (let j = 0; j < n; j++) { const l = tpoKeyInfo(res, ks[j]); ctx.fillStyle = tick === res.poc ? t.poc : l.cycle % 2 ? t.profileBuy : inVa(tick) ? t.text : t.textDim; ctx.fillText(l.letter, r.x + 3 + j * cw, y); }
        if (n < ks.length) { ctx.fillStyle = t.textDim; ctx.fillText('›', r.x + 3 + n * cw, y); } // more periods than fit: widen the column
      }
      ctx.textBaseline = 'alphabetic';
    } else {
      // Blocks: one cell per period at each price, shaded from the session's first period (light) to its last (dark).
      const cw = Math.max(1, Math.min(8, Math.floor((r.w - 6) / maxN))), gap = cw >= 4 ? 1 : 0;
      for (const [tick, ks] of res.rows) {
        const y = this.y(tick + 0.5); if (y < -10 || y > r.h) continue;
        ks.forEach((k, j) => { ctx.fillStyle = tick === res.poc ? t.poc : rgba(t.profileVolume, (inVa(tick) ? 1 : 0.45) * (0.3 + 0.65 * shade(k))); ctx.fillRect(r.x + 3 + j * cw, y, cw - gap, rowH); });
      }
    }
  }
  /** The TPO column's label: period, price rule, display as drawn and how many coverage notes there are (shown in TPO settings and coverage). */
  private tpoLabel(compact = false) {
    const set = this.config.tpo, res = this.tpoProfile(), shown = this.tpoShown(), notes = this.tpoNotesNow().length;
    const scope = { current: '', previous: compact ? ' prv' : ' · previous', multiple: compact ? ' ×' + set.sessions : ' · last ' + set.sessions, composite: compact ? ' c' + set.sessions : ' · composite ' + set.sessions, custom: compact ? ' cst' : ' · custom range', dates: compact ? ' dts' : ' · dates' + (set.datesCombine ? ' combined' : '') }[set.scope] + (set.scope === 'multiple' && this.tpoMultiOffset ? (compact ? ' −' : ' · back ') + this.tpoMultiOffset : '');
    // Letters chosen but rows under 9 px: blocks drawn, and the label says so in both forms (the short form must not read like "Blocks" chosen).
    const display = shown !== set.display ? (compact ? ' blk (zoom)' : ' · blocks (zoom for letters)') : shown === 'blocks' ? (compact ? ' blk' : ' · blocks') : '';
    const layout = set.layout === 'split' ? (compact ? ' spl' : ' · split') : set.layout === 'both' ? (compact ? ' spl+' : ' · split + combined') : '';
    return (set.source === 'range' ? 'TPO≈ ' : 'TPO ') + set.periodMinutes + 'm' + (set.session === 'rth' ? ' RTH' : set.session === 'custom' ? (compact ? ' cw' : ' ' + set.windowFrom + '–' + set.windowTo) : '') + scope + display + layout + (set.vaShow !== 'off' && res?.poc != null ? (compact ? ' VA' : ' · VA ') + set.vaPercent + '%' : '') + (notes ? ' ⓘ' + notes : '');
  }
  private drawProfile(r: Rect, column: string, a: number, b: number) {
    const ctx = this.ctx, t = theme(), s = this.store!; ctx.save(); ctx.beginPath(); ctx.rect(r.x, r.y, r.w, r.h); ctx.clip();
    ctx.fillStyle = t.chartBg; ctx.fillRect(r.x, r.y, r.w, r.h);
    const htfSeconds = this.config.studies.find(x => x.type === 'htf')?.settings.seconds || 3600;
    const reset = this.config.sessionMode === 'rth' ? ' RTH' : this.config.sessionMode === 'custom' ? ' ' + this.config.sessionWindow.from + '–' + this.config.sessionWindow.to : '';
    const colSet = this.config.profiles.find(p => p.column === column)?.settings, vaTag = colSet?.vaPercent && colSet.vaPercent !== 70 ? ' VA' + colSet.vaPercent : '';
    const label = { session: 'Session VP' + reset + vaTag, visible: 'Visible VP' + vaTag, delta: 'Delta' + reset, book: 'Book', tpo: column === 'tpo' ? this.tpoLabel() : '', layouts: 'VP-LAY', htf: 'HTF ' + specLabel({ kind: 'time', seconds: htfSeconds }), gex: 'Net GEX', hedging: 'TD Hedging' }[column] || column;
    const rowH = Math.max(1, this.view.tickPx - (this.view.tickPx > 4 ? 1 : 0));
    if (column === 'tpo') {
      this.drawTpo(r);
    } else if (column === 'layouts') {
      this.drawLayoutColumn(r);
    } else if (column === 'hedging') {
      this.drawHedgingColumn(r);
    } else if (column === 'gex') {
      // Net GEX per strike at its (projected) price: green positive (call side), purple negative.
      const g = this.host.gex?.(), rows = g?.profile || [];
      const max = Math.max(1, ...rows.map(x => Math.abs(x.net))), mid = r.x + r.w / 2, inst = s.inst;
      const gap = rows.length > 1 ? Math.abs(rows[1].price - rows[0].price) / inst.tickSize * this.view.tickPx : 4, bh = Math.max(2, Math.min(gap * 0.7, 10));
      for (const x of rows) {
        const y = this.y(toTick(inst, x.price)); if (y < -10 || y > r.h + 10) continue;
        const w = (r.w / 2 - 4) * Math.abs(x.net) / max; ctx.fillStyle = x.net >= 0 ? rgba(t.candleUp, 0.8) : rgba(t.candleDown, 0.85);
        ctx.fillRect(x.net >= 0 ? mid : mid - w, y - bh / 2, w, bh);
      }
      ctx.fillStyle = rgba(t.textDim, 0.5); ctx.fillRect(mid, 0, 1, r.h);
      if (!rows.length) { ctx.fillStyle = t.textDim; ctx.font = FONT_SMALL; ctx.fillText(g ? g.status : 'no data', r.x + 4, 14); }
    } else if (column === 'htf') {
      // The most recent higher-timeframe candles, side by side.
      const boxes = higherTimeframe(this.bars, htfSeconds, t => sessionBucket(t, htfSeconds, this.sessionOf)), slot = 14, n = Math.max(1, Math.floor((r.w - 4) / slot)), shown = boxes.slice(-n);
      shown.forEach((bx, k) => {
        const x = r.x + 2 + k * slot + slot / 2, up = bx.close >= bx.open;
        ctx.fillStyle = up ? t.wickUp : t.wickDown; ctx.fillRect(Math.round(x) - 0.5, this.y(bx.high + 0.5), 1, this.y(bx.low - 0.5) - this.y(bx.high + 0.5));
        ctx.fillStyle = up ? t.candleUp : t.candleDown; const yo = this.y(Math.max(bx.open, bx.close) + 0.5), yc = this.y(Math.min(bx.open, bx.close) - 0.5);
        ctx.fillRect(Math.round(x - slot * 0.35), yo, Math.round(slot * 0.7), Math.max(1, yc - yo));
      });
    } else if (column === 'book') {
      const maxQ = Math.max(1, ...[...s.bids.values(), ...s.asks.values(), ...s.mboBid.values(), ...s.mboAsk.values()]);
      const draw = (map: Map<number, number>, color: string) => { for (const [tick, q] of map) { const y = this.y(tick + 0.5); if (y < -10 || y > r.h) continue; ctx.fillStyle = color; ctx.fillRect(r.x, y, (r.w - 2) * q / maxQ, rowH); } };
      draw(s.mboState === 'ready' ? s.mboBid : s.bids, rgba(t.domBid, 0.75)); draw(s.mboState === 'ready' ? s.mboAsk : s.asks, rgba(t.domAsk, 0.75));
    } else {
      let p: Profile;
      if (column === 'session' || column === 'delta') {
        // Current trading session (resets at each session open); unknown-side volume counts toward volume, never toward delta.
        // RTH split / custom window (docs/STUDIES.md#session-reset): the newest reset segment's profile, split by trade time as the profile levels do.
        if (this.config.sessionMode !== 'eth') p = this.resetProfile();
        else {
          const pk = s.profileVersion + (this.auctionsOut() ? ':xa' + (this.auctionScan()?.rows.size ?? 0) : '');
          if (!this.cache.sessionProfile || this.cache.sessionProfileVersion !== pk) { this.cache.sessionProfile = this.sessionColumnProfile(); this.cache.sessionProfileVersion = pk; }
          p = this.cache.sessionProfile!;
        }
      }
      else p = profile(this.fpBars().slice(a, b + 1));
      // Per-column value area (F19.02): the same profile rows, the desk's one value-area definition at the column's share.
      if (colSet?.vaPercent && colSet.vaPercent !== 70 && column !== 'delta') p = finishProfile(p.rows, p.total, colSet.vaPercent / 100);
      if (column === 'session' || column === 'visible') this.canvas.dataset['col_' + column] = JSON.stringify({ poc: p.poc, vah: p.vah, val: p.val, total: p.total, va: colSet?.vaPercent ?? 70 }); // inspection hook
      const maxDelta = Math.max(1, ...[...p.rows.values()].map(v => Math.abs(v[1] - v[0])));
      for (const [tick, row] of p.rows) {
        const y = this.y(tick + 0.5); if (y < -10 || y > r.h) continue; const vol = row[0] + row[1] + row[2];
        if (column === 'delta') { const d = row[1] - row[0], w = (r.w / 2 - 2) * Math.abs(d) / maxDelta; ctx.fillStyle = d >= 0 ? t.profileBuy : t.profileSell; ctx.fillRect(d >= 0 ? r.x + r.w / 2 : r.x + r.w / 2 - w, y, w, rowH); continue; }
        const len = (r.w - 4) * vol / Math.max(1, p.max);
        ctx.fillStyle = tick === p.poc ? t.poc : p.val !== null && tick >= p.val && tick <= p.vah! ? t.profileVolume : rgba(t.profileVolume, 0.45);
        ctx.fillRect(r.x + 2, y, len, rowH);
      }
      const nums = colSet?.numbers ?? 'auto';
      if ((nums === 'on' ? this.view.tickPx >= 7 : nums === 'auto' && this.view.tickPx >= 11) && column !== 'delta') { ctx.font = FONT_SMALL; ctx.fillStyle = t.text; ctx.textBaseline = 'middle'; for (const [tick, row] of p.rows) { const y = this.y(tick); if (y > 0 && y < r.h) ctx.fillText(formatVolume(Math.round(row[0] + row[1] + row[2])), r.x + 4, y); } ctx.textBaseline = 'alphabetic'; }
    }
    if (column === 'session' || column === 'delta') this.drawSessionImbalanceEdge(r);
    ctx.restore();
    ctx.fillStyle = t.textDim; ctx.font = FONT_SMALL; ctx.textAlign = 'center';
    // A TPO label wider than its column (long settings) is shortened rather than spilling into the next column's label.
    const shown = column === 'tpo' && ctx.measureText(label).width > r.w - 4 ? this.tpoLabel(true) : label;
    ctx.fillText(shown, r.x + r.w / 2, r.h + 14); ctx.textAlign = 'left';
  }
  // ---- options studies on the chart (docs/CHART.md#options-on-chart) ---------------------------------------------------
  private hedgingCache: { reply: any; clock: boolean; inst: any; value: ChartHedging; choice: string } | null = null;
  /** The TD Hedging Profile of the host's chain (options-chart.ts chartHedging), recomputed only when the chain or the instrument changes. */
  hedgingNow(): ChartHedging {
    const reply = this.host.optionChain?.() ?? null, inst = this.store?.inst ?? null, clockMs = this.clock() / 1000;
    const after = !!reply?.chain && !(reply.chain.capturedAt <= clockMs), c = this.hedgingCache;
    const choice = gammaChoiceOf(this.host.gammaChoice?.() ?? null), ck = JSON.stringify(choice);
    if (c && c.reply === reply && c.inst === inst && c.clock === after && c.choice === ck) return c.value;
    const value = !this.host.optionChain ? { status: 'unavailable' as const, reason: 'no option chain source' } : chartHedging(reply, inst as any, clockMs, choice);
    this.hedgingCache = { reply, clock: after, inst, value, choice: ck }; return value;
  }
  /** Where the hedging column's rows were drawn (hover). */
  private hedgingDrawn: { x: number; w: number; bands: ReturnType<typeof hedgingBands> } | null = null;
  /**
   * F14.04 / E29 TD Hedging Profile as a price-pane side column (DEFINITIONS "Drawn"): hedge-change bars per grid price at
   * the chart's price (buy right, sell left), background by class (amplifying / attenuating), the neutral crossing(s) marked,
   * the snapshot time on top; the full label ("estimated, assumed +call/−put dealer position, as of …") in the hover.
   */
  private drawHedgingColumn(r: Rect) {
    const ctx = this.ctx, t = theme(), hp = this.hedgingNow(); this.hedgingDrawn = null;
    ctx.font = FONT_SMALL; ctx.textBaseline = 'alphabetic';
    if (hp.status !== 'ok') {
      ctx.fillStyle = t.textDim; const words = ('TD Hedging: unavailable — ' + hp.reason).split(' '); let line = '', y = 14;
      for (const w of words) { if (ctx.measureText(line + w).width > r.w - 8 && line) { ctx.fillText(line, r.x + 4, y); y += 12; line = ''; } line += w + ' '; } if (line) ctx.fillText(line, r.x + 4, y);
      this.canvas.dataset.hedgingColumn = JSON.stringify({ status: hp.status, reason: hp.reason }); return;
    }
    const bands = hedgingBands(hp.rows), max = Math.max(1e-12, ...hp.rows.map(x => Math.abs(x.change))), mid = r.x + r.w / 2, span = r.w / 2 - 3;
    for (const { row, hi, lo } of bands) {
      const y0 = this.y(hi), y1 = this.y(lo); if (y1 < 0 || y0 > r.h) continue;
      if (row.cls === 'amplifying' || row.cls === 'attenuating') { ctx.fillStyle = rgba(row.cls === 'amplifying' ? t.candleDown : t.candleUp, 0.12); ctx.fillRect(r.x, y0, r.w, Math.max(1, y1 - y0)); }
      const len = span * Math.abs(row.change) / max, h = Math.max(1, Math.min(y1 - y0 - 1, 10));
      ctx.fillStyle = row.change >= 0 ? rgba(t.candleUp, 0.8) : rgba(t.candleDown, 0.85); ctx.fillRect(row.change >= 0 ? mid : mid - len, this.y(row.tick) - h / 2, len, h);
    }
    ctx.fillStyle = rgba(t.textDim, 0.6); ctx.fillRect(Math.round(mid), 0, 1, r.h);
    ctx.strokeStyle = t.warn; ctx.setLineDash([4, 3]); ctx.lineWidth = 1;
    for (const c of hp.crossings) { const y = Math.round(this.y(c.tick)) + 0.5; ctx.beginPath(); ctx.moveTo(r.x, y); ctx.lineTo(r.x + r.w, y); ctx.stroke(); ctx.fillStyle = t.warn; ctx.fillText('neutral', r.x + 2, y - 2); }
    ctx.setLineDash([]);
    ctx.fillStyle = t.textDim; ctx.fillText('est. · ' + hp.caption.replace(/^.*as of /, ''), r.x + 3, 12);
    this.hedgingDrawn = { x: r.x, w: r.w, bands };
    this.canvas.dataset.hedgingColumn = JSON.stringify({ status: 'ok', asOf: hp.asOf, cls: hp.cls, units: hp.units, model: hp.model, rows: hp.rows.map(x => [x.tick, x.change, x.cls]), crossings: hp.crossings.map(c => c.tick), spotTick: hp.spotTick }); // inspection hook
  }
  private hedgingHover(x: number, y: number): string {
    const d = this.hedgingDrawn, hp = this.hedgingNow(); if (!d || hp.status !== 'ok' || x < d.x || x >= d.x + d.w || !this.store) return '';
    const tick = this.tickAt(y), b = d.bands.find(q => tick <= q.hi && tick >= q.lo); if (!b) return '';
    const inst = this.store.inst, n = (v: number) => fmtBig(Math.abs(v)), unit = hp.units;
    return `<b>TD Hedging Profile (classic)</b><br>${hp.caption}<br>${formatTick(inst, b.row.tick)} (underlying ${Number(b.row.x.toFixed(4))}): ${b.row.change >= 0 ? 'buy ' : 'sell '}${n(b.row.change)} ${unit}${b.row.changeFutures != null ? ' (' + n(b.row.changeFutures) + ' futures)' : ''} from spot · ${b.row.cls}`
      + `<br>${hp.model === 'bs' ? 'Black–Scholes' : 'Black-76'}, IV held per contract · ${hp.choice} · ${hp.used} contracts · neutral band ±${fmtBig(hp.band)} · an estimate from public chains, not observed dealer trades`;
  }
  /** Where the GEX heatmap overlay's tiles were drawn (hover). */
  private gexHeatDrawn: { x0: number; x1: number; y0: number; y1: number; cell: any }[] = [];
  /**
   * E28 TD GEX Heatmap over the price plot (DEFINITIONS "Drawn: gamma panel or a chart overlay"): one tile per (bucket, strike)
   * at its projected price, diverging colours around 0 on the scale of the tiles in view, the provisional bucket outlined
   * dashed, blank buckets left blank; under the price series. Hover: value, capture time, OI note.
   */
  private drawGexHeat() {
    const ctx = this.ctx, t = theme(), L = this.layout, s = this.store!, reply = this.host.gexHeat?.() ?? null, op = this.config.gexHeat?.opacity ?? 0.45;
    this.gexHeatDrawn = [];
    if (!reply) { this.canvas.dataset.gexHeat = JSON.stringify({ cells: 0, note: 'loading' }); return; }
    const { cells, unplaced, later } = heatOverlayCells(reply.buckets || [], s.inst as any, this.clock() / 1000);
    const lowP = this.tickAt(L.plot.h) * s.inst.tickSize, highP = this.tickAt(0) * s.inst.tickSize, max = heatOverlayScale((reply.buckets || []).filter(b => b.capturedAt != null && b.capturedAt <= this.clock() / 1000), lowP, highP);
    const byBucket = new Map<number, { x0: number; x1: number; y0: number; y1: number; final: boolean }>();
    let drawn = 0;
    for (const c of cells) {
      const x0 = this.xForTime(c.start * 1000), x1 = this.xForTime(c.end * 1000), y0 = this.y(c.hi), y1 = this.y(c.lo);
      if (x1 < 0 || x0 > L.plot.w || y1 < 0 || y0 > L.plot.h || x1 - x0 < 0.5) continue;
      const a = max > 0 ? Math.min(1, Math.abs(c.value) / max) : 0;
      ctx.fillStyle = rgba(c.value >= 0 ? t.candleUp : t.candleDown, op * (0.1 + 0.9 * a)); ctx.fillRect(x0, y0, Math.max(1, x1 - x0 - 0.5), Math.max(1, y1 - y0 - 0.5));
      this.gexHeatDrawn.push({ x0, x1, y0, y1, cell: c }); drawn++;
      const k = byBucket.get(c.start); if (!k) byBucket.set(c.start, { x0, x1, y0, y1, final: c.final }); else { k.y0 = Math.min(k.y0, y0); k.y1 = Math.max(k.y1, y1); }
    }
    ctx.strokeStyle = t.warn; ctx.setLineDash([3, 2]); ctx.lineWidth = 1;
    for (const k of byBucket.values()) if (!k.final) ctx.strokeRect(k.x0 + 0.5, k.y0 + 0.5, Math.max(1, k.x1 - k.x0 - 1), Math.max(1, k.y1 - k.y0 - 1));
    ctx.setLineDash([]);
    if (unplaced) { ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.fillText('GEX heatmap: ' + unplaced + ' bucket(s) without the futures ratio not placed', 6, L.plot.h - 30); }
    this.canvas.dataset.gexHeat = JSON.stringify({ cells: drawn, scale: max, unplaced, later, selection: gammaChoiceText(gammaChoiceOf(this.host.gammaChoice?.() ?? null)), provisional: [...byBucket.entries()].filter(([, k]) => !k.final).map(([st]) => st), tiles: cells.map(c => [c.start, c.tick, c.value, c.final]) }); // inspection hook
  }
  private gexHeatHover(x: number, y: number): string {
    const hit = [...this.gexHeatDrawn].reverse().find(d => x >= d.x0 && x < d.x1 && y >= d.y0 && y < d.y1); if (!hit || !this.store) return '';
    const c = hit.cell, inst = this.store.inst, ny = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
    return `<b>TD GEX Heatmap (classic)</b><br>${Number(c.strike.toFixed(4))} strike → ${formatTick(inst, c.tick)} · net GEX ${c.value < 0 ? '−' : ''}${fmtBig(Math.abs(c.value))} $ per 1.00 move (+call/−put)<br>bucket ${ny.format(new Date(c.start))}–${ny.format(new Date(c.end))} · capture ${ny.format(new Date(c.capturedAt))}${c.final ? '' : ' (provisional: the bucket has not ended)'}<br>OI as of the previous close (Schwab) · TradeDesk's own captures; blank buckets had none`;
  }
  /** Session Imbalance (TD) marks on the session profile column's edge (edge-marks.ts): buy rows right, sell rows left, stacked runs as bars. */
  private drawSessionImbalanceEdge(r: Rect) {
    const st = this.config.studies.find(x => x.type === 'lib:tdsessimb' && isDrawn(x)); if (!st) { this.canvas.dataset.sessImbEdge = ''; return; }
    const e = sessionImbalanceEdge(this.bars, st.settings, us => this.segmentOf(us)), ctx = this.ctx, t = theme(), rowH = Math.max(1, this.view.tickPx - (this.view.tickPx > 4 ? 1 : 0));
    for (const k of e.buy) { ctx.fillStyle = t.imbalanceAsk; ctx.fillRect(r.x + r.w - 4, this.y(k + 0.5), 3, rowH); }
    for (const k of e.sell) { ctx.fillStyle = t.imbalanceBid; ctx.fillRect(r.x + 1, this.y(k + 0.5), 3, rowH); }
    for (const [runs, c, x] of [[e.stackedBuy, t.imbalanceAsk, r.x + r.w - 7], [e.stackedSell, t.imbalanceBid, r.x + 5]] as [[number, number][], string, number][])
      for (const [lo, hi] of runs) { const y0 = this.y(hi + 0.5); ctx.fillStyle = c; ctx.fillRect(x, y0, 2, Math.max(1, this.y(lo - 0.5) - y0)); }
    if (e.ratio !== null) { ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.textBaseline = 'alphabetic'; ctx.fillText('SI ' + (e.ratio >= 0 ? '+' : '') + e.ratio.toFixed(3) + (e.unsided ? ' ?' + e.unsided : ''), r.x + 3, 24); }
    this.canvas.dataset.sessImbEdge = JSON.stringify(e); // inspection hook
  }
  /** Continuous series: a dashed line at each roll with the contracts and the adjustment (docs/CHART.md#adjusted-history). */
  private drawRollMarks(a: number, b: number) {
    const info = this.continuousInfo, s = this.store; if (!info || info.error || !info.rolls.length || !s || a > b) { this.canvas.dataset.rollMarks = ''; return; }
    const ctx = this.ctx, t = theme(), out: any[] = [], mode = this.config.continuous;
    ctx.font = FONT_SMALL; ctx.strokeStyle = rgba(t.warn, 0.7); ctx.setLineDash([2, 3]); ctx.lineWidth = 1;
    for (const r of info.rolls) {
      const i = this.barIndexAtTime(dateStartUs(this.sessKey(), tradingDate(this.sessKey(), r.atMs))); if (i < 0) continue; // the bar of the roll's trading date (a week / month bar may span it)
      const adj = mode === 'back' && r.diff != null ? (r.diff >= 0 ? '+' : '') + Number(r.diff.toFixed(8)) : mode === 'ratio' && r.ratio != null ? '×' + r.ratio.toFixed(5) : 'unadjusted';
      out.push([r.from, r.to, i, adj]);
      if (i < a || i > b) continue;
      const x = Math.round(this.x(i) - this.view.spacing / 2) + 0.5; ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, this.layout.plot.h); ctx.stroke();
      ctx.fillStyle = t.warn; ctx.fillText(r.from + '→' + r.to + ' ' + adj, x + 3, 26);
    }
    ctx.setLineDash([]);
    this.canvas.dataset.rollMarks = JSON.stringify(out); // inspection hook
  }
  /** Queue a drawing's label at (x, y) (left-aligned, alphabetic baseline) in the current fill colour and font: drawn over the candles on a chip (drawMarkLabels). */
  private drawingLabel(text: string, x: number, y: number) { const ctx = this.ctx; this.drawingLabels.push({ text, x, y, color: String(ctx.fillStyle), font: ctx.font, size: parseFloat(ctx.font) || 10 }); }
  private drawDrawings() {
    const ctx = this.ctx, inst = this.store!.inst, t = theme();
    const all = this.draft ? [...this.config.drawings, this.draft] : this.config.drawings;
    const W = this.layout.plot.w, H = this.layout.plot.h, px = (p: Pt) => ({ x: this.xForTime(p.time), y: this.y(p.tick) });
    const price = (tick: number) => formatTick(inst, Math.round(tick));
    /** From (x0, y0) through (x1, y1) to the plot's right (or left) edge. */
    const toEdge = (x0: number, y0: number, x1: number, y1: number) => { const dx = x1 - x0; if (!dx) return { x: x1, y: y1 > y0 ? H : 0 }; const xe = dx > 0 ? W : 0, k = (xe - x0) / dx; return { x: xe, y: y0 + (y1 - y0) * k }; };
    const info: Record<string, any> = {};
    for (const d of all) {
      const pts = d.points.map(px);
      ctx.strokeStyle = d.color; ctx.fillStyle = d.color; ctx.lineWidth = d.width; ctx.setLineDash(d.dash ? [d.dash * 2, d.dash * 2] : []);
      ctx.beginPath();
      const a = d.points[0], b = d.points[1], c = d.points[2];
      switch (d.type) {
        case 'hline': ctx.moveTo(0, pts[0].y); ctx.lineTo(W, pts[0].y); break;
        case 'hray': ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(W, pts[0].y); break;
        case 'vline': ctx.moveTo(pts[0].x, 0); ctx.lineTo(pts[0].x, H); break;
        case 'trend': case 'measure': if (pts[1]) { ctx.moveTo(pts[0].x, pts[0].y); const e = d.extend && d.type === 'trend' ? toEdge(pts[0].x, pts[0].y, pts[1].x, pts[1].y) : pts[1]; ctx.lineTo(e.x, e.y); } break;
        case 'ray': if (pts[1]) { const e = toEdge(pts[0].x, pts[0].y, pts[1].x, pts[1].y); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(e.x, e.y); } break;
        case 'channel': if (pts[1]) {
          ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y);
          if (c) { const [p0, p1] = channelLine(a, b, c).map(px); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); info[d.id] = { offset: c.tick - lineTickAt(a, b, c.time) }; }
        } break;
        case 'rect': case 'vprange': if (pts[1]) { const x1 = d.extend ? W : Math.max(pts[0].x, pts[1].x), x0 = Math.min(pts[0].x, pts[1].x); ctx.rect(x0, Math.min(pts[0].y, pts[1].y), x1 - x0, Math.abs(pts[1].y - pts[0].y)); } break;
        case 'fib': case 'fibext': if (pts[1] && (d.type === 'fib' || c)) {
          const levels = d.type === 'fib' ? fibRetracement(a, b) : fibProjection(a, b, c), x0 = Math.min(...pts.map(p => p.x));
          ctx.font = FONT_SMALL;
          for (const l of levels) { const y = this.y(l.tick); ctx.moveTo(x0, y); ctx.lineTo(W, y); this.drawingLabel((l.ratio * 100).toFixed(1) + '%  ' + price(l.tick), x0 + 2, y - 2); }
          info[d.id] = levels.map(l => [l.ratio, l.tick]);
        } break;
        case 'fan': if (pts[1]) {
          const rays = fanRays(a, b); ctx.font = FONT_SMALL;
          for (const r of rays) { const q = px(r.to), e = toEdge(pts[0].x, pts[0].y, q.x, q.y); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(e.x, e.y); this.drawingLabel(r.ratio === 1 ? '100%' : (r.ratio * 100).toFixed(1) + '%', q.x + 3, q.y - 2); }
          info[d.id] = rays.map(r => [r.ratio, r.to.tick]);
        } break;
        case 'rr': if (pts[1]) this.drawRewardRisk(d, pts, info); break;
      }
      ctx.stroke(); ctx.setLineDash([]);
      if (d.type === 'rect' || d.type === 'channel') {
        ctx.globalAlpha = d.fill ?? (d.type === 'rect' ? 0.08 : 0.06);
        if (d.type === 'channel' && c) { const [p0, p1] = channelLine(a, b, c).map(px); ctx.beginPath(); ctx.moveTo(pts[0].x, pts[0].y); ctx.lineTo(pts[1].x, pts[1].y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p0.x, p0.y); ctx.closePath(); }
        if (d.type === 'rect' || c) ctx.fill(); ctx.globalAlpha = 1;
      }
      if (d.type === 'text' && d.text) { ctx.font = (d.textSize ?? 12) + 'px "Segoe UI", system-ui, sans-serif'; this.drawingLabel(d.text, pts[0].x, pts[0].y); }
      if (d.type === 'hline' || d.type === 'hray') { ctx.font = FONT_SMALL; this.drawingLabel(price(d.points[0].tick), W - 60, pts[0].y - 3); }
      if (d.type === 'measure' && pts[1]) {
        const dt = b.tick - a.tick, bars = Math.abs(this.barIndexAtTime(b.time) - this.barIndexAtTime(a.time));
        ctx.font = FONT_SMALL; ctx.fillStyle = t.text; this.drawingLabel(`${dt >= 0 ? '+' : ''}${(dt * inst.tickSize).toFixed(inst.priceDecimals)} (${Math.round(dt)} ticks, ${(dt * inst.tickSize * inst.pointValue).toFixed(0)} ${inst.currency}/ct) · ${bars} bars`, pts[1].x + 6, pts[1].y);
      }
      if (d.type === 'vprange' && pts[1]) {
        // Trades inside the time/price box (docs/CHART.md#drawings): the tape, plus minute-history bars before it.
        const p = boxProfile(a, b, this.store!.tape, this.bars), x0 = Math.min(pts[0].x, pts[1].x), w = Math.abs(pts[1].x - pts[0].x);
        let max = 1; for (const r of p.rows.values()) max = Math.max(max, r[0] + r[1] + r[2]);
        for (const [tick, row] of p.rows) { const v = row[0] + row[1] + row[2]; ctx.fillStyle = rgba(tick === p.poc ? t.poc : t.profileVolume, 0.55); ctx.fillRect(x0, this.y(tick + 0.5), w * v / max, Math.max(1, this.view.tickPx - 1)); }
        ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; this.drawingLabel(formatVolume(p.total) + (p.poc !== null ? ' · POC ' + price(p.poc) : '') + (p.history ? ' · includes minute history' : ''), x0 + 2, Math.max(pts[0].y, pts[1].y) + 12);
        info[d.id] = { total: p.total, poc: p.poc, history: p.history, rows: [...p.rows].sort((x, y) => x[0] - y[0]) };
      }
      if (d.id === this.selected) for (const p of pts) { ctx.fillStyle = t.chartBg; ctx.strokeStyle = d.color; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(p.x, p.y, 4, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); }
    }
    this.canvas.dataset.drawings = JSON.stringify(info); // inspection hook (tests, browser checks): computed levels per drawing
  }
  /** Reward / risk measurement (docs/CHART.md#drawings): zones, values per contract, ratio and which traded first. */
  private drawRewardRisk(d: Drawing, pts: { x: number; y: number }[], info: Record<string, any>) {
    const ctx = this.ctx, t = theme(), inst = this.store!.inst, [e, s, g] = d.points;
    const x0 = pts[0].x, x1 = Math.max(x0 + 80, ...pts.map(p => p.x)), ye = pts[0].y;
    if (!g) { ctx.moveTo(x0, ye); ctx.lineTo(x1, ye); ctx.moveTo(x0, pts[1].y); ctx.lineTo(x1, pts[1].y); return; }
    const rr = rewardRisk(e.tick, s.tick, g.tick, inst);
    for (const [p, color] of [[pts[1], t.candleDown], [pts[2], t.candleUp]] as [{ y: number }, string][]) { ctx.fillStyle = rgba(color, 0.12); ctx.fillRect(x0, Math.min(ye, p.y), x1 - x0, Math.abs(p.y - ye)); }
    for (const p of pts) { ctx.moveTo(x0, p.y); ctx.lineTo(x1, p.y); }
    ctx.font = FONT_SMALL; ctx.fillStyle = t.text;
    if ('error' in rr) { ctx.fillStyle = t.warn; this.drawingLabel('reward / risk: ' + rr.error, x0 + 4, ye - 4); info[d.id] = { error: rr.error }; return; }
    const ft = firstTouch(rr.side, s.tick, g.tick, e.time, this.store!.tape, this.bars), dec = inst.priceDecimals ?? 2, cur = (v: number | null) => v === null ? '' : ', ' + v.toFixed(0) + ' ' + (inst.currency || '') + '/ct';
    const lines = [(rr.side === 'long' ? 'Long' : 'Short') + ' · R:R ' + rr.ratio.toFixed(2),
      'risk ' + rr.risk.toFixed(dec) + ' (' + rr.riskTicks + ' ticks' + cur(rr.riskValue) + ')', 'reward ' + rr.reward.toFixed(dec) + ' (' + rr.rewardTicks + ' ticks' + cur(rr.rewardValue) + ')',
      ft.first === 'neither' ? 'neither traded yet' : ft.first === 'both-in-bar' ? 'both in one history bar ' + this.timeLabel(ft.time!, 60) + ' — order unknown' : ft.first + ' traded first ' + this.timeLabel(ft.time!, ft.exact ? 1 : 60) + (ft.exact ? '' : ' (minute bar)')];
    lines.forEach((l, k) => this.drawingLabel(l, x0 + 4, ye + (rr.side === 'long' ? 12 + k * 12 : -4 - (lines.length - 1 - k) * 12)));
    info[d.id] = { ...rr, first: ft.first, firstAt: ft.time, exact: ft.exact };
  }
  /** Linked crosshair: a vertical line and time label where a linked chart's cursor is (time only; prices differ between instruments). */
  private drawLinkedTime(time: number) {
    const ctx = this.octx, t = theme(), L = this.layout!;
    // Outside this chart's bars: said, not placed on the nearest bar (docs/CHART.md#inspection).
    const n = this.bars.length, inside = n > 0 && time >= this.bars[0].start && time < this.bars[n - 1].start + this.barDuration(n - 1);
    if (!inside) {
      this.overlay.dataset.linkedX = 'none';
      ctx.font = FONT_SMALL; ctx.fillStyle = t.textDim; ctx.textBaseline = 'top'; ctx.fillText('linked ' + this.timeLabel(time, 1) + ': no bar at this time', 6, L.plot.h - 16); ctx.textBaseline = 'alphabetic';
      return;
    }
    const x = this.xForTime(time);
    if (!(x >= 0 && x <= L.plot.w)) { this.overlay.dataset.linkedX = ''; return; }
    this.overlay.dataset.linkedX = String(Math.round(x)); // inspection hook: where the linked line was drawn (CSS px)
    ctx.strokeStyle = t.crosshair; ctx.lineWidth = 1; ctx.setLineDash([2, 4]); ctx.beginPath(); ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, L.time.y);
    if (this.linkedTick != null) { const y = Math.round(this.y(this.linkedTick)) + 0.5; if (y >= 0 && y <= L.plot.h) { ctx.moveTo(0, y); ctx.lineTo(L.plot.w, y); } }
    ctx.stroke(); ctx.setLineDash([]);
    ctx.font = FONT; ctx.textBaseline = 'middle'; const label = this.timeLabel(time, 1), w = ctx.measureText(label).width + 10;
    ctx.fillStyle = rgba(t.crosshair, 0.7); ctx.fillRect(x - w / 2, L.time.y + 2, w, L.time.h - 4); ctx.fillStyle = t.chartBg; ctx.textAlign = 'center'; ctx.fillText(label, x, L.time.y + L.time.h / 2); ctx.textAlign = 'left';
    // F07.04: the linked crosshair's price label, stacked with the axis tags as the chart's own crosshair label (round 7 review:
    // it sat on the last-price tag).
    if (this.linkedTick != null) { const y = this.y(this.linkedTick), lt = this.linkedTick; if (y >= 0 && y <= L.plot.h) { const m = this.stackAxisOverlay(y, () => { ctx.fillStyle = rgba(t.crosshair, 0.7); ctx.fillRect(L.axis.x + 1, y - 8, L.axis.w - 2, 16); ctx.fillStyle = t.chartBg; ctx.fillText(formatTick(this.store!.inst, lt), L.axis.x + 6, y); }); this.overlay.dataset.linkedLast = m.last == null ? '' : String(m.last); } }
    ctx.textBaseline = 'alphabetic';
  }
  /**
   * A crosshair's price label at `y` (16 px tall; `drawLabel` draws it) stacked with the price axis's tags and countdown
   * (axisItems; round 7 review): the label stays at the pointer; each tag or the countdown that would overlap it or an item
   * already placed is drawn again on the overlay moved just past it — the last-price tag towards its own price's side, the ask
   * up, the bid and the countdown down (each the other way when that leaves the plot) — after the column under its drawn place
   * is cleared, so nothing is covered and nothing shows twice. Returns where the last-price tag was drawn when moved.
   * Inspection hook: overlay.dataset.axisStack ([kind, y] of each moved item).
   */
  private stackAxisOverlay(y: number, drawLabel: () => void): { last: number | null } {
    const ctx = this.octx, L = this.layout!, t = theme(), H = L.plot.h;
    const placed: [number, number][] = [[y - 8, y + 8]], hit = (c: number, h: number) => placed.some(([p, q]) => c - h / 2 < q && c + h / 2 > p);
    const order = { last: 0, ask: 1, bid: 1, countdown: 2 } as const, items = [...this.axisItems].sort((p, q) => order[p.kind] - order[q.kind] || Math.abs(p.y - y) - Math.abs(q.y - y));
    const moved: { item: (typeof items)[number]; y: number }[] = [];
    for (const it of items) {
      let at = it.y;
      if (hit(at, it.h)) {
        const pref: -1 | 1 = it.kind === 'ask' ? -1 : it.kind === 'last' ? (it.y >= y ? 1 : -1) : 1;
        const go = (dir: -1 | 1) => { let c = it.y; for (let k = 0; k < 16 && hit(c, it.h); k++) { const bl = placed.filter(([p, q]) => c - it.h / 2 < q && c + it.h / 2 > p); c = dir > 0 ? Math.max(...bl.map(b => b[1])) + it.h / 2 : Math.min(...bl.map(b => b[0])) - it.h / 2; } return c - it.h / 2 >= 0 && c + it.h / 2 <= H && !hit(c, it.h) ? c : null; };
        at = go(pref) ?? go(pref > 0 ? -1 : 1) ?? it.y;
        if (at !== it.y) moved.push({ item: it, y: at });
      }
      placed.push([at - it.h / 2, at + it.h / 2]);
    }
    for (const m of moved) { ctx.fillStyle = t.chartBg; ctx.fillRect(L.axis.x + 1, m.item.y - m.item.h / 2, L.axis.w - 2, m.item.h); } // the column under its drawn place, cleared
    drawLabel();
    for (const m of moved) {
      const it = m.item; ctx.font = it.kind === 'countdown' ? FONT_SMALL : FONT;
      ctx.fillStyle = it.bg; ctx.fillRect(L.axis.x + 1, m.y - it.h / 2, L.axis.w - 2, it.h); ctx.fillStyle = it.fg; ctx.fillText(it.text, L.axis.x + (it.kind === 'countdown' ? 4 : 6), m.y);
    }
    ctx.font = FONT;
    this.overlay.dataset.axisStack = JSON.stringify(moved.map(m => [m.item.kind, m.y]));
    return { last: moved.find(m => m.item.kind === 'last')?.y ?? null };
  }
  /** The overlay canvas holds nothing (its last draw drew nothing): clearing it again is skipped (no canvas update to commit). */
  private overlayBlank = false;
  private renderOverlay() {
    const ctx = this.octx, t = theme(), L = this.layout; if (!L) return;
    const willDraw = !!this.zoomBox || !!(this.hover && this.store?.ready) || (this.linkedTime !== null && !!this.store?.ready);
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0); if (willDraw || !this.overlayBlank) ctx.clearRect(0, 0, L.width, L.height);
    this.overlayBlank = !willDraw;
    if (this.tooltip.style.display !== 'none') this.tooltip.style.display = 'none';
    if (this.tooltip.dataset.tpoPeriod !== '') this.tooltip.dataset.tpoPeriod = '';
    if (this.zoomBox) { const z = this.zoomBox; ctx.strokeStyle = t.crosshair; ctx.setLineDash([4, 3]); ctx.strokeRect(Math.min(z.x0, z.x1), Math.min(z.y0, z.y1), Math.abs(z.x1 - z.x0), Math.abs(z.y1 - z.y0)); ctx.setLineDash([]); }
    if (!this.hover || !this.store?.ready) {
      if (this.emittedTime !== null) { this.emittedTime = null; this.emittedTick = null; this.overlay.dataset.crosshairTime = ''; this.host.onCrosshair?.(null); }
      if (this.inspectedIndex !== -1) { this.inspectedIndex = -1; this.host.onInspect?.(null); }
      this.overlay.dataset.linkedX = '';
      if (this.linkedTime !== null && this.store?.ready) this.drawLinkedTime(this.linkedTime);
      return;
    }
    const { x, y } = this.hover; const inst = this.store.inst; let detailAt = -1;
    ctx.strokeStyle = t.crosshair; ctx.lineWidth = 1; ctx.setLineDash([3, 3]); ctx.beginPath();
    if (x < L.plot.w) { ctx.moveTo(Math.round(x) + 0.5, 0); ctx.lineTo(Math.round(x) + 0.5, L.time.y); }
    if (y < L.plot.h) { ctx.moveTo(0, Math.round(y) + 0.5); ctx.lineTo(L.plot.w, Math.round(y) + 0.5); }
    ctx.stroke(); ctx.setLineDash([]);
    ctx.font = FONT; ctx.textBaseline = 'middle';
    if (y < L.plot.h) {
      const tick = this.snapTick(this.tickAt(y));
      // Round 6 / 7 review: the crosshair's price label (at the pointer, on top) is part of the axis tag stacking — a tag or the
      // countdown it would cover is drawn again just beside it (stackAxisOverlay), so the last price and countdown stay readable.
      const moved = this.stackAxisOverlay(y, () => { ctx.fillStyle = t.crosshair; ctx.fillRect(L.axis.x + 1, y - 8, L.axis.w - 2, 16); ctx.fillStyle = t.chartBg; ctx.fillText(formatTick(inst, tick), L.axis.x + 6, y); });
      this.overlay.dataset.crosshairLast = moved.last == null ? '' : String(moved.last); // inspection hook (tests)
    }
    if (x < L.plot.w) {
      const time = this.timeForX(x), label = this.timeLabel(time, 1); const w = ctx.measureText(label).width + 10;
      ctx.fillStyle = t.crosshair; ctx.fillRect(x - w / 2, L.time.y + 2, w, L.time.h - 4); ctx.fillStyle = t.chartBg; ctx.textAlign = 'center'; ctx.fillText(label, x, L.time.y + L.time.h / 2); ctx.textAlign = 'left';
      const tick = y < L.plot.h ? this.snapTick(this.tickAt(y)) : null;
      this.crosshairTime = time; if (time !== this.emittedTime || tick !== this.emittedTick) { this.emittedTime = time; this.emittedTick = tick; this.overlay.dataset.crosshairTime = String(time); this.host.onCrosshair?.(time, { key: this.instKey(), tick }); }
      // Detached inspection (Inspector panel) and the hover details (docs/CHART.md#inspection).
      const i = Math.max(0, Math.min(this.bars.length - 1, this.indexAt(x)));
      if (i !== this.inspectedIndex) { this.inspectedIndex = i; this.host.onInspect?.(this.inspect(i)); }
      detailAt = y < L.plot.h ? i : -1;
    }
    ctx.textBaseline = 'alphabetic';
    // TPO column: the price's periods (letter, cycle, start time) — period identity on demand.
    const tpoAt = this.config.profiles.findIndex((p, k) => p.column === 'tpo' && L.profiles[k] && x >= L.profiles[k].x && x < L.profiles[k].x + L.profiles[k].w);
    // The slice under the pointer (scope "multiple": one per session; otherwise the one profile) and its profile.
    const ug = tpoAt >= 0 ? this.tpoGeom.units.find(g => x >= g.x && x < g.x + g.w) : undefined, unit = ug ? this.tpoUnitsNow()[ug.i] : undefined;
    const sg = ug?.split, inSplit = !!(unit && sg && x >= sg.x && x < sg.x + sg.w);
    // A period's name: letter (cycle), start(–end) time; composite / custom: with its session's trading date; multiple: the slice's date first.
    const tpoName = (res: TpoResult, k: number, end: boolean) => { const p = tpoKeyInfo(res, k); return (p.session ? p.session.slice(5) + ' ' : '') + p.letter + (p.cycle ? '<sub>' + (p.cycle + 1) + '</sub>' : '') + ' ' + this.timeLabel(p.startUs, 60) + (end ? '–' + this.timeLabel(p.startUs + res.periodUs, 60) : ''); };
    const head = unit && this.tpoGeom.units.length > 1 ? '[' + unit.label + '] ' : '';
    if (inSplit && sg && unit && y < L.plot.h) {
      // Split columns: the period under the pointer (identity, its prices, whether this price counts there).
      const res = unit.result, cols = this.tpoSplitOf(res), tick = Math.round(this.tickAt(y)), j = Math.floor((x - sg.x0) / sg.cell);
      if (cols.length) {
        const name = (k: number) => tpoName(res, k, true);
        let html = '';
        if (x < sg.x0 && sg.hidden) html = `${head}${sg.hidden} earlier period(s) not shown at this width (${name(cols[0].k)} … ${name(cols[sg.hidden - 1].k)}): scroll with the mouse wheel over the columns, or widen the TPO column in TPO settings. The combined profile, POC and value area include them.`;
        else if (j >= sg.count && sg.later) html = `${head}${sg.later} newer period(s) scrolled out of view (${name(cols[cols.length - sg.later].k)} … ${name(cols[cols.length - 1].k)}): scroll toward you with the mouse wheel to return to the newest.`;
        else if (j >= 0 && j < sg.count) {
          const c = cols[sg.from + j];
          // Traded volume without any located price: prices and range unknown (never 0.00–0.00); the combined coverage warning applies.
          const warn = res.notes.find(n => n.level === 'warn' && /without price detail/.test(n.text));
          html = head + (c.empty ? `<b>${name(c.k)}</b> · no bar in this period (no trades recorded or loaded there): its letter is skipped, not reused`
            : c.noPrice ? `<b>${name(c.k)}</b> · traded, but no price detail located: prices and range unknown, no TPO counted in this period<br>${formatTick(inst, tick)}: unknown (no price detail)${warn ? '<br>⚠ ' + warn.text : ''}`
            : `<b>${name(c.k)}</b> · ${c.ticks.length} price(s) ${formatTick(inst, c.low!)}–${formatTick(inst, c.high!)}<br>${formatTick(inst, tick)}: ${c.ticks.includes(tick) ? 'counted in this period' + (tick === res.poc ? ' · POC' : '') : 'not counted in this period'}`);
          this.tooltip.dataset.tpoPeriod = String(c.k);
        }
        if (html) { this.tooltip.innerHTML = html; this.tooltip.dataset.tpo = String(tick); this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.max(0, Math.min(x - 160, L.width - 220)) + 'px'; this.tooltip.style.top = Math.max(0, y - 50) + 'px'; }
      }
    } else if (unit && y < L.plot.h) {
      const res = unit.result, tick = Math.round(this.tickAt(y)), ks = res.rows.get(tick);
      if (ks) {
        const name = (k: number) => tpoName(res, k, false);
        const va = this.tpoValueAreaOf(res), vaTag = !va ? '' : tick === va.vah ? ' · VAH' : tick === va.val ? ' · VAL' : tick > va.val && tick < va.vah ? ' · in value area' : '';
        const lv = this.tpoLevelsOf(unit), run = lv?.runs.find(x => tick >= x.from && tick <= x.to);
        const ib = this.tpoIbOf(unit)?.ib, ledge = lv?.ledges.find(g => tick >= g.from && tick <= g.to);
        const lvTag = (run ? ' · ' + (run.kind === 'single' ? 'single print' : run.kind) + (lv!.provisional ? ' (provisional)' : '') : '') + (lv && tick === lv.poorHigh ? ' · poor high' : '') + (lv && tick === lv.poorLow ? ' · poor low' : '')
          + (ledge ? ' · ledge (' + ledge.count + ' TPOs, drop ' + ledge.drop + ')' : '') + (ib && tick >= ib.low && tick <= ib.high ? ' · in IB' + (ib.status !== 'completed' ? ' (' + ib.status + ')' : '') : '');
        this.tooltip.innerHTML = `${head}<b>${formatTick(inst, tick)}</b> · ${ks.length} period(s)${res.keys ? ' in ' + new Set(ks.map(k => Math.floor(k / TPO_KEY_BASE))).size + ' session(s)' : ''}${tick === res.poc ? ' · POC' : ''}${vaTag}${lvTag}<br>${ks.slice(0, 12).map(name).join(', ')}${ks.length > 12 ? ' …' : ''}`;
        this.tooltip.dataset.tpo = String(tick); this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.max(0, Math.min(x - 160, L.width - 200)) + 'px'; this.tooltip.style.top = Math.max(0, y - 50) + 'px';
      }
    }
    // Session profiles on the chart: the row under the pointer (sides, total, delta, POC / value area).
    const lg = y < L.plot.h ? [...this.layoutGeom].reverse().find(g => x >= g.x0 && x < g.x1) : undefined;
    if (lg) {
      const v = this.layoutDrawn.get(lg.id), d = v?.profiles[lg.i], rows = v?.rows[lg.i], tick = Math.round(this.tickAt(y));
      const r = rows?.find(q => tick >= q.lo && tick <= q.hi);
      if (d && r) {
        const p = d.profile, tag = (r.lo <= p.poc! && p.poc! <= r.hi ? ' · POC' : '') + (p.vah !== null && r.lo <= p.vah && p.vah <= r.hi ? ' · VAH' : '') + (p.val !== null && r.lo <= p.val && p.val <= r.hi ? ' · VAL' : '') + (r.inValue ? ' · in value area' : '');
        const sc = lg.set.layout, span = this.timeLabel(this.bars[d.first]?.start ?? d.startUs, 60) + ' – ' + this.timeLabel(this.bars[d.last]?.start ?? d.startUs, 60);
        const head = (sc === 'visible' ? 'visible bars ' + span : sc === 'swings' ? 'swing leg ' + span : sc === 'ranges' ? (lg.set.combine ? 'ranges combined from ' : 'range from ') + anchorText(d.startUs, this.store!.inst.exchange) + ' ' + this.store!.inst.exchange
          : (d.keys.length > 1 ? 'composite of ' + d.keys.length + ' sessions from ' : 'session ') + this.timeLabel(d.startUs, 86400)) + (d.developing ? ' (developing)' : '');
        const set = lg.set, nodes = v?.levels?.[lg.i]?.nodes.filter(n => n.tick >= r.lo && n.tick <= r.hi) ?? [];
        let extra = nodes.length ? ' · ' + nodes.map(n => n.kind.toUpperCase()).join(' · ') : '';
        // E04 (DEFINITIONS #e04 item 1): the leg's swings with the bars that confirmed them; the developing leg's provisional revision stated.
        if (sc === 'swings' && d.swing) {
          const sw = (q: { kind: string; price: number; index: number; confirmedAt: number }) => 'swing ' + q.kind + ' ' + formatTick(inst, q.price) + ' at ' + this.timeLabel(this.bars[q.index]?.start ?? 0, 60) + ' (confirmed by the bar of ' + this.timeLabel(this.bars[q.confirmedAt]?.start ?? 0, 60) + ')';
          extra += '<br>from ' + sw(d.swing.from) + (d.swing.to ? ' to ' + sw(d.swing.to) : '') + '<br>' + legLabel(d.swing.stats);
          if (!d.swing.to) extra += '<br>developing leg (outlined dashed): its end swing is not confirmed yet — provisional: when it is confirmed, the bars after that swing bar move to the next leg';
        }
        if (set.variant === 'ratio') { const q = rowRatio(r, set.ratioCap); extra += '<br>' + (q.ratio === null ? 'no aggressor side: no ratio' : q.ratio === Infinity ? (q.side === 'ask' ? 'ask only' : 'bid only') + ' (one-sided: no finite ratio)' : q.side ? (q.side === 'ask' ? 'ask ÷ bid ' : 'bid ÷ ask ') + q.ratio.toFixed(2) : 'ask = bid (ratio 1)'); }
        if (set.variant === 'imbalance' && rows) {
          const imb = rowImbalances(rows, set.rowTicks, set.imbRatio, set.imbMin, set.imbStack), n = Math.max(1, set.rowTicks), stacked = (runs: [number, number][]) => runs.some(([lo, hi]) => r.lo >= lo && r.lo <= hi) ? ' (stacked)' : '';
          const below = rows.find(q => q.lo === r.lo - n)?.sell ?? 0, above = rows.find(q => q.lo === r.lo + n)?.buy ?? 0;
          // An empty opposite row is judged by the zero rule (core/orderflow.mjs imbalances, default "minimum": the side
          // needs minimum × ratio), named as the footprint hover names it.
          if (imb.buy.has(r.lo)) extra += '<br>buy imbalance' + stacked(imb.stackedBuy) + ': ask ' + formatVolume(r.buy) + ' ≥ ' + set.imbRatio + ' × bid ' + formatVolume(below) + ' one row below' + (below === 0 ? ' (zero: minimum rule)' : '');
          if (imb.sell.has(r.lo)) extra += '<br>sell imbalance' + stacked(imb.stackedSell) + ': bid ' + formatVolume(r.sell) + ' ≥ ' + set.imbRatio + ' × ask ' + formatVolume(above) + ' one row above' + (above === 0 ? ' (zero: minimum rule)' : '');
          if (!imb.buy.has(r.lo) && !imb.sell.has(r.lo)) extra += '<br>no imbalance (ratio ' + set.imbRatio + ', minimum ' + set.imbMin + ')';
        }
        this.tooltip.innerHTML = `${head}<br><b>${formatTick(inst, r.lo)}${r.hi !== r.lo ? '–' + formatTick(inst, r.hi) : ''}</b>${tag}<br>bid ${formatVolume(r.sell)} · ask ${formatVolume(r.buy)}${r.unknown ? ' · no side ' + formatVolume(r.unknown) : ''} · total ${formatVolume(r.total)} · Δ ${r.delta >= 0 ? '+' : ''}${formatVolume(r.delta)}${extra}`;
        this.tooltip.dataset.vprofile = lg.id + ':' + lg.i + ':' + r.lo; this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.min(x + 14, L.width - 220) + 'px'; this.tooltip.style.top = Math.max(0, y - 60) + 'px';
        return;
      }
    }
    // Big-trade bubble under the pointer (docs/TAPE.md#bubbles).
    const bh = x < L.plot.w && y < L.plot.h ? this.bubbleHover(x, y) : '';
    if (bh) { this.tooltip.innerHTML = bh; this.tooltip.dataset.bubble = '1'; this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.min(x + 14, L.width - 260) + 'px'; this.tooltip.style.top = Math.max(0, y - 80) + 'px'; return; }
    // Options on the chart: the hedging column's row and a GEX heatmap tile (docs/CHART.md#options-on-chart); the regime strip's minute.
    const oh = y < L.plot.h ? (x >= L.plot.w ? this.hedgingHover(x, y) : this.gexHeatHover(x, y)) : '';
    if (oh) { this.tooltip.innerHTML = oh; this.tooltip.dataset.options = '1'; this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.max(0, Math.min(x + 14, L.width - 300)) + 'px'; this.tooltip.style.top = Math.max(0, y - 70) + 'px'; return; }
    if (L.regime && y >= L.regime.y && y < L.regime.y + L.regime.h && x < L.plot.w) {
      const x0 = this.regimeNow(), at = this.timeForX(x) / 1000, m = x0?.r.minutes.find((q: any) => at >= q.start && at < q.start + 60000);
      // The minute's regime is the one current at its end; none after a gap / session start until confirmed again (td-regime v2).
      // Round 7 wording: the cell shows the regime in force; the hover names the minute's own class beside it.
      const none = (q: any) => ' · regime in force: none (since ' + (q.restart === 'session' ? 'session start' : q.restart === 'gap' ? 'gap' : 'start') + (q.lastConfirmed ? '; last confirmed ' + q.lastConfirmed + ' ' + this.timeLabel(q.lastConfirmedAt * 1000, 60) : '') + ')';
      this.tooltip.innerHTML = '<b>TD Regime</b> · ' + (x0?.hover ?? '') + (m ? '<br>minute ' + this.timeLabel(m.start * 1000, 60) + ': ' + (m.status === 'no data' ? 'no data (gap)' : m.status === 'warming' ? 'warming up' : 'class ' + m.cls) + (m.regime ? ' · regime in force ' + m.regime : none(m)) : '<br>no completed minute here');
      this.tooltip.dataset.regime = m ? String(m.start) : ''; this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.min(x + 14, L.width - 260) + 'px'; this.tooltip.style.top = Math.max(0, y - 60) + 'px'; return;
    }
    // Statistics grid cell: value, definition and data flags.
    const i = this.indexAt(x);
    if (L.stats && x < L.plot.w && y >= L.stats.y && y < L.stats.y + L.stats.h && i >= 0 && i < this.bars.length) {
      const key = this.config.stats.rows[Math.floor((y - L.stats.y - 1) / STAT_ROW)];
      if (key) { this.tooltip.innerHTML = this.statHover(key, i); this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.min(x + 14, L.width - 220) + 'px'; this.tooltip.style.top = Math.max(0, y - 90) + 'px'; }
      return;
    }
    // Footprint row / bar tooltip: the row's prices (grouped rows: first–last and size), sides kept apart, imbalance and filter disclosure.
    if (x < L.plot.w && y < L.plot.h && i >= 0 && i < this.bars.length) {
      const bar = this.bars[i], tick = Math.round(this.tickAt(y)), isFp = this.config.style === 'footprint', fp = this.config.footprint;
      const rt = isFp ? this.rowTicks() : 1, key = Math.floor(tick / rt) * rt, c = isFp ? this.footprintCellsOf(i, rt) : footprintCells(bar, 1);
      const r = c.rows.get(key) ?? [0, 0, 0], [sell, buy, none] = r, f = (v: number) => formatCount(v, fp.numbers);
      const bandLines = this.confluenceBandLines(i, tick); // a Confluence band under the pointer names its members first (looks round 8)
      if (tick >= bar.low - 1 && tick <= bar.high + 1) {
        const lines = [...bandLines, `<b>${formatTick(inst, key)}${rt > 1 ? '–' + formatTick(inst, key + rt - 1) + '</b> · ' + rowTickText(inst, key, rt) : '</b>'}`,
          `Bid ${f(sell)} × Ask ${f(buy)}${none ? ' · no side ' + f(none) : ''}`, `Δ ${buy - sell >= 0 ? '+' : ''}${f(buy - sell)} · Vol ${f(sell + buy + none)}`];
        if (isFp && fp.showImbalance && fp.highlight === 'imbalance' && c.filter !== 'unavailable') {
          const imb = footprintImbalances(c.rows, fp, rt), same = fp.compare === 'horizontal';
          const below = same ? sell : c.rows.get(key - rt)?.[0] ?? 0, above = same ? buy : c.rows.get(key + rt)?.[1] ?? 0, where = (up: boolean) => same ? 'at the same price' : up ? 'one row above' : 'one row below';
          if (imb.buy.has(key)) lines.push('buy imbalance: ask ' + f(buy) + ' ≥ ' + fp.imbalanceRatio + ' × bid ' + f(below) + ' ' + where(false) + (below === 0 ? ' (zero: ' + fp.zeroPolicy + ' rule)' : ''));
          if (imb.sell.has(key)) lines.push('sell imbalance: bid ' + f(sell) + ' ≥ ' + fp.imbalanceRatio + ' × ask ' + f(above) + ' ' + where(true) + (above === 0 ? ' (zero: ' + fp.zeroPolicy + ' rule)' : ''));
        }
        if (isFp && c.filter !== 'off') lines.push(filterText(c, fp));
        if (bar.fpMissing && c.filter !== 'unavailable') lines.push('⚠ footprint incomplete: ' + formatCount(c.priced, fp.numbers) + ' of ' + formatCount(bar.volume, fp.numbers) + ' contracts have a price');
        this.tooltip.innerHTML = lines.join('<br>');
        this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.min(x + 14, L.width - (bandLines.length ? 280 : 150)) + 'px'; this.tooltip.style.top = Math.max(0, y - 50) + 'px';
      } else if (bandLines.length) { // the band beside the bar's own price range: its members alone
        this.tooltip.innerHTML = bandLines.join('<br>');
        this.tooltip.style.display = 'block'; this.tooltip.style.left = Math.min(x + 14, L.width - 280) + 'px'; this.tooltip.style.top = Math.max(0, y - 50) + 'px';
      }
    }
    // Bar details on hover (docs/CHART.md#inspection): only where no other hover text is shown.
    if (this.config.hoverDetail && detailAt >= 0 && this.tooltip.style.display === 'none') this.showHoverDetail(detailAt, x, y);
  }
  private readoutHtml = '';
  private updateReadout() {
    const s = this.store; if (!s?.ready) { this.readout.textContent = ''; this.readoutHtml = ''; return; }
    const i = this.hover && this.hover.x < this.layout.plot.w ? Math.min(this.bars.length - 1, Math.max(0, this.indexAt(this.hover.x))) : this.bars.length - 1;
    const bar = this.bars[i]; if (!bar) { this.readout.textContent = ''; this.readoutHtml = ''; return; }
    const ex = (bar as any).exact, f = (tick: number) => ex && !Number.isInteger(tick) ? exactPriceText(tick * s.inst.tickSize) : formatTick(s.inst, tick), prev = this.bars[i - 1], p = ohlcOf(bar);
    const pct = prev ? ((bar.close - prev.close) / prev.close * 100) : 0;
    const t = theme(), up = bar.close >= bar.open;
    this.readout.dataset.barStart = String(bar.start); this.readout.dataset.barEnd = String(bar.end); // inspection hook (browser checks): the bar the readout describes
    // Unknown sides read "—", never +0 (docs/CHART.md#bars); a mixed bar whose history part has no sides names its tape part's delta on hover.
    const tp = bar.mixed && bar.noAggressor && bar.tapePart && !bar.tapePart.noAggressor ? bar.tapePart : null, sgn = (v: number) => (v >= 0 ? '+' : '') + formatVolume(v);
    const delta = bar.noAggressor ? `<b class="chart-delta-unknown" title="${tp ? 'unknown: the history part has no aggressor sides; tape part Δ ' + sgn(tp.buy - tp.sell) + ' of ' + formatVolume(tp.volume) : 'unknown: no aggressor sides'}">—</b>` : `<b style="color:${bar.delta >= 0 ? t.candleUp : t.candleDown}">${sgn(bar.delta)}</b>`;
    const html = `<span>O <b>${f(p.open)}</b></span><span>H <b>${f(p.high)}</b></span><span>L <b>${f(p.low)}</b></span><span>C <b style="color:${up ? t.candleUp : t.candleDown}">${f(p.close)}</b></span><span>%<b>${pct.toFixed(2)}%</b></span><span>ΣV <b>${formatVolume(bar.volume)}</b></span><span>ΔV ${delta}</span><span class="dim">${this.timeLabel(bar.start, 1)} ${tradingDate(this.sessKey(), bar.start / 1000)}</span>${barQuality(bar)}`
      + this.markerSpans(i).map(([cls, text]) => `<span class="${cls}">${text}</span>`).join('');
    if (html !== this.readoutHtml) { this.readoutHtml = html; this.readout.innerHTML = html; const key = (html.match(/<span/g)?.length ?? 0) + '|' + this.layout.width; if (key !== this.readoutKey) { this.readoutKey = key; this.readoutH = -1; } } // unchanged text: no DOM write (layout); its height is measured again only when its items or the chart's width change
  }
  /** The data clock (docs/CHART.md#bars "Bar state"): the replay position for a replay market, else the computer's clock. Tests may replace it. */
  clock: () => number = () => this.store?.replayAt?.clockUs ?? Date.now() * 1000;
  /**
   * Readout markers of bar i (docs/CHART.md#bars, #markers): state, source, the newest bar's countdown / progress, change
   * against the previous session's last trade, overshoot, side coverage of delta bars, and a market mode that is not open.
   */
  markerSpans(i: number): [string, string][] {
    const s = this.store, bar = this.bars[i]; if (!s || !bar) return [];
    const spec = this.config.spec, ex = this.sessKey(), f = (tick: number) => formatTick(s.inst, tick), out: [string, string][] = [];
    const state = barState(spec, this.bars, i, this.clock(), ex);
    out.push(['dim chart-state', state + (bar.mixed ? ' · history + tape' : bar.history ? (spec.kind === 'period' ? ' · daily history' : ' · minute history') : '')]);
    if (i === this.bars.length - 1 && state === 'forming') out.push(['dim chart-progress', progressText(spec, bar, this.clock(), ex, f, this.builder.state())]);
    const pc = prevSessionClose(this.bars, i, us => this.sessionOf(us)) ?? prevSessionCloseFrom(this.refHistory, bar, us => this.sessionOf(us)); // a sub-minute chart's reference comes from its kept minute history (item 15)
    if (pc) { const d = bar.close - pc.tick; out.push(['dim chart-prevclose', 'vs prev close ' + f(pc.tick) + ' (' + exchangeDate(ex, pc.bar.start).slice(5) + '): ' + (d >= 0 ? '+' : '−') + (Math.abs(d) * s.inst.tickSize).toFixed(s.inst.priceDecimals ?? 2) + ' (' + (d >= 0 ? '+' : '−') + Math.abs(d / pc.tick * 100).toFixed(2) + '%)']); }
    else out.push(['dim chart-prevclose', 'prev close: not loaded']);
    const over = i < this.bars.length - 1 ? overshoot(spec, bar) : null;
    if (over) out.push(['dim chart-overshoot', 'overshoot ' + formatVolume(over) + ' (trades are never split)']);
    if (spec.kind === 'delta') { const none = bar.volume - bar.buy - bar.sell; if (none > 0) out.push(['warn chart-sides', formatVolume(none) + ' without aggressor side (not in delta)']); }
    // Halted / closed / pre-open (F06.06): the exchange calendar's state at the store's clock with the exchange's market mode
    // (it wins when received; desk/market-state.ts) when the host gives it, else the market mode alone.
    const st = this.host.marketState?.();
    if (st) { if (st.state !== 'open') out.push(['warn chart-mode', 'market ' + st.state + (st.phase ? ' · ' + st.phase : '') + (st.reason ? ' — ' + st.reason : '') + (st.source ? ' (' + st.source + ')' : '')]); }
    else { const mode = s.stats?.marketMode; if (mode && !/^(open|trading|continuous)/i.test(String(mode))) out.push(['warn chart-mode', 'market mode: ' + mode]); }
    // A silent tape while open (F06.06, TradeDesk's inference; series.ts silentTapeHalt): stated as an inference, never the exchange's state.
    if (i === this.bars.length - 1 && st && st.state === 'open') { const h = silentTapeHalt(s.tape, this.clock(), st.state, { cancelFlag: FLAG.CANCELLED }); if (h) out.push(['warn chart-halt', 'no prints for ' + h.silentSec + ' s while open (usually every ' + +h.medianGapSec.toFixed(2) + ' s) — possibly halted (inferred from a silent tape; not the exchange\'s state)']); }
    if (this.regimeShown()) { const r = this.regimeNow(); if (r && r.label) out.push(['dim chart-regime', r.label]); }
    for (const n of this.historyNotes) out.push(['dim chart-adjusted', n]);
    if (this.config.historyPrecision === 'tick') for (const n of this.tickNotes) out.push(['dim chart-tick-history', n]);
    return out;
  }

  // ---- interaction ---------------------------------------------------------------------------
  private bindEvents() {
    const el = this.overlay;
    el.addEventListener('pointermove', e => { if (this.kbCursor !== null) this.dirty = true; this.kbCursor = null; this.pointerMove(e); }); // the panes' status lines leave the cursor's bar
    el.addEventListener('pointerdown', e => this.pointerDown(e));
    el.addEventListener('pointerup', e => this.pointerUp(e));
    el.addEventListener('pointerleave', () => { this.hover = null; this.overlayDirty = true; this.updateReadout(); });
    el.addEventListener('wheel', e => this.wheel(e), { passive: false });
    el.addEventListener('dblclick', e => this.dblclick(e));
    el.addEventListener('contextmenu', e => { e.preventDefault(); this.root.dispatchEvent(new CustomEvent('chart-context', { detail: { ...this.partAt(e.offsetX, e.offsetY), x: e.clientX, y: e.clientY, tick: this.tickAt(e.offsetY), time: this.timeForX(e.offsetX), barStart: this.barStartForX(e.offsetX) } })); });
    el.tabIndex = 0; el.addEventListener('keydown', e => this.key(e));
  }
  /** A profile column's left edge or a lower pane's top edge under the pointer (±3 px). */
  edgeAt(x: number, y: number): { col?: number; pane?: number } | null {
    const L = this.layout; if (!L) return null;
    for (let k = 0; k < L.profiles.length; k++) { const r = L.profiles[k]; if (Math.abs(x - r.x) <= 3 && y < r.h) return { col: k }; }
    for (let k = 0; k < L.panes.length; k++) { const r = L.panes[k]; if (Math.abs(y - r.y) <= 3 && x < L.plot.w) return { pane: k }; }
    return null;
  }
  /** The profile column / lower pane at a point (context menu). */
  partAt(x: number, y: number): { column: number | null; pane: number | null } {
    const L = this.layout, column = L.profiles.findIndex(r => x >= r.x && x < r.x + r.w && y < r.h), pane = L.panes.findIndex(r => y >= r.y && y < r.y + r.h && x < L.plot.w + AXIS_W);
    return { column: column < 0 ? null : column, pane: pane < 0 ? null : pane };
  }
  /** Column / pane edits (F19.02): move by d places, set a width (px) or height (fraction), remove. */
  moveColumn(k: number, d: number) { const p = [...this.config.profiles], j = k + d; if (j < 0 || j >= p.length) return; [p[k], p[j]] = [p[j], p[k]]; this.setConfig({ profiles: p }); }
  setColumnWidth(k: number, w: number) { if (!this.config.profiles[k] || !Number.isFinite(w)) return; this.setConfig({ profiles: this.config.profiles.map((p, i) => i === k ? { ...p, width: Math.round(Math.max(40, Math.min(400, w))) } : p) }); }
  removeColumn(k: number) { this.setConfig({ profiles: this.config.profiles.filter((_, i) => i !== k) }); }
  movePane(k: number, d: number) { const p = [...this.config.panes], j = k + d; if (j < 0 || j >= p.length) return; [p[k], p[j]] = [p[j], p[k]]; this.setConfig({ panes: p }); }
  setPaneHeight(k: number, f: number) { if (!this.config.panes[k] || !Number.isFinite(f)) return; this.setConfig({ panes: this.config.panes.map((p, i) => i === k ? { ...p, height: Math.max(0.05, Math.min(0.6, f)) } : p) }); }
  removePane(k: number) { this.setConfig({ panes: this.config.panes.filter((_, i) => i !== k) }); }
  private region(x: number, y: number) {
    const L = this.layout;
    if (x >= L.axis.x && x < L.axis.x + L.axis.w && y < L.plot.h) return 'axis';
    if (y >= L.time.y && y < L.time.y + L.time.h && x < L.plot.w) return 'time';
    if (x < L.plot.w && y < L.plot.h) return 'plot';
    return 'other';
  }
  private pointerMove(e: PointerEvent) {
    this.hover = { x: e.offsetX, y: e.offsetY }; this.overlayDirty = true;
    const d = this.drag;
    if (d) {
      const dx = e.offsetX - d.x, dy = e.offsetY - d.y;
      if (d.kind === 'pan') {
        this.view.rightIndex = d.right - dx / this.view.spacing; if (Math.abs(dx) > 2) { this.view.follow = false; this.userView(); }
        // A clearly vertical drag pans the price too: with auto scale on it turns auto scale off (docs/CHART.md#navigation).
        if (this.config.autoScale && Math.abs(dy) > 24 && Math.abs(dy) > 2 * Math.abs(dx)) { this.manualScale(); d.top = this.view.top - dy / this.view.tickPx; d.unscaled = true; }
        if (!this.config.autoScale) { this.view.top = d.top + dy / this.view.tickPx; this.rememberScale(); }
      } else if (d.kind === 'price') {
        const factor = Math.exp(-dy / 200); this.config.autoScale = false;
        const center = d.top - (this.layout.plot.h / 2) / d.tickPx; this.view.tickPx = Math.max(this.scaleFloor(), d.tickPx * factor); this.view.top = center + (this.layout.plot.h / 2) / this.view.tickPx; this.rememberScale();
      } else if (d.kind === 'time') { this.view.spacing = Math.max(1, Math.min(400, d.spacing * Math.exp(dx / 200))); }
      else if (d.kind === 'draft' && this.draft) { this.draft.points[1] = this.anchorAt(e.offsetX, e.offsetY); }
      else if (d.kind === 'colResize') { this.config.profiles = this.config.profiles.map((p, k) => k === d.k ? { ...p, width: Math.round(Math.max(40, Math.min(400, d.w0 - dx))) } : p); this.layoutStale = true; }
      else if (d.kind === 'paneResize') { this.config.panes = this.config.panes.map((p, k) => k === d.k ? { ...p, height: Math.max(0.05, Math.min(0.6, d.h0 - dy / this.layout.height)) } : p); this.layoutStale = true; }
      else if (d.kind === 'float') { const W = this.layout.plot.w; this.config.studies = this.config.studies.map(st => st.id === d.id ? { ...st, settings: { ...st.settings, left: Math.max(0, Math.min(0.95, Math.round((d.left0 + dx / W) * 1000) / 1000)) } } : st); this.cache.studies = undefined; }
      else if (d.kind === 'zoom' && this.zoomBox) { this.zoomBox.x1 = e.offsetX; this.zoomBox.y1 = e.offsetY; }
      else if (d.kind === 'vpick' && this.zoomBox) { this.zoomBox.x1 = e.offsetX; }
      else if (d.kind === 'move') {
        // Moved by whole bar slots and whole ticks: anchors stay on bar starts and on the tick grid.
        const dSlot = Math.round(dx / this.view.spacing), dTick = Math.round(-dy / this.view.tickPx);
        d.drawing.points = d.origin.map((p: Pt, k: number) => d.handle === -1 || d.handle === k ? { time: this.timeAtSlot(Math.round(this.slotOf(p.time)) + dSlot), tick: p.tick + dTick } : p);
      }
      this.dirty = true;
    } else {
      if (this.draft && this.draftThird) { this.draft.points[2] = this.anchorAt(e.offsetX, e.offsetY); this.dirty = true; }
      this.updateReadout();
    }
    const edgeNow = this.drag ? null : this.edgeAt(e.offsetX, e.offsetY);
    el(this.overlay).style.cursor = edgeNow ? (edgeNow.col !== undefined ? 'ew-resize' : 'ns-resize') : this.tool ? 'crosshair' : this.region(e.offsetX, e.offsetY) === 'axis' ? 'ns-resize' : this.region(e.offsetX, e.offsetY) === 'time' ? 'ew-resize' : this.hitDrawing(e.offsetX, e.offsetY) ? 'move' : 'default';
  }
  private pointerDown(e: PointerEvent) {
    this.anchor = null; // the user moves the view: a pending same-instrument anchor no longer applies
    this.overlay.setPointerCapture(e.pointerId); this.overlay.focus();
    const region = this.region(e.offsetX, e.offsetY);
    // Column / pane edges resize them (docs/CHART.md#workspace-objects F19.02).
    const edge = this.edgeAt(e.offsetX, e.offsetY);
    if (edge && !this.tool) { this.drag = edge.col !== undefined ? { kind: 'colResize', k: edge.col, x: e.offsetX, y: e.offsetY, w0: this.config.profiles[edge.col].width } : { kind: 'paneResize', k: edge.pane, x: e.offsetX, y: e.offsetY, h0: this.config.panes[edge.pane!].height }; return; }
    // Profile range tool (F09.04 drag-picked ranges): a dragged time span, from the first bar's start to the last bar's end.
    if (this.tool === 'vpick' as any && region === 'plot') { this.zoomBox = { x0: e.offsetX, y0: 0, x1: e.offsetX, y1: this.layout.plot.h }; this.drag = { kind: 'vpick', x: e.offsetX, y: e.offsetY }; return; }
    if ((this.tool === 'zoom' as any || (e.altKey && !this.tool)) && region === 'plot') { this.zoomBox = { x0: e.offsetX, y0: e.offsetY, x1: e.offsetX, y1: e.offsetY }; this.drag = { kind: 'zoom', x: e.offsetX, y: e.offsetY }; return; }
    if (this.tool === 'avwap' as any && region === 'plot') { // anchored VWAP from the clicked bar (docs/STUDIES.md#vwap)
      const start = this.barStartForX(e.offsetX); this.tool = null; this.root.dispatchEvent(new CustomEvent('chart-tool', { detail: null }));
      if (start != null) this.root.dispatchEvent(new CustomEvent('chart-anchor', { detail: { barStart: start } }));
      return;
    }
    if (this.tool && region === 'plot') {
      const p = this.anchorAt(e.offsetX, e.offsetY), n = pointsNeeded(this.tool);
      // A three-point drawing: drag A → B, then click C (docs/CHART.md#drawings).
      if (this.draft && this.draftThird) { this.draft.points[2] = p; this.draftThird = false; this.commitDraft(); this.tool = null; return; }
      this.draft = { id: crypto.randomUUID(), type: this.tool, points: n === 1 ? [p] : [p, { ...p }], ...this.newDrawingStyle(this.tool) };
      if (this.tool === 'text') { const text = prompt('Note text'); if (text) { this.draft.text = text; this.commitDraft(); } else this.draft = null; this.tool = null; return; }
      if (n === 1) { this.commitDraft(); this.tool = null; return; }
      this.drag = { kind: 'draft', x: e.offsetX, y: e.offsetY }; return;
    }
    // A floating profile's title strip: drag it along the plot (F09.04; saved as its left edge share).
    const fl = region === 'plot' && !this.tool ? this.floatGeom.find(g => e.offsetX >= g.x0 && e.offsetX < g.x1 && e.offsetY >= g.y0 && e.offsetY < g.y1) : null;
    if (fl) { const st = this.config.studies.find(x => x.id === fl.id); if (st) { this.drag = { kind: 'float', id: fl.id, x: e.offsetX, y: e.offsetY, left0: fl.x0 / this.layout.plot.w }; return; } }
    const hit = region === 'plot' ? this.hitDrawing(e.offsetX, e.offsetY) : null;
    if (hit) { this.selected = hit.drawing.id; this.pushUndo(); this.drag = { kind: 'move', x: e.offsetX, y: e.offsetY, drawing: hit.drawing, handle: hit.handle, origin: hit.drawing.points.map(p => ({ ...p })) }; this.dirty = true; return; }
    if (this.selected) { this.selected = null; this.dirty = true; }
    this.drag = { kind: region === 'axis' ? 'price' : region === 'time' ? 'time' : 'pan', x: e.offsetX, y: e.offsetY, right: this.view.rightIndex, top: this.view.top, tickPx: this.view.tickPx, spacing: this.view.spacing };
  }
  private pointerUp(e: PointerEvent) {
    try { this.overlay.releasePointerCapture(e.pointerId); } catch { /* not captured */ }
    if (this.drag?.kind === 'draft' && this.draft) {
      if (pointsNeeded(this.draft.type) === 3) { this.draft.points.push({ ...this.draft.points[1] }); this.draftThird = true; this.dirty = true; } // C follows the pointer until clicked
      else { this.commitDraft(); this.tool = null; }
    }
    if (this.drag?.kind === 'vpick') {
      const r = this.pickedRange(this.zoomBox); this.zoomBox = null; this.overlayDirty = true; this.tool = null; this.root.dispatchEvent(new CustomEvent('chart-tool', { detail: null }));
      if (r) this.root.dispatchEvent(new CustomEvent('chart-pick-range', { detail: r }));
    }
    if (this.drag?.kind === 'zoom') { this.zoomTo(this.zoomBox); this.zoomBox = null; this.overlayDirty = true; if (this.tool === 'zoom' as any) { this.tool = null; this.root.dispatchEvent(new CustomEvent('chart-tool', { detail: null })); } }
    if (this.drag?.kind === 'move' || this.drag?.kind === 'float' || this.drag?.unscaled || this.drag?.kind === 'colResize' || this.drag?.kind === 'paneResize') this.host.onConfig(this.config);
    this.drag = null;
  }
  /** A three-point draft waiting for its third click. */
  private draftThird = false;
  /** Where a pointer places an anchor (docs/CHART.md#drawings): the start of the bar under it (beyond the newest bar: the slot's time by the newest bar's duration) and the nearest tick. */
  anchorAt(x: number, y: number): Pt {
    const slot = Math.floor(this.view.rightIndex - (this.layout.plot.w - this.view.spacing / 2 - x) / this.view.spacing + 0.5);
    return { time: this.timeAtSlot(slot), tick: Math.round(this.tickAt(y)) };
  }
  /** Time of a bar slot: a bar's start; past the newest bar, extrapolated by its duration; before the first, by the first's. */
  timeAtSlot(j: number) {
    const n = this.bars.length; if (!n) return Date.now() * 1000;
    if (j < 0) return this.bars[0].start + j * this.barDuration(0);
    if (j >= n) return this.bars[n - 1].start + (j - n + 1) * this.barDuration(n - 1);
    return this.bars[j].start;
  }
  /** Bar slot of a time (fractional beyond the newest bar). */
  slotOf(time: number) {
    const n = this.bars.length; if (!n) return 0;
    const last = this.bars[n - 1];
    if (time >= last.start + this.barDuration(n - 1)) return n - 1 + (time - last.start) / this.barDuration(n - 1);
    if (time < this.bars[0].start) return (time - this.bars[0].start) / this.barDuration(0);
    return this.barIndexAtTime(time);
  }
  /** A new drawing's colour / width / dash / fill / text size: the host's default style for the type, else the theme's. */
  private newDrawingStyle(type: DrawingType) {
    const st = this.host.drawingStyle?.(type);
    return { color: st?.color || theme().drawing, width: st?.width ?? 1.5, dash: st?.dash ?? 0, ...(st?.fill != null ? { fill: st.fill } : {}), ...(st?.textSize ? { textSize: st.textSize } : {}), ...(st?.extend ? { extend: true } : {}), ...(st?.name ? { style: st.name } : {}) };
  }
  /** The time span a Profile range drag covers: the start of the bar under its left end to the end of the bar under its right end (null: under 2 px or no bars). */
  pickedRange(box: { x0: number; x1: number } | null): { fromUs: number; toUs: number } | null {
    if (!box || Math.abs(box.x1 - box.x0) < 2 || !this.bars.length) return null;
    const slot = (x: number) => Math.floor(this.view.rightIndex - (this.layout.plot.w - this.view.spacing / 2 - x) / this.view.spacing + 0.5);
    const a = slot(Math.min(box.x0, box.x1)), b = slot(Math.max(box.x0, box.x1));
    const fromUs = this.timeAtSlot(a), toUs = b + 1 < this.bars.length ? this.bars[b + 1].start : this.timeAtSlot(b) + this.barDuration(Math.max(0, Math.min(this.bars.length - 1, b)));
    return toUs > fromUs ? { fromUs, toUs } : null;
  }
  /** Zoom to a selection box (docs/CHART.md#inspection): its bars fill the plot; its prices too unless thinner than 8 px. */
  zoomTo(box: { x0: number; y0: number; x1: number; y1: number } | null) {
    if (!box || Math.abs(box.x1 - box.x0) < 4) return;
    const W = this.layout.plot.w, i0 = (Math.min(box.x0, box.x1) - this.x(0)) / this.view.spacing, i1 = (Math.max(box.x0, box.x1) - this.x(0)) / this.view.spacing;
    const right = i1, count = Math.max(1, i1 - i0);
    this.view.spacing = Math.max(1, Math.min(400, W / count)); this.view.rightIndex = right - this.view.spacing / 2 / this.view.spacing; this.view.follow = false; this.userView();
    if (Math.abs(box.y1 - box.y0) >= 8) {
      const hi = this.tickAt(Math.min(box.y0, box.y1)), lo = this.tickAt(Math.max(box.y0, box.y1));
      this.manualScale(); this.view.tickPx = Math.max(this.scaleFloor(), Math.min(200, this.layout.plot.h / Math.max(1e-9, hi - lo))); this.view.top = hi; this.rememberScale(); this.host.onConfig(this.config);
    }
    this.dirty = true;
  }
  private commitDraft() {
    if (!this.draft) return; this.pushUndo();
    this.config.drawings = [...this.config.drawings, this.draft]; this.selected = this.draft.id; this.draft = null; this.draftThird = false; this.dirty = true; this.host.onConfig(this.config);
    this.root.dispatchEvent(new CustomEvent('chart-tool', { detail: null }));
  }
  private pushUndo() { this.undo.push(this.config.drawings.map(d => ({ ...d, points: d.points.map(p => ({ ...p })) }))); if (this.undo.length > 100) this.undo.shift(); this.redo = []; }
  /** The drawing (and handle; −1 the body) under a point (docs/CHART.md#drawings table). Locked drawings are not hit. */
  hitDrawing(x: number, y: number): { drawing: Drawing; handle: number } | null {
    const W = this.layout.plot.w, H = this.layout.plot.h, px = (p: Pt) => ({ x: this.xForTime(p.time), y: this.y(p.tick) });
    const near = (ax: number, ay: number, bx: number, by: number) => { const l2 = (bx - ax) ** 2 + (by - ay) ** 2; const u = l2 ? Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / l2)) : 0; return Math.hypot(ax + u * (bx - ax) - x, ay + u * (by - ay) - y) < 5; };
    const edge = (a: { x: number; y: number }, b: { x: number; y: number }) => { const dx = b.x - a.x; if (!dx) return b; const xe = dx > 0 ? W : 0; return { x: xe, y: a.y + (b.y - a.y) * (xe - a.x) / dx }; };
    const inBox = (x0: number, x1: number, y0: number, y1: number) => x >= Math.min(x0, x1) && x <= Math.max(x0, x1) && y >= Math.min(y0, y1) - 4 && y <= Math.max(y0, y1) + 4;
    for (const d of [...this.config.drawings].reverse()) {
      if (d.locked) continue;
      const pts = d.points.map(px), [a, b, c] = d.points;
      for (let k = 0; k < pts.length; k++) if (Math.hypot(pts[k].x - x, pts[k].y - y) < 7) return { drawing: d, handle: k };
      const body = { drawing: d, handle: -1 };
      switch (d.type) {
        case 'hline': if (Math.abs(pts[0].y - y) < 5) return body; break;
        case 'hray': if (Math.abs(pts[0].y - y) < 5 && x >= pts[0].x) return body; break;
        case 'vline': if (Math.abs(pts[0].x - x) < 5 && y <= H) return body; break;
        case 'trend': case 'measure': if (near(pts[0].x, pts[0].y, ...(Object.values(d.extend && d.type === 'trend' ? edge(pts[0], pts[1]) : pts[1]) as [number, number]))) return body; break;
        case 'ray': { const e = edge(pts[0], pts[1]); if (near(pts[0].x, pts[0].y, e.x, e.y)) return body; break; }
        case 'channel': { if (near(pts[0].x, pts[0].y, pts[1].x, pts[1].y)) return body; const [p0, p1] = channelLine(a, b, c).map(px); if (near(p0.x, p0.y, p1.x, p1.y)) return body; break; }
        case 'rect': case 'vprange': if (inBox(pts[0].x, d.extend ? W : pts[1].x, pts[0].y, pts[1].y)) return body; break;
        case 'fib': case 'fibext': { const ls = d.type === 'fib' ? fibRetracement(a, b) : fibProjection(a, b, c), ys = ls.map(l => this.y(l.tick)); if (inBox(Math.min(...pts.map(p => p.x)), W, Math.min(...ys), Math.max(...ys))) return body; break; }
        case 'fan': for (const r of fanRays(a, b)) { const e = edge(pts[0], px(r.to)); if (near(pts[0].x, pts[0].y, e.x, e.y)) return body; } break;
        case 'rr': { const x1 = Math.max(pts[0].x + 80, ...pts.map(p => p.x)); if (pts.some(p => x >= pts[0].x && x <= x1 && Math.abs(p.y - y) < 5)) return body; break; }
        case 'text': { const w = (d.text?.length ?? 0) * (d.textSize ?? 12) * 0.6; if (x >= pts[0].x && x <= pts[0].x + w && y <= pts[0].y + 3 && y >= pts[0].y - (d.textSize ?? 12)) return body; break; }
      }
    }
    return null;
  }
  /** The smallest manual price scale, in pixels per tick. A currency pair's grid is fine enough for a real day to run to tens of thousands of steps (USD/MXN), which 0.05 could not show. */
  private scaleFloor() { return String(this.store?.inst?.exchange) === 'FX' ? 0.0005 : 0.05; }
  private wheel(e: WheelEvent) {
    this.anchor = null; // the user moves the view: a pending same-instrument anchor no longer applies
    e.preventDefault();
    // Over split TPO columns that do not all fit: scroll them (away from you = earlier, toward you = newer), not the chart.
    const sg = this.tpoGeom.units.map(u => u.split).find(g => g && e.offsetX >= g.x && e.offsetX < g.x + g.w && e.offsetY < this.layout.plot.h);
    if (sg && (sg.hidden || sg.later) && e.deltaY) {
      // Clamped to the largest offset any drawn slice can use (n − (fit − 1)), so scrolling back responds at once after over-scrolling.
      const most = Math.max(0, ...this.tpoGeom.units.map(u => u.split ? u.split.n - Math.max(1, Math.floor((u.split.w - 6) / Math.max(1, u.split.cell)) - 1) : 0));
      this.tpoSplitOffset = Math.max(0, Math.min(most, this.tpoSplitOffset + (e.deltaY < 0 ? 1 : -1))); this.dirty = true; this.overlayDirty = true; return;
    }
    // Over side-by-side TPO sessions (scope "last N"): scroll them back (away from you) or toward the newest — the shown sessions.
    if (this.config.tpo.scope === 'multiple' && this.tpoGeom.units.length > 1 && e.deltaY && !sg && this.tpoGeom.units.some(u => e.offsetX >= u.x && e.offsetX < u.x + u.w) && e.offsetY < this.layout.plot.h) {
      const want = Math.max(0, this.tpoMultiOffset + (e.deltaY < 0 ? 1 : -1)); this.tpoMultiOffset = want; this.cache.tpo = undefined;
      const got = this.tpoScoped()?.offset ?? 0; if (got < want) this.tpoMultiOffset = got; // the loaded data ends there
      this.dirty = true; this.overlayDirty = true; return;
    }
    const region = this.region(e.offsetX, e.offsetY);
    if (e.ctrlKey || region === 'axis') {
      this.config.autoScale = false; const anchor = this.tickAt(e.offsetY), factor = Math.exp(-e.deltaY / 400);
      this.view.tickPx = Math.max(this.scaleFloor(), Math.min(200, this.view.tickPx * factor)); this.view.top = anchor + e.offsetY / this.view.tickPx; this.rememberScale();
    } else if (e.shiftKey) { this.view.rightIndex += e.deltaY / this.view.spacing * 0.5; this.view.follow = false; this.userView(); }
    else {
      const anchorIndex = this.view.rightIndex - (this.layout.plot.w - this.view.spacing / 2 - e.offsetX) / this.view.spacing;
      this.view.spacing = Math.max(1, Math.min(400, this.view.spacing * Math.exp(-e.deltaY / 500)));
      this.view.rightIndex = anchorIndex + (this.layout.plot.w - this.view.spacing / 2 - e.offsetX) / this.view.spacing;
      if (this.view.rightIndex >= this.bars.length - 1) this.view.follow = true;
      this.userView(); // the user's view now
    }
    this.dirty = true;
  }
  private dblclick(e: MouseEvent) {
    this.anchor = null; // the user moves the view: a pending same-instrument anchor no longer applies
    const region = this.region(e.offsetX, e.offsetY);
    if (region === 'axis') { this.config.autoScale = true; this.dirty = true; this.host.onConfig(this.config); }
    else if (region === 'time') { this.view.spacing = this.config.style === 'footprint' ? 90 : 8; this.dirty = true; }
    else if (region === 'plot') { const hit = this.hitDrawing(e.offsetX, e.offsetY); if (hit) this.root.dispatchEvent(new CustomEvent('chart-edit-drawing', { detail: hit.drawing })); }
  }
  /** Key → chart action (docs/CHART.md#navigation; customisable, F19.04 — set by the chart panel from the shortcut set). */
  keymap: Record<string, string> = defaultKeymap();
  private key(e: KeyboardEvent) {
    this.anchor = null; // the user moves the view: a pending same-instrument anchor no longer applies
    const combo = keyCombo(e);
    if (this.selected && this.nudgeSelected(e)) { e.preventDefault?.(); return; }
    if ((e.key === 'Delete' || e.key === 'Backspace') && this.selected) { this.pushUndo(); this.config.drawings = this.config.drawings.filter(d => d.id !== this.selected); this.selected = null; this.dirty = true; this.host.onConfig(this.config); return; }
    if (e.key === 'Escape' && this.kbCursor !== null) { this.kbCursor = null; this.hover = null; this.dirty = true; this.live.textContent = ''; this.overlayDirty = true; this.updateReadout(); return; }
    if (e.key === 'Escape') { this.tool = null; this.draft = null; this.selected = null; this.zoomBox = null; this.dirty = true; this.overlayDirty = true; this.root.dispatchEvent(new CustomEvent('chart-tool', { detail: null })); return; }
    if (e.key === 'z' && (e.ctrlKey || e.metaKey)) { this.undoDrawings(); return; }
    if (e.key === 'y' && (e.ctrlKey || e.metaKey)) { this.redoDrawings(); return; }
    // Keyboard bar cursor (F02), unless the user's shortcut set gives these keys another action.
    if (!this.keymap[combo] && e.shiftKey && ['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key) && this.bars.length) {
      e.preventDefault?.(); const cur = this.kbCursor ?? (this.hover ? Math.max(0, Math.min(this.bars.length - 1, this.indexAt(this.hover.x))) : Math.min(this.bars.length - 1, Math.floor(this.view.rightIndex)));
      this.barCursor(e.key === 'Home' ? 0 : e.key === 'End' ? this.bars.length - 1 : cur + (e.key === 'ArrowLeft' ? -1 : 1)); return;
    }
    const action = this.keymap[combo]; if (!action) return;
    e.preventDefault?.();
    if (!this.runAction(action)) this.root.dispatchEvent(new CustomEvent('chart-action', { detail: action })); // tools, presets, screenshot: the panel's
  }
  /** View actions of this chart (docs/CHART.md#navigation). false: not a view action (the panel handles it). */
  runAction(action: string): boolean {
    const v = this.view, page = Math.max(1, Math.floor(this.layout.plot.w / v.spacing));
    if (/^(pan|page)(Left|Right)$/.test(action)) this.userView(); // a horizontal move by the user replaces a kept right-edge time
    switch (action) {
      case 'panLeft': v.rightIndex -= 5; v.follow = false; break;
      case 'panRight': v.rightIndex += 5; break;
      case 'pageLeft': v.rightIndex -= page; v.follow = false; break;
      case 'pageRight': v.rightIndex += page; break;
      case 'panUp': case 'panDown': this.manualScale(); v.top += (action === 'panUp' ? 1 : -1) * this.layout.plot.h / 10 / v.tickPx; this.rememberScale(); this.host.onConfig(this.config); break;
      case 'zoomIn': v.spacing = Math.min(400, v.spacing * 1.2); break;
      case 'zoomOut': v.spacing = Math.max(1, v.spacing / 1.2); break;
      case 'latest': this.scrollToLatest(); break;
      case 'fitAll': this.fitAll(); break;
      case 'autoScale': this.config.autoScale = true; this.config.scaleView = undefined; this.host.onConfig(this.config); break;
      case 'follow': this.setFollow(!v.follow); break;
      default: return false;
    }
    this.dirty = true; return true;
  }
  /** Auto scale off, keeping the current view (a vertical pan or zoom by the user). */
  private manualScale() { if (this.config.autoScale) { this.config.autoScale = false; this.rememberScale(); } }
  /** Every bar in the plot (at least 1 px each), newest at the right margin, following. */
  fitAll() { const n = Math.max(1, this.bars.length); this.view.spacing = Math.max(1, Math.min(400, (this.layout.plot.w - this.config.rightMargin) / n)); this.view.rightIndex = this.bars.length - 1 + this.marginBars(); this.view.follow = true; this.dirty = true; this.userView(); }
  setFollow(on: boolean) { this.view.follow = on; if (on) this.view.rightIndex = this.bars.length - 1 + this.marginBars(); this.dirty = true; this.userView(); }
  /** Selected drawing: ↑/↓ one tick (Shift ten), ←/→ one bar duration (docs/CHART.md#drawings). true when handled. */
  private nudgeSelected(e: KeyboardEvent): boolean {
    const d = this.config.drawings.find(x => x.id === this.selected); if (!d || d.locked) return false;
    const step = e.shiftKey ? 10 : 1;
    let dt = 0, dk = 0;
    if (e.key === 'ArrowUp') dk = step; else if (e.key === 'ArrowDown') dk = -step;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const i = Math.max(0, this.barIndexAtTime(d.points[0].time)); dt = (e.key === 'ArrowLeft' ? -1 : 1) * this.barDuration(i); }
    else return false;
    this.pushUndo();
    this.config.drawings = this.config.drawings.map(x => x.id === d.id ? { ...x, points: x.points.map(p => ({ time: p.time + dt, tick: p.tick + dk })) } : x);
    this.dirty = true; this.host.onConfig(this.config); return true;
  }
  /** Right margin is configured in pixels so it stays sensible at any zoom. */
  private marginBars() { return Math.max(0.6, this.config.rightMargin / this.view.spacing); }
  /** Fit the footprint: wide bars and readable rows. */
  fitFootprint() { this.view.spacing = 96; this.view.rightIndex = this.bars.length - 1 + this.marginBars(); this.view.follow = true; this.dirty = true; this.userView(); }
  scrollToLatest() { this.view.follow = true; this.view.rightIndex = this.bars.length - 1 + this.marginBars(); this.dirty = true; this.userView(); }
  setCrosshairTime(time: number | null, at?: CrosshairAt) {
    const tick = at && at.key === this.instKey() ? at.tick : null; // the price only between charts of the same instrument
    if (time === this.linkedTime && tick === this.linkedTick) return; this.linkedTime = time; this.linkedTick = tick; this.overlay.dataset.linkedTick = tick == null ? '' : String(tick); this.overlay.dataset.linkedTime = time == null ? '' : String(time); this.overlayDirty = true; }
  /** Change the drawings as one undoable step (dialog edits, context-menu lines, delete-all). */
  editDrawings(next: Drawing[]) { this.pushUndo(); this.config.drawings = next; this.selected = null; this.dirty = true; this.host.onConfig(this.config); }
  undoDrawings() { const prev = this.undo.pop(); if (!prev) return false; this.redo.push(this.config.drawings); this.config.drawings = prev; this.selected = null; this.dirty = true; this.host.onConfig(this.config); return true; }
  redoDrawings() { const next = this.redo.pop(); if (!next) return false; this.undo.push(this.config.drawings); this.config.drawings = next; this.selected = null; this.dirty = true; this.host.onConfig(this.config); return true; }
  /** Swap in another instrument's drawings (not an edit: the undo history belongs to the previous instrument). */
  replaceDrawings(list: Drawing[]) { this.config.drawings = list; this.undo = []; this.redo = []; this.selected = null; this.draft = null; this.dirty = true; }
  setTool(tool: DrawingType | null) { this.tool = tool; this.draft = null; }
}

const el = (e: HTMLElement) => e;


/** Newer view fields on an older or malformed config: their defaults (docs/CHART.md#series, #bars). Changes the config in place. */
export type TimeView = { spacing: number; follow: boolean; right: { t: number; d: number } | null };
/** A saved horizontal view: spacing 1–400 px, follow, right-edge time (µs) and offset (bars); null when malformed. */
export function readTimeView(v: any): TimeView | null {
  if (!v || typeof v !== 'object' || !Number.isFinite(v.spacing) || v.spacing < 1 || v.spacing > 400 || typeof v.follow !== 'boolean') return null;
  const r = v.right; if (!v.follow && !(r && Number.isFinite(r.t) && Number.isFinite(r.d) && Math.abs(r.d) < 1e5)) return null;
  return { spacing: v.spacing, follow: v.follow, right: v.follow ? null : { t: r.t, d: r.d } };
}
export function readChartView(c: ChartConfig) {
  c.spec = readSpec(c.spec) ?? { kind: 'time', seconds: 60 };
  if (!['candles', 'footprint', 'bars', 'line', 'heatmap', 'body', 'hidden'].includes(c.style)) c.style = 'candles';
  c.seriesColor = c.seriesColor === 'delta' ? 'delta' : 'direction';
  c.volumeWidth = c.volumeWidth === true;
  c.historyPrecision = c.historyPrecision === 'tick' ? 'tick' : 'minute';
  c.tickSessions = Math.max(0, Math.min(5, Math.floor(Number(c.tickSessions) || 0))); // F06.04: earlier sessions of tick history (0 = none)
  c.hoverDetail = c.hoverDetail === true;
  c.periodDays = Number.isFinite(c.periodDays) ? Math.max(1, Math.min(3650, Math.round(c.periodDays))) : 365;
  c.heatmap = readHeatSettings(c.heatmap).settings as ChartConfig['heatmap'];
  // Step-1–4 residual fields (docs/CHART.md): absent = the default; a malformed saved value is dropped (absent again).
  const colors = readSeriesColors(c.seriesColors); if (colors) c.seriesColors = colors; else delete c.seriesColors;
  if (c.gexHeat !== undefined) { const g: any = c.gexHeat; if (g && typeof g === 'object') c.gexHeat = { enabled: g.enabled === true, opacity: Number.isFinite(Number(g.opacity)) ? Math.max(0.05, Math.min(1, Number(g.opacity))) : 0.45 }; else delete c.gexHeat; }
  if (c.continuous !== undefined && !['off', 'unadjusted', 'back', 'ratio'].includes(c.continuous as string)) delete c.continuous;
  if (c.corporate !== undefined && !['off', 'splits', 'splitsDividends'].includes(c.corporate as string)) delete c.corporate;
  if (c.regimeAlways !== undefined && typeof c.regimeAlways !== 'boolean') delete c.regimeAlways;
  if (Array.isArray(c.profiles)) c.profiles = c.profiles.map(p => p && p.settings !== undefined ? { ...p, settings: readColumnSettings(p.settings) } : p); // older saved charts get the new heatmap fields' defaults (docs/HEATMAP.md#settings)
  return c;
}

/** Default chart keys (docs/CHART.md#navigation); the shortcut set can change them (F19.04). */
export function defaultKeymap(): Record<string, string> {
  return { ArrowLeft: 'panLeft', ArrowRight: 'panRight', PageUp: 'pageLeft', PageDown: 'pageRight', ArrowUp: 'panUp', ArrowDown: 'panDown', '+': 'zoomIn', '=': 'zoomIn', '-': 'zoomOut',
    Home: 'latest', End: 'latest', f: 'fitAll', a: 'autoScale', l: 'follow' };
}
/** A key event as a shortcut name: modifiers then the key ("Ctrl+Shift+S", "Alt+1", "f"). */
export function keyCombo(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }) {
  const k = e.key.length === 1 ? e.key.toLowerCase() === e.key.toUpperCase() ? e.key : e.key.toLowerCase() : e.key;
  return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey && e.key.length > 1 ? 'Shift+' : '') + k;
}
/** A profile column's own settings (F19.02): value area 50–95 % and numbers auto / on / off; anything else is dropped. */
export function readColumnSettings(x: any): { vaPercent?: number; numbers?: 'auto' | 'on' | 'off' } {
  const out: { vaPercent?: number; numbers?: 'auto' | 'on' | 'off' } = {}; if (!x || typeof x !== 'object') return out;
  const va = Number(x.vaPercent); if (Number.isFinite(va) && va >= 50 && va <= 95) out.vaPercent = Math.round(va);
  if (['auto', 'on', 'off'].includes(x.numbers)) out.numbers = x.numbers;
  return out;
}
/** 1.2K / 3.40M / 1.10B (sign handled by the caller). */
function fmtBig(a: number) { return a >= 1e12 ? (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : a.toFixed(a >= 10 ? 0 : 2); }


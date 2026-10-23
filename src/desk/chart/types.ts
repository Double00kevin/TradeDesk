import type { BarSpec } from '../bars';
import { defaultTpoSettings, type TpoSettings } from '../tpo';
import { defaultFootprintSettings, type FootprintSettings, type FootprintMode } from '../footprint';
import { defaultResetWindow, type ResetMode, type ResetWindow } from '../resets';
import { defaultBubbleSettings, defaultSignalFilters } from '../../core/tapeflow.mjs';
import { readHeatSettings } from '../../core/heat-view.mjs';
export type BubbleSettings = { enabled: boolean; group: 'raw' | 'order' | 'window'; windowMs: number; mode: 'volume' | 'delta' | 'split'; execMin: number; execMax: number;
  threshold: number | 'auto'; autoPct: number; autoMinutes: number; autoMinSample: number; autoFloor: number; visualMax: number;
  scaling: 'sqrt' | 'linear' | 'log'; scale: number; minRadius: number; maxRadius: number; opacity: number; outline: number; showText: boolean };
export type SignalFilters = ReturnType<typeof defaultSignalFilters>;
export type { FootprintMode };

export type ChartStyle = 'candles' | 'footprint' | 'bars' | 'line' | 'heatmap' | 'body' | 'hidden';
export type PaneStudy = 'volume' | 'delta' | 'cvd' | 'cvdh' | 'trades' | 'deltaPct' | 'speed' | 'spread' | 'liqflow' | `study:${string}` | `opt:${string}`;
export type ProfileColumn = 'session' | 'visible' | 'delta' | 'book' | 'tpo' | 'htf' | 'gex' | 'layouts' | 'hedging';
/** Per-column settings (F19.02; docs/CHART.md#workspace-objects): value-area share and numbers for the session / visible / delta columns. Absent = the defaults. */
export type ColumnSettings = { vaPercent?: number; numbers?: 'auto' | 'on' | 'off' };
export type DrawingType = 'hline' | 'hray' | 'trend' | 'ray' | 'vline' | 'rect' | 'fib' | 'text' | 'measure' | 'vprange' | 'channel' | 'fibext' | 'fan' | 'rr';

export type Drawing = {
  id: string; type: DrawingType; points: { time: number; tick: number }[];
  color: string; width: number; dash: number; text?: string; extend?: boolean; locked?: boolean;
  /** Fill opacity (rectangles, channels; 0–1), text size (px) and the style it was given (docs/CHART.md#drawings). */
  fill?: number; textSize?: number; style?: string;
  /** Imported from an older annotation file: the original record (docs/CHART.md#drawings). */
  origin?: any;
};

/**
 * One study instance (docs/STUDIES.md#instances): `enabled` false = off (not computed, settings kept); `hidden` = computed
 * but not drawn; `name` replaces the generated title; `labels` false turns value labels off; `styles` per output.
 */
export type HeatmapSettings = { enabled: boolean; contrast: number; opacity: number; palette: string; scale: 'log' | 'sqrt' | 'linear'; saturation: 'auto' | 'fixed'; satPct: number; satFixed: number;
  sides: 'bidFirst' | 'sum' | 'max' | 'bid' | 'ask'; minSize: number; filterMode: 'hide' | 'remove'; maxSize: number; depthTicks: number; priceRows: number;
  timeRes: string; timeAgg: 'max' | 'mean' | 'last'; legend: boolean; coverage: boolean; regime: boolean; smoothing: 'none' | 'ema' | 'sma'; smoothN: number;
  flow: { depthTicks: number; side: 'both' | 'bid' | 'ask'; reset: 'session' | 'none' | 'anchor'; decaySec: number; anchorUs: number; series?: string } };
export type StudyConfig = { id: string; type: string; enabled: boolean; settings: Record<string, any>; name?: string; hidden?: boolean; labels?: boolean;
  styles?: Record<string, { color?: string; width?: number; dash?: number; show?: boolean }>; placeholder?: boolean };

export type ChartConfig = {
  spec: BarSpec;
  style: ChartStyle;
  /** Footprint cells, grouping, size filter, numbers, colours and imbalance rules (../footprint.ts, docs/STUDIES.md#footprint). */
  footprint: FootprintSettings;
  /** Auction prints (TradeDesk's rule, F18.02) in the footprint and volume profiles: 'include' (default, absent) or 'exclude' (./auction-bars.ts). */
  auctions?: 'include' | 'exclude';
  /** Overlay Symbol (./overlay-symbol.ts): a second instrument's prices with a stated scale mapping; null / absent = none. */
  overlay?: { key: string; mode: string; fx?: { rate: number; from: string; to: string; source: string; asOf: number } | null; color?: string } | null;
  /** Heatmap display, coverage, regime, smoothing and liquidity-flow settings (../../core/heat-view.mjs readHeatSettings, docs/HEATMAP.md). */
  heatmap: HeatmapSettings;
  /** Big-trade bubbles: grouping, mode, size filters, threshold and marker style (../../core/tapeflow.mjs, docs/TAPE.md#bubbles). */
  bubbles: BubbleSettings;
  /** Server-detected order-flow signals (our implementation, unvalidated); `filters`: E17 absorption and E18 sweep / stop-run display controls (docs/TAPE.md#signals). */
  signals: { enabled: boolean; iceberg: boolean; sweep: boolean; absorption: boolean; minSize: number; filters?: SignalFilters };
  /** Draw price alerts for this market as lines. */
  alertLines: boolean;
  studies: StudyConfig[];
  /** settings: the pane's own settings (Volume: core/volumestudy.mjs readVolumeSettings; DEFINITIONS #volume-study). */
  panes: { study: PaneStudy; height: number; settings?: Record<string, any> }[];
  profiles: { column: ProfileColumn; width: number; settings?: ColumnSettings }[];
  /** TPO column: period length (minutes from the session open), letters or blocks, observed or range-filled prices (../tpo.ts). */
  tpo: TpoSettings;
  /** Statistics grid rows (docs/STUDIES.md#bar-statistics); cotFrom: the Close Of Trade anchor (first or last print at the high / low). */
  stats: { enabled: boolean; rows: string[]; cotFrom?: 'first' | 'last' };
  autoScale: boolean;
  /** The manual price view (auto scale off): top tick and pixels per tick, restored with the layout. */
  scaleView?: { top: number; tickPx: number };
  timeZone: 'exchange' | 'local' | 'UTC';
  historyDays: number;
  /** Drawings of the instrument currently shown (prices are that instrument's ticks). */
  drawings: Drawing[];
  /** Drawings kept per instrument key ("EXCHANGE:SYMBOL") for the other instruments this chart has shown. */
  drawingsByMarket: Record<string, Drawing[]>;
  showGrid: boolean;
  rightMargin: number;
  /** Overlay reset (docs/STUDIES.md#session-reset): 'eth' each session; 'rth' also at the regular-hours open and close; 'custom' at sessionWindow's open and close. */
  sessionMode: ResetMode;
  /** The custom reset window (exchange time HH:MM), used when sessionMode is 'custom'. */
  sessionWindow: ResetWindow;
  /** Options gamma levels: source 'auto' (Schwab chains — QQQ/SPY projected onto NQ/ES — else options on the future), 'schwab' or 'cme'. */
  /** Step 8b (docs/OPTIONS.md §16): walls (TTD-V2 levels, default on), zeroGamma (spot-repriced), envelopes (major/minor), em (expected moves) — unset = off except walls; 'schwab-fop' = CME options on the future from Schwab's streamer. */
  gex: { enabled: boolean; mode: 'auto' | 'schwab' | 'cme' | 'schwab-fop'; concentrations: boolean; pockets: boolean; zeroDte: boolean; walls?: boolean; zeroGamma?: boolean; envelopes?: boolean; em?: boolean; presetAdded?: string[] };
  /** Candle / bar colour by direction or by delta (docs/CHART.md#series). */
  seriesColor: 'direction' | 'delta';
  /** Candle / bar width ∝ volume (docs/CHART.md#series). */
  volumeWidth: boolean;
  /** Time charts: provider minute history before the tick tape, or the tick tape only (docs/CHART.md#bars). */
  historyPrecision: 'minute' | 'tick';
  /** Tick precision only: earlier sessions of the provider's trade history before the tape (0–5, default 0; F06.04, DEFINITIONS #tick-history). */
  tickSessions?: number;
  /** Day / week / month charts: days of daily history to load. */
  periodDays: number;
  /** Bar details (values, source, quality, studies, execution) in a hover box over the plot (docs/CHART.md#inspection). */
  hoverDetail: boolean;
  /** Series colours chosen per element (F06.05; '' or absent = the theme's): candle bodies, wicks, no-side bars and the line. */
  seriesColors?: SeriesColors;
  /** E28 TD GEX Heatmap drawn over the price plot (docs/CHART.md#options-on-chart): off by default. */
  gexHeat?: { enabled: boolean; opacity: number };
  /** Day / week / month charts of futures: a continuous series of the product (docs/SESSIONS.md; core/roll.mjs buildContinuous) instead of the contract's own history. */
  continuous?: 'off' | 'unadjusted' | 'back' | 'ratio';
  /** Roll rule of the continuous series (adjust.ts CHART_ROLL_RULES; 'volume' = the Sessions panel's volume crossover). */
  rollRule?: string;
  /** US stocks / ETFs: the user's corporate-actions table applied to the history bars (docs/SESSIONS.md#corporate-actions). */
  corporate?: 'off' | 'splits' | 'splitsDividends';
  /** TD Regime strip also without the heatmap (docs/HEATMAP.md#regime; the heatmap's own "TD Regime strip" setting turns it off). */
  regimeAlways?: boolean;
};
export type SeriesColors = { up?: string; down?: string; wickUp?: string; wickDown?: string; neutral?: string; line?: string };

/**
 * Move the shown drawings to their instrument's slot and take out the next instrument's.
 * Keys are "EXCHANGE:SYMBOL" (null = no instrument). Returns the drawings to show next;
 * `byMarket` is updated in place. Empty lists are not stored.
 */
export function swapDrawings(byMarket: Record<string, Drawing[]>, current: Drawing[], fromKey: string | null, toKey: string | null): Drawing[] {
  if (fromKey === toKey) return current;
  if (fromKey) { if (current.length) byMarket[fromKey] = current; else delete byMarket[fromKey]; }
  const next = toKey ? byMarket[toKey] || [] : [];
  if (toKey) delete byMarket[toKey];
  return next;
}

export function defaultChartConfig(): ChartConfig {
  return {
    spec: { kind: 'time', seconds: 60 }, style: 'candles',
    footprint: defaultFootprintSettings(),
    heatmap: readHeatSettings({}).settings as HeatmapSettings,
    bubbles: defaultBubbleSettings() as BubbleSettings,
    signals: { enabled: false, iceberg: true, sweep: true, absorption: true, minSize: 0, filters: defaultSignalFilters() }, alertLines: true,
    studies: [{ id: 'vwap-1', type: 'vwap', enabled: true, settings: { bands: [1, 2], showBands: true } }],
    panes: [{ study: 'volume', height: 0.16 }],
    profiles: [{ column: 'session', width: 90 }], tpo: defaultTpoSettings(),
    stats: { enabled: false, rows: ['volume', 'delta', 'deltaPct', 'trades', 'cotHigh', 'cotLow'] },
    autoScale: true, timeZone: 'exchange', historyDays: 3, drawings: [], drawingsByMarket: {}, showGrid: true, rightMargin: 80, sessionMode: 'eth', sessionWindow: defaultResetWindow(),
    gex: { enabled: false, mode: 'auto', concentrations: true, pockets: true, zeroDte: true },
    seriesColor: 'direction', volumeWidth: false, historyPrecision: 'minute', periodDays: 365, hoverDetail: false,
  };
}

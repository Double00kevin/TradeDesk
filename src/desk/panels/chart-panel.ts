// Chart window: instrument/bar-type toolbar, left drawing toolbar, the chart canvas and
// the bottom templates bar (one-click study presets; right-click opens settings).

import { onRuntimeStudies } from '../../core/runtime-studies.mjs';
import { rollTransformPoints, rootOf } from '../../core/roll.mjs';
import { Chart } from '../chart/chart';
import { defaultChartConfig, swapDrawings, type ChartConfig, type DrawingType, type StudyConfig } from '../chart/types';
import { STUDY_DEFS, STUDY_COLORS, DASHES, addStudy, studyFormValues, studyFormFields, applyStudyForm, studyFormProblems, studyInputChoices, studyOutputs, readStyles, orderStudyPanes, toggleStudyInstance, OPTION_PANES, OPTION_PRESETS, shownGexLevel, studyUnitsText } from '../chart/study-defs';
import { parseSpec, specLabel, type BarSpec } from '../bars';
import { h, icon, menu, dialog, form, toast, type MenuItem } from '../ui';
import type { DeskContext } from '../context';
import type { MarketStore, GexResult } from '../store';
import { LINK_COLORS } from '../context';
import type { Panel } from './panel';
import { toTick, formatTick, formatVolume } from '../../core/instrument.mjs';
import { anchorText } from '../../core/vwap.mjs';
import { replayBadgeText } from './market-panel';
import { readFootprintSettings, FOOTPRINT_COLOR_PARTS } from '../footprint';
import { readBubbleSettings, readSignalFilters, WINDOW_CHOICES_MS } from '../../core/tapeflow.mjs';
import { readHeatSettings, HEAT_PALETTES } from '../../core/heat-view.mjs';
import { readReset } from '../resets';
import { STAT_DEFS } from '../studies';
import { readTpoSettings, tpoValueArea, TPO_MIN_PERIOD, TPO_MAX_PERIOD, TPO_VA_MIN, TPO_VA_MAX, TPO_MIN_WIDTH, TPO_MAX_WIDTH, TPO_MIN_SESSIONS, TPO_MAX_SESSIONS, TPO_MAX_PIECES, TPO_MIN_SINGLE, TPO_MAX_SINGLE, TPO_MIN_LEDGE, TPO_MAX_LEDGE, TPO_MAX_NAKED, TPO_MAX_IB_PERIODS, parseClock } from '../tpo';
import { ibExactPrice, type IbTime } from '../ib';
import { styleNames, saveStyle, setDefaultStyle, defaultStyleFor, withStyle, styleOf, copyDrawings, clipboardText, incoming, styleList, renameStyle, deleteStyle } from './drawing-tools';
import { exportAnnotations, instKey } from '../chart/drawings';
import { loadLibrary, putItem, saveLibrary } from '../library';
import { templateBody, templatePatch, PRESET_SLOTS, readPresetSlot, rememberFor, readShortcuts, assignShortcut, SHORTCUT_ACTIONS } from '../templates';
import { defaultKeymap, keyCombo as keyComboOf } from '../chart/chart';
import { captionText, barsCsv, composeImage } from '../chart/export';
import { barState } from '../chart/series';
import { theme } from '../theme';
import { drawingConditions, drawingAlertParams, drawingAlertUpdates, chartStudyAlert, alertValueIsPrice, bandPair, optionPaneAlertStudy, alertOutputProvisional } from '../alert-rules';
import { alertBarsOfSpec, alertBarSpecText } from '../../core/synthbars.mjs';
import { STUDY_CONDITIONS } from '../../core/conditions.mjs';
import { outputUnit, isPriceUnit, SOURCE_UNITS } from '../../core/studylib.mjs';
import { unpackChain, anchorChain } from '../../core/gex.mjs';
import { readActions } from '../../core/corporate-actions.mjs';
import { rollCalendar } from '../../core/roll.mjs';
import { tradingDate } from '../../core/session.mjs';
import { deskCalendar } from '../calendar-install';
import { marketStateOf, storeClockMs } from '../market-state';
import { domClockUs } from '../dom';
import { continuousHistoryOf, chartRollRule, CHART_ROLL_RULES } from '../chart/adjust';
import { gammaChoiceOf, optionPastRange } from '../chart/options-chart';
import { readOverlaySettings, overlayMarketId, OVERLAY_MODES } from '../chart/overlay-symbol';
import { AUCTION_RULE_TEXT } from '../../core/auctions.mjs';
import { readVolumeSettings, VOLUME_COLOURS } from '../../core/volumestudy.mjs';
import { capabilityMatrix, SCHWAB_BOOK_LABEL } from '../../core/capabilities.mjs';
import { sourceOf, observedFor } from '../instrument-info';
import { readColumnSettings } from '../chart/chart';
import { holdWhileShown } from '../hidden-release';

/** The heatmap dialog's book projection (F12.01; core/heat-view.mjs projectColumn by each column's recorded MBP range). */
export const HEAT_BOOK_FIELD = { key: 'book', label: 'Book levels drawn', type: 'select' as const, options: [['all', 'All recorded levels (MBP and MBO)'], ['mbp', 'Market by price only'], ['mbo', 'Market by order only (beyond the MBP range)']] as [string, string][],
  hint: 'Each 2 s / 250 ms column records which levels came from the MBP book; levels beyond it are MBO. Columns from before MBO was ready have no MBO levels, so "MBO only" is empty there (never filled from later data).' };

const SPECS = ['5s', '15s', '30s', '1m', '2m', '3m', '5m', '10m', '15m', '30m', '1h', '4h', '1D', '1W', '1Mo', '100T', '250T', '500T', '1000T', '500V', '1000V', '5000V', '4R', '8R', '16R', '4Rk', '8Rk', '8/4VB', '16/8VB', '4x3PF', '8x3PF', '4x3PFc1m', '500Δ', '1000Δ'];
const TOOLS: [DrawingType | 'cursor' | 'zoom' | 'avwap' | 'vpick', string][] = [['cursor', 'Select / pan'], ['hline', 'Horizontal line'], ['hray', 'Horizontal ray'], ['trend', 'Trend line'], ['ray', 'Ray'], ['vline', 'Vertical line'], ['rect', 'Rectangle'], ['fib', 'Fibonacci retracement'], ['measure', 'Measure (price / ticks / bars)'], ['vprange', 'Volume profile of a time / price box'], ['text', 'Text note'], ['channel', 'Parallel channel (drag A→B, click C)'], ['fibext', 'Fibonacci projection (drag A→B, click C)'], ['fan', 'Price fan (1/3, 1/2, 2/3, 1)'], ['rr', 'Reward / risk measurement (drag entry → stop, click target; analysis only)'], ['zoom', 'Zoom selection (or Alt-drag)'], ['avwap', 'Anchored VWAP: click the bar to anchor at'], ['vpick', 'Profile range: drag across bars to add a session-profile range']];

/** Template presets shown in the bottom bar. Each toggles a coherent set of settings. */
type Preset = { id: string; label: string; title: string; active: (c: ChartConfig) => boolean; toggle: (c: ChartConfig, on: boolean) => Partial<ChartConfig> };
const PRESETS: Preset[] = [
  { id: 'ofba', label: 'OF-B/A', title: 'Footprint: bid × ask with imbalances', active: c => c.style === 'footprint' && c.footprint.mode === 'bidask',
    toggle: (c, on) => on ? { style: 'footprint', footprint: { ...c.footprint, mode: 'bidask' } } : { style: 'candles' } },
  { id: 'ofdv', label: 'OF-ΔV', title: 'Footprint: delta and volume per price', active: c => c.style === 'footprint' && c.footprint.mode === 'deltaVolume',
    toggle: (c, on) => on ? { style: 'footprint', footprint: { ...c.footprint, mode: 'deltaVolume' } } : { style: 'candles' } },
  { id: 'ofvp', label: 'OF-VP', title: 'Footprint: volume profile per bar', active: c => c.style === 'footprint' && c.footprint.mode === 'volume',
    toggle: (c, on) => on ? { style: 'footprint', footprint: { ...c.footprint, mode: 'volume' } } : { style: 'candles' } },
  { id: 'ofd', label: 'OF-Δ', title: 'Footprint: delta per price', active: c => c.style === 'footprint' && c.footprint.mode === 'delta',
    toggle: (c, on) => on ? { style: 'footprint', footprint: { ...c.footprint, mode: 'delta' } } : { style: 'candles' } },
  { id: 'ofp', label: 'OF-P', title: 'Footprint: buy/sell profile per bar', active: c => c.style === 'footprint' && c.footprint.mode === 'profile',
    toggle: (c, on) => on ? { style: 'footprint', footprint: { ...c.footprint, mode: 'profile' } } : { style: 'candles' } },
  { id: 'heat', label: 'HEAT', title: 'Liquidity heatmap', active: c => c.heatmap.enabled, toggle: (c, on) => ({ heatmap: { ...c.heatmap, enabled: on } }) },
  { id: 'bub', label: 'BIG-T', title: 'Big trades (aggregated aggressive orders)', active: c => c.bubbles.enabled, toggle: (c, on) => ({ bubbles: { ...c.bubbles, enabled: on } }) },
  { id: 'vwap', label: 'VWAP', title: 'Session VWAP with deviation bands', active: c => c.studies.some(s => s.type === 'vwap' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'vwap', on, { bands: [1, 2], showBands: true }) }) },
  { id: 'svp', label: 'S-VP', title: 'Session volume profile column', active: c => c.profiles.some(p => p.column === 'session'), toggle: (c, on) => ({ profiles: toggleColumn(c, 'session', on) }) },
  { id: 'vvp', label: 'V-VP', title: 'Visible-range volume profile (overlay)', active: c => c.studies.some(s => s.type === 'vpvisible' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'vpvisible', on, { width: 0.22 }) }) },
  { id: 'dp', label: 'D-P', title: 'Session delta profile column', active: c => c.profiles.some(p => p.column === 'delta'), toggle: (c, on) => ({ profiles: toggleColumn(c, 'delta', on) }) },
  { id: 'book', label: 'BOOK', title: 'Resting liquidity column (market depth)', active: c => c.profiles.some(p => p.column === 'book'), toggle: (c, on) => ({ profiles: toggleColumn(c, 'book', on) }) },
  { id: 'stats', label: 'STATS', title: 'Per-bar statistics grid', active: c => c.stats.enabled, toggle: (c, on) => ({ stats: { ...c.stats, enabled: on } }) },
  { id: 'cvd', label: 'CVD', title: 'Cumulative delta pane', active: c => c.panes.some(p => p.study === 'cvd'), toggle: (c, on) => ({ panes: on ? [...c.panes, { study: 'cvd', height: 0.16 }] : c.panes.filter(p => p.study !== 'cvd') }) },
  { id: 'ib', label: 'IB', title: 'Initial Balance: opening-window high / low / range (right-click: settings and coverage)', active: c => c.studies.some(s => s.type === 'ib' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'ib', on, { session: 'rth', minutes: 60, extend: true, color: '' }) }) },
  { id: 'vpl', label: 'VP-LAY', title: 'Session volume profiles on the chart: latest, each session or composite; volume, bid, ask, bid/ask or delta (right-click: status and coverage)', active: c => c.studies.some(s => s.type === 'vprofiles' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'vprofiles', on, { ...STUDY_DEFS.vprofiles.defaults }) }) },
  { id: 'plv', label: 'P-LVL', title: 'Profile levels: developing POC / value area, naked POCs of earlier sessions, volume nodes (right-click: status and coverage)', active: c => c.studies.some(s => s.type === 'plevels' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'plevels', on, { ...STUDY_DEFS.plevels.defaults }) }) },
  { id: 'lvl', label: 'LEVELS', title: 'Prior session high/low/close and open', active: c => c.studies.some(s => s.type === 'session' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'session', on, {}) }) },
  { id: 'sig', label: 'SIGNALS', title: 'Iceberg / sweep / absorption markers (TradeDesk detectors, unvalidated)', active: c => Boolean(c.signals?.enabled), toggle: (c, on) => ({ signals: { ...c.signals, enabled: on } }) },
  { id: 'spd', label: 'SPEED', title: 'Book speed pane (order book updates per second)', active: c => c.panes.some(p => p.study === 'speed'), toggle: (c, on) => ({ panes: on ? [...c.panes, { study: 'speed', height: 0.12 }] : c.panes.filter(p => p.study !== 'speed') }) },
  { id: 'imbt', label: 'IMB-T', title: 'Imbalance tracker: stacked-imbalance zones extended until revisited', active: c => c.studies.some(s => s.type === 'imbtracker' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'imbtracker', on, {}) }) },
  { id: 'uat', label: 'UA-T', title: 'Unfinished auction tracker: open unfinished highs/lows', active: c => c.studies.some(s => s.type === 'uatracker' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'uatracker', on, { openOnly: true }) }) },
  { id: 'tpo', label: 'TPO', title: 'TPO / market profile column (period, letters or blocks: right-click for TPO settings)', active: c => c.profiles.some(p => p.column === 'tpo'), toggle: (c, on) => ({ profiles: toggleColumn(c, 'tpo', on) }) },
  { id: 'gex', label: 'GAMMA', title: 'Options gamma levels (call resistance, put support, 0-cross, peak, concentrations, air pockets)', active: c => Boolean(c.gex?.enabled), toggle: (c, on) => ({ gex: { ...c.gex, enabled: on } }) },
  { id: 'gexp', label: 'GEX-P', title: 'Net GEX by strike column', active: c => c.profiles.some(p => p.column === 'gex'), toggle: (c, on) => ({ profiles: toggleColumn(c, 'gex', on) }) },
  { id: 'htf', label: 'HTF', title: 'Higher-timeframe candle highlight', active: c => c.studies.some(s => s.type === 'htf' && s.enabled), toggle: (c, on) => ({ studies: toggleStudy(c, 'htf', on, { seconds: 3600 }) }) },
];
/** Rows the per-bar statistics grid can show (all computed by studies.ts barStats). */
/** Statistics grid rows in their standard order (definitions: ../studies STAT_DEFS, docs/STUDIES.md#bar-statistics). */
const STAT_ROWS: [string, string][] = Object.entries(STAT_DEFS).map(([k, d]) => [k, d.label]);
/** A single-instance study on / off: off keeps the instance (settings, name, styles) turned off (docs/STUDIES.md#instances). */
function toggleStudy(c: ChartConfig, type: string, on: boolean, settings: Record<string, any>) {
  return toggleStudyInstance(c.studies, type, on, settings, type + '-' + Date.now());
}
function toggleColumn(c: ChartConfig, column: any, on: boolean) {
  const others = c.profiles.filter(p => p.column !== column);
  return on ? [...others, { column, width: column === 'book' || column === 'hedging' ? 110 : column === 'tpo' ? 130 : column === 'layouts' ? 160 : 90 }] : others;
}

/** Intraday days a chart may ask for: Schwab's bigger bars reach about 250 days, while 60 stays the limit elsewhere, so a chart set long and moved to another feed is not a huge request. */
const SCHWAB_HISTORY_DAYS = 260;
export function intradayHistoryDays(id: string, wanted: number) { return Math.min(wanted, String(id).startsWith('schwab|') ? SCHWAB_HISTORY_DAYS : 60); }
/**
 * The bar size to ask a feed for. Feeds line their bars up with the clock (measured on Rithmic and Schwab, November 3), a chart bar counts from
 * the session open unless its size divides the hour, and each row lands whole in one chart bar. So the size must divide the chart's size, the
 * hour and, where the chart counts from the open, the open's minutes past the hour: 45 minutes asks for 15, 75 for 15, 120 for 60, 7 for 1, and
 * from Eurex's 01:10 open 45 asks for 5. A row that crossed a chart bar's edge would put its prices and volume in the wrong bar.
 */
export function historyPeriod(minutes: number, sessionOpenS = 0) {
  if (!Number.isInteger(minutes) || minutes <= 0) return Math.min(60, minutes);
  const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x), hourly = gcd(minutes, 60);
  return 60 % minutes === 0 ? hourly : gcd(hourly, Math.floor(sessionOpenS / 60) % 60);
}
/** The history request of a chart. History ends at a session open (chart/history.ts historyEndS), which is the open the chart counts from; a replay's store holds its first event until the first print, so the store's own start is not used. */
export function chartBarsRequest(id: string, wanted: number, seconds: number, end: number, profile: boolean) {
  const daily = seconds >= 86400, start = end - (daily ? wanted : intradayHistoryDays(id, wanted)) * 86400;
  return { id, type: daily ? 'daily' : 'minute', period: daily ? 1 : historyPeriod(seconds / 60, end), start, end, profile, startDate: ymd(start), endDate: ymd(end) };
}

export function createChartPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const config: ChartConfig = { ...defaultChartConfig(), ...(state.config || {}) };
  config.gex = { ...defaultChartConfig().gex, ...(config.gex || {}) }; config.signals = { ...defaultChartConfig().signals, ...(config.signals || {}) };
  config.bubbles = readBubbleSettings(config.bubbles) as ChartConfig['bubbles']; config.signals.filters = readSignalFilters(config.signals.filters); // older charts: new fields get their defaults
  const tpoRead = readTpoSettings(config.tpo); config.tpo = tpoRead.settings; // saved TPO settings; anything malformed is reported (below) and replaced by the default
  // Footprint and session-reset settings: older charts get the new fields' defaults; malformed values are reported (below) and replaced.
  const fpRead = readFootprintSettings(config.footprint); config.footprint = fpRead.settings;
  const resetRead = readReset(config.sessionMode, config.sessionWindow); config.sessionMode = resetRead.mode; config.sessionWindow = resetRead.window;
  config.stats = { ...defaultChartConfig().stats, ...(config.stats || {}) }; if (config.stats.cotFrom !== 'last') config.stats.cotFrom = 'first';
  // Drawings belong to an instrument. Older saved charts kept one list: it belongs to the instrument they showed.
  config.drawingsByMarket = { ...(config.drawingsByMarket || {}) };
  const instrumentKey = (id: string | null) => id ? id.split('|')[1] || null : null;
  if (state.preset === 'footprint' && !state.config) { config.style = 'footprint'; config.spec = { kind: 'time', seconds: 300 }; }
  if (state.preset === 'heatmap' && !state.config) { config.style = 'heatmap'; config.heatmap.enabled = true; config.bubbles.enabled = true; config.spec = { kind: 'time', seconds: 15 }; config.panes = []; config.profiles = [{ column: 'book', width: 110 }]; }
  let marketId: string | null = state.marketId || null, linkGroup: string = state.link || 'green';
  // This chart's own inspection channel (an Inspector bound to this chart; used for an unlinked chart, October 21 fix 4). Saved with the chart.
  if (typeof state.inspectId !== 'string' || !state.inspectId) state.inspectId = 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const inspectChannel = 'chart:' + state.inspectId;
  let watch: { store: MarketStore; release: () => void } | null = null;
  let capMemo: { status: any; key: string; m: any } | null = null; // the capability matrix of the 1 Hz status (F17.03)

  const root = h('div', { class: 'panel chart-panel', doc });
  const symbolBtn = h('button', { class: 'tb-symbol', title: 'Select instrument', doc }, '—');
  const specBtn = h('button', { class: 'tb-select', title: 'Bar type', doc }, specLabel(config.spec));
  const styleBtn = h('button', { class: 'tb-select', title: 'Chart style', doc }, config.style);
  const badge = h('span', { class: 'source-badge', doc });
  const linkChip = h('button', { class: 'link-chip', title: 'Symbol link group', doc });
  const toolbar = h('div', { class: 'chart-toolbar', doc },
    h('button', { class: 'icon-button', html: '', doc, title: 'Chart menu', onclick: (e: MouseEvent) => chartMenu(e.currentTarget as HTMLElement) }, icon('menu', '', doc)),
    symbolBtn, specBtn, styleBtn, badge,
    h('span', { class: 'tb-spacer', doc }),
    h('button', { class: 'icon-button', title: 'Heatmap', doc, onclick: () => apply({ heatmap: { ...chart.config.heatmap, enabled: !chart.config.heatmap.enabled } }) }, icon('heat', '', doc)),
    h('button', { class: 'icon-button', title: 'Big trades', doc, onclick: () => apply({ bubbles: { ...chart.config.bubbles, enabled: !chart.config.bubbles.enabled } }) }, icon('bubble', '', doc)),
    h('button', { class: 'icon-button', title: 'Fit footprint', doc, onclick: () => chart.fitFootprint() }, icon('fit', '', doc)),
    h('button', { class: 'icon-button', title: 'Scroll to latest (End)', doc, onclick: () => chart.scrollToLatest() }, icon('latest', '', doc)),
    h('button', { class: 'icon-button', title: 'Save image (PNG; Chart menu → Export: caption, clipboard, CSV)', doc, onclick: () => void screenshot() }, icon('camera', '', doc)),
    h('button', { class: 'icon-button', title: 'Chart settings', doc, onclick: () => void settingsDialog() }, icon('settings', '', doc)),
    linkChip);
  const tools = h('div', { class: 'draw-tools', doc });
  const toolButtons = new Map<string, HTMLElement>();
  for (const [id, label] of TOOLS) {
    const b = h('button', { class: 'tool' + (id === 'cursor' ? ' active' : ''), title: label, doc, onclick: () => setTool(id === 'cursor' ? null : id) }, id === 'vpick' ? h('span', { class: 'icon', doc, style: { fontSize: '10px', fontWeight: '700' } }, 'VP↔') : icon(id, '', doc));
    toolButtons.set(id, b); tools.append(b);
  }
  tools.append(h('span', { class: 'tool-sep', doc }),
    h('button', { class: 'tool', title: 'Undo drawing change (Ctrl+Z)', doc, onclick: () => chart.undoDrawings() }, '↶'),
    h('button', { class: 'tool', title: 'Redo drawing change (Ctrl+Y)', doc, onclick: () => chart.redoDrawings() }, '↷'),
    h('button', { class: 'tool', title: 'Delete all drawings on this instrument (undoable)', doc, onclick: () => { if (chart.config.drawings.length && confirm('Delete all drawings on this instrument?')) chart.editDrawings([]); } }, icon('trash', '', doc)));
  const area = h('div', { class: 'chart-area', doc });
  const templates = h('div', { class: 'templates-bar', doc });
  root.append(toolbar, h('div', { class: 'chart-body', doc }, tools, area), templates);

  const chart = new Chart(area, config, {
    drawingStyle: type => defaultStyleFor(type),
    requestHistory: async (store, wanted, seconds, end, opts) => {
      const req = chartBarsRequest(store.id, wanted, seconds, end, opts?.profile ?? seconds < 86400);
      const r: any = await ctx.conn.request('bars', req, 300000);
      const rows: any = r.rows || []; if (r.refused != null) rows.refused = r.refused; // the provider refused (chart history notes)
      rows.askedDays = (req.end - req.start) / 86400; // the window asked after the desk's own cap (intradayHistoryDays), for the notes
      return rows;
    },
    capabilities: () => {
      if (!marketId || !watch) return null;
      const st = ctx.stores.status, key = marketId + '|' + (watch.store.inst as any).key;
      if (capMemo && capMemo.status === st && capMemo.key === key) return capMemo.m;
      const { source, recordedFrom } = sourceOf(marketId, st), m = capabilityMatrix(source, watch.store.inst, observedFor(marketId, st), recordedFrom);
      capMemo = { status: st, key, m }; return m;
    },
    requestTickHistory: async (store, sessions) => { const r: any = await ctx.conn.request('tick-history', { id: store.id, sessions }, 1600000); return r; },
    requestSymbolHistory: async (store, symbol, wanted, seconds, end) => {
      const r: any = await ctx.conn.request('bars', chartBarsRequest(store.id.split('|')[0] + '|' + store.inst.exchange + ':' + symbol, wanted, seconds, end, seconds < 86400), 300000);
      return r.rows || [];
    },
    onConfig: c => { state.config = c; renderTemplates(); syncGex(); syncOverlay(); syncDrawingAlerts(); },
    onCrosshair: (time, at) => ctx.setCrosshair(linkGroup, time, onCrosshair, at),
    onInspect: info => { if (linkGroup !== 'none') ctx.setInspect(linkGroup, info); ctx.setInspect(inspectChannel, info); },
    markers: () => ctx.markersFor(marketId),
    gex: (): GexResult | null => { const g = (marketId && ctx.stores.gex.get(marketId)) || null; return g && { ...g, levels: g.levels.filter(l => shownGexLevel(l.kind, chart.config.gex)) }; }, // level groups (step 8b)
    gexPending: () => gexRelease != null, // watching, no answer yet (the chart's gamma feature is loading, not disabled)
    // Options studies on the chart (docs/CHART.md#options-on-chart): the chain behind the hedging column and the E28 buckets, loaded below.
    optionChain: () => { pollOptions(); return optionChain; }, // polled from the draw: a new gamma stamp or replay minute redraws the chart
    gexHeat: () => { pollOptions(); return gexHeatReply; },
    optionHistory: fromMs => optionHistory(fromMs),
    overlayStore: () => overlayWatch?.store ?? null,
    gammaChoice: () => ctx.gammaChoice?.(marketId) ?? null,
    marketState: () => watch ? marketStateOf(watch.store) : null,
    dataClockUs: () => domClockUs(marketId, watch?.store.replayAt?.clockUs, ctx.replayOf(marketId)?.clockUs, Date.now()), // TD Regime freshness (the DOM's data clock)
    corporateActions: () => { try { return readActions(JSON.parse(localStorage.getItem('tradedesk.desk.corporateActions') || '[]')).actions; } catch { return []; } },
    continuousHistory: (store, mode, days, end, opts) => continuousHistory(store, mode, days, end, opts),
    alertLevels: () => {
      const inst = watch?.store.inst; if (!inst || !marketId) return [];
      return ctx.stores.alertRules.filter(r => r.enabled && r.kind === 'price' && r.market === marketId).map(r => ({ tick: toTick(inst, r.params.price), label: (r.note || 'Alert') + ' ' + formatTick(inst, toTick(inst, r.params.price)) }));
    },
  });
  // ---- option chain and GEX heatmap for the chart (hedging column, E28 overlay) ------------------------------------------
  // Live: the chain is fetched again when the gamma result's capture changes; a replay: once per replay-clock minute (the
  // server caps its capture at the clock). The heatmap: once a minute live, once per replay-clock minute.
  let optionChain: any = null, chainKey = '', chainLoading = 0, gexHeatReply: any = null, heatKey = '', heatLoading = 0;
  const wantsChain = () => chart.config.profiles.some(p => p.column === 'hedging'), wantsHeat = () => !!chart.config.gexHeat?.enabled;
  function pollOptions() {
    if (!marketId || !watch) return;
    const replay = marketId.startsWith('replay-'), clockMin = Math.floor((watch.store.replayAt?.clockUs ?? 0) / 60e6), g = ctx.stores.gex.get(marketId);
    // The gamma panel's selection (when one shows this market) decides the heatmap request; the chain reply is the whole chain
    // (the column selects from it), so only the heatmap is fetched again when the selection changes.
    const choice = gammaChoiceOf(ctx.gammaChoice?.(marketId) ?? null);
    if (wantsChain()) {
      const want = marketId + '|' + (replay ? clockMin : String(g?.stamp ?? g?.capturedAt ?? '') + Math.floor(Date.now() / 300e3));
      if (want !== chainKey) { chainKey = want; const id = marketId, n = ++chainLoading;
        void ctx.stores.requestChain(id, null).then(r => { if (n !== chainLoading || id !== marketId) return; optionChain = r && r.chain ? { ...r, chain: anchorChain(Array.isArray(r.chain.contracts) ? r.chain : unpackChain(r.chain))} : r; chart.invalidate(); })
          .catch(e => { if (n === chainLoading) { optionChain = { chain: null, note: (e as Error).message }; chart.invalidate(); } }); }
    } else if (optionChain) { optionChain = null; chainKey = ''; }
    if (wantsHeat()) {
      const want = marketId + '|' + (replay ? clockMin : Math.floor(Date.now() / 60e3) + String(g?.stamp ?? '')) + '|' + JSON.stringify(choice.sel);
      if (want !== heatKey) { heatKey = want; const id = marketId, n = ++heatLoading, clock = watch.store.replayAt?.clockUs;
        void ctx.stores.conn.request('gex-heatmap', { id, sel: choice.sel, bucketMs: 300000, until: replay && clock ? Math.floor(clock / 1000) : null }, 30000)
          .then((r: any) => { if (n !== heatLoading || id !== marketId) return; gexHeatReply = r; chart.invalidate(); })
          .catch(e => { if (n === heatLoading) { gexHeatReply = { buckets: [], note: (e as Error).message }; chart.invalidate(); } }); }
    } else if (gexHeatReply) { gexHeatReply = null; heatKey = ''; }
  }
  // Option panes over earlier days (residuals-final item 2; docs/OPTIONS.md §15): the server's capture-based series of the days
  // before the data clock's New York day that the chart shows (gex-series, ≤ 3 days, a replay capped at its clock by the
  // server). Asked again when the range changes (the chart's first bar, the clock's day) — past days do not change.
  let optionPast: { series: any; note?: string } | null = null, pastKey = '', pastLoading = 0;
  function optionHistory(fromMs: number) {
    if (!marketId || !watch || !chart.config.panes.some(p => p.study.startsWith('opt:'))) return null;
    const replay = marketId.startsWith('replay-'), clockMs = replay ? Math.floor((watch.store.replayAt?.clockUs ?? 0) / 1000) : Date.now();
    const range = replay && !watch.store.replayAt ? null : optionPastRange(fromMs, clockMs);
    const want = range ? marketId + '|' + Math.floor(range.from / 60e3) + '|' + range.until : '';
    if (want !== pastKey) {
      pastKey = want; optionPast = null; const id = marketId, n = ++pastLoading;
      if (range) void ctx.stores.conn.request('gex-series', { id, from: range.from, until: range.until }, 30000)
        .then((r: any) => { if (n !== pastLoading || id !== marketId) return; optionPast = { series: r?.series ?? null, note: r?.note || '' }; chart.invalidate(); })
        .catch(e => { if (n === pastLoading) { optionPast = { series: null, note: (e as Error).message }; chart.invalidate(); } });
    }
    return optionPast;
  }
  // Polled once a second as well, not only from the draw: a chart that does not redraw (no new prints, the view still) still
  // fetches a new gamma capture, a replay minute or a changed gamma selection, and redraws when the reply arrives.
  const optionTimer = setInterval(() => { if (wantsChain() || wantsHeat()) pollOptions(); }, 1000);
  /**
   * A continuous series of the chart's product for day / week / month bars (docs/CHART.md#adjusted-history): the roll calendar
   * (TradeDesk's default date rule on the exchange calendar) up to the store's clock and ending at the chart's contract, each
   * contract's daily rows from the same source, buildContinuous (core/roll.mjs), then the contracts' rows with the series' prices.
   */
  async function continuousHistory(store: MarketStore, mode: 'unadjusted' | 'back' | 'ratio', wanted: number, end: number, opts: { seconds?: number; rule?: string } = {}) {
    const days = opts.seconds ? intradayHistoryDays(store.id, wanted) : wanted, inst: any = store.inst, root = rootOf(inst.symbol); if (!root) return { error: inst.symbol + ' is not a futures contract' };
    const clockMs = Math.min(storeClockMs(store), end * 1000 + 86400e3), source = store.id.split('|')[0], start = end - days * 86400;
    const rule = opts.rule || 'default', dateRule = chartRollRule(rule, root), startDate = tradingDate(inst.exchange, start * 1000), clockDate = tradingDate(inst.exchange, clockMs);
    const rc = rollCalendar(root, inst.exchange, { from: shiftYmd(startDate, -40), count: Math.min(60, Math.ceil(days / 30) + 6), rule: dateRule, cal: deskCalendar });
    // Rolls before the loaded window are left out: the series starts in the contract trading at its start (an older
    // contract has no rows in the window, so its roll could not be adjusted).
    const rollRows = rc.rows.filter((r: any) => r.rollDate > startDate || r.rollDate > clockDate);
    const nextTradeDate = (d: string) => { let n = shiftYmd(d, 1); for (let k = 0; k < 10 && deskCalendar.daySchedule(inst.exchange, root, n).open == null; k++) n = shiftYmd(n, 1); return n; };
    const bars = (c: string, type: 'daily' | 'minute', period: number) => ctx.conn.request('bars', { id: source + '|' + inst.exchange + ':' + c, type, period, start, end, profile: type === 'minute', startDate: ymd(start), endDate: ymd(end) }, 300000).then((r: any) => r.rows || []);
    return continuousHistoryOf({ symbol: inst.symbol, exchange: inst.exchange, root, tickSize: inst.tickSize, clockMs, mode, rollRows, rule, nextTradeDate,
      rollAt: date => deskCalendar.daySchedule(inst.exchange, root, date).open ?? Date.parse(date + 'T00:00:00Z'),
      fetch: c => bars(c, 'daily', 1), intraday: opts.seconds ? { fetch: c => bars(c, 'minute', historyPeriod(opts.seconds! / 60, end)) } : undefined });
  }

  area.addEventListener('chart-pick-range', (e: Event) => pickRange((e as CustomEvent).detail));
  /** The Profile range tool's span becomes a range of a session-profiles study in typed-ranges layout (added when none). */
  function pickRange(r: { fromUs: number; toUs: number }) {
    if (!watch) return;
    const ex = watch.store.inst.exchange, from = anchorText(Math.floor(r.fromUs / 60e6) * 60e6, ex), to = anchorText(Math.ceil(r.toUs / 60e6) * 60e6, ex), text = from + ' → ' + to;
    const list = chart.config.studies, i = list.findIndex(st => st.type === 'vprofiles' && st.enabled && st.settings.layout === 'ranges');
    const studies = i >= 0 ? list.map((st, k) => k === i ? { ...st, settings: { ...st.settings, ranges: [st.settings.ranges, text].filter(Boolean).join('; ') } } : st)
      : [...list, { id: 'vprofiles-' + Date.now(), type: 'vprofiles', enabled: true, settings: { ...STUDY_DEFS.vprofiles.defaults, layout: 'ranges', ranges: text } }];
    apply({ studies });
    toast('Profile range ' + text + ' (' + ex + ' exchange time, whole minutes; [from, to)) added to ' + (i >= 0 ? 'the session profiles' : 'new session profiles (typed ranges)'), 'info', doc);
  }
  const offAlerts = ctx.stores.onAlerts(() => chart.invalidate());
  const offReplayClock = ctx.stores.onStatus(() => { if (marketId?.startsWith('replay-')) badge.textContent = replayBadgeText(ctx, marketId); else if (marketId?.startsWith('schwab|')) updateTitle(); }); // the Schwab badge follows the level-2 fact
  // Gamma levels are watched only while the chart shows them.
  let gexRelease: (() => void) | null = null, gexKey = '';
  const syncGex = () => {
    const want = marketId && (!marketId.startsWith('replay-') || chart.config.panes.some(p => p.study.startsWith('opt:'))) && (chart.config.gex.enabled || chart.config.profiles.some(p => p.column === 'gex' || p.column === 'hedging') || chart.config.panes.some(p => p.study.startsWith('opt:')) || !!chart.config.gexHeat?.enabled) ? marketId + '|' + chart.config.gex.mode : '';
    if (want === gexKey) return; gexRelease?.(); gexRelease = null; gexKey = want;
    if (want) { const id = marketId!, mode = chart.config.gex.mode; gexRelease = holdWhileShown(root, () => ctx.stores.watchGex(id, mode), { label: 'Chart GEX ' + id }).dispose; }
  };
  const offGex = ctx.stores.onGex(id => { if (id === marketId) chart.invalidate(); });
  // Overlay Symbol (residuals-final item 6): the overlay instrument's market on the chart's source (a replay chart: the same
  // replay's market), watched only while the chart shows it.
  let overlayWatch: { store: MarketStore; release: () => void } | null = null, overlayKey = '';
  const syncOverlay = () => {
    const set = readOverlaySettings(chart.config.overlay), want = set ? overlayMarketId(marketId, set.key) ?? '' : '';
    if (want === overlayKey) return; overlayWatch?.release(); overlayWatch = null; overlayKey = want;
    if (want) { let st: MarketStore | null = null; const hold = holdWhileShown(root, () => { const w = ctx.stores.watch(want); st = w.store; return w.release; }, { label: 'Chart overlay ' + want }); overlayWatch = { store: st!, release: hold.dispose }; }
    chart.invalidate();
  };
  async function overlayDialog() {
    const cur = readOverlaySettings(chart.config.overlay);
    const id = await ctx.pickInstrument(doc, cur && marketId ? overlayMarketId(marketId, cur.key) ?? undefined : undefined); if (!id) return;
    const key = id.split('|')[1]; if (!key) return;
    const fx = cur?.fx;
    const f = form([
      { key: 'mode', label: 'Scale', type: 'select', options: OVERLAY_MODES, hint: 'Anchor: the first loaded bar where both instruments have a price. % change, indexed and ratio draw the same line on the chart\'s price scale (each reads its own numbers); own scale has no comparability; FX needs a stated rate.' },
      { key: 'fxRate', label: 'FX rate (1 unit of "from" = rate units of "to")', type: 'number', min: 0, step: 0.0001 }, { key: 'fxFrom', label: 'FX from currency', type: 'text' }, { key: 'fxTo', label: 'FX to currency (the chart\'s)', type: 'text' },
      { key: 'fxSource', label: 'FX rate source', type: 'text' }, { key: 'fxAsOf', label: 'FX rate as of (YYYY-MM-DD HH:MM UTC)', type: 'text' },
      { key: 'color', label: 'Colour', type: 'select', options: [['#ff8a3d', 'Orange'], ['#29b6f6', 'Blue'], ['#22d3ee', 'Cyan'], ['#f2d01b', 'Yellow'], ['#e0e0e0', 'Grey'], ['#ff4fa3', 'Pink']] },
    ], { mode: cur?.mode ?? 'percent', fxRate: fx?.rate ?? 0, fxFrom: fx?.from ?? '', fxTo: fx?.to ?? String((watch?.store.inst as any)?.currency || 'USD'), fxSource: fx?.source ?? '', fxAsOf: fx?.asOf ? new Date(fx.asOf).toISOString().slice(0, 16).replace('T', ' ') : '', color: cur?.color ?? '#ff8a3d' }, doc);
    const r = await dialog('Overlay ' + key, f.el, [{ id: 'remove', label: 'Remove overlay', kind: 'outline' }, { id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc);
    if (r === 'remove') { apply({ overlay: null }); return; }
    if (r !== 'save') return;
    const v = f.get(), asOf = Date.parse(String(v.fxAsOf || '').trim().replace(' ', 'T') + ':00Z');
    const fxSet = v.mode === 'fx' ? { rate: Number(v.fxRate), from: String(v.fxFrom || '').trim().toUpperCase(), to: String(v.fxTo || '').trim().toUpperCase(), source: String(v.fxSource || '').trim(), asOf } : null;
    if (fxSet && (!(fxSet.rate > 0) || !fxSet.from || !fxSet.to || !fxSet.source || !Number.isFinite(asOf))) toast('An FX mapping needs a positive rate, both currencies, its source and as-of time: the overlay will say so until they are given', 'warn', doc);
    apply({ overlay: { key, mode: String(v.mode), fx: fxSet, color: String(v.color) } });
  }
  const offMarkers = ctx.onMarkers(() => chart.invalidate());
  area.addEventListener('chart-tool', () => setTool(null));
  // Shortcut set (F19.04): view keys run in the chart; tools, presets and images here.
  { const r = readShortcuts(loadLibrary('shortcuts').lib.items.default?.body, defaultKeymap()); chart.keymap = r.keymap; for (const p of r.problems) toast(p, 'warn', doc); }
  area.addEventListener('chart-action', (e: Event) => {
    const a = String((e as CustomEvent).detail);
    if (a.startsWith('tool:')) setTool(a.slice(5)); else if (a.startsWith('preset:')) runPreset(a.slice(7)); else if (a === 'screenshot') void screenshot(); else if (a === 'copyImage') void copyImage();
  });
  area.addEventListener('chart-context', (e: Event) => contextMenu((e as CustomEvent).detail));
  area.addEventListener('chart-anchor', (e: Event) => anchorVwapAt((e as CustomEvent).detail.barStart)); // the anchored-VWAP tool's click
  area.addEventListener('chart-edit-drawing', (e: Event) => void editDrawing((e as CustomEvent).detail));

  function setTool(tool: string | null) { chart.setTool(tool as DrawingType | null); for (const [id, b] of toolButtons) b.classList.toggle('active', (tool || 'cursor') === id); }
  function apply(patch: Partial<ChartConfig>) { chart.setConfig(patch); specBtn.textContent = specLabel(chart.config.spec); styleBtn.textContent = chart.config.style; renderTemplates(); }
  function renderTemplates() {
    templates.replaceChildren(h('button', { class: 'tpl-menu', doc, onclick: (e: MouseEvent) => templateMenu(e.currentTarget as HTMLElement) }, '▤ Templates'));
    for (const p of PRESETS) {
      const on = p.active(chart.config);
      const b = h('button', { class: 'tpl' + (on ? ' on' : ''), title: p.title + ' (right-click for settings)', doc, onclick: () => apply(p.toggle(chart.config, !on)), oncontextmenu: (e: MouseEvent) => { e.preventDefault(); void (p.id === 'tpo' ? tpoDialog() : p.id === 'ib' ? ibDialog() : p.id === 'plv' ? levelsDialog() : p.id === 'vpl' ? layoutDialog() : p.id === 'heat' ? heatDialog() : settingsDialog()); } }, h('i', { doc }), p.label);
      templates.append(b);
    }
    templates.append(h('span', { class: 'tool-sep', doc }), ...presetSlots());
  }
  // keepView: a same-instrument replay retarget (workspace.rebindReplays) keeps the chart's horizontal view (Chart.setStore).
  function setMarket(id: string | null, broadcast = true, keepView = false) {
    if (id === marketId && watch) return;
    // Keep each instrument's drawings with that instrument.
    const from = instrumentKey(marketId), to = instrumentKey(id);
    if (from !== to) { chart.replaceDrawings(swapDrawings(chart.config.drawingsByMarket, chart.config.drawings, from, to)); state.config = chart.config; }
    watch?.release(); watch = null; marketId = id; state.marketId = id;
    const keep = keepView && !!id && from === to;
    // Hidden-panel policy (docs/WORKSPACE.md#hidden-panels): released after 30 s hidden, taken again when shown.
    if (id) { let st: MarketStore | null = null; const hold = holdWhileShown(root, () => { const w = ctx.stores.watch(id); st = w.store; return w.release; }, { label: 'Chart ' + id }); watch = { store: st!, release: hold.dispose }; chart.setStore(watch.store, { keepView: keep }); } else chart.setStore(null);
    updateTitle(); syncGex(); syncOverlay();
    if (broadcast && id) ctx.setLinked(linkGroup, id, onLink);
  }
  function updateTitle() {
    const [source, key] = (marketId || '|').split('|');
    symbolBtn.textContent = key ? key.split(':')[1] + ' · ' + key.split(':')[0] : 'Select instrument';
    const books = source === 'schwab' && key?.startsWith('US:') && observedFor(marketId, ctx.stores.status).level2 === true; // the account has level 2: the books are subscribed (facts 'SCAP')
    badge.textContent = !marketId ? '' : source === 'rithmic' ? 'LIVE' : source === 'sim' ? 'SIMULATED' : source === 'schwab' ? (books ? 'LIVE L1 · SCHWAB · BOOKS NYSE+NASDAQ' : 'LIVE L1 · SCHWAB') : replayBadgeText(ctx, marketId);
    badge.title = books ? 'Level 1 quotes from Schwab. Depth (DOM, heatmap): ' + SCHWAB_BOOK_LABEL + ' — not the whole market.' : '';
    badge.className = 'source-badge ' + (source === 'rithmic' || source === 'schwab' ? 'live' : source === 'sim' ? 'sim' : 'replay');
    linkChip.style.background = LINK_COLORS[linkGroup]; linkChip.title = 'Link group: ' + linkGroup;
    title((key ? key.split(':')[1] : 'Chart') + ' · ' + specLabel(chart.config.spec) + (chart.config.style === 'footprint' ? ' footprint' : chart.config.style === 'heatmap' ? ' heatmap' : ''));
  }
  const onLink = (id: string) => setMarket(id, false);
  const onCrosshair = (time: number | null, at?: { key: string; tick: number | null }) => chart.setCrosshairTime(time, at);
  // The newest bar for an Inspector that joins this chart's group or channel before anything was hovered (F07.04).
  const newestInspection = () => { chart.syncNow(); return chart.inspect(chart.bars.length - 1); };
  const offOwnInspect = ctx.provideInspect?.(inspectChannel, newestInspection) ?? (() => {});
  let offGroupInspect = linkGroup !== 'none' ? ctx.provideInspect?.(linkGroup, newestInspection) ?? (() => {}) : () => {};
  let unlink = ctx.joinLink(linkGroup, onLink), uncross = ctx.joinCrosshair(linkGroup, onCrosshair);
  linkChip.addEventListener('click', () => menu(linkChip, Object.keys(LINK_COLORS).map(g => ({ label: g, checked: g === linkGroup, action: () => { unlink(); uncross(); offGroupInspect(); chart.setCrosshairTime(null); linkGroup = g; state.link = g; offGroupInspect = g !== 'none' ? ctx.provideInspect?.(g, newestInspection) ?? (() => {}) : () => {}; unlink = ctx.joinLink(g, onLink); uncross = ctx.joinCrosshair(g, onCrosshair); updateTitle(); } }))));
  symbolBtn.addEventListener('click', async () => { const id = await ctx.pickInstrument(doc, marketId || undefined, { linked: linkGroup }); if (id) setMarket(id); });
  specBtn.addEventListener('click', () => menu(specBtn, [
    ...SPECS.map(s => ({ label: s, checked: specLabel(chart.config.spec) === s, action: () => { apply({ spec: parseSpec(s)! }); updateTitle(); } })),
    { separator: true }, { label: 'Custom…', action: () => { const v = prompt('Bar type: e.g. 90s, 7m, 1D, 2W, 1Mo, 377T, 2500V, 12R, 6Rk, 10/4VB (vol bars target/reversal), 4x3PF (point and figure box × reversal; 4x3PFc1m: boxes from 1-minute closes), 750Δ', specLabel(chart.config.spec)); const spec = v && parseSpec(v); if (spec) { apply({ spec: spec as BarSpec }); updateTitle(); } else if (v) toast('Unrecognized bar type', 'warn', doc); } },
  ]));
  styleBtn.addEventListener('click', () => menu(styleBtn, (['candles', 'footprint', 'bars', 'line', 'body', 'hidden', 'heatmap'] as const).map(s => ({ label: ({ body: 'body only', hidden: 'hidden (studies only)' } as Record<string, string>)[s] || s, checked: chart.config.style === s, action: () => { apply({ style: s, ...(s === 'heatmap' ? { heatmap: { ...chart.config.heatmap, enabled: true } } : {}) }); if (s === 'footprint') chart.fitFootprint(); updateTitle(); } }))));

  function chartMenu(anchor: HTMLElement) {
    const c = chart.config;
    const studies: MenuItem[] = [
      { label: 'VWAP + bands', checked: c.studies.some(s => s.type === 'vwap' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'vwap', !c.studies.some(s => s.type === 'vwap' && s.enabled), { bands: [1, 2] }) }) },
      { label: 'Edit studies and settings…', action: () => void studiesDialog() },
      { label: 'Add exponential moving average', action: () => { apply({ studies: addStudy(c.studies, 'ema', 'ema-' + crypto.randomUUID()) }); void studiesDialog(); } },
      { label: 'Add simple moving average', action: () => { apply({ studies: addStudy(c.studies, 'sma', 'sma-' + crypto.randomUUID()) }); void studiesDialog(); } },
      { label: 'Add VWAP configuration', submenu: ([['session', 'Session VWAP + envelopes'], ['week', 'Weekly VWAP'], ['month', 'Monthly VWAP'], ['minutes', 'Rolling VWAP 30 minutes'], ['orders', 'Rolling VWAP 500 aggressive orders']] as [string, string][]).map(([mode, label]) => ({ label, action: () => {
        const added = addStudy(c.studies, 'vwapx', 'vwapx-' + crypto.randomUUID()), st = added[added.length - 1]; st.settings = { ...st.settings, mode, value: mode === 'orders' ? 500 : 30 }; apply({ studies: added });
      } })).concat([{ label: 'Anchored VWAP: click a bar…', action: () => setTool('avwap') }]) },
      { label: 'Add context study', submenu: ([['sessmark', 'Session Marker'], ['lib:swing', 'Swing Point'], ['lib:gaps', 'Gap Detector (session gap)'], ['lib:fvg', 'FVG Identifier'], ['lib:divergence', 'Divergence Detector'], ['lib:volswing', 'Volume Swing'], ['tapespeed', 'Speed of Tape'], ['tapespeedi', 'Speed of Tape (Instant)']] as [string, string][])
        .map(([type, label]) => ({ label, action: () => apply({ studies: addStudy(c.studies, type, type.replace(':', '-') + '-' + crypto.randomUUID()) }) })) },
      { label: 'Add Dynamic POC (developing POC / value area)', action: () => { apply({ studies: addStudy(c.studies, 'dpoc', 'dpoc-' + crypto.randomUUID()) }); } },
      { separator: true },
      { label: 'Initial Balance', checked: c.studies.some(s => s.type === 'ib' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'ib', !c.studies.some(s => s.type === 'ib' && s.enabled), { session: 'rth', minutes: 60, extend: true, color: '' }) }) },
      { label: 'Initial Balance status and coverage…', action: () => void ibDialog() },
      { label: 'Profile levels (developing POC / VA, naked POCs, nodes)', checked: c.studies.some(s => s.type === 'plevels' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'plevels', !c.studies.some(s => s.type === 'plevels' && s.enabled), { ...STUDY_DEFS.plevels.defaults }) }) },
      { label: 'Profile levels status and coverage…', action: () => void levelsDialog() },
      { label: 'Session volume profiles on the chart', checked: c.studies.some(s => s.type === 'vprofiles' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'vprofiles', !c.studies.some(s => s.type === 'vprofiles' && s.enabled), { ...STUDY_DEFS.vprofiles.defaults }) }) },
      { label: 'Session volume profiles status and coverage…', action: () => void layoutDialog() },
      { label: 'Session levels', checked: c.studies.some(s => s.type === 'session' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'session', !c.studies.some(s => s.type === 'session' && s.enabled), {}) }) },
      { label: 'Higher timeframe overlay', checked: c.studies.some(s => s.type === 'htf' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'htf', !c.studies.some(s => s.type === 'htf' && s.enabled), { seconds: 3600 }) }) },
      { label: 'Visible volume profile', checked: c.studies.some(s => s.type === 'vpvisible' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'vpvisible', !c.studies.some(s => s.type === 'vpvisible' && s.enabled), { width: 0.22 }) }) },
      { label: 'Imbalance tracker (zones until revisited)', checked: c.studies.some(s => s.type === 'imbtracker' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'imbtracker', !c.studies.some(s => s.type === 'imbtracker' && s.enabled), {}) }) },
      { label: 'Unfinished auction tracker', checked: c.studies.some(s => s.type === 'uatracker' && s.enabled), action: () => apply({ studies: toggleStudy(c, 'uatracker', !c.studies.some(s => s.type === 'uatracker' && s.enabled), { openOnly: true }) }) },
      { label: 'Session reset (VWAP, CVD, profiles, stats)', submenu: [
        { label: 'Each trading session (ETH)', checked: c.sessionMode === 'eth', action: () => apply({ sessionMode: 'eth' }) },
        { label: 'RTH split (overnight / regular hours / post-close)', checked: c.sessionMode === 'rth', action: () => apply({ sessionMode: 'rth' }) },
        { label: 'Custom window ' + c.sessionWindow.from + '–' + c.sessionWindow.to + '…', checked: c.sessionMode === 'custom', action: () => void resetDialog() },
      ] },
    ];
    const panes: MenuItem[] = (['volume', 'delta', 'cvd', 'cvdh', 'trades', 'deltaPct', 'speed', 'spread', 'liqflow'] as const).map(p => ({ label: { volume: 'Volume', delta: 'Delta', cvd: 'Cumulative delta (candles)', cvdh: 'Cumulative delta (histogram)', trades: 'Trades', deltaPct: 'Delta %', speed: 'Book speed', spread: 'Bid/ask spread', liqflow: 'Liquidity added − removed' }[p], checked: c.panes.some(x => x.study === p), action: () => apply({ panes: c.panes.some(x => x.study === p) ? c.panes.filter(x => x.study !== p) : [...c.panes, { study: p, height: 0.14 }] }) }));
    const columns: MenuItem[] = (['session', 'visible', 'delta', 'book', 'tpo', 'layouts', 'htf', 'gex', 'hedging'] as const).map(p => ({ label: { session: 'Session volume profile', visible: 'Visible volume profile', delta: 'Delta profile', book: 'Resting liquidity (book)', tpo: 'TPO (market profile)', layouts: 'Session profiles (VP-LAY, studies placed in the column)', htf: 'Higher-timeframe candles', gex: 'Net GEX by strike', hedging: 'TD Hedging Profile (classic; estimated from option chains)' }[p], checked: c.profiles.some(x => x.column === p), action: () => apply({ profiles: toggleColumn(c, p, !c.profiles.some(x => x.column === p)) }) }));
    const optionPanes: MenuItem[] = Object.entries(OPTION_PANES).map(([p, d]) => ({ label: d.label + (d.licensed ? ' (licensed data — not built)' : ''), checked: c.panes.some(x => x.study === p), action: () => apply({ panes: c.panes.some(x => x.study === p) ? c.panes.filter(x => x.study !== p) : [...c.panes, { study: p as any, height: 0.14 }] }) }));
    menu(anchor, [
      { label: 'Instrument…', action: () => symbolBtn.click() },
      { label: 'Studies', submenu: studies }, { label: c.overlay ? 'Overlay symbol: ' + c.overlay.key + '…' : 'Overlay symbol…', action: () => void overlayDialog() }, { label: 'Lower panes', submenu: [...panes, { label: 'Volume pane settings…', action: () => void volumeDialog() }, { separator: true }, ...optionPanes] }, { label: 'Profile columns', submenu: [...columns, { separator: true }, { label: 'TPO settings and coverage…', action: () => void tpoDialog() }] },
      { label: 'Options gamma', submenu: [
        { label: 'Show gamma levels', checked: c.gex.enabled, action: () => apply({ gex: { ...c.gex, enabled: !c.gex.enabled } }) },
        ...(['auto', 'schwab', 'cme', 'schwab-fop'] as const).map(m => ({ label: { auto: 'Source: automatic', schwab: 'Source: Schwab options (QQQ/SPY → NQ/ES, stocks/ETFs)', cme: 'Source: options on this future (Rithmic, if your account has CME options data)', 'schwab-fop': 'Source: Schwab futures options (CME options on this future, streamed)' }[m], checked: c.gex.mode === m, action: () => apply({ gex: { ...c.gex, enabled: true, mode: m } }) })),
        ...(['walls', 'zeroGamma', 'envelopes', 'em'] as const).map(k => ({ label: { walls: 'Call/put levels (TTD-V2 method)', zeroGamma: 'Zero gamma (spot-repriced)', envelopes: 'Major/minor gamma envelopes', em: 'Expected move (daily, 30-minute)' }[k], checked: k === 'walls' ? c.gex.walls !== false : Boolean(c.gex[k]), action: () => apply({ gex: { ...c.gex, enabled: true, [k]: k === 'walls' ? c.gex.walls === false : !c.gex[k] } }) })),
        { label: 'Concentrations', checked: c.gex.concentrations, action: () => apply({ gex: { ...c.gex, concentrations: !c.gex.concentrations } }) },
        { label: 'Air pockets', checked: c.gex.pockets, action: () => apply({ gex: { ...c.gex, pockets: !c.gex.pockets } }) },
        { label: '0DTE levels', checked: c.gex.zeroDte, action: () => apply({ gex: { ...c.gex, zeroDte: !c.gex.zeroDte } }) },
        { separator: true },
        { label: 'TD GEX Heatmap over the chart (classic, own captures)', checked: !!c.gexHeat?.enabled, action: () => apply({ gexHeat: { opacity: c.gexHeat?.opacity ?? 0.45, enabled: !c.gexHeat?.enabled } }) },
        { label: 'TD GEX Heatmap overlay opacity…', action: () => { const v = Number(prompt('Overlay opacity (0.05–1)', String(c.gexHeat?.opacity ?? 0.45))); if (Number.isFinite(v) && v > 0) apply({ gexHeat: { enabled: c.gexHeat?.enabled ?? true, opacity: Math.max(0.05, Math.min(1, v)) } }); } },
        { label: 'TD Hedging Profile column (classic)', checked: c.profiles.some(p => p.column === 'hedging'), action: () => apply({ profiles: toggleColumn(c, 'hedging', !c.profiles.some(p => p.column === 'hedging')) }) },
      ] },
      { label: 'Heatmap', submenu: [
        { label: 'Show heatmap', checked: c.heatmap.enabled, action: () => apply({ heatmap: { ...c.heatmap, enabled: !c.heatmap.enabled } }) },
        { label: 'Heatmap settings…', action: () => void heatDialog() },
        { label: 'TD Regime strip also without the heatmap', checked: !!c.regimeAlways, action: () => apply({ regimeAlways: !c.regimeAlways }) },
        { label: 'Liquidity added − removed pane', checked: c.panes.some(p => p.study === 'liqflow'), action: () => apply({ panes: c.panes.some(p => p.study === 'liqflow') ? c.panes.filter(p => p.study !== 'liqflow') : [...c.panes, { study: 'liqflow', height: 0.14 }] }) },
      ] },
      { label: 'Big trades', submenu: [
        { label: 'Show big trades', checked: c.bubbles.enabled, action: () => apply({ bubbles: { ...c.bubbles, enabled: !c.bubbles.enabled } }) },
        { label: 'Big-trade settings…', action: () => void bubbleDialog() },
      ] },
      { label: 'Order-flow signals', submenu: [
        { label: 'Show signals', checked: c.signals.enabled, action: () => apply({ signals: { ...c.signals, enabled: !c.signals.enabled } }) },
        ...(['iceberg', 'sweep', 'absorption'] as const).map(k => ({ label: { iceberg: 'Icebergs', sweep: 'Sweeps (not through the session high / low)', absorption: 'Absorption' }[k], checked: c.signals[k], action: () => apply({ signals: { ...c.signals, enabled: true, [k]: !c.signals[k] } }) })),
        { label: 'Stop runs (inferred)', checked: readSignalFilters(c.signals.filters).stopRun.show, action: () => { const f = readSignalFilters(c.signals.filters); apply({ signals: { ...c.signals, enabled: true, filters: { ...f, stopRun: { ...f.stopRun, show: !f.stopRun.show } } } }); } },
        { label: 'Absorption and stop-run controls…', action: () => void signalDialog() },
        { label: 'Minimum size…', action: () => { const v = Number(prompt('Hide signals smaller than (lots)', String(c.signals.minSize))); if (Number.isFinite(v) && v >= 0) apply({ signals: { ...c.signals, minSize: v } }); } },
        { label: 'Price alert lines', checked: c.alertLines !== false, action: () => apply({ alertLines: c.alertLines === false }) },
      ] },
      { label: 'Drawings', submenu: drawingsMenu() },
      { label: 'Export', submenu: [
        { label: 'Save image (PNG)', action: () => void screenshot() }, { label: 'Save image with a caption note…', action: () => void screenshot(true) },
        { label: 'Copy image to the clipboard', action: () => void copyImage() },
        { label: 'Visible bars as CSV', action: () => exportCsv() },
      ] },
      { label: 'View', submenu: [
        { label: 'Follow latest bar', checked: chart.view.follow, action: () => chart.runAction('follow') },
        { label: 'Return to latest (End)', action: () => chart.scrollToLatest() },
        { label: 'Fit all bars (F)', action: () => chart.fitAll() },
        { label: 'Auto scale prices (A; a vertical pan turns it off)', checked: c.autoScale, action: () => apply({ autoScale: !c.autoScale }) },
        { separator: true },
        { label: 'Colour bars by delta (else by direction)', checked: c.seriesColor === 'delta', action: () => apply({ seriesColor: c.seriesColor === 'delta' ? 'direction' : 'delta' }) },
        { label: 'Bar width by volume', checked: c.volumeWidth, action: () => apply({ volumeWidth: !c.volumeWidth }) },
        { label: 'Series and footprint colours…', action: () => void colorsDialog() },
        { separator: true },
        { label: 'Bar details on hover (values, source, studies, prints)', checked: c.hoverDetail, action: () => apply({ hoverDetail: !c.hoverDetail }) },
        { label: 'Zoom selection (or Alt-drag)', action: () => setTool('zoom') },
        linkGroup === 'none'
          ? { label: 'Open an Inspector for this chart (unlinked)', action: () => openInspector({ link: 'none', chart: state.inspectId, chartLabel: inspectorLabel() }) }
          : { label: 'Open an Inspector for this link group', action: () => openInspector({ link: linkGroup }) },
      ] },
      { label: 'History', submenu: [
        { label: 'Minute history before the tick data (time bars)', checked: c.historyPrecision === 'minute', action: () => apply({ historyPrecision: 'minute' }) },
        { label: 'Tick data only (no provider history)', checked: c.historyPrecision === 'tick' && !c.tickSessions, action: () => apply({ historyPrecision: 'tick', tickSessions: 0 }) },
        ...[1, 2, 3, 5].map(n => ({ label: 'Tick data with ' + n + ' earlier session' + (n > 1 ? 's' : '') + ' of tick history (provider trades; ≤ 1,000,000 prints)', checked: c.historyPrecision === 'tick' && c.tickSessions === n, action: () => apply({ historyPrecision: 'tick', tickSessions: n }) })),
        { separator: true },
        ...[1, 3, 5, 10, 20, 60].map(d => ({ label: 'Intraday history: ' + d + ' day' + (d > 1 ? 's' : ''), checked: c.historyDays === d, action: () => apply({ historyDays: d }) })),
        ...(marketId?.startsWith('schwab|') ? [120, 250].map(d => ({ label: 'Intraday history: ' + d + ' days (Schwab; how far back depends on the bar size; the window pauses ' + (d === 120 ? 'a few seconds' : 'about 15 seconds') + ' while it loads)', checked: c.historyDays === d, action: () => apply({ historyDays: d }) })) : []),
        { separator: true },
        ...[90, 365, 730, 1825, 3650].map(d => ({ label: 'Day / week / month history: ' + (d >= 365 ? d / 365 + ' year' + (d > 365 ? 's' : '') : d + ' days'), checked: c.periodDays === d, action: () => apply({ periodDays: d }) })),
        { separator: true },
        { label: 'Continuous series (futures: time and day / week / month bars)', submenu: (['off', 'unadjusted', 'back', 'ratio'] as const).map(m => ({ label: { off: 'Off: this contract\'s own history', unadjusted: 'Unadjusted (actual prices; gaps at the rolls)', back: 'Back-adjusted (roll difference)', ratio: 'Ratio-adjusted (proportional, exact prices)' }[m], checked: (c.continuous ?? 'off') === m, action: () => apply({ continuous: m }) })) },
        { label: 'Continuous series: roll rule', submenu: CHART_ROLL_RULES.map(([k, label]) => ({ label, checked: (c.rollRule ?? 'default') === k, action: () => apply({ rollRule: k }) })) },
        { label: 'Corporate actions (US stocks; Sessions panel table)', submenu: (['splits', 'splitsDividends', 'off'] as const).map(m => ({ label: { splits: 'Splits (default)', splitsDividends: 'Splits and dividends', off: 'Off: provider prices as received' }[m], checked: (c.corporate ?? 'splits') === m, action: () => apply({ corporate: m }) })) },
      ] },
      { label: 'Time zone', submenu: (['exchange', 'local', 'UTC'] as const).map(z => ({ label: z === 'exchange' ? 'Exchange time' : z === 'local' ? 'Computer time' : 'UTC', checked: c.timeZone === z, action: () => apply({ timeZone: z }) })) },
      { label: 'Grid lines', checked: c.showGrid, action: () => apply({ showGrid: !c.showGrid }) },
      { label: 'Auto scale', checked: c.autoScale, action: () => apply({ autoScale: !c.autoScale }) },
      { separator: true },
      { label: 'Save as chart template…', action: () => saveTemplate() }, { label: 'Load chart template', submenu: listTemplates() },
      { separator: true }, { label: 'Settings…', action: () => void settingsDialog() },
    ]);
  }
  function templateMenu(anchor: HTMLElement) { menu(anchor, [{ label: 'Save current as template…', action: () => saveTemplate() }, { separator: true }, ...listTemplates(), { separator: true }, { label: 'Keyboard shortcuts…', action: () => void shortcutsDialog() }]); }
  /** Chart templates from the versioned library (docs/CHART.md#workspace-objects): load by replace or merge. */
  function listTemplates(): MenuItem[] {
    const { lib, problems } = loadLibrary('templates'); for (const p of problems) toast(p, 'warn', doc);
    const names = Object.keys(lib.items).sort();
    return names.length ? names.map(name => ({ label: name, submenu: [
      { label: 'Replace this chart\'s settings (drawings and instrument stay)', action: () => loadTemplate(name, 'replace') },
      { label: 'Merge: add its studies, panes and columns', action: () => loadTemplate(name, 'merge') },
      { label: 'Delete template', action: () => { if (confirm('Delete template "' + name + '"?')) { const { lib } = loadLibrary('templates'); delete lib.items[name]; saveLibrary('templates', lib); renderTemplates(); } } },
    ] })) : [{ label: 'No saved templates', disabled: true }];
  }
  function loadTemplate(name: string, mode: 'replace' | 'merge') {
    const item = loadLibrary('templates').lib.items[name]; if (!item) { toast('Template "' + name + '" not found', 'warn', doc); return; }
    const r = templatePatch(chart.config, item.body, mode, t => !!STUDY_DEFS[t] || t.startsWith('lib:'));
    apply(r.patch); updateTitle();
    if (r.unknown.length) toast('Kept as placeholders (not available in this version): ' + [...new Set(r.unknown)].join(', '), 'warn', doc);
  }
  function saveTemplate() { const name = prompt('Template name'); if (!name) return; putItem('templates', name, templateBody(chart.config)); toast('Template saved: ' + name, 'info', doc); renderTemplates(); }
  /** Preset slots P1–P7 (F19.04): click loads the slot's template by its mode; right-click sets it. Drawings are never touched. */
  function presetSlots() {
    const slots = loadLibrary('presets').lib.items;
    return PRESET_SLOTS.map(id => {
      const slot = readPresetSlot(slots[id]?.body), on = state.presetToggle?.slot === id, op = OPTION_PRESETS[id];
      if (!slot && op) return h('button', { class: 'tpl preset' + (op.active(chart.config) ? ' on' : ''), title: id + ': ' + op.title + ' (built-in option preset; right-click to assign a template instead)', doc,
        onclick: () => runPreset(id), oncontextmenu: (e: MouseEvent) => { e.preventDefault(); void presetDialog(id); } }, op.label);
      return h('button', { class: 'tpl preset' + (on ? ' on' : '') + (slot ? '' : ' empty'), title: slot ? id + ': ' + slot.template + ' (' + slot.mode + ') — right-click to set' : id + ': empty — right-click to choose a template', doc,
        onclick: () => runPreset(id), oncontextmenu: (e: MouseEvent) => { e.preventDefault(); void presetDialog(id); } }, slot ? slot.label : id);
    });
  }
  function runPreset(id: string) {
    const slot = readPresetSlot(loadLibrary('presets').lib.items[id]?.body), op = OPTION_PRESETS[id];
    if (!slot && op) { apply(op.toggle(chart.config, !op.active(chart.config)) as Partial<ChartConfig>); renderTemplates(); return; } // built-in option preset (step 8b)
    if (!slot) { void presetDialog(id); return; }
    const tpl = loadLibrary('templates').lib.items[slot.template]?.body; if (!tpl) { toast(id + ': template "' + slot.template + '" not found', 'warn', doc); return; }
    if (slot.mode === 'toggle') {
      if (state.presetToggle?.slot === id) { apply(state.presetToggle.saved); state.presetToggle = null; toast(id + ' off: settings restored', 'info', doc); updateTitle(); return; }
      if (state.presetToggle) apply(state.presetToggle.saved); // another toggle was on: restore first
      state.presetToggle = { slot: id, saved: rememberFor(chart.config, tpl) };
      const r = templatePatch(chart.config, tpl, 'replace', t => !!STUDY_DEFS[t] || t.startsWith('lib:')); apply(r.patch); updateTitle(); return;
    }
    loadTemplate(slot.template, slot.mode);
  }
  async function presetDialog(id: string) {
    const names = Object.keys(loadLibrary('templates').lib.items).sort(), cur = readPresetSlot(loadLibrary('presets').lib.items[id]?.body);
    if (!names.length) { toast('Save a chart template first (Templates → Save current as template)', 'info', doc); return; }
    const f = form([{ key: 'template', label: 'Template', type: 'select', options: names.map(n => [n, n] as [string, string]) },
      { key: 'mode', label: 'On click', type: 'select', options: [['replace', 'Replace the chart\'s settings'], ['merge', 'Merge: add studies, panes, columns'], ['toggle', 'Toggle: apply, click again to restore']] },
      { key: 'label', label: 'Button label (up to 12 characters)', type: 'text' }], { template: cur?.template ?? names[0], mode: cur?.mode ?? 'replace', label: cur?.label ?? '' }, doc);
    const r = await dialog('Preset ' + id, f.el, [{ id: 'clear', label: 'Clear slot', kind: 'warn' }, { id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc);
    const { lib } = loadLibrary('presets');
    if (r === 'clear') { delete lib.items[id]; saveLibrary('presets', lib); }
    if (r === 'save') { const slot = readPresetSlot(f.get()); if (slot) { lib.items[id] = { body: slot, saved: new Date().toISOString() }; saveLibrary('presets', lib); } }
    renderTemplates();
  }
  /** Keyboard shortcut set (F19.04): one key per action; a key another action uses is refused, naming it. */
  async function shortcutsDialog() {
    let keymap = chart.keymap; const inputs = new Map<string, HTMLInputElement>();
    const rows = SHORTCUT_ACTIONS.map(([action, label]) => {
      const input = h('input', { type: 'text', value: Object.entries(keymap).filter(([, a]) => a === action).map(([k]) => k)[0] || '', placeholder: 'press a key', doc }) as HTMLInputElement;
      input.addEventListener('keydown', (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation(); if (e.key === 'Backspace' && !e.ctrlKey) { input.value = ''; return; } input.value = keyComboOf(e); });
      inputs.set(action, input); return h('div', { class: 'form-row', doc }, h('span', { doc }, label), input);
    });
    const body = h('div', { class: 'study-list', doc }, h('p', { class: 'form-hint', doc }, 'Delete, Backspace, Escape, Ctrl+Z / Ctrl+Y stay with drawing editing. Saved for every chart in this browser.'), ...rows);
    const r = await dialog('Keyboard shortcuts', body, [{ id: 'reset', label: 'Defaults', kind: 'warn' }, { id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc);
    if (r === 'reset') { keymap = defaultKeymap(); }
    else if (r === 'save') {
      keymap = {};
      for (const [action, input] of inputs) { if (!input.value) continue; const a = assignShortcut(keymap, action, input.value); if ('error' in a) { toast(a.error + ' — not saved', 'warn', doc); return; } keymap = a.keymap; }
    } else return;
    putItem('shortcuts', 'default', { keymap }); chart.keymap = keymap; toast('Shortcuts saved', 'info', doc);
  }
  /**
   * Every study instance with its own settings (docs/STUDIES.md#instances): name, on, hidden, value labels, output styles,
   * order (↑ / ↓ = drawing order and study-pane order), remove; several EMAs / library studies / VWAPs may coexist.
   */
  async function studiesDialog() {
    const list = h('div', { class: 'study-list', doc });
    type Row = { study: StudyConfig; enabled: HTMLInputElement; hidden: HTMLInputElement; labels: HTMLInputElement; name: HTMLInputElement; form: ReturnType<typeof form> | null; styles: ReturnType<typeof form> | null; removed: boolean; el: HTMLElement };
    const rows: Row[] = [];
    const current = () => rows.filter(r => !r.removed).map(r => r.study);
    const addRow = (study: StudyConfig) => {
      const def = STUDY_DEFS[study.type];
      const check = (on: boolean, title: string) => { const c = h('input', { type: 'checkbox', class: 'toggle', title, doc }) as HTMLInputElement; c.checked = on; return c; };
      const enabled = check(study.enabled !== false, 'On: computed and drawn'), hidden = check(!!study.hidden, 'Hidden: computed (hover details, Inspector) but not drawn'), labels = check(study.labels !== false, 'Value labels');
      const name = h('input', { type: 'text', value: study.name || '', placeholder: 'Name (blank: generated)', size: 18, doc }) as HTMLInputElement;
      // Input choices: the bar values plus the outputs of the chart's other instances (no cycles offered).
      const fields = studyFormFields(study.type).map(f => f.key === 'src' ? { ...f, options: [...(f.options || []), ...studyInputChoices(study, [...chart.config.studies, ...current()].filter((x, k, all) => all.findIndex(y => y.id === x.id) === k))] } : f);
      const f = def && def.fields.length ? form(fields, studyFormValues(study.type, study.settings), doc) : null;
      const outs = studyOutputs(study.type);
      const styles = outs.length ? form(outs.flatMap(([k, label]) => [
        { key: k + '.show', label: label + ' — shown', type: 'toggle' as const },
        { key: k + '.color', label: label + ' — colour', type: 'select' as const, options: STUDY_COLORS },
        { key: k + '.width', label: label + ' — width (px, blank = default)', type: 'number' as const, min: 0.5, max: 6, step: 0.5, optional: true },
        { key: k + '.dash', label: label + ' — line', type: 'select' as const, options: [['', 'Default'], ...DASHES] as [string, string][] }]),
        Object.fromEntries(outs.flatMap(([k]) => { const st = study.styles?.[k] || {}; return [[k + '.show', st.show !== false], [k + '.color', st.color ?? ''], [k + '.width', st.width ?? ''], [k + '.dash', st.dash == null ? '' : String(st.dash)]]; })), doc) : null;
      const row: Row = { study, enabled, hidden, labels, name, form: f, styles, removed: false, el: null as any };
      const move = (dir: -1 | 1) => { const i = rows.indexOf(row), j = i + dir; if (j < 0 || j >= rows.length) return; [rows[i], rows[j]] = [rows[j], rows[i]]; list.replaceChildren(...rows.filter(r => !r.removed).map(r => r.el)); };
      const up = h('button', { class: 'btn small outline', title: 'Move up (drawn earlier; its pane higher)', doc, onclick: () => move(-1) }, '↑');
      const down = h('button', { class: 'btn small outline', title: 'Move down (drawn later, on top; its pane lower)', doc, onclick: () => move(1) }, '↓');
      const remove = h('button', { class: 'btn small outline', doc, onclick: () => { row.removed = true; row.el.remove(); } }, 'Remove');
      // A named, versioned indicator configuration of this study's current form values (F19.03).
      const keep = def && f ? h('button', { class: 'btn small outline', doc, onclick: () => { const nm = prompt('Save these ' + def.label + ' settings as'); if (!nm) return; putItem('indicators', nm, { type: study.type, settings: applyStudyForm(study.type, study.settings, f.get(), watch?.store.inst.exchange) }); toast('Indicator configuration saved: ' + nm, 'info', doc); } }, 'Save settings as…') : '';
      // A study type this build does not know (from a newer template) is kept as it is, off (docs/CHART.md#workspace-objects).
      const label = def ? def.label + ' — ' + def.describe({ ...def.defaults, ...study.settings }) : study.type + ' — not available in this version (kept, off)';
      if (!def) { enabled.disabled = true; hidden.disabled = true; }
      row.el = h('fieldset', { class: 'study-row', doc },
        h('legend', { doc }, h('label', { doc }, enabled, ' ' + label)),
        h('div', { class: 'form-row', doc }, name, ' ', h('label', { class: 'dim', doc }, hidden, ' Hidden'), ' ', h('label', { class: 'dim', doc }, labels, ' Value labels'), ' ', up, down, ' ', keep, ' ', remove),
        f ? f.el : '', (() => { const u = def ? studyUnitsText(study.type, study.settings, current()) : ''; return u ? h('p', { class: 'form-hint study-units', doc }, u) : ''; })(), // F08.03 output units
        styles ? h('details', { doc }, h('summary', { doc }, 'Output styles'), styles.el) : '');
      rows.push(row); list.append(row.el);
    };
    for (const s of chart.config.studies) addRow(s);
    const typeSel = h('select', { doc }, ...Object.entries(STUDY_DEFS).map(([k, d]) => h('option', { value: k, doc }, d.label))) as HTMLSelectElement;
    const add = h('button', { class: 'btn small', doc, onclick: () => {
      const type = typeSel.value, existing = rows.find(r => !r.removed && r.study.type === type);
      if (!STUDY_DEFS[type].multiple && existing) { existing.enabled.checked = true; toast(STUDY_DEFS[type].label + ' is already on this chart', 'info', doc); return; }
      addRow(addStudy([], type, type + '-' + crypto.randomUUID())[0]);
    } }, 'Add');
    // Saved indicator configurations: add an instance with its settings.
    const saved = loadLibrary('indicators').lib.items, savedNames = Object.keys(saved).filter(n => STUDY_DEFS[saved[n].body?.type]).sort();
    const savedSel = h('select', { doc }, h('option', { value: '', doc }, 'Saved configuration…'), ...savedNames.map(n => h('option', { value: n, doc }, n + ' (' + STUDY_DEFS[saved[n].body.type].label + ')'))) as HTMLSelectElement;
    const addSaved = h('button', { class: 'btn small', doc, onclick: () => {
      const it = saved[savedSel.value]?.body; if (!it) return; const def = STUDY_DEFS[it.type];
      const existing = rows.find(r => !r.removed && r.study.type === it.type);
      if (!def.multiple && existing) { existing.removed = true; existing.el.remove(); }
      addRow({ id: it.type + '-' + crypto.randomUUID(), type: it.type, enabled: true, settings: { ...def.defaults, ...it.settings }, ...(typeof it.name === 'string' ? { name: it.name } : {}) });
    } }, 'Add');
    const body = h('div', { doc }, list, h('div', { class: 'form-row', doc }, typeSel, add), ...(savedNames.length ? [h('div', { class: 'form-row', doc }, savedSel, addSaved)] : []),
      h('p', { class: 'form-hint', doc }, 'Out-of-range numbers are clamped to the allowed range when saved. Off: not computed. Hidden: computed (hover details, Inspector) but not drawn. The list order is the drawing order and the order of the study panes. Remove drops the instance and the state kept for it. MBO-derived inputs are not offered: the desk keeps no per-bar MBO series (docs/STUDIES.md#chart-inputs).'));
    if (await dialog('Studies', body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const live = rows.filter(r => !r.removed);
    const problems = live.filter(r => r.form).flatMap(r => studyFormProblems(r.study.type, r.form!.get(), watch?.store.inst.exchange, watch?.store.inst.tickSize));
    const studies: StudyConfig[] = live.map(r => {
      const out: StudyConfig = { ...r.study, enabled: r.enabled.checked, settings: r.form ? applyStudyForm(r.study.type, r.study.settings, r.form.get(), watch?.store.inst.exchange) : r.study.settings };
      const nm = r.name.value.trim().slice(0, 60); if (nm) out.name = nm; else delete out.name;
      if (r.hidden.checked) out.hidden = true; else delete out.hidden;
      if (!r.labels.checked) out.labels = false; else delete out.labels;
      if (r.styles) { const v = r.styles.get(), raw: Record<string, any> = {}; for (const [k] of studyOutputs(r.study.type)) raw[k] = { show: v[k + '.show'], color: v[k + '.color'], width: v[k + '.width'] ?? undefined, dash: v[k + '.dash'] === '' ? undefined : Number(v[k + '.dash']) }; const st = readStyles(r.study.type, raw); if (st) out.styles = st; else delete out.styles; }
      return out;
    });
    // A session-profiles study placed in the fixed column turns the column on when it is off (stated).
    const needColumn = studies.some(x => x.type === 'vprofiles' && x.enabled && x.settings.placement === 'column') && !chart.config.profiles.some(p => p.column === 'layouts');
    apply({ studies, ...(needColumn ? { profiles: toggleColumn(chart.config, 'layouts', true) } : {}) });
    apply({ panes: orderStudyPanes(chart.config.panes, studies) }); // study panes follow the list order; other panes keep their slots
    if (needColumn) toast('Session profiles placed in the fixed column: the VP-LAY profile column is turned on (Profile columns)', 'info', doc);
    for (const p of problems) toast(p, /kept/.test(p) ? 'warn' : 'info', doc);
  }
  /** TPO column settings (saved with the chart) and the coverage notes of the session it shows. */
  async function tpoDialog() {
    const c = chart.config.tpo;
    const f = form([
      { key: 'session', label: 'Session', type: 'select', options: [['eth', 'Whole session (ETH): periods from the session open'], ['rth', 'Regular hours only (RTH): periods from the RTH open'], ['custom', 'Custom daily window (below): periods from its open']], hint: 'RTH uses the desk\'s exchange session table and the exchange calendar (holidays, holiday trade dates and early closes; coverage and sources in the Sessions panel); before today\'s RTH opens, the previous trading day\'s RTH is shown. A custom window is a daily exchange-time window on the same trading dates. Applies to the profile, split columns, POC, value area, hover and notes.' },
      { key: 'windowFrom', label: 'Custom window from (HH:MM, exchange time)', type: 'text' },
      { key: 'windowTo', label: 'Custom window to (HH:MM, exclusive)', type: 'text', hint: 'Per trading date: from < to is that calendar day; from > to starts the calendar day before (e.g. 18:00–02:00). A clock time skipped by DST is the time the clocks jump to; a repeated one its first occurrence (stated).' },
      { key: 'scope', label: 'Profile', type: 'select', options: [['current', 'Current session (or RTH window)'], ['previous', 'Previous session (or RTH window)'], ['multiple', 'Last N, each its own profile side by side'], ['composite', 'Last N combined into one composite profile'], ['custom', 'Custom range (composite of the sessions it covers)'], ['dates', 'Chosen trading dates (below), side by side or combined']], hint: 'Last N side by side scrolls back with the mouse wheel over the column. Every scope uses the Session choice above: whole sessions (ETH) or RTH windows, each with periods from its own open. Composite and custom count one TPO per period of each session; letters restart in each session. A session the loaded data does not reach is reported, never filled: load more history days for older sessions.' },
      { key: 'sessions', label: 'N sessions (last N / composite)', type: 'number', min: TPO_MIN_SESSIONS, max: TPO_MAX_SESSIONS, step: 1, hint: 'Including the current one. Side by side, each session gets an equal share of the column width.' },
      { key: 'dates', label: 'Chosen trading dates (YYYY-MM-DD, comma-separated; up to ' + TPO_MAX_SESSIONS + ')', type: 'text' },
      { key: 'datesCombine', label: 'Combine the chosen dates into one profile', type: 'toggle' },
      { key: 'customFrom', label: 'Custom range from (YYYY-MM-DD HH:MM, exchange time)', type: 'text' },
      { key: 'customTo', label: 'Custom range to (exclusive)', type: 'text', hint: 'Trades before "from" or from "to" on are not counted; at most the newest ' + TPO_MAX_PIECES + ' sessions of the range are used (stated in the notes).' },
      { key: 'periodMinutes', label: 'Period length (minutes from the session or RTH open)', type: 'number', min: TPO_MIN_PERIOD, max: TPO_MAX_PERIOD, step: 1, hint: 'Each period is one letter; A is the first period after the session (or RTH) open.' },
      { key: 'display', label: 'Display', type: 'select', options: [['letters', 'Letters'], ['blocks', 'Blocks']], hint: 'Letters A–Z, a–z (then a second cycle); rows under 9 px are drawn as blocks. Blocks: one cell per period.' },
      { key: 'source', label: 'Prices counted', type: 'select', options: [['observed', 'Traded prices'], ['range', 'Low–high filled (TPO≈)']], hint: 'TPO≈ counts every price between each period\'s low and high, traded there or not.' },
      { key: 'vaPercent', label: 'Value area (% of all TPOs)', type: 'number', min: TPO_VA_MIN, max: TPO_VA_MAX, step: 1, hint: 'From TPO counts (periods), not volume: grown from the TPO POC two price rows at a time, the larger pair first, the upper pair on a tie.' },
      { key: 'vaShow', label: 'VAH / VAL', type: 'select', options: [['column', 'In the TPO column'], ['lines', 'In the column and as chart lines'], ['off', 'Off']] },
      { key: 'layout', label: 'Periods', type: 'select', options: [['combined', 'Combined profile'], ['split', 'Split: each period in its own column'], ['both', 'Split and combined side by side']], hint: 'Display only: POC and value area always come from the combined profile. When not all periods fit, the newest are shown and ‹N counts the earlier ones.' },
      { key: 'levels', label: 'Single prints, tails and poor highs / lows', type: 'toggle', hint: 'Marked at the column\'s left edge (single prints orange, tails blue) and as dotted "poor high / low" lines; by TPO counts on the profile shown. Provisional while the profile may still be in progress.' },
      { key: 'singleMin', label: 'Shortest single-print run marked (prices)', type: 'number', min: TPO_MIN_SINGLE, max: TPO_MAX_SINGLE, step: 1, hint: 'A price inside the range with no TPO (not traded, observed mode) breaks a run. A tail reaching an extreme is its excess.' },
      { key: 'ledgeMin', label: 'Shortest ledge (prices; with the levels above)', type: 'number', min: TPO_MIN_LEDGE, max: TPO_MAX_LEDGE, step: 1, hint: 'Equal TPO counts (2 or more) over this many prices with a smaller count just above or below.' },
      { key: 'ib', label: 'Initial balance on the TPO', type: 'toggle', hint: 'The price range of the first IB periods of each window drawn (not on composites); separate from the Initial Balance study.' },
      { key: 'ibPeriods', label: 'IB periods', type: 'number', min: 1, max: TPO_MAX_IB_PERIODS, step: 1, hint: '2 = the first hour at 30-minute periods.' },
      { key: 'nakedPoc', label: 'Naked TPO POCs of earlier windows (chart lines)', type: 'toggle', hint: 'Each complete window\'s TPO POC until a trade at it after the window ends (the profile levels\' touch rule).' },
      { key: 'nakedMax', label: 'Windows checked for naked TPO POCs', type: 'number', min: 1, max: TPO_MAX_NAKED, step: 1 },
      { key: 'nakedVa', label: 'Also naked TPO VAH / VAL of those windows', type: 'toggle', hint: 'Each window\'s TPO value area at the share above; the same touch rule from the window\'s end.' },
      { key: 'width', label: 'Column width (pixels)', type: 'number', min: TPO_MIN_WIDTH, max: TPO_MAX_WIDTH, step: 10, hint: 'Split columns need about 7 px per period with letters (blocks from 2 px).' },
      { key: 'show', label: 'Show the TPO column', type: 'toggle' },
    ], { ...c, nakedVa: !!c.nakedVa, dates: c.dates ?? '', datesCombine: !!c.datesCombine, width: chart.config.profiles.find(p => p.column === 'tpo')?.width ?? 130, show: chart.config.profiles.some(p => p.column === 'tpo') }, doc);
    const res = chart.tpoProfile(), sc = chart.tpoScoped(), notes = chart.tpoNotesNow(), body = h('div', { class: 'tpo-dialog', doc }, f.el);
    const at = (us: number) => chart.timeLabel(us, 86400) + ' ' + chart.timeLabel(us, 60), rth = c.session === 'rth', cw = c.session === 'custom', what = rth ? 'RTH window' : cw ? 'custom window' : 'session', opens = rth ? 'RTH open' : cw ? 'window open' : 'session open';
    const section = h('div', { class: 'tpo-coverage', doc }, h('div', { class: 'form-label', doc }, (() => { const w = chart.tpoWindowNow(); return !res || !sc || !w ? 'Shown session'
      : sc.scope === 'current' ? (w.session !== 'eth' && w.endUs !== null
        ? 'Shown ' + (w.session === 'rth' ? 'RTH window' : 'custom window ' + c.windowFrom + '–' + c.windowTo + (w.date ? ' of ' + w.date : '')) + ' (' + chart.timeLabel(w.startUs, 86400) + ' ' + chart.timeLabel(w.startUs, 60) + '–' + chart.timeLabel(w.endUs, 60) + (w.previousDay ? ', previous trading day' : '') + ', ' + c.periodMinutes + '-minute periods from the ' + opens + ')'
        : 'Shown session (' + chart.timeLabel(res.anchorUs, 86400) + ' ' + chart.timeLabel(res.anchorUs, 60) + ' open, ' + c.periodMinutes + '-minute periods)')
      : sc.scope === 'previous' ? 'Shown previous ' + what + ' (' + at(w.startUs) + (w.endUs !== null ? ' – ' + at(w.endUs) : '') + ', ' + c.periodMinutes + '-minute periods from its ' + opens + ')'
      : sc.scope === 'multiple' ? 'Shown last ' + sc.units.length + ' ' + what + 's side by side (' + sc.units.map(u => u.label).join(', ') + '; ' + c.periodMinutes + '-minute periods from each ' + opens + '): the values below are the newest\'s'
      : (sc.scope === 'composite' ? 'Shown composite of ' + res.keys!.sessions.length + ' ' + what + 's' : 'Shown custom range ' + c.customFrom + ' – ' + c.customTo) + ' (' + (res.keys ? res.keys.sessions.map(x => x.label).join(', ') : at(w.startUs) + (w.endUs !== null ? ' – ' + at(w.endUs) : '')) + '; ' + c.periodMinutes + '-minute periods from each ' + opens + ')'; })()));
    if (!res) section.append(h('p', { class: 'form-hint', doc }, 'No TPO yet: no bars, or daily bars.'));
    else {
      const first = res.periods[0], last = res.periods[res.periods.length - 1], nm = (p: { letter: string; cycle: number; startUs: number }) => p.letter + (p.cycle ? '(' + (p.cycle + 1) + ')' : '') + ' ' + chart.timeLabel(p.startUs, 60);
      section.append(h('p', { class: 'form-hint', doc }, first ? res.periods.length + ' period(s) with bars, ' + nm(first) + ' to ' + nm(last) + '; ' + res.rows.size + ' price(s); most periods at one price: ' + res.max : 'No prices counted.'));
      const va = chart.tpoValueAreaNow(), inst = watch?.store.inst;
      if (va && inst) section.append(h('p', { class: 'form-hint tpo-va', doc }, 'Value area ' + va.pct + '%: VAL ' + formatTick(inst, va.val) + ' – VAH ' + formatTick(inst, va.vah) + ' (POC ' + formatTick(inst, va.poc) + '; ' + va.inside + ' of ' + va.total + ' TPOs = ' + va.insidePct + '%)' + (res.source === 'range' ? ' — TPO≈ range-filled counts' : '') + (res.notes.some(n => n.level === 'warn') ? ' — computed from incomplete data: see the warnings below' : '')));
      const cols = chart.tpoSplitNow(), view = chart.tpoSplitView(), gaps = cols.filter(x => x.empty).length, unknown = cols.filter(x => x.noPrice).length;
      if (cols.length) section.append(h('p', { class: 'form-hint tpo-split', doc }, 'Split: ' + cols.length + ' period column(s)' + (gaps ? ', ' + gaps + ' of them empty (no bar)' : '') + (unknown ? ', ' + unknown + ' traded without located prices (range unknown)' : '') + (view ? (view.hidden || view.later ? '; at the current width ' + view.count + ' are shown, ' + view.hidden + ' earlier and ' + view.later + ' newer are not (scroll with the mouse wheel over the columns, or widen the column)' : '; all shown at the current width') : '; shown when Periods is split')));
      // Initial balance of each profile drawn.
      if (sc && inst && c.ib) for (const u of sc.units) { const x = chart.tpoIbOf(u); if (!x) continue;
        section.append(h('p', { class: 'form-hint tpo-ib', doc }, (u.label ? u.label + ': ' : 'Initial balance: ') + (x.ib ? 'IB ' + x.ib.first + (x.ib.periods > 1 ? '–' + x.ib.last : '') + ' ' + formatTick(inst, x.ib.low) + ' – ' + formatTick(inst, x.ib.high) + ' (' + x.ib.range + ' ticks), ' + x.ib.status + (x.ib.notes.length ? ' — ' + x.ib.notes.map(n => n.text).join('; ') : '') : x.reason))); }
      // Naked TPO POCs of the earlier windows.
      const nk = chart.tpoNakedNow();
      if (nk && inst) section.append(h('p', { class: 'form-hint tpo-naked', doc }, nk.levels.length ? 'Naked TPO POCs: ' + (nk.levels.filter(l => l.touchedAt === null).map(l => l.label + ' ' + formatTick(inst, l.tick) + (l.partial ? ' ⚠' : '')).join(' · ') || 'none') + (nk.levels.some(l => l.touchedAt !== null) ? ' — traded again: ' + nk.levels.filter(l => l.touchedAt !== null).map(l => l.label + ' ' + formatTick(inst, l.tick)).join(' · ') : '') : 'Naked TPO POCs: no complete window yet.'));
      if (nk) for (const n of nk.notes) section.append(h('p', { class: 'tpo-note ' + n.level, doc }, (n.level === 'warn' ? '⚠ ' : 'ⓘ ') + n.text));
      // Side by side: each session's own profile, POC and value area.
      if (sc && sc.units.length > 1 && inst) for (const u of sc.units) { const r = u.result, uva = c.vaShow !== 'off' ? tpoValueArea(r, c.vaPercent) : null;
        section.append(h('p', { class: 'form-hint tpo-unit', doc }, u.label + ': ' + (r.periods.length ? r.periods.length + ' period(s) with bars, ' + r.rows.size + ' price(s)' + (r.poc !== null ? ', POC ' + formatTick(inst, r.poc) : '') + (uva ? ', VAL ' + formatTick(inst, uva.val) + ' – VAH ' + formatTick(inst, uva.vah) : '') : 'no prices counted') + (r.notes.some(n => n.level === 'warn') ? ' — see the warnings below' : ''))); }
      // TPO levels of each profile shown (single prints, tails, poor high / low).
      if (sc && inst && c.levels) for (const u of sc.units) { const lv = chart.tpoLevelsOf(u); if (!lv) continue;
        const parts = [...lv.runs.map(x => (x.kind === 'single' ? 'single prints' : x.kind) + ' ' + formatTick(inst, x.from) + (x.to !== x.from ? '–' + formatTick(inst, x.to) : '') + ' (' + (x.to - x.from + 1) + ')'), ...(lv.poorHigh !== null ? ['poor high ' + formatTick(inst, lv.poorHigh)] : []), ...(lv.poorLow !== null ? ['poor low ' + formatTick(inst, lv.poorLow)] : []),
          'high: ' + lv.high, 'low: ' + lv.low, ...lv.ledges.map(g => 'ledge ' + formatTick(inst, g.from) + '–' + formatTick(inst, g.to) + ' (' + g.count + ' TPOs, drop ' + g.drop + ')')];
        section.append(h('p', { class: 'form-hint tpo-levels', doc }, (u.label ? u.label + ': ' : 'Levels: ') + (parts.length ? parts.join(' · ') : 'no single prints, tails or poor extremes') + (lv.provisional && parts.length ? ' (provisional)' : ''))); }
      for (const n of notes) section.append(h('p', { class: 'tpo-note ' + n.level, doc }, (n.level === 'warn' ? '⚠ ' : 'ⓘ ') + n.text));
      if (!notes.length) section.append(h('p', { class: 'form-hint', doc }, 'No coverage notes.'));
    }
    body.append(section);
    if (await dialog('TPO settings and coverage', body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get(), minutes = Number(v.periodMinutes), ok = Number.isInteger(minutes) && minutes >= TPO_MIN_PERIOD && minutes <= TPO_MAX_PERIOD;
    const pct = Number(v.vaPercent), okVa = Number.isInteger(pct) && pct >= TPO_VA_MIN && pct <= TPO_VA_MAX;
    const on = chart.config.profiles.some(p => p.column === 'tpo'), width = Number(v.width), okW = Number.isInteger(width) && width >= TPO_MIN_WIDTH && width <= TPO_MAX_WIDTH;
    let profiles = Boolean(v.show) !== on ? toggleColumn(chart.config, 'tpo', Boolean(v.show)) : chart.config.profiles;
    if (okW && profiles.some(p => p.column === 'tpo' && p.width !== width)) profiles = profiles.map(p => p.column === 'tpo' && p.width !== width ? { ...p, width } : p);
    const nS = Number(v.sessions), okS = Number.isInteger(nS) && nS >= TPO_MIN_SESSIONS && nS <= TPO_MAX_SESSIONS;
    const nM = Number(v.singleMin), okM = Number.isInteger(nM) && nM >= TPO_MIN_SINGLE && nM <= TPO_MAX_SINGLE;
    const nL = Number(v.ledgeMin), okL = Number.isInteger(nL) && nL >= TPO_MIN_LEDGE && nL <= TPO_MAX_LEDGE, nN = Number(v.nakedMax), okN = Number.isInteger(nN) && nN >= 1 && nN <= TPO_MAX_NAKED, nI = Number(v.ibPeriods), okI = Number.isInteger(nI) && nI >= 1 && nI <= TPO_MAX_IB_PERIODS;
    const wf = String(v.windowFrom ?? '').trim(), wt = String(v.windowTo ?? '').trim();
    const read = readTpoSettings({ ...c, periodMinutes: ok ? minutes : c.periodMinutes, display: v.display, source: v.source, vaPercent: okVa ? pct : c.vaPercent, vaShow: v.vaShow, layout: v.layout, session: v.session, scope: v.scope, sessions: okS ? nS : c.sessions, customFrom: v.customFrom ?? '', customTo: v.customTo ?? '', levels: Boolean(v.levels), singleMin: okM ? nM : c.singleMin,
      windowFrom: parseClock(wf) !== null ? wf : c.windowFrom, windowTo: parseClock(wt) !== null ? wt : c.windowTo, ledgeMin: okL ? nL : c.ledgeMin, nakedPoc: Boolean(v.nakedPoc), nakedVa: Boolean(v.nakedVa), dates: String(v.dates ?? ''), datesCombine: Boolean(v.datesCombine), nakedMax: okN ? nN : c.nakedMax, ib: Boolean(v.ib), ibPeriods: okI ? nI : c.ibPeriods });
    if (parseClock(wf) === null || parseClock(wt) === null) toast('TPO custom window must be HH:MM – HH:MM: ' + c.windowFrom + '–' + c.windowTo + ' kept', 'warn', doc);
    if (!okL || !okN || !okI) toast('TPO ledge (' + TPO_MIN_LEDGE + '–' + TPO_MAX_LEDGE + '), naked windows (1–' + TPO_MAX_NAKED + ') and IB periods (1–' + TPO_MAX_IB_PERIODS + ') must be whole numbers in range: the previous value is kept', 'warn', doc);
    apply({ tpo: read.settings, ...(profiles !== chart.config.profiles ? { profiles } : {}) });
    if (!okM) toast('TPO single-print run must be a whole number of prices ' + TPO_MIN_SINGLE + '–' + TPO_MAX_SINGLE + ': ' + c.singleMin + ' kept', 'warn', doc);
    if (!okS) toast('TPO sessions must be a whole number ' + TPO_MIN_SESSIONS + '–' + TPO_MAX_SESSIONS + ': ' + c.sessions + ' kept', 'warn', doc);
    for (const p of read.problems) toast(p, 'warn', doc); // e.g. a custom range that is not a date and time: cleared
    if (!okW) toast('TPO column width must be a whole number of pixels ' + TPO_MIN_WIDTH + '–' + TPO_MAX_WIDTH + ': kept', 'warn', doc);
    if (!ok) toast('TPO period must be a whole number of minutes ' + TPO_MIN_PERIOD + '–' + TPO_MAX_PERIOD + ': ' + c.periodMinutes + ' kept', 'warn', doc);
    if (!okVa) toast('TPO value area must be a whole percent ' + TPO_VA_MIN + '–' + TPO_VA_MAX + ': ' + c.vaPercent + '% kept', 'warn', doc);
  }
  /** Each Initial Balance on the chart: window, high / low / range, status and coverage notes; settings are edited in Studies. */
  async function ibDialog() {
    const list = chart.ibInfo(), inst = watch?.store.inst, body = h('div', { class: 'ib-dialog', doc });
    // An exact tape-trade time, or only the source interval (history): never a bucket start shown as a first-touch time.
    const when = (x: IbTime | null) => !x ? 'time unknown' : x.kind === 'exact' ? chart.timeLabel(x.us, 1) : 'within ' + chart.timeLabel(x.fromUs, 60) + '–' + chart.timeLabel(x.toUs, 60) + (x.source === 'history row' ? ' history row' : ' bar') + ', exact time unknown';
    if (!list.length) body.append(h('p', { class: 'form-hint', doc }, 'No Initial Balance on this chart: turn it on with IB on the Templates bar or Studies → Initial Balance.'));
    for (const x of list) {
      const r = x.result, sec = h('div', { class: 'ib-item', doc });
      sec.append(h('div', { class: 'form-label', doc }, STUDY_DEFS.ib.describe({ ...STUDY_DEFS.ib.defaults, ...x.settings }) + (r ? ' — ' + r.status : '')));
      if (r) {
        sec.append(h('p', { class: 'form-hint', doc }, 'Window ' + chart.timeLabel(r.startUs, 86400) + ' ' + chart.timeLabel(r.startUs, 60) + '–' + chart.timeLabel(r.endUs, 60) + (r.high !== null && r.low !== null && inst ? ' · high ' + formatTick(inst, r.high) + ' (' + when(r.highAt) + ') · low ' + formatTick(inst, r.low) + ' (' + when(r.lowAt) + ') · range ' + (r.range! * inst.tickSize).toFixed(inst.priceDecimals) + ' (' + r.range + ' ticks)' : ' · no price inside the window yet')));
        for (const n of r.notes) sec.append(h('p', { class: 'tpo-note ' + n.level, doc }, (n.level === 'warn' ? '⚠ ' : 'ⓘ ') + n.text));
        // Range extensions (from this result only): the drawn tick-rounded price, and the exact value when it was rounded.
        const ext = x.extensions;
        if (ext && inst) {
          // The exact (unrounded) price at full precision — not the instrument's display precision (e.g. 6E 1.100225, ZN 100.0703125).
          const tickText = (t: number) => ibExactPrice(t, inst.tickSize);
          sec.append(h('p', { class: 'form-hint ib-ext', doc }, ext.levels.length ? 'Extensions' + (ext.status === 'developing' ? ' (provisional)' : ext.status === 'incomplete' ? ' (from an incomplete IB)' : '') + ': '
            + ext.levels.map(e => (e.side === 'up' ? 'IBH+' : 'IBL−') + e.multiple + '× ' + formatTick(inst, e.tick) + (e.rounded ? ' (exact ' + tickText(e.exactTicks) + ', rounded to the nearest tick, halves away from the IB)' : '')).join(' · ') : ext.note ?? ''));
          if (ext.levels.length && ext.note) sec.append(h('p', { class: 'tpo-note ' + (ext.status === 'incomplete' ? 'warn' : 'info'), doc }, (ext.status === 'incomplete' ? '⚠ ' : 'ⓘ ') + ext.note));
        }
      } else sec.append(h('p', { class: 'form-hint', doc }, 'No data yet.'));
      for (const p of x.problems) sec.append(h('p', { class: 'tpo-note warn', doc }, '⚠ saved setting: ' + p));
      body.append(sec);
    }
    const r = await dialog('Initial Balance', body, [{ id: 'settings', label: 'Settings…', kind: 'outline' }, { id: 'close', label: 'Close', kind: 'primary' }], doc);
    if (r === 'settings') void studiesDialog();
  }
  /** Profile levels: each session's POC / value area, the developing and naked levels, nodes and coverage notes; settings are edited in Studies. */
  async function levelsDialog() {
    const list = chart.levelsInfo(), inst = watch?.store.inst, body = h('div', { class: 'levels-dialog', doc });
    if (!list.length) body.append(h('p', { class: 'form-hint', doc }, 'No profile levels on this chart: turn them on with P-LVL on the Templates bar or Studies → Profile levels.'));
    for (const x of list) {
      const sec = h('div', { class: 'levels-item', doc }), f = (t: number | null) => t === null || !inst ? '—' : formatTick(inst, t);
      sec.append(h('div', { class: 'form-label', doc }, STUDY_DEFS.plevels.describe({ ...STUDY_DEFS.plevels.defaults, ...x.set })));
      // Profile values without the histogram: each session's POC, value area and volume (newest first, at most 10).
      for (const s of [...x.sessions].reverse().slice(0, 10)) sec.append(h('p', { class: 'form-hint levels-session', doc }, chart.timeLabel(s.startUs, 86400) + ' ' + chart.timeLabel(s.startUs, 60) + (s.complete ? '' : ' (developing)') + ': POC ' + f(s.profile.poc) + ' · VAL ' + f(s.profile.val) + ' – VAH ' + f(s.profile.vah) + ' · ' + formatVolume(s.profile.total) + ' contracts at located prices' + (s.partial ? ' · partly loaded' : '') + (s.noPrice ? ' · ' + s.noPrice + ' bar(s) without price detail' : '') + (s.unsplit ? ' · ' + s.unsplit + ' bar(s) left out' : '')));
      if (x.naked) sec.append(h('p', { class: 'form-hint levels-naked', doc }, x.naked.levels.length ? 'Naked: ' + x.naked.levels.filter(l => l.touchedAt === null).map(l => l.kind.toUpperCase() + ' ' + f(l.tick) + ' (' + chart.timeLabel(l.startUs, 86400) + ')').join(' · ') + (x.naked.levels.some(l => l.touchedAt !== null) ? ' — traded again: ' + x.naked.levels.filter(l => l.touchedAt !== null).map(l => l.kind.toUpperCase() + ' ' + f(l.tick) + ' (' + chart.timeLabel(l.startUs, 86400) + ')').join(' · ') : '') : 'Naked: no completed session yet.'));
      if (x.set.nodes) sec.append(h('p', { class: 'form-hint levels-nodes', doc }, x.nodes.length ? 'Nodes (current session): ' + x.nodes.map(n => (n.kind === 'hvn' ? 'HVN ' : 'LVN ') + f(n.tick) + ' (' + formatVolume(n.volume) + ')').join(' · ') : 'Nodes: none at this prominence.'));
      for (const n of x.notes) sec.append(h('p', { class: 'tpo-note ' + n.level, doc }, (n.level === 'warn' ? '⚠ ' : 'ⓘ ') + n.text));
      for (const p of x.problems) sec.append(h('p', { class: 'tpo-note warn', doc }, '⚠ saved setting: ' + p));
      body.append(sec);
    }
    const r = await dialog('Profile levels', body, [{ id: 'settings', label: 'Settings…', kind: 'outline' }, { id: 'close', label: 'Close', kind: 'primary' }], doc);
    if (r === 'settings') void studiesDialog();
  }
  /** Session profiles on the chart: each drawn profile's POC / value area, volume by side and coverage; settings are edited in Studies. */
  async function layoutDialog() {
    const list = chart.layoutInfo(), inst = watch?.store.inst, body = h('div', { class: 'layout-dialog', doc });
    if (!list.length) body.append(h('p', { class: 'form-hint', doc }, 'No session profiles on this chart: turn them on with VP-LAY on the Templates bar or Studies → Session volume profiles on the chart.'));
    for (const x of list) {
      const sec = h('div', { class: 'layout-item', doc }), f = (t: number | null) => t === null || !inst ? '—' : formatTick(inst, t);
      sec.append(h('div', { class: 'form-label', doc }, STUDY_DEFS.vprofiles.describe({ ...STUDY_DEFS.vprofiles.defaults, ...x.set })));
      for (const d of [...x.profiles].reverse()) sec.append(h('p', { class: 'form-hint layout-profile', doc }, (({ visible: 'Visible bars from ', swings: 'Swing leg from ', ranges: x.set.combine ? 'Ranges combined from ' : 'Range from ' } as Record<string, string>)[x.set.layout] ?? (d.keys.length > 1 ? 'Composite of ' + d.keys.length + ' sessions from ' : 'Session ')) + chart.timeLabel(d.startUs, 86400) + ' ' + chart.timeLabel(d.startUs, 60) + (d.developing ? ' (developing)' : '') + ': POC ' + f(d.profile.poc) + ' · VAL ' + f(d.profile.val) + ' – VAH ' + f(d.profile.vah)
        + ' · bid ' + formatVolume(d.sell) + ' · ask ' + formatVolume(d.buy) + (d.unknown ? ' · no side ' + formatVolume(d.unknown) : '') + ' · total ' + formatVolume(d.profile.total) + (d.noPriceVolume ? ' · ' + formatVolume(d.noPriceVolume) + ' without price detail (not placed)' : '') + (d.unsplit ? ' · ' + d.unsplit + ' bar(s) left out' : '')));
      // Levels on each drawn profile (naked POC / VAH / VAL and nodes), newest first.
      if (x.levels) [...x.profiles].map((d, i) => [d, x.levels![i]] as const).reverse().forEach(([d, lv]) => {
        if (!lv || (!lv.naked.length && !lv.nodes.length && !x.set.naked && !x.set.nodes)) return;
        const name = chart.timeLabel(d.startUs, 86400) + ' ' + chart.timeLabel(d.startUs, 60);
        const naked = x.set.naked ? (d.developing ? 'naked: none while developing' : 'naked: ' + (lv.naked.filter(l => l.touchedAt === null).map(l => l.kind.toUpperCase() + ' ' + f(l.tick)).join(' · ') || 'none') + (lv.naked.some(l => l.touchedAt !== null) ? ' — traded again: ' + lv.naked.filter(l => l.touchedAt !== null).map(l => l.kind.toUpperCase() + ' ' + f(l.tick)).join(' · ') : '')) : '';
        const nodes = x.set.nodes ? 'nodes: ' + (lv.nodes.map(n => (n.kind === 'hvn' ? 'HVN ' : 'LVN ') + f(n.tick)).join(' · ') || 'none at this prominence') : '';
        sec.append(h('p', { class: 'form-hint layout-levels', doc }, name + ': ' + [naked, nodes].filter(Boolean).join(' · ')));
      });
      for (const n of [...x.notes, ...x.profiles.flatMap(d => d.notes), ...(x.levelNotes ?? [])]) sec.append(h('p', { class: 'tpo-note ' + n.level, doc }, (n.level === 'warn' ? '⚠ ' : 'ⓘ ') + n.text));
      for (const p of x.problems) sec.append(h('p', { class: 'tpo-note warn', doc }, '⚠ saved setting: ' + p));
      body.append(sec);
    }
    const r = await dialog('Session volume profiles', body, [{ id: 'settings', label: 'Settings…', kind: 'outline' }, { id: 'close', label: 'Close', kind: 'primary' }], doc);
    if (r === 'settings') void studiesDialog();
  }
  async function settingsDialog() {
    const c = chart.config, fp = c.footprint;
    const f = form([
      { key: 'rowTicks', label: 'Footprint row size (ticks, 0 = auto)', type: 'number', min: 0, max: 1000, step: 1 },
      { key: 'mode', label: 'Footprint style', type: 'select', options: [['bidask', 'Bid × Ask'], ['delta', 'Delta'], ['volume', 'Volume profile'], ['deltaVolume', 'Delta + volume'], ['profile', 'Buy/Sell profile']] },
      { key: 'display', label: 'Footprint presentation', type: 'select', options: [['boxes', 'Boxes (cells with numbers)'], ['histogram', 'Histograms (bars ∝ value)']], hint: 'For Bid × Ask, Delta and Delta + volume; the two profile styles are histograms already.' },
      { key: 'minSize', label: 'Size filter: minimum contracts (0 = off)', type: 'number', min: 0, step: 1 },
      { key: 'filterUnit', label: 'Size filter counts', type: 'select', options: [['print', 'Prints (each trade)'], ['order', 'Aggressive orders (same time and side, inside the bar)']], hint: 'Filtered and total contracts are in the hover. History bars carry no trade sizes: under a filter they show "no trade sizes", never unfiltered cells.' },
      { key: 'auctions', label: 'Auction prints in the footprint and volume profiles', type: 'select', options: [['include', 'Include (default)'], ['exclude', 'Exclude']], hint: AUCTION_RULE_TEXT + '. Excluded prints leave the footprint rows, profile columns, VP studies, session profiles, the Volume pane and the VWAP studies; candles are unchanged.' },
      { key: 'numbers', label: 'Footprint numbers', type: 'select', options: [['compact', 'Compact (12.3K)'], ['full', 'Full (12345)']] },
      { key: 'zeros', label: 'Zero values in a traded row', type: 'select', options: [['show', '0'], ['blank', 'Blank'], ['dash', '–']] },
      { key: 'colorBy', label: 'Cell background', type: 'select', options: [['delta', 'By delta (green/purple ranges)'], ['volume', 'By volume'], ['none', 'None']] },
      { key: 'textBy', label: 'Cell text colour', type: 'select', options: [['imbalance', 'Imbalances / dominant side only'], ['side', 'By side (bid / ask / delta sign)'], ['plain', 'Plain']] },
      { key: 'highlight', label: 'Highlight', type: 'select', options: [['imbalance', 'Imbalances'], ['dominant', 'Dominant side at every price']] },
      { key: 'compare', label: 'Imbalance comparison', type: 'select', options: [['diagonal', 'Diagonal (ask vs bid one row below)'], ['horizontal', 'Same price (ask vs bid)']] },
      { key: 'imbalanceRatio', label: 'Imbalance ratio (×)', type: 'number', min: 1.1, max: 20, step: 0.1 },
      { key: 'imbalanceMin', label: 'Imbalance minimum volume', type: 'number', min: 0, step: 1 },
      { key: 'zeroPolicy', label: 'Imbalance against zero', type: 'select', options: [['minimum', 'Counts at minimum × ratio'], ['skip', 'Never (no ratio)'], ['any', 'Counts at the minimum']] },
      { key: 'stacked', label: 'Stacked imbalance rows', type: 'number', min: 2, max: 10, step: 1 },
      { key: 'showPoc', label: 'Bar point of control', type: 'toggle' }, { key: 'showImbalance', label: 'Show imbalances', type: 'toggle' }, { key: 'showCandle', label: 'Candle strip in footprint', type: 'toggle' },
      { key: 'heatContrast', label: 'Heatmap contrast', type: 'number', min: 0.1, max: 10, step: 0.1 }, { key: 'heatOpacity', label: 'Heatmap opacity', type: 'number', min: 0.1, max: 1, step: 0.05 },
      ...STAT_ROWS.map(([k, label]) => ({ key: 'stat_' + k, label: 'Stats grid row: ' + label, type: 'toggle' as const })),
      { key: 'cotFrom', label: 'Close of trade from', type: 'select', options: [['first', 'The first print at the high / low'], ['last', 'The last print at the high / low']] },
      { key: 'historyDays', label: 'History days to load (time bars)' + (marketId?.startsWith('schwab|') ? '; Schwab keeps about 6 weeks of 1-minute bars, 7 months of 5-minute, 8 of 10 to 30-minute' : ''), type: 'number', min: 0, max: marketId?.startsWith('schwab|') ? SCHWAB_HISTORY_DAYS : 60, step: 1 },
      { key: 'rightMargin', label: 'Right margin (pixels)', type: 'number', min: 0, max: 800, step: 10 },
    ], { rowTicks: fp.rowTicks === 'auto' ? 0 : fp.rowTicks, mode: fp.mode, colorBy: fp.colorBy, imbalanceRatio: fp.imbalanceRatio, imbalanceMin: fp.imbalanceMin, stacked: fp.stacked, showPoc: fp.showPoc, showImbalance: fp.showImbalance, showCandle: fp.showCandle,
      display: fp.display, minSize: fp.minSize, filterUnit: fp.filterUnit, numbers: fp.numbers, zeros: fp.zeros, textBy: fp.textBy, highlight: fp.highlight, compare: fp.compare, zeroPolicy: fp.zeroPolicy, cotFrom: c.stats.cotFrom ?? 'first',
      heatContrast: c.heatmap.contrast, heatOpacity: c.heatmap.opacity, historyDays: c.historyDays, rightMargin: c.rightMargin, auctions: c.auctions === 'exclude' ? 'exclude' : 'include',
      ...Object.fromEntries(STAT_ROWS.map(([k]) => ['stat_' + k, c.stats.rows.includes(k)])) }, doc);
    if (await dialog('Chart settings', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get();
    // The form's values pass through the same reader as saved charts: anything out of range is reported and replaced.
    const read = readFootprintSettings({ ...fp, rowTicks: v.rowTicks > 0 ? v.rowTicks : 'auto', mode: v.mode, colorBy: v.colorBy, imbalanceRatio: v.imbalanceRatio, imbalanceMin: v.imbalanceMin, stacked: v.stacked, showPoc: v.showPoc, showImbalance: v.showImbalance, showCandle: v.showCandle,
      display: v.display, minSize: v.minSize, filterUnit: v.filterUnit, numbers: v.numbers, zeros: v.zeros, textBy: v.textBy, highlight: v.highlight, compare: v.compare, zeroPolicy: v.zeroPolicy });
    for (const p of read.problems) toast(p, 'warn', doc);
    apply({ footprint: read.settings, auctions: v.auctions === 'exclude' ? 'exclude' : 'include',
      heatmap: { ...c.heatmap, contrast: v.heatContrast, opacity: v.heatOpacity }, historyDays: v.historyDays, rightMargin: v.rightMargin,
      // Keep the user's existing row order; add newly chosen rows in the standard order.
      stats: { ...c.stats, cotFrom: v.cotFrom === 'last' ? 'last' : 'first', rows: [...c.stats.rows.filter(k => v['stat_' + k]), ...STAT_ROWS.map(([k]) => k).filter(k => v['stat_' + k] && !c.stats.rows.includes(k))] } });
  }
  /** Heatmap display, coverage, regime, smoothing and liquidity-flow settings (docs/HEATMAP.md#settings; core/heat-view.mjs readHeatSettings). */
  async function heatDialog() {
    const hm = chart.config.heatmap;
    const f = form([
      { key: 'palette', label: 'Palette', type: 'select', options: Object.entries(HEAT_PALETTES).map(([k, p]) => [k, p.label] as [string, string]) },
      { key: 'scale', label: 'Intensity scale', type: 'select', options: [['log', 'Logarithmic'], ['sqrt', 'Square root'], ['linear', 'Linear']] },
      { key: 'saturation', label: 'Saturation (top colour)', type: 'select', options: [['auto', 'Automatic: percentile of the visible sizes'], ['fixed', 'Fixed size']], hint: 'Both are divided by the contrast. The legend shows the size that gets the top colour.' },
      { key: 'satPct', label: 'Automatic: percentile', type: 'number', min: 50, max: 100, step: 0.5 }, { key: 'satFixed', label: 'Fixed: contracts', type: 'number', min: 1, step: 1 },
      { key: 'contrast', label: 'Contrast', type: 'number', min: 0.1, max: 10, step: 0.1 }, { key: 'opacity', label: 'Opacity', type: 'number', min: 0.05, max: 1, step: 0.05 },
      { key: 'sides', label: 'Value at a price', type: 'select', options: [['bidFirst', 'Bid size, else ask size'], ['sum', 'Bid + ask'], ['max', 'Larger side'], ['bid', 'Bid only'], ['ask', 'Ask only']] },
      { key: 'minSize', label: 'Size filter: smallest shown (0 = off)', type: 'number', min: 0, step: 1 }, { key: 'maxSize', label: 'Size filter: largest shown (0 = off)', type: 'number', min: 0, step: 1 },
      { key: 'filterMode', label: 'Filtered sizes', type: 'select', options: [['hide', 'Hidden (still count in the automatic saturation)'], ['remove', 'Removed (not in the saturation either)']] },
      { key: 'depthTicks', label: 'Depth limit: ticks from the best bid / ask (0 = all recorded)', type: 'number', min: 0, max: 10000, step: 1 },
      { key: 'priceRows', label: 'Price resolution: ticks per row', type: 'number', min: 1, max: 1000, step: 1 },
      { key: 'timeRes', label: 'Time resolution', type: 'select', options: [['auto', 'Automatic (250 ms under 30 min visible, else 2 s)'], ['fine', '250 ms (last 30 minutes only)'], ['coarse', '2 s (whole session)'], ['5s', '5 s buckets'], ['15s', '15 s buckets'], ['60s', '1 min buckets']] },
      { key: 'timeAgg', label: 'Bucket value', type: 'select', options: [['max', 'Largest sample'], ['mean', 'Mean of samples'], ['last', 'Last sample']] },
      HEAT_BOOK_FIELD,
      { key: 'legend', label: 'Legend (units, saturation, filter)', type: 'toggle' }, { key: 'coverage', label: 'Show coverage gaps (no depth / stale book)', type: 'toggle' }, { key: 'regime', label: 'TD Regime strip', type: 'toggle' },
      { key: 'smoothing', label: 'Book speed / spread panes: smoothing', type: 'select', options: [['none', 'None'], ['ema', 'Exponential'], ['sma', 'Simple moving average']], hint: 'A bar containing a heat gap is left empty and the smoothing restarts after it.' },
      { key: 'smoothN', label: 'Smoothing length (bars)', type: 'number', min: 2, max: 200, step: 1 },
      { key: 'flowDepth', label: 'Liquidity flow: ticks from the best bid / ask', type: 'number', min: 1, max: 400, step: 1 },
      { key: 'flowSide', label: 'Liquidity flow: side', type: 'select', options: [['both', 'Bid and ask'], ['bid', 'Bid'], ['ask', 'Ask']] },
      { key: 'flowSeries', label: 'Liquidity flow: cumulative series', type: 'select', options: [['net', 'Net (added − removed)'], ['added', 'Added'], ['removed', 'Removed'], ['executed', 'Removed by executions'], ['unknown', 'Removed, unknown cause']], hint: 'Removal not linked to a print at that price and side is "unknown cause": the heat data cannot tell a cancel from a modify.' },
      { key: 'flowReset', label: 'Liquidity flow: reset', type: 'select', options: [['session', 'Each session (chart reset)'], ['none', 'Never'], ['anchor', 'From an anchor time']] },
      { key: 'flowDecay', label: 'Liquidity flow: decay half-life (s, 0 = none)', type: 'number', min: 0, max: 86400, step: 1 },
    ], { ...hm, flowDepth: hm.flow.depthTicks, flowSide: hm.flow.side, flowSeries: hm.flow.series || 'net', flowReset: hm.flow.reset, flowDecay: hm.flow.decaySec }, doc);
    if (await dialog('Heatmap settings', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get();
    const read = readHeatSettings({ ...hm, ...v, flow: { ...hm.flow, depthTicks: v.flowDepth, side: v.flowSide, series: v.flowSeries, reset: v.flowReset, decaySec: v.flowDecay, anchorUs: v.flowReset === 'anchor' && !hm.flow.anchorUs ? chart.clock() : hm.flow.anchorUs } });
    for (const p of read.problems) toast(p, 'warn', doc);
    apply({ heatmap: read.settings as ChartConfig['heatmap'] });
  }
  /** Big-trade bubbles (docs/TAPE.md#bubbles): grouping, mode, execution and visual size filters, threshold and marker style. */
  async function bubbleDialog() {
    const b = readBubbleSettings(chart.config.bubbles);
    const f = form([
      { key: 'group', label: 'Bubble per', type: 'select', options: [['order', 'Aggressive order (same time and side)'], ['raw', 'Print (each trade, raw)'], ['window', 'Time window (all prints, both sides)']], hint: 'The browser has no aggressor order ids, so an order is consecutive prints with the same exchange time and side. Prints without a side are never an order.' },
      { key: 'windowMs', label: 'Time window (ms)', type: 'select', options: WINDOW_CHOICES_MS.map(v => [String(v), v + ' ms'] as [string, string]) },
      { key: 'mode', label: 'Size by', type: 'select', options: [['volume', 'Volume (colour = side)'], ['delta', 'Delta |buy − sell| (colour = sign)'], ['split', 'Volume, drawn split buy / sell / no side']] },
      { key: 'execMin', label: 'Execution filter: smallest print counted (0 = off)', type: 'number', min: 0, step: 1 },
      { key: 'execMax', label: 'Execution filter: largest print counted (0 = off)', type: 'number', min: 0, step: 1 },
      { key: 'threshold', label: 'Big-trade minimum (0 = automatic)', type: 'number', min: 0, step: 1 },
      { key: 'autoPct', label: 'Automatic: percentile', type: 'number', min: 50, max: 99.99, step: 0.1 },
      { key: 'autoMinutes', label: 'Automatic: trailing minutes (same session)', type: 'number', min: 1, max: 480, step: 1 },
      { key: 'autoMinSample', label: 'Automatic: minimum groups before bubbles show', type: 'number', min: 1, step: 1 },
      { key: 'autoFloor', label: 'Automatic: never below', type: 'number', min: 0, step: 1 },
      { key: 'visualMax', label: 'Visual filter: hide bubbles above (0 = off)', type: 'number', min: 0, step: 1 },
      { key: 'scaling', label: 'Bubble scaling', type: 'select', options: [['sqrt', 'Area ∝ size'], ['linear', 'Radius ∝ size'], ['log', 'Logarithmic']] },
      { key: 'scale', label: 'Bubble size', type: 'number', min: 0.1, max: 10, step: 0.1 },
      { key: 'minRadius', label: 'Smallest radius (px)', type: 'number', min: 1, max: 100, step: 1 }, { key: 'maxRadius', label: 'Largest radius (px)', type: 'number', min: 1, max: 200, step: 1 },
      { key: 'opacity', label: 'Fill opacity', type: 'number', min: 0, max: 1, step: 0.05 }, { key: 'outline', label: 'Outline width (px, 0 = none)', type: 'number', min: 0, max: 10, step: 0.5 },
      { key: 'showText', label: 'Show size inside bubbles', type: 'toggle', hint: 'Colours: Theme → Trades (big trade buy / sell / no aggressor).' },
    ], { ...b, windowMs: String(b.windowMs), threshold: b.threshold === 'auto' ? 0 : b.threshold }, doc);
    if (await dialog('Big trades', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get() as any;
    apply({ bubbles: readBubbleSettings({ ...b, ...v, windowMs: Number(v.windowMs), threshold: v.threshold > 0 ? v.threshold : 'auto', enabled: true }) as ChartConfig['bubbles'] });
  }
  /** E17 absorption and E18 sweep / stop-run display controls (docs/TAPE.md#signals). Detection parameters are the server's, fixed. */
  async function signalDialog() {
    const g = readSignalFilters(chart.config.signals.filters);
    const f = form([
      { key: 'absMin', label: 'Absorption: minimum traded into the level', type: 'number', min: 0, step: 1, hint: 'The desk server detects absorption with fixed rules (traded ≥ max(25, 4 × 99th pct order size) at one level within 10 s, price not through). These controls only hide or fade what it found.' },
      { key: 'absPrints', label: 'Absorption: minimum prints', type: 'number', min: 0, step: 1 },
      { key: 'absMultiple', label: 'Absorption: at least × the detection threshold (0 = off)', type: 'number', min: 0, step: 0.1 },
      { key: 'absBroken', label: 'Absorption broken later (price traded through)', type: 'select', options: [['faded', 'Faded'], ['show', 'Shown'], ['hide', 'Hidden']] },
      { key: 'swMin', label: 'Sweeps: minimum size', type: 'number', min: 0, step: 1 },
      { key: 'swLevels', label: 'Sweeps: minimum price levels (≥ 3)', type: 'number', min: 3, step: 1 },
      { key: 'stShow', label: 'Stop runs: show', type: 'toggle', hint: 'Inferred: a sweep (≥ 3 levels) that took out the session high or low. Rithmic sends no stop-order flag, so a stop origin is never confirmed.' },
      { key: 'stMin', label: 'Stop runs: minimum size', type: 'number', min: 0, step: 1 },
      { key: 'stLevels', label: 'Stop runs: minimum price levels (≥ 3)', type: 'number', min: 3, step: 1 },
    ], { absMin: g.absorption.minSize, absPrints: g.absorption.minPrints, absMultiple: g.absorption.minMultiple, absBroken: g.absorption.broken, swMin: g.sweep.minSize, swLevels: g.sweep.minLevels, stShow: g.stopRun.show, stMin: g.stopRun.minSize, stLevels: g.stopRun.minLevels }, doc);
    if (await dialog('Absorption and stop runs', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get() as any;
    apply({ signals: { ...chart.config.signals, enabled: true, filters: readSignalFilters({ absorption: { minSize: v.absMin, minPrints: v.absPrints, minMultiple: v.absMultiple, broken: v.absBroken }, sweep: { minSize: v.swMin, minLevels: v.swLevels }, stopRun: { show: Boolean(v.stShow), minSize: v.stMin, minLevels: v.stLevels } }) } });
  }
  /** Custom-window session reset (docs/STUDIES.md#session-reset): from / to in exchange time; an unusable window is reported and the reset is unchanged. */
  /** Volume pane settings (DEFINITIONS #volume-study): colour, no-side volume, average; units are the instrument's. */
  async function volumeDialog() {
    const c = chart.config, cur = readVolumeSettings(c.panes.find(p => p.study === 'volume')?.settings);
    const f = form([
      { key: 'colour', label: 'Colour', type: 'select', options: VOLUME_COLOURS as [string, string][] },
      { key: 'noSide', label: 'No-side volume', type: 'select', options: [['include', 'Include (default)'], ['exclude', 'Leave out (buy + sell only; unknown sides not drawn)']] },
      { key: 'average', label: 'Average (bars, 0 = off)', type: 'number', min: 0, max: 500, step: 1, hint: 'Simple average of the last N values; none while one of them is unknown. Volume is in the instrument\'s units (contracts / shares); auction prints follow the chart\'s auction setting.' },
    ], cur, doc);
    if (await dialog('Volume pane', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const set = readVolumeSettings(f.get()), has = c.panes.some(p => p.study === 'volume');
    apply({ panes: has ? c.panes.map(p => p.study === 'volume' ? { ...p, settings: set } : p) : [...c.panes, { study: 'volume', height: 0.14, settings: set }] });
  }
  async function resetDialog() {
    const c = chart.config;
    const f = form([
      { key: 'from', label: 'Reset window from (HH:MM, exchange time)', type: 'text' },
      { key: 'to', label: 'Reset window to (HH:MM, exclusive)', type: 'text', hint: 'Each trading session is split at its trading date\'s window (the TPO column\'s custom-window rule), kept inside that session: before, inside and after the window reset separately. From > to starts the calendar day before.' },
    ], { from: c.sessionWindow.from, to: c.sessionWindow.to }, doc);
    if (await dialog('Session reset: custom window', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Use this window', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get(), read = readReset('custom', { from: v.from, to: v.to });
    if (read.problems.length) { for (const p of read.problems) toast(p, 'warn', doc); return; }
    apply({ sessionMode: 'custom', sessionWindow: read.window });
  }
  for (const p of [...tpoRead.problems, ...fpRead.problems, ...resetRead.problems]) toast(p, 'warn', doc);
  /** A profile column's own settings (F19.02; docs/CHART.md#workspace-objects): value-area share and numbers. */
  async function columnDialog(k: number) {
    const col = chart.config.profiles[k]; if (!col) return; const cs = readColumnSettings(col.settings);
    const f = form([{ key: 'vaPercent', label: 'Value area (% of volume; session and visible columns)', type: 'number', min: 50, max: 95, step: 1 },
      { key: 'numbers', label: 'Volume numbers in the rows', type: 'select', options: [['auto', 'When rows are 11 px or taller'], ['on', 'Always (rows of 7 px or taller)'], ['off', 'Never']] }], { vaPercent: cs.vaPercent ?? 70, numbers: cs.numbers ?? 'auto' }, doc);
    if (await dialog('Column: ' + col.column, f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get(), next = readColumnSettings({ vaPercent: Number(v.vaPercent), numbers: v.numbers });
    if (Number(v.vaPercent) !== next.vaPercent) toast('Value area must be a whole percent 50–95: 70 used', 'warn', doc);
    apply({ profiles: chart.config.profiles.map((p, i) => i === k ? { ...p, settings: next } : p) });
  }
  /** Series colours per element (F06.05) and footprint colours per cell part (F09.02); empty = the theme's. */
  async function colorsDialog() {
    const c = chart.config, sc = c.seriesColors || {}, fc = c.footprint.colors || {};
    const SERIES: [string, string][] = [['up', 'Candle / bar up'], ['down', 'Candle / bar down'], ['wickUp', 'Wick up'], ['wickDown', 'Wick down'], ['neutral', 'No aggressor sides (colour by delta)'], ['line', 'Line series']];
    const f = form([...SERIES.map(([k, l]) => ({ key: 's_' + k, label: 'Series: ' + l, type: 'color' as const })), ...SERIES.map(([k]) => ({ key: 'sx_' + k, label: 'Series: ' + k + ' — use the theme\'s', type: 'toggle' as const })),
      ...FOOTPRINT_COLOR_PARTS.map(([k, l]) => ({ key: 'f_' + k, label: 'Footprint: ' + l, type: 'color' as const })), ...FOOTPRINT_COLOR_PARTS.map(([k]) => ({ key: 'fx_' + k, label: 'Footprint: ' + k + ' — use the theme\'s', type: 'toggle' as const }))],
      { ...Object.fromEntries(SERIES.map(([k]) => ['s_' + k, (sc as any)[k] || '#888888'])), ...Object.fromEntries(SERIES.map(([k]) => ['sx_' + k, !(sc as any)[k]])),
        ...Object.fromEntries(FOOTPRINT_COLOR_PARTS.map(([k]) => ['f_' + k, (fc as any)[k] || '#888888'])), ...Object.fromEntries(FOOTPRINT_COLOR_PARTS.map(([k]) => ['fx_' + k, !(fc as any)[k]])) }, doc);
    if (await dialog('Series and footprint colours', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    const v = f.get(), series: any = {}, fpc: any = {};
    for (const [k] of SERIES) if (!v['sx_' + k]) series[k] = v['s_' + k];
    for (const [k] of FOOTPRINT_COLOR_PARTS) if (!v['fx_' + k]) fpc[k] = v['f_' + k];
    const read = readFootprintSettings({ ...c.footprint, colors: fpc }); for (const p of read.problems) toast(p, 'warn', doc);
    apply({ seriesColors: Object.keys(series).length ? series : undefined, footprint: read.settings });
  }
  /** Named drawing styles (F07.02, docs/CHART.md#drawings "Styles"): values, defaults per type; rename, delete, set a default, new from values. */
  async function stylesDialog() {
    const body = h('div', { class: 'study-list', doc });
    const render = () => {
      const list = styleList();
      body.replaceChildren(...(list.length ? list.map(st => h('div', { class: 'form-row', doc },
        h('span', { doc, style: { display: 'inline-block', width: '14px', height: '10px', background: st.body.color, marginRight: '6px' } }),
        h('span', { doc }, st.name + ' · width ' + st.body.width + (st.body.dash ? ' · dash ' + st.body.dash : '') + (st.body.fill != null ? ' · fill ' + st.body.fill : '') + (st.body.textSize ? ' · text ' + st.body.textSize + ' px' : '') + (st.body.extend ? ' · extended' : '') + (st.defaultFor.length ? ' · default for ' + st.defaultFor.join(', ') : '')),
        h('button', { class: 'btn small outline', doc, onclick: () => { const n = prompt('New name for "' + st.name + '"', st.name); if (n == null) return; const r = renameStyle(st.name, n); if ('error' in r) toast(r.error, 'warn', doc); render(); } }, 'Rename'),
        h('button', { class: 'btn small outline', doc, onclick: () => { const t = (prompt('Default style for which drawing type? (' + TOOLS.map(x => x[0]).filter(x => !['cursor', 'zoom', 'avwap', 'vpick'].includes(x)).join(', ') + ')', '') || '').trim(); if (!t) return; if (!TOOLS.some(x => x[0] === t) || ['cursor', 'zoom', 'avwap', 'vpick'].includes(t)) { toast('Not a drawing type: ' + t, 'warn', doc); return; } setDefaultStyle(t as DrawingType, st.name); render(); } }, 'Default for…'),
        h('button', { class: 'btn small warn', doc, onclick: () => { if (!confirm('Delete style "' + st.name + '"? Drawings keep their own colours.')) return; const cleared = deleteStyle(st.name); if (cleared.length) toast('New ' + cleared.join(', ') + ' drawings use the theme\'s style again', 'info', doc); render(); } }, 'Delete')))
        : [h('p', { class: 'form-hint', doc }, 'No saved styles: save one from a drawing\'s dialog (Save these values as style).')]),
        h('p', { class: 'form-hint', doc }, 'A style is copied onto a drawing when applied: renaming or deleting it never changes existing drawings.'));
    };
    render();
    await dialog('Drawing styles', body, [{ id: 'close', label: 'Close', kind: 'primary' }], doc);
  }
  /** A profile column's or lower pane's own menu (F19.02). */
  function partMenu(detail: { column: number | null; pane: number | null }): MenuItem[] {
    const c = chart.config;
    if (detail.column !== null && c.profiles[detail.column]) {
      const k = detail.column, col = c.profiles[k];
      return [{ label: 'Column: ' + col.column + ' (' + col.width + ' px)', disabled: true },
        { label: 'Move left', disabled: k === 0, action: () => chart.moveColumn(k, -1) }, { label: 'Move right', disabled: k === c.profiles.length - 1, action: () => chart.moveColumn(k, 1) },
        { label: 'Width…', action: () => { const v = Number(prompt('Column width in pixels (40–400)', String(col.width))); if (Number.isFinite(v) && v > 0) chart.setColumnWidth(k, v); } },
        ...(['session', 'visible', 'delta'].includes(col.column) ? [{ label: 'Column settings…', action: () => void columnDialog(k) }] : []),
        { label: 'Remove column', action: () => chart.removeColumn(k) }, { separator: true }];
    }
    if (detail.pane !== null && c.panes[detail.pane]) {
      const k = detail.pane, pane = c.panes[k], study = pane.study.startsWith('study:') ? c.studies.find(x => 'study:' + x.id === pane.study) : null;
      return [{ label: 'Pane: ' + (study ? study.type : pane.study) + ' (' + Math.round(pane.height * 100) + ' %)', disabled: true },
        { label: 'Move up', disabled: k === 0, action: () => chart.movePane(k, -1) }, { label: 'Move down', disabled: k === c.panes.length - 1, action: () => chart.movePane(k, 1) },
        { label: 'Height…', action: () => { const v = Number(prompt('Pane height in % of the chart (5–60)', String(Math.round(pane.height * 100)))); if (Number.isFinite(v) && v > 0) chart.setPaneHeight(k, v / 100); } },
        // A study's pane follows its study: removing the pane turns the study off.
        { label: study ? 'Remove pane (turns the study off)' : 'Remove pane', action: () => study ? apply({ studies: c.studies.map(x => x === study ? { ...x, enabled: false } : x) }) : chart.removePane(k) }, { separator: true }];
    }
    return [];
  }
  /** A new anchored VWAP configuration from a bar's start (right-click, or the anchor tool's click; docs/STUDIES.md#vwap). */
  function anchorVwapAt(barStart: number) {
    if (!watch) return;
    const anchor = anchorText(barStart, watch.store.inst.exchange), added = addStudy(chart.config.studies, 'vwapx', 'vwapx-' + crypto.randomUUID());
    const st = added[added.length - 1]; st.settings = { ...st.settings, mode: 'anchored', anchor };
    apply({ studies: added }); toast('Anchored VWAP from ' + anchor + ' (exchange time)', 'info', doc);
  }
  function contextMenu(detail: { x: number; y: number; tick: number; time: number; barStart: number | null; column: number | null; pane: number | null }) {
    menu({ x: detail.x, y: detail.y, doc }, [...partMenu(detail),
      { label: 'Anchored VWAP from this bar', disabled: detail.barStart == null || !watch, action: () => anchorVwapAt(detail.barStart!) },
      { label: 'Horizontal line here', action: () => chart.editDrawings([...chart.config.drawings, { id: crypto.randomUUID(), type: 'hline', points: [{ time: detail.time, tick: Math.round(detail.tick) }], color: getComputedStyle(doc.documentElement).getPropertyValue('--drawing') || '#3ec3ff', width: 1.5, dash: 0 }]) },
      { label: 'Alert when price crosses here', disabled: !marketId || !watch, action: () => {
        const inst = watch!.store.inst, tick = Math.round(detail.tick), price = Number((tick * inst.tickSize).toFixed(inst.priceDecimals + 2));
        if (!replayOptIn()) return;
        void ctx.conn.request('alert-save', { rule: { market: marketId, kind: 'price', params: { price, direction: 'cross' }, repeat: 'once', note: '', ...(marketId!.startsWith('replay-') ? { replay: true } : {}) } })
          .then(() => { toast('Alert set at ' + formatTick(inst, tick), 'info', doc); ensureNotify(); }).catch(e => toast((e as Error).message, 'error', doc));
      } },
      { label: 'Alert on a study…', disabled: !marketId || !watch, action: () => void studyAlertDialog() },
      { label: 'Scroll to latest', action: () => chart.scrollToLatest() }, { label: 'Fit footprint', action: () => chart.fitFootprint() },
      { separator: true }, { label: 'Chart settings…', action: () => void settingsDialog() },
    ]);
  }
  /** Drawing dialog (docs/CHART.md#drawings): values, a named style to apply, save as a style, default for its type. */
  async function editDrawing(d: any) {
    const names = styleNames();
    const f = form([{ key: 'color', label: 'Color', type: 'color' }, { key: 'width', label: 'Width', type: 'number', min: 0.5, max: 6, step: 0.5 }, { key: 'dash', label: 'Dash (0 = solid)', type: 'number', min: 0, max: 8, step: 1 },
      { key: 'fill', label: 'Fill opacity (rectangles, channels; 0–1)', type: 'number', min: 0, max: 1, step: 0.02 }, { key: 'textSize', label: 'Text size (px)', type: 'number', min: 8, max: 48, step: 1 },
      { key: 'extend', label: 'Extend to the right (trend lines, rectangles)', type: 'toggle' }, { key: 'text', label: 'Text', type: 'text' }, { key: 'locked', label: 'Locked', type: 'toggle' },
      { key: 'apply', label: 'Apply a saved style', type: 'select', options: [['', '—'], ...names.map(n => [n, n] as [string, string])] },
      { key: 'saveAs', label: 'Save these values as style (name)', type: 'text' },
      { key: 'makeDefault', label: 'Use this style for new ' + d.type + ' drawings', type: 'toggle' }],
      { ...d, fill: d.fill ?? '', textSize: d.textSize ?? '', extend: !!d.extend, apply: '', saveAs: '', makeDefault: false }, doc);
    const canAlert = drawingConditions(d).length > 0 && !!marketId;
    const r = await dialog('Drawing', f.el, [{ id: 'delete', label: 'Delete', kind: 'warn' }, ...(canAlert ? [{ id: 'alert', label: 'Alert…', kind: 'outline' as const }] : []), { id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc);
    if (r === 'alert') { void drawingAlertDialog(d); return; }
    if (r === 'delete') chart.editDrawings(chart.config.drawings.filter(x => x.id !== d.id));
    if (r !== 'save') return;
    const v = f.get(), st = styleOf(v);
    let next: any = { ...d, ...st, text: v.text || undefined, locked: !!v.locked }; if (!st.extend) delete next.extend; if (st.fill === undefined) delete next.fill; if (st.textSize === undefined) delete next.textSize;
    if (v.apply) next = withStyle(next, v.apply);
    const name = String(v.saveAs || '').trim();
    if (name) { if (name.startsWith('default:')) toast('Style names cannot start with "default:"', 'warn', doc); else { saveStyle(name, next); next.style = name; toast('Style "' + name + '" saved', 'info', doc); } }
    if (v.makeDefault) { const dn = name || v.apply || next.style; if (dn) { setDefaultStyle(d.type, dn); toast('New ' + d.type + ' drawings use "' + dn + '"', 'info', doc); } else toast('Name the style first (Save these values as style)', 'warn', doc); }
    chart.editDrawings(chart.config.drawings.map(x => x.id === d.id ? next : x));
  }
  // ---- alert conditions on drawings and studies (F08.08, docs/STUDIES.md#alert-conditions) ------------------------------
  /** A replay alert is made only on purpose: the user confirms it fires only while the replay plays. False = cancelled. */
  function replayOptIn() {
    if (!marketId?.startsWith('replay-')) return true;
    return confirm('This alert is for the replay shown in this chart. It fires only while the replay plays — never for data a seek or step skips over — and stops with the replay. Make it?');
  }
  const repeatFields = [{ key: 'repeat', label: 'Repeat', type: 'select' as const, options: [['cooldown', 'Every time (with cooldown)'], ['once', 'Once, then disable']] as [string, string][] },
    { key: 'cooldownSec', label: 'Cooldown (seconds; replay time on a replay)', type: 'number' as const, min: 0, max: 86400, step: 1 }, { key: 'note', label: 'Note (shown with the alert)', type: 'text' as const }];
  async function drawingAlertDialog(d: any) {
    const conds = drawingConditions(d); if (!conds.length || !marketId) return;
    const f = form([{ key: 'condition', label: 'When price', type: 'select', options: conds },
      { key: 'rearmTicks', label: 'Re-arm distance (ticks; 0 = every crossing; touch re-arms once price is this far away, at least 1)', type: 'number', min: 0, max: 1000, step: 1 }, ...repeatFields],
      { condition: conds[0][0], rearmTicks: 2, repeat: 'cooldown', cooldownSec: 60, note: '' }, doc);
    if (await dialog('Alert on this drawing', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save' || !replayOptIn()) return;
    const v = f.get();
    try {
      await ctx.conn.request('alert-save', { rule: { market: marketId, kind: 'drawing', params: drawingAlertParams(d, v.condition, Math.max(0, Math.round(Number(v.rearmTicks) || 0))), repeat: v.repeat, cooldownSec: v.cooldownSec, note: v.note, ...(marketId.startsWith('replay-') ? { replay: true } : {}) } });
      toast('Alert set on the ' + d.type + ': it follows the drawing when you move it', 'info', doc); ensureNotify();
    } catch (e) { toast((e as Error).message, 'error', doc); }
  }
  /** A drawing's alerts follow it: moved → saved again with the new geometry; deleted → turned off (debounced after edits). */
  let drawingSyncTimer: any = null, knownDrawings = new Set<string>(chart.config.drawings.map(x => x.id));
  function syncDrawingAlerts() {
    clearTimeout(drawingSyncTimer);
    drawingSyncTimer = setTimeout(() => {
      if (!marketId) return;
      const { update, disable } = drawingAlertUpdates(ctx.stores.alertRules as any, marketId, chart.config.drawings, knownDrawings);
      knownDrawings = new Set(chart.config.drawings.map(x => x.id));
      for (const r of [...update, ...disable]) void ctx.conn.request('alert-save', { rule: r }).catch(e => toast((e as Error).message, 'error', doc));
      if (disable.length) toast(disable.length + ' drawing alert' + (disable.length > 1 ? 's' : '') + ' turned off: the drawing was deleted', 'warn', doc);
    }, 400);
  }
  async function studyAlertDialog() {
    if (!marketId) return;
    const cands = chart.config.studies.filter(st => st.enabled).map(st => ({ id: st.id, a: chartStudyAlert(st, chart.config.studies, watch?.store, 1, chart.config.sessionMode || 'eth') })); // residuals batch: IB, study of a study, flow studies (accept or refuse with the reason)
    // Option lower panes (step 7b): value comparisons on the pane's series (live markets; replays from the replay day's captures, residuals-final).
    for (const pane of chart.config.panes) { const a = optionPaneAlertStudy(pane.study); if (a) cands.push({ id: pane.study, a }); }
    const ok = cands.filter(x => !('error' in x.a)) as { id: string; a: { study: string; p: Record<string, any>; outputs: [string, string][]; title: string } }[];
    if (!ok.length) { toast(cands.length ? (cands[0].a as any).error : 'Add a library study (e.g. RSI, a moving average), a VWAP or an option pane to this chart first', 'warn', doc); return; }
    const outs: [string, string][] = ok.flatMap(({ id, a }) => a.outputs.map(([k, label]) => [id + '#' + k, a.title + ' → ' + label + (alertOutputProvisional(a.study, k) ? ' (provisional)' : '')] as [string, string]));
    const spec = chart.config.spec, seconds = spec.kind === 'time' && spec.seconds >= 10 ? spec.seconds : 60;
    // Bars: time bars of N seconds, or the chart's own tick / volume / range / delta bars (built on the server with the chart's rules).
    const ab = alertBarsOfSpec(spec) as any, countBars = ab && ab.bars ? ab.bars : null; // also Renko / vol / point-and-figure (DEFINITIONS R5)
    const f = form([{ key: 'what', label: 'Study output', type: 'select', options: outs },
      { key: 'subject', label: 'Compare', type: 'select', options: [['price', 'The bar\'s close with the study'], ['value', 'The study\'s value with a threshold']] },
      { key: 'condition', label: 'Condition', type: 'select', options: Object.entries(STUDY_CONDITIONS) as [string, string][] },
      { key: 'value', label: 'Threshold (value comparisons; in the study\'s units — prices as prices)', type: 'number', step: 0.01 },
      ...(countBars ? [{ key: 'barsKind', label: 'Bars', type: 'select' as const, options: [['count', 'This chart\'s bars (' + alertBarSpecText(countBars) + ')'], ['time', 'Time bars (seconds below)']] as [string, string][] }] : []),
      { key: 'seconds', label: 'Time bars of (seconds; completed bars only)', type: 'number', min: 10, max: 86400, step: 1 },
      { key: 'prov', label: 'Use provisional values (outputs marked provisional; they can change or disappear later)', type: 'toggle' },
      { key: 'intrabar', label: 'Also alert intrabar (first true in the forming bar, once per bar, labelled provisional)', type: 'toggle' }, ...repeatFields],
      { what: outs[0][0], subject: 'price', condition: 'crossAbove', value: 0, seconds, barsKind: 'count', prov: false, intrabar: false, repeat: 'cooldown', cooldownSec: 0, note: '' }, doc);
    if (await dialog('Alert on a study', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save' || !replayOptIn()) return;
    const v = f.get(), [id, out] = String(v.what).split('#'), pick = ok.find(x => x.id === id)!, band = bandPair(pick.a.outputs), inst = watch!.store.inst;
    // A price threshold is typed as a price; the server compares in ticks (study units: prices are ticks).
    const unitIsPrice = alertValueIsPrice(pick.a, out); // prices and price distances are typed as prices (a study of a study: its input's unit, R4)
    const value = v.subject === 'value' && unitIsPrice ? Number(v.value) / inst.tickSize : Number(v.value);
    const bars = countBars && v.barsKind === 'count' ? { bars: countBars } : { seconds: Math.round(Number(v.seconds) || seconds) };
    try {
      await ctx.conn.request('alert-save', { rule: { market: marketId, kind: 'study', params: { study: pick.a.study, p: pick.a.p, out, ...((pick.a as any).input ? { input: (pick.a as any).input } : {}), subject: pick.a.study.startsWith('opt:') ? 'value' : v.subject, condition: v.condition, value, upper: band?.upper ?? null, lower: band?.lower ?? null, ...bars, label: pick.a.title,
        ...(v.prov && alertOutputProvisional(pick.a.study, out) ? { prov: true } : {}), ...(v.intrabar ? { intrabar: true } : {}) }, repeat: v.repeat, cooldownSec: v.cooldownSec, note: v.note, ...(marketId.startsWith('replay-') ? { replay: true } : {}) } });
      toast('Study alert set (' + pick.a.title + ', ' + ('bars' in bars ? alertBarSpecText(countBars) + ' bars' : bars.seconds + ' s bars') + ')', 'info', doc); ensureNotify();
    } catch (e) { toast((e as Error).message, 'error', doc); }
  }
  /** Copy / paste / export / import / list (docs/CHART.md#drawings F07.03). */
  function drawingsMenu(): MenuItem[] {
    const inst = watch?.store.inst, sel = chart.config.drawings.find(x => x.id === chart.selected);
    const placeText = (text: string | null, what: string, replace: boolean) => {
      if (!inst) return;
      let r = incoming(text, inst, false, () => crypto.randomUUID());
      let roll: { note: string } | null = null;
      if (r.needsKeepPrices && r.from) {
        const from = r.from, sameProduct = !!rootOf(from.symbol) && rootOf(from.symbol) === rootOf(inst.symbol) && from.exchange === inst.exchange && from.tickSize === inst.tickSize;
        if (sameProduct) {
          // Another contract of the same product (a roll): back-adjust by the roll difference, ratio-adjust, or keep prices
          // (docs/SESSIONS.md#roll-transforms). The default difference is the two markets' last prices when both are loaded.
          const lastOf = (key: string) => { for (const st of ctx.stores.stores.values()) if (st.ready && (st.inst as any).key === key && st.last != null) return st.last * st.inst.tickSize; return null; };
          const a = lastOf(instKey(from)), b = lastOf(instKey(inst));
          const choice = (prompt('These drawings belong to ' + instKey(from) + ' (same product, another contract). Roll transform onto ' + instKey(inst) + ':\n  back = shift by the roll difference\n  ratio = scale by the roll ratio\n  same = same prices (no adjustment)\n(empty = cancel)', 'back') || '').trim().toLowerCase();
          if (!['back', 'ratio', 'same'].includes(choice)) { toast(what + ': cancelled', 'warn', doc); return; }
          r = incoming(text, inst, true, () => crypto.randomUUID());
          if (choice !== 'same') {
            const dflt = a != null && b != null ? (choice === 'back' ? String(+(b - a).toFixed(8)) : String(+(b / a).toFixed(8))) : '';
            const v = Number(prompt((choice === 'back' ? 'Roll difference (price of ' + instKey(inst) + ' − price of ' + instKey(from) + ')' : 'Roll ratio (' + instKey(inst) + ' ÷ ' + instKey(from) + ')') + (dflt ? ' — prefilled from both markets\' last prices' : ''), dflt));
            const out: any[] = [];
            for (const d of r.drawings) { const t = rollTransformPoints(d.points, { mode: choice, diff: v, ratio: v, tickSize: inst.tickSize }); if ('error' in t) { toast(what + ': ' + t.error, 'error', doc); return; } out.push({ ...d, points: t.points }); roll = { note: t.note }; }
            r = { ...r, drawings: out };
          } else roll = { note: 'same prices (no roll adjustment)' };
        } else {
          if (!confirm('These drawings belong to ' + instKey(from) + ', not ' + instKey(inst) + '. Place them at the same prices on ' + instKey(inst) + '? (No roll or back-adjustment is applied.)')) { toast(what + ': refused (another instrument)', 'warn', doc); return; }
          r = incoming(text, inst, true, () => crypto.randomUUID());
        }
      }
      for (const p of r.problems) toast(what + ': ' + p, 'warn', doc);
      if (!r.drawings.length) return;
      chart.editDrawings(replace ? r.drawings : [...chart.config.drawings, ...r.drawings]);
      toast(what + ': ' + r.drawings.length + ' drawing(s)' + (roll ? ' — roll transform: ' + roll.note : r.transformed ? ' placed at the same prices' : ''), 'info', doc);
    };
    return [
      { label: 'Copy selected drawing', disabled: !sel || !inst, action: () => { copyDrawings([sel!], inst!); toast('Drawing copied', 'info', doc); } },
      { label: 'Copy all drawings (' + chart.config.drawings.length + ')', disabled: !chart.config.drawings.length || !inst, action: () => { copyDrawings(chart.config.drawings, inst!); toast(chart.config.drawings.length + ' drawing(s) copied', 'info', doc); } },
      { label: 'Paste drawings', disabled: !inst || !clipboardText(), action: () => placeText(clipboardText(), 'Paste', false) },
      { separator: true },
      { label: 'Export drawings to a file…', disabled: !inst || !chart.config.drawings.length, action: () => {
        const blob = new Blob([exportAnnotations(chart.config.drawings, inst!)], { type: 'application/json' });
        const a = h('a', { href: URL.createObjectURL(blob), download: 'TradeDesk-drawings-' + instKey(inst!).replace(/[:/]/g, '_') + '-' + new Date().toISOString().slice(0, 10) + '.json', doc }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      } },
      { label: 'Import drawings from a file…', disabled: !inst, action: () => {
        const input = h('input', { type: 'file', accept: '.json,application/json', doc }) as HTMLInputElement;
        input.addEventListener('change', async () => { const file = input.files?.[0]; if (!file) return; const text = await file.text(); const replace = chart.config.drawings.length > 0 && confirm('Replace this instrument\'s ' + chart.config.drawings.length + ' drawing(s)? (Cancel adds the imported ones.)'); placeText(text, 'Import', replace); });
        input.click();
      } },
      { separator: true },
      { label: 'Drawing list…', disabled: !chart.config.drawings.length, action: () => void drawingList() },
      { label: 'Drawing styles…', action: () => void stylesDialog() },
      { label: 'Delete all drawings on this instrument', disabled: !chart.config.drawings.length, action: () => { if (confirm('Delete all drawings on this instrument?')) chart.editDrawings([]); } },
    ];
  }
  /** Every drawing of this instrument, locked ones included: edit or delete. */
  async function drawingList() {
    const inst = watch?.store.inst, list = h('div', { class: 'study-list', doc });
    for (const d of chart.config.drawings) {
      const prices = inst ? d.points.map(p => formatTick(inst, Math.round(p.tick))).join(' / ') : '';
      list.append(h('div', { class: 'form-row', doc }, h('span', { doc }, d.type + (d.text ? ' "' + d.text + '"' : '') + ' · ' + prices + (d.locked ? ' · locked' : '') + (d.style ? ' · ' + d.style : '')),
        h('button', { class: 'btn small outline', doc, onclick: () => { closeAll(); void editDrawing(d); } }, 'Edit'),
        h('button', { class: 'btn small warn', doc, onclick: () => { chart.editDrawings(chart.config.drawings.filter(x => x.id !== d.id)); closeAll(); } }, 'Delete')));
    }
    let closeAll = () => {};
    const p = dialog('Drawings on this instrument', list, [{ id: 'close', label: 'Close' }], doc);
    closeAll = () => { (doc.querySelector('.modal-shade .modal-footer button') as HTMLElement | null)?.click(); }; // resolves the dialog
    await p;
  }
  /** The chart image with its caption (F19.06; docs/CHART.md#workspace-objects). */
  /**
   * An Inspector for this chart's link group, or — for an unlinked chart — bound to this chart only (docs/CHART.md#inspection).
   * It opens showing this chart's newest bar; hovering any bar of the chart(s) it follows replaces it (Bar details on hover not needed).
   */
  function inspectorLabel() { return (marketId ? (marketId.split('|')[1] || marketId) : 'chart') + ' · ' + specLabel(chart.config.spec); }
  function openInspector(st: any) {
    if (!ctx.openPanel) { toast('Open an Inspector from the panel menu.', 'info', doc); return; }
    ctx.openPanel('inspector', st);
    chart.syncNow(); // a chart in a background tab does not draw, so its bars may be unbuilt or behind the tape
    const newest = chart.inspect(chart.bars.length - 1);
    if (newest) ctx.setInspect(linkGroup === 'none' ? inspectChannel : linkGroup, newest);
  }
  function captioned(note: string) {
    const st = watch?.store, inst = st?.inst, t = theme();
    const caption = captionText({ instrument: inst ? instKey(inst as any) : 'chart', spec: specLabel(chart.config.spec), zone: chart.config.timeZone === 'exchange' ? (inst?.exchange || '') + ' exchange' : chart.config.timeZone,
      dataUs: st?.replayAt?.clockUs ?? (st?.tape.length ? st.tape.time[st.tape.length - 1] : null), exchange: String(inst?.exchange || 'CME'), note, replay: !!st?.replayAt });
    return composeImage(doc, chart.canvas, caption, { bg: t.chartBg, text: t.text }, (doc.defaultView || window).devicePixelRatio || 1);
  }
  const fileStem = () => 'TradeDesk-' + (marketId || 'chart').replace(/[|:]/g, '_') + '-' + new Date().toISOString().replace(/[:.]/g, '-');
  async function screenshot(ask = false) {
    const note = ask ? prompt('Caption note (optional)') ?? null : ''; if (note === null) return;
    captioned(note).toBlob(blob => { if (!blob) { toast('Could not make the image', 'warn', doc); return; } const a = h('a', { href: URL.createObjectURL(blob), download: fileStem() + '.png', doc }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); });
  }
  /** Copy to the clipboard when the browser allows it; otherwise say so (the PNG file is the other choice). */
  async function copyImage() {
    const nav: any = (doc.defaultView || window).navigator, CI: any = (doc.defaultView as any)?.ClipboardItem;
    if (!nav?.clipboard?.write || !CI) { toast('This browser does not allow copying images; use Save image instead', 'warn', doc); return; }
    captioned('').toBlob(async blob => { if (!blob) return; try { await nav.clipboard.write([new CI({ 'image/png': blob })]); toast('Chart image copied', 'info', doc); } catch (e) { toast('Copy refused by the browser (' + (e as Error).message + '); use Save image instead', 'warn', doc); } });
  }
  function exportCsv() {
    const st = watch?.store; if (!st) return; const [a, b] = chart.visibleRange(), ex = String(st.inst.exchange || 'CME');
    const text = barsCsv(chart.bars, a, b, { tickSize: st.inst.tickSize, decimals: st.inst.priceDecimals ?? 2, exchange: ex, state: i => barState(chart.config.spec, chart.bars, i, chart.clock(), ex), periodBars: chart.config.spec.kind === 'period' });
    const blob = new Blob([text], { type: 'text/csv' }); const link = h('a', { href: URL.createObjectURL(blob), download: fileStem() + '.csv', doc }); link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 5000);
  }


  renderTemplates(); updateTitle();
  if (state.view && marketId) chart.restoreView(state.view); // the saved horizontal view (F19.01): applied when the market arrives
  if (marketId) setMarket(marketId, false);
  else if (ctx.lastByGroup.get(linkGroup)) setMarket(ctx.lastByGroup.get(linkGroup)!, false);
  // Study modules installed at runtime (docs/TOOLS.md#studies): a registered, changed or removed module recomputes this chart's
  // studies of that kind at once (a removed module's saved study is kept, off, as an unknown type).
  const offRuntimeStudies = onRuntimeStudies(() => { if (chart.config.studies.some(s => s.type.startsWith('lib:rt.'))) chart.setConfig({}); });
  return {
    element: root, kind: 'chart',
    state: () => ({ ...state, marketId, link: linkGroup, config: chart.config, view: chart.viewState() }),
    dispose: () => { clearInterval(optionTimer); offOwnInspect(); offGroupInspect(); offRuntimeStudies(); offAlerts(); offMarkers(); offGex(); offReplayClock(); gexRelease?.(); overlayWatch?.release(); unlink(); uncross(); ctx.setCrosshair(linkGroup, null, onCrosshair); watch?.release(); chart.dispose(); },
    setMarket: (id: string) => setMarket(id),
    retarget: (id: string) => setMarket(id, false, true),
    rendered: () => chart.rendered,
    studyMarks: () => chart.studyMarks(), // read-only, for the ?acceptance=1 hook (studyMarks)
  };
}
function ymd(sec: number) { return new Date(sec * 1000).toISOString().slice(0, 10).replace(/-/g, ''); }

/** Ask once for system-notification permission (used when alerts fire while the desk is in the background). */
export function ensureNotify() { try { if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission(); } catch { /* unsupported */ } }
function shiftYmd(date: string, days: number) { const [y, m, d] = date.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10); }

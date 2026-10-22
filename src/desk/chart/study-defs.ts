// Chart study definitions: what each study type is called, which settings it has, their
// defaults and limits, and whether a chart may hold several instances of it (e.g. two EMAs).
// Pure data + helpers (no DOM) so the settings logic is unit-tested.

import type { StudyConfig } from './types';
import { optionPaneValues as coreOptionPaneValues, SUMMARY_REGIME_BAND as CORE_SUMMARY_BAND, MBO_OUTPUTS } from '../../core/rule-inputs.mjs';
import { STUDYLIB, OWN_STUDIES, OWN_FLOW_STUDIES, studyDef, SOURCE_UNITS, outputUnit, isPriceUnit, VARIANT_PARAMS, clockMinutes } from '../../core/studylib.mjs';
import { REGISTER_STUDIES } from '../../core/registerstudies.mjs';
import { RUNTIME_STUDIES } from '../../core/runtime-studies.mjs';
import { paramLabel, studyUnitsLine } from '../../core/study-labels.mjs';
import { parseAnchor } from '../../core/vwap.mjs';
import { activeRanges, DEEPDELTA_UNITS } from '../../core/deepdelta.mjs';
/**
 * Deep Delta units offered by the chart and DOM forms (residuals-final item 1): the three execution units and Order (resting
 * liquidity from the hub's per-order MBO feed; DEFINITIONS F08.05 default). Order is unavailable, with the reason, where the
 * feed does not reach (no MBO, or before the feed's coverage starts).
 */
export const DEEPDELTA_UNIT_OPTIONS: [string, string][] = [['volume', 'Volume (each print)'], ['aggregate', 'Aggregated orders (same time and side)'], ['trades', 'Trades (count of prints)'], ['order', 'Order (resting liquidity added − pulled; needs per-order MBO)']];
import { parseIbMultiples, IB_EXT_REFS } from '../ib';

/** optional: a blank value means "not set" — the key is removed and the study's documented fallback applies. */
/** variant: a step-5 setting (studylib VARIANT_PARAMS) — left unset when a form or saved study does not carry it (its default applies). */
export type StudyField = { key: string; label: string; type: 'number' | 'toggle' | 'select' | 'text'; min?: number; max?: number; step?: number; options?: [string, string][]; optional?: boolean; variant?: boolean; clock?: boolean };
export type StudyDef = { label: string; multiple: boolean; defaults: Record<string, any>; fields: StudyField[]; describe: (s: Record<string, any>) => string };

/** Higher-timeframe periods offered (seconds). 'Session' = one box per trading session. */
/** Line colors offered for studies ('' = the theme's study color, so theme changes still apply). */
export const STUDY_COLORS: [string, string][] = [['', 'Theme default'], ['#29b6f6', 'Blue'], ['#ff8a3d', 'Orange'], ['#ffd200', 'Yellow'], ['#19e63a', 'Green'], ['#ff4fa3', 'Pink'], ['#b061ff', 'Purple'], ['#e0e0e0', 'Light gray']];
export const VWAP_PERIODS: [string, string][] = [['session', 'Session (resets at each session / RTH segment)'], ['week', 'Weekly (from the first trade of each trading week)'], ['month', 'Monthly (from the first trade of each month)'], ['anchored', 'Anchored (from a chosen time; or the chart\'s anchor tool / right-click a bar)'], ['seconds', 'Rolling — seconds'], ['minutes', 'Rolling — minutes'], ['orders', 'Rolling — aggressive orders']];
export const HTF_PERIODS: [string, string][] = [['900', '15 minutes'], ['1800', '30 minutes'], ['3600', '1 hour'], ['7200', '2 hours'], ['14400', '4 hours'], ['86400', 'Trading session (day)']];

export const DASHES: [string, string][] = [['0', 'Solid'], ['1', 'Dashed'], ['2', 'Dotted']];
export const STUDY_DEFS: Record<string, StudyDef> = {
  ema: { label: 'Exponential moving average', multiple: true, defaults: { length: 20, color: '' },
    fields: [{ key: 'length', label: 'Length (bars)', type: 'number', min: 1, max: 1000, step: 1 }, { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'EMA ' + s.length },
  sma: { label: 'Simple moving average', multiple: true, defaults: { length: 50, color: '' },
    fields: [{ key: 'length', label: 'Length (bars)', type: 'number', min: 1, max: 1000, step: 1 }, { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'SMA ' + s.length },
  vwap: { label: 'Session VWAP + deviation bands', multiple: false, defaults: { bands: [1, 2], showBands: true },
    fields: [{ key: 'band1', label: 'Inner band (standard deviations, 0 = off)', type: 'number', min: 0, max: 5, step: 0.25 }, { key: 'band2', label: 'Outer band (standard deviations, 0 = off)', type: 'number', min: 0, max: 5, step: 0.25 }, { key: 'showBands', label: 'Show bands', type: 'toggle' }],
    describe: s => 'VWAP' + (s.showBands && s.bands?.length ? ' ±' + s.bands.join('/') + 'σ' : '') },
  vwapx: { label: 'VWAP — session, anchored or rolling + envelopes', multiple: true,
    defaults: { mode: 'minutes', value: 30, anchor: '', envelope: 'sd', band1: 1, band2: 2, band3: 0, color: '' },
    fields: [
      { key: 'mode', label: 'Period', type: 'select', options: VWAP_PERIODS },
      { key: 'value', label: 'Rolling length (seconds, minutes or orders)', type: 'number', min: 1, max: 100000, step: 1 },
      { key: 'anchor', label: 'Anchor time (exchange time, YYYY-MM-DD HH:MM[:SS]; or right-click a bar)', type: 'text' },
      { key: 'envelope', label: 'Envelopes', type: 'select', options: [['sd', 'Standard deviations'], ['percent', 'Percent of VWAP']] },
      { key: 'band1', label: 'Envelope 1 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 },
      { key: 'band2', label: 'Envelope 2 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 },
      { key: 'band3', label: 'Envelope 3 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 },
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => { const b = [s.band1, s.band2, s.band3].filter((x: number) => x > 0); return 'VWAP ' + (s.mode === 'session' || s.mode === 'week' || s.mode === 'month' ? ({ session: 'session', week: 'weekly', month: 'monthly' } as Record<string, string>)[s.mode] : s.mode === 'anchored' ? 'from ' + (s.anchor || '(no anchor set)') : 'rolling ' + s.value + ({ seconds: 's', minutes: 'm', orders: ' orders' } as Record<string, string>)[s.mode]) + (b.length ? ' ±' + b.join('/') + (s.envelope === 'percent' ? '%' : 'σ') : ''); } },
  deepdelta: { label: 'Deep Delta — classic, filtered size ranges or magnitude bands (our implementation)', multiple: true,
    defaults: { mode: 'ranges', input: 'volume', r1On: true, r1Min: 1, r1Max: 5, r2On: true, r2Min: 5, r2Max: 20, r3On: true, r3Min: 20, r3Max: 0, r4On: false, r4Min: 0, r4Max: 0, upper: 0, lower: 0, marker: 0, group: 1, r1Color: '', r2Color: '', r3Color: '', r4Color: '' },
    fields: [
      { key: 'mode', label: 'Mode', type: 'select', options: [['classic', 'Classic (all executions)'], ['ranges', 'Size ranges (up to four, each its own filter of execution sizes)'], ['bands', 'Magnitude bands (up to four, on the size of the bar\'s whole delta |Δ|)']] },
      { key: 'input', label: 'Execution unit', type: 'select', options: DEEPDELTA_UNIT_OPTIONS },
      ...[1, 2, 3, 4].flatMap(k => [
        { key: 'r' + k + 'On', label: 'Range ' + k + ' on', type: 'toggle' as const },
        { key: 'r' + k + 'Min', label: 'Range ' + k + ' minimum size (≥, 0 = none)', type: 'number' as const, min: 0, max: 1e7, step: 1 },
        { key: 'r' + k + 'Max', label: 'Range ' + k + ' maximum size (<, 0 = none)', type: 'number' as const, min: 0, max: 1e7, step: 1 }]),
      { key: 'upper', label: 'Upper threshold line (0 = off)', type: 'number', min: 0, max: 1e9, step: 1 },
      { key: 'lower', label: 'Lower threshold line, drawn at −value (0 = off)', type: 'number', min: 0, max: 1e9, step: 1 },
      { key: 'marker', label: 'Marker threshold (0 = off)', type: 'number', min: 0, max: 1e9, step: 1 },
      { key: 'group', label: 'Bars grouped (each value the sum of the last N bars; 1 = none)', type: 'number', min: 1, max: 500, step: 1, variant: true },
      ...[1, 2, 3, 4].map(k => ({ key: 'r' + k + 'Color', label: 'Range / band ' + k + ' colour', type: 'select' as const, options: STUDY_COLORS, variant: true }))],
    describe: s => 'Deep Delta ' + (s.mode === 'classic' ? 'classic' : (s.mode === 'bands' ? '|Δ| ' : '') + (deepDeltaRanges(s).map(r => r.min + (r.max ? '–' + r.max : '+')).join(', ') || 'no range on')) + ' · ' + s.input + (s.group > 1 ? ' · ' + s.group + ' bars' : '') },
  htf: { label: 'Higher-timeframe candles', multiple: true, defaults: { seconds: 3600, mode: 'boxes', limit: 0, extendPrior: false },
    fields: [{ key: 'seconds', label: 'Period (anchored to the session open)', type: 'select', options: HTF_PERIODS },
      { key: 'mode', label: 'Drawn as', type: 'select', options: [['boxes', 'Boxes over the period\'s bars'], ['vertical', 'Period separators with the HTF candle in its period']] },
      { key: 'limit', label: 'Show only the newest N HTF candles (0 = all)', type: 'number', min: 0, max: 500, step: 1 },
      { key: 'extendPrior', label: 'Extend the previous completed candle\'s open / high / low / close across the current period', type: 'toggle' }],
    describe: s => 'HTF ' + (HTF_PERIODS.find(([v]) => Number(v) === Number(s.seconds))?.[1] || s.seconds + 's') + (s.mode === 'vertical' ? ' · vertical' : '') + (s.limit > 0 ? ' · last ' + s.limit : '') + (s.extendPrior ? ' · prior extended' : '') },
  ib: { label: 'Initial Balance — opening-window high / low / range (our implementation)', multiple: true, defaults: { session: 'rth', minutes: 60, extend: true, color: '', extensions: false, multiples: '1, 2' },
    fields: [{ key: 'session', label: 'Anchored to', type: 'select', options: [['rth', 'RTH open (regular hours)'], ['eth', 'ETH open (electronic session)']] },
      { key: 'minutes', label: 'Window length (minutes from the open)', type: 'number', min: 1, max: 240, step: 1 },
      { key: 'extend', label: 'Extend high / low lines (and extensions) to the right edge', type: 'toggle' },
      { key: 'extensions', label: 'Range extensions above IB high and below IB low', type: 'toggle' },
      { key: 'multiples', label: 'Extension multiples of the IB range (e.g. 0.5, 1, 1.5, 2; up to 8, each above 0 and at most 10)', type: 'text' },
      { key: 'extRef', label: 'Extensions measured from', type: 'select', options: IB_EXT_REFS as [string, string][], variant: true },
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'IB ' + (s.session === 'eth' ? 'ETH' : 'RTH') + ' ' + s.minutes + 'm' + (s.extensions ? ' ext ×' + String(s.multiples ?? '').replace(/\s+/g, '') + (s.extRef && s.extRef !== 'edges' ? ' from ' + s.extRef : '') : '') },
  plevels: { label: 'Profile levels — developing POC / value area, naked POCs, volume nodes (our implementation)', multiple: false,
    defaults: { developing: true, developingVa: false, naked: true, nakedVa: false, nakedMax: 5, touched: false, nodes: false, smooth: 2, minPct: 10, vaPercent: 70, color: '' },
    fields: [{ key: 'developing', label: 'Developing POC (each bar: the session so far)', type: 'toggle' },
      { key: 'developingVa', label: 'Developing value area high / low', type: 'toggle' },
      { key: 'naked', label: 'Naked POCs of earlier sessions (until traded again)', type: 'toggle' },
      { key: 'nakedVa', label: 'Also naked value-area highs / lows', type: 'toggle' },
      { key: 'nakedMax', label: 'Earlier sessions checked for naked levels', type: 'number', min: 1, max: 50, step: 1 },
      { key: 'touched', label: 'Also show levels already traded again (up to the bar that reached them)', type: 'toggle' },
      { key: 'nodes', label: 'Volume nodes (peaks and valleys) of the current session', type: 'toggle' },
      { key: 'smooth', label: 'Node smoothing (± ticks, 0 = none)', type: 'number', min: 0, max: 20, step: 1 },
      { key: 'minPct', label: 'Node prominence (% of the highest smoothed volume)', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'vaPercent', label: 'Value area (% of volume)', type: 'number', min: 50, max: 95, step: 1 },
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'Profile levels' + [s.developing && 'dPOC', s.developingVa && 'dVA', s.naked && 'naked ' + (s.nakedVa ? 'POC/VA' : 'POC') + ' ×' + s.nakedMax, s.nodes && 'nodes'].filter(Boolean).map(x => ' · ' + x).join('') + ' · VA ' + s.vaPercent + '%' },
  // F09.04 floating profile (DEFINITIONS #floating-profile, TradeDesk's definition): a profile box over the price plot, moved by dragging its title strip.
  vpfloat: { label: 'Floating profile — a movable box over the price plot: visible bars, newest session, last N sessions or typed ranges (TradeDesk definition)', multiple: true,
    defaults: { scope: 'visible', sessions: 3, ranges: '', variant: 'volume', left: 0.6, width: 0.2, vaPercent: 70, color: '' },
    fields: [{ key: 'scope', label: 'Profile of', type: 'select', options: [['visible', 'The visible bars (whole bars; follows the view)'], ['latest', 'The newest session'], ['composite', 'The last N sessions combined'], ['ranges', 'Typed ranges, combined (exchange time)']] },
      { key: 'sessions', label: 'N sessions (last N sessions)', type: 'number', min: 1, max: 50, step: 1 },
      { key: 'ranges', label: 'Ranges (from → to; …, exchange time YYYY-MM-DD HH:MM)', type: 'text' },
      { key: 'variant', label: 'Shown as', type: 'select', options: [['volume', 'Volume'], ['bid', 'Bid (sell aggressor)'], ['ask', 'Ask (buy aggressor)'], ['bidask', 'Bid / ask stacked'], ['delta', 'Delta']] },
      { key: 'left', label: 'Box left edge (share of the plot width; or drag the title strip)', type: 'number', min: 0, max: 0.95, step: 0.01 },
      { key: 'width', label: 'Box width (share of the plot width)', type: 'number', min: 0.05, max: 0.6, step: 0.01 },
      { key: 'vaPercent', label: 'Value area (%)', type: 'number', min: 50, max: 95, step: 1 },
      { key: 'sizeFilter', label: 'Visible bars: use the footprint size filter', type: 'toggle', variant: true },
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'Floating VP · ' + ({ visible: 'visible bars', latest: 'newest session', composite: 'last ' + s.sessions + ' sessions', ranges: 'ranges' } as Record<string, string>)[s.scope] + ' · ' + s.variant },
  vprofiles: { label: 'Session volume profiles on the chart — sessions, chosen dates, typed ranges, visible bars or swing legs; each or composite; volume, bid, ask, bid/ask, delta, ratio or imbalances; levels (our implementation)', multiple: true,
    defaults: { layout: 'multiple', sessions: 5, variant: 'volume', scale: 'each', width: 0.6, rowTicks: 1, vaPercent: 70, pocVa: true, color: '', dates: '', ranges: '', combine: false, reversal: 20, revMode: 'ticks', revPercent: 0.1, revAtr: 3, placement: 'start',
      ratioCap: 4, imbRatio: 3, imbMin: 5, imbStack: 3, naked: false, nakedVa: false, touched: false, nodes: false, smooth: 2, minPct: 10 },
    fields: [{ key: 'layout', label: 'Layout', type: 'select', options: [['latest', 'Latest session'], ['multiple', 'Each of the last N sessions, at its own bars'], ['composite', 'Composite of the last N sessions'],
        ['dates', 'Chosen trading dates'], ['ranges', 'Typed time ranges'], ['visible', 'Visible bars'], ['swings', 'Swing legs (Zig Zag)']] },
      { key: 'sessions', label: 'N sessions / swing legs', type: 'number', min: 1, max: 50, step: 1 },
      { key: 'dates', label: 'Trading dates (YYYY-MM-DD, comma-separated; chosen dates layout)', type: 'text' },
      { key: 'ranges', label: 'Ranges in exchange time ("2026-10-06 08:30 → 2026-10-06 10:00", ";" between ranges)', type: 'text' },
      { key: 'combine', label: 'Combine the chosen dates / ranges into one profile', type: 'toggle' },
      { key: 'reversal', label: 'Swing reversal (ticks; swing legs layout)', type: 'number', min: 1, max: 100000, step: 1 },
      { key: 'revMode', label: 'Swing reversal measured in', type: 'select', options: [['ticks', 'Ticks (above)'], ['percent', 'Percent of the swing price'], ['atr', 'Multiple of ATR(14) at the swing bar']] },
      { key: 'revPercent', label: 'Swing reversal percent (percent mode)', type: 'number', min: 0.01, max: 50, step: 0.01 },
      { key: 'revAtr', label: 'Swing reversal ATR multiple (ATR mode)', type: 'number', min: 0.1, max: 100, step: 0.1 },
      { key: 'placement', label: 'Placement', type: 'select', options: [['start', 'From its first bar, to the right'], ['end', 'Ending at its last bar'], ['right', 'At the chart\'s right edge'], ['column', 'In the fixed profile column (VP-LAY column)']] },
      { key: 'variant', label: 'Show', type: 'select', options: [['volume', 'Volume (all sides)'], ['bid', 'Bid — sell-aggressor volume'], ['ask', 'Ask — buy-aggressor volume'], ['bidask', 'Bid / ask stacked (unknown side shown)'], ['delta', 'Delta (ask − bid)'],
        ['ratio', 'Ratio — larger side ÷ smaller side, toward the larger'], ['imbalance', 'Imbalances — bid / ask with the footprint\'s diagonal rule']] },
      { key: 'ratioCap', label: 'Ratio scale cap (a ratio at or above it is drawn full)', type: 'number', min: 1.5, max: 20, step: 0.5 },
      { key: 'imbRatio', label: 'Imbalance ratio (×)', type: 'number', min: 1.1, max: 20, step: 0.1 },
      { key: 'imbMin', label: 'Imbalance minimum volume', type: 'number', min: 0, max: 1000000, step: 1 },
      { key: 'imbStack', label: 'Stacked imbalance rows', type: 'number', min: 2, max: 10, step: 1 },
      { key: 'scale', label: 'Bar lengths', type: 'select', options: [['each', 'Scaled per profile'], ['common', 'One scale for all profiles shown']] },
      { key: 'width', label: 'Width (share of the profile\'s time span)', type: 'number', min: 0.1, max: 1, step: 0.05 },
      { key: 'rowTicks', label: 'Row size (ticks; display only)', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'vaPercent', label: 'Value area (% of volume)', type: 'number', min: 50, max: 95, step: 1 },
      { key: 'pocVa', label: 'POC and value-area lines', type: 'toggle' },
      { key: 'developing', label: 'Developing POC / value area per bar (every scope: visible bars, swing legs, sessions, dates, composites and typed ranges — a composite or range: its member trades up to each bar)', type: 'toggle' },
      { key: 'naked', label: 'Naked POCs of complete profiles (until traded again after the profile)', type: 'toggle' },
      { key: 'nakedVa', label: 'Also naked value-area highs / lows', type: 'toggle' },
      { key: 'touched', label: 'Also show levels already traded again (up to the bar that reached them)', type: 'toggle' },
      { key: 'nodes', label: 'Volume nodes (peaks and valleys) of each profile', type: 'toggle' },
      { key: 'smooth', label: 'Node smoothing (± ticks, 0 = none)', type: 'number', min: 0, max: 20, step: 1 },
      { key: 'minPct', label: 'Node prominence (% of the highest smoothed volume)', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'Session profiles · ' + ({ latest: 'latest', multiple: 'each of last ' + s.sessions, composite: 'composite of last ' + s.sessions, dates: (s.combine ? 'combined ' : '') + 'dates ' + (s.dates || '(none)'),
      ranges: (s.combine ? 'combined ' : '') + 'ranges', visible: 'visible bars', swings: 'last ' + s.sessions + ' swing legs (' + (s.revMode === 'percent' ? s.revPercent + '%' : s.revMode === 'atr' ? s.revAtr + '×ATR' : s.reversal + 't') + ')' } as Record<string, string>)[s.layout] + ' · ' + ({ volume: 'volume', bid: 'bid', ask: 'ask', bidask: 'bid/ask', delta: 'delta', ratio: 'ratio', imbalance: 'imbalances' } as Record<string, string>)[s.variant]
      + (s.placement === 'column' ? ' · in the column' : '') + (s.naked ? ' · naked ' + (s.nakedVa ? 'POC/VA' : 'POC') : '') + (s.nodes ? ' · nodes' : '') },
  dpoc: { label: 'Dynamic POC — developing point of control (and value area) of the session so far (our implementation)', multiple: true, defaults: { va: false, vaPercent: 70, color: '' },
    fields: [{ key: 'va', label: 'Also the developing value-area high / low', type: 'toggle' },
      { key: 'vaPercent', label: 'Value area (% of volume)', type: 'number', min: 50, max: 95, step: 1 },
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'Dynamic POC' + (s.va ? ' + VA ' + s.vaPercent + '%' : '') },
  sessmark: { label: 'Session Marker — session, RTH, week and month boundaries (exchange calendar)', multiple: true,
    defaults: { eth: true, rthOpen: true, rthClose: false, week: false, month: false, label: 'date', color: '', dash: 1 },
    fields: [{ key: 'eth', label: 'Session (ETH) open', type: 'toggle' }, { key: 'rthOpen', label: 'RTH open', type: 'toggle' }, { key: 'rthClose', label: 'RTH close', type: 'toggle' },
      { key: 'week', label: 'Start of each trading week', type: 'toggle' }, { key: 'month', label: 'Start of each month', type: 'toggle' },
      { key: 'label', label: 'Label', type: 'select', options: [['date', 'Trading date'], ['weekday', 'Weekday'], ['none', 'None']] },
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }, { key: 'dash', label: 'Line', type: 'select', options: DASHES }],
    describe: s => 'Session Marker' + [s.eth && 'ETH', s.rthOpen && 'RTH open', s.rthClose && 'RTH close', s.week && 'week', s.month && 'month'].filter(Boolean).map(x => ' · ' + x).join('') },
  session: { label: 'Session levels', multiple: false, defaults: { prior: true, current: true },
    fields: [{ key: 'prior', label: 'Prior session high / low / close', type: 'toggle' }, { key: 'current', label: 'Current session open / high / low', type: 'toggle' }],
    describe: () => 'Session levels' },
  vpvisible: { label: 'Visible-range volume profile', multiple: false, defaults: { width: 0.22 },
    fields: [{ key: 'width', label: 'Width (share of the chart)', type: 'number', min: 0.05, max: 0.6, step: 0.01 }, { key: 'sizeFilter', label: 'Use the footprint size filter (only prints / aggressive orders of at least its minimum size)', type: 'toggle', variant: true }],
    describe: s => 'Visible VP' + (s.sizeFilter ? ' · size filter' : '') },
  imbtracker: { label: 'Imbalance tracker (zones until revisited)', multiple: false, defaults: {},
    fields: [{ key: 'ratio', label: 'Imbalance ratio (×, blank = footprint setting)', type: 'number', min: 1.1, max: 20, step: 0.1, optional: true }, { key: 'minVolume', label: 'Minimum volume (blank = footprint setting)', type: 'number', min: 0, step: 1, optional: true }, { key: 'stack', label: 'Stacked rows (blank = footprint setting)', type: 'number', min: 2, max: 10, step: 1, optional: true },
      { key: 'endAtReset', label: 'End at the session reset (chart menu → Studies → Session reset)', type: 'toggle' }],
    describe: () => 'Imbalance tracker' },
  uatracker: { label: 'Unfinished auction tracker', multiple: false, defaults: { openOnly: true },
    fields: [{ key: 'openOnly', label: 'Only levels not yet revisited', type: 'toggle' }, { key: 'endAtReset', label: 'End at the session reset (chart menu → Studies → Session reset)', type: 'toggle' }],
    describe: () => 'Unfinished auctions' },
};

/** Input series a chart study-library study can use (bar values). */
export const CHART_SOURCES: [string, string][] = [['close', 'Close'], ['open', 'Open'], ['high', 'High'], ['low', 'Low'], ['hl2', 'Median (H+L)/2'], ['hlc3', 'Typical (H+L+C)/3'], ['ohlc4', 'Average (O+H+L+C)/4'], ['volume', 'Volume'], ['delta', 'Delta'], ['trades', 'Trades'], ['orders', 'Aggressive orders']];
/**
 * MBO-derived inputs (F08.02; docs/STUDIES.md#chart-inputs): the per-bar series Pattern Builder uses (rule-inputs.mjs
 * `mboSeries`), src 'mbo:<output>' or 'mbo:count:<signal kind>'. Never price inputs (units volume / count).
 */
export const MBO_SOURCE_KINDS: [string, string][] = [['iceberg', 'icebergs'], ['sweep', 'sweeps'], ['absorption', 'absorptions'], ['stopRun', 'stop runs']];
export const MBO_SOURCES: [string, string][] = [
  ...Object.entries(MBO_OUTPUTS as unknown as Record<string, [string, string, string | null]>).map(([k, [label]]) => ['mbo:' + k, 'MBO-derived: ' + label] as [string, string]),
  ...MBO_SOURCE_KINDS.map(([k, label]) => ['mbo:count:' + k, 'MBO-derived: ' + label + ' in the bar (count)'] as [string, string])];
/** An MBO-derived src → its rule-input part { f, p } (null when not one). */
export function mboSourcePart(src: string): { f: string; p: Record<string, any> } | null {
  const m = /^mbo:(\w+)(?::(\w+))?$/.exec(src); if (!m || !(m[1] in (MBO_OUTPUTS as any))) return null;
  if (m[2] && (m[1] !== 'count' || !MBO_SOURCE_KINDS.some(([k]) => k === m[2]))) return null;
  return { f: m[1], p: m[2] ? { kind: m[2] } : {} };
}
/** Unit of a bar / MBO input (src not a study output). */
export function chartSourceUnit(src: string): string {
  const mb = mboSourcePart(src); if (mb) return (MBO_OUTPUTS as any)[mb.f][1];
  return (SOURCE_UNITS as any)[src] ?? 'none';
}
// Every study-library study (src/core/studylib.mjs; the same definitions Pattern Builder uses) as a chart study type 'lib:<id>',
// and TradeDesk's own-definition studies (src/core/ownstudies.mjs: step 11b OWN_STUDIES, step 11a OWN_FLOW_STUDIES) the same way.
// Register studies whose controls remained (src/core/registerstudies.mjs; docs/DEFINITIONS.md#residuals-platform2) are added the same way.
for (const [id, d] of [...Object.entries(STUDYLIB), ...Object.entries(OWN_STUDIES), ...Object.entries(OWN_FLOW_STUDIES), ...Object.entries(REGISTER_STUDIES)] as [string, any][]) addLibraryStudyType(id, d);
/** One study-library definition as chart study type 'lib:<id>' (also used for study modules installed at runtime). */
export function addLibraryStudyType(id: string, d: any) {
  if (d.input === 'tape' && !d.chart) return; // tape-input studies have their own chart study (VWAP: 'vwapx', three envelopes); Speed of Tape is drawn as its own type
  const defaults: Record<string, any> = { place: d.place, color: '' }, fields: StudyField[] = [];
  const variants: string[] = (VARIANT_PARAMS as any)[id] || [];
  for (const [k, spec] of Object.entries(d.params) as [string, any][]) {
    const variant = variants.includes(k) || undefined;
    if (Array.isArray(spec)) { defaults[k] = spec[2]; fields.push({ key: k, label: k, type: 'number', min: spec[0], max: spec[1], step: spec[3] === 'int' ? 1 : 0.01, variant }); }
    else if (spec.text) { defaults[k] = spec.default; fields.push({ key: k, label: k + (spec.text === 'clock' ? ' (HH:MM exchange time)' : ''), type: 'text', variant, clock: spec.text === 'clock' || undefined }); }
    else { defaults[k] = spec.default; fields.push({ key: k, label: k, type: 'select', options: spec.options.map((o: string) => [o, o]), variant }); }
  }
  // Session-level studies: how many of the newest sessions are drawn ("days to load"; display only — rules and alerts use every session).
  if (d.steps) { defaults.lastSessions = 0; fields.push({ key: 'lastSessions', label: 'Draw only the newest N sessions (0 = all; display only)', type: 'number', min: 0, max: 500, step: 1, variant: true }); }
  if (d.input === 'series') { defaults.src = d.defaultSrc || 'close'; fields.push({ key: 'src', label: d.priceOnly ? 'Input (prices only)' : 'Input', type: 'select', options: d.priceOnly ? CHART_SOURCES.filter(([k]) => (SOURCE_UNITS as any)[k] === 'level') : [...CHART_SOURCES, ...MBO_SOURCES] }); }
  fields.push({ key: 'place', label: 'Show (a study of volume, counts or other non-price input is always in a lower pane)', type: 'select', options: [['overlay', 'On the price chart'], ['pane', 'In a lower pane']] }, { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS });
  STUDY_DEFS[d.input === 'tape' ? id : 'lib:' + id] = { label: d.label, multiple: true, defaults, fields,
    describe: st => d.label + ' ' + Object.keys(d.params).map(k => st[k] ?? '').filter((v: any) => v !== '').join(' ') + (d.input === 'series' && st.src && st.src !== (d.defaultSrc || 'close') ? ' of ' + st.src : '') };
}
/**
 * Study modules installed at runtime (docs/TOOLS.md#studies; src/core/runtime-studies.mjs): their 'lib:rt.<tool>.<id>' chart
 * types follow the registry — added when registered, removed when the module is removed (a saved chart study of a removed module
 * is then kept, off, as any unknown type). Returns the chart types present now.
 */
export function syncRuntimeStudyTypes(): string[] {
  for (const t of Object.keys(STUDY_DEFS)) if (t.startsWith('lib:rt.') && !(RUNTIME_STUDIES as any)[t.slice(4)]) delete STUDY_DEFS[t];
  for (const [id, d] of Object.entries(RUNTIME_STUDIES) as [string, any][]) { addLibraryStudyType(id, d); for (const f of STUDY_DEFS['lib:' + id].fields) { const p = d.params?.[f.key]; if (Array.isArray(p) && f.label === f.key) f.label = f.key + ' (' + p[0] + '–' + p[1] + ')'; } }
  return Object.keys(STUDY_DEFS).filter(t => t.startsWith('lib:rt.'));
}
// Step 11a own flow studies (src/core/ownflow.mjs): readable setting labels (the generic loop above names them by key).
const OWN_FLOW_LABELS: Record<string, Record<string, string>> = {
  tdpace: { window: 'Window W (seconds)', baseline: 'Baseline span B (minutes)', baselineMin: 'Baseline minimum (minutes of data)', accel: 'Acceleration ratio', rise: 'Rise factor vs r(t − W)', slow: 'Slowdown ratio', follow: 'Follow window F (seconds)',
    ext: 'Extension ticks (exhaustion)', absTicks: 'Absorption advance (ticks)', minPressure: 'Minimum |pressure|', breakTicks: 'Level broken at (ticks beyond)', expiry: 'Level expiry (minutes)' },
  tdsprint: { window: 'Window (seconds)', baseline: 'Trailing median span (minutes)', baselineMin: 'Minimum data (minutes)', mult: 'Sprint at × median', rearm: 'Re-arm below × median' },
  tdspeed: { unit: 'Unit (prints, contracts, aggressive orders)' }, tdspeedi: { unit: 'Unit (prints, contracts, aggressive orders)' },
  tdstops: { beyond: 'Ticks through the pool', near: 'Pool within (ticks of the sweep start)', pct: 'Size percentile of the session\'s sweeps', minSweeps: 'Minimum sweeps for the percentile', follow: 'Follow-through after (seconds)', ibMinutes: 'Initial balance (minutes)', swingLeft: 'Swing Point bars left', swingRight: 'Swing Point bars right', showAll: 'Also mark sweeps below the percentile (1 = on)' },
  tdicestop: { reset: 'Reset (session reset segments, none, anchor time)', anchor: 'Anchor time (exchange time, YYYY-MM-DD HH:MM[:SS])', increments: 'Per-bar increment histogram (1 = on)' },
  tdwall: { k: 'Size factor k (× median of the best levels)', floor: 'Size floor', persist: 'Persistence (seconds)', maxDist: 'Maximum distance from the best (ticks)', hold: 'Held at (ticks away)', pullShare: 'Pulled below (share of peak)', levels: 'Best levels in the median', expire: 'Expire after (seconds far away)' },
  tdreload: { range: 'Monitored range (± ticks of mid)', threshold: 'Pull threshold (contracts; 0 = auto)', autoFloor: 'Auto threshold floor', autoMult: 'Auto threshold × median level size', autoMinutes: 'Auto threshold trailing (minutes)', lookback: 'Removal look-back (seconds)', window: 'Reload window (seconds)', fraction: 'Reload fraction of the removal', bands: 'Reloads for a band', bandWindow: 'Band window (seconds)', through: 'Band ends at (ticks through)', trend: 'Trend filter vs session VWAP (1 = on)' },
  tdscan: { depth: 'Depth D (ticks from each best)', weighting: 'Weighting', halfLife: 'Exponential half-life (ticks)', smoothing: 'Smoothing (EMA samples of 250 ms)', reference: 'Reference (peak since reset, or previous sample)', show: 'Show sizes or % of reference', minAge: 'Minimum order age (seconds; needs per-order MBO)' },
  tdtracker: { near: 'Depth within (± ticks of mid)', trailing: 'Trailing median (minutes)', minMinutes: 'Minimum data (minutes)', thin: 'Thin below', thick: 'Thick above', hold: 'Event after (seconds held)', columns: 'Book columns (250 ms held, or 2 s whole session)' },
};
for (const [id, labels] of Object.entries(OWN_FLOW_LABELS)) for (const f of STUDY_DEFS['lib:' + id]?.fields || []) if (labels[f.key]) f.label = labels[f.key];
// F08.03 (docs/DEFINITIONS.md#study-units): the conventional register's and the register studies' settings named in words with
// their units (labels only; keys, defaults and saved settings unchanged). A clock setting keeps its "(HH:MM exchange time)".
for (const id of [...Object.keys(STUDYLIB), ...Object.keys(REGISTER_STUDIES)]) {
  const def = STUDY_DEFS[(studyDef(id) as any)?.input === 'tape' ? id : 'lib:' + id]; if (!def) continue;
  for (const f of def.fields) { const label = paramLabel(id, f.key); if (label && f.label.startsWith(f.key)) f.label = label + (f.clock && !/HH:MM/.test(label) ? ' (HH:MM exchange time)' : ''); }
}
/** The units of a chart study's outputs in words for its configured input (Studies dialog; '' for studies outside the registries). */
export function studyUnitsText(type: string, settings: Record<string, any>, studies?: StudyConfig[]): string {
  const id = libIdOfType(type); if (!id || !studyDef(id)) return '';
  return 'Units: ' + studyUnitsLine(id, libInputUnit(type, settings, studies));
}
/** The study-library id of a chart study type: 'lib:<id>', or a tape study drawn as its own chart type (STUDYLIB flag `chart`). */
export function libIdOfType(type: string): string | null {
  if (type.startsWith('lib:')) return type.slice(4);
  return (studyDef(type) as any)?.chart ? type : null;
}
/**
 * Unit of a library study's input series as configured ('level' for studies that use the bars). An input that is another
 * instance's output (src 'study:<id>#<output>', docs/STUDIES.md#chart-inputs) has that output's unit; with `studies` given
 * it is looked up, a missing or circular one is 'mixed' (refused by price-only studies, never drawn on the price scale).
 */
export function libInputUnit(type: string, settings: Record<string, any>, studies?: StudyConfig[], seen: Set<string> = new Set()): string {
  const d = studyDef(libIdOfType(type) ?? '') as any; if (!d || d.input !== 'series') return 'level';
  const src = String(settings.src || d.defaultSrc || 'close');
  if (src.startsWith('study:')) {
    const m = /^study:(.+)#(\w+)$/.exec(src), ref = m && studies?.find(x => x.id === m[1]);
    if (!m || !ref || seen.has(ref.id)) return 'mixed';
    return chartOutputUnit(ref, m[2], studies!, seen);
  }
  return chartSourceUnit(src);
}
/** Unit of one output of a chart study instance (for a study that reads it): see docs/STUDIES.md#units. */
export function chartOutputUnit(st: StudyConfig, out: string, studies: StudyConfig[], seen: Set<string> = new Set()): string {
  const id = libIdOfType(st.type);
  if (id) { const next = new Set(seen); next.add(st.id); return outputUnit(id, out, libInputUnit(st.type, st.settings, studies, next)); }
  if (st.type === 'vwapx') return out === 'sd' ? 'distance' : 'level';
  if (st.type === 'deepdelta') return st.settings.input === 'trades' ? 'count' : 'volume';
  return 'level'; // ema, sma, dpoc
}
/**
 * Outputs of the other instances a series study can read (the Studies dialog's input choices): [src value, label].
 * A study never reads itself; studies that read this one (directly or not) are left out, so no cycle can be chosen.
 */
export function studyInputChoices(self: StudyConfig, studies: StudyConfig[]): [string, string][] {
  const readsSelf = (st: StudyConfig, seen = new Set<string>()): boolean => {
    const src = String(st.settings?.src || ''), m = /^study:(.+)#\w+$/.exec(src); if (!m) return false;
    if (m[1] === self.id) return true; if (seen.has(m[1])) return false; seen.add(m[1]);
    const ref = studies.find(x => x.id === m[1]); return !!ref && readsSelf(ref, seen);
  };
  const out: [string, string][] = [];
  for (const st of studies) {
    if (st.id === self.id || readsSelf(st)) continue;
    const id = libIdOfType(st.type), title = studyTitle(st);
    if (id) for (const [k, label] of (studyDef(id) as any).outputs as [string, string][]) out.push(['study:' + st.id + '#' + k, title + ' → ' + label]);
    else if (st.type === 'ema' || st.type === 'sma') out.push(['study:' + st.id + '#value', title]);
    else if (st.type === 'vwapx') for (const [k, label] of [['mid', 'VWAP'], ['upper', 'Upper envelope 1'], ['lower', 'Lower envelope 1'], ['sd', 'σ']]) out.push(['study:' + st.id + '#' + k, title + ' → ' + label]);
    else if (st.type === 'dpoc') for (const [k, label] of [['poc', 'POC'], ['vah', 'VAH'], ['val', 'VAL']]) out.push(['study:' + st.id + '#' + k, title + ' → ' + label]);
    else if (st.type === 'deepdelta') for (const k of [1, 2, 3, 4]) if (st.settings.mode === 'classic' ? k === 1 : st.settings['r' + k + 'On']) out.push(['study:' + st.id + '#r' + k, title + ' → ' + (st.settings.mode === 'classic' ? 'delta' : 'range ' + k)]);
  }
  return out;
}
/** Where a library study is drawn: its setting, except that a study of a non-price input never goes on the price scale. */
export function libPlace(type: string, settings: Record<string, any>, studies?: StudyConfig[]): 'overlay' | 'pane' {
  const place = settings.place ?? (studyDef(libIdOfType(type) ?? '') as any)?.place;
  return place === 'overlay' && libInputUnit(type, settings, studies) === 'level' ? 'overlay' : 'pane';
}
/**
 * Values as a pane shows them: prices and price differences (computed in ticks) × tick size; volume,
 * counts and unit-free outputs exactly as computed. Also each output's unit.
 */
export function libDisplayValues(type: string, settings: Record<string, any>, values: Record<string, (number | null)[]>, tickSize: number, studies?: StudyConfig[]) {
  const id = libIdOfType(type) ?? type.slice(4), inUnit = libInputUnit(type, settings, studies), out: Record<string, (number | null)[]> = {}, units: Record<string, string> = {};
  for (const [k, vals] of Object.entries(values)) {
    if (k.startsWith('_')) continue;
    const u = units[k] = outputUnit(id, k, inUnit);
    out[k] = isPriceUnit(u) ? vals.map(x => x == null ? null : x * tickSize) : vals;
  }
  return { values: out, units };
}
/** Deep Delta ranges from a chart study's settings (ranges 1–4; enabled ones only). */
export function deepDeltaRanges(s: Record<string, any>) {
  return activeRanges([1, 2, 3, 4].map(k => ({ enabled: Boolean(s['r' + k + 'On']), min: Number(s['r' + k + 'Min']) || 0, max: Number(s['r' + k + 'Max']) || 0 })));
}
/** A chart Deep Delta study's settings as the calculation's configuration. */
export function deepDeltaConfig(s: Record<string, any>) {
  return { mode: s.mode === 'classic' ? 'classic' : s.mode === 'bands' ? 'bands' : 'ranges', input: (DEEPDELTA_UNITS as readonly string[]).includes(s.input) ? s.input : 'volume', ...(Math.floor(Number(s.group) || 1) > 1 ? { group: Math.min(500, Math.floor(Number(s.group))) } : {}),
    ranges: [1, 2, 3, 4].map(k => ({ enabled: Boolean(s['r' + k + 'On']), min: Number(s['r' + k + 'Min']) || 0, max: Number(s['r' + k + 'Max']) || 0 })), threshold: Number(s.marker) || 0 } as const;
}
/** Lower panes for study-library instances shown in a pane: one per enabled instance ('study:<id>'), kept in order; others removed. */
export function syncStudyPanes<T extends { study: string; height: number }>(panes: T[], studies: StudyConfig[]): T[] {
  const want = studies.filter(st => isDrawn(st) && ((libIdOfType(st.type) && libPlace(st.type, st.settings, studies) === 'pane') || st.type === 'deepdelta')).map(st => 'study:' + st.id);
  const kept = panes.filter(p => !p.study.startsWith('study:') || want.includes(p.study));
  for (const w of want) if (!kept.some(p => p.study === w)) kept.push({ study: w, height: 0.14 } as T);
  return kept;
}

/** Form values for a study's settings (flattens VWAP bands into two numbers). */
export function studyFormValues(type: string, settings: Record<string, any>) {
  const def = STUDY_DEFS[type], s = { ...(def?.defaults || {}), ...settings };
  if (type === 'vwap') { const b = Array.isArray(s.bands) ? s.bands : []; return { band1: b[0] ?? 0, band2: b[1] ?? 0, showBands: s.showBands !== false }; }
  if (type === 'htf') return { ...s, seconds: String(s.seconds), limit: s.limit ?? 0, extendPrior: !!s.extendPrior, mode: s.mode === 'vertical' ? 'vertical' : 'boxes' };
  return s;
}

/**
 * Validate form values into settings. Numbers are clamped to the field's limits; a blank or
 * invalid optional number is removed (the study then uses its documented fallback).
 */
export function studySettings(type: string, values: Record<string, any>): Record<string, any> {
  const def = STUDY_DEFS[type]; if (!def) return { ...values };
  const out: Record<string, any> = {};
  for (const f of def.fields) {
    const v = values[f.key];
    if (f.variant && v === undefined) continue; // a variant setting the form or saved study does not carry: its default applies
    if (f.type === 'number') {
      const blank = v == null || (typeof v === 'string' && v.trim() === '');
      const n = blank ? NaN : Number(v);
      // Blank or invalid: optional fields stay unset (fallback applies); others take the documented default.
      if (!Number.isFinite(n)) { if (!f.optional && f.key in def.defaults) out[f.key] = def.defaults[f.key]; continue; }
      let x = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n)); if (f.step === 1) x = Math.round(x);
      out[f.key] = x;
    } else if (f.type === 'toggle') out[f.key] = Boolean(v);
    else if (f.type === 'text' && f.clock) { const x = String(v ?? '').trim(); out[f.key] = clockMinutes(x) === null ? def.defaults[f.key] : x; }
    else if (f.type === 'text') { const x = String(v ?? '').trim(); out[f.key] = f.key === 'anchor' ? (parseAnchor(x).error ? '' : x) : type === 'ib' && f.key === 'multiples' && !x ? def.defaults.multiples : x; }
    else if (f.type === 'select') out[f.key] = f.key === 'seconds' ? Number(v) : f.options?.some(([o]) => o === v) || (f.key === 'src' && /^study:.+#\w+$/.test(String(v))) ? v : (def.defaults[f.key] ?? '');
  }
  if (type === 'vwap') { const bands = [out.band1, out.band2].filter(b => b > 0).sort((a, b) => a - b); return { bands, showBands: out.showBands }; }
  if (type === 'htf' && !HTF_PERIODS.some(([p]) => Number(p) === out.seconds)) out.seconds = def.defaults.seconds;
  return out;
}

/** Add a study instance; a type that allows only one instance is not duplicated (its existing instance is enabled). */
export function addStudy(studies: StudyConfig[], type: string, id: string): StudyConfig[] {
  const def = STUDY_DEFS[type]; if (!def) return studies;
  if (!def.multiple && studies.some(s => s.type === type)) return studies.map(s => s.type === type ? { ...s, enabled: true } : s);
  return [...studies, { id, type, enabled: true, settings: { ...def.defaults } }];
}

/**
 * Settings to save from the editor: the schema-owned keys come only from the form (so a field
 * cleared in the form is really removed), while keys the form does not own are kept.
 */
export function applyStudyForm(type: string, oldSettings: Record<string, any>, values: Record<string, any>, exchange?: string): Record<string, any> {
  const def = STUDY_DEFS[type]; if (!def) return { ...oldSettings };
  const owned = new Set(def.fields.map(f => f.key)); if (type === 'vwap') { owned.add('bands'); owned.add('showBands'); }
  const kept = Object.fromEntries(Object.entries(oldSettings || {}).filter(([k]) => !owned.has(k)));
  const out = { ...kept, ...studySettings(type, values) };
  // A typed anchor that is not a real date/time (or, with the exchange, a skipped clock hour) is refused: the previous (valid) anchor stays. A cleared field clears it.
  if (owned.has('anchor') && String(values.anchor ?? '').trim() && parseAnchor(values.anchor, exchange).error) out.anchor = oldSettings?.anchor ?? '';
  return out;
}
/** Problems to show the user before saving a study's settings (e.g. an impossible anchor date or a skipped clock hour). */
/**
 * TD Reload's monitored prices as a chart setting (F13.03 / E15; DEFINITIONS #td-reload "a manual list of monitored
 * prices"): comma / semicolon / space separated prices → ticks, sorted, duplicates dropped. A price off the tick grid or
 * not a number is an error (never rounded); blank = none (the ±range around the mid applies).
 */
export function parseMonitoredPrices(text: unknown, tickSize: number): { ticks: number[]; errors: string[] } {
  const parts = String(text ?? '').split(/[\s,;]+/).filter(Boolean), ticks = new Set<number>(), errors: string[] = [];
  for (const part of parts) {
    const p = Number(part);
    if (!Number.isFinite(p)) { errors.push(part + ' is not a price'); continue; }
    if (!(tickSize > 0)) { errors.push('no tick size'); break; }
    const q = p / tickSize, k = Math.round(q);
    if (Math.abs(q - k) > 1e-7) { errors.push(part + ' is not on the ' + tickSize + ' tick grid'); continue; }
    ticks.add(k);
  }
  if (ticks.size > 200) errors.push('at most 200 monitored prices');
  return { ticks: [...ticks].sort((a, b) => a - b), errors };
}
STUDY_DEFS['lib:tdreload'].defaults.monitored = '';
STUDY_DEFS['lib:tdreload'].fields.splice(STUDY_DEFS['lib:tdreload'].fields.findIndex(f => f.key === 'place'), 0,
  { key: 'monitored', label: 'Monitored prices (comma-separated, on the tick grid; blank = ±range ticks around the mid)', type: 'text' });
export function studyFormProblems(type: string, values: Record<string, any>, exchange?: string, tickSize?: number): string[] {
  // TD Reload monitored prices (F13.03): every price on the instrument's tick grid, or the list is refused before saving.
  if (type === 'lib:tdreload') { const r = parseMonitoredPrices(values.monitored, tickSize ?? 0); return r.errors.length ? [r.errors.join('; ') + ' — monitored prices not saved'] : []; }
  // Initial Balance extension multiples: a list the chart cannot read is reported before saving (the chart then uses 1, 2).
  if (type === 'ib') { const m = parseIbMultiples(values.multiples ?? STUDY_DEFS.ib.defaults.multiples); return values.extensions && m.error ? [m.error + ' — 1, 2 will be used'] : []; }
  const def = STUDY_DEFS[type]; if (!def || !def.fields.some(f => f.key === 'anchor')) return [];
  const r = parseAnchor(values.anchor, exchange);
  return r.error ? [r.error + ' — the previous anchor is kept'] : r.note ? [r.note] : [];
}

/**
 * Form fields for the editor. Every number field reads a blank input as null (not 0), so
 * studySettings can tell "cleared" from "zero": optional fields are then removed and the
 * others take their documented default.
 */
export function studyFormFields(type: string) {
  return (STUDY_DEFS[type]?.fields || []).map(f => f.type === 'number' ? { ...f, optional: true } : f);
}

// ---- study instances (F08.01, docs/STUDIES.md#instances) ----------------------------------------------------------------

/** Per-output drawing style: colour ('' = the study's / theme's colour), width (px), dash (0 solid, 1 dashed, 2 dotted), shown. */
export type OutputStyle = { color?: string; width?: number; dash?: number; show?: boolean };
/** Canvas dash pattern for a dash setting. */
export const dashPattern = (d: number | undefined, fallback: number[] = []) => d === 1 ? [6, 3] : d === 2 ? [2, 3] : d === 0 ? [] : fallback;
/** Whether an instance is computed (on) and whether it is drawn (on and not hidden). */
export const isComputed = (st: StudyConfig) => st.enabled !== false;
export const isDrawn = (st: StudyConfig) => st.enabled !== false && !st.hidden;
/** Outputs an instance can style: [key, label]. */
export function studyOutputs(type: string): [string, string][] {
  if (type.startsWith('lib:')) return ((studyDef(type.slice(4)) as any)?.outputs || []).map((o: [string, string]) => [o[0], o[1]]);
  if (type === 'vwapx' || type === 'vwap') return [['mid', 'VWAP'], ['bands', 'Envelopes']];
  if (type === 'ema' || type === 'sma') return [['value', 'Average']];
  if (type === 'dpoc') return [['poc', 'Dynamic POC'], ['vah', 'Value-area high'], ['val', 'Value-area low']];
  return [];
}
/**
 * The style of one output: the instance's saved style over the defaults (colour from the instance colour for the first
 * output, then the given fallbacks; width and dash as given). Values outside the allowed range are clamped.
 */
export function outputStyle(st: StudyConfig, key: string, fallback: { color: string; width: number; dash?: number[] }): { color: string; width: number; dash: number[]; show: boolean } {
  const s = st.styles?.[key] || {}, w = Number(s.width);
  return { color: s.color || fallback.color, width: Number.isFinite(w) && w > 0 ? Math.min(6, Math.max(0.5, w)) : fallback.width, dash: dashPattern(s.dash, fallback.dash || []), show: s.show !== false };
}
/** A saved styles object read safely: unknown outputs dropped, colours kept only when they look like a colour. */
export function readStyles(type: string, x: any): Record<string, OutputStyle> | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const out: Record<string, OutputStyle> = {};
  for (const [k] of studyOutputs(type)) {
    const s = x[k]; if (!s || typeof s !== 'object') continue;
    const o: OutputStyle = {};
    if (typeof s.color === 'string' && (s.color === '' || /^#[0-9a-fA-F]{6}$/.test(s.color))) o.color = s.color;
    const w = Number(s.width); if (Number.isFinite(w) && w > 0) o.width = Math.min(6, Math.max(0.5, w));
    if ([0, 1, 2].includes(Number(s.dash))) o.dash = Number(s.dash);
    if (s.show === false) o.show = false;
    if (Object.keys(o).length) out[k] = o;
  }
  return Object.keys(out).length ? out : undefined;
}
/** The instance's title: its name when set, otherwise the type's generated description. */
export function studyTitle(st: StudyConfig): string {
  if (typeof st.name === 'string' && st.name.trim()) return st.name.trim();
  const def = STUDY_DEFS[st.type];
  return def ? def.describe({ ...def.defaults, ...st.settings }) : st.type;
}
/** Move an instance up (−1) or down (+1) in the list (drawing order); out-of-range moves do nothing. */
export function moveStudy(studies: StudyConfig[], id: string, dir: -1 | 1): StudyConfig[] {
  const i = studies.findIndex(s => s.id === id), j = i + dir;
  if (i < 0 || j < 0 || j >= studies.length) return studies;
  const out = studies.slice(); [out[i], out[j]] = [out[j], out[i]]; return out;
}
/**
 * Study panes in the order of their studies (the Studies dialog's order); every other pane keeps its slot. A pane whose
 * study is not in the list keeps its place.
 */
export function orderStudyPanes<T extends { study: string; height: number }>(panes: T[], studies: StudyConfig[]): T[] {
  const order = new Map(studies.map((s, k) => ['study:' + s.id, k]));
  const slots = panes.map((p, k) => order.has(p.study) ? k : -1).filter(k => k >= 0);
  const sorted = slots.map(k => panes[k]).sort((a, b) => order.get(a.study)! - order.get(b.study)!);
  const out = panes.slice(); slots.forEach((k, j) => { out[k] = sorted[j]; }); return out;
}
/** Instance ids whose resumable per-instance state a chart keeps: the computed ones. Everything else is dropped. */
export function keptStateIds(studies: StudyConfig[]): Set<string> { return new Set(studies.filter(isComputed).map(s => s.id)); }
/** Drop the entries of per-instance caches (Map keyed by id or 'layout:' + id) for instances not in `keep`. Returns the number dropped. */
export function pruneInstanceCaches(caches: Map<string, unknown>[], keep: Set<string>): number {
  let n = 0;
  for (const c of caches) for (const k of [...c.keys()]) if (!keep.has(k.startsWith('layout:') ? k.slice(7) : k)) { c.delete(k); n++; }
  return n;
}
/**
 * Turn a single-instance study (template-bar buttons, menu toggles) on or off. Off keeps the instance with its settings,
 * name and styles (enabled false); on enables the existing instance, or adds one with the given settings.
 */
export function toggleStudyInstance(studies: StudyConfig[], type: string, on: boolean, settings: Record<string, any>, newId: string): StudyConfig[] {
  const has = studies.some(s => s.type === type);
  if (!on) return studies.map(s => s.type === type ? { ...s, enabled: false } : s);
  if (has) return studies.map(s => s.type === type ? { ...s, enabled: true, hidden: false } : s);
  return [...studies, { id: newId, type, enabled: true, settings: { ...settings } }];
}

// ---- Option lower panes, gamma-level groups and option presets (step 8b; docs/OPTIONS.md §15–16) -------------------------
/** Option lower panes ('opt:<id>'). Licensed rows (appendix, outside Complete) draw only a notice. */
export const OPTION_PANES: Record<string, { label: string; title: string; licensed?: boolean }> = {
  'opt:volume': { label: 'Call/Put Volume', title: 'Call and put contract volume per bar (E32): session-volume increments between chain samples, calls up / puts down' },
  'opt:oi': { label: 'Call/Put OI (RT)', title: 'Call and put open interest at each bar (latest chain sample in the bar)' },
  'opt:summary': { label: 'Option Summary (classic)', title: 'Classic aggregate gamma oscillator (E33): net ÷ gross classic GEX, regime positive / neutral / negative' },
  'opt:gex': { label: 'Summary GEX history (classic)', title: 'Classic net GEX ($ per 1 % move) at each bar' },
  'opt:delta': { label: 'Option Delta', title: 'Classified option delta flow', licensed: true },
  'opt:sgex': { label: 'Summary GEX (classified)', title: 'Classified (observed-positioning) Summary GEX', licensed: true },
};
export const LICENSED_PANE_NOTE = 'needs licensed classified option flow — licensed-data appendix, outside Complete (PROJECT, October 17); not built';
/** Regime band of the Summary oscillator: |net ÷ gross| below it is neutral (one value, core/rule-inputs.mjs). */
export const SUMMARY_REGIME_BAND: number = CORE_SUMMARY_BAND;
export type OptionSeries = { date: string; fields: string[]; rows: (number | null)[][] } | null | undefined;
export type OptionPaneValues = { a: (number | null)[]; b: (number | null)[]; regime: (string | null)[]; samples: number };
/**
 * Per-bar values of an option pane from the gamma result's series (server: one sample per chain, t in ms; bars: start in µs).
 * A sample belongs to the bar whose [start, next start) holds it — never to an earlier bar (no future data).
 * volume: sums of the call / put increments (null when no sample with an increment); oi / summary / gex: the bar's last sample.
 * Bars with no sample are null (a gap, never 0). One implementation (core/rule-inputs.mjs), shared with Pattern Builder rules and alerts.
 */
export function optionPaneValues(series: OptionSeries, bars: { start: number }[], study: string, band = SUMMARY_REGIME_BAND): OptionPaneValues {
  return coreOptionPaneValues(series, bars, study, band) as OptionPaneValues;
}
/** Which gamma levels a chart shows (its `gex` settings): TTD-V2 levels unless walls is off; zero gamma, envelopes and expected moves only when on. */
export function shownGexLevel(kind: string, cfg: { walls?: boolean; zeroGamma?: boolean; envelopes?: boolean; em?: boolean }) {
  if (kind === 'gzero') return Boolean(cfg.zeroGamma);
  if (kind.startsWith('env_')) return Boolean(cfg.envelopes);
  if (kind.startsWith('em_')) return Boolean(cfg.em);
  return cfg.walls !== false;
}
type Cfg = { gex: { enabled: boolean; walls?: boolean; zeroGamma?: boolean; envelopes?: boolean; em?: boolean; [k: string]: any }; panes: { study: string; height: number }[]; profiles: { column: string; width: number }[] };
type OptionPreset = { id: string; label: string; title: string; active: (c: Cfg) => boolean; toggle: (c: Cfg, on: boolean) => Record<string, any> };
const gexFlag = (flags: ('walls' | 'zeroGamma' | 'envelopes' | 'em')[]) => ({
  active: (c: Cfg) => c.gex.enabled && flags.every(k => k === 'walls' ? c.gex.walls !== false : Boolean(c.gex[k])),
  // On: the group's flags on (from gamma off: only this group, so walls go off unless they are the group). Off: its flags off;
  // gamma stays on while any group is. Toggling back restores the settings (F19.04): the flags a preset added that were not
  // set before are kept in `presetAdded` and removed again — an unset flag stays unset (walls unset = shown when gamma is on).
  toggle: (c: Cfg, on: boolean) => {
    const g: any = { ...c.gex }, added = new Set<string>(Array.isArray(c.gex.presetAdded) ? c.gex.presetAdded : []);
    if (on) {
      if (!c.gex.enabled && !flags.includes('walls') && g.walls === undefined) { g.walls = false; added.add('walls'); }
      for (const k of flags) { if (g[k] === undefined) added.add(k); g[k] = true; }
    } else for (const k of flags) g[k] = false;
    g.enabled = g.walls !== false || Boolean(g.zeroGamma || g.envelopes || g.em);
    if (!on) {
      if (!g.enabled) { for (const k of added) delete g[k]; added.clear(); } // nothing on: back to the settings before the presets
      else for (const k of flags) if (k !== 'walls' && added.has(k)) { delete g[k]; added.delete(k); } // unset = off
    }
    if (added.size) g.presetAdded = [...added]; else delete g.presetAdded;
    return { gex: g };
  },
});
const paneToggle = (study: string, height = 0.14) => ({
  active: (c: Cfg) => c.panes.some(p => p.study === study),
  toggle: (c: Cfg, on: boolean) => ({ panes: on ? [...c.panes.filter(p => p.study !== study), { study, height }] : c.panes.filter(p => p.study !== study) }),
});
/**
 * The seven option presets (F19.04): the default contents of preset slots P1–P7 while a slot has no template of the
 * user's. Each toggles only its own part (gamma level groups, an option pane or the GEX column); nothing else changes.
 */
export const OPTION_PRESETS: Record<string, OptionPreset> = {
  P1: { id: 'cpsigma', label: 'C/P Σ', title: 'C/P Sigma: daily and 30-minute expected-move bands (±1σ, ±2σ) from the chain\'s ATM IV', ...gexFlag(['em']) },
  P2: { id: 'cpl', label: 'C/P L', title: 'C/P Levels: call resistance, put support, 0-cross, peak and concentrations (TTD-V2 method)', ...gexFlag(['walls']) },
  P3: { id: 'gammap', label: 'GAMMA-P', title: 'Gamma profile: Option Summary pane (classic aggregate gamma regime) and the spot-repriced zero-gamma line', active: c => paneToggle('opt:summary').active(c) && Boolean(c.gex.zeroGamma) && c.gex.enabled,
    toggle: (c, on) => ({ ...paneToggle('opt:summary', 0.14).toggle(c, on), ...gexFlag(['zeroGamma']).toggle(c, on) }) },
  P4: { id: 'gammae', label: 'GAMMA-E', title: 'Gamma envelopes: major/minor call and put gamma levels and the spot-repriced zero-gamma line', ...gexFlag(['envelopes', 'zeroGamma']) },
  P5: { id: 'oirt', label: 'OI(RT)', title: 'Call/put open interest pane, updated with each chain sample', ...paneToggle('opt:oi') },
  P6: { id: 'gexp', label: 'GEX-P', title: 'Net GEX by strike profile column', active: c => c.profiles.some(p => p.column === 'gex'),
    toggle: (c, on) => ({ profiles: on ? [...c.profiles.filter(p => p.column !== 'gex'), { column: 'gex', width: 90 }] : c.profiles.filter(p => p.column !== 'gex') }) },
  P7: { id: 'gexh', label: 'GEX-H', title: 'Summary GEX history pane: classic net GEX at each bar', ...paneToggle('opt:gex') },
};

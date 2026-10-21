// Chart study definitions: what each study type is called, which settings it has, their
// defaults and limits, and whether a chart may hold several instances of it (e.g. two EMAs).
// Pure data + helpers (no DOM) so the settings logic is unit-tested.

import type { StudyConfig } from './types';
import { STUDYLIB, SOURCE_UNITS, outputUnit, isPriceUnit } from '../../core/studylib.mjs';
import { parseAnchor } from '../../core/vwap.mjs';
import { activeRanges } from '../../core/deepdelta.mjs';
import { parseIbMultiples } from '../ib';

/** optional: a blank value means "not set" — the key is removed and the study's documented fallback applies. */
export type StudyField = { key: string; label: string; type: 'number' | 'toggle' | 'select' | 'text'; min?: number; max?: number; step?: number; options?: [string, string][]; optional?: boolean };
export type StudyDef = { label: string; multiple: boolean; defaults: Record<string, any>; fields: StudyField[]; describe: (s: Record<string, any>) => string };

/** Higher-timeframe periods offered (seconds). 'Session' = one box per trading session. */
/** Line colors offered for studies ('' = the theme's study color, so theme changes still apply). */
export const STUDY_COLORS: [string, string][] = [['', 'Theme default'], ['#29b6f6', 'Blue'], ['#ff8a3d', 'Orange'], ['#ffd200', 'Yellow'], ['#19e63a', 'Green'], ['#ff4fa3', 'Pink'], ['#b061ff', 'Purple'], ['#e0e0e0', 'Light gray']];
export const VWAP_PERIODS: [string, string][] = [['session', 'Session (resets at each session / RTH segment)'], ['anchored', 'Anchored (from a chosen time)'], ['seconds', 'Rolling — seconds'], ['minutes', 'Rolling — minutes'], ['orders', 'Rolling — aggressive orders']];
export const HTF_PERIODS: [string, string][] = [['900', '15 minutes'], ['1800', '30 minutes'], ['3600', '1 hour'], ['7200', '2 hours'], ['14400', '4 hours'], ['86400', 'Trading session (day)']];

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
    describe: s => { const b = [s.band1, s.band2, s.band3].filter((x: number) => x > 0); return 'VWAP ' + (s.mode === 'session' ? 'session' : s.mode === 'anchored' ? 'from ' + (s.anchor || '(no anchor set)') : 'rolling ' + s.value + ({ seconds: 's', minutes: 'm', orders: ' orders' } as Record<string, string>)[s.mode]) + (b.length ? ' ±' + b.join('/') + (s.envelope === 'percent' ? '%' : 'σ') : ''); } },
  deepdelta: { label: 'Deep Delta — classic or filtered size ranges (our implementation)', multiple: true,
    defaults: { mode: 'ranges', input: 'volume', r1On: true, r1Min: 1, r1Max: 5, r2On: true, r2Min: 5, r2Max: 20, r3On: true, r3Min: 20, r3Max: 0, r4On: false, r4Min: 0, r4Max: 0, upper: 0, lower: 0, marker: 0 },
    fields: [
      { key: 'mode', label: 'Mode', type: 'select', options: [['classic', 'Classic (all executions)'], ['ranges', 'Size ranges (up to four, each its own filter)']] },
      { key: 'input', label: 'Execution unit', type: 'select', options: [['volume', 'Volume (each print)'], ['aggregate', 'Aggregated orders (same time and side)'], ['trades', 'Trades (count of prints)']] },
      ...[1, 2, 3, 4].flatMap(k => [
        { key: 'r' + k + 'On', label: 'Range ' + k + ' on', type: 'toggle' as const },
        { key: 'r' + k + 'Min', label: 'Range ' + k + ' minimum size (≥, 0 = none)', type: 'number' as const, min: 0, max: 1e7, step: 1 },
        { key: 'r' + k + 'Max', label: 'Range ' + k + ' maximum size (<, 0 = none)', type: 'number' as const, min: 0, max: 1e7, step: 1 }]),
      { key: 'upper', label: 'Upper threshold line (0 = off)', type: 'number', min: 0, max: 1e9, step: 1 },
      { key: 'lower', label: 'Lower threshold line, drawn at −value (0 = off)', type: 'number', min: 0, max: 1e9, step: 1 },
      { key: 'marker', label: 'Marker threshold (0 = off)', type: 'number', min: 0, max: 1e9, step: 1 }],
    describe: s => 'Deep Delta ' + (s.mode === 'classic' ? 'classic' : deepDeltaRanges(s).map(r => r.min + (r.max ? '–' + r.max : '+')).join(', ') || 'no range on') + ' · ' + s.input },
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
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'IB ' + (s.session === 'eth' ? 'ETH' : 'RTH') + ' ' + s.minutes + 'm' + (s.extensions ? ' ext ×' + String(s.multiples ?? '').replace(/\s+/g, '') : '') },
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
  vprofiles: { label: 'Session volume profiles on the chart — sessions, chosen dates, typed ranges, visible bars or swing legs; each or composite; volume, bid, ask, bid/ask, delta, ratio or imbalances; levels (our implementation)', multiple: true,
    defaults: { layout: 'multiple', sessions: 5, variant: 'volume', scale: 'each', width: 0.6, rowTicks: 1, vaPercent: 70, pocVa: true, color: '', dates: '', ranges: '', combine: false, reversal: 20, placement: 'start',
      ratioCap: 4, imbRatio: 3, imbMin: 5, imbStack: 3, naked: false, nakedVa: false, touched: false, nodes: false, smooth: 2, minPct: 10 },
    fields: [{ key: 'layout', label: 'Layout', type: 'select', options: [['latest', 'Latest session'], ['multiple', 'Each of the last N sessions, at its own bars'], ['composite', 'Composite of the last N sessions'],
        ['dates', 'Chosen trading dates'], ['ranges', 'Typed time ranges'], ['visible', 'Visible bars'], ['swings', 'Swing legs (Zig Zag)']] },
      { key: 'sessions', label: 'N sessions / swing legs', type: 'number', min: 1, max: 50, step: 1 },
      { key: 'dates', label: 'Trading dates (YYYY-MM-DD, comma-separated; chosen dates layout)', type: 'text' },
      { key: 'ranges', label: 'Ranges in exchange time ("2026-10-06 08:30 → 2026-10-06 10:00", ";" between ranges)', type: 'text' },
      { key: 'combine', label: 'Combine the chosen dates / ranges into one profile', type: 'toggle' },
      { key: 'reversal', label: 'Swing reversal (ticks; swing legs layout)', type: 'number', min: 1, max: 100000, step: 1 },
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
      { key: 'naked', label: 'Naked POCs of complete profiles (until traded again after the profile)', type: 'toggle' },
      { key: 'nakedVa', label: 'Also naked value-area highs / lows', type: 'toggle' },
      { key: 'touched', label: 'Also show levels already traded again (up to the bar that reached them)', type: 'toggle' },
      { key: 'nodes', label: 'Volume nodes (peaks and valleys) of each profile', type: 'toggle' },
      { key: 'smooth', label: 'Node smoothing (± ticks, 0 = none)', type: 'number', min: 0, max: 20, step: 1 },
      { key: 'minPct', label: 'Node prominence (% of the highest smoothed volume)', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS }],
    describe: s => 'Session profiles · ' + ({ latest: 'latest', multiple: 'each of last ' + s.sessions, composite: 'composite of last ' + s.sessions, dates: (s.combine ? 'combined ' : '') + 'dates ' + (s.dates || '(none)'),
      ranges: (s.combine ? 'combined ' : '') + 'ranges', visible: 'visible bars', swings: 'last ' + s.sessions + ' swing legs (' + s.reversal + 't)' } as Record<string, string>)[s.layout] + ' · ' + ({ volume: 'volume', bid: 'bid', ask: 'ask', bidask: 'bid/ask', delta: 'delta', ratio: 'ratio', imbalance: 'imbalances' } as Record<string, string>)[s.variant]
      + (s.placement === 'column' ? ' · in the column' : '') + (s.naked ? ' · naked ' + (s.nakedVa ? 'POC/VA' : 'POC') : '') + (s.nodes ? ' · nodes' : '') },
  session: { label: 'Session levels', multiple: false, defaults: { prior: true, current: true },
    fields: [{ key: 'prior', label: 'Prior session high / low / close', type: 'toggle' }, { key: 'current', label: 'Current session open / high / low', type: 'toggle' }],
    describe: () => 'Session levels' },
  vpvisible: { label: 'Visible-range volume profile', multiple: false, defaults: { width: 0.22 },
    fields: [{ key: 'width', label: 'Width (share of the chart)', type: 'number', min: 0.05, max: 0.6, step: 0.01 }],
    describe: () => 'Visible VP' },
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
// Every study-library study (src/core/studylib.mjs; the same definitions Pattern Builder uses) as a chart study type 'lib:<id>'.
for (const [id, d] of Object.entries(STUDYLIB) as [string, any][]) {
  if (d.input === 'tape') continue; // tape-input studies have their own chart study (VWAP: 'vwapx', three envelopes)
  const defaults: Record<string, any> = { place: d.place, color: '' }, fields: StudyField[] = [];
  for (const [k, spec] of Object.entries(d.params) as [string, any][]) {
    if (Array.isArray(spec)) { defaults[k] = spec[2]; fields.push({ key: k, label: k, type: 'number', min: spec[0], max: spec[1], step: spec[3] === 'int' ? 1 : 0.01 }); }
    else { defaults[k] = spec.default; fields.push({ key: k, label: k, type: 'select', options: spec.options.map((o: string) => [o, o]) }); }
  }
  if (d.input === 'series') { defaults.src = d.defaultSrc || 'close'; fields.push({ key: 'src', label: d.priceOnly ? 'Input (prices only)' : 'Input', type: 'select', options: d.priceOnly ? CHART_SOURCES.filter(([k]) => (SOURCE_UNITS as any)[k] === 'level') : CHART_SOURCES }); }
  fields.push({ key: 'place', label: 'Show (a study of volume, counts or other non-price input is always in a lower pane)', type: 'select', options: [['overlay', 'On the price chart'], ['pane', 'In a lower pane']] }, { key: 'color', label: 'Color', type: 'select', options: STUDY_COLORS });
  STUDY_DEFS['lib:' + id] = { label: d.label, multiple: true, defaults, fields,
    describe: st => d.label + ' ' + Object.keys(d.params).map(k => st[k] ?? '').filter((v: any) => v !== '').join(' ') + (d.input === 'series' && st.src && st.src !== (d.defaultSrc || 'close') ? ' of ' + st.src : '') };
}
/** Unit of a library study's input series as configured ('level' for studies that use the bars). */
export function libInputUnit(type: string, settings: Record<string, any>): string {
  const d = (STUDYLIB as any)[type.slice(4)]; if (!d || d.input !== 'series') return 'level';
  return (SOURCE_UNITS as any)[settings.src || d.defaultSrc || 'close'] ?? 'none';
}
/** Where a library study is drawn: its setting, except that a study of a non-price input never goes on the price scale. */
export function libPlace(type: string, settings: Record<string, any>): 'overlay' | 'pane' {
  const place = settings.place ?? (STUDYLIB as any)[type.slice(4)]?.place;
  return place === 'overlay' && libInputUnit(type, settings) === 'level' ? 'overlay' : 'pane';
}
/**
 * Values as a pane shows them: prices and price differences (computed in ticks) × tick size; volume,
 * counts and unit-free outputs exactly as computed. Also each output's unit.
 */
export function libDisplayValues(type: string, settings: Record<string, any>, values: Record<string, (number | null)[]>, tickSize: number) {
  const id = type.slice(4), inUnit = libInputUnit(type, settings), out: Record<string, (number | null)[]> = {}, units: Record<string, string> = {};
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
  return { mode: s.mode === 'classic' ? 'classic' : 'ranges', input: ['volume', 'aggregate', 'trades'].includes(s.input) ? s.input : 'volume',
    ranges: [1, 2, 3, 4].map(k => ({ enabled: Boolean(s['r' + k + 'On']), min: Number(s['r' + k + 'Min']) || 0, max: Number(s['r' + k + 'Max']) || 0 })), threshold: Number(s.marker) || 0 } as const;
}
/** Lower panes for study-library instances shown in a pane: one per enabled instance ('study:<id>'), kept in order; others removed. */
export function syncStudyPanes<T extends { study: string; height: number }>(panes: T[], studies: StudyConfig[]): T[] {
  const want = studies.filter(st => st.enabled && ((st.type.startsWith('lib:') && libPlace(st.type, st.settings) === 'pane') || st.type === 'deepdelta')).map(st => 'study:' + st.id);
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
    if (f.type === 'number') {
      const blank = v == null || (typeof v === 'string' && v.trim() === '');
      const n = blank ? NaN : Number(v);
      // Blank or invalid: optional fields stay unset (fallback applies); others take the documented default.
      if (!Number.isFinite(n)) { if (!f.optional && f.key in def.defaults) out[f.key] = def.defaults[f.key]; continue; }
      let x = Math.min(f.max ?? Infinity, Math.max(f.min ?? -Infinity, n)); if (f.step === 1) x = Math.round(x);
      out[f.key] = x;
    } else if (f.type === 'toggle') out[f.key] = Boolean(v);
    else if (f.type === 'text') { const x = String(v ?? '').trim(); out[f.key] = f.key === 'anchor' ? (parseAnchor(x).error ? '' : x) : type === 'ib' && f.key === 'multiples' && !x ? def.defaults.multiples : x; }
    else if (f.type === 'select') out[f.key] = f.key === 'seconds' ? Number(v) : f.options?.some(([o]) => o === v) ? v : (def.defaults[f.key] ?? '');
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
export function studyFormProblems(type: string, values: Record<string, any>, exchange?: string): string[] {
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

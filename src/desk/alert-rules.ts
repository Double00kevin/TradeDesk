// Alert rules made from chart drawings and studies (F08.08; docs/STUDIES.md#alert-conditions): what the chart sends to the
// desk server and how a drawing's alert follows the drawing. Pure (no DOM) so the rules are unit-tested.
import type { Drawing, StudyConfig } from './chart/types';
import { shapeKind, DRAWING_CONDITIONS } from '../core/conditions.mjs';
import { STUDYLIB, studyDef } from '../core/studylib.mjs';
import { libIdOfType, studyTitle, OPTION_PANES } from './chart/study-defs';
import { provisionalOf } from '../core/rule-inputs.mjs';

/** Bar values a study alert may read (the server's time bars carry these). */
export const ALERT_SOURCES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume', 'delta', 'trades', 'orders'];

/** Whether a drawing can carry an alert, and its conditions ([value, label]). */
export function drawingConditions(d: Drawing): [string, string][] {
  const k = shapeKind(d.type) as 'line' | 'region' | 'time' | null;
  return k ? Object.entries((DRAWING_CONDITIONS as any)[k]) as [string, string][] : [];
}
/** The server params of a drawing alert (the drawing's geometry now, in µs and ticks). */
export function drawingAlertParams(d: Drawing, condition: string, rearmTicks: number) {
  return { shape: d.type, points: d.points.map(p => ({ time: p.time, tick: p.tick })), extend: !!d.extend, condition, rearmTicks, drawingId: d.id, label: (d.text?.trim() || ({ hline: 'Horizontal line', hray: 'Horizontal ray', trend: 'Trend line', ray: 'Ray', rect: 'Rectangle', channel: 'Channel', vline: 'Vertical line' } as Record<string, string>)[d.type] || d.type).slice(0, 80) };
}
type RuleLike = { id: string; market: string; kind: string; enabled: boolean; params: any; [k: string]: any };
/**
 * A drawing's alerts follow it (docs/STUDIES.md#alert-conditions): when the drawing moves or changes, its enabled alerts
 * on that market are saved again with the new geometry; when it is deleted they are turned off (kept, with a note), never
 * left watching a line that is no longer on the chart. Drawings of other instruments are not touched.
 */
export function drawingAlertUpdates(rules: RuleLike[], market: string, drawings: Drawing[], known: Set<string>): { update: RuleLike[]; disable: RuleLike[] } {
  const update: RuleLike[] = [], disable: RuleLike[] = [], byId = new Map(drawings.map(d => [d.id, d]));
  for (const r of rules) {
    if (r.kind !== 'drawing' || r.market !== market || !r.enabled || !r.params.drawingId) continue;
    const d = byId.get(r.params.drawingId);
    if (!d) { if (known.has(r.params.drawingId)) disable.push({ ...r, enabled: false, note: ((r.note || '') + ' (its drawing was deleted)').trim().slice(0, 200) }); continue; }
    const now = drawingAlertParams(d, r.params.condition, r.params.rearmTicks);
    if (JSON.stringify(now.points) !== JSON.stringify(r.params.points) || now.extend !== !!r.params.extend || now.shape !== r.params.shape) update.push({ ...r, params: { ...r.params, points: now.points, extend: now.extend, shape: now.shape } });
  }
  return { update, disable };
}
/**
 * A chart study instance as a study alert's study: the library id and its settings (chart-only keys dropped). Refused
 * (an error): studies outside the library, and studies whose input is another chart study (the server evaluates bar
 * values only). VWAP configurations use their first envelope.
 */
export function studyAlertStudy(st: StudyConfig): { study: string; p: Record<string, any>; outputs: [string, string][]; title: string } | { error: string } {
  const title = studyTitle(st);
  if (st.type === 'vwapx') {
    const s = st.settings;
    return { study: 'vwapx', p: { mode: s.mode || 'minutes', value: Math.max(1, Math.round(Number(s.value) || 30)), anchor: s.anchor || '', envelope: s.envelope === 'percent' ? 'percent' : 'sd', band: Number(s.band1) > 0 ? Number(s.band1) : 1 }, outputs: (STUDYLIB as any).vwapx.outputs, title };
  }
  const id = libIdOfType(st.type); if (!id) return { error: title + ' cannot carry an alert (library studies and VWAP configurations can)' };
  const def = studyDef(id) as any, p: Record<string, any> = {}; // library studies and TradeDesk's own studies (step 7b)
  if (!def) return { error: title + ' cannot carry an alert (library studies and VWAP configurations can)' };
  for (const k of Object.keys(def.params)) if (st.settings[k] !== undefined) p[k] = st.settings[k];
  if (def.input === 'series') {
    const src = String(st.settings.src || def.defaultSrc || 'close');
    if (src.startsWith('mbo:')) return { error: title + ' reads an MBO-derived input: a chart study alert can only use a bar value as the input (Pattern Builder rules take MBO inputs)' };
    if (!ALERT_SOURCES.includes(src)) return { error: title + ' reads another chart study: an alert can only use a bar value as the input' };
    if (src !== (def.defaultSrc || 'close')) p.src = src;
  }
  return { study: id, p, outputs: def.outputs, title };
}
/** Outputs of the option panes a study alert can read (server OPTION_ALERT_STUDIES; value comparisons only). */
export const OPTION_ALERT_OUTPUTS: Record<string, [string, string][]> = { 'opt:volume': [['callVolume', 'Call volume'], ['putVolume', 'Put volume']], 'opt:oi': [['callOi', 'Call open interest'], ['putOi', 'Put open interest']], 'opt:summary': [['summary', 'Net ÷ gross classic GEX']], 'opt:gex': [['gex', 'Net classic GEX ($ per 1 %)']] };
/** A chart's option lower pane as a study alert's study (step 7b), or null for panes that are not option panes or carry no alert (licensed). */
export function optionPaneAlertStudy(pane: string): { study: string; p: Record<string, any>; outputs: [string, string][]; title: string } | null {
  const outs = OPTION_ALERT_OUTPUTS[pane]; if (!outs) return null;
  return { study: pane, p: {}, outputs: outs, title: (OPTION_PANES as any)[pane]?.label || pane };
}
/** Whether a study output can be provisional (docs/PATTERN.md#confirmation): the alert dialog then offers "use provisional values". */
export function alertOutputProvisional(study: string, out: string) { return Boolean(provisionalOf(study, out)); }
/** Outputs that make an upper / lower band pair for inside / outside conditions. */
export function bandPair(outputs: [string, string][]): { upper: string; lower: string } | null {
  const keys = outputs.map(o => o[0]);
  return keys.includes('upper') && keys.includes('lower') ? { upper: 'upper', lower: 'lower' } : null;
}

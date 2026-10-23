// Alert rules made from chart drawings and studies (F08.08; docs/STUDIES.md#alert-conditions): what the chart sends to the
// desk server and how a drawing's alert follows the drawing. Pure (no DOM) so the rules are unit-tested.
import type { Drawing, StudyConfig } from './chart/types';
import { shapeKind, DRAWING_CONDITIONS } from '../core/conditions.mjs';
import { STUDYLIB, studyDef } from '../core/studylib.mjs';
import { libIdOfType, studyTitle, OPTION_PANES, mboSourcePart } from './chart/study-defs';
import { provisionalOf } from '../core/rule-inputs.mjs';
import { OWN_FLOW_STUDIES, isPriceUnit } from '../core/studylib.mjs';
import { unitOf } from '../core/pattern.mjs';
import { flowUnavailable, flowRefusal } from '../core/flow-inputs.mjs';
import { IB_OUTPUTS } from '../core/ib-rule.mjs';
import { readIbSettings, parseIbMultiples } from './ib';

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
export function studyAlertStudy(st: StudyConfig): { study: string; p: Record<string, any>; outputs: [string, string][]; title: string; input?: any } | { error: string } {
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
    if (src.startsWith('mbo:')) { // an MBO-derived input series (DEFINITIONS B3): the server reads the same Pattern Builder MBO part
      const part = mboSourcePart(src); if (!part) return { error: title + ' reads an unknown MBO-derived input ' + src };
      return { study: id, p, outputs: def.outputs, title, input: { mbo: part } };
    }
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

// ---- residuals batch (docs/DEFINITIONS.md#residuals-pattern2): every chart study either carries an alert or says why not ----

type AlertStudy = { study: string; p: Record<string, any>; outputs: [string, string][]; title: string; input?: any };
/** The study an alert reads for a chart study instance, as `input` (R4): { study, p, out, input? }, or an error. */
function inputOf(st: StudyConfig, studies: StudyConfig[], depth: number): { study: string; p: Record<string, any>; out: string; input?: any } | { error: string } {
  const src = String(st.settings?.src || ''), m = /^study:(.+)#(\w+)$/.exec(src);
  if (!m) return { error: 'no study input' };
  const ref = studies.find(x => x.id === m[1]);
  if (!ref) return { error: studyTitle(st) + ' reads another chart study that is not on this chart: an alert can only use a bar value or a study on this chart as the input' };
  if (depth > 3) return { error: studyTitle(st) + ' reads studies of studies more than three deep: an alert reads at most three' };
  const inner = chartStudyAlert(ref, studies, null, depth + 1);
  if ('error' in inner) return { error: studyTitle(st) + ' reads ' + studyTitle(ref) + ', which cannot be an alert input: ' + inner.error };
  if (inner.study.startsWith('opt:') || inner.study === 'ib:levels') return { error: studyTitle(st) + ' reads ' + studyTitle(ref) + ', which is not a library study' };
  if (!inner.outputs.some(o => o[0] === m[2])) return { error: studyTitle(ref) + ' has no output ' + m[2] };
  return { study: inner.study, p: inner.p, out: m[2], ...(inner.input ? { input: inner.input } : {}) };
}
/**
 * A chart study as a study alert's study, accepting or refusing each study cleanly (F08.08; R1, R3, R4): library and own
 * studies (studyAlertStudy), a study whose input is another study on this chart (`input`, up to three deep), the Initial
 * Balance study ('ib:levels': high, low, range, mid, extensions), and the 11a flow studies — their "newest only" outputs
 * left out with the reason, and the study refused with the chart's reason when this market lacks its data (`store`).
 */
export function chartStudyAlert(st: StudyConfig, studies: StudyConfig[] = [], store: any = null, depth = 1, sessionMode = 'eth'): AlertStudy | { error: string } {
  const title = studyTitle(st);
  if (st.type === 'dpoc') { // Dynamic POC (DEFINITIONS B4): the rule output resets at the trading session
    if (sessionMode && sessionMode !== 'eth') return { error: title + ': the alert\'s Dynamic POC resets at the trading session; this chart resets at ' + (sessionMode === 'rth' ? 'the RTH split' : 'a custom window') + ', so its values would differ (use a chart with the ETH session reset)' };
    const va = Math.min(95, Math.max(50, Math.round(Number(st.settings?.vaPercent) || 70)));
    return { study: 'dpoc', p: va !== 70 ? { va } : {}, outputs: [['poc', 'Dynamic POC'], ['vah', 'Value-area high'], ['val', 'Value-area low']], title };
  }
  if (st.type === 'ib') {
    const { settings } = readIbSettings(st.settings), mult = settings.extensions ? parseIbMultiples(settings.multiples).multiples[0] ?? 1 : 1;
    return { study: 'ib:levels', p: { session: settings.session, minutes: settings.minutes, ...(mult !== 1 ? { multiple: mult } : {}) }, outputs: Object.entries(IB_OUTPUTS).map(([k, v]) => [k, (v as any)[0]] as [string, string]), title };
  }
  const id = libIdOfType(st.type), def = id ? studyDef(id) as any : null;
  if (id && def && (OWN_FLOW_STUDIES as any)[id]) {
    const why = store ? flowUnavailable(store, id) : null; if (why) return { error: title + ': ' + why };
    const outputs = (def.outputs as [string, string][]).filter(([o]) => !flowRefusal(id, o));
    const p: Record<string, any> = {}; for (const k of Object.keys(def.params)) if (st.settings[k] !== undefined) p[k] = st.settings[k];
    return { study: id, p, outputs, title };
  }
  if (id && def && def.input === 'series' && /^study:/.test(String(st.settings?.src || ''))) {
    const input = inputOf(st, studies, depth); if ('error' in input) return input;
    const p: Record<string, any> = {}; for (const k of Object.keys(def.params)) if (st.settings[k] !== undefined) p[k] = st.settings[k];
    return { study: id, p, outputs: def.outputs, title, input };
  }
  return studyAlertStudy(st);
}
/** Whether a study alert's value is a price or a price distance (typed as a price in the dialog): the rule's unit of the study part. */
export function alertValueIsPrice(a: { study: string; p: Record<string, any>; input?: any }, out: string): boolean {
  if (a.study.startsWith('opt:')) return false;
  if (a.study === 'ib:levels') return true;
  const node = (x: any): any => x.mbo ? { k: 'mbo', f: x.mbo.f, p: x.mbo.p || {} } : ({ k: 'study', s: x.study, p: x.p || {}, out: x.out, ...(x.input ? { in: node(x.input) } : {}) });
  return isPriceUnit(unitOf({ ...node({ ...a, out }) }));
}

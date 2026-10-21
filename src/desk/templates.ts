// Chart templates, preset slots and keyboard shortcut sets (docs/CHART.md#workspace-objects, F19.03 / F19.04): pure rules for
// replace / merge / toggle, unknown-study placeholders, preset slot settings and shortcut conflicts. Stored in the versioned
// libraries (./library.ts); the chart panel applies them.
import type { ChartConfig, StudyConfig } from './chart/types';

/** Chart settings a template carries: everything but the drawings (they belong to instruments) and the manual price view. */
export function templateBody(c: ChartConfig): Partial<ChartConfig> {
  const { drawings, drawingsByMarket, scaleView, ...rest } = c; void drawings; void drawingsByMarket; void scaleView;
  return JSON.parse(JSON.stringify(rest));
}
/**
 * A template's studies as this build keeps them: a study type it does not know is a disabled placeholder (shown as "not
 * available in this version", saved back unchanged); a known one as it is.
 */
export function withPlaceholders(studies: any[], known: (type: string) => boolean): { studies: StudyConfig[]; unknown: string[] } {
  const unknown: string[] = [];
  const out = (Array.isArray(studies) ? studies : []).filter(s => s && typeof s.type === 'string' && typeof s.id === 'string').map(s => {
    if (known(s.type)) return s as StudyConfig;
    unknown.push(s.type); return { ...s, enabled: false, placeholder: true } as StudyConfig;
  });
  return { studies: out, unknown };
}
const sameStudy = (a: StudyConfig, b: StudyConfig) => a.type === b.type && JSON.stringify(a.settings) === JSON.stringify(b.settings);
/**
 * The chart patch for loading a template (docs/CHART.md#workspace-objects): `replace` — the template's settings replace the
 * chart's (drawings, instrument and link are not in a template, so they stay); `merge` — only studies (by type and settings),
 * panes and profile columns the chart lacks are added; everything else stays.
 */
export function templatePatch(current: ChartConfig, tpl: Partial<ChartConfig>, mode: 'replace' | 'merge', known: (type: string) => boolean): { patch: Partial<ChartConfig>; unknown: string[] } {
  const { studies, unknown } = withPlaceholders((tpl.studies as any[]) ?? [], known);
  if (mode === 'replace') { const { drawings, drawingsByMarket, scaleView, ...rest } = tpl as any; void drawings; void drawingsByMarket; void scaleView; return { patch: { ...rest, studies }, unknown }; }
  const add = studies.filter(s => !current.studies.some(c => sameStudy(c, s))).map(s => current.studies.some(c => c.id === s.id) ? { ...s, id: s.id + '-' + Math.random().toString(36).slice(2, 8) } : s);
  const panes = [...current.panes, ...(tpl.panes ?? []).filter(p => !current.panes.some(q => q.study === p.study))];
  const profiles = [...current.profiles, ...(tpl.profiles ?? []).filter(p => !current.profiles.some(q => q.column === p.column))];
  return { patch: { studies: [...current.studies, ...add], panes, profiles }, unknown };
}

// ---- preset slots (F19.04) -------------------------------------------------------------------------------------------
export const PRESET_SLOTS = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7'] as const;
export type PresetSlot = { template: string; mode: 'replace' | 'merge' | 'toggle'; label: string };
export function readPresetSlot(x: any): PresetSlot | null {
  if (!x || typeof x.template !== 'string' || !x.template) return null;
  return { template: x.template, mode: x.mode === 'merge' || x.mode === 'toggle' ? x.mode : 'replace', label: typeof x.label === 'string' && x.label.trim() ? x.label.trim().slice(0, 12) : x.template.slice(0, 12) };
}
/** The analysis settings a toggle preset remembers and restores (the template's keys, as the chart had them). */
export function rememberFor(current: ChartConfig, tpl: Partial<ChartConfig>): Partial<ChartConfig> {
  const out: any = {}; for (const k of Object.keys(tpl)) if (k !== 'drawings' && k !== 'drawingsByMarket' && k !== 'scaleView') out[k] = JSON.parse(JSON.stringify((current as any)[k] ?? null));
  return out;
}

// ---- keyboard shortcuts (F19.04) ----------------------------------------------------------------------------------------
export const SHORTCUT_ACTIONS: [string, string][] = [
  ['panLeft', 'Pan left'], ['panRight', 'Pan right'], ['pageLeft', 'Page left'], ['pageRight', 'Page right'], ['panUp', 'Pan prices up'], ['panDown', 'Pan prices down'],
  ['zoomIn', 'Zoom in'], ['zoomOut', 'Zoom out'], ['latest', 'Return to latest'], ['fitAll', 'Fit all bars'], ['autoScale', 'Auto scale'], ['follow', 'Follow latest on / off'],
  ['tool:hline', 'Tool: horizontal line'], ['tool:trend', 'Tool: trend line'], ['tool:rect', 'Tool: rectangle'], ['tool:fib', 'Tool: Fibonacci'], ['tool:measure', 'Tool: measure'], ['tool:zoom', 'Tool: zoom selection'],
  ...[1, 2, 3, 4, 5, 6, 7].map(n => ['preset:P' + n, 'Preset P' + n] as [string, string]), ['screenshot', 'Save screenshot'], ['copyImage', 'Copy image'],
];
const KNOWN = new Set(SHORTCUT_ACTIONS.map(a => a[0]));
/** Keys that stay with drawing editing and dialogs (docs/CHART.md#drawings): never assignable. */
export const RESERVED_KEYS = new Set(['Delete', 'Backspace', 'Escape', 'Ctrl+z', 'Ctrl+y', 'Tab', 'Enter']);
/** A saved shortcut set read safely: unknown actions and reserved keys are dropped and reported; a key used twice keeps the first. */
export function readShortcuts(x: any, defaults: Record<string, string>): { keymap: Record<string, string>; problems: string[] } {
  if (!x || typeof x !== 'object' || typeof x.keymap !== 'object' || !x.keymap) return { keymap: { ...defaults }, problems: [] };
  const keymap: Record<string, string> = {}, problems: string[] = [];
  for (const [k, a] of Object.entries(x.keymap)) {
    if (typeof a !== 'string' || !KNOWN.has(a)) { problems.push('shortcut ' + k + ': unknown action ' + String(a)); continue; }
    if (RESERVED_KEYS.has(k)) { problems.push('shortcut ' + k + ' is reserved'); continue; }
    keymap[k] = a;
  }
  return { keymap, problems };
}
/** Assign a key to an action (removing the action's other keys). Refused when another action uses the key, naming it. */
export function assignShortcut(keymap: Record<string, string>, action: string, key: string): { keymap: Record<string, string> } | { error: string } {
  if (!KNOWN.has(action)) return { error: 'unknown action ' + action };
  if (RESERVED_KEYS.has(key)) return { error: key + ' is reserved (drawing editing and dialogs)' };
  const user = keymap[key];
  if (user && user !== action) return { error: key + ' is already used by "' + (SHORTCUT_ACTIONS.find(a => a[0] === user)?.[1] ?? user) + '"' };
  const out = Object.fromEntries(Object.entries(keymap).filter(([, a]) => a !== action)); if (key) out[key] = action;
  return { keymap: out };
}

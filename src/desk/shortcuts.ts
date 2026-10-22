// Keyboard shortcuts for the non-chart panels — DOM, Time & Sales, order book (MBO), gamma and journal (F19.04;
// docs/DEFINITIONS.md#td-panel-shortcuts, the full list in docs/SHORTCUTS.md). Each panel kind has its own action list
// with default keys; a key works only while focus is inside that panel and not in a text field, list or check box. Keys
// are customisable per panel kind: one key per action, a key another action of the same panel uses is refused (naming
// it), and reserved keys (dialogs, workspace navigation) are never assignable. Saved in this browser's shortcut library
// (library.ts 'shortcuts', item 'panels'; the chart's set is the item 'default', docs/CHART.md). No shortcut sends an order.

import { h, dialog, toast } from './ui';
import { loadLibrary, putItem } from './library';

export type ShortcutPanel = 'dom' | 'tape' | 'mbo' | 'gamma' | 'journal';
/** [action, label, default key] per panel kind. Keys use the chart's names ("Ctrl+Alt+x", "ArrowUp", "?", " " = Space). */
export const PANEL_SHORTCUTS: Record<ShortcutPanel, { label: string; actions: [string, string, string][] }> = {
  dom: { label: 'DOM', actions: [
    ['center', 'Center on last price and follow', 'c'], ['resetTraded', 'Reset traded columns (data clock)', 'r'], ['up', 'Scroll up 3 rows (higher prices)', 'ArrowUp'], ['down', 'Scroll down 3 rows', 'ArrowDown'],
    ['pageUp', 'Scroll up one page', 'PageUp'], ['pageDown', 'Scroll down one page', 'PageDown'], ['source', 'Book source: Auto → MBP → MBO', 'b'],
    ['cvd', 'CVD strip on / off', 'v'], ['resetCvd', 'Reset the CVD strip (data clock)', 'x'], ['bookSpeed', 'Book Speed strip on / off', 'k'], ['spread', 'Spread strip on / off', 'p'], ['iceStop', 'Cumulative Iceberg / Stop strip on / off', 'i'],
    ['settings', 'Settings menu', 'o'], ['help', 'Shortcut list', '?']] },
  tape: { label: 'Time & Sales', actions: [
    ['pause', 'Pause / catch up', ' '], ['catchUp', 'Catch up (newest prints)', 'End'], ['older', 'Scroll back 3 rows (pauses)', 'ArrowDown'], ['newer', 'Scroll toward the newest 3 rows', 'ArrowUp'],
    ['group', 'Grouped orders / raw prints', 'g'], ['bigOnly', 'Big trades only on / off', 'b'], ['settings', 'Filters and columns', 'o'], ['help', 'Shortcut list', '?']] },
  mbo: { label: 'Order book (MBO)', actions: [['levels', 'Levels per side: 1 → 2 → 3 → 5', 'l'], ['evidence', 'Signals shown: all → native → inferred → unclassified', 'e'], ['refresh', 'Read the queues again now', 'r'], ['help', 'Shortcut list', '?']] },
  gamma: { label: 'Gamma', actions: [['view', 'Canvas view: profile → hedging → heatmap', 'v'], ['weight', 'Next profile weight', 'w'], ['split', 'Next profile split', 's'], ['expiry', 'Next expirations choice', 'x'], ['live', 'As-of: live / current', 'l'], ['help', 'Shortcut list', '?']] },
  journal: { label: 'Journal', actions: [['import', 'Import fills…', 'i'], ['export', 'Export everything (JSON)', 'e'], ['executions', 'Executions on charts on / off', 'x'], ['method', 'Matching: FIFO / average cost', 'm'], ['settings', 'Instruments, FX & marks…', 'o'], ['help', 'Shortcut list', '?']] },
};
export const PANEL_KINDS_WITH_SHORTCUTS = Object.keys(PANEL_SHORTCUTS) as ShortcutPanel[];
/** Keys that stay with dialogs, editing and workspace navigation (Ctrl+F6 moves between panels): never assignable. */
export const RESERVED_PANEL_KEYS = new Set(['Tab', 'Escape', 'Enter', 'Delete', 'Backspace', 'Ctrl+z', 'Ctrl+y', 'Ctrl+F6', 'Ctrl+Shift+F6', 'Ctrl+c', 'Ctrl+v', 'Ctrl+x', 'Ctrl+a']);

/** A key event as a shortcut name: modifiers then the key ("Ctrl+Shift+F6", "Alt+1", "f") — the chart's keyCombo rule. */
export function keyCombo(e: { key: string; ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean }) {
  const k = e.key.length === 1 ? e.key.toLowerCase() === e.key.toUpperCase() ? e.key : e.key.toLowerCase() : e.key;
  return (e.ctrlKey || e.metaKey ? 'Ctrl+' : '') + (e.altKey ? 'Alt+' : '') + (e.shiftKey && e.key.length > 1 ? 'Shift+' : '') + k;
}
/** A key name for people: " " → "Space", "ArrowUp" → "↑". */
export const keyLabel = (k: string) => k === ' ' ? 'Space' : k.replace('ArrowUp', '↑').replace('ArrowDown', '↓').replace('ArrowLeft', '←').replace('ArrowRight', '→');

export function defaultPanelKeymap(kind: ShortcutPanel): Record<string, string> { return Object.fromEntries(PANEL_SHORTCUTS[kind].actions.map(([a, , k]) => [k, a])); }
const known = (kind: ShortcutPanel) => new Set(PANEL_SHORTCUTS[kind].actions.map(a => a[0]));
const labelOf = (kind: ShortcutPanel, action: string) => PANEL_SHORTCUTS[kind].actions.find(a => a[0] === action)?.[1] ?? action;

/** A saved panel set read safely: { keymap, problems } — unknown actions and reserved keys are dropped and reported; none saved → defaults. */
export function readPanelShortcuts(body: any, kind: ShortcutPanel): { keymap: Record<string, string>; problems: string[] } {
  const x = body && typeof body === 'object' ? body[kind] : null;
  if (!x || typeof x !== 'object' || !x.keymap || typeof x.keymap !== 'object') return { keymap: defaultPanelKeymap(kind), problems: [] };
  const keymap: Record<string, string> = {}, problems: string[] = [], ok = known(kind), used = new Set<string>();
  for (const [k, a] of Object.entries(x.keymap)) {
    if (typeof a !== 'string' || !ok.has(a)) { problems.push(PANEL_SHORTCUTS[kind].label + ' shortcut ' + keyLabel(k) + ': unknown action ' + String(a)); continue; }
    if (RESERVED_PANEL_KEYS.has(k)) { problems.push(PANEL_SHORTCUTS[kind].label + ' shortcut ' + keyLabel(k) + ' is reserved'); continue; }
    if (used.has(a)) continue; // one key per action: the first kept
    keymap[k] = a; used.add(a);
  }
  return { keymap, problems };
}
/** Assign a key to an action of one panel kind (its other key removed; '' = no key). Refused for a reserved key or one another action uses. */
export function assignPanelShortcut(kind: ShortcutPanel, keymap: Record<string, string>, action: string, key: string): { keymap: Record<string, string> } | { error: string } {
  if (!known(kind).has(action)) return { error: 'unknown action ' + action };
  if (key && RESERVED_PANEL_KEYS.has(key)) return { error: keyLabel(key) + ' is reserved (dialogs, editing, moving between panels)' };
  const user = keymap[key];
  if (key && user && user !== action) return { error: keyLabel(key) + ' is already used by "' + labelOf(kind, user) + '"' };
  const out = Object.fromEntries(Object.entries(keymap).filter(([, a]) => a !== action)); if (key) out[key] = action;
  return { keymap: out };
}

let cache: { body: any } | null = null;
/** The current keymap of a panel kind (saved set, else defaults). */
export function panelKeymap(kind: ShortcutPanel) { if (!cache) cache = { body: loadLibrary('shortcuts').lib.items.panels?.body ?? null }; return readPanelShortcuts(cache.body, kind); }
/** Save one panel kind's keymap (the other kinds' saved sets are kept). */
export function savePanelKeymap(kind: ShortcutPanel, keymap: Record<string, string>) {
  const body = { ...(loadLibrary('shortcuts').lib.items.panels?.body ?? {}), [kind]: { keymap } }; putItem('shortcuts', 'panels', body); cache = { body };
}
/** Forget the cached set so the next key reads the saved one (no argument / null), or use `body` as the saved set (tests). */
export function resetShortcutCache(body: any = null) { cache = body == null ? null : { body }; }

/** Every panel's shortcuts as rows (the shortcut list; docs/SHORTCUTS.md is the same table for the defaults). */
export function shortcutRows(kinds: ShortcutPanel[] = PANEL_KINDS_WITH_SHORTCUTS) {
  const rows: { panel: string; kind: ShortcutPanel; action: string; label: string; key: string }[] = [];
  for (const kind of kinds) { const km = panelKeymap(kind).keymap, byAction = new Map(Object.entries(km).map(([k, a]) => [a, k]));
    for (const [action, label] of PANEL_SHORTCUTS[kind].actions) rows.push({ panel: PANEL_SHORTCUTS[kind].label, kind, action, label, key: byAction.has(action) ? keyLabel(byAction.get(action)!) : '' }); }
  return rows;
}

const typing = (el: any) => { const tag = String(el?.tagName || '').toUpperCase(); return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable === true; };
/**
 * Make a panel answer its shortcuts: keydown inside `root` (not in a text field, list or check box, not already handled)
 * runs the handler of the key's action. 'help' opens the shortcut list unless the panel gives its own. Returns a detach
 * function. The root becomes focusable (a click on the panel focuses it) when it was not.
 */
export function attachShortcuts(kind: ShortcutPanel, root: HTMLElement, handlers: Record<string, () => void>, doc: Document) {
  if (!(root.tabIndex >= 0)) root.tabIndex = -1; // focusable by a click, not in the Tab order
  root.setAttribute('data-shortcuts', kind);
  const onKey = (e: KeyboardEvent) => {
    if (e.defaultPrevented || typing(e.target)) return;
    const action = panelKeymap(kind).keymap[keyCombo(e)]; if (!action) return;
    const fn = handlers[action] ?? (action === 'help' ? () => void showShortcutList(kind, doc) : null); if (!fn) return;
    e.preventDefault(); e.stopPropagation?.(); fn();
  };
  root.addEventListener('keydown', onKey as any);
  return () => root.removeEventListener('keydown', onKey as any);
}
/** Select the next option of a <select> (wrapping) and announce the change, as a pick by hand would. */
export function cycleValue(sel: HTMLSelectElement) {
  const opts = [...(sel.options as any)] as HTMLOptionElement[]; if (!opts.length) return;
  const i = opts.findIndex(o => o.value === sel.value); sel.value = opts[(i + 1) % opts.length].value;
  sel.dispatchEvent(typeof Event === 'function' ? new Event('change') : ({ type: 'change' } as any));
}

/** The shortcut list (every non-chart panel; the current one first) with "Change keys…" for the current panel. */
export async function showShortcutList(kind: ShortcutPanel, doc: Document) {
  const order = [kind, ...PANEL_KINDS_WITH_SHORTCUTS.filter(k => k !== kind)], rows = shortcutRows(order);
  const table = h('table', { class: 'grid shortcut-list', doc }, h('tr', { doc }, h('th', { doc }, 'Panel'), h('th', { doc }, 'Action'), h('th', { doc }, 'Key')),
    ...rows.map(r => h('tr', { doc, class: r.kind === kind ? 'current' : '' }, h('td', { doc }, r.panel), h('td', { doc }, r.label), h('td', { doc }, r.key || '—'))));
  const body = h('div', { doc }, h('p', { class: 'form-hint', doc }, 'Keys work while the panel has focus (click it) and not while typing in a field. Chart keys are in the chart\'s Templates → Keyboard shortcuts. No key sends an order.'), table);
  const r = await dialog('Keyboard shortcuts', body, [{ id: 'edit', label: 'Change ' + PANEL_SHORTCUTS[kind].label + ' keys…', kind: 'outline' }, { id: 'close', label: 'Close', kind: 'primary' }], doc);
  if (r === 'edit') await editPanelShortcuts(kind, doc);
}
/** Change one panel kind's keys: press a key in a field (Backspace clears); a conflict or reserved key refuses the save, naming it. */
export async function editPanelShortcuts(kind: ShortcutPanel, doc: Document) {
  const current = panelKeymap(kind).keymap, inputs = new Map<string, HTMLInputElement>();
  const rows = PANEL_SHORTCUTS[kind].actions.map(([action, label]) => {
    const key = Object.entries(current).find(([, a]) => a === action)?.[0] ?? '';
    const input = h('input', { type: 'text', value: keyLabel(key), placeholder: 'press a key', doc }) as HTMLInputElement; (input as any).dataset.key = key;
    input.addEventListener('keydown', (e: KeyboardEvent) => { e.preventDefault(); e.stopPropagation?.(); const k = e.key === 'Backspace' && !e.ctrlKey ? '' : keyCombo(e); (input as any).dataset.key = k; input.value = keyLabel(k); });
    inputs.set(action, input); return h('div', { class: 'form-row', doc }, h('span', { doc }, label), input);
  });
  const r = await dialog(PANEL_SHORTCUTS[kind].label + ' keyboard shortcuts', h('div', { class: 'study-list', doc }, ...rows), [{ id: 'reset', label: 'Defaults', kind: 'warn' }, { id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc);
  if (r === 'reset') { savePanelKeymap(kind, defaultPanelKeymap(kind)); toast('Default keys restored', 'info', doc); return; }
  if (r !== 'save') return;
  let keymap: Record<string, string> = {};
  for (const [action, input] of inputs) { const k = (input as any).dataset.key || ''; if (!k) continue; const a = assignPanelShortcut(kind, keymap, action, k); if ('error' in a) { toast(a.error + ' — not saved', 'warn', doc); return; } keymap = a.keymap; }
  savePanelKeymap(kind, keymap); toast('Shortcuts saved', 'info', doc);
}

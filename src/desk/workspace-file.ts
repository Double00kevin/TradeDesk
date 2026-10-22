// The desk's workspace file: its format version, how older files are read, and what is kept of them (docs/WORKSPACE.md#file).
//
// A workspace (the local autosave and each named workspace on the desk server) is one JSON object. Version 3 is version 2
// (Dockview layout + each panel's saved settings by panel id) plus: a format name, the save time, each panel's type by id
// (`kinds`), the version it was migrated from and the runtime tools' records. Version-2 readers (an earlier desk build) still
// read a version-3 file: `layout`, `states` and `name` keep their version-2 meaning.
//
// Reading never changes the input: a migrated workspace is a new object, and the caller keeps the original (the local v2
// autosave key is not overwritten; a named v2 workspace saved again first keeps its original under "<name>.v2-original").
// A file from a newer desk (version > 3) or one without a layout is refused, never "repaired". Panel types this desk does not
// have stay in the layout with their settings (the workspace shows a placeholder; saving keeps them unchanged).
// The chart/indicator/drawing libraries (library.ts) are a separate store with their own versions; nothing here touches them.

export const WORKSPACE_FORMAT = 'tradedesk.desk-workspace';
export const WORKSPACE_VERSION = 3;
/** Local autosave keys: v3 is written; v2 (the pre-v3 key) is read once when there is no v3 autosave yet and never written. */
export const LOCAL_KEY = 'tradedesk.desk.workspace.v3', LOCAL_KEY_V2 = 'tradedesk.desk.workspace.v2';
export const ORIGINALS_KEY = 'tradedesk.desk.workspace-originals.v1', ORIGINALS_MAX = 20;

export type WorkspaceFile = {
  format: typeof WORKSPACE_FORMAT; version: 3; name: string; savedAt: string | null;
  layout: any; states: Record<string, any>; kinds: Record<string, string>;
  migratedFrom?: { version: number | null; at: string };
};
export type ReadResult =
  | { ok: true; file: WorkspaceFile; from: number | null; migrated: boolean; notes: string[]; unknownKinds: string[] }
  | { ok: false; reason: string };

/** Panel ids and their types in a Dockview layout (grid, floating and pop-out panels all live in layout.panels). */
export function layoutPanels(layout: any): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [id, p] of Object.entries<any>(layout?.panels || {})) out[id] = String(p?.params?.kind || p?.contentComponent || '');
  return out;
}

/**
 * Read a workspace object of any version this desk knows. knownKinds: the panel types this desk can show (unknown ones are
 * reported, kept and shown as placeholders). `now` is the migration time (ISO; injectable for tests).
 */
export function readWorkspace(raw: any, knownKinds: string[], now = new Date().toISOString()): ReadResult {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, reason: 'not a workspace (no object)' };
  const v = raw.version;
  if (v != null && (typeof v !== 'number' || !Number.isInteger(v))) return { ok: false, reason: 'unreadable version ' + JSON.stringify(v) };
  if (typeof v === 'number' && v > WORKSPACE_VERSION) return { ok: false, reason: 'saved by a newer desk (version ' + v + '; this desk reads up to ' + WORKSPACE_VERSION + '); left unchanged' };
  if (typeof v === 'number' && v < 2) return { ok: false, reason: 'version ' + v + ' is the earlier proof workspace, not a desk workspace' };
  if (raw.format != null && raw.format !== WORKSPACE_FORMAT) return { ok: false, reason: 'another file format (' + String(raw.format) + ')' };
  const layout = raw.layout;
  if (!layout || typeof layout !== 'object' || !layout.grid) return { ok: false, reason: 'no layout in the file' };
  const notes: string[] = [];
  const panels = layoutPanels(layout), ids = Object.keys(panels);
  const savedStates = raw.states && typeof raw.states === 'object' && !Array.isArray(raw.states) ? raw.states : {};
  // Settings of every panel in the layout. A panel without saved settings uses the settings it was created with (its layout
  // params); settings of an id not in the layout are dropped from the working copy (the original keeps them).
  const states: Record<string, any> = {};
  for (const id of ids) {
    if (id in savedStates) states[id] = clone(savedStates[id]);
    else { states[id] = clone(layout.panels[id]?.params?.state ?? {}); notes.push('panel ' + id + ' had no saved settings; its creation settings are used'); }
  }
  const orphans = Object.keys(savedStates).filter(id => !(id in panels));
  if (orphans.length) notes.push(orphans.length + ' saved panel setting(s) without a panel in the layout are not used (kept in the original): ' + orphans.join(', '));
  const kinds: Record<string, string> = {};
  for (const id of ids) {
    const fromFile = raw.kinds && typeof raw.kinds[id] === 'string' ? raw.kinds[id] : '';
    kinds[id] = panels[id] || fromFile;
    if (fromFile && panels[id] && fromFile !== panels[id]) notes.push('panel ' + id + ': the layout says ' + panels[id] + ', the file says ' + fromFile + '; the layout is used');
  }
  const unknownKinds = [...new Set(ids.map(id => kinds[id]).filter(k => !knownKinds.includes(k)))];
  for (const k of unknownKinds) notes.push('panel type "' + (k || '(none)') + '" is not available in this desk; its panels keep their settings and show a placeholder');
  const migrated = v !== WORKSPACE_VERSION;
  if (migrated) notes.unshift('read as version ' + (v ?? 'unversioned (2)') + '; upgraded to version 3 in memory, the original is kept');
  const file: WorkspaceFile = {
    format: WORKSPACE_FORMAT, version: 3, name: typeof raw.name === 'string' && raw.name ? raw.name : 'Workspace',
    savedAt: typeof raw.savedAt === 'string' ? raw.savedAt : null, layout: clone(layout), states, kinds,
    ...(migrated ? { migratedFrom: { version: v ?? null, at: now } } : raw.migratedFrom ? { migratedFrom: clone(raw.migratedFrom) } : {}),
  };
  return { ok: true, file, from: v ?? null, migrated, notes, unknownKinds };
}

/** The object written for the current workspace (version 3). */
export function workspaceFile(name: string, layout: any, states: Record<string, any>, kinds: Record<string, string>, migratedFrom?: WorkspaceFile['migratedFrom'], now = new Date().toISOString()): WorkspaceFile {
  return { format: WORKSPACE_FORMAT, version: 3, name, savedAt: now, layout, states, kinds, ...(migratedFrom ? { migratedFrom } : {}) };
}

export type Original = { key: string; version: number | null; keptAt: string; data: any };
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };
/** Originals kept in this browser (the local v2 autosave and named workspaces read as v2), newest last. */
export function originals(storage: Store): Original[] {
  try { const x = JSON.parse(storage.getItem(ORIGINALS_KEY) || 'null'); return Array.isArray(x?.entries) ? x.entries : []; } catch { return []; }
}
/**
 * Keep the original of a migrated workspace once per key ("local" or "named:<name>"): an existing entry for the key is never
 * replaced (the first original is the one that matters). At most ORIGINALS_MAX entries: the oldest is dropped beyond that.
 * Returns whether it was kept now.
 */
export function keepOriginal(storage: Store, key: string, raw: any, now = new Date().toISOString()): boolean {
  const list = originals(storage);
  if (list.some(o => o.key === key)) return false;
  list.push({ key, version: typeof raw?.version === 'number' ? raw.version : null, keptAt: now, data: clone(raw) });
  while (list.length > ORIGINALS_MAX) list.shift();
  try { storage.setItem(ORIGINALS_KEY, JSON.stringify({ version: 1, entries: list })); return true; } catch { return false; }
}
/** The server name an original of named workspace `name` is saved under (names: letters, digits, space, _ . -, max 48). */
export function originalName(name: string) { const suffix = '.v2-original'; return name.slice(0, 48 - suffix.length) + suffix; }

function clone<T>(x: T): T { return x === undefined ? x : JSON.parse(JSON.stringify(x)); }

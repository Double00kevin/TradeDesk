// Versioned libraries of saved desk objects (docs/CHART.md#workspace-objects, F19.03): chart templates, indicator
// configurations, drawing styles, preset slots and shortcut sets. Each is stored as { format, version, items } in this
// browser's storage. An older version is migrated and keeps each item's original; an unreadable library is kept under a
// backup key and reported, never overwritten silently.

export type LibraryKind = 'templates' | 'indicators' | 'drawingStyles' | 'presets' | 'shortcuts';
export type LibItem<T = any> = { body: T; saved: string | null; original?: any };
export type Library<T = any> = { format: string; version: number; items: Record<string, LibItem<T>> };

export const LIBRARY_VERSION = 1;
const KEY = (k: LibraryKind) => 'tradedesk.desk.library.' + k;
/** Storage written before libraries were versioned (read once, migrated, left in place untouched). */
const LEGACY: Partial<Record<LibraryKind, string>> = { templates: 'tradedesk.desk.templates.v1' };

type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void };
const store = (): Store | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

/** Read a library: { lib, problems }. A missing library is empty; version 0 (legacy, a plain name → body record) is migrated. */
export function loadLibrary<T = any>(kind: LibraryKind, s: Store | null = store()): { lib: Library<T>; problems: string[] } {
  const empty: Library<T> = { format: 'tradedesk.' + kind, version: LIBRARY_VERSION, items: {} }, problems: string[] = [];
  if (!s) return { lib: empty, problems: ['browser storage is not available: nothing is kept'] };
  let text: string | null = null; try { text = s.getItem(KEY(kind)); } catch { /* unavailable */ }
  if (text == null) {
    const legacyKey = LEGACY[kind]; let old: string | null = null; try { old = legacyKey ? s.getItem(legacyKey) : null; } catch { /* unavailable */ }
    if (old == null) return { lib: empty, problems };
    const r = migrate<T>(kind, old, 0);
    if ('error' in r) { backup(s, legacyKey!, old); return { lib: empty, problems: [kind + ': the older saved library could not be read (' + r.error + '); kept as a backup'] }; }
    return { lib: r, problems };
  }
  let j: any; try { j = JSON.parse(text); } catch { backup(s, KEY(kind), text); return { lib: empty, problems: [kind + ': the saved library could not be read; it was kept as a backup and an empty one started'] }; }
  if (!j || j.format !== 'tradedesk.' + kind || !Number.isInteger(j.version) || typeof j.items !== 'object' || !j.items) { backup(s, KEY(kind), text); return { lib: empty, problems: [kind + ': the saved library has an unknown shape; kept as a backup'] }; }
  if (j.version > LIBRARY_VERSION) return { lib: empty, problems: [kind + ': saved by a newer desk (version ' + j.version + '); left unchanged and not used'] };
  if (j.version < LIBRARY_VERSION) { const r = migrate<T>(kind, JSON.stringify(j.items), j.version); return 'error' in r ? { lib: empty, problems: [kind + ': ' + r.error] } : { lib: r, problems }; }
  return { lib: j, problems };
}
/** Migrate an older library's items to the current version; each keeps its original record. */
function migrate<T>(kind: LibraryKind, text: string, from: number): Library<T> | { error: string } {
  let j: any; try { j = JSON.parse(text); } catch { return { error: 'not JSON' }; }
  if (!j || typeof j !== 'object' || Array.isArray(j)) return { error: 'not a name → item record' };
  const items: Record<string, LibItem<T>> = {};
  for (const [name, body] of Object.entries(j)) items[name] = from === 0 ? { body: body as T, saved: null, original: body } : { ...(body as any), original: (body as any).original ?? body };
  return { format: 'tradedesk.' + kind, version: LIBRARY_VERSION, items };
}
function backup(s: Store, key: string, text: string) { try { s.setItem(key + '.unreadable-' + Date.now(), text); } catch { /* full or unavailable */ } }
/** Save a library (its current version). false when storage refused it. */
export function saveLibrary(kind: LibraryKind, lib: Library, s: Store | null = store()): boolean {
  if (!s) return false;
  try { s.setItem(KEY(kind), JSON.stringify({ format: 'tradedesk.' + kind, version: LIBRARY_VERSION, items: lib.items })); return true; } catch { return false; }
}
/** Put one item (replacing one of the same name) and save; returns the library. */
export function putItem<T>(kind: LibraryKind, name: string, body: T, s: Store | null = store(), now = Date.now()) {
  const { lib } = loadLibrary<T>(kind, s); lib.items[name] = { body, saved: new Date(now).toISOString() }; saveLibrary(kind, lib, s); return lib;
}
export function removeItem(kind: LibraryKind, name: string, s: Store | null = store()) { const { lib } = loadLibrary(kind, s); delete lib.items[name]; saveLibrary(kind, lib, s); return lib; }

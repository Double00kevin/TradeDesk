// The hub's copy of the desk state a browser keeps (docs/DEFINITIONS.md#desk-backup, P1 "Browser mirror"): the main desk
// window sends its `tradedesk.` localStorage keys (layout with every chart's drawings, libraries, themes, preps, corporate
// actions); they are kept in runtime/desk/browser-state.json so a backup holds them. After a restore
// (scripts/desk/backup.mjs writes desk/browser-restore.json) the hub announces the restore id; until a window that applied it
// saves, saves from other windows are refused so a stale window cannot overwrite the restored state.

import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';

export const BROWSER_STATE_VERSION = 1, BROWSER_STATE_MAX = 8 * 1024 * 1024;
const ID = /^[0-9a-f-]{36}$/;

/** Validated key map (string → string, every key `tradedesk.`), or throws. */
export function checkKeys(keys) {
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) throw Error('browser state: keys must be an object');
  let size = 0;
  for (const [k, v] of Object.entries(keys)) {
    if (!k.startsWith('tradedesk.') || typeof v !== 'string') throw Error('browser state: only tradedesk. keys with text values');
    size += k.length + v.length;
  }
  if (size > BROWSER_STATE_MAX) throw Error('browser state too large (' + Math.round(size / 1048576) + ' MB; at most 8 MB)');
  return keys;
}

export class BrowserState {
  constructor(runtime) { this.dir = join(runtime, 'desk'); this.path = join(this.dir, 'browser-state.json'); this.markerPath = join(this.dir, 'browser-restore.json'); this.pending = null; }
  /** Read the restore marker (start-up). A marker already applied is not pending. */
  async load() {
    try { const m = JSON.parse(await readFile(this.markerPath, 'utf8')); this.pending = m && ID.test(m.id) && !m.appliedAt ? { id: m.id, at: m.at } : null; } catch { this.pending = null; }
    return this.pending;
  }
  async write(path, value) { await mkdir(this.dir, { recursive: true }); const temp = path + '.' + randomUUID() + '.tmp'; await writeFile(temp, JSON.stringify(value)); await rename(temp, path); }
  /** The kept browser state ({ version, savedAt, keys }) or null. */
  async get() { try { return JSON.parse(await readFile(this.path, 'utf8')); } catch { return null; } }
  /**
   * Save a window's keys. `applied`: the restore id that window applied (null when none). While a restore is pending only a
   * window that applied it may save (the save also marks the restore applied). Returns { ok, restorePending? }.
   */
  async save(keys, { applied = null, now = Date.now() } = {}) {
    checkKeys(keys);
    if (this.pending && applied !== this.pending.id) return { ok: false, restorePending: this.pending.id };
    await this.write(this.path, { version: BROWSER_STATE_VERSION, savedAt: new Date(now).toISOString(), keys });
    if (this.pending) {
      const marker = JSON.parse(await readFile(this.markerPath, 'utf8').catch(() => '{}'));
      await this.write(this.markerPath, { ...marker, appliedAt: new Date(now).toISOString() }); this.pending = null;
    }
    return { ok: true };
  }
  /** Keep a window's own keys before it applies a restore (desk/browser-state.pre-restore-<id>.json; never overwritten). */
  async keepBeforeRestore(id, keys) {
    if (!ID.test(String(id))) throw Error('browser state: bad restore id');
    checkKeys(keys); await mkdir(this.dir, { recursive: true });
    try { await writeFile(join(this.dir, 'browser-state.pre-restore-' + id + '.json'), JSON.stringify({ version: BROWSER_STATE_VERSION, savedAt: new Date().toISOString(), keys }), { flag: 'wx' }); }
    catch (e) { if (e.code !== 'EEXIST') throw e; }
    return { ok: true };
  }
}

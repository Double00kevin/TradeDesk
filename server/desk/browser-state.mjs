// The hub's copy of the desk state a browser keeps (docs/DEFINITIONS.md#desk-backup, P1 "Browser mirror"): the main desk
// window sends its `tradedesk.` localStorage keys (layout with every chart's drawings, libraries, themes, preps, corporate
// actions); they are kept in runtime/desk/browser-state.json so a backup holds them. After a restore
// (scripts/desk/backup.mjs writes desk/browser-restore.json) the hub announces the restore id; until a window that applied it
// saves, saves from other windows are refused so a stale window cannot overwrite the restored state.

import { readFile, writeFile, rename, mkdir, unlink, readdir, stat } from 'node:fs/promises';
import { join, basename } from 'node:path';
import { randomUUID } from 'node:crypto';

export const BROWSER_STATE_VERSION = 1, BROWSER_STATE_MAX = 8 * 1024 * 1024;
/** A leftover temporary file younger than this is left alone by the sweep: it could belong to a write still running. */
export const TEMP_SWEEP_AGE_MS = 60 * 60 * 1000;
const ID = /^[0-9a-f-]{36}$/;
/** The temporary names write() uses: browser-state.json.<uuid>.tmp (and nothing else). */
const TEMP_NAME = /^browser-state\.json\.[^\\/]+\.tmp$/;
/** Windows refuses to replace a file another program holds open (a backup copy, a virus scan): one more try after a pause. */
const RETRY_CODES = new Set(['EPERM', 'EBUSY', 'EACCES']), RETRY_AFTER_MS = 100;
const sleep = ms => new Promise(r => setTimeout(r, ms));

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
  constructor(runtime, { log = console.log } = {}) {
    this.dir = join(runtime, 'desk'); this.path = join(this.dir, 'browser-state.json'); this.markerPath = join(this.dir, 'browser-restore.json'); this.pending = null;
    this.log = log; this.writes = Promise.resolve(); this.queued = new Map(); this.failures = 0; this.failLogAt = 0; this.failSkipped = 0;
  }
  /** Read the restore marker (start-up). A marker already applied is not pending. */
  async load() {
    try { const m = JSON.parse(await readFile(this.markerPath, 'utf8')); this.pending = m && ID.test(m.id) && !m.appliedAt ? { id: m.id, at: m.at } : null; } catch { this.pending = null; }
    return this.pending;
  }
  /**
   * Write `value` to `path` through a temporary file next to it, the same way the hub writes settings.json
   * (DeskService.saveSettings): writes run one at a time, and a write asked for while an earlier one is still waiting its
   * turn replaces that one's value instead of adding a file write (the last value wins, so a burst of saves is one write).
   * A failed write (the rename refused while another program holds the file, the disk full, …) removes its own temporary
   * file before it rejects; nothing is left behind. Until November 2, 2026 the failure left the temporary file (2,859 of
   * them on the live desk, 168 MB) and nothing was logged; sweep() removes those at start-up.
   */
  write(path, value) {
    const waiting = this.queued.get(path);
    if (waiting) { waiting.value = value; return waiting.promise; }
    const entry = { value, promise: null };
    entry.promise = this.writes.then(() => { this.queued.delete(path); return this.writeNow(path, entry.value); });
    this.writes = entry.promise.catch(() => {}); // the chain goes on after a failure; the failure reaches the caller through entry.promise
    this.queued.set(path, entry);
    return entry.promise;
  }
  async writeNow(path, value) {
    const temp = path + '.' + randomUUID() + '.tmp', text = JSON.stringify(value);
    let folder = false; // true once the folder exists: from there a temporary file may exist
    try {
      await mkdir(this.dir, { recursive: true }); // inside the try so a folder failure is counted and logged too
      folder = true;
      await writeFile(temp, text);
      try { await rename(temp, path); }
      catch (e) { if (!RETRY_CODES.has(e.code)) throw e; await sleep(RETRY_AFTER_MS); await rename(temp, path); }
    } catch (e) {
      // null: no temporary file was created (the folder failed, or writeFile failed before creating it — ENOENT; the error code for a
      // missing folder differs by platform, so the folder step is tracked, not inferred from the unlink error)
      const removed = !folder ? null : await unlink(temp).then(() => true, err => err.code === 'ENOENT' ? null : false);
      this.noteFailure(path, e, removed);
      throw e;
    }
  }
  /** One log line per failure, at most one a minute (the mirror retries every 30 s; a locked file would otherwise fill the log). */
  noteFailure(path, e, removed = null) {
    this.failures++;
    const now = Date.now();
    if (now - this.failLogAt < 60000) { this.failSkipped++; return; }
    const temp = removed === true ? '; temporary file removed' : removed === false ? '; the temporary file could not be removed (removed at the next hub start, once it is an hour old)' : '';
    this.log('[desk] browser state: write of ' + basename(path) + ' failed (' + (e?.code || e?.message || e) + ')' + temp + '; the window saves again in 30 s' + (this.failSkipped ? ' (' + this.failSkipped + ' earlier failure(s) not logged)' : ''));
    this.failLogAt = now; this.failSkipped = 0;
  }
  /**
   * Start-up sweep: remove the temporary files an earlier hub left next to browser-state.json (write() before November 2,
   * 2026 kept them when the rename failed). Only plain files named browser-state.json.<anything>.tmp in the desk folder
   * and older than `maxAgeMs` (one hour: a younger one could belong to a write still running) are removed; every other
   * file, and every directory, stays. Logs how many it removed. Returns { removed, kept (younger matching files), failed }.
   */
  async sweep({ now = Date.now(), maxAgeMs = TEMP_SWEEP_AGE_MS, log = this.log } = {}) {
    const out = { removed: 0, kept: 0, failed: 0 };
    let names; try { names = await readdir(this.dir); } catch { return out; }
    for (const name of names) {
      if (!TEMP_NAME.test(name)) continue;
      const p = join(this.dir, name);
      try {
        const s = await stat(p);
        if (!s.isFile()) continue; // a directory of that name is not ours: left alone, not counted
        if (now - s.mtimeMs < maxAgeMs) { out.kept++; continue; }
        await unlink(p); out.removed++;
      } catch { out.failed++; }
    }
    if (out.removed || out.failed) log('[desk] browser state: removed ' + out.removed + ' leftover temporary file(s) older than ' + Math.round(maxAgeMs / 60000) + ' min from ' + this.dir + (out.kept ? ' (' + out.kept + ' younger one(s) kept)' : '') + (out.failed ? ' (' + out.failed + ' could not be removed)' : ''));
    return out;
  }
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

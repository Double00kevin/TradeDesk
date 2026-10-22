// Installed tool versions (docs/TOOLS.md#store): every version ever installed is kept in runtime/tool-store/<id>/<key>/; the
// active one is copied to runtime/tools/<id>/ (the folder the catalog reads) with install.json. Install / update, activate,
// rollback and remove never delete a stored version. A tool installed before this store (no install.json) and the earlier
// script's runtime/tool-backups/<id> copy are imported first, as originals, so nothing installed earlier is lost.
import { readFile, writeFile, mkdir, rename, rm, readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { validateManifest } from './catalog.mjs';

export const MAX_BUNDLE_BYTES = 1.5 * 1024 * 1024;
const ID = /^[a-z][a-z0-9-]{0,47}$/, KEY = /^\d+\.\d+\.\d+-[a-f0-9]{12}$/;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const readJson = async (path, fallback) => { try { return JSON.parse(await readFile(path, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return fallback; throw e; } };
const exists = async path => { try { await stat(path); return true; } catch (e) { if (e.code === 'ENOENT') return false; throw e; } };

export class ToolStore {
  /** @param {{ runtime: string, now?: () => string }} o */
  constructor({ runtime, now = () => new Date().toISOString() }) {
    this.tools = join(runtime, 'tools'); this.store = join(runtime, 'tool-store'); this.backups = join(runtime, 'tool-backups'); this.now = now;
    this.queue = Promise.resolve();
  }
  /** One change at a time (two windows installing at once never interleave their folder moves). */
  serial(fn) { const run = this.queue.then(fn, fn); this.queue = run.catch(() => {}); return run; }
  checkId(id) { if (!ID.test(id || '')) throw Error('Invalid tool ID'); return id; }
  history(id) { return readJson(join(this.store, id, 'history.json'), []); }
  async writeAtomic(path, text) { const t = path + '.' + randomUUID() + '.tmp'; await writeFile(t, text); await rename(t, path); }
  async addHistory(id, entry) { const h = await this.history(id); h.push({ ...entry, at: this.now() }); await this.writeAtomic(join(this.store, id, 'history.json'), JSON.stringify(h, null, 2)); }
  /** Keep one version (manifest text, bundle bytes) in the store; returns its key. Same key with other bytes is refused. */
  async keep(id, manifestText, bundle, meta) {
    const manifest = validateManifest(JSON.parse(manifestText));
    if (manifest.id !== id) throw Error('Tool ID mismatch (manifest says ' + manifest.id + ')');
    if (bundle.length > MAX_BUNDLE_BYTES) throw Error('Tool bundle too large (at most 1.5 MB)');
    const digest = sha(bundle), key = manifest.version + '-' + digest.slice(0, 12), folder = join(this.store, id, key);
    if (await exists(folder)) return { key, manifest, existed: true };
    // One version number, one content: the same version with other bytes is refused (a stored version is never replaced).
    let names = []; try { names = await readdir(join(this.store, id)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    if (names.some(n => KEY.test(n) && n.startsWith(manifest.version + '-'))) throw Error('version ' + manifest.version + ' is already installed with other contents; give it a new version');
    const staging = join(this.store, id, '.staging-' + randomUUID());
    await mkdir(staging, { recursive: true });
    await writeFile(join(staging, 'manifest.json'), manifestText); await writeFile(join(staging, 'bundle.js'), bundle);
    await writeFile(join(staging, 'meta.json'), JSON.stringify({ id, version: manifest.version, sha256: digest, keptAt: this.now(), ...meta }, null, 2));
    await rename(staging, folder);
    return { key, manifest, existed: false };
  }
  /** Import an active copy installed without the store (and the earlier script's backup) as originals, once. */
  async adopt(id) {
    const active = join(this.tools, id);
    for (const [folder, how] of [[join(this.backups, id), 'original-backup'], [active, 'original']]) {
      if (folder === active && await exists(join(active, 'install.json'))) continue;
      let manifestText, bundle;
      try { manifestText = await readFile(join(folder, 'manifest.json'), 'utf8'); bundle = await readFile(join(folder, 'bundle.js')); } catch (e) { if (e.code === 'ENOENT') continue; throw e; }
      let kept; try { kept = await this.keep(id, manifestText, bundle, { trust: 'trusted', how }); } catch (e) { console.warn('[tools] earlier copy of ' + id + ' not imported: ' + e.message); continue; }
      if (!kept.existed) await this.addHistory(id, { action: 'imported', key: kept.key, how });
      if (folder === active) { await this.writeAtomic(join(active, 'install.json'), JSON.stringify({ versionKey: kept.key, trust: 'trusted', how }, null, 2)); await this.addHistory(id, { action: 'active', key: kept.key }); }
    }
  }
  /** An active copy the store could not import (adopt() refused it) is moved into the store as it is, never deleted. */
  async setAside(id) {
    const active = join(this.tools, id);
    if (!await exists(active) || await exists(join(active, 'install.json'))) return;
    await mkdir(join(this.store, id), { recursive: true });
    await rename(active, join(this.store, id, 'unimported-' + this.now().replace(/[^0-9]/g, '') + '-' + randomUUID().slice(0, 8)));
  }
  /** Make a stored version the active copy (staging, then rename; the store is untouched). */
  async activateKey(id, key, action) {
    if (!KEY.test(key || '')) throw Error('Invalid version');
    const folder = join(this.store, id, key);
    if (!await exists(folder)) throw Error('Version ' + key + ' of ' + id + ' is not in the store');
    const meta = await readJson(join(folder, 'meta.json'), {});
    const staging = join(this.tools, '.staging-' + id + '-' + randomUUID());
    await mkdir(this.tools, { recursive: true }); await mkdir(staging);
    for (const f of ['manifest.json', 'bundle.js']) await writeFile(join(staging, f), await readFile(join(folder, f)));
    await writeFile(join(staging, 'install.json'), JSON.stringify({ versionKey: key, trust: meta.trust === 'untrusted' ? 'untrusted' : 'trusted', how: meta.how || 'desk' }, null, 2));
    await this.setAside(id);
    await rm(join(this.tools, id), { recursive: true, force: true }); // only this validated id's active copy; the store keeps it
    await rename(staging, join(this.tools, id));
    await this.addHistory(id, { action, key });
    return this.describe(id);
  }
  /** Install or update from the desk / command line: keep the version, then activate it. */
  install(id, { manifest, bundle, trust = 'untrusted', how = 'desk' }) {
    return this.serial(async () => {
      this.checkId(id);
      if (typeof manifest !== 'string' || !manifest.length || manifest.length > 64 * 1024) throw Error('Manifest missing or too large');
      const bytes = typeof bundle === 'string' ? Buffer.from(bundle, 'utf8') : bundle;
      if (!bytes?.length) throw Error('Bundle missing');
      if (!['trusted', 'untrusted'].includes(trust)) throw Error('Trust must be trusted or untrusted');
      await this.adopt(id);
      const kept = await this.keep(id, manifest, bytes, { trust, how });
      return this.activateKey(id, kept.key, kept.existed ? 'activate' : 'install');
    });
  }
  activate(id, key) { return this.serial(async () => { this.checkId(id); await this.adopt(id); return this.activateKey(id, key, 'activate'); }); }
  /** The version active before the current one (history), activated again. */
  rollback(id) {
    return this.serial(async () => {
      this.checkId(id); await this.adopt(id);
      const current = (await readJson(join(this.tools, id, 'install.json'), null))?.versionKey;
      const actives = (await this.history(id)).filter(h => ['active', 'install', 'activate', 'rollback'].includes(h.action)).map(h => h.key);
      // walk back past the current activation to the previous different key
      let i = actives.lastIndexOf(current); if (i < 0) i = actives.length;
      const previous = actives.slice(0, i).reverse().find(k => k !== current);
      if (!previous) throw Error('No earlier version of ' + id + ' to roll back to');
      return this.activateKey(id, previous, 'rollback');
    });
  }
  /** Remove the active copy only; every stored version stays (it can be activated again). */
  remove(id) {
    return this.serial(async () => {
      this.checkId(id); await this.adopt(id);
      if (!await exists(join(this.tools, id))) throw Error(id + ' is not installed');
      await this.setAside(id);
      await rm(join(this.tools, id), { recursive: true, force: true });
      await this.addHistory(id, { action: 'remove', key: null });
      return this.describe(id);
    });
  }
  async describe(id) {
    const versions = [];
    let entries = []; try { entries = await readdir(join(this.store, id), { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
    for (const e of entries) if (e.isDirectory() && KEY.test(e.name)) { const meta = await readJson(join(this.store, id, e.name, 'meta.json'), {}); versions.push({ key: e.name, version: meta.version, sha256: meta.sha256, trust: meta.trust, how: meta.how, keptAt: meta.keptAt }); }
    versions.sort((a, b) => String(a.keptAt).localeCompare(String(b.keptAt)) || a.key.localeCompare(b.key));
    const install = await readJson(join(this.tools, id, 'install.json'), null);
    const active = install?.versionKey || (await exists(join(this.tools, id, 'manifest.json')) ? 'unrecorded' : null);
    return { id, active, trust: install?.trust || (active ? 'trusted' : null), versions, history: (await this.history(id)).slice(-20) };
  }
  /** Every tool known to the store or installed (read-only). */
  async list() {
    const ids = new Set();
    for (const root of [this.tools, this.store]) { try { for (const e of await readdir(root, { withFileTypes: true })) if (e.isDirectory() && ID.test(e.name)) ids.add(e.name); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
    return { tools: await Promise.all([...ids].sort().map(id => this.describe(id))) };
  }
}

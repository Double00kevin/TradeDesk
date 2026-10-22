import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
// Runtime tool catalog (docs/TOOLS.md): tool API 1 (unchanged) and API 2 (declared subscriptions, kinds, setting types).
export const HOST_APIS = [1, 2];
export const CHANNELS = ['state', 'bars', 'quote', 'trades'];
const ID = /^[a-z][a-z0-9-]{0,47}$/, KEY = /^[a-z][a-zA-Z0-9]{0,31}$/;
function validSetting(s, api) {
  if (!s || !KEY.test(s.key) || typeof s.label !== 'string' || s.label.length > 80) return false;
  if (s.type === 'number') return [s.min, s.max, s.default].every(Number.isFinite) && s.min <= s.default && s.default <= s.max;
  if (api < 2) return false; // API 1: numbers only
  if (s.type === 'boolean') return typeof s.default === 'boolean';
  if (s.type === 'select') return Array.isArray(s.options) && s.options.length >= 1 && s.options.length <= 20 && s.options.every(o => typeof o === 'string' && o.length <= 40) && s.options.includes(s.default);
  return false;
}
export function validateManifest(m) {
  if (!m || !ID.test(m.id) || typeof m.title !== 'string' || m.title.length > 80 || !/^\d+\.\d+\.\d+$/.test(m.version)) throw Error('Invalid identity or version');
  if (!HOST_APIS.includes(m.apiVersion)) throw Error(`Unsupported tool API ${m.apiVersion}; host supports ${HOST_APIS.join(', ')}`);
  if (m.entry !== 'bundle.js' || m.delivery !== 'latest') throw Error('Tool entry/delivery is unsupported');
  if (!Array.isArray(m.settings) || m.settings.length > 8) throw Error('Invalid settings');
  const keys = new Set();
  for (const s of m.settings) {
    if (!validSetting(s, m.apiVersion) || keys.has(s.key)) throw Error('Invalid setting');
    keys.add(s.key);
  }
  if (m.apiVersion === 2) {
    const kind = m.kind ?? 'panel';
    if (!['panel', 'study'].includes(kind)) throw Error('Invalid tool kind (panel or study)');
    if (kind === 'panel' && (!Array.isArray(m.subscriptions) || !m.subscriptions.length || m.subscriptions.length > CHANNELS.length || new Set(m.subscriptions).size !== m.subscriptions.length || m.subscriptions.some(c => !CHANNELS.includes(c)))) throw Error('Invalid subscriptions (declare one or more of ' + CHANNELS.join(', ') + ')');
    if (kind === 'study' && m.subscriptions !== undefined && (!Array.isArray(m.subscriptions) || m.subscriptions.length)) throw Error('A study module declares no subscriptions');
    for (const f of ['sandbox', 'background']) if (m[f] !== undefined && typeof m[f] !== 'boolean') throw Error('Invalid ' + f + ' flag');
  } else for (const f of ['kind', 'subscriptions', 'sandbox', 'background']) if (m[f] !== undefined) throw Error(f + ' needs tool API 2');
  return m;
}
/** The trust recorded with the active copy (install.json); a tool installed without one (before this batch, the command line) is trusted. */
async function installInfo(folder) {
  try { const j = JSON.parse(await readFile(join(folder, 'install.json'), 'utf8')); return { trust: j.trust === 'untrusted' ? 'untrusted' : 'trusted', versionKey: typeof j.versionKey === 'string' ? j.versionKey : null }; }
  catch (e) { if (e.code === 'ENOENT') return { trust: 'trusted', versionKey: null }; return { trust: 'untrusted', versionKey: null }; } // unreadable: the safer side
}
export async function catalog(root) {
  const tools = [], rejected = [];
  let directories = []; try { directories = await readdir(root, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const directory of directories) {
    if (!directory.isDirectory() || !ID.test(directory.name)) continue;
    try {
      const manifest = validateManifest(JSON.parse(await readFile(join(root, directory.name, 'manifest.json'), 'utf8')));
      if (manifest.id !== directory.name) throw Error('Folder and tool ID differ');
      const bytes = await readFile(join(root, directory.name, manifest.entry));
      const info = await installInfo(join(root, directory.name));
      const kind = manifest.apiVersion === 2 ? manifest.kind ?? 'panel' : 'panel';
      tools.push({ ...manifest, kind, trust: info.trust, versionKey: info.versionKey, sandboxed: info.trust === 'untrusted' || manifest.sandbox === true, sha256: createHash('sha256').update(bytes).digest('hex') });
    } catch (e) { rejected.push({ id: directory.name, reason: e.message }); }
  }
  return { hostApis: HOST_APIS, tools, rejected };
}
/** A cheap change marker for live pick-up (docs/TOOLS.md#live): file metadata of each tool folder only, no bundle reads. */
export async function catalogRevision(root) {
  const h = createHash('sha256');
  let directories = []; try { directories = await readdir(root, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const d of directories.filter(x => x.isDirectory() && ID.test(x.name)).sort((a, b) => a.name < b.name ? -1 : 1)) {
    h.update(d.name + '\n');
    for (const f of ['manifest.json', 'bundle.js', 'install.json']) {
      try { const s = await stat(join(root, d.name, f)); h.update(f + ':' + s.size + ':' + s.mtimeMs + '\n'); } catch { h.update(f + ':-\n'); }
    }
  }
  return h.digest('hex').slice(0, 16);
}

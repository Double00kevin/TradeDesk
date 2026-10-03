import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
export function validateManifest(m) {
  if (!m || !/^[a-z][a-z0-9-]{0,47}$/.test(m.id) || typeof m.title !== 'string' || m.title.length > 80 || !/^\d+\.\d+\.\d+$/.test(m.version)) throw Error('Invalid identity or version');
  if (m.apiVersion !== 1) throw Error(`Unsupported tool API ${m.apiVersion}; host supports 1`);
  if (m.entry !== 'bundle.js' || m.delivery !== 'latest') throw Error('Tool entry/delivery is unsupported');
  if (!Array.isArray(m.settings) || m.settings.length > 8) throw Error('Invalid settings');
  const keys = new Set();
  for (const s of m.settings) {
    if (!/^[a-z][a-zA-Z0-9]{0,31}$/.test(s.key) || keys.has(s.key) || typeof s.label !== 'string' || s.label.length > 80 || s.type !== 'number' || ![s.min, s.max, s.default].every(Number.isFinite) || s.min > s.default || s.default > s.max) throw Error('Invalid setting');
    keys.add(s.key);
  }
  return m;
}
export async function catalog(root) {
  const tools = [], rejected = [];
  let directories = []; try { directories = await readdir(root, { withFileTypes: true }); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const directory of directories) {
    if (!directory.isDirectory() || !/^[a-z][a-z0-9-]{0,47}$/.test(directory.name)) continue;
    try {
      const manifest = validateManifest(JSON.parse(await readFile(join(root, directory.name, 'manifest.json'), 'utf8')));
      if (manifest.id !== directory.name) throw Error('Folder and tool ID differ');
      const bytes = await readFile(join(root, directory.name, manifest.entry));
      tools.push({ ...manifest, sha256: createHash('sha256').update(bytes).digest('hex') });
    } catch (e) { rejected.push({ id: directory.name, reason: e.message }); }
  }
  return { tools, rejected };
}

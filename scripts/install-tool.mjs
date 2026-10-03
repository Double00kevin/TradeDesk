import { readFile, mkdir, copyFile, rename, rm } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateManifest } from '../server/catalog.mjs';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const id = process.argv[2];
if (!/^[a-z][a-z0-9-]{0,47}$/.test(id || '')) throw Error('Invalid tool ID');
const installed = join(repo, 'runtime', 'tools', id), previous = join(repo, 'runtime', 'tool-backups', id), staging = join(repo, 'runtime', 'tool-staging', id);
const rollback = process.argv.includes('--rollback');
const source = rollback ? previous : join(repo, 'tools', id, 'dist');
const manifest = validateManifest(JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8')));
if (manifest.id !== id) throw Error('Tool ID mismatch');
await readFile(join(source, 'bundle.js'));
await mkdir(staging, { recursive: true });
for (const file of ['manifest.json', 'bundle.js']) await copyFile(join(source, file), join(staging, file));
if (!rollback) {
  await mkdir(previous, { recursive: true });
  try { for (const file of ['manifest.json', 'bundle.js']) await copyFile(join(installed, file), join(previous, file)); } catch (e) { if (e.code !== 'ENOENT') throw e; }
}
await mkdir(dirname(installed), { recursive: true });
// Only delete the explicitly resolved, validated tool destination inside this new repo.
await rm(installed, { recursive: true, force: true });
await rename(staging, installed);
console.log(`${rollback ? 'Rolled back' : 'Installed'} ${id} ${manifest.version}; host build untouched. Refresh catalog in the desk.`);

// Command-line install / rollback of a built tool (npm run install:tool / rollback:tool). Uses the same versioned store as the
// desk's Manage tools dialog (server/tool-store.mjs, docs/TOOLS.md#store): every version is kept; the active copy is
// runtime/tools/<id>. Command-line installs are trusted (they come from this repository's own build).
import { readFile } from 'node:fs/promises';
import { resolve, join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ToolStore } from '../server/tool-store.mjs';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const id = process.argv[2];
if (!/^[a-z][a-z0-9-]{0,47}$/.test(id || '')) throw Error('Invalid tool ID');
const store = new ToolStore({ runtime: join(repo, 'runtime') });
if (process.argv.includes('--rollback')) {
  const r = await store.rollback(id);
  console.log(`Rolled back ${id} to ${r.active}; every version kept in runtime/tool-store/${id}. The desk picks it up within seconds.`);
} else {
  const source = join(repo, 'tools', id, 'dist');
  const manifest = await readFile(join(source, 'manifest.json'), 'utf8'), bundle = await readFile(join(source, 'bundle.js'));
  const r = await store.install(id, { manifest, bundle, trust: 'trusted', how: 'command line' });
  console.log(`Installed ${id} ${r.active}; host build untouched; earlier versions kept. The desk picks it up within seconds.`);
}

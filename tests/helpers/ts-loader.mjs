// Node module hooks that let tests import the desk's TypeScript modules directly,
// transpiled with the oxc transformer bundled in the project's own rolldown dependency.
import { transformSync } from 'rolldown/experimental';
import { readFile, access } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export async function resolve(specifier, context, next) {
  if ((specifier.startsWith('.') || specifier.startsWith('/')) && context.parentURL?.endsWith('.ts') && !/\.[cm]?[jt]s$/.test(specifier)) {
    const candidate = new URL(specifier + '.ts', context.parentURL);
    try { await access(fileURLToPath(candidate)); return { url: candidate.href, shortCircuit: true }; } catch { /* fall through */ }
  }
  return next(specifier, context);
}
export async function load(url, context, next) {
  if (!url.endsWith('.ts')) return next(url, context);
  if (url.endsWith('.css')) return { format: 'module', source: '', shortCircuit: true };
  const path = fileURLToPath(url);
  const result = transformSync(path, await readFile(path, 'utf8'), { lang: 'ts' });
  if (result.errors?.length) throw Error('TypeScript transform failed for ' + path + ': ' + result.errors.map(e => e.message).join('; '));
  return { format: 'module', source: result.code, shortCircuit: true };
}

// Register the TypeScript loader for the current test process.
//
// Node ≥ 22.15 has module.registerHooks: synchronous hooks that run on the main thread. That
// is used when present, because the older module.register() runs the hooks on a separate
// loader thread, and on Windows (Node 22.16) that thread intermittently crashed the process
// with an access violation (0xC0000005) at exit — after every test had passed (measured 2026-10-11:
// 3/25 runs of `node --import ./tests/helpers/ts.mjs -e 0`). Older Node falls back to register().
import * as nodeModule from 'node:module';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

if (typeof nodeModule.registerHooks === 'function') {
  const { transformSync } = await import('rolldown/experimental');
  nodeModule.registerHooks({
    resolve(specifier, context, next) {
      if ((specifier.startsWith('.') || specifier.startsWith('/')) && context.parentURL?.endsWith('.ts') && !/\.[cm]?[jt]s$/.test(specifier)) {
        const candidate = new URL(specifier + '.ts', context.parentURL);
        if (existsSync(fileURLToPath(candidate))) return { url: candidate.href, shortCircuit: true };
      }
      return next(specifier, context);
    },
    load(url, context, next) {
      if (!url.endsWith('.ts')) return next(url, context);
      const path = fileURLToPath(url);
      const result = transformSync(path, readFileSync(path, 'utf8'), { lang: 'ts' });
      if (result.errors?.length) throw Error('TypeScript transform failed for ' + path + ': ' + result.errors.map(e => e.message).join('; '));
      return { format: 'module', source: result.code, shortCircuit: true };
    },
  });
} else {
  nodeModule.register('./ts-loader.mjs', import.meta.url);
}

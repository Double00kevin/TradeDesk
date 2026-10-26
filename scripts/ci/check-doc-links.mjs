// CI check: every relative Markdown link in the changed .md files (plus the four governing documents) points at a file
// that exists. External links and in-page anchors are not fetched or resolved. Links into git-ignored local evidence
// (runtime/, output/ — on the desk PC only, never in Git) are counted separately and not checked.
//
//   node scripts/ci/check-doc-links.mjs [<base commit>]   (no base: only the governing documents)
import { readFileSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';

const base = process.argv[2] && !/^0+$/.test(process.argv[2]) ? process.argv[2] : '';
const files = new Set(['AGENTS.md', 'CLAUDE.md', 'PROJECT.md', 'STATUS.md']);
if (base) {
  const out = execFileSync('git', ['diff', '--name-only', '--diff-filter=AM', base, 'HEAD'], { encoding: 'utf8' });
  for (const f of out.split('\n').map(s => s.trim()).filter(f => f.endsWith('.md'))) files.add(f);
}
const ignored = p => { try { execFileSync('git', ['check-ignore', '-q', '--no-index', p]); return true; } catch { return false; } };
let checked = 0, broken = 0, local = 0;
for (const f of files) {
  if (!existsSync(f)) continue;
  const text = readFileSync(f, 'utf8');
  for (const m of text.matchAll(/\]\(([^)\s#]+)(#[^)\s]*)?\)/g)) {
    const href = m[1];
    if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue; // http:, https:, mailto:, …
    const target = resolve(dirname(f), decodeURI(href));
    if (existsSync(target)) { checked++; continue; }
    if (ignored(target)) { local++; continue; }
    checked++; broken++; console.log(`BROKEN ${f}: ${href}`);
  }
}
console.log(`${files.size} file(s), ${checked} relative link(s) checked, ${local} into git-ignored local evidence (not checked), ${broken} broken`);
process.exit(broken ? 1 : 0);

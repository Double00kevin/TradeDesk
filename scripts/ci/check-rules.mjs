// Rule checks: makes the hard rules in CLAUDE.md check themselves (Kevin, 2026-11-10). Run by the full check
// (scripts/ci/local-gate.mjs) and on its own for a docs-only change:
//
//   node scripts/ci/check-rules.mjs
//
// Five rules, all driven by the lists in scripts/ci/rules.json:
//   1. no order code       nothing that could place, change or cancel an order
//   2. server local only   every listener names 127.0.0.1
//   3. secrets out of git  no secret-holding file is saved, and no file holds text shaped like a key
//   4. word caps           CLAUDE.md, NOTES.md and VISION.md stay under their caps
//   5. no new pages        every written page (any document file type, any file with no type, everything in docs/)
//                          and every top-level file is on an allowed list; archive/ is frozen
//
// It also runs by itself before every commit and push (scripts/hooks), and it prints a warning whenever its own
// lists or code differ from main on GitHub, because changing those needs Kevin's OK.
//
// It looks at every file git would save: tracked files plus new files that are not ignored. Exit 0 = all rules hold,
// 1 = a rule is broken, 2 = the check itself could not run. The check functions are pure (they take a list of
// { path, text }) so tests/rule-checks.test.mjs can prove each one fails when it should.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SELF_LIST = 'scripts/ci/rules.json';
// The list holds the search patterns and the test holds samples of broken rules, so their text is never searched.
const NOT_SEARCHED = new Set([SELF_LIST, 'tests/rule-checks.test.mjs']);
const lineOf = (text, index) => text.slice(0, index).split('\n').length;
const compile = p => new RegExp(p.re, 'g' + (p.flags || ''));
// A word is anything between spaces that has a letter or a digit in it; a lone dash, arrow or bar is not a word.
export const countWords = text => (text.match(/\S+/g) || []).filter(w => /[\p{L}\p{N}]/u.test(w)).length;

// Every match of every pattern, minus matches a named exception allows for that exact file and term.
function scan(files, patterns, exceptions, rule) {
  const found = [];
  for (const f of files) {
    const allow = (exceptions || []).filter(e => e.file === f.path).flatMap(e => e.allow).map(a => a.toLowerCase());
    for (const p of patterns) {
      for (const m of f.text.matchAll(compile(p))) {
        if (allow.some(a => m[0].toLowerCase().includes(a))) continue;
        found.push({ rule, file: f.path, line: lineOf(f.text, m.index), message: `${p.name}: "${m[0].slice(0, 60)}"` });
      }
    }
  }
  return found;
}

export function checkOrders(files, rules) {
  const code = files.filter(f => !f.path.endsWith('.md') && !f.path.startsWith('archive/') && !NOT_SEARCHED.has(f.path));
  return scan(code, rules.orders.patterns, rules.orders.exceptions, 'no order code');
}

export function checkLocalOnly(files, rules) {
  const code = files.filter(f => !f.path.endsWith('.md') && !f.path.startsWith('archive/') && !NOT_SEARCHED.has(f.path));
  const found = scan(code, rules.localOnly.patterns, rules.localOnly.exceptions, 'server local only');
  const must = rules.localOnly.listenMustName;
  for (const f of code.filter(f => /\.(mjs|cjs|js|ts|html)$/.test(f.path))) {
    for (const m of f.text.matchAll(/\.listen\(/g)) {
      // The arguments of this one call: up to the first arrow, statement end or line end.
      const args = f.text.slice(m.index, m.index + 160).split(/=>|;|\n/)[0];
      if (!args.includes(`'${must}'`) && !args.includes(`"${must}"`)) found.push({ rule: 'server local only', file: f.path, line: lineOf(f.text, m.index), message: `a listener that does not name ${must}: "${args.slice(0, 60)}"` });
    }
  }
  return found;
}

export function checkSecrets(files, rules) {
  const found = [];
  const bad = rules.secrets.forbiddenPaths.map(s => new RegExp(s, 'i'));
  for (const f of files) if (bad.some(re => re.test(f.path))) found.push({ rule: 'secrets out of git', file: f.path, line: 0, message: 'this kind of file must never be saved to git' });
  return found.concat(scan(files.filter(f => !NOT_SEARCHED.has(f.path)), rules.secrets.patterns, rules.secrets.exceptions, 'secrets out of git'));
}

export function checkWordCaps(files, rules) {
  const found = [];
  for (const [path, cap] of Object.entries(rules.wordCaps)) {
    const f = files.find(x => x.path === path);
    if (!f) { found.push({ rule: 'word caps', file: path, line: 0, message: 'the page is missing' }); continue; }
    const n = countWords(f.text);
    if (n > cap) found.push({ rule: 'word caps', file: path, line: 0, message: `${n} words; the cap is ${cap}. Trim ${n - cap}.` });
  }
  return found;
}

export function checkPages(files, rules) {
  const { allowed, archiveFolder, archiveFileCount } = rules.pages;
  const found = [], ok = new Set(allowed), top = new Set(rules.pages.topLevelAllowed || []);
  const docTypes = rules.pages.documentTypes || ['.md'];
  // The file type: '.md' for NOTES.md, '' for a name with no dot in it (PLAN, pre-commit) or only a leading dot.
  const typeOf = p => { const n = p.split('/').pop(), i = n.lastIndexOf('.'); return i > 0 ? n.slice(i).toLowerCase() : ''; };
  const archive = files.filter(f => f.path.startsWith('archive/'));
  for (const f of files) {
    if (f.path.startsWith('archive/')) continue;
    const type = typeOf(f.path), isTop = !f.path.includes('/');
    // A written page in any form: a document file type, a file with no type, or anything in docs/.
    const isPage = docTypes.includes(type) || (type === '' && !isTop) || f.path.startsWith('docs/');
    if (isTop && rules.pages.topLevelAllowed && !top.has(f.path)) found.push({ rule: 'no new pages', file: f.path, line: 0, message: 'a new file at the top of the project; not on the top-level list in scripts/ci/rules.json (needs Kevin\'s OK)' });
    else if (isPage && !ok.has(f.path)) found.push({ rule: 'no new pages', file: f.path, line: 0, message: 'not on the allowed list in scripts/ci/rules.json (adding a page needs Kevin\'s OK)' });
  }
  for (const f of archive) if (!f.path.startsWith(archiveFolder)) found.push({ rule: 'no new pages', file: f.path, line: 0, message: `the archive is frozen: only ${archiveFolder} belongs there` });
  if (archive.length !== archiveFileCount) found.push({ rule: 'no new pages', file: 'archive/', line: 0, message: `the archive is frozen at ${archiveFileCount} files; it now has ${archive.length}` });
  return found;
}

export const RULES = [
  ['no order code', checkOrders], ['server local only', checkLocalOnly], ['secrets out of git', checkSecrets],
  ['word caps', checkWordCaps], ['no new pages', checkPages],
];
export const checkAll = (files, rules) => RULES.flatMap(([, fn]) => fn(files, rules));

// Every file git would save from this folder: tracked, plus new files that are not ignored. Files with a NUL byte
// (images and the like) are kept by name with empty text, so the path rules still see them.
export function repoFiles(root) {
  const out = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 26 });
  return [...new Set(out.split('\0').filter(Boolean))].sort().filter(p => existsSync(join(root, p))).map(path => {
    const text = readFileSync(join(root, path), 'utf8');
    return { path, text: text.includes('\0') ? '' : text };
  });
}

// The check's own files. A change to any of them needs Kevin's OK, which no program can verify, so it is made
// impossible to miss instead: every run that sees a difference from GitHub's main prints what changed.
const OWN_FILES = [SELF_LIST, 'scripts/ci/check-rules.mjs', 'scripts/hooks'];
export function ownChanges(root) {
  const git = (...a) => execFileSync('git', a, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    const names = git('diff', '--name-only', 'origin/main', '--', ...OWN_FILES).split('\n').filter(Boolean);
    const fresh = git('ls-files', '--others', '--exclude-standard', '--', ...OWN_FILES).split('\n').filter(Boolean);
    const lines = git('diff', '--unified=0', 'origin/main', '--', SELF_LIST).split('\n').filter(l => /^[+-](?![+-])/.test(l)).map(l => l.slice(0, 200));
    return { names: [...new Set([...names, ...fresh])], lines };
  } catch { return { names: [], lines: [] }; } // no origin/main to compare with (a fresh copy): nothing to report
}

// The checks run by themselves before every commit and push: git is pointed at the hooks saved in scripts/hooks.
// Done here so that any copy of the project that has run the check once is covered from then on.
function installHooks(root) {
  try {
    if (!existsSync(join(root, 'scripts', 'hooks', 'pre-commit'))) return;
    let now = ''; try { now = execFileSync('git', ['config', '--local', '--get', 'core.hooksPath'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not set */ }
    if (now !== 'scripts/hooks') { execFileSync('git', ['config', '--local', 'core.hooksPath', 'scripts/hooks'], { cwd: root }); console.log('rule checks: now run automatically before every commit and push in this copy'); }
  } catch { /* not a git folder, or git is unavailable: the check still runs when called */ }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const root = process.cwd();
  installHooks(root);
  const own = ownChanges(root);
  if (own.names.length) {
    console.log('WARNING  THE RULE CHECKS THEMSELVES WERE CHANGED (compared with main on GitHub). This needs Kevin\'s OK:');
    for (const n of own.names) console.log('         changed: ' + n);
    for (const l of own.lines.slice(0, 40)) console.log('         ' + l);
    if (own.lines.length > 40) console.log(`         ... and ${own.lines.length - 40} more changed lines in ${SELF_LIST}`);
  }
  let files, rules;
  try {
    rules = JSON.parse(readFileSync(join(root, SELF_LIST), 'utf8'));
    files = repoFiles(root);
  } catch (e) { console.error('RULE CHECK COULD NOT RUN: ' + e.message); process.exit(2); }
  const found = checkAll(files, rules);
  for (const [name] of RULES) {
    const mine = found.filter(x => x.rule === name);
    console.log(`${mine.length ? 'BROKEN' : 'ok    '}  ${name}`);
    for (const x of mine) console.log(`        ${x.file}${x.line ? ':' + x.line : ''} — ${x.message}`);
  }
  console.log(`rule checks: ${files.length} files, ${RULES.length} rules, ${found.length ? found.length + ' problem(s) — RULES BROKEN' : 'all hold'}`);
  process.exit(found.length ? 1 : 0);
}
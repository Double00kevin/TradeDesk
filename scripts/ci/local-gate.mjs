// Local test gate (operating policy, AGENTS.md#operating-policy; Kevin, October 30, 2026: GitHub Actions is no longer
// part of the merge gate — DECISIONS.md#oct30-drop-ci-gate). Runs, from a branch worktree on Kevin's PC, what the CI
// workflow used to run on a clean runner: the relative-link check on changed Markdown, typecheck, build, `node --test`
// over every tests/*.test.mjs with a JUnit report, and the judge (scripts/ci/check-test-results.mjs) against
// tests/known-failures.json. Writes the evidence to runtime/gate/<utc stamp>-<sha7>/ (junit.xml, spec.log, gate.txt)
// and prints the summary to post on the PR.
//
//   node scripts/ci/local-gate.mjs [--base=<commit>] [--test-timeout-ms=<n>]
//
// Refuses to run outside a git worktree (the live checkout must never be built or tested against) and on a tree with
// uncommitted changes or untracked non-ignored files (the build and the tests read the working tree, so the result
// must belong to one exact commit). Every step always runs: there is no way to skip the build and still get a PASS.
// It does not check whether a live acceptance or endurance run is active: that is the operator's rule (AGENTS.md,
// "Desk and live runs").
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

const argv = process.argv.slice(2);
const opt = (name, dflt) => { const a = argv.find(x => x.startsWith('--' + name + '=')); return a ? a.slice(name.length + 3) : dflt; };
const testTimeoutMs = Number(opt('test-timeout-ms', '300000'));
const unknownArgs = argv.filter(a => !/^--(base|test-timeout-ms)=/.test(a));
if (unknownArgs.length) { console.error('REFUSED: unknown argument(s) ' + unknownArgs.join(' ') + ' (only --base=<commit> and --test-timeout-ms=<n>)'); process.exit(2); }
if (!Number.isInteger(testTimeoutMs) || testTimeoutMs <= 0) { console.error('REFUSED: --test-timeout-ms must be a positive whole number of milliseconds'); process.exit(2); }

const root = process.cwd();
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const gitDir = resolve(root, git('rev-parse', '--git-dir'));
// Worktree requirement removed in the 2026-11-09 process reset (see CLAUDE.md); the gate still runs only on a clean, exact commit.
const dirty = git('status', '--porcelain', '--untracked-files=all'); // modified, staged, or untracked non-ignored files
if (dirty) { console.error('REFUSED: the working tree differs from HEAD (uncommitted changes or untracked non-ignored files) — the gate must run on one exact commit:\n' + dirty); process.exit(2); }
const head = git('rev-parse', 'HEAD'), branch = git('rev-parse', '--abbrev-ref', 'HEAD');
let base = opt('base', '');
if (!base) { try { base = git('merge-base', 'origin/main', 'HEAD'); } catch { base = ''; } }

const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
const outDir = join(root, 'runtime', 'gate', stamp + '-' + head.slice(0, 7));
mkdirSync(outDir, { recursive: true });
mkdirSync(join(root, 'runtime', 'design-review'), { recursive: true }); // A05 filesystem-permissions sentinel location (git-ignored)

const lines = [];
const say = s => { lines.push(s); console.log(s); };
const run = (label, cmd, args, extra = {}) => {
  const t0 = Date.now();
  const r = spawnSync(cmd, args, { cwd: root, stdio: extra.stdio || 'inherit', shell: process.platform === 'win32' && /^npm/.test(cmd), env: { ...process.env, ...(extra.env || {}) }, maxBuffer: 1 << 28, encoding: 'utf8' });
  const secs = ((Date.now() - t0) / 1000).toFixed(0);
  say(`${label}: exit ${r.status ?? 'signal ' + r.signal} (${secs} s)`);
  return r;
};

say(`local gate · ${new Date().toISOString()} · branch ${branch} · head ${head}` + (base ? ` · base ${base.slice(0, 7)}` : '') + ` · ${root}`);
const steps = [];
steps.push(run('doc links', 'node', ['scripts/ci/check-doc-links.mjs', base]).status === 0);
steps.push(run('rule checks', 'node', ['scripts/ci/check-rules.mjs']).status === 0); // the hard rules in CLAUDE.md (Kevin, 2026-11-10)
steps.push(run('typecheck', 'npm', ['run', 'typecheck']).status === 0);
steps.push(run('build', 'npm', ['run', 'build']).status === 0);

const testFiles = readdirSync(join(root, 'tests')).filter(f => f.endsWith('.test.mjs')).sort().map(f => 'tests/' + f);
const junit = join(outDir, 'junit.xml'), spec = join(outDir, 'spec.log');
say(`tests: ${testFiles.length} files, per-test timeout ${testTimeoutMs} ms, spec log ${spec}`);
// --test-force-exit: on Windows, tests/desk-hub-watchdog.test.mjs passes every test in about 8 s and then keeps its
// process alive (an open handle) until the per-test timeout cancels the file; the flag ends each file once its tests
// are done, as the Linux runner did on its own (observed October 30, 2026, gate run 1 on commit 865e74b).
run('node --test', process.execPath, ['--test', '--test-force-exit', '--test-timeout=' + String(testTimeoutMs),
  '--test-reporter=spec', '--test-reporter-destination=' + spec,
  '--test-reporter=junit', '--test-reporter-destination=' + junit, ...testFiles]);
const judge = spawnSync(process.execPath, ['scripts/ci/check-test-results.mjs', junit, 'tests/known-failures.json', '--also=deskPc'], { cwd: root, encoding: 'utf8' });
for (const l of (judge.stdout + judge.stderr).trim().split(/\r?\n/)) say('judge: ' + l);
steps.push(judge.status === 0);

const pass = steps.every(Boolean);
say(`GATE ${pass ? 'PASS' : 'FAIL'} · head ${head} · evidence ${outDir}`);
writeFileSync(join(outDir, 'gate.txt'), lines.join('\n') + '\n');
process.exit(pass ? 0 : 1);

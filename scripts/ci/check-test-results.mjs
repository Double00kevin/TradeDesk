// CI judge for `node --test` (operating policy, AGENTS.md#operating-policy). Reads the JUnit report and passes only when
// the suite really ran (at least `minTests` test cases) and every failing test is listed in the known-failures file
// (the guarded-environment tests that need the S00 acceptance guard; 9 since October 26, 2026).
// A known failure that now passes is reported, not failed, so the list can be shortened.
//
//   node scripts/ci/check-test-results.mjs <junit.xml> <known-failures.json> [--min=<n>] [--require=<test name>]… [--also=<key>]…
//   --min overrides the file's minTests (a job that runs one test file); --require names a test that must be present
//   and pass in this report (a platform-specific test moved to its own job must really run there); --also tolerates
//   another named list from the known-failures file as well (the local gate passes --also=deskPc).
import { readFileSync, existsSync } from 'node:fs';

const argv = process.argv.slice(2), opts = argv.filter(a => a.startsWith('--')), [junitPath, knownPath] = argv.filter(a => !a.startsWith('--'));
const minOverride = opts.find(a => a.startsWith('--min='))?.slice(6), required = opts.filter(a => a.startsWith('--require=')).map(a => a.slice(10));
if (!junitPath || !knownPath) { console.error('usage: check-test-results.mjs <junit.xml> <known-failures.json> [--min=<n>] [--require=<test name>]… [--also=<key>]…'); process.exit(2); }
if (!existsSync(junitPath)) { console.error('FAIL: no test report at ' + junitPath + ' (the suite did not run)'); process.exit(1); }

const known = JSON.parse(readFileSync(knownPath, 'utf8'));
const xml = readFileSync(junitPath, 'utf8');
const unescape = s => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

// Node's JUnit reporter leaves ">" and line breaks unescaped inside attribute values (test names such as
// "close > SMA 20"), so tags are scanned quote-aware instead of with a [^>]* regular expression.
const cases = [];
for (let i = xml.indexOf('<testcase'); i >= 0; i = xml.indexOf('<testcase', i + 1)) {
  if (!/[\s/>]/.test(xml[i + 9] || '')) continue; // <testcases…> / <testcaseX…>
  let j = i + 9, quote = '';
  for (; j < xml.length; j++) { const c = xml[j]; if (quote) { if (c === quote) quote = ''; } else if (c === '"' || c === "'") quote = c; else if (c === '>') break; }
  const tag = xml.slice(i, j + 1), selfClosing = /\/\s*>$/.test(tag);
  const name = unescape((tag.match(/\sname="([^"]*)"/) || [])[1] ?? '');
  const end = selfClosing ? j + 1 : xml.indexOf('</testcase>', j);
  const body = selfClosing ? '' : xml.slice(j + 1, end < 0 ? xml.length : end);
  cases.push({ name, failed: /<failure\b/.test(body), skipped: /<skipped\b/.test(body) });
  if (end > j) i = end;
}
const failed = cases.filter(c => c.failed).map(c => c.name);

// The runner's own totals (Node writes them as comments at the end of the report). A parent test that fails after its
// subtests appears as a <testsuite> with no failing <testcase>, so its failure is visible only in these totals: every
// failure or cancellation the runner counted must be attributable to a named failing test case.
const total = k => { const m = xml.match(new RegExp('<!--\\s*' + k + '\\s+(\\d+)\\s*-->')); return m ? Number(m[1]) : null; };
const runnerFail = total('fail'), runnerCancelled = total('cancelled');
// --also=<key> adds another list from the known-failures file (e.g. deskPc: tests that fail only on the desk PC
// while the live desk runs, for the local gate). Names are exact, as in `failures`.
const alsoKeys = opts.filter(a => a.startsWith('--also=')).map(a => a.slice(7));
for (const k of alsoKeys) if (!Array.isArray(known[k])) console.log('NOTE: --also=' + k + ' names no list in the known-failures file; nothing extra is tolerated');
const knownList = [...known.failures, ...alsoKeys.flatMap(k => Array.isArray(known[k]) ? known[k] : [])];
const allowed = new Set(knownList);
const unexpected = failed.filter(n => !allowed.has(n));
const nowPassing = knownList.filter(n => cases.some(c => c.name === n && !c.failed && !c.skipped));
const missing = knownList.filter(n => !cases.some(c => c.name === n));

console.log(`test cases ${cases.length} · failed ${failed.length} (known ${failed.length - unexpected.length}, unexpected ${unexpected.length}) · skipped ${cases.filter(c => c.skipped).length}`);
for (const n of nowPassing) console.log('NOTE: known failure now passes — remove it from the list: ' + n);
for (const n of missing) console.log('NOTE: known failure not found in this run: ' + n);
for (const n of unexpected) console.log('UNEXPECTED FAILURE: ' + n);

const minTests = minOverride != null ? Number(minOverride) : known.minTests;
const notRun = required.filter(n => !cases.some(c => c.name === n && !c.failed && !c.skipped));
for (const n of notRun) console.log('REQUIRED TEST NOT PASSED HERE: ' + n);
if (runnerFail == null) { console.error('FAIL: the report has no runner totals (<!-- fail N -->): incomplete report'); process.exit(1); }
const unattributed = runnerFail + (runnerCancelled || 0) - failed.length;
console.log(`runner totals: fail ${runnerFail}, cancelled ${runnerCancelled ?? 0} · named failing test cases ${failed.length}`);
if (unattributed > 0) { console.error(`FAIL: ${unattributed} failure(s) or cancellation(s) counted by the runner are not attributable to a named test case (e.g. a parent test failing after its subtests)`); process.exit(1); }
if (cases.length < minTests) { console.error(`FAIL: only ${cases.length} test cases ran (expected at least ${minTests})`); process.exit(1); }
if (unexpected.length) { console.error(`FAIL: ${unexpected.length} unexpected failing test(s)`); process.exit(1); }
if (notRun.length) { console.error(`FAIL: ${notRun.length} required test(s) missing, skipped or failing`); process.exit(1); }
console.log('PASS');

// CI judge for `node --test` (operating policy, AGENTS.md#operating-policy). Reads the JUnit report and passes only when
// the suite really ran (at least `minTests` test cases) and every failing test is listed in the known-failures file
// (the guarded-environment tests that need the S00 acceptance guard; see STATUS "the 12 known guarded failures").
// A known failure that now passes is reported, not failed, so the list can be shortened.
//
//   node scripts/ci/check-test-results.mjs <junit.xml> <known-failures.json>
import { readFileSync, existsSync } from 'node:fs';

const [junitPath, knownPath] = process.argv.slice(2);
if (!junitPath || !knownPath) { console.error('usage: check-test-results.mjs <junit.xml> <known-failures.json>'); process.exit(2); }
if (!existsSync(junitPath)) { console.error('FAIL: no test report at ' + junitPath + ' (the suite did not run)'); process.exit(1); }

const known = JSON.parse(readFileSync(knownPath, 'utf8'));
const xml = readFileSync(junitPath, 'utf8');
const unescape = s => s.replace(/&apos;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');

const cases = [];
for (const m of xml.matchAll(/<testcase\b([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)) {
  const name = unescape((m[1].match(/\bname="([^"]*)"/) || [])[1] || '');
  const body = m[3] || '';
  cases.push({ name, failed: /<failure\b/.test(body), skipped: /<skipped\b/.test(body) });
}
const failed = cases.filter(c => c.failed).map(c => c.name);
const allowed = new Set(known.failures);
const unexpected = failed.filter(n => !allowed.has(n));
const nowPassing = known.failures.filter(n => cases.some(c => c.name === n && !c.failed && !c.skipped));
const missing = known.failures.filter(n => !cases.some(c => c.name === n));

console.log(`test cases ${cases.length} · failed ${failed.length} (known ${failed.length - unexpected.length}, unexpected ${unexpected.length}) · skipped ${cases.filter(c => c.skipped).length}`);
for (const n of nowPassing) console.log('NOTE: known failure now passes — remove it from the list: ' + n);
for (const n of missing) console.log('NOTE: known failure not found in this run: ' + n);
for (const n of unexpected) console.log('UNEXPECTED FAILURE: ' + n);

if (cases.length < known.minTests) { console.error(`FAIL: only ${cases.length} test cases ran (expected at least ${known.minTests})`); process.exit(1); }
if (unexpected.length) { console.error(`FAIL: ${unexpected.length} unexpected failing test(s)`); process.exit(1); }
console.log('PASS');

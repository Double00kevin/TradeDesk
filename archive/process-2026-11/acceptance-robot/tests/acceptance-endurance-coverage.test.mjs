// Expected UTC boundaries are literal exchange-local conversions, independent of the harness date helpers.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFile } from 'node:child_process';
import { rthCoverage, rthWindowFor, enduranceEndMs } from '../scripts/acceptance/lib/rth-coverage.mjs';
import { summarize, enduranceExitCode } from '../scripts/acceptance/endurance.mjs';

const ms = s => Date.parse(s), MIN = 60_000;
const OPEN = ms('2026-10-30T13:30:00Z'), CLOSE = ms('2026-10-30T20:00:00Z');
const sample = (sinceMs, atMs) => ({ kind: 'sample', sinceMs, atMs, elapsedMs: atMs - sinceMs,
  hub: { heapUsed: 3e8, rss: 6e8, postGc: [[atMs, 3e8]], stalls: [], recorder: { failures: 0 }, heartbeatLost: 0 },
  windows: [0, 1, 2, 3].map(index => ({ index, main: index === 0, closed: false, hiddenMs: 0, frames: 10000, frameHist: {}, longTasks: [], inputs: 0, inputHist: {} })),
  heaps: [0, 1, 2, 3].map(page => ({ page, main: page === 0, used: 2e8 })),
  dataLatencyHist: {}, dataLatencyN: 0, log: null, browserError: null });
function run(from = OPEN - 20 * MIN, to = CLOSE) {
  const lines = [{ kind: 'start', atMs: from, label: 'desk', everyS: 60, windows: 4 }];
  for (let t = from; t < to; t += MIN) lines.push(sample(t, Math.min(t + MIN, to)));
  return lines;
}

test('Chicago regular RTH boundaries across the November DST change and in summer', () => {
  for (const [date, open, close] of [
    ['2026-10-30', '13:30', '20:00'], ['2026-11-02', '14:30', '21:00'], ['2026-07-06', '13:30', '20:00']
  ]) {
    const w = rthWindowFor(ms(date + 'T12:00:00Z'));
    assert.equal(w.openMs, ms(`${date}T${open}:00Z`)); assert.equal(w.closeMs, ms(`${date}T${close}:00Z`));
    assert.equal(w.date, date); assert.equal(w.weekday, true);
  }
  assert.equal(rthWindowFor(NaN), null);
  assert.equal(rthWindowFor(ms('2026-10-31T13:00:00Z')).weekday, false);
});

test('an early default run continues to close; explicit short diagnostics stay short', () => {
  assert.equal(enduranceEndMs(OPEN - 20 * MIN, 6.5), CLOSE);
  assert.equal(enduranceEndMs(OPEN - 20 * MIN, 7), CLOSE + 10 * MIN);
  assert.equal(enduranceEndMs(OPEN - 20 * MIN, 0.25), OPEN - 5 * MIN);
  for (const hours of [0, -1, NaN, Infinity]) assert.throws(() => enduranceEndMs(OPEN, hours));
});

test('the real summary requires all of 08:30–15:00, not just 6.5 elapsed hours', () => {
  const full = summarize(run());
  assert.equal(full.complete, true); assert.equal(full.acceptance, true);
  assert.equal(full.coverage.coveredMs, 390 * MIN);
  assert.equal(full.judged.minutes, 390, 'twenty quiet pre-open minutes are not used to dilute RTH budgets');
  const early = summarize(run(OPEN - 20 * MIN, CLOSE - 20 * MIN)); // 08:10–14:40, exactly 6.5 h
  assert.equal(early.hours, 6.5); assert.equal(early.complete, false); assert.equal(early.acceptance, false);
  assert.equal(enduranceExitCode(early), 1); assert.ok(early.coverage.reasons.includes('sampling did not cover through 15:00 CT'));
  assert.equal(early.verdicts.some(v => v.status === 'PASS'), false, 'ineligible reports cannot leak PASS evidence');
  const late = summarize(run(OPEN + MIN, CLOSE + MIN)); // 08:31–15:01, also 6.5 h
  assert.equal(late.complete, false); assert.match(late.coverage.reasons.join(' '), /started after/);
  const offline = run(); offline[0].label = 'container';
  assert.equal(summarize(offline).acceptance, false, 'synthetic/offline labels never establish desk acceptance');
});

test('missing, duplicated and out-of-order samples cannot be hidden by summed elapsed time', () => {
  for (const mutate of [
    a => a.splice(100, 1),
    a => a.splice(100, 0, a[99]),
    a => { [a[100], a[101]] = [a[101], a[100]]; },
    a => { a[100] = { ...a[100], sinceMs: a[100].sinceMs - 1000 }; },
    a => { a[100] = { ...a[100], elapsedMs: NaN }; },
    a => { a[100] = { ...a[100], sinceMs: String(a[100].sinceMs) }; }
  ]) {
    const lines = run(); mutate(lines);
    const s = summarize(lines); assert.equal(s.complete, false); assert.equal(s.acceptance, false); assert.equal(enduranceExitCode(s), 1);
  }
  const sparse = [{ kind: 'start', atMs: OPEN, everyS: 60, label: 'desk' }, sample(OPEN, CLOSE)];
  assert.match(summarize(sparse).coverage.reasons.join(' '), /two requested/);
  sparse[0].everyS = 23400;
  const coarse = summarize(sparse);
  assert.equal(coarse.acceptance, false); assert.equal(coarse.complete, false); assert.equal(enduranceExitCode(coarse), 1);
  assert.match(coarse.coverage.reasons.join(' '), /at most 60 seconds/);
});

test('RTH percentile filtering retains the pre-open recorder and heartbeat baselines', () => {
  for (const field of ['recorder', 'heartbeatLost']) {
    const lines = run();
    for (const s of lines.filter(s => s.kind === 'sample' && s.atMs >= OPEN + MIN)) {
      if (field === 'recorder') s.hub.recorder.failures = 1; else s.hub.heartbeatLost = 1;
    }
    const s = summarize(lines);
    assert.equal(s.coverage.complete, true); assert.equal(s.judged.minutes, 390);
    assert.equal(s.judged.loss.status, 'FAIL');
    assert.equal(field === 'recorder' ? s.judged.loss.recorderFailures : s.judged.loss.heartbeatExits, 1);
    assert.equal(enduranceExitCode(s), 1);
  }
});

test('a truncated close, weekend, aborted run, error or multiple starts never qualifies', () => {
  assert.equal(summarize(run(OPEN, CLOSE - 1)).complete, false, 'no three-minute duration rounding allowance at the close');
  const weekend = run(OPEN + 86400e3, CLOSE + 86400e3);
  assert.equal(summarize(weekend).acceptance, false);
  for (const tail of [
    { kind: 'abort', atMs: CLOSE, validUntilMs: CLOSE, reason: 'BROWSER-FAILED', detail: 'closed' },
    { kind: 'error', atMs: CLOSE, error: 'metrics unavailable' },
    { kind: 'start', atMs: OPEN, label: 'desk' }
  ]) { const s = summarize([...run(), tail]); assert.equal(s.complete, false); assert.equal(s.acceptance, false); assert.equal(enduranceExitCode(s), 1); }
  assert.equal(rthCoverage(null, []).complete, false);
  assert.equal(summarize([{ kind: 'start', atMs: OPEN, label: 'desk' }]).acceptance, false);
});

test('summary CLI returns failure and writes NOT ACCEPTANCE for an early-ending run', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-endurance-coverage-'));
  try {
    const lines = run(OPEN - 20 * MIN, CLOSE - 20 * MIN); lines[0].store = dir;
    const file = join(dir, 'endurance.ndjson');
    await writeFile(file, lines.map(l => JSON.stringify(l)).join('\n') + '\n');
    const result = await new Promise(resolve => execFile(process.execPath, ['scripts/acceptance/endurance.mjs', 'summary', file], { windowsHide: true }, (error, stdout, stderr) => resolve({ code: error?.code ?? 0, stdout, stderr })));
    assert.equal(result.code, 1, result.stderr);
    const saved = JSON.parse(await readFile(join(dir, 'summary.json'), 'utf8'));
    assert.equal(saved.acceptance, false); assert.equal(saved.complete, false);
    assert.match(await readFile(join(dir, 'summary.md'), 'utf8'), /NOT ACCEPTANCE/);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

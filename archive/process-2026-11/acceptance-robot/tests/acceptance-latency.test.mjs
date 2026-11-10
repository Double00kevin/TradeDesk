// fix/live-harness-oom, problem 2: live data latency (BUD-DATALAT) is DEFINED from the hub's receive time ("hub receive →
// painted"), but the hook measures from the source line's receive time (T field 10) — which the Rithmic bridge fills from the
// Rithmic system's own time stamp (scripts/rithmic_bridge/Worker.cs: Clock.Us(x.Ssboe, x.Usecs)). Delay before the hub received
// the line (Rithmic, R|Trader Pro, the bridge) was therefore reported as desk latency. The harness now keeps the slow samples
// whole and measures them again from the recording's hub receive time; the split is reported.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { spawnSync } from 'node:child_process';
import { histogram } from '../scripts/acceptance/lib/budgets.mjs';
import { dataLatencyOf, hubReceiveTimes, judgeSamples } from '../scripts/acceptance/lib/measure.mjs';

const H = Date.UTC(2026, 9, 22, 15) * 1000, ID = 'rithmic|CME:ESZ6';
const T = (recv, f10, price, size) => [recv, 'T', 'CME:ESZ6', 'U', f10 - 300, price, size, 'B', 'A', 'P', '', f10, 0, 0, 0];

test('hook: a drawn print gives its source → draw and page → draw latency; one over 100 ms is also kept whole', () => {
  const r = spawnSync(process.execPath, ['--import', './tests/helpers/ts.mjs', '--input-type=module', '-e', `
    globalThis.window = globalThis; globalThis.location = { search: '?acceptance=1' };
    const timers = []; globalThis.requestAnimationFrame = () => 0; window.setInterval = fn => { timers.push(fn); return timers.length; }; window.clearInterval = () => {};
    globalThis.document = { addEventListener() {}, title: 't' };
    const handlers = [], store = { id: '${ID}', version: 7 }; let drawn = null;
    window.tradedesk = { conn: { on: fn => handlers.push(fn) }, stores: { stores: new Map([['${ID}', store]]) },
      workspace: { hosts: new Map(), panels: new Map([['p', { state: () => ({ marketId: '${ID}' }), rendered: () => drawn }]]) } };
    await import('./src/desk/acceptance-hook.ts');
    const h = window.__tdAcceptance, run = () => timers.forEach(f => f());
    // The store applies a tick before the hook's handler runs (it subscribed first); a panel draws in a later frame.
    const tick = ageMs => { store.version++; for (const f of handlers) f({ t: 'tick', id: '${ID}', from: 3, meta: [[2, '', '', (Date.now() - 9000) * 1000, ''], [3, '', '', (Date.now() - ageMs) * 1000, '']] }); };
    const frame = () => { const t0 = performance.now(); while (performance.now() - t0 < 2) {} drawn = { version: store.version, at: performance.now() }; };
    tick(1500); frame(); run();   // drawn: 1.5 s after its source time
    tick(20); frame(); run();     // fast
    tick(30); run();              // not drawn yet: pending
    const s = h.metrics.snapshot(true).dataLatency;
    console.log(JSON.stringify({ n: s.n, samples: s.samples, page: s.page, slow: s.slow, pending: s.pending, slowMs: s.slowMs }));`], { cwd: new URL('..', import.meta.url), encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  const s = JSON.parse(r.stdout.trim());
  assert.equal(s.n, 2); assert.equal(s.pending, 1); assert.equal(s.slowMs, 100);
  assert.ok(Math.abs(s.samples[0] - 1500) < 50 && Math.abs(s.samples[1] - 20) < 50, 'only the newest appended print of a tick (index ≥ from) is measured: ' + s.samples);
  assert.equal(s.page.n, 2); assert.ok(s.page.samples.every(x => x >= 0 && x < 50), 'page latency: tick arrival → draw');
  assert.equal(s.slow.length, 1); assert.equal(s.slow[0][0], ID);
  const [, receiveUs, drawMs] = s.slow[0]; assert.equal(drawMs - receiveUs / 1000, s.samples[0], 'a slow row gives back exactly its sample');
});

test('hub receive times: each slow sample\'s print is found in the recording by market and field 10; latency judged from the hub', async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-lat-'));
  try {
    // Recording: field 10 (Rithmic's stamp) and the hub's receive prefix. Print a: 1.9 s before the hub received it (upstream
    // backlog); b: 20 ms; c: a history row with the same field 10 as d (never matched); d: live.
    const lines = [T(H + 1_920_000, H + 20_000, 6000, 1), T(H + 2_000_000, H + 1_980_000, 6000.25, 2), [H + 2_100_000, 'BB', 'CME:ESZ6', 'B', 6000, 5, 1, 0, H + 2_090_000, 'U'],
      [H + 2_200_000, 'T', 'CME:ESZ6', 'H', H, 5999, 1, 'S', '', '', '', H + 2_150_000, 0, 0, 7], T(H + 2_300_000, H + 2_150_000, 6000.5, 1)];
    const dir = join(root, '2026-10-22', 'rithmic', 'CME_ESZ6'); await mkdir(dir, { recursive: true });
    await writeFile(join(dir, '15.ndjson.gz'), gzipSync(lines.map(l => JSON.stringify(l)).join('\n') + '\n'));
    const drawA = (H + 1_960_000) / 1000, drawD = (H + 2_350_000) / 1000, drawX = (H + 3_000_000) / 1000; // a drawn 40 ms after the hub had it
    const slow = [[ID, H + 20_000, drawA, drawA - 5], [ID, H + 2_150_000, drawD, drawD - 5], [ID, H + 2_500_000, drawX, drawX - 5]]; // the last is not recorded
    const fast = [30, 40, 50, 60, 70, 80, 90, 95, 25, 35, 45, 55, 65, 75, 85, 33, 44];
    const values = [...fast, ...slow.map(([, us, d]) => d - us / 1000)];
    const sample = { kind: 'sample', atMs: H / 1000, sinceMs: H / 1000 - 60e3, elapsedMs: 60e3, windows: [], heaps: [], hub: null, log: null,
      dataLatencyHist: histogram(values), pageLatencyHist: histogram(values.map(() => 4)), dataLatencySlow: slow, dataLatencySlowMs: 100, dataLatencyDropped: 3, dataLatencyPending: 1 };
    const rx = await hubReceiveTimes(root, [sample]);
    assert.deepEqual([...rx], [[ID + '|' + (H + 20_000), H + 1_920_000], [ID + '|' + (H + 2_150_000), H + 2_300_000]]);
    const src = dataLatencyOf([sample]), hub = dataLatencyOf([sample], rx);
    assert.equal(src.source.p99, 2000, 'source → draw: the 1.94 s sample, reported as its 250 ms bin\'s upper edge');
    assert.equal(hub.matched, 2); assert.equal(hub.unmatched, 1); assert.equal(hub.dropped, 3); assert.equal(hub.slowSamples, 3);
    assert.deepEqual([hub.upstream.n, hub.upstream.max], [2, 1900]);
    const judged = judgeSamples([sample], { hubRecv: rx });
    assert.equal(judgeSamples([sample])['BUD-DATALAT'].status, 'FAIL', 'from field 10: p99 2000 ms');
    assert.equal(judged['BUD-DATALAT'].n, values.length);
    // From the hub: a → 40 ms, d → 50 ms, the unrecorded one stays at its source value (500 ms bin): p99 = that sample.
    assert.equal(judged['BUD-DATALAT'].p95, 95); assert.equal(judged['BUD-DATALAT'].p99, 500);
    assert.equal(judged['BUD-DATALAT'].status, 'PASS');
    assert.equal(judged['BUD-DATALAT'].page.p99, 4);
  } finally { await rm(root, { recursive: true, force: true }); }
});

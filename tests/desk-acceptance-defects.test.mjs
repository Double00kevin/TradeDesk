// fix/acceptance-defects: defects found by the October 22 acceptance batches (D1–D3, O1, O2). Expected values are worked
// out by hand from the rules (DEFINITIONS F08.05, docs/CHART.md session-start markers, docs/DOM.md data clock), not from
// the implementation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtemp, rm, stat, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { OrderMirror, orderDeltaBars } from '../src/core/orderfeed.mjs';
import { deepDelta } from '../src/core/deepdelta.mjs';
import { Tape } from '../src/core/tape.mjs';
import './helpers/ts.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const S = 1e6, M = 60 * S;
const pause = ms => new Promise(r => setTimeout(r, ms));
const mirrorOf = (fromUs, throughUs, base = [], rows = []) => { const o = new OrderMirror(); o.reset({ from: fromUs, through: throughUs, base, rows }); return o; };

// ---- D1: Deep Delta "Order" size ranges filter an add by the quantity added --------------------------------------------
test('D1 Order unit: a size range filters an add by the quantity added, not the order\'s new size; a pull by its size before', () => {
  // Bar [0, 60 s). Resting at the start: bid order "big" of 50, ask order "small" of 3.
  // 10 s: 2 more onto "big" (size 50 → 52, added 2)        → small add (2), bid +2
  // 20 s: 20 more onto "small" (size 3 → 23, added 20)      → large add (20), ask +20 (delta −20)
  // 30 s: 12 pulled from "big" (52 → 40)                    → pull of an order of 52 (large), bid −12
  // 40 s: new bid order "n" of 4                             → small add (4), bid +4
  const base = [['big', 0, 100, 50, 0], ['small', 1, 101, 3, 0]];
  const rows = [[1, 'C', 10 * S, 'big', 0, 100, 52, 2, 0, 0, 0], [2, 'C', 20 * S, 'small', 1, 101, 23, 20, 0, 0, 0],
    [3, 'C', 30 * S, 'big', 0, 100, 40, -12, 0, 12, 0], [4, 'A', 40 * S, 'n', 0, 99, 4, 4, 0, 0, 40 * S]];
  const mirror = mirrorOf(0, 120 * S, base, rows), bars = [{ start: 0, first: -1, last: -1 }, { start: M, first: -1, last: -1 }];
  // Large orders [10, no max): the 20 added (ask, −20) and the pull from an order of 52 (bid −12): delta −12 − 20 = −32.
  // Path: 0 → −20 (20 s) → −32 (30 s). The 2-lot add onto the 50 is not large (it was counted as 52 before the fix).
  assert.deepEqual(orderDeltaBars(bars, mirror, { min: 10, max: 0 })[0], { delta: -32, max: 0, min: -32, unknown: 0, buy: -12, sell: 20 });
  // Small orders [1, 10): the 2 added onto the big order and the new 4: +6 (the 20-lot add onto a 3 is not small).
  assert.deepEqual(orderDeltaBars(bars, mirror, { min: 1, max: 10 })[0], { delta: 6, max: 6, min: 0, unknown: 0, buy: 6, sell: 0 });
  // No range: every row (+2 −20 −12 +4 = −26).
  assert.equal(orderDeltaBars(bars, mirror)[0].delta, -26);
  // Through the study (ranges mode) the same answer.
  const tape = new Tape(64); tape.orders = mirror;
  const r = deepDelta(bars, tape, { mode: 'ranges', input: 'order', ranges: [{ enabled: true, min: 10, max: 0 }, { enabled: true, min: 1, max: 10 }] });
  assert.deepEqual([r.series[0][0].delta, r.series[1][0].delta], [-32, 6]);
});
test('D1 Order unit: the DEFINITIONS F08.05 validation example (ranges [5, ∞) and [1, 5))', () => {
  // 10:00:10 bid add 7; 10:00:40 the same bid −3 pulled; 10:00:50 ask add 5; 10:01:20 bid add 4; 10:02:05 bid add 9 (forming bar).
  const rows = [[1, 'A', 10 * S, 'b1', 0, 100, 7, 7, 0, 0, 10 * S], [2, 'C', 40 * S, 'b1', 0, 100, 4, -3, 0, 3, 10 * S],
    [3, 'A', 50 * S, 'a1', 1, 101, 5, 5, 0, 0, 50 * S], [4, 'A', 80 * S, 'b2', 0, 99, 4, 4, 0, 0, 80 * S], [5, 'A', 125 * S, 'b3', 0, 98, 9, 9, 0, 0, 125 * S]];
  const mirror = mirrorOf(0, 130 * S, [], rows), bars = [0, M, 2 * M].map(start => ({ start, first: -1, last: -1 })), ends = [M, 2 * M, null];
  assert.deepEqual(orderDeltaBars(bars, mirror, null, ends).map(x => x && x.delta), [-1, 4, null]);
  assert.deepEqual(orderDeltaBars(bars, mirror, { min: 5, max: 0 }, ends).map(x => x && x.delta), [-1, 0, null]);
  assert.deepEqual(orderDeltaBars(bars, mirror, { min: 1, max: 5 }, ends).map(x => x && x.delta), [0, 4, null]);
});

// ---- D2: chart session breaks at the reset segments ---------------------------------------------------------------------
function breakXs(Chart, sessionMode, bars) {
  const xs = [], ctx = { strokeStyle: '', setLineDash() {}, beginPath() {}, moveTo(x) { xs.push(x); }, lineTo() {}, stroke() {} };
  const self = { ctx, bars, config: { spec: { kind: 'time', seconds: 60 }, sessionMode, sessionWindow: { from: '08:30', to: '15:00' } },
    store: { inst: { exchange: 'CME', root: 'ES', symbol: 'ESZ6' } }, view: { spacing: 10 }, layout: { plot: { h: 100 } }, x: i => i * 10,
    sessionMemo: new Map(), sessionMemoSize: 0, sessKeyInst: undefined, sessKeyValue: 'CME', lastSeg: {} };
  self.sessKeyNow = Chart.prototype.sessKeyNow; self.sessKey = Chart.prototype.sessKey; self.memoSegment = Chart.prototype.memoSegment;
  self.sessionOf = s => self.memoSegment(s, 'eth'); self.segmentOf = s => self.memoSegment(s, self.config.sessionMode); // the instance fields
  Chart.prototype.drawSessionBreaks.call(self, 0, bars.length - 1);
  return xs.map(x => Math.round((x - 0.5 + 5) / 10)); // back to bar indexes (x = i·10 − spacing/2, rounded, + 0.5)
}
test('D2 chart: session breaks are drawn at the reset segment boundaries (RTH split: the 08:30 CT open), as VWAP / CVD reset', async () => {
  const { Chart } = await import('../src/desk/chart/chart.ts');
  // Monday 2026-10-12 (CDT, UTC−5): one-minute bars 08:00–08:59 CT = 13:00–13:59 UTC. Bar 30 opens at 08:30 CT (RTH open).
  const t0 = Date.UTC(2026, 9, 12, 13, 0) * 1000, bars = Array.from({ length: 60 }, (_, i) => ({ start: t0 + i * M }));
  assert.deepEqual(breakXs(Chart, 'rth', bars), [30], 'RTH split: one break at the 08:30 CT bar');
  assert.deepEqual(breakXs(Chart, 'eth', bars), [], 'ETH: no reset inside the trading session, no break');
  // Across the CME daily break: bars 15:50–16:00 CT and 17:00–17:09 CT (20:50 UTC …). ETH and RTH both reset at 17:00;
  // the RTH split also resets at 15:00 (not in this range).
  const a = Date.UTC(2026, 9, 12, 20, 50) * 1000, b = Date.UTC(2026, 9, 12, 22, 0) * 1000;
  const across = [...Array.from({ length: 10 }, (_, i) => ({ start: a + i * M })), ...Array.from({ length: 10 }, (_, i) => ({ start: b + i * M }))];
  assert.deepEqual(breakXs(Chart, 'eth', across), [10]);
  assert.deepEqual(breakXs(Chart, 'rth', across), [10]);
});

// ---- D3: DOM data clock in replay: the later of the store's replay position and the hub's replay clock ------------------
test('D3 DOM data clock: a replay takes the store\'s replay position over a lagging hub status clock, the hub clock for a quiet market; live the wall clock', async () => {
  const { domClockUs, profileFromUs } = await import('../src/desk/dom.ts');
  const wall = Date.UTC(2026, 9, 22, 18, 0); // ms
  const at = Date.UTC(2026, 9, 12, 14, 5) * 1000, statusLag = at - 4 * S; // hub status sent 4 s earlier
  assert.equal(domClockUs('replay-r1|CME:ESZ6', at, statusLag, wall), at, 'replay: the store position wins over the status clock');
  assert.equal(domClockUs('replay-r1|CME:ESZ6', null, statusLag, wall), statusLag, 'replay before the store has a position: the status clock');
  assert.equal(domClockUs('replay-r1|CME:ESZ6', null, null, wall), wall * 1000);
  assert.equal(domClockUs('rithmic|CME:ESZ6', at, statusLag, wall), wall * 1000, 'live: the wall clock');
  assert.equal(domClockUs(null, null, null, wall), wall * 1000);
  // A quiet replay market (no message since its last one, so no newer replayAt): the hub's replay clock moved on — it is used,
  // so staleness and resets still follow the replay (desk-dom-step6b "stale — no book update for 6 s").
  assert.equal(domClockUs('replay-r1|CME:ESZ6', at, at + 6 * S, wall), at + 6 * S);
  // A "reset" profile set at the replay clock starts there (not 4 s earlier, which would count prints from before the reset).
  const p = { id: 'p1', kind: 'volume', scope: 'reset', resetUs: domClockUs('replay-r1|CME:ESZ6', at, statusLag, wall) };
  assert.equal(profileFromUs(p, at - 3600 * S, 'CME', at), at);
});

// ---- O1: replay status chips are marked REPLAY --------------------------------------------------------------------------
test('O1 status bar: a replay market\'s state chip reads "REPLAY …" with a hover saying it is recorded data; live chips unchanged', async () => {
  const { stateChip } = await import('../src/desk/market-state.ts');
  const st = { state: 'open', phase: 'regular', reason: null, tradeDate: '2026-10-12', source: 'calendar', notes: [] };
  const rep = stateChip('replay-r1|CME:ESZ6', 'ESZ6', st), live = stateChip('rithmic|CME:ESZ6', 'ESZ6', st);
  assert.equal(rep.text, 'REPLAY ESZ6 open · regular'); assert.equal(rep.replay, true); assert.match(rep.title, /^REPLAY — recorded data .*not live/);
  assert.equal(live.text, 'ESZ6 open · regular'); assert.equal(live.replay, false); assert.doesNotMatch(live.title, /REPLAY/);
  assert.ok(!rep.text.startsWith('ESZ6 '), 'a live-chip reader (startsWith symbol) never picks the replay chip');
});

// ---- O2: an isolated hub's tool store follows TRADEDESK_DESK_RUNTIME ----------------------------------------------------
test('O2 hub: with TRADEDESK_DESK_RUNTIME the tool store and catalog live in that runtime, never in the live runtime', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-iso-tools-'));
  const id = 'iso-probe-' + Math.random().toString(36).slice(2, 10).replace(/[^a-z0-9]/g, 'a');
  const port = 20000 + Math.floor(Math.random() * 20000), base = `http://127.0.0.1:${port}`;
  const hub = spawn(process.execPath, ['server/hub.mjs'], { cwd: repo, env: { ...process.env, TRADEDESK_PORT: String(port), TRADEDESK_DESK_RUNTIME: runtime, TRADEDESK_DESK_AUTOCONNECT: '0' }, stdio: ['ignore', 'pipe', 'pipe'] });
  let err = ''; hub.stderr.on('data', b => err += b);
  try {
    let up = false; for (let i = 0; i < 150 && !up; i++) { try { up = (await fetch(base + '/api/health')).ok; } catch { await pause(100); } }
    assert.ok(up, 'hub up: ' + err);
    const manifest = { id, title: 'Isolation probe', version: '1.0.0', apiVersion: 1, entry: 'bundle.js', delivery: 'latest', settings: [] };
    const r = await fetch(base + '/api/tools/install', { method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json', 'X-TradeDesk-Tools': '1' },
      body: JSON.stringify({ id, manifest: JSON.stringify(manifest), bundle: 'export function mount(){return{destroy(){}}}', trust: 'untrusted' }) });
    assert.equal(r.status, 200, await r.clone().text());
    assert.ok((await stat(join(runtime, 'tool-store', id))).isDirectory(), 'stored in the isolated runtime');
    assert.match(await readFile(join(runtime, 'tools', id, 'bundle.js'), 'utf8'), /mount/, 'active copy in the isolated runtime');
    assert.ok((await (await fetch(base + '/api/catalog')).json()).tools.some(t => t.id === id), 'the catalog reads the same folder');
    await assert.rejects(stat(join(repo, 'runtime', 'tool-store', id)), { code: 'ENOENT' }, 'nothing written to the live runtime tool store');
    await assert.rejects(stat(join(repo, 'runtime', 'tools', id)), { code: 'ENOENT' });
  } finally {
    const exited = hub.exitCode !== null || hub.signalCode !== null ? Promise.resolve() : new Promise(r => hub.once('exit', r));
    hub.kill(); await exited; await rm(runtime, { recursive: true, force: true });
  }
});

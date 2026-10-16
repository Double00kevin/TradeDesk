// Order-flow signal detectors (our implementation): hand-built sequences plus a check
// against the simulator's ground truth (it knows which resting orders are icebergs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { Market } from '../server/desk/market.mjs';
import { Simulator } from '../server/desk/simulator.mjs';

const K = 'CME:ESZ6';
const px = tick => tick * 0.25;
const T = (time, tick, size, side, agg = '', passive = '') => ['T', K, 'U', time, px(tick), size, side, agg, passive, '', time, 0, 0, 0];
const D = (op, side, tick, size, id, prio, time) => ['D', K, op, side, px(tick), size, id, String(prio), null, time, 'U'];

function market(options) { const m = new Market(K, { signals: options }); m.apply(['QI', K, 0, 0, [[px(100), 10, 1]], [[px(101), 20, 1]]]); m.apply(['DE', K, 0]); return m; }

test('iceberg: fills beyond the displayed size and a same-id replenishment are flagged once and grow', () => {
  const m = market();
  m.apply(D('N', 'B', 100, 10, 'X1', 1, 1));
  m.apply(T(2, 100, 10, 'S', 'A1', 'X1')); m.apply(D('C', 'B', 100, 0, 'X1', 1, 2));
  assert.equal(m.signals.list.length, 0); // filled exactly what it showed: not hidden yet
  m.apply(D('C', 'B', 100, 10, 'X1', 9, 3)); // replenished at the back of the queue
  m.apply(T(4, 100, 6, 'S', 'A2', 'X1'));
  const ice = m.signals.list.filter(s => s.kind === 'iceberg');
  assert.equal(ice.length, 1);
  assert.deepEqual([ice[0].tick, ice[0].side, ice[0].size, ice[0].detail.shown, ice[0].detail.reloads], [100, 1, 16, 10, 1]);
  // A plain order that is partly cancelled and partly filled is never an iceberg.
  m.apply(D('N', 'A', 104, 8, 'Y1', 2, 5)); m.apply(D('C', 'A', 104, 3, 'Y1', 2, 6)); m.apply(T(7, 104, 3, 'B', 'A3', 'Y1'));
  assert.equal(m.signals.list.filter(s => s.kind === 'iceberg').length, 1);
});

test('sweep: one aggressive order through 3+ levels; stop run when it takes the session extreme', () => {
  const m = market({ absorption: 1e9 });
  m.apply(T(1, 102, 1, 'B', 'P0')); m.apply(T(2, 100, 1, 'S', 'P1')); // session range 100..102
  m.apply(T(10, 101, 4, 'B', 'A9')); m.apply(T(10, 102, 3, 'B', 'A9')); m.apply(T(10, 103, 5, 'B', 'A9'));
  m.apply(T(11, 103, 1, 'S', 'B1')); // next aggressor closes the group
  const sweeps = m.signals.list.filter(s => s.kind === 'sweep');
  assert.equal(sweeps.length, 1);
  assert.deepEqual([sweeps[0].side, sweeps[0].size, sweeps[0].detail.levels, sweeps[0].detail.from, sweeps[0].detail.to, sweeps[0].detail.stopRun], [1, 12, 3, 101, 103, true]);
  // Without aggressor ids, same timestamp + side groups the prints.
  m.apply(T(20, 103, 1, 'S')); m.apply(T(20, 102, 1, 'S')); m.apply(T(20, 101, 1, 'S')); m.apply(T(21, 101, 1, 'B'));
  assert.equal(m.signals.list.filter(s => s.kind === 'sweep').length, 2);
  assert.equal(m.signals.list.at(-1).detail.stopRun, false);
});

test('absorption: threshold volume into a level that holds; marked broken when price trades through', () => {
  const m = market({ absorption: 50 });
  for (let i = 0; i < 6; i++) m.apply(T(1e6 + i, 101, 10, 'B', 'A' + i));
  let abs = m.signals.list.filter(s => s.kind === 'absorption');
  assert.equal(abs.length, 1);
  assert.deepEqual([abs[0].tick, abs[0].side, abs[0].size, abs[0].detail.shown, abs[0].detail.broken], [101, -1, 60, 20, false]);
  m.apply(T(2e6, 102, 1, 'B', 'Z'));
  assert.equal(abs[0].detail.broken, true);
  // Volume spread over more than the window does not accumulate.
  for (let i = 0; i < 6; i++) m.apply(T(30e6 + i * 11e6, 99, 10, 'S', 'S' + i));
  assert.equal(m.signals.list.filter(s => s.kind === 'absorption').length, 1);
});

test('flush carries changed signals and book speed; snapshot carries all', () => {
  const m = market({ absorption: 5 });
  m.flush();
  m.apply(T(1, 101, 6, 'B', 'Q'));
  const out = m.flush();
  assert.equal(out.signals.length, 1); assert.equal(m.snapshot().signals.length, 1);
  m.apply(['Q', K, 'B', px(99), 5, 1, 0, 'S', 'U', 1]);
  m.sampleHeat(1000); for (let i = 0; i < 10; i++) m.apply(['Q', K, 'B', px(99), 5 + i, 1, 0, 'S', 'U', 2]);
  const col = m.sampleHeat(1500); assert.equal(col.e, 20); // 10 updates in 0.5 s
});

test('simulator ground truth: every iceberg flag is a real iceberg order; every replenished iceberg is found', () => {
  let now = Date.parse('2026-10-08T14:00:00Z') * 1000;
  const sim = new Simulator({ seed: 7, rate: 600, historyHours: 0, clock: () => now });
  const m = new Market(K, { signals: { icebergMinFilled: 1 } }); // flag even 1-lot tranches so recall is exact
  sim.onLine(line => { if (line[1] === K) m.apply(line); });
  sim.send({ op: 'sub', ex: 'CME', sym: 'ESZ6', id: 1 });
  const inst = sim.instruments.get(K), icebergs = new Set(), reloaded = new Set();
  for (const [id, o] of inst.orders) if (o.iceberg > 0) icebergs.add(id);
  const set = inst.orders.set.bind(inst.orders);
  inst.orders.set = (id, o) => { if (o.iceberg > 0) icebergs.add(id); return set(id, o); };
  // In the simulator only an iceberg reload changes an order's queue priority.
  const prio = new Map(); for (const [id, o] of inst.orders) prio.set(id, String(o.priority));
  sim.onLine(line => { if (line[0] !== 'D') return; if (line[2] === 'N') prio.set(line[6], line[7]); else if (line[2] === 'C' && prio.has(line[6]) && prio.get(line[6]) !== line[7]) { reloaded.add(line[6]); prio.set(line[6], line[7]); } });
  for (let s = 0; s < 600; s++) { now += 1e6; sim.pump(now); m.flush(); }
  const flagged = m.signals.list.filter(s => s.kind === 'iceberg').map(s => s.detail.order);
  assert.ok(flagged.length > 0, 'simulator should produce detectable icebergs');
  for (const id of flagged) assert.ok(icebergs.has(id), 'false iceberg ' + id);
  for (const id of reloaded) assert.ok(icebergs.has(id));
  const found = [...reloaded].filter(id => flagged.includes(id)).length;
  assert.ok(reloaded.size > 0 && found === reloaded.size, `reloaded icebergs found ${found}/${reloaded.size}`);
  const sweeps = m.signals.list.filter(s => s.kind === 'sweep');
  assert.ok(sweeps.length > 0);
  for (const s of sweeps) assert.ok(s.detail.levels >= 3);
});

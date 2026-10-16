// Server-side alert rules: each kind fires on the right data, once per occurrence, honours
// cooldown / once, never alerts on data that existed before the rule, and persists.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Market } from '../server/desk/market.mjs';
import { AlertEngine, normaliseRule } from '../server/desk/alerts.mjs';

const K = 'CME:ESZ6', ID = 'sim|' + K;
const T = (time, price, size, side, agg = '') => ['T', K, 'U', time, price, size, side, agg, '', '', time, 0, 0, 0];

async function setup(rule) {
  const dir = await mkdtemp(join(tmpdir(), 'td-alerts-')), fired = [];
  const engine = new AlertEngine(dir, { onFire: e => fired.push(e) });
  const m = new Market(K, { signals: { absorption: 1e9 } }); m.id = ID;
  const markets = new Map([[ID, m]]);
  await engine.upsert({ market: ID, ...rule });
  return { dir, engine, m, markets, fired, run: (now = Date.now()) => engine.evaluate(markets, now) };
}

test('price cross alerts on the crossing print only, not on history before the rule', async () => {
  const s = await setup({ kind: 'price', params: { price: 6500, direction: 'above' }, repeat: 'cooldown', cooldownSec: 0 });
  s.m.apply(T(1, 6501, 1, 'B')); // existed before the rule was armed
  s.run();
  s.m.apply(T(2, 6499.75, 1, 'S')); s.m.apply(T(3, 6500, 2, 'B')); s.m.apply(T(4, 6500.5, 1, 'B'));
  s.run();
  assert.equal(s.fired.length, 1); assert.match(s.fired[0].message, /up through 6500\.00/); assert.equal(s.fired[0].price, '6500.00');
  s.m.apply(T(5, 6499, 1, 'S')); s.run(); assert.equal(s.fired.length, 1); // 'above' ignores down-crosses
  await s.engine.idle(); await rm(s.dir, { recursive: true }); // the alert log append runs in the background
});

test('big trade groups prints of one aggressive order and waits for the order to finish', async () => {
  const s = await setup({ kind: 'bigTrade', params: { size: 50, side: 'buy' }, cooldownSec: 0 });
  s.run();
  s.m.apply(T(10, 6500, 30, 'B')); s.m.apply(T(10, 6500.25, 25, 'B'));
  s.run(); assert.equal(s.fired.length, 0); // same timestamp may still be printing
  s.m.apply(T(11, 6500.25, 60, 'S')); s.run();
  assert.equal(s.fired.length, 1); assert.match(s.fired[0].message, /BUY 55 lots in 2 prints/);
  // The alert-log append was started in the background by evaluate(); removing the folder before it finished
  // failed once with ENOTEMPTY on Windows (GPT's FIX4 review). idle() waits for it; the line is then on disk.
  assert.equal(s.engine.pending.size, 1);
  await s.engine.idle();
  assert.equal(s.engine.pending.size, 0);
  assert.deepEqual((await readFile(join(s.dir, 'desk', 'alerts-log.ndjson'), 'utf8')).trim().split('\n').map(l => JSON.parse(l).message), [s.fired[0].message]); await rm(s.dir, { recursive: true }); // the alert log append runs in the background
});

test('rolling delta fires once per excursion, re-arms when it clears; once-rules disable themselves', async () => {
  const s = await setup({ kind: 'delta', params: { windowSec: 10, threshold: 100, direction: 'either' }, repeat: 'once' });
  s.run();
  s.m.apply(T(1e6, 6500, 60, 'B')); s.run(); assert.equal(s.fired.length, 0);
  s.m.apply(T(2e6, 6500, 60, 'B')); s.run(); assert.equal(s.fired.length, 1);
  assert.equal(s.engine.rules[0].enabled, false);
  const saved = JSON.parse(await readFile(join(s.dir, 'desk', 'alerts.json'), 'utf8'));
  assert.equal(saved.rules.length, 1);
  await s.engine.idle(); await rm(s.dir, { recursive: true }); // the alert log append runs in the background
  const v = await setup({ kind: 'volume', params: { windowSec: 5, threshold: 10 }, cooldownSec: 0 });
  v.run();
  v.m.apply(T(1e6, 1, 12, 'B')); v.run(); v.m.apply(T(2e6, 1, 1, 'B')); v.run(); assert.equal(v.fired.length, 1);
  v.m.apply(T(20e6, 1, 1, 'B')); v.run(); v.m.apply(T(21e6, 1, 15, 'S')); v.run(); assert.equal(v.fired.length, 2);
  await v.engine.idle(); await rm(v.dir, { recursive: true }); // the alert log append runs in the background
});

test('cooldown suppresses repeats and skips the backlog', async () => {
  const s = await setup({ kind: 'bigTrade', params: { size: 10, side: 'any' }, cooldownSec: 60 });
  s.run(0);
  s.m.apply(T(1, 1, 10, 'B')); s.m.apply(T(2, 1, 10, 'S')); s.m.apply(T(3, 1, 1, 'S')); s.run(1000);
  assert.equal(s.fired.length, 1);
  s.m.apply(T(4, 1, 10, 'B')); s.m.apply(T(5, 1, 1, 'S')); s.run(30000); s.run(70000);
  assert.equal(s.fired.length, 1);
  s.m.apply(T(6, 1, 11, 'S')); s.m.apply(T(7, 1, 1, 'B')); s.run(80000);
  assert.equal(s.fired.length, 2);
  await s.engine.idle(); await rm(s.dir, { recursive: true }); // the alert log append runs in the background
});

test('stacked imbalance and order-flow signal alerts', async () => {
  const s = await setup({ kind: 'imbalance', params: { seconds: 60, ratio: 3, minVolume: 5, stack: 3, side: 'buy' }, cooldownSec: 0 });
  s.run();
  const t0 = 120e6;
  for (const [p, sell, buy] of [[6500, 2, 1], [6500.25, 1, 9], [6500.5, 1, 12], [6500.75, 2, 15]]) { if (sell) s.m.apply(T(t0, p, sell, 'S')); s.m.apply(T(t0 + 1, p, buy, 'B')); }
  s.run(); s.run();
  assert.equal(s.fired.length, 1); assert.match(s.fired[0].message, /stacked buy imbalance 6500\.25–6500\.75/);
  await s.engine.idle(); await rm(s.dir, { recursive: true }); // the alert log append runs in the background
  const g = await setup({ kind: 'signal', params: { signal: 'sweep', minSize: 5 }, cooldownSec: 0 });
  g.run();
  g.m.apply(T(1, 6500, 2, 'B', 'X')); g.m.apply(T(1, 6500.25, 2, 'B', 'X')); g.m.apply(T(1, 6500.5, 2, 'B', 'X')); g.m.apply(T(2, 6500.5, 1, 'S', 'Y'));
  g.run(); g.run();
  assert.equal(g.fired.length, 1); assert.match(g.fired[0].message, /sweep 6 lots/);
  await g.engine.idle(); await rm(g.dir, { recursive: true }); // the alert log append runs in the background
});

test('rules are validated', () => {
  assert.throws(() => normaliseRule({ kind: 'price', market: 'replay-1|CME:ESZ6', params: { price: 1 } }), /live or simulated/);
  assert.throws(() => normaliseRule({ kind: 'bigTrade', market: ID, params: { size: 0 } }), /Size/);
  assert.throws(() => normaliseRule({ kind: 'nope', market: ID }), /Unknown/);
  assert.equal(normaliseRule({ kind: 'volume', market: ID, params: { threshold: 5 } }).params.windowSec, 60);
});

test('history back-fill inserted before the cursor never alerts; a replaced market re-arms from now', async () => {
  const s = await setup({ kind: 'bigTrade', params: { size: 100, side: 'any' }, cooldownSec: 0 });
  for (let i = 0; i < 5; i++) s.m.apply(T(100e6 + i, 6400, 1, i % 2 ? 'B' : 'S'));
  s.run(); // armed at position 5
  s.m.openHistoryWindow(0);
  for (let i = 0; i < 20; i++) s.m.apply(['T', K, 'H', 10e6 + i, i === 7 ? 6390 : 6401, i === 7 ? 500 : 1, 'S', '', '', '', 0, 0, 0, 1]);
  s.m.mergeHistory();
  s.m.apply(T(200e6, 6400, 2, 'B')); s.m.apply(T(201e6, 6400, 1, 'S'));
  s.run(); assert.equal(s.fired.length, 0);
  s.m.apply(T(202e6, 6400, 150, 'B')); s.m.apply(T(203e6, 6400, 150, 'S')); s.m.apply(T(204e6, 6400, 1, 'B'));
  s.run(); assert.equal(s.fired.length, 2); // both orders fire with no cooldown
  const fresh = new Market(K); fresh.id = ID; s.markets.set(ID, fresh);
  s.run(); fresh.apply(T(300e6, 6400, 150, 'B')); fresh.apply(T(301e6, 6400, 1, 'S')); s.run();
  assert.equal(s.fired.length, 3);
  await s.engine.idle(); await rm(s.dir, { recursive: true }); // the alert log append runs in the background
});

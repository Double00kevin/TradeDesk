// Asset adapters (F17.04, docs/ADAPTERS.md): the simulator as the reference adapter, conformance failures with their
// stated reasons, and a second (scripted) adapter registered and offered with its own capabilities — no allowlist edited.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AdapterRegistry, checkAdapter, simAdapter, validateDeclaration, lineChecker } from '../server/desk/adapters.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { Simulator } from '../server/desk/simulator.mjs';
import { capabilityMatrix, declareSourceCapabilities, featureState } from '../src/core/capabilities.mjs';
import { makeConstantAdapter } from './fixtures/adapter-constant.mjs';

const pause = ms => new Promise(r => setTimeout(r, ms));
const fakeSocket = on => ({ bufferedAmount: 0, send(text) { on(JSON.parse(text)); }, close() {}, onmessage: null, onclose: null });

test('reference adapter: the simulator passes every conformance rule (trades, history, book image then deltas, MBO rebuild)', async () => {
  const r = await checkAdapter(simAdapter, { runMs: 1500 });
  assert.deepEqual(r.errors, []); assert.equal(r.ok, true);
  assert.ok(r.counts.trades > 0 && r.counts.history > 0 && r.counts.book > 0 && r.counts.mbo > 0, JSON.stringify(r.counts));
  assert.ok(simAdapter.create({}) instanceof Simulator, 'the reference adapter creates the desk\'s own Simulator');
});

test('scripted second adapter conforms (no side, no history, quotes only) and every broken variant fails with its stated reason', async () => {
  const good = await checkAdapter(makeConstantAdapter(), { runMs: 1000 });
  assert.deepEqual(good.errors, []);
  assert.equal(good.counts.trades, 10, '1 s of source time at one trade per 100 ms');
  const cases = {
    'delta-before-image': /^book delta before image for XTST:WIDGET \(A6/,
    'no-tick': /^no tick size for XTST:WIDGET before its first trade \(A5/,
    'side-unknown': /^side assigned though the adapter declares no aggressor side \(A8/,
    'out-of-order': /^out-of-order source time for XTST:WIDGET \(A7/,
    'undeclared-depth': /^undeclared capability used: depth \(A9/,
  };
  for (const [breakage, reason] of Object.entries(cases)) {
    const r = await checkAdapter(makeConstantAdapter({ breakage }), { runMs: 1000 });
    assert.equal(r.ok, false, breakage);
    assert.ok(r.errors.some(e => reason.test(e)), breakage + ': ' + JSON.stringify(r.errors));
  }
});

test('line rules by hand: unknown side must be "", MBO delta before its rebuild, history outside a request, missing HTE, off-grid price', () => {
  const a = { ...makeConstantAdapter({ depth: true }) }; a.capabilities = { ...a.capabilities, side: ['yes', 'x'], mbo: ['yes', 'x'], tradeHistory: ['yes', 'x'] };
  const c = lineChecker(a), key = 'XTST:WIDGET', t0 = 1_760_000_000_000_000;
  for (const l of [['S', 'connected', 'x', null], ['REF', 1, 0, ['XTST', 'WIDGET', '', '', '', '', '', 'USD', 10]], ['INC', 1, key, 0, [[null, 'None', null, 'None', 0.5, 1]]],
    ['T', key, 'U', t0, 100, 1, 'N', '', '', '', t0, 0, 0, 0], // invalid side value
    ['D', key, 'N', 'B', 99.5, 3, 'o1', '1', null, t0 + 1, 'U'], // MBO delta before rebuild
    ['T', key, 'H', t0 - 5, 100, 1, '', '', '', '', t0, 0, 0, 77], // history row, no request 77
    ['T', key, 'U', t0 + 2, 100.25, 1, 'B', '', '', '', t0, 0, 0, 0]]) c.feed(l); // off the 0.5 grid
  c.sent({ id: 9, op: 'trades', ex: 'XTST', sym: 'WIDGET' }); c.feed(['ACK', 9, 'trades', true, '']);
  const r = c.finish();
  const want = [/^invalid aggressor side "N"/, /^MBO delta before rebuild for XTST:WIDGET/, /^history row outside a request/, /^price off the tick grid of XTST:WIDGET/, /^no HTE for trades request 9/];
  for (const w of want) assert.ok(r.errors.some(e => w.test(e)), w + ' in ' + JSON.stringify(r.errors));
  assert.equal(r.errors.length, want.length, JSON.stringify(r.errors));
});

test('declarations: complete capability rows, reserved ids and API version are checked; the registry refuses duplicates', () => {
  const ok = makeConstantAdapter();
  assert.deepEqual(validateDeclaration(ok), []);
  const partial = { ...ok, capabilities: { ...ok.capabilities } }; delete partial.capabilities.mbo;
  assert.ok(validateDeclaration(partial).some(e => /capability mbo must be/.test(e)));
  assert.ok(validateDeclaration({ ...ok, id: 'sim' }).some(e => /reserved/.test(e)));
  assert.ok(validateDeclaration({ ...ok, id: 'replay-3' }).some(e => /invalid source id/.test(e)));
  assert.ok(validateDeclaration({ ...ok, api: 2 }).some(e => /unsupported adapter API 2/.test(e)));
  const reg = new AdapterRegistry();
  assert.deepEqual(reg.list().map(a => a.id), ['sim']);
  reg.register(ok); assert.throws(() => reg.register(ok), /already registered/);
  assert.equal(reg.describe('xconst').adapter.label, 'Scripted test source');
});

test('a registered adapter is a desk source: watched without any allowlist edit, its capabilities drive the matrix and features', async () => {
  const runtime = await mkdtemp(join(tmpdir(), 'td-adapter-'));
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { rate: 50, historyHours: 0.05 }, adapters: [makeConstantAdapter()] });
  try {
    await desk.start();
    const status = desk.status().sources.xconst;
    assert.equal(status.adapter.id, 'xconst'); assert.equal(status.capabilities.side[0], 'no');
    const replies = [], snaps = [];
    const client = desk.attach(fakeSocket(m => { if (m.t === 'reply') replies.push(m); else if (m.t === 'snapshot') snaps.push(m); }));
    await client.ws.onmessage(JSON.stringify({ op: 'watch', id: 'xconst|XTST:WIDGET', rid: 1 }));
    for (let i = 0; i < 40 && !(desk.markets.get('xconst|XTST:WIDGET')?.tape.length >= 3); i++) { await pause(50); desk.flush(); }
    assert.ok(replies[0]?.ok, JSON.stringify(replies[0]));
    const market = desk.markets.get('xconst|XTST:WIDGET');
    assert.equal(desk.sourceStatus.xconst.state, 'connected');
    assert.equal(market.inst.tickSize, 0.5);
    assert.ok(market.tape.length >= 3, 'trades arrived: ' + market.tape.length);
    for (let i = 0; i < market.tape.length; i++) assert.equal(market.tape.side[i], 0, 'unknown side stays unknown');
    // An unregistered source is still refused (not "any id goes").
    await client.ws.onmessage(JSON.stringify({ op: 'watch', id: 'nosuch|XTST:WIDGET', rid: 2 }));
    assert.match(replies.find(r => r.rid === 2).error, /Invalid instrument id/);
    // Browser side: the status feeds the matrix; footprint (needs side) is disabled with the adapter's own reason.
    assert.equal(capabilityMatrix('xconst', { exchange: 'XTST', symbol: 'WIDGET', type: 'Future' }).get('trades').state, 'unknown', 'before the declaration arrives');
    assert.equal(declareSourceCapabilities('xconst', status.capabilities), true);
    const mx = capabilityMatrix('xconst', { exchange: 'XTST', symbol: 'WIDGET', type: 'Future' });
    assert.equal(mx.get('trades').state, 'conditional', 'unknown exchange XTST: yes becomes conditional, as for every unknown exchange');
    assert.equal(featureState(mx, 'footprint').state, 'disabled');
    assert.match(featureState(mx, 'footprint').reason, /No aggressor side: every trade side is unknown/);
    assert.equal(featureState(mx, 'dom').state, 'disabled');
    assert.equal(declareSourceCapabilities('rithmic', status.capabilities), false, 'built-in tables are never replaced');
  } finally { await desk.stop(); await rm(runtime, { recursive: true, force: true }); }
});

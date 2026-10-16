// History back-fill conservation (Windows checkpoint finding, 2026-10-11): a desk restart's back-fill
// was recorded but replay dropped it (ES 8 / NQ 9 contracts). Expected values below are written by
// hand from the scenario, not computed by the code under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm } from 'node:fs/promises';
import { Tape, planHistory } from '../src/core/tape.mjs';
import { Market } from '../server/desk/market.mjs';
import { DeskService } from '../server/desk/service.mjs';
import { recordLines, allLines, temp, deskFor, shutdown, H13 } from './helpers/replay-fixtures.mjs';

const K = 'CME:ESZ6', base = H13 + 600e6; // 13:10:00 UTC
const T = (cb, ms, price, size, side, id) => ['T', K, cb, base + ms * 1000, price, size, side, '', '', '', base + ms * 1000, 0, 0, cb === 'H' ? 2 : 0, ...(id ? [id] : [])];
const INC = ['INC', 1, K, 0, [[0, 'None', 0, 'None', 0.25, 2]]];
const HTE = ['HTE', 2, K, 0];
const rowsOf = m => Array.from({ length: m.tape.length }, (_, i) => [(m.tape.time[i] - base) / 1000, m.tape.size[i], m.tape.side[i]]);
const replayer = () => new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' });
function play(lines) { const m = new Market(K), apply = replayer().replayLine(m); for (const l of lines) apply(l); return m; }

// First run: history 100/150 (150 arrives after the live 200), live 200, 300, 310.
const firstRun = [INC, T('H', 100, 6000, 1, 'B'), T('U', 200, 6000.25, 1, 'S'), T('H', 150, 6000, 2, 'S'), HTE, T('U', 300, 6000.25, 1, 'B'), T('U', 310, 6000.25, 2, 'B')];
// Desk restart: the new run's history covers the whole session. 310 comes back split in two (1+1, the same
// trade); 350 is seven genuine identical one-lots and 360 a 3-lot — both happened while the desk was down;
// 400 arrived live before the back-fill finished and is also in the history.
const restartHistory = [T('H', 400, 6000.75, 1, 'B'), T('H', 360, 6000.5, 3, 'S'), ...Array(7).fill(T('H', 350, 6000.5, 1, 'B')), T('H', 310, 6000.25, 1, 'B'), T('H', 310, 6000.25, 1, 'B'),
  T('H', 300, 6000.25, 1, 'B'), T('H', 200, 6000.25, 1, 'S'), T('H', 150, 6000, 2, 'S'), T('H', 100, 6000, 1, 'B')];
const EXPECTED = [[100, 1, 1], [150, 2, -1], [200, 1, -1], [300, 1, 1], [310, 2, 1], ...Array(7).fill([350, 1, 1]), [360, 3, -1], [400, 1, 1]];

test('restart back-fill in replay (recording without HTO): the gap is filled once, identical prints kept, split overlap not doubled', () => {
  const m = play([...firstRun, INC, T('U', 400, 6000.75, 1, 'B'), ...restartHistory, HTE]);
  assert.deepEqual(rowsOf(m), EXPECTED);
  assert.equal(m.tape.volume, 18); assert.equal(m.historyAmbiguous, 0); assert.equal(m.historyState, 'merged');
  assert.deepEqual(m.historyLast, { request: 2, rows: 15, inserted: 8, ambiguous: 0, sideConflicts: 0, result: 'ok' });
});

test('restart back-fill with recorded HTO lines: same result; a late INC or a GAP after HTE leaves no window loading', () => {
  const hto = ['HTO', K, 'subscribe', 0];
  const m = play([hto, ...firstRun, hto, T('U', 400, 6000.75, 1, 'B'), ...restartHistory, HTE, INC, ['GAP', K, 'output-backpressure']]);
  assert.deepEqual(rowsOf(m), EXPECTED);
  assert.equal(m.historyState, 'merged'); assert.equal(m.sawHistoryMarker, true);
  // The subscription's INC can arrive while its history is still coming in: the recorded window stands.
  const m2 = play([hto, ...firstRun, hto, T('U', 400, 6000.75, 1, 'B'), ...restartHistory.slice(0, 4), INC, ...restartHistory.slice(4), HTE]);
  assert.deepEqual(rowsOf(m2), EXPECTED);
});

test('older recording: an INC with no history after it opens nothing (no stuck loading state)', () => {
  const m = play([...firstRun, INC, T('U', 400, 6000.75, 1, 'B')]);
  assert.equal(m.historyState, 'merged'); assert.equal(m.tape.length, 6);
});

test('reconnect gap (GAP recovery) in an older recording: rows between the last trade and the next live trade are inserted there', () => {
  const m = play([INC, T('U', 100, 6000, 1, 'B'), T('U', 200, 6000, 1, 'B'), ['GAP', K, 'output-backpressure'], T('U', 500, 6000, 4, 'S'),
    T('H', 200, 6000, 1, 'B'), T('H', 250, 6000, 2, 'B'), T('H', 250, 6000, 2, 'B'), T('H', 500, 6000, 4, 'S'), T('H', 600, 6000, 9, 'B'), HTE]);
  // 250 ×2 fill the gap; 200 and 500 are already held; 600 is after the first live trade (live has or will have it).
  assert.deepEqual(rowsOf(m), [[100, 1, 1], [200, 1, 1], [250, 2, 1], [250, 2, 1], [500, 4, -1]]);
});

test('planHistory: a split print plus a genuine extra print inserts exactly the missing quantity; an impossible split inserts nothing; both are counted ambiguous', () => {
  const t = new Tape(); t.push(500, 10, 5, 1); t.push(600, 10, 5, 1); t.push(700, 10, 1, 1);
  const p = planHistory([[500, 10, 2, 1], [500, 10, 3, 1], [500, 10, 1, 1], [600, 10, 3, 1], [600, 10, 4, 1]], t, 3);
  assert.deepEqual(p.inserts.map(([pos, r]) => [pos, r[0], r[2]]), [[1, 500, 1]]); // after the 500 row, before 600
  assert.equal(p.ambiguous, 2);
  assert.deepEqual(planHistory([[500, 10, 2, 1], [500, 10, 3, 1]], t, 3).inserts, []); // pure split: nothing
  assert.deepEqual(planHistory([[650, 10, 1, -1], [650, 10, 1, -1]], t, 3).inserts.map(([pos, r]) => [pos, r[0]]), [[2, 650], [2, 650]]); // missing earlier prints, kept in order
});

test('late and corrected prints are matched by their observed values; inserts move trade ids and corrections with their rows', () => {
  const m = new Market(K), apply = replayer().replayLine(m);
  for (const l of [INC, T('H', 50, 6000, 1, 'B'), HTE, T('U', 800, 6001, 1, 'B'), T('U', 700, 6001, 2, 'S'), T('U', 900, 6002, 2, 'B', 'X1'),
    ['TR', K, 'U', base + 900e3, 'X1', 6002, 3, 'B', 'corrected', base + 950e3]]) apply(l);
  assert.equal(m.tape.lateSource.size, 1); assert.ok(m.tape.flags[3] & 16); // the late print and the corrected row
  // A recovery: history repeats the late print (at its source time) and the corrected trade's original, plus a missed print at 750.
  for (const l of [['GAP', K, 'output-backpressure'], T('H', 700, 6001, 2, 'S'), T('H', 750, 6001, 4, 'B'), T('H', 900, 6002, 2, 'B'), HTE]) apply(l);
  assert.deepEqual(rowsOf(m), [[50, 1, 1], [750, 4, 1], [800, 1, 1], [800, 2, -1], [900, 3, 1]]);
  assert.equal(m.tradeIds.get('X1'), 4); assert.equal(m.corrections[0].index, 4);
  apply(['TX', K, 'U', base + 900e3, 'X1', 'busted', base + 990e3]);
  assert.equal(m.tape.size[4], 0); assert.ok(m.tape.flags[4] & 8); assert.equal(m.tape.size[1], 4); // the right row is cancelled
  assert.deepEqual([...m.tape.lateSource], [[3, base + 700e3]]);
});

test('insertMany blocks applied in order move a position cursor exactly as the index mapping does', () => {
  const t = new Tape(); for (let i = 0; i < 6; i++) t.push(i * 10, 1, 1, 1);
  const { blocks, shift } = t.insertMany([[1, [5, 1, 1, 1]], [1, [6, 1, 1, 1]], [4, [35, 1, 1, 1]], [6, [99, 1, 1, 1]]]);
  assert.deepEqual(blocks, [{ index: 1, count: 2 }, { index: 6, count: 1 }, { index: 9, count: 1 }]);
  for (const cursor of [0, 1, 2, 4, 5, 6]) { let c = cursor; for (const b of blocks) if (b.index <= c) c += b.count; assert.equal(c, shift(cursor), 'cursor ' + cursor); }
  assert.deepEqual([...t.time.subarray(0, t.length)], [0, 5, 6, 10, 20, 30, 35, 40, 50, 99]);
});

test('replay over a recording: seek back/forward, a checkpoint reopen inside the back-fill window, and a rebuild all give the filled tape', async () => {
  const runtime = await temp(), root = runtime + '/live-store';
  const lines = [...firstRun, INC, T('U', 400, 6000.75, 1, 'B'), ...restartHistory, HTE, T('U', 2000, 6001, 5, 'B')];
  const at = i => base + 1e6 + i * 1000; // one receive time per line, in order (13:10:01 on)
  await recordLines(root, lines.map((l, i) => [at(i), l]));
  const end = at(lines.length) + 1e6, inWindow = at(lines.indexOf(restartHistory[5])); // between the restart's history rows and its HTE
  const ids = [], desks = [];
  try {
    const open = async () => { const d = deskFor(runtime); desks.push(d); const o = await d.openReplay({ source: 'sim', keys: [K], fromUs: base, toUs: base + 3600e6 }); ids.push(o); return [d, o]; };
    const finalRows = (d, o) => rowsOf(d.markets.get(o.ids[0]));
    const [d1, o1] = await open();
    await d1.controlReplay({ id: o1.id, action: 'seek', value: end });
    const want = [...EXPECTED, [2000, 5, 1]];
    assert.deepEqual(finalRows(d1, o1), want);
    await d1.controlReplay({ id: o1.id, action: 'seek', value: inWindow }); // back into the window
    assert.equal(d1.markets.get(o1.ids[0]).historyState, 'loading');
    await d1.controlReplay({ id: o1.id, action: 'seek', value: end }); // and forward again
    assert.deepEqual(finalRows(d1, o1), want);
    await d1.controlReplay({ id: o1.id, action: 'seek', value: inWindow });
    await d1.persistReplays(); // saved while the restart's history is pending
    await shutdown(d1);
    let group = o1.group;
    for (const useCheckpoint of [true, false]) {
      const d = deskFor(runtime); desks.push(d);
      const saved = (await d.savedReplays()).find(x => x.group === group);
      if (!useCheckpoint) await d.removeDurableCheckpoint(group);
      const r = await d.reopenReplay(saved);
      assert.equal(d.replayFor(r.id).restoredFrom === 'checkpoint', useCheckpoint);
      assert.equal(d.markets.get(r.ids[0]).historyState, 'loading', 'reopened inside the window');
      await d.controlReplay({ id: r.id, action: 'seek', value: end });
      assert.deepEqual(finalRows(d, r), want, useCheckpoint ? 'from checkpoint' : 'rebuilt');
      await d.controlReplay({ id: r.id, action: 'seek', value: inWindow }); await d.persistReplays(); group = r.group;
      await shutdown(d);
    }
  } finally { for (const d of desks) await shutdown(d).catch(() => {}); await rm(runtime, { recursive: true, force: true }); }
});

test('live desk records where each history window opened (HTO before the history rows and HTE)', async () => {
  const runtime = await temp();
  const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none', simulatorOptions: { rate: 20, historyHours: 0.05 } });
  try {
    await desk.start();
    await desk.addInstrument('sim|' + K);
    for (let i = 0; i < 50 && desk.markets.get('sim|' + K).historyState !== 'merged'; i++) await new Promise(r => setTimeout(r, 100));
  } finally { await desk.stop(); }
  try {
    const lines = await allLines(runtime + '/live-store', K, 0, Date.now() * 1000 + 3600e6);
    const types = lines.map(l => l[1]), hto = types.indexOf('HTO'), firstH = lines.findIndex(l => l[1] === 'T' && l[3] === 'H'), hte = types.indexOf('HTE');
    assert.ok(hto >= 0 && firstH > hto && hte > firstH, JSON.stringify({ hto, firstH, hte }));
    assert.deepEqual(lines[hto].slice(1, 4), ['HTO', K, 'subscribe']);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// ---- FIX2 (GPT's FIX1 review, 2026-10-12): request-owned windows, late prints in the gap, side conflicts, history order ----

/** A desk whose rithmic source only records commands (no process, no provider); history request timers are cleared at the end. */
function fakeLive() {
  const desk = new DeskService({ runtime: '/nonexistent-unused', bridgeExe: 'none', bridgeConfig: 'none' }), commands = [];
  desk.sources = new Map([['rithmic', { send(c) { commands.push(c); return true; } }]]);
  const lines = []; desk.recorder = { write: (source, line) => lines.push(line) }; // what a recording would hold
  const done = () => { for (const r of desk.requests.values()) clearTimeout(r.timer); desk.requests.clear(); };
  const request = desk.request.bind(desk); // history requests time out after 5 minutes: never keep a failing test's process alive for that
  desk.request = (...args) => { const p = request(...args); for (const r of desk.requests.values()) r.timer.unref?.(); return p; };
  return { desk, commands, lines, done, trades: () => commands.filter(c => c.op === 'trades') };
}
const L = (cb, ms, size, side = 'B', req = 0, price = 6000) => ['T', K, cb, base + ms * 1e3, price, size, side, '', '', '', base + ms * 1e3, 0, 0, req];

test('GAP while the initial back-fill is loading: each request keeps its own rows and window; either HTE order gives 13 contracts', async () => {
  for (const order of ['first-then-recovery', 'recovery-then-first']) {
    const f = fakeLive(), id = 'rithmic|' + K;
    f.desk.marketFor(id).sessionStart = base - 600e6;
    await f.desk.subscribe(id);
    const [r1] = f.trades();
    f.desk.handle('rithmic', L('H', 100, 10, 'B', r1.id)); // initial history received, not yet ended
    f.desk.handle('rithmic', L('U', 300, 1));
    f.desk.handle('rithmic', ['GAP', K, 'output-backpressure']);
    const r2 = f.trades()[1];
    assert.equal(f.desk.markets.get(id).historyWindows.size, 2, 'the recovery opens its own window');
    f.desk.handle('rithmic', L('H', 300, 1, 'B', r2.id)); f.desk.handle('rithmic', L('H', 250, 2, 'B', r2.id)); f.desk.handle('rithmic', L('H', 100, 10, 'B', r2.id));
    const ends = { first: ['HTE', r1.id, K, 0], recovery: ['HTE', r2.id, K, 0] };
    for (const k of order === 'first-then-recovery' ? ['first', 'recovery'] : ['recovery', 'first']) f.desk.handle('rithmic', ends[k]);
    const m = f.desk.markets.get(id);
    assert.deepEqual(rowsOf(m), [[100, 10, 1], [250, 2, 1], [300, 1, 1]], order);
    assert.equal(m.tape.volume, 13); assert.equal(m.historyState, 'merged'); assert.equal(m.historyWindows.size, 0);
    // A replay of what was recorded reaches the same tape.
    const r = play(f.lines.filter(l => l[1] === K || l[2] === K));
    assert.deepEqual(rowsOf(r), rowsOf(m), 'replay of the recording, ' + order);
    f.done();
  }
});

test('repeated GAPs, an error end and a timeout: rows are kept per request, an end never closes another request, failure is shown', async () => {
  const f = fakeLive(), id = 'rithmic|' + K;
  f.desk.marketFor(id).sessionStart = base - 600e6;
  await f.desk.subscribe(id);
  const r1 = f.trades()[0];
  f.desk.handle('rithmic', L('H', 100, 10, 'B', r1.id)); f.desk.handle('rithmic', L('U', 300, 1));
  f.desk.handle('rithmic', ['GAP', K, 'a']); f.desk.handle('rithmic', L('U', 400, 1)); f.desk.handle('rithmic', ['GAP', K, 'b']);
  const [, r2, r3] = f.trades(), m = f.desk.markets.get(id);
  assert.equal(m.historyWindows.size, 3);
  f.desk.handle('rithmic', L('H', 350, 3, 'S', r3.id)); f.desk.handle('rithmic', ['HTE', r3.id, K, 0]); // latest ends first
  assert.equal(m.historyState, 'loading'); assert.equal(m.historyWindows.size, 2);
  f.desk.handle('rithmic', L('H', 250, 2, 'B', r2.id)); f.desk.handle('rithmic', ['HTE', r2.id, K, 5]); // error end: its rows still count
  f.desk.handle('rithmic', ['HTE', r2.id, K, 0]); // a duplicate end for a finished request changes nothing
  f.desk.handle('rithmic', L('H', 200, 4, 'B', r2.id)); // a row of a finished request is dropped
  assert.equal(m.historyDropped, 1);
  await f.desk.abandonHistory('rithmic', m, r1.id, Error('timeout')); // the first request times out: its received row is kept
  assert.deepEqual(rowsOf(m), [[100, 10, 1], [250, 2, 1], [300, 1, 1], [350, 3, -1], [400, 1, 1]]);
  assert.equal(m.historyState, 'failed'); assert.equal(m.historyWindows.size, 0);
  assert.deepEqual(f.lines.filter(l => l[0] === 'HTF').map(l => l.slice(0, 3)), [['HTF', K, r1.id]]);
  const r = play(f.lines.filter(l => l[1] === K || l[2] === K));
  assert.deepEqual(rowsOf(r), rowsOf(m)); assert.equal(r.historyState, 'failed');
  f.done();
});

test('a late live print inside the window is not counted again from history; genuine repeats still are', () => {
  // GPT's case: the tape already holds 1 + 1 + the late 2-lot (source time 300) = 4.
  const m = play([T('U', 100, 6000, 1, 'B'), ['HTO', K, 'reconnect', 0, 9], T('U', 500, 6000, 1, 'B'), T('U', 300, 6000, 2, 'B'),
    [...T('H', 300, 6000, 2, 'B').slice(0, 13), 9], [...T('H', 500, 6000, 1, 'B').slice(0, 13), 9], ['HTE', 9, K, 0]]);
  assert.equal(m.tape.volume, 4); assert.equal(m.tape.length, 3); assert.equal(m.historyAmbiguous, 0);
  // Two genuine 2-lots at 300, one of which arrived late: exactly one is added.
  const n = play([T('U', 100, 6000, 1, 'B'), ['HTO', K, 'reconnect', 0, 9], T('U', 500, 6000, 1, 'B'), T('U', 300, 6000, 2, 'B'),
    [...T('H', 300, 6000, 2, 'B').slice(0, 13), 9], [...T('H', 300, 6000, 2, 'B').slice(0, 13), 9], ['HTE', 9, K, 0]]);
  assert.deepEqual(rowsOf(n), [[100, 1, 1], [300, 2, 1], [500, 1, 1], [500, 2, 1]]); // the late one stays where it arrived (placed at 500)
  assert.equal(n.tape.volume, 6);
  // Gap prints never seen live: all identical ones are kept.
  const g = play([T('U', 100, 6000, 1, 'B'), ['HTO', K, 'reconnect', 0, 9], T('U', 500, 6000, 1, 'B'),
    ...Array(3).fill([...T('H', 300, 6000, 2, 'B').slice(0, 13), 9]), ['HTE', 9, K, 0]]);
  assert.deepEqual(rowsOf(g), [[100, 1, 1], [300, 2, 1], [300, 2, 1], [300, 2, 1], [500, 1, 1]]);
});

test('history giving another aggressor side for a held print: the quantity is kept and the doubt is counted, not resolved', () => {
  const m = play([T('U', 100, 6000, 2, 'B'), ['HTO', K, 'reconnect', 0, 9], [...T('H', 100, 6000, 2, 'S').slice(0, 13), 9], ['HTE', 9, K, 0]]);
  assert.equal(m.tape.volume, 4); assert.equal(m.historySideConflicts, 2); assert.equal(m.historyAmbiguous, 0);
  // Buy and sell prints genuinely at the same time and price, both in history: no conflict.
  const ok = play([T('U', 100, 6000, 2, 'B'), T('U', 100, 6000, 1, 'S'), ['HTO', K, 'reconnect', 0, 9],
    [...T('H', 100, 6000, 1, 'S').slice(0, 13), 9], [...T('H', 100, 6000, 2, 'B').slice(0, 13), 9], ['HTE', 9, K, 0]]);
  assert.equal(ok.tape.volume, 3); assert.equal(ok.historySideConflicts, 0);
});

test('history arriving newest first (Rithmic, ties included) is merged in exchange order; ascending history is kept as sent', () => {
  // A buy sweeping 6000.25 → 6000.75 at one exchange time: history sends the newest fill first.
  const sweep = [6000.75, 6000.5, 6000.25].map(p => [...T('H', 300, p, 1, 'B').slice(0, 13), 4]);
  const m = play([['HTO', K, 'subscribe', 0, 4], ...sweep, [...T('H', 200, 6000, 1, 'S').slice(0, 13), 4], ['HTE', 4, K, 0]]);
  assert.deepEqual(Array.from({ length: m.tape.length }, (_, i) => m.tape.tick[i]), [24000, 24001, 24002, 24003]);
  // Two prices alternating at one time (two aggressive orders): the history's order is kept across groups.
  const alt = [6000.5, 6000.25, 6000.5, 6000.25].map(p => [...T('H', 300, p, 1, 'B').slice(0, 13), 4]); // newest first
  const a2 = play([['HTO', K, 'subscribe', 0, 4], ...alt, [...T('H', 200, 6000, 1, 'S').slice(0, 13), 4], ['HTE', 4, K, 0]]);
  assert.deepEqual(Array.from({ length: a2.tape.length }, (_, i) => a2.tape.tick[i]), [24000, 24001, 24002, 24001, 24002]);
  // A response made of one time only shows no direction: Rithmic's (newest first) is assumed for a rithmic market, sent order otherwise.
  const one = new Market(K); one.source = 'rithmic'; const applyOne = replayer().replayLine(one);
  for (const l of [['HTO', K, 'subscribe', 0, 4], ...alt, ['HTE', 4, K, 0]]) applyOne(l);
  assert.deepEqual(Array.from({ length: one.tape.length }, (_, i) => one.tape.tick[i]), [24001, 24002, 24001, 24002]);
  assert.deepEqual(Array.from({ length: 4 }, (_, i) => play([['HTO', K, 'subscribe', 0, 4], ...alt, ['HTE', 4, K, 0]]).tape.tick[i]), [24002, 24001, 24002, 24001]);
  const up = play([['HTO', K, 'subscribe', 0, 4], [...T('H', 200, 6000, 1, 'S').slice(0, 13), 4], ...sweep.slice().reverse(), ['HTE', 4, K, 0]]);
  assert.deepEqual(Array.from({ length: up.tape.length }, (_, i) => up.tape.tick[i]), [24000, 24001, 24002, 24003]);
  // A restart: the earlier run saw the sweep live; the new run's history repeats it newest first. Replay keeps one copy in live
  // order, and a fresh desk fed only the new run's lines (what live showed after the restart) has the same rows in the same order.
  const liveSweep = [6000.25, 6000.5, 6000.75].map(p => T('U', 300, p, 1, 'B'));
  const restart = [INC, ...sweep, [...T('H', 200, 6000, 1, 'S').slice(0, 13), 4], ['HTE', 4, K, 0]];
  const replayed = play([INC, [...T('H', 200, 6000, 1, 'S').slice(0, 13), 2], ['HTE', 2, K, 0], ...liveSweep, ...restart]);
  const fresh = play(restart);
  const tuples = x => Array.from({ length: x.tape.length }, (_, i) => [x.tape.time[i], x.tape.tick[i], x.tape.size[i], x.tape.side[i]]);
  assert.deepEqual(tuples(replayed), tuples(fresh));
});

test('a window opened later moves with rows the earlier request inserts before it (its gap is still filled)', async () => {
  const f = fakeLive(), id = 'rithmic|' + K;
  try {
    f.desk.marketFor(id).sessionStart = base - 600e6;
    await f.desk.subscribe(id);
    const r1 = f.trades()[0];
    f.desk.handle('rithmic', L('U', 300, 1));
    f.desk.handle('rithmic', ['GAP', K, 'output-backpressure']);
    const r2 = f.trades()[1];
    for (const ms of [100, 50]) f.desk.handle('rithmic', L('H', ms, 1, 'B', r1.id)); // newest first
    f.desk.handle('rithmic', ['HTE', r1.id, K, 0]); // two rows go in before the recovery's window
    f.desk.handle('rithmic', L('H', 350, 4, 'S', r2.id)); f.desk.handle('rithmic', L('H', 300, 1, 'B', r2.id));
    f.desk.handle('rithmic', ['HTE', r2.id, K, 0]);
    assert.deepEqual(rowsOf(f.desk.markets.get(id)), [[50, 1, 1], [100, 1, 1], [300, 1, 1], [350, 4, -1]]);
  } finally { f.done(); }
});

test('an HTE with an error code: its rows count and the history shows failed', async () => {
  const f = fakeLive(), id = 'rithmic|' + K;
  try {
    f.desk.marketFor(id).sessionStart = base - 600e6;
    await f.desk.subscribe(id);
    const r1 = f.trades()[0];
    f.desk.handle('rithmic', L('H', 100, 2, 'B', r1.id)); f.desk.handle('rithmic', ['HTE', r1.id, K, 5]);
    const m = f.desk.markets.get(id);
    assert.equal(m.historyState, 'failed'); assert.equal(m.tape.volume, 2); assert.equal(m.historyLast.result, '5');
  } finally { f.done(); }
});

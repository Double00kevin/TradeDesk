// PROJECT step 5 — F08.08 alert conditions on drawings and studies, with debounce, re-arm and replay suppression
// (rules: docs/STUDIES.md#alert-conditions). Prints are hand-made; expected hits are worked out in the comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Market } from '../server/desk/market.mjs';
import { AlertEngine, normaliseRule } from '../server/desk/alerts.mjs';
import { DrawingWatch, levelAt, regionAt, studyAlertRule } from '../src/core/conditions.mjs';

const K = 'CME:ESZ6', ID = 'sim|' + K, TB = 1700000040e6; // a whole minute (µs)
const T = (time, price, size, side) => ['T', K, 'U', time, price, size, side, '', '', '', time, 0, 0, 0];
const steps = (w, ticks, t0 = 0, dt = 1) => ticks.map((x, i) => w.step(t0 + i * dt, x)?.text ?? '-');

async function setup(rule, { id = ID, gate = null } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'td-cond-')), fired = [];
  const engine = new AlertEngine(dir, { onFire: e => fired.push(e), replayGate: () => gate });
  const m = new Market(K, { signals: { absorption: 1e9 } }); m.id = id;
  const markets = new Map([[id, m]]);
  await engine.upsert({ market: id, ...rule });
  return { dir, engine, m, markets, fired, run: (now = Date.now()) => engine.evaluate(markets, now), done: async () => { await engine.idle(); await rm(dir, { recursive: true }); } };
}

test('drawing geometry: horizontal, ray, trend (extended or not), rectangle and channel at a time', () => {
  const A = { time: 100, tick: 10 }, B = { time: 200, tick: 20 }, C = { time: 150, tick: 25 };
  assert.deepEqual([levelAt('hline', [A], 0), levelAt('hray', [A], 50), levelAt('hray', [A], 100)], [10, null, 10]);
  assert.deepEqual([levelAt('trend', [A, B], 150), levelAt('trend', [A, B], 250), levelAt('trend', [A, B], 250, true), levelAt('trend', [A, B], 50, true), levelAt('ray', [A, B], 300)], [15, null, 25, null, 30]);
  assert.deepEqual([regionAt('rect', [A, B], 150), regionAt('rect', [A, B], 250), regionAt('rect', [A, B], 250, true)], [{ lo: 10, hi: 20 }, null, { lo: 10, hi: 20 }]);
  // Channel: line A–B and the parallel through C (C is 10 above A–B at 150: 25 − 15): at 180, 18 … 28.
  assert.deepEqual(regionAt('channel', [A, B, C], 180), { lo: 18, hi: 28 });
});

test('drawing conditions print by print: crosses, the line as the cross, hysteresis, touch re-arm, enter / exit / inside / outside, time', () => {
  const line = (condition, rearmTicks = 0) => new DrawingWatch({ shape: 'hline', points: [{ time: 0, tick: 100 }], condition, rearmTicks });
  // 99 (arming) · 99 · 100 at the line = up · 100 · 101 · 100 = down · 99 · 98 · 101 = up.
  assert.deepEqual(steps(line('cross'), [99, 99, 100, 100, 101, 100, 99, 98, 101]), ['-', '-', 'crossed up', '-', '-', 'crossed down', '-', '-', 'crossed up']);
  assert.deepEqual(steps(line('crossDown'), [99, 99, 100, 100, 101, 100, 99, 98, 101]), ['-', '-', '-', '-', '-', 'crossed down', '-', '-', '-']);
  // Re-arm 2 ticks: chop 99/100 after an up-cross is not counted until a print 2 ticks away on the other side (97).
  assert.deepEqual(steps(line('cross', 2), [97, 99, 100, 99, 100, 101, 103, 99, 97, 100]), ['-', '-', 'crossed up', '-', '-', '-', '-', 'crossed down', '-', 'crossed up']);
  // Touch, re-arm 2: 100 touches; 101 too close; 102 re-arms; 101 · 100 touches again.
  assert.deepEqual(steps(line('touch', 2), [98, 100, 101, 102, 101, 100]), ['-', 'touched', '-', '-', '-', 'touched']);
  // The arming print never fires, even at the line.
  assert.deepEqual(steps(line('touch'), [100, 100]), ['-', '-']);
  // Rectangle (times 10–20, ticks 100–110): enter / exit only inside its time span; leaving the span is no exit.
  const rect = c => new DrawingWatch({ shape: 'rect', points: [{ time: 10, tick: 100 }, { time: 20, tick: 110 }], condition: c });
  const at = (w, rows) => rows.map(([t, x]) => w.step(t, x)?.text ?? '-');
  assert.deepEqual(at(rect('enter'), [[9, 105], [10, 99], [11, 105], [12, 111], [21, 105]]), ['-', '-', 'entered', '-', '-']);
  assert.deepEqual(at(rect('exit'), [[10, 105], [11, 111], [12, 105], [25, 50]]), ['-', 'left', '-', '-']);
  // Inside (state): already inside at arming → must leave first; then fires once per stay.
  assert.deepEqual(at(rect('inside'), [[10, 105], [11, 106], [12, 99], [13, 104], [14, 103], [15, 120], [16, 101]]), ['-', '-', '-', 'inside', '-', '-', 'inside']);
  assert.deepEqual(at(rect('outside'), [[10, 105], [11, 99], [12, 98], [13, 104], [14, 115]]), ['-', 'outside', '-', '-', 'outside']);
  // Vertical line: the first print at or after its time (not the arming print).
  const v = new DrawingWatch({ shape: 'vline', points: [{ time: 30, tick: 0 }], condition: 'time' });
  assert.deepEqual(at(v, [[10, 1], [29, 1], [31, 1], [40, 1]]), ['-', '-', 'time reached', '-']);
  // A sloped line from 100 (t 0) to 110 (t 100): level 104 at t 40 (103 below), 105 at t 50 (105 at the line = up), 106 at t 60 (105 below = down), 107 at t 70 (108 = up).
  const tr = new DrawingWatch({ shape: 'trend', points: [{ time: 0, tick: 100 }, { time: 100, tick: 110 }], condition: 'cross' });
  assert.deepEqual(at(tr, [[0, 99], [40, 103], [50, 105], [60, 105], [70, 108]]), ['-', '-', 'crossed up', 'crossed down', 'crossed up']);
});

test('drawing alerts on the server: event record with the condition, rule, data time and the drawing', async () => {
  const s = await setup({ kind: 'drawing', params: { shape: 'hline', points: [{ time: 0, tick: 26000 }], condition: 'cross', drawingId: 'd1', label: 'Line 6500' }, repeat: 'cooldown', cooldownSec: 0, note: 'n' });
  try {
    s.m.apply(T(TB, 6499.75, 1, 'S')); s.run(); // arming state: below
    s.m.apply(T(TB + 1e6, 6500, 2, 'B')); s.m.apply(T(TB + 2e6, 6500.25, 1, 'B')); s.m.apply(T(TB + 3e6, 6499.5, 1, 'S')); s.run();
    assert.deepEqual(s.fired.map(e => e.message), ['ESZ6 Line 6500: crossed up at 6500.00 (line 6500.00)', 'ESZ6 Line 6500: crossed down at 6499.50 (line 6500.00)']);
    const e = s.fired[0];
    assert.deepEqual([e.kind, e.time, e.replay, e.detail, e.params.shape, e.note], ['drawing', TB + 1e6, false, { condition: 'cross', level: 26000, drawingId: 'd1' }, 'hline', 'n']);
    await s.engine.idle();
    const logged = (await readFile(join(s.dir, 'desk', 'alerts-log.ndjson'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(logged.map(x => x.detail.condition), ['cross', 'cross']);
  } finally { await s.done(); }
  // Validation: shape, points and condition must fit.
  assert.throws(() => normaliseRule({ market: ID, kind: 'drawing', params: { shape: 'fib', points: [] } }), /cannot carry an alert/);
  assert.throws(() => normaliseRule({ market: ID, kind: 'drawing', params: { shape: 'rect', points: [{ time: 1, tick: 1 }, { time: 2, tick: 2 }], condition: 'cross' } }), /Condition must be one of enter, exit, inside, outside/);
});

test('debounce and replay: cooldown counts replay time; seeks and steps never fire; only paced playback does; replay alerts need the opt-in', async () => {
  assert.throws(() => normaliseRule({ market: 'replay-3|' + K, kind: 'price', params: { price: 1 } }), /replay opt-in/);
  assert.equal(normaliseRule({ market: 'replay-3|' + K, kind: 'price', params: { price: 1 }, replay: true }).replay, true);
  const gate = { playing: true, epoch: 1 };
  const s = await setup({ kind: 'drawing', params: { shape: 'hline', points: [{ time: 0, tick: 26000 }], condition: 'cross' }, repeat: 'cooldown', cooldownSec: 60, replay: true }, { id: 'replay-3|' + K, gate });
  let clockMs = TB / 1000; s.m.replayClock = () => clockMs;
  const print = (sec, price) => { clockMs = TB / 1000 + sec * 1000; s.m.apply(T(TB + sec * 1e6, price, 1, price >= 6500 ? 'B' : 'S')); };
  try {
    print(0, 6499.75); s.run(); // armed below
    print(10, 6500.25); s.run(); assert.equal(s.fired.length, 1, 'paced playback fires'); assert.equal(s.fired[0].replay, true); assert.match(s.fired[0].message, /^REPLAY /);
    print(30, 6499.75); print(40, 6500.25); s.run(); assert.equal(s.fired.length, 1, 'inside the 60 s cooldown of replay time');
    // A seek: busy and a new epoch — what it applies (crossings included) never fires …
    gate.playing = false; gate.epoch = 2; print(100, 6499.75); print(110, 6500.25); s.run();
    gate.epoch = 3; gate.playing = true; s.run(); // … nor once it ends: the rule re-baselines at the new position (above)
    assert.equal(s.fired.length, 1);
    print(200, 6499.75); s.run(); assert.equal(s.fired.length, 2, 'the next crossing in playback fires (down)');
    // Paused (not playing): a step applies data, nothing fires.
    gate.playing = false; gate.epoch = 4; print(300, 6500.25); s.run(); gate.epoch = 5; s.run(); assert.equal(s.fired.length, 2);
  } finally { await s.done(); }
});

test('study alerts: the same evaluation as a rule on that study, on completed time bars; state conditions fire once per stay', async () => {
  // 60 s bars, closes 6500.00, 6499.75, 6501.00, 6501.25, 6499.00 (ticks 26000, 25999, 26004, 26005, 25996).
  // SMA(2): bar 1 25999.5, bar 2 26001.5, bar 3 26004.5, bar 4 26000.5. Close vs SMA: below at 1, above at 2 (cross above), above at 3, below at 4 (cross below).
  const closes = [6500, 6499.75, 6501, 6501.25, 6499];
  const feed = (s, upto) => { for (let i = 0; i < upto; i++) s.m.apply(T(TB + i * 60e6 + 1e6, closes[i], 1, 'B')); };
  const cross = await setup({ kind: 'study', params: { study: 'ma', p: { length: 2, type: 'sma' }, out: 'ma', subject: 'price', condition: 'crossAbove', seconds: 60 }, cooldownSec: 0 });
  try {
    cross.run(); feed(cross, 5); cross.m.apply(T(TB + 5 * 60e6 + 1e6, 6499, 1, 'S')); cross.run(); // the last print completes bar 4
    assert.deepEqual(cross.fired.map(e => e.detail.bar), [TB + 2 * 60e6]);
    assert.match(cross.fired[0].message, /close crosses above Moving average 2 sma on the 60s bar/);
  } finally { await cross.done(); }
  const above = await setup({ kind: 'study', params: { study: 'ma', p: { length: 2, type: 'sma' }, out: 'ma', subject: 'price', condition: 'above', seconds: 60 }, cooldownSec: 0 });
  try {
    above.run(); feed(above, 5); above.m.apply(T(TB + 5 * 60e6 + 1e6, 6499, 1, 'S')); above.run();
    assert.deepEqual(above.fired.map(e => e.detail.bar), [TB + 2 * 60e6], 'above at bars 2 and 3: once (edge)');
  } finally { await above.done(); }
  // Value against a threshold: RSI(2) of the closes; and the rule is the one a Pattern Builder rule would be.
  assert.deepEqual(studyAlertRule({ study: 'rsi', p: { length: 2 }, out: 'rsi', subject: 'value', condition: 'crossAbove', value: 70 }).expr,
    { k: 'cross', dir: 'above', a: { k: 'study', s: 'rsi', p: { length: 2 }, off: 0, out: 'rsi' }, b: { k: 'num', v: 70 } });
  assert.equal(studyAlertRule({ study: 'bollinger', out: 'mid', condition: 'outside', upper: 'upper', lower: 'lower' }).trigger, 'edge');
  // Validation: a band condition needs the band's outputs; inputs must be bar values.
  assert.throws(() => normaliseRule({ market: ID, kind: 'study', params: { study: 'ma', condition: 'inside', seconds: 60 } }), /upper and lower outputs/);
  assert.throws(() => normaliseRule({ market: ID, kind: 'study', params: { study: 'ma', p: { src: 'study:x#ma' }, condition: 'above', seconds: 60 } }), /bar value/);
});

test('chart side: a drawing alert follows its drawing (moved → new geometry, deleted → off); study alerts take bar-value inputs only; one sound per alert', async () => {
  await import('./helpers/ts.mjs');
  const { drawingAlertUpdates, drawingAlertParams, studyAlertStudy, drawingConditions, bandPair } = await import('../src/desk/alert-rules.ts');
  const d = { id: 'd1', type: 'trend', points: [{ time: 1, tick: 10 }, { time: 2, tick: 12 }], color: '', width: 1, dash: 0 };
  assert.deepEqual(drawingConditions(d).map(c => c[0]), ['cross', 'crossUp', 'crossDown', 'touch']);
  assert.deepEqual(drawingConditions({ ...d, type: 'fib' }), []);
  const rule = { id: 'a1', market: ID, kind: 'drawing', enabled: true, note: 'x', params: drawingAlertParams(d, 'cross', 2) };
  const moved = { ...d, points: [{ time: 1, tick: 11 }, { time: 2, tick: 13 }] };
  const u = drawingAlertUpdates([rule, { ...rule, id: 'other', market: 'sim|CME:NQZ6' }], ID, [moved], new Set(['d1']));
  assert.deepEqual([u.update.map(r => [r.id, r.params.points[0].tick]), u.disable], [[['a1', 11]], []]);
  assert.deepEqual(drawingAlertUpdates([rule], ID, [d], new Set(['d1'])), { update: [], disable: [] }, 'unchanged: nothing sent');
  const gone = drawingAlertUpdates([rule], ID, [], new Set(['d1']));
  assert.deepEqual([gone.disable[0].enabled, gone.disable[0].note], [false, 'x (its drawing was deleted)']);
  assert.deepEqual(drawingAlertUpdates([rule], ID, [], new Set()).disable, [], 'a drawing this chart never showed (another layout) is not judged deleted');
  // Study alerts: library settings without chart-only keys; a VWAP's first envelope; a study of a study refused.
  assert.deepEqual(studyAlertStudy({ id: 's', type: 'lib:rsi', enabled: true, settings: { length: 9, place: 'pane', color: '#ffffff', src: 'hl2' } }).p, { length: 9, src: 'hl2' });
  assert.deepEqual(studyAlertStudy({ id: 'v', type: 'vwapx', enabled: true, settings: { mode: 'week', value: 30, band1: 2 } }).p, { mode: 'week', value: 30, anchor: '', envelope: 'sd', band: 2 });
  assert.match(studyAlertStudy({ id: 'n', type: 'lib:ma', enabled: true, settings: { src: 'study:s#rsi' } }).error, /bar value/);
  assert.match(studyAlertStudy({ id: 'i', type: 'ib', enabled: true, settings: {} }).error, /cannot carry an alert/);
  assert.deepEqual(bandPair(studyAlertStudy({ id: 'b', type: 'lib:bollinger', enabled: true, settings: {} }).outputs), { upper: 'upper', lower: 'lower' });
  // One sound across desk windows: the first window to see the event id plays it.
  const { installFakeDom } = await import('./helpers/fake-dom.mjs'); installFakeDom();
  const { claimAlertSound } = await import('../src/desk/panels/alerts-panel.ts');
  assert.deepEqual([claimAlertSound('e1'), claimAlertSound('e1'), claimAlertSound('e2')], [true, false, true]);
});

test('replay suppression on a real replay: a seek over a crossing fires nothing; paced playback fires; no future data reaches the alert', async () => {
  const { temp, recordLines, deskFor, shutdown, trade, H13, A } = await import('./helpers/replay-fixtures.mjs');
  const root = await temp(), t0 = H13 + 600e6;
  // ES prints: 13:10:00 6000.00 · :10 6000.25 · :20 6001.00 (crosses 6000.50 up) · :30 6000.00 (down) · :40 6001.25 (up) · 13:11:00 6000.25 (down).
  const rows = [[0, 6000], [10, 6000.25], [20, 6001], [30, 6000], [40, 6001.25], [60, 6000.25]];
  await recordLines(join(root, 'live-store'), rows.map(([s, p]) => [t0 + s * 1e6, trade(A, t0 + s * 1e6, p, 1, p > 6000.5 ? 'B' : 'S')]));
  const desk = deskFor(root), fired = []; desk.alerts.onFire = e => fired.push(e);
  try {
    const o = await desk.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 }), id = o.ids[0], r = desk.replays.get(o.group);
    await desk.alerts.upsert({ market: id, kind: 'drawing', replay: true, params: { shape: 'hline', points: [{ time: 0, tick: 24002 }], condition: 'cross' }, repeat: 'cooldown', cooldownSec: 0 });
    desk.alerts.evaluate(desk.markets);
    // Seek to 13:10:25 — it applies the up-cross at :20 — and evaluate during and after: nothing fires.
    const seeking = desk.controlReplay({ id, action: 'seek', value: t0 + 25e6 }); desk.alerts.evaluate(desk.markets); await seeking;
    desk.alerts.evaluate(desk.markets); desk.alerts.evaluate(desk.markets);
    assert.equal(fired.length, 0);
    // Paced playback to past 13:10:45: the down-cross at :30 and the up-cross at :40 fire, at their data times, and nothing after the clock.
    await desk.controlReplay({ id, action: 'speed', value: 64 }); await desk.controlReplay({ id, action: 'play' });
    for (let k = 0; k < 400 && r.session.clockUs < t0 + 45e6; k++) { await new Promise(res => setTimeout(res, 5)); desk.alerts.evaluate(desk.markets); }
    await desk.controlReplay({ id, action: 'pause' }); desk.alerts.evaluate(desk.markets);
    const seen = fired.map(e => (e.time - t0) / 1e6);
    assert.ok(seen.length >= 2 && seen[0] === 30 && seen[1] === 40, JSON.stringify(seen));
    assert.ok(fired.every(e => e.replay && e.time <= r.session.clockUs), 'no alert for data after the replay clock');
    // A step (paused) over the :60 down-cross fires nothing.
    const before = fired.length; await desk.controlReplay({ id, action: 'step', value: { seconds: 30 } }); desk.alerts.evaluate(desk.markets); desk.alerts.evaluate(desk.markets);
    assert.equal(fired.length, before);
  } finally { await shutdown(desk); await desk.alerts.idle(); await rm(root, { recursive: true, force: true }); }
});

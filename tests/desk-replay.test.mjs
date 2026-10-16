// Replay engine (G1-S1): ranges across hours, missing-hour reporting, one clock for several
// instruments, step, cancellable seeks, reopen, and — the core obligation — identical Market
// state at a replay time however that time is reached (open + step/play, forward seek, or a
// backward seek that rebuilds from the start).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { rangeCoverage } from '../server/desk/recorder.mjs';
import { ReplaySession } from '../server/desk/replay.mjs';
import { clampReplayBars } from '../server/desk/service.mjs';
import { Market } from '../server/desk/market.mjs';
import { HOUR, H13, A, B, T0, temp, trade, recordLines, recordSimulated, allLines, deskFor, deskWithoutKeyframes, shutdown, client, handLines, counts, nextMessage, digests, sameState } from './helpers/replay-fixtures.mjs';

test('recorded range: lines across hours; missing hours inside the recording reported exactly as merged runs', async () => {
  const root = await temp();
  try {
    // Hand-built: ES lines at 13:10 and 16:10 only → files 13 and 16; hours 14 and 15 missing (one run).
    await recordLines(root, [[H13 + 600e6, trade(A, H13 + 600e6, 6000, 1, 'B')], [H13 + 3 * HOUR + 600e6, trade(A, H13 + 3 * HOUR + 600e6, 6001, 2, 'S')]]);
    const cov = await rangeCoverage(root, 'sim', A, H13 - HOUR, H13 + 5 * HOUR);
    assert.deepEqual(cov.present, [H13, H13 + 3 * HOUR]);
    assert.deepEqual(cov.missing, [{ fromUs: H13 + HOUR, toUs: H13 + 3 * HOUR }]); // 14:00–16:00 UTC
    // A range that starts inside the recording reads from its first µs; edges outside are not "missing".
    const lines = await allLines(root, A, H13 + 600e6 + 1, H13 + 5 * HOUR);
    assert.deepEqual(lines.map(l => l[0]), [H13 + 3 * HOUR + 600e6]);
    const s = new ReplaySession({ root, source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 5 * HOUR });
    await s.open();
    assert.deepEqual(s.missing(), { [A]: [{ fromUs: H13 + HOUR, toUs: H13 + 3 * HOUR }] });
    assert.equal(s.firstUs, H13 + 600e6);
    s.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('one clock for two instruments: tie order, out-of-order exchange time, GAP, step by events / seconds / bar', async () => {
  const root = await temp();
  const t0 = H13 + 600e6 + 500e3; // 13:10:00.5
  try {
    await recordLines(root, [
      [t0, trade(A, t0, 6000.25, 2, 'B')],
      [t0, trade(B, t0, 21000, 1, 'S')], // same receive time as the ES print: ES first (key order)
      [t0 + 1e6, trade(A, t0 - 500e3, 6000, 3, 'S')], // exchange time earlier than the previous ES print
      [t0 + 1e6, ['GAP', A, 'bridge-reconnect']],
      [t0 + 2e6, trade(B, t0 + 2e6, 21000.25, 4, 'B')],
      [t0 + 125e6, trade(A, t0 + 125e6, 6000.5, 1, 'B')], // 13:12:05.5
    ]);
    const s = new ReplaySession({ root, source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + HOUR });
    const markets = { [A]: new Market(A), [B]: new Market(B) }, order = [];
    s.onLine((key, line) => { order.push(key + ' ' + line[0]); markets[key].apply(line); });
    await s.open();
    assert.equal(s.firstUs, t0); assert.equal(s.clockUs, t0);
    assert.equal(await s.step({ events: 1 }), 'done');
    assert.deepEqual(order, [A + ' T']); assert.equal(s.clockUs, t0);
    assert.equal(markets[A].tape.length, 1); assert.equal(markets[B].tape.length, 0);
    await s.step({ events: 1 });
    assert.deepEqual(order, [A + ' T', B + ' T']); assert.equal(s.clockUs, t0);
    await s.step({ seconds: 1 }); // to t0 + 1 s: the out-of-order ES print and the GAP
    assert.equal(s.clockUs, t0 + 1e6);
    assert.deepEqual(order.slice(2), [A + ' T', A + ' GAP']);
    const es = markets[A];
    assert.equal(es.tape.length, 2);
    assert.equal(es.tape.time[1], t0); // clamped to the previous print's time (arrival order kept)
    assert.equal(es.counters.gaps, 1);
    assert.equal(es.tape.buyVolume, 2); assert.equal(es.tape.sellVolume, 3); // session delta 2 − 3 = −1
    await s.step({ barSeconds: 60 }); // next 1-minute boundary after 13:10:01.5 = 13:11:00
    assert.equal(s.clockUs, H13 + 660e6);
    assert.equal(markets[B].tape.length, 2); assert.equal(markets[B].tape.buyVolume, 4); assert.equal(markets[B].tape.sellVolume, 1);
    assert.equal(markets[A].tape.length, 2); // 13:12:05.5 print is still in the future
    assert.equal(await s.step({ barSeconds: 60 }), 'done'); assert.equal(s.clockUs, H13 + 720e6); assert.equal(markets[A].tape.length, 2);
    assert.equal(await s.step({ seconds: 10 }), 'ended'); // 13:12:10 is past the last event
    assert.equal(markets[A].tape.length, 3);
    s.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('merged order equals receive time, then instrument order, then recorded order (simulated recording)', async () => {
  const root = await temp();
  try {
    const { endUs } = await recordSimulated(root);
    const a = await allLines(root, A, H13, endUs), b = await allLines(root, B, H13, endUs);
    const expected = [...a.map((l, i) => [l[0], 0, i, l]), ...b.map((l, i) => [l[0], 1, i, l])]
      .sort((x, y) => x[0] - y[0] || x[1] - y[1] || x[2] - y[2]).map(x => (x[1] ? B : A) + JSON.stringify(x[3].slice(1)));
    const s = new ReplaySession({ root, source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs }), got = [];
    s.onLine((key, line) => got.push(key + JSON.stringify(line)));
    await s.open();
    assert.deepEqual(s.missing(), { [A]: [{ fromUs: H13 + HOUR, toUs: H13 + 2 * HOUR }], [B]: [{ fromUs: H13 + HOUR, toUs: H13 + 2 * HOUR }] });
    assert.equal(await s.seekForward(endUs), 'ended');
    assert.equal(got.length, expected.length);
    assert.ok(got.length > 20000, 'recording is substantial: ' + got.length);
    assert.deepEqual(got, expected);
    assert.ok(a.some(l => b.some(m => m[0] === l[0])), 'there are receive-time ties across instruments');
    s.close();
    // Advances requested back to back (e.g. a play tick still running when a step arrives) run
    // one after the other: never interleaved, nothing applied twice or skipped.
    const X = H13 + 20 * 60e6, due = a.filter(l => l[0] <= X).length + b.filter(l => l[0] <= X).length;
    const s2 = new ReplaySession({ root, source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs }), got2 = [];
    s2.onLine((key, line) => got2.push(key + JSON.stringify(line)));
    await s2.open();
    const [r1, r2] = await Promise.all([s2.advance(X, true), s2.step({ events: 1000 })]);
    assert.deepEqual([r1, r2], ['done', 'done']);
    assert.equal(got2.length, due + 1000);
    assert.deepEqual(got2, expected.slice(0, due + 1000));
    s2.close();
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('identical state at T: open + steps, forward seek, backward seek (rebuild), and paced play then seek', async () => {
  const deskFor = deskWithoutKeyframes; // this test checks the in-memory / per-replay checkpoint paths: persisted keyframes (item 4) are kept out
  const runtime = await temp();
  const root = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(root);
    const T = H13 + 2 * HOUR + 7 * 60e6 + 123457; // 15:07:00.123457 — after the outage and GAP
    const T2 = H13 + 2 * HOUR + 15 * 60e6;
    const open = async desk => desk.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs });

    // Path 1: open, then many steps of mixed kinds that land exactly on T.
    const d1 = deskFor(runtime), o1 = await open(d1), r1 = d1.replayFor(o1.id);
    assert.deepEqual(o1.missing[A], [{ fromUs: H13 + HOUR, toUs: H13 + 2 * HOUR }]);
    let k = 0;
    while (r1.session.clockUs < T - 400e6) {
      const v = k++ % 3 === 0 ? { events: 997 } : k % 3 === 1 ? { seconds: 97 } : { barSeconds: 300 };
      await d1.controlReplay({ id: o1.id, action: 'step', value: v });
    }
    await d1.controlReplay({ id: o1.id, action: 'step', value: { seconds: (T - r1.session.clockUs) / 1e6 } });
    assert.equal(r1.session.clockUs, T);

    // Path 2: open, one forward seek to T.
    const d2 = deskFor(runtime), o2 = await open(d2), r2 = d2.replayFor(o2.id);
    await d2.controlReplay({ id: o2.id, action: 'seek', value: T });
    assert.equal(r2.session.clockUs, T);

    // Path 3: open, seek past T, then back to T (fresh markets, rebuilt from the start of the range).
    const d3 = deskFor(runtime), o3 = await open(d3), r3 = d3.replayFor(o3.id);
    await d3.controlReplay({ id: o3.id, action: 'seek', value: T2 });
    const before = d3.markets.get(o3.ids[0]);
    await d3.controlReplay({ id: o3.id, action: 'seek', value: T });
    assert.notEqual(d3.markets.get(o3.ids[0]), before, 'backward seek builds new markets');
    assert.equal(r3.session.clockUs, T);
    assert.equal(r3.lastRebuild.fromCheckpointUs, H13 + 2 * HOUR + 5 * 60e6); // resumed from the 15:05 checkpoint
    // Path 3b: the same backward seek with no checkpoints kept rebuilds from the range start.
    const d6 = deskFor(runtime); d6.checkpointCapBytes = 0;
    const o6 = await open(d6), r6 = d6.replayFor(o6.id);
    await d6.controlReplay({ id: o6.id, action: 'seek', value: T2 });
    await d6.controlReplay({ id: o6.id, action: 'seek', value: T });
    assert.equal(r6.lastRebuild.fromCheckpointUs, null);

    const [g1, g2, g3] = [digests(d1, r1), digests(d2, r2), digests(d3, r3)];
    sameState(g1, g2);
    sameState(g3, g2);
    sameState(digests(d6, r6), g2);

    // No future leak: exactly the recorded lines received at or before T were applied after the rebuild.
    const due = (await allLines(root, A, H13, T)).length + (await allLines(root, B, H13, T)).length;
    assert.equal(r3.session.lines, due);
    const es = d3.markets.get(o3.ids[0]);
    assert.ok(es.tape.length > 1000 && es.counters.gaps === 1 && es.fine.since(0).length > 100, 'state is substantial (tape, GAP, heat columns)');
    assert.ok(es.tape.time[es.tape.length - 1] <= T);

    // Path 4: paced play (×1000) paused at an arbitrary moment, compared with a fresh seek to that moment.
    const d4 = deskFor(runtime), o4 = await open(d4), r4 = d4.replayFor(o4.id);
    await d4.controlReplay({ id: o4.id, action: 'speed', value: 1000 });
    await d4.controlReplay({ id: o4.id, action: 'play' });
    await new Promise(res => setTimeout(res, 700));
    await d4.controlReplay({ id: o4.id, action: 'pause' });
    await r4.session.queue;
    const C = r4.session.clockUs;
    assert.ok(C > r4.session.firstUs + 60e6, 'play advanced: ' + (C - r4.session.firstUs) / 1e6 + ' s');
    const d5 = deskFor(runtime), o5 = await open(d5), r5 = d5.replayFor(o5.id);
    await d5.controlReplay({ id: o5.id, action: 'seek', value: C });
    sameState(digests(d4, r4), digests(d5, r5));
    await shutdown(d1, d2, d3, d4, d5, d6);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a newer seek cancels a running one; controls never interleave; the result equals a direct seek', async () => {
  const runtime = await temp();
  const root = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(root);
    const mid = H13 + 50 * 60e6;
    const desk = deskFor(runtime), o = await desk.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs }), r = desk.replayFor(o.id);
    const far = desk.controlReplay({ id: o.id, action: 'seek', value: endUs });
    while (r.session.lines < 2000) await new Promise(res => setImmediate(res)); // the long seek is under way
    const near = desk.controlReplay({ id: o.id, action: 'seek', value: mid });
    const [a, b] = await Promise.all([far, near]);
    assert.equal(a.cancelled, true);
    assert.equal(b.clockUs, mid); assert.equal(r.session.clockUs, mid);
    const other = deskFor(runtime), o2 = await other.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs });
    await other.controlReplay({ id: o2.id, action: 'seek', value: mid });
    sameState(digests(desk, r), digests(other, other.replayFor(o2.id)));
    // A seek cancelled after it applied events beyond the next target: the next seek must rebuild
    // (backward), not treat the target as forward from a stale clock.
    const long = desk.controlReplay({ id: o.id, action: 'seek', value: endUs });
    while (r.session.lastUs < mid + 25 * 60e6) await new Promise(res => setImmediate(res));
    const back = desk.controlReplay({ id: o.id, action: 'seek', value: mid + 20 * 60e6 });
    assert.equal((await long).cancelled, true); assert.equal((await back).clockUs, mid + 20 * 60e6);
    const other2 = deskFor(runtime), o3 = await other2.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs });
    await other2.controlReplay({ id: o3.id, action: 'seek', value: mid + 20 * 60e6 });
    sameState(digests(desk, r), digests(other2, other2.replayFor(o3.id)));
    await shutdown(other2);
    // A seek that is superseded before it starts is skipped.
    const s1 = desk.controlReplay({ id: o.id, action: 'step', value: { seconds: 5 } });
    const s2 = desk.controlReplay({ id: o.id, action: 'seek', value: mid + 600e6 });
    const s3 = desk.controlReplay({ id: o.id, action: 'seek', value: mid + 60e6 });
    const [, x2, x3] = await Promise.all([s1, s2, s3]);
    assert.equal(x2.superseded, true); assert.equal(x3.clockUs, mid + 60e6);
    await shutdown(desk, other);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('reopen after a restart: saved session (instruments, range, clock, speed) restores the same state', async () => {
  const runtime = await temp();
  const root = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(root);
    const T = H13 + 40 * 60e6;
    const d1 = deskFor(runtime), o1 = await d1.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs, speed: 4 });
    await d1.controlReplay({ id: o1.id, action: 'seek', value: T });
    await d1.saveReplays();
    const first = digests(d1, d1.replayFor(o1.id));
    await shutdown(d1);
    const saved = JSON.parse(await readFile(join(runtime, 'desk', 'replays.json'), 'utf8')).sessions;
    assert.deepEqual(saved.map(x => [x.group, x.keys, x.fromUs, x.toUs, x.clockUs, x.speed]), [[o1.group, [A, B], H13, endUs, T, 4]]);
    // "Restart": a new service reads the saved list and reopens it through the public operations.
    const d2 = deskFor(runtime), ops = client(d2);
    const list = (await ops.call('replay-saved')).saved;
    const again = await ops.call('replay-reopen', { group: list[0].group });
    assert.equal(again.ok, true, again.error);
    const r2 = d2.replayFor(again.id);
    assert.equal(r2.session.clockUs, T); assert.equal(r2.session.speed, 4);
    sameState(digests(d2, r2), first);
    const after = await d2.savedReplays();
    assert.deepEqual(after.map(x => x.group), [again.group]); // the replaced entry is gone; the reopened one is saved
    await shutdown(d2);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('overlapping opens and reopens through the public operations get distinct groups, each controllable and saved', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), handLines());
    const desk = deskFor(runtime), ops = client(desk);
    const range = { source: 'sim', fromUs: H13, toUs: H13 + HOUR };
    const [es, nq] = await Promise.all([ops.call('replay-open', { ...range, keys: [A] }), ops.call('replay-open', { ...range, keys: [B] })]);
    assert.ok(es.ok && nq.ok);
    assert.notEqual(es.group, nq.group);
    assert.deepEqual([es.id, nq.id], [es.group + '|' + A, nq.group + '|' + B]);
    // Independent control: one event in each; neither touches the other.
    assert.equal((await ops.call('replay', { id: es.id, action: 'step', value: { events: 1 } })).ok, true);
    assert.deepEqual([desk.markets.get(es.id).tape.length, desk.markets.get(nq.id).tape.length], [1, 0]);
    await ops.call('replay', { id: nq.id, action: 'step', value: { events: 2 } });
    assert.deepEqual([desk.markets.get(es.id).tape.length, desk.markets.get(nq.id).tape.length], [1, 2]);
    const saved = (await ops.call('replay-saved')).saved;
    assert.deepEqual(saved.map(x => [x.group, x.keys, x.lines]).sort(), [[es.group, [A], 1], [nq.group, [B], 2]].sort());
    await shutdown(desk);
    // Restart; both reopened at once: new distinct groups, each at its own position; old entries replaced.
    const d2 = deskFor(runtime), ops2 = client(d2);
    const [e2, n2] = await Promise.all([ops2.call('replay-reopen', { group: es.group }), ops2.call('replay-reopen', { group: nq.group })]);
    assert.ok(e2.ok && n2.ok, e2.error || n2.error);
    assert.equal(new Set([es.group, nq.group, e2.group, n2.group]).size, 4);
    assert.deepEqual([d2.markets.get(e2.id).tape.length, d2.markets.get(n2.id).tape.length], [1, 2]);
    assert.deepEqual((await ops2.call('replay-saved')).saved.map(x => x.group).sort(), [e2.group, n2.group].sort());
    await shutdown(d2);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('reopen restores the exact message position: zero events, first event, part-way through a tie, completed tie', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), handLines());
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + HOUR };
    // [steps before saving, expected ES/NQ prints, expected ES gaps, expected next message]
    const cases = [
      [0, [0, 0], 0, A + ' ' + JSON.stringify(trade(A, T0, 6000.25, 2, 'B'))],
      [1, [1, 0], 0, B + ' ' + JSON.stringify(trade(B, T0, 21000, 1, 'S'))],
      [3, [2, 1], 0, A + ' ' + JSON.stringify(['GAP', A, 'bridge-reconnect'])], // stopped between the two t0+1 s messages
      [4, [2, 1], 1, B + ' ' + JSON.stringify(trade(B, T0 + 2e6, 21000.25, 4, 'B'))],
    ];
    for (const [steps, prints, gaps, next] of cases) {
      const d1 = deskFor(runtime), o = await d1.openReplay(range), r1 = d1.replayFor(o.id);
      if (steps) await d1.controlReplay({ id: o.id, action: 'step', value: { events: steps } });
      await d1.saveReplays();
      assert.deepEqual(counts(d1, r1), prints); assert.equal(nextMessage(r1), next);
      const before = digests(d1, r1); await shutdown(d1);
      const d2 = deskFor(runtime), list = await d2.savedReplays(), again = await d2.reopenReplay(list.find(x => x.group === o.group)), r2 = d2.replayFor(again.id);
      assert.deepEqual(counts(d2, r2), prints, 'after reopening at ' + steps + ' events');
      assert.equal(d2.markets.get(again.ids[0]).counters.gaps, gaps);
      assert.equal(nextMessage(r2), next); assert.equal(r2.session.clockUs, r1.session.clockUs);
      sameState(digests(d2, r2), before);
      await d2.controlReplay({ id: again.id, action: 'step', value: { events: 1 } }); // and the same thing happens next
      const d3 = deskFor(runtime), o3 = await d3.openReplay(range), r3 = d3.replayFor(o3.id);
      await d3.controlReplay({ id: o3.id, action: 'step', value: { events: steps + 1 } });
      sameState(digests(d2, r2), digests(d3, r3));
      await shutdown(d2, d3);
      await rm(join(runtime, 'desk'), { recursive: true, force: true });
    }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('exact reopen with heat: part-way tie after an event-count step, paused ×1000 play, and a pause during a running advance (simulated recording)', async () => {
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs };
    for (const stop of ['events', 'play', 'pause-during-advance']) {
      const d1 = deskFor(runtime), o = await d1.openReplay(range), r1 = d1.replayFor(o.id);
      if (stop === 'events') {
        await d1.controlReplay({ id: o.id, action: 'step', value: { seconds: 1500 } });
        await d1.controlReplay({ id: o.id, action: 'step', value: { events: 777 } });
        const i = r1.session.nextIndex(); assert.equal(r1.session.pending[i][0], r1.session.lastUs, 'stopped inside a receive-time tie');
      } else if (stop === 'pause-during-advance') {
        // A pause arriving while an advance is still running (e.g. a long play tick) waits for it,
        // so the reply and the saved position describe a finished, consistent state.
        const running = r1.session.advance(H13 + 50 * 60e6, true);
        while (r1.session.lines < 3000) await new Promise(res => setImmediate(res));
        const paused = await d1.controlReplay({ id: o.id, action: 'pause' });
        assert.equal(await running, 'done'); assert.equal(paused.clockUs, H13 + 50 * 60e6);
      } else {
        await d1.controlReplay({ id: o.id, action: 'speed', value: 1000 });
        await d1.controlReplay({ id: o.id, action: 'play' });
        await new Promise(res => setTimeout(res, 500));
        await d1.controlReplay({ id: o.id, action: 'pause' });
      }
      const before = digests(d1, r1), clock = r1.session.clockUs, next = nextMessage(r1);
      assert.ok(d1.markets.get(o.ids[0]).fine.since(0).length > 50, stop + ': heat columns exist (' + d1.markets.get(o.ids[0]).fine.since(0).length + ', clock +' + (r1.session.clockUs - H13) / 1e6 + ' s)');
      await shutdown(d1);
      const d2 = deskFor(runtime), saved = (await d2.savedReplays()).find(x => x.group === o.group), again = await d2.reopenReplay(saved), r2 = d2.replayFor(again.id);
      assert.equal(r2.session.clockUs, clock); assert.equal(nextMessage(r2), next);
      sameState(digests(d2, r2), before);
      // Continuing gives the same state as continuing without the restart.
      const d3 = deskFor(runtime), o3 = await d3.openReplay(range), r3 = d3.replayFor(o3.id);
      await d3.controlReplay({ id: o3.id, action: 'seek', value: clock }); // (seek consumes the whole tie at `clock`…)
      await d2.controlReplay({ id: again.id, action: 'step', value: { seconds: 61 } });
      await d3.controlReplay({ id: o3.id, action: 'step', value: { seconds: 61 } });
      sameState(digests(d2, r2), digests(d3, r3)); // …so after the next 61 s both are complete and equal
      await shutdown(d2, d3);
      await rm(join(runtime, 'desk'), { recursive: true, force: true });
    }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a damaged or unreadable saved list is reported and never overwritten; failed saves are reported', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), handLines());
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + HOUR };
    await mkdir(join(runtime, 'desk'), { recursive: true });
    const path = join(runtime, 'desk', 'replays.json');
    const damaged = [
      ['truncated', '{"version":2,"sessions":[{"group":"replay-1","source":"sim","keys":["CME:ESZ6"],"from'],
      ['invalid speed', JSON.stringify({ version: 2, sessions: [{ group: 'replay-1', source: 'sim', keys: [A], fromUs: H13, toUs: H13 + HOUR, clockUs: H13, speed: null, lines: 0, lastUs: 0, nextGridUs: H13 }] })],
      ['not a list', JSON.stringify({ version: 9, sessions: {} })],
    ];
    for (const [what, text] of damaged) {
      await writeFile(path, text);
      const desk = deskFor(runtime), ops = client(desk);
      await assert.rejects(desk.savedReplays(), /damaged.*left unchanged/, what);
      const listed = await ops.call('replay-saved'); assert.equal(listed.ok, false); assert.match(listed.error, /damaged/);
      const o = await ops.call('replay-open', range);
      assert.equal(o.ok, true); assert.match(o.saveError, /damaged/, what); // the replay works; saving is refused and said so
      const st = await ops.call('replay', { id: o.id, action: 'step', value: { events: 1 } }); assert.match(st.saveError, /damaged/);
      const cl = await ops.call('replay', { id: o.id, action: 'close' }); assert.match(cl.saveError, /damaged/);
      assert.equal(await readFile(path, 'utf8'), text, what + ': file left byte-for-byte unchanged');
      await shutdown(desk);
    }
    // Unreadable (a folder where the file should be): reported as unreadable, left as it is.
    await rm(path); await mkdir(path);
    const d2 = deskFor(runtime);
    await assert.rejects(d2.savedReplays(), /could not be read \(EISDIR\)/);
    const o2 = await d2.openReplay(range); assert.match(o2.saveError, /could not be read/);
    await shutdown(d2); await rm(path, { recursive: true });
    // No file = nothing saved yet (not an error). A failing disk is reported, and the old file survives.
    const d3 = deskFor(runtime);
    assert.deepEqual(await d3.savedReplays(), []);
    const o3 = await d3.openReplay(range); assert.equal(o3.saveError, undefined);
    const good = await readFile(path, 'utf8');
    d3.writeReplaysFile = async () => { throw Object.assign(Error('no space'), { code: 'ENOSPC' }); };
    const st3 = await d3.controlReplay({ id: o3.id, action: 'step', value: { events: 1 } });
    assert.match(st3.saveError, /could not be saved \(ENOSPC\)/);
    assert.equal(await readFile(path, 'utf8'), good);
    await shutdown(d3);
    // A clock-only entry from the earlier format reopens at its clock time and says so.
    await writeFile(path, JSON.stringify({ version: 1, sessions: [{ group: 'replay-7', source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + HOUR, clockUs: T0 + 2e6, speed: 2 }] }));
    const d4 = deskFor(runtime), legacy = await d4.reopenReplay((await d4.savedReplays())[0]);
    assert.match(legacy.approximate, /clock time/); assert.equal(legacy.group, 'replay-8');
    assert.deepEqual(counts(d4, d4.replayFor(legacy.id)), [2, 2]);
    await shutdown(d4);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('controls: steps stop at the end of the range; malformed values are refused before anything changes', async () => {
  const runtime = await temp();
  try {
    await recordLines(join(runtime, 'live-store'), handLines());
    const desk = deskFor(runtime);
    const o = await desk.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: T0 + 3e6, speed: 2 }), r = desk.replayFor(o.id);
    assert.equal(await r.session.step({ seconds: 60 }), 'ended');
    assert.equal(r.session.clockUs, T0 + 3e6); // not 57 s past the range end
    assert.deepEqual(counts(desk, r), [2, 2]); // the 13:12:05.5 ES print is outside the range
    assert.equal(await r.session.step({ barSeconds: 60 }), 'ended'); assert.equal(r.session.clockUs, T0 + 3e6);
    // An event-count step longer than what is left ends at the last message (the clock stays finite).
    const whole = await desk.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + HOUR }), rw = desk.replayFor(whole.id);
    assert.equal(await rw.session.step({ events: 100 }), 'ended');
    assert.equal(rw.session.clockUs, T0 + 125e6); assert.deepEqual(counts(desk, rw), [3, 2]);
    await desk.controlReplay({ id: whole.id, action: 'close' });
    await desk.controlReplay({ id: o.id, action: 'pause' });
    const savedBefore = await readFile(join(runtime, 'desk', 'replays.json'), 'utf8');
    const refused = [
      ['speed', 'invalid'], ['speed', NaN], ['speed', 0], ['speed', -1], ['speed', 5000], ['speed', Infinity], ['speed', null],
      ['step', {}], ['step', { events: 1.5 }], ['step', { events: -2 }], ['step', { events: 1, seconds: 1 }], ['step', { seconds: Infinity }],
      ['step', { seconds: -1 }], ['step', { barSeconds: 0.5 }], ['step', { events: '1e9' }], ['step', null],
      ['seek', 'abc'], ['seek', NaN], ['seek', null], ['bogus', 1],
    ];
    for (const [action, value] of refused) await assert.rejects(desk.controlReplay({ id: o.id, action, value }), undefined, action + ' ' + String(JSON.stringify(value)));
    assert.equal(r.session.speed, 2); assert.equal(r.session.clockUs, T0 + 3e6);
    assert.equal(await readFile(join(runtime, 'desk', 'replays.json'), 'utf8'), savedBefore);
    await assert.rejects(desk.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + HOUR, speed: 'fast' }), /speed/);
    await assert.rejects(desk.openReplay({ source: 'sim', keys: [A, A], fromUs: H13, toUs: H13 + HOUR }), /Invalid replay request/);
    // A refused seek does not cancel the one that is running.
    const long = desk.controlReplay({ id: o.id, action: 'seek', value: H13 }); // backward: rebuilds
    await assert.rejects(desk.controlReplay({ id: o.id, action: 'seek', value: 'later' }));
    assert.equal((await long).cancelled, undefined);
    await shutdown(desk);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('replay requests are validated; history for a replay chart never extends past its first event', async () => {
  const runtime = await temp();
  try {
    const desk = deskFor(runtime);
    await assert.rejects(desk.openReplay({ source: 'sim', keys: ['bad key'], fromUs: H13, toUs: H13 + 1 }), /Invalid replay request/);
    await assert.rejects(desk.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 8 * 86400e6 }), /7 days/);
    await assert.rejects(desk.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + HOUR }), /No recorded data/);
    // Bars: [.., .., .., type, startUs, endUs, ...]; first replay event at 13:30.
    const first = H13 + 1800e6, row = (s, e) => ['CME', 'ESZ6', 1, 'minute', s, e];
    const rows = [row(H13 + 1680e6, H13 + 1740e6), row(H13 + 1740e6, H13 + 1800e6), row(H13 + 1800e6, H13 + 1860e6), row(H13 + 1770e6, H13 + 1830e6)];
    assert.deepEqual(clampReplayBars(rows, first), rows.slice(0, 2)); // a bar ending at 13:30:00 is complete; later ones are cut
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// Replay G1-S2: hour indexes and coverage, checkpoint seeks, the checkpoint memory cap, and
// on-disk checkpoints for restart. Every comparison is against a replay that never used a
// checkpoint (full state digest).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, writeFile, stat, appendFile, readdir, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { rangeCoverage, readRangeBatches, hourIndex, hourFile, scanHour, QUIET_US } from '../server/desk/recorder.mjs';
import { ReplaySession } from '../server/desk/replay.mjs';
import { Market } from '../server/desk/market.mjs';
import { FORWARD_JUMP_US } from '../server/desk/service.mjs';
import { copyState, toPortable, fromPortable } from '../server/desk/checkpoint.mjs';
import { HOUR, H13, A, B, temp, trade, recordLines, recordSimulated, deskFor, deskWithoutKeyframes, shutdown, client, counts, nextMessage, digests, sameState } from './helpers/replay-fixtures.mjs';

const MIN = 60e6;
const at = (h, m, s = 0) => H13 + (h - 13) * HOUR + m * MIN + s * 1e6; // a UTC time on 2026-10-06, µs

test('hour index and coverage: present/missing hours, absent instrument, before/after, quiet stretches, GAPs, damaged file', async () => {
  const root = await temp();
  try {
    // ES: 13:10:00, 13:10:30, then nothing until 13:15:00 (a GAP), hour 14 not recorded, 15:00:10.
    await recordLines(root, [
      [at(13, 10), trade(A, at(13, 10), 6000, 1, 'B')], [at(13, 10, 30), trade(A, at(13, 10, 30), 6000.25, 1, 'S')],
      [at(13, 15), ['GAP', A, 'bridge-reconnect']], [at(15, 0, 10), trade(A, at(15, 0, 10), 6001, 2, 'B')],
    ]);
    // The recorder wrote each hour's index when it closed the file.
    const file13 = hourFile(root, '2026-10-06', 'sim', A, 13);
    const idx = JSON.parse(await readFile(file13.replace('.ndjson.gz', '.idx.json'), 'utf8'));
    assert.deepEqual([idx.lines, idx.firstUs, idx.lastUs, idx.gaps, idx.quiet, idx.damaged, idx.size], [3, at(13, 10), at(13, 15), [at(13, 15)], [{ fromUs: at(13, 10, 30), toUs: at(13, 15) }], false, (await stat(file13)).size]);

    // The figures counted while writing equal a full scan of the file.
    const { version, size, mtimeMs, ...counted } = idx; void version; void size; void mtimeMs;
    assert.deepEqual(counted, await scanHour(file13));
    const cov = await rangeCoverage(root, 'sim', A, at(12, 30), at(16, 0));
    // On a mismatch, say what was on disk (names, sizes) and what could not be read (Windows run, Oct 11: hour 15 once absent).
    const listing = async () => JSON.stringify(await Promise.all((await readdir(dirname(file13)).catch(e => [e.code])).map(async n => [n, (await stat(join(dirname(file13), n)).catch(e => ({ size: e.code }))).size])));
    assert.deepEqual(cov.present, [at(13, 0), at(15, 0)], 'files: ' + await listing() + ' unreadable: ' + JSON.stringify(cov.unreadable));
    assert.deepEqual(cov.unreadable, []);
    assert.deepEqual(cov.missing, [{ fromUs: at(14, 0), toUs: at(15, 0) }]);
    assert.equal(cov.absent, false);
    assert.deepEqual([cov.firstUs, cov.lastUs], [at(13, 10), at(15, 0, 10)]);
    assert.deepEqual(cov.before, { fromUs: at(12, 30), toUs: at(13, 10) });
    assert.deepEqual(cov.after, { fromUs: at(15, 0, 10), toUs: at(16, 0) });
    assert.deepEqual(cov.quiet, [{ fromUs: at(13, 10, 30), toUs: at(13, 15) }]); // 4.5 min with no message (≥ 2 min)
    assert.deepEqual(cov.gaps, [at(13, 15)]);
    assert.deepEqual(cov.damaged, []);
    // A range cut inside an hour: first/last are the messages inside the range; the cut quiet stretch is clipped.
    const cut = await rangeCoverage(root, 'sim', A, at(13, 10, 15), at(13, 14));
    assert.deepEqual([cut.firstUs, cut.lastUs, cut.quiet], [at(13, 10, 30), at(13, 10, 30), [{ fromUs: at(13, 10, 30), toUs: at(13, 14) }]]);
    assert.equal(QUIET_US, 120e6);
    // NQ has nothing in the range: reported absent; a session with ES and NQ still opens.
    assert.equal((await rangeCoverage(root, 'sim', B, at(12, 30), at(16, 0))).absent, true);
    const s = new ReplaySession({ root, source: 'sim', keys: [A, B], fromUs: at(12, 30), toUs: at(16, 0) });
    await s.open(); assert.equal(s.coverage[B].absent, true); assert.equal(s.coverage[A].absent, false); s.close();

    // A desk restarted in the same hour writes the next segment (13.p001) with its own index; the first file is not touched.
    const size13 = (await stat(file13)).size;
    await recordLines(root, [[at(13, 40), trade(A, at(13, 40), 6002, 1, 'B')]]);
    assert.equal((await stat(file13)).size, size13);
    assert.deepEqual([(await hourIndex(file13)).lines, (await hourIndex(file13.replace('13.ndjson.gz', '13.p001.ndjson.gz'))).lines], [3, 1]);
    // A file changed after its index was written (here: torn gzip data added to it) gets its index rebuilt and is
    // reported as damaged; its readable lines still count, the later segment is still read, and the interval
    // from its last readable message to the next segment's first is reported as possibly missing.
    await appendFile(file13, Buffer.from([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02]));
    const torn = await rangeCoverage(root, 'sim', A, at(13, 0), at(14, 0));
    assert.deepEqual(torn.damaged, [{ hourUs: at(13, 0), part: 0, file: '13.ndjson.gz', unreadableLines: 0, truncated: true }]);
    assert.deepEqual(torn.uncertain, [{ hourUs: at(13, 0), part: 0, file: '13.ndjson.gz', fromUs: at(13, 15), toUs: at(13, 40), lostFromUs: at(13, 15), resumedUs: at(13, 40), startsBeforeRange: false, endsAfterRange: false }]);
    assert.deepEqual([torn.lastUs, (await hourIndex(file13)).lines], [at(13, 40), 3]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('reader skip: whole hours skipped by their index, the rest line by line; a short recording is detected', async () => {
  const root = await temp();
  try {
    await recordLines(root, [
      [at(13, 1), trade(A, at(13, 1), 6000, 1, 'B')], [at(13, 2), trade(A, at(13, 2), 6000, 2, 'B')], [at(13, 3), trade(A, at(13, 3), 6000, 3, 'B')],
      [at(14, 1), trade(A, at(14, 1), 6000, 4, 'B')], [at(14, 2), trade(A, at(14, 2), 6000, 5, 'B')],
    ]);
    const read = async (skip, from = at(13, 0)) => { const p = { skipped: 0 }, sizes = []; for await (const b of readRangeBatches(root, 'sim', A, from, at(15, 0), 4096, skip, p)) for (const l of b) sizes.push(l[6]); return { sizes, skipped: p.skipped }; };
    assert.deepEqual(await read(0), { sizes: [1, 2, 3, 4, 5], skipped: 0 });
    assert.deepEqual(await read(3), { sizes: [4, 5], skipped: 3 }); // hour 13 skipped whole by its index
    assert.deepEqual(await read(4), { sizes: [5], skipped: 4 });
    assert.deepEqual(await read(1, at(13, 1, 30)), { sizes: [3, 4, 5], skipped: 1 }); // range starts inside hour 13: counted line by line
    assert.deepEqual(await read(9), { sizes: [], skipped: 5 }); // fewer lines than asked: reported
    assert.deepEqual(await read(3, at(13, 1, 30)), { sizes: [5], skipped: 3 }); // hour 13 is cut by the range start: its index count (3) must not be used
    const s = new ReplaySession({ root, source: 'sim', keys: [A], fromUs: at(13, 0), toUs: at(15, 0) });
    await assert.rejects(s.openAt({ atUs: at(14, 3), clockUs: at(14, 3), firstUs: at(13, 1), lines: 9, consumed: [9], lastUs: at(14, 2), nextGridUs: at(14, 3) + 250e3 }), /fewer messages/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('checkpoint copy: shared references stay shared, closures re-created, unknown classes and functions refused, portable round trip', () => {
  const m = new Market(A);
  m.apply(['QI', A, 0, 1, [[6000, 5, 1, 0]], [[6000.25, 7, 2, 0]]]);
  m.apply(['T', A, 'U', 2, 6000.25, 3, 'B', '', '', '', 2, 0, 0, 0]);
  const shared = { tag: 'x' }; m.signals.list.push(shared); m.signals.byId.set('x', shared);
  const { value, bytes } = m.checkpoint();
  assert.ok(bytes > 0);
  assert.equal(value.signals.list.at(-1), value.signals.byId.get('x')); // one object, still shared
  assert.notEqual(value.signals.byId.get('x'), shared);                  // and not the original
  assert.equal(value.bookView, undefined); assert.equal(value.mbo.onEvent, undefined);
  const back = Market.restore(fromPortable(toPortable(value)));
  assert.equal(typeof back.bookView.peak, 'function'); assert.equal(typeof back.mbo.onEvent, 'function');
  assert.equal(back.stateDigest(), m.stateDigest());
  back.apply(['T', A, 'U', 3, 6000, 1, 'S', '', '', '', 3, 0, 0, 0]);
  assert.equal(Market.restore(value).tape.length, 1); // using a restored market never changes the checkpoint
  // A market with no trades yet restores to a working tape (a tape is copied to its length, at least 64).
  const empty = Market.restore(new Market(B).checkpoint().value);
  for (let i = 0; i < 100; i++) empty.apply(['T', B, 'U', 10 + i, 21000, 1, 'B', '', '', '', 10 + i, 0, 0, 0]);
  assert.equal(empty.tape.length, 100);
  class Unknown {}
  assert.throws(() => copyState({ a: new Unknown() }), /unregistered class Unknown at \$\.a/);
  assert.throws(() => copyState({ f: () => 1 }), /unexpected function at \$\.f/);
});

test('backward seeks resume from the nearest 5-minute checkpoint and give the same state as a replay from the start', async () => {
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs };
    const d = deskFor(runtime), o = await d.openReplay(range), r = d.replayFor(o.id);
    await d.controlReplay({ id: o.id, action: 'seek', value: endUs });
    // First message 13:00:05 → checkpoints at every 5 minutes from 13:05 to the 15:20 range end,
    // including the 14:00–15:00 outage (state unchanged then, but the clock passes those times).
    const expected = []; for (let t = at(13, 5); t <= at(15, 20); t += 5 * MIN) expected.push(t);
    assert.deepEqual(r.checkpoints.map(c => c.position.atUs), expected);
    assert.equal(expected.length, 28);
    // [target, checkpoint expected to be used]
    const cases = [[at(14, 37, 12.5), at(14, 35)], [at(15, 7) + 123457, at(15, 5)], [at(13, 30), at(13, 30)], [at(13, 4, 59), null], [at(15, 7) + 123457, at(15, 5)]];
    for (const [target, from] of cases) {
      await d.controlReplay({ id: o.id, action: 'seek', value: target });
      assert.equal(r.lastRebuild.fromCheckpointUs, from);
      assert.equal(r.session.clockUs, target);
      const ref = deskFor(runtime); ref.checkpointCapBytes = 0; // never uses a checkpoint
      const o2 = await ref.openReplay(range); await ref.controlReplay({ id: o2.id, action: 'seek', value: target });
      sameState(digests(d, r), digests(ref, ref.replayFor(o2.id)));
      assert.equal(nextMessage(r), nextMessage(ref.replayFor(o2.id)));
      await shutdown(ref);
      await d.controlReplay({ id: o.id, action: 'seek', value: endUs }); // move past again, so the next case seeks backward
    }
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('forward seeks resume from a kept checkpoint ahead of the position (at least FORWARD_JUMP_US) and give the same state as a replay from the start', async () => {
  // Oct 12 Windows checkpoint: 12 markets, 16:22:37 → 16:58:00.604 applied 10.8 M messages (57 s) although the
  // 16:50 checkpoint was kept. Each case below: [from, target, checkpoint expected (null = messages applied)].
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs };
    const d = deskFor(runtime), o = await d.openReplay(range), r = d.replayFor(o.id);
    await d.controlReplay({ id: o.id, action: 'seek', value: endUs }); // keeps checkpoints 13:05 … 15:20
    const cases = [
      [at(13, 2), at(14, 37, 12.5), at(14, 35)], // far ahead: from the last checkpoint at or before the target
      [at(15, 6), at(15, 7) + 123457, null], // no checkpoint between position and target: messages applied
      [at(15, 4, 30), at(15, 7), null], // 15:05 is ahead but under a minute away: messages applied
      [at(13, 20), at(13, 30), at(13, 30)], // checkpoint exactly at the target
      [at(13, 7) + 5, at(15, 20), at(15, 20)], // the range end, across the 14:00 outage
    ];
    for (const [from, target, cp] of cases) {
      await d.controlReplay({ id: o.id, action: 'seek', value: endUs }); await d.controlReplay({ id: o.id, action: 'seek', value: from }); // backward (rebuild) to the start position
      assert.equal(r.lastRebuild.direction, 'backward');
      await d.controlReplay({ id: o.id, action: 'seek', value: target });
      assert.equal(r.session.clockUs, target);
      if (cp === null) assert.equal(r.lastRebuild.direction, 'backward', 'no forward rebuild for ' + target);
      else assert.deepEqual([r.lastRebuild.direction, r.lastRebuild.fromCheckpointUs], ['forward', cp]);
      const ref = deskFor(runtime); ref.checkpointCapBytes = 0; // never uses a checkpoint
      const o2 = await ref.openReplay(range); await ref.controlReplay({ id: o2.id, action: 'seek', value: target });
      sameState(digests(d, r), digests(ref, ref.replayFor(o2.id)));
      assert.equal(nextMessage(r), nextMessage(ref.replayFor(o2.id)));
      await shutdown(ref);
    }
    assert.equal(FORWARD_JUMP_US, 60e6);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('checkpoint memory stays under the cap (spacing doubles); with no room, seeks rebuild from the start — same state either way', async t => {
  const deskFor = deskWithoutKeyframes; // this test checks the in-memory / per-replay checkpoint paths: persisted keyframes (item 4) are kept out
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs };
    const free = deskFor(runtime), of = await free.openReplay(range), rf = free.replayFor(of.id);
    const heap0 = process.memoryUsage().heapUsed;
    await free.controlReplay({ id: of.id, action: 'seek', value: endUs });
    const largest = Math.max(...rf.checkpoints.map(c => c.bytes));
    t.diagnostic(rf.checkpoints.length + ' checkpoints: ' + (rf.checkpointBytes / 1e6).toFixed(1) + ' MB estimated (largest ' + (largest / 1e6).toFixed(2) + ' MB); heap change ' + ((process.memoryUsage().heapUsed - heap0) / 1e6).toFixed(1) + ' MB');
    const T = at(15, 7) + 123457;
    await free.controlReplay({ id: of.id, action: 'seek', value: T });
    const want = digests(free, rf);
    for (const cap of [Math.floor(3.5 * largest), 0]) {
      const d = deskFor(runtime); d.checkpointCapBytes = cap;
      const o = await d.openReplay(range), r = d.replayFor(o.id);
      await d.controlReplay({ id: o.id, action: 'seek', value: endUs });
      assert.ok(r.checkpointBytes <= cap, r.checkpointBytes + ' ≤ ' + cap);
      if (cap) {
        assert.ok(r.checkpoints.length >= 1 && r.checkpoints.length < rf.checkpoints.length, String(r.checkpoints.length));
        const k = Math.log2(r.checkpointEvery / 300e6); assert.ok(Number.isInteger(k) && k >= 1, 'spacing doubled: ' + r.checkpointEvery / MIN + ' min');
        assert.ok(r.checkpoints.every(c => c.position.atUs % r.checkpointEvery === 0));
      } else assert.equal(r.checkpoints.length, 0);
      await d.controlReplay({ id: o.id, action: 'seek', value: T });
      assert.equal(r.lastRebuild.fromCheckpointUs, cap ? [...r.checkpoints].reverse().find(c => c.position.atUs <= T)?.position.atUs ?? null : null);
      sameState(digests(d, r), want);
      await shutdown(d);
    }
    await shutdown(free);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('restart: an on-disk checkpoint of the exact position is used, and refused (with the reason) when damaged, stale or the recording changed', async () => {
  const deskFor = deskWithoutKeyframes; // this test checks the in-memory / per-replay checkpoint paths: persisted keyframes (item 4) are kept out
  const runtime = await temp();
  try {
    const { endUs } = await recordSimulated(join(runtime, 'live-store'));
    const range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs };
    const stopAt = async () => { // a replay stopped inside a receive-time tie, then the desk shuts down
      const d = deskFor(runtime), o = await d.openReplay(range), r = d.replayFor(o.id);
      await d.controlReplay({ id: o.id, action: 'step', value: { seconds: 1500 } });
      await d.controlReplay({ id: o.id, action: 'step', value: { events: 777 } });
      await d.persistReplays();
      return { d, o, r, state: digests(d, r), next: nextMessage(r), clock: r.session.clockUs };
    };
    // Used: no replay from the start; same state, clock and next message; continuing matches a replay that never stopped.
    const a = await stopAt(); await shutdown(a.d);
    assert.ok((await stat(join(runtime, 'desk', 'replay-checkpoints', a.o.group + '.ckpt'))).size > 1000);
    const d2 = deskFor(runtime), ops = client(d2);
    const re = await ops.call('replay-reopen', { group: a.o.group });
    assert.equal(re.ok, true, re.error); assert.equal(re.checkpoint, 'used');
    const r2 = d2.replayFor(re.id);
    assert.equal(r2.restoredFrom, 'checkpoint');
    assert.equal(r2.session.clockUs, a.clock); assert.equal(nextMessage(r2), a.next);
    sameState(digests(d2, r2), a.state);
    await assert.rejects(stat(join(runtime, 'desk', 'replay-checkpoints', a.o.group + '.ckpt')), /ENOENT/); // the replaced entry's checkpoint is removed
    const cont = deskFor(runtime), oc = await cont.openReplay(range);
    await cont.controlReplay({ id: oc.id, action: 'step', value: { seconds: 1500 } }); await cont.controlReplay({ id: oc.id, action: 'step', value: { events: 777 } });
    await d2.controlReplay({ id: re.id, action: 'step', value: { seconds: 300 } }); await cont.controlReplay({ id: oc.id, action: 'step', value: { seconds: 300 } });
    sameState(digests(d2, r2), digests(cont, cont.replayFor(oc.id)));
    await shutdown(d2, cont);

    // Damaged checkpoint file: not used (said so), the exact position is rebuilt by replay instead.
    const b = await stopAt(); await shutdown(b.d);
    await writeFile(join(runtime, 'desk', 'replay-checkpoints', b.o.group + '.ckpt'), 'not a checkpoint');
    const d3 = deskFor(runtime), rb = await d3.reopenReplay((await d3.savedReplays()).find(x => x.group === b.o.group));
    assert.equal(rb.checkpoint, 'not used: checkpoint damaged'); assert.equal(d3.replayFor(rb.id).restoredFrom, 'replay');
    sameState(digests(d3, d3.replayFor(rb.id)), b.state);
    await shutdown(d3);

    // Stale: the saved position moved on after the checkpoint was written.
    const c = await stopAt();
    const lastBefore = c.r.session.lastUs;
    await c.d.controlReplay({ id: c.o.id, action: 'step', value: { events: 1 } }); // saves the new position; no new checkpoint
    assert.equal(c.r.session.lastUs, lastBefore, 'still inside the same receive-time tie: only the message count differs');
    const moved = digests(c.d, c.r); await shutdown(c.d);
    const d4 = deskFor(runtime), rc = await d4.reopenReplay((await d4.savedReplays()).find(x => x.group === c.o.group));
    assert.equal(rc.checkpoint, 'not used: checkpoint is for a different position');
    sameState(digests(d4, d4.replayFor(rc.id)), moved);
    await shutdown(d4);

    // The recording changed under the checkpoint: a segment added to an hour the position depends on (a later
    // desk restart inside 13:00), or the first segment replaced by a different smaller file (content identity
    // cases — larger, same-size, same bytes, legacy, growth — are in the 'durable checkpoint identity' test). Each time the checkpoint is not used; the saved position is rebuilt on the
    // recording as it is now.
    const file = hourFile(join(runtime, 'live-store'), '2026-10-06', 'sim', A, 13);
    const changed = async (label, change) => {
      const e = await stopAt(); await shutdown(e.d);
      await change();
      const d5 = deskFor(runtime), saved5 = (await d5.savedReplays()).find(x => x.group === e.o.group), r5 = await d5.reopenReplay(saved5);
      assert.equal(r5.checkpoint, 'not used: recording changed since the checkpoint', label);
      const fresh = deskFor(runtime), of = await fresh.openReplay({ ...range, position: saved5 }); // the saved position, replayed on the recording as it is now
      sameState(digests(d5, d5.replayFor(r5.id)), digests(fresh, fresh.replayFor(of.id)));
      await shutdown(d5, fresh);
    };
    await changed('segment added', async () => {
      const before = (await readdir(dirname(file))).filter(n => n.startsWith('13.') && n.endsWith('.ndjson.gz')).length;
      await recordLines(join(runtime, 'live-store'), [[at(13, 59), trade(A, at(13, 59), 6000, 1, 'B')]]);
      assert.equal((await readdir(dirname(file))).filter(n => n.startsWith('13.') && n.endsWith('.ndjson.gz')).length, before + 1);
    });
    await changed('replaced', async () => {
      const other = await temp(), oldSize = (await stat(file)).size;
      try {
        const filler = []; for (let i = 0; i < 40000; i++) filler.push([at(13, 0, 6) + i * 50e3, ['GAP', A, 'x']]);
        await recordLines(other, filler);
        await rm(file.replace('.ndjson.gz', '.idx.json'), { force: true }); await writeFile(file, await readFile(hourFile(other, '2026-10-06', 'sim', A, 13)));
        assert.ok((await stat(file)).size < oldSize);
      } finally { await rm(other, { recursive: true, force: true }); }
    });
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('durable checkpoint identity: reused only while the recorded content it depends on is provably the same (GPT FIX4 review: larger rewrite, 5 vs 21 contracts)', async () => {
  const { gzipSync, gunzipSync: gunzip, createGzip, constants } = await import('node:zlib');
  const v8 = await import('node:v8');
  const t = H13 + 600e6, range = { source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 1200e6 };
  const row = (time, size, side, price) => [time, ...trade(A, time, price, size, side)];
  const body = rows => rows.map(r => JSON.stringify(r) + '\n').join('');
  const original = [row(t, 2, 'B', 6000), row(t + 1e6, 3, 'S', 6000.25)]; // 5 contracts
  const changed = 'recording changed since the checkpoint';
  /** Place the recording (stored gzip, so sizes are predictable), replay to just after both trades, persist, stop; change it; reopen. */
  const scenario = async (label, { prepare = async () => {}, change }, expect) => {
    const runtime = await temp();
    try {
      const store = join(runtime, 'live-store'), file = hourFile(store, '2026-10-06', 'sim', A, 13);
      await mkdir(dirname(file), { recursive: true }); await writeFile(file, gzipSync(body(original), { level: 0 }));
      await prepare({ store, file });
      const d = deskFor(runtime), o = await d.openReplay(range);
      await d.controlReplay({ id: o.id, action: 'seek', value: t + 2e6 }); await d.persistReplays();
      const saved = (await d.savedReplays()).find(x => x.group === o.group);
      assert.equal(d.markets.get(o.id).tape.volume, 5, label); await shutdown(d);
      await new Promise(f => setTimeout(f, 30)); await change({ runtime, store, file, group: o.group });
      const d2 = deskFor(runtime), re = await d2.reopenReplay(saved);
      const fresh = deskFor(runtime), of = await fresh.openReplay({ ...range, position: saved }); // the saved position on the recording as it is now
      assert.equal(re.checkpoint, expect === 'used' ? 'used' : 'not used: ' + expect, label);
      const got = { volume: d2.markets.get(re.id).tape.volume, fresh: fresh.markets.get(of.id).tape.volume };
      sameState(digests(d2, d2.replayFor(re.id)), digests(fresh, fresh.replayFor(of.id)));
      await shutdown(d2, fresh);
      return got;
    } finally { await rm(runtime, { recursive: true, force: true }); }
  };
  // GPT's exact case: the same two positions and times now total 21 contracts, in a larger file.
  const larger = await scenario('larger rewrite, different prefix', { change: async ({ file }) => {
    const before = (await stat(file)).size, replacement = gzipSync(body([row(t, 8, 'B', 6000), row(t + 1e6, 13, 'S', 6000.25)]), { level: 0 });
    assert.ok(replacement.length > before); await writeFile(file, replacement);
  } }, changed);
  assert.deepEqual(larger, { volume: 21, fresh: 21 });
  const same = await scenario('same size, different content', { change: async ({ file }) => {
    const before = await readFile(file), replacement = gzipSync(body([row(t, 9, 'B', 6000), row(t + 1e6, 3, 'S', 6000.25)]), { level: 0 });
    assert.equal(replacement.length, before.length); await writeFile(file, replacement);
  } }, changed);
  assert.deepEqual(same, { volume: 12, fresh: 12 });
  await scenario('same content rewritten (another time)', { change: async ({ file }) => { await writeFile(file, await readFile(file)); } }, 'used'); // identical bytes: provably the same
  assert.deepEqual(await scenario('smaller replacement', { change: async ({ file }) => {
    const before = (await stat(file)).size, replacement = gzipSync(body([row(t, 1, 'B', 6000), row(t + 1e6, 3, 'S', 6000.25)]), { level: 9 });
    assert.ok(replacement.length < before); await writeFile(file, replacement);
  } }, changed), { volume: 4, fresh: 4 });
  await scenario('segment added', { change: async ({ store }) => { await recordLines(store, [[t + 300e6, trade(A, t + 300e6, 6001, 1, 'B')]]); } }, changed);
  await scenario('segment removed', {
    prepare: async ({ store }) => { await recordLines(store, [[t + 300e6, trade(A, t + 300e6, 6001, 1, 'B')]]); }, // 13.p001, after the position
    change: async ({ file }) => { await rm(file.replace('13.ndjson.gz', '13.p001.ndjson.gz')); },
  }, changed);
  // Legacy checkpoint without content fingerprints: refused with its reason, rebuilt by replay at the saved position.
  await scenario('older checkpoint without fingerprints', { change: async ({ runtime, group }) => {
    const path = join(runtime, 'desk', 'replay-checkpoints', group + '.ckpt'), cp = v8.deserialize(gunzip(await readFile(path)));
    delete cp.identity; cp.files = [{ key: A, hourUs: H13, size: 1 }]; // the pre-FIX5 shape: segment sizes, no read identity
    await writeFile(path, gzipSync(v8.serialize(cp), { level: 1 }));
  } }, 'checkpoint has no recording fingerprints (older format): rebuilt by replay');
  // Legitimate growth: the newest segment was cut at a flush when the checkpoint was written and its gzip stream has
  // since continued (earlier bytes unchanged). The checkpoint is used; the added print comes after the position.
  const grow = await temp();
  try {
    const store = join(grow, 'live-store'), file = hourFile(store, '2026-10-06', 'sim', A, 13);
    const z = createGzip({ level: 3 }), chunks = []; z.on('data', c => chunks.push(c));
    z.write(body(original)); await new Promise(r => z.flush(constants.Z_SYNC_FLUSH, r));
    const head = Buffer.concat(chunks); chunks.length = 0;
    const ended = new Promise(r => z.on('end', r)); z.end(body([row(t + 400e6, 7, 'B', 6002)])); await ended;
    const tail = Buffer.concat(chunks);
    await mkdir(dirname(file), { recursive: true }); await writeFile(file, head);
    const d = deskFor(grow), o = await d.openReplay(range);
    await d.controlReplay({ id: o.id, action: 'seek', value: t + 2e6 }); await d.persistReplays();
    const saved = (await d.savedReplays()).find(x => x.group === o.group); await shutdown(d);
    await writeFile(file, Buffer.concat([head, tail])); // grown; prefix byte-identical
    const d2 = deskFor(grow), re = await d2.reopenReplay(saved), fresh = deskFor(grow), of = await fresh.openReplay({ ...range, position: saved });
    assert.equal(re.checkpoint, 'used');
    sameState(digests(d2, d2.replayFor(re.id)), digests(fresh, fresh.replayFor(of.id)));
    assert.equal(d2.markets.get(re.id).tape.volume, 5);
    await d2.controlReplay({ id: re.id, action: 'seek', value: t + 500e6 }); assert.equal(d2.markets.get(re.id).tape.volume, 12);
    await shutdown(d2, fresh);
    // The same growth in a segment that is not the newest one is a change: its added lines come before the next segment's.
    await rm(join(grow, 'desk'), { recursive: true, force: true }); await writeFile(file, head);
    await recordLines(store, [[t + 300e6, trade(A, t + 300e6, 6001, 1, 'B')]]); // 13.p001, after the position
    const d3 = deskFor(grow), o3 = await d3.openReplay(range);
    await d3.controlReplay({ id: o3.id, action: 'seek', value: t + 2e6 }); await d3.persistReplays();
    const saved3 = (await d3.savedReplays()).find(x => x.group === o3.group); await shutdown(d3);
    await writeFile(file, Buffer.concat([head, tail]));
    const d4 = deskFor(grow), re4 = await d4.reopenReplay(saved3);
    assert.equal(re4.checkpoint, 'not used: recording changed since the checkpoint');
    await shutdown(d4);
  } finally { await rm(grow, { recursive: true, force: true }); }
});

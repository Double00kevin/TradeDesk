// perf/seek-under-load: replay seeks and reopens while the hub is busy with live work.
// - turns.mjs: while a foreground operation (a seek, step, open or reopen someone waits for) runs, background pieces (live
//   history merges, snapshot builds) leave it free event-loop iterations, so its chains of I/O steps are not paced at one
//   step per background piece; background work keeps a fair share and all of the loop otherwise; the two classes alternate.
// - A reopen while live back-fills merge in pieces (a desk start) takes about as long as without them (many times longer before).
// - stepped() runs small steps together (a turn per time slice, not per step).
// - The recording prefixes a seek read are kept as verified: a later seek back into them hashes nothing again; a file
//   modified after the replay opened is not kept, and a changed file is still refused.
// - estimateLines (now concurrent) gives the sums of the sequential loop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, cp, stat, utimes, readdir, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import * as turns from '../server/desk/turns.mjs';
const { fairTurn, backgroundTurn, inForeground, foregroundActive } = turns;
import { stepped } from '../server/desk/service.mjs';
import { verifyReadIdentity, hourSegments, hourIndex } from '../server/desk/recorder.mjs';
import { A, B, H13, HOUR, temp, deskFor, deskWithoutKeyframes, shutdown, digests, sameState, recordSimulated } from './helpers/replay-fixtures.mjs';

const MIN = 60e6;
const busy = ms => { const t = performance.now(); while (performance.now() - t < ms); };
const immediate = () => new Promise(r => setImmediate(r));
/** Background jobs doing `pieceMs` pieces until stopped; returns { stop(), pieces(), busyMs() }. */
function backgroundJobs(n, pieceMs, turn = backgroundTurn) {
  let stop = false, pieces = 0;
  const done = Promise.all(Array.from({ length: n }, async () => { while (!stop) { busy(pieceMs); pieces++; await turn(); } }));
  return { stop: () => { stop = true; return done; }, pieces: () => pieces, busyMs: () => pieces * pieceMs };
}

test('turns: a foreground operation\'s chain of event-loop steps is not paced by background pieces, and background keeps a fair share', async () => {
  const jobs = backgroundJobs(6, 15);
  try {
    await immediate(); await immediate();
    // 300 dependent steps (each needs an event-loop iteration: as a chain of stats, reads, digests or zlib chunks does).
    const t0 = performance.now(), p0 = jobs.pieces();
    const inside = await inForeground(async () => { const seen = foregroundActive(); for (let i = 0; i < 300; i++) await immediate(); for (let i = 0; i < 50; i++) await stat(import.meta.dirname); return seen; });
    const ms = performance.now() - t0, share = (jobs.pieces() - p0) * 15 / ms;
    assert.equal(inside, true); assert.equal(foregroundActive(), false);
    // One step per background piece (before) is ≥ 350 × 15 ms = 5.2 s; with rests the chain runs between pieces.
    assert.ok(ms < 1500, 'foreground chain took ' + Math.round(ms) + ' ms');
    // Background still ran meanwhile (rests are at most as long as the piece before them: about half of the loop).
    if (ms > 300) assert.ok(share > 0.3, 'background share ' + share.toFixed(2));
    // Without a foreground operation, background pieces run back to back (no rests): nearly all of the loop.
    const t1 = performance.now(), p1 = jobs.pieces();
    while (performance.now() - t1 < 600) await new Promise(r => setTimeout(r, 50));
    const idleShare = (jobs.pieces() - p1) * 15 / (performance.now() - t1);
    assert.ok(idleShare > 0.8, 'background share without a foreground operation ' + idleShare.toFixed(2));
  } finally { await jobs.stop(); }
});

test('turns: replay pieces and background pieces alternate; each class keeps its own order', async () => {
  const order = [];
  const job = (name, turn, n) => (async () => { for (let i = 0; i < n; i++) { await turn(); order.push(name + i); } })();
  await Promise.all([job('f', fairTurn, 3), job('b', backgroundTurn, 3)]);
  for (let i = 1; i < order.length; i++) assert.notEqual(order[i][0], order[i - 1][0], 'alternating: ' + order.join(' '));
  assert.deepEqual(order.filter(x => x[0] === 'f'), ['f0', 'f1', 'f2']); assert.deepEqual(order.filter(x => x[0] === 'b'), ['b0', 'b1', 'b2']);
  // A foreground operation: replay pieces are not held by the background rests.
  const jobs = backgroundJobs(3, 10);
  try {
    const t0 = performance.now(); let turns = 0;
    await inForeground(async () => { for (let i = 0; i < 20; i++) { await fairTurn(); turns++; } });
    assert.equal(turns, 20); assert.ok(performance.now() - t0 < 20 * 10 * 2 + 300, 'replay pieces kept their turns: ' + Math.round(performance.now() - t0) + ' ms');
  } finally { await jobs.stop(); }
});

test('stepped: small steps run together, a turn after each time slice (not after every step); the same result', async () => {
  let iterations = 0, stop = false;
  const counter = (async () => { while (!stop) { await immediate(); iterations++; } })();
  function* steps(n) { let x = 0; for (let i = 0; i < n; i++) { x += i; yield; } return x; }
  const before = iterations;
  assert.equal(await stepped(steps(2000)), 1999 * 2000 / 2);
  assert.ok(iterations - before < 20, 'event-loop iterations for 2,000 tiny steps: ' + (iterations - before));
  // A long step still gives the loop a turn after it.
  function* slow() { busy(30); yield; busy(30); yield; return 1; }
  const b2 = iterations; assert.equal(await stepped(slow()), 1); assert.ok(iterations - b2 >= 1);
  stop = true; await counter;
});

/** A live market with a pending history window of `rows` back-fill rows (merged in pieces by DeskService.mergeLive). */
function backfilled(d, i, rows) {
  const base = Date.parse('2026-10-22T13:30:00Z') * 1000, key = 'CME:L' + i + 'Z6', m = d.marketFor('sim|' + key, {});
  for (let k = 0; k < 2000; k++) m.apply(['T', key, 'U', base + 3600e6 + k * 1000, 6000, 1, 'B', '', '', '', base + 3600e6 + k * 1000 + 5, 0, 0, 0]);
  m.openHistoryWindow(m.tape.length, 77);
  for (let k = rows - 1; k >= 0; k--) m.apply(['T', key, 'H', base + k * 10000, 6000 + (k % 40) * 0.25, 1 + (k % 5), k % 2 ? 'B' : 'S', 'a' + k, 'p' + k, '', base + 3600e6, 0, 0, 77]);
  return m;
}

test('an exact reopen while live history back-fills merge in pieces (a desk start) takes about as long as without them; the merges go on', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(store);
    const d = deskWithoutKeyframes(runtime), o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN }), r = d.replays.get(o.group);
    await d.controlReplay({ id: o.id, action: 'seek', value: endUs - 5 * MIN });
    await d.writeDurableCheckpoint(r); await d.saveReplays(); const group = r.group, want = digests(d, r);
    await shutdown(d);
    await cp(join(runtime, 'desk'), join(runtime, 'desk-saved'), { recursive: true });
    const reopen = async load => {
      await rm(join(runtime, 'desk'), { recursive: true, force: true }); await cp(join(runtime, 'desk-saved'), join(runtime, 'desk'), { recursive: true });
      const x = deskWithoutKeyframes(runtime);
      // Twelve back-fills merging at a desk start, as merge pieces of 40 ms (Market.mergeHistoryAsync's budget) taking the
      // live merges' turns (backgroundTurn here; before this batch they took fairTurn, the same queue as the reopen's own steps).
      const jobs = load ? backgroundJobs(12, 40, turns.backgroundTurn ?? turns.fairTurn) : null;
      // and one real back-fill merge of a live market (DeskService.mergeLive, in pieces)
      const live = load ? backfilled(x, 0, 300_000) : null; if (live) x.mergeLive('sim', live, 77, 0);
      await immediate();
      const t0 = performance.now(), p0 = jobs?.pieces() ?? 0;
      const re = await x.reopenSaved(group); const ms = performance.now() - t0, pieces = (jobs?.pieces() ?? 0) - p0;
      // The merges must not be held up by the reopen: they make progress right after it (within 2 s) whatever its length.
      let resumed = true;
      if (jobs) { const p1 = jobs.pieces(), until = performance.now() + 2000; while (jobs.pieces() === p1 && performance.now() < until) await immediate(); resumed = jobs.pieces() > p1; }
      const rr = x.replays.get(re.group);
      if (process.env.SEEK_LOAD_DEBUG) console.log('reopen', load, Math.round(ms), JSON.stringify(rr.lastOpen.phases), 'merge pieces', pieces);
      assert.equal(re.checkpoint, 'used'); sameState(digests(x, rr), want);
      await jobs?.stop(); while (live?.merging) await live.merging;
      if (live) assert.equal(live.tape.length, 302_000, 'the live back-fill was merged');
      await shutdown(x);
      return { ms, pieces, resumed, lastOpen: rr.lastOpen };
    };
    const idle = await reopen(false), loaded = await reopen(true);
    // Before: the reopen's steps waited behind every merge piece (one piece per event-loop iteration, and its I/O chains — the
    // checkpoint read, the identity check, the readers' open — one step per iteration): many times longer.
    assert.ok(loaded.ms < 4 * idle.ms + 600, 'reopen ' + Math.round(loaded.ms) + ' ms with back-fills merging, ' + Math.round(idle.ms) + ' ms without');
    // A background piece is 40 ms: a reopen shorter than about three pieces (a fast PC: 37 ms on the desk PC, where the old
    // unconditional check failed every time) has no room to show pieces inside it, so "during" is checked only where it can
    // be observed; "the merges go on" is checked always, as progress right after the reopen.
    if (loaded.ms >= 3 * 40) assert.ok(loaded.pieces >= 1, 'the merges went on during the reopen (' + Math.round(loaded.ms) + ' ms)');
    assert.ok(loaded.resumed, 'the merges went on after the reopen');
    // Where a reopen's time went (status replays[].budgets.lastOpen.phases): the checkpoint read's phases, then the open's.
    assert.ok(['read', 'unpack', 'verify', 'decode', 'build'].every(k => Number.isFinite(loaded.lastOpen.phases?.[k])), JSON.stringify(loaded.lastOpen));
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a seek keeps the recording prefixes it read as verified: a seek back hashes nothing again; a file changed since is not kept and still refused', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(store);
    // The recording was written a moment ago: date it an hour back (a past day's closed segments, as on the desk).
    const files = [];
    for (const key of [A, B]) { const dir = join(store, new Date(H13 / 1000).toISOString().slice(0, 10), 'sim', key.replace(/[^A-Za-z0-9._-]/g, '_')); for (const n of await readdir(dir)) if (n.endsWith('.gz')) files.push(join(dir, n)); }
    const past = Math.floor(Date.now() / 1000) - 3600; for (const f of files) await utimes(f, past, past); // whole seconds: restored exactly below
    const d = deskWithoutKeyframes(runtime);
    try {
      const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN }), r = d.replays.get(o.group);
      await d.controlReplay({ id: o.id, action: 'seek', value: endUs - 5 * MIN });
      const kept = await d.rememberReads(r, r.session.trace.snapshot());
      const identity = r.session.trace.snapshot(), closed = identity.segments.filter(x => x.bytes > 0 && x.hourUs + HOUR + 300e6 < r.openedWallMs * 1000);
      assert.ok(closed.length >= 4 && kept === closed.length, 'kept ' + kept + ' of ' + closed.length + ' closed segments');
      for (const x of closed) assert.equal(d.identityCache.get(join(store, new Date(x.hourUs / 1000).toISOString().slice(0, 10), 'sim', x.key.replace(/[^A-Za-z0-9._-]/g, '_'), x.name) + '|' + x.bytes)?.sha256, x.sha256);
      assert.equal(await verifyReadIdentity(store, 'sim', identity, d.identityCache), null);
      // Verified from the cache, not read again: a byte changed under the same size and modification time goes unnoticed with
      // the cache (the trust verifyReadIdentity's cache has always given size and modification time) and is found without it.
      const f = files.find(x => closed.some(c => x.endsWith(c.name) && x.includes(c.key.replace(/[^A-Za-z0-9._-]/g, '_')))), st = await stat(f);
      const buf = await readFile(f); buf[Math.floor(buf.length / 2)] ^= 0xff; await writeFile(f, buf); await utimes(f, past, past);
      assert.equal((await stat(f)).mtimeMs, st.mtimeMs);
      assert.equal(await verifyReadIdentity(store, 'sim', identity, d.identityCache), null, 'cache used: nothing hashed');
      assert.match(String(await verifyReadIdentity(store, 'sim', identity)), /recording changed/, 'hashed without the cache');
      // A real write moves the modification time: the cache entry no longer matches, the prefix is hashed and refused …
      const now = new Date(); await utimes(f, now, now);
      assert.match(String(await verifyReadIdentity(store, 'sim', identity, d.identityCache)), /recording changed/);
      // … and a replay that opened before that write does not keep the file as verified.
      const d2 = deskWithoutKeyframes(runtime), kept2 = await d2.rememberReads({ openedWallMs: Date.now() - 1000, opts: r.opts }, identity);
      assert.equal(kept2, closed.filter(x => !(f.endsWith(x.name) && f.includes(x.key.replace(/[^A-Za-z0-9._-]/g, '_')))).length);
    } finally { await shutdown(d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('estimateLines (all hours at once) gives the sequential loop\'s sums', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(store);
    const d = deskWithoutKeyframes(runtime), o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN }), r = d.replays.get(o.group);
    try {
      const sequential = async (fromUs, toUs) => { // the loop before perf/seek-under-load
        const byKey = [];
        for (const key of r.opts.keys) {
          let n = 0;
          for (let h = Math.floor(Math.max(fromUs, r.opts.fromUs) / 3600e6) * 3600e6; h <= Math.min(toUs, r.opts.toUs); h += 3600e6) {
            const iso = new Date(h / 1000).toISOString();
            for (const seg of await hourSegments(store, iso.slice(0, 10), 'sim', key, Number(iso.slice(11, 13))).catch(() => [])) {
              const idx = await hourIndex(seg.file, { write: false }).catch(() => null); if (!idx?.lines) continue;
              const a = idx.firstUs ?? h, b = idx.lastUs ?? h + 3600e6, lo = Math.max(a, fromUs), hi = Math.min(b, toUs);
              if (hi < lo) continue;
              n += b > a ? idx.lines * Math.min(1, (hi - lo) / (b - a)) : idx.lines;
            }
          }
          byKey.push(Math.round(n));
        }
        return { total: byKey.reduce((a, b) => a + b, 0), byKey };
      };
      for (const [a, b] of [[H13, endUs], [H13 + 17 * MIN, H13 + 95 * MIN], [H13 + 61 * MIN, H13 + 62 * MIN], [endUs, endUs + HOUR]]) {
        assert.deepEqual(await d.estimateLines(r, a, b, true), await sequential(a, b));
        assert.equal(await d.estimateLines(r, a, b), (await sequential(a, b)).total);
      }
    } finally { await shutdown(d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

// F15.06 hub2 (item 8): (a) damaged recording segments get a piece seek index — restart points at the piece reader's own
// states, so a resume into the segment does not decode it from its start and gets exactly the records a read from the
// start gives; (b) an hour index written by older code that called a segment intact is rescanned once when stale.
// Rules: docs/LIVE_PROTOCOL.md#recording-recovery. Fixtures are real gzip segments written by the real Recorder (full
// flushes every 30 lines, as the desk's 5 s flush), then cut/damaged. Expected records come from zlib alone where
// zlib can decode the bytes, and from the line-by-line reader read from the start otherwise (the property under test:
// a resume equals a read from the start).
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, mkdir, writeFile, readFile, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { gunzipSync, constants } from 'node:zlib';
import { Recorder, readRangeBatches, readSegmentBatches, hourFile, hourIndex, ReadTrace, verifyReadIdentity, INTACT_CHECK } from '../server/desk/recorder.mjs';
import { newReport, RECOVERY_VERSION } from '../server/desk/recovery.mjs';
import { buildPieceIndex, writePieceIndex, readPieceIndex, pieceIndexPath, segmentFromPieces } from '../server/desk/seek-index.mjs';
import './helpers/ts.mjs';
import { H13, A, temp, deskFor, deskWithoutKeyframes, shutdown, digests, sameState } from './helpers/replay-fixtures.mjs';

const MIN = 60e6, DAY = '2026-10-06', HOUR = 3600e6, FULL = [H13, H13 + HOUR - 1];
const at = (m, s = 0) => H13 + m * MIN + s * 1e6;
const T = (key, us, n) => ['T', key, 'U', us, 6000 + (n % 5) * 0.25, 1 + (n % 4), n % 3 ? 'B' : 'S', 'E' + n, '', '', us, 0, 0, 0];
const SYNC = { finishFlush: constants.Z_SYNC_FLUSH };
const zlibRecords = bytes => { if (bytes.length < 18) return []; const t = gunzipSync(bytes, SYNC).toString('utf8'); return t.slice(0, t.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map(l => JSON.parse(l)); };
const flushMarks = buf => { const out = [], m = Buffer.from([0, 0, 0xff, 0xff]); for (let i = buf.indexOf(m); i >= 0; i = buf.indexOf(m, i + 1)) out.push(i + 4); return out; };

async function segmentBytes(from, n) {
  const root = await temp();
  try {
    const rec = new Recorder(root);
    for (let k = 0; k < n; k++) { rec.write('sim', T(A, at(0, from + k), from + k), at(0, from + k)); if (k % 30 === 29) await rec.flush(); }
    await rec.close(); assert.equal(rec.failures, 0);
    return await readFile(hourFile(root, DAY, 'sim', A, 13));
  } finally { await rm(root, { recursive: true, force: true }); }
}
async function storeWith(bytes) {
  const runtime = await temp(), store = join(runtime, 'live-store'), file = hourFile(store, DAY, 'sim', A, 13);
  await mkdir(dirname(file), { recursive: true }); await writeFile(file, bytes);
  return { runtime, store, file };
}
const fromStart = async file => { const out = []; for await (const b of readSegmentBatches(file, 4096, null, newReport())) out.push(...b); return out; };
const range = async (store, skip, trace = null) => { const progress = { skipped: 0 }, out = []; for await (const b of readRangeBatches(store, 'sim', A, ...FULL, 64, skip, progress, trace)) out.push(...b); return { out, progress }; };

/** The damaged shapes recovery.mjs reads piece by piece, with zlib's own expectation where zlib can give one. */
async function damagedCases() {
  const first = await segmentBytes(1, 900), second = await segmentBytes(1000, 600), m = flushMarks(first);
  const bad = Buffer.from(first); for (let i = m[14] + 40; i < m[14] + 60; i++) bad[i] ^= 0x5a; // damage inside one interval
  return [
    ['cut off mid-block', first.subarray(0, m[20] + 777), zlibRecords(first.subarray(0, m[20] + 777))],
    ['crash, then the next run appended', Buffer.concat([first.subarray(0, m[9] + 321), second]), [...zlibRecords(first.subarray(0, m[9] + 321)), ...zlibRecords(second)]],
    ['zero fill, then the next run', Buffer.concat([first.subarray(0, m[8] + 500), Buffer.alloc(4096), second]), [...zlibRecords(first.subarray(0, m[8] + 500)), ...zlibRecords(second)]],
    ['zero fill after a complete member', Buffer.concat([first, Buffer.alloc(4096)]), zlibRecords(first)],
    ['damage inside', bad, null],
  ];
}

test('8a: a damaged segment gets restart points; resuming at every point (and past it) gives exactly the records read from the start', async () => {
  for (const [label, bytes, zlibExpected] of await damagedCases()) {
    const { runtime, store, file } = await storeWith(bytes);
    try {
      const all = await fromStart(file);
      if (zlibExpected) assert.deepEqual(all, zlibExpected, label + ': the piece reader reads what zlib reads');
      const idx = await hourIndex(file);
      assert.deepEqual([idx.damaged, idx.lines], [true, all.length], label);
      const { index, reason } = await buildPieceIndex(file, { expectedLines: idx.lines });
      assert.ok(index, label + ': ' + reason);
      assert.ok(index.points.length >= 15, label + ': restart points found (' + index.points.length + ')');
      assert.deepEqual([index.lines, index.recovery], [all.length, RECOVERY_VERSION]);
      // Every point: the records after it are exactly the records a read from the start gives after its count.
      for (const [n] of index.points) for (const skip of [n, Math.min(all.length, n + 7)]) {
        const got = []; for await (const b of segmentFromPieces(file, index, skip, 50)) got.push(...b);
        assert.deepEqual(got, all.slice(skip), label + ': skip ' + skip);
      }
      // A wrong count (the hour index changed) gives no index.
      assert.equal((await buildPieceIndex(file, { expectedLines: idx.lines + 1 })).index, null);
    } finally { await rm(runtime, { recursive: true, force: true }); }
  }
});

test('8a: the replay reader resumes inside a damaged segment through its piece index: same records, skip counts and read identity; it does not decode from the start', async () => {
  const [, [, bytes]] = await damagedCases(); // crash, then the next run appended
  const { runtime, store, file } = await storeWith(bytes);
  try {
    const all = (await range(store, 0)).out, idx = await hourIndex(file);
    assert.ok(idx.damaged && all.length > 800, String(all.length));
    const skips = [1, 29, 30, 31, 500, 700, all.length - 300, all.length - 1, all.length];
    const ref = new Map(); for (const s of skips) ref.set(s, await range(store, s));
    for (const [s, r] of ref) { assert.equal(r.progress.pieces, undefined, 'no piece index yet'); assert.deepEqual(r.out, all.slice(s)); }
    assert.deepEqual(await writePieceIndex(store, DAY, 'sim', A, '13.ndjson.gz', file, idx.lines).then(w => w.written), true);
    for (const s of skips) {
      const got = await range(store, s);
      assert.deepEqual([got.out, got.progress.skipped], [ref.get(s).out, ref.get(s).progress.skipped], 'skip ' + s);
      assert.equal(got.progress.pieces, s < all.length ? 1 : undefined, 'skip ' + s + ' uses the piece index');
      if (s >= 500 && s < all.length) assert.ok(got.progress.fromLines >= s - 40 && got.progress.fromLines <= s, 'skip ' + s + ': started at a point ≤ 40 records before it (' + got.progress.fromLines + '), not at the start');
    }
    // The read identity (every byte, hashed) is the same as a read from the start, and it verifies.
    const t1 = new ReadTrace(), t2 = new ReadTrace();
    await range(store, 700, t1);
    await rm(pieceIndexPath(store, DAY, 'sim', A, '13.ndjson.gz')); await range(store, 700, t2);
    assert.deepEqual(t1.snapshot(), t2.snapshot());
    assert.equal(await verifyReadIdentity(store, 'sim', t1.snapshot()), null);
    // Fallbacks: a stale piece index (the file's time changed) or one from other recovery rules is not used.
    await writePieceIndex(store, DAY, 'sim', A, '13.ndjson.gz', file, idx.lines);
    const path = pieceIndexPath(store, DAY, 'sim', A, '13.ndjson.gz'), ix = JSON.parse(await readFile(path, 'utf8'));
    await writeFile(path, JSON.stringify({ ...ix, recovery: RECOVERY_VERSION + 1 }));
    assert.equal(await readPieceIndex(store, DAY, 'sim', A, '13.ndjson.gz', file, idx.lines), null);
    await writeFile(path, JSON.stringify({ ...ix, source: { ...ix.source, mtimeMs: ix.source.mtimeMs + 1 } }));
    const got = await range(store, 700); assert.deepEqual([got.out, got.progress.pieces], [ref.get(700).out, undefined]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('8a: the desk indexes the damaged segment a keyframe falls in, and a fresh desk resumes through it to the cold state', async () => {
  const [, [, bytes]] = await damagedCases();
  const { runtime, store, file } = await storeWith(bytes);
  try {
    const opts = { source: 'sim', keys: [A], fromUs: FULL[0], toUs: FULL[1] };
    const cold = deskWithoutKeyframes(runtime), oc = await cold.openReplay(opts), rc = cold.replays.get(oc.group);
    await cold.controlReplay({ id: oc.id, action: 'seek', value: at(22) }); const want = digests(cold, rc);
    await shutdown(cold);
    const d1 = deskFor(runtime), o1 = await d1.openReplay(opts), r1 = d1.replays.get(o1.group);
    await d1.controlReplay({ id: o1.id, action: 'seek', value: at(22) }); await r1.keyframeWrite;
    assert.ok(r1.keyframeResult?.written > 0 && r1.keyframeResult.indexed >= 1, 'keyframes written and the damaged segment indexed: ' + JSON.stringify(r1.keyframeResult));
    assert.ok(await readPieceIndex(store, DAY, 'sim', A, '13.ndjson.gz', file, (await hourIndex(file)).lines));
    await shutdown(d1);
    const d2 = deskFor(runtime), o2 = await d2.openReplay(opts), r2 = d2.replays.get(o2.group);
    await d2.controlReplay({ id: o2.id, action: 'seek', value: at(22) });
    assert.deepEqual([r2.lastRebuild?.from, r2.lastSeek?.kind], ['keyframe', 'keyframe']);
    sameState(digests(d2, r2), want);
    await shutdown(d2);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('8b: an "intact" hour index from older code is rescanned once when the file ends in a zero fill; other old indexes are only stamped', async () => {
  const whole = await segmentBytes(1, 600), expected = zlibRecords(whole);
  // Power loss after the final member was complete: zero bytes after it. Older code's index called it intact.
  const { runtime, store, file } = await storeWith(Buffer.concat([whole, Buffer.alloc(4096)]));
  const old = async f => { const st = await stat(f); await writeFile(f.replace('.ndjson.gz', '.idx.json'), JSON.stringify({ version: 1, size: st.size, mtimeMs: st.mtimeMs, lines: 600, firstUs: at(0, 1), lastUs: at(0, 600), gaps: [], quiet: [], damaged: false, unparsable: 0 })); };
  try {
    await old(file);
    const info = {}, idx = await hourIndex(file, { info });
    assert.deepEqual([info.stale, info.scanned, idx.damaged, idx.lines, idx.recovery, idx.zeroBytes, idx.checked], [true, true, true, expected.length, RECOVERY_VERSION, 4096, INTACT_CHECK]);
    const side = JSON.parse(await readFile(file.replace('.ndjson.gz', '.idx.json'), 'utf8'));
    assert.deepEqual([side.damaged, side.checked, side.zeroBytes], [true, INTACT_CHECK, 4096], 'rewritten');
    const again = {}; await hourIndex(file, { info: again });
    assert.equal(again.scanned, undefined, 'rescanned once only');
    assert.deepEqual((await range(store, 0)).out, expected, 'the records are unchanged');
    // An old index of a clean file: not rescanned (no zero fill), stamped as checked, figures unchanged.
    const clean = hourFile(store, DAY, 'sim', A, 14); await mkdir(dirname(clean), { recursive: true }); await writeFile(clean, whole); await old(clean);
    const i2 = {}, idx2 = await hourIndex(clean, { info: i2 });
    assert.deepEqual([i2.stale, i2.scanned, idx2.damaged, idx2.lines, idx2.checked], [undefined, undefined, false, 600, INTACT_CHECK]);
    assert.equal(JSON.parse(await readFile(clean.replace('.ndjson.gz', '.idx.json'), 'utf8')).checked, INTACT_CHECK);
    // Startup recovery finds and reports the stale one.
    const rec = new Recorder(store), found = await rec.recoverTails({ now: Date.UTC(2026, 9, 7) });
    assert.equal(found.length, 0, 'already rescanned above: reported once');
    await old(file);
    const rec2 = new Recorder(store), found2 = await rec2.recoverTails({ now: Date.UTC(2026, 9, 7) });
    assert.deepEqual(found2.map(x => [x.name, x.zeroBytes, x.lines]), [['13.ndjson.gz', 4096, expected.length]]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('8b: new hour indexes carry the check stamp (recorder close and scan)', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const rec = new Recorder(store);
    for (let k = 0; k < 40; k++) rec.write('sim', T(A, at(0, k + 1), k), at(0, k + 1));
    await rec.close();
    const file = hourFile(store, DAY, 'sim', A, 13), side = file.replace('.ndjson.gz', '.idx.json');
    const closeIdx = JSON.parse(await readFile(side, 'utf8'));
    assert.deepEqual([closeIdx.checked, closeIdx.lines, closeIdx.damaged ?? false], [INTACT_CHECK, 40, false]);
    await rm(side); const scanned = await hourIndex(file);
    assert.deepEqual([scanned.checked, scanned.lines], [INTACT_CHECK, 40]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

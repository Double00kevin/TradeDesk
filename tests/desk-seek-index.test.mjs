// Seek index (item 4 step 2): restart points inside recorded segments let a resuming replay skip applied lines without
// decoding them. The indexed reader must give exactly what the line-by-line reader gives, with the same read identity,
// and fall back to the line-by-line reader whenever an index is missing, stale, or the segment is damaged.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, readFile, writeFile, stat, utimes, readdir, mkdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createGzip } from 'node:zlib';
import { Recorder, readRangeBatches, ReadTrace, hourFile, verifyReadIdentity } from '../server/desk/recorder.mjs';
import { buildSeekIndex, writeSeekIndex, readSeekIndex, seekIndexPath, derivedRoot, pointFor } from '../server/desk/seek-index.mjs';
import { H13, A, temp, deskFor, shutdown, digests, sameState } from './helpers/replay-fixtures.mjs';

const HOUR = 3600e6, DAY = '2026-10-06';
const trade = (us, n) => ['T', A, 'U', us, 6000 + (n % 8) * 0.25, n, n % 2 ? 'B' : 'S', 'X' + Math.floor(n / 3), '', '', us, 0, 0, 0];

/** Record `count` prints from `startUs` every `stepUs`, flushing the gzip stream every `flushEvery` lines (as the recorder's 5 s timer does). */
async function record(store, startUs, count, stepUs, flushEvery, first = 1) {
  const rec = new Recorder(store);
  for (let k = 0; k < count; k++) { rec.write('sim', trade(startUs + k * stepUs, first + k), startUs + k * stepUs); if ((k + 1) % flushEvery === 0) await rec.flush(); }
  await rec.close(); assert.equal(rec.failures, 0, JSON.stringify(rec.errors));
}
async function read(store, fromUs, toUs, skip, trace = null) {
  const progress = { skipped: 0 }, sizes = [];
  for await (const b of readRangeBatches(store, 'sim', A, fromUs, toUs, 64, skip, progress, trace)) for (const l of b) sizes.push(l[6]);
  return { sizes, progress };
}
async function indexAll(store) {
  const dir = join(store, DAY, 'sim', 'CME_ESZ6'), out = {};
  for (const name of (await readdir(dir)).filter(n => n.endsWith('.ndjson.gz'))) out[name] = await writeSeekIndex(store, DAY, 'sim', A, name);
  return out;
}

test('restart points are found and validated; a segment without flushes has only its start', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    await record(store, H13 + 1e6, 600, 5e6, 25);                       // 13:00:01 – 13:49:56, flushed every 25 lines
    await record(store, H13 + HOUR + 1e6, 50, 5e6, 1000, 601);          // hour 14: never flushed until close
    const file13 = hourFile(store, DAY, 'sim', A, 13), file14 = hourFile(store, DAY, 'sim', A, 14);
    const { index } = await buildSeekIndex(file13);
    assert.equal(index.lines, 600);
    assert.equal(index.points.length, 24); // the start + one per flush that has data after it (600/25 − 1)
    assert.ok(index.points.every(([, , n], i) => n === i * 25), 'lines before each point');
    assert.deepEqual(pointFor(index, 0), index.points[0]);
    assert.deepEqual(pointFor(index, 74), index.points[2]);
    assert.deepEqual(pointFor(index, 75), index.points[3]);
    assert.equal((await buildSeekIndex(file14)).index.points.length, 1);
    assert.equal(derivedRoot(store), join(runtime, 'live-store-derived'));
    assert.equal(derivedRoot(runtime), null, 'only a desk store (<runtime>/live-store) gets derived files');
    const w = await indexAll(store);
    assert.deepEqual(Object.values(w).map(x => x.written), [true, true]);
    assert.ok(seekIndexPath(store, DAY, 'sim', A, '13.ndjson.gz').startsWith(join(runtime, 'live-store-derived')));
    // Nothing was added to the recording folder.
    assert.deepEqual((await readdir(join(store, DAY, 'sim', 'CME_ESZ6'))).sort(), ['13.idx.json', '13.ndjson.gz', '14.idx.json', '14.ndjson.gz']);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('test 5: the indexed reader equals the line-by-line reader for random skips; every other case falls back', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    await record(store, H13 + 1e6, 300, 5e6, 20);               // 13:00 segment
    await record(store, H13 + 1600e6, 200, 5e6, 15, 301);       // 13.p001 (a desk restart inside the hour), 13:26:40 –
    await record(store, H13 + HOUR + 1e6, 100, 5e6, 10, 501);   // hour 14
    const all = [H13, H13 + 2 * HOUR - 1];
    // References with no index at all.
    const ref = new Map(); let rnd = 7;
    const skips = [0, 1, 19, 20, 21, 150, 299, 300, 301, 333, 499, 500, 555, 599, 600];
    for (let k = 0; k < 10; k++) { rnd = (rnd * 1103515245 + 12345) % 2147483648; skips.push(rnd % 601); }
    for (const s of skips) ref.set(s, await read(store, ...all, s));
    for (const [s, r] of ref) { assert.equal(r.progress.indexed, undefined); assert.equal(r.sizes.length, 600 - s); assert.equal(r.sizes[0] ?? null, s < 600 ? s + 1 : null); }
    // With an index on every segment (13.ndjson.gz, 13.p001.ndjson.gz, 14.ndjson.gz): identical lines and skip counts.
    await indexAll(store);
    for (const s of skips) {
      const got = await read(store, ...all, s);
      assert.deepEqual(got.sizes, ref.get(s).sizes, 'skip ' + s);
      assert.equal(got.progress.skipped, ref.get(s).progress.skipped, 'skip ' + s);
      const inside = (s > 0 && s < 300) || (s > 300 && s < 500) || (s > 500 && s < 600); // skip ends inside a segment: the index is used
      assert.equal(got.progress.indexed ?? 0, inside ? 1 : 0, 'skip ' + s);
    }
    // Same read identity as a full read, and it verifies against the recording.
    for (const s of [150, 333]) {
      const t1 = new ReadTrace(), t2 = new ReadTrace();
      await read(store, ...all, s, t1);
      await rm(join(runtime, 'live-store-derived'), { recursive: true }); await read(store, ...all, s, t2); await indexAll(store);
      assert.deepEqual(t1.snapshot(), t2.snapshot(), 'trace after skip ' + s);
      assert.equal(await verifyReadIdentity(store, 'sim', t1.snapshot()), null);
    }
    // Fallbacks (the result is still identical):
    // a partial hour (the range starts inside the hour),
    const part = await read(store, H13 + 30e6, all[1], 50), partRef = { sizes: ref.get(0).sizes.filter((_, i) => i >= 6).slice(50) }; // 13:00:01–13:00:26 (6 lines) are before the range
    assert.equal(part.progress.indexed, undefined); assert.deepEqual(part.sizes, partRef.sizes);
    // a missing index,
    await rm(seekIndexPath(store, DAY, 'sim', A, '14.ndjson.gz'));
    let got = await read(store, ...all, 555); assert.equal(got.progress.indexed, undefined); assert.deepEqual(got.sizes, ref.get(555).sizes);
    // a stale index (the segment's modification time changed since it was indexed),
    const f13 = hourFile(store, DAY, 'sim', A, 13), st = await stat(f13);
    await utimes(f13, st.atime, new Date(st.mtimeMs + 5000));
    got = await read(store, ...all, 150); assert.equal(got.progress.indexed, undefined); assert.deepEqual(got.sizes, ref.get(150).sizes);
    assert.equal(await readSeekIndex(store, DAY, 'sim', A, '13.ndjson.gz', f13, 300), null);
    await utimes(f13, st.atime, st.mtime);
    // an index whose line count no longer matches the recorder's own index,
    const p001 = seekIndexPath(store, DAY, 'sim', A, '13.p001.ndjson.gz'), ix = JSON.parse(await readFile(p001, 'utf8'));
    await writeFile(p001, JSON.stringify({ ...ix, lines: ix.lines + 1 }));
    got = await read(store, ...all, 333); assert.equal(got.progress.indexed, undefined); assert.deepEqual(got.sizes, ref.get(333).sizes);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('test 5: a segment holding several gzip members (recordings before the segment format: a restart appended one)', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    // Two members in one hour file, each flushed every 20 lines, as an older recorder wrote across a desk restart.
    const member = async (first, count) => {
      const z = createGzip({ level: 3 }), chunks = []; z.on('data', c => chunks.push(c));
      for (let k = 0; k < count; k++) {
        const n = first + k, us = H13 + n * 5e6;
        z.write('[' + us + ',' + JSON.stringify(trade(us, n)).slice(1) + '\n');
        if ((k + 1) % 20 === 0) await new Promise(r => z.flush(r));
      }
      await new Promise(r => z.end(r)); await new Promise(r => setImmediate(r));
      return Buffer.concat(chunks);
    };
    const file = hourFile(store, DAY, 'sim', A, 13);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.concat([await member(1, 150), await member(151, 130)]));
    const { index } = await buildSeekIndex(file);
    assert.equal(index.members.length, 2);
    assert.equal(index.lines, 280);
    const all = [H13, H13 + HOUR - 1], ref = new Map();
    const skips = [0, 1, 19, 20, 140, 149, 150, 151, 160, 200, 279];
    for (const s of skips) ref.set(s, await read(store, ...all, s));
    await writeSeekIndex(store, DAY, 'sim', A, '13.ndjson.gz');
    for (const s of skips) {
      const got = await read(store, ...all, s);
      assert.deepEqual(got.sizes, ref.get(s).sizes, 'skip ' + s);
      assert.equal(got.sizes.length, 280 - s);
      assert.equal(got.progress.indexed ?? 0, s > 0 ? 1 : 0, 'skip ' + s);
    }
    // The read identity after an indexed read inside the first member still covers the whole file, as a full read does.
    const t1 = new ReadTrace(), t2 = new ReadTrace();
    await read(store, ...all, 60, t1);
    await rm(join(runtime, 'live-store-derived'), { recursive: true }); await read(store, ...all, 60, t2);
    assert.deepEqual(t1.snapshot(), t2.snapshot());
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('test 5: a damaged segment is never read through an index', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    await record(store, H13 + 1e6, 200, 5e6, 20);
    const file = hourFile(store, DAY, 'sim', A, 13), bytes = await readFile(file);
    await writeFile(file, bytes.subarray(0, Math.floor(bytes.length * 0.6))); // cut off by a crash
    await rm(file.replace('.ndjson.gz', '.idx.json'));
    const ref = await read(store, H13, H13 + HOUR - 1, 40);
    await writeSeekIndex(store, DAY, 'sim', A, '13.ndjson.gz'); // whatever it produces, the damaged segment must not use it
    const got = await read(store, H13, H13 + HOUR - 1, 40);
    assert.equal(got.progress.indexed, undefined);
    assert.deepEqual(got.sizes, ref.sizes);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a replay resumed from a checkpoint through the index reaches the same state as without it', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    await record(store, H13 + 1e6, 700, 1e6, 30); // 13:00:01 – 13:11:40, checkpoints at 13:05 and 13:10
    const run = async () => {
      const d = deskFor(runtime), o = await d.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + HOUR - 1 }), r = d.replays.get(o.group);
      await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 690e6 });
      const cold = digests(d, r);
      await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 400e6 }); // back: from the 13:05 checkpoint
      await d.controlReplay({ id: o.id, action: 'seek', value: H13 + 690e6 }); // forward: from the 13:10 checkpoint
      return { d, r, cold, resumed: digests(d, r) };
    };
    const plain = await run();
    try { sameState(plain.resumed, plain.cold); } finally { await shutdown(plain.d); }
    await indexAll(store);
    const indexed = await run();
    try {
      assert.ok(indexed.r.lastRebuild?.fromCheckpointUs, 'resumed from a checkpoint');
      sameState(indexed.resumed, indexed.cold);
      sameState(indexed.resumed, plain.resumed);
    } finally { await shutdown(indexed.d); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

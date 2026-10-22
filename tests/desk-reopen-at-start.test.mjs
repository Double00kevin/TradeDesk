// perf/reopen-desk: a replay reopen right after a desk start (Kevin's desk 45 s after a start: exact reopen 95 s, cold
// reopen 107 s, against 2.4 s / 47.7 s for the same work an hour later).
// - The start-up recording recovery scan (Recorder.recoverTails: every segment of the last 7 days without a valid index is
//   read and decoded whole) is background work that waits while a foreground operation (a replay seek, open or reopen)
//   runs: turns.mjs idleTurn, before each file and after each batch of records. Same indexes and reports.
// - The verified-read cache (recording prefixes already hashed or read with a known SHA-256) is kept across desk restarts
//   (runtime/desk/verified-reads.json): the first exact reopen after a start hashes nothing it verified before the stop; a
//   file changed since is hashed and refused as before; a missing or foreign file is an empty cache.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, stat, utimes, readdir, unlink, writeFile, readFile, mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import * as turns from '../server/desk/turns.mjs';
import { Recorder, hourIndex, scanHour, verifyReadIdentity } from '../server/desk/recorder.mjs';
import { A, B, H13, HOUR, temp, deskFor, shutdown, digests, sameState, recordSimulated } from './helpers/replay-fixtures.mjs';

process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
const MIN = 60e6;
const immediate = () => new Promise(r => setImmediate(r));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const exists = f => stat(f).then(() => true, () => false);
// idleTurn is new in this batch: without it (before), the scan is given a plain turn — and ignored the option anyway.
const idleTurn = turns.idleTurn ?? immediate;

/** One instrument hour of `n` lines recorded at `hourUs` with the real Recorder, closed (intact); its index sidecar removed. */
async function unindexedHour(store, hourUs, n, key = A) {
  const rec = new Recorder(store);
  for (let k = 0; k < n; k++) { const t = hourUs + Math.floor(k * (3500e6 / n)); rec.write('sim', ['T', key, 'U', t, 6000 + (k % 40) * 0.25, 1 + (k % 5), k % 2 ? 'B' : 'S', 'a' + k, 'p' + k, '', t + 5, 0, 0, 0], t); }
  await rec.close(); assert.equal(rec.failures, 0, JSON.stringify(rec.errors));
  const dir = join(store, new Date(hourUs / 1000).toISOString().slice(0, 10), 'sim', key.replace(':', '_'));
  const name = (await readdir(dir)).find(x => x.endsWith('.ndjson.gz')), file = join(dir, name), side = file.replace('.ndjson.gz', '.idx.json');
  await unlink(side);
  return { file, side };
}

test('recovery scan: waits while a foreground operation runs (no reading meanwhile, the foreground\'s steps unpaced), then indexes the segment as before', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const { file, side } = await unindexedHour(store, H13, 150_000);
    const want = await scanHour(file); // what the index holds (read once without turns)
    const scanner = new Recorder(store);
    let release; const fg = turns.inForeground(() => new Promise(r => { release = r; }));
    const scan = scanner.recoverTails({ now: H13 + 86400e3 * 1000 / 1000 + 86400e3, turn: idleTurn });
    // A chain of dependent event-loop steps in the foreground (as a reopen's reads, stats and zlib chunks): before, every
    // step waited behind a batch of the scan's decoding and parsing.
    const t0 = performance.now(); for (let i = 0; i < 300; i++) await immediate(); const chainMs = performance.now() - t0;
    await sleep(300);
    const during = await exists(side);
    release(); await fg;
    const found = await scan;
    assert.equal(during, false, 'the scan read and indexed the segment while a foreground operation ran');
    assert.ok(chainMs < 250, 'foreground chain of 300 steps took ' + Math.round(chainMs) + ' ms beside the scan');
    assert.deepEqual(found, [], 'an intact segment is indexed, not reported');
    const idx = await hourIndex(file);
    assert.equal(await exists(side), true);
    for (const k of ['lines', 'firstUs', 'lastUs', 'damaged', 'unparsable']) assert.deepEqual(idx[k], want[k], k);
    assert.equal(idx.lines, 150_000);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('recovery scan: a crash-cut segment waits too, and is recovered and reported exactly as without turns', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const crashed = new Recorder(store);
    for (let k = 0; k < 40_000; k++) { const t = H13 + k * 50_000; crashed.write('sim', ['T', B, 'U', t, 6000, 1, 'B', '', '', '', t, 0, 0, 0], t); if (k % 5000 === 4999) await crashed.flush(); }
    await crashed.flush(); // never closed: no index, no gzip trailer
    const now = H13 / 1000 + 86400e3;
    let release; const fg = turns.inForeground(() => new Promise(r => { release = r; }));
    const logs = [], scan = new Recorder(store).recoverTails({ now, turn: idleTurn, log: l => logs.push(l) });
    await sleep(300);
    assert.equal(logs.length, 0, 'nothing read while the foreground operation ran');
    release(); await fg;
    const found = await scan;
    assert.deepEqual(found.map(x => [x.key, x.name, x.lines, x.truncated]), [[B, '13.ndjson.gz', 40_000, true]]);
    assert.equal(logs.length, 1);
    await crashed.close();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a desk start runs the recovery scan as background work: it does not read while a reopen (foreground) runs', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  const d = deskFor(runtime);
  try {
    const hourUs = Math.floor((Date.now() - 86400e3) / 3600e3) * 3600e6; // yesterday: inside the scan's 7 days
    const { side } = await unindexedHour(store, hourUs, 60_000);
    let release; const fg = turns.inForeground(() => new Promise(r => { release = r; }));
    await d.start();
    await sleep(400);
    const during = await exists(side);
    release(); await fg; await d.recoveryScan;
    assert.equal(during, false, 'the start-up scan indexed a segment while a foreground operation ran');
    assert.equal(await exists(side), true, 'indexed once the foreground operation ended');
  } finally { await d.stop().catch(() => {}); await rm(runtime, { recursive: true, force: true }); }
});

/** Date every recording file of the fixture an hour back (a past day's closed segments, as on the desk). */
async function ageRecording(store) {
  const files = [], past = Math.floor(Date.now() / 1000) - 3600;
  for (const key of [A, B]) { const dir = join(store, new Date(H13 / 1000).toISOString().slice(0, 10), 'sim', key.replace(':', '_')); for (const n of await readdir(dir)) if (n.endsWith('.gz')) files.push(join(dir, n)); }
  for (const f of files) await utimes(f, past, past);
  return files;
}
/** A Map that counts set() calls: verifyReadIdentity sets an entry only for a prefix it read and hashed. */
const counting = base => { const m = new Map(base); m.sets = 0; const set = m.set.bind(m); m.set = (k, v) => { m.sets++; return set(k, v); }; return m; };

test('the verified-read cache is kept across a desk restart: an exact reopen after a start hashes nothing verified before the stop; a changed file is still refused', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(store);
    const files = await ageRecording(store);
    // Run 1: a replay seeks, is left open at the stop (its durable checkpoint written by the stop).
    const d1 = deskFor(runtime); d1.settings.replayKeyframes = false;
    await d1.start();
    const o = await d1.openReplay({ source: 'sim', keys: [A, B], fromUs: H13, toUs: endUs + MIN }), r = d1.replays.get(o.group);
    await d1.controlReplay({ id: o.id, action: 'seek', value: endUs - 5 * MIN });
    await d1.controlReplay({ id: o.id, action: 'pause' });
    const want = digests(d1, r), identity = r.session.trace.snapshot(), group = r.group;
    await d1.rememberReads(r, identity);
    await d1.stop();
    assert.equal(await exists(join(runtime, 'desk', 'verified-reads.json')), true, 'saved at the stop');
    // Run 2: a fresh desk. Its cache holds what run 1 verified: checking run 1's reads hashes nothing.
    const d2 = deskFor(runtime); d2.settings.replayKeyframes = false;
    await d2.start();
    try {
      await d2.verifiedReadsLoaded;
      const cache = counting(d2.identityCache ?? []);
      assert.equal(await verifyReadIdentity(store, 'sim', identity, cache), null);
      assert.equal(cache.sets, 0, 'prefixes hashed again after the restart: ' + cache.sets);
      // The exact reopen uses its checkpoint, verified from the cache, and is the state run 1 had.
      const re = await d2.reopenSaved(group);
      assert.equal(re.checkpoint, 'used');
      sameState(digests(d2, d2.replays.get(re.group)), want);
      // A file written since (its modification time moves): not served by the cache — hashed and refused.
      const f = files[0], buf = await readFile(f); buf[Math.floor(buf.length / 2)] ^= 0xff; await writeFile(f, buf);
      assert.match(String(await verifyReadIdentity(store, 'sim', identity, counting(d2.identityCache))), /recording changed/);
    } finally { await shutdown(d2); await d2.stop().catch(() => {}); }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('verified-reads file: a missing, damaged or foreign file is an empty cache; entries outside the recording root are not loaded', async () => {
  const { loadVerifiedReads, saveVerifiedReads } = await import('../server/desk/verified-reads.mjs');
  const runtime = await temp(), store = join(runtime, 'live-store'), path = join(runtime, 'desk', 'verified-reads.json');
  try {
    assert.deepEqual(await loadVerifiedReads(path, store), []);
    await mkdir(join(runtime, 'desk'), { recursive: true });
    await writeFile(path, '{not json'); assert.deepEqual(await loadVerifiedReads(path, store), []);
    await writeFile(path, JSON.stringify({ version: 99, entries: [] })); assert.deepEqual(await loadVerifiedReads(path, store), []);
    const sha = 'a'.repeat(64), file = join(store, '2026-10-06', 'sim', 'CME_ESZ6', '13.ndjson.gz');
    const cache = new Map([[file + '|100', { size: 120, mtimeMs: 1.5, sha256: sha }], [join(runtime, 'elsewhere.gz') + '|5', { size: 5, mtimeMs: 1, sha256: sha }]]);
    assert.equal(await saveVerifiedReads(path, store, cache), 1, 'only files of the recording root are saved');
    assert.deepEqual(await loadVerifiedReads(path, store), [[file + '|100', { size: 120, mtimeMs: 1.5, sha256: sha }]]);
    await writeFile(path, JSON.stringify({ version: 1, entries: [['../x.gz', 1, 1, 1, sha], ['/abs.gz', 1, 1, 1, sha], ['a.gz', 1, 1, 1, 'nothex']] }));
    assert.deepEqual(await loadVerifiedReads(path, store), []);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a durable checkpoint\'s position gets its seek index (also behind a partial first hour): the reopen resumes through it, to the same state', async () => {
  const { readSeekIndex, seekIndexPath } = await import('../server/desk/seek-index.mjs');
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const { endUs } = await recordSimulated(store);
    // A range that starts a few µs into its first hour, as the acceptance harness's do (its first hour is not whole).
    const fromUs = H13 + 3, toUs = H13 + 3 * HOUR - 1, day = new Date(H13 / 1000).toISOString().slice(0, 10);
    const d = deskFor(runtime);
    const o = await d.openReplay({ source: 'sim', keys: [A, B], fromUs, toUs }), r = d.replays.get(o.group);
    await d.controlReplay({ id: o.id, action: 'seek', value: endUs - 5 * MIN });
    await d.controlReplay({ id: o.id, action: 'pause' });
    await d.writeDurableCheckpoint(r); await d.saveReplays();
    await d.segmentIndexing; // (background: started by the checkpoint write)
    const want = digests(d, r), group = r.group;
    // The position is inside each instrument's 15:00 segment (the 14:00 hour is the recording's outage).
    for (const key of [A, B]) {
      const name = '15.ndjson.gz', file = join(store, day, 'sim', key.replace(':', '_'), name);
      assert.ok(await readSeekIndex(store, day, 'sim', key, name, file, (await hourIndex(file)).lines), key + ': no seek index for the checkpoint position\'s segment');
    }
    while (r.keyframeBusy) await r.keyframeWrite;
    await shutdown(d);
    // Reopen in a new desk (its readers resume through the segments' indexes): the state is the one saved.
    const reopenWith = async () => {
      const x = deskFor(runtime), re = await x.reopenSaved(group), rr = x.replays.get(re.group);
      assert.equal(re.checkpoint, 'used'); const got = digests(x, rr);
      await x.writeDurableCheckpoint(rr); await x.saveReplays(); await x.segmentIndexing; await shutdown(x);
      return { got, group: rr.group };
    };
    const a = await reopenWith(); sameState(a.got, want);
    // Without the indexes (removed), the same position is reached by counting the skipped lines: the same state.
    for (const key of [A, B]) await rm(seekIndexPath(store, day, 'sim', key, '15.ndjson.gz'), { force: true });
    const x = deskFor(runtime); x.settings.replayKeyframes = false;
    const re = await x.reopenSaved(a.group); sameState(digests(x, x.replays.get(re.group)), want); await shutdown(x);
  } finally { await rm(runtime, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); }
});

test('the launcher gives the hub one threadpool thread per logical CPU (4 to 16) unless UV_THREADPOOL_SIZE is set; the startup line says so', async () => {
  const { Supervisor, hubThreadpoolSize } = await import('../scripts/desk/supervisor.mjs');
  const { startupLine } = await import('../server/desk/supervised.mjs');
  assert.deepEqual([1, 2, 4, 8, 32, 64].map(n => hubThreadpoolSize(n)), [4, 4, 4, 8, 16, 16]);
  const deskDir = await temp();
  try {
    const launched = [];
    const spawn = (node, args, opts) => { launched.push(opts.env); const child = { pid: 4242, on() {}, once() {} }; return child; };
    for (const env of [{ KEEP: '1' }, { UV_THREADPOOL_SIZE: '6' }]) new Supervisor({ repo: deskDir, deskDir, node: 'node', env, spawn, log: () => {}, pollMs: 1e9 }).launch(null);
    assert.equal(launched[0].UV_THREADPOOL_SIZE, String(hubThreadpoolSize())); assert.equal(launched[0].KEEP, '1');
    assert.equal(launched[1].UV_THREADPOOL_SIZE, '6', 'a size already set is kept');
  } finally { await rm(deskDir, { recursive: true, force: true }); }
  assert.match(startupLine({ execArgv: [], heapLimit: 2 ** 31, total: 2 ** 34, supervised: true, version: 'v22', threadpool: '16' }), /; threadpool 16 threads$/);
});

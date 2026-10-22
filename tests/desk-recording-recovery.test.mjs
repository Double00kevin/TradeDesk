// Recording crash-tail recovery (F15.06, step 7c; rules in server/desk/recovery.mjs and the step-7c handoff).
// Real gzip segments written by the real Recorder (full flushes between batches, as the desk's 5 s flush), then cut or
// damaged the ways a crash or power loss does. Every expected record list is derived independently of the code under
// test: straight from zlib (gunzipSync with a sync flush decodes a cut-off stream as far as its bytes go) and from the
// lines the test itself recorded — never from the reader.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, mkdir, writeFile, readFile, readdir, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { gunzipSync, constants, createGunzip } from 'node:zlib';
import { Readable } from 'node:stream';
import { Recorder, readRange, readRangeBatches, readSegmentBatches, rangeCoverage, hourFile, hourIndex, scanHour, recoveryText } from '../server/desk/recorder.mjs';
import { newReport, RECOVERY_VERSION, isRecord } from '../server/desk/recovery.mjs';
import { ReplaySession } from '../server/desk/replay.mjs';
import { REPLAY_ENGINE_SOURCES, REPLAY_ENGINE_VERSION } from '../server/desk/keyframes.mjs';
import { judge, seekKind, SEEK_BUDGET_MS, HEAP_BUDGET_BYTES, memoryReport } from '../server/desk/replay-budgets.mjs';
import './helpers/ts.mjs';
import { H13, A, B, temp, trade, deskFor, deskWithoutKeyframes, shutdown, digests, sameState } from './helpers/replay-fixtures.mjs';

const MIN = 60e6, DAY = '2026-10-06';
const at = (m, s = 0) => H13 + m * MIN + s * 1e6;
const T = (key, us, n) => ['T', key, 'U', us, (key === A ? 6000 : 21000) + (n % 5) * 0.25, 1 + (n % 4), n % 3 ? 'B' : 'S', key[4] + n, '', '', us, 0, 0, 0];
const sha = buf => createHash('sha256').update(buf).digest('hex');
const SYNC = { finishFlush: constants.Z_SYNC_FLUSH };
/** Whole lines (records) zlib alone gets from these bytes: the independent expectation. */
const zlibRecords = bytes => { if (bytes.length < 18) return []; const t = gunzipSync(bytes, SYNC).toString('utf8'); return t.slice(0, t.lastIndexOf('\n') + 1).split('\n').filter(Boolean).map(l => JSON.parse(l)); };
const flushMarks = buf => { const out = [], m = Buffer.from([0, 0, 0xff, 0xff]); for (let i = buf.indexOf(m); i >= 0; i = buf.indexOf(m, i + 1)) out.push(i + 4); return out; };

/** Record `n` prints of `key` from second `from` on (one per second), flushed every 30 lines; returns the file's bytes. */
async function segmentBytes(key, from, n) {
  const root = await temp();
  try {
    const rec = new Recorder(root);
    for (let k = 0; k < n; k++) { rec.write('sim', T(key, at(0, from + k), from + k), at(0, from + k)); if (k % 30 === 29) await rec.flush(); }
    await rec.close(); assert.equal(rec.failures, 0, JSON.stringify(rec.errors));
    return await readFile(hourFile(root, DAY, 'sim', key, 13));
  } finally { await rm(root, { recursive: true, force: true }); }
}
/** A store whose ES 13:00 hour segment holds exactly `bytes` (and optionally a later segment 13.p001 with `later`). */
async function storeWith(bytes, later = null) {
  const runtime = await temp(), store = join(runtime, 'live-store'), file = hourFile(store, DAY, 'sim', A, 13);
  await mkdir(dirname(file), { recursive: true }); await writeFile(file, bytes);
  if (later) await writeFile(file.replace('13.ndjson.gz', '13.p001.ndjson.gz'), later);
  return { runtime, store, file };
}
const readAll = async (store, from = H13, to = H13 + 3600e6 - 1) => { const out = []; for await (const l of readRange(store, 'sim', A, from, to)) out.push(l); return out; };
const fileRead = async file => { const report = newReport(), out = []; for await (const b of readSegmentBatches(file, 4096, null, report)) out.push(...b); return { out, report }; };

test('crash tails: a cut-off segment is read up to its last complete record (mid-record, mid-block, at a flush, empty, header only); the torn record is counted; the file is untouched', async () => {
  const whole = await segmentBytes(A, 1, 900), marks = flushMarks(whole);
  assert.ok(marks.length >= 25, 'the recorder full-flushed the segment (' + marks.length + ' restart points)');
  const midRecord = (() => { for (let c = Math.floor(whole.length * 0.55); c < whole.length; c++) { const t = gunzipSync(whole.subarray(0, c), SYNC).toString(); if (!t.endsWith('\n') && t.length) return c; } })();
  const cases = { 'mid-record': midRecord, 'mid-block': marks[10] + 777, 'at a flush': marks[12], 'trailer missing': whole.length - 8, empty: 0, 'header only': 10 };
  for (const [label, cut] of Object.entries(cases)) {
    const bytes = whole.subarray(0, cut), expected = zlibRecords(bytes);
    const { runtime, store, file } = await storeWith(bytes);
    try {
      const before = sha(await readFile(file));
      const { out, report } = await fileRead(file);
      assert.deepEqual(out, expected, label + ': exactly the records zlib finds before the cut');
      if (label === 'mid-block' || label === 'mid-record' || label === 'at a flush') assert.ok(expected.length > 100 && expected.length < 900, label + ' keeps a real prefix (' + expected.length + ')');
      if (label === 'mid-record') assert.equal(report.torn, 1, 'the torn last record is dropped and counted');
      assert.deepEqual([report.damaged, report.truncated, report.holes, report.droppedRecords], [true, true, [], 0], label);
      const idx = await hourIndex(file);
      assert.deepEqual([idx.lines, idx.damaged, idx.truncated, idx.recovery, idx.firstUs], [expected.length, true, true, RECOVERY_VERSION, expected[0]?.[0] ?? null], label + ': the index counts what the reader reads');
      assert.deepEqual(await readAll(store), expected, label + ': the replay reader gives the same records');
      const cov = await rangeCoverage(store, 'sim', A, H13, H13 + 3600e6 - 1);
      assert.deepEqual([cov.damaged.length, cov.damaged[0].truncated, cov.recovery[0].lines, cov.recovery[0].torn], [1, true, expected.length, label === 'mid-record' ? 1 : report.torn], label + ': reported');
      assert.equal(sha(await readFile(file)), before, label + ': the original is only read');
    } finally { await rm(runtime, { recursive: true, force: true }); }
  }
});

test('crash then restart in the same hour (recordings before the segment format): the cut member and the appended one are both read, no record twice, in order', async () => {
  const first = await segmentBytes(A, 1, 600), second = await segmentBytes(A, 700, 400);
  const marks = flushMarks(first);
  for (const cut of [500, marks[3] + 1234, marks[9], Math.floor(first.length * 0.8)]) {
    const bytes = Buffer.concat([first.subarray(0, cut), second]);
    const expected = [...zlibRecords(first.subarray(0, cut)), ...zlibRecords(second)];
    assert.equal(zlibRecords(second).length, 400);
    const { runtime, store, file } = await storeWith(bytes);
    try {
      const { out, report } = await fileRead(file);
      assert.deepEqual(out, expected, 'cut at ' + cut + ': the readable prefix, then all 400 appended records');
      assert.deepEqual([report.cuts.length, report.holes.length, report.droppedRecords, report.recoveredLines], [1, 0, 0, 400], 'cut at ' + cut);
      assert.equal(new Set(out.map(r => r[0])).size, out.length, 'no record twice');
      const cov = await rangeCoverage(store, 'sim', A, H13, H13 + 3600e6 - 1);
      assert.deepEqual([cov.recovery[0].cuts, cov.recovery[0].recoveredLines, cov.damaged[0].truncated], [1, 400, false]);
      // The stretch between the last record before the cut and the first appended one is reported as possibly missing.
      const lastBefore = zlibRecords(first.subarray(0, cut)).at(-1)?.[0] ?? null;
      assert.deepEqual(cov.uncertain.map(u => [u.inside, u.lostFromUs, u.resumedUs]), lastBefore != null ? [[true, lastBefore, at(0, 700)]] : []);
    } finally { await rm(runtime, { recursive: true, force: true }); }
  }
  // Why: one gunzip stream over such a file (the reader before step 7c) loses or duplicates records.
  const bytes = Buffer.concat([first.subarray(0, marks[3] + 1234), second]), z = createGunzip(); let text = '';
  Readable.from([bytes]).pipe(z);
  try { for await (const c of z) text += c; } catch { /* data error */ }
  const old = text.split('\n').flatMap(l => { try { const v = JSON.parse(l); return isRecord(v) ? [v] : []; } catch { return []; } });
  assert.notDeepEqual(old, [...zlibRecords(first.subarray(0, marks[3] + 1234)), ...zlibRecords(second)], 'a single stream does not get these records');
});

test('power loss: zero bytes after the data end it there; a later member after them is read; nothing past the zeros is invented', async () => {
  const first = await segmentBytes(A, 1, 600), second = await segmentBytes(A, 700, 300), marks = flushMarks(first);
  for (const [label, bytes, expected, holes] of [
    ['zero fill after a cut', Buffer.concat([first.subarray(0, marks[8] + 500), Buffer.alloc(4096)]), zlibRecords(first.subarray(0, marks[8] + 500)), 1],
    ['zero fill after the member', Buffer.concat([first, Buffer.alloc(4096)]), zlibRecords(first), 1],
    ['zero fill then the next run', Buffer.concat([first.subarray(0, marks[8] + 500), Buffer.alloc(4096), second]), [...zlibRecords(first.subarray(0, marks[8] + 500)), ...zlibRecords(second)], 1],
  ]) {
    const { runtime, file } = await storeWith(bytes);
    try {
      const { out, report } = await fileRead(file);
      assert.deepEqual(out, expected, label);
      assert.deepEqual([report.holes.length, report.zeroBytes >= 4096, report.droppedRecords], [holes, true, 0], label);
      assert.match(recoveryText({ day: DAY, source: 'sim', key: A, name: '13.ndjson.gz', lines: out.length, truncated: report.truncated, torn: report.torn, cuts: report.cuts.length, holes: report.holes.length, unreadBytes: report.unreadBytes, zeroBytes: report.zeroBytes, droppedRecords: 0, recoveredLines: report.recoveredLines, altered: 0, unparsable: report.unparsable }), /zero bytes: power-loss fill/);
    } finally { await rm(runtime, { recursive: true, force: true }); }
  }
});

test('damage inside a segment: the damaged flush interval is dropped and counted (never copies of earlier records), reading resumes at the next restart point, the checksum mismatch is reported', async () => {
  const whole = await segmentBytes(A, 1, 900), marks = flushMarks(whole), all = zlibRecords(whole);
  const bad = Buffer.from(whole); for (let i = marks[14] + 40; i < marks[14] + 60; i++) bad[i] ^= 0x5a; // inside one 30-line interval
  const { runtime, file } = await storeWith(bad);
  try {
    const { out, report } = await fileRead(file);
    const ids = out.map(r => r[0]);
    assert.equal(new Set(ids).size, ids.length, 'no record twice');
    assert.ok(ids.every((t, i) => !i || t > ids[i - 1]), 'in recorded order');
    for (const r of out) assert.deepEqual(r, all[all.findIndex(x => x[0] === r[0])], 'every record kept is exactly as recorded');
    const lost = all.length - out.length;
    assert.ok(lost >= 30 && lost <= 120, 'only the damaged interval(s) are lost (' + lost + ')');
    assert.ok(out.some(r => r[0] > at(0, 600)), 'reading resumed after the damage');
    assert.ok(report.dropped.length + report.holes.length + report.altered.length > 0, 'the damage is reported: ' + JSON.stringify([report.dropped, report.holes, report.altered]));
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('recovery is deterministic and the index, reader skip and coverage agree; an index from before recovery is rebuilt', async () => {
  const first = await segmentBytes(A, 1, 600), second = await segmentBytes(A, 700, 400), marks = flushMarks(first);
  const bytes = Buffer.concat([first.subarray(0, marks[6] + 999), second]);
  const { runtime, store, file } = await storeWith(bytes);
  try {
    const expected = [...zlibRecords(first.subarray(0, marks[6] + 999)), ...zlibRecords(second)];
    // An index written by the reader before step 7c: damaged, no recovery figures, the old (short) count. It is not used.
    const st = await stat(file);
    await writeFile(file.replace('.ndjson.gz', '.idx.json'), JSON.stringify({ version: 1, size: st.size, mtimeMs: st.mtimeMs, lines: 17, firstUs: at(0, 1), lastUs: at(0, 17), gaps: [], quiet: [], damaged: true, unparsable: 1 }));
    const idx = await hourIndex(file);
    assert.deepEqual([idx.lines, idx.recovery, idx.cuts.length], [expected.length, RECOVERY_VERSION, 1]);
    assert.deepEqual(await scanHour(file), (({ version, size, mtimeMs, ...rest }) => rest)(idx));
    for (let k = 0; k < 3; k++) assert.deepEqual(await readAll(store), expected, 'read ' + k);
    // Skips (a resume) count by the same records: any skip gives exactly the rest.
    for (const skip of [0, 1, 200, expected.length - 400, expected.length - 1, expected.length]) {
      const p = { skipped: 0 }, got = [];
      for await (const b of readRangeBatches(store, 'sim', A, H13, H13 + 3600e6 - 1, 4096, skip, p)) got.push(...b);
      assert.deepEqual([got, p.skipped], [expected.slice(skip), skip], 'skip ' + skip);
    }
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a replay through a recovered segment: resuming at a checkpoint position gives exactly the next messages; kept checkpoints and keyframes reach the cold state', async () => {
  const first = await segmentBytes(A, 1, 600), second = await segmentBytes(A, 700, 500), marks = flushMarks(first);
  const { runtime, store } = await storeWith(Buffer.concat([first.subarray(0, marks[9] + 321), second]));
  try {
    const range = { root: store, source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 - 1 };
    const s1 = new ReplaySession(range); await s1.open();
    const seen = []; s1.onLine((k, m, f, t) => seen.push([t, ...m]));
    await s1.advance(at(0, 760), true);
    const pos = { ...s1.position(at(0, 760)), lines: s1.lines, consumed: [...s1.consumed], lastUs: s1.lastUs, clockUs: s1.clockUs };
    const s2 = new ReplaySession(range); await s2.openAt(pos);
    const rest1 = [], rest2 = []; s1.onLine((k, m, f, t) => rest1.push([t, ...m])); s2.onLine((k, m, f, t) => rest2.push([t, ...m]));
    await s1.advance(Infinity, true); await s2.advance(Infinity, true);
    assert.ok(rest1.length > 400); assert.deepEqual(rest2, rest1, 'the resumed reader continues with the same messages');
    s1.close(); s2.close();
    // Desk: a cold replay to 13:18, then a backward seek (kept checkpoint) and a fresh desk using the keyframes reach it.
    const cold = deskWithoutKeyframes(runtime), o = await cold.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 - 1 }), rc = cold.replays.get(o.group);
    await cold.controlReplay({ id: o.id, action: 'seek', value: at(18) }); const want = digests(cold, rc);
    await cold.controlReplay({ id: o.id, action: 'seek', value: at(2) });
    assert.equal(rc.lastRebuild?.fromCheckpointUs, null, 'a backward seek before the first kept checkpoint rebuilds from the start');
    await cold.controlReplay({ id: o.id, action: 'seek', value: at(18) });
    assert.deepEqual([rc.lastRebuild?.fromCheckpointUs, rc.lastSeek.kind], [at(15), 'checkpoint'], 'forward again: from the kept 13:15 checkpoint');
    sameState(digests(cold, rc), want);
    await shutdown(cold);
    const d1 = deskFor(runtime), o1 = await d1.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 - 1 }), r1 = d1.replays.get(o1.group);
    await d1.controlReplay({ id: o1.id, action: 'seek', value: at(18) }); await r1.keyframeWrite;
    assert.ok(r1.keyframeResult?.written > 0, 'keyframes written across the recovered segment');
    await shutdown(d1);
    const d2 = deskFor(runtime), o2 = await d2.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 - 1 }), r2 = d2.replays.get(o2.group);
    await d2.controlReplay({ id: o2.id, action: 'seek', value: at(18) });
    assert.deepEqual([r2.lastRebuild?.from, r2.lastSeek?.kind], ['keyframe', 'keyframe']);
    sameState(digests(d2, r2), want);
    await shutdown(d2);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('a durable checkpoint counted by the older reader over a damaged segment is refused (rebuilt by replay); one written now is used', async () => {
  const first = await segmentBytes(A, 1, 600), second = await segmentBytes(A, 700, 300), marks = flushMarks(first);
  const { runtime } = await storeWith(Buffer.concat([first.subarray(0, marks[5] + 100), second]));
  try {
    const d = deskWithoutKeyframes(runtime), o = await d.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 - 1 }), r = d.replays.get(o.group);
    await d.controlReplay({ id: o.id, action: 'seek', value: at(14) });
    await d.writeDurableCheckpoint(r);
    const saved = (await d.savedReplays()).find(x => x.group === o.group);
    assert.equal(saved.reader, RECOVERY_VERSION);
    assert.ok(await d.readDurableCheckpoint(saved), 'written by this reader: used');
    // The same checkpoint as an older desk wrote it (no reader version): refused, because the range reads a damaged segment.
    const { gzipSync, gunzipSync: gun } = await import('node:zlib'), v8 = await import('node:v8');
    const cp = v8.deserialize(gun(await readFile(d.checkpointPath(o.group)))); delete cp.reader;
    await writeFile(d.checkpointPath(o.group), gzipSync(v8.serialize(cp)));
    await assert.rejects(d.readDurableCheckpoint(saved), /older reader/);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('startup recovery: a segment a crash left without its index is recovered once and reported; intact and open segments are left alone', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    // Run 1 records and flushes but never closes (the desk was killed): no index, no gzip trailer.
    const crashed = new Recorder(store);
    for (let k = 0; k < 95; k++) { crashed.write('sim', T(A, at(0, k + 1), k + 1), at(0, k + 1)); if (k % 30 === 29) await crashed.flush(); }
    await crashed.flush();
    const file = hourFile(store, DAY, 'sim', A, 13);
    await assert.rejects(stat(file.replace('.ndjson.gz', '.idx.json')));
    // B was closed properly (intact, indexed).
    const ok = new Recorder(store); ok.write('sim', T(B, at(1), 1), at(1)); await ok.close();
    const run2 = new Recorder(store), logs = [];
    const found = await run2.recoverTails({ log: l => logs.push(l), now: Date.UTC(2026, 9, 7) });
    assert.deepEqual(found.map(x => [x.key, x.name, x.lines, x.truncated]), [[A, '13.ndjson.gz', 95, true]]);
    assert.deepEqual([run2.recovered.length, logs.length], [1, 1]);
    assert.match(logs[0], /recording recovered: 2026-10-06 sim CME:ESZ6 13\.ndjson\.gz: 95 records read; cut off at its end/);
    assert.equal((await hourIndex(file)).lines, 95);
    assert.deepEqual(await run2.recoverTails({ now: Date.UTC(2026, 9, 7) }), [], 'indexed now: not reported again');
    assert.deepEqual(await run2.recoverTails({ now: Date.UTC(2026, 9, 20) }), [], 'older than the scan window: not read');
    await crashed.close(); await run2.close();
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('two recorders writing the same instrument hour (multiwriter) each get their own segment; both read in order, intact', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const r1 = new Recorder(store), r2 = new Recorder(store);
    for (let k = 1; k <= 50; k++) { r1.write('sim', T(A, at(0, k), k), at(0, k)); r2.write('sim', T(A, at(5, k), 1000 + k), at(5, k)); }
    await Promise.all([r1.close(), r2.close()]);
    assert.deepEqual([r1.failures, r2.failures], [0, 0]);
    const names = (await readdir(dirname(hourFile(store, DAY, 'sim', A, 13)))).filter(n => n.endsWith('.ndjson.gz')).sort();
    assert.deepEqual(names, ['13.ndjson.gz', '13.p001.ndjson.gz']);
    const got = await readAll(store);
    assert.equal(got.length, 100);
    assert.deepEqual(new Set(got.map(r => r[0])).size, 100);
    const cov = await rangeCoverage(store, 'sim', A, H13, H13 + 3600e6 - 1);
    assert.deepEqual([cov.damaged, cov.recovery], [[], []]);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('engine: the recovery rules are part of the replay engine fingerprint (version 9 on main; later versions keep them)', () => {
  assert.ok(REPLAY_ENGINE_SOURCES.includes('server/desk/recovery.mjs'));
  assert.ok(REPLAY_ENGINE_VERSION >= 9, 'recovery entered the engine at v9 (merged on top of v8 heatmap-mbo)');
});

test('budgets: seeks and opens are timed against the DEFINITIONS.md budgets and misses are counted and logged', async () => {
  assert.deepEqual([SEEK_BUDGET_MS.keyframe, SEEK_BUDGET_MS.checkpoint, SEEK_BUDGET_MS['reopen-checkpoint'], SEEK_BUDGET_MS.cold], [2000, 15000, 10000, 60000]);
  assert.deepEqual([seekKind({ fromKeyframe: true }), seekKind({ fromCheckpoint: true }), seekKind({ backward: true }), seekKind({})], ['keyframe', 'checkpoint', 'cold', 'forward']);
  assert.deepEqual(judge('keyframe', 2500, 1), { kind: 'keyframe', ms: 2500, budgetMs: 2000, over: true, atMs: 1 });
  assert.equal(judge('keyframe', 1999, 1).over, false);
  assert.deepEqual(memoryReport({ heapUsed: HEAP_BUDGET_BYTES + 1, rss: 1 }).heapOver, true);
  globalThis.document ??= undefined; // replay-panel imports DOM helpers lazily; the functions under test are pure
  const { budgetText } = await import('../src/desk/panels/replay-panel.ts');
  assert.equal(budgetText({ lastOpen: null, lastSeek: judge('keyframe', 2500), misses: 1 }).text, 'Last seek 2.5 s (from a keyframe; budget 2.0 s) — over budget · 1 over budget in this replay');
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const rec = new Recorder(store); for (let k = 1; k < 900; k++) rec.write('sim', T(A, at(0, k), k), at(0, k)); await rec.close();
    const d = deskWithoutKeyframes(runtime), o = await d.openReplay({ source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 - 1 }), r = d.replays.get(o.group);
    assert.deepEqual([r.lastOpen.kind, r.lastOpen.budgetMs, r.lastOpen.over], ['open', 60000, false]);
    await d.controlReplay({ id: o.id, action: 'seek', value: at(12) });
    assert.deepEqual([r.lastSeek.kind, r.lastSeek.over], ['forward', false]);
    await d.controlReplay({ id: o.id, action: 'seek', value: at(6) });
    assert.equal(r.lastSeek.kind, 'checkpoint');
    const st = d.status().replays[0];
    assert.deepEqual([st.budgets.lastSeek.kind, st.budgets.misses, typeof d.status().memory.heapUsed], ['checkpoint', 0, 'number']);
    // A miss: logged once, counted.
    const lines = [], log = console.log; console.log = l => lines.push(l);
    try { d.recordBudget(r, 'seek', judge('keyframe', 3100)); } finally { console.log = log; }
    assert.deepEqual([r.budgetMisses, lines.length], [1, 1]); assert.match(lines[0], /replay-\d+ seek over budget: keyframe 3\.10 s > 2 s/);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('memory budget: under hub heap pressure the replay checkpoint cap shrinks (spacing doubles), and the replay still reaches the same state', async () => {
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const rec = new Recorder(store); for (let k = 1; k < 2400; k++) rec.write('sim', T(A, at(0, k), k), at(0, k)); await rec.close();
    const range = { source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 3600e6 - 1 };
    const calm = deskWithoutKeyframes(runtime), oc = await calm.openReplay(range), rc = calm.replays.get(oc.group);
    await calm.controlReplay({ id: oc.id, action: 'seek', value: at(39) });
    const tight = deskWithoutKeyframes(runtime); tight.memorySource = () => ({ heapUsed: 0.9 * HEAP_BUDGET_BYTES, rss: 0 });
    const ot = await tight.openReplay(range), rt = tight.replays.get(ot.group);
    await tight.controlReplay({ id: ot.id, action: 'seek', value: at(39) });
    assert.deepEqual(rc.checkpoints.map(c => c.position.atUs), [at(5), at(10), at(15), at(20), at(25), at(30), at(35)]);
    assert.ok(rt.memoryThinned > 0 && rt.checkpoints.length < rc.checkpoints.length && rt.checkpointEvery > rc.checkpointEvery, 'thinned: ' + rt.checkpoints.length + ' every ' + rt.checkpointEvery / 60e6 + ' min');
    sameState(digests(tight, rt), digests(calm, rc));
    assert.equal(tight.status().replays[0].checkpoints.memoryThinned, rt.memoryThinned);
    await shutdown(calm, tight);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('lifecycle: opening and closing replays repeatedly leaves no markets, sessions or open files behind', async (t) => {
  const fds = async () => (await readdir('/proc/self/fd').catch(() => null))?.length ?? null;
  if (await fds() == null) { t.skip('no /proc/self/fd here'); return; }
  const runtime = await temp(), store = join(runtime, 'live-store');
  try {
    const rec = new Recorder(store); for (let k = 1; k < 600; k++) { rec.write('sim', T(A, at(0, k), k), at(0, k)); rec.write('sim', T(B, at(0, k), k), at(0, k)); } await rec.close();
    const d = deskWithoutKeyframes(runtime), range = { source: 'sim', keys: [A, B], fromUs: H13, toUs: H13 + 3600e6 - 1 };
    const markets0 = d.markets.size;
    const cycle = async () => { const o = await d.openReplay(range); await d.controlReplay({ id: o.id, action: 'seek', value: at(4) }); await d.controlReplay({ id: o.id, action: 'close' }); };
    await cycle(); const base = await fds();
    for (let k = 0; k < 6; k++) await cycle();
    assert.deepEqual([d.replays.size, d.markets.size, (await d.savedReplays()).length], [0, markets0, 0]);
    assert.ok((await fds()) <= base + 2, 'open files: ' + base + ' → ' + (await fds()));
    // A replay closed part-way through reading (its readers stopped early) also closes its files.
    const o = await d.openReplay(range); await d.controlReplay({ id: o.id, action: 'step', value: { events: 3 } }); await d.controlReplay({ id: o.id, action: 'close' });
    assert.ok((await fds()) <= base + 2);
    await shutdown(d);
  } finally { await rm(runtime, { recursive: true, force: true }); }
});

test('replay panel: a recovered segment is described in plain language', async () => {
  globalThis.document ??= undefined;
  const { damagedNote } = await import('../src/desk/panels/replay-panel.ts');
  const t = us => new Date(us / 1000).toISOString().slice(11, 19);
  assert.equal(damagedNote({ hourUs: H13, part: 0, unreadableLines: 1, truncated: false }, t, { hourUs: H13, part: 0, lines: 1012, torn: 1, cuts: 1, holes: 0, unreadBytes: 0, zeroBytes: 0, droppedRecords: 0, recoveredLines: 400, altered: false }),
    'Damaged recording in the hour starting 13:00:00: 1012 records read; 1 cut-off part read past; 400 records recovered after the damage.');
  assert.equal(damagedNote({ hourUs: H13, part: 1, unreadableLines: 3, truncated: true }, t, { hourUs: H13, part: 1, lines: 5, torn: 1, cuts: 0, holes: 1, unreadBytes: 4096, zeroBytes: 4096, droppedRecords: 0, recoveredLines: 0, altered: true }),
    'Damaged recording in the hour starting 13:00:00 (segment 2 of that hour): 5 records read; file cut off, the torn last record dropped; 1 damaged region not readable (4096 bytes, 4096 zero bytes from a power loss); checksum mismatch: some values may be wrong; 2 unreadable lines dropped.');
});

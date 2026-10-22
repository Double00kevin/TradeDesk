// Recording segments (Oct 12 checkpoint, GPT's design A): a desk restarted inside an hour writes the hour's next
// segment file (HH.p001.ndjson.gz, …) instead of appending a gzip member to a file a crash may have cut off —
// on a scratch copy of the damaged ES UTC17 file the appended lines were unreadable (0 of 600) and 19 earlier
// lines were lost, with no recorder failure. Every expected value below is written out by hand from the lines
// the test itself records; nothing is compared against the code under test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, mkdir, writeFile, readFile, readdir, stat } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync, createGzip, constants } from 'node:zlib';
import { Recorder, readRange, rangeCoverage, hourFile, hourSegments, segmentName, parseSegment, orderSegments } from '../server/desk/recorder.mjs';
import { ReplaySession } from '../server/desk/replay.mjs';
import { Market } from '../server/desk/market.mjs';
import { H13, HOUR, A, temp, trade, recordLines } from './helpers/replay-fixtures.mjs';

const at = (h, m = 0, s = 0) => H13 + (h - 13) * HOUR + m * 60e6 + s * 1e6;
const T = (t, price, size, side, flag = 0) => { const m = trade(A, t, price, size, side); m[11] = flag; return [t, m]; };
const text = lines => lines.map(([t, m]) => '[' + t + ',' + JSON.stringify(m).slice(1) + '\n').join('');
const read = async (root, from = at(13), to = at(15)) => { const out = []; for await (const l of readRange(root, 'sim', A, from, to)) out.push(l); return out; };
const rows = lines => lines.map(([t, m]) => [t, ...m]);
const sha = async file => createHash('sha256').update(await readFile(file)).digest('hex');
const dir = root => dirname(hourFile(root, '2026-10-06', 'sim', A, 13));
const segmentsOf = async root => (await readdir(dir(root))).filter(n => n.endsWith('.ndjson.gz')).sort();

/** A gzip member cut exactly after a sync flush (what a crash between flushes leaves — both damaged UTC17 files end so). */
function flushedNotFinished(body) {
  return new Promise(resolve => {
    const z = createGzip({ level: 3 }), chunks = [];
    z.on('data', c => chunks.push(c));
    z.write(body); z.flush(constants.Z_SYNC_FLUSH, () => resolve(Buffer.concat(chunks)));
  });
}
async function placeFirstSegment(root, bytes) { await mkdir(dir(root), { recursive: true }); const f = hourFile(root, '2026-10-06', 'sim', A, 13); await writeFile(f, bytes); return f; }

const prefix = [T(at(13, 1), 6000, 1, 'B'), T(at(13, 1), 6000, 1, 'B'), T(at(13, 2), 6000.25, 3, 'S', 1)]; // a genuine duplicate print and a flagged row
const later1 = [T(at(13, 20), 6001, 2, 'B'), T(at(13, 20), 6001, 2, 'B')]; // a tie that is also a duplicate, across the restart
const later2 = [T(at(13, 40), 6002, 5, 'S'), T(at(14, 0, 1), 6003, 1, 'B')]; // the second restart, then the next hour

test('segment names: part 0 is HH.ndjson.gz, later parts HH.pNNN; ordered by number, never by text', () => {
  assert.deepEqual([segmentName(13), segmentName(13, 1), segmentName(7, 1000)], ['13.ndjson.gz', '13.p001.ndjson.gz', '07.p1000.ndjson.gz']);
  assert.deepEqual([parseSegment('13.p010.ndjson.gz'), parseSegment('13.ndjson.gz'), parseSegment('13.idx.json'), parseSegment('13.p001.idx.json'), parseSegment('x13.ndjson.gz')], [{ hour: 13, part: 10 }, { hour: 13, part: 0 }, null, null, null]);
  const names = ['14.ndjson.gz', '13.p1000.ndjson.gz', '13.p999.ndjson.gz', '13.p010.ndjson.gz', '13.p009.ndjson.gz', '13.ndjson.gz', '13.idx.json', '13.p002.ndjson.gz'];
  assert.deepEqual(orderSegments(names).map(x => x.name), ['13.ndjson.gz', '13.p002.ndjson.gz', '13.p009.ndjson.gz', '13.p010.ndjson.gz', '13.p999.ndjson.gz', '13.p1000.ndjson.gz', '14.ndjson.gz']);
});

test('restarts inside an hour: each run writes the next segment; the hour reads as one ordered recording with ties and duplicates kept; normal rollover makes no parts', async () => {
  const root = await temp();
  try {
    await recordLines(root, prefix); await recordLines(root, later1); await recordLines(root, later2);
    assert.deepEqual(await segmentsOf(root), ['13.ndjson.gz', '13.p001.ndjson.gz', '13.p002.ndjson.gz', '14.ndjson.gz']);
    assert.deepEqual(await read(root), rows([...prefix, ...later1, ...later2]));
    const cov = await rangeCoverage(root, 'sim', A, at(13), at(15) - 1);
    assert.deepEqual([cov.present, cov.damaged, cov.uncertain, cov.firstUs, cov.lastUs], [[at(13), at(14)], [], [], at(13, 1), at(14, 0, 1)]);
    assert.deepEqual(cov.quiet, [{ fromUs: at(13, 2), toUs: at(13, 20) }, { fromUs: at(13, 20), toUs: at(13, 40) }, { fromUs: at(13, 40), toUs: at(14, 0, 1) }]); // between segments and across the hour
    // One recorder crossing the hour: one file per hour, no parts.
    const two = await temp();
    try { await recordLines(two, [...prefix, ...later2]); assert.deepEqual(await segmentsOf(two), ['13.ndjson.gz', '14.ndjson.gz']); assert.deepEqual(await read(two), rows([...prefix, ...later2])); }
    finally { await rm(two, { recursive: true, force: true }); }
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('a first segment cut off at a flush (crash) stays as it is; the restart\'s segment is read after its readable prefix; the uncertain interval is reported', async () => {
  const root = await temp();
  try {
    const torn = await flushedNotFinished(text(prefix)), file = await placeFirstSegment(root, torn), before = await sha(file);
    await recordLines(root, later1);
    assert.deepEqual(await segmentsOf(root), ['13.ndjson.gz', '13.p001.ndjson.gz']);
    assert.equal(await sha(file), before, 'the cut-off file is never written to');
    assert.deepEqual(await read(root), rows([...prefix, ...later1]), 'exact prefix rows (with the duplicate and flag) and then the new segment');
    const cov = await rangeCoverage(root, 'sim', A, at(13), at(14) - 1);
    assert.deepEqual(cov.damaged, [{ hourUs: at(13), part: 0, file: '13.ndjson.gz', unreadableLines: 0, truncated: true }]);
    assert.deepEqual(cov.uncertain, [{ hourUs: at(13), part: 0, file: '13.ndjson.gz', fromUs: at(13, 2), toUs: at(13, 20), lostFromUs: at(13, 2), resumedUs: at(13, 20), startsBeforeRange: false, endsAfterRange: false }]);
    assert.equal(await sha(file), before, 'indexing and coverage do not write to it either');
    // A replay of the hour applies the prefix and every later message: the same market as applying the recorded lines directly.
    const s = new ReplaySession({ root, source: 'sim', keys: [A], fromUs: at(13), toUs: at(14) - 1 }), m = new Market(A), direct = new Market(A);
    s.onLine((k, l) => m.apply(l)); await s.open(); await s.seekForward(at(14) - 1); s.close();
    for (const [, l] of [...prefix, ...later1]) direct.apply(l);
    assert.deepEqual([m.tape.length, m.tape.volume, m.tape.encode()], [direct.tape.length, direct.tape.volume, direct.tape.encode()]);
    assert.ok(m.tape.length >= 4, 'the later segment\'s prints are in the replay');
    assert.equal(await sha(file), before);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('damage of other kinds in an earlier segment (cut mid-block, bad CRC, partial final line) never hides later segments', async () => {
  const many = []; for (let i = 0; i < 4000; i++) many.push(T(at(13, 1) + i * 1000, 6000 + (i % 7) * 0.25, 1 + (i % 3), i % 2 ? 'B' : 'S'));
  const whole = gzipSync(text(many), { level: 3 });
  const cases = {
    'cut mid-block': whole.subarray(0, Math.floor(whole.length * 0.6)),
    'bad CRC': Buffer.concat([whole.subarray(0, whole.length - 8), Buffer.from([whole[whole.length - 8] ^ 0xff]), whole.subarray(whole.length - 7)]),
    'partial final line': gzipSync(text(many).slice(0, -25), { level: 3 }),
  };
  for (const [label, bytes] of Object.entries(cases)) {
    const root = await temp();
    try {
      const file = await placeFirstSegment(root, bytes), before = await sha(file);
      await recordLines(root, later1);
      const got = await read(root), n = got.length - later1.length;
      // Step 7c (recovery.mjs): a member whose data is whole but whose checksum is wrong is read to its end (every record,
      // reported as possibly altered) instead of losing the records zlib held when it found the checksum. Both other
      // cases still lose their cut-off part.
      if (label === 'bad CRC') {
        assert.equal(n, many.length, label + ': every record of the damaged segment');
        const cov = await rangeCoverage(root, 'sim', A, at(13), at(14) - 1);
        assert.deepEqual([cov.damaged.length, cov.recovery.length, cov.recovery[0].altered, cov.recovery[0].lines, cov.uncertain], [1, 1, true, many.length, []], label);
        assert.deepEqual(got, rows([...many, ...later1]), label); assert.equal(await sha(file), before, label);
        continue;
      }
      assert.ok(n >= 0 && n < many.length, label + ': a readable prefix of the damaged segment (' + n + ' lines)');
      assert.deepEqual(got, rows([...many.slice(0, n), ...later1]), label + ': exactly the first ' + n + ' recorded lines, then the later segment');
      const cov = await rangeCoverage(root, 'sim', A, at(13), at(14) - 1);
      assert.equal(cov.damaged.length, 1, label); assert.equal(cov.damaged[0].file, '13.ndjson.gz', label);
      if (label === 'partial final line') assert.deepEqual([cov.damaged[0].truncated, cov.damaged[0].unreadableLines, cov.uncertain], [false, 1, []], label); // the file itself is complete
      else assert.deepEqual(cov.uncertain.map(u => [u.part, u.fromUs, u.toUs]), [[0, n ? got[n - 1][0] : at(13), at(13, 20)]], label);
      assert.equal(await sha(file), before, label);
    } finally { await rm(root, { recursive: true, force: true }); }
  }
});

test('segment numbers: allocated after the highest existing part (gaps kept), and a name created meanwhile is never opened — the next number is used', async () => {
  const root = await temp();
  try {
    await recordLines(root, prefix);
    await writeFile(join(dir(root), '13.p005.ndjson.gz'), gzipSync(text(later1))); // e.g. copied in from elsewhere
    await recordLines(root, later2.slice(0, 1));
    assert.deepEqual(await segmentsOf(root), ['13.ndjson.gz', '13.p005.ndjson.gz', '13.p006.ndjson.gz']);
    const rec = new Recorder(root), create = rec.createSegment.bind(rec), tried = [];
    rec.createSegment = async f => { tried.push(f.split(/[\\/]/).pop()); if (tried.length === 1) { await writeFile(f, 'another writer'); } return create(f); };
    rec.write('sim', trade(A, at(13, 50), 6004, 1, 'B'), at(13, 50)); await rec.close();
    assert.deepEqual([rec.failures, tried], [0, ['13.p007.ndjson.gz', '13.p008.ndjson.gz']]);
    assert.equal(await readFile(join(dir(root), '13.p007.ndjson.gz'), 'utf8'), 'another writer'); // untouched
    assert.deepEqual((await hourSegments(root, '2026-10-06', 'sim', A, 13)).map(s => s.part), [0, 5, 6, 7, 8]);
    // The other writer's file is not gzip: reported damaged with nothing readable; the segment after it is still read.
    const got = await read(root);
    assert.deepEqual(got.slice(-1), rows([[at(13, 50), trade(A, at(13, 50), 6004, 1, 'B')]]));
    assert.deepEqual((await rangeCoverage(root, 'sim', A, at(13), at(14) - 1)).damaged.map(d => d.file), ['13.p007.ndjson.gz']);
    assert.ok((await stat(join(dir(root), '13.p008.ndjson.gz'))).size > 0);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('cut-off intervals use the recording\'s own boundaries, clipped to the selected range; an ordinary message is never called the restart (GPT FIX4 review)', async () => {
  // GPT's fixture: the first segment is cut off after 13:02; the next segment resumes at 13:20 and has an ordinary message at 13:30.
  const root = await temp();
  try {
    await placeFirstSegment(root, await flushedNotFinished(text([T(at(13, 2), 6000, 1, 'B')])));
    await recordLines(root, [T(at(13, 20), 6001, 1, 'B'), T(at(13, 30), 6001.25, 1, 'S')]);
    const cut = async (fromM, toM) => (await rangeCoverage(root, 'sim', A, at(13, fromM), at(13, toM))).uncertain.map(u => ({ ...u, hourUs: undefined, file: undefined }));
    const U = (from, to, s, e) => ({ hourUs: undefined, part: 0, file: undefined, fromUs: at(13, from), toUs: at(13, to), lostFromUs: at(13, 2), resumedUs: at(13, 20), startsBeforeRange: s, endsAfterRange: e });
    assert.deepEqual(await cut(25, 35), [], 'a range entirely after the resumption: no loss interval inside it');
    assert.deepEqual((await rangeCoverage(root, 'sim', A, at(13, 25), at(13, 35))).damaged.map(d => d.file), ['13.ndjson.gz'], 'the damaged source stays visible');
    assert.deepEqual(await cut(0, 1), [], 'a range before the last readable message');
    assert.deepEqual(await cut(0, 10), [U(2, 10, false, true)], 'straddling the cut: resumed after the range');
    assert.deepEqual(await cut(5, 15), [U(5, 15, true, true)], 'inside the interval');
    assert.deepEqual(await cut(10, 25), [U(10, 20, true, false)], 'straddling the resumption');
    assert.deepEqual(await cut(0, 40), [U(2, 20, false, false)], 'the whole interval');
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('cut-off intervals across adjacent hours, after an empty damaged part, with several cut parts, and past an unreadable part', async () => {
  const root = await temp();
  try {
    // Hour 13: a segment cut off after 13:58. Hour 14: the recording resumes at 14:05.
    await placeFirstSegment(root, await flushedNotFinished(text([T(at(13, 58), 6000, 1, 'B')])));
    await recordLines(root, [T(at(14, 5), 6001, 1, 'B')]);
    const c1 = (await rangeCoverage(root, 'sim', A, at(14, 0), at(14, 30))).uncertain;
    assert.deepEqual(c1.map(u => [u.hourUs, u.file, u.fromUs, u.toUs, u.lostFromUs, u.resumedUs, u.startsBeforeRange, u.endsAfterRange]), [[at(13), '13.ndjson.gz', at(14, 0), at(14, 5), at(13, 58), at(14, 5), true, false]]);
  } finally { await rm(root, { recursive: true, force: true }); }
  const two = await temp();
  try {
    // 13:02 last message of part 0 (cut); part 1 is cut with nothing readable; part 2 has 13:20 and 13:21 and is cut too; part 3 resumes at 13:40.
    await placeFirstSegment(two, await flushedNotFinished(text([T(at(13, 2), 6000, 1, 'B')])));
    await writeFile(join(dir(two), '13.p001.ndjson.gz'), (await flushedNotFinished('')).subarray(0, 5));
    await writeFile(join(dir(two), '13.p002.ndjson.gz'), await flushedNotFinished(text([T(at(13, 20), 6001, 1, 'B'), T(at(13, 21), 6001, 2, 'S')])));
    await mkdir(join(dir(two), '13.p003.ndjson.gz')); // a part that cannot be read (a folder): reported unreadable, not a resumption
    await recordLines(two, [T(at(13, 40), 6002, 1, 'B')]);
    assert.deepEqual(await segmentsOf(two), ['13.ndjson.gz', '13.p001.ndjson.gz', '13.p002.ndjson.gz', '13.p003.ndjson.gz', '13.p004.ndjson.gz']);
    const cov = await rangeCoverage(two, 'sim', A, at(13), at(14) - 1);
    assert.deepEqual(cov.uncertain.map(u => [u.part, u.fromUs, u.toUs, u.lostFromUs, u.resumedUs]), [
      [0, at(13, 2), at(13, 20), at(13, 2), at(13, 20)],
      [1, at(13, 2), at(13, 20), at(13, 2), at(13, 20)], // an empty cut part: from the last message before it
      [2, at(13, 21), at(13, 40), at(13, 21), at(13, 40)], // the unreadable part 3 is skipped; part 4 resumes
    ]);
    assert.deepEqual(cov.damaged.map(d => [d.part, d.truncated]), [[0, true], [1, true], [2, true]]);
    assert.deepEqual(cov.unreadable.map(u => [u.part, u.file]), [[3, '13.p003.ndjson.gz']]);
    await assert.rejects(read(two, at(13), at(14) - 1), { code: 'EISDIR' }); // reading refuses an unreadable part (a replay is not opened), as for an unreadable hour
    await rm(join(dir(two), '13.p003.ndjson.gz'), { recursive: true });
    assert.deepEqual((await read(two, at(13), at(14) - 1)).map(l => l[0]), [at(13, 2), at(13, 20), at(13, 21), at(13, 40)]);
  } finally { await rm(two, { recursive: true, force: true }); }
});

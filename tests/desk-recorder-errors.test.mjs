// Recording files that exist but cannot be read are never reported as "not recorded" (GPT,
// Oct 11: a Windows run once saw hour 15:00 missing from coverage). Only "no such file" means
// unrecorded; other errors are retried when they can be momentary (a file held by another
// process on Windows) and otherwise reported with their code. Recorder write failures keep
// their details.
import test from 'node:test';
import assert from 'node:assert/strict';
import { rm, mkdir, writeFile, rename, readFile, readdir } from 'node:fs/promises';
import { join, dirname, basename } from 'node:path';
import { rangeCoverage, hourIndex, hourFile, readRange, Recorder, retrying } from '../server/desk/recorder.mjs';
import { ReplaySession } from '../server/desk/replay.mjs';
import { H13, HOUR, A, temp, trade, recordLines } from './helpers/replay-fixtures.mjs';

const at = (h, m = 0) => H13 + (h - 13) * HOUR + m * 60e6;
const lines = async (root, from, to) => { const out = []; for await (const l of readRange(root, 'sim', A, from, to)) out.push(l); return out; };

test('retrying: momentary file errors are retried, others are not, and the last error is kept', async () => {
  let calls = 0;
  const flaky = codes => async () => { const c = codes[calls++]; if (c) throw Object.assign(Error(c), { code: c }); return 'ok'; };
  assert.equal(await retrying(flaky(['EBUSY', 'EPERM'])), 'ok'); assert.equal(calls, 3); // two retries, then success
  calls = 0; await assert.rejects(retrying(flaky(['ENOENT'])), { code: 'ENOENT' }); assert.equal(calls, 1); // not momentary: at once
  calls = 0; await assert.rejects(retrying(flaky(new Array(10).fill('EBUSY'))), { code: 'EBUSY' }); assert.equal(calls, 6); // gives up after 6 attempts
});

test('coverage: an hour file that cannot be read is reported unreadable with its code — not missing, not damaged, not absent', async () => {
  const root = await temp();
  try {
    // ES recorded at 13:10 and 15:00:10 (hour 14 not recorded).
    await recordLines(root, [[at(13, 10), trade(A, at(13, 10), 6000, 1, 'B')], [at(15, 0) + 10e6, trade(A, at(15, 0) + 10e6, 6001, 2, 'B')]]);
    const f15 = hourFile(root, '2026-10-06', 'sim', A, 15);
    // Make hour 15 unreadable: its path becomes a directory (reading it fails with EISDIR).
    await rename(f15, f15 + '.moved'); await rm(f15.replace('.ndjson.gz', '.idx.json'), { force: true }); await mkdir(f15);
    const cov = await rangeCoverage(root, 'sim', A, at(13), at(16));
    assert.deepEqual(cov.present, [at(13)]);
    assert.deepEqual(cov.unreadable.map(u => [u.hourUs, u.code]), [[at(15), 'EISDIR']]);
    assert.deepEqual(cov.missing, [{ fromUs: at(14), toUs: at(15) }]); // hour 14 is still missing; hour 15 is not
    assert.deepEqual(cov.damaged, []); assert.equal(cov.absent, false);
    await assert.rejects(hourIndex(f15), { code: 'EISDIR' });
    // Reading the range fails visibly instead of ending early as if the hour were short or torn.
    await assert.rejects(lines(root, at(13), at(16)), { code: 'EISDIR' });
    // A replay over it is refused with the reason.
    const s = new ReplaySession({ root, source: 'sim', keys: [A], fromUs: at(13), toUs: at(16) });
    await assert.rejects(s.open(), /CME:ESZ6: 1 recorded hour\(s\) could not be read \(EISDIR\)/); s.close();
    // Restored: present again, nothing unreadable.
    await rm(f15, { recursive: true }); await rename(f15 + '.moved', f15);
    const ok = await rangeCoverage(root, 'sim', A, at(13), at(16));
    assert.deepEqual([ok.present, ok.unreadable, ok.missing.length], [[at(13), at(15)], [], 1]);
    const dir = join(root, '2026-10-06', 'sim', 'CME_ESZ6');
    if (process.platform !== 'win32') {
      // The instrument folder replaced by a file (ENOTDIR): every hour is unreadable, the instrument is not "absent".
      // (Windows reports a path through a file as "not found" (ENOENT), so there it reads as not recorded.)
      await rename(dir, dir + '.moved'); await writeFile(dir, 'x');
      const bad = await rangeCoverage(root, 'sim', A, at(13), at(15));
      assert.deepEqual([bad.absent, bad.present, bad.unreadable.map(u => u.code)], [false, [], ['ENOTDIR', 'ENOTDIR', 'ENOTDIR']]);
      await assert.rejects(lines(root, at(13), at(15)), { code: 'ENOTDIR' });
      await rm(dir);
    } else await rm(dir, { recursive: true });
    // Truly nothing recorded (no folder): absent, nothing unreadable.
    const none = await rangeCoverage(root, 'sim', A, at(13), at(15));
    assert.deepEqual([none.absent, none.unreadable, await lines(root, at(13), at(15))], [true, [], []]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('recorder: a segment it cannot create or write is counted with its operation, file and error code; nothing is appended to an existing file', async () => {
  const root = await temp();
  try {
    // The instrument's folder path is a file: no segment can be created there.
    const file = hourFile(root, '2026-10-06', 'sim', A, 13); await mkdir(dirname(dirname(file)), { recursive: true }); await writeFile(dirname(file), 'not a folder');
    const rec = new Recorder(root);
    rec.write('sim', trade(A, at(13, 1), 6000, 1, 'B'), at(13, 1));
    await rec.close();
    assert.equal(rec.failures, 1);
    assert.deepEqual(rec.errors.map(e => e.file), [file]); assert.equal(rec.errors[0].op, 'open'); assert.match(String(rec.errors[0].code), /^E[A-Z]+$/);
    // The fixture helper refuses to carry on after such a failure (it would only show up later as odd coverage).
    await assert.rejects(recordLines(root, [[at(13, 2), trade(A, at(13, 2), 6000, 1, 'B')]]), /recorder failures: \[\{"time":\d+,"op":"open".*"code":"E[A-Z]+"/);
    await rm(dirname(file));
    // The disk refuses the new segment (access denied, after the transient retries) while the hour already has a file:
    // counted once, naming the segment it tried; the existing file is left byte-for-byte as it was (never appended to).
    await recordLines(root, [[at(13, 3), trade(A, at(13, 3), 6000, 1, 'B')]]);
    const before = await readFile(file);
    const refused = new Recorder(root); refused.createSegment = async () => { throw Object.assign(Error('denied'), { code: 'EACCES' }); };
    refused.write('sim', trade(A, at(13, 4), 6001, 2, 'S'), at(13, 4)); await refused.close();
    assert.deepEqual([refused.failures, refused.errors[0].op, refused.errors[0].code, basename(refused.errors[0].file)], [1, 'open', 'EACCES', '13.p001.ndjson.gz']);
    assert.deepEqual(await readFile(file), before);
    assert.deepEqual((await readdir(dirname(file))).filter(n => n.endsWith('.ndjson.gz')), ['13.ndjson.gz']);
  } finally { await rm(root, { recursive: true, force: true }); }
});

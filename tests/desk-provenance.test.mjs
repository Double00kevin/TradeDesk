// Recording provenance manifests and lineage (docs/DEFINITIONS.md#recording-provenance, P2). Expected hashes are taken
// independently with node:crypto over the files written here; the manifest code never computes them for the test.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { buildDayManifest, provenanceDays, provenanceText, writerLog, deskCommit, manifestPath } from '../server/desk/provenance.mjs';
import { Recorder } from '../server/desk/recorder.mjs';

const DAY = '2026-10-20', H = hh => Date.UTC(2026, 9, 20, hh) * 1000;
const seg = (lines) => gzipSync(lines.map(l => JSON.stringify(l)).join('\n') + '\n');
const sha = buf => createHash('sha256').update(buf).digest('hex');
async function put(rt, rel, buf) { const f = join(rt, 'live-store', rel); await mkdir(join(f, '..'), { recursive: true }); await writeFile(f, buf); return buf; }

test('DEFINITIONS P2 validation: hashes, missing hours, GAP count; unchanged → same version; new part → v2; closed segment altered → v3', async () => {
  const rt = await mkdtemp(join(tmpdir(), 'td-prov-'));
  try {
    const bufs = {};
    bufs.es14 = await put(rt, DAY + '/rithmic/CME_ESZ6/14.ndjson.gz', seg([[H(14) + 1, 'T', 'CME:ESZ6', 1], [H(14) + 2, 'T', 'CME:ESZ6', 2]]));
    bufs.es15 = await put(rt, DAY + '/rithmic/CME_ESZ6/15.ndjson.gz', seg([[H(15) + 1, 'T', 'CME:ESZ6', 3]]));
    bufs.es15b = await put(rt, DAY + '/rithmic/CME_ESZ6/15.p001.ndjson.gz', seg([[H(15) + 9e8, 'T', 'CME:ESZ6', 4]]));
    bufs.es17 = await put(rt, DAY + '/rithmic/CME_ESZ6/17.ndjson.gz', seg([[H(17) + 1, 'T', 'CME:ESZ6', 5]]));
    bufs.nq14 = await put(rt, DAY + '/rithmic/CME_NQZ6/14.ndjson.gz', seg([[H(14) + 5, 'T', 'CME:NQZ6', 1], [H(14) + 6, 'GAP', 'CME:NQZ6'], [H(14) + 7, 'T', 'CME:NQZ6', 2]]));
    const now = Date.parse('2026-10-22T12:00:00Z');
    const r1 = await buildDayManifest(rt, DAY, { now });
    assert.equal(r1.version, 1); assert.equal(r1.written, true); assert.equal(r1.manifest.provisional, false);
    const byPath = Object.fromEntries(r1.manifest.files.map(f => [f.path, f]));
    assert.equal(byPath[DAY + '/rithmic/CME_ESZ6/14.ndjson.gz'].sha256, sha(bufs.es14));
    assert.equal(byPath[DAY + '/rithmic/CME_NQZ6/14.ndjson.gz'].sha256, sha(bufs.nq14));
    assert.equal(byPath[DAY + '/rithmic/CME_ESZ6/15.p001.ndjson.gz'].bytes, bufs.es15b.length);
    assert.deepEqual(r1.manifest.files.map(f => f.name), ['14.ndjson.gz', '15.ndjson.gz', '15.p001.ndjson.gz', '17.ndjson.gz', '14.ndjson.gz'], 'recorded order');
    const es = r1.manifest.instruments.find(i => i.instrument === 'CME:ESZ6'), nq = r1.manifest.instruments.find(i => i.instrument === 'CME:NQZ6');
    assert.deepEqual(es.missingHours, [16]); assert.deepEqual(es.hours, [14, 15, 17]); assert.equal(es.records, 5);
    assert.equal(nq.gaps, 1); assert.equal(nq.records, 3);
    assert.equal(r1.manifest.totals.unknownWriter, 5, 'no writer log: writer unknown');
    assert.deepEqual(r1.manifest.sources, ['rithmic']);
    assert.equal(r1.manifest.manifestSha256, sha(JSON.stringify(r1.manifest.files.map(f => [f.path, f.bytes, f.sha256]))));
    // Nothing written into the recording folder (no index sidecars, no manifests).
    assert.deepEqual((await readdir(join(rt, 'live-store', DAY, 'rithmic', 'CME_ESZ6'))).sort(), ['14.ndjson.gz', '15.ndjson.gz', '15.p001.ndjson.gz', '17.ndjson.gz']);
    // Unchanged → still v1 (lineage checked time refreshed).
    const r2 = await buildDayManifest(rt, DAY, { now: now + 1000 });
    assert.equal(r2.version, 1); assert.equal(r2.written, false);
    // A new part → v2 with added.
    await put(rt, DAY + '/rithmic/CME_ESZ6/17.p001.ndjson.gz', seg([[H(17) + 2e9, 'T', 'CME:ESZ6', 6]]));
    const r3 = await buildDayManifest(rt, DAY, { now: now + 2000 });
    assert.equal(r3.version, 2); assert.deepEqual(r3.change.added, [DAY + '/rithmic/CME_ESZ6/17.p001.ndjson.gz']); assert.deepEqual(r3.change.changed, []);
    // A closed segment's bytes changed → v3, changed, altered after closure.
    const altered = await put(rt, DAY + '/rithmic/CME_ESZ6/14.ndjson.gz', seg([[H(14) + 1, 'T', 'CME:ESZ6', 99]]));
    await utimes(join(rt, 'live-store', DAY, 'rithmic', 'CME_ESZ6', '14.ndjson.gz'), new Date(now + 5000), new Date(now + 5000));
    const r4 = await buildDayManifest(rt, DAY, { now: now + 3000 });
    assert.equal(r4.version, 3); assert.equal(r4.change.changed.length, 1);
    assert.equal(r4.change.changed[0].toSha256, sha(altered)); assert.equal(r4.change.changed[0].alteredAfterClosure, true);
    // Versions are never overwritten.
    assert.equal(JSON.parse(await readFile(manifestPath(rt, DAY, 1), 'utf8')).files.find(f => f.name === '14.ndjson.gz' && f.instrument === 'CME:ESZ6').sha256, sha(bufs.es14));
    // The day removed (retention) → v4 'day removed'; the lineage view still lists the day.
    await rm(join(rt, 'live-store', DAY), { recursive: true });
    const r5 = await buildDayManifest(rt, DAY, { now: now + 4000 });
    assert.equal(r5.version, 4); assert.equal(r5.change.kind, 'day removed'); assert.equal(r5.change.removed.length, 6);
    const days = await provenanceDays(rt);
    assert.equal(days[0].day, DAY); assert.equal(days[0].recorded, false); assert.equal(days[0].versions.length, 4);
    const text = provenanceText(days);
    assert.match(text, /recording removed/); assert.match(text, /ALTERED AFTER CLOSURE/); assert.match(text, /day removed/);
  } finally { await rm(rt, { recursive: true, force: true }); }
});

test('the current UTC day is provisional; its last part growing is not an alteration', async () => {
  const rt = await mkdtemp(join(tmpdir(), 'td-prov-'));
  try {
    await put(rt, DAY + '/sim/CME_ESZ6/14.ndjson.gz', seg([[H(14) + 1, 'T', 'CME:ESZ6', 1]]));
    const now = Date.parse(DAY + 'T15:00:00Z');
    assert.equal((await buildDayManifest(rt, DAY, { now })).manifest.provisional, true);
    await put(rt, DAY + '/sim/CME_ESZ6/14.ndjson.gz', seg([[H(14) + 1, 'T', 'CME:ESZ6', 1], [H(14) + 2, 'T', 'CME:ESZ6', 2]]));
    await utimes(join(rt, 'live-store', DAY, 'sim', 'CME_ESZ6', '14.ndjson.gz'), new Date(now + 60e3), new Date(now + 60e3));
    const r = await buildDayManifest(rt, DAY, { now: now + 60e3 });
    assert.equal(r.version, 2); assert.equal(r.change.changed[0].alteredAfterClosure, false);
  } finally { await rm(rt, { recursive: true, force: true }); }
});

test('writer log: the recorder names every segment it creates; the manifest carries the writer', async () => {
  const rt = await mkdtemp(join(tmpdir(), 'td-prov-'));
  try {
    const log = writerLog(rt, { runId: 'run-1', pid: 4242, commit: Promise.resolve('a'.repeat(40)) });
    const rec = new Recorder(join(rt, 'live-store'), { onSegment: log });
    const t = Date.UTC(2026, 9, 21, 14, 0, 1) * 1000;
    rec.write('sim', ['T', 'CME:ESZ6', 100, 1], t); rec.write('sim', ['T', 'CME:NQZ6', 200, 1], t + 1);
    await rec.close(); await log.flush();
    const lines = (await readFile(join(rt, 'desk', 'provenance', 'writers', '2026-10-21.jsonl'), 'utf8')).trim().split('\n').map(l => JSON.parse(l));
    assert.deepEqual(lines.map(l => l.file).sort(), ['2026-10-21/sim/CME_ESZ6/14.ndjson.gz', '2026-10-21/sim/CME_NQZ6/14.ndjson.gz']);
    assert.equal(lines[0].runId, 'run-1'); assert.equal(lines[0].pid, 4242); assert.equal(lines[0].commit, 'a'.repeat(40)); assert.match(lines[0].recorder, /index v1/);
    const m = (await buildDayManifest(rt, '2026-10-21', { now: Date.parse('2026-10-23T00:00:00Z') })).manifest;
    assert.equal(m.totals.unknownWriter, 0); assert.equal(m.files[0].writer.runId, 'run-1');
    assert.equal(m.files[0].records, 1, 'the recorder-written index sidecar figures are read');
  } finally { await rm(rt, { recursive: true, force: true }); }
});

test('desk commit read from .git (loose ref, packed ref, detached), unknown without a repository', async () => {
  const d = await mkdtemp(join(tmpdir(), 'td-git-'));
  try {
    assert.equal(await deskCommit(d), 'unknown');
    await mkdir(join(d, '.git', 'refs', 'heads'), { recursive: true });
    await writeFile(join(d, '.git', 'HEAD'), 'ref: refs/heads/main\n'); await writeFile(join(d, '.git', 'refs', 'heads', 'main'), 'b'.repeat(40) + '\n');
    assert.equal(await deskCommit(d), 'b'.repeat(40));
    await rm(join(d, '.git', 'refs', 'heads', 'main')); await writeFile(join(d, '.git', 'packed-refs'), '# pack-refs\n' + 'c'.repeat(40) + ' refs/heads/main\n');
    assert.equal(await deskCommit(d), 'c'.repeat(40));
    await writeFile(join(d, '.git', 'HEAD'), 'd'.repeat(40) + '\n'); assert.equal(await deskCommit(d), 'd'.repeat(40));
  } finally { await rm(d, { recursive: true, force: true }); }
  assert.match(await deskCommit(), /^([0-9a-f]{40}|unknown)$/);
});

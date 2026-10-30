import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm } from 'node:fs/promises';
import { join, dirname, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { gzipSync } from 'node:zlib';
import { Recorder, readRange } from '../server/desk/recorder.mjs';
import { recorderFailureRecord, recorderFailureLine, reportRecorderFailure } from '../server/desk/recording-errors.mjs';
import { Supervisor } from '../scripts/desk/supervisor.mjs';

const NOW = Date.UTC(2026, 9, 29, 16), US = Date.UTC(2026, 9, 29, 13) * 1000;
const A = 'CME:ESZ6', B = 'CME:NQZ6';
const marker = '[desk] recording recovery skipped: ';
const trade = (key, us, price = 21000.25) => ['T', key, 'U', us, price, 2, 'B', '', '', '', us, 0, 0, 0];
const record = { time: NOW, op: 'recover', file: 'live-store/2026-10-29/sim/CME_ESZ6/13.ndjson.gz', code: 'EISDIR', message: 'cannot read directory' };
async function clean(root) {
  assert.ok(resolve(root).startsWith(resolve(tmpdir()) + sep), 'cleanup stays in the generated temporary directory');
  await rm(root, { recursive: true, force: true });
}

test('each counted failure reaches both sinks even after the last-20 memory ring rolls over', () => {
  const logs = [], sent = [];
  const rec = new Recorder('unused', { onFailure: error => reportRecorderFailure(error, {
    log: line => logs.push(line), proc: { connected: true, send: (message, cb) => { sent.push(message); cb(); } }
  }) });
  for (let i = 0; i < 25; i++) rec.fail(['open', 'write', 'compress', 'index', 'recover'][i % 5], 'segment-' + i, Object.assign(Error('failed ' + i), { code: 'EACCES' }));
  assert.equal(rec.failures, 25); assert.equal(rec.errors.length, 20); assert.equal(logs.length, 25); assert.equal(sent.length, 25);
  assert.deepEqual(sent.map(m => m.error.file), Array.from({ length: 25 }, (_, i) => 'segment-' + i));
  assert.ok(sent.every(m => m.t === 'recorder-failure' && m.error.code === 'EACCES'));
  assert.match(logs[4], /recording recovery skipped/);
});

test('logs are single-line, bounded, redacted and whitelist fields; sink failures do not propagate', () => {
  const line = recorderFailureLine({ ...record, message: 'password=synthetic-value\nforged log line ' + 'x'.repeat(5000), token: 'not-logged' });
  assert.ok(!line.includes('\n') && !line.includes('\r')); assert.ok(line.length < 2400);
  assert.ok(!line.includes('synthetic-value') && !line.includes('not-logged')); assert.match(line, /redacted/);
  assert.equal(recorderFailureRecord({}), null);
  const posix = '/tmp/td-rec-ipc-log-ABC123/live-store/2026-10-29/sim/CME_ESZ6/13.ndjson.gz';
  assert.equal(recorderFailureRecord({ ...record, file: posix }).file, posix, 'ordinary POSIX path segments remain identifiable');
  const opaque = 'C:\\recordings\\' + 'a'.repeat(64) + '\\sim\\CME_ESZ6\\13.ndjson.gz';
  assert.equal(recorderFailureRecord({ ...record, file: opaque }).file, 'C:\\recordings\\[redacted]\\sim\\CME_ESZ6\\13.ndjson.gz');
  let posted = 0;
  assert.doesNotThrow(() => reportRecorderFailure(record, { log: () => { throw Error('console unavailable'); }, proc: { send: () => { posted++; throw Error('IPC closed'); } } }));
  assert.equal(posted, 1, 'a failed server sink does not suppress the supervisor attempt');
  const logs = [];
  reportRecorderFailure(record, { log: x => logs.push(x), proc: { connected: false, send: () => { throw Error('must not send'); } } });
  assert.equal(logs.length, 1);
});

test('a real unreadable recovery segment is reported and skipped; the next instrument and subsequent writes still work', async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-rec-log-'));
  try {
    const bad = join(root, '2026-10-29', 'sim', 'CME_ESZ6', '13.ndjson.gz');
    const good = join(root, '2026-10-29', 'sim', 'CME_NQZ6', '13.ndjson.gz');
    await mkdir(bad, { recursive: true }); await mkdir(dirname(good), { recursive: true });
    const original = [US, ...trade(B, US)]; const bytes = gzipSync(JSON.stringify(original) + '\n');
    await writeFile(good, bytes);
    const errors = [], logs = [];
    const rec = new Recorder(root, { onFailure: e => { errors.push(e); reportRecorderFailure(e, { log: l => logs.push(l), proc: {} }); } });
    await rec.recoverTails({ now: NOW });
    assert.equal(rec.failures, 1); assert.equal(errors[0].op, 'recover'); assert.equal(errors[0].file, bad); assert.equal(errors[0].code, 'EISDIR');
    assert.equal(logs.length, 1); assert.ok(logs[0].startsWith(marker));
    assert.deepEqual(await readFile(good), bytes, 'recovery does not alter a recording');
    rec.write('sim', trade(B, US + 60e6, 21001), US + 60e6); await rec.close();
    const rows = []; for await (const row of readRange(root, 'sim', B, US, US + 120e6)) rows.push(row);
    assert.deepEqual(rows, [original, [US + 60e6, ...trade(B, US + 60e6, 21001)]]);
    assert.equal(rec.failures, 1);
  } finally { await clean(root); }
});

test('recovery directory-list failures are counted and named; an absent store is not a failure', async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-rec-list-log-'));
  try {
    const missing = new Recorder(join(root, 'absent'), { onFailure: () => assert.fail('missing store is normal') });
    assert.deepEqual(await missing.recoverTails({ now: NOW }), []); assert.equal(missing.failures, 0);
    const file = join(root, 'not-a-directory'); await writeFile(file, 'preserve');
    const errors = [], rec = new Recorder(file, { onFailure: e => errors.push(e) });
    await rec.recoverTails({ now: NOW });
    assert.equal(rec.failures, 1); assert.equal(errors[0].op, 'recover-list'); assert.equal(errors[0].file, file);
    assert.ok(errors[0].code); assert.equal(await readFile(file, 'utf8'), 'preserve');
  } finally { await clean(root); }
});

test('default recorder error survives its child process in both server.log and supervisor launcher.log', async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-rec-ipc-log-'));
  let supervisor, timer;
  try {
    const store = join(root, 'live-store'), deskDir = join(root, 'desk');
    const bad = join(store, '2026-10-29', 'sim', 'CME_ESZ6', '13.ndjson.gz');
    await mkdir(bad, { recursive: true });
    const script = join(root, 'fixture-hub.mjs');
    await writeFile(script, `import { Recorder } from ${JSON.stringify(new URL('../server/desk/recorder.mjs', import.meta.url).href)};
      process.send({t:'ready', heartbeat:1});
      const rec = new Recorder(${JSON.stringify(store)});
      await rec.recoverTails({now:${NOW}});
      await new Promise(resolve => process.send({t:'stopping'}, resolve));
      process.disconnect();`);
    supervisor = new Supervisor({ repo: resolve('.'), deskDir, hubScript: script, pollMs: 1e9 });
    supervisor.start();
    await Promise.race([supervisor.done, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('fixture child timeout')), 10_000); })]);
    const server = (await readFile(join(deskDir, 'server.log'), 'utf8')).split(/\r?\n/).find(l => l.includes(marker));
    const launcher = (await readFile(join(deskDir, 'launcher.log'), 'utf8')).split(/\r?\n/).find(l => l.includes(marker));
    assert.ok(server); assert.ok(launcher);
    const parse = line => JSON.parse(line.slice(line.indexOf(marker) + marker.length));
    assert.deepEqual(parse(server), parse(launcher));
    assert.deepEqual([parse(server).op, parse(server).code], ['recover', 'EISDIR']);
    assert.ok(parse(server).file.endsWith(join('live-store', '2026-10-29', 'sim', 'CME_ESZ6', '13.ndjson.gz')), 'the skipped recording is identifiable even when an opaque temporary ancestor is redacted');
    const before = await readFile(join(deskDir, 'launcher.log'), 'utf8');
    supervisor.message({}, { t: 'recorder-failure', error: record });
    supervisor.message(supervisor.child, { t: 'recorder-failure', error: {} });
    assert.equal(await readFile(join(deskDir, 'launcher.log'), 'utf8'), before, 'old-child and malformed messages are ignored');
  } finally {
    clearTimeout(timer);
    if (supervisor?.child && supervisor.child.exitCode == null) supervisor.child.kill();
    await clean(root);
  }
});

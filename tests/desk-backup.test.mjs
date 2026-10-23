// Desk-state backup and restore (docs/DEFINITIONS.md#desk-backup, P1). Hashes are checked independently with node:crypto
// over the files this test wrote; the scratch-restore verification and the pre-restore backup are exercised end to end.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { backup, restore, verifyBackup, deskStateFiles, isDeskStatePath, deskRunning, restoreMarkerPath } from '../scripts/desk/backup.mjs';

const sha = buf => createHash('sha256').update(buf).digest('hex');
async function put(root, rel, text) { const f = join(root, ...rel.split('/')); await mkdir(join(f, '..'), { recursive: true }); await writeFile(f, text); return sha(Buffer.from(text)); }
const notRunning = async () => false;
/** The P1 validation runtime: 13 desk-state files plus files that must never be backed up. */
async function deskRuntime(root) {
  const want = {};
  for (const [rel, text] of [
    ['desk/settings.json', '{"recorder":{"enabled":true}}'], ['desk/workspaces/Morning.json', '{"v":3,"name":"Morning"}'], ['desk/workspaces/Evening.json', '{"v":3,"name":"Evening"}'],
    ['desk/replays.json', '{"version":2,"sessions":[]}'], ['desk/journal.json', '{"version":1,"trades":[]}'], ['desk/journal-imports/' + 'a'.repeat(64) + '.csv', 'Date,Symbol\n2026-10-20,ESZ6\n'],
    ['desk/journal-media/shot1.png', '\x89PNG fake'], ['desk/alerts.json', '{"version":1,"rules":[]}'], ['desk/alerts-log.ndjson', '{"id":"x"}\n'], ['desk/patterns.json', '{"version":1,"rules":[]}'],
    ['desk/browser-state.json', JSON.stringify({ version: 1, keys: { 'tradedesk.desk.workspace.v3': JSON.stringify({ charts: [{ drawings: [{ type: 'hline', price: 5000 }] }] }) } })],
    ['tools/session-summary/index.js', 'export default 1;'], ['tool-store/session-summary/v1/index.js', 'export default 1;'],
  ]) want[rel] = await put(root, rel, text);
  // Never backed up: credentials, process files, logs, caches, temporary files, recordings (unless asked).
  for (const rel of ['desk/control.token', 'desk/bin/TradeDesk.CredStore.exe', 'desk/server.log', 'desk/server.pid', 'desk/supervisor.json', 'desk/verified-reads.json',
    'desk/replay-checkpoints/g1.ckpt', 'desk/settings.json.123.tmp', 'desk/journal-imports/.uploads/up1.part', 'live-store/2026-10-20/rithmic/CME_ESZ6/14.ndjson.gz', 'live-store-derived/x.bin', 'options-chains/SPY/2026-10-20/1.json.gz'])
    await put(root, rel, 'never');
  return want;
}

test('P1 rules: the desk-state set never holds credentials, logs, caches or temporary files', () => {
  for (const p of ['desk/settings.json', 'desk/workspaces/a.json', 'desk/browser-state.pre-restore-' + '0'.repeat(8) + '.json', 'desk/em-calibration.v1.json', 'tool-backups/x/y.js', 'desk/provenance/writers/2026-10-20.jsonl'])
    assert.ok(isDeskStatePath(p), p);
  for (const p of ['desk/control.token', 'desk/bin/TradeDesk.CredStore.exe', 'desk/server.log', 'desk/supervisor.json', 'desk/verified-reads.json', 'desk/replay-checkpoints/a.ckpt',
    'desk/settings.json.1.tmp', '../settings.json', '/etc/passwd', 'desk/../x', 'desk\\settings.json', 'live-store/2026-10-20/x', 'desk/browser-restore.json'])
    assert.ok(!isDeskStatePath(p), p);
  assert.ok(isDeskStatePath('live-store/2026-10-20/rithmic/CME_ESZ6/14.ndjson.gz', { includeRecordings: true }));
});

test('DEFINITIONS P1 validation: backup → scratch-restore verification 13 of 13; restore keeps what it replaces; hashes equal', async () => {
  const base = await mkdtemp(join(tmpdir(), 'td-backup-'));
  try {
    const rtA = join(base, 'A'), rtB = join(base, 'B'), target = join(base, 'Kevin backups');
    const want = await deskRuntime(rtA);
    // No folder named, or a folder that does not exist: refused, nothing written.
    await assert.rejects(backup(rtA, ''), /no default/);
    await assert.rejects(backup(rtA, target), /does not exist/);
    await assert.rejects(backup(rtA, join(rtA, 'desk')), /inside the desk runtime/);
    await mkdir(target);
    const b = await backup(rtA, target, { now: Date.parse('2026-10-23T14:05:06Z') });
    assert.equal(b.ok, true);
    assert.match(b.dir, /TradeDesk-backup-20261023-140506$/);
    assert.equal(b.verify.restored, 13); assert.equal(b.verify.equal, 13); assert.match(b.verify.text, /13 of 13 hashes equal/);
    const m = JSON.parse(await readFile(join(b.dir, 'manifest.json'), 'utf8'));
    assert.deepEqual(Object.fromEntries(m.files.map(f => [f.path, f.sha256])), want, 'manifest = independent hashes of exactly the desk-state files');
    assert.ok(!m.files.some(f => /control\.token|CredStore|server\.log|live-store|options-chains/.test(f.path)));
    assert.equal(JSON.parse(await readFile(join(b.dir, 'verify.json'), 'utf8')).ok, true);
    // A second backup in the same second gets its own folder (never an existing one).
    const b2 = await backup(rtA, target, { now: Date.parse('2026-10-23T14:05:06Z'), verify: false });
    assert.match(b2.dir, /TradeDesk-backup-20261023-140506-2$/);
    // Restore into B (different settings, an extra workspace): refused while a desk runs; then pre-restore backup, hashes equal.
    const oldSettings = await put(rtB, 'desk/settings.json', '{"other":true}'), extra = await put(rtB, 'desk/workspaces/Extra.json', '{"v":3}');
    await assert.rejects(restore(b.dir, rtB, { running: async () => true }), /desk is running/);
    assert.equal(await readFile(join(rtB, 'desk', 'settings.json'), 'utf8'), '{"other":true}', 'nothing restored while running');
    const r = await restore(b.dir, rtB, { running: notRunning, now: Date.parse('2026-10-23T15:00:00Z') });
    assert.equal(r.ok, true); assert.equal(r.restored, 13); assert.match(r.text, /hashes equal the backup/);
    assert.deepEqual(r.kept, ['desk/workspaces/Extra.json']);
    for (const [rel, h] of Object.entries(want)) assert.equal(sha(await readFile(join(rtB, ...rel.split('/')))), h, rel);
    const pre = JSON.parse(await readFile(join(r.preRestore, 'manifest.json'), 'utf8'));
    assert.match(r.preRestore, /backups[\\/]pre-restore-20261023-150000$/);
    assert.deepEqual(Object.fromEntries(pre.files.map(f => [f.path, f.sha256])), { 'desk/settings.json': oldSettings, 'desk/workspaces/Extra.json': extra }, 'what was replaced is kept');
    assert.equal(JSON.parse(await readFile(join(r.preRestore, 'verify.json'), 'utf8')).ok, true);
    const marker = JSON.parse(await readFile(restoreMarkerPath(rtB), 'utf8'));
    assert.match(marker.id, /^[0-9a-f-]{36}$/); assert.equal(marker.sha256, want['desk/browser-state.json']);
    // --exact removes files not in the backup (they are in that restore's pre-restore backup).
    const r2 = await restore(b.dir, rtB, { exact: true, running: notRunning, now: Date.parse('2026-10-23T15:10:00Z') });
    assert.deepEqual(r2.removed, ['desk/workspaces/Extra.json']);
    await assert.rejects(stat(join(rtB, 'desk', 'workspaces', 'Extra.json')));
    assert.ok(JSON.parse(await readFile(join(r2.preRestore, 'manifest.json'), 'utf8')).files.some(f => f.path === 'desk/workspaces/Extra.json'));
    // The backup folder is never changed by a restore.
    assert.equal((await verifyBackup(b.dir)).ok, true);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('a damaged or edited backup does not verify and is never restored', async () => {
  const base = await mkdtemp(join(tmpdir(), 'td-backup-'));
  try {
    const rtA = join(base, 'A'), rtB = join(base, 'B'), target = join(base, 'T'); await mkdir(target);
    await deskRuntime(rtA);
    const b = await backup(rtA, target, { verify: false });
    await writeFile(join(b.dir, 'files', 'desk', 'alerts.json'), '{"tampered":1}');
    const v = await verifyBackup(b.dir); assert.equal(v.ok, false); assert.match(v.text, /1 of 13 files differ/);
    await assert.rejects(restore(b.dir, rtB, { running: notRunning }), /nothing was restored/);
    await assert.rejects(readdir(join(rtB, 'desk')));
    // A manifest naming a path outside desk state is refused outright.
    const m = JSON.parse(await readFile(join(b.dir, 'manifest.json'), 'utf8')); m.files[0].path = '../../outside.txt';
    await writeFile(join(b.dir, 'manifest.json'), JSON.stringify(m));
    await assert.rejects(restore(b.dir, rtB, { running: notRunning }), /outside desk state/);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('recordings only when asked; a desk answering its health check counts as running', async () => {
  const base = await mkdtemp(join(tmpdir(), 'td-backup-'));
  try {
    const rtA = join(base, 'A'); await deskRuntime(rtA);
    assert.ok(!(await deskStateFiles(rtA)).some(p => p.startsWith('live-store/')));
    const withRec = await deskStateFiles(rtA, { includeRecordings: true });
    assert.ok(withRec.includes('live-store/2026-10-20/rithmic/CME_ESZ6/14.ndjson.gz') && withRec.includes('options-chains/SPY/2026-10-20/1.json.gz'));
    assert.ok(!withRec.some(p => p.startsWith('live-store-derived/')));
    const server = createServer((req, res) => { res.setHeader('content-type', 'application/json'); res.end('{"desk":true}'); });
    await new Promise(r => server.listen(0, '127.0.0.1', r));
    try { assert.equal(await deskRunning(server.address().port), true); } finally { server.close(); }
    assert.equal(await deskRunning(1), false);
  } finally { await rm(base, { recursive: true, force: true }); }
});

test('command line: backup, backup-verify and restore with exit codes', async () => {
  const base = await mkdtemp(join(tmpdir(), 'td-backup-'));
  const run = (...args) => promisify(execFile)(process.execPath, ['scripts/desk/backup.mjs', ...args], { cwd: join(import.meta.dirname, '..') }).then(r => ({ code: 0, ...r }), e => ({ code: e.code, stdout: e.stdout, stderr: e.stderr }));
  try {
    const rtA = join(base, 'A'), rtB = join(base, 'B'), target = join(base, 'T'); await deskRuntime(rtA);
    const missing = await run('backup', target, '--runtime', rtA); assert.equal(missing.code, 1); assert.match(missing.stderr, /does not exist/);
    const none = await run('backup'); assert.equal(none.code, 1); assert.match(none.stderr, /Usage/);
    await mkdir(target);
    const ok = await run('backup', target, '--runtime', rtA); assert.equal(ok.code, 0, ok.stderr); assert.match(ok.stdout, /13 of 13 hashes equal/);
    const dir = join(target, (await readdir(target))[0]);
    const v = await run('backup-verify', dir); assert.equal(v.code, 0); assert.match(v.stdout, /13 of 13 files match/);
    const r = await run('restore', dir, '--runtime', rtB, '--port', '1'); assert.equal(r.code, 0, r.stderr); assert.match(r.stdout, /Restored 13 of 13 files, hashes equal/);
  } finally { await rm(base, { recursive: true, force: true }); }
});

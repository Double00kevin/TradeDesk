// The hub's platform requests (server/desk/service.mjs; docs/DEFINITIONS.md#platform-final) through its real request path:
// browser-state save/load/keep with a pending restore announced in hello, provenance build and days, EM calibration.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

test('hub requests: browser mirror (restore pending in hello), provenance-build / provenance, em-calibration', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-plat-hub-'));
  const { DeskService } = await import('../server/desk/service.mjs');
  const svc = new DeskService({ runtime: dir, bridgeExe: '/none', bridgeConfig: '/none', simulatorOptions: { historyHours: 0.1 } });
  const call = async msg => { const out = []; await svc.clientMessage({ send: r => out.push(r) }, JSON.stringify({ rid: 1, ...msg })); return out[0]; };
  try {
    // Mirror save and load.
    let r = await call({ op: 'browser-state-save', keys: { 'tradedesk.desk.theme': 'Deep Dark' }, applied: null });
    assert.equal(r.ok, true); assert.equal(r.saved, true);
    assert.deepEqual((await call({ op: 'browser-state-load' })).state.keys, { 'tradedesk.desk.theme': 'Deep Dark' });
    assert.equal((await call({ op: 'browser-state-save', keys: { other: 'x' } })).ok, false, 'only tradedesk. keys');
    // A restore marker → pending: announced in hello; saves without it refused; a window that applied it saves.
    const id = '11111111-2222-4333-8444-555555555555';
    await writeFile(join(dir, 'desk', 'browser-restore.json'), JSON.stringify({ id, at: '2026-10-23T00:00:00Z' }));
    await svc.browserState.load();
    const hello = []; const client = svc.attach({ send: t => hello.push(JSON.parse(t)), onmessage: null, onclose: null });
    assert.deepEqual(hello[0].browserRestore, { id, at: '2026-10-23T00:00:00Z' }); svc.clients.delete(client);
    r = await call({ op: 'browser-state-save', keys: { 'tradedesk.desk.theme': 'stale' }, applied: null });
    assert.equal(r.saved, false); assert.equal(r.restorePending, id);
    assert.equal((await call({ op: 'browser-state-keep', id, keys: { 'tradedesk.desk.theme': 'mine' } })).ok, true);
    r = await call({ op: 'browser-state-save', keys: { 'tradedesk.desk.theme': 'Deep Dark' }, applied: id });
    assert.equal(r.saved, true); assert.equal(svc.browserState.pending, null);
    // Provenance: build one day, then list.
    const seg = join(dir, 'live-store', '2026-10-20', 'sim', 'CME_ESZ6'); await mkdir(seg, { recursive: true });
    await writeFile(join(seg, '14.ndjson.gz'), gzipSync(JSON.stringify([Date.UTC(2026, 9, 20, 14) * 1000, 'T', 'CME:ESZ6', 1]) + '\n'));
    assert.match((await call({ op: 'provenance-build', day: '20261020' })).error, /YYYY-MM-DD/);
    r = await call({ op: 'provenance-build', day: '2026-10-20' }); assert.equal(r.ok, true); assert.equal(r.version, 1); assert.equal(r.totals.files, 1);
    r = await call({ op: 'provenance' }); assert.equal(r.days[0].day, '2026-10-20'); assert.equal(r.days[0].latest.totals.records, 1);
    // Calibration with no captures: insufficient sessions.
    r = await call({ op: 'em-calibration' }); assert.equal(r.ok, true); assert.deepEqual(r.report.rows, []); assert.deepEqual(r.report.captureKeys, []);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('a started desk logs the writer of every recording segment it creates (provenance writer log)', async () => {
  const { deskFor, temp } = await import('./helpers/replay-fixtures.mjs');
  const { readFile } = await import('node:fs/promises');
  const runtime = await temp(); const d = deskFor(runtime);
  try {
    await d.start();
    const t = Date.UTC(2026, 9, 21, 14, 0, 1) * 1000;
    d.recorder.write('sim', ['T', 'CME:ESZ6', 100, 1], t);
    await d.recorder.close(); await d.writerLog.flush();
    const line = JSON.parse((await readFile(join(runtime, 'desk', 'provenance', 'writers', '2026-10-21.jsonl'), 'utf8')).trim());
    assert.equal(line.file, '2026-10-21/sim/CME_ESZ6/14.ndjson.gz'); assert.equal(line.pid, process.pid); assert.match(line.commit, /^([0-9a-f]{40}|unknown)$/);
  } finally { await d.stop().catch(() => {}); await rm(runtime, { recursive: true, force: true }); }
});

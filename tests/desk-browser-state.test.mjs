// Browser-state mirror for backups (docs/DEFINITIONS.md#desk-backup, P1 "Browser mirror"): the hub keeps the main window's
// tradedesk. keys; a restored copy is applied once by a window, which keeps its own keys first; a stale window cannot
// overwrite a pending restore. The window side (src/desk/browser-state.ts) is driven against the hub side here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { BrowserState, checkKeys } from '../server/desk/browser-state.mjs';
import { backup, restore } from '../scripts/desk/backup.mjs';

const { collect, applyRestore, startMirror, APPLIED_KEY } = await import('../src/desk/browser-state.ts');

class MemStore {
  constructor(o = {}) { this.m = new Map(Object.entries(o)); }
  get length() { return this.m.size; } key(i) { return [...this.m.keys()][i] ?? null; }
  getItem(k) { return this.m.has(k) ? this.m.get(k) : null; } setItem(k, v) { this.m.set(k, String(v)); } removeItem(k) { this.m.delete(k); }
}
/** The hub's request cases for the mirror (service.mjs), over a BrowserState. */
const hub = bs => async (op, a = {}) => {
  if (op === 'browser-state-save') { const r = await bs.save(a.keys, { applied: a.applied ?? null }); return { ok: true, saved: r.ok, ...(r.restorePending ? { restorePending: r.restorePending } : {}) }; }
  if (op === 'browser-state-load') return { ok: true, state: await bs.get(), restore: bs.pending };
  if (op === 'browser-state-keep') return bs.keepBeforeRestore(a.id, a.keys);
  throw Error('unknown ' + op);
};
const LAYOUT = 'tradedesk.desk.workspace.v3';

test('collect: tradedesk. keys only, transient keys and the applied marker skipped', () => {
  const s = new MemStore({ [LAYOUT]: '{"d":1}', 'tradedesk.desk.theme': 'dark', 'tradedesk.desk.alertSounded': '[]', 'tradedesk.desk.drawingClipboard': 'x', [APPLIED_KEY]: 'id', other: '1' });
  assert.deepEqual(collect(s), { [LAYOUT]: '{"d":1}', 'tradedesk.desk.theme': 'dark' });
  assert.throws(() => checkKeys({ other: 'x' }), /only tradedesk/);
  assert.throws(() => checkKeys({ 'tradedesk.x': 'y'.repeat(8 * 1024 * 1024 + 1) }), /too large/);
});

test('mirror → backup → restore → a window applies the restored layout (drawings) once; a stale window is refused', async () => {
  const base = await mkdtemp(join(tmpdir(), 'td-bstate-'));
  try {
    const rtA = join(base, 'A'), rtB = join(base, 'B'), target = join(base, 'T'); await mkdir(target);
    // Window on desk A mirrors a layout holding one chart drawing.
    const layoutA = JSON.stringify({ charts: [{ drawings: [{ type: 'hline', price: 5000 }] }] });
    const winA = new MemStore({ [LAYOUT]: layoutA, 'tradedesk.desk.theme': 'Deep Dark' });
    const bsA = new BrowserState(rtA); await bsA.load();
    const timers = []; const m = startMirror(winA, hub(bsA), () => assert.fail('no restore on A'), { setTimer: (f) => { timers.push(f); return 1; } });
    await m.push(); // (the first push started by startMirror may still be running: push again, it is the same keys)
    await new Promise(r => setTimeout(r, 20));
    assert.deepEqual((await bsA.get()).keys, { [LAYOUT]: layoutA, 'tradedesk.desk.theme': 'Deep Dark' });
    const b = await backup(rtA, target);
    assert.ok(b.manifest.files.some(f => f.path === 'desk/browser-state.json'));
    // Desk B's window has another layout; restore A's backup into B (desk stopped).
    const winB = new MemStore({ [LAYOUT]: '{"charts":[]}', 'tradedesk.desk.library.templates': '[1]' }), stale = new MemStore({ [LAYOUT]: '{"stale":1}' });
    await restore(b.dir, rtB, { running: async () => false });
    const bsB = new BrowserState(rtB); const pending = await bsB.load();
    assert.match(pending.id, /^[0-9a-f-]{36}$/);
    // A stale window saving first is refused (it is told the restore id).
    let told = null; const ms = startMirror(stale, hub(bsB), id => { told = id; }, { setTimer: () => 1 }); await ms.push(true);
    assert.equal(told, pending.id); assert.deepEqual((await bsB.get()).keys[LAYOUT], layoutA, 'restored copy unchanged');
    // The window applies it: its own keys kept on the hub first, then replaced; marked applied; the hub's restore cleared.
    assert.equal(await applyRestore(winB, hub(bsB), pending.id), true);
    assert.equal(winB.getItem(LAYOUT), layoutA); assert.equal(winB.getItem('tradedesk.desk.library.templates'), null); assert.equal(winB.getItem(APPLIED_KEY), pending.id);
    const kept = (await readdir(join(rtB, 'desk'))).filter(n => n.startsWith('browser-state.pre-restore-'));
    assert.equal(kept.length, 1); assert.deepEqual(JSON.parse(await readFile(join(rtB, 'desk', kept[0]), 'utf8')).keys, { [LAYOUT]: '{"charts":[]}', 'tradedesk.desk.library.templates': '[1]' });
    assert.equal(bsB.pending, null); assert.ok(JSON.parse(await readFile(join(rtB, 'desk', 'browser-restore.json'), 'utf8')).appliedAt);
    // Applied once: a second hello with the same id does nothing; after a hub restart the restore is not pending.
    assert.equal(await applyRestore(winB, hub(bsB), pending.id), false);
    assert.equal(await new BrowserState(rtB).load(), null);
  } finally { await rm(base, { recursive: true, force: true }); }
});

// Residuals platform 2 — workspace part (batch feat/residuals-platform2; rules: docs/WORKSPACE.md#monitors, #hidden-panels,
// #diagnostics, #compact). Runs the actual desk modules on the minimal in-process DOM (tests/helpers/fake-dom.mjs) and the real
// server observability module. Expected values are worked by hand in the comments. No browser, Dockview, Windows monitors or
// running desk: those need the desk check (handoff report).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { installFakeDom, fakeWindow } from './helpers/fake-dom.mjs';

const { doc, win } = installFakeDom();
win.performance = globalThis.performance;
doc.addEventListener ??= () => {}; doc.removeEventListener ??= () => {};

const M = await import('../src/desk/workspace-monitors.ts');
const { PopoutPlacement } = await import('../src/desk/popout-placement.ts');
const HR = await import('../src/desk/hidden-release.ts');
const { setHidden } = await import('../src/desk/frame.ts');
const { Stores } = await import('../src/desk/store.ts');
const { DeskContext } = await import('../src/desk/context.ts');
const { marketBinding } = await import('../src/desk/panels/market-panel.ts');
const { Tape } = await import('../src/core/tape.mjs');
const OBS = await import('../server/desk/observability.mjs');
const { serverRows, diagnosticsRows } = await import('../src/desk/panels/misc-panels.ts');

// ---- 1. Monitor recovery: clampToScreens (docs/WORKSPACE.md#monitors) -----------------------------------------------------
// Work area A = 0,0 1920×1040 (the right monitor); the left monitor B (−1920,0) was disconnected, so only A is listed.
const A = { left: 0, top: 0, width: 1920, height: 1040 };
test('monitor recovery: the five hand-worked windows of the rule', () => {
  const pick = r => ({ left: r.left, top: r.top, width: r.width, height: r.height, changed: r.changed, reason: r.reason });
  // −1294,100 800×600: right edge −494 < 0, no overlap → nearest A; title bar not on A → clamp left to [0, 1920−800=1120] → 0.
  assert.deepEqual(pick(M.clampToScreens({ left: -1294, top: 100, width: 800, height: 600 }, [A])), { left: 0, top: 100, width: 800, height: 600, changed: true, reason: 'off-screen' });
  // 100,50 2500×1200 on A: shrunk to 1920×1040, then left ∈ [0, 0], top ∈ [0, 0] → 0,0.
  assert.deepEqual(pick(M.clampToScreens({ left: 100, top: 50, width: 2500, height: 1200 }, [A])), { left: 0, top: 0, width: 1920, height: 1040, changed: true, reason: 'oversize' });
  // 1700,200 800×600: title strip on A is 1920 − 1700 = 220 px ≥ 100, top 200 ≤ 1040 − 40 → kept.
  assert.deepEqual(pick(M.clampToScreens({ left: 1700, top: 200, width: 800, height: 600 }, [A])), { left: 1700, top: 200, width: 800, height: 600, changed: false, reason: 'kept' });
  // 1860,200: only 60 px of the title bar on A → moved to left 1120 (1920 − 800).
  assert.deepEqual(pick(M.clampToScreens({ left: 1860, top: 200, width: 800, height: 600 }, [A])), { left: 1120, top: 200, width: 800, height: 600, changed: true, reason: 'title bar unreachable' });
  // 100,−30: the title bar is above A's top → top clamped to 0.
  assert.deepEqual(pick(M.clampToScreens({ left: 100, top: -30, width: 800, height: 600 }, [A])), { left: 100, top: 0, width: 800, height: 600, changed: true, reason: 'title bar unreachable' });
  // With B still connected the first window is reachable there: kept.
  assert.equal(M.clampToScreens({ left: -1294, top: 100, width: 800, height: 600 }, [A, { left: -1920, top: 0, width: 1920, height: 1040 }]).changed, false);
  assert.equal(M.clampToScreens({ left: -5000, top: 0, width: 10, height: 10 }, []).reason, 'no screens');
});

test('monitor recovery: a restored pop-out is moved onto its own screen without the permission; the layout keeps the original position', async () => {
  const moves = [];
  const w = { closed: false, screenX: -1294, screenY: 100, outerWidth: 800, outerHeight: 600, screen: { availLeft: 0, availTop: 0, availWidth: 1920, availHeight: 1040 },
    moveTo(x, y) { moves.push(['move', x, y]); this.screenX = x; this.screenY = y; }, resizeTo(x, y) { moves.push(['size', x, y]); this.outerWidth = x; this.outerHeight = y; } };
  const r = await M.recoverWindow(w, ['p-dom-1'], async () => null); // no permission: the window's own screen
  assert.deepEqual(moves, [['move', 0, 100]]);
  assert.deepEqual(r.to, { left: 0, top: 100, width: 800, height: 600 }); assert.equal(r.reason, 'off-screen');
  // The placement intent keeps the saved position −1294,100: noteRecovery marks our move as not the user's.
  const env = { windowOf: () => w, permission: async () => 'denied', screens: async () => null, sleep: async () => {}, schedule: () => 0, cancel: () => {}, notify: () => {}, log: () => {} };
  const pl = new PopoutPlacement(env);
  const layout = () => ({ popoutGroups: [{ position: { left: -1294, top: 100, width: 784, height: 561 }, data: { views: ['p-dom-1'] } }] });
  pl.restore(layout());
  w.screenX = 0; w.screenY = 100; // where recovery put it
  pl.noteRecovery(['p-dom-1'], { left: 0, top: 100 });
  await pl.check(false);
  assert.equal(pl.intents[0].state, 'unresolved'); assert.equal(pl.intents[0].reason, 'permission');
  assert.equal(pl.preserve(layout()).popoutGroups[0].position.left, -1294, 'original position still saved');
  // A check that ran before the recovery found the window at −1294 (confirmed: the browser reported the saved position); after
  // our move the intent is open again ("monitor not connected"), so the saved layout still holds −1294, not 0.
  const at = { x: -1294 }, w2 = { get screenX() { return at.x; }, screenY: 100, closed: false };
  const pl2 = new PopoutPlacement({ ...env, windowOf: () => w2 }); pl2.restore(layout()); await pl2.check(false);
  assert.equal(pl2.intents[0].state, 'confirmed');
  at.x = 0; pl2.noteRecovery(['p-dom-1'], { left: 0, top: 100 });
  assert.equal(pl2.intents[0].reason, 'monitor not connected');
  assert.equal(pl2.preserve(layout()).popoutGroups[0].position.left, -1294, 'intent kept after the recovery move');
  // A window already reachable is left alone.
  assert.equal(await M.recoverWindow({ ...w, screenX: 1700, screenY: 200, moveTo() { throw Error('not expected'); } }, ['x'], async () => null), null);
});

test('DPI change: a resolution media change calls back with the new ratio and re-arms for it', () => {
  const queries = [];
  const w = { devicePixelRatio: 1, matchMedia(q) { const mq = { q, l: null, addEventListener: (_, fn) => { mq.l = fn; }, removeEventListener() { mq.l = null; } }; queries.push(mq); return mq; } };
  const seen = [];
  const stop = M.watchPixelRatio(w, d => seen.push(d));
  assert.equal(queries[0].q, '(resolution: 1dppx)');
  w.devicePixelRatio = 1.5; queries[0].l(); // moved to a 150 % monitor
  assert.deepEqual(seen, [1.5]); assert.equal(queries[1].q, '(resolution: 1.5dppx)');
  w.devicePixelRatio = 1.25; queries[1].l();
  assert.deepEqual(seen, [1.5, 1.25]);
  stop(); assert.equal(queries[2].l, null);
});

test('compact sizing: class on the document, saved in this browser, read back', () => {
  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(M.compactSaved(storage), false);
  M.applyDensity(doc, true, storage);
  assert.equal(doc.documentElement.classList.contains('compact'), true); assert.equal(store.get(M.DENSITY_KEY), 'compact');
  assert.equal(M.compactSaved(storage), true);
  M.applyDensity(doc, false, storage); assert.equal(doc.documentElement.classList.contains('compact'), false); assert.equal(M.compactSaved(storage), false);
});

// ---- 2. Hidden panels release their server subscriptions (docs/WORKSPACE.md#hidden-panels) ---------------------------------
function fakeConn() {
  const handlers = new Set(), log = [];
  return { log, state: 'open', on: fn => { handlers.add(fn); return () => handlers.delete(fn); }, onState: fn => { return () => {}; },
    request: (op, args) => { log.push(op + ' ' + (args?.id ?? '')); return Promise.resolve({ ok: true }); },
    send: v => { log.push(v.op + ' ' + v.id); return true; }, emit: m => { for (const fn of handlers) fn(m); } };
}
function snapshotMsg(id, trades) {
  const t = new Tape(16); for (const [time, tick, size, side] of trades) t.push(time, tick, size, side);
  return { t: 'snapshot', id, inst: { symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, source: 'sim', tapeLength: t.length, tape: t.encode(),
    book: { bids: [[20000, 5, 1]], asks: [[20001, 4, 1]], state: 'ok' }, bbo: {}, stats: {}, mbo: { levels: [], state: 'none' },
    heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 1000, fineEnd: 0, coarseEnd: 0 }, history: [], sessionStart: 0 };
}
function panelHost(d = doc) { const host = d.createElement('div'), header = d.createElement('div'); host.append(header); d.body.append(host); return { host, header }; }

test('hidden panel: after 30 s hidden its watch is released (unwatch only when it was the last); shown again it re-watches and the snapshot rebuilds the same store', async () => {
  const conn = fakeConn(), stores = new Stores(conn), ctx = new DeskContext(conn, stores);
  const id = 'sim|CME:ESZ6', a = panelHost(), b = panelHost();
  const seenA = [], bindA = marketBinding(ctx, { marketId: id, link: 'none' }, doc, a.header, s => seenA.push(s), () => {}, 'DOM');
  const bindB = marketBinding(ctx, { marketId: id, link: 'none' }, doc, b.header, () => {}, () => {}, 'Time & Sales');
  assert.deepEqual(conn.log, ['watch ' + id]); // one server watch for two panels
  conn.emit(snapshotMsg(id, [[1e6, 20000, 2, 1]]));
  const store = seenA[0]; assert.equal(store.tape.length, 1); const resets0 = store.resets;
  // A hidden (background tab). t = 0 … 29.999 s: nothing released. 30 s: released, but B still watches → no unwatch.
  setHidden(a.host, true); HR.checkHidden(1_000); HR.checkHidden(30_999);
  assert.equal(stores.refs.get(id), 2); assert.deepEqual(HR.hiddenReleaseReport().parked, 0);
  HR.checkHidden(31_000);
  assert.equal(stores.refs.get(id), 1); assert.deepEqual(conn.log, ['watch ' + id], 'a shown panel on the same market keeps the subscription');
  // B hidden as well: 30 s later the last reference goes → exactly one unwatch.
  setHidden(b.host, true); HR.checkHidden(40_000); HR.checkHidden(70_000); HR.checkHidden(80_000);
  assert.deepEqual(conn.log, ['watch ' + id, 'unwatch ' + id]); assert.equal(stores.refs.has(id), false);
  assert.equal(HR.hiddenReleaseReport().parked, 2);
  // A shown: at the next check it watches again (one watch request); the server's snapshot (now 2 trades) rebuilds the store A holds.
  setHidden(a.host, false); HR.checkHidden(81_000);
  assert.deepEqual(conn.log, ['watch ' + id, 'unwatch ' + id, 'watch ' + id]);
  conn.emit(snapshotMsg(id, [[1e6, 20000, 2, 1], [2e6, 20001, 3, -1]]));
  assert.equal(seenA.length, 1, 'the panel keeps its store (no instrument change)'); assert.equal(store.tape.length, 2, 'not doubled: 2 trades, not 1 + 2');
  assert.equal(store.resets, resets0 + 1);
  bindA.dispose(); bindB.dispose();
  assert.deepEqual(conn.log.slice(-1), ['unwatch ' + id]); // B was parked: disposing A sends the last unwatch, B sends nothing
  assert.equal(stores.refs.has(id), false);
});

test('hidden panel: a minimized pop-out counts as hidden; the main window\'s own visibility does not; runtime tool panels are exempt', () => {
  const conn = fakeConn(), stores = new Stores(conn), ctx = new DeskContext(conn, stores), id = 'sim|CME:NQZ6';
  const pop = fakeWindow(); pop.doc.visibilityState = 'hidden'; // a minimized pop-out window
  const p = panelHost(pop.doc); marketBinding(ctx, { marketId: id, link: 'none' }, pop.doc, p.header, () => {}, () => {}, 'DOM');
  doc.visibilityState = 'hidden'; // the main window minimized: not counted
  const m = panelHost(); const main = marketBinding(ctx, { marketId: 'sim|CME:CLZ6', link: 'none' }, doc, m.header, () => {}, () => {}, 'DOM');
  const t = panelHost(); setHidden(t.host, true);
  marketBinding(ctx, { marketId: 'sim|CME:GCZ6', link: 'none' }, doc, t.header, () => {}, () => {}, 'Tool');
  HR.checkHidden(100_000); HR.checkHidden(131_000);
  assert.ok(conn.log.includes('unwatch ' + id), 'pop-out panel released');
  assert.ok(!conn.log.includes('unwatch sim|CME:CLZ6'), 'main-window panel kept');
  assert.ok(!conn.log.includes('unwatch sim|CME:GCZ6'), 'tool panel exempt');
  doc.visibilityState = 'visible'; main.dispose();
});

test('hidden panel: a GEX watch held through holdWhileShown is released (gex-unwatch) and taken again', () => {
  const conn = fakeConn(), stores = new Stores(conn), id = 'schwab|US:QQQ', p = panelHost();
  const hold = HR.holdWhileShown(p.host, () => stores.watchGex(id, 'auto'), { label: 'Gamma ' + id });
  assert.ok(conn.log.includes('gex-watch ' + id));
  setHidden(p.host, true); HR.checkHidden(200_000); HR.checkHidden(230_000);
  assert.ok(conn.log.includes('gex-unwatch ' + id)); assert.equal(hold.held, false);
  setHidden(p.host, false); HR.checkHidden(230_500);
  assert.equal(conn.log.filter(x => x === 'gex-watch ' + id).length, 2); assert.equal(hold.held, true);
  hold.dispose();
});

// ---- 3. Server observability (docs/WORKSPACE.md#diagnostics) ----------------------------------------------------------------
test('observability: secrets in log lines are redacted', () => {
  assert.equal(OBS.redact('[schwab] refresh_token=abc.def-123 saved'), '[schwab] refresh_token=[redacted] saved');
  assert.equal(OBS.redact('{"access_token":"eyJhbGciOi","expires_in":1800}'), '{"access_token":"[redacted]","expires_in":1800}');
  assert.equal(OBS.redact('Authorization: Bearer abc.def'), 'Authorization: Bearer [redacted]');
  assert.equal(OBS.redact('login password: hunter2, user kevin'), 'login password: [redacted], user kevin');
  assert.equal(OBS.redact('key ' + 'a'.repeat(40) + ' end'), 'key [redacted] end');
  assert.equal(OBS.redact('[desk] event loop stalled 2,370 ms (running: replay-3 seek) heap 1,104 MB'), '[desk] event loop stalled 2,370 ms (running: replay-3 seek) heap 1,104 MB');
});

test('observability report: last lines of server.log (bounded, redacted), memory against budgets, stalls and sources', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'td-obs-'));
  const lines = Array.from({ length: 250 }, (_, i) => 'line ' + (i + 1) + (i === 249 ? ' token=SECRET' : ''));
  await writeFile(join(dir, 'server.log'), lines.join('\r\n') + '\r\n');
  const desk = { stallWatch: { thresholdMs: 2000, timer: 1, stalls: [{ ms: 2370, running: ['replay-3 seek'] }] }, sourceStatus: { rithmic: { state: 'connected', reason: '', detail: 'password=x' }, schwab: { state: 'error', reason: 'login-needed' } },
    recorder: { enabled: true, lines: 10, failures: 0, recovered: [] }, markets: new Map([['a', 1]]), clients: new Set([1, 2]) };
  const o = await OBS.observability({ desk, deskDir: dir, memory: () => ({ heapUsed: 1.9 * 2 ** 30, heapTotal: 2.1 * 2 ** 30, rss: 3.2 * 2 ** 30, external: 0 }), heapLimit: () => 4 * 2 ** 30, now: () => Date.UTC(2026, 9, 22) });
  // 250 lines, the last 200 → "line 51" … "line 250"; the token redacted; CRLF handled.
  assert.equal(o.logs.server.lines.length, 200); assert.equal(o.logs.server.lines[0], 'line 51'); assert.equal(o.logs.server.lines[199], 'line 250 token=[redacted]');
  assert.equal(o.logs.errors.state, 'not written yet');
  // 1.9 GiB = 1.9 × 1073741824 = 2,040,109,465.6 B ≤ 2.0 GB budget? The hub budget is 2 GB = 2,000,000,000 B (replay-budgets) → over.
  assert.equal(o.memory.heapOver, o.memory.heapUsed > o.memory.heapBudget); assert.equal(o.memory.rssOver, true); assert.equal(o.memory.postGc, false);
  assert.deepEqual(o.stalls.last, [{ ms: 2370, running: ['replay-3 seek'] }]);
  assert.equal(o.sources.rithmic.detail, 'password=[redacted]'); assert.equal(o.markets, 1); assert.equal(o.clients, 2); assert.equal(o.readOnly, true);
  // Bounded read: a 400 KB log is read from its end only (256 KB) and its first (partial) line dropped.
  await mkdir(join(dir, 'big'), { recursive: true });
  await writeFile(join(dir, 'big', 'server.log'), ('x'.repeat(99) + '\n').repeat(4000));
  const t = await OBS.tail(join(dir, 'big', 'server.log'), 5000);
  assert.equal(t.lines.length, Math.floor(OBS.MAX_READ_BYTES / 100)); assert.equal(t.truncated, true);
});

test('Diagnostics rows: server section from the observability report, hidden-release and monitor recoveries', () => {
  const rows = serverRows({ process: { pid: 42, uptimeS: 3600, node: 'v22' }, memory: { heapUsed: 512 * 2 ** 20, heapTotal: 600 * 2 ** 20, heapLimit: 4096 * 2 ** 20, rss: 900 * 2 ** 20, heapBudget: 2e9, rssBudget: 3e9, heapOver: false, rssOver: false, pressure: false, postGc: false },
    eventLoop: { p50: 10.2, p99: 48, max: 1270 }, stalls: { running: true, thresholdMs: 2000, last: [{ ms: 2370, running: ['replay-3 seek'] }] },
    sources: { rithmic: { state: 'connected' } }, recorder: { enabled: true, lines: 5, failures: 0, recovered: 1 }, logs: { server: { state: 'read', lines: ['a', 'b'], truncated: false }, errors: { state: 'not written yet', lines: [] } } });
  const by = l => rows.find(r => r.label === l);
  assert.equal(by('Hub heap').value, '512 MB used of 600 MB (V8 limit 4,096 MB; budget 1,907 MB) · not post-GC'); assert.equal(by('Hub heap').level, 'ok');
  assert.equal(by('Event-loop delay').level, 'bad'); // max 1,270 ms > 1 s
  assert.equal(by('Stall').value, '2,370 ms (running: replay-3 seek)');
  assert.equal(by('server.log').value, '2 last line(s)'); assert.equal(by('server.err.log').value, 'not written yet');
  assert.equal(serverRows(null, 'HTTP 404')[0].value, 'not available (HTTP 404)');
  const d = diagnosticsRows({ connection: 'open', sources: {}, workspace: {}, panels: [], hiddenRelease: { holds: 6, parked: 2, releases: 3, reacquires: 1, graceMs: 30000 },
    monitors: { recoveries: [{ panels: ['p1'], reason: 'off-screen', from: { left: -1294, top: 100, width: 800, height: 600 }, to: { left: 0, top: 100, width: 800, height: 600 } }], dpiChanges: 1, lastDpr: 1.5 } });
  assert.equal(d.find(r => r.label === 'Hidden-panel release').value, '6 watch(es) by panels · 2 released while hidden (> 30 s) · 3 releases, 1 re-watches so far');
  assert.equal(d.find(r => r.label === 'Monitor recovery p1').value, 'off-screen: -1294,100 800×600 → 0,100 800×600');
  assert.match(d.find(r => r.label === 'Pixel-ratio changes').value, /^1 \(last 1.5×\)/);
});

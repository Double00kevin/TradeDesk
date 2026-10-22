// Workspace step 10c (fix/workspace-step10c; rules: docs/WORKSPACE.md). Runs the actual desk modules — workspace file,
// panel host, frame loop, pop-out placement, Replay panel, chart + Inspector panels, runtime tool panel (with the real
// session-summary tool) and the diagnostics rows — on the minimal in-process DOM (tests/helpers/fake-dom.mjs). Expected values
// are worked by hand in the comments. No browser, Dockview or Windows: those parts need the desk check (handoff report).
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';

const { doc, win } = installFakeDom();
win.performance = globalThis.performance; // one clock for frame loops and the panel host (the browser's main-window performance.now)
doc.addEventListener ??= () => {}; doc.removeEventListener ??= () => {};
const settle = () => new Promise(r => setTimeout(r, 0));
const wait = ms => new Promise(r => setTimeout(r, ms));
const us = iso => Date.parse(iso) * 1000;

const WF = await import('../src/desk/workspace-file.ts');
const { PanelHost, accessibleSource } = await import('../src/desk/panel-host.ts');
const { frameLoop, setHidden, frameLoops } = await import('../src/desk/frame.ts');
const { PopoutPlacement } = await import('../src/desk/popout-placement.ts');

// ---- 1. Workspace file versions and non-destructive migration (docs/WORKSPACE.md#file) ------------------------------------
// A version-2 file as the desk wrote it before this batch: Dockview layout + settings by panel id. It holds a chart, a panel of
// a type this desk does not have ("heatmap3d"), a DOM whose settings were never saved, and settings of a panel since removed.
const V2 = () => ({ version: 2, name: 'Morning', layout: { grid: { root: { type: 'branch', data: [] }, width: 1200, height: 800, orientation: 'HORIZONTAL' },
  panels: {
    'p-chart-a-0': { id: 'p-chart-a-0', contentComponent: 'chart', params: { kind: 'chart', state: { marketId: 'sim|CME:ESZ6' } }, title: 'ESZ6 · Chart' },
    'p-heatmap3d-b-1': { id: 'p-heatmap3d-b-1', contentComponent: 'heatmap3d', params: { kind: 'heatmap3d', state: { depth: 40 } }, title: '3D' },
    'p-dom-c-2': { id: 'p-dom-c-2', contentComponent: 'dom', params: { kind: 'dom', state: { marketId: 'sim|CME:ESZ6', link: 'green' } }, title: 'DOM' },
  } },
  states: { 'p-chart-a-0': { marketId: 'rithmic|CME:ESZ6', link: 'green', config: { spec: { kind: 'time', seconds: 300 } } }, 'p-heatmap3d-b-1': { depth: 60, angle: 30 }, 'p-gone-d-3': { marketId: 'x' } } });
const KNOWN = ['chart', 'dom', 'tape'];

test('workspace file: a version-2 file is read into version 3 without changing it; unknown types, missing and orphan settings are kept or noted', () => {
  const raw = V2(), copy = JSON.parse(JSON.stringify(raw));
  const r = WF.readWorkspace(raw, KNOWN, '2026-10-21T12:00:00.000Z');
  assert.equal(r.ok, true);
  assert.deepEqual(raw, copy, 'the input is not changed');
  assert.equal(r.from, 2); assert.equal(r.migrated, true);
  assert.equal(r.file.format, 'tradedesk.desk-workspace'); assert.equal(r.file.version, 3); assert.equal(r.file.name, 'Morning');
  assert.deepEqual(r.file.migratedFrom, { version: 2, at: '2026-10-21T12:00:00.000Z' });
  assert.deepEqual(r.file.kinds, { 'p-chart-a-0': 'chart', 'p-heatmap3d-b-1': 'heatmap3d', 'p-dom-c-2': 'dom' });
  assert.deepEqual(r.unknownKinds, ['heatmap3d']);
  // Saved settings win over the creation params; the DOM had none saved, so its creation settings are used.
  assert.deepEqual(r.file.states, { 'p-chart-a-0': raw.states['p-chart-a-0'], 'p-heatmap3d-b-1': { depth: 60, angle: 30 }, 'p-dom-c-2': { marketId: 'sim|CME:ESZ6', link: 'green' } });
  assert.ok(!('p-gone-d-3' in r.file.states), 'settings of a removed panel are not in the working copy');
  assert.equal(r.notes.length, 4); // upgraded · DOM without settings · 1 orphan · unknown type
  assert.match(r.notes[0], /version 2; upgraded to version 3 in memory, the original is kept/);
  assert.ok(r.notes.some(n => /1 saved panel setting\(s\) without a panel .*p-gone-d-3/.test(n)));
  assert.ok(r.notes.some(n => /"heatmap3d" is not available/.test(n)));
  // A version-3 file keeps version 2's meaning of layout / states / name (an earlier desk reads it), and reads back unmigrated.
  const v3 = WF.workspaceFile(r.file.name, r.file.layout, r.file.states, r.file.kinds, r.file.migratedFrom, '2026-10-21T12:05:00.000Z');
  assert.deepEqual(Object.keys(v3.layout.panels), Object.keys(raw.layout.panels)); assert.deepEqual(v3.states, r.file.states);
  const back = WF.readWorkspace(JSON.parse(JSON.stringify(v3)), KNOWN);
  assert.equal(back.ok, true); assert.equal(back.migrated, false); assert.equal(back.file.savedAt, '2026-10-21T12:05:00.000Z');
  assert.deepEqual(back.file.migratedFrom, { version: 2, at: '2026-10-21T12:00:00.000Z' }, 'the migration record is carried');
  // An unversioned file with a layout is read as version 2.
  const { version: _v, ...unversioned } = V2();
  const u = WF.readWorkspace(unversioned, KNOWN, 'T'); assert.equal(u.ok, true); assert.equal(u.from, null); assert.deepEqual(u.file.migratedFrom, { version: null, at: 'T' });
});

test('workspace file: refused, never repaired — newer desk, proof workspace, other format, no layout, not an object', () => {
  const cases = [[{ ...V2(), version: 4 }, /newer desk \(version 4; this desk reads up to 3\); left unchanged/], [{ version: 1, dataset: 'x', tools: [] }, /proof workspace/],
    [{ ...V2(), format: 'other' }, /another file format/], [{ version: 2, name: 'x' }, /no layout/], ['text', /no object/], [null, /no object/], [{ ...V2(), version: '2' }, /unreadable version/]];
  for (const [raw, why] of cases) { const r = WF.readWorkspace(raw, KNOWN); assert.equal(r.ok, false); assert.match(r.reason, why); }
});

test('workspace file: originals are kept once per key, at most 20 (oldest dropped); the desk name for a named original fits 48 characters', () => {
  const store = new Map(), storage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
  assert.equal(WF.keepOriginal(storage, 'named:Morning', V2(), 'a'), true);
  assert.equal(WF.keepOriginal(storage, 'named:Morning', { version: 2, layout: { grid: {} } }, 'b'), false, 'the first original of a key is never replaced');
  assert.deepEqual(WF.originals(storage)[0].data, V2()); assert.equal(WF.originals(storage)[0].version, 2);
  for (let i = 0; i < 20; i++) WF.keepOriginal(storage, 'named:w' + i, { version: 2 }, 't' + i);
  const kept = WF.originals(storage);
  assert.equal(kept.length, 20); assert.equal(kept[0].key, 'named:w0', 'the oldest (named:Morning) was dropped'); assert.equal(kept[19].key, 'named:w19');
  assert.equal(WF.originalName('Morning'), 'Morning.v2-original');
  const long = WF.originalName('x'.repeat(48)); assert.equal(long.length, 48); assert.ok(long.endsWith('.v2-original'));
  assert.match(long, /^[A-Za-z0-9 _.-]{1,48}$/, 'a valid desk workspace name');
});

// ---- 2. Pop-out size: no progressive shrink within the tolerance ------------------------------------------------------------
// A browser that opens the window as asked but whose content box comes out 2 px smaller in each direction (fractional display
// scaling rounds it down): the fit sees it within SIZE_TOLERANCE_PX (2) and confirms. Before: the saved layout took the measured
// size, so 864×1321 became 862×1319, 860×1317, 858×1315 — 2 px per reload. Now the requested size is saved while the intent lasts.
test('pop-out size: a content box rounded 2 px down is confirmed, and the saved size stays the requested one across reloads', async () => {
  const env = { win: null, windowOf() { return this.win; }, permission: async () => 'granted', screens: async () => null, sleep: async () => {}, schedule: () => null, cancel() {}, notify() {}, log() {} };
  const pl = new PopoutPlacement(env);
  const layoutOf = (w, h) => ({ grid: {}, panels: {}, popoutGroups: [{ data: { id: 'g1', views: ['p1'], activeView: 'p1' }, gridReferenceGroup: 'g', position: { left: 1139, top: 0, width: w, height: h }, url: '/desk-popout.html' }] });
  let saved = layoutOf(864, 1321); const seen = [];
  for (let i = 0; i < 4; i++) {
    pl.restore(saved);
    const [w, h] = [saved.popoutGroups[0].position.width, saved.popoutGroups[0].position.height];
    const w0 = { closed: false, innerWidth: w - 2, innerHeight: h - 2, screenX: 1139, screenY: 0, moveTo() {}, resizeBy() { throw Error('not expected'); } };
    env.win = w0;
    const r = await pl.fitSize(['p1'], w0); await pl.check(false);
    assert.equal(r.ok, true); assert.equal(r.resized, false);
    saved = pl.preserve(layoutOf(w0.innerWidth, w0.innerHeight)); // Dockview reports the content box it measures
    seen.push([saved.popoutGroups[0].position.width, saved.popoutGroups[0].position.height]);
  }
  assert.deepEqual(seen, [[864, 1321], [864, 1321], [864, 1321], [864, 1321]]);
  // A real user resize (more than 2 px) is still the user's: 900×1000 is saved as reported.
  pl.sizeChanged(['p1'], 900, 1000); env.win.innerWidth = 900; env.win.innerHeight = 1000;
  const after = pl.preserve(layoutOf(900, 1000)); assert.deepEqual([after.popoutGroups[0].position.width, after.popoutGroups[0].position.height], [900, 1000]);
});

// ---- 3. Panel host: placeholders, failure and stall recovery, accessible identity -------------------------------------------
function hostEl() { const el = doc.createElement('div'); el.clientWidth = 400; el.clientHeight = 300; doc.body.append(el); return el; }

test('panel host: an unknown type is a placeholder that saves exactly its settings; a failing panel retries; names carry the source', () => {
  const st = { depth: 60, angle: 30 };
  const unknown = new PanelHost({ id: 'p-heatmap3d-b-1', kind: 'heatmap3d', element: hostEl(), ctx: {}, state: st, factory: undefined, label: 'heatmap3d', setTitle: () => {} });
  unknown.mount();
  assert.equal(unknown.placeholder.reason, 'unknown-kind'); assert.equal(unknown.panel, null);
  assert.equal(unknown.state(), st, 'the same settings object, unchanged'); assert.deepEqual(st, { depth: 60, angle: 30 });
  assert.match(unknown.element.textContent, /"heatmap3d" is not available in this desk/);
  assert.equal(unknown.element.getAttribute('role'), 'region'); assert.equal(unknown.element.getAttribute('aria-label'), 'Unavailable: heatmap3d');
  assert.equal(unknown.health().status, 'placeholder');

  let calls = 0; const titles = [];
  const factory = (ctx, state, d, title) => { calls++; if (calls === 1) throw Error('store missing'); title('ESZ6 · DOM'); return { element: d.createElement('div'), kind: 'dom', state: () => ({ ...state, center: 1 }), dispose() {} }; };
  const failing = new PanelHost({ id: 'p-dom-c-2', kind: 'dom', element: hostEl(), ctx: {}, state: { marketId: 'sim|CME:ESZ6' }, factory, label: 'DOM', setTitle: t => titles.push(t) });
  failing.mount();
  assert.equal(failing.placeholder.reason, 'failed'); assert.equal(failing.failures, 1);
  assert.match(failing.element.textContent, /failed to start: store missing/); assert.deepEqual(failing.state(), { marketId: 'sim|CME:ESZ6' });
  failing.element.querySelector('.panel-retry').click();
  assert.equal(calls, 2); assert.ok(failing.panel); assert.equal(failing.placeholder, null); assert.equal(failing.rebuilds, 1);
  assert.deepEqual(titles, ['DOM (failed)', 'ESZ6 · DOM']);
  failing.setSource(accessibleSource('sim|CME:ESZ6', { ready: false }));
  assert.equal(failing.element.getAttribute('aria-label'), 'ESZ6 · DOM — CME:ESZ6, simulated data, waiting for data');
  failing.setSource(accessibleSource('sim|CME:ESZ6', { ready: true }));
  assert.equal(failing.element.querySelector('.panel-live').textContent, 'ESZ6 · DOM: CME:ESZ6, simulated data, data ready', 'a change is announced');
  assert.deepEqual(failing.events.map(e => e.what), ['failed', 'retry', 'created']);
});

test('accessible source identity: ready / waiting / failed / none, by source', () => {
  assert.equal(accessibleSource('rithmic|CME:NQZ6', { ready: true, subscription: { state: 'subscribed', reason: '' } }), 'CME:NQZ6, live Rithmic, data ready');
  assert.equal(accessibleSource('rithmic|CME:6CZ6', { ready: false, subscription: { state: 'refused', reason: 'not entitled' } }), 'CME:6CZ6, live Rithmic, failed: not entitled');
  assert.equal(accessibleSource('replay-3|CME:ESZ6', null), 'CME:ESZ6, replay replay-3, waiting for data');
  assert.equal(accessibleSource('schwab|NASDAQ:QQQ', { ready: false, subscription: { state: 'waiting', reason: 'market closed' } }), 'NASDAQ:QQQ, live Schwab, waiting for data (market closed)');
  assert.equal(accessibleSource(null, null), 'no instrument selected');
});

// The Oct 12 6C DOM, modelled: a DOM-like panel draws through frameLoop; it is popped out (its element in the child window's
// document), the child closes with the panel's only frame pending there, and it is returned. On the minimal DOM the window
// watchdog never runs (its setInterval is inert), which is the failure the watchdog alone cannot be relied on for: no frame is
// pending anywhere and the canvas keeps its old size. The host finds it shown but not drawing and rebuilds it in place.
test('panel host: a panel returned from a closed pop-out that no longer draws is found stalled and rebuilt in place; it draws again', async () => {
  const draws = []; let built = 0;
  const factory = (ctx, state, d) => {
    const n = ++built, root = d.createElement('div'), canvas = d.createElement('canvas'); root.append(canvas);
    const stop = frameLoop(root, () => { draws.push(n); canvas.width = root.parentNode?.clientWidth || 0; });
    return { element: root, kind: 'dom', state: () => ({ ...state }), dispose: stop };
  };
  const el = hostEl();
  const host = new PanelHost({ id: 'p-dom-6c', kind: 'dom', element: el, ctx: {}, state: { marketId: 'rithmic|CME:6CZ6', link: 'blue' }, factory, label: 'DOM', setTitle: () => {} });
  host.mount(); win.runFrames(); assert.deepEqual(draws, [1]);
  assert.equal(host.health(200).status, 'ok');
  // Popped out: the element now lives in a child window's document; its next frame is requested there.
  const child = { closed: false, frames: new Map(), next: 1, requestAnimationFrame(fn) { const i = this.next++; this.frames.set(i, fn); return i; }, cancelAnimationFrame(i) { this.frames.delete(i); } };
  const childDoc = { defaultView: child }, home = el.ownerDocument;
  const setDoc = (node, d) => { node.ownerDocument = d; for (const c of node.children || []) setDoc(c, d); };
  setDoc(el, childDoc); win.runFrames(); assert.deepEqual(draws, [1, 1]); // the frame pending in main runs once, the next goes to the child
  assert.equal(child.frames.size, 1);
  // Returned while the child closes with that frame pending: nothing is pending in main.
  setDoc(el, home); child.closed = true; child.frames.clear(); el.clientWidth = 520;
  win.runFrames(); win.runFrames(); assert.deepEqual(draws, [1, 1], 'not drawing: blank at its old size');
  assert.equal(host.element.querySelector('canvas').width, 400, 'the canvas keeps the pop-out era size');
  await wait(30);
  const h = host.health(20); assert.equal(h.status, 'stalled'); assert.ok(h.lastRunAgoMs >= 20);
  host.rebuild('not drawing (after moving it)');
  assert.equal(host.rebuilds, 1); assert.equal(built, 2);
  win.runFrames(); assert.deepEqual(draws, [1, 1, 2], 'the rebuilt panel draws in the main window');
  assert.equal(host.element.querySelector('canvas').width, 520, 'at the returned size');
  assert.equal(host.health(20).status, 'ok');
  assert.deepEqual(host.state(), { marketId: 'rithmic|CME:6CZ6', link: 'blue' }, 'same settings and link group');
  assert.equal(el.getAttribute('data-panel-id'), 'p-dom-6c', 'same identity');
  host.dispose(); assert.equal(frameLoops(el).length, 0, 'no loop left behind');
});

// Measured in Chromium on the desk build (container, October 22): every canvas of a panel returned from a pop-out window that was
// closed reports isContextLost() and stays blank (pixels 0,0,0,0) whatever the panel draws; resizing it does not revive it. On
// the minimal DOM the browser's lost context is stood in by a context that says so.
test('panel host: a canvas whose context the browser lost makes the panel stalled (also hidden); the rebuilt panel has new canvases', () => {
  let built = 0; const canvases = [];
  const factory = (ctx, state, d) => { built++; const root = d.createElement('div'), c = d.createElement('canvas'); root.append(c); canvases.push(c); return { element: root, kind: 'tape', state: () => state, dispose() {} }; };
  const el = hostEl(), host = new PanelHost({ id: 'p-tape-1', kind: 'tape', element: el, ctx: {}, state: { marketId: 'sim|CME:ESZ6' }, factory, label: 'Time & Sales', setTitle: () => {} });
  host.mount();
  assert.deepEqual(host.health(), { status: 'static', loops: 0, lastRunAgoMs: null, lostCanvases: 0 });
  canvases[0]._ctx = { isContextLost: () => true };
  setHidden(el, true);
  assert.deepEqual(host.health(), { status: 'stalled', loops: 0, lastRunAgoMs: null, lostCanvases: 1 });
  host.rebuild('1 canvas(es) lost by the browser');
  assert.equal(built, 2); assert.notEqual(el.querySelector('canvas'), canvases[0], 'a new canvas');
  assert.equal(host.health().lostCanvases, 0); setHidden(el, false);
});

// ---- 4. Hidden-panel policy (docs/WORKSPACE.md#hidden-panels) ---------------------------------------------------------------
function loopWindow() {
  const w = { queue: new Map(), next: 1, intervals: [], closed: false };
  w.requestAnimationFrame = fn => { const i = w.next++; w.queue.set(i, fn); return i; };
  w.cancelAnimationFrame = i => w.queue.delete(i);
  w.setInterval = fn => { w.intervals.push(fn); return w.intervals.length; }; w.clearInterval = i => { w.intervals[i - 1] = null; };
  w.frame = () => { const q = [...w.queue.values()]; w.queue.clear(); for (const f of q) f(); };
  w.check = () => { for (const f of w.intervals) f?.(); };
  return w;
}
test('hidden panels do no frame work: the loop parks (no callback, no new frame) and resumes at the next check once shown', () => {
  const w = loopWindow(), host = { parentNode: null }, el = { parentNode: host, ownerDocument: { defaultView: w } };
  let calls = 0; const stop = frameLoop(el, () => calls++, { home: w });
  w.frame(); w.frame(); assert.equal(calls, 2);
  setHidden(host, true);
  w.frame(); assert.equal(calls, 2, 'hidden: not called'); assert.equal(w.queue.size, 0, 'and no frame re-armed');
  w.frame(); w.check(); w.frame(); assert.equal(calls, 2, 'still hidden through a watchdog check');
  assert.equal(frameLoops(host)[0].parked, true);
  setHidden(host, false);
  w.frame(); assert.equal(calls, 2, 'shown: nothing until the next check (≤ 250 ms)');
  w.check(); assert.equal(w.queue.size, 1); w.frame(); w.frame(); assert.equal(calls, 4, 'drawing again every frame');
  stop();
});

// ---- 5. Replay panel: late status pickup ------------------------------------------------------------------------------------
const { createReplayPanel } = await import('../src/desk/panels/replay-panel.ts');
const { fmtReplayTime } = await import('../src/desk/replay-time.ts');
test('Replay panel: a status naming its open replay that arrives after the panel looked is picked up (late-status defect)', async () => {
  const T0 = 1791822000000000, listeners = new Set(), requests = [];
  const X = { group: 'replay-1', ids: ['replay-1|CME:ESZ6'], keys: ['CME:ESZ6'], source: 'rithmic', fromUs: T0, toUs: T0 + 3600e6, firstUs: T0, clockUs: T0 + 20e6, state: 'paused', speed: 2, replaced: [] };
  const ctx = { stores: { status: { replays: [] }, onStatus(fn) { listeners.add(fn); fn(this.status); return () => listeners.delete(fn); } },
    conn: { onState() { return () => {}; }, async request(cmd) { requests.push(cmd); if (cmd === 'replay-saved') return { saved: [] }; if (cmd === 'replay-catalog') return { catalog: [] }; if (cmd === 'replay-info') return { coverage: {} }; throw Error(cmd); } },
    setLinked() { throw Error('no broadcast expected'); }, openPanel() {} };
  const p = createReplayPanel(ctx, { group: 'replay-1' }, doc, () => {}); doc.body.append(p.element);
  await settle(); await settle(); await settle();
  assert.equal(p.element.querySelector('.replay-clock'), null, 'the first status had no replays: nothing shown yet');
  // The desk's status now names replay-1 (paused at T0 + 20 s, 2×) — later than the panel's load().
  ctx.stores.status = { replays: [X] }; for (const fn of listeners) fn(ctx.stores.status);
  await settle(); await settle();
  assert.match(p.element.querySelector('.replay-section-head').textContent, /CME:ESZ6.*replay-1/);
  assert.equal(p.element.querySelector('.replay-clock').textContent.slice(0, 23), fmtReplayTime(T0 + 20e6, 'local'));
  assert.equal(p.element.querySelector('.replay-speed').value, '2');
  assert.equal(requests.filter(r => r === 'replay-info').length, 1, 'one pick-up');
  for (const fn of listeners) fn(ctx.stores.status); await settle();
  assert.equal(requests.filter(r => r === 'replay-info').length, 1, 'a repeated status does not pick it up again');
  p.dispose();
});

// ---- 6. Inspector opened from a chart in a background tab --------------------------------------------------------------------
const { Tape } = await import('../src/core/tape.mjs');
const { MarketStore } = await import('../src/desk/store.ts');
const { DeskContext } = await import('../src/desk/context.ts');
const { createChartPanel } = await import('../src/desk/panels/chart-panel.ts');
const { createInspectorPanel } = await import('../src/desk/panels/inspector-panel.ts');
const ES = { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const tapeOf = trades => { const t = new Tape(4); for (const [w, price, size, side] of trades) t.push(us(w), price / 0.25, size, side, 0); return t; };
const FIVE = [['2026-10-12T14:00:00Z', 7873.00, 3, 1], ['2026-10-12T14:03:00Z', 7874.00, 1, -1], ['2026-10-12T14:55:12.107Z', 7852.00, 49, -1], ['2026-10-12T14:57:57.050Z', 7853.00, 2, 1]];
function storeOf(id, tape) { const s = new MarketStore(id); Object.assign(s, { inst: ES, sessionStart: us('2026-10-11T22:00:00Z'), tape, ready: true, version: 1 }); return s; }
function deskWith(store) {
  const stores = { stores: new Map([[store.id, store]]), status: { replays: [] }, onStatus: () => () => {}, onAlerts: () => () => {}, onGex: () => () => {}, alertRules: [], gex: new Map(), watchGex: () => () => {}, watch: () => ({ store, release() {} }) };
  return new DeskContext({ request: async () => ({ rows: [] }), onState: () => () => {} }, stores);
}
test('Inspector from a chart in a background tab starts on the newest bar (the chart never drew: its bars were unbuilt)', async () => {
  const ctx = deskWith(storeOf('sim|CME:ESZ6', tapeOf(FIVE))), opened = [];
  ctx.openPanel = (kind, state) => { const p = createInspectorPanel(ctx, state, doc, () => {}); doc.body.append(p.element); opened.push(p); };
  const panel = createChartPanel(ctx, { marketId: 'sim|CME:ESZ6', link: 'green', config: { historyDays: 0, spec: { kind: 'time', seconds: 300 } } }, doc, () => {});
  doc.body.append(panel.element);
  const area = panel.element.querySelector('.chart-area'); area.clientWidth = 0; area.clientHeight = 0; // a background tab: no size, no draw
  win.runFrames(); win.runFrames();
  panel.element.querySelector('.chart-toolbar').children[0].click();
  const item = doc.body.querySelectorAll('.menu-item').find(r => r.querySelector('.menu-label')?.textContent === 'Open an Inspector for this link group');
  item.dispatchEvent({ type: 'click', stopPropagation() {}, preventDefault() {} });
  const body = opened[0].element.querySelector('.inspector-body');
  // Newest 5 m bar: 09:55 CT (14:55Z), 49 sold at 7852.00 + 2 bought at 7853.00 = Vol 51.
  assert.equal(body.dataset.start, String(us('2026-10-12T14:55:00Z')), 'starts on the newest bar, not the hint');
  assert.match(body.innerHTML, /Vol 51 · buy 2 · sell 49/);
  opened[0].dispose(); panel.dispose();
});

// ---- 7. Runtime tools (docs/WORKSPACE.md#tools) ------------------------------------------------------------------------------
const TP = await import('../src/desk/panels/tool-panel.ts');
const summary = await import('../tools/session-summary/src/index.ts'); // the real installed tool (tool API 1)
const MANIFEST = { id: 'session-summary', title: 'Session summary', version: '1.0.0', apiVersion: 1, entry: 'bundle.js', delivery: 'latest', sha256: 'aa', settings: [{ key: 'lookback', label: 'Lookback bars', type: 'number', default: 30, min: 1, max: 240 }] };
// Minute bars by hand (ES, tick 0.25): 14:00:10 7873.00×3 buy, 14:00:40 7874.25×1 sell, 14:00:59 7872.50×2 buy → 14:00 bar
// O 7873.00 H 7874.25 L 7872.50 C 7872.50 V 6; nothing at 14:01; 14:02:05 7870.00×5 sell → 14:02 bar 7870.00 V 5.
const MINUTES = [['2026-10-12T14:00:10Z', 7873.00, 3, 1], ['2026-10-12T14:00:40Z', 7874.25, 1, -1], ['2026-10-12T14:00:59Z', 7872.50, 2, 1], ['2026-10-12T14:02:05Z', 7870.00, 5, -1]];
test('tool API 1 from a desk market: one-minute bars in prices, missing minutes listed, completed bars delivered once in order', () => {
  const s = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES));
  const { bars, gaps, builder } = TP.minuteBars(s);
  const t = iso => Date.parse(iso) / 1000;
  assert.deepEqual(bars, [{ time: t('2026-10-12T14:00:00Z'), open: 7873, high: 7874.25, low: 7872.5, close: 7872.5, volume: 6 }, { time: t('2026-10-12T14:02:00Z'), open: 7870, high: 7870, low: 7870, close: 7870, volume: 5 }]);
  assert.deepEqual(gaps, [{ after: 0, missing: 1 }]);
  s.tape.push(us('2026-10-12T14:02:30Z'), 7871.00 / 0.25, 1, 1, 0);
  const again = TP.minuteBars(s, builder); assert.equal(again.bars.length, 2); assert.equal(again.bars[1].close, 7871); assert.equal(again.bars[1].volume, 6, 'incremental on the same builder');
  assert.deepEqual(TP.toolSettings(MANIFEST, { lookback: 999 }), { lookback: 30 }, 'out of range → default'); assert.deepEqual(TP.toolSettings(MANIFEST, { lookback: 12 }), { lookback: 12 });
  assert.deepEqual(TP.toolSettings(MANIFEST, { lookback: 2.5 }), { lookback: 30 }, 'not a whole number → default');
});

async function toolDesk(load, catalog = async () => ({ tools: [MANIFEST], rejected: [] })) {
  const store = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES)), ctx = deskWith(store);
  const linked = []; const setLinked = ctx.setLinked.bind(ctx); ctx.setLinked = (...a) => { linked.push(a); return setLinked(...a); };
  Object.assign(TP.toolRuntime, { catalog, load, throttleMs: 0 });
  const p = createToolPanelFor(ctx); doc.body.append(p.element); await settle(); await settle(); await settle();
  return { p, store, ctx, linked, status: () => p.toolStatus(), text: () => p.element.querySelector('.tool-content').textContent };
}
const createToolPanelFor = ctx => TP.createToolPanel(ctx, { tool: 'session-summary', settings: { lookback: 30 }, marketId: 'rithmic|CME:ESZ6', link: 'green' }, doc, () => {});

test('runtime tool panel: the installed session-summary tool runs on the panel\'s market with saved settings and its subscriptions', async () => {
  const d = await toolDesk(async () => summary);
  assert.equal(d.status().state, 'running'); assert.equal(d.status().subscriptions, 1);
  // Two bars (14:00, 14:02): High 7874.25, Low 7870.00, Net change 7870.00 − 7873.00 = −3.00 pt, Volume 6 + 5 = 11.
  assert.match(d.text(), /High7874\.25Low7870\.00Net change-3\.00 ptVolume11/); assert.match(d.text(), /2 minute bars at replay cursor · live/);
  d.store.tape.push(us('2026-10-12T14:03:00Z'), 7880.00 / 0.25, 4, 1, 0); d.store.version++; d.store['changed']?.call(d.store);
  await wait(5);
  assert.match(d.text(), /High7880\.00.*Net change7\.00 ptVolume15/, 'a store change reaches the tool');
  assert.deepEqual(d.p.state(), { tool: 'session-summary', settings: { lookback: 30 }, marketId: 'rithmic|CME:ESZ6', link: 'green' });
  assert.equal(d.linked.length, 0, 'the tool never moves the link group');
  d.p.dispose(); assert.equal(d.status().subscriptions, 0, 'stopped: subscriptions removed');
});

test('runtime tool panel: subscribeEvents sends only minute bars completed after subscribing, once each, in order', async () => {
  const events = [];
  const d = await toolDesk(async () => ({ mount(c) { const off = c.subscribeEvents(e => events.push([e.sequence, e.epoch, new Date(e.sourceTime * 1000).toISOString().slice(11, 16), e.bar.volume])); return { destroy: off }; } }));
  assert.deepEqual(events, [], 'nothing on subscribing (14:00 was complete before; 14:02 is forming)');
  d.store.tape.push(us('2026-10-12T14:03:00Z'), 7880.00 / 0.25, 4, 1, 0); d.store['changed'].call(d.store); await wait(5);
  assert.deepEqual(events, [[1, 1, '14:02', 5]], '14:02 completes when 14:03 starts');
  d.store['changed'].call(d.store); await wait(5); assert.equal(events.length, 1, 'not sent twice');
  d.store.tape.push(us('2026-10-12T14:05:10Z'), 7881.00 / 0.25, 2, -1, 0); d.store['changed'].call(d.store); await wait(5);
  assert.deepEqual(events, [[1, 1, '14:02', 5], [2, 1, '14:03', 4]], '14:04 had no trades: no bar is invented');
  d.p.dispose();
});

test('runtime tool panel: a failing tool is stopped and restartable; missing tools and an unavailable catalog keep the settings', async () => {
  let boom = false, destroyed = 0;
  const flaky = { mount(c) { const off = c.subscribe(() => { if (boom) throw Error('bad bar'); c.element.textContent = 'ok ' + c.getState().bars.length; }); return { destroy() { destroyed++; off(); } }; } };
  const d = await toolDesk(async () => flaky);
  assert.equal(d.status().state, 'running'); assert.equal(d.text(), 'ok 2', 'API 1: the current state at once');
  boom = true; d.store['changed']?.call(d.store); await wait(5); await settle();
  assert.equal(d.status().state, 'failed'); assert.equal(d.status().subscriptions, 0); assert.equal(destroyed, 1);
  assert.match(d.text(), /Tool failed: bad bar\. The desk and other panels are not affected/);
  boom = false; d.p.element.querySelector('.tool-restart').click(); await settle(); await settle();
  assert.equal(d.status().state, 'running'); assert.equal(d.status().starts, 2); assert.equal(d.status().failures, 1);
  d.store['changed']?.call(d.store); await wait(5); assert.equal(d.text(), 'ok 2');
  d.p.dispose();

  const missing = await toolDesk(async () => summary, async () => ({ tools: [], rejected: [{ id: 'session-summary', reason: 'Unsupported tool API 2; host supports 1' }] }));
  assert.equal(missing.status().state, 'missing'); assert.match(missing.p.element.querySelector('.tool-status').textContent, /refused: Unsupported tool API 2/);
  assert.deepEqual(missing.p.state().settings, { lookback: 30 }, 'settings kept'); missing.p.dispose();

  const down = await toolDesk(async () => summary, async () => { throw Error('HTTP 503'); });
  assert.equal(down.status().state, 'catalog-unavailable'); assert.equal(down.p.state().tool, 'session-summary'); down.p.dispose();

  const throwsOnMount = await toolDesk(async () => ({ mount() { throw Error('no canvas'); } }));
  assert.equal(throwsOnMount.status().state, 'failed'); assert.match(throwsOnMount.text(), /no canvas/); throwsOnMount.p.dispose();
});

// ---- 8. Keyboard order and diagnostics rows ----------------------------------------------------------------------------------
test('keyboard: Ctrl+F6 order wraps both ways; nothing active starts at the first (or last)', async () => {
  const { cyclePanel } = await import('../src/desk/workspace.ts');
  const order = ['a', 'b', 'c'];
  assert.equal(cyclePanel(order, 'b', 1), 'c'); assert.equal(cyclePanel(order, 'c', 1), 'a'); assert.equal(cyclePanel(order, 'a', -1), 'c');
  assert.equal(cyclePanel(order, null, 1), 'a'); assert.equal(cyclePanel(order, 'zz', -1), 'c'); assert.equal(cyclePanel([], 'a', 1), null);
});

test('diagnostics rows: sources, file version and notes, stalled / placeholder / hidden panels, tools, pop-out checks', async () => {
  const { diagnosticsRows } = await import('../src/desk/panels/misc-panels.ts');
  const rows = diagnosticsRows({ connection: 'open', sources: { rithmic: { state: 'connected' }, schwab: { state: 'error', reason: 'login-needed' } },
    workspace: { name: 'Morning', file: { version: 3, migratedFrom: { version: 2, at: '2026-10-21T12:00:00.000Z' }, notes: ['panel type "heatmap3d" is not available'] } },
    panels: [{ id: 'p-dom-6c', kind: 'dom', title: '6CZ6 · DOM', window: 'main', health: 'stalled', lastRunAgoMs: 2400, rebuilds: 1, failures: 0, placeholder: null, source: '' },
      { id: 'p-heatmap3d-b-1', kind: 'heatmap3d', title: 'Unavailable: heatmap3d', window: 'main', health: 'placeholder', placeholder: 'Panel type "heatmap3d" is not available in this desk.', rebuilds: 0, failures: 0 },
      { id: 'p-tape-x', kind: 'tape', title: 'ESZ6 · Time & Sales', window: 'pop-out', health: 'hidden', rebuilds: 0, failures: 0, placeholder: null, source: 'ESZ6 · Time & Sales — CME:ESZ6, live Rithmic, data ready' },
      { id: 'p-tool-y', kind: 'tool', title: 'ESZ6 · Session summary', window: 'main', health: 'static', rebuilds: 0, failures: 1, placeholder: null, tool: { tool: 'session-summary', state: 'failed', detail: 'bad bar', starts: 2, failures: 1 } }],
    popouts: { positions: [{ panels: ['p-tape-x'], state: 'unresolved', reason: 'permission' }], sizes: [{ panels: ['p-tape-x'], width: 864, height: 1321, state: 'confirmed', result: { before: { width: 848, height: 1282 }, after: { width: 864, height: 1321 }, resized: true } }] }, rebinds: [] });
  const by = l => rows.find(r => r.label === l);
  assert.deepEqual([by('rithmic').level, by('schwab').level, by('schwab').value], ['ok', 'bad', 'error (login-needed)']);
  assert.equal(by('File version').value, '3 (upgraded from 2 at 2026-10-21T12:00:00.000Z; original kept)');
  assert.equal(by('6CZ6 · DOM').level, 'bad'); assert.match(by('6CZ6 · DOM').value, /dom · main · shown but not drawing for 2\.4 s · rebuilt 1× · id p-dom-6c/);
  assert.equal(by('Unavailable: heatmap3d').level, 'bad');
  assert.equal(by('ESZ6 · Time & Sales').level, 'info'); assert.match(by('ESZ6 · Time & Sales').value, /pop-out · hidden \(no drawing; data kept current\)/);
  assert.equal(by('session-summary').level, 'bad'); assert.match(by('session-summary').value, /failed — bad bar · started 2× · failed 1×/);
  assert.equal(by('Position p-tape-x').value, 'unresolved (permission)');
  assert.equal(by('Size p-tape-x').value, '864×1321 confirmed (opened at 848×1282, corrected to 864×1321)');
  assert.equal(diagnosticsRows(null)[0].level, 'warn');
});

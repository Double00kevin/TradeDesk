// Residuals platform 2 — runtime tools (batch feat/residuals-platform2; rules: docs/TOOLS.md). Runs the real catalog, tool store,
// hub routes (an isolated acceptance hub), budget, API 1/2 channels, the sandbox broker with the real in-frame loader over a
// real MessageChannel, live pick-up and study modules (through the study library and a fake-DOM chart). Expected values are
// worked by hand in the comments. The browser's own sandbox (opaque origin, CSP) is checked separately by
// scripts/check-tool-sandbox.mjs in Chromium (handoff report), not here.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, mkdir, readFile, rm, readdir, stat, utimes } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';

const { doc, win } = installFakeDom();
win.performance = globalThis.performance;
doc.addEventListener ??= () => {}; doc.removeEventListener ??= () => {};
const settle = () => new Promise(r => setTimeout(r, 0));
const wait = ms => new Promise(r => setTimeout(r, ms));
const us = iso => Date.parse(iso) * 1000;

const { catalog, catalogRevision, validateManifest } = await import('../server/catalog.mjs');
const { ToolStore } = await import('../server/tool-store.mjs');
const { SANDBOX_CSP, SANDBOX_HTML } = await import('../server/tool-sandbox.mjs');
const { sandboxBoot } = await import('../src/core/tool-sandbox-boot.mjs');
const { ToolBudget, BUDGET } = await import('../src/desk/tools-budget.ts');
const API = await import('../src/desk/tools-api.ts');
const { SandboxBroker } = await import('../src/desk/tools-sandbox.ts');
const TP = await import('../src/desk/panels/tool-panel.ts');
const LIVE = await import('../src/desk/tools-live.ts');
const HR = await import('../src/desk/hidden-release.ts');
const { setHidden } = await import('../src/desk/frame.ts');
const { Tape } = await import('../src/core/tape.mjs');
const { MarketStore } = await import('../src/desk/store.ts');
const { DeskContext } = await import('../src/desk/context.ts');
const RS = await import('../src/core/runtime-studies.mjs');
const { computeStudy, studyDef, outputUnit } = await import('../src/core/studylib.mjs');
const SD = await import('../src/desk/chart/study-defs.ts');
const TS = await import('../src/desk/tool-studies.ts');

const V1 = { id: 'session-summary', title: 'Session summary', version: '1.0.0', apiVersion: 1, entry: 'bundle.js', delivery: 'latest', settings: [{ key: 'lookback', label: 'Lookback bars', type: 'number', default: 30, min: 1, max: 240 }] };
const V2 = { id: 'flow-meter', title: 'Flow meter', version: '2.0.0', apiVersion: 2, entry: 'bundle.js', delivery: 'latest', subscriptions: ['quote', 'trades'],
  settings: [{ key: 'window', label: 'Window', type: 'number', default: 10, min: 1, max: 60 }, { key: 'sound', label: 'Sound', type: 'boolean', default: false }, { key: 'side', label: 'Side', type: 'select', options: ['both', 'buy', 'sell'], default: 'both' }] };

// ---- 1. Catalog: API 1 unchanged, API 2 validated (docs/TOOLS.md#api) ------------------------------------------------------
test('catalog: API 1 still served; API 2 needs declared channels, its setting types and flags; host supports 1 and 2', () => {
  assert.deepEqual(validateManifest(structuredClone(V1)), V1, 'API 1 manifest accepted unchanged');
  assert.equal(validateManifest(structuredClone(V2)).apiVersion, 2);
  const bad = [
    [{ ...V2, subscriptions: [] }, /Invalid subscriptions/], [{ ...V2, subscriptions: ['quote', 'orders'] }, /Invalid subscriptions/], [{ ...V2, subscriptions: ['quote', 'quote'] }, /Invalid subscriptions/],
    [{ ...V2, subscriptions: undefined }, /Invalid subscriptions/], [{ ...V2, kind: 'widget' }, /Invalid tool kind/], [{ ...V2, kind: 'study', subscriptions: ['quote'] }, /declares no subscriptions/],
    [{ ...V2, sandbox: 'yes' }, /Invalid sandbox flag/], [{ ...V2, settings: [{ key: 'side', label: 'Side', type: 'select', options: ['buy'], default: 'sell' }] }, /Invalid setting/],
    [{ ...V1, subscriptions: ['state'] }, /subscriptions needs tool API 2/], [{ ...V1, settings: [{ key: 'on', label: 'On', type: 'boolean', default: true }] }, /Invalid setting/],
    [{ ...V1, apiVersion: 3 }, /Unsupported tool API 3; host supports 1, 2/]];
  for (const [m, re] of bad) assert.throws(() => validateManifest(structuredClone(m)), re, JSON.stringify(m).slice(0, 80));
  assert.equal(validateManifest({ ...V2, kind: 'study', subscriptions: undefined }).kind, 'study');
});

async function tempRuntime() { const root = await mkdtemp(join(tmpdir(), 'td-tools-')); return root; }
async function putTool(dir, manifest, code, install) {
  await mkdir(dir, { recursive: true }); await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest)); await writeFile(join(dir, 'bundle.js'), code);
  if (install) await writeFile(join(dir, 'install.json'), JSON.stringify(install));
}
test('catalog: trust comes from install.json (none = trusted, as before); untrusted or a manifest asking → sandboxed; revision follows file changes', async () => {
  const rt = await tempRuntime(), tools = join(rt, 'tools');
  try {
    await putTool(join(tools, 'session-summary'), V1, 'export function mount(){return{destroy(){}}}');
    await putTool(join(tools, 'flow-meter'), V2, 'export function mount(){return{destroy(){}}}', { versionKey: '2.0.0-aaaaaaaaaaaa', trust: 'untrusted' });
    await putTool(join(tools, 'asks'), { ...V2, id: 'asks', sandbox: true }, 'x');
    const c = await catalog(tools), by = Object.fromEntries(c.tools.map(t => [t.id, t]));
    assert.deepEqual(c.hostApis, [1, 2]);
    assert.deepEqual([by['session-summary'].trust, by['session-summary'].sandboxed, by['session-summary'].kind], ['trusted', false, 'panel']);
    assert.deepEqual([by['flow-meter'].trust, by['flow-meter'].sandboxed, by['flow-meter'].versionKey], ['untrusted', true, '2.0.0-aaaaaaaaaaaa']);
    assert.deepEqual([by.asks.trust, by.asks.sandboxed], ['trusted', true]);
    const r1 = await catalogRevision(tools); assert.equal(r1, await catalogRevision(tools), 'unchanged → same revision');
    await writeFile(join(tools, 'asks', 'bundle.js'), 'xy'); const r2 = await catalogRevision(tools); assert.notEqual(r2, r1, 'a changed bundle (size) → new revision');
    await rm(join(tools, 'asks'), { recursive: true }); assert.notEqual(await catalogRevision(tools), r2, 'a removed tool → new revision');
  } finally { await rm(rt, { recursive: true, force: true }); }
});

// ---- 2. Tool store: every version kept; originals adopted; rollback / remove / activate (docs/TOOLS.md#store) --------------
test('tool store: an earlier install and its script backup are kept as originals; install, rollback, remove and activate never delete a version', async () => {
  const rt = await tempRuntime(), tools = join(rt, 'tools');
  try {
    // Before this batch: installed 1.0.1 (by npm run install:tool) and the script's backup 1.0.0, no install.json.
    const orig = 'export function mount(){return{destroy(){}}} // 1.0.1', backup = 'export function mount(){return{destroy(){}}} // 1.0.0';
    await putTool(join(tools, 'session-summary'), { ...V1, version: '1.0.1' }, orig);
    await putTool(join(rt, 'tool-backups', 'session-summary'), V1, backup);
    let n = 0; const s = new ToolStore({ runtime: rt, now: () => '2026-10-22T10:00:' + String(n++).padStart(2, '0') + '.000Z' });
    const newCode = 'export function mount(){return{destroy(){}}} // 1.1.0';
    const after = await s.install('session-summary', { manifest: JSON.stringify({ ...V1, version: '1.1.0' }), bundle: newCode, trust: 'untrusted' });
    assert.equal(after.versions.length, 3, 'backup 1.0.0 + original 1.0.1 + new 1.1.0');
    assert.deepEqual(after.versions.map(v => [v.version, v.how, v.trust]), [['1.0.0', 'original-backup', 'trusted'], ['1.0.1', 'original', 'trusted'], ['1.1.0', 'desk', 'untrusted']]);
    assert.match(after.active, /^1\.1\.0-[a-f0-9]{12}$/); assert.equal(after.trust, 'untrusted');
    assert.equal(await readFile(join(tools, 'session-summary', 'bundle.js'), 'utf8'), newCode);
    const origKey = after.versions[1].key;
    assert.equal(await readFile(join(rt, 'tool-store', 'session-summary', origKey, 'bundle.js'), 'utf8'), orig, 'the original bytes are kept');
    // Rollback: the version active before (the original 1.0.1), byte for byte; again: back to 1.1.0.
    const rb = await s.rollback('session-summary'); assert.equal(rb.active, origKey); assert.equal(await readFile(join(tools, 'session-summary', 'bundle.js'), 'utf8'), orig);
    assert.equal(rb.trust, 'trusted', 'the original keeps its trust');
    assert.equal((await s.rollback('session-summary')).active, after.active);
    // The same version with other bytes is refused; an id mismatch is refused; nothing changes.
    await assert.rejects(s.install('session-summary', { manifest: JSON.stringify({ ...V1, version: '1.1.0' }), bundle: newCode + ' ', trust: 'trusted' }), /already installed with other contents/);
    await assert.rejects(s.install('session-summary', { manifest: JSON.stringify({ ...V1, id: 'other' }), bundle: 'x', trust: 'trusted' }), /Tool ID mismatch/);
    await assert.rejects(s.install('session-summary', { manifest: JSON.stringify(V1), bundle: 'x'.repeat(1.6 * 1024 * 1024), trust: 'trusted' }), /too large/);
    // Remove: the active copy only; all three versions stay; activate one again.
    const rem = await s.remove('session-summary'); assert.equal(rem.active, null); assert.equal(rem.versions.length, 3);
    await assert.rejects(stat(join(tools, 'session-summary')), { code: 'ENOENT' });
    assert.equal((await catalog(tools)).tools.length, 0, 'gone from the catalog');
    const back = await s.activate('session-summary', after.versions[0].key); assert.equal(back.active, after.versions[0].key);
    assert.equal(await readFile(join(tools, 'session-summary', 'bundle.js'), 'utf8'), backup);
    assert.deepEqual((await s.history('session-summary')).map(h => h.action), ['imported', 'imported', 'active', 'install', 'rollback', 'rollback', 'remove', 'activate']);
  } finally { await rm(rt, { recursive: true, force: true }); }
});
test('tool store: an active copy it cannot import (invalid manifest) is set aside in the store, never deleted', async () => {
  const rt = await tempRuntime();
  try {
    await putTool(join(rt, 'tools', 'session-summary'), { ...V1, apiVersion: 99 }, 'old bytes');
    const s = new ToolStore({ runtime: rt });
    await s.install('session-summary', { manifest: JSON.stringify(V1), bundle: 'export function mount(){return{destroy(){}}}', trust: 'trusted' });
    const kept = (await readdir(join(rt, 'tool-store', 'session-summary'))).filter(n => n.startsWith('unimported-'));
    assert.equal(kept.length, 1); assert.equal(await readFile(join(rt, 'tool-store', 'session-summary', kept[0], 'bundle.js'), 'utf8'), 'old bytes');
  } finally { await rm(rt, { recursive: true, force: true }); }
});

// ---- 3. Hub routes (isolated acceptance hub; docs/TOOLS.md#store, #sandbox) ------------------------------------------------
test('hub: tool routes need a same-origin desk request; install → catalog + revision; an untrusted bundle is never served as a page script; the sandbox page has its own policy', async () => {
  const { acceptanceRoot, availablePort, launchHub } = await import('../scripts/browser_s00.mjs');
  const state = await acceptanceRoot(), hub = await launchHub({ ...state, port: await availablePort() });
  const post = (action, body, headers = {}) => fetch(hub.base + '/api/tools/' + action, { method: 'POST', headers: { Origin: hub.base, 'Content-Type': 'application/json', 'X-TradeDesk-Tools': '1', ...headers }, body: JSON.stringify(body) });
  try {
    const before = (await (await fetch(hub.base + '/api/catalog/revision')).json()).revision;
    const payload = { id: 'flow-meter', manifest: JSON.stringify(V2), bundle: 'export function mount(c){return{destroy(){}}}', trust: 'untrusted' };
    assert.equal((await post('install', payload, { 'X-TradeDesk-Tools': '' })).status, 403, 'no desk header');
    assert.equal((await post('install', payload, { Origin: 'http://evil.example' })).status, 403, 'foreign origin');
    assert.equal((await fetch(hub.base + '/api/tools/install', { method: 'POST', headers: { Origin: hub.base, 'X-TradeDesk-Tools': '1', 'Content-Type': 'text/plain' }, body: JSON.stringify(payload) })).status, 415);
    assert.equal((await fetch(hub.base + '/api/tools/install')).status, 405, 'GET of a change route');
    const r = await post('install', payload); const j = await r.json();
    assert.equal(r.status, 200, JSON.stringify(j)); assert.equal(j.tool.trust, 'untrusted'); assert.notEqual(j.revision, before);
    const cat = await (await fetch(hub.base + '/api/catalog')).json(), m = cat.tools.find(t => t.id === 'flow-meter');
    assert.equal(m.sandboxed, true); assert.deepEqual(cat.hostApis, [1, 2]);
    const url = hub.base + '/tools/flow-meter/bundle.js?sha=' + m.sha256;
    assert.equal((await fetch(url, { headers: { 'Sec-Fetch-Dest': 'script' } })).status, 403, 'untrusted: refused as a page script');
    assert.equal(await (await fetch(url, { headers: { 'Sec-Fetch-Dest': 'empty' } })).text(), payload.bundle, 'fetched as text for the sandbox');
    const page = await fetch(hub.base + '/tool-sandbox.html'), csp = page.headers.get('content-security-policy');
    assert.match(csp, /^sandbox allow-scripts;/); assert.match(csp, /connect-src 'none'/); assert.match(csp, /script-src 'sha256-[A-Za-z0-9+/=]+' blob:/); assert.match(csp, /frame-ancestors 'self'/);
    assert.equal(await page.text(), SANDBOX_HTML);
    assert.equal((await (await fetch(hub.base + '/api/tools')).json()).tools[0].versions.length, 1);
    assert.equal((await post('remove', { id: 'flow-meter' })).status, 200);
    assert.equal((await (await fetch(hub.base + '/api/catalog')).json()).tools.length, 0);
    assert.equal((await (await fetch(hub.base + '/api/tools')).json()).tools[0].versions.length, 1, 'removed, version kept');
  } finally { hub.child.kill(); await new Promise(r => hub.child.once('exit', r)); await rm(state.folder, { recursive: true, force: true }); }
});

// ---- 4. Budget policy (docs/TOOLS.md#budget), hand-worked times -------------------------------------------------------------
test('budget: 4 ms per 16.7 ms frame; 3 over-budget frames in 1 s throttle for 1 s; 3 throttles in 30 s or one 250 ms callback stop', () => {
  let stopped = null; const b = new ToolBudget({ now: () => 0, onStop: r => { stopped = r; } });
  b.record(3, 1); b.record(1.5, 2); // frame 0 (0–16.67 ms): 3 + 1.5 = 4.5 > 4 → one over-budget frame
  assert.equal(b.overFrames, 1); assert.equal(b.throttles, 0);
  b.record(1, 3); assert.equal(b.overFrames, 1, 'the same frame counts once');
  b.record(4, 20); assert.equal(b.overFrames, 1, 'frame 1: exactly 4 ms is within budget');
  b.record(5, 40); assert.equal(b.overFrames, 2); // frame 2
  b.record(5, 60); assert.equal(b.overFrames, 3); assert.equal(b.throttles, 1, '3 over-budget frames within 1 s → throttled');
  assert.equal(b.allowDelivery(500), false, 'held until 60 + 1000 = 1060 ms'); assert.equal(b.retryIn(500), 560);
  assert.equal(b.allowDelivery(1060), true);
  for (const t0 of [2000, 4000]) { b.record(5, t0); b.record(5, t0 + 20); b.record(5, t0 + 40); }
  assert.equal(b.throttles, 3); assert.equal(stopped, 'over budget: throttled 3 times in 30 s');
  let s2 = null; const c = new ToolBudget({ now: () => 0, onStop: r => { s2 = r; } }); c.record(249.9, 10); assert.equal(s2, null); c.record(250, 1000);
  assert.equal(s2, 'over budget: one callback took 250 ms (limit 250 ms)');
  // Over-budget frames spread out (one every 0.5 s) never throttle: never 3 within 1 s.
  const d = new ToolBudget({ now: () => 0, onStop: () => {} }); for (let i = 0; i < 10; i++) d.record(5, i * 500); assert.equal(d.overFrames, 10); assert.equal(d.throttles, 0);
});
test('budget: ≤ 20 deliveries a second (the rest coalesced); sandbox messages ≤ 50 a second (the rest dropped), > 200 in one second stops', () => {
  let stopped = null; const b = new ToolBudget({ now: () => 0, onStop: r => { stopped = r; } });
  for (let i = 0; i < 20; i++) assert.equal(b.allowDelivery(i * 10), true);
  assert.equal(b.allowDelivery(300), false); assert.equal(b.coalesced, 1); assert.equal(b.retryIn(300), 700, 'the oldest (0 ms) leaves the 1 s window at 1000 ms');
  assert.equal(b.allowDelivery(1000), true);
  for (let i = 0; i < 50; i++) assert.equal(b.noteMessage(2000), true);
  assert.equal(b.noteMessage(2000), false); assert.equal(b.droppedMessages, 1);
  for (let i = 51; i < 200; i++) b.noteMessage(2000); assert.equal(stopped, null);
  b.noteMessage(2000); assert.equal(stopped, 'over budget: more than 200 messages in one second');
  let s3 = null; const r = new ToolBudget({ now: () => 0, onStop: x => { s3 = x; } }); r.checkResponsive(1000, 3999); assert.equal(s3, null); r.checkResponsive(1000, 4000); assert.equal(s3, 'not responding for 3 s (stopped)');
});

// ---- 5. Tool panel: API 2 in the page (declared channels, values, budget) ----------------------------------------------------
const ES = { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const tapeOf = trades => { const t = new Tape(4); for (const [w, price, size, side] of trades) t.push(us(w), price / 0.25, size, side, 0); return t; };
const MINUTES = [['2026-10-12T14:00:10Z', 7873.00, 3, 1], ['2026-10-12T14:00:40Z', 7874.25, 1, -1], ['2026-10-12T14:00:59Z', 7872.50, 2, 1], ['2026-10-12T14:02:05Z', 7870.00, 5, -1]];
function storeOf(id, tape) { const s = new MarketStore(id); Object.assign(s, { inst: ES, sessionStart: us('2026-10-11T22:00:00Z'), tape, ready: true, version: 1 }); return s; }
function deskOf(stores) {
  const map = new Map(stores.map(s => [s.id, s])), watches = [];
  const st = { stores: map, status: { replays: [] }, onStatus: () => () => {}, onAlerts: () => () => {}, onGex: () => () => {}, alertRules: [], gex: new Map(), watchGex: () => () => {},
    watch: id => { const w = { id, released: 0 }; watches.push(w); return { store: map.get(id), release() { w.released++; } }; } };
  const ctx = new DeskContext({ request: async () => ({ rows: [] }), onState: () => () => {} }, st); ctx.watches = watches; return ctx;
}
const changed = s => s['changed'].call(s);
async function panelFor(ctx, manifest, load, panelState = {}) {
  Object.assign(TP.toolRuntime, { catalog: async () => ({ tools: [{ ...manifest, sha256: 'aa' }], rejected: [] }), load, throttleMs: 0 });
  const host = doc.createElement('div'); doc.body.append(host);
  const p = TP.createToolPanel(ctx, { tool: manifest.id, settings: {}, marketId: 'rithmic|CME:ESZ6', link: 'none', ...panelState }, doc, () => {});
  host.append(p.element); for (let i = 0; i < 6; i++) await settle();
  return { p, host, status: () => p.toolStatus(), text: () => p.element.querySelector('.tool-content').textContent };
}
test('tool API 2 in the page: only declared channels (others throw and are counted); quote and trades of the panel\'s market; boolean/select settings', async () => {
  const a = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES)), other = storeOf('rithmic|CME:NQZ6', tapeOf([['2026-10-12T14:00:10Z', 25000, 9, 1]]));
  a.bbo = { bid: 7872.75 / 0.25, bidSize: 12, ask: 7873.00 / 0.25, askSize: 7 }; a.bookAtUs = us('2026-10-12T14:02:06Z');
  const ctx = deskOf([a, other]), got = { quote: [], trades: [], errors: [] }; let context;
  const tool = { mount(c) {
    context = c;
    for (const ch of ['state', 'bars']) { try { c.subscribe(ch, () => {}); } catch (e) { got.errors.push(e.message); } }
    const off1 = c.subscribe('quote', q => got.quote.push(q)), off2 = c.subscribe('trades', t => got.trades.push(t));
    return { destroy() { off1(); off2(); } };
  } };
  const d = await panelFor(ctx, V2, async () => tool);
  assert.equal(d.status().state, 'running', d.status().detail); assert.equal(d.status().api, 2); assert.deepEqual(d.status().channels, ['quote', 'trades']);
  assert.deepEqual(got.errors, ['channel "state" is not declared in the manifest', 'channel "bars" is not declared in the manifest']);
  assert.equal(context.getState, undefined, 'no state / bars declared → no getState');
  assert.deepEqual(context.settings, { window: 10, sound: false, side: 'both' }); assert.equal(context.api, 2); assert.deepEqual(context.hostApis, [1, 2]);
  assert.deepEqual(context.market, { id: 'rithmic|CME:ESZ6', instrument: 'CME:ESZ6', source: 'rithmic', tickSize: 0.25 });
  // Quote at once: bid 7872.75 ×12, ask 7873.00 ×7, last 7870.00 (the 14:02:05 print), time 14:02:06.
  assert.deepEqual(got.quote, [{ bid: 7872.75, ask: 7873, last: 7870, bidSize: 12, askSize: 7, time: us('2026-10-12T14:02:06Z') }]);
  assert.deepEqual(got.trades, [], 'trades: nothing before subscribing is sent');
  a.tape.push(us('2026-10-12T14:02:30Z'), 7871.00 / 0.25, 2, 1, 0); a.tape.push(us('2026-10-12T14:02:31Z'), 7870.75 / 0.25, 1, 0, 0); changed(a);
  other.tape.push(us('2026-10-12T14:02:30Z'), 25010, 50, -1, 0); changed(other); await wait(5);
  assert.deepEqual(got.trades, [{ prints: [{ time: us('2026-10-12T14:02:30Z'), price: 7871, size: 2, side: 1 }, { time: us('2026-10-12T14:02:31Z'), price: 7870.75, size: 1, side: 0 }], dropped: 0, reset: false }], 'own market only; unknown side stays 0');
  assert.equal(got.quote.length, 2); assert.equal(got.quote[1].last, 7870.75, 'quote sent again only because last changed');
  changed(a); await wait(5); assert.equal(got.quote.length, 2, 'an unchanged quote is not sent again'); assert.equal(got.trades.length, 1);
  assert.equal(d.status().budget.refused, 2);
  // Saved settings of the new types: kept when valid, default otherwise.
  assert.deepEqual(TP.toolSettings(V2, { window: 5, sound: true, side: 'sell' }), { window: 5, sound: true, side: 'sell' });
  assert.deepEqual(TP.toolSettings(V2, { window: 5, sound: 'yes', side: 'up' }), { window: 5, sound: false, side: 'both' });
  d.p.dispose(); assert.equal(d.status().subscriptions, 0);
});
test('tool budget in the page: a callback of 300 ms stops the tool with the reason; Restart starts a fresh budget', async () => {
  const a = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES)), ctx = deskOf([a]); let t = 1000; const saved = TP.toolClock.now; TP.toolClock.now = () => t;
  try {
    let slow = false;
    const d = await panelFor(ctx, { ...V2, subscriptions: ['state'] }, async () => ({ mount(c) { const off = c.subscribe('state', () => { if (slow) t += 300; t += 1; }); return { destroy: off }; } }));
    assert.equal(d.status().state, 'running');
    slow = true; changed(a); await wait(5); await settle();
    assert.equal(d.status().state, 'failed'); assert.match(d.status().detail, /over budget: one callback took 301 ms \(limit 250 ms\)/);
    assert.equal(d.status().subscriptions, 0, 'stopped: subscriptions removed');
    slow = false; d.p.element.querySelector('.tool-restart').click(); for (let i = 0; i < 4; i++) await settle();
    assert.equal(d.status().state, 'running'); assert.equal(d.status().budget.stopped, null); d.p.dispose();
  } finally { TP.toolClock.now = saved; }
});

// ---- 6. Sandbox: the real in-frame loader over a real MessageChannel (docs/TOOLS.md#sandbox) -------------------------------
const MALICIOUS = `export function mount(c) {
  const seen = { keys: Object.keys(c).sort(), errors: [], quotes: [] };
  try { c.subscribe('trades', () => {}); } catch (e) { seen.errors.push(e.message); }
  c.subscribe('quote', q => { seen.quotes.push(q.last); c.report(JSON.stringify(seen)); });
  globalThis.__toolSeen = seen;
  return { destroy() { globalThis.__toolDestroyed = true; } };
}`;
const sandboxWith = (env = {}) => ({ create(_doc, container, init) {
  const ch = new MessageChannel(); const root = doc.createElement('div'); container.append(root);
  if (!env.silent) sandboxBoot(ch.port2, init, { root, now: () => performance.now(), importCode: code => import('data:text/javascript,' + encodeURIComponent(code)) });
  globalThis.__sandboxInit = init;
  return { frame: { remove() { ch.port2.close(); } }, ready: Promise.resolve(ch.port1) };
} });
test('sandbox: an untrusted tool gets only its declared channels for its own market, no port or host object, and runs with the same values as in the page', async () => {
  const a = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES)), other = storeOf('rithmic|CME:NQZ6', tapeOf([['2026-10-12T14:00:10Z', 25000, 9, 1]]));
  a.bbo = { bid: 7872.75 / 0.25, bidSize: 12, ask: 7873.00 / 0.25, askSize: 7 };
  const ctx = deskOf([a, other]), saved = TP.toolSandbox.create; Object.assign(TP.toolSandbox, sandboxWith());
  TP.toolRuntime.code = async () => MALICIOUS;
  let loadedInPage = 0;
  try {
    const d = await panelFor(ctx, { ...V2, subscriptions: ['quote'], trust: 'untrusted', sandboxed: true }, async () => { loadedInPage++; return {}; });
    await wait(30);
    assert.equal(loadedInPage, 0, 'an untrusted tool is never imported into the page');
    assert.equal(d.status().sandboxed, true); assert.equal(d.status().state, 'running', d.status().detail);
    const seen = globalThis.__toolSeen;
    assert.deepEqual(seen.keys, ['api', 'budget', 'element', 'getState', 'hostApis', 'market', 'report', 'settings', 'signal', 'subscribe'], 'no port, store, desk or hub object');
    assert.deepEqual(seen.errors, ['channel "trades" is not declared in the manifest']);
    assert.deepEqual(seen.quotes, [7870], 'its own market\'s quote (ESZ6 last 7870.00)');
    assert.equal(globalThis.__sandboxInit.state, null, 'no state / bars declared → no first state handed over');
    assert.equal(globalThis.__sandboxInit.market.id, 'rithmic|CME:ESZ6');
    other.tape.push(us('2026-10-12T14:02:30Z'), 25010, 50, -1, 0); changed(other); await wait(20);
    assert.deepEqual(seen.quotes, [7870], 'another market\'s data never reaches it');
    assert.match(d.p.element.querySelector('.tool-status').textContent, /Flow meter: \{"keys"/, 'its report() reaches the status line');
    d.p.dispose(); await wait(150); assert.equal(globalThis.__toolDestroyed, true, 'stopped through the port (destroy() ran before the port closed)');
  } finally { TP.toolSandbox.create = saved.create ?? saved; }
});
test('sandbox broker: undeclared or unknown subscriptions refused; forged and unknown messages ignored; a flood or a silent frame stops the tool', () => {
  const sent = [], port = { postMessage: m => sent.push(m), onmessage: null };
  let now = 0, stopped = null; const budget = new ToolBudget({ now: () => now, onStop: r => { stopped = r; }, cpuReported: true });
  const opened = [];
  const broker = new SandboxBroker({ port, declared: ['quote'], budget, now: () => now, open: (ch, deliver) => { opened.push(ch); deliver({ ch }); return () => opened.push('closed ' + ch); },
    onReady: () => {}, onError: () => {}, onReport: () => {}, schedule: () => 0, cancel: () => {} });
  port.onmessage({ data: { t: 'sub', sid: 1, channel: 'trades' } }); port.onmessage({ data: { t: 'sub', sid: 2, channel: 'orders' } });
  port.onmessage({ data: { t: 'sub', sid: 3, channel: 'quote' } }); port.onmessage({ data: { t: 'sub', sid: 3, channel: 'quote' } });
  port.onmessage({ data: { t: 'eval', code: 'x' } }); port.onmessage({ data: 'not an object' }); port.onmessage({ data: { t: 'unsub', sid: 99 } });
  assert.deepEqual(opened, ['quote'], 'only the declared channel, once');
  assert.deepEqual(sent.map(m => m.t + ':' + m.sid), ['refused:1', 'refused:2', 'd:3']);
  assert.equal(budget.refused, 2); assert.equal(broker.ignored, 4, 'duplicate sid, unknown type, non-object, unknown unsub');
  port.onmessage({ data: { t: 'pong', n: 1, cpu: [2, 3, 'x', -1] } }); assert.equal(budget.report(now).cpuMsPerSecond, 5, 'reported times counted (2 + 3 ms); junk ignored');
  for (let i = 0; i < 200; i++) port.onmessage({ data: { t: 'report', text: 'x' } });
  assert.equal(stopped, 'over budget: more than 200 messages in one second');
  // A frame that never answers a ping: stopped at 3 s.
  let s2 = null; const b2 = new ToolBudget({ now: () => now, onStop: r => { s2 = r; } }); let tick = null;
  const p2 = { postMessage: () => {}, onmessage: null };
  new SandboxBroker({ port: p2, declared: [], budget: b2, now: () => now, open: () => () => {}, onReady() {}, onError() {}, onReport() {}, schedule: fn => { tick = fn; return 1; }, cancel() {} }).startPings();
  now = 1000; tick(); now = 2000; tick(); assert.equal(s2, null); now = 3000; tick(); assert.equal(s2, 'not responding for 3 s (stopped)');
});
test('sandbox: an API 1 tool runs sandboxed (trusted, chosen for the panel) with the same values as in the page; the choice is saved', async () => {
  const a = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES)), ctx = deskOf([a]), saved = TP.toolSandbox.create; Object.assign(TP.toolSandbox, sandboxWith());
  const API1 = `export function mount(c) { const off = c.subscribe(s => { c.element.textContent = 'bars ' + s.bars.length + ' close ' + s.bars[s.bars.length - 1].close; }); return { destroy: off }; }`;
  TP.toolRuntime.code = async () => API1;
  try {
    const d = await panelFor(ctx, V1, async () => { throw Error('not in the page'); }, { sandbox: true });
    await wait(30);
    assert.equal(d.status().sandboxed, true); assert.equal(d.status().state, 'running', d.status().detail);
    // Two minute bars (14:00, 14:02), last close 7870.00 — as the in-page API 1 test.
    assert.match(d.text(), /bars 2 close 7870/);
    a.tape.push(us('2026-10-12T14:03:00Z'), 7880.00 / 0.25, 4, 1, 0); changed(a); await wait(30);
    assert.match(d.text(), /bars 3 close 7880/);
    assert.equal(d.p.state().sandbox, true, 'saved with the panel'); d.p.dispose();
  } finally { TP.toolSandbox.create = saved.create ?? saved; }
});

// ---- 7. Live pick-up and hidden release (docs/TOOLS.md#live, #api) -----------------------------------------------------------
test('live pick-up: a changed catalog revision restarts a tool whose bundle changed, without a desk refresh', async () => {
  const a = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES)), ctx = deskOf([a]);
  let rev = 'r1', tick = null; Object.assign(LIVE.toolsLive, { revision: async () => rev, schedule: fn => { tick = fn; return 1; }, cancel: () => {}, channel: () => null });
  let sha = 'aa', mounts = 0;
  TP.toolRuntime.catalog = async () => ({ tools: [{ ...V1, sha256: sha }], rejected: [] });
  Object.assign(TP.toolRuntime, { load: async () => ({ mount(c) { mounts++; c.element.textContent = 'v' + sha; return { destroy() {} }; } }), throttleMs: 0 });
  const p = TP.createToolPanel(ctx, { tool: 'session-summary', settings: {}, marketId: 'rithmic|CME:ESZ6', link: 'none' }, doc, () => {}); doc.body.append(p.element);
  for (let i = 0; i < 6; i++) await settle();
  assert.equal(mounts, 1);
  tick(); for (let i = 0; i < 6; i++) await settle(); assert.equal(mounts, 1, 'same revision: nothing re-read');
  sha = 'bb'; rev = 'r2'; tick(); for (let i = 0; i < 8; i++) await settle();
  assert.equal(mounts, 2, 'new revision → catalog re-read → changed bundle restarted'); assert.equal(p.element.querySelector('.tool-content').textContent, 'vbb');
  TP.toolRuntime.catalog = async () => ({ tools: [], rejected: [] }); LIVE.announceToolsChanged('r3'); for (let i = 0; i < 6; i++) await settle();
  assert.equal(p.toolStatus().state, 'missing', 'removed on this desk → not installed, at once'); assert.deepEqual(p.state().settings, {});
  p.dispose();
});
test('hidden panel: an API 2 tool without background releases its market after 30 s hidden; an API 1 tool keeps it (as before)', async () => {
  for (const [manifest, released] of [[{ ...V2, subscriptions: ['state'] }, 1], [V1, 0], [{ ...V2, subscriptions: ['state'], background: true }, 0]]) {
    const a = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES)), ctx = deskOf([a]);
    const d = await panelFor(ctx, manifest, async () => ({ mount(c) { const off = c.subscribe('state', () => {}); return { destroy: off }; } }));
    setHidden(d.host, true); HR.checkHidden(500_000); HR.checkHidden(531_000);
    assert.equal(ctx.watches[0].released, released, manifest.apiVersion + (manifest.background ? ' background' : ''));
    setHidden(d.host, false); HR.checkHidden(532_000);
    assert.equal(ctx.watches.length, 1 + released, 'shown again → watched again');
    d.p.dispose();
  }
});

// ---- 8. Study modules (docs/TOOLS.md#studies) --------------------------------------------------------------------------------
// A module "bands" with two studies. range: (high − low) per bar, unit distance. sum2: x[i] + x[i−1] of the input series.
const MODULE = { register(host) {
  host.registerStudy({ id: 'range', label: 'Bar range', place: 'pane', input: 'bars', outputs: [['r', 'Range']], units: { r: 'distance' }, params: {}, compute: ({ bars }) => ({ r: bars.map(b => b.high - b.low) }) });
  host.registerStudy({ id: 'sum2', label: 'Two-bar sum', place: 'overlay', input: 'series', outputs: [['s', 'Sum']], units: { s: 'level' }, params: { scale: [0, 10, 1] }, compute: ({ x, p }) => ({ s: x.map((v, i) => i ? (v + x[i - 1]) * p.scale : null) }) });
  host.registerStudy({ id: 'Bad', label: 'x', place: 'pane', input: 'bars', outputs: [['r', 'R']], units: { r: 'none' }, compute: () => ({}) });
} };
const BARS = [{ start: 1, open: 10, high: 14, low: 9, close: 12, volume: 5 }, { start: 2, open: 12, high: 13, low: 11, close: 11, volume: 3 }, { start: 3, open: 11, high: 17, low: 11, close: 16, volume: 8 }];
test('study modules: registered studies compute through the study library with their units, are checked and timed, and are unregistered on removal', () => {
  const r = RS.loadStudyModule('bands', '1.0.0', MODULE);
  assert.deepEqual(r.ids, ['rt.bands.range', 'rt.bands.sum2']); assert.match(r.errors[0], /id must be a lower-case name/);
  // range: 14 − 9 = 5, 13 − 11 = 2, 17 − 11 = 6 (ticks). sum2 of closes ×1: null, 12 + 11 = 23, 11 + 16 = 27; ×2: 46, 54.
  assert.deepEqual(computeStudy('rt.bands.range', BARS).r, [5, 2, 6]);
  assert.deepEqual(computeStudy('rt.bands.sum2', BARS).s, [null, 23, 27]);
  assert.deepEqual(computeStudy('rt.bands.sum2', BARS, { p: { scale: 2 } }).s, [null, 46, 54]);
  assert.throws(() => computeStudy('rt.bands.sum2', BARS, { p: { scale: 11 } }), /scale must be a number 0–10/);
  assert.equal(outputUnit('rt.bands.range', 'r'), 'distance'); assert.match(studyDef('rt.bands.range').label, /Bar range \(tool bands 1\.0\.0\)/);
  assert.equal(Object.isFrozen(BARS[0]), false, 'the chart\'s bars are not touched (the module gets frozen copies)');
  const types = SD.syncRuntimeStudyTypes(); assert.deepEqual(types, ['lib:rt.bands.range', 'lib:rt.bands.sum2']);
  assert.equal(SD.STUDY_DEFS['lib:rt.bands.sum2'].defaults.scale, 1);
  // A module returning the wrong shape: the study shows the error.
  RS.registerRuntimeStudy('broken', '1.0.0', { id: 'short', label: 'Short', place: 'pane', input: 'bars', outputs: [['v', 'V']], units: { v: 'none' }, params: {}, compute: () => ({ v: [1] }) });
  assert.throws(() => computeStudy('rt.broken.short', BARS), /output v must have one value per bar \(3\)/);
  RS.registerRuntimeStudy('broken', '1.0.0', { id: 'nan', label: 'NaN', place: 'pane', input: 'bars', outputs: [['v', 'V']], units: { v: 'none' }, params: {}, compute: ({ bars }) => ({ v: bars.map(() => NaN) }) });
  assert.throws(() => computeStudy('rt.broken.nan', BARS), /not a number or null/);
  // A compute of 50 ms or more is stopped (clock patched: 60 ms).
  const real = performance.now; let t = 0; performance.now = () => (t += 60);
  try { RS.registerRuntimeStudy('broken', '1.0.0', { id: 'slow', label: 'Slow', place: 'pane', input: 'bars', outputs: [['v', 'V']], units: { v: 'none' }, params: {}, compute: ({ bars }) => ({ v: bars.map(() => 1) }) });
    assert.throws(() => computeStudy('rt.broken.slow', BARS), /Slow stopped: over budget \(one compute took 60 ms; limit 50 ms\)/);
    assert.throws(() => computeStudy('rt.broken.slow', BARS), /stopped: over budget/, 'stays stopped');
  } finally { performance.now = real; }
  assert.equal(RS.unregisterTool('broken'), 3); assert.equal(RS.unregisterTool('bands'), 2);
  assert.equal(studyDef('rt.bands.range'), undefined); assert.deepEqual(SD.syncRuntimeStudyTypes(), [], 'chart types removed with the module');
});
test('study modules from the catalog: trusted ones register (and draw on a chart), untrusted ones are refused, a removed one is unregistered', async () => {
  const saved = { ...TP.toolRuntime };
  const study = sha => ({ id: 'bands', title: 'Bands', version: '1.0.0', apiVersion: 2, entry: 'bundle.js', delivery: 'latest', kind: 'study', settings: [], sha256: sha, trust: 'trusted' });
  try {
    TP.toolRuntime.catalog = async () => ({ tools: [study('s1'), { ...study('s2'), id: 'evil', trust: 'untrusted' }], rejected: [] });
    TP.toolRuntime.load = async m => { assert.notEqual(m.id, 'evil', 'an untrusted module is never imported'); return MODULE; };
    await TS.refreshStudyModules();
    const rep = Object.fromEntries(TS.studyModulesReport().map(m => [m.tool, m]));
    assert.equal(rep.bands.state, 'registered'); assert.deepEqual(rep.bands.ids, ['rt.bands.range', 'rt.bands.sum2']);
    assert.equal(rep.evil.state, 'refused'); assert.match(rep.evil.errors[0], /must be installed trusted/);
    assert.ok(SD.STUDY_DEFS['lib:rt.bands.range']);
    // Drawn through the chart's library-study path (fake DOM): no error, a pane for range, an overlay for sum2.
    const { Chart } = await import('../src/desk/chart/chart.ts'); const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
    const T0 = us('2026-10-07T14:00:00Z'), tape = new Tape(4);
    [[1, 100, 1, 1], [61, 108, 2, 1], [62, 103, 4, -1], [121, 112, 3, 1]].forEach(([s, tk, z, side]) => tape.push(T0 + s * 1e6, tk, z, side, 0));
    const studies = [{ id: 'rg', type: 'lib:rt.bands.range', enabled: true, settings: { ...SD.STUDY_DEFS['lib:rt.bands.range'].defaults } }, { id: 'sm', type: 'lib:rt.bands.sum2', enabled: true, settings: { ...SD.STUDY_DEFS['lib:rt.bands.sum2'].defaults } }];
    const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 700; doc.body.append(root);
    const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [{ study: 'study:rg', height: 0.15 }], profiles: [], studies, autoScale: false, scaleView: { top: 120, tickPx: 10 } }, { requestHistory: async () => [], onConfig() {} });
    const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: ES, sessionStart: T0, tape, ready: true, version: 1 });
    c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
    const v = c.studyValues();
    assert.equal(v.rg.error, undefined, v.rg.error); assert.equal(v.sm.error, undefined, v.sm.error);
    // Minute bars: 14:00 100 (range 0), 14:01 108/103 (range 5), 14:02 112 (range 0).
    assert.deepEqual(v.rg.values.r, [0, 5, 0]);
    assert.ok(c.canvas.dataset['ovl_sm'], 'overlay drawn'); assert.ok(c.canvas.dataset['pane_rg'] !== undefined, 'pane drawn');
    // The module removed from the catalog: unregistered, the chart type gone (a saved study is kept as an unknown type).
    TP.toolRuntime.catalog = async () => ({ tools: [], rejected: [] }); await TS.refreshStudyModules();
    assert.equal(studyDef('rt.bands.range'), undefined); assert.equal(SD.STUDY_DEFS['lib:rt.bands.range'], undefined); assert.deepEqual(TS.studyModulesReport(), []);
    c.setConfig({}); c.frame(); assert.match(c.studyValues().rg.error || '', /unknown study rt\.bands\.range/, 'recomputed (the chart panel calls setConfig({}) on every registry change)');
  } finally { Object.assign(TP.toolRuntime, saved); }
});

// ---- 9. The example tools shipped for the desk check (tools/examples) ------------------------------------------------------
test('example tools: both manifests are valid API 2; bar-range computes by hand; flow-meter runs sandboxed on its declared channels', async () => {
  const fm = JSON.parse(await readFile(new URL('../tools/examples/flow-meter/manifest.json', import.meta.url), 'utf8'));
  const br = JSON.parse(await readFile(new URL('../tools/examples/bar-range/manifest.json', import.meta.url), 'utf8'));
  assert.equal(validateManifest(fm).apiVersion, 2); assert.equal(validateManifest(br).kind, 'study');
  // bar-range: ranges 14 − 9 = 5, 13 − 11 = 2, 17 − 11 = 6; average of 2: null, (5 + 2) / 2 = 3.5, (2 + 6) / 2 = 4.
  const mod = await import('../tools/examples/bar-range/bundle.js');
  assert.deepEqual(RS.loadStudyModule('bar-range', '1.0.0', mod), { ids: ['rt.bar-range.range'], errors: [] });
  assert.deepEqual(computeStudy('rt.bar-range.range', BARS, { p: { length: 2 } }), { range: [5, 2, 6], avg: [null, 3.5, 4] });
  RS.unregisterTool('bar-range');
  // flow-meter, sandboxed: prints 14:02:30 buy 2, 14:02:31 sell 1, 14:02:32 unknown 3 → buy 2, sell 1, unknown 3, delta 1.
  const a = storeOf('rithmic|CME:ESZ6', tapeOf(MINUTES)); a.bbo = { bid: 7872.75 / 0.25, bidSize: 12, ask: 7873.00 / 0.25, askSize: 7 };
  const ctx = deskOf([a]), saved = TP.toolSandbox.create; Object.assign(TP.toolSandbox, sandboxWith());
  TP.toolRuntime.code = async () => readFile(new URL('../tools/examples/flow-meter/bundle.js', import.meta.url), 'utf8');
  try {
    const d = await panelFor(ctx, { ...fm, trust: 'untrusted', sandboxed: true }, async () => { throw Error('not in the page'); }); await wait(30);
    assert.equal(d.status().state, 'running', d.status().detail);
    for (const [s, p, z, side] of [[30, 7871.00, 2, 1], [31, 7870.75, 1, -1], [32, 7870.50, 3, 0]]) a.tape.push(us('2026-10-12T14:02:' + s + 'Z'), p / 0.25, z, side, 0);
    changed(a); await wait(30);
    const text = d.text();
    for (const line of ['Buy volume: 2', 'Sell volume: 1', 'Unknown side: 3', 'Delta (known sides): 1', 'Bid 7872.75 × 12 · Ask 7873 × 7 · Last 7870.5']) assert.ok(text.includes(line), line + ' in ' + text);
    d.p.dispose();
  } finally { TP.toolSandbox.create = saved.create ?? saved; }
});

test('earlier workspace host: offered only API 1 trusted panel tools (API 2, study modules and untrusted tools are not run in its page)', async () => {
  const ts = (await import('typescript')).default;
  const code = ts.transpileModule(await readFile(new URL('../src/tools.ts', import.meta.url), 'utf8'), { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext } }).outputText;
  const { ToolHost } = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  const original = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ tools: [{ ...V1, trust: 'trusted' }, { ...V1, id: 'evil', trust: 'untrusted' }, { ...V2 }, { ...V2, id: 'mod', kind: 'study' }], rejected: [] }) });
  try { const host = new ToolHost({ replaceChildren() {} }, null, { tools: [] }, () => {}); host.render = async () => {}; await host.refresh(); assert.deepEqual(host.catalog.tools.map(t => t.id), ['session-summary']); }
  finally { globalThis.fetch = original; }
});

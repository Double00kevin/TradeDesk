// GPT FIX10 review (Oct 13): after a reopened replay replaces session X (replay-1 → replay-3),
//  1. a Replay control already ACTIVE on X — kept open across the restart, not the one whose Reopen was clicked — kept
//     showing replay-1's clock and its Play/Pause/Seek targeted "replay-1|…";
//  2. a chart moved to the same instrument of the replacement lost its horizontal view: follow turned back on and the
//     footprint spacing reset to 96 (Chart.setStore is an instrument-switch initialisation).
// Runs the actual panel / chart code on a minimal in-process DOM (tests/helpers/fake-dom.mjs). No browser: the
// rendered result is covered by the normal-UI browser test (runtime evidence), not here.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';

const { doc } = installFakeDom();
const { createReplayPanel } = await import('../src/desk/panels/replay-panel.ts');
const { fmtReplayTime } = await import('../src/desk/replay-time.ts');
const { Chart } = await import('../src/desk/chart/chart.ts');
const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
const { Tape } = await import('../src/core/tape.mjs');

const A = 'CME:ESZ6', B = 'CME:NQZ6', T0 = 1791822000000000; // 2026-10-12 16:20:00 UTC
const replay = (group, clockS, extra = {}) => ({ group, ids: [group + '|' + A, group + '|' + B], keys: [A, B], source: 'sim', fromUs: T0, toUs: T0 + 3600e6, firstUs: T0 + 1e6, clockUs: T0 + clockS * 1e6, state: 'paused', replaced: [], ...extra });
const tick = () => new Promise(r => setImmediate(r));

function deskContext(replays) {
  const listeners = new Set(), requests = [], linked = [];
  const ctx = {
    requests, linked,
    stores: { status: { replays }, onStatus(fn) { listeners.add(fn); return () => listeners.delete(fn); } },
    conn: {
      onState() { return () => {}; },
      async request(cmd, body) {
        requests.push({ cmd, ...body });
        if (cmd === 'replay-saved') return { saved: [] };
        if (cmd === 'replay-catalog') return { catalog: [] };
        if (cmd === 'replay-info') return { coverage: {} };
        if (cmd === 'replay') { const r = ctx.stores.status.replays.find(x => body.id.startsWith(x.group + '|')); if (!r) throw Error('no replay ' + body.id); return { clockUs: body.action === 'seek' ? body.value : r.clockUs, state: body.action === 'play' ? 'playing' : 'paused' }; }
        throw Error('unexpected ' + cmd);
      },
    },
    setLinked(...a) { linked.push(a); }, openPanel() {},
    emit(replays) { ctx.stores.status = { replays }; for (const fn of listeners) fn(ctx.stores.status); },
  };
  return ctx;
}
function mount(ctx, group) {
  const p = createReplayPanel(ctx, { group }, doc, () => {});
  doc.body.append(p.element);
  const q = sel => p.element.querySelector(sel);
  return { p, q, clock: () => q('.replay-clock')?.textContent || '', head: () => q('.replay-section-head')?.textContent || '' };
}
const commandsSince = (ctx, n) => ctx.requests.slice(n).filter(r => r.cmd === 'replay').map(r => r.action + ' ' + r.id);

test('Replay controls already showing a session follow exactly that session\'s replacement (clock, Play/Pause/Seek)', async () => {
  const X1 = replay('replay-1', 20), Y = replay('replay-2', 30);
  const ctx = deskContext([X1, Y]);
  const c1 = mount(ctx, 'replay-1'), c2 = mount(ctx, 'replay-1'), cy = mount(ctx, 'replay-2'), gone = mount(ctx, 'replay-1');
  await tick(); await tick();
  for (const c of [c1, c2, gone]) { assert.match(c.head(), /replay-1/); assert.equal(c.clock().slice(0, 23), fmtReplayTime(X1.clockUs, 'local')); }
  assert.match(cy.head(), /replay-2/);
  gone.p.dispose(); // a control closed (or its workspace loaded away) before the reopen

  // The desk restarts: X is not open; Y was reopened earlier as itself (unchanged here). Nothing replaces X yet.
  ctx.emit([Y]);
  assert.match(c1.head(), /replay-1/); assert.match(c2.head(), /replay-1/);

  // X is reopened through ANOTHER control (replay-3 replaces replay-1); an unrelated replay replaces replay-9.
  const X3 = replay('replay-3', 50, { replaced: ['replay-1'] }), Z = replay('replay-5', 70, { replaced: ['replay-9'] });
  ctx.emit([Y, X3, Z]);
  for (const c of [c1, c2]) {
    assert.match(c.head(), /replay-3/, 'the active control shows the replacing session');
    assert.equal(c.clock().slice(0, 23), fmtReplayTime(X3.clockUs, 'local'));
    assert.deepEqual([...c.p.element.querySelectorAll('.replay-link')].map(s => s.getAttribute('data-id')), X3.ids);
  }
  assert.match(cy.head(), /replay-2/, 'another session of the same instruments is not adopted');
  assert.equal(cy.clock().slice(0, 23), fmtReplayTime(Y.clockUs, 'local'));
  assert.match(gone.head(), /replay-1/, 'a disposed control does nothing');
  assert.equal(ctx.linked.length, 0, 'no link broadcast');

  // Controls of both panels now target replay-3; Y's control still targets replay-2.
  let n = ctx.requests.length;
  c2.q('.replay-play').click(); c2.q('.replay-pause').click();
  c1.q('.replay-play').click(); cy.q('.replay-play').click();
  await tick();
  assert.deepEqual(commandsSince(ctx, n), ['play replay-3|' + A, 'pause replay-3|' + A, 'play replay-3|' + A, 'play replay-2|' + A]);
  n = ctx.requests.length;
  [...c1.p.element.querySelectorAll('.replay-step')].find(b => b.getAttribute('data-step') === '+10 s').click(); c2.q('.replay-progress').dispatchEvent({ type: 'click', clientX: 150 });
  await tick();
  assert.deepEqual(commandsSince(ctx, n), ['step replay-3|' + A, 'seek replay-3|' + A]);
  assert.equal(ctx.requests.at(-1).value, X3.fromUs + (X3.toUs - X3.fromUs) / 2, 'seek inside the replacing replay\'s range');

  // The replacement's clock keeps updating both controls.
  ctx.emit([Y, { ...X3, clockUs: X3.clockUs + 5e6, state: 'playing' }, Z]);
  for (const c of [c1, c2]) { assert.equal(c.clock().slice(0, 23), fmtReplayTime(X3.clockUs + 5e6, 'local')); assert.equal(c.q('.replay-state').textContent, 'playing'); }
  for (const c of [c1, c2, cy]) c.p.dispose();
});

test('a Replay control whose session is replaced twice (two restarts) follows the latest replacement only', async () => {
  const ctx = deskContext([replay('replay-1', 20)]);
  const c = mount(ctx, 'replay-1'); await tick(); await tick();
  ctx.emit([]); ctx.emit([replay('replay-3', 40, { replaced: ['replay-1'] })]);
  assert.match(c.head(), /replay-3/);
  ctx.emit([]); ctx.emit([replay('replay-4', 60, { replaced: ['replay-3', 'replay-1'] })]);
  assert.match(c.head(), /replay-4/);
  // A newer replay of the same instruments that does not name this lineage is never adopted.
  ctx.emit([]); ctx.emit([replay('replay-6', 80, { replaced: ['replay-2'] })]);
  assert.match(c.head(), /replay-4/);
  c.p.dispose();
});

// ---- chart: same-instrument retarget keeps the horizontal view ------------------------------------------------
function store(id, firstMin, bars) {
  const tape = new Tape(1 << 12);
  for (let i = 0; i < bars; i++) for (let k = 0; k < 3; k++) tape.push(T0 + (firstMin + i) * 60e6 + k * 10e6, 96000 + (i % 7) * 4 + k, 1 + k, k % 2 ? 1 : -1);
  return { id, ready: true, resets: 0, version: 1, heatVersion: 0, signalsVersion: 0, sessionStart: T0 - 3600e6, tape, inst: { key: A, exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, last: 24000, fine: [], coarse: [], fineBase: 0, coarseBase: 0, bids: new Map(), asks: new Map(), profile: new Map(), session: { index: 0, volume: 0, buy: 0, sell: 0, unknown: 0, trades: 0, largest: 0, pv: 0, high: null, low: null, open: null }, signals: new Map(), replayAt: null, bbo: { bid: null, bidSize: 0, ask: null, askSize: 0 }, stats: {}, corrections: { log: [] }, bidsN: new Map(), asksN: new Map(), profileVersion: 0, tradesVersion: 1 };
}
function chart(style = 'footprint') {
  const root = doc.createElement('div'); doc.body.append(root);
  const config = { ...defaultChartConfig(), style, autoScale: false, scaleView: { top: 96400, tickPx: 8 }, historyDays: 0, drawings: [{ id: 'd1', type: 'hline', points: [{ time: T0, tick: 96040 }] }] };
  return new Chart(root, config, { requestHistory: async () => [], onConfig() {} });
}
const sync = c => c.syncData(); // the chart's own data step (private in TS; the same body the frame runs)

test('a chart moved to the same instrument of a replacing replay keeps zoom, pan (time at the right edge) and follow off', async () => {
  const c = chart('footprint');
  c.setStore(store('replay-1|' + A, 0, 40)); sync(c);
  assert.equal(c.view.spacing, 96); // first data on a footprint (instrument-switch rule, unchanged)
  // The user zooms and pans back: follow off, bar 7's time at the right edge.
  c.view.spacing = 143; c.view.follow = false; c.view.rightIndex = 7.25;
  const timeAtRight = c.bars[7].start;
  // Reopened: the replacing replay's store holds 10 more early minutes, so bar indices shift by 10.
  c.setStore(store('replay-3|' + A, -10, 50), { keepView: true }); sync(c);
  assert.equal(c.view.follow, false);
  assert.equal(c.view.spacing, 143);
  assert.equal(c.bars[Math.floor(c.view.rightIndex)].start, timeAtRight, 'same time at the right edge');
  assert.equal(c.view.rightIndex, 17.25);
  // Manual price scale and drawings stay as they were.
  assert.equal(c.config.autoScale, false); assert.deepEqual(c.config.scaleView, { top: 96400, tickPx: 8 });
  assert.equal(c.config.drawings.length, 1);
  // New bars of the replacing replay do not move a view that does not follow.
  const s = c.store; for (let k = 0; k < 3; k++) s.tape.push(T0 + 41 * 60e6 + k * 1e6, 96004, 1, 1); s.version++; sync(c);
  assert.equal(c.view.rightIndex, 17.25);
  c.dispose();
});

test('a following chart keeps following, its zoom kept; an ordinary instrument switch still resets follow and footprint spacing', async () => {
  const c = chart('footprint');
  c.setStore(store('replay-1|' + A, 0, 40)); sync(c); c.view.spacing = 60;
  assert.equal(c.view.follow, true);
  c.setStore(store('replay-3|' + A, 0, 45), { keepView: true }); sync(c);
  assert.equal(c.view.follow, true); assert.equal(c.view.spacing, 60);
  assert.ok(Math.abs(c.view.rightIndex - (44 + c.config.rightMargin / 60)) < 1e-9, 'right edge at the latest bar');
  // Ordinary switch (no keepView): unchanged behaviour.
  c.view.spacing = 143; c.view.follow = false;
  c.setStore(store('replay-3|' + B, 0, 30)); sync(c);
  assert.equal(c.view.follow, true); assert.equal(c.view.spacing, 96);
  c.dispose();
});

test('a right-edge time inside history is placed when the replacing store\'s history arrives', async () => {
  // 1-minute history rows for the hour before the replay's first live minute: [.., .., .., kind, startUs, endUs, o, h, l, c, vol, trades, buy, sell]
  const rows = []; for (let i = 0; i < 60; i++) { const st = T0 - (60 - i) * 60e6; rows.push([0, 0, 0, 'minute', st, st + 60e6, 24000, 24002, 23999, 24001, 10, 3, 5, 5]); }
  let release; const gate = new Promise(r => { release = r; });
  const root = doc.createElement('div'); doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), autoScale: false, scaleView: { top: 24100, tickPx: 8 }, historyDays: 3 }, { requestHistory: async () => { await gate; return rows; }, onConfig() {} });
  c.setStore(store('replay-1|' + A, 0, 20)); sync(c);
  release(); await new Promise(r => setTimeout(r, 5));
  assert.equal(c.bars.length, 80);
  c.view.follow = false; c.view.spacing = 30; c.view.rightIndex = 25.5; const t = c.bars[25].start; // inside history
  let release2; const gate2 = new Promise(r => { release2 = r; });
  c.host.requestHistory = async () => { await gate2; return rows; };
  c.setStore(store('replay-3|' + A, 0, 20), { keepView: true }); sync(c);
  assert.equal(c.bars.length, 20); // history not back yet: the time is not in the bars
  release2(); await new Promise(r => setTimeout(r, 5));
  assert.equal(c.bars.length, 80);
  assert.equal(c.view.rightIndex, 25.5); assert.equal(c.bars[25].start, t, 'the same time at the right edge once history is back');
  assert.equal(c.view.spacing, 30); assert.equal(c.view.follow, false);
  c.dispose();
});

test('a chart zoomed or panned past its last (or before its first) bar draws without throwing', () => {
  // Found in the FIX11 normal-UI run (mouse zoom anchored right of the data): drawSessionBreaks read bars[a - 1] past the end
  // and threw on every frame. Pre-existing; the frame loop logged the error and the chart drew nothing.
  for (const style of ['candles', 'footprint', 'bars', 'line', 'heatmap']) {
    const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
    const c = new Chart(root, { ...defaultChartConfig(), style, historyDays: 0, bubbles: { ...defaultChartConfig().bubbles, enabled: true }, stats: { ...defaultChartConfig().stats, enabled: true } }, { requestHistory: async () => [], onConfig() {} });
    c.setStore(store('replay-1|' + A, 0, 20)); c.frame();
    assert.equal(c.bars.length, 20, style);
    for (const right of [c.bars.length + 200, c.bars.length + 3, -50]) {
      c.view.follow = false; c.view.rightIndex = right; c.dirty = true;
      assert.doesNotThrow(() => c.frame(), style + ' right ' + right);
      assert.equal(c.rendered.rightIndex, right);
    }
    c.dispose();
  }
});

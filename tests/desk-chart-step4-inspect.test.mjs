// PROJECT ordered-plan step 4, part 3 — inspection: linked crosshairs, the Inspector panel and hover details, the
// higher-timeframe overlay (F07.04–F07.06). Rules: docs/CHART.md#inspection. Expected values worked by hand in the comments.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';

const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const T0 = us('2026-10-07T14:00:00Z'); // 09:00 CDT

async function chartOf(trades, extra = {}, inst = ES, id = 'sim|CME:ESZ6') {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(4); for (const [s, tick, size, side, flags] of trades) tape.push(T0 + s * 1e6, tick, size, side, flags ?? 0);
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const events = { cross: [], inspect: [] };
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 120, tickPx: 10 }, ...extra },
    { requestHistory: async () => [], onConfig() {}, onCrosshair: (t, at) => events.cross.push([t, at]), onInspect: i => events.inspect.push(i) });
  const store = new MarketStore(id);
  Object.assign(store, { inst, sessionStart: T0, tape, ready: true, version: 1 });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  return { c, events, store };
}

// Bar 0 (14:00): 100 ×3 buy, 102 ×7 sell (largest), 101 ×2 no side, a cancelled 110 ×50 — Vol 12, buy 3, sell 7, no side 2, Δ −4.
// Bar 1 (14:01): 104 ×2 buy, 104 ×2 buy (same time and side: one order) — Vol 4.
const TRADES = [[1, 100, 3, 1], [2, 102, 7, -1], [3, 101, 2, 0], [4, 110, 50, 1, FLAG.CANCELLED], [61, 104, 2, 1], [61, 104, 2, 1]];

test('inspection record by hand: values, unknown sides, source, as-of, quality, study values and execution detail', async () => {
  const { c } = await chartOf(TRADES, { studies: [{ id: 'v', type: 'vwap', enabled: true, settings: { bands: [] } }, { id: 's', type: 'sma', enabled: true, settings: { length: 2 } }], bubbles: { enabled: false, threshold: 5, scale: 1, showText: true } });
  try {
    c.clock = () => T0 + 90e6; // 14:01:30: bar 1 still forming
    const x = c.inspect(0);
    assert.deepEqual([x.market, x.spec, x.open, x.high, x.low, x.close, x.volume, x.buy, x.sell, x.noSide, x.delta, x.trades, x.orders, x.durationUs, x.state, x.source, x.asOfUs, x.quality],
      ['CME:ESZ6', '1m', 100, 102, 100, 101, 12, 3, 7, 2, -4, 3, 3, 60e6, 'complete', 'tick tape', T0 + 3e6, ['1 corrected']]);
    // VWAP after bar 0: (100×3 + 102×7 + 101×2) / 12 = 1216 / 12 = 101.333… ticks; SMA(2) not yet (one close).
    assert.deepEqual(x.studies.map(s => s.label), ['VWAP', 'SMA 2']);
    assert.ok(Math.abs(x.studies[0].values[0][1] - 1216 / 12) < 1e-9); assert.equal(x.studies[1].values[0][1], null);
    // Execution: the largest uncancelled print is 102 ×7 sell at 14:00:02; prints ≥ 5: one (the cancelled 50 does not count) of 3.
    assert.deepEqual(x.execution, { largest: { size: 7, tick: 102, side: -1, time: T0 + 2e6 }, threshold: 5, atOrAbove: 1, prints: 3 });
    const y = c.inspect(1);
    // Bar 1: SMA(2) = (101 + 104) / 2 = 102.5; VWAP (1216 + 416) / 16 = 102; one aggressive order; forming.
    assert.deepEqual([y.state, y.orders, y.studies[1].values[0][1], y.studies[0].values[0][1]], ['forming', 1, 102.5, 102]);
    // The html names the unknowns and formats prices: 101.333… ticks × 0.25 = 25.33.
    const { inspectionHtml } = await import('../src/desk/chart/inspect.ts');
    const html = inspectionHtml(x, u => String((u - T0) / 1e6));
    assert.match(html, /Vol 12 · buy 3 · sell 7 · no side 2 · Δ -4/);
    assert.match(html, /VWAP: 25\.33/);
    assert.match(html, /largest print 7 @ 25\.50 sell 2 · 1 of 3 prints ≥ 5/);
  } finally { c.dispose(); }
});

test('history bars: unknown sides stay unknown, no trade detail, minute-history source and quality', async () => {
  const { inspectBar } = await import('../src/desk/chart/inspect.ts');
  const { Bar } = await import('../src/desk/bars.ts');
  const b = new Bar(); b.history = true; b.noAggressor = true; b.fpMissing = true; b.orders = null; b.start = T0; b.end = T0 + 60e6; b.open = 1; b.high = 3; b.low = 1; b.close = 2; b.volume = 9; b.trades = 4;
  const x = inspectBar({ bar: b, index: 0, market: 'CME:ESZ6', spec: '1m', state: 'complete', tape: null, tickSize: 0.25, decimals: 2, replayClockUs: T0 + 90e6, durationUs: null, studies: [], threshold: 5, periodBars: false });
  assert.deepEqual([x.buy, x.sell, x.noSide, x.delta, x.orders, x.source, x.asOfUs, x.replayClockUs, x.quality, x.execution],
    [null, null, null, null, null, 'minute history', T0 + 60e6, T0 + 90e6, ['missing minute profile', 'no aggressor sides'], null]);
});

test('linked crosshair: the price only between charts of the same instrument; outside the bars "no bar at this time"; hover emits the inspection', async () => {
  const a = await chartOf(TRADES);
  try {
    const { c, events } = a, W = c.layout.plot.w;
    c.hover = { x: W - 10, y: 100 }; c.renderOverlay(); // bar 1 (the newest, at the right), tick 120 − 10 = 110
    const [time, at] = events.cross.at(-1);
    assert.deepEqual([at.key, at.tick, events.inspect.at(-1).index], ['CME:ESZ6', 110, 1]);
    assert.ok(time >= T0 + 60e6 && time < T0 + 120e6);
    // Same instrument: draws the price too; another instrument: the time only.
    c.setCrosshairTime(time, { key: 'CME:ESZ6', tick: 110 }); assert.equal(c.overlay.dataset.linkedTick, '110');
    c.setCrosshairTime(time, { key: 'CME:NQZ6', tick: 110 }); assert.equal(c.overlay.dataset.linkedTick, '');
    c.hover = null; c.renderOverlay(); assert.notEqual(c.overlay.dataset.linkedX, 'none');
    // A linked time an hour later than this chart's bars: said, not placed on the newest bar.
    c.setCrosshairTime(T0 + 3600e6, { key: 'CME:NQZ6', tick: 1 }); c.renderOverlay(); assert.equal(c.overlay.dataset.linkedX, 'none');
    // Pointer leaves: null crosshair and null inspection.
    assert.equal(events.cross.at(-1)[0], null); assert.equal(events.inspect.at(-1), null);
    // Hover details on: the tooltip carries the inspection (bar 1).
    c.config.hoverDetail = true; c.hover = { x: W - 10, y: 100 }; c.renderOverlay();
    assert.equal(c.tooltip.dataset.detail, '1'); assert.match(c.tooltip.innerHTML, /Vol 4 · buy 4 · sell 0 · no side 0 · Δ \+4/);
  } finally { a.c.dispose(); }
});

test('Inspector panel shows the last inspection of its link group and keeps it when the pointer leaves', async () => {
  installFakeDom();
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createInspectorPanel } = await import('../src/desk/panels/inspector-panel.ts');
  const ctx = new DeskContext({}, {});
  const p = createInspectorPanel(ctx, { link: 'blue' }, document, () => {});
  const info = { market: 'CME:ESZ6', spec: '1m', index: 0, start: T0, end: T0 + 3e6, open: 100, high: 102, low: 100, close: 101, tickSize: 0.25, decimals: 2, volume: 12, buy: 3, sell: 7, noSide: 2, delta: -4, trades: 3, orders: 3, durationUs: 60e6,
    state: 'complete', source: 'tick tape', asOfUs: T0 + 3e6, replayClockUs: null, quality: [], studies: [], execution: null };
  ctx.setInspect('green', { ...info, market: 'CME:NQZ6' }); // another group: not shown
  assert.equal(p.element.querySelector('.inspector-body').dataset.market, undefined);
  ctx.setInspect('blue', info); ctx.setInspect('blue', null);
  const body = p.element.querySelector('.inspector-body');
  // 14:00:00 UTC = 09:00:00.000 CDT on 10-07.
  assert.equal(body.dataset.market, 'CME:ESZ6'); assert.match(body.innerHTML, /^<b>CME:ESZ6 · 1m · 09:00:00\.000 10-07<\/b> \(complete\)/);
  assert.deepEqual(p.state(), { link: 'blue' });
  p.dispose();
});

test('higher-timeframe overlay: forming candle from the bars so far, newest N, prior candle extended; complete once the period ends', async () => {
  // One-minute bars over 14:50–15:20 (09:50–10:20 CDT), hourly HTF from the session open (17:00 CDT, so hours at :00).
  const trades = [[-600, 100, 1, 1], [-300, 108, 1, 1], [-60, 96, 1, 1], [0, 101, 1, 1], [600, 110, 1, 1], [1200, 99, 1, 1]];
  const { c } = await chartOf(trades, { studies: [{ id: 'h', type: 'htf', enabled: true, settings: { seconds: 3600, mode: 'vertical', limit: 1, extendPrior: true } }] });
  try {
    c.clock = () => T0 + 1200e6 + 1e6; c.invalidate(); c.frame();
    // Hour 13:00Z (08:00 CDT): 100, 108, 96 → O100 H108 L96 C96 (complete); hour 14:00Z: 101, 110, 99 → forming at 14:20.
    // Limit 1: only the newest is listed; its high is 110 (no later data exists to reveal).
    assert.deepEqual(JSON.parse(c.canvas.dataset.htf_h), [[T0, 101, 110, 99, 99, true]]);
    c.clock = () => T0 + 3600e6; c.invalidate(); c.frame();
    assert.equal(JSON.parse(c.canvas.dataset.htf_h)[0][5], false);
    c.setConfig({ studies: [{ id: 'h', type: 'htf', enabled: true, settings: { seconds: 3600, mode: 'boxes', limit: 0 } }] }); c.frame();
    assert.deepEqual(JSON.parse(c.canvas.dataset.htf_h).map(x => x.slice(0, 5)), [[T0 - 3600e6, 100, 108, 96, 96], [T0, 101, 110, 99, 99]]);
  } finally { c.dispose(); }
});

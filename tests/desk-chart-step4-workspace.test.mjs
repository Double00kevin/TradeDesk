// PROJECT ordered-plan step 4, part 4 — profile columns and panes, templates (replace / merge / placeholders), preset slots,
// shortcut sets, themes and export (F19.02–F19.06). Rules: docs/CHART.md#workspace-objects. Expected values by hand.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';

const T = await import('../src/desk/templates.ts');
const us = iso => Date.parse(iso) * 1000;

test('templates: replace takes the template\'s settings (drawings stay out); merge adds only missing studies, panes and columns; unknown studies kept as placeholders', async () => {
  installFakeDom();
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const cur = { ...defaultChartConfig(), studies: [{ id: 'vwap-1', type: 'vwap', enabled: true, settings: { bands: [1, 2] } }, { id: 'e1', type: 'ema', enabled: true, settings: { length: 20 } }],
    panes: [{ study: 'volume', height: 0.16 }], profiles: [{ column: 'session', width: 90 }], drawings: [{ id: 'd' }], style: 'candles' };
  const tpl = { style: 'footprint', studies: [{ id: 'e1', type: 'ema', enabled: true, settings: { length: 20 } }, { id: 'e2', type: 'ema', enabled: true, settings: { length: 50 } }, { id: 'x', type: 'deepwall', enabled: true, settings: { k: 1 } }],
    panes: [{ study: 'volume', height: 0.2 }, { study: 'cvd', height: 0.16 }], profiles: [{ column: 'tpo', width: 130 }], drawings: [{ id: 'other' }] };
  const known = t => t !== 'deepwall';
  const r = T.templatePatch(cur, tpl, 'replace', known);
  // Replace: style footprint, the template's three studies (deepwall disabled, flagged), panes and columns; no drawings key.
  assert.deepEqual([r.patch.style, r.patch.studies.map(s => [s.id, s.enabled, !!s.placeholder]), r.patch.panes.length, r.patch.profiles, 'drawings' in r.patch, r.unknown],
    ['footprint', [['e1', true, false], ['e2', true, false], ['x', false, true]], 2, [{ column: 'tpo', width: 130 }], false, ['deepwall']]);
  const m = T.templatePatch(cur, tpl, 'merge', known);
  // Merge: EMA 20 already there (same type and settings) → not added; EMA 50 and the placeholder added; cvd pane and tpo column added;
  // the volume pane keeps the chart's height; style not in the patch.
  assert.deepEqual([m.patch.studies.map(s => s.type + (s.settings.length ?? '')), m.patch.panes, m.patch.profiles.map(p => p.column), 'style' in m.patch],
    [['vwap', 'ema20', 'ema50', 'deepwall'], [{ study: 'volume', height: 0.16 }, { study: 'cvd', height: 0.16 }], ['session', 'tpo'], false]);
  // The template body never holds drawings or the manual price view.
  const body = T.templateBody({ ...cur, scaleView: { top: 1, tickPx: 2 } });
  assert.deepEqual(['drawings' in body, 'drawingsByMarket' in body, 'scaleView' in body, body.style], [false, false, false, 'candles']);
});

test('preset slots and toggle memory; shortcut sets: conflicts and reserved keys refused, unknown actions dropped', async () => {
  assert.deepEqual(T.readPresetSlot({ template: 'Scalp', mode: 'toggle', label: '  Scalp OF  ' }), { template: 'Scalp', mode: 'toggle', label: 'Scalp OF' });
  assert.deepEqual(T.readPresetSlot({ template: 'A very long name here', mode: 'x' }), { template: 'A very long name here', mode: 'replace', label: 'A very long ' });
  assert.equal(T.readPresetSlot({ mode: 'merge' }), null);
  const cur = { style: 'candles', studies: [{ id: 'a' }], panes: [], drawings: [{ id: 'keep' }] };
  // Toggle remembers the keys the template sets, as the chart had them — never the drawings.
  assert.deepEqual(T.rememberFor(cur, { style: 'footprint', studies: [], drawings: [] }), { style: 'candles', studies: [{ id: 'a' }] });
  installFakeDom();
  const { defaultKeymap } = await import('../src/desk/chart/chart.ts');
  let km = defaultKeymap();
  assert.deepEqual(T.assignShortcut(km, 'fitAll', 'a'), { error: 'a is already used by "Auto scale"' });
  assert.deepEqual(T.assignShortcut(km, 'screenshot', 'Delete'), { error: 'Delete is reserved (drawing editing and dialogs)' });
  const r = T.assignShortcut(km, 'fitAll', 'x'); km = r.keymap;
  assert.deepEqual([km.x, km.f], ['fitAll', undefined]); // the action's old key is released
  assert.deepEqual(T.readShortcuts({ keymap: { q: 'preset:P1', z: 'launchMissiles', Escape: 'latest' } }, {}), { keymap: { q: 'preset:P1' }, problems: ['shortcut z: unknown action launchMissiles', 'shortcut Escape is reserved'] });
  assert.deepEqual(T.readShortcuts(null, { f: 'fitAll' }).keymap, { f: 'fitAll' });
});

test('themes: contrast ratio and colour distance by hand; the built-in themes pass; a bad custom theme is reported', async () => {
  installFakeDom();
  const th = await import('../src/desk/theme.ts');
  assert.equal(th.contrastRatio('#000000', '#ffffff'), 21);
  // WCAG reference pair: #767676 on white is 4.54 : 1, #777777 4.48 : 1.
  assert.equal(th.contrastRatio('#767676', '#ffffff').toFixed(2), '4.54'); assert.equal(th.contrastRatio('#777777', '#ffffff').toFixed(2), '4.48');
  assert.equal(th.colorDistance('#00ff00', '#00f000'), 15);
  for (const t of th.BUILTIN_THEMES) assert.deepEqual(th.themeAudit(t), [], t.name);
  const bad = th.themeAudit({ name: 'x', ...th.DEEP_LIGHT, text: '#777777', panelBg: '#ffffff', chartBg: '#ffffff', candleUp: '#00ff00', candleDown: '#00f000' });
  assert.deepEqual(bad, ['text on panelBg: contrast 4.48 : 1 (below 4.5 : 1)', 'text on chartBg: contrast 4.48 : 1 (below 4.5 : 1)', 'candleUp and candleDown are too close (RGB distance 15, below 60)']);
  // Every theme carries the semantic unknown colour.
  assert.ok(th.BUILTIN_THEMES.every(t => typeof t.unknown === 'string'));
});

test('export: CSV of bars by hand (unknown sides empty, empty bricks without prices); caption text', async () => {
  installFakeDom();
  const { Bar } = await import('../src/desk/bars.ts');
  const { barsCsv, captionText } = await import('../src/desk/chart/export.ts');
  const a = new Bar(); a.add(us('2026-10-07T14:00:01Z'), 26000, 3, 1); a.add(us('2026-10-07T14:00:02Z'), 26004, 2, 0); a.start = us('2026-10-07T14:00:00Z');
  const h = new Bar(); h.history = true; h.noAggressor = true; h.start = us('2026-10-07T13:59:00Z'); h.end = us('2026-10-07T14:00:00Z'); h.open = h.high = h.low = h.close = 26001; h.volume = 7; h.trades = 2;
  const e = new Bar(); e.start = us('2026-10-07T14:00:03Z'); e.open = 26008; e.close = 26008; // an empty Renko brick
  const csv = barsCsv([h, a, e], 0, 2, { tickSize: 0.25, decimals: 2, exchange: 'CME', state: i => i === 2 ? 'forming' : 'complete', periodBars: false }).split('\n');
  // 26000 × 0.25 = 6500.00, 26004 → 6501.00, 26001 → 6500.25; 14:00:00Z = 09:00:00 CDT.
  assert.deepEqual(csv, ['start_utc,end_utc,start_exchange,open,high,low,close,volume,buy,sell,no_side,trades,state,source',
    '2026-10-07T13:59:00.000Z,2026-10-07T14:00:00.000Z,2026-10-07 08:59:00,6500.25,6500.25,6500.25,6500.25,7,,,,2,complete,minute history',
    '2026-10-07T14:00:00.000Z,2026-10-07T14:00:02.000Z,2026-10-07 09:00:00,6500.00,6501.00,6500.00,6501.00,5,3,0,2,2,complete,tick tape',
    '2026-10-07T14:00:03.000Z,,2026-10-07 09:00:03,,,,,0,0,0,0,0,forming,tick tape', '']);
  assert.equal(captionText({ instrument: 'CME:ESZ6', spec: '1m', zone: 'CME exchange', dataUs: us('2026-10-12T16:58:00Z'), exchange: 'CME', note: ' open drive ', replay: true }),
    'CME:ESZ6 · 1m · CME exchange time · replay at 2026-10-12 11:58:00 CME · open drive · TradeDesk');
  assert.equal(captionText({ instrument: 'X', spec: '5m', zone: 'UTC', dataUs: null, exchange: 'CME', replay: false }), 'X · 5m · UTC time · no data time · TradeDesk');
});

test('profile columns and panes: drag edges to resize (clamped), move, set, remove; the context menu names the part', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = new Tape(4); tape.push(us('2026-10-07T14:00:01Z'), 100, 1, 1, 0);
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  let saved = 0;
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, studies: [], panes: [{ study: 'volume', height: 0.2 }, { study: 'cvd', height: 0.1 }], profiles: [{ column: 'session', width: 90 }, { column: 'delta', width: 80 }] }, { requestHistory: async () => [], onConfig: () => saved++ });
  const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: tape.time[0], tape, ready: true, version: 1 });
  c.setStore(store); c.frame();
  try {
    const L = c.layout;
    // Layout: plot 900 − 66 − 170 = 664 wide; columns at 730 (session) and 820 (delta). Panes 100 px and 50 px above the 22 px time axis.
    assert.deepEqual([L.plot.w, L.profiles.map(r => r.x), L.panes.map(r => [r.y, r.h])], [664, [730, 820], [[328, 100], [428, 50]]]);
    assert.deepEqual(c.edgeAt(731, 50), { col: 0 }); assert.deepEqual(c.edgeAt(300, 427), { pane: 1 }); assert.equal(c.edgeAt(300, 300), null);
    // Drag the delta column's left edge 30 px left: 80 + 30 = 110; then far right: clamped at 40.
    c.pointerDown({ offsetX: 820, offsetY: 50, pointerId: 1 }); c.pointerMove({ offsetX: 790, offsetY: 50 }); c.pointerUp({ pointerId: 1 });
    assert.equal(c.config.profiles[1].width, 110); assert.equal(saved, 1);
    c.pointerDown({ offsetX: c.layout.profiles[1].x, offsetY: 50, pointerId: 1 }); c.pointerMove({ offsetX: c.layout.profiles[1].x + 300, offsetY: 50 }); c.pointerUp({ pointerId: 1 });
    assert.equal(c.config.profiles[1].width, 40);
    // Drag the volume pane's top edge 50 px up: 0.2 + 50 / 500 = 0.3.
    c.frame(); const y0 = c.layout.panes[0].y;
    c.pointerDown({ offsetX: 300, offsetY: y0, pointerId: 1 }); c.pointerMove({ offsetX: 300, offsetY: y0 - 50 }); c.pointerUp({ pointerId: 1 });
    assert.ok(Math.abs(c.config.panes[0].height - 0.3) < 1e-9);
    c.moveColumn(0, 1); assert.deepEqual(c.config.profiles.map(p => p.column), ['delta', 'session']);
    c.setColumnWidth(1, 1000); assert.equal(c.config.profiles[1].width, 400);
    c.movePane(1, -1); assert.deepEqual(c.config.panes.map(p => p.study), ['cvd', 'volume']);
    c.setPaneHeight(0, 0.01); assert.equal(c.config.panes[0].height, 0.05);
    c.removePane(0); c.removeColumn(0); assert.deepEqual([c.config.panes.map(p => p.study), c.config.profiles.map(p => p.column)], [['volume'], ['session']]);
    c.frame(); const P = c.layout;
    assert.deepEqual(c.partAt(P.profiles[0].x + 5, 40), { column: 0, pane: null }); assert.deepEqual(c.partAt(100, P.panes[0].y + 5), { column: null, pane: 0 });
  } finally { c.dispose(); }
});

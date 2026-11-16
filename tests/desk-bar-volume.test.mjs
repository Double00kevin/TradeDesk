// Volume pane on a market with bar volume but no individual trades (Schwab stocks, ETFs and futures; Kevin, 2026-11-16).
// The hub held Schwab's one-minute bar volumes ('MB' lines) but never sent them to the browser, and the chart's live bars are
// built from last-price prints of size 0, so the pane was empty and the chart wrote "Disabled — Volume needs individual
// trades". Expected numbers are written here by hand. Synthetic fixtures only: not acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { capabilityMatrix, featureState } from '../src/core/capabilities.mjs';
import { volumeSeries, minuteVolumeBars } from '../src/core/volumestudy.mjs';
import { makeInstrument } from '../src/core/instrument.mjs';
import { Market } from '../server/desk/market.mjs';

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
const SPY = { key: 'US:SPY', exchange: 'US', symbol: 'SPY', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD', type: 'ETF' };
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const T0 = us('2026-10-07T14:00:00Z'); // 10:00 New York, a whole minute and a whole 5 minutes

test('minuteVolumeBars: a tape bar takes the sum of its minutes; no minute yet = unknown (never 0); history bars are left alone; a joined bar adds only the minutes after the first loaded print', () => {
  const minutes = new Map([[T0, 100], [T0 + MIN, 200], [T0 + 3 * MIN, 50], [T0 + 5 * MIN, 0]]);
  const hist = { start: T0 - 5 * MIN, open: 1, close: 2, volume: 900, buy: 0, sell: 0, noAggressor: true, history: true };
  const live = { start: T0, open: 2, close: 3, volume: 0, buy: 0, sell: 0, noAggressor: false, history: false };
  const zero = { ...live, start: T0 + 5 * MIN }, none = { ...live, start: T0 + 10 * MIN };
  const out = minuteVolumeBars([hist, live, zero, none], minutes, { seconds: 300 });
  assert.equal(out[0], hist); // the source's own history bar, untouched
  assert.deepEqual(out[1], { start: T0, open: 2, close: 3, volume: 350, noAggressor: true }); // 100 + 200 + 50; the minute not sent (T0 + 2 min) adds nothing
  assert.deepEqual(out[2], { start: T0 + 5 * MIN, open: 2, close: 3, volume: 0, noAggressor: true }); // the source said 0 for its one minute: a real 0
  assert.equal(out[3].volumeUnknown, true); // no minute sent for this bar: unknown
  const v = volumeSeries(out, {});
  assert.deepEqual(v.value, [900, 350, 0, null]);
  assert.deepEqual(v.colour, ['neutral', 'neutral', 'neutral', 'neutral']); // buy and sell unknown: one neutral colour
  assert.deepEqual(v.parts.map(p => [p.buy, p.sell, p.unknown]), [[null, null, true], [null, null, true], [null, null, true], [null, null, true]]);
  assert.deepEqual(volumeSeries(out, { colour: 'side' }).colour, ['stack', 'stack', 'stack', 'stack']); // drawn neutral by the pane: a bar with unknown sides is never stacked
  assert.deepEqual(volumeSeries(out, { average: 2 }).avg, [null, 625, 175, null]); // (900 + 350) ÷ 2, (350 + 0) ÷ 2; an unknown bar gives no average
  // One-minute bars: each bar is its own minute.
  assert.deepEqual(volumeSeries(minuteVolumeBars([{ ...live }, { ...live, start: T0 + MIN }, { ...live, start: T0 + 2 * MIN }], minutes, { seconds: 60 }), {}).value, [100, 200, null]);
  // A bar joined from history rows (400, the minutes that ended before the first loaded print at T0 + 2 min 10 s) and the tape:
  // only the minutes that end after that print are added — T0 + 2 min (not sent) and T0 + 3 min (50), T0 + 4 min (not sent).
  const mixed = { ...live, volume: 400, mixed: true, noAggressor: true };
  assert.equal(minuteVolumeBars([mixed], minutes, { seconds: 300, cutUs: T0 + 2 * MIN + 10e6 })[0].volume, 450);
  // A bar size minutes cannot build (seconds null): tape bars are unknown; a joined bar keeps its history part.
  const odd = minuteVolumeBars([hist, live, mixed], minutes, { seconds: null });
  assert.deepEqual(volumeSeries(odd, {}).value, [900, null, 400]);
  assert.deepEqual(volumeSeries(minuteVolumeBars([live], minutes, { seconds: 15 }), {}).value, [null]); // 15-second bars: not whole minutes
});

test('the hub sends minute-bar volumes to the browser: the snapshot holds every minute, a flush the new or changed ones; a market without them sends neither', async () => {
  const m = new Market('US:SPY'); m.source = 'schwab';
  m.apply(['LP', 'US:SPY', 762.65, T0 + 1e6]);
  m.apply(['MB', 'US:SPY', T0 + MIN, 762.6, 762.9, 762.5, 762.8, 800]);
  m.apply(['MB', 'US:SPY', T0, 762.4, 762.7, 762.3, 762.6, 1200]);
  assert.deepEqual(m.snapshot().minuteVolume, [[T0, 1200], [T0 + MIN, 800]]); // in time order
  assert.deepEqual(m.flush().minutes, [[T0 + MIN, 800], [T0, 1200]]);
  m.apply(['MB', 'US:SPY', T0, 762.4, 762.7, 762.3, 762.6, 1200]); // the same minute again, unchanged (the session back-fill repeats the streamer's)
  assert.equal(m.flush()?.minutes, undefined);
  m.apply(['MB', 'US:SPY', T0, 762.4, 762.7, 762.3, 762.6, 1250]); // Schwab revised the minute
  assert.deepEqual(m.flush().minutes, [[T0, 1250]]);
  // A checkpoint copy keeps what is not flushed yet, and a state saved before this change (no such list) still flushes.
  m.apply(['MB', 'US:SPY', T0 + 2 * MIN, 1, 1, 1, 1, 40]);
  const copy = Market.restore(m.checkpoint().value); assert.deepEqual(copy.flush().minutes, [[T0 + 2 * MIN, 40]]);
  const old = Market.restore(m.checkpoint().value); delete old.newMinutes; old.apply(['MB', 'US:SPY', T0 + 3 * MIN, 1, 1, 1, 1, 7]); assert.deepEqual(old.flush().minutes, [[T0 + 3 * MIN, 7]]);
  // A market with trades (no 'MB' line): nothing new in its snapshot or flush.
  const f = new Market('CME:ESZ6'); f.source = 'rithmic';
  f.apply(['T', 'CME:ESZ6', 'T', T0, 5000, 2, 'B', '', '', '', T0]);
  assert.ok(!('minuteVolume' in f.snapshot())); assert.ok(!('minutes' in f.flush()));
  // The browser store keeps them: the snapshot's, then each flush's.
  const { MarketStore } = await import('../src/desk/store.ts');
  const store = new MarketStore('schwab|US:SPY');
  store.snapshot({ t: 'snapshot', id: 'schwab|US:SPY', source: 'schwab', ...m.snapshot() });
  assert.deepEqual([...store.minuteVolume], [[T0, 1250], [T0 + MIN, 800], [T0 + 2 * MIN, 40]]);
  const before = store.version; store.tick({ key: 'US:SPY', from: store.tape.length, trades: null, book: [], mbo: [], heat: [], heatFrom: 0, minutes: [[T0 + MIN, 900], [T0 + 3 * MIN, 10]] });
  assert.deepEqual([...store.minuteVolume], [[T0, 1250], [T0 + MIN, 900], [T0 + 2 * MIN, 40], [T0 + 3 * MIN, 10]]); assert.ok(store.version > before);
});

/** A chart on the minimal DOM, every fillText recorded (the Monday-A helper). */
async function chartWith({ trades = [], config = {}, host = {}, inst = SPY, id = 'schwab|US:SPY', store: extra = {} } = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [{ study: 'volume', height: 0.2 }], profiles: [], studies: [], autoScale: false, scaleView: { top: 76300, tickPx: 10 }, ...config },
    { requestHistory: async () => [], onConfig() {}, ...host });
  c.calls = []; const base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (t, x, y) => c.calls.push(String(t)) : k === 'fillRect' ? () => {} : k === 'strokeRect' ? () => {} : k === 'setLineDash' ? () => {} : k === 'measureText' ? t => ({ width: String(t).length * 6 }) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  const tape = new Tape(4); for (const [s, tick, size, side, flags] of trades) tape.push(T0 + s * 1e6, tick, size, side ?? 0, flags ?? 0);
  const store = new MarketStore(id);
  Object.assign(store, { inst, sessionStart: segmentStart(inst.exchange, T0 / 1000) * 1000, tape, ready: true, version: 1, ...extra });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.calls = []; c.invalidate(); c.frame();
  return { c, store, pane: () => JSON.parse(c.canvas.dataset.volumePane), redraw: () => { c.calls = []; c.invalidate(); c.frame(); } };
}
// Schwab's last-price prints: size 0, no side, flagged price-only — one in each of three minutes.
const PRINTS = [[1, 76265, 0, 0, FLAG.PRICE_ONLY], [61, 76270, 0, 0, FLAG.PRICE_ONLY], [121, 76268, 0, 0, FLAG.PRICE_ONLY]];

test('Volume pane on a Schwab stock chart: one-minute and five-minute bars draw Schwab\'s minute volume; the forming minute is empty, never 0; nothing says "Disabled"', async () => {
  const caps = { capabilities: () => capabilityMatrix('schwab', SPY, {}) }, minuteVolume = new Map([[T0, 1200], [T0 + MIN, 800]]);
  const one = await chartWith({ trades: PRINTS, config: { spec: { kind: 'time', seconds: 60 } }, host: caps, store: { minuteVolume: new Map(minuteVolume) } });
  assert.deepEqual(one.pane().values, [1200, 800, null]); // the third minute has not been sent yet: not drawn
  assert.equal(one.pane().unit, 'shares'); assert.equal(one.pane().minuteBars, true);
  assert.equal(one.pane().label, 'Volume (shares) · bar totals from the source\'s minute bars (buy / sell unknown)');
  assert.ok(!one.c.calls.some(t => t.startsWith('Disabled — Volume')), one.c.calls.join('\n'));
  assert.equal(one.c.canvas.dataset.features || '', '');
  // The third minute arrives (a flush): the pane has it on the next frame.
  one.store.tick({ key: 'US:SPY', from: 3, trades: null, book: [], mbo: [], heat: [], heatFrom: 0, minutes: [[T0 + 2 * MIN, 450]] }); one.redraw();
  assert.deepEqual(one.pane().values, [1200, 800, 450]);
  const five = await chartWith({ trades: PRINTS, config: { spec: { kind: 'time', seconds: 300 } }, host: caps, store: { minuteVolume } });
  assert.deepEqual(five.pane().values, [2000]); // 1,200 + 800 in the 10:00 five-minute bar
  // "No-side left out" leaves nothing to draw (buy and sell are unknown), and the label says how to see the totals.
  const ex = await chartWith({ trades: PRINTS, config: { spec: { kind: 'time', seconds: 60 }, panes: [{ study: 'volume', height: 0.2, settings: { noSide: 'exclude' } }] }, host: caps, store: { minuteVolume } });
  assert.deepEqual(ex.pane().values, [null, null, null]); assert.match(ex.pane().label, /bar totals only \(buy \/ sell unknown\): turn "no-side left out" off/);
});

test('Volume pane on a Schwab stock chart: a bar size that whole minutes cannot build, and a source that has sent no minute volume, draw nothing and say why', async () => {
  const minuteVolume = new Map([[T0, 1200], [T0 + MIN, 800]]);
  const sec = await chartWith({ trades: PRINTS, config: { spec: { kind: 'time', seconds: 15 } }, store: { minuteVolume } });
  assert.deepEqual(sec.pane().values, [null, null, null]); assert.equal(sec.pane().minuteBars, false);
  assert.match(sec.pane().label, /this source sends volume per whole minute only/);
  const tick = await chartWith({ trades: PRINTS, config: { spec: { kind: 'tick', count: 2 } }, store: { minuteVolume } });
  assert.deepEqual(tick.pane().values, [null, null]);
  const none = await chartWith({ trades: PRINTS, config: { spec: { kind: 'time', seconds: 60 } } });
  assert.deepEqual(none.pane().values, [null, null, null]); assert.match(none.pane().label, /no trade sizes and has sent no minute-bar volume/);
  // A market with trade sizes is drawn from its trades exactly as before, whatever minute volumes a store might hold.
  const es = await chartWith({ inst: ES, id: 'sim|CME:ESZ6', trades: [[1, 20000, 5, 1], [2, 20000, 3, -1], [61, 20001, 4, 1]], config: { spec: { kind: 'time', seconds: 60 } }, store: { minuteVolume } });
  assert.deepEqual(es.pane().values, [8, 4]); assert.equal(es.pane().minuteBars, undefined); assert.equal(es.pane().unit, 'contracts');
});

test('capability: Volume is usable with trades or with bar history; Volume profile, Footprint, Delta and Time & sales still need trades', () => {
  const spy = capabilityMatrix('schwab', SPY, {});
  assert.deepEqual(featureState(spy, 'volume'), { state: 'enabled', reason: 'Volume available.' });
  for (const f of ['profile', 'footprint', 'delta', 'tape']) assert.equal(featureState(spy, f).state, 'disabled', f);
  assert.equal(featureState(spy, 'profile').reason, 'Volume profile needs individual trades. Individual trades: Schwab level 1 carries no individual trades: volume is the cumulative total.');
  const fut = capabilityMatrix('schwab', makeInstrument('CME', 'ESZ6'), {}); // a future through Schwab
  assert.equal(fut.asset, 'future'); assert.equal(featureState(fut, 'volume').state, 'enabled');
  assert.equal(featureState(capabilityMatrix('rithmic', ES, {}), 'volume').state, 'enabled'); // trades: as before
  assert.equal(featureState(capabilityMatrix('nosuch', ES, {}), 'volume').state, 'disabled'); // an unknown source: neither
  // A replay of a Schwab recording: bar volume as recorded (limited, with the recording's own caveat), not disabled.
  assert.equal(featureState(capabilityMatrix('replay-1', SPY, {}, 'schwab'), 'volume').state, 'limited');
});

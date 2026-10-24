// Browser heap growth (fix/browser-heap-growth, docs/handoff/2026-10-23-fix-browser-heap-growth.md): the page's market store
// keeps live coarse heat columns delta-encoded (keyframe every KEY_EVERY), at most COARSE_KEEP of them, the newest FINE_KEEP
// fine columns and the hub's number of signals. These tests prove the structures stay bounded over long synthetic sessions
// and that what the desk shows from them is unchanged: every coarse column decodes to the book the previous rule stored as a
// full keyframe (re-derived here from the fine stream, independently of the store), and the heatmap frames, the chart's heat
// image, the Liquidity flow steps and the Regime minutes are equal on both encodings.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape } from '../src/core/tape.mjs';
import { HeatSeries, HeatCursor, KEY_EVERY } from '../src/core/heatmap.mjs';
import { readHeatSettings, aggregate, HeatFrames, heatScale } from '../src/core/heat-view.mjs';
import { RegimeTracker } from '../src/core/regime.mjs';
import { FlowTracker } from '../src/core/heat-flow.mjs';
import { SIGNAL_DEFAULTS } from '../server/desk/signals.mjs';
import { FINE_KEEP as HUB_FINE_KEEP } from '../server/desk/market.mjs';
import { rng } from './helpers/live-tape.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import './helpers/ts.mjs';

const { MarketStore, FINE_KEEP, FINE_KEEP_MAX, COARSE_KEEP, COARSE_TRIM_SLACK, SIGNAL_KEEP } = await import('../src/desk/store.ts');
const T0 = Date.UTC(2026, 9, 13, 13, 30, 0);
const INST = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', root: 'ES', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };

/**
 * A live-like deep book sampled as the hub does (HeatSeries, ±half ticks, every level of the window populated on its side, as
 * a market-by-order book): `chg` levels change size per 250 ms column, the centre moves now and then (levels enter and leave
 * the window), sampling gaps, book images (i), MBP ranges (m), book speed (e) and spread (s). Yields fine columns in order.
 */
function* deepBook(seed, { half = 400, chg = 40, n = Infinity, res = 250 } = {}) {
  const r = rng(seed), series = new HeatSeries(res, Infinity, half), bid = new Map(), ask = new Map();
  let t = T0, mid = 20000;
  const fill = () => { for (let k = mid - half; k <= mid + half; k++) { if (k < mid && !bid.has(k)) bid.set(k, 1 + Math.floor(r() * 60)); if (k > mid && !ask.has(k)) ask.set(k, 1 + Math.floor(r() * 60)); } };
  fill();
  for (let k = 0; k < n; k++) {
    t += res + (r() < 0.01 ? Math.floor(r() * 9000) : 0);
    if (r() < 0.08) { mid += r() < 0.5 ? 1 : -1; for (const tk of [...bid.keys()]) if (tk >= mid || tk < mid - half) bid.delete(tk); for (const tk of [...ask.keys()]) if (tk <= mid || tk > mid + half) ask.delete(tk); fill(); }
    for (let j = 0; j < chg; j++) {
      const near = r() < 0.7, tick = near ? mid - 12 + Math.floor(r() * 25) : mid - half + Math.floor(r() * (2 * half + 1));
      const side = tick < mid ? bid : tick > mid ? ask : null; if (!side) continue;
      if (r() < 0.1) side.delete(tick); else side.set(tick, 1 + Math.floor(r() * (r() < 0.03 ? 900 : 60)));
    }
    const levels = []; for (const tk of new Set([...bid.keys(), ...ask.keys()])) levels.push([tk, bid.get(tk) || 0, ask.get(tk) || 0]);
    const col = series.sample(t, levels, mid); if (!col) continue;
    col.e = r() < 0.02 ? 0 : Math.floor(r() * 400); col.s = r() < 0.01 ? null : 1 + Math.floor(r() * 2);
    if (r() < 0.6) col.m = [mid - 10, mid + 10];
    if (r() < 0.002) col.i = r() < 0.5 ? 1 : 2;
    yield col;
  }
}
function newStore(id = 'sim|CME:ESZ6') {
  const s = new MarketStore(id);
  s.snapshot({ inst: INST, tape: new Tape(4).encode(), tapeLength: 0, book: { bids: [], asks: [], state: 'ready' }, bbo: {}, stats: {}, mbo: { levels: [], state: 'ready' },
    heat: { fine: [], coarse: [], fineRes: 250, coarseRes: 2000, fineEnd: 0, coarseEnd: 0 }, history: 'none', sessionStart: 0, signals: [] });
  return s;
}
/**
 * The coarse columns the browser stored before this fix, re-derived from the fine stream (docs/HEATMAP.md, store rules): a
 * column whenever a fine column comes ≥ coarseRes after the previous coarse one, holding the whole decoded fine book at that
 * column (a keyframe), e = rounded mean of the fine e in (t − 2 s, t], s and m of the triggering column, i = the images since
 * the previous coarse column.
 */
function referenceCoarse(fineCols, res = 2000) {
  const cur = new HeatCursor(), out = [], recent = [];
  let imgSince = 0;
  for (const c of fineCols) {
    const levels = cur.apply(c); recent.push(c); imgSince |= c.i || 0;
    const prev = out[out.length - 1];
    if (!prev || c.t - prev.t >= res) {
      let sum = 0, n = 0; for (const f of recent) if (f.t > c.t - res && f.e != null) { sum += f.e; n++; }
      const r = []; for (const [tick, [b, a]] of levels) r.push(tick, b, a);
      out.push({ t: c.t, k: 1, r, e: n ? Math.round(sum / n) : 0, s: c.s ?? null, ...(c.m ? { m: c.m } : {}), ...(imgSince ? { i: imgSince } : {}) });
      imgSince = 0;
      while (recent.length && recent[0].t <= c.t - res) recent.shift();
    }
  }
  return out;
}
const sorted = levels => [...levels].sort((a, b) => a[0] - b[0]);
const decoded = cols => { const cur = new HeatCursor(); return cols.map(c => sorted(cur.apply(c))); };
const meta = c => ({ t: c.t, e: c.e, s: c.s, m: c.m ?? null, i: c.i ?? null });
const frameRows = frames => frames.map(f => ({ t: f.t, t1: f.t1, n: f.n, removed: f.removed, rows: f.rows ? [...f.rows].sort((a, b) => a[0] - b[0]) : [...f.keys].map((k, j) => [k, f.vals[j], f.flags[j]]).sort((a, b) => a[0] - b[0]) }));

test('live coarse columns: deltas against the previous coarse column, keyframe every KEY_EVERY and after a snapshot; each decodes to the full book stored before', () => {
  const store = newStore(), fine = [];
  let idx = 0;
  for (const col of deepBook(11, { half: 120, chg: 30, n: 4 * 60 * 25 })) { fine.push(col); store.tick({ heat: [col], heatFrom: idx++ }); }
  const want = referenceCoarse(fine);
  assert.equal(store.coarse.length, want.length);
  assert.deepEqual(store.coarse.map(meta), want.map(meta), 'time, book speed, spread, MBP range and image marks');
  assert.deepEqual(decoded(store.coarse), decoded(want), 'every coarse column decodes to the same book');
  assert.deepEqual(store.coarse.map(c => c.k), want.map((_, i) => (i % KEY_EVERY === 0 ? 1 : 0)), 'a keyframe every KEY_EVERY columns');
  const fullNums = want.reduce((a, c) => a + c.r.length, 0), storedNums = store.coarse.reduce((a, c) => a + c.r.length, 0);
  assert.ok(storedNums < fullNums * 0.5, 'delta rows ' + storedNums + ' vs full books ' + fullNums);
  // A snapshot (reconnect) replaces the series; the next live coarse column is a keyframe again and decodes alone.
  const snapCoarse = store.coarse.slice(-90);
  let kf = 0; while (!snapCoarse[kf].k) kf++;
  store.snapshot({ inst: INST, tape: new Tape(4).encode(), tapeLength: 0, book: { bids: [], asks: [], state: 'ready' }, bbo: {}, stats: {}, mbo: { levels: [], state: 'ready' },
    heat: { fine: fine.slice(-40 * 4), coarse: snapCoarse.slice(kf), fineRes: 250, coarseRes: 2000, fineEnd: idx, coarseEnd: 1000 }, history: 'none', sessionStart: 0, signals: [] });
  const before = store.coarse.length, more = [];
  for (const col of deepBook(12, { half: 120, chg: 30, n: 4 * 60 })) { col.t += fine.at(-1).t - T0 + 1000; more.push(col); store.tick({ heat: [col], heatFrom: idx++ }); }
  assert.equal(store.coarse[before].k, 1, 'first live coarse column after a snapshot is a keyframe');
  const cur = new HeatCursor(), live = store.coarse.slice(before), ref = referenceCoarse([...fine.slice(-40 * 4), ...more]).filter(c => c.t >= live[0].t);
  assert.deepEqual(live.map(c => sorted(cur.apply(c))), decoded(ref));
});

test('visible results unchanged: heatmap frames (aggregate and the chart\'s kept frames), Regime minutes and Liquidity flow steps on delta vs full-book coarse columns', () => {
  const store = newStore(), fine = []; let idx = 0;
  for (const col of deepBook(21, { half: 80, chg: 25, n: 4 * 60 * 40 })) { fine.push(col); store.tick({ heat: [col], heatFrom: idx++ }); }
  const full = referenceCoarse(fine), got = store.coarse, tEnd = full.at(-1).t;
  for (const extra of [{}, { sides: 'sum', priceRows: 4, minSize: 5 }, { depthTicks: 20, filterMode: 'remove', minSize: 3 }, { book: 'mbo' }, { book: 'mbp', timeAgg: 'mean' }, { timeAgg: 'last', sides: 'max' }]) {
    const s = readHeatSettings({ enabled: true, ...extra }).settings, kA = new HeatFrames(), kB = new HeatFrames();
    for (const [a, b, bucket] of [[T0, tEnd, 2000], [T0 + 5 * 60e3, T0 + 25 * 60e3, 2000], [T0 + 7 * 60e3 + 333, tEnd, 15000], [T0 + 30 * 60e3, tEnd, 60000]]) {
      const A = aggregate(full, a, b, bucket, 2000, s), B = aggregate(got, a, b, bucket, 2000, s);
      assert.deepEqual(frameRows(B), frameRows(A), 'aggregate ' + JSON.stringify(extra) + ' ' + bucket);
      const fa = kA.frames(full, a, b, bucket, 2000, s, 19800, 20200), fb = kB.frames(got, a, b, bucket, 2000, s, 19800, 20200);
      assert.deepEqual(frameRows(fb), frameRows(fa), 'kept frames ' + JSON.stringify(extra) + ' ' + bucket);
      const sample = A.flatMap(f => [...f.rows.values()].map(v => v[0])); assert.deepEqual(heatScale(B.flatMap(f => [...f.rows.values()].map(v => v[0])), s)?.sat, heatScale(sample, s)?.sat);
    }
  }
  const rA = new RegimeTracker(), rB = new RegimeTracker(); rA.addColumns(full, 0); rB.addColumns(got, store.coarseBase);
  assert.deepEqual(rB.order, rA.order); assert.deepEqual(rB.gaps, rA.gaps);
  for (const depthTicks of [5, 10, 25]) {
    const fA = new FlowTracker({ depthTicks }), fB = new FlowTracker({ depthTicks }); fA.addColumns(full, 0); fB.addColumns(got, store.coarseBase);
    assert.deepEqual(fB.steps, fA.steps, 'flow steps depth ' + depthTicks);
  }
});

test('chart heatmap over coarse columns: the image is pixel for pixel the one drawn from full-book columns', async () => {
  const { doc } = installFakeDom();
  const make = doc.createElement.bind(doc);
  doc.createElement = tag => { const el = make(tag); if (String(tag).toLowerCase() === 'canvas') el._ctx = pixelContext(el); return el; };
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const live = newStore(), fine = []; let idx = 0;
  for (const col of deepBook(31, { half: 60, chg: 20, n: 4 * 60 * 50 })) { fine.push(col); live.tick({ heat: [col], heatFrom: idx++ }); }
  const full = referenceCoarse(fine), realNow = Date.now; Date.now = () => full.at(-1).t + 500;
  try {
    for (const [variant, extra] of [[0, {}], [1, { sides: 'sum', priceRows: 2, minSize: 4 }], [2, { palette: 'sides', depthTicks: 25, filterMode: 'remove', minSize: 3 }], [3, { timeRes: '15s', timeAgg: 'mean' }]]) {
      const pixels = [];
      for (const coarse of [full, live.coarse]) {
        const root = doc.createElement('div'); root.clientWidth = 640 + variant * 31; root.clientHeight = 400; doc.body.append(root);
        const hs = readHeatSettings({ enabled: true, legend: false, coverage: false, regime: false, timeRes: 'coarse', ...extra }).settings;
        const c = new Chart(root, { ...defaultChartConfig(), spec: { kind: 'time', seconds: 60 }, historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 20040, tickPx: 3 + variant }, heatmap: hs }, { requestHistory: async () => [], onConfig() {} });
        const tape = new Tape(64); for (let k = 0; k < full.length; k += 7) tape.push(full[k].t * 1000, 20000 + (k % 9) - 4, 1, k % 2 ? 1 : -1);
        const store = new MarketStore('sim|CME:ESZ6');
        Object.assign(store, { inst: INST, sessionStart: (T0 - 60e3) * 1000, tape, ready: true, version: 1, fine: [], coarse, fineRes: 250, coarseRes: 2000, fineBase: 0, coarseBase: coarse === full ? 0 : live.coarseBase });
        c.setStore(store); c.view.spacing = 6 + variant; c.frame();
        const shots = [];
        for (const back of [0, 12, 30]) { c.view.follow = back === 0; if (back) c.view.rightIndex = c.bars.length - 1 - back; c.invalidate(); c.frame(); shots.push([...c.heatCanvas.getContext('2d').pixels || []]); }
        pixels.push(shots); c.dispose(); root.remove();
      }
      assert.ok(pixels[0][0].some(p => p !== 0), 'variant ' + variant + ' draws something');
      for (let k = 0; k < pixels[0].length; k++) assert.ok(pixels[0][k].length === pixels[1][k].length && pixels[0][k].every((p, i) => p === pixels[1][k][i]), 'variant ' + variant + ' view ' + k + ' pixel equal');
    }
  } finally { Date.now = realNow; }
});

test('bounded over a long session: coarse ≤ COARSE_KEEP + slack (starting at a keyframe), fine ≤ FINE_KEEP_MAX, signals ≤ the hub\'s keep; the newest stay', () => {
  assert.equal(SIGNAL_KEEP, SIGNAL_DEFAULTS.keep, 'browser signals = the hub\'s list length');
  assert.equal(FINE_KEEP, HUB_FINE_KEEP, 'fine columns kept = the hub\'s');
  assert.equal(COARSE_KEEP, 24 * 3600 / 2, '24 h of 2 s columns');
  // 26 h of columns at the coarse cadence (one fine column per 2 s keeps the test fast; every one makes a coarse column).
  const store = newStore(); let idx = 0, maxCoarse = 0, maxFine = 0, lastT = 0;
  for (const col of deepBook(41, { half: 20, chg: 6, n: 26 * 1800, res: 2000 })) {
    store.tick({ heat: [col], heatFrom: idx++ }); lastT = col.t;
    if (store.coarse.length > maxCoarse) maxCoarse = store.coarse.length; if (store.fine.length > maxFine) maxFine = store.fine.length;
  }
  assert.ok(maxCoarse <= COARSE_KEEP + COARSE_TRIM_SLACK, 'coarse max ' + maxCoarse); assert.ok(store.coarse.length >= COARSE_KEEP, 'a full 24 h kept: ' + store.coarse.length);
  assert.equal(store.coarse[0].k, 1, 'kept coarse series starts at a keyframe'); assert.equal(store.coarse.at(-1).t, lastT, 'newest column kept');
  assert.equal(store.coarseBase + store.coarse.length, 26 * 1800, 'lifetime index base moves with the trim (every 2 s column made one coarse column)');
  assert.ok(maxFine <= FINE_KEEP_MAX && store.fine[0].k === 1, 'fine max ' + maxFine);
  // The trimmed series still decodes: the first kept column alone gives a book, every later one continues it.
  const cur = new HeatCursor(); for (const c of store.coarse) cur.apply(c); assert.ok(cur.levels.size > 10);
  // Signals: 50,000 arrive (some updated again); only the newest SIGNAL_KEEP by first arrival stay, updates replace in place.
  for (let k = 0; k < 50_000; k += 100) {
    const batch = []; for (let j = k; j < k + 100; j++) batch.push({ id: 's' + j, kind: 'iceberg', time: j, tick: 1, side: 1, size: j, hist: [[j, 1]], detail: {}, u: 0 });
    if (k > 200) batch.push({ id: 's' + (k - 1), kind: 'iceberg', time: k - 1, tick: 1, side: 1, size: -1, detail: {}, u: 1 }); // an update of a kept one
    store.tick({ signals: batch });
    assert.ok(store.signals.size <= SIGNAL_KEEP);
  }
  assert.equal(store.signals.size, SIGNAL_KEEP); assert.ok(store.signals.has('s49999') && !store.signals.has('s' + (50_000 - SIGNAL_KEEP - 1)));
  assert.equal(store.signals.get('s49899').size, -1, 'an update replaces the kept signal');
});

/** A 2D context that keeps pixels for putImageData (everything else a no-op), on the minimal DOM (as desk-perf-live-render). */
function pixelContext(el) {
  const ctx = { pixels: null, drawn: 0,
    createImageData: (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData(img, dx, dy, x = 0, y = 0, w = img.width, h = img.height) {
      if (!ctx.pixels || ctx.pixels.length !== el.width * el.height) ctx.pixels = new Uint32Array(el.width * el.height);
      const src = new Uint32Array(img.data.buffer);
      for (let r = y; r < y + h; r++) for (let q = x; q < x + w; q++) ctx.pixels[(r + dy) * el.width + q + dx] = src[r * img.width + q];
    },
    drawImage() { ctx.drawn++; }, measureText: () => ({ width: 0 }) };
  return new Proxy(ctx, { get: (t, k) => k in t ? t[k] : () => {}, set: (t, k, v) => { t[k] = v; return true; } });
}

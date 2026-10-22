// perf/live-render: the chart's incremental render paths give exactly the from-scratch results. Each test runs a random,
// live-like tape (appends, multi-print orders with and without aggressor order ids, late prints, cancelled prints, source
// fields dropped oldest first as the browser store does, a view that follows the data and sometimes jumps) and compares
// the incremental function with the from-scratch one after every step, for every setting that changes the calculation.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape } from '../src/core/tape.mjs';
import { bigTradeBubbles, BigTradeTracker, selectKth, nearestRank, SpeedIndex, instantSpeed } from '../src/core/tapeflow.mjs';
import { vwap, VwapKeeper } from '../src/core/indicators.mjs';
import { sessionStart } from '../src/core/session.mjs';
import { rng, liveTape } from './helpers/live-tape.mjs';
import { HeatSeries } from '../src/core/heatmap.mjs';
import { readHeatSettings, aggregate, heatScale, heatScaleOf, HeatFrames, HEAT_ROW_FILTERED, HEAT_ROW_ASK, chooseResolution } from '../src/core/heat-view.mjs';
import { segmentStart, exchangeClock } from '../src/core/session.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import './helpers/ts.mjs';

const segmentStartMs = ms => segmentStart('CME', ms, 'eth');

const MIN = 60e6;
const sessions = {
  cme: ms => sessionStart('CME', ms),
  seven: ms => Math.floor(ms / 420e3) * 420e3, // a session every 7 minutes: the same-session rule is exercised often
};

/** Steps of a run: the view follows the data (fromUs = minute of a left edge `span` minutes back), sometimes jumps back or ahead. */
function run(seed, settings, { steps = 260, sessionOf = sessions.cme, tapeOpts = {}, span = 6, check = 1 } = {}) {
  const r = rng(seed * 7 + 3), src = liveTape(seed, tapeOpts), tracker = new BigTradeTracker();
  let jump = 0, compared = 0;
  for (let i = 0; i < steps; i++) {
    src.step(1 + Math.floor(r() * 25));
    // Back (scrolled left), ahead, far ahead (the view past the data: every committed group before the scan start), or following.
    if (r() < 0.03) jump = -Math.floor(r() * 10) * MIN; else if (r() < 0.03) jump = Math.floor(r() * 4) * MIN; else if (r() < 0.02) jump = (span + 1 + Math.floor(r() * 5)) * MIN; else if (r() < 0.2) jump = 0;
    const fromUs = Math.floor((src.clock - span * MIN + jump) / MIN) * MIN;
    if (i % check) continue;
    const got = tracker.update(src.tape, fromUs, settings, { sessionOf });
    const want = bigTradeBubbles(src.tape, fromUs, settings, { sessionOf });
    assert.deepStrictEqual(got, want, 'step ' + i + ' of seed ' + seed + ' (' + JSON.stringify(settings) + ')');
    compared++;
  }
  return { tracker, compared, tape: src.tape };
}

const AUTO = { enabled: true, threshold: 'auto', autoPct: 95, autoMinutes: 3, autoMinSample: 12, autoFloor: 2 };

test('selectKth gives the value a numeric sort puts at k (random arrays with many equal values)', () => {
  const r = rng(11);
  for (let trial = 0; trial < 400; trial++) {
    const n = 1 + Math.floor(r() * 300), a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = r() < 0.5 ? Math.floor(r() * 8) : Math.floor(r() * 1000) / 7;
    const sorted = Float64Array.from(a).sort(), k = Math.floor(r() * n);
    assert.equal(selectKth(Float64Array.from(a), n, k), sorted[k]);
    const p = 50 + r() * 50; assert.equal(selectKth(Float64Array.from(a), n, Math.max(0, Math.ceil(p / 100 * n) - 1)), nearestRank([...a], p));
  }
});

test('incremental big-trade bubbles = bigTradeBubbles: order grouping, auto threshold, every mode, ids dropped oldest first', () => {
  for (const mode of ['volume', 'delta', 'split']) for (let seed = 1; seed <= 4; seed++) {
    const { tracker, compared } = run(seed, { ...AUTO, group: 'order', mode });
    assert.ok(compared > 200);
    assert.ok(tracker.stats.relabels + tracker.stats.resplits > 0, 'source fields were dropped inside committed groups');
  }
});

test('incremental big-trade bubbles = bigTradeBubbles: raw and window grouping, manual threshold, filters, sessions', () => {
  const cases = [
    { ...AUTO, group: 'raw' },
    { ...AUTO, group: 'window', windowMs: 250 },
    { ...AUTO, group: 'window', windowMs: 1000, mode: 'delta' },
    { enabled: true, group: 'order', threshold: 12 },
    { enabled: true, group: 'window', windowMs: 100, threshold: 9, visualMax: 60 },
    { ...AUTO, group: 'order', execMin: 2, execMax: 150 },
    { ...AUTO, group: 'order', visualMax: 40, autoPct: 99.5, autoMinSample: 30, autoFloor: 0 },
    { ...AUTO, group: 'order', autoMinutes: 2.5 }, // a fractional window reads no minute bucket (built behaviour): always warming up
  ];
  for (const [k, settings] of cases.entries()) for (const sessionOf of [sessions.cme, sessions.seven, null]) run(20 + k, settings, { sessionOf, steps: 180 });
});

test('incremental big-trade bubbles = bigTradeBubbles: every print with an id, short meta window (splits at the drop boundary)', () => {
  for (let seed = 40; seed < 46; seed++) {
    const { tracker } = run(seed, { ...AUTO, group: 'order' }, { tapeOpts: { idShare: 1, keep: 120, late: 0.05 }, sessionOf: sessions.seven, steps: 300 });
    assert.ok(tracker.stats.resplits > 0, 'some drops split an order');
    assert.ok(tracker.stats.rebuilds < tracker.stats.calls / 8, 'drops are handled in place, not by starting over: ' + JSON.stringify(tracker.stats));
  }
});

test('incremental big-trade bubbles: a replaced tape, changed settings and a view moved left start again; the result is the same', () => {
  const src = liveTape(77), tracker = new BigTradeTracker(), sessionOf = sessions.cme;
  for (let i = 0; i < 60; i++) src.step(20);
  const from = Math.floor((src.clock - 5 * MIN) / MIN) * MIN;
  for (const settings of [{ ...AUTO, group: 'order' }, { ...AUTO, group: 'order', autoPct: 90 }, { ...AUTO, group: 'raw' }]) {
    for (const f of [from, from + MIN, from - 3 * MIN]) assert.deepStrictEqual(tracker.update(src.tape, f, settings, { sessionOf }), bigTradeBubbles(src.tape, f, settings, { sessionOf }));
  }
  const copy = new Tape(16); for (let i = 0; i < src.tape.length; i++) copy.push(src.tape.time[i], src.tape.tick[i], src.tape.size[i], src.tape.side[i], src.tape.flags[i]);
  assert.deepStrictEqual(tracker.update(copy, from, AUTO, { sessionOf }), bigTradeBubbles(copy, from, AUTO, { sessionOf }));
  assert.ok(tracker.stats.rebuilds >= 4);
  // Nothing changed: the same result object (no work).
  const a = tracker.update(copy, from, AUTO, { sessionOf }); assert.equal(tracker.update(copy, from, AUTO, { sessionOf }), a);
});

test('incremental big-trade bubbles: an order straddling the new scan start when the view moves right is grouped as from scratch', () => {
  const T = Date.UTC(2026, 9, 13, 14, 0, 0) * 1000, tape = new Tape(16), sessionOf = sessions.cme, tracker = new BigTradeTracker();
  const settings = { ...AUTO, group: 'order', autoMinSample: 3 };
  let id = 0; const order = (times, side, size) => { const k = 'A' + ++id; for (const t of times) { const i = tape.push(t, 100 + (tape.length % 3), size, side, 0); tape.meta.set(i, [k, '', null, '']); } };
  for (let s = 0; s < 12 * 60; s += 7) order([T + s * 1e6], s % 2 ? 1 : -1, 1 + (s % 5)); // background, one print per order
  const F1 = T + 6 * MIN, F2 = F1 + MIN, scan2 = F2 - 3 * MIN; // scan start of F2
  // An order whose prints sit 1 µs either side of F2's scan start (inserted in time order).
  const rows = []; for (let i = 0; i < tape.length; i++) rows.push([tape.time[i], tape.tick[i], tape.size[i], tape.side[i], tape.meta.get(i)[0]]);
  rows.push([scan2 - 1, 120, 50, 1, 'S'], [scan2 + 1, 121, 50, 1, 'S']); rows.sort((a, b) => a[0] - b[0]);
  const t2 = new Tape(16); for (const [t, tick, size, side, k] of rows) { const i = t2.push(t, tick, size, side, 0); t2.meta.set(i, [k, '', null, '']); }
  for (const f of [F1, F2, F2 + MIN]) assert.deepStrictEqual(tracker.update(t2, f, settings, { sessionOf }), bigTradeBubbles(t2, f, settings, { sessionOf }));
  assert.ok(tracker.stats.rebuilds >= 2, 'the straddling order makes the move right start again');
});

// ---- heatmap frames ------------------------------------------------------------------------------------------------

/** Heat columns as the hub's HeatSeries makes them (keyframe every 40, deltas between), from a random book moving with price. */
function heatColumns(seed, { n = 900, res = 250, half = 60, mbo = true } = {}) {
  const r = rng(seed), series = new HeatSeries(res, Infinity, half), cols = [];
  let t = Date.UTC(2026, 9, 13, 14, 0, 0), mid = 1000;
  const bid = new Map(), ask = new Map();
  for (let k = 0; k < n; k++) {
    t += res + (r() < 0.05 ? Math.floor(r() * 4000) : 0); // sampling gaps
    if (r() < 0.3) mid += r() < 0.5 ? 1 : -1;
    for (let j = 0; j < 12; j++) { // levels change, appear and empty
      const tick = mid - half + Math.floor(r() * 2 * half), size = r() < 0.2 ? 0 : 1 + Math.floor(r() * (r() < 0.05 ? 900 : 40));
      const side = tick < mid ? bid : tick > mid ? ask : r() < 0.5 ? bid : ask;
      if (size) side.set(tick, size); else side.delete(tick);
    }
    for (const tk of [...bid.keys()]) if (tk >= mid) bid.delete(tk);
    for (const tk of [...ask.keys()]) if (tk <= mid) ask.delete(tk);
    const levels = []; for (const tk of new Set([...bid.keys(), ...ask.keys()])) levels.push([tk, bid.get(tk) || 0, ask.get(tk) || 0]);
    const col = series.sample(t, levels, mid);
    if (col) { if (mbo && r() < 0.7) col.m = [mid - 10, mid + 10]; cols.push(col); }
  }
  return cols;
}
const asMaps = (frames, lo = -Infinity, hi = Infinity) => frames.map(f => {
  const rows = new Map();
  if (f.rows) { for (const [row, v] of f.rows) if (row >= lo && row <= hi) rows.set(row, v); }
  else for (let j = 0; j < f.keys.length; j++) if (f.keys[j] >= lo && f.keys[j] <= hi) rows.set(f.keys[j], [f.vals[j], (f.flags[j] & HEAT_ROW_FILTERED) !== 0, f.flags[j] & HEAT_ROW_ASK ? -1 : 1]);
  return { t: f.t, t1: f.t1, n: f.n, removed: f.removed, rows };
});

test('kept heatmap frames = aggregate(): every projection setting, bucketed or not, a view that moves and a series that grows and is trimmed', () => {
  const settingsList = [
    {}, { sides: 'sum' }, { sides: 'max', priceRows: 3 }, { sides: 'ask', depthTicks: 15 }, { sides: 'bid', minSize: 5, filterMode: 'hide' },
    { minSize: 3, maxSize: 200, filterMode: 'remove' }, { book: 'mbp' }, { book: 'mbo', depthTicks: 30 },
    { timeRes: '5s', timeAgg: 'mean' }, { timeRes: '5s', timeAgg: 'last', priceRows: 2 }, { timeRes: '15s', timeAgg: 'max', minSize: 4 },
  ];
  for (const [k, raw] of settingsList.entries()) {
    const hs = readHeatSettings({ enabled: true, ...raw }).settings, all = heatColumns(100 + k), r = rng(500 + k), hf = new HeatFrames();
    const fixed = { '5s': 5000, '15s': 15000 }[hs.timeRes] || 0, resMs = 250, bucketMs = Math.max(resMs, fixed);
    let cols = all.slice(0, 200), t0 = cols[0].t;
    for (let step = 0; step < 120; step++) {
      // The series grows; sometimes its oldest columns are trimmed at a keyframe (as the store does) or it is replaced.
      cols.push(...all.slice(cols.length ? all.indexOf(cols[cols.length - 1]) + 1 : 0).slice(0, Math.floor(r() * 8)));
      if (r() < 0.05) { let cut = Math.floor(r() * 60); while (cut < cols.length && !cols[cut].k) cut++; cols.splice(0, cut); }
      if (r() < 0.02) cols = cols.map(c => ({ ...c }));
      if (!cols.length) continue;
      const span = 20e3 + Math.floor(r() * 120e3);
      t0 = r() < 0.1 ? cols[0].t + Math.floor(r() * (cols[cols.length - 1].t - cols[0].t)) : r() < 0.7 ? Math.max(t0, cols[cols.length - 1].t - span) : t0;
      const t1 = r() < 0.8 ? cols[cols.length - 1].t + 5000 : t0 + span;
      const mid = 1000, lo = r() < 0.3 ? -Infinity : mid - 20 - Math.floor(r() * 30), hi = r() < 0.3 ? Infinity : mid + 20 + Math.floor(r() * 30);
      const want = aggregate(cols, t0, t1, bucketMs, resMs, hs), got = hf.frames(cols, t0, t1, bucketMs, resMs, hs, lo, hi);
      assert.deepStrictEqual(asMaps(got, lo, hi), asMaps(want, lo, hi), 'settings ' + JSON.stringify(raw) + ' step ' + step);
    }
    assert.ok(hf.stats.projected < hf.stats.calls * 40, 'columns are projected once, not on every call');
  }
});

test('heatScaleOf = heatScale (auto and fixed saturation, every scale)', () => {
  const r = rng(9);
  for (let trial = 0; trial < 200; trial++) {
    const n = Math.floor(r() * 400), vals = Array.from({ length: n }, () => r() < 0.6 ? 1 + Math.floor(r() * 30) : r() * 900);
    const s = readHeatSettings({ saturation: r() < 0.2 ? 'fixed' : 'auto', satPct: 50 + r() * 50, contrast: 0.2 + r() * 3, scale: ['log', 'sqrt', 'linear'][trial % 3] }).settings;
    const a = heatScale(vals, s), b = heatScaleOf(Float64Array.from(vals), n, s);
    if (!a) { assert.equal(b, null); continue; }
    assert.equal(b.sat, a.sat);
    for (const v of [0.5, 1, 3, 17, 250, 1e4]) assert.equal(b.level(v), a.level(v));
  }
});

// ---- the chart's heatmap image ---------------------------------------------------------------------------------------

/** A 2D context that keeps pixels for putImageData / drawImage (everything else a no-op), on the minimal DOM. */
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
/** The heatmap image as drawHeat made it before perf/live-render (every draw from aggregate() and heatScale()). */
function referenceHeat(c) {
  const s = c.store, L = c.layout, hs = c.config.heatmap, t0 = c.timeForX(0), t1 = c.timeForX(L.plot.w);
  const res = chooseResolution(hs, t1 - t0, s), cols = res.cols;
  if (!cols.length) return { scale: null, drawn: 0 };
  const frames = aggregate(cols, t0 / 1000, t1 / 1000, res.bucketMs, res.resMs, hs);
  const w = Math.max(1, Math.round(L.plot.w * c.dpr)), h = Math.max(1, Math.round(L.plot.h * c.dpr));
  const topTick = c.tickAt(0), bottomTick = c.tickAt(L.plot.h), rowSpan = hs.priceRows, sample = [];
  frames.forEach((f, i) => { if (f.t1 * 1000 < t0 || i % 3) return; for (const [row, [v]] of f.rows) if (row <= topTick && row + rowSpan - 1 >= bottomTick) sample.push(v); });
  const scale = heatScale(sample, hs);
  if (!scale) return { scale: null, drawn: 0 };
  const px = new Uint32Array(w * h), luts = c.heatLuts(), dpr = c.dpr; let drawn = 0;
  for (let i = 0; i < frames.length; i++) {
    const f = frames[i], ct = f.t * 1000, next = Math.min(i + 1 < frames.length ? frames[i + 1].t * 1000 : Math.max(f.t1 * 1000, Date.now() * 1000), ct + Math.max(60e6, res.bucketMs * 1000));
    if (next < t0) continue;
    const x0 = Math.max(0, Math.floor(c.xForTime(ct) * dpr)), x1 = Math.min(w, Math.ceil(c.xForTime(next) * dpr));
    if (x1 <= x0) continue;
    for (const [row, [v, filtered, side]] of f.rows) {
      if (filtered || row > topTick + 1 || row + rowSpan - 1 < bottomTick - 1) continue;
      const lut = side < 0 ? luts.ask || luts.lut : luts.bid || luts.lut, col = lut[scale.level(v)];
      const y0 = Math.max(0, Math.floor(c.y(row + rowSpan - 0.5) * dpr)), y1 = Math.min(h, Math.ceil(c.y(row - 0.5) * dpr));
      for (let y = y0; y < y1; y++) px.fill(col, y * w + x0, y * w + x1);
      drawn++;
    }
  }
  return { scale, drawn, px };
}

test('chart heatmap: the kept, partly repainted image is pixel for pixel the image drawn from scratch (live columns, view changes, settings)', async () => {
  const { doc } = installFakeDom();
  const make = doc.createElement.bind(doc);
  doc.createElement = tag => { const el = make(tag); if (String(tag).toLowerCase() === 'canvas') el._ctx = pixelContext(el); return el; };
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const realNow = Date.now; let now = Date.UTC(2026, 9, 13, 14, 0, 0);
  Date.now = () => now;
  try {
    for (const [variant, extra] of [[0, {}], [1, { sides: 'sum', priceRows: 2, minSize: 4 }], [2, { palette: 'sides', depthTicks: 25, filterMode: 'remove', minSize: 3 }], [3, { timeRes: '5s', timeAgg: 'mean', saturation: 'fixed', satFixed: 60 }]]) {
      const all = heatColumns(300 + variant, { n: 1500, half: 50 }), r = rng(900 + variant), t0 = all[0].t;
      const root = doc.createElement('div'); root.clientWidth = 700 + variant * 37; root.clientHeight = 420; doc.body.append(root);
      const hs = readHeatSettings({ enabled: true, legend: false, coverage: false, regime: false, ...extra }).settings;
      const c = new Chart(root, { ...defaultChartConfig(), spec: { kind: 'time', seconds: 15 }, historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 1030, tickPx: 5 + variant }, heatmap: hs }, { requestHistory: async () => [], onConfig() {} });
      const store = new MarketStore('sim|CME:ESZ6'), tape = new Tape(64);
      const inst = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
      let k = 0; const fine = [];
      const addUntil = t => { while (k < all.length && all[k].t <= t) { fine.push(all[k]); tape.push(all[k].t * 1000, 1000 + ((k * 7) % 11) - 5, 1, k % 2 ? 1 : -1); k++; } };
      addUntil(t0 + 8 * 60e3); now = fine[fine.length - 1].t + 100;
      Object.assign(store, { inst, sessionStart: segmentStartMs(t0) * 1000, tape, ready: true, version: 1, fine, coarse: [], fineRes: 250, coarseRes: 2000, fineBase: 0, coarseBase: 0 });
      c.setStore(store); c.frame();
      let checks = 0;
      for (let step = 0; step < 90; step++) {
        const roll = r();
        if (roll < 0.55) { addUntil(fine[fine.length - 1].t + 250 * (1 + Math.floor(r() * 3))); store.heatVersion++; store.version++; } // new columns (and prints)
        if (r() < 0.5) now += Math.floor(r() * 1500); // the wall clock moves the newest column's right edge
        if (roll > 0.9) { c.view.follow = false; c.view.rightIndex -= Math.floor(r() * 6); } // scrolled
        else if (roll > 0.85) { c.view.spacing = 4 + Math.floor(r() * 12); }
        else if (roll > 0.8) { c.view.top += r() < 0.5 ? 2 : -3; }
        else if (roll > 0.78) c.setConfig({ heatmap: { ...c.config.heatmap, contrast: 0.5 + r() } });
        else if (roll > 0.76) { c.view.follow = true; }
        c.invalidate(); c.frame(); checks++;
        const want = referenceHeat(c), info = c.heatInfo;
        assert.equal(info.scale?.sat ?? null, want.scale?.sat ?? null, 'variant ' + variant + ' step ' + step + ': saturation');
        assert.equal(info.drawn, want.drawn, 'variant ' + variant + ' step ' + step + ': drawn rows');
        if (!want.scale) continue;
        const got = c.heatCanvas.getContext('2d').pixels;
        assert.ok(got && got.length === want.px.length, 'image size');
        let diff = -1; for (let i = 0; i < got.length; i++) if (got[i] !== want.px[i]) { diff = i; break; }
        assert.equal(diff, -1, 'variant ' + variant + ' step ' + step + ': first differing pixel ' + diff);
      }
      assert.ok(checks > 80 && c.heatStats.partial > 10 && c.heatStats.full > 2, JSON.stringify(c.heatStats));
      c.dispose(); root.remove();
    }
  } finally { Date.now = realNow; }
});

// ---- studies and the Time & Sales header ---------------------------------------------------------------------------

test('kept session VWAP = vwap() while bars form, are added and are replaced (another bar type, a new tape)', async () => {
  const { BarBuilder } = await import('../src/desk/bars.ts');
  const sessionOf = us => Math.floor(us / 420e6) * 420e3; // a reset every 7 minutes
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'tick', count: 50 }, { kind: 'time', seconds: 15 }]) {
    const src = liveTape(61), keeper = new VwapKeeper(), r = rng(62);
    let builder = new BarBuilder(spec), hist = [];
    for (let step = 0; step < 150; step++) {
      src.step(1 + Math.floor(r() * 30));
      builder.update(src.tape);
      if (r() < 0.03) { hist = builder.bars.slice(0, Math.floor(builder.bars.length / 2)); builder = new BarBuilder(spec); builder.update(src.tape); } // other objects
      const bars = hist.filter(b => b.start < (builder.bars[0]?.start ?? Infinity)).concat(builder.bars); // as the chart's combine()
      const bands = step < 100 ? [1, 2] : [1.5];
      assert.deepStrictEqual(keeper.update(bars, sessionOf, bands), vwap(bars, sessionOf, bands), JSON.stringify(spec) + ' step ' + step);
    }
    assert.ok(keeper.stats.resumed > 100, 'resumed at the newest bar on most calls');
  }
});

/** instantSpeed as it was before perf/live-render (every sample counted again; nearestRank). */
function instantSpeedRef(index, unit, nowUs, { sessionStartUs = -Infinity, windowUs = 1e6, stepUs = 250e3, spanUs = 30 * MIN, minSpanUs = 10 * MIN } = {}) {
  index.update();
  const value = index.count(unit, nowUs - windowUs, nowUs) * (1e6 / windowUs);
  const t = index.tape, earliest = Math.max(sessionStartUs, t.length ? t.time[0] : nowUs, nowUs - spanUs);
  const last = Math.floor(nowUs / stepUs) * stepUs, vals = [];
  for (let at = last; at >= earliest + windowUs; at -= stepUs) vals.push(index.count(unit, at - windowUs, at) * (1e6 / windowUs));
  const warmingUp = vals.length * stepUs < minSpanUs, p95 = warmingUp ? null : nearestRank(vals, 95);
  return { value, p95, burst: p95 == null ? null : value > 0 && value >= p95, samples: vals.length, warmingUp };
}
test('instant tape speed with kept samples = counting every sample again (every unit; data clock with and without new prints)', () => {
  const src = liveTape(71, { rate: 25 }), r = rng(72), idx = new SpeedIndex(src.tape);
  for (let step = 0; step < 220; step++) {
    src.step(1 + Math.floor(r() * 40));
    const now = src.clock + (r() < 0.3 ? Math.floor(r() * 2e6) : 0), opts = { sessionStartUs: r() < 0.2 ? src.clock - 12 * MIN : -Infinity };
    for (const unit of ['prints', 'contracts', 'orders']) assert.deepStrictEqual(instantSpeed(idx, unit, now, opts), instantSpeedRef(idx, unit, now, opts), unit + ' step ' + step);
  }
  assert.ok(idx.memo.get('prints:1000000:250000').at.filter(x => x === x).length > 1000, 'samples are kept');
});

test('chart: exchange clock seconds kept per minute = the Intl reading (DST change, fractional µs); bar statistics kept per bar = barStats()', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const { barStats } = await import('../src/desk/studies.ts');
  const root = doc.createElement('div'); root.clientWidth = 600; root.clientHeight = 400; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], stats: { enabled: true, rows: ['volume', 'cotHigh', 'cotLow'], cotFrom: 'first' } }, { requestHistory: async () => [], onConfig() {} });
  const src = liveTape(81, { rate: 12 }), store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' }, sessionStart: 0, tape: src.tape, ready: true, version: 1 });
  c.setStore(store); c.frame();
  const ref = tsec => { const p = exchangeClock(c.sessKey(), tsec * 1000); return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) / 1000; };
  const r = rng(82), dst = Date.UTC(2026, 10, 1, 7, 0, 0) / 1000; // 02:00 CDT → 01:00 CST
  for (let k = 0; k < 3000; k++) { const t = (k < 1500 ? dst - 5400 + r() * 10800 : 1.79e9 + r() * 4e7) + (r() < 0.5 ? 0 : r()); assert.equal(c.clockSeconds(t), ref(t), 'clock at ' + t); }
  for (let step = 0; step < 80; step++) {
    src.step(1 + Math.floor(r() * 30)); store.version++; c.invalidate(); c.frame();
    for (const bar of c.bars.slice(-12)) for (const cotFrom of ['first', 'last']) assert.deepStrictEqual(c.statOf(bar, src.tape, cotFrom), barStats(bar, src.tape, { cotFrom }));
  }
  c.dispose();
});

test('browser store: source fields beyond the newest 50,000 prints are dropped oldest first, as before (kept trim iterator)', async () => {
  const { MarketStore } = await import('../src/desk/store.ts');
  const { TAPE_META_KEEP } = await import('../src/core/tape.mjs');
  const store = new MarketStore('sim|CME:ESZ6'), ref = new Map(), r = rng(5);
  Object.assign(store, { ready: true, tape: new Tape(16), inst: { exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25 } });
  let i = 0;
  for (let step = 0; step < 140; step++) {
    const rows = []; for (let k = 0, n = 200 + Math.floor(r() * 800); k < n; k++, i++) rows.push([i, 'A' + i, '', i, '']);
    if (r() < 0.2 && i > 10) rows.push([i - 3, 'again', '', 0, '']); // a re-sent entry keeps its place
    store.tick({ meta: rows });
    for (const [j, a, b, c, d] of rows) ref.set(j, [a, b, c, d]); while (ref.size > TAPE_META_KEEP) ref.delete(ref.keys().next().value);
    if (step % 20 === 19) assert.deepStrictEqual([...store.tape.meta], [...ref]);
  }
  assert.ok(i > TAPE_META_KEEP * 1.5);
});

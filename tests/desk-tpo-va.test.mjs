// TPO value area and VAH/VAL (PROJECT F09.06; src/desk/tpo.ts tpoValueArea and the chart's TPO column): from TPO period
// counts (never volume), grown from the TPO POC two price rows at a time — the larger pair first, the upper pair on a
// tie, a single row at the edge, a price with no TPO counting 0 — until ≥ the chosen share of all TPOs is inside.
// Worked examples by hand; an independent re-implementation checks many seeded profiles; settings and display.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { computeTpo, tpoValueArea, readTpoSettings, defaultTpoSettings } = await import('../src/desk/tpo.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6, S0 = us('2026-10-05T22:00:00Z');
/** A TPO result from counts per price (synthetic periods), with the TPO POC rule (most periods; nearest the middle; lower). */
function fromCounts(counts) {
  const rows = new Map(Object.entries(counts).map(([t, n]) => [Number(t), Array.from({ length: n }, (_, k) => k)]).filter(([, ks]) => ks.length));
  const ticks = [...rows.keys()], high = Math.max(...ticks), low = Math.min(...ticks), mid = (high + low) / 2;
  let max = 0; for (const ks of rows.values()) max = Math.max(max, ks.length);
  let poc = null; for (const [t, ks] of rows) if (ks.length === max && (poc === null || Math.abs(t - mid) < Math.abs(poc - mid) || (Math.abs(t - mid) === Math.abs(poc - mid) && t < poc))) poc = t;
  return { rows, poc, high, low, max };
}
/** Independent re-implementation (array of counts from low to high; indices, not ticks). */
function independent(counts, poc, pct) {
  const lo0 = Math.min(...Object.keys(counts).map(Number)), hi0 = Math.max(...Object.keys(counts).map(Number));
  const c = []; for (let t = lo0; t <= hi0; t++) c.push(counts[t] || 0);
  const total = c.reduce((a, b) => a + b, 0); let i = poc - lo0, j = i, inside = c[i];
  while (inside / total < pct / 100 - 1e-12 && (i > 0 || j < c.length - 1)) {
    const up = c.slice(j + 1, j + 3), dn = c.slice(Math.max(0, i - 2), i), su = up.reduce((a, b) => a + b, 0), sd = dn.reduce((a, b) => a + b, 0);
    if (up.length && (!dn.length || su >= sd)) { j += up.length; inside += su; } else { i -= dn.length; inside += sd; }
  }
  return { val: i + lo0, vah: j + lo0, inside, total };
}

test('worked examples: pairs, the larger pair first, the upper pair on a tie, a single row at the edge, empty prices count 0', () => {
  // 103:1 · 102:3 (POC) · 101:1 · 100:1 → 6 TPOs, 70 % needs ≥ 4.2. Start 3; above: 103 alone = 1; below: 101+100 = 2 → add below → 5 ≥ 4.2.
  let va = tpoValueArea(fromCounts({ 100: 1, 101: 1, 102: 3, 103: 1 }), 70);
  assert.deepEqual([va.val, va.vah, va.inside, va.total, va.insidePct, va.poc], [100, 102, 5, 6, 83.3, 102]);
  assert.deepEqual(va.steps, [{ side: 'down', from: 100, to: 101, tpos: 2, inside: 5 }]);
  // Tie: 99:1 · 100:1 · 101:4 (POC) · 102:1 · 103:1 → 8 TPOs, needs ≥ 5.6. Above 102+103 = 2, below 100+99 = 2 → equal → upper pair → 6.
  va = tpoValueArea(fromCounts({ 99: 1, 100: 1, 101: 4, 102: 1, 103: 1 }), 70);
  assert.deepEqual([va.val, va.vah, va.inside, va.steps.map(s => s.side)], [101, 103, 6, ['up']]);
  // Edge: 100:3 · 101:5 (POC) · 102:1 · 103:1 · 104:1 → 11, needs ≥ 7.7. Above 102+103 = 2; below only 100 = 3 → below → 8.
  va = tpoValueArea(fromCounts({ 100: 3, 101: 5, 102: 1, 103: 1, 104: 1 }), 70);
  assert.deepEqual([va.val, va.vah, va.inside, va.steps], [100, 101, 8, [{ side: 'down', from: 100, to: 100, tpos: 3, inside: 8 }]]);
  // A price inside the range with no TPO (observed mode: 101 never traded): it counts 0 and the value area stays contiguous.
  // 100:2 · 101:0 · 102:4 (POC) · 103:1 → 7, needs ≥ 4.9. Above 103 = 1; below 101+100 = 0+2 = 2 → below → 6: VAL 100 (101 inside, 0 TPOs).
  va = tpoValueArea(fromCounts({ 100: 2, 102: 4, 103: 1 }), 70);
  assert.deepEqual([va.val, va.vah, va.inside], [100, 102, 6]);
  // Exact share test (integers): 10 TPOs at 70 % needs exactly 7 — reached, not overshot by a rounding.
  va = tpoValueArea(fromCounts({ 100: 1, 101: 2, 102: 5, 103: 2, 104: 0, 105: 1 }), 70); // POC 102 (5); above 103+104 = 2, below 101+100 = 3 → below → 8
  assert.deepEqual([va.val, va.vah, va.inside, va.total], [100, 102, 8, 11]);
  // 50 % and 95 %: 6 TPOs: 50 % needs 3 → the POC alone; 95 % needs 5.7 → every row.
  assert.deepEqual(['val', 'vah', 'inside'].map(k => tpoValueArea(fromCounts({ 100: 1, 101: 1, 102: 3, 103: 1 }), 50)[k]), [102, 102, 3]);
  assert.deepEqual(['val', 'vah', 'inside'].map(k => tpoValueArea(fromCounts({ 100: 1, 101: 1, 102: 3, 103: 1 }), 95)[k]), [100, 103, 6]);
});

test('independent re-implementation agrees on 400 seeded profiles and five shares; the POC is the TPO POC', () => {
  let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let n = 0; n < 400; n++) {
    const counts = {}, len = 1 + Math.floor(rnd() * 25), base = 1000;
    for (let t = 0; t < len; t++) { const k = Math.floor(rnd() * 7); if (k || t === 0 || t === len - 1) counts[base + t] = k || 1; }
    const r = fromCounts(counts);
    for (const pct of [50, 60, 70, 80, 95]) {
      const a = tpoValueArea(r, pct), b = independent(counts, r.poc, pct);
      assert.deepEqual([a.val, a.vah, a.inside, a.total], [b.val, b.vah, b.inside, b.total], JSON.stringify({ counts, pct }));
      assert.ok(a.val <= a.poc && a.poc <= a.vah && a.inside * 100 >= pct * a.total);
    }
  }
});

test('from TPO counts, not volume; observed versus TPO≈; the TPO POC tie rule is kept; carried coverage notes', () => {
  // Same prices and periods, very different sizes: the value area cannot change.
  const trades = [['2026-10-05T22:00:10Z', 100], ['2026-10-05T22:00:40Z', 103], ['2026-10-05T22:31:00Z', 101], ['2026-10-05T22:32:00Z', 103], ['2026-10-05T23:01:00Z', 102], ['2026-10-05T23:02:00Z', 103], ['2026-10-05T23:31:00Z', 103]];
  const make = sizes => { const t = new Tape(4); trades.forEach(([iso, k], i) => t.push(us(iso), k, sizes(i), 1, 0)); const b = new BarBuilder({ kind: 'time', seconds: 60 }, S0); b.update(t); return { t, bars: b.bars }; };
  const small = make(() => 1), big = make(i => i === 0 ? 5000 : 1);
  const vaOf = (x, source) => tpoValueArea(computeTpo(x.bars, { periodMinutes: 30, anchorUs: S0, tape: x.t, barSeconds: 60, source }), 70);
  // Observed: 103:4 (A B C D) POC · 102:1 · 101:1 · 100:1 → 7, needs ≥ 4.9. Above: none; below 102+101 = 2 → 6 → VAL 101.
  const a = vaOf(small, 'observed'), b = vaOf(big, 'observed');
  assert.deepEqual([a.poc, a.val, a.vah, a.inside, a.total], [103, 101, 103, 6, 7]);
  assert.deepEqual(b, a, 'a 5000-lot print at 100 changes nothing: TPO counts, not volume');
  // TPO≈ (range-filled): A 100–103, B 101–103, C 102–103, D 103 → 103:4 · 102:3 · 101:2 · 100:1 → 10, needs ≥ 7: 4 + (102+101 = 5) = 9.
  const r = vaOf(small, 'range');
  assert.deepEqual([r.poc, r.val, r.vah, r.inside, r.total], [103, 101, 103, 9, 10]);
  // The TPO POC tie rule (nearest the middle, then lower) decides where the value area starts.
  const tie = fromCounts({ 100: 2, 101: 1, 104: 2 }); assert.equal(tie.poc, 100); // 100 and 104 tie; middle 102; both 2 away → lower
  assert.equal(tpoValueArea(tie, 70).poc, 100);
  // Coverage notes are the profile's own and are unchanged by the value area (computed from the same rows).
  const full = computeTpo(small.bars, { periodMinutes: 30, anchorUs: S0, tape: small.t, barSeconds: 60, dataStartUs: S0 + 10 * MIN });
  assert.ok(full.notes.some(n => n.level === 'warn' && /loaded data starts inside this session/.test(n.text)));
  assert.equal(tpoValueArea(full, 70).poc, full.poc);
  assert.equal(tpoValueArea(computeTpo([], { periodMinutes: 30, anchorUs: S0 }), 70), null);
});

test('saved value-area settings: read back safely; older charts get the defaults', () => {
  assert.deepEqual(defaultTpoSettings(), { version: 1, periodMinutes: 30, display: 'letters', source: 'observed', vaPercent: 70, vaShow: 'column', layout: 'combined', session: 'eth', scope: 'current', sessions: 3, customFrom: '', customTo: '', levels: false, singleMin: 2, windowFrom: '08:30', windowTo: '11:30', ledgeMin: 3, nakedPoc: false, nakedMax: 5, ib: false, ibPeriods: 2 });
  assert.deepEqual(readTpoSettings({ vaPercent: 80, vaShow: 'lines' }).settings.vaPercent, 80);
  assert.deepEqual(readTpoSettings({ vaPercent: 80, vaShow: 'lines' }).settings.vaShow, 'lines');
  const bad = readTpoSettings({ vaPercent: 70.5, vaShow: 'everywhere' });
  assert.deepEqual([bad.settings.vaPercent, bad.settings.vaShow], [70, 'column']);
  assert.deepEqual(bad.problems, ['TPO value area must be a whole percent 50–95: 70 used', 'unknown TPO value-area display "everywhere": column used']);
  for (const v of [49, 96, 100, '70']) assert.equal(readTpoSettings({ vaPercent: v }).problems.length, v === '70' ? 0 : 1, String(v));
});

test('the chart\'s TPO column: value area in the column, label, hover, chart lines and off; saved with the chart', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  // 22:00 @100 and @102 · 23:01 @101 and @102 · 23:35 @102 → 102: A C D (POC) · 101: C · 100: A; 70 % of 5 → 3.5: 3 + (101+100 = 2) → VAL 100.
  const t = new Tape(4); for (const [iso, k] of [['2026-10-05T22:00:10Z', 100], ['2026-10-05T22:00:40Z', 102], ['2026-10-05T23:01:00Z', 101], ['2026-10-05T23:01:30Z', 102], ['2026-10-05T23:35:00Z', 102]]) t.push(us(iso), k, 1, 1, 0);
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape: t, ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const saved = [], c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width: 130 }] }, { requestHistory: async () => [], onConfig: x => saved.push(x) });
  const texts = []; const base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y, o.fillStyle]) : k === 'measureText' ? () => ({ width: 7 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame();
  try {
    let info = JSON.parse(c.canvas.dataset.tpo);
    assert.deepEqual(info.va, { pct: 70, total: 5, inside: 5, insidePct: 100, val: 100, vah: 102, poc: 102 });
    assert.ok(texts.some(([s]) => s === 'TPO 30m · VA 70% ⓘ2'), texts.map(x => x[0]).join(' | '));
    assert.ok(texts.some(([s]) => s === 'VAH') && texts.some(([s]) => s === 'VAL'));
    assert.ok(!texts.some(([s]) => /^TPO VAH/.test(s)), 'no chart lines by default');
    const L = c.layout, col = L.profiles[0];
    c.hover = { x: col.x + 20, y: c.y(101) }; c.renderOverlay(); assert.match(c.tooltip.innerHTML, /1 period\(s\) · in value area<br>C 18:00/);
    c.hover = { x: col.x + 20, y: c.y(100) }; c.renderOverlay(); assert.match(c.tooltip.innerHTML, / · VAL<br>A 17:00/);
    // 50 % with chart lines: 50 % of 5 → 2.5: the POC alone (3) → VAL = VAH = 102. Saved with the chart.
    texts.length = 0; c.setConfig({ tpo: { ...c.config.tpo, vaPercent: 50, vaShow: 'lines' } }); c.frame();
    info = JSON.parse(c.canvas.dataset.tpo);
    assert.deepEqual([info.va.val, info.va.vah, info.va.inside], [102, 102, 3]);
    assert.deepEqual([saved.at(-1).tpo.vaPercent, saved.at(-1).tpo.vaShow], [50, 'lines']);
    assert.ok(texts.some(([s]) => s === 'TPO VAH 25.50 (50%)') && texts.some(([s]) => s === 'TPO VAL 25.50 (50%)'), texts.map(x => x[0]).join(' | '));
    // Off: no value area anywhere; the profile itself (rows, POC, notes) is unchanged.
    texts.length = 0; c.setConfig({ tpo: { ...c.config.tpo, vaShow: 'off' } }); c.frame();
    info = JSON.parse(c.canvas.dataset.tpo);
    assert.equal(info.va, null); assert.equal(info.poc, 102);
    assert.ok(texts.some(([s]) => s === 'TPO 30m ⓘ2') && !texts.some(([s]) => s === 'VAH'));
    // A label wider than the column (here: 6 px per character, 130 px column) is shortened, not spilled into the next column.
    texts.length = 0; c.setConfig({ tpo: { ...c.config.tpo, vaShow: 'column', display: 'blocks', source: 'range' } });
    const narrow = c.ctx; c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y, o.fillStyle]) : k === 'measureText' ? s => ({ width: String(s).length * 6 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
    c.frame(); c.ctx = narrow;
    assert.ok(texts.some(([s]) => s === 'TPO≈ 30m blk VA50% ⓘ3'), texts.map(x => x[0]).join(' | ')); // the full form "TPO≈ 30m · blocks · VA 50% ⓘ3" is 29 × 6 = 174 px
  } finally { c.dispose(); }
});

test('chart VAH/VAL lines: at their labelled prices (no half-tick offset), both labels readable when equal, clipped to the price plot (GPT review, line 9242)', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  // GPT's fixture: 102: A C D (POC) · 101: C · 100: A → 50 %: the POC alone, VAL = VAH = 102 (25.50); 70 %: VAL 100, VAH 102.
  const t = new Tape(4); for (const [sec, k] of [[10, 100], [40, 102], [3660, 101], [3690, 102], [5700, 102]]) t.push(S0 + sec * 1e6, k, 1, 1, 0);
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape: t, ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width: 130 }], tpo: { ...defaultTpoSettings(), vaPercent: 50, vaShow: 'lines' } }, { requestHistory: async () => [], onConfig() {} });
  c.setStore(store); c.frame();
  // Record what drawTpoLines draws and the clip in force (canvas calls, as in GPT's probe; not a pixel check).
  let active = false, clip = null, path = [], stack = [], strokes = [], labels = [];
  const original = c.drawTpoLines.bind(c); c.drawTpoLines = () => { active = true; try { return original(); } finally { active = false; } };
  const ctx0 = c.ctx;
  c.ctx = new Proxy(ctx0, { get(o, k) {
    if (k === 'save') return () => stack.push(clip);
    if (k === 'restore') return () => { clip = stack.pop() ?? null; };
    if (k === 'beginPath') return () => { path = []; };
    if (k === 'rect') return (...v) => { path.push({ rect: v }); };
    if (k === 'clip') return () => { clip = path.find(x => x.rect)?.rect ?? clip; };
    if (k === 'moveTo' || k === 'lineTo') return (...v) => { path.push({ [k]: v }); };
    if (k === 'stroke') return () => { if (active) strokes.push({ y: path[0].moveTo[1], y2: path[1].lineTo[1], clip }); };
    if (k === 'fillText') return (s, x, y) => { if (active) labels.push({ s, y, clip }); };
    return o[k]; }, set(o, k, v) { o[k] = v; return true; } });
  try {
    const plot = () => [0, 0, c.layout.plot.w, c.layout.plot.h], at = tick => Math.round(c.y(tick)) + 0.5;
    c.render();
    assert.deepEqual([c.tpoValueAreaNow().val, c.tpoValueAreaNow().vah], [102, 102]);
    // One line exactly at 25.50 (y 96.5 at 12 px/tick), not two lines a tick apart at 90.5 / 102.5.
    assert.deepEqual(strokes.map(s => [s.y, s.y2]), [[at(102), at(102)]]); assert.equal(at(102), 96.5);
    // Both labels, at distinct heights: VAH above the line, VAL below it.
    assert.deepEqual(labels.map(l => [l.s, l.y]), [['TPO VAH 25.50 (50%)', 93.5], ['TPO VAL 25.50 (50%)', 107.5]]);
    assert.ok([...strokes, ...labels].every(x => JSON.stringify(x.clip) === JSON.stringify(plot())), 'clipped to the price plot');
    // 70 %: VAH 102 and VAL 100 at their own prices.
    strokes = []; labels = []; c.setConfig({ tpo: { ...c.config.tpo, vaPercent: 70 } }); c.render();
    assert.deepEqual(strokes.map(s => s.y), [at(102), at(100)]);
    assert.deepEqual(labels.map(l => l.s), ['TPO VAH 25.50 (70%)', 'TPO VAL 25.00 (70%)']);
    // Panned so both levels are below the price plot (GPT: lines at 423.5 / 435.5 over the volume pane): nothing drawn.
    strokes = []; labels = []; c.setConfig({ tpo: { ...c.config.tpo, vaPercent: 50 } });
    c.view.top = 102.5 + (c.layout.plot.h + 25) / c.view.tickPx; c.render();
    assert.ok(at(102) > c.layout.plot.h);
    assert.deepEqual([strokes.length, labels.length], [0, 0]);
    // VAH inside, VAL (100) below the plot at 70 %: only VAH is drawn, inside the clip.
    strokes = []; labels = []; c.setConfig({ tpo: { ...c.config.tpo, vaPercent: 70 } });
    c.view.top = 102 + (c.layout.plot.h - 6) / c.view.tickPx; c.render();
    assert.ok(at(102) <= c.layout.plot.h && at(100) > c.layout.plot.h);
    assert.deepEqual([strokes.map(s => s.y), labels.map(l => l.s)], [[at(102)], ['TPO VAH 25.50 (70%)']]);
    assert.ok([...strokes, ...labels].every(x => JSON.stringify(x.clip) === JSON.stringify(plot())));
  } finally { c.dispose(); }
});

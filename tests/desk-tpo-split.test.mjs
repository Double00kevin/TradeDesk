// TPO period splitting (PROJECT F09.06; src/desk/tpo.ts tpoSplit / tpoSplitWindow and the chart's TPO column):
// the combined profile shown as one column per period — split only, or split beside the combined profile. Display
// only: every column holds exactly the prices that period counts in the combined profile, empty periods keep their
// own column (letters skipped, never reused), letters/cycles and observed/TPO≈ follow the combined result, POC and
// value area always come from the combined profile, and the newest columns are shown when not all fit.
// Expected values are worked by hand in the comments and re-derived independently from the raw trades.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { computeTpo, tpoDigest, tpoValueArea, tpoSplit, tpoSplitWindow, tpoSplitDigest, readTpoSettings, defaultTpoSettings, tpoLetter, TPO_ALPHABET } = await import('../src/desk/tpo.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
// CME trading day 2026-10-06 opens 2026-10-05 22:00 UTC (17:00 CDT). 30-minute periods: A 22:00, B 22:30, C 23:00, D 23:30.
//   A: 22:00:10 @100, 22:00:40 @102, 22:05:10 @100 again, 22:05:20 @103 (101 never trades in A)
//   B: nothing
//   C: 23:01:00 @101, 23:01:30 @102
//   D: 23:35:00 @102
const S0 = us('2026-10-05T22:00:00Z');
const TRADES = [['2026-10-05T22:00:10Z', 100], ['2026-10-05T22:00:40Z', 102], ['2026-10-05T22:05:10Z', 100], ['2026-10-05T22:05:20Z', 103],
  ['2026-10-05T23:01:00Z', 101], ['2026-10-05T23:01:30Z', 102], ['2026-10-05T23:35:00Z', 102]];
const tapeOf = (trades = TRADES) => { const t = new Tape(4); trades.forEach(([iso, tick], i) => t.push(typeof iso === 'number' ? iso : us(iso), tick, 1 + (i % 3), i % 2 ? 1 : -1, 0)); return t; };
const barsOf = (spec, tape) => { const b = new BarBuilder(spec, S0); b.update(tape); return b.bars; };
const tpoOf = (trades, o = {}) => { const tape = tapeOf(trades); return computeTpo(barsOf(o.spec || { kind: 'time', seconds: 60 }, tape), { periodMinutes: 30, anchorUs: S0, tape, barSeconds: (o.spec || { seconds: 60 }).seconds ?? null, ...o }); };
/** Independent split from the raw trades: per period (from the first to the last traded one) its traded prices, or its low–high (TPO≈). */
function independentSplit(trades, minutes, range = false) {
  const per = new Map();
  for (const [iso, tick] of trades) { const k = Math.floor(((typeof iso === 'number' ? iso : us(iso)) - S0) / (minutes * MIN)); (per.get(k) || per.set(k, new Set()).get(k)).add(tick); }
  const ks = [...per.keys()].sort((a, b) => a - b), out = [];
  for (let k = ks[0]; k <= ks[ks.length - 1]; k++) {
    const set = per.get(k); let ticks = set ? [...set].sort((a, b) => a - b) : [];
    if (range && ticks.length) { const lo = ticks[0], hi = ticks[ticks.length - 1]; ticks = []; for (let t = lo; t <= hi; t++) ticks.push(t); }
    out.push([k, TPO_ALPHABET[k % 52], Math.floor(k / 52), S0 + k * minutes * MIN, set ? ticks.length : 'empty', set ? ticks[0] : null, set ? ticks[ticks.length - 1] : null]);
  }
  return out;
}
/** Split and combined hold the same TPOs: rebuild the combined rows from the columns and compare. */
function assertConsistent(r, cols, what) {
  const rows = new Map(); for (const c of cols) for (const t of c.ticks) (rows.get(t) || rows.set(t, []).get(t)).push(c.k);
  assert.deepEqual([...rows].sort((a, b) => a[0] - b[0]), [...r.rows].map(([t, ks]) => [t, [...ks]]).sort((a, b) => a[0] - b[0]), what + ': rows rebuilt from the columns');
  let total = 0; for (const ks of r.rows.values()) total += ks.length;
  assert.equal(cols.reduce((n, c) => n + c.ticks.length, 0), total, what + ': same number of TPOs');
  assert.deepEqual(cols.filter(c => !c.empty).map(c => [c.k, c.ticks.length]), r.periods.map(p => [p.k, p.prices]), what + ': each column = its period');
  assert.deepEqual(cols.filter(c => c.empty).map(c => c.k), r.skipped, what + ': empty columns = skipped periods');
  assert.ok(cols.every(c => c.empty === (c.ticks.length === 0 && !c.noPrice)), what + ': only periods without a bar are empty');
  assert.ok(cols.every(c => !c.noPrice || (!c.empty && c.ticks.length === 0 && c.low === null && c.high === null)), what + ': a period without located prices has no prices and no range');
}

test('split columns by hand: one per period, an empty period keeps its own column, observed versus TPO≈', () => {
  const r = tpoOf(TRADES), cols = tpoSplit(r);
  // A: 100 102 103 (101 not traded in A) · B: no bar → empty, its letter skipped · C: 101 102 · D: 102.
  assert.deepEqual(tpoSplitDigest(cols), [[0, 'A', 0, S0, 3, 100, 103], [1, 'B', 0, S0 + 30 * MIN, 'empty', null, null], [2, 'C', 0, S0 + 60 * MIN, 2, 101, 102], [3, 'D', 0, S0 + 90 * MIN, 1, 102, 102]]);
  assert.deepEqual(cols.map(c => c.ticks), [[100, 102, 103], [], [101, 102], [102]]);
  assert.deepEqual(tpoSplitDigest(cols), independentSplit(TRADES, 30));
  assertConsistent(r, cols, 'observed');
  // TPO≈: A 100–103 (101 filled), C 101–102, D 102 — the same rule as the combined profile.
  const rr = tpoOf(TRADES, { source: 'range' }), rc = tpoSplit(rr);
  assert.deepEqual(rc.map(c => c.ticks), [[100, 101, 102, 103], [], [101, 102], [102]]);
  assert.deepEqual(tpoSplitDigest(rc), independentSplit(TRADES, 30, true));
  assertConsistent(rr, rc, 'TPO≈');
  // The combined POC / value area are not changed by splitting (computed from the same result): POC 102 (A C D).
  // 6 TPOs, 70 % → ≥ 4.2: POC 3; above 103 alone = 1, below 101+100 = 2 → below → 5: VAL 100, VAH 102.
  assert.equal(r.poc, 102); assert.deepEqual(['val', 'vah', 'inside', 'total'].map(k => tpoValueArea(r, 70)[k]), [100, 102, 5, 6]);
  assert.deepEqual(tpoSplit({ ...r, periods: [], rows: new Map() }), []);
});

test('split and combined agree on 300 seeded sessions (periods 1–90 min, observed and TPO≈, gaps, overflow cycles)', () => {
  let seed = 4242; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  let gaps = 0, cycles = 0;
  for (let n = 0; n < 300; n++) {
    const minutes = [1, 2, 3, 5, 7, 15, 30, 60, 90][Math.floor(rnd() * 9)], range = rnd() < 0.4, trades = [];
    let tSec = Math.floor(rnd() * 600); const end = 60 * (30 + Math.floor(rnd() * 600)), center = 1000;
    while (tSec < end) { trades.push([S0 + tSec * 1e6, center + Math.floor((rnd() - 0.5) * 24)]); tSec += 1 + Math.floor(rnd() < 0.05 ? rnd() * 5400 : rnd() * 240); }
    const r = tpoOf(trades, { periodMinutes: minutes, source: range ? 'range' : 'observed' }), cols = tpoSplit(r);
    assertConsistent(r, cols, 'case ' + n);
    assert.deepEqual(tpoSplitDigest(cols), independentSplit(trades, minutes, range), 'case ' + n + ': independent');
    assert.deepEqual(cols.map(c => [c.letter, c.cycle]), cols.map(c => { const l = tpoLetter(c.k); return [l.letter, l.cycle]; }));
    if (r.skipped.length) gaps++; if (cols.some(c => c.cycle > 0)) cycles++;
  }
  assert.ok(gaps > 20 && cycles > 20, 'the seeds exercise empty periods (' + gaps + ') and letter cycles (' + cycles + ')');
});

test('no future data: at every clock the split comes only from trades up to it, built live or from scratch', () => {
  // One trade a minute 22:00–23:59 except 22:40–23:01 (period 22:45–23:00 empty); a live bar builder is fed one trade at a time.
  const all = []; for (let m = 0; m < 120; m++) if (m < 40 || m >= 62) all.push([S0 + (m * 60 + 15) * 1e6, 1000 + ((m * 7) % 11) - 5]);
  const tape = new Tape(4), live = new BarBuilder({ kind: 'time', seconds: 300 }, S0), memo = new WeakMap();
  for (let i = 0; i < all.length; i++) {
    tape.push(all[i][0], all[i][1], 1, 1, 0); live.update(tape);
    const r = computeTpo(live.bars, { periodMinutes: 15, anchorUs: S0, tape, barSeconds: 300, memo, latest: true }), C = all[i][0];
    const cols = tpoSplit(r), upto = all.slice(0, i + 1);
    assert.deepEqual(tpoSplitDigest(cols), independentSplit(upto, 15), 'at trade ' + i);
    assert.ok(cols.every(c => c.startUs <= C), 'no column starts after the clock (trade ' + i + ')');
    // The same clock from scratch (a recording ending at C) gives the same columns and digest.
    const fresh = tapeOf(upto);
    assert.deepEqual(tpoSplitDigest(tpoSplit(computeTpo(barsOf({ kind: 'time', seconds: 300 }, fresh), { periodMinutes: 15, anchorUs: S0, tape: fresh, barSeconds: 300, latest: true }))), tpoSplitDigest(cols), 'fresh at trade ' + i);
  }
});

test('columns that do not fit: the newest are shown, one cell marks the earlier ones', () => {
  // 10 columns of 7 px in 124 px: all fit (17). 60 columns: 17 cells → 16 newest shown (44–59), 44 earlier not shown.
  assert.deepEqual(tpoSplitWindow(10, 7, 124), { from: 0, count: 10, hidden: 0, later: 0, offset: 0 });
  assert.deepEqual(tpoSplitWindow(17, 7, 124), { from: 0, count: 17, hidden: 0, later: 0, offset: 0 });
  assert.deepEqual(tpoSplitWindow(18, 7, 124), { from: 2, count: 16, hidden: 2, later: 0, offset: 0 });
  assert.deepEqual(tpoSplitWindow(60, 7, 124), { from: 44, count: 16, hidden: 44, later: 0, offset: 0 });
  assert.deepEqual(tpoSplitWindow(5, 7, 3), { from: 4, count: 1, hidden: 4, later: 0, offset: 0 }); // never fewer than one column
  assert.deepEqual(tpoSplitWindow(0, 7, 124), { from: 0, count: 0, hidden: 0, later: 0, offset: 0 });
});

test('saved layout: combined by default, older charts get it silently, anything malformed is reported', () => {
  assert.equal(defaultTpoSettings().layout, 'combined');
  assert.deepEqual(readTpoSettings({ periodMinutes: 15 }), { settings: { ...defaultTpoSettings(), periodMinutes: 15 }, problems: [] }); // an older saved chart
  for (const v of ['split', 'both', 'combined']) assert.equal(readTpoSettings({ layout: v }).settings.layout, v);
  const bad = readTpoSettings({ layout: 'columns' });
  assert.equal(bad.settings.layout, 'combined'); assert.deepEqual(bad.problems, ['unknown TPO layout "columns": combined used']);
});

/** A chart with the TPO column on the minimal DOM; fillText / fillRect calls are recorded (canvas calls, not pixels). */
async function chartOf(trades, cfg = {}, width = 130) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape: tapeOf(trades), ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const saved = [], c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width }], tpo: { ...defaultTpoSettings(), ...cfg } }, { requestHistory: async () => [], onConfig: x => saved.push(x) });
  const rec = { texts: [], rects: [] }, base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (s, x, y) => rec.texts.push([String(s), x, y, o.fillStyle]) : k === 'fillRect' ? (x, y, w, h) => rec.rects.push([x, y, w, h, o.fillStyle]) : k === 'measureText' ? () => ({ width: 7 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame();
  return { c, rec, saved, info: () => JSON.parse(c.canvas.dataset.tpo), redraw() { rec.texts.length = 0; rec.rects.length = 0; c.frame(); } };
}
const letterAt = (texts, x, tick, y) => texts.filter(([s, tx, ty]) => tx === x && ty === y).map(t => t[0]);

test('the chart column split by period: letters at their column, the empty period as a gap, POC and value area unchanged', async () => {
  const { c, rec, saved, info, redraw } = await chartOf(TRADES);
  try {
    const combined = info(), col = c.layout.profiles[0];
    assert.equal(combined.split, null); // combined layout: no split drawn
    c.setConfig({ tpo: { ...c.config.tpo, layout: 'split' } }); redraw();
    const s = info(), x0 = col.x + 3;
    assert.equal(saved.at(-1).tpo.layout, 'split');
    assert.deepEqual([s.split.layout, s.split.columns, s.split.cell, s.split.from, s.split.count, s.split.hidden, s.split.shown, s.split.empty, s.split.x0], ['split', 4, 7, 0, 4, 0, [0, 1, 2, 3], [1], x0]);
    assert.deepEqual(s.split.digest, independentSplit(TRADES, 30));
    // Column j at x0 + 7j: A (j 0) at 100 102 103, nothing at 101; C (j 2) at 101 102; D (j 3) at 102.
    for (const [x, tick, want] of [[x0, 100, ['A']], [x0, 101, []], [x0, 102, ['A']], [x0, 103, ['A']], [x0 + 14, 101, ['C']], [x0 + 14, 102, ['C']], [x0 + 14, 100, []], [x0 + 21, 102, ['D']], [x0 + 21, 103, []]])
      assert.deepEqual(letterAt(rec.texts, x, tick, c.y(tick)), want, 'x ' + (x - x0) + ' tick ' + tick);
    // B (j 1): no letter, a dotted gap (1×1 dots) in the middle of its cell, over the profile's range.
    assert.ok(!rec.texts.some(([str, x]) => x === x0 + 7 && /^[A-Za-z]$/.test(str)));
    const dots = rec.rects.filter(([x, , w, h]) => x === x0 + 7 + 3 && w === 1 && h === 1);
    assert.ok(dots.length >= 10 && dots.every(([, y]) => y >= c.y(103.5) && y < c.y(99.5)), 'dots ' + dots.length);
    // POC / value area / rows: identical to the combined layout (display only).
    for (const k of ['rows', 'poc', 'va', 'periods', 'skipped', 'notes']) assert.deepEqual(s[k], combined[k], k);
    assert.ok(rec.texts.some(([str]) => str === 'TPO 30m · split · VA 70% ⓘ2'), rec.texts.map(x => x[0]).join(' | '));
    // POC price (102) letters in the POC colour in every column that counts it.
    const poc = rec.texts.filter(([str, x, y]) => y === c.y(102) && x >= x0 && x < x0 + 28 && /^[A-D]$/.test(str));
    assert.deepEqual(poc.map(t => t[0]), ['A', 'C', 'D']); assert.equal(new Set(poc.map(t => t[3])).size, 1);
    // Hover: a column gives its period identity and whether the price counts there; the gap says why it is empty.
    c.hover = { x: x0 + 15, y: c.y(101) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /^<b>C 18:00–18:30<\/b> · 2 price\(s\) 25\.25–25\.50<br>25\.25: counted in this period$/); assert.equal(c.tooltip.dataset.tpoPeriod, '2');
    c.hover = { x: x0 + 1, y: c.y(101) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<b>A 17:00–17:30<\/b> · 3 price\(s\) 25\.00–25\.75<br>25\.25: not counted in this period/);
    c.hover = { x: x0 + 9, y: c.y(101) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /<b>B 17:30–18:00<\/b> · no bar in this period \(no trades recorded or loaded there\): its letter is skipped, not reused/);
    // Split beside combined: the combined profile at the right (3 letters × 7 + 8 = 29 px), split columns at the left.
    c.setConfig({ tpo: { ...c.config.tpo, layout: 'both' } }); redraw();
    const b = info(), cx = col.x + 130 - 29;
    assert.equal(saved.at(-1).tpo.layout, 'both'); assert.equal(b.split.x0, x0); assert.equal(b.split.count, 4);
    assert.deepEqual(letterAt(rec.texts, cx + 3, 102, c.y(102)).concat(letterAt(rec.texts, cx + 10, 102, c.y(102)), letterAt(rec.texts, cx + 17, 102, c.y(102))), ['A', 'C', 'D']); // combined row 102: A C D
    assert.deepEqual(letterAt(rec.texts, x0 + 14, 101, c.y(101)), ['C']); // split column C
    assert.ok(rec.rects.some(([x, y, w, h]) => x === cx - 2 && w === 1 && h === c.layout.plot.h), 'separator');
    for (const k of ['rows', 'poc', 'va']) assert.deepEqual(b[k], combined[k], k);
    c.hover = { x: cx + 4, y: c.y(102) }; c.renderOverlay(); assert.match(c.tooltip.innerHTML, /3 period\(s\) · POC · VAH<br>A 17:00, C 18:00, D 18:30/); // the combined hover
    c.hover = { x: x0 + 22, y: c.y(102) }; c.renderOverlay(); assert.match(c.tooltip.innerHTML, /<b>D 18:30–19:00<\/b> · 1 price\(s\) 25\.50–25\.50<br>25\.50: counted in this period · POC/);
    // Blocks (rows under 9 px): one cell per column; the same columns.
    c.setConfig({ tpo: { ...c.config.tpo, layout: 'split' } }); c.view.tickPx = 6; redraw();
    const k = info(); assert.equal(k.shown, 'blocks'); assert.deepEqual(k.split.shown, [0, 1, 2, 3]); assert.equal(k.split.cell, 8);
  } finally { c.dispose(); }
});

test('more periods than fit: the newest columns are shown, ‹N marks the earlier ones (hover, dialog view), cycles kept', async () => {
  // 1-minute periods, one trade a minute 22:00–23:09 → 70 columns (k 0–69): k 52+ are cycle 2 (letters repeat from A).
  const trades = []; for (let m = 0; m < 70; m++) trades.push([S0 + (m * 60 + 5) * 1e6, 100 + (m % 5)]);
  const { c, rec, info, redraw } = await chartOf(trades, { periodMinutes: 1, layout: 'split' });
  try {
    const col = c.layout.profiles[0], s = info();
    // 130 px − 6 = 124 → 17 cells of 7 px: 16 newest columns (k 54–69) and one marker cell; 54 earlier not shown.
    assert.deepEqual([s.split.columns, s.split.from, s.split.count, s.split.hidden, s.split.x0], [70, 54, 16, 54, col.x + 3 + 7]);
    assert.deepEqual(s.split.shown, Array.from({ length: 16 }, (_, j) => 54 + j));
    assert.ok(rec.texts.some(([str, x, y]) => str === '‹54' && x === col.x + 2 && y === 10));
    // First shown column: k 54 = letter C, cycle 2 (drawn in the cycle colour), at its traded price 104.
    const first = rec.texts.filter(([str, x]) => x === col.x + 10 && /^[A-Za-z]$/.test(str));
    assert.deepEqual(first.map(t => [t[0], t[2]]), [['C', c.y(104)]]); assert.deepEqual([tpoLetter(54).letter, tpoLetter(54).cycle], ['C', 1]);
    assert.ok(!rec.texts.some(([str, x]) => x < col.x + 10 && /^[A-Za-z]$/.test(str)), 'nothing drawn for hidden columns');
    assert.deepEqual(c.tpoSplitView(), { from: 54, count: 16, hidden: 54, later: 0, columns: 70, offset: 0 });
    c.hover = { x: col.x + 4, y: c.y(102) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /^54 earlier period\(s\) not shown at this width \(A 17:00–17:01 … B<sub>2<\/sub> 17:53–17:54\): scroll with the mouse wheel over the columns, or widen the TPO column in TPO settings\. The combined profile, POC and value area include them\.$/);
    c.hover = { x: col.x + 11, y: c.y(104) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /^<b>C<sub>2<\/sub> 17:54–17:55<\/b> · 1 price\(s\) 26\.00–26\.00<br>26\.00: counted in this period$/);
    // The combined profile still holds all 70 periods.
    assert.equal(s.periods.length, 70); assert.equal(s.rows.reduce((n, r) => n + r[2], 0), 70);
    // Wider column (saved with the chart's profile columns): all 70 fit at 500 px (70 × 7 = 490 ≤ 494).
    c.setConfig({ profiles: [{ column: 'tpo', width: 500 }] }); redraw();
    assert.deepEqual([info().split.hidden, info().split.count], [0, 70]); assert.equal(c.tpoSplitView().hidden, 0);
    assert.ok(!rec.texts.some(([str]) => /^‹/.test(str)));
    // Combined again: nothing split is drawn and the view reports none.
    c.setConfig({ tpo: { ...c.config.tpo, layout: 'combined' } }); redraw();
    assert.equal(info().split, null); assert.equal(c.tpoSplitView(), null);
  } finally { c.dispose(); }
});

test('a period that traded without located prices: price detail unavailable and range unknown — not a period without a bar, never 0.00–0.00 (GPT review, line 9604)', async () => {
  // Provider minute rows (one per 30-minute period; GPT's reproducer plus a partial profile and a true gap):
  //   A 22:00 25.00 ×1 with its profile · B 22:30 25.25 ×10 WITHOUT a per-price profile · C 23:00 25.50 ×3, profile locates 1
  //   D 23:30 nothing (no bar) · E 00:00 25.75 ×1 with its profile.
  const row = (minute, price, size, profile) => ['BAR', 1, 'CME:ESZ6', 'minute', S0 + minute * MIN, S0 + (minute + 1) * MIN, price, price, price, price, size, 1, 0, size, null, null, '', profile];
  const H = [row(0, 25, 1, [[25, 0, 1, 0]]), row(30, 25.25, 10, []), row(60, 25.5, 3, [[25.5, 0, 1, 0]]), row(120, 25.75, 1, [[25.75, 0, 1, 0]])];
  const bars = historyBars(H, 0.25, 60, S0);
  const r = computeTpo(bars, { periodMinutes: 30, anchorUs: S0, barSeconds: 60 }), cols = tpoSplit(r);
  // Observed: B keeps its column (a bar, not empty) with no price and no range; C keeps its one known price (102); D is empty.
  assert.deepEqual(cols.map(c => [c.letter, c.empty, c.noPrice, c.ticks, c.low, c.high]),
    [['A', false, false, [100], 100, 100], ['B', false, true, [], null, null], ['C', false, false, [102], 102, 102], ['D', true, false, [], null, null], ['E', false, false, [103], 103, 103]]);
  assert.deepEqual(tpoSplitDigest(cols).map(d => d[4]), [1, 'no price detail', 1, 'empty', 1]);
  assertConsistent(r, cols, 'history');
  // The shared counts are unchanged: 3 TPOs (A 100, C 102, E 103), POC by the tie rule 102, and the combined coverage warning.
  assert.deepEqual(tpoDigest(r).rows, [[103, 'E', 1], [102, 'C', 1], [100, 'A', 1]]); assert.equal(r.poc, 102);
  const warn = r.notes.find(n => n.level === 'warn' && /without price detail/.test(n.text));
  assert.equal(warn.text, '2 bar(s) had traded volume without price detail (12 of 13 contracts in them have no price): only the prices the source located are counted; the rest are not filled from the bar range');
  // TPO≈ (the named approximation) uses B's low–high as before: then B has a range and is not "no price".
  const rr = computeTpo(bars, { periodMinutes: 30, anchorUs: S0, barSeconds: 60, source: 'range' });
  assert.deepEqual(tpoSplit(rr).map(c => [c.letter, c.noPrice, c.ticks]), [['A', false, [100]], ['B', false, [101]], ['C', false, [102]], ['D', false, []], ['E', false, [103]]]);

  // The chart hover on each kind of split column (GPT's setup: these bars on the real Chart, split layout).
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width: 130 }], tpo: { ...defaultTpoSettings(), layout: 'split' } }, { requestHistory: async () => [], onConfig() {} });
  c.setStore(store); c.frame(); c.bars = bars; c.cache = {};
  try {
    c.render();
    const info = JSON.parse(c.canvas.dataset.tpo), g = c.tpoGeom.split, at = (j, tick) => { c.hover = { x: g.x0 + j * g.cell + 1, y: c.y(tick) }; c.renderOverlay(); return c.tooltip.innerHTML; };
    assert.deepEqual([info.split.empty, info.split.noPrice, info.split.shown], [[3], [1], [0, 1, 2, 3, 4]]);
    const b = at(1, 101);
    assert.equal(b, '<b>B 17:30–18:00</b> · traded, but no price detail located: prices and range unknown, no TPO counted in this period<br>25.25: unknown (no price detail)<br>⚠ ' + warn.text);
    assert.doesNotMatch(b, /0\.00|price\(s\)|not counted|no bar/);
    assert.equal(c.tooltip.dataset.tpoPeriod, '1');
    // Known prices (A, and C whose profile located 1 of 3 contracts) and the true no-bar period (D) are unchanged.
    assert.equal(at(0, 100), '<b>A 17:00–17:30</b> · 1 price(s) 25.00–25.00<br>25.00: counted in this period');
    assert.equal(at(2, 102), '<b>C 18:00–18:30</b> · 1 price(s) 25.50–25.50<br>25.50: counted in this period · POC');
    assert.equal(at(3, 101), '<b>D 18:30–19:00</b> · no bar in this period (no trades recorded or loaded there): its letter is skipped, not reused');
  } finally { c.dispose(); }
});

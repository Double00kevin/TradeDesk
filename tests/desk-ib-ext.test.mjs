// Initial Balance range extensions (PROJECT F09.06; src/desk/ib.ts parseIbMultiples / ibExtensions and the chart's IB
// study): levels at IBH + m × range and IBL − m × range for configurable multiples, computed only from the installed
// Initial Balance result (no second opening-range calculation), inheriting its developing / completed / incomplete
// status, with an explicit tick-rounding policy (nearest tick; an exact half away from the IB). Expected values are worked
// by hand in the comments and re-derived independently.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';

const { BarBuilder } = await import('../src/desk/bars.ts');
const { computeIb, ibDigest, ibExtensions, ibExtensionsDigest, parseIbMultiples, readIbSettings, defaultIbSettings } = await import('../src/desk/ib.ts');
const { studySettings, studyFormProblems, STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
// The Initial Balance tests' fixture: CME trading day 2026-10-07, RTH 08:30 CT (13:30Z); 60-minute window [13:30, 14:30).
//   13:29:50 @200 (before) · 13:30:05 @205 · 13:45 @210 (high) · 14:10 @198 (low) · 14:29:59 @207 · 14:30 @220 (at the end: out) · 14:31 @195
// → IB high 210, low 198, range 12 ticks, completed.
const ETH = us('2026-10-06T22:00:00Z'), RTH = us('2026-10-07T13:30:00Z');
const T = [['2026-10-07T13:29:50Z', 200], ['2026-10-07T13:30:05Z', 205], ['2026-10-07T13:45:00Z', 210], ['2026-10-07T14:10:00Z', 198],
  ['2026-10-07T14:29:59Z', 207], ['2026-10-07T14:30:00Z', 220], ['2026-10-07T14:31:00Z', 195]];
const tapeOf = (trades = T) => { const t = new Tape(4); trades.forEach(([iso, tick], i) => t.push(typeof iso === 'number' ? iso : us(iso), tick, 1 + i, i % 2 ? 1 : -1, 0)); return t; };
const barsOf = (spec, tape) => { const b = new BarBuilder(spec, ETH); b.update(tape); return b.bars; };
const ibOf = (trades, o = {}) => { const tape = tapeOf(trades); return computeIb(barsOf({ kind: 'time', seconds: 60 }, tape), { exchange: 'CME', anchor: 'rth', minutes: 60, tape, ...o }); };
const lv = x => x.levels.map(l => [l.side, l.multiple, l.exactTicks, l.tick, l.rounded]);
/** Independent rounding: nearest tick; an exact half away from the IB (Math.round sends .5 up, so mirror it below). */
const nearestAway = (exact, side) => side === 'up' ? Math.round(exact) : -Math.round(-exact);

test('multiples: typed lists are read exactly; anything else is an error (the default is then used, never a guess)', () => {
  assert.deepEqual(parseIbMultiples('1, 2'), { multiples: [1, 2], error: null });
  assert.deepEqual(parseIbMultiples('2,1;1  0.5'), { multiples: [0.5, 1, 2], error: null }); // separators, duplicates, order
  assert.deepEqual(parseIbMultiples('.25 1.5 10'), { multiples: [0.25, 1.5, 10], error: null });
  for (const bad of ['', '0', '-1', 'x', '10.01', '0.125', '1,,abc', '1 2 3 4 5 6 7 8 9', '1e1'])
    assert.ok(parseIbMultiples(bad).error, JSON.stringify(bad));
  assert.equal(parseIbMultiples('1 2 3 4 5 6 7 8 9').error, 'Initial Balance extension multiples "1 2 3 4 5 6 7 8 9": more than 8 multiples');
  assert.equal(parseIbMultiples('0.125').error, 'Initial Balance extension multiples "0.125": "0.125" is not a number above 0 and at most 10 with up to two decimals');
});

test('saved settings: extensions off and "1, 2" by default; older charts get that silently; malformed multiples are reported', () => {
  assert.deepEqual(defaultIbSettings(), { session: 'rth', minutes: 60, extend: true, color: '', extensions: false, multiples: '1, 2' });
  assert.deepEqual(readIbSettings({ session: 'eth', minutes: 30, extend: true, color: '' }), { settings: { ...defaultIbSettings(), session: 'eth', minutes: 30 }, problems: [] }); // an older saved study
  assert.deepEqual(readIbSettings({ extensions: true, multiples: '0.5, 1.5' }).settings, { ...defaultIbSettings(), extensions: true, multiples: '0.5, 1.5' });
  const bad = readIbSettings({ extensions: true, multiples: 'one' });
  assert.deepEqual([bad.settings.multiples, bad.problems], ['1, 2', ['Initial Balance extension multiples "one": "one" is not a number above 0 and at most 10 with up to two decimals: 1, 2 used']]);
  // The Studies form: an emptied list saves the default; a bad list is reported before saving (only while extensions are on).
  assert.equal(studySettings('ib', { session: 'rth', minutes: 60, extend: true, color: '', extensions: true, multiples: '  ' }).multiples, '1, 2');
  assert.deepEqual(studyFormProblems('ib', { extensions: true, multiples: '0' }), ['Initial Balance extension multiples "0": "0" is not a number above 0 and at most 10 with up to two decimals — 1, 2 will be used']);
  assert.deepEqual(studyFormProblems('ib', { extensions: false, multiples: '0' }), []);
  assert.equal(STUDY_DEFS.ib.describe({ ...STUDY_DEFS.ib.defaults, extensions: true, multiples: '0.5, 1' }), 'IB RTH 60m ext ×0.5,1');
  assert.equal(STUDY_DEFS.ib.describe(STUDY_DEFS.ib.defaults), 'IB RTH 60m');
});

test('levels by hand: IBH + m·range above, IBL − m·range below; tick rounding is the nearest tick, an exact half away from the IB', () => {
  // The fixture's completed IB: 210 / 198, range 12 → ×0.5: 216 / 192 · ×1: 222 / 186 · ×1.5: 228 / 180 · ×2: 234 / 174 (no rounding).
  const r = ibOf(T); assert.deepEqual([r.status, r.high, r.low, r.range], ['completed', 210, 198, 12]);
  const x = ibExtensions(r, [0.5, 1, 1.5, 2]);
  assert.deepEqual(lv(x), [['up', 0.5, 216, 216, false], ['down', 0.5, 192, 192, false], ['up', 1, 222, 222, false], ['down', 1, 186, 186, false],
    ['up', 1.5, 228, 228, false], ['down', 1.5, 180, 180, false], ['up', 2, 234, 234, false], ['down', 2, 174, 174, false]]);
  assert.deepEqual([x.status, x.note], ['completed', null]);
  // Range 3 (103 / 100): ×0.5 → 104.5 → 105 (half, away: up) and 98.5 → 98 (half, away: down) · ×0.25 → 103.75 → 104 and 99.25 → 99 ·
  // ×0.33 → 103.99 → 104 and 99.01 → 99 · ×1 → 106 / 97.
  const s = { high: 103, low: 100, range: 3, status: 'completed' };
  assert.deepEqual(lv(ibExtensions(s, [0.25, 0.33, 0.5, 1])), [['up', 0.25, 103.75, 104, true], ['down', 0.25, 99.25, 99, true], ['up', 0.33, 103.99, 104, true], ['down', 0.33, 99.01, 99, true],
    ['up', 0.5, 104.5, 105, true], ['down', 0.5, 98.5, 98, true], ['up', 1, 106, 106, false], ['down', 1, 97, 97, false]]);
  // Negative prices (ticks below zero): the same policy — −8.5 → −8 above, −14.5 → −15 below.
  assert.deepEqual(lv(ibExtensions({ high: -10, low: -13, range: 3, status: 'completed' }, [0.5])), [['up', 0.5, -8.5, -8, true], ['down', 0.5, -14.5, -15, true]]);
  // Independent re-derivation over seeded ranges and every two-decimal multiple 0.01–3.00.
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let n = 0; n < 200; n++) {
    const low = Math.floor(rnd() * 4000) - 2000, range = 1 + Math.floor(rnd() * 60), m = (1 + Math.floor(rnd() * 300)) / 100;
    const [up, dn] = ibExtensions({ high: low + range, low, range, status: 'completed' }, [m]).levels;
    const eUp = (low + range) + m * range, eDn = low - m * range; // floating point here: compared within 1e-9; the rounding uses exact hundredths
    assert.ok(Math.abs(up.exactTicks - eUp) < 1e-9 && Math.abs(dn.exactTicks - eDn) < 1e-9, JSON.stringify({ low, range, m }));
    const hUp = (low + range) * 100 + Math.round(m * 100) * range, hDn = low * 100 - Math.round(m * 100) * range;
    assert.deepEqual([up.tick, dn.tick], [nearestAway(hUp / 100, 'up'), nearestAway(hDn / 100, 'down')], JSON.stringify({ low, range, m }));
  }
});

test('the extensions come only from the Initial Balance result and inherit its status; no range → no levels', () => {
  // Developing (data ends at 14:10): provisional. Incomplete (data starts 13:45): may be wrong. Both from the result's own high/low/range.
  const dev = ibOf(T.slice(0, 4)), inc = ibOf(T.slice(2));
  assert.deepEqual([dev.status, dev.high, dev.low], ['developing', 210, 198]);
  assert.deepEqual(ibExtensionsDigest(ibExtensions(dev, [1])), { status: 'developing', note: 'extensions are provisional: they move while the Initial Balance range develops', levels: [['up', 1, 222, 222, false], ['down', 1, 186, 186, false]] });
  assert.deepEqual([inc.status, ibExtensions(inc, [1]).note], ['incomplete', 'extensions come from an incomplete Initial Balance and may be wrong']);
  // Exactly the result's fields: a result with another high (range field unchanged, 12) moves only the upper level (no separate calculation).
  assert.deepEqual(lv(ibExtensions({ ...dev, high: 211 }, [1])).map(l => l[3]), [211 + 12, 198 - 12]);
  // Only a trade before today's RTH open (so the previous day's window, not loaded: incomplete, no price) → no levels.
  // One price in the window: range 0 → no levels (said so).
  assert.deepEqual(ibExtensionsDigest(ibExtensions(ibOf(T.slice(0, 1)), [1])), { status: 'incomplete', note: 'no extensions: no Initial Balance range yet', levels: [] });
  assert.deepEqual(ibExtensionsDigest(ibExtensions(ibOf(T.slice(0, 2)), [1])), { status: 'developing', note: 'no extensions: the Initial Balance range is 0 ticks', levels: [] });
  assert.deepEqual(ibExtensions(null, [1]).levels, []);
});

test('no future data: at every trade the extensions equal those of a recording ending there and use only trades up to it', () => {
  // One trade a minute 13:00–15:00Z with a wandering price; a live 5-minute bar builder fed one trade at a time.
  const all = []; for (let m = 0; m <= 120; m++) all.push([us('2026-10-07T13:00:00Z') + m * MIN + 7e6, 200 + Math.round(12 * Math.sin(m / 7)) + (m % 3)]);
  const tape = new Tape(4), live = new BarBuilder({ kind: 'time', seconds: 300 }, ETH);
  for (let i = 0; i < all.length; i++) {
    tape.push(all[i][0], all[i][1], 1, 1, 0); live.update(tape);
    const a = computeIb(live.bars, { exchange: 'CME', anchor: 'rth', minutes: 60, tape }), upto = all.slice(0, i + 1), fresh = tapeOf(upto);
    const b = computeIb(barsOf({ kind: 'time', seconds: 300 }, fresh), { exchange: 'CME', anchor: 'rth', minutes: 60, tape: fresh });
    const ea = ibExtensionsDigest(ibExtensions(a, [0.5, 1, 2])), eb = ibExtensionsDigest(ibExtensions(b, [0.5, 1, 2]));
    assert.deepEqual([ibDigest(a).status, ea], [ibDigest(b).status, eb], 'at trade ' + i);
    // Independently: the extremes of the trades up to here inside [13:30, 14:30).
    const inside = upto.filter(([t]) => t >= RTH && t < RTH + 60 * MIN).map(x => x[1]);
    if (inside.length > 1 && Math.max(...inside) > Math.min(...inside)) {
      const hi = Math.max(...inside), lo = Math.min(...inside), R = hi - lo;
      assert.deepEqual(ea.levels.filter(l => l[1] === 1).map(l => l[3]), [hi + R, lo - R], 'independent at trade ' + i);
    }
  }
});

test('the chart\'s IB study draws labelled extension levels at their rounded ticks, in the IB status style; saved with the chart', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const make = (trades, settings) => {
    const store = new MarketStore('sim|CME:ESZ6');
    Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: ETH, tape: tapeOf(trades), ready: true, version: 1 });
    const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
    const saved = [], c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 240, tickPx: 6 }, studies: [{ id: 'ib-1', type: 'ib', enabled: true, settings }] }, { requestHistory: async () => [], onConfig: x => saved.push(x) });
    const rec = { texts: [], strokes: [] }, base = c.ctx; let path = [], dash = [];
    c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (s, x, y) => rec.texts.push([String(s), x, y]) : k === 'measureText' ? () => ({ width: 7 })
      : k === 'beginPath' ? () => { path = []; } : k === 'moveTo' || k === 'lineTo' ? (x, y) => path.push([x, y]) : k === 'setLineDash' ? d => { dash = d; } : k === 'stroke' ? () => rec.strokes.push({ path, dash: [...dash] }) : o[k],
      set: (o, k, v) => { o[k] = v; return true; } });
    c.setStore(store); c.frame(); return { c, rec, saved };
  };
  const { c, rec, saved } = make(T, { session: 'rth', minutes: 60, extend: true, color: '', extensions: true, multiples: '0.5, 1, 1.29' });
  try {
    const info = JSON.parse(c.canvas.dataset.ib_ib_1);
    assert.deepEqual([info.status, info.high, info.low, info.range], ['completed', 210, 198, 12]);
    // ×1.29 → 15.48 ticks: 225.48 → 225 (≈ 56.25) and 182.52 → 183 (≈ 45.75).
    assert.deepEqual(info.extensions, { status: 'completed', note: null, levels: [['up', 0.5, 216, 216, false], ['down', 0.5, 192, 192, false], ['up', 1, 222, 222, false], ['down', 1, 186, 186, false], ['up', 1.29, 225.48, 225, true], ['down', 1.29, 182.52, 183, true]] });
    const labels = rec.texts.map(t => t[0]).filter(s => /^IB[HL][+−]/.test(s));
    assert.deepEqual(labels, ['IBH+0.5× 54.00', 'IBL−0.5× 48.00', 'IBH+1× 55.50', 'IBL−1× 46.50', 'IBH+1.29× ≈56.25', 'IBL−1.29× ≈45.75']);
    // Lines at the drawn tick (pixel-rounded), from the window start to the right edge (extend on); completed IB → extension dash [3, 2].
    const W = c.layout.plot.w, x0 = Math.max(0, c.xForTime(RTH));
    for (const tick of [216, 192, 222, 186, 225, 183]) assert.ok(rec.strokes.some(s => s.path.length > 1 && s.path[0][1] === Math.round(c.y(tick)) + 0.5 && s.path[0][0] === x0 && s.path[1][0] === W && s.dash.join() === '3,2'), 'line at ' + tick);
    // The rounded levels are drawn at the rounded tick, never at the exact fractional level.
    for (const exact of [225.48, 182.52]) assert.ok(!rec.strokes.some(s => s.path.length > 1 && s.path[0][1] === Math.round(c.y(exact)) + 0.5), 'no line at ' + exact);
    // Labels above the upper levels and below the lower ones.
    const at = name => rec.texts.find(t => t[0] === name);
    assert.equal(at('IBH+1× 55.50')[2], Math.round(c.y(222)) + 0.5 - 3); assert.equal(at('IBL−1× 46.50')[2], Math.round(c.y(186)) + 0.5 + 11);
    // Off: no extension labels or levels (the IB itself unchanged); saved with the chart.
    rec.texts.length = 0; rec.strokes.length = 0;
    c.setConfig({ studies: [{ id: 'ib-1', type: 'ib', enabled: true, settings: { session: 'rth', minutes: 60, extend: false, color: '', extensions: false, multiples: '0.5, 1' } }] }); c.frame();
    assert.equal(JSON.parse(c.canvas.dataset.ib_ib_1).extensions, null);
    assert.ok(!rec.texts.some(t => /^IB[HL][+−]/.test(t[0])) && rec.texts.some(t => t[0] === 'IBL 49.50'));
    assert.deepEqual(saved.at(-1).studies[0].settings, { session: 'rth', minutes: 60, extend: false, color: '', extensions: false, multiples: '0.5, 1' });
  } finally { c.dispose(); }
  // Developing: provisional, dashed [6, 3], labelled "(developing)". Incomplete: dotted [2, 3], labelled "⚠". Extend off: lines end at the window end.
  const dev = make(T.slice(0, 4), { session: 'rth', minutes: 60, extend: false, extensions: true, multiples: '1' });
  try {
    const x1 = Math.min(dev.c.layout.plot.w, dev.c.xForTime(RTH + 60 * MIN));
    assert.deepEqual(dev.rec.texts.map(t => t[0]).filter(s => /^IB[HL][+−]/.test(s)), ['IBH+1× 55.50 (developing)', 'IBL−1× 46.50 (developing)']);
    assert.ok(dev.rec.strokes.some(s => s.path.length > 1 && s.path[0][1] === Math.round(dev.c.y(222)) + 0.5 && s.path[1][0] === x1 && s.dash.join() === '6,3'));
    assert.equal(JSON.parse(dev.c.canvas.dataset.ib_ib_1).extensions.note, 'extensions are provisional: they move while the Initial Balance range develops');
  } finally { dev.c.dispose(); }
  const inc = make(T.slice(2), { session: 'rth', minutes: 60, extensions: true, multiples: '1' });
  try {
    assert.deepEqual(inc.rec.texts.map(t => t[0]).filter(s => /^IB[HL][+−]/.test(s)), ['IBH+1× 55.50 ⚠', 'IBL−1× 46.50 ⚠']);
    assert.ok(inc.rec.strokes.some(s => s.path.length > 1 && s.path[0][1] === Math.round(inc.c.y(186)) + 0.5 && s.dash.join() === '2,3'));
  } finally { inc.c.dispose(); }
  // A malformed saved list: reported with the result; the default 1, 2 is drawn.
  const bad = make(T, { session: 'rth', minutes: 60, extensions: true, multiples: 'two' });
  try {
    const x = JSON.parse(bad.c.canvas.dataset.ib_ib_1);
    assert.deepEqual(x.problems, ['Initial Balance extension multiples "two": "two" is not a number above 0 and at most 10 with up to two decimals: 1, 2 used']);
    assert.deepEqual(x.extensions.levels.map(l => [l[1], l[3]]), [[1, 222], [1, 186], [2, 234], [2, 174]]);
  } finally { bad.c.dispose(); }
});

test('the dialog\'s exact extension price keeps full precision — never the instrument\'s display rounding (GPT review, line 10392)', async () => {
  const { ibExactPrice } = await import('../src/desk/ib.ts');
  const { makeInstrument, formatTick } = await import('../src/core/instrument.mjs');
  // GPT's cases, ×0.5 above a 3-tick IB: 6E IBH 22003 → exact 22004.5 ticks × 0.00005 = 1.100225 (display precision would say 1.10023);
  // ZN IBH 6403 → 6404.5 / 64 = 100.0703125 (would say 100.070313). The drawn, tick-rounded prices are unchanged: 1.10025 and 100'02.5.
  for (const [exchange, symbol, high, exact, drawn] of [['CME', '6EZ6', 22003, '1.100225', '1.10025'], ['CBOT', 'ZNZ6', 6403, '100.0703125', "100'02.5"]]) {
    const inst = makeInstrument(exchange, symbol), [up] = ibExtensions({ high, low: high - 3, range: 3, status: 'completed' }, [0.5]).levels;
    assert.deepEqual([up.exactTicks, up.tick, up.rounded], [high + 1.5, high + 2, true]);
    assert.equal(ibExactPrice(up.exactTicks, inst.tickSize), exact, symbol);
    assert.equal(formatTick(inst, up.tick), drawn, symbol);
  }
  // ES stays as before (55.62 for 222.48 ticks); negatives, zero and whole prices.
  assert.deepEqual([[222.48, 0.25], [-8.5, 0.25], [-0.5, 0.25], [0, 0.25], [103.99, 1], [10.25, 0.0001], [4401.5, 0.03125]].map(([t, s]) => ibExactPrice(t, s)),
    ['55.62', '-2.125', '-0.125', '0', '103.99', '0.001025', '137.546875']);
  // Independent exactness over seeded cases: tick sizes as fractions p/q; the printed decimal D with k decimals must satisfy
  // D·10^-k = (hundredths/100)·(p/q) exactly, i.e. digits·100·q = hundredths·p·10^k (integers), with no trailing zero.
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const sizes = [[1, 4], [1, 100], [5, 100000], [1, 64], [1, 32], [1, 128], [1, 2], [5, 1], [1, 10000], [1, 1000000]];
  for (let n = 0; n < 400; n++) {
    const [p, q] = sizes[n % sizes.length], hundredths = Math.floor((rnd() - 0.3) * 4e8), text = ibExactPrice(hundredths / 100, p / q);
    const m = text.match(/^(-?)(\d+)(?:\.(\d*[1-9]))?$/); assert.ok(m, text);
    const k = (m[3] || '').length, digits = BigInt((m[1] ? '-' : '') + m[2] + (m[3] || ''));
    assert.equal(digits * 100n * BigInt(q), BigInt(hundredths) * BigInt(p) * 10n ** BigInt(k), JSON.stringify({ hundredths, p, q, text }));
  }
  // The Initial Balance dialog uses exactly this formatter for the "(exact …)" text (no display-precision rounding left in it).
  const { readFileSync } = await import('node:fs');
  const panel = readFileSync(new URL('../src/desk/panels/chart-panel.ts', import.meta.url), 'utf8'), line = panel.match(/const tickText = ([^\r\n]+);/)[1];
  assert.equal(line, '(t: number) => ibExactPrice(t, inst.tickSize)');
  assert.ok(panel.includes("' (exact ' + tickText(e.exactTicks) + ', rounded to the nearest tick, halves away from the IB)'"));
});

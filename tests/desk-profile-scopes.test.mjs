// Volume-profile scopes on the chart (PROJECT F09.04 / F09.05; src/desk/profiles.ts and the chart's "Session volume
// profiles" study): chosen trading dates, typed exchange-time ranges (each or combined), the visible bars, and legs
// between the Zig Zag study's confirmed swings; placement at the start, the end or the chart's right edge.
// Expected values are worked by hand in the comments or summed independently from the raw trades; range edges, bars
// crossing them (tape-built and history), overlapping ranges, missing data and replay causality are exercised through the
// real calculation and chart paths.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart, tradingDate } from '../src/core/session.mjs';
import { anchorText } from '../src/core/vwap.mjs';
import { computeStudy } from '../src/core/studylib.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { sessionLevels } = await import('../src/desk/levels.ts');
const { finishProfile } = await import('../src/desk/studies.ts');
const { profileLayout, datesLayout, rangesLayout, swingsLayout, layoutDigest, readLayoutSettings, defaultLayoutSettings, parseRanges, parseDates } = await import('../src/desk/profiles.ts');
const { composite, defaultSettings: defaultComposite } = await import('../src/desk/composite.ts');
const { tpoLoadedFrom } = await import('../src/desk/tpo.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
const S0 = us('2026-10-05T22:00:00Z');
const eth = u => segmentStart('CME', Math.floor(u / 1000), 'eth'), rth = u => segmentStart('CME', Math.floor(u / 1000), 'rth');
const KA = S0 / 1000, KB = us('2026-10-06T22:00:00Z') / 1000, KC = us('2026-10-07T22:00:00Z') / 1000;
// The trades of the layouts test. CME is on Chicago time (CDT, UTC−5, in October): 22:10Z = 17:10 exchange time.
// A (TD 10-06): 22:10Z 100×5 sell · 22:20Z 101×2 buy · 22:30Z 100×3 buy · 23:00Z 102×10 sell
// B (TD 10-07): 22:05Z 105×4 buy · 22:06Z 106×4 sell · 10-07 14:00Z 104×1 no side
// C (TD 10-08): 22:01Z 103×2 sell · 10-08 13:00Z 102×1 buy · 13:01Z 107×1 buy
const TRADES = [['2026-10-05T22:10:00Z', 100, 5, -1], ['2026-10-05T22:20:00Z', 101, 2, 1], ['2026-10-05T22:30:00Z', 100, 3, 1], ['2026-10-05T23:00:00Z', 102, 10, -1],
  ['2026-10-06T22:05:00Z', 105, 4, 1], ['2026-10-06T22:06:00Z', 106, 4, -1], ['2026-10-07T14:00:00Z', 104, 1, 0],
  ['2026-10-07T22:01:00Z', 103, 2, -1], ['2026-10-08T13:00:00Z', 102, 1, 1], ['2026-10-08T13:01:00Z', 107, 1, 1]];
const tapeOf = trades => { const t = new Tape(4); for (const [iso, tick, size, side] of trades) t.push(typeof iso === 'number' ? iso : us(iso), tick, size, side, 0); return t; };
const barsOf = (spec, tape) => { const b = new BarBuilder(spec, S0); b.update(tape); return b.bars; };
const SPECS = [{ kind: 'time', seconds: 60 }, { kind: 'time', seconds: 300 }, { kind: 'time', seconds: 3600 }, { kind: 'tick', count: 3 }, { kind: 'volume', size: 7 }];
const set = x => ({ ...defaultLayoutSettings(), ...x });
const ranges = (bars, tape, x, loadedFromUs = tpoLoadedFrom(bars, tape).us) => rangesLayout(bars, set({ layout: 'ranges', ...x }), { exchange: 'CME', tape, loadedFromUs, fmt: u => anchorText(u, 'CME') });
const rows = d => [...d.profile.rows].sort((a, b) => b[0] - a[0]);
/** Independent: per-price [sell, buy, unknown] of the raw trades inside any of the [from, to) windows (each trade once). */
const rawRows = (trades, windows) => { const m = new Map(); for (const [iso, tick, size, side] of trades) { const t = typeof iso === 'number' ? iso : us(iso); if (!windows.some(([a, b]) => t >= a && t < b)) continue; let r = m.get(tick); if (!r) m.set(tick, r = [0, 0, 0]); r[side < 0 ? 0 : side > 0 ? 1 : 2] += size; } return [...m].sort((a, b) => b[0] - a[0]); };
const txt = u => anchorText(u, 'CME');

test('ranges by hand: [from, to) by each trade\'s own time — a trade exactly at the start counts, one exactly at the end does not — for every bar type', () => {
  const tape = tapeOf(TRADES);
  for (const spec of SPECS) {
    const bars = barsOf(spec, tape), name = JSON.stringify(spec);
    // 17:10 → 17:20: the 22:10Z sell 5 at 100 is in; the 22:20Z trade is exactly at the end: out.
    const r1 = ranges(bars, tape, { ranges: '2026-10-05 17:10 → 2026-10-05 17:20' }).profiles;
    assert.deepEqual(r1.map(rows), [[[100, [5, 0, 0]]]], name);
    // 17:15 → 18:00: 22:20Z 101 buy 2 and 22:30Z 100 buy 3 in; 23:00Z (exactly at the end) out. POC 100 (3); 70 % of 5 = 3.5 → 101 → VA 100–101.
    const r2 = ranges(bars, tape, { ranges: '2026-10-05 17:15 -> 2026-10-05 18:00', variant: 'bidask' }).profiles[0];
    assert.deepEqual([rows(r2), r2.profile.poc, r2.profile.val, r2.profile.vah, r2.sell, r2.buy, r2.unknown, r2.unsplit, r2.developing], [[[101, [0, 2, 0]], [100, [0, 3, 0]]], 100, 100, 101, 0, 5, 0, 0, false], name);
    // A 60-minute bar (22:00–23:00Z) or a 3-trade tick bar crosses both edges: split by trade time, nothing left out.
  }
  // Many ranges with edges exactly on trade times, one minute either side, and across sessions: each equals the raw trades inside, for every bar type.
  const times = TRADES.map(t => us(t[0])), edges = [...new Set(times.flatMap(t => [t - MIN, t, t + MIN]))].sort((a, b) => a - b);
  let checked = 0;
  for (let i = 0; i < edges.length; i += 2) for (let j = i + 1; j < edges.length; j += 3) {
    const from = edges[i], to = edges[j], text = txt(from) + ' → ' + txt(to);
    for (const spec of SPECS) {
      const bars = barsOf(spec, tape), got = ranges(bars, tape, { ranges: text }).profiles, want = rawRows(TRADES, [[from, to]]);
      assert.deepEqual(got.length ? rows(got[0]) : [], want, text + ' ' + JSON.stringify(spec));
      if (got.length) { const f = finishProfile(new Map(want.map(([t, r]) => [t, [...r]])), want.reduce((s, [, r]) => s + r[0] + r[1] + r[2], 0), 0.7); assert.deepEqual([got[0].profile.poc, got[0].profile.val, got[0].profile.vah], [f.poc, f.val, f.vah]); }
      checked++;
    }
  }
  assert.ok(checked > 300, String(checked));
});

test('combined ranges: the union — overlapping ranges count a trade once, a gap between ranges is left out, and a bar spanning the gap without trade times is reported, not counted', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 3600 }, tape);
  // 17:00 → 17:25 and 17:20 → 17:35 overlap at 17:20–17:25 (the 22:20Z 101×2 buy is in both).
  const both = '2026-10-05 17:00 → 2026-10-05 17:25; 2026-10-05 17:20 → 2026-10-05 17:35';
  const each = ranges(bars, tape, { ranges: both });
  assert.deepEqual(each.profiles.map(rows), [[[101, [0, 2, 0]], [100, [5, 0, 0]]], [[101, [0, 2, 0]], [100, [0, 3, 0]]]]);
  const one = ranges(bars, tape, { ranges: both, combine: true });
  // Union 22:00–22:35Z: 100 [5,3,0], 101 [0,2,0]; total 10 (12 if the shared trade were counted twice).
  assert.deepEqual([one.profiles.length, rows(one.profiles[0]), one.profiles[0].profile.total], [1, [[101, [0, 2, 0]], [100, [5, 3, 0]]], 10]);
  assert.ok(one.notes.some(n => n.text === 'ranges overlap: a trade inside two of them counts once'));
  // A gap: 17:00 → 17:15 and 17:25 → 17:35 — the 22:20Z trade in the gap is out: 100 [5,3,0] only. The 60-minute bar crosses all four edges: split by trade time.
  const gap = '2026-10-05 17:00 → 2026-10-05 17:15; 2026-10-05 17:25 → 2026-10-05 17:35';
  const g = ranges(bars, tape, { ranges: gap, combine: true }).profiles[0];
  assert.deepEqual([rows(g), g.unsplit], [[[100, [5, 3, 0]]], 0]);
  // History (no trade times): minutes 22:10Z (100, sell 5), 22:20Z (101, buy 2), 22:30Z (100, buy 3) in one 60-minute bar 22:00–22:31Z.
  // Its start (22:00Z) and its last minute (22:30Z) both lie inside the union, but it also holds the gap's minute:
  // it cannot be split, so it is left out and reported — counting it would put the gap's 101×2 in the profile.
  const row = (iso, price, size, buy, sell) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, price, price, price, price, size, size, buy, sell, null, null, '', [[price, 0, buy, sell]]];
  const H = [row('2026-10-05T22:10:00Z', 25, 5, 0, 5), row('2026-10-05T22:20:00Z', 25.25, 2, 2, 0), row('2026-10-05T22:30:00Z', 25, 3, 3, 0)];
  const hb = historyBars(H, 0.25, 3600, S0);
  assert.equal(hb.length, 1);
  const h = rangesLayout(hb, set({ layout: 'ranges', ranges: gap, combine: true }), { exchange: 'CME', tape: null, loadedFromUs: us('2026-10-05T22:10:00Z'), fmt: txt });
  assert.equal(h.profiles.length, 0);
  assert.ok(h.notes.some(n => n.level === 'warn' && n.text.endsWith(': 1 bar(s) span a range edge without trade times to split by and are left out — choose a smaller bar size')), h.notes.map(n => n.text).join('\n'));
  // The same history as one-minute bars: nothing to split; the union holds the 22:10Z and 22:30Z minutes.
  const hm = rangesLayout(historyBars(H, 0.25, 60, S0), set({ layout: 'ranges', ranges: gap, combine: true }), { exchange: 'CME', tape: null, loadedFromUs: us('2026-10-05T22:10:00Z'), fmt: txt }).profiles[0];
  assert.deepEqual([rows(hm), hm.unsplit], [[[100, [5, 3, 0]]], 0]);
  // Combined ranges equal the raw trades in the union for every bar type.
  for (const spec of SPECS) {
    const b = barsOf(spec, tape), d = ranges(b, tape, { ranges: both + '; 2026-10-06 17:00 → 2026-10-06 17:06', combine: true }).profiles[0];
    assert.deepEqual(rows(d), rawRows(TRADES, [[us('2026-10-05T22:00:00Z'), us('2026-10-05T22:35:00Z')], [us('2026-10-06T22:00:00Z'), us('2026-10-06T22:06:00Z')]]), JSON.stringify(spec));
  }
});

test('range coverage and typing: before / partly before the loaded data, not reached, still open; invalid, reversed, DST-skipped and too many ranges are stated', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 60 }, tape);
  const r = ranges(bars, tape, { ranges: '2026-10-05 16:00 → 2026-10-05 17:10; 2026-10-05 17:00 → 2026-10-05 17:25; 2026-10-09 08:00 → 2026-10-09 09:00; 2026-10-08 08:00 → 2026-10-08 10:00' }, us('2026-10-05T22:10:00Z'));
  const all = [...r.notes, ...r.profiles.flatMap(d => d.notes)].map(n => n.level + ': ' + n.text);
  assert.ok(all.includes('warn: 2026-10-05 16:00 → 2026-10-05 17:10: entirely before the loaded data — load more history days'), all.join('\n'));
  assert.ok(all.includes('warn: 2026-10-05 17:00 → 2026-10-05 17:25: the loaded data starts at 2026-10-05 17:10, inside the range — its start is missing'));
  assert.ok(all.includes('info: 2026-10-09 08:00 → 2026-10-09 09:00: not reached yet by the loaded data'));
  assert.ok(all.includes('info: 2026-10-09 08:00 → 2026-10-09 09:00: no trades inside'));
  assert.ok(all.includes('info: 2026-10-08 08:00 → 2026-10-08 10:00: still open — the loaded data ends inside it'));
  // Profiles: the partly-loaded one (partial; 22:10Z sell 5 and 22:20Z buy 2) and the open one (developing; 13:00Z 102 buy 1 and 13:01Z 107 buy 1).
  assert.deepEqual(r.profiles.map(d => [d.partial, d.developing, d.profile.total]), [[true, false, 7], [false, true, 2]]);
  assert.deepEqual(rows(r.profiles[1]), [[107, [0, 1, 0]], [102, [0, 1, 0]]]);
  // Typing problems: each stated, the rest used.
  const p = parseRanges('yesterday; 2026-10-05 18:00 → 2026-10-05 17:00; 2026-03-08 02:30 → 2026-03-08 03:30; 2026-10-05 17:00 → 2026-10-05 17:10', 'CME');
  assert.equal(p.ranges.length, 1);
  assert.equal(p.problems.length, 3, p.problems.join('\n'));
  assert.ok(p.problems[0].startsWith('"yesterday" is not "from → to"'));
  assert.ok(p.problems[1].includes('the end must be after the start'));
  assert.ok(p.problems[2].startsWith('"2026-03-08 02:30 → 2026-03-08 03:30": ') && p.problems[2].endsWith(': left out'), p.problems[2]);
  const many = Array.from({ length: 22 }, (_, i) => '2026-10-05 17:' + String(i + 10).padStart(2, '0') + ' → 2026-10-05 18:00').join('; ');
  const m = parseRanges(many, 'CME'); assert.deepEqual([m.ranges.length, m.problems], [20, ['more than 20 ranges: the first 20 are used']]);
  // Nothing typed: stated, nothing drawn.
  assert.deepEqual(ranges(bars, tape, { ranges: '' }).notes.map(n => n.text), ['no range typed (Settings: ranges, e.g. 2026-10-06 08:30 → 2026-10-06 10:00)']);
});

test('chosen trading dates: each or combined (equal to the composite panel), missing and invalid dates stated; with the RTH split a date selects all its segments', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 300 }, tape), dateOf = u => tradingDate('CME', u / 1000); // as the chart
  const ss = sessionLevels(bars, { segmentOf: eth, keyUs: 1000, tape, loadedFromUs: tpoLoadedFrom(bars, tape).us, developing: false }).sessions;
  const each = datesLayout(ss, set({ layout: 'dates', dates: '2026-10-06, 2026-10-08 2026-10-09;2026-02-30' }), dateOf);
  assert.deepEqual(each.profiles.map(d => [d.keys, d.profile.poc, d.profile.total]), [[[KA], 102, 20], [[KC], 103, 4]]);
  assert.ok(each.notes.some(n => n.text === 'not in the loaded data: 2026-10-09 (load more history days, or no session that day)'));
  assert.ok(each.notes.some(n => n.text === 'dates: "2026-02-30" is not a date (YYYY-MM-DD): left out'));
  // Combined A + C: 107 [0,1,0] 103 [2,0,0] 102 [10,1,0] 101 [0,2,0] 100 [5,3,0]; total 24; POC 102 (11);
  // 70 % = 16.8: above 103 + 104 = 2 < below 101 + 100 = 10 → 21 → VAL 100, VAH 102.
  const one = datesLayout(ss, set({ layout: 'dates', dates: '2026-10-06,2026-10-08', combine: true }), dateOf).profiles;
  assert.deepEqual(one.map(d => [d.keys, d.profile.poc, d.profile.val, d.profile.vah, d.profile.total, d.sell, d.buy, d.unknown]), [[[KA, KC], 102, 100, 102, 24, 17, 7, 0]]);
  const panel = composite(barsOf({ kind: 'time', seconds: 60 }, tape), { ...defaultComposite(), sessions: [KA, KC] }, 'CME').profile;
  assert.deepEqual([[...one[0].profile.rows].sort((a, b) => a[0] - b[0]), one[0].profile.poc, one[0].profile.val, one[0].profile.vah], [[...panel.rows].sort((a, b) => a[0] - b[0]), panel.poc, panel.val, panel.vah]);
  // The RTH split: trading date 2026-10-07 is B's overnight segment (22:05Z, 22:06Z) and its regular-hours segment (14:00Z).
  const sr = sessionLevels(bars, { segmentOf: rth, keyUs: 1000, tape, loadedFromUs: tpoLoadedFrom(bars, tape).us, developing: false }).sessions;
  const b = datesLayout(sr, set({ layout: 'dates', dates: '2026-10-07' }), dateOf).profiles;
  assert.deepEqual(b.map(d => [d.keys[0], d.profile.total]), [[KB, 8], [rth(us('2026-10-07T14:00:00Z')), 1]]);
  assert.deepEqual(parseDates('').dates, []);
  assert.deepEqual(datesLayout(ss, set({ layout: 'dates' }), dateOf).notes.map(n => n.text), ['no trading dates chosen (Settings: dates, e.g. 2026-10-06, 2026-10-08)']);
});

// Swing fixture: one trade a minute; prices (ticks) and sizes chosen so each leg's POC is unique.
// i:      0    1    2    3    4    5   6    7    8    9
// price 100  104  108  104  100   96 100  104  106  103   size = i + 1
// Zig Zag, reversal 8: low 100 @0 confirmed at 2 (108 − 100 = 8); high 108 @2 confirmed at 4 (108 − 100); low 96 @5 confirmed at 7 (104 − 96).
// Legs: (0, 2] = bars 1–2 (104×2, 108×3 → POC 108); (2, 5] = bars 3–5 (104×4, 100×5, 96×6 → POC 96);
// developing (5, 9] = bars 6–9 (100×7, 104×8, 106×9, 103×10 → POC 103).
const SWING = [100, 104, 108, 104, 100, 96, 100, 104, 106, 103].map((p, i) => [S0 + (i + 1) * MIN, p, i + 1, i % 2 ? 1 : -1]);

test('swing legs by hand; completed legs never change as bars arrive, and every leg uses only the bars up to each moment', () => {
  const tape = tapeOf(SWING), bars = barsOf({ kind: 'time', seconds: 60 }, tape);
  assert.deepEqual(computeStudy('zigzag', bars, { p: { reversal: 8 } })._pivots.map(q => [q.index, q.kind, q.confirmedAt]), [[0, 'low', 2], [2, 'high', 4], [5, 'low', 7]]);
  const r = swingsLayout(bars, set({ layout: 'swings', reversal: 8, sessions: 5 }));
  assert.deepEqual(r.profiles.map(d => [d.first, d.last, d.profile.poc, d.profile.total, d.developing]), [[1, 2, 108, 5, false], [3, 5, 96, 15, false], [6, 9, 103, 34, true]]);
  assert.deepEqual(swingsLayout(bars, set({ layout: 'swings', reversal: 8, sessions: 2 })).profiles.map(d => [d.first, d.last]), [[3, 5], [6, 9]]);
  // Bar by bar, as live: the result equals a fresh build from the trades so far; completed legs equal the final ones once they exist.
  const final = new Map(r.profiles.filter(d => !d.developing).map(d => [d.first + ':' + d.last, layoutDigest({ profiles: [d], notes: [] })]));
  const live = new Tape(4), lb = new BarBuilder({ kind: 'time', seconds: 60 }, S0);
  for (let i = 0; i < SWING.length; i++) {
    live.push(...SWING[i], 0); lb.update(live);
    const a = swingsLayout(lb.bars, set({ layout: 'swings', reversal: 8 })), b = swingsLayout(barsOf({ kind: 'time', seconds: 60 }, tapeOf(SWING.slice(0, i + 1))), set({ layout: 'swings', reversal: 8 }));
    assert.deepEqual(layoutDigest(a), layoutDigest(b), 'at bar ' + i);
    for (const d of a.profiles.filter(x => !x.developing)) assert.deepEqual(layoutDigest({ profiles: [d], notes: [] }), final.get(d.first + ':' + d.last), 'completed leg at bar ' + i);
    if (i < 2) assert.ok(a.notes.some(n => n.text === 'no swing confirmed yet at this reversal'), 'bar ' + i);
    for (const d of a.profiles) assert.ok(d.last <= i);
  }
});

test('saved settings: the new scope fields are read, malformed ones reported; older saved studies get the defaults silently', () => {
  assert.deepEqual(readLayoutSettings({ layout: 'multiple', sessions: 5 }), { settings: defaultLayoutSettings(), problems: [] });
  assert.deepEqual(readLayoutSettings({ layout: 'ranges', ranges: ' 2026-10-05 17:00 → 2026-10-05 18:00 ', dates: '2026-10-06', combine: true, reversal: 12, placement: 'right' }).settings,
    { ...defaultLayoutSettings(), layout: 'ranges', ranges: '2026-10-05 17:00 → 2026-10-05 18:00', dates: '2026-10-06', combine: true, reversal: 12, placement: 'right' });
  for (const layout of ['dates', 'visible', 'swings']) assert.equal(readLayoutSettings({ layout }).settings.layout, layout);
  const bad = readLayoutSettings({ ranges: 7, dates: [], combine: 'yes', reversal: 0.5, placement: 'left' });
  assert.deepEqual(bad.settings, defaultLayoutSettings());
  assert.deepEqual(bad.problems, ['session profiles: dates must be text: cleared', 'session profiles: ranges must be text: cleared', 'session profiles: combine must be on or off: off used',
    'session profiles: swing reversal must be a whole number of ticks 1–100000: 20 used', 'session profiles: unknown placement "left": start used']);
});

/** A chart with one session-profiles study on a simulated store; ctx drawing recorded. */
async function chartWith(settings, store) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [],
    studies: [{ id: 'vp', type: 'vprofiles', enabled: true, settings: { ...STUDY_DEFS.vprofiles.defaults, ...settings } }] }, { requestHistory: async () => [], onConfig() {} });
  const rects = [], base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillRect' ? (x, y, w, h) => rects.push([x, y, w, h, o.fillStyle]) : k === 'measureText' ? () => ({ width: 7 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame();
  return { c, rects };
}
async function storeOf(symbol, trades) {
  const { MarketStore } = await import('../src/desk/store.ts');
  const s = new MarketStore('sim|CME:' + symbol);
  Object.assign(s, { inst: { key: 'CME:' + symbol, symbol, exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape: tapeOf(trades), ready: true, version: 1 });
  return s;
}

test('the chart: visible bars recomputed as the view scrolls; placement at the end and at the right edge (rows grow left); ranges hovered; an instrument switch recomputes', async () => {
  // Visible bars: the drawn profile equals the raw trades of the bars in view, after every scroll.
  const { c } = await chartWith({ layout: 'visible', placement: 'right', width: 0.5 }, await storeOf('ESZ6', TRADES));
  try {
    c.view.spacing = 40;
    const n = c.bars.length; assert.ok(n >= 8, String(n));
    for (const right of [n - 1, n - 4, n - 7]) {
      c.view.rightIndex = right; c.view.follow = false; c.dirty = true; c.frame(); // a scroll
      const info = JSON.parse(c.canvas.dataset.vprofiles_vp), d = info.profiles[0], first = d.first, last = d.last;
      assert.ok(last === right && first <= right && first >= 0, JSON.stringify([first, last]));
      const from = c.bars[first].start, to = c.bars[last + 1]?.start ?? Infinity;
      assert.deepEqual(d.rows.map(([lo, , s, b, u]) => [lo, [s, b, u]]), rawRows(TRADES, [[from, to]]), 'view ending at bar ' + right);
      assert.equal(d.developing, right === c.bars.length - 1);
      // Right edge: the box ends at the plot's right edge, width = 50 % of 40 % of the plot.
      const W = c.layout.plot.w; assert.ok(Math.abs(info.geom[0].x1 - W) < 1e-6 && Math.abs(info.geom[0].x1 - info.geom[0].x0 - Math.max(24, W * 0.2)) < 1e-6, JSON.stringify(info.geom));
    }
    assert.equal(c.layoutInfo()[0].profiles.length, 1);
  } finally { c.dispose(); }
  // End placement: each session's box ends at its last bar's right edge; the POC row grows left from there.
  const e = await chartWith({ layout: 'multiple', sessions: 3, placement: 'end', width: 0.5 }, await storeOf('ESZ6', TRADES));
  try {
    e.c.view.spacing = 30; e.c.view.rightIndex = e.c.bars.length - 1; e.c.dirty = true; e.c.frame();
    const info = JSON.parse(e.c.canvas.dataset.vprofiles_vp), half = 15;
    // Each box ends at its last bar's right edge and is half its time span long (session A: 4 bars × 30 px → 60 px).
    for (const g of info.geom) { const d = info.profiles[g.i], span = (d.last - d.first + 1) * 30; assert.ok(Math.abs(g.x1 - (e.c.x(d.last) + half)) < 1e-6 && Math.abs(g.x1 - g.x0 - Math.max(24, span * 0.5)) < 1e-6, JSON.stringify(g)); }
    // Session A's 101 row (2 of the longest 10) is drawn leftward from the box's right edge: [x1 − w/5, x1].
    const gA = info.geom.find(g => g.i === 0), w = gA.x1 - gA.x0, y101 = e.c.y(101.5), r101 = e.rects.filter(r => Math.abs(r[1] - y101) < 0.01 && r[0] >= gA.x0 - 1e-6 && r[0] + r[2] <= gA.x1 + 1e-6);
    assert.ok(r101.length === 1 && Math.abs(r101[0][0] - (gA.x1 - w / 5)) < 1e-6 && Math.abs(r101[0][2] - w / 5) < 1e-6, JSON.stringify(r101));
  } finally { e.c.dispose(); }
  // Ranges on the chart: the drawn profile equals rangesLayout on the chart's bars; hover names the range; another instrument with the same times recomputes.
  const text = '2026-10-05 17:15 → 2026-10-05 18:00';
  const rc = await chartWith({ layout: 'ranges', ranges: text, width: 1 }, await storeOf('ESZ6', TRADES));
  try {
    rc.c.view.spacing = 30; rc.c.view.rightIndex = rc.c.bars.length - 1; rc.c.dirty = true; rc.c.frame();
    let info = JSON.parse(rc.c.canvas.dataset.vprofiles_vp);
    assert.deepEqual(info.profiles, layoutDigest(ranges(rc.c.bars, rc.c.store.tape, { ranges: text, width: 1 })).profiles);
    assert.deepEqual(info.profiles[0].rows, [[101, 101, 0, 2, 0], [100, 100, 0, 3, 0]]);
    const g = info.geom[0]; rc.c.hover = { x: g.x0 + 2, y: rc.c.y(100) }; rc.c.renderOverlay();
    assert.match(rc.c.tooltip.innerHTML, /^range from 2026-10-05 17:15 CME<br><b>25\.00<\/b> · POC · VAL · in value area<br>bid 0 · ask 3 · total 3 · Δ \+3$/);
    rc.c.setStore(await storeOf('NQZ6', TRADES.map(([t, p, s, d]) => [t, p + 400, s, d]))); rc.c.frame();
    info = JSON.parse(rc.c.canvas.dataset.vprofiles_vp);
    assert.deepEqual(info.profiles[0].rows, [[501, 501, 0, 2, 0], [500, 500, 0, 3, 0]]);
  } finally { rc.c.dispose(); }
});

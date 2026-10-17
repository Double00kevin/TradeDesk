// Session volume-profile layouts on the chart (PROJECT F09.04; src/desk/profiles.ts and the chart's "Session volume
// profiles" study): latest, each recent session, or one composite; volume, bid, ask, bid/ask stacked or delta.
// Expected profiles are worked by hand in the comments; the composite is also checked against the composite panel's own
// calculation (composite.ts), and cached results against fresh ones after state changes.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { sessionLevels } = await import('../src/desk/levels.ts');
const { profileLayout, variantRows, variantValue, variantMax, layoutDigest, readLayoutSettings, defaultLayoutSettings } = await import('../src/desk/profiles.ts');
const { composite, defaultSettings: defaultComposite } = await import('../src/desk/composite.ts');
const { tpoLoadedFrom } = await import('../src/desk/tpo.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
const S0 = us('2026-10-05T22:00:00Z');
const eth = u => segmentStart('CME', Math.floor(u / 1000), 'eth'), rth = u => segmentStart('CME', Math.floor(u / 1000), 'rth');
const KA = S0 / 1000, KB = us('2026-10-06T22:00:00Z') / 1000, KC = us('2026-10-07T22:00:00Z') / 1000;
// [time, tick, size, side] — side +1 buy aggressor (ask), −1 sell aggressor (bid), 0 none.
// A (TD 10-06): 22:10Z 100×5 sell · 22:20Z 101×2 buy · 22:30Z 100×3 buy · 23:00Z 102×10 sell
// B (TD 10-07): 22:05Z 105×4 buy · 22:06Z 106×4 sell · 10-07 14:00Z 104×1 no side
// C (TD 10-08): 22:01Z 103×2 sell · 10-08 13:00Z 102×1 buy · 13:01Z 107×1 buy
const TRADES = [['2026-10-05T22:10:00Z', 100, 5, -1], ['2026-10-05T22:20:00Z', 101, 2, 1], ['2026-10-05T22:30:00Z', 100, 3, 1], ['2026-10-05T23:00:00Z', 102, 10, -1],
  ['2026-10-06T22:05:00Z', 105, 4, 1], ['2026-10-06T22:06:00Z', 106, 4, -1], ['2026-10-07T14:00:00Z', 104, 1, 0],
  ['2026-10-07T22:01:00Z', 103, 2, -1], ['2026-10-08T13:00:00Z', 102, 1, 1], ['2026-10-08T13:01:00Z', 107, 1, 1]];
const tapeOf = trades => { const t = new Tape(4); for (const [iso, tick, size, side] of trades) t.push(typeof iso === 'number' ? iso : us(iso), tick, size, side, 0); return t; };
const barsOf = (spec, tape) => { const b = new BarBuilder(spec, S0); b.update(tape); return b.bars; };
const sessionsOf = (bars, tape, extra = {}) => sessionLevels(bars, { segmentOf: eth, keyUs: 1000, tape, loadedFromUs: tpoLoadedFrom(bars, tape).us, developing: false, ...extra }).sessions;
const layout = (bars, tape, settings, extra = {}) => profileLayout(sessionsOf(bars, tape, extra), { ...defaultLayoutSettings(), ...settings }, u => new Date(u / 1000).toISOString().slice(0, 16));
const view = d => ({ keys: d.keys, poc: d.profile.poc, val: d.profile.val, vah: d.profile.vah, total: d.profile.total, sides: [d.sell, d.buy, d.unknown], rows: [...d.profile.rows].sort((a, b) => b[0] - a[0]) });

test('latest, each session and composites by hand: per-side rows, POC / value area, variants and display rows', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 60 }, tape);
  // A: 102 [10,0,0] · 101 [0,2,0] · 100 [5,3,0]; total 20; POC 102; 70 % = 14: 102 (10) + below 101 + 100 (10) → VAL 100, VAH 102.
  // B: 106 [4,0,0] · 105 [0,4,0] · 104 [0,0,1]; POC tie 105 / 106 → 105; 70 % of 9: 105, above 106 + 107 = 4 > below 1 → VAH 106.
  // C: 107 [0,1,0] · 103 [2,0,0] · 102 [0,1,0]; POC 103; 70 % of 4: 103 (2), above 0 < below 1 → VAL 102.
  const A = { keys: [KA], poc: 102, val: 100, vah: 102, total: 20, sides: [15, 5, 0], rows: [[102, [10, 0, 0]], [101, [0, 2, 0]], [100, [5, 3, 0]]] };
  const B = { keys: [KB], poc: 105, val: 105, vah: 106, total: 9, sides: [4, 4, 1], rows: [[106, [4, 0, 0]], [105, [0, 4, 0]], [104, [0, 0, 1]]] };
  const C = { keys: [KC], poc: 103, val: 102, vah: 103, total: 4, sides: [2, 2, 0], rows: [[107, [0, 1, 0]], [103, [2, 0, 0]], [102, [0, 1, 0]]] };
  assert.deepEqual(layout(bars, tape, { layout: 'latest' }).profiles.map(view), [C]);
  const each = layout(bars, tape, { layout: 'multiple', sessions: 5 });
  assert.deepEqual(each.profiles.map(view), [A, B, C]);
  assert.deepEqual(each.profiles.map(d => [d.first, d.last, d.developing, d.partial]), [[0, 3, false, true], [4, 6, false, false], [7, 9, true, false]]);
  assert.ok(each.notes.some(n => n.text === 'only 3 of the 5 sessions asked for are in the loaded data — load more history days for the rest'));
  assert.ok(each.profiles[0].notes.some(n => n.level === 'warn' && n.text.endsWith('the loaded data starts after this session\'s open — its profile may be missing its start (load more history days)')));
  assert.ok(each.profiles[2].notes.some(n => n.text.endsWith(': still developing')));
  // Composite of B + C: 107 [0,1,0] 106 [4,0,0] 105 [0,4,0] 104 [0,0,1] 103 [2,0,0] 102 [0,1,0]; total 13; POC tie 105 / 106 → 105;
  // 70 % = 9.1: 105 (4); above 106 + 107 = 5 > below 104 + 103 = 3 → 107 (9); above none, below 3 → 103 (12) → VAL 103, VAH 107.
  const c2 = layout(bars, tape, { layout: 'composite', sessions: 2 }).profiles;
  assert.deepEqual(c2.map(view), [{ keys: [KB, KC], poc: 105, val: 103, vah: 107, total: 13, sides: [6, 6, 1], rows: [[107, [0, 1, 0]], [106, [4, 0, 0]], [105, [0, 4, 0]], [104, [0, 0, 1]], [103, [2, 0, 0]], [102, [0, 1, 0]]] }]);
  assert.deepEqual([c2[0].first, c2[0].last, c2[0].developing], [4, 9, true]);
  // Composite of all three: 102 [10,1,0] = 11 is the POC; 70 % of 33 = 23.1: 102 (11); below 101 + 100 = 10 > above 103 + 104 = 3 → 100 (21);
  // then above 3 → 104 (24) → VAL 100, VAH 104.
  const c3 = layout(bars, tape, { layout: 'composite', sessions: 3 }).profiles[0];
  assert.deepEqual([c3.profile.poc, c3.profile.val, c3.profile.vah, c3.profile.total, c3.sell, c3.buy, c3.unknown], [102, 100, 104, 33, 21, 11, 1]);
  // Variants (display): A's rows — volume 10 / 2 / 8, bid 10 / 0 / 5, ask 0 / 2 / 3, delta −10 / +2 / −2.
  const rows = variantRows(each.profiles[0].profile, 1);
  for (const [v, want] of [['volume', [10, 2, 8]], ['bid', [10, 0, 5]], ['ask', [0, 2, 3]], ['delta', [-10, 2, -2]], ['bidask', [10, 2, 8]]]) assert.deepEqual(rows.map(r => variantValue(r, v)), want, v);
  assert.deepEqual(rows.map(r => [r.poc, r.inValue]), [[true, true], [false, true], [false, true]]);
  assert.equal(variantMax([rows], 'delta'), 10);
  // B's rows (106 sell 4, 105 buy 4, 104 one contract without a side): delta −4 / +4 / 0 — volume without a side is never in delta, bid or ask.
  const rowsB = variantRows(each.profiles[1].profile, 1);
  for (const [v, want] of [['delta', [-4, 4, 0]], ['bid', [4, 0, 0]], ['ask', [0, 4, 0]], ['volume', [4, 4, 1]]]) assert.deepEqual(rowsB.map(r => variantValue(r, v)), want, 'B ' + v);
  // Rows of 2 ticks (the composite panel's grouping): A → [102–103] sell 10 · [100–101] sell 5, buy 5; POC / VA stay at tick level.
  assert.deepEqual(variantRows(each.profiles[0].profile, 2).map(r => [r.lo, r.hi, r.sell, r.buy, r.unknown, r.poc]), [[102, 103, 10, 0, 0, true], [100, 101, 5, 5, 0, false]]);
  // Unknown-side volume is stated for the bid, ask, delta and stacked variants (B has 1 contract without a side).
  assert.deepEqual(layout(bars, tape, { layout: 'multiple', variant: 'bid' }).profiles[1].notes.filter(n => n.text.includes('aggressor')).map(n => n.text), ['1 contracts have no aggressor side: in the total, not in bid']);
  assert.deepEqual(layout(bars, tape, { layout: 'multiple', variant: 'bidask' }).profiles[1].notes.filter(n => n.text.includes('aggressor')).map(n => n.text), ['1 contracts have no aggressor side: in the total and shown as unknown, not in bid or ask']);
  assert.deepEqual(layout(bars, tape, { layout: 'multiple', variant: 'volume' }).profiles[1].notes.filter(n => n.text.includes('aggressor')), []);
});

test('the composite equals the composite panel\'s calculation for the same sessions, and every bar type gives the same layouts', () => {
  const tape = tapeOf(TRADES), one = barsOf({ kind: 'time', seconds: 60 }, tape);
  for (const keys of [[KB, KC], [KA, KB, KC]]) {
    const panel = composite(one, { ...defaultComposite(), sessions: keys }, 'CME').profile;
    const mine = layout(one, tape, { layout: 'composite', sessions: keys.length }).profiles[0].profile;
    assert.deepEqual([[...mine.rows].sort((a, b) => a[0] - b[0]), mine.poc, mine.val, mine.vah, mine.total], [[...panel.rows].sort((a, b) => a[0] - b[0]), panel.poc, panel.val, panel.vah, panel.total], 'sessions ' + keys.length);
  }
  let first = null;
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'time', seconds: 300 }, { kind: 'time', seconds: 3600 }, { kind: 'tick', count: 3 }, { kind: 'volume', size: 7 }]) {
    const bars = barsOf(spec, tape), got = ['latest', 'multiple', 'composite'].map(l => layout(bars, tape, { layout: l, sessions: 3 }).profiles.map(view));
    if (first) assert.deepEqual(got, first, JSON.stringify(spec)); else first = got;
  }
});

test('boundaries: a bar crossing the session open is split by trade time and side; missing price detail and missing sides are reported; the RTH split', () => {
  // Tick bars of 2: [21:59:30 103×3 sell (A), 22:00:30 104×2 buy (B)] crosses the 17:00 CT open.
  const trades = [['2026-10-06T21:59:30Z', 103, 3, -1], ['2026-10-06T22:00:30Z', 104, 2, 1], ['2026-10-06T22:30:00Z', 104, 1, -1]], tape = tapeOf(trades);
  const tick = barsOf({ kind: 'tick', count: 2 }, tape); assert.ok(eth(tick[0].start) !== eth(tick[0].end));
  const a = layout(tick, tape, { layout: 'multiple' }).profiles.map(view), b = layout(barsOf({ kind: 'time', seconds: 60 }, tape), tape, { layout: 'multiple' }).profiles.map(view);
  assert.deepEqual(a, b);
  assert.deepEqual(a.map(x => x.rows), [[[103, [3, 0, 0]]], [[104, [1, 2, 0]]]]);
  // History: 13:10Z 25.00 with a profile; 13:20Z 25.25 traded 4 without price detail; 13:30Z 25.50 without aggressor sides (unknown).
  const row = (iso, price, size, fp) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, price, price, price, price, size, size, 0, 1, null, null, '', fp];
  const H = [row('2026-10-06T13:10:00Z', 25, 3, [[25, 2, 1, 0]]), row('2026-10-06T13:20:00Z', 25.25, 4, []), row('2026-10-06T13:30:00Z', 25.5, 2, [[25.5, 0, 0, 2]])];
  const hb = historyBars(H, 0.25, 60, S0), h = profileLayout(sessionLevels(hb, { segmentOf: eth, keyUs: 1000, tape: null, loadedFromUs: us('2026-10-06T13:10:00Z'), developing: false }).sessions, { ...defaultLayoutSettings(), layout: 'latest', variant: 'bidask' }, u => 'S');
  const d = h.profiles[0];
  assert.deepEqual([d.sell, d.buy, d.unknown, d.profile.total, d.noPriceVolume], [2, 1, 2, 5, 4]);
  assert.ok(d.notes.some(n => n.level === 'warn' && n.text === 'S: 1 bar(s) traded 4 contracts without price detail: not placed at any price'), d.notes.map(n => n.text).join('\n'));
  assert.ok(d.notes.some(n => n.text === '2 contracts have no aggressor side: in the total and shown as unknown, not in bid or ask'));
  // The RTH split: TD 10-08's 22:01Z trade is overnight, 13:00Z and 13:01Z are before the 13:30Z RTH open → still overnight; A, B, C by segment.
  const tapeAll = tapeOf(TRADES), barsAll = barsOf({ kind: 'time', seconds: 60 }, tapeAll);
  const r = layout(barsAll, tapeAll, { layout: 'multiple', sessions: 10 }, { segmentOf: rth });
  assert.deepEqual(r.profiles.map(x => [x.keys[0], x.profile.poc]), [[KA, 102], [KB, 105], [rth(us('2026-10-07T14:00:00Z')), 104], [KC, 103]]);
});

test('cached profiles equal a fresh calculation after side-only and repeated corrections, replacements and an instrument switch', async () => {
  // Side-only correction: one 5-lot at 100 as a buy, corrected to a sell, then back — price, size and every other bar field unchanged.
  const tape = tapeOf([[S0 + MIN, 100, 5, 1]]), cache = new Map(), spec = { kind: 'time', seconds: 60 };
  const run = (c) => profileLayout(sessionLevels(barsOf(spec, tape), { segmentOf: eth, keyUs: 1000, tape, loadedFromUs: S0, cache: c, developing: false }).sessions, { ...defaultLayoutSettings(), layout: 'latest', variant: 'bidask' });
  const same = () => { const a = run(cache), b = run(undefined); assert.deepEqual(layoutDigest(a), layoutDigest(b)); return a.profiles[0]; };
  assert.deepEqual([same().sell, same().buy], [0, 5]);
  tape.amend(0, 100, 5, -1, FLAG.CORRECTED); assert.deepEqual([same().sell, same().buy], [5, 0]);
  tape.amend(0, 100, 5, 1, FLAG.CORRECTED); assert.deepEqual([same().sell, same().buy], [0, 5]);
  tape.amend(0, 101, 5, 1, FLAG.CORRECTED); assert.equal(same().profile.poc, 101);
  tape.amend(0, 102, 5, 1, FLAG.CORRECTED); assert.equal(same().profile.poc, 102);
  // A shared cache is never reused between the levels' per-bar values and the layouts' profiles-only mode (the mode is part of its identity).
  const shared = new Map(), bars = barsOf(spec, tape);
  const lv = sessionLevels(bars, { segmentOf: eth, keyUs: 1000, tape, cache: shared, developing: false }), full = sessionLevels(bars, { segmentOf: eth, keyUs: 1000, tape, cache: shared });
  assert.deepEqual([lv.developing.poc[0], full.developing.poc[0]], [null, 102]);
  // The chart: public instrument switch with the same timestamps and sizes (ES 100 → NQ 500 → ES 100); drawn data equals a fresh calculation.
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const storeOf = (symbol, price) => { const t = new Tape(4); t.push(S0 + MIN, price, 5, 1, 0); const s = new MarketStore('sim|CME:' + symbol);
    Object.assign(s, { inst: { key: 'CME:' + symbol, symbol, exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape: t, ready: true, version: 1 }); return s; };
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [{ id: 'vp', type: 'vprofiles', enabled: true, settings: { ...STUDY_DEFS.vprofiles.defaults, layout: 'latest' } }] }, { requestHistory: async () => [], onConfig() {} });
  try {
    for (const [symbol, price] of [['ESZ6', 100], ['NQZ6', 500], ['ESZ6', 100]]) {
      c.setStore(storeOf(symbol, price)); c.frame();
      const drawn = JSON.parse(c.canvas.dataset.vprofiles_vp), fresh = layoutDigest(profileLayout(sessionLevels(c.bars, { segmentOf: u => segmentStart('CME', Math.floor(u / 60e6) * 60e3, 'eth'), keyUs: 1000, tape: c.store.tape, valueArea: 0.7, loadedFromUs: tpoLoadedFrom(c.bars, c.store.tape).us, developing: false }).sessions, { ...defaultLayoutSettings(), layout: 'latest' }, u => c.timeLabel(u, 86400) + ' ' + c.timeLabel(u, 60)));
      assert.equal(drawn.profiles[0].poc, price, symbol);
      assert.deepEqual(drawn.profiles, fresh.profiles);
    }
  } finally { c.dispose(); }
});

test('no future data: at every trade every layout uses only trades up to it, live with the resumable cache or from scratch', () => {
  const all = []; for (let t = us('2026-10-05T22:03:00Z'); t <= us('2026-10-08T21:00:00Z'); t += 29 * MIN + 11e6) all.push([t, 1000 + Math.round(10 * Math.sin(t / 5e9)), 1 + Math.floor(t / 1e9) % 4, Math.floor(t / 3e9) % 3 - 1]);
  const tape = new Tape(4), live = new BarBuilder({ kind: 'time', seconds: 300 }, S0), caches = { eth: new Map(), rth: new Map() };
  let compared = 0;
  for (let i = 0; i < all.length; i++) {
    tape.push(all[i][0], all[i][1], all[i][2], all[i][3], 0); live.update(tape);
    const upto = all.slice(0, i + 1), fresh = tapeOf(upto), fb = barsOf({ kind: 'time', seconds: 300 }, fresh);
    for (const [name, seg] of [['eth', eth], ['rth', rth]]) for (const l of ['latest', 'multiple', 'composite']) {
      const set = { ...defaultLayoutSettings(), layout: l, sessions: 3, variant: 'bidask' };
      const a = profileLayout(sessionLevels(live.bars, { segmentOf: seg, keyUs: 1000, tape, cache: caches[name], loadedFromUs: tpoLoadedFrom(live.bars, tape).us, developing: false }).sessions, set);
      const b = profileLayout(sessionLevels(fb, { segmentOf: seg, keyUs: 1000, tape: fresh, loadedFromUs: tpoLoadedFrom(fb, fresh).us, developing: false }).sessions, set);
      assert.deepEqual(layoutDigest(a), layoutDigest(b), name + ' ' + l + ' at trade ' + i);
      // Independent totals from the raw trades of the sessions shown: volume per side.
      const keys = new Set(a.profiles.flatMap(d => d.keys)), want = [0, 0, 0];
      for (const [t, , size, side] of upto) if (keys.has(seg(t))) want[side < 0 ? 0 : side > 0 ? 1 : 2] += size;
      assert.deepEqual([a.profiles.reduce((s, d) => s + d.sell, 0), a.profiles.reduce((s, d) => s + d.buy, 0), a.profiles.reduce((s, d) => s + d.unknown, 0)], want);
      compared++;
    }
  }
  assert.ok(compared > 800, String(compared));
});

test('saved settings: defaults; malformed values reported and replaced; editor and dialog fields', () => {
  assert.deepEqual(readLayoutSettings(undefined), { settings: defaultLayoutSettings(), problems: [] });
  assert.deepEqual(readLayoutSettings({ layout: 'composite', sessions: 8, variant: 'delta', scale: 'common', width: 0.3, rowTicks: 4, vaPercent: 68, pocVa: false, color: '#ff8a3d' }).settings,
    { layout: 'composite', sessions: 8, variant: 'delta', scale: 'common', width: 0.3, rowTicks: 4, vaPercent: 68, pocVa: false, color: '#ff8a3d', dates: '', ranges: '', combine: false, reversal: 20, placement: 'start',
      ratioCap: 4, imbRatio: 3, imbMin: 5, imbStack: 3, naked: false, nakedVa: false, touched: false, nodes: false, smooth: 2, minPct: 10 });
  const bad = readLayoutSettings({ layout: 'grid', variant: 'heatmap', scale: 'log', sessions: 0, rowTicks: 1.5, vaPercent: 99, width: 2, pocVa: 'yes', color: 'red' });
  assert.deepEqual(bad.settings, defaultLayoutSettings());
  assert.equal(bad.problems.length, 9);
  const defs = readFileSync(new URL('../src/desk/chart/study-defs.ts', import.meta.url), 'utf8'), panel = readFileSync(new URL('../src/desk/panels/chart-panel.ts', import.meta.url), 'utf8');
  for (const k of ["vprofiles: { label: 'Session volume profiles", "['latest', 'Latest session']", "['composite', 'Composite of the last N sessions']", "['bidask', 'Bid / ask stacked", "['delta', 'Delta"]) assert.ok(defs.includes(k), k);
  for (const k of ["id: 'vpl', label: 'VP-LAY'", 'async function layoutDialog()']) assert.ok(panel.includes(k), k);
});

test('the chart: profiles drawn at their bars (stacked bid / ask lengths), labelled and hovered; values equal the layout calculation', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const tape = tapeOf(TRADES), store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape, ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [],
    studies: [{ id: 'vp', type: 'vprofiles', enabled: true, settings: { ...STUDY_DEFS.vprofiles.defaults, layout: 'composite', sessions: 3, variant: 'bidask', width: 1 } }] }, { requestHistory: async () => [], onConfig() {} });
  const rects = [], texts = [], base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillRect' ? (x, y, w, h) => rects.push([x, y, w, h, o.fillStyle]) : k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y]) : k === 'measureText' ? () => ({ width: 7 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.view.spacing = 6; c.view.rightIndex = c.bars.length - 1; c.frame();
  try {
    const info = JSON.parse(c.canvas.dataset.vprofiles_vp), d = info.profiles[0];
    assert.deepEqual([d.poc, d.val, d.vah, d.total, d.sell, d.buy, d.unknown], [102, 100, 104, 33, 21, 11, 1]);
    assert.ok(texts.some(([s]) => s === 'composite 3 · bid/ask · developing ⚠'), texts.map(t => t[0]).join(' | '));
    // Stacked row at 102: sell 10 then buy 1 (scale: the composite's longest row, 11 at 102 → the full width).
    const x0 = c.x(0) - c.view.spacing / 2, w = Math.max(24, (c.x(c.bars.length - 1) + c.view.spacing / 2 - x0) * 1), y = c.y(102.5);
    const at102 = rects.filter(r => Math.abs(r[1] - y) < 0.01 && r[0] >= x0 - 0.01);
    assert.ok(Math.abs(at102[0][0] - x0) < 1e-6 && Math.abs(at102[0][2] - w * 10 / 11) < 1e-6, JSON.stringify(at102));
    assert.ok(Math.abs(at102[1][0] - (x0 + w * 10 / 11)) < 1e-6 && Math.abs(at102[1][2] - w * 1 / 11) < 1e-6);
    // Hover over the 102 row.
    c.hover = { x: x0 + 2, y: c.y(102) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /^composite of 3 sessions from .*<br><b>25\.50<\/b> · POC · in value area<br>bid 10 · ask 1 · total 11 · Δ -9$/);
    assert.equal(c.layoutInfo().length, 1);
  } finally { c.dispose(); }
});

test('common scale scans many price rows without a function-argument overflow', () => {
  // Supported 50-session layout, 3,000 rows in each: expected extrema are derived from the row values.
  const rows = Array.from({ length: 50 }, () => Array.from({ length: 3000 }, (_, i) => ({
    lo: 1000 + i, hi: 1000 + i, sell: i + 1, buy: 2 * (i + 1), unknown: 7,
    total: 3 * (i + 1) + 7, delta: i + 1, poc: false, inValue: false,
  })));
  assert.equal(variantMax(rows, 'volume'), 9007);
  assert.equal(variantMax(rows, 'bidask'), 9007);
  assert.equal(variantMax(rows, 'bid'), 3000);
  assert.equal(variantMax(rows, 'ask'), 6000);
  assert.equal(variantMax(rows, 'delta'), 3000);
  assert.equal(variantMax([[{ ...rows[0][0], sell: 9, buy: 1, delta: -8 }]], 'delta'), 8);
  assert.equal(variantMax([], 'volume'), 0);
  assert.equal(variantMax([[]], 'delta'), 0);
});

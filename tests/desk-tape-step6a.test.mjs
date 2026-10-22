// Step 6a (F10.01–F10.03, F10.05, E17/E18 controls, Big Trades): rules in docs/TAPE.md. Expected values are worked by hand
// from the rules (comments), not from the implementation. Each test exercises the real calculation path in
// src/core/tapeflow.mjs; the replay no-future-data check (C5) is in tests/desk-replay-causal.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { sessionStart } from '../src/core/session.mjs';
import { groupPrints, bigTradeBubbles, bubbleRadius, bubbleQuantity, readBubbleSettings, defaultBubbleSettings, nearestRank, tapeRows, rowNotes, SpeedIndex, instantSpeed, signalShown, readSignalFilters, bigTradesByPrice, sourceTime } from '../src/core/tapeflow.mjs';

const S = 1e6, MIN = 60e6, T0 = Date.UTC(2026, 9, 13, 15, 0, 0) * 1000; // 10:00 CT, inside a CME session
/** Tape from rows [timeUs, tick, size, side, flags?, lateSourceUs?]; a late row is placed at its time and keeps its source time. */
function tapeOf(rows) {
  const t = new Tape(16);
  for (const [time, tick, size, side, flags = 0, src] of rows) { const i = t.push(time, tick, size, side, flags | (src != null ? FLAG.LATE : 0)); if (src != null) t.lateSource.set(i, src); }
  return t;
}
const pick = (g, keys) => Object.fromEntries(keys.map(k => [k, g[k]]));
const sessionOf = ms => sessionStart('CME', ms);

test('aggressive orders: same exchange time and known side, consecutive; no side never groups; cancelled prints count for nothing', () => {
  const t = tapeOf([
    [T0, 100, 5, 1], [T0, 101, 3, 1],              // one buy order: 8 at 100–101 (2 prints)
    [T0, 101, 2, -1],                              // same time, other side: a new order
    [T0, 101, 4, 0], [T0, 101, 1, 0],              // no aggressor: two single prints, never one order
    [T0 + S, 102, 7, 1], [T0 + S, 102, 1, 1],      // second row of this order is…
  ]);
  t.amend(5, 102, 0, 1, FLAG.CANCELLED);           // …the first print cancelled: the order is 1 contract, 1 print
  const { groups, skipped } = groupPrints(t, 0, t.length, { group: 'order' });
  assert.deepEqual(groups.map(g => pick(g, ['side', 'volume', 'buy', 'sell', 'unknown', 'prints', 'lo', 'hi'])), [
    { side: 1, volume: 8, buy: 8, sell: 0, unknown: 0, prints: 2, lo: 100, hi: 101 },
    { side: -1, volume: 2, buy: 0, sell: 2, unknown: 0, prints: 1, lo: 101, hi: 101 },
    { side: 0, volume: 4, buy: 0, sell: 0, unknown: 4, prints: 1, lo: 101, hi: 101 },
    { side: 0, volume: 1, buy: 0, sell: 0, unknown: 1, prints: 1, lo: 101, hi: 101 },
    { side: 1, volume: 1, buy: 1, sell: 0, unknown: 0, prints: 1, lo: 102, hi: 102 },
  ]);
  assert.equal(skipped.cancelled, 1);
  // Volume-weighted price of the first order: (5·100 + 3·101) / 8 = 100.375 → 100.
  assert.equal(groups[0].tick, 100);
  // Raw: one group per non-cancelled print (6).
  assert.equal(groupPrints(t, 0, t.length, { group: 'raw' }).groups.length, 6);
});

test('a late print groups by its own exchange time, not by where it was placed (previous-print placement)', () => {
  // Buy at T0+1s (placed), then a late buy whose exchange time is T0+0.5s: placed at T0+1s, but a different order.
  const t = tapeOf([[T0 + S, 100, 2, 1], [T0 + S, 100, 3, 1, 0, T0 + S / 2]]);
  assert.equal(sourceTime(t, 1), T0 + S / 2);
  const { groups } = groupPrints(t, 0, t.length, { group: 'order' });
  assert.deepEqual(groups.map(g => [g.time, g.place, g.volume, g.late]), [[T0 + S, T0 + S, 2, 0], [T0 + S / 2, T0 + S, 3, 1]]);
  // Tape rows: the late row shows its exchange time and its placement time; LATE flag.
  const { rows } = tapeRows(t, t.length, { group: 'order' });
  assert.deepEqual(rows.map(r => [r.time, r.place, r.size, rowNotes(r).join(' ')]), [[T0 + S / 2, T0 + S, 3, 'LATE'], [T0 + S, T0 + S, 2, '']]);
});

test('identical timestamps: two same-side orders at one exchange time cannot be told apart without order ids (one group, stated)', () => {
  const t = tapeOf([[T0, 100, 4, 1], [T0, 100, 6, 1]]);
  assert.deepEqual(groupPrints(t, 0, 2, { group: 'order' }).groups.map(g => [g.volume, g.prints]), [[10, 2]]);
  // Interrupted by another side at the same time: consecutive rule → three groups.
  const u = tapeOf([[T0, 100, 4, 1], [T0, 100, 1, -1], [T0, 100, 6, 1]]);
  assert.deepEqual(groupPrints(u, 0, 3, { group: 'order' }).groups.map(g => g.volume), [4, 1, 6]);
});

test('time windows: fixed epoch-aligned buckets, both sides; delta and split modes; no window crosses a session start', () => {
  // 100 ms window: buy 10 @100, sell 4 @101, unknown 3 @101 within [T0, T0+100ms); buy 2 at T0+100ms starts the next window.
  const t = tapeOf([[T0 + 10e3, 100, 10, 1], [T0 + 50e3, 101, 4, -1], [T0 + 99e3, 101, 3, 0], [T0 + 100e3, 100, 2, 1]]);
  const { groups } = groupPrints(t, 0, t.length, { group: 'window', windowMs: 100, sessionOf });
  assert.deepEqual(groups.map(g => [g.volume, g.buy, g.sell, g.unknown, g.side]), [[17, 10, 4, 3, 0], [2, 2, 0, 0, 1]]);
  // delta = |10 − 4| = 6 (unknown never in delta); volume / split = 17.
  assert.equal(bubbleQuantity(groups[0], 'delta'), 6); assert.equal(bubbleQuantity(groups[0], 'volume'), 17); assert.equal(bubbleQuantity(groups[0], 'split'), 17);
  assert.equal(bubbleQuantity({ buy: 0, sell: 0, unknown: 5, volume: 5 }, 'delta'), null, 'no side known: no delta, never 0');
  // CME session start Tue 2026-10-13 17:00 CT = 22:00 UTC. Prints 10 ms either side, 1000 ms window → two groups in two sessions.
  const E = Date.UTC(2026, 9, 13, 22, 0, 0) * 1000;
  assert.equal(sessionOf(E / 1000), E / 1000);
  const u = tapeOf([[E - 10e3, 100, 5, 1], [E + 10e3, 100, 5, 1]]);
  const w = groupPrints(u, 0, 2, { group: 'window', windowMs: 1000, sessionOf }).groups;
  assert.equal(w.length, 2); assert.notEqual(sessionOf(w[0].time / 1000), sessionOf(w[1].time / 1000));
});

test('execution-size filter acts on prints before grouping; visual filter hides bubbles above a size', () => {
  const t = tapeOf([[T0, 100, 1, 1], [T0, 100, 1, 1], [T0, 101, 5, 1], [T0 + S, 100, 30, -1], [T0 + 2 * S, 100, 12, -1]]);
  const g = groupPrints(t, 0, t.length, { group: 'order', execMin: 2 });
  assert.deepEqual(g.groups.map(x => x.volume), [5, 30, 12]); assert.equal(g.skipped.filtered, 2);
  const capped = groupPrints(t, 0, t.length, { group: 'order', execMax: 20 });
  assert.deepEqual(capped.groups.map(x => x.volume), [7, 12]);
  // Manual threshold 10, visual max 20: the 30 is hidden, 12 shown; 5 is below the threshold.
  const { bubbles } = bigTradeBubbles(t, T0, { threshold: 10, visualMax: 20, execMin: 2 });
  assert.deepEqual(bubbles.map(b => [b.q, b.threshold, b.basis, b.dir]), [[12, 10, 'manual', -1]]);
});

test('automatic threshold: nearest-rank percentile of the trailing minutes, same session, never later data; viewport-independent', () => {
  // Minute 0: 100 buy orders of sizes 1..100 (one per 0.5 s). Minute 1: 50, 99, 100, 101.
  const rows = []; for (let k = 1; k <= 100; k++) rows.push([T0 + (k - 1) * 0.5 * S, 100, k, 1]);
  const m1 = T0 + MIN; [50, 99, 100, 101].forEach((q, k) => rows.push([m1 + k * S, 100, q, 1]));
  const t = tapeOf(rows), set = { threshold: 'auto', autoPct: 99, autoMinutes: 30, autoMinSample: 100, autoFloor: 10 };
  // Reference for minute 1: the 100 values 1..100; rank ⌈0.99·100⌉ = 99 → 99. Threshold max(10, 99) = 99.
  assert.equal(nearestRank(Array.from({ length: 100 }, (_, i) => i + 1), 99), 99);
  const r = bigTradeBubbles(t, T0, set, { sessionOf });
  assert.deepEqual(r.bubbles.map(b => [b.q, b.threshold, b.basis.n]), [[99, 99, 100], [100, 99, 100], [101, 99, 100]]);
  assert.equal(r.status.warmingUp, 100, 'minute 0 has no earlier sample: warming up, nothing drawn');
  // Scrolling (a later view start) gives the same bubbles in minute 1.
  assert.deepEqual(bigTradeBubbles(t, m1, set, { sessionOf }).bubbles.map(b => [b.q, b.threshold]), r.bubbles.map(b => [b.q, b.threshold]));
  // Later data never changes an earlier bubble: a 10,000 lot later in minute 1 leaves the minute's threshold at 99.
  const more = tapeOf([...rows, [m1 + 10 * S, 100, 10000, 1]]);
  assert.deepEqual(bigTradeBubbles(more, T0, set, { sessionOf }).bubbles.map(b => [b.q, b.threshold]), [[99, 99], [100, 99], [101, 99], [10000, 99]]);
  // Prefix (C5): the tape cut after the 99 order gives the bubbles known then (the 99, provisional until a later print).
  const cut = tapeOf(rows.slice(0, 102)), c = bigTradeBubbles(cut, T0, set, { sessionOf }).bubbles;
  assert.deepEqual(c.map(b => [b.q, b.threshold, b.provisional]), [[99, 99, true]]);
  assert.equal(r.bubbles[0].provisional, false);
  // A new session restarts the reference: the same 101 lot 1 minute after the 17:00 CT open is warming up.
  const E = Date.UTC(2026, 9, 13, 22, 0, 0) * 1000, prev = []; for (let k = 1; k <= 200; k++) prev.push([E - 30 * MIN + k * 5 * S, 100, k % 20 + 1, 1]);
  const ses = tapeOf([...prev, [E + MIN, 100, 101, 1]]), z = bigTradeBubbles(ses, E, set, { sessionOf });
  assert.deepEqual([z.bubbles.length, z.status.warmingUp], [0, 1]);
});

test('bubble radius: relative to the bubble\'s own threshold, by scaling, clamped', () => {
  const s = readBubbleSettings({});
  assert.equal(bubbleRadius(400, 100, s), 12);                           // 6·√4
  assert.equal(bubbleRadius(400, 100, { ...s, scaling: 'linear' }), 24);  // 6·4
  assert.ok(Math.abs(bubbleRadius(400, 100, { ...s, scaling: 'log' }) - 6 * (1 + Math.log(4))) < 1e-12);
  assert.equal(bubbleRadius(10000, 100, s), 40);                         // 60 clamped to the largest radius
  assert.equal(bubbleRadius(1, 100, s), 3);                              // 0.6 clamped to the smallest
  // Older saved charts ({ enabled, threshold, scale, showText }) keep their values; new fields get defaults.
  const old = readBubbleSettings({ enabled: true, threshold: 25, scale: 2, showText: false });
  assert.deepEqual([old.enabled, old.threshold, old.scale, old.showText, old.group, old.mode], [true, 25, 2, false, 'order', 'volume']);
  assert.equal(readBubbleSettings({ windowMs: 33 }).windowMs, defaultBubbleSettings().windowMs, 'a window that does not divide a minute is refused');
});

test('corrections: a corrected print counts at its corrected size once; a cancel removes it once; delta bubbles of corrected sides', () => {
  const t = tapeOf([[T0, 100, 40, 1], [T0 + S, 100, 5, -1], [T0 + 2 * S, 100, 60, -1]]);
  t.amend(0, 100, 20, 1, FLAG.CORRECTED);      // 40 → 20
  t.amend(2, 100, 0, -1, FLAG.CANCELLED);      // cancelled
  const b = bigTradeBubbles(t, T0, { threshold: 10 }).bubbles;
  assert.deepEqual(b.map(x => [x.q, x.corrected]), [[20, 1]]);
  // Raw tape: cancelled listed with its original size, struck (CXL); corrected shows COR and its original values.
  const { rows } = tapeRows(t, t.length, { group: 'raw', minSize: 0 });
  assert.deepEqual(rows.map(r => [r.size, rowNotes(r).join(' '), r.original?.[2] ?? null]), [[60, 'CXL', 60], [5, '', null], [20, 'COR', 40]]);
  // Order view never lists the cancelled print.
  assert.deepEqual(tapeRows(t, t.length, { group: 'order', minSize: 0 }).rows.map(r => r.size), [5, 20]);
});

test('Time & Sales rows: filters, big-only, pause end and scroll-back pagination over filtered rows', () => {
  const rows = []; for (let k = 0; k < 10; k++) rows.push([T0 + k * S, 100 + k, k + 1, k % 3 === 0 ? 0 : k % 2 ? 1 : -1, k === 9 ? FLAG.CONDITION : k === 0 ? FLAG.HISTORY : 0]);
  const t = tapeOf(rows);
  // Sizes 1..10; sides: k%3==0 → none (k 0,3,6,9), odd → buy (1,5,7), even → sell (2,4,8). k9 condition, k0 history.
  assert.deepEqual(tapeRows(t, t.length, { group: 'order', count: 20 }).rows.map(r => r.size), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1]);
  assert.deepEqual(tapeRows(t, t.length, { group: 'order', count: 20, sides: { buy: true, sell: false, unknown: false } }).rows.map(r => r.size), [8, 6, 2]);
  assert.deepEqual(tapeRows(t, t.length, { group: 'order', count: 20, condition: false, history: false }).rows.map(r => r.size), [9, 8, 7, 6, 5, 4, 3, 2]);
  assert.deepEqual(tapeRows(t, t.length, { group: 'order', count: 20, minSize: 4, maxSize: 7 }).rows.map(r => r.size), [7, 6, 5, 4]);
  // Paused at 6 rows (end 6): newest shown is size 6; skipping 2 filtered rows then 3 rows → 4, 3, 2.
  assert.deepEqual(tapeRows(t, 6, { group: 'order', count: 3, skip: 2 }).rows.map(r => r.size), [4, 3, 2]);
  const p = tapeRows(t, 6, { group: 'order', count: 3, skip: 2 }); assert.equal(p.more, true);
  assert.equal(tapeRows(t, 6, { group: 'order', count: 10 }).more, false);
});

test('instant tape speed: units in the last 1 s; a cancel removes one print, a correction changes no count; burst against the trailing p95', () => {
  // 15 minutes of 1 print per second, then 48 prints in the last second as 12 orders of 4 (same time and side).
  const rows = []; const start = T0;
  for (let k = 0; k < 900; k++) rows.push([start + k * S, 100, 1, k % 2 ? 1 : -1]);
  const burstAt = start + 900 * S;
  for (let o = 0; o < 12; o++) for (let p = 0; p < 4; p++) rows.push([burstAt + 10e3 + o * 50e3, 100, 2, 1]);
  const t = tapeOf(rows), idx = new SpeedIndex(t);
  // Every 250 ms sample of a 1 s window before the burst holds exactly one print → p95 1. Now: 48 prints in (now − 1 s, now].
  const now = t.time[t.length - 1];
  const r = instantSpeed(idx, 'prints', now);
  assert.equal(r.value, 48); assert.equal(r.p95, 1); assert.equal(r.burst, true); assert.equal(r.warmingUp, false);
  assert.equal(instantSpeed(idx, 'orders', now).value, 12);
  assert.equal(instantSpeed(idx, 'contracts', now).value, 96);
  // A cancel removes the print once; a correction changes contracts, not prints. (New tape object → new index, as on a resnapshot.)
  const u = tapeOf(rows); u.amend(u.length - 1, 100, 0, 1, FLAG.CANCELLED); u.amend(u.length - 2, 100, 7, 1, FLAG.CORRECTED);
  const ui = new SpeedIndex(u);
  assert.deepEqual([instantSpeed(ui, 'prints', now).value, instantSpeed(ui, 'contracts', now).value], [47, 2 * 46 + 7]);
  // Fewer than 10 minutes of samples: burst context warming up.
  const w = tapeOf(rows.slice(0, 300)), wr = instantSpeed(new SpeedIndex(w), 'prints', w.time[299]);
  assert.deepEqual([wr.value, wr.burst, wr.warmingUp], [1, null, true]);
  // Incremental index equals a fresh one after appends.
  const g = tapeOf(rows.slice(0, 600)), gi = new SpeedIndex(g); gi.update();
  for (const x of rows.slice(600)) g.push(x[0], x[1], x[2], x[3], 0);
  assert.deepEqual(instantSpeed(gi, 'orders', now), instantSpeed(new SpeedIndex(g), 'orders', now));
});

test('E17 absorption and E18 stop-run display controls: separate, and only hide or fade what the server detected', () => {
  const cfg = { iceberg: true, sweep: false, absorption: true, minSize: 0 };
  const abs = (size, prints, threshold, broken) => ({ kind: 'absorption', size, detail: { prints, threshold, broken } });
  const f = readSignalFilters({ absorption: { minSize: 50, minPrints: 3, minMultiple: 1.5, broken: 'faded' } });
  assert.equal(signalShown(abs(40, 5, 25, false), cfg, f), false);              // below 50
  assert.equal(signalShown(abs(60, 2, 25, false), cfg, f), false);              // 2 prints < 3
  assert.equal(signalShown(abs(60, 5, 50, false), cfg, f), false);              // 60 < 1.5 × 50
  assert.deepEqual(signalShown(abs(80, 5, 50, true), cfg, f), { faded: true }); // broken: faded
  assert.equal(signalShown(abs(80, 5, 50, true), cfg, readSignalFilters({ absorption: { broken: 'hide' } })), false);
  // Plain sweeps off, stop runs on with their own size and levels.
  const sweep = (size, levels, stopRun) => ({ kind: 'sweep', size, detail: { levels, stopRun } });
  const g = readSignalFilters({ stopRun: { show: true, minSize: 100, minLevels: 4 } });
  assert.equal(signalShown(sweep(500, 5, false), cfg, g), false);
  assert.deepEqual(signalShown(sweep(150, 4, true), cfg, g), { faded: false });
  assert.equal(signalShown(sweep(90, 5, true), cfg, g), false);
  assert.equal(signalShown(sweep(150, 3, true), cfg, g), false);
  assert.equal(signalShown(sweep(150, 4, true), cfg, readSignalFilters({ stopRun: { show: false } })), false);
  assert.deepEqual(signalShown(sweep(10, 3, false), { ...cfg, sweep: true }, readSignalFilters({})), { faded: false });
});

test('Big Trades by price (DOM/ladder tool): sums each bubble\'s own sides per price', () => {
  const t = tapeOf([[T0, 100, 30, 1], [T0 + 10e3, 100, 20, -1], [T0 + S, 101, 40, -1], [T0 + 2 * S, 100, 25, 0]]);
  const { bubbles } = bigTradeBubbles(t, T0, { threshold: 20, group: 'order' });
  // Orders: 30 buy @100, 20 sell @100, 40 sell @101; the 25 has no side: a print of its own, still a big trade (volume mode, neutral).
  assert.deepEqual([...bigTradesByPrice(bubbles)].sort((a, b) => a[0] - b[0]), [[100, { buy: 30, sell: 20, unknown: 25, count: 3 }], [101, { buy: 0, sell: 40, unknown: 0, count: 1 }]]);
  assert.deepEqual(bubbles.map(b => b.dir), [1, -1, -1, 0]);
});

test('chart: bubbles drawn from the real Chart path; zoom does not change the set or the radii; hover gives the details', async () => {
  await import('./helpers/ts.mjs');
  const { installFakeDom } = await import('./helpers/fake-dom.mjs');
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
  // Bar 0: buy 3 @100, sell 7 @102, no side 2 @101, a cancelled buy 50 @110; bar 1: buy 2 + 2 @104 at one time (one order of 4).
  const tape = tapeOf([[T0 + S, 100, 3, 1], [T0 + 2 * S, 102, 7, -1], [T0 + 3 * S, 101, 2, 0], [T0 + 4 * S, 110, 50, 1, FLAG.CANCELLED], [T0 + 61 * S, 104, 2, 1], [T0 + 61 * S, 104, 2, 1]]);
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 120, tickPx: 10 }, bubbles: { enabled: true, threshold: 4, scale: 1, showText: true } }, { requestHistory: async () => [], onConfig() {} });
  const store = new MarketStore('sim|CME:ESZ6'); Object.assign(store, { inst: ES, sessionStart: T0, tape, ready: true, version: 1 });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  // Manual 4 (an older saved chart's settings): the sell 7 and the buy order of 4 (the cancelled 50 counts for nothing; 3 and 2 are below).
  const drawn = () => c.bubblesDrawn.map(d => [d.b.q, d.b.dir, d.r]);
  assert.deepEqual(drawn(), [[7, -1, 6 * Math.sqrt(7 / 4)], [4, 1, 6]]);
  c.view.spacing = 60; c.invalidate(); c.frame();
  assert.deepEqual(drawn(), [[7, -1, 6 * Math.sqrt(7 / 4)], [4, 1, 6]], 'zoom changes positions only');
  const d = c.bubblesDrawn[0]; c.hover = { x: d.x, y: d.y }; c.renderOverlay();
  assert.equal(c.tooltip.dataset.bubble, '1');
  assert.match(c.tooltip.innerHTML, /7 contracts · buy 0 · sell 7 · 1 print\(s\)/); assert.match(c.tooltip.innerHTML, /threshold: manual ≥ 4/);
  // Delta mode in 1000 ms windows: bar 0's prints are in separate seconds; bar 1's window holds buy 4 → Δ +4.
  c.config.bubbles = { ...c.config.bubbles, group: 'window', windowMs: 1000, mode: 'delta' }; c.invalidate(); c.frame();
  assert.deepEqual(c.bubblesDrawn.map(x => [x.b.q, x.b.dir]), [[7, -1], [4, 1]]);
});

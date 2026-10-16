// VWAP configurations (F08.04; src/core/vwap.mjs, docs/STUDIES.md#vwap): session, anchored,
// rolling by time and by aggressive orders, with standard-deviation and percentage envelopes.
// Expected values come from small hand-worked examples and from a brute-force recomputation
// that scans the tape directly for every bar (no running sums, no sliding window).
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { Tape, FLAG } from '../src/core/tape.mjs';
import { vwapConfig } from '../src/core/vwap.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const S = 1e6;
const near = (a, b, tol = 1e-9) => a == null || b == null ? a === b : Math.abs(a - b) <= tol * Math.max(1, Math.abs(b));
const same = (actual, expected, msg) => { assert.equal(actual.length, expected.length, msg + ' length'); actual.forEach((v, i) => assert.ok(near(v, expected[i]), `${msg} [${i}] ${v} ≠ ${expected[i]}`)); };
function tapeOf(rows) { const t = new Tape(4); for (const [time, tick, size, side, flags = 0] of rows) t.push(time, tick, size, side, flags); return t; }
function barsOf(tape, spec = { kind: 'time', seconds: 60 }) { const b = new BarBuilder(spec, 0); b.update(tape); return b.bars; }

test('hand-worked: rolling 60 s, rolling 2 orders, anchored and session, with σ and % envelopes', () => {
  // Prints (time s, tick, size, side): 0 100×1 B; 30 102×1 B; 30 104×2 B (same order); 70 101×1 S; 100 103×2 S; 130 100×1 B.
  const tape = tapeOf([[0, 100, 1, 1], [30 * S, 102, 1, 1], [30 * S, 104, 2, 1], [70 * S, 101, 1, -1], [100 * S, 103, 2, -1], [130 * S, 100, 1, 1]]);
  const bars = barsOf(tape, { kind: 'time', seconds: 60 }); // bars: [0,60) last print 30 s; [60,120) last 100 s; [120,180) last 130 s
  // Rolling 60 s at t = 30: window (−30, 30] reaches before the first trade (0) → unknown. At t = 100: (40, 100] = 101×1, 103×2 → 307/3.
  // At t = 130: (70, 130] = 103×2, 100×1 → 306/3 = 102 (the 70 s print is excluded: the window is open on the left).
  const r = vwapConfig(bars, tape, { mode: 'seconds', value: 60, bands: [1], envelope: 'sd' });
  same(r.mid, [null, 307 / 3, 102], 'rolling 60 s');
  // σ at t = 100: mean 307/3; Σq(p−m)² / Σq = (1·(101−307/3)² + 2·(103−307/3)²)/3 = 8/9.
  same(r.sd, [null, Math.sqrt(8 / 9), Math.sqrt((2 * 1 + 1 * 4) / 3)], 'rolling σ');
  same(r.upper[0], [null, 307 / 3 + Math.sqrt(8 / 9), 102 + Math.sqrt(2)], 'upper 1σ');
  // Rolling 2 aggressive orders: orders are [0 B], [30 B ×2 prints], [70 S], [100 S], [130 B].
  // t = 30: orders 1–2 → (100 + 102 + 208)/4 = 102.5; t = 100: [70 S], [100 S] → 307/3; t = 130: [100 S], [130 B] → 306/3.
  same(vwapConfig(bars, tape, { mode: 'orders', value: 2 }).mid, [102.5, 307 / 3, 102], 'rolling 2 orders');
  same(vwapConfig(bars, tape, { mode: 'orders', value: 6 }).mid, [null, null, null], 'fewer orders than the window: unknown');
  // Anchored at 30 s: [30 102×1, 30 104×2] → 310/3; then +101 +206 → 617/6; then +100 → 717/7.
  same(vwapConfig(bars, tape, { mode: 'anchored', anchorUs: 30 * S }).mid, [310 / 3, 617 / 6, 717 / 7], 'anchored 30 s');
  same(vwapConfig(bars, tape, { mode: 'anchored', anchorUs: 120 * S }).mid, [null, null, 100], 'anchored at a later bar: nothing before it');
  same(vwapConfig(bars, tape, { mode: 'anchored', anchorUs: null }).mid, [null, null, null], 'no anchor set');
  // Session (one session): cumulative 410/4, 717/7 − 100/7…: 0..30 → 410/4; +307 → 717/7; +100 → 817/8.
  const sess = vwapConfig(bars, tape, { mode: 'session', bands: [2], envelope: 'percent', sessionOf: () => 0 });
  same(sess.mid, [410 / 4, 717 / 7, 817 / 8], 'session');
  same(sess.upper[0], [410 / 4 * 1.02, 717 / 7 * 1.02, 817 / 8 * 1.02], '2 % envelope');
  same(sess.lower[0], [410 / 4 * 0.98, 717 / 7 * 0.98, 817 / 8 * 0.98], '−2 % envelope');
});

test('cancelled prints count for nothing; corrected prints count at their corrected values', () => {
  const tape = tapeOf([[0, 100, 1, 1], [10 * S, 110, 5, 1, FLAG.CANCELLED], [20 * S, 104, 3, -1, FLAG.CORRECTED], [70 * S, 102, 1, 1]]);
  tape.size[1] = 0; // a cancel sets the size to 0 (tape.mjs)
  const bars = barsOf(tape);
  same(vwapConfig(bars, tape, { mode: 'anchored', anchorUs: 0 }).mid, [(100 + 312) / 4, (100 + 312 + 102) / 5], 'anchored');
  // Orders: [0 B], [20 S], [70 B] — the cancelled print is not an order and does not split one.
  same(vwapConfig(bars, tape, { mode: 'orders', value: 2 }).mid, [412 / 4, 414 / 4], 'orders');
});

test('history bars: rolling values are unknown there; anchored counts whole bars after the anchor and is unknown after one that straddles it', () => {
  const row = (m, o, h, l, c, vol, profile) => ['BAR', 1, 'CME:ESZ6', 'minute', m * 60 * S, (m + 1) * 60 * S, o, h, l, c, vol, 2, vol, 0, null, null, '', profile];
  const hist = historyBars([row(0, 25, 25, 25, 25, 2, [[25, 0, 2, 0]]), row(1, 25.25, 25.25, 25.25, 25.25, 1, [[25.25, 0, 1, 0]])], 0.25, 60, 0); // ticks 100 and 101
  const tape = tapeOf([[120 * S, 102, 1, 1], [130 * S, 104, 1, 1]]);
  const bars = [...hist, ...barsOf(tape)];
  same(vwapConfig(bars, tape, { mode: 'seconds', value: 5 }).mid, [null, null, 104], 'rolling: history unknown; 5 s window at 130 s covered by the desk from 120 s');
  same(vwapConfig(bars, tape, { mode: 'anchored', anchorUs: 60 * S }).mid, [null, 101, (101 + 206) / 3], 'anchored at a history bar start');
  same(vwapConfig(bars, tape, { mode: 'anchored', anchorUs: 30 * S }).mid, [null, null, null], 'anchored inside a history bar: unknown from there');
  same(vwapConfig(bars, tape, { mode: 'anchored', anchorUs: 125 * S }).mid, [null, null, 104], 'anchored inside a live bar: trades from the anchor only');
});

test('brute force: rolling and anchored values equal a direct scan of the tape for every bar, on several bar kinds; prefixes give the same values (causal)', () => {
  // Deterministic random prints, with same-time prints, cancels and gaps in time.
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows = []; let t = 0, tick = 20000;
  for (let i = 0; i < 3000; i++) {
    t += rnd() < 0.3 ? 0 : Math.floor(rnd() * (rnd() < 0.02 ? 600 : 3) * S);
    tick += Math.round((rnd() - 0.5) * 4);
    const cancel = rnd() < 0.02;
    rows.push([t, tick, cancel ? 0 : 1 + Math.floor(rnd() * 9), rnd() < 0.5 ? 1 : -1, cancel ? FLAG.CANCELLED : 0]);
  }
  const tape = tapeOf(rows);
  const live = i => !(tape.flags[i] & FLAG.CANCELLED) && tape.size[i] > 0;
  const firstTime = tape.time[[...Array(tape.length).keys()].find(live)];
  const direct = (idx, pred) => { let pv = 0, v = 0, p2 = 0; for (const i of idx) if (live(i) && pred(i)) { pv += tape.tick[i] * tape.size[i]; v += tape.size[i]; p2 += tape.tick[i] ** 2 * tape.size[i]; } return v ? [pv / v, Math.sqrt(Math.max(0, p2 / v - (pv / v) ** 2))] : null; };
  const orderList = () => { const o = []; let pt = NaN, ps = NaN; for (let i = 0; i < tape.length; i++) if (live(i)) { if (tape.time[i] !== pt || tape.side[i] !== ps) { o.push([]); pt = tape.time[i]; ps = tape.side[i]; } o[o.length - 1].push(i); } return o; };
  const orders = orderList();
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'tick', count: 37 }, { kind: 'volume', size: 250 }, { kind: 'range', ticks: 8 }]) {
    const bars = barsOf(tape, spec), all = [...Array(tape.length).keys()];
    for (const W of [30, 300]) {
      const got = vwapConfig(bars, tape, { mode: 'seconds', value: W, bands: [1.5] });
      bars.forEach((b, j) => {
        const end = tape.time[b.last], want = firstTime <= end - W * S ? direct(all.filter(i => i <= b.last), i => tape.time[i] > end - W * S) : null;
        assert.ok(near(got.mid[j], want ? want[0] : null, 1e-12) && near(got.upper[0][j], want ? want[0] + 1.5 * want[1] : null, 1e-9), `${JSON.stringify(spec)} ${W}s bar ${j}: ${got.mid[j]} vs ${want}`);
      });
    }
    for (const N of [1, 5, 40]) {
      const got = vwapConfig(bars, tape, { mode: 'orders', value: N });
      bars.forEach((b, j) => {
        const done = orders.filter(o => o[0] <= b.last), want = done.length >= N ? direct(done.slice(-N).flat(), i => i <= b.last) : null;
        assert.ok(near(got.mid[j], want ? want[0] : null, 1e-12), `${JSON.stringify(spec)} ${N} orders bar ${j}: ${got.mid[j]} vs ${want}`);
      });
    }
    const A = tape.time[1200];
    const got = vwapConfig(bars, tape, { mode: 'anchored', anchorUs: A, bands: [2] });
    bars.forEach((b, j) => {
      const want = direct(all.filter(i => i <= b.last), i => tape.time[i] >= A);
      assert.ok(near(got.mid[j], want ? want[0] : null, 1e-12) && near(got.lower[0][j], want ? want[0] - 2 * want[1] : null, 1e-9), `anchored bar ${j}`);
    });
    // Causal: computing on a prefix of the tape gives the same values for the bars it completes.
    const cut = 1777, prefix = tapeOf(rows.slice(0, cut)), pb = barsOf(prefix, spec);
    for (const cfg of [{ mode: 'seconds', value: 300 }, { mode: 'orders', value: 5 }, { mode: 'anchored', anchorUs: A }]) {
      const full = vwapConfig(bars, tape, cfg).mid, part = vwapConfig(pb, prefix, cfg).mid;
      for (let j = 0; j < pb.length - 1; j++) assert.ok(near(part[j], full[j], 1e-12), `prefix ${cfg.mode} bar ${j}`);
    }
  }
});

test('exact sums: a long rolling window over large ticks keeps the deviation exact (no drift)', () => {
  // 200 000 prints alternating 30 000 000 and 30 000 002 ticks, size 7: every full 1000 s window has
  // σ = 1 exactly. Raw sums of size·tick² would pass 2^53 and lose the deviation entirely.
  const rows = []; for (let i = 0; i < 200000; i++) rows.push([i * S, 30000000 + 2 * (i % 2), 7, 1]);
  const tape = tapeOf(rows), bars = barsOf(tape, { kind: 'tick', count: 1000 });
  const r = vwapConfig(bars, tape, { mode: 'seconds', value: 1000 });
  for (let j = 1; j < bars.length; j++) { assert.equal(r.mid[j], 30000001); assert.equal(r.sd[j], 1); }
});

test('incremental updates: resuming after the completed bars gives exactly the full recomputation; a new tape, new settings or changed bars start over', () => {
  let seed = 11; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows = []; let t = 0, tick = 5000;
  for (let i = 0; i < 4000; i++) { t += rnd() < 0.3 ? 0 : Math.floor(rnd() * 4 * S); tick += Math.round((rnd() - 0.5) * 4); const c = rnd() < 0.02; rows.push([t, tick, c ? 0 : 1 + Math.floor(rnd() * 9), rnd() < 0.5 ? 1 : -1, c ? FLAG.CANCELLED : 0]); }
  for (const cfg of [{ mode: 'seconds', value: 45, bands: [1] }, { mode: 'orders', value: 30, bands: [2] }, { mode: 'anchored', anchorUs: rows[900][0], bands: [1] }]) {
    for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'tick', count: 25 }, { kind: 'renko', ticks: 3 }]) {
      const tape = new Tape(4), builder = new BarBuilder(spec, 0), cache = {};
      let resumed = 0;
      for (let k = 0; k < rows.length; k += 1 + Math.floor(rnd() * 60)) {
        for (const r of rows.slice(tape.length, k)) tape.push(...r);
        builder.update(tape);
        const before = cache.done, got = vwapConfig(builder.bars, tape, cfg, cache), want = vwapConfig(builder.bars, tape, cfg);
        if (before && cache.tape === tape) resumed++;
        assert.deepEqual(got, want, `${cfg.mode} ${JSON.stringify(spec)} at ${tape.length} prints`);
      }
      assert.ok(resumed > 20, 'the cache was used: ' + resumed);
      // A different tape object (a snapshot replaced it), other settings, or other bars: recomputed, not resumed.
      const tape2 = tapeOf(rows.map(r => r.slice()).map((r, i) => i === 5 ? [r[0], r[1] + 50, r[2], r[3], r[4]] : r)), b2 = barsOf(tape2, spec);
      assert.deepEqual(vwapConfig(b2, tape2, cfg, cache), vwapConfig(b2, tape2, cfg), 'new tape');
      const cfg2 = { ...cfg, value: (cfg.value || 1) + 1, anchorUs: cfg.anchorUs ? cfg.anchorUs + 1 : undefined };
      assert.deepEqual(vwapConfig(b2, tape2, cfg2, cache), vwapConfig(b2, tape2, cfg2), 'new settings');
      const b3 = barsOf(tape2, spec); assert.deepEqual(vwapConfig(b3, tape2, cfg2, cache), vwapConfig(b3, tape2, cfg2), 'other bar objects');
      // The same bar objects over a different tape object (a replaced tape with other prices): not resumed.
      const tape3 = tapeOf(rows.map((r, i) => i < 50 ? [r[0], r[1] + 40, r[2], r[3], r[4]] : r));
      vwapConfig(b3, tape2, cfg2, cache);
      assert.deepEqual(vwapConfig(b3, tape3, cfg2, cache), vwapConfig(b3, tape3, cfg2), 'other tape, same bars');
    }
  }
});

test('chart settings: periods, rolling length, anchor time format, envelopes; wording', async () => {
  const { STUDY_DEFS, studySettings, addStudy } = await import('../src/desk/chart/study-defs.ts');
  const def = STUDY_DEFS.vwapx;
  assert.equal(def.multiple, true); // several VWAPs (e.g. session + rolling 30 m) on one chart
  const set = v => studySettings('vwapx', { ...def.defaults, ...v });
  assert.deepEqual(set({ mode: 'anchored', anchor: ' 2026-10-09 08:30 ', value: '0', band1: '1.5', band2: '', band3: '50' }), { mode: 'anchored', value: 1, anchor: '2026-10-09 08:30', envelope: 'sd', band1: 1.5, band2: 2, band3: 20, color: '' });
  assert.equal(set({ anchor: '9 Oct 08:30' }).anchor, ''); // not the documented format: no anchor (nothing drawn), never a guessed time
  assert.equal(set({ mode: 'weekly' }).mode, 'minutes'); // unknown period → default
  assert.equal(def.describe(set({ mode: 'minutes', value: 30 })), 'VWAP rolling 30m ±1/2σ');
  assert.equal(def.describe(set({ mode: 'orders', value: 500, envelope: 'percent', band1: 0.25, band2: 0 })), 'VWAP rolling 500 orders ±0.25%');
  assert.equal(def.describe(set({ mode: 'anchored', anchor: '' })), 'VWAP from (no anchor set) ±1/2σ');
  assert.equal(addStudy(addStudy([], 'vwapx', 'a'), 'vwapx', 'b').length, 2);
});

test('anchor time: exchange-local wall clock to UTC, daylight saving included; malformed text is no anchor', async () => {
  const { anchorToUs } = await import('../src/core/vwap.mjs');
  assert.equal(anchorToUs('2026-10-09 08:30', 'CME'), Date.UTC(2026, 9, 9, 13, 30) * 1000); // CDT, UTC−5
  assert.equal(anchorToUs('2026-12-01 08:30', 'CME'), Date.UTC(2026, 11, 1, 14, 30) * 1000); // CST, UTC−6
  assert.equal(anchorToUs('2026-10-09 09:00', 'EUREX'), Date.UTC(2026, 9, 9, 7, 0) * 1000); // CEST, UTC+2
  assert.equal(anchorToUs('2026-10-09 09:30', 'US'), Date.UTC(2026, 9, 9, 13, 30) * 1000); // EDT
  for (const bad of ['', '2026-10-09', '2026-13-01 08:30', '2026-10-09 24:00', '08:30']) assert.equal(anchorToUs(bad, 'CME'), null, bad);
});

test('anchor text from a bar start round-trips (minute and second bars)', async () => {
  const { anchorToUs, anchorText } = await import('../src/core/vwap.mjs');
  for (const [us, ex] of [[Date.UTC(2026, 9, 9, 13, 30) * 1000, 'CME'], [Date.UTC(2026, 11, 1, 14, 31, 15) * 1000, 'CME'], [Date.UTC(2026, 9, 9, 7, 0, 5) * 1000, 'EUREX']]) assert.equal(anchorToUs(anchorText(us, ex), ex), us);
  assert.equal(anchorText(Date.UTC(2026, 9, 9, 13, 30) * 1000, 'CME'), '2026-10-09 08:30');
  assert.equal(anchorText(Date.UTC(2026, 11, 1, 14, 31, 15) * 1000, 'CME'), '2026-12-01 08:31:15');
});

test('Renko: each print counts once — anchored values and envelopes equal an independent tape scan on jumps, reversals, empty bricks, cancels and cached updates', () => {
  // GPT's reproduction: unit prints at 100, 104, 105 ticks, 4-tick Renko, anchored at the first print → (100 + 104 + 105)/3 = 103.
  const t1 = tapeOf([[0, 100, 1, 1], [S, 104, 1, 1], [2 * S, 105, 1, 1]]), b1 = barsOf(t1, { kind: 'renko', ticks: 4 });
  const r1 = vwapConfig(b1, t1, { mode: 'anchored', anchorUs: 0, bands: [1] });
  assert.equal(r1.mid[r1.mid.length - 1], 103);
  assert.ok(Math.abs(r1.sd[r1.sd.length - 1] - Math.sqrt(((100 - 103) ** 2 + 1 + 4) / 3)) < 1e-12);
  // Every brick claims only trades added to it: no tape row is claimed by two bricks.
  const claimed = new Map(); for (const b of b1) if (b.first >= 0) for (let i = b.first; i <= b.last; i++) { assert.ok(!claimed.has(i), 'row ' + i + ' claimed twice'); claimed.set(i, b); }
  // Random walk with multi-brick jumps, reversals, cancels and corrected prints; checked after every update with a cache.
  let seed = 3; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows = []; let t = 0, tick = 1000;
  for (let i = 0; i < 2500; i++) {
    t += Math.floor(rnd() * 3 * S); tick += rnd() < 0.05 ? Math.round((rnd() - 0.5) * 60) : Math.round((rnd() - 0.5) * 6);
    const c = rnd() < 0.03;
    rows.push([t, tick, c ? 0 : 1 + Math.floor(rnd() * 5), rnd() < 0.5 ? 1 : -1, c ? FLAG.CANCELLED : rnd() < 0.03 ? FLAG.CORRECTED : 0]);
  }
  for (const ticks of [2, 4, 7]) {
    const A = rows[300][0], tape = new Tape(4), builder = new BarBuilder({ kind: 'renko', ticks }, 0), cache = {};
    let k = 0, empty = 0;
    while (k < rows.length) {
      k = Math.min(rows.length, k + 1 + Math.floor(rnd() * 40));
      for (const r of rows.slice(tape.length, k)) tape.push(...r);
      builder.update(tape);
      const bars = builder.bars, got = vwapConfig(bars, tape, { mode: 'anchored', anchorUs: A, bands: [1, 2] }, cache);
      let through = -1;
      bars.forEach((b, j) => {
        if (b.last < 0) empty++; else through = Math.max(through, b.last);
        let pv = 0, v = 0, p2 = 0;
        for (let i = 0; i <= through; i++) if (!(tape.flags[i] & FLAG.CANCELLED) && tape.size[i] > 0 && tape.time[i] >= A) { pv += tape.tick[i] * tape.size[i]; v += tape.size[i]; p2 += tape.tick[i] ** 2 * tape.size[i]; }
        const m = v ? pv / v : null, sd = v ? Math.sqrt(Math.max(0, p2 / v - m * m)) : null;
        assert.ok(near(got.mid[j], m, 1e-12), `renko ${ticks}: brick ${j} ${got.mid[j]} vs ${m}`);
        assert.ok(near(got.upper[1][j], m == null ? null : m + 2 * sd, 1e-9) && near(got.lower[0][j], m == null ? null : m - sd, 1e-9), `renko ${ticks}: envelopes at brick ${j}`);
      });
    }
    assert.ok(empty > 0, 'the walk produced empty (intermediate) bricks');
  }
});

test('anchored VWAP consumes a tape row once even if two bars claim it (bars from older builders)', () => {
  const tape = tapeOf([[0, 100, 1, 1], [S, 104, 1, 1], [2 * S, 105, 1, 1]]);
  const bar = (start, first, last) => ({ start, end: start, first, last, history: false, fp: new Map(), volume: 1 });
  const r = vwapConfig([bar(0, 0, 1), bar(S, 1, 2)], tape, { mode: 'anchored', anchorUs: 0 });
  assert.deepEqual(r.mid, [102, 103]);
});

test('anchor dates: impossible dates and skipped clock hours are refused (previous anchor kept), repeated hours take the first occurrence', async () => {
  const { parseAnchor, anchorToUs } = await import('../src/core/vwap.mjs');
  const { applyStudyForm, studyFormProblems, STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  // GPT's reproduction: 2026-02-31 must not become 2026-03-03.
  assert.equal(anchorToUs('2026-02-31 12:00', 'CME'), null);
  assert.match(parseAnchor('2026-02-31 12:00', 'CME').error, /2026-02 has 28 days/);
  // Month lengths and leap years (2028 and 2000 are leap years; 2026 and 1900 are not).
  for (const [text, ok] of [['2026-02-28 12:00', true], ['2026-02-29 12:00', false], ['2028-02-29 12:00', true], ['2000-02-29 12:00', true], ['1900-02-29 12:00', false],
    ['2026-04-30 09:00', true], ['2026-04-31 09:00', false], ['2026-06-31 09:00', false], ['2026-09-31 09:00', false], ['2026-11-31 09:00', false], ['2026-12-31 23:59:59', true],
    ['2026-00-10 09:00', false], ['2026-13-10 09:00', false], ['2026-10-00 09:00', false], ['2026-10-09 24:00', false], ['2026-10-09 23:60', false], ['2026-10-09 23:59:60', false], ['2026-10-9 09:00', false]])
    assert.equal(parseAnchor(text, 'CME').error === null, ok, text);
  assert.equal(anchorToUs('2028-02-29 12:00', 'CME'), Date.UTC(2028, 1, 29, 18, 0) * 1000); // CST
  // DST gap (spring forward): 02:30 does not exist on 2026-03-08 in Chicago or on 2026-03-29 in Berlin.
  assert.match(parseAnchor('2026-03-08 02:30', 'CME').error, /does not exist in America\/Chicago/);
  assert.match(parseAnchor('2026-03-29 02:30', 'EUREX').error, /does not exist in Europe\/Berlin/);
  assert.equal(anchorToUs('2026-03-08 03:00', 'CME'), Date.UTC(2026, 2, 8, 8, 0) * 1000); // first minute after the gap, CDT
  assert.equal(anchorToUs('2026-03-08 01:59', 'CME'), Date.UTC(2026, 2, 8, 7, 59) * 1000); // last minute before it, CST
  // DST overlap (fall back): 01:30 on 2026-11-01 in Chicago happens at 06:30Z (CDT) and 07:30Z (CST): the first is used and said.
  const o = parseAnchor('2026-11-01 01:30', 'CME');
  assert.equal(o.us, Date.UTC(2026, 10, 1, 6, 30) * 1000); assert.match(o.note, /occurs twice.*first occurrence/);
  assert.equal(parseAnchor('2026-10-25 02:30', 'EUREX').us, Date.UTC(2026, 9, 25, 0, 30) * 1000); // CEST first
  assert.equal(parseAnchor('2026-11-01 02:30', 'CME').note, null); // after the overlap: unambiguous CST
  assert.equal(parseAnchor('2026-11-01 02:30', 'CME').us, Date.UTC(2026, 10, 1, 8, 30) * 1000);
  // Saving: an impossible typed anchor keeps the previous valid one and is reported; a cleared field clears it; a valid one replaces it.
  const old = { ...STUDY_DEFS.vwapx.defaults, mode: 'anchored', anchor: '2026-10-09 08:30' };
  assert.equal(applyStudyForm('vwapx', old, { ...old, anchor: '2026-02-31 12:00' }, 'CME').anchor, '2026-10-09 08:30');
  assert.equal(applyStudyForm('vwapx', old, { ...old, anchor: '2026-03-08 02:30' }, 'CME').anchor, '2026-10-09 08:30');
  assert.equal(applyStudyForm('vwapx', old, { ...old, anchor: '' }, 'CME').anchor, '');
  assert.equal(applyStudyForm('vwapx', old, { ...old, anchor: '2026-10-08 09:15' }, 'CME').anchor, '2026-10-08 09:15');
  assert.deepEqual(studyFormProblems('vwapx', { anchor: '2026-02-31 12:00' }, 'CME'), ['2026-02-31 12:00: 2026-02 has 28 days — the previous anchor is kept']);
  assert.equal(studyFormProblems('vwapx', { anchor: '2026-11-01 01:30' }, 'CME').length, 1);
  assert.deepEqual(studyFormProblems('vwapx', { anchor: '2026-10-08 09:15' }, 'CME'), []);
});

test('DOM VWAP column: ladder marks at the nearest rows; the value at the last trade does not depend on the bar type (the DOM uses 1-minute bars, a chart any bars)', async () => {
  const { ladderMarks } = await import('../src/core/vwap.mjs');
  // VWAP 101.4 → row 101; +1σ 103.6 → 104; −1σ 99.2 → 99; ±2 % → 103.428 → 103 and 99.372 → 99 (shares a row).
  assert.deepEqual([...ladderMarks({ mid: 101.4, bands: [1], upper: [103.6], lower: [99.2] }, 'sd')], [[101, ['VWAP']], [104, ['+1σ']], [99, ['−1σ']]]);
  assert.deepEqual([...ladderMarks({ mid: 101.4, bands: [2, 1], upper: [103.428, 102.414], lower: [99.372, 100.386] }, 'percent')], [[101, ['VWAP']], [103, ['+2%']], [99, ['−2%']], [102, ['+1%']], [100, ['−1%']]]);
  assert.deepEqual([...ladderMarks({ mid: 100.5, bands: [0.1], upper: [null], lower: [null] }, 'sd')], [[101, ['VWAP']]]); // Math.round: .5 rounds up
  let seed = 5; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  const rows = []; let t = 0, tick = 4000; for (let i = 0; i < 1500; i++) { t += Math.floor(rnd() * 2 * S); tick += Math.round((rnd() - 0.5) * 4); rows.push([t, tick, 1 + Math.floor(rnd() * 4), rnd() < 0.5 ? 1 : -1]); }
  const tape = tapeOf(rows);
  for (const cfg of [{ mode: 'seconds', value: 90, bands: [1, 2] }, { mode: 'orders', value: 25, bands: [1] }, { mode: 'anchored', anchorUs: rows[400][0], bands: [2] }, { mode: 'session', bands: [1], sessionOf: () => 0 }]) {
    const at = spec => { const r = vwapConfig(barsOf(tape, spec), tape, cfg), k = r.mid.length - 1; return [r.mid[k], r.upper[0][k], r.lower[0][k]]; };
    const dom = at({ kind: 'time', seconds: 60 });
    for (const spec of [{ kind: 'time', seconds: 300 }, { kind: 'tick', count: 33 }, { kind: 'volume', size: 120 }, { kind: 'renko', ticks: 3 }]) at(spec).forEach((x, i) => assert.ok(near(x, dom[i], 1e-9), cfg.mode + ' ' + JSON.stringify(spec) + ' ' + i));
  }
});

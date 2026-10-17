// Profile levels (PROJECT F09.05; src/desk/levels.ts and the chart's "Profile levels" study) and TPO single prints,
// tails and poor highs / lows (F09.06; src/desk/tpo.ts tpoLevels and the TPO column). Expected values are worked by hand
// in the comments; developing values and session profiles are re-derived independently from the raw trades.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import * as TapeMod from '../src/core/tape.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { sessionLevels, nakedLevels, volumeNodes, levelsDigest, readLevelSettings, defaultLevelSettings } = await import('../src/desk/levels.ts');
const { finishProfile } = await import('../src/desk/studies.ts');
const { tpoLevels, computeTpo, readTpoSettings, defaultTpoSettings, tpoLoadedFrom } = await import('../src/desk/tpo.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
const S0 = us('2026-10-05T22:00:00Z'); // TD 10-06 opens 17:00 CT
const eth = u => segmentStart('CME', Math.floor(u / 1000), 'eth'), rth = u => segmentStart('CME', Math.floor(u / 1000), 'rth');
// Session A (TD 10-06): 22:10Z 100×5 · 22:20Z 101×2 · 22:30Z 100×3 · 23:00Z 102×10
// Session B (TD 10-07, opens 10-06 22:00Z): 22:05Z 105×4 · 22:06Z 106×4 · 10-07 14:00Z 104×1
// Session C (TD 10-08, opens 10-07 22:00Z): 22:01Z 103×2 · 10-08 13:00Z 102×1 · 13:01Z 107×1
const TRADES = [['2026-10-05T22:10:00Z', 100, 5], ['2026-10-05T22:20:00Z', 101, 2], ['2026-10-05T22:30:00Z', 100, 3], ['2026-10-05T23:00:00Z', 102, 10],
  ['2026-10-06T22:05:00Z', 105, 4], ['2026-10-06T22:06:00Z', 106, 4], ['2026-10-07T14:00:00Z', 104, 1],
  ['2026-10-07T22:01:00Z', 103, 2], ['2026-10-08T13:00:00Z', 102, 1], ['2026-10-08T13:01:00Z', 107, 1]];
const tapeOf = trades => { const t = new Tape(4); trades.forEach(([iso, tick, size], i) => t.push(typeof iso === 'number' ? iso : us(iso), tick, size ?? 1, i % 2 ? 1 : -1, 0)); return t; };
const barsOf = (spec, tape) => { const b = new BarBuilder(spec, S0); b.update(tape); return b.bars; };
const levelsOf = (bars, tape, extra = {}) => sessionLevels(bars, { segmentOf: eth, keyUs: 1000, tape, loadedFromUs: tpoLoadedFrom(bars, tape).us, ...extra });

/** Independent session profiles from the raw trades: volume per price per session (segmentStart of each trade), POC / VA by finishProfile. */
function independentSessions(trades, seg = eth, va = 0.7) {
  const by = new Map();
  for (const [iso, tick, size = 1] of trades) { const k = seg(typeof iso === 'number' ? iso : us(iso)); let m = by.get(k); if (!m) by.set(k, m = new Map()); const r = m.get(tick) || [0, 0, 0]; r[2] += size; m.set(tick, r); }
  return [...by].sort((a, b) => a[0] - b[0]).map(([k, m]) => { const f = finishProfile(m, [...m.values()].reduce((s, r) => s + r[2], 0), va); return [k, f.poc, f.val, f.vah, f.total]; });
}

test('developing POC / value area by hand: each bar the session so far, nothing later; sessions and their final levels', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 60 }, tape), r = levelsOf(bars, tape);
  assert.equal(bars.length, 10);
  // A: 100:5 → POC 100 · +101:2 → 100 (7: 70 % = 4.9, POC alone 5) · +100:3 → 100 (8 of 10) · +102:10 → POC 102 (10 > 8), 70 % of 20 = 14:
  // 102 alone 10; above none, below 101+100 = 10 → VAL 100, VAH 102.
  // B: 105:4 → 105 · +106:4 → tie → lower 105; VA 70 % of 8 = 5.6: 105 (4), above 106+107 = 4 ≥ below 104+103 = 0 → VAH 106 · +104:1 →
  //    POC 105, 70 % of 9 = 6.3: 105, above 4 vs below 1 → VAH 106 (8 ≥ 6.3).
  // C: 103:2 → 103 · +102:1 → 103 (VA 70 % of 3 = 2.1: 103 alone 2, above 104+105 = 0 < below 102+101 = 1 → VAL 102) · +107:1 → 103,
  //    70 % of 4 = 2.8: 103 (2); above 104+105 = 0 < below 1 → 102–103 (3).
  const d = levelsDigest(r);
  assert.deepEqual(d.developing, [[100, 100, 100], [100, 100, 100], [100, 100, 100], [102, 100, 102], [105, 105, 105], [105, 105, 106], [105, 105, 106], [103, 103, 103], [103, 102, 103], [103, 102, 103]]);
  // [key, first, last, POC, VAL, VAH, total, complete, partial, noPrice, unlocated, unsplit]
  assert.deepEqual(d.sessions, [[S0 / 1000, 0, 3, 102, 100, 102, 20, true, true, 0, 0, 0], [us('2026-10-06T22:00:00Z') / 1000, 4, 6, 105, 105, 106, 9, true, false, 0, 0, 0], [us('2026-10-07T22:00:00Z') / 1000, 7, 9, 103, 102, 103, 4, false, false, 0, 0, 0]]);
  assert.deepEqual(d.sessions.map(s => [s[0], s[3], s[4], s[5], s[6]]), independentSessions(TRADES));
  // A is partial: the loaded data starts at 17:10 CT, after its 17:00 open.
  // Developing at bar i = the profile of the bars up to i alone (no later data reaches it).
  for (let i = 0; i < bars.length; i++) {
    const part = barsOf({ kind: 'time', seconds: 60 }, tapeOf(TRADES.slice(0, i + 1))), p = levelsOf(part, tapeOf(TRADES.slice(0, i + 1)));
    assert.deepEqual([p.developing.poc[i], p.developing.val[i], p.developing.vah[i]], d.developing[i], 'bar ' + i);
  }
});

test('naked levels by hand: completed sessions only, until a later trade at the price; skipped prices are not a touch; any bar size', () => {
  const tape = tapeOf(TRADES);
  const want = null; let first = null;
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'time', seconds: 300 }, { kind: 'time', seconds: 3600 }, { kind: 'tick', count: 2 }, { kind: 'volume', size: 7 }]) {
    const bars = barsOf(spec, tape), r = levelsOf(bars, tape), n = nakedLevels(bars, r.sessions, { kinds: ['poc', 'vah', 'val'], tape, segmentOf: eth });
    // Newest completed first: B (POC 105, VAH 106, VAL 105) — nothing later trades 105 or 106 (C trades 103, 102, 107: the move from 102 to 107
    // skips them, even inside one coarse bar) → naked. A (POC 102, VAH 102, VAL 100): C's 13:00Z trade at 102 revisits 102; 100 is never traded again.
    // C is still developing: none of its levels.
    const touched = n.levels.map(l => [l.kind, l.tick, l.touchedAt === null ? null : bars[l.touchedAt].start <= us('2026-10-08T13:00:00Z') && us('2026-10-08T13:00:00Z') <= Math.max(bars[l.touchedAt].end, bars[l.touchedAt].start), l.partial]);
    assert.deepEqual(touched, [['poc', 105, null, false], ['vah', 106, null, false], ['val', 105, null, false], ['poc', 102, true, true], ['vah', 102, true, true], ['val', 100, null, true]], JSON.stringify(spec));
    assert.deepEqual(n.notes.map(x => x.level + ': ' + x.text), ['warn: the oldest session shown is partly loaded (the data starts after its open): its levels may differ from the full session\'s — load more history days']);
    const sessions = r.sessions.map(s => [s.key, s.profile.poc, s.profile.val, s.profile.vah, s.profile.total]);
    if (first) assert.deepEqual(sessions, first, 'session profiles do not depend on the bar type: ' + JSON.stringify(spec)); else first = sessions;
  }
  // Only the newest `max` completed sessions.
  const bars = barsOf({ kind: 'time', seconds: 60 }, tape), r = levelsOf(bars, tape);
  assert.deepEqual(nakedLevels(bars, r.sessions, { max: 1, tape, segmentOf: eth }).levels.map(l => [l.kind, l.tick]), [['poc', 105]]);
});

test('bars crossing a session boundary: tape-built bars are split by trade time; history bars are left out and reported', () => {
  // Tick bars of 2 trades: [21:00 @100, 21:30 @101] · [21:59:30 @103 (A, TD 10-06), 22:00:30 @104 (B)] — crosses the 17:00 CT open · [22:30 @104].
  const trades = [['2026-10-06T21:00:00Z', 100, 1], ['2026-10-06T21:30:00Z', 101, 1], ['2026-10-06T21:59:30Z', 103, 3], ['2026-10-06T22:00:30Z', 104, 2], ['2026-10-06T22:30:00Z', 104, 1]], tape = tapeOf(trades);
  const tick = barsOf({ kind: 'tick', count: 2 }, tape), min = barsOf({ kind: 'time', seconds: 60 }, tape);
  assert.equal(tick.length, 3); assert.ok(eth(tick[1].start) !== eth(tick[1].end), 'the second tick bar crosses the open');
  const a = levelsOf(tick, tape), b = levelsOf(min, tape);
  const view = r => r.sessions.map(s => [s.key, s.profile.poc, s.profile.total, [...s.profile.rows].sort((x, y) => x[0] - y[0]).map(([t, v]) => [t, v[0] + v[1] + v[2]])]);
  assert.deepEqual(view(a), view(b));
  assert.deepEqual(view(a).map(x => x[3]), [[[100, 1], [101, 1], [103, 3]], [[104, 3]]]);
  assert.deepEqual(view(a).map(x => [x[0], x[1], x[2]]), independentSessions(trades).map(x => [x[0], x[1], x[4]]));
  // The crossing bar's developing value is that of the session it ends in (B), through its trades there.
  assert.deepEqual(a.developing.poc, [100, 104, 104]);
  // History with the chart's RTH split (overnight / regular hours / post-close): rows 13:10Z @25, 13:40Z @26 (RTH opens 13:30Z), 14:10Z @26.
  // 1-minute history bars place each row in its segment; a 60-minute bucket 13:00–14:00 spans the RTH open → left out and reported.
  const row = (iso, price, size = 1) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, price, price, price, price, size, size, 0, 1, null, null, '', [[price, 0, size, 0]]];
  const H = [row('2026-10-06T13:10:00Z', 25, 3), row('2026-10-06T13:40:00Z', 26, 2), row('2026-10-06T14:10:00Z', 26)];
  const lv = bars => sessionLevels(bars, { segmentOf: rth, keyUs: 1000, tape: null, loadedFromUs: us('2026-10-06T13:10:00Z') });
  const h1 = lv(historyBars(H, 0.25, 60, S0)), h60 = lv(historyBars(H, 0.25, 3600, S0));
  assert.deepEqual(h1.sessions.map(s => [s.profile.poc, s.profile.total, s.unsplit]), [[100, 3, 0], [104, 3, 0]]);
  // The bucket is reported in the regular-hours segment it ends in (13:40:59); the overnight segment then has no data at all.
  assert.deepEqual(h60.sessions.map(s => [s.profile.poc, s.profile.total, s.unsplit]), [[104, 1, 1]]);
  assert.equal(h60.sessions[0].key, rth(us('2026-10-06T13:59:00Z')), 'reported in the segment the bar ends in');
});

test('volume nodes by hand: peaks and valleys with prominence; smoothing; the edges', () => {
  const prof = vols => { const rows = new Map(); vols.forEach((v, t) => { if (v) rows.set(t, [0, 0, v]); }); return finishProfile(rows, vols.reduce((s, v) => s + v, 0)); };
  // 1 5 9 5 1 2 8 2 1 (ticks 0–8), no smoothing: peak 2 (9: the top; prominence 9 − 1 = 8), peak 6 (8: nearest higher is tick 2, lowest between
  // them 1 → 7), valley 4 (1: highest up to a lower tick or edge: left 9, right 8 → depth 7). The edges are never valleys.
  const nodes = (v, o) => volumeNodes(prof(v), o).nodes.map(n => [n.kind, n.tick, n.volume, Math.round(n.prominence * 1000) / 1000]);
  assert.deepEqual(nodes([1, 5, 9, 5, 1, 2, 8, 2, 1], { smooth: 0, minPct: 10 }), [['hvn', 2, 9, 8], ['lvn', 4, 1, 7], ['hvn', 6, 8, 7]]);
  // At 80 % of 9 = 7.2 only the top remains.
  assert.deepEqual(nodes([1, 5, 9, 5, 1, 2, 8, 2, 1], { smooth: 0, minPct: 80 }), [['hvn', 2, 9, 8]]);
  // A flat top: its lower-middle tick. 1 4 4 4 4 1 → ticks 1–4 equal → tick 2.
  assert.deepEqual(nodes([1, 4, 4, 4, 4, 1], { smooth: 0, minPct: 10 }), [['hvn', 2, 4, 3]]);
  // Smoothing ±1 (fewer at the edges): 6 2 6 2 6 → s = 4, 14/3, 10/3, 14/3, 4. Peak 1 (14/3; no higher tick anywhere): side minima
  // left 4 (tick 0, to the edge), right 10/3 (ticks 2–4, to the edge) → prominence 14/3 − max(4, 10/3) = 2/3; peak 3 mirrored → 2/3;
  // valley 2: depth min(14/3, 14/3) − 10/3 = 4/3. (The first candidate reported 4/3 for the peaks: its test encoded its own branch, not
  // the documented rule.)
  assert.deepEqual(nodes([6, 2, 6, 2, 6], { smooth: 1, minPct: 10 }), [['hvn', 1, 2, 0.667], ['lvn', 2, 6, 1.333], ['hvn', 3, 2, 0.667]]);
  // GPT's examples (discussion line 11047), no smoothing, 20 % of 10 = 2:
  //  10 1 5 4 → the 5 (tick 2): left minimum 1 (up to the 10), right minimum 4 (to the edge) → prominence 5 − max(1, 4) = 1 < 2: not a node.
  //  The 10 (tick 0, at the edge: no left side): right minimum 1 → 9. Valley tick 1: depth min(10, 5) − 1 = 4.
  assert.deepEqual(nodes([10, 1, 5, 4], { smooth: 0, minPct: 20 }), [['hvn', 0, 10, 9], ['lvn', 1, 1, 4]]);
  assert.deepEqual(nodes([10, 1, 5, 4], { smooth: 0, minPct: 5 }), [['hvn', 0, 10, 9], ['lvn', 1, 1, 4], ['hvn', 2, 5, 1]]);
  //  Mirrored 4 5 1 10: the 5 (tick 1) → 5 − max(4, 1) = 1; the 10 (tick 3) → 9; valley tick 2 → min(5, 10) − 1 = 4.
  assert.deepEqual(nodes([4, 5, 1, 10], { smooth: 0, minPct: 20 }), [['lvn', 2, 1, 4], ['hvn', 3, 10, 9]]);
  assert.deepEqual(nodes([4, 5, 1, 10], { smooth: 0, minPct: 5 }), [['hvn', 1, 5, 1], ['lvn', 2, 1, 4], ['hvn', 3, 10, 9]]);
  // The top at an edge: 9 5 1 → only its right side takes part → 9 − 1 = 8. Both sides reach higher ground: 10 1 5 2 10 → 5 − max(1, 2) = 3.
  assert.deepEqual(nodes([9, 5, 1], { smooth: 0 }), [['hvn', 0, 9, 8]]);
  assert.deepEqual(nodes([10, 1, 5, 2, 10], { smooth: 0, minPct: 1 }).filter(n => n[1] === 2), [['hvn', 2, 5, 3]]);
  // A flat profile has no nodes; an empty one neither.
  assert.deepEqual(nodes([3, 3, 3], { smooth: 0 }), []);
  assert.deepEqual(volumeNodes(finishProfile(new Map(), 0)).nodes, []);
  // Seeded random profiles against an independent, direct reading of the documented rule (scan each side tick by tick), and the
  // basic invariants: every HVN a local maximum, every LVN an interior local minimum, at the chosen prominence.
  const documented = (s, pct) => {
    const out = [], top = Math.max(...s), need = top * pct / 100, n = s.length;
    for (let a = 0; a < n;) {
      let b = a; while (b + 1 < n && s[b + 1] === s[a]) b++;
      const v = s[a], mid = a + Math.floor((b - a) / 2), lower = k => k < 0 || k >= n || s[k] < v, higher = k => k >= 0 && k < n && s[k] > v;
      const side = (from, step, keep) => { const seen = []; for (let k = from; k >= 0 && k < n && keep(s[k]); k += step) seen.push(s[k]); return seen; };
      if (n > 1 && lower(a - 1) && lower(b + 1)) {
        const L = side(a - 1, -1, x => x <= v), R = side(b + 1, 1, x => x <= v), mins = [L, R].filter(x => x.length).map(x => Math.min(...x));
        const prom = mins.length ? v - Math.max(...mins) : 0, isTop = !s.some(x => x > v);
        if (prom > 0 && (prom >= need || isTop)) out.push(['hvn', mid, prom]);
      } else if (higher(a - 1) && higher(b + 1)) {
        const depth = Math.min(Math.max(...side(a - 1, -1, x => x >= v)), Math.max(...side(b + 1, 1, x => x >= v))) - v;
        if (depth >= need && depth > 0) out.push(['lvn', mid, depth]);
      }
      a = b + 1;
    }
    return out;
  };
  let seed = 7; const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let k = 0; k < 300; k++) {
    const v = Array.from({ length: 5 + Math.floor(rnd() * 30) }, () => Math.floor(rnd() * 20)); v[0] ||= 1; v[v.length - 1] ||= 1;
    const w = Math.floor(rnd() * 3), pct = 1 + Math.floor(rnd() * 40), { nodes: ns, smoothed } = volumeNodes(prof(v), { smooth: w, minPct: pct });
    const s = smoothed.map(x => x[1]), top = Math.max(...s);
    assert.deepEqual(ns.map(n => [n.kind, n.tick, n.prominence]), documented(s, pct), 'profile ' + k + ': ' + v.join(' '));
    for (const n of ns) {
      const j = n.tick; assert.ok(n.prominence > 0);
      if (n.kind === 'hvn') { assert.ok((j === 0 || s[j - 1] <= s[j]) && (j === s.length - 1 || s[j + 1] <= s[j])); assert.ok(n.prominence >= top * pct / 100 - 1e-9 || s[j] === top); }
      else { assert.ok(j > 0 && j < s.length - 1 && s[j - 1] >= s[j] && s[j + 1] >= s[j]); assert.ok(n.prominence >= top * pct / 100 - 1e-9); }
    }
  }
});

test('cached levels equal a fresh calculation after every state change: corrections, metadata-preserving changes, replacements, settings (GPT line 11047)', () => {
  const { FLAG } = TapeMod;
  const t0 = us('2026-10-05T22:01:00Z');
  /** Independent POC of one session from the raw tape (corrected values; cancelled trades excluded): most volume, ties to the lower price. */
  const tapePoc = tape => { const v = new Map(); for (let i = 0; i < tape.length; i++) if (!(tape.flags[i] & FLAG.CANCELLED)) v.set(tape.tick[i], (v.get(tape.tick[i]) || 0) + tape.size[i]);
    let best = null; for (const [t, x] of v) if (best === null || x > v.get(best) || (x === v.get(best) && t < best)) best = t; return best; };
  const meta = b => [b.start, b.end, b.trades, b.volume, b.fp.size, b.corrected, b.first, b.last, b.open, b.close, b.buy, b.sell];
  const run = (bars, tape, cache, extra = {}) => sessionLevels(bars, { segmentOf: eth, keyUs: 1000, tape, cache, loadedFromUs: S0, ...extra });
  const same = (bars, tape, cache, extra = {}) => { const a = run(bars, tape, cache, extra), b = run(bars, tape, undefined, extra); assert.deepEqual(levelsDigest(a), levelsDigest(b)); return a; };
  // 1. GPT's repeated equal-size correction: one 5-lot at 100, amended to 101, then to 102 (the bar's corrected count stays 1).
  { const tape = tapeOf([[t0, 100, 5]]), cache = new Map();
    same(barsOf({ kind: 'time', seconds: 60 }, tape), tape, cache);
    tape.amend(0, 101, 5, 1, FLAG.CORRECTED); const b1 = barsOf({ kind: 'time', seconds: 60 }, tape);
    assert.equal(same(b1, tape, cache).sessions[0].profile.poc, 101);
    tape.amend(0, 102, 5, 1, FLAG.CORRECTED); const b2 = barsOf({ kind: 'time', seconds: 60 }, tape);
    assert.equal(b2[0].corrected, b1[0].corrected);
    const r = same(b2, tape, cache); assert.equal(r.sessions[0].profile.poc, 102); assert.equal(r.sessions[0].profile.poc, tapePoc(tape)); assert.equal(r.developing.poc[0], 102); }
  // 2. An interior change that keeps every bar field but the footprint: 100×3 + 101×2 (POC 100) → corrected to 100×2 + 101×3 (POC 101)
  //    → corrected back (POC 100), both trades as buys in the corrected states. Volume, trades, open / close, buy / sell, row count and
    //    corrected count are identical in the last two states.
  { const tape = tapeOf([[t0, 100, 3], [t0 + 10e6, 101, 2]]), cache = new Map();
    assert.equal(same(barsOf({ kind: 'time', seconds: 60 }, tape), tape, cache).sessions[0].profile.poc, 100);
    tape.amend(0, 100, 2, 1, FLAG.CORRECTED); tape.amend(1, 101, 3, 1, FLAG.CORRECTED); const b1 = barsOf({ kind: 'time', seconds: 60 }, tape);
    assert.equal(same(b1, tape, cache).sessions[0].profile.poc, 101);
    tape.amend(0, 100, 3, 1, FLAG.CORRECTED); tape.amend(1, 101, 2, 1, FLAG.CORRECTED); const b2 = barsOf({ kind: 'time', seconds: 60 }, tape);
    assert.deepEqual(meta(b2[0]), meta(b1[0]), 'only the footprint differs');
    const r = same(b2, tape, cache); assert.equal(r.sessions[0].profile.poc, 100); assert.equal(r.sessions[0].profile.poc, tapePoc(tape)); }
  // 3. A sequence of state changes on one cache, each compared with a fresh calculation: trades appended across three sessions, a correction
  //    in an earlier (cached) session, a cancel, history prepended (bar indices shift), the value-area share, the reset (ETH → RTH split),
  //    and another loaded-data start (partial flag).
  { const trades = TRADES.map(x => [...x]), tape = new Tape(4), cache = new Map(), spec = { kind: 'time', seconds: 60 };
    for (const [iso, tick, size] of trades) { tape.push(us(iso), tick, size, 1, 0); same(barsOf(spec, tape), tape, cache); }
    tape.amend(1, 104, 2, 1, FLAG.CORRECTED); let r = same(barsOf(spec, tape), tape, cache); // session A: 101×2 → 104×2
    assert.deepEqual(r.sessions[0].profile.rows.get(104), [0, 2, 0]);
    tape.amend(3, 102, 10, 1, FLAG.CANCELLED); r = same(barsOf(spec, tape), tape, cache); // A's 102×10 cancelled → POC back to 100
    assert.equal(r.sessions[0].profile.poc, 100);
    const row = (iso, price, size = 1) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, price, price, price, price, size, size, 0, 1, null, null, '', [[price, 0, size, 0]]];
    const hist = historyBars([row('2026-10-05T21:00:00Z', 24.5, 7)], 0.25, 60, S0), both = [...hist, ...barsOf(spec, tape)];
    r = same(both, tape, cache); assert.equal(r.sessions.length, 4); assert.equal(r.sessions[1].first, 1, 'indices shifted by the prepended bar');
    same(both, tape, cache, { valueArea: 0.5 }); same(both, tape, cache, { segmentOf: rth }); same(both, tape, cache, { loadedFromUs: us('2026-10-05T21:30:00Z') });
    assert.equal(run(both, tape, cache, { loadedFromUs: us('2026-10-05T21:30:00Z') }).sessions[0].partial, true); }
});

test('TPO single prints, tails and poor highs / lows by hand; untraded prices break runs', () => {
  const res = counts => { const rows = new Map(); let lo = Infinity, hi = -Infinity; for (const [t, c] of Object.entries(counts)) { const k = Number(t); if (c) rows.set(k, Array.from({ length: c }, (_, i) => i)); lo = Math.min(lo, k); hi = Math.max(hi, k); } return { rows, high: hi, low: lo }; };
  // 100–102 one TPO each (at the low: buying tail) · 103:3 · 104:2 · 105–106 one each (single prints) · 107 none (untraded) · 108 one (too short)
  // · 109:2 · 110–112 one each (at the high: selling tail).
  const r = res({ 100: 1, 101: 1, 102: 1, 103: 3, 104: 2, 105: 1, 106: 1, 107: 0, 108: 1, 109: 2, 110: 1, 111: 1, 112: 1 });
  const L = tpoLevels(r, 2);
  assert.deepEqual(L.runs, [{ from: 100, to: 102, kind: 'buying tail' }, { from: 105, to: 106, kind: 'single' }, { from: 110, to: 112, kind: 'selling tail' }]);
  assert.deepEqual([L.poorHigh, L.poorLow, L.untraded, L.provisional], [null, null, 1, false]);
  assert.deepEqual(L.notes.map(n => n.text), ['1 price(s) inside the profile have no TPO (not traded there): they break single-print runs and are not counted as single prints']);
  assert.deepEqual(tpoLevels(r, 1).runs.map(x => [x.from, x.to, x.kind]), [[100, 102, 'buying tail'], [105, 106, 'single'], [108, 108, 'single'], [110, 112, 'selling tail']]);
  assert.deepEqual(tpoLevels(r, 4).runs, []);
  // Poor high and low: two or more TPOs at the extreme.
  const p = tpoLevels(res({ 100: 2, 101: 3, 102: 2 }), 2, true);
  assert.deepEqual([p.runs, p.poorHigh, p.poorLow, p.provisional], [[], 102, 100, true]);
  assert.deepEqual(p.notes.map(n => n.text), ['the profile may still be in progress: single prints, tails and poor highs / lows are provisional']);
  // A run covering the whole range is single prints, not a tail; one price is neither poor nor a tail.
  assert.deepEqual(tpoLevels(res({ 100: 1, 101: 1 }), 2).runs, [{ from: 100, to: 101, kind: 'single' }]);
  assert.deepEqual([tpoLevels(res({ 100: 3 }), 1).poorHigh, tpoLevels(res({ 100: 3 }), 1).runs], [null, []]);
  // From a real profile (30-minute periods from 17:00): A 100–102 · B 103 · C 103–104 → counts 100–102: 1 (buying tail), 103: 2, 104: 1 (top, length 1).
  const tape = tapeOf([['2026-10-05T22:01:00Z', 100], ['2026-10-05T22:02:00Z', 101], ['2026-10-05T22:03:00Z', 102], ['2026-10-05T22:31:00Z', 103], ['2026-10-05T23:01:00Z', 103], ['2026-10-05T23:02:00Z', 104]]);
  const t = computeTpo(barsOf({ kind: 'time', seconds: 60 }, tape), { periodMinutes: 30, anchorUs: S0, tape, barSeconds: 60 });
  assert.deepEqual(tpoLevels(t, 2).runs, [{ from: 100, to: 102, kind: 'buying tail' }]);
  assert.deepEqual(tpoLevels(t, 1).runs.map(x => x.kind), ['buying tail', 'selling tail']);
});

test('no future data: at every trade the levels use only trades up to it, live with the resumable cache or from scratch', () => {
  const all = []; for (let t = us('2026-10-05T22:03:00Z'); t <= us('2026-10-08T21:00:00Z'); t += 23 * MIN + 7e6) all.push([t, 1000 + Math.round(12 * Math.sin(t / 5e9)) + (Math.floor(t / 7e9) % 3), 1 + Math.floor(t / 1e9) % 4]);
  const tape = new Tape(4), live = new BarBuilder({ kind: 'time', seconds: 300 }, S0), cache = new Map();
  let compared = 0, naked = 0;
  for (let i = 0; i < all.length; i++) {
    tape.push(all[i][0], all[i][1], all[i][2], i % 2 ? 1 : -1, 0); live.update(tape);
    const upto = all.slice(0, i + 1), fresh = tapeOf(upto), fb = barsOf({ kind: 'time', seconds: 300 }, fresh);
    for (const seg of [eth, rth]) {
      const a = sessionLevels(live.bars, { segmentOf: seg, keyUs: 1000, tape, cache: seg === eth ? cache : undefined, loadedFromUs: tpoLoadedFrom(live.bars, tape).us });
      const b = sessionLevels(fb, { segmentOf: seg, keyUs: 1000, tape: fresh, loadedFromUs: tpoLoadedFrom(fb, fresh).us });
      const na = nakedLevels(live.bars, a.sessions, { kinds: ['poc', 'vah', 'val'], tape, segmentOf: seg }), nb = nakedLevels(fb, b.sessions, { kinds: ['poc', 'vah', 'val'], tape: fresh, segmentOf: seg });
      const cur = a.sessions.at(-1), curB = b.sessions.at(-1);
      assert.deepEqual(levelsDigest(a, na, volumeNodes(cur.profile).nodes), levelsDigest(b, nb, volumeNodes(curB.profile).nodes), 'trade ' + i);
      assert.deepEqual(a.sessions.map(s => [s.key, s.profile.poc, s.profile.val, s.profile.vah, s.profile.total]), independentSessions(upto, seg));
      naked += na.levels.filter(l => l.touchedAt === null).length; compared++;
    }
  }
  assert.ok(compared > 300 && naked > 20, compared + ' / ' + naked);
});

test('saved settings: defaults; malformed values reported and replaced; TPO levels off for older charts', () => {
  assert.deepEqual(readLevelSettings(undefined), { settings: defaultLevelSettings(), problems: [] });
  assert.deepEqual(readLevelSettings({ nakedMax: 8, nodes: true, smooth: 0, minPct: 25, vaPercent: 68, color: '#ff8a3d' }).settings, { ...defaultLevelSettings(), nakedMax: 8, nodes: true, smooth: 0, minPct: 25, vaPercent: 68, color: '#ff8a3d' });
  const bad = readLevelSettings({ naked: 'yes', nakedMax: 0, smooth: 2.5, minPct: 101, vaPercent: 40, color: 'red' });
  assert.deepEqual(bad.settings, defaultLevelSettings());
  assert.deepEqual(bad.problems, ['profile levels: naked must be on or off: on used', 'profile levels: sessions checked must be a whole number 1–50: 5 used', 'profile levels: node smoothing must be a whole number 0–20: 2 used',
    'profile levels: node prominence must be a whole number 1–100: 10 used', 'profile levels: value area must be a whole number 50–95: 70 used', 'profile levels: unknown color: theme default used']);
  const d = defaultTpoSettings(); assert.deepEqual([d.levels, d.singleMin], [false, 2]);
  assert.deepEqual(readTpoSettings({ periodMinutes: 15 }).settings, { ...d, periodMinutes: 15 });
  assert.deepEqual(readTpoSettings({ levels: true, singleMin: 3 }).settings, { ...d, levels: true, singleMin: 3 });
  assert.deepEqual(readTpoSettings({ levels: 1, singleMin: 21 }).problems, ['TPO levels setting must be on or off: off used', 'TPO single-print run must be a whole number of prices 1–20: 2 used']);
  // The study editor's fields and the dialogs (source).
  const defs = readFileSync(new URL('../src/desk/chart/study-defs.ts', import.meta.url), 'utf8'), panel = readFileSync(new URL('../src/desk/panels/chart-panel.ts', import.meta.url), 'utf8');
  for (const k of ["plevels: { label: 'Profile levels", "key: 'developing'", "key: 'developingVa'", "key: 'naked'", "key: 'nakedVa'", "key: 'nakedMax'", "key: 'touched'", "key: 'nodes'", "key: 'smooth'", "key: 'minPct'", "key: 'vaPercent'"]) assert.ok(defs.includes(k), k);
  for (const k of ["id: 'plv', label: 'P-LVL'", 'async function levelsDialog()', "key: 'levels', label: 'Single prints", "key: 'singleMin'", 'levels: Boolean(v.levels)']) assert.ok(panel.includes(k), k);
});

test('the chart: profile-levels study drawn, labelled and inspected; TPO levels marked, hovered and noted; saved with the chart', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  const tape = tapeOf(TRADES), store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape, ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const saved = [], c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 115, tickPx: 12 }, profiles: [{ column: 'tpo', width: 160 }],
    studies: [{ id: 'pl', type: 'plevels', enabled: true, settings: { ...STUDY_DEFS.plevels.defaults, nakedVa: true, touched: true, nodes: true, smooth: 0, minPct: 10 } }], tpo: { ...defaultTpoSettings(), levels: true, singleMin: 1 } }, { requestHistory: async () => [], onConfig: x => saved.push(x) });
  const texts = [], base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y]) : k === 'measureText' ? () => ({ width: 7 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame();
  try {
    const info = JSON.parse(c.canvas.dataset.plevels_pl), want = levelsOf(c.bars, tape);
    assert.deepEqual(info.sessions, want.sessions.map(s => [s.key, s.first, s.last, s.profile.poc, s.profile.val, s.profile.vah, s.profile.total, s.complete, s.partial, s.noPrice, s.unsplit]));
    assert.deepEqual(info.developing.poc, want.developing.poc);
    assert.deepEqual(info.naked.map(l => [l[0], l[1], l[4] !== null]), [['poc', 105, false], ['vah', 106, false], ['val', 105, false], ['poc', 102, true], ['vah', 102, true], ['val', 100, false]]);
    // Current session C (102:1, 103:2, 107:1; 104–106 untraded = 0): HVN 103 (the top, prominence 2); valley 104–106 flat at 0 → its
    // lower-middle tick 105, depth min(2, 1) − 0 = 1; HVN 107 (1; nearest higher is 103, lowest between 0 → prominence 1 ≥ 10 % of 2).
    assert.deepEqual(info.nodes, [['hvn', 103, 2], ['lvn', 105, 0], ['hvn', 107, 1]]);
    for (const s of ['dPOC 25.75', 'nPOC', 'HVN 25.75', 'LVN 26.25', 'HVN 26.75']) assert.ok(texts.some(([x]) => x.startsWith(s)), s + ' in ' + texts.map(x => x[0]).join(' | '));
    assert.ok(texts.some(([x]) => /^nPOC .* 26\.25$/.test(x)), 'naked POC 105 labelled');
    assert.ok(texts.some(([x]) => /^nVAL .* 25\.00 ⚠$/.test(x)), 'the partial session\'s naked VAL flagged');
    assert.ok(info.notes.some(n => n.startsWith('warn: session from ') && n.includes('the loaded data starts after its open')), info.notes.join('\n'));
    assert.ok(texts.some(([x]) => x.startsWith('⚠ profile levels: 1 warning(s)')));
    assert.equal(c.levelsInfo().length, 1);
    // TPO levels on the column (current ETH session C: A 103 · 13:00Z → period 30 (e) 102 · period 30 also 107): counts 102, 103, 107 one each, 104–106 none.
    const tpo = JSON.parse(c.canvas.dataset.tpo);
    assert.deepEqual(tpo.levels, { runs: [[102, 103, 'buying tail'], [107, 107, 'selling tail']], poorHigh: null, poorLow: null, untraded: 3, provisional: true, high: 'excess', low: 'excess', ledges: [] });
    assert.ok(c.tpoNotesNow().some(n => n.text.startsWith('3 price(s) inside the profile have no TPO')));
    const col = c.layout.profiles[0];
    c.hover = { x: col.x + col.w - 10, y: c.y(102) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /· buying tail \(provisional\)/);
    // Settings are saved with the chart.
    c.setConfig({ tpo: { ...c.config.tpo, singleMin: 3 } }); c.frame();
    assert.deepEqual([saved.at(-1).tpo.levels, saved.at(-1).tpo.singleMin], [true, 3]);
    assert.deepEqual(JSON.parse(c.canvas.dataset.tpo).levels.runs, []);
  } finally { c.dispose(); }
});

test('the chart after a public instrument switch shows the new instrument\'s levels, and the earlier ones again after switching back (GPT line 11047)', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const { STUDY_DEFS } = await import('../src/desk/chart/study-defs.ts');
  // Same timestamp, size, side and count; only the price differs (GPT's reproducer): ESZ6 at tick 100, NQZ6 at tick 500.
  const storeOf = (symbol, price) => { const tape = new Tape(4); tape.push(S0 + 60e6, price, 5, 1, 0); const s = new MarketStore('sim|CME:' + symbol);
    Object.assign(s, { inst: { key: 'CME:' + symbol, symbol, exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape, ready: true, version: 1 }); return s; };
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [{ id: 'pl', type: 'plevels', enabled: true, settings: { ...STUDY_DEFS.plevels.defaults } }] }, { requestHistory: async () => [], onConfig() {} });
  try {
    for (const [symbol, price] of [['ESZ6', 100], ['NQZ6', 500], ['ESZ6', 100]]) {
      c.setStore(storeOf(symbol, price)); c.frame();
      const info = c.levelsInfo()[0], drawn = JSON.parse(c.canvas.dataset.plevels_pl);
      assert.equal(c.bars[0].close, price);
      assert.deepEqual([info.sessions[0].profile.poc, info.developing.poc[0], drawn.sessions[0][3], drawn.developing.poc[0]], [price, price, price, price], symbol);
      // And the chart's values equal a fresh calculation on its bars.
      const fresh = sessionLevels(c.bars, { segmentOf: u => segmentStart('CME', Math.floor(u / 60e6) * 60e3, 'eth'), keyUs: 1000, tape: c.store.tape, valueArea: 0.7, loadedFromUs: tpoLoadedFrom(c.bars, c.store.tape).us });
      assert.deepEqual(info.sessions.map(s => [s.key, s.profile.poc, s.profile.val, s.profile.vah, s.profile.total]), fresh.sessions.map(s => [s.key, s.profile.poc, s.profile.val, s.profile.vah, s.profile.total]));
    }
  } finally { c.dispose(); }
});

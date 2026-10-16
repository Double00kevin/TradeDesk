// TPO profile scopes (PROJECT F09.06; src/desk/tpo.ts tpoScopeProfile / tpoCombine / tpoKeyInfo and the chart's TPO
// column): the current, previous, last-N (side by side), composite and custom-range profiles, each built from the same
// session windows as the session filter (whole ETH sessions, or RTH windows of the desk's session table), with the
// same rules per session (periods from that window's open, trades by their own time, coverage notes). Expected
// profiles are worked by hand in the comments and re-derived independently from the raw trades.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { sessionStart, rthWindow } from '../src/core/session.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { tpoScopeProfile, tpoSessionProfile, tpoDigest, tpoValueArea, tpoSplit, tpoSplitDigest, tpoKeyInfo, readTpoSettings, defaultTpoSettings, TPO_ALPHABET, TPO_KEY_BASE, TPO_MAX_PIECES } = await import('../src/desk/tpo.ts');

const us = iso => Date.parse(iso) * 1000, MIN = 60e6;
// CME, CDT (UTC−5). Trading day (TD) 10-06: session 10-05 22:00Z – 10-06 22:00Z, RTH 13:30Z–20:00Z; TD 10-07 opens 10-06 22:00Z;
// TD 10-08 opens 10-07 22:00Z. 30-minute periods.
const S0 = us('2026-10-05T22:00:00Z');
const ETH = { d6: S0, d7: us('2026-10-06T22:00:00Z'), d8: us('2026-10-07T22:00:00Z') };
const RTH = { d5: us('2026-10-05T13:30:00Z'), d6: us('2026-10-06T13:30:00Z'), d7: us('2026-10-07T13:30:00Z'), d8: us('2026-10-08T13:30:00Z') };
const H6_5 = 390 * MIN; // RTH 08:30–15:00
//   TD 10-06: 22:10Z @100 (ETH A; overnight) · 13:40Z @101 (RTH A; ETH f = period 31) · 14:05Z @102 (RTH B; ETH g) · 21:59Z @103 (after the RTH
//             close: ETH v = period 47 only)
//   TD 10-07: 22:00:00Z @104 (exactly the open: ETH A) · 13:30Z @101 (RTH A; ETH f) · 13:45Z @102 (RTH A; ETH f)
//   TD 10-08: 22:20Z @105 (ETH A) · 13:31Z @102 (RTH A; ETH f) · 14:31Z @103 (RTH C; ETH h = period 33) — the newest trade
const TRADES = [['2026-10-05T22:10:00Z', 100], ['2026-10-06T13:40:00Z', 101], ['2026-10-06T14:05:00Z', 102], ['2026-10-06T21:59:00Z', 103],
  ['2026-10-06T22:00:00Z', 104], ['2026-10-07T13:30:00Z', 101], ['2026-10-07T13:45:00Z', 102],
  ['2026-10-07T22:20:00Z', 105], ['2026-10-08T13:31:00Z', 102], ['2026-10-08T14:31:00Z', 103]];
const FIRST = us(TRADES[0][0]);
const tapeOf = trades => { const t = new Tape(4); trades.forEach(([iso, tick], i) => t.push(typeof iso === 'number' ? iso : us(iso), tick, 1, i % 2 ? 1 : -1, 0)); return t; };
const barsOf = (spec, tape, start = S0) => { const b = new BarBuilder(spec, start); b.update(tape); return b.bars; };
const openOf = u => sessionStart('CME', u / 1000) * 1000;
const clock = u => new Date(u / 1000 - 5 * 3600e3).toISOString().slice(11, 16); // CDT, for readable notes
const scoped = (bars, tape, session, scope, extra = {}) => tpoScopeProfile(bars, { session, exchange: 'CME', sessionOpenUs: openOf, periodMinutes: 30, tape, barSeconds: 60, clock, scope, ...extra });
const rowsOf = r => tpoDigest(r).rows;
const RTH_NOTE = 'RTH only: 08:30–15:00 (the desk\'s exchange session table; no holiday or early-close calendar); periods from the RTH open; trades before the open or from the close on are not counted';

/**
 * Independent profile of a scope from the raw trades, with the session table functions directly (not tpoRthWindow or the
 * module's walk): the newest window from the newest trade, earlier windows by the previous trading day's session start.
 */
function independent(trades, session, scope, n = 3, range = null) {
  const times = trades.map(([iso]) => typeof iso === 'number' ? iso : us(iso)), at = Math.max(...times) / 1000;
  const prevEth = start => [sessionStart('CME', start - 1), start];
  const prevRth = open => rthWindow('CME', sessionStart('CME', open) - 1);
  let w = session === 'rth' ? rthWindow('CME', at) : [sessionStart('CME', at), Infinity];
  if (session === 'rth' && w[0] > at) w = prevRth(w[0]);
  const wins = [w];
  if (scope === 'custom') {
    const [from, to] = range.map(x => x / 1000); wins.length = 0;
    w = session === 'rth' ? rthWindow('CME', to - 0.001) : [sessionStart('CME', to - 0.001), to];
    if (session === 'rth' && w[0] > to - 0.001) w = prevRth(w[0]);
    while (w[1] > from) { if (w[0] < to) wins.unshift([w[0], w[1], Math.max(w[0], from), Math.min(w[1], to)]); w = session === 'rth' ? prevRth(w[0]) : prevEth(w[0]); }
  } else if (scope === 'previous') wins[0] = session === 'rth' ? prevRth(w[0]) : prevEth(w[0]);
  else if (scope === 'composite') for (let i = 1; i < n; i++) wins.unshift(session === 'rth' ? prevRth(wins[0][0]) : prevEth(wins[0][0]));
  const rows = new Map();
  wins.forEach(([open, close, lo = open, hi = close], s) => trades.forEach(([, tick], i) => {
    const t = times[i] / 1000; if (t < lo || t >= hi) return;
    const k = Math.floor((t - open) / (30 * 60e3)); let r = rows.get(tick); if (!r) rows.set(tick, r = new Map()); r.set(s * TPO_KEY_BASE + k, TPO_ALPHABET[k % 52]);
  }));
  return [...rows].sort((a, b) => b[0] - a[0]).map(([t, ks]) => { const keys = [...ks.keys()].sort((a, b) => a - b); return [t, keys.map(k => ks.get(k)).join(''), keys.length]; });
}

test('previous, last N and composite by hand: RTH windows and ETH sessions walked back from the current one', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 60 }, tape);
  // RTH current (TD 10-08, open, newest trade 09:31 CT): 103 C · 102 A — exactly the session filter.
  const cur = scoped(bars, tape, 'rth', 'current'), filter = tpoSessionProfile(bars, { session: 'rth', exchange: 'CME', sessionOpenUs: openOf, periodMinutes: 30, tape, barSeconds: 60, clock });
  assert.deepEqual([tpoDigest(cur.result), cur.window, cur.units.length], [tpoDigest(filter.result), filter.window, 1]);
  assert.deepEqual(rowsOf(cur.result), [[103, 'C', 1], [102, 'A', 1]]);
  // RTH previous (TD 10-07): 102 A · 101 A — a complete window, periods from its own open.
  const prev = scoped(bars, tape, 'rth', 'previous');
  assert.deepEqual(prev.window, { session: 'rth', startUs: RTH.d7, endUs: RTH.d7 + H6_5, previousDay: false, complete: true, loadedFromUs: FIRST, loadedFrom: 'trade' });
  assert.deepEqual(rowsOf(prev.result), [[102, 'A', 1], [101, 'A', 1]]); assert.equal(prev.units[0].label, '2026-10-07');
  assert.deepEqual(tpoDigest(prev.result).notes, ['info: ' + RTH_NOTE]);
  // RTH last 4, side by side: 10-05 (before the loaded data: reported, not filled) · 10-06 102 B, 101 A · 10-07 · 10-08 (the current profile).
  const multi = scoped(bars, tape, 'rth', 'multiple', { sessions: 4 });
  assert.deepEqual(multi.units.map(u => [u.label, rowsOf(u.result), u.result.poc]), [
    ['2026-10-05', [], null], ['2026-10-06', [[102, 'B', 1], [101, 'A', 1]], 101], ['2026-10-07', [[102, 'A', 1], [101, 'A', 1]], 101], ['2026-10-08', [[103, 'C', 1], [102, 'A', 1]], 102]]);
  assert.deepEqual(multi.units.map(u => u.window.startUs), [RTH.d5, RTH.d6, RTH.d7, RTH.d8]);
  assert.equal(multi.result, multi.units[3].result, 'the values (label, lines, dialog) use the newest');
  assert.deepEqual(tpoDigest(multi.units[0].result).notes, ['info: ' + RTH_NOTE, 'warn: no data loaded for this RTH window: the loaded data starts at 17:10 (trading day 2026-10-06), after it ends — load more history days']);
  // RTH composite of 3 (TD 10-06..10-08): a TPO is a (session, period) pair — 103: C(10-08) = 1 · 102: B(10-06) A(10-07) A(10-08) = 3 ·
  // 101: A(10-06) A(10-07) = 2. POC 102. Value area 70 % of 6 = 4.2: 102 (3), then above 103 (1) < below 101 (2): 101 → 5 → VAL 101, VAH 102.
  const comp = scoped(bars, tape, 'rth', 'composite', { sessions: 3 }), r = comp.result;
  assert.deepEqual(rowsOf(r), [[103, 'C', 1], [102, 'BAA', 3], [101, 'AA', 2]]);
  assert.deepEqual(rowsOf(r), independent(TRADES, 'rth', 'composite', 3));
  assert.equal(r.poc, 102); assert.deepEqual(['val', 'vah', 'inside', 'total'].map(k => tpoValueArea(r, 70)[k]), [101, 102, 5, 6]);
  assert.deepEqual(r.keys.sessions, [{ anchorUs: RTH.d6, label: '2026-10-06' }, { anchorUs: RTH.d7, label: '2026-10-07' }, { anchorUs: RTH.d8, label: '2026-10-08' }]);
  assert.deepEqual(r.rows.get(102).map(k => [Math.floor(k / TPO_KEY_BASE), tpoKeyInfo(r, k).letter, tpoKeyInfo(r, k).startUs, tpoKeyInfo(r, k).session]),
    [[0, 'B', RTH.d6 + 30 * MIN, '2026-10-06'], [1, 'A', RTH.d7, '2026-10-07'], [2, 'A', RTH.d8, '2026-10-08']]);
  assert.deepEqual(tpoDigest(r).notes, [
    'info: composite of 3 RTH windows (2026-10-06 – 2026-10-08): a TPO is one period of one session; letters restart in each session',
    'info: [2026-10-06, 2026-10-07, 2026-10-08] ' + RTH_NOTE,
    'info: [2026-10-08] 1 of 3 period(s) from the first to the last bar have no bar (no trades recorded or loaded there): their letters are skipped, not reused — B 09:00',
    'info: [2026-10-08] the last period (C 09:30) may still be in progress']);
  assert.deepEqual([comp.window.startUs, comp.window.endUs, comp.window.complete], [RTH.d6, RTH.d8 + H6_5, false]);
  // ETH previous (TD 10-07, [10-06 22:00Z, 10-07 22:00Z)): 104 A (the trade exactly at the open) · 102 f · 101 f; 103 at 21:59Z is TD 10-06's.
  const eprev = scoped(bars, tape, 'eth', 'previous');
  assert.deepEqual(rowsOf(eprev.result), [[104, 'A', 1], [102, 'f', 1], [101, 'f', 1]]);
  assert.deepEqual([eprev.window.startUs, eprev.window.endUs, eprev.window.complete], [ETH.d7, ETH.d8, true]);
  assert.deepEqual(rowsOf(eprev.result), independent(TRADES, 'eth', 'previous'));
  // ETH composite of 3: 105 A · 104 A · 103 v(10-06) h(10-08) · 102 g(10-06) f(10-07) f(10-08) · 101 f f · 100 A. POC 102 (3).
  const ecomp = scoped(bars, tape, 'eth', 'composite', { sessions: 3 });
  assert.deepEqual(rowsOf(ecomp.result), [[105, 'A', 1], [104, 'A', 1], [103, 'vh', 2], [102, 'gff', 3], [101, 'ff', 2], [100, 'A', 1]]);
  assert.deepEqual(rowsOf(ecomp.result), independent(TRADES, 'eth', 'composite', 3));
  assert.equal(ecomp.result.poc, 102);
  // TD 10-06's data starts at 17:10, after its 17:00 open: that session's coverage warning is kept, labelled.
  assert.ok(tpoDigest(ecomp.result).notes.includes('warn: [2026-10-06] the loaded data starts inside this session (17:10, after the session open 17:00): earlier periods may be missing'));
  // ETH last 2: each its own profile; the newest is exactly the current one.
  const emulti = scoped(bars, tape, 'eth', 'multiple', { sessions: 2 }), ecur = scoped(bars, tape, 'eth', 'current');
  assert.deepEqual(emulti.units.map(u => u.label), ['2026-10-07', '2026-10-08']);
  assert.deepEqual(tpoDigest(emulti.units[1].result), tpoDigest(ecur.result)); assert.deepEqual(tpoDigest(emulti.units[0].result), tpoDigest(eprev.result));
});

test('custom ranges: clipped to [from, to), split into the RTH windows or sessions they cover; unusable ranges fall back to the current window, stated', () => {
  const tape = tapeOf(TRADES), bars = barsOf({ kind: 'time', seconds: 60 }, tape);
  // RTH 2026-10-07 08:40 – 2026-10-08 09:00 CT: TD 10-07 from 08:40 (13:30Z @101 is before it; 13:45Z @102 counts, period A from the 08:30 open)
  // and TD 10-08 until 09:00 (13:31Z @102 A; 14:31Z @103 is after it) → 102: A(10-07) A(10-08).
  const range = [us('2026-10-07T13:40:00Z'), us('2026-10-08T14:00:00Z')];
  const c = scoped(bars, tape, 'rth', 'custom', { customFrom: '2026-10-07 08:40', customTo: '2026-10-08 09:00' });
  assert.equal(c.scope, 'custom'); assert.deepEqual(rowsOf(c.result), [[102, 'AA', 2]]);
  assert.deepEqual(rowsOf(c.result), independent(TRADES, 'rth', 'custom', 0, range));
  assert.deepEqual([c.window.startUs, c.window.endUs, c.window.complete], range.concat(true));
  assert.deepEqual(tpoDigest(c.result).notes, [
    'info: custom range 2026-10-07 08:40 – 2026-10-08 09:00 (exchange time): 2 RTH window(s); periods from each RTH open; trades outside the range are not counted',
    'info: [2026-10-07, 2026-10-08] ' + RTH_NOTE,
    'info: [2026-10-07] the chosen range starts at 08:40 (10 min after the RTH open 08:30): earlier periods are outside the range']);
  // The split view: one column per period of each session, the later session's first column marked.
  assert.deepEqual(tpoSplit(c.result).map(x => [x.letter, x.session, !!x.sessionStart, x.ticks]), [['A', '2026-10-07', false, [102]], ['A', '2026-10-08', true, [102]]]);
  // ETH 2026-10-06 16:30 – 17:30 CT spans the 17:00 session open: TD 10-06 from 16:30 (21:59Z @103, period v from its open the day before)
  // and TD 10-07 until 17:30 (22:00Z @104, A).
  const e = scoped(bars, tape, 'eth', 'custom', { customFrom: '2026-10-06 16:30', customTo: '2026-10-06 17:30' });
  assert.deepEqual(rowsOf(e.result), [[104, 'A', 1], [103, 'v', 1]]);
  assert.deepEqual(rowsOf(e.result), independent(TRADES, 'eth', 'custom', 0, [us('2026-10-06T21:30:00Z'), us('2026-10-06T22:30:00Z')]));
  assert.ok(tpoDigest(e.result).notes.includes('info: [2026-10-06] the chosen range starts at 16:30 (23 h 30 min after the session open 17:00): earlier periods are outside the range — the profile starts at period v 16:30'));
  // One window: that window's profile, with the range stated.
  const one = scoped(bars, tape, 'rth', 'custom', { customFrom: '2026-10-06 08:30', customTo: '2026-10-06 09:00' });
  assert.deepEqual(rowsOf(one.result), [[101, 'A', 1]]); assert.equal(one.result.keys, undefined);
  // Unusable: malformed, missing, reversed, or no RTH window inside — the current window is shown (scope current), with the reason first.
  const curRows = rowsOf(scoped(bars, tape, 'rth', 'current').result);
  for (const [from, to, why] of [['2026-10-07 8:40', '2026-10-08 09:00', '"2026-10-07 8:40" is not in the form YYYY-MM-DD HH:MM (or HH:MM:SS)'], ['', '2026-10-08 09:00', 'a custom range needs a start and an end (YYYY-MM-DD HH:MM, exchange time)'],
    ['2026-10-08 09:00', '2026-10-08 09:00', 'the custom range must end after it starts']]) {
    const x = scoped(bars, tape, 'rth', 'custom', { customFrom: from, customTo: to });
    assert.equal(x.scope, 'current'); assert.deepEqual(rowsOf(x.result), curRows);
    assert.equal(tpoDigest(x.result).notes[0], 'warn: custom TPO range not used — ' + why + ': the current RTH window is shown');
  }
  const none = scoped(bars, tape, 'rth', 'custom', { customFrom: '2026-10-06 16:00', customTo: '2026-10-06 17:00' });
  assert.equal(none.scope, 'current');
  assert.equal(tpoDigest(none.result).notes[0], 'warn: custom range 2026-10-06 16:00 – 2026-10-06 17:00 (exchange time): 0 RTH window(s); periods from each RTH open; trades outside the range are not counted — no RTH window falls inside it: the current one is shown');
  // DST: a clock time that occurs twice (2026-11-01 01:30 CT) uses the first occurrence, stated; one that does not exist (2026-03-08 02:30 CT) is refused.
  const twice = scoped(bars, tape, 'eth', 'custom', { customFrom: '2026-11-01 01:30', customTo: '2026-11-01 03:00' });
  assert.equal(twice.scope, 'custom');
  assert.deepEqual(tpoDigest(twice.result).notes, ['info: custom range 2026-11-01 01:30 – 2026-11-01 03:00 (exchange time; 2026-11-01 01:30 occurs twice in America/Chicago (the clocks go back); the first occurrence is used): 1 session(s); periods from each session open; trades outside the range are not counted',
    'info: no bar in this session (no trades recorded or loaded there; the desk has no holiday calendar)']);
  const skip = scoped(bars, tape, 'eth', 'custom', { customFrom: '2026-03-08 02:30', customTo: '2026-03-08 04:00' });
  assert.equal(skip.scope, 'current'); assert.equal(tpoDigest(skip.result).notes[0], 'warn: custom TPO range not used — 2026-03-08 02:30 does not exist in America/Chicago (the clocks skip that hour): the current session is shown');
  // A long range: only the newest TPO_MAX_PIECES sessions, stated; sessions before the loaded data reported, never filled.
  const long = scoped(bars, tape, 'eth', 'custom', { customFrom: '2026-08-01 00:00', customTo: '2026-10-08 17:00' });
  assert.equal(long.result.keys.sessions.length, TPO_MAX_PIECES);
  const ln = tpoDigest(long.result).notes;
  assert.match(ln[0], /: 30 session\(s\); periods from each session open; trades outside the range are not counted — only the newest 30 are used$/);
  assert.ok(ln.some(n => /^warn: \[2026-0[89]-\d\d(, 2026-\d\d-\d\d)*\] no data loaded for this session: the loaded data starts at 17:10 \(trading day 2026-10-06\), after it ends — load more history days$/.test(n)), ln.join('\n'));
  assert.deepEqual(rowsOf(long.result), [[105, 'A', 1], [104, 'A', 1], [103, 'vh', 2], [102, 'gff', 3], [101, 'ff', 2], [100, 'A', 1]]);
});

test('weekends: the window before Monday\'s is Friday\'s (ETH and RTH)', () => {
  // Fri 2026-10-09 14:00Z @100 (TD 10-09); Mon 2026-10-12 14:00Z @101 (TD 10-12, session opened Sun 10-11 22:00Z).
  const trades = [['2026-10-09T14:00:00Z', 100], ['2026-10-12T14:00:00Z', 101]], tape = tapeOf(trades), bars = barsOf({ kind: 'time', seconds: 60 }, tape, us('2026-10-08T22:00:00Z'));
  for (const session of ['eth', 'rth']) {
    const p = scoped(bars, tape, session, 'previous');
    assert.deepEqual([p.units[0].label, rowsOf(p.result).map(x => x[0])], ['2026-10-09', [100]], session);
    assert.deepEqual(rowsOf(p.result), independent(trades, session, 'previous'), session);
  }
  assert.deepEqual(scoped(bars, tape, 'eth', 'previous').window.startUs, us('2026-10-08T22:00:00Z'));
  assert.deepEqual(scoped(bars, tape, 'eth', 'previous').window.endUs, us('2026-10-11T22:00:00Z'));
  assert.deepEqual(scoped(bars, tape, 'rth', 'previous').window.startUs, us('2026-10-09T13:30:00Z'));
});

test('every view of a composite holds the same TPOs: split columns per session, combined rows, POC and value area; every bar type agrees', () => {
  const tape = tapeOf(TRADES);
  const want = {};
  for (const spec of [{ kind: 'time', seconds: 60 }, { kind: 'time', seconds: 300 }, { kind: 'time', seconds: 3600 }, { kind: 'tick', count: 2 }, { kind: 'volume', size: 3 }]) {
    const bars = barsOf(spec, tape);
    for (const session of ['rth', 'eth']) for (const [scope, extra] of [['composite', { sessions: 3 }], ['custom', { customFrom: '2026-10-06 08:00', customTo: '2026-10-08 09:00' }]]) {
      const x = scoped(bars, tape, session, scope, { ...extra, barSeconds: spec.kind === 'time' ? spec.seconds : null }), r = x.result;
      // Split and combined: the same (session, period) TPOs at every price.
      const fromSplit = new Map(); for (const c of tpoSplit(r)) for (const t of c.ticks) (fromSplit.get(t) || fromSplit.set(t, []).get(t)).push(c.k);
      assert.deepEqual([...fromSplit].sort((a, b) => a[0] - b[0]), [...r.rows].sort((a, b) => a[0] - b[0]), session + ' ' + scope);
      // A later session's first column starts a new session; letters restart there.
      const cols = tpoSplit(r), starts = cols.filter(c => c.sessionStart);
      assert.deepEqual(starts.map(c => c.session), [...new Set(cols.map(c => c.session))].slice(1));
      // The POC is the price with the most TPOs (tie: nearest the middle, then lower), the value area from those counts.
      const max = Math.max(...[...r.rows.values()].map(k => k.length)); assert.equal(r.rows.get(r.poc).length, max);
      const va = tpoValueArea(r, 70); assert.equal(va.total, [...r.rows.values()].reduce((s, k) => s + k.length, 0));
      const key = session + scope, digest = { rows: rowsOf(r), poc: r.poc, va: [va.val, va.vah, va.inside] };
      // Every bar type gives the same profile (bars spanning a period or boundary split by their trades' times).
      if (want[key]) assert.deepEqual(digest, want[key], JSON.stringify(spec) + ' ' + key); else want[key] = digest;
      if (scope === 'composite') assert.deepEqual(digest.rows, independent(TRADES, session, 'composite', 3));
      else assert.deepEqual(digest.rows, independent(TRADES, session, 'custom', 0, [us('2026-10-06T13:00:00Z'), us('2026-10-08T14:00:00Z')]));
    }
  }
});

test('history: unknown price detail stays unknown in its session and is reported in the composite; a bar crossing a session boundary is left out and reported', () => {
  const row = (iso, price, fp = [[price, 0, 1, 0]]) => ['BAR', 1, 'CME:ESZ6', 'minute', us(iso), us(iso) + MIN, price, price, price, price, 1, 1, 0, 1, null, null, '', fp];
  // TD 10-07 RTH: 13:40Z @25 with its profile, 13:50Z @25.25 without one (volume, no price detail); TD 10-08 RTH: 13:35Z @25.50.
  const H = [row('2026-10-07T13:40:00Z', 25), row('2026-10-07T13:50:00Z', 25.25, []), row('2026-10-08T13:35:00Z', 25.5)];
  const r = scoped(historyBars(H, 0.25, 60, S0), null, 'rth', 'composite', { sessions: 2 }).result;
  assert.deepEqual(rowsOf(r), [[102, 'A', 1], [100, 'A', 1]]);
  assert.ok(tpoDigest(r).notes.some(n => n.startsWith('warn: [2026-10-07] 1 bar(s) had traded volume without price detail')), tpoDigest(r).notes.join('\n'));
  // 60-minute history bars: TD 10-07's 13:00Z–14:00Z bucket spans its RTH open → left out and reported in that session; TD 10-08's too.
  const h60 = scoped(historyBars(H, 0.25, 3600, S0), null, 'rth', 'composite', { sessions: 2, barSeconds: 3600 }).result;
  assert.deepEqual(rowsOf(h60), []);
  assert.equal(tpoDigest(h60).notes.filter(n => /^warn: \[2026-10-07, 2026-10-08\] 1 bar\(s\) span two periods \(or the RTH open or close\) and are left out/.test(n)).length, 1, tpoDigest(h60).notes.join('\n'));
});

test('no future data: at every trade every scope uses only trades up to it, built live or from scratch', () => {
  // One trade every 37 minutes 13 seconds over three trading days.
  const all = []; for (let t = us('2026-10-05T22:05:00Z'); t <= us('2026-10-08T21:00:00Z'); t += 37 * MIN + 13e6) all.push([t, 1000 + Math.round(9 * Math.sin(t / 4e9))]);
  const tape = new Tape(4), live = new BarBuilder({ kind: 'time', seconds: 300 }, S0), memo = new WeakMap();
  const scopes = [['previous', {}], ['multiple', { sessions: 3 }], ['composite', { sessions: 3 }], ['custom', { customFrom: '2026-10-06 12:00', customTo: '2026-10-07 12:00' }]];
  let compared = 0;
  for (let i = 0; i < all.length; i++) {
    tape.push(all[i][0], all[i][1], 1, 1, 0); live.update(tape);
    const upto = all.slice(0, i + 1), fresh = tapeOf(upto), freshBars = barsOf({ kind: 'time', seconds: 300 }, fresh);
    for (const session of ['rth', 'eth']) for (const [scope, extra] of scopes) {
      const a = scoped(live.bars, tape, session, scope, { ...extra, barSeconds: 300, memo }), b = scoped(freshBars, fresh, session, scope, { ...extra, barSeconds: 300 });
      const dig = x => [x.scope, x.window, x.units.map(u => [u.label, u.window, tpoDigest(u.result), tpoSplitDigest(tpoSplit(u.result))]), tpoDigest(x.result)];
      assert.deepEqual(dig(a), dig(b), session + ' ' + scope + ' at trade ' + i);
      for (const u of a.units) assert.ok(u.result.periods.every(p => p.startUs <= all[i][0]), 'no period after the clock');
      if (scope === 'composite' || scope === 'previous') assert.deepEqual(rowsOf(a.result), independent(upto, session, scope, 3), session + ' ' + scope + ' independent at trade ' + i);
      if (scope === 'custom' && a.scope === 'custom') assert.deepEqual(rowsOf(a.result), independent(upto, session, 'custom', 0, [us('2026-10-06T17:00:00Z'), us('2026-10-07T17:00:00Z')]));
      compared++;
    }
  }
  assert.ok(compared > 800, 'compared ' + compared);
});

test('saved scope settings: current by default, older charts get it silently, anything malformed is reported', () => {
  const d = defaultTpoSettings();
  assert.deepEqual([d.scope, d.sessions, d.customFrom, d.customTo], ['current', 3, '', '']);
  assert.deepEqual(readTpoSettings({ periodMinutes: 15, session: 'rth' }), { settings: { ...d, periodMinutes: 15, session: 'rth' }, problems: [] });
  assert.deepEqual(readTpoSettings({ scope: 'composite', sessions: 5, customFrom: ' 2026-10-07 08:40 ', customTo: '2026-10-08 09:00' }).settings, { ...d, scope: 'composite', sessions: 5, customFrom: '2026-10-07 08:40', customTo: '2026-10-08 09:00' });
  const bad = readTpoSettings({ scope: 'week', sessions: 21, customFrom: 'yesterday', customTo: '2026-02-30 10:00' });
  assert.deepEqual([bad.settings.scope, bad.settings.sessions, bad.settings.customFrom, bad.settings.customTo], ['current', 3, '', '']);
  assert.deepEqual(bad.problems, ['unknown TPO profile scope "week": current session used', 'TPO sessions must be a whole number 2–20: 3 used',
    'TPO custom range start "yesterday" is not a date and time (YYYY-MM-DD HH:MM): cleared', 'TPO custom range end "2026-02-30 10:00" is not a date and time (YYYY-MM-DD HH:MM): cleared']);
  assert.deepEqual(readTpoSettings({ sessions: 1 }).problems, ['TPO sessions must be a whole number 2–20: 3 used']);
  assert.deepEqual(readTpoSettings({ sessions: 2.5 }).settings.sessions, 3);
  // The dialog offers every scope and saves them through the same reader (problems shown).
  const panel = readFileSync(new URL('../src/desk/panels/chart-panel.ts', import.meta.url), 'utf8');
  for (const k of ["key: 'scope'", "['previous', ", "['multiple', ", "['composite', ", "['custom', ", "key: 'sessions'", "key: 'customFrom'", "key: 'customTo'", 'scope: v.scope', 'customFrom: v.customFrom', 'for (const p of read.problems) toast(p']) assert.ok(panel.includes(k), k);
});

test('the chart column: last N side by side, composite and custom drawn, labelled and hovered; values from the scope; saved with the chart', async () => {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const tape = tapeOf(TRADES), store = new MarketStore('sim|CME:ESZ6');
  Object.assign(store, { inst: { key: 'CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, sessionStart: S0, tape, ready: true, version: 1 });
  const root = doc.createElement('div'); root.clientWidth = 900; root.clientHeight = 500; doc.body.append(root);
  const saved = [], c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], autoScale: false, scaleView: { top: 110, tickPx: 12 }, profiles: [{ column: 'tpo', width: 240 }], tpo: { ...defaultTpoSettings(), session: 'rth', scope: 'multiple', sessions: 3 } }, { requestHistory: async () => [], onConfig: x => saved.push(x) });
  const texts = [], base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (s, x, y) => texts.push([String(s), x, y]) : k === 'measureText' ? () => ({ width: 7 }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  c.setStore(store); c.frame();
  try {
    const want = scoped(c.bars, tape, 'rth', 'multiple', { sessions: 3, clock: u => c.timeLabel(u, 60) });
    const m = JSON.parse(c.canvas.dataset.tpo);
    assert.equal(m.scope, 'multiple'); assert.equal(m.units.length, 3);
    assert.deepEqual(m.units.map(u => [u.label, u.rows, u.poc]), want.units.map(u => [u.label, rowsOf(u.result), u.result.poc]));
    assert.deepEqual(m.units.map(u => [u.va.val, u.va.vah]), [[101, 102], [101, 102], [102, 103]]);
    assert.deepEqual(m.rows, rowsOf(want.units[2].result), 'the top-level values are the newest session\'s');
    // Three slices, oldest at the left, each with its trading date; the label counts every slice's notes.
    const col = c.layout.profiles[0], g = c.tpoGeom.units;
    assert.equal(g.length, 3); assert.ok(g[0].x === col.x && g[1].x > g[0].x + g[0].w && g[2].x + g[2].w === col.x + col.w);
    for (const d of ['10-06', '10-07', '10-08']) assert.ok(texts.some(([s]) => s === d), d);
    assert.ok(texts.some(([s]) => s === 'TPO 30m RTH · last 3 · VA 70% ⓘ5'), texts.map(x => x[0]).join(' | '));
    assert.equal(c.tpoNotesNow()[0].text, '[2026-10-06] ' + RTH_NOTE);
    // Hover in the oldest slice names its session, its own POC and value area.
    c.hover = { x: g[0].x + g[0].w - 10, y: c.y(101) }; c.renderOverlay();
    assert.equal(c.tooltip.innerHTML, '[2026-10-06] <b>25.25</b> · 1 period(s) · POC · VAL<br>A 08:30');
    // Composite: one profile from the three sessions; hover names each TPO's session.
    texts.length = 0; c.setConfig({ tpo: { ...c.config.tpo, scope: 'composite' } }); c.frame();
    assert.deepEqual([saved.at(-1).tpo.scope, saved.at(-1).tpo.sessions], ['composite', 3]);
    const k = JSON.parse(c.canvas.dataset.tpo);
    assert.deepEqual([k.scope, k.rows, k.poc, k.va.val, k.va.vah, k.units.length], ['composite', [[103, 'C', 1], [102, 'BAA', 3], [101, 'AA', 2]], 102, 101, 102, 1]);
    assert.ok(texts.some(([s]) => s === 'TPO 30m RTH · composite 3 · VA 70% ⓘ4'), texts.map(x => x[0]).join(' | '));
    c.hover = { x: col.x + col.w - 10, y: c.y(102) }; c.renderOverlay();
    assert.equal(c.tooltip.innerHTML, '<b>25.50</b> · 3 period(s) in 3 session(s) · POC · VAH<br>10-06 B 09:00, 10-07 A 08:30, 10-08 A 08:30');
    // Split composite: columns per session; the hover names the session's period.
    c.setConfig({ tpo: { ...c.config.tpo, layout: 'split' } }); c.frame();
    const s = c.tpoGeom.split, ks = JSON.parse(c.canvas.dataset.tpo).split;
    assert.deepEqual(ks.digest.map(x => [x[1], x[4]]), [['A', 1], ['B', 1], ['A', 2], ['A', 1], ['B', 'empty'], ['C', 1]]);
    c.hover = { x: s.x0 + s.cell * 2 + 1, y: c.y(102) }; c.renderOverlay();
    assert.match(c.tooltip.innerHTML, /^<b>10-07 A 08:30–09:00<\/b> · 2 price\(s\) 25\.25–25\.50<br>25\.50: counted in this period · POC$/);
    // Custom, unusable (reversed): the current window is drawn and said so.
    c.setConfig({ tpo: { ...c.config.tpo, layout: 'combined', scope: 'custom', customFrom: '2026-10-08 09:00', customTo: '2026-10-08 08:00' } }); c.frame();
    const u = JSON.parse(c.canvas.dataset.tpo);
    assert.equal(u.scope, 'current'); assert.deepEqual(u.rows, [[103, 'C', 1], [102, 'A', 1]]);
    assert.equal(u.notes[0], 'warn: custom TPO range not used — the custom range must end after it starts: the current RTH window is shown');
    // Custom, usable: composite of the two RTH windows it covers.
    c.setConfig({ tpo: { ...c.config.tpo, customFrom: '2026-10-07 08:40', customTo: '2026-10-08 09:00' } }); c.frame();
    const v = JSON.parse(c.canvas.dataset.tpo);
    assert.deepEqual([v.scope, v.rows, v.window.startUs, v.window.endUs], ['custom', [[102, 'AA', 2]], us('2026-10-07T13:40:00Z'), us('2026-10-08T14:00:00Z')]);
    assert.deepEqual([saved.at(-1).tpo.customFrom, saved.at(-1).tpo.customTo], ['2026-10-07 08:40', '2026-10-08 09:00']);
    // Back to the current session: exactly the session filter's column.
    c.setConfig({ tpo: { ...c.config.tpo, scope: 'current' } }); c.frame();
    const cur = JSON.parse(c.canvas.dataset.tpo);
    assert.deepEqual([cur.scope, cur.rows, cur.units.length], ['current', [[103, 'C', 1], [102, 'A', 1]], 1]);
  } finally { c.dispose(); }
});

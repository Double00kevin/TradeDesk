// Final-acceptance platform suite, batch B4 (acceptance/platform2): the harness's own expected-side rules for F14.05,
// F15.01 pacing, F14.13 as-of, and the Prep / Review panels, checked against values worked by hand from the documents
// (docs/OPTIONS.md §9 / §13, docs/SCANNER.md#prep, docs/DEFINITIONS.md#acceptance-platform2) — none comes from desk code.
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, rm } from 'node:fs/promises';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expectedMoveOf, judgePacing, asOfList, captureAt, storedCaptures, readCapture, sessionLevels, firstTouchesOf, toolRuntimes, printExpected, PLATFORM } from '../scripts/acceptance/checks/platform.mjs';
import { ROWS, CHECKS } from '../scripts/acceptance/matrix.mjs';

test('F14.05 expected move = docs/OPTIONS.md §13 (h = 1/252 and 30/390/252), hand example', () => {
  // S 100, IV 0.20: daily 100 × 0.2 × √(1/252) = 20 / 15.874508 = 1.259882; 30 min 20 × √(30/98280) = 20 × 0.0174714 = 0.349428.
  const e = expectedMoveOf(100, 0.2);
  assert.equal(e.daily.toFixed(6), '1.259882');
  assert.equal(e.m30.toFixed(6), '0.349428');
  assert.equal(expectedMoveOf(600, 0.2).daily.toFixed(4), '7.5593'); // 120 / 15.874508
  // Not the old harness formula √(1/365): 100 × 0.2 × √(1/365) = 1.046848.
  assert.notEqual(e.daily.toFixed(6), (20 * Math.sqrt(1 / 365)).toFixed(6));
  const row = ROWS.find(r => r[0] === 'F14.05');
  assert.match(row[4], /√\(1\/252\)/); assert.match(row[4], /√\(30\/390\/252\)/); assert.doesNotMatch(row[4], /365|17520/);
});

test('F14.05 --print-expected platform prints the 1/252 formula and the hand values', async () => {
  const lines = [], log = console.log; console.log = s => lines.push(String(s));
  try { await printExpected({}); } finally { console.log = log; }
  const text = lines.join('\n');
  assert.match(text, /√\(1\/252\)/); assert.match(text, /S 100, IV 0\.20 → daily ±1\.259882, 30 min ±0\.349428/);
  assert.doesNotMatch(text, /1\/365|17520/);
});

test('P1 pacing rule: steady 10× passes; slow, stalled, jumping or undrawn play fails', () => {
  const run = (f, n = 241) => Array.from({ length: n }, (_, i) => f(i));
  const steady = run(i => ({ w: i * 250, clock: 1e12 + i * 2.5e6, store: 1e12 + i * 2.5e6, playing: true, len: 100 + i, ver: 10 + i, drawn: 9 + i }));
  const ok = judgePacing(steady);
  assert.equal(ok.ok, true); assert.equal(ok.rate, 10); assert.ok(ok.windows >= 200); assert.equal(ok.longestStoreStallMs, 250);
  // 8× overall: rate below 9.0.
  assert.equal(judgePacing(run(i => ({ ...steady[i], clock: 1e12 + i * 2e6, store: 1e12 + i * 2e6 }))).ok, false);
  // The store clock holds for 1.5 s (6 samples) mid-play: stall > 1 s.
  const stalled = steady.map((x, i) => i >= 100 && i < 106 ? { ...x, store: steady[100].store } : x);
  const s = judgePacing(stalled); assert.equal(s.ok, false); assert.equal(s.longestStoreStallMs, 1500);
  // A 4-s freeze then a catch-up jump: the window with the freeze advances < 25 replay s.
  const jump = steady.map((x, i) => i >= 40 && i < 56 ? { ...x, clock: steady[40].clock } : x);
  assert.equal(judgePacing(jump).ok, false);
  // The tape grows but the chart never draws a newer version.
  assert.equal(judgePacing(steady.map(x => ({ ...x, drawn: 5 }))).ok, false);
  assert.equal(judgePacing(steady.slice(0, 2)).ok, false);
});

test('P4 as-of rules (docs/OPTIONS.md §9): latest capture at or before t, list of the day and the previous stored day', () => {
  const ms = s => Date.parse(s);
  const byDate = { '2026-10-08': [ms('2026-10-08T14:00:00Z'), ms('2026-10-08T15:00:00Z')], '2026-10-09': [ms('2026-10-09T14:00:00Z')], '2026-10-12': [ms('2026-10-12T13:40:00Z'), ms('2026-10-12T13:55:00Z'), ms('2026-10-12T14:10:00Z')] };
  assert.equal(captureAt(byDate, ms('2026-10-12T14:09:59Z')), ms('2026-10-12T13:55:00Z')); // never the later 14:10
  assert.equal(captureAt(byDate, ms('2026-10-12T13:39:59Z')), ms('2026-10-09T14:00:00Z')); // an earlier stored date
  assert.equal(captureAt(byDate, ms('2026-10-08T13:59:59Z')), null);
  // New York date of 2026-10-12T14:00Z is 2026-10-12; previous stored date 2026-10-09 (2026-10-08 not listed).
  assert.deepEqual(asOfList(byDate, ms('2026-10-12T14:00:00Z')), [ms('2026-10-12T13:55:00Z'), ms('2026-10-12T13:40:00Z'), ms('2026-10-09T14:00:00Z')]);
  // 2026-10-13T02:00Z is still 2026-10-12 in New York (EDT, UTC−4).
  assert.equal(asOfList(byDate, ms('2026-10-13T02:00:00Z')).length, 4);
});

test('P4 capture files read by the harness itself (packed v1 rows, New York date folders)', async () => {
  const root = await mkdtemp(join(tmpdir(), 'td-asof-'));
  try {
    const t = Date.parse('2026-10-13T01:30:00Z'); // 21:30 EDT on 2026-10-12 → folder 2026-10-12
    const packed = { v: 1, source: 'schwab', underlying: 'QQQ', spot: 601.25, capturedAt: t, fields: ['symbol', 'strike', 'putCall'], rows: [['QQQ C600', 600, 'CALL'], ['QQQ P600', 600, 'PUT']] };
    await mkdir(join(root, 'QQQ', '2026-10-12'), { recursive: true });
    await writeFile(join(root, 'QQQ', '2026-10-12', t + '.json.gz'), gzipSync(JSON.stringify(packed)));
    await writeFile(join(root, 'QQQ', '2026-10-12', 'ratios.jsonl'), JSON.stringify({ capturedAt: t, root: 'NQ', ratio: 41.2, basis: 'test' }) + '\n');
    assert.deepEqual(await storedCaptures(root, 'QQQ'), { '2026-10-12': [t] });
    assert.deepEqual(await storedCaptures(root, 'SPY'), {});
    const f = await readCapture(root, 'QQQ', t);
    assert.equal(f.spot, 601.25); assert.deepEqual(f.rows, packed.rows);
    await writeFile(join(root, 'QQQ', '2026-10-12', (t + 1) + '.json.gz'), gzipSync(JSON.stringify({ v: 2 })));
    await assert.rejects(readCapture(root, 'QQQ', t + 1), /packed format v1/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('P5 prep levels = docs/SCANNER.md#prep worked example (ticks), coverage and first touches', () => {
  const tick = 0.25, open = Date.parse('2026-10-11T22:00:00Z') * 1000, next = open + 23 * 3600e6;
  // Session 1: 5 @ 5000, 3 @ 5002, 4 @ 5001, 2 @ 4999 (ticks), first trade 3 min after the open; then a session-2 trade.
  const at = (min, k, size) => ({ t: open + min * 60e6, price: k * tick, size, side: 1 });
  const rows = [at(3, 5000, 5), at(4, 5002, 3), at(5, 5001, 4), at(6, 4999, 2), { t: next + 60e6, price: 5003 * tick, size: 1, side: 1 }];
  const L = sessionLevels(rows, tick, open, next);
  assert.deepEqual({ open: L.open, high: L.high, low: L.low, close: L.close, volume: L.volume, trades: L.trades }, { open: 5000, high: 5002, low: 4999, close: 4999, volume: 14, trades: 4 });
  assert.deepEqual([L.poc, L.vah, L.val], [5000, 5002, 5000]); // 70 % of 14 = 9.8: up pair 5001+5002 = 7 vs down 2 → VAH 5002; 12 ≥ 9.8
  assert.equal(L.partialMin, 3);
  assert.equal(sessionLevels([{ ...rows[0], t: open + 30e6 }], tick, open, next).partialMin, 0); // within 60 s: from the open
  assert.equal(sessionLevels(rows, tick, next + 3600e6, next + 7200e6), null);
  const touch = firstTouchesOf(rows, tick, open, next, [5001, 5003, 4990]);
  assert.equal(touch.get(5001), open + 5 * 60e6); assert.equal(touch.get(5003), null); assert.equal(touch.get(4990), null);
});

test('tool store candidates: --tool-runtime alone when given; else the desk runtime and <repo>/runtime', async () => {
  assert.deepEqual(await toolRuntimes({ toolRuntime: '/x/runtime', deskRuntime: '/y' }), ['/x/runtime']);
  const c = await toolRuntimes({ toolRuntime: null, deskRuntime: '/tmp/td-desk-rt' });
  assert.equal(c[0], resolve('/tmp/td-desk-rt')); assert.ok(c.includes(resolve(fileURLToPath(new URL('..', import.meta.url)), 'runtime')));
});

test('matrix: the batch B4 checks are platform checks on their rows', () => {
  const want = { 'PL-REPLAY-PACING': 'F15.01', 'PL-POPOUT-SIZE': 'F19.01', 'PL-RESTART': 'F19.01', 'PL-ASOF': 'F14.13', 'PL-PREP': 'Manual prep and session review', 'PL-REVIEW': 'Manual prep and session review' };
  for (const [id, row] of Object.entries(want)) {
    assert.equal(CHECKS[id]?.script, 'platform', id); assert.ok(PLATFORM[id], id);
    assert.ok(ROWS.find(r => r[0] === row)[3].includes(id), row + ' lists ' + id);
  }
});

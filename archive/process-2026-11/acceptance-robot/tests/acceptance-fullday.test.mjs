// Acceptance harness on a full, busy recorded day (October 24, 2026; docs/handoff/2026-10-24-fix-harness-fullday-stack.md).
// The desk's 2026-10-23 replay (twelve instruments, the whole MBO day with the earlier session) crashed three chart-check
// groups with "RangeError: Maximum call stack size exceeded": Math.max(...rows) / Math.min(...rows) over millions of prints.
// These tests run the expected-side functions of those groups on ≥ 5,000,000 synthetic rows (no desk code) and keep the
// harness free of call spreads over data-sized arrays.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { maxOf, minOf, pushAll } from '../scripts/acceptance/lib/arrays.mjs';
import { sessionLevelsOf, nakedPoc, clearSpan } from '../scripts/acceptance/lib/expect-charts2.mjs';
import { cot, firstTouch, paceAt } from '../scripts/acceptance/lib/expect-charts.mjs';
import { timeBars, volumeProfile, valueArea, toTick } from '../scripts/acceptance/lib/expect.mjs';
import { profileLevels } from '../scripts/acceptance/lib/expect-studies.mjs';
import { tapeFrom } from '../scripts/acceptance/lib/recording.mjs';
import { mergeHist, mergeHistList, histogram, histCount, judgeStalls } from '../scripts/acceptance/lib/budgets.mjs';

const N = 5_000_000, TICK = 0.25, T0 = 1_761_253_200_000_000; // 2026-10-23 21:00 UTC-ish base (µs)
/** N prints, one every 10 ms, a deterministic walk in ticks around 7,600 with known extremes planted. */
function bigTape(n = N, { base = 30400, t0 = T0, hiAt = Math.floor(n * 0.37), loAt = Math.floor(n * 0.81) } = {}) {
  const rows = new Array(n); let k = base;
  for (let i = 0; i < n; i++) {
    k += ((i * 2654435761) >>> 0) % 3 - 1; if (k > base + 400) k = base + 400; if (k < base - 400) k = base - 400;
    const tick = i === hiAt ? base + 1000 : i === loAt ? base - 1000 : k;
    const t = t0 + i * 10_000; rows[i] = { t, srcT: t, price: tick * TICK, size: 1 + (i % 7), side: i % 3 === 0 ? -1 : 1 };
  }
  return rows;
}

test('the defect: spreading 5 M values into Math.max throws; maxOf / minOf / pushAll do not and agree with a plain loop', () => {
  const xs = new Float64Array(N); for (let i = 0; i < N; i++) xs[i] = Math.sin(i) * 1e4;
  assert.throws(() => Math.max(...xs), RangeError); // what the harness did (charts.mjs:408, :634, expect-charts2.mjs:86)
  let hi = -Infinity, lo = Infinity; for (const x of xs) { if (x > hi) hi = x; if (x < lo) lo = x; }
  assert.equal(maxOf(xs), hi); assert.equal(minOf(xs), lo);
  const objs = Array.from({ length: N }, (_, i) => ({ v: i % 1000 === 0 ? -i : i }));
  assert.equal(maxOf(objs, o => o.v), N - 1); assert.equal(minOf(objs, o => o.v), -(N - 1000));
  const dst = [1, 2]; pushAll(dst, objs); assert.equal(dst.length, N + 2); assert.equal(dst[2], objs[0]); assert.equal(dst.at(-1), objs.at(-1));
  // Math.max / Math.min semantics on small inputs: empty, NaN, values taken as numbers.
  for (const a of [[], [3], [1, 5, 2], [-1, -7], [2, NaN, 1], [undefined, 1], ['4', 2], [null, -3]]) {
    assert.ok(Object.is(maxOf(a), Math.max(...a)), 'max ' + JSON.stringify(a)); assert.ok(Object.is(minOf(a), Math.min(...a)), 'min ' + JSON.stringify(a));
  }
});

test('STUDY-SESSIONLEVELS / PROF-NAKED / PROF-COMPOSITE2 expected side on two sessions of 5 M prints each (the twoSessionChecks crash)', () => {
  const prev = bigTape(N), cur = bigTape(N, { base: 30500, t0: T0 + N * 10_000 + 3600e6, hiAt: 10, loAt: N - 5 });
  const lv = sessionLevelsOf(prev, cur, TICK);
  assert.deepEqual(lv, { PDH: 31400, PDL: 29400, PDC: toTick(prev.at(-1).price, TICK), Open: toTick(cur[0].price, TICK), SH: 31500, SL: 29500 });
  const n = nakedPoc(prev, cur, TICK); assert.ok(Number.isInteger(n.poc) && n.poc >= 29400 && n.poc <= 31400);
  const va = valueArea(volumeProfile(prev, TICK), 70);
  assert.ok(va.val <= va.poc && va.poc <= va.vah && va.total === prev.reduce((a, r) => a + r.size, 0));
  assert.equal(timeBars(prev, 300, { tickSize: TICK }).length, Math.ceil(N * 10_000 / 300e6));
});

test('DRAW-RR, STUDY-OWN and close-of-trade expected side on 5 M prints (the rewardRiskCheck / ownStudies crashes)', () => {
  const rows = bigTape(N), ticks = rows.map(r => toTick(r.price, TICK));
  assert.equal(maxOf(ticks), 31400); assert.equal(minOf(ticks), 29400);
  const e = rows[1000], hit = firstTouch(rows, TICK, e.t, { target: 31400, stop: 29400, long: true });
  assert.equal(hit.first, 'target'); assert.equal(hit.t, rows[Math.floor(N * 0.37)].t);
  const or = rows.filter(r => r.t < T0 + 30 * 60e6); assert.equal(maxOf(or, r => r.price), maxOf(or.map(r => r.price)));
  const p = paceAt(rows, rows.at(-1).t, 10); assert.ok(p.r > 0);
  const c = cot(rows); assert.ok(Number.isFinite(c.cotHigh) && Number.isFinite(c.cotLow));
});

test('profile levels over 1 M price levels, the back-fill merge of one 5 M-row group, histograms and stalls: no call spread', () => {
  const m = new Map(); for (let k = 0; k < 1_000_000; k++) m.set(k, 1 + (k === 777_777 ? 50 : k % 5));
  assert.equal(profileLevels(m).poc, 777_777);
  // One history window whose rows share time, price and side, none held by the tape: inserted whole (recording.mjs add.push).
  const H = T0, recs = [[H, 'HTO', 'CME:ESZ6', 'subscribe', 0, 9]];
  const histRow = [H + 1, 'T', 'CME:ESZ6', 'H', H - 5e6, 7600, 1, 'B', 'A', 'P', '', H + 1, 0, 0, 9]; // one array, 5 M references (memory)
  for (let i = 0; i < N; i++) recs.push(histRow);
  recs.push([H + 2, 'HTE', 9, 'CME:ESZ6', 0]);
  assert.equal(tapeFrom(recs).rows.length, N);
  const hs = Array.from({ length: 200_000 }, (_, i) => histogram([i % 50]));
  assert.equal(histCount(mergeHistList(hs)), 200_000); assert.deepEqual(mergeHist(hs[0], hs[1]), mergeHistList([hs[0], hs[1]]));
  const stalls = new Array(N).fill(5); stalls[N - 3] = 1500; assert.equal(judgeStalls(stalls).maxMs, 1500);
});

test('LOOK-FP-FORMAT probe height: clear of the row number, the POC outline, marks and the last-price line', () => {
  // The desk's 2026-10-23 geometry: 4-tick rows of 8.945 px ticks (35.8 px, 1 px gap), 12 px numbers on the row's middle line.
  const y0 = 100, h = 4 * 8.945 - 1, bottom = y0 + h, ym = y0 + 4 * 8.945 / 2, text = [ym - 9, ym + 9], edges = [[y0 - 1, y0 + 2], [bottom - 2, bottom + 1]];
  const y = clearSpan(y0, bottom, [...edges, text]);
  assert.ok(y != null && (y < text[0] || y > text[1]) && y > y0 + 2 && y < bottom - 2, 'probe at ' + y);
  assert.ok(Math.abs(y - (y0 + 2 + (text[0] - y0 - 2) / 2)) < 1e-9); // the wider stretch (above the number) and its middle
  assert.equal(clearSpan(y0, y0 + 8, [[y0 - 1, y0 + 2], [y0 + 6, y0 + 9], [y0 + 3, y0 + 5]]), null); // a row too thin once its edges and a line are out
  assert.equal(clearSpan(0, 10, []), 5); // nothing drawn over the row: its middle
  const withLine = clearSpan(0, 20, [[8, 12]]); assert.ok(withLine < 8 || withLine > 12);
});

// Calls that spread an array into their arguments (TypeScript's parser: a spread argument of a call or `new`, and `.apply`),
// left in scripts/acceptance: each is bounded by something other than the data (fixed lists, UI paths and labels, the bars on
// screen, the hours of a day, error lists, a 32 KiB chunk, tuples). A new one over prints / rows / signals fails here: use
// lib/arrays.mjs (maxOf, minOf, pushAll) instead. Entries: [file, callee, spread argument text].
const BOUNDED = [
  ['checks/charts.mjs', 'm.move', '...a'], ['checks/charts.mjs', 'm.move', '...b'], ['checks/charts.mjs', 'm.move', '...c'], ['checks/charts.mjs', 'S.ui.chart', '...path'],
  ['checks/charts2.mjs', 'Math.max', '...[0, 1, 2]'], ['checks/charts2.mjs', 'S.ui.theme', '...keys'], ['checks/charts2.mjs', 'S.ui.chart', '...path'],
  ['checks/charts2.mjs', 'String.fromCharCode', '...b.subarray(i, i + 0x8000)'], ['checks/charts2.mjs', 'Math.max', '...shown.map(i => bars[i].volume)'], ['checks/charts2.mjs', 'Math.max', '...widths.map(w => w.px)'],
  ['checks/flow-fixture.mjs', 'lines.splice', '...rows.map(r => [rx, ...r])'], ['checks/flow.mjs', 'add', '...compareRows('], ['checks/flow.mjs', 'add', '...contextCheck('],
  ['checks/platform-final.mjs', 'join', '...p.split(\'/\')'], ['checks/platform-final.mjs', 'join', '...f.path.split(\'/\')'],
  ['checks/platform.mjs', 'pickMenu', '...labels'], ['checks/platform.mjs', 'out.push', '...r.errors'], ['checks/platform.mjs', 'out.push', '...r.deskErrors'], ['checks/platform.mjs', 'Date.UTC', '...d.split('],
  ['checks/platform.mjs', 'Math.min', '...windows.map(x => x.replayS)'], ['checks/platform.mjs', 'Math.max', '...windows.map(x => x.replayS)'],
  ['checks/studies.mjs', 'Math.min', '...hours'], ['checks/studies.mjs', 'books.apply', ''], ['lib/flow-expect.mjs', 'books.apply', ''], ['lib/flow-expect.mjs', 'this.apply', ''], // Books.apply (one line), not Function.prototype.apply (fix/replay-mbo-warmup's streamWarmup)
  ['lib/browser.mjs', 'o[parts.at(-1)]', '...(arg === undefined'], ['lib/chart-ui.mjs', 'this.dialogs.push', '...items'], ['lib/chart-ui.mjs', 'orig', '...rest'],
  // looks.mjs (screenshot views): on-screen boxes, mouse coordinates, rows in view, and its own short text lists.
  ['checks/looks.mjs', 'Math.min', '...boxes.map('], ['checks/looks.mjs', 'Math.max', '...boxes.map('], ['checks/looks.mjs', 'm.move', '...'],
  ['checks/looks.mjs', 'Math.min', '...inView.map('], ['checks/looks.mjs', 'Math.max', '...inView.map('], ['checks/looks.mjs', 'out.push', '...e.lookFor.map('], ['checks/looks.mjs', 'out.push', '...e.numbers.map('], ['checks/looks.mjs', 'books.apply', ''], // Books.apply (a method named apply, not Function.prototype.apply): the day scan
  ['lib/expect-charts2.mjs', 'Math.max', '...tapes.map('], ['matrix.mjs', 'ROWS.push', '...STUDY_ROWS'], ['run.mjs', 'out.push', '...r.errors'], ['run.mjs', 'out.push', '...r.deskErrors'],
];
test('no call spread (Math.max / Math.min / push / apply …) over data-sized arrays in scripts/acceptance', async () => {
  const ts = (await import('typescript')).default, root = join(import.meta.dirname, '..', 'scripts', 'acceptance'), files = [];
  const walk = async d => { for (const e of await readdir(d, { withFileTypes: true })) { const p = join(d, e.name); if (e.isDirectory()) await walk(p); else if (e.name.endsWith('.mjs')) files.push(p); } };
  await walk(root);
  const found = [];
  for (const f of files) {
    const rel = f.slice(root.length + 1).replaceAll('\\', '/'), sf = ts.createSourceFile(f, await readFile(f, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const ok = (callee, arg) => BOUNDED.some(([file, c, a]) => file === rel && c === callee && arg.startsWith(a));
    const visit = n => {
      if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && n.arguments) {
        const callee = n.expression.getText(sf);
        for (const a of n.arguments) if (ts.isSpreadElement(a) && !ok(callee, a.getText(sf))) found.push(rel + ':' + (sf.getLineAndCharacterOfPosition(a.getStart(sf)).line + 1) + ' ' + callee + '(' + a.getText(sf).slice(0, 60) + ')');
        if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === 'apply' && !ok(callee, '')) found.push(rel + ' ' + callee);
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  assert.deepEqual(found, []);
});

test('harness Books: touched-while-rebuilding memory is bounded by the book (60 s / 262,144 deletions), image entries still skipped for live updates', async () => {
  const { Books } = await import('../scripts/acceptance/lib/flow-expect.mjs');
  const b = new Books(0.25), D = (t, op, id, size = 1) => b.apply([t, 'D', 0, op, 'B', 100, size, id, '', 0, t, op === 'I' ? 'I' : '']);
  D(0, 'N', 'x0'); // first D: a rebuild starts
  assert.equal(b.mboState, 'rebuilding');
  for (let i = 0; i < 2_000_000; i++) { D(1 + i, 'N', 'o' + i); D(1 + i, 'X', 'o' + i); } // 2 M orders added and deleted within 2 s
  assert.ok(b.deletedAt.size <= 262144, 'deletions kept ' + b.deletedAt.size);
  D(3e6, 'I', 'o1999999', 5); assert.equal(b.orders.has('o1999999'), false, 'a recently deleted order: its image entry is skipped');
  D(3e6, 'N', 'live'); D(3e6, 'I', 'live', 9); assert.equal(b.orders.get('live').size, 1, 'a resting order updated live keeps the live size');
  D(200e6, 'I', 'o5', 7); assert.equal(b.orders.get('o5').size, 7, 'a deletion older than 60 s no longer blocks the image entry');
});

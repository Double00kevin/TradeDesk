// acceptance/looks: the looks suite's table and report (scripts/acceptance/checks/looks.mjs), the harness-side numbers it prints
// (regime reading, unfinished-auction levels, Stop Spotter events, confluence members, TPO letters per price) and the TPO letters
// judgement of LOOK-TPO-SPLIT (charts2: what was drawn, not the setting — run-191533).
import test from 'node:test';
import assert from 'node:assert/strict';
import { LOOKS, looksMarkdown } from '../scripts/acceptance/checks/looks.mjs';
import { tpoLettersDrawn } from '../scripts/acceptance/checks/charts2.mjs';
import { ROWS } from '../scripts/acceptance/matrix.mjs';
import { regimeMinutes, unfinished, confluenceTd, onTradingDate } from '../scripts/acceptance/lib/expect-studies.mjs';
import { stopSpotterOf } from '../scripts/acceptance/checks/studies.mjs';
import { tpoProfile, sessionStartUs, zoneTime } from '../scripts/acceptance/lib/expect.mjs';

const cells = list => new Map(list.map(([t, b, a, u = 0]) => [t, [b, a, u]]));
const bar = (o, h, l, c, x = {}) => ({ start: 0, open: o, high: h, low: l, close: c, volume: 1, buy: 0, sell: 0, trades: 1, cells: new Map(), ...x });

test('looks table: one screenshot name per look, every row a matrix row, the manual step names the screenshot', () => {
  const ids = new Set(), files = new Set(), rowIds = new Set(ROWS.map(r => r[0]));
  for (const l of LOOKS) {
    assert.ok(!ids.has(l.id), 'duplicate look ' + l.id); ids.add(l.id);
    assert.match(l.file, /^looks-[A-Za-z0-9.<>-]+\.png$/); assert.ok(!files.has(l.file)); files.add(l.file);
    assert.ok(l.lookFor.length >= 1 && typeof l.fn === 'function' && l.what);
    for (const r of l.rows) assert.ok(rowIds.has(r), l.id + ': ' + r + ' is not a matrix row');
    const stem = l.file.replace(/<n>-<setting>\.png$/, '').replace(/\.png$/, '');
    for (const r of l.rows) { const row = ROWS.find(x => x[0] === r); if (/^See /.test(row[4])) continue; assert.ok(row[4].includes(stem), r + ': manual step "' + row[4] + '" should name ' + stem); }
  }
  for (const r of ['F07.01', 'F07.04', 'F09.06', 'F13.03', 'E15', 'F13.05', 'F08.07', 'E11', 'E04', 'E08', 'E10', 'E18', 'E20', 'Flow: Stop Spotter', 'Flow: Delta % Highlight', 'Flow: On Candle Stats', 'Flow: Annotations Overlay', 'Flow: Text on Chart', 'DOM: Volume', 'Named: Unfinished Auction Tracker', 'Watchlist and confluence'])
    assert.ok(LOOKS.some(l => l.rows.includes(r)), r + ' has a look');
});

test('looks.md: LOOK entries with screenshot, look-for and numbers; a failed setup says so; container runs are not acceptance', () => {
  const ctx = { label: 'container', day: '2026-10-12', source: 'sim', atUs: zoneTime({ y: 2026, m: 10, d: 12, h: 11, mi: 58 }), primary: 'CME:ESZ6' };
  const md = looksMarkdown(ctx, [{ id: 'LOOK F07.01', rows: ['F07.01'], status: 'LOOK', screenshot: 'screens/looks-F07.01-drawings.png', view: 'v', lookFor: ['a "quote"'], numbers: ['n 1'] },
    { id: 'LOOK E04', rows: ['E04'], status: 'FAIL', error: 'Error: boom\n at x' }]);
  assert.match(md, /NOT ACCEPTANCE/); assert.match(md, /11:58:00 CT/);
  assert.match(md, /## F07\.01 — F07\.01\n\n!\[screens\/looks-F07\.01-drawings\.png\]\(screens\/looks-F07\.01-drawings\.png\)/);
  assert.match(md, /- \*\*Numbers \(harness\):\*\*\n  - n 1/); assert.match(md, /\*\*Status:\*\* LOOK — the PM decides/);
  assert.match(md, /## E04 — E04\n\n\*\*FAIL — the view could not be set up \(no screenshot\):\*\* `Error: boom`/);
  assert.doesNotMatch(md, /Status:\*\* PASS/);
});

test('LOOK-TPO-SPLIT judges the drawn letters: letters set but blocks drawn (rows < 9 px, run-191533) is not letters', () => {
  assert.equal(tpoLettersDrawn({ settings: { display: 'letters' }, shown: 'blocks' }, { tickPx: 4 }), false);
  assert.equal(tpoLettersDrawn({ settings: { display: 'letters' }, shown: 'letters' }, { tickPx: 12 }), true);
  assert.equal(tpoLettersDrawn({ settings: { display: 'blocks' }, shown: 'blocks' }, { tickPx: 12 }), false);
  // The letters the look prints per price: the period indices at each price (A = the first period).
  const H = zoneTime({ y: 2026, m: 10, d: 12, h: 8, mi: 30 }), row = (sec, price) => ({ t: H + sec * 1e6, price, size: 1, side: 1 });
  const p = tpoProfile([row(0, 1), row(30, 1.25), row(601, 1), row(1300, 1)], 0.25, { fromUs: H, periodSec: 600 });
  assert.deepEqual([...p.byTick], [[4, [0, 1, 2]], [5, [0]]]);
});

test('TD Regime reading (DEFINITIONS#td-liquidity-regime validation): Stressed twice → regime Stressed; one Normal minute keeps it', () => {
  const samples = [], bars = [], m0 = Math.floor(zoneTime({ y: 2026, m: 10, d: 12, h: 10, mi: 0 }) / 60e6);
  const minute = (m, depth, upd, range) => { for (let k = 0; k < 4; k++) samples.push({ t: (m * 60e6 + k * 15e6) / 1000, levels: new Map([[100, [depth / 2, 0]], [101, [0, depth / 2]]]), e: upd * 15 }); bars.push({ start: m * 60e6, trades: 1, high: 20000 + range, low: 20000 }); };
  for (let i = 0; i < 10; i++) minute(m0 + i, 2000, 400, 6);
  minute(m0 + 10, 900, 1000, 8); minute(m0 + 11, 900, 1000, 8); minute(m0 + 12, 2000, 400, 6);
  const r = regimeMinutes(samples, new Set(), bars, (m0 + 13) * 60e6);
  assert.equal(r.length, 13);
  assert.ok(r.slice(0, 10).every(x => x.cls === 'no data'), 'fewer than 10 earlier minutes: no data');
  assert.deepEqual(r.slice(10).map(x => [x.cls, x.regime]), [['Stressed', null], ['Stressed', 'Stressed'], ['Normal', 'Stressed']]);
  assert.equal(r[10].d, 0.45); assert.equal(r[10].u, 2.5); assert.ok(Math.abs(r[10].v - 8 / 6) < 1e-12);
  // A restart clears the trailing minutes: the restart minute and the next ones are "no data".
  const rs = new Set([samples.findIndex(x => x.t * 1000 >= (m0 + 11) * 60e6)]);
  assert.deepEqual(regimeMinutes(samples, rs, bars, (m0 + 13) * 60e6).slice(10).map(x => x.cls), ['Stressed', 'no data', 'no data']);
  // No book samples: range only.
  assert.deepEqual(regimeMinutes([], new Set(), bars, (m0 + 13) * 60e6).slice(10).map(x => x.cls), ['Normal', 'Normal', 'Normal']);
});

test('printed levels and events: unfinished extremes with the repairing bar, Stop Spotter events with pools, confluence members', () => {
  const ua = [bar(100, 105, 101, 104, { cells: cells([[105, 3, 2], [101, 1, 0]]) }), bar(104, 106, 103, 105, { cells: cells([[106, 0, 1]]) })];
  assert.deepEqual(unfinished(ua, 1)._levels, [{ kind: 'high', tick: 105, at: 0, repairedAt: 1 }]);
  const t0 = zoneTime({ y: 2026, m: 10, d: 12, h: 10, mi: 0 }), rows = [{ t: t0, tick: 5020 }, { t: t0 + 1e6, tick: 5000 }];
  const sizes = [...Array.from({ length: 18 }, (_, i) => 10 + i), 250, 300], sweeps = sizes.map((s, i) => ({ time: t0 + (2 + i) * 1e6, side: -1, from: 5005, to: 5003, size: s }));
  sweeps.push({ time: t0 + 60e6, side: 1, from: 5019, to: 5022, size: 380 });
  const ev = stopSpotterOf(rows, sweeps, [{ start: t0, high: 5020, low: 5000 }, { start: t0 + 60e6, high: 5022, low: 5019 }], sessionStartUs, {})._events.filter(e => e.qualifies);
  assert.deepEqual(ev.map(e => [e.side, e.from, e.to, e.size, e.pools, e.p95, e.bar]), [[1, 5019, 5022, 380, [5020], 250, 1]]);
  const s0 = sessionStartUs(zoneTime({ y: 2026, m: 10, d: 12, h: 9, mi: 0 })), at = onTradingDate(s0, 8, 30);
  const c = confluenceTd([bar(20000, 20000, 20000, 20000, { start: at, cells: cells([[20000, 1, 1]]) })], sessionStartUs);
  assert.deepEqual(c._members[0].map(m => m.type).sort(), ['dpoc', 'ibHigh', 'ibLow', 'vwap']);
});

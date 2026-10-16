// Composite volume profiles (PROJECT F09.04 / E03; src/desk/composite.ts): user-selected sessions / ETH-RTH
// segments and custom ranges combined into one profile with the desk's one POC / value-area definition,
// sell / buy / unknown-side volume kept apart, missing coverage reported, settings read back safely.
// Expected values are worked by hand in the comments and re-summed independently from the raw inputs.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';

const { BarBuilder, historyBars } = await import('../src/desk/bars.ts');
const { composite, sessionsOf, readSettings, parseRange, groupRows, compositeCsv, defaultSettings } = await import('../src/desk/composite.ts');
const { profile } = await import('../src/desk/studies.ts');

const us = iso => Date.parse(iso) * 1000;
// CME, October (CDT = UTC−5): trading day 2026-10-06 opens 2026-10-05 22:00 UTC; regular hours 13:30–20:00 UTC.
// History minutes (price 25.00 = tick 100 at tick size 0.25):
//   H1 13:00 UTC: 7 traded, profile only for 4 at 25.25 (buy 3, sell 1) → 3 contracts without price detail
//   H2 13:01 UTC: 5 traded at 25.00, no aggressor sides (all unknown)
// Session tape (ticks; side 1 buy, −1 sell, 0 unknown):
//   A1 2026-10-06 14:00: 10 B @100, 5 S @101 · A2 14:01: 20 ? @100, 4 B @102
//   B1 2026-10-07 14:00: 30 S @101 · B2 14:02: 6 B @103, 2 B @101
const HIST = [['BAR', 1, 'CME:ESZ6', 'minute', us('2026-10-06T13:00:00Z'), us('2026-10-06T13:01:00Z'), 25.25, 25.25, 25.25, 25.25, 7, 3, 3, 1, null, null, '', [[25.25, 0, 3, 1]]],
  ['BAR', 1, 'CME:ESZ6', 'minute', us('2026-10-06T13:01:00Z'), us('2026-10-06T13:02:00Z'), 25, 25, 25, 25, 5, 2, -1, -1, null, null, '', [[25, 5, 0, 0]]]];
const TRADES = [['2026-10-06T14:00:10Z', 100, 10, 1], ['2026-10-06T14:00:20Z', 101, 5, -1], ['2026-10-06T14:01:05Z', 100, 20, 0], ['2026-10-06T14:01:30Z', 102, 4, 1],
  ['2026-10-07T14:00:10Z', 101, 30, -1], ['2026-10-07T14:02:10Z', 103, 6, 1], ['2026-10-07T14:02:20Z', 101, 2, 1]];
function fixture() {
  const t = new Tape(4); for (const [iso, tick, size, side] of TRADES) t.push(us(iso), tick, size, side, 0);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }, us('2026-10-06T22:00:00Z')); b.update(t);
  return [...historyBars(HIST, 0.25, 60, us('2026-10-05T22:00:00Z')), ...b.bars];
}
const A = segmentStart('CME', Date.parse('2026-10-06T14:00:00Z')), B = segmentStart('CME', Date.parse('2026-10-07T14:00:00Z'));
const S = (o = {}) => ({ ...defaultSettings(), ...o });
const rowsOf = c => [...c.profile.rows.entries()].sort((a, b) => a[0] - b[0]);
/** Independent re-sum of the raw inputs (trades and history profile arrays) for the chosen minute starts. */
function independent(minutes) {
  const rows = new Map(), add = (t, i, q) => { const r = rows.get(t) || [0, 0, 0]; r[i] += q; rows.set(t, r); };
  for (const [iso, tick, size, side] of TRADES) { const m = Math.floor(us(iso) / 60e6) * 60e6; if (minutes.includes(m)) add(tick, side > 0 ? 1 : side < 0 ? 0 : 2, size); }
  for (const h of HIST) if (minutes.includes(h[4])) for (const [p, none, buy, sell] of h[17]) { const t = Math.round(p / 0.25); add(t, 0, sell); add(t, 1, buy); add(t, 2, none); }
  return [...rows.entries()].sort((a, b) => a[0] - b[0]);
}

test('sessions are found from the bars (ETH trading days; RTH overnight / regular / after-close segments) with what each holds', () => {
  const bars = fixture();
  assert.deepEqual([A, B], [Date.parse('2026-10-05T22:00:00Z'), Date.parse('2026-10-06T22:00:00Z')]);
  const eth = sessionsOf(bars, 'CME', 'eth');
  assert.deepEqual(eth.map(s => [s.key, s.label, s.bars.length, s.volume, s.noPrice, s.noPriceVolume, s.noSides]),
    [[A, '2026-10-06 (trading day)', 4, 7 + 5 + 15 + 24, 1, 3, 1], [B, '2026-10-07 (trading day)', 2, 38, 0, 0, 0]]);
  const rth = sessionsOf(bars, 'CME', 'rth');
  assert.deepEqual(rth.map(s => [s.label, s.bars.length]), [['2026-10-06 overnight', 2], ['2026-10-06 regular hours', 2], ['2026-10-07 regular hours', 2]]);
  assert.equal(rth[1].key, Date.parse('2026-10-06T13:30:00Z'));
});

test('composite of two trading days, hand-worked: union of bars, one POC/value-area definition, sides kept apart, totals reconciled', () => {
  const bars = fixture(), c = composite(bars, S({ sessions: [A, B] }), 'CME');
  // Per tick [sell, buy, unknown]: 100 [0, 10, 25] (A1 10 B; A2 20 ?; H2 5 ?) · 101 [36, 5, 0] (H1 1 S + 3 B; A1 5 S; B1 30 S; B2 2 B)
  //                                102 [0, 4, 0] · 103 [0, 6, 0]. Total 35 + 41 + 4 + 6 = 86.
  assert.deepEqual(rowsOf(c), [[100, [0, 10, 25]], [101, [36, 5, 0]], [102, [0, 4, 0]], [103, [0, 6, 0]]]);
  assert.deepEqual(rowsOf(c), independent(bars.map(b => b.start)));
  // POC 101 (41). Value area 70 % of 86 = 60.2: from 41, the pair above (102 + 103 = 10) vs below (100 = 35, the edge) → add 100 → 76 ≥ 60.2.
  assert.deepEqual([c.profile.poc, c.profile.val, c.profile.vah, c.profile.total], [101, 100, 101, 86]);
  assert.deepEqual(c.totals, { sell: 36, buy: 25, unknown: 25, total: 86, barsVolume: 89, noPriceVolume: 3 });
  assert.equal(c.totals.sell + c.totals.buy + c.totals.unknown, c.totals.total);
  assert.equal(c.totals.barsVolume - c.totals.noPriceVolume, c.totals.total, 'traded volume = profile + volume without price detail');
  // The same profile function as every other profile in the desk.
  const same = profile(bars, 0.7); assert.deepEqual([same.poc, same.val, same.vah, same.total], [101, 100, 101, 86]);
  // Only 2026-10-07: 101 [30, 2, 0] = 32, 103 [0, 6, 0] = 6 → POC 101; 70 % of 38 = 26.6 ≤ 32 → value area 101–101.
  const b = composite(bars, S({ sessions: [B] }), 'CME');
  assert.deepEqual([rowsOf(b), b.profile.poc, b.profile.val, b.profile.vah, b.totals.total], [[[101, [30, 2, 0]], [103, [0, 6, 0]]], 101, 101, 101, 38]);
  // A 50 % value area of the two days: 41 ≥ 43? no → add 100 (35) → 76 ≥ 43 → 100–101 again; 95 %: 81.7 → then 102–103 (10) → 86 → 100–103.
  assert.deepEqual([composite(bars, S({ sessions: [A, B], valueArea: 0.95 }), 'CME').profile.vah], [103]);
  // RTH segments: both regular-hours segments only (history minutes are overnight): 100 [0, 10, 20], 101 [35, 2, 0], 102 [0, 4, 0], 103 [0, 6, 0] = 77.
  const rth = sessionsOf(bars, 'CME', 'rth'), r = composite(bars, S({ mode: 'rth', sessions: [rth[1].key, rth[2].key] }), 'CME');
  assert.deepEqual([rowsOf(r), r.totals.total, r.profile.poc], [[[100, [0, 10, 20]], [101, [35, 2, 0]], [102, [0, 4, 0]], [103, [0, 6, 0]]], 77, 101]);
});

test('overlapping selections count each minute once; ranges are typed in exchange time and apply to whole minutes', () => {
  const bars = fixture();
  // Trading day 2026-10-06 plus 09:00–09:02 CT (14:00–14:02 UTC), which lies inside it: the same composite, overlap reported.
  const c = composite(bars, S({ sessions: [A], ranges: [{ from: '2026-10-06 09:00', to: '2026-10-06 09:02' }] }), 'CME');
  const alone = composite(bars, S({ sessions: [A] }), 'CME');
  assert.deepEqual([rowsOf(c), c.included], [rowsOf(alone), alone.included]);
  assert.deepEqual(c.selections.map(s => [s.kind, s.bars, s.alreadyIncluded]), [['session', 4, 0], ['range', 2, 2]]);
  assert.ok(c.selections[1].notes.some(n => n.text === '2 minute(s) were already included by an earlier selection: counted once'));
  // A range alone: 2026-10-07 09:00–09:03 CT → B1 and B2 (the 09:01 minute has no bar).
  const r = composite(bars, S({ ranges: [{ from: '2026-10-07 09:00', to: '2026-10-07 09:03' }] }), 'CME');
  assert.deepEqual([r.included.length, r.totals.total], [2, 38]);
  assert.ok(r.selections[0].notes.some(n => n.level === 'info' && /^1 of 3 minute\(s\) inside the loaded data have no bar/.test(n.text)), JSON.stringify(r.selections[0].notes));
  // A start inside a minute: whole minutes (bars starting inside the range) are used, and that is said.
  const half = composite(bars, S({ ranges: [{ from: '2026-10-07 09:00:30', to: '2026-10-07 09:03' }] }), 'CME');
  assert.deepEqual([half.included.length, half.selections[0].notes.some(n => /whole one-minute bars/.test(n.text))], [1, true]);
  // Typed ranges: errors are reported and the range is not used.
  assert.equal(parseRange({ from: '2026-10-07 09:00', to: '2026-10-07 08:00' }, 'CME').error, 'the end must be after the start');
  assert.match(parseRange({ from: '2026-02-30 09:00', to: '2026-03-01 08:00' }, 'CME').error, /2026-02 has 28 days/);
  const bad = composite(bars, S({ ranges: [{ from: '', to: '2026-10-07 08:00' }] }), 'CME');
  assert.deepEqual([bad.included.length, bad.selections[0].notes[0].text], [0, 'not used: a range needs both a start and an end']);
});

test('missing coverage is reported, never filled: not loaded, before/after the data, cut sessions, no price detail, no sides', () => {
  const bars = fixture();
  const c = composite(bars, S({ sessions: [A, B, Date.parse('2026-10-04T22:00:00Z')], ranges: [{ from: '2026-10-06 07:00', to: '2026-10-06 08:30' }, { from: '2026-10-08 07:00', to: '2026-10-08 08:00' }] }), 'CME');
  const notes = c.selections.map(s => [s.label, s.notes.map(n => n.level + ': ' + n.text)]);
  assert.deepEqual(notes, [
    ['2026-10-06 (trading day)', ['partial: the loaded data starts at 2026-10-06 08:00, after this session began (2026-10-05 17:00): its start may be missing',
      'info: 58 of 62 minute(s) from its first to its last loaded bar have no bar (no trades recorded or loaded there)',
      'missing: 1 minute(s) traded 3 contracts without price detail: left out of the profile (not placed at any price)',
      'partial: 1 minute(s) without aggressor sides: their volume is in the profile as unknown side']],
    ['2026-10-07 (trading day)', ['partial: the loaded data ends at 2026-10-07 09:03 inside this session: later trading is not included (Load again to refresh)',
      'info: 1 of 3 minute(s) from its first to its last loaded bar have no bar (no trades recorded or loaded there)']],
    ['2026-10-05 (trading day)', ['missing: selected, but not in the loaded data (load more history days, or it is outside this market\'s data)']],
    ['2026-10-06 07:00 → 2026-10-06 08:30', ['missing: from 2026-10-06 07:00 to 2026-10-06 08:00 is before the loaded data: not covered',
      'info: 28 of 30 minute(s) inside the loaded data have no bar (no trades recorded or loaded there)',
      'missing: 1 minute(s) traded 3 contracts without price detail: left out of the profile (not placed at any price)',
      'partial: 1 minute(s) without aggressor sides: their volume is in the profile as unknown side', 'info: 2 minute(s) were already included by an earlier selection: counted once']],
    ['2026-10-08 07:00 → 2026-10-08 08:00', ['missing: entirely outside the loaded data (2026-10-06 08:00 to 2026-10-07 09:03)']],
  ]);
  // Nothing missing was invented: the composite is still exactly the two loaded days.
  assert.deepEqual([c.totals.total, c.totals.noPriceVolume], [86, 3]);
  // Nothing selected: an empty profile, no POC.
  const none = composite(bars, S(), 'CME');
  assert.deepEqual([none.included.length, none.profile.poc, none.totals.total], [0, null, 0]);
});

test('display rows group ticks for drawing only (POC / value area stay per tick); CSV lists every price with its sides', () => {
  const c = composite(fixture(), S({ sessions: [A, B] }), 'CME');
  assert.deepEqual(groupRows(c.profile, 2).map(r => [r.lo, r.hi, r.sell, r.buy, r.unknown, r.poc, r.inValue]), [[102, 103, 0, 10, 0, false, false], [100, 101, 36, 15, 25, true, true]]);
  assert.equal(c.profile.poc, 101);
  assert.equal(compositeCsv(c, t => (t * 0.25).toFixed(2)), 'price,sell_aggressor,buy_aggressor,unknown_side,total,poc,value_area\r\n25.75,0,6,0,6,0,0\r\n25.50,0,4,0,4,0,0\r\n25.25,36,5,0,41,1,1\r\n25.00,0,10,25,35,0,1\r\n');
});

test('saved settings read back exactly; anything malformed is dropped with a reason, never turned into another selection', () => {
  const good = { version: 1, mode: 'rth', sessions: [B, A, A], ranges: [{ from: ' 2026-10-07 09:00', to: '2026-10-07 09:03 ' }], valueArea: 0.68, rowTicks: 4, days: 10 };
  const r = readSettings(JSON.parse(JSON.stringify(good)));
  assert.deepEqual(r, { settings: { version: 1, mode: 'rth', sessions: [A, B], ranges: [{ from: '2026-10-07 09:00', to: '2026-10-07 09:03' }], valueArea: 0.68, rowTicks: 4, days: 10 }, problems: [] });
  assert.deepEqual(readSettings(r.settings).settings, r.settings, 'a round trip changes nothing');
  const bad = readSettings({ mode: '__proto__', sessions: [A, 'x', -5, 1.5], ranges: [{ from: 1 }, { from: 'a', to: 'b' }], valueArea: 0.2, rowTicks: 0, days: 99 });
  assert.deepEqual(bad.settings, { version: 1, mode: 'eth', sessions: [A], ranges: [{ from: 'a', to: 'b' }], valueArea: 0.7, rowTicks: 1, days: 3 });
  assert.deepEqual(bad.problems, ['unknown session mode "__proto__": ETH used', '3 saved session(s) not understood: dropped', '1 saved range(s) not understood: dropped', 'value area must be 50–95 %: 70 % used', 'ticks per row must be a whole number 1–1000: 1 used', 'history days must be 0–60: 3 used']);
  assert.deepEqual(readSettings(undefined), { settings: defaultSettings(), problems: [] });
});

// ---- GPT review regressions (runtime/gpt-review-composite-20261014/probes.mjs) ------------------------------------

test('GPT review regression: an interior trading day discloses its minutes without a bar, like a range over the same minutes', () => {
  // Prior day, then the selected day with bars at 09:00 and 09:10 CT (14:00 and 14:10 UTC), then a later day.
  const t = new Tape(8);
  for (const [iso, tick, size, side] of [['2026-10-05T14:00:10Z', 99, 1, 1], ['2026-10-06T14:00:10Z', 100, 10, 1], ['2026-10-06T14:10:10Z', 101, 20, -1], ['2026-10-07T14:00:10Z', 102, 1, 1]]) t.push(us(iso), tick, size, side, 0);
  const b = new BarBuilder({ kind: 'time', seconds: 60 }, us('2026-10-05T22:00:00Z')); b.update(t);
  const day = segmentStart('CME', Date.parse('2026-10-06T14:00:00Z'));
  const c = composite(b.bars, S({ sessions: [day] }), 'CME');
  // sell 20, buy 10; POC 101 (20); 70 % of 30 = 21 → add 100 → value area 100–101.
  assert.deepEqual([c.totals.sell, c.totals.buy, c.totals.unknown, c.totals.total, c.profile.poc, c.profile.val, c.profile.vah], [20, 10, 0, 30, 101, 100, 101]);
  // 09:00–09:11 CT spans 11 minutes with 2 bars: 9 without a bar — disclosed, not filled, not called data loss.
  assert.deepEqual(c.selections[0].notes, [{ level: 'info', text: '9 of 11 minute(s) from its first to its last loaded bar have no bar (no trades recorded or loaded there)' }]);
  const range = composite(b.bars, S({ ranges: [{ from: '2026-10-06 09:00', to: '2026-10-06 09:11' }] }), 'CME');
  assert.ok(range.selections[0].notes.some(n => n.text === '9 of 11 minute(s) inside the loaded data have no bar (no trades recorded or loaded there)'));
  assert.deepEqual([range.totals.total, range.profile.poc], [30, 101], 'the same minutes, the same composite');
  assert.equal(c.included.length, 2, 'no zero-volume bars are manufactured');
});

test('GPT review regression: a load still in progress never shows its data after the market changed (also to a market not ready yet)', async () => {
  const { doc } = installFakeDom();
  const { createCompositePanel } = await import('../src/desk/panels/composite-panel.ts');
  const sessionStart = us('2026-10-05T22:00:00Z');
  const market = (id, symbol, ready, size) => { const t = new Tape(2); t.push(us('2026-10-06T14:00:10Z'), 100, size, 1, 0); const fns = new Set();
    return { id, ready, tape: t, sessionStart, replayAt: null, inst: { symbol, exchange: 'CME', tickSize: 0.25, priceDecimals: 2 }, onChange(fn) { fns.add(fn); return () => fns.delete(fn); }, emit() { for (const f of [...fns]) f(); } }; };
  const es = market('sim|CME:ESZ6', 'ESZ6', true, 10), nq = market('sim|CME:NQZ6', 'NQZ6', false, 7);
  const held = []; // each history request waits until the test releases it
  const ctx = { conn: { request(op, body) { assert.equal(op, 'bars'); return new Promise(r => held.push({ id: body.id, release: rows => r({ rows }) })); } },
    stores: { watch(id) { return { store: id === es.id ? es : nq, release() {} }; }, onStatus() { return () => {}; } },
    lastByGroup: new Map(), joinLink() { return () => {}; }, setLinked() {}, replayOf() { return null; } };
  const settings = { ...S({ sessions: [segmentStart('CME', Date.parse('2026-10-06T14:00:00Z'))] }), days: 1 };
  const panel = createCompositePanel(ctx, { marketId: es.id, link: 'none', composite: settings }, doc, () => {});
  const tick = () => new Promise(r => setImmediate(r));
  const text = sel => panel.element.querySelector(sel).textContent;
  try {
    assert.deepEqual(held.map(h => h.id), [es.id]); // ES loads (history request held)
    panel.setMarket(nq.id); // to NQ, not ready yet
    held[0].release([]); await tick(); // the ES history arrives late
    assert.equal(panel.state().marketId, nq.id);
    assert.match(text('.tb-symbol'), /NQZ6/);
    assert.equal(text('.cp-summary'), '', 'the ES composite is not shown under NQ');
    assert.equal(text('.cp-data'), 'Waiting for the instrument…');
    // NQ becomes ready: it loads its own data; only that is shown.
    nq.ready = true; nq.emit(); await tick();
    assert.deepEqual(held.map(h => h.id), [es.id, nq.id]);
    held[1].release([]); await tick();
    assert.match(text('.cp-summary'), /Profile total7Reconciled/);
    // The newest Load wins: two Loads on NQ (history 3 then 2 extra contracts at 25.25), the older answer arrives last and is ignored.
    const row = n => ['BAR', 1, 'CME:NQZ6', 'minute', us('2026-10-06T13:00:00Z'), us('2026-10-06T13:01:00Z'), 25.25, 25.25, 25.25, 25.25, n, 1, n, 0, null, null, '', [[25.25, 0, n, 0]]];
    panel.element.querySelector('.cp-load').click(); panel.element.querySelector('.cp-load').click();
    assert.deepEqual(held.map(h => h.id), [es.id, nq.id, nq.id, nq.id]);
    held[3].release([row(2)]); await tick(); held[2].release([row(3)]); await tick();
    assert.match(text('.cp-summary'), /Profile total9Reconciled/, 'the newest Load (7 + 2) is shown, not the older one (7 + 3)');
    // Back to ES: the loaded NQ data is dropped at once; ES loads afresh.
    panel.setMarket(es.id); assert.equal(text('.cp-summary'), '');
    assert.deepEqual(held.map(h => h.id), [es.id, nq.id, nq.id, nq.id, es.id]);
  } finally { panel.dispose(); }
  // After disposal a late answer changes nothing (and does not throw).
  for (const h of held) h.release([]); await tick();
});

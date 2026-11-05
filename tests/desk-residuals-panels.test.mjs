// Residuals batch, panels part (feat/residuals-platform2): scanner universe and filters, correlation window / sampling /
// missing-data controls, Prep and Review panels, and the gamma panel keeping its chosen expiry on reopen. Rules and the
// hand-worked values: docs/SCANNER.md, docs/OPTIONS.md#expiry-reopen. Actual desk modules on the minimal fake DOM
// (tests/helpers/fake-dom.mjs); no browser — layout and the real replay are desk-check items.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { correlationMatrix } from '../src/core/correlation.mjs';
import { sessionSummaries, priorLevels, savePrep, loadPreps, prepFor, reviewSession, PREP_KEY } from '../src/core/prep.mjs';

const close = (a, b, eps = 1e-9) => assert.ok(a != null && Math.abs(a - b) < eps, a + ' ≠ ' + b);
const ms = iso => Date.parse(iso);
const settle = () => new Promise(r => setTimeout(r, 0));

/** The fake DOM keeps any select value; a browser select only takes a value one of its options has (else the first). */
function realSelects(doc) {
  const make = doc.createElement;
  doc.createElement = tag => {
    const el = make(tag); if (String(tag).toLowerCase() !== 'select') return el;
    let v = '';
    Object.defineProperty(el, 'value', { get() { const o = el.options; return o.some(x => x.value === v) ? v : (o[0]?.value ?? ''); }, set(x) { v = el.options.some(o => o.value === String(x)) ? String(x) : ''; }, configurable: true });
    Object.defineProperty(el, 'selectedIndex', { get() { return el.options.findIndex(o => o.value === el.value); }, set(i) { v = el.options[i]?.value ?? ''; }, configurable: true });
    Object.defineProperty(el, 'selectedOptions', { get() { return el.options.filter(o => o.value === el.value); }, configurable: true });
    return el;
  };
}
function allowSelectorLists(doc) {
  const proto = Object.getPrototypeOf(doc.body), qs = proto.querySelector;
  if (!proto.__lists) { proto.__lists = true; proto.querySelector = function (sel) { return sel.includes(',') ? sel.split(',').map(x => qs.call(this, x.trim())).find(Boolean) || null : qs.call(this, sel); }; }
  doc.addEventListener = () => {}; doc.removeEventListener = () => {};
}
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', root: 'ES', description: 'E-mini S&P', type: 'Future', currency: 'USD', pointValue: 50, tickSize: 0.25, priceDecimals: 2, display: 'decimal', source: 'rithmic' };
const tapeOf = rows => { const t = new Tape(64); for (const [iso, tick, size, flags = 0] of rows) t.push(ms(iso) * 1000, tick, size, 1, flags); return t; };
/** A minimal Stores for DeskContext: fixed stores by id, watch/release counted. */
function fakeStores(status, stores = new Map()) {
  const watched = new Map();
  return { status, stores, watched, statusFns: new Set(),
    onStatus(fn) { this.statusFns.add(fn); fn(this.status); return () => this.statusFns.delete(fn); },
    watch(id) { watched.set(id, (watched.get(id) || 0) + 1); let s = stores.get(id); if (!s) stores.set(id, s = { id, ready: false, tape: new Tape(4), tradesVersion: 0 }); let done = false; return { store: s, release: () => { if (!done) { done = true; watched.set(id, watched.get(id) - 1); } } }; },
    get(id) { return stores.get(id); } };
}

// ---- 1. Scanner universe and filters (docs/SCANNER.md#universe, #filters) ---------------------------------------------------
test('scanner: universe and filters on the hand-worked rows; old saved scanners read unchanged; list instruments are watched', async () => {
  const { doc } = installFakeDom(); allowSelectorLists(doc);
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createScannerPanel } = await import('../src/desk/panels/scanner-panels.ts');
  const { readScan, scanRows } = await import('../src/desk/scanner-filter.ts');
  const status = { sources: { rithmic: { state: 'connected' } }, replays: [], markets: [
    { id: 'rithmic|CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', description: 'E-mini S&P 500 Z6', tickSize: 0.25, priceDecimals: 2, display: 'decimal', last: 26000, open: 25900, high: 26010, low: 25890, volume: 1000, buy: 600, sell: 400, expiration: '20261218', book: 'ready', mbo: 'empty', signals: {} },
    { id: 'rithmic|CME:NQZ6', symbol: 'NQZ6', exchange: 'CME', description: 'E-mini Nasdaq Z6', tickSize: 0.25, priceDecimals: 2, display: 'decimal', last: null, open: null, high: null, low: null, volume: 0, buy: 0, sell: 0, expiration: '20261218', signals: {} },
    { id: 'schwab|US:AAPL', symbol: 'AAPL', exchange: 'US', description: 'Apple', tickSize: 0.01, priceDecimals: 2, display: 'decimal', last: 25000, open: 24900, high: 25100, low: 24800, volume: 5000, buy: 0, sell: 0, expiration: null, signals: {} },
    { id: 'replay-2|CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', description: 'replay', last: 1, open: 1, volume: 1, buy: 0, sell: 0, signals: {} },
  ] };
  // An older saved scanner (no universe keys) = every desk market, no filters (the earlier behaviour).
  const old = readScan({ sort: 'chg', dir: -1, filter: '' });
  assert.deepEqual([old.universe, old.list, old.conditions, old.sources, old.needs, old.quality], ['desk', [], [], [], '', 'any']);
  const caps = m => m.symbol === 'ESZ6' ? 'TSQD·Hg' : m.symbol === 'AAPL' ? '··Q··HG' : 'TSQD·Hg';
  const ids = o => scanRows(status.markets, { ...old, ...o }, caps, () => '').map(m => m.id);
  assert.deepEqual(ids({}), ['rithmic|CME:ESZ6', 'rithmic|CME:NQZ6', 'schwab|US:AAPL'], 'replay markets are not in the desk universe');
  assert.deepEqual(ids({ conditions: [{ key: 'chg', min: 0.39, max: null }] }), ['schwab|US:AAPL'], 'ES 0.3861 % < 0.39; NQ unknown fails');
  assert.deepEqual(ids({ conditions: [{ key: 'chg', min: null, max: 0.39 }] }), ['rithmic|CME:ESZ6'], 'an unknown value fails a max-only condition too');
  assert.deepEqual(ids({ conditions: [{ key: 'volume', min: 2000, max: null }] }), ['schwab|US:AAPL']);
  assert.deepEqual(ids({ sources: ['rithmic'] }), ['rithmic|CME:ESZ6', 'rithmic|CME:NQZ6']);
  assert.deepEqual(ids({ needs: 'D', sources: [] }).filter(x => x !== 'rithmic|CME:NQZ6'), ['rithmic|CME:ESZ6']);
  assert.deepEqual(ids({ quality: 'priced' }), ['rithmic|CME:ESZ6', 'schwab|US:AAPL']);
  assert.deepEqual(ids({ universe: 'replay' }), ['replay-2|CME:ESZ6']);
  const waiting = scanRows(status.markets, { ...old, universe: 'list', list: ['schwab|US:AAPL', 'schwab|US:MSFT'] }, caps, () => '');
  assert.deepEqual(waiting.map(m => [m.id, !!m.waiting]), [['schwab|US:AAPL', false], ['schwab|US:MSFT', true]], 'a listed name not reported yet is a waiting row, never dropped');

  // The actual panel: filters applied, saved with the panel, list watched and released.
  const stores = fakeStores(status);
  const ctx = new DeskContext({ request: async () => ({}) }, stores);
  const state = {};
  const panel = createScannerPanel(ctx, state, doc, () => {});
  doc.body.append(panel.element);
  const shown = () => panel.element.querySelectorAll('tr').slice(1).map(tr => tr.querySelectorAll('td')[0]?.textContent).filter(Boolean);
  assert.deepEqual(shown().sort(), ['AAPL', 'ESZ6', 'NQZ6']);
  panel.applyFilters({ conditions: [{ key: 'chg', min: 0.39, max: null }] });
  assert.deepEqual(shown(), ['AAPL']);
  assert.match(panel.element.querySelector('.scan-summary').textContent, /^1 shown · desk markets · Chg % ≥ 0\.39/);
  const saved = panel.state();
  assert.deepEqual(saved.conditions, [{ key: 'chg', min: 0.39, max: null }]);
  panel.setList(['schwab|US:AAPL', 'schwab|US:MSFT', 'bad id']);
  assert.equal(stores.watched.get('schwab|US:MSFT'), 1, 'a listed instrument is watched by the scanner');
  assert.deepEqual(panel.state().list, ['schwab|US:AAPL', 'schwab|US:MSFT']);
  assert.equal(panel.state().universe, 'list');
  panel.dispose();
  assert.equal(stores.watched.get('schwab|US:MSFT'), 0, 'released when the panel closes');
  // Reopen from the saved settings: the same filters and list.
  const again = createScannerPanel(ctx, JSON.parse(JSON.stringify(panel.state())), doc, () => {});
  assert.deepEqual([again.state().universe, again.state().list, again.state().conditions], ['list', ['schwab|US:AAPL', 'schwab|US:MSFT'], [{ key: 'chg', min: 0.39, max: null }]]);
  again.dispose();
});

// ---- 2. Correlation (docs/SCANNER.md#correlation) ----------------------------------------------------------------------------
const A = [100, 110, null, 121, 121, 108.9, 119.79], B = [200, 220, 220, 242, 266.2, 239.58, 263.538], C = [null, 10, 11, 9.9, 10.89, 9.801, 10.7811];
test('correlation: the hand-worked example under forward-fill, pairwise, complete and a samples window', () => {
  const f = correlationMatrix([A, B], { missing: 'ffill', returns: 'simple' });
  close(f.r[0][1], 0.03 / Math.sqrt((1 / 30) * 0.035)); // Σ dA·dB = .03, Σ dA² = 1/30, Σ dB² = .035
  close(f.r[0][1], 0.878310065653680, 1e-9); assert.equal(f.n[0][1], 6);
  const p = correlationMatrix([A, B], { missing: 'pairwise', returns: 'simple' });
  close(p.r[0][1], 0.025 / Math.sqrt(0.0275 * 0.03)); assert.equal(p.n[0][1], 4);
  const c = correlationMatrix([A, B, C], { missing: 'complete', returns: 'simple' });
  close(c.r[0][1], Math.sqrt(3) / 2); assert.equal(c.n[0][1], 3); close(c.r[1][2], 1); assert.equal(c.complete, 3);
  const cp = correlationMatrix([A, B, C], { missing: 'pairwise', returns: 'simple' });
  assert.equal(cp.n[0][2], 3, 'pairwise A–C uses its own 3 common samples'); assert.equal(cp.n[1][2], 5);
  const s = correlationMatrix([A, B], { missing: 'ffill', returns: 'simple', samples: 3 });
  close(s.r[0][1], Math.sqrt(3) / 2); assert.equal(s.n[0][1], 3);
  // Log returns (default) of the forward-filled series.
  const lg = correlationMatrix([A, B], { missing: 'ffill' });
  close(lg.r[0][1], 0.888460398209770, 1e-9);
  // Fewer than 3 samples → no value.
  assert.equal(correlationMatrix([[1, 2, 3], [1, 2, 4]], { returns: 'simple' }).r[0][1], null);
});

test('correlation panel: sampled from the tape (cancelled trades set no price), settings saved, an older panel reads as before', async () => {
  const { doc } = installFakeDom(); allowSelectorLists(doc); realSelects(doc);
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createCorrelationPanel, sampleSeries } = await import('../src/desk/panels/scanner-panels.ts');
  // Intervals of 60 s from 14:00: A trades at 14:00:30 (100), 14:01:10 (110), 14:01:50 cancelled (999), none in 14:02, …
  const t0 = '2026-10-22T14:0';
  const mk = (prices) => { const rows = []; prices.forEach((p, b) => { if (p != null) rows.push([`2026-10-22T14:0${b}:30Z`, Math.round(p * 1000), 1]); }); return rows; };
  const tA = tapeOf([...mk(A), ['2026-10-22T14:01:50Z', 999000, 1, 8]].sort((x, y) => ms(x[0]) - ms(y[0]))), tB = tapeOf(mk(B));
  const from = ms(t0 + '0:00Z') * 1000, to = ms(t0 + '7:00Z') * 1000;
  const sA = sampleSeries(tA, 0.001, 60e6, from, to);
  assert.deepEqual(sA.prices.map(v => v == null ? null : +v.toFixed(3)), A, 'the cancelled 999 sets no price');
  assert.equal(sA.before, null);
  const r = correlationMatrix([sA.prices, sampleSeries(tB, 0.001, 60e6, from, to).prices], { missing: 'pairwise', returns: 'simple' });
  close(r.r[0][1], 0.025 / Math.sqrt(0.0275 * 0.03), 1e-6);
  // The panel: older saved state → time window, log returns, forward-fill; new settings round-trip.
  const st = { id: 'sim|CME:AA', ready: true, tape: tA, tradesVersion: 1, inst: { symbol: 'AA', tickSize: 0.001, priceDecimals: 3, currency: 'USD', root: 'AA' } };
  const stB = { id: 'sim|CME:BB', ready: true, tape: tB, tradesVersion: 1, inst: { symbol: 'BB', tickSize: 0.001, priceDecimals: 3, currency: 'USD', root: 'BB' } };
  const stores = fakeStores({ markets: [] }, new Map([[st.id, st], [stB.id, stB]]));
  const ctx = new DeskContext({ request: async () => ({}) }, stores);
  const old = createCorrelationPanel(ctx, { ids: [st.id, stB.id], bucket: 60, window: 3600 }, doc, () => {});
  const os = old.state(); assert.deepEqual([os.windowMode, os.returns, os.missing], ['time', 'log', 'ffill']);
  old.dispose();
  const p = createCorrelationPanel(ctx, { ids: [st.id, stB.id], bucket: 60, windowMode: 'samples', samples: 3, returns: 'simple', missing: 'ffill' }, doc, () => {});
  const res = p.correlation();
  // Newest trade 14:06:30 → 4 intervals from 14:02:30: A 110 (carried from 14:01:30), 121, 121, 108.9 → .1, 0, −.1; B 220, 242, 266.2, 239.58 → .1, .1, −.1 → √3/2.
  assert.equal(res.n[0][1], 3); close(res.r[0][1], Math.sqrt(3) / 2, 1e-6);
  assert.deepEqual([p.state().windowMode, p.state().samples, p.state().returns, p.state().missing], ['samples', 3, 'simple', 'ffill']);
  p.dispose();
});

// ---- 3. Prep and Review (docs/SCANNER.md#prep) -----------------------------------------------------------------------------
// CME session for trading date 2026-10-20 opens Mon 2026-10-19 17:00 CDT = 22:00 UTC; the next one 2026-10-20 22:00 UTC.
const S1 = [['2026-10-19T22:00:10Z', 5000, 5], ['2026-10-19T22:01:00Z', 5002, 3], ['2026-10-19T22:02:00Z', 5001, 4], ['2026-10-19T22:03:00Z', 4999, 2]];
const S2 = [['2026-10-20T22:00:05Z', 5003, 1], ['2026-10-20T22:10:00Z', 5000, 2], ['2026-10-20T22:12:00Z', 5010, 9, 8], ['2026-10-20T22:20:00Z', 5001, 1]];
const S3 = [['2026-10-21T22:00:05Z', 5004, 1]];

test('prep: prior completed session levels (hand-worked), coverage, RTH mode, nothing before a session completes', () => {
  const tape = tapeOf([...S1, ...S2.slice(0, 1)]);
  const p = priorLevels(tape, 'CME', { nowMs: ms('2026-10-20T23:00:00Z') });
  assert.equal(p.status, 'available'); assert.equal(p.date, '2026-10-20');
  assert.deepEqual([p.open, p.high, p.low, p.close, p.volume, p.trades, p.poc, p.vah, p.val], [5000, 5002, 4999, 4999, 14, 4, 5000, 5002, 5000]);
  assert.equal(p.coverage, 'from the open');
  // Only session 1 loaded and the clock still inside it: not completed → unavailable, nothing guessed.
  const open = priorLevels(tapeOf(S1), 'CME', { nowMs: ms('2026-10-20T10:00:00Z') });
  assert.deepEqual(open, { status: 'unavailable', reason: 'no completed session loaded' });
  // The same data after the session ended by the clock: completed.
  assert.equal(priorLevels(tapeOf(S1), 'CME', { nowMs: ms('2026-10-20T22:30:00Z') }).status, 'available');
  // Data starting 12 min after the open: partial.
  const late = priorLevels(tapeOf([['2026-10-19T22:12:00Z', 5000, 1], ...S2.slice(0, 1)]), 'CME', { nowMs: ms('2026-10-20T23:00:00Z') });
  assert.equal(late.partialMin, 12); assert.match(late.coverage, /partial \(data starts 12 min after the session open\)/);
  // RTH mode: only 13:30–20:00 UTC (08:30–15:00 CT) of trading date 10-20 counts.
  const rth = priorLevels(tapeOf([...S1, ['2026-10-20T13:30:30Z', 5006, 2], ['2026-10-20T19:59:00Z', 5008, 1], ['2026-10-20T20:30:00Z', 5020, 1]]), 'CME', { mode: 'rth', nowMs: ms('2026-10-20T21:00:00Z') });
  assert.deepEqual([rth.status, rth.open, rth.high, rth.low, rth.close, rth.volume], ['available', 5006, 5008, 5006, 5008, 3]);
});

test('prep store and review: versions kept, the version saved before the open is used, trades / touches / open location', () => {
  installFakeDom();
  const storage = globalThis.localStorage;
  const base = { market: 'rithmic|CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', date: '2026-10-21', levels: { status: 'available', open: 5000, high: 5002, low: 4999, close: 4999, poc: 5000, vah: 5002, val: 5000 }, bias: 'long', keyLevels: [{ price: 1250.25, tick: 5001, label: 'mid' }], notes: 'v1 plan' };
  const v1 = savePrep(storage, base, ms('2026-10-20T21:00:00Z'));
  const v2 = savePrep(storage, { ...base, notes: 'edited later' }, ms('2026-10-20T23:00:00Z'));
  assert.deepEqual([v1.version, v2.version, v1.id], [1, 2, 'ESZ6@2026-10-21#1']);
  const all = loadPreps(storage).preps; assert.equal(all.length, 2); assert.equal(all[0].notes, 'v1 plan', 'version 1 is not rewritten');
  const used = prepFor(all, 'ESZ6', '2026-10-21', ms('2026-10-20T22:00:00Z'));
  assert.equal(used.prep.version, 1); assert.equal(used.afterOpen, false);
  assert.equal(prepFor([all[1]], 'ESZ6', '2026-10-21', ms('2026-10-20T22:00:00Z')).afterOpen, true);
  storage.setItem(PREP_KEY, '{not json'); assert.deepEqual(loadPreps(storage).preps, [], 'an unreadable store reads as empty');

  const tape = tapeOf([...S1, ...S2, ...S3]);
  const sessions = sessionSummaries(tape, 'CME', { nowMs: ms('2026-10-21T23:00:00Z') });
  const s2 = sessions[1]; assert.equal(s2.date, '2026-10-21'); assert.equal(s2.high, 5003, 'the cancelled 5010 is left out'); assert.equal(s2.completed, true);
  const trips = [
    { symbol: 'ESZ6', currency: 'USD', direction: 1, entryTime: ms('2026-10-20T22:15:00Z'), exitTime: ms('2026-10-20T22:30:00Z'), qty: 1, entry: 1250, exit: 1250.5, pnl: 25, net: 21, commission: 4 },
    { symbol: 'ESZ6', currency: 'USD', direction: -1, entryTime: ms('2026-10-19T22:30:00Z'), exitTime: ms('2026-10-19T22:40:00Z'), qty: 1, entry: 1, exit: 1, pnl: 0, net: 0 },
    { symbol: 'NQZ6', currency: 'USD', direction: 1, entryTime: ms('2026-10-20T22:16:00Z'), exitTime: ms('2026-10-20T22:20:00Z'), qty: 1, entry: 1, exit: 2, pnl: 20, net: 20 }];
  const rv = reviewSession({ tape, exchange: 'CME', session: s2, prior: { status: 'available', ...sessions[0] }, prep: used.prep, trips, symbol: 'ESZ6' });
  assert.deepEqual(rv.trades.map(t => t.entryTime), [ms('2026-10-20T22:15:00Z')], 'only ESZ6 trades entered in the session');
  assert.deepEqual(rv.totals, [{ currency: 'USD', trades: 1, wins: 1, losses: 0, basis: 'net', result: 21 }]);
  assert.equal(rv.openLocation, 'above the prior high', 'open 5003 > prior high 5002');
  const touched = Object.fromEntries(rv.levels.map(l => [l.label, l.touchedAt]));
  assert.equal(touched['prior POC'], ms('2026-10-20T22:10:00Z')); assert.equal(touched['prior VAL'], ms('2026-10-20T22:10:00Z'));
  assert.equal(touched['prior HIGH'], null); assert.equal(touched['prior LOW'], null); assert.equal(touched.mid, ms('2026-10-20T22:20:00Z'));
});

test('Prep and Review panels: levels from the panel market, saved prep, journal trades and the journal replay link', async () => {
  const { doc } = installFakeDom(); allowSelectorLists(doc); realSelects(doc);
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createPrepPanel, parseKeyLevels } = await import('../src/desk/panels/prep-panel.ts');
  const { createReviewPanel } = await import('../src/desk/panels/review-panel.ts');
  const { PANEL_KINDS } = await import('../src/desk/workspace.ts');
  assert.ok(PANEL_KINDS.prep && PANEL_KINDS.review, 'both panels are desk panel types');
  assert.deepEqual(parseKeyLevels('1250.25 mid\nhello\n1251', ES), { levels: [{ price: 1250.25, tick: 5001, label: 'mid' }, { price: 1251, tick: 5004, label: 'key level' }], bad: ['hello'] });
  // Replay market at clock 2026-10-20 23:00 UTC with sessions 1 and the start of 2.
  const id = 'replay-1|CME:ESZ6';
  const store = { id, ready: true, inst: ES, tape: tapeOf([...S1, ...S2.slice(0, 1)]), tradesVersion: 1, replayAt: { lines: 10, clockUs: ms('2026-10-20T23:00:00Z') * 1000 } };
  const requests = [];
  const conn = { request: async (op, args) => { requests.push([op, args]);
    if (op === 'journal-get') return { executions: [
      { id: 'e1', time: ms('2026-10-20T22:15:00Z'), symbol: 'ESZ6', side: 1, qty: 1, price: 1250, commission: 2 },
      { id: 'e2', time: ms('2026-10-20T22:30:00Z'), symbol: 'ESZ6', side: -1, qty: 1, price: 1250.5, commission: 2 }], settings: {} };
    if (op === 'replay-catalog') return { catalog: [{ day: '2026-10-20', source: 'rithmic', instrument: 'CME:ESZ6' }] };
    if (op === 'replay-open') return { ids: ['replay-7|CME:ESZ6'] };
    return {}; }, send() {} };
  const stores = fakeStores({ markets: [], replays: [] }, new Map([[id, store]]));
  const ctx = new DeskContext(conn, stores);
  const prep = createPrepPanel(ctx, { marketId: id, link: 'none', keys: '1250.25 mid', notes: 'fade the open', bias: 'short' }, doc, () => {});
  const c = prep.compute();
  assert.equal(c.date, '2026-10-21', 'the target session is the one the replay clock is in');
  assert.deepEqual([c.levels.high, c.levels.low, c.levels.poc, c.levels.vah, c.levels.val], [5002, 4999, 5000, 5002, 5000]);
  assert.match(prep.element.querySelector('.prep-info').textContent, /REPLAY · prior session 2026-10-20 \(ETH, from the open\)/);
  const saved = prep.save();
  assert.deepEqual([saved.version, saved.bias, saved.notes, saved.keyLevels[0].tick, saved.levels.poc], [1, 'short', 'fade the open', 5001, 5000]);
  assert.equal(loadPreps(globalThis.localStorage).preps.length, 1);
  assert.deepEqual([prep.state().bias, prep.state().keys, prep.state().notes], ['short', '1250.25 mid', 'fade the open']);
  prep.dispose();
  // The session is reviewed once it completes (clock moved past the next open, session 2 data in).
  store.tape = tapeOf([...S1, ...S2, ...S3]); store.tradesVersion++; store.replayAt = { lines: 20, clockUs: ms('2026-10-21T23:00:00Z') * 1000 };
  // The prep above was saved now (after the open of 10-21's session in real time): make it a pre-open save for the test.
  const data = loadPreps(globalThis.localStorage); data.preps[0].savedAt = ms('2026-10-20T21:00:00Z'); globalThis.localStorage.setItem(PREP_KEY, JSON.stringify(data));
  const review = createReviewPanel(ctx, { marketId: id, link: 'none' }, doc, () => {});
  await settle(); await settle();
  // Default: the latest completed session (10-21: session 3 has started).
  const r = review.compute();
  assert.equal(r.session.date, '2026-10-21'); assert.equal(r.prep.prep.version, 1); assert.equal(r.prep.afterOpen, false);
  assert.equal(r.review.trades.length, 1); assert.deepEqual(r.review.totals[0], { currency: 'USD', trades: 1, wins: 1, losses: 0, basis: 'net', result: 21 });
  assert.match(review.element.querySelector('.review-info').textContent, /opened above the prior high/);
  // Replay button: the journal's own replay path, 2 minutes before entry, shown in the green group.
  const got = []; ctx.joinLink('green', x => got.push(x));
  review.element.querySelector('.review-replay').click(); await settle(); await settle();
  const open = requests.find(([op]) => op === 'replay-open');
  assert.deepEqual(open[1], { source: 'rithmic', keys: ['CME:ESZ6'], fromUs: (ms('2026-10-20T22:15:00Z') - 120000) * 1000, toUs: (ms('2026-10-20T22:30:00Z') + 120000) * 1000, speed: 1 });
  assert.deepEqual(got, ['replay-7|CME:ESZ6']);
  review.element.querySelector('.review-note').value = 'held too long';
  review.save();
  assert.equal(loadPreps(globalThis.localStorage).reviews['ESZ6@2026-10-21'].note, 'held too long');
  review.dispose();
});

// ---- 4. Gamma panel: the chosen expiry is kept on reopen (docs/OPTIONS.md#expiry-reopen) -------------------------------------
test('gamma panel: a saved expiry date is selected once the chain lists it; a missing one is said and falls back to nearest 2', async () => {
  const { doc, win } = installFakeDom(); allowSelectorLists(doc); realSelects(doc);
  win.performance = globalThis.performance;
  const proto = Object.getPrototypeOf(doc.body);
  proto.after ??= function (...nodes) { const p = this.parentNode; if (!p) return; const i = p.children.indexOf(this); for (const n of nodes) n.parentNode?.removeChild?.(n); p.children.splice(i + 1, 0, ...nodes); for (const n of nodes) n.parentNode = p; };
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createGammaPanel } = await import('../src/desk/panels/gamma-panel.ts');
  const fields = ['symbol', 'expiration', 'settlement', 'putCall', 'strike', 'multiplier', 'nonStandard', 'gamma', 'iv', 'openInterest', 'volume'];
  const rows = [];
  for (const exp of ['2026-10-23', '2026-10-30', '2026-11-06']) for (const pc of ['CALL', 'PUT']) rows.push([pc[0] + exp, exp, 'P', pc, 600, 100, false, 0.05, 0.2, 100, 10]);
  const chain = { v: 1, fields, rows, capturedAt: ms('2026-10-22T15:00:00Z'), spot: 600, underlying: 'SPY', source: 'schwab' };
  const id = 'schwab|US:SPY';
  const store = { id, ready: true, inst: { symbol: 'SPY', tickSize: 0.01, priceDecimals: 2, display: 'decimal', exchange: 'US' }, tape: new Tape(4), last: 60000 };
  const stores = { ...fakeStores({ markets: [] }, new Map([[id, store]])), gex: new Map(), conn: { request: async () => ({ buckets: [] }) },
    watchGex: () => () => {}, onGex: () => () => {}, requestChain: async () => ({ underlying: 'SPY', chain: JSON.parse(JSON.stringify(chain)), ratio: 1, ratioBasis: null, captures: [], asOf: null, note: '', captureError: null }) };
  const ctx = new DeskContext({ request: async () => ({}) }, stores);
  const open = async state => {
    const p = createGammaPanel(ctx, state, doc, () => {}); doc.body.append(p.element);
    for (let i = 0; i < 4; i++) { win.runFrames(performance.now()); await settle(); }
    return p;
  };
  const expirySel = p => p.element.querySelectorAll('select').find(s => s.getAttribute('title') === 'Expirations');
  const p = await open({ marketId: id, link: 'none', expiry: '2026-11-06' });
  assert.equal(expirySel(p).value, '2026-11-06', 'the saved date is chosen');
  assert.match(p.element.textContent, /expiries 2026-11-06/);
  assert.equal(p.state().expiry, '2026-11-06');
  p.dispose();
  // A saved date the chain no longer lists (expired): said, nearest 2 shown and saved.
  const q = await open({ marketId: id, link: 'none', expiry: '2026-10-16' });
  assert.equal(expirySel(q).value, 'near');
  assert.match(q.element.querySelector('.gamma-expiry-note').textContent, /Saved expiry 2026-10-16 is not in this chain/);
  assert.match(q.element.textContent, /expiries 2026-10-23, 2026-10-30/);
  assert.equal(q.state().expiry, 'near');
  q.dispose();
  // The state before any chain is read keeps the saved date (a save while loading does not lose it).
  const stores2 = { ...stores, requestChain: () => new Promise(() => {}) };
  const z = createGammaPanel(new DeskContext({ request: async () => ({}) }, stores2), { marketId: id, link: 'none', expiry: '2026-11-06' }, doc, () => {});
  assert.equal(z.state().expiry, '2026-11-06'); z.dispose();
});

test('the gamma panel\'s chain size: a wider chain reaches only this panel, its days replace the 45-day edge, and the standard view is as before', async t => {
  const { doc, win } = installFakeDom(); allowSelectorLists(doc); realSelects(doc);
  win.performance = globalThis.performance;
  const proto = Object.getPrototypeOf(doc.body);
  proto.after ??= function (...nodes) { const p = this.parentNode; if (!p) return; const i = p.children.indexOf(this); for (const n of nodes) n.parentNode?.removeChild?.(n); p.children.splice(i + 1, 0, ...nodes); for (const n of nodes) n.parentNode = p; };
  const { DeskContext } = await import('../src/desk/context.ts'), { createGammaPanel } = await import('../src/desk/panels/gamma-panel.ts');
  const fields = ['symbol', 'expiration', 'settlement', 'putCall', 'strike', 'multiplier', 'nonStandard', 'gamma', 'iv', 'openInterest', 'volume'];
  const packed = (dates, at) => { const rows = []; for (const exp of dates) for (const pc of ['CALL', 'PUT']) rows.push([pc[0] + exp, exp, 'P', pc, 600, 100, false, 0.05, 0.2, 100, 10]); return { v: 1, fields, rows, capturedAt: at, spot: 600, underlying: 'SPY', source: 'schwab' }; };
  const at = ms('2026-10-22T15:00:00Z'), near = ['2026-10-23', '2026-10-30', '2026-11-06'], far = [...near, '2027-01-15', '2027-06-18'], id = 'schwab|US:SPY', asked = [];
  t.mock.timers.enable({ apis: ['Date'], now: at }); // far dates are far from the panel's clock, whenever this runs
  const store = { id, ready: true, inst: { symbol: 'SPY', tickSize: 0.01, priceDecimals: 2, display: 'decimal', exchange: 'US' }, tape: new Tape(4), last: 60000 };
  const stores = { ...fakeStores({ markets: [] }, new Map([[id, store]])), gex: new Map(), conn: { request: async () => ({ buckets: [] }) }, watchGex: () => () => {}, onGex: () => () => {},
    requestChain: async (i, when, size) => { asked.push(size); const wide = size === 'days400' && !refuse; return { underlying: 'SPY', chain: packed(wide ? far : near, at), ratio: 1, ratioBasis: null, captures: [], asOf: null, note: '', captureError: null, ...(wide ? { wide: { size, label: '80 strikes, 400 days', days: 400, at, truncated: true } } : {}) }; } };
  let refuse = false;
  const ctx = new DeskContext({ request: async () => ({}) }, stores);
  const p = createGammaPanel(ctx, { marketId: id, link: 'none', expiry: 'all' }, doc, () => {}); doc.body.append(p.element);
  const turn = async () => { for (let i = 0; i < 4; i++) { win.runFrames(performance.now()); await settle(); } };
  await turn();
  const selects = p.element.querySelectorAll('select'), size = selects.find(s => s.getAttribute('title')?.startsWith('Chain size')), expiry = selects.find(s => s.getAttribute('title') === 'Expirations'), window_ = selects.find(s => s.getAttribute('title')?.startsWith('Days to expiry'));
  assert.equal(size.value, 'standard'); assert.equal(asked[0], null); assert.match(p.element.textContent, /expiries 2026-10-23, 2026-10-30, 2026-11-06/); assert.doesNotMatch(p.element.textContent, /wider chain/);
  assert.equal(expiry.options.find(o => o.value === 'all').textContent, 'All ≤ 45 days'); assert.equal(window_.options.find(o => o.value === '0:45').textContent, 'DTE 0–45');
  // The farther expiries appear only with the wider chain, and only in this panel's own selection.
  size.value = 'days400'; size.dispatchEvent({ type: 'change' }); await settle(); await turn();
  assert.equal(asked.at(-1), 'days400'); assert.equal(p.state().chainSize, 'days400');
  assert.match(p.element.textContent, /expiries 2026-10-23, 2026-10-30, 2026-11-06, 2027-01-15, 2027-06-18/);
  assert.match(p.element.querySelector('.gamma-wide-note').textContent, /This panel shows a wider chain: 80 strikes, 400 days.*The GEX levels, the chart and alerts keep the standard chain\. Schwab says it cut this chain short/);
  assert.equal(expiry.options.find(o => o.value === 'all').textContent, 'All ≤ 400 days'); assert.equal(window_.options.find(o => o.value === '0:45').textContent, 'DTE 0–400'); assert.equal(window_.options.find(o => o.value === '8:45').textContent, 'DTE 8–400');
  // A date only the wider chain has: this panel shows it, while the chart, which has the standard chain, reads nearest 2.
  const farDate = '2027-06-18';
  expiry.value = farDate; expiry.dispatchEvent({ type: 'change' }); await settle(); await turn();
  assert.match(p.element.textContent, /expiries 2027-06-18/);
  assert.equal(ctx.gammaChoice(id).sel.expiries, 'near', 'the chart is not given a date it does not have');
  // A refused refresh in a running panel: the date stays wanted and returns with the wider chain, and no label names a date the numbers are not from.
  refuse = true; size.dispatchEvent({ type: 'change' }); await settle(); await turn();
  assert.equal(p.state().expiry, farDate); assert.equal(expiry.value, 'near'); assert.match(p.element.querySelector('.gamma-expiry-note').textContent, /needs the wider chain, which has not arrived/);
  assert.match(p.element.textContent, /expiries 2026-10-23, 2026-10-30/); assert.doesNotMatch(p.element.textContent, /expiry 2027-06-18 ×/);
  refuse = false; size.dispatchEvent({ type: 'change' }); await settle(); await turn();
  assert.equal(expiry.value, farDate); assert.equal(p.state().expiry, farDate); assert.match(p.element.textContent, /expiries 2027-06-18/); assert.equal(p.element.querySelector('.gamma-expiry-note'), null);
  // Back to the standard size: the select, the numbers and the chart all follow, at once.
  size.value = 'standard'; size.dispatchEvent({ type: 'change' }); await settle(); await turn();
  assert.equal(asked.at(-1), null); assert.equal(expiry.value, 'near'); assert.equal(ctx.gammaChoice(id).sel.expiries, 'near');
  assert.match(p.element.textContent, /expiries 2026-10-23, 2026-10-30/); assert.doesNotMatch(p.element.textContent, /2027-01-15/); assert.match(p.element.querySelector('.gamma-expiry-note').textContent, /is not in this chain; showing the nearest 2 expiries/);
  expiry.value = 'all'; expiry.dispatchEvent({ type: 'change' }); await settle(); await turn();
  assert.match(p.element.textContent, /expiries 2026-10-23, 2026-10-30, 2026-11-06/); assert.equal(expiry.options.find(o => o.value === 'all').textContent, 'All ≤ 45 days');
  p.dispose();
  // Reopened with a saved far date while Schwab refuses the wider chain: the date stays saved, and the chart still reads nearest 2.
  refuse = true;
  const q = createGammaPanel(ctx, { marketId: id, link: 'none', chainSize: 'days400', expiry: farDate }, doc, () => {}); doc.body.append(q.element); await turn();
  assert.equal(asked.at(-1), 'days400'); assert.equal(q.state().expiry, farDate); assert.equal(ctx.gammaChoice(id).sel.expiries, 'near');
  assert.match(q.element.querySelector('.gamma-expiry-note').textContent, /needs the wider chain, which has not arrived/);
  assert.match(q.element.textContent, /expiries 2026-10-23, 2026-10-30/);
  // It comes back: the saved date is chosen.
  refuse = false; const qs = q.element.querySelectorAll('select').find(s => s.getAttribute('title')?.startsWith('Chain size')); qs.value = 'days400'; qs.dispatchEvent({ type: 'change' }); await settle(); await turn();
  assert.equal(q.state().expiry, farDate); assert.equal(q.element.querySelectorAll('select').find(s => s.getAttribute('title') === 'Expirations').value, farDate);
  q.dispose();
  // A date the standard chain has, hidden by a narrow window while the wider chain is away: not "waiting for the wider chain". The panel and the chart both go to nearest 2 at once.
  refuse = true;
  const w = createGammaPanel(ctx, { marketId: id, link: 'none', chainSize: 'days400', expiry: '2026-11-06' }, doc, () => {}); doc.body.append(w.element); await turn();
  const wSel = title => w.element.querySelectorAll('select').find(s => s.getAttribute('title')?.startsWith(title));
  assert.equal(wSel('Expirations').value, '2026-11-06');
  wSel('Days to expiry').value = '0:7'; wSel('Days to expiry').dispatchEvent({ type: 'change' }); await settle(); await turn();
  assert.equal(wSel('Expirations').value, 'near'); assert.equal(ctx.gammaChoice(id).sel.expiries, 'near'); assert.match(w.element.textContent, /expiries 2026-10-23/); assert.doesNotMatch(w.element.textContent, /0 contracts used/);
  assert.doesNotMatch(w.element.querySelector('.gamma-expiry-note').textContent, /needs the wider chain/);
  w.dispose();
});

// ---- 5. Gamma panel: the hedging view is not worked out again on every price change (November 5) ---------------------
test('hedging view: a price change only moves the line; the chain, selection, carry, ratio, point value and market each give the same numbers as a fresh calculation', async t => {
  const { doc, win } = installFakeDom(); allowSelectorLists(doc); realSelects(doc);
  win.performance = globalThis.performance;
  const proto = Object.getPrototypeOf(doc.body);
  proto.after ??= function (...nodes) { const p = this.parentNode; if (!p) return; const i = p.children.indexOf(this); for (const n of nodes) n.parentNode?.removeChild?.(n); p.children.splice(i + 1, 0, ...nodes); for (const n of nodes) n.parentNode = p; };
  const { DeskContext } = await import('../src/desk/context.ts'), { createGammaPanel } = await import('../src/desk/panels/gamma-panel.ts');
  const { hedgingProfile } = await import('../src/core/hedging.mjs'), { selectChain, unpackChain, anchorChain } = await import('../src/core/gex.mjs');
  const fields = ['symbol', 'expiration', 'settlement', 'putCall', 'strike', 'multiplier', 'nonStandard', 'gamma', 'iv', 'openInterest', 'volume'];
  const dates = ['2026-10-23', '2026-10-30', '2026-11-06'], at0 = ms('2026-10-22T15:00:00Z'), at1 = at0 + 300000;
  // Calls open above the money and puts below it, so dealer gamma changes sign inside the grid and there is a neutral crossing to project.
  const packed = (at, oi) => { const rows = []; for (const exp of dates) for (let k = 560; k <= 640; k += 5) for (const pc of ['CALL', 'PUT']) rows.push([pc[0] + exp + k, exp, 'P', pc, k, 100, false, 0.05, 0.18 + (k - 560) / 2000, (pc === 'CALL') === (k >= 600) ? oi : 10, 10]); return { v: 1, fields, rows, capturedAt: at, spot: 600, underlying: 'SPY', source: 'schwab' }; };
  const id = 'rithmic|CME:ESZ6', id2 = 'rithmic|CME:ESH7', inst = { symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, display: 'decimal', exchange: 'CME', pointValue: 50 };
  const store = { id, ready: true, inst, tape: new Tape(4), last: 24048 }, store2 = { id: id2, ready: true, inst: { ...inst, symbol: 'ESH7' }, tape: new Tape(4), last: 24048 };
  let served = { at: at0, oi: 1000, ratio: 10.02 };
  const stores = { ...fakeStores({ markets: [] }, new Map([[id, store], [id2, store2]])), gex: new Map(), conn: { request: async () => ({ buckets: [] }) }, watchGex: () => () => {}, onGex: () => () => {},
    requestChain: async (i, when, size) => ({ underlying: 'SPY', chain: packed(served.at, i === id2 ? served.oi * 3 : served.oi), ratio: served.ratio, ratioBasis: null, captures: [], asOf: null, note: '', captureError: null, ...(size ? { wide: { size, label: '80 strikes, 400 days', days: 400, at: served.at, truncated: false } } : {}) }) };
  const p = createGammaPanel(new DeskContext({ request: async () => ({}) }, stores), { marketId: id, link: 'none', expiry: 'all', view: 'hedging' }, doc, () => {}); doc.body.append(p.element);
  // The canvas has a size here, and its drawing is written down, to see where the last-price line goes.
  const canvas = p.element.querySelector('canvas'); canvas.clientWidth = 400; canvas.clientHeight = 300;
  let dash = [], lines = [];
  canvas.getContext = () => new Proxy({}, { get: (o, k) => k === 'setLineDash' ? d => { dash = d; } : k === 'moveTo' ? (x, y) => { lines.push({ y, dash }); } : k === 'measureText' ? () => ({ width: 0 }) : k in o ? o[k] : () => {}, set: (o, k, v) => { o[k] = v; return true; } });
  // The profile takes logarithms for every contract at every grid point, so a low Math.log count shows it did not run. A high one alone does not show it did:
  // the envelope table also takes them when the chain or carry changes. Only where that table is held (a new ratio, or back to this view on a kept chain) does a high count mean the profile.
  const realLog = Math.log; let logs = 0; Math.log = x => { logs++; return realLog(x); }; t.after(() => { Math.log = realLog; });
  const turn = async () => { logs = 0; lines = []; for (let i = 0; i < 4; i++) { win.runFrames(performance.now()); await settle(); } };
  const pick = title => p.element.querySelectorAll('select').find(s => s.getAttribute('title')?.startsWith(title));
  const change = async (title, value) => { const s = pick(title); if (value != null) s.value = value; s.dispatchEvent({ type: 'change' }); await settle(); await turn(); };
  const shown = () => JSON.parse(p.element.dataset.hedging), info = () => p.element.querySelector('.gamma-view-info').textContent;
  const fresh = ({ days = 45, maxDte = days, expiries = 'all', strikes = 'count', count = 40, pct = 5, r = 0, q = 0, at = served.at, oi = served.oi, ratio = served.ratio, pointValue = 50 } = {}) => {
    const picked = selectChain(anchorChain(unpackChain(packed(at, oi))), { expiries, strikes, count, pct, minDte: 0, maxDte, ...(days > 45 ? { days } : {}) });
    return hedgingProfile(picked.contracts, { spot: 600, asOf: at, model: 'bs', r, q, project: x => x * ratio, futures: { ratio, pointValue } });
  };
  const same = (want, label) => { const got = shown(); assert.equal(got.used, want.used, label + ': contracts'); close(got.D, want.atSpot.D, 1e-6); close(got.G, want.atSpot.G, 1e-6); assert.equal(got.asOf, want.asOf, label + ': as-of'); assert.equal(got.crossings.length, want.crossings.length, label + ': crossings'); got.crossings.forEach((c, i) => close(c, want.crossings[i].price, 1e-9)); };
  // The futures figure on screen: fmtBig of the change to the next grid point above spot.
  const big = v => { const a = Math.abs(v); return (v < 0 ? '−' : '') + (a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : a.toFixed(a >= 10 ? 0 : 2)); };
  const futures = want => big(want.grid[21].changeFutures) + ' futures)';

  await turn();
  const base = fresh(), grid = base.used * 41;
  assert.ok(base.used > 50 && base.crossings.length >= 1, 'the example has contracts and a neutral crossing');
  same(base, 'first');
  assert.ok(info().includes(futures(base)), 'the futures figure: ' + info());

  // A price change, on the standard chain: nothing recalculated, the same numbers, the line moved to exactly the new price.
  const lineAt = price => { const top = 600 * 1.05 * 10.02, bottom = 600 * 0.95 * 10.02, rowH = 280 / 41; return 10 + (top - price) / (top - bottom) * 40 * rowH + rowH / 2; };
  const lastLine = () => lines.filter(l => l.dash[0] === 3).at(-1).y;
  store.last = 24100; await turn(); // 24100 × 0.25 = 6025
  assert.ok(logs < base.used, 'a price change does not recalculate: ' + logs); same(base, 'after a price change');
  close(lastLine(), lineAt(6025), 1e-6);
  store.last = 24000; await turn(); // 6000
  assert.ok(logs < base.used, 'nor does the next: ' + logs); close(lastLine(), lineAt(6000), 1e-6);

  // A wider chain is a new chain; price changes then cost nothing on it too.
  await change('Chain size', 'days400');
  const wide = fresh({ days: 400 }); same(wide, 'wider chain');
  store.last = 24040; await turn(); assert.ok(logs < base.used, 'a price change on the wider chain: ' + logs); same(wide, 'wider chain, price change');
  // Asked again with the same capture: the panel keeps its chain, and with nothing changed nothing is recalculated.
  await change('Chain size'); assert.ok(logs < base.used, 'the same capture again: ' + logs); same(wide, 'the same capture');

  // Each thing the numbers read gives what a fresh calculation gives.
  await change('Repricer carry', '0.05:0');
  const carried = fresh({ days: 400, r: 0.05 }); same(carried, 'carry');
  assert.notEqual(carried.atSpot.D, wide.atSpot.D, 'carry changes the example');
  await change('Repricer carry', '0.04:0'); same(fresh({ days: 400, r: 0.04 }), 'only r changed');
  await change('Repricer carry', '0.04:0.013'); same(fresh({ days: 400, r: 0.04, q: 0.013 }), 'only q changed');
  await change('Repricer carry', '0:0'); same(wide, 'carry back');
  await change('Expirations', '2026-10-30');
  const oneDate = fresh({ days: 400, expiries: '2026-10-30' }); same(oneDate, 'one expiry');
  assert.equal(oneDate.used, wide.used / 3, 'one of the three dates');
  await change('Expirations', 'all'); same(wide, 'all dates back');
  await change('Strike range', 'pct:2');
  const narrow = fresh({ days: 400, strikes: 'pct', pct: 2 }); assert.ok(narrow.used < wide.used, 'the range changes the example'); same(narrow, 'strike range');
  await change('Strike range', 'count:40'); same(wide, 'strike range back');
  await change('Days to expiry', '0:7');
  const week = fresh({ days: 400, maxDte: 7 }); assert.equal(week.used, wide.used / 3, 'one of the three dates is within 7 days'); same(week, 'days-to-expiry window');
  await change('Days to expiry', '0:45'); same(wide, 'window back');
  // Leaving this view lets go of the result: back on the kept chain the table is held, so a high count here is the profile alone.
  await change('Canvas view', 'profile'); await change('Canvas view', 'hedging');
  assert.ok(logs >= grid, 'worked out again: ' + logs); same(wide, 'back to this view');
  // A market with the same capture time, selection and ratio: only the chain differs.
  p.setMarket(id2); await turn(); await turn(); same(fresh({ days: 400, oi: served.oi * 3 }), 'another market');
  assert.notEqual(fresh({ days: 400, oi: served.oi * 3 }).atSpot.D, wide.atSpot.D, 'its chain changes the example');
  p.setMarket(id); await turn(); await turn(); same(wide, 'that market again');
  // A gamma result, as the desk sends about every 2 s: the same capture and ratio cost nothing on a kept chain.
  const result = stamp => { stores.gex.set(id, { status: 'ok', reason: '', label: '', stamp, computedAt: at0, capturedAt: at0, source: 'schwab', levels: [], profile: [], underlying: 'SPY', projectedTo: 'ESZ6' }); };
  result('a'); await turn(); result('b'); await turn(); assert.ok(logs < base.used, 'a gamma result with nothing changed: ' + logs); same(wide, 'gamma result');
  // A new ratio on the same capture, which on this route follows both prices: the same chain object, so only the ratio can tell. The table is held, so the count is the profile alone. The crossing and the futures figure both read it.
  served = { ...served, ratio: 10.1 }; result('c'); await turn();
  assert.ok(logs >= grid, 'a new ratio works the profile out again: ' + logs);
  const moved = fresh({ days: 400 }); assert.notEqual(moved.crossings[0].price, wide.crossings[0].price); same(moved, 'new ratio');
  assert.ok(info().includes(futures(moved)), 'the futures figure follows the ratio: ' + info());
  // The future's point value arriving or changing, with the chain untouched.
  inst.pointValue = 5; store.last = 24044; await turn();
  const tenth = fresh({ days: 400, pointValue: 5 }); assert.ok(info().includes(futures(tenth)), 'the futures figure follows the point value: ' + info());
  inst.pointValue = 50; store.last = 24048; await turn();
  // A new capture.
  served = { ...served, at: at1, oi: 2500 }; await change('Chain size');
  const next = fresh({ days: 400 }); assert.notEqual(next.atSpot.D, moved.atSpot.D, 'the capture changes the example'); same(next, 'new capture');
  p.dispose();
});

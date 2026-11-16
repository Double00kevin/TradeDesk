// Monday November 2, 2026 fix batch, Phase A (branch monday-a-wording): what the screen says. Items 1, 2, 5, 8, 9, 10, 12 and 15 of
// docs/handoff/2026-11-02-monday-findings.md — the gamma warning judged with the gamma service's answer, the instrument dialog's
// wording (name search on an adapter without it, the CME product buttons on US equities, the link-group note), the gamma panel's distance
// column, the chart's disabled lines for volume / profile on a price-only source, the heatmap's "not fed" reason and the
// sub-minute chart's previous-close reference. Expected sentences and numbers are written here by hand from the findings
// file — never read from the code under test. Synthetic fixtures only: not acceptance.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { Tape } from '../src/core/tape.mjs';
import { segmentStart } from '../src/core/session.mjs';
import { capabilityMatrix, declareSourceCapabilities, featureState, gammaFeatureState, regimeUnavailableText, regimeBookNote, FEATURES } from '../src/core/capabilities.mjs';

// A source that sends trades but no depth and no option data (an adapter could): declared here, since no built-in source is like this.
declareSourceCapabilities('tradeonly', {
  trades: ['yes', 'Every print.'], side: ['conditional', 'Inferred.'], quotes: ['yes', 'Best bid and ask.'],
  depth: ['no', 'This source has no market by price: no DOM, heatmap or absorption signal on this source.'], mbo: ['no', 'No market by order.'], orderIds: ['no', 'No order ids.'],
  sequence: ['conditional', 'Trade ids only.'], tradeHistory: ['yes', 'Historical trades.'], barHistory: ['yes', 'Minute bars.'], greeksOI: ['no', 'Not used.'],
  conditions: ['yes', 'Trade conditions.'], corrections: ['yes', 'Corrections.'], realtime: ['conditional', 'Real time.'], entitlement: ['entitlement', 'The plan.'], session: ['conditional', 'Configured table.'],
});

const us = iso => Date.parse(iso) * 1000;
const ES = { key: 'CME:ESZ6', exchange: 'CME', symbol: 'ESZ6', tickSize: 0.25, priceDecimals: 2, pointValue: 50, currency: 'USD' };
const SPY = { key: 'US:SPY', exchange: 'US', symbol: 'SPY', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD', type: 'ETF' };
const SPCX = { key: 'US:SPCX', exchange: 'US', symbol: 'SPCX', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD', type: 'Stock' };
const T0 = us('2026-10-07T14:00:00Z'); // 09:00 CDT, trading date 2026-10-07 (the ETH session opened 2026-10-06 17:00 CDT)
const tapeOf = (trades, t0 = T0) => { const t = new Tape(4); for (const [s, tick, size, side, flags] of trades) t.push(t0 + s * 1e6, tick, size, side ?? 0, flags ?? 0); return t; };
const settle = (ms = 0) => new Promise(r => setTimeout(r, ms));

/** A chart on the minimal DOM (the residuals-chart2 helper): every fillText is recorded with its style. */
async function chartWith({ trades = [], config = {}, host = {}, inst = ES, id = 'sim|CME:ESZ6', t0 = T0, store: extra = {}, width = 900, height = 500 } = {}) {
  const { doc } = installFakeDom();
  const { Chart } = await import('../src/desk/chart/chart.ts');
  const { defaultChartConfig } = await import('../src/desk/chart/types.ts');
  const { MarketStore } = await import('../src/desk/store.ts');
  const root = doc.createElement('div'); root.clientWidth = width; root.clientHeight = height; doc.body.append(root);
  const c = new Chart(root, { ...defaultChartConfig(), historyDays: 0, panes: [], profiles: [], studies: [], autoScale: false, scaleView: { top: 130, tickPx: 10 }, ...config },
    { requestHistory: async () => [], onConfig() {}, ...host });
  c.calls = []; const base = c.ctx;
  c.ctx = new Proxy(base, { get: (o, k) => k === 'fillText' ? (t, x, y) => c.calls.push(['text', String(t), x, y, o.fillStyle]) : k === 'fillRect' ? () => {} : k === 'strokeRect' ? () => {} : k === 'setLineDash' ? () => {} : k === 'measureText' ? t => ({ width: String(t).length * 6 }) : k === 'createImageData' ? (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }) : o[k], set: (o, k, v) => { o[k] = v; return true; } });
  const store = new MarketStore(id);
  Object.assign(store, { inst, sessionStart: segmentStart(inst.exchange, t0 / 1000) * 1000, tape: tapeOf(trades, t0), ready: true, version: 1, ...extra });
  c.setStore(store); c.frame(); c.view.spacing = 20; c.view.rightIndex = c.bars.length - 1; c.view.follow = false; c.invalidate(); c.frame();
  return { c, store, doc };
}
const redraw = c => { c.calls = []; c.invalidate(); c.frame(); };
const drawn = c => c.calls.filter(x => x[0] === 'text').map(x => x[1]);
const features = c => c.canvas.dataset.features ? JSON.parse(c.canvas.dataset.features) : [];

// ---- Item 1: the gamma warning is judged with the gamma service's answer ----------------------------------------------------
// Kevin's screen: an SPCX chart on a trade-only source wrote "Disabled — Gamma / options needs option greeks / open interest …" while
// the Schwab levels were drawn under it. The trade source's row says greeksOI no; the gamma service had resolved the Schwab chain.

test('item 1: a trade-only matrix (greeksOI no) with a resolved gamma result (status ok, source schwab) gives enabled; without one, disabled in plain words', () => {
  const m = capabilityMatrix('tradeonly', SPCX, {});
  assert.equal(m.get('greeksOI').state, 'no'); assert.equal(featureState(m, 'gamma').state, 'disabled'); // the row alone still says no
  const ok = gammaFeatureState(m, { status: 'ok', source: 'schwab', label: 'SPCX options (Schwab)', reason: '266 contracts' });
  assert.equal(ok.state, 'enabled'); assert.equal(ok.reason, 'Gamma / options available: levels from SPCX options (Schwab).');
  // Any resolved source counts, not only Schwab.
  assert.equal(gammaFeatureState(m, { status: 'ok', source: 'cme' }).state, 'enabled');
  // The service answered "unavailable": the warning says that no option source could be found, with the service's reason and nothing else.
  const un = gammaFeatureState(m, { status: 'unavailable', source: 'none', reason: 'no Schwab chain for SPCX' });
  assert.equal(un.state, 'disabled'); assert.equal(un.reason, 'Gamma / options: not available for this market — no Schwab chain for SPCX.');
  // The service's answer wins even where the source's own row allows gamma (a Schwab stock whose chain fetch failed, a future waiting for a price).
  assert.deepEqual(gammaFeatureState(capabilityMatrix('schwab', SPY, {}), { status: 'unavailable', source: 'none', reason: 'Schwab is not connected' }), { state: 'disabled', reason: 'Gamma / options: not available for this market — Schwab is not connected.' });
  assert.equal(gammaFeatureState(capabilityMatrix('rithmic', ES, {}), { status: 'unavailable', source: 'none', reason: 'waiting for a live ESZ6 price to project SPY levels' }).state, 'disabled');
  assert.equal(gammaFeatureState(m, { status: 'unavailable', source: 'none', reason: '' }).reason, 'Gamma / options: no option source could be found for this market.');
  assert.equal(gammaFeatureState(m, { status: 'unavailable', source: 'none', reason: 'no gamma source for replayed data · no capture.' }).reason, 'Gamma / options: not available for this market — no gamma source for replayed data · no capture.'); // one full stop, not two
  // No service answer at all (the market is not watched for gamma): the source's own row decides, as before.
  const none = gammaFeatureState(m, null);
  assert.equal(none.state, 'disabled'); assert.equal(none.reason, featureState(m, 'gamma').reason); assert.match(none.reason, /^Gamma \/ options needs option greeks \/ open interest\. /);
  // Stale or loading: not disabled (the levels are drawn / coming), stated as limited.
  assert.equal(gammaFeatureState(m, { status: 'stale', source: 'schwab', label: 'SPCX options (Schwab)', reason: 'chain 40 min old' }).state, 'limited');
  assert.equal(gammaFeatureState(m, { status: 'loading', source: 'none', reason: '' }).state, 'limited');
  assert.equal(gammaFeatureState(m, { status: 'loading', source: 'cme', reason: 'no priced futures options with open interest yet' }).reason, 'Gamma / options: not ready yet — no priced futures options with open interest yet');
  // A source whose row allows gamma keeps the row's verdict without a result (Schwab: yes → enabled; Rithmic: conditional → limited).
  assert.equal(gammaFeatureState(capabilityMatrix('schwab', SPY, {}), null).state, 'enabled');
  assert.equal(gammaFeatureState(capabilityMatrix('rithmic', ES, {}), null).state, 'limited');
});

test('item 1 on the chart: a resolved result writes nothing, a pending answer writes nothing (loading), "unavailable" writes the plain-words warning', async () => {
  const m = capabilityMatrix('tradeonly', SPCX, {});
  let gex = { market: 'tradeonly|US:SPCX', source: 'schwab', status: 'ok', label: 'SPCX options (Schwab)', reason: '266 contracts', levels: [], profile: [] }, pending = true;
  const { c } = await chartWith({ inst: SPCX, id: 'tradeonly|US:SPCX', trades: [[1, 14066, 100, 1]], config: { gex: { enabled: true, mode: 'auto' } }, host: { capabilities: () => m, gex: () => gex, gexPending: () => pending } });
  redraw(c);
  assert.ok(!features(c).some(x => x.feature === 'gamma'), 'gamma is not disabled or limited with a resolved result');
  assert.ok(!drawn(c).some(t => t.startsWith('Disabled — Gamma')), 'no gamma warning on the plot');
  // The first seconds after opening: watching, no answer yet → loading (limited in the data, nothing on the plot). Before, the warning flashed.
  gex = null; redraw(c);
  assert.equal(features(c).find(x => x.feature === 'gamma')?.state, 'limited');
  assert.ok(!drawn(c).some(t => t.startsWith('Disabled — Gamma')), 'no flash of the warning while loading');
  // The service found no option source: the warning, in plain words.
  gex = { market: 'tradeonly|US:SPCX', source: 'none', status: 'unavailable', reason: 'no Schwab chain for SPCX', levels: [], profile: [] }; redraw(c);
  assert.equal(features(c).find(x => x.feature === 'gamma')?.state, 'disabled');
  assert.ok(drawn(c).some(t => t === 'Disabled — Gamma / options: not available for this market — no Schwab chain for SPCX.'), drawn(c).join('\n'));
  // Not watched at all: the source's own row, as before this change.
  gex = null; pending = false; redraw(c);
  assert.ok(drawn(c).some(t => t.startsWith('Disabled — Gamma / options needs option greeks / open interest.')), drawn(c).join('\n'));
});

// ---- Items 2, 8, 9: the Select instrument dialog ---------------------------------------------------------------------------

test('item 2: "Search unavailable: unsupported-on-tradeonly" becomes a plain sentence; other failures keep their message', async () => {
  const { searchUnavailableText } = await import('../src/desk/context.ts');
  assert.equal(searchUnavailableText('unsupported-on-tradeonly', 'tradeonly', false), 'Name search is not available on tradeonly: it looks up exact tickers only. Type the exact ticker (for example SPY).');
  assert.equal(searchUnavailableText('unsupported-on-tradeonly', 'tradeonly', true), 'Name search is not available on tradeonly: it looks up exact tickers only. The exact ticker shown above can be selected.');
  assert.equal(searchUnavailableText('timeout after 25000 ms', 'rithmic', false), 'Search unavailable: timeout after 25000 ms');
});
test('items 8 and 9: the CME product buttons apply to the futures exchanges only; the link note names the group', async () => {
  const { quickProductsShown, linkedNoteText, US_EQUITIES_NOTE } = await import('../src/desk/context.ts');
  assert.deepEqual([quickProductsShown('rithmic', 'CME'), quickProductsShown('sim', 'CBOT'), quickProductsShown('rithmic', 'US'), quickProductsShown('schwab', 'US'), quickProductsShown('schwab', 'CME')], [true, true, false, false, true]);
  assert.equal(US_EQUITIES_NOTE, 'US stocks and ETFs: type the exact ticker (for example SPY or SPCX). The futures product buttons apply to the CME exchanges.');
  assert.equal(linkedNoteText('green'), 'Selecting changes every linked panel (link group green): the other charts, the DOM, heatmap and gamma panels in that group switch to the same instrument.');
  assert.equal(linkedNoteText('none'), null); assert.equal(linkedNoteText(null), null); assert.equal(linkedNoteText(undefined), null);
});
test('items 2, 8, 9 in the dialog itself: Schwab → buttons hidden, US note shown; an adapter without name search → explained, exact ticker row kept; link note present', async () => {
  const { doc } = installFakeDom();
  doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const { DeskContext } = await import('../src/desk/context.ts');
  const calls = [];
  const conn = { request: async (op, args) => { calls.push([op, args]); if (op === 'search') throw Error('unsupported-on-tradeonly'); return {}; }, send() {} };
  const stores = { status: { sources: { tradeonly: { state: 'connected', adapter: { label: 'Stocks by trade (adapter)' } } } }, stores: new Map() };
  const ctx = new DeskContext(conn, stores);
  const pending = ctx.pickInstrument(doc, undefined, { linked: 'green' });
  await settle();
  const modal = doc.body.querySelector('.modal'); assert.ok(modal, 'the dialog is open');
  const quick = modal.querySelector('.pick-quick'), usNote = modal.querySelector('.pick-us-note'), [source] = modal.querySelectorAll('select');
  // Default source (the simulator here: Rithmic is not connected) on CME: the product buttons show, the US note does not.
  assert.equal(source.value, 'sim'); assert.equal(quick.style.display, ''); assert.equal(usNote.style.display, 'none');
  assert.equal(modal.querySelector('.pick-linked-note').textContent, 'Selecting changes every linked panel (link group green): the other charts, the DOM, heatmap and gamma panels in that group switch to the same instrument.');
  // Schwab chosen: exchange US, buttons hidden, note shown.
  source.value = 'schwab'; source.dispatchEvent({ type: 'change' });
  const exchange = modal.querySelectorAll('select')[1];
  assert.equal(exchange.value, 'US'); assert.equal(quick.style.display, 'none'); assert.equal(usNote.style.display, '');
  assert.equal(usNote.textContent, 'US stocks and ETFs: type the exact ticker (for example SPY or SPCX). The futures product buttons apply to the CME exchanges.');
  // An adapter source on US equities without name search. Typing SPY: the exact-ticker row is shown and selectable; the failed name search is explained, not "Search unavailable: unsupported-on-tradeonly".
  source.value = 'tradeonly'; source.dispatchEvent({ type: 'change' }); exchange.value = 'US';
  const query = modal.querySelector('input'); query.value = 'SPY'; query.dispatchEvent({ type: 'input' });
  await settle(350); await settle();
  assert.deepEqual(calls.map(x => x[0]), ['search']);
  const results = modal.querySelector('.pick-results');
  assert.equal(results.querySelector('.pick-row.typed b').textContent, 'SPY');
  assert.equal(results.querySelector('.pick-search-unavailable').textContent, 'Name search is not available on tradeonly: it looks up exact tickers only. The exact ticker shown above can be selected.');
  assert.ok(!results.textContent.includes('unsupported-on-tradeonly'));
  // Selecting the exact row chooses tradeonly|US:SPY.
  results.querySelector('.pick-row.typed').click();
  assert.equal(await pending, 'tradeonly|US:SPY');
  // Without a link group the dialog carries no link note.
  const again = ctx.pickInstrument(doc); await settle();
  const m2 = doc.body.querySelector('.modal'); assert.equal(m2.querySelector('.pick-linked-note'), null);
  m2.querySelectorAll('button').find(b => b.textContent === 'Cancel').click(); assert.equal(await again, null);
});

// ---- Item 5: the gamma panel's distance column names its reference --------------------------------------------------------
// Kevin's screenshots: the 144 wall read +304 then +299 ticks on one chain, because the distance is from the live print (140.96 /
// 141.01), not from the chain's underlying last (140.66). Correct, but the column said only "From last".

test('item 5: the levels table header reads "From live print" and its hover says the reference is the live print, not the chain\'s underlying last', async () => {
  const { doc, win } = installFakeDom(); win.performance = globalThis.performance;
  doc.addEventListener = () => {}; doc.removeEventListener = () => {};
  const proto = Object.getPrototypeOf(doc.body), qs = proto.querySelector;
  if (!proto.__lists) { proto.__lists = true; proto.querySelector = function (sel) { return sel.includes(',') ? sel.split(',').map(x => qs.call(this, x.trim())).find(Boolean) || null : qs.call(this, sel); }; }
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createGammaPanel, FROM_LIVE_PRINT, FROM_LIVE_PRINT_TITLE } = await import('../src/desk/panels/gamma-panel.ts');
  const id = 'tradeonly|US:SPCX';
  const store = { id, ready: true, inst: { symbol: 'SPCX', tickSize: 0.01, priceDecimals: 2, display: 'decimal', exchange: 'US' }, tape: new Tape(4), last: 14096 }; // live print 140.96
  const g = { market: id, source: 'schwab', status: 'ok', label: 'SPCX options (Schwab)', reason: '266 contracts', computedAt: 1, stamp: '1', underlying: 'SPCX', projectedTo: 'SPCX', spot: 140.7, ratio: 1,
    levels: [{ kind: 'callWall', label: 'Call wall', price: 144, source: 144 }], profile: [] };
  const stores = { status: { markets: [] }, stores: new Map([[id, store]]), gex: new Map([[id, g]]), conn: { request: async () => ({ buckets: [] }) },
    onStatus: fn => { fn({ markets: [] }); return () => {}; }, watch: () => ({ store, release() {} }), get: () => store, watchGex: () => () => {}, onGex: () => () => {}, requestChain: async () => null };
  const ctx = new DeskContext({ request: async () => ({}) }, stores);
  const p = createGammaPanel(ctx, { marketId: id, link: 'none' }, doc, () => {}); doc.body.append(p.element);
  for (let i = 0; i < 4; i++) { win.runFrames(performance.now()); await settle(); }
  const ths = p.element.querySelectorAll('th'), last = ths[ths.length - 1];
  assert.equal(ths.map(x => x.textContent).join('|'), 'Level|Price|Strike|From live print');
  assert.equal(FROM_LIVE_PRINT, 'From live print');
  assert.equal(last.getAttribute('title'), FROM_LIVE_PRINT_TITLE);
  assert.match(FROM_LIVE_PRINT_TITLE, /live print \(the last trade on the chart; on Schwab level 1, its last price\), not from the chain's underlying last/);
  // The distance itself is unchanged: 144.00 − 140.96 = 3.04 = +304 ticks from the live print (Kevin's first screenshot).
  assert.match(p.element.textContent, /\+304 ticks/);
  p.dispose();
});

// ---- Item 10: a price-only source (Schwab level 1) says why the volume pane and the session profile are empty -------------

test('item 10: on a Schwab chart the session profile is disabled with the DOM\'s sentence; the volume pane is not (2026-11-16: it draws Schwab\'s bar volume)', async () => {
  assert.deepEqual(FEATURES.volume, { label: 'Volume', any: ['trades', 'barHistory'] });
  const m = capabilityMatrix('schwab', SPY, {});
  const why = 'Schwab level 1 carries no individual trades: volume is the cumulative total.';
  assert.equal(m.get('trades').reason, why);
  const { c } = await chartWith({ inst: SPY, id: 'schwab|US:SPY', trades: [[1, 76265, 0, 0]], config: { panes: [{ study: 'volume', height: 0.16 }], profiles: [{ column: 'session', width: 90 }] }, host: { capabilities: () => m } });
  redraw(c);
  const f = features(c);
  assert.deepEqual(f.map(x => [x.feature, x.state, x.reason]).sort(), [['profile', 'disabled', 'Volume profile needs individual trades. Individual trades: ' + why]]);
  // On the plot the sentence may take two lines (this fixture's plot — 900 px less the axis and the 90 px profile column — holds about 120 characters a line); nothing is cut.
  const texts = c.calls.filter(x => x[0] === 'text' && (x[1].startsWith('Disabled — ') || /^[a-z(]/.test(x[1]))).map(x => [x[1], x[3]]);
  const lines = texts.map(x => x[0]);
  assert.equal(lines.filter(t => t.startsWith('Disabled — ')).length, 1);
  assert.equal(lines[0], 'Disabled — Volume profile needs individual trades. Individual trades: Schwab level 1 carries no individual trades: volume is the'); // the first line ends at the last whole word that fits
  assert.equal(lines[1], 'cumulative total.'); // the rest, whole, on line 2
  assert.ok(!drawn(c).some(t => t.startsWith('Disabled — Volume needs')));
  assert.deepEqual(texts.map(x => x[1]), texts.map((_, i) => 58 + 14 * i), 'one line under the other, 14 px apart');
  // A Schwab index has no prints anywhere: its row says so.
  assert.equal(capabilityMatrix('schwab', { key: 'US:$SPX', exchange: 'US', symbol: '$SPX', tickSize: 0.01, priceDecimals: 2, type: 'Index' }, {}).get('trades').reason, 'An index has no trades: Schwab sends its value (level 1) only.');
  // The same chart on a source with trades (simulator) writes nothing.
  const { c: d } = await chartWith({ trades: [[1, 100, 1, 1]], config: { panes: [{ study: 'volume', height: 0.16 }], profiles: [{ column: 'session', width: 90 }] }, host: { capabilities: () => capabilityMatrix('sim', ES, {}) } });
  redraw(d); assert.deepEqual(features(d).filter(x => x.state === 'disabled'), []); assert.ok(!drawn(d).some(t => t.startsWith('Disabled —')));
});

test('item 10: wrapLines splits at spaces into at most two lines and cuts the second with "…"', async () => {
  const { wrapLines } = await import('../src/desk/chart/series.ts');
  assert.deepEqual(wrapLines('short line', 20, 2), ['short line']);
  assert.deepEqual(wrapLines('one two three four five six', 10, 2), ['one two', 'three fou…']); // "three four" (10 characters) fills line 2; "five six" remains → the line is cut to 9 + "…"
  assert.deepEqual(wrapLines('one two three four', 10, 2), ['one two', 'three four']);
  assert.deepEqual(wrapLines('one two three four', 10, 1), ['one two t…']);
  assert.deepEqual(wrapLines('abcdefghijklmnop', 10, 2), ['abcdefghij', 'klmnop']); // a single word longer than a line is split
  assert.deepEqual(wrapLines('abcdefghijklmnop', 10, 1), ['abcdefghi…']);
  assert.deepEqual(wrapLines('', 10, 2), []);
});

// ---- Item 12: the heatmap on a Schwab market says it is not fed, instead of "Regime: no data (gap)" -------------------------

// The live cause (checked on the desk's read-only snapshot on November 2: the Schwab SPY book is "ready", so the hub samples heat
// columns from it): every one-second Schwab snapshot is a new book image, and the TD Regime tracker restarts on an image column
// (core/regime.mjs applyColumn: "a book image … the minute is no data"), so the regime can never form — "no data (gap)" for ever.

test('item 12: the depth row decides the sentence — no depth at all: not fed; Schwab snapshot books (2026-11-16: the regime forms on them), continuous, synthetic, unknown or replay: none', () => {
  const schwabBooks = capabilityMatrix('schwab', SPY, { level2: true, book: 'ready', books: { Q: { state: 'live', snapshots: 10, gapMs: 1000, levels: [8, 9] } } });
  assert.equal(schwabBooks.get('depth').state, 'conditional');
  // 2026-11-16: the hub no longer treats each one-second Schwab snapshot as a rebuild, so the regime is available there; the
  // strip's hover says what it is measured from (regimeBookNote), on the live books and on a recording of them alike.
  const note = 'Measured from Schwab\'s NYSE and Nasdaq books, which arrive as one snapshot a second (not the whole market): depth is what those two books show near the price, and book speed is the number of price levels that changed from one snapshot to the next.';
  assert.equal(regimeUnavailableText(schwabBooks), null); assert.equal(regimeBookNote(schwabBooks), note);
  assert.equal(regimeBookNote(capabilityMatrix('replay-1', SPY, {}, 'schwab')), note);
  for (const other of [capabilityMatrix('rithmic', ES, { book: 'ready' }), capabilityMatrix('replay-1', ES, {}, 'rithmic'), capabilityMatrix('sim', ES, {}), capabilityMatrix('schwab', SPY, {}), capabilityMatrix('schwab', SPY, { level2: false }), capabilityMatrix('tradeonly', SPCX, {}), null]) assert.equal(regimeBookNote(other), null);
  assert.equal(regimeUnavailableText(capabilityMatrix('tradeonly', SPCX, {})), 'Heatmap: not fed on this source — This source has no market by price: no DOM, heatmap or absorption signal on this source.');
  assert.equal(regimeUnavailableText(capabilityMatrix('rithmic', ES, {})), null); // entitlement: the book may arrive
  assert.equal(regimeUnavailableText(capabilityMatrix('rithmic', ES, { book: 'ready' })), null);
  assert.equal(regimeUnavailableText(capabilityMatrix('sim', ES, {})), null);
  assert.equal(regimeUnavailableText(capabilityMatrix('schwab', SPY, {})), null); // depth not known yet: no claim
  assert.equal(regimeUnavailableText(capabilityMatrix('replay-1', SPY, {}, 'schwab')), null); // a Schwab recording replays as live: the regime forms
  assert.equal(regimeUnavailableText(capabilityMatrix('replay-1', ES, {}, 'rithmic')), null); // recorded continuous depth: the coverage label says what the recording holds
  assert.equal(regimeUnavailableText(null), null);
});

test('item 12 on the heatmap chart: Schwab SPY columns as the hub now sends them (no image mark on the routine snapshots) form a regime label, with what it is measured from in the strip hover; a book rebuilt at every column still reads "no data (gap)"; the simulator keeps "Regime: …"', async () => {
  const m = capabilityMatrix('schwab', SPY, { level2: true, book: 'ready' });
  const { readHeatSettings } = await import('../src/core/heat-view.mjs');
  const heat = { ...readHeatSettings({ enabled: true }).settings, enabled: true, regime: true };
  // Three minutes of coarse columns (one every 2 s, as the hub samples), every one carrying a book image (i = 1: a QI snapshot arrived).
  const t0 = T0 / 1000, columns = withImages => { const out = []; for (let t = t0; t < t0 + 3 * 60000; t += 2000) out.push({ t, k: 1, r: [76260, 500, 0, 76270, 0, 500], e: 4, ...(withImages ? { i: 1 } : {}) }); return out; };
  const open = async (cols, mx) => chartWith({ inst: SPY, id: 'schwab|US:SPY', trades: [[1, 76265, 0, 0]], config: { style: 'heatmap', spec: { kind: 'time', seconds: 15 }, heatmap: heat, profiles: [{ column: 'book', width: 110 }] },
    store: { coarse: cols, coarseBase: 0, coarseRes: 2000 }, host: { capabilities: () => mx, dataClockUs: () => (cols[cols.length - 1].t + 500) * 1000 } });
  const { c } = await open(columns(true), m);
  for (let i = 0; i < 4; i++) redraw(c); // a long column run is applied over several frames
  // A book that really is rebuilt at every column (an image mark on each): the regime restarts each time and says so in its own
  // words. Before 2026-11-16 the hub marked every one-second Schwab snapshot like this, and the chart wrote "not available on
  // Schwab books" (later nothing) instead; that sentence is gone with its cause.
  assert.equal(c.regimeNow().ds.state, 'NO DATA');
  assert.equal(c.regimeNow().label, 'Regime: no data (gap)');
  assert.ok(!c.markerSpans(c.bars.length - 1).some(([, t]) => /not available on Schwab books/.test(String(t))));
  // The Schwab market as the hub now samples it — no image mark on the routine snapshots: the regime tracker works, its own
  // label is in the status line, and the strip's hover adds what it is measured from.
  const { c: n } = await open(columns(false), m);
  for (let i = 0; i < 4; i++) redraw(n);
  assert.notEqual(n.regimeNow().ds.state, 'NO DATA'); assert.match(n.regimeNow().label, /^Regime/);
  assert.deepEqual(n.markerSpans(n.bars.length - 1).filter(([k]) => k === 'dim chart-regime').map(([, t]) => t), [n.regimeNow().label]);
  assert.equal(n.regimeNow().hover, n.regimeNow().label + ' — Measured from Schwab\'s NYSE and Nasdaq books, which arrive as one snapshot a second (not the whole market): depth is what those two books show near the price, and book speed is the number of price levels that changed from one snapshot to the next.');
  // No columns at all: the regime still classifies from the prints (range-only), and that label stands — on a Schwab market
  // before its first snapshot, and on a trade-only source, which never has depth (Codex thread on PR #129: the range-only readout is kept).
  const { c: e } = await chartWith({ inst: SPY, id: 'schwab|US:SPY', trades: [[1, 76265, 0, 0]], config: { style: 'heatmap', spec: { kind: 'time', seconds: 15 }, heatmap: heat }, host: { capabilities: () => m } });
  redraw(e); assert.notEqual(e.regimeNow().ds.state, 'NO DATA'); assert.match(e.regimeNow().label, /^Regime: stale — no prints for over 1 min · range only \(no book\)$/); // one print long ago: the range-only stale label, not the sentence
  // A trade-only source at 10:00 CDT (US market open): 14 minutes of prints every 10 s form a range-only regime at a data clock 2 s after the last print.
  const am = capabilityMatrix('tradeonly', SPCX, {}), T1 = us('2026-10-07T15:00:00Z'), prints = []; for (let sec = 0; sec <= 840; sec += 10) prints.push([sec, 14066 + (sec % 3), 100, sec % 20 ? 1 : -1]);
  const heatCfg = { style: 'heatmap', spec: { kind: 'time', seconds: 15 }, heatmap: heat };
  const { c: al } = await chartWith({ inst: SPCX, id: 'tradeonly|US:SPCX', t0: T1, trades: prints, config: heatCfg, host: { capabilities: () => am, dataClockUs: () => T1 + 842e6 } });
  for (let i = 0; i < 4; i++) redraw(al);
  assert.equal(al.regimeNow().ds.state, 'CURRENT'); assert.match(al.regimeNow().label, /^Regime \w+ · range only \(no book\)$/); assert.ok(!/not fed/.test(al.regimeNow().label));
  // A thin ticker: prints in minutes 0–4, none in minute 5, one print at 6:10 → the regime's own "no data (gap)" label, not the heatmap sentence (a print-less minute is not a feed problem).
  const thin = []; for (let sec = 0; sec < 300; sec += 10) thin.push([sec, 14066, 100, 1]); thin.push([370, 14068, 100, 1]);
  const { c: th } = await chartWith({ inst: SPCX, id: 'tradeonly|US:SPCX', t0: T1, trades: thin, config: heatCfg, host: { capabilities: () => am, dataClockUs: () => T1 + 372e6 } });
  for (let i = 0; i < 4; i++) redraw(th);
  assert.equal(th.regimeNow().ds.state, 'NO DATA'); assert.equal(th.regimeNow().label, 'Regime: no data (gap) · range only (no book)');
  // A trade-only source with no print at all: the regime genuinely has no data → the reason (no market by price on this source).
  const { c: a0 } = await chartWith({ inst: SPCX, id: 'tradeonly|US:SPCX', trades: [], config: { style: 'heatmap', spec: { kind: 'time', seconds: 15 }, heatmap: heat }, host: { capabilities: () => am } });
  redraw(a0); assert.equal(a0.regimeNow().ds.state, 'NO DATA');
  assert.equal(a0.regimeNow().label, 'Heatmap: not fed on this source — This source has no market by price: no DOM, heatmap or absorption signal on this source.');
  const { c: d } = await chartWith({ trades: [[1, 100, 1, 1]], config: { style: 'heatmap', spec: { kind: 'time', seconds: 15 }, heatmap: heat }, host: { capabilities: () => capabilityMatrix('sim', ES, {}) } });
  redraw(d); assert.match(d.regimeNow().label, /^Regime/);
  // A replay recorded from Schwab behaves as live: with the snapshot columns the regime's own label and the same hover note; with
  // no column at all (a recording from before the books were recorded) the regime label stays, next to the plot's own "no depth recorded" shading.
  const rm = capabilityMatrix('replay-1', SPY, {}, 'schwab');
  const { c: rp } = await chartWith({ inst: SPY, id: 'replay-1|US:SPY', trades: [[1, 76265, 0, 0]], config: { style: 'heatmap', spec: { kind: 'time', seconds: 15 }, heatmap: heat },
    store: { coarse: columns(false), coarseBase: 0, coarseRes: 2000 }, host: { capabilities: () => rm, dataClockUs: () => (t0 + 3 * 60000 - 2000 + 500) * 1000 } });
  for (let i = 0; i < 4; i++) redraw(rp); assert.match(rp.regimeNow().label, /^Regime/); assert.notEqual(rp.regimeNow().ds.state, 'NO DATA'); assert.match(rp.regimeNow().hover, / — Measured from Schwab's NYSE and Nasdaq books/);
  const { c: r0 } = await chartWith({ inst: SPY, id: 'replay-1|US:SPY', trades: [[1, 76265, 0, 0]], config: { style: 'heatmap', spec: { kind: 'time', seconds: 15 }, heatmap: heat }, host: { capabilities: () => rm } });
  redraw(r0); assert.match(r0.regimeNow().label, /^Regime/);
});

// ---- Item 15: a sub-minute chart takes the same previous-close reference as the minute charts ------------------------------
// Kevin's screen: the ESZ6 15-second heatmap chart said "prev close: not loaded" while the 5-minute chart showed "vs prev close
// 7614.50 (10-30)". Cause: a 15-second chart requested no history at all (a minute row cannot be split into its bars), so no
// earlier session was loaded. Now it asks for the same 1-minute rows and keeps them for the readout only.

const row = (iso, o, h, l, c, v = 10) => ['BAR', 'x', 'k', 'minute', us(iso), us(iso) + 60e6, o, h, l, c, v, 5, 4, 6, c, null, iso.slice(0, 10).replace(/-/g, ''), null];
// The previous ETH session (2026-10-05 17:00 → 2026-10-06 16:00 CDT): its last two minutes, closing 7614.50 at 15:59 CDT (20:59Z).
const PREV_ROWS = [row('2026-10-06T20:58:00Z', 7614.00, 7614.50, 7613.75, 7614.25), row('2026-10-06T20:59:00Z', 7614.25, 7614.75, 7614.00, 7614.50)];

test('item 15: a 15-second chart asks for the 1-minute history (same window), draws none of it, and shows the same "vs prev close" as the 5-minute chart', async () => {
  const asked = [];
  let resolveRows; const rows = new Promise(r => { resolveRows = r; });
  const host = { requestHistory: (store, days, seconds, endS, opts) => { asked.push([days, seconds, endS, opts]); return rows; } };
  // Today's prints at 7615.00 (tick 30460): 2 ticks above 7614.50 (tick 30458) → +0.50, +0.01 % (2 ÷ 30458 = 0.0066 %).
  const { c } = await chartWith({ trades: [[1, 30460, 1, 1], [20, 30460, 1, -1]], config: { spec: { kind: 'time', seconds: 15 }, historyDays: 3 }, host });
  assert.deepEqual(asked.map(a => [a[0], a[1], a[3]]), [[3, 60, { profile: false }]], 'one request: 3 days of 1-minute rows, without per-price profiles');
  assert.ok(c.markerSpans(c.bars.length - 1).some(([k, t]) => k === 'dim chart-prevclose' && t === 'prev close: not loaded'), 'before the rows arrive: not loaded');
  resolveRows(PREV_ROWS); await settle(); redraw(c);
  const n = c.bars.length;
  assert.ok(c.bars.every(b => !b.history), 'no minute bar is drawn among the 15-second bars');
  assert.deepEqual(c.refHistory.map(b => Object.keys(b).sort()), [['close', 'history', 'start', 'trades'], ['close', 'history', 'start', 'trades']], 'only start and close are kept per minute, no per-price profile');
  const pc = c.markerSpans(n - 1).find(([k]) => k === 'dim chart-prevclose');
  assert.equal(pc[1], 'vs prev close 7614.50 (10-06): +0.50 (+0.01%)');
  // The 5-minute chart of the same instrument on the same rows (its ordinary history path) names the same reference.
  const { c: five } = await chartWith({ trades: [[1, 30460, 1, 1]], config: { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, host: { requestHistory: async () => PREV_ROWS } });
  await settle(); redraw(five);
  const pc5 = five.markerSpans(five.bars.length - 1).find(([k]) => k === 'dim chart-prevclose');
  assert.equal(pc5[1], pc[1]);
  assert.ok(five.bars.some(b => b.history), 'the 5-minute chart draws its history bars as before');
  // "History days" set to 0 afterwards: the reference goes with the history (a minute chart would say not loaded too).
  c.setConfig({ historyDays: 0 }); redraw(c);
  assert.ok(c.markerSpans(c.bars.length - 1).some(([k, t]) => k === 'dim chart-prevclose' && t === 'prev close: not loaded'));
  assert.equal(c.refHistory.length, 0);
  // A US stock with a 2-for-1 split ex today (the chart's corporate actions, default mode 'splits'): the 15-second chart's reference is
  // split-adjusted like the 5-minute chart's — the previous close 200.00 reads 100.00 on both (tick 0.01: 10,000 ticks); today's
  // print 101.00 is +1.00 (+1.00 %) against it.
  const XYZ = { key: 'US:XYZ', exchange: 'US', symbol: 'XYZ', tickSize: 0.01, priceDecimals: 2, pointValue: 1, currency: 'USD' }, TX = us('2026-09-01T14:00:00Z');
  const xrow = (iso, px) => ['BAR', 'x', 'k', 'minute', us(iso), us(iso) + 60e6, px, px, px, px, 10, 5, 4, 6, px, null, iso.slice(0, 10).replace(/-/g, ''), null];
  const xrows = [xrow('2026-08-31T19:58:00Z', 199.5), xrow('2026-08-31T19:59:00Z', 200)], split = [{ type: 'split', symbol: 'XYZ', exDate: '2026-09-01', ratio: 2 }];
  const xhost = { requestHistory: async () => xrows, corporateActions: () => split };
  const { c: x15 } = await chartWith({ inst: XYZ, id: 'tradeonly|US:XYZ', t0: TX, trades: [[1, 10100, 1, 1]], config: { spec: { kind: 'time', seconds: 15 }, historyDays: 3 }, host: xhost });
  const { c: x5 } = await chartWith({ inst: XYZ, id: 'tradeonly|US:XYZ', t0: TX, trades: [[1, 10100, 1, 1]], config: { spec: { kind: 'time', seconds: 300 }, historyDays: 3 }, host: xhost });
  await settle(); redraw(x15); redraw(x5);
  const px15 = x15.markerSpans(x15.bars.length - 1).find(([k]) => k === 'dim chart-prevclose')[1], px5 = x5.markerSpans(x5.bars.length - 1).find(([k]) => k === 'dim chart-prevclose')[1];
  assert.equal(px15, 'vs prev close 100.00 (08-31): +1.00 (+1.00%)'); assert.equal(px5, px15);
  // Adjustment turned off on the 15-second chart: the raw previous close, without a new request.
  x15.setConfig({ corporate: 'off' }); redraw(x15);
  assert.equal(x15.markerSpans(x15.bars.length - 1).find(([k]) => k === 'dim chart-prevclose')[1], 'vs prev close 200.00 (08-31): −99.00 (−49.50%)');
  // A chart with no history window asks nothing (as before).
  const asked0 = [];
  await chartWith({ trades: [[1, 30460, 1, 1]], config: { spec: { kind: 'time', seconds: 15 }, historyDays: 0 }, host: { requestHistory: async (...a) => { asked0.push(a); return []; } } });
  assert.equal(asked0.length, 0);
});

test('item 15: prevSessionCloseFrom takes the newest earlier-session bar before the chart bar, and nothing from the same session', async () => {
  const { prevSessionCloseFrom } = await import('../src/desk/chart/series.ts');
  const { historyBars } = await import('../src/desk/bars.ts');
  const ref = historyBars([...PREV_ROWS, row('2026-10-07T13:30:00Z', 7620, 7621, 7619, 7620.75)], 0.25, 60, segmentStart('CME', T0 / 1000) * 1000);
  const sessionOf = usv => segmentStart('CME', usv / 1000);
  const bar = { start: T0, trades: 1, history: false, close: 30460 };
  const got = prevSessionCloseFrom(ref, bar, sessionOf);
  assert.equal(got.tick, 30458); assert.equal(got.bar.start, us('2026-10-06T20:59:00Z')); // not the 13:30Z row of today's session
  assert.equal(prevSessionCloseFrom([], bar, sessionOf), null);
  assert.equal(prevSessionCloseFrom(ref, { start: us('2026-10-06T20:30:00Z'), trades: 1, close: 1 }, sessionOf), null, 'bars of the same session before it are not a previous close');
});

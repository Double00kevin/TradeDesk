// Reference step 10a (F17.01, F17.02, F17.03, F17.05, F18.05, F01), checked against hand-worked values: contract
// identity and expiry (with year ambiguity and expired contracts), the picker never resolving an ambiguous text, exact
// fractional / variable tick math, tick values, the capability matrix with disabled-feature reasons, overlay scales with
// their mappings, and option contract policy. Rules: docs/REFERENCE.md.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { installFakeDom } from './helpers/fake-dom.mjs';
import { makeInstrument } from '../src/core/instrument.mjs';
import { exactText } from '../src/instruments.mjs';
import { contractInfo, estimateLastTradeDate, listContracts, annotateResults, decideTyped, tickBandsFromIncrements, tickTable, ticksBetween, stepTicks, onGrid,
  tickValue, notional, formatMoney, formatFraction, parsePrice, formatExact, quantityUnit, instrumentSpec, referenceDate } from '../src/core/reference.mjs';
import { capabilityMatrix, featureState, capabilityCode, assetClass } from '../src/core/capabilities.mjs';
import { overlay, commonAnchor } from '../src/core/overlay.mjs';
import { optionPolicy, expiredAt } from '../src/core/contract-policy.mjs';

const today = new Date('2026-10-22T12:00:00Z');
const r9 = rows => rows.map(r => r.map(v => v == null ? null : +v.toFixed(9)));
/** The fake DOM supports simple selectors only; the dialog focuses 'input,select,button.primary' (a selector list). */
function allowSelectorLists(doc) {
  const proto = Object.getPrototypeOf(doc.body), qs = proto.querySelector;
  if (!proto.__lists) { proto.__lists = true; proto.querySelector = function (sel) { return sel.includes(',') ? sel.split(',').map(x => qs.call(this, x.trim())).find(Boolean) || null : qs.call(this, sel); }; }
  doc.addEventListener = () => {}; doc.removeEventListener = () => {};
}

test('F17.01 last trading days: each built-in rule on a hand-checked month (weekdays only)', () => {
  // Dec 2026: the 1st is a Tuesday; Nov 2026: the 1st is a Sunday, the 25th a Wednesday.
  const want = {
    'ES 2026-12': '2026-12-18', // third Friday: Dec 4, 11, 18
    'CL 2026-12': '2026-11-20', // 25 Nov (Wed) − 3 business days: 24, 23, 20
    'MCL 2026-12': '2026-11-19', // one business day before CL
    'CL 2027-01': '2026-12-22', // 25 Dec is a Friday (a weekday here: no holiday calendar) − 3: 24, 23, 22
    'NG 2026-12': '2026-11-26', // 1 Dec (Tue) − 3 business days: 30, 27, 26
    'RB 2026-12': '2026-11-30', // last business day of November
    'GC 2026-12': '2026-12-29', // third-last business day: 31, 30, 29
    'ZT 2026-12': '2026-12-31', 'ZN 2026-12': '2026-12-22', // last business day 31 Dec (Thu); − 7: 30, 29, 28, 25, 24, 23, 22
    'ZC 2026-12': '2026-12-14', // business day before the 15th (Tue)
    '6E 2026-12': '2026-12-14', '6C 2026-12': '2026-12-15', // third Wednesday 16 Dec − 2 / − 1
    'BTC 2026-10': '2026-10-30', // last Friday
    'FGBL 2026-12': '2026-12-08', // delivery 10 Dec (Thu) − 2 exchange days
  };
  for (const [k, v] of Object.entries(want)) { const [root, ym] = k.split(' '); assert.equal(estimateLastTradeDate(root, +ym.slice(0, 4), +ym.slice(5, 7)), v, k); }
  assert.equal(estimateLastTradeDate('XYZ', 2026, 12), null);
});

test('F17.01 exact contracts: one-digit years, expired contracts, ambiguity, reference data and unknown venues', () => {
  const es = contractInfo('ESZ6', { exchange: 'CME', today });
  assert.equal(es.status, 'resolved'); assert.equal(es.label, 'Dec 2026'); assert.equal(es.expiry, '2026-12-18'); assert.match(es.expiryBasis, /estimated/);
  // ESU6 expired on 18 Sep 2026; ES is not listed ten years out, so it is just expired (history and replay only).
  const u6 = contractInfo('ESU6', { exchange: 'CME', today }); assert.equal(u6.status, 'expired'); assert.equal(u6.year, 2026);
  // ESH4: March 2034 is beyond ES's listing horizon → March 2024, expired.
  assert.equal(contractInfo('ESH4', { exchange: 'CME', today }).label, 'Mar 2024');
  // CLZ5: Dec 2025 (expired 20 Nov 2025) and Dec 2035 (crude lists ten years ahead) share the symbol → ambiguous.
  const cl = contractInfo('CLZ5', { exchange: 'NYMEX', today });
  assert.equal(cl.status, 'ambiguous'); assert.deepEqual(cl.candidates.map(c => c.label), ['Dec 2025', 'Dec 2035']);
  // Reference data settles it and replaces the estimate.
  const cl35 = contractInfo('CLZ5', { exchange: 'NYMEX', ref: { expiration: '20351119' }, today });
  assert.equal(cl35.status, 'resolved'); assert.equal(cl35.label, 'Dec 2035'); assert.equal(cl35.expiry, '2035-11-19'); assert.equal(cl35.expiryBasis, 'reference data');
  assert.equal(contractInfo('CLZ5', { exchange: 'NYMEX', ref: { expiration: '20251120' }, today }).status, 'expired');
  // A two-digit year is exact; NGZ6 → the live 2026 contract, not 2016 or 2036.
  assert.equal(contractInfo('CLZ25', { exchange: 'NYMEX', today }).status, 'expired');
  assert.equal(contractInfo('NGZ6', { exchange: 'NYMEX', today }).label, 'Dec 2026');
  // Product codes and unknown symbols are never contracts; a wrong or unknown venue is reported, never remapped.
  assert.equal(contractInfo('NQ', { exchange: 'CME', today }).status, 'ambiguous');
  assert.equal(contractInfo('HELLO', { exchange: 'CME', today }).status, 'unknown');
  assert.match(contractInfo('ESZ6', { exchange: 'CBOT', today }).warnings.join(' '), /lists ES on CME, not CBOT/);
  assert.match(contractInfo('ESZ6', { exchange: 'XEUR', today }).warnings.join(' '), /Unknown exchange XEUR/);
  const unknownRoot = contractInfo('QQQZ6', { exchange: 'CME', today }); assert.equal(unknownRoot.expiry, null); assert.match(unknownRoot.warnings.join(' '), /not in the built-in table/);
  assert.equal(referenceDate('20260230'), null); assert.equal(referenceDate('2026-12-18 13:30'), '2026-12-18');
});

test('F17.01 contract browsing: cycle months with the latest expired one first and the front marked', () => {
  assert.deepEqual(listContracts('ES', { today, count: 3 }).map(c => [c.symbol, c.expiry, c.expired, c.front]),
    [['ESU6', '2026-09-18', true, false], ['ESZ6', '2026-12-18', false, true], ['ESH7', '2027-03-19', false, false], ['ESM7', '2027-06-18', false, false]]);
  // Crude expires the month before: on 22 Oct the November contract (CLX6, 20 Oct) has just expired; December is front.
  assert.deepEqual(listContracts('CL', { today, count: 2 }).map(c => [c.symbol, c.expiry, c.front]), [['CLX6', '2026-10-20', false], ['CLZ6', '2026-11-20', true], ['CLF7', '2026-12-22', false]]);
  assert.deepEqual(listContracts('NOPE', { today }), []);
});

test('F17.01 search: asset, venue and contract on every row; exact first, expired last; typed text never silently resolved', () => {
  const rows = [
    { exchange: 'CME', symbol: 'ESH7', description: 'E-mini S&P 500 Mar 2027', product: 'ES', type: 'Future', expiration: '20270319' },
    { exchange: 'CME', symbol: 'ESU6', description: 'E-mini S&P 500 Sep 2026', product: 'ES', type: 'Future', expiration: '20260918' },
    { exchange: 'CME', symbol: 'ESZ6', description: 'E-mini S&P 500 Dec 2026', product: 'ES', type: 'Future', expiration: '20261218' },
    { exchange: 'CME', symbol: 'ESZ6 C7000', description: 'Call', product: 'ES', type: 'Future Option', expiration: '20261218', putCall: 'C', strike: 7000 },
  ];
  const a = annotateResults(rows, 'esz6', { today });
  assert.deepEqual(a.map(r => r.symbol), ['ESZ6', 'ESZ6 C7000', 'ESH7', 'ESU6']);
  assert.deepEqual([a[0].asset, a[0].venue, a[0].contract, a[0].exact], ['Future', 'CME', 'Dec 2026', true]);
  assert.equal(a[1].asset, 'Option on future'); assert.match(a[1].contract, /C 7000 exp 2026-12-18/); assert.equal(a[3].expired, true);
  // Typed text: only one exact contract resolves.
  assert.equal(decideTyped('ESZ6', 'CME', [], { today }).status, 'resolved');
  assert.equal(decideTyped('NQ', 'CME', [], { today }).status, 'ambiguous');
  assert.equal(decideTyped('CLZ5', 'NYMEX', [], { today }).status, 'ambiguous');
  assert.equal(decideTyped('FOO', 'CME', [], { today }).status, 'unknown');
  assert.equal(decideTyped('AAPL', 'US', [], { today }).status, 'resolved');
  const twoVenues = [{ exchange: 'CME', symbol: 'BTCZ6', type: 'Future' }, { exchange: 'CFE', symbol: 'BTCZ6', type: 'Future' }];
  const d = decideTyped('BTCZ6', 'CME', twoVenues, { today }); assert.equal(d.status, 'ambiguous'); assert.match(d.reason, /CME and CFE/);
  assert.equal(annotateResults(twoVenues, 'BTCZ6', { today })[0].ambiguous, true);
  // An expired exact contract can be chosen (history/replay) but says so.
  const ex = decideTyped('ESU6', 'CME', [], { today }); assert.equal(ex.status, 'resolved'); assert.match(ex.reason, /expired/);
});

test('F17.01 picker (actual dialog code): a product code or ambiguous text typed and confirmed is not selected', async () => {
  const { doc } = installFakeDom(); allowSelectorLists(doc);
  const { DeskContext } = await import('../src/desk/context.ts');
  const searches = [];
  const conn = { request: async (op, m) => { if (op === 'search') { searches.push(m.text); return { results: m.text === 'BTCZ6' ? [{ exchange: 'CME', symbol: 'BTCZ6', type: 'Future' }, { exchange: 'CFE', symbol: 'BTCZ6', type: 'Future' }] : [] }; } throw Error('offline'); } };
  const ctx = new DeskContext(conn, { status: { sources: {} } });
  const run = async (text, wait = false) => {
    const p = ctx.pickInstrument(doc, 'sim|CME:ESZ6');
    doc.querySelectorAll('.pick-top select')[1].value = 'CME'; // the fake <select> has no default value; a browser's is its first option
    const input = doc.querySelector('.pick-top input'); input.value = text; input.dispatchEvent({ type: 'input' });
    if (wait) await new Promise(r => setTimeout(r, 380));
    const toastsBefore = doc.querySelectorAll('.toast').length;
    doc.querySelector('.modal-shade .btn.primary').click();
    const id = await p; return { id, toast: doc.querySelectorAll('.toast').slice(toastsBefore).map(t => t.textContent).join(' ') };
  };
  let r = await run('NQ'); assert.equal(r.id, null); assert.match(r.toast, /Not selected — NQ is a product code/);
  r = await run('ESZ6'); assert.equal(r.id, 'sim|CME:ESZ6');
  r = await run('CLZ5'); assert.equal(r.id, null); assert.match(r.toast, /Dec 2025 \(expired\) or Dec 2035/);
  r = await run('BTCZ6', true); assert.equal(r.id, null); assert.match(r.toast, /listed on CME and CFE/); assert.ok(searches.includes('BTCZ6'));
  // Browsing a product lists its contracts with last trading days; clicking one selects that exact contract.
  const p = ctx.pickInstrument(doc, 'sim|CME:ESZ6'), sel = doc.querySelectorAll('.pick-top select')[2];
  sel.value = 'ZN'; sel.dispatchEvent({ type: 'change' });
  const rows = doc.querySelectorAll('.pick-results .pick-row'), front = rows.filter(r => / · front/.test(r.textContent));
  assert.equal(rows.length, 9); assert.match(rows[0].textContent, / · expired/); assert.equal(front.length, 1);
  assert.match(front[0].textContent, /^ZN[HMUZ]\d10-Year T-Note · \w{3} \d{4}Future · CBOT · last trade \d{4}-\d{2}-\d{2} \(est\.\) · front/);
  const sym = front[0].textContent.slice(0, 4); front[0].click(); assert.equal(await p, 'sim|CBOT:' + sym);
});

test('F17.02/F01 exact tick math: fractional treasuries, CL, 6E, variable-tick options; tick values; no rounding', () => {
  const zn = makeInstrument('CBOT', 'ZNZ6'), zt = makeInstrument('CBOT', 'ZTZ6'), zf = makeInstrument('CBOT', 'ZFZ6'), cl = makeInstrument('NYMEX', 'CLZ6'), e6 = makeInstrument('CME', '6EZ6');
  // Tick values (tick × point value): ZN 1/64 × 1,000; ZT 1/256 × 2,000; ZF 1/128 × 1,000; CL 0.01 × 1,000; 6E 0.00005 × 125,000; 6J 0.0000005 × 12,500,000; FDAX 0.5 × 25 EUR.
  assert.deepEqual([zn, zt, zf, cl, e6, makeInstrument('CME', '6JZ6'), makeInstrument('CME', 'ESZ6'), makeInstrument('COMEX', 'SIZ6'), makeInstrument('NYMEX', 'RBZ6')].map(i => exactText(tickValue(i))), ['15.625', '7.8125', '7.8125', '10', '6.25', '6.25', '12.5', '25', '4.2']);
  assert.equal(formatMoney(tickValue(makeInstrument('EUREX', 'FDAXZ6')), 'EUR'), '€12.50'); assert.equal(formatMoney(tickValue(zn)), '$15.625');
  // ZN: 112'00 → 112'16.5 is 16.5/32 = 33/64 → 33 ticks; typed forms all parse to the same exact price.
  for (const t of ["112'16.5", "112'165", "112-16+", '112.515625']) { const p = parsePrice(t, zn); assert.equal(p.text, '112.515625', t); assert.equal(p.onGrid, true); }
  assert.equal(ticksBetween(tickTable(zn), '112', '112.515625'), 33);
  assert.equal(parsePrice('112.51', zn).onGrid, false); // off-grid stays off-grid: never rounded to 112'16.5
  assert.throws(() => stepTicks(tickTable(zn), '112.51', 1), /Off-grid price 112.51: not rounded/);
  assert.throws(() => parsePrice("112'33", zn), /below 32/);
  // ZT quarter/eighth 32nds: 108'08.375 = CME compact 108'083; ZF 108'08.75 = 108'087.
  assert.equal(formatFraction(108 + 8.375 / 32, 'treasury'), "108'08.375"); assert.equal(formatFraction(108 + 8.375 / 32, 'treasury', { compact: true }), "108'083");
  assert.equal(parsePrice("108'087", zf).text, '108.2734375'); assert.equal(parsePrice("108'083", zt).onGrid, true);
  assert.equal(formatFraction('-0.5'), "-0'16"); assert.equal(formatFraction('445.25', 'eighths'), "445'2");
  assert.equal(parsePrice("445'2", makeInstrument('CBOT', 'ZCZ6')).text, '445.25');
  assert.throws(() => parsePrice("71'2", cl), /quoted in decimals/);
  // CL 71.23 → 70.98 = −25 ticks; 2 contracts' notional at 71.23 = 142,460 USD; 6E 1.08500 → 1.08750 = 50 ticks.
  assert.equal(ticksBetween(tickTable(cl), '71.23', '70.98'), -25); assert.equal(formatMoney(notional(cl, '71.23', 2)), '$142,460.00');
  assert.equal(ticksBetween(tickTable(e6), '1.085', '1.0875'), 50); assert.equal(formatExact('1.085', e6), '1.08500');
  assert.equal(formatExact('112.515625', zn), "112'16.5");
  // Variable tick (PriceIncr rows as the bridge sends them): 0.05 below 5.00, 0.25 from 5.00 (option premium tiers).
  const bands = tickBandsFromIncrements([[0, 'GreaterThanOrEqualTo', 5, 'LessThan', 0.05, 2], [5, 'GreaterThanOrEqualTo', 1.7976931348623157e308, 'LessThan', 0.25, 2]]);
  assert.equal(bands.length, 2); assert.equal(bands[1].to, null);
  assert.equal(ticksBetween(bands, '4.00', '6.00'), 24); // 20 × 0.05 + 4 × 0.25
  assert.equal(ticksBetween(bands, '6.00', '4.00'), -24);
  assert.equal(exactText(stepTicks(bands, '5.00', -1)), '4.95'); assert.equal(exactText(stepTicks(bands, '4.95', 2)), '5.25');
  assert.equal(onGrid(bands, '5.10'), false); assert.equal(onGrid(bands, '4.10'), true);
  const opt = { ...makeInstrument('CME', 'ESZ6 C7000', { pointValue: 50, type: 'Future Option', putCall: 'C', strike: 7000 }), tickBands: bands };
  assert.equal(exactText(tickValue(opt, '4.00')), '2.5'); assert.equal(exactText(tickValue(opt, '12.00')), '12.5');
  assert.equal(formatMoney('-1234567.5'), '−$1,234,567.50');
  // Quantity units: contracts for futures/options, shares for stocks (round lot 100).
  assert.equal(quantityUnit(cl).unit, 'contracts'); assert.equal(quantityUnit(makeInstrument('US', 'AAPL')).unit, 'shares'); assert.equal(quantityUnit(makeInstrument('US', 'AAPL')).roundLot, 100);
  const spec = instrumentSpec(zn, { today }); assert.equal(spec.tickValue, '15.625'); assert.equal(spec.contract.expiry, '2026-12-22'); assert.match(spec.basis, /built-in/);
  assert.match(instrumentSpec(makeInstrument('CME', 'QQQZ6'), { today }).basis, /no reference data yet/);
});

test('F17.03 capability matrix: provider facts, observed refusals and disabled-feature reasons', () => {
  const es = makeInstrument('CME', 'ESZ6'), aapl = makeInstrument('US', 'AAPL', { type: 'Stock' });
  const r = capabilityMatrix('rithmic', es);
  assert.equal(capabilityCode(r), 'TSQdmHg');
  assert.equal(featureState(r, 'footprint').state, 'enabled');
  assert.equal(featureState(r, 'dom').state, 'limited'); assert.match(featureState(r, 'dom').reason, /depth entitlement/);
  // Observed: R|Trader Pro aggregating → no MBO → iceberg disabled; a refused price book → DOM disabled with its rp.
  const agg = capabilityMatrix('rithmic', es, { aggregated: true, bookRefused: 5 });
  assert.equal(featureState(agg, 'iceberg').state, 'disabled'); assert.match(featureState(agg, 'iceberg').reason, /aggregator/);
  assert.equal(featureState(agg, 'dom').state, 'disabled'); assert.match(featureState(agg, 'dom').reason, /refused by the source \(rp 5\)/);
  assert.equal(capabilityMatrix('rithmic', es, { mbo: 'ready', book: 'ready' }).get('mbo').state, 'yes');
  // Schwab stocks: level 1 only — footprint and DOM disabled with the reason; candles from history; options gamma.
  const s = capabilityMatrix('schwab', aapl);
  assert.equal(assetClass(aapl), 'stock'); assert.equal(capabilityCode(s), '··Q··HG');
  assert.equal(featureState(s, 'footprint').state, 'disabled'); assert.match(featureState(s, 'footprint').reason, /no individual trades/);
  assert.equal(featureState(s, 'dom').state, 'disabled'); assert.match(featureState(s, 'dom').reason, /level2Permissions; TradeDesk does not subscribe/);
  assert.equal(featureState(s, 'candles').state, 'enabled'); assert.equal(featureState(s, 'gamma').state, 'enabled');
  assert.equal(capabilityMatrix('schwab', aapl, { delayed: true }).get('realtime').state, 'conditional');
  // Replay: present only as recorded; simulator: synthetic; unknown source: nothing assumed.
  const rp = capabilityMatrix('replay-2', es, {}, 'rithmic');
  assert.equal(featureState(rp, 'footprint').state, 'limited'); assert.match(featureState(rp, 'footprint').reason, /As recorded/);
  assert.equal(rp.get('corrections').state, 'no');
  assert.equal(capabilityCode(capabilityMatrix('sim', es)), 'tsqdmhg');
  assert.equal(featureState(capabilityMatrix('nowhere', es), 'tape').state, 'disabled');
  // Options on the future need the CME options entitlement.
  assert.match(capabilityMatrix('rithmic', makeInstrument('CME', 'ESZ6 C7000', { type: 'Future Option', putCall: 'C' })).get('greeksOI').reason, /CME options entitlement/);
});

test('F17.05 overlay scales: anchor, percent, indexed, ratio and FX mappings carry their basis', () => {
  const base = [null, 200, 210, 220], other = [10, 20, 22, null], times = [0, 60e6, 120e6, 180e6];
  assert.equal(commonAnchor([base, other]), 1);
  const insts = [{ symbol: 'ESZ6', currency: 'USD' }, { symbol: 'FDAXZ6', currency: 'EUR' }];
  const pct = overlay([base, other], { mode: 'percent', times, insts });
  assert.deepEqual(r9(pct.values), [[null, 0, 5, 10], [-50, 0, 10, null]]); assert.equal(pct.anchor.time, 60e6);
  assert.deepEqual(r9(overlay([base, other], { mode: 'indexed', times, insts }).values)[1], [50, 100, 110, null]);
  const ratio = overlay([base, other], { mode: 'ratio', times, insts });
  assert.equal(ratio.mappings[1].factor, 10); assert.deepEqual(r9(ratio.values)[1], [100, 200, 220, null]); assert.equal(ratio.mappings[1].anchorTime, 60e6);
  const price = overlay([base, other], { mode: 'price', insts }); assert.equal(price.axes.length, 2);
  // FX: needs a positive rate with its pair, source and as-of; converts the EUR series only.
  assert.match(overlay([base, other], { mode: 'fx', times, insts }).reason, /source and as-of/);
  const fx = { rate: 1.08, from: 'EUR', to: 'USD', source: 'typed by user', asOf: Date.parse('2026-10-22T13:00:00Z') };
  const m = overlay([base, other], { mode: 'fx', times, insts, fx });
  assert.equal(m.ok, true); assert.deepEqual(r9(m.values)[1], [10.8, 21.6, 23.76, null]); assert.equal(m.mappings[1].source, 'typed by user');
  assert.match(overlay([base, other], { mode: 'fx', times, insts, fx: { ...fx, from: 'GBP' } }).reason, /converts GBP to USD; the instruments need EUR to USD/);
  assert.match(overlay([base, other], { mode: 'fx', insts: [insts[0], insts[0]], fx }).reason, /no FX mapping needed/);
  assert.match(overlay([[0, 1], [1, 2]], { mode: 'percent' }).reason, /zero or negative/);
  assert.match(overlay([[null, 1], [1, null]], { mode: 'ratio' }).reason, /nothing to anchor/);
});

test('F18.05 option policy: exercise, expiry instant and zone, settlement, multiplier; date-only stays unknown', () => {
  // SPXW (PM) 6 Nov 2026 — after DST ends: 16:00 EST = 21:00 UTC. SPX (AM) 16 Oct 2026: 09:30 EDT = 13:30 UTC.
  const w = optionPolicy({ kind: 'index', optionRoot: 'SPXW', expiry: '20261106' });
  assert.deepEqual([w.exercise.value, w.settlement.value, w.settlement.time, w.expiry.instantMs, w.multiplier.value, w.status], ['European', 'cash', 'P', Date.UTC(2026, 10, 6, 21), 100, 'known']);
  const am = optionPolicy({ kind: 'index', optionRoot: 'SPX', expiry: '2026-10-16' }); assert.equal(am.expiry.instantMs, Date.UTC(2026, 9, 16, 13, 30)); assert.equal(am.settlement.time, 'A');
  assert.equal(expiredAt(am, Date.UTC(2026, 9, 16, 13, 29)), false); assert.equal(expiredAt(am, Date.UTC(2026, 9, 16, 13, 30)), true);
  // Unknown index class: nothing European or cash is assumed.
  const odd = optionPolicy({ kind: 'index', optionRoot: 'XYZ', expiry: '20261106' }); assert.equal(odd.exercise.value, null); assert.equal(odd.settlement.value, null);
  // Equity: American, physical, 100 shares, 16:00 New York (16 Oct 2026 EDT → 20:00 UTC).
  const aapl = optionPolicy({ kind: 'equity', optionRoot: 'AAPL', expiry: '20261016' });
  assert.deepEqual([aapl.exercise.value, aapl.settlement.value, aapl.expiry.instantMs, aapl.multiplier.value, aapl.deliverable.value, aapl.adjusted], ['American', 'physical (shares)', Date.UTC(2026, 9, 16, 20), 100, '100 shares', false]);
  // Adjusted: an OCC root with a digit, or a provider multiplier other than 100 — never assumed 100 shares.
  const adj = optionPolicy({ kind: 'equity', optionRoot: 'AAPL1', expiry: '20261016' });
  assert.equal(adj.adjusted, true); assert.equal(adj.multiplier.value, null); assert.match(adj.warnings.join(' '), /never assumed 100 shares/);
  assert.equal(optionPolicy({ kind: 'equity', optionRoot: 'AAPL', expiry: '20261016', multiplier: 10 }).adjusted, true);
  // Options on futures: date-only expiry → no instant (no midnight, no 15:00), style unknown; a stated time and zone converts.
  const fut = optionPolicy({ kind: 'future', optionRoot: 'ES', expiry: '20261218', underlyingPointValue: 50 });
  assert.equal(fut.expiry.instantMs, null); assert.match(fut.expiry.basis, /not assumed/); assert.equal(fut.exercise.value, null); assert.equal(fut.multiplier.value, 50); assert.equal(fut.status, 'partial');
  assert.equal(expiredAt(fut, Date.UTC(2026, 11, 17, 9)), false); assert.equal(expiredAt(fut, Date.UTC(2026, 11, 18, 20)), null); assert.equal(expiredAt(fut, Date.UTC(2026, 11, 19, 12)), true);
  assert.equal(optionPolicy({ kind: 'future', expiry: '20261218', expirationTime: '15:00' }).expiry.instantMs, null); // a time without a zone is not converted
  assert.equal(optionPolicy({ kind: 'future', expiry: '20261218', expirationTime: '15:00', zone: 'America/Chicago' }).expiry.instantMs, Date.UTC(2026, 11, 18, 21));
  assert.match(optionPolicy({ kind: 'equity', expiry: '20260231' }).warnings.join(' '), /Impossible expiry date/);
  assert.equal(optionPolicy({}).status, 'unknown');
});

test('F17.01/F17.03/F17.05 scanner (actual panel code): contract and data columns, details, compare to the link group', async () => {
  const { win, doc } = installFakeDom(); allowSelectorLists(doc);
  const { DeskContext } = await import('../src/desk/context.ts');
  const { createScannerPanel } = await import('../src/desk/panels/scanner-panels.ts');
  let onStatus = null;
  const status = { sources: { rithmic: { state: 'connected', aggregated: true } }, replays: [], markets: [
    { id: 'rithmic|CME:ESZ6', symbol: 'ESZ6', exchange: 'CME', description: 'E-mini S&P 500 Z6', tickSize: 0.25, priceDecimals: 2, display: 'decimal', last: 26000, open: 25900, high: 26010, low: 25890, volume: 1000, buy: 600, sell: 400, expiration: '20261218', book: 'ready', mbo: 'empty', signals: {} },
    { id: 'schwab|US:AAPL', symbol: 'AAPL', exchange: 'US', description: 'Apple', tickSize: 0.01, priceDecimals: 2, display: 'decimal', last: 25000, open: 24900, high: 25100, low: 24800, volume: 5000, buy: 0, sell: 0, expiration: null, signals: {} },
  ] };
  const ctx = new DeskContext({ request: async () => ({}) }, { status, onStatus: fn => { onStatus = fn; return () => {}; } });
  const got = []; ctx.joinCompare('green', ids => got.push(ids));
  const panel = createScannerPanel(ctx, {}, doc, () => {});
  doc.body.append(panel.element); onStatus(status);
  const head = panel.element.querySelectorAll('th').map(t => t.textContent);
  const ci = head.findIndex(t => t.startsWith('Contract')), di = head.findIndex(t => t.startsWith('Data'));
  const rows = panel.element.querySelectorAll('tr').slice(1).map(tr => tr.querySelectorAll('td'));
  const es = rows.find(r => r[0].textContent.startsWith('ESZ6')), aapl = rows.find(r => r[0].textContent.startsWith('AAPL'));
  assert.equal(es[ci].textContent, 'Dec 2026'); assert.match(es[ci].getAttribute('title'), /Last trade 2026-12-18 — reference data/);
  assert.equal(es[di].textContent, 'TSQD·Hg'); // book observed ready; aggregated → no MBO
  assert.match(es[di].getAttribute('title'), /aggregator/);
  assert.equal(aapl[ci].textContent, 'stock'); assert.equal(aapl[di].textContent, '··Q··HG'); assert.match(aapl[di].getAttribute('title'), /Footprint needs/);
  // ⇄ sends the row to the correlation panels of the scanner's group; "Compare top 6" sends the sorted visible rows.
  es[es.length - 1].querySelectorAll('button')[0].click(); assert.deepEqual(got.at(-1), ['rithmic|CME:ESZ6']);
  panel.element.querySelectorAll('.panel-toolbar button')[0].click(); assert.equal(got.at(-1).length, 2);
  assert.deepEqual(ctx.discovery.get('green').sort(), ['rithmic|CME:ESZ6', 'schwab|US:AAPL']);
  void win; panel.dispose();
});

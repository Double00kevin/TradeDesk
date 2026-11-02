// Schwab previous close on the DOM (Monday findings item 11, November 2, 2026): the DOM header read "vs prior settlement
// 2026-10-29 769.36" on SPY while the charts read "vs prev close 757.12 (10-30)". Schwab's minute price history had
// answered Thursday's date; the streamer's own previous close (field 12) came undated and was "not used". The 'SP' line
// now carries the value dated the previous trading date: Schwab's when its date is right, else the last daily bar's close
// (the chart's reference), else the quote's closePrice dated by the calendar. Every expected value below is worked by hand
// from the inputs written here, not taken from the code.
import test from 'node:test';
import assert from 'node:assert/strict';
import './helpers/ts.mjs';
import { SCHWAB_TARGET, bundle, SchwabSource, previousTradingDate, resolvePreviousClose, nyDate } from '../server/desk/schwab.mjs';
import { MemoryCredStore } from '../server/desk/credstore.mjs';
import { Market } from '../server/desk/market.mjs';
import { Tape } from '../src/core/tape.mjs';

const dom = await import('../src/desk/dom.ts');
const CONFIG = { client_id: 'APPKEY123', client_secret: 'sec:ret', redirect_uri: 'https://127.0.0.1:8182', scopes: '' };
const DAY = 86400e3;
const iso = ms => new Date(ms).toISOString().replace('Z', '+00:00');
const tokenAt = now => bundle(CONFIG, { access_token: 'A0', refresh_token: 'R0', expires_at: iso(now + 25 * 60e3), received_at: iso(now), scope: null, refresh_expiry: 'unknown', refresh_issued_at: iso(now - DAY) });
const until = async (fn, ms = 3000) => { const t0 = Date.now(); while (!fn()) { if (Date.now() - t0 > ms) throw Error('timeout'); await new Promise(r => setTimeout(r, 10)); } };
// Schwab stamps a daily candle and previousCloseDate at 01:00 New York (06:00 UTC in November), as its documentation example shows.
const ny0100 = (y, m, d) => Date.UTC(y, m - 1, d, 6);

test('previousTradingDate: Friday on a Monday, yesterday on a weekday, Thursday before Monday\'s 04:00 ET session opens', () => {
  assert.equal(previousTradingDate(Date.UTC(2026, 10, 2, 15)), '2026-10-30'); // Monday 10:00 ET
  assert.equal(previousTradingDate(Date.UTC(2026, 10, 3, 15)), '2026-11-02'); // Tuesday
  assert.equal(previousTradingDate(Date.UTC(2026, 9, 30, 15)), '2026-10-29'); // Friday
  assert.equal(previousTradingDate(Date.UTC(2026, 10, 2, 7)), '2026-10-29'); // Monday 02:00 ET: still Friday's session (US opens 04:00 ET), so the one before is Thursday
});

test('resolvePreviousClose, hand-worked: Schwab\'s dated value when it is the previous trading day; the daily bar when Schwab answers an older date; the quote only when nothing else is dated right', () => {
  const mon = { today: '2026-11-02', prevDate: '2026-10-30' };
  // Monday: Schwab says Thursday 769.36, the last daily bar is Friday 757.12 → Friday's close, dated Friday, from the daily bar.
  assert.deepEqual(resolvePreviousClose({ ...mon, history: { value: 769.36, date: '2026-10-29' }, daily: { value: 757.12, date: '2026-10-30' }, quote: 757.1 }), { value: 757.12, date: '2026-10-30', basis: 'daily-bar' });
  // Monday with no chart open (no daily bar): the quote's closePrice 757.12 dated Friday beats Schwab's Thursday value.
  assert.deepEqual(resolvePreviousClose({ ...mon, history: { value: 769.36, date: '2026-10-29' }, quote: 757.12 }), { value: 757.12, date: '2026-10-30', basis: 'quote' });
  // Monday, Schwab's Thursday value alone (no quote yet): the newest dated value before today → Thursday's, truthfully dated.
  assert.deepEqual(resolvePreviousClose({ ...mon, history: { value: 769.36, date: '2026-10-29' } }), { value: 769.36, date: '2026-10-29', basis: 'history' });
  // A normal weekday (Tuesday): Schwab's value dated Monday is kept even when the daily bar and the quote differ by a cent.
  const tue = { today: '2026-11-03', prevDate: '2026-11-02' };
  assert.deepEqual(resolvePreviousClose({ ...tue, history: { value: 760, date: '2026-11-02' }, daily: { value: 760.01, date: '2026-11-02' }, quote: 759.99 }), { value: 760, date: '2026-11-02', basis: 'history' });
  // Dated today (not a previous close) or undated → not a candidate; nothing dated before today → null.
  assert.equal(resolvePreviousClose({ ...tue, history: { value: 761, date: '2026-11-03' } }), null);
  assert.equal(resolvePreviousClose({ ...tue, history: { value: 761, date: '' } }), null);
  assert.equal(resolvePreviousClose({ ...tue }), null);
});

/** A stand-in Schwab answered by a fake fetch: no streamer (userPreference 403 → the source polls), quotes with closePrice, price history with previousClose. */
function fakeSchwab(state) {
  const resp = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body, headers: { get: () => null } });
  const fetch = async url => {
    const u = new URL(url), p = u.searchParams;
    if (u.pathname === '/v1/oauth/token') return resp(200, { access_token: 'A1', refresh_token: 'R0', token_type: 'Bearer', expires_in: 1800, scope: 'api' });
    if (u.pathname === '/trader/v1/userPreference') return resp(403, {});
    if (u.pathname === '/marketdata/v1/quotes') { const out = {}; for (const s of p.get('symbols').split(',')) out[s] = { symbol: s, quote: { bidPrice: 760.1, askPrice: 760.12, lastPrice: 760.11, bidSize: 1, askSize: 1, totalVolume: 1000, closePrice: state.quoteClose, quoteTime: state.now(), tradeTime: state.now() } }; return resp(200, out); }
    if (u.pathname === '/marketdata/v1/pricehistory') {
      state.history.push(p.get('frequencyType'));
      if (p.get('frequencyType') === 'daily') return resp(200, { symbol: p.get('symbol'), candles: state.dailyCandles, previousClose: state.prev.value, previousCloseDate: state.prev.at });
      return resp(200, { symbol: p.get('symbol'), candles: [], previousClose: state.prev.value, previousCloseDate: state.prev.at });
    }
    return resp(404, {});
  };
  return { fetch, urls: { token: 'http://x/v1/oauth/token', authorize: 'http://x/authorize', api: 'http://x' } };
}
async function run(state) {
  const f = fakeSchwab(state), store = new MemoryCredStore({ [SCHWAB_TARGET]: tokenAt(state.now()) });
  const src = new SchwabSource({ store, fetch: f.fetch, urls: f.urls, WebSocketImpl: undefined, pollMs: 60e3, minutePollMs: 60e3, now: state.now, log: () => {} }), lines = [], m = new Market('US:SPY');
  src.onLine(l => { lines.push(l); if (l[1] === 'US:SPY') m.apply(l); });
  await src.start();
  src.send({ op: 'sub', id: 1, ex: 'US', sym: 'SPY' });
  await until(() => state.history.includes('minute') && lines.some(l => l[0] === 'SP')); // the first quote poll and the minute-history poll have answered
  return { src, lines, m, sp: () => lines.filter(l => l[0] === 'SP') };
}

test('Monday November 2, 2026: Schwab\'s price history answers Thursday (2026-10-29, 769.36); the SP line carries Friday\'s close dated 2026-10-30 — the quote\'s first, then the daily bar\'s — and the DOM says "prior settlement 2026-10-30"', async () => {
  const now = Date.UTC(2026, 10, 2, 15); // Monday 10:00 ET
  const state = { now: () => now, quoteClose: 757.1, prev: { value: 769.36, at: ny0100(2026, 10, 29) }, history: [], dailyCandles: [
    { datetime: ny0100(2026, 10, 28), open: 1, high: 1, low: 1, close: 765, volume: 1 }, { datetime: ny0100(2026, 10, 29), open: 1, high: 1, low: 1, close: 769.36, volume: 1 }, { datetime: ny0100(2026, 10, 30), open: 1, high: 1, low: 1, close: 757.12, volume: 1 }] };
  const { src, lines, m, sp } = await run(state);
  try {
    // The quote's closePrice 757.10 came first (undated from Schwab) → dated Friday by the calendar; Schwab's Thursday 769.36 did not replace it.
    assert.deepEqual(sp()[0].slice(0, 5), ['SP', 'US:SPY', 757.1, 'previous-close', '2026-10-30']);
    assert.equal(sp().some(l => l[2] === 769.36), false, 'Thursday\'s close never reaches the desk as the prior close');
    assert.equal(sp().length, 1);
    // A chart asks for daily bars: the last completed bar (Friday 757.12) is the chart's reference → the DOM's line moves to it, still dated Friday.
    src.send({ op: 'bars', id: 2, ex: 'US', sym: 'SPY', type: 'daily', start: Math.floor(now / 1000) - 10 * 86400, end: Math.floor(now / 1000) });
    await until(() => lines.some(l => l[0] === 'BARE' && l[1] === 2));
    assert.deepEqual(sp().at(-1).slice(0, 5), ['SP', 'US:SPY', 757.12, 'previous-close', '2026-10-30']);
    assert.equal(sp().length, 2);
    // The market's statistics and the DOM's instrument context (src/desk/dom.ts): a settlement dated before the trading date 2026-11-02 is the prior close.
    assert.equal(m.stats.settle, 75712); assert.equal(m.stats.settleDate, '2026-10-30'); // SPY ticks of 0.01
    const ctx = dom.instrumentContext({ exchange: 'US', tape: new Tape(4), sessionStartUs: Date.UTC(2026, 10, 2, 9) * 1000, stats: m.stats, session: { open: null, volume: 0, trades: 0, unknown: 0 } }); // 04:00 EST
    assert.deepEqual([ctx.prior, ctx.tradingDate], [{ tick: 75712, label: 'prior settlement 2026-10-30', source: 'settlement', timeUs: null }, '2026-11-02']);
  } finally { await src.stop(true); }
});

test('a normal weekday (Tuesday November 3): Schwab\'s previous close dated Monday is kept as is, even when the quote\'s closePrice differs by a cent', async () => {
  const now = Date.UTC(2026, 10, 3, 15);
  const state = { now: () => now, quoteClose: 759.99, prev: { value: 760, at: ny0100(2026, 11, 2) }, history: [], dailyCandles: [] };
  const { src, sp } = await run(state);
  try {
    await until(() => sp().some(l => l[2] === 760));
    assert.deepEqual(sp().at(-1).slice(0, 5), ['SP', 'US:SPY', 760, 'previous-close', '2026-11-02']);
    assert.equal(nyDate(state.prev.at), '2026-11-02');
  } finally { await src.stop(true); }
});

test('ES on Rithmic is unchanged: a settlement dated 2026-10-30 on the Monday session is the prior settlement (the chart\'s "prev close 7614.50" is the last trade, a different number by design)', () => {
  // The Globex session of Monday November 2 opens Sunday 17:00 CST = 23:00 UTC. 7614.00 in 0.25 ticks = 30456.
  const ctx = dom.instrumentContext({ exchange: 'CME', tape: new Tape(4), sessionStartUs: Date.UTC(2026, 10, 1, 23) * 1000, stats: { settle: 30456, settleDate: '20261030' }, session: { open: null, volume: 0, trades: 0, unknown: 0 } });
  assert.deepEqual([ctx.prior, ctx.tradingDate], [{ tick: 30456, label: 'prior settlement 2026-10-30', source: 'settlement', timeUs: null }, '2026-11-02']);
});

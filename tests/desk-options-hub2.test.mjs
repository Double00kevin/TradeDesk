// fix/residuals-hub2 item 5 — option captures on a schedule (docs/OPTIONS.md §9) and option series from TradeDesk's own
// stored captures for live, replayed and past days, futures options included (§15). Expected values are hand-worked in
// OPTIONS §15 (never taken from this code). Synthetic fixtures, fake clock, fake Schwab: no provider is called. Not acceptance.
import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { packChain, SERIES_FIELDS } from '../src/core/gex.mjs';
import { optionPaneValues } from '../src/core/rule-inputs.mjs';
import * as gexServer from '../server/desk/gex.mjs';

const { GexService, fopCaptureKey } = gexServer, CAPTURE_TICK_MS = gexServer.CAPTURE_TICK_MS ?? 15e3; // (namespace import: each test fails on its own when the change is reverted)
import { Market } from '../server/desk/market.mjs';

const T = s => Date.parse(s);
const within = (a, b, tol) => assert.ok(a != null && Math.abs(a - b) <= tol, `${a} ≠ ${b} (±${tol})`);
const F = name => SERIES_FIELDS.indexOf(name);
const tmp = p => mkdtempSync(join(tmpdir(), p));

// The OPTIONS §15 hand-worked day: S 100, call γ 0.05 OI 1,000, put γ 0.03 OI 2,000; call/put session volume 10/20 → 25/22 → 5/30.
const leg = (putCall, gamma, openInterest, volume) => ({ symbol: 'SPY 261016' + putCall[0] + '100', expiration: '2026-10-16', settlement: 'P', putCall, strike: 100, multiplier: 100, nonStandard: false, gamma, iv: 0.2, openInterest, volume });
const day = (iso, cv, pv, underlying = 'SPY', source = 'schwab') => packChain({ source, underlying, spot: 100, capturedAt: T(iso), contracts: [leg('CALL', 0.05, 1000, cv), leg('PUT', 0.03, 2000, pv)] });
const A = '2026-10-15T13:31:00Z', B = '2026-10-15T13:34:00Z', C = '2026-10-15T13:41:00Z';
const CAPS = () => [day(A, 10, 20), day(B, 25, 22), day(C, 5, 30)];
/** Hand values (OPTIONS §15): GEX call 0.05·1000·100·100²·0.01 = 5.0e5, put −0.03·2000·100·100²·0.01 = −6.0e5. */
const HAND = [[T(A), null, null], [T(B), 15, 2], [T(C), 5, 8]];
function checkRows(rows, n) {
  assert.equal(rows.length, n);
  rows.forEach((r, i) => {
    const [t, cv, pv] = HAND[i];
    assert.equal(r[F('t')], t); assert.equal(r[F('cv')], cv); assert.equal(r[F('pv')], pv); assert.equal(r[F('coi')], 1000); assert.equal(r[F('poi')], 2000);
    within(r[F('callG')], 5e5, 1e-6); within(r[F('putG')], -6e5, 1e-6); within(r[F('net')], -1e5, 1e-6); within(r[F('gross')], 1.1e6, 1e-6); assert.equal(r[F('n')], 2);
  });
}
const svc = (dir, markets, extra = {}) => new GexService({ runtime: dir, markets, sources: new Map(), sourceStatus: {}, ...extra });
const market = (key, id) => { const m = new Market(key); m.id = id; return m; };
/** Records every capture the store loads (C5: none later than the replay position). */
const spyLoads = gex => { const seen = [], load = gex.captures.load.bind(gex.captures); gex.captures.load = (k, t) => { seen.push(t); return load(k, t); }; return seen; };

test('replay: the option series is built from captures at or before the replay clock (hand values; a later capture is never read; seek back drops later samples)', async () => {
  const dir = tmp('hub2-replay-');
  try {
    const markets = new Map(), rp = market('US:SPY', 'replay-1|US:SPY'); markets.set(rp.id, rp);
    let clock = T('2026-10-15T13:35:00Z'); rp.replayClock = () => clock;
    const gex = svc(dir, markets); for (const c of CAPS()) await gex.captures.save(c);
    const loads = spyLoads(gex), sent = [], client = { send: m => sent.push(m) };
    gex.add(client, rp.id, 'auto');
    let r = await gex.refresh(rp.id);
    assert.equal(r.status, 'unavailable'); assert.deepEqual(r.levels, []); assert.match(r.reason, /no gamma source for replayed data · option series from SPY captures/);
    checkRows(r.series.rows, 2); assert.equal(r.series.captureKey, 'SPY');
    assert.ok(loads.every(t => t <= clock), 'no capture after the replay position is read'); assert.ok(!loads.includes(T(C)));
    assert.equal(sent.length, 1); assert.equal(sent[0].result.series.rows.length, 2);
    await gex.refresh(rp.id); assert.equal(sent.length, 1, 'unchanged series → not resent');
    // Pane values through the shared pane rule: bars 1 min from 09:30 EDT.
    const bars = Array.from({ length: 15 }, (_, i) => ({ start: (T('2026-10-15T13:30:00Z') + i * 60e3) * 1000 }));
    const sum = optionPaneValues(r.series, bars, 'opt:summary'); within(sum.a[1], -1 / 11, 1e-12); assert.equal(sum.regime[1], 'neutral'); assert.equal(sum.a[2], null);
    const vol = optionPaneValues(r.series, bars, 'opt:volume'); assert.equal(vol.a[1], null); assert.equal(vol.a[4], 15); assert.equal(vol.b[4], 2);
    // Forward past the third capture: it is read now (once), with the volume reset rule (5 < 25 → increment 5).
    clock = T('2026-10-15T13:45:00Z'); r = await gex.refresh(rp.id); checkRows(r.series.rows, 3); assert.equal(sent.length, 2);
    assert.equal(loads.filter(t => t === T(A)).length, 1, 'incremental: captures already read are not read again');
    // Seek back: later samples are dropped and nothing new is read.
    const before = loads.length; clock = T('2026-10-15T13:32:00Z'); r = await gex.refresh(rp.id);
    checkRows(r.series.rows, 1); assert.equal(loads.length, before);
    // C5: at each position the series equals a fresh build on the captures truncated at that position.
    for (const at of [T('2026-10-15T13:31:00Z'), T('2026-10-15T13:36:00Z'), T('2026-10-15T13:50:00Z')]) {
      clock = at; const full = (await gex.refresh(rp.id)).series.rows;
      const d2 = tmp('hub2-trunc-');
      try {
        const m2 = new Map(), r2 = market('US:SPY', 'replay-1|US:SPY'); r2.replayClock = () => at; m2.set(r2.id, r2);
        const g2 = svc(d2, m2); for (const c of CAPS().filter(c => c.capturedAt <= at)) await g2.captures.save(c);
        assert.deepEqual(full, (await g2.refresh(r2.id)).series.rows);
      } finally { rmSync(d2, { recursive: true }); }
    }
    // The alert/backtest hook reads the replay result's series.
    assert.equal(gex.seriesOf(rp.id).rows.length, 3);
    // A replay day with no captures says so (no series, no error).
    clock = T('2026-10-14T15:00:00Z'); r = await gex.refresh(rp.id); assert.equal(r.series, null); assert.match(r.reason, /no option chain captured on 2026-10-14/);
  } finally { rmSync(dir, { recursive: true }); }
});

test('past days: gex-series over [from, until] — each New York day fresh, capped at now and at a replay clock, ≤ 3 days', async () => {
  const dir = tmp('hub2-past-');
  try {
    const markets = new Map(), spy = market('US:SPY', 'schwab|US:SPY'), rp = market('US:SPY', 'replay-2|US:SPY'); markets.set(spy.id, spy); markets.set(rp.id, rp);
    const gex = svc(dir, markets); gex.clock = () => T('2026-10-16T14:00:00Z');
    for (const c of [...CAPS(), day('2026-10-16T13:31:00Z', 40, 40), day('2026-10-16T13:33:00Z', 41, 45)]) await gex.captures.save(c);
    const s = await gex.seriesFor(spy.id, { from: T('2026-10-15T00:00:00Z') });
    assert.deepEqual(s.keys, ['SPY', 'SPY']); assert.equal(s.series.rows.length, 5);
    checkRows(s.series.rows.slice(0, 3), 3);
    assert.deepEqual(s.series.rows.slice(3).map(r => [r[F('cv')], r[F('pv')]]), [[null, null], [1, 5]], 'a new day starts fresh (first increment null)');
    // Default range: the cap's own New York day; until earlier than now caps it.
    assert.equal((await gex.seriesFor(spy.id, { until: T('2026-10-15T13:40:00Z') })).series.rows.length, 2);
    // A replay asking for later data is capped at its clock.
    rp.replayClock = () => T('2026-10-15T13:34:00Z');
    const loads = spyLoads(gex); gex.dayCache.clear();
    const rs = await gex.seriesFor(rp.id, { from: T('2026-10-15T00:00:00Z'), until: T('2026-10-16T20:00:00Z') });
    assert.equal(rs.until, T('2026-10-15T13:34:00Z')); checkRows(rs.series.rows, 2); assert.ok(loads.every(t => t <= T('2026-10-15T13:34:00Z')));
    assert.match((await gex.seriesFor(spy.id, { from: T('2026-10-10T00:00:00Z') })).note, /3 days/);
    assert.match((await gex.seriesFor(spy.id, { from: T('2026-10-13T00:00:00Z'), until: T('2026-10-13T20:00:00Z') })).note, /no option chain captured/);
    // Bounded memory: at most 8 day series are kept (least recently used dropped); a dropped day is rebuilt identically.
    const first = (await gex.daySeries('SPY', '2026-10-15', T('2026-10-15T20:00:00Z'))).map(r => r.slice());
    for (let i = 1; i <= 12; i++) await gex.daySeries('SPY', '2026-09-' + String(i).padStart(2, '0'), T('2026-10-15T20:00:00Z'));
    assert.equal(gex.dayCache.size, 8); assert.equal(gex.dayCache.has('SPY|2026-10-15'), false);
    assert.deepEqual(await gex.daySeries('SPY', '2026-10-15', T('2026-10-15T20:00:00Z')), first);
  } finally { rmSync(dir, { recursive: true }); }
});

test('futures options: cme / schwab-fop series are seeded from their own captures (CME-/SFOP-<future>) and replays read them', async () => {
  const dir = tmp('hub2-fop-');
  try {
    const markets = new Map(), es = market('CME:ESZ6', 'rithmic|CME:ESZ6'), rp = market('CME:ESZ6', 'replay-3|CME:ESZ6'); markets.set(es.id, es); markets.set(rp.id, rp);
    const gex = svc(dir, markets); gex.clock = () => T('2026-10-15T13:50:00Z');
    const fop = [day(A, 10, 20, '/ESZ26', 'schwab-fop'), day(B, 25, 22, '/ESZ26', 'schwab-fop'), day(C, 5, 30, '/ESZ26', 'schwab-fop')];
    for (const c of fop) await gex.captures.save(c, fopCaptureKey('schwab-fop', 'ESZ6'));
    for (const c of [day(A, 10, 20, 'ESZ6', 'cme'), day(B, 25, 22, 'ESZ6', 'cme')]) await gex.captures.save(c, fopCaptureKey('cme', 'ESZ6'));
    // Real refresh path; Schwab is not connected, so the board reports that — the series is still the day's captures.
    const r = await gex.refresh(es.id, 'schwab-fop');
    assert.equal(r.source, 'schwab-fop'); assert.match(r.reason, /Schwab is not connected/);
    checkRows(gex.seriesOf(es.id).rows, 3);
    await gex.refresh(es.id, 'cme'); checkRows(gex.series.get('cme|' + es.id).rows, 2); checkRows(gex.seriesOf(es.id).rows, 2);
    // A replayed ESZ6 (no SPY/$SPX captures) reads the futures-option captures, capped at its clock.
    rp.replayClock = () => T('2026-10-15T13:40:00Z');
    const rr = await gex.refresh(rp.id); assert.equal(rr.series.captureKey, 'SFOP-ESZ6'); checkRows(rr.series.rows, 2);
  } finally { rmSync(dir, { recursive: true }); }
});

// ---- capture schedule ---------------------------------------------------------------------------------------------------
const payload = (sym, n) => {
  const side = (pc, g, oi, v) => ({ [`2026-10-23:8`]: { '100.0': [{ putCall: pc, symbol: sym + ' 261023' + pc[0] + '100', strikePrice: 100, delta: 0.5, gamma: g, theta: -0.1, vega: 0.1, rho: 0.01, openInterest: oi, multiplier: 100, totalVolume: v, volatility: 20 }] } });
  return { symbol: sym, underlyingPrice: 100, underlying: { last: 100 }, isDelayed: false, callExpDateMap: side('CALL', 0.05, 1000, 10 + n), putExpDateMap: side('PUT', 0.03, 2000, 20 + 2 * n) };
};
function scheduleDesk(dir, { settings = {}, fail = new Set() } = {}) {
  const calls = [], forbidden = [];
  let now = T('2026-10-15T14:00:00Z'), n = 0;
  const schwab = { api: { chain: async sym => { calls.push([sym, now]); if (fail.has(sym)) throw Error('HTTP 500'); return payload(sym, n++); }, quotes: async () => { forbidden.push('quotes'); return {}; } },
    expirations: async () => { forbidden.push('expirations'); return []; }, watchOptions: () => { forbidden.push('watchOptions'); return () => {}; }, streaming: () => true };
  const markets = new Map();
  for (const [key, id] of [['US:SPY', 'schwab|US:SPY'], ['US:AAPL', 'schwab|US:AAPL'], ['CME:ESZ6', 'rithmic|CME:ESZ6'], ['CME:NQZ6', 'sim|CME:NQZ6'], ['US:QQQ', 'replay-1|US:QQQ'], ['CME:CLZ6', 'rithmic|CME:CLZ6']]) markets.set(id, market(key, id));
  const service = { runtime: dir, markets, sources: new Map([['schwab', schwab]]), sourceStatus: { schwab: { state: 'connected' } }, settings: { schwab: settings } };
  const gex = new GexService(service); gex.clock = () => now;
  return { gex, service, calls, forbidden, setNow: t => { now = t; }, now: () => now };
}

test('capture schedule: chains keep being captured without a gamma view, ≤ 1 request a minute per symbol, only scheduled symbols, never a login or subscription', async () => {
  const dir = tmp('hub2-sched-');
  try {
    const d = scheduleDesk(dir), t0 = d.now();
    // 10 minutes of 15 s ticks.
    for (let i = 0; i <= 40; i++) { d.setNow(t0 + i * CAPTURE_TICK_MS); await d.gex.captureTick(); }
    // Scheduled: ES (live Rithmic; no index check today) → SPY; US stocks SPY, AAPL. Not: sim NQ, the replay, CL (no Schwab chain).
    assert.deepEqual([...new Set(d.calls.map(c => c[0]))].sort(), ['AAPL', 'SPY']);
    for (const sym of ['SPY', 'AAPL']) {
      const times = d.calls.filter(c => c[0] === sym).map(c => c[1]);
      assert.equal(times.length, 11, sym + ': one request a minute (60 s cache, 15 s checks): t = 0, 60 … 600 s');
      for (let i = 1; i < times.length; i++) assert.ok(times[i] - times[i - 1] >= 60e3, 'never two requests within a minute');
    }
    assert.deepEqual(d.forbidden, [], 'no quote, expiration list or live option subscription from the schedule');
    assert.equal(readdirSync(join(dir, 'options-chains', 'SPY', '2026-10-15')).filter(f => f.endsWith('.json.gz')).length, 11);
    // The captures grow the day's series even with no view (the alert/backtest hook reads it): call volume +1 per SPY fetch… (n counts all fetches).
    const s = d.gex.seriesOf('schwab|US:SPY'); assert.equal(s.rows.length, 11); assert.equal(s.rows[0][F('cv')], null); assert.ok(s.rows.slice(1).every(r => r[F('cv')] === 2 && r[F('pv')] === 4));
    // Disconnected → no request; never asks for a login.
    d.service.sourceStatus.schwab = { state: 'stopped', reason: 'login-needed' }; const before = d.calls.length;
    d.setNow(d.now() + 300e3); await d.gex.captureTick(); assert.equal(d.calls.length, before);
  } finally { rmSync(dir, { recursive: true }); }
});

test('capture schedule: symbol cap and order, index chain when today\'s check passed, failed requests wait a minute, off switch', async () => {
  const dir = tmp('hub2-cap-');
  try {
    const d = scheduleDesk(dir, { settings: { chainSchedule: { maxSymbols: 1 } } });
    d.gex.results.set('schwab|US:AAPL', { source: 'schwab', status: 'ok', chainSymbol: 'AAPL' }); // AAPL was used by a gamma view this run → first
    assert.deepEqual(d.gex.scheduledSymbols(6), ['AAPL', 'SPY']);
    await d.gex.captureTick(); assert.deepEqual(d.calls.map(c => c[0]), ['AAPL']);
    d.gex.indexCaps.set('$SPX', { date: '2026-10-15', state: 'works' });
    assert.deepEqual(d.gex.scheduledSymbols(6), ['AAPL', 'SPY'], 'as installed, index chains are off: ES stays on SPY');
    d.service.settings.schwab.indexChains = true;
    assert.deepEqual(d.gex.scheduledSymbols(6), ['AAPL', '$SPX', 'SPY']);
    d.service.settings.schwab = { chainSchedule: { enabled: false } }; d.setNow(d.now() + 120e3); await d.gex.captureTick(); assert.equal(d.calls.length, 1);
    d.service.settings.schwab = { chainSchedule: { maxSymbols: 0 } }; await d.gex.captureTick(); assert.equal(d.calls.length, 1);
    const e = scheduleDesk(dir, { fail: new Set(['SPY', 'AAPL']) }), t0 = e.now();
    for (let i = 0; i < 8; i++) { e.setNow(t0 + i * CAPTURE_TICK_MS); await e.gex.captureTick(); }
    assert.equal(e.calls.filter(c => c[0] === 'SPY').length, 2, 'a failed request is retried after 60 s, not every tick');
    await assert.rejects(e.gex.chain('SPY'), /HTTP 500/); assert.equal(e.calls.filter(c => c[0] === 'SPY').length, 2, 'a view inside the minute gets the error, not a new request');
  } finally { rmSync(dir, { recursive: true }); }
});

test('capture schedule: a futures-option board a view used is kept after the view closes, captured ≤ 1 a minute, released on disconnect / removal / stop', async () => {
  const dir = tmp('hub2-keep-');
  try {
    const d = scheduleDesk(dir), id = 'rithmic|CME:ESZ6';
    const board = { stopped: false, lastChain: null, stop() { this.stopped = true; }, compute(now) { this.lastChain = packChain({ source: 'schwab-fop', underlying: '/ESZ26', spot: 100, capturedAt: now, contracts: [leg('CALL', 0.05, 1000, 1)] }); return { market: id, source: 'schwab-fop', status: 'ok', reason: '', levels: [], profile: [], computedAt: now }; } };
    d.gex.fopBoards.set(id, board);
    const client = { send() {} };
    d.gex.add(client, id, 'schwab-fop'); await d.gex.refresh(id, 'schwab-fop');
    assert.equal(d.gex.kept.get(id), 'schwab-fop');
    d.gex.remove(client, id); assert.equal(board.stopped, false); assert.equal(d.gex.fopBoards.get(id), board);
    const t0 = d.now(), dirOf = join(dir, 'options-chains', 'SFOP-ESZ6', '2026-10-15'), files = () => existsSync(dirOf) ? readdirSync(dirOf).filter(f => f.endsWith('.json.gz')).length : 0;
    for (let i = 1; i <= 8; i++) { d.setNow(t0 + i * CAPTURE_TICK_MS); await d.gex.captureTick(); await d.gex.captures.flush(); }
    assert.equal(files(), 3, 'the view\'s capture at t0, then two minutes of 15 s ticks → two more (≤ 1 a minute)');
    assert.ok(!d.gex.scheduledSymbols(6).includes('$SPX'));
    // Streamer down → board released (restarted fresh later), nothing captured.
    d.gex.schwab.streaming = () => false; d.setNow(d.now() + 120e3); await d.gex.captureTick(); await d.gex.captures.flush();
    assert.equal(board.stopped, true); assert.equal(d.gex.fopBoards.has(id), false); assert.equal(files(), 3);
    // Market removed from the desk → no longer kept.
    d.service.markets.delete(id); await d.gex.captureTick(); assert.equal(d.gex.kept.has(id), false);
    // With the schedule off, closing the view releases the board as before.
    const b2 = { ...board, stopped: false, stop() { this.stopped = true; } }; d.service.markets.set(id, market('CME:ESZ6', id)); d.gex.fopBoards.set(id, b2);
    d.gex.add(client, id, 'schwab-fop'); await d.gex.refresh(id, 'schwab-fop'); d.service.settings.schwab = { chainSchedule: { enabled: false } };
    d.gex.remove(client, id); assert.equal(b2.stopped, true); assert.equal(d.gex.kept.has(id), false);
  } finally { rmSync(dir, { recursive: true }); }
});

test('desk stop: the schedule stops, kept boards are released and a chain answer arriving after the stop is not saved', async () => {
  const dir = tmp('hub2-stop-');
  try {
    const d = scheduleDesk(dir); let release;
    d.gex.schwab.api.chain = sym => new Promise(r => { release = () => r(payload(sym, 0)); });
    const board = { stopped: false, stop() { this.stopped = true; } }; d.gex.fopBoards.set('rithmic|CME:ESZ6', board); d.gex.kept.set('rithmic|CME:ESZ6', 'schwab-fop');
    d.gex.schwab.streaming = () => false;
    const tick = d.gex.captureTick(); await new Promise(r => setTimeout(r, 10));
    d.gex.close(); release(); await tick;
    assert.equal(board.stopped, true); assert.equal(d.gex.kept.size, 0);
    assert.equal(existsSync(join(dir, 'options-chains', 'SPY')), false, 'no capture written after the stop');
    const n = d.calls.length; await d.gex.captureTick(); assert.equal(d.calls.length, n);
  } finally { rmSync(dir, { recursive: true }); }
});

test('DeskService: the capture timer runs every 15 s while the desk runs and is cleared by stop; gex-series answers through the request path', async () => {
  process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
  const dir = tmp('hub2-desk-');
  const { DeskService } = await import('../server/desk/service.mjs');
  const desk = new DeskService({ runtime: dir, bridgeExe: '/none', bridgeConfig: '/none', simulatorOptions: { historyHours: 0.1 } });
  mock.timers.enable({ apis: ['setInterval'] });
  try {
    let ticks = 0; desk.gex.captureTick = async () => { ticks++; };
    await desk.start();
    mock.timers.tick(CAPTURE_TICK_MS); assert.equal(ticks, 1); mock.timers.tick(CAPTURE_TICK_MS * 3); assert.equal(ticks, 4);
    // gex-series through the desk's request handler (past day, stored captures).
    const spy = market('US:SPY', 'schwab|US:SPY'); desk.markets.set(spy.id, spy);
    for (const c of CAPS()) await desk.gex.captures.save(c);
    desk.gex.clock = () => T('2026-10-15T14:00:00Z');
    const got = []; await desk.clientMessage({ send: m => got.push(m) }, JSON.stringify({ op: 'gex-series', rid: 7, id: spy.id }));
    assert.equal(got[0].ok, true); assert.equal(got[0].rid, 7); checkRows(got[0].series.rows, 3);
    // The alert engine's option hook reads the gamma service's series (seriesOf).
    desk.gex.results.set(spy.id, { source: 'schwab', status: 'ok', chainSymbol: 'SPY' }); await desk.gex.seedSeries('schwab:SPY', 'SPY', T('2026-10-15T14:00:00Z'));
    checkRows(desk.alerts.optionSeries(spy.id).rows, 3);
    await desk.stop();
    mock.timers.tick(CAPTURE_TICK_MS * 4); assert.equal(ticks, 4, 'no capture tick after stop');
    assert.equal(desk.gex.closed, true);
  } finally { mock.timers.reset(); rmSync(dir, { recursive: true, force: true }); }
});

test('Summary series from all of the day\'s stored captures: a desk started late in the day seeds every earlier capture (650 here), then adds the new chain', async () => {
  const dir = tmp('hub2-seed-');
  try {
    const d = scheduleDesk(dir, { settings: { chainSchedule: { enabled: false } } }), t0 = T('2026-10-15T13:30:00Z');
    for (let i = 0; i < 650; i++) await d.gex.captures.save(day(new Date(t0 + i * 60e3).toISOString(), 10 + i, 20));
    d.setNow(t0 + 650 * 60e3 + 5e3); Date.now = (n => () => n)(d.now()); // older code read the wall clock
    const e = await d.gex.chain('SPY');
    const rows = e.extra.series.rows;
    assert.equal(rows.length, 651); assert.equal(rows[0][F('t')], t0); assert.equal(rows[0][F('cv')], null); assert.equal(rows[1][F('cv')], 1);
    within(rows.at(-1)[F('net')], -1e5, 1e-6); // the live chain: same OI/γ/S as the captures
  } finally { Date.now = realNow; rmSync(dir, { recursive: true }); }
});
const realNow = Date.now;

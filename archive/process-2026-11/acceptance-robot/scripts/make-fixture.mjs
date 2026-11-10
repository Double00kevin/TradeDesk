// Small synthetic recording for running the acceptance harness OFFLINE (container / CI), never for acceptance itself.
// Writes `<runtime>/live-store/<day>/sim/<KEY>/…` with the desk's simulator and recorder (the fixture is input data; the
// harness's expected values are derived from these files by its own reader, scripts/acceptance/lib/recording.mjs).
// Each instrument: a subscription with trade-history back-fill (HTO … history rows … HTE, as the desk records it), then
// `minutes` of live book / MBO / BBO / trades.
//
//   node scripts/acceptance/make-fixture.mjs --runtime <absolute dir> [--day 2026-10-12] [--from 13:20] [--minutes 70] [--instruments 12] [--rate 4]
//                                            [--later 20:20 --later-minutes 110] [--chains]
//        [--prev-day 2026-10-09 --prev-from 18:00 --prev-minutes 40]   also an earlier session (the chart suite's two-session checks)
//        [--extra CME:ESH7,EUREX:FDAXZ6]   more instruments after the 12 (another ES contract: roll paste; a EUR market: FX overlay)
// --later: a second, later recording window of the first instrument(s) (default 2) on the same day — e.g. across the 16:00 CT
//   close and the 17:00 CT open, so the platform suite's Prep / Review checks have a completed session.
// --chains: synthetic QQQ chain captures (docs/OPTIONS.md §9 store, packed format v1) with recorded NQ ratios on the day's
//   New York date, every 15 min inside the main window — input for the platform suite's as-of check (PL-ASOF).
import { join, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { Simulator } from '../../server/desk/simulator.mjs';
import { Recorder } from '../../server/desk/recorder.mjs';
import { ChainStore } from '../../server/desk/gex.mjs';
import { packChain } from '../../src/core/gex.mjs';
import { args } from './lib/browser.mjs';

export const FIXTURE_KEYS = ['CME:ESZ6', 'CME:NQZ6', 'CBOT:YMZ6', 'CME:RTYZ6', 'NYMEX:CLZ6', 'COMEX:GCZ6', 'CME:6EZ6', 'CBOT:ZNZ6', 'CBOT:ZBZ6', 'CME:MESZ6', 'CME:MNQZ6', 'CME:6JZ6'];

export async function makeFixture({ runtime, day = '2026-10-12', from = '13:20', minutes = 70, instruments = 12, rate = 4, seed = 11, later = null, laterMinutes = 110, laterInstruments = 2, chains = false, prev = null, extra = [] }) {
  // An earlier session first (its own simulator and recorder run, its own day folder): the previous session of `day`.
  const before = prev ? await recordWindow({ runtime, day: prev.day, from: prev.from || '18:00', minutes: prev.minutes || 40, instruments, rate, seed: seed + 7, extra }) : null;
  const main = await recordWindow({ runtime, day, from, minutes, instruments, rate, seed, extra });
  if (later) await recordWindow({ runtime, day, from: later, minutes: laterMinutes, instruments: laterInstruments, rate, seed: seed + 1 });
  const captures = chains ? await chainCaptures(runtime, main.startUs, main.endUs) : [];
  await mkdir(join(runtime, 'desk'), { recursive: true });
  // The desk's own settings for the isolated runtime: no instruments, nothing connects by itself.
  await writeFile(join(runtime, 'desk', 'settings.json'), JSON.stringify({ instruments: [], autoConnect: false, schwab: { enabled: false } }, null, 2));
  return { ...main, lines: main.lines + (before?.lines || 0), captures, ...(before ? { prev: { startUs: before.startUs, endUs: before.endUs, lines: before.lines } } : {}) };
}

/** One recording window: a subscription with trade-history back-fill, then `minutes` of live data (a new segment part each run). */
async function recordWindow({ runtime, day, from, minutes, instruments, rate, seed, extra = [] }) {
  const store = join(runtime, 'live-store');
  const startUs = Date.parse(day + 'T' + from + ':00Z') * 1000, endUs = startUs + minutes * 60e6;
  let now = startUs;
  const sim = new Simulator({ seed, rate, historyHours: 1, clock: () => now });
  const rec = new Recorder(store);
  sim.onLine(l => rec.write('sim', l, now));
  const keys = [...FIXTURE_KEYS.slice(0, instruments), ...extra.filter(k => !FIXTURE_KEYS.includes(k))];
  keys.forEach((k, i) => {
    const [ex, sym] = k.split(':');
    sim.send({ op: 'sub', id: 10 + i, ex, sym, depth: true, mbo: true });
    rec.write('sim', ['HTO', k, 'subscribe', Math.floor((startUs - 3600e6) / 1e6), 100 + i], now); // the desk records the window it asks for
    sim.send({ op: 'trades', id: 100 + i, ex, sym, start: 0 });
  });
  for (let t = startUs + 250e3; t <= endUs; t += 250e3) { now = t; sim.pump(t); }
  await rec.close();
  if (rec.failures) throw Error('recorder failures: ' + JSON.stringify(rec.errors));
  return { store, keys, startUs, endUs, lines: rec.lines };
}

/** Synthetic QQQ chains every 15 min in [startUs, endUs] (three expiries × 21 strikes × call/put) and their NQ ratios. */
async function chainCaptures(runtime, startUs, endUs) {
  const cs = new ChainStore(join(runtime, 'options-chains')), out = [];
  const first = Math.ceil(startUs / 900e6) * 900e6;
  for (let t = first + 600e6, k = 0; t <= endUs; t += 900e6, k++) {
    const capturedAt = Math.floor(t / 1000), spot = +(600 + 1.25 * k - (k % 3) * 0.4).toFixed(2), contracts = [];
    for (const [expiration, iv0] of [['2026-10-13', 0.18], ['2026-10-16', 0.2], ['2026-11-20', 0.22]]) for (let j = -10; j <= 10; j++) for (const putCall of ['CALL', 'PUT']) {
      const strike = 600 + 5 * j, iv = +(iv0 + Math.abs(j) * 0.002 + (putCall === 'PUT' ? 0.01 : 0)).toFixed(4);
      contracts.push({ symbol: 'QQQ  ' + expiration.slice(2).replace(/-/g, '') + (putCall === 'CALL' ? 'C' : 'P') + String(strike * 1000).padStart(8, '0'), expiration, settlement: 'P', putCall, strike, multiplier: 100, nonStandard: false,
        gamma: +(0.05 / (1 + Math.abs(strike - spot) / 5)).toFixed(5), iv, openInterest: 1000 + 37 * ((j + 10) * 3 + k) % 900, volume: 10 * k + Math.abs(j), delta: null, bid: null, ask: null, lastPrice: null, mark: null, quoteTime: null });
    }
    await cs.save(packChain({ source: 'schwab', underlying: 'QQQ', spot, last: spot, capturedAt, quoteTime: capturedAt - 1000, delayed: false, standardMultiplier: 100, underlyingPointValue: 1, gammaFrom: 'provider', contracts }));
    await cs.noteRatio('QQQ', capturedAt, 'NQ', +(41 + k * 0.001).toFixed(4), 'synthetic fixture ratio');
    out.push(capturedAt);
  }
  return out;
}

if (import.meta.url === 'file://' + process.argv[1] || process.argv[1]?.endsWith('make-fixture.mjs')) {
  const a = args();
  if (!a.runtime) { console.error('usage: make-fixture.mjs --runtime <absolute dir> [--day YYYY-MM-DD] [--from HH:MM (UTC)] [--minutes N] [--instruments N] [--rate N] [--later HH:MM --later-minutes N] [--chains] [--prev-day D --prev-from HH:MM --prev-minutes N] [--extra K,K]'); process.exit(2); }
  const extra = a.extra ? String(a.extra).split(',').filter(Boolean) : [];
  const prev = a.prevDay ? { day: a.prevDay, from: a.prevFrom, minutes: Number(a.prevMinutes || 40) } : null;
  const r = await makeFixture({ runtime: resolve(a.runtime), day: a.day, from: a.from, minutes: Number(a.minutes || 70), instruments: Number(a.instruments || 12), rate: Number(a.rate || 4),
    later: a.later || null, laterMinutes: Number(a.laterMinutes || 110), laterInstruments: Number(a.laterInstruments || 2), chains: Boolean(a.chains), prev, extra });
  console.log(JSON.stringify({ ...r, note: 'synthetic simulator recording — offline harness check only, never acceptance' }, null, 2));
}

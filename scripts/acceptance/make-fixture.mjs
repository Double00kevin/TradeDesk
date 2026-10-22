// Small synthetic recording for running the acceptance harness OFFLINE (container / CI), never for acceptance itself.
// Writes `<runtime>/live-store/<day>/sim/<KEY>/…` with the desk's simulator and recorder (the fixture is input data; the
// harness's expected values are derived from these files by its own reader, scripts/acceptance/lib/recording.mjs).
// Each instrument: a subscription with trade-history back-fill (HTO … history rows … HTE, as the desk records it), then
// `minutes` of live book / MBO / BBO / trades.
//
//   node scripts/acceptance/make-fixture.mjs --runtime <absolute dir> [--day 2026-10-12] [--from 13:20] [--minutes 70] [--instruments 12] [--rate 4]
import { join, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { Simulator } from '../../server/desk/simulator.mjs';
import { Recorder } from '../../server/desk/recorder.mjs';
import { args } from './lib/browser.mjs';

export const FIXTURE_KEYS = ['CME:ESZ6', 'CME:NQZ6', 'CBOT:YMZ6', 'CME:RTYZ6', 'NYMEX:CLZ6', 'COMEX:GCZ6', 'CME:6EZ6', 'CBOT:ZNZ6', 'CBOT:ZBZ6', 'CME:MESZ6', 'CME:MNQZ6', 'CME:6JZ6'];

export async function makeFixture({ runtime, day = '2026-10-12', from = '13:20', minutes = 70, instruments = 12, rate = 4, seed = 11 }) {
  const store = join(runtime, 'live-store');
  const startUs = Date.parse(day + 'T' + from + ':00Z') * 1000, endUs = startUs + minutes * 60e6;
  let now = startUs;
  const sim = new Simulator({ seed, rate, historyHours: 1, clock: () => now });
  const rec = new Recorder(store);
  sim.onLine(l => rec.write('sim', l, now));
  const keys = FIXTURE_KEYS.slice(0, instruments);
  keys.forEach((k, i) => {
    const [ex, sym] = k.split(':');
    sim.send({ op: 'sub', id: 10 + i, ex, sym, depth: true, mbo: true });
    rec.write('sim', ['HTO', k, 'subscribe', Math.floor((startUs - 3600e6) / 1e6), 100 + i], now); // the desk records the window it asks for
    sim.send({ op: 'trades', id: 100 + i, ex, sym, start: 0 });
  });
  for (let t = startUs + 250e3; t <= endUs; t += 250e3) { now = t; sim.pump(t); }
  await rec.close();
  if (rec.failures) throw Error('recorder failures: ' + JSON.stringify(rec.errors));
  await mkdir(join(runtime, 'desk'), { recursive: true });
  // The desk's own settings for the isolated runtime: no instruments, nothing connects by itself.
  await writeFile(join(runtime, 'desk', 'settings.json'), JSON.stringify({ instruments: [], autoConnect: false, schwab: { enabled: false } }, null, 2));
  return { store, keys, startUs, endUs, lines: rec.lines };
}

if (import.meta.url === 'file://' + process.argv[1] || process.argv[1]?.endsWith('make-fixture.mjs')) {
  const a = args();
  if (!a.runtime) { console.error('usage: make-fixture.mjs --runtime <absolute dir> [--day YYYY-MM-DD] [--from HH:MM (UTC)] [--minutes N] [--instruments N] [--rate N]'); process.exit(2); }
  const r = await makeFixture({ runtime: resolve(a.runtime), day: a.day, from: a.from, minutes: Number(a.minutes || 70), instruments: Number(a.instruments || 12), rate: Number(a.rate || 4) });
  console.log(JSON.stringify({ ...r, note: 'synthetic simulator recording — offline harness check only, never acceptance' }, null, 2));
}

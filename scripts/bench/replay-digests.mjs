// Replay digest comparison (server-residuals batch): replays the replay-test fixtures through a desk and prints, per
// fixture, instrument and replay time, the SHA-256 of Market.stateDigest() in full and with the fields this batch adds
// removed ("comparable": tape.meta, heat-column m and i (hub2), bookWait / bookRebuilt, counters.droppedBeforeImage,
// inst.increments). Run it against two checkouts and compare:
//
//   node scripts/bench/replay-digests.mjs [--root <repo checkout>] > digests.json
//
// The fixtures are synthetic (simulator and hand-built lines, written with the real Recorder); nothing here is a recording.
import { mkdtemp, rm, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL, fileURLToPath } from 'node:url';

const arg = process.argv.indexOf('--root'), ROOT = resolve(arg > 0 ? process.argv[arg + 1] : join(dirname(fileURLToPath(import.meta.url)), '..', '..'));
const load = p => import(pathToFileURL(join(ROOT, p)).href);
const dumpAt = process.argv.indexOf('--dump'), DUMP = dumpAt > 0 ? resolve(process.argv[dumpAt + 1]) : null; // --dump <dir>: each comparable digest as a file (to locate a difference)
const { Simulator } = await load('server/desk/simulator.mjs');
const { Recorder } = await load('server/desk/recorder.mjs');
const { DeskService } = await load('server/desk/service.mjs');
process.env.TRADEDESK_DESK_AUTOCONNECT = '0';
const quiet = console.log; console.log = () => {};

const HOUR = 3600e6, MIN = 60e6;
const A = 'CME:ESZ6', B = 'CME:NQZ6';
const trade = (key, exchUs, price, size, side, agg = '', pass = '', cond = '') => ['T', key, 'U', exchUs, price, size, side, agg, pass, cond, exchUs + 1500, 0, 0, 0];

async function write(root, lines) { const rec = new Recorder(root); for (const [t, m] of lines) rec.write('sim', m, t); await rec.close(); if (rec.failures) throw Error('recorder failures'); }
/** Simulator recording from startUs for `minutes` (both instruments subscribed; optional GAP + resubscribe at gapAtMin). */
async function simulated(root, startUs, minutes, { gapAtMin = null, corrections = 0, seed = 7 } = {}) {
  let now = startUs + 5e6;
  const sim = new Simulator({ seed, rate: 1.2, historyHours: 0.2, clock: () => now, corrections });
  const rec = new Recorder(root); sim.onLine(l => rec.write('sim', l, now));
  const subscribe = () => { for (const [i, k] of [A, B].entries()) sim.send({ op: 'sub', id: 10 + i, ex: 'CME', sym: k.split(':')[1] }); };
  subscribe(); for (const [i, k] of [A, B].entries()) sim.send({ op: 'trades', id: 20 + i, ex: 'CME', sym: k.split(':')[1], start: 0 });
  for (let t = startUs + 6e6; t <= startUs + minutes * MIN; t += 1e6) {
    now = t;
    if (gapAtMin != null && t === startUs + gapAtMin * MIN) { for (const k of [A, B]) rec.write('sim', ['GAP', k, 'synthetic'], now); subscribe(); }
    sim.pump(t);
  }
  await rec.close(); if (rec.failures) throw Error('recorder failures');
  return startUs + minutes * MIN;
}
const fixtures = {
  // Ordinary session hours, no gap: everything but the new fields must be identical.
  'sim-2026-10-06-plain': { keys: [A, B], build: root => simulated(root, Date.UTC(2026, 9, 6, 13) * 1000, 45), at: [10, 30, 45] },
  'sim-2026-10-06-corrections': { keys: [A, B], build: root => simulated(root, Date.UTC(2026, 9, 6, 13) * 1000, 30, { corrections: 0.05 }), at: [15, 30] },
  // A feed gap with a fresh image: the order book's rebuild image is now applied (intended difference after the gap).
  'sim-2026-10-06-gap': { keys: [A, B], build: root => simulated(root, Date.UTC(2026, 9, 6, 13) * 1000, 30, { gapAtMin: 15 }), at: [10, 14, 20, 30] },
  // Thanksgiving: CME equity trades through 12:00 CT and reopens 17:00 CT for trade date Friday — no session rollover at 17:00 (intended).
  'sim-2026-11-26-thanksgiving': { keys: [A, B], build: root => simulated(root, Date.UTC(2026, 10, 26, 22, 50) * 1000, 30), at: [5, 15, 30] },
  // Hand-built prints with order ids, receive time and a condition text; one price-increment table with two bands (variable tick).
  'hand-ids-and-bands': { keys: ['CME:OZNZ6'], build: async root => {
    const t0 = Date.UTC(2026, 9, 6, 13, 10) * 1000, k = 'CME:OZNZ6';
    await write(root, [[t0, ['INC', 1, k, 0, [[0, '>=', 0.05, '<', 0.005, 3], [0.05, '>=', null, '', 0.015625, 6]]]], [t0 + 1e6, trade(k, t0 + 1e6, 0.04, 5, 'B', '111', '222')], [t0 + 2e6, trade(k, t0 + 2e6, 0.0625, 3, 'S', '', '', 'X')], [t0 + 3e6, trade(k, t0 + 3e6, 0.078125, 1, 'B', '333', '')]]);
    return t0 + 10e6; }, at: [0.2] },
};

const sha = t => createHash('sha256').update(t).digest('hex').slice(0, 16);
function comparable(digest) {
  const d = JSON.parse(digest), s = d.snap || {};
  if (s.tapeNotes) delete s.tapeNotes.meta;
  delete s.bookWait; delete s.bookRebuilt;
  for (const col of [...(s.heat?.fine || []), ...(s.heat?.coarse || [])]) { delete col.m; delete col.i; } // i: book image / MBO rebuild mark (hub2)
  if (s.inst) delete s.inst.increments;
  if (d.counters) delete d.counters.droppedBeforeImage;
  return JSON.stringify(d);
}
const out = { root: ROOT, fixtures: {} };
for (const [name, f] of Object.entries(fixtures)) {
  const runtime = await mkdtemp(join(tmpdir(), 'td-digests-'));
  try {
    const endUs = await f.build(join(runtime, 'live-store')), fromUs = endUs - 3 * 86400e6; // the whole recording
    const desk = new DeskService({ runtime, bridgeExe: 'none', bridgeConfig: 'none' }); desk.settings.replayKeyframes = false;
    const o = await desk.openReplay({ source: 'sim', keys: f.keys, fromUs, toUs: endUs + 60e6 }), r = desk.replayFor(o.id);
    const first = r.session.firstUs, rows = [];
    for (const m of f.at) {
      const target = Math.min(endUs, first + m * MIN);
      await desk.controlReplay({ id: o.id, action: 'seek', value: target });
      for (const id of r.ids) {
        const dg = desk.markets.get(id).stateDigest(), row = { at: new Date(target / 1000).toISOString(), market: id.split('|')[1], full: sha(dg), comparable: sha(comparable(dg)) }; rows.push(row);
        if (DUMP) { await mkdir(DUMP, { recursive: true }); await writeFile(join(DUMP, [name, row.at, row.market].join('_').replace(/[^A-Za-z0-9._-]/g, '-') + '.json'), comparable(dg)); }
      }
    }
    for (const x of desk.replays.values()) x.session.close();
    out.fixtures[name] = rows;
  } finally { await rm(runtime, { recursive: true, force: true }); }
}
quiet(JSON.stringify(out, null, 1));
process.exit(0);

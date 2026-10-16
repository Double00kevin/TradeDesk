// GPT FIX8 review: a Close of replay X that is already running when the desk stops, and that settles (fails or
// succeeds) while shutdown is still persisting replay Y, or later while shutdown waits for running Closes. Runs the
// real desk (public request handler), the real stopDeskRecorded and writes the real shutdown result. Lifecycle
// (sources, recorder, GEX, windows) are counters; files are in a temporary runtime. No process is started.
//   node tests/helpers/lost-close-scenario.mjs <variant> <resultDir> <requestId>   → prints the outcome as JSON
// Variants: <list|checkpoint|success>-<before|during>   (failure kind; settles before the drain, or while it waits)
import { mkdir, readFile, rm, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stopDeskRecorded, SHUTDOWN_RESULT } from '../../server/desk/shutdown.mjs';
import { H13, A, temp, trade, recordLines, deskFor, client } from './replay-fixtures.mjs';

const t = H13 + 600e6, range = { source: 'sim', keys: [A], fromUs: H13, toUs: H13 + 1200e6 };
const tick = () => new Promise(f => setImmediate(f));
const pause = ms => new Promise(f => setTimeout(f, ms));
const within = (p, ms = 5000) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(Error('not settled within ' + ms + ' ms')), ms).unref())]);

export const VARIANTS = ['list-before', 'list-during', 'checkpoint-before', 'checkpoint-during', 'success-before', 'success-during'];

export async function lostCloseScenario({ variant, resultDir, requestId, pid = process.pid }) {
  if (!VARIANTS.includes(variant)) throw Error('Unknown variant ' + variant);
  const [kind, when] = variant.split('-'), runtime = await temp(), held = [];
  let stopping = null, close = null;
  try {
    await recordLines(join(runtime, 'live-store'), [[t, trade(A, t, 6000, 2, 'B')], [t + 1e6, trade(A, t + 1e6, 6000.25, 3, 'S')]]);
    const d = deskFor(runtime), ops = client(d);
    const open = async () => { const o = await ops.call('replay-open', range); await ops.call('replay', { id: o.id, action: 'seek', value: t + 2e6 }); return o; };
    const x = await open(), y = await open(), rx = d.replayFor(x.id);
    await d.persistReplays(); // both saved at 13:10:02 / 5, each with its checkpoint
    const ckpt = g => join(runtime, 'desk', 'replay-checkpoints', g + '.ckpt');
    // Checkpoint-file writes can be held per replay group.
    const holds = new Map(), realWrite = d.writeCheckpointFile.bind(d);
    d.writeCheckpointFile = async (path, body) => { const h = [...holds.values()].find(h => !h.used && path.includes(h.group + '.ckpt')); if (h) { h.used = true; h.entered(); await h.gate; } return realWrite(path, body); };
    const hold = group => { const h = { group, used: false }; h.inside = new Promise(f => { h.entered = f; }); h.gate = new Promise(f => { h.release = f; }); holds.set(group, h); held.push(h); return h; };
    // Lifecycle counters.
    const n = { sourceStops: 0, recorderCloses: 0, gexCloses: 0, windowCloses: 0 };
    d.sources = new Map([['stub', { stop: async () => { n.sourceStops++; } }]]);
    d.recorder = { failures: 0, errors: [], close: async () => { n.recorderCloses++; } };
    d.gex.close = () => { n.gexCloses++; };
    for (const c of d.clients) c.ws.close = () => { n.windowCloses++; };
    // X: a scheduled checkpoint write is held; X's Close starts and waits for it.
    const hx = hold(x.group); d.scheduleDurableCheckpoint(rx, 0); await hx.inside;
    // The failure X's Close will meet: its saved-list update is refused (EIO; every other list write succeeds), or its
    // checkpoint cannot be removed (a non-empty folder stands where the file was: EISDIR on Linux, EPERM on Windows).
    if (kind === 'list') { const real = d.writeReplaysFile.bind(d); d.writeReplaysFile = async (p, text) => { if (!text.includes(x.group)) throw Object.assign(Error('simulated disk error'), { code: 'EIO' }); return real(p, text); }; }
    if (kind === 'checkpoint') { await rm(ckpt(x.group), { force: true }); await mkdir(join(ckpt(x.group), 'kept'), { recursive: true }); }
    close = ops.call('replay', { id: x.id, action: 'close' }); await tick(); await tick();
    // Y's shutdown checkpoint write is held: shutdown is persisting Y.
    const hy = hold(y.group);
    let settled = false;
    stopping = stopDeskRecorded({ desk: d, dir: resultDir, requestId, pid }).finally(() => { settled = true; });
    await within(hy.inside);
    let closeReply;
    if (when === 'before') { // X's Close settles while shutdown is still persisting Y
      hx.release(); closeReply = await within(close);
      await pause(20);
      if (settled) throw Error('stop() finished while Y was still held');
      hy.release();
    } else { // persistence finishes; X's Close settles while shutdown waits for it
      hy.release(); await pause(50);
      if (settled) throw Error('stop() finished while X\'s Close was still running');
      hx.release(); closeReply = await within(close);
    }
    const result = await within(stopping);
    const xSaved = (await deskFor(runtime).savedReplays()).some(s => s.group === x.group);
    const xCheckpoint = await stat(ckpt(x.group)).then(s => (s.isDirectory() ? 'folder' : 'file'), () => null);
    return { variant, closeReply: { ok: closeReply.ok, saveError: closeReply.saveError ?? null }, result, written: JSON.parse(await readFile(join(resultDir, SHUTDOWN_RESULT), 'utf8')), cleanup: n, xSaved, xCheckpoint, xGroup: x.group };
  } finally {
    for (const h of held) h.release?.();
    await Promise.allSettled([close, stopping].filter(Boolean).map(p => within(p)));
    await rm(runtime, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [variant, resultDir, requestId] = process.argv.slice(2);
  const out = await lostCloseScenario({ variant, resultDir, requestId });
  process.stdout.write(JSON.stringify({ pid: process.pid, ...out }) + '\n');
}

// Persisted replay keyframes (item 4): the in-memory replay checkpoints (taken every 5 minutes of replay time, see
// DeskService.takeCheckpoint), written per instrument under <runtime>/live-store-derived/ so a later replay of the same
// range resumes from the nearest one instead of replaying from the start of the range.
//
// A keyframe is used only by a replay whose context matches exactly — the same source, instrument, range start, session
// seed, heat-grid, market settings, signal options and replay engine version — and only while the recording still holds
// exactly the bytes its state was built from (verifyReadIdentity). Keyframes are a cache: refused ones are deleted, and
// deleting them all costs only speed. The first replay of a range is always cold.
//
// Layout: <derived>/<day of fromUs>/<source>/<KEY>/keyframes/<contextHash>/<atUs>.kf, next to that day's seek indexes,
// so retention (prune) and the disk budget work per recording day.

import { readFile, writeFile, rename, unlink, mkdir, readdir, rm, stat, open } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { serialize, deserialize } from 'node:v8';
import zlib, { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { encodeState, decodeState, compressBody, decompressBody, BIG_CHUNK } from './checkpoint.mjs';
import { derivedRoot } from './seek-index.mjs';

/**
 * Version of everything that determines replay state. A keyframe written by one version is never used by another, so
 * engine changes can never resume from state built by older code. tests/desk-replay-engine-lock.test.mjs fails when a
 * replay-state source changes without a new entry here: add the new version and its fingerprint (the test prints it).
 */
export const REPLAY_ENGINE_VERSION = 24;
export const REPLAY_ENGINE_HISTORY = {
  1: 'a868ac06640e3592972e03f266b803155becf22675e850fd59c7f18bd40b95eb', // Oct 16: replay signals on recorded receive time (item 2), per-instrument positions (item 4)
  2: '35b0a1406ee03ba0f014e2db9a39eaead31c692aea52235666cf14ad931d1408', // Oct 16: heat sampling skips MBO levels inside the MBP range (item 5; digest-identical)
  3: 'dee2d42e67db9d55d61c8b4d8ef9a03570f17f4c991709566f5292856da4a0f4', // Oct 16: history back-fill planning without string keys; already-ordered rows not re-sorted (item 5; digest-identical)
  4: '97524dbf2263f68f5398dde3e8fbc617dfacdb7a707a755a3bb9e47e823d9b82', // Oct 16: sessionStart reuses its result within a UTC minute (item 5; digest-identical)
  5: '807cff9d9f58e06d9582fc0b18576299d16b4173f877350e9af2a5c9d1832c0f', // Oct 21: heat samples across a recording gap fire in batches with event-loop turns between (feed-drop fix; same order, digest-identical)
  6: '9c554d0169adef61bbb628366283ced73cd2be8a513c2b3aff23209be47ab8fd', // Oct 21: back-fill merges in pieces (history-merge.mjs; columnar window rows, tape-order trade-id list; the replay waits for a merge) — results identical to v5, but the saved market state has new shapes (fix/backfill-stall)
  7: 'a23e334559ea1aaac26d1edf02243eca51567a1f45896dcdab706fb4fdd13ea7', // Oct 22 (merged on top of v6 back-fill): formatTick keeps a negative treasury value's sign (-0'16, was -1'16); display text only (alert messages), replay state digest-identical (reference step 10a)
  8: '2d6b1f6f20bdb96943040ecbcf9d5df3d50953f69fbeff04baed9edf664c803f', // Oct 22: signal evidence labels (rules v2: iceberg basis native/unclassified with refill/re-add counts, sweep grouping order-id/time-side); same signals at the same times, but their details and the saved order state gain fields, so v7 keyframes are not reused (heatmap-mbo step 6c)
  9: '8d05baae2d18f403ee0bd21d7b2f1c084f592682a8d4bf961217a39379d65f27', // Oct 22: recording recovery (recovery.mjs, now fingerprinted): a segment that is not intact is read piece by piece — up to its last complete record, past a cut-off member and damage, only lines that are records — so damaged recordings give different (more, never duplicated) messages and counts; intact segments read exactly as before (replay-durability step 7c; merged on top of v8 heatmap-mbo)
  10: 'aca174e74868e10e8d19ec597fde72657199d22a7212c6024dbf78e4d7ac599f', // Oct 22: session.mjs gains the exchange-calendar hook (setSessionCalendar; plain* helpers split out); the server never installs a calendar, so replay state is digest-identical (sessions step 10b; merged on top of v9)
  11: 'e7a362b29dae499bf7aeaa764c2b7de94926271fdbc49c256e568c179a6dae34', // Oct 22 (server-residuals): the server's session rules follow the exchange calendar (rollovers, provider session values, alert segments on holidays/early closes; the table's identity is in keyframe contexts and durable checkpoints); heat columns record the MBP range (m: which levels came from MBP / MBO); price-book updates before the image are dropped (subscription, source stop, feed gap — GAP also restarts the MBO rebuild); prints keep their order ids, receive time and condition text (tape.meta); variable-tick INC bands on the instrument with a common-divisor grid. Fixed-tick, gap-free, holiday-free replays: digest-identical apart from tape.meta (scripts/bench/replay-digests.mjs)
  12: 'bdce12cf252647b91307c10b282cd654a3ea66589acf36ae4da795d513bb5373', // Oct 22 (residuals-hub2): heat columns mark book images / MBO rebuilds (i); order-flow signals rules v3 — revised or withdrawn by trade corrections (revisions, withdrawn, stopRunWithdrawn; the correction log names them), settable detection options with stop-run ticks and synthetic (new-id) icebergs (off by default) in the keyframe context; the heat window is ±400 band ticks on variable-tick instruments (instrument.mjs gridBands); CBOT grain / YM markets take their session group (session.mjs keys, calendar v2); the per-order feed hooks (never state); recovery.mjs gains seek-point hooks for damaged segments (records unchanged). Fixed-tick, correction-free replays: digest-identical apart from the i marks (scripts/bench/replay-digests.mjs comparable)
  13: 'dcdd29cf60353dabc61840b83360e03a11623e18dca003b7e257f1556bd0f55f', // Oct 22 (perf/replay-seek-budgets): same replay results (digest-identical on the replay fixtures and the full-scale synthetic day), new code paths and saved shapes — tape.meta trimmed through a kept iterator; heat columns from dense window arrays (previous column kept as Market.heatPrev, the series' maps emptied); instruments replayed in worker threads for long seeks (replay-apply.mjs, replay-worker.mjs); checkpoint copies one market per turn (the session waits); keyframe format 2 / durable format 3 with packed, part-encoded states; advances yield every 50 ms
  14: 'e20db398003ec3652ba9aba2d7c8ba8bd3092112d5f0fc4c3df735359aef5048', // Oct 22 (fix/coarse-book-speed): a coarse heat column's book speed (e) is the mean of the fine columns' speeds over its 2 s, as the browser builds it (was the last 250 ms column's)
  15: '585ee73e0379ae69ef9c42c9a9de5285b6a17986aa8f28a278fe04f58710c792', // Oct 22 (fix/iceberg-peak): a market-by-order image starts a rebuild also when the book is ready (resubscription without a GAP)
  16: '63e0f81cdb1cfe7ce9a62db9dd09dde1b74021e770eb2ae324a28abc5b747d17', // Oct 23 (fix/full-day-replay): the order book's rebuild bookkeeping is bounded by the book (OrderBook.wasTouched: resting orders by where their entry came from, deleted ones for 60 s / the last 262,144 deletions; was every id updated since the rebuild began — gigabytes and V8's Set limit on a full MBO day replayed from a range without an image). Same decisions on every recorded day (scan: 1.11 billion lines, 515 images, no image entry for an order deleted more than 1.7 s before it); the saved order-book state changes shape, so v15 keyframes are not reused. Calendar identity counts only the replay's instruments' groups (a futures replay of today runs in workers with Schwab connected); a parallel seek replaces each market as it is decoded (one full-day set held, not two)
  17: '7098ec06e59525831bb8182bfdabc542feaedf24e79e60c590344f5f126ce0ad', // Oct 24 (fix/replay-mbo-warmup): a replay market starting at its range start warms its books up from the latest market-by-order rebuild start and market-by-price image recorded within the 24 h before it (book-warmup.mjs, book-events.mjs; docs/LIVE_PROTOCOL.md#replay-book-warmup) — the order book is ready from the range start whenever such an image exists (2026-10-23 whole day: ESZ6 was "rebuilding" at 11:58 CT), book state only, no output from before the range start; a market samples heat from its first line of the range on (before it its books were empty in v16, so no column; warmed books would make columns depend on the session seed); Market's book rules shared by apply() and the warm-up (same results). Replays whose recording holds no image in that window: digest-identical
  19: '02bb207e27001d367e03c48d6a7378960a36867e4d15f0db7d7185d81492644d', // Oct 30 (PR #109): a history row that carries a trade id (Rithmic rows carry none) is registered at its tape index by the merge, so corrections and cancels of back-filled prints apply; a row whose id the tape already holds in the current session is not added and the print it names is taken out of the planner's held accounting; the state digest carries open windows' ids. Recordings without ids on history rows replay exactly as before.
  20: '929b60e5e020fa510d3dc4815bcf4234d7ee87714dd61a2f8863b5dd674f1801', // Nov 3 (chore/remove-second-stock-feed): source comments only; same replay results
  21: '03b734e412d320a4eeebbfc1e6d2832a3ef05f2c2ddb49536daa7ceda59bcdc5', // Nov 3 (feat/schwab-futures): a fresh replay market of a Schwab future outside the desk's table starts from the tick and point value the desk kept (seedInstrument); same replay results for everything else
  22: 'cb0f259ab23fd30f0d9b2bbcd6badac716eac8e3157eb5789c279120b3417eda', // Nov 4 (feat/schwab-forex): currency pairs: an FX session table and a price grid by rule; same replay results for everything else
  23: '463717b5abf78922dc8060674817d387bbfcac3db7c34bbab6268a1937b582f4', // Nov 16 (fix/stock-volume-and-image-books): a market's one-minute bar volumes (MB) go to the browser (snapshot minuteVolume, flush minutes); same replay results for markets without them
  24: '0c5f48f62aa36e48b89326d05af7b7e7829be6f76bd9cdfde58196c9ffc52397', // Nov 16 (fix/stock-volume-and-image-books): a book that arrives as whole images (Schwab; IMAGE_BOOK_SOURCES): a routine image counts as book activity (heat column e) and only the first after a subscription, stop, gap or empty book marks the column (i); same replay results for every other source
  18: '773a005538b204ebdfe9e231aabdd6c3517718af36ff7f000d1eea665b02dfef', // Oct 24 (fix/book-warmup-chain): the books at a fresh replay market's range start are those a replay run through from the latest image would hold — carried over from the day keyframes whenever one serves (the latest day keyframe before the range start of its own UTC day or of the instrument's previous recorded day, ≤ 3 days back; proven seed, warm books, unchanged recording, same price grid) plus the book lines from there (book-warmup.mjs; docs/LIVE_PROTOCOL.md#book-warmup-chain), else from the latest image in the 24 h window (v17), else cold. Results change where v17 was cold (now ready) and, with a day keyframe at hand, where an order rested across a resubscription image (it keeps its first-seen time / largest size, as run through); levels, orders and sizes are those v17 gave wherever v17 had an image. Every warm-up notes its outcome in the read identity (derived entries; a warm-up that found no day keyframe is refused once one appears where it looked); checkpoint.mjs decodeFields (only the books' parts of a keyframe)
};
/** Files (and DeskService methods) that define replay state, fingerprinted by the lock test. */
export const REPLAY_ENGINE_SOURCES = ['server/desk/market.mjs', 'server/desk/signals.mjs', 'server/desk/checkpoint.mjs', 'server/desk/replay.mjs', 'server/desk/history-merge.mjs',
  'server/desk/recovery.mjs', // which recorded lines a replay gets from a segment, and how they are counted (step 7c)
  'src/core/tape.mjs', 'src/core/book.mjs', 'src/core/heatmap.mjs', 'src/core/instrument.mjs', 'src/core/session.mjs',
  'server/desk/exchange-calendar.mjs', 'src/core/calendar.mjs', // the server's session rules follow the exchange calendar (v11); the table itself is identified in each keyframe's context
  'server/desk/replay-apply.mjs', 'server/desk/replay-worker.mjs', // how a line changes a replay market, and instruments replayed in worker threads (v13)
  'server/desk/book-warmup.mjs', 'server/desk/book-events.mjs']; // a fresh replay market's books warmed up from the latest images before its range start (v17)
export const REPLAY_ENGINE_METHODS = ['replayLine', 'buildReplay', 'openReplaySession', 'installReplay', 'parallelSeek', 'takeCheckpoint', 'warmReplayBooks'];

// 2 (perf/replay-seek-budgets): the state is encodeState bytes (packed heat columns, print fields and orders), compressed on
// its own (zstd where available) and stored as a Buffer in the file's object, which is gzip-framed without compression
// (level 0); a small header file (<atUs>.kfh: context, position, identity) lets a keyframe be found and verified without
// reading its state.
const KEYFRAME_FORMAT = 2;
const gzipAsync = promisify(gzip), gunzipAsync = promisify(gunzip);
const turn = () => new Promise(resolve => setImmediate(resolve));
const safe = key => key.replace(/[^A-Za-z0-9._-]/g, '_');
const dayOf = us => new Date(us / 1000).toISOString().slice(0, 10);
const canonical = v => JSON.stringify(v, (k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map(n => [n, x[n]])) : x));

/**
 * The context a keyframe of one instrument is valid for: what its state depends on besides the recording. (The session
 * seed — the replay's first message time, which seeds each market's session — is in the keyframe's position and checked
 * against the replay using it.)
 */
export function keyframeContext({ source, key, fromUs, gridUs, includeConditionTrades, heatHalfWindow, signals, calendar = null }) {
  // calendar: the exchange calendar the replay's session rules used (calendarIdentity, exchange-calendar.mjs) — a keyframe
  // built under another table version or text (or other live hours for the range) is not this replay's state.
  return { format: KEYFRAME_FORMAT, engine: REPLAY_ENGINE_VERSION, source, key, fromUs, gridUs, includeConditionTrades: includeConditionTrades !== false, heatHalfWindow, signals, calendar };
}
/** The settings a checkpointed Market state was built with (they go into its keyframe context). */
export function marketSettings(state) { return { includeConditionTrades: state.includeConditionTrades !== false, heatHalfWindow: state.fine?.half ?? 400, signals: state.signals?.o ?? null }; }
export const contextHash = ctx => createHash('sha256').update(canonical(ctx)).digest('hex').slice(0, 20);
function contextDir(store, ctx) {
  const d = derivedRoot(store); return d ? join(d, dayOf(ctx.fromUs), ctx.source, safe(ctx.key), 'keyframes', contextHash(ctx)) : null;
}
/** The folder holding one context's keyframes (null when the store has no derived root). */
export const keyframeDir = contextDir;
/**
 * The manifest of a context's precomputed day keyframes (day-keyframes.mjs: written for every recorded instrument of a closed
 * day by the desk's background job). Its keyframes are ordinary keyframes of this format; the manifest says which times are
 * the day's set, the session seed they were built with and which other seeds were proven to give the same state.
 */
export const DAY_MANIFEST = 'day.json';
/** A context folder's day manifest, or null. */
export async function readDayManifest(store, ctx) {
  const dir = contextDir(store, ctx); if (!dir) return null;
  try { const m = JSON.parse(await readFile(join(dir, DAY_MANIFEST), 'utf8')); return m && m.kind === 'day-keyframes' && canonical(m.context) === canonical(ctx) ? m : null; } catch { return null; }
}
/** The instrument's own part of a ReadTrace snapshot (listings and segments of that key only). */
export function identityFor(identity, key) {
  const derived = (identity.derived || []).filter(d => d.key === key);
  return { version: identity.version, listings: identity.listings.filter(l => l.key === key), segments: identity.segments.filter(s => s.key === key), ...(derived.length ? { derived } : {}) };
}
/** Combine per-instrument identities into one (the trace a resumed replay inherits). */
export function joinIdentities(parts) {
  const derived = parts.flatMap(p => p.derived || []);
  return { version: 1, listings: parts.flatMap(p => p.listings), segments: parts.flatMap(p => p.segments), ...(derived.length ? { derived } : {}) };
}

/**
 * Write one instrument's keyframe (atomic; an existing one is kept). Returns bytes written, or 0 when it already existed.
 * The state is given as `state` (read at once — a live market is captured in this call, before anything else runs) or
 * already encoded (`raw`: encodeState bytes; `body`: { codec, body } from compressBody, shared with a durable checkpoint).
 * Files: <atUs>.kf = gzip-framed v8 { format, codec, context, position, identity, state: compressed bytes }, then
 * <atUs>.kfh = v8 { format, context, position, identity } (the header a lookup reads).
 */
export async function writeKeyframe(store, ctx, { atUs, firstUs, consumed, lastUs, nextGridUs, identity, state = null, raw = null, body = null }) {
  const dir = contextDir(store, ctx); if (!dir) return 0;
  if (!body && !raw) raw = encodeState(state); // synchronous: the state as it is now
  const path = join(dir, atUs + '.kf');
  if (await stat(path).then(() => true, () => false)) return 0;
  const packed = body || await compressBody(raw); // off the event loop
  const position = { atUs, firstUs, consumed, lastUs, nextGridUs };
  // rawBytes: the state's encoded size, so a read can decompress it in one output chunk (readKeyframeRaw); unknown when only
  // the compressed body was given (null: the read estimates it).
  const file = await gzipAsync(serialize({ format: KEYFRAME_FORMAT, codec: packed.codec, context: ctx, position, identity, state: packed.body, rawBytes: raw ? raw.length : null }), { level: 0, chunkSize: BIG_CHUNK });
  const header = serialize({ format: KEYFRAME_FORMAT, context: ctx, position, identity });
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, 'context.json'), JSON.stringify(ctx)).catch(() => {});
  for (const [p, data] of [[path, file], [join(dir, atUs + '.kfh'), header]]) {
    const temp = p + '.' + randomUUID() + '.tmp';
    try { await writeFile(temp, data); await rename(temp, p); } catch (e) { await unlink(temp).catch(() => {}); throw e; }
  }
  return file.length + header.length;
}
/** Whether this context has a keyframe at atUs. */
export async function keyframeExists(store, ctx, atUs) { const dir = contextDir(store, ctx); return Boolean(dir) && await stat(join(dir, atUs + '.kf')).then(() => true, () => false); }
/** Times (µs) with a keyframe for this context, ascending. */
export async function keyframeTimes(store, ctx) {
  const dir = contextDir(store, ctx); if (!dir) return [];
  return (await readdir(dir).catch(() => [])).filter(n => /^\d+\.kf$/.test(n)).map(n => Number(n.slice(0, -3))).sort((a, b) => a - b);
}
const fits = (kf, ctx, atUs) => kf && kf.format === KEYFRAME_FORMAT && canonical(kf.context) === canonical(ctx) && kf.position?.atUs === atUs;
/** A keyframe's header only ({ position, identity }), or null when missing/damaged/not this context (the file itself when it has no header file). */
export async function readKeyframeHeader(store, ctx, atUs) {
  const dir = contextDir(store, ctx); if (!dir) return null;
  try {
    const kf = deserialize(await readFile(join(dir, atUs + '.kfh')));
    if (fits(kf, ctx, atUs) && await stat(join(dir, atUs + '.kf')).then(() => true, () => false)) return { position: kf.position, identity: kf.identity };
  } catch { /* no header file: read the keyframe */ }
  const kf = await readKeyframeFile(dir, ctx, atUs);
  return kf ? { position: kf.position, identity: kf.identity } : null;
}
/**
 * A whole file in as few reads as the OS allows (perf/start-and-live-budgets, F15.06). fs.readFile reads 512 KiB at a time,
 * each read one event-loop iteration: a full-day instrument's keyframe (15–60 MB) was 30–120 dependent reads, and right
 * after a desk start, when every iteration carries other work, reading a 12-instrument keyframe took seconds (container,
 * 60 ms of other work per iteration: the states phase 2.3 → 5.8 s). The same bytes.
 */
export async function readWholeFile(path) {
  const fh = await open(path, 'r');
  try {
    const size = (await fh.stat()).size, buf = Buffer.allocUnsafe(size); let got = 0;
    while (got < size) { const { bytesRead } = await fh.read(buf, got, size - got, got); if (!bytesRead) break; got += bytesRead; }
    return got === size ? buf : buf.subarray(0, got);
  } finally { await fh.close().catch(() => {}); }
}
async function readKeyframeFile(dir, ctx, atUs) {
  try { const file = await readWholeFile(join(dir, atUs + '.kf')); const kf = deserialize(await gunzipAsync(file, { chunkSize: oneChunk(file.length) })); return fits(kf, ctx, atUs) ? kf : null; } catch { return null; }
}
// Decompression in one output chunk (perf/start-and-live-budgets, F15.06): zlib hands its output to the event loop one
// chunk at a time, each chunk a callback in a later iteration; with 4 MiB chunks a full-day instrument's keyframe was ~30
// dependent callbacks (file framing + state), and when every iteration carried 60 ms of other work (a desk start) reading
// one took 2.4 s instead of 1.0 s. One chunk of the expected size: the same bytes. (An estimate that falls short only
// means a few more chunks.)
const MAX_ONE_CHUNK = 1 << 30;
const oneChunk = bytes => Math.min(MAX_ONE_CHUNK, Math.max(BIG_CHUNK, Math.ceil(bytes) + 65536));
const unzstdAsync = typeof zlib.zstdDecompress === 'function' ? promisify(zlib.zstdDecompress) : null;
/** A keyframe's state body decompressed (decompressBody's result) in one output chunk when its size is known or estimated. */
export function decompressKeyframeBody(codec, body, rawBytes = null) {
  const size = oneChunk(Number.isFinite(rawBytes) && rawBytes > 0 ? rawBytes : body.length * 5); // (state bodies compress about 4:1)
  if (codec === 'zstd' && unzstdAsync) return unzstdAsync(body, { chunkSize: size });
  if (codec === 'gzip') return gunzipAsync(body, { chunkSize: size });
  return decompressBody(codec, body);
}
/**
 * One keyframe: { position, identity, state } (state: fresh objects, ready for Market.adopt), or null when missing/damaged/not
 * this context. Decompression runs off the event loop; decoding the state is one synchronous step per instrument.
 */
export async function readKeyframe(store, ctx, atUs) {
  const kf = await readKeyframeRaw(store, ctx, atUs); if (!kf) return null;
  try { return { position: kf.position, identity: kf.identity, state: decodeState(kf.raw) }; } catch { return null; }
}
/** readKeyframe with the state still encoded ({ position, identity, raw }: decodeSteps/decodeState bytes), or null. */
export async function readKeyframeRaw(store, ctx, atUs) {
  const dir = contextDir(store, ctx); if (!dir) return null;
  try {
    const kf = await readKeyframeFile(dir, ctx, atUs); if (!kf || !Buffer.isBuffer(kf.state) && !(kf.state instanceof Uint8Array)) return null;
    const raw = await decompressKeyframeBody(kf.codec, kf.state, kf.rawBytes); await turn();
    return { position: kf.position, identity: kf.identity, raw };
  } catch { return null; }
}
export async function removeKeyframe(store, ctx, atUs) { const dir = contextDir(store, ctx); if (dir) { await unlink(join(dir, atUs + '.kf')).catch(() => {}); await unlink(join(dir, atUs + '.kfh')).catch(() => {}); } }

async function dirSize(path) {
  let total = 0;
  for (const e of await readdir(path, { withFileTypes: true }).catch(() => [])) {
    const child = join(path, e.name);
    if (e.isDirectory()) total += await dirSize(child);
    else if (e.name.endsWith('.tmp')) await unlink(child).catch(() => {}); // a write cut off by a stop
    else total += (await stat(child).catch(() => ({ size: 0 }))).size;
  }
  return total;
}
async function keyframeDirs(dayDir) { // every <source>/<KEY>/keyframes/<context> folder of one derived day
  const out = [];
  for (const source of await readdir(dayDir).catch(() => [])) for (const key of await readdir(join(dayDir, source)).catch(() => [])) {
    const base = join(dayDir, source, key, 'keyframes');
    for (const c of await readdir(base).catch(() => [])) out.push(join(base, c));
  }
  return out;
}
/**
 * Keep everything under the derived root within `maxBytes` (D3: 15% of the recorder's cap). Oldest recording days go first;
 * within the newest day, keyframes are thinned by doubling their spacing (kept: times on a multiple of the spacing from the
 * range start) before that day is removed too. Only <runtime>/live-store-derived is ever touched.
 * Returns { totalBytes, removedDays, spacingUs }.
 */
export async function enforceDerivedBudget(store, maxBytes, baseSpacingUs = 300e6) {
  const root = derivedRoot(store); if (!root) return { totalBytes: 0, removedDays: [], spacingUs: null };
  const days = (await readdir(root).catch(() => [])).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const sizes = new Map(); for (const d of days) sizes.set(d, await dirSize(join(root, d)));
  let total = [...sizes.values()].reduce((a, b) => a + b, 0); const removedDays = [];
  while (total > maxBytes && days.length > 1) { const d = days.shift(); await rm(join(root, d), { recursive: true, force: true }); removedDays.push(d); total -= sizes.get(d); }
  let spacingUs = null;
  if (total > maxBytes && days.length) {
    const dirs = await keyframeDirs(join(root, days[0]));
    // A day's precomputed keyframes (day-keyframes.mjs) are not thinned: their spacing is what keeps a cold seek of the day
    // within its budget. When thinning the others is not enough, the day goes whole (below).
    const dayTimes = new Map();
    for (const dir of dirs) { const m = JSON.parse(await readFile(join(dir, DAY_MANIFEST), 'utf8').catch(() => 'null')); dayTimes.set(dir, new Set(m?.kind === 'day-keyframes' ? m.times || [] : [])); }
    for (let every = baseSpacingUs; total > maxBytes && every < 86400e6;) {
      every *= 2; spacingUs = every;
      for (const dir of dirs) {
        const ctx = JSON.parse(await readFile(join(dir, 'context.json'), 'utf8').catch(() => 'null'));
        for (const n of (await readdir(dir).catch(() => [])).filter(x => /^\d+\.kf$/.test(x))) {
          const at = Number(n.slice(0, -3));
          if (dayTimes.get(dir).has(at)) continue;
          if (!ctx || (at - ctx.fromUs) % spacingUs !== 0) { for (const p of [join(dir, n), join(dir, n + 'h')]) { const s = (await stat(p).catch(() => ({ size: 0 }))).size; await unlink(p).catch(() => {}); total -= s; } }
        }
      }
    }
    if (total > maxBytes) { await rm(join(root, days[0]), { recursive: true, force: true }); removedDays.push(days[0]); total = 0; }
  }
  return { totalBytes: total, removedDays, spacingUs };
}
/**
 * Keyframe folders of one derived day whose context was built by another replay engine version: no replay of this engine can
 * use them (keyframeContext carries the version), so they only take disk. Removed; returns how many.
 */
export async function removeOtherEngineKeyframes(store, day) {
  const root = derivedRoot(store); if (!root) return 0; let n = 0;
  for (const dir of await keyframeDirs(join(root, day))) {
    const ctx = JSON.parse(await readFile(join(dir, 'context.json'), 'utf8').catch(() => 'null'));
    if (ctx && ctx.engine !== REPLAY_ENGINE_VERSION) { await rm(dir, { recursive: true, force: true }); n++; }
  }
  return n;
}
/** Every <source>/<KEY>/keyframes/<context> folder of one derived day that holds a day manifest, with the manifest. */
export async function dayKeyframeSets(store, day) {
  const root = derivedRoot(store); if (!root) return [];
  const out = [];
  for (const dir of await keyframeDirs(join(root, day))) {
    const m = JSON.parse(await readFile(join(dir, DAY_MANIFEST), 'utf8').catch(() => 'null'));
    if (m?.kind === 'day-keyframes') out.push({ dir, manifest: m, bytes: await dirSize(dir) });
  }
  return out;
}
/** Remove one context folder (a day's keyframe set leaving the retention window). */
export async function removeKeyframeDir(dir) { await rm(dir, { recursive: true, force: true }); }
/** Retention: remove the derived files of recording days that no longer exist (pruned or deleted). */
export async function pruneDerived(store, rawDays) {
  const root = derivedRoot(store); if (!root) return [];
  const keep = new Set(rawDays), removed = [];
  for (const d of (await readdir(root).catch(() => [])).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x))) if (!keep.has(d)) { await rm(join(root, d), { recursive: true, force: true }); removed.push(d); }
  return removed;
}

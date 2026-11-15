// Desk service: owns market-data sources (Rithmic bridge, simulator, recorded replay),
// per-instrument Market state, the recorder and every connected desk window.
//
// Market ids are "<source>|<EXCHANGE:SYMBOL>", e.g. "rithmic|CME:ESZ6", "sim|CME:NQZ6",
// "replay-3|CME:ESZ6". The UI labels the source on every panel.

import { readFile, writeFile, mkdir, rename, readdir, unlink, stat, open } from 'node:fs/promises';
import { readFileSync, writeFileSync, mkdirSync, renameSync, unlinkSync } from 'node:fs';
import { join, sep } from 'node:path';
import { randomUUID } from 'node:crypto';
import { serialize, deserialize } from 'node:v8';
import { gzip, gunzip } from 'node:zlib';
import { promisify } from 'node:util';
import { Market, MERGE_PIECES_FROM, priceGrid } from './market.mjs';
import { captureSnapshot, largeSnapshot } from './snapshot-text.mjs';
import { fairTurn, backgroundTurn, inForeground, idleTurn, foregroundActive } from './turns.mjs';
import { BridgeProcess } from './bridge.mjs';
import { AdapterRegistry, simAdapter } from './adapters.mjs';
import { Recorder, ReadTrace, verifyReadIdentity, rangeCoverage, hourIndex, hourSegments, linesInRange, prefetchCoverage } from './recorder.mjs';
import { watchOpen } from './open-watch.mjs';
import { toPortable, fromPortable, decodeSteps, compressBody, decompressBody, BIG_CHUNK } from './checkpoint.mjs';
import { ReplaySession, checkSpeed, checkStep, GRID_MS } from './replay.mjs';
import { normaliseSignalSettings, signalOptions } from './signal-settings.mjs';
import { BreadthReader } from './breadth.mjs';
import { CatalystReader } from './catalysts.mjs';
import { NewsReader } from './news.mjs';
import { AlpacaNews, readAlpacaKeys } from './alpaca-news.mjs';
import { ALPACA_FEED } from '../../src/core/news.mjs';
import { CalendarReader } from './events-calendar.mjs';
import { StockCardReader, CARD_SYMBOL } from './stock-card.mjs';
import { SchwabAccountReader } from './schwab-account.mjs';
import { normaliseCatalystSettings, publicCatalystSettings } from '../../src/core/catalysts.mjs';
import { BREADTH_DEFAULTS, normaliseBreadthSettings } from '../../src/core/breadth.mjs';
import { SECTOR_DEFAULTS, THEME_DEFAULTS, normaliseFunds } from '../../src/core/rotation.mjs';
import { MEGA_DEFAULTS } from '../../src/core/megacaps.mjs';
import { keyframeContext, marketSettings, writeKeyframe, keyframeExists, keyframeTimes, readKeyframe, readKeyframeRaw, readKeyframeHeader, removeKeyframe, identityFor, joinIdentities, enforceDerivedBudget, readDayManifest } from './keyframes.mjs';
import { DayKeyframes, seedServes, isDayKeyframe } from './day-keyframes.mjs';
import { derivedRoot, readSeekIndex, writeSeekIndex, readPieceIndex, writePieceIndex } from './seek-index.mjs';
import { RECOVERY_VERSION } from './recovery.mjs';
import { refFields, applyReplayLine, seedInstrument } from './replay-apply.mjs';
import { warmUpBooks, verifyWarmups } from './book-warmup.mjs';
import { parallelReplay, workerCount, keyframeDue } from './replay-worker.mjs';
import { judge, seekKind, missLine, memoryReport, HEAP_BUDGET_BYTES, HEAP_PRESSURE, CHECKPOINT_ROOM, seekWorkersFor } from './replay-budgets.mjs';
import { HEAP_REFUSE_BYTES } from './hub-metrics.mjs';
import { AlertEngine } from './alerts.mjs';
import { PatternStore } from './patterns.mjs';
import { GexService, CAPTURE_TICK_MS, CHAIN_SIZES } from './gex.mjs';
import { BookMakers } from './book-makers.mjs';
import { SchwabSource } from './schwab.mjs';
import { WindowsCredStore } from './credstore.mjs';
import { sessionStart, sessionKey } from '../../src/core/session.mjs';
import { journalRequest } from './journal-store.mjs';
import { splitKey, decimalsFor } from '../../src/core/instrument.mjs';
import { sourceAlertText, sourceStatusText, stopCauseText } from '../../src/core/source-status.mjs';
import { windowMemoryText, WINDOW_MEMORY_LOG_MS } from '../../src/core/window-memory.mjs';
import { StallWatch } from './stall-watch.mjs';
import { loadVerifiedReads, saveVerifiedReads } from './verified-reads.mjs';
import { OrderFeed } from './order-feed.mjs';
import { AlertOrderFeeds, ServerStudyModules, sourceChecker } from './rule-sources.mjs';
import { TickHistoryRequests, tickHistoryRequest } from './tick-history.mjs';
import { calendarIdentity, calendarGroupsFor, calendarText, serverCalendar } from './exchange-calendar.mjs';
// Platform batch (docs/DEFINITIONS.md#platform-final): browser-state mirror (backup), recording provenance, EM calibration.
import { BrowserState } from './browser-state.mjs';
import { writerLog, buildDayManifest, provenanceDays } from './provenance.mjs';
import { emCalibration } from './em-calibration.mjs';

export const FLUSH_MS = 50, HEAT_MS = 250, STATUS_MS = 1000;
/** A replay paused (or ended) with no window viewing it for this long gives back its memory (releaseIdleReplays). */
export const REPLAY_IDLE_RELEASE_MS = 10 * 60e3, REPLAY_IDLE_CHECK_MS = 30e3;
export const CHECKPOINT_BASE_US = 300e6; // replay checkpoints every 5 minutes of replay time (spacing doubles under the memory cap)
export const FORWARD_JUMP_US = 60e6; // a forward seek resumes from a kept checkpoint at least this far ahead of the position
/**
 * Keyframes the parallel seek's workers write (perf/replay-seek-budgets; each costs a full state encode in the worker): every
 * hour of replay time, and every 5 minutes in the hour before the seek's target (replay-worker.mjs keyframeDue).
 */
export const WORKER_KEYFRAMES = { everyUs: 3600e6, nearUs: 300e6, nearSpanUs: 3600e6 };
/**
 * On-disk replay checkpoint format. 3 (perf/replay-seek-budgets): each market's state encoded and compressed on its own
 * (packed fields); 2 (replay order-flow signals run on recorded receive time, Oct 16) is still read; 1 is refused.
 */
export const DURABLE_CHECKPOINT_VERSION = 3;
const MAX_CLIENT_BACKLOG = 32 * 1024 * 1024;
// The Rithmic bridge's in-process recovery statuses (Worker.cs): logged one line each (sourceState).
const RECOVERY_REASONS = new Set(['disconnect', 'relogin', 'resubscribed', 'history-relogin']);
// How long after "resubscribed" the hub logs which books are ready again (checkRecoveryLater).
const RECOVERY_CHECK_MS = 60000;
// How long after "resubscribed" the hub asks the bridge once more for the books still without their snapshot (askBooksAgain).
const RECOVERY_RETRY_MS = [3000, 15000];
const gzipAsync = promisify(gzip), gunzipAsync = promisify(gunzip);
/** Give the event loop one turn (timers, I/O, the bridge heartbeat) between steps of long synchronous work. */
export const yieldTurn = () => new Promise(resolve => setImmediate(resolve));
/**
 * Run a generator of synchronous steps (encodeSteps / decodeSteps) with an event-loop turn after every STEP_SLICE_MS of steps;
 * its result. (A turn after every step: a full-day market's small parts each waited a whole event-loop iteration, and under live
 * load an iteration is long — the seek's decode then took ~70 iterations, perf/seek-under-load. A single part still runs alone.)
 */
export const STEP_SLICE_MS = 25;
/**
 * A whole file in as few reads as the OS allows (fs.readFile reads 512 KiB at a time: a 50 MB checkpoint was ~100 dependent
 * reads, each waiting an event-loop iteration — 1.2 s instead of 0.05 s while the desk was busy at a start; perf/reopen-desk).
 */
export async function readWhole(path) {
  const fh = await open(path, 'r');
  try {
    const size = (await fh.stat()).size, buf = Buffer.allocUnsafe(size); let got = 0;
    while (got < size) { const { bytesRead } = await fh.read(buf, got, size - got, got); if (!bytesRead) break; got += bytesRead; }
    return got === size ? buf : buf.subarray(0, got);
  } finally { await fh.close().catch(() => {}); }
}
/** Instruments whose position's segment is seek-indexed at once (DeskService.indexSegmentsFor). */
const SEGMENT_INDEX_LANES = 3;
export async function stepped(steps, sliceMs = STEP_SLICE_MS) {
  let r, start = performance.now();
  while (!(r = steps.next()).done) if (performance.now() - start >= sliceMs) { await fairTurn(); start = performance.now(); }
  return r.value;
}
/** The exchange calendar a replay's session rules use over its range (exchange-calendar.mjs): part of keyframe contexts and durable checkpoints. */
/** A book warm-up's result as status shows it (book-warmup.mjs warmUpBooks; its identity entry left out). */
const warmupStatus = w => { if (!w) return w; const { entry: _e, ...x } = w; return x; };
export const replayCalendar = r => calendarIdentity(r.opts.fromUs / 1000, r.opts.toUs / 1000, calendarGroupsFor(r.opts.keys)); // only the groups its instruments read (fix/full-day-replay)

const DEFAULT_SETTINGS = {
  version: 1,
  autoConnect: true,
  instruments: [], // [{ id: 'rithmic|CME:ESZ6', depth: true, mbo: true }]
  recorder: { enabled: true, retentionDays: 30, maxGB: 50 },
  includeConditionTrades: true,
  heatHalfWindow: 400,
  // Schwab (stocks/ETFs, option chains for gamma): connects at start when a TradeDesk Schwab login exists.
  schwab: { enabled: true },
};

/** Parse a REF row (see Worker.Ref) into reference fields. */
/** History rows for a replay chart: only bars that both start and end at or before the replay's first event (row[4] start µs, row[5] end µs). */
/**
 * The server.log line for a source stop, error, exit or restart:
 * `[desk] rithmic stopped — hub heartbeat lost (reason server-heartbeat-lost, exit code 0)`. When the source gave its own
 * text or code for the stop (the Rithmic bridge: an SDK exception or alert), they follow: `…: "text" (rp 6)`.
 */
export function sourceStopLine(name, s) {
  const notes = ['reason ' + s.reason, s.exit !== undefined ? (s.exit === null ? 'no exit code' : 'exit code ' + s.exit) : null, s.detail || null].filter(Boolean);
  const alert = sourceAlertText(s, name);
  return '[desk] ' + name + ' ' + s.state + ' — ' + stopCauseText(s.reason, name) + (s.state === 'reconnecting' ? ' — restarting' : '') + ' (' + notes.join(', ') + ')' + (alert ? ': ' + alert : '');
}
export function clampReplayBars(rows, firstUs) { return (rows || []).filter(r => r[4] < firstUs && !(r[5] > firstUs)); }
const REPLAY_KEY = /^[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/;
/**
 * Validate a saved-replay list (runtime/desk/replays.json). Version 2 entries carry an exact
 * position (messages applied + next heat-sample time); version 1 entries (clock only) are
 * accepted as `legacy` and reopen at their clock time. Throws on anything malformed.
 */
/** At most this many earlier group names are kept per saved replay (each desk restart + reopen adds one). */
export const REPLACED_MAX = 20;
export function parseSavedReplays(text) {
  const doc = JSON.parse(text);
  if (!doc || typeof doc !== 'object' || ![1, 2].includes(doc.version) || !Array.isArray(doc.sessions) || doc.sessions.length > 50) throw Error('not a saved-replay list');
  const groups = new Set();
  return doc.sessions.map((x, i) => {
    const bad = what => { throw Error('entry ' + (i + 1) + ': ' + what); };
    if (!x || typeof x !== 'object') bad('not an object');
    if (typeof x.group !== 'string' || !/^replay-\d{1,9}$/.test(x.group) || groups.has(x.group)) bad('group'); groups.add(x.group);
    if (typeof x.source !== 'string' || !/^[a-z][a-z0-9-]{1,31}$/.test(x.source) || x.source.startsWith('replay-')) bad('source'); // any source id: one not registered now is kept, and Reopen says so (DEFINITIONS B5)
    if (!Array.isArray(x.keys) || !x.keys.length || x.keys.length > 12 || !x.keys.every(k => typeof k === 'string' && REPLAY_KEY.test(k)) || new Set(x.keys).size !== x.keys.length) bad('instruments');
    const num = v => typeof v === 'number' && Number.isFinite(v);
    if (!num(x.fromUs) || !num(x.toUs) || !(x.fromUs > 0 && x.toUs > x.fromUs && x.toUs - x.fromUs <= 7 * 86400e6)) bad('range');
    if (!num(x.clockUs) || x.clockUs < x.fromUs || x.clockUs > x.toUs) bad('clock');
    try { checkSpeed(x.speed); } catch { bad('speed'); }
    const legacy = x.lines === undefined && doc.version === 1;
    if (!legacy && (!Number.isInteger(x.lines) || x.lines < 0 || !num(x.nextGridUs) || !num(x.lastUs))) bad('position');
    // The groups this session replaced when it was reopened (newest first): restored layouts still naming them are rebound to it.
    if (x.replaced !== undefined && (!Array.isArray(x.replaced) || x.replaced.length > REPLACED_MAX || !x.replaced.every(g => typeof g === 'string' && /^replay-\d{1,9}$/.test(g) && g !== x.group))) bad('replaced');
    return { group: x.group, source: x.source, keys: [...x.keys], fromUs: x.fromUs, toUs: x.toUs, clockUs: x.clockUs, speed: x.speed, savedAt: num(x.savedAt) ? x.savedAt : null, ...(x.replaced?.length ? { replaced: [...x.replaced] } : {}),
      ...(Number.isInteger(x.reader) ? { reader: x.reader } : {}), // the recording-reader rules the position was counted with (recovery.mjs)
      ...(legacy ? { legacy: true } : { lines: x.lines, lastUs: x.lastUs, nextGridUs: x.nextGridUs }) };
  });
}
export { refFields }; // replay-apply.mjs

/**
 * What each source is known to send for trade corrections (TX/TR lines). Only what the code
 * actually emits: the Rithmic bridge sends none (whether R|API+ delivers trade corrections in
 * plug-in mode is not verified), Schwab level 1 has no individual trades.
 */
export const CORRECTION_SUPPORT = {
  sim: 'synthetic (simulator option corrections; not provider behaviour)',
  rithmic: 'not supplied (the bridge emits no corrections; Rithmic support unverified)',
  schwab: 'not applicable (level 1: no individual trades)',
};
/**
 * Where each source's aggressor side comes from (the market's `sideBasis`, shown in Session stats and the snapshot API):
 * exchange-stated (Rithmic passes the CME aggressor through), none (Schwab level 1 has no trades), synthetic (simulator).
 */
export const SIDE_BASIS = {
  rithmic: 'exchange-stated',
  sim: 'synthetic',
  schwab: 'none',
};
export const sideBasisOf = source => SIDE_BASIS[source] || 'unknown';

export class DeskService {
  constructor({ runtime, bridgeExe, bridgeConfig, simulatorOptions = {}, bridgeOptions = {}, schwabOptions = {}, adapters = [], toolDir = null, alpacaKeysFile = null }) {
    this.runtime = runtime;
    this.studyModules = new ServerStudyModules(toolDir || join(runtime, 'tools'), { onChange: () => this.patterns?.recheck() }); // trusted study modules, also in the hub (DEFINITIONS B2)
    this.settingsPath = join(runtime, 'desk', 'settings.json');
    this.settings = structuredClone(DEFAULT_SETTINGS);
    this.sources = new Map();
    this.sources.set('rithmic', new BridgeProcess({ exe: bridgeExe, configPath: bridgeConfig, ...bridgeOptions }));
    this.sources.set('sim', simAdapter.create(simulatorOptions)); // the reference adapter (docs/ADAPTERS.md): the same Simulator as before
    this.sources.set('schwab', new SchwabSource({ store: new WindowsCredStore(join(runtime, 'desk', 'bin', 'TradeDesk.CredStore.exe')), fetch: globalThis.fetch, WebSocketImpl: globalThis.WebSocket, ...schwabOptions }));
    this.sourceStatus = { rithmic: { state: 'stopped', reason: 'not-started', detail: null }, sim: { state: 'stopped', reason: 'not-started', detail: null }, schwab: { state: 'stopped', reason: 'not-started', detail: null } };
    // Further instrument sources (docs/ADAPTERS.md#register): each registered adapter is one more source beside the built-in three.
    this.adapters = new AdapterRegistry();
    for (const a of adapters) { this.adapters.register(a); this.sources.set(a.id, a.create(a.options || {})); this.sourceStatus[a.id] = { state: 'stopped', reason: 'not-started', detail: null, ...this.adapters.describe(a.id) }; }
    this.markets = new Map(); this.watchers = new Map(); this.clients = new Set(); this.orderSubs = new Map(); // orderSubs: market id → windows subscribed to its order feed
    this.requests = new Map(); this.nextRequest = 1;
    this.tickHistory = new TickHistoryRequests(); // F06.04 earlier sessions' prints on demand (tick-history.mjs; never applied or recorded)
    this.subRequests = new Map(); // `${source}:${request id}` → market id of a 'sub' command awaiting its ACK
    this.replays = new Map(); this.nextReplay = 1; this.reopening = new Map();
    this.closingReplays = new Set(); // Close work still running (pending checkpoint write, saved-entry and checkpoint removal)
    this.timers = []; this.recorder = null;
    this.openReplaySession = this.openReplaySessionWatched; // every session open: coverage walks beside the readers, the open's waits recorded
    this.dayKeyframes = new DayKeyframes(this); // precomputed keyframes of closed recorded days (day-keyframes.mjs; started by start())
    this.stallWatch = new StallWatch({ thresholdMs: 1000 }); // event-loop stalls over 1 s (the budget) → server.log, with what was running (started by start())
    this.snapshotJobs = new Set(); // snapshots being built in pieces (sendSnapshot)
    this.snapshotSliceMs = 30; // longest piece of a snapshot build before an event-loop turn (tests set 0 to force pieces)
    for (const [name, source] of this.sources) source.onLine(line => this.handleTimed(name, line));
    // Schwab market hours answer the server's exchange calendar while Schwab is connected (useSchwabHours); an answer that
    // arrives later only clears the session rules' per-minute cache.
    const schwab = this.sources.get('schwab'); if (schwab?.hours) schwab.onHours = () => serverCalendar().calendar?.liveChanged();
    this.gex = new GexService(this);
    // Watch panels (Regime, Anchors, Internals, Fear): one Schwab reader shared by every open breadth panel (breadth.mjs).
    this.breadth = new BreadthReader({ api: () => this.sources.get('schwab').api, connected: () => this.sourceStatus.schwab?.state === 'connected', settings: () => this.settings.breadth });
    // Filings and Halts panels: one reader of the SEC's filing list and the exchanges' halt lists, running only while one of those panels is open (catalysts.mjs).
    this.catalysts = new CatalystReader({ settings: () => this.settings.catalysts, instruments: () => this.settings.instruments,
      schwabStatus: () => Object.fromEntries(Object.entries(this.sourceStatus.schwab?.facts?.quotes || {}).filter(([, f]) => typeof f?.status === 'string').map(([sym, f]) => [sym, f.status])) });
    // News panel: the free headline feeds, asked only while a News panel is open (news.mjs). Kevin's own stocks are the same list as Filings and Halts.
    this.news = new NewsReader({ settings: () => this.settings.catalysts, instruments: () => this.settings.instruments, stream: alpacaKeysFile ? ALPACA_FEED : null });
    // Alpaca's live headlines (Kevin, 2026-11-15): connected whenever the desk runs, News panel open or not (alpaca-news.mjs). Only the real desk is given the keys file (hub.mjs).
    this.alpaca = alpacaKeysFile ? new AlpacaNews({ keys: () => readAlpacaKeys(alpacaKeysFile), onItems: (list, live) => this.news.ingest(list, live), onState: (state, note) => this.news.streamState(state, note) }) : null;
    // Calendar panel: economic releases and earnings dates, read only while a Calendar panel is open (events-calendar.mjs).
    this.eventsCalendar = new CalendarReader({ settings: () => this.settings.catalysts, instruments: () => this.settings.instruments, megacaps: () => normaliseFunds(this.settings.breadth?.megacaps, MEGA_DEFAULTS).map(f => f.symbol) });
    // Stock card panel: one stock's quote, company numbers and minute bars from Schwab, read only while a card shows it (stock-card.mjs).
    this.stockCards = new StockCardReader({ api: () => this.sources.get('schwab').api, connected: () => this.sourceStatus.schwab?.state === 'connected' });
    // Schwab positions and executed trades, read-only, only while the AI wingman's summary asks (schwab-account.mjs). No balances, no account numbers.
    this.schwabAccount = new SchwabAccountReader({ api: () => this.sources.get('schwab').api, connected: () => this.sourceStatus.schwab?.state === 'connected',
      only: () => this.settings.wingman?.schwabAccountEnding ?? null }); // settings.json, outside git: the last digits of the one account to read (Kevin, 2026-11-15); unset = every linked account
    this.bookMakers = new BookMakers(); // per live market, the maker lists of its latest book image (Schwab books; DOM and snapshot API detail, never engine state)
    this.patterns = new PatternStore(runtime);
    this.isSource = sourceChecker(this); // built-in and registered adapter sources (DEFINITIONS B5)
    this.alertOrders = new AlertOrderFeeds(this); // Deep Delta "Order" alerts: the engine's own per-order feed (DEFINITIONS B1)
    this.browserState = new BrowserState(runtime); this.provenanceRun = Promise.resolve(); // P1 browser mirror; P2 builds one at a time
    this.alerts = new AlertEngine(runtime, {
      patterns: this.patterns, isSource: this.isSource, orderMirror: id => this.alertOrders.mirror(id),
      // Option series for study alerts on option panes (pattern step 7b's hook).
      optionSeries: id => this.gex.seriesOf(id),
      // Replay alerts fire only during paced playback; every seek, step or rebuild moves the epoch (docs/STUDIES.md#alert-conditions).
      replayGate: id => { for (const r of this.replays.values()) if (r.ids.includes(id)) return { playing: r.session?.state === 'playing' && !r.alertBusy, epoch: r.alertEpoch || 0 }; return null; },
      onFire: event => this.broadcast({ t: 'alert', event }),
      onChange: rules => this.broadcast({ t: 'alerts', rules }),
    });
  }
  broadcast(value) { const text = JSON.stringify(value); for (const c of this.clients) c.ws.send(text); }

  // ---- lifecycle -----------------------------------------------------------------------------
  async start() {
    try { this.settings = { ...structuredClone(DEFAULT_SETTINGS), ...JSON.parse(await readFile(this.settingsPath, 'utf8')) }; } catch { /* first run */ }
    // settings.simCorrections (0–0.2): fraction of simulated trades later cancelled/corrected (synthetic test data; default 0).
    const simCorrections = Number(this.settings.simCorrections); if (simCorrections > 0 && simCorrections <= 0.2) this.sources.get('sim').corrections = simCorrections;
    this.sources.get('schwab').configure?.(this.settings.schwab || {}); // chartEquityLayout (docs/SCHWAB_TRADER_API_REFERENCE.md §11.14)
    await this.studyModules.refresh(true).catch(e => console.warn('[studies] ' + e.message)); // before saved rules are checked (module studies)
    this.alpaca?.start();
    await this.patterns.load();
    if (this.patterns.error) console.error('[desk] ' + this.patterns.error);
    await this.alerts.load();
    await this.browserState.load().catch(() => null);
    void this.browserState.sweep().catch(() => null); // leftover browser-state.json.*.tmp files older than an hour (item 4, November 2, 2026); not awaited: thousands of unlinks must not delay the start
    const r = this.settings.recorder;
    this.writerLog = writerLog(this.runtime); // P2: which desk run wrote each recording segment
    this.recorder = new Recorder(join(this.runtime, 'live-store'), { enabled: r.enabled, retentionDays: r.retentionDays, maxBytes: r.maxGB * 1024 ** 3, onSegment: this.writerLog });
    // The recording prefixes earlier runs verified (perf/reopen-desk): the first reopen after a start need not hash its day again.
    this.verifiedReadsOn = true; this.verifiedReadsLoaded = this.loadVerifiedReads();
    this.stallWatch.start();
    console.log('[desk] session rules: ' + calendarText()); // the exchange calendar replay and live state are built with (keyframes and checkpoints record it)
    // (Each timer's synchronous part is named in the stall log when it runs 100 ms or more: StallWatch.measure.)
    const w = this.stallWatch;
    this.timers.push(setInterval(() => w.measure('flush', () => this.flush()), FLUSH_MS));
    this.timers.push(setInterval(() => { w.measure('heat sampling', () => this.sampleHeat()); w.measure('alerts', () => this.alerts.evaluate(this.markets)); }, HEAT_MS));
    this.timers.push(setInterval(() => w.measure('status broadcast', () => this.broadcastStatus()), STATUS_MS));
    this.timers.push(setInterval(() => { this.studyModules.refresh().catch(() => {}); }, 5000)); // installed study modules follow the catalog
    this.timers.push(setInterval(() => { w.measure('gamma tick', () => { void this.gex.tick(); }); }, 2000));
    // Option-chain captures continue without a gamma view (docs/OPTIONS.md §9 capture schedule; ≤ 1 chain a minute per symbol).
    this.timers.push(setInterval(() => { void this.gex.captureTick().catch(() => {}); }, CAPTURE_TICK_MS));
    this.timers.push(setInterval(() => { w.measure('recorder flush', () => { void this.recorder.flush(); }); }, 5000));
    this.timers.push(setInterval(() => this.releaseIdleReplays(), this.replayIdleCheckMs ?? REPLAY_IDLE_CHECK_MS)); // memory guard (launcher-supervision)
    this.timers.push(setInterval(() => { void this.recorder.prune().catch(() => {}); }, 3600e3));
    void this.recorder.prune().catch(() => {});
    // Segments a crash or power loss left without their index (the run that wrote them never closed them) are read now,
    // recovered up to their last complete record, and reported (server.log, status), never silently dropped (F15.06).
    // Background work that waits while a replay seek, open or reopen runs (turns.mjs idleTurn; perf/reopen-desk).
    this.recoveryScanRunning = true;
    this.recoveryScan = this.recorder.recoverTails({ log: line => console.log(line), turn: idleTurn }).catch(e => { console.error('[desk] recording recovery scan failed: ' + e.message); return []; })
      .then(found => { this.recoveryScanRunning = false; return found; });
    // Day keyframes (docs/DEFINITIONS.md#day-keyframes): built in a worker thread for complete recorded days, after the start's own work.
    if (this.settings.dayKeyframes !== false && process.env.TRADEDESK_DAY_KEYFRAMES !== '0') this.dayKeyframes.start();
    if (this.settings.schwab?.enabled !== false && process.env.TRADEDESK_DESK_AUTOCONNECT !== '0' && await this.sources.get('schwab').ready()) void this.connect('schwab');
    // TRADEDESK_DESK_AUTOCONNECT=0 (tests, offline sessions) never touches the Rithmic bridge.
    if (this.settings.autoConnect && process.env.TRADEDESK_DESK_AUTOCONNECT !== '0' && await this.sources.get('rithmic').ready() && process.platform === 'win32') void this.connect('rithmic');
  }
  async stop() {
    // From here no source may be started: a watch or connect still in flight (e.g. a restored layout loading
    // while the desk stops) would otherwise start the simulator or a bridge after the sources were stopped.
    // The same flag is the replay boundary: from here no replay request starts, restarts or creates a replay
    // (controlReplay, runReplayControl, openReplay, reopenReplay), so nothing can change a replay between the
    // shutdown capture and its write (GPT FIX6 review: a Play accepted while shutdown waited for an earlier
    // checkpoint write made the capture throw, and stop() then skipped the recorder close and source stops).
    this.stopping = true;
    // Every Close running at this moment, kept until its outcome is read (GPT FIX8 review: a Close that failed while
    // another replay was being persisted left the running set before the wait below, and the stop was reported clean).
    // No Close can start after this point (requests are refused), so the list is bounded by what was in flight.
    const closesAtStop = [...this.closingReplays];
    for (const t of this.timers) clearInterval(t);
    for (const t of this.recoveryChecks?.values() || []) clearTimeout(t);
    this.recoveryChecks?.clear();
    for (const name of [...(this.bookRetries?.keys() || [])]) this.cancelBookRetries(name);
    this.stallWatch.stop();
    // Every step runs even when an earlier one fails; the failures are logged and reported together at the end.
    // The report says what each step actually did; it is returned (clean stop) or attached to the error
    // (error.report, error.failures), and the hub hands it to the launcher (shutdown.mjs).
    const failures = [], step = async (label, run) => { try { await run(); } catch (e) { failures.push(label + ': ' + (e?.message || e)); } };
    const report = { replays: null, closes: 0, recorder: null, sources: {} };
    await step('day keyframes stop', () => this.dayKeyframes.stop()); // its worker ends (a build resumes from its last keyframe next run)
    await step('replay persistence', async () => { report.replays = await this.persistReplays(); });
    // A Close that was already running finishes first (GPT FIX7 review: stop() once resolved while a running
    // Close still waited for its checkpoint write, with the saved entry and checkpoint still on disk).
    await step('running replay close', async () => { report.closes = await this.drainReplayCloses(closesAtStop); });
    for (const r of this.replays.values()) await step('replay ' + r.group + ' close', () => r.session.close());
    await step('GEX close', () => this.gex.close());
    await step('breadth reader stop', () => this.breadth.stop());
    await step('filings and halts reader stop', () => this.catalysts.stop());
    await step('headlines reader stop', () => { this.alpaca?.stop(); this.news.stop(); });
    await step('events calendar reader stop', () => this.eventsCalendar.stop());
    await step('stock card reader stop', () => this.stockCards.stop());
    await step('schwab account reader stop', () => this.schwabAccount.stop());
    await step('verified reads save', () => this.saveVerifiedReads());
    for (const [name, s] of this.sources) {
      await step('source ' + name + ' stop', async () => {
        const outcome = await s.stop?.();
        report.sources[name] = outcome?.summary || 'stopped';
        // The Rithmic bridge's logout is confirmed only by its own report (see BridgeProcess.stop), never by its exit alone.
        if (outcome?.bridge && outcome.running && outcome.logout !== 'returned') throw Error(outcome.summary);
      });
    }
    await step('recorder close', async () => {
      if (!this.recorder) { report.recorder = { state: 'not running' }; return; }
      const count = () => Number(this.recorder.failures) || 0, before = count();
      await this.recorder.close();
      const during = count() - before, last = (this.recorder.errors || []).at(-1) || null;
      report.recorder = { state: 'closed', failuresDuringClose: during, failuresTotal: count(), lastError: last && { op: last.op, file: last.file, code: last.code } };
      // Recorder.close() never rejects: a write that failed while closing is a counted failure, so recordings are not all flushed.
      if (during > 0) throw Error(during + ' recording write(s) failed while closing (last: ' + last.op + ' ' + last.file + ' ' + (last.code || last.message) + ')');
    });
    for (const c of this.clients) await step('window close', () => c.ws.close(1001));
    if (failures.length) { const e = Error('Desk stopped with errors: ' + failures.join('; ')); Object.assign(e, { failures, report }); console.error('[desk] ' + e.message); throw e; }
    return report;
  }
  /**
   * Wait for the Closes running when the desk began stopping (`atStop`, including those that have finished since) and any
   * still running; returns how many. A Close whose checkpoint or saved-entry removal failed is reported (rejects).
   */
  async drainReplayCloses(atStop = []) {
    const running = [...new Set([...atStop, ...this.closingReplays])];
    const errors = (await Promise.all(running.map(p => p.then(x => x, e => String(e?.message || e))))).filter(Boolean);
    if (errors.length) throw Error(errors.join('; '));
    return running.length;
  }
  /**
   * Write settings.json. Writes run one at a time, each with its own temporary file, and each writes
   * the settings as they are when it runs (so the last write holds every change). Overlapping saves —
   * e.g. a restored layout watching many new instruments at once — once shared one temporary name and
   * failed with ENOENT on rename, which failed those windows' watch requests (checkpoint workload, Oct 11).
   */
  saveSettings() {
    const run = (this.settingsWrites || Promise.resolve()).then(async () => {
      await mkdir(join(this.runtime, 'desk'), { recursive: true });
      const temp = this.settingsPath + '.' + process.pid + '.' + randomUUID() + '.tmp';
      try { await writeFile(temp, JSON.stringify(this.settings, null, 2)); await rename(temp, this.settingsPath); }
      catch (e) { await unlink(temp).catch(() => {}); throw e; }
    });
    this.settingsWrites = run.catch(() => {});
    return run;
  }
  async connect(name) {
    if (this.stopping) throw Error('The desk is stopping');
    const source = this.sources.get(name); if (!source) throw Error('Unknown source');
    await source.start();
  }
  async disconnect(name) { await this.sources.get(name)?.stop(); }

  // ---- source messages ------------------------------------------------------------------------
  /**
   * handle() for a source's lines, timed per burst (the lines one I/O callback or timer turn delivers): a burst that held
   * the event loop for 100 ms or more is named in the stall log ("rithmic lines 2,400 (1,180 ms)"; perf/start-and-live-budgets).
   */
  handleTimed(name, line) {
    let b = this.lineBurst;
    if (!b) { b = this.lineBurst = { name, lines: 0, start: performance.now() }; queueMicrotask(() => this.endLineBurst(b)); }
    b.lines++;
    return this.handle(name, line);
  }
  endLineBurst(b) {
    if (this.lineBurst === b) this.lineBurst = null;
    const end = performance.now(); if (end - b.start >= 100) this.stallWatch.ended(b.name + ' lines ' + b.lines.toLocaleString('en-US') + ' (' + Math.round(end - b.start).toLocaleString('en-US') + ' ms)', b.start, end);
  }
  handle(name, line) {
    const type = line[0];
    if (type === 'S') return this.sourceState(name, line);
    if (type === 'SE') return this.instrumentAlert(name, line);
    if (type === 'ACK') {
      const subId = this.subRequests.get(name + ':' + line[1]);
      if (subId) { // a subscription's result is shown on its market, not dropped
        this.subRequests.delete(name + ':' + line[1]);
        const market = this.markets.get(subId);
        if (market) {
          if (line[3] === false) { market.subscribed = false; market.subscription = { state: 'refused', reason: String(line[4] || 'refused') }; }
          else market.subscription = { state: 'subscribed', reason: String(line[4] || '') };
          this.resnapshot(market);
        }
        return;
      }
      if (line[3] === false) this.tickHistory.refuse(name, line[1], line[4]);
      const pending = this.requests.get(name + ':' + line[1]);
      if (pending && line[3] === false) { clearTimeout(pending.timer); this.requests.delete(name + ':' + line[1]); pending.reject(Error(line[4] || 'refused')); } // its timeout no longer applies
      return;
    }
    if (type === 'AGG') { this.sourceStatus[name].aggregated = line[1] === 0; return; }
    if ((type === 'T' || type === 'TC' || type === 'HTE') && this.tickHistory.open.size && this.tickHistory.take(name, line)) return; // a tick-history request's rows (DEFINITIONS #tick-history)
    // Schwab entitlement and data-state facts (LOGIN status, offers, real-time/delayed per symbol, hours, streamer notices).
    if (type === 'SCAP') { this.sourceStatus[name].facts = line[1] && typeof line[1] === 'object' ? line[1] : null; return; }
    // Request/response messages.
    const request = typeof line[1] === 'number' && line[1] > 0 ? this.requests.get(name + ':' + line[1]) : null;
    switch (type) {
      case 'REF': {
        const ref = refFields(line[3]);
        const market = this.markets.get(name + '|' + ref.exchange + ':' + ref.symbol);
        if (market && line[2] === 0) { market.setReference({ ...ref, tick: market.inst.tickSize }); if (this.settings.futureReferences?.[market.key]) this.rememberReference(name, market.key, { ref: line[3] }); }
        if (request) { request.rows.push(ref); if (request.kind === 'ref') this.finish(name, line[1], line[2] === 0 ? ref : null, line[2]); }
        // Recorded under the market's key (the bridge's field 1 is a request id, which the recorder cannot
        // route): ['REF', key, rp, fields]. Only for desk markets — lookups of other symbols are not recorded.
        if (market) this.recorder?.write(name, ['REF', market.key, line[2], line[3]]);
        return;
      }
      case 'INC': {
        const market = this.markets.get(name + '|' + line[2]);
        const rows = (line[4] || []).filter(r => r[4] > 0);
        if (market && line[3] === 0 && rows.length) {
          const tick = priceGrid(rows).tick; // the smallest increment unless the bands need a finer common grid (variable ticks)
          if (market.setIncrements(rows, Math.max(decimalsFor(tick), rows[0][5] ?? 0))) this.resnapshot(market);
          this.rememberReference(name, market.key, { inc: rows });
        }
        this.recorder?.write(name, line);
        return;
      }
      case 'SR': if (request) this.finish(name, line[1], (line[4] || []).map(refFields), line[3]); return;
      case 'EX': if (request) this.finish(name, line[1], line[3] || [], line[2]); return;
      case 'OL': case 'IU': if (request) this.finish(name, line[1], { exchanges: line[3], products: line[4], expirations: line[5], instruments: (line[6] || []).map(refFields) }, line[2]); return;
      case 'VAP': if (request) this.finish(name, line[1], { prices: line[4], volumes: line[5] }, line[3]); return;
      case 'BAR': if (request) request.rows.push(line); return;
      case 'BARE': if (request) { if (line[3] !== 0 && line[3] !== 7 && line[3] != null) request.rows.refused = line[3]; this.finish(name, line[1], request.rows, line[3]); } return; // a refusal (not rp 7, no data) travels with the rows: the chart says it (V1 reconciliation 7A3)
      case 'HTE': {
        const market = this.markets.get(name + '|' + line[2]);
        if (market) { if (market.mergeQueue) market.mergeQueue.push({ name, line }); else this.mergeLive(name, market, line[1], line[3]); } // that request's window only
        this.recorder?.write(name, line);
        if (request) this.finish(name, line[1], { rp: line[3] }, line[3]);
        return;
      }
    }
    const key = typeof line[1] === 'string' ? line[1] : null; if (!key) return;
    const market = this.markets.get(name + '|' + key);
    if (!market) { if (this.gex.handle(key, line)) this.recorder?.write(name, line); return; }
    if (market.mergeQueue) market.mergeQueue.push({ name, line }); // a history merge is running in pieces: applied after it, in order
    else this.applyLine(name, market, line);
    this.recorder?.write(name, line);
  }
  /**
   * What Schwab said about a future outside the desk's table (its only INC comes at subscribe): kept, so the market is on the right price grid from its
   * first line after a restart and in a replay of any later range. Only Schwab: a Rithmic market gets its INC on every subscription, and stays as it was.
   */
  rememberReference(name, key, kept) {
    if (name !== 'schwab') return;
    const all = this.settings.futureReferences ||= {}, next = { ...all[key], ...kept };
    if (JSON.stringify(next) === JSON.stringify(all[key])) return;
    all[key] = next; this.saveSettings().catch(e => console.log('[desk] settings not saved: ' + e.message)); // the market already has it; the next change saves it again
  }
  /** A source line for one live market (handle). */
  applyLine(name, market, line) {
    const type = line[0];
    if (type === 'HTE') return this.mergeLive(name, market, line[1], line[3]);
    if (type === 'QI') { this.bookImageResult(market, line); this.bookMakers.note(market, line); }
    const imagesBefore = this.lineObserver ? market.book.images : 0, changed = market.apply(line);
    this.lineObserver?.(market, line, changed, imagesBefore); // desk application time per component, for read-only readers (server/desk/snapshot.mjs); never market state
    if (type === 'TX' || type === 'TR') this.resnapshot(market); // rows the windows already hold changed
    if (type === 'GAP') void this.recover(name, market);
  }
  /**
   * Merge a live market's history request `request` (HTE result rp, or 'abandoned'). A large merge (MERGE_PIECES_FROM)
   * runs in pieces with event-loop turns between them (October 21: a 1.4 M-row MNQ back-fill held the event loop for
   * 5.9 s on the desk, 8 s offline, and the bridge stops after 20 s without the hub's heartbeat). Meanwhile everything
   * else for this market — its lines, window opens, abandoned requests — waits in `market.mergeQueue` and is applied
   * after the merge in arrival order, so the result is what an immediate merge gives (and what a replay of the
   * recording gives: the recorder writes every line as it arrives).
   */
  mergeLive(name, market, request, rp) {
    const label = name + ' history merge ' + market.key, abandoned = rp === 'abandoned';
    if (market.mergeSize(request) < (this.mergePiecesFrom ?? MERGE_PIECES_FROM)) { // mergePiecesFrom: tests force the pieces path
      const end = this.stallWatch.begin(label);
      try { if (abandoned) market.abandonHistory(request); else market.historyRows = market.mergeHistory(request, rp); } finally { end(); }
      this.resnapshot(market); return;
    }
    if (!market.mergeQueue) { market.mergeQueue = []; market.mergeQueueAt = 0; }
    const end = this.stallWatch.begin(label), size = market.mergeSize(request);
    // One large merge at a time, the smallest waiting one next (mergeLane): the market is unchanged while it waits (its
    // lines wait in its mergeQueue from the HTE on, as during the merge), so the result is the same.
    market.merging = this.mergeLane(size).then(release => market.mergeHistoryAsync(request, rp, { turn: backgroundTurn }).finally(release))
      .then(inserted => { if (!abandoned) market.historyRows = inserted; }, e => console.error('[desk] ' + label + ' failed: ' + (e?.stack || e)))
      .finally(() => { end(); market.merging = null; this.resnapshot(market); this.drainMergeQueue(market); });
  }
  /**
   * The live merge lane (perf/start-and-live-budgets, F19.08): resolves with a release function when this merge may run.
   * A market's live lines wait from its HTE until its merge ends. Twelve back-fill merges of a desk start running side by
   * side took turns piece by piece, so every one of them ended near the end of all of them and each market's lines waited
   * about the whole time (container, scripts/bench/start-load.mjs). One at a time, smallest first (rows to merge: window +
   * tape), each market waits only for the merges before it and its own; the small ones are done first.
   */
  mergeLane(size) {
    const lane = (this.mergeLaneState ??= { busy: false, waiting: [] });
    return new Promise(resolve => {
      const grant = () => { lane.busy = true; let done = false; resolve(() => { if (done) return; done = true; lane.busy = false; this.nextMerge(); }); };
      if (!lane.busy) grant(); else lane.waiting.push({ size, grant });
    });
  }
  nextMerge() {
    const lane = this.mergeLaneState; if (!lane || lane.busy || !lane.waiting.length) return;
    let k = 0; for (let i = 1; i < lane.waiting.length; i++) if (lane.waiting[i].size < lane.waiting[k].size) k = i;
    lane.waiting.splice(k, 1)[0].grant();
  }
  /** Large live merges waiting for the lane (diagnostics). */
  mergesWaiting() { return this.mergeLaneState?.waiting.length ?? 0; }
  /** Apply what waited during a merge, in order (20,000 items per event-loop turn); stops when an item starts another merge. */
  drainMergeQueue(market) {
    const queue = market.mergeQueue; if (!queue) return;
    for (let n = 0; market.mergeQueueAt < queue.length; n++) {
      if (market.merging) return; // a queued HTE started another merge; it drains again when done
      if (n === 20000) { setImmediate(() => this.drainMergeQueue(market)); return; }
      const item = queue[market.mergeQueueAt++];
      try { if (item.run) item.run(); else this.applyLine(item.name, market, item.line); } catch (e) { console.error('[desk] ' + market.key + ' line after a history merge failed: ' + (e?.stack || e)); }
    }
    if (!market.merging) { market.mergeQueue = null; market.mergeQueueAt = 0; }
  }
  /**
   * A market-by-price image (QI) refused by the source — a non-zero rp with no rows — is kept on the live market
   * (`bookRefused`, the rp) so the DOM can say "price book refused (rp N)" instead of "book empty". An image with
   * rows, or rp 0, clears it. Live only: the replay engine (replayLine) does not keep it (STATUS#oct18-acceptance).
   */
  bookImageResult(market, line) {
    const rows = (line[4]?.length || 0) + (line[5]?.length || 0), refused = line[2] !== 0 && !rows ? line[2] : null;
    if (refused !== (market.bookRefused ?? null)) { market.bookRefused = refused; this.resnapshot(market); }
  }
  finish(name, id, value, rp) {
    const pending = this.requests.get(name + ':' + id); if (!pending) return;
    this.requests.delete(name + ':' + id); clearTimeout(pending.timer);
    if (rp !== 0 && rp !== 7 && rp !== undefined && pending.kind !== 'bars') pending.reject(Error('rp ' + rp)); else pending.resolve(value);
  }
  request(name, command, timeoutMs = 30000, id = this.nextRequest++) {
    const source = this.sources.get(name);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { this.requests.delete(name + ':' + id); reject(Error('timeout')); }, timeoutMs);
      this.requests.set(name + ':' + id, { kind: command.op, rows: [], resolve, reject, timer });
      if (source.send({ ...command, id }) === false) { clearTimeout(timer); this.requests.delete(name + ':' + id); reject(Error(name + ' not connected')); }
    });
  }
  /**
   * A source's service error about one instrument (Rithmic bridge "SE": key, detail, message, code — an SDK ServiceError
   * alert naming an Exchange and Symbol: an aborted or refused subscription, a failed book request). It is that market's
   * fact, not the source's state: kept on the market (`sourceAlert`, in its snapshot — Instrument stats "Provider message"),
   * one `[desk]` log line per change, the source status untouched; cleared when the market is subscribed again (subscribe)
   * or the bridge process ends (sourceState). October 25, 2026: one refused COMEX subscription (rp 13) had left the whole
   * Rithmic source "degraded" until a desk restart while the other eleven instruments flowed (docs/LIVE_PROTOCOL.md "SE").
   * An alert for a key that is not a desk market (an option a gamma board subscribed, an unknown symbol) is only logged.
   */
  instrumentAlert(name, line) {
    const [, key, detail = null, message = null, code = null] = line, text = sourceAlertText({ message, code }, name);
    const market = typeof key === 'string' ? this.markets.get(name + '|' + key) : null, before = market?.sourceAlert;
    if (!before || before.message !== message || before.code !== code || before.detail !== detail)
      console.log('[desk] ' + name + ' ' + (typeof key === 'string' ? key : '?') + ' service-error' + (detail ? ' (' + detail + ')' : '') + (text ? ': ' + text : '') + (market ? '' : ' — not a desk market'));
    if (!market) return;
    market.sourceAlert = { detail, message, code, at: Date.now() };
    this.resnapshot(market);
  }
  sourceState(name, line) {
    // An SDK alert's own text and code (Rithmic bridge "S" fields 4 and 5: service-error, quiet-heartbeat) stay with
    // this status until the next one; they are shown on the source chip and in the connection dialog, and logged.
    // Field 6: the bridge process's exit code, on the supervisor's own status after an exit (bridge.mjs).
    const [, state, reason, detail, message = null, code = null] = line, exit = line.length > 6 ? line[6] : undefined, before = this.sourceStatus[name];
    this.sourceStatus[name] = { ...before, state, reason, detail, message, code, exit, since: Date.now() };
    // Every stop, error, exit or restart of a source: one server.log line with its cause, reason id and exit code, and the
    // source's own text and code when it gave any (docs/LIVE_PROTOCOL.md#bridge-supervision).
    if (['stopped', 'error', 'unavailable'].includes(state) || exit !== undefined) { if (!(before?.state === state && before?.reason === reason && before?.detail === detail && before?.exit === exit && before?.message === message && before?.code === code)) console.log(sourceStopLine(name, this.sourceStatus[name])); } // a repeat of the same status is not logged again
    else if ((message != null || code != null) && (before?.message !== message || before?.code !== code || before?.reason !== reason))
      console.log('[desk] ' + name + ' ' + state + ' — ' + reason + (detail ? ' (' + detail + ')' : '') + ': ' + sourceAlertText({ message, code }, name));
    // The bridge's own connection recovery inside one process (Worker.cs Alert / Run): one line per step, so a re-login
    // that was not followed by "resubscribed" can be seen afterwards (November 2026: none of these were logged).
    else if (exit === undefined && RECOVERY_REASONS.has(reason) && !(before?.state === state && before?.reason === reason && before?.detail === detail)) console.log('[desk] ' + name + ' ' + sourceStatusText(this.sourceStatus[name], name));
    if (state === 'connected' && reason === 'resubscribed') this.checkRecoveryLater(name);
    // The source can take subscriptions while connected or degraded (a service-error alert while logged
    // in). After a relogin every instrument is re-sent (the bridge keeps its own subscriptions and
    // back-fills from the last trade); otherwise instruments not subscribed yet are subscribed now —
    // added while the source was down, refused before, or held by a bridge process that has ended.
    if (name === 'schwab') this.useSchwabHours(state === 'connected' || state === 'degraded');
    if (state === 'connected' || state === 'degraded') {
      const relogin = state === 'connected' && ['resubscribed', 'relogin'].includes(reason);
      for (const entry of this.settings.instruments) {
        if (!entry.id.startsWith(name + '|')) continue;
        if (relogin) void this.subscribe(entry.id, entry, true);
        else { const m = this.markets.get(entry.id); if (!m?.subscribed && m?.subscription?.state !== 'refused') void this.subscribe(entry.id, entry, false); } // a refused one waits for the user to watch it again
      }
    }
    // The bridge's own history-connection outage, its process running: history carries no book or live data, so the books
    // stand (before November 2026 every book of the source was emptied and waited for an image nothing would request).
    const historyOnly = state === 'reconnecting' && detail === 'history' && exit === undefined && Boolean(this.sources.get(name)?.child);
    // A market-data re-login proves its updates were lost while it was down, whether or not a "reconnecting" for it came
    // first: the books wait for the images the bridge's re-subscription asks for (it writes "relogin" before it can
    // re-subscribe, so those images always follow this). Nothing is un-subscribed.
    const mdRelogin = state === 'connected' && reason === 'relogin' && detail === 'market-data';
    const ended = !mdRelogin && (state !== 'reconnecting' || !this.sources.get(name)?.child);
    const gone = ['stopped', 'error', 'unavailable'].includes(state) || (state === 'reconnecting' && !this.sources.get(name)?.child);
    const mdLost = mdRelogin || (state === 'reconnecting' && detail === 'market-data'); // a newer outage: the pending count would describe it, not the re-subscription
    if (gone || mdLost) this.cancelBookRetries(name); // the next "resubscribed" arms them again
    if ((gone || mdLost) && this.recoveryChecks?.has(name)) { clearTimeout(this.recoveryChecks.get(name)); this.recoveryChecks.delete(name); } // its markets are no longer subscribed: no count to give
    if (mdRelogin || (!historyOnly && (state === 'stopped' || state === 'error' || state === 'reconnecting' || state === 'unavailable'))) {
      // Every book waits for a new image. Only when the bridge process has ended (`ended`; not the bridge's own reconnect
      // or a market-data relogin, which keep their subscriptions) do its markets need subscribing again by a new process.
      for (const m of this.markets.values()) {
        if (m.source !== name || String(m.id).startsWith('replay-')) continue; // replay markets are not this source's live markets
        m.book.state = 'empty'; m.mbo.state = 'empty'; m.awaitBookImage(name + ' ' + (mdRelogin ? 'relogin' : state)); if (ended) { m.bookRefused = null; m.sourceAlert = null; } // a new process asks for the book again (its image comes first) and reports a service error again if it recurs
        this.bookMakers.clear(m.id); // the maker names belong to the image the source no longer stands behind
        if (ended && m.subscribed) { m.subscribed = false; m.subscription = { state: 'waiting', reason: name + ' ' + state }; }
        this.resnapshot(m);
      }
    }
    this.broadcastStatus();
  }
  /**
   * RECOVERY_CHECK_MS after the bridge re-subscribed inside its process (status "resubscribed"), one server.log line: how
   * many of the source's live markets have their price book and their order book ready again, naming those still waiting.
   * It changes nothing — a book that has not had its image stays "rebuilding" / "empty" on screen — and it is the evidence
   * for the open question of docs/handoff/2026-11-07-fix-rithmic-relogin-books.md (the order book's image after a
   * same-process re-subscription). A newer re-subscription replaces a pending check.
   */
  checkRecoveryLater(name) {
    if (this.stopping) return; // nothing is checked after the desk's stop began
    const checks = this.recoveryChecks ??= new Map();
    clearTimeout(checks.get(name));
    const timer = setTimeout(() => { checks.delete(name); console.log(this.recoveryLine(name)); }, this.recoveryCheckMs ?? RECOVERY_CHECK_MS);
    timer.unref?.(); checks.set(name, timer);
    this.cancelBookRetries(name);
    this.bookRetries.set(name, (this.recoveryRetryMs ?? RECOVERY_RETRY_MS).map(ms => { const t = setTimeout(() => this.askBooksAgain(name, ms), ms); t.unref?.(); return t; }));
  }
  cancelBookRetries(name) { const all = this.bookRetries ??= new Map(); for (const t of all.get(name) || []) clearTimeout(t); all.delete(name); }
  /**
   * RECOVERY_RETRY_MS after "resubscribed": every live market of the source whose price book or order book is still not ready
   * is asked for again (the bridge's `rebuild`: a snapshot request only, nothing is un-subscribed), with one server.log line
   * naming them. Every recorded re-login, November 5–11, 2026 (12 episodes, 13 markets each): the bridge's order-book request
   * went unanswered for all 59 markets it re-subscribed before the SDK's own recovery snapshot for that market had come back
   * (no error, no rebuild end), and was answered for all 32 it reached after — so the book stayed "rebuilding" until
   * Disconnect → Connect (ES for 7.5 hours on November 11). Whether a later request is answered in the same process is not
   * yet seen live: the "asked again" line followed by the 60 s line is that evidence.
   * A market whose order-book snapshot is already arriving is left alone (the `rebuild` command asks for both books, and a
   * second snapshot could interleave with the first): every answered request began within 0.8 s, some took minutes to end. Bounded: one request per waiting market per step, none once the books are ready, the bridge
   * process has ended, a newer outage began or the desk is stopping.
   */
  askBooksAgain(name, ms) {
    const source = this.sources.get(name), status = this.sourceStatus[name];
    if (this.stopping || !source?.child || !['connected', 'degraded'].includes(status?.state)) return;
    const asked = [];
    for (const m of this.markets.values()) {
      if (m.source !== name || !m.subscribed || String(m.id).startsWith('replay-')) continue;
      if (m.mbo.state === 'rebuilding' && m.mbo.imageIds.size) continue; // its order-book snapshot is arriving
      const price = m.depth && m.book.state !== 'ready' && m.bookRefused == null; // a refused price book is not asked for again
      const orders = !status.aggregated && m.wantMbo && m.mbo.state !== 'ready';
      if (!price && !orders) continue;
      const { exchange, symbol } = splitKey(m.key);
      if (source.send({ op: 'rebuild', id: this.nextRequest++, ex: exchange, sym: symbol }) !== false) asked.push(m.key + ' (' + [price && 'price book', orders && 'order book'].filter(Boolean).join(', ') + ')');
    }
    if (asked.length) console.log('[desk] ' + name + ' ' + Math.round(ms / 100) / 10 + ' s after resubscribed: asked again for ' + asked.join(', '));
  }
  recoveryLine(name) {
    const live = [...this.markets.values()].filter(m => m.source === name && m.subscribed && !String(m.id).startsWith('replay-'));
    const priced = live.filter(m => m.depth), ordered = this.sourceStatus[name]?.aggregated ? [] : live.filter(m => m.wantMbo);
    const waiting = list => list.length ? ' (waiting: ' + list.map(m => m.key).join(', ') + ')' : '';
    const pWait = priced.filter(m => m.book.state !== 'ready'), oWait = ordered.filter(m => m.mbo.state !== 'ready');
    const seconds = Math.round((this.recoveryCheckMs ?? RECOVERY_CHECK_MS) / 1000);
    return '[desk] ' + name + ' ' + seconds + ' s after resubscribed: price books ready ' + (priced.length - pWait.length) + '/' + priced.length + waiting(pWait)
      + '; order books ready ' + (ordered.length - oWait.length) + '/' + ordered.length + waiting(oWait);
  }

  /**
   * Schwab /markets hours as the exchange calendar's live provider (today … today + 365 days, US equities; sessions step 10b
   * hook): installed while Schwab is connected, removed when it stops. Past dates always use the checked-in table.
   */
  useSchwabHours(on) {
    const cal = serverCalendar().calendar, hours = this.sources.get('schwab')?.hours; if (!hours || !cal) return;
    if (on && cal.live !== hours) cal.setLiveHours(hours);
    else if (!on && cal.live === hours) cal.setLiveHours(null);
  }
  /** The session rules' calendar for status and the browser pages: table identity and the live hours answered so far. */
  calendarStatus() {
    const c = serverCalendar(), hours = this.sources.get('schwab')?.hours, live = c.calendar?.live && c.calendar.live === hours;
    return { version: c.version, published: c.published, sha256: c.sha256, text: calendarText(), error: c.error, live: live ? { source: 'schwab', group: 'us-equities', rows: hours.rows() } : null };
  }

  // ---- markets ------------------------------------------------------------------------------
  marketFor(id, options = {}) {
    let market = this.markets.get(id);
    if (!market) {
      const [source, key] = id.split('|');
      market = new Market(key, { depth: options.depth !== false, mbo: options.mbo !== false, includeConditionTrades: this.settings.includeConditionTrades, heatHalfWindow: this.settings.heatHalfWindow, signals: signalOptions(this.settings.signals) });
      market.source = source; market.id = id; market.correctionSupport = CORRECTION_SUPPORT[source] || 'not supplied'; market.sideBasis = sideBasisOf(source);
      if (source === 'schwab') seedInstrument(market, this.settings.futureReferences?.[key]);
      market.sessionStart = sessionStart(sessionKey(market.inst.exchange, market.inst.root || market.inst.symbol)) * 1000; // grains / YM: their own session group
      this.markets.set(id, market);
    }
    return market;
  }
  /** Subscribe live data for a market id and back-fill the session's trades. */
  async subscribe(id, options = {}, reconnect = false) {
    const [name, key] = id.split('|'), source = this.sources.get(name);
    if (!source) throw Error('Unknown source ' + name);
    const market = this.marketFor(id, options);
    const { exchange, symbol } = splitKey(key);
    if (!reconnect && market.subscribed) return market;
    market.subscribed = true;
    const from = reconnect && market.tape.length ? Math.floor(market.tape.time[market.tape.length - 1] / 1e6) : Math.floor(market.sessionStart / 1e6);
    const historyId = this.nextRequest++;
    this.openHistoryWindow(name, market, reconnect ? 'reconnect' : 'subscribe', from, historyId);
    if (!reconnect) { market.book.state = 'empty'; market.mbo.state = 'empty'; market.awaitBookImage('subscribe'); } // level updates wait for the image
    const subId = this.nextRequest++;
    this.subRequests.set(name + ':' + subId, id);
    market.subscription = { state: 'requested', reason: '' }; market.sourceAlert = null; // a service error about this instrument is reported again if it recurs (instrumentAlert)
    if (source.send({ op: 'sub', id: subId, ex: exchange, sym: symbol, depth: options.depth !== false, mbo: options.mbo !== false }) === false) {
      this.subRequests.delete(name + ':' + subId);
      market.subscribed = false; market.subscription = { state: 'waiting', reason: name + ' not running' };
    }
    this.request(name, { op: 'trades', ex: exchange, sym: symbol, start: from, end: 0 }, 300000, historyId).catch(e => this.abandonHistory(name, market, historyId, e));
    return market;
  }
  async recover(name, market) {
    const { exchange, symbol } = splitKey(market.key);
    this.sources.get(name)?.send({ op: 'rebuild', id: this.nextRequest++, ex: exchange, sym: symbol });
    const from = market.tape.length ? Math.floor(market.tape.time[market.tape.length - 1] / 1e6) : Math.floor(market.sessionStart / 1e6);
    const historyId = this.nextRequest++;
    this.openHistoryWindow(name, market, 'gap', from, historyId);
    this.request(name, { op: 'trades', ex: exchange, sym: symbol, start: from, end: 0 }, 300000, historyId).catch(e => this.abandonHistory(name, market, historyId, e));
  }
  /**
   * Open a market's history window for request `id` and record where it opened (HTO), so a replay
   * merges the back-fill at the same place as live: ['HTO', key, reason, fromSeconds, requestId].
   * Recordings made before HTO existed are handled by inference in replayLine.
   */
  openHistoryWindow(name, market, reason, fromSeconds, id) {
    market.sawHistoryMarker = true; // live: windows are explicit, rows of finished requests are not re-opened
    if (market.mergeQueue) market.mergeQueue.push({ run: () => market.openHistoryWindow(market.tape.length, id) }); // at its place in the line order (see mergeLive)
    else market.openHistoryWindow(market.tape.length, id);
    this.recorder?.write(name, ['HTO', market.key, reason, fromSeconds, id]);
  }
  /**
   * A history request that ended without its HTE (timeout, or it could not be sent): merge the rows
   * that did arrive and mark the history failed; recorded as ['HTF', key, requestId, reason] so a
   * replay closes the window at the same point. (An HTE with an error code already closed it.)
   */
  abandonHistory(name, market, id, error) {
    if (market.mergeQueue) { market.mergeQueue.push({ run: () => this.abandonHistoryNow(name, market, id, error) }); return; } // after the running merge, in order (see mergeLive)
    this.abandonHistoryNow(name, market, id, error);
  }
  abandonHistoryNow(name, market, id, error) {
    if (!market.historyWindows.has(id)) return;
    this.recorder?.write(name, ['HTF', market.key, id, String(error?.message || error || 'failed')]);
    this.mergeLive(name, market, id, 'abandoned');
  }
  async addInstrument(id, options = {}) {
    if (!/^[a-z][a-z0-9-]{1,31}\|[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/.test(id) || id.startsWith('replay-') || !this.sources.has(id.split('|')[0])) throw Error('Invalid instrument id'); // any registered source (docs/ADAPTERS.md)
    if (id.split('|')[1].startsWith('FX:') && !id.startsWith('schwab|')) throw Error('Only Schwab has currency pairs'); // nothing else could feed it, and it would be saved in the settings
    if (!this.settings.instruments.some(e => e.id === id)) { this.settings.instruments.push({ id, depth: options.depth !== false, mbo: options.mbo !== false }); await this.saveSettings(); }
    const name = id.split('|')[0], status = this.sourceStatus[name];
    if (this.adapters.get(name)?.connectOnWatch && status.state !== 'connected') await this.connect(name); // the simulator, and adapters that ask for it
    const state = this.sourceStatus[name].state;
    if (state === 'connected' || state === 'degraded') await this.subscribe(id, options);
    else { // subscribed when the source connects (sourceState); the market says so meanwhile
      const market = this.marketFor(id, options);
      if (!market.subscribed) { market.subscription = { state: 'waiting', reason: name + ' ' + (state || 'not started') }; this.resnapshot(market); }
    }
    return this.markets.get(id);
  }
  async removeInstrument(id) {
    this.settings.instruments = this.settings.instruments.filter(e => e.id !== id); await this.saveSettings();
    const market = this.markets.get(id); if (!market) return;
    const [name, key] = id.split('|'), { exchange, symbol } = splitKey(key);
    this.sources.get(name)?.send({ op: 'unsub', id: this.nextRequest++, ex: exchange, sym: symbol });
    this.markets.delete(id); this.bookMakers.forget(id);
    for (const c of this.watchers.get(id) || []) c.send({ t: 'removed', id });
    this.watchers.delete(id);
  }

  // ---- client fan-out ---------------------------------------------------------------------------
  attach(ws) {
    const client = { ws, watching: new Set(), stale: new Set(), send: value => ws.send(JSON.stringify(value)) };
    this.clientSeq = (this.clientSeq || 0) + 1; client.label = 'client #' + this.clientSeq + ' (connected ' + new Date().toISOString().slice(11, 19) + ' UTC)'; // names the client in log lines (which browser page started a futures-option board)
    this.clients.add(client);
    ws.onmessage = text => { void this.clientMessage(client, text); };
    ws.onclose = () => { this.clients.delete(client); for (const id of client.watching) this.watchers.get(id)?.delete(client); for (const id of client.orders || []) this.orderUnwatch(client, id); this.gex.dropClient(client); this.breadth.remove(client); this.catalysts.remove(client); this.news.remove(client); this.eventsCalendar.remove(client); this.stockCards.drop(client); };
    client.send({ t: 'hello', version: 2, platform: process.platform, status: this.status(), settings: this.publicSettings(), alerts: { rules: this.alerts.rules, log: this.alerts.log.slice(-50) }, browserRestore: this.browserState.pending });
    return client;
  }
  publicSettings() { return { instruments: this.settings.instruments, recorder: this.settings.recorder, autoConnect: this.settings.autoConnect, includeConditionTrades: this.settings.includeConditionTrades, schwab: this.settings.schwab, signals: this.settings.signals || {} }; }
  async clientMessage(client, text) {
    let m; try { m = JSON.parse(text); } catch { return; }
    const reply = (value) => client.send({ t: 'reply', rid: m.rid, ...value });
    try {
      switch (m.op) {
        case 'watch': {
          const market = this.markets.get(m.id) || (m.id.startsWith('replay-') ? null : await this.addInstrument(m.id, m));
          if (!market) throw Error('Unknown market');
          client.watching.add(m.id);
          let set = this.watchers.get(m.id); if (!set) this.watchers.set(m.id, set = new Set()); set.add(client);
          while (market.mergeQueue) await (market.merging || backgroundTurn()); // a history merge in pieces: the snapshot follows it, as it followed a merge at once
          if (client.holding?.has(m.id)) client.stale.add(m.id); // a snapshot is being built for it: a fresh one follows
          else await this.sendSnapshot(client, market, m.id);
          return reply({ ok: true });
        }
        case 'unwatch': client.watching.delete(m.id); this.watchers.get(m.id)?.delete(client); return reply({ ok: true });
        // Per-order MBO events (hub2 item 1; server/desk/order-feed.mjs): subscribe-on-demand, a bounded window then rows.
        case 'orders-watch': {
          const market = this.markets.get(m.id); if (!market) throw Error('Unknown market');
          (client.orders ??= new Set()).add(m.id);
          let set = this.orderSubs.get(m.id); if (!set) this.orderSubs.set(m.id, set = new Set()); set.add(client);
          const feed = this.orderFeedFor(market);
          client.send({ t: 'orders', id: m.id, reset: true, ...feed.snapshot() });
          return reply({ ok: true });
        }
        case 'orders-unwatch': this.orderUnwatch(client, m.id); return reply({ ok: true });
        case 'window-memory': { this.noteWindowMemory(client, m); return m.rid != null ? reply({ ok: true }) : undefined; } // fire-and-forget from the page (src/desk/window-memory.ts)
        case 'remove': await this.removeInstrument(m.id); return reply({ ok: true });
        case 'connect': await this.connect(m.source); return reply({ ok: true });
        case 'disconnect': await this.disconnect(m.source); return reply({ ok: true });
        case 'search': {
          const source = m.source || 'rithmic', exchange = m.exchange || 'CME';
          const text = String(m.text || '').toUpperCase().slice(0, 32);
          const terms = [{ field: m.field || 'Any', op: m.match || 'Contains', term: text }];
          return reply({ ok: true, results: await this.request(source, { op: 'search', ex: exchange, terms }, 20000) });
        }
        case 'resolve': {
          // Rithmic continuous contract: reference data for the product code names the actual contract.
          const source = m.source || 'rithmic', exchange = m.exchange || 'CME';
          const ref = await this.request(source, { op: 'ref', ex: exchange, sym: String(m.root).toUpperCase() }, 15000);
          return reply({ ok: true, symbol: ref?.tradingSymbol || ref?.symbol || null, exchange: ref?.tradingExchange || exchange, ref });
        }
        case 'exchanges': return reply({ ok: true, exchanges: await this.request(m.source || 'rithmic', { op: 'exchanges' }) });
        case 'bars': {
          const [source, key] = m.id.split('|'), { exchange, symbol } = splitKey(key);
          const replay = source.startsWith('replay-') ? this.replayFor(m.id) : null;
          if (source.startsWith('replay-')) {
            // A replay chart's history comes from its recorded source and never extends past the
            // replay's first event: data after the replay clock must not reach the chart.
            if (!replay) throw Error('Unknown replay');
            const capS = Math.floor(replay.session.firstUs / 1e6);
            const rows = await this.request(replay.session.source === 'schwab' ? 'schwab' : replay.session.source, { op: 'bars', ex: exchange, sym: symbol, type: m.type, period: m.period || 1, start: Math.min(m.start, capS), end: Math.min(m.end, capS), profile: m.profile, startDate: m.startDate, endDate: m.endDate }, 300000)
              .catch(e => { throw Error('History for replay: ' + e.message); });
            return reply({ ok: true, rows: clampReplayBars(rows, replay.session.firstUs), ...(rows.refused != null ? { refused: rows.refused } : {}) });
          }
          const rows = await this.request(this.sources.has(source) ? source : exchange === 'US' ? 'schwab' : 'rithmic', { op: 'bars', ex: exchange, sym: symbol, type: m.type, period: m.period || 1, start: m.start || 0, end: m.end || 0, startDate: m.startDate, endDate: m.endDate, profile: Boolean(m.profile), range: m.range }, 300000);
          return reply({ ok: true, rows, ...(rows.refused != null ? { refused: rows.refused } : {}) });
        }
        case 'tick-history': return reply(await tickHistoryRequest(this, m)); // F06.04 (DEFINITIONS #tick-history)
        case 'level': {
          const market = this.markets.get(m.id); if (!market) throw Error('Unknown market');
          return reply({ ok: true, orders: market.mbo.level(m.side, m.tick).slice(0, 500) });
        }
        case 'options': return reply({ ok: true, list: await this.request(m.source || 'rithmic', { op: 'options', ex: m.exchange, product: m.product, expiry: m.expiry }, 60000) });
        case 'chain': return reply({ ok: true, chain: await this.request(m.source || 'rithmic', { op: 'chain', ex: m.exchange, underlying: m.underlying, expiry: m.expiry }, 60000) });
        case 'settings': {
          const patch = m.patch || {};
          if (typeof patch.autoConnect === 'boolean') this.settings.autoConnect = patch.autoConnect;
          if (typeof patch.includeConditionTrades === 'boolean') this.settings.includeConditionTrades = patch.includeConditionTrades;
          if (patch.signals && typeof patch.signals === 'object') { // detection parameters (hub2 item 4): live markets from now on; replays opened later
            this.settings.signals = normaliseSignalSettings(patch.signals, this.settings.signals || {});
            const o = signalOptions(this.settings.signals);
            for (const m of this.markets.values()) if (!m.replayClock) m.signals.o = { ...o };
          }
          if (patch.schwab && typeof patch.schwab.enabled === 'boolean') {
            const cur = this.settings.schwab ||= { enabled: true };
            if (patch.schwab.enabled !== cur.enabled) { cur.enabled = patch.schwab.enabled; if (cur.enabled) void this.connect('schwab'); else void this.disconnect('schwab'); }
          }
          if (patch.recorder) {
            const r = patch.recorder;
            if (typeof r.enabled === 'boolean') this.settings.recorder.enabled = this.recorder.enabled = r.enabled;
            if (Number.isInteger(r.retentionDays) && r.retentionDays >= 1 && r.retentionDays <= 3650) this.settings.recorder.retentionDays = this.recorder.retentionDays = r.retentionDays;
            if (Number.isFinite(r.maxGB) && r.maxGB >= 1 && r.maxGB <= 100000) { this.settings.recorder.maxGB = r.maxGB; this.recorder.maxBytes = r.maxGB * 1024 ** 3; }
          }
          await this.saveSettings();
          return reply({ ok: true, settings: this.publicSettings() });
        }
        case 'workspaces': return reply({ ok: true, names: await this.workspaceNames() });
        case 'workspace-save': {
          const name = String(m.name || ''); if (!/^[A-Za-z0-9 _.-]{1,48}$/.test(name)) throw Error('Workspace names: letters, digits, space, _ . - (max 48)');
          const text = JSON.stringify(m.data); if (text.length > 4 * 1024 * 1024) throw Error('Workspace too large');
          await mkdir(join(this.runtime, 'desk', 'workspaces'), { recursive: true });
          const path = join(this.runtime, 'desk', 'workspaces', name + '.json'), temp = path + '.' + process.pid + '.tmp';
          await writeFile(temp, text); await rename(temp, path); return reply({ ok: true });
        }
        case 'workspace-load': {
          const name = String(m.name || ''); if (!/^[A-Za-z0-9 _.-]{1,48}$/.test(name)) throw Error('Invalid name');
          return reply({ ok: true, data: JSON.parse(await readFile(join(this.runtime, 'desk', 'workspaces', name + '.json'), 'utf8')) });
        }
        case 'gex-watch': {
          if (typeof m.id !== 'string' || !this.markets.has(m.id)) throw Error('Unknown market');
          const mode = ['auto', 'cme', 'schwab', 'schwab-fop'].includes(m.mode) ? m.mode : 'auto';
          this.gex.add(client, m.id, mode);
          return reply({ ok: true, result: await this.gex.refresh(m.id, mode) });
        }
        case 'gex-unwatch': this.gex.remove(client, m.id); return reply({ ok: true });
        // Filings and Halts panels: a window with one open gets { t: 'catalysts' } snapshots (catalysts.mjs). The SEC contact address is saved here and never sent back to a window.
        case 'catalysts-watch': return reply({ ok: true, snapshot: this.catalysts.add(client) });
        case 'catalysts-unwatch': this.catalysts.remove(client); return reply({ ok: true });
        case 'news-watch': return reply({ ok: true, snapshot: this.news.add(client) });
        case 'news-unwatch': this.news.remove(client); return reply({ ok: true });
        case 'calendar-watch': return reply({ ok: true, snapshot: this.eventsCalendar.add(client) });
        case 'calendar-unwatch': this.eventsCalendar.remove(client); return reply({ ok: true });
        // Stock card panel: a window showing a stock's card gets { t: 'stock-card' } snapshots for it (stock-card.mjs).
        case 'stock-card-watch': case 'stock-card-unwatch': {
          const symbol = String(m.symbol || '').toUpperCase(); if (!CARD_SYMBOL.test(symbol)) throw Error('Invalid symbol');
          if (m.op === 'stock-card-unwatch') { this.stockCards.remove(client, symbol); return reply({ ok: true }); }
          return reply({ ok: true, snapshot: this.stockCards.add(client, symbol) });
        }
        case 'catalysts-settings': {
          const cur = normaliseCatalystSettings(this.settings.catalysts), inp = m.settings && typeof m.settings === 'object' ? m.settings : {};
          if ('contact' in inp && !normaliseCatalystSettings({ contact: inp.contact }).contact) return reply({ ok: false, error: 'That does not look like an email address.' });
          this.settings.catalysts = normaliseCatalystSettings({ ...cur, ...inp });
          await this.saveSettings(); this.catalysts.settingsChanged(); this.news.settingsChanged(); this.eventsCalendar.settingsChanged();
          return reply({ ok: true, settings: publicCatalystSettings(this.settings.catalysts) });
        }
        // Watch panels: a window with a breadth panel open gets a { t: 'breadth' } snapshot every second (breadth.mjs).
        case 'breadth-watch': return reply({ ok: true, snapshot: this.breadth.add(client), defaults: BREADTH_DEFAULTS });
        case 'breadth-unwatch': this.breadth.remove(client); return reply({ ok: true });
        case 'breadth-settings': { // Kevin's rule numbers, changed from a panel; reset = back to his defaults
          // The Sectors, Themes and Mega-caps lists ride along: a list is kept unless a new one is sent; null puts the default list back.
          const cur = this.settings.breadth || {}, inp = m.settings && typeof m.settings === 'object' ? m.settings : {}, lists = {};
          for (const [k, d] of [['sectors', SECTOR_DEFAULTS], ['themes', THEME_DEFAULTS], ['megacaps', MEGA_DEFAULTS]]) { const v = k in inp ? inp[k] : cur[k]; if (Array.isArray(v) && v.length) lists[k] = normaliseFunds(v, d); }
          this.settings.breadth = { ...(m.reset ? BREADTH_DEFAULTS : normaliseBreadthSettings({ ...cur, ...inp })), ...lists };
          await this.saveSettings(); this.breadth.publish();
          return reply({ ok: true, settings: this.settings.breadth });
        }
        // Schwab market data for discovery and calendars (docs/SCHWAB_TRADER_API_REFERENCE.md §9): top 10 movers (F17.05),
        // today's market hours (F18.01/F18.02) and an underlying's option expirations.
        case 'schwab-movers': {
          const sw = this.sources.get('schwab'); if (this.sourceStatus.schwab?.state !== 'connected') throw Error('Schwab is not connected');
          return reply({ ok: true, ...(await sw.movers(String(m.index || '$SPX'), { sort: String(m.sort || 'VOLUME'), frequency: Number.isInteger(m.frequency) ? m.frequency : 0 })) });
        }
        case 'schwab-details': { // quote nodes and company fundamentals for the instrument dialog
          if (this.sourceStatus.schwab?.state !== 'connected') throw Error('Schwab is not connected');
          const asked = String(m.symbol || '').toUpperCase(), exchange = m.exchange && m.exchange !== 'US' ? String(m.exchange) : null;
          const sym = exchange && exchange !== 'FX' ? this.sources.get('schwab').futureName(exchange, asked) : asked; // a future's market id holds the desk's name
          if (!sym) throw Error(exchange + ' ' + asked + ' is not a future Schwab carries');
          if (!/^(\$?[A-Z][A-Z0-9.\-]{0,9}|\/[A-Z0-9]{1,8}|\$?[A-Z]{1,6}\/[A-Z]{1,6}#?)$/.test(sym)) throw Error('Invalid symbol');
          return reply({ ok: true, details: await this.sources.get('schwab').details(sym) });
        }
        case 'schwab-screener': { // streamed movers (SCREENER_EQUITY, SCREENER_OPTION); the stream key stays up while it is asked for
          if (this.sourceStatus.schwab?.state !== 'connected') throw Error('Schwab is not connected');
          return reply({ ok: true, ...(await this.sources.get('schwab').screener(String(m.index || '$SPX'), String(m.sort || 'VOLUME'), Number.isInteger(m.frequency) ? m.frequency : 0)) });
        }
        case 'schwab-option-book': { // one option's level 2 book (OPTIONS_BOOK)
          if (this.sourceStatus.schwab?.state !== 'connected') throw Error('Schwab is not connected');
          return reply({ ok: true, ...(await this.sources.get('schwab').optionBook(String(m.symbol || '').toUpperCase())) });
        }
        case 'schwab-look': { // what Schwab really sends, for building screens from it; shown, recorded and fed nowhere
          if (this.sourceStatus.schwab?.state !== 'connected') throw Error('Schwab is not connected');
          return reply({ ok: true, ...(await this.sources.get('schwab').look(String(m.kind || ''), m)) });
        }
        case 'schwab-hours': return reply({ ok: true, hours: this.sourceStatus.schwab?.state === 'connected' ? await this.sources.get('schwab').refreshHours() : null });
        case 'schwab-expirations': {
          if (this.sourceStatus.schwab?.state !== 'connected') throw Error('Schwab is not connected');
          const sym = String(m.symbol || '').toUpperCase(); if (!/^\$?[A-Z]{1,6}(\/[A-Z]{1,4})?$/.test(sym)) throw Error('Invalid symbol');
          return reply({ ok: true, symbol: sym, expirations: await this.sources.get('schwab').expirations(sym) });
        }
        case 'gex-chain': { // option chain for the gamma panel's profiles; at = null (current) or a captured time (ms)
          if (typeof m.id !== 'string' || !this.markets.has(m.id)) throw Error('Unknown market');
          const at = m.at == null ? null : Number(m.at); if (at != null && !(Number.isFinite(at) && at > 0)) throw Error('Invalid time');
          const size = m.size == null ? null : String(m.size); if (size != null && !Object.hasOwn(CHAIN_SIZES, size)) throw Error('Invalid chain size');
          return reply({ ok: true, ...(await this.gex.chainFor(m.id, at, size)) });
        }
        case 'gex-series': { // option series from stored captures for a range (past days; a replay capped at its clock) — docs/OPTIONS.md §15
          if (typeof m.id !== 'string' || !this.markets.has(m.id)) throw Error('Unknown market');
          const num = v => v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null;
          return reply({ ok: true, ...(await this.gex.seriesFor(m.id, { from: num(m.from), until: num(m.until) })) });
        }
        case 'gex-heatmap': { // E28 TD GEX Heatmap from TradeDesk's own chain captures (server/desk/gex.mjs heatmapFor)
          if (typeof m.id !== 'string' || !this.markets.has(m.id)) throw Error('Unknown market');
          const num = v => v == null ? null : Number.isFinite(Number(v)) ? Number(v) : null;
          return reply({ ok: true, ...(await this.gex.heatmapFor(m.id, { from: num(m.from), until: num(m.until), bucketMs: num(m.bucketMs) ?? undefined, sel: m.sel && typeof m.sel === 'object' ? m.sel : {} })) });
        }
        // Journal (step 9a): every journal-* request is handled in journal-store.mjs (journalRequest).
        case 'journal-get': case 'journal-save': case 'journal-analysis-save': case 'journal-analysis-delete': case 'journal-review-save':
        case 'journal-screenshot-save': case 'journal-screenshot-get': case 'journal-settings-save': case 'journal-delete':
          return reply({ ok: true, ...(await journalRequest(this.runtime, m, { isSource: this.isSource })) });
        case 'alerts': return reply({ ok: true, rules: this.alerts.rules, log: this.alerts.log });
        case 'pattern-list': return reply({ ok: true, rules: this.patterns.list() });
        case 'pattern-save': { const saved = await this.patterns.save({ id: m.id, name: m.name, rule: m.rule }); this.broadcast({ t: 'patterns', rules: this.patterns.entries }); return reply({ ok: true, rule: saved }); }
        case 'pattern-delete': {
          await this.patterns.remove(String(m.id), this.alerts.rules.filter(r => r.kind === 'pattern' && r.params.ruleId === m.id));
          this.broadcast({ t: 'patterns', rules: this.patterns.entries }); return reply({ ok: true });
        }
        case 'pattern-oos-seen': return reply({ ok: true, rule: await this.patterns.markOosSeen(String(m.id)) });
        case 'alert-save': {
          const rule = await this.alerts.upsert(m.rule);
          if (!this.markets.has(rule.market) && !rule.market.startsWith('replay-')) await this.addInstrument(rule.market); // alerts keep their market subscribed (a replay alert waits for its replay)
          return reply({ ok: true, rule });
        }
        case 'alert-delete': await this.alerts.remove(String(m.id)); return reply({ ok: true });
        case 'replay-catalog': return reply({ ok: true, catalog: await this.recorder.catalog() });
        // Platform batch (docs/DEFINITIONS.md#platform-final).
        case 'browser-state-save': { const r = await this.browserState.save(m.keys, { applied: typeof m.applied === 'string' ? m.applied : null }); return reply({ ok: true, saved: r.ok, ...(r.restorePending ? { restorePending: r.restorePending } : {}) }); }
        case 'browser-state-load': return reply({ ok: true, state: await this.browserState.get(), restore: this.browserState.pending });
        case 'browser-state-keep': await this.browserState.keepBeforeRestore(m.id, m.keys); return reply({ ok: true });
        case 'provenance': return reply({ ok: true, days: await provenanceDays(this.runtime) });
        case 'provenance-build': {
          const day = String(m.day || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('day must be YYYY-MM-DD');
          const run = this.provenanceRun.catch(() => {}).then(() => buildDayManifest(this.runtime, day, { turn: idleTurn })); this.provenanceRun = run;
          const r = await run; return reply({ ok: true, day, version: r.version, written: r.written, change: r.change, totals: r.manifest.totals });
        }
        case 'em-calibration': return reply({ ok: true, report: await emCalibration(this.runtime, { turn: idleTurn }) });
        case 'replay-open': this.admitReplay(); return reply({ ok: true, ...(await this.stallWatch.track('replay open', () => this.openReplay(m))) });
        case 'replay-saved': return reply({ ok: true, saved: await this.savedReplays() });
        case 'replay-info': { const r = this.replays.get(String(m.group)); if (!r) throw Error('Unknown replay'); return reply({ ok: true, group: r.group, ids: r.ids, coverage: r.session.coverage, books: this.replayBooks(r) }); }
        case 'replay-reopen': this.admitReplay(); return reply({ ok: true, ...(await this.stallWatch.track('replay reopen ' + String(m.group), () => this.reopenSaved(String(m.group)))) });
        case 'replay': return reply({ ok: true, ...(await this.controlReplay(m)) });
        default: throw Error('Unknown op');
      }
    } catch (e) { reply({ ok: false, error: String(e.message || e) }); }
  }
  /**
   * Replay availability position sent with every snapshot and tick of a replay market: `lines` =
   * recorded messages applied so far in merged receive order (trades, quotes, corrections,
   * references, gaps — every kind, ties in their recorded order) and the replay clock. Everything
   * the message carries was available at that position. Live markets: nothing.
   */
  availability(market) { return market.replayPosition ? { at: market.replayPosition() } : {}; }
  snapshotMessage(market, id = market.id, parts = null) { return { t: 'snapshot', id, source: market.source, sideBasis: market.sideBasis || sideBasisOf(market.source), ...market.snapshot(parts), bookRefused: market.bookRefused ?? null, sourceAlert: market.sourceAlert ?? null, makers: this.bookMakers.payload(id), ...this.availability(market) }; }
  /**
   * Send `market`'s snapshot to client `c` (as `id`). A large one (largeSnapshot: a full day's tape) is captured now and its
   * JSON built in pieces with event-loop turns between them (snapshot-text.mjs); the market's ticks for this client wait
   * meanwhile and follow it, so the client receives what it would have received at once. Returns a promise then.
   * A client's large snapshots are built one after another (fix/seek-delivery): each is sent as soon as it is built, so the
   * window parses one while the next is built (built side by side, a seek's twelve full-day snapshots all finished at the
   * end, together). One whose market is no longer the one under `id` (a seek or reopen replaced it, or it was removed) is
   * dropped at its turn: its held ticks belong to the new market, and the client, if it still watches `id`, is marked for
   * the new market's snapshot.
   */
  sendSnapshot(c, market, id = market.id) {
    const end = this.stallWatch.begin('snapshot ' + id);
    if (!largeSnapshot(market)) { try { c.send(this.snapshotMessage(market, id)); } finally { end(); } return null; }
    const capture = () => captureSnapshot(market, parts => this.snapshotMessage(market, id, parts));
    let steps; try { steps = capture(); } catch (e) { end(); throw e; }
    const held = []; (c.holding ??= new Map()).set(id, held);
    const before = c.snapshotTail;
    const replaced = () => this.markets.get(id) !== market;
    const job = (async () => {
      if (before) await before;
      let r;
      while (true) {
        do {
          if (replaced()) { if (c.holding.get(id) === held) { c.holding.delete(id); if (c.watching.has(id)) c.stale.add(id); } return; }
          const start = performance.now(); do r = steps.next(); while (!r.done && performance.now() - start < this.snapshotSliceMs); if (!r.done) await backgroundTurn();
        } while (!r.done);
        if (r.value) break;
        held.length = 0; steps = capture(); // a trade correction changed captured rows: capture again (it covers the ticks held so far)
      }
      if (typeof c.ws.sendParts === 'function') c.ws.sendParts(r.value.parts); else c.ws.send(Buffer.concat(r.value.parts).toString('utf8'));
      for (const text of held) c.ws.send(text);
    })().catch(e => console.error('[desk] snapshot ' + id + ' failed: ' + (e?.stack || e))).finally(() => { if (c.holding.get(id) === held) c.holding.delete(id); end(); this.snapshotJobs.delete(job); if (c.snapshotTail === job) c.snapshotTail = null; });
    c.snapshotTail = job;
    this.snapshotJobs.add(job);
    return job;
  }
  snapshotsPending() { return this.snapshotJobs.size; }
  /** The market's order feed, started when its first subscriber asks (coverage from then). */
  orderFeedFor(market) { return market.orderFeed ??= new OrderFeed(market); }
  orderUnwatch(client, id) {
    client.orders?.delete(id); const set = this.orderSubs.get(id); if (!set) return;
    set.delete(client); if (!set.size) { this.orderSubs.delete(id); const m = this.markets.get(id); if (m) m.orderFeed = null; }
  }
  /** Send each subscribed window its market's final order rows; a new market object (replay seek) or a rebuild sends a fresh window. */
  flushOrders() {
    for (const [id, set] of this.orderSubs) {
      const market = this.markets.get(id);
      if (!market) { for (const c of set) { c.orders?.delete(id); c.send({ t: 'orders', id, gone: true }); } this.orderSubs.delete(id); continue; }
      let feed = market.orderFeed, reset = false;
      if (!feed) { feed = this.orderFeedFor(market); reset = true; } // a market rebuilt by a replay seek / restore: coverage restarts here
      if (!market.replayClock) feed.advance(Date.now() * 1000 - 1e6); // live: a quiet market's rows become final by the wall clock (replay: only by its data)
      const rows = feed.drain();
      if (reset || feed.needSnapshot) { feed.needSnapshot = false; const snap = { t: 'orders', id, reset: true, ...feed.snapshot() }; for (const c of set) c.send(snap); continue; }
      const fresh = new Set();
      for (const c of set) if (c.orderStale && c.ws.bufferedAmount <= MAX_CLIENT_BACKLOG) { c.orderStale = false; c.send({ t: 'orders', id, reset: true, ...feed.snapshot() }); fresh.add(c); } // the snapshot holds the rows just drained
      if (!rows.length) continue;
      const text = JSON.stringify({ t: 'orders', id, rows, through: feed.through() });
      for (const c of set) if (fresh.has(c)) continue; else if (c.ws.bufferedAmount <= MAX_CLIENT_BACKLOG) c.ws.send(text); else c.orderStale = true;
    }
  }
  resnapshot(market) {
    for (const c of this.watchers.get(market.id) || []) c.stale.add(market.id);
  }
  flush() {
    if (this.alertOrders.subs.size) this.alertOrders.sweep();
    if (this.orderSubs.size) this.flushOrders();
    for (const market of this.markets.values()) {
      if (market.swapping) continue; // a replay's markets being replaced by a seek (parallelSeek): flushed once all are in place
      const watchers = this.watchers.get(market.id);
      const payload = market.flush();
      if (payload) { const makers = this.bookMakers.take(market.id); if (makers !== undefined) payload.makers = makers; } // the image's maker lists ride with the tick that carries its levels (null: cleared)
      if (!watchers?.size) continue;
      let text = null;
      for (const c of watchers) {
        const held = c.holding?.get(market.id);
        if (held) { if (payload) held.push(text ??= JSON.stringify({ t: 'tick', id: market.id, ...payload, ...this.availability(market) })); continue; } // its snapshot is being built (sendSnapshot)
        // A backlogged window: a pending snapshot waits until the socket drains, and only a market with something to send
        // now (a payload this window would miss) is marked for a snapshot. Marking every watched market stale here, payload
        // or not, made a set of large replay snapshots (> MAX_CLIENT_BACKLOG together: a full-day 12-instrument replay)
        // re-send itself without end — each round's backlog marked the markets just sent stale again (fix/seek-delivery).
        const backlogged = c.ws.bufferedAmount > MAX_CLIENT_BACKLOG;
        if (c.stale.has(market.id)) { if (backlogged) continue; c.stale.delete(market.id); this.sendSnapshot(c, market); continue; }
        if (!payload) continue;
        if (backlogged) { c.stale.add(market.id); continue; }
        text ??= JSON.stringify({ t: 'tick', id: market.id, ...payload, ...this.availability(market) });
        c.ws.send(text);
      }
    }
  }
  // Replay markets are sampled on their session's replay-time grid (ReplaySession.onGrid), never by this wall-clock timer.
  sampleHeat() { const now = Date.now(); for (const m of this.markets.values()) if (!m.replayClock) m.sampleHeat(now); }
  /**
   * A desk window's JS heap report (src/desk/window-memory.ts, once a minute from the main window: Chrome's performance.memory,
   * the renderer's heap shared with its pop-outs). Kept on the connection for the observability report (Diagnostics "Window
   * heap", server/desk/observability.mjs) and logged once per WINDOW_MEMORY_LOG_MS per window with its peak and growth since
   * the connection — the bounded, measured check of the desk page's memory in Kevin's own window the October 26 crash report
   * asked for (src/core/window-memory.mjs). A report without a finite used figure is ignored.
   */
  noteWindowMemory(client, m) {
    const used = Number(m?.used), total = Number(m?.total), limit = Number(m?.limit); if (!(used >= 0 && used < 2 ** 40)) return;
    const now = Date.now(), label = m.label === 'child' ? 'child' : 'main';
    const w = client.memory ??= { label, since: now, first: used, peak: 0, loggedAt: 0 };
    Object.assign(w, { used, total: total >= 0 ? total : null, limit: limit >= 0 ? limit : null, at: now, peak: Math.max(w.peak, used) });
    if (now - w.loggedAt >= WINDOW_MEMORY_LOG_MS) { w.loggedAt = now; console.log('[desk] ' + windowMemoryText(w, now)); }
  }
  status() {
    const markets = [...this.markets.values()].map(m => ({ ...m.summary(), sideBasis: m.sideBasis || sideBasisOf(m.source), counters: m.counters, watchers: this.watchers.get(m.id)?.size || 0 }));
    return { sources: this.sourceStatus, calendar: this.calendarStatus(), recorder: this.recorder ? { enabled: this.recorder.enabled, lines: this.recorder.lines, failures: this.recorder.failures, recovered: this.recorder.recovered.length, recoveredLast: this.recorder.recovered.slice(-5) } : null, markets,
      memory: memoryReport(this.memoryNow()), dayKeyframes: this.dayKeyframes.status(),
      replays: [...this.replays.values()].map(r => ({ id: r.ids[0], group: r.group, ids: r.ids, replaced: r.replaced || [], keys: r.session.keys, key: r.session.keys[0], source: r.session.source, state: r.session.state, speed: r.session.speed, clockUs: r.session.clockUs, firstUs: r.session.firstUs, fromUs: r.session.fromUs, toUs: r.session.toUs, missing: r.session.missing(),
        checkpoints: { count: r.checkpoints.length, bytes: r.checkpointBytes, everyUs: r.checkpointEvery, capBytes: this.checkpointCap(), memoryThinned: r.memoryThinned || 0 },
        budgets: { lastOpen: r.lastOpen || null, lastSeek: r.lastSeek || null, misses: r.budgetMisses || 0 }, lastRebuild: r.lastRebuild || null, // where the last rebuild's time went (ms phases; parallel: workers)
        warmup: r.warmup || null, // the book warm-up of the last build from the range start on the desk thread (book-warmup.mjs)
        keyframes: r.keyframeResult ? { written: r.keyframeResult.written, bytes: r.keyframeResult.bytes, spacingUs: r.keyframeResult.budget?.spacingUs ?? null, derivedBytes: r.keyframeResult.budget?.totalBytes ?? null } : null })) };
  }
  broadcastStatus() { const s = { t: 'status', status: this.status() }; for (const c of this.clients) c.send(s); }

  async workspaceNames() {
    try { return (await readdir(join(this.runtime, 'desk', 'workspaces'))).filter(n => n.endsWith('.json')).map(n => n.slice(0, -5)).sort(); } catch { return []; }
  }

  // ---- replay -------------------------------------------------------------------------------------
  /**
   * Open a replay session: one or more instruments, one clock. Range: a UTC `day`, or
   * fromUs/toUs (at most 7 days). Each instrument becomes market 'replay-N|KEY'; all of them
   * are driven by the same ReplaySession. `clockUs` reopens a saved session at its time.
   */
  openReplay(request) { this.dayKeyframes?.foreground('replay open'); return inForeground(() => this.openReplayNow(request)); } // someone waits for it: background pieces rest (turns.mjs); a day-keyframe build gives way
  /** A replay seek, step, open or reopen is running (the day-keyframe job gives way: day-keyframes.mjs). */
  foregroundBusy() { return foregroundActive(); }
  /** A replay is playing (the day-keyframe job pauses). */
  replayPlaying() { for (const r of this.replays.values()) if (r.session?.state === 'playing') return true; return false; }
  /** Sources whose recordings can be replayed (openReplayNow's check). */
  isReplaySource(source) { return /^(rithmic|sim|schwab)$/.test(source) || (this.adapters.has(source) && this.sources.has(source)); }
  /** Signal options of a replay opened now (openReplayNow: opts.signals). */
  replaySignalOptions() { return signalOptions(this.settings.signals); }
  /** A replay market's correction-support text (wireReplayMarket, parallelSeek). */
  replayCorrectionSupport(source) { return 'replay of ' + source + ': ' + (CORRECTION_SUPPORT[source] || 'not supplied'); }
  async openReplayNow({ day, fromUs, toUs, source = 'rithmic', key, keys, speed = 1, position, checkpoint, replaces, replaced = [], phases = null, started: startedAt = null }) {
    keys = keys?.length ? keys : [key];
    if (this.stopping) throw Error('The desk is stopping');
    if (typeof source === 'string' && /^[a-z][a-z0-9-]{1,31}$/.test(source) && !source.startsWith('replay-') && !this.isSource(source)) throw Error('Invalid replay request: source ' + source + ' is not registered on this desk');
    if (!(/^(rithmic|sim|schwab)$/.test(source) || (this.adapters.has(source) && this.sources.has(source))) || !Array.isArray(keys) || keys.length > 12 || !keys.every(k => /^[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/.test(String(k))) || new Set(keys).size !== keys.length) throw Error('Invalid replay request');
    if (day != null) { if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw Error('Invalid replay day'); fromUs = Date.parse(day + 'T00:00:00Z') * 1000; toUs = fromUs + 86400e6 - 1; }
    fromUs = Number(fromUs); toUs = Number(toUs); speed = checkSpeed(speed);
    if (!(fromUs > 0 && toUs > fromUs && toUs - fromUs <= 7 * 86400e6)) throw Error('Replay range must be 1 µs to 7 days');
    const started = startedAt ?? performance.now();
    // Where an open's time went (status replays[].budgets.lastOpen.phases; a reopen adds the checkpoint read's phases).
    phases ??= {}; let mark = performance.now(); const lap = name => { const now = performance.now(); phases[name] = (phases[name] || 0) + Math.round(now - mark); mark = now; };
    const { n, saveError: listError } = await this.allocateReplayGroup(), group = 'replay-' + n;
    const r = { group, n, openedWallMs: Date.now(), ids: keys.map(k => group + '|' + k), opts: { source, keys, fromUs, toUs, signals: signalOptions(this.settings.signals) }, tickets: 0, latestSeek: 0, lock: Promise.resolve(),
      // A reopened saved replay gets a new group; the groups it replaces (newest first) let every client rebind panels that
      // still name them (src/desk/replay-rebind.ts). Only this session's own earlier names: other sessions are never touched.
      replaced: replaces ? [replaces, ...replaced.filter(g => g !== replaces && g !== group)].slice(0, REPLACED_MAX) : [] };
    // A saved position without its own checkpoint: start from a persisted keyframe at or before it, when one exists.
    let keyframe = null;
    if (!checkpoint && position && this.keyframesOn()) {
      try { keyframe = await this.findKeyframe(r, position.clockUs, { maxLines: position.lines, seedUs: await this.rangeFirstUs(r.opts), load: false }); } catch { keyframe = null; }
    }
    lap('prepare');
    // A long way from there to the saved position runs in worker threads (parallelSeek) when the position is a time
    // boundary (every message up to its clock applied, the heat samples up to it taken): checked against the saved line
    // count and next sample time; otherwise, or when it cannot run, the position is restored message by message.
    let restored = false;
    if (position && !checkpoint && Number.isFinite(position.clockUs) && Number.isInteger(position.lines)) {
      const start = keyframe ? { kind: 'keyframe', kf: keyframe, position: keyframe.position } : { kind: 'fresh', position: null };
      if (this.parallelSeekOn(r, start) && await this.estimateLines(r, start.position ? start.position.clockUs : r.opts.fromUs, position.clockUs) >= this.parallelMinLines()) {
        await this.buildReplay(r, speed, null, { warm: false }); // replaced by the workers' markets (they warm their own books up)
        await this.sizeSeekWorkers(r, Math.min(position.clockUs, r.opts.toUs));
        const done = await this.parallelSeek(r, Math.min(position.clockUs, r.opts.toUs), start, () => this.stopping).catch(() => null);
        if (done?.phases) done.phases.readers = r.readersOpen; // (the open at the position after the workers: open-watch.mjs)
        const s = r.session;
        if (done && done !== 'cancelled' && s.lines === position.lines && s.nextGridUs === position.nextGridUs && s.clockUs === position.clockUs) { restored = true; r.lastRebuild = { targetUs: position.clockUs, direction: 'reopen', ...(keyframe ? { from: 'keyframe', fromCheckpointUs: keyframe.atUs } : {}), parallel: done }; }
        else { this.dropReplayMarkets(r); s.close(); } // not this position (or not run): restored below as before
      }
      lap('workers');
    }
    if (!restored) {
      if (keyframe) { const states = await this.loadKeyframeStates(join(this.runtime, 'live-store'), keyframe.ctxs, keyframe.atUs); keyframe = states ? { ...keyframe, states } : null; lap('load'); }
      await this.buildReplay(r, speed, checkpoint || keyframe || null);
      lap('build'); phases.readers = r.readersOpen; // (what the readers' open waited on: open-watch.mjs)
    }
    r.restoredFrom = checkpoint ? 'checkpoint' : keyframe ? 'keyframe' : position ? 'replay' : null;
    try {
      if (position && !checkpoint && !restored) await r.session.restore(position);
      if (this.stopping) throw Error('The desk is stopping'); // checked and registered in one step: persistReplays sees it or it never exists
    } catch (e) { this.dropReplayMarkets(r); r.session.close(); throw e; }
    lap('restore');
    this.recordBudget(r, 'open', { ...judge(r.restoredFrom ? 'reopen-' + (r.restoredFrom === 'keyframe' && keyframe?.day ? 'day-keyframe' : r.restoredFrom) : 'open', performance.now() - started), phases });
    this.replays.set(group, r);
    for (const id of r.ids) this.resnapshot(this.markets.get(id));
    // Opening at a saved position advanced the replay (rebuilt cold, or from a keyframe): the checkpoints it took are
    // written behind like after a seek, so the next reopen of this position is not cold again (real-desk acceptance, Oct 16).
    if (position && !checkpoint) this.scheduleKeyframes(r);
    if (position) void this.rememberReads(r, r.session.trace.snapshot()).catch(() => {});
    let saveError = listError;
    if (!saveError) {
      try { if (replaces) await this.updateReplays(saved => saved.filter(x => x.group !== replaces)); await this.saveReplays(); }
      catch (e) { saveError = e.message; }
    }
    return { id: r.ids[0], ids: r.ids, group, replaced: r.replaced, firstUs: r.session.firstUs, clockUs: r.session.clockUs, fromUs, toUs, missing: r.session.missing(), coverage: r.session.coverage, books: this.replayBooks(r), ...(saveError ? { saveError } : {}) };
  }
  /**
   * Reserve a replay group number. Reservations run one at a time and continue after every
   * number in use (open now or saved), so overlapping opens never share a group. When the saved
   * list cannot be read, numbering continues from this run's counter and the reason is returned.
   */
  allocateReplayGroup() {
    const run = (this.replayAlloc || Promise.resolve()).then(async () => {
      let saved = [], saveError = null;
      try { saved = await this.savedReplays(); } catch (e) { saveError = e.message; }
      // Names a saved or open replay still records as replaced are never handed out again (layouts may still name them).
      const n = Math.max(this.nextReplay, ...[...this.replays.values()].flatMap(r => [r.n, ...(r.replaced || []).map(g => Number(g.slice(7)))].map(x => x + 1)),
        ...saved.flatMap(x => [x.group, ...(x.replaced || [])].map(g => Number(g.slice(7)) + 1)));
      this.nextReplay = n + 1;
      return { n, saveError };
    });
    this.replayAlloc = run.catch(() => {});
    return run;
  }
  /**
   * Reopen request for a saved replay group, answered with ONE replay however often it is asked (GPT FIX11 checkpoint:
   * matching sessions replay-2/3/4 from one saved replay; the operator's click count is unknown). A request while the
   * same group's reopen is still running joins it (joined: true); a request after it finished is answered with the open
   * replay that replaced the group (alreadyReopened: true). A group that is itself open is not a saved replay to reopen
   * (refused: it would create a second session claiming to replace an open one). Other saved replays are unaffected.
   * While the desk is stopping every Reopen is refused at once ('The desk is stopping').
   */
  reopenSaved(group) {
    // Shutdown boundary first, before every shortcut: once the desk is stopping no Reopen succeeds — not a new one, not
    // the answer for an already reopened group, not a join of one still running (GPT FIX12 review: alreadyReopened
    // answered ok after stop() had begun).
    if (this.stopping) return Promise.reject(Error('The desk is stopping'));
    if (this.replays.has(group)) return Promise.reject(Error('Replay ' + group + ' is open; there is nothing to reopen'));
    const by = [...this.replays.values()].find(r => (r.replaced || []).includes(group));
    if (by) return Promise.resolve({ ...this.replayReply(by), alreadyReopened: true });
    const running = this.reopening.get(group);
    if (running) return running.then(r => ({ ...r, joined: true }));
    const run = inForeground(async () => {
      const saved = (await this.savedReplays()).find(x => x.group === group); if (!saved) throw Error('Unknown saved replay');
      return this.reopenReplay(saved);
    });
    this.reopening.set(group, run);
    const clear = () => { if (this.reopening.get(group) === run) this.reopening.delete(group); };
    run.then(clear, clear);
    return run;
  }
  /** What an open request answers, for an already open replay. */
  replayReply(r) { return { id: r.ids[0], ids: r.ids, group: r.group, replaced: r.replaced || [], firstUs: r.session.firstUs, clockUs: r.session.clockUs, fromUs: r.session.fromUs, toUs: r.session.toUs, speed: r.session.speed, missing: r.session.missing(), coverage: r.session.coverage }; }
  /** Reopen a saved replay at its exact saved position (legacy clock-only entries: at their clock time). */
  async reopenReplay(saved) {
    // An on-disk checkpoint of exactly the saved position restores directly; otherwise the saved
    // position is rebuilt by replaying from the start of the range (same result, slower).
    if (this.stopping) throw Error('The desk is stopping'); // before anything is read or removed
    let checkpoint = null, note = null;
    const started = performance.now(), phases = {}; // the reopen's budget counts the checkpoint read too (lastOpen.phases: read … decode, then the open's)
    if (!saved.legacy) { try { checkpoint = await this.readDurableCheckpoint(saved, phases); } catch (e) { note = e.message; } }
    let opened;
    try { opened = await this.openReplay({ source: saved.source, keys: saved.keys, fromUs: saved.fromUs, toUs: saved.toUs, speed: saved.speed, position: saved.legacy ? undefined : saved, checkpoint, replaces: saved.group, replaced: saved.replaced || [], phases, started }); }
    catch (e) {
      if (!checkpoint) throw e;
      note = 'checkpoint not usable: ' + e.message; checkpoint = null;
      opened = await this.openReplay({ source: saved.source, keys: saved.keys, fromUs: saved.fromUs, toUs: saved.toUs, speed: saved.speed, position: saved, replaces: saved.group, replaced: saved.replaced || [], phases, started });
    }
    await this.removeDurableCheckpoint(saved.group);
    // Saved before recording recovery, over a damaged segment: the saved message count was taken by the older reader.
    const counted = !saved.reader && Object.values(opened.coverage || {}).some(c => c.damaged?.length)
      ? { readerNote: 'saved before recording recovery and the range holds a damaged recording segment: the position was restored by message count, which the recovery may have changed — check the clock' } : {};
    if (!saved.legacy) return { ...opened, ...counted, checkpoint: checkpoint ? 'used' : 'not used' + (note ? ': ' + note : '') };
    const r = await this.controlReplay({ id: opened.id, action: 'seek', value: saved.clockUs });
    return { ...opened, clockUs: r.clockUs, approximate: 'saved before exact positions were kept: reopened at its clock time', ...(r.saveError ? { saveError: r.saveError } : {}) };
  }
  dropReplayMarkets(r) { for (const id of r.ids) if (this.markets.get(id)?.replayClock) this.markets.delete(id); }
  /**
   * (Re)create the session and markets for a replay group, from the start of its range or, when
   * `from` is given, from a checkpoint ({ position, states, identity, fresh? }; fresh: states nothing else holds, used as
   * they are — decoded keyframes). The markets replace any previous ones under the same ids.
   */
  async buildReplay(r, speed, from = null, { warm = true } = {}) {
    const session = await this.openReplaySession(r, speed, from);
    const markets = r.opts.keys.map((key, i) => {
      if (from) return from.fresh ? Market.adopt(from.states[i]) : Market.restore(from.states[i]);
      const market = new Market(key, { depth: true, mbo: true, includeConditionTrades: this.settings.includeConditionTrades, heatHalfWindow: this.settings.heatHalfWindow, signals: r.opts.signals || signalOptions(null) });
      market.source = r.opts.source; seedInstrument(market, this.recordedReference(r.opts.source, key));
      return market;
    });
    // Markets at the range start warm their books up from the latest images before it (book-warmup.mjs; warm: false only for a
    // replay a parallel seek replaces at once — its workers warm their own markets).
    if (!from && warm) {
      try { r.warmup = await this.warmReplayBooks(r, session, markets); } catch (e) { session.close(); throw e; }
    }
    this.installReplay(r, session, markets, !from);
  }
  /** What a replay's new market starts from (seedInstrument): only for a recording of the source it was kept from. */
  recordedReference(source, key) { return source === 'schwab' ? this.settings.futureReferences?.[key] ?? null : null; }
  /**
   * The book warm-up of a replay's fresh markets (book-warmup.mjs; docs/LIVE_PROTOCOL.md#replay-book-warmup): the instruments at
   * once (their reads overlap on the threadpool), each in pieces between event-loop turns. The reads join the session's read
   * identity. Returns { ms, keys: { KEY: { mbo, mbp, lines, ms } } } (status replays[].warmup).
   */
  async warmReplayBooks(r, session, markets) {
    const t0 = performance.now(), root = join(this.runtime, 'live-store');
    // A book without an image in the 24 h before the range start may be carried over from the day keyframes (the chain:
    // book-warmup.mjs), with persisted keyframes on: the day sets' contexts with this replay's settings.
    const chain = this.keyframesOn() ? { settings: this.settings, signals: r.opts.signals || signalOptions(null), verify: id => this.verifyIdentity(r.opts.source, id) } : null;
    const found = await Promise.all(r.opts.keys.map((key, i) => warmUpBooks(markets[i], { root, source: r.opts.source, key, fromUs: r.opts.fromUs, trace: session.trace, chain })));
    return { ms: Math.round(performance.now() - t0), keys: Object.fromEntries(r.opts.keys.map((k, i) => [k, warmupStatus(found[i])])) };
  }
  /**
   * Where each instrument's books came from at the range start (the book warm-ups noted in the session's read identity,
   * book-warmup.mjs): { KEY: { mbo, mbp, anchor, note } } — mbo/mbp 'image' | 'gap' | 'chain' | null; note: why a book the
   * recording has could not be warmed up (shown in the Replay panel).
   */
  replayBooks(r) {
    const out = {};
    for (const d of r.session?.trace?.notes?.() || []) if (d.kind === 'warmup' && d.fromUs === r.opts.fromUs && r.opts.keys.includes(d.key)) out[d.key] = { mbo: d.mbo ?? null, mbp: d.mbp ?? null, anchor: d.anchor ?? null, note: d.note ?? null };
    return out;
  }
  /** Verified-read cache entries of one instrument's recording (a worker's book warm-up checks a day keyframe's identity with them). */
  verifiedFor(source, key) {
    const part = sep + source + sep + key.replace(/[^A-Za-z0-9._-]/g, '_') + sep, out = [];
    for (const e of this.identityCache || []) if (e[0].includes(part)) out.push(e);
    return out;
  }
  /** A new session for the replay, opened at its range start or at `from.position` (readers resume after the messages applied). */
  async openReplaySession(r, speed, from = null) {
    // The readers' trace starts from what the resumed checkpoint's state was built from (its identity).
    const session = new ReplaySession({ root: join(this.runtime, 'live-store'), source: r.opts.source, keys: r.opts.keys, fromUs: r.opts.fromUs, toUs: r.opts.toUs, speed, trace: new ReadTrace(from?.identity || null) });
    if (from) await session.openAt(from.position); else await session.open();
    return session;
  }
  /**
   * openReplaySession as every caller gets it (installed per desk in the constructor; perf/reopen-desk2): the instruments'
   * coverage walks start at once, beside the readers' opens, instead of one instrument after another after them
   * (recorder.mjs prefetchCoverage: the same results), and what the open waited on is kept as r.readersOpen for the budgets
   * (open-watch.mjs). Outside the fingerprinted method (REPLAY_ENGINE_METHODS): it changes no replay state.
   */
  async openReplaySessionWatched(r, speed, from = null) {
    const watch = watchOpen(this), ahead = prefetchCoverage(join(this.runtime, 'live-store'), r.opts.source, r.opts.keys, r.opts.fromUs, r.opts.toUs);
    try { return await DeskService.prototype.openReplaySession.call(this, r, speed, from); }
    finally { ahead.release(); r.readersOpen = watch.stop(); }
  }
  /** Make `markets` (one per key) the replay's markets, driven by `session`. fresh: new markets at the range start. */
  installReplay(r, session, list, fresh) {
    const markets = new Map();
    for (const [i, key] of r.opts.keys.entries()) {
      const market = list[i];
      this.wireReplayMarket(r, session, market, i, fresh); delete market.swapping;
      markets.set(key, market);
    }
    session.onLine((key, line, fast, receiveUs) => { const market = markets.get(key); market.replayTime(receiveUs); return this.replayLine(market)(line); });
    // A market samples heat from its first line of the range on (fix/replay-mbo-warmup): its books are warmed up before the range
    // start (book-warmup.mjs), so a grid time before its own first line — the replay's first message is another instrument's
    // (the session seed) — would otherwise sample a column that depends on which instruments were opened together.
    const order = r.opts.keys.map(key => markets.get(key));
    session.onGrid(ms => { for (let i = 0; i < order.length; i++) { const market = order[i]; market.replayTime(ms * 1000); if (session.consumed[i] > 0) market.sampleHeat(ms); } });
    session.onCheckpoint(CHECKPOINT_BASE_US, position => this.takeCheckpoint(r, session, position));
    r.session = session; r.markets = markets;
    r.checkpoints ??= []; r.checkpointBytes ??= 0; r.checkpointEvery ??= CHECKPOINT_BASE_US;
  }
  /** Market i of replay r as the desk holds it: its id, source and replay clock (session's), installed under its id. */
  wireReplayMarket(r, session, market, i, fresh) {
    const id = r.ids[i];
    Object.assign(market, { id, source: r.opts.source, replayClock: () => session.clockUs / 1000, replayPosition: () => ({ lines: session.lines, clockUs: session.clockUs }), correctionSupport: 'replay of ' + r.opts.source + ': ' + (CORRECTION_SUPPORT[r.opts.source] || 'not supplied'), sideBasis: sideBasisOf(r.opts.source) });
    if (fresh) market.sessionStart = session.firstUs; // a restored market keeps its own (it may have rolled to a later session)
    market.useReplayTime(); // order-flow signals on recorded receive time, not the wall clock (SignalEngine.replayTime)
    this.markets.set(id, market);
  }
  /** Hub memory now (process.memoryUsage(); replaceable in tests). */
  memoryNow() { return this.memorySource ? this.memorySource() : process.memoryUsage(); }
  /**
   * The checkpoint cap for this take: the configured cap, but under heap pressure (heap above HEAP_PRESSURE of the 2 GB hub
   * budget, docs/DEFINITIONS.md#budgets) half of what this replay's checkpoints hold now, so their spacing doubles and the
   * memory is given back; and at most the heap below CHECKPOINT_ROOM of the budget that the rest of the hub leaves. Counted
   * on the replay (status: checkpoints.memoryThinned).
   */
  checkpointCapNow(r) {
    let cap = this.checkpointCap();
    const heap = this.memoryNow().heapUsed;
    if (heap > HEAP_PRESSURE * HEAP_BUDGET_BYTES && r.checkpoints.length >= 2) { r.memoryThinned = (r.memoryThinned || 0) + 1; cap = Math.min(cap, Math.floor(r.checkpointBytes / 2)); }
    // And never more than the room below CHECKPOINT_ROOM of the budget that everything else leaves (fix/full-day-replay).
    const room = Math.max(0, Math.floor(CHECKPOINT_ROOM * HEAP_BUDGET_BYTES - (heap - r.checkpointBytes)));
    if (room < cap) { if (r.checkpointBytes > room) r.memoryThinned = (r.memoryThinned || 0) + 1; cap = room; }
    return cap;
  }
  /** Keep a timed open/seek against its budget on the replay; a miss is logged (docs/DEFINITIONS.md#budgets). */
  recordBudget(r, action, j) {
    if (action === 'open') r.lastOpen = j; else r.lastSeek = j;
    if (j.over) { r.budgetMisses = (r.budgetMisses || 0) + 1; console.log(missLine(r.group, action, j)); }
  }
  /** Replay checkpoint memory cap (bytes): settings.replayCheckpointMB, default 512 MB. */
  checkpointCap() { return this.checkpointCapBytes ?? Math.max(0, Number(this.settings.replayCheckpointMB ?? 512)) * 1024 * 1024; }
  /**
   * Keep a checkpoint of every market in the replay at `position` (taken every
   * checkpointEvery of replay time). Memory stays under the cap: when it is exceeded, the
   * spacing doubles and the checkpoints between the new spacing are dropped.
   */
  takeCheckpoint(r, session, position) {
    if (session !== r.session || position.atUs % r.checkpointEvery !== 0 || r.checkpoints.some(c => c.position.atUs === position.atUs)) return;
    // One market copied per event-loop turn (twelve full-day markets in one piece stalled the hub over a second); the
    // session waits for the copies before it applies anything more (ReplaySession.checkpointsDone).
    const identity = session.trace.snapshot(), markets = r.opts.keys.map(k => r.markets.get(k));
    return (async () => {
      const copies = [];
      for (const [i, m] of markets.entries()) { if (i) await fairTurn(); copies.push(m.checkpoint()); }
      if (session !== r.session) return;
      this.keepCheckpoint(r, { position, states: copies.map(c => c.value), identity, bytes: copies.reduce((a, c) => a + c.bytes, 0) });
    })();
  }
  keepCheckpoint(r, cp) {
    r.checkpoints.push(cp); r.checkpoints.sort((a, b) => a.position.atUs - b.position.atUs); r.checkpointBytes += cp.bytes;
    const cap = this.checkpointCapNow(r);
    while (r.checkpointBytes > cap && r.checkpoints.length) {
      r.checkpointEvery *= 2;
      r.checkpoints = r.checkpoints.filter(c => c.position.atUs % r.checkpointEvery === 0);
      r.checkpointBytes = r.checkpoints.reduce((a, c) => a + c.bytes, 0);
      if (r.checkpointEvery > 30 * 86400e6) { r.checkpoints = []; r.checkpointBytes = 0; }
    }
  }
  // ---- durable replay checkpoints (restart without replaying from the range start) ---------------
  checkpointPath(group) { return join(this.runtime, 'desk', 'replay-checkpoints', group + '.ckpt'); }
  /**
   * Stop every replay at a message boundary, save the list, and write an on-disk checkpoint of
   * each replay's exact position (desk shutdown). Each replay's capture takes its own turn in that replay's
   * control queue, after the control already running (queued controls that had not started are refused once
   * the desk is stopping), and holds the queue through the interrupt, the wait for an earlier checkpoint write
   * and the capture. A replay closed by a control that ran first is skipped. One replay's failure never stops
   * the others: every failure is logged, kept on its replay (durableError) and reported together by the
   * rejection, after everything that could be saved was saved.
   */
  async persistReplays() {
    const captured = new Map(), failures = [];
    for (const r of [...this.replays.values()]) {
      const turn = r.lock.then(async () => {
        await r.session.interrupt(); clearTimeout(r.durableTimer); await r.durableWrite;
        // The live markets themselves, not copies (twelve full-day copies in one piece stalled the hub): from here nothing
        // changes them — every replay is interrupted and the desk refuses controls — and the write encodes them in parts.
        return this.replays.get(r.group) === r ? this.captureCheckpoint(r, { live: true }) : null;
      });
      r.lock = turn.catch(() => {});
      try { const cp = await turn; if (cp) captured.set(r, cp); }
      catch (e) { r.durableError = 'checkpoint not captured: ' + e.message; failures.push(r.group + ' ' + r.durableError); }
    }
    await this.saveReplays().catch(e => failures.push('replay sessions not saved: ' + e.message));
    let written = 0;
    for (const [r, cp] of captured) await this.writeDurableCheckpoint(r, cp).then(() => { r.durableError = null; written++; }, e => { r.durableError = e.message; failures.push(r.group + ' ' + e.message); });
    for (const f of failures) console.error('[desk] ' + f);
    if (failures.length) throw Error(failures.join('; '));
    return { open: captured.size, checkpointsWritten: written };
  }
  /** After a pause, write the on-disk checkpoint shortly (at most one write per replay at a time). */
  scheduleDurableCheckpoint(r, delayMs = this.durableDelayMs ?? 2000) {
    clearTimeout(r.durableTimer); r.durableCaptured = false;
    if (this.stopping) return; // shutdown captures and writes every replay itself
    r.durableTimer = setTimeout(() => {
      r.durableCaptured = true;
      if (this.stopping) return;
      // The capture takes its turn in the replay's control queue (Play, Step, Seek, Close wait for it) and is
      // synchronous: position, state copies and read identity of one message boundary. Only the file write
      // runs afterwards, on that immutable capture (GPT FIX5 review: Play during the old writer's hashing
      // put later trades into a checkpoint labelled with the earlier position). Playing: nothing to save now.
      // The markets are encoded one per event-loop turn while this turn holds the queue (perf/replay-seek-budgets: twelve
      // full-day copies in one piece stalled the hub); nothing can advance the replay meanwhile (not playing, queue held).
      let captured = null;
      const capture = r.lock.then(async () => { if (!this.stopping && r.session.state !== 'playing' && this.replays.get(r.group) === r) { const end = this.stallWatch.begin(r.group + ' checkpoint capture'); try { captured = await this.captureEncoded(r); } finally { end(); } } });
      r.lock = capture.catch(() => {});
      r.durableWrite = capture.then(() => captured && this.writeDurableCheckpoint(r, captured))
        .then(() => { r.durableError = null; }, e => { r.durableError = e.message; });
    }, delayMs);
  }
  /**
   * Capture a replay's position, market state and read identity together, synchronously (one message boundary;
   * the session must not be playing). The state copies are independent of the live markets.
   */
  captureCheckpoint(r, { live = false } = {}) {
    const s = r.session;
    if (s.state === 'playing') throw Error('cannot capture a playing replay');
    const position = { atUs: s.clockUs, clockUs: s.clockUs, firstUs: s.firstUs, lines: s.lines, consumed: [...s.consumed], lastByKey: [...s.lastByKey], lastUs: s.lastUs, nextGridUs: s.nextGridUs };
    // live (desk shutdown only): the markets themselves, for a caller that knows nothing changes them before they are written.
    return { position, speed: s.speed, states: r.opts.keys.map(k => live ? r.markets.get(k) : r.markets.get(k).checkpoint().value), identity: s.trace.snapshot() };
  }
  /**
   * captureCheckpoint's capture with each market's state encoded (Market.encode) instead of copied, one market per event-loop
   * turn. The caller holds the replay's control queue and the session is not playing, so nothing changes between turns.
   */
  async captureEncoded(r) {
    const s = r.session;
    if (s.state === 'playing') throw Error('cannot capture a playing replay');
    const position = this.currentPosition(s), identity = s.trace.snapshot(), raws = [];
    for (const k of r.opts.keys) raws.push(await stepped(r.markets.get(k).encodeSteps())); // a part per turn
    return { position, speed: s.speed, raws, identity };
  }
  /**
   * Write a captured position and market state to disk:
   * { version, group, source, keys, fromUs, toUs, speed, position, identity, states }. `identity` is what the state was
   * built from — the readers' trace (see ReadTrace): segment listings as seen and, per segment, the bytes consumed with
   * their SHA-256. The checkpoint is used again only while verifyReadIdentity finds exactly those bytes; a recording
   * changed at any time after it was read (before or after this write) is refused and rebuilt by replay.
   */
  async writeDurableCheckpoint(r, captured = this.captureCheckpoint(r)) {
    const end = this.stallWatch.begin(r.group + ' checkpoint write');
    try { return await this.writeDurableCheckpointFile(r, captured); } finally { end(); }
  }
  /**
   * The write itself, on an immutable capture. The event loop gets a turn between its steps (each state's portable
   * form, the serialization) and the compression runs off the main thread: a full-day state is about a second of work
   * that must not block the hub's 1 s bridge heartbeat in one piece (docs/LIVE_PROTOCOL.md#bridge-supervision).
   */
  async writeDurableCheckpointFile(r, captured) {
    // Format 3 (perf/replay-seek-budgets): each market's state is encodeState bytes (packed heat columns, print fields and
    // orders) compressed on its own (zstd where available), kept as a Buffer in the gzip-framed object (level 0: the
    // states are compressed already), so a reopen decodes one market per turn. Each state is encoded in its own turn;
    // compression runs off the main thread.
    const { position, speed, identity } = captured, bodies = [];
    for (let i = 0; i < r.opts.keys.length; i++) {
      await yieldTurn();
      bodies.push(await compressBody(captured.raws ? captured.raws[i] : await stepped(captured.states[i].encodeSteps())));
    }
    await yieldTurn();
    const raw = serialize({ version: DURABLE_CHECKPOINT_VERSION, reader: RECOVERY_VERSION, calendar: replayCalendar(r), group: r.group, source: r.opts.source, keys: r.opts.keys, fromUs: r.opts.fromUs, toUs: r.opts.toUs, speed, position, identity,
      codecs: bodies.map(b => b.codec), states: bodies.map(b => b.body) });
    const body = await gzipAsync(raw, { level: 0, chunkSize: BIG_CHUNK });
    const path = this.checkpointPath(r.group), temp = path + '.' + randomUUID() + '.tmp';
    try { await mkdir(join(this.runtime, 'desk', 'replay-checkpoints'), { recursive: true }); await this.writeCheckpointFile(temp, body); await rename(temp, path); }
    catch (e) { await unlink(temp).catch(() => {}); throw Error('Replay checkpoint could not be written (' + (e.code || e.message) + ')'); }
    // The same states are this range's keyframes at this exact position (a later replay of the range seeking here, or past
    // here, resumes from them instead of replaying): written from the same compressed bytes.
    await this.writePositionKeyframes(r, position, identity, bodies).catch(() => {});
    // The segments this position is inside get their seek index now (in the background), so the reopen that reads this
    // checkpoint — typically the first thing after the next desk start — resumes each instrument's reader at a restart
    // point instead of decompressing its whole hour up to the position (perf/reopen-desk: 81 s of the desk's 95 s reopen).
    this.scheduleSegmentIndex(r, { position, identity });
    return { bytes: body.length };
  }
  /**
   * Keyframes of an exact replay position ({ codec, body } per instrument, compressed encodeState bytes), unless they exist
   * already or the position's per-instrument receive times are not known (resumed from an older checkpoint).
   */
  async writePositionKeyframes(r, position, identity, bodies) {
    if (!this.keyframesOn() || this.stopping || !Array.isArray(position.lastByKey) || position.lastByKey.some(x => x === undefined)) return 0;
    const store = join(this.runtime, 'live-store'); let written = 0;
    for (const [i, key] of r.opts.keys.entries()) {
      const n = await writeKeyframe(store, this.keyframeContextFor(r, key), { atUs: position.clockUs, firstUs: position.firstUs, consumed: position.consumed[i], lastUs: position.lastByKey[i], nextGridUs: position.nextGridUs, identity: identityFor(identity, key), body: bodies[i] });
      if (n) written++;
    }
    (r.ownKeyframes ??= new Set()).add(position.clockUs);
    return written;
  }
  /** The on-disk checkpoint for a saved entry, only if it matches the entry exactly and the recording it depends on is unchanged. */
  async readDurableCheckpoint(saved, phases = {}) {
    let mark = performance.now(); const lap = name => { const now = performance.now(); phases[name] = (phases[name] || 0) + Math.round(now - mark); mark = now; };
    let raw;
    try { raw = await readWhole(this.checkpointPath(saved.group)); } catch (e) { if (e.code === 'ENOENT') throw Error('no checkpoint on disk'); throw Error('checkpoint unreadable (' + (e.code || e.message) + ')'); }
    lap('read');
    let cp; try { const plain = await gunzipAsync(raw, { chunkSize: BIG_CHUNK }); await yieldTurn(); cp = deserialize(plain); } catch { throw Error('checkpoint damaged'); } // decompressed off the main thread
    lap('unpack');
    const p = cp?.position;
    // Version 1 states hold replay signal groups stamped with the wall clock (before Oct 16): rebuilt by replay instead.
    if (cp?.version === 1) throw Error('checkpoint written before replay signals followed recorded time (older format): rebuilt by replay');
    const states = cp?.states;
    const same = (cp?.version === DURABLE_CHECKPOINT_VERSION || cp?.version === 2) && cp.group === saved.group && cp.source === saved.source && JSON.stringify(cp.keys) === JSON.stringify(saved.keys) && cp.fromUs === saved.fromUs && cp.toUs === saved.toUs
      && p && p.lines === saved.lines && p.clockUs === saved.clockUs && p.lastUs === saved.lastUs && p.nextGridUs === saved.nextGridUs && Array.isArray(states) && states.length === saved.keys.length;
    if (!same) throw Error('checkpoint is for a different position');
    // The session rules the state was built with (exchange calendar on the server, server-residuals batch).
    const cal = calendarIdentity(cp.fromUs / 1000, cp.toUs / 1000, calendarGroupsFor(cp.keys)); // as replayCalendar wrote it
    if (!cp.calendar) throw Error('checkpoint written before the server used the exchange calendar: rebuilt by replay');
    if (cp.calendar.version !== cal.version || cp.calendar.sha256 !== cal.sha256) throw Error('exchange calendar changed since the checkpoint was written (v' + (cp.calendar.version ?? 'none') + ' → v' + (cal.version ?? 'none') + (cp.calendar.sha256 !== cal.sha256 ? ', table text differs' : '') + '): rebuilt by replay');
    if ((cp.calendar.live ?? null) !== (cal.live ?? null)) throw Error('live market hours for the range changed since the checkpoint was written: rebuilt by replay');
    // Format 3: the states decompress (threadpool, all at once) while the recording's identity is verified; decoded only
    // when it is (one part per event-loop turn, each as soon as it is decompressed).
    const plains = cp.version === 3 ? cp.states.map((b, i) => decompressBody(cp.codecs[i], b)) : [];
    for (const x of plains) x.catch(() => {}); // awaited below, or abandoned when the checkpoint is refused
    const change = await this.verifyIdentity(cp.source, cp.identity); if (change) throw Error(change);
    if (cp.reader !== RECOVERY_VERSION && await this.readsDamagedSegment(cp.source, cp.identity)) throw Error('checkpoint counted a damaged recording segment with the older reader (before recording recovery): rebuilt by replay');
    lap('verify');
    if (cp.version === 2) return { position: p, states: cp.states.map(fromPortable), identity: cp.identity, fresh: true };
    const out = [];
    try { for (let i = 0; i < plains.length; i++) { out.push(await stepped(decodeSteps(await plains[i]))); cp.states[i] = null; plains[i] = null; } } // a part per turn
    catch (e) { throw Error('checkpoint damaged' + (/zstd not available/.test(e?.message) ? ' (written with zstd, which this Node cannot read)' : '')); }
    lap('decode');
    return { position: p, states: out, identity: cp.identity, fresh: true };
  }
  writeCheckpointFile(path, body) { return writeFile(path, body); } // (separate so tests can hold or fail the write)
  /**
   * Keep the recording prefixes in `identity` (a replay's read trace) as verified in identityCache, the cache verifyReadIdentity
   * takes (perf/seek-under-load). Their bytes were hashed as they were read, or checked against the file, during this replay's
   * life: a later check of a keyframe or checkpoint built from them (a seek back after a full-day seek re-hashed ≈ 0.85 GB on
   * the threadpool) need not read and hash them again. Kept only for files that cannot have changed since this replay opened:
   * modified more than 2 s before it, in an hour that had ended more than 5 minutes before it (the recorder writes a new part
   * rather than reopen a segment). The entry holds the file's size and modification time now; any later change misses it.
   */
  async rememberReads(r, identity) {
    const store = join(this.runtime, 'live-store'), cache = (this.identityCache ??= new Map()), opened = r.openedWallMs;
    if (!identity?.segments?.length || !Number.isFinite(opened)) return 0;
    if (cache.size > 100_000) cache.clear(); // bounded (entries are per file and prefix length)
    const todo = identity.segments.filter(x => x.bytes > 0 && typeof x.sha256 === 'string' && x.hourUs + 3600e6 + 300e6 < opened * 1000);
    let n = 0;
    for (let i = 0; i < todo.length; i += 32) await Promise.all(todo.slice(i, i + 32).map(async x => {
      const file = join(store, new Date(x.hourUs / 1000).toISOString().slice(0, 10), r.opts.source, x.key.replace(/[^A-Za-z0-9._-]/g, '_'), x.name);
      const st = await stat(file).catch(() => null);
      if (!st || st.size < x.bytes || !(st.mtimeMs < opened - 2000)) return;
      cache.set(file + '|' + x.bytes, { size: st.size, mtimeMs: st.mtimeMs, sha256: x.sha256 }); n++;
    }));
    if (n) this.verifiedReadsChanged();
    return n;
  }
  /**
   * verifyReadIdentity against this desk's recording with the identity cache (the prefixes it hashed are kept in the cache
   * and saved with it). Null when the recording still holds the bytes, else why not.
   */
  async verifyIdentity(source, identity) {
    if (this.verifiedReadsLoaded) await this.verifiedReadsLoaded;
    const cache = (this.identityCache ??= new Map()), before = cache.size;
    const change = await verifyReadIdentity(join(this.runtime, 'live-store'), source, identity, cache);
    if (cache.size !== before) this.verifiedReadsChanged();
    // A book warm-up that found no day keyframe to carry its books over: still none there (else rebuilt by replay, with the chain).
    return change || await verifyWarmups(join(this.runtime, 'live-store'), source, identity);
  }
  verifiedReadsPath() { return join(this.runtime, 'desk', 'verified-reads.json'); }
  /** Merge the saved verified-read cache (verified-reads.mjs) into identityCache; entries this run has already are kept. */
  async loadVerifiedReads() {
    const entries = await loadVerifiedReads(this.verifiedReadsPath(), join(this.runtime, 'live-store')).catch(() => []);
    const cache = (this.identityCache ??= new Map());
    for (const [k, v] of entries) if (!cache.has(k)) cache.set(k, v);
    return entries.length;
  }
  /** The cache gained entries: saved a few seconds later (one write for a burst), and at stop. Only on a started desk. */
  verifiedReadsChanged() {
    if (!this.verifiedReadsOn) return;
    this.verifiedReadsDirty = true;
    if (this.verifiedReadsTimer || this.stopping) return;
    this.verifiedReadsTimer = setTimeout(() => { this.verifiedReadsTimer = null; void this.saveVerifiedReads().catch(e => console.error('[desk] verified reads not saved: ' + e.message)); }, this.verifiedReadsDelayMs ?? 5000);
    this.verifiedReadsTimer.unref?.();
  }
  /** Write the verified-read cache when it changed since the last write (writes one at a time). */
  saveVerifiedReads() {
    clearTimeout(this.verifiedReadsTimer); this.verifiedReadsTimer = null;
    if (!this.verifiedReadsOn || !this.verifiedReadsDirty) return this.verifiedReadsWrite || Promise.resolve();
    this.verifiedReadsDirty = false;
    const run = (this.verifiedReadsWrite || Promise.resolve()).catch(() => {}).then(() => saveVerifiedReads(this.verifiedReadsPath(), join(this.runtime, 'live-store'), this.identityCache ??= new Map()))
      .catch(e => { this.verifiedReadsDirty = true; throw e; });
    this.verifiedReadsWrite = run.then(() => {}, () => {});
    return run;
  }
  /**
   * Did a state built from this read identity read a segment that is not intact? Such a segment's records are counted by
   * the recovery rules (recovery.mjs), so a position counted by an older reader may name a different message.
   */
  async readsDamagedSegment(source, identity) {
    const store = join(this.runtime, 'live-store');
    for (const x of identity?.segments || []) {
      const file = join(store, new Date(x.hourUs / 1000).toISOString().slice(0, 10), source, x.key.replace(/[^A-Za-z0-9._-]/g, '_'), x.name);
      const idx = await hourIndex(file).catch(() => null);
      if (idx?.damaged) return true;
    }
    return false;
  }
  async removeDurableCheckpoint(group) { await unlink(this.checkpointPath(group)).catch(() => {}); }
  replayFor(id) { return this.replays.get(String(id).split('|')[0]) || null; }
  /**
   * Recorded line handler for a replay market. Used for the initial open and for the fresh
   * markets a backward seek builds, so reference data (REF) and price increments (INC) are
   * applied identically in both cases.
   */
  replayLine(market) {
    const resnapshot = m => this.resnapshot(m);
    return line => applyReplayLine(market, line, resnapshot); // replay-apply.mjs (also used by replay worker threads)
  }
  /**
   * Replay controls. Controls for one replay run one at a time; a seek or close first cancels a
   * seek still running (so a long seek can be superseded at once), and a seek that was
   * superseded before it started is skipped.
   */
  controlReplay({ id, action, value }) {
    if (this.stopping) return Promise.reject(Error('The desk is stopping')); // before a seek or close cancels anything
    const r = this.replayFor(id); if (!r) return Promise.reject(Error('Unknown replay'));
    if (!['play', 'pause', 'speed', 'step', 'seek', 'close'].includes(action)) return Promise.reject(Error('Unknown replay action'));
    // Values are checked before anything changes (a refused request never cancels a running seek).
    try {
      if (action === 'speed') value = checkSpeed(value);
      else if (action === 'step') value = checkStep(value);
      else if (action === 'seek') { value = typeof value === 'string' && value.trim() !== '' ? Number(value) : value; if (typeof value !== 'number' || !Number.isFinite(value)) throw Error('Seek needs a time in µs'); }
    } catch (e) { return Promise.reject(e); }
    const ticket = ++r.tickets;
    if (action === 'seek' || action === 'step') this.dayKeyframes?.foreground('replay ' + action); // a running day-keyframe build ends (its memory goes back) and waits
    if (action === 'seek' || action === 'close') { r.latestSeek = ticket; r.session.cancel(); }
    // A seek or step is waited for (its reply, then the windows' redraw): background pieces rest while it runs (turns.mjs).
    const control = () => this.runReplayControl(r, ticket, action, value);
    const run = r.lock.then(() => this.stallWatch.track(r.group + ' ' + action, action === 'seek' || action === 'step' ? () => inForeground(control) : control));
    r.lock = run.catch(() => {});
    return run;
  }
  async runReplayControl(r, ticket, action, value) {
    // Queued before the desk began stopping, but not started: refused at its turn (shutdown captures what ran before).
    if (this.stopping) throw Error('The desk is stopping: ' + action + ' not run');
    // Replay alerts: data a seek or step applies never fires (AlertEngine replayGate): busy while it runs, a new epoch before and after.
    if (action === 'seek' || action === 'step') { r.alertBusy = true; r.alertEpoch = (r.alertEpoch || 0) + 1; }
    try { return await this.runReplayAction(r, ticket, action, value); }
    finally { if (action === 'seek' || action === 'step') { r.alertBusy = false; r.alertEpoch = (r.alertEpoch || 0) + 1; } }
  }
  async runReplayAction(r, ticket, action, value) {
    let s = r.session;
    if (action === 'play') s.play();
    else if (action === 'pause') { s.pause(); await s.queue; this.scheduleDurableCheckpoint(r); } // let a play tick in progress finish, so the saved position is exact
    else if (action === 'speed') s.setSpeed(value);
    else if (action === 'step') await s.step(value);
    else if (action === 'seek') {
      if (r.latestSeek !== ticket) return { state: s.state, clockUs: s.clockUs, superseded: true };
      const started = performance.now();
      const target = Math.max(r.opts.fromUs, Math.min(r.opts.toUs, value));
      await s.interrupt();
      // Backward: resume from the nearest checkpoint at or before the target (else the range start), then
      // fast-forward. Forward: when a checkpoint lies between the position and the target, resume from the
      // last such one instead of applying every message in between (Oct 12: 12 markets, 16:22:37 → 16:58:00.6
      // applied 10.8 M messages although 16:50 was kept). A checkpoint is the state the replay had at that
      // exact position, so the result is the same; the backward path relies on the same property.
      const before = target < s.clockUs;
      let cp = before ? ([...r.checkpoints].reverse().find(c => c.position.atUs <= target) || null)
        : ([...r.checkpoints].reverse().find(c => c.position.atUs <= target && c.position.atUs - s.clockUs >= FORWARD_JUMP_US) || null);
      // A kept checkpoint is used only while the recording still holds the bytes its state was built from; when
      // it does not, every kept checkpoint is dropped (they share the recording) and the replay is rebuilt.
      let refused = null;
      if (cp && (refused = await this.verifyIdentity(r.opts.source, cp.identity))) { r.checkpoints = []; r.checkpointBytes = 0; cp = null; }
      if (r.latestSeek !== ticket) return { state: s.state, clockUs: s.clockUs, superseded: true };
      // A persisted keyframe of an earlier replay of this range (keyframes.mjs), when it is closer to the target than any
      // kept checkpoint (forward: also at least FORWARD_JUMP_US ahead of the position).
      let fromKeyframe = false, kf = null;
      const phase = { find: 0, load: 0, build: 0, forward: 0 }; let mark = performance.now(); // where a seek's time went (status replays[].lastRebuild.ms)
      const lap = name => { const now = performance.now(); phase[name] += Math.round(now - mark); mark = now; };
      if (this.keyframesOn()) {
        const floor = cp ? cp.position.atUs : -Infinity;
        kf = await this.findKeyframe(r, target, { afterUs: before ? floor : Math.max(floor, s.clockUs + FORWARD_JUMP_US - 1), seedUs: s.firstUs, load: false }).catch(() => null);
        if (r.latestSeek !== ticket) return { state: s.state, clockUs: s.clockUs, superseded: true };
        if (kf) fromKeyframe = true;
      }
      lap('find');
      // A refused checkpoint means the recording changed after this replay read it: the open session's own state
      // came from the earlier bytes too, so it is rebuilt from the range start (in either direction).
      const rebuild = before || Boolean(cp) || Boolean(kf) || Boolean(refused);
      // A long way to the target runs per instrument in worker threads (replay-worker.mjs; same states): from the keyframe,
      // the kept checkpoint, the range start (a rebuild without either) or the current position.
      const start = kf ? { kind: 'keyframe', kf, position: kf.position } : cp ? { kind: 'states', position: cp.position, states: cp.states, identity: cp.identity }
        : rebuild ? { kind: 'fresh', position: null } : { kind: 'states', position: this.currentPosition(s), states: r.opts.keys.map(k => r.markets.get(k)), identity: s.trace.snapshot() };
      let parallel = null;
      if (this.parallelSeekOn(r, start) && await this.estimateLines(r, start.position ? start.position.clockUs : r.opts.fromUs, target) >= this.parallelMinLines()) {
        await this.sizeSeekWorkers(r, target);
        parallel = await this.parallelSeek(r, target, start, () => r.latestSeek !== ticket || this.stopping || this.replays.get(r.group) !== r);
        if (parallel?.phases) parallel.phases.readers = r.readersOpen; // (the open at the target after the workers: open-watch.mjs)
        if (parallel === 'cancelled') return { state: s.state, clockUs: s.clockUs, superseded: true };
        if (parallel) s = r.session;
      }
      if (!parallel) {
        let opened = null;
        if (kf) {
          // The keyframe's states are read and decoded while the new session's readers open at its position (both from
          // its header): the two waits overlap.
          const t0 = performance.now(), session = this.openReplaySession(r, s.speed, kf); session.catch(() => {});
          session.then(() => { phase.readersOpen = Math.round(performance.now() - t0); phase.readers = r.readersOpen; }, () => {}); // (within load: the readers' open, overlapping the states)
          const states = await this.loadKeyframeStates(join(this.runtime, 'live-store'), kf.ctxs, kf.atUs);
          phase.states = Math.round(performance.now() - t0);
          if (states) { cp = { ...kf, states }; opened = await session.catch(() => null); if (!opened) cp = null; }
          else (await session.catch(() => null))?.close();
          if (!cp) { kf = null; fromKeyframe = false; }
        }
        lap('load');
        if (r.latestSeek !== ticket) { opened?.close(); return { state: s.state, clockUs: s.clockUs, superseded: true }; }
        if (opened) { s.close(); this.installReplay(r, opened, cp.states.map(x => Market.adopt(x)), false); s = r.session; }
        else if (before || cp || refused) {
          const speed = s.speed; s.close();
          await this.buildReplay(r, speed, cp); s = r.session; phase.readers = r.readersOpen;
        }
        lap('build');
      }
      const result = await s.seekForward(target);
      lap('forward');
      if (before || cp || kf || refused || parallel) {
        const from = kf || cp;
        r.lastRebuild = { fromCheckpointUs: from ? from.position.atUs : null, targetUs: target, direction: before ? 'backward' : 'forward', ...(fromKeyframe ? { from: 'keyframe' } : {}), ...(refused ? { refused } : {}), ...(parallel ? { parallel } : {}), ms: phase };
      }
      for (const mid of r.ids) this.resnapshot(this.markets.get(mid));
      if (result === 'cancelled') return { state: s.state, clockUs: s.clockUs, cancelled: true };
      void this.rememberReads(r, s.trace.snapshot()).catch(() => {}); // a later seek back here need not hash these bytes again
      // A keyframe this replay wrote itself (its own earlier pass) serves a seek in a range it already replayed: that row's budget.
      const own = fromKeyframe && r.ownKeyframes?.has(kf.atUs);
      // A precomputed day keyframe serves a cold seek of a day (budget: cold first seek), not a "keyframe seek" of a range replayed before.
      this.recordBudget(r, 'seek', judge(fromKeyframe && kf.day && !own ? 'day-keyframe' : seekKind({ fromKeyframe: fromKeyframe && !own, fromCheckpoint: (Boolean(cp) && !fromKeyframe) || own, backward: before }), performance.now() - started));
    } else if (action === 'close') {
      const saveError = await this.forgetReplay(r.group);
      return { state: 'stopped', clockUs: s.clockUs, ...(saveError ? { saveError } : {}) };
    }
    if (action === 'step') for (const mid of r.ids) this.resnapshot(this.markets.get(mid));
    if (action === 'pause' || action === 'step' || action === 'seek') this.scheduleKeyframes(r); // write-behind: never during a seek or play
    // Play changes the position continuously; it is saved when paused, stepped, sought or at shutdown.
    const saveError = action === 'play' ? null : await this.saveReplays().then(() => null, e => e.message);
    return { state: s.state, clockUs: s.clockUs, ...(saveError ? { saveError } : {}) };
  }
  // ---- persisted keyframes (item 4; keyframes.mjs, seek-index.mjs) ---------------------------------------------------
  keyframesOn() { return this.settings.replayKeyframes !== false && Boolean(derivedRoot(join(this.runtime, 'live-store'))); }
  /** D3: everything derived (keyframes, seek indexes) stays within 15% of the recorder's size cap; raw recordings are never touched. */
  derivedBudgetBytes() { return 0.15 * (Number(this.settings.recorder?.maxGB) || 50) * 1024 ** 3; }
  /** The keyframe context of one instrument as this desk would build its replay market now. */
  keyframeContextFor(r, key) {
    return keyframeContext({ source: r.opts.source, key, fromUs: r.opts.fromUs, gridUs: GRID_MS * 1000, includeConditionTrades: this.settings.includeConditionTrades !== false, heatHalfWindow: this.settings.heatHalfWindow || 400, signals: r.opts.signals || signalOptions(null), calendar: replayCalendar(r) });
  }
  /** First recorded message of a replay range over all its instruments (the session seed a fresh replay would have). */
  async rangeFirstUs({ source, keys, fromUs, toUs }) {
    // The instruments at once (perf/seek-under-load: one after another, each hour's listing and index a step that waited an
    // event-loop iteration behind live work). The same minimum.
    const store = join(this.runtime, 'live-store');
    const firsts = (await Promise.all(keys.map(key => rangeCoverage(store, source, key, fromUs, toUs)))).map(c => c.firstUs).filter(x => x != null);
    return firsts.length ? Math.min(...firsts) : null;
  }
  /**
   * The newest time in (afterUs, targetUs] at which every instrument of the replay has a persisted keyframe of this
   * replay's context and seed, whose recording bytes are unchanged, assembled into one checkpoint ({ position, states,
   * identity }) as buildReplay takes it. Keyframes that fail verification are deleted. Null when none fits.
   */
  async findKeyframe(r, targetUs, { afterUs = -Infinity, maxLines = Infinity, seedUs = null, load = true } = {}) {
    const store = join(this.runtime, 'live-store'), ctxs = r.opts.keys.map(k => this.keyframeContextFor(r, k));
    const lists = await Promise.all(ctxs.map(c => keyframeTimes(store, c)));
    const times = lists[0].filter(t => t > afterUs && t <= targetUs && lists.every(l => l.includes(t))).reverse();
    // A precomputed day set (day-keyframes.mjs) is built with its instrument's own first message as the session seed; its
    // manifest lists the other seeds proven to give the same state (seedServes). Read once per lookup.
    const manifests = times.length ? await Promise.all(ctxs.map(c => readDayManifest(store, c))) : [];
    for (const atUs of times.slice(0, 4)) {
      // Headers first (keyframe format 2): position and identity are checked before any state is decoded.
      const parts = await Promise.all(ctxs.map(c => readKeyframeHeader(store, c, atUs)));
      if (parts.some(p => !p)) continue;
      if (seedUs != null && parts.some((p, i) => !seedServes(manifests[i], p.position.firstUs, seedUs))) continue; // another session seed, not proven the same: not this replay's state
      const lines = parts.reduce((a, p) => a + p.position.consumed, 0);
      if (lines > maxLines) continue;
      const identity = joinIdentities(parts.map(p => p.identity));
      if (await this.verifyIdentity(r.opts.source, identity)) { await Promise.all(ctxs.map(c => removeKeyframe(store, c, atUs))); continue; }
      const last = parts.map(p => p.position.lastUs).filter(x => x != null);
      // The replay's own seed (a day set's part may carry its instrument's seed, proven equivalent above).
      const position = { atUs, clockUs: atUs, firstUs: seedUs ?? parts[0].position.firstUs, lines, consumed: parts.map(p => p.position.consumed), lastByKey: parts.map(p => p.position.lastUs),
        lastUs: last.length ? Math.max(...last) : 0, nextGridUs: parts[0].position.nextGridUs };
      // day: some instrument's part is a precomputed day keyframe — a cold seek served from it is judged as a cold seek.
      const day = parts.some((p, i) => isDayKeyframe(manifests[i], atUs, p.position.firstUs));
      const kf = { atUs, ctxs, position, identity, fresh: true, day };
      if (!load) return kf; // a parallel seek's workers decode the states themselves; a seek on the desk thread loads them with loadKeyframeStates
      const states = await this.loadKeyframeStates(store, ctxs, atUs);
      if (states) return { ...kf, states };
    }
    return null;
  }
  /** The decoded states of one keyframe time (one instrument per event-loop turn), or null when one cannot be read. */
  async loadKeyframeStates(store, ctxs, atUs) {
    // Files read and decompressed for all instruments at once (threadpool); decoded one part per event-loop turn.
    // Decoding starts with the first instrument as soon as it is read, while the others are still being read.
    // Decoded in the order the reads finish (perf/start-and-live-budgets): the first instrument is often the largest file,
    // and waiting for it first left the event loop idle while the smaller ones were ready. The same states, in key order.
    const reads = ctxs.map(c => readKeyframeRaw(store, c, atUs)), states = new Array(reads.length);
    const pending = new Map(reads.map((read, i) => [i, read.then(kf => ({ i, kf }))]));
    while (pending.size) {
      const { i, kf } = await Promise.race(pending.values()); pending.delete(i);
      if (!kf) { await Promise.all(reads); return null; }
      try { states[i] = await stepped(decodeSteps(kf.raw)); } catch { await Promise.all(reads); return null; }
      kf.raw = null;
    }
    return states;
  }
  /** The session's exact position now (it must not be advancing): as captureCheckpoint records it. */
  currentPosition(s) { return { atUs: s.clockUs, clockUs: s.clockUs, firstUs: s.firstUs, lines: s.lines, consumed: [...s.consumed], lastByKey: [...s.lastByKey], lastUs: s.lastUs, nextGridUs: s.nextGridUs }; }
  /**
   * Parallel seeks (replay-worker.mjs): on unless settings.replayWorkers is false or TRADEDESK_REPLAY_WORKERS=0. Not for a range
   * whose session rules depend on live market hours (the workers have the checked-in calendar only), nor from a position
   * whose per-instrument receive times are not known (resumed from an older checkpoint).
   */
  parallelSeekOn(r, start) {
    if (this.settings.replayWorkers === false || process.env.TRADEDESK_REPLAY_WORKERS === '0' || replayCalendar(r).live != null) return false;
    return !(start.kind === 'states' && start.position.lastByKey.some(x => x === undefined));
  }
  /**
   * Worker threads of the next parallel seek (parallelSeek reads this.replayWorkers): a fixed number when one was set (tests,
   * benches), else what sizeSeekWorkers chose for this seek's memory, else workerCount.
   */
  get replayWorkers() { return this.fixedReplayWorkers ?? this.sizedReplayWorkers; }
  set replayWorkers(n) { this.fixedReplayWorkers = n; }
  /**
   * Size the next parallel seek's worker pool by memory (replay-budgets.mjs seekWorkersFor: the hub's RSS ≤ 3 GB with six
   * workers each holding a full-day state was 3.3–3.5 GB on the desk, fix/full-day-replay): the instruments' lines from the
   * range start to where the seek is going decide their workers' size. Same results with any number of workers.
   */
  async sizeSeekWorkers(r, targetUs = null) {
    this.sizedReplayWorkers = undefined;
    if (this.fixedReplayWorkers != null) return this.fixedReplayWorkers;
    const to = targetUs ?? r.opts.toUs;
    const est = await this.estimateLines(r, r.opts.fromUs, to, true).catch(() => null);
    const max = workerCount(r.opts.keys.length);
    this.sizedReplayWorkers = est ? seekWorkersFor({ linesByKey: est.byKey, rssNow: this.memoryNow().rss, max }) : max;
    r.seekWorkers = { chosen: this.sizedReplayWorkers, max, rssMB: Math.round(this.memoryNow().rss / 2 ** 20) };
    return this.sizedReplayWorkers;
  }
  /** Estimated lines to apply below which a seek stays on the desk thread (worker start-up and the state transfer cost about that much). */
  parallelMinLines() { return this.parallelMinLinesOverride ?? 750_000; }
  /**
   * Estimated recorded lines of the replay's instruments in (fromUs, toUs] from the segments' hour indexes (a segment partly
   * inside counts in proportion to its time span). perInstrument: also returns each instrument's estimate ({ total, byKey }).
   */
  async estimateLines(r, fromUs, toUs, perInstrument = false) {
    // Every instrument's hours at once (perf/seek-under-load): one listing and index read after another took ~600 event-loop
    // iterations for a full day of twelve instruments, each a full iteration's wait while live work runs. Same sums.
    const store = join(this.runtime, 'live-store'), hours = [];
    for (let h = Math.floor(Math.max(fromUs, r.opts.fromUs) / 3600e6) * 3600e6; h <= Math.min(toUs, r.opts.toUs); h += 3600e6) hours.push(h);
    const hourLines = async (key, h) => {
      const iso = new Date(h / 1000).toISOString(), parts = [];
      const segs = await hourSegments(store, iso.slice(0, 10), r.opts.source, key, Number(iso.slice(11, 13))).catch(() => []);
      for (const idx of await Promise.all(segs.map(seg => hourIndex(seg.file, { write: false }).catch(() => null)))) {
        if (!idx?.lines) continue;
        const a = idx.firstUs ?? h, b = idx.lastUs ?? h + 3600e6, lo = Math.max(a, fromUs), hi = Math.min(b, toUs);
        if (hi < lo) continue;
        parts.push(b > a ? idx.lines * Math.min(1, (hi - lo) / (b - a)) : idx.lines);
      }
      return parts;
    };
    // Added up in the order the sequential loop added them (hour, then segment): the same rounding.
    const byKey = await Promise.all(r.opts.keys.map(async key => { let n = 0; for (const parts of await Promise.all(hours.map(h => hourLines(key, h)))) for (const x of parts) n += x; return Math.round(n); }));
    const total = byKey.reduce((a, b) => a + b, 0);
    return perInstrument ? { total, byKey } : total;
  }
  /**
   * Seek the replay to `target` with its instruments replayed in worker threads from `start` ({ kind: 'fresh' | 'keyframe' (kf,
   * found by headers) | 'states' (position, states, identity) }), writing the replay's keyframes on the way (at the
   * WORKER_KEYFRAMES times, those not on disk yet). The current session and markets stay as they are until every
   * instrument is done; then a new session opens at the target position and the decoded markets replace the old ones.
   * Returns a summary, 'cancelled' (superseded, closed or desk stopping: nothing changed), or null when it could not run
   * (the reason is logged) — the caller then seeks on the desk thread.
   */
  async parallelSeek(r, target, start, cancelled) {
    const s = r.session, store = join(this.runtime, 'live-store'), t0 = performance.now(), keys = r.opts.keys, gridUs = GRID_MS * 1000;
    const kfOn = this.keyframesOn(), est = await this.estimateLines(r, start.position ? start.position.clockUs : r.opts.fromUs, target, true);
    let swapping = false; // markets being replaced: the seek can no longer fall back (catch below)
    const gridCost = Math.max(0, (target - (start.position ? start.position.clockUs : s.firstUs)) / gridUs) * 40; // heat sampling ≈ 40 lines' work per grid time and market
    const jobs = [];
    try {
      for (const [i, key] of keys.entries()) {
        let st;
        if (start.kind === 'fresh') st = { kind: 'fresh', nextGridUs: Math.ceil(s.firstUs / gridUs) * gridUs };
        else if (start.kind === 'keyframe') st = { kind: 'keyframe', store, ctx: start.kf.ctxs[i], atUs: start.kf.atUs };
        else { // encoded one market per turn (a live market is read in that one step; the session is not advancing)
          st = { kind: 'state', raw: await stepped(start.states[i].encodeSteps()), consumed: start.position.consumed[i], lastUs: start.position.lastByKey[i], nextGridUs: start.position.nextGridUs, identity: identityFor(start.identity, key) };
          if (cancelled()) return 'cancelled';
        }
        const ctx = kfOn ? this.keyframeContextFor(r, key) : null;
        jobs.push({ root: store, source: r.opts.source, key, id: r.ids[i], fromUs: r.opts.fromUs, toUs: r.opts.toUs, gridUs, firstUs: s.firstUs, targetUs: target, checkpointUs: CHECKPOINT_BASE_US,
          options: { includeConditionTrades: this.settings.includeConditionTrades, heatHalfWindow: this.settings.heatHalfWindow, signals: r.opts.signals || signalOptions(null) },
          reference: this.recordedReference(r.opts.source, key),
          correctionSupport: 'replay of ' + r.opts.source + ': ' + (CORRECTION_SUPPORT[r.opts.source] || 'not supplied'), sideBasis: sideBasisOf(r.opts.source),
          start: st, keyframes: kfOn ? { store, ctx, ...WORKER_KEYFRAMES, existing: await keyframeTimes(store, ctx) } : null, cost: est.byKey[i] + gridCost,
          chain: kfOn && start.kind === 'fresh' ? { verified: this.verifiedFor(r.opts.source, key) } : null }); // a fresh start's book warm-up may carry a chain (book-warmup.mjs)
      }
      const results = new Array(keys.length), tWorkers = performance.now();
      await parallelReplay(jobs, { workers: this.replayWorkers ?? workerCount(keys.length), cancelled, onResult: x => { results[keys.indexOf(x.key)] = x; } });
      if (cancelled()) return 'cancelled';
      const tOpen = performance.now();
      const last = results.map(x => x.lastUs).filter(x => x != null);
      const position = { atUs: target, clockUs: target, firstUs: s.firstUs, lines: results.reduce((a, x) => a + x.consumed, 0), consumed: results.map(x => x.consumed), lastByKey: results.map(x => x.lastUs),
        lastUs: last.length ? Math.max(...last) : 0, nextGridUs: results[0].nextGridUs };
      const identity = joinIdentities(results.map(x => x.identity));
      if (start.kind === 'fresh') r.warmup = { ms: Math.max(0, ...results.map(x => x.warmup?.ms || 0)), keys: Object.fromEntries(results.map(x => [x.key, warmupStatus(x.warmup)])), workers: true }; // the workers' book warm-ups
      const session = await this.openReplaySession(r, s.speed, { position, identity });
      if (cancelled()) { session.close(); return 'cancelled'; }
      const tDecode = performance.now();
      // The new markets, one decoded per event-loop turn, each replacing its old market at once (fix/full-day-replay: with
      // all decoded before any was replaced the hub held two full-day sets of twelve markets, ≈ 0.6 GB more on a full MBO
      // day). Window flushes skip the replay's markets until every one is in place (Market.swapping), and from the first
      // replacement the seek completes (a newer seek, a close or the desk stop waits the second it takes).
      if (start.kind === 'states') start.states = null; // (the old markets, when they were the start: encoded already)
      for (const id of r.ids) { const m = this.markets.get(id); if (m) m.swapping = true; }
      s.close();
      const markets = [];
      swapping = true;
      for (const [i, x] of results.entries()) {
        const m = Market.adopt(await stepped(decodeSteps(x.raw))); x.raw = null;
        m.swapping = true; this.wireReplayMarket(r, session, m, i, false); r.markets?.set(keys[i], m);
        markets.push(m);
      }
      this.installReplay(r, session, markets, false);
      const written = results.reduce((a, x) => a + x.keyframes.written, 0);
      r.ownKeyframes ??= new Set();
      if (kfOn) for (let g = Math.ceil(((start.position ? start.position.clockUs : r.opts.fromUs) + 1) / CHECKPOINT_BASE_US) * CHECKPOINT_BASE_US; g <= target; g += CHECKPOINT_BASE_US) if (keyframeDue(g, target, WORKER_KEYFRAMES)) r.ownKeyframes.add(g);
      const ms = x => Math.round(x);
      return { workers: Math.min(jobs.length, this.replayWorkers ?? workerCount(keys.length)), lines: results.reduce((a, x) => a + x.applied, 0), keyframesWritten: written, ms: ms(performance.now() - t0),
        phases: { prepare: ms(tWorkers - t0), workers: ms(tOpen - tWorkers), open: ms(tDecode - tOpen), install: ms(performance.now() - tDecode) }, instruments: results.map(x => [x.key, x.ms, x.applied, x.keyframes.written]) };
    } catch (e) {
      if (swapping) { for (const id of r.ids) { const m = this.markets.get(id); if (m) delete m.swapping; } throw e; } // part of the markets replaced: nothing to fall back to (a decode of bytes a worker just wrote failed)
      if (cancelled()) return 'cancelled';
      console.error('[desk] ' + r.group + ' parallel seek not used (' + String(e?.message || e).split('\n')[0] + '): replayed on the desk thread');
      return null;
    }
  }
  /** Start writing this replay's kept checkpoints as keyframes (after a pause, step or seek; one writer per replay). */
  scheduleKeyframes(r) {
    if (this.stopping || !this.keyframesOn()) return;
    if (r.keyframeBusy) { r.keyframeAgain = true; return; }
    r.keyframeBusy = true;
    r.keyframeWrite = this.stallWatch.track(r.group + ' keyframe write', () => this.persistKeyframes(r)).then(x => { r.keyframeResult = x; }, e => { r.keyframeError = e.message; })
      .finally(() => { r.keyframeBusy = false; if (r.keyframeAgain) { r.keyframeAgain = false; this.scheduleKeyframes(r); } });
  }
  /**
   * Write each kept checkpoint not written yet, one instrument at a time (the desk keeps serving in between), then index
   * the recorded segment each instrument was in the middle of, and keep the derived files within budget. Kept checkpoints
   * are immutable copies, so this needs no turn in the replay's control queue. Stops when the desk is stopping.
   */
  async persistKeyframes(r) {
    const store = join(this.runtime, 'live-store'); let written = 0, bytes = 0, indexed = 0, prevLines = null;
    for (const cp of [...(r.checkpoints || [])]) {
      // No message since the previous kept checkpoint (an unrecorded stretch): the earlier keyframe serves the same.
      const same = cp.position.lines === prevLines; prevLines = cp.position.lines;
      if (same && !cp.persisted) cp.persisted = 'unchanged';
      if (cp.persisted) continue;
      if (this.stopping || this.replays.get(r.group) !== r) break;
      const p = cp.position;
      if (!Array.isArray(p.lastByKey) || p.lastByKey.some(x => x === undefined)) { cp.persisted = 'unknown-position'; continue; } // resumed from an older checkpoint
      for (const [i, key] of r.opts.keys.entries()) {
        if (this.stopping) break;
        const state = cp.states[i], ctx = keyframeContext({ source: r.opts.source, key, fromUs: r.opts.fromUs, gridUs: GRID_MS * 1000, ...marketSettings(state), calendar: replayCalendar(r) });
        if (await keyframeExists(store, ctx, p.atUs)) continue; // written already (by this replay's workers, or an earlier replay of the range)
        const n = await writeKeyframe(store, ctx, { atUs: p.atUs, firstUs: p.firstUs, consumed: p.consumed[i], lastUs: p.lastByKey[i], nextGridUs: p.nextGridUs, identity: identityFor(cp.identity, key), raw: await stepped(state.encodeSteps()) });
        if (n) { written++; bytes += n; }
        await new Promise(res => setImmediate(res));
      }
      if (this.stopping) break;
      cp.persisted = true; (r.ownKeyframes ??= new Set()).add(p.atUs);
      indexed += await this.indexSegmentsFor(r, cp).catch(() => 0);
    }
    const budget = written ? await enforceDerivedBudget(store, this.derivedBudgetBytes()).catch(() => null) : null;
    // The segments the replay's position is inside get their seek index too (perf/reopen-desk): a parallel seek's workers
    // write its keyframes (hourly ones at hour starts, the dense ones in the target's hour) and keep no checkpoints here, so
    // nothing indexed the target's segments, and every later keyframe seek or reopen there decompressed each instrument's
    // hour up to the position (the desk's keyframe seek right after a start: 24.3 s against 0.9 s later on).
    const s = r.session;
    if (s && !this.stopping && this.replays.get(r.group) === r) this.scheduleSegmentIndex(r, { position: this.currentPosition(s), identity: s.trace.snapshot() });
    return { written, bytes, indexed, budget };
  }
  /** indexSegmentsFor in the background, one position after another (a durable checkpoint's, a write-behind's). */
  scheduleSegmentIndex(r, cp) {
    if (this.stopping || !this.keyframesOn()) return;
    this.segmentIndexPending = (this.segmentIndexPending || 0) + 1;
    // Only the replay's range is kept for the queued build, not the replay (fix/full-day-replay: a closed replay's twelve
    // full-day markets stayed in memory until its seek indexes were written, seconds to a minute on a full MBO day).
    const range = { opts: r.opts };
    const run = (this.segmentIndexing || Promise.resolve()).then(() => (this.stopping ? 0 : this.indexSegmentsFor(range, cp))).catch(() => 0)
      .finally(() => { this.segmentIndexPending--; });
    this.segmentIndexing = run;
    return run;
  }
  /** Seek-index builds queued or running (diagnostics: open-watch.mjs). */
  get segmentIndexBusy() { return (this.segmentIndexPending || 0) > 0; }
  /**
   * Seek-index the recorded segment each instrument's keyframe position falls inside (a resume skips into it): found by
   * counting the segments' lines (the readers read ahead, so how far a segment was read says nothing). Closed segments of
   * whole hours of the range only (the hour is over, or a later part exists); one already indexed is left alone. A segment
   * of a partial hour at the range's edge counts the lines it has inside the range (what the readers take from it; the
   * acceptance harness's ranges start a few µs after midnight, so before perf/reopen-desk no later segment was indexed).
   */
  async indexSegmentsFor(r, cp) {
    const store = join(this.runtime, 'live-store'); let n = 0, next = 0;
    // Instruments a few at a time (each build is mostly zlib on the threadpool: one after another, twelve took 40 s here).
    const keys = [...r.opts.keys.entries()];
    const lane = async () => { while (next < keys.length) { const [i, key] = keys[next++]; n += await this.indexSegmentOf(r, cp, i, key, store); } };
    await Promise.all(Array.from({ length: Math.min(SEGMENT_INDEX_LANES, keys.length) }, lane));
    return n;
  }
  /** indexSegmentsFor for instrument i: 1 when its position's segment got an index now, else 0. */
  async indexSegmentOf(r, cp, i, key, store) {
    let n = 0;
    let left = cp.position.consumed[i];
    const listings = identityFor(cp.identity, key).listings.slice().sort((a, b) => a.hourUs - b.hourUs);
    for (const l of listings) {
      if (this.stopping || left < 0) break;
      const whole = l.hourUs >= r.opts.fromUs && l.hourUs + 3600e6 - 1 <= r.opts.toUs;
      const day = new Date(l.hourUs / 1000).toISOString().slice(0, 10), dir = join(store, day, r.opts.source, key.replace(/[^A-Za-z0-9._-]/g, '_'));
      for (const [k, name] of l.names.entries()) {
        const file = join(dir, name), idx = await hourIndex(file, { write: false }).catch(() => null);
        if (!idx) { left = -1; break; }
        const lines = whole ? idx.lines : await linesInRange(file, idx, r.opts.fromUs, r.opts.toUs).catch(() => null);
        if (lines == null) { left = -1; break; }
        if (lines <= left) { left -= lines; continue; }
        if (!whole) { left = -1; break; } // a position inside a partial hour is read line by line (readRangeBatches), never through an index
        left = -1; // the position is inside this segment
        const closed = Date.now() * 1000 > l.hourUs + 3600e6 + 300e6 || k < l.names.length - 1;
        // A damaged segment (read piece by piece) gets a piece index (seek-index.mjs, F15.06 hub2); an intact one a seek index.
        const pieces = Boolean(idx.damaged);
        if (!closed || (!pieces && idx.unparsable) || (pieces && idx.recovery !== RECOVERY_VERSION)) break;
        if (await (pieces ? readPieceIndex : readSeekIndex)(store, day, r.opts.source, key, name, file, idx.lines)) break;
        // A segment that could not be indexed is not tried again while it is unchanged (one attempt per desk run).
        const failKey = file + '|' + idx.size + '|' + idx.mtimeMs; this.seekIndexFailures ??= new Map();
        if (this.seekIndexFailures.has(failKey)) break;
        const w = pieces ? await writePieceIndex(store, day, r.opts.source, key, name, file, idx.lines) : await writeSeekIndex(store, day, r.opts.source, key, name, file);
        if (w.written) n++; else this.seekIndexFailures.set(failKey, w.reason);
        break;
      }
    }
    return n;
  }
  /** Close a replay and remove it from the saved list. Returns the save error message, if saving failed. */
  async forgetReplay(group) {
    // Tracked until all of its work is done (shutdown waits for it: drainReplayCloses). A checkpoint that could not
    // be removed is reported like a saved list that could not be updated (both would bring the replay back).
    const run = (async () => {
      const r = this.replays.get(group);
      if (r) {
        // A pause whose checkpoint capture has not run yet: its exact position is still written as this range's keyframes
        // (a later replay of the range seeking there resumes from them), from the markets as they are (the close holds the queue).
        const pending = Boolean(r.durableTimer) && !r.durableCaptured && r.session.state !== 'playing';
        clearTimeout(r.durableTimer);
        if (pending && this.keyframesOn() && !this.stopping) {
          try { const c = await this.captureEncoded(r), bodies = []; for (const raw of c.raws) bodies.push(await compressBody(raw)); await this.writePositionKeyframes(r, c.position, c.identity, bodies); } catch { /* a cache: the close goes on */ }
        }
        r.session.close(); this.replays.delete(group); this.dropReplayMarkets(r); await r.durableWrite;
      }
      const checkpointError = await unlink(this.checkpointPath(group)).then(() => null, e => e.code === 'ENOENT' ? null : 'replay ' + group + ' checkpoint not removed (' + (e.code || e.message) + ')');
      const listError = await this.updateReplays(saved => saved.filter(x => x.group !== group)).then(() => null, e => 'replay ' + group + ' saved entry not removed: ' + e.message);
      return [checkpointError, listError].filter(Boolean).join('; ') || null;
    })();
    this.closingReplays.add(run);
    try { return await run; } finally { this.closingReplays.delete(run); }
  }
  /** Saved replay sessions (open ones and ones left open when the desk stopped), for reopening. */
  replaysPath() { return join(this.runtime, 'desk', 'replays.json'); }
  /**
   * Saved replay sessions. No file yet = none saved. A file that cannot be read or is not a
   * valid saved-replay list is reported (and left exactly as it is): nothing is written over it.
   */
  // The saved-replay list (runtime/desk/replays.json, at most 50 small entries: a few KB) is read and written with the
  // synchronous file calls (perf/start-and-live-budgets, F15.06): every replay seek, step, pause and open saves it before it
  // replies, and as ~9 dependent asynchronous steps (open, stat, read, close, mkdir, open, write, close, rename) each waiting
  // an event-loop iteration it added 0.6 s to a keyframe seek's reply while the loop was busy (container, 60 ms of other work
  // per iteration; the desk's first minutes after a start: 1.6–2.2 s between the seek's end and its reply). A few KB
  // synchronously is well under a millisecond of the event loop.
  async savedReplays() {
    let text;
    try { text = readFileSync(this.replaysPath(), 'utf8'); } catch (e) { if (e.code === 'ENOENT') return []; throw Error('Saved replays could not be read (' + (e.code || e.message) + '); the file was left unchanged: ' + this.replaysPath()); }
    try { return parseSavedReplays(text); } catch (e) { throw Error('Saved replays file is damaged (' + e.message + '); it was left unchanged: ' + this.replaysPath()); }
  }
  /** Saved-replay file updates run one at a time (read-modify-write), each via a unique temp file + rename. */
  updateReplays(change) {
    const run = (this.replayWrites || Promise.resolve()).then(async () => {
      const sessions = change(await this.savedReplays());
      const path = this.replaysPath(), temp = path + '.' + randomUUID() + '.tmp';
      try { mkdirSync(join(this.runtime, 'desk'), { recursive: true }); await this.writeReplaysFile(temp, JSON.stringify({ version: 2, sessions })); renameSync(temp, path); }
      catch (e) { try { unlinkSync(temp); } catch { /* none */ } throw Error('Replay sessions could not be saved (' + (e.code || e.message) + ')'); }
    });
    this.replayWrites = run.catch(() => {});
    return run;
  }
  writeReplaysFile(path, text) { writeFileSync(path, text); return Promise.resolve(); } // (separate so tests can simulate a failing disk)
  saveReplays() {
    return this.updateReplays(saved => {
      const open = [...this.replays.values()].map(r => ({ group: r.group, ...r.session.describe(), ...(r.replaced?.length ? { replaced: r.replaced } : {}), reader: RECOVERY_VERSION, savedAt: Date.now() }));
      return [...open, ...saved.filter(x => !this.replays.has(x.group))].slice(0, 50);
    });
  }

  // ---- memory guard (batch fix/launcher-supervision; docs/DEFINITIONS.md "Resource budgets") -------------------------
  /** Heap after the most recent garbage collection (the hub sets heapAfterGc from HubMetrics); else the heap in use now. */
  heapForAdmission() {
    const now = this.memoryNow().heapUsed, after = this.heapAfterGc?.() ?? null;
    return after == null ? now : Math.min(after, now); // heap in use now is never below the live heap: either figure under the limit admits
  }
  /** Refuse a new replay (open or reopen) while the hub heap is above HEAP_REFUSE_BYTES, so it does not grow past the 2 GB budget. */
  admitReplay() {
    const heap = this.heapForAdmission();
    if (heap <= HEAP_REFUSE_BYTES) return;
    const mb = b => Math.round(b / 1048576).toLocaleString('en-US') + ' MB';
    this.replaysRefused = (this.replaysRefused || 0) + 1;
    const text = 'Not opening a replay: the desk server is using ' + mb(heap) + ' of memory after garbage collection, above the ' + mb(HEAP_REFUSE_BYTES)
      + ' limit for new replays (budget ' + mb(HEAP_BUDGET_BYTES) + '). Close a replay you are not using (paused replays nobody views are released after 10 minutes) and try again.';
    console.warn('[desk] ' + text);
    throw Error(text);
  }
  /** True while any window watches one of the replay's markets or its order feed. */
  replayViewed(r) { return r.ids.some(id => (this.watchers.get(id)?.size || 0) > 0 || (this.orderSubs.get(id)?.size || 0) > 0); }
  /**
   * Release replays idle for REPLAY_IDLE_RELEASE_MS: not playing and viewed by no window. Called every REPLAY_IDLE_CHECK_MS.
   * A released replay leaves the open list but keeps its saved entry at its exact position and an on-disk checkpoint, so
   * Reopen restores it as after a desk restart (reopenSaved / reopenReplay); its in-memory state and kept checkpoints go.
   */
  releaseIdleReplays(now = Date.now()) {
    if (this.stopping) return;
    const idleMs = this.replayIdleMs ?? REPLAY_IDLE_RELEASE_MS;
    for (const r of [...this.replays.values()]) {
      if (r.releasing) continue;
      if (r.session.state === 'playing' || this.replayViewed(r)) { r.idleSince = null; continue; }
      r.idleSince ??= now;
      if (now - r.idleSince >= idleMs) void this.releaseReplay(r);
    }
  }
  /** Release one replay (its turn in the replay's control queue; re-checked there). Resolves true when it was released. */
  async releaseReplay(r) {
    if (r.releasing || this.stopping) return false;
    r.releasing = true;
    const turn = r.lock.then(async () => {
      if (this.stopping || this.replays.get(r.group) !== r || r.session.state === 'playing' || this.replayViewed(r)) return false;
      await r.session.interrupt(); clearTimeout(r.durableTimer); await r.durableWrite; await r.keyframeWrite?.catch(() => {});
      if (this.stopping || r.session.state === 'playing' || this.replayViewed(r)) return false;
      const cp = this.captureCheckpoint(r);
      await this.saveReplays(); // the saved entry at this exact position, while the replay is still open
      await this.writeDurableCheckpoint(r, cp);
      r.session.close(); this.replays.delete(r.group); this.dropReplayMarkets(r);
      r.checkpoints = []; r.checkpointBytes = 0;
      return true;
    });
    r.lock = turn.catch(() => {});
    try {
      const done = await turn;
      if (done) { this.replaysReleased = (this.replaysReleased || 0) + 1; console.log('[desk] ' + r.group + ' released after ' + Math.round((this.replayIdleMs ?? REPLAY_IDLE_RELEASE_MS) / 60e3) + ' min paused with no viewer (saved with its checkpoint; Reopen restores it)'); this.broadcastStatus(); }
      else r.idleSince = null;
      return done;
    } catch (e) {
      r.idleSince = null; r.releaseError = e.message; // kept open; tried again after another idle period
      console.error('[desk] ' + r.group + ' idle release failed (kept open): ' + e.message);
      return false;
    } finally { r.releasing = false; }
  }
}


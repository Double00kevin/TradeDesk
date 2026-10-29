// TradeDesk hub supervisor (batch fix/launcher-supervision, October 22, 2026). TradeDesk.cmd starts this hidden instead of
// the hub; it starts the hub, keeps its evidence and restarts it after an unexpected exit.
//
//   * Evidence: before each hub start, server.log and server.err.log are renamed to <name>.<yyyyMMdd-HHmmss>.log, never truncated; rotated logs and crash reports are kept while they are
//     among the 20 newest AND at most 14 days old (whichever keeps fewer). The Rithmic bridge writes no log file of its
//     own (its status lines go to server.log through the hub). supervisor.err.log (this process's own stderr) is rotated
//     the same way by the launcher before it starts the supervisor; launcher.log is rotated above 5 MB.
//   * Crash capture: the hub runs with Node's diagnostic report on fatal errors and uncaught exceptions
//     (runtime/desk/crash/report.*.json) and an explicit V8 heap limit (--max-old-space-size, HUB_HEAP_MB). After an
//     unexpected exit, launcher.log gets the exit code/signal, the hub's last heap/RSS figures (sent over IPC every 10 s
//     by server/desk/supervised.mjs) and the report file.
//   * Supervision: an exit without a requested stop is restarted after 5 s, 15 s, then 60 s; more than 5 unexpected
//     exits within an hour stop the restarts (said in launcher.log and by TradeDesk.cmd status). A requested stop is any
//     of: the hub's 'stopping' message (launcher shutdown request or a signal), a shutdown result written by this hub
//     (runtime/desk/shutdown-result.json), or the launcher's stop file (runtime/desk/supervisor.stop) written after this
//     hub started. A hub that exits before its very first 'ready' is not restarted (a start failure the launcher shows).
//   * State for the launcher: runtime/desk/supervisor.json (state, hub pid, restarts with their causes).
//   * Heartbeat watchdog (perf/start-and-live-budgets; docs/DEFINITIONS.md#hub-watchdog): every 5 s the supervisor pings the
//     hub over IPC; the hub answers from its event loop. A hub that said it answers pings (its 'ready') and has answered
//     nothing for 60 s — its event loop no longer runs: hung, not busy — is ended (logged with its last figures) and
//     restarted like an unexpected exit (5/15/60 s, at most 5 an hour). A hub that answers late (busy, long stalls) is never
//     ended; nor is a hub that is stopping, before its first 'ready', or whose IPC channel has closed.
//
// The R|Trader Pro plug-in reconnects on every hub start as on a normal start (DeskService.start, autoConnect).
// It never places orders and never reads credentials.
import { spawn as nodeSpawn } from 'node:child_process';
import * as fs from 'node:fs';
import { join, resolve, dirname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { availableParallelism } from 'node:os';
import { recorderFailureLine } from '../../server/desk/recording-errors.mjs';

export const RESTART_DELAYS_MS = [5000, 15000, 60000];
export const RESTARTS_PER_HOUR = 5, HOUR_MS = 3600e3;
/** Heartbeat watchdog: a ping every HEARTBEAT_EVERY_MS; a hub with no answer for HUNG_AFTER_MS is hung (DEFINITIONS #hub-watchdog). */
export const HEARTBEAT_EVERY_MS = 5000, HUNG_AFTER_MS = 60e3;
export const LOG_KEEP_FILES = 20, LOG_KEEP_DAYS = 14;
/**
 * The hub's V8 heap limit (MB). The hub budget is 2 GB post-GC heap and 3 GB RSS (docs/DEFINITIONS.md "Resource budgets");
 * the hub warns above 1.6 GB and refuses new replays above 1.9 GB. 2,560 MB leaves room above the budget for garbage
 * collection and a seek's transient allocations, so a brief overshoot is not a crash, while V8 fails well before the
 * ~4 GB Node 22 picks by itself on a PC with 16 GB or more (assumed for the desk PC). TRADEDESK_HUB_HEAP_MB overrides it.
 */
export const HUB_HEAP_MB = 2560;
/**
 * libuv threadpool threads for the hub (UV_THREADPOOL_SIZE; Node's default is 4 whatever the PC). The pool runs every file
 * read and stat, zlib (de)compression and Web Crypto digest of the hub AND of its replay worker threads (one pool per
 * process): a replay's readers, the recording's compression, a reopen's checkpoint check and its readers' resume all queue
 * there (perf/reopen-desk). One per logical CPU, 4 to 16; an UV_THREADPOOL_SIZE already set is kept.
 */
export const hubThreadpoolSize = (cpus = availableParallelism()) => Math.max(4, Math.min(16, cpus));
export const ROTATED_LOGS = ['server.log', 'server.err.log'];
export const STOP_FILE = 'supervisor.stop', STATE_FILE = 'supervisor.json';

const two = n => String(n).padStart(2, '0');
/** yyyyMMdd-HHmmss in local time (rotated file names). */
export const stamp = ms => { const d = new Date(ms); return d.getFullYear() + two(d.getMonth() + 1) + two(d.getDate()) + '-' + two(d.getHours()) + two(d.getMinutes()) + two(d.getSeconds()); };
/** The launcher's line time (PowerShell Get-Date -Format s: local, no offset). */
export const logTime = ms => { const d = new Date(ms); return d.getFullYear() + '-' + two(d.getMonth() + 1) + '-' + two(d.getDate()) + 'T' + two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); };
const hms = ms => { const d = new Date(ms); return two(d.getHours()) + ':' + two(d.getMinutes()) + ':' + two(d.getSeconds()); };
const mb = b => b == null ? 'n/a' : Math.round(b / 1048576).toLocaleString('en-US') + ' MB';

/** Node options the hub runs with. */
export function hubNodeArgs({ crashDir, heapMb = HUB_HEAP_MB }) {
  return ['--max-old-space-size=' + heapMb, '--report-on-fatalerror', '--report-uncaught-exception', '--report-directory=' + crashDir];
}
/** Exit code in words where it is a known Windows/Node code. */
export function describeExit(code, signal) {
  if (signal) return 'signal ' + signal;
  if (code == null) return 'no exit code';
  const known = { 1: 'uncaught exception, or ended from outside (Task Manager / taskkill /F)', 7: 'exception handler failed', 12: 'invalid debug argument', 134: 'abort (fatal error)', 3221225477: '0xC0000005 access violation', 3221225725: '0xC00000FD stack overflow', 3221226505: '0xC0000409 fast fail (Node abort / fatal error)', 3221225786: '0xC000013A console closed (Ctrl+C / window closed)' };
  return 'exit code ' + code + (known[code] ? ' (' + known[code] + ')' : '');
}
/** Names a rotated copy of `name` takes: server.err.log -> server.err.<stamp>[-n].log. */
const rotatedPattern = name => { const base = name.replace(/\.log$/, ''); return new RegExp('^' + base.replace(/\./g, '\\.') + '\\.(\\d{8}-\\d{6})(?:-(\\d+))?\\.log$'); };
/**
 * Keep the files of `dir` matching `pattern` that are among the `keepFiles` newest AND at most `keepDays` old (by mtime);
 * remove the rest. Returns the removed names.
 */
export function pruneFiles(dir, pattern, { now = Date.now(), keepFiles = LOG_KEEP_FILES, keepDays = LOG_KEEP_DAYS } = {}) {
  let names; try { names = fs.readdirSync(dir); } catch { return []; }
  const files = names.filter(n => pattern.test(n)).map(n => { try { return { n, t: fs.statSync(join(dir, n)).mtimeMs }; } catch { return null; } }).filter(Boolean)
    .sort((a, b) => b.t - a.t || (a.n < b.n ? 1 : -1));
  const removed = [];
  files.forEach((f, i) => { if (i >= keepFiles || now - f.t > keepDays * 86400e3) { try { fs.unlinkSync(join(dir, f.n)); removed.push(f.n); } catch { /* kept: tried again next start */ } } });
  return removed;
}
/** Rename each non-empty log in `names` to its timestamped name (never truncated), then prune the rotated copies. */
export function rotateLogs(dir, names = ROTATED_LOGS, { now = Date.now(), keepFiles, keepDays } = {}) {
  const rotated = [], removed = [];
  for (const name of names) {
    const path = join(dir, name);
    let st = null; try { st = fs.statSync(path); } catch { /* none yet */ }
    if (st && st.size > 0) {
      const base = name.replace(/\.log$/, ''), s = stamp(now);
      let target = base + '.' + s + '.log';
      for (let i = 2; fs.existsSync(join(dir, target)); i++) target = base + '.' + s + '-' + i + '.log';
      try { fs.renameSync(path, join(dir, target)); rotated.push(target); } catch (e) { rotated.push(name + ' NOT rotated (' + (e.code || e.message) + ')'); }
    }
    removed.push(...pruneFiles(dir, rotatedPattern(name), { now, keepFiles, keepDays }));
  }
  return { rotated, removed };
}
/** The newest diagnostic report written by process `pid` at or after `sinceMs` (file name), or null. */
export function findReport(crashDir, pid, sinceMs = 0) {
  let names; try { names = fs.readdirSync(crashDir); } catch { return null; }
  const mine = names.filter(n => /^report\..*\.json$/.test(n) && n.split('.').includes(String(pid)))
    .map(n => { try { return { n, t: fs.statSync(join(crashDir, n)).mtimeMs }; } catch { return null; } }).filter(x => x && x.t >= sinceMs - 2000).sort((a, b) => b.t - a.t);
  return mine[0]?.n ?? null;
}
/** What a diagnostic report says (event, trigger, heap used/limit, RSS); null when it cannot be read. */
export function summarizeReport(path) {
  try {
    const r = JSON.parse(fs.readFileSync(path, 'utf8'));
    return { event: String(r.header?.event ?? '').slice(0, 160), trigger: String(r.header?.trigger ?? ''), heapUsed: r.javascriptHeap?.usedMemory ?? null, heapLimit: r.javascriptHeap?.memoryLimit ?? null, rss: Number(r.resourceUsage?.rss) || null };
  } catch { return null; }
}
/** Delay before the restart that follows the `n`-th unexpected exit within the hour (1-based). */
export const restartDelay = (n, delays = RESTART_DELAYS_MS) => delays[Math.min(Math.max(n, 1), delays.length) - 1];

export class Supervisor {
  /**
   * @param {{ repo: string, deskDir: string, node?: string, hubScript?: string, env?: Record<string,string|undefined>,
   *   heapMb?: number, spawn?: Function, now?: () => number, setTimer?: Function, clearTimer?: Function, log?: (line: string) => void,
   *   delays?: number[], perHour?: number, pollMs?: number }} o
   */
  constructor(o) {
    const env = o.env ?? process.env;
    Object.assign(this, {
      repo: o.repo, deskDir: o.deskDir, node: o.node ?? process.execPath, hubScript: o.hubScript ?? join('server', 'hub.mjs'), env,
      heapMb: o.heapMb ?? (Number(env.TRADEDESK_HUB_HEAP_MB) > 0 ? Math.round(Number(env.TRADEDESK_HUB_HEAP_MB)) : HUB_HEAP_MB),
      spawn: o.spawn ?? nodeSpawn, now: o.now ?? (() => Date.now()), setTimer: o.setTimer ?? setTimeout, clearTimer: o.clearTimer ?? clearTimeout,
      delays: o.delays ?? RESTART_DELAYS_MS, perHour: o.perHour ?? RESTARTS_PER_HOUR, pollMs: o.pollMs ?? 1000,
      heartbeatEveryMs: o.heartbeatEveryMs ?? HEARTBEAT_EVERY_MS, hungAfterMs: o.hungAfterMs ?? HUNG_AFTER_MS,
    });
    this.heartbeat = null;
    this.crashDir = join(this.deskDir, 'crash');
    this.logLine = o.log ?? (line => { try { fs.appendFileSync(join(this.deskDir, 'launcher.log'), logTime(this.now()) + ' ' + line + '\r\n'); } catch { /* best effort */ } });
    this.child = null; this.everReady = false; this.exits = []; this.restarts = []; this.timer = null; this.poll = null; this.pings = 0;
    this.state = 'starting'; this.startedAt = this.now();
    this.done = new Promise(r => { this.finish = outcome => { this.clearTimer(this.timer); clearInterval(this.poll); clearInterval(this.heartbeat); this.heartbeat = null; this.state = outcome; this.writeState(); r(outcome); }; });
  }
  log(line) { this.logLine('[supervisor] ' + line); }
  path(name) { return join(this.deskDir, name); }
  writeState(extra = {}) {
    const s = { version: 1, supervisorPid: process.pid, startedAt: this.startedAt, state: this.state, hubPid: this.child?.pid ?? null, hubStartedAt: this.hubStartedAt ?? null,
      heapMb: this.heapMb, restartsLastHour: this.recentExits().length, perHour: this.perHour, restarts: this.restarts.slice(-20), nextRestartAt: this.nextRestartAt ?? null, ...extra };
    // A newer supervisor owns the state file (TradeDesk.cmd started again while this one was still finishing its stop): its
    // state stands — an older supervisor's last "stopped" must not overwrite it (October 22: status then said "stopped" for a
    // supervised desk).
    try { const cur = JSON.parse(fs.readFileSync(this.path(STATE_FILE), 'utf8')); if (cur && cur.supervisorPid !== process.pid && Number(cur.startedAt) > this.startedAt) return; } catch { /* none or unreadable: write */ }
    try { const p = this.path(STATE_FILE), tmp = p + '.' + process.pid + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(s, null, 2)); fs.renameSync(tmp, p); } catch { /* best effort */ }
  }
  recentExits() { const t = this.now(); this.exits = this.exits.filter(x => t - x < HOUR_MS); return this.exits; }
  /** A stop file written at or after `sinceMs` (the launcher's TradeDesk.cmd stop). */
  stopFileSince(sinceMs) { try { return fs.statSync(this.path(STOP_FILE)).mtimeMs >= sinceMs - 1000; } catch { return false; } }
  shutdownResultOf(pid) { try { return Number(JSON.parse(fs.readFileSync(this.path('shutdown-result.json'), 'utf8')).pid) === pid; } catch { return false; } }
  start() {
    fs.mkdirSync(this.crashDir, { recursive: true });
    try { fs.unlinkSync(this.path(STOP_FILE)); } catch { /* none */ }
    pruneFiles(this.crashDir, /^report\..*\.json$/, { now: this.now() });
    try { if (fs.statSync(this.path('launcher.log')).size > 5 * 1024 * 1024) rotateLogs(this.deskDir, ['launcher.log'], { now: this.now() }); } catch { /* none yet */ }
    for (const n of ['launcher.log', 'supervisor.err.log']) pruneFiles(this.deskDir, rotatedPattern(n), { now: this.now() }); // supervisor.err.log: rotated by the launcher (this process holds it open)
    this.launch(null);
    if (this.heartbeatEveryMs > 0) { this.heartbeat = setInterval(() => this.checkHeartbeat(), this.heartbeatEveryMs); this.heartbeat.unref?.(); }
    return this;
  }
  /**
   * One heartbeat tick: ping the hub, and end a hub that has answered nothing for hungAfterMs (counted from its 'ready' or
   * its last answer). Returns what it did: 'ping', 'hung' or a reason it did not watch.
   */
  checkHeartbeat() {
    const child = this.child, at = this.now();
    if (!child || child.handled) return 'no-hub';
    if (!this.ready || !child.heartbeat) return 'not-watched'; // before 'ready', or a hub that does not answer pings
    if (this.stopping || this.signalled || this.stopFileSince(this.hubStartedAt)) return 'stopping';
    if (child.hung) return 'ending';
    if (typeof child.send !== 'function' || child.connected === false) return 'no-channel';
    const since = child.lastAnswerAt ?? child.readyAt, silent = at - since;
    if (silent >= this.hungAfterMs) {
      child.hung = { silentMs: silent, atMs: at };
      const l = this.last;
      this.log('hub pid ' + child.pid + ' HAS NOT ANSWERED ITS HEARTBEAT for ' + Math.round(silent / 1000) + ' s (since ' + hms(since) + '; ' + (child.lastAnswerAt != null ? 'last answer ' + hms(child.lastAnswerAt) : 'no answer since it was ready')
        + '; last hub figures' + (l ? ' (' + hms(l.atMs) + '): heap ' + mb(l.heapUsed) + ', RSS ' + mb(l.rss) + ', post-GC heap ' + mb(l.postGcHeap) : ': none received') + '): its event loop no longer runs; ending it to restart it');
      try { child.kill('SIGKILL'); } catch (e) { this.log('could not end hub pid ' + child.pid + ' (' + (e.code || e.message) + ')'); }
      return 'hung';
    }
    try { child.send({ t: 'ping', id: ++this.pings, atMs: at }); } catch { /* channel closing: the exit follows */ }
    return 'ping';
  }
  /** Start one hub; `notice` (restart after an unexpected exit) is passed to it as TRADEDESK_RESTART_NOTICE. */
  launch(notice) {
    const { rotated, removed } = rotateLogs(this.deskDir, ROTATED_LOGS, { now: this.now() });
    if (rotated.length || removed.length) this.log('logs kept: ' + (rotated.join(', ') || 'none to rotate') + (removed.length ? '; removed (over 20 files or 14 days): ' + removed.join(', ') : ''));
    const env = { ...this.env };
    if (!(Number(env.UV_THREADPOOL_SIZE) > 0)) env.UV_THREADPOOL_SIZE = String(hubThreadpoolSize());
    if (notice) { env.TRADEDESK_RESTART_NOTICE = JSON.stringify(notice); delete env.TRADEDESK_CRASH_TEST; } else delete env.TRADEDESK_RESTART_NOTICE; // the crash test runs in the first hub only
    let out = null, err = null;
    try { out = fs.openSync(this.path('server.log'), 'a'); err = fs.openSync(this.path('server.err.log'), 'a'); } catch (e) { this.log('cannot open the server logs (' + (e.code || e.message) + ')'); }
    const args = [...hubNodeArgs({ crashDir: this.crashDir, heapMb: this.heapMb }), this.hubScript];
    let child;
    try { child = this.spawn(this.node, args, { cwd: this.repo, env, stdio: ['ignore', out ?? 'ignore', err ?? 'ignore', 'ipc'], windowsHide: true }); }
    finally { for (const fd of [out, err]) if (fd != null) try { fs.closeSync(fd); } catch { /* closed */ } }
    this.child = child; this.hubStartedAt = this.now(); this.ready = false; this.stopping = false; this.last = null; this.nextRestartAt = null;
    child.on('message', m => this.message(child, m));
    child.once('error', e => { child.launchError = e; if (child.pid == null) this.exited(child, null, null); });
    child.once('exit', (code, signal) => this.exited(child, code, signal));
    this.state = 'running';
    if (child.pid != null) try { fs.writeFileSync(this.path('server.pid'), String(child.pid)); } catch { /* best effort */ }
    this.log('hub started (pid ' + child.pid + ', node ' + args.slice(0, -1).join(' ') + ')' + (notice ? ' after an unexpected exit' : ''));
    this.writeState();
  }
  message(child, m) {
    if (child !== this.child || !m || typeof m !== 'object') return;
    if (m.t === 'ready') { this.ready = true; this.everReady = true; child.readyAt = this.now(); child.heartbeat = m.heartbeat === 1; this.writeState(); }
    else if (m.t === 'pong') child.lastAnswerAt = this.now();
    else if (m.t === 'stopping') this.stopping = true;
    else if (m.t === 'recorder-failure') { const line = recorderFailureLine(m.error); if (line) this.log(line); }
    else if (m.t === 'metrics') this.last = { atMs: Number(m.atMs) || this.now(), heapUsed: m.heapUsed ?? null, rss: m.rss ?? null, postGcHeap: m.postGcHeap ?? null, peakRss: m.peakRss ?? null };
  }
  exited(child, code, signal) {
    if (child !== this.child || child.handled) return;
    child.handled = true;
    const pid = child.pid, at = this.now(), up = Math.round((at - this.hubStartedAt) / 1000);
    const requested = this.stopping || this.stopFileSince(this.hubStartedAt) || (pid != null && this.shutdownResultOf(pid)) || this.signalled;
    if (requested) {
      this.log('hub pid ' + pid + ' stopped on request (' + describeExit(code, signal) + '); not restarted');
      try { fs.unlinkSync(this.path(STOP_FILE)); } catch { /* none */ }
      this.child = null; return this.finish('stopped');
    }
    if (!this.everReady) {
      this.log('hub pid ' + pid + ' exited before it was ready on its first start (' + describeExit(code, signal) + (child.launchError ? ', ' + child.launchError.message : '') + '); not restarted: see server.err.log');
      this.child = null; return this.finish('failed-to-start');
    }
    const report = pid != null ? findReport(this.crashDir, pid, this.hubStartedAt) : null;
    const full = report ? join(this.crashDir, report) : null, inRepo = full ? relative(this.repo, full) : null;
    const rel = full ? (inRepo.startsWith('..') ? full : inRepo).split('\\').join('/') : null; // runtime/desk/crash/report.….json
    const sum = report ? summarizeReport(join(this.crashDir, report)) : null, l = this.last;
    const hung = child.hung || null;
    this.log('hub pid ' + pid + (hung ? ' ENDED BY THE SUPERVISOR (no heartbeat answer for ' + Math.round(hung.silentMs / 1000) + ' s)' : ' EXITED UNEXPECTEDLY') + ' at ' + hms(at) + ': ' + describeExit(code, signal) + ' after ' + up + ' s; last hub figures'
      + (l ? ' (' + hms(l.atMs) + '): heap ' + mb(l.heapUsed) + ', RSS ' + mb(l.rss) + ', post-GC heap ' + mb(l.postGcHeap) + (l.peakRss ? ', peak RSS ' + mb(l.peakRss) : '') : ': none received')
      + '; crash report: ' + (rel || 'none written') + (sum ? ' (' + sum.trigger + ': ' + sum.event + '; heap ' + mb(sum.heapUsed) + ' of ' + mb(sum.heapLimit) + ', RSS ' + mb(sum.rss) + ')' : ''));
    this.exits.push(at);
    const n = this.recentExits().length;
    const entry = { exitedAtMs: at, code: code ?? null, signal: signal ?? null, report: rel, uptimeS: up, last: l, crash: sum, ...(hung ? { cause: 'hung', silentMs: hung.silentMs } : {}) };
    this.child = null;
    if (n > this.perHour) {
      this.restarts.push({ ...entry, restarted: false });
      this.log('NOT restarting: ' + n + ' unexpected exits within an hour (at most ' + this.perHour + ' restarts an hour). Start the desk again with TradeDesk.cmd once the cause is known (launcher.log, server.err.*.log, ' + (rel || 'runtime/desk/crash') + ').');
      return this.finish('gave-up');
    }
    const delay = restartDelay(n, this.delays);
    this.nextRestartAt = at + delay; this.state = 'restarting';
    this.restarts.push({ ...entry, restarted: true, delayMs: delay });
    this.log('restarting the hub in ' + delay / 1000 + ' s (restart ' + n + ' of at most ' + this.perHour + ' this hour)');
    this.writeState();
    const notice = { exitedAtMs: at, code: code ?? null, signal: signal ?? null, report: rel, restarts: n, ...(hung ? { cause: 'hung', silentMs: hung.silentMs } : {}) };
    // TradeDesk.cmd stop during the wait cancels the restart.
    this.poll = setInterval(() => { if (this.stopFileSince(at)) { this.log('restart cancelled: TradeDesk.cmd stop'); try { fs.unlinkSync(this.path(STOP_FILE)); } catch { /* gone */ } this.finish('stopped'); } }, this.pollMs);
    this.poll.unref?.();
    this.timer = this.setTimer(() => { clearInterval(this.poll); this.poll = null; if (this.state !== 'restarting') return; if (this.stopFileSince(at)) { this.log('restart cancelled: TradeDesk.cmd stop'); return this.finish('stopped'); } this.launch(notice); }, delay);
  }
  /** The supervisor itself was asked to stop (a signal): the hub is stopped too where that is graceful (not Windows). */
  signal(name) {
    this.signalled = true;
    this.log('supervisor received ' + name + '; no further restarts');
    if (!this.child) return this.finish('stopped');
    if (process.platform !== 'win32') this.child.kill('SIGTERM'); // on Windows a kill is not graceful: the hub keeps running, unsupervised
    else this.finish('stopped');
  }
}

// Run directly (TradeDesk.cmd start): node scripts/desk/supervisor.mjs
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
  const deskDir = process.env.TRADEDESK_SUPERVISOR_DESK_DIR || join(repo, 'runtime', 'desk');
  fs.mkdirSync(deskDir, { recursive: true });
  const s = new Supervisor({ repo, deskDir });
  process.on('uncaughtException', e => { s.log('supervisor error: ' + (e?.stack || e)); process.exitCode = 1; });
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK']) try { process.on(sig, () => s.signal(sig)); } catch { /* not on this platform */ }
  s.log('supervisor started (pid ' + process.pid + '; restarts after 5/15/60 s, at most ' + RESTARTS_PER_HOUR + ' an hour; a hub that answers no heartbeat for ' + HUNG_AFTER_MS / 1000 + ' s is ended and restarted; hub heap limit ' + s.heapMb + ' MB)');
  s.start();
  const outcome = await s.done;
  s.log('supervisor exits (' + outcome + ')');
  process.exit(outcome === 'stopped' ? 0 : 3);
}

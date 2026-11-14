// Supervises the C# Rithmic bridge child process (Windows). The bridge reads the saved
// R|Trader Pro login from Windows Credential Manager itself; this process never sees it.
// Protocol: docs/LIVE_PROTOCOL.md (one JSON array per stdout line; JSON object commands
// on stdin).

import { spawn } from 'node:child_process';
import { readFile, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

export const EXIT = { 0: 'stopped', 2: 'refused', 3: 'credentials-missing', 4: 'deadline', 5: 'login-rejected', 10: 'disconnected' };
const RESTART_DELAYS = [5000, 10000, 30000, 60000];

export class BridgeProcess {
  /**
   * @param {{exe:string, configPath:string, md?:string, ih?:string, launch?:Function, now?:Function}} options
   */
  constructor(options) {
    this.options = { md: '127.0.0.1:3010', ih: '127.0.0.1:3012', launch: spawn, restartDelays: RESTART_DELAYS, ...options };
    this.listeners = new Set(); this.child = null; this.state = 'stopped'; this.reason = 'not-started';
    this.epoch = 0; this.restarts = 0; this.wanted = false; this.badLines = 0; this.lines = 0;
    this.heartbeat = null; this.restartTimer = null; this.lastExit = null;
    this.starting = null; this.startGeneration = 0;
    this.stopping = null; this.startAfterStop = false; // a start asked for while a graceful stop waits for the child
  }
  onLine(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  emit(line) { for (const fn of this.listeners) fn(line); }
  /** Emit the supervisor's own status; `exit` is the bridge process's exit code when this status follows an exit (S field 6). */
  status(state, reason, detail = null, exit = undefined, message = null, code = null) { this.state = state; this.reason = reason; this.emit(exit === undefined ? ['S', state, reason, detail] : ['S', state, reason, detail, message, code, exit]); }
  /** Check that the bridge has been built and its SDK is present. */
  async ready() {
    if (this.options.ready) return this.options.ready();
    try { await stat(this.options.exe); await stat(dirname(this.options.exe) + '/rapiplus.dll'); await stat(dirname(this.options.exe) + '/TradeDesk.RithmicBridge.Worker.dll'); return true; }
    catch { return false; }
  }
  async start() {
    this.wanted = true; clearTimeout(this.restartTimer);
    // A start during a graceful stop runs when that child has exited (it is not dropped).
    if (this.child && this.child === this.stopping) { this.startAfterStop = true; return; }
    if (this.child) return;
    if (this.starting) return this.starting;
    const generation = this.startGeneration;
    const pending = this.startWhenReady(generation).finally(() => {
      if (this.starting === pending) this.starting = null;
    });
    this.starting = pending;
    return pending;
  }
  /** One launch per generation; stop invalidates work waiting on readiness or configuration IO. */
  async startWhenReady(generation) {
    const current = () => this.wanted && generation === this.startGeneration;
    if (process.platform !== 'win32' && !this.options.allowNonWindows) { this.status('unavailable', 'windows-required'); return; }
    const ready = await this.ready();
    if (!current()) return;
    if (!ready) { this.status('unavailable', 'bridge-not-built'); return; }
    let config;
    try { config = await readFile(this.options.configPath, 'utf8'); } catch { if (current()) this.status('unavailable', 'connection-config-missing'); return; }
    if (!current() || this.child) return;
    this.epoch++;
    this.status('connecting', 'launching', null);
    if (!current()) return;
    const child = this.options.launch(this.options.exe, ['--stdio'], { cwd: dirname(this.options.exe), stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.child = child;
    let pending = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', chunk => {
      pending += chunk;
      let start = 0, newline;
      while ((newline = pending.indexOf('\n', start)) >= 0) {
        const text = pending.slice(start, newline); start = newline + 1;
        if (!text) continue;
        let line;
        try { line = JSON.parse(text); } catch { this.badLines++; continue; }
        if (!Array.isArray(line) || typeof line[0] !== 'string') { this.badLines++; continue; }
        this.lines++;
        if (line[0] === 'S') { this.state = line[1]; this.reason = line[2]; if (line[1] === 'connected') this.restarts = 0; child.report = { state: line[1], reason: line[2], detail: line[3] ?? null, message: line[4] ?? null, code: line[5] ?? null }; } // the child's own last status (stop outcome, with the SDK's own text and code when it gave any)
        this.emit(line);
      }
      pending = pending.slice(start);
      if (pending.length > 64 * 1024 * 1024) { pending = ''; this.badLines++; }
    });
    // A launch that fails (missing or blocked executable) emits 'error' and 'close' but never 'exit':
    // treat it as the child's end, so no dead child is kept (it would block every later start).
    child.on('error', e => { child.launchError = e; if (child.pid === undefined) this.exited(child, null); else this.status('unavailable', 'launch-failed', e?.code ?? null); });
    child.on('exit', code => this.exited(child, code));
    child.on('close', code => this.exited(child, code));
    child.stdin.on('error', () => { /* bridge closed its input; exit handler reports it */ });
    this.write({ v: 2, config, epoch: this.epoch, md: this.options.md, ih: this.options.ih });
    this.heartbeat = setInterval(() => this.write({ op: 'hb' }), 1000);
  }
  write(value) { try { this.child?.stdin.write(JSON.stringify(value) + '\n'); return true; } catch { return false; } }
  send(command) { return this.child ? this.write(command) : false; }
  exited(child, code) {
    if (child !== this.child) return;
    clearInterval(this.heartbeat); this.child = null; this.lastExit = code;
    if (child === this.stopping) {
      this.stopping = null;
      if (this.startAfterStop) { this.startAfterStop = false; this.status('stopped', 'operator-stop', null); this.wanted = true; void this.start().catch(() => {}); return; }
    }
    if (child.launchError && child.pid === undefined) { this.wanted = false; this.status('unavailable', 'launch-failed', child.launchError.code ?? null); return; }
    // The cause is what the bridge itself reported before exiting (S stopped <reason>, Worker.cs); the exit code only
    // names it when the bridge reported no stop. See docs/LIVE_PROTOCOL.md#bridge-supervision.
    const said = child.report?.state === 'stopped' && typeof child.report.reason === 'string' ? child.report.reason : null;
    const reason = said || EXIT[code] || 'exit-' + code;
    // Rithmic's own words for that stop (Worker.cs Stopped) stay on the status that follows the exit, so the log line,
    // the source chip and the connection dialog show why, not only "R|API error".
    const message = said ? child.report.message : null, sdkCode = said ? child.report.code : null;
    // Hub heartbeat lost (the hub's event loop did not write {op:'hb'} for 20 s): a lost connection, restarted like exit 10
    // while the source is still wanted. An operator stop (Disconnect, desk stop) has wanted = false and stays stopped.
    const heartbeatLost = code === 0 && said === 'server-heartbeat-lost';
    if (this.wanted && (code === 10 || heartbeatLost)) {
      const delays = this.options.restartDelays, delay = delays[Math.min(this.restarts, delays.length - 1)]; this.restarts++;
      this.status('reconnecting', reason, 'restart in ' + delay / 1000 + 's', code, message, sdkCode);
      this.restartTimer = setTimeout(() => { if (this.wanted) void this.start(); }, delay);
    } else {
      this.wanted = false;
      this.status(code === 0 ? 'stopped' : 'error', reason, null, code, message, sdkCode);
    }
  }
  /**
   * Graceful stop: ask the bridge to unsubscribe/log out, then force after a deadline. Returns what is known
   * (bridgeStopOutcome): the logout counts as returned only when the bridge itself reported a stop whose cleanup
   * calls returned, and then exited with code 0. Its output is read to the end ('close'; at most 1 s after 'exit').
   */
  async stop(timeoutMs = 15000) {
    this.wanted = false; this.startGeneration++; this.starting = null; this.startAfterStop = false;
    clearTimeout(this.restartTimer);
    const child = this.child;
    if (!child) { this.status('stopped', 'operator-stop'); return { bridge: true, running: false, summary: 'bridge was not running' }; }
    this.stopping = child;
    this.write({ op: 'stop' });
    const end = await new Promise(resolve => {
      let grace = null, exitCode;
      const finish = value => { clearTimeout(timer); clearTimeout(grace); resolve(value); };
      const timer = setTimeout(() => { finish({ forced: true, code: null }); try { child.kill(); } catch { /* already gone */ } }, timeoutMs);
      child.once('exit', code => { exitCode = code; grace = setTimeout(() => finish({ forced: false, code }), 1000); });
      child.once('close', code => finish({ forced: false, code: exitCode ?? code }));
    });
    return bridgeStopOutcome(child.report || null, end, timeoutMs);
  }
}
/** What a bridge stop proves: { bridge, running, exitCode, forced, report, logout: 'returned' | 'not confirmed', summary }. */
export function bridgeStopOutcome(report, { forced, code }, timeoutMs) {
  const returned = !forced && code === 0 && report?.state === 'stopped' && report.detail === 'cleanup-returned';
  const said = report ? [report.state, report.reason, report.detail].filter(x => x != null).join('/') : 'none';
  const summary = returned ? 'bridge exited (code 0) after its unsubscribe/logout/shutdown calls returned'
    : forced ? 'bridge logout not confirmed: no exit within ' + timeoutMs / 1000 + ' s, process killed (last bridge report: ' + said + ')'
    : 'bridge logout not confirmed: exit code ' + code + ' (last bridge report: ' + said + ')';
  return { bridge: true, running: true, exitCode: code, forced, report, logout: returned ? 'returned' : 'not confirmed', summary };
}

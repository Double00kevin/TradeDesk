// Replays recorded instruments through the same Market engine used live.
//
// A replay session covers one or more instruments over a time range and has ONE clock: events
// from every instrument are merged by their recorded receive time (ties keep the instrument's
// order in `keys`, and each instrument's own recorded order), so linked panels always show the
// same moment. Time advances paced (play, speed ×) or fast (seek / step); both go through the
// same advance(), and the heat-sampling grid is driven by replay time — so state at a given
// replay time is identical however it was reached (open + play, forward seek, or a backward
// seek that rebuilds from the start).

import { readRangeBatches, rangeCoverage, ReadTrace } from './recorder.mjs';

export const GRID_MS = 250; // heat sampling cadence in replay time (matches the live fine heat columns)
/**
 * Heat samples fired in one go before the event loop gets a turn (and after every checkpoint, a full state copy).
 * Crossing a gap in a recording fires every 250 ms sample of it: a 4-hour gap is 57,600 samples and 48 checkpoints in
 * one piece otherwise (seconds; the bridge stops after 20 s without the hub's heartbeat — STATUS oct21-rithmic-drop).
 * Yielding changes no state: samples, checkpoints and messages keep their order.
 */
export const GRID_BATCH = 2000;
/**
 * Longest piece of a fast advance before the event loop gets a turn (perf/replay-seek-budgets: counting lines and samples
 * alone let a piece run past a second when lines were expensive — history merges, deep books, twelve full-day markets).
 */
export const SLICE_MS = 50;
const turn = () => new Promise(resolve => setImmediate(resolve));
export const MIN_SPEED = 0.1, MAX_SPEED = 1000, MAX_STEP_EVENTS = 10_000_000, MAX_STEP_SECONDS = 7 * 86400;

/** A replay speed: a finite number from 0.1 to 1000 (× real time); anything else is refused. */
export function checkSpeed(value) {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < MIN_SPEED || n > MAX_SPEED) throw Error('Replay speed must be a number from ' + MIN_SPEED + ' to ' + MAX_SPEED);
  return n;
}
/**
 * A step request: exactly one of { events: whole number 1…10,000,000 }, { seconds: > 0 … 7 days },
 * { barSeconds: whole seconds 1…86,400 }. Anything else is refused (nothing is changed).
 */
export function checkStep(value) {
  const v = value && typeof value === 'object' ? value : {};
  const given = ['events', 'seconds', 'barSeconds'].filter(k => v[k] != null && v[k] !== '' && v[k] !== 0);
  if (given.length !== 1) throw Error('Step needs exactly one of events, seconds or barSeconds');
  const k = given[0], n = Number(v[k]);
  if (k === 'events' && !(Number.isInteger(n) && n >= 1 && n <= MAX_STEP_EVENTS)) throw Error('Step events must be a whole number from 1 to ' + MAX_STEP_EVENTS);
  if (k === 'seconds' && !(Number.isFinite(n) && n > 0 && n <= MAX_STEP_SECONDS)) throw Error('Step seconds must be more than 0 and at most 7 days');
  if (k === 'barSeconds' && !(Number.isInteger(n) && n >= 1 && n <= 86400)) throw Error('Step bar length must be whole seconds from 1 to 86400');
  return { [k]: n };
}

export class ReplaySession {
  /**
   * @param {{ root: string, source: string, keys: string[], fromUs: number, toUs: number, speed?: number, gridMs?: number }} o
   */
  constructor({ root, source, keys, fromUs, toUs, speed = 1, gridMs = GRID_MS, trace = null }) {
    if (!keys?.length) throw Error('Replay needs at least one instrument');
    Object.assign(this, { root, source, keys: [...keys], fromUs, toUs, speed: checkSpeed(speed), gridUs: gridMs * 1000 });
    this.trace = trace ?? new ReadTrace(); // what the readers consumed (checkpoint identity)
    this.lineListeners = new Set(); this.gridListeners = new Set();
    this.state = 'stopped'; this.clockUs = 0; this.firstUs = 0; this.lastUs = 0; this.lines = 0;
    this.iterators = []; this.pending = []; this.buffers = []; this.positions = []; this.nextGridUs = 0; this.timer = null; this.wall = 0; this.base = 0;
    this.generation = 0; // bumped by every seek/cancel/close: an older long advance stops when superseded
    this.queue = Promise.resolve(); // advances run one at a time (they share the per-instrument readers)
    this.coverage = {};
    this.consumed = this.keys.map(() => 0); // messages applied per instrument (for checkpoints)
    this.lastByKey = this.keys.map(() => null); // receive time of each instrument's last applied message (per-instrument keyframes); undefined = not known
    this.checkpointListeners = new Set(); this.checkpointUs = 0;
    this.sliceAt = 0; // start of the current piece of work (fireGrids yields after SLICE_MS of it)
    this.checkpointWaits = []; // checkpoint listeners still copying (checkpointsDone)
  }
  /**
   * fn(position) at every heat-sample time that is a multiple of `everyUs`. At that moment every
   * message at or before the time has been applied and none after it, so the markets' state plus
   * `position` is a resumable checkpoint (see openAt).
   */
  onCheckpoint(everyUs, fn) { this.checkpointUs = everyUs; this.checkpointListeners.add(fn); return () => this.checkpointListeners.delete(fn); }
  /**
   * A checkpoint listener may return a promise (DeskService copies one market per event-loop turn): the advance waits for it
   * before it applies anything more, so the copies are all of the checkpoint's position (perf/replay-seek-budgets).
   */
  async checkpointsDone() { while (this.checkpointWaits.length) await this.checkpointWaits.shift(); }
  position(atUs) { return { atUs, clockUs: atUs, firstUs: this.firstUs, lines: this.lines, consumed: [...this.consumed], lastByKey: [...this.lastByKey], lastUs: this.lastUs, nextGridUs: atUs + this.gridUs }; }
  /** fn(key, message, fast, receiveUs) for each recorded message, in merged order (receiveUs: its recorded receive time). */
  onLine(fn) { this.lineListeners.add(fn); return () => this.lineListeners.delete(fn); }
  /** fn(timeMs, fast) at each heat-sampling grid time, after every event at or before it. */
  onGrid(fn) { this.gridListeners.add(fn); return () => this.gridListeners.delete(fn); }
  async open() {
    await this.openReaders(this.keys.map(() => 0));
    const firsts = this.pending.filter(Boolean).map(p => p[0]);
    if (!firsts.length) throw Error('No recorded data for ' + this.keys.join(', ') + ' in the requested range');
    this.firstUs = Math.min(...firsts); this.clockUs = this.firstUs;
    this.nextGridUs = Math.ceil(this.firstUs / this.gridUs) * this.gridUs;
    this.state = 'paused';
  }
  async openReaders(skips) {
    // Every instrument's reader opens (and skips to its position) at once: the skips decompress on the threadpool in
    // parallel instead of one instrument after another (perf/replay-seek-budgets). The read trace's entries are kept in
    // a fixed order (ReadTrace.snapshot), so the identity is the same either way.
    const progress = this.keys.map(() => ({ skipped: 0 }));
    for (const [i, key] of this.keys.entries()) {
      this.iterators.push(readRangeBatches(this.root, this.source, key, this.fromUs, this.toUs, 4096, skips[i], progress[i], this.trace));
      this.buffers.push([]); this.positions.push(0); this.pending.push(null);
    }
    await Promise.all(this.keys.map((_, i) => this.refill(i)));
    for (const key of this.keys) {
      this.coverage[key] = await rangeCoverage(this.root, this.source, key, this.fromUs, this.toUs);
      const bad = this.coverage[key].unreadable;
      if (bad.length) throw Error(key + ': ' + bad.length + ' recorded hour(s) could not be read (' + [...new Set(bad.map(u => u.code || 'error'))].join(', ') + ') — the replay was not opened; try again');
    }
    return progress.map(p => p.skipped);
  }
  /**
   * Open directly at a checkpoint position (the caller restores the markets' state taken at that
   * position): each instrument's reader resumes after the messages already applied. Refuses a
   * position the recording no longer holds.
   */
  async openAt(p) {
    if (this.iterators.length) throw Error('openAt needs a new session');
    if (!Array.isArray(p.consumed) || p.consumed.length !== this.keys.length || p.consumed.reduce((a, b) => a + b, 0) !== p.lines) throw Error('Checkpoint position is invalid');
    const skipped = await this.openReaders(p.consumed);
    if (skipped.some((n, i) => n !== p.consumed[i])) throw Error('The recording now has fewer messages than the checkpoint');
    Object.assign(this, { firstUs: p.firstUs, lines: p.lines, consumed: [...p.consumed], lastUs: p.lastUs, clockUs: p.clockUs, nextGridUs: p.nextGridUs });
    this.lastByKey = Array.isArray(p.lastByKey) && p.lastByKey.length === this.keys.length ? [...p.lastByKey] : this.keys.map(() => undefined); // older checkpoints: not known
    this.state = this.nextIndex() < 0 ? 'ended' : 'paused';
  }
  /** Load instrument i's next line into pending[i] (null at its end); awaits only when its batch is used up. */
  async refill(i) {
    if (this.positions[i] >= this.buffers[i].length) {
      const next = await this.iterators[i].next();
      this.buffers[i] = next.done ? [] : next.value; this.positions[i] = 0;
    }
    this.pending[i] = this.positions[i] < this.buffers[i].length ? this.buffers[i][this.positions[i]++] : null;
  }
  /** Missing recorded hours per instrument inside its recorded span (gaps in the recording). */
  missing() { return Object.fromEntries(this.keys.map(k => [k, this.coverage[k]?.missing || []])); }
  nextIndex() {
    let best = -1;
    for (let i = 0; i < this.pending.length; i++) { const p = this.pending[i]; if (p && (best < 0 || p[0] < this.pending[best][0])) best = i; }
    return best;
  }
  /**
   * Fire the heat samples before `beforeUs` (or up to it, inclusive), in order. Returns true when it stopped early to
   * give the event loop a turn (after GRID_BATCH samples or a checkpoint) with samples still due; call it again.
   */
  fireGrids(beforeUs, fast, inclusive) {
    let n = 0;
    while (inclusive ? this.nextGridUs <= beforeUs : this.nextGridUs < beforeUs) {
      const g = this.nextGridUs;
      for (const fn of this.gridListeners) fn(g / 1000, fast);
      this.nextGridUs += this.gridUs;
      let checkpoint = false;
      if (this.checkpointUs && g % this.checkpointUs === 0) { const p = this.position(g); for (const fn of this.checkpointListeners) { const w = fn(p); if (w?.then) this.checkpointWaits.push(w); } checkpoint = true; }
      const more = inclusive ? this.nextGridUs <= beforeUs : this.nextGridUs < beforeUs;
      if (more && (checkpoint || ++n >= GRID_BATCH || ((n & 31) === 0 && performance.now() - this.sliceAt > SLICE_MS))) return true;
    }
    return false;
  }
  /**
   * Emit events with receive time ≤ untilUs (or at most `maxEvents` events). Returns
   * 'done' | 'ended' | 'cancelled'. The clock ends at untilUs, or at the last emitted event
   * when stopped by maxEvents.
   */
  advance(untilUs, fast = false, maxEvents = Infinity) {
    const generation = this.generation;
    const run = this.queue.then(() => generation !== this.generation ? 'cancelled' : this.run(untilUs, fast, maxEvents, generation));
    this.queue = run.catch(() => {});
    return run;
  }
  async run(untilUs, fast, maxEvents, generation) {
    let emitted = 0, sinceYield = 0;
    this.sliceAt = performance.now();
    while (true) {
      if (generation !== this.generation) break;
      const i = this.nextIndex(); if (i < 0) break;
      const line = this.pending[i], t = line[0];
      if (t > untilUs || emitted >= maxEvents) break;
      // Grid times strictly before this event (all earlier events are in), with a turn for the event loop between batches.
      let superseded = false;
      while (this.fireGrids(t, fast, false)) { await this.checkpointsDone(); await turn(); this.sliceAt = performance.now(); if (generation !== this.generation) { superseded = true; break; } }
      if (this.checkpointWaits.length) await this.checkpointsDone(); // a checkpoint at the last sample before this line: copied before it is applied
      if (superseded) break;
      for (const fn of this.lineListeners) { const done = fn(this.keys[i], line.slice(1), fast, t); if (done) await done; } // a large history merge runs in pieces (Market.mergeHistoryAsync)
      this.lastUs = t; this.lines++; this.consumed[i]++; this.lastByKey[i] = t; emitted++;
      if (this.positions[i] < this.buffers[i].length) this.pending[i] = this.buffers[i][this.positions[i]++]; else await this.refill(i);
      // A turn for the event loop (and a newer seek) every SLICE_MS of work, checked every 256 lines; at the latest every 20,000.
      if ((++sinceYield & 255) === 0 && (sinceYield >= 20000 || performance.now() - this.sliceAt > SLICE_MS)) { sinceYield = 0; await turn(); this.sliceAt = performance.now(); }
    }
    // Cancelled: the clock still covers every event already applied, so a later seek can tell
    // forward from backward correctly (a tie group may be partly applied; a forward advance
    // to that same time completes it).
    // Superseded part-way through a gap's heat samples: the clock is the last sample fired (every message at or before it
    // is in, the next message is later), so a capture of this position restores exactly.
    if (generation !== this.generation) { this.clockUs = Math.max(this.clockUs, this.lastUs, this.nextGridUs - this.gridUs); return 'cancelled'; }
    const stoppedEarly = emitted >= maxEvents && Number.isFinite(maxEvents);
    // An event-count step (no time limit) that runs out of messages ends at the last message.
    const target = Number.isFinite(untilUs) ? untilUs : this.lastUs;
    const before = this.clockUs;
    this.clockUs = stoppedEarly ? Math.max(this.clockUs, this.lastUs) : Math.max(this.clockUs, target);
    while (this.fireGrids(this.clockUs, fast, !stoppedEarly)) {
      await this.checkpointsDone(); await turn(); this.sliceAt = performance.now();
      // Superseded part-way through the samples up to the target: the clock covers only what was applied.
      if (generation !== this.generation) { this.clockUs = Math.max(before, this.lastUs, this.nextGridUs - this.gridUs); return 'cancelled'; }
    }
    await this.checkpointsDone(); // a checkpoint at the last sample
    if (this.nextIndex() < 0) { this.state = 'ended'; this.pause(); return 'ended'; }
    return 'done';
  }
  /**
   * Step: { events: n } emits exactly n events (fewer at the end of the range); { seconds: s }
   * advances s seconds; { barSeconds: p } goes to the next p-second boundary. Time steps never
   * go past the end of the selected range. Invalid requests are refused before anything changes.
   */
  async step(request) {
    const { events, seconds, barSeconds } = checkStep(request);
    this.pause();
    if (events) return this.advance(Infinity, true, events);
    if (seconds) return this.advance(Math.min(this.toUs, this.clockUs + seconds * 1e6), true);
    const p = barSeconds * 1e6; return this.advance(Math.min(this.toUs, Math.floor(this.clockUs / p) * p + p), true);
  }
  play() {
    if (this.state === 'ended' || this.timer) return;
    this.state = 'playing'; this.wall = Date.now(); this.base = this.clockUs;
    let busy = false;
    this.timer = setInterval(async () => {
      if (busy) return; busy = true;
      try { await this.advance(Math.min(this.toUs, this.base + (Date.now() - this.wall) * 1000 * this.speed)); } finally { busy = false; }
    }, 20);
  }
  pause() { clearInterval(this.timer); this.timer = null; if (this.state === 'playing') this.state = 'paused'; }
  setSpeed(speed) { const v = checkSpeed(speed), playing = Boolean(this.timer); this.pause(); this.speed = v; if (playing) this.play(); }
  /** Stop playback and make any running advance stop at its next event (synchronous). */
  cancel() { this.pause(); this.generation++; }
  /** cancel() and wait until the running advance has stopped. */
  async interrupt() { this.cancel(); await this.queue; }
  /** Forward seek (fast). Supersedes any seek or advance still running. */
  async seekForward(targetUs) {
    const playing = Boolean(this.timer); await this.interrupt();
    const r = await this.advance(Math.min(targetUs, this.toUs), true);
    if (playing && r !== 'cancelled') this.play();
    return r;
  }
  close() { this.pause(); this.generation++; this.state = 'stopped'; for (const it of this.iterators) it.return?.(); }
  /**
   * Plain description for persistence/reopen. `lines` (messages applied, in merged order) and
   * `nextGridUs` (next heat-sample time) make the position exact even when the replay stopped
   * part-way through messages that share one receive time; `clockUs` alone cannot.
   */
  describe() { return { source: this.source, keys: this.keys, fromUs: this.fromUs, toUs: this.toUs, clockUs: this.clockUs, speed: this.speed, lines: this.lines, lastUs: this.lastUs, nextGridUs: this.nextGridUs }; }
  /**
   * Restore a saved position on a freshly opened session: apply exactly `lines` messages in the
   * same merged order (heat samples fire between them exactly as before), then the heat samples
   * that had fired after the last message, then set the clock. Result: the same state and the
   * same next message as when the position was saved. Refuses a position the recording can no
   * longer reproduce. The session may already be at an earlier position of the same replay (resumed from a keyframe
   * at or before the saved one); the messages in between are applied the same way.
   */
  async restore({ lines, clockUs, nextGridUs }) {
    if (this.lines > lines) throw Error('Restore needs a replay at or before the saved position');
    if (!(Number.isInteger(lines) && lines >= 0) || !Number.isFinite(clockUs) || !Number.isFinite(nextGridUs) || nextGridUs % this.gridUs !== 0) throw Error('Saved replay position is invalid');
    if (lines > this.lines) await this.advance(Infinity, true, lines - this.lines);
    if (this.lines !== lines) throw Error('The recording now has fewer messages than the saved position (' + this.lines + ' of ' + lines + ')');
    if (clockUs < this.lastUs || clockUs < this.firstUs || clockUs > this.toUs || nextGridUs < this.nextGridUs || nextGridUs > Math.floor(clockUs / this.gridUs) * this.gridUs + this.gridUs) throw Error('Saved replay position does not match the recording');
    while (this.nextGridUs < nextGridUs) { for (const fn of this.gridListeners) fn(this.nextGridUs / 1000, true); this.nextGridUs += this.gridUs; }
    this.clockUs = clockUs;
    if (this.nextIndex() < 0) { this.state = 'ended'; }
  }
}

// Server-side alerts: rules are evaluated against live (or simulated) market state on the
// desk server, so they fire even when no chart for that market is open. Rules persist in
// runtime/desk/alerts.json; fired alerts are broadcast to every desk window (toast, system
// notification, sound) and appended to runtime/desk/alerts-log.ndjson.
//
// Kinds (params):
//   price      { price, direction: 'above' | 'below' | 'cross' }  last trade crosses a price
//   bigTrade   { size, side: 'any' | 'buy' | 'sell' }               aggressive order ≥ size
//   signal     { signal: 'iceberg' | 'sweep' | 'absorption' | 'any', minSize }
//   delta      { windowSec, threshold, direction: 'either' | 'buy' | 'sell' }  rolling delta
//   volume     { windowSec, threshold }                              rolling traded volume
//   imbalance  { seconds, ratio, minVolume, stack, side: 'any'|'buy'|'sell' } stacked
//              diagonal imbalance inside the current time bar
//   pattern    { ruleId, seconds }  a saved Pattern Builder rule (src/core/pattern.mjs) is true on
//              a completed `seconds` time bar. Evaluated only on completed bars, only while the
//              market's history back-fill is not loading, and only for bars that complete after
//              the alert was armed (never for past bars). Replay markets never carry alerts.

import { readFile, writeFile, mkdir, rename, appendFile, open } from 'node:fs/promises';
import { join } from 'node:path';
import { imbalances, aggressiveOrders } from '../../src/core/orderflow.mjs';
import { formatTick, toTick } from '../../src/core/instrument.mjs';
import { TimeBarBuilder } from '../../src/core/timebars.mjs';
import { evaluateRule, ruleHits } from '../../src/core/pattern.mjs';
import { segmentStart } from '../../src/core/session.mjs';

export const ALERT_KINDS = ['price', 'bigTrade', 'signal', 'delta', 'volume', 'imbalance', 'pattern'];
const ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Validate and normalise a rule from a client. Throws with a readable message. */
export function normaliseRule(input) {
  const r = input || {};
  if (!ALERT_KINDS.includes(r.kind)) throw Error('Unknown alert type');
  if (typeof r.market !== 'string' || !/^(rithmic|sim|schwab)\|[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/.test(r.market)) throw Error('Alerts need a live or simulated instrument');
  const p = r.params || {}, num = (v, name, min = 0) => { const n = Number(v); if (!Number.isFinite(n) || n < min) throw Error(name + ' must be a number ≥ ' + min); return n; };
  let params;
  switch (r.kind) {
    case 'price': params = { price: num(p.price, 'Price', -1e12), direction: ['above', 'below', 'cross'].includes(p.direction) ? p.direction : 'cross' }; break;
    case 'bigTrade': params = { size: num(p.size, 'Size', 1), side: ['any', 'buy', 'sell'].includes(p.side) ? p.side : 'any' }; break;
    case 'signal': params = { signal: ['iceberg', 'sweep', 'absorption', 'any'].includes(p.signal) ? p.signal : 'any', minSize: num(p.minSize ?? 0, 'Minimum size') }; break;
    case 'delta': params = { windowSec: num(p.windowSec ?? 60, 'Window', 1), threshold: num(p.threshold, 'Threshold', 1), direction: ['either', 'buy', 'sell'].includes(p.direction) ? p.direction : 'either' }; break;
    case 'volume': params = { windowSec: num(p.windowSec ?? 60, 'Window', 1), threshold: num(p.threshold, 'Threshold', 1) }; break;
    case 'imbalance': params = { seconds: num(p.seconds ?? 60, 'Bar seconds', 1), ratio: num(p.ratio ?? 3, 'Ratio', 1), minVolume: num(p.minVolume ?? 5, 'Minimum volume', 0), stack: Math.round(num(p.stack ?? 3, 'Stack', 1)), side: ['any', 'buy', 'sell'].includes(p.side) ? p.side : 'any' }; break;
    case 'pattern': {
      if (typeof p.ruleId !== 'string' || !ID.test(p.ruleId)) throw Error('Choose a saved pattern rule');
      const seconds = Number(p.seconds);
      if (!Number.isInteger(seconds) || seconds < 10 || seconds > 86400) throw Error('Pattern bars must be whole seconds from 10 to 86400');
      params = { ruleId: p.ruleId, seconds }; break;
    }
  }
  if (['delta', 'volume'].includes(r.kind) && params.windowSec > 3600) throw Error('Window is at most 3600 s');
  const id = r.id && ID.test(r.id) ? r.id : 'a' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  return { id, market: r.market, kind: r.kind, params, enabled: r.enabled !== false, repeat: r.repeat === 'once' ? 'once' : 'cooldown', cooldownSec: Math.min(86400, Math.max(0, Number(r.cooldownSec ?? 60) || 0)), note: String(r.note || '').slice(0, 200), created: r.created || Date.now() };
}

/**
 * The last `count` fired alerts from the append-only log (only its final 512 KB is read, so a
 * long history stays cheap). A partial first line and unreadable lines are skipped; a missing
 * log means no history yet.
 */
export async function readLogTail(path, count = 300, maxBytes = 512 * 1024) {
  let handle;
  try {
    handle = await open(path, 'r');
    const { size } = await handle.stat(), start = Math.max(0, size - maxBytes), buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const lines = buffer.toString('utf8').split('\n'); if (start > 0) lines.shift(); // first line may be cut
    const out = [];
    for (const line of lines) { if (!line.trim()) continue; try { const e = JSON.parse(line); if (e && e.id && e.rule) out.push(e); } catch { /* skip a damaged line */ } }
    return out.slice(-count);
  } catch (e) { if (e.code !== 'ENOENT') console.warn('alert log not read:', e.message); return []; }
  finally { await handle?.close(); }
}

export class AlertEngine {
  /** patterns: the saved-rule store ({ get(id), ruleOf(id) }) used by pattern alerts. */
  constructor(runtime, { onFire = () => {}, onChange = () => {}, patterns = null } = {}) {
    this.patterns = patterns;
    this.path = join(runtime, 'desk', 'alerts.json'); this.logPath = join(runtime, 'desk', 'alerts-log.ndjson');
    this.rules = []; this.state = new Map(); this.log = []; this.onFire = onFire; this.onChange = onChange; this.seq = 0;
    this.pending = new Set(); // background writes started by evaluate(): alert-log appends, once-rule saves
  }
  /** Keep a background write until it settles (see idle). */
  track(p) { this.pending.add(p); p.then(() => this.pending.delete(p), () => this.pending.delete(p)); return p; }
  /** Resolves when every background write started so far (and any it started) has finished — before the runtime folder is closed or removed. */
  async idle() { while (this.pending.size) await Promise.allSettled([...this.pending]); }
  async load() {
    try { const data = JSON.parse(await readFile(this.path, 'utf8')); this.rules = (data.rules || []).map(r => { try { return normaliseRule(r); } catch { return null; } }).filter(Boolean); } catch { /* none yet */ }
    this.log = await readLogTail(this.logPath, 300);
  }
  async save() {
    await mkdir(join(this.path, '..'), { recursive: true });
    const temp = this.path + '.' + process.pid + '.tmp';
    await writeFile(temp, JSON.stringify({ version: 1, rules: this.rules }, null, 2)); await rename(temp, this.path);
    this.onChange(this.rules);
  }
  async upsert(input) {
    const rule = normaliseRule(input), i = this.rules.findIndex(r => r.id === rule.id);
    if (rule.kind === 'pattern' && !this.patterns?.get(rule.params.ruleId)) throw Error('Unknown pattern rule');
    if (i >= 0) this.rules[i] = rule; else { if (this.rules.length >= 500) throw Error('At most 500 alerts'); this.rules.push(rule); }
    this.state.delete(rule.id); await this.save(); return rule;
  }
  async remove(id) { this.rules = this.rules.filter(r => r.id !== id); this.state.delete(id); await this.save(); }
  /** Evaluate every enabled rule against its market. markets: Map id → Market. nowMs: wall clock. */
  evaluate(markets, nowMs = Date.now()) {
    for (const rule of this.rules) {
      if (!rule.enabled) continue;
      const market = markets.get(rule.market); if (!market) continue;
      let st = this.state.get(rule.id);
      // New rule, or the market object was replaced (instrument removed and re-added): start from now.
      if (!st || st.market !== market) { st = this.initial(rule, market); this.state.set(rule.id, st); continue; }
      this.followInserts(market, st);
      if (st.cooldownUntil && nowMs < st.cooldownUntil) { this.advance(rule, market, st); continue; }
      const found = this.check(rule, market, st), hits = Array.isArray(found) ? found : found ? [found] : [];
      // Several occurrences in one pass: all fire without a cooldown, otherwise the first (cooldown starts).
      for (const hit of (rule.repeat === 'cooldown' && rule.cooldownSec === 0 ? hits : hits.slice(0, 1))) void this.track(this.fire(rule, market, hit, st, nowMs));
    }
  }
  initial(rule, market) {
    const t = market.tape;
    return { market, insertSeq: market.insertSeq, cursor: t.length, last: t.length ? t.tick[t.length - 1] : null, signalVersion: market.signals.version, barStart: -1, firedRuns: new Set(), cooldownUntil: 0, armed: true,
      armedUs: dataTime(market), bars: null, seen: '' };
  }
  /** History back-fill inserts rows into the tape: positions at/after the insert shift, so the cursor moves with them (no alerts on the past). */
  followInserts(market, st) {
    if (st.insertSeq === market.insertSeq) return;
    for (const ins of market.insertLog) if (ins.seq > st.insertSeq && ins.index <= st.cursor) st.cursor += ins.count;
    st.insertSeq = market.insertSeq; st.cursor = Math.min(st.cursor, market.tape.length);
  }
  /** During cooldown keep cursors moving so the backlog is not alerted afterwards. */
  advance(rule, market, st) {
    const t = market.tape; st.cursor = t.length; st.last = t.length ? t.tick[t.length - 1] : st.last; st.signalVersion = market.signals.version;
    if (rule.kind === 'pattern') this.patternHits(rule, market, st); // bars completing during the cooldown are marked seen, not alerted later
  }
  /**
   * Completed-bar hits of a pattern alert that have not fired yet (marked as fired here).
   * Recomputed only when a bar completes, the tape is revised (history insert) or the rule changes.
   */
  patternHits(rule, market, st) {
    const p = rule.params, saved = this.patterns?.get(p.ruleId);
    if (!saved || saved.invalid || market.historyState === 'loading') return [];
    if (!st.bars || st.bars.sessionStart !== market.sessionStart) st.bars = new TimeBarBuilder(p.seconds, market.sessionStart);
    const revision = market.insertSeq + ':' + (market.correctionSeq || 0); // history inserts and trade corrections rebuild the bars
    st.bars.update(market.tape, revision);
    const done = st.bars.completed(dataTime(market)), key = done + ':' + revision + ':' + saved.revision;
    if (key === st.seen || !done) return [];
    st.seen = key;
    const bars = st.bars.bars.slice(0, done), exchange = market.inst.exchange;
    const ruleObj = this.patterns.ruleOf(p.ruleId);
    const { values } = evaluateRule(ruleObj, bars, { periodUs: p.seconds * 1e6, tickSize: market.inst.tickSize, tape: market.tape, exchange, sessionOf: start => segmentStart(exchange, start / 1000), toTick: price => toTick(market.inst, price), signals: [...market.signals.list].sort((a, b) => a.time - b.time), resolveRule: id => this.patterns.ruleOf(id) });
    const out = [];
    for (const i of ruleHits(ruleObj, values, 1)) {
      const b = bars[i], end = b.start + p.seconds * 1e6;
      if (end <= st.armedUs || st.firedRuns.has(b.start)) continue; // only bars completing after the alert was armed; each bar once
      // A bar is judged when it completes. A later revision of an already-completed bar (a trade
      // correction or history insert) never fires it afterwards: alerts are not issued in hindsight.
      if (st.judgedThrough != null && b.start <= st.judgedThrough) continue;
      st.firedRuns.add(b.start);
      out.push({ tick: b.close, time: b.start, message: `${market.inst.symbol} pattern "${saved.name}" (rev ${saved.revision}) on the ${p.seconds}s bar ${new Date(b.start / 1000).toISOString().slice(11, 19)} UTC, close ${formatTick(market.inst, b.close)}` });
    }
    if (st.firedRuns.size > 5000) st.firedRuns = new Set([...st.firedRuns].slice(-1000));
    st.judgedThrough = bars.length ? bars[bars.length - 1].start : st.judgedThrough ?? null;
    return out;
  }
  check(rule, market, st) {
    const t = market.tape, p = rule.params, inst = market.inst;
    switch (rule.kind) {
      case 'price': {
        const level = toTick(inst, p.price); let hit = null;
        for (let i = st.cursor; i < t.length && !hit; i++) {
          const prev = st.last, now = t.tick[i]; st.last = now;
          if (prev == null) continue;
          const up = prev < level && now >= level, down = prev > level && now <= level;
          if ((up && p.direction !== 'below') || (down && p.direction !== 'above')) hit = { tick: now, time: t.time[i], message: `${inst.symbol} traded ${up ? 'up through' : 'down through'} ${formatTick(inst, level)}` };
          st.cursor = i + 1;
        }
        if (!hit) st.cursor = t.length;
        return hit;
      }
      case 'bigTrade': {
        const hits = [];
        st.cursor = aggressiveOrders(t, st.cursor, t.length, (time, side, size, prints, lo, hi, last) => {
          if (size < p.size || (p.side === 'buy' && side <= 0) || (p.side === 'sell' && side >= 0)) return;
          hits.push({ tick: last, time, message: `${inst.symbol} ${side > 0 ? 'BUY' : side < 0 ? 'SELL' : ''} ${size} lots${prints > 1 ? ` in ${prints} prints` : ''} @ ${formatTick(inst, last)}` });
        }, false);
        return hits;
      }
      case 'signal': {
        const hits = [], from = st.signalVersion;
        for (const s of market.signals.list) {
          if (s.u <= from) continue;
          if ((p.signal !== 'any' && s.kind !== p.signal) || s.size < p.minSize || st.firedRuns.has(s.id)) continue;
          st.firedRuns.add(s.id);
          hits.push({ tick: s.tick, time: s.time, message: `${inst.symbol} ${s.kind}${s.kind === 'sweep' && s.detail.stopRun ? ' (stop run)' : ''} ${s.size} lots @ ${formatTick(inst, s.tick)}` });
        }
        if (st.firedRuns.size > 5000) st.firedRuns = new Set([...st.firedRuns].slice(-1000));
        st.signalVersion = market.signals.version;
        return hits;
      }
      case 'delta': case 'volume': {
        if (!t.length) return null;
        const end = t.time[t.length - 1], from = t.lowerBound(end - p.windowSec * 1e6);
        let v = 0, d = 0; for (let i = from; i < t.length; i++) { v += t.size[i]; d += t.side[i] * t.size[i]; }
        const value = rule.kind === 'volume' ? v : d;
        const over = rule.kind === 'volume' ? v >= p.threshold : p.direction === 'buy' ? d >= p.threshold : p.direction === 'sell' ? d <= -p.threshold : Math.abs(d) >= p.threshold;
        // Re-arm only after the condition clears, so a sustained condition alerts once.
        if (!over) { st.armed = true; return null; }
        if (!st.armed) return null;
        st.armed = false;
        return { tick: t.tick[t.length - 1], time: end, message: `${inst.symbol} ${rule.kind === 'volume' ? 'volume' : 'delta'} ${value > 0 && rule.kind === 'delta' ? '+' : ''}${value} in ${p.windowSec}s` };
      }
      case 'pattern': return this.patternHits(rule, market, st);
      case 'imbalance': {
        if (!t.length) return null;
        const end = t.time[t.length - 1], period = p.seconds * 1e6, barStart = Math.floor(end / period) * period;
        if (barStart !== st.barStart) { st.barStart = barStart; st.firedRuns = new Set(); }
        const fp = new Map();
        for (let i = t.lowerBound(barStart); i < t.length; i++) { let row = fp.get(t.tick[i]); if (!row) fp.set(t.tick[i], row = [0, 0, 0]); row[t.side[i] > 0 ? 1 : t.side[i] < 0 ? 0 : 2] += t.size[i]; }
        const imb = imbalances(fp, p.ratio, p.minVolume, 1, p.stack);
        const runs = [...(p.side !== 'sell' ? imb.stackedBuy.map(r => ['buy', r]) : []), ...(p.side !== 'buy' ? imb.stackedSell.map(r => ['sell', r]) : [])];
        for (const [side, [lo, hi]] of runs) {
          const key = side + lo; if (st.firedRuns.has(key)) continue; st.firedRuns.add(key);
          return { tick: side === 'buy' ? lo : hi, time: end, message: `${inst.symbol} stacked ${side} imbalance ${formatTick(inst, lo)}–${formatTick(inst, hi)} (${hi - lo + 1} rows, ${p.ratio}:1)` };
        }
        return null;
      }
    }
    return null;
  }
  async fire(rule, market, hit, st, nowMs) {
    const event = { id: 'e' + nowMs.toString(36) + (++this.seq), rule: rule.id, kind: rule.kind, market: rule.market, symbol: market.inst.symbol, time: hit.time, firedAt: nowMs, tick: hit.tick, price: formatTick(market.inst, hit.tick), message: hit.message, note: rule.note };
    this.log.push(event); if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    if (rule.repeat === 'once') { rule.enabled = false; void this.track(this.save().catch(() => {})); } else st.cooldownUntil = nowMs + rule.cooldownSec * 1000;
    this.onFire(event);
    try { await mkdir(join(this.logPath, '..'), { recursive: true }); await appendFile(this.logPath, JSON.stringify(event) + '\n'); } catch { /* log is best effort */ }
  }
}

/** The market's latest data time (µs): last trade, quote or statistic, whichever is later. */
function dataTime(market) {
  const t = market.tape;
  return Math.max(t.length ? t.time[t.length - 1] : 0, market.bbo?.time || 0, market.stats?.lastTime || 0);
}

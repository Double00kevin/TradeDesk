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
//              the alert was armed (never for past bars).
//   drawing    { shape, points, extend, condition, rearmTicks, drawingId, label }  a chart drawing's
//              line or region (src/core/conditions.mjs DrawingWatch), print by print.
//   study      { study, p, out, subject, condition, value, upper, lower, seconds }  a study-library
//              study condition on completed `seconds` time bars (conditions.mjs studyAlertRule → the
//              same evaluation as a pattern alert). Step 7b: also TradeDesk's own studies, the option panes
//              (study 'opt:volume' | 'opt:oi' | 'opt:summary' | 'opt:gex', value comparisons) and `prov` (read
//              provisional outputs, docs/PATTERN.md#confirmation).
// Pattern and study alerts (step 7b, docs/PATTERN.md#alerts): `bars: { kind: tick|volume|range|delta, n }` instead of
// `seconds` (server count bars, the chart's rules; complete when the next bar has started), and `intrabar: true` (fires once
// per bar on the forming bar, labelled PROVISIONAL; that bar never fires again at completion). Rules are evaluated with the
// checked-in exchange calendar (sessions, windows) and the market's tape, signals, MBO state, heat columns and, through the
// `optionSeries` hook, the gamma service's option series.
// Residuals batch (docs/DEFINITIONS.md#residuals-pattern2): `bars` also Renko / vol / point-and-figure (src/core/synthbars.mjs, R5);
// the forming bar's end is the data time + 1 µs for intrabar signal inputs (R7); rules read the 11a flow studies through an
// adapter over the Market (R1) and TD Regime through a per-alert causal replay (R2); study alerts take an Initial Balance
// study (`study: 'ib:levels'`, R3) and another study's output as the input series (`input`, R4).
// Debounce, re-arm and replay (docs/STUDIES.md#alert-conditions): `repeat` once | cooldown; the
// cooldown counts replay time on replay markets and wall time live. Replay markets carry alerts only
// by explicit opt-in (rule.replay, set when the alert is made on a replay chart); data applied by a
// seek, step or rebuild never fires: the rule re-baselines at the position reached (replayGate).

import { readFile, writeFile, mkdir, rename, appendFile, open } from 'node:fs/promises';
import { join } from 'node:path';
import { imbalances, aggressiveOrders } from '../../src/core/orderflow.mjs';
import { formatTick, toTick, gridBands } from '../../src/core/instrument.mjs';
import { TimeBarBuilder } from '../../src/core/timebars.mjs';
import { evaluateRule, ruleHits, validateRule } from '../../src/core/pattern.mjs';
import { segmentStart, plainSessionStart, sessionKey } from '../../src/core/session.mjs';
import { serverCalendar as installServerCalendar } from './exchange-calendar.mjs';
import { DrawingWatch, DRAWING_CONDITIONS, shapeKind, STUDY_CONDITIONS, studyAlertRule } from '../../src/core/conditions.mjs';
import { studyDef, checkStudyParams } from '../../src/core/studylib.mjs';
import { FLAG } from '../../src/core/tape.mjs';
import { alertBarBuilder, readAlertBarSpec, alertBarSpecText } from '../../src/core/synthbars.mjs';
import { serverFlowMarket, RegimeReplay } from '../../src/core/flow-inputs.mjs';
import { IB_OUTPUTS, checkIbParams } from '../../src/core/ib-rule.mjs';
import { Calendar } from '../../src/core/calendar.mjs';
import { LiqSteps, OPT_REPLAY_REASON, MBO_OUTPUTS } from '../../src/core/rule-inputs.mjs';

// Segment resets of pattern/study alerts (sessionOf → segmentStart) follow the exchange calendar, as the engine's do.
installServerCalendar();

export const ALERT_KINDS = ['price', 'bigTrade', 'signal', 'delta', 'volume', 'imbalance', 'pattern', 'drawing', 'study'];
/** Bar values a study alert's input may read (the server's time bars carry these). */
const STUDY_SOURCES = ['close', 'open', 'high', 'low', 'hl2', 'hlc3', 'ohlc4', 'volume', 'delta', 'trades', 'orders'];
const ID = /^[A-Za-z0-9_-]{1,40}$/;
/** Option panes a study alert can read (value comparisons): pane → its outputs (rule-inputs OPT_OUTPUTS). */
export const OPTION_ALERT_STUDIES = { 'opt:volume': { label: 'Call/Put Volume', outputs: [['callVolume', 'Call volume'], ['putVolume', 'Put volume']] }, 'opt:oi': { label: 'Call/Put OI (RT)', outputs: [['callOi', 'Call open interest'], ['putOi', 'Put open interest']] },
  'opt:summary': { label: 'Option Summary (classic)', outputs: [['summary', 'Net ÷ gross classic GEX']] }, 'opt:gex': { label: 'Summary GEX history (classic)', outputs: [['gex', 'Net classic GEX ($ per 1 %)']] } };
/** The Initial Balance study as a study alert's study (DEFINITIONS R3): its levels, settings { session, minutes, multiple }. */
export const IB_ALERT_STUDY = 'ib:levels';
const IB_ALERT_DEF = { label: 'Initial Balance', input: 'bars', outputs: Object.entries(IB_OUTPUTS).map(([k, v]) => [k, v[0]]) };
const MAX_INPUT_DEPTH = 3;
/**
 * A study alert's input study (DEFINITIONS R4): { study, p, out, input? } — another study's output as the input series,
 * up to three deep; the innermost may read a bar value (p.src). Throws with the reason.
 */
function readStudyInput(x, depth = 1) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) throw Error('The input study must be { study, p, out }');
  if (depth > MAX_INPUT_DEPTH) throw Error('A study alert reads at most ' + MAX_INPUT_DEPTH + ' studies of studies');
  if (x.mbo !== undefined) return { mbo: readMboInput(x.mbo) }; // an MBO-derived input series (DEFINITIONS B3)
  const def = studyDef(x.study); if (!def) throw Error('Unknown input study ' + x.study);
  const sp = x.p && typeof x.p === 'object' ? { ...x.p } : {}, src = sp.src; delete sp.src;
  const errs = checkStudyParams(x.study, sp); if (errs.length) throw Error(def.label + ': ' + errs.join('; '));
  const outs = def.outputs.map(o => o[0]), out = x.out ?? outs[0]; if (!outs.includes(out)) throw Error('Input output must be one of ' + outs.join(', '));
  if (src !== undefined && (def.input !== 'series' || !STUDY_SOURCES.includes(src))) throw Error('The innermost input study reads a bar value (' + STUDY_SOURCES.join(', ') + ')');
  if (x.input !== undefined && x.input !== null && def.input !== 'series') throw Error(def.label + ' uses the bars, not an input series');
  return { study: x.study, p: src !== undefined ? { ...sp, src } : sp, out, ...(x.input ? { input: readStudyInput(x.input, depth + 1) } : {}) };
}
/**
 * An MBO-derived input (DEFINITIONS B3; F08.02 chart inputs `mbo:<output>[:<kind>]`): { f, p } — the Pattern Builder MBO part,
 * signals booked per bar as known at the bar's end. Throws with the reason.
 */
function readMboInput(m) {
  if (!m || typeof m !== 'object' || Array.isArray(m) || typeof m.f !== 'string' || !Object.prototype.hasOwnProperty.call(MBO_OUTPUTS, m.f)) throw Error('The MBO-derived input must be { f: one of ' + Object.keys(MBO_OUTPUTS).join(', ') + ' }');
  const p = m.p && typeof m.p === 'object' && !Array.isArray(m.p) ? { ...m.p } : {};
  return { f: m.f, p };
}
/** The Pattern Builder part of an input study ({ k: 'study', … in }) or of an MBO-derived input ({ k: 'mbo', f, p }). */
const inputNode = x => x.mbo ? { k: 'mbo', f: x.mbo.f, p: { ...x.mbo.p }, off: 0 } : ({ k: 'study', s: x.study, p: x.p || {}, out: x.out, off: 0, ...(x.input ? { in: inputNode(x.input) } : {}) });
/** A replay market's data clock in ms: its replay clock, else its last print; Infinity when neither is known. */
function replayClockMs(market) {
  const c = typeof market.replayClock === 'function' ? Number(market.replayClock()) : NaN;
  if (Number.isFinite(c) && c > 0) return c;
  return market.stats?.lastTime > 0 ? market.stats.lastTime / 1000 : Infinity;
}
/** An option series with only the rows at or before `capMs` (t in ms); null stays null. */
export function capOptionSeries(series, capMs) {
  if (!series || !Array.isArray(series.rows) || !(capMs < Infinity)) return series ?? null;
  const it = series.fields.indexOf('t'); return { ...series, rows: series.rows.filter(r => r[it] <= capMs) };
}
export const OPTION_HOOK_REASON = 'option inputs need the gamma service\'s option series, which is not connected to the alert engine on this desk';
/** The bars of a pattern or study alert: `seconds` (time bars) or `bars` { kind, n } (count bars). Throws with the reason. */
function readAlertBars(p, what) {
  if (p.bars !== undefined && p.bars !== null) return { bars: readAlertBarSpec(p.bars) };
  const seconds = Number(p.seconds);
  if (!Number.isInteger(seconds) || seconds < 10 || seconds > 86400) throw Error(what + ' bars must be whole seconds from 10 to 86400 (or tick, volume, range or delta bars)');
  return { seconds };
}
/** Words for an alert's bars: "60s" or "500T". */
export const alertBarsText = p => p.bars ? alertBarSpecText(p.bars) : p.seconds + 's';
/**
 * The Pattern Builder rule of a study alert (conditions.mjs studyAlertRule), with option panes read as option parts and the
 * provisional choice applied to the study's parts (docs/PATTERN.md#confirmation).
 */
export function studyAlertPattern(p) {
  const rule = studyAlertRule(p), walk = n => {
    if (!n || typeof n !== 'object') return n;
    if (n.k === 'study' && n.s === p.study) {
      if (p.study.startsWith('opt:')) return { k: 'opt', f: n.out, off: n.off || 0 };
      if (p.study === IB_ALERT_STUDY) return { k: 'ib', f: n.out, ...(p.p && Object.keys(p.p).length ? { p: { ...p.p } } : {}), off: n.off || 0, ...(p.prov ? { prov: true } : {}) };
      return { ...n, ...(p.prov ? { prov: true } : {}), ...(p.input ? { in: inputNode(p.input) } : {}) };
    }
    const out = { ...n }; if (Array.isArray(n.args)) out.args = n.args.map(walk); for (const k of ['a', 'b', 'in']) if (n[k]) out[k] = walk(n[k]);
    return out;
  };
  return { ...rule, expr: walk(rule.expr) };
}
/** The checked-in exchange calendar (data/calendar; sessions step 10b): the one the server installs (exchange-calendar.mjs, server residuals), or null. */
let deskCalendar;
export function serverCalendar() {
  if (deskCalendar === undefined) deskCalendar = installServerCalendar().calendar ?? null;
  return deskCalendar;
}

/** A market id's form: `<source>|EX:SYM` — a source id (built-in or adapter, docs/ADAPTERS.md) or a replay group. */
export const MARKET_ID = /^([a-z][a-z0-9-]{1,31})\|[A-Z0-9]{2,10}:[A-Za-z0-9 ._/-]{1,40}$/;
export const BUILTIN_SOURCES = ['rithmic', 'sim', 'schwab'];
/**
 * Validate and normalise a rule from a client. Throws with a readable message. `isSource(id)` says whether a source id is
 * registered on this desk (DEFINITIONS B5; default: the built-in sources only); `anySource` keeps a saved rule of a source
 * that is not registered now (load: such a rule stays saved, it simply has no market).
 */
export function normaliseRule(input, { isSource = id => BUILTIN_SOURCES.includes(id), anySource = false } = {}) {
  const r = input || {};
  if (!ALERT_KINDS.includes(r.kind)) throw Error('Unknown alert type');
  const mm = typeof r.market === 'string' ? MARKET_ID.exec(r.market) : null, src = mm?.[1] ?? '';
  if (!mm || !(/^replay-\d{1,9}$/.test(src) || anySource || isSource(src))) throw Error(mm && !src.startsWith('replay-') ? 'Alerts need an instrument of a registered source: ' + src + ' is not a registered source on this desk' : 'Alerts need a live or simulated instrument (or a replay, by opt-in)');
  const replay = r.market.startsWith('replay-');
  if (replay && r.replay !== true) throw Error('Alerts need a live or simulated instrument; an alert on a replay is made only on purpose, from the replay chart (replay opt-in)');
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
      params = { ruleId: p.ruleId, ...readAlertBars(p, 'Pattern'), ...(p.intrabar === true ? { intrabar: true } : {}) }; break;
    }
    case 'drawing': {
      const kind = shapeKind(p.shape); if (!kind) throw Error('This drawing cannot carry an alert (lines, rays, rectangles, channels and vertical lines can)');
      const need = p.shape === 'channel' ? 3 : p.shape === 'hline' || p.shape === 'hray' || p.shape === 'vline' ? 1 : 2;
      if (!Array.isArray(p.points) || p.points.length < need || p.points.length > 3) throw Error('The drawing needs ' + need + ' point' + (need > 1 ? 's' : ''));
      const points = p.points.slice(0, need).map(q => { const time = Number(q?.time), tick = Number(q?.tick); if (!Number.isFinite(time) || !Number.isFinite(tick)) throw Error('Drawing points need a time and a price'); return { time, tick }; });
      if (!Object.prototype.hasOwnProperty.call(DRAWING_CONDITIONS[kind], p.condition)) throw Error('Condition must be one of ' + Object.keys(DRAWING_CONDITIONS[kind]).join(', '));
      params = { shape: p.shape, points, extend: !!p.extend, condition: p.condition, rearmTicks: Math.round(num(p.rearmTicks ?? 0, 'Re-arm distance')), drawingId: String(p.drawingId || '').slice(0, 64), label: String(p.label || '').slice(0, 80) };
      if (params.rearmTicks > 1000) throw Error('Re-arm distance is at most 1000 ticks');
      break;
    }
    case 'study': {
      const opt = typeof p.study === 'string' && Object.prototype.hasOwnProperty.call(OPTION_ALERT_STUDIES, p.study), ib = p.study === IB_ALERT_STUDY;
      const def = opt ? OPTION_ALERT_STUDIES[p.study] : ib ? IB_ALERT_DEF : studyDef(p.study); if (!def) throw Error('Unknown study ' + p.study);
      const sp = p.p && typeof p.p === 'object' ? { ...p.p } : {}, src = sp.src; delete sp.src;
      if (opt && Object.keys(sp).length) throw Error(def.label + ' has no settings');
      const errs = opt ? [] : ib ? checkIbParams(sp) : checkStudyParams(p.study, sp); if (errs.length) throw Error(def.label + ': ' + errs.join('; '));
      const input = p.input !== undefined && p.input !== null ? readStudyInput(p.input) : null;
      if (input && (opt || ib || def.input !== 'series')) throw Error(def.label + ' uses the bars, not an input series: it cannot read another study');
      if (input && src !== undefined) throw Error('Give the input as a bar value or as another study, not both');
      if (src !== undefined && (def.input !== 'series' || !STUDY_SOURCES.includes(src))) throw Error('Study input must be a bar value (' + STUDY_SOURCES.join(', ') + '); a study of another chart study cannot be an alert');
      const outs = def.outputs.map(o => o[0]), out = p.out ?? outs[0];
      if (!outs.includes(out)) throw Error('Output must be one of ' + outs.join(', '));
      if (!Object.prototype.hasOwnProperty.call(STUDY_CONDITIONS, p.condition)) throw Error('Condition must be one of ' + Object.keys(STUDY_CONDITIONS).join(', '));
      const subject = p.subject === 'value' ? 'value' : 'price';
      if (opt && subject !== 'value') throw Error(def.label + ' is not a price: compare its value with a threshold');
      if ((p.condition === 'inside' || p.condition === 'outside') && (subject !== 'price' || !outs.includes(p.upper) || !outs.includes(p.lower))) throw Error('Inside / outside need the band\'s upper and lower outputs (price against the band)');
      params = { study: p.study, p: src !== undefined ? { ...sp, src } : sp, out, subject, condition: p.condition, value: subject === 'value' ? num(p.value ?? 0, 'Threshold', -1e12) : 0, upper: p.upper ?? null, lower: p.lower ?? null, ...readAlertBars(p, 'Study'), label: String(p.label || '').slice(0, 80),
        ...(p.prov === true ? { prov: true } : {}), ...(p.intrabar === true ? { intrabar: true } : {}), ...(input ? { input } : {}) };
      // The rule it evaluates must be valid (e.g. a provisional output needs the provisional choice).
      const check = validateRule(studyAlertPattern(params)); if (!check.ok) throw Error(check.errors.map(e => e.message).join('; '));
      break;
    }
  }
  if (['delta', 'volume'].includes(r.kind) && params.windowSec > 3600) throw Error('Window is at most 3600 s');
  const id = r.id && ID.test(r.id) ? r.id : 'a' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  return { id, market: r.market, kind: r.kind, params, enabled: r.enabled !== false, repeat: r.repeat === 'once' ? 'once' : 'cooldown', cooldownSec: Math.min(86400, Math.max(0, Number(r.cooldownSec ?? 60) || 0)), note: String(r.note || '').slice(0, 200), created: r.created || Date.now(), ...(replay ? { replay: true } : {}) };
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
  /**
   * patterns: the saved-rule store ({ get(id), ruleOf(id) }) used by pattern alerts. optionSeries(marketId): the gamma
   * service's option series for a market (its result's `series`), or null; absent → option inputs are refused. calendar:
   * an exchange Calendar for rule sessions and windows (default the checked-in one; null: the weekday session table).
   */
  constructor(runtime, { onFire = () => {}, onChange = () => {}, patterns = null, replayGate = () => null, optionSeries = null, calendar, isSource = null, orderMirror = null } = {}) {
    this.isSource = typeof isSource === 'function' ? isSource : id => BUILTIN_SOURCES.includes(id); // registered sources (DEFINITIONS B5)
    this.orderMirror = typeof orderMirror === 'function' ? orderMirror : null; // Deep Delta "Order": the market's per-order feed (DEFINITIONS B1)
    this.patterns = patterns; this.replayGate = replayGate; // replayGate(marketId) → { playing, epoch } for a replay market
    this.optionSeries = typeof optionSeries === 'function' ? optionSeries : null; this.calendar = calendar === undefined ? serverCalendar() : calendar;
    this.warned = new Set(); // rules whose inputs were reported unavailable (once each)
    this.path = join(runtime, 'desk', 'alerts.json'); this.logPath = join(runtime, 'desk', 'alerts-log.ndjson');
    this.rules = []; this.state = new Map(); this.log = []; this.onFire = onFire; this.onChange = onChange; this.seq = 0;
    this.pending = new Set(); // background writes started by evaluate(): alert-log appends, once-rule saves
  }
  /** Keep a background write until it settles (see idle). */
  track(p) { this.pending.add(p); p.then(() => this.pending.delete(p), () => this.pending.delete(p)); return p; }
  /** Resolves when every background write started so far (and any it started) has finished — before the runtime folder is closed or removed. */
  async idle() { while (this.pending.size) await Promise.allSettled([...this.pending]); }
  async load() {
    try { const data = JSON.parse(await readFile(this.path, 'utf8')); this.rules = (data.rules || []).map(r => { try { return normaliseRule(r, { anySource: true }); } catch { return null; } }).filter(Boolean); } catch { /* none yet */ }
    this.log = await readLogTail(this.logPath, 300);
  }
  async save() {
    await mkdir(join(this.path, '..'), { recursive: true });
    const temp = this.path + '.' + process.pid + '.tmp';
    await writeFile(temp, JSON.stringify({ version: 1, rules: this.rules }, null, 2)); await rename(temp, this.path);
    this.onChange(this.rules);
  }
  async upsert(input) {
    const rule = normaliseRule(input, { isSource: this.isSource }), i = this.rules.findIndex(r => r.id === rule.id);
    if (rule.kind === 'pattern' && !this.patterns?.get(rule.params.ruleId)) throw Error('Unknown pattern rule');
    // Option inputs: refused while the gamma service is not connected to this engine. Replays read the series built from the
    // replay day's captures at or before the replay clock (residuals-final item 3; gex.mjs replaySeriesNow).
    const ruleObj = rule.kind === 'pattern' ? this.patterns.ruleOf(rule.params.ruleId) : rule.kind === 'study' ? studyAlertPattern(rule.params) : null;
    if (ruleObj && validateRule(ruleObj, id => this.patterns?.ruleOf(id)).needs.has('options')) {
      if (!this.optionSeries) throw Error('Alert not saved: ' + OPTION_HOOK_REASON);
    }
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
      // New rule, or the market object was replaced (instrument removed and re-added; a replay rebuilt): start from now.
      if (!st || st.market !== market) { st = this.initial(rule, market); this.state.set(rule.id, st); continue; }
      this.followInserts(market, st);
      // Replay: only paced playback fires; a seek, step or rebuild re-baselines at the position it reached (nothing it applied fires).
      if (market.replayClock) {
        const gate = this.replayGate(rule.market) || { playing: false, epoch: -1 };
        if (!gate.playing || gate.epoch !== st.epoch) { st.epoch = gate.epoch; this.advance(rule, market, st, true, market.replayClock()); continue; }
      }
      const now = market.replayClock ? market.replayClock() : nowMs; // cooldown in replay time on a replay
      if (st.cooldownUntil && now < st.cooldownUntil) { this.advance(rule, market, st, false, now); continue; }
      const found = this.check(rule, market, st, now), hits = Array.isArray(found) ? found : found ? [found] : [];
      // Several occurrences in one pass: all fire without a cooldown, otherwise the first (cooldown starts).
      for (const hit of (rule.repeat === 'cooldown' && rule.cooldownSec === 0 ? hits : hits.slice(0, 1))) void this.track(this.fire(rule, market, hit, st, nowMs, now));
    }
  }
  initial(rule, market) {
    const t = market.tape;
    const st = { market, insertSeq: market.insertSeq, cursor: t.length, last: t.length ? t.tick[t.length - 1] : null, signalVersion: market.signals.version, barStart: -1, firedRuns: new Set(), cooldownUntil: 0, armed: true,
      armedUs: dataTime(market), bars: null, seen: '', epoch: market.replayClock ? (this.replayGate(rule.market)?.epoch ?? -1) : undefined, watch: null };
    if (rule.kind === 'drawing') { st.watch = new DrawingWatch(rule.params); if (t.length) for (let i = t.length - 1; i >= 0; i--) if (!(t.flags[i] & FLAG.CANCELLED)) { st.watch.step(t.time[i], t.tick[i]); break; } } // the state at arming
    return st;
  }
  /** History back-fill inserts rows into the tape: positions at/after the insert shift, so the cursor moves with them (no alerts on the past). */
  followInserts(market, st) {
    if (st.insertSeq === market.insertSeq) return;
    for (const ins of market.insertLog) if (ins.seq > st.insertSeq && ins.index <= st.cursor) st.cursor += ins.count;
    st.insertSeq = market.insertSeq; st.cursor = Math.min(st.cursor, market.tape.length);
  }
  /**
   * During cooldown keep cursors moving so the backlog is not alerted afterwards. rebase (a replay seek / step / rebuild):
   * the conditions start over from the position reached (the state there is established without firing).
   */
  advance(rule, market, st, rebase = false, now = Date.now()) {
    const t = market.tape;
    if (rule.kind === 'drawing') {
      if (rebase) { st.watch = new DrawingWatch(rule.params); for (let i = t.length - 1; i >= 0; i--) if (!(t.flags[i] & FLAG.CANCELLED)) { st.watch.step(t.time[i], t.tick[i]); break; } } // the state at the new position, established without firing
      else for (let i = st.cursor; i < t.length; i++) if (!(t.flags[i] & FLAG.CANCELLED)) st.watch.step(t.time[i], t.tick[i]); // cooldown: follow the prints, alert none
    }
    st.cursor = t.length; st.last = t.length ? t.tick[t.length - 1] : st.last; st.signalVersion = market.signals.version;
    if (rebase) { st.armedUs = dataTime(market); st.judgedThrough = null; st.armed = false; } // a rolling condition that holds after a seek must clear first
    if (rule.kind === 'pattern' || rule.kind === 'study') this.patternHits(rule, market, st, now); // bars completing (or first true intrabar) during the cooldown (or a seek) are marked seen, not alerted later
  }
  /**
   * Completed-bar hits of a pattern alert that have not fired yet (marked as fired here).
   * Recomputed only when a bar completes, the tape is revised (history insert) or the rule changes.
   * Bars: time bars of `seconds` (complete once the data time reaches their end) or count bars `bars` (complete when the
   * next bar has started). With `intrabar`, the forming bar is also judged as if it ended now (at most once per second and
   * only when new data arrived); its first true fires once, labelled provisional, and that bar never fires again.
   */
  patternHits(rule, market, st, nowMs = Date.now()) {
    const p = rule.params, study = rule.kind === 'study';
    // A study alert's rule is built from its condition (studyAlertPattern): the same evaluation as a pattern rule on that study.
    const saved = study ? (st.studyRule ??= { name: studyAlertName(rule), revision: 1, rule: studyAlertPattern(p) }) : this.patterns?.get(p.ruleId);
    if (!saved || saved.invalid || market.historyState === 'loading') return [];
    const count = Boolean(p.bars);
    if (!st.bars || (!count && st.bars.sessionStart !== market.sessionStart)) st.bars = count ? alertBarBuilder(p.bars, market.sessionStart, gridBands(market.inst)) : new TimeBarBuilder(p.seconds, market.sessionStart);
    const revision = market.insertSeq + ':' + (market.correctionSeq || 0); // history inserts and trade corrections rebuild the bars
    st.bars.update(market.tape, revision);
    const ruleObj = study ? saved.rule : this.patterns.ruleOf(p.ruleId), barsText = alertBarsText(p);
    if (st.ordersRev !== saved.revision) { st.ordersRev = saved.revision; st.readsOrders = validateRule(ruleObj, id => this.patterns?.ruleOf(id)).needs.has('orders'); }
    const ctx = this.ruleContext(rule, market, st, p, revision, st.readsOrders);
    let done = count ? st.bars.completed() : st.bars.completed(dataTime(market));
    // Deep Delta "Order" (DEFINITIONS B1): a bar is judged once the order feed's rows are final through its end.
    if (ctx.orders && done) { const through = ctx.orders.through, endOf = i => count ? st.bars.bars[i + 1]?.start : st.bars.bars[i].start + p.seconds * 1e6; while (done > 0 && !(endOf(done - 1) - 1 <= through)) done--; }
    const key = done + ':' + revision + ':' + saved.revision;
    const out = [];
    if (key !== st.seen && done) {
      st.seen = key;
      const bars = st.bars.bars.slice(0, done);
      const { values, notes } = evaluateRule(ruleObj, bars, { ...ctx, ...(count ? { barEnds: st.bars.ends(done) } : {}) });
      this.reportNotes(rule, notes);
      for (const i of ruleHits(ruleObj, values, 1)) {
        const b = bars[i], end = count ? st.bars.bars[i + 1].start : b.start + p.seconds * 1e6;
        if (end <= st.armedUs || st.firedRuns.has(b.start)) continue; // only bars completing after the alert was armed; each bar once
        // A bar is judged when it completes. A later revision of an already-completed bar (a trade
        // correction or history insert) never fires it afterwards: alerts are not issued in hindsight.
        if (st.judgedThrough != null && b.start <= st.judgedThrough) continue;
        st.firedRuns.add(b.start);
        out.push(study ? { tick: b.close, time: b.start, message: `${market.inst.symbol} ${saved.name} on the ${barsText} bar ${new Date(b.start / 1000).toISOString().slice(11, 19)} UTC, close ${formatTick(market.inst, b.close)}`, detail: { condition: p.condition, bar: b.start, close: b.close } }
          : { tick: b.close, time: b.start, message: `${market.inst.symbol} pattern "${saved.name}" (rev ${saved.revision}) on the ${barsText} bar ${new Date(b.start / 1000).toISOString().slice(11, 19)} UTC, close ${formatTick(market.inst, b.close)}` });
      }
      if (st.firedRuns.size > 5000) st.firedRuns = new Set([...st.firedRuns].slice(-1000));
      st.judgedThrough = bars.length ? bars[bars.length - 1].start : st.judgedThrough ?? null;
    }
    // Intrabar first true (opt-in): the forming bar judged on the data so far; provisional by construction.
    const all = st.bars.bars, n = all.length;
    if (p.intrabar && n > done && n) {
      const forming = all[n - 1], dataKey = market.tape.length + ':' + revision + ':' + (market.signals?.version ?? 0) + ':' + saved.revision;
      if (forming.start >= st.armedUs && !st.firedRuns.has(forming.start) && dataKey !== st.intraKey && nowMs - (st.intraAt || 0) >= 1000) {
        st.intraKey = dataKey; st.intraAt = nowMs;
        // The forming bar's end: the data time + 1 µs (DEFINITIONS R7), so signals known so far count in it (time bars: start + period).
        const bars = all.slice(0, n), ends = count ? [...st.bars.ends(n - 1), dataTime(market) + 1] : undefined;
        const { values } = evaluateRule(ruleObj, bars, { ...ctx, ...(ends ? { barEnds: ends } : {}) });
        const i = n - 1, edgeOk = ruleObj.trigger !== 'edge' || values[i - 1] !== true;
        if (values[i] === true && edgeOk) {
          st.firedRuns.add(forming.start);
          out.push({ tick: forming.close, time: forming.start, provisional: true, message: `PROVISIONAL intrabar: ${market.inst.symbol} ${study ? saved.name : 'pattern "' + saved.name + '" (rev ' + saved.revision + ')'} on the forming ${barsText} bar ${new Date(forming.start / 1000).toISOString().slice(11, 19)} UTC, last ${formatTick(market.inst, forming.close)} (the bar is not complete)`,
            detail: { provisional: true, intrabar: true, bar: forming.start, last: forming.close, ...(study ? { condition: p.condition } : {}) } });
        }
      }
    }
    return out;
  }
  /**
   * What a rule reads on this market (docs/PATTERN.md#alerts): sessions and windows from the exchange calendar, the tape,
   * signals, MBO state, heat columns (liquidity flow, cached per alert) and the option series.
   */
  ruleContext(rule, market, st, p, revision, readsOrders = false) {
    const exchange = market.inst.exchange, sk = sessionKey(exchange, market.inst.root || market.inst.symbol), cal = this.calendar, memo = st.sessionMemo ??= new Map();
    const sessionOf = start => { // the session start (ms) of a bar start (µs), calendar rules as the desk's pages use them
      const minute = Math.floor(start / 60e6); let v = memo.get(minute);
      if (v === undefined) { const ms = start / 1000; v = cal ? cal.sessionStart(sk, ms, plainSessionStart(sk, ms)) : segmentStart(sk, ms); memo.set(minute, v); if (memo.size > 50000) memo.clear(); } // sk: grains / YM session group
      return v;
    };
    const coarse = market.coarse, liq = st.liq ??= new Map();
    // A replay's series is capped again at the market's data clock here (no future data even if the hook's copy is newer).
    const replay = rule.market.startsWith('replay-'), series = this.optionSeries ? capOptionSeries(this.optionSeries(rule.market), replay ? replayClockMs(market) : Infinity) : null;
    return { periodUs: p.bars ? undefined : p.seconds * 1e6, tickSize: market.inst.tickSize, tape: market.tape, exchange, root: market.inst.root || null, sessionOf, toTick: price => toTick(market.inst, price),
      signals: [...market.signals.list].sort((a, b) => a.time - b.time), resolveRule: id => this.patterns?.ruleOf(id), calendar: cal,
      mbo: market.mbo?.state === 'ready', heat: coarse && coarse.columns?.length ? { columns: coarse.columns, base: coarse.base } : null, tapeRevision: revision,
      liqSteps: depth => { let x = liq.get(depth); if (!x) liq.set(depth, x = new LiqSteps(depth)); return x; },
      optionSeries: series ?? null, optionReason: !this.optionSeries ? 'unavailable: ' + OPTION_HOOK_REASON : replay && !series ? OPT_REPLAY_REASON : undefined,
      // Residuals batch: the 11a flow studies read the Market through an adapter (its trackers advance incrementally); TD Regime replays per alert.
      mboByTime: true, market: serverFlowMarket(market), regimeReplay: prov => { const r = st.regime ??= {}; return r[prov ? 1 : 0] ??= new RegimeReplay(tMs => sessionOf(tMs * 1000), { bands: gridBands(market.inst) }); },
      // Deep Delta "Order" (DEFINITIONS B1): the hub's per-order feed for this market, asked for while the alert reads it.
      ...(readsOrders ? this.ordersFor(rule.market) : {}) };
  }
  /** The order-feed part of a rule context: { orders } (an OrderMirror) or { ordersReason }. */
  ordersFor(marketId) {
    const mirror = this.orderMirror ? this.orderMirror(marketId) : null;
    return mirror ? { orders: mirror } : { orders: null, ordersReason: this.orderMirror ? 'unavailable: the per-order MBO feed of this market is not available (no MBO book)' : 'unavailable: the per-order MBO feed is not connected to the alert engine on this desk' };
  }
  /** Say once per rule (desk log) why one of its inputs is unavailable on its market: it cannot fire on that input. */
  reportNotes(rule, notes) {
    for (const note of notes || []) if (/^unavailable/.test(note) && !this.warned.has(rule.id + note)) { this.warned.add(rule.id + note); console.warn('[alerts] ' + rule.id + ' (' + rule.market + '): ' + note); }
  }
  check(rule, market, st, now = Date.now()) {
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
      case 'pattern': case 'study': return this.patternHits(rule, market, st, now);
      case 'drawing': {
        const hits = [], w = st.watch, label = p.label || p.shape;
        for (let i = st.cursor; i < t.length; i++) {
          if (t.flags[i] & FLAG.CANCELLED) continue; // a cancelled print counts for nothing
          const h = w.step(t.time[i], t.tick[i]);
          if (h) hits.push({ tick: t.tick[i], time: t.time[i], message: `${inst.symbol} ${label}: ${h.text} at ${formatTick(inst, t.tick[i])}` + (h.level != null ? ` (line ${formatTick(inst, Math.round(h.level))})` : h.lo != null ? ` (${formatTick(inst, Math.ceil(h.lo))}–${formatTick(inst, Math.floor(h.hi))})` : ''), detail: { condition: h.condition, ...(h.level != null ? { level: h.level } : {}), ...(h.lo != null ? { lo: h.lo, hi: h.hi } : {}), drawingId: p.drawingId || null } });
        }
        st.cursor = t.length;
        return hits;
      }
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
  /**
   * The event record (inspectable: alerts panel → a fired alert; runtime/desk/alerts-log.ndjson): when it fired (wall and
   * data time), where, what the rule was (kind and settings as they were), what was seen (detail), live or replay.
   */
  async fire(rule, market, hit, st, nowMs, dataNow = nowMs) {
    const event = { id: 'e' + nowMs.toString(36) + (++this.seq), rule: rule.id, kind: rule.kind, market: rule.market, symbol: market.inst.symbol, time: hit.time, firedAt: nowMs, tick: hit.tick, price: formatTick(market.inst, hit.tick), message: (market.replayClock ? 'REPLAY ' : '') + hit.message, note: rule.note,
      replay: !!market.replayClock, params: rule.params, repeat: rule.repeat, cooldownSec: rule.cooldownSec, ...(hit.detail ? { detail: hit.detail } : {}), ...(hit.provisional ? { provisional: true } : {}) };
    this.log.push(event); if (this.log.length > 300) this.log.splice(0, this.log.length - 300);
    if (rule.repeat === 'once') { rule.enabled = false; void this.track(this.save().catch(() => {})); } else st.cooldownUntil = dataNow + rule.cooldownSec * 1000;
    this.onFire(event);
    try { await mkdir(join(this.logPath, '..'), { recursive: true }); await appendFile(this.logPath, JSON.stringify(event) + '\n'); } catch { /* log is best effort */ }
  }
}

/** A study alert's words, e.g. 'RSI 14: value crosses above 70'. */
export function studyAlertName(rule) {
  const p = rule.params, def = OPTION_ALERT_STUDIES[p.study] || (p.study === IB_ALERT_STUDY ? IB_ALERT_DEF : studyDef(p.study)), out = def?.outputs.find(o => o[0] === p.out)?.[1] || p.out;
  const settings = Object.entries(p.p || {}).filter(([k]) => k !== 'src').map(([, v]) => v).join(' ');
  const of = x => x.mbo ? 'MBO-derived ' + (MBO_OUTPUTS[x.mbo.f]?.[0] || x.mbo.f).toLowerCase() + (x.mbo.p?.kind ? ' (' + x.mbo.p.kind + ')' : '') : (studyDef(x.study)?.label || x.study) + (x.input ? ' of ' + of(x.input) : x.p?.src ? ' of ' + x.p.src : '');
  const what = (p.label || (def?.label || p.study) + (settings ? ' ' + settings : '') + (p.out !== def?.outputs[0][0] ? ' ' + out : '')) + (p.input ? ' of ' + of(p.input) : '') + (p.prov ? ' (provisional values)' : '');
  const cond = STUDY_CONDITIONS[p.condition]?.toLowerCase() || p.condition;
  return p.subject === 'value' ? what + ': value ' + cond + ' ' + p.value : p.condition === 'inside' || p.condition === 'outside' ? 'close ' + cond + ' of ' + what : 'close ' + cond + ' ' + what;
}
/** The market's latest data time (µs): last trade, quote or statistic, whichever is later. */
function dataTime(market) {
  const t = market.tape;
  return Math.max(t.length ? t.time[t.length - 1] : 0, market.bbo?.time || 0, market.stats?.lastTime || 0);
}

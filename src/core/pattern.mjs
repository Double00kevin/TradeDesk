// Pattern rules: a versioned, typed expression tree evaluated on completed bars, shared by the
// browser (Pattern Builder, backtest statistics) and the desk server (pattern alerts).
//
// A rule: { version: 1, name, expr, trigger: 'every' | 'edge', costs? } (costs: simulated-cost settings, below). Nodes ({ k: kind, ... }):
//   numbers  num {v}                     a constant (ticks, contracts, percent… as the input uses)
//            price {v}                   a price, converted to ticks for the instrument
//            field {f, off}              a bar value `off` bars ago (0 = the bar being evaluated)
//            study {s, p, off, out?, in?} ema/sma {length, src} · highest/lowest {length, src} ·
//                                        vwap {band} · cvd · sessionHigh/sessionLow/sessionOpen ·
//                                        priorHigh/priorLow/priorClose (previous session) ·
//                                        every study-library study (studylib.mjs: RSI, MACD, ATR,
//                                        Bollinger…): `out` picks one of its outputs (default the
//                                        first); `in` is any number-valued rule part used as the
//                                        input series of a series study (a study of a study, of
//                                        arithmetic, of delta…) instead of p.src
//            math {op, a, b}             + − × ÷ min max (b omitted for abs / neg)
//            cross {dir, a, b}           a crosses above/below b on this bar
//            dd {p, range, out, off}     Deep Delta (src/core/deepdelta.mjs, the chart/DOM calculation):
//                                        p {mode: classic|ranges, input: volume|aggregate|trades,
//                                        ranges: up to four {enabled, min, max}}; range: the 1-based
//                                        range read (ranges mode); out: delta · buy · sell · unknown
//                                        (unknown aggressor side) · max / min (running delta in the
//                                        bar). Volume/aggregate in contracts, trades as a count.
//   booleans cmp {op, a, b}              > ≥ < ≤ = ≠ on numbers
//            flow {f, p, off}            stackedBuy/stackedSell {rows, ratio, minVolume} ·
//                                        unfinishedHigh/unfinishedLow · signal {kind, minSize}
//            and/or {args}  not {a}      composition, nested to any depth
//            rule {id}                   another saved rule (cycles are refused)
//   step 7b (docs/PATTERN.md; src/core/rule-inputs.mjs):
//   numbers  fp {f, p, off}              footprint cells: imbalance rows / stacks (diagonal or same price, zero policy),
//                                        dominant rows, filtered volume / delta, POC (rows, size filter)
//            stat {f, p, off}            bar statistics grid: no-side volume, duration, rates, averages, buy ÷ sell, COT, session totals
//            mbo {f, p, off}             order-flow signals as known: iceberg / stop-run contracts booked per bar and per session,
//                                        signal counts by kind and evidence (icebergs need market-by-order data)
//            liq {f, p, off}             liquidity added / removed near the inside (heat columns; approximate)
//            opt {f, off}                option panes: call / put volume and OI, Option Summary, Summary GEX (live series)
//            time {f, off}               minutes since the session / RTH open, to the close; bar number in the session
//   booleans when {w, p}                 session / calendar windows: RTH, overnight, a time window, a preset segment, weekdays,
//                                        early-close dates, holiday halts (exchange calendar)
//   study parts also take TradeDesk's own studies (ownstudies.mjs); `prov: true` reads provisional outputs (docs/PATTERN.md#confirmation)
//   residuals batch (docs/DEFINITIONS.md#residuals-pattern2; src/core/flow-inputs.mjs, src/core/ib-rule.mjs):
//            study parts take the step-11a own flow studies (OWN_FLOW_STUDIES; ctx.market, mapped by bar ends; R1)
//   numbers  regime {f, prov?}           TD Regime (E20) per-bar causal replay: class indicators (1/0) or the minute's d / u / v (R2)
//            ib {f, p, off, prov?}       Initial Balance high / low / range / mid / extensions as known at the bar's end (R3)
//
// Unavailable values are null, never 0: before warm-up, a missing input (a history bar
// without aggressor sides or footprint, no prior session yet), division by zero. Arithmetic
// and comparisons with null give null; and/or use three-valued logic (false AND null = false,
// true OR null = true); a bar matches only when the rule is exactly true. Rules see only
// completed bars, and every input at bar i uses bars ≤ i — nothing repaints once a bar closes.

import { sma, ema, vwap, cvd, unfinished, highest, lowest, poc } from './indicators.mjs';
import { imbalances } from './orderflow.mjs';
import { STUDYLIB, OWN_STUDIES, OWN_FLOW_STUDIES, REGISTER_STUDIES, RULE_STUDIES, RUNTIME_STUDIES, studyDef, checkStudyParams, studyParams, computeStudy, outputUnit, needsPriceInput, VARIANT_PARAMS } from './studylib.mjs';
import { provisionalOf, FP_OUTPUTS, FP_PARAMS, checkFpParams, fpValue, fpSettings, STAT_OUTPUTS, statSeries, MBO_OUTPUTS, MBO_KINDS, MBO_BASES, MBO_REASON, mboNeedsBook, mboSeries,
  LIQ_OUTPUTS, LIQ_REASON, LiqSteps, liqSeries, OPT_OUTPUTS, OPT_NONE_REASON, optSeries, WHEN_KINDS, TIME_OUTPUTS, CAL_REASON, checkWhen, SessionClock, whenAt, timeAt, mboCoverage } from './rule-inputs.mjs';
import { flowSeries, flowRefusal, flowBasis, flowBasisNote, REGIME_OUTPUTS, RegimeReplay, regimeValue } from './flow-inputs.mjs';
import { IB_OUTPUTS, IB_DEFAULTS, checkIbParams, ibStates, ibValue } from './ib-rule.mjs';
import { deepDelta, DEEPDELTA_INPUTS, DEEPDELTA_UNITS, DEEPDELTA_VERSION, ORDER_UNIT_REASON } from './deepdelta.mjs';

export const PATTERN_VERSION = 1;
export const MAX_OFFSET = 500, MAX_NODES = 400, MAX_DEPTH = 24, MAX_LENGTH = 1000;

/** Bar values: name → { label, needs: 'aggressor' | 'footprint' | null }. */
export const FIELDS = {
  open: { label: 'Open' }, high: { label: 'High' }, low: { label: 'Low' }, close: { label: 'Close' },
  volume: { label: 'Volume' }, trades: { label: 'Trades' }, range: { label: 'Range (ticks)' }, body: { label: 'Body (close − open, ticks)' },
  closePos: { label: 'Close location in range (0–1)' },
  buy: { label: 'Buy volume (at ask)', needs: 'aggressor' }, sell: { label: 'Sell volume (at bid)', needs: 'aggressor' },
  delta: { label: 'Delta', needs: 'aggressor' }, deltaPct: { label: 'Delta % of volume', needs: 'aggressor' },
  deltaMax: { label: 'Max delta in bar', needs: 'aggressor' }, deltaMin: { label: 'Min delta in bar', needs: 'aggressor' },
  poc: { label: 'Point of control', needs: 'footprint' },
  hl2: { label: 'Median price (high + low) / 2' }, hlc3: { label: 'Typical price (high + low + close) / 3' }, ohlc4: { label: 'Average price (open + high + low + close) / 4' },
  orders: { label: 'Aggressive orders (prints grouped by time and side)' },
};
/** Studies: name → { label, params: {name: [min, max, default]}, src?: true (takes a bar-value source) }. */
export const STUDIES = {
  ema: { label: 'EMA', params: { length: [1, MAX_LENGTH, 20] }, src: true },
  sma: { label: 'SMA', params: { length: [1, MAX_LENGTH, 50] }, src: true },
  highest: { label: 'Highest of last N bars', params: { length: [1, MAX_LENGTH, 20] }, src: true },
  lowest: { label: 'Lowest of last N bars', params: { length: [1, MAX_LENGTH, 20] }, src: true },
  vwap: { label: 'Session VWAP (± σ band)', params: { band: [-5, 5, 0] }, needs: 'footprint' },
  cvd: { label: 'Session cumulative delta', params: {}, needs: 'aggressor' },
  sessionHigh: { label: 'Session high so far', params: {} }, sessionLow: { label: 'Session low so far', params: {} }, sessionOpen: { label: 'Session open', params: {} },
  priorHigh: { label: 'Prior session high', params: {} }, priorLow: { label: 'Prior session low', params: {} }, priorClose: { label: 'Prior session close', params: {} },
  // The study library (one definition for charts, rules and alerts): numeric settings as [min, max, default].
  ...Object.fromEntries(Object.entries(STUDYLIB).map(([id, d]) => [id, { label: d.label, lib: true, params: Object.fromEntries(Object.entries(d.params).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.slice(0, 3)])), src: d.input === 'series', outputs: d.outputs.map(o => o[0]) }])),
  // TradeDesk's own-definition studies (step 11b; ownstudies.mjs), resolved by the same computeStudy (step 7b).
  ...Object.fromEntries(Object.entries(OWN_STUDIES).map(([id, d]) => [id, { label: d.label, lib: true, own: true, params: Object.fromEntries(Object.entries(d.params).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.slice(0, 3)])), src: false, outputs: d.outputs.map(o => o[0]) }])),
  // The step-11a own flow studies (ownflow.mjs; DEFINITIONS R1): they read the market (ctx.market), mapped onto the rule's bars by their ends.
  ...Object.fromEntries(Object.entries(OWN_FLOW_STUDIES).map(([id, d]) => [id, { label: d.label, lib: true, own: true, flow: true, params: Object.fromEntries(Object.entries(d.params).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.slice(0, 3)])), src: false, outputs: d.outputs.map(o => o[0]) }])),
  // Register studies (registerstudies.mjs, chart types lib:td*) and rule-only studies (Dynamic POC) — DEFINITIONS B2, B4.
  ...Object.fromEntries(Object.entries(REGISTER_STUDIES).map(([id, d]) => [id, libEntry(d, { register: true })])),
  ...Object.fromEntries(Object.entries(RULE_STUDIES).map(([id, d]) => [id, libEntry(d)])),
};
/**
 * A rule study's entry: the static table above, or a study registered at runtime by an installed study module
 * ('rt.<tool>.<id>', runtime-studies.mjs; DEFINITIONS B2) — looked up when asked, so modules installed or removed later count.
 * @param {string} id @returns {any}
 */
export function studyOf(id) {
  if (typeof id !== 'string') return null;
  if (Object.prototype.hasOwnProperty.call(STUDIES, id)) return STUDIES[id];
  if (!Object.prototype.hasOwnProperty.call(RUNTIME_STUDIES, id)) return null;
  const d = RUNTIME_STUDIES[id]; let e = runtimeEntries.get(d);
  if (!e) runtimeEntries.set(d, e = libEntry(d, { runtime: true }));
  return e;
}
const runtimeEntries = new WeakMap();
/** Every rule study now (the table and the installed modules' studies), for the editor's list. */
export function ruleStudies() { const out = { ...STUDIES }; for (const id of Object.keys(RUNTIME_STUDIES)) out[id] = studyOf(id); return out; }
/** A study-library-shaped definition as a rule study entry (numeric settings as [min, max, default]). */
function libEntry(d, extra = {}) {
  return { label: d.label, lib: true, ...extra, params: Object.fromEntries(Object.entries(d.params || {}).filter(([, v]) => Array.isArray(v)).map(([k, v]) => [k, v.slice(0, 3)])), src: d.input === 'series', outputs: d.outputs.map(o => o[0]) };
}
/** Order-flow conditions (booleans): name → { label, params }. */
export const FLOWS = {
  // choices (step 7b, F09.03 options; defaults = the earlier rule): compare diagonal | horizontal, zero minimum | skip | any.
  stackedBuy: { label: 'Stacked buy imbalances', params: { rows: [2, 20, 3], ratio: [1.1, 20, 3], minVolume: [0, 1e6, 5] }, choices: { compare: ['diagonal', 'horizontal'], zero: ['minimum', 'skip', 'any'] }, needs: 'footprint' },
  stackedSell: { label: 'Stacked sell imbalances', params: { rows: [2, 20, 3], ratio: [1.1, 20, 3], minVolume: [0, 1e6, 5] }, choices: { compare: ['diagonal', 'horizontal'], zero: ['minimum', 'skip', 'any'] }, needs: 'footprint' },
  unfinishedHigh: { label: 'Unfinished auction at the high', params: {}, needs: 'footprint' },
  unfinishedLow: { label: 'Unfinished auction at the low', params: {}, needs: 'footprint' },
  signal: { label: 'Order-flow signal in the bar', params: { minSize: [0, 1e9, 0] }, kinds: ['any', 'iceberg', 'sweep', 'absorption'] },
};
/**
 * Deep Delta inputs (node {k: 'dd'}): the chart/DOM Deep Delta (src/core/deepdelta.mjs), one range's
 * per-bar output. "Order" (DEFINITIONS B1): resting liquidity added − pulled from the per-order MBO feed (ctx.orders, or the
 * tape's attached feed), each bar ending at the rule's bar end.
 */
export const DD = {
  modes: { classic: 'Classic (all executions)', ranges: 'Size ranges (each its own filter)', bands: 'Magnitude bands of the bar\'s delta (each its own filter)' },
  inputs: { volume: 'Volume (each print, contracts)', aggregate: 'Aggregated orders (same time and side, contracts)', trades: 'Trades (count of prints)', order: 'Order (resting liquidity added − pulled, per-order MBO feed, contracts)' },
  outputs: { delta: 'Net delta', buy: 'Buy-aggressor', sell: 'Sell-aggressor', unknown: 'Unknown side (not in delta)', max: 'Highest running delta in bar', min: 'Lowest running delta in bar' },
  maxRanges: 4, maxSize: 1e7, version: DEEPDELTA_VERSION,
};
/** The chart study's default ranges (1–5, 5–20, 20+, off). */
export const ddDefaultRanges = () => [{ enabled: true, min: 1, max: 5 }, { enabled: true, min: 5, max: 20 }, { enabled: true, min: 20, max: 0 }, { enabled: false, min: 0, max: 0 }];
/** Whether `v` is one of a Deep Delta choice table's own names (never an inherited property such as 'constructor' or '__proto__'). */
const ddChoice = (table, v) => typeof v === 'string' && Object.prototype.hasOwnProperty.call(table, v);
/** The aggressor sides a Deep Delta output counts (running high/low are not counts: none). */
const DD_SIDES = { delta: ['buy', 'sell'], buy: ['buy'], sell: ['sell'], unknown: ['unknown'], max: [], min: [] };
/** A Deep Delta node's size interval [min, max) (max Infinity when open); classic covers every size. */
const ddInterval = n => { if (n.p?.mode === 'classic' || n.p?.mode === 'bands') return [0, Infinity]; const r = Array.isArray(n.p?.ranges) ? n.p.ranges[n.range - 1] : null; return r ? [r.min || 0, r.max > 0 ? r.max : Infinity] : null; };
export const MATH = ['+', '-', '*', '/', 'min', 'max', 'abs', 'neg'];
/** Step 7b inputs (docs/PATTERN.md): output tables for the editor and descriptions. */
export const INPUTS = { fp: FP_OUTPUTS, stat: STAT_OUTPUTS, mbo: MBO_OUTPUTS, liq: LIQ_OUTPUTS, opt: OPT_OUTPUTS, time: TIME_OUTPUTS, when: WHEN_KINDS, fpParams: FP_PARAMS, mboKinds: MBO_KINDS, mboBases: MBO_BASES,
  regime: REGIME_OUTPUTS, ib: Object.fromEntries(Object.entries(IB_OUTPUTS).map(([k, v]) => [k, v[0]])), ibDefaults: IB_DEFAULTS };
const REGIME_CLASS_OUTPUTS = ['stressed', 'thin', 'active', 'thick', 'normal', 'quiet'];
export const CMP = ['>', '>=', '<', '<=', '==', '!='];

// ---- validation ----------------------------------------------------------------------------------

// ---- simulated-cost settings saved with a rule (docs/BACKTEST.md; F15.05 / E13) ----------------------
// rule.costs = { version: 1, quantity, feePerUnit, slippageTicks, fill: 'touch' | 'through', delayBars }.
// Optional: a rule without costs runs with DEFAULT_COSTS. Pattern alerts ignore it.
export const COSTS_VERSION = 1;
export const DEFAULT_COSTS = Object.freeze({ version: COSTS_VERSION, quantity: 1, feePerUnit: 0, slippageTicks: 0, fill: 'touch', delayBars: 0 });
/** [min, max, whole number] for each numeric cost setting. */
export const COST_LIMITS = Object.freeze({ quantity: [1, 100000, true], feePerUnit: [0, 10000, false], slippageTicks: [0, 1000, true], delayBars: [0, 500, true], delaySeconds: [0, 3600, false] });
/**
 * Optional cost settings added later (DEFINITIONS R8; version 1, additive): `fills` 'bars' (default, the earlier rule) or
 * 'prints' (fills from the recorded trades where the run holds them), `delaySeconds` (default 0). Absent = the default, so
 * earlier saved rules and results are unchanged; they are not filled in by normalizeCosts.
 */
export const OPTIONAL_COSTS = Object.freeze({ fills: 'bars', delaySeconds: 0 });
/**
 * Problems with a costs object (empty when valid). Every setting is optional except `version`.
 * @param {any} c @returns {{path: string, message: string}[]}
 */
export function checkCosts(c) {
  const errors = [];
  if (!c || typeof c !== 'object' || Array.isArray(c)) return [{ path: '$.costs', message: 'costs must be an object' }];
  if (c.version !== COSTS_VERSION) errors.push({ path: '$.costs.version', message: 'unsupported costs version ' + c.version });
  for (const [name, [min, max, whole]] of Object.entries(COST_LIMITS)) {
    const v = c[name]; if (v === undefined) continue;
    if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) errors.push({ path: '$.costs.' + name, message: name + ' must be a number ' + min + '–' + max });
    else if (whole && !Number.isInteger(v)) errors.push({ path: '$.costs.' + name, message: name + ' must be a whole number' });
  }
  if (c.fill !== undefined && c.fill !== 'touch' && c.fill !== 'through') errors.push({ path: '$.costs.fill', message: 'fill must be touch or through' });
  if (c.fills !== undefined && c.fills !== 'bars' && c.fills !== 'prints') errors.push({ path: '$.costs.fills', message: 'fills must be bars or prints' });
  for (const name of Object.keys(c)) if (!(name in DEFAULT_COSTS) && !(name in OPTIONAL_COSTS)) errors.push({ path: '$.costs.' + name, message: 'unknown cost setting ' + name });
  return errors;
}
/** Every cost setting, defaults filled in (throws when invalid). @param {any} [c] */
export function normalizeCosts(c) {
  if (c == null) return { ...DEFAULT_COSTS };
  const e = checkCosts(c); if (e.length) throw Error(e.map(x => x.path + ' ' + x.message).join('; '));
  return { ...DEFAULT_COSTS, ...c };
}

/**
 * Check a rule. Returns { ok, errors: [{path, message}], type, warmup, needs: Set, refs: Set }.
 * `resolveRule(id)` returns another saved rule (for {k:'rule'} nodes) or null.
 * @param {any} rule
 * @param {(id: string) => any} [resolveRule]
 * @returns {{ ok: boolean, errors: {path: string, message: string}[], type: string | null, warmup: number, needs: Set<string>, refs: Set<string> }}
 */
export function validateRule(rule, resolveRule = () => null) {
  const errors = [], needs = new Set(), refs = new Set();
  if (!rule || typeof rule !== 'object') return { ok: false, errors: [{ path: '$', message: 'not a rule' }], type: null, warmup: 0, needs, refs };
  if (rule.version !== PATTERN_VERSION) errors.push({ path: '$.version', message: 'unsupported rule version ' + rule.version });
  if (rule.trigger !== undefined && rule.trigger !== 'every' && rule.trigger !== 'edge') errors.push({ path: '$.trigger', message: 'trigger must be every or edge' });
  if (rule.costs !== undefined && rule.costs !== null) errors.push(...checkCosts(rule.costs));
  let count = 0;
  const visiting = new Set([rule.id].filter(Boolean));
  const err = (path, message) => { errors.push({ path, message }); return { type: null, warmup: 0 }; };
  const off = (n, path) => { if (n.off === undefined) return 0; if (!Number.isInteger(n.off) || n.off < 0 || n.off > MAX_OFFSET) { err(path + '.off', 'bars ago must be a whole number 0–' + MAX_OFFSET); return 0; } return n.off; };
  const params = (def, p, path, choices = {}) => {
    for (const [name, [min, max]] of Object.entries(def)) {
      const v = p?.[name]; if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) err(path + '.p.' + name, name + ' must be a number ' + min + '–' + max);
      else if ((name === 'length' || name === 'rows') && !Number.isInteger(v)) err(path + '.p.' + name, name + ' must be a whole number');
    }
    for (const [name, list] of Object.entries(choices)) if (p?.[name] !== undefined && !list.includes(p[name])) err(path + '.p.' + name, name + ' must be one of ' + list.join(', '));
    for (const name of Object.keys(p || {})) if (!(name in def) && !(name in choices) && name !== 'src' && name !== 'kind') err(path + '.p.' + name, 'unknown setting ' + name);
  };
  /** Only these parts may appear on a node (step 7b kinds are checked strictly). */
  const parts = (n, path, allowed) => { for (const name of Object.keys(n)) if (!allowed.includes(name)) err(path + '.' + name, 'unknown part ' + name); };
  const walk = (n, path, depth) => {
    if (++count > MAX_NODES) return err(path, 'rule too large (more than ' + MAX_NODES + ' parts)');
    if (depth > MAX_DEPTH) return err(path, 'rule nested too deeply');
    if (!n || typeof n !== 'object' || Array.isArray(n)) return err(path, 'not a rule part');
    switch (n.k) {
      case 'num': case 'price': return typeof n.v === 'number' && Number.isFinite(n.v) ? { type: 'num', warmup: 0 } : err(path + '.v', 'needs a number');
      case 'field': {
        const f = FIELDS[n.f]; if (!f) return err(path + '.f', 'unknown bar value ' + n.f);
        if (f.needs) needs.add(f.needs);
        return { type: 'num', warmup: off(n, path) };
      }
      case 'study': {
        const s = studyOf(n.s); if (!s) return err(path + '.s', 'unknown study ' + n.s + (typeof n.s === 'string' && n.s.startsWith('rt.') ? ' (a study module that is not installed)' : ''));
        if (s.lib) {
          const def = studyDef(n.s);
          for (const m of checkStudyParams(n.s, n.p)) err(path + '.p', m);
          if (def.input === 'tape') needs.add('tape'); // reads the trade tape: unknown on history bars
          if (s.flow) { // step-11a flow study (DEFINITIONS R1): reads the market; the "newest only" outputs are refused
            needs.add('flow'); needs.add('tape'); needs.add('signals'); if (flowBasis(n.s) === 'book') needs.add('book');
            const why = flowRefusal(n.s, n.out ?? s.outputs[0]); if (why) err(path + '.out', why);
            if (n.s === 'tdtracker' && n.p?.columns === '2s') needs.add('heat');
            if (n.s === 'tdicestop') needs.add('mbo');
          }
          if (n.out !== undefined && !s.outputs.includes(n.out)) err(path + '.out', 'unknown output ' + n.out + ' (one of ' + s.outputs.join(', ') + ')');
          // Confirmed vs provisional (docs/PATTERN.md#confirmation): an always-provisional output needs the explicit choice.
          const out = n.out ?? s.outputs[0], prov = provisionalOf(n.s, out);
          if (n.prov !== undefined && n.prov !== true) err(path + '.prov', 'provisional choice must be true (or left out)');
          else if (n.prov === true && !prov) err(path + '.prov', (def.outputs.find(o => o[0] === out)?.[1] || out) + ' has no provisional values');
          else if (prov === 'always' && n.prov !== true) err(path + '.out', '"' + (def.outputs.find(o => o[0] === out)?.[1] || out) + '" is a provisional value (it can change or disappear later): choose a confirmed output or tick "use provisional values"');
          let inner = 0;
          if (n.in !== undefined) {
            if (!s.src) err(path + '.in', s.label + ' uses the bars, not an input series');
            else {
              const r = walk(n.in, path + '.in', depth + 1); if (r.type && r.type !== 'num') err(path + '.in', 'needs a number'); inner = r.warmup;
              const u = r.type === 'num' ? unitOf(n.in) : null;
              if (u === 'mixed') err(path + '.in', 'mixes units (e.g. volume and price): give ' + s.label + ' one kind of value');
              else if (u && needsPriceInput(n.s) && u !== 'level') err(path + '.in', s.label + ' needs a price input');
            }
          } else if (s.src) { const src = n.p?.src ?? def.defaultSrc ?? 'close'; if (!FIELDS[src]) err(path + '.p.src', 'unknown source ' + src); else { if (FIELDS[src].needs) needs.add(FIELDS[src].needs); if (needsPriceInput(n.s) && FIELD_UNITS[src] !== 'level') err(path + '.p.src', s.label + ' needs a price input'); } }
          let w = 0; try { w = def.warmup(studyParams(n.s, n.p)); } catch { /* reported above */ }
          return { type: 'num', warmup: off(n, path) + inner + w };
        }
        if (n.in !== undefined || n.out !== undefined) err(path, (n.in !== undefined ? 'in' : 'out') + ' is only for study-library studies');
        if (n.prov !== undefined) err(path + '.prov', 'built-in studies have no provisional values');
        params(s.params, n.p, path); if (s.needs) needs.add(s.needs);
        if (s.src) { const src = n.p?.src ?? 'close'; if (!FIELDS[src]) err(path + '.p.src', 'unknown source ' + src); else if (FIELDS[src].needs) needs.add(FIELDS[src].needs); }
        const length = s.params.length ? (n.p?.length ?? s.params.length[2]) : 1;
        return { type: 'num', warmup: off(n, path) + (s.params.length ? length - 1 : 0) };
      }
      case 'fp': {
        parts(n, path, ['k', 'f', 'p', 'off']);
        if (!Object.prototype.hasOwnProperty.call(FP_OUTPUTS, n.f)) return err(path + '.f', 'unknown footprint value ' + n.f);
        for (const m of checkFpParams(n.p)) err(path + '.p', m);
        needs.add('footprint'); if ((n.p?.minSize ?? 0) > 0) needs.add('tape');
        return { type: 'num', warmup: off(n, path) };
      }
      case 'stat': {
        parts(n, path, ['k', 'f', 'p', 'off']);
        if (!Object.prototype.hasOwnProperty.call(STAT_OUTPUTS, n.f)) return err(path + '.f', 'unknown bar statistic ' + n.f);
        for (const name of Object.keys(n.p || {})) if (name !== 'cotFrom') err(path + '.p.' + name, 'unknown setting ' + name);
        if (n.p?.cotFrom !== undefined && n.p.cotFrom !== 'first' && n.p.cotFrom !== 'last') err(path + '.p.cotFrom', 'COT anchor must be first or last');
        if (n.f.startsWith('cot')) needs.add('tape');
        if (['buySell', 'unknown', 'cotHigh', 'cotLow', 'cotHighPct', 'cotLowPct', 'sessionDelta'].includes(n.f)) needs.add('aggressor');
        return { type: 'num', warmup: off(n, path) };
      }
      case 'mbo': {
        parts(n, path, ['k', 'f', 'p', 'off']);
        if (!Object.prototype.hasOwnProperty.call(MBO_OUTPUTS, n.f)) return err(path + '.f', 'unknown order-flow signal value ' + n.f);
        const p = n.p || {};
        for (const name of Object.keys(p)) if (n.f !== 'count' || !['kind', 'basis', 'minSize'].includes(name)) err(path + '.p.' + name, 'unknown setting ' + name);
        if (p.kind !== undefined && !MBO_KINDS.includes(p.kind)) err(path + '.p.kind', 'signal kind must be one of ' + MBO_KINDS.join(', '));
        if (p.basis !== undefined && !MBO_BASES.includes(p.basis)) err(path + '.p.basis', 'evidence must be one of ' + MBO_BASES.join(', '));
        if (p.minSize !== undefined && !(typeof p.minSize === 'number' && Number.isFinite(p.minSize) && p.minSize >= 0 && p.minSize <= 1e9)) err(path + '.p.minSize', 'minSize must be a number 0–1000000000');
        needs.add('signals'); if (mboNeedsBook(n)) needs.add('mbo');
        return { type: 'num', warmup: off(n, path) };
      }
      case 'liq': {
        parts(n, path, ['k', 'f', 'p', 'off']);
        if (!Object.prototype.hasOwnProperty.call(LIQ_OUTPUTS, n.f)) return err(path + '.f', 'unknown liquidity value ' + n.f);
        for (const name of Object.keys(n.p || {})) if (name !== 'depth') err(path + '.p.' + name, 'unknown setting ' + name);
        if (n.p?.depth !== undefined && !(Number.isInteger(n.p.depth) && n.p.depth >= 1 && n.p.depth <= 50)) err(path + '.p.depth', 'depth must be a whole number 1–50 (ticks)');
        needs.add('heat'); needs.add('tape');
        return { type: 'num', warmup: off(n, path) };
      }
      case 'opt': {
        parts(n, path, ['k', 'f', 'off']);
        if (!Object.prototype.hasOwnProperty.call(OPT_OUTPUTS, n.f)) return err(path + '.f', 'unknown option value ' + n.f);
        needs.add('options');
        return { type: 'num', warmup: off(n, path) };
      }
      case 'time': {
        parts(n, path, ['k', 'f', 'off']);
        if (!Object.prototype.hasOwnProperty.call(TIME_OUTPUTS, n.f)) return err(path + '.f', 'unknown session time ' + n.f);
        needs.add('calendar');
        return { type: 'num', warmup: off(n, path) };
      }
      case 'regime': {
        parts(n, path, ['k', 'f', 'prov']);
        if (!Object.prototype.hasOwnProperty.call(REGIME_OUTPUTS, n.f)) return err(path + '.f', 'unknown TD Regime value ' + n.f);
        if (n.prov !== undefined && n.prov !== true) err(path + '.prov', 'provisional choice must be true (or left out)');
        else if (n.prov === true && !REGIME_CLASS_OUTPUTS.includes(n.f)) err(path + '.prov', REGIME_OUTPUTS[n.f] + ' has no provisional values');
        needs.add('heat'); needs.add('tape'); needs.add('regime');
        return { type: 'num', warmup: 0 };
      }
      case 'ib': {
        parts(n, path, ['k', 'f', 'p', 'off', 'prov']);
        if (!Object.prototype.hasOwnProperty.call(IB_OUTPUTS, n.f)) return err(path + '.f', 'unknown Initial Balance value ' + n.f);
        for (const m of checkIbParams(n.p)) err(path + '.p', m);
        if (n.prov !== undefined && n.prov !== true) err(path + '.prov', 'provisional choice must be true (or left out)');
        needs.add('tape'); needs.add('ib');
        return { type: 'num', warmup: off(n, path) };
      }
      case 'when': {
        parts(n, path, ['k', 'w', 'p']);
        for (const m of checkWhen(n)) err(path + (Object.prototype.hasOwnProperty.call(WHEN_KINDS, n.w) ? '.p' : '.w'), m);
        needs.add('calendar');
        return { type: 'bool', warmup: 0 };
      }
      case 'dd': {
        const p = n.p;
        if (!p || typeof p !== 'object' || Array.isArray(p)) return err(path + '.p', 'needs Deep Delta settings');
        for (const name of Object.keys(p)) if (!['mode', 'input', 'ranges', 'group'].includes(name)) err(path + '.p.' + name, 'unknown setting ' + name);
        if (p.group !== undefined && !(Number.isInteger(p.group) && p.group >= 1 && p.group <= 500)) err(path + '.p.group', 'bars grouped must be a whole number 1–500');
        for (const name of Object.keys(n)) if (!['k', 'p', 'range', 'out', 'off'].includes(name)) err(path + '.' + name, 'unknown part ' + name);
        if (!ddChoice(DD.modes, p.mode)) err(path + '.p.mode', 'mode must be classic or ranges'); // (or bands; the message is kept as the existing tests state it)
        if (!DEEPDELTA_UNITS.includes(p.input)) err(path + '.p.input', 'execution unit must be one of ' + DEEPDELTA_UNITS.join(', '));
        if (p.input === 'order') { needs.add('orders'); needs.add('mbo'); } // DEFINITIONS B1: the hub's per-order MBO feed
        if (!ddChoice(DD.outputs, n.out)) err(path + '.out', 'output must be one of ' + Object.keys(DD.outputs).join(', '));
        const ranges = p.ranges, listOk = Array.isArray(ranges) && ranges.length >= 1 && ranges.length <= DD.maxRanges;
        if (ranges !== undefined || p.mode === 'ranges' || p.mode === 'bands') {
          if (!listOk) err(path + '.p.ranges', 'needs 1 to ' + DD.maxRanges + ' size ranges');
          else ranges.forEach((r, i) => {
            const at = path + '.p.ranges[' + i + ']';
            if (!r || typeof r !== 'object' || Array.isArray(r)) { err(at, 'not a size range'); return; }
            for (const name of Object.keys(r)) if (!['enabled', 'min', 'max'].includes(name)) err(at + '.' + name, 'unknown setting ' + name);
            if (typeof r.enabled !== 'boolean') err(at + '.enabled', 'on must be true or false');
            for (const b of ['min', 'max']) if (typeof r[b] !== 'number' || !Number.isFinite(r[b]) || r[b] < 0 || r[b] > DD.maxSize) err(at + '.' + b, b + ' size must be a number 0–' + DD.maxSize);
            if (r.enabled && r.max > 0 && !(r.max > (r.min || 0))) err(at + '.max', 'maximum size must be above the minimum (0 = no maximum)');
          });
        }
        if (p.mode === 'ranges' || p.mode === 'bands') {
          if (!Number.isInteger(n.range) || n.range < 1 || n.range > DD.maxRanges) err(path + '.range', 'choose a size range 1–' + DD.maxRanges);
          else if (listOk && ranges[n.range - 1] && typeof ranges[n.range - 1] === 'object' && ranges[n.range - 1].enabled !== true) err(path + '.range', 'size range ' + n.range + ' is off: turn it on or choose another');
          else if (listOk && !ranges[n.range - 1]) err(path + '.range', 'there is no size range ' + n.range);
        } else if (n.range !== undefined && n.range !== 1) err(path + '.range', 'classic mode has one series (no size range)');
        needs.add('tape');
        return { type: 'num', warmup: off(n, path) };
      }
      case 'flow': {
        const f = FLOWS[n.f]; if (!f) return err(path + '.f', 'unknown order-flow condition ' + n.f);
        params(f.params, n.p, path, f.choices); if (f.needs) needs.add(f.needs);
        if (n.f === 'signal' && n.p?.kind !== undefined && !f.kinds.includes(n.p.kind)) err(path + '.p.kind', 'signal kind must be one of ' + f.kinds.join(', '));
        return { type: 'bool', warmup: off(n, path) };
      }
      case 'math': {
        if (!MATH.includes(n.op)) return err(path + '.op', 'unknown operation ' + n.op);
        const unary = n.op === 'abs' || n.op === 'neg';
        const a = walk(n.a, path + '.a', depth + 1); if (a.type && a.type !== 'num') err(path + '.a', 'needs a number');
        if (unary) { if (n.b !== undefined) err(path + '.b', n.op + ' takes one value'); return { type: 'num', warmup: a.warmup }; }
        const b = walk(n.b, path + '.b', depth + 1); if (b.type && b.type !== 'num') err(path + '.b', 'needs a number');
        // Size ranges are independent filters, not disjoint categories. A direct sum of two Deep Delta values
        // that count the same executions — same execution unit, same bar (bars ago), overlapping size ranges
        // and overlapping sides (delta = buy + sell; unknown apart; running high/low are not counts) — would
        // count them twice and is refused. Only this direct form is checked: nested or indirect arithmetic is
        // not analysed (no general algebra), so such sums remain the rule author's responsibility.
        const sides = x => DD_SIDES[x.out] || [], sameSide = sides(n.a).some(s => sides(n.b).includes(s));
        if (n.op === '+' && n.a?.k === 'dd' && n.b?.k === 'dd' && a.type && b.type && n.a.p.input === n.b.p.input && (n.a.off || 0) === (n.b.off || 0) && sameSide) {
          // Two magnitude-band values of the same bar overlap when their bands do (the bar's delta in both); a band with a size range or classic always does.
          const bands = n.a.p.mode === 'bands' && n.b.p.mode === 'bands', bi = x => { const r = x.p.ranges?.[x.range - 1]; return r ? [r.min || 0, r.max > 0 ? r.max : Infinity] : null; };
          const ia = bands ? bi(n.a) : ddInterval(n.a), ib = bands ? bi(n.b) : ddInterval(n.b), [x0, x1] = ia || [0, 0], [y0, y1] = ib || [0, 0];
          if (ia && ib && x0 < y1 && y0 < x1) err(path, 'these Deep Delta size ranges overlap (sizes ' + Math.max(x0, y0) + (Math.min(x1, y1) === Infinity ? '+' : '–' + Math.min(x1, y1)) + ' are in both): adding them would count those executions twice');
        }
        return { type: 'num', warmup: Math.max(a.warmup, b.warmup) };
      }
      case 'cmp': case 'cross': {
        if (n.k === 'cmp' && !CMP.includes(n.op)) return err(path + '.op', 'unknown comparison ' + n.op);
        if (n.k === 'cross' && n.dir !== 'above' && n.dir !== 'below') return err(path + '.dir', 'cross direction must be above or below');
        const a = walk(n.a, path + '.a', depth + 1), b = walk(n.b, path + '.b', depth + 1);
        if (a.type && a.type !== 'num') err(path + '.a', 'needs a number'); if (b.type && b.type !== 'num') err(path + '.b', 'needs a number');
        return { type: 'bool', warmup: Math.max(a.warmup, b.warmup) + (n.k === 'cross' ? 1 : 0) };
      }
      case 'and': case 'or': {
        if (!Array.isArray(n.args) || !n.args.length) return err(path + '.args', 'needs at least one condition');
        let w = 0; n.args.forEach((x, i) => { const r = walk(x, path + '.args[' + i + ']', depth + 1); if (r.type && r.type !== 'bool') err(path + '.args[' + i + ']', 'needs a condition (true/false)'); w = Math.max(w, r.warmup); });
        return { type: 'bool', warmup: w };
      }
      case 'not': { const a = walk(n.a, path + '.a', depth + 1); if (a.type && a.type !== 'bool') err(path + '.a', 'needs a condition'); return { type: 'bool', warmup: a.warmup }; }
      case 'rule': {
        if (typeof n.id !== 'string') return err(path + '.id', 'needs a rule id');
        if (visiting.has(n.id)) return err(path, 'rule refers to itself (cycle through ' + n.id + ')');
        const other = resolveRule(n.id); if (!other) return err(path, 'unknown rule ' + n.id);
        refs.add(n.id); visiting.add(n.id);
        const r = walk(other.expr, path + '<' + n.id + '>', depth + 1); visiting.delete(n.id);
        if (r.type && r.type !== 'bool') err(path, 'referenced rule is not a condition');
        return { type: 'bool', warmup: r.warmup };
      }
      default: return err(path + '.k', 'unknown rule part ' + n.k);
    }
  };
  const top = walk(rule.expr, '$.expr', 0);
  if (top.type && top.type !== 'bool') errors.push({ path: '$.expr', message: 'a rule must be a condition (true/false)' });
  return { ok: errors.length === 0, errors, type: top.type, warmup: top.warmup, needs, refs };
}

// ---- evaluation ------------------------------------------------------------------------------------

const and3 = vals => { let unknown = false; for (const v of vals) { if (v === false) return false; if (v === null) unknown = true; } return unknown ? null : true; };
const or3 = vals => { let unknown = false; for (const v of vals) { if (v === true) return true; if (v === null) unknown = true; } return unknown ? null : false; };

/**
 * Evaluate a rule on bars (all completed). ctx: { sessionOf(startUs) → session key, toTick(price),
 * signals: [{time, kind, size}] sorted by time, resolveRule(id) }. Returns { values: (true|false|null)[], warmup }.
 * @param {any} rule @param {any[]} bars
 * Bar boundaries (where a bar's interval ends, exclusive): `periodUs` for time bars (start +
 * period, so an empty period between populated bars belongs to no bar), or `barEnds[i]` (e.g.
 * the next bar's start, for tick/volume/range bars). Without either, inputs that need the
 * boundary (order-flow signals) are unavailable on the last bar rather than guessed.
 * A signal counts for a bar when it happened inside the bar's interval, was known (`at`) before
 * the bar ended, and its size at that moment (`hist`) met the minimum.
 * Step 7b inputs (docs/PATTERN.md) read: mbo (the market has a market-by-order book), heat ({ columns, base }: 2 s heat
 * columns), liqSteps(depth) (a cached LiqSteps provider, the server's), tapeRevision, optionSeries (the gamma result's
 * series), calendar (an exchange Calendar; default the installed one) and root (instrument root, for the calendar group);
 * *Reason texts replace the default unavailability reasons. The result's `notes` say why inputs were unavailable.
 * @param {{ sessionOf?: (startUs: number) => any, segmentOf?: (startUs: number) => any, toTick?: (price: number) => number, signals?: any[], resolveRule?: (id: string) => any, periodUs?: number, barEnds?: number[], tickSize?: number, tape?: any, exchange?: string | null,
 *   mbo?: boolean, mboReason?: string, heat?: { columns: any[], base: number } | null, heatReason?: string, liqSteps?: (depth: number) => any, tapeRevision?: any, optionSeries?: any, optionReason?: string, calendar?: any, root?: string | null,
 *   market?: any, regimeReplay?: (provisional: boolean) => any, probe?: any[], mboByTime?: boolean }} [ctx]
 * Residuals batch (docs/DEFINITIONS.md#residuals-pattern2): market (the market's fields for the 11a flow studies: tape, fine / coarse heat
 * columns, signals, mboState, inst — a Run's frozen copy or the server's adapter), regimeReplay(prov) (a cached TD Regime replay, the server's),
 * mboByTime (the heat columns come from the desk engine, which records on each column whether MBO was in use: MBO availability is split by time, R6).
 * @returns {{ values: (boolean | null)[], warmup: number }}
 */
export function evaluateRule(rule, bars, ctx = {}) {
  const check = validateRule(rule, ctx.resolveRule);
  if (!check.ok) throw Error('Invalid rule: ' + check.errors.map(e => e.path + ' ' + e.message).join('; '));
  const n = bars.length, cache = new Map(), sessionOf = ctx.sessionOf || (() => 0), signals = ctx.signals || [], notes = new Set();
  const memo = (key, make) => { let v = cache.get(key); if (!v) cache.set(key, v = make()); return v; };
  const noAgg = i => Boolean(bars[i].noAggressor), noFp = i => Boolean(bars[i].fpMissing) || !bars[i].fp || bars[i].fp.size === 0; // no or an incomplete footprint
  const fieldAt = (f, i) => {
    const b = bars[i]; if (!b || !b.trades) return null;
    const needs = FIELDS[f].needs;
    if (needs === 'aggressor' && noAgg(i)) return null;
    if (needs === 'footprint' && noFp(i)) return null;
    switch (f) {
      case 'range': return b.high - b.low;
      case 'body': return b.close - b.open;
      case 'closePos': return b.high > b.low ? (b.close - b.low) / (b.high - b.low) : null;
      case 'delta': return b.buy - b.sell;
      case 'deltaPct': return b.volume > 0 ? (b.buy - b.sell) / b.volume * 100 : null;
      case 'deltaMax': return b.deltaMax === -Infinity ? null : b.deltaMax;
      case 'deltaMin': return b.deltaMin === Infinity ? null : b.deltaMin;
      case 'poc': return poc(b);
      case 'hl2': return (b.high + b.low) / 2;
      case 'hlc3': return (b.high + b.low + b.close) / 3;
      case 'ohlc4': return (b.open + b.high + b.low + b.close) / 4;
      case 'orders': return b.orders ?? null; // bars without print grouping (history) do not know it
      default: return b[f];
    }
  };
  const fieldSeries = f => memo('f:' + f, () => bars.map((_, i) => fieldAt(f, i)));
  // A source series with gaps (null) is computed in runs; a moving value restarts after a gap.
  const runs = (values, fn) => { const out = new Array(n).fill(null); let start = 0; for (let i = 0; i <= n; i++) { if (i === n || values[i] === null) { if (i > start) { const part = fn(values.slice(start, i)); for (let k = 0; k < part.length; k++) out[start + k] = part[k]; } start = i + 1; } } return out; };
  const sessions = () => memo('sess', () => bars.map(b => sessionOf(b.start)));
  const studySeries = (s, p = {}) => memo('s:' + s + ':' + JSON.stringify(p), () => {
    const def = STUDIES[s], length = p.length ?? def.params.length?.[2], src = p.src ?? 'close';
    switch (s) {
      case 'ema': return runs(fieldSeries(src), v => ema(v, length));
      case 'sma': return runs(fieldSeries(src), v => sma(v, length));
      case 'highest': return runs(fieldSeries(src), v => highest(v, length));
      case 'lowest': return runs(fieldSeries(src), v => lowest(v, length));
      case 'vwap': { // unavailable for the rest of a session once a bar's footprint volume is missing (see indicators.vwap)
        const band = p.band ?? 0, w = vwap(bars, sessionOf, band ? [Math.abs(band)] : []);
        return w.mid.map((m, i) => m === null ? null : band > 0 ? w.upper[0][i] : band < 0 ? w.lower[0][i] : m);
      }
      case 'cvd': return cvd(bars, sessionOf).map(x => x ? x.close : null); // unknown for the rest of a session after a bar without aggressor sides
      case 'sessionHigh': case 'sessionLow': case 'sessionOpen': {
        const ses = sessions(), out = []; let cur = null, hi = null, lo = null, open = null;
        bars.forEach((b, i) => { if (ses[i] !== cur) { cur = ses[i]; hi = null; lo = null; open = null; } if (b.trades) { if (open === null) open = b.open; hi = hi === null ? b.high : Math.max(hi, b.high); lo = lo === null ? b.low : Math.min(lo, b.low); } out.push(s === 'sessionHigh' ? hi : s === 'sessionLow' ? lo : open); });
        return out;
      }
      case 'priorHigh': case 'priorLow': case 'priorClose': {
        const ses = sessions(), out = []; let cur, hi = null, lo = null, close = null, prior = null;
        bars.forEach((b, i) => {
          if (i === 0 || ses[i] !== cur) { if (i > 0 && close !== null) prior = { hi, lo, close }; cur = ses[i]; hi = null; lo = null; close = null; }
          if (b.trades) { hi = hi === null ? b.high : Math.max(hi, b.high); lo = lo === null ? b.low : Math.min(lo, b.low); close = b.close; }
          out.push(prior ? (s === 'priorHigh' ? prior.hi : s === 'priorLow' ? prior.lo : prior.close) : null);
        });
        return out;
      }
    }
    return new Array(n).fill(null);
  });
  /** A number-valued rule part as a series over all bars (input of a study of a study). */
  const seriesOf = node => memo('n:' + JSON.stringify(node), () => bars.map((_, i) => value(node, i)));
  const libSeries = node => memo('L:' + JSON.stringify([node.s, node.p, node.out, node.in, node.prov]), () => {
    if (STUDIES[node.s]?.flow) return flowOf(node);
    const def = studyDef(node.s), x = def.input === 'series' ? (node.in !== undefined ? seriesOf(node.in) : fieldSeries(node.p?.src ?? def.defaultSrc ?? 'close')) : undefined;
    // A register / module / rule-only study that fails (a module over budget, a wrong shape) is unknown for this run with its reason (DEFINITIONS B2).
    if (!STUDYLIB[node.s] && !OWN_STUDIES[node.s]) {
      try { return libOutput(node, def, computeStudy(node.s, bars, { p: Object.fromEntries(Object.entries(node.p || {}).filter(([k]) => k !== 'src')), x, sessionOf, segmentOf: ctx.segmentOf, tickSize: ctx.tickSize || 1, tape: ctx.tape || null, exchange: ctx.exchange || null })); }
      catch (e) { notes.add('unavailable: ' + (def?.label || node.s) + ': ' + String(/** @type {any} */ (e)?.message || e)); return new Array(n).fill(null); }
    }
    const r = computeStudy(node.s, bars, { p: Object.fromEntries(Object.entries(node.p || {}).filter(([k]) => k !== 'src')), x, sessionOf, segmentOf: ctx.segmentOf, tickSize: ctx.tickSize || 1, tape: ctx.tape || null, exchange: ctx.exchange || null });
    return libOutput(node, def, r);
  });
  /** The chosen output of a computed study (provisional handling, docs/PATTERN.md#confirmation). */
  const libOutput = (node, def, r) => {
    const out = node.out ?? def.outputs[0][0], v = r[out], prov = provisionalOf(node.s, out);
    // A conditionally provisional output (e.g. a confluence with a developing member) is unknown where it is provisional, unless chosen.
    if (prov && prov !== 'always' && node.prov !== true) { const ok = r[prov]; return v.map((x, i) => ok?.[i] === 1 ? x : null); }
    return v;
  };
  // ---- step 7b inputs (docs/PATTERN.md; rule-inputs.mjs) ----
  /** Exclusive end of every bar (null where unknown). */
  const ends = () => memo('ends', () => bars.map((_, i) => barEnd(i) ?? null));
  // ---- residuals batch (docs/DEFINITIONS.md#residuals-pattern2) ----
  /** MBO coverage per bar from the heat columns' recorded book source (R6), or null (not recorded: the market's state decides). */
  const mboCover = () => memo('MC', () => ctx.mboByTime ? mboCoverage(bars, ends(), ctx.heat) : null); // only for columns from the desk engine, which records the source (R6)
  /** A step-11a flow study output (R1): the market's trackers, mapped by bar ends; missing data → unknown with the reason. */
  const flowOf = node => {
    const def = studyDef(node.s), out = node.out ?? def.outputs[0][0];
    try {
      const v = flowSeries(node.s, out, node.p || {}, bars, ends(), ctx.market, { sessionOf, exchange: ctx.exchange || ctx.market?.inst?.exchange || 'CME', signals, mboCover: mboCover(), mbo: Boolean(ctx.mbo) });
      notes.add(flowBasisNote(node.s));
      return v;
    } catch (e) { notes.add(String(/** @type {any} */ (e).message || e).startsWith('unavailable') ? String(/** @type {any} */ (e).message) : 'unavailable: ' + String(/** @type {any} */ (e).message)); return new Array(n).fill(null); }
  };
  /** TD Regime known at each bar end (R2): a per-bar causal replay of the tracker. */
  const regimeOf = node => memo('R:' + node.f + ':' + (node.prov ? 1 : 0), () => {
    const prov = node.prov === true, key = 'RS:' + (prov ? 1 : 0);
    if (!ctx.heat?.columns?.length && !ctx.tape) { notes.add('unavailable: TD Regime needs heat columns or the tape'); return new Array(n).fill(null); }
    const states = memo(key, () => (ctx.regimeReplay ? ctx.regimeReplay(prov) : new RegimeReplay(tMs => sessionOf(tMs * 1000))).at(ends(), ctx.heat || null, ctx.tape || null, ctx.tapeRevision ?? null, prov));
    notes.add('TD Regime inputs are replayed per bar: only heat columns before each bar\'s end (a regime confirmed at a minute\'s end is read from the next bar that ends after it; DEFINITIONS R2).');
    if (!ctx.heat?.columns?.length) notes.add('TD Regime runs range-only (no heat columns): Active / Normal / Quiet from the minute ranges.');
    return states.map(st => regimeValue(st, node.f, prov));
  });
  /** Initial Balance levels known at each bar end (R3). */
  const ibOf = node => memo('I:' + JSON.stringify([node.f, node.p, node.prov]), () => {
    const p = { ...IB_DEFAULTS, ...(node.p || {}) };
    const states = memo('IS:' + p.session + ':' + p.minutes, () => ibStates(bars, ends(), { exchange: ctx.exchange || 'CME', session: p.session, minutes: p.minutes, tape: ctx.tape || null }));
    return states.map(st => ibValue(st, node.f, p, node.prov === true));
  });
  const fpSeries = node => memo('F:' + JSON.stringify([node.f, fpSettings(node.p)]), () => bars.map(b => fpValue(b, node.f, node.p, ctx.tape || null)));
  const statOf = node => memo('S:' + JSON.stringify([node.f, node.p]), () => statSeries(bars, node.f, node.p || {}, { tape: ctx.tape || null, sessionOf }));
  const mboOf = node => memo('M:' + JSON.stringify([node.f, node.p]), () => {
    const cover = mboNeedsBook(node) ? mboCover() : null; // MBO availability split by time where the heat columns record it (R6)
    if (mboNeedsBook(node) && !cover && !ctx.mbo) { notes.add(ctx.mboReason || MBO_REASON); return new Array(n).fill(null); }
    if (cover) { notes.add('MBO availability is split by time from the heat columns\' recorded book source: iceberg values only on bars fully covered by the MBO book (DEFINITIONS R6).'); if (!cover.some(x => x === true)) notes.add(ctx.mboReason || MBO_REASON); }
    return mboSeries(bars, signals, node.f, node.p || {}, { ends: ends(), sessionOf, mbo: Boolean(ctx.mbo), cover });
  });
  const liqOf = node => memo('Q:' + node.f + ':' + (node.p?.depth ?? 10), () => {
    const depth = node.p?.depth ?? 10;
    if (!ctx.heat || !ctx.heat.columns?.length || !ctx.tape) { notes.add(ctx.heatReason || LIQ_REASON); return new Array(n).fill(null); }
    const steps = memo('QS:' + depth, () => (ctx.liqSteps ? ctx.liqSteps(depth) : new LiqSteps(depth)).steps(ctx.heat, ctx.tape, ctx.tapeRevision ?? null));
    notes.add('Liquidity added / removed inputs are approximate: market-by-price sizes of the 2 s heat columns, not order events (docs/PATTERN.md#liquidity).');
    return liqSeries(bars, steps, node.f, ends());
  });
  const optOf = node => memo('O:' + node.f, () => {
    if (!ctx.optionSeries) { notes.add(ctx.optionReason || OPT_NONE_REASON); return new Array(n).fill(null); }
    return optSeries(ctx.optionSeries, bars, node.f, ends());
  });
  const clock = () => memo('clock', () => new SessionClock(ctx.exchange || 'CME', ctx.root || null, ctx.calendar !== undefined ? ctx.calendar : undefined));
  const calOk = () => { const c = clock(); if (!c.cal) { notes.add(CAL_REASON); return false; } return true; };
  const timeOf = node => memo('T:' + node.f, () => {
    if (!calOk()) return new Array(n).fill(null);
    if (node.f === 'barOfSession') { const c = clock(); let prev = null, k = 0; return bars.map(b => { const st = c.at(b.start / 1000)?.start; if (st !== prev) { prev = st; k = 0; } return ++k; }); }
    return bars.map(b => timeAt(clock(), node.f, b.start / 1000));
  });
  const whenOf = node => memo('W:' + JSON.stringify([node.w, node.p]), () => calOk() ? bars.map(b => whenAt(clock(), node, b.start / 1000)) : new Array(n).fill(null));
  // Deep Delta: the chart/DOM calculation on these bars and the given tape, one run per settings. A bar
  // whose tape rows are not in the tape given (or no tape at all) is unavailable, never zero.
  const ddDiag = { noDetail: new Set(), unknownSide: new Set() };
  const ddSeries = node => memo('D:' + JSON.stringify([node.p.mode, node.p.input, node.p.ranges, node.p.group, node.range, node.out]), () => {
    if (node.p.input === 'order') return orderSeries(node);
    const tape = ctx.tape;
    if (!tape) { bars.forEach((_, i) => ddDiag.noDetail.add(i)); return new Array(n).fill(null); }
    const full = memo('DD:' + JSON.stringify([node.p.mode, node.p.input, node.p.ranges, node.p.group]), () => deepDelta(bars, tape, { mode: node.p.mode, input: node.p.input, ranges: node.p.ranges || [], group: node.p.group || 1 }));
    const k = node.p.mode === 'classic' ? 0 : full.ranges.findIndex(r => r.index === node.range - 1);
    return bars.map((b, i) => {
      const x = k < 0 ? null : full.series[k][i];
      if (!x || b.last >= tape.length) { ddDiag.noDetail.add(i); return null; }
      if (x.unknown > 0) ddDiag.unknownSide.add(i);
      const v = x[node.out]; return v == null ? (ddDiag.noDetail.add(i), null) : v;
    });
  });
  /**
   * Deep Delta "Order" (DEFINITIONS B1): the chart's Order calculation with the rule's bar ends (never "so far"), from
   * ctx.orders (a run's frozen copy, the alert engine's mirror) or the tape's attached feed; unknown without one.
   */
  const orderSeries = node => {
    const mirror = ctx.orders || ctx.tape?.orders || null;
    ctx.tape?.wantOrders?.(); // a live store keeps (or starts) the feed while rules read it
    if (!mirror) { { const why = ctx.ordersReason || ORDER_UNIT_REASON; notes.add(why.startsWith('unavailable') ? why : 'unavailable: ' + why); } bars.forEach((_, i) => ddDiag.noDetail.add(i)); return new Array(n).fill(null); }
    const full = memo('DO:' + JSON.stringify([node.p.mode, node.p.ranges, node.p.group]), () => deepDelta(bars, ctx.tape || null, { mode: node.p.mode, input: 'order', ranges: node.p.ranges || [], group: node.p.group || 1, orders: mirror, ends: ends() }));
    const k = node.p.mode === 'classic' ? 0 : full.ranges.findIndex(r => r.index === node.range - 1);
    notes.add('Deep Delta "Order" reads the per-order MBO feed: bars before its coverage (it starts when first asked for) or not yet final through their end are unknown (DEFINITIONS B1).');
    return bars.map((_, i) => { const x = k < 0 ? null : full.series[k][i]; if (!x) { ddDiag.noDetail.add(i); return null; } const v = x[node.out]; return v == null ? (ddDiag.noDetail.add(i), null) : v; });
  };
  /** Exclusive end of bar i's interval, or null when it cannot be known from the inputs. */
  const barEnd = i => ctx.periodUs ? bars[i].start + ctx.periodUs : ctx.barEnds?.[i] ?? (bars[i + 1] ? bars[i + 1].start : null);
  /** A signal's size as known before `end` (from its size history; the current size when it has none). */
  // A signal's size as known just before `end`: the last recorded change before it; null where the
  // recorded history has a gap (signals.mjs histGap), so the size there is unknown.
  const sizeAt = (sg, end) => {
    if (!sg.hist?.length) return sg.size;
    if (sg.histGap && end > sg.histGap[0] && end <= sg.histGap[1]) return null;
    let v = null; for (const [t, sz] of sg.hist) { if (t < end) v = sz; else break; } return v;
  };
  const flowAt = (f, p = {}, i) => {
    const b = bars[i]; if (!b || !b.trades) return null;
    if (FLOWS[f].needs === 'footprint' && noFp(i)) return null;
    switch (f) {
      case 'stackedBuy': case 'stackedSell': {
        const d = FLOWS[f].params, imb = imbalances(b.fp, p.ratio ?? d.ratio[2], p.minVolume ?? d.minVolume[2], 1, p.rows ?? d.rows[2], { compare: p.compare, zero: p.zero }); // step 7b: comparison and zero policy (defaults unchanged)
        return (f === 'stackedBuy' ? imb.stackedBuy : imb.stackedSell).length > 0;
      }
      case 'unfinishedHigh': return unfinished(b).high;
      case 'unfinishedLow': return unfinished(b).low;
      case 'signal': {
        const end = barEnd(i); if (end == null) return null; // boundary unknown: not guessed
        const kind = p.kind ?? 'any', min = p.minSize ?? 0;
        let lo = 0, hi = signals.length; while (lo < hi) { const m = (lo + hi) >> 1; if (signals[m].time < b.start) lo = m + 1; else hi = m; }
        let unknown = false;
        for (let k = lo; k < signals.length && signals[k].time < end; k++) {
          const sg = signals[k];
          if ((kind !== 'any' && sg.kind !== kind) || (sg.at ?? sg.time) >= end) continue; // other kind, or not yet known at the bar's end
          const size = sizeAt(sg, end);
          if (size == null) unknown = true; else if (size >= min) return true;
        }
        return unknown ? null : false;
      }
    }
    return null;
  };
  const value = (node, i) => {
    switch (node.k) {
      case 'num': return node.v;
      case 'price': return ctx.toTick ? ctx.toTick(node.v) : null;
      case 'field': { const j = i - (node.off || 0); return j < 0 ? null : fieldSeries(node.f)[j]; }
      case 'study': { const j = i - (node.off || 0); return j < 0 ? null : (studyOf(node.s)?.lib ? libSeries(node) : studySeries(node.s, node.p))[j]; }
      case 'flow': { const j = i - (node.off || 0); return j < 0 ? null : flowAt(node.f, node.p, j); }
      case 'dd': { const j = i - (node.off || 0); return j < 0 ? null : ddSeries(node)[j]; }
      case 'fp': { const j = i - (node.off || 0); return j < 0 ? null : fpSeries(node)[j]; }
      case 'stat': { const j = i - (node.off || 0); return j < 0 ? null : statOf(node)[j]; }
      case 'mbo': { const j = i - (node.off || 0); return j < 0 ? null : mboOf(node)[j]; }
      case 'liq': { const j = i - (node.off || 0); return j < 0 ? null : liqOf(node)[j]; }
      case 'opt': { const j = i - (node.off || 0); return j < 0 ? null : optOf(node)[j]; }
      case 'time': { const j = i - (node.off || 0); return j < 0 ? null : timeOf(node)[j]; }
      case 'when': return whenOf(node)[i];
      case 'regime': return regimeOf(node)[i];
      case 'ib': { const j = i - (node.off || 0); return j < 0 ? null : ibOf(node)[j]; }
      case 'math': {
        const a = value(node.a, i); if (a === null) return null;
        if (node.op === 'abs') return Math.abs(a); if (node.op === 'neg') return -a;
        const b = value(node.b, i); if (b === null) return null;
        switch (node.op) { case '+': return a + b; case '-': return a - b; case '*': return a * b; case '/': return b === 0 ? null : a / b; case 'min': return Math.min(a, b); case 'max': return Math.max(a, b); }
        return null;
      }
      case 'cmp': {
        const a = value(node.a, i), b = value(node.b, i); if (a === null || b === null) return null;
        switch (node.op) { case '>': return a > b; case '>=': return a >= b; case '<': return a < b; case '<=': return a <= b; case '==': return a === b; case '!=': return a !== b; }
        return null;
      }
      case 'cross': {
        if (i < 1) return null;
        const a = value(node.a, i), b = value(node.b, i), pa = value(node.a, i - 1), pb = value(node.b, i - 1);
        if (a === null || b === null || pa === null || pb === null) return null;
        return node.dir === 'above' ? a > b && pa <= pb : a < b && pa >= pb;
      }
      case 'and': return and3(node.args.map(x => value(x, i)));
      case 'or': return or3(node.args.map(x => value(x, i)));
      case 'not': { const a = value(node.a, i); return a === null ? null : !a; }
      case 'rule': return value(ctx.resolveRule(node.id).expr, i);
    }
    return null;
  };
  // A bar holding a trade whose correction could not be applied (uncertain) makes every value
  // unknown from that bar to the end of its session: any input may include the doubtful trade.
  const sess = sessions(), unsure = new Array(n).fill(false);
  for (let i = 0, u = false; i < n; i++) { if (i > 0 && sess[i] !== sess[i - 1]) u = false; if (bars[i].uncertain) u = true; unsure[i] = u; }
  const values = new Array(n);
  for (let i = 0; i < n; i++) values[i] = i < check.warmup || unsure[i] ? null : value(rule.expr, i);
  // Deep Delta inputs read: bars where a Deep Delta value was unavailable (no trade detail) and bars
  // whose range held executions of unknown aggressor side (counted apart, never in delta).
  // notes: why inputs were unavailable (no MBO book, no heat columns, no option series, no calendar) or how they are limited.
  const extra = { ...(notes.size ? { notes: [...notes] } : {}), ...(ctx.probe ? { probes: ctx.probe.map(node => bars.map((_, i) => value(node, i))) } : {}) };
  if (ctx.probe && notes.size) extra.notes = [...notes]; // a probe may add notes
  if (memoHasDd(cache)) return { values, warmup: check.warmup, deepDelta: { noDetail: [...ddDiag.noDetail].sort((a, b) => a - b), unknownSide: [...ddDiag.unknownSide].sort((a, b) => a - b) }, ...extra };
  return { values, warmup: check.warmup, ...extra };
}

/**
 * The values of one number-valued rule part over the bars, through the same evaluation as a rule (validated as part of a
 * comparison; unknown is null). For inspection and tests (docs/PATTERN.md).
 * @param {any} node @param {any[]} bars @param {any} [ctx] @returns {(number | null)[]}
 */
export function inputSeries(node, bars, ctx = {}) {
  const r = evaluateRule({ version: PATTERN_VERSION, trigger: 'every', expr: { k: 'cmp', op: '==', a: node, b: { k: 'num', v: 0 } } }, bars, { ...ctx, probe: [node] });
  return /** @type {any} */ (r).probes[0];
}

/**
 * Bars where the rule fires: exactly true; with trigger 'edge' only when it was not true on the
 * previous bar; at least `minGap` bars after the previous hit.
 */
/** @param {any} rule @param {(boolean | null)[]} values @param {number} [minGap] @returns {number[]} */
export function ruleHits(rule, values, minGap = 1) {
  const out = []; let last = -Infinity;
  for (let i = 0; i < values.length; i++) {
    if (values[i] !== true) continue;
    if (rule.trigger === 'edge' && i > 0 && values[i - 1] === true) continue;
    if (i - last < minGap) continue;
    out.push(i); last = i;
  }
  return out;
}

const memoHasDd = cache => { for (const k of cache.keys()) if (k.startsWith('D:')) return true; return false; };

/**
 * Which tape-reading inputs a rule (and the saved rules it uses) has: rolling/anchored VWAP (study library) and Deep Delta.
 * @param {any} rule @param {(id: string) => any} [resolveRule] @returns {{ tapeStudy: boolean, deepDelta: boolean }}
 */
export function tapeInputs(rule, resolveRule = () => null) {
  const out = { tapeStudy: false, deepDelta: false }, seen = new Set();
  const walk = n => {
    if (!n || typeof n !== 'object') return;
    if (n.k === 'dd') out.deepDelta = true;
    if (n.k === 'study' && studyOf(n.s)?.lib && studyDef(n.s).input === 'tape') out.tapeStudy = true;
    if (n.k === 'rule' && !seen.has(n.id)) { seen.add(n.id); walk(resolveRule(n.id)?.expr); }
    if (Array.isArray(n.args)) n.args.forEach(walk);
    for (const k of ['a', 'b', 'in']) walk(n[k]);
  };
  walk(rule?.expr);
  return out;
}

// ---- the earlier fixed condition list → rule ---------------------------------------------------------

/** Convert the earlier backtest conditions (all must hold) into an equivalent rule. */
/** @param {any[]} conditions @param {string} [name] @returns {any} */
export function migrateConditions(conditions, name = 'Migrated conditions') {
  const f = (name, off = 0) => ({ k: 'field', f: name, off }), num = v => ({ k: 'num', v });
  const one = c => {
    switch (c.type) {
      case 'delta': return { k: 'cmp', op: c.op, a: f('delta'), b: num(c.value) };
      case 'deltaPct': return { k: 'cmp', op: c.op, a: f('deltaPct'), b: num(c.value) };
      case 'volume': return { k: 'cmp', op: c.op, a: f('volume'), b: num(c.value) };
      case 'vwap': return { k: 'cmp', op: c.where === 'above' ? '>' : '<', a: f('close'), b: { k: 'study', s: 'vwap', p: {}, off: 0 } };
      case 'stacked': return { k: 'flow', f: c.side === 'buy' ? 'stackedBuy' : 'stackedSell', p: { rows: c.rows, ratio: c.ratio, minVolume: c.minVolume }, off: 0 };
      case 'unfinished': return { k: 'flow', f: c.where === 'high' ? 'unfinishedHigh' : 'unfinishedLow', p: {}, off: 0 };
      case 'breakout': return c.where === 'high' ? { k: 'cmp', op: '>', a: f('close'), b: f('high', 1) } : { k: 'cmp', op: '<', a: f('close'), b: f('low', 1) };
      case 'closePos': return { k: 'cmp', op: c.op, a: f('closePos'), b: num(c.value) };
      case 'signal': return { k: 'flow', f: 'signal', p: { kind: c.kind, minSize: c.minSize }, off: 0 };
    }
    throw Error('Unknown earlier condition ' + c.type);
  };
  return { version: PATTERN_VERSION, name, trigger: 'every', expr: { k: 'and', args: conditions.map(one) } };
}

// ---- describing a rule in words -------------------------------------------------------------------------

const ago = off => off ? ' ' + off + ' bar' + (off === 1 ? '' : 's') + ' ago' : '';
const OPS = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '==': '=', '!=': '≠' };
/** A one-line plain description of a rule part (for lists, alert messages and reports). */
/** Every setting with defaults filled in, so a description never hides a default choice. @param {string} id @param {any} p */
const safeParams = (id, p) => { try { return { ...studyParams(id, p), ...p }; } catch { return p; } };
/** Unit of each bar value (see studylib SOURCE_UNITS): prices and price differences are in ticks. */
export const FIELD_UNITS = { open: 'level', high: 'level', low: 'level', close: 'level', poc: 'level', hl2: 'level', hlc3: 'level', ohlc4: 'level',
  range: 'distance', body: 'distance', volume: 'volume', buy: 'volume', sell: 'volume', delta: 'volume', deltaMax: 'volume', deltaMin: 'volume',
  trades: 'count', orders: 'count', closePos: 'none', deltaPct: 'none' };
const BUILTIN_UNITS = { vwap: 'level', cvd: 'volume', sessionHigh: 'level', sessionLow: 'level', sessionOpen: 'level', priorHigh: 'level', priorLow: 'level', priorClose: 'level' };
/**
 * Unit of a numeric rule part ('level', 'distance', 'volume', 'count', 'none', 'number', 'mixed'),
 * or 'bool' for a condition. Propagated through sources, nested studies and arithmetic:
 * price − price is a distance, price ± distance a price, like ± like keeps the unit, × or ÷ by a
 * typed number keeps it, a ratio of two quantities is not a price ('none'), anything else is 'mixed'.
 * @param {any} n @returns {string}
 */
export function unitOf(n) {
  switch (n?.k) {
    case 'num': return 'number';
    case 'price': return 'level';
    case 'field': return FIELD_UNITS[n.f] ?? 'none';
    case 'dd': return n.p?.input === 'trades' ? 'count' : 'volume'; // contracts, or a count of prints
    case 'fp': return FP_OUTPUTS[n.f]?.[1] ?? 'none';
    case 'stat': return STAT_OUTPUTS[n.f]?.[1] ?? 'none';
    case 'mbo': return MBO_OUTPUTS[n.f]?.[1] ?? 'none';
    case 'liq': return 'volume';
    case 'regime': return 'none';
    case 'ib': return IB_OUTPUTS[n.f]?.[1] ?? 'none';
    case 'opt': case 'time': return 'none'; // option contracts and dollars are not this instrument's units; minutes and counts are unit-free here
    case 'study': {
      const s = studyOf(n.s); if (!s) return 'none';
      if (s.lib) {
        const def = studyDef(n.s), input = def.input !== 'series' ? 'level' : n.in !== undefined ? unitOf(n.in) : FIELD_UNITS[n.p?.src ?? def.defaultSrc ?? 'close'] ?? 'none';
        return outputUnit(n.s, n.out || def.outputs[0][0], input);
      }
      if (n.s in BUILTIN_UNITS) return BUILTIN_UNITS[n.s];
      return FIELD_UNITS[n.p?.src ?? 'close'] ?? 'none'; // ema, sma, highest, lowest keep their source's unit
    }
    case 'math': {
      const a = unitOf(n.a);
      if (n.op === 'abs' || n.op === 'neg') return a;
      const b = unitOf(n.b);
      if (n.op === '*') return a === 'number' ? b : b === 'number' ? a : a === 'none' ? b : b === 'none' ? a : 'mixed';
      if (n.op === '/') return b === 'number' || b === 'none' ? a : 'none'; // a ratio of two quantities (e.g. contracts per trade) is never a price
      if (a === 'number') return b; if (b === 'number') return a;
      if (n.op === 'min' || n.op === 'max') return a === b ? a : 'mixed';
      if (n.op === '-') return a === 'level' && b === 'level' ? 'distance' : a === 'level' && b === 'distance' ? 'level' : a === b ? a : 'mixed';
      if (n.op === '+') return (a === 'level' && b === 'distance') || (a === 'distance' && b === 'level') ? 'level' : a === b && a !== 'level' ? a : 'mixed';
      return 'mixed';
    }
    default: return 'bool';
  }
}

/** @param {any} n @param {(id: string) => any} [resolveRule] @returns {string} */
export function describeNode(n, resolveRule = () => null) {
  switch (n?.k) {
    case 'num': return String(n.v);
    case 'price': return 'price ' + n.v;
    case 'field': return FIELDS[n.f]?.label.toLowerCase() + ago(n.off);
    case 'study': {
      const s = studyOf(n.s); const p = n.p || {};
      if (s?.lib && n.s === 'vwapx') {
        const q = safeParams(n.s, p), out = n.out && n.out !== 'mid' ? ' ' + (STUDYLIB.vwapx.outputs.find(o => o[0] === n.out)?.[1] || n.out) + (n.out === 'upper' || n.out === 'lower' ? ' (' + (q.envelope === 'percent' ? '±' + q.band + '%' : '±' + q.band + 'σ') + ')' : '') : '';
        const period = q.mode === 'session' ? 'session' : q.mode === 'anchored' ? 'from ' + (q.anchor || '(no anchor set)') : 'rolling ' + q.value + { seconds: 's', minutes: 'm', orders: ' orders' }[q.mode];
        return 'VWAP ' + period + out + (n.out === 'sd' ? ' (ticks)' : '') + ago(n.off);
      }
      if (s?.lib) {
        // Settings added as variants (studylib VARIANT_PARAMS) are named only when they differ from their default.
        const quiet = VARIANT_PARAMS[n.s] || [], dflt = studyParams(n.s, {});
        const def = studyDef(n.s), settings = Object.entries(safeParams(n.s, p)).filter(([k, v]) => k !== 'src' && !(quiet.includes(k) && v === dflt[k])).map(([k, v]) => k === 'length' || k === 'type' ? String(v) : k + ' ' + v).join(' ');
        const outLabel = n.out && n.out !== def.outputs[0][0] ? ' ' + (def.outputs.find(o => o[0] === n.out)?.[1] || n.out) : '';
        const of = n.in !== undefined ? ' of (' + describeNode(n.in, resolveRule) + ')' : p.src && p.src !== (def.defaultSrc ?? 'close') ? ' of ' + p.src : '';
        const u = unitOf(n), unit = u === 'distance' ? ' (ticks)' : u === 'mixed' ? ' (mixed units)' : '';
        return s.label + (settings ? ' ' + settings : '') + outLabel + unit + of + (n.prov === true ? ' (provisional values)' : '') + ago(n.off);
      }
      const ps = [p.length, p.band ? (p.band > 0 ? '+' : '') + p.band + 'σ' : null, p.src && p.src !== 'close' ? 'of ' + p.src : null].filter(x => x != null).join(' ');
      return (s?.label || n.s) + (ps ? ' ' + ps : '') + ago(n.off);
    }
    case 'dd': {
      const p = n.p || {}, r = p.mode === 'classic' ? null : p.ranges?.[n.range - 1];
      const which = (p.mode === 'classic' ? 'classic' : p.mode === 'bands' ? 'band ' + n.range + ' (|Δ| ' + (r ? (r.min || 0) + (r.max > 0 ? '–' + r.max : '+') : '?') + ')' : 'range ' + n.range + ' (sizes ' + (r ? (r.min || 0) + (r.max > 0 ? '–' + r.max : '+') : '?') + ')') + (p.group > 1 ? ', sum of ' + p.group + ' bars' : '');
      const unit = p.input === 'trades' ? 'trades, counted' : p.input === 'aggregate' ? 'aggregated orders, contracts' : p.input === 'order' ? 'resting orders added − pulled, contracts' : 'volume, contracts';
      return 'Deep Delta ' + which + ' ' + (ddChoice(DD.outputs, n.out) ? DD.outputs[n.out] : String(n.out)).toLowerCase() + ' (' + unit + ')' + ago(n.off);
    }
    case 'fp': {
      const p = fpSettings(n.p), d = fpSettings({}), extra = [p.rows !== 1 ? p.rows + '-tick rows' : null, p.minSize > 0 ? 'size ≥ ' + p.minSize + ' per ' + p.unit : null,
        /Imb|stacked/.test(n.f) ? p.ratio + ':1, min ' + p.minVolume + (n.f.startsWith('stacked') ? ', ' + p.stack + ' rows' : '') + (p.compare !== d.compare ? ', same price' : '') + (p.zero !== d.zero ? ', zero opposite ' + p.zero : '') : null].filter(Boolean);
      return 'footprint ' + FP_OUTPUTS[n.f]?.[0].toLowerCase() + (extra.length ? ' (' + extra.join('; ') + ')' : '') + ago(n.off);
    }
    case 'stat': return 'bar statistic ' + STAT_OUTPUTS[n.f]?.[0].toLowerCase() + (n.f.startsWith('cot') && n.p?.cotFrom === 'last' ? ' (from the last print at the extreme)' : '') + ago(n.off);
    case 'mbo': { const p = n.p || {}; return MBO_OUTPUTS[n.f]?.[0].replace(/ \(kind.*\)$/, '').toLowerCase() + (n.f === 'count' ? ' (' + (p.kind ?? 'any') + (p.basis && p.basis !== 'any' ? ', ' + p.basis : '') + (p.minSize ? ', ≥ ' + p.minSize : '') + ')' : '') + ago(n.off); }
    case 'liq': return LIQ_OUTPUTS[n.f]?.toLowerCase() + ' within ' + (n.p?.depth ?? 10) + ' ticks (approximate)' + ago(n.off);
    case 'opt': return OPT_OUTPUTS[n.f]?.toLowerCase() + ago(n.off);
    case 'time': return TIME_OUTPUTS[n.f]?.toLowerCase() + ago(n.off);
    case 'regime': return 'TD Regime: ' + (REGIME_OUTPUTS[n.f] || n.f).replace(/^Regime /, '').toLowerCase() + (n.prov ? ' (provisional: the forming minute)' : '');
    case 'ib': { const p = { ...IB_DEFAULTS, ...(n.p || {}) }; return 'Initial Balance ' + p.session.toUpperCase() + ' ' + p.minutes + ' min ' + (IB_OUTPUTS[n.f]?.[0] || n.f).replace(/^IB /, '') + (n.f === 'extUp' || n.f === 'extDown' ? ' ×' + p.multiple : '') + (n.prov ? ' (provisional values)' : '') + ago(n.off); }
    case 'when': {
      const p = n.p || {};
      return n.w === 'window' ? 'bar starts ' + p.from + '–' + p.to + (p.zone ? ' ' + p.zone : '') : n.w === 'segment' ? 'bar starts in ' + p.name + ' (' + p.preset + ')' : n.w === 'weekday' ? 'trade date on ' + (p.days || []).map(d => ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri'][d]).join('/') : (WHEN_KINDS[n.w] || n.w).toLowerCase();
    }
    case 'flow': { const f = FLOWS[n.f]; const p = n.p || {}; return (f?.label || n.f) + (n.f.startsWith('stacked') ? ' (' + (p.rows ?? 3) + ' rows, ' + (p.ratio ?? 3) + ':1, min ' + (p.minVolume ?? 5) + (p.compare === 'horizontal' ? ', same price' : '') + (p.zero && p.zero !== 'minimum' ? ', zero opposite ' + p.zero : '') + ')' : n.f === 'signal' ? ' (' + (p.kind ?? 'any') + (p.minSize ? ' ≥ ' + p.minSize : '') + ')' : '') + ago(n.off); }
    case 'math': return n.op === 'abs' ? '|' + describeNode(n.a, resolveRule) + '|' : n.op === 'neg' ? '−(' + describeNode(n.a, resolveRule) + ')' : n.op === 'min' || n.op === 'max' ? n.op + '(' + describeNode(n.a, resolveRule) + ', ' + describeNode(n.b, resolveRule) + ')' : '(' + describeNode(n.a, resolveRule) + ' ' + n.op.replace('*', '×').replace('/', '÷') + ' ' + describeNode(n.b, resolveRule) + ')';
    case 'cmp': return describeNode(n.a, resolveRule) + ' ' + OPS[n.op] + ' ' + describeNode(n.b, resolveRule);
    case 'cross': return describeNode(n.a, resolveRule) + ' crosses ' + n.dir + ' ' + describeNode(n.b, resolveRule);
    case 'and': return n.args.map(x => (x.k === 'or' ? '(' + describeNode(x, resolveRule) + ')' : describeNode(x, resolveRule))).join(' AND ');
    case 'or': return n.args.map(x => (x.k === 'and' ? '(' + describeNode(x, resolveRule) + ')' : describeNode(x, resolveRule))).join(' OR ');
    case 'not': return 'NOT (' + describeNode(n.a, resolveRule) + ')';
    case 'rule': return '[' + (resolveRule(n.id)?.name || n.id) + ']';
  }
  return '?';
}

// ---- parameters (for comparing variants of one rule) -------------------------------------------------

/**
 * The numbers in a rule that can be varied: constants, prices, study settings (length, band) and
 * order-flow settings (rows, ratio, minVolume, minSize). Each: { path: (string|number)[], value,
 * label } — path from the rule object (e.g. ['expr','args',0,'b','p','length']).
 * @param {any} rule @returns {{ path: (string|number)[], value: number, label: string }[]}
 */
export function paramTargets(rule) {
  const out = [];
  const where = p => p.slice(1).map(x => typeof x === 'number' ? 'part ' + (x + 1) : x === 'a' ? 'left side' : x === 'b' ? 'right side' : null).filter(Boolean).join(' › ') || 'rule';
  const walk = (n, path) => {
    if (!n || typeof n !== 'object') return;
    if (n.k === 'num' || n.k === 'price') out.push({ path: [...path, 'v'], value: n.v, label: where(path) + ': ' + (n.k === 'price' ? 'price ' : '') + n.v });
    if ((n.k === 'study' || n.k === 'flow') && n.p) for (const [k, v] of Object.entries(n.p)) if (typeof v === 'number') out.push({ path: [...path, 'p', k], value: v, label: where(path) + ': ' + ((n.k === 'study' ? studyOf(n.s)?.label : FLOWS[n.f]?.label) || '') + ' ' + k + ' ' + v });
    if ((n.k === 'fp' || n.k === 'mbo' || n.k === 'liq' || n.k === 'ib') && n.p) for (const [k, v] of Object.entries(n.p)) if (typeof v === 'number') out.push({ path: [...path, 'p', k], value: v, label: where(path) + ': ' + describeNode({ ...n, off: 0 }) + ' ' + k + ' ' + v });
    if (n.k === 'dd' && n.p?.mode === 'ranges' && Array.isArray(n.p.ranges) && n.p.ranges[n.range - 1]) for (const b of ['min', 'max']) out.push({ path: [...path, 'p', 'ranges', n.range - 1, b], value: n.p.ranges[n.range - 1][b], label: where(path) + ': Deep Delta range ' + n.range + ' ' + b + ' size ' + n.p.ranges[n.range - 1][b] });
    if (n.k === 'study' && n.p?.length === undefined && STUDIES[n.s]?.params.length) out.push({ path: [...path, 'p', 'length'], value: STUDIES[n.s].params.length[2], label: where(path) + ': ' + STUDIES[n.s].label + ' length ' + STUDIES[n.s].params.length[2] });
    if (Array.isArray(n.args)) n.args.forEach((x, i) => walk(x, [...path, 'args', i]));
    for (const k of ['a', 'b', 'in']) if (n[k]) walk(n[k], [...path, k]);
  };
  walk(rule.expr, ['expr']);
  return out;
}

/** A copy of the rule with the number at `path` set to `value` (the rule itself is unchanged). @param {any} rule @param {(string|number)[]} path @param {number} value */
export function withParam(rule, path, value) {
  const copy = structuredClone(rule); let o = copy;
  for (let i = 0; i < path.length - 1; i++) { if (o[path[i]] == null) o[path[i]] = {}; o = o[path[i]]; }
  o[path[path.length - 1]] = value;
  return copy;
}

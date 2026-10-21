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
//
// Unavailable values are null, never 0: before warm-up, a missing input (a history bar
// without aggressor sides or footprint, no prior session yet), division by zero. Arithmetic
// and comparisons with null give null; and/or use three-valued logic (false AND null = false,
// true OR null = true); a bar matches only when the rule is exactly true. Rules see only
// completed bars, and every input at bar i uses bars ≤ i — nothing repaints once a bar closes.

import { sma, ema, vwap, cvd, unfinished, highest, lowest, poc } from './indicators.mjs';
import { imbalances } from './orderflow.mjs';
import { STUDYLIB, checkStudyParams, studyParams, computeStudy, outputUnit, needsPriceInput, VARIANT_PARAMS } from './studylib.mjs';
import { deepDelta, DEEPDELTA_INPUTS, DEEPDELTA_VERSION } from './deepdelta.mjs';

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
};
/** Order-flow conditions (booleans): name → { label, params }. */
export const FLOWS = {
  stackedBuy: { label: 'Stacked buy imbalances', params: { rows: [2, 20, 3], ratio: [1.1, 20, 3], minVolume: [0, 1e6, 5] }, needs: 'footprint' },
  stackedSell: { label: 'Stacked sell imbalances', params: { rows: [2, 20, 3], ratio: [1.1, 20, 3], minVolume: [0, 1e6, 5] }, needs: 'footprint' },
  unfinishedHigh: { label: 'Unfinished auction at the high', params: {}, needs: 'footprint' },
  unfinishedLow: { label: 'Unfinished auction at the low', params: {}, needs: 'footprint' },
  signal: { label: 'Order-flow signal in the bar', params: { minSize: [0, 1e9, 0] }, kinds: ['any', 'iceberg', 'sweep', 'absorption'] },
};
/**
 * Deep Delta inputs (node {k: 'dd'}): the chart/DOM Deep Delta (src/core/deepdelta.mjs), one range's
 * per-bar output. The vendor's "Order" execution unit has no specification and stays blocked.
 */
export const DD = {
  modes: { classic: 'Classic (all executions)', ranges: 'Size ranges (each its own filter)', bands: 'Magnitude bands of the bar\'s delta (each its own filter)' },
  inputs: { volume: 'Volume (each print, contracts)', aggregate: 'Aggregated orders (same time and side, contracts)', trades: 'Trades (count of prints)' },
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
export const CMP = ['>', '>=', '<', '<=', '==', '!='];

// ---- validation ----------------------------------------------------------------------------------

// ---- simulated-cost settings saved with a rule (docs/BACKTEST.md; F15.05 / E13) ----------------------
// rule.costs = { version: 1, quantity, feePerUnit, slippageTicks, fill: 'touch' | 'through', delayBars }.
// Optional: a rule without costs runs with DEFAULT_COSTS. Pattern alerts ignore it.
export const COSTS_VERSION = 1;
export const DEFAULT_COSTS = Object.freeze({ version: COSTS_VERSION, quantity: 1, feePerUnit: 0, slippageTicks: 0, fill: 'touch', delayBars: 0 });
/** [min, max, whole number] for each numeric cost setting. */
export const COST_LIMITS = Object.freeze({ quantity: [1, 100000, true], feePerUnit: [0, 10000, false], slippageTicks: [0, 1000, true], delayBars: [0, 500, true] });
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
  for (const name of Object.keys(c)) if (!(name in DEFAULT_COSTS)) errors.push({ path: '$.costs.' + name, message: 'unknown cost setting ' + name });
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
  const params = (def, p, path) => {
    for (const [name, [min, max]] of Object.entries(def)) {
      const v = p?.[name]; if (v === undefined) continue;
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) err(path + '.p.' + name, name + ' must be a number ' + min + '–' + max);
      else if ((name === 'length' || name === 'rows') && !Number.isInteger(v)) err(path + '.p.' + name, name + ' must be a whole number');
    }
    for (const name of Object.keys(p || {})) if (!(name in def) && name !== 'src' && name !== 'kind') err(path + '.p.' + name, 'unknown setting ' + name);
  };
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
        const s = STUDIES[n.s]; if (!s) return err(path + '.s', 'unknown study ' + n.s);
        if (s.lib) {
          for (const m of checkStudyParams(n.s, n.p)) err(path + '.p', m);
          if (STUDYLIB[n.s].input === 'tape') needs.add('tape'); // reads the trade tape: unknown on history bars
          if (n.out !== undefined && !s.outputs.includes(n.out)) err(path + '.out', 'unknown output ' + n.out + ' (one of ' + s.outputs.join(', ') + ')');
          let inner = 0;
          if (n.in !== undefined) {
            if (!s.src) err(path + '.in', s.label + ' uses the bars, not an input series');
            else {
              const r = walk(n.in, path + '.in', depth + 1); if (r.type && r.type !== 'num') err(path + '.in', 'needs a number'); inner = r.warmup;
              const u = r.type === 'num' ? unitOf(n.in) : null;
              if (u === 'mixed') err(path + '.in', 'mixes units (e.g. volume and price): give ' + s.label + ' one kind of value');
              else if (u && needsPriceInput(n.s) && u !== 'level') err(path + '.in', s.label + ' needs a price input');
            }
          } else if (s.src) { const src = n.p?.src ?? STUDYLIB[n.s].defaultSrc ?? 'close'; if (!FIELDS[src]) err(path + '.p.src', 'unknown source ' + src); else { if (FIELDS[src].needs) needs.add(FIELDS[src].needs); if (needsPriceInput(n.s) && FIELD_UNITS[src] !== 'level') err(path + '.p.src', s.label + ' needs a price input'); } }
          let w = 0; try { w = STUDYLIB[n.s].warmup(studyParams(n.s, n.p)); } catch { /* reported above */ }
          return { type: 'num', warmup: off(n, path) + inner + w };
        }
        if (n.in !== undefined || n.out !== undefined) err(path, (n.in !== undefined ? 'in' : 'out') + ' is only for study-library studies');
        params(s.params, n.p, path); if (s.needs) needs.add(s.needs);
        if (s.src) { const src = n.p?.src ?? 'close'; if (!FIELDS[src]) err(path + '.p.src', 'unknown source ' + src); else if (FIELDS[src].needs) needs.add(FIELDS[src].needs); }
        const length = s.params.length ? (n.p?.length ?? s.params.length[2]) : 1;
        return { type: 'num', warmup: off(n, path) + (s.params.length ? length - 1 : 0) };
      }
      case 'dd': {
        const p = n.p;
        if (!p || typeof p !== 'object' || Array.isArray(p)) return err(path + '.p', 'needs Deep Delta settings');
        for (const name of Object.keys(p)) if (!['mode', 'input', 'ranges', 'group'].includes(name)) err(path + '.p.' + name, 'unknown setting ' + name);
        if (p.group !== undefined && !(Number.isInteger(p.group) && p.group >= 1 && p.group <= 500)) err(path + '.p.group', 'bars grouped must be a whole number 1–500');
        for (const name of Object.keys(n)) if (!['k', 'p', 'range', 'out', 'off'].includes(name)) err(path + '.' + name, 'unknown part ' + name);
        if (!ddChoice(DD.modes, p.mode)) err(path + '.p.mode', 'mode must be classic or ranges'); // (or bands; the message is kept as the existing tests state it)
        if (p.input === 'order' || p.input === 'orders') err(path + '.p.input', 'the "Order" execution unit has no specification and is not available (blocked)');
        else if (!DEEPDELTA_INPUTS.includes(p.input)) err(path + '.p.input', 'execution unit must be one of ' + DEEPDELTA_INPUTS.join(', '));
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
        params(f.params, n.p, path); if (f.needs) needs.add(f.needs);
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
 * @param {{ sessionOf?: (startUs: number) => any, toTick?: (price: number) => number, signals?: {time: number, at?: number, kind: string, size: number, hist?: [number, number][], histGap?: [number, number]}[], resolveRule?: (id: string) => any, periodUs?: number, barEnds?: number[], tickSize?: number, tape?: any, exchange?: string | null }} [ctx]
 * @returns {{ values: (boolean | null)[], warmup: number }}
 */
export function evaluateRule(rule, bars, ctx = {}) {
  const check = validateRule(rule, ctx.resolveRule);
  if (!check.ok) throw Error('Invalid rule: ' + check.errors.map(e => e.path + ' ' + e.message).join('; '));
  const n = bars.length, cache = new Map(), sessionOf = ctx.sessionOf || (() => 0);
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
  const libSeries = node => memo('L:' + JSON.stringify([node.s, node.p, node.out, node.in]), () => {
    const def = STUDYLIB[node.s], x = def.input === 'series' ? (node.in !== undefined ? seriesOf(node.in) : fieldSeries(node.p?.src ?? def.defaultSrc ?? 'close')) : undefined;
    const r = computeStudy(node.s, bars, { p: Object.fromEntries(Object.entries(node.p || {}).filter(([k]) => k !== 'src')), x, sessionOf, tickSize: ctx.tickSize || 1, tape: ctx.tape || null, exchange: ctx.exchange || null });
    return r[node.out ?? def.outputs[0][0]];
  });
  // Deep Delta: the chart/DOM calculation on these bars and the given tape, one run per settings. A bar
  // whose tape rows are not in the tape given (or no tape at all) is unavailable, never zero.
  const ddDiag = { noDetail: new Set(), unknownSide: new Set() };
  const ddSeries = node => memo('D:' + JSON.stringify([node.p.mode, node.p.input, node.p.ranges, node.p.group, node.range, node.out]), () => {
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
  const signals = ctx.signals || [];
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
        const d = FLOWS[f].params, imb = imbalances(b.fp, p.ratio ?? d.ratio[2], p.minVolume ?? d.minVolume[2], 1, p.rows ?? d.rows[2]);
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
      case 'study': { const j = i - (node.off || 0); return j < 0 ? null : (STUDIES[node.s]?.lib ? libSeries(node) : studySeries(node.s, node.p))[j]; }
      case 'flow': { const j = i - (node.off || 0); return j < 0 ? null : flowAt(node.f, node.p, j); }
      case 'dd': { const j = i - (node.off || 0); return j < 0 ? null : ddSeries(node)[j]; }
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
  if (memoHasDd(cache)) return { values, warmup: check.warmup, deepDelta: { noDetail: [...ddDiag.noDetail].sort((a, b) => a - b), unknownSide: [...ddDiag.unknownSide].sort((a, b) => a - b) } };
  return { values, warmup: check.warmup };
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
    if (n.k === 'study' && STUDIES[n.s]?.lib && STUDYLIB[n.s].input === 'tape') out.tapeStudy = true;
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
    case 'study': {
      const s = STUDIES[n.s]; if (!s) return 'none';
      if (s.lib) {
        const def = STUDYLIB[n.s], input = def.input !== 'series' ? 'level' : n.in !== undefined ? unitOf(n.in) : FIELD_UNITS[n.p?.src ?? def.defaultSrc ?? 'close'] ?? 'none';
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
      const s = STUDIES[n.s]; const p = n.p || {};
      if (s?.lib && n.s === 'vwapx') {
        const q = safeParams(n.s, p), out = n.out && n.out !== 'mid' ? ' ' + (STUDYLIB.vwapx.outputs.find(o => o[0] === n.out)?.[1] || n.out) + (n.out === 'upper' || n.out === 'lower' ? ' (' + (q.envelope === 'percent' ? '±' + q.band + '%' : '±' + q.band + 'σ') + ')' : '') : '';
        const period = q.mode === 'session' ? 'session' : q.mode === 'anchored' ? 'from ' + (q.anchor || '(no anchor set)') : 'rolling ' + q.value + { seconds: 's', minutes: 'm', orders: ' orders' }[q.mode];
        return 'VWAP ' + period + out + (n.out === 'sd' ? ' (ticks)' : '') + ago(n.off);
      }
      if (s?.lib) {
        // Settings added as variants (studylib VARIANT_PARAMS) are named only when they differ from their default.
        const quiet = VARIANT_PARAMS[n.s] || [], dflt = studyParams(n.s, {});
        const def = STUDYLIB[n.s], settings = Object.entries(safeParams(n.s, p)).filter(([k, v]) => k !== 'src' && !(quiet.includes(k) && v === dflt[k])).map(([k, v]) => k === 'length' || k === 'type' ? String(v) : k + ' ' + v).join(' ');
        const outLabel = n.out && n.out !== def.outputs[0][0] ? ' ' + (def.outputs.find(o => o[0] === n.out)?.[1] || n.out) : '';
        const of = n.in !== undefined ? ' of (' + describeNode(n.in, resolveRule) + ')' : p.src && p.src !== (def.defaultSrc ?? 'close') ? ' of ' + p.src : '';
        const u = unitOf(n), unit = u === 'distance' ? ' (ticks)' : u === 'mixed' ? ' (mixed units)' : '';
        return s.label + (settings ? ' ' + settings : '') + outLabel + unit + of + ago(n.off);
      }
      const ps = [p.length, p.band ? (p.band > 0 ? '+' : '') + p.band + 'σ' : null, p.src && p.src !== 'close' ? 'of ' + p.src : null].filter(x => x != null).join(' ');
      return (s?.label || n.s) + (ps ? ' ' + ps : '') + ago(n.off);
    }
    case 'dd': {
      const p = n.p || {}, r = p.mode === 'classic' ? null : p.ranges?.[n.range - 1];
      const which = (p.mode === 'classic' ? 'classic' : p.mode === 'bands' ? 'band ' + n.range + ' (|Δ| ' + (r ? (r.min || 0) + (r.max > 0 ? '–' + r.max : '+') : '?') + ')' : 'range ' + n.range + ' (sizes ' + (r ? (r.min || 0) + (r.max > 0 ? '–' + r.max : '+') : '?') + ')') + (p.group > 1 ? ', sum of ' + p.group + ' bars' : '');
      const unit = p.input === 'trades' ? 'trades, counted' : p.input === 'aggregate' ? 'aggregated orders, contracts' : 'volume, contracts';
      return 'Deep Delta ' + which + ' ' + (ddChoice(DD.outputs, n.out) ? DD.outputs[n.out] : String(n.out)).toLowerCase() + ' (' + unit + ')' + ago(n.off);
    }
    case 'flow': { const f = FLOWS[n.f]; const p = n.p || {}; return (f?.label || n.f) + (n.f.startsWith('stacked') ? ' (' + (p.rows ?? 3) + ' rows, ' + (p.ratio ?? 3) + ':1, min ' + (p.minVolume ?? 5) + ')' : n.f === 'signal' ? ' (' + (p.kind ?? 'any') + (p.minSize ? ' ≥ ' + p.minSize : '') + ')' : '') + ago(n.off); }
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
    if ((n.k === 'study' || n.k === 'flow') && n.p) for (const [k, v] of Object.entries(n.p)) if (typeof v === 'number') out.push({ path: [...path, 'p', k], value: v, label: where(path) + ': ' + ((n.k === 'study' ? STUDIES[n.s]?.label : FLOWS[n.f]?.label) || '') + ' ' + k + ' ' + v });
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

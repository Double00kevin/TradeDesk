// Study modules installed at runtime (docs/TOOLS.md#studies): a trusted tool of kind "study" registers studies through
// host.registerStudy(def). They join the study library under 'rt.<tool>.<id>' (chart type 'lib:rt.<tool>.<id>'), so the chart's
// library-study path computes and draws them; studyDef / outputUnit (studylib.mjs) look here last. Pure: no DOM.
export const RUNTIME_STUDIES = {};
export const RUNTIME_STUDY_LIMITS = { perTool: 8, outputs: 8, params: 12, computeMs: 50 };
const UNITS = ['level', 'distance', 'volume', 'count', 'none'];
const SID = /^[a-z][a-z0-9]{0,23}$/, KEY = /^[a-z][a-zA-Z0-9]{0,23}$/;
let listeners = new Set();
/** Called after the registry changes (charts redraw, the Studies dialog lists the new types). */
export function onRuntimeStudies(fn) { listeners.add(fn); return () => listeners.delete(fn); }
const changed = () => { for (const fn of listeners) { try { fn(); } catch (e) { console.warn('[studies] listener failed', e); } } };

/** A copy of the bars a module may see (never the chart's own objects). */
function plainBars(bars) {
  return bars.map(b => Object.freeze({ start: b.start, open: b.open, high: b.high, low: b.low, close: b.close, volume: b.volume, buy: b.buy, sell: b.sell, trades: b.trades }));
}
/** Check one definition; returns the error or null. */
export function checkRuntimeStudy(def) {
  if (!def || typeof def !== 'object') return 'not an object';
  if (!SID.test(def.id || '')) return 'id must be a lower-case name of up to 24 letters/digits';
  if (typeof def.label !== 'string' || !def.label || def.label.length > 80) return 'label (1–80 characters) missing';
  if (!['overlay', 'pane'].includes(def.place)) return 'place must be overlay or pane';
  if (!['bars', 'series'].includes(def.input)) return 'input must be bars or series';
  if (!Array.isArray(def.outputs) || !def.outputs.length || def.outputs.length > RUNTIME_STUDY_LIMITS.outputs || def.outputs.some(o => !Array.isArray(o) || !KEY.test(o[0] || '') || typeof o[1] !== 'string')) return 'outputs must be 1–8 [key, label] pairs';
  for (const [k] of def.outputs) if (!UNITS.includes(def.units?.[k])) return 'output ' + k + ' needs a unit (' + UNITS.join(', ') + ')';
  const params = def.params || {};
  if (typeof params !== 'object' || Object.keys(params).length > RUNTIME_STUDY_LIMITS.params) return 'at most 12 params';
  for (const [k, s] of Object.entries(params)) {
    if (!KEY.test(k) || k === 'src' || k === 'place' || k === 'color') return 'invalid param name ' + k;
    if (Array.isArray(s)) { if (!(Number.isFinite(s[0]) && Number.isFinite(s[1]) && Number.isFinite(s[2]) && s[0] <= s[2] && s[2] <= s[1]) || (s[3] !== undefined && s[3] !== 'int')) return 'param ' + k + ' must be [min, max, default, \'int\'?]'; }
    else if (!s || !Array.isArray(s.options) || !s.options.length || s.options.length > 20 || !s.options.every(o => typeof o === 'string') || !s.options.includes(s.default)) return 'param ' + k + ' must be { options, default }';
  }
  if (typeof def.compute !== 'function') return 'compute(bars, p) missing';
  return null;
}
/**
 * Register a tool's study (trusted modules only — the caller checks trust). The stored definition wraps compute: the module
 * gets copies of the bars, its result is checked (an array of the bars' length per output, numbers or null) and timed — a
 * compute taking computeMs or more stops the study until the module is registered again.
 */
export function registerRuntimeStudy(tool, version, def) {
  const err = checkRuntimeStudy(def); if (err) throw Error('study module ' + tool + ': ' + err);
  const id = 'rt.' + tool + '.' + def.id;
  if (Object.keys(RUNTIME_STUDIES).filter(k => k.startsWith('rt.' + tool + '.')).length >= RUNTIME_STUDY_LIMITS.perTool && !RUNTIME_STUDIES[id]) throw Error('study module ' + tool + ': at most 8 studies');
  const outputs = def.outputs.map(o => [o[0], o[1]]), keys = outputs.map(o => o[0]);
  const entry = { label: def.label + ' (tool ' + tool + ' ' + version + ')', place: def.place, input: def.input, outputs, units: { ...def.units }, params: { ...(def.params || {}) }, runtime: { tool, version, stopped: null },
    compute: ({ x, bars, p, tickSize }) => {
      if (entry.runtime.stopped) throw Error(entry.runtime.stopped);
      const t0 = performance.now();
      const r = def.compute({ bars: plainBars(bars), x: x ? x.slice() : null, p: { ...p }, tickSize });
      const ms = performance.now() - t0;
      if (ms >= RUNTIME_STUDY_LIMITS.computeMs) { entry.runtime.stopped = def.label + ' stopped: over budget (one compute took ' + Math.round(ms) + ' ms; limit ' + RUNTIME_STUDY_LIMITS.computeMs + ' ms)'; throw Error(entry.runtime.stopped); }
      if (!r || typeof r !== 'object') throw Error(def.label + ': compute returned no outputs');
      const out = {};
      for (const k of keys) {
        const v = r[k];
        if (!Array.isArray(v) || v.length !== bars.length) throw Error(def.label + ': output ' + k + ' must have one value per bar (' + bars.length + ')');
        for (const y of v) if (!(y === null || (typeof y === 'number' && Number.isFinite(y)))) throw Error(def.label + ': output ' + k + ' holds a value that is not a number or null');
        out[k] = v;
      }
      return out;
    } };
  RUNTIME_STUDIES[id] = entry;
  return id;
}
/** Remove every study of a tool (removed or changed module). */
export function unregisterTool(tool) { let n = 0; for (const k of Object.keys(RUNTIME_STUDIES)) if (k.startsWith('rt.' + tool + '.')) { delete RUNTIME_STUDIES[k]; n++; } return n; }
export function notifyRuntimeStudies() { changed(); }
/** Run a module's register(host): returns the registered ids and the errors (each study registered on its own). */
export function loadStudyModule(tool, version, mod) {
  const ids = [], errors = [];
  if (!mod || typeof mod.register !== 'function') return { ids, errors: ['study module ' + tool + ' has no register(host)'] };
  try { mod.register({ api: 2, registerStudy: def => { try { ids.push(registerRuntimeStudy(tool, version, def)); } catch (e) { errors.push(e.message); } } }); }
  catch (e) { errors.push('study module ' + tool + ': register failed: ' + e.message); }
  return { ids, errors };
}

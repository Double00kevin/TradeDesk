// Pattern Builder editor: edits a rule's expression tree in place (src/core/pattern.mjs) —
// groups (all of / any of / not), comparisons and crosses between bar values, studies,
// session levels, numbers, prices and arithmetic, Deep Delta (the chart/DOM calculation: settings,
// size range and output), order-flow conditions and saved rules. Step 7b (docs/PATTERN.md): TradeDesk's
// own studies with the provisional choice, footprint and bar-statistics inputs, order-flow signal / MBO
// inputs, liquidity added / removed, option panes, session time and session / calendar windows; inputs the
// linked market cannot supply are disabled with the reason.
// Every change is validated; problems are listed in plain words with where they are.

import { studyDef } from '../../core/studylib.mjs';
import { h } from '../ui';
import { FIELDS, ruleStudies, studyOf, FLOWS, CMP, DD, INPUTS, ddDefaultRanges, unitOf, validateRule, describeNode } from '../../core/pattern.mjs';
import { provisionalOf, mboNeedsBook, FP_CHOICES } from '../../core/rule-inputs.mjs';
import { SESSION_PRESETS } from '../../core/calendar-sessions.mjs';

/** Why inputs the linked market cannot supply are unavailable (null / absent = available). */
export type InputAvailability = { mbo?: string | null; heat?: string | null; options?: string | null; calendar?: string | null };
const OPERAND_KINDS: [string, string][] = [['field', 'Bar value'], ['stat', 'Bar statistic'], ['fp', 'Footprint'], ['study', 'Study / level'], ['dd', 'Deep Delta'], ['mbo', 'Order-flow signals / MBO'], ['liq', 'Liquidity added / removed'], ['opt', 'Options'], ['time', 'Session time'], ['num', 'Number'], ['price', 'Price'], ['math', 'Calculation']];
/** A new part of each step-7b kind, with its defaults. */
export function newOperand(kind: string): Node {
  switch (kind) {
    case 'stat': return { k: 'stat', f: 'cotHigh', p: {}, off: 0 };
    case 'fp': return { k: 'fp', f: 'buyImb', p: {}, off: 0 };
    case 'mbo': return { k: 'mbo', f: 'stop', p: {}, off: 0 };
    case 'liq': return { k: 'liq', f: 'net', p: { depth: 10 }, off: 0 };
    case 'opt': return { k: 'opt', f: 'summary', off: 0 };
    case 'time': return { k: 'time', f: 'sinceRthOpen', off: 0 };
  }
  return { k: 'num', v: 0 };
}

type Node = any;
const OP_LABEL: Record<string, string> = { '>': '>', '>=': '≥', '<': '<', '<=': '≤', '==': '=', '!=': '≠', 'cross-above': 'crosses above', 'cross-below': 'crosses below' };
const MATH_LABEL: Record<string, string> = { '+': '+', '-': '−', '*': '×', '/': '÷', min: 'min', max: 'max', abs: 'abs', neg: 'negative' };

export const newCondition = (): Node => ({ k: 'cmp', op: '>', a: { k: 'field', f: 'close', off: 0 }, b: { k: 'study', s: 'ema', p: { length: 20 }, off: 0 } });
export const newGroup = (k: 'and' | 'or' = 'and'): Node => ({ k, args: [newCondition()] });
/** A new Deep Delta input: the chart study's default ranges (1–5, 5–20, 20+), reading range 3's net delta. */
export const newDeepDelta = (): Node => ({ k: 'dd', p: { mode: 'ranges', input: 'volume', ranges: ddDefaultRanges() }, range: 3, out: 'delta', off: 0 });

/** Where a validation problem is, in words ("part 2 › left side › length"). */
export function pathWords(path: string) {
  return path.replace(/^\$\.expr/, 'Rule').replace(/^\$\./, '').replace(/\.args\[(\d+)\]/g, (_, i) => ' › part ' + (Number(i) + 1)).replace(/\.a\b/g, ' › left side').replace(/\.b\b/g, ' › right side')
    .replace(/\.p\.(\w+)/g, ' › $1').replace(/\.off/g, ' › bars ago').replace(/<([^>]+)>/g, ' › saved rule $1').replace(/\.(k|f|s|op|dir|v|id)\b/g, '');
}

export function patternEditor(doc: Document, rule: any, onChange: () => void, savedRules: () => { id: string; name: string }[], availability: () => InputAvailability = () => ({})) {
  const root = h('div', { class: 'pe', doc }), problems = h('div', { class: 'pe-problems', doc }), summary = h('div', { class: 'pe-summary dim', doc });
  const changed = () => { render(); onChange(); };
  const num = (value: number, set: (v: number) => void, attrs: Record<string, any> = {}) => {
    const el = h('input', { type: 'number', value: String(value), class: 'pe-num', doc, ...attrs }) as HTMLInputElement;
    el.addEventListener('change', () => { const v = el.value.trim() === '' ? NaN : Number(el.value); set(v); changed(); });
    return el;
  };
  const select = (options: [string, string][], value: string, set: (v: string) => void, cls = '') => {
    const el = h('select', { doc, class: 'pe-select ' + cls }, ...options.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement;
    el.value = value; el.addEventListener('change', () => { set(el.value); changed(); });
    return el;
  };
  const ago = (n: Node) => h('span', { class: 'pe-ago', doc }, num(n.off ?? 0, v => { n.off = v; }, { min: 0, max: 500, step: 1, title: 'Bars ago (0 = the bar being evaluated)', style: { width: '46px' } }), ' bars ago');
  const remove = (onRemove: (() => void) | null) => onRemove ? h('button', { class: 'icon-button pe-remove', title: 'Remove', doc, onclick: () => { onRemove(); changed(); } }, '✕') : null;

  /** A select whose options may be disabled with a reason ([value, label, reason | null]). */
  const selectWhy = (options: [string, string, string | null][], value: string, set: (v: string) => void, cls = '') => {
    const el = h('select', { doc, class: 'pe-select ' + cls }, ...options.map(([v, l, why]) => h('option', { value: v, doc, ...(why ? { disabled: true, title: why } : {}) }, why ? l + ' — unavailable' : l))) as HTMLSelectElement;
    el.value = value; el.addEventListener('change', () => { set(el.value); changed(); });
    return el;
  };
  /** The reason a part cannot be read on the linked market (shown beside it), or null. */
  const unavailable = (n: Node): string | null => {
    const a = availability();
    if (n.k === 'mbo' && mboNeedsBook(n)) return a.mbo ?? null;
    if (n.k === 'liq') return a.heat ?? null;
    if (n.k === 'opt') return a.options ?? null;
    if (n.k === 'dd' && n.p?.input === 'order') return a.mbo ?? null; // the per-order feed needs the market's MBO book (DEFINITIONS B1)
    if (n.k === 'time' || n.k === 'when') return a.calendar ?? null;
    return null;
  };
  const why = (n: Node) => { const r = unavailable(n); return r ? h('span', { class: 'warn pe-unavailable', title: r, doc }, ' ⚠ ' + r) : null; };
  /** Settings of a step-7b part: numbers from `spec` ([min, max, default, whole]) and choices. */
  const settings = (n: Node, spec: Record<string, any>, choices: Record<string, string[]> = {}) => {
    const out: HTMLElement[] = [];
    for (const [p, r] of Object.entries(spec)) out.push(h('span', { class: 'dim', doc }, ' ' + p + ' '), num(n.p?.[p] ?? r[2], v => { n.p = { ...n.p, [p]: v }; }, { min: r[0], max: r[1], step: r[3] ? 1 : 'any', style: { width: '58px' }, 'data-param': p }));
    for (const [p, list] of Object.entries(choices)) out.push(h('span', { class: 'dim', doc }, ' ' + p + ' '), select(list.map(o => [o, o] as [string, string]), n.p?.[p] ?? list[0], v => { n.p = { ...n.p, [p]: v }; }, 'pe-choice'));
    return out;
  };

  /** Editor for a number-valued part; `set` replaces it in its parent. */
  function operand(n: Node, set: (x: Node) => void): HTMLElement {
    const kind = ['field', 'study', 'dd', 'num', 'price', 'stat', 'fp', 'mbo', 'liq', 'opt', 'time'].includes(n.k) ? n.k : 'math', a = availability();
    const kindSel = selectWhy(OPERAND_KINDS.map(([k, l]) => [k, l, k === 'liq' ? a.heat ?? null : k === 'opt' ? a.options ?? null : k === 'time' ? a.calendar ?? null : null] as [string, string, string | null]), kind, v => {
      set(v === 'field' ? { k: 'field', f: 'close', off: 0 } : v === 'study' ? { k: 'study', s: 'ema', p: { length: 20 }, off: 0 } : v === 'dd' ? newDeepDelta() : v === 'num' ? { k: 'num', v: 0 } : v === 'price' ? { k: 'price', v: 0 } : v === 'math' ? { k: 'math', op: '-', a: n.k === 'math' ? n.a : n, b: { k: 'num', v: 0 } } : newOperand(v));
    }, 'pe-kind');
    const box = h('span', { class: 'pe-operand', doc }, kindSel);
    if (n.k === 'field') box.append(select(Object.entries(FIELDS).map(([k, f]: [string, any]) => [k, f.label]), n.f, v => { n.f = v; }, 'pe-field'), ago(n));
    else if (n.k === 'dd') box.append(deepDeltaEditor(n));
    else if (n.k === 'stat') {
      box.append(select(Object.entries(INPUTS.stat).map(([k, d]: [string, any]) => [k, d[0]]), n.f, v => { n.f = v; }, 'pe-stat'));
      if (String(n.f).startsWith('cot')) box.append(h('span', { class: 'dim', doc }, ' anchor '), select([['first', 'first print at the extreme'], ['last', 'last print at the extreme']], n.p?.cotFrom ?? 'first', v => { n.p = { ...n.p, cotFrom: v }; }, 'pe-cot'));
      box.append(ago(n));
    } else if (n.k === 'fp') {
      box.append(select(Object.entries(INPUTS.fp).map(([k, d]: [string, any]) => [k, d[0]]), n.f, v => { n.f = v; }, 'pe-fp'), ...settings(n, INPUTS.fpParams, FP_CHOICES as any), ago(n));
    } else if (n.k === 'mbo') {
      box.append(selectWhy(Object.entries(INPUTS.mbo).map(([k, d]: [string, any]) => [k, d[0], d[2] === 'mbo' ? a.mbo ?? null : null] as [string, string, string | null]), n.f, v => { n.f = v; if (v !== 'count') n.p = {}; else n.p = { kind: 'any', basis: 'any', minSize: 0 }; }, 'pe-mbo'));
      if (n.f === 'count') box.append(h('span', { class: 'dim', doc }, ' kind '), select(INPUTS.mboKinds.map((k: string) => [k, k] as [string, string]), n.p?.kind ?? 'any', v => { n.p = { ...n.p, kind: v }; }, 'pe-mbo-kind'),
        h('span', { class: 'dim', doc }, ' evidence '), select(INPUTS.mboBases.map((k: string) => [k, k] as [string, string]), n.p?.basis ?? 'any', v => { n.p = { ...n.p, basis: v }; }, 'pe-mbo-basis'),
        h('span', { class: 'dim', doc }, ' size ≥ '), num(n.p?.minSize ?? 0, v => { n.p = { ...n.p, minSize: v }; }, { min: 0, step: 1, style: { width: '58px' }, 'data-param': 'minSize' }));
      box.append(ago(n), why(n) || '');
    } else if (n.k === 'liq') {
      box.append(select(Object.entries(INPUTS.liq) as [string, string][], n.f, v => { n.f = v; }, 'pe-liq'), h('span', { class: 'dim', doc }, ' within '), num(n.p?.depth ?? 10, v => { n.p = { ...n.p, depth: v }; }, { min: 1, max: 50, step: 1, style: { width: '46px' }, 'data-param': 'depth' }), h('span', { class: 'dim', doc }, ' ticks (approximate)'), ago(n), why(n) || '');
    } else if (n.k === 'opt') {
      box.append(select(Object.entries(INPUTS.opt) as [string, string][], n.f, v => { n.f = v; }, 'pe-opt'), ago(n), why(n) || '');
    } else if (n.k === 'time') {
      box.append(select(Object.entries(INPUTS.time) as [string, string][], n.f, v => { n.f = v; }, 'pe-time'), ago(n), why(n) || '');
    }
    else if (n.k === 'study') {
      const all: Record<string, any> = ruleStudies(), def: any = studyOf(n.s), lib: any = studyDef(n.s);
      const list: [string, string][] = Object.entries(all).map(([k, s]: [string, any]) => [k, s.label]); if (!def) list.push([n.s, n.s + ' (not installed)']);
      box.append(select(list, n.s, v => {
        n.s = v; delete n.out; delete n.in; delete n.prov; const d: any = studyOf(v);
        n.p = Object.fromEntries(Object.entries(d.params).map(([p, r]: [string, any]) => [p, r[2]]));
      }, 'pe-study'));
      for (const [p, r] of Object.entries(def?.params || {}) as [string, any][]) box.append(h('span', { class: 'dim', doc }, ' ' + p + ' '), num(n.p?.[p] ?? r[2], v => { n.p = { ...n.p, [p]: v }; }, { min: r[0], max: r[1], step: lib?.params[p]?.[3] === 'int' || p === 'length' ? 1 : 0.01, style: { width: '58px' }, 'data-param': p }));
      // Study-library choices (moving-average type, pivot method…) and which output to use.
      if (lib) for (const [p, spec] of Object.entries(lib.params) as [string, any][]) {
        if (Array.isArray(spec)) continue;
        if (spec.text) { // an anchor / clock time typed in exchange time, or a register study's typed list; checked when the rule is validated
          const anchor = spec.text === 'anchor', clock = spec.text === 'clock';
          const t = h('input', { type: 'text', class: 'pe-text', 'data-param': p, value: n.p?.[p] ?? spec.default, placeholder: anchor ? 'YYYY-MM-DD HH:MM' : clock ? 'HH:MM' : '', size: anchor ? 16 : clock ? 6 : 24,
            title: anchor ? 'Anchor time in exchange time (YYYY-MM-DD HH:MM[:SS])' : clock ? 'Time of day in exchange time (HH:MM)' : 'Text setting (as in the chart study)', doc }) as HTMLInputElement;
          t.addEventListener('change', () => { n.p = { ...n.p, [p]: t.value.trim() }; changed(); });
          box.append(h('span', { class: 'dim', doc }, ' ' + p + ' '), t); continue;
        }
        box.append(h('span', { class: 'dim', doc }, ' ' + p + ' '), select(spec.options.map((o: string) => [o, o]), n.p?.[p] ?? spec.default, v => { n.p = { ...n.p, [p]: v }; }, 'pe-choice'));
      }
      if (lib && lib.outputs.length > 1) box.append(h('span', { class: 'dim', doc }, ' · '), select(lib.outputs.map((o: [string, string]) => [o[0], o[1]]), n.out ?? lib.outputs[0][0], v => { n.out = v; if (!provisionalOf(n.s, v)) delete n.prov; }, 'pe-output'));
      // Confirmed vs provisional (docs/PATTERN.md#confirmation): a rule reads confirmed values unless this is ticked.
      const prov = lib ? provisionalOf(n.s, n.out ?? lib.outputs[0][0]) : null;
      if (prov) {
        const cb = h('input', { type: 'checkbox', class: 'pe-prov', title: prov === 'always' ? 'This output is provisional: it can change or disappear later. Tick to read it anyway.' : 'This output is provisional on some bars (unknown there unless ticked).', doc }) as HTMLInputElement;
        cb.checked = n.prov === true; cb.addEventListener('change', () => { if (cb.checked) n.prov = true; else delete n.prov; changed(); });
        box.append(h('label', { class: 'dim pe-prov-label', doc }, ' ', cb, ' use provisional values'));
      }
      if (def?.src) {
        // Input: a bar value, or (study library) any number-valued part — a study of a study, of a calculation, of delta…
        const fieldOptions: [string, string][] = Object.entries(FIELDS).map(([k, f]: [string, any]) => [k, f.label]);
        const options: [string, string][] = lib ? [...fieldOptions, ['@expr', 'another value (study, calculation)…']] : fieldOptions;
        const current = n.in !== undefined ? '@expr' : n.p?.src ?? lib?.defaultSrc ?? 'close';
        box.append(h('span', { class: 'dim', doc }, ' of '), select(options, current, v => {
          if (v === '@expr') { n.in = { k: 'study', s: 'ema', p: { length: 20 }, off: 0 }; const { src: _s, ...rest } = n.p || {}; void _s; n.p = rest; }
          else { delete n.in; n.p = { ...n.p, src: v }; }
        }, 'pe-src'));
        if (n.in !== undefined) box.append(h('span', { doc }, '['), operand(n.in, x => { n.in = x; }), h('span', { doc }, ']'));
      }
      box.append(ago(n));
    } else if (n.k === 'num' || n.k === 'price') box.append(num(n.v, v => { n.v = v; }, { step: 'any', style: { width: '80px' } }));
    else {
      const unary = n.op === 'abs' || n.op === 'neg';
      box.append(h('span', { doc }, '('), operand(n.a, x => { n.a = x; }),
        select(Object.entries(MATH_LABEL), n.op, v => { n.op = v; if (v === 'abs' || v === 'neg') delete n.b; else n.b ??= { k: 'num', v: 0 }; }, 'pe-math'),
        ...(unary ? [] : [operand(n.b, x => { n.b = x; })]), h('span', { doc }, ')'));
    }
    return box;
  }

  /**
   * Deep Delta settings (the chart study's: mode, execution unit, four size ranges [min, max)), the
   * range read and its output. Ranges are independent filters; "Order" reads the per-order MBO feed (DEFINITIONS B1).
   */
  function deepDeltaEditor(n: Node): HTMLElement {
    n.p ??= { mode: 'ranges', input: 'volume', ranges: ddDefaultRanges() };
    if (!Array.isArray(n.p.ranges)) n.p.ranges = ddDefaultRanges();
    const box = h('span', { class: 'pe-dd', doc });
    box.append(select(Object.entries(DD.modes) as [string, string][], n.p.mode, v => {
      n.p = { ...n.p, mode: v };
      if (v === 'classic') delete n.range; else n.range = n.p.ranges.findIndex((r: any) => r.enabled) + 1 || 1;
    }, 'pe-dd-mode'));
    const orderWhy = availability().mbo ?? null; // Order needs the per-order MBO feed (DEFINITIONS B1)
    box.append(selectWhy(Object.entries(DD.inputs).map(([k, l]) => [k, l, k === 'order' && n.p.input !== 'order' ? orderWhy : null] as [string, string, string | null]), n.p.input, v => { n.p = { ...n.p, input: v }; }, 'pe-dd-input'));
    if (n.p.mode === 'ranges') {
      const ranges = h('span', { class: 'pe-dd-ranges', doc });
      n.p.ranges.forEach((r: any, i: number) => {
        const on = h('input', { type: 'checkbox', class: 'pe-dd-on', 'data-range': String(i + 1), title: 'Range ' + (i + 1) + ' on', doc }) as HTMLInputElement; on.checked = Boolean(r.enabled);
        on.addEventListener('change', () => { n.p.ranges[i] = { ...n.p.ranges[i], enabled: on.checked }; changed(); });
        ranges.append(h('span', { class: 'pe-dd-range', 'data-range': String(i + 1), doc }, on, h('span', { class: 'dim', doc }, ' R' + (i + 1) + ' ≥'),
          num(r.min, v => { n.p.ranges[i] = { ...n.p.ranges[i], min: v }; }, { min: 0, max: DD.maxSize, step: 1, class: 'pe-num pe-dd-min', 'data-range': String(i + 1), title: 'Range ' + (i + 1) + ' minimum execution size (≥; 0 = none)', style: { width: '58px' } }),
          h('span', { class: 'dim', doc }, '<'),
          num(r.max, v => { n.p.ranges[i] = { ...n.p.ranges[i], max: v }; }, { min: 0, max: DD.maxSize, step: 1, class: 'pe-num pe-dd-max', 'data-range': String(i + 1), title: 'Range ' + (i + 1) + ' maximum execution size (<; 0 = no maximum)', style: { width: '58px' } })));
      });
      box.append(ranges, h('span', { class: 'dim', doc }, ' read '),
        select(n.p.ranges.map((r: any, i: number) => [String(i + 1), 'range ' + (i + 1) + (r.enabled ? '' : ' (off)')] as [string, string]), String(n.range ?? 1), v => { n.range = Number(v); }, 'pe-dd-range-sel'));
    }
    box.append(h('span', { class: 'dim', doc }, ' · '), select(Object.entries(DD.outputs) as [string, string][], n.out, v => { n.out = v; }, 'pe-dd-out'),
      h('span', { class: 'dim pe-dd-unit', doc }, unitOf(n) === 'count' ? ' (count of trades)' : n.p.input === 'order' ? ' (resting contracts added − pulled)' : ' (contracts)'), ago(n), why(n) || '');
    return box;
  }

  /** Editor for a true/false part. */
  function condition(n: Node, set: (x: Node) => void, onRemove: (() => void) | null, depth: number): HTMLElement {
    if (n.k === 'and' || n.k === 'or') {
      const kids = h('div', { class: 'pe-children', doc });
      n.args.forEach((x: Node, i: number) => kids.append(condition(x, y => { n.args[i] = y; }, n.args.length > 1 || depth === 0 ? () => { n.args.splice(i, 1); } : null, depth + 1)));
      const add = (x: Node) => h('button', { class: 'btn small outline pe-add', doc, onclick: () => { n.args.push(x); changed(); } }, '');
      const head = h('div', { class: 'pe-group-head', doc },
        select([['and', 'All of these (AND)'], ['or', 'Any of these (OR)']], n.k, v => { n.k = v; }, 'pe-groupkind'),
        Object.assign(add(newCondition()), { textContent: '+ Comparison' }),
        Object.assign(add({ k: 'flow', f: 'stackedBuy', p: { rows: 3, ratio: 3, minVolume: 5 }, off: 0 }), { textContent: '+ Order flow' }),
        Object.assign(add({ k: 'when', w: 'rth', p: {} }), { textContent: '+ Time window' }),
        Object.assign(add(newGroup(n.k === 'and' ? 'or' : 'and')), { textContent: '+ Group' }),
        Object.assign(add({ k: 'not', a: newCondition() }), { textContent: '+ NOT' }),
        ...(savedRules().length ? [Object.assign(add({ k: 'rule', id: savedRules()[0].id }), { textContent: '+ Saved rule' })] : []),
        remove(onRemove));
      return h('div', { class: 'pe-group pe-depth-' + Math.min(depth, 4), doc }, head, kids);
    }
    if (n.k === 'not') return h('div', { class: 'pe-group pe-not', doc }, h('div', { class: 'pe-group-head', doc }, h('b', { doc }, 'NOT'), h('span', { class: 'dim', doc }, ' (true when this is false)'), remove(onRemove)),
      h('div', { class: 'pe-children', doc }, condition(n.a, y => { n.a = y; }, null, depth + 1)));
    if (n.k === 'flow') {
      const def: any = (FLOWS as any)[n.f];
      const row = h('div', { class: 'pe-row pe-flow', doc }, select(Object.entries(FLOWS).map(([k, f]: [string, any]) => [k, f.label]), n.f, v => { n.f = v; const d: any = (FLOWS as any)[v]; n.p = Object.fromEntries(Object.entries(d.params).map(([p, r]: [string, any]) => [p, r[2]])); if (v === 'signal') n.p.kind = 'any'; }));
      if (n.f === 'signal') row.append(select(def.kinds.map((k: string) => [k, k === 'any' ? 'any signal' : k]), n.p?.kind ?? 'any', v => { n.p = { ...n.p, kind: v }; }));
      for (const [p, r] of Object.entries(def?.params || {}) as [string, any][]) row.append(h('span', { class: 'dim', doc }, ' ' + p + ' '), num(n.p?.[p] ?? r[2], v => { n.p = { ...n.p, [p]: v }; }, { min: r[0], max: r[1], step: p === 'ratio' ? 0.5 : 1, style: { width: '58px' }, 'data-param': p }));
      row.append(ago(n), remove(onRemove) || '');
      return row;
    }
    if (n.k === 'when') {
      const row = h('div', { class: 'pe-row pe-when', doc }, h('span', { class: 'dim', doc }, 'Bar starts '), select(Object.entries(INPUTS.when) as [string, string][], n.w, v => {
        n.w = v; n.p = v === 'window' ? { from: '08:30', to: '10:00' } : v === 'segment' ? { preset: 'cme-globex', name: 'London' } : v === 'weekday' ? { days: [1, 2, 3, 4, 5] } : {};
      }, 'pe-when-kind'));
      const text = (key: string, placeholder: string) => { const t = h('input', { type: 'text', class: 'pe-text', 'data-param': key, value: n.p?.[key] ?? '', placeholder, size: 6, doc }) as HTMLInputElement; t.addEventListener('change', () => { const v = t.value.trim(); n.p = { ...n.p }; if (v) n.p[key] = v; else delete n.p[key]; changed(); }); return t; };
      if (n.w === 'window') row.append(text('from', 'HH:MM'), h('span', { class: 'dim', doc }, '–'), text('to', 'HH:MM'), h('span', { class: 'dim', doc }, ' zone '), text('zone', 'exchange'));
      else if (n.w === 'segment') {
        const preset = (SESSION_PRESETS as any)[n.p?.preset] || null;
        row.append(select(Object.entries(SESSION_PRESETS).map(([k, d]: [string, any]) => [k, d.name]), n.p?.preset, v => { n.p = { preset: v, name: (SESSION_PRESETS as any)[v].segments[0].name }; }, 'pe-when-preset'));
        if (preset) row.append(select(preset.segments.map((x: any) => [x.name, x.name + ' ' + x.from + '–' + x.to] as [string, string]), n.p?.name, v => { n.p = { ...n.p, name: v }; }, 'pe-when-seg'));
      } else if (n.w === 'weekday') for (const [d, l] of [[1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri']] as [number, string][]) {
        const cb = h('input', { type: 'checkbox', class: 'pe-day', 'data-day': String(d), doc }) as HTMLInputElement; cb.checked = (n.p?.days || []).includes(d);
        cb.addEventListener('change', () => { const days = new Set<number>(n.p?.days || []); if (cb.checked) days.add(d); else days.delete(d); n.p = { ...n.p, days: [...days].sort() }; changed(); });
        row.append(h('label', { class: 'dim', doc }, ' ', cb, l));
      }
      row.append(why(n) || '', remove(onRemove) || '');
      return row;
    }
    if (n.k === 'rule') {
      const list = savedRules();
      return h('div', { class: 'pe-row pe-ref', doc }, h('span', { class: 'dim', doc }, 'Saved rule '), select(list.map(r => [r.id, r.name]), n.id, v => { n.id = v; }), remove(onRemove) || '');
    }
    // comparison or cross
    const opValue = n.k === 'cross' ? 'cross-' + n.dir : n.op;
    return h('div', { class: 'pe-row pe-cmp', doc },
      operand(n.a, x => { n.a = x; }),
      select([...CMP.map((o: string) => [o, OP_LABEL[o]] as [string, string]), ['cross-above', OP_LABEL['cross-above']], ['cross-below', OP_LABEL['cross-below']]], opValue, v => {
        if (v.startsWith('cross-')) { n.k = 'cross'; n.dir = v.slice(6); delete n.op; } else { n.k = 'cmp'; n.op = v; delete n.dir; }
      }, 'pe-op'),
      operand(n.b, x => { n.b = x; }), remove(onRemove) || '');
  }

  // A focused input that is removed by a re-render fires its 'change' (blur) during that re-render;
  // that nested render is deferred until the current one finishes.
  let rendering = false, again = false;
  function render() {
    if (rendering) { again = true; return; }
    rendering = true;
    try { renderNow(); } finally { rendering = false; }
    if (again) { again = false; render(); }
  }
  function renderNow() {
    if (!rule.expr || (rule.expr.k !== 'and' && rule.expr.k !== 'or')) rule.expr = { k: 'and', args: rule.expr ? [rule.expr] : [newCondition()] };
    const resolve = (id: string) => { const r = savedRules().find(x => x.id === id) as any; return r ? { id: r.id, name: r.name, ...(r.rule || {}) } : null; };
    root.replaceChildren(condition(rule.expr, x => { rule.expr = x; }, null, 0), summary, problems);
    const v = validateRule(rule, resolve);
    summary.textContent = 'Reads: ' + describeNode(rule.expr, resolve) + (v.warmup ? ' · warm-up ' + v.warmup + ' bar' + (v.warmup === 1 ? '' : 's') : '');
    problems.replaceChildren(...v.errors.map(e => h('div', { class: 'warn pe-problem', doc }, pathWords(e.path) + ': ' + e.message)));
  }
  render();
  return { element: root, render, availability, valid: () => validateRule(rule, id => { const r = savedRules().find(x => x.id === id) as any; return r ? { id: r.id, name: r.name, ...(r.rule || {}) } : null; }) };
}

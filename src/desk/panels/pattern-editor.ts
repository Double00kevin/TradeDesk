// Pattern Builder editor: edits a rule's expression tree in place (src/core/pattern.mjs) —
// groups (all of / any of / not), comparisons and crosses between bar values, studies,
// session levels, numbers, prices and arithmetic, Deep Delta (the chart/DOM calculation: settings,
// size range and output), order-flow conditions and saved rules.
// Every change is validated; problems are listed in plain words with where they are.

import { STUDYLIB } from '../../core/studylib.mjs';
import { h } from '../ui';
import { FIELDS, STUDIES, FLOWS, CMP, DD, ddDefaultRanges, unitOf, validateRule, describeNode } from '../../core/pattern.mjs';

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

export function patternEditor(doc: Document, rule: any, onChange: () => void, savedRules: () => { id: string; name: string }[]) {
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

  /** Editor for a number-valued part; `set` replaces it in its parent. */
  function operand(n: Node, set: (x: Node) => void): HTMLElement {
    const kind = n.k === 'field' ? 'field' : n.k === 'study' ? 'study' : n.k === 'dd' ? 'dd' : n.k === 'num' ? 'num' : n.k === 'price' ? 'price' : 'math';
    const kindSel = select([['field', 'Bar value'], ['study', 'Study / level'], ['dd', 'Deep Delta'], ['num', 'Number'], ['price', 'Price'], ['math', 'Calculation']], kind, v => {
      set(v === 'field' ? { k: 'field', f: 'close', off: 0 } : v === 'study' ? { k: 'study', s: 'ema', p: { length: 20 }, off: 0 } : v === 'dd' ? newDeepDelta() : v === 'num' ? { k: 'num', v: 0 } : v === 'price' ? { k: 'price', v: 0 } : { k: 'math', op: '-', a: n.k === 'math' ? n.a : n, b: { k: 'num', v: 0 } });
    }, 'pe-kind');
    const box = h('span', { class: 'pe-operand', doc }, kindSel);
    if (n.k === 'field') box.append(select(Object.entries(FIELDS).map(([k, f]: [string, any]) => [k, f.label]), n.f, v => { n.f = v; }, 'pe-field'), ago(n));
    else if (n.k === 'dd') box.append(deepDeltaEditor(n));
    else if (n.k === 'study') {
      const def: any = (STUDIES as any)[n.s], lib: any = (STUDYLIB as any)[n.s];
      box.append(select(Object.entries(STUDIES).map(([k, s]: [string, any]) => [k, s.label]), n.s, v => {
        n.s = v; delete n.out; delete n.in; const d: any = (STUDIES as any)[v];
        n.p = Object.fromEntries(Object.entries(d.params).map(([p, r]: [string, any]) => [p, r[2]]));
      }, 'pe-study'));
      for (const [p, r] of Object.entries(def?.params || {}) as [string, any][]) box.append(h('span', { class: 'dim', doc }, ' ' + p + ' '), num(n.p?.[p] ?? r[2], v => { n.p = { ...n.p, [p]: v }; }, { min: r[0], max: r[1], step: lib?.params[p]?.[3] === 'int' || p === 'length' ? 1 : 0.01, style: { width: '58px' }, 'data-param': p }));
      // Study-library choices (moving-average type, pivot method…) and which output to use.
      if (lib) for (const [p, spec] of Object.entries(lib.params) as [string, any][]) {
        if (Array.isArray(spec)) continue;
        if (spec.text) { // an anchor time typed in exchange time; checked when the rule is validated (impossible dates are refused)
          const t = h('input', { type: 'text', class: 'pe-text', 'data-param': p, value: n.p?.[p] ?? spec.default, placeholder: 'YYYY-MM-DD HH:MM', size: 16, title: 'Anchor time in exchange time (YYYY-MM-DD HH:MM[:SS])', doc }) as HTMLInputElement;
          t.addEventListener('change', () => { n.p = { ...n.p, [p]: t.value.trim() }; changed(); });
          box.append(h('span', { class: 'dim', doc }, ' ' + p + ' '), t); continue;
        }
        box.append(h('span', { class: 'dim', doc }, ' ' + p + ' '), select(spec.options.map((o: string) => [o, o]), n.p?.[p] ?? spec.default, v => { n.p = { ...n.p, [p]: v }; }, 'pe-choice'));
      }
      if (lib && lib.outputs.length > 1) box.append(h('span', { class: 'dim', doc }, ' · '), select(lib.outputs.map((o: [string, string]) => [o[0], o[1]]), n.out ?? lib.outputs[0][0], v => { n.out = v; }, 'pe-output'));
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
   * range read and its output. Ranges are independent filters; the vendor's "Order" unit is blocked.
   */
  function deepDeltaEditor(n: Node): HTMLElement {
    n.p ??= { mode: 'ranges', input: 'volume', ranges: ddDefaultRanges() };
    if (!Array.isArray(n.p.ranges)) n.p.ranges = ddDefaultRanges();
    const box = h('span', { class: 'pe-dd', doc });
    box.append(select(Object.entries(DD.modes) as [string, string][], n.p.mode, v => {
      n.p = { ...n.p, mode: v };
      if (v === 'classic') delete n.range; else n.range = n.p.ranges.findIndex((r: any) => r.enabled) + 1 || 1;
    }, 'pe-dd-mode'));
    box.append(select(Object.entries(DD.inputs) as [string, string][], n.p.input, v => { n.p = { ...n.p, input: v }; }, 'pe-dd-input'));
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
      h('span', { class: 'dim pe-dd-unit', doc }, unitOf(n) === 'count' ? ' (count of trades)' : ' (contracts)'), ago(n));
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
  return { element: root, render, valid: () => validateRule(rule, id => { const r = savedRules().find(x => x.id === id) as any; return r ? { id: r.id, name: r.name, ...(r.rule || {}) } : null; }) };
}

// Correlation viewer panel (docs/CORRELATION_AND_PREP.md#correlation).

import { h, toast } from '../ui';
import { theme } from '../theme';
import { SERIES } from '../../core/reference.mjs';
import { overlay, SCALE_MODES } from '../../core/overlay.mjs';
import { frameLoop } from './market-panel';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';
import { correlationMatrix, MISSING_MODES, RETURN_KINDS } from '../../core/correlation.mjs';

/**
 * Correlation viewer: price overlay on a chosen scale (F17.05: % change, indexed, own price scales, mapped by a ratio at
 * the anchor or by a stated FX rate — every mapping labelled with its anchor/rate, source and as-of) and the Pearson
 * correlation of bucketed returns. Instruments are added with "+ Instrument" (up to six).
 */
export function createCorrelationPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Correlation');
  const root = h('div', { class: 'panel corr-panel', doc });
  const picks = h('div', { class: 'corr-picks', doc });
  const bucket = h('select', { doc, title: 'Sampling interval (last trade price per interval)' }, ...[['10', '10 s'], ['30', '30 s'], ['60', '1 min'], ['300', '5 min'], ['900', '15 min']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; bucket.value = String(state.bucket || 60);
  // Window, returns and missing-data controls (docs/CORRELATION_AND_PREP.md#correlation); an older panel reads as time window, log, forward-fill.
  const windowMode = h('select', { class: 'corr-window-mode', doc, title: 'Window: a time lookback or the last N samples' }, h('option', { value: 'time', doc }, 'Window: time'), h('option', { value: 'samples', doc }, 'Window: last N samples')) as HTMLSelectElement; windowMode.value = state.windowMode === 'samples' ? 'samples' : 'time';
  const windowSel = h('select', { doc, title: 'Lookback' }, ...[['1800', '30 min'], ['3600', '1 h'], ['14400', '4 h'], ['86400', 'Session']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; windowSel.value = String(state.window || 3600);
  const samplesIn = h('input', { type: 'number', class: 'corr-samples', doc, min: '3', max: '5000', step: '1', title: 'Number of returns (samples)', style: { width: '70px' }, value: String(Number.isInteger(state.samples) && state.samples >= 3 ? state.samples : 60) }) as HTMLInputElement;
  const returnsSel = h('select', { class: 'corr-returns', doc, title: 'Return type' }, ...RETURN_KINDS.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; returnsSel.value = state.returns === 'simple' ? 'simple' : 'log';
  const missingSel = h('select', { class: 'corr-missing', doc, title: 'Intervals without a trade' }, ...MISSING_MODES.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; missingSel.value = ['pairwise', 'complete'].includes(state.missing) ? state.missing : 'ffill';
  const showWindow = () => { windowSel.style.display = windowMode.value === 'time' ? '' : 'none'; samplesIn.style.display = windowMode.value === 'samples' ? '' : 'none'; };
  showWindow();
  const scale = h('select', { doc, title: 'Overlay scale' }, ...SCALE_MODES.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; scale.value = state.scale || 'percent';
  const fx: any = { rate: null, from: 'EUR', to: 'USD', source: '', asOf: null, ...(state.fx || {}) };
  const fxBox = h('div', { class: 'corr-fx', doc });
  const canvas = h('canvas', { class: 'corr-chart', doc }) as HTMLCanvasElement, caption = h('div', { class: 'corr-caption dim', doc }), matrix = h('table', { class: 'grid corr-matrix', doc });
  root.append(h('div', { class: 'panel-toolbar', doc }, h('button', { class: 'btn small outline', doc, onclick: () => void add() }, '+ Instrument'), picks, h('span', { class: 'tb-spacer', doc }), scale, bucket, windowMode, windowSel, samplesIn, returnsSel, missingSel), fxBox, canvas, caption, matrix);
  const ids: string[] = state.ids || [];
  const watches = new Map<string, { store: MarketStore; release: () => void }>();
  const COLORS = ['#29b6f6', '#ff8a3d', '#22d3ee', '#f2d01b', '#e0e0e0', '#ff4fa3'];
  // Declared before the first sync() (which clears `seen`): declared after it, opening the panel threw (temporal dead zone).
  let seen = '', lastDraw = 0;
  const sync = () => {
    for (const [id, w] of watches) if (!ids.includes(id)) { w.release(); watches.delete(id); }
    for (const id of ids) if (!watches.has(id)) watches.set(id, ctx.stores.watch(id));
    picks.replaceChildren(...ids.map((id, i) => h('span', { class: 'corr-chip', doc, style: { borderColor: COLORS[i % COLORS.length] } }, id.split('|')[1].split(':')[1], h('button', { class: 'icon-button', title: 'Remove', doc, onclick: () => { ids.splice(i, 1); sync(); } }, '✕'))));
    seen = '';
  };
  const addIds = (more: string[]) => {
    let full = false; for (const id of more) { if (ids.includes(id)) continue; if (ids.length >= 6) { full = true; break; } ids.push(id); }
    if (full) toast('Up to six instruments.', 'warn', doc); sync();
  };
  async function add() { const id = await ctx.pickInstrument(doc); if (id) addIds([id]); }
  const renderFx = () => {
    if (scale.value !== 'fx') { fxBox.replaceChildren(); return; }
    const inp = (k: string, ph: string, w: string, type = 'text') => { const el = h('input', { type, placeholder: ph, doc, style: { width: w }, value: fx[k] == null ? '' : type === 'datetime-local' ? new Date(fx[k]).toISOString().slice(0, 16) : String(fx[k]) }) as HTMLInputElement;
      el.addEventListener('change', () => { fx[k] = type === 'number' ? (Number(el.value) > 0 ? Number(el.value) : null) : type === 'datetime-local' ? (el.value ? Date.parse(el.value + 'Z') : null) : el.value.trim().toUpperCase().slice(0, 40) || (k === 'source' ? '' : fx[k]); if (k === 'source') fx.source = el.value.trim().slice(0, 80); seen = ''; }); return el; };
    fxBox.replaceChildren(h('span', { class: 'dim', doc }, '1 '), inp('from', 'EUR', '48px'), h('span', { class: 'dim', doc }, ' = '), inp('rate', 'rate', '80px', 'number'), inp('to', 'USD', '48px'), h('span', { class: 'dim', doc }, ' source '), inp('source', 'where the rate is from', '160px'), h('span', { class: 'dim', doc }, ' as of (UTC) '), inp('asOf', '', '170px', 'datetime-local'));
  };
  scale.addEventListener('change', () => { renderFx(); seen = ''; }); renderFx();
  if (!ids.length) { const g = ctx.lastByGroup.get('green'); if (g) ids.push(g); }
  sync();
  for (const el of [bucket, windowSel, samplesIn, returnsSel, missingSel, windowMode]) el.addEventListener('change', () => { showWindow(); seen = ''; });
  const stop = frameLoop(root, () => {
    const key = ids.map(id => watches.get(id)?.store.tradesVersion ?? -1).join(',') + bucket.value + windowMode.value + windowSel.value + samplesIn.value + returnsSel.value + missingSel.value + scale.value + canvas.clientWidth + 'x' + canvas.clientHeight;
    if (key === seen || Date.now() - lastDraw < 1000 && seen) return; seen = key; lastDraw = Date.now();
    draw();
  });
  /** The correlation of the shown instruments with the panel's settings (also used by tests). */
  function compute() {
    const stores = ids.map(id => watches.get(id)?.store).filter((s): s is MarketStore => Boolean(s?.ready && s.tape.length));
    if (!stores.length) return null;
    const step = Number(bucket.value) * 1e6, to = Math.max(...stores.map(s => s.tape.time[s.tape.length - 1]));
    const samples = windowMode.value === 'samples' ? Math.max(3, Math.min(5000, Math.round(Number(samplesIn.value) || 60))) : null;
    const from = to - (samples ? (samples + 1) * step : Number(windowSel.value) * 1e6);
    const sampled = stores.map(s => sampleSeries(s.tape, s.inst.tickSize, step, from, to));
    const result = correlationMatrix(sampled.map(x => x.prices), { missing: missingSel.value, returns: returnsSel.value, before: sampled.map(x => x.before) });
    return { stores, step, from, to, samples, result };
  }
  function draw() {
    const data = compute(), stores = data?.stores || [], t = theme();
    renderMatrix(data);
    const w = canvas.clientWidth, hh = canvas.clientHeight; if (!w || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; canvas.width = w * dpr; canvas.height = hh * dpr;
    const c = canvas.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = t.chartBg; c.fillRect(0, 0, w, hh);
    const note = (text: string) => { c.fillStyle = t.textDim; c.font = '12px "Segoe UI", system-ui'; c.fillText(text, 12, 20); };
    if (!data) { note('Add instruments to compare.'); caption.textContent = ''; return; }
    const { step, from } = data, all = data.result.prices, times = all[0].map((_, b) => from + b * step);
    const insts = stores.map(s => ({ symbol: s.inst.symbol, currency: s.inst.currency, priceUnit: (SERIES as any)[s.inst.root]?.priceUnit }));
    const ov: any = overlay(all, { mode: scale.value, times, insts, fx });
    const color = (k: number) => COLORS[ids.indexOf(stores[k].id) % COLORS.length];
    const n = all[0].length, x = (b: number) => 40 + b / Math.max(1, n - 1) * (w - 50);
    if (!ov.ok) { note(ov.reason); caption.textContent = ''; }
    else {
      c.font = '10px "Segoe UI", system-ui';
      ov.axes.forEach((axis: any, ai: number) => {
        const vals = axis.series.flatMap((k: number) => ov.values[k]).filter((v: any): v is number => v != null);
        const pct = ov.mode === 'percent', lo = pct ? Math.min(0, ...vals) : Math.min(...vals), hi = pct ? Math.max(0, ...vals) : Math.max(...vals), span = hi - lo || 1;
        const y = (v: number) => 10 + (hi - v) / span * (hh - 30);
        const fmt = (v: number) => pct ? v.toFixed(2) + '%' : ov.mode === 'indexed' ? v.toFixed(2) : v.toFixed(stores[axis.series[0]].inst.priceDecimals);
        if (pct) { c.strokeStyle = t.grid; c.beginPath(); c.moveTo(40, y(0)); c.lineTo(w, y(0)); c.stroke(); }
        c.fillStyle = ov.axes.length > 1 ? color(axis.series[0]) : t.axisText; c.fillText(fmt(hi), 2, 14 + ai * 11); c.fillText(fmt(lo), 2, hh - 20 - ai * 11);
        for (const k of axis.series) { c.strokeStyle = color(k); c.lineWidth = 1.5; c.beginPath(); let started = false; ov.values[k].forEach((v: number | null, b: number) => { if (v == null) return; if (!started) { c.moveTo(x(b), y(v)); started = true; } else c.lineTo(x(b), y(v)); }); c.stroke(); }
      });
      // How the overlay was made: anchor, ratios, FX rate with its source and as-of.
      const at = ov.anchor?.time != null ? new Date(ov.anchor.time / 1000).toISOString().slice(11, 19) + ' UTC' : '—';
      const parts = [ov.axes.map((a: any) => a.unit).join(' · ')];
      if (ov.mode === 'percent' || ov.mode === 'indexed') parts.push('anchor ' + at);
      if (ov.mode === 'ratio') parts.push(...ov.mappings.filter((m: any) => m.kind === 'ratio').map((m: any) => stores[m.series].inst.symbol + ' × ' + m.factor.toPrecision(6) + ' (anchor ' + at + ')'));
      if (ov.mode === 'fx') parts.push(...ov.mappings.filter((m: any) => m.kind === 'fx').map((m: any) => stores[m.series].inst.symbol + ' × ' + m.rate + ' ' + m.pair + ' — ' + m.source + ', as of ' + new Date(m.asOf).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'), ...(ov.warnings || []));
      if (ov.mode === 'price') parts.push('each instrument on its own scale; no comparability implied');
      caption.textContent = parts.join(' · ');
    }
  }
  /** The ρ matrix with each cell's sample count n; the header states interval, returns, missing-data mode and window. */
  function renderMatrix(data: ReturnType<typeof compute>) {
    if (!data) { matrix.replaceChildren(); return; }
    const t = theme(), names = data.stores.map(s => s.inst.symbol), { r, n, complete } = data.result;
    const label = 'ρ (' + bucket.selectedOptions[0]?.textContent + ' ' + returnsSel.value + ' returns · ' + (MISSING_MODES.find(([v]) => v === missingSel.value)?.[1] || '') + ' · ' + (data.samples ? 'last ' + data.samples + ' samples' : windowSel.selectedOptions[0]?.textContent) + (complete != null ? ' · ' + complete + ' complete' : '') + ')';
    matrix.replaceChildren(h('tr', { doc }, h('th', { doc }, label), ...names.map(n2 => h('th', { doc }, n2))),
      ...r.map((row, i) => h('tr', { doc }, h('th', { doc }, names[i]), ...row.map((v, j) => h('td', { doc, 'data-n': String(n[i][j]), style: { color: v == null ? '' : v > 0.5 ? t.candleUp : v < -0.5 ? t.candleDown : '' } }, (v == null ? '—' : v.toFixed(2)) + (i !== j ? ' (n ' + n[i][j] + ')' : ''))))));
  }
  return { element: root, kind: 'correlation', state: () => ({ ...state, ids, bucket: Number(bucket.value), window: Number(windowSel.value), windowMode: windowMode.value, samples: Math.round(Number(samplesIn.value) || 60), returns: returnsSel.value, missing: missingSel.value, scale: scale.value, fx: { ...fx } }),
    dispose: () => { stop(); for (const w of watches.values()) w.release(); }, correlation: () => compute()?.result ?? null } as Panel & { correlation: () => any };
}
/**
 * Last trade price per interval [from + b·step, from + (b+1)·step) (cancelled trades set no price; null = no trade in it), and
 * the last price before `from` (forward-fill only). docs/CORRELATION_AND_PREP.md#correlation.
 */
export function sampleSeries(tp: { length: number; time: ArrayLike<number>; tick: ArrayLike<number>; flags: ArrayLike<number>; lowerBound: (t: number) => number }, tickSize: number, step: number, from: number, to: number) {
  const n = Math.floor((to - from) / step), out = new Array<number | null>(n).fill(null);
  let i = tp.lowerBound(from), before: number | null = null;
  for (let k = i - 1; k >= 0 && before === null; k--) if (!(tp.flags[k] & 8)) before = tp.tick[k] * tickSize;
  for (let b = 0; b < n; b++) { const end = from + (b + 1) * step; while (i < tp.length && tp.time[i] < end) { if (!(tp.flags[i] & 8)) out[b] = tp.tick[i] * tickSize; i++; } }
  return { prices: out, before };
}
/** Pearson correlation over positions where both values exist (null with fewer than 3 pairs or zero variance). */
export function pearson(a: (number | null)[], b: (number | null)[]) {
  let n = 0, sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0;
  for (let i = 0; i < Math.min(a.length, b.length); i++) { const x = a[i], y = b[i]; if (x == null || y == null) continue; n++; sa += x; sb += y; saa += x * x; sbb += y * y; sab += x * y; }
  if (n < 3) return null;
  const cov = sab - sa * sb / n, va = saa - sa * sa / n, vb = sbb - sb * sb / n;
  return va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : null;
}

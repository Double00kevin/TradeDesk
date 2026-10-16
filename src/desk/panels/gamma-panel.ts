// Options gamma panel (DeepGamma-style): levels for the linked futures market, the net
// GEX profile by strike, source/freshness and the exact method used.

import { h } from '../ui';
import { theme, rgba } from '../theme';
import { formatTick, toTick } from '../../core/instrument.mjs';
import { marketBinding, frameLoop } from './market-panel';
import type { DeskContext } from '../context';
import type { MarketStore, GexResult } from '../store';
import type { Panel } from './panel';

export function createGammaPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel gamma-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const mode = h('select', { doc, title: 'Gamma source' }, h('option', { value: 'auto', doc }, 'Automatic'), h('option', { value: 'schwab', doc }, 'Schwab options'), h('option', { value: 'cme', doc }, 'Options on this future (Rithmic)')) as HTMLSelectElement;
  mode.value = state.mode || 'auto';
  header.append(h('span', { class: 'tb-spacer', doc }), mode);
  const info = h('div', { class: 'gamma-info', doc }), table = h('table', { class: 'grid', doc }), canvas = h('canvas', { class: 'gamma-profile', doc }) as HTMLCanvasElement;
  root.append(header, info, h('div', { class: 'gamma-body', doc }, h('div', { class: 'grid-wrap', doc }, table), canvas),
    h('p', { class: 'form-hint', doc }, 'Sign convention +calls / −puts is a labelling convention, not dealer positioning. Levels use TradeDesk\'s port of the TTD-V2 method; no vendor equivalence is claimed.'));
  let store: MarketStore | null = null, release: (() => void) | null = null, seen = '', marketId: string | null = null;
  const watchGex = () => { release?.(); release = null; if (marketId && !marketId.startsWith('replay-')) release = ctx.stores.watchGex(marketId, mode.value); seen = ''; };
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; marketId = s?.id || null; watchGex(); }, title, 'Gamma');
  mode.addEventListener('change', () => { state.mode = mode.value; watchGex(); });
  const off = ctx.stores.onGex(id => { if (id === marketId) seen = ''; });
  const stop = frameLoop(root, () => {
    const g = marketId ? ctx.stores.gex.get(marketId) : null, s = store;
    const key = (g ? (g.computedAt ?? 0) + g.status + g.reason : 'none') + (s?.last ?? '') + canvas.clientWidth + 'x' + canvas.clientHeight;
    if (key === seen) return; seen = key;
    render(g || null, s);
  });
  function render(g: GexResult | null, s: MarketStore | null) {
    const t = theme();
    if (!g) { info.replaceChildren(h('span', { class: 'dim', doc }, marketId ? 'Loading gamma…' : 'Choose a futures instrument.')); table.replaceChildren(); clear(); return; }
    const age = g.capturedAt ? Math.round((Date.now() - g.capturedAt) / 60000) : null;
    info.replaceChildren(
      h('div', { doc }, h('b', { doc, style: { color: g.status === 'ok' ? t.candleUp : g.status === 'stale' ? t.warn : t.textDim } }, g.status.toUpperCase()), ' ', g.label || '', age != null && age > 1 ? h('span', { class: 'dim', doc }, ` · ${age < 120 ? age + ' min' : Math.round(age / 60) + ' h'} old`) : ''),
      h('div', { class: 'dim', doc }, g.reason),
      g.totals ? h('div', { class: 'dim', doc }, `Net GEX ${fmtBig(g.totals.net)} (calls ${fmtBig(g.totals.call)} · puts ${fmtBig(g.totals.put)}) · ${g.contracts ?? 0} contracts · ${g.method?.units || ''}`) : '');
    const inst = s?.inst, last = s?.last ?? null;
    table.replaceChildren(h('tr', { doc }, ...['Level', 'Price', g.source === 'schwab' && g.projectedTo !== g.underlying ? (g.underlying || 'ETF') + ' strike' : 'Strike', 'From last'].map(x => h('th', { doc }, x))),
      ...g.levels.map(l => {
        const tick = inst ? toTick(inst, l.price) : null, dist = tick != null && last != null ? tick - last : null;
        return h('tr', { doc }, h('td', { doc }, l.label), h('td', { doc }, inst && tick != null ? formatTick(inst, tick) : l.price.toFixed(2)), h('td', { class: 'dim', doc }, Number(l.source.toFixed(4)).toString()),
          h('td', { doc, style: { color: dist == null ? '' : dist > 0 ? t.candleUp : t.candleDown } }, dist == null ? '—' : (dist > 0 ? '+' : '') + dist + ' ticks'));
      }));
    if (!g.levels.length) table.append(h('tr', { doc }, h('td', { colSpan: 4, class: 'dim', doc }, 'No levels.')));
    drawProfile(g, s);
  }
  function clear() { const c = canvas.getContext('2d'); if (c) c.clearRect(0, 0, canvas.width, canvas.height); }
  function drawProfile(g: GexResult, s: MarketStore | null) {
    const w = canvas.clientWidth, hh = canvas.clientHeight; if (!w || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; canvas.width = w * dpr; canvas.height = hh * dpr;
    const c = canvas.getContext('2d')!, t = theme(); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = t.chartBg; c.fillRect(0, 0, w, hh);
    const rows = g.profile.slice().sort((a, b) => b.price - a.price); if (!rows.length) return;
    const max = Math.max(1, ...rows.map(r => Math.abs(r.net))), rowH = Math.max(2, (hh - 20) / rows.length), mid = w / 2;
    c.font = '10px "Segoe UI", system-ui, sans-serif'; c.textBaseline = 'middle';
    rows.forEach((r, i) => {
      const y = 10 + i * rowH, len = (w / 2 - 50) * Math.abs(r.net) / max;
      c.fillStyle = r.net >= 0 ? rgba(t.candleUp, 0.8) : rgba(t.candleDown, 0.85); c.fillRect(r.net >= 0 ? mid : mid - len, y, len, Math.max(1, rowH - 1));
      if (rowH >= 9) { c.fillStyle = t.textDim; c.fillText(Number(r.strike.toFixed(4)).toString(), 2, y + rowH / 2); }
    });
    c.fillStyle = rgba(t.textDim, 0.6); c.fillRect(mid, 0, 1, hh);
    const last = s?.last != null && s.inst ? s.last * s.inst.tickSize : null;
    if (last != null) {
      const top = rows[0].price, bottom = rows[rows.length - 1].price;
      if (last <= top && last >= bottom && top > bottom) { const y = 10 + (top - last) / (top - bottom) * (rows.length - 1) * rowH + rowH / 2; c.strokeStyle = t.lastPrice; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke(); c.setLineDash([]); }
    }
  }
  return { element: root, kind: 'gamma', state: () => ({ ...state, marketId: binding.id, link: binding.link, mode: mode.value }), dispose: () => { stop(); off(); release?.(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}
function fmtBig(v: number) { const a = Math.abs(v); return (v < 0 ? '−' : '') + (a >= 1e12 ? (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a.toFixed(0)); }

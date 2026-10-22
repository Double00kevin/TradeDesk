// Time & sales: newest prints first, optionally aggregated into aggressive orders (same
// timestamp and side), filtered by minimum size, with large orders highlighted.

import { h, icon, dialog, form } from '../ui';
import { theme, rgba, sideColor } from '../theme';
import { formatTick, formatVolume } from '../../core/instrument.mjs';
import { clockZone } from '../../core/clock.mjs';
import { marketBinding, frameLoop } from './market-panel';
import { renderInfo, type RenderInfo } from '../render-info';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

export function createTapePanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel tape-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const canvas = h('canvas', { class: 'tape-canvas', doc });
  root.append(header, h('div', { class: 'tape-area', doc }, canvas));
  let rendered: RenderInfo | null = null;
  let store: MarketStore | null = null, seen = -1, minSize: number = state.minSize ?? 1, big: number = state.big ?? 50, aggregate: boolean = state.aggregate ?? true, timeZone: string = state.timeZone || 'exchange';
  header.append(h('span', { class: 'tb-spacer', doc }), h('button', { class: 'icon-button', title: 'Filters', doc, onclick: () => void settings() }, icon('settings', '', doc)));
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; seen = -1; }, title, 'Time & Sales');
  async function settings() {
    const f = form([{ key: 'aggregate', label: 'Aggregate prints into aggressive orders', type: 'toggle' }, { key: 'minSize', label: 'Minimum size shown', type: 'number', min: 1, step: 1 }, { key: 'big', label: 'Highlight orders ≥', type: 'number', min: 1, step: 1 },
      { key: 'timeZone', label: 'Time zone', type: 'select', options: [['exchange', 'Exchange'], ['local', 'Computer'], ['UTC', 'UTC']] }], { aggregate, minSize, big, timeZone }, doc);
    if (await dialog('Time & Sales filters', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    ({ aggregate, minSize, big, timeZone } = f.get() as any); Object.assign(state, { aggregate, minSize, big, timeZone }); seen = -1;
  }
  const stop = frameLoop(root, () => {
    const w = canvas.clientWidth, hgt = canvas.clientHeight; if (!w || !hgt) return;
    const v = (store?.tradesVersion ?? -1) * 31 + w + hgt * 3; if (v === seen) return; seen = v;
    const dpr = (canvas.ownerDocument.defaultView || window).devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); }
    const g = canvas.getContext('2d')!, t = theme(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = t.panelBg; g.fillRect(0, 0, w, hgt);
    const s = store; if (!s?.ready) { rendered = renderInfo(s, rendered); return; }
    const rowH = 16, rows = Math.floor((hgt - 18) / rowH), tape = s.tape;
    g.font = '11px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'middle';
    g.fillStyle = t.headerBg; g.fillRect(0, 0, w, 18); g.fillStyle = t.textDim;
    const cols = [0.02, 0.36, 0.62, 0.86].map(f => f * w); ['Time', 'Price', 'Size', 'Side'].forEach((label, i) => g.fillText(label, cols[i] + 2, 9));
    let i = tape.length - 1, drawn = 0;
    while (i >= 0 && drawn < rows) {
      const flags = tape.flags[i], cancelled = (flags & 8) !== 0, orig = tape.originals.get(i);
      if (aggregate && cancelled) { i--; continue; } // grouped orders leave cancelled trades out
      const time = tape.time[i], side = tape.side[i]; let size = cancelled ? (orig ? orig[2] : 0) : tape.size[i], tick = tape.tick[i], prints = 1, j = i - 1;
      if (aggregate) while (j >= 0 && tape.time[j] === time && tape.side[j] === side) { if (!(tape.flags[j] & 8)) { size += tape.size[j]; prints++; tick = side > 0 ? Math.max(tick, tape.tick[j]) : Math.min(tick, tape.tick[j]); } j--; }
      const note = aggregate ? '' : cancelled ? ' CXL' : flags & 16 ? ' COR' : flags & 32 ? ' ?' : '';
      const lateUs = aggregate ? undefined : tape.lateSource.get(i);
      i = aggregate ? j : i - 1;
      if (size < minSize) continue;
      const y = 18 + drawn * rowH, cy = y + rowH / 2, color = sideColor(t, side, 'candleUp', 'candleDown'); // no aggressor reported: the semantic unknown colour (F19.05)
      if (size >= big) { g.fillStyle = side > 0 ? t.askRange2 : side < 0 ? t.bidRange2 : rgba(t.unknown, 0.25); g.fillRect(0, y, w, rowH); } // no aggressor: unknown-colour highlight
      g.fillStyle = t.textDim; g.fillText(clock((lateUs ?? time) / 1000, timeZone, s.inst.exchange) + (lateUs != null ? ' late' : ''), cols[0] + 2, cy); // a late print shows its own source time
      g.fillStyle = color; g.fillText(formatTick(s.inst, tick), cols[1] + 2, cy);
      g.font = (size >= big ? 'bold ' : '') + '11px "Segoe UI", system-ui, sans-serif'; g.fillText(formatVolume(size) + (prints > 1 ? ' (' + prints + ')' : ''), cols[2] + 2, cy); g.font = '11px "Segoe UI", system-ui, sans-serif';
      g.fillText((side > 0 ? 'BUY' : side < 0 ? 'SELL' : '—') + note, cols[3] + 2, cy);
      // Cancelled (busted) trades stay listed, struck through; corrected ones are marked COR, unresolved corrections '?'.
      if (note === ' CXL') { g.strokeStyle = t.textDim; g.beginPath(); g.moveTo(cols[1], cy); g.lineTo(w - 4, cy); g.stroke(); }
      drawn++;
    }
    rendered = renderInfo(s, rendered, { rows: drawn, newest: tape.length - 1 });
  });
  return { element: root, kind: 'tape', state: () => ({ ...state, marketId: binding.id, link: binding.link, minSize, big, aggregate, timeZone }), dispose: () => { stop(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget, rendered: () => rendered };
}

const fmt = new Map<string, Intl.DateTimeFormat>();
export function clock(ms: number, zone: string, exchange: string) {
  const tz = zone === 'UTC' ? 'UTC' : zone === 'local' ? undefined : clockZone(exchange);
  const key = tz || 'local'; let f = fmt.get(key);
  if (!f) fmt.set(key, f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));
  return f.format(new Date(ms)) + '.' + String(Math.floor(ms % 1000)).padStart(3, '0');
}

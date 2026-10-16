// Market-by-order view: individual resting orders at the best levels in queue-priority
// order (lower Rithmic/CME priority = earlier in queue), with age and size, plus the
// largest resting orders anywhere in the book. Read-only.

import { h } from '../ui';
import { theme } from '../theme';
import { formatTick, formatVolume } from '../../core/instrument.mjs';
import { marketBinding } from './market-panel';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

export function createMboPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel mbo-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const levelsSel = h('select', { doc, title: 'Levels per side' }, ...[1, 2, 3, 5].map(n => h('option', { value: String(n), doc }, n + ' level' + (n > 1 ? 's' : ''))));
  levelsSel.value = String(state.levels || 2);
  header.append(h('span', { class: 'tb-spacer', doc }), levelsSel);
  const body = h('div', { class: 'mbo-body', doc });
  root.append(header, body);
  let store: MarketStore | null = null, busy = false;
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; }, title, 'Order book (MBO)');
  levelsSel.addEventListener('change', () => { state.levels = Number(levelsSel.value); });
  async function refresh() {
    const s = store; if (busy || !s?.ready || !binding.id) return;
    if (s.mboState !== 'ready') { body.replaceChildren(h('p', { class: 'dim', doc }, s.mboState === 'empty' ? 'Market-by-order data not available for this source (aggregated feed or not subscribed).' : 'Order book ' + s.mboState + '…')); return; }
    busy = true;
    try {
      const n = Number(levelsSel.value), bids = [...s.mboBid.keys()].sort((a, b) => b - a).slice(0, n), asks = [...s.mboAsk.keys()].sort((a, b) => a - b).slice(0, n);
      const fetches = [...asks.reverse().map(t => ({ side: 1, tick: t })), ...bids.map(t => ({ side: 0, tick: t }))];
      const results = await Promise.all(fetches.map(f => ctx.conn.request('level', { id: binding.id, side: f.side, tick: f.tick }, 5000).then((r: any) => ({ ...f, orders: r.orders })).catch(() => ({ ...f, orders: [] }))));
      const t = theme(), now = Date.now() * 1000;
      const sections = results.map(r => {
        const total = r.orders.reduce((a: number, o: any) => a + o.size, 0), max = Math.max(1, ...r.orders.map((o: any) => o.size));
        return h('div', { class: 'mbo-level', doc },
          h('div', { class: 'mbo-level-head', doc, style: { color: r.side ? t.domAsk : t.domBid } }, (r.side ? 'ASK ' : 'BID ') + formatTick(s.inst, r.tick) + ' · ' + formatVolume(total) + ' in ' + r.orders.length + ' orders'),
          h('div', { class: 'mbo-queue', doc }, ...r.orders.slice(0, 120).map((o: any, i: number) => h('span', { class: 'mbo-order', title: `#${i + 1} in queue · size ${o.size} · priority ${o.priority || '?'} · resting ${fmtAge(now - o.born)}`, doc,
            style: { width: Math.max(14, 70 * Math.sqrt(o.size / max)) + 'px', background: r.side ? 'var(--domAskBg)' : 'var(--domBidBg)', borderColor: o.size >= max * 0.6 ? 'var(--poc)' : 'var(--panelBorder)' } }, String(o.size)))));
      });
      body.replaceChildren(...sections, h('p', { class: 'form-hint', doc }, 'Queue order by exchange priority; widths scale with size. Hover an order for its age. Implied liquidity is not part of order-level data.'));
    } finally { busy = false; }
  }
  const timer = setInterval(() => void refresh(), 1000); void refresh();
  return { element: root, kind: 'mbo', state: () => ({ ...state, marketId: binding.id, link: binding.link }), dispose: () => { clearInterval(timer); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}
function fmtAge(us: number) { const s = us / 1e6; return s < 60 ? s.toFixed(1) + 's' : s < 3600 ? (s / 60).toFixed(1) + 'm' : (s / 3600).toFixed(1) + 'h'; }

// Market-by-order view: individual resting orders at the best levels in queue-priority
// order (lower Rithmic/CME priority = earlier in queue), with age and size, plus the
// largest resting orders anywhere in the book. Read-only.
// Below the queue: the order-flow signals with their model, version, evidence class (native / inferred / unclassified),
// evidence and limitations, and the session's cumulative iceberg / stop-run series (F13.01, F13.02, F13.06, E14;
// docs/HEATMAP.md#evidence).

import { h } from '../ui';
import { theme } from '../theme';
import { formatTick, formatVolume } from '../../core/instrument.mjs';
import { marketBinding } from './market-panel';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';
import type { Signal } from '../store';
import { signalEvidence, cumulativeSignalSeries, SIGNAL_MODELS } from '../../core/signal-models.mjs';
import { sessionStart, exchangeClock } from '../../core/session.mjs';
import { stopSpotter } from '../../core/flowstudies.mjs';
import { studyParams } from '../../core/studylib.mjs';

export function createMboPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel mbo-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const levelsSel = h('select', { doc, title: 'Levels per side' }, ...[1, 2, 3, 5].map(n => h('option', { value: String(n), doc }, n + ' level' + (n > 1 ? 's' : ''))));
  levelsSel.value = String(state.levels || 2);
  const evidenceSel = h('select', { doc, title: 'Signals shown below the queue' }, ...[['all', 'All signals'], ['native', 'Native evidence only'], ['inferred', 'Inferred only'], ['unclassified', 'Unclassified only']].map(([v, l]) => h('option', { value: v, doc }, l)));
  evidenceSel.value = state.evidence || 'all';
  header.append(h('span', { class: 'tb-spacer', doc }), evidenceSel, levelsSel);
  const body = h('div', { class: 'mbo-body', doc });
  const sigBox = h('div', { class: 'mbo-signals', doc });
  root.append(header, body, sigBox);
  let open: string | null = null, seenSignals = -1, seenKey = '';
  evidenceSel.addEventListener('change', () => { state.evidence = evidenceSel.value; seenSignals = -1; });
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
  /** Signals list with evidence labels; one expanded at a time shows model, rule, evidence, history and limitations. */
  function renderSignals() {
    const s = store; if (!s?.ready) { sigBox.replaceChildren(); return; }
    const key = s.id + '|' + evidenceSel.value + '|' + open + '|' + s.mboState;
    if (s.signalsVersion === seenSignals && key === seenKey) return;
    seenSignals = s.signalsVersion; seenKey = key;
    const ex = s.inst.exchange, clock = (us: number) => { const p = exchangeClock(ex, us / 1000); return String(p.hour).padStart(2, '0') + ':' + String(p.minute).padStart(2, '0') + ':' + String(p.second).padStart(2, '0'); };
    const all = [...s.signals.values()];
    const want = evidenceSel.value, rows = all.map(sig => ({ sig, ev: signalEvidence(sig) }))
      .filter(({ ev }) => want === 'all' || (want === 'native' ? ev.basis === 'native' || ev.basis === 'order-id' : want === 'inferred' ? ev.basis === 'inferred' || ev.basis === 'time-side' : ev.basis === 'unclassified' || ev.basis === 'unlabelled'))
      .sort((a, b) => (b.sig.at ?? b.sig.time) - (a.sig.at ?? a.sig.time)).slice(0, 40);
    const mboOk = s.mboState === 'ready';
    const cum = cumulativeSignalSeries(all, { bucketOf: (us: number) => Math.floor(us / 60e6) * 60e6, segmentOf: (us: number) => sessionStart(ex, us / 1000), mboAvailable: mboOk });
    // The current session is the one of the newest print (data clock); a series that ended in an earlier session shows 0.
    const nowUs = s.tape.length ? s.tape.time[s.tape.length - 1] : null, segNow = nowUs == null ? null : sessionStart(ex, nowUs / 1000);
    const lastRow = cum.rows[cum.rows.length - 1], last = lastRow && lastRow.segment === segNow ? lastRow : lastRow ? { icebergCum: mboOk ? 0 : null, stopCum: 0, segment: segNow } : null;
    const badge = (basis: string) => h('span', { class: 'sig-basis ' + basis, doc, title: basis }, ({ native: 'NATIVE', 'order-id': 'NATIVE', inferred: 'INFERRED', 'time-side': 'INFERRED', unclassified: 'UNCLASSIFIED' } as Record<string, string>)[basis] || 'UNLABELLED');
    const list = rows.map(({ sig, ev }) => {
      const head = h('div', { class: 'sig-row', doc, onclick: () => { open = open === sig.id ? null : sig.id; renderSignals(); } },
        badge(ev.basis), ' ', (ev.model?.name || sig.kind) + ' · ' + clock(sig.time) + ' · ' + formatTick(s.inst, sig.tick) + ' · ' + formatVolume(sig.size) + (sig.side > 0 ? ' buy side' : ' sell side'));
      if (open !== sig.id) return head;
      return h('div', { class: 'sig-open', doc }, head,
        h('div', { class: 'form-hint', doc }, 'Model ' + ev.model!.id + ' v' + ev.model!.version + ' — ' + ev.model!.rule),
        h('div', { class: 'form-hint', doc }, 'Evidence class: ' + ev.label),
        h('ul', { class: 'sig-evidence', doc }, ...ev.evidence.map((x: string) => h('li', { doc }, x)), ...(ev.invalidation ? [h('li', { doc }, 'Invalidated — ' + ev.invalidation)] : [])),
        ev.history.length > 1 ? h('div', { class: 'form-hint', doc }, 'Size as known: ' + ev.history.map((x: { at: number; size: number }) => clock(x.at) + ' ' + x.size).join(' → ')) : '',
        h('div', { class: 'form-hint', doc }, 'Known at ' + clock(ev.knownAt) + ' (data time) · inputs: ' + ev.model!.inputs.join('; ')),
        h('ul', { class: 'sig-limits', doc }, ...ev.limitations.map((x: string) => h('li', { doc }, x))));
    });
    sigBox.replaceChildren(
      h('div', { class: 'mbo-level-head', doc }, 'Signals — TradeDesk detectors (rules v' + SIGNAL_MODELS.iceberg.version + '), not validated'),
      h('p', { class: 'form-hint', doc }, mboOk ? 'Icebergs need market-by-order data and the passive order id on trades; both are present for this market.' : 'Icebergs unavailable: ' + (s.mboState === 'empty' ? 'no market-by-order data for this source' : 'order book ' + s.mboState) + '. Sweeps and absorption still run.'),
      h('p', { class: 'form-hint sig-cum', doc }, 'This session, cumulative: iceberg ' + (last && last.icebergCum != null ? (last.icebergCum >= 0 ? '+' : '') + formatVolume(last.icebergCum) : '—') + ' (' + cum.iceberg.note + ') · stop runs ' + (last ? (last.stopCum >= 0 ? '+' : '') + formatVolume(last.stopCum) : '0') + ' (' + cum.stop.note + ').'),
      ...(list.length ? list : [h('p', { class: 'dim', doc }, 'No signals' + (want === 'all' ? '' : ' of this evidence class') + ' yet.')]),
      ...stopSection());
    sigBox.dataset.signals = JSON.stringify(rows.map(r => ({ id: r.sig.id, kind: r.sig.kind, basis: r.ev.basis, model: r.ev.model?.id, version: r.ev.model?.version }))); // inspection hook
    sigBox.dataset.cumulative = JSON.stringify(last ? { iceberg: last.icebergCum, stop: last.stopCum, segment: last.segment } : null);
    /** Stop Spotter (step 11a, TradeDesk definition): the session's sweeps through a stop pool at or above the p95 size, with the 30 s follow-through. */
    function stopSection() {
      const ev = stopSpotter(all, s!.tape, [], (us: number) => sessionStart(ex, us / 1000), ex, studyParams('tdstops')).filter((e: any) => e.qualifies && sessionStart(ex, e.t / 1000) === segNow).slice(-10).reverse();
      sigBox.dataset.stopSpotter = JSON.stringify(ev.map((e: any) => ({ id: e.id, pool: e.pool, outcome: e.outcome, p95: e.p95 })));
      return [h('div', { class: 'mbo-level-head', doc }, 'Stop Spotter — TradeDesk definition, inferred'),
        h('p', { class: 'form-hint', doc }, 'Sweeps (one aggressive order through ≥ 3 levels) that ran ≥ 1 tick through the session or previous-session high / low or the RTH initial balance, sized at or above this session\'s p95 of sweeps (from 20 sweeps). Never a claim that stop orders were triggered. Swing-point pools are on the chart study only (they need its bars).'),
        ...(ev.length ? ev.map((e: any) => h('div', { class: 'sig-row', doc }, (e.side > 0 ? '↑ ' : '↓ ') + clock(e.t) + ' · ' + e.pool + ' ' + formatTick(s!.inst, e.tick) + ' · ' + formatVolume(e.size) + ' ≥ p95 ' + formatVolume(e.p95) + ' · ' + e.outcome))
          : [h('p', { class: 'dim', doc }, 'No probable stop runs this session yet.')])];
    }
  }
  const timer = setInterval(() => { void refresh(); renderSignals(); }, 1000); void refresh(); renderSignals();
  return { element: root, kind: 'mbo', state: () => ({ ...state, marketId: binding.id, link: binding.link }), dispose: () => { clearInterval(timer); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}
function fmtAge(us: number) { const s = us / 1e6; return s < 60 ? s.toFixed(1) + 's' : s < 3600 ? (s / 60).toFixed(1) + 'm' : (s / 3600).toFixed(1) + 'h'; }

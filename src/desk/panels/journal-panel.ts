// Trade journal: import an executions CSV exported from your platform, review round trips
// and statistics, and show the executions on charts of the same symbol.

import { h, toast, dialog, form } from '../ui';
import { theme, rgba } from '../theme';
import { exchangeClock, hasSession } from '../../core/session.mjs';
import { makeInstrument, toTick } from '../../core/instrument.mjs';
import { parseCsv, toExecutions, roundTrips, journalStats, byCurrency, type Execution, type RoundTrip } from '../journal';
import type { DeskContext } from '../context';
import type { Panel } from './panel';

export function createJournalPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Journal');
  const root = h('div', { class: 'panel journal-panel', doc });
  const fileInput = h('input', { type: 'file', accept: '.csv,.txt,text/csv', style: { display: 'none' }, doc }) as HTMLInputElement;
  const show = h('input', { type: 'checkbox', doc }) as HTMLInputElement; show.checked = state.show ?? true;
  const symbolSel = h('select', { doc }) as HTMLSelectElement, currencySel = h('select', { doc, title: 'Results are never added across currencies' }) as HTMLSelectElement;
  const info = h('div', { class: 'dim journal-info', doc }), stats = h('div', { class: 'bt-stats', doc }), equity = h('canvas', { class: 'bt-equity', doc }) as HTMLCanvasElement, hours = h('canvas', { class: 'journal-hours', doc }) as HTMLCanvasElement;
  const table = h('table', { class: 'grid', doc });
  const analysisBox = h('div', { class: 'journal-analysis', doc }); // analysis records (pattern results; no fills)
  root.append(fileInput, h('div', { class: 'panel-toolbar', doc }, h('button', { class: 'btn small primary', doc, onclick: () => fileInput.click() }, 'Import executions CSV…'), symbolSel, currencySel, h('span', { class: 'tb-spacer', doc }), h('label', { class: 'dim', doc }, show, ' Executions on charts')),
    info, stats, equity, hours, h('div', { class: 'grid-wrap', doc }, table), analysisBox);
  let executions: Execution[] = [], file: string | null = null, trips: RoundTrip[] = [], imports: any[] = [], loadError = '', currency: string | null = null;
  // Analysis records sent from the Pattern Builder: forward-return results, kept apart from fills
  // and never part of round trips, P&L or the statistics above.
  let analysis: any[] = [];
  // Amounts carry their currency code; different currencies are never added together.
  const money = (v: number | null) => v == null ? '—' : (v < 0 ? '−' : '') + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (currency ? ' ' + currency : '');

  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0]; fileInput.value = ''; if (!f) return;
    const opts = form([{ key: 'zone', label: 'Times in the file are', type: 'select', options: [['local', 'This computer\'s time zone'], ['UTC', 'UTC']] },
      { key: 'mode', label: 'Saved journal', type: 'select', options: [['merge', 'Add to it (fills already imported are skipped)'], ['replace', 'Replace it with this file']] }], { zone: 'local', mode: 'merge' }, doc);
    if (await dialog('Import ' + f.name, opts.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Import', kind: 'primary' }], doc) !== 'ok') return;
    try {
      const o = opts.get(), parsed = toExecutions(parseCsv(await f.text()), o.zone);
      if (!parsed.executions.length) throw Error('No filled executions found');
      const r: any = await ctx.conn.request('journal-save', { executions: parsed.executions, file: f.name, mode: o.mode });
      const saved: any = await ctx.conn.request('journal-get'); executions = saved.executions || []; file = saved.file; imports = saved.imports || []; analysis = saved.analysis || []; loadError = ''; refresh();
      toast(`${f.name}: ${r.added} fills added` + (r.duplicates ? `, ${r.duplicates} already in the journal (skipped)` : '') + (parsed.skipped ? `, ${parsed.skipped} rows not filled or unreadable` : '') + ` · journal now ${r.count} fills`, 'info', doc);
    } catch (e) { toast('Import failed: ' + (e as Error).message, 'error', doc); }
  });
  symbolSel.addEventListener('change', () => { state.symbol = symbolSel.value; refresh(); });
  currencySel.addEventListener('change', () => { state.currency = currencySel.value; refresh(); });
  show.addEventListener('change', () => { state.show = show.checked; publish(); });

  function refresh() {
    const symbols = [...new Set(executions.map(e => e.symbol))].sort();
    symbolSel.replaceChildren(h('option', { value: '', doc }, 'All symbols'), ...symbols.map(s => h('option', { value: s, doc }, s)));
    symbolSel.value = symbols.includes(state.symbol) ? state.symbol : '';
    const list = symbolSel.value ? executions.filter(e => e.symbol === symbolSel.value) : executions;
    trips = roundTrips(list);
    // One currency at a time; trades whose product (multiplier/currency) is unknown are listed, never assigned one.
    const { groups } = byCurrency(trips.filter(x => x.pnl != null)), currencies = [...groups.keys()].sort();
    currency = currencies.includes(state.currency) ? state.currency : currencies[0] ?? null;
    currencySel.replaceChildren(...currencies.map(c => h('option', { value: c, doc }, c))); currencySel.style.display = currencies.length > 1 ? '' : 'none'; if (currency) currencySel.value = currency;
    const shown = currency ? groups.get(currency)! : [];
    const st = journalStats(shown, (ms, x) => x.exchange && hasSession(x.exchange) ? exchangeClock(x.exchange, ms).hour : null), t = theme();
    const notes: string[] = [], noProduct = trips.filter(x => x.pnl == null || x.currency == null);
    if (noProduct.length) notes.push(`${noProduct.length} round trip(s) left out: contract multiplier/currency unknown for ${[...new Set(noProduct.map(x => x.symbol))].join(', ')}`);
    if (currencies.length > 1) notes.push(`${currencies.length} currencies (${currencies.join(', ')}): shown one at a time, never added together`);
    if (st.basis === 'gross') notes.push(`commissions not in the file for ${st.commissionUnknown} round trip(s): results are before commissions`);
    if (st.hourUnknown) notes.push(`${st.hourUnknown} trade(s) not in the hour chart (exchange hours unknown)`);
    info.textContent = loadError ? 'Journal not loaded: ' + loadError : file ? `${imports.length > 1 ? imports.length + ' imports, latest ' : ''}${file} · ${executions.length} executions · ${trips.length} round trips (flat to flat) · hours in each contract's exchange time` + (notes.length ? ' · ' + notes.join(' · ') : '') : 'No journal yet. Export your fills (executions / order history) as CSV from your trading platform and import it here.';
    const valueLabel = st.basis === 'gross' ? 'P&L before commissions' : 'Net P&L';
    const pf = st.profitFactor === Infinity ? '∞' : st.profitFactor.toFixed(2);
    stats.replaceChildren(...([[valueLabel, money(st.net)], ['Gross', money(st.gross)], ['Commissions', st.basis === 'gross' ? 'not in file' : money(st.commission)], ['Trades', String(st.trades)], ['Win rate', (st.winRate * 100).toFixed(1) + '%'], ['Avg win / loss', money(st.avgWin) + ' / ' + money(st.avgLoss)],
      ['Profit factor', pf], ['Expectancy', money(st.expectancy)], ['Max drawdown', money(-st.maxDrawdown)], ['Best / worst', money(st.best) + ' / ' + money(st.worst)], ['Avg hold', Math.round(st.avgHoldSec) + ' s'], ['Long / short', `${st.long.trades}: ${money(st.long.net)} · ${st.short.trades}: ${money(st.short.net)}`]] as [string, string][])
      .map(([k, v], i) => h('div', { class: 'stat-row', doc }, h('span', { class: 'dim', doc }, k), h('b', { doc, style: { color: i === 0 ? ((st.net ?? 0) >= 0 ? t.candleUp : t.candleDown) : '' } }, v))));
    table.replaceChildren(h('tr', { doc }, ...['Symbol', 'Side', 'Qty', 'Entry', 'Exit', 'Opened', 'Held', 'Points', 'Net (* before commissions)'].map(x => h('th', { doc }, x))),
      ...trips.slice().reverse().slice(0, 1000).map(x => h('tr', { doc }, h('td', { doc }, x.symbol), h('td', { doc, style: { color: x.direction > 0 ? t.candleUp : t.candleDown } }, x.direction > 0 ? 'Long' : 'Short'), h('td', { doc }, String(x.qty)),
        h('td', { doc }, String(Number(x.entry.toFixed(6)))), h('td', { doc }, String(Number(x.exit.toFixed(6)))), h('td', { doc }, new Date(x.entryTime).toLocaleString()), h('td', { doc }, Math.round((x.exitTime - x.entryTime) / 1000) + ' s'),
        h('td', { doc }, x.points.toFixed(2)), h('td', { doc, style: { color: (x.net ?? x.pnl ?? 0) >= 0 ? t.candleUp : t.candleDown }, title: x.pnl == null ? 'Contract multiplier unknown' : x.net == null ? 'Commission not in file: before commissions' : '' }, x.net != null ? amount(x.net, x.currency) : x.pnl != null ? amount(x.pnl, x.currency) + '*' : '—'))));
    drawEquity(st.equity, valueLabel + ' by trade' + (currency ? ' (' + currency + ')' : '')); drawHours(st.byHour, valueLabel + ' by entry hour (exchange time)'); publish();
    renderAnalysis();
  }
  function renderAnalysis() {
    if (!analysis.length) { analysisBox.replaceChildren(); return; }
    analysisBox.replaceChildren(h('div', { class: 'pb-section-head', doc }, 'Analysis records — pattern results, no fills, not in P&L'),
      ...analysis.slice().reverse().map(a => {
        const all = a.results?.all, oos = a.results?.outOfSample, onChart = Boolean(state.analysisOnChart?.[a.id]);
        const toggle = h('input', { type: 'checkbox', doc, checked: onChart, title: 'Show the hits on charts of this market' }) as HTMLInputElement;
        toggle.addEventListener('change', () => { state.analysisOnChart = { ...(state.analysisOnChart || {}), [a.id]: toggle.checked }; publishAnalysis(); });
        return h('div', { class: 'journal-analysis-row', 'data-id': a.id, doc }, h('span', { class: 'analysis-badge', doc }, a.label || 'analysis — no fills'),
          h('b', { doc }, a.rule?.name + (a.rule?.revision ? ' (rev ' + a.rule.revision + ')' : '')), h('span', { doc }, a.symbol + ' · ' + a.bars + ' · ' + (a.direction > 0 ? 'long' : 'short') + ' · exit after ' + a.horizon),
          h('span', { class: 'dim', doc }, all ? all.hits + ' hits, avg ' + all.avgTicks.toFixed(2) + ' ticks, total ' + all.totalTicks + ' ticks' : ''),
          oos ? h('span', { class: 'dim', doc }, 'out-of-sample: ' + oos.hits + ' hits, avg ' + oos.avgTicks.toFixed(2)) : null,
          h('span', { class: 'dim', doc }, new Date(a.createdAt).toLocaleString()),
          h('label', { class: 'dim', doc }, toggle, ' on chart'),
          h('button', { class: 'icon-button', title: 'Delete this analysis record', doc, onclick: async () => {
            if (!confirm('Delete this analysis record?')) return;
            try { await ctx.conn.request('journal-analysis-delete', { id: a.id }); analysis = analysis.filter(x => x.id !== a.id); ctx.setMarkers(a.market, 'journal-analysis-' + a.id, []); renderAnalysis(); } catch (e) { toast((e as Error).message, 'error', doc); }
          } }, '✕'));
      }));
    publishAnalysis();
  }
  function publishAnalysis() {
    for (const a of analysis) {
      const on = Boolean(state.analysisOnChart?.[a.id]);
      ctx.setMarkers(a.market, 'journal-analysis-' + a.id, on ? a.hits.map((x: any) => ({ time: x.time, tick: x.entryTick, side: a.direction, label: 'A' + (x.ticks > 0 ? '+' : '') + x.ticks, color: theme().textDim })) : []);
    }
  }
  function amount(v: number, cur: string | null) { return (v < 0 ? '−' : '') + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (cur ? ' ' + cur : ''); }
  function drawEquity(eq: number[], label: string) {
    const w = equity.clientWidth, hh = equity.clientHeight; if (!w || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; equity.width = w * dpr; equity.height = hh * dpr;
    const g = equity.getContext('2d')!, t = theme(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = t.chartBg; g.fillRect(0, 0, w, hh);
    if (!eq.length) return; const lo = Math.min(0, ...eq), hi = Math.max(0, ...eq), span = hi - lo || 1, y = (v: number) => 4 + (hi - v) / span * (hh - 8);
    g.strokeStyle = t.grid; g.beginPath(); g.moveTo(0, y(0)); g.lineTo(w, y(0)); g.stroke();
    g.strokeStyle = eq[eq.length - 1] >= 0 ? t.candleUp : t.candleDown; g.lineWidth = 1.5; g.beginPath();
    eq.forEach((v, i) => { const x = eq.length === 1 ? w / 2 : 2 + i / (eq.length - 1) * (w - 4); if (i) g.lineTo(x, y(v)); else g.moveTo(x, y(v)); }); g.stroke();
    g.fillStyle = t.textDim; g.font = '10px "Segoe UI", system-ui'; g.fillText(label, 4, 11);
  }
  function drawHours(byHour: number[], label: string) {
    const w = hours.clientWidth, hh = hours.clientHeight; if (!w || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; hours.width = w * dpr; hours.height = hh * dpr;
    const g = hours.getContext('2d')!, t = theme(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = t.chartBg; g.fillRect(0, 0, w, hh);
    const max = Math.max(1, ...byHour.map(Math.abs)), bw = (w - 8) / 24, mid = hh / 2;
    byHour.forEach((v, i) => { const len = (hh / 2 - 12) * Math.abs(v) / max; g.fillStyle = v >= 0 ? rgba(t.candleUp, 0.8) : rgba(t.candleDown, 0.85); g.fillRect(4 + i * bw + 1, v >= 0 ? mid - len : mid, bw - 2, len); if (i % 3 === 0) { g.fillStyle = t.textDim; g.font = '9px "Segoe UI", system-ui'; g.fillText(String(i), 4 + i * bw + 2, hh - 2); } });
    g.fillStyle = t.textDim; g.font = '10px "Segoe UI", system-ui'; g.fillText(label, 4, 11);
  }
  /** Executions as chart markers on every market with the same symbol. */
  function publish() {
    const markets = (ctx.stores.status?.markets || []).map((m: any) => m.id as string);
    for (const id of markets) {
      const [ex, sym] = id.split('|')[1].split(':'), inst = ctx.stores.stores.get(id)?.inst || makeInstrument(ex, sym);
      const list = show.checked ? executions.filter(e => e.symbol === sym).map(e => ({ time: e.time * 1000, tick: toTick(inst as any, e.price), side: e.side, label: (e.side > 0 ? 'B' : 'S') + e.qty })) : [];
      ctx.setMarkers(id, 'journal', list);
    }
  }
  let marketKey = '';
  const offStatus = ctx.stores.onStatus(st => { const k = (st?.markets || []).map((m: any) => m.id).join(','); if (k !== marketKey) { marketKey = k; if (executions.length && show.checked) publishSoon(); } });
  let timer = 0; const publishSoon = () => { clearTimeout(timer); timer = window.setTimeout(publish, 500); };
  void ctx.conn.request('journal-get').then((r: any) => { executions = r.executions || []; file = r.file; imports = r.imports || []; analysis = r.analysis || []; refresh(); }).catch((e: Error) => { loadError = e.message; refresh(); });
  return { element: root, kind: 'journal', state: () => ({ ...state, show: show.checked, symbol: symbolSel.value, currency }), dispose: () => { offStatus(); clearTimeout(timer); for (const m of ctx.stores.status?.markets || []) ctx.setMarkers(m.id, 'journal', []); } };
}

// Trade journal: import an executions CSV exported from your platform (preset + preview + column mapping), review
// round trips with tags, notes, screenshots and replay links, see realized/unrealized results, day results, exposure
// and drawdown (FIFO or average cost), convert with your own dated FX rates, export, and delete with confirmation.
// Step 9b: hypothetical reward/risk scenarios (from the chart's reward/risk drawing or a trade), what-ifs on trades and
// imported Pattern Builder backtest books compared with real trades — all labelled hypothetical and kept apart from fills.
// Rules: docs/JOURNAL.md. Everything stays on this PC.

import { h, toast, dialog, menu } from '../ui';
import { attachShortcuts } from '../shortcuts';
import { theme, rgba } from '../theme';
import { exchangeClock, hasSession, tradingDate } from '../../core/session.mjs';
import { makeInstrument, toTick, toPrice } from '../../core/instrument.mjs';
import { analysisCosted, uploadOriginal, INLINE_SOURCE_BYTES } from '../journal';
import { scenario, drawingScenarios, whatIfTrade, pathFromTape, compareHypothetical, comparisonCsv, bookSummary, readBacktestExport, instrumentFor, type PricePath, type BacktestBook, type CompareRow } from '../journal';
import { parseAnnotations } from '../chart/drawings';
import { clipboardText } from './drawing-tools';
import { roundTrips, journalStats, byCurrency, previewImport, importEffect, PRESETS, FIELDS, ledger, unrealized, dailyResults, drawdown, validFx, daysInUsd, parseTags, replayLink, tradesCsv, daysCsv, exportBundle, resolveZone, validZone,
  type Execution, type RoundTrip, type Mapping, type PresetId, type Review, type Method, type Mark, type ImportPreview, type FieldKey } from '../journal';
import type { DeskContext } from '../context';
import type { Panel } from './panel';

const ZONES: [string, string][] = [['local', 'This computer\'s time zone'], ['UTC', 'UTC'], ['America/Chicago', 'Chicago (CME)'], ['America/New_York', 'New York'], ['Europe/Berlin', 'Berlin (Eurex)'], ['Europe/London', 'London'], ['custom', 'Other (IANA name)…']];

export function createJournalPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Journal');
  const root = h('div', { class: 'panel journal-panel', doc });
  const fileInput = h('input', { type: 'file', accept: '.csv,.txt,text/csv', style: { display: 'none' }, doc }) as HTMLInputElement;
  const show = h('input', { type: 'checkbox', doc }) as HTMLInputElement; show.checked = state.show ?? true;
  const symbolSel = h('select', { doc }) as HTMLSelectElement, currencySel = h('select', { doc, title: 'Results are never added across currencies' }) as HTMLSelectElement;
  const tagSel = h('select', { doc, title: 'Show only trades with this tag' }) as HTMLSelectElement;
  const methodSel = h('select', { doc, title: 'How closing fills are matched for realized and unrealized results (docs/JOURNAL.md#matching)' }, h('option', { value: 'fifo', doc }, 'FIFO'), h('option', { value: 'average', doc }, 'Average cost')) as HTMLSelectElement;
  const info = h('div', { class: 'dim journal-info', doc }), stats = h('div', { class: 'bt-stats', doc }), equity = h('canvas', { class: 'bt-equity', doc }) as HTMLCanvasElement, hours = h('canvas', { class: 'journal-hours', doc }) as HTMLCanvasElement;
  const risk = h('div', { class: 'bt-stats journal-risk', doc }), daysBox = h('details', { class: 'journal-days', doc }), openBox = h('div', { class: 'journal-open', doc }), importsBox = h('details', { class: 'journal-imports', doc });
  const table = h('table', { class: 'grid', doc });
  const analysisBox = h('div', { class: 'journal-analysis', doc }); // analysis records (pattern results; no fills)
  const hypoBox = h('details', { class: 'journal-hypothetical', doc }); // step 9b: scenarios and backtest books (hypothetical)
  const btInput = h('input', { type: 'file', accept: '.json,application/json', style: { display: 'none' }, doc }) as HTMLInputElement;
  const hypoBtn = h('button', { class: 'btn small outline journal-hypo-menu', doc, title: 'Hypothetical scenarios and backtest results: never mixed with your fills or results', onclick: () => menu(hypoBtn, [
    { label: 'Scenario from the copied reward/risk drawing…', action: () => void scenarioFromDrawing() }, { label: 'New reward/risk scenario…', action: () => void scenarioDialog({}) },
    { separator: true }, { label: 'Import a backtest report (Pattern Builder JSON)…', action: () => btInput.click() }]) }, 'Hypothetical ▾');
  const exportBtn = h('button', { class: 'btn small outline', doc, onclick: () => menu(exportBtn, [
    { label: 'Everything (JSON)', action: () => exportAll() }, { label: 'Trades (CSV)', action: () => download('tradedesk-journal-trades-' + today() + '.csv', tradesCsv(view.trips, reviews), 'text/csv') },
    { label: 'Days (CSV)', action: () => download('tradedesk-journal-days-' + today() + '.csv', daysCsv(view.days, fx), 'text/csv') }]) }, 'Export ▾');
  root.append(fileInput, h('div', { class: 'panel-toolbar', doc }, h('button', { class: 'btn small primary', doc, onclick: () => fileInput.click() }, 'Import fills…'), symbolSel, currencySel, tagSel, methodSel,
    h('button', { class: 'btn small outline', doc, onclick: () => void editSettings() }, 'Instruments, FX & marks…'), exportBtn, hypoBtn,
    h('button', { class: 'btn small outline', doc, onclick: () => void privacy() }, 'Privacy & delete…'), h('span', { class: 'tb-spacer', doc }), h('label', { class: 'dim', doc }, show, ' Executions on charts')),
    info, stats, risk, equity, hours, openBox, daysBox, h('div', { class: 'grid-wrap', doc }, table), importsBox, hypoBox, analysisBox, btInput);
  let executions: Execution[] = [], file: string | null = null, imports: any[] = [], loadError = '', currency: string | null = null;
  let reviews: Record<string, Review> = {}, settings: { method: Method; instruments: Record<string, { pointValue: number; currency: string }>; fx: any[]; marks: Record<string, Mark> } = { method: 'fifo', instruments: {}, fx: [], marks: {} };
  let fx = validFx([]).rates, privacyText = '';
  let view: { trips: RoundTrip[]; days: ReturnType<typeof dailyResults>['rows']; exposure: ReturnType<typeof ledger>['exposure'] } = { trips: [], days: [], exposure: { bySymbol: [], byCurrency: [], unknown: [] } };
  // Analysis records sent from the Pattern Builder: forward-return results, kept apart from fills
  // and never part of round trips, P&L or the statistics above.
  let analysis: any[] = [];
  // Step 9b: hypothetical records (saved under scenarios / backtests; never executions).
  let scenarios: any[] = [], backtests: BacktestBook[] = [];
  // Amounts carry their currency code; different currencies are never added together.
  const money = (v: number | null) => v == null ? '—' : (v < 0 ? '−' : '') + Math.abs(v).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + (currency ? ' ' + currency : '');
  const active = () => executions.filter(e => e.status !== 'superseded');
  const today = () => new Date().toISOString().slice(0, 10);
  const dayOf = (ms: number, exchange: string | null) => exchange && hasSession(exchange) ? tradingDate(exchange, ms) : (d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'))(new Date(ms));

  function apply(saved: any) {
    executions = saved.executions || []; file = saved.file; imports = saved.imports || []; analysis = saved.analysis || []; reviews = saved.reviews || {}; loadError = '';
    scenarios = saved.scenarios || []; backtests = saved.backtests || [];
    settings = { method: saved.settings?.method === 'average' ? 'average' : 'fifo', instruments: saved.settings?.instruments || {}, fx: saved.settings?.fx || [], marks: saved.settings?.marks || {} };
    fx = validFx(settings.fx).rates; privacyText = saved.privacy?.text || ''; methodSel.value = settings.method;
  }
  async function reload() { apply(await ctx.conn.request('journal-get')); refresh(); }

  // ---- import: preset, preview, mapping ---------------------------------------------------------------------------
  fileInput.addEventListener('change', async () => {
    const f = fileInput.files?.[0]; fileInput.value = ''; if (!f) return;
    let text: string; try { text = await f.text(); } catch (e) { toast('Could not read ' + f.name + ': ' + (e as Error).message, 'error', doc); return; }
    await importDialog(f.name, text, f);
  });
  async function importDialog(name: string, text: string, original: Blob | null = null) {
    const o: { preset: PresetId; zone: string; customZone: string; dateOrder: 'MDY' | 'DMY'; ambiguous: 'reject' | 'earlier' | 'later'; mode: string; mapping: Mapping | null } =
      { preset: state.importPreset || 'generic', zone: state.importZone || '', customZone: '', dateOrder: state.importDateOrder || 'MDY', ambiguous: 'reject', mode: 'merge', mapping: null };
    const sel = (opts: [string, string][], value: string, on: (v: string) => void) => { const s = h('select', { doc }, ...opts.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; s.value = value; s.addEventListener('change', () => { on(s.value); run(); }); return s; };
    const presetSel = sel(Object.values(PRESETS).map(p => [p.id, p.label]), o.preset, v => { o.preset = v as PresetId; o.mapping = null; });
    const customIn = h('input', { type: 'text', placeholder: 'e.g. Asia/Tokyo', doc, style: { display: 'none', width: '140px' } }) as HTMLInputElement;
    customIn.addEventListener('change', () => { o.customZone = customIn.value.trim(); run(); });
    const zoneSel = sel([['', 'Detect from the header, else this computer'], ...ZONES], o.zone, v => { o.zone = v; customIn.style.display = v === 'custom' ? '' : 'none'; });
    const body = h('div', { class: 'form journal-import', doc, style: { minWidth: '640px', maxWidth: '920px' } });
    const mapBox = h('div', { doc, style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: '2px 12px', fontSize: '11.5px' } }), out = h('div', { doc, style: { fontSize: '11.5px', maxHeight: '320px', overflow: 'auto' } });
    body.append(h('div', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Platform'), presetSel), h('div', { class: 'dim', doc, 'data-role': 'note' }),
      h('div', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Times in the file are'), zoneSel, customIn),
      h('div', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Dates like 03/04/2026'), sel([['MDY', 'month/day (US)'], ['DMY', 'day/month']], o.dateOrder, v => { o.dateOrder = v as any; })),
      h('div', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Times in the hour clocks go back'), sel([['reject', 'List as problems (default)'], ['earlier', 'Use the first occurrence'], ['later', 'Use the second occurrence']], o.ambiguous, v => { o.ambiguous = v as any; })),
      h('div', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Saved journal'), sel([['merge', 'Add to it (duplicates skipped, corrections applied)'], ['replace', 'Replace it with this file']], o.mode, v => { o.mode = v; })),
      h('div', { class: 'pb-section-head', doc }, 'Columns'), mapBox, h('div', { class: 'pb-section-head', doc }, 'Preview'), out);
    let p: ImportPreview = previewImport('', {});
    function zone() { return o.zone === 'custom' ? o.customZone : o.zone || undefined; }
    function run() {
      (body.querySelector('[data-role=note]') as HTMLElement).textContent = PRESETS[o.preset].note;
      const z = zone();
      if (o.zone === 'custom' && (!z || !validZone(z))) { out.replaceChildren(h('p', { class: 'warn', doc }, 'Enter a valid IANA time zone name.')); return; }
      p = previewImport(text, { preset: o.preset, zone: z, dateOrder: o.dateOrder, ambiguous: o.ambiguous, mapping: o.mapping ?? undefined });
      const cols: [string, string][] = [['', '— not in file —'], ...p.header.map((x, i) => [String(i), x || '(column ' + (i + 1) + ')'] as [string, string])];
      mapBox.replaceChildren(...FIELDS.filter(([k]) => PRESETS[o.preset].names[k] || ['datetime', 'date', 'time', 'symbol', 'side', 'qty', 'price', 'commission', 'account'].includes(k)).map(([k, label, req]) => {
        const s = h('select', { doc }, ...cols.map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; s.value = p.mapping[k] == null ? '' : String(p.mapping[k]);
        s.addEventListener('change', () => { const m: Mapping = { ...p.mapping }; if (s.value === '') delete m[k as FieldKey]; else m[k as FieldKey] = Number(s.value); o.mapping = m; run(); });
        return h('label', { doc, style: { display: 'flex', justifyContent: 'space-between', gap: '6px' } }, h('span', { doc }, label + (req ? ' *' : '') + (p.detected[k] != null && p.mapping[k] === p.detected[k] ? '' : p.mapping[k] != null ? ' (set by you)' : '')), s);
      }));
      const eff = importEffect(o.mode === 'replace' ? [] : active(), p.executions);
      const list = (rows: { line: number; raw: string; reason: string }[], max: number) => h('table', { class: 'grid', doc }, h('tr', { doc }, h('th', { doc }, 'Line'), h('th', { doc }, 'Reason'), h('th', { doc }, 'Original row')),
        ...rows.slice(0, max).map(r => h('tr', { doc }, h('td', { doc }, String(r.line)), h('td', { doc }, r.reason), h('td', { doc, style: { fontFamily: 'monospace', whiteSpace: 'pre' } }, r.raw.slice(0, 160)))));
      out.replaceChildren(...([
        ...p.warnings.map(w => h('p', { class: 'warn', doc }, w)),
        p.missing.length ? h('p', { class: 'warn', doc }, 'Choose a column for: ' + p.missing.join(', ') + '. Nothing can be imported until every required column (*) is set.') : null,
        h('p', { doc }, `Header on line ${p.headerLine} · ${p.dataRows} data rows → ${p.executions.length} fills, ${p.notFilled.length} not filled, ${p.issues.length} with problems (not imported) · times read in ${resolveZone(p.zone)}${p.zoneHint && !zone() ? ' (named in the header)' : ''}`),
        h('p', { doc }, `Into the saved journal: ${eff.added} new, ${eff.duplicates} already there (skipped), ${eff.corrected} corrections (the earlier row is kept, marked superseded).`),
        p.issues.length ? h('div', { doc }, h('b', { doc }, 'Problems'), list(p.issues, 200)) : null,
        p.notFilled.length ? h('details', { doc }, h('summary', { doc }, p.notFilled.length + ' rows not filled'), list(p.notFilled, 200)) : null,
        p.executions.length ? h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Line', 'Time (UTC)', 'Symbol', 'Side', 'Qty', 'Price', 'Costs', 'Fill id', 'Order id'].map(x => h('th', { doc }, x))),
          ...p.executions.slice(0, 12).map(e => h('tr', { doc }, h('td', { doc }, String(e.src?.line ?? '')), h('td', { doc }, new Date(e.time).toISOString().replace('T', ' ').slice(0, 23)), h('td', { doc }, e.symbol), h('td', { doc }, e.side > 0 ? 'Buy' : 'Sell'), h('td', { doc }, String(e.qty)), h('td', { doc }, String(e.price)),
            h('td', { doc }, e.commission == null ? 'not in file' : String(e.commission)), h('td', { doc }, e.fillId || ''), h('td', { doc }, e.orderId || ''))) ) : null] as (Node | null)[]).filter((x): x is Node => x != null));
    }
    run();
    for (;;) {
      if (await dialog('Import ' + name, body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Import', kind: 'primary' }], doc) !== 'ok') return;
      if (p.missing.length || !p.executions.length) { toast(p.missing.length ? 'Set the required columns first' : 'No filled executions to import', 'warn', doc); continue; }
      break;
    }
    state.importPreset = o.preset; state.importZone = o.zone === 'custom' ? '' : o.zone; state.importDateOrder = o.dateOrder;
    try {
      // Originals over 8 MB: their exact bytes are uploaded in chunks first; the fills then carry only their line numbers
      // and the server reads each row from the uploaded file (docs/JOURNAL.md#provenance).
      let source: any = { text }, executions = p.executions;
      if (original && original.size > INLINE_SOURCE_BYTES) {
        toast(name + ': archiving the original file (' + (original.size / 1048576).toFixed(1) + ' MB)…', 'info', doc);
        source = await uploadOriginal((op, msg, ms) => ctx.conn.request(op, msg, ms), original);
        executions = p.executions.map(e => e.src ? { ...e, src: { line: e.src.line } as any } : e);
      }
      const save = { executions, file: name, mode: o.mode, source,
        meta: { preset: o.preset, zone: resolveZone(p.zone), dateOrder: o.dateOrder, mapping: p.mapping, header: p.header, dataRows: p.dataRows, notFilled: p.notFilled.length, issues: p.issues.length } };
      // One save is one websocket message (the desk refuses frames over 16 MB): refuse here with the reason instead.
      if (JSON.stringify(save).length > 15 * 1048576) throw Error('the fills of this file are more than one save can carry (15 MB); split the file and import the parts');
      const r: any = await ctx.conn.request('journal-save', save, 120000);
      await reload();
      toast(`${name}: ${r.added} fills added` + (r.duplicates ? `, ${r.duplicates} already in the journal` : '') + (r.corrected ? `, ${r.corrected} corrected` : '') + (p.issues.length ? `, ${p.issues.length} rows with problems not imported` : '') + ` · journal now ${r.count} fills`, p.issues.length ? 'warn' : 'info', doc);
    } catch (e) { toast('Import failed: ' + (e as Error).message, 'error', doc); }
  }

  symbolSel.addEventListener('change', () => { state.symbol = symbolSel.value; refresh(); });
  currencySel.addEventListener('change', () => { state.currency = currencySel.value; refresh(); });
  tagSel.addEventListener('change', () => { state.tag = tagSel.value; refresh(); });
  methodSel.addEventListener('change', async () => {
    try { const r: any = await ctx.conn.request('journal-settings-save', { settings: { ...settings, method: methodSel.value } }); settings.method = r.settings.method; refresh(); }
    catch (e) { methodSel.value = settings.method; toast((e as Error).message, 'error', doc); }
  });
  show.addEventListener('change', () => { state.show = show.checked; publish(); });

  /**
   * Whether a source's prices are a real market's (DEFINITIONS B5): Rithmic, Schwab, or a registered adapter source whose
   * declared `realtime` capability is not synthetic (never the simulator).
   */
  function realSource(src: string | undefined): boolean {
    if (src === 'rithmic' || src === 'schwab') return true;
    const st: any = src ? (ctx.stores as any).status?.sources?.[src] : null;
    const rt = st?.adapter ? st.capabilities?.realtime?.[0] : null;
    return Boolean(rt && rt !== 'synthetic' && rt !== 'no');
  }
  /** Marks for unrealized results: the live last trade of the symbol (Rithmic/Schwab or a real adapter source, never simulated), else the user's entered price. */
  function marks(): Record<string, Mark> {
    const out: Record<string, Mark> = {};
    for (const [sym, m] of Object.entries(settings.marks || {})) out[sym] = { price: m.price, time: m.time ?? null, source: 'entered' };
    for (const [id, s] of ctx.stores.stores) {
      if (id.startsWith('replay-') || !realSource(id.split('|')[0])) continue;
      const sym = id.split('|')[1].split(':')[1], last = s.last, inst = (s as any).inst;
      if (last != null && inst) out[sym] = { price: toPrice(inst, last), time: Date.now(), source: 'live last trade (' + id.split('|')[0] + ')' };
    }
    return out;
  }

  function refresh() {
    const all = active(), symbols = [...new Set(all.map(e => e.symbol))].sort();
    symbolSel.replaceChildren(h('option', { value: '', doc }, 'All symbols'), ...symbols.map(s => h('option', { value: s, doc }, s)));
    symbolSel.value = symbols.includes(state.symbol) ? state.symbol : '';
    const list = symbolSel.value ? all.filter(e => e.symbol === symbolSel.value) : all;
    const allTrips = roundTrips(list, settings.instruments);
    const tags = [...new Set(allTrips.flatMap(t => reviews[t.id]?.tags || []))].sort((a, b) => a.localeCompare(b));
    tagSel.replaceChildren(h('option', { value: '', doc }, 'All tags'), ...tags.map(x => h('option', { value: x, doc }, '#' + x))); tagSel.value = tags.includes(state.tag) ? state.tag : ''; tagSel.style.display = tags.length ? '' : 'none';
    const trips = tagSel.value ? allTrips.filter(t => reviews[t.id]?.tags?.includes(tagSel.value)) : allTrips;
    // One currency at a time; trades whose product (multiplier/currency) is unknown are listed, never assigned one.
    const { groups } = byCurrency(trips.filter(x => x.pnl != null)), currencies = [...groups.keys()].sort();
    currency = currencies.includes(state.currency) ? state.currency : currencies[0] ?? null;
    currencySel.replaceChildren(...currencies.map(c => h('option', { value: c, doc }, c))); currencySel.style.display = currencies.length > 1 ? '' : 'none'; if (currency) currencySel.value = currency;
    const shown = currency ? groups.get(currency)! : [];
    const st = journalStats(shown, (ms, x) => x.exchange && hasSession(x.exchange) ? exchangeClock(x.exchange, ms).hour : null), t = theme();
    const L = ledger(list, settings.method, settings.instruments), daily = dailyResults(L, dayOf);
    view = { trips, days: daily.rows, exposure: L.exposure };
    const notes: string[] = [], noProduct = trips.filter(x => x.pnl == null || x.currency == null);
    if (noProduct.length) notes.push(`${noProduct.length} round trip(s) left out: contract multiplier/currency unknown for ${[...new Set(noProduct.map(x => x.symbol))].join(', ')} (set it under Instruments)`);
    if (currencies.length > 1) notes.push(`${currencies.length} currencies (${currencies.join(', ')}): shown one at a time, never added together`);
    if (st.basis === 'gross') notes.push(`commissions not in the file for ${st.commissionUnknown} round trip(s): results are before commissions`);
    if (st.hourUnknown) notes.push(`${st.hourUnknown} trade(s) not in the hour chart (exchange hours unknown)`);
    if (tagSel.value) notes.push('trades tagged #' + tagSel.value + ' only');
    const superseded = executions.length - all.length; if (superseded) notes.push(`${superseded} corrected fill(s) kept as originals, not counted`);
    info.textContent = loadError ? 'Journal not loaded: ' + loadError : file ? `${imports.length > 1 ? imports.length + ' imports, latest ' : ''}${file} · ${all.length} executions · ${trips.length} round trips (flat to flat) · hours in each contract's exchange time` + (notes.length ? ' · ' + notes.join(' · ') : '') : 'No journal yet. Export your fills (executions / order history) as CSV from your trading platform and import it here. ' + privacyText;
    const valueLabel = st.basis === 'gross' ? 'P&L before commissions' : 'Net P&L';
    const pf = st.profitFactor === Infinity ? '∞' : st.profitFactor.toFixed(2);
    stats.replaceChildren(...([[valueLabel, money(st.net)], ['Gross', money(st.gross)], ['Commissions', st.basis === 'gross' ? 'not in file' : money(st.commission)], ['Trades', String(st.trades)], ['Win rate', (st.winRate * 100).toFixed(1) + '%'], ['Avg win / loss', money(st.avgWin) + ' / ' + money(st.avgLoss)],
      ['Profit factor', pf], ['Expectancy', money(st.expectancy)], ['Max drawdown (trades)', money(-st.maxDrawdown)], ['Best / worst', money(st.best) + ' / ' + money(st.worst)], ['Avg hold', Math.round(st.avgHoldSec) + ' s'], ['Long / short', `${st.long.trades}: ${money(st.long.net)} · ${st.short.trades}: ${money(st.short.net)}`]] as [string, string][])
      .map(([k, v], i) => h('div', { class: 'stat-row', doc }, h('span', { class: 'dim', doc }, k), h('b', { doc, style: { color: i === 0 ? ((st.net ?? 0) >= 0 ? t.candleUp : t.candleDown) : '' } }, v))));
    renderRisk(L, daily); renderDays(daily); renderOpen(L);
    table.replaceChildren(h('tr', { doc }, ...['Symbol', 'Side', 'Qty', 'Entry', 'Exit', 'Opened', 'Held', 'Points', 'Net (* before commissions)', 'Tags', ''].map(x => h('th', { doc }, x))),
      ...trips.slice().reverse().slice(0, 1000).map(x => { const rv = reviews[x.id]; return h('tr', { doc, 'data-trade': x.id }, h('td', { doc }, x.symbol), h('td', { doc, style: { color: x.direction > 0 ? t.candleUp : t.candleDown } }, x.direction > 0 ? 'Long' : 'Short'), h('td', { doc }, String(x.qty)),
        h('td', { doc }, String(Number(x.entry.toFixed(6)))), h('td', { doc }, String(Number(x.exit.toFixed(6)))), h('td', { doc }, new Date(x.entryTime).toLocaleString()), h('td', { doc }, Math.round((x.exitTime - x.entryTime) / 1000) + ' s'),
        h('td', { doc }, x.points.toFixed(2)), h('td', { doc, style: { color: (x.net ?? x.pnl ?? 0) >= 0 ? t.candleUp : t.candleDown }, title: x.pnl == null ? 'Contract multiplier unknown' : x.net == null ? 'Commission not in file: before commissions' : '' }, x.net != null ? amount(x.net, x.currency) : x.pnl != null ? amount(x.pnl, x.currency) + '*' : '—'),
        h('td', { doc, title: rv?.note || '' }, (rv?.tags || []).map(g => '#' + g).join(' ') + (rv?.note ? ' ✎' : '') + (rv?.screenshots?.length ? ' 🖼' + rv.screenshots.length : '')),
        h('td', { doc }, h('button', { class: 'btn small outline', doc, onclick: () => void reviewDialog(x) }, 'Review'), ' ', h('button', { class: 'btn small outline', doc, title: 'Open the recording of this trade in replay', onclick: () => void openReplay(x) }, 'Replay'), ' ',
        h('button', { class: 'btn small outline journal-whatif', doc, title: 'Hypothetical: the same trade with another size, stop or target', onclick: () => void whatIfDialog(x) }, 'What-if'))); }));
    renderImports();
    drawEquity(st.equity, valueLabel + ' by trade' + (currency ? ' (' + currency + ')' : '')); drawHours(st.byHour, valueLabel + ' by entry hour (exchange time)'); publish();
    renderAnalysis(); renderHypothetical(allTrips);
  }
  function renderRisk(L: ReturnType<typeof ledger>, daily: ReturnType<typeof dailyResults>) {
    const cur = currency, days = daily.rows.filter(r => r.currency === cur), dd = drawdown(days.map(r => r.net ?? r.realized));
    const realized = days.reduce((a, r) => a + r.realized, 0), u = unrealized(L.open.filter(p => p.currency === cur), marks()), uKnown = u.filter(x => x.pnl != null);
    const g = L.exposure.byCurrency.find(x => x.currency === cur), usd = daysInUsd(daily.rows, fx);
    const rows: [string, string][] = [
      ['Realized (' + (settings.method === 'fifo' ? 'FIFO' : 'average cost') + ')', money(realized)],
      ['Unrealized', u.length ? (uKnown.length ? money(uKnown.reduce((a, x) => a + x.pnl!, 0)) : '—') + (uKnown.length < u.length ? ' (' + (u.length - uKnown.length) + ' without a mark)' : '') : 'flat'],
      ['Day drawdown' + (days.some(r => r.net == null) ? ' (before commissions)' : ''), money(-dd.max)], ['Days', String(days.length)],
      ['Largest exposure', g ? money(g.maxGrossNotional) + ' at ' + new Date(g.at).toLocaleString() : '—'],
      ['USD total (user-entered FX)', daily.rows.length ? (usd.total < 0 ? '−' : '') + Math.abs(usd.total).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' USD' + (usd.missing.length ? ` (${usd.missing.length} day(s) without a rate left out)` : '') + (usd.unknownCost ? ` (${usd.unknownCost} day(s) with unknown commissions left out)` : '') : '—'],
    ];
    risk.replaceChildren(...rows.map(([k, v]) => h('div', { class: 'stat-row', doc }, h('span', { class: 'dim', doc }, k), h('b', { doc }, v))));
  }
  function renderDays(daily: ReturnType<typeof dailyResults>) {
    const t = theme();
    daysBox.replaceChildren(h('summary', { doc }, 'Day results (' + daily.rows.length + ', by trading date; commissions on the day of each fill)' + (daily.withheld ? ' · ' + daily.withheld + ' closes withheld: multiplier unknown' : '')),
      h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Day', 'Currency', 'Closes', 'Realized', 'Commissions', 'Net', 'USD (user FX)'].map(x => h('th', { doc }, x))),
        ...daily.rows.slice().reverse().map(r => { const rate = fx.length || r.currency === 'USD' ? daysInUsd([r], fx) : null, usd = rate?.days[0]?.usd;
          return h('tr', { doc }, h('td', { doc }, r.day), h('td', { doc }, r.currency), h('td', { doc }, String(r.closes)), h('td', { doc }, amount(r.realized, null)), h('td', { doc }, r.commission == null ? 'not in file' : amount(r.commission, null)),
            h('td', { doc, style: { color: (r.net ?? r.realized) >= 0 ? t.candleUp : t.candleDown } }, r.net == null ? '—' : amount(r.net, null)), h('td', { doc, title: rate?.days[0]?.parts[0]?.rateDate ? 'rate of ' + rate.days[0].parts[0].rateDate : '' }, usd == null ? (r.net == null ? '—' : 'no rate') : amount(usd, 'USD'))); })));
    daysBox.open = state.daysOpen ?? false; daysBox.ontoggle = () => { state.daysOpen = daysBox.open; };
  }
  function renderOpen(L: ReturnType<typeof ledger>) {
    if (!L.open.length) { openBox.replaceChildren(); return; }
    const u = unrealized(L.open, marks());
    openBox.replaceChildren(h('div', { class: 'pb-section-head', doc }, 'Open positions (cost basis: ' + (settings.method === 'fifo' ? 'FIFO' : 'average cost') + ')'),
      h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Account', 'Symbol', 'Qty', 'Basis', 'Mark', 'Mark source', 'Unrealized', ''].map(x => h('th', { doc }, x))),
        ...u.map(x => h('tr', { doc }, h('td', { doc }, x.account), h('td', { doc }, x.symbol), h('td', { doc }, String(x.qty)), h('td', { doc }, String(Number(x.basis.toFixed(6)))), h('td', { doc }, x.mark == null ? '—' : String(x.mark)),
          h('td', { doc }, x.markSource || 'none'), h('td', { doc }, x.pnl == null ? (x.mark == null ? 'no mark' : 'multiplier unknown') : amount(x.pnl, x.currency)),
          h('td', { doc }, h('button', { class: 'btn small outline', doc, onclick: () => void setMark(x.symbol) }, 'Enter mark'))))));
  }
  async function setMark(symbol: string) {
    const input = h('input', { type: 'number', step: 'any', value: settings.marks[symbol]?.price ?? '', doc }) as HTMLInputElement;
    if (await dialog('Mark for ' + symbol, h('div', { class: 'form', doc }, h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Price'), input), h('p', { class: 'dim', doc }, 'Used for unrealized results when no live market of this symbol is open. Leave empty to remove.')),
      [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Save', kind: 'primary' }], doc) !== 'ok') return;
    const m = { ...settings.marks }; if (input.value.trim() === '') delete m[symbol]; else m[symbol] = { price: Number(input.value), time: Date.now(), source: 'entered' };
    await saveSettings({ ...settings, marks: m });
  }
  async function saveSettings(next: typeof settings) {
    try { const r: any = await ctx.conn.request('journal-settings-save', { settings: next }); settings = r.settings; fx = validFx(settings.fx).rates; refresh(); return true; }
    catch (e) { toast('Not saved: ' + (e as Error).message, 'error', doc); return false; }
  }

  // ---- settings: instruments, FX, marks -----------------------------------------------------------------------------
  async function editSettings() {
    const area = (value: string, rows = 6) => { const a = h('textarea', { doc, rows, style: { width: '100%', fontFamily: 'monospace', fontSize: '11.5px' } }) as HTMLTextAreaElement; a.value = value; return a; };
    const inst = area(Object.entries(settings.instruments).map(([k, v]) => k + ', ' + v.pointValue + ', ' + v.currency).join('\n'));
    const fxArea = area(settings.fx.map(r => [r.currency, r.date, r.usdPer, r.note || ''].join(', ').replace(/, $/, '')).join('\n'), 8);
    const marksArea = area(Object.entries(settings.marks).map(([k, v]) => k + ', ' + v.price).join('\n'), 4);
    const body = h('div', { class: 'form', doc, style: { minWidth: '520px' } },
      h('b', { doc }, 'Instruments'), h('p', { class: 'dim', doc }, 'One per line: SYMBOL or ROOT, multiplier (currency per point), currency. Overrides the file and the desk\'s product table.'), inst,
      h('b', { doc }, 'FX rates — user-entered, not a market source'), h('p', { class: 'dim', doc }, 'One per line: CURRENCY, YYYY-MM-DD, USD per 1 unit, optional note. A day uses the latest rate dated on or before it; days without one are left out of USD totals.'), fxArea,
      h('b', { doc }, 'Marks'), h('p', { class: 'dim', doc }, 'One per line: SYMBOL, price. Used for unrealized results when no live market of the symbol is open.'), marksArea);
    for (;;) {
      if (await dialog('Journal instruments, FX and marks', body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Save', kind: 'primary' }], doc) !== 'ok') return;
      const lines = (a: HTMLTextAreaElement) => a.value.split('\n').map(l => l.split(',').map(x => x.trim())).filter(c => c.some(Boolean));
      const instruments: any = {}; for (const [k, pv, cur] of lines(inst)) instruments[k.toUpperCase()] = { pointValue: Number(pv), currency: (cur || '').toUpperCase() };
      const fxRows = lines(fxArea).map(([c, d, v, ...note]) => ({ currency: c, date: d, usdPer: Number(v), note: note.join(', ') || undefined }));
      const check = validFx(fxRows); if (check.problems.length) { toast('FX: ' + check.problems.join('; '), 'error', doc); continue; }
      const m: any = {}; for (const [k, p] of lines(marksArea)) m[k.toUpperCase()] = { price: Number(p), time: settings.marks[k.toUpperCase()]?.time ?? Date.now(), source: 'entered' };
      if (await saveSettings({ method: settings.method, instruments, fx: fxRows, marks: m })) return;
    }
  }

  // ---- review: tags, note, screenshots, provenance, replay ----------------------------------------------------------
  async function reviewDialog(trip: RoundTrip) {
    const rv = reviews[trip.id] || { tags: [], note: '', screenshots: [], updatedAt: 0 };
    const tagsIn = h('input', { type: 'text', value: rv.tags.join(', '), placeholder: 'e.g. breakout, A+ setup', doc, style: { width: '100%' } }) as HTMLInputElement;
    const note = h('textarea', { doc, rows: 5, style: { width: '100%' } }) as HTMLTextAreaElement; note.value = rv.note;
    const shots = h('div', { doc }), shotIn = h('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp', style: { display: 'none' }, doc }) as HTMLInputElement;
    const fills = trip.fillIds.map(id => executions.find(e => e.id === id)).filter(Boolean) as Execution[];
    const corrections = executions.filter(e => e.status === 'superseded' && fills.some(f => f.supersedes === e.id));
    const renderShots = () => shots.replaceChildren(...(reviews[trip.id]?.screenshots || []).map(s => h('div', { doc, style: { display: 'flex', gap: '8px', alignItems: 'center' } }, h('span', { doc }, s.name + ' · ' + Math.round(s.bytes / 1024) + ' KB'),
      h('button', { class: 'btn small outline', doc, onclick: () => void viewShot(s.id, s.name) }, 'View'),
      h('button', { class: 'btn small outline', doc, onclick: async () => { if (!await confirmDelete('the screenshot ' + s.name)) return; try { await ctx.conn.request('journal-delete', { scope: 'screenshot', id: s.id, confirm: 'DELETE' }); await reload(); renderShots(); } catch (e) { toast((e as Error).message, 'error', doc); } } }, 'Delete'))),
      h('button', { class: 'btn small outline', doc, onclick: () => shotIn.click() }, 'Add screenshot…'));
    shotIn.addEventListener('change', async () => {
      const f = shotIn.files?.[0]; shotIn.value = ''; if (!f) return;
      try { const dataUrl = await new Promise<string>((ok, fail) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => fail(r.error); r.readAsDataURL(f); });
        await ctx.conn.request('journal-screenshot-save', { tradeId: trip.id, name: f.name, dataUrl }, 120000); await reload(); renderShots(); }
      catch (e) { toast('Screenshot not saved: ' + (e as Error).message, 'error', doc); }
    });
    renderShots();
    const imp = (e: Execution) => imports.find(i => i.id === e.src?.importId);
    const body = h('div', { class: 'form', doc, style: { minWidth: '560px', maxWidth: '900px' } },
      h('p', { doc }, `${trip.direction > 0 ? 'Long' : 'Short'} ${trip.qty} ${trip.symbol} · ${new Date(trip.entryTime).toLocaleString()} → ${new Date(trip.exitTime).toLocaleString()} · ${trip.net != null ? amount(trip.net, trip.currency) : trip.pnl != null ? amount(trip.pnl, trip.currency) + ' before commissions' : trip.points.toFixed(2) + ' points'}`),
      h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Tags'), tagsIn), h('label', { doc }, h('span', { class: 'form-label', doc }, 'Note'), note),
      h('div', { class: 'pb-section-head', doc }, 'Screenshots (kept on this PC)'), shots, shotIn,
      h('div', { class: 'pb-section-head', doc }, 'Original rows (never edited)'),
      h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Fill', 'File', 'Line', 'Original row'].map(x => h('th', { doc }, x))),
        ...[...fills, ...corrections].map(e => h('tr', { doc }, h('td', { doc }, (e.side > 0 ? 'B' : 'S') + e.qty + ' @ ' + e.price + (e.status === 'superseded' ? ' (superseded)' : e.supersedes ? ' (correction)' : '')),
          h('td', { doc, title: imp(e)?.sha256 ? 'SHA-256 ' + imp(e).sha256 : '' }, imp(e)?.file || (e.src ? '' : 'imported before provenance was kept')), h('td', { doc }, String(e.src?.line ?? '')), h('td', { doc, style: { fontFamily: 'monospace', whiteSpace: 'pre' } }, (e.src?.raw || '').slice(0, 200))))));
    const choice = await dialog('Review trade', body, [{ id: 'delete', label: 'Delete review…', kind: 'warn' }, { id: 'replay', label: 'Replay', kind: 'outline' }, { id: 'cancel', label: 'Close', kind: 'outline' }, { id: 'ok', label: 'Save', kind: 'primary' }], doc);
    if (choice === 'replay') return openReplay(trip);
    if (choice === 'delete') { if (reviews[trip.id] && await confirmDelete('the tags, note and screenshots of this trade')) { try { await ctx.conn.request('journal-delete', { scope: 'review', id: trip.id, confirm: 'DELETE' }); await reload(); } catch (e) { toast((e as Error).message, 'error', doc); } } return; }
    if (choice !== 'ok') return;
    try { await ctx.conn.request('journal-review-save', { tradeId: trip.id, tags: parseTags(tagsIn.value), note: note.value }); await reload(); } catch (e) { toast('Review not saved: ' + (e as Error).message, 'error', doc); }
  }
  async function viewShot(id: string, name: string) {
    try { const r: any = await ctx.conn.request('journal-screenshot-get', { id }, 60000); await dialog(name, h('img', { src: r.screenshot.dataUrl, doc, style: { maxWidth: '85vw', maxHeight: '75vh' } }), [{ id: 'close', label: 'Close' }], doc); }
    catch (e) { toast((e as Error).message, 'error', doc); }
  }
  async function openReplay(trip: RoundTrip) {
    try {
      const catalog: any[] = ((await ctx.conn.request('replay-catalog')) as any).catalog || [];
      const link = replayLink(trip, catalog);
      if (!link) { toast('No Rithmic or Schwab recording of ' + trip.symbol + ' on ' + new Date(trip.entryTime).toISOString().slice(0, 10) + ' (UTC).', 'warn', doc); return; }
      const r: any = await ctx.conn.request('replay-open', { source: link.source, keys: [link.key], fromUs: link.fromUs, toUs: link.toUs, speed: 1 }, 600000);
      ctx.setLinked('green', r.ids[0]);
      toast('Replay of ' + link.key + ' opened at 2 minutes before entry (green link group); control it in the Replay panel.' + (link.missingDays.length ? ' Not recorded: ' + link.missingDays.join(', ') + '.' : ''), link.missingDays.length ? 'warn' : 'info', doc);
    } catch (e) { toast('Replay failed: ' + (e as Error).message, 'error', doc); }
  }

  // ---- imports, privacy and deletion ---------------------------------------------------------------------------------
  function renderImports() {
    importsBox.replaceChildren(h('summary', { doc }, 'Imports (' + imports.length + ') — original files and how they were read'),
      h('table', { class: 'grid', doc }, h('tr', { doc }, ...['File', 'Imported', 'Platform', 'Times read in', 'Rows', 'Added', 'Duplicates', 'Corrections', 'Problems', 'Original file', ''].map(x => h('th', { doc }, x))),
        ...imports.slice().reverse().map(i => h('tr', { doc }, h('td', { doc }, i.file + (i.replacedAt ? ' (replaced)' : '')), h('td', { doc }, new Date(i.importedAt).toLocaleString()), h('td', { doc }, i.preset || '—'), h('td', { doc }, i.zone || '—'),
          h('td', { doc }, String(i.dataRows ?? i.rows ?? '')), h('td', { doc }, String(i.added ?? '')), h('td', { doc }, String(i.duplicates ?? '')), h('td', { doc }, String(i.corrected ?? '')), h('td', { doc }, String(i.issues ?? '—')),
          h('td', { doc, title: i.sha256 ? 'SHA-256 ' + i.sha256 : '' }, i.sha256 ? (i.archived ? 'kept · ' : 'not kept (too large) · ') + i.sha256.slice(0, 12) : '—'),
          h('td', { doc }, i.id ? h('button', { class: 'btn small outline', doc, onclick: () => void deleteImport(i) }, 'Delete…') : '')))));
    importsBox.open = state.importsOpen ?? false; importsBox.ontoggle = () => { state.importsOpen = importsBox.open; };
  }
  async function confirmDelete(what: string) {
    const input = h('input', { type: 'text', doc, placeholder: 'DELETE' }) as HTMLInputElement;
    const ok = await dialog('Delete', h('div', { class: 'form', doc }, h('p', { doc }, 'Delete ' + what + '? This cannot be undone (export first to keep a copy).'), h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Type DELETE'), input)),
      [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Delete', kind: 'warn' }], doc);
    if (ok !== 'ok') return false;
    if (input.value !== 'DELETE') { toast('Not deleted: type DELETE to confirm', 'warn', doc); return false; }
    return true;
  }
  async function deleteImport(i: any) {
    if (!await confirmDelete('the ' + (i.added + (i.corrected || 0)) + ' fill(s) added by ' + i.file + ' (and its kept original file)')) return;
    try { const r: any = await ctx.conn.request('journal-delete', { scope: 'import', id: i.id, confirm: 'DELETE' }); await reload(); toast(r.fills + ' fill(s) deleted', 'info', doc); } catch (e) { toast((e as Error).message, 'error', doc); }
  }
  async function privacy() {
    const choice = await dialog('Journal privacy and retention', h('div', { class: 'form', doc, style: { maxWidth: '560px' } },
      h('p', { doc }, privacyText || 'Kept only on this PC; nothing is uploaded.'),
      h('p', { class: 'dim', doc }, 'Stored in the desk\'s runtime/desk folder: journal.json (fills, original rows, imports, reviews, settings, analysis records), journal-imports/ (original files, by SHA-256) and journal-media/ (screenshots). Nothing expires automatically.'),
      h('p', { class: 'dim', doc }, 'Delete one import from the Imports list, one trade\'s review from its Review window, or everything here.')),
      [{ id: 'all', label: 'Delete everything…', kind: 'warn' }, { id: 'export', label: 'Export everything (JSON)', kind: 'outline' }, { id: 'close', label: 'Close', kind: 'primary' }], doc);
    if (choice === 'export') return exportAll();
    if (choice !== 'all' || !await confirmDelete('the whole journal: every fill, import, original file, review, screenshot, setting and analysis record')) return;
    try { await ctx.conn.request('journal-delete', { scope: 'all', confirm: 'DELETE' }); await reload(); toast('Journal deleted', 'info', doc); } catch (e) { toast((e as Error).message, 'error', doc); }
  }
  async function exportAll() {
    try { const saved: any = await ctx.conn.request('journal-get'); download('tradedesk-journal-' + today() + '.json', JSON.stringify(exportBundle(saved, { method: settings.method, trips: view.trips, days: view.days, exposure: view.exposure }), null, 1), 'application/json'); }
    catch (e) { toast('Export failed: ' + (e as Error).message, 'error', doc); }
  }
  function download(name: string, text: string, type: string) {
    const win = doc.defaultView || window, url = win.URL.createObjectURL(new win.Blob([text], { type }));
    const a = h('a', { href: url, download: name, style: { display: 'none' }, doc }); doc.body.append(a); a.click(); a.remove(); setTimeout(() => win.URL.revokeObjectURL(url), 5000);
  }

  // ---- step 9b: hypothetical scenarios, what-ifs and backtest books (docs/JOURNAL.md#hypothetical) ------------------
  const HYPO = 'Hypothetical — not a real trade, fill or result';
  const nn = (...xs: (Node | null)[]) => xs.filter((x): x is Node => x != null);
  const num = (el: HTMLInputElement) => el.value.trim() === '' ? null : Number(el.value);
  const field = (label: string, value: unknown, cls: string, title = '') => { const i = h('input', { type: 'number', step: 'any', value: value == null ? '' : String(value), class: cls, title, doc, style: { width: '120px' } }) as HTMLInputElement; return [h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, label), i), i] as const; };
  const fmt = (v: number | null, cur: string | null) => v == null ? '—' : amount(v, cur);
  /** One scenario's figures as text lines (docs/JOURNAL.md#scenario). */
  function scenarioLines(i: { entry: number | null; stop: number | null; target: number | null; qty: number | null; feePerSide: number | null; pointValue: number | null; currency: string | null; tickSize: number | null }) {
    const r = scenario({ entry: i.entry as number, stop: i.stop as number, target: i.target as number, qty: i.qty ?? 1, feePerSide: i.feePerSide, pointValue: i.pointValue, tickSize: i.tickSize });
    if ('error' in r) return { error: r.error, lines: [] as string[] };
    const t = (x: number | null) => x == null ? '' : ' (' + Number(x.toFixed(4)) + ' ticks)';
    return { error: null, r, lines: [(r.side === 'long' ? 'Long' : 'Short') + ' · R:R ' + r.ratio.toFixed(2) + (r.netRatio != null ? ' · net R:R ' + r.netRatio.toFixed(2) : ''),
      'Risk ' + r.risk + t(r.riskTicks) + ' per unit · ' + fmt(r.riskValue, i.currency), 'Reward ' + r.reward + t(r.rewardTicks) + ' per unit · ' + fmt(r.rewardValue, i.currency),
      r.riskValue == null ? 'Multiplier unknown: points and ticks only (set it under Instruments)' : r.neverBreaksEven ? 'Never breaks even: commissions exceed the reward' : 'Break-even win rate ' + (r.breakEven! * 100).toFixed(1) + '%',
      r.basis === 'before commissions' ? 'Before commissions (no fee entered)' : 'After commissions: ' + fmt(r.fees, i.currency) + ' for the round trip'] };
  }
  async function scenarioFromDrawing() {
    const text = clipboardText(), found = drawingScenarios(text ? parseAnnotations(text) : null);
    for (const p of found.problems) toast('Scenario: ' + p, 'warn', doc);
    if (!found.list.length) return;
    let pick = found.list[0];
    if (found.list.length > 1) {
      const s = h('select', { doc }, ...found.list.map((d, k) => h('option', { value: String(k), doc }, d.label))) as HTMLSelectElement;
      if (await dialog('Which reward/risk drawing?', h('div', { class: 'form', doc }, s), [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Use', kind: 'primary' }], doc) !== 'ok') return;
      pick = found.list[Number(s.value)];
    }
    const ins = instrumentFor({ symbol: pick.symbol }, settings.instruments);
    await scenarioDialog({ source: 'drawing', symbol: pick.symbol, entry: pick.entry, stop: pick.stop, target: pick.target, tickSize: pick.tickSize, pointValue: ins.pointValue, currency: ins.currency });
  }
  /** Scenario editor: every edit recomputes (what-if); Save keeps the inputs in the journal's hypothetical list. */
  async function scenarioDialog(base: any) {
    const ins = base.symbol ? instrumentFor({ symbol: base.symbol }, settings.instruments) : { pointValue: null, currency: null };
    const symbolIn = h('input', { type: 'text', value: base.symbol || '', doc, class: 'sc-symbol', style: { width: '120px' } }) as HTMLInputElement;
    const nameIn = h('input', { type: 'text', value: base.name || '', placeholder: 'optional', doc, style: { width: '220px' } }) as HTMLInputElement;
    const [rE, e] = field('Entry', base.entry, 'sc-entry'), [rS, st] = field('Stop', base.stop, 'sc-stop'), [rT, tg] = field('Target', base.target, 'sc-target'), [rQ, q] = field('Quantity', base.qty ?? 1, 'sc-qty');
    const [rF, fee] = field('Fee per contract per side', base.feePerSide, 'sc-fee', 'Blank: figures before commissions'), [rM, mult] = field('Multiplier (per point)', base.pointValue ?? ins.pointValue, 'sc-mult'), [rK, tick] = field('Tick size', base.tickSize, 'sc-tick');
    const curIn = h('input', { type: 'text', value: base.currency ?? ins.currency ?? '', doc, class: 'sc-cur', style: { width: '60px' } }) as HTMLInputElement;
    const out = h('div', { class: 'sc-result', doc });
    const read = () => ({ entry: num(e), stop: num(st), target: num(tg), qty: num(q), feePerSide: num(fee), pointValue: num(mult), currency: curIn.value.trim().toUpperCase() || null, tickSize: num(tick) });
    const run = () => { const x = scenarioLines(read()); out.replaceChildren(h('p', { class: 'analysis-badge', doc }, HYPO), ...(x.error ? [h('p', { class: 'warn sc-error', doc }, x.error)] : x.lines.map(l => h('div', { doc }, l)))); };
    for (const i of [e, st, tg, q, fee, mult, tick, curIn]) i.addEventListener('input', run);
    run();
    const body = h('div', { class: 'form journal-scenario', doc, style: { minWidth: '420px' } }, h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Symbol'), symbolIn),
      h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Name'), nameIn), rE, rS, rT, rQ, rF, rM, h('label', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, 'Currency'), curIn), rK, out);
    for (;;) {
      if (await dialog('Reward/risk scenario (hypothetical)', body, [{ id: 'close', label: 'Close', kind: 'outline' }, { id: 'save', label: 'Save scenario', kind: 'primary' }], doc) !== 'save') return;
      try { await ctx.conn.request('journal-analysis-save', { scenario: { ...read(), name: nameIn.value, symbol: symbolIn.value, source: base.source || 'manual', tradeId: base.tradeId || null } }); await reload(); toast('Scenario saved (hypothetical)', 'info', doc); return; }
      catch (err) { toast((err as Error).message, 'error', doc); }
    }
  }
  /** The price path of a trade from an open Rithmic/Schwab market or a replay of its symbol (never simulated). */
  function tapePath(trip: RoundTrip): PricePath | null {
    for (const [id, s] of ctx.stores.stores) {
      if (!id.includes('|') || id.split('|')[1].split(':')[1] !== trip.symbol) continue;
      if (id.startsWith('replay-') ? !realSource(ctx.replayOf(id)?.source) : !realSource(id.split('|')[0])) continue; // a replay of a simulated recording is never a real trade's path
      const inst = (s as any).inst; if (!inst) continue;
      const p = pathFromTape((s as any).tape, (tick: number) => toPrice(inst, tick), trip.entryTime, trip.exitTime, 'prints of ' + id);
      if (p) return p;
    }
    return null;
  }
  async function whatIfDialog(trip: RoundTrip) {
    const [rQ, q] = field('Quantity', trip.traded ?? trip.qty, 'wi-qty'), [rS, st] = field('Stop', null, 'wi-stop'), [rT, tg] = field('Target', null, 'wi-target');
    const [rL, lo] = field('Lowest price while open', null, 'wi-low', 'Only used when no market or replay of this symbol covers the trade'), [rH, hi] = field('Highest price while open', null, 'wi-high');
    const out = h('div', { class: 'wi-result', doc }), tp = tapePath(trip);
    const run = () => {
      const range: PricePath | null = num(lo) != null && num(hi) != null ? { kind: 'range', low: num(lo)!, high: num(hi)!, source: 'entered lowest/highest' } : null;
      const w = whatIfTrade(trip, { qty: num(q), stop: num(st), target: num(tg) }, tp ?? range), cur = trip.currency;
      if ('error' in w) { out.replaceChildren(h('p', { class: 'analysis-badge', doc }, HYPO), h('p', { class: 'warn wi-error', doc }, w.error)); return; }
      const realText = w.real == null ? trip.points.toFixed(2) + ' points (multiplier unknown)' : amount(w.real, cur) + (w.realBasis === 'gross' ? ' before commissions' : '');
      const hypText = w.outcome === 'range' ? fmt(w.range![0], cur) + ' to ' + fmt(w.range![1], cur) + ' (order unknown)' : w.outcome === 'unknown' ? 'unknown' : w.result == null ? (w.points == null ? '—' : w.points.toFixed(2) + ' points') : amount(w.result, cur) + (w.basis === 'gross' ? ' before commissions' : '');
      out.replaceChildren(...nn(h('p', { class: 'analysis-badge', doc }, HYPO),
        h('div', { doc }, 'Real trade (unchanged): ' + realText), h('div', { class: 'wi-hyp', doc }, 'Hypothetical: ' + hypText + ' · ' + w.qty + ' at ' + Number(w.entry.toFixed(6)) + (w.exitPrice != null ? ' → ' + Number(w.exitPrice.toFixed(6)) : '') + ' · ' + w.outcome),
        w.r != null ? h('div', { doc }, 'R multiple ' + w.r.toFixed(2) + ' (risk ' + fmt(w.riskValue, cur) + ')') : null, h('div', { class: 'dim', doc }, w.note || ''),
        h('div', { class: 'dim', doc }, 'Price path: ' + (w.pathSource || (tp ? '' : 'none — no open market or replay of ' + trip.symbol + ' covers this trade')))));
    };
    for (const i of [q, st, tg, lo, hi]) i.addEventListener('input', run);
    run();
    const body = h('div', { class: 'form journal-whatif-dialog', doc, style: { minWidth: '460px' } }, h('p', { doc }, (trip.direction > 0 ? 'Long ' : 'Short ') + trip.symbol + ' · average entry ' + Number(trip.entry.toFixed(6)) + ' · average exit ' + Number(trip.exit.toFixed(6)) + ' · ' + (trip.traded ?? trip.qty) + ' traded per side'),
      rQ, rS, rT, tp ? h('p', { class: 'dim', doc }, 'Using ' + tp.source) : h('div', { doc }, rL, rH), out);
    const choice = await dialog('What-if (hypothetical)', body, [{ id: 'close', label: 'Close', kind: 'outline' }, { id: 'scenario', label: 'Save as scenario…', kind: 'outline' }], doc);
    if (choice === 'scenario') await scenarioDialog({ source: 'trade', tradeId: trip.id, symbol: trip.symbol, entry: Number(trip.entry.toFixed(10)), stop: num(st), target: num(tg), qty: num(q), pointValue: trip.pointValue ?? null, currency: trip.currency });
  }
  btInput.addEventListener('change', async () => {
    const f = btInput.files?.[0]; btInput.value = ''; if (!f) return;
    let text: string; try { text = await f.text(); } catch (e) { toast('Could not read ' + f.name + ': ' + (e as Error).message, 'error', doc); return; }
    await importBacktestText(f.name, text);
  });
  /** Preview, then import a Pattern Builder report as a hypothetical book (the server checks it again and refuses duplicates). */
  async function importBacktestText(name: string, text: string) {
    const r = readBacktestExport(text);
    if ('error' in r) { toast('Backtest import refused: ' + r.error, 'error', doc); return; }
    const b = r.book, sum = bookSummary(b as any), cur = b.instrument.currency;
    const body = h('div', { class: 'form bt-import-preview', doc, style: { maxWidth: '640px' } }, h('p', { class: 'analysis-badge', doc }, b.label),
      h('p', { doc }, b.rule.name + (b.rule.revision ? ' (rev ' + b.rule.revision + ')' : '') + ' · ' + b.symbol + ' · ' + b.bars + ' · ' + (b.direction > 0 ? 'long' : 'short') + ' · report version ' + b.formatVersion + (b.formatVersion === 0 ? ' (before simulated costs: no-cost results only)' : '')),
      h('p', { doc }, sum.hits + ' hits imported' + (r.problems.length ? ', ' + r.problems.length + ' with problems (not imported)' : '') + ' · no-cost ' + fmt(sum.noCostValue, cur) + ' per contract' +
        (b.costedInFile ? ' · costed: ' + sum.filled + ' filled, ' + sum.partial + ' partial, ' + sum.unfilled + ' not filled, ' + sum.unknown + ' unknown, ' + fmt(sum.costedValue, cur) : ' · costed results not in file') + (cur ? '' : ' · currency unknown: amounts withheld')),
      ...r.problems.slice(0, 50).map(p => h('div', { class: 'warn', doc }, 'hit ' + (p.index + 1) + ': ' + p.reason)),
      h('p', { class: 'dim', doc }, 'Kept apart from your fills: never in round trips, P&L, day results or exposure.'));
    if (await dialog('Import backtest report ' + name, body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Import as hypothetical', kind: 'primary' }], doc) !== 'ok') return;
    try { await ctx.conn.request('journal-analysis-save', { backtest: { text, file: name } }, 120000); await reload(); toast(name + ': imported as a hypothetical book (' + sum.hits + ' hits)', 'info', doc); }
    catch (e) { toast((e as Error).message, 'error', doc); }
  }
  function renderHypothetical(trips: RoundTrip[]) {
    if (!scenarios.length && !backtests.length) { hypoBox.replaceChildren(); return; }
    const group = state.hypoGroup || 'rule', cmp = compareHypothetical(trips, reviews, backtests, dayOf);
    const rows: CompareRow[] = group === 'day' ? cmp.byDay : group === 'symbol' ? cmp.bySymbol : cmp.byRule;
    const groupSel = h('select', { doc, class: 'hypo-group' }, h('option', { value: 'rule', doc }, 'by rule'), h('option', { value: 'day', doc }, 'by day'), h('option', { value: 'symbol', doc }, 'by instrument')) as HTMLSelectElement;
    groupSel.value = group; groupSel.addEventListener('change', () => { state.hypoGroup = groupSel.value; refresh(); });
    const del = (scope: string, id: string, what: string) => async () => { if (!await confirmDelete(what)) return; try { await ctx.conn.request('journal-delete', { scope, id, confirm: 'DELETE' }); await reload(); } catch (e) { toast((e as Error).message, 'error', doc); } };
    const cell = (v: unknown) => h('td', { doc }, v == null ? '—' : String(v));
    hypoBox.replaceChildren(...nn(h('summary', { doc }, 'Hypothetical — ' + scenarios.length + ' scenario(s), ' + backtests.length + ' backtest book(s); not real, never in the results above'),
      h('p', { class: 'analysis-badge', doc }, HYPO),
      scenarios.length ? h('table', { class: 'grid hypo-scenarios', doc }, h('tr', { doc }, ...['Scenario', 'Symbol', 'Entry / stop / target', 'Qty', 'Figures', ''].map(x => h('th', { doc }, x))),
        ...scenarios.slice().reverse().map(sc => { const x = scenarioLines(sc); return h('tr', { doc, 'data-scenario': sc.id }, cell(sc.name + ' (' + sc.source + ')'), cell(sc.symbol), cell(sc.entry + ' / ' + sc.stop + ' / ' + sc.target), cell(sc.qty),
          h('td', { doc }, x.error || x.lines.join(' · ')), h('td', { doc }, h('button', { class: 'btn small outline', doc, onclick: () => void scenarioDialog(sc) }, 'Open'), ' ', h('button', { class: 'btn small outline', doc, onclick: del('scenario', sc.id, 'the scenario ' + sc.name) }, 'Delete…'))); })) : null,
      backtests.length ? h('table', { class: 'grid hypo-books', doc }, h('tr', { doc }, ...['Backtest book', 'Symbol', 'Version', 'Hits', 'No-cost / contract', 'Costed', 'Imported', ''].map(x => h('th', { doc }, x))),
        ...backtests.slice().reverse().map(b => { const s2 = bookSummary(b), cur = b.instrument.currency; return h('tr', { doc, 'data-book': b.id }, cell(b.rule.name + ' · ' + b.bars), cell(b.symbol), cell(b.formatVersion), cell(s2.hits + (b.problems?.length ? ' (+' + b.problems.length + ' problems)' : '')), cell(fmt(s2.noCostValue, cur)),
          cell(b.costedInFile ? s2.filled + ' filled, ' + s2.partial + ' partial, ' + s2.unfilled + ' not filled, ' + s2.unknown + ' unknown · ' + fmt(s2.costedValue, cur) : 'not in file'), cell(new Date(b.importedAt).toLocaleString() + ' · ' + b.file),
          h('td', { doc }, h('button', { class: 'btn small outline', doc, onclick: del('backtest', b.id, 'the backtest book ' + b.rule.name + ' (' + b.file + ')') }, 'Delete…'))); })) : null,
      backtests.length ? h('div', { class: 'panel-toolbar', doc }, h('b', { doc }, 'Hypothetical vs real '), groupSel, h('button', { class: 'btn small outline', doc, onclick: () => download('tradedesk-hypothetical-vs-real-' + today() + '.csv', comparisonCsv(cmp), 'text/csv') }, 'Export CSV'),
        h('span', { class: 'dim', doc }, 'Real trades join a rule by a tag equal to its name or rule:<name>' + (cmp.overlapping ? ' · ' + cmp.overlapping + ' overlapping hit(s) of older imports not counted' : '') + (cmp.realWithheld ? ' · ' + cmp.realWithheld + ' real trade(s) withheld: multiplier unknown' : ''))) : null,
      backtests.length ? h('table', { class: 'grid hypo-compare', doc }, h('tr', { doc }, ...[group === 'day' ? 'Day' : group === 'symbol' ? 'Instrument' : 'Rule', 'Currency', 'Real trades', 'Real', 'Hyp. costed trades', 'Hyp. costed', 'Not filled / unknown', 'Hyp. no-cost hits', 'Hyp. no-cost / contract', 'Real − costed'].map(x => h('th', { doc }, x))),
        ...rows.map(r => h('tr', { doc }, cell(r.key), cell(r.currency ?? 'unknown'), cell(r.realTrades), cell(r.realValue == null ? null : amount(r.realValue, null) + (r.realBasis === 'gross' ? '*' : '')), cell(r.costedTrades), cell(r.costedValue == null ? null : amount(r.costedValue, null)),
          cell(r.notFilled + ' / ' + r.unknown + (r.withheld ? ' · ' + r.withheld + ' withheld' : '')), cell(r.noCostHits), cell(r.noCostValue == null ? null : amount(r.noCostValue, null)), cell(r.difference == null ? null : amount(r.difference, null))))) : null));
    hypoBox.open = state.hypoOpen ?? true; hypoBox.ontoggle = () => { state.hypoOpen = hypoBox.open; };
  }

  function renderAnalysis() {
    if (!analysis.length) { analysisBox.replaceChildren(); return; }
    analysisBox.replaceChildren(h('div', { class: 'pb-section-head', doc }, 'Analysis records — pattern results, no fills, not in P&L'),
      ...analysis.slice().reverse().map(a => {
        const all = a.results?.all, oos = a.results?.outOfSample, onChart = Boolean(state.analysisOnChart?.[a.id]), costed = analysisCosted(a);
        const toggle = h('input', { type: 'checkbox', doc, checked: onChart, title: 'Show the hits on charts of this market' }) as HTMLInputElement;
        toggle.addEventListener('change', () => { state.analysisOnChart = { ...(state.analysisOnChart || {}), [a.id]: toggle.checked }; publishAnalysis(); });
        return h('div', { class: 'journal-analysis-row', 'data-id': a.id, doc }, h('span', { class: 'analysis-badge', doc }, a.label || 'analysis — no fills'),
          h('b', { doc }, a.rule?.name + (a.rule?.revision ? ' (rev ' + a.rule.revision + ')' : '')), h('span', { doc }, a.symbol + ' · ' + a.bars + ' · ' + (a.direction > 0 ? 'long' : 'short') + ' · exit after ' + a.horizon),
          h('span', { class: 'dim', doc }, all ? all.hits + ' hits, avg ' + all.avgTicks.toFixed(2) + ' ticks, total ' + all.totalTicks + ' ticks' : ''),
          oos ? h('span', { class: 'dim', doc }, 'out-of-sample: ' + oos.hits + ' hits, avg ' + oos.avgTicks.toFixed(2)) : null,
          // Hub2 (F15.05): the costed part beside the no-cost one, labelled hypothetical (docs/JOURNAL.md#analysis-costed).
          costed ? h('div', { class: 'analysis-costed', doc }, h('span', { class: 'analysis-badge', doc }, 'hypothetical'), h('div', { class: 'dim', doc }, costed.settings), h('div', { doc }, 'Costed: ' + costed.summary),
            costed.outOfSample ? h('div', { class: 'dim', doc }, costed.outOfSample) : null,
            costed.hits.length ? h('details', { class: 'analysis-costed-hits', doc }, h('summary', { doc }, 'Costed hits (' + costed.hits.length + ')'), ...costed.hits.slice(0, 500).map(l => h('div', { doc }, l))) : null) : null,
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
  /** Executions (active fills only) as chart markers on every market with the same symbol. */
  function publish() {
    const markets = (ctx.stores.status?.markets || []).map((m: any) => m.id as string), fills = active();
    for (const id of markets) {
      const [ex, sym] = id.split('|')[1].split(':'), inst = ctx.stores.stores.get(id)?.inst || makeInstrument(ex, sym);
      const list = show.checked ? fills.filter(e => e.symbol === sym).map(e => ({ time: e.time * 1000, tick: toTick(inst as any, e.price), side: e.side, label: (e.side > 0 ? 'B' : 'S') + e.qty })) : [];
      ctx.setMarkers(id, 'journal', list);
    }
  }
  let marketKey = '';
  const offStatus = ctx.stores.onStatus(st => { const k = (st?.markets || []).map((m: any) => m.id).join(','); if (k !== marketKey) { marketKey = k; if (executions.length && show.checked) publishSoon(); } });
  let timer = 0; const publishSoon = () => { clearTimeout(timer); timer = window.setTimeout(publish, 500); };
  void ctx.conn.request('journal-get').then((r: any) => { apply(r); refresh(); }).catch((e: Error) => { loadError = e.message; refresh(); });
  // Keyboard shortcuts (F19.04, src/desk/shortcuts.ts; ? lists them).
  const toggle = (el: HTMLInputElement | HTMLSelectElement, next: () => void) => { next(); el.dispatchEvent(new Event('change')); };
  const unshortcut = attachShortcuts('journal', root, { import: () => fileInput.click(), export: () => exportAll(), executions: () => toggle(show, () => { show.checked = !show.checked; }),
    method: () => toggle(methodSel, () => { methodSel.value = methodSel.value === 'fifo' ? 'average' : 'fifo'; }), settings: () => void editSettings() }, doc);
  return { element: root, kind: 'journal', state: () => ({ ...state, show: show.checked, symbol: symbolSel.value, currency, tag: tagSel.value }), dispose: () => { unshortcut(); offStatus(); clearTimeout(timer); for (const m of ctx.stores.status?.markets || []) ctx.setMarkers(m.id, 'journal', []); } };
}

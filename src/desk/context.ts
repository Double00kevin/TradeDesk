// Shared desk context handed to every panel: server connection, market stores, link
// groups (symbol linking between panels) and helpers for choosing instruments.

import { Connection } from './net';
import { Stores } from './store';
import { h, dialog, toast } from './ui';
import { PRODUCTS, parseFutureSymbol } from '../core/instrument.mjs';
import { SERIES, KNOWN_EXCHANGES, listContracts, annotateResults, decideTyped } from '../core/reference.mjs';
import { quoteOnlyRow, showInstrumentInfo } from './instrument-info';

export const LINK_COLORS: Record<string, string> = { none: 'transparent', red: '#ff4d4d', green: '#2ecc40', blue: '#3d8bff', yellow: '#ffd200', purple: '#b061ff', orange: '#ff8c1a' };

// ---- Select-instrument dialog wording (Monday November 2, 2026 items 2, 8, 9; pure, tested) ---------------------------------
const SOURCE_NAMES: Record<string, string> = { rithmic: 'Rithmic', sim: 'the simulator' };
/**
 * What the dialog says when the search request fails. A source that answers `unsupported-on-<source>` (an adapter that
 * looks up exact tickers only) is explained in plain words — name search is not available there, the exact ticker row (when
 * shown) can still be selected. Any other failure keeps its message.
 */
export function searchUnavailableText(message: string, source: string, exactShown: boolean): string {
  const m = /^unsupported-on-([\w-]+)$/.exec(String(message || '').trim());
  if (!m) return 'Search unavailable: ' + message;
  const name = SOURCE_NAMES[m[1]] || SOURCE_NAMES[source] || m[1];
  return 'Name search is not available on ' + name + ': it looks up exact tickers only.' + (exactShown ? ' The exact ticker shown above can be selected.' : ' Type the exact ticker (for example SPY).');
}
/** Whether the CME product buttons (ES, MES, NQ … BTC, MBT) apply: not on US equities, nor on the stock sources (item 8). */
export function quickProductsShown(source: string, exchange: string): boolean {
  return exchange !== 'US' && exchange !== 'FX';
}
/** The one-line note shown instead of the product buttons on US equities (item 8). */
export const US_EQUITIES_NOTE = 'US stocks and ETFs: type the exact ticker (for example SPY or SPCX). The futures product buttons apply to the CME exchanges.';
/** The one-line warning that the choice changes every panel in the caller's link group (item 9); null when the panel is not linked. */
export function linkedNoteText(group: string | null | undefined): string | null {
  if (!group || group === 'none') return null;
  return 'Selecting changes every linked panel (link group ' + group + '): the other charts, the DOM, heatmap and gamma panels in that group switch to the same instrument.';
}

/** A labelled point on a chart: time µs, price tick, side 1 up-arrow / -1 down-arrow / 0 dot. */
export type ChartMarker = { time: number; tick: number; side: number; label: string; color?: string };

export class DeskContext {
  links = new Map<string, Set<(id: string) => void>>();
  lastByGroup = new Map<string, string>();
  /** Chart markers published by analysis panels (backtest hits, journal executions), per market id. */
  markers = new Map<string, Map<string, ChartMarker[]>>();
  markerListeners = new Set<() => void>();
  /**
   * Linked crosshair: charts in the same link group share the cursor time (µs; null = none) and its instrument and price,
   * which only a chart of the same instrument shows (docs/CHART.md#inspection).
   */
  crosshairs = new Map<string, Set<(time: number | null, at?: { key: string; tick: number | null }) => void>>();
  joinCrosshair(group: string, fn: (time: number | null, at?: { key: string; tick: number | null }) => void) {
    if (group === 'none') return () => {};
    let set = this.crosshairs.get(group); if (!set) this.crosshairs.set(group, set = new Set()); set.add(fn);
    return () => { set!.delete(fn); };
  }
  setCrosshair(group: string, time: number | null, from?: (time: number | null, at?: any) => void, at?: { key: string; tick: number | null }) {
    if (group === 'none') return;
    for (const fn of this.crosshairs.get(group) || []) if (fn !== from) fn(time, at);
  }
  /** Detached inspection (Inspector panel): the bar under the pointer of a chart in the group (docs/CHART.md#inspection). */
  inspectors = new Map<string, Set<(info: any) => void>>(); lastInspection = new Map<string, any>();
  joinInspect(group: string, fn: (info: any) => void) {
    let set = this.inspectors.get(group); if (!set) this.inspectors.set(group, set = new Set()); set.add(fn);
    // Nothing inspected in the group yet (e.g. an Inspector opened from the panel menu while the group's chart is in a
    // background tab): it starts on a chart's newest bar (F07.04) — asked of the group's charts, the first that has bars.
    if (!this.lastInspection.has(group)) for (const p of this.inspectProviders.get(group) || []) { let info = null; try { info = p(); } catch { /* chart closing */ } if (info) { this.lastInspection.set(group, info); break; } }
    if (this.lastInspection.has(group)) fn(this.lastInspection.get(group));
    return () => { set!.delete(fn); };
  }
  /** Charts able to give their newest bar's inspection, per inspection channel (a link group or 'chart:<id>'). */
  inspectProviders = new Map<string, Set<() => any>>();
  provideInspect(group: string, fn: () => any) {
    let set = this.inspectProviders.get(group); if (!set) this.inspectProviders.set(group, set = new Set()); set.add(fn);
    return () => { set!.delete(fn); };
  }
  setInspect(group: string, info: any) { if (info) this.lastInspection.set(group, info); for (const fn of this.inspectors.get(group) || []) fn(info); }
  /**
   * Chain selection and carry a gamma panel shows for a market (docs/CHART.md#options-on-chart): the chart's hedging column
   * and E28 overlay follow them. The most recently set panel wins; its entry is removed when it closes or shows another market.
   */
  gammaChoices = new Map<string, { owner: string; sel: any; r: number; q: number }>();
  setGammaChoice(market: string | null, owner: string, choice: { sel: any; r: number; q: number } | null) {
    for (const [m, c] of this.gammaChoices) if (c.owner === owner && (m !== market || !choice)) this.gammaChoices.delete(m);
    if (market && choice) this.gammaChoices.set(market, { owner, ...choice });
  }
  gammaChoice(market: string | null) { const c = market ? this.gammaChoices.get(market) : null; return c ? { sel: c.sel, r: c.r, q: c.q } : null; }
  constructor(public conn: Connection, public stores: Stores) {}
  /** Opens a panel next to the active one (set by the workspace). */
  openPanel?: (kind: string, state: any) => void;
  /** The replay a market id belongs to (from the 1 Hz status), or null for live/simulated markets. */
  replayOf(marketId: string | null) { if (!marketId || !marketId.startsWith('replay-')) return null; const g = marketId.split('|')[0]; return (this.stores.status?.replays || []).find((r: any) => r.group === g) || null; }
  setMarkers(market: string, owner: string, list: ChartMarker[]) {
    let m = this.markers.get(market); if (!m) this.markers.set(market, m = new Map());
    if (list.length) m.set(owner, list); else m.delete(owner);
    for (const fn of this.markerListeners) fn();
  }
  markersFor(market: string | null) { if (!market) return []; return [...(this.markers.get(market)?.values() || [])].flat(); }
  onMarkers(fn: () => void) { this.markerListeners.add(fn); return () => { this.markerListeners.delete(fn); }; }
  /** Subscribe a panel to a link group; returns unsubscribe. */
  joinLink(group: string, fn: (id: string) => void) {
    if (group === 'none') return () => {};
    let set = this.links.get(group); if (!set) this.links.set(group, set = new Set()); set.add(fn);
    return () => { set!.delete(fn); };
  }
  /** Broadcast a market change to every panel in the group. */
  setLinked(group: string, id: string, from?: (id: string) => void) {
    if (group === 'none') return; this.lastByGroup.set(group, id);
    for (const fn of this.links.get(group) || []) if (fn !== from) fn(id);
  }
  /** Preferred live source: Rithmic when connected (or connecting), otherwise the simulator. */
  defaultSource() { const r = this.stores.status?.sources?.rithmic; return r && ['connected', 'connecting', 'reconnecting', 'degraded'].includes(r.state) ? 'rithmic' : 'sim'; }

  /**
   * Instrument picker (F17.01): quick product buttons resolve to the active contract; "Contracts" browses a product's
   * months with their last trading days; search shows asset, venue and contract on every row before selecting. A typed
   * text is selected only when it names one exact contract (or a US ticker): a product code, an ambiguous year, a symbol
   * on several venues or an unknown symbol is never silently resolved (docs/REFERENCE.md#search). `opts.linked` names the
   * caller's link group when its choice changes every panel of that group (the dialog says so; item 9).
   */
  async pickInstrument(doc: Document = document, current?: string, opts: { linked?: string | null } = {}): Promise<string | null> {
    const source = h('select', { doc }, h('option', { value: 'rithmic', doc }, 'Live (Rithmic via R|Trader Pro)'), h('option', { value: 'schwab', doc }, 'Schwab (stocks, ETFs, futures, currency pairs)'), h('option', { value: 'sim', doc }, 'Simulated (offline)'),
      // Sources added through an asset adapter (docs/ADAPTERS.md#register), by their declared label.
      ...Object.entries<any>(this.stores.status?.sources || {}).filter(([, s]) => s?.adapter?.label).map(([id, s]) => h('option', { value: id, doc }, String(s.adapter.label))));
    const currentSource = current?.split('|')[0];
    source.value = currentSource === 'sim' || (currentSource && this.stores.status?.sources?.[currentSource]?.adapter) ? currentSource! : this.defaultSource();
    // Only Schwab has currency pairs: on another source a pair would be a market nothing can feed.
    const fxOption: any = h('option', { value: 'FX', doc }, 'Currency pairs');
    const exchange = h('select', { doc }, ...KNOWN_EXCHANGES.filter(e => e !== 'FX').map(e => h('option', { value: e, doc }, e === 'US' ? 'US equities' : e)), fxOption);
    const showFx = () => { fxOption.hidden = fxOption.disabled = source.value !== 'schwab'; };
    showFx(); source.addEventListener('change', showFx);
    source.addEventListener('change', () => { if (source.value === 'schwab') exchange.value = 'US'; else if (exchange.value === 'US' || exchange.value === 'FX') exchange.value = 'CME'; showQuick(); });
    const query = h('input', { type: 'search', placeholder: 'Exact contract, product code or description (e.g. ESZ6, NQ, crude)', doc });
    const results = h('div', { class: 'pick-results', doc });
    let chosen: string | null = null, lastRows: any[] = [];
    const choose = (id: string) => { chosen = id; (doc.querySelector('.modal-shade .btn.primary') as HTMLButtonElement | null)?.click(); };
    const info = (row: any) => h('button', { class: 'icon-button pick-info', title: 'Details: contract, tick table, capabilities', doc, onclick: (e: Event) => { e.stopPropagation?.(); void showInstrumentInfo({ row, source: source.value }, this.stores.status, doc, (op, args, ms) => this.conn.request(op, args, ms)); } }, 'ⓘ');
    const quick = h('div', { class: 'pick-quick', doc });
    // The CME product buttons mean nothing on US equities or the stock sources (item 8): hidden there, with one line saying what to type.
    const usNote = h('div', { class: 'dim pick-note pick-us-note', doc }, US_EQUITIES_NOTE);
    const schwabNote = h('div', { class: 'dim pick-note pick-schwab-note', doc }, 'Class shares and preferreds are written with a slash (BRK/B). Futures: choose CME, CBOT, NYMEX or COMEX for the product buttons, or type a slash (/ES) and pick a contract. Currency pairs: choose Currency pairs and type a code (EUR) or a pair (EUR/USD). A pair has live prices only: Schwab keeps no history of it.');
    const showQuick = () => { const on = quickProductsShown(source.value, exchange.value); quick.style.display = on ? '' : 'none'; usNote.style.display = exchange.value === 'US' ? '' : 'none'; schwabNote.style.display = source.value === 'schwab' ? '' : 'none';
      // Schwab carries no Eurex futures: their buttons would only fail.
      for (const chip of Array.from(quick.querySelectorAll('.chip')) as HTMLElement[]) chip.style.display = source.value === 'schwab' && (PRODUCTS as any)[chip.textContent || '']?.exchange === 'EUREX' ? 'none' : ''; };
    exchange.addEventListener('change', () => { showQuick(); searchedText = null; lastRows = []; }); // what was found was found on the other exchange
    const groups = new Map<string, string[]>(); for (const [root, p] of Object.entries(PRODUCTS)) { const g = (p as any).group; if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(root); }
    for (const [group, roots] of groups) {
      quick.append(h('div', { class: 'pick-group', doc }, h('span', { class: 'pick-group-label', doc }, group), ...roots.map(root => h('button', { class: 'chip', title: 'Active contract of ' + root + ' (shift-click: browse its contracts)', doc, onclick: async (e: MouseEvent) => {
        const p = (PRODUCTS as any)[root];
        if (e.shiftKey) { browse(root); return; }
        try {
          const r: any = await this.conn.request('resolve', { source: source.value, root, exchange: p.exchange }, 20000);
          if (!r.symbol) throw Error('no active contract'); choose(source.value + '|' + (r.exchange || p.exchange) + ':' + r.symbol);
        } catch (e) { toast('Could not resolve ' + root + ': ' + (e as Error).message, 'warn', doc); }
      } }, root))));
    }
    const browseSel = h('select', { doc, title: 'Browse the contract months of a product' }, h('option', { value: '', doc }, 'Contracts…'), ...Object.keys(SERIES).map(r => h('option', { value: r, doc }, r + ' — ' + (PRODUCTS as any)[r].name))) as HTMLSelectElement;
    browseSel.addEventListener('change', () => { if (browseSel.value) browse(browseSel.value); });
    // A row with no quote at Schwab (a pair with a #): a click shows its details.
    const contractRow = (row: any, label: string, extra: string, badges: string[]) => h('div', { class: 'pick-row ref' + (row.expired ? ' expired' : ''), doc, onclick: () => { if (quoteOnlyRow(row, source.value)) void showInstrumentInfo({ row, source: source.value }, this.stores.status, doc, (op, args, ms) => this.conn.request(op, args, ms)); else choose(source.value + '|' + row.exchange + ':' + row.symbol); } },
      h('b', { doc }, row.symbol), h('span', { doc }, label), h('span', { class: 'dim', doc }, extra + (quoteOnlyRow(row, source.value) ? ' · details only for now' : '') + (badges.length ? ' · ' + badges.join(' · ') : '')), info(row));
    let timer = 0, searchTicket = 0;
    const browse = (root: string) => {
      searchTicket++; clearTimeout(timer); // a search still out would replace this list
      const p = (PRODUCTS as any)[root]; exchange.value = p.exchange; browseSel.value = root;
      const list = listContracts(root, { count: 8 });
      const lookup = h('button', { class: 'btn small outline', doc, onclick: () => void listed(root) }, 'Listed contracts from ' + source.value);
      results.replaceChildren(h('div', { class: 'dim pick-note', doc }, root + ' contract months on its cycle — last trading days are estimates (weekdays only, no holiday calendar); the source\'s reference data wins. ', lookup),
        ...list.map((c: any) => contractRow({ exchange: p.exchange, symbol: c.symbol, description: p.name + ' ' + c.label, type: 'Future', expiration: c.expiry.replace(/-/g, ''), expired: c.expired, currency: p.currency, pointValue: p.pointValue, product: root },
          p.name + ' · ' + c.label, 'Future · ' + p.exchange + ' · last trade ' + c.expiry + ' (est.)', [c.front ? 'front' : '', c.expired ? 'expired' : ''].filter(Boolean))));
    };
    const listed = async (root: string) => {
      results.replaceChildren(h('div', { class: 'dim', doc }, 'Looking up ' + root + ' contracts…'));
      try {
        const r: any = await this.conn.request('search', { source: source.value, exchange: exchange.value, text: root }, 25000);
        const rows = annotateResults((r.results || []).filter((x: any) => String(x.product || '').toUpperCase() === root && x.type !== 'Spread' && !x.putCall), root);
        results.replaceChildren(...rows.map((x: any) => contractRow(x, x.description || '', [x.asset, x.venue, x.contract, x.expiry ? 'expiry ' + x.expiry : ''].filter(Boolean).join(' · '), [x.expired ? 'expired' : '', x.ambiguous ? 'several venues' : ''].filter(Boolean))));
        if (!rows.length) results.replaceChildren(h('div', { class: 'dim', doc }, 'No ' + root + ' contracts returned by ' + source.value + ' on ' + exchange.value + '.'));
      } catch (e) { results.replaceChildren(h('div', { class: 'warn', doc }, 'Lookup unavailable: ' + (e as Error).message)); }
    };
    // The row for what was typed: its classification, never a silent guess.
    // A stock Schwab writes with a slash, once its search has found it: BRK/B as typed, or BRK.B, which Schwab does not know.
    const slashedStockRow = (text: string) => {
      if (source.value !== 'schwab') return null;
      const u = text.trim().toUpperCase(), dotted = /^([A-Z]{1,6})\.([A-Z]{1,2})$/.exec(u), s = dotted ? dotted[1] + '/' + dotted[2] : u;
      return s.includes('/') ? lastRows.find((r: any) => String(r.symbol).toUpperCase() === s && !quoteOnlyRow(r, 'schwab')) ?? null : null;
    };
    // A dotted or slashed name on Schwab can't be judged until its search has answered: BRK.B alone would add a market Schwab calls invalid. Nor can a contract typed under US equities: ESZ6 is on CME.
    let searchedText: string | null = null;
    source.addEventListener('change', () => { searchedText = null; lastRows = []; });
    // A contract typed under US equities is a contract only Schwab's answer can place; found nowhere, it is not offered as a stock called ESU6. A stock with that shape has its own row.
    const contractUnderUs = (t: string) => source.value === 'schwab' && exchange.value === 'US' && parseFutureSymbol(t.toUpperCase()) != null && !(searchedText === t && lastRows.some((r: any) => String(r.symbol).toUpperCase() === t.toUpperCase()));
    const awaitingSchwab = (text: string) => { const t = text.trim(); return source.value === 'schwab' && (/^[A-Za-z]{1,6}\.[A-Za-z]{1,2}$/.test(t) || t.includes('/')) && searchedText !== t || contractUnderUs(t); };
    const typedRow = (text: string) => {
      const stock = slashedStockRow(text);
      if (stock) return h('div', { class: 'pick-row ref typed', doc, onclick: () => choose('schwab|' + (stock.exchange || 'US') + ':' + stock.symbol) }, h('b', { doc }, stock.symbol), h('span', { doc }, stock.description || ''), h('span', { class: 'dim', doc }, stock.exchange === 'FX' ? 'Currency pair' : stock.symbol === text.trim().toUpperCase() ? 'US ticker' : 'Schwab writes it with a slash'));
      if (awaitingSchwab(text) || quoteOnlyRow({ symbol: text }, source.value)) return null;
      const d: any = decideTyped(text, exchange.value, lastRows);
      if (d.status === 'resolved') return h('div', { class: 'pick-row ref typed', doc, onclick: () => choose(source.value + '|' + d.exchange + ':' + d.symbol) }, h('b', { doc }, d.symbol), h('span', { doc }, d.reason), h('span', { class: 'dim', doc }, (d.info.kind === 'stock' ? 'Stock/ETF' : 'Future') + ' · ' + d.exchange + ' (exact)'), info({ exchange: d.exchange, symbol: d.symbol, type: d.info.kind === 'stock' ? 'Stock' : 'Future' }));
      if (d.info?.kind === 'future' && d.status === 'ambiguous') return h('div', { class: 'pick-row ref typed warn', doc, title: 'Look up the reference data to settle the year', onclick: () => void settle(text.toUpperCase()) }, h('b', { doc }, text.toUpperCase()), h('span', { doc }, d.reason), h('span', { class: 'dim', doc }, 'click: look up reference data'), h('span', { doc }));
      if (text.length >= 2 && d.info?.kind === 'product') return h('div', { class: 'pick-row typed warn', doc, onclick: () => browse(d.info.root) }, h('b', { doc }, text.toUpperCase()), h('span', { doc }, d.reason), h('span', { class: 'dim', doc }, 'click: browse contracts'));
      return null;
    };
    const settle = async (sym: string) => {
      try {
        const r: any = await this.conn.request('resolve', { source: source.value, root: sym, exchange: exchange.value }, 20000);
        const d: any = decideTyped(sym, exchange.value, r.ref ? [{ ...r.ref, exchange: r.ref.exchange || exchange.value, symbol: r.ref.symbol || sym }] : []);
        if (d.status === 'resolved') choose(source.value + '|' + d.exchange + ':' + d.symbol); else toast(d.reason, 'warn', doc);
      } catch (e) { toast('No reference data for ' + sym + ': ' + (e as Error).message + '. Type the two-digit year (e.g. CLZ25) to choose.', 'warn', doc); }
    };
    // The rows belong to one source and exchange: changing either clears them and asks again, and a reply overtaken by a later search is dropped.
    const runSearch = () => {
      const ticket = ++searchTicket;
      clearTimeout(timer); timer = window.setTimeout(async () => {
        const text = query.value.trim(); if (text.length < 2) { results.replaceChildren(); return; }
        lastRows = []; searchedText = null; const direct = typedRow(text);
        results.replaceChildren(...(direct ? [direct] : []), h('div', { class: 'dim', doc }, 'Searching…'));
        try {
          const r: any = await this.conn.request('search', { source: source.value, exchange: exchange.value, text }, 25000);
          if (ticket !== searchTicket) return;
          lastRows = r.results || []; searchedText = text;
          const rows = annotateResults(lastRows, text).slice(0, 200), again = typedRow(text);
          results.replaceChildren(...(again ? [again] : []), ...rows.map((x: any) => contractRow(x, x.description || '', [x.asset, x.venue, x.contract].filter(Boolean).join(' · '), [x.exact ? 'exact' : '', x.expired ? 'expired' : '', x.ambiguous ? 'several venues' : ''].filter(Boolean))));
          if (!rows.length && !again) results.replaceChildren(h('div', { class: 'dim', doc }, 'No instruments found on ' + exchange.value + '.'));
        } catch (e) { if (ticket === searchTicket) results.replaceChildren(...(direct ? [direct] : []), h('div', { class: 'warn pick-search-unavailable', doc }, searchUnavailableText((e as Error).message, source.value, direct != null))); }
      }, 300);
    };
    query.addEventListener('input', runSearch);
    for (const select of [source, exchange]) select.addEventListener('change', () => { results.replaceChildren(); browseSel.value = ''; runSearch(); });
    const linkedNote = linkedNoteText(opts.linked);
    const body = h('div', { class: 'pick', doc }, h('div', { class: 'pick-top', doc }, source, exchange, query, browseSel), ...(linkedNote ? [h('div', { class: 'dim pick-note pick-linked-note', doc }, linkedNote)] : []), quick, usNote, schwabNote, results);
    showQuick();
    const button = await dialog('Select instrument', body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Select', kind: 'primary' }], doc);
    clearTimeout(timer); searchTicket++; // the dialog is closed: no search goes out for it
    const stockRow = button === 'ok' && !chosen ? slashedStockRow(query.value) : null;
    if (stockRow) chosen = 'schwab|' + (stockRow.exchange || 'US') + ':' + stockRow.symbol;
    else if (button === 'ok' && !chosen && awaitingSchwab(query.value)) toast('Not selected — Schwab has not found that name. Search again, and pick it from the list.', 'warn', doc);
    else if (button === 'ok' && !chosen && quoteOnlyRow({ symbol: query.value }, source.value)) toast(query.value.trim().startsWith('/') ? 'Not selected — pick the contract from the list.' : 'Not selected — pick it from the list.', 'warn', doc);
    else if (button === 'ok' && !chosen && query.value.trim()) {
      const d: any = decideTyped(query.value, exchange.value, lastRows);
      if (d.status === 'resolved') chosen = source.value + '|' + d.exchange + ':' + d.symbol;
      else toast('Not selected — ' + d.reason, 'warn', doc);
    }
    return button === 'ok' || chosen ? chosen : null;
  }

  // ---- coordinated discovery (F17.05): scanner ⇄ correlation in the same link group ----------------------------------
  /** Instruments sent to compare, per link group (the scanner's Compare action; the correlation panel listens). */
  compareListeners = new Map<string, Set<(ids: string[]) => void>>();
  /** The scanner's current visible order per link group, so a correlation panel can take its top rows. */
  discovery = new Map<string, string[]>();
  joinCompare(group: string, fn: (ids: string[]) => void) {
    let set = this.compareListeners.get(group); if (!set) this.compareListeners.set(group, set = new Set()); set.add(fn);
    return () => { set!.delete(fn); };
  }
  /** Send instruments to every correlation panel of the group; false when none is open. */
  sendCompare(group: string, ids: string[]) { const set = this.compareListeners.get(group); for (const fn of set || []) fn(ids); return Boolean(set?.size); }
  setDiscovery(group: string, ids: string[]) { this.discovery.set(group, ids); }
}

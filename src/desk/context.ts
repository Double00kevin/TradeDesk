// Shared desk context handed to every panel: server connection, market stores, link
// groups (symbol linking between panels) and helpers for choosing instruments.

import { Connection } from './net';
import { Stores } from './store';
import { h, dialog, toast } from './ui';
import { PRODUCTS } from '../core/instrument.mjs';

export const LINK_COLORS: Record<string, string> = { none: 'transparent', red: '#ff4d4d', green: '#2ecc40', blue: '#3d8bff', yellow: '#ffd200', purple: '#b061ff', orange: '#ff8c1a' };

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
    if (this.lastInspection.has(group)) fn(this.lastInspection.get(group));
    return () => { set!.delete(fn); };
  }
  setInspect(group: string, info: any) { if (info) this.lastInspection.set(group, info); for (const fn of this.inspectors.get(group) || []) fn(info); }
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

  /** Instrument picker: quick product buttons resolve to the active contract; search covers everything else. */
  async pickInstrument(doc: Document = document, current?: string): Promise<string | null> {
    const source = h('select', { doc }, h('option', { value: 'rithmic', doc }, 'Live (Rithmic via R|Trader Pro)'), h('option', { value: 'schwab', doc }, 'Stocks / ETFs (Schwab)'), h('option', { value: 'sim', doc }, 'Simulated (offline)'));
    source.value = current?.split('|')[0] === 'sim' ? 'sim' : this.defaultSource();
    const exchange = h('select', { doc }, ...['CME', 'CBOT', 'NYMEX', 'COMEX', 'EUREX', 'ICE', 'CFE', 'US'].map(e => h('option', { value: e, doc }, e === 'US' ? 'US equities' : e)));
    source.addEventListener('change', () => { if (source.value === 'schwab') exchange.value = 'US'; else if (exchange.value === 'US') exchange.value = 'CME'; });
    const query = h('input', { type: 'search', placeholder: 'Symbol, product code or description (e.g. ESZ6, NQ, crude)', doc });
    const results = h('div', { class: 'pick-results', doc });
    let chosen: string | null = null;
    const choose = (id: string) => { chosen = id; (doc.querySelector('.modal-shade .btn.primary') as HTMLButtonElement | null)?.click(); };
    const quick = h('div', { class: 'pick-quick', doc });
    const groups = new Map<string, string[]>(); for (const [root, p] of Object.entries(PRODUCTS)) { const g = (p as any).group; if (!groups.has(g)) groups.set(g, []); groups.get(g)!.push(root); }
    for (const [group, roots] of groups) {
      quick.append(h('div', { class: 'pick-group', doc }, h('span', { class: 'pick-group-label', doc }, group), ...roots.map(root => h('button', { class: 'chip', doc, onclick: async () => {
        const p = (PRODUCTS as any)[root];
        try {
          const r: any = await this.conn.request('resolve', { source: source.value, root, exchange: p.exchange }, 20000);
          if (!r.symbol) throw Error('no active contract'); choose(source.value + '|' + (r.exchange || p.exchange) + ':' + r.symbol);
        } catch (e) { toast('Could not resolve ' + root + ': ' + (e as Error).message, 'warn', doc); }
      } }, root))));
    }
    let timer = 0;
    query.addEventListener('input', () => {
      clearTimeout(timer); timer = window.setTimeout(async () => {
        const text = query.value.trim(); if (text.length < 2) { results.replaceChildren(); return; }
        // An exact contract like ESZ6 can be added directly.
        const direct = /^[A-Z0-9]{1,6}[FGHJKMNQUVXZ]\d{1,2}$/.test(text.toUpperCase()) || (exchange.value === 'US' && /^[A-Z][A-Z0-9.\-]{0,9}$/.test(text.toUpperCase())) ? h('div', { class: 'pick-row', doc, onclick: () => choose(source.value + '|' + exchange.value + ':' + text.toUpperCase()) }, h('b', { doc }, text.toUpperCase()), ' on ' + exchange.value + ' (exact contract)') : null;
        results.replaceChildren(...(direct ? [direct] : []), h('div', { class: 'dim', doc }, 'Searching…'));
        try {
          const r: any = await this.conn.request('search', { source: source.value, exchange: exchange.value, text }, 25000);
          const rows = (r.results || []).filter((x: any) => x.type !== 'Spread').slice(0, 200);
          results.replaceChildren(...(direct ? [direct] : []), ...rows.map((x: any) => h('div', { class: 'pick-row', doc, onclick: () => choose(source.value + '|' + x.exchange + ':' + x.symbol) },
            h('b', { doc }, x.symbol), h('span', { doc }, x.description || ''), h('span', { class: 'dim', doc }, [x.type, x.expiration].filter(Boolean).join(' · ')))));
          if (!rows.length && !direct) results.replaceChildren(h('div', { class: 'dim', doc }, 'No instruments found on ' + exchange.value + '.'));
        } catch (e) { results.replaceChildren(...(direct ? [direct] : []), h('div', { class: 'warn', doc }, 'Search unavailable: ' + (e as Error).message)); }
      }, 300);
    });
    const body = h('div', { class: 'pick', doc }, h('div', { class: 'pick-top', doc }, source, exchange, query), quick, results);
    const button = await dialog('Select instrument', body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'ok', label: 'Select', kind: 'primary' }], doc);
    if (button === 'ok' && !chosen && query.value.trim()) chosen = source.value + '|' + exchange.value + ':' + query.value.trim().toUpperCase();
    return button === 'ok' || chosen ? chosen : null;
  }
}

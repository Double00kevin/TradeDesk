// Prep panel (manual prep; docs/CORRELATION_AND_PREP.md#prep): the prior completed session's levels from the desk's own tape for the
// panel's market, plus Kevin's own plan — bias, key levels and notes — saved in this browser as versions (never rewritten).
// No macro facts or news are offered: the desk has no cited source for them. Calculation: src/core/prep.mjs.

import { h, toast } from '../ui';
import { formatTick, toTick } from '../../core/instrument.mjs';
import { tradingDate } from '../../core/session.mjs';
import { priorLevels, loadPreps, savePrep, PREP_KEY } from '../../core/prep.mjs';
import { marketBinding } from './market-panel';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

/** The data clock of a market: the replay clock for a replay market, else now (ms). */
export const dataClockMs = (s: MarketStore | null) => s?.replayAt?.clockUs ? s.replayAt.clockUs / 1000 : Date.now();
/** "SIMULATED" / "REPLAY" / "LIVE" — where the levels come from. */
export const sourceLabel = (id: string | null) => !id ? '' : id.startsWith('sim|') ? 'SIMULATED' : id.startsWith('replay-') ? 'REPLAY' : 'LIVE';
/** Key levels typed one per line as "price label" → { price, tick, label } (lines that do not start with a number are reported). */
export function parseKeyLevels(text: string, inst: { tickSize: number }) {
  const levels: { price: number; tick: number; label: string }[] = [], bad: string[] = [];
  for (const line of text.split(/\n+/).map(x => x.trim()).filter(Boolean)) {
    const m = /^(-?\d+(?:\.\d+)?)\s*(.*)$/.exec(line);
    if (!m) { bad.push(line); continue; }
    const price = Number(m[1]); levels.push({ price, tick: toTick(inst as any, price), label: m[2].slice(0, 60) || 'key level' });
  }
  return { levels: levels.slice(0, 20), bad };
}

export function createPrepPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel prep-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const mode = h('select', { class: 'prep-mode', doc, title: 'Levels of the whole session (ETH) or regular hours only (RTH)' }, h('option', { value: 'eth', doc }, 'Session (ETH)'), h('option', { value: 'rth', doc }, 'Regular hours (RTH)')) as HTMLSelectElement; mode.value = state.mode === 'rth' ? 'rth' : 'eth';
  const bias = h('select', { class: 'prep-bias', doc, title: 'Your bias for the session' }, ...[['', 'Bias: none'], ['long', 'Bias: long'], ['short', 'Bias: short'], ['neutral', 'Bias: neutral']].map(([v, l]) => h('option', { value: v, doc }, l))) as HTMLSelectElement; bias.value = state.bias || '';
  const saveBtn = h('button', { class: 'btn small prep-save', doc, title: 'Save this prep as a new version (earlier versions are kept)', onclick: () => save() }, 'Save prep');
  const exportBtn = h('button', { class: 'btn small outline', doc, title: 'Download every prep and review in this browser as JSON', onclick: () => exportAll() }, 'Export JSON');
  header.append(mode, bias, saveBtn, exportBtn, h('span', { class: 'tb-spacer', doc }));
  const info = h('div', { class: 'dim prep-info', doc }), levelsTable = h('table', { class: 'grid prep-levels', doc });
  const keyArea = h('textarea', { class: 'prep-keys', doc, rows: 4, placeholder: 'Key levels, one per line: price label (e.g. 6012.25 overnight high)', style: { width: '100%' } }) as HTMLTextAreaElement; keyArea.value = state.keys || '';
  const notes = h('textarea', { class: 'prep-notes', doc, rows: 6, placeholder: 'Plan and notes (your own; nothing is filled in for you)', style: { width: '100%' } }) as HTMLTextAreaElement; notes.value = state.notes || '';
  const versions = h('div', { class: 'dim prep-versions', doc });
  root.append(header, info, levelsTable, h('div', { class: 'dim', doc }, 'Key levels'), keyArea, h('div', { class: 'dim', doc }, 'Plan'), notes, versions,
    h('p', { class: 'form-hint', doc }, 'Levels come from the desk\'s own data for this market (completed sessions only; coverage stated). Saved in this browser only (' + PREP_KEY + '). Rules: docs/CORRELATION_AND_PREP.md#prep.'));
  let store: MarketStore | null = null, seen = '';
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; seen = ''; refresh(); }, title, 'Prep');
  keyArea.addEventListener('input', () => { state.keys = keyArea.value; });
  notes.addEventListener('input', () => { state.notes = notes.value; });
  bias.addEventListener('change', () => { state.bias = bias.value; });
  mode.addEventListener('change', () => { state.mode = mode.value; seen = ''; refresh(); });
  /** The prior completed session's levels and the target trading date (exported via the panel for tests). */
  function compute() {
    if (!store?.inst) return null;
    const now = dataClockMs(store), exchange = store.inst.exchange;
    return { levels: priorLevels(store.tape, exchange, { mode: mode.value, nowMs: now }), date: tradingDate(exchange, now), symbol: store.inst.symbol, exchange };
  }
  function refresh() {
    const key = (store?.id || '') + ':' + (store?.tradesVersion ?? -1) + mode.value;
    if (key === seen) return; seen = key;
    const r = compute();
    if (!r) { info.textContent = 'Choose an instrument.'; levelsTable.replaceChildren(); versions.textContent = ''; return; }
    const L: any = r.levels, inst = store!.inst, px = (t: number | null) => t == null ? '—' : formatTick(inst as any, t);
    info.textContent = 'Prep for ' + r.symbol + ' · session ' + r.date + ' · ' + sourceLabel(store!.id) + (L.status === 'available' ? ' · prior session ' + L.date + ' (' + (L.mode === 'rth' ? 'RTH' : 'ETH') + ', ' + L.coverage + ')' : ' · unavailable: ' + L.reason);
    levelsTable.replaceChildren(h('tr', { doc }, ...['Open', 'High', 'Low', 'Close', 'POC', 'VAH', 'VAL', 'Volume', 'Trades'].map(x => h('th', { doc }, x))),
      L.status === 'available' ? h('tr', { doc }, ...[px(L.open), px(L.high), px(L.low), px(L.close), px(L.poc), px(L.vah), px(L.val), String(L.volume), String(L.trades)].map(x => h('td', { doc }, x)))
        : h('tr', { doc }, h('td', { colSpan: 9, class: 'dim', doc }, 'No completed session in the loaded data — nothing is guessed.')));
    const mine = loadPreps(localStorage).preps.filter((p: any) => p.symbol === r.symbol && p.date === r.date);
    versions.textContent = mine.length ? mine.length + ' saved version(s) for ' + r.date + '; latest ' + new Date(mine[mine.length - 1].savedAt).toLocaleString() : 'Not saved yet for ' + r.date + '.';
  }
  function save() {
    const r = compute(); if (!r || !store) { toast('Choose an instrument first.', 'warn', doc); return null; }
    const keys = parseKeyLevels(keyArea.value, store.inst);
    if (keys.bad.length) toast(keys.bad.length + ' key-level line(s) not read (start each with a price).', 'warn', doc);
    const L: any = r.levels;
    try {
      const saved = savePrep(localStorage, { market: store.id, symbol: r.symbol, exchange: r.exchange, date: r.date, source: sourceLabel(store.id),
        levels: L.status === 'available' ? { status: 'available', date: L.date, mode: L.mode, open: L.open, high: L.high, low: L.low, close: L.close, poc: L.poc, vah: L.vah, val: L.val, volume: L.volume, trades: L.trades, coverage: L.coverage, start: L.start } : { status: 'unavailable', reason: L.reason },
        bias: bias.value, keyLevels: keys.levels, notes: notes.value });
      seen = ''; refresh(); toast('Prep saved (version ' + saved.version + ').', 'info', doc); return saved;
    } catch (e) { toast('Prep not saved: ' + (e as Error).message, 'error', doc); return null; }
  }
  function exportAll() {
    const win = doc.defaultView || window, text = JSON.stringify(loadPreps(localStorage), null, 1), url = win.URL.createObjectURL(new win.Blob([text], { type: 'application/json' }));
    const a = h('a', { href: url, download: 'tradedesk-prep-' + new Date().toISOString().slice(0, 10) + '.json', style: { display: 'none' }, doc }); doc.body.append(a); a.click(); a.remove(); setTimeout(() => win.URL.revokeObjectURL(url), 5000);
  }
  const off = ctx.stores.onStatus(() => refresh());
  refresh();
  return {
    element: root, kind: 'prep',
    state: () => ({ ...state, marketId: binding.id, link: binding.link, mode: mode.value, bias: bias.value, keys: keyArea.value, notes: notes.value }),
    dispose: () => { off(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget, save, compute,
  } as Panel & { save: typeof save; compute: typeof compute };
}

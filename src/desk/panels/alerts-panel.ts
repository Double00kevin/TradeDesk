// Alerts (rules evaluated on the desk server) and the order-flow signals list.

import { h, icon, menu, dialog, form, toast, type Field } from '../ui';
import { theme } from '../theme';
import { formatTick, formatVolume } from '../../core/instrument.mjs';
import { marketBinding, frameLoop } from './market-panel';
import { clock } from './tape-panel';
import { ensureNotify } from './chart-panel';
import type { DeskContext } from '../context';
import type { AlertRule, MarketStore } from '../store';
import type { Panel } from './panel';

const KIND_LABEL: Record<string, string> = { price: 'Price cross', bigTrade: 'Big trade', signal: 'Order-flow signal', delta: 'Rolling delta', volume: 'Rolling volume', imbalance: 'Stacked imbalance', pattern: 'Pattern rule (completed bars)' };
const KIND_FIELDS: Record<string, Field[]> = {
  price: [{ key: 'price', label: 'Price', type: 'number' }, { key: 'direction', label: 'Direction', type: 'select', options: [['cross', 'Either way'], ['above', 'Up through'], ['below', 'Down through']] }],
  bigTrade: [{ key: 'size', label: 'Aggressive order size ≥ (lots)', type: 'number', min: 1, step: 1 }, { key: 'side', label: 'Side', type: 'select', options: [['any', 'Buy or sell'], ['buy', 'Buy'], ['sell', 'Sell']] }],
  signal: [{ key: 'signal', label: 'Signal', type: 'select', options: [['any', 'Any'], ['iceberg', 'Iceberg'], ['sweep', 'Sweep / stop run'], ['absorption', 'Absorption']] }, { key: 'minSize', label: 'Minimum size (lots)', type: 'number', min: 0, step: 1 }],
  delta: [{ key: 'windowSec', label: 'Window (seconds)', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'threshold', label: 'Delta ≥ (lots)', type: 'number', min: 1, step: 1 }, { key: 'direction', label: 'Direction', type: 'select', options: [['either', 'Buying or selling'], ['buy', 'Buying (positive)'], ['sell', 'Selling (negative)']] }],
  volume: [{ key: 'windowSec', label: 'Window (seconds)', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'threshold', label: 'Volume ≥ (lots)', type: 'number', min: 1, step: 1 }],
  imbalance: [{ key: 'seconds', label: 'Bar period (seconds)', type: 'number', min: 1, step: 1 }, { key: 'ratio', label: 'Imbalance ratio (×)', type: 'number', min: 1, step: 0.1 }, { key: 'minVolume', label: 'Minimum volume', type: 'number', min: 0, step: 1 }, { key: 'stack', label: 'Stacked rows', type: 'number', min: 2, max: 20, step: 1 }, { key: 'side', label: 'Side', type: 'select', options: [['any', 'Buy or sell'], ['buy', 'Buy'], ['sell', 'Sell']] }],
};
const DEFAULTS: Record<string, any> = { price: { direction: 'cross' }, bigTrade: { size: 100, side: 'any' }, signal: { signal: 'any', minSize: 0 }, delta: { windowSec: 60, threshold: 500, direction: 'either' }, volume: { windowSec: 60, threshold: 2000 }, imbalance: { seconds: 60, ratio: 3, minVolume: 5, stack: 3, side: 'any' } };

export function describeRule(r: AlertRule, patterns: any[] = []) {
  const p = r.params;
  switch (r.kind) {
    case 'pattern': { const e = patterns.find(x => x.id === p.ruleId); return (e ? '"' + e.name + '"' : 'missing rule ' + p.ruleId) + ' on ' + p.seconds + 's bars'; }
    case 'price': return (p.direction === 'above' ? 'Up through ' : p.direction === 'below' ? 'Down through ' : 'Crosses ') + p.price;
    case 'bigTrade': return (p.side === 'any' ? '' : p.side + ' ') + 'order ≥ ' + p.size;
    case 'signal': return (p.signal === 'any' ? 'any signal' : p.signal) + (p.minSize ? ' ≥ ' + p.minSize : '');
    case 'delta': return '|Δ| ' + (p.direction === 'either' ? '' : p.direction + ' ') + '≥ ' + p.threshold + ' in ' + p.windowSec + 's';
    case 'volume': return 'volume ≥ ' + p.threshold + ' in ' + p.windowSec + 's';
    case 'imbalance': return p.stack + ' stacked ' + (p.side === 'any' ? '' : p.side + ' ') + p.ratio + ':1 in ' + p.seconds + 's bars';
  }
  return r.kind;
}

export async function editAlert(ctx: DeskContext, doc: Document, kind: string, rule?: AlertRule, market?: string) {
  const markets: [string, string][] = (ctx.stores.status?.markets || []).filter((m: any) => !m.id.startsWith("replay-")).map((m: any) => [m.id, m.symbol + " · " + m.exchange + (m.id.startsWith("sim|") ? " (SIM)" : "")] as [string, string]);
  const chosen = rule?.market || market || ctx.lastByGroup.get('green') || markets[0]?.[0];
  if (!chosen || chosen.startsWith('replay-')) { toast('Add a live or simulated instrument first.', 'warn', doc); return; }
  if (!markets.some(m => m[0] === chosen)) markets.unshift([chosen, chosen.split('|')[1]]);
  if (kind === 'pattern') {
    if (!ctx.stores.patterns.length) await ctx.stores.loadPatterns();
    if (!ctx.stores.patterns.length) { toast('Save a rule in the Pattern Builder first.', 'warn', doc); return; }
    KIND_FIELDS.pattern = [{ key: 'ruleId', label: 'Saved rule', type: 'select', options: ctx.stores.patterns.map((e: any) => [e.id, e.name + ' (rev ' + e.revision + ')'] as [string, string]) },
      { key: 'seconds', label: 'Bar period (seconds, completed bars only)', type: 'number', min: 10, max: 86400, step: 1 }];
    DEFAULTS.pattern = { ruleId: ctx.stores.patterns[0].id, seconds: 300 };
  }
  const values: any = { market: chosen, ...DEFAULTS[kind], ...(rule?.params || {}), repeat: rule?.repeat || 'cooldown', cooldownSec: rule?.cooldownSec ?? 60, note: rule?.note || '' };
  if (kind === 'price' && values.price == null) { const s = ctx.stores.stores.get(chosen); if (s?.last != null) values.price = Number((s.last * s.inst.tickSize).toFixed(s.inst.priceDecimals)); }
  const f = form([{ key: 'market', label: 'Instrument', type: 'select', options: markets }, ...KIND_FIELDS[kind],
    { key: 'repeat', label: 'Repeat', type: 'select', options: [['cooldown', 'Every time (with cooldown)'], ['once', 'Once, then disable']] },
    { key: 'cooldownSec', label: 'Cooldown (seconds)', type: 'number', min: 0, max: 86400, step: 1 }, { key: 'note', label: 'Note (shown with the alert)', type: 'text' }], values, doc);
  if (await dialog((rule ? 'Edit' : 'New') + ' alert — ' + KIND_LABEL[kind], f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
  const v = f.get(); const params: any = {}; for (const fld of KIND_FIELDS[kind]) params[fld.key] = v[fld.key];
  try { await ctx.conn.request('alert-save', { rule: { id: rule?.id, market: v.market, kind, params, enabled: rule?.enabled ?? true, repeat: v.repeat, cooldownSec: v.cooldownSec, note: v.note, created: rule?.created } }); ensureNotify(); }
  catch (e) { toast((e as Error).message, 'error', doc); }
}

export function createAlertsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Alerts');
  const root = h('div', { class: 'panel alerts-panel', doc });
  const rulesEl = h('table', { class: 'grid', doc }), logEl = h('div', { class: 'alert-log', doc });
  const sound = h('input', { type: 'checkbox', class: 'toggle', doc, title: 'Play a sound when an alert fires' }) as HTMLInputElement;
  sound.checked = alertSoundEnabled(); sound.addEventListener('change', () => { try { localStorage.setItem('tradedesk.desk.alertSound', sound.checked ? '1' : '0'); } catch { /* ignore */ } });
  const newBtn = h('button', { class: 'btn small primary', doc, onclick: () => menu(newBtn, Object.entries(KIND_LABEL).map(([k, label]) => ({ label, action: () => void editAlert(ctx, doc, k) }))) }, '+ New alert');
  root.append(h('div', { class: 'panel-toolbar', doc }, newBtn, h('span', { class: 'tb-spacer', doc }), h('label', { class: 'dim', doc }, sound, ' Sound')),
    h('div', { class: 'grid-wrap', doc }, rulesEl), h('div', { class: 'panel-subhead', doc }, 'Fired'), logEl);
  const render = () => {
    const t = theme();
    rulesEl.replaceChildren(h('tr', { doc }, ...['On', 'Instrument', 'Alert', 'Repeat', 'Note', ''].map(x => h('th', { doc }, x))));
    for (const r of ctx.stores.alertRules) {
      const toggle = h('input', { type: 'checkbox', class: 'toggle', doc }) as HTMLInputElement; toggle.checked = r.enabled;
      toggle.addEventListener('click', e => e.stopPropagation());
      toggle.addEventListener('change', () => void ctx.conn.request('alert-save', { rule: { ...r, enabled: toggle.checked } }).catch(e => toast((e as Error).message, 'error', doc)));
      rulesEl.append(h('tr', { class: 'clickable', doc, onclick: () => void editAlert(ctx, doc, r.kind, r) },
        h('td', { doc }, toggle), h('td', { doc }, h('b', { doc }, r.market.split('|')[1].split(':')[1]), r.market.startsWith('sim|') ? h('span', { class: 'dim', doc }, ' SIM') : ''),
        h('td', { doc }, KIND_LABEL[r.kind] + ': ' + describeRule(r, ctx.stores.patterns)), h('td', { class: 'dim', doc }, r.repeat === 'once' ? 'once' : r.cooldownSec + 's'), h('td', { class: 'dim', doc }, r.note),
        h('td', { doc }, h('button', { class: 'icon-button', title: 'Delete alert', doc, onclick: (e: MouseEvent) => { e.stopPropagation(); void ctx.conn.request('alert-delete', { id: r.id }); } }, icon('trash', '', doc)))));
    }
    if (!ctx.stores.alertRules.length) rulesEl.append(h('tr', { doc }, h('td', { colSpan: 6, class: 'dim', doc }, 'No alerts. Create one here, or right-click a chart → "Alert when price crosses here".')));
    logEl.replaceChildren(...ctx.stores.alertLog.slice().reverse().slice(0, 200).map(e => h('div', { class: 'alert-row', doc },
      h('span', { class: 'dim', doc }, new Date(e.firedAt).toLocaleTimeString()), h('span', { doc, style: { color: t.alertLine } }, '●'), h('span', { doc }, e.message + (e.note ? ' — ' + e.note : '')))));
  };
  const off = ctx.stores.onAlerts(render), offPatterns = ctx.stores.onPatterns(render); render();
  if (ctx.stores.alertRules.some(r => r.kind === 'pattern')) void ctx.stores.loadPatterns(); // names for pattern alerts
  return { element: root, kind: 'alerts', state: () => state, dispose: () => { off(); offPatterns(); } };
}

export function alertSoundEnabled() { try { return localStorage.getItem('tradedesk.desk.alertSound') !== '0'; } catch { return true; } }
let audio: AudioContext | null = null;
/** Short two-tone chime (WebAudio; no audio files). */
export function chime() {
  try {
    audio ??= new AudioContext(); const now = audio.currentTime;
    for (const [freq, at] of [[880, 0], [1320, 0.12]] as const) {
      const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = freq; o.type = 'sine';
      g.gain.setValueAtTime(0.0001, now + at); g.gain.exponentialRampToValueAtTime(0.25, now + at + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.35);
      o.connect(g).connect(audio.destination); o.start(now + at); o.stop(now + at + 0.4);
    }
  } catch { /* audio unavailable */ }
}

/** Order-flow signals for the linked market, newest first. */
export function createSignalsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel signals-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc }); const list = h('div', { class: 'signal-list', doc });
  const kinds: Record<string, boolean> = { iceberg: true, sweep: true, absorption: true, ...(state.kinds || {}) };
  const filters = (['iceberg', 'sweep', 'absorption'] as const).map(k => { const c = h('input', { type: 'checkbox', doc }) as HTMLInputElement; c.checked = kinds[k]; c.addEventListener('change', () => { kinds[k] = c.checked; seen = -1; }); return h('label', { class: 'dim', doc }, c, ' ' + k); });
  header.append(h('span', { class: 'tb-spacer', doc }), ...filters, h('span', { class: 'dim', title: 'Detectors are TradeDesk\'s own rules (see docs/LIVE_PROTOCOL.md) and are not validated against any vendor or labelled data.', doc }, ' ⓘ'));
  root.append(header, list);
  let store: MarketStore | null = null, seen = -1;
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; seen = -1; }, title, 'Signals');
  const stop = frameLoop(root, () => {
    const s = store; if (!s?.ready || s.signalsVersion === seen) return; seen = s.signalsVersion;
    const t = theme(), rows = [...s.signals.values()].filter(x => kinds[x.kind]).sort((a, b) => b.time - a.time).slice(0, 300);
    list.replaceChildren(...rows.map(x => {
      const color = x.kind === 'iceberg' ? t.signalIceberg : x.kind === 'sweep' ? t.signalSweep : t.signalAbsorption;
      const d = x.detail, extra = x.kind === 'iceberg' ? `shown ${d.shown || '?'} · reloads ${d.reloads}` : x.kind === 'sweep' ? `${d.levels} levels ${formatTick(s.inst, d.from)}→${formatTick(s.inst, d.to)}${d.stopRun ? ' · STOP RUN' : ''}` : `${d.prints} prints · shown ${d.shown}${d.broken ? ' · broken' : ' · holding'}`;
      return h('div', { class: 'signal-row', doc },
        h('span', { class: 'dim', doc }, clock(x.time / 1000, 'exchange', s.inst.exchange).slice(0, 8)),
        h('b', { doc, style: { color } }, x.kind === 'iceberg' ? 'ICE' : x.kind === 'sweep' ? 'SWEEP' : 'ABS'),
        h('span', { doc, style: { color: x.side > 0 ? t.candleUp : t.candleDown } }, (x.side > 0 ? 'buy ' : 'sell ') + formatVolume(x.size)),
        h('span', { doc }, '@ ' + formatTick(s.inst, x.tick)), h('span', { class: 'dim', doc }, extra));
    }));
    if (!rows.length) list.append(h('p', { class: 'dim', doc }, s.mboState === 'ready' ? 'No signals yet.' : 'No signals yet. Icebergs need market-by-order data; sweeps and absorption work from trades and depth.'));
  });
  return { element: root, kind: 'signals', state: () => ({ ...state, marketId: binding.id, link: binding.link, kinds }), dispose: () => { stop(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}

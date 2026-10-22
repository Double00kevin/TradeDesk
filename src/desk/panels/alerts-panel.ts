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
import { shapeKind, DRAWING_CONDITIONS, STUDY_CONDITIONS } from '../../core/conditions.mjs';
import { alertBarsOfSpec, alertBarSpecText, specOfAlertBars } from '../../core/synthbars.mjs';
import { parseSpec, specLabel } from '../bars';

const KIND_LABEL: Record<string, string> = { price: 'Price cross', bigTrade: 'Big trade', signal: 'Order-flow signal', delta: 'Rolling delta', volume: 'Rolling volume', imbalance: 'Stacked imbalance', pattern: 'Pattern rule (completed bars)', drawing: 'Drawing', study: 'Study (completed bars)' };
/** Kinds made from a chart (a drawing's dialog → Alert…, or right-click → Alert on a study…), not from "+ New alert". */
const CHART_KINDS = new Set(['drawing', 'study']);
const KIND_FIELDS: Record<string, Field[]> = {
  price: [{ key: 'price', label: 'Price', type: 'number' }, { key: 'direction', label: 'Direction', type: 'select', options: [['cross', 'Either way'], ['above', 'Up through'], ['below', 'Down through']] }],
  bigTrade: [{ key: 'size', label: 'Aggressive order size ≥ (lots)', type: 'number', min: 1, step: 1 }, { key: 'side', label: 'Side', type: 'select', options: [['any', 'Buy or sell'], ['buy', 'Buy'], ['sell', 'Sell']] }],
  signal: [{ key: 'signal', label: 'Signal', type: 'select', options: [['any', 'Any'], ['iceberg', 'Iceberg'], ['sweep', 'Sweep / stop run'], ['absorption', 'Absorption']] }, { key: 'minSize', label: 'Minimum size (lots)', type: 'number', min: 0, step: 1 }],
  delta: [{ key: 'windowSec', label: 'Window (seconds)', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'threshold', label: 'Delta ≥ (lots)', type: 'number', min: 1, step: 1 }, { key: 'direction', label: 'Direction', type: 'select', options: [['either', 'Buying or selling'], ['buy', 'Buying (positive)'], ['sell', 'Selling (negative)']] }],
  volume: [{ key: 'windowSec', label: 'Window (seconds)', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'threshold', label: 'Volume ≥ (lots)', type: 'number', min: 1, step: 1 }],
  imbalance: [{ key: 'seconds', label: 'Bar period (seconds)', type: 'number', min: 1, step: 1 }, { key: 'ratio', label: 'Imbalance ratio (×)', type: 'number', min: 1, step: 0.1 }, { key: 'minVolume', label: 'Minimum volume', type: 'number', min: 0, step: 1 }, { key: 'stack', label: 'Stacked rows', type: 'number', min: 2, max: 20, step: 1 }, { key: 'side', label: 'Side', type: 'select', options: [['any', 'Buy or sell'], ['buy', 'Buy'], ['sell', 'Sell']] }],
};
const DEFAULTS: Record<string, any> = { price: { direction: 'cross' }, bigTrade: { size: 100, side: 'any' }, signal: { signal: 'any', minSize: 0 }, delta: { windowSec: 60, threshold: 500, direction: 'either' }, volume: { windowSec: 60, threshold: 2000 }, imbalance: { seconds: 60, ratio: 3, minVolume: 5, stack: 3, side: 'any' } };

/** A pattern / study alert's bars: '60s' (time) or '500T' / '2000V' / '8R' / '300Δ' (count bars, step 7b). */
const barsText = (p: any) => p.bars ? alertBarSpecText(p.bars) : p.seconds + 's'; // also 4Rk, 10/3VB, 4x3PF (DEFINITIONS R5)
export function describeRule(r: AlertRule, patterns: any[] = []) {
  const p = r.params;
  switch (r.kind) {
    case 'pattern': { const e = patterns.find(x => x.id === p.ruleId); return (e ? '"' + e.name + '"' : 'missing rule ' + p.ruleId) + ' on ' + barsText(p) + ' bars' + (p.intrabar ? ' (+ intrabar, provisional)' : ''); }
    case 'price': return (p.direction === 'above' ? 'Up through ' : p.direction === 'below' ? 'Down through ' : 'Crosses ') + p.price;
    case 'bigTrade': return (p.side === 'any' ? '' : p.side + ' ') + 'order ≥ ' + p.size;
    case 'signal': return (p.signal === 'any' ? 'any signal' : p.signal) + (p.minSize ? ' ≥ ' + p.minSize : '');
    case 'delta': return '|Δ| ' + (p.direction === 'either' ? '' : p.direction + ' ') + '≥ ' + p.threshold + ' in ' + p.windowSec + 's';
    case 'volume': return 'volume ≥ ' + p.threshold + ' in ' + p.windowSec + 's';
    case 'imbalance': return p.stack + ' stacked ' + (p.side === 'any' ? '' : p.side + ' ') + p.ratio + ':1 in ' + p.seconds + 's bars';
    case 'drawing': { const k = shapeKind(p.shape) as string; return (p.label || p.shape) + ': ' + ((DRAWING_CONDITIONS as any)[k]?.[p.condition] || p.condition).toLowerCase() + (p.rearmTicks ? ' · re-arm ' + p.rearmTicks + 't' : ''); }
    case 'study': return (p.label || p.study) + (p.prov ? ' (provisional values)' : '') + ' · ' + (p.subject === 'value' ? 'value ' : 'close ') + ((STUDY_CONDITIONS as any)[p.condition] || p.condition).toLowerCase() + (p.subject === 'value' ? ' ' + p.value : '') + ' · ' + barsText(p) + ' bars' + (p.intrabar ? ' (+ intrabar, provisional)' : '');
  }
  return r.kind;
}

/** Drawing and study alerts are made on a chart; here their condition, re-arm, repeat, cooldown and note are edited. */
async function editChartAlert(ctx: DeskContext, doc: Document, rule: AlertRule) {
  const p = rule.params, k = rule.kind === 'drawing' ? shapeKind(p.shape) as string : null;
  const cond: [string, string][] = rule.kind === 'drawing' ? Object.entries((DRAWING_CONDITIONS as any)[k!] || {}) as [string, string][] : Object.entries(STUDY_CONDITIONS) as [string, string][];
  const f = form([{ key: 'condition', label: 'Condition', type: 'select', options: cond },
    ...(rule.kind === 'drawing' ? [{ key: 'rearmTicks', label: 'Re-arm distance (ticks)', type: 'number', min: 0, max: 1000, step: 1 } as Field] : [{ key: 'value', label: 'Threshold (value comparisons, study units)', type: 'number', step: 0.01 } as Field]),
    { key: 'repeat', label: 'Repeat', type: 'select', options: [['cooldown', 'Every time (with cooldown)'], ['once', 'Once, then disable']] },
    { key: 'cooldownSec', label: 'Cooldown (seconds; replay time on a replay)', type: 'number', min: 0, max: 86400, step: 1 }, { key: 'note', label: 'Note', type: 'text' }],
    { condition: p.condition, rearmTicks: p.rearmTicks ?? 0, value: p.value ?? 0, repeat: rule.repeat, cooldownSec: rule.cooldownSec, note: rule.note }, doc);
  if (await dialog('Edit alert — ' + KIND_LABEL[rule.kind], f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
  const v = f.get(), params = { ...p, condition: v.condition, ...(rule.kind === 'drawing' ? { rearmTicks: Math.round(Number(v.rearmTicks) || 0) } : { value: Number(v.value) || 0 }) };
  try { await ctx.conn.request('alert-save', { rule: { ...rule, params, repeat: v.repeat, cooldownSec: v.cooldownSec, note: v.note } }); } catch (e) { toast((e as Error).message, 'error', doc); }
}
/** The event record of a fired alert (inspectable): what fired, when (wall and data time), the rule as it was, what was seen. */
async function showEvent(e: any, doc: Document) {
  const row = (k: string, v: any) => h('div', { class: 'form-row', doc }, h('span', { class: 'form-label', doc }, k), h('span', { doc }, v == null || v === '' ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v)));
  const body = h('div', { class: 'form', doc }, row('Message', e.message), row('Fired at (desk clock)', new Date(e.firedAt).toLocaleString()), row('Data time (UTC)', new Date(e.time / 1000).toISOString().replace('T', ' ').slice(0, 23)),
    row('Instrument', e.market), row('Live or replay', e.replay ? 'replay' : 'live / simulated'), row('Kind', KIND_LABEL[e.kind] || e.kind), row('Price', e.price), row('What was seen', e.detail), row('Rule settings then', e.params), row('Repeat', e.repeat ? e.repeat + (e.repeat === 'cooldown' ? ' ' + e.cooldownSec + ' s' : '') : null), row('Note', e.note), row('Event / rule id', e.id + ' / ' + e.rule));
  await dialog('Fired alert', body, [{ id: 'close', label: 'Close', kind: 'primary' }], doc);
}

export async function editAlert(ctx: DeskContext, doc: Document, kind: string, rule?: AlertRule, market?: string) {
  if (rule && CHART_KINDS.has(rule.kind)) return editChartAlert(ctx, doc, rule);
  const markets: [string, string][] = (ctx.stores.status?.markets || []).filter((m: any) => !m.id.startsWith("replay-")).map((m: any) => [m.id, m.symbol + " · " + m.exchange + (m.id.startsWith("sim|") ? " (SIM)" : "")] as [string, string]);
  const chosen = rule?.market || market || ctx.lastByGroup.get('green') || markets[0]?.[0];
  if (!chosen || chosen.startsWith('replay-')) { toast('Add a live or simulated instrument first.', 'warn', doc); return; }
  if (!markets.some(m => m[0] === chosen)) markets.unshift([chosen, chosen.split('|')[1]]);
  if (kind === 'pattern') {
    if (!ctx.stores.patterns.length) await ctx.stores.loadPatterns();
    if (!ctx.stores.patterns.length) { toast('Save a rule in the Pattern Builder first.', 'warn', doc); return; }
    KIND_FIELDS.pattern = [{ key: 'ruleId', label: 'Saved rule', type: 'select', options: ctx.stores.patterns.map((e: any) => [e.id, e.name + ' (rev ' + e.revision + ')'] as [string, string]) },
      { key: 'barsText', label: 'Bars, as on a chart (completed bars only): 300s, 5m, 500T, 2000V, 8R, 300Δ, 4Rk, 10/3VB, 4x3PF', type: 'text' },
      { key: 'intrabar', label: 'Also intrabar: the first true in the forming bar, once per bar (labelled provisional)', type: 'toggle' }];
    DEFAULTS.pattern = { ruleId: ctx.stores.patterns[0].id, barsText: '5m', intrabar: false };
  }
  const values: any = { market: chosen, ...DEFAULTS[kind], ...(rule?.params || {}), repeat: rule?.repeat || 'cooldown', cooldownSec: rule?.cooldownSec ?? 60, note: rule?.note || '' };
  if (kind === 'pattern' && rule?.params) { const sp = specOfAlertBars(rule.params); values.barsText = sp ? specLabel(sp as any) : '5m'; }
  if (kind === 'price' && values.price == null) { const s = ctx.stores.stores.get(chosen); if (s?.last != null) values.price = Number((s.last * s.inst.tickSize).toFixed(s.inst.priceDecimals)); }
  const f = form([{ key: 'market', label: 'Instrument', type: 'select', options: markets }, ...KIND_FIELDS[kind],
    { key: 'repeat', label: 'Repeat', type: 'select', options: [['cooldown', 'Every time (with cooldown)'], ['once', 'Once, then disable']] },
    { key: 'cooldownSec', label: 'Cooldown (seconds)', type: 'number', min: 0, max: 86400, step: 1 }, { key: 'note', label: 'Note (shown with the alert)', type: 'text' }], values, doc);
  if (await dialog((rule ? 'Edit' : 'New') + ' alert — ' + KIND_LABEL[kind], f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
  const v = f.get(); const params: any = {}; for (const fld of KIND_FIELDS[kind]) params[fld.key] = v[fld.key];
  if (kind === 'pattern') { // the bars as the chart writes them → time seconds, or count / Renko / vol / point-and-figure bars (DEFINITIONS R5)
    const ab: any = alertBarsOfSpec(parseSpec(String(v.barsText || '').trim()));
    if (!ab) { toast('Bars "' + v.barsText + '" not understood: time bars of 10 s to 1 day (e.g. 300s, 5m) or 500T, 2000V, 8R, 300Δ, 4Rk, 10/3VB, 4x3PF.', 'warn', doc); return; }
    delete params.barsText; Object.assign(params, ab);
  }
  try { await ctx.conn.request('alert-save', { rule: { id: rule?.id, market: v.market, kind, params, enabled: rule?.enabled ?? true, repeat: v.repeat, cooldownSec: v.cooldownSec, note: v.note, created: rule?.created } }); ensureNotify(); }
  catch (e) { toast((e as Error).message, 'error', doc); }
}

export function createAlertsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Alerts');
  const root = h('div', { class: 'panel alerts-panel', doc });
  const rulesEl = h('table', { class: 'grid', doc }), logEl = h('div', { class: 'alert-log', doc });
  const sound = h('input', { type: 'checkbox', class: 'toggle', doc, title: 'Play a sound when an alert fires' }) as HTMLInputElement;
  sound.checked = alertSoundEnabled(); sound.addEventListener('change', () => { try { localStorage.setItem('tradedesk.desk.alertSound', sound.checked ? '1' : '0'); } catch { /* ignore */ } });
  const newBtn = h('button', { class: 'btn small primary', doc, onclick: () => menu(newBtn, [...Object.entries(KIND_LABEL).filter(([k]) => !CHART_KINDS.has(k)).map(([k, label]) => ({ label, action: () => void editAlert(ctx, doc, k) })),
    { separator: true }, { label: 'Drawing or study alerts: on a chart (drawing dialog → Alert…, right-click → Alert on a study…)', disabled: true }]) }, '+ New alert');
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
        h('td', { doc }, toggle), h('td', { doc }, h('b', { doc }, r.market.split('|')[1].split(':')[1]), r.market.startsWith('sim|') ? h('span', { class: 'dim', doc }, ' SIM') : r.market.startsWith('replay-') ? h('span', { class: 'dim', doc, title: 'Fires only while this replay plays (never for data a seek or step skips)' }, ' REPLAY ' + r.market.split('|')[0].slice(7)) : ''),
        h('td', { doc }, KIND_LABEL[r.kind] + ': ' + describeRule(r, ctx.stores.patterns)), h('td', { class: 'dim', doc }, r.repeat === 'once' ? 'once' : r.cooldownSec + 's'), h('td', { class: 'dim', doc }, r.note),
        h('td', { doc }, h('button', { class: 'icon-button', title: 'Delete alert', doc, onclick: (e: MouseEvent) => { e.stopPropagation(); void ctx.conn.request('alert-delete', { id: r.id }); } }, icon('trash', '', doc)))));
    }
    if (!ctx.stores.alertRules.length) rulesEl.append(h('tr', { doc }, h('td', { colSpan: 6, class: 'dim', doc }, 'No alerts. Create one here, or right-click a chart → "Alert when price crosses here".')));
    logEl.replaceChildren(...ctx.stores.alertLog.slice().reverse().slice(0, 200).map(e => h('div', { class: 'alert-row clickable', title: 'Click for the full event record', doc, onclick: () => void showEvent(e, doc) },
      h('span', { class: 'dim', doc }, new Date(e.firedAt).toLocaleTimeString()), h('span', { doc, style: { color: t.alertLine } }, '●'), h('span', { doc }, e.message + (e.note ? ' — ' + e.note : '')))));
  };
  const off = ctx.stores.onAlerts(render), offPatterns = ctx.stores.onPatterns(render); render();
  if (ctx.stores.alertRules.some(r => r.kind === 'pattern')) void ctx.stores.loadPatterns(); // names for pattern alerts
  return { element: root, kind: 'alerts', state: () => state, dispose: () => { off(); offPatterns(); } };
}

/**
 * The first desk window (or tab) to see a fired alert plays its sound; the others stay quiet (localStorage holds the last
 * 50 event ids). Without storage every window plays it.
 */
export function claimAlertSound(id: string): boolean {
  try { const k = 'tradedesk.desk.alertSounded', seen: string[] = JSON.parse(localStorage.getItem(k) || '[]'); if (seen.includes(id)) return false; seen.push(id); localStorage.setItem(k, JSON.stringify(seen.slice(-50))); return true; }
  catch { return true; }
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

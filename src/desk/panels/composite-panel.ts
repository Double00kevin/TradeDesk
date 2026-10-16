// Composite volume profile panel (PROJECT F09.04 / E03): choose sessions (or ETH/RTH segments) and custom time
// ranges of one market, see one profile with POC / value area and separately kept sell, buy and unknown-side
// volume, and what each selection is missing. Calculation: src/desk/composite.ts (one profile definition shared
// with every other profile). The data is loaded on request and kept as loaded (Load again to include newer
// trading); a replay that moves back before the loaded position clears it. Settings are kept with the workspace.

import { h, toast } from '../ui';
import { theme } from '../theme';
import { formatTick } from '../../core/instrument.mjs';
import { marketBinding } from './market-panel';
import { BarBuilder, historyBars, type Bar } from '../bars';
import { replayRewound, type ReplayPosition } from '../backtest';
import { composite, sessionsOf, readSettings, parseRange, groupRows, compositeCsv, MAX_RANGES, type Composite, type CompositeSettings } from '../composite';
import { anchorText } from '../../core/vwap.mjs';
import { download } from './backtest-panel';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

export function createCompositePanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel composite-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const read = readSettings(state.composite);
  const settings: CompositeSettings = read.settings;
  const save = () => { state.composite = structuredClone(settings); };
  save();
  let store: MarketStore | null = null;
  // The loaded data: one-minute bars (history before the session tape, then the tape), frozen when loaded.
  let loaded: { market: string; bars: Bar[]; at: number; replayAt: ReplayPosition | null; exchange: string; inst: any; history: string } | null = null;
  let result: Composite | null = null, loadTicket = 0;

  const modeSel = h('select', { doc, class: 'cp-mode', title: 'What a session is' }, h('option', { value: 'eth', doc }, 'Sessions: trading days (ETH)'), h('option', { value: 'rth', doc }, 'Sessions: overnight / regular / after close')) as HTMLSelectElement;
  modeSel.value = settings.mode;
  const daysIn = h('input', { type: 'number', min: 0, max: 60, step: 1, value: String(settings.days), class: 'cp-days', style: { width: '52px' }, title: 'Days of minute history with volume profile before the session tape (live/simulated markets); 0 = session tape only', doc }) as HTMLInputElement;
  const vaIn = h('input', { type: 'number', min: 50, max: 95, step: 1, value: String(Math.round(settings.valueArea * 100)), class: 'cp-va', style: { width: '52px' }, title: 'Value area, % of the composite volume', doc }) as HTMLInputElement;
  const rowIn = h('input', { type: 'number', min: 1, max: 1000, step: 1, value: String(settings.rowTicks), class: 'cp-rows', style: { width: '52px' }, title: 'Ticks per drawn row (drawing only: POC and value area are found per tick)', doc }) as HTMLInputElement;
  const loadBtn = h('button', { class: 'btn small primary cp-load', doc, onclick: () => void load() }, 'Load');
  const dataLine = h('div', { class: 'dim cp-data', doc });
  const sessionBox = h('div', { class: 'cp-sessions', doc }), rangeBox = h('div', { class: 'cp-ranges', doc });
  const fromIn = h('input', { type: 'text', class: 'pe-text cp-from', placeholder: 'YYYY-MM-DD HH:MM', size: 17, title: 'Range start in exchange time', doc }) as HTMLInputElement;
  const toIn = h('input', { type: 'text', class: 'pe-text cp-to', placeholder: 'YYYY-MM-DD HH:MM', size: 17, title: 'Range end (exclusive) in exchange time', doc }) as HTMLInputElement;
  const summary = h('div', { class: 'cp-summary', doc }), coverage = h('div', { class: 'cp-coverage', doc }), canvas = h('canvas', { class: 'cp-canvas', doc }) as HTMLCanvasElement;
  const table = h('div', { class: 'cp-table', doc });
  const problems = h('div', { class: 'cp-problems', doc }, ...read.problems.map(p => h('div', { class: 'warn', doc }, 'Saved settings: ' + p)));
  root.append(header, problems,
    h('div', { class: 'bt-controls', doc }, modeSel, h('label', { doc }, ' History days ', daysIn), loadBtn, h('label', { doc }, ' Value area % ', vaIn), h('label', { doc }, ' Ticks per row ', rowIn),
      h('button', { class: 'btn small outline cp-csv', title: 'Every price of the composite (tick level) with its sides, total, POC and value-area flags', doc, onclick: () => exportCsv() }, 'Export CSV')),
    dataLine,
    h('div', { class: 'pb-section-head', doc }, 'Sessions'), sessionBox,
    h('div', { class: 'pb-section-head', doc }, 'Custom ranges (exchange time, end exclusive)'), rangeBox,
    h('div', { class: 'bt-controls', doc }, fromIn, h('span', { class: 'dim', doc }, ' → '), toIn, h('button', { class: 'btn small outline cp-add', doc, onclick: () => addRange() }, 'Add range')),
    summary, coverage, canvas, table,
    h('p', { class: 'form-hint', doc }, 'Composite = every chosen one-minute bar once (a minute chosen twice counts once). POC/value area use the desk\'s one profile definition; sell, buy and unknown-side volume are kept separately. Volume without price detail is left out and reported. Settings are kept with the workspace; the data is as loaded — Load again for newer trading.'));

  let offStore: (() => void) | null = null, autoLoad = '';
  const binding = marketBinding(ctx, state, doc, header, s => {
    // Any change of market identity (to another market, or to none / one not ready yet) drops what was loaded and
    // invalidates a load still in progress: its result belongs to the previous market and is never shown here.
    const changed = (s?.id ?? null) !== (store?.id ?? null);
    store = s; offStore?.(); offStore = null;
    if (changed) { loadTicket++; if (loaded) { loaded = null; result = null; } render(); }
    // Load once when the instrument becomes ready (later loads only on request: the data stays as loaded).
    if (s && !loaded) { const tryLoad = () => { if (s.ready && autoLoad !== s.id) { autoLoad = s.id; void load(); } }; offStore = s.onChange(tryLoad); tryLoad(); }
  }, title, 'Composite profile');
  const timer = setInterval(() => { // a replay moving back before the loaded position: what was loaded includes its future
    if (loaded && store && store.id === loaded.market && replayRewound(loaded, store.replayAt)) {
      const at = loaded.replayAt!; loaded = null; result = null; render();
      dataLine.replaceChildren(h('span', { class: 'warn cp-replay-back', doc }, 'The replay moved back before the position this data was loaded at (message ' + at.lines + '): the composite was cleared. Load again.'));
    }
  }, 1000);

  modeSel.addEventListener('change', () => { settings.mode = modeSel.value as any; settings.sessions = []; save(); recompute(); });
  daysIn.addEventListener('change', () => { const d = Number(daysIn.value); if (Number.isInteger(d) && d >= 0 && d <= 60) { settings.days = d; save(); } else { daysIn.value = String(settings.days); toast('History days: a whole number 0–60.', 'warn', doc); } });
  vaIn.addEventListener('change', () => { const v = Number(vaIn.value); if (Number.isFinite(v) && v >= 50 && v <= 95) { settings.valueArea = v / 100; save(); recompute(); } else { vaIn.value = String(Math.round(settings.valueArea * 100)); toast('Value area: 50–95 %.', 'warn', doc); } });
  rowIn.addEventListener('change', () => { const v = Number(rowIn.value); if (Number.isInteger(v) && v >= 1 && v <= 1000) { settings.rowTicks = v; save(); render(); } else { rowIn.value = String(settings.rowTicks); toast('Ticks per row: 1–1000.', 'warn', doc); } });

  function addRange() {
    if (settings.ranges.length >= MAX_RANGES) { toast('At most ' + MAX_RANGES + ' ranges.', 'warn', doc); return; }
    const r = { from: fromIn.value.trim(), to: toIn.value.trim() }, ex = loaded?.exchange || store?.inst?.exchange;
    if (ex) { const p = parseRange(r, String(ex)); if (p.error) { toast('Range not added: ' + p.error, 'warn', doc); return; } }
    settings.ranges.push(r); save(); fromIn.value = ''; toIn.value = ''; recompute();
  }
  /** Load the market's one-minute bars now: the session tape (read before any waiting) and, for live/simulated markets, minute history before it. */
  async function load() {
    const s = store; if (!s?.ready) { dataLine.textContent = 'Waiting for the instrument…'; return; }
    const ticket = ++loadTicket, market = s.id, sessionStart = s.sessionStart, inst = { ...s.inst }, replayAt = s.replayAt ? { ...s.replayAt } : null;
    const b = new BarBuilder({ kind: 'time', seconds: 60 }, sessionStart); b.update(s.tape);
    const live = b.bars, first = live.length ? live[0].start : Infinity, days = settings.days;
    dataLine.textContent = 'Loading…';
    let bars = live, history = 'session tape only';
    if (days > 0 && !market.startsWith('replay-')) {
      const end = Math.floor(sessionStart / 1e6), start = end - days * 86400;
      try {
        const r: any = await ctx.conn.request('bars', { id: market, type: 'minute', period: 1, start, end, profile: true }, 300000);
        bars = historyBars(r.rows || [], inst.tickSize, 60, sessionStart).filter(x => x.start < first).concat(live);
        history = days + ' day(s) of minute history requested, ' + (bars.length - live.length) + ' minute(s) received';
      } catch (e) { history = 'minute history not available (' + (e as Error).message + '): session tape only'; }
    } else if (market.startsWith('replay-')) history = 'replay tape only (no history is added to a replay)';
    if (ticket !== loadTicket || store?.id !== market) return; // another load, a market change or disposal since: not shown
    loaded = { market, bars, at: Date.now(), replayAt, exchange: String(inst.exchange), inst, history };
    recompute();
  }
  function recompute() { result = loaded ? composite(loaded.bars, settings, loaded.exchange) : null; render(); }
  function render() {
    const L = loaded, c = result;
    if (!L) { if (!dataLine.querySelector('.cp-replay-back')) dataLine.textContent = !store ? 'Choose an instrument.' : !store.ready ? 'Waiting for the instrument…' : 'No data loaded yet: press Load.'; sessionBox.replaceChildren(); rangeBox.replaceChildren(); summary.replaceChildren(); coverage.replaceChildren(); table.replaceChildren(); drawCanvas(); return; }
    const fmt = (us: number | null) => us == null ? '—' : anchorText(us, L.exchange);
    dataLine.textContent = 'Data: ' + L.bars.length + ' one-minute bars, ' + fmt(L.bars[0]?.start ?? null) + ' to ' + fmt(L.bars.length ? L.bars[L.bars.length - 1].start + 60e6 : null) + ' (exchange time) · ' + L.history + ' · loaded ' + new Date(L.at).toLocaleTimeString() + (L.replayAt ? ' · replay message ' + L.replayAt.lines : '');
    const sessions = sessionsOf(L.bars, L.exchange, settings.mode), chosen = new Set(settings.sessions);
    const missingKeys = settings.sessions.filter(k => !sessions.some(s => s.key === k));
    sessionBox.replaceChildren(...sessions.map(s => {
      const cb = h('input', { type: 'checkbox', class: 'cp-session', 'data-key': String(s.key), doc }) as HTMLInputElement; cb.checked = chosen.has(s.key);
      cb.addEventListener('change', () => { settings.sessions = cb.checked ? [...new Set([...settings.sessions, s.key])].sort((a, b) => a - b) : settings.sessions.filter(k => k !== s.key); save(); recompute(); });
      return h('label', { class: 'cp-session-row', doc }, cb, ' ' + s.label + ' · ' + s.bars.length + ' min · ' + s.volume.toLocaleString() + ' contracts' + (s.noPrice ? ' · ' + s.noPrice + ' min without price detail' : '') + (s.noSides ? ' · ' + s.noSides + ' min without sides' : ''));
    }), ...missingKeys.map(k => h('div', { class: 'warn cp-session-missing', doc }, 'Selected, not in the loaded data: ' + (c?.selections.find(x => x.kind === 'session' && x.fromUs === k * 1000)?.label || new Date(k).toISOString()) + ' ',
      h('button', { class: 'btn small outline', doc, onclick: () => { settings.sessions = settings.sessions.filter(x => x !== k); save(); recompute(); } }, 'Remove'))));
    rangeBox.replaceChildren(...settings.ranges.map((r, i) => h('div', { class: 'cp-range-row', 'data-range': String(i), doc }, r.from + ' → ' + r.to + ' ',
      h('button', { class: 'btn small outline cp-range-remove', doc, onclick: () => { settings.ranges.splice(i, 1); save(); recompute(); } }, 'Remove'))));
    if (!c) return;
    const p = c.profile, price = (t: number | null) => t == null ? '—' : formatTick(L.inst, t), T = c.totals;
    summary.replaceChildren(!c.included.length ? h('div', { class: 'dim', doc }, 'Choose sessions or add ranges.') :
      h('div', { class: 'bt-stats', doc }, ...([['POC', price(p.poc)], ['Value area (' + Math.round(settings.valueArea * 100) + '%)', price(p.val) + ' – ' + price(p.vah)], ['Minutes', String(c.included.length)],
        ['Sell (at bid)', T.sell.toLocaleString()], ['Buy (at ask)', T.buy.toLocaleString()], ['Unknown side', T.unknown.toLocaleString()], ['Profile total', T.total.toLocaleString()]] as [string, string][])
        .map(([k, v]) => h('div', { class: 'bt-stat', 'data-stat': k, doc }, h('span', { class: 'dim', doc }, k), h('b', { doc }, v)))),
      ...(c.included.length ? [h('div', { class: 'dim cp-reconcile', doc }, 'Reconciled: sell + buy + unknown = ' + (T.sell + T.buy + T.unknown).toLocaleString() + ' = profile total; the chosen minutes traded ' + T.barsVolume.toLocaleString() + ' contracts, of which ' + T.noPriceVolume.toLocaleString() + ' had no price detail.')] : []));
    coverage.replaceChildren(...c.selections.map(sel => h('div', { class: 'cp-selection', 'data-kind': sel.kind, doc }, h('b', { doc }, sel.label), h('span', { class: 'dim', doc }, ' · ' + sel.bars + ' min · ' + sel.volume.toLocaleString() + ' contracts'),
      ...sel.notes.map(n => h('div', { class: (n.level === 'info' ? 'dim' : 'warn') + ' cp-note', 'data-level': n.level, doc }, (n.level === 'missing' ? 'Missing: ' : n.level === 'partial' ? 'Partial: ' : '') + n.text)))));
    const rows = groupRows(p, settings.rowTicks);
    table.replaceChildren(h('table', { class: 'grid cp-rows-table', doc }, h('tr', { doc }, ...['Price' + (settings.rowTicks > 1 ? ' (row)' : ''), 'Sell', 'Buy', 'Unknown', 'Total', ''].map(x => h('th', { doc }, x))),
      ...rows.slice(0, 400).map(r => h('tr', { doc, class: r.poc ? 'cp-poc' : r.inValue ? 'cp-va' : '' }, h('td', { doc }, settings.rowTicks > 1 ? price(r.lo) + ' – ' + price(r.hi) : price(r.lo)),
        h('td', { doc }, String(r.sell)), h('td', { doc }, String(r.buy)), h('td', { doc }, String(r.unknown)), h('td', { doc }, String(r.sell + r.buy + r.unknown)), h('td', { class: 'dim', doc }, r.poc ? 'POC' : r.inValue ? 'VA' : '')))),
      ...(rows.length > 400 ? [h('div', { class: 'dim', doc }, 'First 400 of ' + rows.length + ' rows shown (Export CSV for all).')] : []));
    drawCanvas();
  }
  function drawCanvas() {
    const w = canvas.clientWidth, hh = canvas.clientHeight, c = result, g = canvas.getContext('2d'); if (!g || !w || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; canvas.width = w * dpr; canvas.height = hh * dpr;
    const t = theme(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = t.chartBg; g.fillRect(0, 0, w, hh);
    if (!c || !c.profile.rows.size) return;
    const rows = groupRows(c.profile, settings.rowTicks), n = rows.length, rh = Math.max(1, hh / n), max = Math.max(1, ...rows.map(r => r.sell + r.buy + r.unknown));
    rows.forEach((r, i) => { // sell | buy | unknown side by side in one bar per row; POC and value area marked
      const y = i * rh, scale = (w - 8) / max; let x = 4;
      for (const [v, color] of [[r.sell, t.profileSell], [r.buy, t.profileBuy], [r.unknown, t.textDim]] as [number, string][]) { g.globalAlpha = r.inValue || r.poc ? 0.95 : 0.45; g.fillStyle = color; g.fillRect(x, y, v * scale, Math.max(1, rh - 1)); x += v * scale; }
      if (r.poc) { g.globalAlpha = 1; g.strokeStyle = t.poc; g.lineWidth = 1.5; g.strokeRect(3, y, x - 3, Math.max(1, rh - 1)); }
    });
    g.globalAlpha = 1;
  }
  function exportCsv() {
    if (!result || !loaded || !result.included.length) { toast('Nothing to export: choose sessions or ranges.', 'warn', doc); return; }
    download(doc, 'composite-' + String(loaded.inst.symbol || 'profile') + '.csv', compositeCsv(result, t => formatTick(loaded!.inst, t)), 'text/csv');
  }
  render();
  return { element: root, kind: 'composite', state: () => ({ ...state, marketId: binding.id, link: binding.link, composite: structuredClone(settings) }),
    dispose: () => { clearInterval(timer); loadTicket++; offStore?.(); binding.dispose(); },
    setMarket: (id: string) => binding.setMarket(id), retarget: (id: string) => binding.retarget(id) };
}

// Time & sales (F10.01, F10.05; docs/TAPE.md#time-and-sales): newest prints first, raw or grouped into aggressive orders
// (by aggressor order id where the print carries one, else the same exchange time and side — each order row says which;
// docs/DEFINITIONS.md#td-order-grouping), with its TD execution structure in the detail line, every execution field the browser holds (source and placement time, price range,
// size, side, prints, back-filled / condition / late / cancelled / corrected / uncertain flags, a corrected print's
// original values), filters by size, side and kind, large orders highlighted or listed alone, pause with catch-up,
// scrolling back through the filtered history, and the instant tape speed with burst context in the header.

import { h, icon, dialog, form } from '../ui';
import { theme, rgba, sideColor, onTheme } from '../theme';
import { formatTick, formatVolume } from '../../core/instrument.mjs';
import { clockZone } from '../../core/clock.mjs';
import { tapeRows, rowNotes, metaText, SpeedIndex, instantSpeed, orderStructure, structureText } from '../../core/tapeflow.mjs';
import { attachShortcuts } from '../shortcuts';
import { marketBinding, frameLoop } from './market-panel';
import { renderInfo, type RenderInfo } from '../render-info';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

type TapeSettings = { aggregate: boolean; minSize: number; maxSize: number; big: number; bigOnly: boolean; buy: boolean; sell: boolean; unknown: boolean;
  condition: boolean; history: boolean; hideCancelled: boolean; timeZone: string; timeShown: 'source' | 'placed' | 'both'; speedUnit: 'prints' | 'contracts' | 'orders' };

export function readTapeSettings(state: any): TapeSettings {
  const n = (v: any, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);
  return { aggregate: state.aggregate ?? true, minSize: n(state.minSize, 1), maxSize: n(state.maxSize, 0), big: Math.max(1, n(state.big, 50)), bigOnly: Boolean(state.bigOnly),
    buy: state.buy !== false, sell: state.sell !== false, unknown: state.unknown !== false, condition: state.condition !== false, history: state.history !== false, hideCancelled: Boolean(state.hideCancelled),
    timeZone: ['exchange', 'local', 'UTC'].includes(state.timeZone) ? state.timeZone : 'exchange', timeShown: ['source', 'placed', 'both'].includes(state.timeShown) ? state.timeShown : 'source',
    speedUnit: ['prints', 'contracts', 'orders'].includes(state.speedUnit) ? state.speedUnit : 'prints' };
}

export function createTapePanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel tape-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const canvas = h('canvas', { class: 'tape-canvas', doc });
  root.append(header, h('div', { class: 'tape-area', doc }, canvas));
  let rendered: RenderInfo | null = null;
  let store: MarketStore | null = null, seen = '', cfg = readTapeSettings(state);
  // Pause: the view keeps the tape end it had (pausedEnd); scrolling (skip rows) pauses too. Catch up = back to the newest.
  let pausedEnd: number | null = null, pausedResets = -1, skip = 0, selected: number | null = null, lastNewest = -1, coalesced = 0;
  let speedIdx: SpeedIndex | null = null, speedKey = '', speed: ReturnType<typeof instantSpeed> | null = null;
  let drawnRows: { y: number; first: number }[] = [];
  const status = h('span', { class: 'tape-status dim', doc });
  const pauseBtn = h('button', { class: 'icon-button', title: 'Pause (the view stops; data keeps arriving)', doc, onclick: () => togglePause() }, icon('pause', '', doc));
  const latestBtn = h('button', { class: 'icon-button', title: 'Catch up: newest prints, resume', doc, onclick: () => catchUp() }, icon('latest', '', doc));
  header.append(status, h('span', { class: 'tb-spacer', doc }), pauseBtn, latestBtn, h('button', { class: 'icon-button', title: 'Filters and columns', doc, onclick: () => void settings() }, icon('settings', '', doc)));
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; seen = ''; catchUp(); speedIdx = null; }, title, 'Time & Sales');
  // Keyboard shortcuts (F19.04, src/desk/shortcuts.ts; ? lists them).
  const unshortcut = attachShortcuts('tape', root, {
    pause: () => togglePause(), catchUp: () => catchUp(),
    older: () => { if (!store?.ready) return; pause(); skip += 3; seen = ''; }, newer: () => { if (pausedEnd === null) return; skip = Math.max(0, skip - 3); seen = ''; },
    group: () => { cfg = readTapeSettings({ ...cfg, aggregate: !cfg.aggregate }); Object.assign(state, cfg); seen = ''; skip = 0; },
    bigOnly: () => { cfg = readTapeSettings({ ...cfg, bigOnly: !cfg.bigOnly }); Object.assign(state, cfg); seen = ''; skip = 0; },
    settings: () => void settings(),
  }, doc);
  function togglePause() { if (pausedEnd === null) pause(); else catchUp(); }
  function pause() { if (!store?.ready || pausedEnd !== null) return; pausedEnd = store.tape.length; pausedResets = store.resets; seen = ''; }
  function catchUp() { pausedEnd = null; skip = 0; seen = ''; }
  canvas.addEventListener('wheel', e => { e.preventDefault(); if (!store?.ready) return; if (e.deltaY < 0 && pausedEnd === null) return; pause(); skip = Math.max(0, skip + (e.deltaY > 0 ? 3 : -3)); seen = ''; }, { passive: false });
  canvas.addEventListener('click', e => { const y = e.offsetY, r = drawnRows.find(d => y >= d.y && y < d.y + 16); selected = r && r.first !== selected ? r.first : null; seen = ''; });
  async function settings() {
    const f = form([
      { key: 'aggregate', label: 'Group prints into aggressive orders', type: 'toggle', hint: 'By the aggressor order id where the print carries one (the newest 50,000 prints per market), otherwise by the same exchange time and side; the header and each row\'s detail say which. Prints without a side stay single.' },
      { key: 'minSize', label: 'Minimum size shown', type: 'number', min: 0, step: 1 }, { key: 'maxSize', label: 'Maximum size shown (0 = none)', type: 'number', min: 0, step: 1 },
      { key: 'big', label: 'Highlight orders ≥', type: 'number', min: 1, step: 1 }, { key: 'bigOnly', label: 'Big trades only (≥ the highlight size)', type: 'toggle' },
      { key: 'buy', label: 'Show buy-aggressor prints', type: 'toggle' }, { key: 'sell', label: 'Show sell-aggressor prints', type: 'toggle' }, { key: 'unknown', label: 'Show prints without an aggressor side', type: 'toggle' },
      { key: 'condition', label: 'Show condition trades (COND)', type: 'toggle' }, { key: 'history', label: 'Show back-filled history rows (HIST)', type: 'toggle' }, { key: 'hideCancelled', label: 'Hide cancelled prints (raw view)', type: 'toggle' },
      { key: 'timeShown', label: 'Time column', type: 'select', options: [['source', 'Exchange (source) time'], ['placed', 'Placement time (a late print: its previous print\'s time)'], ['both', 'Both']] },
      { key: 'timeZone', label: 'Time zone', type: 'select', options: [['exchange', 'Exchange'], ['local', 'Computer'], ['UTC', 'UTC']] },
      { key: 'speedUnit', label: 'Speed in the header', type: 'select', options: [['prints', 'Prints per second'], ['contracts', 'Contracts per second'], ['orders', 'Aggressive orders per second']] },
    ], cfg, doc);
    if (await dialog('Time & Sales', f.el, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) !== 'save') return;
    cfg = readTapeSettings({ ...cfg, ...(f.get() as any) }); Object.assign(state, cfg); seen = ''; skip = 0;
  }
  const offTheme = onTheme(() => { seen = ''; }); // a theme change repaints the list (a paused replay has no new print to trigger it)
  const stop = frameLoop(root, () => {
    const w = canvas.clientWidth, hgt = canvas.clientHeight; if (!w || !hgt) return;
    const s = store;
    if (s?.ready && pausedEnd !== null && s.resets !== pausedResets) { pausedEnd = Math.min(pausedEnd, s.tape.length); pausedResets = s.resets; } // resnapshot (correction / history): keep the position as far as it exists
    const v = [s?.tradesVersion ?? -1, s?.resets ?? -1, w, hgt, pausedEnd, skip, selected].join(':'); if (v === seen) return; seen = v;
    const dpr = (canvas.ownerDocument.defaultView || window).devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); }
    const g = canvas.getContext('2d')!, t = theme(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = t.panelBg; g.fillRect(0, 0, w, hgt);
    if (!s?.ready) { rendered = renderInfo(s, rendered); status.textContent = ''; return; }
    const tape = s.tape, FONT = '11px "Segoe UI", system-ui, sans-serif';
    // Display under load: the view redraws at most once per frame; every print stays in the data. When more prints arrived
    // since the last redraw than rows fit, the header says so.
    const rowH = 16, detailH = selected !== null ? 50 : 0, rows = Math.max(0, Math.floor((hgt - 18 - detailH) / rowH));
    if (lastNewest >= 0 && pausedEnd === null) coalesced = Math.max(0, tape.length - lastNewest); lastNewest = tape.length;
    // Instant speed at the data clock (the newest placement time), sampled every 250 ms of data time.
    if (!speedIdx || speedIdx.tape !== tape) speedIdx = new SpeedIndex(tape);
    const now = tape.length ? tape.time[tape.length - 1] : 0, key = cfg.speedUnit + ':' + tape.length + ':' + Math.floor(now / 250e3);
    if (key !== speedKey && tape.length) { speedKey = key; speed = instantSpeed(speedIdx, cfg.speedUnit, now, { sessionStartUs: s.sessionStart || -Infinity }); }
    const unit = { prints: 'prints', contracts: 'contracts', orders: 'orders' }[cfg.speedUnit];
    const minSize = cfg.bigOnly ? Math.max(cfg.minSize, cfg.big) : cfg.minSize;
    const end = pausedEnd ?? tape.length;
    const { rows: list } = tapeRows(tape, end, { group: cfg.aggregate ? 'order' : 'raw', minSize, maxSize: cfg.maxSize, sides: { buy: cfg.buy, sell: cfg.sell, unknown: cfg.unknown }, condition: cfg.condition, history: cfg.history, hideCancelled: cfg.hideCancelled || cfg.bigOnly, count: rows, skip });
    const parts = [speed ? `${speed.value.toFixed(0)} ${unit}/s` + (speed.warmingUp ? ' (burst: warming up)' : speed.burst ? ' · BURST ≥ p95 ' + speed.p95!.toFixed(0) : ' · p95 ' + speed.p95!.toFixed(0)) : ''];
    if (cfg.aggregate) { let id = 0, time = 0; for (const r of list) { if (r.grouping === 'id') id++; else if (r.grouping === 'time') time++; } // which grouping rule the shown order rows used
      if (id + time) parts.push(id && time ? `orders by id ${id} · by time+side ${time}` : id ? 'orders by aggressor id' : 'orders by time+side (no ids)'); }
    if (pausedEnd !== null) parts.push(`PAUSED · ${Math.max(0, tape.length - pausedEnd)} new print(s)` + (skip ? ` · scrolled back ${skip} row(s)` : ''));
    else if (coalesced > rows && rows > 0) parts.push(`${coalesced} prints since last redraw (display coalesced, none dropped)`);
    status.textContent = parts.filter(Boolean).join(' · '); status.title = status.textContent + '\n\nInstant speed: ' + unit + ' with exchange time in the last 1 s; burst = at or above the 95th percentile of the trailing 30 minutes (250 ms samples, this session).';
    pauseBtn.classList.toggle('active', pausedEnd !== null);
    g.font = FONT; g.textBaseline = 'middle';
    g.fillStyle = t.headerBg; g.fillRect(0, 0, w, 18); g.fillStyle = t.textDim;
    const both = cfg.timeShown === 'both', cols = (both ? [0.01, 0.30, 0.5, 0.68, 0.8] : [0.01, 0.27, 0.49, 0.68, 0.8]).map(f => f * w);
    [both ? 'Time (src / placed)' : cfg.timeShown === 'placed' ? 'Time (placed)' : 'Time', 'Price', 'Size', 'Side', 'Flags'].forEach((label, i) => g.fillText(label, cols[i] + 2, 9));
    const zone = cfg.timeZone, ex = s.inst.exchange, tm = (us: number) => clock(us / 1000, zone, ex);
    drawnRows = [];
    list.forEach((r, k) => {
      const y = 18 + k * rowH, cy = y + rowH / 2, color = sideColor(t, r.side, 'candleUp', 'candleDown'); // no aggressor reported: the semantic unknown colour (F19.05)
      if (r.first === selected) { g.fillStyle = rgba(t.crosshair, 0.25); g.fillRect(0, y, w, rowH); }
      else if (!r.cancelled && r.size >= cfg.big) { g.fillStyle = r.side > 0 ? t.askRange2 : r.side < 0 ? t.bidRange2 : rgba(t.unknown, 0.25); g.fillRect(0, y, w, rowH); } // no aggressor: unknown-colour highlight
      g.fillStyle = t.textDim;
      g.fillText(both ? tm(r.time) + (r.late ? ' / ' + tm(r.place).slice(-6) : '') : cfg.timeShown === 'placed' ? tm(r.place) : tm(r.time), cols[0] + 2, cy);
      g.fillStyle = color; g.fillText(formatTick(s.inst, r.tick) + (r.lo !== r.hi ? ' ↕' + (r.hi - r.lo) : ''), cols[1] + 2, cy);
      g.font = (!r.cancelled && r.size >= cfg.big ? 'bold ' : '') + FONT; g.fillText(formatVolume(r.size) + (r.prints > 1 ? ' (' + r.prints + ')' : ''), cols[2] + 2, cy); g.font = FONT;
      g.fillText(r.side > 0 ? 'BUY' : r.side < 0 ? 'SELL' : '—', cols[3] + 2, cy);
      g.fillStyle = t.textDim; g.fillText(rowNotes(r).join(' '), cols[4] + 2, cy);
      // Cancelled (busted) trades stay listed in the raw view, struck through; they count for nothing.
      if (r.cancelled) { g.strokeStyle = t.textDim; g.beginPath(); g.moveTo(cols[1], cy); g.lineTo(cols[4] - 4, cy); g.stroke(); }
      drawnRows.push({ y, first: r.first });
    });
    if (selected !== null) {
      // Detail of the selected row: every field the browser holds for it (order ids, receive time and condition text where the feed supplied them).
      const r = list.find(x => x.first === selected), y0 = hgt - detailH;
      g.fillStyle = t.headerBg; g.fillRect(0, y0, w, detailH); g.fillStyle = t.text;
      if (r) {
        const o = r.original, f = (k: number) => formatTick(s.inst, k);
        const l1 = `rows ${r.first}${r.last !== r.first ? '–' + r.last : ''} · exchange ${tm(r.time)}${r.late ? ' · LATE, placed at ' + tm(r.place) + ' (previous print)' : ''} · ${r.prints} print(s) ${f(r.lo)}${r.hi !== r.lo ? '–' + f(r.hi) : ''}`;
        const l2 = (o ? `original: ${f(o[1])} × ${formatVolume(o[2])} ${o[3] > 0 ? 'BUY' : o[3] < 0 ? 'SELL' : '—'}; ` : '') + (rowNotes(r).length ? rowNotes(r).join(' ') : 'no flags') + ' · ' + metaText(r.meta, tm);
        // Grouping rule and TD execution structure (DEFINITIONS #td-order-grouping, #td-execution-structure).
        const st = orderStructure(tape, r.first, r.last), l3 = structureText(r, st);
        g.fillText(l1, 4, y0 + 9); g.fillText(l2, 4, y0 + 25); g.fillText(l3, 4, y0 + 41);
        canvas.dataset.detail = JSON.stringify({ first: r.first, last: r.last, grouping: r.grouping, structure: st, text: [l1, l2, l3] }); // inspection hook
      } else g.fillText('Selected row scrolled out of view', 4, y0 + 9);
    }
    // shown: the drawn rows, newest first [source time, placement time, tick, size, side, prints, first index] (inspection hook, acceptance/flow).
    rendered = renderInfo(s, rendered, { rows: list.length, newest: end - 1, shown: list.map(r => [r.time, r.place, r.tick, r.size, r.side, r.prints, r.first]) });
  });
  return { element: root, kind: 'tape', state: () => ({ ...state, ...cfg, marketId: binding.id, link: binding.link }), dispose: () => { stop(); offTheme(); binding.dispose(); unshortcut(); }, setMarket: binding.setMarket, retarget: binding.retarget, rendered: () => rendered };
}

const fmt = new Map<string, Intl.DateTimeFormat>();
export function clock(ms: number, zone: string, exchange: string) {
  const tz = zone === 'UTC' ? 'UTC' : zone === 'local' ? undefined : clockZone(exchange);
  const key = tz || 'local'; let f = fmt.get(key);
  if (!f) fmt.set(key, f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }));
  return f.format(new Date(ms)) + '.' + String(Math.floor(ms % 1000)).padStart(3, '0');
}

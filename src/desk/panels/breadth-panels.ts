// Watch panels: Regime, Anchors vs VWAP, Internals, Fear, Futures, Sectors, Themes, Macro and Mega-caps. Each is its own panel and works alone; all read the one
// breadth feed (breadth-feed.ts) and share one set of rule numbers, changed from any panel's settings button and saved by
// the desk server. The rules and their starting values are Kevin's (VISION.md, "Breadth defaults"). The panels show reads
// in coaching words; they never say what to do or what size to trade.

import { h, ICONS, dialog, form, toast, type Field } from '../ui';
import { subscribeBreadth, type BreadthSnapshot } from '../breadth-feed';
import type { DeskContext } from '../context';
import type { Panel } from './panel';
import { fundsFromText, fundsToText } from '../../core/rotation.mjs';

const CT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit' });
export const ctTime = (ms: number | null | undefined) => ms ? CT.format(new Date(ms)) + ' CT' : 'no time';
const CT_SHORT = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Chicago', hour: 'numeric', minute: '2-digit', hour12: true });
/** Outside regular hours the prices are the session's close: "Closed · as of 3:00 PM CT (2026-11-11 session)". */
export const closedTag = (s: { closedAsOf?: number | null; session?: string | null }) => 'Closed' + (s.closedAsOf ? ' · as of ' + CT_SHORT.format(new Date(s.closedAsOf)) + ' CT' : '') + (s.session ? ' (' + s.session + ' session)' : '');
const signed = (v: number, digits = 0) => (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** Share volume in plain units: +13.97B, −820.4M. */
export function volumeText(v: number) { const a = Math.abs(v), sign = v > 0 ? '+' : v < 0 ? '−' : ''; return sign + (a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(1) + 'M' : a.toLocaleString('en-US')); }
export const COLOUR_WORD: Record<string, string> = { green: 'green', yellow: 'yellow', red: 'red', unknown: 'not known yet' };
export const READ_WORD: Record<string, string> = { bullish: 'Bullish', bearish: 'Bearish', mixed: 'Mixed', forming: 'Opening range forming', unknown: 'Not known yet' };
const READ_COLOUR: Record<string, string> = { bullish: 'green', bearish: 'red', mixed: 'yellow', forming: 'unknown', unknown: 'unknown' };

export const BREADTH_FIELDS: Field[] = [
  { key: 'smaDays', label: 'Daily regime: average (days)', type: 'number', min: 2, max: 30, step: 1 },
  { key: 'openingRangeMinutes', label: 'Opening range (minutes from 8:30 CT)', type: 'number', min: 1, max: 120, step: 1 },
  { key: 'anchorsGreen', label: 'Anchors, ES read: green at (of 7) or more', type: 'number', min: 1, max: 7, step: 1 },
  { key: 'anchorsRed', label: 'Anchors, ES read: red at or fewer', type: 'number', min: 0, max: 6, step: 1 },
  { key: 'nqWeight', label: 'NQ read: QQQ and SMH count this many times', type: 'number', min: 1, max: 5, step: 1 },
  { key: 'nqGreen', label: 'Anchors, NQ read: green at or more', type: 'number', min: 1, max: 17, step: 1 },
  { key: 'nqRed', label: 'Anchors, NQ read: red at or fewer', type: 'number', min: 0, max: 16, step: 1 },
  { key: 'lookbackMinutes', label: 'A/D and fear: compare with (minutes ago)', type: 'number', min: 1, max: 30, step: 1 },
  { key: 'staleSeconds', label: 'Show a number as stale after (seconds)', type: 'number', min: 5, max: 600, step: 1 },
];

type Draw = (s: BreadthSnapshot, doc: Document, repaint: () => void) => (Node | string | null)[];

/** A number with its source and time on hover; struck through and tagged when stale, flagged when Schwab sent a bad value. */
function value(doc: Document, s: BreadthSnapshot, cell: { value: number | null; time?: number | null; stale?: boolean; bad?: boolean } | null, text: (v: number) => string) {
  if (!cell || cell.value == null) return h('span', { class: 'breadth-num dim', doc, title: cell?.bad ? 'Schwab sent a value that is not a real number for this; it is not shown' : 'No value from Schwab yet' }, cell?.bad ? 'bad data' : '—');
  const age = cell.time ? Math.max(0, Math.round((s.at - cell.time) / 1000)) : null;
  const el = h('span', { class: 'breadth-num' + (cell.stale ? ' stale' : ''), doc, title: 'Schwab · ' + ctTime(cell.time) }, text(cell.value));
  return cell.stale && s.state === 'open' ? h('span', { doc }, el, h('span', { class: 'breadth-tag', doc }, 'stale' + (age != null ? ' ' + age + 's' : ''))) : el;
}
const plain = (doc: Document, v: number | null, text: (v: number) => string) => h('span', { class: 'breadth-num', doc }, v == null ? '—' : text(v));
const dot = (doc: Document, colour: string, label: string) => h('span', { class: 'breadth-check', doc, title: label + ': ' + (COLOUR_WORD[colour] || colour) }, h('span', { class: 'breadth-dot ' + colour, doc }), label);
const row = (doc: Document, ...cells: (Node | string | null)[]) => h('tr', { doc }, ...cells.map((c, i) => h(i ? 'td' : 'th', { doc }, c)));
const px = (v: number) => v.toFixed(2);

async function openSettings(ctx: DeskContext, s: BreadthSnapshot | null, doc: Document) {
  if (!s?.settings) { toast('Settings open once the first numbers have arrived.', 'warn', doc); return; }
  const f = form(BREADTH_FIELDS, s.settings, doc);
  const body = h('div', { doc }, f.el, h('p', { class: 'form-hint', doc }, 'These numbers are shared by the four watch panels (Regime, Anchors, Internals, Fear) and saved by the desk. VWAP always starts at the 8:30 CT open (regular hours).'));
  const choice = await dialog('Watch panel settings', body, [{ id: 'save', label: 'Save', kind: 'primary' }, { id: 'reset', label: 'Reset to defaults', kind: 'outline' }, { id: 'close', label: 'Cancel' }], doc);
  if (choice === 'close') return;
  try { await ctx.conn.request('breadth-settings', choice === 'reset' ? { reset: true } : { settings: f.get() }); toast(choice === 'reset' ? 'Back to the default settings.' : 'Settings saved.', 'info', doc); }
  catch (e) { toast('Settings not saved: ' + (e as Error).message, 'error', doc); }
}

/** The Futures panel's own settings: its two numbers only; reset puts just those two back. */
export const FUTURES_FIELDS: Field[] = [
  { key: 'futuresMinutes', label: 'Who is leading: move over the last (minutes)', type: 'number', min: 1, max: 30, step: 1 },
  { key: 'staleSeconds', label: 'Show a number as stale after (seconds)', type: 'number', min: 5, max: 600, step: 1 },
];
async function openFuturesSettings(ctx: DeskContext, s: BreadthSnapshot | null, doc: Document) {
  if (!s?.settings) { toast('Settings open once the first numbers have arrived.', 'warn', doc); return; }
  const f = form(FUTURES_FIELDS, s.settings, doc);
  const body = h('div', { doc }, f.el, h('p', { class: 'form-hint', doc }, 'Change is always measured from the prior settlement. The stale setting is shared with the other watch panels.'));
  const choice = await dialog('Futures panel settings', body, [{ id: 'save', label: 'Save', kind: 'primary' }, { id: 'reset', label: 'Reset to defaults', kind: 'outline' }, { id: 'close', label: 'Cancel' }], doc);
  if (choice === 'close') return;
  try { await ctx.conn.request('breadth-settings', { settings: choice === 'reset' ? { futuresMinutes: 15, staleSeconds: 20 } : f.get() }); toast(choice === 'reset' ? 'Back to the default settings.' : 'Settings saved.', 'info', doc); }
  catch (e) { toast('Settings not saved: ' + (e as Error).message, 'error', doc); }
}

type Extra = { settings?: (ctx: DeskContext, s: BreadthSnapshot | null, doc: Document) => Promise<void>; gearTitle?: string; where?: (s: BreadthSnapshot) => string; tools?: (doc: Document, repaint: () => void) => Node[] };
function watchPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void, kind: string, name: string, draw: Draw, extra: Extra = {}): Panel {
  const root = h('div', { class: 'panel breadth-panel', doc }), body = h('div', { class: 'breadth-body', doc }), foot = h('div', { class: 'breadth-foot', doc });
  let last: BreadthSnapshot | null = null;
  const gear = h('button', { class: 'icon-button', html: ICONS.settings, title: extra.gearTitle || 'Settings: the rule numbers (shared by the four watch panels)', doc, onclick: () => void (extra.settings || openSettings)(ctx, last, doc) });
  root.append(h('div', { class: 'panel-toolbar', doc }, h('span', { class: 'breadth-title', doc }, name), ...(extra.tools ? extra.tools(doc, () => paint()) : []), h('span', { class: 'tb-spacer', doc }), gear), body, foot);
  const paint = () => {
    if (!last) { body.replaceChildren(h('div', { class: 'dim breadth-wait', doc }, 'Waiting for the first numbers from Schwab…')); foot.textContent = ''; return; }
    const quiet = Date.now() - last.at > 5000; // the desk has stopped sending: every number on the panel is old
    root.classList.toggle('breadth-old', quiet || Boolean(last.error));
    const top = body.scrollTop;
    body.replaceChildren(...draw(last, doc, paint).filter(Boolean) as Node[]);
    body.scrollTop = top;
    const where = extra.where ? extra.where(last) : last.state === 'open' ? 'market open' : closedTag(last);
    foot.textContent = last.error ? 'NOT UPDATING: ' + last.error + '. Last numbers: ' + ctTime(last.at) : quiet ? 'NOT UPDATING: nothing from the desk for ' + Math.round((Date.now() - last.at) / 1000) + ' s' : 'Schwab · ' + ctTime(last.at) + ' · ' + where;
    foot.classList.toggle('warn', quiet || Boolean(last.error));
  };
  const off = subscribeBreadth(ctx, s => { last = s; paint(); });
  const win = doc.defaultView || window, timer = win.setInterval(paint, 2000);
  title(name); paint();
  return { element: root, kind, state: () => ({ ...state }), dispose: () => { off(); win.clearInterval(timer); } };
}

export function createRegimePanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return watchPanel(ctx, state, doc, title, 'regime', 'Regime', (s, d) => {
    const r = s.regime, read = (label: string, x: any) => h('div', { class: 'breadth-read', doc: d }, h('span', { class: 'dim', doc: d }, label), h('span', { class: 'breadth-badge ' + READ_COLOUR[x.read], doc: d }, READ_WORD[x.read] || x.read));
    const daily = r.daily.parts.map((p: any) => h('div', { class: 'dim breadth-detail', doc: d }, p.symbol + ' ' + (p.last == null ? '—' : px(p.last)) + ' · ' + s.settings.smaDays + '-day average ' + (p.average == null ? '—' : px(p.average)) + ' · yesterday ' + (p.prevLow == null ? '—' : px(p.prevLow) + ' to ' + px(p.prevHigh)) + ' · ' + (READ_WORD[p.read] || p.read).toLowerCase()));
    const intra = r.intraday.parts.map((p: any) => h('div', { class: 'dim breadth-detail', doc: d }, p.symbol + ' ' + (p.last == null ? '—' : px(p.last)) + ' · VWAP ' + (p.vwap == null ? '—' : px(p.vwap)) + ' · opening range ' + (p.rangeLow == null ? '—' : px(p.rangeLow) + ' to ' + px(p.rangeHigh)) + ' · ' + (READ_WORD[p.read] || p.read).toLowerCase()));
    const c = r.checks;
    return [read('Daily', r.daily), ...daily, read('Intraday', r.intraday), ...intra,
      r.note ? h('div', { class: 'breadth-note', doc: d }, r.note) : null,
      h('div', { class: 'panel-subhead', doc: d }, 'Three checks'),
      h('table', { class: 'breadth-table', doc: d },
        row(d, 'Anchors vs VWAP', dot(d, c.anchors.es, 'ES'), dot(d, c.anchors.nq, 'NQ')),
        row(d, 'A/D direction', dot(d, c.ad.es, 'ES'), dot(d, c.ad.nq, 'NQ')),
        row(d, 'Fear', dot(d, c.fear, c.fear === 'green' ? 'falling' : c.fear === 'red' ? 'rising' : c.fear === 'yellow' ? 'no clear direction' : 'not known yet'), ''))];
  });
}

export function createAnchorsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return watchPanel(ctx, state, doc, title, 'anchors', 'Anchors', (s, d) => {
    const a = s.anchors, table = h('table', { class: 'breadth-table', doc: d }, h('tr', { doc: d }, ...['', s.state === 'open' ? 'Last' : 'Close', 'VWAP', 'vs VWAP'].map(x => h('th', { doc: d }, x))));
    for (const r of a.rows) {
      const pct = r.last != null && r.vwap ? (r.last - r.vwap) / r.vwap * 100 : null;
      table.append(h('tr', { doc: d }, h('th', { doc: d }, r.symbol), h('td', { doc: d }, value(d, s, { value: r.last, time: r.time, stale: r.stale }, px)), h('td', { doc: d }, plain(d, r.vwap, px)),
        h('td', { class: r.above == null ? 'dim' : r.above ? 'breadth-up' : 'breadth-down', doc: d }, r.above == null ? '—' : (r.above ? '▲ above ' : '▼ below ') + (pct == null ? '' : signed(pct, 2) + '%'))));
    }
    return [h('div', { class: 'breadth-session', doc: d }, s.vwapFrom ? 'VWAP from the ' + ctTime(s.vwapFrom).replace(/:00 CT$/, ' CT') + ' open, regular hours only (session ' + s.session + ')' : 'VWAP starts at the 8:30 CT open (regular hours); waiting for the first minute of the session'), table,
      h('div', { class: 'breadth-reads', doc: d }, dot(d, a.reads.es.colour, 'ES read: ' + a.reads.es.count + ' of ' + a.reads.es.of + ' above'), dot(d, a.reads.nq.colour, 'NQ read: ' + a.reads.nq.count + ' of ' + a.reads.nq.of + ' (QQQ and SMH count ' + s.settings.nqWeight + '×)'))];
  });
}

export function createInternalsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return watchPanel(ctx, state, doc, title, 'internals', 'Internals', (s, d) => {
    const i = s.internals, whole = (v: number) => signed(Math.round(v)), mins = s.settings.lookbackMinutes;
    return [h('table', { class: 'breadth-table', doc: d }, h('tr', { doc: d }, ...['', 'NYSE', 'Nasdaq'].map(x => h('th', { doc: d }, x))),
      row(d, 'TICK', value(d, s, i.tick, whole), value(d, s, i.tickQ, whole)),
      row(d, 'Cumulative TICK', plain(d, i.tickCum, whole), h('span', { class: 'dim', doc: d, title: 'Schwab gives Nasdaq TICK history for today only; not added up here yet' }, '—')),
      row(d, 'ADD (advancers − decliners)', value(d, s, i.addN, whole), value(d, s, i.addQ, whole)),
      row(d, 'ADD ' + mins + ' min ago', plain(d, i.ad.es.ago, whole), plain(d, i.ad.nq.ago, whole)),
      row(d, 'VOLD (up − down volume)', value(d, s, i.voldN, volumeText), value(d, s, i.voldQ, volumeText)),
      row(d, 'TRIN', value(d, s, i.trinN, px), value(d, s, i.trinQ, px))),
    h('div', { class: 'breadth-reads', doc: d }, dot(d, i.ad.es.colour, 'A/D for ES (NYSE)'), dot(d, i.ad.nq.colour, 'A/D for NQ (Nasdaq)')),
    h('div', { class: 'dim breadth-detail', doc: d }, 'Cumulative TICK adds each minute\'s closing TICK since the 8:30 CT open.')];
  });
}

export function createFearPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return watchPanel(ctx, state, doc, title, 'fear', 'Fear', (s, d) => {
    const f = s.fear, t = f.term, mins = s.settings.lookbackMinutes;
    const termEl = !t ? h('span', { class: 'dim', doc: d }, '—') : h('span', { class: t.state === 'contango' ? 'breadth-up' : t.state === 'backwardation' ? 'breadth-down' : '', doc: d, title: 'Contango: the 3-month VIX is above the 30-day VIX (the usual calm state). Backwardation: it is below (stress now).' }, t.state + ' ' + signed(t.gap, 2));
    return [h('table', { class: 'breadth-table', doc: d },
      row(d, 'VIX', value(d, s, f.vix, px), dot(d, f.colour, f.colour === 'green' ? 'falling' : f.colour === 'red' ? 'rising' : f.colour === 'yellow' ? 'no clear direction' : 'not known yet')),
      row(d, 'VIX today\'s open', plain(d, f.vixOpen, px), ''),
      row(d, 'VIX ' + mins + ' min ago', plain(d, f.vixAgo, px), ''),
      row(d, 'VXN (Nasdaq)', value(d, s, f.vxn, px), ''),
      row(d, 'Term structure', termEl, h('span', { class: 'dim', doc: d }, 'VIX against VIX3M')),
      row(d, 'VIX9D · VIX3M', h('span', { doc: d }, value(d, s, f.vix9d, px), ' · ', value(d, s, f.vix3m, px)), ''))];
  });
}

const FUT_DIGITS: Record<string, number> = { ES: 2, NQ: 2, RTY: 1, YM: 0 };
const futPrice = (root: string, v: number) => v.toLocaleString('en-US', { minimumFractionDigits: FUT_DIGITS[root] ?? 2, maximumFractionDigits: FUT_DIGITS[root] ?? 2 });
/** How a ratio is labelled: live in regular hours, else the close it was frozen at. */
export function ratioTag(r: { mode: string; at?: number | null; session?: string | null }) {
  return r.mode === 'live' ? 'live' : r.mode === 'close' ? 'as of the ' + (r.at ? CT_SHORT.format(new Date(r.at)) + ' CT' : '') + ' close' + (r.session ? ' (' + r.session + ' session)' : '') : 'waiting for the close prices';
}

export function createFuturesPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return watchPanel(ctx, state, doc, title, 'futures', 'Futures', (s, d) => {
    const f = s.futures; if (!f) return [h('div', { class: 'dim breadth-wait', doc: d }, 'Waiting for the futures numbers from Schwab…')];
    const mark = (text: string, cls: string) => h('span', { class: 'breadth-mark ' + cls, doc: d }, text);
    // Rounded first, so a move too small to show reads 0.00%, not −0.00%.
    const pct = (raw: number | null) => { if (raw == null) return h('span', { class: 'dim', doc: d }, '—'); const v = Math.round(raw * 100) / 100 || 0; return h('span', { class: v > 0 ? 'breadth-up' : v < 0 ? 'breadth-down' : '', doc: d }, signed(v, 2) + '%'); };
    const table = h('table', { class: 'breadth-table', doc: d }, h('tr', { doc: d }, ...['', 'Last', 'Change', '%', 'Day rank', f.minutes + ' min'].map(x => h('th', { doc: d }, x))));
    for (const r of f.rows) {
      table.append(h('tr', { doc: d },
        h('th', { doc: d, title: r.settle == null ? 'No prior settlement from Schwab yet' : 'Prior settlement ' + futPrice(r.root, r.settle) }, r.contract || r.root),
        h('td', { doc: d }, value(d, { ...s, state: f.trading ? 'open' : 'closed' }, { value: r.last, time: r.time, stale: r.stale }, v => futPrice(r.root, v))),
        h('td', { class: r.change == null ? 'dim' : r.change > 0 ? 'breadth-up' : r.change < 0 ? 'breadth-down' : '', doc: d }, r.change == null ? '—' : signed(r.change, FUT_DIGITS[r.root] ?? 2)),
        h('td', { doc: d }, pct(r.pct)),
        h('td', { doc: d }, r.rank == null ? '—' : String(r.rank), r.root === f.strongest ? mark('strongest', 'up') : r.root === f.weakest ? mark('weakest', 'down') : null),
        h('td', { doc: d, title: r.ago == null ? 'No price from ' + f.minutes + ' minutes ago yet' : f.minutes + ' minutes ago: ' + futPrice(r.root, r.ago) }, pct(r.pctRecent), r.root === f.leading ? mark('leading', 'up') : r.root === f.lagging ? mark('lagging', 'down') : null)));
    }
    const ratios = h('table', { class: 'breadth-table', doc: d });
    for (const r of f.ratios) {
      ratios.append(h('tr', { doc: d }, h('th', { doc: d }, r.future + ' ÷ ' + r.etf),
        h('td', { doc: d }, value(d, s, { value: r.ratio, time: r.at, stale: r.stale }, v => v.toFixed(4))),
        h('td', { class: 'dim', doc: d }, r.ratio == null ? '' : futPrice(r.future, r.futurePrice) + ' ÷ ' + px(r.etfPrice)),
        h('td', { class: 'dim', doc: d }, ratioTag(r))));
    }
    return [h('div', { class: 'breadth-session', doc: d }, 'Change from the prior settlement' + (f.settlement === 'pending' ? ' (new settlement not in yet)' : '')), table,
      h('div', { class: 'panel-subhead', doc: d }, 'Conversion ratios'), ratios,
      ...f.words.map((w: string) => h('div', { class: 'breadth-note', doc: d }, w)),
      ...f.notes.map((n: string) => h('div', { class: 'dim breadth-detail', doc: d }, n))];
  }, { settings: openFuturesSettings, gearTitle: 'Settings: the Futures panel\'s numbers',
    where: s => (s.futures?.trading ? 'futures trading' : 'futures not trading') + ' · ' + (s.state === 'open' ? 'stock market open: ratios live' : 'stock market closed: ratios frozen at the close') });
}

// Sectors and Themes: one fund per sector or theme, ranked by today's change. Rules: src/core/rotation.mjs.
type Board = 'sectors' | 'themes' | 'megacaps';
const BOARD_NAME: Record<Board, string> = { sectors: 'Sectors', themes: 'Themes', megacaps: 'Mega-caps' };
const THEME_VIEWS: [string, string][] = [['short', 'Top and bottom 5'], ['all', 'All, ranked'], ['groups', 'By group']];

async function openRotationSettings(which: Board, ctx: DeskContext, s: BreadthSnapshot | null, doc: Document) {
  const b = which === 'megacaps' ? s?.megacaps : s?.rotation?.[which]; if (!s?.settings || !b) { toast('Settings open once the first numbers have arrived.', 'warn', doc); return; }
  const thing = which === 'megacaps' ? 'stock' : 'fund';
  const f = form([{ key: 'rotationMinutes', label: 'Gaining or fading: move over the last (minutes)', type: 'number', min: 1, max: 30, step: 1 }], s.settings, doc);
  const box = h('textarea', { class: 'breadth-funds', rows: Math.min(18, b.funds.length + 2), spellcheck: 'false', doc }) as HTMLTextAreaElement; box.value = fundsToText(b.funds);
  const body = h('div', { doc }, f.el, h('div', { class: 'form-label', doc }, 'The ' + thing + 's, one per line: SYMBOL | Name' + (which === 'themes' ? ' | Group' : '')), box,
    h('p', { class: 'form-hint', doc }, 'Stock and ETF symbols only, up to 40. A line the desk cannot read is left out. The minutes setting is shared by Sectors, Themes and Mega-caps. Measured against ' + b.benchmark.symbol + '.'));
  const choice = await dialog(BOARD_NAME[which] + ' panel settings', body, [{ id: 'save', label: 'Save', kind: 'primary' }, { id: 'reset', label: 'Reset to the starting list', kind: 'outline' }, { id: 'close', label: 'Cancel' }], doc);
  if (choice === 'close') return;
  try {
    await ctx.conn.request('breadth-settings', { settings: choice === 'reset' ? { rotationMinutes: 15, [which]: null } : { ...f.get(), [which]: fundsFromText(box.value) } });
    toast(choice === 'reset' ? 'Back to the starting list.' : 'Settings saved. A new ' + thing + ' fills in over the next minute.', 'info', doc);
  } catch (e) { toast('Settings not saved: ' + (e as Error).message, 'error', doc); }
}

function rotationPanel(which: Board, ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return watchPanel(ctx, state, doc, title, which, BOARD_NAME[which], (s, d) => {
    const b = s.rotation?.[which]; if (!b) return [h('div', { class: 'dim breadth-wait', doc: d }, 'Waiting for the first numbers from Schwab…')];
    const bench = b.benchmark.symbol, view = which === 'themes' ? (THEME_VIEWS.some(v => v[0] === state.view) ? state.view : 'short') : 'all';
    // Rounded first, so a move too small to show reads 0.00%, not −0.00%.
    const pct = (raw: number | null) => { if (raw == null) return h('span', { class: 'dim', doc: d }, '—'); const v = Math.round(raw * 100) / 100 || 0; return h('span', { class: v > 0 ? 'breadth-up' : v < 0 ? 'breadth-down' : '', doc: d }, signed(v, 2) + '%'); };
    const table = h('table', { class: 'breadth-table breadth-rank', doc: d }, h('tr', { doc: d }, ...['', s.state === 'open' ? 'Last' : 'Close', 'Today', 'vs ' + bench, 'vs VWAP', b.minutes + ' min'].map(x => h('th', { doc: d }, x))));
    const line = (r: any) => h('tr', { doc: d },
      h('th', { doc: d, title: r.symbol + (r.prev == null ? '' : ' · close before: ' + px(r.prev)) }, h('span', { class: 'breadth-fund', doc: d }, r.label), h('span', { class: 'dim breadth-sym', doc: d }, r.symbol),
        r.thin ? h('span', { class: 'breadth-tag', doc: d, title: 'Thinly traded: minutes pass without a trade, so the VWAP and ' + b.minutes + '-minute numbers jump around. Trust the day number more.' }, 'thin') : null),
      h('td', { doc: d }, value(d, s, { value: r.last, time: r.time, stale: r.stale }, px)),
      h('td', { doc: d }, pct(r.pct)), h('td', { doc: d }, pct(r.rel)),
      h('td', { class: r.above == null ? 'dim' : r.above ? 'breadth-up' : 'breadth-down', doc: d, title: r.vwap == null ? 'VWAP not read yet' : 'VWAP ' + px(r.vwap) }, r.above == null ? '—' : (r.above ? '▲ ' : '▼ ') + (r.vsVwap == null ? '' : signed(Math.round(r.vsVwap * 100) / 100 || 0, 2) + '%')),
      h('td', { doc: d, title: r.ago == null ? 'No price from ' + b.minutes + ' minutes ago yet' : b.minutes + ' minutes ago: ' + px(r.ago) }, pct(r.pctRecent)));
    const gap = (text: string) => h('tr', { class: 'breadth-gap', doc: d }, h('td', { colspan: '6', doc: d }, text));
    const rows: any[] = b.rows;
    if (view === 'groups') {
      for (const g of b.groups) {
        table.append(h('tr', { class: 'breadth-group', doc: d }, h('th', { doc: d }, g.name), h('td', { doc: d }, ''), h('td', { doc: d }, pct(g.pct)), h('td', { doc: d }, pct(g.rel)), h('td', { colspan: '2', class: 'dim', doc: d }, 'average of ' + g.symbols.length)));
        for (const r of rows.filter(x => x.group === g.name)) table.append(line(r));
      }
      const loose = rows.filter(x => !x.group); if (loose.length) { table.append(gap('No group')); for (const r of loose) table.append(line(r)); }
    } else {
      const ranked = rows.filter(r => r.rank != null);
      if (view === 'short' && ranked.length > 10) { for (const r of ranked.slice(0, 5)) table.append(line(r)); table.append(gap('… ' + (rows.length - 10) + ' more in between …')); for (const r of ranked.slice(-5)) table.append(line(r)); }
      else for (const r of rows) table.append(line(r));
    }
    return [...b.words.map((w: string) => h('div', { class: 'breadth-note', doc: d }, w)),
      h('div', { class: 'breadth-session', doc: d }, bench + ' ', pct(b.benchmark.pct), ' today · VWAP from the 8:30 CT open, regular hours only'), table];
  }, { settings: (c, s, d) => openRotationSettings(which, c, s, d), gearTitle: 'Settings: the ' + BOARD_NAME[which] + ' fund list',
    // The view buttons live in the toolbar, not the body: the body is redrawn every second, and a button replaced mid-click loses the click.
    tools: which !== 'themes' ? undefined : (d, repaint) => {
      const current = () => THEME_VIEWS.some(v => v[0] === state.view) ? state.view : 'short';
      const buttons = THEME_VIEWS.map(([id, label]) => h('button', { class: 'breadth-view' + (id === current() ? ' on' : ''), doc: d, onclick: () => { state.view = id; buttons.forEach((b, i) => b.classList.toggle('on', THEME_VIEWS[i][0] === id)); repaint(); } }, label));
      return [h('span', { class: 'breadth-views', doc: d }, ...buttons)];
    } });
}
export const createSectorsPanel = (ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel => rotationPanel('sectors', ctx, state, doc, title);
export const createThemesPanel = (ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel => rotationPanel('themes', ctx, state, doc, title);

// Macro: rates, the dollar, commodities, bitcoin and credit, with one read in words. Rules: src/core/macro.mjs.
export const MACRO_FIELDS: Field[] = [
  { key: 'macroMinutes', label: 'Rising or falling now: move over the last (minutes)', type: 'number', min: 1, max: 30, step: 1 },
  { key: 'macroMovePct', label: 'A move smaller than this % over those minutes is flat', type: 'number', min: 0, max: 1, step: 0.01 },
  { key: 'macroMoveYield', label: '…and for a yield, smaller than this many hundredths of a percent', type: 'number', min: 0, max: 10, step: 0.1 },
  { key: 'macroHoldSeconds', label: 'A new read must hold this many seconds before it is shown (0 = at once)', type: 'number', min: 0, max: 300, step: 1 },
  { key: 'creditHygPct', label: 'Credit not confirming: junk bonds (HYG) down this % or more', type: 'number', min: 0.01, max: 5, step: 0.01 },
  { key: 'creditQqqPct', label: '…while QQQ is up this % or more', type: 'number', min: 0.01, max: 5, step: 0.01 },
];
async function openMacroSettings(ctx: DeskContext, s: BreadthSnapshot | null, doc: Document) {
  if (!s?.settings) { toast('Settings open once the first numbers have arrived.', 'warn', doc); return; }
  const f = form(MACRO_FIELDS, s.settings, doc);
  const body = h('div', { doc }, f.el, h('p', { class: 'form-hint', doc }, 'Headwind: the 10-year yield and the dollar are both up today and both rising over these minutes. Tailwind: both down and falling. A move too small to count is flat, and flat gives Mixed (0 = any move counts). Oil, gold and bitcoin are context only. The credit check runs in regular stock hours only.'));
  const choice = await dialog('Macro panel settings', body, [{ id: 'save', label: 'Save', kind: 'primary' }, { id: 'reset', label: 'Reset to defaults', kind: 'outline' }, { id: 'close', label: 'Cancel' }], doc);
  if (choice === 'close') return;
  try { await ctx.conn.request('breadth-settings', { settings: choice === 'reset' ? { macroMinutes: 15, macroMovePct: 0.02, macroMoveYield: 0.5, macroHoldSeconds: 30, creditHygPct: 0.1, creditQqqPct: 0.1 } : f.get() }); toast(choice === 'reset' ? 'Back to the default settings.' : 'Settings saved.', 'info', doc); }
  catch (e) { toast('Settings not saved: ' + (e as Error).message, 'error', doc); }
}
const MACRO_DIGITS: Record<string, number> = { oil: 2, gold: 1, bitcoin: 0 };
const READ_BADGE: Record<string, [string, string]> = { headwind: ['Headwind', 'red'], tailwind: ['Tailwind', 'green'], mixed: ['Mixed', 'yellow'], unknown: ['No read yet', 'unknown'] };

export function createMacroPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return watchPanel(ctx, state, doc, title, 'macro', 'Macro', (s, d) => {
    const m = s.macro; if (!m) return [h('div', { class: 'dim breadth-wait', doc: d }, 'Waiting for the macro numbers from Schwab…')];
    const dash = () => h('span', { class: 'dim', doc: d }, '—'), cls = (v: number | null) => v == null ? 'dim' : v > 0 ? 'breadth-up' : v < 0 ? 'breadth-down' : '';
    // Rounded first, so a move too small to show reads 0.00, not −0.00.
    const round = (raw: number, digits: number) => { const k = 10 ** digits; return Math.round(raw * k) / k || 0; };
    const move = (r: any, raw: number | null, dir: number | null) => {
      if (raw == null) return dash();
      if (r.mode === 'future') return h('span', { class: 'dim', doc: d, title: 'The future\'s own move. The row\'s direction is the opposite.' }, 'future ' + signed(round(raw, 2), 2) + '%');
      return r.unit === 'yield' ? h('span', { class: cls(dir), doc: d, title: 'In hundredths of a percent: the yield moved ' + signed(round(raw / 100, 3), 3) }, signed(round(raw, 1), 1))
        : h('span', { class: cls(dir), doc: d }, signed(round(raw, 2), 2) + '%');
    };
    const arrow = (dir: number | null, words: [string, string, string]) => dir == null ? dash() : h('span', { class: cls(dir), doc: d }, dir > 0 ? '▲ ' + words[0] : dir < 0 ? '▼ ' + words[1] : words[2]);
    const table = h('table', { class: 'breadth-table', doc: d }, h('tr', { doc: d }, ...['', 'Last', 'Today', m.minutes + ' min', 'Direction'].map(x => h('th', { doc: d }, x))));
    for (const r of m.rows) {
      const text = (v: number) => r.unit === 'yield' ? v.toFixed(3) + '%' : v.toLocaleString('en-US', { minimumFractionDigits: MACRO_DIGITS[r.key] ?? 2, maximumFractionDigits: MACRO_DIGITS[r.key] ?? 2 });
      const baseWord = r.mode === 'future' || r.key in MACRO_DIGITS ? 'prior settlement' : 'close before';
      table.append(h('tr', { doc: d },
        h('th', { doc: d, title: r.source + (r.base == null ? '' : ' · ' + baseWord + ': ' + (r.mode === 'future' ? String(r.base) : text(r.base))) }, h('span', { class: 'breadth-fund', doc: d }, r.label), h('span', { class: 'dim breadth-sym', doc: d }, r.source),
          r.tag ? h('span', { class: 'breadth-tag', doc: d }, r.tag) : null),
        h('td', { doc: d }, r.mode === 'future' ? dash() : value(d, { ...s, state: r.mode === 'live' ? 'open' : 'closed' }, { value: r.value, time: r.time, stale: r.stale }, text)),
        h('td', { doc: d }, move(r, r.change, r.day)),
        h('td', { doc: d }, move(r, r.recent, r.now)),
        h('td', { doc: d }, arrow(r.day, ['up today', 'down today', 'flat today']), r.now == null ? null : ' · ', r.now == null ? null : arrow(r.now, ['rising', 'falling', 'flat']))));
    }
    const [word, colour] = READ_BADGE[m.read.state] || READ_BADGE.unknown;
    return [h('div', { class: 'breadth-read', doc: d }, h('span', { class: 'dim', doc: d }, 'Rates and dollar'), h('span', { class: 'breadth-badge ' + colour, doc: d }, word), m.read.changing ? h('span', { class: 'breadth-tag', doc: d, title: 'The rows already point to a different read. It is shown once it has held for ' + m.holdSeconds + ' seconds.' }, 'may be changing') : null),
      ...m.words.map((w: string) => h('div', { class: 'breadth-note', doc: d }, w)),
      h('div', { class: 'breadth-session', doc: d }, 'Yields: change in hundredths of a percent (+11 = the yield rose 0.11). Everything else in %. Futures from the prior settlement.'), table,
      ...m.notes.map((n: string) => h('div', { class: 'dim breadth-detail', doc: d }, n))];
  }, { settings: openMacroSettings, gearTitle: 'Settings: the Macro panel\'s numbers',
    where: s => s.state === 'open' ? 'stock market open' : 'stock market closed: yield and dollar read from futures, flipped' });
}

// Mega-caps: the biggest stocks against QQQ, with one read in words (broad or narrow). Rules: src/core/megacaps.mjs.
const MEGA_BADGE: Record<string, [string, string]> = { 'broad-up': ['Broad', 'green'], 'broad-down': ['Broad', 'red'], narrow: ['Narrow', 'yellow'], holding: ['Holding up', 'yellow'], flat: ['Flat', 'unknown'], unknown: ['No read yet', 'unknown'] };

export function createMegacapsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  return watchPanel(ctx, state, doc, title, 'megacaps', 'Mega-caps', (s, d) => {
    const b = s.megacaps; if (!b) return [h('div', { class: 'dim breadth-wait', doc: d }, 'Waiting for the first numbers from Schwab…')];
    // Rounded first, so a move too small to show reads 0.00%, not −0.00%.
    const pct = (raw: number | null) => { if (raw == null) return h('span', { class: 'dim', doc: d }, '—'); const v = Math.round(raw * 100) / 100 || 0; return h('span', { class: v > 0 ? 'breadth-up' : v < 0 ? 'breadth-down' : '', doc: d }, signed(v, 2) + '%'); };
    const ext = b.ext, extName = ext ? ext.when[0].toUpperCase() + ext.when.slice(1) : '';
    const extCell = (x: any) => h('td', { doc: d, title: x ? 'Last trade ' + px(x.last) + ' at ' + ctTime(x.time) + ', against the ' + px(x.base) + ' close' : 'No ' + (ext?.when || '') + ' trade seen' }, pct(x ? x.pct : null));
    const heads = ['', s.state === 'open' ? 'Last' : 'Close', 'Today', 'vs QQQ', 'vs VWAP', b.minutes + ' min', ...(ext ? [extName] : [])];
    const table = h('table', { class: 'breadth-table breadth-rank', doc: d }, h('tr', { doc: d }, ...heads.map(x => h('th', { doc: d }, x))));
    for (const r of b.rows as any[]) {
      table.append(h('tr', { doc: d },
        h('th', { doc: d, title: r.symbol + (r.prev == null ? '' : ' · close before: ' + px(r.prev)) }, h('span', { class: 'breadth-fund', doc: d }, r.label), h('span', { class: 'dim breadth-sym', doc: d }, r.symbol)),
        h('td', { doc: d }, value(d, s, { value: r.last, time: r.time, stale: r.stale }, px)),
        h('td', { doc: d }, pct(r.pct)), h('td', { doc: d }, pct(r.rel)),
        h('td', { class: r.above == null ? 'dim' : r.above ? 'breadth-up' : 'breadth-down', doc: d, title: r.vwap == null ? 'VWAP not read yet' : 'VWAP ' + px(r.vwap) }, r.above == null ? '—' : (r.above ? '▲ ' : '▼ ') + (r.vsVwap == null ? '' : signed(Math.round(r.vsVwap * 100) / 100 || 0, 2) + '%')),
        h('td', { doc: d, title: r.ago == null ? 'No price from ' + b.minutes + ' minutes ago yet' : b.minutes + ' minutes ago: ' + px(r.ago) }, pct(r.pctRecent)),
        ext ? extCell(r.ext) : null));
    }
    const [word, colour] = MEGA_BADGE[b.read.state] || MEGA_BADGE.unknown;
    return [h('div', { class: 'breadth-read', doc: d }, h('span', { class: 'dim', doc: d }, 'Mega-caps and QQQ'), h('span', { class: 'breadth-badge ' + colour, doc: d }, word)),
      ...b.words.map((w: string) => h('div', { class: 'breadth-note', doc: d }, w)),
      h('div', { class: 'breadth-session', doc: d }, 'QQQ ', pct(b.benchmark.pct), s.state === 'open' ? ' today' : ' on the day', ext ? ' · ' + ext.when + ' ' : null, ext ? pct(ext.qqq ? ext.qqq.pct : null) : null, ext ? ' (as of ' + CT_SHORT.format(new Date(ext.asOf)) + ' CT)' : null, ' · VWAP from the 8:30 CT open, regular hours only'), table,
      h('div', { class: 'dim breadth-detail', doc: d }, 'Every stock counts once, whatever its size in the index. Narrow: QQQ is up but fewer than half of these are.')];
  }, { settings: (c, s, d) => openRotationSettings('megacaps', c, s, d), gearTitle: 'Settings: the Mega-caps stock list' });
}

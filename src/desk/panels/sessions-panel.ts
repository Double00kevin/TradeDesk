// Sessions, calendar and rolls panel (sessions step 10b: F18.01–F18.04, F07.03 roll transforms; rules in
// docs/SESSIONS.md). For the linked instrument: its market state now (F18.02), the exchange calendar's coverage, sources
// and coming holidays/early closes (F18.01), custom session segments for a chosen trade date (F18.03), the roll calendar
// with the chosen rule and a labelled continuous series built from the actual contracts' daily bars (rolls, F07.03), and
// the user's corporate-actions table with an adjusted daily history for stocks (F18.04). Analysis only.

import { h, toast } from '../ui';
import { marketBinding, frameLoop } from './market-panel';
import { deskCalendar } from '../calendar-install';
import { marketStateOf, storeClockMs, stateText, STATE_CLASS } from '../market-state';
import { exchangeClock, tradingDate, sessionKey } from '../../core/session.mjs';
import { SESSION_PRESETS, readDefinition, segmentWindows } from '../../core/calendar-sessions.mjs';
import { rollCalendar, defaultRollRule, ruleText, buildContinuous, rollByActivity, CONTINUOUS_MODES } from '../../core/roll.mjs';
import { readActions, adjustBars } from '../../core/corporate-actions.mjs';
import { shiftDate } from '../../core/calendar.mjs';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

const pad = (n: number) => String(n).padStart(2, '0');
const ACTIONS_KEY = 'tradedesk.desk.corporateActions';
export function loadActionsText(): string { try { return localStorage.getItem(ACTIONS_KEY) || '[]'; } catch { return '[]'; } }
function saveActionsText(t: string) { try { localStorage.setItem(ACTIONS_KEY, t); } catch { /* storage blocked */ } }

/** Daily bar rows of the 'bars' request → { t, date, o, h, l, c, v }. */
export function dailyFromRows(rows: any[]): { t: number; date: string; o: number; h: number; l: number; c: number; v: number }[] {
  return (rows || []).filter(r => r && r[6] != null).map(r => ({ t: Math.floor(r[4] / 1000), date: new Date(Math.floor(r[4] / 1000) + 12 * 3600e3).toISOString().slice(0, 10), o: r[6], h: r[7], l: r[8], c: r[9], v: r[10] }));
}

export function createSessionsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel sessions-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc }), body = h('div', { class: 'sessions-body', doc });
  root.append(header, body);
  state.segments ??= SESSION_PRESETS['cme-globex'].segments.map(s => s.name + ', ' + s.from + ', ' + s.to).join('\n');
  state.mode ??= 'back'; state.rule ??= 'default';
  let store: MarketStore | null = null, lastKey = '', lastDraw = 0;
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; lastKey = ''; }, title, 'Sessions & rolls');

  const stateBox = h('div', { class: 'sessions-state', doc }), calBox = h('div', { doc }), segBox = h('div', { doc }), rollBox = h('div', { doc }), seriesBox = h('div', { doc }), actBox = h('div', { doc });
  const section = (t: string, ...kids: Node[]) => h('section', { class: 'sessions-section', doc }, h('h4', { doc }, t), ...kids);
  // Custom sessions (F18.03)
  const presetSel = h('select', { doc, title: 'Load a TradeDesk preset' }, h('option', { value: '', doc }, 'Preset…'), ...Object.entries(SESSION_PRESETS).map(([k, p]) => h('option', { value: k, doc }, p.name)));
  const zoneIn = h('input', { doc, value: state.zone || '', placeholder: 'zone (blank: the exchange zone)', size: 18 }) as HTMLInputElement;
  const segText = h('textarea', { doc, rows: 4, cols: 34, title: 'One segment per line: name, HH:MM, HH:MM (exchange time unless a zone is given)' }) as HTMLTextAreaElement; segText.value = state.segments;
  const dateIn = h('input', { doc, type: 'date', value: state.segDate || '' }) as HTMLInputElement;
  presetSel.addEventListener('change', () => { const p: any = (SESSION_PRESETS as any)[presetSel.value]; if (!p) return; segText.value = p.segments.map((s: any) => s.name + ', ' + s.from + ', ' + s.to).join('\n'); zoneIn.value = p.zone || ''; presetSel.value = ''; changed(); });
  const changed = () => { state.segments = segText.value; state.zone = zoneIn.value.trim(); state.segDate = dateIn.value; lastKey = ''; };
  for (const el of [segText, zoneIn, dateIn]) el.addEventListener('change', changed);
  // Rolls
  const ruleSel = h('select', { doc }, ...[['default', 'TradeDesk default for the product'], ['cal8', '8 calendar days before expiry'], ['bd5', '5 business days before expiry'], ['fnd2', '2 business days before first notice (est.)'], ['volume', 'Volume crossover (daily bars)']].map(([v, t]) => h('option', { value: v, doc }, t))) as HTMLSelectElement;
  ruleSel.value = state.rule; ruleSel.addEventListener('change', () => { state.rule = ruleSel.value; lastKey = ''; });
  const modeSel = h('select', { doc }, ...Object.entries(CONTINUOUS_MODES).map(([v, t]) => h('option', { value: v, doc }, t))) as HTMLSelectElement;
  modeSel.value = state.mode; modeSel.addEventListener('change', () => { state.mode = modeSel.value; });
  const buildBtn = h('button', { class: 'btn', doc, onclick: () => void buildSeries() }, 'Build continuous series (daily bars)');
  // Corporate actions (F18.04)
  const actText = h('textarea', { doc, rows: 3, cols: 34, title: 'JSON list: {"type":"split","symbol":"AAPL","exDate":"2020-08-31","ratio":4} · {"type":"dividend",…,"amount":0.25} · {"type":"symbol","oldSymbol":"FB","newSymbol":"META","exDate":"2022-06-09"}' }) as HTMLTextAreaElement;
  actText.value = loadActionsText();
  const divChk = h('input', { type: 'checkbox', doc }) as HTMLInputElement;
  const actBtn = h('button', { class: 'btn', doc, onclick: () => void adjustedHistory() }, 'Adjusted daily history');
  actText.addEventListener('change', () => { const r = readActions(safeJson(actText.value)); saveActionsText(actText.value); actOut.replaceChildren(h('p', { class: 'form-hint', doc }, r.actions.length + ' action(s) saved in this browser' + (r.problems.length ? '; ' + r.problems.join('; ') : ''))); });
  const actOut = h('div', { doc });
  body.append(section('Market state', stateBox), section('Exchange calendar', calBox),
    section('Custom session segments', h('div', { class: 'row', doc }, presetSel, zoneIn, dateIn), segText, segBox),
    section('Roll calendar', h('div', { class: 'row', doc }, ruleSel), rollBox),
    section('Continuous series', h('div', { class: 'row', doc }, modeSel, buildBtn), seriesBox),
    section('Corporate actions (stocks)', actText, h('label', { doc }, divChk, ' dividends'), actBtn, actOut, actBox));

  const inst = () => store?.inst as any;
  const rule = () => {
    const r = inst()?.root; switch (state.rule) {
      case 'cal8': return { kind: 'date', days: 8, unit: 'calendar', from: 'expiry' };
      case 'bd5': return { kind: 'date', days: 5, unit: 'business', from: 'expiry' };
      case 'fnd2': return { kind: 'date', days: 2, unit: 'business', from: 'first-notice' };
      case 'volume': return { ...defaultRollRule(r), volumeAfter: true };
      default: return defaultRollRule(r);
    }
  };
  const fmt = (ms: number | null | undefined) => { if (ms == null || !inst()) return '—'; const p = exchangeClock(inst().exchange, ms); return p.year + '-' + pad(p.month) + '-' + pad(p.day) + ' ' + pad(p.hour) + ':' + pad(p.minute); };
  const table = (head: string[], rows: (string | number)[][]) => h('table', { class: 'sessions-table', doc }, h('tr', { doc }, ...head.map(t => h('th', { doc }, t))), ...rows.map(r => h('tr', { doc }, ...r.map(c => h('td', { doc }, String(c))))));

  function draw() {
    const s = store, i = inst(); if (!s?.ready || !i) { stateBox.replaceChildren(h('p', { class: 'dim', doc }, 'Select an instrument.')); return; }
    const st = marketStateOf(s)!, ms = storeClockMs(s);
    stateBox.replaceChildren(h('div', { class: 'stat-row', doc }, h('span', { doc }, h('i', { class: 'dot ' + (STATE_CLASS[st.state] || 'off'), doc }), ' ' + i.symbol), h('b', { doc }, stateText(st))),
      ...([['Clock', fmt(ms) + (s.replayAt ? ' (replay position)' : ' (now)')], ['Trade date', st.tradeDate + (st.day.name ? ' · ' + st.day.name : '')], ['Session', fmt(st.sessionStart) + ' → ' + fmt(st.close) + (st.day.earlyClose ? ' (early close)' : '')], ['RTH', st.day.rth ? fmt(st.day.rth[0]) + ' → ' + fmt(st.day.rth[1]) : '—'], ['Next open', fmt(st.next)], ['Source', st.source + (s.stats?.marketMode ? ' · exchange mode "' + s.stats.marketMode + '"' : '')]] as [string, string][]).map(([k, v]) => h('div', { class: 'stat-row', doc }, h('span', { class: 'dim', doc }, k), h('b', { doc }, v))),
      ...st.notes.map(n => h('p', { class: 'form-hint', doc }, n)));
    const key = i.key + '|' + st.tradeDate + '|' + state.segments + '|' + state.zone + '|' + state.segDate + '|' + state.rule;
    if (key === lastKey) return; lastKey = key;
    // Calendar
    const g = deskCalendar.groupFor(i.exchange, i.root), up = deskCalendar.upcoming(i.exchange, i.root, shiftDate(st.tradeDate, -1), 8);
    calBox.replaceChildren(h('p', { doc }, deskCalendar.label + ' · ' + (g ? deskCalendar.groups[g.id].label + ' (' + g.basis + '), covered ' + deskCalendar.groups[g.id].starts + ' to ' + deskCalendar.groups[g.id].ends + ' — later dates: weekday table only, stated' : 'no calendar group for ' + i.exchange + ': weekday session table only')),
      up.length ? table(['Date', 'Day', 'Status', 'Times (exchange)', 'Basis'], up.map((e: any) => [e.date, e.name, e.status + (e.into ? ' → ' + e.into : ''), e.close ? 'close ' + e.close : e.haltFrom ? 'halt ' + e.haltFrom : e.status === 'merged' ? 'halt time not confirmed' : '', e.basis + (e.verified ? '' : ' (unconfirmed)')])) : h('p', { class: 'dim', doc }, 'No holidays or early closes listed from this date to the calendar end.'),
      h('p', { class: 'form-hint', doc }, 'Live exchange hours from a provider: not connected (interface only); past dates always use this table.'),
      h('details', { doc }, h('summary', { doc }, 'Sources (' + deskCalendar.sources.length + ')'), ...deskCalendar.sources.map((x: any) => h('div', { class: 'form-hint', doc }, x.title + ' — ' + x.kind + (x.retrieved ? ', retrieved ' + x.retrieved : '') + (x.url ? ' · ' + x.url : '')))));
    // Custom segments
    const def = readDefinition({ name: 'Custom', zone: state.zone || undefined, segments: String(state.segments).split('\n').map(l => l.split(',').map(x => x.trim())).filter(p => p[0]).map(([name, from, to]) => ({ name, from, to })) }, i.exchange);
    const date = state.segDate || st.tradeDate;
    if (!def.def) segBox.replaceChildren(...def.problems.map(p => h('p', { class: 'form-hint warn', doc }, p)));
    else { const w = segmentWindows(def.def, i.exchange, i.root, date, deskCalendar); segBox.replaceChildren(h('p', { class: 'dim', doc }, 'Trade date ' + date + (state.segDate ? '' : ' (current)') + ' · ' + def.def.zone), w.segments.length ? table(['Segment', 'From', 'To', 'Notes'], w.segments.map(x => [x.name, fmt(x.start), fmt(x.end), [x.clipped, ...x.notes].filter(Boolean).join('; ')])) : h('p', { class: 'dim', doc }, 'No segments on this date.'), ...[...def.problems, ...w.notes].map(n => h('p', { class: 'form-hint', doc }, n))); }
    // Roll calendar
    const r: any = rule();
    if (i.exchange === 'US' || !i.root) { rollBox.replaceChildren(h('p', { class: 'dim', doc }, 'Not a futures contract: no rolls.')); return; }
    const rc = rollCalendar(i.root, i.exchange, { from: shiftDate(st.tradeDate, -100), count: 6, rule: r.kind === 'date' ? r : null, cal: deskCalendar });
    rollBox.replaceChildren(h('p', { class: 'dim', doc }, 'Rule: ' + (state.rule === 'volume' ? ruleText({ kind: 'volume', confirm: 1 }) + ' — decided when the series is built; the dates below are the date rule (' + ruleText(r) + ')' : ruleText(r)) + (state.rule === 'default' ? ' (TradeDesk default)' : '')),
      table(['Contract', 'Last trading day (est.)', 'Anchor', 'Roll date → next', 'Calendar'], rc.rows.map((x: any) => [x.from + ' (' + x.fromLabel + ')', x.expiry, x.anchorName + ' ' + x.anchor, x.rollDate + ' → ' + x.to, x.calendarCovered ? 'covered' : 'weekdays only'])),
      ...rc.notes.map(n => h('p', { class: 'form-hint', doc }, n)));
  }

  async function buildSeries() {
    const i = inst(), s = store; if (!i || !s || i.exchange === 'US') { toast('Select a futures contract first', 'warn', doc); return; }
    const source = (binding.id || '').split('|')[0], ms = storeClockMs(s);
    const rc = rollCalendar(i.root, i.exchange, { from: shiftDate(tradingDate(sessionKey(i.exchange, i.root), ms), -380), count: 6, rule: rule().kind === 'date' ? rule() : defaultRollRule(i.root), cal: deskCalendar });
    const rows = rc.rows.filter((x: any) => x.rollDate <= tradingDate(sessionKey(i.exchange, i.root), ms)); // rolls up to the store's own clock only
    if (!rows.length) { seriesBox.replaceChildren(h('p', { class: 'dim', doc }, 'No roll inside the last year before ' + tradingDate(sessionKey(i.exchange, i.root), ms) + '.')); return; }
    const contracts = [rows[0].from, ...rows.map((x: any) => x.to)], end = Math.floor(ms / 1000), start = end - 400 * 86400;
    seriesBox.replaceChildren(h('p', { class: 'dim', doc }, 'Loading daily bars of ' + contracts.join(', ') + ' from ' + source + '…'));
    const bars: Record<string, any[]> = {};
    try {
      for (const c of contracts) { const r: any = await ctx.conn.request('bars', { id: source + '|' + i.exchange + ':' + c, type: 'daily', period: 1, start, end, startDate: new Date(start * 1000).toISOString().slice(0, 10), endDate: new Date(end * 1000).toISOString().slice(0, 10) }, 300000); bars[c] = dailyFromRows(r.rows).filter(b => b.t <= ms); }
    } catch (e) { seriesBox.replaceChildren(h('p', { class: 'form-hint warn', doc }, 'Daily bars could not be loaded: ' + (e as Error).message)); return; }
    let rolls = rows.map((x: any) => ({ from: x.from, to: x.to, at: deskCalendar.daySchedule(i.exchange, i.root, x.rollDate).open ?? Date.parse(x.rollDate + 'T00:00:00Z'), date: x.rollDate }));
    const extra: string[] = [];
    if (state.rule === 'volume') {
      const act = rollByActivity(contracts.flatMap(c => bars[c].map(b => ({ date: b.date, contract: c, volume: b.v }))), contracts, { field: 'volume', expiries: Object.fromEntries(rc.rows.map((x: any) => [x.from, x.expiry])), nextTradeDate: (d: string) => { let n = shiftDate(d, 1); for (let k = 0; k < 10 && deskCalendar.daySchedule(i.exchange, i.root, n).open == null; k++) n = shiftDate(n, 1); return n; } });
      rolls = act.rolls.filter(r => r.effective <= tradingDate(sessionKey(i.exchange, i.root), ms)).map(r => ({ from: r.from, to: r.to, at: deskCalendar.daySchedule(i.exchange, i.root, r.effective).open ?? Date.parse(r.effective + 'T00:00:00Z'), date: r.effective + ' (' + r.reason + ')' }));
      extra.push(...act.skipped.slice(0, 5).map(x => 'skipped ' + x));
    }
    const res: any = buildContinuous({ root: i.root, bars, rolls, mode: state.mode, tickSize: i.tickSize, untilMs: ms });
    if (res.error) { seriesBox.replaceChildren(h('p', { class: 'form-hint warn', doc }, res.error)); return; }
    const csv = 'date,contract,open,high,low,close,volume,adjusted\n' + res.bars.map((b: any) => [new Date(b.t).toISOString().slice(0, 10), b.contract, b.o, b.h, b.l, b.c, b.v, b.adjusted].join(',')).join('\n');
    const dl = h('a', { doc, href: URL.createObjectURL(new Blob(['# ' + res.label + '\n' + csv], { type: 'text/csv' })), download: 'TradeDesk-' + i.root + '-continuous-' + state.mode + '.csv' }, 'Download CSV');
    seriesBox.replaceChildren(h('p', { doc }, h('b', { doc }, res.label)),
      table(['Roll', 'Effective', 'Reference bar', 'From close', 'To close', 'Difference', 'Ratio'], res.adjustments.map((a: any) => [a.from + ' → ' + a.to, String(a.date), a.ref ? new Date(a.ref.t).toISOString().slice(0, 10) : '—', a.ref?.fromClose ?? '—', a.ref?.toClose ?? '—', a.diff ?? '—', a.ratio != null ? a.ratio.toFixed(6) : '—'])),
      table(['Date', 'Contract', 'Close', 'Volume'], res.bars.slice(-10).map((b: any) => [new Date(b.t).toISOString().slice(0, 10), b.contract + (b.adjusted ? ' (adj.)' : ''), +b.c.toFixed(6), b.v])),
      dl, ...[...res.notes, ...extra].map((n: string) => h('p', { class: 'form-hint', doc }, n)));
  }

  async function adjustedHistory() {
    const i = inst(), s = store; if (!i || !s || i.exchange !== 'US') { toast('Select a US stock or ETF first', 'warn', doc); return; }
    const r = readActions(safeJson(actText.value)), source = (binding.id || '').split('|')[0], ms = storeClockMs(s), end = Math.floor(ms / 1000), start = end - 3 * 365 * 86400;
    try {
      const rows: any = await ctx.conn.request('bars', { id: source + '|US:' + i.symbol, type: 'daily', period: 1, start, end, startDate: new Date(start * 1000).toISOString().slice(0, 10), endDate: new Date(end * 1000).toISOString().slice(0, 10) }, 300000);
      const daily = dailyFromRows(rows.rows).filter(b => b.t <= ms), adj = adjustBars(daily, i.symbol, r.actions, { splits: true, dividends: divChk.checked });
      actBox.replaceChildren(h('p', { doc }, adj.factors.length + ' adjustment(s) for ' + i.symbol + ' (original bars unchanged)'),
        table(['Date', 'Close', 'Adjusted close', 'Volume', 'Adjusted volume'], daily.slice(-8).map((b, k) => { const a = adj.bars[daily.length - Math.min(8, daily.length) + k]; return [b.date, b.c, +a.c.toFixed(6), b.v, a.v]; })),
        ...[...r.problems, ...adj.notes].map(n => h('p', { class: 'form-hint', doc }, n)));
    } catch (e) { actBox.replaceChildren(h('p', { class: 'form-hint warn', doc }, 'Daily bars could not be loaded: ' + (e as Error).message)); }
  }

  const stop = frameLoop(root, () => { if (Date.now() - lastDraw < 1000) return; lastDraw = Date.now(); draw(); });
  return { element: root, kind: 'sessions', state: () => ({ ...state, marketId: binding.id, link: binding.link }), dispose: () => { stop(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}
function safeJson(t: string) { try { return JSON.parse(t); } catch { return []; } }

// Watchlist, session statistics and connection/recorder panels (the replay panel is in replay-panel.ts).

import { marketStateOf, stateText } from '../market-state';
import { h, icon, toast, dialog, form } from '../ui';
import { theme } from '../theme';
import { budgetText } from '../tools-budget';
import { formatTick, formatVolume, parseFutureSymbol } from '../../core/instrument.mjs';
import { daysToExpiry, gammaOf } from './scanner-panels';
import { rowConfluence } from '../scanner-filter';
import { marketBinding, frameLoop } from './market-panel';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';
/** A number as plain decimal text (6J's tick 0.0000005, not 5e-7). */
const plainNumber = (n: any) => typeof n === 'number' && Number.isFinite(n) ? n.toLocaleString('en-US', { maximumFractionDigits: 20, useGrouping: false }) : String(n);
import { finishProfile } from '../studies';
import { sourceAlertText, sourceStatusText, bookStateText, sideBasisText, SOURCE_LABELS } from '../../core/source-status.mjs';
import { deskCalendar } from '../calendar-install';
import { windowMemoryText, windowHeapOver } from '../../core/window-memory.mjs';
import { auctionPrintsCached, sessionTotals, AUCTION_RULE_TEXT } from '../../core/auctions.mjs';

const fmtPrice = (m: any, tick: number | null) => tick == null ? '—' : formatTick({ tickSize: m.tickSize, priceDecimals: m.priceDecimals, display: m.display } as any, tick);

/** Watchlist of every subscribed instrument (live and simulated), recorded continuously. */
export function createWatchlistPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  title('Watchlist');
  const root = h('div', { class: 'panel watch-panel', doc });
  const table = h('table', { class: 'grid', doc });
  const groupSel = h('select', { doc, title: 'Link group to drive' }, ...['green', 'red', 'blue', 'yellow', 'purple', 'orange'].map(g => h('option', { value: g, doc }, 'Drive ' + g + ' group')));
  groupSel.value = state.link || 'green';
  groupSel.addEventListener('change', () => { state.link = groupSel.value; });
  root.append(h('div', { class: 'panel-toolbar', doc }, h('button', { class: 'btn small primary', doc, onclick: async () => { const id = await ctx.pickInstrument(doc); if (id) { await ctx.conn.request('watch', { id }).catch(e => toast(String(e.message), 'error', doc)); ctx.conn.send({ op: 'unwatch', id }); } } }, '+ Add instrument'), h('span', { class: 'tb-spacer', doc }), groupSel), h('div', { class: 'grid-wrap', doc }, table));
  const render = (status: any) => {
    const t = theme(), rows = (status?.markets || []).filter((m: any) => !m.id.startsWith('replay-'));
    table.replaceChildren(h('tr', { doc }, ...['Symbol', 'Source', 'Last', 'Chg', 'High', 'Low', 'Volume', 'Δ', 'Bid', 'Ask', 'Conf', 'Expires', 'Book', ''].map(x => h('th', { doc, title: x === 'Conf' ? 'Confluence nearest the last price (DEFINITIONS #watchlist-confluence): distance in ticks × distinct source types; ~ provisional' : undefined }, x))));
    for (const m of rows) {
      const chg = m.last != null && m.open != null ? m.last - m.open : null, source = m.id.split('|')[0];
      const tr = h('tr', { class: 'clickable', doc, onclick: () => ctx.setLinked(groupSel.value, m.id) },
        h('td', { doc, title: m.description }, h('b', { doc }, m.symbol), ' ', h('span', { class: 'dim', doc }, m.exchange)),
        h('td', { doc }, h('span', { class: 'source-badge ' + (source === 'sim' ? 'sim' : 'live'), doc }, source === 'rithmic' ? 'LIVE' : source === 'schwab' ? 'L1' : source === 'alpaca' ? 'ALPACA' : 'SIM')),
        h('td', { doc }, fmtPrice(m, m.last)),
        h('td', { doc, style: { color: chg == null ? '' : chg >= 0 ? t.candleUp : t.candleDown } }, chg == null ? '—' : (chg >= 0 ? '+' : '') + (chg * m.tickSize).toFixed(m.priceDecimals)),
        h('td', { doc }, fmtPrice(m, m.high)), h('td', { doc }, fmtPrice(m, m.low)), h('td', { doc }, formatVolume(m.volume)),
        h('td', { doc, style: { color: m.buy - m.sell >= 0 ? t.candleUp : t.candleDown } }, formatVolume(m.buy - m.sell)),
        h('td', { doc }, fmtPrice(m, m.bid)), h('td', { doc }, fmtPrice(m, m.ask)), confCell(m), expiryCell(m),
        h('td', { class: 'dim', doc }, m.book + (m.mbo === 'ready' ? '+MBO' : '')),
        h('td', { doc }, h('button', { class: 'icon-button', title: 'Remove (stops subscription and recording)', html: '', doc, onclick: (e: MouseEvent) => { e.stopPropagation(); if (confirm('Remove ' + m.symbol + ' from the desk? Recording for it stops.')) void ctx.conn.request('remove', { id: m.id }); } }, icon('close', '', doc))));
      table.append(tr);
    }
    if (!rows.length) table.append(h('tr', { doc }, h('td', { colSpan: 14, class: 'dim', doc }, 'No instruments yet — add one, or open a chart and pick a symbol.')));
  };
  /** Row confluence (DEFINITIONS #watchlist-confluence). */
  function confCell(m: any) { const c = rowConfluence(m, gammaOf(ctx, m)); return h('td', { class: 'watch-conf' + (c && !c.confirmed ? ' dim' : ''), doc, title: c ? c.members.join(', ') + ' at ' + fmtPrice(m, c.price) + (c.confirmed ? '' : ' (provisional)') : 'No level cluster of ≥ 3 source types within 4 ticks' }, c ? c.text : '—'); }
  /** Days to expiry; within 8 days a roll button resolves the exchange's current front month. */
  function expiryCell(m: any) {
    const days = daysToExpiry(m.expiration), cell = h('td', { doc, style: { color: days != null && days <= 8 ? theme().warn : '' } }, days == null ? '—' : days + 'd');
    if (days != null && days <= 8) cell.append(' ', h('button', { class: 'btn small outline', title: 'Find the next contract and show it in the linked panels', doc, onclick: (e: MouseEvent) => { e.stopPropagation(); void roll(m); } }, 'Roll'));
    return cell;
  }
  async function roll(m: any) {
    const [source] = m.id.split('|'), parsed = parseFutureSymbol(m.symbol);
    if (!parsed) { toast('Not a futures symbol: ' + m.symbol, 'warn', doc); return; }
    try {
      const r: any = await ctx.conn.request('resolve', { source, root: parsed.root, exchange: m.exchange }, 20000);
      if (!r.symbol || r.symbol === m.symbol) { toast(m.symbol + ' is still the active contract for ' + parsed.root + '.', 'info', doc); return; }
      const next = source + '|' + (r.exchange || m.exchange) + ':' + r.symbol;
      if (!confirm('Show ' + r.symbol + ' in the ' + groupSel.value + ' group? ' + m.symbol + ' stays subscribed until you remove it.')) return;
      await ctx.conn.request('watch', { id: next }); ctx.conn.send({ op: 'unwatch', id: next }); ctx.setLinked(groupSel.value, next);
    } catch (e) { toast('Roll lookup failed: ' + (e as Error).message, 'error', doc); }
  }
  const off = ctx.stores.onStatus(render);
  return { element: root, kind: 'watchlist', state: () => ({ ...state, link: groupSel.value }), dispose: () => off() };
}


/** Session statistics for the linked market. */
export function createStatsPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel stats-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc }); const body = h('div', { class: 'stats-body', doc });
  root.append(header, body);
  let store: MarketStore | null = null, seen = -1, lastDraw = 0;
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; seen = -1; }, title, 'Session stats');
  // Auction prints (F18.02, docs/SESSIONS.md#auction-prints): included by default (the store's totals, unchanged); excluded →
  // the session's totals, VWAP and profile are recounted from the tape without them. The rule is TradeDesk's (no feed flag).
  const auctionSel = h('select', { doc, class: 'stats-auctions', title: AUCTION_RULE_TEXT, onchange: () => { state.auctions = auctionSel.value; seen = -1; lastDraw = 0; } },
    h('option', { value: 'include', doc }, 'Auction prints: include'), h('option', { value: 'exclude', doc }, 'Auction prints: exclude')) as HTMLSelectElement;
  auctionSel.value = state.auctions === 'exclude' ? 'exclude' : 'include'; header.append(auctionSel);
  const stop = frameLoop(root, () => {
    const s = store; if (!s?.ready || (s.version === seen) || Date.now() - lastDraw < 500) return; seen = s.version; lastDraw = Date.now();
    // Current trading session only (the store restarts these at each session open).
    const t = theme(), inst = s.inst, exclude = auctionSel.value === 'exclude';
    const ap = auctionPrintsCached(s.tape, inst.exchange, inst.root), apn = ap ? ap.count(s.session.index, s.tape.length - 1) : { prints: 0, volume: 0 };
    const recount = exclude && ap && apn.prints ? sessionTotals(s.tape, s.session.index, ap) : null;
    const ss = recount ? { ...s.session, ...recount.totals } : s.session;
    const prof = finishProfile(new Map([...(recount ? recount.profile : s.profile)].map(([k, r]) => [k, [r[0], r[1], r[2]] as [number, number, number]])), ss.volume);
    const auctionText = !ap?.available ? '— (no exchange calendar: not identified)' : formatVolume(apn.prints) + ' print(s) · ' + formatVolume(apn.volume) + ' contracts ' + (exclude ? 'excluded from volume, VWAP, profile and print rows' : 'included');
    const f = (x: number | null | undefined) => x == null || !isFinite(x) ? '—' : formatTick(inst, x);
    const delta = ss.buy - ss.sell;
    const sessionField = (field: 'open' | 'high' | 'low', fromPrints: number | null) => s.stats[field] != null ? f(s.stats[field]) : fromPrints != null ? f(fromPrints) + ' (prints)' : (s.stats.notCurrent || []).includes(field) ? '— (earlier session)' : '—';
    const items: [string, string, string?][] = [
      // Exchange values are shown only when their own timestamp places them in the current session
      // (server: Market.publishStats); otherwise the value from this session's prints is shown and labelled.
      ['Last', f(s.last)], ['Open', sessionField('open', ss.open)], ['High', sessionField('high', ss.high)], ['Low', sessionField('low', ss.low)], ['Settlement', s.stats.settle != null ? f(s.stats.settle) + (s.stats.settleDate ? ' (' + s.stats.settleDate + ')' : '') : '—'],
      ['Volume', formatVolume(ss.volume)], ['Exchange volume', s.stats.exchangeVolume != null ? formatVolume(s.stats.exchangeVolume) + (s.stats.exchangeVolumeSource === 'minute bars' ? (s.source === 'alpaca' ? ' (Alpaca minute bars, ' + (ctx.stores.status?.sources?.alpaca?.facts?.feed === 'sip' ? 'consolidated' : 'IEX exchange only') + ')' : ' (minute bars)') : '') : (s.stats.notCurrent || []).includes('exchangeVolume') ? '— (last value is from an earlier session)' : '—'], ['Buy volume', formatVolume(ss.buy), t.candleUp], ['Sell volume', formatVolume(ss.sell), t.candleDown],
      [s.sideBasis === 'inferred-quote-rule' ? 'Side not inferred' : 'No aggressor reported', formatVolume(ss.unknown)], ['Aggressor side', sideBasisText(s.sideBasis)], ['Auction prints (TradeDesk rule)', auctionText],
      ['Delta', (delta >= 0 ? '+' : '') + formatVolume(delta), delta >= 0 ? t.candleUp : t.candleDown], ['Trades', formatVolume(ss.trades)], ['Average trade', ss.trades ? (ss.volume / ss.trades).toFixed(2) : '—'], ['Largest print', formatVolume(ss.largest)],
      ['VWAP', ss.volume ? formatTick(inst, Math.round(ss.pv / ss.volume)) : '—'], ['POC', f(prof.poc)], ['Value area', prof.vah != null ? f(prof.val) + ' – ' + f(prof.vah) : '—'],
      ['Spread', s.bbo.bid != null && s.bbo.ask != null && s.bbo.ask >= s.bbo.bid ? (s.bbo.ask - s.bbo.bid) + ' tick(s) · ' + f(s.bbo.bid) + ' × ' + f(s.bbo.ask) : '— (bid or ask missing)'],
      ['Open interest', s.stats.openInterest != null ? formatVolume(s.stats.openInterest) : '—'], ['Market mode', s.stats.marketMode || '—'],
      ...((st => st ? [['Market state', stateText(st)] as [string, string], ['Trade date', st.tradeDate + (st.day.name ? ' · ' + st.day.name : '') + (st.day.earlyClose ? ' · early close ' + st.day.earlyClose : '') + (st.day.covered === 'after' ? ' · beyond the calendar end' : '')] as [string, string]] : [])(marketStateOf(s))),
      ['Book', bookStateText(s.bookState, s.bookRefused).replace(/^book /, '') + (s.mboState === 'ready' ? ' · MBO ready' : s.mboState !== 'empty' ? ' · MBO ' + s.mboState : '')], ['History', s.history + (s.historyAmbiguous ? ' · ' + s.historyAmbiguous + ' back-fill group(s) ambiguous' : '') + (s.historySideConflicts ? ' · ' + s.historySideConflicts + ' contract(s) with conflicting aggressor side' : '')],
      ...(s.replayAt || s.subscription.state === 'none' ? [] : [['Subscription', s.subscription.state + (s.subscription.reason ? ' (' + s.subscription.reason + ')' : '')] as [string, string]]),
      ...(s.sourceAlert ? [['Provider message', sourceAlertText(s.sourceAlert, s.source) + (s.sourceAlert.detail ? ' (' + s.sourceAlert.detail + ')' : '') + ' · at ' + new Date(s.sourceAlert.at).toLocaleString('en-US', { hour12: false })] as [string, string]] : []), // the source's service error about this instrument, with its time (server instrumentAlert)
      ['Trade corrections', correctionText(s.corrections)],
      ['Tick / point value', plainNumber(inst.tickSize) + ' / ' + plainNumber(inst.pointValue) + ' ' + inst.currency], ['Reference data', inst.source],
    ];
    body.replaceChildren(...items.map(([k, v, color]) => h('div', { class: 'stat-row', doc }, h('span', { class: 'dim', doc }, k), h('b', { doc, style: color ? { color } : {} }, v))));
  });
  return { element: root, kind: 'stats', state: () => ({ ...state, marketId: binding.id, link: binding.link }), dispose: () => { stop(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}

/** The Disconnect button stops Rithmic only (the hub's `disconnect` request names one source), and its label says so. */
export const DISCONNECT_LABEL = 'Disconnect Rithmic';
/** A source the desk is using or getting back: stopping it now loses live data and recording. */
const RUNNING = new Set(['connected', 'connecting', 'reconnecting', 'degraded']);
/**
 * The sources a dialog choice stops. "Disconnect Rithmic" stops Rithmic. Every button saves the settings first, and a
 * Schwab or Alpaca toggle switched off stops that source (DeskService, the `settings` case): the only click in this
 * dialog that stops Alpaca or Schwab (the 07:08 CT Alpaca stop on November 2, 2026 reads that way in the hub log, "operator
 * stop"). `settings`: the hub's current settings (ctx.conn.hello.settings); a toggle that already matches them stops nothing.
 */
export function sourcesStopped(choice: string, form: { schwab?: boolean; alpaca?: boolean }, settings: any): string[] {
  const out: string[] = [];
  if (choice === 'disconnect') out.push('rithmic');
  if (choice === 'save' || choice === 'connect' || choice === 'disconnect') {
    if (form.schwab === false && (settings?.schwab?.enabled ?? true)) out.push('schwab');
    if (form.alpaca === false && (settings?.alpaca?.enabled ?? true)) out.push('alpaca');
  }
  return out;
}
/**
 * The one question asked before a stop, or null when none is needed. Asked only for a source that is running (connected,
 * connecting, reconnecting or degraded) while its market is open by the exchange calendar — CME for Rithmic, US equities
 * for Schwab and Alpaca, in any phase (overnight, pre-market and post-market included: the feed and the recording are
 * live then too; a day the calendar does not know counts as open — asking is the harmless mistake). A source already
 * stopped, or a stop outside market hours, asks nothing. `title` names the dialog, `action` its stop button, `text` the question.
 */
export function stopQuestion(stops: string[], sources: any, marketOpen: (exchange: 'CME' | 'US') => boolean): { title: string; action: string; text: string } | null {
  const live = stops.filter(n => RUNNING.has(sources?.[n]?.state) && marketOpen(n === 'rithmic' ? 'CME' : 'US'));
  if (!live.length) return null;
  const names = live.map(n => (SOURCE_LABELS as Record<string, string>)[n] || n).join(' and '), one = live.length === 1;
  return { title: 'Stop ' + names + '?', action: 'Stop ' + names, text: 'Stop ' + names + ' now, while the market is open? ' + (one ? 'Its' : 'Their') + ' live data and recording stop until ' + (one ? 'it is' : 'they are') + ' connected again.' };
}
/** The calendar says the market is open at `ms`, or does not know the day (then the desk asks rather than stops a live feed unasked). */
export const marketOpenAt = (exchange: 'CME' | 'US', ms: number) => ['open', 'unknown'].includes(deskCalendar.marketState(exchange, null, ms).state);
const marketOpenNow = (exchange: 'CME' | 'US') => marketOpenAt(exchange, Date.now());
/**
 * The dialog's status lines, one per source the hub reports (Rithmic always; Schwab and Alpaca once the hub registered
 * them): the same facts as the top bar's chips, in the shared wording (sourceStatusText), the provider's own message apart.
 */
export function sourceStatusLines(sources: any): { source: string; label: string; status: string; alert: string }[] {
  const out: { source: string; label: string; status: string; alert: string }[] = [];
  for (const name of ['rithmic', 'schwab', 'alpaca'] as const) {
    const s = sources?.[name]; if (!s && name !== 'rithmic') continue;
    out.push({ source: name, label: SOURCE_LABELS[name], status: sourceStatusText(s ? { ...s, message: null, code: null } : null, name), alert: sourceAlertText(s, name) });
  }
  return out;
}

/** Connection, recorder and data settings. `edited`: the form's values to show again (after "Keep running" on the stop question). */
export async function connectionDialog(ctx: DeskContext, doc: Document = document, edited?: Record<string, any>) {
  const status = ctx.stores.status || {}, sources = status.sources || {}, rec = ctx.conn.hello?.settings?.recorder || {};
  const info = h('div', { class: 'conn-info', doc },
    h('p', { doc }, h('b', { doc }, 'Live data: '), 'Rithmic through your running R|Trader Pro (Allow Plug-ins on). TradeDesk joins as a plug-in on this computer; your R|Trader Pro session stays logged in.'),
    // One line per source: the cause of a stop in words (operator stop, hub heartbeat lost, login rejected, …) with the exit code (LIVE_PROTOCOL bridge supervision); a provider's own message on its own line.
    ...sourceStatusLines(sources).flatMap(l => [h('p', { doc }, l.label + ' status: ', h('b', { doc }, l.status)), l.alert ? h('p', { doc }, l.label + ' provider message: ', h('b', { doc }, l.alert)) : '']),
    h('p', { class: 'form-hint', doc }, '"' + DISCONNECT_LABEL + '" stops Rithmic only. The Schwab and Alpaca toggles below stop or start those sources when you click Save settings, Connect Rithmic or Disconnect Rithmic (each of those saves the settings first). While a source is running during market hours the desk asks once before stopping it.'),
    h('p', { class: 'form-hint', doc }, 'The R|Trader Pro login used by the bridge is stored only in Windows Credential Manager (saved once by the TradeDesk launcher). It never passes through this page.'));
  const f = form([
    { key: 'autoConnect', label: 'Connect to Rithmic automatically when the desk starts', type: 'toggle' },
    { key: 'recorderEnabled', label: 'Record all subscribed market data (for replay/backtests)', type: 'toggle' },
    { key: 'retentionDays', label: 'Keep recordings for (days)', type: 'number', min: 1, max: 3650, step: 1 },
    { key: 'maxGB', label: 'Recording disk cap (GB) — oldest days pruned first', type: 'number', min: 1, step: 1 },
    { key: 'includeConditionTrades', label: 'Include condition trades (e.g. spread legs) in volume', type: 'toggle' },
    { key: 'schwab', label: 'Schwab: stocks/ETFs and options gamma (log in with TradeDesk.cmd schwab-login; Schwab asks every 7 days)', type: 'toggle' },
    { key: 'alpaca', label: 'Alpaca: stock trades, quotes and bars (store your keys with TradeDesk.cmd alpaca-keys); the aggressor side is inferred by the quote rule', type: 'toggle' },
    { key: 'alpacaFeed', label: 'Alpaca feed: iex = Basic plan (IEX exchange only, 30 symbols), sip = Algo Trader Plus (every US exchange)', type: 'select', options: [['iex', 'iex (Basic)'], ['sip', 'sip (Algo Trader Plus)']] },
  ], edited || { schwab: ctx.conn.hello?.settings?.schwab?.enabled ?? true, alpaca: ctx.conn.hello?.settings?.alpaca?.enabled ?? true, alpacaFeed: ctx.conn.hello?.settings?.alpaca?.feed ?? 'iex', autoConnect: ctx.conn.hello?.settings?.autoConnect ?? true, recorderEnabled: rec.enabled ?? true, retentionDays: rec.retentionDays ?? 30, maxGB: rec.maxGB ?? 50, includeConditionTrades: ctx.conn.hello?.settings?.includeConditionTrades ?? true }, doc);
  const body = h('div', { doc }, info, f.el);
  const choice = await dialog('Connection & recording', body, [
    { id: 'signals', label: 'Signal detection…', kind: 'outline' }, { id: 'connect', label: 'Connect Rithmic', kind: 'primary' }, { id: 'disconnect', label: DISCONNECT_LABEL, kind: 'outline' }, { id: 'save', label: 'Save settings', kind: 'primary' }], doc);
  const v = f.get();
  // Asked once, before anything is sent, from the sources' states at the click (the status refreshes every second while the
  // dialog is open). "Keep running" (or Escape) brings the form back with every edit kept; nothing is saved or stopped.
  const question = stopQuestion(sourcesStopped(choice, v, ctx.conn.hello?.settings), ctx.stores.status?.sources || {}, marketOpenNow);
  if (question) {
    const answer = await dialog(question.title, h('p', { doc }, question.text), [{ id: 'keep', label: 'Keep running', kind: 'primary' }, { id: 'stop', label: question.action, kind: 'warn' }], doc);
    if (answer !== 'stop') return connectionDialog(ctx, doc, v);
  }
  if (choice === 'save' || choice === 'connect' || choice === 'disconnect') {
    await ctx.conn.request('settings', { patch: { autoConnect: v.autoConnect, includeConditionTrades: v.includeConditionTrades, recorder: { enabled: v.recorderEnabled, retentionDays: v.retentionDays, maxGB: v.maxGB }, schwab: { enabled: v.schwab }, alpaca: { enabled: v.alpaca, feed: v.alpacaFeed } } })
      .then((r: any) => { if (ctx.conn.hello && r?.settings) ctx.conn.hello.settings = r.settings; }).catch(e => toast((e as Error).message, 'error', doc));
  }
  if (choice === 'signals') await signalSettingsDialog(ctx, doc);
  if (choice === 'connect') await ctx.conn.request('connect', { source: 'rithmic' }).catch(e => toast((e as Error).message, 'error', doc));
  if (choice === 'disconnect') await ctx.conn.request('disconnect', { source: 'rithmic' }).catch(e => toast((e as Error).message, 'error', doc));
}

/** Plain text for the Stats row: what the source sends, and counts by outcome. */
export function correctionText(c: { support: string; total: number; byStatus: Record<string, number>; pending: number }): string {
  const parts = Object.entries(c.byStatus).map(([k, n]) => n + ' ' + k);
  return c.support + (c.total ? ' · ' + c.total + ' received: ' + parts.join(', ') + (c.pending ? ' · ' + c.pending + ' waiting for their trade' : '') : ' · none received');
}

// ---- Read-only diagnostics (docs/WORKSPACE.md#diagnostics) -------------------------------------------------------------------
// What the desk knows about itself, in one place, without changing anything: sources and their state, the workspace file
// (version, migration notes), every panel (type, window, drawing / hidden / stalled, rebuilds, failures, placeholder), runtime
// tools, pop-out placement and size checks, replay rebinds. Refreshed with the 1 Hz status. "Copy report" copies the same
// facts as JSON (nothing is sent anywhere). The report comes from the workspace (ctx.diagnostics, set by main.ts).
export type DiagRow = { section: string; label: string; value: string; level: 'ok' | 'warn' | 'bad' | 'info' };
export function diagnosticsRows(r: any): DiagRow[] {
  const rows: DiagRow[] = [], add = (section: string, label: string, value: string, level: DiagRow['level'] = 'info') => rows.push({ section, label, value, level });
  if (!r) { add('Desk', 'Report', 'not available (the workspace has not started)', 'warn'); return rows; }
  add('Desk', 'Server link', r.connection === 'open' ? 'connected' : r.connection || 'unknown', r.connection === 'open' ? 'ok' : 'bad');
  for (const [name, s] of Object.entries<any>(r.sources || {})) {
    const st = String(s?.state || 'unknown'), lvl = st === 'connected' ? 'ok' : ['connecting', 'reconnecting', 'degraded'].includes(st) ? 'warn' : st === 'stopped' ? 'info' : 'bad';
    add('Sources', name, st + (s?.reason ? ' (' + s.reason + ')' : '') + (s?.detail ? ' — ' + s.detail : ''), lvl);
  }
  const f = r.workspace?.file || {};
  add('Workspace', 'Name', String(r.workspace?.name ?? '—'));
  add('Workspace', 'File version', String(f.version ?? '—') + (f.migratedFrom ? ' (upgraded from ' + (f.migratedFrom.version ?? 'unversioned') + ' at ' + f.migratedFrom.at + '; original kept)' : ''), f.migratedFrom ? 'info' : 'ok');
  for (const n of f.notes || []) add('Workspace', 'Note', n, 'warn');
  for (const p of r.panels || []) {
    const lvl = p.placeholder ? 'bad' : p.health === 'stalled' ? 'bad' : p.failures ? 'warn' : p.health === 'hidden' ? 'info' : 'ok';
    const what = p.placeholder ? 'placeholder: ' + p.placeholder : p.lostCanvases ? p.lostCanvases + ' canvas(es) lost by the browser (blank)' : p.health === 'stalled' ? 'shown but not drawing for ' + Math.round((p.lastRunAgoMs || 0) / 100) / 10 + ' s' : p.health === 'hidden' ? 'hidden (no drawing; data kept current)' : p.health === 'static' ? 'shown' : 'drawing';
    add('Panels', p.title || p.kind, p.kind + ' · ' + p.window + ' · ' + what + (p.rebuilds ? ' · rebuilt ' + p.rebuilds + '×' : '') + (p.failures ? ' · failed ' + p.failures + '×' : '') + (p.source ? ' · ' + p.source : '') + ' · id ' + p.id, lvl);
    if (p.tool) add('Tools', p.tool.tool || '(none chosen)', p.tool.state + (p.tool.detail ? ' — ' + p.tool.detail : '') + ' · started ' + p.tool.starts + '× · failed ' + p.tool.failures + '×', p.tool.state === 'running' ? 'ok' : p.tool.state === 'loading' || p.tool.state === 'none' ? 'info' : 'bad');
  }
  for (const p of r.panels || []) if (p.tool?.budget) add('Tools', (p.tool.tool || '?') + ' budget', (p.tool.sandboxed ? 'sandboxed · ' : '') + 'API ' + (p.tool.api ?? 1) + ' · ' + budgetText(p.tool.budget) + (p.tool.budget.stopped ? ' · stopped: ' + p.tool.budget.stopped : ''), p.tool.budget.stopped ? 'bad' : p.tool.budget.throttled || p.tool.budget.overFrames ? 'warn' : 'ok');
  for (const m of r.studyModules || []) add('Tools', 'Study module ' + m.tool + ' ' + m.version, m.state + (m.ids.length ? ' · ' + m.ids.length + ' stud' + (m.ids.length === 1 ? 'y' : 'ies') : '') + (m.errors.length ? ' · ' + m.errors.join('; ') : ''), m.state === 'registered' && !m.errors.length ? 'ok' : m.state === 'registered' ? 'warn' : 'bad');
  for (const i of r.popouts?.positions || []) add('Pop-outs', 'Position ' + i.panels.join(', '), i.state + (i.reason ? ' (' + i.reason + ')' : ''), i.state === 'confirmed' ? 'ok' : i.state === 'pending' ? 'info' : 'warn');
  for (const s of r.popouts?.sizes || []) add('Pop-outs', 'Size ' + s.panels.join(', '), s.width + '×' + s.height + ' ' + s.state + (s.result ? ' (opened at ' + s.result.before.width + '×' + s.result.before.height + (s.result.resized ? ', corrected to ' + s.result.after.width + '×' + s.result.after.height : '') + ')' : ''), s.state === 'confirmed' ? 'ok' : s.state === 'pending' ? 'info' : 'warn');
  for (const b of (r.rebinds || []).slice(-5)) add('Replay', 'Rebound ' + b.panel, b.from + ' → ' + b.to + ' at ' + b.utc);
  const hr = r.hiddenRelease;
  if (hr) add('Panels', 'Hidden-panel release', hr.holds + ' watch(es) by panels · ' + hr.parked + ' released while hidden (> ' + Math.round(hr.graceMs / 1000) + ' s) · ' + hr.releases + ' releases, ' + hr.reacquires + ' re-watches so far', 'info');
  for (const m of (r.monitors?.recoveries || []).slice(-5)) add('Pop-outs', 'Monitor recovery ' + m.panels.join(', '), m.reason + ': ' + m.from.left + ',' + m.from.top + ' ' + m.from.width + '×' + m.from.height + ' → ' + m.to.left + ',' + m.to.top + ' ' + m.to.width + '×' + m.to.height, 'warn');
  if (r.monitors?.dpiChanges) add('Pop-outs', 'Pixel-ratio changes', r.monitors.dpiChanges + ' (last ' + r.monitors.lastDpr + '×); workspace re-laid out', 'info');
  return rows;
}
const MB = (b: number) => Math.round(b / 1048576).toLocaleString('en-US') + ' MB';
/**
 * Rows for the server's observability report (GET /api/desk/observability; docs/WORKSPACE.md#diagnostics). `error`: why it
 * could not be read. Pure: hand-worked in tests/desk-residuals-workspace.test.mjs.
 */
export function serverRows(o: any, error?: string | null): DiagRow[] {
  const rows: DiagRow[] = [], add = (label: string, value: string, level: DiagRow['level'] = 'info') => rows.push({ section: 'Server', label, value, level });
  if (!o) { add('Observability', 'not available' + (error ? ' (' + error + ')' : ''), 'warn'); return rows; }
  add('Hub process', 'pid ' + o.process?.pid + ' · up ' + Math.round((o.process?.uptimeS || 0) / 60) + ' min · ' + (o.process?.node || ''));
  if (o.supervision?.restart?.text) add('Restart', String(o.supervision.restart.text), 'warn'); // one line after an unexpected exit (scripts/desk/supervisor.mjs)
  const m = o.memory || {};
  add('Hub heap', MB(m.heapUsed) + ' used of ' + MB(m.heapTotal) + ' (V8 limit ' + MB(m.heapLimit) + '; budget ' + MB(m.heapBudget) + ')' + (m.postGc ? '' : ' · not post-GC'), m.heapOver ? 'bad' : m.pressure ? 'warn' : 'ok');
  add('Hub RSS', MB(m.rss) + ' (budget ' + MB(m.rssBudget) + ')', m.rssOver ? 'bad' : 'ok');
  for (const w of o.windows || []) add('Window heap', windowMemoryText(w), windowHeapOver(w) ? 'bad' : 'ok'); // each desk window's own JS heap, reported to the hub once a minute (src/desk/window-memory.ts)
  const e = o.eventLoop || {};
  add('Event-loop delay', e.p50 == null ? (e.window && e.window !== 'this minute so far' ? e.window : 'measuring (first read)') : 'p50 ' + e.p50 + ' ms · p99 ' + e.p99 + ' ms · max ' + e.max + ' ms ' + (e.window || 'since the last read') + (e.lastMinute ? ' · last minute max ' + Math.round(e.lastMinute.maxMs) + ' ms' : ''), e.max > 1000 ? 'bad' : e.p99 > 100 ? 'warn' : 'ok');
  const st = o.stalls;
  if (st) {
    add('Stall watch', (st.running ? 'running' : 'not running') + ' · threshold ' + st.thresholdMs + ' ms · ' + st.last.length + ' stall(s) logged', st.last.length ? 'warn' : 'ok');
    for (const x of st.last.slice(-5)) add('Stall', x.ms.toLocaleString('en-US') + ' ms (running: ' + (x.running?.length ? x.running.join(', ') : 'not known') + ')', x.ms > 1000 ? 'bad' : 'warn');
  }
  for (const [name, s] of Object.entries<any>(o.sources || {})) add('Source ' + name, s.state + (s.reason ? ' (' + s.reason + ')' : '') + (s.detail ? ' — ' + s.detail : ''), s.state === 'connected' ? 'ok' : s.state === 'stopped' ? 'info' : ['connecting', 'reconnecting', 'degraded'].includes(s.state) ? 'warn' : 'bad');
  if (o.recorder) add('Recorder', (o.recorder.enabled ? 'on' : 'off') + ' · ' + o.recorder.lines + ' lines · ' + o.recorder.failures + ' failures · ' + o.recorder.recovered + ' recovered segment(s)', o.recorder.failures ? 'warn' : 'ok');
  for (const [key, label] of [['server', 'server.log'], ['errors', 'server.err.log']] as const) {
    const l = o.logs?.[key];
    if (!l) continue;
    add(label, l.state === 'read' ? l.lines.length + ' last line(s)' + (l.truncated ? ' (end of file)' : '') : l.state, l.state === 'read' || l.state === 'not written yet' ? 'info' : 'warn');
  }
  return rows;
}
export const OBSERVABILITY_EVERY_MS = 5000;
export function createDiagnosticsPanel(ctx: DeskContext, _state: any, doc: Document, title: (t: string) => void): Panel {
  title('Diagnostics');
  const body = h('div', { class: 'diag-body', doc });
  const copy = h('button', { class: 'btn small outline diag-copy', doc, onclick: () => {
    const text = JSON.stringify({ ...((ctx as any).diagnostics?.() ?? {}), server }, null, 2), nav: any = (doc.defaultView || window).navigator;
    Promise.resolve(nav?.clipboard?.writeText?.(text)).then(() => toast('Diagnostics report copied (JSON).', 'info', doc), () => toast('The browser did not allow copying here.', 'warn', doc));
  } }, 'Copy report');
  const root = h('div', { class: 'panel diagnostics-panel', doc }, h('div', { class: 'panel-toolbar', doc }, h('span', { doc }, 'Diagnostics (read-only)'), h('span', { class: 'tb-spacer', doc }), copy), body);
  // Server observability (read-only GET; refreshed every 5 s while this panel is open).
  let server: any = null, serverError: string | null = 'not read yet', disposed = false;
  const logBox = h('pre', { class: 'diag-log dim', doc, 'aria-label': 'server.log (last lines, redacted)' });
  const readServer = async () => {
    try {
      const r = await (doc.defaultView || window).fetch('/api/desk/observability', { cache: 'no-store' });
      if (!r.ok) throw Error('HTTP ' + r.status);
      server = await r.json(); serverError = null;
    } catch (e) { server = null; serverError = (e as Error).message; }
    if (!disposed) render();
  };
  void readServer();
  const timer = (doc.defaultView || window).setInterval(() => void readServer(), OBSERVABILITY_EVERY_MS);
  const render = () => {
    let report: any = null; try { report = (ctx as any).diagnostics?.() ?? null; } catch (e) { report = null; body.dataset.error = (e as Error).message; }
    if (report) report.server = server;
    const rows = [...diagnosticsRows(report), ...serverRows(server, serverError)]; let section = '';
    body.replaceChildren(...rows.flatMap(r => {
      const out: HTMLElement[] = [];
      if (r.section !== section) { section = r.section; out.push(h('div', { class: 'replay-section-head diag-section', doc }, section)); }
      out.push(h('div', { class: 'diag-row ' + r.level, doc, 'data-level': r.level }, h('span', { class: 'diag-label', doc }, r.label + ': '), h('span', { class: r.level === 'bad' || r.level === 'warn' ? 'warn' : 'dim', doc }, r.value)));
      return out;
    }), ...(server?.logs?.server?.lines?.length ? [h('div', { class: 'replay-section-head diag-section', doc }, 'server.log (last lines, redacted)'), logBox] : []));
    logBox.textContent = [...(server?.logs?.server?.lines || []).slice(-40), ...(server?.logs?.errors?.lines?.length ? ['— server.err.log —', ...server.logs.errors.lines.slice(-10)] : [])].join('\n');
  };
  const off = ctx.stores.onStatus(() => render());
  return { element: root, kind: 'diagnostics', state: () => ({}), dispose: () => { disposed = true; (doc.defaultView || window).clearInterval(timer); off(); } };
}

/**
 * Order-flow detection parameters (hub2 item 4; server/desk/signal-settings.mjs): sweep, stop run, absorption and iceberg
 * rules, defaults unchanged. Saved settings apply to live markets from now on (published signals are not recomputed) and to
 * replays opened afterwards. An empty field returns that setting to its default.
 */
export async function signalSettingsDialog(ctx: DeskContext, doc: Document = document) {
  const cur = ctx.conn.hello?.settings?.signals || {};
  const D: Record<string, any> = { sweepLevels: 3, stopRunTicks: 1, absorptionWindowUs: 10e6, absorption: 'auto', absorptionFactor: 4, absorptionFloor: 25, icebergMinFilled: 2, synthetic: false, synthWindowUs: 500e3, synthMinRatio: 0.5, synthMaxRatio: 2, synthMinReloads: 2 };
  const v = { ...D, ...cur }, sec = (x: number) => x / 1e6;
  const f = form([
    { key: 'sweepLevels', label: 'Sweep: price levels one aggressive order trades through (default 3)', type: 'number', min: 2, max: 20, step: 1 },
    { key: 'stopRunTicks', label: 'Stop run: ticks beyond the session high / low (default 1)', type: 'number', min: 1, max: 50, step: 1 },
    { key: 'absorptionWindow', label: 'Absorption: window, seconds (default 10)', type: 'number', min: 1, max: 120, step: 1 },
    { key: 'absorption', label: 'Absorption: threshold in contracts, or auto (default auto)', type: 'text' },
    { key: 'absorptionFactor', label: 'Absorption auto: × 99th percentile order size (default 4)', type: 'number', min: 0.5, max: 50 },
    { key: 'absorptionFloor', label: 'Absorption auto: at least, contracts (default 25)', type: 'number', min: 1, step: 1 },
    { key: 'icebergMinFilled', label: 'Iceberg: minimum filled, contracts (default 2)', type: 'number', min: 1, step: 1 },
    { key: 'synthetic', label: 'Iceberg: detect synthetic (new-id) replenishment — a hypothesis, off by default', type: 'toggle' },
    { key: 'synthWindow', label: 'Synthetic: new order within, seconds (default 0.5)', type: 'number', min: 0.05, max: 5 },
    { key: 'synthMinRatio', label: 'Synthetic: new size at least × previous (default 0.5)', type: 'number', min: 0.1, max: 1 },
    { key: 'synthMaxRatio', label: 'Synthetic: new size at most × previous (default 2)', type: 'number', min: 1, max: 10 },
    { key: 'synthMinReloads', label: 'Synthetic: replacements before the signal (default 2)', type: 'number', min: 1, max: 20, step: 1 },
  ], { ...v, absorptionWindow: sec(v.absorptionWindowUs), synthWindow: sec(v.synthWindowUs) }, doc);
  const body = h('div', { doc }, h('p', { class: 'form-hint', doc }, 'TradeDesk\'s own detectors (not validated against any vendor). Changes apply to live markets from now on — signals already shown are not recomputed — and to replays opened afterwards.'), f.el);
  const choice = await dialog('Signal detection', body, [{ id: 'defaults', label: 'Defaults', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc);
  if (choice !== 'save' && choice !== 'defaults') return;
  const x = f.get(), patch: Record<string, any> = {};
  if (choice === 'defaults') for (const k of Object.keys(D)) patch[k] = null;
  else {
    for (const k of ['sweepLevels', 'stopRunTicks', 'absorptionFactor', 'absorptionFloor', 'icebergMinFilled', 'synthMinRatio', 'synthMaxRatio', 'synthMinReloads', 'synthetic']) patch[k] = x[k];
    patch.absorptionWindowUs = Math.round(Number(x.absorptionWindow) * 1e6); patch.synthWindowUs = Math.round(Number(x.synthWindow) * 1e6);
    const a = String(x.absorption).trim(); patch.absorption = a === 'auto' || a === '' ? 'auto' : Number(a);
  }
  await ctx.conn.request('settings', { patch: { signals: patch } })
    .then((r: any) => { if (ctx.conn.hello && r?.settings) ctx.conn.hello.settings = r.settings; toast('Signal detection saved', 'info', doc); }).catch(e => toast((e as Error).message, 'error', doc));
}

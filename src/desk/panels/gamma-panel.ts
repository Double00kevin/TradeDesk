// Options gamma panel (DeepGamma-style): levels for the linked market, option profiles by strike
// (volume, open interest, gamma-weighted or GEX; net, call/put or by expiry) with expiry,
// strike-range, unit and sign-model selectors, activity levels (E22), coverage, and any captured
// as-of time (F14.13). Rules: docs/OPTIONS.md. Step 11c views (docs/DEFINITIONS.md#options): TD Hedging
// Profile (F14.04 / E29) of the shown snapshot and TD GEX Heatmap (E28) from TradeDesk's own captures.

import { h, dialog, toast } from '../ui';
import { theme, rgba } from '../theme';
import { formatTick, toTick } from '../../core/instrument.mjs';
import { nyDateOf, optionBookChoices, selectChain, describeSelection, optionProfile, activityLevels, unpackChain, anchorChain, optionAnalytics, PROFILE_WEIGHTS, EXPOSURE_UNITS, SIGN_MODELS, PROFILE_SOURCE_NOTE } from '../../core/gex.mjs';
import { hedgingProfile, hedgingCaption, HEDGING_VERSION } from '../../core/hedging.mjs';
import { heatScale, GEX_HEATMAP_VERSION } from '../../core/gex-heatmap.mjs';
import { marketBinding, frameLoop } from './market-panel';
import { attachShortcuts, cycleValue } from '../shortcuts';
import type { DeskContext } from '../context';
import type { MarketStore, GexResult, OptionChainReply } from '../store';
import type { Panel } from './panel';
import { holdWhileShown } from '../hidden-release';
import { showCalibration } from '../platform-views';

type Row = { strike: number; price: number; call: number; put: number; net: number; total: number; byExpiry: Record<string, number> };
const opt = (doc: Document, value: string, label: string) => h('option', { value, doc }, label);
const sel = (doc: Document, title: string, options: [string, string][], value: string) => { const s = h('select', { doc, title }, ...options.map(([v, l]) => opt(doc, v, l))) as HTMLSelectElement; s.value = value; if (s.value !== value) s.selectedIndex = 0; return s; };
const NY_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
const EXP_COLOURS = ['#4aa3ff', '#ffb000', '#2ecc40', '#ff4d9e', '#9f7aea', '#00c2c7', '#e0662f', '#b0b0b0'];
/** The levels table's distance column names its reference (Monday November 2 item 5). */
export const FROM_LIVE_PRINT = 'From live print';
export const FROM_LIVE_PRINT_TITLE = 'Ticks from this market\'s live print (the last trade on the chart; on Schwab level 1, its last price), not from the chain\'s underlying last: the same level reads a different distance as prints arrive.';

export function createGammaPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel gamma-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const mode = sel(doc, 'Gamma source', [['auto', 'Automatic'], ['schwab', 'Schwab options'], ['cme', 'Options on this future (Rithmic)'], ['schwab-fop', 'Schwab futures options (CME, streamed)']], state.mode || 'auto');
  // Real-time vs delayed (Schwab's per-record `delayed` flag), shown prominently (docs/OPTIONS.md §14).
  const delayBadge = h('span', { class: 'gamma-delay', doc, style: { fontWeight: '700', padding: '1px 6px', borderRadius: '3px', marginLeft: '6px' } });
  header.append(h('span', { class: 'tb-spacer', doc }), mode, delayBadge);
  // Profile selectors (F14.01 / E21 / F14.03 / E27 / F14.13).
  const weight = sel(doc, 'Profile weight', Object.entries(PROFILE_WEIGHTS).map(([k, v]: [string, any]) => [k, v.label]), state.weight || 'gex');
  const split = sel(doc, 'Profile split', [['net', 'Net'], ['callput', 'Calls / puts'], ['expiry', 'By expiry']], state.split || 'net');
  const EXPIRY_CHOICES: [string, string][] = [['near', 'Nearest 2 expiries'], ['ex0dte', 'Nearest 2, excluding 0DTE'], ['0dte', '0DTE only'], ['all', 'All ≤ 45 days']];
  const expiry = sel(doc, 'Expirations', EXPIRY_CHOICES, state.expiry || 'near');
  // F14.01: a chosen expiry date is kept on reopen: the select only has the date once a chain is read, so it waits here.
  let pendingExpiry: string | null = /^\d{4}-\d{2}-\d{2}$/.test(String(state.expiry || '')) ? state.expiry : null, expiryNote = '';
  // Carry filters (docs/OPTIONS.md §12): days-to-expiry window, and the repricer's carry (r, q).
  const dteWindow = sel(doc, 'Days to expiry (carry window)', [['0:45', 'DTE 0–45'], ['0:1', 'DTE 0–1'], ['0:7', 'DTE 0–7'], ['2:7', 'DTE 2–7'], ['8:45', 'DTE 8–45']], state.window || '0:45');
  const carry = sel(doc, 'Repricer carry r / q (annual)', [['0:0', 'r 0 / q 0'], ['0.04:0', 'r 4 % / q 0'], ['0.04:0.013', 'r 4 % / q 1.3 %'], ['0.05:0', 'r 5 % / q 0']], state.carry || '0:0');
  const range = sel(doc, 'Strike range per expiry', [['count:20', '20 strikes'], ['count:40', '40 strikes'], ['count:80', '80 strikes'], ['pct:2', '± 2 %'], ['pct:5', '± 5 %'], ['pct:10', '± 10 %'], ['all', 'All strikes']], state.range || 'count:40');
  const units = sel(doc, 'GEX units', Object.entries(EXPOSURE_UNITS).map(([k, v]: [string, any]) => [k, v.label]), state.units || 'usd_1pct');
  const sign = sel(doc, 'Position (sign) model', [['classic', '+calls / −puts'], ['gross', 'Gross (no sign)']], state.sign || 'classic');
  const asOf = sel(doc, 'As-of time (captured chains)', [['live', 'Live / current']], 'live');
  // Only this panel's view: the levels, the chart, alerts and the captures keep the standard chain.
  let askedSize: string | null = null;
  const chainSize = sel(doc, 'Chain size for this panel: Schwab option chains, live only', [['standard', 'Chain: 80 strikes, 45 days'], ['days120', 'Chain: 80 strikes, 120 days'], ['days400', 'Chain: 80 strikes, 400 days'], ['allStrikes', 'Chain: all strikes, 45 days']], state.chainSize || 'standard');
  // Step 11c (docs/DEFINITIONS.md#options): what the canvas shows.
  const view = sel(doc, 'Canvas view', [['profile', 'Strike profile'], ['hedging', 'TD Hedging Profile (classic)'], ['heatmap', 'TD GEX Heatmap (classic)']], state.view || 'profile');
  const optionBookBtn = h('button', { class: 'btn small outline gamma-option-book', doc, title: 'One option\'s level 2 book from Schwab (OPTIONS_BOOK), streamed while this is open', onclick: () => void showOptionBook() }, 'Option book');
  const controls = h('div', { class: 'panel-toolbar', doc, style: { flexWrap: 'wrap', gap: '4px' } }, view, weight, split, expiry, dteWindow, range, units, sign, carry, asOf, chainSize, optionBookBtn);
  /** The nearest expiries' near-the-money contracts to choose from; the chosen one's book refreshes every 2 s while the dialog is open. */
  async function showOptionBook() {
    const chain = reply?.chain, list: any[] = optionBookChoices(chain, Date.now());
    if (!list.length) { toast('Option book: no chain with Schwab option symbols yet', 'warn', doc); return; }
    const pick = h('select', { doc }, ...list.map((c: any) => h('option', { value: c.symbol, doc }, c.expiration + ' ' + c.strike + ' ' + c.putCall))) as HTMLSelectElement;
    const body = h('div', { doc }), table = (title: string, rows: any[]) => h('div', { doc }, h('h4', { doc }, title), rows.length ? h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Price', 'Size', 'Participants', 'Who'].map(t => h('th', { doc }, t))),
      ...rows.map((l: any[]) => h('tr', { doc }, h('td', { doc }, String(l[0])), h('td', { doc }, String(l[1])), h('td', { doc }, String(l[2])), h('td', { class: 'dim', doc }, (l[3] || []).map((m: any[]) => m[0] + ' ' + m[1]).join(' · '))))) : h('div', { class: 'dim', doc }, 'No levels.'));
    const load = async () => { const asked = pick.value; try { const r: any = await ctx.conn.request('schwab-option-book', { symbol: asked }, 20000); if (asked !== pick.value) return; body.replaceChildren(r.at == null ? h('div', { class: 'dim', doc }, 'Schwab has sent no book for this option yet.') : h('div', { class: 'dim', doc }, 'As of ' + new Date(r.at).toLocaleTimeString() + ' (participant quotes, Schwab\'s own delivery rate)'), table('Bids', r.bids), table('Asks', r.asks)); } catch (e: any) { if (asked === pick.value) body.replaceChildren(h('div', { class: 'dim', doc }, 'Option book: ' + String(e?.message || e))); } };
    pick.addEventListener('change', () => { body.replaceChildren(h('div', { class: 'dim', doc }, 'Loading…')); void load(); }); void load();
    const timer = setInterval(() => void load(), 2000);
    try { await dialog('Option book — ' + chain.underlying, h('div', { doc }, pick, body), [{ id: 'close', label: 'Close', kind: 'primary' }], doc); } finally { clearInterval(timer); }
  }
  const viewInfo = h('div', { class: 'gamma-view-info', doc });
  const info = h('div', { class: 'gamma-info', doc }), table = h('table', { class: 'grid', doc }), actTable = h('table', { class: 'grid', doc }), canvas = h('canvas', { class: 'gamma-profile', doc }) as HTMLCanvasElement;
  const coverage = h('div', { class: 'dim', doc }), envTable = h('table', { class: 'grid', doc });
  root.append(header, controls, info, h('div', { class: 'gamma-body', doc }, h('div', { class: 'grid-wrap', doc }, table, h('div', { class: 'dim', doc, style: { padding: '6px 4px 2px' } }, 'Activity levels (selected profile)'), actTable,
    h('div', { class: 'dim', doc, style: { padding: '6px 4px 2px' } }, 'Gamma envelopes and expected move (classic; this selection and carry) ',
      h('button', { class: 'btn small outline', doc, title: 'Expected-move calibration from TradeDesk\'s own chain captures (docs/DEFINITIONS.md#em-calibration)', onclick: () => void showCalibration((op, a, ms) => ctx.stores.conn.request(op, a, ms), emKey, doc) }, 'Calibration…')), envTable), canvas),
    h('p', { class: 'form-hint', doc }, 'Profiles are ' + PROFILE_SOURCE_NOTE + '. GEX sign models: ' + SIGN_MODELS.classic + '. Levels use TradeDesk\'s port of the TTD-V2 method on the server\'s default selection (' + describeSelection() + '): Call/Put Concentration rank strikes by net exposure (calls − puts), while the activity levels rank one side alone and Total adds both as sizes (gross); zero gamma is spot-repriced with each contract\'s IV held, on the selection its label names; envelopes and expected moves are TradeDesk\'s classic definitions — classified (observed-positioning) levels need licensed data and are not built. No vendor equivalence is claimed. Rules: docs/OPTIONS.md.'));
  info.after(coverage); coverage.after(viewInfo);
  let emKey: string | null = null; // capture key of the shown chain (its calibration rows first)
  let store: MarketStore | null = null, release: (() => void) | null = null, seen = '', marketId: string | null = null;
  let reply: OptionChainReply | null = null, chainKey = '', loading = 0;
  let heat: HeatReply | null = null, heatKey = '', heatLoading = 0, hover: { x: number; y: number } | null = null, heatCells: HeatCell[] = [];
  const watchGex = () => { release?.(); release = null; if (marketId && !marketId.startsWith('replay-')) { const id = marketId, m = mode.value; release = holdWhileShown(root, () => ctx.stores.watchGex(id, m), { label: 'Gamma ' + id }).dispose; } seen = ''; chainKey = ''; reply = null; void loadChain(); };
  // The chart's hedging column and E28 overlay follow this panel's selection and carry for its market (DeskContext.setGammaChoice).
  const owner = 'gamma-' + Math.random().toString(36).slice(2, 10);
  const publish = () => { const [r, q] = carry.value.split(':').map(Number); ctx.setGammaChoice?.(marketId, owner, marketId ? { sel: selection(), r, q } : null); };
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; marketId = s?.id || null; asOf.value = 'live'; watchGex(); publish(); }, title, 'Gamma');
  mode.addEventListener('change', () => { state.mode = mode.value; watchGex(); });
  expiry.addEventListener('change', () => { pendingExpiry = null; expiryNote = ''; });
  for (const [el, key] of [[weight, 'weight'], [split, 'split'], [expiry, 'expiry'], [dteWindow, 'window'], [range, 'range'], [units, 'units'], [sign, 'sign'], [carry, 'carry']] as [HTMLSelectElement, string][]) el.addEventListener('change', () => { state[key] = el.value; seen = ''; publish(); });
  asOf.addEventListener('change', () => { chainKey = ''; void loadChain(); });
  chainSize.addEventListener('change', () => { state.chainSize = chainSize.value; chainKey = ''; expiryNote = ''; void loadChain(); });
  view.addEventListener('change', () => { state.view = view.value; seen = ''; heatKey = ''; chainKey = ''; hedgeMemo = null; });
  canvas.addEventListener('mousemove', e => { const r = canvas.getBoundingClientRect(); hover = { x: e.clientX - r.left, y: e.clientY - r.top }; if (view.value === 'heatmap') seen = ''; });
  canvas.addEventListener('mouseleave', () => { hover = null; if (view.value === 'heatmap') seen = ''; });
  /** E28: buckets of the shown day from the server (replay: capped at the replay clock there and here). */
  async function loadHeat(want: string) {
    if (!marketId) return;
    const id = marketId, n = ++heatLoading, replay = id.startsWith('replay-'), clock = store?.replayAt?.clockUs;
    try {
      const r = await ctx.stores.conn.request('gex-heatmap', { id, sel: selection(), bucketMs: 300000, until: replay && clock ? Math.floor(clock / 1000) : null }, 30000) as any;
      if (n !== heatLoading || id !== marketId) return;
      heat = r as HeatReply;
    } catch (e) { if (n === heatLoading) heat = { version: GEX_HEATMAP_VERSION, underlying: null, projectedTo: null, bucketMs: 300000, from: null, until: null, buckets: [], note: (e as Error).message, captures: 0, missingRatio: 0 }; }
    if (want === heatKey) seen = '';
  }
  /** Fetch the chain behind the profiles: the current one (live) or the chosen capture. */
  async function loadChain() {
    if (!marketId) return;
    const id = marketId, at = asOf.value === 'live' ? null : Number(asOf.value), n = ++loading;
    // The heatmap draws the standard captures, so that view keeps the standard chain and its labels.
    const size = at == null && chainSize.value !== 'standard' && view.value !== 'heatmap' ? chainSize.value : null;
    try {
      const r = await ctx.stores.requestChain(id, at, size);
      if (n !== loading || id !== marketId) return;
      askedSize = size;
      // The same wider chain again (it is held 5 minutes, and the panel asks on every new gamma result): the object is kept, so what it took to work out stays worked out.
      const same = r.wide && reply?.wide?.size === r.wide.size && r.chain && reply?.chain && r.chain.capturedAt === reply.chain.capturedAt && r.chain.underlying === reply.chain.underlying;
      const held = same ? reply!.chain : null;
      reply = r; if (held) r.chain = held; else if (r.chain) r.chain = anchorChain(unpackChain(r.chain)); // the same anchor price as the server's levels (docs/OPTIONS.md §7)
      fillCaptures(r);
    } catch (e) { if (n === loading) reply = { underlying: null, chain: null, ratio: null, ratioBasis: null, captures: [], asOf: at, note: (e as Error).message, captureError: null }; }
    seen = '';
  }
  function fillCaptures(r: OptionChainReply) {
    const keep = asOf.value, times = r.captures.flatMap(d => d.times).sort((a, b) => b - a);
    asOf.replaceChildren(opt(doc, 'live', 'Live / current'), ...times.map(t => opt(doc, String(t), NY_TIME.format(new Date(t)))));
    asOf.value = keep; if (asOf.value !== keep) asOf.value = 'live';
  }
  const off = ctx.stores.onGex(id => { if (id === marketId) seen = ''; });
  const stop = frameLoop(root, () => {
    const g = marketId ? ctx.stores.gex.get(marketId) : null, s = store;
    // Live: refetch the chain when the result's capture changes (once a minute at most).
    const want = asOf.value === 'live' ? String(g?.stamp ?? g?.capturedAt ?? '') + g?.source + (marketId?.startsWith('replay-') ? Math.floor((s?.replayAt?.clockUs ?? 0) / 60e6) : '') : asOf.value;
    if (marketId && want !== chainKey) { chainKey = want; void loadChain(); }
    if (marketId && view.value === 'heatmap') { // refresh once a minute (live) or per replay-clock minute
      const hk = marketId + JSON.stringify(selection()) + (marketId.startsWith('replay-') ? Math.floor((s?.replayAt?.clockUs ?? 0) / 60e6) : Math.floor(Date.now() / 60e3) + String(g?.stamp ?? ''));
      if (hk !== heatKey) { heatKey = hk; void loadHeat(hk); }
    }
    const key = (g ? (g.computedAt ?? 0) + g.status + g.reason : 'none') + (s?.last ?? '') + canvas.clientWidth + 'x' + canvas.clientHeight + (reply?.chain?.capturedAt ?? '') + (reply?.ratio ?? '') + view.value + (view.value === 'heatmap' ? (heat?.until ?? '') + (hover ? hover.x + ',' + hover.y : '') : '');
    if (key === seen) return; seen = key;
    render(g || null, s);
  });
  /**
   * What the chart and the heatmap read (publish, gex-heatmap): both use the standard chain, so an expiry only a wider chain has counts as nearest 2.
   */
  function selection() {
    const s = rawSelection();
    return beyondStandardChain(s.expiries) ? { ...s, expiries: 'near' } : s;
  }
  function beyondStandardChain(expiries: string) { return /^\d{4}-\d{2}-\d{2}$/.test(expiries) && expiries > nyDateOf(Date.now() + 45 * 86400e3); }
  function rawSelection() {
    const [kind, n] = range.value.split(':');
    const [minDte, maxDte] = dteWindow.value.split(':').map(Number);
    return { expiries: pendingExpiry ?? expiry.value, strikes: kind, count: kind === 'count' ? Number(n) : 40, pct: kind === 'pct' ? Number(n) : 5, minDte, maxDte };
  }
  /** A date only the wider chain has, while that chain is away: it stays saved, and the view shows nearest 2 meanwhile (a refused or slow request is not a changed choice). */
  function holdingExpiry() { return Boolean(pendingExpiry && !reply?.wide && chainSize.value !== 'standard' && selection().expiries !== pendingExpiry); }
  /** What this panel's own view selects: a longer chain's days replace the 45-day edge, and its farther dates can be chosen. */
  function viewSelection() {
    const raw = rawSelection(), s = holdingExpiry() ? { ...raw, expiries: 'near' } : raw, days = reply?.wide?.days ?? 45;
    return days > 45 ? { ...s, days, maxDte: s.maxDte === 45 ? days : s.maxDte } : s;
  }
  function render(g: GexResult | null, s: MarketStore | null) {
    const t = theme(), chain = reply?.chain;
    const replay = marketId?.startsWith('replay-');
    showDelay(g, chain);
    if (view.value === 'heatmap') { renderHeat(s); if (!g && !chain) { info.replaceChildren(h('span', { class: 'dim', doc }, marketId ? 'GEX heatmap from TradeDesk\'s own chain captures' : 'Choose an instrument.')); coverage.replaceChildren(); table.replaceChildren(); actTable.replaceChildren(); return; } }
    else { viewInfo.replaceChildren(); canvas.title = ''; if (view.value !== 'hedging') root.dataset.hedging = ''; }
    if (!g && !chain) { info.replaceChildren(h('span', { class: 'dim', doc }, marketId ? (replay ? reply?.note || 'Replay: loading captured chains…' : 'Loading gamma…') : 'Choose an instrument.')); coverage.replaceChildren(); table.replaceChildren(); actTable.replaceChildren(); clear(); return; }
    const lines: (Node | string)[] = [];
    if (g && asOf.value === 'live' && !replay) {
      const age = g.capturedAt ? Math.round((Date.now() - g.capturedAt) / 60000) : null;
      lines.push(h('div', { doc }, h('b', { doc, style: { color: g.status === 'ok' ? t.candleUp : g.status === 'stale' ? t.warn : t.textDim } }, g.status.toUpperCase()), ' ', g.label || '', age != null && age > 1 ? h('span', { class: 'dim', doc }, ` · ${age < 120 ? age + ' min' : Math.round(age / 60) + ' h'} old`) : ''), h('div', { class: 'dim', doc }, g.reason));
    }
    // Spot is the anchor price every level and $ figure uses (anchorChain, docs/OPTIONS.md §7): Schwab's underlying price while the
    // options are quoting; the underlying's last once the option quotes have stopped and Schwab's price moved on (after hours, weekends).
    // The line says which, with the quote times, and shows the other price for reference.
    const an = chain?.anchor, tm = (ms: number) => NY_TIME.format(new Date(ms));
    const spotNote = !an ? '' : an.switched ? ` (underlying last; options quoted to ${tm(an.optionQuoteMs)}) · Schwab underlying price ${an.underlyingPrice} (${tm(an.underlyingQuoteMs)}, ${an.staleMinutes} min later: shown, not used)`
      : an.last != null && an.last !== chain.spot ? ` (Schwab underlying price) · underlying last ${an.last}${an.optionQuoteMs ? ` · option quotes to ${tm(an.optionQuoteMs)}` : ''}` : '';
    const spotTitle = !an ? '' : an.switched ? 'The option quotes stopped more than 15 minutes before Schwab set its underlying price, so every level is computed at the underlying\'s last: the price the options were quoted against. Schwab\'s later price is shown for reference only (docs/OPTIONS.md §7).'
      : spotNote ? 'Schwab\'s underlying price for the chain and its underlying "last" differ by less than the 15-minute rule, so spot is Schwab\'s underlying price. Every level uses spot.' : '';
    if (chain) lines.push(h('div', { doc, title: spotTitle }, h('b', { doc }, asOf.value === 'live' && !replay ? 'Chain ' : 'AS-OF '), `${chain.underlying} ${chain.source} chain ${NY_TIME.format(new Date(chain.capturedAt))} · spot ${chain.spot}${spotNote}` + (chain.delayed ? ' · delayed' : '') + (reply?.ratio && reply.ratio !== 1 ? ` · ×${reply.ratio.toFixed(4)} to ${s?.inst?.symbol ?? 'chart'}` : '')));
    if (reply?.note) lines.push(h('div', { class: 'dim', doc }, reply.note));
    if (reply?.wide) lines.push(h('div', { class: 'gamma-wide-note', doc, style: reply.wide.truncated ? { color: t.warn } : {} }, 'This panel shows a wider chain: ' + reply.wide.label + ', fetched at most every 5 minutes and not recorded. The GEX levels, the chart and alerts keep the standard chain.' + (reply.wide.truncated ? ' Schwab says it cut this chain short, so strikes or expiries may be missing.' : '')));
    else if (chainSize.value !== 'standard' && !reply?.note && (askedSize === chainSize.value || view.value === 'heatmap')) lines.push(h('div', { class: 'dim gamma-wide-note', doc }, 'This view uses the standard size: wider chains are for live Schwab option chains, once the panel has its first gamma result, and not for the heatmap.'));
    if (reply?.live?.symbols && asOf.value === 'live' && !replay) lines.push(h('div', { class: 'dim', doc }, `Live level 1 (LEVELONE_OPTIONS): ${reply.live.symbols} near-ATM contracts${reply.live.at ? ' · latest ' + NY_TIME.format(new Date(reply.live.at)) : ' · waiting'} — the GEX levels and the chart follow them between chain polls; zero gamma, major and minor gamma, expected moves, the profile view, activity levels and coverage follow the chain`));
    if (reply?.captureError) lines.push(h('div', { doc, style: { color: t.warn } }, reply.captureError));
    info.replaceChildren(...lines);
    const inst = s?.inst, last = s?.last ?? null;
    // TTD-V2 levels only for the live result; an as-of view shows the activity levels of that capture.
    const levels = g && asOf.value === 'live' && !replay ? g.levels : [];
    // "From live print": the distance is measured from this market's live print (the last trade on the chart), not from the
    // chain's underlying last — so one wall reads a different distance as prints arrive (Monday Nov 2 item 5).
    table.replaceChildren(h('tr', { doc }, ...['Level', 'Price', g?.source === 'schwab' && g.projectedTo !== g.underlying ? (g.underlying || 'ETF') + ' strike' : 'Strike'].map(x => h('th', { doc }, x)), h('th', { doc, title: FROM_LIVE_PRINT_TITLE }, FROM_LIVE_PRINT)), ...levels.map(l => levelRow(l, inst, last, t)));
    if (!levels.length) table.append(h('tr', { doc }, h('td', { colSpan: 4, class: 'dim', doc }, asOf.value === 'live' && !replay ? 'No levels.' : 'GEX levels are live-only; activity levels below use the chosen capture.')));
    if (!chain && view.value === 'hedging') viewInfo.replaceChildren(h('div', { class: 'dim', doc }, 'TD Hedging Profile: unavailable — needs an option chain with IV (' + (reply?.note || 'no chain yet') + ')'));
    if (!chain) { coverage.replaceChildren(); actTable.replaceChildren(); envTable.replaceChildren(); if (view.value !== 'profile') { if (view.value === 'hedging') clear(); return; } if (g) drawProfile(g.profile.map(r => ({ ...r, total: Math.abs(r.call) + Math.abs(r.put), byExpiry: {} })), 'gex', 'net', [], s, null); else clear(); return; }
    // Profiles from the chain.
    const ratio = reply?.ratio ?? 1, project = (x: number) => x * ratio;
    const days = reply?.wide?.days ?? 45;
    for (const o of Array.from(dteWindow.options) as HTMLOptionElement[]) if (o.value.endsWith(':45')) o.textContent = 'DTE ' + o.value.split(':')[0] + '–' + days;
    let picked = selectChain(chain, viewSelection());
    // A saved expiry date (reopen; docs/OPTIONS.md#expiry-reopen) is chosen once the chain shows it; else say so and fall back.
    let restored: string | null = null;
    if (holdingExpiry()) {
      expiryNote = 'Saved expiry ' + pendingExpiry + ' needs the wider chain, which has not arrived; showing the nearest 2 expiries.'; restored = 'near';
    } else if (pendingExpiry) {
      const want = pendingExpiry; pendingExpiry = null;
      if ((picked.expirations as string[]).includes(want)) { restored = want; expiryNote = ''; }
      else { expiryNote = 'Saved expiry ' + want + ' is not in this chain (expired or outside the days-to-expiry window); showing the nearest 2 expiries.'; restored = 'near'; picked = selectChain(chain, { ...viewSelection(), expiries: 'near' }); }
    }
    const prevExp = restored ?? expiry.value, dates = picked.expirations as string[];
    // Expiration and settlement types from Schwab's expiration chain when the desk has it (W weekly, S 3rd Friday, M end of month, Q quarterly; AM/PM).
    const xinfo = new Map<string, any>((reply?.expirations || []).map((x: any) => [x.date, x]));
    const expLabel = (d: string) => { const x = xinfo.get(d); return x ? d + ' · ' + (x.type || '?') + (x.settlement ? ' ' + x.settlement : '') + (x.standard === false ? ' · non-standard' : '') : d; };
    expiry.replaceChildren(...EXPIRY_CHOICES.map(([v, l]) => opt(doc, v, v === 'all' ? 'All ≤ ' + days + ' days' : l)), ...dates.map(d => opt(doc, d, expLabel(d))));
    expiry.value = prevExp;
    if (expiry.value !== prevExp) { // a date from a wider chain, after going back: the numbers and the chart follow the select
      expiry.value = 'near';
      if (chainSize.value !== 'standard' && !reply?.wide && beyondStandardChain(prevExp)) { pendingExpiry = prevExp; expiryNote = 'Saved expiry ' + prevExp + ' needs the wider chain, which has not arrived; showing the nearest 2 expiries.'; } // still wanted: it comes back with that chain
      else expiryNote = 'Expiry ' + prevExp + ' is not in this chain; showing the nearest 2 expiries.';
      picked = selectChain(chain, viewSelection()); publish();
    }
    const p = optionProfile(picked, { weight: weight.value, units: units.value, sign: sign.value, spot: chain.spot, underlyingPointValue: chain.underlyingPointValue ?? 1, project });
    const c = picked.coverage;
    coverage.replaceChildren(
      h('div', { doc }, `${PROFILE_WEIGHTS[weight.value as keyof typeof PROFILE_WEIGHTS].label}${p.unit ? ' (' + p.unit + ')' : ''}${weight.value === 'gex' ? ' · ' + (sign.value === 'classic' ? '+calls/−puts' : 'gross') : ''} · net ${fmtBig(p.totals.net)} · calls ${fmtBig(p.totals.call)} · puts ${fmtBig(p.totals.put)} · expiries ${picked.chosen.join(', ') || 'none'}`),
      h('div', { doc, style: { color: c.partial ? t.warn : '' } }, `${p.rows.length} strikes; per expiry ${c.paired} paired, ${c.callOnly} call-only, ${c.putOnly} put-only${c.partial ? ' · PARTIAL' : ''} · ${picked.contracts.length} contracts used · gamma ${c.gammaProvider} ${chain.gammaFrom || 'provider'} / ${c.gammaModelled} modelled from IV / ${c.noGamma} none · OI zero ${c.zeroOi}, missing ${c.noOi} · volume missing ${c.noVolume} · excluded: ${c.expired} expired, ${c.nonStandard} non-standard, ${c.beyondWindow} > ${days} days, ${c.badRow} bad${p.skipped ? ` · ${p.skipped} lack this weight's inputs` : ''}`));
    if (expiryNote) coverage.append(h('div', { class: 'gamma-expiry-note', doc, style: { color: t.warn } }, expiryNote));
    const act = activityLevels(p, { spot: chain.spot, project });
    actTable.replaceChildren(h('tr', { doc }, ...['Level', 'Price', 'Strike', 'Value'].map(x => h('th', { doc }, x))),
      ...act.map((l: any) => { const tick = inst && ratio ? toTick(inst, l.price) : null; return h('tr', { doc }, h('td', { doc }, l.label), h('td', { doc }, inst && tick != null ? formatTick(inst, tick) : l.price.toFixed(2)), h('td', { class: 'dim', doc }, Number(l.source.toFixed(4)).toString()), h('td', { class: 'dim', doc }, fmtBig(l.value))); }));
    if (!act.length) actTable.append(h('tr', { doc }, h('td', { colSpan: 4, class: 'dim', doc }, 'No activity in this selection.')));
    renderEnvelopes(picked, chain, project, inst);
    if (view.value === 'hedging') renderHedging(picked, chain, ratio, s);
    else if (view.value === 'profile') drawProfile(p.rows, weight.value, split.value, picked.chosen, s, chain.spot * ratio);
  }
  /**
   * F14.04 / E29 TD Hedging Profile (docs/DEFINITIONS.md#td-hedging) of the shown snapshot: Black–Scholes (Schwab
   * stock/ETF chains) or Black-76 (options on futures), each contract's IV held, the panel's carry; ETF chains on a
   * future also in futures (capture ratio and the future's point value).
   */
  let hedgeMemo: { chain: any; key: string; hp: any } | null = null;
  function renderHedging(picked: any, chain: any, ratio: number, s: MarketStore | null) {
    const t = theme(), [r, q] = carry.value.split(':').map(Number), model = chain.source === 'schwab' ? 'bs' : 'black76';
    const fut = chain.source === 'schwab' && s?.inst && s.inst.exchange !== 'US' && reply?.ratio && reply.ratio > 0 && s.inst.pointValue > 0 ? { ratio: reply.ratio, pointValue: s.inst.pointValue } : null;
    // The profile reads the chain, the selection, the carry, the ratio and the point value. A print alone changes none of them and only moves the line drawHedging puts on it; worked out on every print, the redraw in this view held the window 59% of the time on 14,488 contracts (November 5). A future on an ETF chain still recalculates when the ratio moves, at most on each gamma result.
    const memoKey = JSON.stringify([viewSelection(), r, q, ratio, fut?.pointValue ?? null]), held = hedgeMemo;
    const hp: any = held && held.chain === chain && held.key === memoKey ? held.hp : hedgingProfile(picked.contracts, { spot: chain.spot, asOf: chain.capturedAt, model, r, q, underlyingPointValue: chain.underlyingPointValue ?? 1, project: (x: number) => x * ratio, futures: fut });
    hedgeMemo = { chain, key: memoKey, hp };
    root.dataset.hedging = hp.status === 'ok' ? JSON.stringify({ v: HEDGING_VERSION, asOf: hp.asOf, cls: hp.atSpot.cls, D: hp.atSpot.D, G: hp.atSpot.G, used: hp.used, excluded: hp.excluded, crossings: hp.crossings.map((c: any) => c.price) }) : ''; // inspection hook (desk checks)
    const ex = hp.excluded ? `${hp.excluded.noIv} without IV, ${hp.excluded.noOi} without OI, ${hp.excluded.noTime} at/after expiry left out` : '';
    if (hp.status !== 'ok') { viewInfo.replaceChildren(h('div', { doc, style: { color: t.warn } }, 'TD Hedging Profile: unavailable — ' + hp.reason + (ex ? ' · ' + ex : ''))); clear(); return; }
    const unit = hp.units, step = hp.grid[(hp.grid.length - 1) / 2 + 1], one = fut ? ` (${fmtBig(step.changeFutures)} futures)` : '';
    viewInfo.replaceChildren(
      h('div', { doc }, h('b', { doc }, 'TD Hedging Profile (classic) '), hedgingCaption(hp.asOf)),
      h('div', { doc }, `At spot ${chain.spot}: ${hp.atSpot.cls.toUpperCase()} · dealer delta ${fmtBig(hp.atSpot.D)} ${unit} · gamma ${fmtBig(hp.atSpot.G)} ${unit}/pt · hedge change to ${Number(step.x.toFixed(4))} (+${(hp.width * 100 / ((hp.grid.length - 1) / 2)).toFixed(2)} %): ${step.change >= 0 ? 'buy ' : 'sell '}${fmtBig(Math.abs(step.change))} ${unit}${one}`),
      h('div', { class: 'dim', doc }, `${model === 'bs' ? 'Black–Scholes' : 'Black-76'}, IV held per contract, r ${r} q ${q}, ACT/365 · grid ±${hp.width * 100} % in ${hp.grid.length} points · neutral band ±${fmtBig(hp.band)} (5 % of max |gamma|) · neutral crossing ${hp.crossings.length ? hp.crossings.map((c: any) => c.price.toFixed(2)).join(', ') : 'none on the grid'} · ${hp.used} contracts, ${ex} · an estimate from public chains, not observed dealer trades`));
    drawHedging(hp, s, chain.spot * ratio);
  }
  function drawHedging(hp: any, s: MarketStore | null, chainSpot: number) {
    const width = canvas.clientWidth, hh = canvas.clientHeight; if (!width || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; canvas.width = width * dpr; canvas.height = hh * dpr;
    const c = canvas.getContext('2d')!, t = theme(); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = t.chartBg; c.fillRect(0, 0, width, hh);
    const rows = hp.grid.slice().sort((a: any, b: any) => b.price - a.price), top = rows[0].price, bottom = rows[rows.length - 1].price, rowH = (hh - 20) / rows.length, y0 = 10;
    const yOf = (price: number) => y0 + (top - price) / (top - bottom) * (rows.length - 1) * rowH + rowH / 2;
    const max = Math.max(1e-12, ...rows.map((r: any) => Math.abs(r.change))), mid = width / 2, span = width / 2 - 50;
    c.font = '10px "Segoe UI", system-ui, sans-serif'; c.textBaseline = 'middle';
    rows.forEach((r: any, i: number) => {
      const y = y0 + i * rowH;
      c.fillStyle = r.cls === 'amplifying' ? rgba(t.candleDown, 0.12) : r.cls === 'attenuating' ? rgba(t.candleUp, 0.12) : 'transparent'; c.fillRect(0, y, width, Math.max(1, rowH));
      const len = span * Math.abs(r.change) / max; c.fillStyle = r.change >= 0 ? rgba(t.candleUp, 0.8) : rgba(t.candleDown, 0.85); // buy right, sell left
      c.fillRect(r.change >= 0 ? mid : mid - len, y + 1, len, Math.max(1, rowH - 2));
      if (rowH >= 9 && i % Math.ceil(12 / rowH) === 0) { c.fillStyle = t.textDim; c.fillText(r.price.toFixed(2), 2, y + rowH / 2); }
    });
    c.fillStyle = rgba(t.textDim, 0.6); c.fillRect(mid, 0, 1, hh);
    c.strokeStyle = t.warn; c.setLineDash([4, 3]);
    for (const x of hp.crossings) { const y = Math.round(yOf(x.price)) + 0.5; c.beginPath(); c.moveTo(0, y); c.lineTo(width, y); c.stroke(); c.fillStyle = t.warn; c.fillText('neutral ' + x.price.toFixed(2), width - 90, y - 6); }
    c.setLineDash([]);
    const lastPx = asOf.value === 'live' && s?.last != null && s.inst ? s.last * s.inst.tickSize : chainSpot;
    if (lastPx <= top && lastPx >= bottom) { const y = yOf(lastPx); c.strokeStyle = t.lastPrice; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(0, y); c.lineTo(width, y); c.stroke(); c.setLineDash([]); }
    c.fillStyle = t.textDim; c.fillText('sell ←  hedge change  → buy', mid - 70, hh - 6);
  }
  /** E28 TD GEX Heatmap (docs/DEFINITIONS.md#td-gex-heatmap): tiles (bucket × strike), diverging colours around 0, provisional bucket dashed. */
  function renderHeat(s: MarketStore | null) {
    const t = theme(), hm = heat;
    if (!hm) { viewInfo.replaceChildren(h('div', { class: 'dim', doc }, 'TD GEX Heatmap: loading captures…')); clear(); return; }
    const filled = hm.buckets.filter(b => b.capturedAt != null), units = hm.projectedTo && hm.missingRatio === 0 ? hm.projectedTo : hm.underlying || '';
    viewInfo.replaceChildren(h('div', { doc }, h('b', { doc }, 'TD GEX Heatmap (classic) '), `${hm.underlying ?? ''} captures · ${hm.buckets.length} buckets of ${Math.round(hm.bucketMs / 60e3)} min, ${filled.length} with a capture, ${hm.buckets.length - filled.length} blank · net GEX per strike, $ per 1.00 move (+call/−put) · strikes in ${units} · OI is the previous close's (Schwab)`),
      hm.note ? h('div', { class: 'dim', doc }, hm.note) : '', h('div', { class: 'dim', doc }, 'Each bucket uses its last capture; no capture = blank (never carried forward); the current bucket is provisional (dashed) until its end.'));
    const width = canvas.clientWidth, hh = canvas.clientHeight; if (!width || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; canvas.width = width * dpr; canvas.height = hh * dpr;
    const c = canvas.getContext('2d')!; c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = t.chartBg; c.fillRect(0, 0, width, hh);
    heatCells = []; root.dataset.heatmap = '';
    if (!hm.buckets.length || !filled.length) { c.fillStyle = t.textDim; c.font = '11px "Segoe UI", system-ui, sans-serif'; c.fillText(hm.note || 'no captures in range', 8, 16); return; }
    const y = (tile: HeatTile) => tile.price ?? tile.strike, ys = [...new Set(filled.flatMap(b => b.tiles.map(y)))].sort((a, b) => b - a);
    if (!ys.length) return;
    // Shown from the first bucket with a capture (at least the last 12 buckets); earlier blanks are only the time before capturing started.
    const first = Math.max(0, Math.min(hm.buckets.findIndex(b => b.capturedAt != null), hm.buckets.length - 12)), shown = hm.buckets.slice(first);
    const left = 46, colW = Math.max(1, (width - left - 4) / shown.length), rowH = Math.max(1, (hh - 22) / ys.length), max = heatScale(filled);
    const rowOf = new Map(ys.map((v, i) => [v, i]));
    shown.forEach((b, j) => {
      const x = left + j * colW;
      for (const tile of b.tiles) {
        const i = rowOf.get(y(tile))!, a = max > 0 ? Math.min(1, Math.abs(tile.value) / max) : 0;
        c.fillStyle = tile.value >= 0 ? rgba(t.candleUp, 0.08 + 0.87 * a) : rgba(t.candleDown, 0.08 + 0.87 * a); c.fillRect(x, 4 + i * rowH, Math.max(1, colW - 0.5), Math.max(1, rowH - 0.5));
        heatCells.push({ x, y: 4 + i * rowH, w: colW, h: rowH, b, tile });
      }
      if (!b.final && b.capturedAt != null) { c.strokeStyle = t.warn; c.setLineDash([3, 2]); c.strokeRect(x + 0.5, 4.5, colW - 1, ys.length * rowH - 1); c.setLineDash([]); }
    });
    c.font = '10px "Segoe UI", system-ui, sans-serif'; c.textBaseline = 'middle'; c.fillStyle = t.textDim;
    ys.forEach((v, i) => { if (rowH >= 9 && i % Math.ceil(12 / rowH) === 0) c.fillText(Number(v.toFixed(2)).toString(), 2, 4 + i * rowH + rowH / 2); });
    const hmTime = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
    for (let j = 0; j < shown.length; j += Math.max(1, Math.ceil(60 / colW))) c.fillText(hmTime.format(new Date(shown[j].start)), left + j * colW, hh - 8);
    const lastPx = s?.last != null && s.inst ? s.last * s.inst.tickSize : null;
    if (lastPx != null && ys.length > 1 && lastPx <= ys[0] && lastPx >= ys[ys.length - 1]) { const yy = 4 + (ys[0] - lastPx) / (ys[0] - ys[ys.length - 1]) * (ys.length - 1) * rowH + rowH / 2; c.strokeStyle = t.lastPrice; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(left, yy); c.lineTo(width, yy); c.stroke(); c.setLineDash([]); }
    const at = hover ? heatCells.find(k => hover!.x >= k.x && hover!.x < k.x + k.w && hover!.y >= k.y && hover!.y < k.y + k.h) : null;
    canvas.title = at ? `${Number(at.tile.strike.toFixed(4))} strike${at.tile.price != null && at.tile.price !== at.tile.strike ? ' → ' + at.tile.price.toFixed(2) : ''} · net GEX ${fmtBig(at.tile.value)} $/1.00 · capture ${NY_TIME.format(new Date(at.b.capturedAt!))}${at.b.final ? '' : ' (provisional)'} · OI as of the previous close (Schwab)` : '';
    const last = filled[filled.length - 1]; root.dataset.heatmap = JSON.stringify({ v: GEX_HEATMAP_VERSION, buckets: hm.buckets.length, filled: filled.length, scale: max, last: last.capturedAt, provisional: !last.final }); // inspection hook
  }
  /** E24 / E26 for the panel's selection and carry (docs/OPTIONS.md §11–13): zero gamma, regime, major/minor envelopes, expected moves. */
  let envMemo: { chain: any; key: string; a: any } | null = null;
  function renderEnvelopes(picked: any, chain: any, project: (x: number) => number, inst: any) {
    emKey = chain.underlying || null;
    const [r, q] = carry.value.split(':').map(Number), model = chain.source === 'schwab' ? 'bs' : 'black76';
    // Only the chain and the selection change these numbers, and a wide selection takes about a second: not on every print.
    const memoKey = JSON.stringify(viewSelection()) + r + ':' + q; // not the ratio: the rows below read the curve, envelopes and expected move, and px() applies the ratio each time
    const held = envMemo;
    let a: any; try { a = held && held.chain === chain && held.key === memoKey ? held.a : optionAnalytics(picked, { spot: chain.spot, model, r, q, project }); envMemo = { chain, key: memoKey, a }; } catch (e) { envTable.replaceChildren(h('tr', { doc }, h('td', { class: 'dim', doc }, (e as Error).message))); return; }
    const px = (x: number) => { const tick = inst ? toTick(inst, project(x)) : null; return inst && tick != null ? formatTick(inst, tick) : project(x).toFixed(2); };
    const rows: [string, string, string][] = [];
    rows.push(['Regime at spot (spot-repriced)', a.curve.regime + ' gamma', fmtBig(a.curve.atSpot) + ' $/1%']);
    // The label names this panel's selection: the chart level above is computed on the server's default selection, so the two can differ.
    rows.push([`Zero gamma (spot-repriced; ${describeSelection(viewSelection())})`, a.curve.zero == null ? 'none within ±10 %' : px(a.curve.zero), a.curve.roots.length > 1 ? a.curve.roots.length + ' roots: ' + a.curve.roots.map((x: number) => px(x)).join(', ') : `${a.curve.used} contracts${a.curve.skipped.noIv ? ', ' + a.curve.skipped.noIv + ' without IV left out' : ''}`]);
    const e = a.envelopes;
    rows.push(['Major envelope (put → call)', e.major ? px(e.major.low) + ' – ' + px(e.major.high) : '—', `call ${e.majorCall ?? '—'} / put ${e.majorPut ?? '—'} strike`]);
    rows.push(['Minor envelope (put → call)', e.minor ? px(e.minor.low) + ' – ' + px(e.minor.high) : '—', `call ${e.minorCall ?? '—'} / put ${e.minorPut ?? '—'} strike`]);
    for (const hz of ['day', 'm30']) { const m = a.em[hz]; rows.push([`Expected move ${hz === 'day' ? 'daily (spot × ATM IV × √(1 day / 252))' : '30-minute (spot × ATM IV × √(30 min / 390 / 252))'}`, m.status === 'ok' ? '±' + (project(m.spot + m.move) - project(m.spot)).toFixed(2) + ' (1σ) · ' + m.bands.map((b: any) => px(b.low) + '–' + px(b.high)).join(' / ') : m.reason, m.status === 'ok' ? `ATM IV ${(m.iv * 100).toFixed(1)} % (${m.expiry} ${m.strike}, ${m.sides} side${m.sides > 1 ? 's' : ''}) · 252-day year` : '']); }
    envTable.replaceChildren(h('tr', { doc }, ...['Item', 'Price', 'Basis'].map(x => h('th', { doc }, x))), ...rows.map(([l, v, b]) => h('tr', { doc }, h('td', { doc }, l), h('td', { doc }, v), h('td', { class: 'dim', doc }, b))));
  }
  function showDelay(g: GexResult | null, chain: any) {
    const t = theme(), d = (g as any)?.delayed ?? chain?.delayed ?? null, fop = (g?.source as string) === 'schwab-fop' || chain?.source === 'schwab-fop';
    const text = d === true ? 'DELAYED' : d === false ? 'REAL-TIME' : d === 'mixed' ? 'MIXED (real-time + delayed)' : fop ? 'DELAY UNKNOWN' : '';
    delayBadge.textContent = text; delayBadge.title = 'Schwab marks each record delayed (NFL) or real-time (SIP); docs/SCHWAB_TRADER_API_REFERENCE.md §11.7';
    delayBadge.style.background = d === true || d === 'mixed' ? rgba(t.warn, 0.85) : d === false ? rgba(t.candleUp, 0.8) : text ? rgba(t.textDim, 0.5) : 'transparent';
    delayBadge.style.color = text ? '#000' : '';
    root.dataset.delayed = text; // inspection hook (desk checks)
  }
  function levelRow(l: any, inst: any, last: number | null, t: any) {
    const tick = inst ? toTick(inst, l.price) : null, dist = tick != null && last != null ? tick - last : null;
    return h('tr', { doc }, h('td', { doc }, l.label), h('td', { doc }, inst && tick != null ? formatTick(inst, tick) : l.price.toFixed(2)), h('td', { class: 'dim', doc }, Number(l.source.toFixed(4)).toString()),
      h('td', { doc, style: { color: dist == null ? '' : dist > 0 ? t.candleUp : t.candleDown } }, dist == null ? '—' : (dist > 0 ? '+' : '') + dist + ' ticks'));
  }
  function clear() { const c = canvas.getContext('2d'); if (c) c.clearRect(0, 0, canvas.width, canvas.height); }
  function drawProfile(input: Row[], w: string, mode: string, expiries: string[], s: MarketStore | null, chainSpot: number | null) {
    const width = canvas.clientWidth, hh = canvas.clientHeight; if (!width || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; canvas.width = width * dpr; canvas.height = hh * dpr;
    const c = canvas.getContext('2d')!, t = theme(); c.setTransform(dpr, 0, 0, dpr, 0, 0); c.fillStyle = t.chartBg; c.fillRect(0, 0, width, hh);
    const rows = input.slice().sort((a, b) => b.price - a.price); if (!rows.length) return;
    const top0 = mode === 'expiry' ? 22 : 10, rowH = Math.max(2, (hh - top0 - 10) / rows.length);
    c.font = '10px "Segoe UI", system-ui, sans-serif'; c.textBaseline = 'middle';
    const up = rgba(t.candleUp, 0.8), down = rgba(t.candleDown, 0.85);
    if (mode === 'expiry') {
      const max = Math.max(1e-12, ...rows.map(r => r.total)), x0 = 46, span = width - x0 - 4;
      expiries.forEach((e, i) => { c.fillStyle = EXP_COLOURS[i % EXP_COLOURS.length]; c.fillRect(4 + i * 74, 6, 8, 8); c.fillStyle = t.textDim; c.fillText(e.slice(5), 15 + i * 74, 10); });
      rows.forEach((r, i) => { let x = x0; const y = top0 + i * rowH; expiries.forEach((e, k) => { const len = span * (r.byExpiry[e] || 0) / max; c.fillStyle = EXP_COLOURS[k % EXP_COLOURS.length]; c.fillRect(x, y, len, Math.max(1, rowH - 1)); x += len; }); });
    } else if (mode === 'callput') {
      const mid = width / 2, max = Math.max(1e-12, ...rows.map(r => Math.max(Math.abs(r.call), Math.abs(r.put))));
      rows.forEach((r, i) => { const y = top0 + i * rowH, lc = (width / 2 - 50) * Math.abs(r.call) / max, lp = (width / 2 - 50) * Math.abs(r.put) / max; c.fillStyle = up; c.fillRect(mid, y, lc, Math.max(1, rowH - 1)); c.fillStyle = down; c.fillRect(mid - lp, y, lp, Math.max(1, rowH - 1)); });
      c.fillStyle = rgba(t.textDim, 0.6); c.fillRect(mid, 0, 1, hh);
    } else {
      const mid = width / 2, max = Math.max(1e-12, ...rows.map(r => Math.abs(r.net)));
      rows.forEach((r, i) => { const y = top0 + i * rowH, len = (width / 2 - 50) * Math.abs(r.net) / max; c.fillStyle = r.net >= 0 ? up : down; c.fillRect(r.net >= 0 ? mid : mid - len, y, len, Math.max(1, rowH - 1)); });
      c.fillStyle = rgba(t.textDim, 0.6); c.fillRect(mid, 0, 1, hh);
    }
    if (rowH >= 9) rows.forEach((r, i) => { c.fillStyle = t.textDim; c.fillText(Number(r.strike.toFixed(4)).toString(), 2, top0 + i * rowH + rowH / 2); });
    void w;
    const lastPx = asOf.value === 'live' && s?.last != null && s.inst ? s.last * s.inst.tickSize : chainSpot;
    if (lastPx != null) {
      const top = rows[0].price, bottom = rows[rows.length - 1].price;
      if (lastPx <= top && lastPx >= bottom && top > bottom) { const y = top0 + (top - lastPx) / (top - bottom) * (rows.length - 1) * rowH + rowH / 2; c.strokeStyle = t.lastPrice; c.setLineDash([3, 3]); c.beginPath(); c.moveTo(0, y); c.lineTo(width, y); c.stroke(); c.setLineDash([]); }
    }
  }
  // Keyboard shortcuts (F19.04, src/desk/shortcuts.ts; ? lists them): each one picks the next choice of a selector, as a click would.
  const unshortcut = attachShortcuts('gamma', root, { view: () => cycleValue(view), weight: () => cycleValue(weight), split: () => cycleValue(split), expiry: () => cycleValue(expiry),
    live: () => { if (asOf.value !== 'live') { asOf.value = 'live'; asOf.dispatchEvent(new Event('change')); } } }, doc);
  return { element: root, kind: 'gamma', state: () => ({ ...state, marketId: binding.id, link: binding.link, mode: mode.value, weight: weight.value, split: split.value, expiry: pendingExpiry ?? expiry.value, window: dteWindow.value, range: range.value, units: units.value, sign: sign.value, carry: carry.value, view: view.value }), dispose: () => { stop(); off(); release?.(); ctx.setGammaChoice?.(null, owner, null); binding.dispose(); unshortcut(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}
type HeatTile = { strike: number; price: number | null; value: number };
type HeatBucket = { start: number; end: number; final: boolean; capturedAt: number | null; tiles: HeatTile[]; spot: number | null; ratio: number | null; partial: boolean; error: string | null };
type HeatReply = { version: string; underlying: string | null; projectedTo: string | null; bucketMs: number; from: number | null; until: number | null; buckets: HeatBucket[]; note: string; captures: number; missingRatio: number };
type HeatCell = { x: number; y: number; w: number; h: number; b: HeatBucket; tile: HeatTile };
function fmtBig(v: number) { const a = Math.abs(v); return (v < 0 ? '−' : '') + (a >= 1e12 ? (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : a.toFixed(a >= 10 ? 0 : 2)); }

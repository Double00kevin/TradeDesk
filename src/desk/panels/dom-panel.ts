// Read-only depth-of-market ladder with order-flow columns (no order entry by design). Rules: docs/DOM.md (DOM_VERSION 2).
// Resting size comes from market-by-price (includes implied) inside the published depth and market-by-order beyond it, or
// from one book only (per DOM); executed volume, user profiles, pull/stack, order counts, change from prior close / open,
// big trades and detector marks are shown per price, each column with its unit; POC Dynamic, Session Imbalance and Volume
// Swing columns (DOM adaptations, docs/DEFINITIONS.md#tape-dom-residuals). Lower strips: Deep Delta, Delta Bar, CVD (size
// filters), Book Speed (coverage), Spread (smoothing) and Cumulative Iceberg/Stop (E19). Calculations live in
// src/desk/dom.ts and src/core/domstudies.mjs; keyboard shortcuts in src/desk/shortcuts.ts.

import { h, icon, menu, dialog, form, toast, type Field } from '../ui';
import { theme, rgba, sideColor, onTheme } from '../theme';
import { formatTick, formatVolume } from '../../core/instrument.mjs';
import { marketBinding, frameLoop } from './market-panel';
import { renderInfo, type RenderInfo } from '../render-info';
import { BarBuilder } from '../bars';
import { vwapConfig, anchorToUs, parseAnchor, ladderMarks, vwapCoverage } from '../../core/vwap.mjs';
import { segmentStart, exchangeClock } from '../../core/session.mjs';
import { deepDelta, DEEPDELTA_UNITS } from '../../core/deepdelta.mjs';
import { DEEPDELTA_UNIT_OPTIONS } from '../chart/study-defs';
/** A saved or typed Deep Delta unit: one the calculation takes (Order included, residuals-final item 1), else Volume. */
export const ddUnit = (x: unknown) => (DEEPDELTA_UNITS as readonly string[]).includes(String(x)) ? String(x) : 'volume';
import { bookStateText } from '../../core/source-status.mjs';
import { makersText, makersHover } from '../makers';
import {
  domFeaturesInUse, domFeatureStates, DOM_VERSION, TradedSince, tradedRows, spreadInfo, bookSource, levelAt, mbpRange, coverage, filterOrders, cleanProfiles, profileFromUs, domClockUs, profileValue, profileLabel,
  instrumentContext, changeFrom, DomNav, marketOpen, bookHealth, signalRows, signalText, BigTradesSince, FlowBuckets, deltaBars, cvdSeries, bookSpeedSeries, groupingText,
  PROFILE_KINDS, PROFILE_SCOPES, type BookChoice, type ChangeUnit, type ProfileSpec, type TradedRow,
} from '../dom';
import { domFlow, auctionMaskedTape } from '../../core/ownflow.mjs';
import { auctionPrintsCached, AUCTION_RULE_TEXT } from '../../core/auctions.mjs';
import { readDomVolumeSettings, domVolumeColumn } from '../../core/volumestudy.mjs';
import { domImportantLevels, PocDynamic, pocMarks, sessionImbalanceRows, volumeSwingMarks, iceStopBuckets, CvdFlow, cvdFilterText, bookSpeedCoverage, spreadSmoothed, OrderFilterCache } from '../../core/domstudies.mjs';
import { studyParams } from '../../core/studylib.mjs';
import { attachShortcuts } from '../shortcuts';
import { regimeOf, regimeDisplayOf } from '../chart/heat-derived';
import { wrapLines } from '../chart/series';
import { regimeDisplayText } from '../../core/regime.mjs';
import { capabilityMatrix, featureState } from '../../core/capabilities.mjs';
import { sourceOf, observedFor } from '../instrument-info';
import { sessionKey } from '../../core/session.mjs';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

type Fixed = 'sellTraded' | 'bid' | 'price' | 'ask' | 'buyTraded' | 'noSideTraded' | 'volume' | 'delta' | 'pullstack' | 'orders' | 'makers' | 'lastSize' | 'vwap' | 'chgClose' | 'chgOpen' | 'bigTrades' | 'signals' | 'td' | 'dpoc' | 'sessImb' | 'vswing' | 'important';
type Column = Fixed | `prof:${string}`;
/** kind: what the numbers are — resting (passive state), executed (trades), change (of resting size), count, mark (price marks / detector marks), price. */
type Info = { label: string; width: number; unit: string; kind: 'resting' | 'executed' | 'change' | 'count' | 'mark' | 'price'; def: string };
const COLUMN_INFO: Record<Fixed, Info> = {
  sellTraded: { label: 'Sold', width: 52, unit: 'exec ct', kind: 'executed', def: 'Contracts executed at the price by seller-aggressor orders (hit the bid) since the traded reset' },
  bid: { label: 'Bid', width: 64, unit: 'rest ct', kind: 'resting', def: 'Resting bid contracts at the price (MBP includes implied; MBO individual orders)' },
  price: { label: 'Price', width: 76, unit: 'price', kind: 'price', def: 'Price row (tick)' },
  ask: { label: 'Ask', width: 64, unit: 'rest ct', kind: 'resting', def: 'Resting ask contracts at the price' },
  buyTraded: { label: 'Bought', width: 52, unit: 'exec ct', kind: 'executed', def: 'Contracts executed at the price by buyer-aggressor orders (lifted the offer) since the traded reset' },
  noSideTraded: { label: 'No side', width: 52, unit: 'exec ct', kind: 'executed', def: 'Contracts executed at the price with no aggressor side reported, since the traded reset (never assigned a side)' },
  volume: { label: 'VP', width: 80, unit: 'exec ct', kind: 'executed', def: 'Session volume profile: every contract executed at the price this session (no side included)' },
  delta: { label: 'Δ', width: 56, unit: 'exec ct', kind: 'executed', def: 'Session delta at the price: buyer − seller aggressor contracts; no-side contracts left out' },
  pullstack: { label: 'P/S', width: 50, unit: 'Δ rest ct', kind: 'change', def: 'Change of resting contracts at the price over the pull/stack window' },
  orders: { label: '#Ord', width: 44, unit: 'orders', kind: 'count', def: 'Resting orders at the price as the source reports them (MBP counts, MBO orders, or Schwab market-maker quotes across both books); never inferred' },
  makers: { label: 'MMs', width: 120, unit: 'id shares', kind: 'count', def: 'Market makers quoting at the price as the source reports them — Schwab books: each maker id with its shares, largest first, from both exchanges (Nasdaq and NYSE); hover the row for every quote with its venue and quote time. Blank on sources without maker lists; never inferred' },
  lastSize: { label: 'Last', width: 44, unit: 'exec ct', kind: 'executed', def: 'Size of the latest print at the price since the traded reset' },
  vwap: { label: 'VWAP', width: 58, unit: 'mark', kind: 'mark', def: 'Rows nearest the VWAP and each envelope' },
  chgClose: { label: 'Chg cls', width: 54, unit: '', kind: 'mark', def: 'Change of the row price from the prior close (prior settlement or the previous session\'s last trade)' },
  chgOpen: { label: 'Chg opn', width: 54, unit: '', kind: 'mark', def: 'Change of the row price from the session open' },
  bigTrades: { label: 'Big', width: 52, unit: 'orders', kind: 'executed', def: 'Aggressive orders of at least the Big Trades size at their volume-weighted price: count, largest. Grouped by aggressor order id where the print carries one, else by exchange time and side (the footer says which)' },
  signals: { label: 'Sig', width: 44, unit: 'marks', kind: 'mark', def: 'Detector marks in the lookback: A absorption, S stop run, W sweep, I iceberg (our unvalidated rules)' },
  dpoc: { label: 'POC', width: 54, unit: 'mark', kind: 'mark', def: 'POC Dynamic (DOM): developing POC, VAH and VAL of the DOM session (or RTH segment) from the tape; p1–p3 the previous POCs of its path by minute (developing, provisional)' },
  sessImb: { label: 'S.Imb', width: 46, unit: 'marks', kind: 'mark', def: 'Session Imbalance (DOM, TradeDesk definition): B buy / S sell diagonal imbalance of the session\'s traded rows (ratio 3, minimum 50, zero opposite skipped); stacked runs of 3 shaded; no-side contracts never compared' },
  vswing: { label: 'V.Swing', width: 64, unit: 'leg ct', kind: 'executed', def: 'Volume Swing (DOM): volume of each Zig Zag leg on the DOM\'s own time bars, at the price of the swing ending it (H high, L low); lower case with … = the developing leg (provisional)' },
  important: { label: 'Lvls', width: 64, unit: 'marks', kind: 'mark', def: 'Important Levels (DOM, TradeDesk definition): the chart study lib:tdimportant on the DOM\'s one-minute bars — PDH / PDL / PDC, prior POC / VAH / VAL, session OPEN (defaults), H / L and ONH / ONL when set, typed levels — at their price rows (newest bar)' },
  td: { label: 'TD', width: 50, unit: 'marks', kind: 'mark', def: 'TradeDesk own studies at the price (step 11a, default settings): W confirmed TD Wall (w candidate; MBP-inferred, the row is outlined), R<n> TD Reload band with n reloads, P pressure / A absorption level of TD Pace' },
};
const DEFAULT_COLUMNS: Column[] = ['pullstack', 'sellTraded', 'bid', 'price', 'ask', 'buyTraded', 'volume', 'delta', 'orders'];
const STRIP_H: Record<string, number> = { deepDelta: 72, deltaBar: 56, cvd: 56, bookSpeed: 50, spread: 50, iceStop: 56 };
const clamp = (x: any, lo: number, hi: number, d: number) => { const n = Number(x); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

export function createDomPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel dom-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  const canvas = h('canvas', { class: 'dom-canvas', tabIndex: 0, doc });
  root.append(header, h('div', { class: 'dom-area', doc }, canvas));
  let profiles: ProfileSpec[] = cleanProfiles(state.profiles);
  const isColumn = (c: unknown): c is Column => typeof c === 'string' && (c in COLUMN_INFO || (c.startsWith('prof:') && profiles.some(p => 'prof:' + p.id === c)));
  let columns: Column[] = Array.isArray(state.columns) ? state.columns.filter(isColumn) : [...DEFAULT_COLUMNS]; if (!columns.includes('price')) columns.push('price');
  let widths: Record<string, number> = { ...(state.widths || {}) };
  let rowH: number = state.rowH || 17, psSeconds: number = state.psSeconds || 5, psMode: 'net' | 'exFills' = state.psMode === 'exFills' ? 'exFills' : 'net';
  let source: BookChoice = ['auto', 'mbp', 'mbo'].includes(state.source) ? state.source : 'auto', minOrder = clamp(state.minOrder, 0, 1e6, 0);
  let chgUnit: ChangeUnit = ['ticks', 'price', 'percent'].includes(state.chgUnit) ? state.chgUnit : 'ticks';
  let big = { min: clamp(state.big?.min, 1, 1e6, 20), scope: state.big?.scope === 'minutes' ? 'minutes' : 'reset', minutes: clamp(state.big?.minutes, 1, 1440, 15) };
  let sig = { lookback: clamp(state.signals?.lookback, 1, 86400, 300), kinds: typeof state.signals?.kinds === 'string' ? state.signals.kinds.replace(/[^ASWI]/g, '') : 'ASWI' };
  let strips = { deltaBar: false, cvd: false, bookSpeed: false, spread: false, iceStop: false, ...(state.strips || {}) } as Record<'deltaBar' | 'cvd' | 'bookSpeed' | 'spread' | 'iceStop', boolean>;
  let flow = { cvdFrom: clamp(state.flow?.cvdFrom, 0, 1e18, 0), cvdBucket: clamp(state.flow?.cvdBucket, 1, 3600, 30), cvdCount: clamp(state.flow?.cvdCount, 5, 400, 60), dbSeconds: clamp(state.flow?.dbSeconds, 1, 3600, 60), dbCount: clamp(state.flow?.dbCount, 5, 200, 30),
    speedWindow: clamp(state.flow?.speedWindow, 5, 3600, 120), speedSmooth: clamp(state.flow?.speedSmooth, 1, 100, 4), spreadWindow: clamp(state.flow?.spreadWindow, 5, 3600, 120),
    // CVD size filter (DEFINITIONS #td-dom-cvd-filter), Spread smoothing (#td-dom-spread-smoothing), E19 strip buckets.
    cvdUnit: state.flow?.cvdUnit === 'order' ? 'order' : 'print', cvdMin: clamp(state.flow?.cvdMin, 0, 1e7, 0), cvdMax: clamp(state.flow?.cvdMax, 0, 1e7, 0),
    spreadSmooth: ['none', 'ema', 'sma'].includes(state.flow?.spreadSmooth) ? state.flow.spreadSmooth : 'none', spreadN: clamp(state.flow?.spreadN, 1, 100, 4), iceBucket: clamp(state.flow?.iceBucket, 1, 3600, 60), iceCount: clamp(state.flow?.iceCount, 5, 400, 60) };
  // DOM variants (DEFINITIONS #tape-dom-residuals): POC Dynamic scope and value area, Volume Swing bars and reversal.
  let variants = { pocScope: state.variants?.pocScope === 'rth' ? 'rth' : 'session', pocVa: clamp(state.variants?.pocVa, 50, 95, 70), swingSeconds: clamp(state.variants?.swingSeconds, 5, 3600, 60), swingReversal: clamp(state.variants?.swingReversal, 1, 100000, 20) };
  // Volume column (VP) settings and auction prints (DEFINITIONS #volume-study, #auction-vwap-dom).
  let volSet = readDomVolumeSettings(state.volume), auctions: 'include' | 'exclude' = state.auctions === 'exclude' ? 'exclude' : 'include';
  /** The tape the executed columns read: the store's, or (auctions excluded) its auction-masked view; and the accumulators' key. */
  const scannerOf = (s: MarketStore) => auctions === 'exclude' ? auctionPrintsCached(s.tape, String(s.inst.exchange || 'CME'), (s.inst as any).root || null) : null;
  const tapeOf = (s: MarketStore): any => { const sc = scannerOf(s); return sc ? auctionMaskedTape(s.tape, sc) : s.tape; };
  const accKey = (s: MarketStore) => String(s.resets) + (auctions === 'exclude' ? '|xa' : '');
  const sessX = new TradedSince();
  // Important Levels column (DEFINITIONS #dom-important-levels): the chart study's settings that the DOM offers.
  let levels = { current: state.levels?.current === true, overnight: state.levels?.overnight === true, touched: state.levels?.touched === true, custom: typeof state.levels?.custom === 'string' ? state.levels.custom : '' };
  let showUnits = state.showUnits !== false, showContext = state.showContext !== false, ownLine = state.ownLine === true;
  let store: MarketStore | null = null, seen = '', tradedFrom: number = state.tradedFrom || 0, lastW = 0, lastH = 0;
  const nav = new DomNav();
  /** The last frame's row layout (first row's tick, first row's top, row count): a hover over a row finds its price here. */
  let layout = { top: 0, top0: 0, rows: 0 };
  /** Hover text for the row under `y`: the maker quotes behind its bid and ask levels (Schwab books), else ''. */
  const rowHover = (y: number) => {
    const s = store; if (!s?.ready || !s.makers || !layout.rows) return '';
    const i = Math.floor((y - layout.top0) / rowH); if (i < 0 || i >= layout.rows) return '';
    const k = layout.top - i, b = s.makers.bids.get(k), a = s.makers.asks.get(k); if (!b && !a) return '';
    return [b ? makersHover('bid', formatTick(s.inst, k), b) : '', a ? makersHover('ask', formatTick(s.inst, k), a) : ''].filter(Boolean).join('\n');
  };
  /** Pull/stack samples on the data clock: { t µs, levels tick → signed resting size (bid +, ask −) }. */
  const history: { t: number; levels: Map<number, number> }[] = [];
  const traded = new TradedSince(), profAcc = new Map<string, TradedSince>(), bigAcc = new BigTradesSince(), cvdAcc = new CvdFlow(), dbAcc = new FlowBuckets();
  const sessAcc = new TradedSince(), pocAcc = new PocDynamic();
  /**
   * Individual orders of visible levels (minimum order size filter, DEFINITIONS #td-order-filter-incremental): a level is
   * read again as soon as its MBO size or count changes (no once-a-second wait), and every level every 5 s.
   */
  const orderCache = new OrderFilterCache(5000, 80); let visibleRows: number[] = [], orderTimer: any = null;
  const save = () => Object.assign(state, { columns, widths, rowH, psSeconds, psMode, source, minOrder, chgUnit, big, signals: sig, strips, flow, variants, levels, showUnits, showContext, ownLine, profiles, tradedFrom, volume: volSet, auctions });
  const redraw = () => { seen = ''; };
  const offTheme = onTheme(() => redraw()); // a theme change repaints the ladder (a paused replay has no data change to trigger it)
  /** The data clock (docs/DOM.md): replay → the later of the store's replay position and the hub's replay clock (domClockUs), live → the wall clock. */
  const nowUs = () => { const id = binding ? binding.id : null; return domClockUs(id, store?.replayAt?.clockUs, ctx.replayOf(id)?.clockUs, Date.now()); };

  header.append(h('span', { class: 'tb-spacer', doc }),
    h('button', { class: 'btn small outline', title: 'Reset traded columns (Sold, Bought, No side, Last, Big Trades since reset) at the data clock', doc, onclick: () => { tradedFrom = nowUs(); save(); redraw(); } }, 'Reset'),
    h('button', { class: 'btn small outline', title: 'Center on last price and follow (C)', doc, onclick: () => { nav.recenter(); redraw(); } }, 'Center'),
    h('button', { class: 'icon-button', title: 'Columns and settings', doc, onclick: (e: MouseEvent) => openSettingsMenu(e) }, icon('settings', '', doc)));
  const binding = marketBinding(ctx, state, doc, header, (s, keepView) => { store = s; if (!keepView) nav.recenter(); history.length = 0; orderCache.clear(); redraw(); }, title, 'DOM');

  // VWAP + envelopes on the ladder (src/core/vwap.mjs, the chart study's calculation; docs/STUDIES.md#vwap).
  let vwapCfg: { mode: string; value: number; anchor: string; envelope: string; bands: number[] } = { mode: 'session', value: 30, anchor: '', envelope: 'sd', bands: [1, 2, 0], ...(state.vwap || {}) };
  let vwapState: { resets: number; tape: unknown; builder: BarBuilder; cache: Record<string, any> } | null = null, vwapCov: { complete: boolean; text: string } | null = null;
  function vwapNow(s: MarketStore) {
    if (!vwapState || vwapState.resets !== s.resets || vwapState.tape !== s.tape) vwapState = { resets: s.resets, tape: s.tape, builder: new BarBuilder({ kind: 'time', seconds: 60 }, s.sessionStart), cache: {} };
    vwapState.builder.update(s.tape);
    const bars = vwapState.builder.bars; if (!bars.length) return null;
    const exchange = String(s.inst.exchange), bands = vwapCfg.bands.filter(b => b > 0);
    const sc = scannerOf(s), rth = vwapCfg.mode === 'rth', cfg = { mode: rth ? 'session' : vwapCfg.mode, value: vwapCfg.value, anchorUs: anchorToUs(vwapCfg.anchor, exchange), envelope: vwapCfg.envelope as 'sd' | 'percent', bands, sessionOf: (start: number) => segmentStart(exchange, start / 1000, rth ? 'rth' : 'eth'), exchange, skip: sc ? sc.rows : null };
    const r = vwapConfig(bars, s.tape, cfg, vwapState.cache);
    vwapCov = vwapCoverage(bars, s.tape, cfg, r);
    const k = bars.length - 1; if (r.mid[k] == null) return null;
    return { mid: r.mid[k]!, bands, upper: r.upper.map(u => u[k]), lower: r.lower.map(l => l[k]), last: bars[k].last };
  }
  // Deep Delta strip (the DOM's own Deep Delta, settings separate from any chart's; src/core/deepdelta.mjs).
  type DdCfg = { on: boolean; seconds: number; count: number; mode: string; input: string; ranges: { enabled: boolean; min: number; max: number }[]; threshold: number };
  let ddCfg: DdCfg = { on: false, seconds: 60, count: 30, mode: 'ranges', input: 'volume', ranges: [{ enabled: true, min: 1, max: 5 }, { enabled: true, min: 5, max: 20 }, { enabled: true, min: 20, max: 0 }, { enabled: false, min: 0, max: 0 }], threshold: 0, ...(state.deepDelta || {}) };
  ddCfg.input = ddUnit(ddCfg.input);
  let ddState: { resets: number; tape: unknown; builder: BarBuilder; cache: Record<string, any> } | null = null;
  function ddNow(s: MarketStore) {
    if (!ddState || ddState.resets !== s.resets || ddState.tape !== s.tape) ddState = { resets: s.resets, tape: s.tape, builder: new BarBuilder({ kind: 'time', seconds: ddCfg.seconds }, s.sessionStart), cache: {} };
    ddState.builder.update(s.tape);
    return { bars: ddState.builder.bars, ...deepDelta(ddState.builder.bars, s.tape, { mode: ddCfg.mode as any, input: ddCfg.input, ranges: ddCfg.ranges, threshold: ddCfg.threshold }, ddState.cache) };
  }
  // Volume Swing (DOM): the DOM's own time bars of the session (BarBuilder, as the chart's time bars) and the chart study's legs.
  let vsState: { resets: number; tape: unknown; seconds: number; builder: BarBuilder } | null = null;
  function swingNow(s: MarketStore) {
    const tp = tapeOf(s);
    if (!vsState || vsState.resets !== s.resets || vsState.tape !== tp || vsState.seconds !== variants.swingSeconds) vsState = { resets: s.resets, tape: tp, seconds: variants.swingSeconds, builder: new BarBuilder({ kind: 'time', seconds: variants.swingSeconds }, s.sessionStart) };
    vsState.builder.update(tp);
    const bars = vsState.builder.bars.filter(b => b.start >= s.sessionStart);
    return volumeSwingMarks(bars, studyParams('tdvolswing', { mode: 'ticks', reversal: variants.swingReversal }));
  }
  // Important Levels (DOM): the chart study on the DOM's own one-minute bars (the chart's session rule), recomputed when the tape grows (at most once a second).
  let impState: { resets: number; tape: unknown; builder: BarBuilder; key: string; at: number; out: ReturnType<typeof domImportantLevels> | null; err: string } | null = null;
  function importantNow(s: MarketStore) {
    if (!impState || impState.resets !== s.resets || impState.tape !== s.tape) impState = { resets: s.resets, tape: s.tape, builder: new BarBuilder({ kind: 'time', seconds: 60 }, s.sessionStart), key: '', at: 0, out: null, err: '' };
    const key = s.tape.length + ':' + JSON.stringify(levels), t = Date.now();
    if (impState.out && (impState.key === key || t - impState.at < 1000)) return impState;
    impState.builder.update(s.tape);
    const sk = sessionKey(String(s.inst.exchange || 'CME'), (s.inst as any).root || s.inst.symbol || null), sessionOf = (us: number) => segmentStart(sk, Math.floor(us / 60e6) * 60e3, 'eth');
    try { impState.out = domImportantLevels(impState.builder.bars, { prior: 1, profile: 1, open: 1, current: levels.current ? 1 : 0, overnight: levels.overnight ? 1 : 0, touched: levels.touched ? 1 : 0, custom: levels.custom }, sessionOf, s.inst.tickSize, sk); impState.err = ''; }
    catch (e) { impState.out = null; impState.err = String((e as Error).message); }
    impState.key = key; impState.at = t; return impState;
  }
  // F17.03 (DEFINITIONS #dom-disabled-reasons): the market's capability matrix, as the chart's (instrument details' rows).
  let capMemo: { status: unknown; id: string; m: any } | null = null;
  function capabilities(s: MarketStore) {
    const st = (ctx.stores as any).status, id = String(s.id || '');
    if (!id) return null;
    if (capMemo && capMemo.status === st && capMemo.id === id) return capMemo.m;
    const { source, recordedFrom } = sourceOf(id, st); capMemo = { status: st, id, m: capabilityMatrix(source, s.inst, observedFor(id, st), recordedFrom) }; return capMemo.m;
  }
  const vwapLabel = () => vwapCfg.mode === 'session' || vwapCfg.mode === 'rth' || vwapCfg.mode === 'week' || vwapCfg.mode === 'month' ? ({ session: 'session', rth: 'RTH', week: 'weekly', month: 'monthly' } as Record<string, string>)[vwapCfg.mode] + (vwapCov && !vwapCov.complete ? ' ⚠' : '') : vwapCfg.mode === 'anchored' ? 'from ' + (vwapCfg.anchor || '(no anchor set)') : 'rolling ' + vwapCfg.value + ({ seconds: 's', minutes: 'm', orders: ' orders' } as Record<string, string>)[vwapCfg.mode];

  function info(c: Column): Info {
    if (c.startsWith('prof:')) { const p = profiles.find(q => 'prof:' + q.id === c); return { label: p ? profileLabel(p) : '?', width: 70, unit: 'exec ct', kind: 'executed', def: p ? 'Profile ' + p.id + ': ' + p.kind + ' of executed contracts, ' + (p.scope === 'reset' ? 'since its own reset' + (p.resetUs ? '' : ' (not reset yet: session start)') : p.scope === 'rth' ? 'RTH segment' : 'session') : '' }; }
    const i = COLUMN_INFO[c as Fixed];
    if (c === 'chgClose' || c === 'chgOpen') return { ...i, unit: chgUnit === 'percent' ? '%' : chgUnit };
    if (c === 'volume' && volSet.unit === 'percent') return { ...i, unit: '% session', def: i.def + ' — shown as a percentage of the session\'s executed contracts (VP column units)' };
    if (c === 'pullstack') return { ...i, label: psMode === 'exFills' ? 'P/S ex' : 'P/S', def: i.def + (psMode === 'exFills' ? ', excluding executions (approximate: MBP change + volume executed against that side in the window)' : ' (net: includes fills)') };
    return i;
  }
  const baseWidth = (c: Column) => clamp(widths[c], 24, 240, info(c).width);
  function scaleX() { const total = columns.reduce((n, c) => n + baseWidth(c), 0); return Math.max(0.6, canvas.clientWidth / total); }
  function columnAt(x: number) { let left = 0; const sx = scaleX(); for (const c of columns) { const w = baseWidth(c) * sx; if (x >= left && x < left + w) return { col: c, left, w }; left += w; } return null; }

  // ---- settings ----
  function openSettingsMenu(e: MouseEvent) {
    menu({ x: e?.clientX ?? 0, y: e?.clientY ?? 0, doc }, [
      { label: 'Columns and layout…', action: () => void columnSettings() }, { label: 'Book source and order filter…', action: () => void bookSettings() },
      { label: 'Profiles…', action: () => void profileSettings() }, { label: 'Catalog: big trades, signals, strips…', action: () => void catalogSettings() },
      { label: 'VWAP and Deep Delta…', action: () => void studySettings() },
    ]);
  }
  async function ask(titleText: string, fields: Field[], values: Record<string, any>, hint = '') {
    const f = form(fields, values, doc), body = h('div', { doc }, f.el, hint ? h('p', { class: 'form-hint', doc }, hint) : null);
    return await dialog(titleText, body, [{ id: 'cancel', label: 'Cancel', kind: 'outline' }, { id: 'save', label: 'Save', kind: 'primary' }], doc) === 'save' ? f.get() : null;
  }
  async function columnSettings() {
    const all = [...Object.keys(COLUMN_INFO), ...profiles.map(p => 'prof:' + p.id)] as Column[];
    const v = await ask('DOM columns', [...all.map(c => ({ key: 'show:' + c, label: 'Show ' + info(c).label + ' (' + (info(c).unit || 'change') + ')', type: 'toggle' as const })), ...all.map(c => ({ key: 'w:' + c, label: info(c).label + ' width (px)', type: 'number' as const, min: 24, max: 240, step: 1 })),
      { key: 'rowH', label: 'Row height (px)', type: 'number', min: 11, max: 32, step: 1 }, { key: 'psSeconds', label: 'Pull/stack window (seconds, data clock)', type: 'number', min: 1, max: 60, step: 1 },
      { key: 'psMode', label: 'Pull/stack', type: 'select', options: [['net', 'Net change (includes fills)'], ['exFills', 'Excluding executions (approximate)']] },
      { key: 'chgUnit', label: 'Change columns unit', type: 'select', options: [['ticks', 'Ticks'], ['price', 'Price'], ['percent', 'Percent']] },
      { key: 'showUnits', label: 'Unit line under the headers', type: 'toggle' }, { key: 'showContext', label: 'Instrument context line', type: 'toggle' }],
    { ...Object.fromEntries(all.flatMap(c => [['show:' + c, columns.includes(c)], ['w:' + c, Math.round(baseWidth(c))]])), rowH, psSeconds, psMode, chgUnit, showUnits, showContext },
    'Move columns with the menu on a column header; resize by dragging a header edge. No column sends orders.');
    if (!v) return;
    const next = columns.filter(c => v['show:' + c]); for (const c of all) if (v['show:' + c] && !next.includes(c)) next.push(c); if (!next.includes('price')) next.push('price');
    columns = next; for (const c of all) { const w = clamp(v['w:' + c], 24, 240, info(c).width); if (w !== info(c).width) widths[c] = w; else delete widths[c]; }
    rowH = clamp(v.rowH, 11, 32, 17); psSeconds = clamp(v.psSeconds, 1, 60, 5); psMode = v.psMode === 'exFills' ? 'exFills' : 'net'; chgUnit = ['ticks', 'price', 'percent'].includes(v.chgUnit) ? v.chgUnit : 'ticks';
    showUnits = Boolean(v.showUnits); showContext = Boolean(v.showContext); save(); redraw();
  }
  async function bookSettings() {
    const v = await ask('DOM book source', [{ key: 'source', label: 'Book', type: 'select', options: [['auto', 'Auto: MBP inside the published depth, MBO beyond'], ['mbp', 'MBP only (aggregated, includes implied)'], ['mbo', 'MBO only (individual orders, implied excluded)']] },
      { key: 'minOrder', label: 'Minimum order size (0 = off; needs MBO)', type: 'number', min: 0, max: 1e6, step: 1 }], { source, minOrder },
    'The minimum order size filters individual MBO orders (implied liquidity excluded). Market-maker exclusion is not offered: order ids do not identify participants.');
    if (!v) return;
    source = ['auto', 'mbp', 'mbo'].includes(v.source) ? v.source : 'auto'; minOrder = clamp(v.minOrder, 0, 1e6, 0); orderCache.clear(); save(); redraw(); armOrders();
  }
  async function profileSettings() {
    const slots = [0, 1, 2, 3], cur = slots.map(i => profiles[i]);
    const v = await ask('DOM profiles', slots.flatMap(i => [{ key: 'on' + i, label: 'Profile ' + (i + 1), type: 'toggle' as const }, { key: 'kind' + i, label: 'Profile ' + (i + 1) + ' shows', type: 'select' as const, options: PROFILE_KINDS.map(k => [k, ({ volume: 'Volume (every side)', delta: 'Delta (buy − sell)', bid: 'Bid (sell aggressor)', ask: 'Ask (buy aggressor)', bidask: 'Bid / ask' } as Record<string, string>)[k]] as [string, string]) },
      { key: 'scope' + i, label: 'Profile ' + (i + 1) + ' scope', type: 'select' as const, options: PROFILE_SCOPES.map(k => [k, ({ session: 'Session (ETH)', rth: 'RTH segment', reset: 'Since its own reset' } as Record<string, string>)[k]] as [string, string]) }]),
    Object.fromEntries(slots.flatMap(i => [['on' + i, !!cur[i]], ['kind' + i, cur[i]?.kind || 'volume'], ['scope' + i, cur[i]?.scope || 'reset']])), 'Each profile resets on its own (menu on its column header); a reset deletes no recorded data.');
    if (!v) return;
    const next: ProfileSpec[] = []; for (const i of slots) if (v['on' + i]) { const old = cur[i]; next.push({ id: old?.id || 'p' + (Math.max(0, ...profiles.map(p => +p.id.slice(1)), ...next.map(p => +p.id.slice(1))) + 1), kind: v['kind' + i], scope: v['scope' + i], resetUs: old?.resetUs || 0 }); }
    profiles = cleanProfiles(next);
    columns = columns.filter(c => !c.startsWith('prof:') || profiles.some(p => 'prof:' + p.id === c));
    for (const p of profiles) if (!columns.includes(('prof:' + p.id) as Column)) columns.push(('prof:' + p.id) as Column);
    save(); redraw();
  }
  async function catalogSettings() {
    const v = await ask('DOM catalog', [
      { key: 'bigMin', label: 'Big Trades: minimum aggressive order (contracts)', type: 'number', min: 1, max: 1e6, step: 1 }, { key: 'bigScope', label: 'Big Trades: scope', type: 'select', options: [['reset', 'Since the traded reset'], ['minutes', 'Last N minutes']] },
      { key: 'bigMinutes', label: 'Big Trades: minutes', type: 'number', min: 1, max: 1440, step: 1 },
      { key: 'sigLookback', label: 'Signals: lookback (seconds)', type: 'number', min: 1, max: 86400, step: 1 },
      ...(['A', 'S', 'W', 'I'] as const).map(k => ({ key: 'sig' + k, label: 'Signals: ' + ({ A: 'Absorption (A)', S: 'Stop Run (S)', W: 'other sweeps (W)', I: 'Icebergs (I)' } as const)[k], type: 'toggle' as const })),
      { key: 'deltaBar', label: 'Delta Bar strip', type: 'toggle' }, { key: 'dbSeconds', label: 'Delta Bar: seconds per bar', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'dbCount', label: 'Delta Bar: bars', type: 'number', min: 5, max: 200, step: 1 },
      { key: 'cvd', label: 'CVD strip', type: 'toggle' }, { key: 'cvdBucket', label: 'CVD: seconds per point', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'cvdCount', label: 'CVD: points', type: 'number', min: 5, max: 400, step: 1 },
      { key: 'cvdUnit', label: 'CVD: size filter applies to', type: 'select', options: [['print', 'Each print'], ['order', 'Each aggressive order (aggressor id, else time + side)']] },
      { key: 'cvdMin', label: 'CVD: minimum size (0 = none)', type: 'number', min: 0, max: 1e7, step: 1 }, { key: 'cvdMax', label: 'CVD: maximum size (0 = none)', type: 'number', min: 0, max: 1e7, step: 1 },
      { key: 'bookSpeed', label: 'Book Speed strip', type: 'toggle' }, { key: 'speedWindow', label: 'Book Speed: window (seconds)', type: 'number', min: 5, max: 3600, step: 1 }, { key: 'speedSmooth', label: 'Book Speed: smoothing (columns of 250 ms)', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'spread', label: 'Spread Bid/Ask strip', type: 'toggle' }, { key: 'spreadWindow', label: 'Spread: window (seconds)', type: 'number', min: 5, max: 3600, step: 1 },
      { key: 'spreadSmooth', label: 'Spread: smoothing (restarts after a gap)', type: 'select', options: [['none', 'None'], ['ema', 'EMA'], ['sma', 'SMA']] }, { key: 'spreadN', label: 'Spread: smoothing length (columns of 250 ms)', type: 'number', min: 1, max: 100, step: 1 },
      { key: 'iceStop', label: 'Cumulative Iceberg / Stop strip (E19)', type: 'toggle' }, { key: 'iceBucket', label: 'Cumulative Iceberg / Stop: seconds per point', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'iceCount', label: 'Cumulative Iceberg / Stop: points', type: 'number', min: 5, max: 400, step: 1 },
      { key: 'pocScope', label: 'POC Dynamic column: profile from', type: 'select', options: [['session', 'Session (ETH)'], ['rth', 'RTH segment']] }, { key: 'pocVa', label: 'POC Dynamic: value area (%)', type: 'number', min: 50, max: 95, step: 1 },
      { key: 'swingSeconds', label: 'Volume Swing column: seconds per bar', type: 'number', min: 5, max: 3600, step: 1 }, { key: 'swingReversal', label: 'Volume Swing: Zig Zag reversal (ticks)', type: 'number', min: 1, max: 100000, step: 1 },
      { key: 'lvCurrent', label: 'Important Levels column: session high / low so far (H / L)', type: 'toggle' }, { key: 'lvOvernight', label: 'Important Levels: overnight high / low (ONH / ONL)', type: 'toggle' },
      { key: 'lvTouched', label: 'Important Levels: end a prior / overnight level after the bar that touched it', type: 'toggle' }, { key: 'lvCustom', label: 'Important Levels: typed levels ("price [label]; …", price units)', type: 'text' },
      { key: 'ownLine', label: 'TradeDesk own-studies line (TD Regime, Liquidity Tracker, Liquidity Scan, instant speed, Sprint)', type: 'toggle' },
      { key: 'volColour', label: 'VP column: colour', type: 'select', options: [['plain', 'Plain (default)'], ['side', 'Split sell / buy / no side']] },
      { key: 'volNoSide', label: 'VP column: no-side volume', type: 'select', options: [['include', 'Include (default)'], ['exclude', 'Leave out (sell + buy)']] },
      { key: 'volUnit', label: 'VP column: units', type: 'select', options: [['contracts', 'Contracts / shares (default)'], ['percent', '% of the session (same rule)']] },
      { key: 'auctions', label: 'Auction prints in the executed columns, profiles, strips and VWAP', type: 'select', options: [['include', 'Include (default)'], ['exclude', 'Exclude (' + AUCTION_RULE_TEXT + ')']] }],
    { ownLine, volColour: volSet.colour, volNoSide: volSet.noSide, volUnit: volSet.unit, auctions, bigMin: big.min, bigScope: big.scope, bigMinutes: big.minutes, sigLookback: sig.lookback, sigA: sig.kinds.includes('A'), sigS: sig.kinds.includes('S'), sigW: sig.kinds.includes('W'), sigI: sig.kinds.includes('I'), ...strips, ...flow, ...variants, lvCurrent: levels.current, lvOvernight: levels.overnight, lvTouched: levels.touched, lvCustom: levels.custom },
    'The CVD resets with its own Reset (menu on the strip). Signals and the cumulative iceberg / stop strip come from the hub\'s detectors (our unvalidated rules, inferred). POC Dynamic, Session Imbalance and Volume Swing columns are shown from Columns and layout.');
    if (!v) return;
    big = { min: clamp(v.bigMin, 1, 1e6, 20), scope: v.bigScope === 'minutes' ? 'minutes' : 'reset', minutes: clamp(v.bigMinutes, 1, 1440, 15) };
    sig = { lookback: clamp(v.sigLookback, 1, 86400, 300), kinds: (['A', 'S', 'W', 'I'] as const).filter(k => v['sig' + k]).join('') };
    strips = { deltaBar: !!v.deltaBar, cvd: !!v.cvd, bookSpeed: !!v.bookSpeed, spread: !!v.spread, iceStop: !!v.iceStop }; ownLine = Boolean(v.ownLine);
    volSet = readDomVolumeSettings({ colour: v.volColour, noSide: v.volNoSide, unit: v.volUnit }); auctions = v.auctions === 'exclude' ? 'exclude' : 'include'; vwapState = null; vsState = null;
    flow = { ...flow, cvdBucket: clamp(v.cvdBucket, 1, 3600, 30), cvdCount: clamp(v.cvdCount, 5, 400, 60), dbSeconds: clamp(v.dbSeconds, 1, 3600, 60), dbCount: clamp(v.dbCount, 5, 200, 30), speedWindow: clamp(v.speedWindow, 5, 3600, 120), speedSmooth: clamp(v.speedSmooth, 1, 100, 4), spreadWindow: clamp(v.spreadWindow, 5, 3600, 120),
      cvdUnit: v.cvdUnit === 'order' ? 'order' : 'print', cvdMin: clamp(v.cvdMin, 0, 1e7, 0), cvdMax: clamp(v.cvdMax, 0, 1e7, 0), spreadSmooth: ['none', 'ema', 'sma'].includes(v.spreadSmooth) ? v.spreadSmooth : 'none', spreadN: clamp(v.spreadN, 1, 100, 4),
      iceBucket: clamp(v.iceBucket, 1, 3600, 60), iceCount: clamp(v.iceCount, 5, 400, 60) };
    levels = { current: !!v.lvCurrent, overnight: !!v.lvOvernight, touched: !!v.lvTouched, custom: String(v.lvCustom ?? '').trim() };
    variants = { pocScope: v.pocScope === 'rth' ? 'rth' : 'session', pocVa: clamp(v.pocVa, 50, 95, 70), swingSeconds: clamp(v.swingSeconds, 5, 3600, 60), swingReversal: clamp(v.swingReversal, 1, 100000, 20) };
    save(); redraw();
  }
  async function studySettings() {
    const values: any = {};
    Object.assign(values, { ddOn: ddCfg.on, ddSeconds: ddCfg.seconds, ddCount: ddCfg.count, ddMode: ddCfg.mode, ddInput: ddCfg.input, ddThreshold: ddCfg.threshold, ...Object.fromEntries(ddCfg.ranges.flatMap((r, k) => [['dd' + k + 'On', r.enabled], ['dd' + k + 'Min', r.min], ['dd' + k + 'Max', r.max]])) });
    Object.assign(values, { vwapMode: vwapCfg.mode, vwapValue: vwapCfg.value, vwapAnchor: vwapCfg.anchor, vwapEnvelope: vwapCfg.envelope, vwapBand1: vwapCfg.bands[0] ?? 0, vwapBand2: vwapCfg.bands[1] ?? 0, vwapBand3: vwapCfg.bands[2] ?? 0 });
    const v = await ask('DOM VWAP and Deep Delta', [
      { key: 'vwapMode', label: 'VWAP column: period', type: 'select', options: [['session', 'Session (ETH)'], ['rth', 'RTH (resets at the RTH open and close)'], ['week', 'Weekly'], ['month', 'Monthly'], ['anchored', 'Anchored (from a chosen time)'], ['seconds', 'Rolling — seconds'], ['minutes', 'Rolling — minutes'], ['orders', 'Rolling — aggressive orders']] },
      { key: 'vwapValue', label: 'VWAP column: rolling length (seconds, minutes or orders)', type: 'number', min: 1, max: 100000, step: 1 },
      { key: 'vwapAnchor', label: 'VWAP column: anchor (exchange time, YYYY-MM-DD HH:MM[:SS])', type: 'text' },
      { key: 'vwapEnvelope', label: 'VWAP column: envelopes', type: 'select', options: [['sd', 'Standard deviations'], ['percent', 'Percent of VWAP']] },
      { key: 'vwapBand1', label: 'VWAP envelope 1 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 }, { key: 'vwapBand2', label: 'VWAP envelope 2 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 }, { key: 'vwapBand3', label: 'VWAP envelope 3 (0 = off)', type: 'number', min: 0, max: 20, step: 0.05 },
      { key: 'ddOn', label: 'Deep Delta strip under the ladder', type: 'toggle' },
      { key: 'ddSeconds', label: 'Deep Delta: seconds per bar', type: 'number', min: 1, max: 3600, step: 1 }, { key: 'ddCount', label: 'Deep Delta: bars shown', type: 'number', min: 5, max: 200, step: 1 },
      { key: 'ddMode', label: 'Deep Delta: mode', type: 'select', options: [['classic', 'Classic (all executions)'], ['ranges', 'Size ranges (each its own filter)'], ['bands', 'Magnitude bands of the bar\'s delta |Δ|']] },
      { key: 'ddInput', label: 'Deep Delta: execution unit', type: 'select', options: DEEPDELTA_UNIT_OPTIONS },
      ...[0, 1, 2, 3].flatMap(k => [{ key: 'dd' + k + 'On', label: 'Deep Delta range ' + (k + 1) + ' on', type: 'toggle' as const }, { key: 'dd' + k + 'Min', label: 'Deep Delta range ' + (k + 1) + ' minimum size (≥, 0 = none)', type: 'number' as const, min: 0, max: 1e7, step: 1 }, { key: 'dd' + k + 'Max', label: 'Deep Delta range ' + (k + 1) + ' maximum size (<, 0 = none)', type: 'number' as const, min: 0, max: 1e7, step: 1 }]),
      { key: 'ddThreshold', label: 'Deep Delta: marker threshold (0 = off)', type: 'number', min: 0, max: 1e9, step: 1 }], values);
    if (!v) return;
    // VWAP settings: an anchor that is not a real date/time (or a skipped clock hour) is refused and the previous one kept.
    const typed = String(v.vwapAnchor ?? '').trim(), parsed = parseAnchor(typed, store ? String(store.inst.exchange) : undefined);
    if (parsed.error) toast(parsed.error + ' — the previous anchor is kept', 'warn', doc); else if (parsed.note) toast(parsed.note, 'info', doc);
    vwapCfg = { mode: ['session', 'rth', 'week', 'month', 'anchored', 'seconds', 'minutes', 'orders'].includes(v.vwapMode) ? v.vwapMode : 'session', value: Math.round(clamp(v.vwapValue, 1, 100000, 30)), anchor: parsed.error ? vwapCfg.anchor : typed,
      envelope: v.vwapEnvelope === 'percent' ? 'percent' : 'sd', bands: [v.vwapBand1, v.vwapBand2, v.vwapBand3].map(b => clamp(b, 0, 20, 0)) };
    state.vwap = vwapCfg; vwapState = null;
    ddCfg = { on: Boolean(v.ddOn), seconds: Math.round(clamp(v.ddSeconds, 1, 3600, 60)), count: Math.round(clamp(v.ddCount, 5, 200, 30)), mode: v.ddMode === 'classic' ? 'classic' : v.ddMode === 'bands' ? 'bands' : 'ranges', input: ddUnit(v.ddInput),
      ranges: [0, 1, 2, 3].map(k => ({ enabled: Boolean(v['dd' + k + 'On']), min: clamp(v['dd' + k + 'Min'], 0, 1e7, 0), max: clamp(v['dd' + k + 'Max'], 0, 1e7, 0) })), threshold: clamp(v.ddThreshold, 0, 1e9, 0) };
    state.deepDelta = ddCfg; ddState = null; redraw();
  }

  // ---- minimum order size: orders of the visible levels, read again when their MBO level changes (and every 5 s) ----
  function armOrders() {
    if (orderTimer) { clearInterval(orderTimer); orderTimer = null; }
    if (minOrder > 0) { orderTimer = setInterval(() => void fetchOrders(), 1000); void fetchOrders(); }
  }
  const inflight = new Set<Promise<void>>();
  /** Read the levels the cache plans (changed, unread or older than 5 s); resolves when every read in flight has answered. */
  async function fetchOrders() {
    const s = store, id = binding.id;
    if (s?.ready && id && minOrder > 0 && s.mboState === 'ready') {
      const lv = (side: number, k: number) => ({ size: (side ? s.mboAsk : s.mboBid).get(k) || 0, count: (side ? s.mboAskN : s.mboBidN).get(k) || 0 });
      for (const [side, tick] of orderCache.plan(visibleRows, lv, Date.now())) {
        const p: Promise<void> = ctx.conn.request('level', { id, side, tick }, 5000)
          .then((r: any) => { if (store !== s) { orderCache.fail(side, tick); return; } const now = lv(side, tick); orderCache.put(side, tick, r.orders || [], now.size, now.count, Date.now()); redraw(); })
          .catch(() => orderCache.fail(side, tick)).finally(() => inflight.delete(p));
        inflight.add(p);
      }
    }
    await Promise.all([...inflight]);
  }
  /** fetchOrders(): exposed for tests (the timer runs it every second). */
  (canvas as any).fetchOrders = fetchOrders;
  armOrders();

  // ---- input: wheel / drag scroll, recentre, column menus, header resize ----
  const headerHeight = () => (showContext ? 14 : 0) + (ownLine ? 14 : 0) + (showUnits ? 28 : 18);
  canvas.addEventListener('wheel', (e: WheelEvent) => { e.preventDefault(); nav.scroll(Math.sign(e.deltaY) * 3); redraw(); }, { passive: false });
  canvas.addEventListener('dblclick', () => { nav.recenter(); redraw(); });
  // Keyboard shortcuts (F19.04, src/desk/shortcuts.ts; the list: ? in the panel, docs/SHORTCUTS.md). C recentres as before.
  const pageRows = () => Math.max(1, Math.floor((canvas.clientHeight - headerHeight() - 28) / rowH) - 2);
  const toggleStrip = (k: 'cvd' | 'bookSpeed' | 'spread' | 'iceStop') => { strips = { ...strips, [k]: !strips[k] }; save(); redraw(); };
  const unshortcut = attachShortcuts('dom', root, {
    center: () => { nav.recenter(); redraw(); }, resetTraded: () => { tradedFrom = nowUs(); save(); redraw(); },
    up: () => { nav.scroll(3); redraw(); }, down: () => { nav.scroll(-3); redraw(); }, pageUp: () => { nav.scroll(pageRows()); redraw(); }, pageDown: () => { nav.scroll(-pageRows()); redraw(); },
    source: () => { source = source === 'auto' ? 'mbp' : source === 'mbp' ? 'mbo' : 'auto'; orderCache.clear(); save(); redraw(); toast('DOM book: ' + ({ auto: 'Auto (MBP inside the depth, MBO beyond)', mbp: 'MBP only', mbo: 'MBO only' } as Record<string, string>)[source], 'info', doc); },
    cvd: () => toggleStrip('cvd'), resetCvd: () => { flow.cvdFrom = nowUs(); save(); redraw(); }, bookSpeed: () => toggleStrip('bookSpeed'), spread: () => toggleStrip('spread'), iceStop: () => toggleStrip('iceStop'),
    settings: () => { const r = root.getBoundingClientRect(); openSettingsMenu({ clientX: r.left + 40, clientY: r.top + 30 } as MouseEvent); },
  }, doc);
  let drag: { mode: 'scroll' | 'resize'; y0: number; x0: number; applied: number; col?: Column; w0?: number } | null = null;
  canvas.addEventListener('pointerdown', (e: PointerEvent) => {
    if (e.button !== 0) return;
    const c = columnAt(e.offsetX), hy = headerHeight();
    if (c && e.offsetY < hy && Math.abs(e.offsetX - (c.left + c.w)) <= 4) { drag = { mode: 'resize', x0: e.offsetX, y0: e.offsetY, applied: 0, col: c.col, w0: baseWidth(c.col) }; }
    else if (e.offsetY >= hy) drag = { mode: 'scroll', x0: e.offsetX, y0: e.offsetY, applied: 0 };
    if (drag) canvas.setPointerCapture?.(e.pointerId);
  });
  canvas.addEventListener('pointermove', (e: PointerEvent) => {
    if (!drag) { const c = columnAt(e.offsetX); canvas.title = c && e.offsetY < headerHeight() ? info(c.col).label + ' — ' + info(c.col).def + (info(c.col).unit ? ' [' + info(c.col).unit + ']' : '') : rowHover(e.offsetY); return; }
    if (drag.mode === 'resize' && drag.col) { widths[drag.col] = Math.round(clamp(drag.w0! + (e.offsetX - drag.x0) / scaleX(), 24, 240, drag.w0!)); save(); redraw(); return; }
    const rows = Math.round((e.offsetY - drag.y0) / rowH); if (rows !== drag.applied) { nav.scroll(rows - drag.applied); drag.applied = rows; redraw(); } // drag down → higher prices come into view
  });
  canvas.addEventListener('pointerup', () => { drag = null; });
  canvas.addEventListener('contextmenu', (e: MouseEvent) => {
    e.preventDefault(); const hit = columnAt(e.offsetX); if (!hit) return; const col = hit.col, i = columns.indexOf(col);
    const prof = col.startsWith('prof:') ? profiles.find(p => 'prof:' + p.id === col) : null;
    menu({ x: e.clientX, y: e.clientY, doc }, [
      ...(prof ? [{ label: 'Reset this profile (data clock)', disabled: prof.scope !== 'reset', action: () => { prof.resetUs = nowUs(); save(); redraw(); } }, { separator: true }] : []),
      ...(strips.cvd ? [{ label: 'Reset CVD strip (data clock)', action: () => { flow.cvdFrom = nowUs(); save(); redraw(); } }, { label: 'CVD strip from the session start', action: () => { flow.cvdFrom = 0; save(); redraw(); } }, { separator: true }] : []),
      { label: 'Move left', disabled: i <= 0, action: () => { columns.splice(i, 1); columns.splice(i - 1, 0, col); save(); redraw(); } },
      { label: 'Move right', disabled: i >= columns.length - 1, action: () => { columns.splice(i, 1); columns.splice(i + 1, 0, col); save(); redraw(); } },
      { label: 'Reset width', disabled: widths[col] == null, action: () => { delete widths[col]; save(); redraw(); } },
      { label: 'Hide column', disabled: col === 'price', action: () => { columns = columns.filter(c => c !== col); save(); redraw(); } },
    ]);
  });

  let rendered: RenderInfo | null = null;
  const stop = frameLoop(root, () => {
    const s = store, w = canvas.clientWidth, hgt = canvas.clientHeight; if (!w || !hgt) return;
    const now = nowUs();
    if (s?.ready) sample(s, now);
    // Redraw on a store change, a resize, or a new data-clock second (staleness and windows move with the clock).
    const key = (s?.version ?? -1) + ':' + w + 'x' + hgt + ':' + Math.floor(now / 1e6);
    if (key === seen && w === lastW && hgt === lastH) return; seen = key; lastW = w; lastH = hgt;
    draw(w, hgt, now);
    if (minOrder > 0 && s?.mboState === 'ready') void fetchOrders(); // a changed visible level is read again now (DEFINITIONS #td-order-filter-incremental)
  });
  /** Pull/stack sample once per data-clock second (cleared when the clock goes back: a replay seek). */
  function sample(s: MarketStore, now: number) {
    if (history.length && now < history[history.length - 1].t) history.length = 0;
    if (history.length && now - history[history.length - 1].t < 1e6) return;
    // The same book the ladder shows (levelAt): MBP inside the published depth, MBO beyond it when used.
    const src = bookSource(source, s.mboState), range = mbpRange(s), levels = new Map<number, number>();
    const ticks = new Set<number>([...(src.mbp ? [...s.bids.keys(), ...s.asks.keys()] : []), ...(src.mbo ? [...s.mboBid.keys(), ...s.mboAsk.keys()] : [])]);
    for (const k of ticks) { const q = (levelAt(0, k, s, src, range).size || 0) - (levelAt(1, k, s, src, range).size || 0); if (q) levels.set(k, q); }
    history.push({ t: now, levels }); while (history.length > 70) history.shift();
  }

  function draw(w: number, hgt: number, now: number) {
    const dpr = (canvas.ownerDocument.defaultView || window).devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(hgt * dpr); }
    const g = canvas.getContext('2d')!, t = theme(); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = t.panelBg; g.fillRect(0, 0, w, hgt);
    const s = store; if (!s?.ready) { g.fillStyle = t.textDim; g.font = '12px "Segoe UI", system-ui'; g.fillText(s ? 'Waiting for market data…' : 'Select an instrument', 10, 24); canvas.dataset.dom = ''; rendered = renderInfo(s, rendered); return; }
    const inst = s.inst, fmt = (k: number) => formatTick(inst, k);
    const ctxH = showContext ? 14 : 0, ownH = ownLine ? 14 : 0, hTop = ctxH + ownH, headH = showUnits ? 28 : 18, top0 = hTop + headH, footerH = 28;
    const stripList = [ddCfg.on && 'deepDelta', strips.deltaBar && 'deltaBar', strips.cvd && 'cvd', strips.bookSpeed && 'bookSpeed', strips.spread && 'spread', strips.iceStop && 'iceStop'].filter(Boolean) as string[];
    const stripH = stripList.reduce((n, k) => n + STRIP_H[k], 0);
    const rows = Math.max(1, Math.floor((hgt - top0 - footerH - stripH) / rowH)), last = s.last ?? s.bbo.bid ?? s.bbo.ask ?? 0;
    const top = nav.place(last, rows); layout = { top, top0, rows };
    const visible: number[] = []; for (let i = 0; i < rows; i++) visible.push(top - i); visibleRows = visible;
    // Book source, coverage, spread, health.
    const src = bookSource(source, s.mboState), useMbo = src.mbo, cov = coverage(s, src, inst, s.source, fmt, s.makers ? s.makers.venues : undefined, String(s.id).startsWith('replay-'));
    const filter = minOrder > 0 ? (s.mboState === 'ready' ? 'on' : 'unavailable') : 'off';
    const spread = spreadInfo(s.bbo, inst.tickSize, { bid: cov.bestBid, ask: cov.bestAsk });
    const health = bookHealth({ bookState: s.bookState, mboState: s.mboState, desync: s.desync, rebuilding: s.rebuilding, bookAtUs: s.bookAtUs }, useMbo, now, marketOpen(inst.exchange, now / 1000), bookStateText(s.bookState, s.bookRefused));
    const level = (side: 0 | 1, k: number) => {
      if (filter === 'on') { const sz = (side ? s.mboAsk : s.mboBid).get(k) || 0, n = (side ? s.mboAskN : s.mboBidN).get(k) || 0, orders = orderCache.fresh(side, k, sz, n);
        if (!sz) return { size: 0, orders: 0, covered: true, from: 'mbo' as const, text: '' };
        if (!orders) return { size: sz, orders: n, covered: true, from: 'mbo' as const, text: '', pending: true }; // changed since it was read: unfiltered MBO total, dim, until the new read answers
        const f = filterOrders(orders, minOrder); return { size: f.size, orders: f.count, covered: true, from: 'mbo' as const, text: f.text, partial: f.partial }; }
      return { ...levelAt(side, k, s, src, cov), text: '' };
    };
    // Traded since the traded reset, user profiles, big trades, signals, context.
    const tp = tapeOf(s), ak = accKey(s), reset = Math.max(tradedFrom, s.sessionStart), tr = traded.update(tp, reset, ak);
    const profRows = new Map<string, Map<number, TradedRow>>();
    for (const p of profiles) if (columns.includes(('prof:' + p.id) as Column)) { let a = profAcc.get(p.id); if (!a) profAcc.set(p.id, a = new TradedSince()); profRows.set(p.id, a.update(tp, profileFromUs(p, s.sessionStart, inst.exchange, now), ak)); }
    const bigRows = columns.includes('bigTrades') ? bigAcc.update(tp, big.scope === 'minutes' ? Math.max(s.sessionStart, Math.floor(now / 1e6) * 1e6 - big.minutes * 60e6) : reset, big.min, ak) : null;
    const sigRows = columns.includes('signals') ? signalRows(s.signals.values(), now, sig.lookback * 1e6, sig.kinds) : null;
    // DOM variants (DEFINITIONS #tape-dom-residuals): POC Dynamic, Session Imbalance, Volume Swing.
    const pocFrom = variants.pocScope === 'rth' ? Math.max(s.sessionStart, segmentStart(inst.exchange, Math.max(now, s.sessionStart) / 1000, 'rth') * 1000) : s.sessionStart;
    const dpoc = columns.includes('dpoc') ? pocAcc.update(tp, pocFrom, now, ak, variants.pocVa / 100) : null, dpocMarks = dpoc ? pocMarks(dpoc) : null;
    const simb = columns.includes('sessImb') ? sessionImbalanceRows(sessAcc.update(tp, s.sessionStart, ak), studyParams('tdsessimb')) : null;
    const vsw = columns.includes('vswing') ? swingNow(s) : null;
    const imp = columns.includes('important') ? importantNow(s) : null, impRows = imp?.out?.rows ?? null;
    // F17.03: features this DOM uses that the market's capability matrix disables (written in the ladder) or limits (inspection data).
    const featureList = domFeatureStates(capabilities(s), domFeaturesInUse(columns, stripList, { sigKinds: sig.kinds, minOrder }), featureState as any);
    const offBy = new Set(featureList.filter(x => x.state === 'disabled').flatMap(x => x.by));
    const cx = instrumentContext({ exchange: inst.exchange, tape: s.tape, sessionStartUs: s.sessionStart, stats: s.stats, session: s.session });
    const vw = columns.includes('vwap') ? vwapNow(s) : null, vwMarks = vw ? ladderMarks(vw, vwapCfg.envelope as 'sd' | 'percent') : null;
    // TradeDesk own studies (step 11a; the trackers a chart with default settings uses, src/core/ownflow.mjs).
    let own: ReturnType<typeof domFlow> | null = null;
    if (columns.includes('td') || ownLine) { try { own = domFlow(s, now); } catch (e) { own = null; canvas.dataset.ownError = String((e as Error).message); } }
    canvas.dataset.vwap = vw ? [vw.mid, ...vw.upper, ...vw.lower, vw.last].map(x => x == null ? '' : String(x)).join('|') : ''; // inspection hook
    canvas.dataset.vwapCoverage = vw && vwapCov ? JSON.stringify(vwapCov) : ''; // inspection hook: coverage (footer ⚠ when incomplete)
    // Pull/stack: change of resting size since the sample psSeconds of data clock ago (ex fills: + volume executed against that side in the window).
    const old = history.find(x => x.t >= now - psSeconds * 1e6) || history[0], psTraded = psMode === 'exFills' && old ? tradedRows(s.tape, old.t).rows : null;
    // VP and Δ: the store's session profile, or (auctions excluded) the session's rows from the masked tape; VP settings.
    const sessRows: Map<number, number[]> = auctions === 'exclude' ? sessX.update(tp, s.sessionStart, ak) as any : s.profile as any, vp = domVolumeColumn(sessRows, volSet);
    canvas.dataset.domVolume = JSON.stringify({ settings: volSet, auctions, total: vp.total }); // inspection hook
    let maxBook = 1, maxTraded = 1, maxVol = 1, maxDelta = 1; const maxProf = new Map<string, number>();
    for (const k of visible) {
      maxBook = Math.max(maxBook, level(0, k).size || 0, level(1, k).size || 0);
      const r = tr.get(k); if (r) maxTraded = Math.max(maxTraded, r[0], r[1], r[2]);
      const p = sessRows.get(k); if (p) { maxVol = Math.max(maxVol, vp.value(p)); maxDelta = Math.max(maxDelta, Math.abs(p[1] - p[0])); }
      for (const [id, m] of profRows) { const pv = profileValue(profiles.find(q => q.id === id)!.kind, m.get(k)); if (pv) maxProf.set(id, Math.max(maxProf.get(id) || 1, Math.abs(pv.value), pv.bid || 0, pv.ask || 0)); }
    }
    const sx = scaleX(); g.textBaseline = 'middle';
    const cells: Record<string, Record<string, string>> = {}; // inspection: visible cell texts by price
    let x = 0;
    for (const col of columns) {
      const cw = baseWidth(col) * sx, ci = info(col);
      g.fillStyle = t.headerBg; g.fillRect(x, hTop, cw, headH);
      g.fillStyle = ci.kind === 'resting' ? t.text : t.textDim; g.textAlign = 'center'; g.font = '11px "Segoe UI", system-ui';
      g.fillText((offBy.has(col) ? '⊘ ' : '') + ci.label, x + cw / 2, hTop + (showUnits ? 9 : headH / 2));
      if (showUnits) { g.font = '9px "Segoe UI", system-ui'; g.fillStyle = t.textDim; g.fillText(ci.unit || '·', x + cw / 2, hTop + 21); }
      // Kind marker: resting columns are underlined in the bid/ask colour, executed ones in the text colour, changes dashed.
      g.strokeStyle = ci.kind === 'resting' ? rgba(t.domBid, 0.7) : ci.kind === 'executed' ? rgba(t.text, 0.4) : rgba(t.textDim, 0.3); g.lineWidth = 1; g.beginPath(); g.moveTo(x + 2, top0 - 0.5); g.lineTo(x + cw - 2, top0 - 0.5); g.stroke();
      g.font = Math.min(12, rowH - 4) + 'px "Segoe UI", system-ui, sans-serif';
      const prof = col.startsWith('prof:') ? profiles.find(p => 'prof:' + p.id === col) : null;
      visible.forEach((k, i) => {
        const y = top0 + i * rowH, cy = y + rowH / 2, r = tr.get(k), p = sessRows.get(k);
        let bg = '', text = '', fg = t.text, bar = 0, barColor = '', align: 'left' | 'right' | 'center' = 'left';
        if (prof) {
          const pv = profileValue(prof.kind, profRows.get(prof.id)?.get(k)), mx = maxProf.get(prof.id) || 1;
          if (pv) {
            if (prof.kind === 'bidask') { text = formatVolume(pv.bid!) + '×' + formatVolume(pv.ask!); bar = (pv.bid! + pv.ask!) / (2 * mx); barColor = rgba(pv.ask! >= pv.bid! ? t.askRange3 : t.bidRange3, 0.6); }
            else if (prof.kind === 'delta') { if (pv.value || pv.unknown) { text = (pv.value > 0 ? '+' : '') + formatVolume(pv.value); fg = sideColor(t, pv.value > 0 ? 1 : pv.value < 0 ? -1 : 0); bar = Math.abs(pv.value) / mx; barColor = rgba(pv.value >= 0 ? t.askRange3 : t.bidRange3, 0.6); } }
            else if (pv.value) { text = formatVolume(pv.value); bar = pv.value / mx; barColor = rgba(prof.kind === 'bid' ? t.bidRange3 : prof.kind === 'ask' ? t.askRange3 : t.profileVolume, 0.7); }
            if (pv.unknown && prof.kind !== 'volume') text += (text ? ' ' : '') + '(?' + formatVolume(pv.unknown) + ')';
          }
        } else switch (col as Fixed) {
          case 'price': bg = t.domPriceBg; text = fmt(k); align = 'center'; fg = k === s.bbo.bid ? t.domBid : k === s.bbo.ask ? t.domAsk : t.text; break;
          case 'bid': case 'ask': {
            const side = col === 'ask' ? 1 : 0, lv = level(side, k) as any; bg = side ? t.domAskBg : t.domBidBg; align = side ? 'left' : 'right';
            if (!lv.covered) { bg = rgba(t.textDim, 0.08); text = ''; cells[k] = { ...(cells[k] || {}), [col]: '·' }; break; }
            if (lv.size || lv.text) { text = lv.size ? formatVolume(lv.size) : ''; if (filter === 'on' && lv.partial) text += '*'; bar = lv.size / maxBook; barColor = rgba(side ? t.domAsk : t.domBid, 0.35); fg = lv.from === 'mbo' && src.mbp ? t.textDim : t.text; if (lv.pending) fg = t.textDim; }
            break; }
          case 'sellTraded': align = 'right'; if (r?.[0]) { text = formatVolume(r[0]); bar = r[0] / maxTraded; barColor = rgba(t.bidStrong, 0.45); } break;
          case 'buyTraded': if (r?.[1]) { text = formatVolume(r[1]); bar = r[1] / maxTraded; barColor = rgba(t.askStrong, 0.4); } break;
          case 'noSideTraded': if (r?.[2]) { text = formatVolume(r[2]); bar = r[2] / maxTraded; barColor = rgba(t.unknown, 0.35); fg = t.unknown; } break;
          case 'lastSize': if (r?.[3]) { text = formatVolume(r[3]); fg = k === traded.lastTick ? t.domLast : t.textDim; } break;
          case 'volume': if (p) { const v = vp.value(p); text = vp.text(p, formatVolume); if (v) { if (volSet.colour === 'side') { let sx0 = x + 1; for (const sg of vp.segments(p, maxVol)) { const sw = (cw - 2) * sg.w; g.fillStyle = rgba(sg.kind === 'sell' ? t.bidStrong : sg.kind === 'buy' ? t.askStrong : t.unknown, 0.45); g.fillRect(sx0, y + 1, sw, rowH - 2); sx0 += sw; } } else { bar = v / maxVol; barColor = rgba(t.profileVolume, 0.8); } } } break;
          case 'delta': if (p) { const d = Math.round(p[1] - p[0]); text = (d > 0 ? '+' : '') + formatVolume(d) + (p[2] ? ' (?' + formatVolume(p[2]) + ')' : ''); fg = d > 0 ? t.imbalanceAsk : d < 0 ? t.imbalanceBid : t.unknown; bar = Math.abs(d) / maxDelta; barColor = rgba(d >= 0 ? t.askRange3 : t.bidRange3, 0.6); } break;
          case 'pullstack': if (old) {
            const b = level(0, k), a = level(1, k), nowQ = (b.size || 0) - (a.size || 0), then = old.levels.get(k) || 0;
            let change = Math.abs(nowQ) - Math.abs(then);
            if (psTraded) { const q = psTraded.get(k); const sideNow = nowQ > 0 || (nowQ === 0 && then > 0) ? 0 : 1; if (q) change += sideNow === 0 ? q[0] : q[1]; }
            if (change && (b.size || a.size || then)) { text = (change > 0 ? '+' : '') + formatVolume(change); fg = change > 0 ? t.imbalanceAsk : t.danger; } } break;
          case 'vwap': { const marks = vwMarks?.get(k); if (marks) { text = marks.join(' '); fg = t.vwap; bg = rgba(t.vwap, marks.includes('VWAP') ? 0.22 : 0.1); } } break;
          case 'orders': { const b = level(0, k), a = level(1, k), n = b.size ? (b.text || b.orders) : a.size ? (a.text || a.orders) : 0; if (n) { text = String(n); fg = t.textDim; } break; }
          case 'makers': { const b = level(0, k), a = level(1, k), list = b.size ? s.makers?.bids.get(k) : a.size ? s.makers?.asks.get(k) : undefined, tx = makersText(list); if (tx) { text = tx; fg = t.textDim; align = 'left'; } break; }
          case 'chgClose': case 'chgOpen': { const ref = col === 'chgClose' ? cx.prior : cx.open; if (ref) { const c = changeFrom(k, ref.tick, chgUnit, inst.tickSize, inst.priceDecimals ?? 2, String(inst.display || '')); if (c != null) { text = c; fg = k > ref.tick ? t.imbalanceAsk : k < ref.tick ? t.imbalanceBid : t.textDim; if (k === ref.tick) bg = rgba(t.textDim, 0.15); } } break; }
          case 'bigTrades': { const b = bigRows?.get(k); if (b) { const n = b.buy + b.sell + b.unknown; text = n + ' · ' + formatVolume(b.largest); fg = sideColor(t, b.largestSide, 'bubbleBuy', 'bubbleSell'); bg = rgba(sideColor(t, b.largestSide, 'bubbleBuy', 'bubbleSell'), 0.15); } break; }
          case 'signals': { const m = sigRows?.get(k); if (m) { text = signalText(m); fg = m.S ? t.signalSweep : m.A ? t.signalAbsorption : m.I ? t.signalIceberg : t.signalSweep; } break; }
          case 'dpoc': { const m = dpocMarks?.get(k); if (m) { text = m; fg = m.includes('POC') ? t.poc : m.startsWith('p') ? t.textDim : t.vwap; if (m.includes('POC')) bg = rgba(t.poc, 0.18); } break; }
          case 'sessImb': { if (simb) { const b = simb.buy.has(k), sl = simb.sell.has(k); if (b || sl) { text = (b ? 'B' : '') + (sl ? 'S' : ''); fg = b && !sl ? t.imbalanceAsk : !b && sl ? t.imbalanceBid : t.text; if (simb.stacked.has(k)) bg = rgba(b ? t.imbalanceAsk : t.imbalanceBid, 0.18); } } break; }
          case 'vswing': { const m = vsw?.marks.get(k); if (m) { text = m.map((x: any) => x.text).join(' '); fg = m.some((x: any) => x.confirmed) ? (m[0].kind === 'high' ? t.imbalanceAsk : t.imbalanceBid) : t.textDim; } break; }
          case 'important': { const m = impRows?.get(k); if (m) { text = m.join(' '); fg = t.vwap; bg = rgba(t.vwap, 0.12); } break; }
          case 'td': { const m = own?.rows.get(k); if (m) { text = [m.wall, m.reload != null ? 'R' + m.reload : null, m.pace].filter(Boolean).join(' '); fg = m.wall ? (m.wallSide ? t.domAsk : t.domBid) : m.reload != null ? t.signalIceberg : t.signalAbsorption; } break; }
        }
        if (health.grey && (col === 'bid' || col === 'ask' || col === 'orders' || col === 'makers' || col === 'pullstack')) fg = t.textDim;
        if (bg) { g.fillStyle = bg; g.fillRect(x, y, cw, rowH); }
        if (bar > 0) { g.fillStyle = barColor; const bw = (cw - 2) * Math.min(1, bar); if (align === 'right') g.fillRect(x + cw - 1 - bw, y + 1, bw, rowH - 2); else g.fillRect(x + 1, y + 1, bw, rowH - 2); }
        if (text) { g.fillStyle = fg; g.textAlign = align; g.fillText(text, align === 'right' ? x + cw - 4 : align === 'center' ? x + cw / 2 : x + 4, cy); (cells[k] ||= {})[col] = text; }
        if (col === 'price' && k === last) { g.strokeStyle = t.domLast; g.lineWidth = 1.5; g.strokeRect(x + 1, y + 1, cw - 2, rowH - 2); }
      });
      g.strokeStyle = t.panelBorder; g.lineWidth = 1; g.beginPath(); g.moveTo(Math.round(x + cw) + 0.5, hTop); g.lineTo(Math.round(x + cw) + 0.5, hgt - footerH - stripH); g.stroke();
      x += cw;
    }
    if (health.grey) { g.fillStyle = rgba(t.panelBg, 0.35); g.fillRect(0, top0, w, rows * rowH); }
    // Disabled features (F17.03): one line each over the ladder, the matrix's reason.
    const off = featureList.filter(x => x.state === 'disabled'); canvas.dataset.features = featureList.length ? JSON.stringify(featureList) : '';
    if (off.length) {
      g.font = '10px "Segoe UI", system-ui'; g.textAlign = 'left'; g.textBaseline = 'middle';
      // A long reason wraps onto a second line at a word boundary before it is cut, as on the chart (Monday Nov 2 item 10).
      let y = top0 + 8;
      for (const x of off) for (const line of wrapLines('Disabled — ' + x.reason, Math.max(20, Math.floor((w - 12) / 5.2)), 2)) { g.fillStyle = rgba(t.panelBg, 0.85); g.fillRect(0, y - 6, w, 13); g.fillStyle = t.warn; g.fillText(line, 4, y); y += 13; }
    }
    // TD Wall: rows of active confirmed walls outlined across the ladder (E10 "DOM: the row outlined while active").
    if (own && columns.includes('td')) visible.forEach((k, i) => { const m = own!.rows.get(k); if (m?.wall === 'W') { g.strokeStyle = rgba(m.wallSide ? t.domAsk : t.domBid, 0.9); g.lineWidth = 1.5; g.strokeRect(1.5, top0 + i * rowH + 1.5, w - 3, rowH - 3); } });
    // TradeDesk own-studies line (step 11a): TD Regime (E20, the heatmap's tracker), Liquidity Tracker d, Liquidity Scan, instant speed, Sprint.
    let ownText = '';
    if (ownLine) {
      // TD Regime display state at the DOM's data clock (core regime.mjs regimeDisplayState; the chart readout's rule): current,
      // stale, market closed, no data, warming or unconfirmed, with the last confirmed regime as labelled history.
      const rg = regimeOf(s), rds = regimeDisplayOf(s, now / 1000, rg), parts: string[] = ['TD'];
      const hhmm = (ms: number) => { const c = exchangeClock(inst.exchange, ms); return String(c.hour).padStart(2, '0') + ':' + String(c.minute).padStart(2, '0'); };
      parts.push(rds.state === 'PENDING' ? 'regime reading…' : 'regime ' + regimeDisplayText(rds, hhmm).replace(/^Regime:? /, '') + (rg.mode === 'range' ? ' (range-only)' : ''));
      if (own) {
        parts.push(own.tracker ? 'depth d ' + (own.tracker.d == null ? 'warming up' : own.tracker.d.toFixed(2)) + (own.tracker.event && now / 1000 - own.tracker.event.t < 60000 ? ' ' + own.tracker.event.kind : '') : 'depth —');
        parts.push(own.scan && own.scan.B != null ? 'scan bid ' + Math.round(own.scan.B) + ' / ask ' + Math.round(own.scan.A!) : 'scan —');
        parts.push(own.speed ? 'speed ' + own.speed.value + '/s' + (own.speed.burst ? ' ★' : '') + (own.speed.p95 != null ? ' (p95 ' + own.speed.p95 + ')' : ' (warming up)') : 'speed —');
        if (own.sprint) parts.push('⚡ ' + (own.sprint.kind === 'volume' ? 'VOLUME' : own.sprint.d > 0 ? 'Δ BUY' : 'Δ SELL') + ' sprint');
        if (own.notes.length) parts.push(own.notes.join('; '));
      } else parts.push('own studies not available');
      ownText = parts.join(' · ');
      g.fillStyle = own?.sprint ? rgba(t.warn, 0.25) : t.headerBg; g.fillRect(0, ctxH, w, ownH);
      // Liquidity Scan: a two-sided bar (bid share left, ask share right) at the line's right end.
      const bw = 60, bx = w - bw - 4, ratio = own?.scan?.ratio;
      if (ratio != null) { g.fillStyle = rgba(t.domBid, 0.8); g.fillRect(bx, ctxH + 3, bw * ratio, ownH - 6); g.fillStyle = rgba(t.domAsk, 0.8); g.fillRect(bx + bw * ratio, ctxH + 3, bw * (1 - ratio), ownH - 6); }
      g.fillStyle = own?.sprint ? t.warn : t.textDim; g.font = '10px "Segoe UI", system-ui'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(ownText, 4, ctxH + ownH / 2, ratio != null ? bx - 8 : w - 8);
    }
    canvas.dataset.own = own ? JSON.stringify({ line: ownText, rows: visible.filter(k => own!.rows.has(k)).map(k => [k, own!.rows.get(k)]), tracker: own.tracker, scan: own.scan, speed: own.speed && { value: own.speed.value, p95: own.speed.p95, burst: own.speed.burst }, sprint: own.sprint, notes: own.notes }) : ''; // inspection hook
    // Spread separator between best bid and best ask.
    if (s.bbo.ask != null) { const i = top - s.bbo.ask; if (i >= 0 && i < rows) { g.strokeStyle = rgba(t.text, 0.25); g.beginPath(); g.moveTo(0, top0 + (i + 1) * rowH + 0.5); g.lineTo(w, top0 + (i + 1) * rowH + 0.5); g.stroke(); } }
    // Context line (F11.05).
    const chg = (ref: { tick: number } | null) => ref && s.last != null ? changeFrom(s.last, ref.tick, 'price', inst.tickSize, inst.priceDecimals ?? 2, String(inst.display || '')) + ' (' + (changeFrom(s.last, ref.tick, 'percent', inst.tickSize, 2) ?? '—') + ')' : '—';
    const ctxText = [s.last != null ? 'last ' + fmt(s.last) : 'no trade', cx.prior ? 'vs ' + cx.prior.label + ' ' + fmt(cx.prior.tick) + ': ' + chg(cx.prior) : 'prior close —', cx.open ? 'vs open ' + fmt(cx.open.tick) + ': ' + chg(cx.open) : 'open —',
      'vol ' + formatVolume(cx.volume) + (cx.unknown ? ' (?' + formatVolume(cx.unknown) + ')' : '') + ' · ' + formatVolume(cx.trades) + ' trades', cx.exchangeVolume != null ? 'exch vol ' + formatVolume(cx.exchangeVolume) : '', cx.limits].filter(Boolean).join(' · ');
    if (showContext) { g.fillStyle = t.headerBg; g.fillRect(0, 0, w, ctxH); g.fillStyle = t.textDim; g.font = '10px "Segoe UI", system-ui'; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(ctxText, 4, ctxH / 2); }
    // Strips.
    let y0 = hgt - footerH - stripH; const stripInfo: Record<string, any> = {};
    for (const k of stripList) { const sh = STRIP_H[k]; stripInfo[k] = drawStrip(g, k, s, y0, sh, w, now); y0 += sh; }
    if (!ddCfg.on) canvas.dataset.dd = '';
    // Footer: book state, spread, coverage, filters.
    g.fillStyle = t.panelBg; g.fillRect(0, hgt - footerH, w, footerH);
    g.font = '10px "Segoe UI", system-ui'; g.textBaseline = 'bottom'; g.textAlign = 'left';
    const filterText = filter === 'on' ? ' · orders ≥ ' + minOrder + ' (MBO, implied excluded)' : filter === 'unavailable' ? ' · order filter unavailable: needs MBO' : '';
    const line1 = health.text + ' · spread ' + spread.text + (spread.mismatch ? ' · BBO ≠ book' : '') + ' · traded since ' + (tradedFrom > s.sessionStart ? new Date(tradedFrom / 1000).toISOString().slice(11, 19) + 'Z' : 'session') + filterText
      + (vw ? ' · VWAP ' + (vw.mid * inst.tickSize).toFixed((inst.priceDecimals ?? 2) + 2) + ' (' + vwapLabel() + ')' : columns.includes('vwap') ? ' · VWAP — (' + vwapLabel() + ': not available yet)' : '')
      + (dpoc ? ' · POC ' + (dpoc.poc == null ? '—' : fmt(dpoc.poc)) + (dpoc.path.length > 1 ? ' (moved ' + dpoc.path.length + '×)' : '') + (variants.pocScope === 'rth' ? ' RTH' : '') : '')
      + (auctions === 'exclude' ? ' · auction prints out' + (() => { const sc = scannerOf(s); if (!sc) return ''; if (!sc.available) return ' (none identified: no exchange calendar)'; const c = sc.count(); return ' (' + c.prints + ', ' + formatVolume(c.volume) + ' ct)'; })() : '')
      + (imp ? (imp.err ? ' · levels: ' + imp.err : imp.out && !imp.out.priorLoaded ? ' · levels: prior session not loaded' : '') : '')
      + (simb ? ' · session imb ratio ' + (simb.ratio == null ? '—' : simb.ratio.toFixed(3)) + (simb.unknown ? ' (?' + formatVolume(simb.unknown) + ' no side)' : '') : '');
    g.fillStyle = health.state === 'stale' ? t.warn : health.state === 'rebuilding' ? t.danger : t.textDim; g.fillText(line1, 4, hgt - 15);
    const bigText = bigRows ? groupingText(bigAcc.grouping) : '';
    g.fillStyle = t.textDim; g.fillText(cov.text + (nav.follow ? '' : ' · follow off (C to recentre)') + (bigText ? ' · big trades ' + bigText : ''), 4, hgt - 2);
    canvas.dataset.lastRowBottom = String(top0 + rows * rowH); canvas.dataset.footerTop = String(hgt - footerH); // inspection hook: rows never reach the footer
    canvas.dataset.dom = JSON.stringify({ v: DOM_VERSION, top, rows, follow: nav.follow, health, spread, coverage: cov.text, filter, context: { prior: cx.prior, priorNote: cx.priorNote, open: cx.open, limits: cx.limits, text: ctxText }, columns, widths: Object.fromEntries(columns.map(c => [c, Math.round(baseWidth(c) * sx)])), cells, strips: stripInfo, footer: [line1, cov.text + (nav.follow ? '' : ' · follow off (C to recentre)') + (bigText ? ' · big trades ' + bigText : '')],
      important: imp?.out ? { values: imp.out.values, priorLoaded: imp.out.priorLoaded, error: imp.err || null } : imp ? { error: imp.err } : null, features: featureList,
      variants: { dpoc: dpoc && { poc: dpoc.poc, vah: dpoc.vah, val: dpoc.val, path: dpoc.path }, sessImb: simb && { buy: [...simb.buy].sort((a, b) => a - b), sell: [...simb.sell].sort((a, b) => a - b), stackedBuy: simb.stackedBuy, stackedSell: simb.stackedSell, ratio: simb.ratio, unknown: simb.unknown }, vswing: vsw && vsw.legs },
      bigGrouping: bigRows ? { ...bigAcc.grouping, text: bigText } : null });
    rendered = renderInfo(s, rendered, { top, bottom: top - rows + 1, rows, bid: s.bbo.bid, ask: s.bbo.ask, last: s.last, follow: nav.follow });
  }

  /** One lower strip; returns its inspection data. */
  function drawStrip(g: CanvasRenderingContext2D, kind: string, s: MarketStore, y0: number, sh: number, w: number, now: number) {
    const t = theme(); g.fillStyle = t.panelBg; g.fillRect(0, y0, w, sh); g.strokeStyle = t.panelBorder; g.lineWidth = 1; g.beginPath(); g.moveTo(0, y0 + 0.5); g.lineTo(w, y0 + 0.5); g.stroke();
    g.font = '10px "Segoe UI", system-ui'; g.textBaseline = 'top'; g.textAlign = 'left';
    const label = (text: string) => { g.fillStyle = t.textDim; g.fillText(text, 4, y0 + 2); };
    const line = (pts: (number | null)[], color: string, lo: number, hi: number) => {
      if (hi === lo) { hi += 1; lo -= 1; } const yOf = (v: number) => y0 + 14 + (hi - v) / (hi - lo) * (sh - 18), dx = w / Math.max(1, pts.length - 1);
      g.strokeStyle = color; g.lineWidth = 1.2; g.beginPath(); let pen = false;
      pts.forEach((v, i) => { if (v == null) { pen = false; return; } const xx = i * dx, yy = yOf(v); if (pen) g.lineTo(xx, yy); else g.moveTo(xx, yy); pen = true; }); g.stroke();
      return yOf;
    };
    if (kind === 'deepDelta') { drawDeepDelta(g, s, y0, sh, w); return { on: true }; }
    if (kind === 'deltaBar') {
      const B = flow.dbSeconds * 1e6, bars = deltaBars(dbAcc.update(tapeOf(s), s.sessionStart, B, accKey(s)), s.sessionStart, now, B, flow.dbCount);
      const vals = bars.map(b => b.delta ?? 0), hi = Math.max(1, ...vals.map(Math.abs)), mid = y0 + 14 + (sh - 18) / 2, bw = w / bars.length;
      bars.forEach((b, i) => { if (b.delta == null) return; const hh = Math.abs(b.delta) / hi * (sh - 18) / 2; g.fillStyle = b.delta >= 0 ? t.imbalanceAsk : t.imbalanceBid; g.fillRect(i * bw + bw * 0.15, b.delta >= 0 ? mid - hh : mid, bw * 0.7, Math.max(1, hh)); });
      const lastBar = bars[bars.length - 1]; label('Delta Bar ' + flow.dbSeconds + 's · ' + (lastBar.delta == null ? '—' : (lastBar.delta > 0 ? '+' : '') + lastBar.delta) + (lastBar.unknown ? ' (?' + lastBar.unknown + ')' : ''));
      return { bars: bars.map(b => [b.start, b.delta, b.unknown]) };
    }
    if (kind === 'cvd') {
      // Size filter (DEFINITIONS #td-dom-cvd-filter): prints or aggressive orders whose size is in [min, max] (0 = no bound).
      const from = Math.max(s.sessionStart, flow.cvdFrom || 0), B = flow.cvdBucket * 1e6, f = { unit: flow.cvdUnit, min: flow.cvdMin, max: flow.cvdMax };
      const c = cvdSeries(cvdAcc.update(tapeOf(s), from, B, f, accKey(s)), from, now, B, flow.cvdCount);
      const known = c.points.filter((v): v is number => v != null); line(c.points, t.studyA, Math.min(0, ...known), Math.max(0, ...known));
      label('CVD ' + (flow.cvdFrom > s.sessionStart ? 'since reset' : 'session') + ' · ' + cvdFilterText(f) + ' · ' + (c.value > 0 ? '+' : '') + formatVolume(c.value) + (c.unknown ? ' (?' + formatVolume(c.unknown) + ')' : ''));
      return { value: c.value, unknown: c.unknown, from, points: c.points, filter: cvdFilterText(f) };
    }
    if (kind === 'bookSpeed') {
      const r = bookSpeedSeries(s.fine, now / 1000, flow.speedWindow * 1000, flow.speedSmooth, s.fineRes);
      const known = r.points.filter((v): v is number => v != null);
      if (!s.fine.length) { label('Book Speed — unavailable: needs book heat columns'); return { current: null, points: [] }; }
      line(r.points, t.studyB, 0, Math.max(1, ...known));
      // Coverage (DEFINITIONS #td-book-speed-coverage): how much of the window has book columns, gaps, where the data starts.
      const cv = bookSpeedCoverage(s.fine, now / 1000, flow.speedWindow * 1000, s.fineRes);
      label('Book Speed ' + (r.current == null ? '—' : r.current.toFixed(1)) + ' upd/s (' + flow.speedSmooth + '-col mean) · ' + cv.text + (cv.startsAt != null ? ' · from ' + new Date(cv.startsAt).toISOString().slice(11, 19) + 'Z' : ''));
      return { current: r.current, gaps: r.gaps, points: r.points, coverage: { pct: +cv.pct.toFixed(2), covered: cv.covered, expected: cv.expected, gaps: cv.gaps, startsAt: cv.startsAt, text: cv.text } };
    }
    if (kind === 'iceStop') {
      // E19 on the DOM (DEFINITIONS #td-dom-ice-stop): the cumulative iceberg / stop ledger on the DOM's own buckets, this session.
      const B = flow.iceBucket * 1e6, r = iceStopBuckets([...s.signals.values()], s.sessionStart, now, B, flow.iceCount, s.mboState === 'ready');
      const ice = r.ice, stop = r.stop, nums = [0, ...ice.filter((v): v is number => v != null), ...stop.filter((v): v is number => v != null)], lo = Math.min(...nums), hi = Math.max(...nums);
      if (s.mboState === 'ready') line(ice, t.signalIceberg, lo, hi); line(stop, t.signalSweep, lo, hi);
      const sg = (v: number | null) => v == null ? '—' : (v > 0 ? '+' : '') + formatVolume(v);
      label('Cum iceberg ' + (s.mboState === 'ready' ? sg(r.iceNow) : 'unavailable: needs MBO') + ' · stop runs ' + sg(r.stopNow) + (r.revisedCount ? ' · ' + r.revisedCount + ' revised (correction)' : '') + ' · inferred, not exchange-confirmed');
      return { ice, stop, iceNow: r.iceNow, stopNow: r.stopNow, revised: r.revisedCount, starts: r.starts };
    }
    // Spread with smoothing (DEFINITIONS #td-dom-spread-smoothing): none / EMA / SMA, restarting after gaps.
    const r = spreadSmoothed(s.fine, now / 1000, flow.spreadWindow * 1000, s.fineRes, { kind: flow.spreadSmooth, n: flow.spreadN });
    if (!s.fine.length) { label('Spread — unavailable: needs book heat columns'); return { current: null }; }
    const known = r.points.filter((v): v is number => v != null); line(r.points, t.vwap, Math.min(0, ...known), Math.max(1, ...known));
    const sm = flow.spreadSmooth === 'none' ? '' : ' (' + flow.spreadSmooth.toUpperCase() + ' ' + flow.spreadN + ')';
    label('Spread ' + (r.last == null ? 'one-sided' : r.last + ' t') + (sm ? ' · smoothed ' + (r.current == null ? '—' : r.current.toFixed(2)) + sm : '') + ' · min ' + (r.min ?? '—') + ' max ' + (r.max ?? '—') + ' mean ' + (r.mean == null ? '—' : r.mean.toFixed(2)) + (r.gaps ? ' · ' + r.gaps + ' gap' + (r.gaps > 1 ? 's' : '') : ''));
    return { current: r.last, smoothed: r.current, points: r.points, min: r.min, max: r.max, mean: r.mean, gaps: r.gaps };
  }
  function drawDeepDelta(g: CanvasRenderingContext2D, s: MarketStore, y0: number, stripH: number, w: number) {
    const t = theme();
    let dd: ReturnType<typeof ddNow>;
    try { dd = ddNow(s); } catch (e) { g.font = '10px "Segoe UI", system-ui'; g.textBaseline = 'top'; g.fillStyle = t.warn; g.fillText('Deep Delta ' + (e as Error).message, 4, y0 + 2); return; } // Order unit without the feed: the reason
    const n = dd.series.length, from = Math.max(0, dd.bars.length - ddCfg.count), cols = [t.studyA, t.studyB, t.vwap, t.studyC];
    const nums = [0]; for (const ser of dd.series) for (let i = from; i < dd.bars.length; i++) { const x = ser[i]; if (x) nums.push(x.delta, x.max ?? x.delta, x.min ?? x.delta); }
    let lo = Math.min(...nums), hi = Math.max(...nums); if (hi === lo) { hi += 1; lo -= 1; }
    const yOf = (x: number) => y0 + 12 + (hi - x) / (hi - lo) * (stripH - 16), zero = yOf(0), bw = w / ddCfg.count, slot = Math.max(1, bw * 0.8 / Math.max(1, n));
    g.strokeStyle = rgba(t.textDim, 0.5); g.beginPath(); g.moveTo(0, Math.round(zero) + 0.5); g.lineTo(w, Math.round(zero) + 0.5); g.stroke();
    for (let i = from; i < dd.bars.length; i++) {
      const x0 = (i - from) * bw + bw * 0.1;
      dd.series.forEach((ser, k) => { const x = ser[i]; if (!x) return; const cx = x0 + slot * (k + 0.5), c = cols[dd.ranges[k].index % cols.length];
        if (x.max != null && x.min != null) { g.strokeStyle = rgba(c, 0.55); g.beginPath(); g.moveTo(Math.round(cx) + 0.5, yOf(x.max)); g.lineTo(Math.round(cx) + 0.5, yOf(x.min)); g.stroke(); }
        const y = yOf(x.delta); g.fillStyle = rgba(c, x.delta >= 0 ? 0.95 : 0.6); g.fillRect(cx - Math.max(1, slot * 0.4), Math.min(y, zero), Math.max(1, slot * 0.8), Math.max(1, Math.abs(zero - y))); });
      const m = dd.markers[i]; g.font = '9px "Segoe UI", system-ui'; g.textBaseline = 'top';
      if (m?.twoSided.length) { g.fillStyle = t.warn; g.fillText('▲', x0, y0 + 1); } if (m?.opposite.length) { g.fillStyle = t.studyB; g.fillText('◆', x0 + 6, y0 + 1); }
    }
    const k = dd.bars.length - 1, latest = dd.series.map(ser => ser[k]);
    g.fillStyle = t.textDim; g.font = '10px "Segoe UI", system-ui'; g.textBaseline = 'top';
    g.fillText('Deep Delta ' + ddCfg.seconds + 's · ' + (n ? latest.map((x, j) => 'R' + (dd.ranges[j].index + 1) + ' ' + (x ? (x.delta > 0 ? '+' : '') + x.delta + (x.unknown ? ' (?' + x.unknown + ')' : '') : '—')).join('  ') : 'no range on'), w * 0.25, y0 + 1);
    canvas.dataset.dd = JSON.stringify({ i: k, last: dd.bars[k]?.last ?? null, start: dd.bars[k]?.start ?? null, ranges: dd.ranges.map(r => r.index), values: latest.map(x => x && [x.delta, x.max, x.min, x.unknown]), markers: dd.markers[k] ?? null }); // inspection hook
  }
  save();
  return { element: root, kind: 'dom', state: () => ({ ...state, marketId: binding.id, link: binding.link, columns, widths, rowH, psSeconds, ownLine }), dispose: () => { stop(); offTheme(); binding.dispose(); unshortcut(); if (orderTimer) clearInterval(orderTimer); }, setMarket: binding.setMarket, retarget: binding.retarget, rendered: () => rendered };
}

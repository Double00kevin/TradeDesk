// Options gamma panel (DeepGamma-style): levels for the linked market, option profiles by strike
// (volume, open interest, gamma-weighted or GEX; net, call/put or by expiry) with expiry,
// strike-range, unit and sign-model selectors, activity levels (E22), coverage, and any captured
// as-of time (F14.13). Rules: docs/OPTIONS.md.

import { h } from '../ui';
import { theme, rgba } from '../theme';
import { formatTick, toTick } from '../../core/instrument.mjs';
import { selectChain, optionProfile, activityLevels, unpackChain, optionAnalytics, PROFILE_WEIGHTS, EXPOSURE_UNITS, SIGN_MODELS, PROFILE_SOURCE_NOTE } from '../../core/gex.mjs';
import { marketBinding, frameLoop } from './market-panel';
import type { DeskContext } from '../context';
import type { MarketStore, GexResult, OptionChainReply } from '../store';
import type { Panel } from './panel';

type Row = { strike: number; price: number; call: number; put: number; net: number; total: number; byExpiry: Record<string, number> };
const opt = (doc: Document, value: string, label: string) => h('option', { value, doc }, label);
const sel = (doc: Document, title: string, options: [string, string][], value: string) => { const s = h('select', { doc, title }, ...options.map(([v, l]) => opt(doc, v, l))) as HTMLSelectElement; s.value = value; if (s.value !== value) s.selectedIndex = 0; return s; };
const NY_TIME = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23', timeZoneName: 'short' });
const EXP_COLOURS = ['#4aa3ff', '#ffb000', '#2ecc40', '#ff4d9e', '#9f7aea', '#00c2c7', '#e0662f', '#b0b0b0'];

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
  // Carry filters (docs/OPTIONS.md §12): days-to-expiry window, and the repricer's carry (r, q).
  const dteWindow = sel(doc, 'Days to expiry (carry window)', [['0:45', 'DTE 0–45'], ['0:1', 'DTE 0–1'], ['0:7', 'DTE 0–7'], ['2:7', 'DTE 2–7'], ['8:45', 'DTE 8–45']], state.window || '0:45');
  const carry = sel(doc, 'Repricer carry r / q (annual)', [['0:0', 'r 0 / q 0'], ['0.04:0', 'r 4 % / q 0'], ['0.04:0.013', 'r 4 % / q 1.3 %'], ['0.05:0', 'r 5 % / q 0']], state.carry || '0:0');
  const range = sel(doc, 'Strike range per expiry', [['count:20', '20 strikes'], ['count:40', '40 strikes'], ['count:80', '80 strikes'], ['pct:2', '± 2 %'], ['pct:5', '± 5 %'], ['pct:10', '± 10 %'], ['all', 'All strikes']], state.range || 'count:40');
  const units = sel(doc, 'GEX units', Object.entries(EXPOSURE_UNITS).map(([k, v]: [string, any]) => [k, v.label]), state.units || 'usd_1pct');
  const sign = sel(doc, 'Position (sign) model', [['classic', '+calls / −puts'], ['gross', 'Gross (no sign)']], state.sign || 'classic');
  const asOf = sel(doc, 'As-of time (captured chains)', [['live', 'Live / current']], 'live');
  const controls = h('div', { class: 'panel-toolbar', doc, style: { flexWrap: 'wrap', gap: '4px' } }, weight, split, expiry, dteWindow, range, units, sign, carry, asOf);
  const info = h('div', { class: 'gamma-info', doc }), table = h('table', { class: 'grid', doc }), actTable = h('table', { class: 'grid', doc }), canvas = h('canvas', { class: 'gamma-profile', doc }) as HTMLCanvasElement;
  const coverage = h('div', { class: 'dim', doc }), envTable = h('table', { class: 'grid', doc });
  root.append(header, controls, info, h('div', { class: 'gamma-body', doc }, h('div', { class: 'grid-wrap', doc }, table, h('div', { class: 'dim', doc, style: { padding: '6px 4px 2px' } }, 'Activity levels (selected profile)'), actTable,
    h('div', { class: 'dim', doc, style: { padding: '6px 4px 2px' } }, 'Gamma envelopes and expected move (classic; this selection and carry)'), envTable), canvas),
    h('p', { class: 'form-hint', doc }, 'Profiles are ' + PROFILE_SOURCE_NOTE + '. GEX sign models: ' + SIGN_MODELS.classic + '. Levels use TradeDesk\'s port of the TTD-V2 method; zero gamma is spot-repriced with each contract\'s IV held; envelopes and expected moves are TradeDesk\'s classic definitions — classified (observed-positioning) levels need licensed data and are not built. No vendor equivalence is claimed. Rules: docs/OPTIONS.md.'));
  info.after(coverage);
  let store: MarketStore | null = null, release: (() => void) | null = null, seen = '', marketId: string | null = null;
  let reply: OptionChainReply | null = null, chainKey = '', loading = 0;
  const watchGex = () => { release?.(); release = null; if (marketId && !marketId.startsWith('replay-')) release = ctx.stores.watchGex(marketId, mode.value); seen = ''; chainKey = ''; reply = null; void loadChain(); };
  const binding = marketBinding(ctx, state, doc, header, s => { store = s; marketId = s?.id || null; asOf.value = 'live'; watchGex(); }, title, 'Gamma');
  mode.addEventListener('change', () => { state.mode = mode.value; watchGex(); });
  for (const [el, key] of [[weight, 'weight'], [split, 'split'], [expiry, 'expiry'], [dteWindow, 'window'], [range, 'range'], [units, 'units'], [sign, 'sign'], [carry, 'carry']] as [HTMLSelectElement, string][]) el.addEventListener('change', () => { state[key] = el.value; seen = ''; });
  asOf.addEventListener('change', () => { chainKey = ''; void loadChain(); });
  /** Fetch the chain behind the profiles: the current one (live) or the chosen capture. */
  async function loadChain() {
    if (!marketId) return;
    const id = marketId, at = asOf.value === 'live' ? null : Number(asOf.value), n = ++loading;
    try {
      const r = await ctx.stores.requestChain(id, at);
      if (n !== loading || id !== marketId) return;
      reply = r; if (r.chain) r.chain = unpackChain(r.chain);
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
    const key = (g ? (g.computedAt ?? 0) + g.status + g.reason : 'none') + (s?.last ?? '') + canvas.clientWidth + 'x' + canvas.clientHeight + (reply?.chain?.capturedAt ?? '') + (reply?.ratio ?? '');
    if (key === seen) return; seen = key;
    render(g || null, s);
  });
  function selection() {
    const [kind, n] = range.value.split(':');
    const [minDte, maxDte] = dteWindow.value.split(':').map(Number);
    return { expiries: expiry.value, strikes: kind, count: kind === 'count' ? Number(n) : 40, pct: kind === 'pct' ? Number(n) : 5, minDte, maxDte };
  }
  function render(g: GexResult | null, s: MarketStore | null) {
    const t = theme(), chain = reply?.chain;
    const replay = marketId?.startsWith('replay-');
    showDelay(g, chain);
    if (!g && !chain) { info.replaceChildren(h('span', { class: 'dim', doc }, marketId ? (replay ? reply?.note || 'Replay: loading captured chains…' : 'Loading gamma…') : 'Choose an instrument.')); coverage.replaceChildren(); table.replaceChildren(); actTable.replaceChildren(); clear(); return; }
    const lines: (Node | string)[] = [];
    if (g && asOf.value === 'live' && !replay) {
      const age = g.capturedAt ? Math.round((Date.now() - g.capturedAt) / 60000) : null;
      lines.push(h('div', { doc }, h('b', { doc, style: { color: g.status === 'ok' ? t.candleUp : g.status === 'stale' ? t.warn : t.textDim } }, g.status.toUpperCase()), ' ', g.label || '', age != null && age > 1 ? h('span', { class: 'dim', doc }, ` · ${age < 120 ? age + ' min' : Math.round(age / 60) + ' h'} old`) : ''), h('div', { class: 'dim', doc }, g.reason));
    }
    if (chain) lines.push(h('div', { doc }, h('b', { doc }, asOf.value === 'live' && !replay ? 'Chain ' : 'AS-OF '), `${chain.underlying} ${chain.source} chain ${NY_TIME.format(new Date(chain.capturedAt))} · spot ${chain.spot}` + (chain.delayed ? ' · delayed' : '') + (reply?.ratio && reply.ratio !== 1 ? ` · ×${reply.ratio.toFixed(4)} to ${s?.inst?.symbol ?? 'chart'}` : '')));
    if (reply?.note) lines.push(h('div', { class: 'dim', doc }, reply.note));
    if (reply?.live?.symbols && asOf.value === 'live' && !replay) lines.push(h('div', { class: 'dim', doc }, `Live level 1 (LEVELONE_OPTIONS): ${reply.live.symbols} near-ATM contracts${reply.live.at ? ' · latest ' + NY_TIME.format(new Date(reply.live.at)) : ' · waiting'} — IV, Greeks, OI and volume between chain polls`));
    if (reply?.captureError) lines.push(h('div', { doc, style: { color: t.warn } }, reply.captureError));
    info.replaceChildren(...lines);
    const inst = s?.inst, last = s?.last ?? null;
    // TTD-V2 levels only for the live result; an as-of view shows the activity levels of that capture.
    const levels = g && asOf.value === 'live' && !replay ? g.levels : [];
    table.replaceChildren(h('tr', { doc }, ...['Level', 'Price', g?.source === 'schwab' && g.projectedTo !== g.underlying ? (g.underlying || 'ETF') + ' strike' : 'Strike', 'From last'].map(x => h('th', { doc }, x))), ...levels.map(l => levelRow(l, inst, last, t)));
    if (!levels.length) table.append(h('tr', { doc }, h('td', { colSpan: 4, class: 'dim', doc }, asOf.value === 'live' && !replay ? 'No levels.' : 'GEX levels are live-only; activity levels below use the chosen capture.')));
    if (!chain) { coverage.replaceChildren(); actTable.replaceChildren(); envTable.replaceChildren(); if (g) drawProfile(g.profile.map(r => ({ ...r, total: Math.abs(r.call) + Math.abs(r.put), byExpiry: {} })), 'gex', 'net', [], s, null); else clear(); return; }
    // Profiles from the chain.
    const ratio = reply?.ratio ?? 1, project = (x: number) => x * ratio;
    const picked = selectChain(chain, selection());
    const prevExp = expiry.value, dates = picked.expirations as string[];
    // Expiration and settlement types from Schwab's expiration chain when the desk has it (W weekly, S 3rd Friday, M end of month, Q quarterly; AM/PM).
    const xinfo = new Map<string, any>((reply?.expirations || []).map((x: any) => [x.date, x]));
    const expLabel = (d: string) => { const x = xinfo.get(d); return x ? d + ' · ' + (x.type || '?') + (x.settlement ? ' ' + x.settlement : '') + (x.standard === false ? ' · non-standard' : '') : d; };
    expiry.replaceChildren(...EXPIRY_CHOICES.map(([v, l]) => opt(doc, v, l)), ...dates.map(d => opt(doc, d, expLabel(d))));
    expiry.value = prevExp; if (expiry.value !== prevExp) expiry.value = 'near';
    const p = optionProfile(picked, { weight: weight.value, units: units.value, sign: sign.value, spot: chain.spot, underlyingPointValue: chain.underlyingPointValue ?? 1, project });
    const c = picked.coverage;
    coverage.replaceChildren(
      h('div', { doc }, `${PROFILE_WEIGHTS[weight.value as keyof typeof PROFILE_WEIGHTS].label}${p.unit ? ' (' + p.unit + ')' : ''}${weight.value === 'gex' ? ' · ' + (sign.value === 'classic' ? '+calls/−puts' : 'gross') : ''} · net ${fmtBig(p.totals.net)} · calls ${fmtBig(p.totals.call)} · puts ${fmtBig(p.totals.put)} · expiries ${picked.chosen.join(', ') || 'none'}`),
      h('div', { doc, style: { color: c.partial ? t.warn : '' } }, `${p.rows.length} strikes; per expiry ${c.paired} paired, ${c.callOnly} call-only, ${c.putOnly} put-only${c.partial ? ' · PARTIAL' : ''} · ${picked.contracts.length} contracts used · gamma ${c.gammaProvider} ${chain.gammaFrom || 'provider'} / ${c.gammaModelled} modelled from IV / ${c.noGamma} none · OI zero ${c.zeroOi}, missing ${c.noOi} · volume missing ${c.noVolume} · excluded: ${c.expired} expired, ${c.nonStandard} non-standard, ${c.beyondWindow} > 45 days, ${c.badRow} bad${p.skipped ? ` · ${p.skipped} lack this weight's inputs` : ''}`));
    const act = activityLevels(p, { spot: chain.spot, project });
    actTable.replaceChildren(h('tr', { doc }, ...['Level', 'Price', 'Strike', 'Value'].map(x => h('th', { doc }, x))),
      ...act.map((l: any) => { const tick = inst && ratio ? toTick(inst, l.price) : null; return h('tr', { doc }, h('td', { doc }, l.label), h('td', { doc }, inst && tick != null ? formatTick(inst, tick) : l.price.toFixed(2)), h('td', { class: 'dim', doc }, Number(l.source.toFixed(4)).toString()), h('td', { class: 'dim', doc }, fmtBig(l.value))); }));
    if (!act.length) actTable.append(h('tr', { doc }, h('td', { colSpan: 4, class: 'dim', doc }, 'No activity in this selection.')));
    renderEnvelopes(picked, chain, project, inst);
    drawProfile(p.rows, weight.value, split.value, picked.chosen, s, chain.spot * ratio);
  }
  /** E24 / E26 for the panel's selection and carry (docs/OPTIONS.md §11–13): zero gamma, regime, major/minor envelopes, expected moves. */
  function renderEnvelopes(picked: any, chain: any, project: (x: number) => number, inst: any) {
    const [r, q] = carry.value.split(':').map(Number), model = chain.source === 'schwab' ? 'bs' : 'black76';
    let a: any; try { a = optionAnalytics(picked, { spot: chain.spot, model, r, q, project }); } catch (e) { envTable.replaceChildren(h('tr', { doc }, h('td', { class: 'dim', doc }, (e as Error).message))); return; }
    const px = (x: number) => { const tick = inst ? toTick(inst, project(x)) : null; return inst && tick != null ? formatTick(inst, tick) : project(x).toFixed(2); };
    const rows: [string, string, string][] = [];
    rows.push(['Regime at spot (spot-repriced)', a.curve.regime + ' gamma', fmtBig(a.curve.atSpot) + ' $/1%']);
    rows.push(['Zero gamma (spot-repriced)', a.curve.zero == null ? 'none within ±10 %' : px(a.curve.zero), a.curve.roots.length > 1 ? a.curve.roots.length + ' roots: ' + a.curve.roots.map((x: number) => px(x)).join(', ') : `${a.curve.used} contracts${a.curve.skipped.noIv ? ', ' + a.curve.skipped.noIv + ' without IV left out' : ''}`]);
    const e = a.envelopes;
    rows.push(['Major envelope (put → call)', e.major ? px(e.major.low) + ' – ' + px(e.major.high) : '—', `call ${e.majorCall ?? '—'} / put ${e.majorPut ?? '—'} strike`]);
    rows.push(['Minor envelope (put → call)', e.minor ? px(e.minor.low) + ' – ' + px(e.minor.high) : '—', `call ${e.minorCall ?? '—'} / put ${e.minorPut ?? '—'} strike`]);
    for (const hz of ['day', 'm30']) { const m = a.em[hz]; rows.push([`Expected move ${hz === 'day' ? 'daily' : '30-minute'}`, m.status === 'ok' ? '±' + (project(m.spot + m.move) - project(m.spot)).toFixed(2) + ' (1σ) · ' + m.bands.map((b: any) => px(b.low) + '–' + px(b.high)).join(' / ') : m.reason, m.status === 'ok' ? `ATM IV ${(m.iv * 100).toFixed(1)} % (${m.expiry} ${m.strike}, ${m.sides} side${m.sides > 1 ? 's' : ''}) · 252-day year` : '']); }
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
  return { element: root, kind: 'gamma', state: () => ({ ...state, marketId: binding.id, link: binding.link, mode: mode.value, weight: weight.value, split: split.value, expiry: expiry.value, window: dteWindow.value, range: range.value, units: units.value, sign: sign.value, carry: carry.value }), dispose: () => { stop(); off(); release?.(); binding.dispose(); }, setMarket: binding.setMarket, retarget: binding.retarget };
}
function fmtBig(v: number) { const a = Math.abs(v); return (v < 0 ? '−' : '') + (a >= 1e12 ? (a / 1e12).toFixed(2) + 'T' : a >= 1e9 ? (a / 1e9).toFixed(2) + 'B' : a >= 1e6 ? (a / 1e6).toFixed(2) + 'M' : a >= 1e3 ? (a / 1e3).toFixed(1) + 'K' : a.toFixed(a >= 10 ? 0 : 2)); }

// Pattern Builder + analytical backtest on the linked market's bars (session tape plus optional
// minute history with aggressor profile). Rules are typed expression trees (src/core/pattern.mjs),
// saved and versioned on the desk server, reusable inside other rules and as pattern alerts.
// Every result is hypothetical: the no-cost result measures forward price movement only; the costed
// result simulates each hit as a hypothetical order with the rule's cost settings (docs/BACKTEST.md).
// Nothing is ever sent to a broker.

import { h, toast } from '../ui';
import { theme } from '../theme';
import { formatTick, gridBands } from '../../core/instrument.mjs';
import { segmentStart } from '../../core/session.mjs';
import { marketBinding } from './market-panel';
import { BarBuilder, historyBars, parseSpec, type Bar } from '../bars';
import { captureRun, finishRun, replayRewound, RunGate, hitClock, snapshotReport, snapshotCompare, snapshotRecord, comparisonCsv, tickValueOf, describeCosts, HYPOTHETICAL_LABEL, type RunSnapshot, type RunRequest, type RuleRunOptions, type ScanResult, type CostedSummary, type Costs, type Variant } from '../backtest';
import { PATTERN_VERSION, migrateConditions, describeNode, paramTargets, normalizeCosts, checkCosts, DEFAULT_COSTS, COSTS_VERSION } from '../../core/pattern.mjs';
import { patternEditor, newGroup, type InputAvailability } from './pattern-editor';
import { validateRule } from '../../core/pattern.mjs';
import { MBO_REASON, LIQ_REASON, OPT_REPLAY_REASON, OPT_NONE_REASON, CAL_REASON } from '../../core/rule-inputs.mjs';
import { sessionCalendar } from '../../core/session.mjs';
import { alertBarsOfSpec } from '../../core/synthbars.mjs';
import type { DeskContext } from '../context';
import type { MarketStore } from '../store';
import type { Panel } from './panel';

const blankRule = () => ({ version: PATTERN_VERSION, name: '', trigger: 'every', expr: newGroup('and') });

/** Save text as a file from the panel's window (works in pop-out windows too). */
export function download(doc: Document, name: string, text: string, type: string) {
  const win = doc.defaultView || window, url = win.URL.createObjectURL(new win.Blob([text], { type }));
  const a = h('a', { href: url, download: name, style: { display: 'none' }, doc }); doc.body.append(a); a.click(); a.remove();
  setTimeout(() => win.URL.revokeObjectURL(url), 10000);
}
const fileSafe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 60) || 'rule';

export function createBacktestPanel(ctx: DeskContext, state: any, doc: Document, title: (t: string) => void): Panel {
  const root = h('div', { class: 'panel backtest-panel', doc });
  const header = h('div', { class: 'panel-toolbar', doc });
  // The earlier fixed condition list becomes an equivalent rule (once).
  if (!state.rule && Array.isArray(state.conditions) && state.conditions.length) {
    try { state.rule = migrateConditions(state.conditions, 'Earlier conditions'); state.migrated = true; } catch { state.rule = null; }
  }
  delete state.conditions;
  let rule: any = state.rule || blankRule();
  let store: MarketStore | null = null; // the linked market (set by the market binding below); read by the editor's input availability
  let savedId: string | null = state.ruleId || null;
  let editedAt = state.editedAt ?? Date.now(), oosSeenAt: number | null = state.oosSeenAt ?? null;
  const saved = () => ctx.stores.patterns as any[];
  const savedEntry = () => (savedId ? saved().find(e => e.id === savedId) || null : null);

  // ---- rule toolbar: load / name / save / delete / alert ----------------------------------------
  const ruleSel = h('select', { doc, class: 'pb-rules', title: 'Saved rules' }) as HTMLSelectElement;
  const nameIn = h('input', { type: 'text', class: 'pb-name', placeholder: 'Rule name', value: rule.name || '', maxlength: 80, doc }) as HTMLInputElement;
  const revEl = h('span', { class: 'dim pb-rev', doc });
  const editorHost = h('div', { class: 'pb-editor', doc });
  let editor = patternEditor(doc, rule, () => { editedAt = Date.now(); state.rule = rule; renderRev(); renderStale(); }, () => saved(), () => availability());
  editorHost.append(editor.element);
  const setRule = (r: any, id: string | null) => {
    rule = structuredClone(r); savedId = id; state.rule = rule; state.ruleId = id; nameIn.value = rule.name || '';
    const e = savedEntry(); editedAt = e ? e.updated : Date.now(); oosSeenAt = e ? e.oosSeenAt ?? null : null;
    editor = patternEditor(doc, rule, () => { editedAt = Date.now(); state.rule = rule; renderRev(); renderStale(); }, () => saved(), () => availability());
    editorHost.replaceChildren(editor.element); showCosts(); renderRules(); renderRev(); renderStale();
  };
  function renderRules() {
    ruleSel.replaceChildren(h('option', { value: '', doc }, savedId ? '— new rule —' : '— unsaved rule —'), ...saved().map(e => h('option', { value: e.id, doc }, e.name + ' (rev ' + e.revision + ')' + (e.invalid ? ' ⚠' : ''))));
    ruleSel.value = savedId && saved().some(e => e.id === savedId) ? savedId : '';
  }
  function renderRev() {
    const e = savedEntry();
    const dirty = e && (JSON.stringify({ ...e.rule, name: undefined }) !== JSON.stringify({ version: rule.version, name: undefined, trigger: rule.trigger, expr: rule.expr, costs: rule.costs ?? undefined }) || e.name !== nameIn.value.trim());
    revEl.textContent = e ? 'rev ' + e.revision + ' · saved ' + new Date(e.updated).toLocaleString() + (dirty ? ' · edited, not saved' : '') + (e.history?.length ? ' · ' + e.history.length + ' earlier revision(s)' : '') : state.migrated ? 'converted from the earlier condition list — not saved yet' : 'not saved';
  }
  ruleSel.addEventListener('change', () => { const e = saved().find(x => x.id === ruleSel.value); if (e) setRule({ ...e.rule, name: e.name }, e.id); else setRule(blankRule(), null); });
  nameIn.addEventListener('input', () => { rule.name = nameIn.value; renderRev(); renderStale(); });
  async function save(asNew: boolean) {
    const v = editor.valid(); if (!v.ok) { toast('Fix the rule first: ' + v.errors[0].message, 'warn', doc); return; }
    if (!nameIn.value.trim()) { toast('Give the rule a name.', 'warn', doc); nameIn.focus(); return; }
    try {
      const r: any = await ctx.conn.request('pattern-save', { id: asNew ? undefined : savedId || undefined, name: nameIn.value.trim(), rule: { version: rule.version, trigger: rule.trigger, expr: rule.expr, ...(rule.costs ? { costs: rule.costs } : {}) } });
      await ctx.stores.loadPatterns(); state.migrated = false;
      setRule({ ...r.rule.rule, name: r.rule.name }, r.rule.id);
      toast('Saved "' + r.rule.name + '" (rev ' + r.rule.revision + ').', 'info', doc);
    } catch (e) { toast((e as Error).message, 'error', doc); }
  }
  async function remove() {
    const e = savedEntry(); if (!e) return;
    if (!confirm('Delete the saved rule "' + e.name + '"? (Refused while another rule or an alert uses it.)')) return;
    try { await ctx.conn.request('pattern-delete', { id: e.id }); await ctx.stores.loadPatterns(); setRule({ ...rule, name: rule.name }, null); } catch (err) { toast((err as Error).message, 'error', doc); }
  }
  async function alertOnThis() {
    const e = savedEntry(), id = binding.id, spec = parseSpec(specIn.value.trim());
    if (!e) { toast('Save the rule first; alerts use saved rules.', 'warn', doc); return; }
    if (!id || id.startsWith('replay-')) { toast('Alerts need a live or simulated instrument (not a replay).', 'warn', doc); return; }
    // Bars (docs/PATTERN.md#alerts; DEFINITIONS R5): time bars, or tick / volume / range / delta / Renko / vol / point-and-figure bars built on the server with the chart's rules.
    const ab = alertBarsOfSpec(spec), bars = ab && 'bars' in ab ? ab.bars : null;
    if (!spec || !ab) { toast('Pattern alerts use time bars (10 s to 1 day, e.g. 1m, 5m) or tick, volume, range, delta, Renko, vol or point-and-figure bars (e.g. 500T, 2000V, 8R, 300Δ, 4Rk, 10/3VB, 4x3PF).', 'warn', doc); return; }
    // An input this market cannot supply would never let the alert fire: refused here with the reason.
    const a = availability(), needs = validateRule({ ...e.rule }, resolveSaved).needs;
    const missing = (needs.has('mbo') && a.mbo) || (needs.has('heat') && a.heat) || (needs.has('options') && a.options) || null;
    if (missing) { toast('Alert not created: ' + missing, 'warn', doc); return; }
    try { await ctx.conn.request('alert-save', { rule: { market: id, kind: 'pattern', params: { ruleId: e.id, ...(bars ? { bars } : { seconds: (spec as any).seconds }), ...(intrabarIn.checked ? { intrabar: true } : {}) }, repeat: 'cooldown', cooldownSec: 0, note: '' } }); toast('Alert created: "' + e.name + '" on ' + specIn.value + ' bars of ' + id.split('|')[1] + (intrabarIn.checked ? ' (also intrabar, provisional)' : '') + '.', 'info', doc); }
    catch (err) { toast((err as Error).message, 'error', doc); }
  }
  /** What the linked market can supply to step-7b inputs (docs/PATTERN.md): a reason for each missing one. */
  function availability(): InputAvailability {
    const s = store; if (!s) return {};
    const replay = s.id.startsWith('replay-'), g: any = (ctx.stores as any).gex?.get(s.id);
    // MBO: ready now, or recorded in the heat columns for part of the session (availability split by time, DEFINITIONS R6).
    return { mbo: s.mboState === 'ready' || s.coarse?.some((c: any) => c.m) ? null : MBO_REASON, heat: s.coarse?.length ? null : LIQ_REASON,
      options: g?.series?.rows?.length ? null : replay ? OPT_REPLAY_REASON : OPT_NONE_REASON, calendar: sessionCalendar() ? null : CAL_REASON };
  }

  // ---- run settings --------------------------------------------------------------------------------
  const specIn = h('input', { type: 'text', value: state.spec || '5m', size: 5, class: 'pb-spec', title: 'Bar type (e.g. 1m, 5m, 500T, 2000V)', doc }) as HTMLInputElement;
  const dir = h('select', { doc, class: 'pb-dir' }, h('option', { value: '1', doc }, 'Long'), h('option', { value: '-1', doc }, 'Short')) as HTMLSelectElement; dir.value = String(state.direction ?? 1);
  const horizon = h('input', { type: 'number', min: 1, max: 500, value: state.horizon ?? 3, class: 'pb-horizon', style: { width: '52px' }, title: 'Exit after N bars', doc }) as HTMLInputElement;
  const gap = h('input', { type: 'number', min: 1, max: 500, value: state.minGap ?? 1, class: 'pb-gap', style: { width: '52px' }, title: 'Minimum bars between hits', doc }) as HTMLInputElement;
  const trig = h('select', { doc, class: 'pb-trigger', title: 'Every matching bar, or only when the rule becomes true' }, h('option', { value: 'every', doc }, 'every matching bar'), h('option', { value: 'edge', doc }, 'only when it becomes true')) as HTMLSelectElement;
  trig.value = rule.trigger || 'every'; trig.addEventListener('change', () => { rule.trigger = trig.value; editedAt = Date.now(); editor.render(); renderRev(); renderStale(); });
  const days = h('input', { type: 'number', min: 0, max: 60, value: state.days ?? 5, style: { width: '52px' }, class: 'pb-days', title: 'Days of minute history (time bars ≥ 1m); 0 = session tape only', doc }) as HTMLInputElement;
  const split = h('input', { type: 'date', value: state.split || '', class: 'pb-split', title: 'Out-of-sample from this date (UTC); empty = no split', doc }) as HTMLInputElement;
  const show = h('input', { type: 'checkbox', doc }) as HTMLInputElement; show.checked = state.show ?? true;
  const intrabarIn = h('input', { type: 'checkbox', class: 'pb-intrabar', title: 'Alert also on the forming bar, the first time the rule is true in it (once per bar, labelled provisional)', doc }) as HTMLInputElement; intrabarIn.checked = Boolean(state.intrabar);
  intrabarIn.addEventListener('change', () => { state.intrabar = intrabarIn.checked; });
  // Simulated-cost settings, saved with the rule (rule.costs; docs/BACKTEST.md). A rule without them runs with the defaults.
  const num = (cls: string, title: string, step: string, min: number, max: number) => h('input', { type: 'number', class: cls, title, step, min, max, style: { width: '64px' }, doc }) as HTMLInputElement;
  const qtyIn = num('pb-cost-qty', 'Contracts or shares per hit', '1', 1, 100000), feeIn = num('pb-cost-fee', 'Fee per contract/share per side (instrument currency)', '0.01', 0, 10000);
  const slipIn = num('pb-cost-slip', 'Slippage in ticks on each fill (entry and exit), against the position', '1', 0, 1000), delayIn = num('pb-cost-delay', 'Complete bars after the signal bar before the order can fill', '1', 0, 500);
  const fillSel = h('select', { doc, class: 'pb-cost-fill', title: 'Touch: a trade at the order price fills, up to the volume traded there. Trade-through: only a trade beyond the price fills.' },
    h('option', { value: 'touch', doc }, 'fill on touch'), h('option', { value: 'through', doc }, 'fill on trade-through')) as HTMLSelectElement;
  // Fills from the recorded prints and a delay in seconds (DEFINITIONS R8); defaults keep the earlier bar rules.
  const fillsSel = h('select', { doc, class: 'pb-cost-fills', title: 'Bars: fills judged per bar, exit at the exit bar\'s close. Recorded prints: fills on the run\'s prints where it holds them (bar fills elsewhere, labelled), exit on the first print after the exit bar.' },
    h('option', { value: 'bars', doc }, 'bar fills'), h('option', { value: 'prints', doc }, 'fills from recorded prints')) as HTMLSelectElement;
  const delaySecIn = num('pb-cost-delay-sec', 'Seconds after the signal (and after the exit bar) before an order reaches the market', '0.1', 0, 3600);
  const costNote = h('span', { class: 'warn pb-cost-error', doc });
  function showCosts() { const c = normalizeCosts(rule.costs); qtyIn.value = String(c.quantity); feeIn.value = String(c.feePerUnit); slipIn.value = String(c.slippageTicks); delayIn.value = String(c.delayBars); fillSel.value = c.fill; fillsSel.value = c.fills || 'bars'; delaySecIn.value = String(c.delaySeconds ?? 0); costNote.textContent = ''; }
  /** The cost settings on screen, or null (with the reason shown) when one is not valid. */
  function readCosts(): Costs | null {
    const c: any = { version: COSTS_VERSION, quantity: Number(qtyIn.value), feePerUnit: Number(feeIn.value), slippageTicks: Number(slipIn.value), fill: fillSel.value, delayBars: Number(delayIn.value) };
    if (fillsSel.value === 'prints') c.fills = 'prints'; if (Number(delaySecIn.value)) c.delaySeconds = Number(delaySecIn.value); // only when used: unchanged rules keep their costs
    const e = checkCosts(c); costNote.textContent = e.length ? e[0].message : ''; return e.length ? null : c as Costs;
  }
  for (const el of [qtyIn, feeIn, slipIn, delayIn, fillSel, fillsSel, delaySecIn]) el.addEventListener('change', () => {
    const c = readCosts(); if (!c) return;
    rule.costs = JSON.stringify(c) === JSON.stringify(DEFAULT_COSTS) && !rule.costs ? undefined : c; // an untouched older rule stays without costs
    state.rule = rule; editedAt = Date.now(); renderRev(); renderStale();
  });
  try { showCosts(); } catch { rule.costs = undefined; showCosts(); }
  const out = h('div', { class: 'bt-results', doc }), equity = h('canvas', { class: 'bt-equity', doc }) as HTMLCanvasElement;
  const compareBox = h('div', { class: 'pb-compare', doc });
  header.append(h('span', { class: 'tb-spacer', doc }));
  root.append(header,
    h('div', { class: 'pb-rulebar', doc }, ruleSel, nameIn, h('button', { class: 'btn small primary pb-save', doc, onclick: () => void save(false) }, 'Save'), h('button', { class: 'btn small outline pb-saveas', doc, onclick: () => void save(true) }, 'Save as new'),
      h('button', { class: 'btn small outline pb-delete', doc, onclick: () => void remove() }, 'Delete'), h('button', { class: 'btn small outline pb-alert', title: 'Server-side alert on completed bars of this market', doc, onclick: () => void alertOnThis() }, 'Alert on this market'), h('label', { class: 'dim', doc }, ' ', intrabarIn, ' intrabar'), revEl),
    editorHost,
    h('div', { class: 'bt-controls', doc }, h('label', { doc }, 'Bars ', specIn), h('label', { doc }, ' ', dir), h('label', { doc }, ' Exit after ', horizon, ' bars'), h('label', { doc }, ' Gap ', gap), h('label', { doc }, ' Trigger ', trig),
      h('label', { doc }, ' History days ', days), h('label', { doc }, ' Out-of-sample from ', split), h('label', { doc }, show, ' Hits on chart'), h('button', { class: 'btn small primary pb-run', doc, onclick: () => void run() }, 'Run')),
    h('div', { class: 'bt-controls pb-costs', title: 'Simulated costs (saved with the rule)', doc }, h('span', { class: 'dim', doc }, 'Simulated costs: '), h('label', { doc }, 'Qty ', qtyIn), h('label', { doc }, ' Fee/side ', feeIn), h('label', { doc }, ' Slippage ', slipIn, ' ticks'), h('label', { doc }, ' ', fillSel), h('label', { doc }, ' Delay ', delayIn, ' bars'), h('label', { doc }, ' + ', delaySecIn, ' s'), h('label', { doc }, ' ', fillsSel), costNote),
    equity, out, compareBox,
    h('p', { class: 'form-hint', doc }, 'Hypothetical results only — nothing is sent to a broker. Evaluated on completed bars. No-cost: entry at the signal bar close, exit at the close N bars later, no fills, slippage or fees. Costed: each hit as a limit order at that close under the cost settings, exit at the same close (see docs/BACKTEST.md). Ticks per contract/share; currency per the instrument\'s multiplier.'));
  // The last run, frozen with everything it depends on (rule and referenced rules as run, market,
  // instrument, bars, settings): results, exports, comparisons, chart markers and the journal
  // handoff always describe exactly what was run.
  let snap: RunSnapshot | null = null;
  // Each Run takes a ticket; a newer Run, a market change or closing the panel makes older ones stale (dropped on completion).
  const gate = new RunGate(); let pendingMarket: string | null = null;
  const staleNote = h('div', { class: 'warn pb-stale', doc });
  let offStore: (() => void) | null = null;
  const binding = marketBinding(ctx, state, doc, header, s => {
    store = s; offStore?.(); offStore = s ? s.onChange(() => replayMovedBack()) : null;
    if (pendingMarket != null && s?.id !== pendingMarket) { gate.invalidate(); pendingMarket = null; out.replaceChildren(); } // a pending Run for the old market is dropped when it completes
    if (snap && s?.id !== snap.market) clearResults(); // results belong to another market: not shown against this one
  }, title, 'Pattern Builder');
  show.addEventListener('change', () => publish());
  specIn.addEventListener('input', () => renderStale());
  for (const el of [dir, horizon, gap, split, days]) { el.addEventListener('input', () => renderStale()); el.addEventListener('change', () => renderStale()); }
  const offPatterns = ctx.stores.onPatterns(() => { renderRules(); renderRev(); editor.render(); });
  const offGex = (ctx.stores as any).onGex?.((id: string) => { if (id === binding.id) editor.render(); }) ?? (() => {}); // option series arriving: the editor's availability changes
  void ctx.stores.loadPatterns();
  renderRules(); renderRev();
  /**
   * A replay moved back before data the shown results used (a backward seek): those results include
   * data that is in the future of the replay position, so they are cleared, with the reason shown.
   */
  function replayMovedBack() {
    const s = store; if (!snap || !s || s.id !== snap.market || !replayRewound(snap, s.replayAt)) return;
    const usedAt = snap.replayAt!; clearResults();
    out.append(h('p', { class: 'warn pb-replay-back', doc }, 'The replay moved back before the position these results were run at (' + new Date(usedAt.clockUs / 1000).toISOString().slice(11, 19) + ' UTC, message ' + usedAt.lines + '): results, chart markers, exports and the journal record are cleared so nothing after the replay position is shown. Run again at this position.'));
  }
  function clearResults() { if (snap) ctx.setMarkers(snap.market, 'backtest-' + panelId, []); snap = null; out.replaceChildren(); compareBox.replaceChildren(); staleNote.textContent = ''; drawEquity(); }
  /** Says when the rule or settings on screen differ from the ones the shown results were run with. */
  function renderStale() {
    if (!snap) { staleNote.textContent = ''; return; }
    const o = snap.opts, splitNow = split.value ? Date.parse(split.value + 'T00:00:00Z') * 1000 : null;
    const changed = JSON.stringify({ t: rule.trigger, e: rule.expr }) !== JSON.stringify({ t: snap.rule.trigger, e: snap.rule.expr }) || nameIn.value.trim() !== snap.ruleName && nameIn.value.trim() !== '' || specIn.value !== snap.spec
      || (savedId ?? null) !== (snap.ruleId ?? null) && snap.ruleId != null // a different saved rule is loaded
      || Number(dir.value) !== o.direction || Math.max(1, Number(horizon.value)) !== o.horizon || Math.max(1, Number(gap.value)) !== o.minGap || splitNow !== (o.splitUs ?? null) || Number(days.value) !== snap.historyDays
      || JSON.stringify(normalizeCosts(rule.costs)) !== JSON.stringify(o.costs ?? null);
    staleNote.textContent = changed ? 'The rule or settings changed since this run. These results, exports and the journal record are for the rule as it was run (' + (snap.ruleName || 'unsaved') + (snap.revision ? ', rev ' + snap.revision : '') + '): Run again for the current rule.' : '';
  }

  /**
   * The bars of a captured request: the store's tape as it is now (read before any waiting), then
   * minute history fetched for the request's market, spec, days and tick size.
   */
  function bars(s: MarketStore, req: RunRequest, sessionStart: number): Promise<Bar[]> {
    const spec = parseSpec(req.spec.trim()); if (!spec) throw Error('Unrecognized bar type');
    const builder = new BarBuilder(spec, sessionStart, String(req.inst?.exchange || s.inst?.exchange || 'CME'), gridBands(s.inst)); builder.update(s.tape);
    const live = builder.bars, first = live.length ? live[0].start : Infinity, n = req.historyDays ?? 0;
    if (!(n > 0 && spec.kind === 'time' && spec.seconds % 60 === 0 && !req.market.startsWith('replay-'))) return Promise.resolve(live);
    const end = Math.floor(sessionStart / 1e6), start = end - n * 86400;
    return ctx.conn.request('bars', { id: req.market, type: 'minute', period: 1, start, end, profile: true }, 300000)
      .then((r: any) => historyBars(r.rows || [], req.inst.tickSize, spec.seconds, sessionStart).filter(b => b.start < first).concat(live));
  }
  /** Calculation inputs bound to captured values only (exchange name, period); tick conversion is added by captureRun from the captured tick size. */
  function runCtx(s: MarketStore, spec: ReturnType<typeof parseSpec>) {
    const exchange = String(s.inst.exchange), a = availability(), g: any = (ctx.stores as any).gex?.get(s.id);
    return { sessionOf: (start: number) => segmentStart(exchange, start / 1000), signals: [...s.signals.values()], periodUs: spec && spec.kind === 'time' ? spec.seconds * 1e6 : undefined, tape: s.tape, exchange, // the tape is copied by captureRun only when the rule reads it
      // Step 7b inputs (docs/PATTERN.md): captured by captureRun only when the rule reads them.
      mbo: !a.mbo, mboReason: a.mbo ?? undefined, heat: a.heat ? null : { columns: s.coarse, base: s.coarseBase }, heatReason: a.heat ?? undefined,
      optionSeries: a.options ? null : g?.series ?? null, optionReason: a.options ?? undefined, root: s.inst.root || null,
      orders: s.orders ?? null, // Deep Delta "Order" (DEFINITIONS B1): the store's per-order feed, copied by captureRun
      mboByTime: true, market: s }; // the 11a flow studies' market: captureRun freezes the parts a rule reads (DEFINITIONS R1)
  }
  const resolveSaved = (id: string) => { const e = saved().find(x => x.id === id); return e ? { id: e.id, name: e.name, revision: e.revision, ...e.rule } : null; };
  function exportReport(kind: 'json' | 'csv') {
    if (!snap) return;
    const r = snapshotReport(snap), base = 'pattern-' + fileSafe(snap.ruleName) + '-' + snap.inst.symbol;
    if (kind === 'json') download(doc, base + '.json', JSON.stringify(r.json, null, 1), 'application/json'); else download(doc, base + '.csv', r.csv, 'text/csv');
  }
  async function toJournal() {
    if (!snap) return;
    try { await ctx.conn.request('journal-analysis-save', { record: snapshotRecord(snap) }); toast('Sent to the journal as an analysis record (no fills; not in P&L).', 'info', doc); }
    catch (e) { toast((e as Error).message, 'error', doc); }
  }
  function renderCompare() {
    const run = snap; if (!run) { compareBox.replaceChildren(); return; }
    const targets = paramTargets(run.rule);
    if (!targets.length) { compareBox.replaceChildren(); return; }
    const sel = h('select', { doc, class: 'pb-param' }, ...targets.map((t: any, i: number) => h('option', { value: String(i), doc }, t.label))) as HTMLSelectElement;
    const values = h('input', { type: 'text', class: 'pb-values', placeholder: 'values, e.g. 10, 20, 30', size: 24, doc }) as HTMLInputElement;
    const table = h('div', { class: 'pb-compare-out', doc });
    const go = async () => {
      const t = targets[Number(sel.value)]; if (!t || snap !== run) return;
      const list = values.value.split(/[\s,;]+/).filter(Boolean).map(Number);
      if (!list.length || list.some(v => !Number.isFinite(v))) { toast('Enter numbers separated by commas.', 'warn', doc); return; }
      try {
        const cmp = snapshotCompare(run, t.path, list);
        const cell = (r: ScanResult | null | undefined, k: 'count' | 'winRate' | 'avg' | 'total') => r ? (k === 'winRate' ? (r.count ? (r.winRate * 100).toFixed(1) + '%' : '—') : k === 'avg' ? r.avg.toFixed(2) : String(r[k])) : '—';
        table.replaceChildren(h('div', { class: 'dim', doc }, 'Variants of the rule as run (' + run.ruleName + (run.revision ? ', rev ' + run.revision : '') + ') on the same bars:'),
          h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Value', 'Hits', 'Win', 'Avg', 'Total', 'OOS hits', 'OOS win', 'OOS avg', 'OOS total', 'Costed filled', 'Costed avg', 'Costed total', 'OOS costed avg'].map(x => h('th', { doc }, x))),
          ...cmp.variants.map((v: Variant) => h('tr', { doc, 'data-value': String(v.value) }, h('td', { doc }, String(v.value)), ...(v.error ? [h('td', { class: 'warn', colspan: 12, doc }, v.error)] :
            [cell(v.run!.all, 'count'), cell(v.run!.all, 'winRate'), cell(v.run!.all, 'avg'), cell(v.run!.all, 'total'), cell(v.run!.outSample, 'count'), cell(v.run!.outSample, 'winRate'), cell(v.run!.outSample, 'avg'), cell(v.run!.outSample, 'total'),
              cell(v.run!.costed?.all, 'count'), cell(v.run!.costed?.all, 'avg'), v.run!.costed ? Number(v.run!.costed.all.total.toFixed(2)) + (v.run!.costed.all.totalValue != null ? ' (' + v.run!.costed.all.totalValue + ')' : '') : '—', cell(v.run!.costed?.outSample, 'avg')].map(x => h('td', { doc }, x)))))),
          h('div', { class: 'dim', doc }, 'Every column is hypothetical. Costed: ticks per unit filled under the cost settings of the run.'),
          h('ul', { class: 'pb-flags', doc }, ...cmp.flags.map(f => h('li', { class: 'warn', doc }, f))),
          h('button', { class: 'btn small outline pb-compare-csv', doc, onclick: () => download(doc, 'compare-' + fileSafe(run.ruleName) + '.csv', comparisonCsv(t.label, cmp), 'text/csv') }, 'Export comparison CSV'));
      } catch (e) { table.replaceChildren(h('p', { class: 'warn', doc }, (e as Error).message)); }
    };
    compareBox.replaceChildren(h('div', { class: 'pb-section-head', doc }, 'Compare values of one setting'), h('div', { class: 'bt-controls', doc }, sel, values, h('button', { class: 'btn small primary pb-compare-run', doc, onclick: () => void go() }, 'Compare')), table);
  }
  async function run() {
    const s = store; if (!s?.ready) { toast('Choose an instrument first.', 'warn', doc); return; }
    const v = editor.valid(); if (!v.ok) { toast('Fix the rule first: ' + v.errors[0].message, 'warn', doc); return; }
    const spec = parseSpec(specIn.value.trim()); if (!spec) { toast('Unrecognized bar type', 'warn', doc); return; }
    if (!readCosts()) { toast('Fix the cost settings first: ' + costNote.textContent, 'warn', doc); return; }
    // Everything the run depends on is captured now, before any waiting; later edits, a market
    // change or another Run never change it (a stale completion is dropped by the gate).
    const splitUs = split.value ? Date.parse(split.value + 'T00:00:00Z') * 1000 : null;
    const e = savedEntry(), unchanged = e && !/edited/.test(revEl.textContent || ''), savedAtRun = savedId;
    const req = captureRun({ rule, resolveRule: resolveSaved, ruleName: nameIn.value.trim() || 'Unsaved rule', ruleId: unchanged ? e!.id : null, revision: unchanged ? e!.revision : null,
      market: s.id, inst: s.inst, spec: specIn.value, ctx: runCtx(s, spec), historyDays: Number(days.value), replayAt: s.replayAt, // read with the bars below, before any waiting
      opts: { direction: Number(dir.value) as 1 | -1, horizon: Math.max(1, Number(horizon.value)), minGap: Math.max(1, Number(gap.value)), splitUs, oosSeenAt, editedAt,
        costs: normalizeCosts(rule.costs) as Costs, tickValue: tickValueOf(s.inst.tickSize, s.inst.pointValue ?? null) } });
    const ticket = gate.begin(); pendingMarket = req.market;
    out.replaceChildren(h('p', { class: 'dim pb-running', doc }, 'Running ' + req.ruleName + ' on ' + req.market.split('|')[1] + ' ' + req.spec + '…'));
    try {
      const list = await bars(s, req, s.sessionStart);
      if (!gate.current(ticket)) return; // a newer Run, a market change or the panel closing made this one stale
      pendingMarket = null;
      if (snap) ctx.setMarkers(snap.market, 'backtest-' + panelId, []);
      snap = finishRun(req, list);
      if (splitUs != null) { // out-of-sample results are now seen: later edits are flagged as hindsight
        oosSeenAt = Date.now(); state.oosSeenAt = oosSeenAt;
        if (savedAtRun) void ctx.conn.request('pattern-oos-seen', { id: savedAtRun }).then(() => ctx.stores.loadPatterns()).catch(() => {});
      }
      Object.assign(state, { spec: req.spec, direction: req.opts.direction, horizon: req.opts.horizon, minGap: req.opts.minGap, days: req.historyDays, split: split.value, show: show.checked, editedAt });
      render(); replayMovedBack(); // the replay may already have moved back while the run was pending
    } catch (err) {
      if (!gate.current(ticket)) return;
      pendingMarket = null; out.replaceChildren(h('p', { class: 'warn', doc }, (err as Error).message));
    }
  }
  function statsTable(label: string, r: ScanResult | null, money: (t: number) => string, costed?: CostedSummary | null, cur?: (v: number | null) => string) {
    if (!r) return null;
    const pf = r.profitFactor === Infinity ? '∞' : r.profitFactor.toFixed(2);
    const total = costed ? Number(r.total.toFixed(2)) + ' ticks/unit · ' + cur!(costed.totalValue) + ' for ' + costed.units + ' filled (fees ' + cur!(costed.totalFees) + ')' : r.total + ' ticks (' + money(r.total) + ')';
    return h('div', { class: 'bt-stats pb-stats' + (costed ? ' pb-stats-costed' : ''), 'data-part': label, doc }, h('div', { class: 'pb-stats-head', doc }, label + ' · hypothetical'),
      ...([[costed ? 'Hits filled' : 'Hits', String(r.count)], ['Win rate', r.count ? (r.winRate * 100).toFixed(1) + '%' : '—'], ['Average', r.avg.toFixed(2) + ' ticks'], ['Median', r.median.toFixed(2) + ' ticks'], ['Avg MFE / MAE', r.avgMfe.toFixed(1) + ' / ' + r.avgMae.toFixed(1)], ['Total', total], ['Profit factor', pf]] as [string, string][])
        .map(([k, v]) => h('div', { class: 'bt-stat', doc }, h('span', { class: 'dim', doc }, k), h('b', { doc }, v))));
  }
  function render() {
    const sn = snap!, r = sn.run, t = theme(), inst = sn.inst as any, money = (ticks: number) => inst.pointValue == null ? 'value unknown' : (ticks * inst.tickSize * inst.pointValue).toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' ' + (inst.currency || '');
    const cs = r.costed || null, cur = (v: number | null) => v == null ? 'value unknown' : v.toLocaleString(undefined, { maximumFractionDigits: 2 }) + ' ' + (inst.currency || '');
    out.replaceChildren(staleNote,
      h('div', { class: 'dim pb-reads', doc }, 'Ran: ' + sn.ruleName + (sn.revision ? ' (rev ' + sn.revision + ')' : '') + ' on ' + sn.market.split('|')[1] + ' ' + sn.spec + ' — ' + describeNode(sn.rule.expr, id => sn.refs[id] || null) + ' · ' + r.bars + ' complete bars, ' + r.evaluated + ' evaluated'),
      h('div', { class: 'bt-controls', doc }, h('button', { class: 'btn small outline pb-export-json', doc, onclick: () => exportReport('json') }, 'Export report (JSON)'), h('button', { class: 'btn small outline pb-export-csv', doc, onclick: () => exportReport('csv') }, 'Export hits (CSV)'),
        h('button', { class: 'btn small outline pb-journal', title: 'Keep these results in the trade journal as an analysis record (no fills; never added to P&L)', doc, onclick: () => void toJournal() }, 'Send to journal')),
      h('div', { class: 'warn pb-hypothetical', doc }, HYPOTHETICAL_LABEL + '.'),
      h('div', { class: 'pb-section-head', doc }, 'No-cost (forward movement only)'),
      h('div', { class: 'pb-stats-row', doc }, statsTable('All', r.all, money), statsTable('In-sample', r.inSample, money), statsTable('Out-of-sample', r.outSample, money)),
      // Held-out split by sessions (docs/PATTERN.md#heldout).
      ...(r.heldOut ? [h('div', { class: 'dim pb-heldout-head', doc }, 'Held-out split: first ' + r.heldOut.inSessions + ' of ' + r.heldOut.sessions + ' sessions in-sample, last ' + (r.heldOut.sessions - r.heldOut.inSessions) + ' held out (from ' + hitClock(r.heldOut.fromUs, inst.exchange) + ')'),
        h('div', { class: 'pb-stats-row pb-heldout', doc }, statsTable('Sessions in-sample', r.heldOut.inSample, money), statsTable('Held-out sessions', r.heldOut.outSample, money),
          ...(cs && r.heldOut.costedOut ? [statsTable('Costed held-out', r.heldOut.costedOut, money, r.heldOut.costedOut, cur)] : []))] : []),
      ...(cs ? [h('div', { class: 'pb-section-head', doc }, 'Costed (simulated orders)'), h('div', { class: 'dim pb-costs-used', doc }, 'Cost settings used: ' + describeCosts(cs.costs, inst.currency) + (cs.tickValue != null ? ' · tick value ' + cs.tickValue + ' ' + (inst.currency || '') : ' · contract value unknown')),
        h('div', { class: 'dim pb-cost-counts', doc }, cs.counts.filled + ' filled · ' + cs.counts.partial + ' partial · ' + cs.counts.unfilled + ' not filled · ' + cs.counts.unknown + ' unknown, of ' + cs.hits.length + ' hits'),
        h('div', { class: 'pb-stats-row', doc }, statsTable('Costed all', cs.all, money, cs.all, cur), statsTable('Costed in-sample', cs.inSample, money, cs.inSample, cur), statsTable('Costed out-of-sample', cs.outSample, money, cs.outSample, cur))] : []),
      ...(r.flags.length || cs ? [h('ul', { class: 'pb-flags', doc }, ...[...r.flags, ...(cs ? cs.flags : [])].map(f => h('li', { class: /hindsight|not reliable|unavailable|unknown/.test(f) ? 'warn' : 'dim', doc }, f)))] : []),
      h('table', { class: 'grid', doc }, h('tr', { doc }, ...['Time', 'Sample', 'Entry', 'Exit', 'Ticks', 'MFE', 'MAE', ...(cs ? ['Fill', 'Qty', 'Costed ticks', 'Costed value'] : [])].map(x => h('th', { doc }, x))),
        ...r.all.hits.map((x, k) => [x, k] as const).reverse().slice(0, 500).map(([x, k]) => { const c = cs?.hits[k]; return h('tr', { doc }, h('td', { doc }, hitClock(x.time, inst.exchange)),
          h('td', { class: 'dim', doc }, r.splitUs == null ? '' : x.time < r.splitUs ? 'in' : 'out'), h('td', { doc }, formatTick(inst, x.entry)), h('td', { doc }, formatTick(inst, x.exit)),
          h('td', { doc, style: { color: x.ret > 0 ? t.candleUp : x.ret < 0 ? t.candleDown : '' } }, (x.ret > 0 ? '+' : '') + x.ret), h('td', { doc }, String(x.mfe)), h('td', { doc }, String(x.mae)),
          ...(c ? [h('td', { class: c.status === 'filled' ? '' : 'dim', title: c.reason || '', doc }, c.status + (c.reason ? ' (' + c.reason + ')' : '')), h('td', { doc }, c.filled + '/' + c.quantity),
            h('td', { doc, style: { color: c.entryFill == null ? '' : c.ret > 0 ? t.candleUp : c.ret < 0 ? t.candleDown : '' } }, c.entryFill == null ? '—' : (c.ret > 0 ? '+' : '') + Number(c.ret.toFixed(2))), h('td', { doc }, c.entryFill == null ? '—' : cur(c.value))] : [])); })));
    drawEquity(); publish(); renderCompare(); renderStale();
  }
  function drawEquity() {
    const r = snap?.run.all, w = equity.clientWidth, hh = equity.clientHeight;
    if (!r) { const g0 = equity.getContext('2d'); g0?.clearRect(0, 0, equity.width, equity.height); return; }
    if (!w || !hh) return;
    const dpr = (doc.defaultView || window).devicePixelRatio || 1; equity.width = w * dpr; equity.height = hh * dpr;
    const g = equity.getContext('2d')!, t = theme(); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.fillStyle = t.chartBg; g.fillRect(0, 0, w, hh);
    if (!r.equity.length) return;
    // The costed curve shares the scale (by hit order; unfilled or unknown hits add 0).
    const cs = snap!.run.costed; let acc = 0;
    const ceq = cs && cs.hits.length === r.equity.length ? cs.hits.map(c => (acc += c.status === 'filled' || c.status === 'partial' ? c.ret : 0)) : [];
    const lo = Math.min(0, ...r.equity, ...ceq), hi = Math.max(0, ...r.equity, ...ceq), span = hi - lo || 1, y = (v: number) => 4 + (hi - v) / span * (hh - 8);
    g.strokeStyle = t.grid; g.beginPath(); g.moveTo(0, y(0)); g.lineTo(w, y(0)); g.stroke();
    // Where out-of-sample begins.
    const splitUs = snap!.run.splitUs, splitAt = splitUs != null ? r.hits.findIndex(x => x.time >= splitUs) : -1;
    if (splitAt > 0) { const x = splitAt / Math.max(1, r.equity.length - 1) * (w - 4) + 2; g.strokeStyle = t.textDim; g.setLineDash([3, 3]); g.beginPath(); g.moveTo(x, 0); g.lineTo(x, hh); g.stroke(); g.setLineDash([]); }
    g.strokeStyle = r.total >= 0 ? t.candleUp : t.candleDown; g.lineWidth = 1.5; g.beginPath();
    r.equity.forEach((v, i) => { const x = r.equity.length === 1 ? w / 2 : i / (r.equity.length - 1) * (w - 4) + 2; if (i) g.lineTo(x, y(v)); else g.moveTo(x, y(v)); }); g.stroke();
    if (ceq.length) { g.strokeStyle = t.textDim; g.lineWidth = 1; g.beginPath(); ceq.forEach((v, i) => { const x = ceq.length === 1 ? w / 2 : i / (ceq.length - 1) * (w - 4) + 2; if (i) g.lineTo(x, y(v)); else g.moveTo(x, y(v)); }); g.stroke(); }
    g.fillStyle = t.textDim; g.font = '10px "Segoe UI", system-ui, sans-serif'; g.fillText('Cumulative ticks (hypothetical)' + (ceq.length ? ' · thin line: costed, ticks/unit' : '') + (splitAt > 0 ? ' · dashed line: out-of-sample starts' : ''), 4, 11);
  }
  /** Hit markers on charts of the market the shown results were run on. */
  function publish() {
    if (!snap) return;
    const d = snap.opts.direction;
    ctx.setMarkers(snap.market, 'backtest-' + panelId, show.checked ? snap.run.all.hits.map(x => ({ time: x.time, tick: x.entry, side: d, label: (x.ret > 0 ? '+' : '') + x.ret, color: x.ret > 0 ? theme().candleUp : theme().candleDown })) : []);
  }
  const panelId = Math.random().toString(36).slice(2);
  return { element: root, kind: 'backtest', state: () => ({ ...state, marketId: binding.id, link: binding.link, rule, ruleId: savedId, spec: specIn.value, direction: Number(dir.value), horizon: Number(horizon.value), minGap: Number(gap.value), days: Number(days.value), split: split.value, show: show.checked, editedAt, oosSeenAt }),
    dispose: () => { gate.invalidate(); offStore?.(); offPatterns(); offGex(); if (snap) ctx.setMarkers(snap.market, 'backtest-' + panelId, []); binding.dispose(); },
    setMarket: (id: string) => { if (id !== binding.id) { gate.invalidate(); pendingMarket = null; clearResults(); } binding.setMarket(id); },
    retarget: (id: string) => { if (id !== binding.id) { gate.invalidate(); pendingMarket = null; clearResults(); } binding.retarget(id); } };
}

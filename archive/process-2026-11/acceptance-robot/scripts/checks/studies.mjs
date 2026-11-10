// Final acceptance — study inventory suite (`node scripts/acceptance/run.mjs --suite studies`): PROJECT's "Complete study
// inventory" (conventional, auction / context, flow / inspection, DOM catalog, additional named) and the own flow / book
// register rows (E04, E05, E08–E10, E18, E20, F13.03, F13.04, F13.05), docs/ACCEPTANCE.md "Study inventory".
//
// Each check adds its studies through the chart's real Studies dialog (chart menu → Studies → Edit studies and settings…:
// type list, Add, the form's own fields, instance name, Hidden) on run.mjs's replay at the target, walks the newest bars with
// the keyboard bar cursor (Shift+End, Shift+←) and reads each instance's values from the bar inspection record the chart
// publishes for its Inspector (what hover details show). Expected values are re-derived from the recording files
// (lib/recording.mjs, lib/expect.mjs, lib/expect-studies.mjs, lib/flow-expect.mjs; never desk code) by the rules of
// docs/STUDIES.md and docs/DEFINITIONS.md; the pass rules (compared bars, tolerances) are docs/DEFINITIONS.md#b2-study-acceptance.
// Session-dependent studies (pivots, ADR, gaps, prior levels) need an earlier session: the suite opens its own replay of the
// primary from the newest earlier recorded day (SKIP when the store holds none). Everything opened is closed again.
//
//   node scripts/acceptance/run.mjs --suite studies [--studies conventional,session,context,register,flow,book] [--studies-bars 40]
//   node scripts/acceptance/run.mjs --print-expected studies [--at …] [--primary …]   expected values of the manual study steps
//   --perturb-studies <ids|all>  harness self-test: those checks' expected values are changed, each must FAIL (never on the desk)
import { readdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sleep, waitFor, args, request, hook } from '../lib/browser.mjs';
import { Books, streamRecords, streamWarmup, signalsFrom, withAggressorIds, aggressorIdsOf, aggressiveOrders } from '../lib/flow-expect.mjs';
import { rangeBars, tdEffort } from '../lib/expect-charts.mjs';
import { readRecords, tapeFrom, folderOf, segmentOrder } from '../lib/recording.mjs';
import { ChartUI } from '../lib/chart-ui.mjs';
import { timeBars, sessionStartUs, zoneParts, zoneTime, toTick, valueArea } from '../lib/expect.mjs';
import { tickBars, conventional, priceShaped, swings, fvgLib, divergenceLib, volumeSwingLib, sessionGapLib, sessionImbalance, shiftCandle, fvgTd, volumeSwingTd,
  profileLevels, nodes, barsProfile, deltaPct, ratioHighlight, barPoc, cvdOf, unfinished, imbalanceTracker, absoluteLevels, overlayChart, marketStats, onTradingDate, zigzagOf,
  barGaps, sessionCvd, divergenceTd, confluenceTd, imbalanceRejector, median, paceSeries, sprintSeries, heatGapIntervals, lastInBar, orderCount, EMA, levelsOf, scanOf, nearDepthOf, wallThreshold, reloadSample } from '../lib/expect-studies.mjs';
import { STUDY_CHECKS } from '../study-matrix.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
export { STUDY_CHECKS };
const TYPES = ['T', 'TC', 'HTO', 'HTE', 'HTF', 'TX', 'TR', 'BB'];
/** Tolerance (docs/DEFINITIONS.md#b2-study-acceptance): |shown − expected| ≤ 1e-7 × max(1, |expected|) in the shown unit. */
export const within = (got, want, rel = 1e-7) => (got == null || want == null) ? got == null && want == null : Number.isFinite(got) && Math.abs(got - want) <= rel * Math.max(1, Math.abs(want));

// ---- the conventional register: one case per instance (defaults first, then the documented variants) ---------------------------
const F = { len: 'Length (bars)', type: 'Average type', off: 'Offset (bars forward)', input: 'Input', inputP: 'Input (prices only)', show: 'Show (a study of volume, counts or other non-price input is always in a lower pane)', sample: 'Sample standard deviation ÷ (n − 1) (1 = on, 0 = off)', smoothing: 'Smoothing' };
/** [check, type, settings (desk keys → expected side), dialog fields] */
export function conventionalCases() {
  const c = (check, id, p = {}, fields = []) => ({ check, type: 'lib:' + id, id, p, fields });
  return [
    c('ST-MA', 'ma'), ...['ema', 'wma', 'smma', 'dema', 'tema', 'hma', 'vwma'].map(t => c('ST-MA', 'ma', { type: t }, [[F.type, t]])),
    c('ST-MA', 'ma', { offset: 3 }, [[F.off, 3]]), c('ST-MA', 'ma', { type: 'ema', length: 9, src: 'hl2' }, [[F.type, 'ema'], [F.len, 9], [F.input, 'hl2']]),
    c('ST-MA', 'ma', { length: 5, src: 'volume' }, [[F.len, 5], [F.input, 'volume']]), c('ST-MA', 'ma', { type: 'wma', length: 7, src: 'trades' }, [[F.type, 'wma'], [F.len, 7], [F.input, 'trades']]),
    c('ST-T3', 't3'), c('ST-T3', 't3', { length: 8, vfactor: 0.5 }, [[F.len, 8], ['Volume factor (0–1)', 0.5]]),
    c('ST-STDEV', 'stdev'), c('ST-STDEV', 'stdev', { sample: 1, length: 10 }, [[F.sample, 1], [F.len, 10]]),
    c('ST-BOLLINGER', 'bollinger'), ...['ema', 'wma', 'smma'].map(t => c('ST-BOLLINGER', 'bollinger', { maType: t }, [[F.type, t]])), c('ST-BOLLINGER', 'bollinger', { sample: 1, mult: 1.5 }, [[F.sample, 1], ['Multiplier (× standard deviation)', 1.5]]),
    c('ST-RSI', 'rsi'), c('ST-RSI', 'rsi', { smoothing: 'sma' }, [[F.smoothing, 'sma']]), c('ST-RSI', 'rsi', { smoothing: 'ema' }, [[F.smoothing, 'ema']]), c('ST-RSI', 'rsi', { src: 'delta', length: 9 }, [[F.input, 'delta'], [F.len, 9]]),
    c('ST-MACD', 'macd'), c('ST-MACD', 'macd', { oscType: 'sma', signalType: 'sma' }, [['Oscillator averages', 'sma'], ['Signal average', 'sma']]),
    c('ST-MOMENTUM', 'momentum'), c('ST-MOMENTUM', 'momentum', { length: 4, src: 'ohlc4' }, [[F.len, 4], [F.input, 'ohlc4']]),
    c('ST-ROC', 'roc'), c('ST-ROC', 'roc', { length: 5 }, [[F.len, 5]]),
    c('ST-KST', 'kst'),
    c('ST-LINREG', 'linreg'), c('ST-LINREG', 'linreg', { length: 8, src: 'hlc3' }, [[F.len, 8], [F.input, 'hlc3']]),
    c('ST-REGCHANNEL', 'regchannel'), c('ST-REGCHANNEL', 'regchannel', { width: 'maxdev', length: 30, mult: 1 }, [['Channel width', 'maxdev'], [F.len, 30], ['Width (× deviation)', 1]]),
    c('ST-ICYCLE', 'icycle'), c('ST-ICYCLE', 'icycle', { alpha: 0.2 }, [['Alpha (smoothing factor 0–1)', 0.2]]), c('ST-ICYCLE', 'icycle2'),
    c('ST-ATR', 'atr'), c('ST-ATR', 'atr', { smoothing: 'sma' }, [[F.smoothing, 'sma']]), c('ST-ATR', 'atr', { smoothing: 'ema' }, [[F.smoothing, 'ema']]),
    c('ST-KELTNER', 'keltner'), c('ST-KELTNER', 'keltner', { maType: 'sma' }, [[F.type, 'sma']]), c('ST-KELTNER', 'keltner', { bands: 'range' }, [['Band width from', 'range']]),
    c('ST-DONCHIAN', 'donchian'), c('ST-DONCHIAN', 'donchian', { length: 5 }, [[F.len, 5]]),
    c('ST-STOCHASTIC', 'stochastic'), c('ST-STOCHASTIC', 'stochastic', { smoothType: 'ema' }, [['Smoothing average', 'ema']]),
    c('ST-WILLIAMS', 'williams'), c('ST-CCI', 'cci'),
    c('ST-ADX', 'adx'), c('ST-ADX', 'adx', { length: 7, smoothing: 10 }, [[F.len, 7], ['ADX smoothing (bars)', 10]]),
    c('ST-AROON', 'aroon'), c('ST-AROONOSC', 'aroonosc'), c('ST-AROONOSC', 'aroonosc', { length: 10 }, [[F.len, 10]]),
    c('ST-AO', 'ao'), c('ST-CHAIKIN', 'chaikin'), c('ST-ICHIMOKU', 'ichimoku'),
    c('ST-PSAR', 'psar'), c('ST-PSAR', 'psar', { start: 0.01, step: 0.01, max: 0.1 }, [['Acceleration start', 0.01], ['Acceleration step', 0.01], ['Acceleration maximum', 0.1]]),
    c('ST-SUPERTREND', 'supertrend'), c('ST-SUPERTREND', 'supertrend', { atrSmoothing: 'sma' }, [['ATR smoothing', 'sma']]),
    c('ST-STDIFF', 'stdiff'), c('ST-STDIFF', 'stdiff', { atrSmoothing: 'sma', mult: 2 }, [['ATR smoothing', 'sma'], ['Band width (× ATR)', 2]]),
    c('ST-ZIGZAG', 'zigzag'), c('ST-ZIGZAG', 'zigzag', { reversal: 6 }, [['Reversal (ticks)', 6]]), c('ST-ZIGZAG', 'zigzag', { mode: 'percent', percent: 0.05 }, [['Reversal measured in', 'percent'], ['Reversal (% of the swing price)', 0.05]]),
    c('ST-ZIGZAG', 'zigzag', { mode: 'atr', atrMult: 2 }, [['Reversal measured in', 'atr'], ['Reversal (× ATR)', 2]]),
    c('ST-PML', 'pml'), c('ST-PML', 'pml', { mode: 'ticks', step: 8, levels: 2 }, [['Step measured in', 'ticks'], ['Step (% or ticks, by mode)', 8], ['Levels each side', 2]]),
    c('ST-PML', 'pml', { mode: 'ticks', step: 3, grow: 1 }, [['Step measured in', 'ticks'], ['Step (% or ticks, by mode)', 3], ['Grow levels from the newest (1 = on, 0 = off)', 1]]),
    c('ST-PML', 'pml', { base: 'custom', time: 'CUSTOM', mode: 'ticks', step: 4 }, [['Base price', 'custom'], ['Base time (HH:MM exchange time)', 'CUSTOM'], ['Step measured in', 'ticks'], ['Step (% or ticks, by mode)', 4]]),
  ];
}
/** Studies that need the previous session (the suite's own two-day replay). */
export function sessionCases() {
  const c = (check, type, id, p = {}, fields = []) => ({ check, type, id, p, fields });
  return [
    ...['classic', 'fibonacci', 'camarilla', 'woodie'].map(m => c('ST-PIVOTS', 'lib:pivots', 'pivots', { method: m }, [['Pivot method', m]])),
    c('ST-PIVOTS', 'lib:pivots', 'pivots', { period: 'week' }, [['Period', 'week']]), c('ST-PIVOTS', 'lib:pivots', 'pivots', { period: 'month' }, [['Period', 'month']]),
    c('ST-ADR', 'lib:adr', 'adr', { length: 1 }, [['Length (periods)', 1]]), c('ST-ADR', 'lib:adr', 'adr'), c('ST-ADR', 'lib:adr', 'adr', { length: 1, period: 'week' }, [['Length (periods)', 1], ['Range period', 'week']]),
    c('ST-PML', 'lib:pml', 'pml', { base: 'priorClose', mode: 'ticks', step: 5 }, [['Base price', 'priorClose'], ['Step measured in', 'ticks'], ['Step (% or ticks, by mode)', 5]]),
    c('ST-GAPS', 'lib:gaps', 'gaps'), c('ST-GAPS', 'lib:gaps', 'gaps', { basis: 'rth' }, [['Session basis', 'rth']]), c('ST-GAPS', 'lib:gaps', 'gaps', { minTicks: 100000 }, [['Minimum size (ticks)', 100000]]),
    c('ST-AGAP', 'lib:tdagap', 'tdagap'), c('ST-AGAP', 'lib:tdagap', 'tdagap', { basis: 'eth', minTicks: 1 }, [['basis', 'eth'], ['minTicks', 1]]),
    c('ST-IMPORTANT', 'lib:tdimportant', 'tdimportant', { hl: 1, on: 1 }, [['Session high / low so far (1 = on, 0 = off)', 1], ['Overnight high / low (before the RTH open) (1 = on, 0 = off)', 1]]),
    c('ST-IMPORTANT', 'lib:tdimportant', 'tdimportant', { untilTouched: 1 }, [['End a prior / overnight level after the bar that touched it (1 = on, 0 = off)', 1]]),
    c('ST-E05', 'lib:tdprofvals', 'tdprofvals', { profile: 'prior', all: 1 }, [['Profile', 'prior'], ...['HVN', 'LVN', 'Profile high', 'Profile low', 'Profile midpoint'].map(k => [k + ' (1 = on, 0 = off)', 1])]),
  ];
}

// ---- suite ------------------------------------------------------------------------------------------------------------------------
class Studies {
  constructor(ctx) {
    Object.assign(this, ctx);
    this.ui = new ChartUI(ctx.page, ctx.context);
    this.rows = ctx.exp[ctx.primary].tape.rows; this.tick = ctx.exp[ctx.primary].tickSize; this.pid = ctx.idOf[ctx.primary];
    this.W = Number(ctx.a.studiesBars || 40); this.opened = []; this.results = new Map(); this.notes = {};
    const pa = ctx.a.perturbStudies ? String(ctx.a.perturbStudies) : null;
    if (pa && ctx.label === 'desk') throw Error('--perturb-studies is a harness self-test; never on a desk run');
    this.P = new Set(pa === 'all' ? Object.keys(STUDY_CHECKS) : pa ? pa.split(',') : []);
    if (this.P.size) ctx.report.perturbedStudies = [...this.P].join(', ') + ': expected values changed on purpose (harness self-test; results are not about the desk)';
  }
  bump(check, v) { return this.P.has(check) && typeof v === 'number' ? v + 1 + Math.abs(v) * 1e-3 : v; }
  out(id, status, detail = {}, instrument = this.primary) { this.push({ ...this.result(id, instrument, status, detail), suite: 'studies' }); console.log('[studies] ' + id + ' ' + status + (status === 'PASS' ? '' : ' ' + JSON.stringify(detail).slice(0, 700))); }
  /** A tape-only time chart of `marketId` in its own panel group, drawn; its bar count must equal the independent bars. */
  async chart(marketId, seconds, nBars, extra = {}, timeoutMs = 120_000) {
    const state = { link: 'none', marketId, config: { spec: { kind: 'time', seconds }, profiles: [], panes: [], stats: { enabled: false, rows: [] }, studies: [], historyPrecision: 'tick', ...extra } };
    const what = extra.spec ? JSON.stringify(extra.spec) : seconds + ' s';
    const id = await this.ui.add('chart', state, this.anchor ?? null, this.anchor ? 'within' : 'right'); this.anchor ??= id; this.opened.push(id);
    await waitFor(async () => { const st = await this.ui.store(marketId); return st?.ready && (!st.replayAt || st.replayAt.clockUs === this.atUs); }, { timeoutMs, what: 'replay market ' + marketId + ' at the target' });
    await this.ui.show(id, { timeoutMs });
    const info = await this.ui.info(id, false); if (info.rendered.bars !== nBars) throw Error('chart bars ' + info.rendered.bars + ' ≠ independent ' + what + ' tape bars ' + nBars);
    return id;
  }
  async closeAll() { for (const id of this.opened.splice(0).reverse()) await this.ui.close(id).catch(() => {}); this.anchor = null; await this.page.keyboard.press('Escape').catch(() => {}); }
  /** Add every case through the Studies dialog (type list, own fields, name ACC#n, Hidden: computed, values in hover details). */
  async addCases(id, cases, fieldMap = x => x) {
    await this.ui.studies(id, async d => {
      for (const [n, k] of cases.entries()) {
        const row = await d.add(k.type);
        if (k.fields.length) await d.fill(row, fieldMap(k.fields));
        k.name = 'ACC#' + n; await d.name(row, k.name); await d.flag(row, 'Hidden', true);
      }
    });
    await sleep(800);
  }
  /** Walk the newest `w` bars with the keyboard bar cursor; returns Map bar index → { label → Map(key → value) }. */
  async walk(id, bars, w) {
    const out = new Map(), n = bars.length, page = this.page;
    await this.ui.focusPlot(id); await page.keyboard.press('Escape'); await page.keyboard.press('Shift+End');
    for (let k = 0; k < Math.min(w, n); k++) {
      const j = n - 1 - k; if (k) await page.keyboard.press('Shift+ArrowLeft');
      const x = await waitFor(async () => { const v = await this.ui.inspection(id); return v && v.start === bars[j].start ? v : null; }, { timeoutMs: 15_000, everyMs: 30, what: 'bar cursor at bar ' + j });
      out.set(j, new Map((x.studies || []).map(s => [s.label.replace(/ \(hidden\)$/, ''), new Map(s.values)])));
    }
    await this.ui.escape(id);
    return out;
  }
  /** Compare the walked values of `cases` with their expected series; accumulate per check id. */
  judge(cases, walked, bars, scaleOf) {
    for (const k of cases) {
      const r = this.results.get(k.check) || { compared: 0, nonNull: 0, nonZero: 0, mismatches: [], instances: [] }; this.results.set(k.check, r);
      let exp; try { exp = k.expect(bars); } catch (e) { r.mismatches.push({ instance: k.desc, error: String(e.message || e) }); continue; }
      const outs = Object.keys(exp).filter(o => !o.startsWith('_') && (!k.only || k.only.includes(o)));
      r.instances.push(k.desc); if (k.rel) (r.rel ||= []).includes(k.rel) || r.rel.push(k.rel); let missing = 0;
      for (const [j, labels] of walked) {
        if (j < (k.from?.(exp) ?? 0)) continue;
        const vals = labels.get(k.name); if (!vals) { missing++; continue; }
        for (const o of outs) {
          if (!vals.has(o)) { r.mismatches.push({ instance: k.desc, bar: bars[j].start, output: o, problem: 'output not shown' }); continue; }
          const want0 = exp[o][j]; if (want0 === SKIPV) { r.notCompared = (r.notCompared || 0) + 1; continue; }
          const want = want0 == null ? null : this.bump(k.check, want0 * scaleOf(k, o)), got = vals.get(o);
          r.compared++; if (want != null) r.nonNull++; if (want) r.nonZero++; if (!within(got, want, k.rel)) r.mismatches.push({ instance: k.desc, bar: new Date(bars[j].start / 1000).toISOString(), output: o, shown: got, expected: want });
        }
      }
      if (missing) r.mismatches.push({ instance: k.desc, problem: 'instance missing from hover details on ' + missing + ' bars' });
      const from = k.from?.(exp) ?? 0; if (![...walked.keys()].some(j => j >= from)) r.skip = (r.skip ? r.skip + '; ' : '') + k.desc + ': not compared (its pass rule compares from bar ' + (Number.isFinite(from) ? from : 'n/a') + ' of ' + bars.length + ')';
    }
  }
  /** A check (or part of one) that cannot run here: SKIP unless another part compares values. */
  skip(check, why) { const r = this.results.get(check) || { compared: 0, nonNull: 0, nonZero: 0, mismatches: [], instances: [] }; r.skip = r.skip ? r.skip + '; ' + why : why; this.results.set(check, r); }
  /** Notes for the checks of this group (merged); the results are reported once, after every group (finish). */
  flush(notes = {}) { for (const [k, v] of Object.entries(notes)) this.notes[k] = { ...(this.notes[k] || {}), ...v }; }
  finish(failed = {}) {
    for (const [check, error] of Object.entries(failed)) if (!this.results.has(check)) this.results.set(check, { compared: 0, nonNull: 0, nonZero: 0, mismatches: [{ error }], instances: [] });
    for (const [check, r] of this.results) {
      const status = r.mismatches.length ? 'FAIL' : r.compared ? 'PASS' : 'SKIP', notes = { ...(this.notes[check] || {}) };
      if (r.skip) notes.skip = r.skip; if (r.notCompared) notes.notCompared = r.notCompared + ' values (fewer than 200 samples after a restart)';
      this.out(check, status, { instances: r.instances, valuesCompared: r.compared, expectedNonNull: r.nonNull, expectedNonZero: r.nonZero, mismatchCount: r.mismatches.length, mismatches: r.mismatches.slice(0, 12), tolerance: (r.rel ? r.rel.join(', ') + ' × ' : '1e-7 × ') + 'max(1, |expected|) (DEFINITIONS#b2-study-acceptance)', ...notes });
    }
    this.results.clear();
  }
}

/** Session key (CME 17:00 CT open) and the B2 calendar groups (week: trading date's Monday; month), with the first-period rule. */
function groups(bars) {
  const td = s => { const p = zoneParts(s + 12 * 3600e6); return { y: p.y, m: p.m, d: p.d }; };
  const keyOf = us => sessionStartUs(us);
  const groupKey = period => {
    if (period === 'session' || period === 'day') return keyOf;
    const k = us => { const { y, m, d } = td(keyOf(us)); return period === 'month' ? y * 12 + m - 1 : Math.floor((Date.UTC(y, m - 1, d) / 864e5 - 4) / 7); };
    const first = bars[0] ? td(keyOf(bars[0].start)) : null, dow = first ? new Date(Date.UTC(first.y, first.m - 1, first.d)).getUTCDay() : 1;
    const complete = period === 'week' ? dow === 1 : first ? (first.d === 1 ? dow >= 1 && dow <= 5 : first.d <= 3 && dow === 1) : true;
    const f = us => k(us); f.firstComplete = complete; return f;
  };
  return { keyOf, groupKey };
}

/** The B2 convergence rule: values compared from bar 100 of the series on for the recursive smoothings whose start-up the docs leave open. */
/** Compared from bar n of the series on. */
const fromBar = n => () => n;
function conventionalExpect(S, k, bars, G) {
  const ctx = { tickSize: S.tick, keyOf: G.keyOf, groupKey: G.groupKey, customBase: (B, time) => customBase(B, time, G.keyOf) };
  const p = { ...k.p }; if (p.time === 'CUSTOM') p.time = S.customTime;
  k.expect = B => conventional(k.id, B, p, ctx); k.desc = k.type + ' ' + JSON.stringify(k.p);
  // Start-up left open by docs/STUDIES.md (B2 rule): Parabolic SAR from its second reversal, Zig Zag from its second pivot.
  if (k.id === 'psar') k.from = e => e._flips[1] ?? Infinity;
  if (k.id === 'zigzag') k.from = e => e._pivots[1]?.at ?? Infinity;
  // Chained EMAs (DEMA, TEMA, T3): docs/STUDIES.md compares them "after convergence (tested from bar 150 at 1e-6)".
  if (['dema', 'tema'].includes(k.p.type) || k.id === 't3') { k.from = fromBar(150); k.rel = 1e-6; }
  return k;
}
/** PML custom base: per trading date the open of the first traded bar starting at or after HH:MM exchange time (kept to the next one). */
function customBase(bars, time, keyOf) {
  const [h, mi] = time.split(':').map(Number); let base = null, takenFor = null;
  return bars.map(b => { const at = onTradingDate(keyOf(b.start), h, mi); if (takenFor !== at && b.start >= at && b.trades) { base = b.open; takenFor = at; } return base; });
}
const scaleConv = S => (k, o) => priceShaped(k.id, o, k.p.src || (k.id.startsWith('icycle') ? 'hl2' : 'close')) ? S.tick : 1;

async function conventionalGroup(S) {
  const raw = timeBars(S.rows, 60, { tickSize: S.tick }), bars = tickBars(raw, S.tick, S.rows), G = groups(bars);
  if (bars.length < 60) { for (const id of new Set(conventionalCases().map(c => c.check))) S.skip(id, 'fewer than 60 one-minute tape bars before the target'); return; }
  // The custom PML time: 30 minutes after the RTH open when the target is later, else the first bar's minute + 15.
  const rth = onTradingDate(sessionStartUs(S.atUs), 8, 30), cut = S.atUs > rth + 40 * 60e6 ? rth + 30 * 60e6 : bars[Math.min(15, bars.length - 1)].start, cp = zoneParts(cut);
  S.customTime = String(cp.h).padStart(2, '0') + ':' + String(cp.mi).padStart(2, '0');
  const cases = conventionalCases().map(k => conventionalExpect(S, k, bars, G));
  const id = await S.chart(S.pid, 60, bars.length);
  await S.addCases(id, cases, f => f.map(([l, v]) => [l, v === 'CUSTOM' ? S.customTime : v]));
  const walked = await S.walk(id, bars, S.W);
  S.judge(cases, walked, bars, scaleConv(S));
  S.flush({ 'ST-PML': { customTime: S.customTime } });
  await S.closeAll();
}

/** The newest earlier UTC day in the store (≤ 7 days back) whose recording of the primary starts before the target's session (17:00 CT open), or null. */
async function earlierDay(S) {
  const day = Math.floor(S.atUs / 86400e6), s0 = sessionStartUs(S.atUs);
  for (let d = day; d >= day - 7; d--) {
    const name = new Date(d * 86400e3).toISOString().slice(0, 10);
    let files; try { files = await readdir(join(S.store, name, S.source, folderOf(S.primary))); } catch { continue; }
    const hours = segmentOrder(files).map(x => Date.parse(name + 'T' + String(x.hour).padStart(2, '0') + ':00:00Z') * 1000);
    if (hours.length && Math.min(...hours) < s0 - 3600e6) return name;
  }
  return null;
}

/** Studies needing the previous session: the suite's own replay of the primary from an earlier recorded day to the target. */
async function sessionGroup(S) {
  const checks = [...new Set(sessionCases().map(c => c.check))];
  const prev = await earlierDay(S);
  if (!prev) { for (const c of checks) S.skip(c, 'two-session part: the store holds no earlier day of ' + S.primary + ' (≤ 7 days back)'); return; }
  const fromUs = Date.parse(prev + 'T00:00:00Z') * 1000, dayEnd = Math.floor(S.atUs / 86400e6) * 86400e6 + 86400e6 - 1;
  const { records } = await readRecords(S.store, { source: S.source, key: S.primary, fromUs, toUs: S.atUs, types: TYPES });
  const rows = tapeFrom(records, S.atUs, { source: S.source }).rows;
  const raw = timeBars(rows, 60, { tickSize: S.tick }), bars = tickBars(raw, S.tick, rows), G = groups(bars);
  let opened;
  try { opened = await request(S.page, 'replay-open', { source: S.source, keys: [S.primary], fromUs, toUs: dayEnd, speed: 1 }); }
  catch (e) { for (const c of checks) S.skip(c, 'two-session part: the desk did not open the earlier-session replay (' + String(e.message || e).slice(0, 200) + ')'); return; }
  S.changes.openedReplay(opened.group);
  try {
    await request(S.page, 'replay', { id: opened.ids[0], action: 'seek', value: S.atUs });
    const cases = sessionCases().map(k => sessionExpect(S, k, bars, rows, G));
    const id = await S.chart(opened.ids[0], 60, bars.length, {}, 600_000); // a cold seek over more than one day
    await S.addCases(id, cases);
    // The newest max(W, 60) bars: the prior-session values hold through the session, the developing ones change per bar.
    const walked = await S.walk(id, bars, Math.max(S.W, 60));
    S.judge(cases, walked, bars, (k, o) => k.scale?.(o) ?? S.tick);
    S.flush(Object.fromEntries(checks.map(c => [c, { replay: { from: prev, to: new Date(S.atUs / 1000).toISOString() } }])));
    await S.closeAll();
  } finally {
    await request(S.page, 'replay', { id: opened.ids[0], action: 'close' }).catch(() => {});
  }
}
function sessionExpect(S, k, bars, rows, G) {
  k.desc = k.type + ' ' + JSON.stringify(k.p);
  const ctx = { tickSize: S.tick, keyOf: G.keyOf, groupKey: G.groupKey };
  const unitless = new Set(['fill', 'fillPct', 'filled', 'histFill']);
  k.scale = o => unitless.has(o) ? 1 : S.tick;
  if (k.id === 'pivots' || k.id === 'adr' || k.id === 'pml') { k.expect = B => conventional(k.id, B, k.p, ctx); return k; }
  if (k.id === 'gaps') { k.expect = B => k.p.basis === 'rth' ? rthGaps(B, G.keyOf, k.p.minTicks ?? 0) : sessionGapLib(B, G.keyOf, k.p.minTicks ?? 0); return k; }
  if (k.id === 'tdagap') { k.expect = B => auctionGap(B, G.keyOf, k.p); return k; }
  if (k.id === 'tdimportant') { k.expect = B => importantLevels(B, G.keyOf, k.p); return k; }
  if (k.id === 'tdprofvals') { k.expect = B => profileValues(B, G.keyOf, 'prior'); k.scale = o => S.tick; return k; }
  throw Error('session case ' + k.id);
}
/** Gap Detector, RTH basis: the first bar starting in each trading date's regular hours against the previous date's last regular-hours close. */
export function rthGaps(bars, keyOf, minTicks) {
  const n = bars.length, o = { gap: Array(n).fill(null), priorClose: Array(n).fill(null), open: Array(n).fill(null), fill: Array(n).fill(null) }; let cur = null, last = null;
  bars.forEach((b, i) => {
    const s = keyOf(b.start), a = onTradingDate(s, 8, 30), z = onTradingDate(s, 15, 0), inside = b.start >= a && b.start < z && b.trades;
    if (inside && (!cur || cur.key !== a)) { if (cur) last = cur.close; cur = { key: a, open: b.open, prior: last, close: b.close, filled: false }; }
    if (inside) cur.close = b.close;
    if (!cur || cur.prior == null) return;
    const up = cur.open > cur.prior, size = Math.abs(cur.open - cur.prior);
    if (!cur.filled && b.trades && size > 0 && keyOf(b.start) === keyOf(cur.key) && (up ? b.low <= cur.prior : b.high >= cur.prior)) cur.filled = true;
    o.gap[i] = cur.open - cur.prior; o.priorClose[i] = cur.prior; o.open[i] = cur.open; o.fill[i] = size === 0 || size < minTicks || cur.filled ? 1 : 0;
  });
  return o;
}
/**
 * Auction Gap Tracker (DEFINITIONS#auction-gap-tracker; B2 reading): on the bars of the basis window (RTH: the trading date's
 * regular hours; ETH: the session) gap = open − previous close, previous close and open are shown once a previous close exists;
 * a gap is tracked when |gap| ≥ minTicks: fill % = retrace by the lowest low (up) / highest high (down) since the open, capped
 * 0–100 (100 once filled), filled when price trades at the previous close; history % = the share of the last `history`
 * earlier tracked gaps of the same direction and at least this size that filled (null without one).
 */
export function auctionGap(bars, keyOf, p) {
  const n = bars.length, keys = ['gap', 'prevClose', 'open', 'fillPct', 'filled', 'histFill'], o = Object.fromEntries(keys.map(k => [k, Array(n).fill(null)])), min = p.minTicks ?? 4, rth = (p.basis ?? 'rth') === 'rth', done = [];
  let cur = null, last = null;
  bars.forEach((b, i) => {
    if (!b.trades) return;
    const s = keyOf(b.start), a = rth ? onTradingDate(s, 8, 30) : s, z = rth ? onTradingDate(s, 15, 0) : Infinity;
    if (b.start < a || b.start >= z) return;
    if (!cur || cur.key !== a) {
      if (cur) { last = cur.close; if (cur.tracked) done.push({ g: cur.g, filled: cur.filled }); }
      const g = last == null ? null : b.open - last, tracked = g != null && g !== 0 && Math.abs(g) >= min;
      const same = tracked ? done.slice(-(p.history ?? 60)).filter(x => Math.sign(x.g) === Math.sign(g) && Math.abs(x.g) >= Math.abs(g)) : [];
      cur = { key: a, open: b.open, prior: last, g, tracked, ext: b.open, filled: false, hist: same.length ? same.filter(x => x.filled).length / same.length * 100 : null };
    }
    cur.close = b.close;
    if (cur.g == null) return;
    o.gap[i] = cur.g; o.prevClose[i] = cur.prior; o.open[i] = cur.open;
    if (!cur.tracked) return;
    const up = cur.g > 0;
    if (!cur.filled) { cur.ext = up ? Math.min(cur.ext, b.low) : Math.max(cur.ext, b.high); if (up ? b.low <= cur.prior : b.high >= cur.prior) cur.filled = true; }
    o.fillPct[i] = cur.filled ? 100 : Math.max(0, Math.min(100, (up ? cur.open - cur.ext : cur.ext - cur.open) / Math.abs(cur.g) * 100)); o.filled[i] = cur.filled ? 1 : 0; o.histFill[i] = cur.hist;
  });
  return o;
}
/** Important Levels (DEFINITIONS#important-levels): prior session H / L / C and POC / VAH / VAL (R1–R3), open, current high / low, overnight high / low before the RTH open; until touched (R5). */
export function importantLevels(bars, keyOf, p) {
  const n = bars.length, keys = ['pdh', 'pdl', 'pdc', 'ppoc', 'pvah', 'pval', 'open', 'high', 'low', 'onh', 'onl'], o = Object.fromEntries(keys.map(k => [k, Array(n).fill(null)]));
  let key, cur = null, prior = null, touched = {};
  bars.forEach((b, i) => {
    const s = keyOf(b.start);
    if (s !== key) { if (cur && cur.close != null) { const pl = profileLevels(barsProfile(cur.bars), 70, 'low'); prior = { pdh: cur.high, pdl: cur.low, pdc: cur.close, ppoc: pl.poc, pvah: pl.vah, pval: pl.val }; } key = s; cur = { bars: [], high: null, low: null, open: null, close: null, onh: null, onl: null }; touched = {}; }
    if (b.trades) { cur.bars.push(b); cur.open ??= b.open; cur.high = cur.high == null ? b.high : Math.max(cur.high, b.high); cur.low = cur.low == null ? b.low : Math.min(cur.low, b.low); cur.close = b.close;
      if (b.start < onTradingDate(s, 8, 30)) { cur.onh = cur.onh == null ? b.high : Math.max(cur.onh, b.high); cur.onl = cur.onl == null ? b.low : Math.min(cur.onl, b.low); } }
    const set = (k, v) => { if (v == null) return; if (p.untilTouched && touched[k] != null && touched[k] < i) return; o[k][i] = v; if (p.untilTouched && touched[k] == null && b.trades && b.low <= v && v <= b.high) touched[k] = i; };
    if (prior) for (const k of ['pdh', 'pdl', 'pdc', 'ppoc', 'pvah', 'pval']) set(k, prior[k]);
    o.open[i] = cur.open;
    if (p.hl) { o.high[i] = cur.high; o.low[i] = cur.low; }
    if (p.on) { set('onh', cur.onh); set('onl', cur.onl); }
  });
  if (!p.hl) { delete o.high; delete o.low; } if (!p.on) { delete o.onh; delete o.onl; }
  return o;
}
/** E05 Profile Values (DEFINITIONS#profile-values): the R1 profile of the current (developing) or prior completed session; POC (R3 low), VA (R2), HVN / LVN (R4), high / low / mid. */
export function profileValues(bars, keyOf, which = 'current', p = {}) {
  const n = bars.length, keys = ['poc', 'vah', 'val', 'hvn', 'lvn', 'high', 'low', 'mid'], o = Object.fromEntries(keys.map(k => [k, Array(n).fill(null)]));
  let key, cur = [], prior = null;
  const levels = bs => { const rows = barsProfile(bs), l = profileLevels(rows, p.va ?? 70, p.tie ?? 'low'), nd = nodes(rows, l.poc, { s: p.smooth ?? 0, minPct: p.minPct ?? 10 }); return { poc: l.poc, vah: l.vah, val: l.val, hvn: nd.hvn, lvn: nd.lvn, high: l.high, low: l.low, mid: l.high == null ? null : (l.high + l.low) / 2 }; };
  bars.forEach((b, i) => {
    const s = keyOf(b.start); if (s !== key) { if (cur.length) prior = levels(cur); key = s; cur = []; }
    if (b.trades) cur.push(b);
    const v = which === 'prior' ? prior : levels(cur); if (v) for (const k of keys) o[k][i] = v[k];
  });
  return o;
}

// ---- context, register and tape studies on one chart -----------------------------------------------------------------------------
/** Cases of the context / register / tape group. Each: check, study type, dialog fields, expected outputs (B: tick bars), scale per output. */
export function contextCases(S, bars, rows, G) {
  const T = S.tick, P = () => T, one = () => 1, keyOf = G.keyOf, out = [];
  const c = (check, type, fields, expect, scale = one, extra = {}) => out.push({ check, type, fields, expect, scale, desc: type + (fields.length ? ' ' + JSON.stringify(fields.map(f => f[1])) : ''), ...extra });
  const lv = keys => o => keys.includes(o) ? T : 1;
  // Swing Point, FVG, Gap Detector, Divergence, Volume Swing, Session Imbalance, Shift Candle, Absolute Levels, Confluence
  c('ST-SWING', 'lib:swing', [], B => { const r = swings(B, 3, 3); return { high: r.high, low: r.low, provHigh: r.provHigh, provLow: r.provLow }; }, P);
  c('ST-SWING', 'lib:swing', [['Bars to the left', 2], ['Bars to the right', 4]], B => { const r = swings(B, 2, 4); return { high: r.high, low: r.low, provHigh: r.provHigh, provLow: r.provLow }; }, P);
  c('ST-SWING', 'lib:tdswing', [], B => { const r = swings(B, 2, 2); return { high: r.high, low: r.low, provHigh: r.provHigh, provLow: r.provLow }; }, P);
  c('ST-FVG', 'lib:fvg', [], B => fvgLib(B, 0, 500), lv(['bullTop', 'bullBottom', 'bearTop', 'bearBottom']));
  c('ST-FVG', 'lib:fvg', [['Minimum size (ticks)', 2], ['Maximum age (bars)', 20]], B => fvgLib(B, 2, 20), lv(['bullTop', 'bullBottom', 'bearTop', 'bearBottom']));
  c('ST-FVG', 'lib:tdfvg', [], B => fvgTd(B, 1), lv(['bullTop', 'bullBottom', 'bearTop', 'bearBottom']));
  c('ST-GAPS', 'lib:tdgap', [], B => barGaps(B, 1), lv(['upTop', 'upBottom', 'dnTop', 'dnBottom']));
  c('ST-DIVERGENCE', 'lib:divergence', [], B => divergenceLib(B, {}));
  c('ST-DIVERGENCE', 'lib:divergence', [['Oscillator', 'macd'], ['Hidden divergences too (1 = on, 0 = off)', 0]], B => divergenceLib(B, { osc: 'macd', hidden: 0 }));
  c('ST-DIVERGENCE', 'lib:tddiv', [], B => divergenceTd(B, sessionCvd(B, keyOf), 20));
  c('ST-DIVERGENCE', 'lib:tddiv', [['reversal', 6], ['indicator', 'rsi'], ['hidden', 1]], B => divergenceTd(B, conventional('rsi', B, {}).rsi, 6, { hidden: 1 }));
  c('ST-VOLSWING', 'lib:volswing', [], B => { const r = volumeSwingLib(B, x => x * 0.1 / 100); return { leg: r.leg, lastLeg: r.lastLeg }; });
  c('ST-VOLSWING', 'lib:volswing', [['Reversal measured in', 'ticks'], ['Reversal (ticks)', 6]], B => { const r = volumeSwingLib(B, 6); return { leg: r.leg, lastLeg: r.lastLeg }; });
  for (const rev of [20, 6]) c('ST-VOLSWING', 'lib:tdvolswing', rev === 20 ? [] : [['reversal', rev]], B => { const r = volumeSwingTd(B, rev); delete r.pivots; return r; }, o => o === 'lastTicks' ? T : 1);
  c('ST-SESSIMB', 'lib:tdsessimb', [], B => sessionImbalance(B, keyOf, {}));
  c('ST-SESSIMB', 'lib:tdsessimb', [['minVolume', 5], ['zero', 'minimum']], B => sessionImbalance(B, keyOf, { minVolume: 5, zero: 'minimum' }));
  c('ST-SHIFT', 'lib:tdshift', [], B => shiftCandle(B, {}));
  c('ST-SHIFT', 'lib:tdshift', [['beyond', 0], ['run', 2], ['mult', 1]], B => shiftCandle(B, { beyond: 0, run: 2, mult: 1 }));
  c('ST-ABSOLUTE', 'lib:tdabsolute', [], B => abs(absoluteLevels(B, 100)), P);
  const g8 = 8 * T; c('ST-ABSOLUTE', 'lib:tdabsolute', [['Grid step (price units; 0 = auto, 100 ticks)', g8]], B => abs(absoluteLevels(B, 8)), P);
  c('ST-CONFLUENCE', 'lib:tdconfluence', [], B => confluenceTd(B, keyOf, {}), o => o === 'price' ? T : 1);
  c('ST-CONFLUENCE', 'lib:tdconfluence', [['tolerance', 12], ['minTypes', 2]], B => confluenceTd(B, keyOf, { tolerance: 12, minTypes: 2 }), o => o === 'price' ? T : 1);
  // register studies
  for (const [f, by, tie] of [[[], 'volume', 'low'], [[['Tie rule', 'high']], 'volume', 'high'], [[['Tie rule', 'close']], 'volume', 'close'], [[['POC by', 'bid']], 'bid', 'low'], [[['POC by', 'ask']], 'ask', 'low'], [[['POC by', 'delta']], 'delta', 'low']])
    c('ST-BARPOC', 'lib:tdbarpoc', f, B => ({ poc: barPoc(B, by, tie) }), P);
  for (const [va, on] of [[70, true], [80, true], [70, false]]) c('ST-DPOC', 'dpoc', [...(on ? [['Also the developing value-area high / low', true]] : []), ...(va !== 70 ? [['Value area (% of volume)', va]] : [])], B => devPoc(B, keyOf, va, on));
  c('ST-DELTAPCT', 'lib:tddeltapct', [], B => ({ pct: deltaPct(B) }));
  c('ST-CVD', 'lib:tdcvd', [], B => ({ hist: cvdOf(B, keyOf, 'cvd'), line: nulls(B), high: nulls(B), low: nulls(B) }));
  c('ST-CVD', 'lib:tdcvd', [['Values', 'delta']], B => ({ hist: cvdOf(B, keyOf, 'delta') }));
  c('ST-CVD', 'lib:tdcvd', [['Drawn as', 'line'], ['Reset (cumulative)', 'none']], B => ({ line: cvdOf(B, () => 0, 'cvd') }));
  c('ST-CVD', 'lib:tdcvd', [['Drawn as', 'band'], ['Reset (cumulative)', 'session']], B => cvdBand(B, keyOf));
  c('ST-RATIO', 'lib:tdratio', [], B => ratioHighlight(B, 1));
  c('ST-RATIO', 'lib:tdratio', [['Minimum denominator row volume (contracts)', 20]], B => ratioHighlight(B, 20));
  c('ST-IMBTRACK', 'lib:tdimbtrack', [], B => imbalanceTracker(B, {}));
  c('ST-IMBTRACK', 'lib:tdimbtrack', [['Side', 'buy'], ['Opposite side zero', 'skip']], B => imbalanceTracker(B, { side: 'buy', zero: 'skip' }));
  c('ST-IMBTRACK', 'lib:tdimbtrack', [['Comparison', 'horizontal'], ['Imbalance ratio (×)', 2]], B => imbalanceTracker(B, { comparison: 'horizontal', ratio: 2 }));
  c('ST-IMBREJ', 'lib:tdimbrej', [], B => imbalanceRejector(B, {}));
  c('ST-UNFINISHED', 'lib:tdunfinished', [], B => unfinished(B, 1));
  c('ST-UNFINISHED', 'lib:tdunfinished', [['Each side at the extreme ≥ (contracts)', 3]], B => unfinished(B, 3));
  for (const st of ['volume', 'delta', 'deltaPct', 'buySell', 'volRate', 'tradeRate', 'avgTrade'])
    c('ST-MSTATS', 'lib:tdmstats', [['Statistic', st], ...(st === 'volume' ? [['Also data-quality outputs (1 = on, 0 = off)', 1]] : [])], B => { const m = marketStats(B, keyOf); return st === 'volume' ? { value: m.map(x => x.volume), unknownPct: m.map(x => x.unknownPct), noRows: m.map(() => 0) } : { value: m.map(x => x[st]) }; });
  const medVol = median(bars.map(b => b.volume)) ?? 0;
  c('ST-CANDLESTATS', 'lib:tdcandlestats', [], B => ({ shown: B.map(() => 1) }));
  c('ST-CANDLESTATS', 'lib:tdcandlestats', [['Only bars with volume ≥ (contracts)', Math.round(medVol)], ['Every Nth bar', 3]], B => ({ shown: B.map((b, i) => b.volume >= Math.round(medVol) && i % 3 === 0 ? 1 : 0) }));
  for (const m of [60, 15]) c('ST-OVERLAY', 'lib:tdoverlay', m === 60 ? [] : [['Higher period (minutes from the session open)', m]], B => cols(overlayChart(B, keyOf, m)), P);
  const nb = bars[Math.max(0, bars.length - 12)], np = zoneParts(nb.start), d0 = zoneParts(bars[0].start - 2 * 86400e6), pad = x => String(x).padStart(2, '0');
  const note = (p, price, text) => p.y + '-' + pad(p.m) + '-' + pad(p.d) + ' ' + pad(p.h) + ':' + pad(p.mi) + ' | ' + price + ' | ' + text;
  const notes = note(np, nb.close * T, 'ACC note') + '; ' + note(d0, nb.close * T, 'ACC before');
  c('ST-NOTES', 'lib:tdnotes', [['Notes ("YYYY-MM-DD HH:MM | price | text; …", exchange time)', notes]], B => ({ count: B.map(b => b.start >= nb.start ? 1 : 0), outside: B.map(() => 1) }));
  c('ST-TEXT', 'lib:tdtext', [['Text', 'ACC text']], B => ({ shown: B.map(() => 1) }), one, { newestOnly: true });
  c('ST-E05', 'lib:tdprofvals', ['HVN', 'LVN', 'Profile high', 'Profile low', 'Profile midpoint'].map(k => [k + ' (1 = on, 0 = off)', 1]), B => profileValues(B, keyOf, 'current'), P);
  c('ST-E05', 'lib:tdprofvals', [['POC tie rule', 'high'], ['Value area (% of volume)', 60], ['HVN (1 = on, 0 = off)', 1], ['LVN (1 = on, 0 = off)', 1]], B => { const v = profileValues(B, keyOf, 'current', { tie: 'high', va: 60 }); return { poc: v.poc, vah: v.vah, val: v.val, hvn: v.hvn, lvn: v.lvn }; }, P);
  // tape studies (per bar from the prints)
  const first = rows[0]?.t ?? Infinity, ofBar = (b, i, B) => rows.filter(r => r.t >= b.start && (i + 1 < B.length ? r.t < B[i + 1].start : true));
  for (const W of [60, 3]) c(W === 60 ? 'ST-SPEED' : 'ST-SPEEDI', W === 60 ? 'tapespeed' : 'tapespeedi', [], B => { const pr = [], vo = []; for (const b of B) { if (b.lastT == null || first > b.lastT - W * 1e6) { pr.push(null); vo.push(null); continue; } const sp = speedAt(rows, b.lastT, W); pr.push(sp.prints); vo.push(sp.volume); } return { prints: pr, volume: vo }; });
  // Aggressive orders (DEFINITIONS R1): by aggressor order id where the browser keeps it (its newest 50,000 live prints), else
  // the same source time and side; each order counts in the bar of its first print. S.ordersOf: aggressiveOrders over the rows
  // with ids (contextGroup); without it (a direct call) the time-and-side rule alone.
  const orderStarts = S.orderStarts || null, ordersIn = (b, i, B) => { if (!orderStarts) return orderCount(ofBar(b, i, B)); const end = i + 1 < B.length ? B[i + 1].start : Infinity; let n = 0; for (const t of orderStarts) if (t >= b.start && t < end) n++; return n; };
  for (const u of ['prints', 'contracts', 'orders']) c('ST-SPEED', 'lib:tdspeed', u === 'prints' ? [] : [['Unit (prints, contracts, aggressive orders)', u]], B => ({ speed: B.map((b, i) => { const r = u === 'orders' ? null : ofBar(b, i, B); return (u === 'prints' ? r.length : u === 'contracts' ? r.reduce((a, x) => a + x.size, 0) : ordersIn(b, i, B)) / 60; }) }));
  // C7 restarts (heat columns: gaps > 5 s, book images, 5 s without a book update; session starts): S.paceGaps from contextGroup.
  const pace = paceSeries(rows, { gaps: S.paceGaps || [] }), sprint = sprintSeries(rows, { gaps: S.paceGaps || [] });
  c('ST-E08', 'lib:tdpace', [], B => ({ I: lastInBar(B, pace, x => x.I), P: lastInBar(B, pace, x => x.P), r: lastInBar(B, pace, x => x.r), b: lastInBar(B, pace, x => x.b) }));
  c('ST-SPRINT', 'lib:tdsprint', [], B => ({ V: lastInBar(B, sprint, x => x.V), D: lastInBar(B, sprint, x => x.D), medV: lastInBar(B, sprint, x => x.medV), medD: lastInBar(B, sprint, x => x.medD) }));
  return out;
}
const nulls = B => B.map(() => null);
const cols = arr => Object.fromEntries(Object.keys(arr[0] || {}).map(k => [k, arr.map(x => x[k])]));
const abs = arr => cols(arr);
function speedAt(rows, t, W) { let n = 0, v = 0; for (let k = rows.length - 1; k >= 0; k--) { const r = rows[k]; if (r.t > t) continue; if (r.t <= t - W * 1e6) break; n++; v += r.size; } return { prints: n / W, volume: v / W }; }
/** Dynamic POC: developing POC (and VA) of the session's price rows through each bar (STUDIES#dynamic-poc; pairs rule, lower POC tie), ticks. */
export function devPoc(bars, keyOf, va, withVa) {
  const o = { POC: [], ...(withVa ? { VAH: [], VAL: [] } : {}) }; let key, rows;
  for (const b of bars) { const k = keyOf(b.start); if (k !== key) { key = k; rows = new Map(); } for (const [t, c] of b.cells || []) rows.set(t, (rows.get(t) || 0) + c[0] + c[1] + c[2]); const v = valueArea(rows, va); o.POC.push(v.poc); if (withVa) { o.VAH.push(v.vah); o.VAL.push(v.val); } }
  return o;
}
/** CVD band (DEFINITIONS#delta-cvd-variants): close = cumulative delta; high = open + max(0, intrabar max), low = open + min(0, intrabar min), open = previous close. */
export function cvdBand(bars, keyOf) {
  const line = cvdOf(bars, keyOf, 'cvd'), high = [], low = []; let key;
  bars.forEach((b, i) => { const k = keyOf(b.start), open = k !== key ? 0 : line[i - 1]; key = k; if (line[i] == null || open == null) { high.push(null); low.push(null); return; } high.push(open + Math.max(0, b.maxDelta ?? 0)); low.push(open + Math.min(0, b.minDelta ?? 0)); });
  return { line, high, low };
}

async function contextGroup(S) {
  const raw = timeBars(S.rows, 60, { tickSize: S.tick }), bars = tickBars(raw, S.tick, S.rows), G = groups(bars);
  // Speed of Tape "orders" and the TD Pace / Sprint restarts need more than the tape rows: the recorded aggressor ids and the page's heat columns.
  { const ids = []; await streamRecords(S.store, { source: S.source, key: S.primary, fromUs: S.fromUs, toUs: S.atUs, types: ['T', 'TC'] }, r => { if (r[0] <= S.atUs) ids.push(r); });
    const R = withAggressorIds(S.rows, aggressorIdsOf(ids), S.tick).rows; S.orderStarts = aggressiveOrders(R).filter(o => o.grouping).map(o => R[o.first].t).sort((a, b) => a - b); }
  S.paceGaps = await paceRestarts(S); S.notes['ST-E08'] = S.notes['ST-SPRINT'] = { restarts: S.paceGaps.map(([f, t]) => [new Date(f / 1000).toISOString(), new Date(t / 1000).toISOString()]).slice(-6) };
  const cases = contextCases(S, bars, S.rows, G);
  if (bars.length < 30) { for (const id of new Set(cases.map(c => c.check))) S.skip(id, 'fewer than 30 one-minute tape bars before the target'); return; }
  const id = await S.chart(S.pid, 60, bars.length);
  await S.addCases(id, cases);
  const walked = await S.walk(id, bars, S.W);
  for (const k of cases) if (k.newestOnly) k.from = () => bars.length - 1;
  S.judge(cases, walked, bars, (k, o) => k.scale(o));
  await S.ui.panel(id).screenshot({ path: join(S.dir, 'screens', 'studies-context.png') }).catch(() => {});
  S.flush();
  await S.closeAll();
}

// ---- own flow / book register rows: E04, E09, E18, and the book studies (E10, E20, F13.03, F13.04) -------------------------------
/** E04 swing legs: the developing leg (bars after the last confirmed Zig Zag swing's bar through the newest) as a profile: POC / VAH / VAL (ticks). */
export function developingLeg(bars, rev) {
  const z = zigzagOf(bars, rev), o = { POC: [], VAH: [], VAL: [] };
  bars.forEach((_, i) => { const piv = z.pivots.filter(p => p.at <= i).at(-1); const from = piv ? piv.index + 1 : 0; const rows = new Map(); for (let k = from; k <= i; k++) for (const [t, c] of bars[k].cells || []) rows.set(t, (rows.get(t) || 0) + c[0] + c[1] + c[2]); const v = valueArea(rows, 70); o.POC.push(v.poc); o.VAH.push(v.vah); o.VAL.push(v.val); });
  return o;
}
/**
 * Stop Spotter (DEFINITIONS#stop-spotter; B2 reading): each sweep (≥ 3 prices) is checked against the pools on its side —
 * session high / low and the previous session's from the prints before it, the RTH IB high / low once the IB has ended, the
 * last 2 / 2 Swing Point high / low confirmed on the chart's bars (known from the bar after the confirming bar). A pool counts
 * when it lies at or beyond the sweep's first price, within `near` ticks of it, and the sweep traded ≥ `beyond` ticks through it.
 * p95 = nearest rank of the session's earlier sweep sizes (≥ minSweeps of them, else null); qualified when size ≥ p95.
 * Per bar (the sweep's time): runs = Σ side × size of the qualified ones, p95 of the newest sweep with a pool in the bar.
 */
export function stopSpotterOf(rows, sweeps, bars, keyOf, { near = 2, beyond = 1, pct = 95, minSweeps = 20, ibMinutes = 60 } = {}) {
  const n = bars.length, runs = Array(n).fill(null), p95o = Array(n).fill(null), events = [], sw = swings(bars, 2, 2).confirmed.filter(m => m.at + 1 < n).map(m => ({ ...m, known: bars[m.at + 1].start })).sort((a, b) => a.known - b.known);
  const barAt = t => { let lo = 0, hi = n - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (bars[m].start <= t) { r = m; lo = m + 1; } else hi = m - 1; } return r; };
  const nr = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1))]; };
  let i = 0, ses, hi = null, lo = null, prev = null, sizes = [], sizesSes, si = 0, swH = null, swL = null;
  for (const x of [...sweeps].sort((a, b) => a.time - b.time)) {
    while (i < rows.length && rows[i].t < x.time) { const k = keyOf(rows[i].t); if (k !== ses) { if (ses !== undefined && hi != null) prev = { hi, lo }; ses = k; hi = lo = null; } const t = rows[i].tick; hi = hi == null ? t : Math.max(hi, t); lo = lo == null ? t : Math.min(lo, t); i++; }
    const k = keyOf(x.time); if (k !== ses) { if (ses !== undefined && hi != null) prev = { hi, lo }; ses = k; hi = lo = null; }
    if (sizesSes !== k) { sizes = []; sizesSes = k; }
    while (si < sw.length && sw[si].known <= x.time) { const m = sw[si++]; if (m.kind === 'high') swH = m.price; else swL = m.price; }
    const up = x.side > 0, from = x.from, to = x.to, pools = [];
    const add = t => { if (t == null) return; if (up ? t >= from && t - from <= near && to - t >= beyond : t <= from && from - t <= near && t - to >= beyond) pools.push(t); };
    const a = onTradingDate(k, 8, 30), e = a + ibMinutes * 60e6; let ib = null; if (x.time >= e) for (const r of rows) { if (r.t >= a && r.t < e) ib = ib ? { hi: Math.max(ib.hi, r.tick), lo: Math.min(ib.lo, r.tick) } : { hi: r.tick, lo: r.tick }; }
    if (up) { add(hi); add(prev?.hi); add(ib?.hi); add(swH); } else { add(lo); add(prev?.lo); add(ib?.lo); add(swL); }
    const p95 = sizes.length >= minSweeps ? nr(sizes, pct) : null; sizes.push(x.size);
    if (!pools.length) continue;
    const j = barAt(x.time); if (j < 0) continue;
    p95o[j] = p95; if (p95 != null && x.size >= p95) runs[j] = (runs[j] ?? 0) + x.side * x.size;
    events.push({ time: x.time, side: x.side, from, to, size: x.size, pools: [...new Set(pools)], p95, qualifies: p95 != null && x.size >= p95, bar: j });
  }
  return { runs, p95: p95o, _events: events }; // _events: every sweep with a pool, qualified or not (acceptance/looks; not compared)
}

/** Heat samples rebuilt at the columns the page holds (hook heatTimes): levels, updates and book images since the previous one. */
export async function heatSamples(S, key, timesMs) {
  const books = new Books(S.tick), out = []; let k = 0, imgs = 0, lastUpd = 0;
  const take = () => { const t = timesMs[k++]; out.push({ t, levels: levelsOf(books), e: books.updates - lastUpd, image: imgs > 0 }); lastUpd = books.updates; imgs = 0; };
  await streamWarmup(S.store, { source: S.source, key, fromUs: S.fromUs }, (r, p, o) => books.warm(r, p, o)); // the books at the range start (docs/LIVE_PROTOCOL.md#replay-book-warmup)
  await streamRecords(S.store, { source: S.source, key, fromUs: S.fromUs, toUs: S.atUs, types: ['QI', 'Q', 'GAP', 'BB', 'D', 'DE'] }, r => {
    while (k < timesMs.length && timesMs[k] * 1000 < r[0]) take();
    const ready = books.mboState === 'ready';
    if (r[1] === 'QI' || r[1] === 'GAP' || (r[1] === 'D' && r[3] === 'I' && ready)) imgs++;
    books.apply(r);
  });
  while (k < timesMs.length && timesMs[k] * 1000 <= S.atUs) take();
  return out;
}
/**
 * C7 restarts of TD Pace and Sprint (B2 P5): the page's 2 s heat columns (hook heatTimes 'coarse') — the hub marks a book image
 * (QI with levels or rp 0; DE, an MBO rebuild's end) in the next column — with each column's book lines and images rebuilt
 * from the recording, then heatGapIntervals. No heat columns (no book): session starts only.
 */
export async function paceRestarts(S) {
  const times = (await hook(S.page, 'heatTimes', [S.pid, 'coarse'])) || [], cols = []; let k = 0, n = 0, img = false;
  const take = () => { cols.push({ t: times[k++], e: n, image: img }); n = 0; img = false; };
  if (times.length) await streamRecords(S.store, { source: S.source, key: S.primary, fromUs: S.fromUs, toUs: S.atUs, types: ['QI', 'Q', 'D', 'DE', 'BB'] }, r => {
    while (k < times.length && times[k] * 1000 < r[0]) take();
    if (r[1] === 'DE' || (r[1] === 'QI' && (r[3] === 0 || (r[5] || []).length || (r[6] || []).length))) img = true; else n++;
  });
  while (k < times.length && times[k] * 1000 <= S.atUs) take();
  const first = S.rows[0]?.t, sessions = first == null ? [] : [...new Set([sessionStartUs(first), sessionStartUs(S.atUs)])].filter(s => s > first).map(s => [s, s]);
  return cols.length ? heatGapIntervals(cols, us => sessionStartUs(us)).concat(sessions.filter(([s]) => s < cols[0].t * 1000)).sort((a, b) => a[0] - b[0]) : sessions;
}
/**
 * The TD Pace baseline's last restart at the target (C7): the newest restart of paceRestarts (gaps, book images, stale book,
 * session starts) or, without one, the tape's first print — never the harness's own look-back start (acceptance/looks E08,
 * charts2 STUDY-PACE-EVENTS: a cut-off window made a false "restart" and a short baseline).
 */
export async function paceRestartAt(S) {
  const gaps = await paceRestarts(S), first = S.rows[0]?.t ?? S.atUs; let restart = first, why = 'the first print of the replay\'s tape';
  for (const [f, t] of gaps) if (t <= S.atUs && t >= restart) { restart = t; why = f === t ? (sessionStartUs(t) === t ? 'session start' : 'book image') : 'gap ' + new Date(f / 1000).toISOString().slice(11, 19) + '–' + new Date(t / 1000).toISOString().slice(11, 19) + ' UTC'; }
  return { restart, why, gaps };
}
/** C7 restarts over the samples: > 5 s between columns, a book image, a new session, the book stale (no update) for ≥ 5 s. */
export function restarts(samples) {
  const out = new Set(); let prev = null, staleFrom = null, fired = false, ses;
  samples.forEach((x, i) => {
    let gap = prev != null && x.t - prev > 5000; if (x.image && prev != null) gap = true;
    const s = sessionStartUs(x.t * 1000); if (ses !== undefined && s !== ses) gap = true; ses = s;
    if (gap) out.add(i);
    if (x.e === 0) { if (staleFrom == null) staleFrom = prev ?? x.t; if (!fired && x.t - staleFrom >= 5000) { fired = true; out.add(i); } } else { staleFrom = null; fired = false; }
    prev = x.t;
  });
  return out;
}

/** TD Liquidity Tracker per heat sample (DEFINITIONS#td-liquidity-regime): depth ±10 ticks of mid; d = depth ÷ median of the depths in [t − 30 min, t) since the restart (≥ 10 min of them). */
export function trackerOf(book, rs) {
  let from = null, hist = [];
  return book.map((x, i) => { if (rs.has(i)) { from = null; hist = []; } const depth = nearDepthOf(x.levels, 10); while (hist.length && hist[0][0] < x.t - 30 * 60e3) hist.shift(); const med = from != null && x.t - from >= 10 * 60e3 && hist.length ? median(hist.map(h => h[1])) : null; if (depth != null) { if (from == null) from = x.t; hist.push([x.t, depth]); } return { t: x.t, depth, d: depth != null && med ? depth / med : null }; });
}
/** The heat samples the page had applied by the tape clock (ms) and the last one at or before the newest whole second (TD Wall's evaluation). */
export function appliedAt(book, clockMs) {
  const applied = book.filter(x => x.t < clockMs), sec = applied.length ? Math.floor(applied.at(-1).t / 1000) * 1000 : null;
  return { applied, sec, atSec: sec == null ? null : applied.filter(x => x.t <= sec).at(-1) };
}
/** TD Reload auto threshold at the newest applied sample: max(20, 3 × median of the monitored sizes sampled once per whole second over (t − 5 min, t]); warming up (null) 60 s after a restart. */
export function reloadThresholdOf(applied) {
  let snaps = [], from = null, lastSec = null, thr = null; const rsA = restarts(applied);
  applied.forEach((x, i) => { if (rsA.has(i)) { snaps = []; from = null; lastSec = null; } const s0 = Math.floor(x.t / 1000) * 1000; if (s0 !== lastSec) { lastSec = s0; if (from == null) from = x.t; snaps.push([x.t, reloadSample(x.levels, 20)]); while (snaps.length && snaps[0][0] <= x.t - 300e3) snaps.shift(); } const all = snaps.flatMap(q => q[1]); thr = from == null || x.t - from < 60e3 || !all.length ? null : Math.max(20, 3 * median(all)); });
  return thr;
}

async function bookGroup(S) {
  const raw = timeBars(S.rows, 60, { tickSize: S.tick }), bars = tickBars(raw, S.tick, S.rows), G = groups(bars), rows = S.rows.map(r => ({ ...r, tick: toTick(r.price, S.tick) }));
  const store = await S.ui.store(S.pid);
  const cases = [];
  const c = (check, type, fields, expect, extra = {}) => cases.push({ check, type, fields, expect, desc: type + (fields.length ? ' ' + JSON.stringify(fields.map(f => f[1])) : ''), ...extra });
  // E04 swing legs (session volume profiles, Swing legs layout): the developing leg's POC / VAH / VAL at the newest bar.
  for (const rev of [20, 6]) c('ST-E04', 'vprofiles', [['Layout', 'swings'], ['Swing reversal (ticks; swing legs layout)', rev]], B => developingLeg(B, rev), { newestOnly: true, scale: () => 1 });
  // E18 Stop Spotter from the sweeps re-derived from the prints (the hub's sweeps equal them: FL-SIG-SWEEPS).
  const lines = []; await streamRecords(S.store, { source: S.source, key: S.primary, fromUs: S.fromUs, toUs: S.atUs, types: ['T', 'TC', 'HTO', 'HTE', 'HTF'] }, r => lines.push(r));
  const sweeps = signalsFrom(lines, { tickSize: S.tick, sessionStartOf: t => sessionStartUs(t), untilUs: S.atUs }).sweeps;
  c('ST-E18', 'lib:tdstops', [['Also mark sweeps below the percentile (1 = on)', 1]], B => stopSpotterOf(rows, sweeps, B, G.keyOf, {}), { scale: () => 1 });
  c('ST-E18', 'lib:tdstops', [['Also mark sweeps below the percentile (1 = on)', 1], ['Minimum sweeps for the percentile', 1], ['Pool within (ticks of the sweep start)', 4]], B => stopSpotterOf(rows, sweeps, B, G.keyOf, { minSweeps: 1, near: 4 }), { scale: () => 1 });
  // Book studies: samples at the page's own 250 ms heat columns, books rebuilt from the recording.
  const times = (await hook(S.page, 'heatTimes', [S.pid, 'fine'])) || [];
  const book = store?.bookState && times.length ? await heatSamples(S, S.primary, times) : [];
  const rs = restarts(book), clockMs = S.rows.at(-1).t / 1000, ofBar = (B, f) => { const out = Array(B.length).fill(null); let j = 0; for (let i = 0; i < B.length; i++) { const end = i + 1 < B.length ? B[i + 1].start : Infinity; while (j < book.length && book[j].t * 1000 < B[i].start) j++; let v = null; while (j < book.length && book[j].t * 1000 < end) { v = f(j); j++; } out[i] = v; } return out; };
  // TD Liquidity Scan: EMA n of B, A, B − A (seeded at each restart); ratio of the sample. Compared where ≥ 200 samples follow the last restart.
  const scanCase = (fields, o, n) => { let ema = null, since = 0; const ex = book.map((x, i) => { if (rs.has(i)) { ema = null; since = 0; } const v = scanOf(x.levels, o); if (!v) return null; const a = 2 / (n + 1); ema = ema ? { B: ema.B + a * (v.B - ema.B), A: ema.A + a * (v.A - ema.A), D: ema.D + a * (v.diff - ema.D) } : { B: v.B, A: v.A, D: v.diff }; since++; return { B: ema.B, A: ema.A, diff: ema.D, ratio: v.ratio, since }; });
    c('ST-SCAN', 'lib:tdscan', fields, B => { const sel = ofBar(B, j => ex[j]); return { B: sel.map(x => x && x.since >= 200 ? x.B : SKIPV), A: sel.map(x => x && x.since >= 200 ? x.A : SKIPV), diff: sel.map(x => x && x.since >= 200 ? x.diff : SKIPV), ratio: sel.map(x => x && x.since >= 200 ? x.ratio : SKIPV) }; }, { scale: () => 1, rel: 1e-6 }); };
  scanCase([], { D: 10, weighting: 'linear' }, 8); scanCase([['Depth D (ticks from each best)', 5], ['Weighting', 'exponential'], ['Exponential half-life (ticks)', 2], ['Smoothing (EMA samples of 250 ms)', 3]], { D: 5, weighting: 'exponential', half: 2 }, 3);
  scanCase([['Weighting', 'flat']], { D: 10, weighting: 'flat' }, 8);
  // TD Liquidity Tracker: depth ±10 ticks of mid; d = depth ÷ median of the depths in [t − 30 min, t) since the restart (≥ 10 min of them).
  { const ex = trackerOf(book, rs);
    c('ST-E20', 'lib:tdtracker', [], B => ({ depth: ofBar(B, j => ex[j].depth), d: ofBar(B, j => ex[j].d) }), { scale: () => 1, rel: 1e-9 }); }
  // TD Wall thresholds at the newest evaluated second (columns applied while the tape is past them).
  const { applied, atSec } = appliedAt(book, clockMs);
  c('ST-E10', 'lib:tdwall', [], B => ({ bidThr: B.map((_, i) => i === B.length - 1 && atSec ? wallThreshold(atSec.levels, 0) : null), askThr: B.map((_, i) => i === B.length - 1 && atSec ? wallThreshold(atSec.levels, 1) : null) }), { newestOnly: true, scale: () => 1 });
  c('ST-E10', 'lib:tdwall', [['Size factor k (× median of the best levels)', 3], ['Size floor', 20], ['Best levels in the median', 5]], B => ({ bidThr: B.map((_, i) => i === B.length - 1 && atSec ? wallThreshold(atSec.levels, 0, { k: 3, floor: 20, n: 5 }) : null), askThr: B.map((_, i) => i === B.length - 1 && atSec ? wallThreshold(atSec.levels, 1, { k: 3, floor: 20, n: 5 }) : null) }), { newestOnly: true, scale: () => 1 });
  // TD Reload auto threshold: max(20, 3 × median of the monitored sizes sampled once per whole second over (t − 5 min, t]); warming up 60 s after a restart.
  { const thr = reloadThresholdOf(applied);
    c('ST-RELOAD', 'lib:tdreload', [], B => ({ threshold: B.map((_, i) => i === B.length - 1 ? thr : null) }), { newestOnly: true, scale: () => 1, only: ['threshold'] }); }
  const notes = { 'ST-E18': { sweeps: sweeps.length }, 'ST-SCAN': { heatColumns: times.length, restarts: rs.size }, 'ST-E20': { heatColumns: times.length, restarts: rs.size } };
  if (!book.length) for (const k of cases) if (['ST-SCAN', 'ST-E20', 'ST-E10', 'ST-RELOAD'].includes(k.check)) k.skip = 'no market depth in the page (heat columns) for ' + S.primary;
  const id = await S.chart(S.pid, 60, bars.length);
  await S.addCases(id, cases.filter(k => !k.skip));
  const walked = await S.walk(id, bars, S.W);
  for (const k of cases) if (k.newestOnly) k.from = () => bars.length - 1;
  S.judge(cases.filter(k => !k.skip), walked, bars, (k, o) => k.scale(o));
  for (const k of cases.filter(k => k.skip)) S.skip(k.check, k.skip);
  S.flush(notes);
  await S.closeAll();
  // E09: TD Effort on NQ 40-tick range bars (the reference instrument / bar type; else the primary); with fewer than 20 such
  // bars before the target the same check also runs on 8-tick range bars, so the calculation is compared on enough bars.
  const nq = S.keys.find(k => /:NQ[A-Z]\d$/.test(k)) || S.primary, nrows = S.exp[nq].tape.rows, ntick = S.exp[nq].tickSize, done = [];
  for (const size of [40, 8]) {
    const rb = rangeBars(nrows, ntick, size); if (size !== 40 && done.some(d => d.bars >= 20)) break;
    if (rb.length < 3) { done.push({ range: size, bars: rb.length, note: 'fewer than 3 bars' }); continue; }
    const eff = tdEffort(rb, 1), avg = EMA(rb.map(b => b.volume / Math.max(1, Math.abs(b.close - b.open))), 20);
    const ec = [{ check: 'ST-E09', type: 'lib:tdeffort', fields: [], desc: 'lib:tdeffort on ' + nq + ' ' + size + 'R', expect: () => ({ effort: eff.map(x => x.effort), z: eff.map(x => x.z), dir: eff.map(x => x.dir), avg }) }];
    const id2 = await S.chart(S.idOf[nq], 0, rb.length, { spec: { kind: 'range', ticks: size } });
    await S.addCases(id2, ec);
    S.judge(ec, await S.walk(id2, rb, Math.min(S.W, rb.length)), rb, () => 1);
    done.push({ range: size, bars: rb.length }); await S.closeAll();
  }
  S.flush({ 'ST-E09': { instrument: nq, rangeBars: done } });
  if (!done.some(d => d.bars >= 3)) S.skip('ST-E09', 'fewer than 3 range bars of ' + nq);
}
const SKIPV = Symbol('not compared');
export const CHECK_GROUPS = { conventional: conventionalGroup, session: sessionGroup, context: contextGroup, book: bookGroup };
/** The checks each group reports (a group that stops reports its missing checks as FAIL with the error). */
export const GROUP_CHECKS = {
  conventional: [...new Set(conventionalCases().map(c => c.check))], session: [...new Set(sessionCases().map(c => c.check))],
  context: ['ST-SWING', 'ST-FVG', 'ST-GAPS', 'ST-DIVERGENCE', 'ST-VOLSWING', 'ST-SESSIMB', 'ST-SHIFT', 'ST-ABSOLUTE', 'ST-CONFLUENCE', 'ST-BARPOC', 'ST-DPOC', 'ST-DELTAPCT', 'ST-CVD', 'ST-RATIO', 'ST-IMBTRACK', 'ST-IMBREJ', 'ST-UNFINISHED', 'ST-MSTATS', 'ST-CANDLESTATS', 'ST-OVERLAY', 'ST-NOTES', 'ST-TEXT', 'ST-E05', 'ST-SPEED', 'ST-SPEEDI', 'ST-E08', 'ST-SPRINT'],
  book: ['ST-E04', 'ST-E18', 'ST-SCAN', 'ST-E20', 'ST-E10', 'ST-RELOAD', 'ST-E09'],
};

/** Run the study suite on run.mjs's open replay. */
export async function run(ctx) {
  const S = new Studies(ctx);
  const hostsBefore = await ctx.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()]);
  const only = ctx.a.studies ? String(ctx.a.studies).split(',') : null;
  console.log('[studies] suite on ' + ctx.primary + ' at ' + new Date(ctx.atUs / 1000).toISOString());
  const failed = {};
  for (const [name, fn] of Object.entries(CHECK_GROUPS)) {
    if (only && !only.includes(name)) continue;
    try { await fn(S); }
    catch (e) { const msg = String(e.stack || e).slice(0, 800); for (const c of GROUP_CHECKS[name]) failed[c] = name + ' group: ' + msg; console.error('[studies] ' + name + ': ' + msg); try { await S.closeAll(); } catch { /* next group */ } }
  }
  S.finish(failed);
  const hosts = await ctx.page.evaluate(() => [...window.tradedesk.workspace.hosts.keys()]), left = hosts.filter(h => !hostsBefore.includes(h));
  const clock = (await S.ui.store(S.pid))?.replayAt?.clockUs;
  S.out('STUDIES-RESTORE', !left.length && clock === ctx.atUs ? 'PASS' : 'FAIL', { panelsLeft: left, replayClock: { shown: clock, expected: ctx.atUs } }, null);
}

/**
 * Expected values without a browser (recording files only): the newest one-minute bar of every conventional study at its
 * defaults, and at the target the TD Pace & Pressure rate / pressure / baseline / intensity and the Volume / Delta Sprint
 * values (the E08 manual step judges the marks against these), the session's sweeps count (E18).
 */
export async function printExpected(a = args()) {
  const chicago = t => { const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/.exec(String(t).trim()); if (!m) throw Error('--at must be "YYYY-MM-DD HH:MM[:SS]" (Chicago time)'); return zoneTime({ y: +m[1], m: +m[2], d: +m[3], h: +m[4], mi: +m[5], s: +(m[6] || 0) }); };
  const store = resolve(a.store || join(repo, 'runtime', 'live-store')), day = a.day || '2026-10-12', source = a.source || 'rithmic', key = a.primary || 'CME:ESZ6', tick = Number(a.tick || 0.25);
  const atUs = a.at ? chicago(a.at) : chicago(day + ' 11:58:00'), fromUs = Date.parse(day + 'T00:00:00Z') * 1000;
  const { records } = await readRecords(store, { source, key, fromUs, toUs: atUs, types: TYPES });
  const rows = tapeFrom(records, atUs, { source }).rows, bars = tickBars(timeBars(rows, 60, { tickSize: tick }), tick, rows), G = groups(bars), j = bars.length - 1;
  const conv = {}; for (const k of conventionalCases()) { if (Object.keys(k.p).length) continue; const e = conventional(k.id, bars, {}, { tickSize: tick, keyOf: G.keyOf, groupKey: G.groupKey }); conv[k.type] = Object.fromEntries(Object.entries(e).filter(([o]) => !o.startsWith('_')).map(([o, v]) => [o, v[j] == null ? null : +(v[j] * (priceShaped(k.id, o, k.id.startsWith('icycle') ? 'hl2' : 'close') ? tick : 1)).toFixed(8)])); }
  // C7 restarts without a page (no heat columns): the recording's own > 5 s silences and book images (QI with levels, DE), so the
  // restart second can differ from the desk's 2 s heat column by up to a column (B2 P5); values within 30 min after one are approximate.
  const gaps = []; let prevT = null;
  await streamRecords(store, { source, key, fromUs, toUs: atUs }, r => { if (prevT != null && r[0] - prevT > 5e6) gaps.push([prevT, r[0]]); if (r[1] === 'DE' || (r[1] === 'QI' && (r[3] === 0 || (r[5] || []).length || (r[6] || []).length))) gaps.push([r[0], r[0]]); prevT = Math.max(prevT ?? r[0], r[0]); });
  const pace = paceSeries(rows, { gaps }).at(-1), sprint = sprintSeries(rows, { gaps }).at(-1), lastRestart = gaps.at(-1);
  const out = { note: 'Expected values for the study steps (docs/ACCEPTANCE.md "Study inventory"), re-derived from the recording files only; prices in price units.', store, source, instrument: key, target: new Date(atUs / 1000).toISOString(),
    newestOneMinuteBar: bars[j] ? new Date(bars[j].start / 1000).toISOString() : null, conventionalDefaults: conv,
    E08_tdPace: pace ? { second: new Date(pace.s / 1000).toISOString(), r: pace.r, P: pace.P, baseline: pace.b, intensity: pace.I } : null,
    sprint: sprint ? { second: new Date(sprint.s / 1000).toISOString(), V: sprint.V, D: sprint.D, medianV: sprint.medV, medianAbsD: sprint.medD } : null,
    lastRestart: lastRestart ? new Date(lastRestart[1] / 1000).toISOString() + ' (recording silence or book image; the desk restarts at its next 2 s heat column)' : null };
  console.log(JSON.stringify(out, null, 2));
  return out;
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]) && process.argv.includes('--print-expected')) await printExpected();

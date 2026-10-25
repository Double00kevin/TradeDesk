// Bar inspection (docs/CHART.md#inspection, F07.05): what the hover details and the Inspector panel show for one bar —
// values, source, as-of, quality, the chart's study values and execution detail. Unknown stays unknown (null), never 0.
import { FLAG, type Tape } from '../../core/tape.mjs';
import type { Bar } from '../bars';

/**
 * `marks`: the full labels of the study's marks at the bar (a label drawn short on the chart reads in full here; round 6).
 * `bands`: bands drawn at the bar with their members (Confluence Identifier: name and price in ticks; round 7).
 */
export type StudyAt = { label: string; values: [string, number | null][]; unit: 'price' | 'none'; marks?: string[]; bands?: { label: string; members: [string, number][] }[] };
export type BarInspection = {
  market: string; spec: string; index: number; start: number; end: number;
  open: number; high: number; low: number; close: number; tickSize: number; decimals: number;
  volume: number; buy: number | null; sell: number | null; noSide: number | null; delta: number | null; trades: number; orders: number | null; durationUs: number | null;
  /** Time bars: the bar's period (= durationUs); null for other bar types and history bars. */
  periodUs: number | null;
  /** The statistics grid's duration (studies.ts barStats): bar start to its last print; null without trades or for history bars. */
  spanUs: number | null;
  /** Mixed day / week / month bars: the tape part's own totals (its sides may be known when the history part's are not). */
  tapePart: { volume: number; buy: number | null; sell: number | null; delta: number | null } | null;
  state: string; source: 'tick tape' | 'minute history' | 'daily history' | 'history + tape'; asOfUs: number | null; replayClockUs: number | null; quality: string[];
  studies: StudyAt[];
  /** null: no trade detail (history bars). */
  execution: { largest: { size: number; tick: number; side: number; time: number } | null; threshold: number | null; atOrAbove: number | null; prints: number } | null;
};

/** Execution detail of a tape bar: its largest print (the first of equal sizes) and the prints of ≥ threshold. Cancelled prints do not count. */
export function executionDetail(bar: Bar, tape: Tape | null, threshold: number | null): BarInspection['execution'] {
  if (!tape || bar.first < 0 || bar.history || bar.mixed) return null;
  let largest: { size: number; tick: number; side: number; time: number } | null = null, at = 0, prints = 0;
  for (let i = bar.first; i <= bar.last && i < tape.length; i++) {
    if (tape.flags[i] & FLAG.CANCELLED) continue; prints++;
    const z = tape.size[i]; if (!largest || z > largest.size) largest = { size: z, tick: tape.tick[i], side: tape.side[i], time: tape.time[i] };
    if (threshold !== null && z >= threshold) at++;
  }
  return { largest, threshold, atOrAbove: threshold === null ? null : at, prints };
}

/** The bar's inspection record (the chart supplies the bar's state, its study values and the store's facts). */
export function inspectBar(o: { bar: Bar; index: number; market: string; spec: string; state: string; tape: Tape | null; tickSize: number; decimals: number; replayClockUs: number | null; durationUs: number | null; durationIsPeriod?: boolean; studies: StudyAt[]; threshold: number | null; periodBars: boolean }): BarInspection {
  const b = o.bar, sides = !b.noAggressor;
  const source = b.mixed ? 'history + tape' : b.history ? (o.periodBars ? 'daily history' : 'minute history') : 'tick tape';
  const quality: string[] = [];
  if (b.corrected) quality.push(b.corrected + ' corrected'); if (b.late) quality.push(b.late + ' late'); if (b.uncertain) quality.push('unresolved correction');
  if (b.fpMissing) quality.push('missing minute profile'); if (b.noAggressor) quality.push('no aggressor sides');
  const asOf = b.history ? (b.end || null) : o.tape && b.last >= 0 && b.last < o.tape.length ? o.tape.time[b.last] : b.end || null;
  return { market: o.market, spec: o.spec, index: o.index, start: b.start, end: b.end, open: b.open, high: b.high, low: b.low, close: b.close, tickSize: o.tickSize, decimals: o.decimals,
    volume: b.volume, buy: sides ? b.buy : null, sell: sides ? b.sell : null, noSide: sides ? b.volume - b.buy - b.sell : null, delta: sides ? b.buy - b.sell : null, trades: b.trades, orders: b.orders,
    durationUs: o.durationUs, periodUs: o.durationIsPeriod ? o.durationUs : null, spanUs: !b.history && b.trades > 0 ? b.end - b.start : null,
    tapePart: b.mixed && b.tapePart ? { volume: b.tapePart.volume, buy: b.tapePart.noAggressor ? null : b.tapePart.buy, sell: b.tapePart.noAggressor ? null : b.tapePart.sell, delta: b.tapePart.noAggressor ? null : b.tapePart.buy - b.tapePart.sell } : null,
    state: o.state, source, asOfUs: asOf, replayClockUs: o.replayClockUs, quality, studies: o.studies,
    execution: executionDetail(b, o.tape, o.threshold) };
}

const secs = (us: number) => (us / 1e6).toFixed(1) + ' s';
/**
 * Duration words (October 21 fix 6): a time bar's period is labelled as the period; the duration is the statistics grid's
 * (bar start to last print). Other bar types: the duration only. Records without periodUs / spanUs (older callers): as before.
 */
function durationText(x: BarInspection) {
  if (x.periodUs === undefined && x.spanUs === undefined) return x.durationUs !== null ? ' · ' + secs(x.durationUs) : '';
  const parts: string[] = [];
  if (x.periodUs !== null && x.periodUs !== undefined) parts.push('period ' + (x.periodUs % 1e6 === 0 ? x.periodUs / 1e6 + ' s' : secs(x.periodUs)));
  const span = x.spanUs ?? (x.periodUs == null ? x.durationUs : null);
  if (span !== null && span !== undefined) parts.push('start to last print ' + secs(span));
  return parts.length ? ' · ' + parts.join(' · ') : '';
}
/** The inspection as HTML lines (hover details, Inspector panel). `time` formats a µs time; prices from ticks. */
export function inspectionHtml(x: BarInspection, time: (us: number) => string): string {
  const p = (tick: number) => (tick * x.tickSize).toFixed(x.decimals), n = (v: number | null) => v === null ? '—' : String(v), sg = (v: number | null) => v === null ? '—' : (v > 0 ? '+' : '') + v;
  const lines = ['<b>' + x.market + ' · ' + x.spec + ' · ' + time(x.start) + '</b> (' + x.state + ')',
    'O ' + p(x.open) + ' H ' + p(x.high) + ' L ' + p(x.low) + ' C ' + p(x.close),
    'Vol ' + x.volume + ' · buy ' + n(x.buy) + ' · sell ' + n(x.sell) + ' · no side ' + n(x.noSide) + ' · Δ ' + sg(x.delta),
    ...(x.tapePart ? ['tape part: Vol ' + x.tapePart.volume + ' · buy ' + n(x.tapePart.buy) + ' · sell ' + n(x.tapePart.sell) + ' · Δ ' + sg(x.tapePart.delta)] : []),
    'trades ' + x.trades + ' · orders ' + n(x.orders) + durationText(x),
    'source: ' + x.source + ' · as of ' + (x.asOfUs ? time(x.asOfUs) : '—') + (x.replayClockUs ? ' · replay at ' + time(x.replayClockUs) : '') + (x.quality.length ? ' · <span class="warn">' + x.quality.join(', ') + '</span>' : '')];
  const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  for (const st of x.studies) lines.push(st.label + ': ' + st.values.map(([k, v]) => (k ? k + ' ' : '') + (v === null ? '—' : st.unit === 'price' ? p(v) : (Math.abs(v) >= 1000 ? v.toFixed(0) : v.toFixed(2)))).join(' · ') + (st.marks?.length ? ' · marks: ' + st.marks.map(esc).join(' | ') : '')
    + (st.bands?.length ? ' · bands: ' + st.bands.map(b => esc(b.label) + ' — members ' + b.members.map(([nm, tk]) => esc(nm) + ' ' + p(tk)).join(', ')).join(' | ') : ''));
  const e = x.execution;
  lines.push(e === null ? 'no trade detail (history bar)' : e.largest ? 'largest print ' + e.largest.size + ' @ ' + p(e.largest.tick) + ' ' + (e.largest.side > 0 ? 'buy' : e.largest.side < 0 ? 'sell' : 'no side') + ' ' + time(e.largest.time) + (e.threshold !== null ? ' · ' + e.atOrAbove + ' of ' + e.prints + ' prints ≥ ' + e.threshold : ' · ' + e.prints + ' prints') : 'no prints');
  return lines.join('<br>');
}

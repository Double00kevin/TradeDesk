// Price series presentation and bar markers (docs/CHART.md#series, #markers): bar state, countdown / progress, previous-close
// change, candle tone by direction or delta, volume width. Pure functions of bars and a clock; nothing here changes a bar.
import { dateStartUs, type Bar, type BarSpec } from '../bars';
import { exchangeClock } from '../../core/session.mjs';
import { bandOrdinal, ordinalIndex } from '../../core/band-grid.mjs';

export type BarState = 'forming' | 'complete';
export type SeriesStyle = 'candles' | 'bars' | 'line' | 'body' | 'hidden';
export type BuilderState = { renkoClose: number | null; renkoDir: number; volExt: number; pnf: { dir: number; top: number; bottom: number }; bands?: any };

const pad = (n: number) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD' of a µs time in the exchange's zone. */
export function exchangeDate(exchange: string, us: number) { const p = exchangeClock(exchange, us / 1000); return p.year + '-' + pad(p.month) + '-' + pad(p.day); }

/** End (µs, exclusive) of a time or day / week / month bar's period; null for bar types that end on data, not time. */
export function periodEnd(spec: BarSpec, bar: Bar, exchange: string): number | null {
  if (spec.kind === 'time') return bar.start + spec.seconds * 1e6;
  if (spec.kind !== 'period') return null;
  const [y, m, d] = exchangeDate(exchange, bar.start).split('-').map(Number);
  const next = spec.unit === 'month' ? new Date(Date.UTC(y, m - 1 + spec.count, 1)) : new Date(Date.UTC(y, m - 1, d + (spec.unit === 'week' ? 7 : 1) * spec.count));
  return dateStartUs(exchange, next.toISOString().slice(0, 10));
}
/** Forming or complete (docs/CHART.md#bars "Bar state"): only the newest bar can be forming. */
export function barState(spec: BarSpec, bars: Bar[], i: number, clockUs: number, exchange: string): BarState {
  if (i < bars.length - 1) return 'complete';
  const end = periodEnd(spec, bars[i], exchange);
  return end === null || clockUs < end ? 'forming' : 'complete';
}
/** h:mm:ss / m:ss of a duration in µs. */
export function clockText(us: number) {
  const s = Math.max(0, Math.floor(us / 1e6)), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), sec = s % 60;
  return h ? h + ':' + pad(m) + ':' + pad(sec) : m + ':' + pad(sec);
}
/**
 * The newest bar's countdown or progress (docs/CHART.md#markers). `price` formats a tick. Time bars: time left by the data
 * clock ("ended" once passed); day / week / month: the trading date reached; other types: progress toward their close.
 */
export function progressText(spec: BarSpec, bar: Bar, clockUs: number, exchange: string, price: (tick: number) => string, st?: BuilderState): string {
  // Variable-tick instruments: sizes are band ticks (docs/DEFINITIONS.md#band-tick-bars); ord / idx are the identity for a fixed tick.
  const B = st?.bands ?? null, ord = (k: number) => bandOrdinal(B, k), idx = (o: number) => ordinalIndex(B, o);
  switch (spec.kind) {
    case 'time': { const left = bar.start + spec.seconds * 1e6 - clockUs; return left > 0 ? clockText(left) : 'ended'; }
    case 'period': return bar.lastDate ? 'to ' + bar.lastDate.slice(5) : 'forming';
    case 'tick': return bar.trades + '/' + spec.count + ' T';
    case 'volume': return bar.volume + '/' + spec.size + ' V';
    case 'delta': return bar.noAggressor ? 'Δ unknown' : Math.abs(bar.delta) + '/' + spec.size + ' Δ';
    case 'range': return bar.trades ? (ord(bar.high) - ord(bar.low)) + '/' + spec.ticks + ' ticks' : '0/' + spec.ticks + ' ticks';
    case 'renko': {
      if (!st || st.renkoClose === null) return '—';
      const c = ord(st.renkoClose), n = spec.ticks, up = idx(st.renkoDir >= 0 ? c + n : c + 2 * n), down = idx(st.renkoDir <= 0 ? c - n : c - 2 * n);
      return '↑ ' + price(up) + ' ↓ ' + price(down);
    }
    case 'vol': {
      const r = bar.trades ? ord(bar.high) - ord(bar.low) : 0;
      if (r < spec.target) return 'range ' + r + '/' + spec.target + ' ticks';
      if (!st || !st.volExt) return 'target reached';
      return st.volExt > 0 ? 'reversal ≤ ' + price(idx(ord(bar.high) - spec.reversal)) : 'reversal ≥ ' + price(idx(ord(bar.low) + spec.reversal));
    }
    case 'pnf': {
      if (!st) return '—'; const p = st.pnf, b = spec.box;
      if (p.dir > 0) return 'X ↑ ' + price(idx((p.top + 1) * b)) + ' · O ≤ ' + price(idx((p.top - spec.reversal + 1) * b - 1));
      if (p.dir < 0) return 'O ↓ ' + price(idx(p.bottom * b - 1)) + ' · X ≥ ' + price(idx((p.bottom + spec.reversal) * b));
      return '↑ ' + price(idx((p.top + 1) * b)) + ' ↓ ' + price(idx(p.bottom * b - 1));
    }
  }
}
/**
 * The previous session's last trade (docs/CHART.md#markers): the close of the newest bar before bar i's session, from the
 * chart's own bars. null when no earlier session is loaded.
 */
export function prevSessionClose(bars: Bar[], i: number, sessionOf: (us: number) => number): { tick: number; bar: Bar } | null {
  if (i < 0 || i >= bars.length) return null;
  const cur = sessionOf(bars[i].start);
  for (let k = i - 1; k >= 0; k--) if ((bars[k].trades || bars[k].history) && sessionOf(bars[k].start) !== cur) return { tick: bars[k].close, bar: bars[k] };
  return null;
}
/**
 * The previous session's last trade from a reference series (Monday November 2 item 15): a sub-minute chart cannot draw the
 * minute history, so it keeps the same minute history the minute charts load and takes the close of its newest bar before
 * `bar` in an earlier session — the reference the 5-minute chart of the same instrument shows. null without one.
 */
export function prevSessionCloseFrom(ref: Bar[], bar: Bar, sessionOf: (us: number) => number): { tick: number; bar: Bar } | null {
  const cur = sessionOf(bar.start);
  for (let k = ref.length - 1; k >= 0; k--) { const b = ref[k]; if (b.start < bar.start && (b.trades || b.history) && sessionOf(b.start) !== cur) return { tick: b.close, bar: b }; }
  return null;
}
/**
 * A plot notice split at word boundaries into at most `maxLines` lines of at most `max` characters; the last allowed line is
 * cut with "…" when text remains (the chart's disabled-feature lines; Monday November 2 item 10).
 */
export function wrapLines(text: string, max: number, maxLines: number): string[] {
  const out: string[] = []; let rest = text.trim();
  while (rest && out.length < maxLines) {
    if (rest.length <= max) { out.push(rest); break; }
    if (out.length === maxLines - 1) { out.push(rest.slice(0, max - 1) + '…'); break; } // the last allowed line: filled, then cut
    let cut = rest.lastIndexOf(' ', max); if (cut <= 0) cut = max; // a word longer than the line is split
    out.push(rest.slice(0, cut).trimEnd()); rest = rest.slice(cut).trimStart();
  }
  return out;
}
/** Candle tone: by direction (close ≥ open up) or by delta (sign of buy − sell; no sides → neutral, never 0). */
export function candleTone(bar: Bar, by: 'direction' | 'delta'): 'up' | 'down' | 'neutral' {
  if (by === 'direction') return bar.close >= bar.open ? 'up' : 'down';
  if (bar.noAggressor || bar.buy + bar.sell === 0) return 'neutral';
  const d = bar.buy - bar.sell; return d > 0 ? 'up' : d < 0 ? 'down' : 'neutral';
}
/** Width fractions of bars a..b ∝ volume ÷ the largest visible volume, clamped to [0.2, 1] (an empty bar 0.2). */
export function volumeWidths(bars: Bar[], a: number, b: number): number[] {
  let max = 0; for (let i = a; i <= b; i++) max = Math.max(max, bars[i].volume);
  const out: number[] = []; for (let i = a; i <= b; i++) out.push(max > 0 ? Math.max(0.2, Math.min(1, bars[i].volume / max)) : 0.2);
  return out;
}

const HEX = /^#[0-9a-fA-F]{3,8}$/;
/**
 * The price series' colours (F06.05 per-element colours; docs/CHART.md#series): each element the user chose (a hex colour),
 * else the theme's — candle / bar bodies up and down, wicks up and down, bars without aggressor sides when colouring by
 * delta (the theme's unknown colour), and the line series. A malformed choice is ignored (the theme's colour is used).
 */
export function seriesPalette(t: Record<string, string>, c?: { up?: string; down?: string; wickUp?: string; wickDown?: string; neutral?: string; line?: string } | null) {
  const ok = (x: unknown) => typeof x === 'string' && HEX.test(x) ? x : '';
  return { up: ok(c?.up) || t.candleUp, down: ok(c?.down) || t.candleDown, wickUp: ok(c?.wickUp) || t.wickUp, wickDown: ok(c?.wickDown) || t.wickDown, neutral: ok(c?.neutral) || t.unknown || t.textDim, line: ok(c?.line) || t.studyC };
}
/** Saved series colours as this build reads them: only the known elements with a hex colour are kept (absent = theme). */
export function readSeriesColors(x: any): { up?: string; down?: string; wickUp?: string; wickDown?: string; neutral?: string; line?: string } | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const out: any = {}; for (const k of ['up', 'down', 'wickUp', 'wickDown', 'neutral', 'line']) if (typeof x[k] === 'string' && HEX.test(x[k])) out[k] = x[k];
  return Object.keys(out).length ? out : undefined;
}


/**
 * TD inferred halt (F06.06; docs/DEFINITIONS.md#silent-tape-halt, TradeDesk's definition): while the exchange calendar says
 * the market is open and the exchange reports no halt, a tape that goes silent for at least `minSec` (30 s) of data-clock
 * time on an instrument that normally trades — the median gap between its last 200 prints inside the trailing 30 minutes
 * (cancelled prints left out; at least 20 gaps) is at most minSec ÷ 10 — reads "possibly halted (inferred …)". It is an
 * inference, never the exchange's state; it ends with the next print. Pure: tape, the data clock (µs) and the market state.
 */
export function silentTapeHalt(tape: { length: number; time: ArrayLike<number>; flags: ArrayLike<number> }, clockUs: number, state: string | null, o: { minSec?: number; cancelFlag?: number } = {}): { silentSec: number; medianGapSec: number } | null {
  const minSec = o.minSec ?? 30, cxl = o.cancelFlag ?? 8; // tape.mjs FLAG.CANCELLED
  if (state !== 'open' || !tape.length) return null;
  let last = -1; for (let i = tape.length - 1; i >= 0; i--) if (!(tape.flags[i] & cxl)) { last = i; break; }
  if (last < 0) return null;
  const lastUs = tape.time[last], silent = (clockUs - lastUs) / 1e6; if (silent < minSec) return null;
  const gaps: number[] = []; let prev = lastUs;
  for (let i = last - 1; i >= 0 && gaps.length < 200; i--) { if (tape.flags[i] & cxl) continue; const t = tape.time[i]; if (t < lastUs - 30 * 60e6) break; gaps.push((prev - t) / 1e6); prev = t; }
  if (gaps.length < 20) return null;
  gaps.sort((a, b) => a - b); const m = gaps.length % 2 ? gaps[gaps.length >> 1] : (gaps[gaps.length / 2 - 1] + gaps[gaps.length / 2]) / 2;
  return m <= minSec / 10 ? { silentSec: Math.floor(silent), medianGapSec: m } : null;
}

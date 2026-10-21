// Screenshot and data export (docs/CHART.md#workspace-objects F19.06): the image caption, the visible bars as CSV and the
// composed image. Files are saved and copied only by the user; nothing is sent anywhere.
import type { Bar } from '../bars';
import { exchangeClock } from '../../core/session.mjs';

const pad = (n: number) => String(n).padStart(2, '0');
const exTime = (exchange: string, us: number) => { const p = exchangeClock(exchange, us / 1000); return p.year + '-' + pad(p.month) + '-' + pad(p.day) + ' ' + pad(p.hour) + ':' + pad(p.minute) + ':' + pad(p.second); };
const iso = (us: number) => new Date(Math.floor(us / 1000)).toISOString();

/** The caption stamped under an exported image: instrument, bar type, time zone, data time and the user's note. */
export function captionText(o: { instrument: string; spec: string; zone: string; dataUs: number | null; exchange: string; note?: string; replay: boolean }) {
  return [o.instrument, o.spec, o.zone + ' time', o.dataUs ? (o.replay ? 'replay at ' : 'data to ') + exTime(o.exchange, o.dataUs) + ' ' + o.exchange : 'no data time', o.note?.trim() || ''].filter(Boolean).join(' · ') + ' · TradeDesk';
}

/**
 * Bars a..b as CSV: start / end in UTC and exchange time, OHLC in prices, volume, buy, sell and no side (empty when the bar has
 * no aggressor sides — unknown, not 0), trades, state and source. `state(i)` gives each bar's forming / complete.
 */
export function barsCsv(bars: Bar[], a: number, b: number, o: { tickSize: number; decimals: number; exchange: string; state: (i: number) => string; periodBars: boolean }): string {
  const p = (tick: number) => (tick * o.tickSize).toFixed(o.decimals);
  const rows = ['start_utc,end_utc,start_exchange,open,high,low,close,volume,buy,sell,no_side,trades,state,source'];
  for (let i = Math.max(0, a); i <= Math.min(b, bars.length - 1); i++) {
    const x = bars[i], sides = !x.noAggressor, empty = !x.trades && !x.history;
    rows.push([iso(x.start), x.end ? iso(x.end) : '', exTime(o.exchange, x.start), empty ? '' : p(x.open), empty ? '' : p(x.high), empty ? '' : p(x.low), empty ? '' : p(x.close), x.volume,
      sides ? x.buy : '', sides ? x.sell : '', sides ? x.volume - x.buy - x.sell : '', x.trades, o.state(i), x.mixed ? 'history + tape' : x.history ? (o.periodBars ? 'daily history' : 'minute history') : 'tick tape'].join(','));
  }
  return rows.join('\n') + '\n';
}

/**
 * The caption broken into lines no wider than `maxWidth` (October 21 fix 7: one line was cut at the chart's width and the
 * user's note was lost). Lines break between the caption's parts (" · "); a part wider than a line breaks between words, and a
 * word wider than a line between characters. Every part and word is kept, in order; a line that ends between two parts
 * ends with "·".
 */
export function captionLines(caption: string, maxWidth: number, measure: (text: string) => number): string[] {
  const fits = (t: string) => measure(t) <= maxWidth, lines: string[] = [];
  let line = '';
  const push = (piece: string, sep: string) => {
    if (!line) { line = piece; return; }
    if (fits(line + sep + piece)) { line += sep + piece; return; }
    lines.push(line + (sep.trim() ? sep.trimEnd() : '')); line = piece;
  };
  // Characters of a word too wide for any line.
  const pieceOut = (word: string, sep: string) => {
    if (fits(word) || word.length <= 1) { push(word, sep); return; }
    let chunk = '';
    for (const ch of word) { if (chunk && !fits(chunk + ch)) { push(chunk, sep); sep = ''; chunk = ch; } else chunk += ch; }
    if (chunk) push(chunk, sep);
  };
  caption.split(' · ').forEach((part, k) => {
    const sep = k ? ' · ' : '';
    if (fits(part) || !part.includes(' ')) { pieceOut(part, sep); return; }
    part.split(' ').forEach((w, j) => pieceOut(w, j ? ' ' : sep));
  });
  if (line) lines.push(line);
  return lines;
}

/**
 * The chart image with its caption strip: a new canvas of the chart's width and its height plus the strip (device pixels
 * scaled by dpr). The strip grows with the caption's lines (16 px per line + 6 px), so every part, the note included, is in
 * the image; one line keeps the earlier 22 px strip.
 */
export function composeImage(doc: Document, canvas: HTMLCanvasElement, caption: string, colors: { bg: string; text: string }, dpr: number): HTMLCanvasElement {
  const out = doc.createElement('canvas') as HTMLCanvasElement, pad = Math.round(6 * dpr), lineH = Math.round(16 * dpr), font = Math.round(11 * dpr) + 'px "Segoe UI", system-ui, sans-serif';
  const probe = out.getContext('2d'); if (!probe) return canvas;
  probe.font = font;
  const lines = captionLines(caption, Math.max(1, canvas.width - 2 * pad), t => probe.measureText(t).width);
  const strip = lines.length <= 1 ? Math.round(22 * dpr) : lines.length * lineH + pad;
  out.width = canvas.width; out.height = canvas.height + strip; // resizing resets the context's state
  const g = out.getContext('2d'); if (!g) return canvas;
  g.fillStyle = colors.bg; g.fillRect(0, 0, out.width, out.height); g.drawImage(canvas, 0, 0);
  g.fillStyle = colors.text; g.font = font; g.textBaseline = 'middle';
  if (lines.length <= 1) g.fillText(lines[0] ?? '', pad, canvas.height + strip / 2);
  else lines.forEach((l, i) => g.fillText(l, pad, canvas.height + Math.round(pad / 2) + i * lineH + lineH / 2));
  return out;
}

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

/** The chart image with its caption strip: a new canvas of the chart's size plus 22 px (device pixels scaled by dpr). */
export function composeImage(doc: Document, canvas: HTMLCanvasElement, caption: string, colors: { bg: string; text: string }, dpr: number): HTMLCanvasElement {
  const out = doc.createElement('canvas') as HTMLCanvasElement, strip = Math.round(22 * dpr);
  out.width = canvas.width; out.height = canvas.height + strip;
  const g = out.getContext('2d'); if (!g) return canvas;
  g.fillStyle = colors.bg; g.fillRect(0, 0, out.width, out.height); g.drawImage(canvas, 0, 0);
  g.fillStyle = colors.text; g.font = Math.round(11 * dpr) + 'px "Segoe UI", system-ui, sans-serif'; g.textBaseline = 'middle'; g.fillText(caption, Math.round(6 * dpr), canvas.height + strip / 2);
  return out;
}

// Selected V2 chart-host patterns, rewritten as a narrow candle/SMA/volume owner.
// Source: V2 54bfd8178b4249c6d47d4638c5d31fa783601bdc; no chart-page imports.
import { createChart, ColorType, CandlestickSeries, LineSeries, HistogramSeries, createSeriesMarkers, type UTCTimestamp } from 'lightweight-charts';
import type { ReplayState } from './contracts';
import { aggregate, sma } from './math.mjs';
let activeCharts = 0;
export function chartDiagnostics() { return { activeCharts }; }
export function mountChart(element: HTMLElement) {
  const chart = createChart(element, { layout: { background: { type: ColorType.Solid, color: '#101419' }, textColor: '#9aa8b7', fontSize: 12, attributionLogo: true }, grid: { vertLines: { color: '#1b242e' }, horzLines: { color: '#1b242e' } }, rightPriceScale: { borderColor: '#29333f' }, timeScale: { borderColor: '#29333f', timeVisible: true, secondsVisible: false }, localization: { locale: 'en-US', timeFormatter: (time: number) => new Date(time * 1000).toISOString().slice(11, 16) + ' UTC' } });
  const candles = chart.addSeries(CandlestickSeries, { upColor: '#55c6a5', downColor: '#e4757c', borderVisible: false, wickUpColor: '#55c6a5', wickDownColor: '#e4757c', priceFormat: { type: 'price', precision: 2, minMove: 0.25 } });
  const average = chart.addSeries(LineSeries, { color: '#dab578', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, title: 'SMA 10' });
  const volume = chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
  chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.83, bottom: 0 } });
  const markers = createSeriesMarkers(candles, []);
  let disposed = false; let key = '';
  const observer = new ResizeObserver(() => { if (!disposed) chart.resize(element.clientWidth, element.clientHeight); }); observer.observe(element); activeCharts++;
  return {
    render(state: ReplayState) {
      const bars = aggregate(state.bars, state.timeframe);
      candles.setData(bars.map((b: { time: number; open: number; high: number; low: number; close: number }) => ({ ...b, time: b.time as UTCTimestamp })));
      average.setData(sma(bars, 10).map((p: { time: number; value: number }) => ({ ...p, time: p.time as UTCTimestamp })));
      volume.setData(bars.map((b: { time: number; volume: number; close: number; open: number }) => ({ time: b.time as UTCTimestamp, value: b.volume, color: b.close >= b.open ? '#254d45' : '#55353e' })));
      markers.setMarkers(state.gaps.map(g => ({ time: (Math.floor(g.after / state.timeframe) * state.timeframe) as UTCTimestamp, position: 'aboveBar', color: '#efbc6d', shape: 'arrowDown', text: `${g.missing} missing min` })));
      const nextKey = state.dataset.id + ':' + state.timeframe;
      if (key !== nextKey) { chart.timeScale().fitContent(); key = nextKey; }
    },
    fit() { chart.timeScale().fitContent(); },
    destroy() { if (disposed) return; disposed = true; observer.disconnect(); markers.detach(); chart.remove(); activeCharts--; }
  };
}

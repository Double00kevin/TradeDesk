// Selected V2 chart-host patterns, rewritten as a narrow candle/SMA/volume owner.
// Source: V2 54bfd8178b4249c6d47d4638c5d31fa783601bdc; no chart-page imports.
import { createChart, ColorType, CandlestickSeries, LineSeries, HistogramSeries, createSeriesMarkers, type UTCTimestamp } from 'lightweight-charts';
import type { ReplayState, InstrumentReference } from './contracts';
import {displayPolicy,formatPrice,safeChartNumber} from './instruments.mjs';
import { aggregate, sma } from './math.mjs';
let activeCharts = 0;
export function chartDiagnostics() { return { activeCharts }; }
export function mountChart(element: HTMLElement, options: { retainRangeOnResize?: boolean } = {}) {
  const chart = createChart(element, { layout: { background: { type: ColorType.Solid, color: '#101419' }, textColor: '#9aa8b7', fontSize: 12, attributionLogo: true }, grid: { vertLines: { color: '#1b242e' }, horzLines: { color: '#1b242e' } }, rightPriceScale: { borderColor: '#29333f' }, timeScale: { borderColor: '#29333f', timeVisible: true, secondsVisible: false }, localization: { locale: 'en-US', timeFormatter: (time: number) => new Date(time * 1000).toISOString().slice(11, 16) + ' UTC' } });
  const conversionNotice=element.ownerDocument.createElement('p');conversionNotice.setAttribute('role','alert');conversionNotice.className='price-conversion-error';conversionNotice.style.cssText='position:absolute;z-index:5;background:#381c23;color:#fff;padding:8px;max-width:95%';conversionNotice.hidden=true;element.prepend(conversionNotice);let formatState:any={status:'legacy'},blockedReason='';
  const candles = chart.addSeries(CandlestickSeries, { upColor: '#55c6a5', downColor: '#e4757c', borderVisible: false, wickUpColor: '#55c6a5', wickDownColor: '#e4757c', priceFormat: { type: 'price', precision: 2, minMove: 0.25 } });
  if (options.retainRangeOnResize) chart.applyOptions({timeScale:{lockVisibleTimeRangeOnResize:true}});
  const average = chart.addSeries(LineSeries, { color: '#dab578', lineWidth: 2, priceLineVisible: false, lastValueVisible: false, title: 'SMA 10' });
  const volume = chart.addSeries(HistogramSeries, { priceScaleId: 'volume', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
  chart.priceScale('volume').applyOptions({ scaleMargins: { top: 0.83, bottom: 0 } });
  const cvd=chart.addSeries(LineSeries,{priceScaleId:'cvd',color:'#6aa7dd',lineWidth:1,lastValueVisible:false,priceLineVisible:false,title:'Known CVD'}); chart.priceScale('cvd').applyOptions({scaleMargins:{top:.7,bottom:.15},visible:false});
  const markers = createSeriesMarkers(candles, []);
  let lines: any[] = []; let drawingSeries: any[] = [];
  let displayedTimes:number[]=[];let disposed = false; let key = '';
  const observer = new ResizeObserver(() => { if (!disposed && (!options.retainRangeOnResize || element.clientWidth > 0 && element.clientHeight > 0)) chart.resize(element.clientWidth, element.clientHeight); }); observer.observe(element); activeCharts++;
  return {
    render(state: ReplayState, reference: InstrumentReference|null = null) {
      let bars:any[]=[];
      try {
        bars=aggregate(state.bars,state.timeframe);
        formatState=displayPolicy(reference);if(formatState.status==='blocked')throw Error(formatState.reason);
        for(const bar of [...state.bars,...bars])for(const field of ['open','high','low','close','volume'] as const)safeChartNumber(bar[field]);
        candles.applyOptions({priceFormat:formatState.status==='legacy'?{type:'price',precision:2,minMove:.25}:{type:'custom',minMove:formatState.minMove,formatter:(value:number)=>formatPrice(value,reference)}});
        conversionNotice.hidden=true;blockedReason='';
      }catch(e){blockedReason=String(e);conversionNotice.hidden=false;conversionNotice.textContent='Price rendering blocked: '+blockedReason+'; original data unchanged, previous chart retained.';return false;}
      displayedTimes=bars.map((b: {time:number})=>b.time);
      candles.setData(bars.map((b: { time: number; open: number; high: number; low: number; close: number }) => ({ ...b, time: b.time as UTCTimestamp })));
      average.setData(sma(bars, 10).map((p: { time: number; value: number }) => ({ ...p, time: p.time as UTCTimestamp })));
      volume.setData(bars.map((b: { time: number; volume: number; close: number; open: number }) => ({ time: b.time as UTCTimestamp, value: b.volume, color: b.close >= b.open ? '#254d45' : '#55353e' })));
      markers.setMarkers(state.gaps.map(g => ({ time: (Math.floor(g.after / state.timeframe) * state.timeframe) as UTCTimestamp, position: 'aboveBar', color: '#efbc6d', shape: 'arrowDown', text: `${g.missing} missing min` })));
      const nextKey = state.dataset.id + ':' + state.timeframe;
      if (key !== nextKey) { chart.timeScale().fitContent(); key = nextKey; }
      return true;
    },
    coordinates(time:number,price:number){return {x:chart.timeScale().timeToCoordinate(time as UTCTimestamp),y:candles.priceToCoordinate(price)};},
    setFlow(points: {time:number;value:number}[]) {try{points.forEach(p=>safeChartNumber(p.value));}catch(e){conversionNotice.hidden=false;conversionNotice.textContent='Flow rendering blocked: '+String(e)+'; original data unchanged.';return;}cvd.setData(points.map(p=>({...p,time:p.time as UTCTimestamp})));},
    setLevels(levels: {label: string; price: number; color?: string}[]) {
      try{levels.forEach(l=>safeChartNumber(l.price));}catch(e){conversionNotice.hidden=false;conversionNotice.textContent='Level rendering blocked: '+String(e)+'; original data unchanged, previous levels retained.';return;}
      for(const line of lines) candles.removePriceLine(line);
      lines = levels.filter(l=>Number.isFinite(l.price)).map(l=>candles.createPriceLine({price:l.price,title:l.label,color:l.color||'#9c8bd8',lineWidth:1,lineStyle:2,axisLabelVisible:true}));
    },
    setDrawings(drawings: any[]) {
      try{drawings.forEach(d=>d.points.forEach((p:any)=>safeChartNumber(p.price)));}catch(e){conversionNotice.hidden=false;conversionNotice.textContent='Drawing rendering blocked: '+String(e)+'; original coordinates unchanged, previous drawings retained.';return;}
      for(const series of drawingSeries) chart.removeSeries(series); drawingSeries=[];
      for(const d of drawings.filter(d=>d.type==='trend')) {const series=chart.addSeries(LineSeries,{color:'#f4cc72',lineWidth:2,priceLineVisible:false,lastValueVisible:false});series.setData([...d.points].sort((a,b)=>a.time-b.time).map(p=>({time:p.time as UTCTimestamp,value:p.price})));drawingSeries.push(series);}
    },
    onClick(fn: (point: {time:number;price:number})=>void) {
      let origin:{x:number;y:number}|null=null,moved=false;const down=(event:PointerEvent)=>{origin={x:event.clientX,y:event.clientY};moved=false;};const move=(event:PointerEvent)=>{if(origin&&Math.hypot(event.clientX-origin.x,event.clientY-origin.y)>4)moved=true;};
      const handler=(event: MouseEvent)=>{if(moved)return;const rect=element.getBoundingClientRect();const x=event.clientX-rect.left,y=event.clientY-rect.top;const logical=chart.timeScale().coordinateToLogical(x);const rawTime=chart.timeScale().coordinateToTime(x);const time=typeof rawTime==='number'?rawTime:logical===null?null:displayedTimes[Math.max(0,Math.min(displayedTimes.length-1,Math.round(logical)))];const price=candles.coordinateToPrice(y);if(price!==null&&typeof time==='number')fn({time,price});};
      element.addEventListener('pointerdown',down);element.addEventListener('pointermove',move);element.addEventListener('click',handler);return ()=>{element.removeEventListener('click',handler);element.removeEventListener('pointerdown',down);element.removeEventListener('pointermove',move);};
    },
    fit() { chart.timeScale().fitContent(); },
    // Read-only proof observability; existing desk behavior remains unchanged.
    proofMetrics() { return { range: chart.timeScale().getVisibleLogicalRange(), scroll: chart.timeScale().scrollPosition(), paneWidth:chart.timeScale().width(),format:formatState,blockedReason }; },
    restoreRange(range: {from:number;to:number}) { chart.timeScale().setVisibleLogicalRange(range); },
    onCrosshair(fn: () => void) { chart.subscribeCrosshairMove(fn); return () => chart.unsubscribeCrosshairMove(fn); },
    onRange(fn: (range:{from:number;to:number}|null) => void) { chart.timeScale().subscribeVisibleLogicalRangeChange(fn); return () => chart.timeScale().unsubscribeVisibleLogicalRangeChange(fn); },
    destroy() { if (disposed) return; disposed = true; observer.disconnect(); markers.detach(); chart.remove(); conversionNotice.remove(); activeCharts--; }
  };
}

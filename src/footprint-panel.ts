import type {ChartModel} from './workspace-model';
import {activeExecutions,executionBars} from './execution-bars.mjs';
import {footprintBins} from './footprint-math.mjs';
import {decimal,add,exactText} from './instruments.mjs';

export function mountFootprintPanel(root:HTMLElement,model:ChartModel){
 const doc=root.ownerDocument,box=doc.createElement('section');box.className='footprint-panel';box.hidden=true;
 box.style.cssText='margin:6px;padding:8px;border:1px solid #638391;border-radius:5px;background:#12232b';
 box.innerHTML='<strong>S02 FIXTURE FOOTPRINT · our execution calculations</strong><details class="view-conventions"><summary>Footprint conventions</summary><p class="footprint-convention" style="margin:5px 0"></p></details><p class="footprint-status" role="status" style="margin:5px 0"></p><label>Bar <select aria-label="Footprint bar start"></select></label><p class="footprint-ohlcv" style="margin:6px 0"></p><div style="overflow:auto"><table style="width:100%;min-width:420px;border-collapse:collapse;font-variant-numeric:tabular-nums"><caption style="text-align:left;padding:4px 0">Exact quantity per half-open price bin</caption><thead><tr><th scope="col">Price bin [lower, upper)</th><th scope="col">Sell</th><th scope="col">Buy</th><th scope="col">Unknown</th><th scope="col">Total</th></tr></thead><tbody></tbody></table></div><details style="margin-top:5px"><summary>Exact executions, bars and conservation evidence</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:150px;overflow:auto"></pre></details>';
 root.querySelector('.chart-canvas')!.before(box);
 const select=box.querySelector<HTMLSelectElement>('select')!,status=box.querySelector<HTMLElement>('.footprint-status')!,tbody=box.querySelector('tbody')!,ohlcv=box.querySelector<HTMLElement>('.footprint-ohlcv')!;
 let chosen:string|null=null,dead=false;
 const render=()=>{
  if(dead)return;const clock=model.replay.historyClock as any,c=clock?.manifest?.executionConventions;
  box.hidden=!c||!model.replay.state.dataset.provenance.s01HistoryId;if(box.hidden){delete box.dataset.cutoff;delete box.dataset.volume;delete box.dataset.instrument;delete ohlcv.dataset.time;tbody.replaceChildren();select.replaceChildren();status.textContent='';ohlcv.textContent='';box.querySelector('pre')!.textContent='';chosen=null;return;}
  const state=clock.state,instrument=String(model.replay.state.dataset.provenance.s01InstrumentId),width=c.widths[instrument];
  box.querySelector('.footprint-convention')!.textContent=`Invented fixture values; market/session completeness unknown. UTC [start,end), ${model.replay.state.timeframe}s bars; event time then original receipt order. Price bins: width ${width}, origin ${c.priceOrigin}; no source-price snapping or inferred aggressor.`;
  delete box.dataset.cutoff;delete box.dataset.volume;delete ohlcv.dataset.time;tbody.replaceChildren();select.replaceChildren();ohlcv.textContent='';box.querySelector('pre')!.textContent='';
  if(state.loading||state.error||!state.history||model.historyError){status.textContent=model.historyError||state.error||'Footprint withheld during shared replay rebuild';select.disabled=true;return;}
  try{
   const executions=activeExecutions(state.history,instrument),options={instrumentId:instrument,intervalSeconds:model.replay.state.timeframe,origin:c.origin,width,priceOrigin:c.priceOrigin};
   const bars=executionBars(executions,options),footprints=footprintBins(executions,options),volume=exactText(bars.reduce((sum:any,b:any)=>add(sum,decimal(b.volume)),decimal('0')));
   box.dataset.cutoff=String(state.cutoff);box.dataset.instrument=instrument;box.dataset.volume=volume;
   for(const bar of bars){const option=doc.createElement('option');option.value=String(bar.time);option.textContent=`${new Date(bar.time*1000).toISOString().slice(11,19)} UTC (${bar.time}s)`;select.append(option);}
   if(!bars.some((b:any)=>String(b.time)===chosen))chosen=bars.length?String(bars[0].time):null;select.value=chosen??'';select.disabled=!bars.length;
   const bar=bars.find((b:any)=>String(b.time)===chosen),footprint=footprints.find((b:any)=>String(b.time)===chosen),conflicts=state.history.conflicts.length,gaps=state.history.gaps.length;
   status.textContent=`Fixture availability ${state.cutoff}s · ${executions.length} active executions · total quantity ${volume} · corrected executions ${executions.filter((e:any)=>e.revision>0).length} · retained conflicts ${conflicts} · gap/reset records ${gaps} · exact quantity conserved; history completeness unknown`;
   if(bar&&!footprint)throw Error('Footprint blocked: no matching quantity/bin result');
   if(bar&&footprint){
    ohlcv.textContent=`UTC [${bar.time}, ${bar.end}) · O ${bar.open} H ${bar.high} L ${bar.low} C ${bar.close} V ${bar.volume} · Buy ${footprint.buy} Sell ${footprint.sell} Unknown ${footprint.unknown} · known delta ${footprint.knownDelta} · total delta ${footprint.delta??'unknown'} · no verified bar finality`;
    ohlcv.dataset.time=String(bar.time);
    for(const bin of [...footprint.bins].reverse()){
     const row=doc.createElement('tr');row.dataset.lower=bin.lower;row.dataset.upper=bin.upper;row.style.borderTop='1px solid #36505b';
     for(const [key,value] of [['range',`[${bin.lower}, ${bin.upper})`],['sell',bin.sell],['buy',bin.buy],['unknown',bin.unknown],['total',bin.total]]){
      const cell=doc.createElement('td');cell.textContent=value;cell.dataset.field=key;cell.style.cssText='padding:5px 7px;'+(key==='range'?'text-align:left':'text-align:right');if(key==='buy')cell.style.background='#154338';if(key==='sell')cell.style.background='#492a32';if(key==='unknown')cell.style.background='#483d23';row.append(cell);
     }tbody.append(row);
    }
   }else{delete ohlcv.dataset.time;ohlcv.textContent='No available executions for this instrument; no empty bars invented';}
   box.querySelector('pre')!.textContent=JSON.stringify({fixture:true,implementation:'Our S02/P01 prototype; no Deepcharts equivalence claim',cutoff:state.cutoff,conventions:c,calculationParameters:options,executions,bars,footprints,quantityConserved:true,completeness:'unknown'},null,2);
  }catch(e){delete box.dataset.cutoff;delete box.dataset.volume;tbody.replaceChildren();status.textContent=String(e);select.disabled=true;}
 };
 select.onchange=()=>{chosen=select.value;render();};const off=model.subscribe(render);
 return()=>{dead=true;off();box.remove();};
}

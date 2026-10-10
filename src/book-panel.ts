import type {ChartModel} from './workspace-model';
import {bookView} from './book-reducer.mjs';

export function mountBookPanel(root:HTMLElement,model:ChartModel){
 const doc=root.ownerDocument,box=doc.createElement('section');box.className='book-panel';box.hidden=true;box.style.cssText='margin:6px;padding:8px;border:1px solid #638391;border-radius:5px;background:#12232b';
 box.innerHTML='<strong>S03 FIXTURE MBP LADDER · our implementation</strong><details class="view-conventions"><summary>Ladder conventions</summary><p>Invented absolute quantities, exact prices; no orders, aggressor or removal-cause inference. Synthetic image coverage only; exchange rules and complete depth unknown.</p></details><p class="book-status" role="status"></p><p class="book-totals"></p><div style="overflow:auto"><table style="width:100%;min-width:320px;font-variant-numeric:tabular-nums"><caption>Exact observed bid/ask levels (each side ordered best first)</caption><thead><tr><th>Side</th><th>Price</th><th>Quantity</th></tr></thead><tbody></tbody></table></div><details><summary>Retained book state and sequence evidence</summary><pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:150px;overflow:auto"></pre></details>';
 root.querySelector('.chart-canvas')!.before(box);const tbody=box.querySelector('tbody')!,status=box.querySelector('.book-status')!,totals=box.querySelector('.book-totals')!,pre=box.querySelector('pre')!;let dead=false;
 const clear=()=>{tbody.replaceChildren();totals.textContent='';pre.textContent='';for(const key of ['cutoff','instrument','status','bidTotal','askTotal'])delete box.dataset[key];};
 const render=()=>{
  if(dead)return;clear();const clock=model.replay.historyClock as any;box.hidden=!clock?.manifest?.bookConventions||!model.replay.state.dataset.provenance.s01HistoryId;
  if(box.hidden){status.textContent='';return;}const state=clock.state;
  if(state.loading||state.error||!state.history||model.historyError){status.textContent=model.historyError||state.error||'Ladder withheld during shared replay rebuild';return;}
  try{
   const instrument=String(model.replay.state.dataset.provenance.s01InstrumentId),view=bookView(state.history,instrument);box.dataset.cutoff=String(state.cutoff);box.dataset.instrument=instrument;box.dataset.status=view.status;
   status.textContent=`Fixture availability ${state.cutoff}s · ${view.status==='ready'?'READY':'BLOCKED'} · ${view.reason} · book sequence ${view.bookSequence??'unknown'} · event time ${view.eventTime??'unknown'} / available ${view.availableAt??'unknown'}`;
   if(view.status==='ready'){
    if(view.bidTotal===null||view.askTotal===null)throw Error('Ready book missing exact quantity totals');
    box.dataset.bidTotal=view.bidTotal;box.dataset.askTotal=view.askTotal;totals.textContent=`Exact bid total ${view.bidTotal} · ask total ${view.askTotal} · no full-market quantity claim`;
    for(const [side,levels] of [['bid',view.bids],['ask',view.asks]] as const)for(const level of levels){const row=doc.createElement('tr');row.dataset.side=side;row.style.background=side==='bid'?'#154338':'#492a32';for(const value of [side,level.price,level.quantity]){const cell=doc.createElement('td');cell.textContent=value;cell.style.cssText='padding:5px 7px;text-align:right';row.append(cell);}tbody.append(row);}
   }
   pre.textContent=JSON.stringify({fixture:true,implementation:'Our S03/P02 synthetic MBP; no Deepcharts equivalence claim',cutoff:state.cutoff,view,retained:state.history.books?.[instrument]??null,conventions:clock.manifest.bookConventions},null,2);
  }catch(e){clear();status.textContent='Book blocked: '+String(e);}
 };
 const off=model.subscribe(render);return()=>{dead=true;off();box.remove();};
}

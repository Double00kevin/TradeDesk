import {Replay} from './replay';
import type {Dataset} from './contracts';
import {validateDataset} from './math.mjs';
export class ChartModel {
 readonly replay:Replay; readonly views=new Map<string,{dispose():void;metrics():any}>();
 live=false;private liveListeners=new Set<(event:any)=>void>();
 private generation=0;private dead=false;private off:()=>void;private listeners=new Set<()=>void>();loading=false;
 private historyOff:(()=>void)|null=null;private historyGeneration=0;
 historyError:string|null=null;
 private async configureHistory(data:Dataset){
  const token=++this.historyGeneration;this.historyOff?.();this.historyOff=null;this.replay.detachHistory();this.historyError=null;
  if(!data.provenance?.s01HistoryId)return;
  this.replay.prepareHistory();
  try{const {bindWorkspaceHistory}=await import('./history-clock');if(this.dead||token!==this.historyGeneration)return;this.historyOff=bindWorkspaceHistory(this,data);}
  catch(e){if(!this.dead&&token===this.historyGeneration){this.historyError=String(e);this.replay.withhold();this.emit();}}
 }
 get drawingIdentity(){const d=this.replay.state.dataset;return `${this.id}:${this.generation}:${d.id}:${d.instrument}:${d.contract}`;}
 constructor(readonly id:string,readonly settings:any,data:Dataset,private changed:()=>void){
  this.replay=new Replay(data);settings.dataset=data.id;this.replay.state.timeframe=settings.timeframe;this.replay.seek(settings.cursor);settings.cursor=this.replay.state.cursor;
  this.off=this.replay.subscribe(()=>{this.listeners.forEach(fn=>fn());this.changed();});
  void this.configureHistory(data);
 }
 subscribe(fn:()=>void){this.listeners.add(fn);fn();return()=>{this.listeners.delete(fn);};}
 emit(){this.listeners.forEach(fn=>fn());}
 async load(id:string,read:(id:string)=>Promise<unknown>){
  const generation=++this.generation;this.loading=true;this.replay.pause();
  try{const next=validateDataset(await read(id)) as Dataset;if(this.dead||generation!==this.generation)return false;this.historyOff?.();this.historyOff=null;this.replay.detachHistory();this.live=next.provenance?.liveObservation===true;this.settings.dataset=next.id;this.settings.viewMode='fit';delete this.settings.range;this.replay.load(next);void this.configureHistory(next);if(this.live)this.replay.seek(next.bars.length);this.settings.cursor=Math.max(1,this.replay.state.cursor);this.emit();return true;}
  catch(e){if(this.dead||generation!==this.generation)return false;throw e;}
  finally{if(generation===this.generation){this.loading=false;this.emit();}}
 }
 cancelLoad(){this.generation++;}
 setLive(value:boolean){if(this.dead)return;this.generation++;this.loading=false;this.live=value&&this.replay.state.dataset.provenance?.liveObservation===true;this.replay.pause();if(this.live)this.replay.seek(this.replay.state.dataset.bars.length);this.emit();}
 applyLive(data:Dataset,events:any[]){if(this.dead||this.loading||!this.live||data.id!==this.replay.state.dataset.id)return;validateDataset(data);this.replay.pause();this.replay.state.dataset=data;this.replay.state.bars=data.bars;this.replay.state.cursor=data.bars.length;this.replay.state.gaps=[];for(let i=1;i<data.bars.length;i++){const missing=(data.bars[i].time-data.bars[i-1].time)/60-1;if(missing>0)this.replay.state.gaps.push({after:data.bars[i-1].time,missing});}this.replay.emit();for(const e of events)if(e.instrument===data.contract)this.liveListeners.forEach(fn=>fn(e));}
 subscribeLiveEvents(fn:(event:any)=>void){this.liveListeners.add(fn);return()=>this.liveListeners.delete(fn);}
 snapshot(linked:boolean,primary:boolean){const c=this.replay.historyClock as any;if(c?.manifestHash&&!c.state.loading&&!c.state.error)this.settings.historyReplay={id:c.id,cutoff:c.state.cutoff,manifestHash:c.manifestHash};return {...structuredClone(this.settings),dataset:this.replay.state.dataset.id,timeframe:this.replay.state.timeframe,cursor:linked&&!primary?this.settings.cursor:Math.max(1,this.replay.state.cursor)};}
 dispose(){if(this.dead)return;this.dead=true;this.generation++;this.historyGeneration++;this.historyOff?.();this.historyOff=null;this.replay.detachHistory();for(const v of this.views.values())v.dispose();this.views.clear();this.off();this.replay.dispose();this.listeners.clear();this.liveListeners.clear();}
 diagnostics(){return {id:this.id,replay:this.replay.diagnostics(),stateListeners:this.listeners.size,frames:this.views.size,metrics:[...this.views.values()].map(v=>v.metrics())};}
}

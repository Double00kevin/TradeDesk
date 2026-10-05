import {Replay} from './replay';
import type {Dataset} from './contracts';
import {validateDataset} from './math.mjs';
export class ChartModel {
 readonly replay:Replay; readonly views=new Map<string,{dispose():void;metrics():any}>();
 private generation=0;private dead=false;private off:()=>void;private listeners=new Set<()=>void>();loading=false;
 get drawingIdentity(){const d=this.replay.state.dataset;return `${this.id}:${this.generation}:${d.id}:${d.instrument}:${d.contract}`;}
 constructor(readonly id:string,readonly settings:any,data:Dataset,private changed:()=>void){
  this.replay=new Replay(data);settings.dataset=data.id;this.replay.state.timeframe=settings.timeframe;this.replay.seek(settings.cursor);settings.cursor=this.replay.state.cursor;
  this.off=this.replay.subscribe(()=>{this.listeners.forEach(fn=>fn());this.changed();});
 }
 subscribe(fn:()=>void){this.listeners.add(fn);fn();return()=>{this.listeners.delete(fn);};}
 emit(){this.listeners.forEach(fn=>fn());}
 async load(id:string,read:(id:string)=>Promise<unknown>){
  const generation=++this.generation;this.loading=true;this.replay.pause();
  try{const next=validateDataset(await read(id)) as Dataset;if(this.dead||generation!==this.generation)return false;this.settings.dataset=next.id;this.settings.viewMode='fit';delete this.settings.range;this.replay.load(next);this.settings.cursor=this.replay.state.cursor;this.emit();return true;}
  catch(e){if(this.dead||generation!==this.generation)return false;throw e;}
  finally{if(generation===this.generation){this.loading=false;this.emit();}}
 }
 cancelLoad(){this.generation++;}
 snapshot(linked:boolean,primary:boolean){return {...structuredClone(this.settings),dataset:this.replay.state.dataset.id,timeframe:this.replay.state.timeframe,cursor:linked&&!primary?this.settings.cursor:Math.max(1,this.replay.state.cursor)};}
 dispose(){if(this.dead)return;this.dead=true;this.generation++;for(const v of this.views.values())v.dispose();this.views.clear();this.off();this.replay.dispose();this.listeners.clear();}
 diagnostics(){return {id:this.id,replay:this.replay.diagnostics(),stateListeners:this.listeners.size,frames:this.views.size,metrics:[...this.views.values()].map(v=>v.metrics())};}
}

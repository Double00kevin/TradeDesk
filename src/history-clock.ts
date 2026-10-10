import type {Dataset,HistoryClockState,HistoryClockPort,HistoryDelivery} from './contracts';
import {chartBars,validateManifest} from './history-contracts.mjs';
type Read=(path:string,signal?:AbortSignal)=>Promise<any>;
type Timers={set:(fn:()=>void,ms:number)=>any;clear:(id:any)=>void};
export class HistoryClock implements HistoryClockPort{
 state:HistoryClockState={cutoff:0,epoch:0,playing:false,loading:true,error:null,checkpointSequence:0,warnings:[],history:null,orderedEvents:[],timeline:[],progress:'Loading fixture manifest'};
 private listeners=new Set<(s:HistoryClockState)=>void>();private events=new Set<(e:HistoryDelivery)=>void>();private timer:any;private abort?:AbortController;private dead=false;private speed=1;manifest:any;manifestHash='';
 private accepted:any=null;
 constructor(readonly id:string,private read:Read,private timers:Timers={set:(f,ms)=>setTimeout(f,ms),clear:id=>clearTimeout(id)},private persist:(cutoff:number,hash:string)=>void=()=>{}){}
 subscribe(fn:(s:HistoryClockState)=>void){this.listeners.add(fn);fn(this.state);return()=>{this.listeners.delete(fn);};}
 subscribeEvents(fn:(e:HistoryDelivery)=>void){this.events.add(fn);return()=>{this.events.delete(fn);};}
 private emit(){for(const fn of this.listeners)try{fn(this.state);}catch(e){console.error('Fixture replay subscriber failed',e);}}
 async initialize(saved?:{cutoff:number;manifestHash:string}){
  try{const value=await this.read('/api/fixture-history?id='+encodeURIComponent(this.id));if(this.dead)return;this.manifest=validateManifest(value.manifest);this.manifestHash=value.manifestHash;
   if(!Array.isArray(value.timeline)||!value.timeline.length||value.timeline.some((t:number,i:number)=>!Number.isSafeInteger(t)||t<0||i&&t<=value.timeline[i-1]))throw Error('Invalid fixture timeline');this.state.timeline=value.timeline;
   const cutoff=saved&&saved.manifestHash===value.manifestHash&&Number.isSafeInteger(saved.cutoff)&&saved.cutoff>=0&&saved.cutoff<=value.timeline.at(-1)?saved.cutoff:value.timeline[0];await this.seek(cutoff);
  }catch(e){if(!this.dead){this.state.loading=false;this.state.error=String(e);this.state.history=null;this.state.progress='Fixture history blocked; retained source not repaired';this.emit();}}
 }
 private async rebuild(cutoff:number,fromBeginning=false,deliver=false){
  if(this.dead||!Number.isSafeInteger(cutoff)||cutoff<0||cutoff>(this.state.timeline.at(-1)??0))throw Error('Invalid fixture availability cutoff');
  const old=this.state.cutoff,epoch=++this.state.epoch;this.abort?.abort();this.abort=new AbortController();this.state.loading=true;this.state.error=null;this.state.history=null;this.state.orderedEvents=[];this.state.progress='Rebuilding at availability '+cutoff+'s; charts withheld';this.emit();
  try{const result=await this.read('/api/fixture-history/seek?id='+encodeURIComponent(this.id)+'&at='+cutoff+(fromBeginning?'&fromBeginning=1':''),this.abort.signal);if(this.dead||epoch!==this.state.epoch)return;
   if(result.manifestHash!==this.manifestHash||result.state?.cutoff!==cutoff)throw Error('Fixture seek binding mismatch');
   this.state.cutoff=cutoff;this.state.history=result.state;this.state.orderedEvents=(result.events||[]).filter((e:any)=>e.availableAt<=cutoff);this.state.checkpointSequence=result.checkpointSequence;this.state.warnings=result.warnings;this.state.loading=false;this.state.progress='Ready — fixture-only; market coverage unknown';
   if(deliver)for(const event of result.events||[])if(event.availableAt>old&&event.availableAt<=cutoff)for(const fn of this.events)try{fn({delivery:'ordered',epoch,event});}catch(e){console.error('Fixture ordered subscriber failed',e);}
   this.accepted={cutoff,history:structuredClone(this.state.history),orderedEvents:structuredClone(this.state.orderedEvents),checkpointSequence:this.state.checkpointSequence,warnings:[...this.state.warnings]};this.persist(cutoff,this.manifestHash);this.emit();
  }catch(e){if(!this.dead&&epoch===this.state.epoch){this.state.loading=false;this.state.error=String(e);this.state.history=null;this.state.playing=false;this.clearTimer();this.state.progress='Seek blocked; source/artifacts retained';this.emit();}}
 }
 async seek(cutoff:number,fromBeginning=false){this.pause();await this.rebuild(cutoff,fromBeginning);}
 private next(){return this.state.timeline.find(t=>t>this.state.cutoff);}
 async step(){this.pause();const next=this.next();if(next!==undefined)await this.rebuild(next,false,true);}
 private clearTimer(){if(this.timer!==undefined)this.timers.clear(this.timer);this.timer=undefined;}
 private schedule(){this.clearTimer();if(!this.state.playing||this.dead)return;this.timer=this.timers.set(()=>{this.timer=undefined;void this.tick();},1000/this.speed);}
 private async tick(){if(!this.state.playing||this.dead)return;const next=this.next();if(next===undefined){this.pause();return;}await this.rebuild(next,false,true);if(this.state.playing)this.schedule();}
 play(speed:number){if(this.dead||this.state.loading||this.state.error||!Number.isFinite(speed)||speed<.25||speed>16||this.next()===undefined)return;this.speed=speed;this.state.playing=true;this.emit();this.schedule();}
 pause(){this.clearTimer();if(this.state.loading&&this.accepted){this.abort?.abort();this.state.epoch++;Object.assign(this.state,structuredClone(this.accepted),{loading:false,error:null,progress:'Paused at the last accepted fixture availability'});}this.state.playing=false;this.emit();}
 dispose(){if(this.dead)return;this.dead=true;this.abort?.abort();this.clearTimer();this.state.playing=false;this.listeners.clear();this.events.clear();}
 diagnostics(){return {owner:'workspace fixture replay; no provider lock',subscribers:this.listeners.size,eventSubscribers:this.events.size,timer:this.timer!==undefined,epoch:this.state.epoch,cutoff:this.state.cutoff,dead:this.dead};}
}
const clocks=new Map<string,{clock:HistoryClock;bindings:number}>();
export function bindWorkspaceHistory(model:any,data:Dataset){
 const id=String(data.provenance.s01HistoryId),instrumentId=String(data.provenance.s01InstrumentId);let entry=clocks.get(id);
 if(!entry){
  const read:Read=async(path,signal)=>{const response=await fetch(path,{signal});const value=await response.json();if(!response.ok)throw Error(value.error||'Fixture history unavailable');return value;};
  const key='tradedesk.s01.fixture-clock.v1.'+id;let saved:any;let hold=false;try{const raw=localStorage.getItem(key);if(raw){saved=JSON.parse(raw);if(saved.version!==1||!Number.isSafeInteger(saved.cutoff)||typeof saved.manifestHash!=='string')throw Error();}}catch{hold=true;saved=undefined;}
  const clock=new HistoryClock(id,read,undefined,(cutoff,manifestHash)=>{if(!hold)try{localStorage.setItem(key,JSON.stringify({version:1,cutoff,manifestHash}));}catch{/* Own preference failure does not mutate histories. */}});entry={clock,bindings:0};clocks.set(id,entry);void clock.initialize(model.settings.historyReplay?.id===id?model.settings.historyReplay:saved);
 }
 const held=entry;held.bindings++;model.replay.attachHistory(held.clock);
 // This module runs in the main workspace realm; the owner retains the clock
 // across iframe/popout mounts. Fixture UI cannot offer provider actions.
 if(typeof document!=='undefined'){
  for(const id of ['rithmic-start','rithmic-stop']){const button=document.getElementById(id) as HTMLButtonElement|null;if(button){button.disabled=true;button.title='Provider actions unavailable in this isolated fixture workspace';}}
  const note=document.querySelector('.workspace-note');if(note)note.textContent=model.replay.state.dataset.provenance.workspaceReplay?'SYNTHETIC WORKSPACE REPLAY · independent chart/execution/MBP/MBO examples · one shared availability clock · no execution/book linkage · market rules/coverage unknown':'S01 FIXTURE REPLAY · invented multi-asset values · shared replay controls in each chart · market rules/coverage unknown · legacy link control applies only to legacy datasets';
 }
 const off=held.clock.subscribe(state=>{if(state.loading||!state.history||state.error){model.replay.withhold();return;}
  try{const bars=model.settings.view&&!['auto','chart'].includes(model.settings.view)?[]:chartBars(state.history,instrumentId);model.historyError=null;model.replay.publishHistory(bars,state.playing);}catch(e){model.historyError='Fixture rendering blocked; raw history preserved: '+String(e);model.replay.withhold();}
 });
 let removed=false;return()=>{if(removed)return;removed=true;off();if(--held.bindings===0){held.clock.dispose();clocks.delete(id);}};
}

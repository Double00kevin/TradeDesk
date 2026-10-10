import {canonical,validateManifest,validateEvents} from './history-contracts.mjs';
import {bookKind,reduceBook,blockBook,initialBookState} from './book-reducer.mjs';
import {mboKind,reduceMbo,blockMbo} from './mbo-reducer.mjs';
export function initialHistoryState(){return {schemaVersion:1,reducerVersion:1,throughSequence:0,cutoff:0,bars:{},trades:[],latest:{},gaps:[],conflicts:[],seen:{}};}
export function reduceHistory(previous,event){
 const state=structuredClone(previous);state.throughSequence=event.sequence;state.cutoff=event.availableAt;
 const signature=canonical({...event,sequence:0}),prior=state.seen[event.id];
 if(prior){if(prior!==signature){
  state.conflicts.push({sequence:event.sequence,id:event.id,reason:'conflicting-event-id; original retained'});
  const original=JSON.parse(prior),affected=new Set();if(bookKind(original.kind))affected.add(original.instrumentId);if(bookKind(event.kind))affected.add(event.instrumentId);
  for(const instrumentId of affected){state.books??={};state.books[instrumentId]=blockBook(state.books[instrumentId]??initialBookState(),'Conflicting event identity: authoritative image required',event);}
  const mboAffected=new Set();if(mboKind(original.kind))mboAffected.add(original.instrumentId);if(mboKind(event.kind))mboAffected.add(event.instrumentId);
  for(const instrumentId of mboAffected){state.orderBooks??={};state.orderBooks[instrumentId]=blockMbo(state.orderBooks[instrumentId],'Conflicting event identity: complete MBO image required',event,{observe:mboKind(event.kind)&&event.instrumentId===instrumentId});}
 }return state;}state.seen[event.id]=signature;
 const id=event.instrumentId,d=event.data;
 if(bookKind(event.kind)){state.books??={};state.books[id]=reduceBook(state.books[id],event);}
 else if(mboKind(event.kind)){state.orderBooks??={};state.orderBooks[id]=reduceMbo(state.orderBooks[id],event);}
 else if(event.kind==='execution'||event.kind==='execution-correction'){
  const instruments=state.executions||={},rows=instruments[id]||={},old=rows[d.executionId];state.executions=instruments;instruments[id]=rows;
  if(event.kind==='execution'&&old||event.kind==='execution-correction'&&(!old||d.revision<=old.revision))state.conflicts.push({sequence:event.sequence,id:event.id,reason:'invalid execution revision/target; original retained'});
  else rows[d.executionId]={...d,instrumentId:id,eventTime:event.eventTime,availableAt:event.availableAt,firstSequence:old?.firstSequence??event.sequence,sourceSequence:event.sequence};
 }else if(event.kind==='bar'||event.kind==='correction'){
  const rows=state.bars[id]||={},old=rows[d.barId];state.bars[id]=rows;
  if(event.kind==='bar'&&(old||Object.values(rows).some(b=>b.time===d.time))||event.kind==='correction'&&(!old||d.revision<=old.revision||d.time!==old.time))state.conflicts.push({sequence:event.sequence,id:event.id,reason:'invalid bar revision/target; original retained'});
  else rows[d.barId]={...d,availableAt:event.availableAt,sourceSequence:event.sequence};
 }else if(event.kind==='trade')state.trades.push(structuredClone(event));
 else if(event.kind==='snapshot')state.latest[id]=structuredClone(event);
 else if(event.kind==='gap')state.gaps.push({instrumentId:id,sequence:event.sequence,availableAt:event.availableAt,reason:d.reason});
 else if(event.kind==='reset'){delete state.latest[id];state.gaps.push({instrumentId:id,sequence:event.sequence,availableAt:event.availableAt,reason:'reset: '+d.reason});}
 return state;
}
export function replayHistory(manifest,events,cutoff,{checkpoint=null}={}){
 validateManifest(manifest);validateEvents(events,manifest);if(!Number.isSafeInteger(cutoff)||cutoff<0)throw Error('History: invalid cutoff');
 let state=checkpoint?structuredClone(checkpoint):initialHistoryState();
 if(state.schemaVersion!==1||state.reducerVersion!==1||state.cutoff>cutoff||state.throughSequence>events.length)throw Error('History: unsupported/future checkpoint');
 for(const event of events)if(event.sequence>state.throughSequence&&event.availableAt<=cutoff)state=reduceHistory(state,event);
 state.cutoff=cutoff;return state;
}

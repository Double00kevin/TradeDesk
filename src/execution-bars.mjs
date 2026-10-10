import {decimal,compare,add,exactText,validId} from './instruments.mjs';

// Our fixture calculation: UTC seconds, [start,end), no session/finality inference.
export const EXECUTION_CONVENTIONS={version:1,time:'utc-integer-seconds',boundary:'left-closed-right-open',order:'event-time-then-first-receipt',correction:'full-image-higher-revision',side:'stated-buy-sell-unknown',bin:'floor-half-open-no-price-snapping'};
const fail=reason=>{throw Error('Execution calculation blocked: '+reason);};
const lexical=(a,b)=>a<b?-1:a>b?1:0;
export function executionBucket(eventTime,{intervalSeconds=60,origin=0}={}){
 if(!Number.isSafeInteger(eventTime)||eventTime<0||!Number.isSafeInteger(intervalSeconds)||intervalSeconds<1||!Number.isSafeInteger(origin))fail('invalid UTC boundary inputs');
 const delta=BigInt(eventTime)-BigInt(origin),width=BigInt(intervalSeconds);let index=delta/width;if(delta<0n&&delta%width)index--;
 const start=BigInt(origin)+index*width,end=start+width;
 if(start<BigInt(Number.MIN_SAFE_INTEGER)||end>BigInt(Number.MAX_SAFE_INTEGER))fail('unsafe UTC boundary');
 return {time:Number(start),end:Number(end)};
}
export function activeExecutions(history,instrumentId){
 if(!validId(instrumentId))fail('invalid instrument identity');
 // Legacy trades, bar images and snapshots never enter execution mathematics.
 return Object.values(history?.executions?.[instrumentId]||{}).map(e=>structuredClone(e));
}
export function orderedExecutions(input,{instrumentId}={}){
 if(!Array.isArray(input)||input.length>100000||instrumentId!==undefined&&!validId(instrumentId))fail('invalid input/capacity');
 const identities=new Set();
 for(const e of input){
  if(!e||!validId(e.instrumentId)||!validId(e.executionId)||!Number.isSafeInteger(e.eventTime)||e.eventTime<0||!Number.isSafeInteger(e.availableAt)||e.availableAt<e.eventTime||!Number.isSafeInteger(e.firstSequence)||e.firstSequence<1||!Number.isSafeInteger(e.sourceSequence)||e.sourceSequence<e.firstSequence||!Number.isSafeInteger(e.revision)||e.revision<0)fail('invalid execution image');
  if(typeof e.price!=='string'||typeof e.size!=='string')fail('exact raw decimal strings required');decimal(e.price);if(compare(decimal(e.size),decimal('0'))<=0||!['buy','sell','unknown'].includes(e.side))fail('invalid stated size/side');
  const key=e.instrumentId+'|'+e.executionId;if(identities.has(key))fail('duplicate active execution identity');identities.add(key);
 }
 return input.filter(e=>instrumentId===undefined||e.instrumentId===instrumentId).map(e=>structuredClone(e)).sort((a,b)=>a.eventTime-b.eventTime||a.firstSequence-b.firstSequence||lexical(a.executionId,b.executionId));
}
export function executionGroups(input,options={}){
 const groups=new Map();for(const e of orderedExecutions(input,options)){const bounds=executionBucket(e.eventTime,options),key=e.instrumentId+'|'+bounds.time;let group=groups.get(key);if(!group){group={instrumentId:e.instrumentId,...bounds,executions:[]};groups.set(key,group);}group.executions.push(e);}
 return [...groups.values()].sort((a,b)=>lexical(a.instrumentId,b.instrumentId)||a.time-b.time);
}
export function executionBars(input,options={}){
 return executionGroups(input,options).map(g=>{
  let high=decimal(g.executions[0].price),low=high,volume=decimal('0');
  for(const e of g.executions){const p=decimal(e.price);if(compare(p,high)>0)high=p;if(compare(p,low)<0)low=p;volume=add(volume,decimal(e.size));}
  return {instrumentId:g.instrumentId,time:g.time,end:g.end,open:g.executions[0].price,high:exactText(high),low:exactText(low),close:g.executions.at(-1).price,volume:exactText(volume),executionCount:g.executions.length,correctedExecutions:g.executions.filter(e=>e.revision>0).length};
 });
}

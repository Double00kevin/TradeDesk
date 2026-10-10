import {decimal,compare,add,exactText} from './instruments.mjs';
// Our complete synthetic observation universe. No exchange protocol/queue/removal-cause claim.
export const mboKind=kind=>['mbo-image','mbo-add','mbo-replace','mbo-remove','mbo-gap','mbo-reset'].includes(kind);
export function initialMboState(){return {status:'blocked',reason:'No complete fixture MBO image',streamId:null,mboSequence:null,orders:{},highestObserved:{},retiredStreams:[],sourceSequence:0,eventTime:null,availableAt:null};}
function observed(previous,event){const state=structuredClone(previous);if(['mbo-image','mbo-add','mbo-replace','mbo-remove'].includes(event.kind)){const {streamId,mboSequence}=event.data;state.highestObserved[streamId]=Math.max(state.highestObserved[streamId]??0,mboSequence);}return state;}
export function blockMbo(previous,reason,event,{observe=false}={}){const state=observe?observed(previous??initialMboState(),event):structuredClone(previous??initialMboState());return {...state,status:'blocked',reason,sourceSequence:event.sequence,eventTime:event.eventTime,availableAt:event.availableAt};}
const row=(order,event,instanceSequence=event.sequence)=>({...structuredClone(order),instanceSequence,sourceSequence:event.sequence,eventTime:event.eventTime,availableAt:event.availableAt});
export function reduceMbo(previous,event){
 const old=previous??initialMboState(),state=observed(old,event),d=event.data,blocked=reason=>blockMbo(state,reason,event);
 if(event.kind==='mbo-gap')return blocked('MBO gap: '+d.reason);
 if(event.kind==='mbo-reset'){if(state.streamId&&!state.retiredStreams.includes(state.streamId))state.retiredStreams.push(state.streamId);return blocked('MBO reset: stream retired; new complete image required: '+d.reason);}
 if(event.kind==='mbo-image'){
  if(state.retiredStreams.includes(d.streamId))return blocked('Retired MBO stream cannot reactivate');
  if(d.mboSequence<=(old.highestObserved[d.streamId]??0))return blocked('Stale MBO image: must exceed highest observed sequence');
  if(old.streamId&&old.streamId!==d.streamId&&!state.retiredStreams.includes(old.streamId))state.retiredStreams.push(old.streamId);
  state.streamId=d.streamId;state.orders={};for(const order of d.orders)state.orders[order.orderId]=row(order,event);
 }else{
  if(!['mbo-add','mbo-replace','mbo-remove'].includes(event.kind))throw Error('MBO: unsupported event kind');
  if(old.status!=='ready')return blocked('MBO mutation withheld: complete image required');
  if(d.streamId!==old.streamId||d.mboSequence!==old.mboSequence+1)return blocked('MBO stream/sequence discontinuity: complete image required');
  const id=d.order?.orderId??d.orderId,target=old.orders[id];
  if(event.kind==='mbo-add'){if(target)return blocked('MBO duplicate active add: complete image required');state.orders[id]=row(d.order,event);}
  else{if(!target)return blocked('MBO missing replace/remove target: complete image required');if(event.kind==='mbo-remove')delete state.orders[id];else state.orders[id]=row(d.order,event,target.instanceSequence);}
 }
 return {...state,status:'ready',reason:event.kind==='mbo-image'?'Complete declared synthetic MBO image':'Contiguous explicit '+event.kind,mboSequence:d.mboSequence,sourceSequence:event.sequence,eventTime:event.eventTime,availableAt:event.availableAt};
}
export function mboView(history,instrumentId){
 const state=structuredClone(history.orderBooks?.[instrumentId]??initialMboState()),ready=state.status==='ready';
 const sorted=side=>ready?Object.values(state.orders).filter(o=>o.side===side).sort((a,b)=>(side==='bid'?-1:1)*compare(decimal(a.price),decimal(b.price))||(a.orderId<b.orderId?-1:a.orderId>b.orderId?1:0)).map(o=>({...o,identity:[instrumentId,state.streamId,o.orderId]})):[];
 const bids=sorted('bid'),asks=sorted('ask'),sum=orders=>exactText(orders.reduce((n,o)=>add(n,decimal(o.quantity)),decimal('0')));
 const levels=orders=>{const result=new Map();for(const order of orders){const key=exactText(decimal(order.price)),old=result.get(key)??{price:key,quantity:'0',orderCount:0};old.quantity=exactText(add(decimal(old.quantity),decimal(order.quantity)));old.orderCount++;result.set(key,old);}return [...result.values()];};
 return {status:state.status,reason:state.reason,streamId:state.streamId,mboSequence:state.mboSequence,sourceSequence:state.sourceSequence,eventTime:state.eventTime,availableAt:state.availableAt,highestObserved:state.highestObserved,retiredStreams:state.retiredStreams,bids,asks,bidLevels:levels(bids),askLevels:levels(asks),bidTotal:ready?sum(bids):null,askTotal:ready?sum(asks):null,bidCount:ready?bids.length:null,askCount:ready?asks.length:null,priority:'unknown',removalCause:'unknown',completeness:'complete declared synthetic universe only; real market coverage unknown'};
}

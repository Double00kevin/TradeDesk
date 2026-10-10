import {decimal,compare,add,exactText} from './instruments.mjs';
// Our synthetic MBP convention, not an exchange protocol. Receipt availability drives replay.
export const bookKind=kind=>['book-image','book-update','book-gap','book-reset'].includes(kind);
export function initialBookState(){return {status:'blocked',reason:'No authoritative fixture image',streamId:null,bookSequence:null,bids:{},asks:{},sourceSequence:0,eventTime:null,availableAt:null};}
export function blockBook(previous,reason,event){return {...structuredClone(previous),status:'blocked',reason,sourceSequence:event.sequence,eventTime:event.eventTime,availableAt:event.availableAt};}
export function reduceBook(previous,event){
 const old=previous??initialBookState(),d=event.data;
 if(event.kind==='book-gap'||event.kind==='book-reset')return blockBook(old,event.kind+': '+d.reason,event);
 if(event.kind==='book-image'){
  if(d.streamId===old.streamId&&d.bookSequence<=old.bookSequence)return blockBook(old,'Stale authoritative image: newer stream sequence required',event);
  const state={...initialBookState(),status:'ready',reason:'Authoritative synthetic MBP image',streamId:d.streamId,bookSequence:d.bookSequence,sourceSequence:event.sequence,eventTime:event.eventTime,availableAt:event.availableAt};
  for(const side of ['bids','asks'])for(const row of d[side])state[side][exactText(decimal(row.price))]=structuredClone(row);
  return state;
 }
 if(event.kind!=='book-update')throw Error('Book: unsupported event kind');
 if(old.status!=='ready')return blockBook(old,'Update withheld: authoritative image required after invalidation',event);
 if(d.streamId!==old.streamId||d.bookSequence!==old.bookSequence+1)return blockBook(old,'Stream/sequence discontinuity: authoritative image required',event);
 const state=structuredClone(old);
 // Absolute replacement quantity; zero removes a price level. No removal-cause inference.
 for(const row of d.changes){const side=row.side==='bid'?'bids':'asks',key=exactText(decimal(row.price));if(compare(decimal(row.quantity),decimal('0'))===0)delete state[side][key];else state[side][key]={price:row.price,quantity:row.quantity};}
 return {...state,bookSequence:d.bookSequence,sourceSequence:event.sequence,eventTime:event.eventTime,availableAt:event.availableAt,reason:'Contiguous synthetic absolute-quantity update'};
}
export function bookView(history,instrumentId){
 const state=structuredClone(history.books?.[instrumentId]??initialBookState());
 // Retained stale levels are evidence only, never a current ladder or quantity total.
 const ready=state.status==='ready',sort=(rows,sign)=>Object.values(rows).sort((a,b)=>sign*compare(decimal(a.price),decimal(b.price))),sum=rows=>exactText(rows.reduce((n,r)=>add(n,decimal(r.quantity)),decimal('0')));
 const bids=ready?sort(state.bids,-1):[],asks=ready?sort(state.asks,1):[];
 return {status:state.status,reason:state.reason,streamId:state.streamId,bookSequence:state.bookSequence,sourceSequence:state.sourceSequence,eventTime:state.eventTime,availableAt:state.availableAt,bids,asks,bidTotal:ready?sum(bids):null,askTotal:ready?sum(asks):null,completeness:'synthetic-image-only; market depth/completeness unknown'};
}

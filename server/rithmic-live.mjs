import {readFile,stat,writeFile,rename} from 'node:fs/promises';
import {join} from 'node:path';

export function validateLiveSnapshot(value){
 const allowed=new Set(['v','sequence','epoch','state','reason','generatedAt','lastReceipt','lastMarketReceipt','datasets','quotes','books','history','gaps','conflicts','historyRange','cleanup','terminalReason','freshness','events','ownerToken','capture']);
 if(value&&Object.keys(value).some(k=>!allowed.has(k)))throw Error('Unknown connection report field');
 if(!value||value.v!==1||!Number.isSafeInteger(value.sequence)||value.sequence<0||!Number.isSafeInteger(value.epoch)||value.epoch<0||
  !Number.isFinite(value.generatedAt)||!Array.isArray(value.datasets)||value.datasets.length!==2||!Array.isArray(value.events)||value.events.length>256||
  !/^[a-f0-9]{32}$/.test(value.ownerToken)||!['connecting','connected','reconnecting','stopped','blocked'].includes(value.state))throw Error('Invalid live snapshot');
 for(const [i,s] of ['NQZ6','ESZ6'].entries()){
  const d=value.datasets[i];if(d?.id!=='rithmic-'+s.toLowerCase()||d.contract!==s||d.instrument!==s.slice(0,2)||d.kind!=='recorded'||d.intervalSeconds!==60||d.provenance?.liveObservation!==true||!Array.isArray(d.bars)||d.bars.length>10000)throw Error('Invalid live dataset');
  let previous=-1;for(const b of d.bars){if(!Number.isInteger(b.time)||b.time%60||b.time<=previous||![b.open,b.high,b.low,b.close,b.volume,b.availableTime,b.receiptTime].every(Number.isFinite)||b.volume<0||b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close)||!['forming','locally-closed; finality-unverified','historical-observation; finality-unverified'].includes(b.finality))throw Error('Invalid live bar');previous=b.time;}
 }
 let previous=0;for(const e of value.events){if(!Number.isSafeInteger(e.sequence)||e.sequence<=previous||e.sequence>value.sequence||e.provider!=='rithmic'||!e.source_context?.frame)throw Error('Invalid ordered live events');previous=e.sequence;}
 return value;
}
export async function readLive(root,now=Date.now()/1000){
 try{const path=join(root,'rithmic-live','snapshot.json');if((await stat(path)).size>16*1024*1024)throw Error('Snapshot cap');
  const value=validateLiveSnapshot(JSON.parse(await readFile(path,'utf8')));const age=Math.max(0,now-value.generatedAt);
  const stale=age>5||value.generatedAt>now+5;
  const usable=!stale&&value.state==='connected',quotes=structuredClone(value.quotes||{}),books=structuredClone(value.books||{});
  if(!usable){for(const sides of Object.values(quotes))for(const q of Object.values(sides)){q.observedValid??=q.valid;q.valid=false;}
   for(const book of Object.values(books)){book.observedState??=book.state;book.state='unavailable';book.usable=false;book.bidVolume=null;book.askVolume=null;}}
  const marketObservationAge=Number.isFinite(value.lastMarketReceipt)?Math.max(0,now-value.lastMarketReceipt):null;
  return {...value,quotes,books,publicationAge:age,marketObservationAge,transportState:stale?'publication-unavailable':value.state,stale,observedState:value.state,state:stale&&['connecting','connected','reconnecting'].includes(value.state)?'disconnected':value.state};
 }catch(e){return {v:1,sequence:0,epoch:0,state:e.code==='ENOENT'?'not-started':'unavailable',reason:'No readable owned connection report',stale:true,datasets:[],events:[],quotes:{},books:{},history:{},gaps:[]};}
}
export function liveUpdates(value,after){
 if(!Number.isSafeInteger(after)||after<0)throw Error('Invalid checkpoint');
 const first=value.events[0]?.sequence??value.sequence+1;
 const reset=after>value.sequence||after<first-1;
 // A reset is a latest snapshot, not replayed trade delivery. Persisted SQLite
 // retains the complete audit; the bounded HTTP tail is intentionally finite.
 return {delivery:'ordered',reset,checkpoint:value.sequence,events:reset?[]:value.events.filter(e=>e.sequence>after),snapshot:{...value,events:undefined}};
}
export async function stopLive(root,token){
 const value=await readLive(root);if(value.stale||value.ownerToken!==token||!/^[a-f0-9]{32}$/.test(token))throw Error('No current matching owner');
 const target=join(root,'rithmic-live','stop.json'),temp=join(root,'rithmic-live','stop-hub.tmp');
 await writeFile(temp,JSON.stringify({v:1,ownerToken:token}),'utf8');await rename(temp,target);
 return {requested:true,ownerToken:token};
}

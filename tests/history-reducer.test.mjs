import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {replayHistory,initialHistoryState,reduceHistory} from '../src/history-reducer.mjs';
import {canonical} from '../src/history-contracts.mjs';
const pack=JSON.parse(await fs.readFile(new URL('./fixtures/history-s01.json',import.meta.url),'utf8'));
const p01=JSON.parse(await fs.readFile(new URL('./fixtures/footprint-p01.json',import.meta.url),'utf8'));
test('M06 MBP/MBO remain independent; original/new cross-protocol identity conflicts invalidate affected maps only',async()=>{
 const mbo=JSON.parse(await fs.readFile(new URL('./fixtures/mbo-p02.json',import.meta.url),'utf8')),mbp=JSON.parse(await fs.readFile(new URL('./fixtures/book-p02.json',import.meta.url),'utf8')),eq='fixture:equity-alpha',future='fixture:future-beta',manifest={...mbo.manifest,bookConventions:mbp.manifest.bookConventions};
 const mbpEvent={...structuredClone(mbp.events[0]),id:'fixture:distinct-mbp',sequence:2,availableAt:120,data:{...mbp.events[0].data,bids:[{price:'100',quantity:'777'}]}};const events=[mbo.events[0],mbpEvent,mbo.events[1]].map((e,i)=>({...e,sequence:i+1}));let s=replayHistory(manifest,events,120);assert.equal(s.books[eq].bids['100'].quantity,'777');assert.equal(s.orderBooks[eq].orders.a.quantity,'2');assert.equal(s.orderBooks[future].orders.a.quantity,'0.25');
 for(const incoming of [{...structuredClone(mbo.events[4]),id:mbpEvent.id,sequence:4},{...structuredClone(mbpEvent),id:mbo.events[0].id,sequence:4,availableAt:130,eventTime:130}]){const state=replayHistory(manifest,[...events,incoming],130);assert.equal(state.books[eq].status,'blocked');assert.equal(state.orderBooks[eq].status,'blocked');assert.equal(state.orderBooks[future].status,'ready');assert.equal(state.conflicts.length,1);assert.equal(state.books[eq].bids['100'].quantity,'777');assert.equal(state.orderBooks[eq].orders.a.quantity,'2');}
 const conflict={...structuredClone(mbo.events[1]),sequence:4,id:mbo.events[0].id,availableAt:130,eventTime:130};s=replayHistory(manifest,[...events,conflict],130);assert.equal(s.orderBooks[eq].status,'blocked');assert.equal(s.orderBooks[future].status,'blocked');assert.equal(s.books[eq].status,'ready');
 for(const kind of ['gap','reset','snapshot','trade']){const data=kind==='snapshot'?{price:'123'}:kind==='trade'?{price:'123',size:'1',side:'unknown'}:{reason:'Generic non-MBO evidence'};s=reduceHistory(s,{sequence:5,id:'fixture:generic-'+kind,instrumentId:eq,kind,eventTime:140,availableAt:140,data});}assert.equal(s.orderBooks[eq].orders.a.quantity,'2');assert.equal(s.orderBooks[eq].sourceSequence,4);
});
test('S03 books are instrument-qualified and leave legacy initial/quote/trade state intact',async()=>{
 const p=JSON.parse(await fs.readFile(new URL('./fixtures/book-p02.json',import.meta.url),'utf8')),before=canonical(p),state=replayHistory(p.manifest,p.events,180);
 assert.equal(initialHistoryState().books,undefined);assert.equal(state.books['fixture:equity-alpha'].bookSequence,11);assert.equal(state.books['fixture:future-beta'].bookSequence,10);assert.deepEqual(state.trades,[]);assert.deepEqual(state.latest,{});assert.equal(canonical(p),before);
});
test('S02 execution target is instrument-qualified, preserves first receipt and retains conflicts/source',()=>{
 const before=canonical(p01);let s=replayHistory(p01.manifest,p01.events,329);const eq='fixture:equity-alpha',future='fixture:future-beta';
 assert.equal(s.executions[eq]['fixture:a'].price,'100.25');assert.equal(s.executions[future]['fixture:a'].price,'0.10');
 s=replayHistory(p01.manifest,p01.events,330);assert.deepEqual(s.executions[eq]['fixture:b'],{executionId:'fixture:b',revision:1,price:'100.25',size:'1.5',side:'unknown',instrumentId:eq,eventTime:179,availableAt:330,firstSequence:2,sourceSequence:17});
 s=replayHistory(p01.manifest,p01.events,450);assert.equal(s.conflicts.length,2);assert.equal(s.executions[eq]['fixture:b'].size,'1.5');assert.equal(s.executions[eq]['fixture:absent'],undefined);assert.equal(canonical(p01),before);
 let t=reduceHistory(initialHistoryState(),p01.events[0]);t=reduceHistory(t,{...p01.events[0],sequence:2});assert.equal(t.conflicts.length,0);assert.equal(Object.keys(t.executions[eq]).length,1);
 t=reduceHistory(t,{...p01.events[0],sequence:3,data:{...p01.events[0].data,size:'99'}});assert.equal(t.conflicts.length,1);assert.equal(t.executions[eq]['fixture:a'].size,'2');
 t=reduceHistory(t,{...p01.events[0],sequence:4,id:'fixture:new-envelope'});assert.equal(t.conflicts.length,2);assert.equal(t.executions[eq]['fixture:a'].firstSequence,1);
});
const equity='fixture:equity-alpha',future='fixture:future-beta';
function projection(s){return {cutoff:s.cutoff,equity:Object.values(s.bars[equity]||{}).map(b=>b.close),future:Object.values(s.bars[future]||{}).map(b=>b.close),tradeCount:s.trades.length,latestEquity:s.latest[equity]?.data.price??null,gaps:s.gaps.length};}
test('S01 independently authored golden states: corrections available later, latest never becomes ordered trade',()=>{
 const before=canonical(pack);for(const expected of pack.golden)assert.deepEqual(projection(replayHistory(pack.manifest,pack.events,expected.cutoff)),expected);
 assert.equal(canonical(pack),before);
 const state=replayHistory(pack.manifest,pack.events,330);assert.deepEqual(state.bars[equity]['fixture:bar-0-120'],{barId:'fixture:bar-0-120',revision:1,time:120,open:'100',high:'105',low:'99',close:'100',volume:'12',availableAt:330,sourceSequence:11});
 assert.deepEqual(state.trades.map(e=>[e.eventTime,e.availableAt,e.data.price,e.data.size]),[[230,240,'9007199254740993','0.00005']]);
 assert.equal(replayHistory(pack.manifest,pack.events,329).bars[equity]['fixture:bar-0-120'].revision,0);
});
test('S01 every availability cutoff and every eligible checkpoint equals replay from the beginning',()=>{
 for(let cutoff=0;cutoff<=450;cutoff++){
  const expected=replayHistory(pack.manifest,pack.events,cutoff);let cp=initialHistoryState();
  for(const event of pack.events){if(event.availableAt>cutoff)break;cp=reduceHistory(cp,event);assert.deepEqual(replayHistory(pack.manifest,pack.events,cutoff,{checkpoint:cp}),expected);}
 }
});
test('S01 duplicate/conflicting event IDs, stale revisions and missing correction targets remain explicit',()=>{
 let s=reduceHistory(initialHistoryState(),pack.events[0]);const duplicate={...pack.events[0],sequence:2};s=reduceHistory(s,duplicate);assert.equal(s.conflicts.length,0);assert.equal(Object.keys(s.bars[equity]).length,1);
 s=reduceHistory(s,{...duplicate,sequence:3,data:{...duplicate.data,close:'100'}});assert.equal(s.conflicts.length,1);assert.equal(s.bars[equity]['fixture:bar-0-120'].close,'101');
 s=reduceHistory(s,{...pack.events[10],sequence:4});s=reduceHistory(s,{...pack.events[10],id:'fixture:stale',sequence:5});assert.equal(s.conflicts.length,2);
 s=reduceHistory(s,{...pack.events[10],id:'fixture:missing',sequence:6,data:{...pack.events[10].data,barId:'fixture:missing'}});assert.equal(s.conflicts.length,3);
 const reset=replayHistory(pack.manifest,pack.events,390);assert.equal(reset.latest[equity],undefined);assert.equal(Object.keys(reset.bars[equity]).length,4);assert.equal(reset.gaps.length,2);
});

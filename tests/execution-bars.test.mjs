import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {canonical,validateEvents,validateManifest} from '../src/history-contracts.mjs';
import {replayHistory,reduceHistory,initialHistoryState} from '../src/history-reducer.mjs';
import {executionBucket,activeExecutions,executionBars,orderedExecutions} from '../src/execution-bars.mjs';
const pack=JSON.parse(await fs.readFile(new URL('./fixtures/footprint-p01.json',import.meta.url),'utf8'));
const rows=bars=>bars.map(b=>[b.time,b.end,b.open,b.high,b.low,b.close,b.volume,b.executionCount,b.correctedExecutions]);
const options=id=>({instrumentId:id,intervalSeconds:60,origin:0});
test('S02 independent hand-authored OHLCV across all asset fixtures; original values unchanged',()=>{
 const before=canonical(pack);validateManifest(pack.manifest);validateEvents(pack.events,pack.manifest);
 for(const expected of pack.golden){const state=replayHistory(pack.manifest,pack.events,expected.cutoff),images=activeExecutions(state,expected.instrumentId);assert.deepEqual(rows(executionBars(images,options(expected.instrumentId))),expected.bars,'cutoff '+expected.cutoff+' '+expected.instrumentId);}
 assert.equal(canonical(pack),before);
});
test('S02 half-open UTC boundaries, anchored generic intervals and unsafe boundaries fail explicitly',()=>{
 for(const [t,start,end] of [[0,0,60],[119,60,120],[120,120,180],[179,120,180],[180,180,240]])assert.deepEqual(executionBucket(t),{time:start,end});
 assert.deepEqual(executionBucket(120,{intervalSeconds:60,origin:30}),{time:90,end:150});assert.deepEqual(executionBucket(0,{intervalSeconds:60,origin:30}),{time:-30,end:30});
 assert.deepEqual(executionBucket(179,{intervalSeconds:120}),{time:120,end:240});
 for(const [time,options] of [[-1,{}],[1.5,{}],[0,{intervalSeconds:0}],[0,{intervalSeconds:1.5}],[Number.MAX_SAFE_INTEGER,{}]])assert.throws(()=>executionBucket(time,options));
});
test('S02 event-time ordering, original-receipt ties and corrected bar relocation',()=>{
 const id='fixture:equity-alpha',state=replayHistory(pack.manifest,pack.events,329),images=activeExecutions(state,id),before=canonical(images);
 assert.deepEqual(orderedExecutions(images).map(e=>e.executionId),['fixture:a','fixture:c','fixture:b','fixture:d','fixture:e']);assert.deepEqual(executionBars([...images].reverse()),executionBars(images));assert.equal(canonical(images),before);
 const moved=activeExecutions(replayHistory(pack.manifest,pack.events,360),id);assert.equal(moved.find(e=>e.executionId==='fixture:a').firstSequence,1);assert.equal(moved.find(e=>e.executionId==='fixture:a').sourceSequence,19);
 assert.deepEqual(orderedExecutions(moved).slice(-2).map(e=>e.executionId),['fixture:a','fixture:e']);assert.equal(executionBars(moved)[1].close,'101');
});
test('S02 incremental history state, every checkpoint and full rebuild have identical execution OHLCV',()=>{
 for(let cutoff=0;cutoff<=450;cutoff++){
  const full=replayHistory(pack.manifest,pack.events,cutoff);let incremental=initialHistoryState();
  for(const event of pack.events){if(event.availableAt>cutoff)break;incremental=reduceHistory(incremental,event);const cp=replayHistory(pack.manifest,pack.events,cutoff,{checkpoint:incremental});assert.deepEqual(cp,full);}
  for(const item of pack.manifest.instruments)assert.deepEqual(executionBars(activeExecutions(incremental,item.id)),executionBars(activeExecutions(full,item.id)));
 }
 const future=replayHistory(pack.manifest,pack.events,330);assert.throws(()=>replayHistory(pack.manifest,pack.events,329,{checkpoint:future}),/future checkpoint/);
});
test('S02 legacy trades/latest/gaps are not executions; unsafe raw prices/sizes require no conversion',()=>{
 const state=replayHistory(pack.manifest,pack.events,329);assert.equal(state.trades[0].data.size,'99');assert.equal(state.latest['fixture:equity-alpha'].data.price,'999');assert.equal(state.gaps.length,1);
 assert.equal(executionBars(activeExecutions(state,'fixture:equity-alpha')).reduce((n,b)=>n+Number(b.volume),0),10.5);
 const raw=activeExecutions(state,'fixture:extension-delta');assert.equal(raw[0].price,'9007199254740993');assert.equal(raw[1].size,'9007199254740993');assert.equal(executionBars(raw)[1].volume,'9007199254740993');
 for(const change of [e=>e.price=1,e=>e.size='0',e=>e.side='inferred',e=>e.firstSequence=0,e=>e.availableAt=e.eventTime-1]){const input=structuredClone(raw);change(input[0]);assert.throws(()=>executionBars(input));}
 assert.throws(()=>executionBars([...raw,raw[0]]),/duplicate active/);
});

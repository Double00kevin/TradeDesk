import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {join} from 'node:path';import {createHash} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {footprintBins,priceBin} from '../src/footprint-math.mjs';import {activeExecutions,executionBars} from '../src/execution-bars.mjs';
import {replayHistory,reduceHistory,initialHistoryState} from '../src/history-reducer.mjs';import {canonical} from '../src/history-contracts.mjs';import {HistoryStore} from '../server/history-store.mjs';
const pack=JSON.parse(await fs.readFile(new URL('./fixtures/footprint-p01.json',import.meta.url),'utf8'));
const options=id=>({instrumentId:id,intervalSeconds:60,origin:0,width:pack.manifest.executionConventions.widths[id],priceOrigin:'0'});
const projection=footprints=>footprints.map(b=>({time:b.time,totals:[b.buy,b.sell,b.unknown,b.total,b.knownDelta,b.delta],bins:b.bins.map(r=>[r.lower,r.upper,r.buy,r.sell,r.unknown,r.total])}));
// Independent fixed-five-decimal quantity oracle for this hand fixture, not production math.
const quantity=v=>{assert.match(v,/^\d+(?:\.\d{1,5})?$/);const [whole,part='']=v.split('.');return BigInt(whole)*100000n+BigInt(part.padEnd(5,'0'));};
test('S02 independent hand footprint bins and stated buy/sell/unknown; no inferred total delta',()=>{
 const before=canonical(pack);for(const expected of pack.golden){const state=replayHistory(pack.manifest,pack.events,expected.cutoff),input=activeExecutions(state,expected.instrumentId);assert.deepEqual(projection(footprintBins(input,options(expected.instrumentId))),expected.footprints);}
 assert.equal(canonical(pack),before);
});
test('S02 exact half-open bins, negative floor, nonzero origin and huge price boundaries',()=>{
 for(const [price,width,lower,upper,index] of [['100.49999','0.5','100','100.5','200'],['100.5','0.5','100.5','101','201'],['-0.1','0.25','-0.25','0','-1'],['-0.25','0.25','-0.25','0','-1'],['-0.25001','0.25','-0.5','-0.25','-2'],['9007199254740993','0.1','9007199254740993','9007199254740993.1','90071992547409930']])assert.deepEqual(priceBin(price,{width}),{index,lower,upper});
 assert.deepEqual(priceBin('0.2',{width:'0.3',priceOrigin:'0.1'}),{index:'0',lower:'0.1',upper:'0.4'});
 for(const o of [{width:'0'},{width:'-1'},{width:0.5},{width:'0.1',priceOrigin:'bad'}])assert.throws(()=>footprintBins([],o));
});
test('S02 exact quantity conservation per bin/bar/instrument at every cutoff, incremental equals full',()=>{
 let incremental=initialHistoryState(),next=0;
 for(let cutoff=0;cutoff<=450;cutoff++){
  while(next<pack.events.length&&pack.events[next].availableAt<=cutoff)incremental=reduceHistory(incremental,pack.events[next++]);
  const full=replayHistory(pack.manifest,pack.events,cutoff);
  for(const item of pack.manifest.instruments){
   const input=activeExecutions(incremental,item.id),bins=footprintBins(input,options(item.id)),bars=executionBars(input,options(item.id));assert.deepEqual(bins,footprintBins(activeExecutions(full,item.id),options(item.id)));
   const expected=input.reduce((sum,e)=>sum+quantity(e.size),0n);assert.equal(bars.reduce((sum,b)=>sum+quantity(b.volume),0n),expected);assert.equal(bins.reduce((sum,b)=>sum+quantity(b.total),0n),expected);
   for(let i=0;i<bars.length;i++){assert.equal(quantity(bins[i].total),quantity(bars[i].volume));for(const row of bins[i].bins)assert.equal(quantity(row.buy)+quantity(row.sell)+quantity(row.unknown),quantity(row.total));}
  }
 }
});
test('S02 corrections replace rather than accumulate and cannot leak before availability',()=>{
 const id='fixture:equity-alpha';const before=footprintBins(activeExecutions(replayHistory(pack.manifest,pack.events,329),id),options(id)),after=footprintBins(activeExecutions(replayHistory(pack.manifest,pack.events,330),id),options(id));
 assert.equal(before[0].sell,'3');assert.equal(before[0].unknown,'0.5');assert.equal(before[0].total,'6.5');assert.equal(after[0].sell,'0');assert.equal(after[0].unknown,'2');assert.equal(after[0].total,'5');
 const last=replayHistory(pack.manifest,pack.events,450);assert.equal(last.conflicts.length,2);assert.deepEqual(footprintBins(activeExecutions(last,id),options(id)),footprintBins(activeExecutions(replayHistory(pack.manifest,pack.events,420),id),options(id)));
});
test('S02 durable checkpoint restart and explicit corruption withholding preserve execution journals',async()=>{
 const guard=globalThis.__TD_NODE_TEST_GUARD__;assert.ok(guard,'Use the guarded browser_history acceptance runner');const root=await fs.mkdtemp(join(guard.root,'p01-store-')),store=new HistoryStore(root,{checkpointEvery:3});
 await store.initialize(pack.manifest);await store.append(pack.events);const journal=join(root,'journal-000001.json'),bytes=await fs.readFile(journal),hash=b=>createHash('sha256').update(b).digest('hex');
 const restarted=new HistoryStore(root);for(const cutoff of [129,329,330,360,390,420,450]){
  const saved=await restarted.seek(cutoff),base=await restarted.seek(cutoff,{fromBeginning:true});assert.deepEqual(saved.state,base.state);
  for(const item of pack.manifest.instruments)assert.deepEqual(footprintBins(activeExecutions(saved.state,item.id),options(item.id)),footprintBins(activeExecutions(base.state,item.id),options(item.id)));
 }
 const cp=join(root,'checkpoint-000021.json');await fs.writeFile(cp,'{"schemaVersion":99}');await assert.rejects(restarted.seek(330),/corrupt checkpoint/);const explicit=await restarted.seek(330,{fromBeginning:true});assert.equal(activeExecutions(explicit.state,'fixture:equity-alpha').length,5);assert.equal(await fs.readFile(cp,'utf8'),'{"schemaVersion":99}');assert.equal(hash(await fs.readFile(journal)),hash(bytes));
});
test('S02 real guarded child crash before/after commit retains execution evidence and exact rebuild',async()=>{
 const guard=globalThis.__TD_NODE_TEST_GUARD__;assert.ok(guard,'Use the guarded acceptance runner');
 for(const stage of ['before-commit','after-commit']){
  const root=await fs.mkdtemp(join(guard.root,'p01-crash-')),store=new HistoryStore(root);await store.initialize(pack.manifest);
  const code=`import fs from 'node:fs/promises';import {HistoryStore} from ${JSON.stringify(new URL('../server/history-store.mjs',import.meta.url).href)};const pack=JSON.parse(await fs.readFile(new URL(${JSON.stringify(new URL('./fixtures/footprint-p01.json',import.meta.url).href)}),'utf8'));const store=new HistoryStore(${JSON.stringify(root)},{fault:where=>{if(where===${JSON.stringify(stage)})process.exit(17);}});await store.append(pack.events);`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8'});assert.equal(child.status,17,child.stderr);
  const reopened=new HistoryStore(root),state=await reopened.open();assert.deepEqual(JSON.parse(await fs.readFile(join(root,'journal-000001.json'),'utf8')),pack.events);
  if(stage==='before-commit'){assert.equal(state.events.length,0);assert.match(state.warnings[0],/Uncommitted/);await assert.rejects(reopened.append(pack.events),/explicit disposition/);}
  else{const restored=await reopened.seek(330);assert.deepEqual(restored.state,replayHistory(pack.manifest,pack.events,330));}
 }
});

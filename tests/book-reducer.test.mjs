import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
import {bookView,reduceBook} from '../src/book-reducer.mjs';import {canonical,validateEvents} from '../src/history-contracts.mjs';import {replayHistory,reduceHistory,initialHistoryState} from '../src/history-reducer.mjs';import {HistoryStore} from '../server/history-store.mjs';
const pack=JSON.parse(await fs.readFile(new URL('./fixtures/book-p02.json',import.meta.url),'utf8')),eq='fixture:equity-alpha';
const projection=v=>({status:v.status,bids:v.bids.map(r=>[r.price,r.quantity]),asks:v.asks.map(r=>[r.price,r.quantity]),bidTotal:v.bidTotal,askTotal:v.askTotal});
test('S03 independent MBP golden images, exact updates, sequence/gap/reset/conflict blocking',()=>{
 const before=canonical(pack);for(const expected of pack.golden){const {instrumentId,cutoff,...values}=expected;assert.deepEqual(projection(bookView(replayHistory(pack.manifest,pack.events,cutoff),instrumentId)),values);}assert.equal(canonical(pack),before);
 for(const cutoff of [200,210,230,240,260,270,290,340]){const state=replayHistory(pack.manifest,pack.events,cutoff);assert.ok(Object.keys(state.books[eq].bids).length);assert.equal(bookView(state,eq).bidTotal,null);}
 for(const cutoff of [220,250,280,300,350])assert.equal(bookView(replayHistory(pack.manifest,pack.events,cutoff),eq).status,'ready');
 const duplicate=replayHistory(pack.manifest,pack.events,280);assert.equal(duplicate.books[eq].sourceSequence,16);assert.equal(duplicate.conflicts.length,0);
 const conflict=replayHistory(pack.manifest,pack.events,340);assert.equal(conflict.conflicts.length,1);assert.equal(conflict.books[eq].bids['102.00005'].quantity,'9007199254740993');
 const wrong=structuredClone(pack.events[4]);wrong.data.streamId='fixture:wrong-stream';assert.equal(reduceBook(reduceBook(null,pack.events[0]),wrong).status,'blocked');
 const initial=reduceHistory(initialHistoryState(),pack.events[0]),collision={...structuredClone(pack.events[1]),id:pack.events[0].id};
 const collided=reduceHistory(initial,collision);assert.equal(bookView(collided,eq).status,'blocked');assert.equal(bookView(collided,'fixture:future-beta').status,'blocked');
 const quoteCollision={...structuredClone(pack.events[5]),id:pack.events[0].id};assert.equal(bookView(reduceHistory(initial,quoteCollision),eq).status,'blocked');
});
test('S03 all 381 cutoffs, incremental receipt and every eligible checkpoint equal full replay',()=>{
 let state=initialHistoryState(),next=0;const checkpoints=[structuredClone(state)];for(const e of pack.events){state=reduceHistory(state,e);checkpoints.push(state);}state=initialHistoryState();
 for(let cutoff=0;cutoff<=380;cutoff++){while(next<pack.events.length&&pack.events[next].availableAt<=cutoff)state=reduceHistory(state,pack.events[next++]);const full=replayHistory(pack.manifest,pack.events,cutoff);assert.deepEqual({...state,cutoff},full);for(const cp of checkpoints)if(cp.cutoff<=cutoff)assert.deepEqual(replayHistory(pack.manifest,pack.events,cutoff,{checkpoint:cp}),full);}
});
test('S03 late updates unavailable early; quote snapshots do not invent MBP/executions',()=>{
 const at=cutoff=>bookView(replayHistory(pack.manifest,pack.events,cutoff),eq);assert.equal(at(179).bidTotal,'3.25');assert.equal(at(180).bidTotal,'2.5');assert.deepEqual(at(180),at(181));assert.equal(at(329).bidTotal,'0');assert.equal(at(330).bidTotal,'9007199254740993');assert.equal(at(330).eventTime,210);assert.equal(at(330).availableAt,330);
 const state=replayHistory(pack.manifest,pack.events,380);assert.equal(state.executions,undefined);assert.deepEqual(state.bars,{});assert.equal(state.latest[eq].data.price,'999');
});
test('S03 raw precision, independent quantity oracle and no invented crossing rule',()=>{
 const quantity=s=>{const [whole,fraction='']=s.split('.');assert.ok(fraction.length<=5);return BigInt(whole)*100000n+BigInt(fraction.padEnd(5,'0'));};
 for(const expected of pack.golden){const view=bookView(replayHistory(pack.manifest,pack.events,expected.cutoff),expected.instrumentId);if(view.status==='ready')for(const side of ['bid','ask'])assert.equal(view[side+'s'].reduce((sum,r)=>sum+quantity(r.quantity),0n),quantity(view[side+'Total']));}
 const image=structuredClone(pack.events[0]);image.data.bids=[{price:'999.00000',quantity:'0.00005'}];image.data.asks=[{price:'-1.01',quantity:'9007199254740993'}];validateEvents([image],pack.manifest);const view=bookView({books:{[eq]:reduceBook(null,image)}},eq);assert.equal(view.status,'ready');assert.equal(view.bids[0].price,'999.00000');assert.equal(view.asks[0].price,'-1.01');
});
test('S03 durable restart, corrupt source/checkpoint blocked and retained without repair',async()=>{
 const guard=globalThis.__TD_NODE_TEST_GUARD__;assert.ok(guard,'Use guarded acceptance');const root=await fs.mkdtemp(join(guard.root,'p02-store-')),store=new HistoryStore(root,{checkpointEvery:3});await store.initialize(pack.manifest);await store.append(pack.events);
 const journal=join(root,'journal-000001.json'),bytes=await fs.readFile(journal),reopened=new HistoryStore(root);for(const cutoff of [129,180,200,220,230,280,330,340,350,380])assert.deepEqual((await reopened.seek(cutoff)).state,(await reopened.seek(cutoff,{fromBeginning:true})).state);
 const cp=join(root,'checkpoint-000021.json');await fs.writeFile(cp,'{"schemaVersion":99}');await assert.rejects(reopened.seek(330),/corrupt checkpoint/);assert.equal(bookView((await reopened.seek(330,{fromBeginning:true})).state,eq).status,'ready');assert.equal(await fs.readFile(cp,'utf8'),'{"schemaVersion":99}');assert.deepEqual(await fs.readFile(journal),bytes);
 await fs.writeFile(journal,'[invalid');await assert.rejects(new HistoryStore(root).open(),/corrupt|invalid/i);assert.equal(await fs.readFile(journal,'utf8'),'[invalid');
});
test('S03 guarded descendant crashes before/after commit retain book journals',async()=>{
 const guard=globalThis.__TD_NODE_TEST_GUARD__;assert.ok(guard,'Use guarded acceptance');for(const stage of ['before-commit','after-commit']){
  const root=await fs.mkdtemp(join(guard.root,'p02-crash-'));await new HistoryStore(root).initialize(pack.manifest);
  const code=`import fs from 'node:fs/promises';import {HistoryStore} from ${JSON.stringify(new URL('../server/history-store.mjs',import.meta.url).href)};const pack=JSON.parse(await fs.readFile(new URL(${JSON.stringify(new URL('./fixtures/book-p02.json',import.meta.url).href)}),'utf8'));const store=new HistoryStore(${JSON.stringify(root)},{fault:where=>{if(where===${JSON.stringify(stage)})process.exit(17);}});await store.append(pack.events);`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8'});assert.equal(child.status,17,child.stderr);const reopened=new HistoryStore(root),saved=await reopened.open();assert.deepEqual(JSON.parse(await fs.readFile(join(root,'journal-000001.json'),'utf8')),pack.events);
  if(stage==='before-commit'){assert.equal(saved.events.length,0);assert.match(saved.warnings[0],/Uncommitted/);await assert.rejects(reopened.append(pack.events),/explicit disposition/);}else assert.deepEqual((await reopened.seek(330)).state,replayHistory(pack.manifest,pack.events,330));
 }
});

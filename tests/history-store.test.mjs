import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {join} from 'node:path';import {spawnSync} from 'node:child_process';
import {HistoryStore,historyHash} from '../server/history-store.mjs';import {replayHistory} from '../src/history-reducer.mjs';import {acceptanceRoot} from '../scripts/browser_s00.mjs';
const pack=JSON.parse(await fs.readFile(new URL('./fixtures/history-s01.json',import.meta.url),'utf8'));
async function fresh(opts){const {folder}=await acceptanceRoot();const root=join(folder,'fixture-history');const store=new HistoryStore(root,opts);await store.initialize(pack.manifest);return {store,root};}
test('S01 committed fixture restart and disk checkpoints match full replay at all golden cutoffs',async()=>{
 const {store,root}=await fresh();await store.append(pack.events.slice(0,10));await store.append(pack.events.slice(10));const reopened=new HistoryStore(root);assert.deepEqual((await reopened.open()).events,pack.events);
 const before=historyHash(await fs.readFile(join(root,'journal-000001.json'),'utf8'));
 for(const expected of pack.golden){const result=await reopened.seek(expected.cutoff);assert.deepEqual(result.state,replayHistory(pack.manifest,pack.events,expected.cutoff));assert.ok(result.checkpointSequence<=result.state.throughSequence);}
 assert.equal(historyHash(await fs.readFile(join(root,'journal-000001.json'),'utf8')),before);
});
test('S01 real owned child exit before/after commit: retained orphan versus durable committed history',async()=>{
 for(const stage of ['before-commit','after-commit']){
  const {root}=await fresh();const moduleURL=new URL('../server/history-store.mjs',import.meta.url).href;const fixtureURL=new URL('./fixtures/history-s01.json',import.meta.url).href;
  const code=`import fs from 'node:fs/promises';import {HistoryStore} from ${JSON.stringify(moduleURL)};const p=JSON.parse(await fs.readFile(new URL(${JSON.stringify(fixtureURL)}),'utf8'));const s=new HistoryStore(${JSON.stringify(root)},{fault:where=>{if(where===${JSON.stringify(stage)})process.exit(17);}});await s.append(p.events);`;
  const child=spawnSync(process.execPath,['--input-type=module','-e',code],{encoding:'utf8',windowsHide:true});assert.equal(child.status,17,child.stderr);
  const result=await new HistoryStore(root).open();if(stage==='before-commit'){assert.equal(result.events.length,0);assert.match(result.warnings[0],/Uncommitted journal retained/);assert.ok(await fs.readFile(join(root,'journal-000001.json')));await assert.rejects(new HistoryStore(root).append(pack.events),/explicit disposition/);}else{assert.deepEqual(result.events,pack.events);assert.deepEqual((await new HistoryStore(root).seek(330)).state,replayHistory(pack.manifest,pack.events,330));}
 }
});
test('S01 corrupt journals/commits/manifests and missing commits block without repair or silent discard',async()=>{
 for(const file of ['journal-000001.json','commit-000001.json','manifest.json']){const {store,root}=await fresh();await store.append(pack.events);const path=join(root,file);await fs.writeFile(path,'{broken');await assert.rejects(new HistoryStore(root).open());assert.equal(await fs.readFile(path,'utf8'),'{broken');}
 const {store,root}=await fresh();await store.append(pack.events.slice(0,10));await store.append(pack.events.slice(10));await fs.rename(join(root,'commit-000001.json'),join(root,'held-original-commit.json'));await assert.rejects(new HistoryStore(root).open(),/missing commit/);assert.ok(await fs.readFile(join(root,'held-original-commit.json')));
});
test('S01 corrupt checkpoints require explicit from-beginning replay; failed capacities/checkpoint writes retain source',async()=>{
 const {store,root}=await fresh();await store.append(pack.events);const cp=join(root,'checkpoint-000018.json');await fs.writeFile(cp,'{"schemaVersion":99}');await assert.rejects(store.seek(330),/corrupt checkpoint/);const fromBase=await store.seek(330,{fromBeginning:true});assert.deepEqual(fromBase.state,replayHistory(pack.manifest,pack.events,330));assert.match(fromBase.warnings.at(-1),/Explicit replay/);assert.equal(await fs.readFile(cp,'utf8'),'{"schemaVersion":99}');
 const limited=await fresh({maxBatch:1});await assert.rejects(limited.store.append(pack.events),/capacity/);assert.equal((await limited.store.open()).events.length,0);
 const disk=await fresh({fault:where=>{if(where==='before-checkpoint')throw Error('injected disk failure');}});await assert.rejects(disk.store.append(pack.events),/disk failure/);assert.deepEqual((await new HistoryStore(disk.root).open()).events,pack.events);
});
test('S01 serial writer refuses concurrent batches and storage traversal',async()=>{
 let unblock;const {store,root}=await fresh({fault:where=>where==='before-commit'?new Promise(r=>unblock=r):undefined});const pending=store.append(pack.events);while(!unblock)await new Promise(r=>setTimeout(r,5));await assert.rejects(store.append(pack.events),/writer busy/);unblock();await pending;
 await assert.rejects(store.safe('../outside'),/invalid storage/);assert.ok(root);
});

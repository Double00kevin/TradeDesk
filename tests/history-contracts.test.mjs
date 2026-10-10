import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';
import {validateManifest,validateEvents,chartBars,canonical} from '../src/history-contracts.mjs';
const pack=JSON.parse(await fs.readFile(new URL('./fixtures/history-s01.json',import.meta.url),'utf8'));
const p01=JSON.parse(await fs.readFile(new URL('./fixtures/footprint-p01.json',import.meta.url),'utf8'));
const p02=JSON.parse(await fs.readFile(new URL('./fixtures/book-p02.json',import.meta.url),'utf8'));
const tiles=JSON.parse(await fs.readFile(new URL('./fixtures/book-tiles-p02.json',import.meta.url),'utf8'));
const mbo=JSON.parse(await fs.readFile(new URL('./fixtures/mbo-p02.json',import.meta.url),'utf8'));
test('M03 strict complete synthetic MBO conventions/identity/raw numbers; existing protocols unchanged',()=>{
 validateEvents(mbo.events,mbo.manifest);for(const mutate of [p=>delete p.manifest.mboConventions,p=>p.manifest.mboConventions.priority='fifo',p=>p.manifest.mboConventions.evidence='rithmic',p=>p.manifest.mboConventions.extra=true,p=>p.events[0].data.complete=false,p=>delete p.events[0].data.complete,p=>p.events[0].data.orders.push(p.events[0].data.orders[0]),p=>p.events[0].data.orders[0].quantity='0',p=>p.events[0].data.orders[0].quantity='-1',p=>p.events[0].data.orders[0].price=100,p=>p.events[0].data.orders[0].quantity=2,p=>p.events[0].data.orders[0].side='unknown',p=>p.events[0].data.orders[0].orderId='__proto__',p=>p.events[0].data.streamId='constructor',p=>p.events[0].data.mboSequence=0,p=>p.events[4].data.order=null,p=>delete p.events[5].data.order.price,p=>p.events[6].data.orderId='a/b',p=>p.events[11].data.reason='',p=>p.events[7].availableAt=124]){const p=structuredClone(mbo);mutate(p);assert.throws(()=>validateEvents(p.events,p.manifest));}
 for(const old of [pack,p01,p02,tiles])validateEvents(old.events,old.manifest);const empty=structuredClone(mbo);empty.events[0].data.orders=[];validateEvents(empty.events,empty.manifest);
});
test('H04 heatmap requires strict explicit synthetic coverage and accepts unchanged legacy manifests',()=>{
 validateManifest(tiles.manifest);validateManifest(p02.manifest);const id='fixture:equity-alpha';for(const mutate of [p=>delete p.bookConventions,p=>p.heatmapConventions.coverage='market-complete',p=>p.heatmapConventions.bucketSeconds=0,p=>p.heatmapConventions.captureEnd=p.heatmapConventions.captureStart,p=>delete p.heatmapConventions.instruments[id],p=>p.heatmapConventions.instruments[id].width=0.5,p=>p.heatmapConventions.instruments[id].intensityCap='0',p=>p.heatmapConventions.instruments[id].quantityUnit='shares',p=>p.heatmapConventions.instruments[id].lower='99.01',p=>p.heatmapConventions.instruments[id].coverageByImage[0].upper='105',p=>p.heatmapConventions.instruments[id].coverageByImage.push(p.heatmapConventions.instruments[id].coverageByImage[0]),p=>p.heatmapConventions.extra=true]){const p=structuredClone(tiles.manifest);mutate(p);assert.throws(()=>validateManifest(p));}
});
test('S03 strict synthetic MBP contract, raw decimals and numeric level uniqueness',()=>{
 validateEvents(p02.events,p02.manifest);
 for(const mutate of [p=>delete p.manifest.bookConventions,p=>p.manifest.bookConventions.quantity='delta',p=>p.events[0].data.bids[0].price=100,p=>p.events[0].data.bids[0].quantity='0',p=>p.events[0].data.bids.push({price:'100',quantity:'2'}),p=>p.events[4].data.changes[0].side='unknown',p=>p.events[4].data.changes[0].quantity='-1',p=>p.events[4].data.changes.push({side:'bid',price:'100.00',quantity:'1'}),p=>p.events[0].data.bookSequence=0,p=>p.events[0].data.streamId='__proto__',p=>p.events[0].data.asks=null,p=>p.events[0].data.orders=[],p=>p.events[10].data.reason='']){const p=structuredClone(p02);mutate(p);assert.throws(()=>validateEvents(p.events,p.manifest));}
});
test('S02 execution schema is explicit, fixture-only and rejects precision loss or invented side',()=>{
 validateManifest(p01.manifest);validateEvents(p01.events,p01.manifest);
 for(const change of [p=>delete p.manifest.executionConventions,p=>p.events[0].data.price=100.25,p=>p.events[0].data.size='0',p=>p.events[0].data.side='inferred',p=>p.events[0].data.revision=1,p=>p.events[16].data.revision=0,p=>p.events[0].data.executionId='__proto__',p=>p.events[16].availableAt=178]){const p=structuredClone(p01);change(p);assert.throws(()=>validateEvents(p.events,p.manifest));}
 for(const change of [p=>p.manifest.executionConventions.evidence='primary-source',p=>p.manifest.executionConventions.boundary='closed',p=>p.manifest.executionConventions.widths['fixture:equity-alpha']='0',p=>delete p.manifest.executionConventions.widths['fixture:option-gamma'],p=>p.manifest.executionConventions.widths.unknown='1']){const p=structuredClone(p01);change(p);assert.throws(()=>validateManifest(p.manifest));}
});
test('S01 qualified asset-neutral identities, pinned unknown coverage and raw decimal strings',()=>{
 const before=canonical(pack);assert.deepEqual(validateManifest(pack.manifest),pack.manifest);assert.deepEqual(validateEvents(pack.events,pack.manifest),pack.events);
 const manifest=structuredClone(pack.manifest);manifest.instruments.push({id:'fixture:new-market',datasetId:'s01-new-market',referenceId:'fixture:unknown',assetClass:'new-market',label:'Extra fixture class',intervalSeconds:60});assert.equal(validateManifest(manifest).instruments.length,5);
 assert.equal(pack.events[6].data.price,'9007199254740993');assert.equal(pack.events[6].data.size,'0.00005');assert.equal(canonical(pack),before);
});
test('S01 rejects false market truth, numeric precision loss, unsupported schema and receipt disorder',()=>{
 for(const change of [p=>p.manifest.fixture=false,p=>p.manifest.source.evidence='primary-source',p=>p.manifest.calendar.coverage='complete',p=>p.manifest.schemaVersion=2,p=>p.manifest.instruments.push(p.manifest.instruments[0])]){const p=structuredClone(pack);change(p);assert.throws(()=>validateManifest(p.manifest));}
 for(const change of [p=>p.events[0].data.close=101,p=>p.events[0].data.close='bad',p=>p.events[1].availableAt=179,p=>p.events[0].sequence=2,p=>p.events[0].instrumentId='unknown',p=>p.events[0].data.high='99']){const p=structuredClone(pack);change(p);assert.throws(()=>validateEvents(p.events,p.manifest));}
});
test('S01 unsafe rendering fails visibly at the conversion boundary without rewriting raw values',()=>{
 const raw={bars:{'fixture:a':{a:{time:120,open:'9007199254740993',high:'9007199254740993',low:'9007199254740993',close:'9007199254740993',volume:'1'}}}};const before=canonical(raw);assert.throws(()=>chartBars(raw,'fixture:a'),/Unsafe/);assert.equal(canonical(raw),before);
});

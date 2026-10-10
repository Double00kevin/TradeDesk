import fs from 'node:fs/promises';
import {validateEvents,validateManifest,canonical} from '../src/history-contracts.mjs';
// Compose completed independent examples, not execution-to-book attribution or new analysis.
export async function workspaceFixture(){
 const names=['history-s01.json','footprint-p01.json','book-tiles-p02.json','mbo-p02.json'];
 const packs=await Promise.all(names.map(n=>fs.readFile(new URL('../tests/fixtures/'+n,import.meta.url),'utf8').then(JSON.parse)));
 const manifest=structuredClone(packs[0].manifest);manifest.id='workspace-fixture-v1';manifest.source={label:'SYNTHETIC WORKSPACE REPLAY: independent chart, execution, MBP and MBO examples; no trade/book linkage',evidence:'synthetic-fixture'};
 for(let i=1;i<packs.length;i++){if(canonical(packs[i].manifest.instruments)!==canonical(manifest.instruments))throw Error('Fixture instrument bindings differ');}
 manifest.instruments.forEach((row,i)=>row.datasetId='workspace-fixture-'+['equity','future','option','extension'][i]);
 manifest.executionConventions=structuredClone(packs[1].manifest.executionConventions);manifest.bookConventions=structuredClone(packs[2].manifest.bookConventions);manifest.heatmapConventions=structuredClone(packs[2].manifest.heatmapConventions);manifest.mboConventions=structuredClone(packs[3].manifest.mboConventions);
 const qualified=(i,id)=>'desk'+i+':'+id;
 for(const p of Object.values(manifest.heatmapConventions.instruments))for(const row of p.coverageByImage)row.imageId=qualified(2,row.imageId);
 const events=packs.flatMap((p,i)=>p.events.map(e=>({...structuredClone(e),id:qualified(i,e.id),fixtureOrder:i}))).sort((a,b)=>a.availableAt-b.availableAt||a.fixtureOrder-b.fixtureOrder||a.sequence-b.sequence).map(({fixtureOrder,...e},i)=>({...e,sequence:i+1}));
 validateManifest(manifest);validateEvents(events,manifest);return {manifest,events};
}

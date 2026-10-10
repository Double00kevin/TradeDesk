import test from 'node:test';import assert from 'node:assert/strict';import {readFile,writeFile,mkdir} from 'node:fs/promises';import {spawn} from 'node:child_process';import {join,resolve} from 'node:path';
import {acceptanceRoot,availablePort,launchHub,permissionArgs,seed,runPythonAcceptance} from '../scripts/browser_s00.mjs';
test('A05 Python parent, child and grandchild refuse protected IO and guard bypasses',async()=>{
 const result=await runPythonAcceptance();assert.equal(result.exitCode,0,result.output);assert.equal(result.sentinelHashesUnchanged,true);
 const proof=JSON.parse(await readFile(join(result.folder,'isolation-results.json'),'utf8'));assert.equal(proof.frames.length,3);assert.equal(new Set(proof.frames.map(f=>f.pid)).size,3);
 for(const frame of proof.frames){assert.equal(frame.marker,result.namespace);assert.equal(frame.tempInsideAcceptance,true);assert.equal(frame.descendantGuardFailureStoppedUserCode,true);assert.equal(frame.deniedSentinelOperations,42);assert.ok(frame.denials>=42);assert.equal(frame.environmentKeys.includes('S00_SYNTHETIC_SECRET'),false);}
 const expected=JSON.parse(await readFile(join(result.folder,'source-manifest.json'),'utf8'));const {createHash}=await import('node:crypto');for(const [name,hash] of Object.entries(expected))assert.equal(createHash('sha256').update(await readFile(resolve(name))).digest('hex'),hash,name);
});
test('A05 failed Python sitecustomize cannot fall through into tests or IO probes',async()=>{
 const result=await runPythonAcceptance({brokenGuard:true});assert.notEqual(result.exitCode,0);assert.match(result.output,/Acceptance guard missing: no tests or probes executed/);assert.equal(result.sentinelHashesUnchanged,true);
 await assert.rejects(readFile(join(result.folder,'isolation-results.json')),{code:'ENOENT'});
});
test('A05 filesystem permissions deny shared runtime reads/writes before hub acceptance',async()=>{
 const {folder}=await acceptanceRoot();const repo=resolve('.'),outside=join(repo,'runtime','design-review','s00-permission-sentinel-'+process.pid+'.json');await writeFile(outside,'isolated test sentinel');
 const code=`import {readFile,writeFile} from 'node:fs/promises';import assert from 'node:assert/strict';const outside=${JSON.stringify(outside)};assert.equal(process.permission.has('fs.read',outside),false);assert.equal(process.permission.has('fs.write',outside),false);await assert.rejects(readFile(outside),{code:'ERR_ACCESS_DENIED'});await assert.rejects(writeFile(outside,'changed'),{code:'ERR_ACCESS_DENIED'});console.log('DENIED both');`;
 const child=spawn(process.execPath,[...permissionArgs(folder),'--input-type=module','-e',code],{stdio:['ignore','pipe','pipe'],windowsHide:true});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);const exit=await new Promise(r=>child.on('exit',r));assert.equal(exit,0,output);assert.match(output,/DENIED both/);assert.equal(await readFile(outside,'utf8'),'isolated test sentinel');
});
test('A05 isolated hub routes, fixtures, paging, bad queries and layout round-trip',async()=>{
 const state=await acceptanceRoot();await seed(state.folder);const hub=await launchHub({...state,port:await availablePort()});const get=async path=>{const r=await fetch(hub.base+path);return {status:r.status,value:await r.json()};};
 try{
  assert.equal((await get('/api/health')).value.acceptance,true);
  const ordinary=await get('/api/instruments');assert.equal(ordinary.status,200);assert.equal(ordinary.value.records.some(r=>r.id.startsWith('fixture:')),false);assert.equal(ordinary.value.hash.length,64);
  const fixtures=await get('/api/instruments?fixtures=1&limit=2');assert.equal(fixtures.value.records.length,2);assert.equal(fixtures.value.next,2);assert.ok(fixtures.value.total>12);
  assert.equal((await get('/api/instruments?id=fixture:decimal')).value.record.fields.tick.evidence,'synthetic-fixture');
  for(const path of ['/api/instruments?id=../outside','/api/instruments?id=constructor','/api/instruments?limit=101','/api/instruments?q='+ 'x'.repeat(65),'/api/instruments?__proto__=x','/api/instruments?q=a&q=b'])assert.equal((await get(path)).status,400,path);
  assert.equal((await get('/api/instruments?id=missing')).status,404);assert.equal((await fetch(hub.base+'/api/instruments',{method:'POST'})).status,405);
  assert.equal((await get('/api/instrument-calendar?id=calendar:arca-core-examples&at=2026-11-27T18:00:00Z')).value.status,'closed');assert.equal((await get('/api/instrument-calendar?id=calendar:arca-core-examples&at=2026-12-01T16:00:00Z')).value.status,'unknown');assert.equal((await get('/api/instrument-calendar?id=calendar:arca-core-examples&at=2026-11-01T01:30:00')).status,400);
  assert.equal((await get('/api/rithmic/state')).value.reason,'S00 isolated acceptance; provider state not read');assert.equal((await get('/api/rithmic/events')).value.checkpoint,0);assert.equal((await fetch(hub.base+'/api/rithmic/stop',{method:'POST',headers:{Origin:hub.base,'Content-Type':'application/json'},body:'{}'})).status,405);assert.equal((await get('/api/diagnostics')).value.acceptance,true);
  assert.equal((await get('/api/layout')).value,null);const layout={version:1,dataset:'desk-es',timeframe:60,cursor:10,tools:[]};assert.equal((await fetch(hub.base+'/api/layout',{method:'PUT',headers:{Origin:hub.base,'Content-Type':'application/json'},body:JSON.stringify(layout)})).status,200);assert.deepEqual((await get('/api/layout')).value,layout);assert.deepEqual(JSON.parse(await readFile(join(state.folder,'layout.json'),'utf8')),layout);
  assert.equal((await get('/api/options')).value.chains.length,0);assert.equal((await get('/api/catalog')).value.tools.length,0);assert.equal((await get('/api/history?dataset=s00-unsafe')).value.bars[0].close,9007199254740992);
 }finally{hub.child.kill();await new Promise(r=>hub.child.once('exit',r));}
});
test('A05 namespace traversal and mixed namespace refused before runtime IO',async()=>{
 for(const namespace of ['../outside','s00-bad','s00-12345678901']){const child=spawn(process.execPath,['server/hub.mjs'],{env:{SystemRoot:process.env.SystemRoot,TRADEDESK_OFFLINE_ACCEPTANCE_NAMESPACE:namespace},windowsHide:true,stdio:['ignore','ignore','pipe']});let output='';child.stderr.on('data',b=>output+=b);const code=await new Promise(r=>child.once('exit',r));assert.notEqual(code,0);assert.match(output,/Invalid offline acceptance namespace/);}
});

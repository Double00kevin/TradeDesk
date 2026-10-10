import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import {join} from 'node:path';import net from 'node:net';
import {makeMirror,sampleSnapshot,publish,launchWorkspace,spawnWorkspace,stopWorkspace,availablePort} from './helpers/workspace-launch.mjs';

test('ordinary launcher stays offline; explicit shared-host exposes existing recorder APIs without starting a provider',async()=>{
 const folder=await makeMirror();await publish(folder,sampleSnapshot());
 for(const shared of [false,true]){
  const run=await launchWorkspace(folder,shared?['--shared-host']:[],{TRADEDESK_WORKSPACE_OFFLINE:shared?'1':'invalid-inherited-value'});
  try{
   const health=await (await fetch(run.base+'/api/health')).json();assert.equal(health.workspaceOffline,!shared);assert.deepEqual(health.providers,[]);
   const state=await (await fetch(run.base+'/api/rithmic/state')).json();assert.equal(state.sequence,shared?3:0);assert.equal(state.datasets.length,shared?2:0);
   const history=await fetch(run.base+'/api/rithmic/history?dataset=rithmic-nqz6');assert.equal(history.status,shared?200:404);if(shared)assert.equal((await history.json()).bars[0].volume,30);
   const root=await (await fetch(run.base+(shared?'/workspace.html':'/'))).text();assert.ok(root.includes('workspace'));
   const stop=await fetch(run.base+'/api/rithmic/stop',{method:'POST',headers:{Origin:'http://foreign.invalid','Content-Type':'application/json'},body:'{}'});assert.equal(stop.status,403);
   const localStop=await fetch(run.base+'/api/rithmic/stop',{method:'POST',headers:{Origin:run.base,'Content-Type':'application/json'},body:'{}'});assert.equal(localStop.status,shared?400:405);
   if(shared){assert.match(run.output(),/SHARED-HOST workspace READY/);assert.match(run.output(),/recorder must be started separately/);}
   else assert.match(run.output(),/OFFLINE workspace READY/);
   await assert.rejects(fs.access(join(folder,'runtime/rithmic-live/stop.json')));
   await assert.rejects(fs.access(join(folder,'runtime/rithmic-live/bin'))); // No SDK or executable exists in this mirror.
  }finally{await stopWorkspace(run);}
 }
});

test('shared mode refuses isolated acceptance/history fixtures and invalid arguments before runtime initialization',async()=>{
 const folder=await makeMirror();
 for(const [args,env,expected] of [
  [['--shared-host'],{TRADEDESK_OFFLINE_ACCEPTANCE_NAMESPACE:'s00-123'},/cannot be combined/],
  [['--shared-host'],{TRADEDESK_HISTORY_FIXTURE:'1'},/cannot be combined/],
  [['--port=80'],{},/Invalid port/],
  [['--shared-host','--shared-host'],{},/Use start-workspace/],
  [['--port=8740','--port=8741'],{},/Use start-workspace/],
  [['--unknown'],{},/Use start-workspace/]
 ]){const run=spawnWorkspace(folder,args,env);assert.notEqual(await run.exited,0);assert.match(run.output(),expected);}
 await assert.rejects(fs.access(join(folder,'runtime/workspace-fixture-v1')));
});

test('an occupied selected port is refused without replacing its listener or initializing runtime',async()=>{
 const folder=await makeMirror(),port=await availablePort(),server=net.createServer();await new Promise(r=>server.listen(port,'127.0.0.1',r));
 try{const run=spawnWorkspace(folder,['--port='+port]);assert.notEqual(await run.exited,0);assert.match(run.output(),/already in use/);assert.equal(server.listening,true);await assert.rejects(fs.access(join(folder,'runtime/workspace-fixture-v1')));}
 finally{await new Promise(r=>server.close(r));}
});

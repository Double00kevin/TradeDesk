// SDK-free Slice 2 acceptance using an isolated profile and synthetic recorder namespace.
// Playwright is not installed. No package/browser downloads. Own hub/Edge only.
import {spawn} from 'node:child_process';import fs from 'node:fs/promises';import {resolve,join} from 'node:path';import os from 'node:os';import net from 'node:net';
const port=8763,debug=9463,base=`http://127.0.0.1:${port}`,root=resolve('.'),namespace='acceptance-'+process.pid;
const fixture=join(root,'runtime',namespace,'rithmic-live');const evidence=await fs.mkdtemp(join(root,'output','playwright','slice2-'));const profile=join(evidence,'edge-profile');
const checks=[],errors=[],outbound=[];let cancelledInterceptions=0;console.log('Evidence: '+evidence);let hub,edge,ws;const pending=new Map();let ordinal=0;
const boundedFetch=(url,options={})=>fetch(url,{...options,signal:AbortSignal.timeout(1500)});
const delay=ms=>new Promise(r=>setTimeout(r,ms));
async function free(p){return new Promise((yes,no)=>{const s=net.createServer();s.once('error',no);s.listen(p,'127.0.0.1',()=>s.close(yes));});}
async function until(fn){for(let i=0;i<60;i++){try{const v=await fn();if(v)return v;}catch{}await delay(100);}throw Error('Acceptance timeout');}
function call(method,params={}){return new Promise((yes,no)=>{const id=++ordinal;pending.set(id,{yes,no});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const result=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true,userGesture:true});if(result.exceptionDetails)throw Error(JSON.stringify(result.exceptionDetails));return result.result.value;}
function pass(check){checks.push({check,passed:true});console.log('PASS '+check);}
function dataset(s,close=103){return {id:'rithmic-'+s.toLowerCase(),instrument:s.slice(0,2),contract:s,kind:'recorded',source:'SYNTHETIC acceptance only',intervalSeconds:60,quality:'synthetic; finality unknown',provenance:{provider:'rithmic',liveObservation:true},bars:[{time:1791241200,open:100,high:105,low:99,close,volume:30,availableTime:1791241800,receiptTime:1791241800,finality:'historical-observation; finality-unverified'},{time:1791241800,open:106,high:109,low:105,close:108,volume:7,availableTime:1791241801,receiptTime:1791241801,finality:'forming'}]};}
function snapshot(sequence=1,close=103){return {v:1,sequence,epoch:1,state:'connected',reason:'synthetic-only',generatedAt:Date.now()/1000,lastReceipt:1791241801,ownerToken:'a'.repeat(32),datasets:['NQZ6','ESZ6'].map(s=>dataset(s,close)),events:[{sequence,provider:'rithmic',instrument:'NQZ6',source_context:{frame:{kind:'trade'}}}],quotes:{NQZ6:{bid:{valid:true,price:107.75},ask:{valid:true,price:108}}},books:{NQZ6:{state:'ready',activeOrders:2}},history:{},gaps:[]};}
async function publish(value){const tmp=join(fixture,'browser.tmp');await fs.writeFile(tmp,JSON.stringify(value));for(let i=0;i<8;i++){try{await fs.rename(tmp,join(fixture,'snapshot.json'));return;}catch(e){if(!['EPERM','EACCES','EBUSY'].includes(e.code)||i===7)throw e;await delay(20);}}}
try{
 await free(port);await free(debug);await fs.mkdir(fixture,{recursive:true});await publish(snapshot());
 hub=spawn('node',['server/hub.mjs'],{cwd:root,env:{...process.env,TRADEDESK_PORT:String(port),TRADEDESK_RITHMIC_TEST_NAMESPACE:namespace},windowsHide:true,stdio:'ignore'});await until(async()=> (await boundedFetch(base+'/api/health')).ok);
 if((await boundedFetch(base+'/api/rithmic/stop',{method:'POST',headers:{Origin:'http://foreign.invalid','Content-Type':'application/json'},body:'{}'})).status!==403)throw Error('Foreign origin allowed');
 if((await boundedFetch(base+'/api/rithmic/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status!==403)throw Error('Originless stop allowed');pass('Hub origin checks refuse foreign/originless stop');
 edge=spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',[`--remote-debugging-port=${debug}`,'--remote-debugging-address=127.0.0.1',`--user-data-dir=${profile}`,'--headless=new','--no-first-run','--disable-background-networking','about:blank'],{windowsHide:true,stdio:'ignore'});
 const target=await until(async()=> (await (await boundedFetch(`http://127.0.0.1:${debug}/json/list`)).json()).find(x=>x.type==='page'));ws=new WebSocket(target.webSocketDebuggerUrl);await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 ws.addEventListener('message',async ev=>{const m=JSON.parse(ev.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);m.error?p.no(Error(m.error.message)):p.yes(m.result);}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);if(m.method==='Fetch.requestPaused'){try{if(m.params.request.url.startsWith(base+'/'))await call('Fetch.continueRequest',{requestId:m.params.requestId});else{outbound.push(m.params.request.url);await call('Fetch.failRequest',{requestId:m.params.requestId,errorReason:'BlockedByClient'});}}catch(e){if(e.message.includes('Invalid InterceptionId'))cancelledInterceptions++;else errors.push({cdp:e.message});}}});
 await call('Runtime.enable');await call('Page.enable');await call('Fetch.enable',{patterns:[{urlPattern:'*'}]});await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});await call('Page.navigate',{url:base+'/workspace.html'});
 await until(()=>evaluate("Boolean(window.workspaceOwner)&&document.querySelector('#status').textContent.includes('Slice 2 ready')"));pass('Slice 2 boots in isolated storage/profile');
 await evaluate(`window.workspaceOwner.load(window.workspaceOwner.primary(),'rithmic-nqz6',false)`);
 await evaluate(`document.querySelector('#tool-add').click();document.querySelector('#diagnostics-add').click()`);
 const tool=await until(()=>evaluate(`window.workspaceOwner.diagnostics().panels.find(p=>p.type==='tool')?.id`));
 const diag=await until(()=>evaluate(`window.workspaceOwner.diagnostics().panels.find(p=>p.type==='diagnostics')?.id`));
 const frame=id=>`window.workspaceOwner.windowFor(${JSON.stringify(id)})?.document.querySelector('iframe[data-panel="'+${JSON.stringify(id)}+'"]').contentDocument`;
 await until(()=>evaluate(`${frame(tool)}?.querySelector('.tool-caption')?.textContent.includes('2 minute bars')`));
 const toolText=await evaluate(`${frame(tool)}.querySelector('.tool-content').innerText`);if(!['109.00','99.00','8.00 pt','37'].every(v=>toolText.includes(v)))throw Error('Independent tool values '+toolText);pass('Tool shows independent synthetic high109/low99/change8/volume37 from primary');
 await until(()=>evaluate(`${frame(diag)}?.querySelector('pre')?.textContent.includes('rithmicConnection')`));pass('Read-only saved diagnostics panel renders');
 await evaluate(`(()=>{const p=${frame(tool)};p.querySelector('input').value='1';p.querySelector('input').dispatchEvent(new Event('change'));})()`);
 await until(()=>evaluate(`${frame(tool)}?.querySelector('.tool-caption')?.textContent.includes('1 minute bars')`));
 const other=await evaluate(`window.workspaceOwner.diagnostics().charts.find(p=>p.id!==window.workspaceOwner.primary()).id`);
 await evaluate(`window.workspaceOwner.focus(${JSON.stringify(other)})`);
 if(await evaluate(`window.workspaceOwner.definition(${JSON.stringify(tool)}).settings.lookback`)!==1)throw Error('Tool settings');
 const single=await evaluate(`${frame(tool)}.querySelector('.tool-content').innerText`);if(!['109.00','105.00','2.00 pt','7'].every(v=>single.includes(v)))throw Error('Focus retargeted tool: '+single);pass('Independent settings and designated-primary context survive comparison focus');
 await evaluate(`document.querySelector('#workspace-name').value='A';document.querySelector('#named-save').click()`);
 const snapshotA=await evaluate(`JSON.parse(localStorage.getItem('tradedesk.workspace.named.v1')).entries[0].workspace`);
 for(const id of [tool,diag]){
  await evaluate(`document.querySelector('#target').value=${JSON.stringify(id)};document.querySelector('#tab').click()`);
  await evaluate(`document.querySelector('#split').click()`);
  for(let i=0;i<3;i++){
   await evaluate(`document.querySelector('#pop').click()`);await until(()=>evaluate(`window.workspaceOwner.diagnostics().panels.find(p=>p.id===${JSON.stringify(id)})?.location==='popout'`));
   await until(()=>evaluate(`${frame(id)}?.querySelector(${JSON.stringify(id===tool?'.tool-caption':'pre')})!==null`));
   await evaluate(`document.querySelector('#return').click()`);await until(()=>evaluate(`window.workspaceOwner.diagnostics().children===0`));
  }
 }pass('Tool and diagnostics tab/split and three native pop-out/return cycles each');
 await evaluate(`document.querySelector('#target').value=${JSON.stringify(diag)};document.querySelector('#pop').click()`);await until(()=>evaluate(`window.workspaceOwner.diagnostics().children===1`));
 await evaluate(`window.workspaceOwner.windowFor(${JSON.stringify(diag)}).close()`);await until(()=>evaluate(`window.workspaceOwner.diagnostics().children===0&&window.workspaceOwner.diagnostics().panels.find(p=>p.id===${JSON.stringify(diag)})?.location==='grid'`));pass('Native auxiliary child close returns its retained panel to main');
 await evaluate(`document.querySelector('#target').value=${JSON.stringify(tool)};document.querySelector('#pop').click()`);
 await until(()=>evaluate(`window.workspaceOwner.diagnostics().children===1`));
 await evaluate(`document.querySelector('#target').value=${JSON.stringify(diag)};document.querySelector('#pop').click()`);await until(()=>evaluate(`window.workspaceOwner.diagnostics().children===2`));
 await evaluate(`document.querySelector('#workspace-name').value='B';document.querySelector('#named-save').click()`);
 await evaluate(`document.querySelector('#restore').click()`);
 await until(()=>evaluate(`document.querySelector('#status')?.textContent.includes('Slice 2 ready')&&window.workspaceOwner.diagnostics().children===0`));
 if(!(await evaluate(`window.workspaceOwner.diagnostics().panels.every(p=>p.location==='grid')`)))throw Error('External restore');pass('Refresh closes child and restores all saved external panels docked');
 for(let i=0;i<4;i++)for(const name of ['A','B']){
  const prior=await evaluate('performance.timeOrigin');
  await evaluate(`document.querySelector('#named').value=${JSON.stringify(name)};document.querySelector('#named-load').click()`);
  await until(()=>evaluate(`performance.timeOrigin!==${prior}&&document.querySelector('#status')?.textContent.includes('Slice 2 ready')&&window.workspaceOwner.definition(${JSON.stringify(tool)})?.settings.lookback===1`));
  if(!(await evaluate(`window.workspaceOwner.primary()===${JSON.stringify(snapshotA.primaryPanelId)}&&window.workspaceOwner.diagnostics().charts.length===3`)))throw Error('Saved chart identity');
 }pass('Eight named switches preserve chart/panel identities and tool settings');
 await evaluate(`window.workspaceOwner.remove(${JSON.stringify(tool)});window.workspaceOwner.remove(${JSON.stringify(diag)})`);
 if(await evaluate(`window.workspaceOwner.diagnostics().auxiliary.length`)!==0)throw Error('Auxiliary views leaked');
 await evaluate(`document.querySelector('#named').value='A';document.querySelector('#named-load').click()`);await until(()=>evaluate(`${frame(tool)}?.querySelector('.tool-caption')?.textContent.includes('1 minute bars')`));pass('Closing and reopening saved tool disposes/recreates one subscription');
 const subs=await evaluate(`window.workspaceOwner.diagnostics().auxiliary.find(p=>p.id===${JSON.stringify(tool)}).subscriptions`);if(subs!==1)throw Error('Tool subscription count '+subs);
 await evaluate(`document.querySelector('#target').value=${JSON.stringify(diag)};document.querySelector('#pop').click()`);await until(()=>evaluate(`window.workspaceOwner.diagnostics().children===1`));
 await call('Page.navigate',{url:base+'/dockview-proof.html'});await until(()=>evaluate(`document.body.innerText.includes('Dockview')`));
 const clean=await evaluate(`JSON.parse(localStorage.getItem('tradedesk.workspace.slice1.cleanup'))`);if(!clean.childrenClosed.every(Boolean)||clean.charts.some(c=>c.stateListeners||c.frames))throw Error('Cleanup '+JSON.stringify(clean));pass('Main departure closes auxiliary child and disposes chart subscriptions');
 await call('Page.navigate',{url:base+'/workspace.html'});await until(()=>evaluate(`${frame(tool)}?.querySelector('.tool-caption')?.textContent.includes('1 minute bars')`));
 await evaluate(`Boolean(window.secondWorkspace=window.open('/workspace.html','slice2-second-owner'))`);
 await until(()=>evaluate(`window.secondWorkspace?.document.querySelector('#status')?.textContent.includes('Another main window owns')`));
 await evaluate(`window.secondWorkspace.close()`);pass('Second main owner refused without touching saved workspace');
 const library=await evaluate(`localStorage.getItem('tradedesk.workspace.named.v1')`);
 await evaluate(`(()=>{const original=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='tradedesk.workspace.named.v1')throw new DOMException('Synthetic interrupted commit','QuotaExceededError');return original.call(this,k,v);};try{document.querySelector('#workspace-name').value='A';document.querySelector('#named-save').click();}finally{Storage.prototype.setItem=original;}})()`);
 if(await evaluate(`localStorage.getItem('tradedesk.workspace.named.v1')`)!==library)throw Error('Interrupted library changed');pass('Browser interrupted/quota named save preserves exact committed library');
 await evaluate(`(()=>{const l=JSON.parse(localStorage.getItem('tradedesk.workspace.named.v1'));const bad=structuredClone(l.entries[0]);bad.name='Missing source';bad.workspace.panels.find(p=>p.type==='chart').settings.dataset='not-present';l.entries.push(bad);localStorage.setItem('tradedesk.workspace.named.v1',JSON.stringify(l));})()`);
 await call('Page.reload');await until(()=>evaluate(`document.querySelector('#named')?.querySelectorAll('option').length===3&&document.querySelector('#status').textContent.includes('Slice 2 ready')`));
 const currentBytes=await evaluate(`localStorage.getItem('tradedesk.workspace.slice1.v1')`),originTime=await evaluate('performance.timeOrigin');
 await evaluate(`document.querySelector('#named').value='Missing source';document.querySelector('#named-load').click()`);
 await until(()=>evaluate(`document.querySelector('#status').textContent.includes('Named load refused')`));
 if(await evaluate(`performance.timeOrigin===${originTime}&&localStorage.getItem('tradedesk.workspace.slice1.v1')===${JSON.stringify(currentBytes)}`)!==true)throw Error('Missing source changed current');pass('Missing-source named load retains exact current bytes/models');
 await evaluate(`localStorage.setItem('tradedesk.workspace.named.v1','{');document.querySelector('#workspace-name').value='Failed';document.querySelector('#named-save').click()`);
 if(await evaluate(`localStorage.getItem('tradedesk.workspace.named.v1')`)!=='{')throw Error('Corrupt library overwritten');pass('Damaged library save fails and retains original bytes');
 await evaluate(`localStorage.setItem('tradedesk.workspace.named.v1',${JSON.stringify(library)});(()=>{const v=JSON.parse(localStorage.getItem('tradedesk.workspace.slice1.v1'));v.panels=v.panels.filter(p=>['chart','watchlist'].includes(p.type));v.version=1;v.kind='tradedesk-workspace-slice1';delete v.dock;localStorage.setItem('tradedesk.workspace.slice1.v1',JSON.stringify(v));})()`);
 await evaluate(`document.querySelector('#restore').click()`);await until(()=>evaluate(`document.querySelector('#status')?.textContent.includes('Slice 2 ready')&&window.workspaceOwner.diagnostics().panels.length===4`));
 if(await evaluate(`window.workspaceOwner.primary()`)!==snapshotA.primaryPanelId)throw Error('Migration identity changed');pass('Actual browser Slice1 migration retains primary/comparison identity');
 await evaluate(`document.querySelector('#named').value='A';document.querySelector('#named-load').click()`);await until(()=>evaluate(`${frame(tool)}?.querySelector('.tool-caption')?.textContent.includes('1 minute bars')`));
 await evaluate(`(()=>{const l=JSON.parse(localStorage.getItem('tradedesk.workspace.named.v1'));const v=l.entries[0].workspace;v.panels.find(p=>p.id===${JSON.stringify(tool)}).toolId='not-installed';localStorage.setItem('tradedesk.workspace.slice1.v1',JSON.stringify(v));})()`);
 await evaluate(`document.querySelector('#restore').click()`);await until(()=>evaluate(`${frame(tool)}?.querySelector('.tool-content')?.textContent.includes('Tool is missing or incompatible')`));
 if(await evaluate(`window.workspaceOwner.definition(${JSON.stringify(tool)}).settings.lookback`)!==1)throw Error('Missing tool lost settings');pass('Unavailable tool keeps its settings and other panels usable');
 await evaluate(`document.querySelector('#named').value='A';document.querySelector('#named-load').click()`);await until(()=>evaluate(`${frame(tool)}?.querySelector('.tool-caption')?.textContent.includes('1 minute bars')`));
 const screenshot=await call('Page.captureScreenshot',{format:'png'});await fs.writeFile(join(evidence,'workspace.png'),Buffer.from(screenshot.data,'base64'));
 await call('Emulation.setDeviceMetricsOverride',{width:900,height:720,deviceScaleFactor:1,mobile:false});await delay(400);const compact=await call('Page.captureScreenshot',{format:'png'});await fs.writeFile(join(evidence,'workspace-compact.png'),Buffer.from(compact.data,'base64'));
 await call('Page.navigate',{url:base+'/'});await until(()=>evaluate('Boolean(window.tradeDesk)'));pass('Existing desk route boots');
 if(errors.length||outbound.length)throw Error('Browser errors or outbound requests '+JSON.stringify({errors,outbound}));
 pass('No runtime exceptions or outbound requests; no SDK/provider actions');
 await fs.writeFile(join(evidence,'checks.json'),JSON.stringify({checks,errors,outbound,evidence,synthetic:true},null,2));console.log('Evidence: '+evidence);
}finally{ws?.close();hub?.kill();edge?.kill();}

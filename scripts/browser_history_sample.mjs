// Independent Edge acceptance using built-in Node CDP; no old environment or npm download.
import {pathToFileURL} from 'node:url';import {spawn} from 'node:child_process';import fs from 'node:fs/promises';import {resolve} from 'node:path';import os from 'node:os';
const root=resolve(process.env.TRADEDESK_TEST_ROOT||'.'),out=resolve(process.env.TRADEDESK_EVIDENCE||'output/history-sample');await fs.mkdir(out,{recursive:true});
const port=8751,debug=9451,base=`http://127.0.0.1:${port}`,checks=[],errors=[],outbound=[];let ws,hub,edge,sabotage=null;
const delay=ms=>new Promise(r=>setTimeout(r,ms));const profile=await fs.mkdtemp(resolve(os.tmpdir(),'tradedesk-edge-'));
async function until(fn){for(let i=0;i<100;i++){try{const v=await fn();if(v)return v;}catch{}await delay(100);}throw Error('Acceptance timeout');}
const pending=new Map();let sequence=0;function call(method,params={}){return new Promise((ok,no)=>{const id=++sequence;pending.set(id,{ok,no});ws.send(JSON.stringify({id,method,params}));});}
async function evaluate(expression){const r=await call('Runtime.evaluate',{expression,returnByValue:true,awaitPromise:true});if(r.exceptionDetails)throw Error(JSON.stringify(r.exceptionDetails));return r.result.value;}
function pass(name){checks.push({check:name,passed:true});console.log('PASS '+name);}
try{
 hub=spawn('node',['--import',pathToFileURL(resolve(root,'scripts/deny_legacy.mjs')).href,resolve(root,'server/hub.mjs')],{cwd:root,env:{...process.env,TRADEDESK_PORT:String(port)},windowsHide:true,stdio:'ignore'});
 await until(async()=> (await fetch(base+'/api/health')).ok);
 edge=spawn('C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',[`--remote-debugging-port=${debug}`,'--remote-debugging-address=127.0.0.1',`--user-data-dir=${profile}`,'--headless=new','--no-first-run','--disable-background-networking','about:blank'],{windowsHide:true,stdio:'ignore'});
 const targets=await until(async()=>{const r=await fetch(`http://127.0.0.1:${debug}/json/list`);const a=await r.json();return a.find(x=>x.type==='page');});
 ws=new WebSocket(targets.webSocketDebuggerUrl);await new Promise(r=>ws.addEventListener('open',r,{once:true}));
 ws.addEventListener('message',async ev=>{const m=JSON.parse(ev.data);if(m.id){const p=pending.get(m.id);pending.delete(m.id);if(m.error)p.no(Error(m.error.message));else p.ok(m.result);}if(m.method==='Runtime.exceptionThrown')errors.push(m.params.exceptionDetails);if(m.method==='Fetch.requestPaused'){const {requestId,request}=m.params;if(sabotage && request.url===base+'/api/history?dataset='+sabotage.id)await call('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/json'}],body:Buffer.from(JSON.stringify(sabotage)).toString('base64')});else if(request.url.startsWith(base+'/'))await call('Fetch.continueRequest',{requestId});else{outbound.push(request.url);await call('Fetch.failRequest',{requestId,errorReason:'BlockedByClient'});}}});
 await call('Runtime.enable');await call('Page.enable');await call('Fetch.enable',{patterns:[{urlPattern:'*'}]});await call('Emulation.setDeviceMetricsOverride',{width:1440,height:1000,deviceScaleFactor:1,mobile:false});await call('Page.navigate',{url:base});
 await until(()=>evaluate('Boolean(window.tradeDesk)'));
 const expected=JSON.parse(await fs.readFile(resolve(root,'runtime/history-sample/expected-values.json'),'utf8'));
 const datasets=(await (await fetch(base+'/api/datasets')).json()).filter(x=>x.id.startsWith('history-'));if(datasets.length!==4)throw Error('Expected four independent archive charts');pass('Guarded copied-workspace hub discovers four owned sample datasets');
 for(const meta of datasets){
  const d=await (await fetch(base+'/api/history?dataset='+meta.id)).json();
  await evaluate(`(()=>{let e=document.querySelector('#dataset');e.value=${JSON.stringify(d.id)};e.dispatchEvent(new Event('change'));})()`);
  await until(()=>evaluate(`document.querySelector('#contract').textContent===${JSON.stringify(d.contract)} && document.querySelector('#provenance').textContent.includes(${JSON.stringify(d.provenance.provider)})`));
  await evaluate(`(()=>{let e=document.querySelector('#cursor');e.value=${d.bars.length};e.dispatchEvent(new Event('input'));})()`);
  for(const field of ['open','high','low','close','volume']){const shown=await evaluate(`Number(document.querySelector('#bar-${field}').textContent.replaceAll(',',''))`);if(shown!==expected[d.id].last[field])throw Error('Independent OHLCV mismatch '+field);}
  const close=await evaluate("Number(document.querySelector('#bar-close').textContent.replaceAll(',',''))");if(close!==d.bars.at(-1).close)throw Error('OHLC mismatch');
  if(!(await evaluate("document.querySelector('#quality').textContent.includes('completion unverified') && document.querySelector('#time').textContent.includes('archival minute start')")))throw Error('False completion');
  await evaluate("document.querySelector('#reset').click()");await evaluate("document.querySelector('#step').click()");const cursor=await evaluate("document.querySelector('#cursor').value");if(cursor!=='2')throw Error('Replay step failed');
  if(d.provenance.provider==='rithmic'){
   const overnight=d.bars.findIndex(b=>b.time<1790256600);if(overnight<0)throw Error('No overnight observation');
   await evaluate(`(()=>{let e=document.querySelector('#cursor');e.value=${overnight+1};e.dispatchEvent(new Event('input'));})()`);
   const shown=await evaluate("Number(document.querySelector('#bar-close').textContent.replaceAll(',',''))");if(shown!==d.bars[overnight].close)throw Error('Overnight mismatch');
  }
  await evaluate(`(()=>{let e=document.querySelector('.comparison .source');e.value=${JSON.stringify(d.id)};e.dispatchEvent(new Event('change'));})()`);
  await until(()=>evaluate(`window.tradeDesk.diagnostics().desk[0].numeric.dataset===${JSON.stringify(d.id)}`));
  await evaluate(`(()=>{let e=document.querySelector('.comparison .seek');e.value=${d.bars.length};e.dispatchEvent(new Event('input'));})()`);
  if(!(await evaluate(`document.querySelector('.comparison .source').selectedOptions[0].textContent.includes(${JSON.stringify(d.provenance.provider)})`)))throw Error('Comparison provider label missing');
  const numeric=await evaluate('window.tradeDesk.diagnostics().desk[0].numeric');
  if(numeric.bar.close!==expected[d.id].last.close || numeric.bar.volume!==expected[d.id].last.volume || numeric.options.result!==null || numeric.delta.delta!==null)throw Error('Comparison truth or numeric mismatch');
  pass(`${d.contract} ${d.provenance.provider}: exact close, unknown finality, replay step${d.provenance.provider==='rithmic'?', overnight observation':''}`);
 }
 await evaluate("document.querySelector('#play').click()");await until(()=>evaluate("Number(document.querySelector('#cursor').value)>2"));await evaluate("document.querySelector('#play').click()");pass('Timed replay advances and pauses');
 const prior=await evaluate("document.querySelector('#dataset').value");sabotage=await (await fetch(base+'/api/history?dataset='+datasets[0].id)).json();delete sabotage.bars[0].finality;
 await evaluate(`(()=>{let e=document.querySelector('#dataset');e.value=${JSON.stringify(datasets[0].id)};e.dispatchEvent(new Event('change'));})()`);
 await until(()=>evaluate("document.querySelector('#save-state').textContent.includes('previous chart retained')"));
 if(await evaluate("document.querySelector('#dataset').value")!==prior)throw Error('Damaged source replaced prior chart');sabotage=null;pass('Damaged archival completion metadata refused; prior chart retained');
 let shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});await fs.writeFile(resolve(out,'desktop.png'),Buffer.from(shot.data,'base64'));
 await call('Emulation.setDeviceMetricsOverride',{width:390,height:900,deviceScaleFactor:1,mobile:true});if(!(await evaluate('document.documentElement.scrollWidth<=innerWidth')))throw Error('Mobile overflow');shot=await call('Page.captureScreenshot',{format:'png',captureBeyondViewport:true});await fs.writeFile(resolve(out,'mobile.png'),Buffer.from(shot.data,'base64'));
 if(errors.length||outbound.length)throw Error('Browser errors/outbound requests');pass('Mobile no overflow; zero page errors or outbound page requests');
}catch(e){errors.push(String(e));process.exitCode=1;console.error(e);}
finally{
 if(ws){try{await call('Browser.close');}catch{}ws.close();}if(edge)edge.kill();if(hub)hub.kill();
 await fs.writeFile(resolve(out,'acceptance.json'),JSON.stringify({checks,errors,outbound,testRoot:root,legacyGuard:true,ownHubStopRequested:true},null,2));
}

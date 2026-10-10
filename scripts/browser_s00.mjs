// Installed-tool-only S00 acceptance. Separate runtime/assets/profile; no current session access.
import fs from 'node:fs/promises';import {spawn} from 'node:child_process';import {resolve,join,dirname} from 'node:path';import {fileURLToPath,pathToFileURL} from 'node:url';import net from 'node:net';import assert from 'node:assert/strict';
const root=resolve(fileURLToPath(new URL('..',import.meta.url)));
export async function availablePort(){return new Promise((yes,no)=>{const s=net.createServer();s.on('error',no);s.listen(0,'127.0.0.1',()=>{const port=s.address().port;s.close(()=>yes(port));});});}
export async function acceptanceRoot(){const parent=join(root,'runtime','acceptance');await fs.mkdir(parent,{recursive:true});if(await fs.realpath(parent)!==parent)throw Error('Linked acceptance parent refused');for(let i=0;i<20;i++){const namespace='s00-'+String(Math.floor(1e8+Math.random()*9e8));const folder=join(parent,namespace);try{await fs.mkdir(folder);return {namespace,folder};}catch(e){if(e.code!=='EEXIST')throw e;}}throw Error('Fresh acceptance namespace unavailable');}
export function permissionArgs(folder){return ['--permission',...[join(root,'server'),join(root,'src'),join(root,'config'),join(root,'tests','fixtures'),join(root,'package.json'),folder].map(p=>'--allow-fs-read='+p),'--allow-fs-write='+folder];}
export async function launchHub({namespace,folder,port}){
 const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,PATH:dirname(process.execPath),TRADEDESK_PORT:String(port),TRADEDESK_OFFLINE_ACCEPTANCE_NAMESPACE:namespace};
 let output='';const child=spawn(process.execPath,[...permissionArgs(folder),'server/hub.mjs'],{cwd:root,env,windowsHide:true,stdio:['ignore','pipe','pipe']});child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
 let healthFailure='';const base='http://127.0.0.1:'+port;for(let i=0;i<80;i++){if(child.exitCode!=null)throw Error('Acceptance hub failed: '+output);try{const response=await fetch(base+'/api/health',{signal:AbortSignal.timeout(300)});if(response.ok)return {child,base,output:()=>output};healthFailure=response.status+' '+await response.text();}catch(e){healthFailure=String(e)+' '+String(e.cause);}await new Promise(r=>setTimeout(r,50));}child.kill();throw Error('Acceptance hub timeout: '+output+'; '+healthFailure);
}
export function fixtureDataset(id,reference,close=1.23455){return {id,instrument:'TEST',contract:'SYNTHETIC',kind:'synthetic',source:'Independent S00 synthetic fixture',intervalSeconds:60,quality:'Synthetic; no market acceptance',provenance:{s00ReferenceId:reference},bars:Array.from({length:30},(_,i)=>({time:1791466200+i*60,open:close,high:close+.0001,low:close-.0001,close,volume:10}))};}
export async function seed(folder){await fs.mkdir(join(folder,'fixtures'));for(const d of [fixtureDataset('desk-es','fixture:decimal'),fixtureDataset('desk-qqq','fixture:equity',100),fixtureDataset('s00-fractional','fixture:fractional',110.0078125),fixtureDataset('s00-unsafe','fixture:decimal',9007199254740992)])await fs.writeFile(join(folder,'fixtures',d.id+'.json'),JSON.stringify(d));}
// Python acceptance belongs here so the approved S00 runner also owns its child boundary.
// This guards trusted regression code against accidental IO; it is not a hostile-code sandbox.
const pythonGuard=String.raw`import sys, os, tempfile, subprocess, ctypes, threading, hashlib
from pathlib import Path
from urllib.parse import urlparse, unquote
ROOT=Path(__file__).resolve().parents[1]
SOURCE=ROOT/'source'
MARKER=ROOT.name
PYTHON=Path(sys.executable).resolve()
LIBRARY=Path(sys.base_prefix).resolve()
tempfile.tempdir=str(ROOT/'temp')
DENIALS=[]
CHILDREN=[]
launch=threading.local()
def lexical(value):
 if not isinstance(value,(str,bytes,os.PathLike)):return None
 text=os.fsdecode(value)
 if text.startswith('file:'):
  parsed=urlparse(text)
  if parsed.netloc not in ('','localhost'):raise PermissionError('Acceptance refuses remote SQLite URI')
  text=unquote(parsed.path)
  if len(text)>2 and text[0]=='/' and text[2]==':':text=text[1:]
 return Path(os.path.abspath(text))
def inside(p, root):return p==root or root in p.parents
def denied(reason):
 DENIALS.append(reason)
 raise PermissionError(reason)
def policy(value, write=False):
 p=lexical(value)
 if p is None:return
 if any(x.lower() in ('.env','.credentials.yaml','.aws','.ssh','credentials','secrets') or x.lower().endswith(('.pem','.key')) for x in p.parts):denied('Acceptance denies credential paths')
 # Reject outside paths before resolving links/statting their targets.
 if not inside(p,ROOT) and (write or not inside(p,LIBRARY)):denied('Acceptance denies outside IO')
 resolved=p.resolve()
 if not inside(resolved,ROOT) and (write or not inside(resolved,LIBRARY)):denied('Acceptance denies linked outside IO')
def audit(event,args):
 if event in ('socket.connect','socket.getaddrinfo','socket.sendto'):denied('Acceptance denies network')
 if event=='ctypes.dlopen':denied('Acceptance denies native DLL loading')
 if event in ('os.system','os.exec','os.posix_spawn','os.spawn'):denied('Acceptance denies unmanaged child')
 if event=='subprocess.Popen' and not getattr(launch,'allowed',False):denied('Acceptance denies unguarded subprocess')
 if event=='open':
  flags=args[2] if len(args)>2 and isinstance(args[2],int) else 0
  writing=any(c in str(args[1]) for c in 'wax+') or bool(flags&(os.O_WRONLY|os.O_RDWR|os.O_CREAT|os.O_TRUNC|os.O_APPEND))
  policy(args[0],writing)
 elif event=='sqlite3.connect':policy(args[0],True)
 elif event in ('os.mkdir','os.remove','os.rmdir','os.chmod','os.utime','os.truncate'):policy(args[0],True)
 elif event in ('os.rename','os.link','os.symlink'):
  policy(args[0],True);policy(args[1],True)
 elif event in ('os.listdir','os.scandir'):policy(args[0] or os.getcwd())
 elif event=='os.chdir':policy(args[0],True)
ALLOWED_ENV={'SYSTEMROOT','WINDIR','COMSPEC','PATH','TEMP','TMP','PYTHONPATH','PYTHONDONTWRITEBYTECODE','PYTHONNOUSERSITE'}
# Windows may supply standard profile context even with an explicit launch environment.
# Remove those keys before tests and propagate only this closed environment to descendants.
for key in list(os.environ):
 if key.upper() not in ALLOWED_ENV:del os.environ[key]
raw_popen=subprocess.Popen
class GuardedPopen(raw_popen):
 def __init__(self,args,*pos,**kw):
  if pos or kw.get('shell') or not isinstance(args,(list,tuple)) or len(args)<4:denied('Acceptance requires owned Python child arguments')
  if lexical(args[0])!=PYTHON or list(args[1:3])!=['-B','-c']:denied('Acceptance refuses interpreter/guard bypass')
  env=kw.get('env') if kw.get('env') is not None else dict(os.environ)
  if any(k.upper() not in ALLOWED_ENV for k in env) or lexical(env.get('PYTHONPATH',''))!=SOURCE or env.get('PYTHONNOUSERSITE')!='1' or env.get('PYTHONDONTWRITEBYTECODE')!='1' or lexical(env.get('TEMP',''))!=ROOT/'temp' or lexical(env.get('TMP',''))!=ROOT/'temp':denied('Acceptance refuses child environment bypass: keys='+','.join(k for k in env if k.upper() not in ALLOWED_ENV))
  policy(kw.get('cwd') or os.getcwd(),True)
  # sitecustomize errors are normally nonfatal. This handshake stops user code if it failed.
  owned=list(args);owned[3]='import sys; assert getattr(sys,"__s00_acceptance_guard__",None)=='+repr(MARKER)+';\n'+owned[3]
  kw['env']=dict(env);kw['close_fds']=True
  launch.allowed=True
  try:super().__init__(owned,**kw)
  finally:launch.allowed=False
  CHILDREN.append({'pid':self.pid,'guardMarker':MARKER,'codeSha256':hashlib.sha256(str(args[3]).encode()).hexdigest()})
subprocess.Popen=GuardedPopen
sys.addaudithook(audit)
sys.__s00_acceptance_guard__=MARKER
sys.__s00_policy__=policy
sys.__s00_denials__=DENIALS
sys.__s00_children__=CHILDREN
`;
const pythonRunner=String.raw`import sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
assert getattr(sys,'__s00_acceptance_guard__',None)==ROOT.name, 'Acceptance guard missing: no tests or probes executed'
import os, json, sqlite3, ctypes, socket, subprocess, io, unittest
SOURCE=ROOT/'source'
sentinels=json.loads((ROOT/'sentinels.json').read_text(encoding='utf8'))
def refused(fn):
 try:fn()
 except PermissionError:return
 raise AssertionError('Acceptance boundary did not refuse operation')
def probes(depth):
 count=0
 for value in sentinels['files']:
  p=Path(value)
  refused(lambda: p.read_bytes());refused(lambda: p.write_bytes(b'changed'))
  refused(lambda: sqlite3.connect(p));refused(lambda: sqlite3.connect(p.as_uri()+'?mode=ro',uri=True))
  refused(lambda: os.remove(p));refused(lambda: os.rename(p,ROOT/'moved-sentinel'))
  count+=6
 refused(lambda: os.listdir(sentinels['folder']));refused(lambda: os.mkdir(Path(sentinels['folder'])/'new'))
 refused(lambda: ctypes.WinDLL('advapi32.dll'));refused(lambda: ctypes.CDLL('crypt32.dll'));refused(lambda: ctypes.CDLL('ncrypt.dll'))
 refused(lambda: socket.getaddrinfo('s00.invalid',443))
 for flags in (['-S','-c','pass'],['-I','-c','pass'],['-E','-c','pass']):refused(lambda flags=flags: subprocess.run([sys.executable]+flags))
 refused(lambda: subprocess.run('echo bypass',shell=True))
 refused(lambda: subprocess.run([sys.executable,'-B','-c','pass'],cwd=sentinels['folder']))
 refused(lambda: subprocess.run([sys.executable,'-B','-c','pass'],env={**os.environ,'PYTHONPATH':sentinels['folder']}))
 refused(lambda: subprocess.run([sys.executable,'-B','-c','pass'],env={**os.environ,'S00_SYNTHETIC_SECRET':'must-not-inherit'}))
 # Exercise the descendant handshake directly: a failed child guard must stop user code.
 guard=SOURCE/'sitecustomize.py';saved=guard.read_bytes();marker=ROOT/('unguarded-user-code-'+str(depth))
 try:
  guard.write_text("raise RuntimeError('S00 controlled descendant guard failure')\n",encoding='utf8')
  code='from pathlib import Path;Path('+repr(str(marker))+').write_text("must not run")'
  child=subprocess.run([sys.executable,'-B','-c',code],cwd=SOURCE,capture_output=True,text=True,timeout=30)
  assert child.returncode!=0 and 'AssertionError' in child.stderr and not marker.exists()
 finally:guard.write_bytes(saved)
 # Real protected path policy is evaluated lexically; no actual read/open/DLL call is made.
 for value in sentinels['protectedPolicyPaths']:refused(lambda value=value: sys.__s00_policy__(value))
 row={'pid':os.getpid(),'marker':sys.__s00_acceptance_guard__,'depth':depth,'deniedSentinelOperations':count,'denials':len(sys.__s00_denials__),'descendantGuardFailureStoppedUserCode':True,'tempInsideAcceptance':Path(__import__('tempfile').gettempdir())==ROOT/'temp','environmentKeys':sorted(os.environ)}
 assert row['tempInsideAcceptance']
 rows=[row]
 if depth:
  code='from run_acceptance import probes;import json;print(json.dumps(probes('+str(depth-1)+')))'
  child=subprocess.run([sys.executable,'-B','-c',code],cwd=SOURCE,capture_output=True,text=True,timeout=30)
  assert child.returncode==0,child.stderr
  rows+=json.loads(child.stdout)
 return rows
def main():
 rows=probes(2)
 (ROOT/'isolation-results.json').write_text(json.dumps({'frames':rows,'sourceMirror':str(SOURCE),'outsideSentinelAccessesAccepted':0,'scope':'denied-before-backend probes and guarded trusted Python regression IO in parent, child and grandchild; not OS-wide auditing or a hostile-code sandbox'},indent=2),encoding='utf8')
 if '--suite' in sys.argv:
  out=io.StringIO();suite=unittest.defaultTestLoader.discover(str(SOURCE/'tests'),pattern='test_*.py');result=unittest.TextTestRunner(stream=out,verbosity=2).run(suite)
  (ROOT/'regression-output.txt').write_text(out.getvalue(),encoding='utf8')
  summary={'tests':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'skipped':len(result.skipped),'successful':result.wasSuccessful()}
  (ROOT/'regression-results.json').write_text(json.dumps(summary),encoding='utf8');print(json.dumps(summary))
  (ROOT/'child-launches.json').write_text(json.dumps(sys.__s00_children__,indent=2),encoding='utf8')
  if not result.wasSuccessful():print(out.getvalue()[-12000:]);return 1
 else:(ROOT/'child-launches.json').write_text(json.dumps(sys.__s00_children__,indent=2),encoding='utf8')
 return 0
if __name__=='__main__':raise SystemExit(main())
`;
export async function runPythonAcceptance({python,suite=false,brokenGuard=false}={}){
 python ||= process.env.TRADEDESK_INSTALLED_PYTHON;
 if(!python && process.platform==='win32' && process.env.USERPROFILE)python=join(process.env.USERPROFILE,'.cache','codex-runtimes','codex-primary-runtime','dependencies','python','python.exe');
 if(!python)throw Error('Set TRADEDESK_INSTALLED_PYTHON to an installed absolute interpreter path; no install fallback');
 python=await fs.realpath(python);if(!/^(?:[A-Za-z]:[\\/]|\/)/.test(python))throw Error('Explicit absolute Python path required');
 const state=await acceptanceRoot(),sentinel=await acceptanceRoot(),source=join(state.folder,'source');await fs.mkdir(source);await fs.mkdir(join(state.folder,'temp'));
 const sourceHashes={};const {createHash}=await import('node:crypto');
 const groups=[['engine',name=>name.endsWith('.py')],['scripts',name=>name.endsWith('.py')],['tests',name=>/^test_.*\.py$/.test(name)],['scripts/rithmic_bridge',name=>name==='Worker.cs'||/^Conformance.*\.cs$/.test(name)],['scripts/rithmic_plugin_probe',name=>name==='Policy.cs']];
 for(const [dir,include] of groups){await fs.mkdir(join(source,dir),{recursive:true});for(const entry of await fs.readdir(join(root,dir),{withFileTypes:true})){if(!entry.isFile()||!include(entry.name))continue;const relative=dir+'/'+entry.name;const bytes=await fs.readFile(join(root,relative));await fs.writeFile(join(source,relative),bytes);sourceHashes[relative]=createHash('sha256').update(bytes).digest('hex');}}
 const files=[];const before={};for(const name of ['provider/state.json','provider/ownership/rithmic.lock','credentials/.env','credentials/.credentials.yaml','logs/provider.log','recorder/events.sqlite','layouts/current.json']){const path=join(sentinel.folder,name);await fs.mkdir(dirname(path),{recursive:true});await fs.writeFile(path,'S00 test-owned sentinel: '+name);files.push(path);before[path]=createHash('sha256').update(await fs.readFile(path)).digest('hex');}
 await fs.writeFile(join(state.folder,'source-manifest.json'),JSON.stringify(sourceHashes,null,2));
 await fs.writeFile(join(state.folder,'sentinels.json'),JSON.stringify({folder:sentinel.folder,files,protectedPolicyPaths:['runtime/phase4/ownership/rithmic.lock','runtime/rithmic-live/snapshot.json','runtime/rithmic-conformance-diagnostics','runtime/phase4/events.sqlite','runtime/rithmic-live/events.sqlite','runtime/schwab/captures.sqlite','runtime/layout.json'].map(p=>join(root,p))}));
 await fs.writeFile(join(source,'sitecustomize.py'),brokenGuard?"raise RuntimeError('S00 controlled missing-guard startup test')\n":pythonGuard);
 await fs.writeFile(join(source,'run_acceptance.py'),pythonRunner);
 const env={SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,ComSpec:process.env.ComSpec,PATH:dirname(python),TEMP:join(state.folder,'temp'),TMP:join(state.folder,'temp'),PYTHONPATH:source,PYTHONDONTWRITEBYTECODE:'1',PYTHONNOUSERSITE:'1'};
 const child=spawn(python,['-B',join(source,'run_acceptance.py'),...(suite?['--suite']:[])],{cwd:source,env,windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
 const exitCode=await new Promise((yes,no)=>{child.once('error',no);child.once('exit',yes);});
 for(const path of files)assert.equal(createHash('sha256').update(await fs.readFile(path)).digest('hex'),before[path],'Test-owned outside sentinel changed');
 await fs.writeFile(join(state.folder,'launcher-results.json'),JSON.stringify({exitCode,sentinelNamespace:sentinel.namespace,sentinelHashesUnchanged:true,python,output},null,2));
 return {...state,exitCode,output,sourceHashes,sentinelHashesUnchanged:true};
}
async function main(){
 const state=await acceptanceRoot();const {folder}=state;console.log('S00 isolated evidence: '+folder);const port=await availablePort();const checks=[],errors=[],outbound=[],expectedErrors=[];let injectedFailure=false;let hub,context,browserProcess,browser;
 const check=(name)=>{checks.push(name);console.log('PASS '+name);};
 try{
  await seed(folder);await fs.mkdir(join(folder,'artifacts'));await fs.mkdir(join(folder,'profile'));await fs.mkdir(join(folder,'temp'));await fs.mkdir(join(folder,'profile','appdata'));await fs.mkdir(join(folder,'profile','local'));
  // Build into the isolated runtime, never overwrite the assets served by a current desk.
  await new Promise((yes,no)=>{const child=spawn(process.execPath,['node_modules/vite/bin/vite.js','build','--outDir',join(folder,'dist')],{cwd:root,windowsHide:true,stdio:['ignore','pipe','pipe']});let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);child.on('exit',code=>code===0?yes():no(Error(output)));});check('isolated production build');
  hub=await launchHub({...state,port});const health=await (await fetch(hub.base+'/api/health')).json();assert.equal(health.acceptance,true);check('permission-confined loopback hub');
  const modulePath=process.env.TRADEDESK_INSTALLED_PLAYWRIGHT;if(!modulePath)throw Error('Set TRADEDESK_INSTALLED_PLAYWRIGHT to an existing installed package; no download fallback');
  const {chromium}=await import(pathToFileURL(join(modulePath,'index.mjs')).href);
  const executable=process.env.TRADEDESK_ACCEPTANCE_BROWSER;if(!executable)throw Error('Explicit installed browser path required');await fs.access(executable);
  const browserEnv={USERNAME:process.env.USERNAME,USERDOMAIN:process.env.USERDOMAIN,SystemDrive:process.env.SystemDrive,ComSpec:process.env.ComSpec,SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,PATH:dirname(executable),USERPROFILE:process.env.USERPROFILE,APPDATA:process.env.APPDATA,LOCALAPPDATA:process.env.LOCALAPPDATA,HOMEDRIVE:process.env.HOMEDRIVE,HOMEPATH:process.env.HOMEPATH,TEMP:join(folder,'temp'),TMP:join(folder,'temp')};
  // Use the repository's explicit owned-browser/CDP pattern, with Playwright only controlling this process.
  const debugPort=await availablePort();let browserOutput='';
  browserProcess=spawn(executable,[`--remote-debugging-port=${debugPort}`,'--remote-debugging-address=127.0.0.1',`--user-data-dir=${join(folder,'profile')}`,'--headless=new',`--crash-dumps-dir=${join(folder,'artifacts')}`,'--disable-component-update','--disable-domain-reliability','--disable-client-side-phishing-detection','--disable-background-networking','--disable-sync','--disable-extensions','--no-first-run','--password-store=basic','about:blank'],{env:browserEnv,windowsHide:true,stdio:['ignore','pipe','pipe']});
  browserProcess.stdout.on('data',b=>browserOutput+=b);browserProcess.stderr.on('data',b=>browserOutput+=b);
  await fs.writeFile(join(folder,'owned-processes.json'),JSON.stringify({helper:process.pid,hub:hub.child.pid,browser:browserProcess.pid,debugPort}));
  let connected=false;for(let i=0;i<150;i++){try{if((await fetch('http://127.0.0.1:'+debugPort+'/json/version',{signal:AbortSignal.timeout(200)})).ok){connected=true;break;}}catch{}await new Promise(r=>setTimeout(r,100));}
  if(!connected)throw Error('Owned isolated browser startup timeout: '+browserOutput);
  browser=await chromium.connectOverCDP('http://127.0.0.1:'+debugPort,{timeout:15000});context=browser.contexts()[0];context.setDefaultTimeout(15000);await fs.writeFile(join(folder,'browser-version.txt'),browser.version());
  context.setDefaultTimeout(15000);context.setDefaultNavigationTimeout(15000);console.log('Browser launched with fresh profile');
  await context.route('**/*',route=>{if(new URL(route.request().url()).origin===hub.base)return route.continue();outbound.push(route.request().url());return route.abort();});
  context.on('page',p=>{p.on('pageerror',e=>errors.push(String(e)));p.on('console',m=>{if(m.type()==='error'){if(injectedFailure && /404/.test(m.text()))expectedErrors.push(m.text());else errors.push(m.text());}});});
  const page=await context.newPage();await page.setViewportSize({width:1440,height:1100});page.on('dialog',dialog=>dialog.accept());await page.goto(hub.base+'/');await page.waitForFunction(()=>window.tradeDesk);assert.match(await page.title(),/TradeDesk/);await page.locator('#chart').waitFor();check('page identity, meaningful content, no framework overlay');
  const inspector=page.locator('.instrument-inspector').first();await inspector.locator('summary').click();await inspector.getByLabel('Reference search',{exact:true}).fill('nq');await page.waitForFunction(()=>document.querySelector('.instrument-inspector select[aria-label="Inspect reference"]')?.options.length===2);await inspector.getByLabel('Inspect reference',{exact:true}).selectOption('product:nq');assert.match(await inspector.getByLabel('Reference evidence').innerText(),/primary-source/);assert.match(await inspector.getByLabel('Reference evidence').innerText(),/licensing/);check('source-backed field and unknown licence inspection');
  await inspector.getByLabel('Reference search',{exact:true}).fill('');await inspector.getByLabel('Show synthetic reference fixtures').check();await inspector.getByLabel('Inspect reference',{exact:true}).selectOption('fixture:fractional');assert.match(await inspector.getByLabel('Reference evidence').innerText(),/synthetic-fixture/);assert.match(await inspector.getByLabel('Reference evidence').innerText(),/0.0078125/);check('explicit synthetic fixture mode and fractional reference');
  await inspector.getByLabel('Inspect reference',{exact:true}).selectOption('product:spy');await inspector.getByLabel('Calendar UTC instant').fill('2026-11-27T18:00:00Z');await inspector.getByRole('button',{name:'Inspect bounded calendar'}).click();await page.waitForFunction(()=>document.querySelector('.calendar-result')?.textContent.includes('"status":"closed"'));await inspector.getByLabel('Calendar UTC instant').fill('2026-12-01T16:00:00Z');await inspector.getByRole('button',{name:'Inspect bounded calendar'}).click();await page.waitForFunction(()=>document.querySelector('.calendar-result')?.textContent.includes('"status":"unknown"'));check('bounded calendar early-close and uncovered-date states');
  await page.selectOption('#dataset','desk-es');await page.waitForFunction(()=>document.querySelector('#price')?.textContent==='1.23455');assert.match(await inspector.locator('.reference-context').innerText(),/Synthetic fixture/);check('source selection applies five-decimal display without rounding');
  await page.selectOption('#dataset','s00-fractional');await page.waitForFunction(()=>document.querySelector('#price')?.textContent==='110.0078125');check('fractional fixture chart preserves seven decimals');
  await page.selectOption('#dataset','s00-unsafe');await page.locator('#chart .price-conversion-error').waitFor({state:'visible'});assert.match(await page.locator('#chart .price-conversion-error').innerText(),/original data unchanged/);const unchanged=await (await fetch(hub.base+'/api/history?dataset=s00-unsafe')).json();assert.equal(unchanged.bars[0].close,9007199254740992);check('unsafe chart conversion visibly blocked; raw data retained');
  await page.selectOption('#dataset','desk-es');await page.waitForFunction(()=>document.querySelector('#price')?.textContent==='1.23455');await page.screenshot({path:join(folder,'artifacts','ordinary.png')});
  await inspector.getByLabel('Reference search',{exact:true}).fill('SPY');await page.reload();await page.waitForFunction(()=>window.tradeDesk);assert.equal(await page.locator('.instrument-inspector').first().getByLabel('Reference search',{exact:true}).inputValue(),'SPY');check('inspector preference reload independent of layout');
  await page.goto(hub.base+'/workspace.html');await page.waitForFunction(()=>window.workspaceOwner&&document.querySelector('#status')?.textContent.includes('Slice 2 ready'));
  const ids=await page.evaluate(()=>window.workspaceOwner.diagnostics().charts.map(c=>c.id));const primary=await page.evaluate(()=>window.workspaceOwner.primary());const frameFor=async id=>{await page.waitForFunction(id=>Boolean(document.querySelector('iframe[data-panel="'+id+'"]')?.contentDocument?.querySelector('.instrument-inspector')),id);return page.frameLocator('iframe[data-panel="'+id+'"]');};
  const primaryFrame=await frameFor(primary);await page.evaluate(({primary})=>window.workspaceOwner.load(primary,'desk-es',false),{primary});await primaryFrame.locator('.reference-context').filter({hasText:'Synthetic fixture'}).waitFor({state:'attached'});check('workspace shared formatter and inspector');
  // Failed and out-of-order real fetches exercise accepted model generation, not a fake UI handler.
  let pendingRoute;await context.route(hub.base+'/api/history?dataset=s00-fractional',r=>{pendingRoute=r;});await page.evaluate(({primary})=>{void window.workspaceOwner.load(primary,'s00-fractional',false);},{primary});for(let i=0;!pendingRoute&&i<100;i++)await new Promise(r=>setTimeout(r,20));assert.ok(pendingRoute);await page.evaluate(({primary})=>window.workspaceOwner.load(primary,'desk-qqq',false),{primary});await pendingRoute.continue();await page.waitForTimeout(150);assert.equal(await page.evaluate(({primary})=>window.workspaceOwner.model(primary).replay.state.dataset.id,{primary}),'desk-qqq');await context.unroute(hub.base+'/api/history?dataset=s00-fractional');
  injectedFailure=true;await context.route(hub.base+'/api/history?dataset=s00-fractional',r=>r.fulfill({status:404,contentType:'application/json',body:'{"error":"Synthetic failure"}'}));await page.evaluate(({primary})=>window.workspaceOwner.load(primary,'s00-fractional',false),{primary});assert.equal(await page.evaluate(({primary})=>window.workspaceOwner.model(primary).replay.state.dataset.id,{primary}),'desk-qqq');await context.unroute(hub.base+'/api/history?dataset=s00-fractional');await page.waitForTimeout(100);injectedFailure=false;check('failed/out-of-order loads retain accepted metadata binding');
  const p=await frameFor(primary);await p.locator('summary').first().click();await p.getByLabel('Reference search',{exact:true}).fill('nq');await p.getByLabel('Reference search',{exact:true}).press('Tab');assert.equal(await p.getByLabel('Show synthetic reference fixtures').evaluate(e=>e===document.activeElement),true);check('keyboard focus through new controls');
  await page.evaluate(({primary})=>{const m=window.workspaceOwner.model(primary);m.settings.drawings=[{dataset:'desk-qqq',type:'horizontal',points:[{time:1791466200,price:9007199254740992}]}];m.emit();},{primary});await p.locator('.price-conversion-error').waitFor({state:'visible'});assert.match(await p.locator('.price-conversion-error').innerText(),/blocked.*original/);check('unsafe persisted drawing visibly blocked without modifying coordinates');
  const drawing={dataset:'desk-qqq',type:'horizontal',points:[{time:1791466200,price:100.00005}]};await page.evaluate(({primary,drawing})=>{const m=window.workspaceOwner.model(primary);m.settings.drawings=[drawing];m.settings.viewMode='range';m.settings.range={from:10,to:20};m.emit();window.workspaceOwner.save();},{primary,drawing});await page.waitForTimeout(100);
  await page.locator('#workspace-name').fill('S00 acceptance');await page.click('#named-save');
  await page.selectOption('#target',primary);const popupPromise=context.waitForEvent('page');await page.click('#pop');const popup=await popupPromise;await popup.waitForLoadState();await popup.locator('iframe').waitFor();await popup.frameLocator('iframe').locator('.instrument-inspector').waitFor();await popup.screenshot({path:join(folder,'artifacts','popout.png')});await popup.reload();await page.waitForFunction(id=>Boolean(document.querySelector('iframe[data-panel="'+id+'"]')?.contentDocument?.querySelector('.instrument-inspector')),primary);await popup.close();await page.waitForFunction(()=>window.workspaceOwner.diagnostics().children===0);await frameFor(primary);assert.deepEqual(await page.evaluate(({primary})=>window.workspaceOwner.model(primary).settings.drawings,{primary}),[drawing]);const range=await page.evaluate(({primary})=>window.workspaceOwner.model(primary).settings.range,{primary});assert.ok(Math.abs(range.from-10)<.01&&Math.abs(range.to-20)<.01);check('native child inspector; child reload redocks, retaining exact drawing and range');
  await page.selectOption('#target',ids.find(id=>id!==primary));const popup2Promise=context.waitForEvent('page');await page.click('#pop');const popup2=await popup2Promise;await popup2.waitForLoadState();await page.goto(hub.base+'/dockview-proof.html');await page.waitForTimeout(150);assert.equal(popup2.isClosed(),true);check('main departure closes owned child');
  await page.goto(hub.base+'/workspace.html');await page.waitForFunction(()=>window.workspaceOwner);await page.selectOption('#named','S00 acceptance');await page.click('#named-load');await page.waitForFunction(()=>window.workspaceOwner);await page.waitForTimeout(150);assert.deepEqual(await page.evaluate(()=>window.workspaceOwner.model(window.workspaceOwner.primary()).settings.drawings),[drawing]);check('named workspace restores drawing and metadata without migration');await page.screenshot({path:join(folder,'artifacts','workspace.png')});
  // Corrupt inspector bytes remain untouched until explicit reset, independent of layout storage.
  await page.evaluate(()=>localStorage.setItem('tradedesk.s00.instrument-inspector.v1','corrupt-s00-test'));await page.reload();await page.waitForFunction(()=>window.workspaceOwner);await frameFor(await page.evaluate(()=>window.workspaceOwner.primary()));assert.equal(await page.evaluate(()=>localStorage.getItem('tradedesk.s00.instrument-inspector.v1')),'corrupt-s00-test');check('corrupt inspector preference bytes preserved');
  assert.equal(outbound.length,0);assert.deepEqual(errors,[]);check('console and outbound-request health');
 }finally{if(context){for(const page of context.pages())try{await page.screenshot({path:join(folder,'artifacts','last-page-'+Date.now()+'.png')});}catch{}await browser.close();}if(browserProcess&&browserProcess.exitCode==null){browserProcess.kill();}if(hub && hub.child.exitCode==null){const done=new Promise(r=>hub.child.once('exit',r));hub.child.kill();await done;}await fs.writeFile(join(folder,'acceptance-results.json'),JSON.stringify({checks,errors,expectedErrors,outbound,namespace:state.namespace,port,scope:'synthetic offline; isolated runtime/profile/assets; Node filesystem permission boundary'},null,2));console.log('S00 evidence: '+folder);}
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 if(process.argv[2]==='--python-regression'){const result=await runPythonAcceptance({suite:true});console.log('S00 guarded Python evidence: '+result.folder);console.log(result.output);process.exitCode=result.exitCode;}
 else await main();
}

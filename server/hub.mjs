import { createServer } from 'node:http';
import { readFile, writeFile, mkdir, rename, readdir, lstat, realpath } from 'node:fs/promises';
import { resolve, dirname, extname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { catalog, catalogRevision } from './catalog.mjs';
import { ToolStore } from './tool-store.mjs';
import { SANDBOX_HTML, SANDBOX_CSP } from './tool-sandbox.mjs';
import { syntheticDataset, validateDataset } from '../src/math.mjs';
import {readLive,liveUpdates,stopLive} from './rithmic-live.mjs';
import {createRegistry,validId} from '../src/instruments.mjs';
import {validateCalendars,calendarAt} from '../src/instrument-calendar.mjs';
import {createHash} from 'node:crypto';
import {HistoryStore,historyHash} from './history-store.mjs';
import {HISTORY_SCHEMA,fixtureDataset} from '../src/history-contracts.mjs';
import {workspaceFixture} from './workspace-fixture.mjs';
import {DeskService} from './desk/service.mjs';
import {acceptUpgrade} from './desk/ws.mjs';
import {stopDeskRecorded,validRequestId} from './desk/shutdown.mjs';
import {access} from 'node:fs/promises';
import {HubMetrics} from './desk/hub-metrics.mjs';
import {observability} from './desk/observability.mjs';
import {connectSupervisor,readRestartNotice,startupLine,crashTest} from './desk/supervised.mjs';
import {SnapshotReadModel,snapshotRoute} from './desk/snapshot.mjs';
import {WingmanViews} from './desk/wingman.mjs';
const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..');
// S00 acceptance confines every runtime read/write, including legacy layouts.
const acceptance=process.env.TRADEDESK_OFFLINE_ACCEPTANCE_NAMESPACE;
if(acceptance && !/^s00-[0-9]{1,10}$/.test(acceptance))throw Error('Invalid offline acceptance namespace');
if(acceptance && process.env.TRADEDESK_RITHMIC_TEST_NAMESPACE)throw Error('Acceptance namespaces cannot be combined');
const runtime = acceptance ? resolve(repo,'runtime','acceptance',acceptance) : resolve(repo,'runtime');
const historyFixture=process.env.TRADEDESK_HISTORY_FIXTURE;
const workspaceOffline=process.env.TRADEDESK_WORKSPACE_OFFLINE==='1';
if(process.env.TRADEDESK_WORKSPACE_OFFLINE&&!workspaceOffline)throw Error('Invalid workspace offline mode');
if(historyFixture && (historyFixture!=='1'||!acceptance))throw Error('History fixture requires an isolated acceptance namespace');
if(acceptance){
  // Refuse linked ancestors and linked files before any acceptance IO.
  // Permission-confined test processes cannot inspect the shared ancestors.
  // Their namespace must already exist and its resolved physical path must match.
  if(process.permission && await realpath(runtime)!==resolve(runtime))throw Error('Linked acceptance path refused');
  for(const path of process.permission?[runtime]:[join(repo,'runtime'),join(repo,'runtime','acceptance'),runtime]){
    try{if((await lstat(path)).isSymbolicLink() || await realpath(path)!==resolve(path))throw Error('Linked acceptance path refused');}catch(e){if(e.code!=='ENOENT')throw e;}
  }
  async function rejectLinks(path){let entries;try{entries=await readdir(path,{withFileTypes:true});}catch(e){if(e.code==='ENOENT')return;throw e;}for(const entry of entries){const child=join(path,entry.name);const stat=await lstat(child);if(stat.isSymbolicLink())throw Error('Linked acceptance content refused');if(stat.isDirectory())await rejectLinks(child);}}
  await rejectLinks(runtime);
}
const assetRoot=acceptance?join(runtime,'dist'):join(repo,'dist');
const liveNamespace=process.env.TRADEDESK_RITHMIC_TEST_NAMESPACE;
if(liveNamespace&&!/^acceptance-[0-9]{1,10}$/.test(liveNamespace))throw Error('Invalid owned acceptance namespace');
const liveRuntime=liveNamespace?join(runtime,liveNamespace):runtime;
if (runtime === repo || !runtime.startsWith(repo + sep)) throw Error('Runtime must stay inside this new repository');
const port = Number(process.env.TRADEDESK_PORT || 8740);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Invalid port');
const origin = `http://127.0.0.1:${port}`;
await mkdir(runtime, { recursive: true });
// The trading desk (live Rithmic via R|Trader Pro, simulator, recorder, replay). Disabled in
// isolated acceptance namespaces and when TRADEDESK_DESK=0.
const deskEnabled = !acceptance && !workspaceOffline && !process.env.TRADEDESK_RITHMIC_TEST_NAMESPACE && process.env.TRADEDESK_DESK !== '0';
let desk = null, deskToken = null, deskDir = null, stopping = false, shutdownId = null;
// TRADEDESK_DESK_RUNTIME (absolute) isolates desk state for automated tests and isolated hubs: the desk service, its
// control token, and the runtime tool store / catalog (runtime/tools, runtime/tool-store) all follow it, so an isolated hub
// never writes into the live runtime (residual O2). S00 acceptance namespaces keep their own confined runtime.
const deskRuntime = !acceptance && process.env.TRADEDESK_DESK_RUNTIME && resolve(process.env.TRADEDESK_DESK_RUNTIME) === process.env.TRADEDESK_DESK_RUNTIME ? process.env.TRADEDESK_DESK_RUNTIME : runtime;
if (deskEnabled) {
  const liveDir = join(runtime, 'rithmic-live');
  const ownConfig = join(liveDir, 'connection.config'), probeConfig = join(runtime, 'rithmic-plugin-probe', 'paper-plugin-candidate.config');
  const bridgeConfig = await access(ownConfig).then(() => ownConfig, () => probeConfig);
  // Alpaca's live headlines use Kevin's own keys (.env.alpaca, outside git). Only the real desk gets them: an isolated or test hub never connects.
  desk = new DeskService({ runtime: deskRuntime, bridgeExe: join(liveDir, 'bin', 'TradeDesk.RithmicBridge.exe'), bridgeConfig, alpacaKeysFile: deskRuntime === runtime ? join(repo, '.env.alpaca') : null });
  await desk.start();
  // Local control token for the launcher's graceful "stop" (file readable only by this Windows user).
  deskToken = (await import('node:crypto')).randomBytes(24).toString('hex');
  deskDir = join(deskRuntime, 'desk');
  await mkdir(deskDir, { recursive: true });
  await writeFile(join(deskRuntime, 'desk', 'control.token'), deskToken, { mode: 0o600 });
}
// TraderBot read-only desk snapshot (GET /api/desk/snapshot; docs/SNAPSHOT_API.md): a bounded whitelisted read model over
// the live desk state. Discovery on the bare URL, one explicit source-qualified market with ?market=. Never a control.
const snapshotModel = desk ? new SnapshotReadModel(desk) : null;
// The desk views of the same route (?view=…; server/desk/wingman.mjs): what an AI reader is asked about beyond one market. Read-only.
const wingmanViews = desk ? new WingmanViews({ desk }) : null;
// Read-only acceptance metrics (GET /api/desk/metrics; archive/process-2026-11/ACCEPTANCE.md): memory, post-GC heap, event-loop stalls ≥ 1 s,
// bridge heartbeat exits, recorder failures. Observes only.
const hubMetrics = new HubMetrics({ desk }).start();
// Launcher supervision (scripts/desk/supervisor.mjs): IPC to the supervisor, the restart notice, the memory guard's post-GC heap.
const supervisor = connectSupervisor({ metrics: hubMetrics });
const restartNotice = readRestartNotice();
if (desk) desk.heapAfterGc = () => hubMetrics.postGcHeap();
const fixtureDir = join(runtime, 'fixtures');
const toolDir = join(deskRuntime, 'tools'); // = the desk service's study-module folder (DeskService runtime/tools)
// Runtime tool versions (docs/TOOLS.md#store): install / update / activate / rollback / remove from the desk; every version kept.
const toolStore = new ToolStore({ runtime: deskRuntime });
const csp = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
async function datasets(includeFixture=false) {
  const all = [syntheticDataset()];
  if(includeFixture&&(historyFixture||workspaceOffline)){if(historyError)throw Error(historyError);const current=await historyStore.open();all.push(...current.manifest.instruments.map(i=>{const d=fixtureDataset(current.manifest,i);return {...d,provenance:{...d.provenance,workspaceReplay:workspaceOffline}};}));}
  let files = []; try { files = await readdir(fixtureDir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const name of files.filter(f => /^[a-z0-9-]+\.json$/.test(f))) all.push(validateDataset(JSON.parse(await readFile(join(fixtureDir, name), 'utf8'))));
  const captureDir = join(runtime, 'schwab', 'datasets');
  let captures = []; try { captures = await readdir(captureDir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const name of captures.filter(f => /^schwab-(qqq|spy)-[a-f0-9]{16}\.json$/.test(f))) {
    try { all.push(validateDataset(JSON.parse(await readFile(join(captureDir, name), 'utf8')))); }
    catch { /* A corrupt capture never prevents preserved fixtures from loading. */ }
  }
  const archiveDir = join(runtime, 'history-sample', 'datasets');
  let archives = []; try { archives = await readdir(archiveDir); } catch (e) { if (e.code !== 'ENOENT') throw e; }
  for (const name of archives.filter(f => /^history-(databento|rithmic)-(nqz6|esz6)-[a-f0-9]{16}\.json$/.test(f))) {
    try { all.push(validateDataset(JSON.parse(await readFile(join(archiveDir, name), 'utf8')))); } catch { /* damaged archive contained */ }
  }
  return all;
}
const offlineState=()=>({v:1,sequence:0,epoch:0,state:'not-started',reason:workspaceOffline?'Offline workspace; provider state not read':'S00 isolated acceptance; provider state not read',stale:true,datasets:[],events:[],quotes:{},books:{},history:{},gaps:[]});
let registry,calendars,referenceError,referenceHash;
try{
 const raw=await readFile(join(repo,'config','instruments','reference-v1.json'),'utf8');const pack=JSON.parse(raw);
 const calendarPack=JSON.parse(await readFile(join(repo,'config','instruments','calendars-v1.json'),'utf8'));
 if(acceptance||workspaceOffline){const fixture=JSON.parse(await readFile(join(repo,'tests','fixtures','instruments-s00.json'),'utf8'));pack.records.push(...fixture.records);calendarPack.calendars.push(...JSON.parse(await readFile(join(repo,'tests','fixtures','calendars-s00.json'),'utf8')).calendars);}
 registry=createRegistry(pack);calendars=validateCalendars(calendarPack);referenceHash=createHash('sha256').update(JSON.stringify({pack,calendarPack})).digest('hex');
}catch{referenceError='Reference pack unavailable or invalid; existing charts retained with legacy display';}
let historyStore,historyError;
if(historyFixture||workspaceOffline){
 try{
  const pack=workspaceOffline?await workspaceFixture():JSON.parse(await readFile(join(repo,'tests','fixtures','history-s01.json'),'utf8'));
  const referenceSources={installed:JSON.parse(await readFile(join(repo,'config','instruments','reference-v1.json'),'utf8')),fixtures:JSON.parse(await readFile(join(repo,'tests','fixtures','instruments-s00.json'),'utf8'))};
  const calendarSources={installed:JSON.parse(await readFile(join(repo,'config','instruments','calendars-v1.json'),'utf8')),fixtures:JSON.parse(await readFile(join(repo,'tests','fixtures','calendars-s00.json'),'utf8'))};
  pack.manifest.references={version:referenceSources.installed.version+' + '+referenceSources.fixtures.version,sha256:historyHash(referenceSources),coverage:'unknown-market-coverage'};
  pack.manifest.calendar={version:calendarSources.installed.version+' + '+calendarSources.fixtures.version,sha256:historyHash(calendarSources),coverage:'unknown-market-coverage'};pack.manifest.schemaHash=historyHash(HISTORY_SCHEMA);
  historyStore=new HistoryStore(join(runtime,workspaceOffline?'workspace-fixture-v1':'fixture-history'));const old=await historyStore.initialize(pack.manifest);
  if(!old.commits&&!old.warnings.length)await historyStore.append(pack.events);
  else if(old.events.length!==pack.events.length||historyHash(old.events)!==historyHash(pack.events))throw Error('Fixture journal incomplete or differs; existing history preserved');
 }catch(e){historyError=String(e);}
}
export function validateLayout(value) {
  if (!value || value.version !== 1 || typeof value.dataset !== 'string' || value.dataset.length > 80 || ![60, 300, 900].includes(value.timeframe) || !Number.isInteger(value.cursor) || value.cursor < 1 || !Array.isArray(value.tools) || value.tools.length > 12) throw Error('Invalid layout');
  if (value.desk && (JSON.stringify(value.desk).length > 20000 || !Array.isArray(value.desk.panels) || value.desk.panels.length > 2)) throw Error('Invalid desk layout');
  if(value.desk){
    if(typeof value.desk.linked!=='boolean'||!Array.isArray(value.desk.watch)||value.desk.watch.length>20||value.desk.watch.some(id=>typeof id!=='string'||!/^[a-z0-9-]{1,80}$/.test(id)))throw Error('Invalid watchlist');
    for(const panel of value.desk.panels){
      if(!/^[a-z0-9-]{1,80}$/.test(panel.dataset)||![60,300,900].includes(panel.timeframe)||!Number.isInteger(panel.cursor)||panel.cursor<1||typeof panel.overlays!=='boolean'||!Number.isFinite(panel.bucket)||panel.bucket<.25||panel.bucket>100||!Array.isArray(panel.drawings)||panel.drawings.length>100)throw Error('Invalid chart layout');
      for(const drawing of panel.drawings){if(!/^[a-z0-9-]{1,80}$/.test(drawing.dataset)||!['horizontal','trend'].includes(drawing.type)||!Array.isArray(drawing.points)||drawing.points.length!==(drawing.type==='trend'?2:1)||drawing.points.some(p=>!Number.isInteger(p.time)||!Number.isFinite(p.price))||(drawing.type==='trend'&&drawing.points[0].time===drawing.points[1].time))throw Error('Invalid drawing');}
    }
  }
  const instances = new Set();
  for (const tool of value.tools) {
    if (!/^[a-zA-Z0-9-]{1,64}$/.test(tool.instance) || instances.has(tool.instance) || !/^[a-z][a-z0-9-]{0,47}$/.test(tool.type) || !tool.settings || Array.isArray(tool.settings) || typeof tool.settings !== 'object' || JSON.stringify(tool.settings).length > 2048) throw Error('Invalid tool layout');
    instances.add(tool.instance);
    for (const [key, val] of Object.entries(tool.settings)) if (!/^[a-z][a-zA-Z0-9]{0,31}$/.test(key) || !['string', 'number', 'boolean'].includes(typeof val) || (typeof val === 'number' && !Number.isFinite(val))) throw Error('Invalid tool setting');
  }
  return value;
}
async function body(req, limit = 32768) {
  let text = ''; for await (const chunk of req) { text += chunk; if (text.length > limit) throw Error('Request too large'); } return JSON.parse(text);
}
const server = createServer(async (req, res) => {
  res.setHeader('Content-Security-Policy', csp); res.setHeader('X-Content-Type-Options', 'nosniff'); res.setHeader('Cache-Control', 'no-store');
  // Only isolated proof documents may host same-origin chart frames.
  const proofPath = req.url?.split('?')[0];
  if (['/dockview-proof.html','/proof-popout.html','/proof-chart.html','/workspace.html','/workspace-popout.html','/workspace-panel.html','/desk.html','/desk-popout.html',...(workspaceOffline||desk?['/']:[])].includes(proofPath)) res.setHeader('Content-Security-Policy', csp.replace("frame-src 'none'", "frame-src 'self'").replace("frame-ancestors 'none'", ['/proof-chart.html','/workspace-panel.html'].includes(proofPath) ? "frame-ancestors 'self'" : "frame-ancestors 'none'"));
  // JSON declares its charset: a reader that defaults an undeclared charset to Latin-1 (Windows PowerShell 5.1 Invoke-RestMethod) would otherwise mangle every non-ASCII character of the text fields.
  const send = (status, data, type = 'application/json') => { res.writeHead(status, { 'Content-Type': type === 'application/json' ? 'application/json; charset=utf-8' : type }); res.end(type === 'application/json' ? JSON.stringify(data) : data); };
  try {
    if (req.headers.host !== `127.0.0.1:${port}`) return send(400, { error: 'Invalid Host' });
    if (req.headers.origin && req.headers.origin !== origin) return send(403, { error: 'Foreign Origin refused' });
    if (req.headers['sec-fetch-site'] === 'cross-site') return send(403, { error: 'Cross-site request refused' });
    const url = new URL(req.url, origin);
    if(url.pathname==='/favicon.ico'&&req.method==='GET'){res.writeHead(204);return res.end();}
    let fixtureWorkspace=false;if((historyFixture||workspaceOffline)&&req.headers.referer){try{const ref=new URL(req.headers.referer);fixtureWorkspace=ref.origin===origin&&(ref.pathname==='/workspace.html'||workspaceOffline&&ref.pathname==='/');}catch{/* No fixture workspace context. */}}
    if(['/api/fixture-history','/api/fixture-history/seek'].includes(url.pathname)){
      if(req.method!=='GET')return send(405,{error:'Read-only fixture replay'});
      if(!historyFixture&&!workspaceOffline)return send(404,{error:'Fixture replay is opt-in and isolated'});if(historyError)return send(503,{error:historyError});
      const keys=url.pathname.endsWith('/seek')?['id','at','fromBeginning']:['id'];if([...url.searchParams.keys()].some(k=>!keys.includes(k)||url.searchParams.getAll(k).length!==1))return send(400,{error:'Invalid fixture query'});
      const current=await historyStore.open();if(url.searchParams.get('id')!==current.manifest.id)return send(404,{error:'Unknown fixture history'});
      if(!url.pathname.endsWith('/seek'))return send(200,{manifest:current.manifest,manifestHash:current.manifestHash,timeline:[...new Set(current.events.map(e=>e.availableAt))],warnings:current.warnings,status:current.status});
      if(!/^\d{1,12}$/.test(url.searchParams.get('at')||'')||url.searchParams.has('fromBeginning')&&url.searchParams.get('fromBeginning')!=='1')return send(400,{error:'Invalid availability cutoff'});
      const at=Number(url.searchParams.get('at'));if(at>(current.events.at(-1)?.availableAt??0))return send(400,{error:'Outside fixture coverage'});
      return send(200,{...await historyStore.seek(at,{fromBeginning:url.searchParams.get('fromBeginning')==='1'}),events:current.events.filter(e=>e.availableAt<=at)});
    }
    if(['/api/instruments','/api/instrument-calendar'].includes(url.pathname)){
      if(req.method!=='GET')return send(405,{error:'Read-only instrument reference'});
      if(referenceError)return send(503,{error:referenceError});
      const keys=['id','q','assetClass','venue','currency','offset','limit','fixtures','at'];
      if([...url.searchParams.keys()].some(k=>!keys.includes(k)) || [...url.searchParams.keys()].some(k=>url.searchParams.getAll(k).length!==1))return send(400,{error:'Invalid reference query'});
      const id=url.searchParams.get('id');if(id!==null&&!validId(id))return send(400,{error:'Invalid instrument ID'});
      const fixtures=url.searchParams.get('fixtures')==='1';
      if((fixtures || id?.startsWith('fixture:')) && !acceptance&&!workspaceOffline)return send(403,{error:'Test fixtures unavailable outside acceptance'});
      if(url.pathname==='/api/instrument-calendar'){
        if(!id)return send(400,{error:'Calendar ID required'});return send(200,calendarAt(calendars,id,url.searchParams.get('at')));
      }
      if(id){const record=registry.get(id);return record?send(200,{version:registry.version,hash:referenceHash,record}):send(404,{error:'Unknown instrument'});}
      const query=Object.fromEntries(['q','assetClass','venue','currency'].map(k=>[k,url.searchParams.get(k)||'']));
      if(Object.values(query).some(v=>v.length>64))return send(400,{error:'Reference filter too long'});
      const offset=url.searchParams.get('offset')||'0',limit=url.searchParams.get('limit')||'100';if(!/^\d{1,6}$/.test(offset)||!/^\d{1,3}$/.test(limit))return send(400,{error:'Invalid pagination'});
      return send(200,{...registry.search({...query,fixtures,offset:Number(offset),limit:Number(limit)}),hash:referenceHash,acceptance:Boolean(acceptance),fixturesAvailable:workspaceOffline});
    }
    if((acceptance||workspaceOffline) && url.pathname.startsWith('/api/rithmic/')){
      if(req.method!=='GET' || url.pathname==='/api/rithmic/stop')return send(405,{error:'Provider actions disabled in offline acceptance'});
      if(url.pathname==='/api/rithmic/state')return send(200,offlineState());
      if(url.pathname==='/api/rithmic/events')return send(200,{delivery:'ordered',reset:false,checkpoint:0,events:[],snapshot:offlineState()});
      return send(404,{error:'No provider history in isolated acceptance'});
    }
    if((acceptance||workspaceOffline) && url.pathname==='/api/diagnostics')return send(200,{mode:'offline',acceptance:true,liveEnabled:false,rithmicConnection:offlineState(),scope:'Only isolated fixtures; no provider/recorder/credential/log reads'});
    if(url.pathname.startsWith('/api/rithmic/')){
      if(url.pathname==='/api/rithmic/stop'){
        if(req.method!=='POST'||req.headers.origin!==origin||req.headers['content-type']!=='application/json')return send(403,{error:'Same-origin JSON POST required'});
        const value=await body(req);if(!value||Object.keys(value).length!==1||typeof value.ownerToken!=='string')return send(400,{error:'Invalid stop request'});
        return send(200,await stopLive(liveRuntime,value.ownerToken));
      }
      if(req.method!=='GET')return send(405,{error:'Read-only connection data'});
      const value=await readLive(liveRuntime);
      if(url.pathname==='/api/rithmic/state')return send(200,{...value,events:undefined});
      if(url.pathname==='/api/rithmic/events')return send(200,liveUpdates(value,Number(url.searchParams.get('after')||0)));
      if(url.pathname==='/api/rithmic/history'){
        const dataset=value.datasets.find(d=>d.id===url.searchParams.get('dataset'));
        return dataset?send(200,dataset):send(404,{error:'No recorded connection dataset'});
      }
      return send(404,{error:'Unknown connection endpoint'});
    }
    if (url.pathname === '/api/desk/shutdown') {
      if (!desk || req.method !== 'POST' || req.headers['x-tradedesk-token'] !== deskToken) return send(403, { error: 'Desk control token required' });
      // The launcher's request id (X-TradeDesk-Request) labels the shutdown result it will read (server/desk/shutdown.mjs).
      // A request during a shutdown already under way is told that shutdown's id.
      const requestId = req.headers['x-tradedesk-request'];
      if (requestId !== undefined && !validRequestId(requestId)) return send(400, { error: 'Invalid shutdown request id' });
      shutdownId ??= requestId || 'request-' + crypto.randomUUID();
      send(200, { stopping: true, requestId: shutdownId, pid: process.pid }); setTimeout(() => void stop(), 50); return;
    }
    if (url.pathname === '/api/desk/snapshot') return snapshotRoute({ req, res, url, desk, model: snapshotModel, views: wingmanViews, send });
    if (url.pathname === '/api/desk/metrics') { if (req.method !== 'GET') return send(405, { error: 'Read-only metrics' }); return send(200, { ...hubMetrics.snapshot(), snapshotApi: snapshotModel ? snapshotModel.metrics() : null }); }
    if (url.pathname === '/api/health') return send(200, { desk: Boolean(desk), mode: 'offline', providers: [], providerAccess:'Hub has no credentials/SDK; optional owned recorder is reported separately at /api/rithmic/state', pid: process.pid, runtime: acceptance?'S00 isolated acceptance':'TradeDesk runtime', acceptance:Boolean(acceptance),workspaceOffline,fixturesAvailable:workspaceOffline, apiVersion: 1 });
    if (url.pathname === '/api/diagnostics') {
      if(req.method!=='GET')return send(405,{error:'Read-only diagnostics'});
      const boundary={mode:'offline',liveEnabled:false,capabilities:{rithmic:{plants:['ticker','history'],candles:false,depth:false},schwab:{options:true,candles:true,depth:false,candleServices:['CHART_EQUITY','CHART_FUTURES'],restCandles:'equity minute only',quoteOnlyServices:['LEVELONE_EQUITIES','LEVELONE_FUTURES'],equitySchemaProfiles:['schwab_chart_equity_retained_table_54bfd8178','v2_observed_chart_equity_54bfd8178'],schemaVerification:'Current live equity layout unverified; explicit offline profile selection only'}},ownership:'Legacy ownership unknown; new-app guard only',maps:['full_45d_80','near2_40','near2_10_legacy']};
      let recorder={status:'not-run',freshness:'No recorder evidence yet'};
      try { const data=JSON.parse(await readFile(join(runtime,'phase4','diagnostics.json'),'utf8')); recorder={...data,status:data.failure?'blocked':'saved-report',reportAgeSeconds:Math.max(0,Date.now()/1000-data.generatedAt)}; }
      catch(e){if(e.code!=='ENOENT')recorder={status:'unavailable',failure:'Diagnostics report unreadable'};}
      let optionsAudit={status:'not-run'};
      try{optionsAudit=JSON.parse(await readFile(join(runtime,'phase4','options-audit.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')optionsAudit={status:'unavailable'};}
      let adapterEvidence={status:'not-run'};
      try{adapterEvidence=JSON.parse(await readFile(join(runtime,'phase4','provider-adapters.json'),'utf8'));}catch(e){if(e.code!=='ENOENT')adapterEvidence={status:'unavailable'};}
      const connection=await readLive(liveRuntime);
      return send(200,{...boundary,recorder,optionsAudit,adapterEvidence,rithmicConnection:{state:connection.state,stale:connection.stale,sequence:connection.sequence,epoch:connection.epoch,history:connection.history,books:connection.books,gaps:connection.gaps,cleanup:connection.cleanup,terminalReason:connection.terminalReason,scope:'Separate owned .NET plug-in operator; offline Protocol mock remains inert'}});
    }
    // Read-only server observability for the desk's Diagnostics panel (docs/WORKSPACE.md#diagnostics): memory, event-loop delay,
    // stall watch, source health and the redacted tail of runtime/desk/server.log; GET only.
    if (url.pathname === '/api/desk/observability') {
      if (req.method !== 'GET') return send(405, { error: 'Read-only diagnostics' });
      if (!desk) return send(404, { error: 'The desk is not running in this hub' });
      return send(200, { ...(await observability({ desk, deskDir, metrics: hubMetrics })), supervision: { supervised: supervisor.supervised, restart: restartNotice } });
    }
    if (url.pathname === '/api/datasets') return send(200, (await datasets(fixtureWorkspace)).map(({ bars, ...meta }) => ({ ...meta, count: bars.length })));
    if (url.pathname === '/api/options') { try { const data=JSON.parse(await readFile(join(runtime, 'options', 'chains.json'), 'utf8'));try{const inputs=JSON.parse(await readFile(join(runtime,'options','projection-inputs.json'),'utf8'));for(const chain of data.chains){chain.projectionInputs=inputs.rows.find(row=>row.id===chain.id);chain.projectionMethod=inputs.method;chain.quoteTimestamp=inputs.quoteTimestamp;}}catch(e){if(e.code!=='ENOENT')throw e;}return send(200,data); } catch(e) { if(e.code==='ENOENT') return send(200,{chains:[]}); throw e; } }
    if (url.pathname === '/api/history') { const data = (await datasets(fixtureWorkspace)).find(d => d.id === url.searchParams.get('dataset')); return data ? send(200, data) : send(404, { error: 'Unknown dataset' }); }
    if (url.pathname === '/api/catalog') return send(200, await catalog(toolDir));
    if (url.pathname === '/api/catalog/revision') return send(200, { revision: await catalogRevision(toolDir) });
    // Tool versions (docs/TOOLS.md#store). Reads: GET /api/tools. Changes: same-origin POST with X-TradeDesk-Tools: 1, JSON only.
    if (url.pathname === '/api/tools') return req.method === 'GET' ? send(200, await toolStore.list()) : send(405, { error: 'Method refused' });
    if (url.pathname.startsWith('/api/tools/')) {
      if (req.method !== 'POST') return send(405, { error: 'Method refused' });
      if (req.headers.origin !== origin || req.headers['x-tradedesk-tools'] !== '1') return send(403, { error: 'Same-origin desk request required' });
      if (!/^application\/json\b/.test(String(req.headers['content-type'] || ''))) return send(415, { error: 'JSON required' });
      const action = url.pathname.slice('/api/tools/'.length), b = await body(req, 2 * 1024 * 1024);
      const tool = action === 'install' ? await toolStore.install(b.id, { manifest: b.manifest, bundle: b.bundle, trust: b.trust, how: 'desk' })
        : action === 'activate' ? await toolStore.activate(b.id, b.version)
        : action === 'rollback' ? await toolStore.rollback(b.id)
        : action === 'remove' ? await toolStore.remove(b.id) : null;
      if (!tool) return send(404, { error: 'Unknown tool action' });
      return send(200, { ok: true, tool, revision: await catalogRevision(toolDir) });
    }
    if (url.pathname === '/api/layouts') {
      const folder=join(runtime,'layouts');await mkdir(folder,{recursive:true});const name=url.searchParams.get('name');
      if(!name&&req.method==='GET') return send(200,(await readdir(folder)).filter(n=>/^[a-zA-Z0-9 _-]{1,48}\.json$/.test(n)).map(n=>n.slice(0,-5)));
      if(!name||!/^[a-zA-Z0-9 _-]{1,48}$/.test(name))return send(400,{error:'Invalid layout name'});
      const path=join(folder,name+'.json');
      if(req.method==='GET')return send(200,validateLayout(JSON.parse(await readFile(path,'utf8'))));
      if(req.method==='PUT'){if(req.headers.origin!==origin)return send(403,{error:'Same-origin required'});const value=validateLayout(await body(req));const temporary=path+'.'+crypto.randomUUID()+'.tmp';await writeFile(temporary,JSON.stringify(value,null,2));await rename(temporary,path);return send(200,{saved:true});}
      return send(405,{error:'Method refused'});
    }
    if (url.pathname === '/api/layout') {
      const path = join(runtime, fixtureWorkspace&&req.method==='GET'&&(!workspaceOffline||acceptance)?'fixture-workspace-layout.json':'layout.json');
      if (req.method === 'GET') { try { return send(200, validateLayout(JSON.parse(await readFile(path, 'utf8')))); } catch (e) { if (e.code === 'ENOENT') return send(200, null); throw e; } }
      if (req.method === 'PUT') {
        if (req.headers.origin !== origin) return send(403, { error: 'Same-origin layout write required' });
        const value = validateLayout(await body(req)); const temporary = path + '.' + crypto.randomUUID() + '.tmp';
        await writeFile(temporary, JSON.stringify(value, null, 2)); await rename(temporary, path); return send(200, { saved: true });
      }
      return send(405, { error: 'Method refused' });
    }
    if (req.method !== 'GET') return send(405, { error: 'Read-only route' });
    if (url.pathname === '/tool-sandbox.html') { res.setHeader('Content-Security-Policy', SANDBOX_CSP); return send(200, SANDBOX_HTML, 'text/html'); }
    if (url.pathname.startsWith('/tools/')) {
      const match = /^\/tools\/([a-z][a-z0-9-]{0,47})\/bundle\.js$/.exec(url.pathname);
      if (!match) return send(404, { error: 'Unknown tool asset' });
      const entry = (await catalog(toolDir)).tools.find(m => m.id === match[1]);
      if (!entry || url.searchParams.get('sha') !== entry.sha256) return send(409, { error: 'Tool changed; refresh catalog' });
      // An untrusted tool runs only in the sandbox frame (it receives the text over its port), never as a desk-page script.
      if (entry.trust === 'untrusted' && req.headers['sec-fetch-dest'] === 'script') return send(403, { error: 'Untrusted tool: runs sandboxed only' });
      const bytes = await readFile(join(toolDir, entry.id, entry.entry));
      return send(200, bytes, 'text/javascript');
    }
    const relative = url.pathname === '/' ? (desk ? 'desk.html' : workspaceOffline?'workspace.html':'index.html') : decodeURIComponent(url.pathname).slice(1);
    const root = assetRoot, asset = resolve(root, relative);
    if (!asset.startsWith(root + sep)) return send(403, { error: 'Path refused' });
    return send(200, await readFile(asset), mime[extname(asset)] || 'application/octet-stream');
  } catch (e) { return send(e.code === 'ENOENT' ? 404 : 400, { error: e.code === 'ENOENT' ? 'File unavailable' : e.message }); }
});
server.on('upgrade',(req,socket)=>{
  // Desk live stream: same-origin WebSocket only, loopback host only.
  if(!desk||req.url!=='/ws'||req.headers.host!==`127.0.0.1:${port}`){socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');socket.destroy();return;}
  const ws=acceptUpgrade(req,socket,{origin});if(ws)desk.attach(ws);
});
await new Promise((yes,no)=>{server.once('error',no);server.listen(port, '127.0.0.1', () => {console.log(desk?`TradeDesk ${origin} PID ${process.pid}; desk ready`:`TradeDesk OFFLINE ${origin} PID ${process.pid}; live transports disabled`);yes();});});
console.log(startupLine());
if (restartNotice) console.log('[hub] ' + restartNotice.text + (restartNotice.restarts ? '; restart ' + restartNotice.restarts + ' this hour' : ''));
supervisor.ready();
if (process.env.TRADEDESK_CRASH_TEST) crashTest(process.env.TRADEDESK_CRASH_TEST);
// The desk's actual shutdown outcome is recorded for the launcher (runtime/desk/shutdown-result.json); a failed desk
// stop is no longer swallowed: it is logged, recorded and gives exit code 1.
async function stop() {
  if(stopping)return;stopping=true;hubMetrics.stop();wingmanViews?.stop();shutdownId??='signal-'+crypto.randomUUID();const id=shutdownId;supervisor.stopping(id); // a requested stop: the supervisor does not restart
  let code=0;
  if(desk){const result=await stopDeskRecorded({desk,dir:deskDir,requestId:id});if(!result.ok){code=1;console.error('[desk] stopped with errors: '+result.errors.join('; '));}}
  server.close(() => process.exit(code)); setTimeout(()=>process.exit(code),20000).unref();
}
process.on('SIGINT', () => void stop()); process.on('SIGTERM', () => void stop());

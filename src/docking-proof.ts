import { createDockview, themeDark, type GroupPanelPartInitParameters, type DockviewApi } from 'dockview-core';
import { Replay } from './replay';
import type { Dataset } from './contracts';
import { validateDataset } from './math.mjs';
import { PROOF_KEY, PANEL_IDS, validateProofWorkspace, dockedRestore, writeProofCleanup } from './proof-workspace.mjs';
import './proof.css';

type Model = { replay: Replay; viewMode:'fit'|'range'; range?: {from:number;to:number}; views: Map<string, { dispose(): void; metrics(): unknown }>; };
let api: DockviewApi, dead = false, ready = false, blockedNext = false, ownsWorkspace = false;
const models = new Map<string, Model>(); const children = new Set<Window>();
let ownerRelease: () => void = () => {}; let disposals = 0, registrations = 0, restoring = false;
const root = document.querySelector<HTMLDivElement>('#proof')!;
root.innerHTML = `<header class="proof-header"><h1>Offline docking proof</h1><a href="/">Current desk</a><button id="save-proof">Save workspace</button><button id="restore-proof">Restore saved</button><button id="reset-proof">Default arrangement</button><button id="tab-proof">Tab charts</button><button id="split-proof">Split charts</button><button id="resize-proof">Resize chart A</button><button id="pop-a">Pop out A</button><button id="pop-b">Pop out B</button><button id="return-proof">Return windows</button><button id="focus-proof">Focus next panel</button><button id="block-proof">Simulate next popup blocked</button></header><p class="proof-note">Dockview free MIT core 8.4.0 • Lightweight Charts 5.2.0 • saved/synthetic data only • full desk integration unapproved</p><div id="proof-status" class="proof-status" role="status">Loading local fixtures…</div><div id="proof-dock" class="proof-dock"></div><details><summary>Proof lifecycle diagnostics</summary><pre id="proof-diagnostics"></pre></details>`;
const status = (text: string) => { document.querySelector('#proof-status')!.textContent = text; };
const button = (id: string, action: () => unknown) => { document.querySelector<HTMLButtonElement>('#' + id)!.onclick = () => { try { Promise.resolve(action()).catch(e => status(String(e))); } catch(e) { status(String(e)); } }; };
const diagnostics = () => ({ owner: 'one main page', controllers: models.size, views: [...models].map(([id,m]) => ({ id, replay: m.replay.diagnostics(), frames: m.views.size, metrics: [...m.views.values()].map(v => v.metrics()) })), registrations, disposals, children: [...children].filter(w => !w.closed).length, panels: api?.panels.map(p => ({ id:p.id, visible:p.api.isVisible, location:p.api.location.type })), layout:api?.toJSON(), dead });
const updateDiagnostics = () => { document.querySelector('#proof-diagnostics')!.textContent = JSON.stringify(diagnostics(), null, 2); };
function snapshot() {
  for(const m of models.values())if(m.viewMode==='range')for(const view of m.views.values()){const v=view.metrics() as {initialized:boolean;width:number;height:number;paneWidth:number;range?:{from:number;to:number}};if(v.initialized&&v.width>0&&v.height>0&&v.paneWidth>0&&v.range)m.range={...v.range};}
  return validateProofWorkspace({ version:1, library:'dockview-core@8.4.0', dock:api.toJSON(), settings:Object.fromEntries([...models].map(([id,m]) => [id,{dataset:m.replay.state.dataset.id,timeframe:m.replay.state.timeframe,cursor:m.replay.state.cursor,viewMode:m.viewMode,...(m.viewMode==='range'&&m.range?{range:m.range}:{})}])) });
}
function save() { if (!ready || dead || restoring) return; try { localStorage.setItem(PROOF_KEY, JSON.stringify(snapshot())); status('Proof workspace saved separately; pop-outs restore docked until you explicitly reopen them.'); } catch(e) { status('Workspace not saved: '+String(e)); } updateDiagnostics(); }
function defaultPanels() {
  api.clear();
  api.addPanel({id:'chart-a',component:'chart',title:'Chart A'});
  api.addPanel({id:'chart-b',component:'chart',title:'Chart B',position:{referencePanel:'chart-a',direction:'right'}});
  api.addPanel({id:'watch',component:'watch',title:'Watchlist',position:{referencePanel:'chart-b',direction:'right'},initialWidth:220});
}
function returnPanel(id:string) { const panel=api.getPanel(id); if (!panel) return; const target=api.panels.find(p=>p.id!==id&&p.api.location.type==='grid'); panel.api.moveTo({group:target?.group,position:'right'}); save(); }
function focusPanel(id:string){const panel=api.getPanel(id);if(!panel)return;panel.api.setActive();const frame=panel.view.content.element.querySelector('iframe');if(frame)frame.contentDocument?.querySelector<HTMLElement>('select,button')?.focus();else panel.view.content.element.querySelector<HTMLElement>('button')?.focus();}
async function pop(id:string) {
  const panel=api.getPanel(id); if(!panel) { status('Panel missing; restore the default arrangement.'); return; }
  if(blockedNext) { blockedNext=false; status('Simulated popup blocked: panel retained; click Pop out again to retry.'); return; }
  const opened=await api.addPopoutGroup(panel,{popoutUrl:'/proof-popout.html',position:{left:80,top:80,width:900,height:650},onDidOpen:e=>{children.add(e.window);},onWillClose:e=>{children.delete(e.window);}});
  if(!opened) status('Popup blocked/unavailable: panel retained; allow this local popup and retry.'); else save();
  updateDiagnostics();
}
function renderer(component:string) {
  const element=document.createElement('div'); element.className='proof-renderer'; let off=()=>{}, subscriptions:{dispose():void}[]=[]; let chartFrame:HTMLIFrameElement|undefined;
  return { element,
    init(params:GroupPanelPartInitParameters) {
      if(component==='chart') {
        const frame=document.createElement('iframe'); frame.title=params.api.id==='chart-a'?'Offline chart A':'Offline chart B'; frame.dataset.panel=params.api.id;
        frame.src='/proof-chart.html?panel='+params.api.id; element.append(frame);
        chartFrame=frame;
        // Cross-document adoption recreates the iframe document, never an opener-realm chart.
        subscriptions.push(params.api.onDidLocationChange(()=>{ frame.src='/proof-chart.html?panel='+params.api.id+'&mount='+crypto.randomUUID(); }));
      } else {
        element.className+=' proof-watch'; const heading=document.createElement('h2');heading.textContent='Replay watchlist';element.append(heading);
        for(const [id,m] of models) {const b=document.createElement('button'); b.textContent='Focus '+id+' '+m.replay.state.dataset.instrument; b.onclick=()=>focusPanel(id);element.append(b);}
        const text=document.createElement('pre');element.append(text);
        const render=()=>{text.textContent=[...models].map(([id,m])=>`${id}: ${m.replay.state.dataset.instrument} ${m.replay.state.cursor}/${m.replay.state.dataset.bars.length} • ${m.replay.state.timeframe}s\n${m.replay.state.dataset.kind} / ${m.replay.state.dataset.source}\nCompletion unverified; no live freshness`).join('\n\n');};
        const offs=[...models.values()].map(m=>m.replay.subscribe(render));off=()=>offs.forEach(f=>f());
      }
    }, dispose(){(chartFrame?.contentWindow as (Window & {proofChartDispose?:()=>void}) | null)?.proofChartDispose?.();off();subscriptions.forEach(s=>s.dispose());element.replaceChildren();} };
}
async function boot() {
  const health=await fetch('/api/health').then(r=>r.json());if(health.mode!=='offline'||health.providers.length)throw Error('Proof requires offline hub');
  const metas:Omit<Dataset,'bars'>[]=await fetch('/api/datasets').then(r=>r.json());
  let stored:any=null, recovery='';try {const raw=localStorage.getItem(PROOF_KEY);if(raw)stored=validateProofWorkspace(JSON.parse(raw));}catch(e){recovery='Invalid/old/missing-panel workspace withheld; default arrangement recovered. ';}
  for(const [i,id] of ['chart-a','chart-b'].entries()) {
    const wanted=stored?.settings[id]; const chosen=metas.find(m=>m.id===wanted?.dataset)||metas.find(m=>m.instrument===(i?'ES':'NQ')&&m.kind==='recorded')||metas[0];
    if(!chosen)throw Error('No offline dataset available'); if(wanted&&chosen.id!==wanted.dataset)recovery+='Saved dataset missing; local source fallback disclosed. ';
    const data=validateDataset(await fetch('/api/history?dataset='+encodeURIComponent(chosen.id)).then(r=>r.json())) as Dataset;
    const replay=new Replay(data);if(wanted){replay.state.timeframe=wanted.timeframe;replay.seek(Math.min(wanted.cursor,data.bars.length));}
    models.set(id,{replay,viewMode:wanted?.viewMode||(wanted?.range?'range':'fit'),range:wanted?.range,views:new Map()});
  }
  api=createDockview(document.querySelector<HTMLElement>('#proof-dock')!,{theme:themeDark,defaultRenderer:'always',popoutUrl:'/proof-popout.html',createComponent:o=>renderer(o.name)});
  if(stored){try {const restored=dockedRestore(stored);api.fromJSON(restored.dock);recovery+=`Restored workspace; ${restored.pendingWindows} saved pop-out(s) docked safely. Click Pop out to reopen. `;}catch(e){defaultPanels();recovery+='Layout restore failed; defaults recovered. ';}}else defaultPanels();
  Object.assign(window,{proofOwner:{model:(id:string)=>models.get(id),windowFor:(id:string)=>api.getPanel(id)?.api.getWindow(),returnPanel,save,diagnostics,register:(id:string,token:string,view:{dispose():void;metrics():unknown})=>{const m=models.get(id);if(!m||dead)throw Error('Owner unavailable');for(const old of m.views.values())old.dispose();m.views.clear();m.views.set(token,view);registrations++;updateDiagnostics();return()=>{if(m.views.get(token)===view){m.views.delete(token);disposals++;updateDiagnostics();}};}}});
  ready=true;status(recovery||'Offline proof ready. Drag tabs/splitters or use the visible keyboard-accessible controls.');
  api.onDidLayoutChange(()=>{if(!restoring)save();});api.onDidRemovePanel(e=>{models.get(e.id)?.replay.pause();});api.onDidOpenPopoutWindowFail(()=>status('Popup blocked/unavailable; panel remains recoverable in the main workspace.'));
  button('save-proof',save);button('restore-proof',()=>{saveOnExit=false;location.reload();});button('reset-proof',()=>{defaultPanels();save();});
  button('tab-proof',()=>{const a=api.getPanel('chart-a')!,b=api.getPanel('chart-b')!;b.api.moveTo({group:a.group,position:'center'});save();});
  button('split-proof',()=>{api.getPanel('chart-b')!.api.moveTo({group:api.getPanel('chart-a')!.group,position:'right'});save();});
  button('resize-proof',()=>{api.getPanel('chart-a')!.api.setSize({width:420});save();});
  button('pop-a',()=>pop('chart-a'));button('pop-b',()=>pop('chart-b'));button('return-proof',()=>{for(const id of PANEL_IDS)if(api.getPanel(id)?.api.location.type==='popout')returnPanel(id);});
  button('focus-proof',()=>{api.activateNext({includePanel:true});if(api.activePanel)focusPanel(api.activePanel.id);});
  button('block-proof',()=>{blockedNext=true;status('Next explicit pop-out will simulate a blocked browser popup; no panel is moved.');});
  updateDiagnostics();
}
let saveOnExit=true;
function dispose(){if(dead)return;if(saveOnExit)save();dead=true;restoring=true;const priorChildren=[...children];for(const w of priorChildren)if(!w.closed)w.close();children.clear();api?.dispose();for(const m of models.values()){for(const v of m.views.values())v.dispose();m.views.clear();m.replay.dispose();}try{writeProofCleanup(ownsWorkspace,localStorage,()=>({childrenClosed:priorChildren.map(w=>w.closed),controllers:[...models].map(([id,m])=>({id,...m.replay.diagnostics(),frames:m.views.size})),registrations,disposals}));}catch{}ownerRelease();}
window.addEventListener('pagehide',dispose);
if(location.hostname!=='127.0.0.1')status('Proof refused: loopback host required.');
else if(!navigator.locks)status('Proof requires browser Web Locks to enforce one workspace owner.');
else void navigator.locks.request('tradedesk-dockview-proof-owner',{ifAvailable:true},async lock=>{if(!lock){status('Another proof window owns this workspace. Close it, then reload.');return;}ownsWorkspace=true;try{await boot();await new Promise<void>(resolve=>{ownerRelease=resolve;});}catch(e){status('Proof unavailable: '+String(e));dispose();}});

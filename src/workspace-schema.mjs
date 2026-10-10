// Versioned workspace contract. Keep the Slice 1 storage key/lock for owner compatibility.
export const WORKSPACE_KEY='tradedesk.workspace.slice1.v1';
export const CLEANUP_KEY='tradedesk.workspace.slice1.cleanup';
const idPattern=/^[a-zA-Z0-9-]{1,80}$/;
const datasetPattern=/^[a-z0-9-]{1,80}$/;
const fail=()=>{throw Error('Invalid or unsupported workspace');};
export function validateChartSettings(p){
 if(p?.view!==undefined&&!['auto','chart','footprint','ladder','heatmap','mbo'].includes(p.view))fail();
 if(p?.historyReplay!==undefined){const r=p.historyReplay;if(!r||typeof r.id!=='string'||!/^[a-z][a-z0-9:._-]{0,127}$/.test(r.id)||!Number.isSafeInteger(r.cutoff)||r.cutoff<0||typeof r.manifestHash!=='string'||!/^[a-f0-9]{64}$/.test(r.manifestHash)||Object.keys(r).some(k=>!['id','cutoff','manifestHash'].includes(k)))fail();}
 if(p?.heatmapConfigs!==undefined){if(!p.heatmapConfigs||Array.isArray(p.heatmapConfigs)||typeof p.heatmapConfigs!=='object'||Object.keys(p.heatmapConfigs).length>32)fail();for(const [key,c] of Object.entries(p.heatmapConfigs)){if(!/^[a-f0-9]{64}:[a-z][a-z0-9:._-]{0,127}$/.test(key)||!c||Object.keys(c).some(k=>!['bucketSeconds','width','intensityCap'].includes(k))||!Number.isSafeInteger(c.bucketSeconds)||c.bucketSeconds<1||c.bucketSeconds>86400||typeof c.width!=='string'||!/^\d+(?:\.\d+)?$/.test(c.width)||!/[1-9]/.test(c.width)||typeof c.intensityCap!=='string'||!/^\d+(?:\.\d+)?$/.test(c.intensityCap)||!/[1-9]/.test(c.intensityCap))fail();}}
 if(!p||typeof p.dataset!=='string'||!datasetPattern.test(p.dataset)||![60,300,900].includes(p.timeframe)||!Number.isInteger(p.cursor)||p.cursor<1||p.cursor>10000000||typeof p.overlays!=='boolean'||!Number.isFinite(p.bucket)||p.bucket<.25||p.bucket>100||!Array.isArray(p.drawings)||p.drawings.length>100)fail();
 if(!['fit','range'].includes(p.viewMode)||p.viewMode==='fit'&&p.range||p.viewMode==='range'&&(!p.range||!Number.isFinite(p.range.from)||!Number.isFinite(p.range.to)||p.range.from>=p.range.to||Math.abs(p.range.from)>10000000||Math.abs(p.range.to)>10000000))fail();
 for(const d of p.drawings)if(!d||typeof d.dataset!=='string'||!datasetPattern.test(d.dataset)||!['horizontal','trend'].includes(d.type)||!Array.isArray(d.points)||d.points.length!==(d.type==='trend'?2:1)||d.points.some(v=>!Number.isInteger(v.time)||!Number.isFinite(v.price))||d.type==='trend'&&d.points[0].time===d.points[1].time)fail();
 return p;
}
export function validateWorkspace(v){
 const legacy=v?.version===1&&v?.kind==='tradedesk-workspace-slice1';
 if(!v||!legacy&&!(v.version===2&&v.kind==='tradedesk-workspace')||JSON.stringify(v).length>200000||!Array.isArray(v.panels)||v.panels.length<2||v.panels.length>(legacy?4:17)||typeof v.linked!=='boolean'||!Array.isArray(v.watch)||v.watch.length>20||v.watch.some(id=>typeof id!=='string'||!datasetPattern.test(id)))fail();
 const ids=new Set(), charts=[];let watches=0;
 let tools=0,diagnostics=0,analyses=0;
 for(const p of v.panels){if(!p||typeof p.id!=='string'||!idPattern.test(p.id)||ids.has(p.id)||!(legacy?['chart','watchlist']:['chart','analysis','watchlist','tool','diagnostics']).includes(p.type))fail();ids.add(p.id);if(p.type==='chart'){validateChartSettings(p.settings);charts.push(p);}else if(p.type==='analysis'){analyses++;validateChartSettings(p.settings);if(!['footprint','ladder','heatmap','mbo'].includes(p.settings.view))fail();}else if(p.type==='watchlist'){watches++;if(p.settings!==undefined)fail();}else if(p.type==='diagnostics'){diagnostics++;if(p.settings!==undefined)fail();}else{tools++;validateTool(p);}}
 if(tools+analyses>12||diagnostics>1)fail();
 if(v.windows!==undefined){if(legacy||!Array.isArray(v.windows)||v.windows.length>17)fail();const seen=new Set();for(const w of v.windows){if(!w||!ids.has(w.id)||seen.has(w.id)||Object.keys(w).some(k=>!['id','position'].includes(k)))fail();seen.add(w.id);const p=w.position;if(!p||Object.keys(p).length!==4||!['left','top','width','height'].every(k=>Number.isFinite(p[k])&&Math.abs(p[k])<=100000)||p.width<=0||p.height<=0)fail();}}
 if(watches!==1||charts.length<1||charts.length>3||!charts.some(p=>p.id===v.primaryPanelId)||v.contextPanelId!==v.primaryPanelId)fail();
 if(v.dock)validateDock(v.dock,v.panels);
 return v;
}
export function validateDock(d,panels){
 const ids=new Set(panels.map(p=>p.id)),seen=new Set(),groups=new Set();let nodes=0;
 if(!d||!d.panels||Object.keys(d.panels).length!==ids.size||d.edgeGroups)fail();
 for(const p of panels)if(d.panels[p.id]?.id!==p.id||d.panels[p.id]?.contentComponent!==p.type||d.panels[p.id]?.params||d.panels[p.id]?.tabComponent)fail();
 const group=g=>{if(!g||typeof g.id!=='string'||!idPattern.test(g.id)||groups.has(g.id)||!Array.isArray(g.views)||g.views.length>17||g.tabGroups)fail();groups.add(g.id);for(const id of g.views){if(!ids.has(id)||seen.has(id))fail();seen.add(id);}if(g.activeView&&!g.views.includes(g.activeView))fail();};
 const node=(n,depth=0)=>{if(!n||++nodes>128||depth>32||n.size!==undefined&&(!Number.isFinite(n.size)||n.size<0||n.size>100000))fail();if(n.type==='leaf')group(n.data);else if(n.type==='branch'&&Array.isArray(n.data)&&n.data.length<=17)n.data.forEach(c=>node(c,depth+1));else fail();};
 const grid=g=>{if(!g||!['HORIZONTAL','VERTICAL'].includes(g.orientation)||!Number.isFinite(g.width)||!Number.isFinite(g.height)||g.width<=0||g.height<=0||g.width>100000||g.height>100000)fail();node(g.root);};grid(d.grid);
 for(const kind of ['popoutGroups','floatingGroups']){if(d[kind]!==undefined&&(!Array.isArray(d[kind])||d[kind].length>17))fail();for(const g of d[kind]||[]){if(g.url&&g.url!=='/workspace-popout.html'||!!g.grid===!!g.data)fail();g.grid?grid(g.grid):group(g.data);if(g.position&&Object.values(g.position).some(x=>!Number.isFinite(x)||Math.abs(x)>100000))fail();}}
 if(seen.size!==ids.size||d.activeGroup&&!groups.has(d.activeGroup))fail();return d;
}
export function restoreDock(v){
 validateWorkspace(v);const d=structuredClone(v.dock);if(!d)return null;
 const prune=n=>n.type==='leaf'?(n.data.views.length?n:null):((data)=>data.length?{...n,data}:null)(n.data.map(prune).filter(Boolean));
 const main=prune(d.grid.root),extra=[...(d.popoutGroups||[]),...(d.floatingGroups||[])].map(g=>prune(g.grid?.root||{type:'leaf',data:g.data,size:300})).filter(Boolean);
 d.grid.root=extra.length?{type:'branch',data:[...(main?(main.type==='branch'?main.data:[main]):[]),...extra]}:main;delete d.popoutGroups;delete d.floatingGroups;
 const ids=[];const collect=n=>n.type==='leaf'?ids.push(n.data.id):n.data.forEach(collect);collect(d.grid.root);if(!ids.includes(d.activeGroup))d.activeGroup=ids[0];validateDock(d,v.panels);return d;
}
export function importLegacy(layout,metas,idFactory){
 // Only chart/watch settings are imported. Tools and named migration stay on the old desk.
 if(layout&&(layout.version!==1||!Array.isArray(layout.tools)||!datasetPattern.test(layout.dataset)||![60,300,900].includes(layout.timeframe)||!Number.isInteger(layout.cursor)||layout.cursor<1||layout.desk&&(!Array.isArray(layout.desk.panels)||layout.desk.panels.length>2||typeof layout.desk.linked!=='boolean'||!Array.isArray(layout.desk.watch))))fail();
 if(!metas.length)fail();const primary=idFactory(),panels=[];
 const defaults=(config,role)=>{const dataset=config?.dataset||(metas.find(m=>m.id===(role==='primary'?'recorded-nq':role==='second'?'desk-qqq':'desk-es'))?.id||metas[0].id);return validateChartSettings({dataset,timeframe:config?.timeframe??60,cursor:config?.cursor??60,overlays:config?.overlays??role!=='primary',bucket:config?.bucket??5,drawings:structuredClone(config?.drawings||[]),viewMode:'fit'});};
 panels.push({id:primary,type:'chart',settings:defaults(layout,'primary')});
 for(const [i,p] of (layout?.desk?.panels??[{},{}]).entries())panels.push({id:idFactory(),type:'chart',settings:defaults(p,i?'second':'comparison')});
 panels.push({id:idFactory(),type:'watchlist'});return validateWorkspace({version:1,kind:'tradedesk-workspace-slice1',primaryPanelId:primary,contextPanelId:primary,panels,watch:structuredClone(layout?.desk?.watch??metas.filter(m=>m.id.startsWith('desk-')).map(m=>m.id)),linked:layout?.desk?.linked??false});
}
export function linkedCursor(primary,comparison){const last=primary.bars.at(-1);if(!last)return 0;const at=last.availableTime??last.time+primary.dataset.intervalSeconds;return comparison.bars.filter(b=>(b.availableTime??b.time+comparison.intervalSeconds)<=at).length;}
export function validateTool(p){
 if(typeof p.toolId!=='string'||!/^[a-z][a-z0-9-]{0,47}$/.test(p.toolId)||!p.settings||Array.isArray(p.settings)||typeof p.settings!=='object'||JSON.stringify(p.settings).length>2048)fail();
 for(const [key,value] of Object.entries(p.settings))if(!/^[a-z][a-zA-Z0-9]{0,31}$/.test(key)||!['string','number','boolean'].includes(typeof value)||typeof value==='number'&&!Number.isFinite(value))fail();return p;
}
export function migrateWorkspace(value){const next=structuredClone(validateWorkspace(value));next.version=2;next.kind='tradedesk-workspace';return validateWorkspace(next);}

import test from 'node:test';
import assert from 'node:assert/strict';
import { validateProofWorkspace, dockedRestore, PROOF_KEY, PROOF_CLEANUP_KEY, writeProofCleanup } from '../src/proof-workspace.mjs';
function fixture(){return {version:1,library:'dockview-core@8.4.0',settings:{'chart-a':{dataset:'fixture-nq',timeframe:300,cursor:61,range:{from:2,to:10}},'chart-b':{dataset:'fixture-es',timeframe:60,cursor:40}},dock:{grid:{width:1200,height:600,orientation:'HORIZONTAL',root:{type:'branch',data:[{type:'leaf',data:{id:'a',views:['chart-a'],activeView:'chart-a'},size:500},{type:'leaf',data:{id:'b',views:['chart-b'],activeView:'chart-b'},size:500},{type:'leaf',data:{id:'w',views:['watch'],activeView:'watch'},size:200}]}},panels:{'chart-a':{id:'chart-a',contentComponent:'chart'},'chart-b':{id:'chart-b',contentComponent:'chart'},watch:{id:'watch',contentComponent:'watch'}},activeGroup:'a'}};}
test('separate versioned format retains chart settings and does not mutate input',()=>{const source=fixture();const result=dockedRestore(source);assert.equal(PROOF_KEY,'tradedesk.dockview-proof.v1');assert.equal(result.pendingWindows,0);assert.deepEqual(source.settings['chart-a'],{dataset:'fixture-nq',timeframe:300,cursor:61,range:{from:2,to:10}});assert.deepEqual(result.dock,source.dock);assert.notEqual(result.dock,source.dock);});
test('saved popup with empty placeholder restores docked, never requests windows or uses monitor position',()=>{const source=fixture();source.dock.grid.root.data[0]={type:'leaf',data:{id:'a',views:[]},visible:false,size:500};source.dock.popoutGroups=[{url:'/proof-popout.html',gridReferenceGroup:'a',data:{id:'pop',views:['chart-a'],activeView:'chart-a'},position:{left:99000,top:-5000,width:900,height:650}}];source.dock.activeGroup='pop';const result=dockedRestore(source);assert.equal(result.pendingWindows,1);assert.equal(result.dock.popoutGroups,undefined);assert.equal(result.dock.grid.root.data.at(-1).data.views[0],'chart-a');assert.equal(source.dock.popoutGroups.length,1);assert.equal(result.dock.grid.root.data.at(-1).position,undefined);});
for(const [name,mutate] of [
 ['old version',v=>v.version=0],['future version',v=>v.version=2],['wrong library',v=>v.library='enterprise'],['missing panel',v=>delete v.dock.panels.watch],['unknown component',v=>v.dock.panels.watch.contentComponent='unknown'],['extra panel',v=>v.dock.panels.extra={id:'extra',contentComponent:'chart'}],['missing view',v=>v.dock.grid.root.data[2].data.views=[]],['duplicate view',v=>v.dock.grid.root.data[1].data.views=['chart-a']],['duplicate group',v=>v.dock.grid.root.data[1].data.id='a'],['invalid active view',v=>v.dock.grid.root.data[0].data.activeView='watch'],['invalid active group',v=>v.dock.activeGroup='missing'],['remote popup',v=>v.dock.popoutGroups=[{url:'https://example.com/',data:{id:'p',views:[]}}]],['wrong interval',v=>v.settings['chart-a'].timeframe=1],['fractional cursor',v=>v.settings['chart-a'].cursor=1.5],['zero cursor',v=>v.settings['chart-a'].cursor=0],['invalid dataset',v=>v.settings['chart-a'].dataset='../credentials'],['reversed range',v=>v.settings['chart-a'].range={from:4,to:2}],['infinite geometry',v=>v.dock.grid.width=Infinity],['negative size',v=>v.dock.grid.root.size=-1],['unsupported edge groups',v=>v.dock.edgeGroups={}],['custom tab',v=>v.dock.panels.watch.tabComponent='unapproved'],['arbitrary params',v=>v.dock.panels.watch.params={url:'https://example.com'}]
])test('rejects '+name,()=>{const value=fixture();mutate(value);assert.throws(()=>validateProofWorkspace(value));});
test('bounded recursion rejects excessive depth',()=>{const value=fixture();for(let i=0;i<10;i++)value.dock.grid.root={type:'branch',data:[value.dock.grid.root]};assert.throws(()=>validateProofWorkspace(value));});
test('rejects settings for an unknown panel',()=>{const value=fixture();value.settings.extra={dataset:'fixture-nq',timeframe:60,cursor:1};assert.throws(()=>validateProofWorkspace(value));});
test('forty two-window close/reopen roundtrips retain exactly three groups and all settings',()=>{
  let value=fixture();const settings=structuredClone(value.settings);
  for(let cycle=0;cycle<40;cycle++){
    const leaves=[];const visit=n=>n.type==='leaf'?leaves.push(n):n.data.forEach(visit);visit(value.dock.grid.root);
    const charts=leaves.filter(n=>n.data.views.some(id=>id.startsWith('chart-')));
    value.dock.popoutGroups=charts.map((n,i)=>{const data={...n.data,id:`popup-${cycle}-${i}`};n.data={id:n.data.id,views:[]};n.visible=false;return {gridReferenceGroup:n.data.id,data,url:'/proof-popout.html',position:{left:99000,top:-3000,width:900,height:650}};});
    value.dock.activeGroup=value.dock.popoutGroups[0].data.id;
    const result=dockedRestore(value);assert.equal(result.pendingWindows,2);value={...value,dock:result.dock};validateProofWorkspace(value);
    const restored=[];const collect=n=>n.type==='leaf'?restored.push(n):n.data.forEach(collect);collect(value.dock.grid.root);
    assert.equal(restored.length,3);assert.deepEqual(restored.flatMap(n=>n.data.views).sort(),['chart-a','chart-b','watch']);assert.equal(value.dock.grid.root.data.length,3);assert.deepEqual(value.settings,settings);
  }
});
test('prunes nested empty branches without flattening live split orientation',()=>{
  const value=fixture(),[a,b,w]=value.dock.grid.root.data;
  value.dock.grid.root.data=[{type:'branch',data:[{type:'leaf',data:{id:'empty',views:[]}},a]}, {type:'branch',data:[{type:'leaf',data:{id:'empty2',views:[]}}]},b,w];
  value.dock.activeGroup='empty2';const restored=dockedRestore(value).dock;assert.equal(restored.grid.root.data.length,3);assert.equal(restored.grid.root.data[0].type,'branch');assert.equal(restored.grid.root.data[0].data.length,1);assert.equal(restored.activeGroup,'a');validateProofWorkspace({...value,dock:restored});
});
test('refused owner reload/close does not evaluate or overwrite acquired owner cleanup',()=>{
  const storage=new Map();let writes=0;const adapter={setItem:(key,value)=>{writes++;storage.set(key,value);}};
  const expected={childrenClosed:[true,true],controllers:[{id:'chart-a',timer:false,stateSubscribers:0,eventSubscribers:0,frames:0}]};
  assert.equal(writeProofCleanup(true,adapter,()=>expected),true);const original=storage.get(PROOF_CLEANUP_KEY);
  for(let i=0;i<10;i++)assert.equal(writeProofCleanup(false,adapter,()=>{assert.fail('Refused owner evaluated evidence');}),false);
  assert.equal(writes,1);assert.equal(storage.get(PROOF_CLEANUP_KEY),original);assert.deepEqual(JSON.parse(original),expected);
});
test('fit mode remains distinct from an explicit user range through restoration',()=>{
  const value=fixture();value.settings['chart-a']={dataset:'fixture-nq',timeframe:300,cursor:61,viewMode:'fit'};
  value.settings['chart-b']={dataset:'fixture-es',timeframe:60,cursor:40,viewMode:'range',range:{from:8.25,to:24.75}};
  for(let i=0;i<40;i++)value.dock=dockedRestore(value).dock;
  assert.deepEqual(value.settings['chart-a'],{dataset:'fixture-nq',timeframe:300,cursor:61,viewMode:'fit'});
  assert.deepEqual(value.settings['chart-b'],{dataset:'fixture-es',timeframe:60,cursor:40,viewMode:'range',range:{from:8.25,to:24.75}});
});
test('legacy explicit range remains accepted and invalid mode combinations rejected',()=>{
  assert.equal(validateProofWorkspace(fixture()).settings['chart-a'].range.from,2);
  for(const settings of [{viewMode:'invalid'},{viewMode:'range',range:undefined},{viewMode:'fit',range:{from:1,to:5}}]){
    const value=fixture();value.settings['chart-a']={dataset:'fixture-nq',timeframe:60,cursor:40,...settings};assert.throws(()=>validateProofWorkspace(value));
  }
});

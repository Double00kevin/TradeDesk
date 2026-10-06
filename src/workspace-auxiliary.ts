import {ToolHost} from './tools';
// Executed in the destination iframe realm, including pop-outs. The main owns settings and data.
export function mountAuxiliary(root:HTMLElement,owner:any,id:string,cleanups:(()=>void)[]){
 const definition=owner.definition(id);let dead=false;
 root.innerHTML='<section class="panel-shell"><div class="panel-controls"><strong></strong><button class="refresh">Refresh</button><button class="return">Return to main</button><button class="remove">Close panel</button></div><p class="panel-context"></p><div class="aux-content"></div></section>';
 root.querySelector('strong')!.textContent=definition.type==='tool'?definition.toolId:'Offline pipeline diagnostics';
 root.querySelector<HTMLButtonElement>('.return')!.onclick=()=>owner.returnPanel(id);
 root.querySelector<HTMLButtonElement>('.remove')!.onclick=()=>owner.remove(id);
 const content=root.querySelector<HTMLElement>('.aux-content')!;
 let host:ToolHost|undefined,request:AbortController|undefined,generation=0;
 const dispose=()=>{if(dead)return;dead=true;generation++;request?.abort();host?.destroy();};cleanups.push(dispose);
 if(definition.type==='tool'){
  root.querySelector('.panel-context')!.textContent='Trusted local tool · designated primary chart context · changing focused charts does not retarget this tool';
  const primary=owner.model(owner.primary());const layout={version:1 as const,dataset:primary.settings.dataset,timeframe:60,cursor:1,tools:[{instance:id,type:definition.toolId,settings:definition.settings}]};
  host=new ToolHost(content,primary.replay,layout,()=>{if(!layout.tools.length)owner.remove(id);else owner.save();});
 }else root.querySelector('.panel-context')!.textContent='Read-only saved reports and separate owned recorder observations. Report age does not establish market freshness, session coverage or bar finality.';
 const refresh=async()=>{
  const current=++generation;
  try{if(host){await host.refresh();}else{request?.abort();request=new AbortController();const r=await fetch('/api/diagnostics',{signal:request.signal});if(!r.ok)throw Error('Saved diagnostics unavailable');const data=await r.json();if(!dead&&current===generation){const pre=document.createElement('pre');pre.textContent=JSON.stringify(data,null,2);content.replaceChildren(pre);}}}
  catch{if(!dead&&current===generation)content.textContent='Local panel unavailable. Settings retained; refresh to retry.';}
 };
 root.querySelector<HTMLButtonElement>('.refresh')!.onclick=()=>{void refresh();};
 cleanups.push(owner.register(id,crypto.randomUUID(),{dispose,metrics:()=>({type:definition.type,...host?.diagnostics()})}));void refresh();
}

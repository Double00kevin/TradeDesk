import { mountChart, chartDiagnostics } from './chart-host';
import type { Replay } from './replay';
import './proof.css';
const id=new URLSearchParams(location.search).get('panel')!;
const host=window.parent as Window & {proofOwner?:any};
const owner=host.proofOwner || (host.opener as (Window & {proofOwner?:any}) | null)?.proofOwner;
const root=document.querySelector<HTMLElement>('#chart-panel')!;
if(!['chart-a','chart-b'].includes(id)||!owner){root.textContent='Proof chart owner unavailable. Return to the main offline proof.';}
else {
  const model=owner.model(id) as {replay:Replay;viewMode:'fit'|'range';range?:{from:number;to:number}};let dead=false,orderedEvents=0,crosshairs=0,initialized=false;
  root.className='proof-chart-shell';root.innerHTML=`<div class="proof-chart-controls"><strong>${id==='chart-a'?'Chart A':'Chart B'}</strong><label>Timeframe <select aria-label="Timeframe"><option value="60">1 min</option><option value="300">5 min</option><option value="900">15 min</option></select></label><button id="step">Step</button><button id="play">Play</button><button id="fit">Fit</button><button id="return">Return to main</button></div><div class="proof-chart-context"></div><div class="proof-chart-canvas" role="img"></div><div class="proof-metrics"></div>`;
  const canvas=root.querySelector<HTMLElement>('.proof-chart-canvas')!;const chart=mountChart(canvas,{retainRangeOnResize:true});
  const controls=root.querySelector<HTMLSelectElement>('select')!;
  const metrics=()=>({realm:window===canvas.ownerDocument.defaultView,dpr:devicePixelRatio,activeCharts:chartDiagnostics().activeCharts,width:canvas.clientWidth,height:canvas.clientHeight,crosshairs,orderedEvents,initialized,viewMode:model.viewMode,cursor:model.replay.state.cursor,timeframe:model.replay.state.timeframe,...chart.proofMetrics()});
  const render=()=>{if(dead)return;const s=model.replay.state;chart.render(s);controls.value=String(s.timeframe);canvas.setAttribute('aria-label',`${s.dataset.instrument} ${s.dataset.contract} ${s.timeframe}s offline proof chart`);root.querySelector('.proof-chart-context')!.textContent=`${s.dataset.instrument} ${s.dataset.contract} • ${s.dataset.kind} / ${s.dataset.source} • ${s.cursor}/${s.dataset.bars.length} • replay only; finality unverified`;root.querySelector('#play')!.textContent=s.playing?'Pause':'Play';root.querySelector('.proof-metrics')!.textContent=JSON.stringify(metrics());};
  const applyView=()=>{if(dead||canvas.clientWidth<=0||canvas.clientHeight<=0||chart.proofMetrics().paneWidth<=0)return;model.viewMode==='range'&&model.range?chart.restoreRange(model.range):chart.fit();initialized=true;};
  const off=model.replay.subscribe(()=>{if(canvas.clientWidth<=0||canvas.clientHeight<=0)return;render();applyView();});const offEvents=model.replay.subscribeEvents(()=>{orderedEvents++;});const offCrosshair=chart.onCrosshair(()=>{crosshairs++;root.querySelector('.proof-metrics')!.textContent=JSON.stringify(metrics());});
  const resize=new ResizeObserver(()=>{if(dead)return;if(!initialized&&canvas.clientWidth>0&&canvas.clientHeight>0){render();applyView();}root.querySelector('.proof-metrics')!.textContent=JSON.stringify(metrics());});resize.observe(canvas);
  let gesture=false,gestureStart:{from:number;to:number}|null=null,settle=0;
  const beginGesture=()=>{if(settle)cancelAnimationFrame(settle);gestureStart=chart.proofMetrics().range;gesture=true;};
  const endGesture=()=>{if(settle)cancelAnimationFrame(settle);settle=requestAnimationFrame(()=>{settle=requestAnimationFrame(()=>{settle=0;gesture=false;owner.save();});});};
  const wheel=()=>{beginGesture();endGesture();};
  const offRange=chart.onRange(range=>{if(initialized&&range&&(model.viewMode==='range'||gesture&&gestureStart&&(Math.abs(range.from-gestureStart.from)>1e-8||Math.abs(range.to-gestureStart.to)>1e-8))){model.viewMode='range';model.range={from:range.from,to:range.to};}root.querySelector('.proof-metrics')!.textContent=JSON.stringify(metrics());});
  canvas.addEventListener('pointerdown',beginGesture,true);canvas.addEventListener('wheel',wheel,{capture:true,passive:true});document.addEventListener('pointerup',endGesture);
  controls.onchange=()=>{model.viewMode='fit';model.range=undefined;model.replay.state.timeframe=Number(controls.value);model.replay.emit();owner.save();};
  root.querySelector<HTMLButtonElement>('#step')!.onclick=()=>{model.replay.pause();model.replay.step();owner.save();};
  root.querySelector<HTMLButtonElement>('#play')!.onclick=()=>{model.replay.state.playing?model.replay.pause():model.replay.play(2);owner.save();};
  root.querySelector<HTMLButtonElement>('#fit')!.onclick=()=>{model.viewMode='fit';model.range=undefined;chart.fit();render();owner.save();};
  root.querySelector<HTMLButtonElement>('#return')!.onclick=()=>owner.returnPanel(id);
  let unregister=()=>{};function dispose(){if(dead)return;dead=true;if(settle)cancelAnimationFrame(settle);canvas.removeEventListener('pointerdown',beginGesture,true);canvas.removeEventListener('wheel',wheel,true);document.removeEventListener('pointerup',endGesture);off();offEvents();offCrosshair();offRange();resize.disconnect();chart.destroy();unregister();}
  unregister=owner.register(id,crypto.randomUUID(),{dispose,metrics});window.addEventListener('pagehide',dispose,{once:true});
  Object.assign(window,{proofChartDispose:dispose});
}

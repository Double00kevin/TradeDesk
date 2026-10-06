// Capture input before pause synchronously re-renders the view.
export function seekIntent(input, advance, replay) {
 const cursor=Number(input.value);
 advance(()=>replay.seek(cursor));
}
export class DrawingDraft {
 pending=null;
 clear(){this.pending=null;}
 click(point,type,identity,loading=false){
  if(loading){this.clear();return null;}
  if(this.pending?.identity!==identity)this.clear();
  if(type!=='trend'){this.clear();return [point];}
  if(!this.pending){this.pending={identity,point};return null;}
  if(this.pending.point.time===point.time)return null;
  const points=[this.pending.point,point];this.clear();return points;
 }
}
export class AdditionGate {
 pending=0;epoch=0;dead=false;
 cancel(){this.epoch++;}
 dispose(){this.dead=true;this.cancel();}
 async run(count,read,commit){
  if(this.dead||count()+this.pending>=3)return false;
  const epoch=this.epoch;this.pending++;
  try{const data=await read();if(this.dead||epoch!==this.epoch)return false;commit(data);return true;}
  finally{this.pending--;}
 }
}
// Each panel has one open request/window; other panel requests remain independent.
export class PopoutGate {
 pending=new Set();dead=false;
 dispose(){this.dead=true;}
 async run(panel,open,focus){
  if(this.dead||!panel)return 'unavailable';
  if(this.pending.has(panel.id))return 'pending';
  if(panel.api.location.type==='popout'){focus(panel.api.getWindow());return 'focused';}
  this.pending.add(panel.id);
  try{const opened=await open(panel);return this.dead?'unavailable':opened?'opened':'blocked';}
  finally{this.pending.delete(panel.id);}
 }
}

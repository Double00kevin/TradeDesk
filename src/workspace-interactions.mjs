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

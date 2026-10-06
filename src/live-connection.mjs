// One polling subscription in the workspace owner; child views never create feeds.
export class LiveConnection {
 constructor(read,changed,{interval=500}={}){this.read=read;this.changed=changed;this.interval=interval;this.dead=false;this.checkpoint=0;this.current=null;this.timer=null;this.pending=false;this.controller=null;}
 async poll(){
  if(this.dead||this.pending)return;this.pending=true;const controller=new AbortController();this.controller=controller;
  try{const value=await this.read('/api/rithmic/events?after='+this.checkpoint,controller.signal);if(this.dead)return;
   if(value.delivery!=='ordered'||typeof value.reset!=='boolean'||!Number.isSafeInteger(value.checkpoint)||value.checkpoint<0||!Array.isArray(value.events)||!value.snapshot)throw Error('Invalid live delivery');
   let seq=this.checkpoint;if(!value.reset)for(const e of value.events){if(e.sequence!==seq+1)throw Error('Ordered delivery gap');seq=e.sequence;}
   if(!value.reset&&seq!==value.checkpoint)throw Error('Checkpoint mismatch');
   this.checkpoint=value.checkpoint;this.current=value.snapshot;this.changed(value.snapshot,value.reset?[]:value.events,value.reset);
  }catch(e){if(!this.dead)this.changed({...this.current,state:'unavailable',stale:true,quotes:{},books:{},transportState:'unavailable',reason:'Hub connection unavailable'},[],false);}
  finally{this.pending=false;if(!this.dead)this.timer=setTimeout(()=>{void this.poll();},this.interval);}
 }
 start(){void this.poll();}
 dispose(){this.dead=true;clearTimeout(this.timer);this.controller?.abort();}
}

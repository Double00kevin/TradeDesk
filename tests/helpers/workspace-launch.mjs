// SDK-free launch fixtures: only public source/assets in a fresh private mirror.
import fs from 'node:fs/promises';
import {spawn} from 'node:child_process';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import net from 'node:net';
import {fileURLToPath} from 'node:url';

export const repo=resolve(fileURLToPath(new URL('../..',import.meta.url)));
export const pause=ms=>new Promise(r=>setTimeout(r,ms));
export async function availablePort(){return new Promise((yes,no)=>{const s=net.createServer();s.once('error',no);s.listen(0,'127.0.0.1',()=>{const p=s.address().port;s.close(()=>yes(p));});});}
export async function makeMirror(){
 const folder=await fs.mkdtemp(join(tmpdir(),'tradedesk-shared-host-'));
 for(const dir of ['server','src','config/instruments','tests/fixtures','dist'])await fs.cp(join(repo,dir),join(folder,dir),{recursive:true});
 await fs.mkdir(join(folder,'scripts'));await fs.mkdir(join(folder,'runtime/rithmic-live'),{recursive:true});
 for(const file of ['package.json','scripts/start-workspace.mjs'])await fs.copyFile(join(repo,file),join(folder,file));
 return folder;
}
export function sampleSnapshot(){
 const dataset=s=>({id:'rithmic-'+s.toLowerCase(),instrument:s.slice(0,2),contract:s,kind:'recorded',source:'SYNTHETIC shared-host acceptance',intervalSeconds:60,quality:'synthetic; finality unverified',provenance:{provider:'rithmic',liveObservation:true},bars:[{time:1791241200,open:100,high:105,low:99,close:103,volume:30,availableTime:1791241260,receiptTime:1791241260,finality:'historical-observation; finality-unverified'}]});
 return {v:1,sequence:3,epoch:1,state:'connected',reason:'synthetic-only',generatedAt:Date.now()/1000,lastReceipt:Date.now()/1000,ownerToken:'a'.repeat(32),datasets:['NQZ6','ESZ6'].map(dataset),events:[{sequence:3,provider:'rithmic',source_context:{frame:{kind:'trade'}}}],quotes:{NQZ6:{bid:{valid:true,price:102.75},ask:{valid:true,price:103}}},books:{},history:{NQZ6:{rows:1,missingSlots:9,rp:0}},gaps:[]};
}
export async function publish(folder,value){await fs.writeFile(join(folder,'runtime/rithmic-live/snapshot.json'),JSON.stringify(value));}
export function spawnWorkspace(folder,args=[],env={}){
 const child=spawn(process.execPath,['--permission','--allow-fs-read='+folder,'--allow-fs-write='+join(folder,'runtime'),'scripts/start-workspace.mjs','--serve-built',...args],{cwd:folder,env:{SystemRoot:process.env.SystemRoot,WINDIR:process.env.WINDIR,...env},stdio:['ignore','pipe','pipe'],windowsHide:true});
 let output='';child.stdout.on('data',b=>output+=b);child.stderr.on('data',b=>output+=b);
 return {child,output:()=>output,exited:new Promise((yes,no)=>{child.once('error',no);child.once('exit',yes);})};
}
export async function launchWorkspace(folder,args=[],env={}){
 const port=await availablePort(),run=spawnWorkspace(folder,['--port='+port,...args],env),base='http://127.0.0.1:'+port;
 try{for(let i=0;i<100;i++){
  if(run.child.exitCode!==null)throw Error('Workspace exited: '+run.output());
  try{const r=await fetch(base+'/api/health',{signal:AbortSignal.timeout(300)});if(r.ok)return {...run,base};}catch{}
  await pause(50);
 }throw Error('Workspace startup timed out: '+run.output());}catch(e){if(run.child.exitCode===null)run.child.kill();await run.exited;throw e;}
}
export async function stopWorkspace(run){if(run.child.exitCode===null)run.child.kill();await run.exited;}

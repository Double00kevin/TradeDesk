import fs from 'node:fs/promises';import {join,resolve,sep} from 'node:path';import {createHash,randomUUID} from 'node:crypto';
import {canonical,validateManifest,validateEvents} from '../src/history-contracts.mjs';
import {initialHistoryState,reduceHistory,replayHistory} from '../src/history-reducer.mjs';
export const historyHash=value=>createHash('sha256').update(typeof value==='string'?value:canonical(value)).digest('hex');
const numbered=(kind,n)=>kind+'-'+String(n).padStart(6,'0')+'.json';
// This writer owns only explicitly supplied fixture storage. It never acquires provider locks.
export class HistoryStore{
 constructor(root,{maxEvents=100000,maxBatch=256,checkpointEvery=3,fault=()=>{}}={}){this.root=resolve(root);this.maxEvents=maxEvents;this.maxBatch=maxBatch;this.checkpointEvery=checkpointEvery;this.fault=fault;this.busy=false;if(!Number.isSafeInteger(maxEvents)||maxEvents<1||!Number.isSafeInteger(maxBatch)||maxBatch<1||!Number.isSafeInteger(checkpointEvery)||checkpointEvery<1)throw Error('History: invalid capacity');}
 async safe(name){if(!/^[a-z0-9.-]+$/.test(name))throw Error('History: invalid storage name');const target=join(this.root,name);if(!target.startsWith(this.root+sep))throw Error('History: escaped storage');const stat=await fs.lstat(target).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});if(stat?.isSymbolicLink())throw Error('History: linked storage refused');return target;}
 async read(name){return JSON.parse(await fs.readFile(await this.safe(name),'utf8'));}
 async immutable(name,value){const path=await this.safe(name),bytes=canonical(value);const h=await fs.open(path,'wx');try{await h.writeFile(bytes);await h.sync();}finally{await h.close();}}
 async publish(name,value){
  const pending=name+'.'+randomUUID()+'.pending';await this.immutable(pending,value);
  // Exclusive atomic hard-link publication; retained staging bytes are diagnostic evidence.
  await fs.link(await this.safe(pending),await this.safe(name));
 }
 async initialize(manifest){
  validateManifest(manifest);await fs.mkdir(this.root,{recursive:true});if(await fs.realpath(this.root)!==this.root)throw Error('History: linked root refused');
  try{const old=await this.read('manifest.json');if(canonical(old)!==canonical(manifest))throw Error('History: existing manifest differs; preserved');return await this.open();}catch(e){if(e.code!=='ENOENT')throw e;}
  await this.publish('manifest.json',manifest);return this.open();
 }
 async open(){
  if(await fs.realpath(this.root)!==this.root)throw Error('History: linked root refused');
  const manifest=validateManifest(await this.read('manifest.json')),manifestHash=historyHash(manifest),files=await fs.readdir(this.root);let events=[],commitHash=null,commits=0;
  const names=files.filter(n=>/^commit-\d{6}\.json$/.test(n)).sort();
  for(const name of names){if(name!==numbered('commit',++commits))throw Error('History: missing commit; history preserved');const commit=await this.read(name);if(commit.schemaVersion!==1||commit.manifestHash!==manifestHash||commit.previousCommitHash!==commitHash||commit.journal!==numbered('journal',commits))throw Error('History: corrupt commit chain; history preserved');const batch=await this.read(commit.journal);if(historyHash(batch)!==commit.journalHash)throw Error('History: journal checksum mismatch; history preserved');validateEvents(batch,manifest,{afterSequence:events.length,afterAvailableAt:events.at(-1)?.availableAt||0});if(commit.throughSequence!==events.length+batch.length||!batch.length)throw Error('History: invalid committed sequence');events.push(...batch);if(events.length>this.maxEvents)throw Error('History: capacity exceeded; preserved');commitHash=historyHash(commit);}
  const orphans=files.filter(n=>/^journal-\d{6}\.json$/.test(n)&&Number(n.slice(8,14))>commits);
  const warnings=orphans.map(n=>'Uncommitted journal retained and withheld: '+n);
  // Unknown files are never removed or interpreted as committed history.
  for(const name of files)if(!/^(manifest\.json|(?:journal|commit|checkpoint)-\d{6}\.json|.*\.pending)$/.test(name))warnings.push('Unknown retained history artifact: '+name);
  return {manifest,manifestHash,events,commits,commitHash,warnings,status:warnings.length?'partial':'fixture-only; market coverage unknown'};
 }
 async append(batch){
  if(this.busy)throw Error('History: writer busy; batch not accepted');this.busy=true;
  try{const current=await this.open();if(current.warnings.some(w=>w.startsWith('Uncommitted')))throw Error('History: uncommitted journal requires explicit disposition; preserved');validateEvents(batch,current.manifest,{afterSequence:current.events.length,afterAvailableAt:current.events.at(-1)?.availableAt||0});if(!batch.length||batch.length>this.maxBatch||batch.length+current.events.length>this.maxEvents)throw Error('History: batch/capture capacity; not accepted');const n=current.commits+1,journal=numbered('journal',n);await this.immutable(journal,batch);await this.fault('before-commit');const commit={schemaVersion:1,manifestHash:current.manifestHash,previousCommitHash:current.commitHash,journal,journalHash:historyHash(batch),throughSequence:current.events.length+batch.length};await this.publish(numbered('commit',n),commit);await this.fault('after-commit');await this.checkpoint();return this.open();}finally{this.busy=false;}
 }
 async checkpoint(){
  const current=await this.open();let state=initialHistoryState();const files=new Set(await fs.readdir(this.root));
  for(const event of current.events){state=reduceHistory(state,event);if(event.sequence%this.checkpointEvery)continue;const name=numbered('checkpoint',event.sequence);if(files.has(name))continue;await this.fault('before-checkpoint');await this.publish(name,{schemaVersion:1,reducerVersion:1,manifestHash:current.manifestHash,prefixHash:historyHash(current.events.slice(0,event.sequence)),stateHash:historyHash(state),state});}
 }
 async seek(cutoff,{fromBeginning=false}={}){
  const current=await this.open();if(!Number.isSafeInteger(cutoff)||cutoff<0)throw Error('History: invalid cutoff');let checkpoint=null,checkpointSequence=0;
  if(!fromBeginning){const names=(await fs.readdir(this.root)).filter(n=>/^checkpoint-\d{6}\.json$/.test(n)).sort().reverse();for(const name of names){const cp=await this.read(name);const n=Number(name.slice(11,17));if(cp.schemaVersion!==1||cp.reducerVersion!==1||cp.manifestHash!==current.manifestHash||cp.state?.throughSequence!==n||n>current.events.length||cp.prefixHash!==historyHash(current.events.slice(0,n))||cp.stateHash!==historyHash(cp.state))throw Error('History: corrupt checkpoint; artifact preserved; request explicit from-beginning replay');const expected=current.events.slice(0,n).reduce(reduceHistory,initialHistoryState());if(canonical(expected)!==canonical(cp.state))throw Error('History: checkpoint state disagrees with journal; preserved');if(cp.state.cutoff<=cutoff){checkpoint=cp.state;checkpointSequence=n;break;}}}
  const state=replayHistory(current.manifest,current.events,cutoff,{checkpoint});return {manifest:current.manifest,manifestHash:current.manifestHash,state,checkpointSequence,warnings:[...current.warnings,...(fromBeginning?['Explicit replay from beginning; checkpoints retained']:[])],status:current.status};
 }
}

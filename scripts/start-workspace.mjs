import {spawn} from 'node:child_process';import {fileURLToPath} from 'node:url';import {resolve,join} from 'node:path';import fs from 'node:fs/promises';
import {createServer} from 'node:net';
const repo=resolve(fileURLToPath(new URL('..',import.meta.url)));const args=process.argv.slice(2);
if(args.some(a=>!['--serve-built','--shared-host'].includes(a)&&!/^--port=[0-9]+$/.test(a))||new Set(args).size!==args.length||args.filter(a=>a.startsWith('--port=')).length>1)throw Error('Use start-workspace.mjs [--serve-built] [--shared-host] [--port=PORT]');
const sharedHost=args.includes('--shared-host');
if(sharedHost&&(process.env.TRADEDESK_OFFLINE_ACCEPTANCE_NAMESPACE||process.env.TRADEDESK_HISTORY_FIXTURE))throw Error('Shared-host mode cannot be combined with isolated offline acceptance/history fixtures');
const env={...process.env};
// Select the imported hub and build children consistently; no provider is launched.
if(sharedHost){delete env.TRADEDESK_WORKSPACE_OFFLINE;delete process.env.TRADEDESK_WORKSPACE_OFFLINE;}
else{env.TRADEDESK_WORKSPACE_OFFLINE='1';process.env.TRADEDESK_WORKSPACE_OFFLINE='1';}
const portArg=args.find(a=>a.startsWith('--port='));if(portArg){env.TRADEDESK_PORT=portArg.slice(7);process.env.TRADEDESK_PORT=env.TRADEDESK_PORT;}
const port=Number(env.TRADEDESK_PORT||8740);if(!Number.isInteger(port)||port<1024||port>65535)throw Error('Invalid port');
// Fail before builds/runtime initialization; never replace an existing listener.
await new Promise((yes,no)=>{const probe=createServer();probe.once('error',e=>no(Error(e.code==='EADDRINUSE'?'Port '+port+' is already in use. This launch did not start TradeDesk or change the existing process. Save your desk and stop only its owning foreground launcher yourself before retrying.':e.message)));probe.listen(port,'127.0.0.1',()=>probe.close(yes));});
async function child(argv,extra={}){return new Promise((yes,no)=>{const p=spawn(process.execPath,argv,{cwd:repo,env:{...env,...extra},stdio:'inherit',windowsHide:true});p.once('error',no);p.once('exit',code=>code===0?yes():no(Error('Workspace command failed: '+code)));});}
if(!args.includes('--serve-built')){await child([join(repo,'node_modules/typescript/bin/tsc'),'--noEmit']);await fs.mkdir(join(repo,'runtime'),{recursive:true});const buildFolder=await fs.mkdtemp(join(repo,'runtime','workspace-build-')),config=join(buildFolder,'config.mjs');await fs.writeFile(config,"import original from '../../vite.config.ts';export default {...original,envFile:false,css:{...original.css,postcss:{}},server:{...original.server,fs:{...original.server?.fs,allow:["+JSON.stringify(repo)+"]}}};");const buildArgs=['--allow-addons',join(repo,'node_modules/vite/bin/vite.js'),'build','--config',config,'--emptyOutDir=false'];if(globalThis.__TD_NODE_TEST_GUARD__){const ns=process.env.TRADEDESK_OFFLINE_ACCEPTANCE_NAMESPACE;if(!/^s00-[0-9]{1,10}$/.test(ns||''))throw Error('Guarded workspace build requires its owned namespace');buildArgs.push('--outDir',join(repo,'runtime','acceptance',ns,'dist'));}await child(buildArgs,{S01_ALLOW_ESBUILD:'1',S01_ALLOW_BUILD_NATIVE:'1'});}
if(!process.env.TRADEDESK_OFFLINE_ACCEPTANCE_NAMESPACE)await fs.access(join(repo,'dist/workspace.html'));
// Same foreground process owns the ordinary hub; no background feed, browser/profile or provider launch.
await import('../server/hub.mjs');
console.log(sharedHost?'TradeDesk SHARED-HOST workspace READY: http://127.0.0.1:'+port+'/workspace.html — existing recorder integration enabled; recorder must be started separately in its foreground terminal. Hub opens no provider login.':'TradeDesk OFFLINE workspace READY: http://127.0.0.1:'+port+'/ — recorded/synthetic only; providers inactive. Saved layout stays local to this stable browser/origin.');

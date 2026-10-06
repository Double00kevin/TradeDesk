import {migrateWorkspace,validateWorkspace} from './workspace-schema.mjs';
export const LIBRARY_KEY='tradedesk.workspace.named.v1';
export function workspaceName(value){if(typeof value!=='string'||value!==value.trim()||!value.length||value.length>48||/[\u0000-\u001f\u007f]/.test(value))throw Error('Use a workspace name of 1–48 characters without surrounding spaces');return value;}
export function readLibrary(storage){
 const raw=storage.getItem(LIBRARY_KEY);if(raw===null)return {version:1,entries:[]};
 const library=JSON.parse(raw);if(!library||library.version!==1||!Array.isArray(library.entries)||library.entries.length>32||raw.length>6500000)throw Error('Unsupported or damaged named workspace library; saved bytes retained');
 const names=new Set();for(const entry of library.entries){workspaceName(entry.name);if(names.has(entry.name))throw Error('Duplicate workspace name');names.add(entry.name);validateWorkspace(entry.workspace);}return library;
}
export function saveNamed(storage,name,workspace){
 workspaceName(name);const snapshot=migrateWorkspace(workspace),library=readLibrary(storage);
 const entry=library.entries.find(e=>e.name===name);if(entry)entry.workspace=snapshot;else{if(library.entries.length>=32)throw Error('Named workspace capacity reached (32); no data removed');library.entries.push({name,workspace:snapshot});}
 // A single synchronous storage write is the commit. Failed/quota writes retain the last library.
 storage.setItem(LIBRARY_KEY,JSON.stringify(library));return snapshot;
}
export function loadNamed(storage,name){workspaceName(name);const entry=readLibrary(storage).entries.find(e=>e.name===name);if(!entry)throw Error('Named workspace unavailable');return migrateWorkspace(entry.workspace);}

// Run before Node entrypoints to deny all legacy filesystem paths during acceptance.
import fs from 'node:fs';import fsp from 'node:fs/promises';import {syncBuiltinESMExports} from 'node:module';
function guard(p){if(/TTD-V[23]/i.test(String(p)))throw Error('Legacy path denied by independence guard');}
for(const mod of [fs,fsp])for(const name of ['readFile','readFileSync','readdir','readdirSync','open','openSync','stat','statSync','access','accessSync','realpath','realpathSync','createReadStream'])if(typeof mod[name]==='function'){const original=mod[name];mod[name]=function(p,...args){guard(p);return original.call(this,p,...args);};}
syncBuiltinESMExports();

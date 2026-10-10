// S00 pure metadata and exact numeric utilities. No provider, filesystem or network IO.
const bad = message => { throw new Error(message); };
export const EVIDENCE = ['primary-source','dated-local-observation','synthetic-fixture','unknown'];
export const validId = value => typeof value === 'string' && /^[a-z][a-z0-9:._-]{0,127}$/.test(value) && !['__proto__','constructor','prototype'].includes(value);
const text = value => typeof value === 'string' && value.length > 0 && value.length <= 256;
const plain = value => value && typeof value === 'object' && !Array.isArray(value) && [Object.prototype,null].includes(Object.getPrototypeOf(value));
export function validateField(field) {
  if (!plain(field) || !EVIDENCE.includes(field.evidence) || !text(field.reason)) bad('Invalid field evidence');
  if (field.evidence === 'unknown' && field.value !== null) bad('Unknown field cannot supply a value');
  if (field.evidence !== 'unknown' && (!text(field.source) || !/^\d{4}-\d{2}-\d{2}$/.test(field.checked || ''))) bad('Missing field provenance');
  for (const name of ['effectiveFrom','effectiveTo']) if (field[name] != null && !Number.isFinite(Date.parse(field[name]))) bad('Invalid effective interval');
  if (field.effectiveFrom && field.effectiveTo && Date.parse(field.effectiveFrom) >= Date.parse(field.effectiveTo)) bad('Empty effective interval');
  if(field.checked!=null&&(!Number.isFinite(Date.parse(field.checked+'T00:00:00Z'))||new Date(field.checked+'T00:00:00Z').toISOString().slice(0,10)!==field.checked))bad('Invalid verification date');
  return field;
}
export function validatePack(pack) {
  if (!plain(pack) || pack.schemaVersion !== 1 || !text(pack.version) || !Array.isArray(pack.records) || pack.records.length > 10000) bad('Unsupported reference pack');
  const ids = new Set();
  for (const record of pack.records) {
    if (!plain(record) || !validId(record.id) || ids.has(record.id) || !text(record.name) || !text(record.assetClass) || !['product','instrument','continuous-view'].includes(record.kind) || !plain(record.fields) || !Array.isArray(record.aliases)) bad('Invalid/duplicate instrument');
    ids.add(record.id);
    if(record.fields.strike?.value!=null)decimal(record.fields.strike.value);
    if(record.fields.right?.value!=null&&!['call','put'].includes(record.fields.right.value))bad('Invalid option right');
    for (const [key,field] of Object.entries(record.fields)) { if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(key) || ['constructor','prototype'].includes(key)) bad('Invalid field name'); validateField(field); }
    if(record.fields.tick?.value!=null && compare(decimal(record.fields.tick.value),decimal('0'))<=0)bad('Invalid product tick');
    if(record.fields.multiplier?.value!=null && compare(decimal(record.fields.multiplier.value),decimal('0'))<=0)bad('Invalid multiplier');
    if (!plain(record.capabilities) || Object.values(record.capabilities).some(v => !['unknown','implemented','dated-observation','unavailable'].includes(v))) bad('Invalid capability states');
    if (record.id.startsWith('fixture:') && Object.values(record.fields).some(f=>f.evidence==='primary-source')) bad('Fixture cannot assert market truth');
    for (const alias of record.aliases) {validateField({...alias,value:alias.symbol});if(record.id.startsWith('fixture:')&&alias.evidence!=='synthetic-fixture')bad('Fixture alias cannot assert market truth');if (!plain(alias) || !text(alias.namespace) || !text(alias.venue) || !text(alias.symbol) || !EVIDENCE.includes(alias.evidence)) bad('Invalid qualified alias');}
    if (record.tickBands != null) {
      if (!Array.isArray(record.tickBands) || !record.tickBands.length) bad('Invalid tick bands');
      record.tickBands.forEach((band,i)=>{
        validateField({...band,value:band.tick});if(record.id.startsWith('fixture:')&&band.evidence!=='synthetic-fixture')bad('Fixture tick cannot assert market truth');
        if (!plain(band) || !EVIDENCE.includes(band.evidence) || compare(decimal(band.tick),decimal('0'))<=0) bad('Invalid tick');
        if (band.from!=null && band.to!=null && compare(decimal(band.from),decimal(band.to))>=0) bad('Empty tick band');
        if (i && (record.tickBands[i-1].to==null || band.from==null || compare(decimal(record.tickBands[i-1].to),decimal(band.from))!==0)) bad('Tick bands must be contiguous');
      });
    }
  }
  for (const record of pack.records) if (record.underlyingId && !ids.has(record.underlyingId)) bad('Missing underlying reference');
  // Validate before publishing, then deep-freeze the private snapshot.
  return pack;
}
function freeze(value) { if (value && typeof value === 'object') { Object.values(value).forEach(freeze); Object.freeze(value); } return value; }
export function createRegistry(input) {
  const pack = freeze(validatePack(structuredClone(input)));
  const records = new Map(pack.records.map(r=>[r.id,r]));
  return Object.freeze({
    version:pack.version, records:Object.freeze([...records.values()]),
    get:id=>records.get(id) || null,
    resolve(alias,at=null) {
      if(at!=null&&!Number.isFinite(at))bad('Invalid alias reference time');
      const matches = pack.records.filter(r=>r.aliases.some(a=>a.namespace===alias.namespace && a.venue===alias.venue && a.symbol===alias.symbol && (at==null || ((!a.effectiveFrom || Date.parse(a.effectiveFrom)<=at) && (!a.effectiveTo || at<Date.parse(a.effectiveTo))))));
      return {status:matches.length===1?'resolved':matches.length?'ambiguous':'unknown',candidates:matches,record:matches.length===1?matches[0]:null};
    },
    search({q='',assetClass='',venue='',currency='',fixtures=false,offset=0,limit=100}={}) {
      if (typeof q!=='string' || q.length>64 || !Number.isSafeInteger(offset) || offset<0 || !Number.isSafeInteger(limit) || limit<1 || limit>100) bad('Invalid search');
      const needle=q.toLowerCase();
      const selected=pack.records.filter(r=>(fixtures || !r.id.startsWith('fixture:')) && (!assetClass || r.assetClass===assetClass) && (!venue || r.venue===venue) && (!currency || r.currency===currency) && (!needle || [r.id,r.name,...r.aliases.map(a=>a.symbol)].some(s=>s.toLowerCase().includes(needle))));
      return {version:pack.version,total:selected.length,next:offset+limit<selected.length?offset+limit:null,records:selected.slice(offset,offset+limit)};
    }
  });
}
const gcd=(a,b)=>{a=a<0n?-a:a;while(b){[a,b]=[b,a%b];}return a||1n;};
export function rational(n,d=1n) { if(d===0n)bad('Zero denominator');if(d<0n){n=-n;d=-d;}const g=gcd(n,d);return {n:n/g,d:d/g}; }
export function decimal(value) {
  if (typeof value==='number') { if(!Number.isFinite(value) || (Number.isInteger(value) && !Number.isSafeInteger(value))) bad('Unsafe numeric input; supply original decimal string'); value=String(value); }
  if(typeof value!=='string' || value.length>256)bad('Exact value must be a bounded decimal string');
  const m=/^([+-]?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d{1,2}))?$/.exec(value);if(!m)bad('Invalid decimal');
  const scale=(m[3]?.length||0)-Number(m[4]||0);if(Math.abs(scale)>100)bad('Unsupported scale');
  const n=BigInt(m[2]+(m[3]||''))*(m[1]==='-'?-1n:1n);return scale>=0?rational(n,10n**BigInt(scale)):rational(n*10n**BigInt(-scale));
}
export const compare=(a,b)=>a.n*b.d<b.n*a.d?-1:a.n*b.d>b.n*a.d?1:0;
export const add=(a,b)=>rational(a.n*b.d+b.n*a.d,a.d*b.d);
export const multiply=(a,b)=>rational(a.n*b.n,a.d*b.d);
export function exactText(value) {
  let {n,d}=value;const sign=n<0n?'-':'';if(n<0n)n=-n;
  let rest=n%d,result=sign+String(n/d);if(!rest)return result;result+='.';
  for(let i=0;rest && i<100;i++){rest*=10n;result+=String(rest/d);rest%=d;}
  if(rest)bad('Non-terminating/unsupported display precision');return result;
}
export function safeChartNumber(value) {
  const exact=typeof value==='object'?value:decimal(value),repr=exactText(exact),num=Number(repr);
  if(!Number.isFinite(num) || compare(decimal(num),exact)!==0)bad('Unsafe chart conversion; original value retained');return num;
}
export function tickAt(record,price) {
  if(!record)return null;
  const band=record.tickBands?.find(b=>(b.from==null || compare(price,decimal(b.from))>=0) && (b.to==null || compare(price,decimal(b.to))<0));
  if(band)return decimal(band.tick);
  const field=record.fields.tick;return field?.value!=null?decimal(field.value):null;
}
export function gridStatus(record,price) { const p=decimal(price),tick=tickAt(record,p);return tick?{status:(p.n*tick.d)%(p.d*tick.n)===0n?'on-grid':'off-grid',tick:exactText(tick)}:{status:'unknown',tick:null}; }
export function resolveDataset(registry,dataset) {
  if(!registry)return {status:'unknown',record:null,candidates:[]};
  const fixture=dataset.provenance?.s00ReferenceId;
  if(dataset.kind==='synthetic' && typeof fixture==='string' && fixture.startsWith('fixture:')) { const r=registry.get(fixture);return {status:r?'resolved':'unknown',record:r,candidates:r?[r]:[]}; }
  if(dataset.kind!=='recorded')return {status:'unknown',record:null,candidates:[]};
  const symbol=dataset.contract,namespace=dataset.provenance?.provider;
  if(typeof namespace!=='string'||typeof symbol!=='string')return {status:'unknown',record:null,candidates:[]};
  const venue=dataset.provenance?.venue;
  if(typeof venue==='string')return registry.resolve({namespace,venue,symbol});
  // Legacy datasets lack venue: bind only if qualified installed aliases identify one record.
  const candidates=registry.records.filter(r=>r.aliases.some(a=>a.namespace===namespace&&a.symbol===symbol));
  return {status:candidates.length===1?'resolved':candidates.length?'ambiguous':'unknown',record:candidates.length===1?candidates[0]:null,candidates};
}
export function displayPolicy(record) {
  const tick=record?.fields.tick?.value ?? record?.tickBands?.[0]?.tick;
  if(tick==null)return {status:'legacy',precision:2,minMove:.25,reason:'Legacy display policy; tick rule unverified'};
  try {const s=exactText(decimal(tick)),precision=s.includes('.')?s.split('.')[1].length:0;if(precision>8)bad('Precision exceeds renderer support');return {status:record.id.startsWith('fixture:')?'fixture':'source',precision,minMove:safeChartNumber(tick),reason:record.id.startsWith('fixture:')?'Synthetic fixture display; no market-rule claim':'Source-backed product display; historical effective range may be unknown'};}
  catch(e){return {status:'blocked',reason:String(e.message)};}
}
/** @param {any} value @param {any} record */
export function formatPrice(value,record=null) {
  try {const raw=exactText(decimal(value)),policy=displayPolicy(record);if(policy.status==='blocked')return 'Blocked: '+policy.reason;
    const [whole,part='']=raw.split('.');return policy.precision?whole+'.'+part.padEnd(policy.precision,'0'):raw;
  }catch(e){return 'Blocked: '+e.message;}
}

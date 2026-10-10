import {decimal,compare,validId,safeChartNumber} from './instruments.mjs';
// S01 fixture history contract. Times are UTC seconds; raw decimal strings remain strings.
export const HISTORY_SCHEMA='tradedesk.fixture-history/1;ordered-availability;exact-decimal;reducer/1;execution-images/1;synthetic-mbp/1;persistence-tiles/1;synthetic-mbo/1';
export const canonical=value=>JSON.stringify(value,(_,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);
const fail=message=>{throw Error('History: '+message);};
const object=v=>v&&typeof v==='object'&&!Array.isArray(v);
const text=v=>typeof v==='string'&&v.length>0&&v.length<=256;
const time=v=>Number.isSafeInteger(v)&&v>=0;
const keys=(v,names)=>{if(!object(v)||Object.keys(v).some(k=>!names.includes(k)))fail('unsupported fields');};
export function validateManifest(value){
 keys(value,['schemaVersion','reducerVersion','id','fixture','source','references','calendar','schemaHash','instruments','executionConventions','bookConventions','heatmapConventions','mboConventions']);
 if(value.schemaVersion!==1||value.reducerVersion!==1||!validId(value.id)||value.fixture!==true||!object(value.source)||value.source.evidence!=='synthetic-fixture'||!text(value.source.label))fail('unsupported manifest or non-fixture source');
 for(const name of ['references','calendar'])if(!object(value[name])||!text(value[name].version)||!/^[a-f0-9]{64}$/.test(value[name].sha256)||value[name].coverage!=='unknown-market-coverage')fail('missing pinned reference/calendar evidence');
 if(!/^[a-f0-9]{64}$/.test(value.schemaHash)||!Array.isArray(value.instruments)||!value.instruments.length||value.instruments.length>1000)fail('invalid schema or instrument list');
 const ids=new Set(),datasets=new Set();for(const item of value.instruments){keys(item,['id','datasetId','referenceId','assetClass','label','intervalSeconds']);if(!validId(item.id)||ids.has(item.id)||!/^[a-z0-9-]{1,80}$/.test(item.datasetId)||datasets.has(item.datasetId)||!validId(item.referenceId)||!text(item.assetClass)||!text(item.label)||item.intervalSeconds!==60)fail('invalid instrument binding');ids.add(item.id);datasets.add(item.datasetId);}
 if(value.executionConventions!==undefined){
  const c=value.executionConventions;keys(c,['version','evidence','time','boundary','order','correction','side','bin','intervalSeconds','origin','priceOrigin','widths']);
  if(c.version!==1||c.evidence!=='synthetic-fixture'||c.time!=='utc-integer-seconds'||c.boundary!=='left-closed-right-open'||c.order!=='event-time-then-first-receipt'||c.correction!=='full-image-higher-revision'||c.side!=='stated-buy-sell-unknown'||c.bin!=='floor-half-open-no-price-snapping'||!Number.isSafeInteger(c.intervalSeconds)||c.intervalSeconds<1||!Number.isSafeInteger(c.origin)||typeof c.priceOrigin!=='string'||!object(c.widths))fail('unsupported execution conventions');
  decimal(c.priceOrigin);if(Object.keys(c.widths).length!==ids.size)fail('missing instrument bin convention');for(const [id,width] of Object.entries(c.widths)){if(!ids.has(id)||typeof width!=='string'||compare(decimal(width),decimal('0'))<=0)fail('invalid fixture bin width');}
 }
 if(value.bookConventions!==undefined){
  const c=value.bookConventions;keys(c,['version','evidence','sequence','quantity','recovery','coverage']);
  if(c.version!==1||c.evidence!=='synthetic-fixture'||c.sequence!=='instrument-stream-contiguous'||c.quantity!=='absolute-zero-removes'||c.recovery!=='authoritative-image-only'||c.coverage!=='unknown-market-depth')fail('unsupported book conventions');
 }
 if(value.heatmapConventions!==undefined){
  const c=value.heatmapConventions;keys(c,['version','evidence','timeBasis','timeOrigin','bucketSeconds','captureStart','captureEnd','pricePolicy','coverage','gapPolicy','render','instruments']);
  if(!value.bookConventions||c.version!==1||c.evidence!=='synthetic-fixture'||c.timeBasis!=='available-at'||!Number.isSafeInteger(c.timeOrigin)||!Number.isSafeInteger(c.bucketSeconds)||c.bucketSeconds<1||!time(c.captureStart)||!time(c.captureEnd)||c.captureEnd<=c.captureStart||c.pricePolicy!=='floor-half-open'||c.coverage!=='declared-fixture-range-only'||c.gapPolicy!=='withhold-unknown'||c.render!=='mean-known-fixed-linear-16'||!object(c.instruments)||Object.keys(c.instruments).length!==ids.size)fail('unsupported heatmap conventions');
  for(const [id,p] of Object.entries(c.instruments)){
   keys(p,['quantityUnit','priceOrigin','width','lower','upper','intensityCap','coverageByImage']);if(!ids.has(id)||p.quantityUnit!=='fixture-quantity')fail('invalid heatmap instrument/unit');
   for(const key of ['priceOrigin','width','lower','upper','intensityCap'])if(typeof p[key]!=='string')fail('raw heatmap decimal strings required');
   const origin=decimal(p.priceOrigin),width=decimal(p.width),lower=decimal(p.lower),upper=decimal(p.upper);if(compare(width,decimal('0'))<=0||compare(decimal(p.intensityCap),decimal('0'))<=0||compare(lower,upper)>=0)fail('invalid heatmap bounds/scale');
   const aligned=x=>((x.n*origin.d-origin.n*x.d)*width.d)%(x.d*origin.d*width.n)===0n;
   if(!aligned(lower)||!aligned(upper)||!Array.isArray(p.coverageByImage))fail('invalid heatmap coverage grid');
   const images=new Set();for(const row of p.coverageByImage){keys(row,['imageId','lower','upper']);if(!validId(row.imageId)||images.has(row.imageId)||typeof row.lower!=='string'||typeof row.upper!=='string')fail('invalid image coverage identity');images.add(row.imageId);const l=decimal(row.lower),u=decimal(row.upper);if(compare(l,u)>0||compare(l,lower)<0||compare(u,upper)>0||!aligned(l)||!aligned(u))fail('invalid image coverage range');}
  }
 }
 if(value.mboConventions!==undefined){
  const c=value.mboConventions,expected={version:1,evidence:'synthetic-fixture',identity:'instrument-stream-order',image:'complete-replacement',update:'explicit-add-full-replace-remove',sequence:'instrument-stream-contiguous',recovery:'higher-image-or-new-stream',reset:'retire-stream-image-required',time:'available-at',coverage:'declared-synthetic-universe-only',priority:'unknown',removalCause:'unknown',quantityUnit:'fixture-quantity'};
  keys(c,Object.keys(expected));for(const [key,want] of Object.entries(expected))if(c[key]!==want)fail('unsupported MBO conventions');
 }
 return structuredClone(value);
}
export function validateEvents(input,manifest,{afterSequence=0,afterAvailableAt=0}={}){
 validateManifest(manifest);if(!Array.isArray(input)||input.length>100000)fail('event batch capacity');
 const instruments=new Set(manifest.instruments.map(i=>i.id));let sequence=afterSequence,available=afterAvailableAt;
 for(const e of input){
  keys(e,['sequence','id','instrumentId','kind','eventTime','availableAt','data']);
  if(!Number.isSafeInteger(e.sequence)||e.sequence!==++sequence||!validId(e.id)||!instruments.has(e.instrumentId)||!['bar','correction','trade','execution','execution-correction','snapshot','gap','reset','book-image','book-update','book-gap','book-reset','mbo-image','mbo-add','mbo-replace','mbo-remove','mbo-gap','mbo-reset'].includes(e.kind)||!time(e.eventTime)||!time(e.availableAt)||e.availableAt<e.eventTime||e.availableAt<available||!object(e.data))fail('invalid receipt order/availability/identity');available=e.availableAt;
  if(e.kind.startsWith('mbo-')){
   if(!manifest.mboConventions)fail('MBO conventions required');const d=e.data;
   if(e.kind==='mbo-gap'||e.kind==='mbo-reset'){keys(d,['reason']);if(!text(d.reason))fail('MBO quality reason required');continue;}
   keys(d,e.kind==='mbo-image'?['streamId','mboSequence','complete','orders']:e.kind==='mbo-remove'?['streamId','mboSequence','orderId']:['streamId','mboSequence','order']);
   if(!validId(d.streamId)||!Number.isSafeInteger(d.mboSequence)||d.mboSequence<1)fail('invalid MBO stream/sequence');
   if(e.kind==='mbo-remove'){if(!validId(d.orderId))fail('invalid MBO remove identity');continue;}
   const orders=e.kind==='mbo-image'?d.orders:[d.order];if(e.kind==='mbo-image'&&d.complete!==true||!Array.isArray(orders)||orders.length>100000)fail('complete MBO image required');const seen=new Set();
   for(const row of orders){keys(row,['orderId','side','price','quantity']);if(!validId(row.orderId)||seen.has(row.orderId)||!['bid','ask'].includes(row.side)||typeof row.price!=='string'||typeof row.quantity!=='string')fail('invalid/duplicate MBO order');seen.add(row.orderId);decimal(row.price);if(compare(decimal(row.quantity),decimal('0'))<=0)fail('MBO quantity must be positive raw decimal');}continue;
  }
  if(e.kind.startsWith('book-')){
   if(!manifest.bookConventions)fail('book conventions required');const d=e.data;
   if(e.kind==='book-gap'||e.kind==='book-reset'){keys(d,['reason']);if(!text(d.reason))fail('book quality reason required');continue;}
   keys(d,e.kind==='book-image'?['streamId','bookSequence','bids','asks']:['streamId','bookSequence','changes']);
   if(!validId(d.streamId)||!Number.isSafeInteger(d.bookSequence)||d.bookSequence<1)fail('invalid book stream/sequence');
   const lists=e.kind==='book-image'?[d.bids,d.asks]:[d.changes];
   for(const rows of lists){if(!Array.isArray(rows)||rows.length>100000)fail('invalid book level batch');const seen=new Set();for(const row of rows){
    keys(row,e.kind==='book-image'?['price','quantity']:['side','price','quantity']);
    if(e.kind==='book-update'&&!['bid','ask'].includes(row.side))fail('invalid book side');
    if(typeof row.price!=='string'||typeof row.quantity!=='string')fail('raw book decimal strings required');
    const price=decimal(row.price),quantity=decimal(row.quantity);if(compare(quantity,decimal('0'))<0||e.kind==='book-image'&&compare(quantity,decimal('0'))===0)fail('invalid book quantity');
    // Compare numeric prices exactly: lexical aliases cannot create duplicate levels.
    const key=(row.side??'')+':'+price.n+'/'+price.d;if(seen.has(key))fail('duplicate numeric book level');seen.add(key);
   }}continue;
  }
  if(e.kind==='execution'||e.kind==='execution-correction'){
   if(!manifest.executionConventions)fail('execution conventions required');keys(e.data,['executionId','revision','price','size','side']);const d=e.data;
   if(!validId(d.executionId)||!Number.isSafeInteger(d.revision)||d.revision<0||e.kind==='execution'&&d.revision!==0||e.kind==='execution-correction'&&d.revision<1)fail('invalid execution identity/revision');
   for(const k of ['price','size']){if(typeof d[k]!=='string')fail('raw execution decimal strings required');decimal(d[k]);}if(compare(decimal(d.size),decimal('0'))<=0||!['buy','sell','unknown'].includes(d.side))fail('invalid execution size/side');
   continue;
  }
  if(e.kind==='bar'||e.kind==='correction'){
   keys(e.data,['barId','revision','time','open','high','low','close','volume']);
   const d=e.data;if(!validId(d.barId)||!time(d.time)||d.time%60||d.time+60>e.eventTime||!Number.isSafeInteger(d.revision)||d.revision<(e.kind==='correction'?1:0)||e.kind==='bar'&&d.revision!==0)fail('invalid bar identity/time/revision');
   for(const k of ['open','high','low','close','volume']){if(typeof d[k]!=='string')fail('raw numbers require decimal strings');decimal(d[k]);}
   if(compare(decimal(d.high),decimal(d.low))<0||compare(decimal(d.high),decimal(d.open))<0||compare(decimal(d.high),decimal(d.close))<0||compare(decimal(d.low),decimal(d.open))>0||compare(decimal(d.low),decimal(d.close))>0||compare(decimal(d.volume),decimal('0'))<0)fail('invalid exact OHLCV');
  }else if(e.kind==='trade'){
   keys(e.data,['price','size','side']);for(const k of ['price','size']){if(typeof e.data[k]!=='string')fail('raw trade numbers require decimal strings');decimal(e.data[k]);}if(compare(decimal(e.data.size),decimal('0'))<=0||!['buy','sell','unknown'].includes(e.data.side))fail('invalid trade');
  }else if(e.kind==='snapshot'){keys(e.data,['price']);if(typeof e.data.price!=='string')fail('raw snapshot requires decimal string');decimal(e.data.price);}
  else{keys(e.data,['reason']);if(!text(e.data.reason))fail('quality reason required');}
 }
 return structuredClone(input);
}
export function fixtureDataset(manifest,instrument){
 return {id:instrument.datasetId,instrument:instrument.label,contract:instrument.id,kind:'synthetic',source:manifest.source.label,intervalSeconds:60,quality:'S01 FIXTURE REPLAY — invented values; market rules/coverage unknown',bars:[{time:120,open:0,high:0,low:0,close:0,volume:0}],provenance:{s01HistoryId:manifest.id,s01InstrumentId:instrument.id,s00ReferenceId:instrument.referenceId,syntheticFixture:true}};
}
export function chartBars(state,instrumentId){
 // Convert a derived rendering copy only. Any unsafe conversion fails before publishing a chart.
 return Object.values(state.bars[instrumentId]||{}).sort((a,b)=>a.time-b.time).map(raw=>({time:raw.time,...Object.fromEntries(['open','high','low','close','volume'].map(k=>[k,safeChartNumber(raw[k])]))}));
}

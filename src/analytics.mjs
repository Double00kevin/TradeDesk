// Selected V2 pure rules: levels/options_levels.py, levels/engine.py and
// dashboard/volume_profile.py at 54bfd8178b4249c6d47d4638c5d31fa783601bdc.
// Never imports a provider, store, runner or account API.
export function gex(chain) {
  if (!Number.isFinite(chain.spot) || !Number.isFinite(chain.ratio) || !(chain.spot > 0) || !(chain.ratio > 0)) throw Error('Invalid options spot/projection ratio');
  const rows = new Map(); let excluded = 0; const snapshotDay=Number.isFinite(chain.capturedAt)?new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(chain.capturedAt*1000)):null;
  for (const c of chain.contracts) {
    if (!['CALL', 'PUT'].includes(c.put_call) || !Number.isFinite(c.gamma) || c.gamma < 0 || !Number.isFinite(c.open_interest) || c.open_interest < 0 || c.multiplier !== 100 || !Number.isFinite(c.strike) || c.strike<=0 || (snapshotDay && (!/^\d{4}-\d{2}-\d{2}/.test(c.expiration_date||'') || c.expiration_date.slice(0,10)<snapshotDay))) { excluded++; continue; }
    const value = c.gamma * c.open_interest * 100 * chain.spot ** 2; if(!Number.isFinite(value)){excluded++;continue;}
    const row = rows.get(c.strike) || { strike: c.strike, call: 0, put: 0, net: 0 };
    c.put_call === 'CALL' ? row.call += value : row.put -= value;
    row.net = row.call + row.put; rows.set(c.strike, row);
  }
  if (!rows.size) throw Error('No usable recorded Greeks/OI');
  const strikes = [...rows.values()].sort((a,b) => a.strike - b.strike);
  const gaps = new Map(); for (let i=1;i<strikes.length;i++) { const gap=Number((strikes[i].strike-strikes[i-1].strike).toFixed(6)); gaps.set(gap,(gaps.get(gap)||0)+1); }
  const native = [...gaps].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0]?.[0] || 0;
  const call = strikes.filter(s=>s.net>0&&s.strike>=chain.spot-native/2).sort((a,b)=>b.net-a.net||a.strike-b.strike)[0]?.strike ?? null;
  const put = strikes.filter(s=>s.net<0&&s.strike<=chain.spot+native/2).sort((a,b)=>a.net-b.net||b.strike-a.strike)[0]?.strike ?? null;
  const peak = [...strikes].sort((a,b)=>Math.abs(b.net)-Math.abs(a.net)||a.strike-b.strike)[0].strike;
  let cumulative = 0, previous = null, flip = null;
  for (const s of strikes) {
    cumulative += s.net;
    if (cumulative===0) {flip=s.strike;break;}
    if (previous&&previous.value*cumulative<0) {flip=previous.strike-previous.value/(cumulative-previous.value)*(s.strike-previous.strike);break;}
    previous={strike:s.strike,value:cumulative};
  }
  const levels = [['Call wall',call],['Put wall',put],['Peak GEX strike',peak],['Cumulative-strike flip',flip]].filter(([,price])=>price!==null).map(([label,price])=>({label,sourcePrice:price,price:price*chain.ratio}));
  return {expiryConvention:'Recorded ETF expiration date >= snapshot America/New_York date; same-day included, no intraday expiry inferred',strikes,totalCall:strikes.reduce((n,s)=>n+s.call,0),totalPut:strikes.reduce((n,s)=>n+s.put,0),net:strikes.reduce((n,s)=>n+s.net,0),call,put,peak,flip,levels,excluded,method:'cumulative_strike_gex_proxy_v1',sign:'+call/Ã¢Ë†â€™put; convention, not observed dealer inventory',units:'USD gamma per 100% underlying move; not per 1%',flipMeaning:'Cumulative ascending-strike zero cross; not gamma repricing or a proven regime boundary'};
}
function contractKey(value) { const match=/^\/?(NQ|ES)([HMUZ])(?:20)?(\d{1,2})$/.exec(value||''); return match ? match[1]+match[2]+Number(match[3])%10 : value; }
export function optionsAsOf(dataset, bars, maxAge=180) {
  if(dataset.provenance?.archiveObservation)return {status:'unavailable',reason:'Archival completion unverified; no sample options supplied',chain:null,result:null,age:null};
  if(dataset.provenance?.restObservation)return {status:'unavailable',reason:'REST options stored separately; finality and map selection unverified',chain:null,result:null,age:null};
  if (!bars.length || dataset.kind!=='recorded') return {status:'unavailable',reason:'No recorded options at this cursor',chain:null,result:null,age:null};
  const at=bars.at(-1).time+dataset.intervalSeconds;
  const chains=(dataset.options||[]).filter(c=>c.instrument===dataset.instrument&&contractKey(c.contract)===contractKey(dataset.contract)&&c.availableAt<=at);
  const chain=chains.sort((a,b)=>b.availableAt-a.availableAt)[0];
  if (!chain) return {status:'unavailable',reason:'No saved snapshot received by replay cursor',chain:null,result:null,age:null};
  const age=at-chain.availableAt;let result;try{result=gex(chain);}catch(e){return {status:"unavailable",reason:String(e),chain,result:null,age};}
  return {status:age>maxAge?'stale':'as-of',reason:age>maxAge?'Snapshot stale relative to replay; overlay withheld':'Recorded snapshot available by replay cursor',chain,result,age};
}
export function volumeProfile(bars, size, fraction=.7) {
  if (!(size>0) || !(fraction>0&&fraction<=1)) throw Error('Invalid profile bucket/value area');
  const totals=new Map(); let total=0;
  for (const b of bars) {
    if (!(b.volume>0)) continue;
    const first=Math.floor(b.low/size),last=Math.floor(b.high/size); if(last-first>10000) throw Error('Profile range too large');
    total+=b.volume;
    if(first===last) totals.set(first,(totals.get(first)||0)+b.volume);
    else for(let i=first;i<=last;i++){const overlap=Math.min(b.high,(i+1)*size)-Math.max(b.low,i*size);if(overlap>0)totals.set(i,(totals.get(i)||0)+b.volume*overlap/(b.high-b.low));}
  }
  if(!totals.size) return null;
  const indices=[...totals.keys()].sort((a,b)=>a-b);const poc=[...totals].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0][0];let low=poc,high=poc,running=totals.get(poc);
  const min=indices[0],max=indices.at(-1);
  while(running<total*fraction&&(low>min||high<max)){const up=high<max?(totals.get(high+1)||0):-1,down=low>min?(totals.get(low-1)||0):-1;if(up>=down&&high<max)running+=totals.get(++high)||0;else running+=totals.get(--low)||0;}
  return {poc:(poc+.5)*size,val:low*size,vah:(high+1)*size,total,bucketSize:size,valueArea:fraction,buckets:indices.map(i=>({low:i*size,high:(i+1)*size,volume:totals.get(i)})),method:'OHLCV uniform range allocation, approximate; not trade-at-price/footprint'};
}
export function sessionKey(time,instrument) {
  const futures=['NQ','ES'].includes(instrument),zone=futures?'America/Chicago':'America/New_York',anchor=futures?17*60:9*60+30;
  const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(time*1000)).map(p=>[p.type,p.value]));
  let day=Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day));if(Number(parts.hour)*60+Number(parts.minute)<anchor)day-=86400000;
  return new Date(day).toISOString().slice(0,10);
}
export function flow(bars,instrument) {
  let key=null,known=0,unknown=0,volume=0;const points=[];
  for(const b of bars){const next=sessionKey(b.time,instrument);if(next!==key){key=next;known=0;unknown=0;volume=0;}const valid=Number.isFinite(b.buyVolume)&&Number.isFinite(b.sellVolume);known+=valid?b.buyVolume-b.sellVolume:0;unknown+=valid?(Number.isFinite(b.unknownVolume)?b.unknownVolume:Math.max(0,b.volume-b.buyVolume-b.sellVolume)):b.volume;volume+=b.volume;points.push({time:b.time,value:known,unknown});}
  return {delta:unknown>0?null:known,knownDelta:known,unknownVolume:unknown,totalVolume:volume,points,basis:unknown===volume&&volume>0?'No recorded aggressor side; total delta/CVD unknown':unknown>0?'Partial known aggressor delta; total unknown, unknown volume excluded':'Recorded known aggressor delta within loaded slice',completeSession:false};
}
export function sessionLevels(bars,instrument,provenance={}) {
  if(provenance.archiveObservation===true)return {high:null,low:null,open:null,complete:false,label:'Archival completion unverified; session levels withheld'};
  if(provenance.restObservation===true || !bars.length || bars.some(b=>b.finality==='unverified REST observation'))return {high:null,low:null,open:null,complete:false,label:'REST completion unverified; session levels withheld'};
  const last=bars.at(-1),key=sessionKey(last.time,instrument),selected=bars.filter(b=>sessionKey(b.time,instrument)===key);
  // RTH open is displayed only if the actual first cash-minute bar exists.
  const date=new Date(last.time*1000).toISOString().slice(0,10);
  const open=selected.find(b=>{const p=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:'America/New_York',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(new Date(b.time*1000)).map(x=>[x.type,x.value]));return p.hour==='09'&&p.minute==='30'&&new Date(b.time*1000).toISOString().slice(0,10)===date;});
  return {high:Math.max(...selected.map(b=>b.high)),low:Math.min(...selected.map(b=>b.low)),open:open?.open??null,complete:false,label:'Loaded session slice high/low; RTH open only if actually recorded'};
}

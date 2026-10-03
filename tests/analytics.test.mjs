import test from 'node:test';import assert from 'node:assert/strict';import {gex,optionsAsOf,volumeProfile,flow,sessionLevels,sessionKey} from '../src/analytics.mjs';
const contract=(put_call,strike,gamma,open_interest)=>({put_call,strike,gamma,open_interest,multiplier:100});
test('Independent QQQ/NQ and SPY/ES GEX units, signs and ratio projection',()=>{
 for(const [underlying,instrument,spot,ratio] of [['QQQ','NQ',100,40],['SPY','ES',200,10]]){
  const scale=spot/100;const chain={underlying,instrument,spot,ratio,contracts:[contract('PUT',90*scale,.01,100),contract('CALL',100*scale,.02,100),contract('CALL',110*scale,.01,100)]};
  const r=gex(chain),unit=spot**2;assert.equal(r.totalCall,300*unit);assert.equal(r.totalPut,-100*unit);assert.equal(r.net,200*unit);assert.equal(r.flip,95*scale);assert.equal(r.call,100*scale);assert.equal(r.put,90*scale);assert.equal(r.peak,100*scale);assert.equal(r.levels.find(x=>x.label==='Cumulative-strike flip').price,95*scale*ratio);
 }
 assert.equal(gex({spot:100,ratio:1,contracts:[contract('CALL',100,.01,1)]}).flip,null);
});
test('Options use receipt availability, contract identity and stale withholding without lookahead',()=>{
 const c={instrument:'NQ',contract:'/NQZ26',availableAt:181,spot:100,ratio:40,contracts:[contract('CALL',100,.01,1)]};const d={instrument:'NQ',contract:'NQZ6',kind:'recorded',intervalSeconds:60,options:[c]};
 assert.equal(optionsAsOf(d,[{time:120}]).status,'unavailable');assert.equal(optionsAsOf(d,[{time:180}]).status,'as-of');assert.equal(optionsAsOf(d,[{time:600}]).status,'stale');assert.equal(optionsAsOf({...d,contract:'NQH7'},[{time:180}]).status,'unavailable');assert.equal(optionsAsOf({...d,kind:'synthetic'},[{time:180}]).status,'unavailable');
});
test('Approximate profile conserves volume and has independent POC/VA tie semantics',()=>{
 const r=volumeProfile([{low:10,high:12,volume:100},{low:11,high:11,volume:50}],1);
 assert.deepEqual(r.buckets,[{low:10,high:11,volume:50},{low:11,high:12,volume:100}]);assert.equal(r.total,150);assert.equal(r.poc,11.5);assert.equal(r.val,10);assert.equal(r.vah,12);assert.equal(r.buckets.reduce((n,b)=>n+b.volume,0),150);
 assert.equal(volumeProfile([{low:10,high:12,volume:100}],1).poc,10.5);
});
test('Unknown delta is explicit; no close-in-range estimate and no fabricated session open',()=>{
 const time=Date.parse('2026-09-18T17:00:00Z')/1000;
 const bars=[{time,low:10,high:12,open:10,close:12,volume:100,buyVolume:60,sellVolume:30,unknownVolume:10},{time:time+60,low:11,high:14,open:12,close:13,volume:50}];
 const r=flow(bars,'NQ');assert.equal(r.knownDelta,30);assert.equal(r.unknownVolume,60);assert.equal(r.totalVolume,150);assert.equal(sessionLevels(bars,'NQ').open,null);assert.equal(sessionLevels(bars,'NQ').high,14);
 assert.equal(sessionKey(Date.parse('2026-09-18T21:59:00Z')/1000,'NQ'),'2026-09-17');assert.equal(sessionKey(Date.parse('2026-09-18T22:00:00Z')/1000,'NQ'),'2026-09-18');assert.equal(sessionKey(Date.parse('2026-12-18T23:00:00Z')/1000,'NQ'),'2026-12-18');
});

test('GEX rejects invalid inputs and excludes expired or unknown expiry with explicit date convention',()=>{
 for(const value of [Infinity,NaN,0,-1]){assert.throws(()=>gex({spot:value,ratio:1,contracts:[contract('CALL',100,.01,1)]}));assert.throws(()=>gex({spot:100,ratio:value,contracts:[contract('CALL',100,.01,1)]}));}
 const capturedAt=Date.parse('2026-09-18T17:00:00Z')/1000;
 const good={...contract('CALL',100,.01,1),expiration_date:'2026-09-18T20:00:00Z'};
 const result=gex({spot:100,ratio:2,capturedAt,contracts:[good,{...good,expiration_date:'2026-09-17'},{...good,expiration_date:null},{...good,strike:0},{...good,gamma:-1},{...good,open_interest:Infinity}]});
 assert.equal(result.excluded,5);assert.equal(result.net,10000);assert.match(result.expiryConvention,/same-day included/);
});
test('Options availability at completed minute close excludes half-minute future receipts',()=>{
 const c={instrument:'ES',contract:'ESZ6',availableAt:150,spot:100,ratio:2,contracts:[contract('CALL',100,.01,1)]};const d={kind:'recorded',instrument:'ES',contract:'ESZ6',intervalSeconds:60,options:[c]};
 assert.equal(optionsAsOf(d,[{time:60}]).status,'unavailable');assert.equal(optionsAsOf(d,[{time:120}]).status,'as-of');
 assert.equal(optionsAsOf({...d,options:[{...c,availableAt:180.01}]},[{time:120}]).status,'unavailable');
 assert.equal(optionsAsOf({...d,options:[{...c,availableAt:180}]},[{time:120}]).status,'as-of');
});

test('Aggressor totals reject invalid partitions and unknown ETF total delta remains null',async()=>{
 const {validateDataset,syntheticDataset}=await import('../src/math.mjs');const d=syntheticDataset();d.bars[0]={...d.bars[0],buyVolume:60,sellVolume:50,unknownVolume:0};assert.throws(()=>validateDataset(d),/aggressor/);
 const time=Date.parse('2026-09-18T17:00:00Z')/1000;assert.equal(flow([{time,volume:100}], 'QQQ').delta,null);assert.equal(flow([{time,volume:100,buyVolume:60,sellVolume:40,unknownVolume:0}], 'NQ').delta,20);
 const r=flow([{time,volume:100,buyVolume:60,sellVolume:40,unknownVolume:0},{time:Date.parse('2026-09-18T22:00:00Z')/1000,volume:20,buyVolume:5,sellVolume:15,unknownVolume:0}], 'NQ');assert.equal(r.knownDelta,-10);assert.equal(r.totalVolume,20);
});
test('Unusable saved options retain provenance and report unknown rather than throw',()=>{
 const c={instrument:'ES',contract:'ESZ6',availableAt:120,capturedAt:120,spot:100,ratio:2,contracts:[{...contract('CALL',100,.01,1),expiration_date:null}]};const result=optionsAsOf({instrument:'ES',contract:'ESZ6',kind:'recorded',intervalSeconds:60,options:[c]},[{time:60}]);assert.equal(result.status,'unavailable');assert.equal(result.result,null);assert.equal(result.chain,c);
});

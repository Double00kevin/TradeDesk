import test from 'node:test';
import assert from 'node:assert/strict';
import {selectMap} from '../src/options-map.mjs';
import {gex} from '../src/analytics.mjs';
const at=Date.parse('2026-10-03T02:00:00Z')/1000; // NY date is Oct 2
function fixture(underlying='QQQ'){
 const spot=underlying==='QQQ'?500:600,contracts=[];
 for(const expiration_date of ['2026-10-01','2026-10-02','2026-10-09','2026-11-16','2026-11-17'])for(let n=-45;n<=45;n++)for(const put_call of ['CALL','PUT'])contracts.push({symbol:`${expiration_date}:${n}:${put_call}`,expiration_date,strike:spot+n,put_call,delta:.5,gamma:.01,theta:-.1,vega:.2,rho:.1,open_interest:put_call==='CALL'?2:1,multiplier:100});
 return {underlying,spot,capturedAt:at,ratio:underlying==='QQQ'?40:10,contracts,greekSource:'synthetic native-like Greeks; not provider observations'};
}
test('full 45 calendar-day inclusive boundary, 80 total strikes per expiry, tie lower first',()=>{
 const s=selectMap(fixture(),'full_45d_80');assert.equal(s.contracts.length,480);assert.deepEqual(s.coverage.map(c=>c.expiration),['2026-10-02','2026-10-09','2026-11-16']);
 assert.ok(s.coverage.every(c=>c.strikes===80));assert.equal(Math.min(...s.contracts.map(c=>c.strike)),460);assert.equal(Math.max(...s.contracts.map(c=>c.strike)),539);
 assert.equal(s.excluded.date,364);assert.match(s.expiryConvention,/exact expiry time unknown/);
});
test('research and legacy selection stay explicitly separate from full chart coverage',()=>{
 assert.equal(selectMap(fixture(),'near2_40').contracts.length,160);assert.equal(selectMap(fixture(),'near2_10_legacy').contracts.length,40);
 assert.throws(()=>selectMap(fixture(),'unknown'));assert.throws(()=>selectMap({...fixture(),spot:NaN},'full_45d_80'));
});
test('independent QQQ/NQ and SPY/ES signed numeric totals and projected walls',()=>{
 for(const underlying of ['QQQ','SPY']){
 const s=selectMap(fixture(underlying),'full_45d_80'),r=gex(s),unit=.01*100*s.spot*s.spot;
 assert.equal(r.totalCall,240*2*unit);assert.equal(r.totalPut,-240*unit);assert.equal(r.net,240*unit);
 for(const level of r.levels)assert.equal(level.price,level.sourcePrice*(underlying==='QQQ'?40:10));
 assert.equal(r.flip,null);assert.match(s.greekSource,/synthetic/);
 }
});
test('missing Greeks/OI excluded before nearest-strike bound with counted coverage',()=>{
 const s=fixture();s.contracts[182].delta=null;s.contracts[183].open_interest=null;
 const result=selectMap(s,'near2_40');assert.equal(result.excluded.greeks,1);assert.equal(result.excluded.oi,1);
 const model=selectMap({...fixture(),greekSource:'historical BSM estimates'},'near2_40');assert.match(model.greekSource,/historical BSM/);assert.equal(model.oiAsOf,'unknown');
});
test('strict calendar validity and input map lineage never widen legacy observations',()=>{
 const input={...fixture(),mapView:'near2_10_legacy',mapDefinition:{strikes:10}};
 input.contracts=selectMap(input,'near2_10_legacy').contracts;
 const result=selectMap(input,'full_45d_80');assert.equal(result.contracts.length,40);assert.equal(result.mapView,'near2_10_legacy');assert.equal(result.inputMapView,'near2_10_legacy');assert.equal(result.requestedMapView,'full_45d_80');assert.equal(result.inputMapDefinition.strikes,10);assert.equal(result.canWiden,false);
 const bad={...fixture(),capturedAt:Date.parse('2026-02-01T18:00Z')/1000,contracts:[{...fixture().contracts[0],expiration_date:'2026-02-30'}]};assert.equal(selectMap(bad,'full_45d_80').contracts.length,0);
});
test('missing nearest strike excluded before cap; separate grids and 81-strike tie',()=>{
 const input=fixture();input.contracts=input.contracts.filter(c=>['2026-10-02','2026-10-09'].includes(c.expiration_date)&&Math.abs(c.strike-500)<=40);
 for(const c of input.contracts)if(c.expiration_date==='2026-10-09')c.strike+=.5;
 const full=selectMap(input,'full_45d_80');assert.equal(full.contracts.length,320);assert.deepEqual(full.coverage.map(c=>c.strikes),[80,80]);assert.ok(full.contracts.some(c=>c.strike===460));assert.ok(!full.contracts.some(c=>c.expiration_date==='2026-10-02'&&c.strike===540));
 for(const c of input.contracts)if(c.strike===500)c.gamma=null;
 const research=selectMap(input,'near2_40');assert.equal(research.coverage[0].strikes,40);assert.ok(!research.contracts.some(c=>c.strike===500));assert.ok(research.contracts.some(c=>c.expiration_date==='2026-10-02'&&c.strike===520));
});

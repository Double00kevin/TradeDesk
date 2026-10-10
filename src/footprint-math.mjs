import {decimal,compare,add,multiply,rational,exactText} from './instruments.mjs';
import {executionGroups} from './execution-bars.mjs';

// Bin boundaries are analytical fixture parameters, never exchange tick rules.
const fail=reason=>{throw Error('Footprint calculation blocked: '+reason);};
const zero=()=>decimal('0');
const minus=(a,b)=>add(a,rational(-b.n,b.d));
export function priceBin(price,{width,priceOrigin='0'}={}){
 if(typeof price!=='string'||typeof width!=='string'||typeof priceOrigin!=='string')fail('exact decimal bin inputs required');
 const p=decimal(price),w=decimal(width),o=decimal(priceOrigin);if(compare(w,zero())<=0)fail('positive bin width required');
 const d=minus(p,o),n=d.n*w.d,den=d.d*w.n;let index=n/den;if(n<0n&&n%den)index--;
 const lower=add(o,multiply(w,rational(index))),upper=add(lower,w);
 return {index:String(index),lower:exactText(lower),upper:exactText(upper)};
}
function totals(images){
 let buy=zero(),sell=zero(),unknown=zero();for(const e of images){const size=decimal(e.size);if(e.side==='buy')buy=add(buy,size);else if(e.side==='sell')sell=add(sell,size);else unknown=add(unknown,size);}
 const total=add(add(buy,sell),unknown),known=minus(buy,sell);
 return {buy:exactText(buy),sell:exactText(sell),unknown:exactText(unknown),total:exactText(total),knownDelta:exactText(known),delta:compare(unknown,zero())===0?exactText(known):null};
}
export function footprintBins(input,options){
 // Validate even empty inputs; do not quietly accept an unsupported bin convention.
 priceBin('0',options);
 return executionGroups(input,options).map(g=>{
  const groups=new Map();for(const e of g.executions){const bin=priceBin(e.price,options);let row=groups.get(bin.index);if(!row){row={...bin,executions:[]};groups.set(bin.index,row);}row.executions.push(e);}
  const bins=[...groups.values()].sort((a,b)=>compare(decimal(a.lower),decimal(b.lower))).map(b=>({...b,...totals(b.executions),executionCount:b.executions.length}));
  const result={instrumentId:g.instrumentId,time:g.time,end:g.end,...totals(g.executions),executionCount:g.executions.length,bins:bins.map(({executions,...row})=>row)};
  const conserved=bins.reduce((sum,b)=>add(sum,decimal(b.total)),zero());if(compare(conserved,decimal(result.total))!==0)fail('quantity conservation failed');
  return result;
 });
}

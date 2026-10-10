import {decimal,rational,compare,add,multiply,exactText} from './instruments.mjs';
import {validateManifest,validateEvents} from './history-contracts.mjs';
import {initialHistoryState,reduceHistory} from './history-reducer.mjs';
import {priceBin} from './footprint-math.mjs';
const zero=()=>decimal('0'),ratio=(n,d)=>d?rational(n,d):null,serial=r=>r?{numerator:String(r.n),denominator:String(r.d)}:null;
export function fractionText(r){if(!r)return 'unknown';const value=rational(BigInt(r.numerator),BigInt(r.denominator));try{return exactText(value);}catch{return String(value.n)+'/'+String(value.d);}}
export function heatmapColour(mean,cap,side){
 if(!['bid','ask'].includes(side)||typeof cap!=='string'||compare(decimal(cap),zero())<=0)throw Error('Heatmap: invalid side/cap');if(!mean)return {band:null,colour:null,clipped:false};
 const q=rational(BigInt(mean.numerator),BigInt(mean.denominator)),scale=decimal(cap);if(compare(q,zero())<0)throw Error('Heatmap: negative mean');
 const n=q.n*scale.d*16n,d=q.d*scale.n,ceil=(n+d-1n)/d,band=Number(ceil>16n?16n:ceil),end=side==='bid'?[85,184,255]:[255,179,92];
 return {band,colour:'#'+[20,33,44].map((base,i)=>(base+Math.floor((end[i]-base)*band/16)).toString(16).padStart(2,'0')).join(''),clipped:compare(q,scale)>0};
}
const safe=n=>{if(n<BigInt(Number.MIN_SAFE_INTEGER)||n>BigInt(Number.MAX_SAFE_INTEGER))throw Error('Heatmap: unsafe time/grid boundary');return Number(n);};
const floor=(n,d)=>n/d-(n<0n&&n%d?1n:0n);
export function bookTiles(manifest,events,cutoff,{instrumentId,bucketSeconds,width,intensityCap}={}){
 validateManifest(manifest);validateEvents(events,manifest);const c=manifest.heatmapConventions,p=c?.instruments[instrumentId];if(!c||!p)throw Error('Heatmap: explicit fixture coverage required');
 if(!Number.isSafeInteger(cutoff)||cutoff<0)throw Error('Heatmap: invalid cutoff');bucketSeconds??=c.bucketSeconds;width??=p.width;intensityCap??=p.intensityCap;
 if(!Number.isSafeInteger(bucketSeconds)||bucketSeconds<1||typeof width!=='string'||typeof intensityCap!=='string'||compare(decimal(width),zero())<=0||compare(decimal(intensityCap),zero())<=0)throw Error('Heatmap: invalid configurable bucket/bin/cap');
 const first=priceBin(p.lower,{width,priceOrigin:p.priceOrigin}),last=priceBin(p.upper,{width,priceOrigin:p.priceOrigin}),low=BigInt(first.index),high=BigInt(last.index)+(compare(decimal(last.lower),decimal(p.upper))===0?0n:1n),step=BigInt(bucketSeconds),origin=BigInt(c.timeOrigin),start=origin+floor(BigInt(c.captureStart)-origin,step)*step;
 const columns=(BigInt(c.captureEnd)-start+step-1n)/step,rows=high-low;if(rows<1n||rows*columns*2n>4096n)throw Error('Heatmap: fixture projection exceeds 4096-side-cell work budget; source retained');
 const prices=[];for(let k=low;k<high;k++){const lower=add(decimal(p.priceOrigin),multiply(rational(k),decimal(width))),upper=add(lower,decimal(width));prices.push({lower:exactText(lower),upper:exactText(upper)});}
 const times=[];for(let t=start;t<BigInt(c.captureEnd);t+=step)times.push({start:safe(t),end:safe(t+step)});
 const accepted=events.filter(e=>e.availableAt<=cutoff),segments=[];let state=initialHistoryState(),coverage=null,lastTime=c.captureStart,i=0;
 const end=Math.min(cutoff,c.captureEnd),append=at=>{const to=Math.min(at,end);if(to>lastTime){segments.push({start:lastTime,end:to,book:state.books?.[instrumentId]??null,coverage});lastTime=to;}};
 while(i<accepted.length){const at=accepted[i].availableAt;append(at);do{const event=accepted[i++];state=reduceHistory(state,event);if(event.instrumentId===instrumentId&&event.kind==='book-image'&&state.books?.[instrumentId]?.status==='ready'&&state.books[instrumentId].sourceSequence===event.sequence){const override=p.coverageByImage.find(r=>r.imageId===event.id);coverage=override?{lower:override.lower,upper:override.upper}:{lower:p.lower,upper:p.upper};}}while(i<accepted.length&&accepted[i].availableAt===at);}
 append(end);
 const tiles=[];
 for(const price of prices)for(const time of times)for(const side of ['bid','ask']){
  const eligible=Math.max(0,Math.min(time.end,c.captureEnd)-Math.max(time.start,c.captureStart)),elapsed=Math.max(0,Math.min(time.end,end)-Math.max(time.start,c.captureStart)),future=eligible-elapsed;let known=0,partialPrice=0,observed=zero(),complete=zero();const evidence=[];
  for(const segment of segments){const duration=Math.max(0,Math.min(segment.end,time.end)-Math.max(segment.start,time.start));if(!duration)continue;
   const ready=segment.book?.status==='ready'&&segment.coverage,full=ready&&compare(decimal(segment.coverage.lower),decimal(price.lower))<=0&&compare(decimal(segment.coverage.upper),decimal(price.upper))>=0,overlap=ready&&compare(decimal(segment.coverage.lower),decimal(segment.coverage.upper))<0&&compare(decimal(segment.coverage.lower),decimal(price.upper))<0&&compare(decimal(segment.coverage.upper),decimal(price.lower))>0;
   let quantity=zero();if(overlap)for(const row of Object.values(segment.book[side==='bid'?'bids':'asks'])){const q=decimal(row.price);if(compare(q,decimal(price.lower))>=0&&compare(q,decimal(price.upper))<0&&compare(q,decimal(segment.coverage.lower))>=0&&compare(q,decimal(segment.coverage.upper))<0)quantity=add(quantity,decimal(row.quantity));}
   const integral=multiply(quantity,rational(BigInt(duration)));observed=add(observed,integral);if(full){known+=duration;complete=add(complete,integral);}else if(overlap)partialPrice+=duration;
   evidence.push({start:Math.max(segment.start,time.start),end:Math.min(segment.end,time.end),coverage:segment.coverage,fullPriceCoverage:Boolean(full),reason:ready?(full?'declared fixture range':'price-range coverage incomplete'):segment.book?.reason??'before authoritative image',sourceSequence:segment.book?.sourceSequence??0,eventTime:segment.book?.eventTime??null,availableAt:segment.book?.availableAt??null});
  }
  const missing=elapsed-known,mean=known?rational(complete.n,complete.d*BigInt(known)):null,status=!elapsed?'future':missing?'partial':'complete',colour=heatmapColour(status==='complete'?serial(mean):null,intensityCap,side);
  tiles.push({...time,...price,side,quantityDuration:exactText(observed),completeQuantityDuration:exactText(complete),knownSeconds:known,missingSeconds:missing,partialPriceSeconds:partialPrice,elapsedSeconds:elapsed,futureSeconds:future,eligibleSeconds:eligible,meanKnown:serial(mean),coverageFraction:serial(ratio(BigInt(known),BigInt(elapsed))),status,forming:future>0,...colour,evidence});
 }
 return {fixture:true,implementation:'Our P02 persistence heatmap; no Deepcharts equivalence claim',instrumentId,cutoff,configuration:{bucketSeconds,width,intensityCap,priceOrigin:p.priceOrigin,lower:p.lower,upper:p.upper,unit:p.quantityUnit,captureStart:c.captureStart,captureEnd:c.captureEnd,timeOrigin:c.timeOrigin},tiles,completeness:'declared synthetic coverage only; real market depth unknown'};
}

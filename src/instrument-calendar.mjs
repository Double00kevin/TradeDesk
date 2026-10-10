// Bounded UTC calendars, never a weekday/holiday generator.
import {validId,validateField} from './instruments.mjs';
function utc(value){if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)||!Number.isFinite(Date.parse(value))||new Date(value).toISOString().slice(0,19)!==value.slice(0,19))throw Error('Valid explicit UTC instant required');return Date.parse(value);}
export function validateCalendars(input) {
  if(input?.schemaVersion!==1 || typeof input.version!=='string' || !Array.isArray(input.calendars))throw Error('Unsupported calendar pack');
  const pack=structuredClone(input),ids=new Set();
  for(const c of pack.calendars){
    if(!validId(c.id)||ids.has(c.id)||typeof c.zone!=='string'||!Array.isArray(c.days))throw Error('Invalid calendar');ids.add(c.id);
    new Intl.DateTimeFormat('en-US',{timeZone:c.zone}).format(0);
    const dates=new Set();
    for(const day of c.days){
      validateField(day.evidence);if(c.id.startsWith('fixture:')&&day.evidence.evidence!=='synthetic-fixture')throw Error('Fixture calendar cannot assert market truth');if(day.complete&&day.evidence.evidence==='unknown')throw Error('Unknown calendar cannot assert closed coverage');if(!/^\d{4}-\d{2}-\d{2}$/.test(day.tradingDate)||dates.has(day.tradingDate))throw Error('Duplicate/invalid trading date');dates.add(day.tradingDate);
      const start=utc(day.coverageStart),end=utc(day.coverageEnd);
      if(!Number.isFinite(start)||!Number.isFinite(end)||start>=end||!Array.isArray(day.intervals)||typeof day.complete!=='boolean')throw Error('Invalid coverage');
      let previous=start;
      for(const i of day.intervals){const a=utc(i.start),b=utc(i.end);if(!['open','break'].includes(i.state)||!Number.isFinite(a)||!Number.isFinite(b)||a<previous||b<=a||b>end)throw Error('Invalid/overlapping session');previous=b;
        if(i.localStart && localStamp(a,c.zone)!==i.localStart || i.localEnd && localStamp(b,c.zone)!==i.localEnd)throw Error('Timezone offset mismatch');
      }
      for(const auction of day.auctions||[])if(utc(auction)<start||utc(auction)>=end)throw Error('Auction outside coverage');
    }
    const cover=c.days.map(d=>[Date.parse(d.coverageStart),Date.parse(d.coverageEnd)]).sort((a,b)=>a[0]-b[0]);if(cover.some((d,i)=>i&&d[0]<cover[i-1][1]))throw Error('Overlapping calendar coverage');
  }
  return pack;
}
export function localStamp(at,zone){const parts=new Intl.DateTimeFormat('en-CA',{timeZone:zone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'}).formatToParts(at);const p=Object.fromEntries(parts.map(p=>[p.type,p.value]));return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}`;}
export function calendarAt(pack,id,instant){
  if(typeof instant!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(instant)||!Number.isFinite(Date.parse(instant)))throw Error('Explicit UTC instant required');
  const at=utc(instant),c=pack.calendars.find(c=>c.id===id);if(!c)return {status:'unknown',reason:'Calendar unavailable; no inferred sessions'};
  const day=c.days.find(d=>Date.parse(d.coverageStart)<=at&&at<Date.parse(d.coverageEnd));if(!day)return {status:'unknown',reason:'Outside bounded calendar examples; complete exchange coverage unverified',zone:c.zone,version:pack.version};
  const interval=day.intervals.find(i=>Date.parse(i.start)<=at&&at<Date.parse(i.end));return {status:interval?.state || (day.complete?'closed':'unknown'),tradingDate:day.tradingDate,evidence:day.evidence,zone:c.zone,version:pack.version,reason:'Bounded reference example only; no full exchange coverage',auction:day.auctions?.find(t=>Date.parse(t)===at)||null};
}

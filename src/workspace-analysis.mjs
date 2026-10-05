import {aggregate,sma} from './math.mjs';
import {optionsAsOf,volumeProfile,flow,sessionLevels} from './analytics.mjs';
export function chartAnalysis(state,settings,chains){
 const bars=state.bars,display=aggregate(bars,state.timeframe),bar=display.at(-1),average=sma(display,10).at(-1);
 const profile=volumeProfile(bars,settings.bucket),delta=flow(bars,state.dataset.instrument),session=sessionLevels(bars,state.dataset.instrument,state.dataset.provenance);
 let dataset={...state.dataset,options:chains};if(['QQQ','SPY'].includes(dataset.instrument))dataset={...dataset,instrument:dataset.instrument==='QQQ'?'NQ':'ES',contract:dataset.instrument==='QQQ'?'NQZ6':'ESZ6'};
 const options=optionsAsOf(dataset,bars),drawings=settings.drawings.filter(d=>d.dataset===state.dataset.id),levels=[];
 if(bar&&settings.overlays){if(profile)levels.push({label:'Approx POC',price:profile.poc},{label:'Approx VAH',price:profile.vah},{label:'Approx VAL',price:profile.val});if(session.high!==null)levels.push({label:'Slice high',price:session.high},{label:'Slice low',price:session.low});if(session.open!==null)levels.push({label:'RTH open',price:session.open});if(options.status==='as-of'&&options.result)levels.push(...options.result.levels.map(l=>({...l,price:['QQQ','SPY'].includes(state.dataset.instrument)?l.sourcePrice:l.price})));}
 if(bar)levels.push(...drawings.filter(d=>d.type==='horizontal').map(d=>({label:'Drawing',price:d.points[0].price,color:'#f4cc72'})));
 const cvd=delta.totalVolume>delta.unknownVolume?display.map(b=>({time:b.time,value:delta.points.filter(p=>p.time<b.time+state.timeframe).at(-1)?.value||0})):[];
 return {bar,sma:average?.value,profile,delta,session,options,drawings:bar?drawings:[],levels,cvd};
}

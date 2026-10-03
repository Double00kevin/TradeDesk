// Pure selection adapted from V2 options_map_window.py / option_universe.py at
// 54bfd8178b4249c6d47d4638c5d31fa783601bdc. No provider payload/credential imports.
export const mapWindows = Object.freeze({
 full_45d_80: {strikes:80, expirations:null, days:45, purpose:'chart'},
 near2_40: {strikes:40, expirations:2, days:45, purpose:'research'},
 near2_10_legacy: {strikes:10, expirations:2, days:45, purpose:'legacy fixture'}
});
export function selectMap(chain, view) {
 const rule=mapWindows[view];if(!rule)throw Error('Unknown map view');
 if(!['QQQ','SPY'].includes(chain.underlying)||!Number.isFinite(chain.spot)||chain.spot<=0||!Number.isFinite(chain.capturedAt))throw Error('Invalid map identity');
 const day=new Intl.DateTimeFormat('en-CA',{timeZone:'America/New_York',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date(chain.capturedAt*1000));
 const end=new Date(day+'T12:00:00Z');end.setUTCDate(end.getUTCDate()+rule.days);const last=end.toISOString().slice(0,10);
 const groups=new Map();const excluded={date:0,greeks:0,oi:0,invalid:0,expiration:0,strike:0};
 for(const c of chain.contracts){
  const exp=typeof c.expiration_date==='string'?c.expiration_date.slice(0,10):null;
  if(!/^\d{4}-\d{2}-\d{2}$/.test(exp||'')||(!Number.isFinite(Date.parse(exp)) || new Date(exp+'T12:00:00Z').toISOString().slice(0,10)!==exp)||exp<day||exp>last){excluded.date++;continue;}
  if(!['delta','gamma','theta','vega','rho'].every(k=>Number.isFinite(c[k]))){excluded.greeks++;continue;}
  if(!Number.isInteger(c.open_interest)||c.open_interest<0){excluded.oi++;continue;}
  if(!['CALL','PUT'].includes(c.put_call)||!Number.isFinite(c.strike)||c.strike<=0||c.gamma<0||c.multiplier!==100){excluded.invalid++;continue;}
  if(!groups.has(exp))groups.set(exp,new Map());const strikes=groups.get(exp);if(!strikes.has(c.strike))strikes.set(c.strike,[]);strikes.get(c.strike).push(c);
 }
 const dates=[...groups.keys()].sort();const chosen=rule.expirations?dates.slice(0,rule.expirations):dates;const contracts=[];const coverage=[];
 for(const exp of dates){const strikes=groups.get(exp);if(!chosen.includes(exp)){excluded.expiration += [...strikes.values()].flat().length;continue;}
 const nearest=[...strikes.keys()].sort((a,b)=>Math.abs(a-chain.spot)-Math.abs(b-chain.spot)||a-b).slice(0,rule.strikes).sort((a,b)=>a-b);
 coverage.push({expiration:exp,strikes:nearest.length,eligibleStrikes:strikes.size});
 for(const [strike,rows] of strikes)if(!nearest.includes(strike))excluded.strike+=rows.length;
 for(const strike of nearest)contracts.push(...strikes.get(strike).sort((a,b)=>(a.put_call==='CALL'?0:1)-(b.put_call==='CALL'?0:1)||String(a.symbol||'').localeCompare(String(b.symbol||''))));
 }
 return {...chain,inputMapView:chain.mapView||null,inputMapDefinition:chain.mapDefinition||null,mapView:chain.mapView||view,requestedMapView:view,selectionDefinition:rule,contracts,coverage,excluded,greekSource:chain.greekSource||'unknown; native vs model must be supplied',oiAsOf:chain.oiAsOf||'unknown',expiryConvention:'America/New_York date only; exact expiry time unknown',projectionConvention:'saved futures quote / ETF quote; distinct from computation spot',coverageClaim:'observed selection only; a cap is not proof of complete provider coverage',canWiden:false};
}

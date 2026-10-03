"""Bounded read-only current-map audit. No source application imports or database copy.
Six latest sanitized snapshots (one per symbol/view), up to 12000 contracts each.
Stored coverage is distinct from synthetic exhaustive selection tests and current freshness.
"""
import hashlib,json,math,sqlite3,subprocess,sys
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'runtime/phase4';OUT.mkdir(parents=True,exist_ok=True)
SOURCE=Path(r'C:\Users\doubl\Projects\TTD-V2\data\forward_capture\trade_desk_forward.sqlite3')
COMMIT='54bfd8178b4249c6d47d4638c5d31fa783601bdc';VIEWS={'full_45d_80':(80,None),'near2_40':(40,2),'near2_10_legacy':(10,2)}
c=sqlite3.connect(SOURCE.as_uri()+'?mode=ro',uri=True);c.row_factory=sqlite3.Row;c.execute('PRAGMA query_only=ON');c.execute('BEGIN');chains=[];missing=[];summaries=[]
try:
 for symbol in ('QQQ','SPY'):
  for view,(strikes,expirations) in VIEWS.items():
   s=c.execute("SELECT snapshot_id,captured_at,map_view,signal_symbol,signal_spot,projection_ratio,qqq_spot,spy_spot,nq_last,es_last FROM options_levels_snapshots s WHERE signal_symbol=? AND map_view=? AND status='ok' AND sanitized=1 AND secrets_recorded=0 AND raw_payload_recorded=0 AND EXISTS(SELECT 1 FROM options_contract_observations o WHERE o.snapshot_id=s.snapshot_id) ORDER BY captured_at DESC LIMIT 1",(symbol,view)).fetchone()
   if not s:
    missing.append({'symbol':symbol,'view':view,'reason':'No retained normalized contracts for raw-contract validation'})
    summary=c.execute("SELECT snapshot_id,captured_at,snapshot_json,projection_ratio,signal_spot,qqq_spot,spy_spot,nq_last,es_last FROM options_levels_snapshots WHERE signal_symbol=? AND map_view=? AND status='ok' AND sanitized=1 AND secrets_recorded=0 AND raw_payload_recorded=0 ORDER BY captured_at DESC LIMIT 1",(symbol,view)).fetchone()
    if summary:
     data=json.loads(summary['snapshot_json']);window=data['map_window'];assert window['strikes_nearest_spot']==strikes and window['max_expirations']==expirations and window['calendar_days']==45
     banked=c.execute('SELECT strike,net_gex FROM options_levels_strike_gex WHERE snapshot_id=? ORDER BY strike LIMIT 12001',(summary['snapshot_id'],)).fetchall();assert len(banked)<=12000
     quote=summary['qqq_spot' if symbol=='QQQ' else 'spy_spot'];futures=summary['nq_last' if symbol=='QQQ' else 'es_last'];assert math.isclose(summary['projection_ratio'],futures/quote,rel_tol=1e-12)
     summaries.append({'symbol':symbol,'mapView':view,'snapshot':summary['snapshot_id'],'capturedAt':summary['captured_at'],'mapDefinition':window,'bankedStrikes':len(banked),'bankedNetSum':sum(r['net_gex'] for r in banked),'quoteRatioReproduced':True,'rawContractsAvailable':False,'limitation':'Stored aggregate provenance/ratio only; raw full-map gamma cannot be independently recomputed'})
    continue
   contracts=[dict(r) for r in c.execute('SELECT contract_symbol AS symbol,put_call,strike,expiration_date,delta,gamma,theta,vega,rho,open_interest,multiplier FROM options_contract_observations WHERE snapshot_id=? ORDER BY expiration_date,strike,put_call LIMIT 12001',(s['snapshot_id'],))]
   if len(contracts)>12000:raise ValueError('Audit contract cap exceeded')
   stored=[dict(r) for r in c.execute('SELECT strike,net_gex FROM options_levels_strike_gex WHERE snapshot_id=? ORDER BY strike LIMIT 12001',(s['snapshot_id'],))]
   u=c.execute('SELECT selection_rule_json,chain_contract_count,eligible_contract_count,selected_contract_count,excluded_missing_greeks,excluded_missing_open_interest,excluded_by_expiration_bound,excluded_by_strike_bound FROM options_universe_selections WHERE snapshot_id=?',(s['snapshot_id'],)).fetchone()
   chains.append({'id':s['snapshot_id'],'underlying':symbol,'mapView':view,'spot':s['signal_spot'],'ratio':s['projection_ratio'],'capturedAt':datetime.fromisoformat(s['captured_at']).timestamp(),'contracts':contracts,'storedStrikes':stored,'selection':dict(u) if u else None,'signalQuote':s['qqq_spot' if symbol=='QQQ' else 'spy_spot'],'futuresQuote':s['nq_last' if symbol=='QQQ' else 'es_last'],'greekSource':'stored native supplied Greeks','oiAsOf':'unknown'})
finally:c.rollback();c.close()
file=OUT/'options-snapshots.json';file.write_text(json.dumps(chains,allow_nan=False),encoding='utf-8')
js="import fs from 'node:fs';import {gex} from './src/analytics.mjs';import {selectMap} from './src/options-map.mjs';const c=JSON.parse(fs.readFileSync('runtime/phase4/options-snapshots.json'));console.log(JSON.stringify(c.map(s=>({id:s.id,math:gex(s),selected:selectMap(s,s.mapView),research:s.mapView==='full_45d_80'?selectMap(s,'near2_40'):null}))));"
results=json.loads(subprocess.check_output(['node','--input-type=module','-e',js],cwd=ROOT,text=True));report=[]
for chain,result in zip(chains,results):
 rows={};dates={};day=datetime.fromtimestamp(chain['capturedAt'],ZoneInfo('America/New_York')).date()
 for contract in chain['contracts']:
  exp=datetime.fromisoformat(contract['expiration_date'][:10]).date()
  assert 0 <= (exp-day).days <=45
  dates.setdefault(str(exp),set()).add(contract['strike'])
  value=(1 if contract['put_call']=='CALL' else -1)*contract['gamma']*contract['open_interest']*100*chain['spot']**2
  rows[contract['strike']]=rows.get(contract['strike'],0)+value
 bound,expiry=VIEWS[chain['mapView']];assert all(len(s)<=bound for s in dates.values());assert expiry is None or len(dates)<=expiry
 assert math.isclose(sum(rows.values()),result['math']['net'],rel_tol=1e-10,abs_tol=.01)
 assert math.isclose(chain['futuresQuote']/chain['signalQuote'],chain['ratio'],rel_tol=1e-12)
 assert len(result['selected']['contracts'])==len(chain['contracts'])
 if chain['selection']:
  rule=json.loads(chain['selection']['selection_rule_json'])
  if chain['mapView']!='near2_10_legacy':
   assert rule['max_strikes_per_expiration']==bound;assert rule['max_expirations']==expiry
  assert chain['selection']['selected_contract_count']==len(chain['contracts'])
 errors=[]
 for r in chain['storedStrikes']:
  error=abs(rows[r['strike']]-r['net_gex']);errors.append(error);assert math.isclose(rows[r['strike']],r['net_gex'],rel_tol=1e-9,abs_tol=.01)
 # Independent cumulative ascending strike crossing.
 cumulative=0;previous=None;flip=None
 for strike in sorted(rows):
  cumulative+=rows[strike]
  if cumulative==0:flip=strike;break
  if previous and previous[1]*cumulative<0:flip=previous[0]-previous[1]*(strike-previous[0])/(cumulative-previous[1]);break
  previous=(strike,cumulative)
 assert (flip is None and result['math']['flip'] is None) or math.isclose(flip,result['math']['flip'],abs_tol=1e-8)
 for level in result['math']['levels']:assert math.isclose(level['price'],level['sourcePrice']*chain['futuresQuote']/chain['signalQuote'],abs_tol=1e-7)
 report.append({'symbol':chain['underlying'],'mapView':chain['mapView'],'snapshot':chain['id'],'capturedAt':chain['capturedAt'],'contracts':len(chain['contracts']),'expirations':len(dates),'strikesPerExpiration':{k:len(v) for k,v in dates.items()},'storedStrikeComparisons':len(errors),'maxAbsoluteGexDifference':max(errors,default=0),'selection':chain['selection']})
# Stored same-time research must equal the local cut from the current full map.
for chain,result in zip(chains,results):
 if chain['mapView']=='full_45d_80':
  research=next((r for r in chains if r['underlying']==chain['underlying'] and r['mapView']=='near2_40' and r['capturedAt']==chain['capturedAt']),None)
  if research:assert {c['symbol'] for c in research['contracts']}=={c['symbol'] for c in result['research']['contracts']}
summary={'status':'passed','sourceCommit':COMMIT,'sourcePath':str(SOURCE),'transaction':'URI mode=ro, query_only, single bounded read transaction; no copy/checkpoint','snapshotHash':hashlib.sha256(file.read_bytes()).hexdigest(),'snapshots':report,'aggregateOnlySnapshots':summaries,'missing':missing,'freshness':'stored capture times only; present market freshness unknown','coverage':'actual saved selected contracts; not proof of complete original provider chain','oiEffectiveDate':'unknown','exactProjectionQuoteTimes':'unavailable; no actual one-tick accuracy claim','expiryConvention':'market timezone America/New_York date; exact expiry time unknown','syntheticCoverage':'separate tests exercise exact full 45-day and 80-strike boundaries'}
(OUT/'options-audit.json').write_text(json.dumps(summary,indent=2),encoding='utf-8');(ROOT/'output').mkdir(exist_ok=True);(ROOT/'output/phase4-options.json').write_text(json.dumps(summary,indent=2),encoding='utf-8');print(json.dumps({'passed':True,'snapshots':len(report),'mapViews':list(VIEWS),'missing':missing,'storedStrikeComparisons':sum(r['storedStrikeComparisons'] for r in report)}))

"""Bounded normalized Phase 3 fixtures. Read-only source transactions; no application imports."""
import hashlib,json,sqlite3
from datetime import datetime,timezone
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
import argparse
p=argparse.ArgumentParser();p.add_argument('--source-data',type=Path,required=True);SOURCE=p.parse_args().source_data.resolve()
OUT=ROOT/'runtime/fixtures'; OUT.mkdir(parents=True,exist_ok=True)
COMMIT='54bfd8178b4249c6d47d4638c5d31fa783601bdc'
START=datetime(2026,9,18,17,tzinfo=timezone.utc).timestamp(); END=START+7200
def open_ro(path):
 c=sqlite3.connect(path.as_uri()+'?mode=ro',uri=True);c.row_factory=sqlite3.Row;c.execute('PRAGMA query_only=ON');c.execute('BEGIN');return c
def emit(name,data):
 b=json.dumps(data,sort_keys=True,allow_nan=False,indent=2).encode();(OUT/name).write_bytes(b);print(json.dumps({'file':name,'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest()}))
def provenance(path,table):
 return {'sourcePath':str(path),'table':table,'sourceCommit':COMMIT,'extractedUTC':datetime.now(timezone.utc).isoformat(),'selection':'2026-09-18 17:00–19:00 UTC, normalized bounded rows, read-only transaction','sourceDatabaseCopied':False}
p=SOURCE/'forward_capture/rithmic_bars.sqlite3'
with open_ro(p) as c:
 for root in ['NQ','ES']:
  rows=c.execute('SELECT symbol,bar_start_ms,open,high,low,close,volume,buy_volume,sell_volume,unknown_volume,source FROM rithmic_bars WHERE symbol LIKE ? AND interval_seconds=60 AND bar_start_ms>=? AND bar_start_ms<? ORDER BY bar_start_ms LIMIT 240',(root+'%',int(START*1000),int(END*1000))).fetchall()
  contracts=set(r['symbol'] for r in rows)
  if len(contracts)!=1 or len(rows)<30:raise ValueError('Missing/ambiguous recorded futures fixture')
  bars=[]
  for r in rows:
   native=r['source']=='rithmic_paper_trading'
   bars.append({'time':r['bar_start_ms']//1000,'open':r['open'],'high':r['high'],'low':r['low'],'close':r['close'],'volume':r['volume'],'buyVolume':r['buy_volume'] if native else None,'sellVolume':r['sell_volume'] if native else None,'unknownVolume':r['unknown_volume'] if native else r['volume'],'deltaBasis':'recorded aggressor' if native else 'unknown history-plant side semantics'})
  emit('desk-'+root.lower()+'.json',{'id':'desk-'+root.lower(),'instrument':root,'contract':next(iter(contracts)),'kind':'recorded','source':'V2 normalized Rithmic minute bars','intervalSeconds':60,'quality':'Recorded 2-hour slice; aggressor fields only when native; missing minutes shown','bars':bars,'provenance':provenance(p,'rithmic_bars')})
 c.rollback()
p=SOURCE/'historical/databento_seed.sqlite3'
with open_ro(p) as c:
 for symbol in ['QQQ','SPY']:
  rows=c.execute('SELECT timestamp,open,high,low,close,volume FROM historical_bars WHERE symbol=? AND schema=? AND timestamp>=? AND timestamp<? ORDER BY timestamp LIMIT 240',(symbol,'ohlcv-1m',datetime.fromtimestamp(START,timezone.utc).isoformat(),datetime.fromtimestamp(END,timezone.utc).isoformat())).fetchall()
  if len(rows)<30:raise ValueError('Missing recorded ETF fixture')
  bars=[{'time':int(datetime.fromisoformat(r['timestamp']).timestamp()),'open':r['open'],'high':r['high'],'low':r['low'],'close':r['close'],'volume':r['volume'],'buyVolume':None,'sellVolume':None,'unknownVolume':r['volume'],'deltaBasis':'not recorded'} for r in rows]
  emit('desk-'+symbol.lower()+'.json',{'id':'desk-'+symbol.lower(),'instrument':symbol,'contract':symbol,'kind':'recorded','source':'Existing normalized Databento ETF historical seed','intervalSeconds':60,'quality':'Recorded ETF OHLCV; no trade-side delta; bounded history, not live','bars':bars,'provenance':provenance(p,'historical_bars')})
 c.rollback()
p=SOURCE/'forward_capture/trade_desk_forward.sqlite3'; chains=[]
with open_ro(p) as c:
 for symbol in ['QQQ','SPY']:
  # Contract lineage is required; chart-wide summaries without saved contracts are not ingested.
  rows=c.execute("SELECT snapshot_id,captured_at,map_view,signal_symbol,signal_spot,trade_last,projection_ratio,resolved_trade_symbol FROM options_levels_snapshots s WHERE signal_symbol=? AND status='ok' AND captured_at>=? AND captured_at<? AND EXISTS(SELECT 1 FROM options_contract_observations o WHERE o.snapshot_id=s.snapshot_id) ORDER BY captured_at LIMIT 12",(symbol,datetime.fromtimestamp(START,timezone.utc).isoformat(),datetime.fromtimestamp(END,timezone.utc).isoformat())).fetchall()
  if not rows:raise ValueError('Required recorded contract fixture unavailable: '+symbol)
  for s in rows:
   sid=s['snapshot_id'];u=c.execute('SELECT * FROM options_universe_selections WHERE snapshot_id=?',(sid,)).fetchone()
   contracts=[dict(r) for r in c.execute('SELECT put_call,strike,expiration_date,gamma,open_interest,multiplier,captured_at,received_at FROM options_contract_observations WHERE snapshot_id=? ORDER BY strike,put_call,expiration_date',(sid,))]
   strikes=[dict(r) for r in c.execute('SELECT strike,net_gex,call_gex,put_gex FROM options_levels_strike_gex WHERE snapshot_id=? ORDER BY strike',(sid,))]
   if not contracts or not u or any(r['multiplier']!=100 for r in contracts):raise ValueError('Unusable normalized contract lineage')
   available=max(datetime.fromisoformat(r['received_at']).timestamp() for r in contracts)
   chains.append({'id':sid,'underlying':symbol,'instrument':'NQ' if symbol=='QQQ' else 'ES','contract':s['resolved_trade_symbol'],'capturedAt':datetime.fromisoformat(s['captured_at']).timestamp(),'availableAt':available,'spot':s['signal_spot'],'tradeLast':s['trade_last'],'ratio':s['projection_ratio'],'mapView':s['map_view'],'mapDefinition':'actual persisted nearest 2 expirations × 10 requested strikes (legacy); local 40-strike cap did not widen input','greekSource':'native supplied normalized Greeks; no BSM reconstruction','oiAsOf':'unknown effective date; supplied at receipt','coverage':{k:u[k] for k in ['chain_contract_count','selected_contract_count','excluded_missing_greeks','excluded_missing_open_interest','excluded_by_expiration_bound','excluded_by_strike_bound']},'selectionRule':json.loads(u['selection_rule_json']),'contracts':contracts,'recordedStrikes':strikes,'verdict':'UNTESTED on this replay; levels are context, no predictive edge claim','ledgerContext':'V2 blind confluence fades NO EDGE; map-specific/definition-specific findings are not transferable','source':'V2 saved normalized options contracts','provenance':provenance(p,'options_contract_observations/options_levels_snapshots')})
 c.rollback()
path=ROOT/'runtime/options';path.mkdir(exist_ok=True);data={'version':1,'chains':sorted(chains,key=lambda s:s['availableAt'])};b=json.dumps(data,indent=2,allow_nan=False).encode();(path/'chains.json').write_bytes(b);print(json.dumps({'options':len(chains),'bytes':len(b),'sha256':hashlib.sha256(b).hexdigest(),'mapViews':sorted(set(x['mapView'] for x in chains))}))

"""Independent Python checks on recorded saved contracts vs JS engines and banked strikes."""
import collections,json,math,subprocess
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
chains=json.loads((ROOT/'runtime/options/chains.json').read_text())['chains']
js="import fs from 'node:fs';import {gex} from './src/analytics.mjs';const c=JSON.parse(fs.readFileSync('runtime/options/chains.json')).chains;console.log(JSON.stringify(c.map(s=>({id:s.id,...gex(s)}))));"
results=json.loads(subprocess.check_output(['node','--input-type=module','-e',js],cwd=ROOT,text=True))
max_error=0; compared=0
for chain,result in zip(chains,results):
 rows={}
 for c in chain['contracts']:
  if c['gamma'] is None or c['open_interest'] is None or c['expiration_date'] < __import__('datetime').datetime.fromtimestamp(chain['capturedAt'],__import__('datetime').timezone.utc).date().isoformat():continue
  row=rows.setdefault(c['strike'],{'call':0,'put':0})
  row['call' if c['put_call']=='CALL' else 'put']+=(1 if c['put_call']=='CALL' else -1)*c['gamma']*c['open_interest']*100*chain['spot']*chain['spot']
 # Stored projection ratio is authoritative; trade_last may differ from the ratio's source tick.
 assert math.isfinite(chain['ratio']) and chain['ratio']>0
 for strike in result['strikes']:
  expected=rows[strike['strike']];net=expected['call']+expected['put'];assert math.isclose(net,strike['net'],rel_tol=1e-10,abs_tol=.001)
 for recorded in chain['recordedStrikes']:
  expected=rows[recorded['strike']];net=expected['call']+expected['put'];error=abs(net-recorded['net_gex']);max_error=max(max_error,error);assert math.isclose(net,recorded['net_gex'],rel_tol=1e-9,abs_tol=.01);compared+=1
 # Re-derive the cumulative-strike crossing and every projected number independently.
 sorted_rows=sorted((strike,r['call']+r['put']) for strike,r in rows.items());cumulative=[];running=0
 for strike,net in sorted_rows:running+=net;cumulative.append((strike,running))
 flip=None
 for i,(strike,value) in enumerate(cumulative):
  if value==0:flip=strike;break
  if i and cumulative[i-1][1]*value<0:
   previous,amount=cumulative[i-1];flip=previous+(-amount)/(value-amount)*(strike-previous);break
 assert (flip is None and result['flip'] is None) or math.isclose(flip,result['flip'],abs_tol=1e-9)
 for level in result['levels']:assert math.isclose(level['price'],level['sourcePrice']*chain['ratio'],abs_tol=1e-7)
assert compared>0 and set(s['underlying'] for s in chains)=={'QQQ','SPY'}
report={'passed':True,'snapshots':len(chains),'underlyings':['QQQ','SPY'],'recordedStrikeComparisons':compared,'maxAbsoluteStoredGexDifference':max_error,'mapViews':sorted(set(s['mapView'] for s in chains)),'nativeGreeks':True,'units':'per 100% move','oiEffectiveDate':'unknown','projection':'stored normalized projection ratio; not reconstructed from tradeLast','independentImplementation':'Python raw-contract summation, ratio and cumulative-cross checks; JS engine compared; banked strike GEX compared'}
out=ROOT/'output';out.mkdir(exist_ok=True);(out/'phase3-math.json').write_text(json.dumps(report,indent=2));print(json.dumps(report))

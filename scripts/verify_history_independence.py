"""Narrow own-project test copy; guarded export and hub deny legacy data/code reads."""
import argparse,builtins,csv,hashlib,json,os,shutil,sqlite3,subprocess,sys,tempfile
from datetime import datetime
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
def guarded_export(folder):
 def denied(value):
  if 'ttd-v2' in str(value).lower() or 'ttd-v3' in str(value).lower():raise RuntimeError('legacy read denied')
 original_open=builtins.open;original_io=__import__('io').open;original_connect=__import__('sqlite3').connect
 def op(p,*a,**kw):denied(p);return original_open(p,*a,**kw)
 def ioop(p,*a,**kw):denied(p);return original_io(p,*a,**kw)
 def connect(p,*a,**kw):denied(p);return original_connect(p,*a,**kw)
 builtins.open=op;__import__('io').open=ioop;__import__('sqlite3').connect=connect
 original_import=builtins.__import__
 def imp(name,*a,**kw):
  if name in ('keyring','requests','databento','async_rithmic'):raise RuntimeError('credential/provider import denied')
  return original_import(name,*a,**kw)
 builtins.__import__=imp;sys.path.insert(0,str(ROOT))
 from engine.history_sample import export_sample
 before={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (folder/'datasets').glob('*.json')}
 rows=export_sample(folder);after={p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in (folder/'datasets').glob('*.json')}
 assert before==after;assert sum(len(d['bars']) for d in rows)==3420
 try:op(r'C:\Users\doubl\Projects\TTD-V2\denied')
 except RuntimeError:pass
 else:raise AssertionError('guard inactive')
 # Independent original-row and CSV expectations; never compare only an export with itself.
 db=sqlite3.connect((folder/'sample.sqlite').as_uri()+'?mode=ro',uri=True)
 expected={}
 for id,original in db.execute('SELECT id,original_rows FROM artifacts'):
  original=json.loads(original);provider='databento' if 'databento' in id else 'rithmic'
  bars=[dict(time=int(datetime.fromisoformat(r['timestamp']).timestamp()) if provider=='databento' else r['bar_start_ms']//1000,**{k:r[k] for k in ('open','high','low','close','volume')}) for r in original]
  actual=next(d for d in rows if d['id']==id)
  assert [{k:b[k] for k in ('time','open','high','low','close','volume')} for b in actual['bars']]==bars
  if provider=='databento':
   csvpath=folder/'raw'/('gap-'+actual['contract'].lower()+'-2026-09-24-ohlcv-1m.csv')
   with csvpath.open(newline='') as f:
    raw=list(csv.DictReader(f))
   csvbars=[dict(time=int(datetime.fromisoformat(r['timestamp']).timestamp()),**{k:float(r[k]) for k in ('open','high','low','close','volume')}) for r in raw]
   assert csvbars==bars
  expected[id]=dict(first=bars[0],last=bars[-1],count=len(bars),high=max(b['high'] for b in bars),low=min(b['low'] for b in bars),totalVolume=sum(b['volume'] for b in bars))
 db.close();(folder/'expected-values.json').write_text(json.dumps(expected),encoding='utf-8')
 print(json.dumps({'independentOriginalRowsAndCsv':expected,'exportWithLegacyAndProviderImportsDenied':True,'datasets':len(rows),'bars':3420,'identicalExportHashes':before}))
if __name__=='__main__':
 p=argparse.ArgumentParser();p.add_argument('--guarded-export',type=Path);a=p.parse_args()
 if a.guarded_export:guarded_export(a.guarded_export)
 else:
  dest=Path(tempfile.mkdtemp(prefix='tradedesk-independent-'));evidence=ROOT/'output/history-sample';evidence.mkdir(parents=True,exist_ok=True)
  for name in ('engine','server','src','dist','scripts'):shutil.copytree(ROOT/name,dest/name,ignore=shutil.ignore_patterns('__pycache__'))
  for name in ('history-sample','fixtures','options','schwab'):
   source=ROOT/'runtime'/name
   if source.exists():shutil.copytree(source,dest/'runtime'/name)
  result=subprocess.run([sys.executable,'-B',str(dest/'scripts/verify_history_independence.py'),'--guarded-export',str(dest/'runtime/history-sample')],capture_output=True,text=True);assert result.returncode==0,result.stderr
  report=json.loads(result.stdout);report['testWorkspace']=str(dest);report['copiedScope']='Own engine/server/src/dist/scripts and selected normalized runtime only; no environments/legacy files'
  (evidence/'independence.json').write_text(json.dumps(report,indent=2),encoding='utf-8')
  subprocess.run(['node',str(dest/'scripts/browser_history_sample.mjs')],cwd=dest,env={**os.environ,'TRADEDESK_TEST_ROOT':str(dest),'TRADEDESK_EVIDENCE':str(evidence)},check=True)

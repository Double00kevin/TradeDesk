"""Guarded restore/reopen acceptance using only the owned independent backup."""
import argparse,builtins,csv,hashlib,io,json,sqlite3,sys,tempfile
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
p=argparse.ArgumentParser();p.add_argument('--backup',type=Path,required=True);a=p.parse_args()
def deny(p):
 if any(k in str(p).lower() for k in ('ttd-v2','ttd-v3')):raise AssertionError('legacy filesystem path forbidden')
original_open=builtins.open;original_io=io.open;original_connect=sqlite3.connect
original_import=builtins.__import__
def op(p,*args,**kwargs):deny(p);return original_open(p,*args,**kwargs)
def iop(p,*args,**kwargs):deny(p);return original_io(p,*args,**kwargs)
def connect(p,*args,**kwargs):deny(p);return original_connect(p,*args,**kwargs)
def imp(name,*args,**kwargs):
 if name in ('keyring','databento','async_rithmic','requests'):raise AssertionError('provider/credential import forbidden')
 return original_import(name,*args,**kwargs)
builtins.open=op;io.open=iop;sqlite3.connect=connect;builtins.__import__=imp
from engine.preservation import hashfile,restore,ro
backup=a.backup.resolve();manifest=json.loads((backup/'manifest.json').read_text(encoding='utf-8'));checks=[]
# Self-test the isolation guard without accessing any legacy file.
try:op('TTD-V2/forbidden')
except AssertionError:checks.append('legacy read guard active')
else:raise AssertionError('guard inactive')
with tempfile.TemporaryDirectory(prefix='tradedesk-restore-') as temp:
 folder=Path(temp)
 for repo,suffix,name in [('v2','forward_capture\\rithmic_bars.sqlite3','rithmic-bars.sqlite'),('v3','2026-10-01.csv','v3-trades.csv')]:
  e=next(e for e in manifest['entries'] if e['repo']==repo and e['sourcePath'].endswith(suffix));dest=folder/name;restore(backup,repo+':'+e['sourcePath'],dest)
  if e['kind']=='sqlite':
   c=ro(dest)
   try:
    assert c.execute('PRAGMA quick_check').fetchall()==[('ok',)];observed=c.execute('SELECT symbol,count(*),min(bar_start_ms),max(bar_start_ms) FROM rithmic_bars GROUP BY symbol ORDER BY symbol').fetchall();assert sum(x[1] for x in observed)==e['tables']['rithmic_bars']
   finally:c.close()
   checks.append({'restoredRithmicBarCounts':observed,'sourceRowCountMatched':True})
  else:
   with dest.open(newline='') as f:rows=list(csv.DictReader(f))
   assert rows;checks.append({'restoredV3TradeRows':len(rows),'columns':list(rows[0]),'sha256':hashfile(dest)})
 # Reopen original large objects directly from backup without creating needless multi-GB restore copies.
 for suffix,table in [('historical\\databento_trades.sqlite3','ticks'),('forward_capture\\rithmic_mbo.sqlite3','rithmic_mbo_events'),('forward_capture\\book_depth_archive_2026-08-24_to_2026-09-23.sqlite3','book_depth_levels')]:
  e=next(e for e in manifest['entries'] if e['repo']=='v2' and e['sourcePath'].endswith(suffix));c=ro(backup/e['object'])
  try:assert c.execute('SELECT 1 FROM '+table+' LIMIT 1').fetchone()==(1,)
  finally:c.close()
  checks.append({'backupObjectReopened':suffix,'preservedTableRowCount':e['tables'][table]})
 # Restore exact selected Git commit object bytes and recompute original Git commit IDs.
 commits=[e for e in manifest['entries'] if e.get('role','').startswith('exact commit')]
 for e in commits:
  b=(backup/e['object']).read_bytes();assert hashlib.sha1(b'commit '+str(len(b)).encode()+b'\0'+b).hexdigest()==e['sourceCommit']
 checks.append({'preservedOriginalGitCommitObjects':len(commits),'hashVerified':True})
report=dict(checks=checks,backup=str(backup),manifestSha256=hashfile(backup/'manifest.json'),legacyReadsDenied=True,credentialProviderImportsDenied=True,temporaryRestoresOnly=True,providerCalls=0)
out=ROOT/'output/preservation';out.mkdir(parents=True,exist_ok=True);(out/'restore-acceptance.json').write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps(report,indent=2))

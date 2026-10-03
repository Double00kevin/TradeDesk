"""Repeatable own-project offline checks; optional SDK/browser dependencies installed independently."""
import argparse,json,os,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/phase4';OUT.mkdir(parents=True,exist_ok=True)
p=argparse.ArgumentParser();p.add_argument('--browser',action='store_true');p.add_argument('--sdk',action='store_true');a=p.parse_args()
report={'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),'checks':[],'liveEnabled':False,'legacyReadRequired':False}
def run(name,command):
 r=subprocess.run(command,cwd=ROOT,capture_output=True,text=True,encoding='utf-8',errors='replace');(OUT/(name+'.txt')).write_text(r.stdout+'\n'+r.stderr,encoding='utf-8');report['checks'].append({'name':name,'exitCode':r.returncode});print(name+': '+str(r.returncode),flush=True)
 if r.returncode:raise RuntimeError(name+' failed')
try:
 for name,command in [('python',[sys.executable,'-B','-m','unittest','discover','-s','tests','-p','test_*.py']),('javascript',['npm.cmd','test']),('typecheck',['npm.cmd','run','typecheck']),('build',['npm.cmd','run','build']),('recorded-phase3',[sys.executable,'-B','scripts/verify_phase3.py'])]:run(name,command)
 if a.sdk:run('sdk',[sys.executable,'-B','scripts/verify_sdk_adapters.py'])
 if a.browser:run('history-independent-browser',[sys.executable,'-B','scripts/verify_history_independence.py'])
 report['passed']=True
finally:(OUT/'final-evidence.json').write_text(json.dumps(report,indent=2),encoding='utf-8')

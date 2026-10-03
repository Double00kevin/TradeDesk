"""Repeatable local offline acceptance with exact-commit evidence; no remote operations.
Use --browser for all installed Edge suites; no package/browser download.
"""
import argparse,hashlib,json,os,socket,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'output/phase4';OUT.mkdir(parents=True,exist_ok=True)
parser=argparse.ArgumentParser();parser.add_argument('--browser',action='store_true');args=parser.parse_args()
report={'commit':subprocess.check_output(['git','rev-parse','HEAD'],cwd=ROOT,text=True).strip(),'checks':[],'liveEnabled':False,'externalProviderCalls':0,'credentialLoaders':False,'spend':0}

def run(name,command,env=None):
 result=subprocess.run(command,cwd=ROOT,env=env,capture_output=True,text=True,encoding='utf-8',errors='replace')
 (OUT/(name+'.txt')).write_text(result.stdout+'\n'+result.stderr,encoding='utf-8')
 report['checks'].append({'name':name,'command':command,'exitCode':result.returncode,'passed':result.returncode==0});print(name+': '+str(result.returncode),flush=True)
 if result.returncode:raise RuntimeError(name+' failed; see local evidence')

try:
 run('python',['npm.cmd','run','test:phase4']);run('javascript',['npm.cmd','test']);run('typecheck',['npm.cmd','run','typecheck']);run('build',['npm.cmd','run','build']);run('maps',[sys.executable,'-B','scripts/audit_options_maps.py']);run('recorded-phase3',[sys.executable,'-B','scripts/verify_phase3.py'])
 run('sdk-adapters',[r'C:\Users\doubl\Projects\TTD-V3\feeds\rithmic\.venv\Scripts\python.exe','-B','scripts/verify_sdk_adapters.py']);run('provider-provenance',[sys.executable,'-B','scripts/provider_provenance.py'])
 run('recorder-demo',[sys.executable,'-B','scripts/offline_recorder.py','demo']);run('recorder-export',[sys.executable,'-B','scripts/offline_recorder.py','export']);run('recorder-reprocess',[sys.executable,'-B','scripts/offline_recorder.py','reprocess'])
 first=(ROOT/'runtime/phase4/reprocessed.json').read_bytes();run('recorder-reprocess-repeat',[sys.executable,'-B','scripts/offline_recorder.py','reprocess']);assert first==(ROOT/'runtime/phase4/reprocessed.json').read_bytes()
 report['deterministicReprocessHash']=hashlib.sha256(first).hexdigest()
 if args.browser:
  runner=r'C:\Users\doubl\Projects\TTD-V2\.venv\Scripts\python.exe'
  run('browser-phase3',[runner,'-B','scripts/browser_phase3.py']);run('browser-baseline',[runner,'-B','scripts/browser_acceptance.py'],{**os.environ,'TRADEDESK_PORT':'8741'});run('browser-phase4',[runner,'-B','scripts/browser_phase4.py'])
 report['browserEvidence']={}
 for suite,path,expected in [('baseline','output/playwright/acceptance.json',22),('phase3','output/phase3/acceptance.json',18),('phase4','output/phase4/acceptance.json',8)]:
  data=json.loads((ROOT/path).read_text(encoding='utf-8'));checks=data['checks'];assert len(checks)==expected and all(c['passed'] for c in checks)
  report['browserEvidence'][suite]={'checks':len(checks),'sha256':hashlib.sha256((ROOT/path).read_bytes()).hexdigest(),'executedThisRun':args.browser}
 report['fixtureHashes']={}
 for name in ('desk-es','desk-nq','desk-qqq','desk-spy'):
  report['fixtureHashes'][name]=hashlib.sha256((ROOT/f'runtime/fixtures/{name}.json').read_bytes()).hexdigest()
 report['fixtureHashes']['chains']=hashlib.sha256((ROOT/'runtime/options/chains.json').read_bytes()).hexdigest()
 expected={'desk-es':'677ccb3cf6576f76033bb72a11291f2f1b1a712788e2bfa97b4265cdbfd5f3d4','desk-nq':'d65f3a16902ed54dcb212a04a7ff0effc8791d2deb77a63bbf4efa2efb9f245a','desk-qqq':'e8118ba4ae295c2d2e865386795dc2957cbecfb9b19bb7aa282232da599051e8','desk-spy':'09217342cb731da239a5ae95f34b108aba4b8341a70b7f0adec4b89cc45ac742','chains':'216598a68e42b6ec795d49cffbc6e3f8d98e5f6c2c9c3d3e43669fd860328cb2'}
 assert report['fixtureHashes']==expected
 report['sourcePreservation']={}
 for repo,commit in [('TTD-V2','54bfd8178b4249c6d47d4638c5d31fa783601bdc'),('TTD-V3','6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4')]:
  folder=ROOT.parent/repo;head=subprocess.check_output(['git','rev-parse','HEAD'],cwd=folder,text=True).strip();status=subprocess.check_output(['git','status','--short'],cwd=folder,text=True).strip();assert head==commit
  assert (repo=='TTD-V2' and status=='?? "Claude outputs/"') or (repo=='TTD-V3' and status=='')
  report['sourcePreservation'][repo]={'commit':head,'status':status}
 report['listeningPorts']=[]
 for port in (8740,8741,8742,8743):
  with socket.socket() as probe:
   if probe.connect_ex(('127.0.0.1',port))==0:report['listeningPorts'].append(port)
 assert not report['listeningPorts']
 report['gitStatus']=subprocess.check_output(['git','status','--short'],cwd=ROOT,text=True).strip();assert not report['gitStatus']
 assert not subprocess.check_output(['git','remote'],cwd=ROOT,text=True).strip()
 report['passed']=True
except Exception as exc:
 report['passed']=False;report['failure']=str(exc);raise
finally:
 (OUT/'final-evidence.json').write_text(json.dumps(report,indent=2),encoding='utf-8')

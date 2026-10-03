"""Repeatable finite offline consolidation checks. --browser reuses installed Edge only."""
import argparse,json,os,subprocess,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/"output/briefs";OUT.mkdir(parents=True,exist_ok=True)
p=argparse.ArgumentParser();p.add_argument("--browser",action="store_true");a=p.parse_args()
report={"commit":subprocess.check_output(["git","rev-parse","HEAD"],cwd=ROOT,text=True).strip(),"checks":[],"liveEnabled":False,"fixtureKinds":["synthetic complete prep/review","recorded archival cash-reference OHLC; completion unverified, receipt inferred","recorded partial ETF demo"]}
def run(name,command,env=None):
 result=subprocess.run(command,cwd=ROOT,env=env,capture_output=True,text=True,encoding="utf-8",errors="replace")
 (OUT/(name+".txt")).write_text(result.stdout+"\n"+result.stderr,encoding="utf-8")
 report["checks"].append({"name":name,"command":command,"exitCode":result.returncode});print(name+": "+str(result.returncode),flush=True)
 if result.returncode:raise RuntimeError(name+" failed")
try:
 run("python",[sys.executable,"-B","-m","unittest","discover","-s","tests","-p","test_*.py"])
 run("review-fixes",[sys.executable,"-B","scripts/verify_review_fixes.py"])
 run("javascript",["npm.cmd","test"]);run("typecheck",["npm.cmd","run","typecheck"]);run("build",["npm.cmd","run","build"])
 run("sdk",[str(ROOT.parent/"TTD-V3/feeds/rithmic/.venv/Scripts/python.exe"),"-B","scripts/verify_sdk_adapters.py"])
 for symbol in ("NQ","ES"):
  run("demo-"+symbol.lower(),[sys.executable,"-B","scripts/local_brief.py","demo","--instrument",symbol,"--synthetic"])
 if a.browser:
  runner=str(ROOT.parent/"TTD-V2/.venv/Scripts/python.exe")
  run("browser-brief",[runner,"-B","scripts/browser_brief.py"])
  run("browser-phase3",[runner,"-B","scripts/browser_phase3.py"])
  run("browser-baseline",[runner,"-B","scripts/browser_acceptance.py"],{**os.environ,"TRADEDESK_PORT":"8741"})
  run("browser-phase4",[runner,"-B","scripts/browser_phase4.py"])
 report["passed"]=True
finally:
 (OUT/"final-checks.json").write_text(json.dumps(report,indent=2),encoding="utf-8")

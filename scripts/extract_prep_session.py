"""Bounded recorded cash-reference session demonstration; no complete prep/EM claim.
Reads only rithmic_bars in one read-only transaction; never modifies/checkpoints source.
"""
import argparse,hashlib,json,sqlite3,subprocess,sys
from datetime import datetime,timedelta,timezone
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from engine.prep import window,levels
p=argparse.ArgumentParser();p.add_argument("--source",type=Path,required=True);p.add_argument("--session",required=True);p.add_argument("--contract",required=True);a=p.parse_args()
w=window(a.session,a.contract)
if not w:raise SystemExit("unsupported/closed cash-reference window")
start,end=w;expected=int((end-start).total_seconds()/60)
with sqlite3.connect(a.source.resolve().as_uri()+"?mode=ro",uri=True) as c:
 c.execute("PRAGMA query_only=ON");c.execute("BEGIN")
 rows=c.execute("SELECT bar_start_ms,open,high,low,close FROM rithmic_bars WHERE symbol=? AND interval_seconds=60 AND bar_start_ms>=? AND bar_start_ms<? ORDER BY bar_start_ms LIMIT 391",(a.contract,int(start.timestamp()*1000),int(end.timestamp()*1000))).fetchall()
 independent=c.execute("SELECT COUNT(*),MAX(high),MIN(low) FROM rithmic_bars WHERE symbol=? AND interval_seconds=60 AND bar_start_ms>=? AND bar_start_ms<?",(a.contract,int(start.timestamp()*1000),int(end.timestamp()*1000))).fetchone()
 c.rollback()
bars=[]
for t,o,h,l,cl in rows:
 event=datetime.fromtimestamp(t/1000,timezone.utc)
 bars.append(dict(eventTime=event.isoformat(),receiptTime=(event+timedelta(minutes=1)).isoformat(),contract=a.contract,kind="archival_observation",completionStatus="unknown; forming/final writes share table",open=o,high=h,low=l,close=cl))
result=levels(bars,a.session,end,a.contract)
archive_summary={"rowCount":len(rows),"high":max(b["high"] for b in bars) if bars else None,"low":min(b["low"] for b in bars) if bars else None,"lastObservedClose":rows[-1][4] if rows else None,"completionStatus":"unverified; not completed-session levels"}
assert (archive_summary["rowCount"],archive_summary["high"],archive_summary["low"])==tuple(independent)
normalized=json.dumps(bars,sort_keys=True,allow_nan=False).encode()
report=dict(schemaVersion=1,kind="recorded-cash-reference-session",session=a.session,contract=a.contract,quality="recorded archival OHLC observations; finality unknown, receipt inferred, no completed-session or receipt-time acceptance",archivalObservedOHLC=archive_summary,levels=result,bars=bars,independentSqlCountHighLow=independent,normalizedSha256=hashlib.sha256(normalized).hexdigest(),source=dict(path=str(a.source.resolve()),table="rithmic_bars",selection=f"{start.isoformat()} <= minute start < {end.isoformat()}, contract exact, interval 60; LIMIT 391",sourceCommit=subprocess.check_output(["git","rev-parse","HEAD"],cwd=a.source.resolve().parents[2],text=True).strip(),extractedAt=datetime.now(timezone.utc).isoformat(),sourceDatabaseCopied=False),limitations="Cash-reference archival rows only; completion evidence unavailable, so completed-session levels withheld. Not full CME session/tick/receipt recovery certification. No recorded EM/projection quote inputs supplied. Contract expiry must be separately sourced before converting these bars to a prep packet.")
out=ROOT/"runtime/briefs";out.mkdir(parents=True,exist_ok=True)
path=out/("recorded-"+a.contract.lower()+"-"+a.session+".json");path.write_text(json.dumps(report,indent=2,allow_nan=False),encoding="utf-8")
print(json.dumps({"file":str(path),"status":result["status"],"levels":result,"sha256":report["normalizedSha256"]}))

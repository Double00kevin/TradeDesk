"""Finite evidence reproducer for five independent-review findings; synthetic only."""
import json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from engine.prep import build,review,html_report,window
from scripts.demo_brief_inputs import inputs
results={}
i,_=inputs("NQ");i["projection"].update(underlying="SPY",contract="SPY",levels={"support":600,"resistance":620});p=build(i)
assert p["projection"]["status"]=="unavailable" and "projectedLevels" not in p["projection"]
results["wrong_native_map"]={"passed":True,"result":p["projection"]}
i,_=inputs("SPY")
for b in i["bars"]:b.update(kind="bar_open",final=False,receiptTime=b["eventTime"])
p=build(i);assert p["levels"]["status"]=="unavailable" and p["levels"]["observedMinutes"]==0
results["open_bars_after_elapsed_session"]={"passed":True,"result":p["levels"]}
i,ri=inputs("NQ");p=build(i);rp=review(p,ri)
assert rp["reviewCurrentQuote"]["status"]==rp["reviewProjection"]["status"]=="unavailable"
assert rp["prepContext"]==p and "historical" in rp["prepContextRole"]
results["review_quote_projection_freshness"]={"passed":True,"prepAsof":rp["prepAsof"],"reviewAsof":rp["asof"],"quoteAt":p["currentQuote"]["eventTime"],"reviewCurrentQuote":rp["reviewCurrentQuote"],"reviewProjection":rp["reviewProjection"],"historicalPacketPreserved":rp["prepContext"]==p}
i,ri=inputs("SPY");i.update(source="recorded prior-session source",quality="recorded OHLC");ri.update(source="synthetic review fixture",quality="synthetic review OHLC");rp=review(build(i),ri)
assert rp["source"]==ri["source"] and rp["quality"]==ri["quality"] and rp["inputHash"]
visible=html_report(rp).split("<details>")[0]
assert "Review data quality: synthetic review OHLC" in visible and "synthetic review fixture" in visible
results["independent_review_provenance"]={"passed":True,"reviewSource":rp["source"],"reviewQuality":rp["quality"],"reviewInputHash":rp["inputHash"],"prepQuality":rp["prepContext"]["quality"],"independentQualityVisible":True}
assert window("20260703") is None and window("20261127")[1].hour==18
results["compact_calendar_dates"]={"passed":True,"compactHoliday":None,"compactEarlyCloseUtc":window("20261127")[1].isoformat()}
out=ROOT/"output/briefs";out.mkdir(parents=True,exist_ok=True)
(out/"review-fixes.json").write_text(json.dumps({"passed":True,"fixtureKind":"synthetic","findings":results},indent=2),encoding="utf-8")
print("5 independent-review reproductions rejected/corrected")

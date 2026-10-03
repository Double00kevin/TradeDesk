import copy,hashlib,json,unittest
from datetime import datetime,timezone
from engine.prep import build,review,html_report,markdown,window,levels
from scripts.demo_brief_inputs import inputs
class ReviewRegressions(unittest.TestCase):
 def test_map_etf_identity_mismatch_or_missing(self):
  for symbol,wrong in (("NQ","SPY"),("ES","QQQ")):
   for key in ("underlying","contract"):
    for value in (wrong,None,""):
     i,_=inputs(symbol);i["projection"][key]=value
     self.assertEqual(build(i)["projection"]["status"],"unavailable")
    i,_=inputs(symbol);del i["projection"][key]
    self.assertEqual(build(i)["projection"]["status"],"unavailable")
  i,_=inputs("NQ");i["projection"].update(underlying="SPY",contract="SPY",levels={"support":600,"resistance":620})
  self.assertNotIn("projectedLevels",build(i)["projection"])
 def test_open_bars_never_become_completed_by_elapsed_time(self):
  i,_=inputs("SPY")
  for b in i["bars"]:b.update(kind="bar_open",final=False,receiptTime=b["eventTime"])
  p=build(i);self.assertEqual(p["levels"]["status"],"unavailable");self.assertEqual(p["levels"]["observedMinutes"],0)
  self.assertEqual(p["levels"]["unverifiedCompletionMinutes"],390);self.assertNotIn("high",p["levels"])
 def test_explicit_finality_evidence_required(self):
  for field in ("kind","final","completedAt","completionSource"):
   i,_=inputs("NQ");del i["bars"][0][field]
   self.assertEqual(build(i)["levels"]["observedMinutes"],389)
   self.assertEqual(build(i)["levels"]["status"],"unavailable")
  i,_=inputs("NQ");i["bars"][0]["completedAt"]=i["bars"][0]["eventTime"]
  self.assertEqual(build(i)["levels"]["status"],"unavailable")
  i,_=inputs("NQ");i["bars"][0]["final"]=1
  self.assertEqual(build(i)["levels"]["status"],"unavailable")
 def test_review_retains_immutable_historical_prep_revalidates_freshness(self):
  i,ri=inputs("NQ");p=build(i);original=copy.deepcopy(p);rp=review(p,ri)
  self.assertEqual(p,original);self.assertEqual(rp["prepContext"],original)
  self.assertEqual(rp["reviewCurrentQuote"]["status"],"unavailable");self.assertEqual(rp["reviewProjection"]["status"],"unavailable")
  visible=html_report(rp).split("<details>")[0]
  self.assertIn("Historical prep quote",visible);self.assertIn("Historical prep ETF/futures projection",visible)
  self.assertIn("not current at review asof",visible);self.assertIn("2026-09-21T13:30:00Z",visible)
  self.assertNotIn("<h2>Current quote</h2>",visible);self.assertNotIn("<h2>Current ETF/futures projection</h2>",visible)
  self.assertIn("Historical prep asof",markdown(rp))
 def test_review_current_quote_exact_age_boundary(self):
  i,ri=inputs("ES");p=build(i)
  for when,expected in (("2026-09-21T13:32:59Z","available"),("2026-09-21T13:33:00Z","unavailable")):
   ri["asof"]=when;rp=review(p,ri)
   self.assertEqual(rp["reviewCurrentQuote"]["status"],expected)
   self.assertEqual(rp["reviewProjection"]["status"],expected)
 def test_review_independent_provenance_display_and_hash(self):
  i,ri=inputs("SPY");i.update(source="recorded prior-session source",quality="recorded OHLC")
  ri.update(source="synthetic review fixture",quality="synthetic review OHLC",provenance={"fixture":"independent synthetic EOD"})
  rp=review(build(i),ri)
  self.assertEqual(rp["source"],ri["source"]);self.assertEqual(rp["quality"],ri["quality"]);self.assertEqual(rp["provenance"],ri["provenance"])
  self.assertEqual(rp["inputHash"],hashlib.sha256(json.dumps(ri,sort_keys=True,allow_nan=False).encode()).hexdigest())
  visible=html_report(rp).split("<details>")[0]
  self.assertIn("Review data quality: synthetic review OHLC",visible);self.assertIn("synthetic review fixture",visible)
  self.assertIn("Historical prep quality: recorded OHLC",visible)
  changed=copy.deepcopy(ri);changed["bars"][0]["high"]+=1
  self.assertNotEqual(review(build(i),changed)["inputHash"],rp["inputHash"])
 def test_missing_invalid_review_provenance_rejected(self):
  i,ri=inputs("SPY");p=build(i)
  for key,value in (("source",None),("source",{}),("source",[]),("quality",""),("quality",True),("provenance","not an object")):
   bad=copy.deepcopy(ri);bad[key]=value
   with self.assertRaises(ValueError):review(p,bad)
  for key in ("source","quality"):
   bad=copy.deepcopy(ri);del bad[key]
   with self.assertRaises(ValueError):review(p,bad)
 def test_compact_dates_cannot_bypass_cash_calendar(self):
  for canonical in ("2026-01-01","2026-01-19","2026-02-16","2026-04-03","2026-05-25","2026-06-19","2026-07-03","2026-09-07","2026-11-26","2026-12-25","2026-11-27","2026-12-24","2026-07-02"):
   self.assertEqual(window(canonical.replace("-","")),window(canonical))
  self.assertEqual(window("20261127")[1].hour,18)
  i,ri=inputs("SPY");i["targetSession"]="20260921";i["expectedMove"]["expiry"]="20260921"
  p=build(i);self.assertEqual(p["targetSession"],"2026-09-21");self.assertEqual(p["expectedMove"]["status"],"available")
  ri["targetSession"]="20260921";self.assertEqual(review(p,ri)["targetSession"],"2026-09-21")
if __name__=="__main__":unittest.main()

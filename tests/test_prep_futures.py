import copy,unittest
from datetime import datetime,timezone
from engine.prep import build,review,window,levels,projection
from scripts.demo_brief_inputs import inputs,bars
class FuturesPrepTests(unittest.TestCase):
 def test_nq_complete_values(self):
  i,ri=inputs("NQ");p=build(i)
  self.assertEqual((p["levels"]["high"],p["levels"]["low"],p["levels"]["close"]),(20002,19999,20001))
  self.assertEqual(p["levels"]["expectedMinutes"],390)
  self.assertEqual(p["overnight"]["status"],"unavailable")
  em=p["expectedMove"];self.assertEqual((em["anchor"],em["points"],em["lower"],em["upper"]),(20000,200,19800,20200));self.assertEqual(em["nativeEtfPoints"],5);self.assertEqual(em["projectionRatio"],40)
  self.assertEqual(p["currentQuote"]["inputs"]["price"],22000)
  self.assertEqual(p["projection"]["projectedLevels"],{"support":21600,"resistance":22400})
  self.assertEqual(review(p,ri)["session"]["close"],20051)
 def test_es_complete_values(self):
  i,ri=inputs("ES");p=build(i)
  self.assertEqual((p["expectedMove"]["anchor"],p["expectedMove"]["points"]),(5000,50))
  self.assertEqual(p["projection"]["ratio"],10);self.assertEqual(p["projection"]["projectedLevels"],{"support":5400,"resistance":5600})
  self.assertEqual(review(p,ri)["prepPacketId"],p["packetId"])
 def test_native_qqq_spy(self):
  for symbol in ("QQQ","SPY"):
   i,_=inputs(symbol);p=build(i);self.assertEqual(p["expectedMove"]["points"],5);self.assertEqual(p["expectedMove"]["units"],"ETF dollars")
 def test_futures_cash_dst_holiday_early(self):
  for symbol in ("NQZ6","ESZ6","QQQ","SPY"):
   self.assertEqual(window("2026-03-06",symbol)[0].hour,14);self.assertEqual(window("2026-03-09",symbol)[0].hour,13);self.assertEqual(window("2026-11-02",symbol)[0].hour,14)
   self.assertIsNone(window("2026-07-03",symbol));self.assertIsNone(window("2026-11-26",symbol))
   a,b=window("2026-11-27",symbol);self.assertEqual((b-a).total_seconds(),12600)
   self.assertEqual(window("2026-12-24",symbol)[1].hour,18)
 def test_complete_halfday_levels(self):
  w=window("2026-11-27","ESZ6");v=levels(bars(w,"ESZ6",6000),"2026-11-27",datetime(2026,11,27,18,tzinfo=timezone.utc),"ESZ6")
  self.assertEqual(v["expectedMinutes"],210);self.assertEqual((v["high"],v["low"]),(6002,5999));self.assertIn("not full CME",v["definition"])
 def test_all_source_derived_cash_closures(self):
  for symbol in ("NQZ6","ESZ6","QQQ","SPY"):
   for day in ("2026-01-01","2026-01-19","2026-02-16","2026-04-03","2026-05-25","2026-06-19","2026-07-03","2026-09-07","2026-11-26","2026-12-25"):
    self.assertIsNone(window(day,symbol))
 def test_early_close_prior_capture_window(self):
  i,_=inputs("NQ");i.update(targetSession="2026-11-30",asof="2026-11-30T14:30:00Z")
  e=i["expectedMove"];e.update(expiry="2026-11-30",eventTime="2026-11-27T17:45:00Z",receiptTime="2026-11-27T17:45:00Z",anchorTime="2026-11-27T17:45:00Z")
  for q in e["quotePair"].values():q.update(eventTime=e["eventTime"],receiptTime=e["receiptTime"])
  self.assertEqual(build(i)["expectedMove"]["points"],200)
  e["eventTime"]="2026-11-27T18:00:00Z"
  self.assertEqual(build(i)["expectedMove"]["status"],"unavailable")
 def test_cash_reference_extra_official_cases(self):
  for symbol in ("NQZ6","ESZ6","QQQ","SPY"):
   self.assertEqual(window("2026-07-02",symbol)[1].hour,20)
   for day in ("2026-10-12","2026-11-11"):
    a,b=window(day,symbol);self.assertEqual((b-a).total_seconds(),23400)
   self.assertEqual(window("2026-10-30",symbol)[0].hour,13)
   self.assertEqual(window("2026-11-02",symbol)[0].hour,14)
   self.assertIsNone(window("2027-01-05",symbol))
 def test_stale_projection_no_lookahead(self):
  for key,value in [("eventTime","2026-09-21T13:20:00Z"),("receiptTime","2026-09-21T13:31:00Z"),("gexUnits","USD per 1% move")]:
   i,_=inputs("NQ");i["projection"][key]=value;self.assertEqual(build(i)["projection"]["status"],"unavailable")
 def test_wrong_projection_pair_and_skew(self):
  for change in ("contract","skew","source","missing"):
   i,_=inputs("NQ");q=i["projection"]["quotePair"]
   if change=="contract":q["futures"]["contract"]="NQU6"
   if change=="skew":q["etf"]["eventTime"]="2026-09-21T13:29:00Z"
   if change=="source":q["etf"]["source"]=""
   if change=="missing":del q["etf"]
   self.assertEqual(build(i)["projection"]["status"],"unavailable")
 def test_prior_em_pair_rejects_current_recenter(self):
  i,_=inputs("NQ");i["expectedMove"]["quotePair"]=i["projection"]["quotePair"]
  self.assertEqual(build(i)["expectedMove"]["status"],"unavailable")
  i,_=inputs("NQ");i["expectedMove"]["anchor"]=22000
  self.assertEqual(build(i)["expectedMove"]["status"],"unavailable")
 def test_prior_capture_end_exclusive_wrong_expiry(self):
  for key,value in [("eventTime","2026-09-18T20:00:00Z"),("expiry","2026-09-18"),("underlying","SPY")]:
   i,_=inputs("NQ");i["expectedMove"][key]=value;self.assertEqual(build(i)["expectedMove"]["status"],"unavailable")
 def test_iv_nq_units(self):
  i,_=inputs("NQ");i["expectedMove"].update(model="iv-252-v1",ivSource="VXN",ivPercent=15.874507866387544)
  self.assertAlmostEqual(build(i)["expectedMove"]["points"],200)
  i["expectedMove"]["ivSource"]="VIX";self.assertEqual(build(i)["expectedMove"]["status"],"unavailable")
 def test_roll_does_not_mix_contracts(self):
  i,_=inputs("NQ");i["contractExpiry"]["expiresAt"]="2026-09-18T13:30:00Z"
  with self.assertRaises(ValueError):build(i)
  i,_=inputs("NQ");i["bars"][0]["contract"]="NQU6";self.assertEqual(build(i)["levels"]["observedMinutes"],389)
  i,_=inputs("NQ");del i["contractExpiry"]
  with self.assertRaises(ValueError):build(i)
 def test_missing_partial_regenerate_review_rejects(self):
  i,ri=inputs("ES");p=build(i);self.assertEqual(p,build(copy.deepcopy(i)))
  i["bars"]=i["bars"][:120];del i["projection"];del i["expectedMove"]
  p=build(i);self.assertEqual(p["levels"]["status"],"unavailable");self.assertEqual(p["expectedMove"]["status"],"unavailable");self.assertEqual(p["projection"]["status"],"unavailable")
  ri["contract"]="ESU6"
  with self.assertRaises(ValueError):review(p,ri)
if __name__=="__main__":unittest.main()

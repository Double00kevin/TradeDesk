import unittest,copy,json
from datetime import datetime,timedelta,timezone
from engine.prep import window,prior,build,review,levels,expected_move
class PrepTests(unittest.TestCase):
 def inp(self):return {"schemaVersion":1,"source":"synthetic boundary fixture","quality":"synthetic","instrument":"SPY","contract":"SPY","asof":"2026-09-21T12:00:00Z","targetSession":"2026-09-21","bars":[]}
 def test_dst(self):
  self.assertEqual(window("2026-03-06")[0].hour,14)
  self.assertEqual(window("2026-03-09")[0].hour,13)
  self.assertEqual(window("2026-11-02")[0].hour,14)
 def test_holiday_weekend(self):
  self.assertIsNone(window("2026-04-03"));self.assertIsNone(window("2026-09-19"))
  self.assertEqual(prior("2026-09-08"),"2026-09-04")
  self.assertEqual(prior("2026-04-06"),"2026-04-02")
 def test_early(self):
  a,b=window("2026-11-27");self.assertEqual((b-a).total_seconds(),12600);self.assertEqual(b.hour,18)
 def test_unsupported_roll(self):
  self.assertIsNone(window("2027-01-04"));self.assertIsNone(window("2026-09-18","UNKNOWN"))
  i=self.inp();i["contract"]="ESZ6"
  with self.assertRaises(ValueError):build(i)
 def test_coverage_and_no_lookahead(self):
  start=datetime(2026,9,18,13,30,tzinfo=timezone.utc)
  bars=[dict(eventTime=(start+timedelta(minutes=k)).isoformat(),receiptTime=(start+timedelta(minutes=k+1)).isoformat(),contract="SPY",kind="bar_close",final=True,completedAt=(start+timedelta(minutes=k+1)).isoformat(),completionSource="synthetic explicit completion",open=100,high=102,low=99,close=101) for k in range(390)]
  cutoff=datetime(2026,9,18,20,tzinfo=timezone.utc)
  result=levels(bars,"2026-09-18",cutoff,"SPY")
  self.assertEqual((result["high"],result["low"],result["close"]),(102,99,101))
  self.assertEqual(levels(bars[:120],"2026-09-18",cutoff,"SPY")["status"],"unavailable")
  bars[-1]["receiptTime"]="2026-09-18T20:01:00Z"
  self.assertEqual(levels(bars,"2026-09-18",cutoff,"SPY")["observedMinutes"],389)
 def em(self):return dict(model="atm-straddle-percent-v1",eventTime="2026-09-18T19:45:00Z",receiptTime="2026-09-18T19:46:00Z",anchorTime="2026-09-18T19:45:00Z",expiry="2026-09-21",contract="SPY",underlying="SPY",anchor=100,percent=2,callMid=1,putMid=1,underlyingSpot=100,source="synthetic boundary fixture",coverage="paired-atm",quality="bid-ask-mid")
 def test_em_independent(self):
  i=self.inp();i["expectedMove"]=self.em();e=build(i)["expectedMove"]
  self.assertEqual((e["points"],e["lower"],e["upper"]),(2,98,102));self.assertIn("PRIOR-CLOSE",e["label"])
 def test_wrong_expiry_stale_future_missing(self):
  for key,value in [("expiry","2026-09-18"),("eventTime","2026-09-17T19:45:00Z"),("receiptTime","2026-09-22T12:00:00Z"),("coverage","one-leg")]:
   i=self.inp();i["expectedMove"]=self.em();i["expectedMove"][key]=value
   self.assertEqual(build(i)["expectedMove"]["status"],"unavailable")
  self.assertEqual(build(self.inp())["expectedMove"]["status"],"unavailable")
 def test_iv_units(self):
  i=self.inp();e=self.em();e.update(model="iv-252-v1",ivSource="VIX",ivPercent=15.874507866387544);i["expectedMove"]=e
  self.assertAlmostEqual(build(i)["expectedMove"]["points"],1)
 def test_regeneration_review(self):
  i=self.inp();p=build(i);self.assertEqual(p,build(copy.deepcopy(i)))
  ri=dict(schemaVersion=1,source="synthetic review fixture",quality="synthetic",targetSession="2026-09-21",contract="SPY",asof="2026-09-21T20:00:00Z",bars=[])
  self.assertEqual(review(p,ri)["prepPacketId"],p["packetId"])
  with self.assertRaises(ValueError):review({},ri)
  p["asof"]="2026-09-22T12:00:00Z"
  with self.assertRaises(ValueError):review(p,ri)
 def test_duplicate_minutes(self):
  b=dict(eventTime="2026-09-18T13:30:00Z",receiptTime="2026-09-18T13:31:00Z",contract="SPY",kind="bar_close",final=True,completedAt="2026-09-18T13:31:00Z",completionSource="synthetic completion",open=100,high=101,low=99,close=100)
  with self.assertRaises(ValueError):levels([b,b],"2026-09-18",datetime(2026,9,21,tzinfo=timezone.utc),"SPY")
 def test_duplicates_macro(self):
  i=self.inp();i["macroFacts"]=[dict(text="invented",sourceUrl="",eventTime=i["asof"],receiptTime=i["asof"])]
  with self.assertRaises(ValueError):build(i)
if __name__=="__main__":unittest.main()

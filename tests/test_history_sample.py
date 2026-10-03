import unittest
from engine.history_sample import compare,missing,stamp,validate_bar
class SampleTests(unittest.TestCase):
 def test_independent_missing_boundaries(self):
  self.assertEqual(missing([{'time':120},{'time':240}],60,360),[{'start':60,'endExclusive':120,'minutes':1},{'start':180,'endExclusive':240,'minutes':1},{'start':300,'endExclusive':360,'minutes':1}])
 def test_overlap_keeps_conflicting_sources(self):
  a=dict(time=60,open=10,high=12,low=9,close=11,volume=20);b={**a,'close':10,'volume':25}
  r=compare([a],[b,dict(b,time=120)])
  self.assertEqual((r['overlapMinutes'],r['identicalMinutes'],r['leftOnly'],r['rightOnly']),(1,0,0,1));self.assertEqual(r['conflicts'][0]['fields'],['close','volume']);self.assertEqual(a['close'],11)
 def test_utc_and_invalid_price(self):
  self.assertEqual(stamp('1970-01-01T01:00:00+01:00'),0)
  with self.assertRaises(ValueError):stamp('2026-09-24T13:30:00')
  with self.assertRaises(ValueError):validate_bar(dict(time=60,open=10,high=9,low=8,close=10,volume=1),60,120)

 def test_hash_consistent_export_ohlc_tamper_is_rejected(self):
  import hashlib,json,sqlite3,tempfile
  from pathlib import Path
  from engine.history_sample import canonical,export_sample
  with tempfile.TemporaryDirectory() as folder:
   folder=Path(folder);row=dict(timestamp='1970-01-01T00:01:00+00:00',open=10,high=12,low=9,close=11,volume=20);rh=hashlib.sha256(canonical([row]).encode()).hexdigest()
   d=dict(id='history-databento-nqz6-'+rh[:16],instrument='NQ',contract='NQZ6',kind='recorded',intervalSeconds=60,bars=[dict(time=60,open=10,high=12,low=9,close=10,volume=20,finality='unverified archival observation')],provenance=dict(archiveObservation=True,provider='databento',normalizedRowsSha256=rh,selection=dict(start=60,endExclusive=120),missingPeriods=[]))
   db=sqlite3.connect(folder/'sample.sqlite');db.execute('CREATE TABLE manifest(body TEXT,sha256 TEXT)');db.execute('CREATE TABLE artifacts(id TEXT,body TEXT,sha256 TEXT,original_rows TEXT)')
   body=canonical(dict(rawLineage=[]));db.execute('INSERT INTO manifest VALUES(?,?)',(body,hashlib.sha256(body.encode()).hexdigest()));body=canonical(d);db.execute('INSERT INTO artifacts VALUES(?,?,?,?)',(d['id'],body,hashlib.sha256(body.encode()).hexdigest(),canonical([row])));db.commit();db.close()
   with self.assertRaisesRegex(ValueError,'differs from retained'):export_sample(folder)
   self.assertFalse((folder/'datasets').exists())

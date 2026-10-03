import hashlib,json,sqlite3,tempfile,unittest
from pathlib import Path
from engine.history_sample import canonical,compare,export_sample,missing,stamp,validate_bar

def hashed(value):
 body=canonical(value);return body,hashlib.sha256(body.encode()).hexdigest()
def fixture(folder):
 db=sqlite3.connect(folder/'sample.sqlite');db.execute('CREATE TABLE manifest(body TEXT,sha256 TEXT)');db.execute('CREATE TABLE artifacts(id TEXT PRIMARY KEY,body TEXT,sha256 TEXT,original_rows TEXT)')
 coverage={}
 for provider in ('databento','rithmic'):
  for contract in ('NQZ6','ESZ6'):
   row=dict(symbol=contract,open=10,high=12,low=9,close=11,volume=20)
   if provider=='databento':row.update(provider=provider,dataset='GLBX.MDP3',schema='ohlcv-1m',timestamp='1970-01-01T00:01:00+00:00')
   else:row.update(source='rithmic_paper_trading',interval_seconds=60,bar_start_ms=60000)
   rows=[row];rh=hashed(rows)[1];id='history-'+provider+'-'+contract.lower()+'-'+rh[:16]
   d=dict(id=id,instrument=contract[:2],contract=contract,kind='recorded',intervalSeconds=60,bars=[dict(time=60,open=10,high=12,low=9,close=11,volume=20,finality='unverified archival observation')],provenance=dict(archiveObservation=True,provider=provider,normalizedRowsSha256=rh,selection=dict(start=60,endExclusive=120),units=dict(price='index points',volume='contracts',time='Unix seconds UTC minute start'),missingPeriods=[]))
   body,h=hashed(d);db.execute('INSERT INTO artifacts VALUES(?,?,?,?)',(id,body,h,canonical(rows)));coverage[id]=dict(rows=1,unobservedMinutes=0,missingPeriods=[])
 comparison={s:dict(overlapMinutes=1,identicalMinutes=1,conflicts=[],leftOnly=0,rightOnly=0,policy='Separate provider datasets; no merge, preference, repair or conflict suppression') for s in ('NQZ6','ESZ6')}
 report=dict(schemaVersion=1,start=60,endExclusive=120,coverage=coverage,comparison=comparison,rawLineage=[]);body,h=hashed(report);db.execute('INSERT INTO manifest VALUES(?,?)',(body,h));db.commit();db.close()
def mutate(folder,fn,provider='databento'):
 db=sqlite3.connect(folder/'sample.sqlite');id,body,raw=db.execute('SELECT id,body,original_rows FROM artifacts WHERE id LIKE ? LIMIT 1',('history-'+provider+'-%',)).fetchone();d=json.loads(body);rows=json.loads(raw);fn(d,rows)
 rh=hashed(rows)[1];d['provenance']['normalizedRowsSha256']=rh;d['id']='history-'+d['provenance']['provider']+'-'+d['contract'].lower()+'-'+rh[:16];body,h=hashed(d);db.execute('UPDATE artifacts SET id=?,body=?,sha256=?,original_rows=? WHERE id=?',(d['id'],body,h,canonical(rows),id))
 report=json.loads(db.execute('SELECT body FROM manifest').fetchone()[0]);report['coverage'][d['id']]=report['coverage'].pop(id);body,h=hashed(report);db.execute('UPDATE manifest SET body=?,sha256=?',(body,h));db.commit();db.close()

class SampleTests(unittest.TestCase):
 def test_independent_missing_boundaries(self):
  self.assertEqual(missing([{'time':120},{'time':240}],60,360),[{'start':60,'endExclusive':120,'minutes':1},{'start':180,'endExclusive':240,'minutes':1},{'start':300,'endExclusive':360,'minutes':1}])
 def test_overlap_keeps_conflicting_sources(self):
  a=dict(time=60,open=10,high=12,low=9,close=11,volume=20);b={**a,'close':10,'volume':25};r=compare([a],[b,dict(b,time=120)])
  self.assertEqual((r['overlapMinutes'],r['identicalMinutes'],r['leftOnly'],r['rightOnly']),(1,0,0,1));self.assertEqual(r['conflicts'][0]['fields'],['close','volume']);self.assertEqual(a['close'],11)
 def test_utc_and_invalid_price(self):
  self.assertEqual(stamp('1970-01-01T01:00:00+01:00'),0)
  with self.assertRaises(ValueError):stamp('2026-09-24T13:30:00')
  with self.assertRaises(ValueError):validate_bar(dict(time=60,open=10,high=9,low=8,close=10,volume=1),60,120)
 def reject(self,fn,reason,provider='databento'):
  with tempfile.TemporaryDirectory() as path:
   folder=Path(path);fixture(folder);mutate(folder,fn,provider)
   with self.assertRaisesRegex(ValueError,reason):export_sample(folder)
   self.assertFalse((folder/'datasets').exists());self.assertFalse((folder/'manifest.json').exists())
 def test_positive_exact_four_artifacts(self):
  with tempfile.TemporaryDirectory() as path:
   folder=Path(path);fixture(folder);self.assertEqual(len(export_sample(folder)),4)
 def test_hash_consistent_export_ohlc_tamper_is_rejected(self):self.reject(lambda d,r:d['bars'][0].update(close=10),'differs from retained')
 def test_hash_consistent_retained_symbol_is_rejected(self):
  for p in ('databento','rithmic'):
   with self.subTest(provider=p):self.reject(lambda d,r:r[0].update(symbol='NQU6'),'row contract mismatch',p)
 def test_hash_consistent_databento_identity_schema_is_rejected(self):
  for key,value in [('provider','different-provider'),('dataset','different-dataset'),('schema','ohlcv-1s')]:
   with self.subTest(key=key):self.reject(lambda d,r:r[0].update({key:value}),'provider/dataset/schema mismatch')
 def test_hash_consistent_rithmic_source_interval_is_rejected(self):
  for key,value in [('source','different-provider'),('interval_seconds',300),('provider','databento'),('schema','ohlcv-1s'),('bar_start_ms',60001)]:
   with self.subTest(key=key):self.reject(lambda d,r:r[0].update({key:value}),'row .*mismatch','rithmic')
 def test_hash_consistent_databento_interval_is_rejected(self):self.reject(lambda d,r:r[0].update(interval_seconds=300),'row interval mismatch')
 def test_hash_consistent_prescribed_units_are_required(self):
  for key,value in [('price','USD'),('volume','shares'),('time','local time')]:
   with self.subTest(key=key):self.reject(lambda d,r:d['provenance']['units'].update({key:value}),'prescribed archive units')
  self.reject(lambda d,r:d['provenance'].pop('units'),'prescribed archive units')
 def test_manifest_requires_exact_four_artifacts(self):
  with tempfile.TemporaryDirectory() as path:
   folder=Path(path);fixture(folder);db=sqlite3.connect(folder/'sample.sqlite');db.execute('DELETE FROM artifacts WHERE id=(SELECT id FROM artifacts LIMIT 1)');db.commit();db.close()
   with self.assertRaisesRegex(ValueError,'exact four'):export_sample(folder)
   self.assertFalse((folder/'datasets').exists())
 def test_hash_consistent_false_manifest_summaries_are_rejected(self):
  changes=[('coverage',lambda r:r.update(coverage={})),('coverage',lambda r:next(iter(r['coverage'].values())).update(rows=999)),('coverage',lambda r:next(iter(r['coverage'].values())).update(unobservedMinutes=1)),('coverage',lambda r:next(iter(r['coverage'].values())).update(missingPeriods=[dict(start=60,endExclusive=120,minutes=1)])),('comparison',lambda r:r['comparison']['NQZ6'].update(identicalMinutes=0)),('comparison',lambda r:r['comparison']['ESZ6'].update(conflicts=[{'time':60}]))]
  for reason,fn in changes:
   with self.subTest(reason=reason),tempfile.TemporaryDirectory() as path:
    folder=Path(path);fixture(folder);db=sqlite3.connect(folder/'sample.sqlite');report=json.loads(db.execute('SELECT body FROM manifest').fetchone()[0]);fn(report);body,h=hashed(report);db.execute('UPDATE manifest SET body=?,sha256=?',(body,h));db.commit();db.close()
    with self.assertRaisesRegex(ValueError,'manifest '+reason+' mismatch'):export_sample(folder)
    self.assertFalse((folder/'datasets').exists());self.assertFalse((folder/'manifest.json').exists())

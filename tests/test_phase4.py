"""Independent contract/recovery tests; deny sockets and credential/environment lookup."""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from engine.adapters import Adapter, FakeTransport, SyntheticCredentials, TransportFailure, redact
from engine.recording import Store, Pipeline, normalize, replay

def trade(**kw):return {'kind':'trade','instrument':'NQZ6','source_time':100,'price':20000,'size':3,**kw}

def bar(**kw):return {'kind':'bar_final','instrument':'NQZ6','source_time':160,'bar_start':100,'bar_end':160,'open':10,'high':12,'low':9,'close':11,'volume':5,**kw}

class Phase4(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.path=Path(self.tmp.name)/'events.sqlite';self.store=Store(self.path)
  self.socket=patch('socket.socket',side_effect=AssertionError('External network forbidden')).start()
  self.env=patch('os.getenv',side_effect=AssertionError('Credential/environment lookup forbidden')).start()
 def tearDown(self):
  patch.stopall();self.store.close();self.tmp.cleanup()
 def add(self,raw,at=200,origin='simulated'):
  e=normalize(raw,'rithmic',at,origin);self.assertTrue(self.store.enqueue(e));self.store.flush();return e
 def test_boundary_gated_data_only(self):
  fake=FakeTransport();a=Adapter('rithmic',fake,SyntheticCredentials(('SYNTHETIC_PASSWORD',)))
  self.assertEqual(a.capabilities['plants'],('ticker','history'))
  for op in ('order','pnl','account','depth','candles','login'):self.assertRaises(ValueError,a.request,op)
  self.assertRaises(ValueError,Adapter,'rithmic',fake,live=True)
  self.assertRaises(ValueError,Adapter,'schwab',object())
  self.assertRaises(ValueError,Adapter,'schwab',fake,credentials={'password':'x'})
  self.assertRaises(ValueError,a.request,'quote',password='x')
  a.request('history',instrument='NQZ6',start=0,end=100,limit=2)
  self.assertNotIn('SYNTHETIC_PASSWORD',json.dumps(fake.calls))
  self.assertFalse(Adapter('schwab',FakeTransport()).capabilities['depth'])
 def test_redaction_terminal_and_bounded_retry(self):
  self.assertEqual(redact('SYNTHETIC_PASSWORD bad',('SYNTHETIC_PASSWORD',)),'[REDACTED] bad')
  for code in ('ForcedLogout','auth','entitlement'):
   f=FakeTransport(failures=[code]);p=Pipeline(Adapter('rithmic',f),self.store)
   self.assertFalse(p.run('NQZ6',0,200,200));self.assertFalse(p.run('NQZ6',0,200,200));self.assertEqual(len(f.calls),1)
  f=FakeTransport(failures=['disconnect']*5);p=Pipeline(Adapter('rithmic',f),self.store,retry_limit=2)
  self.assertFalse(p.run('NQZ6',0,200,200));self.assertEqual(len(f.calls),3)
  f=FakeTransport(failures=['SYNTHETIC_PASSWORD']);a=Adapter('rithmic',f)
  with self.assertRaises(TransportFailure) as exc:a.request('quote')
  self.assertNotIn('SYNTHETIC_PASSWORD',str(exc.exception))
 def test_identical_without_id_preserved_and_overlap_uncertain(self):
  self.add(trade());self.add(trade());self.add(trade(),origin='backfill')
  state=replay(self.store.events(),200);self.assertEqual(state['volume'],9);self.assertEqual(state['unknownVolume'],9)
  self.assertIn('uncertain_overlap',self.store.events()[-1]['flags'])
 def test_id_dedup_and_conflicting_id_audited(self):
  self.add(trade(event_id='a'));self.add(trade(event_id='a'));self.add(trade(event_id='a',size=4))
  self.assertEqual(len(self.store.events()),2);self.assertIn('conflicting_id',self.store.events()[1]['flags'])
  self.assertEqual(replay(self.store.events(),200)['volume'],7)
 def test_snapshots_not_trades_latest_not_ordered(self):
  self.add(trade(event_id='x'));self.add({'kind':'snapshot','instrument':'NQZ6','source_time':101,'price':999,'size':999})
  self.assertEqual(replay(self.store.events(),200)['volume'],3)
  self.assertEqual(len(self.store.events()),2)
 def test_finalized_availability_corrections_and_clock(self):
  self.add(bar(kind='bar_open',source_time=120),130)
  self.add(bar(),150);self.add(bar(kind='bar_correction',close=12,revision=1),220)
  self.assertEqual(replay(self.store.events(),159)['bars'],[])
  self.assertEqual(replay(self.store.events(),160)['bars'][0]['close'],11)
  self.assertEqual(replay(self.store.events(),219)['bars'][0]['close'],11)
  self.assertEqual(replay(self.store.events(),220)['bars'][0]['close'],12)
  self.assertIsNone(self.store.events()[1]['wall_latency'])
 def test_gap_order_checkpoint_restart(self):
  self.add(trade(source_sequence=1,source_time=100));self.add(trade(source_sequence=4,source_time=110));self.add(trade(source_sequence=2,source_time=101),origin='backfill')
  self.assertEqual([e['sequence'] for e in self.store.events()],[1,2,3])
  self.assertIn('out_of_order',self.store.events()[-1]['flags']);self.assertEqual(self.store.health()['gaps'][0]['after'],1)
  expected=replay(self.store.events(),300);self.store.close();self.store=Store(self.path)
  self.assertEqual(replay(self.store.events(),300),expected);self.assertEqual(self.store.health()['checkpoint']['sequence'],3)
 def test_queue_disk_and_store_caps_no_deletion(self):
  self.store.queue_limit=1
  e=normalize(trade(),'rithmic',200);self.assertTrue(self.store.enqueue(e));self.assertFalse(self.store.enqueue(e))
  self.assertEqual(self.store.health()['failure'],'capture-capacity')
  self.assertEqual(self.store.flush(fail_disk=True),0);self.assertEqual(self.store.health()['pending'],1)
  self.store.flush();self.store.max_events=1;self.store.enqueue(e);self.store.flush()
  self.assertEqual(self.store.health()['failure'],'disk-or-store-cap');self.assertEqual(len(self.store.events()),1)
  self.assertEqual(self.store.health()['pending'],1);self.assertFalse(self.store.health()['limits']['deletion'])
 def test_consistent_sqlite_export_restore(self):
  self.add(trade(event_id='1'));export=Path(self.tmp.name)/'export.sqlite';self.store.export(export)
  restored=Store(export)
  try:self.assertEqual(restored.events(),self.store.events());self.assertEqual(restored.db.execute('PRAGMA integrity_check').fetchone()[0],'ok')
  finally:restored.close()
 def test_new_process_ownership_only(self):
  self.store.acquire('rithmic','parent')
  code="from engine.recording import Store;import sys;s=Store(sys.argv[1]);s.acquire('rithmic','child')"
  result=subprocess.run([sys.executable,'-B','-c',code,str(self.path)],capture_output=True,text=True)
  self.assertNotEqual(result.returncode,0);self.assertIn('New-app owner already held',result.stderr)
  self.store.release('rithmic','wrong');self.assertRaises(RuntimeError,self.store.acquire,'rithmic','next')
  self.store.release('rithmic','parent');self.store.acquire('rithmic','next');self.store.release('rithmic','next')
 def test_crash_after_commit_and_before_commit(self):
  code="from engine.recording import Store,normalize;import sys,os;s=Store(sys.argv[1]);s.enqueue(normalize({'kind':'trade','instrument':'ESZ6','source_time':100,'price':6000,'size':2},'rithmic',200));s.flush();s.db.execute('BEGIN');s.db.execute(\"INSERT INTO meta VALUES ('uncommitted','1')\");os._exit(7)"
  result=subprocess.run([sys.executable,'-B','-c',code,str(self.path)],capture_output=True)
  self.assertEqual(result.returncode,7);self.assertEqual(len(self.store.events()),1)
  self.assertIsNone(self.store.db.execute("SELECT * FROM meta WHERE key='uncommitted'").fetchone())
 def test_pipeline_reconnect_and_bounds(self):
  f=FakeTransport([[trade(event_id='a')]],['disconnect',None]);p=Pipeline(Adapter('rithmic',f),self.store)
  self.assertTrue(p.run('NQZ6',90,110,200));self.assertEqual(p.attempts,2);self.assertEqual(len(self.store.events()),1)
  self.assertFalse(Pipeline(Adapter('rithmic',FakeTransport([[trade(source_time=300)]])),self.store).run('NQZ6',0,200,200))
  self.assertFalse(Pipeline(Adapter('rithmic',FakeTransport([[trade(),trade()]])),self.store,batch_limit=1).run('NQZ6',0,200,200))
 def test_validation_and_no_secret_capture(self):
  for raw in (trade(size=-1),trade(source_time=float('nan')),trade(password='SYNTHETIC_PASSWORD'),trade(side='madeup')):
   self.assertRaises(ValueError,normalize,raw,'rithmic',200)

if __name__=='__main__':unittest.main()

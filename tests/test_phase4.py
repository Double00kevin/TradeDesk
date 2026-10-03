"""Independent contract/recovery tests; deny sockets and credential/environment lookup."""
import json, os, sqlite3, subprocess, sys, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from engine.adapters import Adapter, FakeTransport, SyntheticCredentials, TransportFailure, redact
from engine.recording import Store, Pipeline, normalize, replay

def trade(**kw):return {'kind':'trade','instrument':'NQZ6','session':'synthetic-test','source_time':100,'price':20000,'size':3,**kw}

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
  self.add(trade(event_id='a'));self.add(trade(event_id='a'));self.add(trade(event_id='a',size=4));self.add(trade(event_id='a',size=4))
  self.assertEqual(len(self.store.events()),2);self.assertIn('conflicting_id',self.store.events()[1]['flags'])
  self.assertEqual(replay(self.store.events(),200)['volume'],3);self.assertEqual(len(replay(self.store.events(),200)['conflicts']),1)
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
  trial=Store(Path(self.tmp.name)/'trial/events.sqlite')
  try:self.assertRaises(RuntimeError,trial.acquire,'rithmic','separate-trial')
  finally:trial.close()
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
  self.assertFalse(Pipeline(Adapter('rithmic',FakeTransport([[{'instrument':'NQZ6'}]])),self.store).run('NQZ6',0,200,200))
  self.assertFalse(Pipeline(Adapter('rithmic',FakeTransport([[trade(source_time=300)]])),self.store).run('NQZ6',0,200,200))
  self.assertFalse(Pipeline(Adapter('rithmic',FakeTransport([[trade(),trade()]])),self.store,batch_limit=1).run('NQZ6',0,200,200))
 def test_startup_resume_and_terminal_capture(self):
  self.add(trade(event_id='old',source_time=100))
  fake=FakeTransport([[trade(event_id='old')],[trade(event_id='new',source_time=101)]])
  p=Pipeline(Adapter('rithmic',fake),self.store)
  self.assertTrue(p.startup('NQZ6',0,105,200));self.assertEqual(fake.calls[0][1]['start'],99)
  self.assertEqual(len(self.store.events()),2)
  f=FakeTransport([[]],[None,'ForcedLogout']);p=Pipeline(Adapter('rithmic',f),self.store)
  self.assertFalse(p.startup('NQZ6',0,105,200));self.assertEqual(p.state,'stopped')
  self.assertFalse(p.startup('NQZ6',0,105,200));self.assertEqual(len(f.calls),2)
 def test_actual_sqlite_failure_rolls_back_and_retry_is_atomic(self):
  self.store.db.execute("CREATE TRIGGER fail_write BEFORE INSERT ON events WHEN NEW.seq=2 BEGIN SELECT RAISE(ABORT,'synthetic'); END")
  self.store.enqueue(normalize(trade(),'rithmic',200));self.store.enqueue(normalize(trade(),'rithmic',200));self.assertEqual(self.store.flush(),0)
  self.assertEqual(self.store.events(),[]);self.assertEqual(self.store.health()['pending'],2)
  self.store.db.execute('DROP TRIGGER fail_write');self.assertEqual(self.store.flush(),2)
  self.assertEqual(self.store.health()['checkpoint']['sequence'],2)
  self.assertEqual([e['flags'] for e in self.store.events()],[['identity_unknown'],['identity_unknown']])
 def test_synthetic_payload_markers_rejected_before_capture(self):
  f=FakeTransport([[trade(instrument='SYNTHETIC_PASSWORD')]])
  a=Adapter('rithmic',f,SyntheticCredentials(('SYNTHETIC_PASSWORD',)))
  self.assertRaises(TransportFailure,a.request,'history')
 def test_gap_coverage_recovery_remains_honest_and_health_persists(self):
  for n in (1,4,2,3):self.add(trade(source_sequence=n,source_time=100+n),origin='backfill')
  self.assertIn('event completeness unknown',self.store.health()['gaps'][0]['status'])
  self.store.queue_limit=1;self.store.enqueue(normalize(trade(),'rithmic',200));self.store.enqueue(normalize(trade(),'rithmic',200))
  self.store.close();self.store=Store(self.path)
  self.assertEqual(self.store.health()['rejected'],1);self.assertEqual(self.store.health()['failure'],'capture-capacity')
 def test_pipeline_enforces_owner_and_unknown_id_namespace_preserved(self):
  self.store.acquire('rithmic','other-process')
  fake=FakeTransport([[trade()]]);p=Pipeline(Adapter('rithmic',fake),self.store)
  self.assertFalse(p.startup('NQZ6',0,200,200));self.assertEqual(p.state,'owner-blocked');self.assertEqual(fake.calls,[])
  self.store.release('rithmic','other-process')
  raw=trade(event_id='same');del raw['session'];self.add(raw);self.add(raw)
  self.assertEqual(len(self.store.events()),2);self.assertIn('identity_unknown',self.store.events()[0]['flags'])
 def test_source_has_no_network_or_credential_loaders(self):
  import ast
  for name in ('adapters','recording'):
   source=(Path(__file__).resolve().parents[1]/'engine'/f'{name}.py').read_text(encoding='utf-8')
   tree=ast.parse(source)
   imported={n.module.split('.')[0] for n in ast.walk(tree) if isinstance(n,ast.ImportFrom) and n.module} | {a.name.split('.')[0] for n in ast.walk(tree) if isinstance(n,ast.Import) for a in n.names}
   self.assertTrue(imported<={'dataclasses','json','math','sqlite3','uuid','collections','pathlib','adapters','hashlib','msvcrt'})
   self.assertFalse(any(isinstance(n,ast.Attribute) and n.attr in ('getenv','environ') for n in ast.walk(tree)))
 def test_crashed_owner_and_owned_backup_recover_without_metadata(self):
  code="from engine.recording import Store;import sys,os;s=Store(sys.argv[1]);s.acquire('rithmic','crash');os._exit(7)"
  result=subprocess.run([sys.executable,'-B','-c',code,str(self.path)],capture_output=True)
  self.assertEqual(result.returncode,7)
  self.store.acquire('rithmic','recovered');export=Path(self.tmp.name)/'owned-backup.sqlite';self.store.export(export)
  restored=Store(export)
  try:
   self.assertRaises(RuntimeError,restored.acquire,'rithmic','restore-active')
   self.store.release('rithmic','recovered');restored.acquire('rithmic','restore-after-release');restored.release('rithmic','restore-after-release')
  finally:restored.close()
 def test_restart_uses_older_gap_and_withholds_complete_state(self):
  self.add(trade(source_time=100,source_sequence=1));self.add(trade(source_time=1000,source_sequence=4))
  self.store.close();self.store=Store(self.path)
  fake=FakeTransport([[trade(source_time=110,source_sequence=2),trade(source_time=120,source_sequence=3)],[]])
  p=Pipeline(Adapter('rithmic',fake),self.store)
  self.assertTrue(p.startup('NQZ6',0,1000,1100));self.assertEqual(fake.calls[0][1]['start'],100)
  self.assertIn('event completeness unknown',self.store.health()['gaps'][0]['status'])
  self.add(trade(source_time=1200,source_sequence=8))
  fake=FakeTransport([[],[]]);p=Pipeline(Adapter('rithmic',fake),self.store)
  self.assertFalse(p.startup('NQZ6',0,1200,1300));self.assertEqual(p.state,'incomplete-backfill');self.assertEqual(len(fake.calls),1)
 def test_validation_and_no_secret_capture(self):
  for raw in (trade(size=-1),trade(source_time=float('nan')),trade(password='SYNTHETIC_PASSWORD'),trade(side='madeup')):
   self.assertRaises(ValueError,normalize,raw,'rithmic',200)

if __name__=='__main__':unittest.main()

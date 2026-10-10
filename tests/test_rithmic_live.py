"""Independent expected-value observations. Never loads SDK or sends credentials."""
import copy, io, json, tempfile, unittest
from pathlib import Path
from unittest.mock import patch
from engine.rithmic_live import Capture, Projection, validate_frame, replace_snapshot
from scripts.rithmic_connection import public_config, read_frames, run, failure_category, write_control, write_all, disclosure
import queue

START=1791241200; END=START+600

class IdentityTests(unittest.TestCase):
    def test_plan_remains_credential_capture_and_launch_free(self):
        from contextlib import redirect_stdout
        from scripts import rithmic_connection as connection
        with patch.object(connection.sys,'argv',['connection','plan']),patch.object(connection.getpass,'getpass',side_effect=AssertionError('must not prompt')),patch.object(connection,'Capture',side_effect=AssertionError('must not open recorder')),patch.object(connection,'run',side_effect=AssertionError('must not launch')),redirect_stdout(io.StringIO()):
            self.assertEqual(connection.main(),0)

    def test_start_refuses_missing_binary_before_confirmation_credentials_or_capture(self):
        from contextlib import redirect_stdout
        from scripts import rithmic_connection as connection
        with tempfile.TemporaryDirectory() as tmp,patch.object(connection,'RUNTIME',Path(tmp)),patch.object(connection.sys,'argv',['connection','start']),patch('builtins.input',side_effect=AssertionError('must not confirm')),patch.object(connection.getpass,'getpass',side_effect=AssertionError('must not prompt')),patch.object(connection,'Capture',side_effect=AssertionError('must not open recorder')),patch.object(connection,'run',side_effect=AssertionError('must not launch')),redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(ValueError,'binary-not-ready'):connection.main()

    def test_restored_start_refuses_non_foreground_before_credentials_or_capture(self):
        from contextlib import redirect_stdout
        from scripts import rithmic_connection as connection
        with patch.object(connection.sys,'argv',['connection','start']),patch.object(connection.sys.stdin,'isatty',return_value=False),patch('builtins.input',side_effect=AssertionError('must not confirm')),patch.object(connection.getpass,'getpass',side_effect=AssertionError('must not prompt')),patch.object(connection,'Capture',side_effect=AssertionError('must not open recorder')),patch.object(connection,'run',side_effect=AssertionError('must not launch')),redirect_stdout(io.StringIO()):
            with self.assertRaisesRegex(ValueError,'foreground-required'):connection.main()

    def test_vendor_prefix_is_actual_sdk_identity_and_matches_offline_disclosure(self):
        import re
        from contextlib import redirect_stdout
        root=Path(__file__).resolve().parents[1]
        worker=(root/'scripts/rithmic_bridge/Worker.cs').read_text()
        identity=re.search(r'new REngineParams\s*\{AppName="([^"]+)",AppVersion="([^"]+)"',worker)
        self.assertIsNotNone(identity);self.assertEqual(identity.groups(),('kehi:TradeDesk.RithmicBridge','0.1.0'))
        output=io.StringIO();values={k:'PUBLIC' for k in ('ConfigurationSource','DomainName','DmnSrvrAddr','LicSrvrAddr','LocBrokAddr','LoggerAddr')}
        with redirect_stdout(output):disclosure(values,END)
        self.assertIn('kehi:TradeDesk.RithmicBridge / 0.1.0',output.getvalue());self.assertIn('approval pending',output.getvalue());self.assertIn('not a verified Rithmic Test conformance session',output.getvalue())
        self.assertIn('engine.login(c,"",user,password,"127.0.0.1:3010","","","","","","",user,password,"127.0.0.1:3012")',worker)
        policy=(root/'scripts/rithmic_plugin_probe/Policy.cs').read_text();self.assertIn('AppName = "TradeDesk.PluginProbe"',policy)

def frame(n,kind,data,s='NQZ6',epoch=1,source=START+3):
    return dict(v=1,n=n,epoch=epoch,kind=kind,instrument=s,source_time=source,source_basis='exchange',received_at=END+10+n/1000,data=data)
def trade(n,price=100,size=2,**kw):return frame(n,'trade',dict(price=price,size=size),**kw)
def order(n,id='a',image=False,op='upsert',side='bid',price=100,size=5,valid=True,**kw):
    return frame(n,'dbo',dict(id=id,image=image,op=op,side=side,price=price,size=size,size_valid=valid,priority='10',previous_price=None,update_type='image' if image else 'delete' if op=='delete' else 'new'),**kw)
def bar(n,start=START,volume=30,**kw):return frame(n,'history_bar',dict(start=start,end=start+60,sdk_start=start,sdk_start_usecs=0,sdk_end=start+60,sdk_end_usecs=0,open=100,high=105,low=99,close=102,volume=volume),**kw)

class LiveTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name);self.c=Capture(self.root,START,END,publish=False);self.c.acquire();self.c.projection.state='connected'
    def tearDown(self):
        if self.c.owned:self.c.close()
        self.tmp.cleanup()
    def feed(self,*values):
        for f in values:self.c.accept(f)
    def test_trade_ohlcv_out_of_order_rollover(self):
        self.feed(trade(1,100,2,source=START+20),trade(2,103,3,source=START+40),trade(3,99,4,source=START+10),trade(4,110,1,source=START+60))
        rows=self.c.projection.snapshot()['datasets'][0]['bars'];self.assertEqual([rows[0][k] for k in ('open','high','low','close','volume')],[99,103,99,103,9]);self.assertEqual(rows[0]['finality'],'locally-closed; finality-unverified');self.assertEqual(rows[1]['finality'],'forming')
    def test_two_actual_contracts_never_merge_prices_or_volume(self):
        self.c.accept_many([trade(1,20000,2),trade(2,5000,3,s='ESZ6'),trade(3,20001,4),trade(4,5001,5,s='ESZ6')])
        datasets=self.c.projection.snapshot()['datasets']
        self.assertEqual([(d['contract'],d['bars'][0]['open'],d['bars'][0]['close'],d['bars'][0]['volume']) for d in datasets],[('NQZ6',20000,20001,6),('ESZ6',5000,5001,8)])
    def test_history_overlap_never_adds_volumes(self):
        self.feed(trade(1,100,7),bar(2,volume=30),frame(3,'history_end',dict(start=START,end=END,rp=0)),trade(4,101,8))
        row=self.c.projection.snapshot()['datasets'][0]['bars'][0];self.assertEqual(row['volume'],30);self.assertTrue(row['overlapUnknown']);self.assertEqual(len(self.c.store.events()),4);self.assertTrue(all(e['source_sequence'] is None for e in self.c.store.events()))
    def test_sdk_event_start_within_minute_is_preserved_not_claimed_as_finality(self):
        row=bar(1);row['data']['sdk_start']=START+17;row['data']['sdk_start_usecs']=123456
        self.feed(row,frame(2,'history_end',dict(start=START,end=END,rp=0)))
        self.assertEqual(self.c.projection.snapshot()['datasets'][0]['bars'][0]['time'],START)
        self.assertEqual(self.c.store.events()[0]['source_context']['frame']['data']['sdk_start'],START+17)
    def test_history_error_empty_duplicates_conflict_boundary(self):
        self.feed(bar(1),bar(2));self.assertEqual(len(self.c.projection.history['NQZ6']['rows']),1)
        with self.assertRaisesRegex(ValueError,'history-conflict'):self.c.accept(bar(3,volume=31))
        self.assertEqual(len(self.c.store.events()),2)
        self.feed(frame(3,'history_end',dict(start=START,end=END,rp=7)))
        self.assertEqual(self.c.projection.snapshot()['datasets'][0]['bars'],[])
        with self.assertRaises(ValueError):self.c.accept(bar(4,start=END))
    def test_book_updates_delete_precede_image(self):
        self.feed(frame(1,'book_begin',dict(aggregated=False)),order(2,size=9),order(3,image=True,size=5),order(4,id='b',op='delete',side='',price=0,size=0),order(5,id='b',image=True,size=8),order(6,id='c',image=True,side='ask',price=102,size=4),frame(7,'book_end',dict(rp=0)))
        book=self.c.projection.snapshot()['books']['NQZ6'];self.assertEqual(book['activeOrders'],2);self.assertEqual(book['bidVolume'],9);self.assertEqual(book['askVolume'],4);self.assertEqual(book['state'],'ready')
        self.feed(order(8,size=0,valid=False,price=101));self.assertEqual(self.c.projection.snapshot()['books']['NQZ6']['bidVolume'],9)
        self.feed(order(9,op='delete',side='',price=0,size=0));self.assertEqual(self.c.projection.snapshot()['books']['NQZ6']['activeOrders'],1)
    def test_book_terminal_aggregation_unmatched_invalidsize(self):
        self.feed(frame(1,'book_begin',dict(aggregated=True)))
        with self.assertRaises(ValueError):self.c.accept(order(2))
        self.feed(frame(2,'book_begin',dict(aggregated=False)))
        self.feed(order(3,valid=False,size=-1),frame(4,'book_end',dict(rp=4)));self.assertEqual(self.c.projection.snapshot()['books']['NQZ6']['state'],'error')
    def test_order_caps_disk_failure_durable_before_publish(self):
        self.feed(trade(1))
        with self.assertRaises(ValueError):self.c.accept(trade(3))
        before=self.c.projection.snapshot(now=END)
        with patch.object(self.c.store,'flush',return_value=0):
            with self.assertRaises(RuntimeError):self.c.accept(trade(2,105))
        self.assertEqual(self.c.projection.snapshot(now=END),before);self.assertEqual(len(self.c.store.events()),1)
        self.c.store.queue.clear()
    def test_reopen_reconstruct_new_epoch_gap_and_owner_lock(self):
        self.feed(trade(1),frame(2,'book_begin',dict(aggregated=False)),order(3,image=True),frame(4,'book_end',dict(rp=0)))
        other=Capture(self.root/'other',START,END,publish=False)
        try:
            with self.assertRaises(RuntimeError):other.acquire()
        finally:other.close()
        self.c.close();self.c=Capture(self.root,START,END,publish=False);self.c.acquire()
        self.assertEqual(self.c.projection.snapshot()['books']['NQZ6']['activeOrders'],1)
        self.feed(trade(1,106,epoch=2,source=END+60));value=self.c.projection.snapshot();self.assertEqual(value['books'],{});self.assertEqual(len(value['gaps']),1);self.assertEqual(value['datasets'][0]['bars'][0]['volume'],2)

    def test_partial_change_before_image_merges_size_and_keeps_live_price(self):
        change=order(2,price=101,size=-1,valid=False);change['data']['update_type']='change'
        self.feed(frame(1,'book_begin',dict(aggregated=False)),change,order(3,image=True,price=100,size=7),frame(4,'book_end',dict(rp=0)))
        book=self.c.projection.books['NQZ6'];self.assertEqual(book['orders']['a']['price'],101);self.assertEqual(book['orders']['a']['size'],7)
        self.assertEqual(self.c.projection.snapshot()['books']['NQZ6']['bidVolume'],7)
        self.assertEqual(self.c.store.events()[1]['source_context']['frame']['data']['size'],-1)
        self.feed(order(5,price=102,size=-1,valid=False));self.assertEqual(self.c.projection.books['NQZ6']['orders']['a']['size'],7)
        self.assertEqual(self.c.projection.books['NQZ6']['orders']['a']['price'],102)

    def test_partial_missing_image_withholds_readiness_until_size_resolves(self):
        self.feed(frame(1,'book_begin',dict(aggregated=False)),order(2,valid=False,size=-1),frame(3,'book_end',dict(rp=0)))
        b=self.c.projection.snapshot()['books']['NQZ6'];self.assertEqual(b['state'],'incomplete');self.assertFalse(b['usable']);self.assertIsNone(b['bidVolume']);self.assertEqual(b['unresolvedOrders'],1)
        self.feed(order(4,size=9));b=self.c.projection.snapshot()['books']['NQZ6'];self.assertEqual(b['state'],'ready');self.assertEqual(b['bidVolume'],9)

    def test_post_rebuild_partial_order_withholds_totals_then_resolves_or_deletes(self):
        self.feed(frame(1,'book_begin',dict(aggregated=False)),order(2,image=True,size=7),frame(3,'book_end',dict(rp=0)))
        self.feed(order(4,id='b',side='ask',price=102,size=-1,valid=False))
        b=self.c.projection.snapshot()['books']['NQZ6'];self.assertEqual(b['state'],'incomplete');self.assertFalse(b['usable']);self.assertEqual(b['activeOrders'],2)
        self.assertIsNone(b['bidVolume']);self.assertIsNone(b['askVolume']);self.assertEqual(b['unresolvedOrders'],1)
        self.feed(order(5,id='b',side='ask',price=103,size=4))
        b=self.c.projection.snapshot()['books']['NQZ6'];self.assertEqual(b['state'],'ready');self.assertEqual((b['bidVolume'],b['askVolume']),(7,4))
        self.feed(order(6,id='c',size=-1,valid=False),order(7,id='c',op='delete',side='',price=0,size=0))
        b=self.c.projection.snapshot()['books']['NQZ6'];self.assertEqual(b['state'],'ready');self.assertEqual((b['bidVolume'],b['askVolume']),(7,4));self.assertEqual(b['unresolvedOrders'],0)
        self.c.publish('stopped','operator-stop');b=self.c.projection.snapshot()['books']['NQZ6'];self.assertFalse(b['usable']);self.assertIsNone(b['bidVolume'])

    def test_snapshot_defensively_withholds_totals_for_unresolved_ready_book(self):
        self.feed(frame(1,'book_begin',dict(aggregated=False)),order(2,image=True),frame(3,'book_end',dict(rp=0)))
        book=self.c.projection.books['NQZ6'];book['orders']['a']['size']=None;book['orders']['a']['size_valid']=False
        b=self.c.projection.snapshot()['books']['NQZ6'];self.assertEqual(b['state'],'incomplete');self.assertFalse(b['usable']);self.assertIsNone(b['bidVolume']);self.assertIsNone(b['askVolume'])

    def test_terminal_and_supervisor_publication_invalidate_without_erasing_observations(self):
        self.feed(frame(1,'book_begin',dict(aggregated=False)),order(2,image=True),frame(3,'book_end',dict(rp=0)),frame(4,'quote',dict(side='bid',price=100,size=3,valid=True)))
        for state,reason in [('reconnecting','quiet-heartbeat'),('stopped','forced-logout'),('blocked','capture-or-ipc-failure')]:
            self.c.publish(state,reason);v=self.c.projection.snapshot();self.assertFalse(v['quotes']['NQZ6']['bid']['valid']);self.assertEqual(v['quotes']['NQZ6']['bid']['price'],100)
            self.assertFalse(v['books']['NQZ6']['usable']);self.assertEqual(v['books']['NQZ6']['state'],'unavailable');self.assertEqual(v['books']['NQZ6']['activeOrders'],1)
        self.assertEqual(len(self.c.store.events()),4);self.assertEqual(self.c.projection.last_market_receipt,END+10.004)
    def test_atomic_publication_tail_recovery(self):
        self.c.publish_enabled=True;self.feed(trade(1));self.c.publish();value=json.loads((self.root/'snapshot.json').read_text());self.assertEqual(value['sequence'],1);self.assertEqual(value['events'][0]['sequence'],1);self.assertNotIn('password',json.dumps(value));self.assertEqual(value['datasets'][0]['bars'][0]['volume'],2)
    def test_windows_atomic_replace_retries_bounded_never_partial_writes(self):
        temporary=self.root/'pending';target=self.root/'published';temporary.write_text('new');target.write_text('old');attempts=[]
        def replace():
            attempts.append(1)
            if len(attempts)<3:raise PermissionError('synthetic-sharing-violation')
            temporary.replace(target)
        replace_snapshot(temporary,target,replace=replace,sleep=lambda _:None);self.assertEqual(len(attempts),3);self.assertEqual(target.read_text(),'new')
        attempts.clear()
        def fail():attempts.append(1);raise PermissionError('persistent-synthetic-failure')
        with self.assertRaises(PermissionError):replace_snapshot(temporary,target,replace=fail,sleep=lambda _:None)
        self.assertEqual(len(attempts),8);self.assertEqual(target.read_text(),'new')
    def test_bad_frames_unknown_keys_nan_credentials_wrong_contract(self):
        valid=trade(1)
        changes=[{'v':2},{'v':True},{'n':0},{'epoch':0},{'epoch':9007199254740992},{'instrument':'NQ'},{'kind':'order'},{'data':{'price':float('nan'),'size':1}},{'password':'forbidden'}]
        for change in changes:
            with self.subTest(change=change),self.assertRaises((ValueError,TypeError)):validate_frame({**valid,**change})
    def test_ipc_reader_bounded_and_invalid(self):
        q=queue.Queue();read_frames(io.BytesIO((json.dumps(trade(1))+'\n').encode()),q);self.assertEqual(q.get()[0],'frame');self.assertEqual(q.get()[0],'eof')
        for text in (b'x'*9000+b'\n',b'not-json\n',b'{}'):
            q=queue.Queue();read_frames(io.BytesIO(text),q);self.assertEqual(q.get()[0],'error')
    def test_store_cap_failclosed_no_deletion(self):
        self.c.store.max_events=1;self.feed(trade(1))
        with self.assertRaises(RuntimeError):self.c.accept(trade(2))
        self.assertEqual(len(self.c.store.events()),1);self.assertEqual(self.c.projection.sequence,1)
    def test_transaction_batch_invalid_tail_rolls_back_projection_and_store(self):
        self.feed(trade(1))
        with self.assertRaises(ValueError):self.c.accept_many([trade(2),trade(4)])
        self.assertEqual(len(self.c.store.events()),1);self.assertEqual(self.c.projection.sequence,1)
        self.c.accept_many([trade(2),trade(3)]);self.assertEqual(self.c.projection.bars['NQZ6'][START]['volume'],6)
    def test_supervisor_fake_process_terminal_and_transient_reconnect(self):
        self.c.close()
        class Sink(io.BytesIO):
            def close(self):self.saved=self.getvalue();super().close()
        class Process:
            def __init__(self,epoch,code):
                state='stopped' if code!=10 else 'reconnecting'
                reason='forced-logout' if code==2 else 'disconnect' if code==10 else 'operator-stop'
                values=[]
                if code==10:values.append(frame(1,'status',dict(state='reconnecting',reason='quiet-heartbeat'),s='bridge',epoch=epoch))
                values.append(frame(len(values)+1,'status',dict(state=state,reason=reason),s='bridge',epoch=epoch))
                self.stdin=Sink();self.stdout=io.BytesIO((''.join(json.dumps(v)+'\n' for v in values)).encode());self.code=code
            def wait(self,timeout=None):return self.code
            def poll(self):return self.code
            def kill(self):self.code=2
        for codes,expected in [([2],2),([10,0],0),([10,10,10],2)]:
            with self.subTest(codes=codes):
                cap=Capture(self.root/str(codes),START,END,publish=True);made=[]
                def launch(*args,**kwargs):
                    process=Process(len(made)+1,codes[len(made)]);made.append(process);return process
                with patch('scripts.rithmic_connection.time.sleep'),patch('scripts.rithmic_connection.time.monotonic',side_effect=(float(i) for i in range(10000))):
                    self.assertEqual(run(cap,'PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',self.root/'never-executed.exe',launch=launch),expected)
                self.assertEqual(len(made),len(codes));saved=(cap.root/'snapshot.json').read_text();self.assertNotIn('SYNTHETIC_PASSWORD',saved);self.assertNotIn('SYNTHETIC_USER',saved)
                if 10 in codes:self.assertIn('quiet-heartbeat',saved)
                self.assertTrue(all(b'SYNTHETIC_PASSWORD' in p.stdin.getvalue() for p in made)) # only fake private pipe, buffered close deliberately skipped

    def test_quiet_heartbeat_after_long_connected_session_is_not_startup_timeout(self):
        self.c.close();cap=Capture(self.root/'long-session',START,END,publish=True)
        class Process:
            stdin=io.BytesIO();stdout=io.BytesIO()
            def poll(self):return 10
            def wait(self,timeout=None):return 10
            def kill(self):raise AssertionError('Clean transient exit must not be killed')
        class Frames:
            def __init__(self,*args,**kwargs):self.values=iter([
                ('frame',frame(1,'status',dict(state='connected',reason='login-complete'),s='bridge')),
                ('frame',frame(2,'status',dict(state='reconnecting',reason='quiet-heartbeat'),s='bridge')),
                ('eof',None)])
            def put(self,*args,**kwargs):pass
            def get(self,*args,**kwargs):return next(self.values)
            def get_nowait(self):raise queue.Empty()
        with patch('scripts.rithmic_connection.queue.Queue',Frames),patch('scripts.rithmic_connection.time.monotonic',side_effect=[0,1,100,101]):
            self.assertEqual(run(cap,'PUBLIC','FAKE','FAKE',self.root/'fake.exe',launch=lambda *a,**k:Process(),retry_limit=0),2)
        v=json.loads((cap.root/'snapshot.json').read_text());self.assertEqual(v['reason'],'terminal-or-retry-limit');self.assertEqual(v['terminalReason'],'quiet-heartbeat')

    def test_broken_control_pipe_and_close_never_skip_owner_release_or_leak_errors(self):
        from contextlib import redirect_stdout
        import sqlite3
        self.c.close();cap=Capture(self.root/'pipe-failure',START,END,publish=True)
        class Sink(io.BytesIO):
            writes=0
            def write(self,data):
                self.writes+=1
                if self.writes>1:raise BrokenPipeError('PRIVATE_SENTINEL')
                return super().write(data)
            def close(self):super().close();raise BrokenPipeError('PRIVATE_SENTINEL')
        class Process:
            stdin=Sink();stdout=io.BytesIO()
            def poll(self):return 2
            def wait(self,timeout=None):return 2
            def kill(self):raise AssertionError('Exited child must not be killed')
        output=io.StringIO()
        with redirect_stdout(output):self.assertEqual(run(cap,'PUBLIC','PRIVATE_SENTINEL','PRIVATE_SENTINEL',self.root/'fake.exe',launch=lambda *a,**k:Process()),2)
        self.assertFalse(cap.owned);self.assertNotIn('PRIVATE_SENTINEL',output.getvalue());self.assertIn('pipe-closed',output.getvalue());self.assertIn('buffered-close-skipped',output.getvalue())
        io.BytesIO.close(Process.stdin)
        db=sqlite3.connect(cap.root/'events.sqlite');self.assertEqual(db.execute('SELECT count(*) FROM owners').fetchone()[0],0);db.close()
        other=Capture(self.root/'subsequent',START,END,publish=False)
        try:other.acquire()
        finally:other.close()

    def test_diagnostic_categories_are_allowlisted_not_arbitrary_exception_text(self):
        for error in [RuntimeError('PRIVATE_SENTINEL'),ValueError({'secret':'PRIVATE_SENTINEL'}),OSError('PRIVATE_SENTINEL')]:
            self.assertNotIn('PRIVATE_SENTINEL',failure_category(error))
        self.assertEqual(failure_category(ValueError('dbo-fields')),'dbo-fields')

    def test_fault_cleanup_never_writes_flushes_or_closes_blocked_buffered_pipe(self):
        from contextlib import redirect_stdout
        import threading,time,sqlite3
        self.c.close();cap=Capture(self.root/'blocked-cleanup',START,END,publish=False)
        release=threading.Event();called=[]
        class Sink(io.BytesIO):
            writes=0
            def write(self,data):
                self.writes+=1
                if self.writes>2:called.append('blocked-write');release.wait(3)
                return super().write(data)
            def flush(self):
                if self.writes>2:called.append('blocked-flush');release.wait(3)
            def close(self):called.append('blocked-close');release.wait(3)
        class Process:
            stdin=Sink();stdout=io.BytesIO(b'not-json\n');alive=True
            def poll(self):return None if self.alive else 2
            def kill(self):self.alive=False;called.append('owned-kill');release.set()
            def wait(self,timeout=None):
                self.assert_timeout=timeout
                if not release.wait(min(timeout or 3,3)):raise AssertionError('Owned kill must precede wait')
                return 2
        process=Process();before_threads={t.ident for t in threading.enumerate()};started=time.monotonic()
        with redirect_stdout(io.StringIO()):result=run(cap,'PUBLIC','FAKE','FAKE',self.root/'fake.exe',launch=lambda *a,**k:process)
        self.assertEqual(result,2);self.assertLess(time.monotonic()-started,1.5);self.assertEqual(called,['owned-kill']);self.assertFalse(cap.owned)
        db=sqlite3.connect(cap.root/'events.sqlite');self.assertEqual(db.execute('SELECT count(*) FROM owners').fetchone()[0],0);db.close()
        self.assertFalse(any(t.is_alive() and t.ident not in before_threads for t in threading.enumerate()))
        io.BytesIO.close(process.stdin)

    def test_control_pipe_independent_deadline_unblocks_only_owned_child(self):
        import threading,time
        released=threading.Event();killed=[]
        class Sink:
            def write(self,data):released.wait(2);raise BrokenPipeError()
            def flush(self):raise AssertionError('Unreachable')
        class Process:
            stdin=Sink()
            def poll(self):return None
            def kill(self):killed.append('owned');released.set()
        before={t.ident for t in threading.enumerate()};started=time.monotonic()
        with self.assertRaises(BrokenPipeError):write_control(Process(),b'STOP\n',timeout=.03)
        self.assertLess(time.monotonic()-started,.5);self.assertEqual(killed,['owned']);self.assertFalse(any(t.ident not in before for t in threading.enumerate()))
        chunks=[]
        class Partial:
            def write(self,data):chunks.append(bytes(data[:2]));return min(2,len(data))
        write_all(Partial(),b'FRAME\n');self.assertEqual(b''.join(chunks),b'FRAME\n')

    def test_terminal_and_reconnect_publication_failures_report_their_actual_stage(self):
        from contextlib import redirect_stdout
        self.c.close()
        for code,state,stage in [(2,'stopped','terminal-publication'),(10,'reconnecting','reconnect-publication')]:
            cap=Capture(self.root/('publish-'+str(code)),START,END,publish=False)
            original=cap.publish
            def publish(value=None,reason=None):
                if value==state:raise OSError('PRIVATE_SENTINEL')
                return original(value,reason)
            cap.publish=publish
            class Process:
                stdin=io.BytesIO();stdout=io.BytesIO()
                def poll(self):return code
                def wait(self,timeout=None):return code
                def kill(self):raise AssertionError('Already exited')
            output=io.StringIO()
            with redirect_stdout(output):self.assertEqual(run(cap,'PUBLIC','FAKE','FAKE',self.root/'fake.exe',launch=lambda *a,**k:Process()),2)
            self.assertEqual(cap.diagnostic['stage'],stage);self.assertEqual(cap.diagnostic['category'],'local-io');self.assertNotIn('PRIVATE_SENTINEL',output.getvalue());self.assertFalse(cap.owned)

    def test_transaction_fork_dbo_quote_and_history_changes_never_escape_failed_batch(self):
        self.feed(frame(1,'book_begin',dict(aggregated=False)),order(2,image=True),frame(3,'book_end',dict(rp=0)),frame(4,'quote',dict(side='bid',price=100,size=3,valid=True)),bar(5))
        before=self.c.projection.snapshot(now=END)
        with self.assertRaisesRegex(ValueError,'ipc-order-gap'):
            self.c.accept_many([order(6,size=9),frame(7,'quote',dict(side='bid',price=103,size=5,valid=True)),bar(8,start=START+60),trade(10)])
        self.assertEqual(self.c.projection.snapshot(now=END),before);self.assertEqual(len(self.c.store.events()),5)
        with patch.object(self.c.store,'flush',return_value=0):
            with self.assertRaises(RuntimeError):self.c.accept_many([order(6,size=9),frame(7,'quote',dict(side='bid',price=103,size=5,valid=True))])
        self.assertEqual(self.c.projection.snapshot(now=END),before);self.c.store.queue.clear()

    def test_sdk_cleanup_callback_and_local_child_cleanup_have_distinct_truthful_outcomes(self):
        from contextlib import redirect_stdout
        self.c.close()
        for sdk_cleanup in ['cleanup-returned','cleanup-incomplete']:
            expected=0 if sdk_cleanup=='cleanup-returned' else 2
            cap=Capture(self.root/sdk_cleanup,START,END,publish=True)
            values=[frame(1,'status',dict(state='stopped',reason='operator-stop'),s='bridge'),frame(2,'status',dict(state='stopped',reason=sdk_cleanup),s='bridge')]
            class Process:
                stdin=io.BytesIO();stdout=io.BytesIO((''.join(json.dumps(f)+'\n' for f in values)).encode())
                def poll(self):return expected
                def wait(self,timeout=None):return expected
                def kill(self):raise AssertionError('Already exited')
            with redirect_stdout(io.StringIO()):self.assertEqual(run(cap,'PUBLIC','FAKE','FAKE',self.root/'fake.exe',launch=lambda *a,**k:Process()),expected)
            value=json.loads((cap.root/'snapshot.json').read_text());self.assertEqual(value['cleanup'],sdk_cleanup)
            self.assertEqual(value['capture']['diagnostic']['cleanup'],'child-exited-and-pipes-closed');self.assertEqual(value['capture']['diagnostic']['childExit'],expected)
            self.assertFalse(cap.owned)

    def test_reconnect_resets_prior_child_cleanup_before_successor_pipe_failure(self):
        from contextlib import redirect_stdout
        self.c.close();cap=Capture(self.root/'reconnect-diagnostic',START,END,publish=True);observed=[];between=[]
        original_publish=cap.publish
        def publish(state=None,reason=None):
            if state=='reconnecting':between.append(dict(cap.diagnostic))
            return original_publish(state,reason)
        cap.publish=publish
        class First:
            stdin=io.BytesIO();stdout=io.BytesIO((json.dumps(frame(1,'status',dict(state='reconnecting',reason='disconnect'),s='bridge'))+'\n').encode())
            def poll(self):return 10
            def wait(self,timeout=None):return 10
            def kill(self):raise AssertionError('Exited first child')
        class FailingPipe(io.BytesIO):
            def write(self,data):raise BrokenPipeError('PRIVATE_SENTINEL')
        class Second:
            stdin=FailingPipe();stdout=io.BytesIO()
            def poll(self):return 2
            def wait(self,timeout=None):return 2
            def kill(self):raise AssertionError('Exited second child')
        def launch(*args,**kwargs):
            observed.append(dict(cap.diagnostic));return First() if len(observed)==1 else Second()
        output=io.StringIO()
        with redirect_stdout(output),patch('scripts.rithmic_connection.time.sleep'),patch('scripts.rithmic_connection.time.monotonic',side_effect=(float(i) for i in range(10000))):
            self.assertEqual(run(cap,'PUBLIC','FAKE','FAKE',self.root/'fake.exe',launch=launch),2)
        self.assertEqual(len(observed),2)
        self.assertEqual(between[0]['cleanup'],'child-exited-and-pipes-closed');self.assertEqual(between[0]['childExit'],10)
        for value in observed:self.assertEqual(value['cleanup'],'unverified');self.assertIsNone(value['childExit']);self.assertFalse(value['childLaunched']);self.assertNotIn('pipeClose',value)
        self.assertEqual(cap.diagnostic['category'],'pipe-closed');self.assertEqual(cap.diagnostic['cleanup'],'unverified');self.assertEqual(cap.diagnostic['pipeClose'],'buffered-close-skipped');self.assertFalse(cap.owned)
        self.assertNotIn('PRIVATE_SENTINEL',output.getvalue());io.BytesIO.close(Second.stdin)

    def test_bounded_two_contract_12000_image_burst_is_durable_ordered_and_reopenable(self):
        import threading,time
        values=[frame(1,'book_begin',dict(aggregated=False)),frame(2,'book_begin',dict(aggregated=False),s='ESZ6')]
        for i in range(12000):values.append(order(i+3,id=str(i),image=True,s='NQZ6' if i%2==0 else 'ESZ6',side='ask' if i%3==0 else 'bid',size=5))
        values.extend([frame(12003,'book_end',dict(rp=0)),frame(12004,'book_end',dict(rp=0),s='ESZ6'),frame(12005,'status',dict(state='connected',reason='login-complete'),s='bridge')])
        stream=io.BytesIO((''.join(json.dumps(f)+'\n' for f in values)).encode());pending=queue.Queue(maxsize=4096)
        reader=threading.Thread(target=read_frames,args=(stream,pending));reader.start();done=False;highwater=0;started=time.perf_counter()
        while not done:
            highwater=max(highwater,pending.qsize());kind,value=pending.get(timeout=3)
            self.assertNotEqual(kind,'error')
            if kind=='eof':break
            batch=[value]
            while len(batch)<128:
                try:k,v=pending.get_nowait()
                except queue.Empty:break
                self.assertNotEqual(k,'error')
                if k=='eof':done=True;break
                batch.append(v)
            self.c.accept_many(batch)
        reader.join(timeout=2);self.assertFalse(reader.is_alive());self.assertLessEqual(highwater,4096)
        self.assertEqual(self.c.projection.sequence,12005);self.assertEqual(self.c.store.db.execute('SELECT count(*) FROM events').fetchone()[0],12005)
        for b in self.c.projection.snapshot()['books'].values():self.assertEqual((b['state'],b['activeOrders'],b['bidVolume'],b['askVolume']),('ready',6000,20000,10000))
        self.c.close();self.c=Capture(self.root,START,END,publish=False);self.c.acquire()
        self.assertEqual(self.c.projection.sequence,12005);self.assertEqual(self.c.projection.snapshot()['books']['ESZ6']['askVolume'],10000)
        self.assertLess(time.perf_counter()-started,15) # generous bounded-test watchdog, not a live throughput guarantee


if __name__=='__main__':unittest.main()

import contextlib,io,queue,tempfile,unittest,threading,time,warnings,hashlib,json
from pathlib import Path
from unittest.mock import patch
from scripts import rithmic_conformance as con

class PublicPolicyTests(unittest.TestCase):
    def test_retired_start_never_reaches_config_prompt_log_reservation_or_child(self):
        # The preceding active-entrypoint fallback regression is preserved in
        # the Phase2 source archive. Retirement now refuses even earlier.
        for flags in ([],['--local-sdk-log'],['--local-sdk-log','--aux-connection-log']):
            with patch.object(con.sys,'argv',['conformance','start','--seconds','60','--config','does-not-exist',*flags]),patch.object(con,'configuration',side_effect=AssertionError('must not read config')),patch('builtins.input',side_effect=AssertionError('must not ask consent')),patch.object(con.getpass,'getpass',side_effect=AssertionError('must not prompt')),patch.object(con,'reserve_log_path',side_effect=AssertionError('must not reserve logs')),patch.object(con,'run',side_effect=AssertionError('must not launch')),contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(con.main(),2)
    def config(self):
        return '\n'.join(k+'='+v for k,v in dict(con.EXPECTED,Exchange='CME',Symbol='NQZ6',ConfigurationSource='synthetic public Test metadata').items())
    def test_test_only_config_acceptance_and_wrong_environment_refusal(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'public.config';p.write_text(self.config());self.assertEqual(con.configuration(p)[1]['DomainName'],'rithmic_uat_dmz_domain')
            p.write_text(self.config().replace('rithmic_uat_dmz_domain','paper_domain'))
            with self.assertRaises(ValueError):con.configuration(p)
    def test_changed_constructor_endpoint_refused(self):
        with tempfile.TemporaryDirectory() as tmp:
            p=Path(tmp)/'public.config';p.write_text(self.config().replace(':64100',':64101'))
            with self.assertRaises(ValueError):con.configuration(p)
    def test_disclosure_states_ts_slot_and_no_recorder_and_finite_stop(self):
        out=io.StringIO()
        with contextlib.redirect_stdout(out):con.disclose(con.EXPECTED,1800)
        for expected in ['TS login_agent_opc','orders-session slot','1800 seconds','Ctrl+C','No order/account API calls','No subscriptions','No conformance approval']:
            self.assertIn(expected,out.getvalue())
    def test_actual_sdk_call_is_ts_only_and_worker_has_no_account_order_or_data_calls(self):
        worker=(con.ROOT/'scripts/rithmic_bridge/ConformanceWorker.cs').read_text()
        self.assertIn('engine.login(c,"","","","","",user,password,"login_agent_opc","","","","","")',worker)
        lifecycle=(con.ROOT/'scripts/rithmic_bridge/ConformanceLifecycle.cs').read_text()
        self.assertIn('connection=="TradingSystem"&&Reason==null',lifecycle)
        import re
        self.assertEqual(set(re.findall(r'engine\.([A-Za-z]+)\(',worker)),{'login','logout','shutdown'})
        self.assertIn('AppName="kehi:TradeDesk.RithmicBridge"',worker)
        self.assertEqual(worker.count('new REngine('),1);self.assertEqual(worker.count('engine.login('),1)
        self.assertLess(worker.index('BeginLogin()'),worker.index('engine.login('));self.assertIn('TickLogin()',worker)
        bootstrap=(con.ROOT/'scripts/rithmic_bridge/ConformanceBootstrap.cs').read_text()
        self.assertIn('seconds<60||seconds>3600',bootstrap);self.assertIn('rithmic_uat_dmz_domain',bootstrap)
        self.assertNotIn('com.omnesys.rapi',bootstrap)
    def test_reader_rejects_arbitrary_sdk_or_credential_text(self):
        q=queue.Queue(64);con.reader(io.BytesIO(b'not-an-allowed-status\n'),q)
        self.assertEqual(q.get(),('error',None))
    def test_reader_rejects_unbounded_line(self):
        q=queue.Queue(64);con.reader(io.BytesIO(b'x'*140+b'\n'),q)
        self.assertEqual(q.get(),('error',None))
    def test_reader_accepts_ordered_sanitized_diagnostics(self):
        lines=['diagnostic|1|login|session|ConnectionBroken|TradingSystem|7','diagnostic|2|cleanup|session|ConnectionClosed|TradingSystem|0']
        q=queue.Queue(64);con.reader(io.BytesIO(('\n'.join(lines)+'\n').encode()),q)
        self.assertEqual([q.get(),q.get(),q.get()],[('diagnostic',lines[0]),('diagnostic',lines[1]),('eof',None)])
    def test_reader_refuses_secret_text_sequence_gaps_unknown_fields_and_invalid_numeric_code(self):
        valid='diagnostic|1|login|session|ConnectionBroken|TradingSystem|7'
        for invalid in [valid+'|SYNTHETIC_SECRET',valid.replace('|1|','|2|'),valid.replace('|login|','|SYNTHETIC_SECRET|'),valid.replace('|TradingSystem|','|SYNTHETIC_SECRET|'),valid.replace('|7','|2147483648')]:
            q=queue.Queue(64);con.reader(io.BytesIO((invalid+'\n').encode()),q);self.assertEqual(q.get(),('error',None))
    def test_reader_refuses_duplicate_diagnostic_ordinal(self):
        line=b'diagnostic|1|login|session|ConnectionBroken|TradingSystem|7\n'
        q=queue.Queue(64);con.reader(io.BytesIO(line+line),q);self.assertEqual(q.get()[0],'diagnostic');self.assertEqual(q.get(),('error',None))
    def test_reader_accepts_only_literal_transport_categories_and_mapped_codes(self):
        line=b'transport|1|login-wait|session|socket-refused|10061\n'
        q=queue.Queue(64);con.reader(io.BytesIO(line),q);self.assertEqual(q.get(),('transport',line.decode().strip()))
        for invalid in [line.replace(b'10061',b'123456'),line.replace(b'socket-refused',b'SYNTHETIC_PASSWORD'),line.replace(b'|1|',b'|17|'),line.replace(b'|1|',b'|2|'),line.replace(b'\n',b'|SYNTHETIC_ACCOUNT\n')]:
            q=queue.Queue(64);con.reader(io.BytesIO(invalid),q);self.assertEqual(q.get(),('error',None))
    def test_sdk_log_default_is_off_and_sdk_trace_remains_off(self):
        worker=(con.ROOT/'scripts/rithmic_bridge/ConformanceWorker.cs').read_text()
        self.assertIn('LogFilePath=logPath,UseTraceSource=false',worker);self.assertNotIn('TraceSource(',worker)
        bootstrap=(con.ROOT/'scripts/rithmic_bridge/ConformanceBootstrap.cs').read_text()
        self.assertIn('string logPath=null',bootstrap);self.assertIn('LogPolicy.Validate',bootstrap)
        classifier=(con.ROOT/'scripts/rithmic_bridge/ConformanceTransport.cs').read_text()
        self.assertIn('MaxMessage=2048',classifier);self.assertNotIn('Console.',classifier);self.assertNotIn('System.IO',classifier)
    def test_transport_diagnostics_do_not_turn_failure_into_success(self):
        child=FakeChild(b'connecting\ndiagnostic|1|login-wait|session|ConnectionBroken|TradingSystem|0\ntransport|1|login-wait|session|tls-handshake|0\ndisconnect\ncleanup-returned\n',2);out=io.StringIO()
        with contextlib.redirect_stdout(out):result=con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child)
        self.assertEqual(result,2);self.assertIn('tls-handshake|0',out.getvalue());self.assertNotIn('SYNTHETIC_',out.getvalue())

class FakeChild:
    def __init__(self,status,code):
        self.stdin=io.BytesIO();self.stdout=io.BytesIO(status);self.code=code;self.killed=False
    def poll(self):return None
    def wait(self,timeout):return self.code
    def kill(self):self.killed=True

class StalledExitChild(FakeChild):
    def wait(self,timeout):
        if not self.killed:raise con.subprocess.TimeoutExpired('synthetic-child',timeout)
        return -9

class LocalLogTests(unittest.TestCase):
    def test_plan_local_log_is_disclosure_only_and_never_reserves_or_launches(self):
        out=io.StringIO()
        with patch.object(con.sys,'argv',['conformance','plan','--seconds','60','--local-sdk-log']),patch.object(con,'configuration',return_value=('PUBLIC',con.EXPECTED)),patch.object(con,'reserve_log_path') as reserve,patch.object(con,'run') as launch,contextlib.redirect_stdout(out):
            self.assertEqual(con.main(),0);reserve.assert_not_called();launch.assert_not_called()
        self.assertIn('may include credentials',out.getvalue());self.assertIn('No automatic upload',out.getvalue())
    def test_long_logged_mode_refused_before_credentials_or_launch(self):
        with patch.object(con.sys,'argv',['conformance','start','--seconds','1800','--local-sdk-log']),patch.object(con.getpass,'getpass') as prompt,patch.object(con,'run') as launch,contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):con.main()
            prompt.assert_not_called();launch.assert_not_called()
    def test_raw_logging_refusal_prevents_directory_credentials_and_launch(self):
        with patch.object(con.sys,'argv',['conformance','start','--seconds','60','--local-sdk-log']),patch.object(con,'configuration',return_value=('PUBLIC',con.EXPECTED)),patch.object(con,'disclose'),patch.object(con.sys.stdin,'isatty',return_value=True),patch.object(con.sys.stdout,'isatty',return_value=True),patch.object(Path,'read_bytes',return_value=b'synthetic-sdk'),patch.object(con,'SDK_HASH',hashlib.sha256(b'synthetic-sdk').hexdigest().upper()),patch('builtins.input',side_effect=['TEST TS IDLE','NO']),patch.object(con.getpass,'getpass') as prompt,patch.object(con,'reserve_log_path') as reserve,patch.object(con,'run') as launch:
            self.assertEqual(con.main(),2);prompt.assert_not_called();reserve.assert_not_called();launch.assert_not_called()
    def test_fresh_path_does_not_touch_existing_capture_and_nonempty_path_refused(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(con,'LOG_ROOT',Path(tmp)/'diagnostics'):
            first=con.reserve_log_path();self.assertEqual(con.validate_log_path(first,60),first)
            marker=first.parent/'rapi.000';marker.write_text('SYNTHETIC_PREVIOUS_CAPTURE')
            second=con.reserve_log_path();self.assertNotEqual(first,second);self.assertEqual(marker.read_text(),'SYNTHETIC_PREVIOUS_CAPTURE')
            with self.assertRaises(ValueError):con.validate_log_path(first,60)
            with self.assertRaises(ValueError):con.validate_log_path(second,1800)
            with self.assertRaises(ValueError):con.validate_log_path(second.parent/'other',60)
            with self.assertRaises(ValueError):con.validate_log_path(Path(tmp)/'outside'/'rapi',60)
    def test_default_private_request_contains_no_logging_field(self):
        child=FakeChild(b'test-ts-login-complete\nlifetime-complete\ncleanup-returned\n',0);sent=[];original=con.bounded_write
        def send(process,data,*a,**k):sent.append(bytes(data));return original(process,data,*a,**k)
        with patch.object(con,'bounded_write',side_effect=send),contextlib.redirect_stdout(io.StringIO()):
            self.assertEqual(con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child),0)
        request=json.loads(sent[0]);self.assertNotIn('sdkLogPath',request);self.assertEqual(request['authorize'],'test-ts-idle-foreground-confirmed')
    def test_opt_in_path_sent_only_in_private_request_with_separate_authorization(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(con,'LOG_ROOT',Path(tmp)/'diagnostics'):
            path=con.reserve_log_path();child=FakeChild(b'connecting\ndisconnect\ncleanup-returned\n',2);sent=[];out=io.StringIO();launches=[];original=con.bounded_write
            def send(process,data,*a,**k):sent.append(bytes(data));return original(process,data,*a,**k)
            def launch(argv,**kw):launches.append((argv,kw));return child
            with patch.object(con,'bounded_write',side_effect=send),contextlib.redirect_stdout(out):
                self.assertEqual(con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=launch,sdk_log_path=path),2)
            request=json.loads(sent[0]);self.assertEqual(request['sdkLogPath'],str(path));self.assertEqual(request['authorize'],'test-ts-idle-local-log-foreground-confirmed')
            self.assertEqual(len(launches),1);self.assertEqual(launches[0][0],[str(con.BIN/'TradeDesk.RithmicConformance.exe'),'--stdio']);self.assertNotIn('SYNTHETIC_',out.getvalue());self.assertEqual(list(path.parent.iterdir()),[])
    def test_occupied_capture_refused_before_launch(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(con,'LOG_ROOT',Path(tmp)/'diagnostics'):
            path=con.reserve_log_path();(path.parent/'rapi.000').write_text('SYNTHETIC_PREVIOUS_CAPTURE')
            with contextlib.redirect_stdout(io.StringIO()),patch.object(con.subprocess,'Popen') as launch:
                self.assertEqual(con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=launch,sdk_log_path=path),2);launch.assert_not_called()
    def test_inherited_aux_flag_is_removed_case_insensitively_without_parent_change(self):
        public={con.AUX_ENV:'sticky',con.AUX_ENV.lower():'sticky-lower','PUBLIC_FIXTURE':'keep'}
        with patch.dict(con.os.environ,public,clear=True):
            before=dict(con.os.environ);off=con.child_environment(False);on=con.child_environment(True)
            self.assertFalse(any(k.upper()==con.AUX_ENV for k in off));self.assertEqual(off['PUBLIC_FIXTURE'],'keep')
            self.assertEqual([v for k,v in on.items() if k.upper()==con.AUX_ENV],['yes']);self.assertEqual(dict(con.os.environ),before)
    def test_aux_requires_local_capture_and_never_launches_without_it(self):
        with patch.object(con.sys,'argv',['conformance','start','--seconds','60','--aux-connection-log']),patch.object(con.getpass,'getpass') as prompt,patch.object(con,'run') as launch,contextlib.redirect_stderr(io.StringIO()):
            with self.assertRaises(SystemExit):con.main()
            prompt.assert_not_called();launch.assert_not_called()
        with contextlib.redirect_stdout(io.StringIO()):
            launch=unittest.mock.Mock();self.assertEqual(con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=launch,aux_connection_log=True),2);launch.assert_not_called()
    def test_aux_refusal_stops_before_reservation_credentials_and_child(self):
        with patch.object(con.sys,'argv',['conformance','start','--seconds','60','--local-sdk-log','--aux-connection-log']),patch.object(con,'configuration',return_value=('PUBLIC',con.EXPECTED)),patch.object(con,'disclose'),patch.object(con.sys.stdin,'isatty',return_value=True),patch.object(con.sys.stdout,'isatty',return_value=True),patch.object(Path,'read_bytes',return_value=b'synthetic-sdk'),patch.object(con,'SDK_HASH',hashlib.sha256(b'synthetic-sdk').hexdigest().upper()),patch('builtins.input',side_effect=['TEST TS IDLE','LOCAL SDK LOG','NO']),patch.object(con.getpass,'getpass') as prompt,patch.object(con,'reserve_log_path') as reserve,patch.object(con,'run') as launch:
            self.assertEqual(con.main(),2);prompt.assert_not_called();reserve.assert_not_called();launch.assert_not_called()
    def test_aux_request_and_child_only_environment_are_explicit_with_one_launch(self):
        with tempfile.TemporaryDirectory() as tmp,patch.object(con,'LOG_ROOT',Path(tmp)/'diagnostics'),patch.dict(con.os.environ,{con.AUX_ENV:'no','PUBLIC_FIXTURE':'keep'},clear=True):
            path=con.reserve_log_path();child=FakeChild(b'login-timeout\ncleanup-returned\n',2);sent=[];launches=[];original=con.bounded_write
            def send(process,data,*a,**k):sent.append(bytes(data));return original(process,data,*a,**k)
            def launch(argv,**kw):launches.append((argv,kw));return child
            with patch.object(con,'bounded_write',side_effect=send),contextlib.redirect_stdout(io.StringIO()):
                self.assertEqual(con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=launch,sdk_log_path=path,aux_connection_log=True),2)
            self.assertEqual(len(launches),1);self.assertEqual(launches[0][1]['env'][con.AUX_ENV],'yes');self.assertEqual(con.os.environ[con.AUX_ENV],'no')
            request=json.loads(sent[0]);self.assertIs(request['auxConnectionLog'],True);self.assertEqual(request['authorize'],'test-ts-idle-aux-local-log-foreground-confirmed')
            self.assertEqual(launches[0][0],[str(con.BIN/'TradeDesk.RithmicConformance.exe'),'--stdio']);self.assertEqual(list(path.parent.iterdir()),[])
    def test_aux_bootstrap_set_precedes_sdk_load_and_defaults_clear(self):
        text=(con.ROOT/'scripts/rithmic_bridge/ConformanceBootstrap.cs').read_text()
        self.assertIn('auxiliary?"yes":null',text);self.assertLess(text.index('Environment.SetEnvironmentVariable'),text.index('Assembly.LoadFrom'))
        self.assertIn('auxiliary&&(!logging',text);self.assertIn('auxiliary?8:logging?7:6',text)
    def test_aux_plan_discloses_extra_sensitive_suffix_without_capture(self):
        out=io.StringIO()
        with patch.object(con.sys,'argv',['conformance','plan','--seconds','60','--local-sdk-log','--aux-connection-log']),patch.object(con,'configuration',return_value=('PUBLIC',con.EXPECTED)),patch.object(con,'reserve_log_path') as reserve,patch.object(con,'run') as launch,contextlib.redirect_stdout(out):
            self.assertEqual(con.main(),0);reserve.assert_not_called();launch.assert_not_called()
        self.assertIn('RAPI_ENABLE_AUX_CONNECTION_LOG=yes',out.getvalue());self.assertIn('.aux-suffix',out.getvalue())

class StalledPipe:
    def __init__(self,marker):self.marker=marker;self.release=threading.Event();self.calls=[];self.close_called=False
    def write(self,data):
        data=bytes(data);self.calls.append(data)
        if self.marker in data:
            self.release.wait();raise BrokenPipeError('synthetic stalled child')
        return len(data)
    def close(self):self.close_called=True;raise AssertionError('unsafe buffered/fake close invoked')

class PipeChild(FakeChild):
    def __init__(self,marker,status=b'connecting\ntest-ts-login-complete\ncleanup-returned\n'):
        super().__init__(status,2);self.stdin=StalledPipe(marker);self.kill_count=0
    def poll(self):return -9 if self.killed else None
    def kill(self):self.killed=True;self.kill_count+=1;self.stdin.release.set()
    def wait(self,timeout):return -9 if self.killed else self.code

class LifecycleTests(unittest.TestCase):
    def test_supervisor_allows_constructor_time_then_initial_sdk_recovery_within_login_bound(self):
        frames=b'connecting\ntest-ts-login-starting\ndiagnostic|1|login-wait|session|ConnectionBroken|TradingSystem|0\ndiagnostic|2|login-wait|session|ConnectionOpened|TradingSystem|0\ntest-ts-login-complete\nlifetime-complete\ncleanup-returned\n'
        child=FakeChild(frames,0);times=iter([0,25,26,32,37,40,41,42,43]);out=io.StringIO()
        with contextlib.redirect_stdout(out):result=con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child,clock=lambda:next(times))
        self.assertEqual(result,0)
    def test_duplicate_login_start_or_broken_does_not_renew_parent_bound(self):
        frames=b'connecting\ntest-ts-login-starting\ndiagnostic|1|login-wait|session|ConnectionBroken|TradingSystem|0\ntest-ts-login-starting\ntest-ts-login-complete\ncleanup-returned\n'
        child=FakeChild(frames,0);times=iter([0,0,1,10,19,22,23,24]);out=io.StringIO()
        with contextlib.redirect_stdout(out):result=con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child,clock=lambda:next(times))
        self.assertEqual(result,2);self.assertIn('late-login-status-refused',out.getvalue());self.assertNotIn('Conformance: test-ts-login-complete',out.getvalue())
    def stalled_run(self,marker,clock=None,status=None):
        child=PipeChild(marker,**({'status':status} if status is not None else {}));out=io.StringIO();started=time.monotonic()
        with patch.object(con,'IO_TIMEOUT',.03),contextlib.redirect_stdout(out):
            result=con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child,**({'clock':clock} if clock else {}))
        self.assertEqual(result,2);self.assertTrue(child.killed);self.assertFalse(child.stdin.close_called)
        self.assertLess(time.monotonic()-started,1.5);self.assertIn('local cleanup: unverified',out.getvalue())
        self.assertNotIn('SYNTHETIC_',out.getvalue());return child
    def test_stalled_initial_private_write_has_independent_owned_child_deadline(self):
        self.stalled_run(b'foreground-confirmed')
    def test_stalled_heartbeat_is_bounded(self):
        ticks=iter([0,1,1,1]);self.stalled_run(b'HEARTBEAT',clock=lambda:next(ticks))
    def test_stalled_deadline_stop_is_bounded(self):
        ticks=iter([0,1000,1000,1000]);self.stalled_run(b'STOP',clock=lambda:next(ticks))
    def test_stalled_ctrl_c_stop_is_bounded(self):
        calls=[]
        def clock():
            calls.append(1)
            if len(calls)==2:raise KeyboardInterrupt()
            return 0
        self.stalled_run(b'STOP',clock=clock)
    def test_stalled_status_fault_stop_is_bounded(self):
        self.stalled_run(b'STOP',status=b'invalid-status\n')
    def test_stalled_finally_stop_is_bounded(self):
        calls=[]
        def clock():
            calls.append(1)
            if len(calls)>1:raise RuntimeError('synthetic owner fault')
            return 0
        self.stalled_run(b'STOP',clock=clock)
    def test_writer_timeout_returns_even_if_child_kill_does_not_unblock_pipe(self):
        child=PipeChild(b'STOP');child.kill=lambda:setattr(child,'killed',True)
        started=time.monotonic()
        try:
            with self.assertRaises(TimeoutError):con.bounded_write(child,b'STOP\n',timeout=.03)
            self.assertTrue(child.killed);self.assertLess(time.monotonic()-started,.8)
        finally:child.stdin.release.set()
    def test_active_reader_withholds_local_cleanup_and_success(self):
        release=threading.Event();done=threading.Event();child=FakeChild(b'',0);out=io.StringIO()
        def delayed_reader(stream,target):
            try:
                for state in ['test-ts-login-complete','cleanup-returned']:target.put(('state',state))
                target.put(('eof',None));release.wait()
            finally:done.set()
        try:
            with patch.object(con,'reader',side_effect=delayed_reader),patch.object(con,'READER_JOIN_TIMEOUT',.03),contextlib.redirect_stdout(out):
                result=con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child)
            self.assertEqual(result,2);self.assertIn('local cleanup: unverified',out.getvalue())
        finally:release.set();self.assertTrue(done.wait(1))
    def run_child(self,status,code):
        child=FakeChild(status,code);out=io.StringIO()
        # Simulated child exits when wait is called; no SDK/real process.
        with contextlib.redirect_stdout(out):result=con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child)
        return result,out.getvalue()
    def test_success_requires_confirmed_ts_login_clean_exit_and_cleanup(self):
        result,out=self.run_child(b'connecting\ntest-ts-login-complete\nlifetime-complete\ncleanup-returned\n',0)
        self.assertEqual(result,0);self.assertIn('SDK cleanup: returned',out)
        self.assertNotIn('SYNTHETIC_',out)
    def test_missing_login_is_not_success(self):
        self.assertEqual(self.run_child(b'cleanup-returned\n',0)[0],2)
    def test_cleanup_missing_or_failure_exit_is_not_success(self):
        self.assertEqual(self.run_child(b'test-ts-login-complete\nlifetime-complete\n',0)[0],2)
        self.assertEqual(self.run_child(b'test-ts-login-complete\nforced-logout\ncleanup-returned\n',2)[0],2)
    def test_supervisor_deadline_cannot_report_success_even_if_child_returns_zero(self):
        child=FakeChild(b'test-ts-login-complete\ncleanup-returned\n',0)
        times=iter([0,1000,1000,1000,1000])
        with contextlib.redirect_stdout(io.StringIO()):
            result=con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child,clock=lambda:next(times))
        self.assertEqual(result,2)
    def test_forced_child_exit_invalidates_cleanup_claim(self):
        child=StalledExitChild(b'test-ts-login-complete\ncleanup-returned\n',0);out=io.StringIO()
        with contextlib.redirect_stdout(out):
            result=con.run('PUBLIC','SYNTHETIC_USER','SYNTHETIC_PASSWORD',60,popen=lambda *a,**k:child)
        self.assertEqual(result,2);self.assertTrue(child.killed);self.assertIn('SDK cleanup: unverified',out.getvalue())

if __name__=='__main__':unittest.main()

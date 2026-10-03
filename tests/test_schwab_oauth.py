import json
import unittest
from datetime import datetime,timezone
from unittest.mock import patch
from urllib.parse import parse_qs
from engine.schwab_auth import NEW_SERVICE,TOKEN_ENTRY
from engine.schwab_oauth import (AuthFailure,validate_config,callback_code,
    normalized_token,bootstrap,renew,token_post,TOKEN_URL,RejectRedirect)

CONFIG=dict(client_id='mock-client',client_secret='mock-secret',redirect_uri='https://127.0.0.1:8182/callback',scopes='')
STATE='mock-state-abcdefghijklmnopqrstuvwxyz'
CALLBACK=CONFIG['redirect_uri']+'?code=mock-code%40&state='+STATE
NOW=datetime(2026,10,3,20,tzinfo=timezone.utc)
RESPONSE=dict(access_token='mock-access',refresh_token='mock-refresh',expires_in=1800,token_type='Bearer')
class Store:
    def __init__(self):self.values={};self.writes=[]
    def get_password(self,service,entry):
        assert service==NEW_SERVICE
        return self.values.get(entry)
    def set_password(self,service,entry,value):
        assert service==NEW_SERVICE
        self.values[entry]=value;self.writes.append(entry)
class OAuthTests(unittest.TestCase):
    def test_bootstrap_exact_exchange_and_owned_storage(self):
        store=Store();calls=[]
        def post(config,form):calls.append((config,form));return RESPONSE
        result=bootstrap(CONFIG,CALLBACK,STATE,store,post,NOW)
        self.assertEqual(calls,[(CONFIG,{'grant_type':'authorization_code','code':'mock-code@','redirect_uri':CONFIG['redirect_uri']})])
        self.assertEqual(store.writes,[TOKEN_ENTRY])
        self.assertEqual(result['expiresAt'],'2026-10-03T20:30:00+00:00')
        self.assertEqual(json.loads(store.values[TOKEN_ENTRY])['refresh_token'],'mock-refresh')
    def test_renew_rotated_and_omitted_refresh(self):
        store=Store();bootstrap(CONFIG,CALLBACK,STATE,store,lambda *_:RESPONSE,NOW)
        calls=[]
        def post(c,f):calls.append(f);return {**RESPONSE,'refresh_token':'mock-new-refresh'}
        renew(store,post,NOW)
        self.assertEqual(calls,[{'grant_type':'refresh_token','refresh_token':'mock-refresh'}])
        self.assertEqual(json.loads(store.values[TOKEN_ENTRY])['refresh_token'],'mock-new-refresh')
        renew(store,lambda *_:{k:v for k,v in RESPONSE.items() if k!='refresh_token'},NOW)
        self.assertEqual(json.loads(store.values[TOKEN_ENTRY])['refresh_token'],'mock-new-refresh')
    def test_callback_identity_state_duplicates_errors(self):
        for returned in [CALLBACK.replace('8182','8183'),CALLBACK.replace('https:','http:'),CALLBACK+'&code=second',CALLBACK+'&state=second',CALLBACK.replace(STATE,'bad'),CALLBACK+'&error=denied',CALLBACK+'#fragment',CALLBACK.replace('/callback','/else')]:
            with self.subTest(returned=returned),self.assertRaises(AuthFailure):callback_code(returned,CONFIG['redirect_uri'],STATE)
    def test_config_refuses_external_callbacks_and_malformed_clients(self):
        for uri in ['https://example.com/callback','http://127.0.0.1:8182/callback','https://user@127.0.0.1/callback','https://127.0.0.1/callback?x=1','https://127.0.0.1:bad/callback']:
            with self.subTest(uri=uri),self.assertRaises(AuthFailure):validate_config({**CONFIG,'redirect_uri':uri})
        with self.assertRaises(AuthFailure):validate_config({**CONFIG,'client_id':'colon:id'})
    def test_failed_exchange_and_invalid_token_leave_storage_unchanged(self):
        store=Store();bootstrap(CONFIG,CALLBACK,STATE,store,lambda *_:RESPONSE,NOW);before=dict(store.values)
        for reply in [{**RESPONSE,'expires_in':True},{**RESPONSE,'expires_in':float('nan')},{**RESPONSE,'access_token':''},{**RESPONSE,'token_type':None},{**RESPONSE,'token_type':'wrong'},{**RESPONSE,'refresh_token':5}]:
            with self.subTest(reply=reply),self.assertRaises(AuthFailure):renew(store,lambda *_:reply,NOW)
            self.assertEqual(store.values,before)
        def failed(*_):raise AuthFailure('token-http-refused')
        with self.assertRaises(AuthFailure):renew(store,failed,NOW)
        self.assertEqual(store.values,before)
    def test_transport_endpoint_form_cap_and_no_redirect_proxy(self):
        class Response:
            status=200
            def __enter__(self):return self
            def __exit__(self,*_):pass
            def read(self,size):self.size=size;return json.dumps(RESPONSE).encode()
        class Opener:
            def open(self,request,timeout):self.request=request;self.timeout=timeout;return Response()
        opener=Opener()
        with patch('engine.schwab_oauth.urllib.request.build_opener',return_value=opener) as build:
            self.assertEqual(token_post(CONFIG,{'grant_type':'refresh_token','refresh_token':'mock-r'}),RESPONSE)
        self.assertEqual(opener.request.full_url,TOKEN_URL);self.assertEqual(opener.timeout,20)
        self.assertEqual(opener.request.get_header('Authorization'),'Basic bW9jay1jbGllbnQ6bW9jay1zZWNyZXQ=')
        self.assertEqual(parse_qs(opener.request.data.decode()),{'grant_type':['refresh_token'],'refresh_token':['mock-r']})
        self.assertEqual(build.call_args.args[0].proxies,{})
        with self.assertRaises(AuthFailure):RejectRedirect().redirect_request(None,None,302,'',{},'https://example.com')
    def test_cli_gate_no_credential_network_or_browser_actions(self):
        from scripts import schwab_auth
        with patch('sys.argv',['schwab_auth.py','bootstrap']),patch.object(schwab_auth,'windows_store') as store,patch('builtins.print'):
            self.assertEqual(schwab_auth.main(),2);store.assert_not_called()

    def test_explicit_scope_mismatch_no_persistence(self):
        store=Store()
        with self.assertRaises(AuthFailure):
            bootstrap({**CONFIG,'scopes':'market'},CALLBACK,STATE,store,lambda *_:RESPONSE,NOW)
        self.assertEqual(store.values,{})
        bootstrap({**CONFIG,'scopes':'market'},CALLBACK,STATE,store,lambda *_:{**RESPONSE,'scope':'market'},NOW)
        before=dict(store.values)
        with self.assertRaises(AuthFailure):renew(store,lambda *_:{**RESPONSE,'scope':'market extra'},NOW)
        self.assertEqual(store.values,before)

    def test_cli_bootstrap_hidden_handoff_with_mocked_exchange(self):
        import contextlib,io,tempfile
        from scripts import schwab_auth
        store=Store();printed=io.StringIO()
        def returned(prompt):
            text=printed.getvalue()
            line=next(x for x in text.splitlines() if x.startswith('https://api.schwabapi.com/'))
            from urllib.parse import urlsplit,parse_qs
            parameters=parse_qs(urlsplit(line).query);state=parameters['state'][0]
            return parameters['redirect_uri'][0]+'?code=mock-code&state='+state
        values=iter(['mock-client','mock-secret'])
        def hidden(prompt):return returned(prompt) if 'callback' in prompt else next(values)
        def exchange(config,callback,state,credential_store):
            return bootstrap(config,callback,state,credential_store,lambda *_:RESPONSE,NOW)
        with tempfile.TemporaryDirectory() as directory,patch.object(schwab_auth,'ROOT',__import__('pathlib').Path(directory)),patch.object(schwab_auth,'windows_store',return_value=store),patch.object(schwab_auth,'bootstrap',side_effect=exchange),patch.object(schwab_auth,'hidden_input',side_effect=hidden),patch('builtins.input',side_effect=['MARKET-DATA-CALLS-ONLY','']),patch('sys.argv',['auth','bootstrap','--approved']),contextlib.redirect_stdout(printed):
            self.assertEqual(schwab_auth.main(),0)
        for secret in ('mock-secret','mock-code','mock-access','mock-refresh'):
            self.assertNotIn(secret,printed.getvalue())
        self.assertEqual(store.writes,[TOKEN_ENTRY])

    def test_overlarge_secret_response_refused_before_writes(self):
        store=Store()
        with self.assertRaises(AuthFailure):bootstrap(CONFIG,CALLBACK,STATE,store,lambda *_:{**RESPONSE,'access_token':'x'*3000},NOW)
        self.assertEqual(store.values,{})

    def test_partial_client_change_cannot_send_mismatched_refresh(self):
        store=Store();bootstrap(CONFIG,CALLBACK,STATE,store,lambda *_:RESPONSE,NOW)
        token=json.loads(store.values[TOKEN_ENTRY]);token['client_config']['client_id']='different-client';store.values[TOKEN_ENTRY]=json.dumps(token)
        post=__import__('unittest.mock',fromlist=['Mock']).Mock()
        with self.assertRaises(AuthFailure):renew(store,post,NOW)
        post.assert_not_called()

    def test_hidden_input_refuses_redirected_stdio_before_read(self):
        from scripts import schwab_auth
        for which in ('stdin','stdout'):
            with patch.object(schwab_auth.sys.stdin,'isatty',return_value=which!='stdin'),patch.object(schwab_auth.sys.stdout,'isatty',return_value=which!='stdout'),patch.object(schwab_auth.getpass,'getpass') as hidden:
                with self.assertRaises(RuntimeError):schwab_auth.hidden_input('hidden: ')
                hidden.assert_not_called()

    def test_getpass_warning_raises_before_fallback_read(self):
        from scripts import schwab_auth
        import warnings,getpass
        fallback=__import__('unittest.mock',fromlist=['Mock']).Mock()
        def unavailable(prompt):
            warnings.warn('hidden input unavailable',getpass.GetPassWarning)
            return fallback()
        with patch.object(schwab_auth.sys.stdin,'isatty',return_value=True),patch.object(schwab_auth.sys.stdout,'isatty',return_value=True),patch.object(schwab_auth.getpass,'getpass',side_effect=unavailable):
            with self.assertRaises(getpass.GetPassWarning):schwab_auth.hidden_input('hidden: ')
        fallback.assert_not_called()

    def test_single_bundle_write_failure_keeps_pair_and_retry_replaces_pair(self):
        from engine.schwab_oauth import read_owned_token
        store=Store();bootstrap(CONFIG,CALLBACK,STATE,store,lambda *_:RESPONSE,NOW)
        before=dict(store.values);original=store.set_password
        with patch.object(store,'set_password',side_effect=OSError('synthetic-write-failure')):
            with self.assertRaises(OSError):bootstrap({**CONFIG,'client_id':'replacement-client'},CALLBACK,STATE,store,lambda *_:{**RESPONSE,'access_token':'replacement-access'},NOW)
            with self.assertRaises(OSError):renew(store,lambda *_:{**RESPONSE,'refresh_token':'replacement-refresh'},NOW)
        self.assertEqual(store.values,before)
        self.assertEqual(read_owned_token(store)['client_config'],CONFIG)
        bootstrap({**CONFIG,'client_id':'replacement-client'},CALLBACK,STATE,store,lambda *_:{**RESPONSE,'access_token':'replacement-access'},NOW)
        pair=read_owned_token(store)
        self.assertEqual(pair['client_config']['client_id'],'replacement-client')
        self.assertEqual(pair['access_token'],'replacement-access')
        self.assertEqual(set(store.values),{TOKEN_ENTRY})
        self.assertEqual(store.writes,[TOKEN_ENTRY,TOKEN_ENTRY])

    def test_all_consumers_reject_old_unbound_token_before_rest_client(self):
        import contextlib,io,tempfile
        from pathlib import Path
        from scripts import capture_schwab,schwab_probe
        old=Store();old.values[TOKEN_ENTRY]=json.dumps({'access_token':'old-mock-access','expires_at':'2099-01-01T00:00:00+00:00'})
        for module in (capture_schwab,schwab_probe):
            with self.subTest(module=module.__name__),tempfile.TemporaryDirectory() as directory:
                fake_path=Path(directory)
                patches=[patch.object(module,'windows_store',return_value=old),patch.object(module,'MarketDataRest')]
                with patches[0],patches[1] as rest,patch('sys.argv',['consumer']),contextlib.redirect_stdout(io.StringIO()):
                    if module is capture_schwab:
                        with patch.object(module,'ROOT',fake_path),patch.object(module,'RUNTIME',fake_path/'runtime'):
                            self.assertEqual(module.main(),2)
                    else:
                        with patch.object(module,'__file__',str(fake_path/'scripts/schwab_probe.py')):
                            self.assertEqual(module.main(),2)
                    rest.assert_not_called()
        post=__import__('unittest.mock',fromlist=['Mock']).Mock()
        with self.assertRaises(AuthFailure):renew(old,post,NOW)
        post.assert_not_called()

    def test_verified_root_callback_omits_scope_and_accepts_browser_root_slash(self):
        from urllib.parse import parse_qs,urlsplit
        config={**CONFIG,'redirect_uri':'https://127.0.0.1:8182','scopes':''}
        plan=validate_config(config)
        parameters=parse_qs(urlsplit(plan.authorization_url(STATE)).query)
        self.assertNotIn('scope',parameters)
        self.assertEqual(parameters['redirect_uri'],['https://127.0.0.1:8182'])
        self.assertEqual(plan.token_request(code='mock-code')['redirect_uri'],'https://127.0.0.1:8182')
        self.assertEqual(callback_code('https://127.0.0.1:8182/?code=mock-code&state='+STATE,config['redirect_uri'],STATE),'mock-code')
        self.assertEqual(callback_code('https://127.0.0.1:8182?code=mock-code&state='+STATE,config['redirect_uri'],STATE),'mock-code')
        for url in ['https://127.0.0.1:8183/?code=mock-code&state='+STATE,'https://127.0.0.1:8182/other?code=mock-code&state='+STATE]:
            with self.assertRaises(AuthFailure):callback_code(url,config['redirect_uri'],STATE)

    def test_actual_cli_blank_callback_preflight_has_no_io_or_persistence(self):
        from scripts import schwab_auth
        import contextlib,io
        printed=io.StringIO()
        with patch('sys.argv',['auth','preflight']),patch('builtins.input',side_effect=['MARKET-DATA-CALLS-ONLY','']),patch.object(schwab_auth,'hidden_input',side_effect=['mock-client','mock-secret']),patch.object(schwab_auth,'windows_store') as store,patch.object(schwab_auth,'bootstrap') as exchange,patch('socket.socket',side_effect=AssertionError('network forbidden')),contextlib.redirect_stdout(printed):
            self.assertEqual(schwab_auth.main(),0)
        store.assert_not_called();exchange.assert_not_called()
        self.assertIn('preflight-passed',printed.getvalue())
        for value in ('mock-client','mock-secret','mock-code'):self.assertNotIn(value,printed.getvalue())

    def test_actual_cli_invalid_config_pinpoints_prebrowser_stage_without_values(self):
        from scripts import schwab_auth
        import contextlib,io
        for values,category in [(['','mock-secret'],'invalid-client-id'),(['mock-client',''],'invalid-client-secret'),(['mock-client','mock-secret\n'],'invalid-client-secret')]:
            printed=io.StringIO()
            with patch('sys.argv',['auth','preflight']),patch('builtins.input',side_effect=['MARKET-DATA-CALLS-ONLY','']),patch.object(schwab_auth,'hidden_input',side_effect=values),patch.object(schwab_auth,'windows_store') as store,contextlib.redirect_stdout(printed):
                self.assertEqual(schwab_auth.main(),2)
            report=json.loads(printed.getvalue().splitlines()[-1])
            self.assertEqual(report['stage'],'config-validation');self.assertEqual(report['category'],category)
            store.assert_not_called();self.assertNotIn('mock-secret',printed.getvalue());self.assertNotIn('https://api.schwabapi.com',printed.getvalue())

    def test_sanitized_stage_diagnostics_never_render_unknown_exception_values(self):
        from scripts import schwab_auth
        for error in [ValueError('mock-secret URL code state'),RuntimeError('mock-secret'),AuthFailure('invalid-client-id mock-secret')]:
            report=schwab_auth.safe_failure(error,'config-validation')
            self.assertEqual(report['category'],'unexpected-local-failure')
            self.assertNotIn('mock-secret',json.dumps(report))

    def test_opaque_colon_secret_matches_v2_basic_encoding_without_format_guess(self):
        config={**CONFIG,'client_secret':'mock:opaque+secret='}
        validate_config(config)
        self.assertEqual(config['client_secret'],'mock:opaque+secret=')

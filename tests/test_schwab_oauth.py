import json
import unittest
from datetime import datetime,timezone
from unittest.mock import patch
from urllib.parse import parse_qs
from engine.schwab_auth import NEW_SERVICE,TOKEN_ENTRY
from engine.schwab_oauth import (CLIENT_ENTRY,AuthFailure,validate_config,callback_code,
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
        self.assertEqual(store.writes,[CLIENT_ENTRY,TOKEN_ENTRY])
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
            state=parse_qs(urlsplit(line).query)['state'][0]
            return CONFIG['redirect_uri']+'?code=mock-code&state='+state
        values=iter(['mock-client','mock-secret'])
        def hidden(prompt):return returned(prompt) if 'callback' in prompt else next(values)
        def exchange(config,callback,state,credential_store):
            return bootstrap(config,callback,state,credential_store,lambda *_:RESPONSE,NOW)
        with tempfile.TemporaryDirectory() as directory,patch.object(schwab_auth,'ROOT',__import__('pathlib').Path(directory)),patch.object(schwab_auth,'windows_store',return_value=store),patch.object(schwab_auth,'bootstrap',side_effect=exchange),patch.object(schwab_auth.getpass,'getpass',side_effect=hidden),patch('builtins.input',side_effect=['MARKET-DATA-ONLY',CONFIG['redirect_uri'],'']),patch('sys.argv',['auth','bootstrap','--approved']),contextlib.redirect_stdout(printed):
            self.assertEqual(schwab_auth.main(),0)
        for secret in ('mock-secret','mock-code','mock-access','mock-refresh'):
            self.assertNotIn(secret,printed.getvalue())
        self.assertEqual(store.writes,[CLIENT_ENTRY,TOKEN_ENTRY])

    def test_overlarge_secret_response_refused_before_writes(self):
        store=Store()
        with self.assertRaises(AuthFailure):bootstrap(CONFIG,CALLBACK,STATE,store,lambda *_:{**RESPONSE,'access_token':'x'*3000},NOW)
        self.assertEqual(store.values,{})

    def test_partial_client_change_cannot_send_mismatched_refresh(self):
        store=Store();bootstrap(CONFIG,CALLBACK,STATE,store,lambda *_:RESPONSE,NOW)
        store.values[CLIENT_ENTRY]=json.dumps({**CONFIG,'client_id':'different-client'})
        post=__import__('unittest.mock',fromlist=['Mock']).Mock()
        with self.assertRaises(AuthFailure):renew(store,post,NOW)
        post.assert_not_called()

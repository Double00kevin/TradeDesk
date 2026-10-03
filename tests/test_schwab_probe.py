import contextlib
import importlib.util
import io
import json
from pathlib import Path
import sys
import tempfile
import types
import unittest
from datetime import datetime, timezone
from unittest.mock import patch
from engine.schwab_rest import MarketDataRest, SafeFailure
from engine.schwab_oauth import config_hash

ROOT = Path(__file__).resolve().parents[1]
NOW = datetime(2026,10,3,18,tzinfo=timezone.utc)

class ProbeTests(unittest.TestCase):
    def module(self):
        spec=importlib.util.spec_from_file_location('schwab_probe_test',ROOT/'scripts/schwab_probe.py')
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        return module
    def run_probe(self, factory, *, expiry='2099-01-01T00:00:00+00:00', args=None):
        module=self.module()
        config=dict(client_id='mock-client',client_secret='mock-secret',redirect_uri='https://127.0.0.1/callback',scopes='')
        fake=types.SimpleNamespace(get_password=lambda *a:json.dumps({'access_token':'SYNTHETIC_ONLY','expires_at':expiry,'client_config':config,'client_config_sha256':config_hash(config),'scope':None}))
        with tempfile.TemporaryDirectory() as directory:
            module.__file__=str(Path(directory)/'scripts/schwab_probe.py')
            with patch.object(module,'windows_store',return_value=fake),patch.object(module,'MarketDataRest',factory),patch.object(sys,'argv',['probe',*(args or [])]),contextlib.redirect_stdout(io.StringIO()) as printed:
                code=module.main()
            summary=json.loads(printed.getvalue())
            report=json.loads(Path(summary['evidence']).read_text())
            self.assertNotIn('SYNTHETIC_ONLY',json.dumps(report))
            return code,report
    def test_partial_failures_nonzero_allowlisted(self):
        for failure, expected in [('http-401','auth'),('http-429','throttle'),('invalid-json','parser'),('SECRET_RAW_ERROR','request-failed')]:
            class Client:
                def __init__(self,token):self.calls=0
                def request(self,*a,**kw):
                    self.calls+=1
                    if self.calls==2:raise SafeFailure(failure)
                    return {'httpStatus':200,'receiptTime':NOW.timestamp(),'rows':[{'source_time':NOW.timestamp(),'source_context':{'timeBasis':'receipt'}}]}
            code,report=self.run_probe(Client)
            self.assertEqual(code,2)
            self.assertEqual(len(report['results']),1)
            self.assertEqual(report['failureCategory'],expected)
            self.assertNotIn('SECRET_RAW_ERROR',json.dumps(report))
    def test_missing_and_future_times_in_cli(self):
        for extra,expected,skew in [({},'unknown',False),({'quoteTime':int(NOW.timestamp()*1000)+60000},'clock-skew',True),({'quoteTime':int(NOW.timestamp()*1000)-1000,'tradeTime':int(NOW.timestamp()*1000)+1000},'clock-skew',True)]:
            class Client:
                def __init__(self,token):
                    self.client=MarketDataRest(token,get=lambda *a:(200,{'QQQ':{'assetMainType':'EQUITY','quote':{'lastPrice':500,**extra}}}),clock=lambda:NOW)
                def request(self,*a,**kw):
                    if a[0]!='quote':raise SafeFailure('http-401')
                    return self.client.request('quote','QQQ')
            code,report=self.run_probe(Client)
            result=report['results'][0]
            self.assertEqual(code,2)
            self.assertIsNone(result['ageSeconds'])
            self.assertEqual(result['freshness'],expected)
            self.assertEqual(result['clockSkew'],skew)
    def test_expired_auth_check_nonzero_no_client(self):
        def forbidden(*a):self.fail('expired auth must not construct client')
        code,report=self.run_probe(forbidden,expiry='2020-01-01T00:00:00+00:00',args=['--auth-check'])
        self.assertEqual(code,2);self.assertEqual(report['failureCategory'],'auth')
    def test_transport_auth_throttle_parser_classification(self):
        for status,payload,expected in [(401,{},'auth'),(403,{},'permission'),(429,{},'throttle'),(200,{},'parser')]:
            client=MarketDataRest('SYNTHETIC_ONLY',get=lambda *a:(status,payload),clock=lambda:NOW)
            with self.assertRaises(SafeFailure) as ctx:client.request('quote','QQQ')
            self.assertEqual(ctx.exception.code,expected)
            with self.assertRaises(SafeFailure):client.request('quote','QQQ')
    def test_history_extended_hours_and_outside_window_counts(self):
        module=self.module()
        times=[datetime(2026,10,2,h,m,tzinfo=timezone.utc).timestamp() for h,m in [(8,0),(13,30),(20,0),(23,59)]]
        summary=module.history_summary([{'source_time':t} for t in times],times[1],times[-1])
        day=summary['observedByDate']['2026-10-02']
        self.assertEqual((day['premarket'],day['cashReference'],day['postmarket']),(1,1,2))
        self.assertEqual(summary['outsideRequestedWindow'],1)
        self.assertIn('18:59:00-05:00',day['lastCentral'])
        self.assertEqual(summary['gapsOverOneMinute'],3)
    def test_complete_run_only_success(self):
        class Client:
            def __init__(self,token):pass
            def request(self,operation,symbol,**kw):
                rows=[{'source_time':NOW.timestamp()-10,'source_context':{'quoteTime':NOW.timestamp()-10,'tradeTime':None,'underlyingQuoteTime':None,'underlyingTradeTime':None,'realtime':None,'delayed':None,'expiryConvention':'unknown'},'contracts':[]}]
                return {'httpStatus':200,'receiptTime':NOW.timestamp(),'rows':rows}
        code,report=self.run_probe(Client)
        self.assertEqual(code,0);self.assertEqual(len(report['results']),6)
        self.assertEqual(report['results'][0]['ageSeconds'],10)
        self.assertNotEqual(report['results'][0]['freshness'],'fresh')

if __name__=='__main__':unittest.main()

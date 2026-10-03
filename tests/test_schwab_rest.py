import unittest
from datetime import datetime, timezone, timedelta
from engine.schwab_rest import MarketDataRest, SafeFailure, bounded_get

class RestTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime(2026, 10, 3, 18, tzinfo=timezone.utc)
        self.calls = []
    def get(self, path, params, token):
        self.calls.append((path, params))
        self.now += timedelta(seconds=2)
        if path.endswith('quotes'):
            return 200, {'QQQ': {'assetMainType': 'EQUITY', 'quote': {'lastPrice': 500, 'quoteTime': 1791046800000}}}
        return 200, {'symbol': 'QQQ', 'candles': [{'datetime': 1790964000000, 'open': 10, 'high': 13, 'low': 9, 'close': 12, 'volume': 7}]}
    def client(self, **kw):
        return MarketDataRest('SYNTHETIC_ONLY', get=self.get, clock=lambda:self.now, **kw)
    def test_quote_expected_value_and_receipt(self):
        result = self.client().request('quote','QQQ')
        self.assertEqual(result['rows'][0]['price'],500)
        self.assertEqual(result['receiptTime'],datetime(2026,10,3,18,0,2,tzinfo=timezone.utc).timestamp())
        self.assertEqual(result['rows'][0]['source_time'],1791046800)
    def test_history_no_cash_filter_or_invented_finality(self):
        result=self.client().request('history','QQQ',start=self.now.timestamp()-86400,end=self.now.timestamp())
        row=result['rows'][0]
        self.assertEqual((row['open'],row['high'],row['low'],row['close'],row['volume']),(10,13,9,12,7))
        self.assertEqual(row['kind'],'bar_open')
        self.assertEqual(self.calls[0][1]['needExtendedHoursData'],'true')
    def test_forbidden_operations_and_symbol_no_io(self):
        for op,symbol in [('orders','QQQ'),('accounts','QQQ'),('stream','QQQ'),('options','AAPL'),('quote','/NQ'),('quote','QQQ&account=1')]:
            with self.assertRaises(SafeFailure):self.client().request(op,symbol)
        self.assertEqual(self.calls,[])
    def test_request_budget(self):
        client=self.client(max_requests=1)
        client.request('quote','QQQ')
        with self.assertRaises(SafeFailure):client.request('quote','QQQ')
        self.assertEqual(len(self.calls),1)
    def test_fail_closed_and_redacted(self):
        def fail(*args):raise RuntimeError('SECRET_PAYLOAD')
        client=MarketDataRest('SYNTHETIC_ONLY',get=fail,clock=lambda:self.now)
        with self.assertRaises(SafeFailure) as ctx:client.request('quote','QQQ')
        self.assertNotIn('SECRET',str(ctx.exception))
        with self.assertRaises(SafeFailure):client.request('quote','QQQ')
    def test_history_bound_no_io(self):
        for start,end in [(0,self.now.timestamp()),(self.now.timestamp(),self.now.timestamp()+60),(float('nan'),1)]:
            with self.assertRaises(SafeFailure):self.client().request('history','QQQ',start=start,end=end)
        self.assertEqual(self.calls,[])
    def test_options_expected_contract_values_and_window(self):
        captured=[]
        def chain(path,params,token):
            captured.append((path,params))
            return 200, {'symbol':'QQQ','underlyingPrice':500,'callExpDateMap':{'2026-10-05:2':{'500':[{'symbol':'QQQ_C','strikePrice':500,'multiplier':100,'gamma':0.02,'openInterest':30}]}},'putExpDateMap':{}}
        client=MarketDataRest('SYNTHETIC_ONLY',get=chain,clock=lambda:self.now)
        result=client.request('options','QQQ')
        contract=result['rows'][0]['contracts'][0]
        self.assertEqual((contract['strike'],contract['gamma'],contract['open_interest']),(500,0.02,30))
        self.assertEqual(contract['oiAsOf'],'unknown')
        self.assertEqual(captured[0][1]['fromDate'],'2026-10-03')
        self.assertEqual(captured[0][1]['toDate'],'2026-11-17')
    def test_auth_status_stops_without_retry(self):
        calls=[]
        def refused(*args):calls.append(1);return 401, {'secret':'NEVER_PRINT'}
        client=MarketDataRest('SYNTHETIC_ONLY',get=refused,clock=lambda:self.now)
        with self.assertRaises(SafeFailure):client.request('quote','QQQ')
        with self.assertRaises(SafeFailure):client.request('quote','QQQ')
        self.assertEqual(calls,[1])
    def test_endpoint_refused_before_network(self):
        with self.assertRaises(SafeFailure):bounded_get('/trader/v1/accounts',{},'SYNTHETIC_ONLY')

if __name__=='__main__':unittest.main()

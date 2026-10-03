"""Provider-shaped contracts: SDK-style objects and sanitized JSON, never network IO.
Fixtures are synthetic examples of pinned schema fields, not recorded/live acceptance.
"""
import ast,asyncio,json,socket,tempfile,unittest
from pathlib import Path
from types import SimpleNamespace as NS
from unittest.mock import patch
from engine.adapters import Adapter,SyntheticCredentials,TransportFailure
from engine.provider_schemas import (rithmic_payload,SchemaError,schwab_quote,schwab_history,
    schwab_chain,SchwabStreamMapper,schwab_response_status,SCHWAB_EQUITY_TABLE,SCHWAB_EQUITY_V2)
from engine.provider_transports import RithmicTransport,SchwabTransport,SchwabStreamTransport,SDKRedactor
from engine.recording import normalize,Store,Pipeline,replay
T=1700000000

def last(**kw):return NS(template_id=150,symbol='NQZ6',exchange='CME',presence_bits=9,clear_bits=0,is_snapshot=False,trade_price=20001.25,trade_size=7,aggressor=1,volume=1000,source_ssboe=T,source_nsecs=123456789,source_usecs=123456,ssboe=T+1,usecs=300,**kw)
def tick(**kw):return {'symbol':'NQZ6','exchange':'CME','type':1,'sub_type':1,'type_specifier':'1','num_trades':'1','volume':'7','open_price':20001.25,'high_price':20001.25,'low_price':20001.25,'close_price':20001.25,'data_bar_ssboe':[T],'data_bar_usecs':[123456],'data_bar_seq_num':['opaque-bar-1'],**kw}
def stream(service,record,server=None):return {'data':[{'service':service,'timestamp':(T+70)*1000 if server is None else server,'content':[record]}]}
def equity(start=T,close=502):return {'key':'QQQ','1':391,'2':500,'3':503,'4':499,'5':close,'6':8123,'7':start*1000,'8':20231114}
def chain():
 c={'symbol':'QQQ_SYNTHETIC_CALL','putCall':'CALL','strikePrice':500,'multiplier':100,'delta':.5,'gamma':.02,'theta':-.1,'vega':.2,'rho':.03,'openInterest':1234,'quoteTimeInLong':T*1000,'tradeTimeInLong':(T-1)*1000}
 return {'symbol':'QQQ','underlyingPrice':501,'isChainRealtime':True,'isDelayed':False,'underlying':{'quoteTime':T*1000},'callExpDateMap':{'2023-11-17:3':{'500.0':[c]}},'putExpDateMap':{}}

class MockTicker:
 offline_test_double=True;infra_type=1
 def __init__(self,client):self.client=client;self.calls=[]
 def _build_request(self,**kw):self.calls.append(kw);return kw
 async def subscribe_to_market_data(self,symbol,exchange,data_type):
  self._build_request(template_id=100,symbol=symbol,exchange=exchange,request=1,update_bits=data_type)
  await self.client.on_tick.call_async({'symbol':symbol,'exchange':exchange,'data_type':1,'presence_bits':1,'trade_price':20002,'trade_size':2,'source_ssboe':T+1})
 async def _process_response(self,response):self.client.receive(response);return True
class MockHistory:
 offline_test_double=True;infra_type=3
 def __init__(self,client):self.client=client;self.calls=[];self.failures=[]
 def _build_request(self,**kw):return kw
 async def get_historical_tick_data(self,symbol,exchange,start_time,end_time,**kwargs):
  self.calls.append((symbol,exchange,start_time,end_time,kwargs))
  if self.failures:raise self.failures.pop(0)
  data=tick();await self.client.on_historical_tick.call_async(data);return [data]
 async def _process_response(self,response):self.client.receive(response);return True
class MockHTTP:
 offline_test_double=True
 def __init__(self,payload,status=200):self.payload=payload;self.status=status;self.calls=[]
 def get(self,path,**kwargs):self.calls.append((path,kwargs));return NS(status_code=self.status,json=lambda:self.payload)
class MockStream:
 offline_test_double=True
 def __init__(self,messages):self.items=messages;self.calls=[]
 def messages(self,**kwargs):self.calls.append(kwargs);return self.items

class ProviderContracts(unittest.TestCase):
 def setUp(self):
  self.tmp=tempfile.TemporaryDirectory();self.store=Store(Path(self.tmp.name)/'events.sqlite')
  self.blocks=[]
  for name in ('socket.socket','socket.create_connection','socket.getaddrinfo','urllib.request.urlopen','os.getenv'):
   self.blocks.append(patch(name,side_effect=AssertionError('Network/credential lookup forbidden')).start())
 def tearDown(self):patch.stopall();self.store.close();self.tmp.cleanup()
 def rithmic(self):return RithmicTransport(ticker_factory=MockTicker,history_factory=MockHistory,clock=lambda:T+100,session='offline-rithmic',credentials=SyntheticCredentials(('SYNTHETIC_PASSWORD',)))
 def schwab(self,http=None,messages=()):return SchwabTransport(http=http,stream=MockStream(messages),clock=lambda:T+100,session='offline-schwab',credentials=SyntheticCredentials(('SYNTHETIC_TOKEN',)))
 def test_rithmic_actual_lasttrade_fields_and_precise_time_context(self):
  raw=rithmic_payload(last(),T+2,'offline')[0];e=normalize(raw,'rithmic',0)
  self.assertEqual((e['price'],e['size'],e['side']),(20001.25,7,'buy'));self.assertAlmostEqual(e['source_time'],T+.123456789,places=6)
  self.assertEqual(e['source_context']['exchangeTimeNs'],T*1000000000+123456789);self.assertEqual(e['received_at'],T+2);self.assertEqual(e['available_at'],T+2)
  self.assertNotIn('event_id',e);self.assertNotIn('source_sequence',e)
  m=last();m.exchange_order_id='same-order';m.aggressor_exchange_order_id='same-order'
  self.assertNotIn('event_id',rithmic_payload(m,T+2,'offline')[0])
 def test_rithmic_snapshot_presence_clear_unknown_and_fallback(self):
  m=last();m.is_snapshot=True;row=rithmic_payload(m,T+2,'offline')[0];self.assertEqual(row['kind'],'snapshot')
  e=normalize(row,'rithmic',0);self.store.enqueue(e);self.store.flush();self.assertEqual(replay(self.store.events(),T+5)['volume'],0)
  m.presence_bits=8;self.assertEqual(rithmic_payload(m,T+2,'offline'),[])
  m.presence_bits=1;m.clear_bits=1;self.assertEqual(rithmic_payload(m,T+2,'offline'),[])
  m.clear_bits=0;m.aggressor=0;m.source_ssboe=0;row=rithmic_payload(m,T+2,'offline')[0];self.assertIsNone(row['side']);self.assertAlmostEqual(row['source_time'],T+1.0003,places=5)
  m.ssboe=0;e=normalize(rithmic_payload(m,T+2,'offline')[0],'rithmic',0);self.assertIn('source_time_unknown',e['flags'])
 def test_rithmic_bbo_partial_fields_and_no_depth_inference(self):
  m=NS(template_id=151,symbol='ESZ6',exchange='CME',presence_bits=1,clear_bits=2,bid_price=6000.25,bid_size=12,ssboe=T,usecs=400)
  row=rithmic_payload(m,T+1,'offline')[0];self.assertEqual(row['kind'],'quote');self.assertEqual(row['bid'],6000.25);self.assertNotIn('ask',row);self.assertNotIn('side',row)
  self.assertRaises(SchemaError,rithmic_payload,NS(template_id=160),T+1,'offline')
 def test_rithmic_replay_tick_schema_has_unknown_identity_and_aggressor(self):
  row=rithmic_payload(tick(),T+2,'offline',207)[0];self.assertEqual(row['size'],7);self.assertIsNone(row['side']);self.assertAlmostEqual(row['source_time'],T+.123456,places=6)
  self.assertEqual(row['source_context']['replayBarSequence'],['opaque-bar-1']);self.assertNotIn('source_sequence',row)
  for bad in (tick(num_trades='2'),tick(type=3),tick(data_bar_usecs=[]),tick(close_price=20002)):
   self.assertRaises(SchemaError,rithmic_payload,bad,T+2,'offline',207)
  self.assertEqual(rithmic_payload({'template_id':207,'rp_code':['0']},T+2,'offline'),[])
 def test_rithmic_factory_wire_guards_and_permanent_connect_gate(self):
  t=self.rithmic();self.assertEqual(set(t.plants),{'ticker','history'});self.assertRaises(ValueError,t.connect)
  for plant in t.plants.values():
   for template in (312,300,400,115,200):self.assertRaises(ValueError,plant._build_request,template_id=template)
   self.assertRaises(ValueError,plant._build_request,template_id=10,infra_type=2)
   self.assertRaises(ValueError,plant._build_request,template_id=14,account_id=None)
  self.assertRaises(ValueError,t.plants['ticker']._build_request,template_id=100,update_bits=4)
  self.assertRaises(ValueError,RithmicTransport,ticker_factory=MockHistory,history_factory=MockHistory,clock=lambda:T,session='offline')
  self.assertRaises(ValueError,RithmicTransport,ticker_factory=MockTicker,history_factory=MockHistory,clock=lambda:T,session='offline',sdk_version='1.6.2')
 def test_injected_rithmic_sdk_callbacks_backfill_reconnect_and_no_double_delivery(self):
  t=self.rithmic();t.plants['history'].failures=[TimeoutError('SYNTHETIC_PASSWORD')];a=Adapter('rithmic',t)
  pipeline=Pipeline(a,self.store);self.assertTrue(pipeline.startup('NQZ6',T,T+2,T+100));self.assertEqual(pipeline.attempts,2)
  events=self.store.events();self.assertEqual(len(events),2);self.assertEqual([e['size'] for e in events],[7,2]);self.assertEqual(replay(events,T+100)['volume'],9)
  self.assertEqual(events[0]['source_context']['template'],207);self.assertEqual(t.plants['history'].calls[-1][4]['max_pages'],1)
 def test_actual_forcedlogout_login_and_data_rejects_halt_transport(self):
  for payload,expected in ((NS(template_id=77),'ForcedLogout'),(NS(template_id=11,rp_code=['1','SYNTHETIC_PASSWORD']),'auth'),(NS(template_id=101,rp_code=['42','not permissioned SYNTHETIC_PASSWORD']),'provider_rejected')):
   t=self.rithmic()
   with self.assertRaises(TransportFailure) as exc:t.receive(payload)
   self.assertEqual(str(exc.exception),expected);self.assertTrue(t.stopped);self.assertRaises(TransportFailure,t.request,'trade',{'instrument':'NQZ6'})
  self.assertEqual(rithmic_payload(NS(template_id=101,rp_code=['7']),T,'offline'),[])
 def test_rithmic_missing_invalid_fields_and_callback_cap(self):
  m=last();m.trade_size=-1;self.assertRaises(SchemaError,rithmic_payload,m,T,'offline')
  m=last();m.source_nsecs=1000000000;self.assertRaises(SchemaError,rithmic_payload,m,T,'offline')
  t=self.rithmic();t.queue_limit=1;t.receive(last());self.assertRaises(TransportFailure,t.receive,last());self.assertEqual(t.capture_failure,'capture-capacity')
 def test_schwab_rest_quote_fields_never_become_trades(self):
  payload={'QQQ':{'assetMainType':'EQUITY','realtime':True,'quote':{'bidPrice':500,'askPrice':500.25,'lastPrice':500.1,'totalVolume':123456,'lastSize':10,'quoteTime':T*1000,'tradeTime':(T-1)*1000}}}
  http=MockHTTP(payload);t=self.schwab(http);a=Adapter('schwab',t);row=a.request('quote',instrument='QQQ')[0];e=normalize(row,'schwab',0)
  self.assertEqual(e['kind'],'quote');self.assertEqual((e['bid'],e['ask'],e['price']),(500,500.25,500.1));self.assertEqual(e['source_time'],T);self.assertEqual(e['source_context']['tradeTime'],T-1)
  self.assertNotIn('size',e);self.store.enqueue(e);self.store.flush();self.assertEqual(replay(self.store.events(),T+100)['volume'],0)
  self.assertEqual(http.calls[0][0],'/marketdata/v1/quotes');self.assertEqual(http.calls[0][1]['headers']['Authorization'],'Bearer SYNTHETIC_TOKEN');self.assertNotIn('SYNTHETIC_TOKEN',json.dumps(e))
  self.assertRaises(SchemaError,schwab_quote,{'QQQ':{'assetMainType':'BOND','quote':{'lastPrice':10}}},'QQQ',T,'offline')
 def test_schwab_rest_minute_history_ohlcv_and_availability(self):
  payload={'symbol':'SPY','candles':[{'datetime':T*1000,'open':600,'high':603,'low':599,'close':602,'volume':1000}]}
  row=schwab_history(payload,'SPY',T+100,'offline')[0];e=normalize(row,'schwab',0);self.assertEqual(e['kind'],'bar_final');self.assertEqual(e['bar_end'],T+60);self.assertEqual(e['available_at'],T+100)
  self.assertEqual(schwab_history(payload,'SPY',T+30,'offline')[0]['kind'],'bar_open')
  self.assertRaises(SchemaError,schwab_history,payload,'/ESZ26',T+100,'offline')
  self.assertRaises(SchemaError,schwab_history,payload,'SPY',T+100,'offline',300)
 def test_schwab_option_nested_maps_native_greeks_missing_oi_and_dates(self):
  rows=schwab_chain(chain(),'QQQ',T+100,'offline');r=rows[0];c=r['contracts'][0]
  self.assertEqual((c['strike'],c['gamma'],c['open_interest'],c['multiplier']),(500,.02,1234,100));self.assertEqual(c['quoteTime'],T);self.assertEqual(c['oiAsOf'],'unknown');self.assertEqual(r['spot'],501)
  self.assertEqual(c['expiration_date'],'2023-11-17');self.assertIn('exact expiry time unknown',r['source_context']['expiryConvention'])
  e=normalize(r,'schwab',0);self.store.enqueue(e);self.store.flush();self.assertEqual(replay(self.store.events(),T+100)['volume'],0)
  p=chain();c=p['callExpDateMap']['2023-11-17:3']['500.0'][0];del c['gamma'];del c['openInterest'];c=schwab_chain(p,'QQQ',T,'offline')[0]['contracts'][0];self.assertIsNone(c['gamma']);self.assertIsNone(c['open_interest'])
  p=chain();p['callExpDateMap']={'2023-02-30:0':p['callExpDateMap']['2023-11-17:3']};self.assertRaises(SchemaError,schwab_chain,p,'QQQ',T,'offline')
 def test_schwab_levelone_service_fields_and_partial_state(self):
  m=SchwabStreamMapper('offline');rows=m.parse(stream('LEVELONE_EQUITIES',{'key':'QQQ','1':500,'2':500.25,'3':500.1,'4':3,'34':T*1000,'35':(T-2)*1000}),T+100)
  self.assertEqual(rows[0]['source_time'],T);self.assertEqual(rows[0]['kind'],'quote');self.assertEqual(rows[0]['bid_size'],3);self.assertIn('lots',rows[0]['source_context']['sizeUnits'])
  rows=m.parse(stream('LEVELONE_FUTURES',{'key':'/NQZ26','3':20000,'10':T*1000,'11':(T-1)*1000}),T+100);self.assertEqual(rows[0]['source_context']['tradeTime'],T-1)
  rows=m.parse(stream('LEVELONE_EQUITIES',{'key':'QQQ','1':499}),T+100);self.assertNotIn('price',rows[0]);self.assertNotIn('ask',rows[0]);self.assertNotIn('side',rows[0])
 def test_schwab_chart_equity_field_conflict_explicit_and_transitions_corrections(self):
  m=SchwabStreamMapper('offline',equity_schema=SCHWAB_EQUITY_V2);first=m.parse(stream('CHART_EQUITY',equity()),T+100);self.assertEqual(first[0]['kind'],'bar_open');self.assertEqual((first[0]['open'],first[0]['high'],first[0]['low'],first[0]['close'],first[0]['volume']),(500,503,499,502,8123));self.assertNotIn('source_sequence',first[0])
  next_rows=m.parse(stream('CHART_EQUITY',equity(T+60)),T+101);self.assertEqual([r['kind'] for r in next_rows],['bar_final','bar_open'])
  correction=m.parse(stream('CHART_EQUITY',equity(T,501)),T+102)[0];self.assertEqual(correction['kind'],'bar_correction');self.assertEqual(correction['revision'],1)
  for row in first+next_rows+[correction]:self.store.enqueue(normalize(row,'schwab',0))
  self.store.flush();state=replay(self.store.events(),T+102);self.assertEqual(len(state['bars']),1);self.assertEqual(state['bars'][0]['close'],501);self.assertEqual(state['volume'],0)
 def test_schwab_retained_equity_table_is_default_with_explicit_legacy_profile(self):
  c={'key':'QQQ','1':500,'2':503,'3':499,'4':502,'5':8123,'6':391,'7':T*1000,'8':20231114}
  row=SchwabStreamMapper('offline').parse(stream('CHART_EQUITY',c),T+100)[0]
  self.assertEqual((row['open'],row['high'],row['low'],row['close'],row['volume']),(500,503,499,502,8123))
  self.assertEqual(row['source_context']['chartSequence'],391);self.assertEqual(row['source_context']['fieldLayout'],SCHWAB_EQUITY_TABLE)
  self.assertRaises(SchemaError,SchwabStreamMapper('offline').parse,stream('CHART_EQUITY',equity()),T+100)
  self.assertRaises(SchemaError,SchwabStreamMapper('offline',equity_schema=SCHWAB_EQUITY_V2).parse,stream('CHART_EQUITY',c),T+100)
  self.assertRaises(SchemaError,SchwabStreamMapper,'offline',equity_schema='guess-from-values')
 def test_schwab_chart_futures_supported_but_unknown_depth_and_invalid_fail_closed(self):
  m=SchwabStreamMapper('offline');c={'key':'/ESZ26','1':T*1000,'2':6000,'3':6003,'4':5999,'5':6002,'6':217}
  row=m.parse(stream('CHART_FUTURES',c),T+100)[0];self.assertEqual(row['volume'],217);self.assertEqual(row['bar_start'],T)
  for service,record in (('NYSE_BOOK',c),('LEVELONE_EQUITIES',c),('CHART_FUTURES',{'key':'/ESZ26','1':T*1000})):
   self.assertRaises(SchemaError,m.parse,stream(service,record),T+100)
 def test_schwab_http_and_stream_status_terminal_retry_and_redaction(self):
  for status,code in ((401,'auth'),(403,'permission_refused'),(429,'disconnect'),(503,'disconnect'),(400,'invalid_request')):
   http=MockHTTP({'error':'SYNTHETIC_TOKEN'},status);t=self.schwab(http);a=Adapter('schwab',t)
   with self.assertRaises(TransportFailure) as exc:a.request('quote',instrument='QQQ')
   self.assertEqual(str(exc.exception),code);self.assertNotIn('SYNTHETIC_TOKEN',json.dumps(t.error_context))
   if status in (401,403,400):self.assertTrue(a.stopped)
  for code,expected in ((3,'auth'),(12,'connection_limit'),(30,'provider_rejected'),(11,'unsupported_service')):
   t=self.schwab(messages=[{'response':[{'service':'ADMIN','command':'LOGIN','content':{'code':code,'msg':'SYNTHETIC_TOKEN'}}]}]);a=Adapter('schwab',t)
   with self.assertRaises(TransportFailure) as exc:a.request('stream',instrument='QQQ')
   self.assertEqual(str(exc.exception),expected);self.assertTrue(a.stopped)
 def test_schwab_injected_rest_history_then_stream_pipeline(self):
  payload={'symbol':'QQQ','candles':[{'datetime':T*1000,'open':500,'high':503,'low':499,'close':502,'volume':10}]}
  t=self.schwab(MockHTTP(payload),[stream('LEVELONE_EQUITIES',{'key':'QQQ','3':502})]);p=Pipeline(Adapter('schwab',t),self.store)
  self.assertTrue(p.startup('QQQ',T,T+60,T+100));self.assertEqual([e['kind'] for e in self.store.events()],['bar_final','quote']);self.assertEqual(replay(self.store.events(),T+100)['volume'],0)
 def test_schwab_real_subscription_envelopes_injected_send_recv(self):
  class Wire:
   offline_test_double=True
   def __init__(self):self.sent=[];self.frames=[json.dumps(stream('LEVELONE_EQUITIES',{'key':'QQQ','3':500})),None]
   def send(self,frame):self.sent.append(json.loads(frame))
   def recv(self):return self.frames.pop(0) if self.frames else None
  wire=Wire();io=SchwabStreamTransport(wire);t=SchwabTransport(http=None,stream=io,clock=lambda:T+100,session='offline')
  rows=Adapter('schwab',t).request('stream',instrument='QQQ',limit=10)
  self.assertEqual(len(rows),1);requests=[v['requests'][0] for v in wire.sent];self.assertEqual([r['service'] for r in requests],['LEVELONE_EQUITIES','CHART_EQUITY'])
  self.assertEqual(requests[0]['parameters'],{'keys':'QQQ','fields':'0,1,2,3,4,5,34,35'});self.assertEqual(requests[1]['parameters']['fields'],'0,1,2,3,4,5,6,7,8')
  self.assertTrue(all(r['command']=='SUBS' for r in requests));self.assertRaises(ValueError,io.connect)
  self.assertRaises(ValueError,list,io.messages(services=['ACCT_ACTIVITY'],instrument='QQQ',limit=1))
  self.assertRaises(ValueError,list,io.messages(services=['ADMIN'],instrument='QQQ',limit=1))
 def test_schwab_wire_terminal_response_stops_pipeline_before_more_calls(self):
  class Wire:
   offline_test_double=True
   def __init__(self):self.received=0
   def send(self,frame):pass
   def recv(self):
    self.received+=1
    return {'response':[{'service':'ADMIN','command':'LOGOUT','content':{'code':0,'msg':'SYNTHETIC_TOKEN'}}]}
  wire=Wire();t=SchwabTransport(http=None,stream=SchwabStreamTransport(wire),clock=lambda:T+100,session='offline');a=Adapter('schwab',t)
  self.assertRaises(TransportFailure,a.request,'stream',instrument='QQQ',limit=10);self.assertTrue(a.stopped);self.assertEqual(wire.received,1)
  self.assertRaises(TransportFailure,a.request,'stream',instrument='QQQ',limit=10);self.assertEqual(wire.received,1)
 def test_rithmic_explicit_exchange_alias_is_preserved_at_boundary(self):
  t=self.rithmic();a=Adapter('rithmic',t);p=Pipeline(a,self.store)
  self.assertTrue(p.startup('CME:NQZ6',T,T+2,T+100));self.assertTrue(all(e['instrument']=='CME:NQZ6' for e in self.store.events()))
  self.assertEqual(self.store.events()[0]['source_context']['providerSymbol'],'NQZ6')
 def test_rithmic_interleaved_instruments_preserve_other_pending_events(self):
  t=self.rithmic()
  n1=last();n1.trade_price=20001;n2=last();n2.trade_price=20002;es=last();es.symbol='ESZ6';es.trade_price=6001
  t.receive(n1);t.receive(es);t.receive(n2)
  nq=t.request('trade',{'instrument':'NQZ6','limit':2})
  self.assertEqual([r['price'] for r in nq],[20001,20002]);self.assertEqual(t.pending[0]['instrument'],'ESZ6')
  other=t.request('trade',{'instrument':'ESZ6','limit':1});self.assertEqual(other[0]['price'],6001)
  self.assertEqual([r['instrument'] for r in t.pending],['NQZ6','ESZ6'])
  self.assertEqual([r['price'] for r in t.pending],[20002,20002])
 def test_transport_secret_markers_and_invalid_bounds_stop_before_capture(self):
  t=self.rithmic();a=Adapter('rithmic',t)
  self.assertRaises(TransportFailure,a.request,'history',instrument='NQZ6',start=T,end=T+2,limit=0)
  self.assertTrue(a.stopped);self.assertEqual(t.plants['history'].calls,[])
  http=MockHTTP({'QQQ':{'assetMainType':'EQUITY','quote':{'lastPrice':500},'realtime':'SYNTHETIC_TOKEN'}})
  t=self.schwab(http);a=Adapter('schwab',t)
  self.assertRaises(TransportFailure,a.request,'quote',instrument='QQQ');self.assertTrue(a.stopped);self.assertEqual(self.store.events(),[])
 def test_native_numeric_multiplier_and_missing_optional_quote_time(self):
  c=chain();c['callExpDateMap']['2023-11-17:3']['500.0'][0]['multiplier']=100.0
  self.assertEqual(schwab_chain(c,'QQQ',T,'offline')[0]['contracts'][0]['multiplier'],100)
  q={'QQQ':{'assetMainType':'EQUITY','quote':{'lastPrice':500,'quoteTime':0}}}
  row=schwab_quote(q,'QQQ',T,'offline')[0];self.assertEqual(row['source_time'],T);self.assertIsNone(row['source_context']['quoteTime'])
 def test_injection_forbidden_ops_credentials_and_schema_source_imports(self):
  self.assertRaises(ValueError,SchwabTransport,http=object(),stream=None,clock=lambda:T,session='offline')
  self.assertRaises(ValueError,SchwabTransport,http=MockHTTP({}),stream=None,clock=lambda:T,session='offline',credentials=SyntheticCredentials(('REAL_TOKEN',)))
  a=Adapter('schwab',self.schwab(MockHTTP({})))
  for op in ('order','account','positions','login','depth'):self.assertRaises(ValueError,a.request,op,instrument='QQQ')
  for module in ('provider_schemas','provider_transports'):
   tree=ast.parse((Path(__file__).resolve().parents[1]/'engine'/f'{module}.py').read_text(encoding='utf-8'))
   names={a.name.split('.')[0] for n in ast.walk(tree) if isinstance(n,ast.Import) for a in n.names} | {n.module.split('.')[0] for n in ast.walk(tree) if isinstance(n,ast.ImportFrom) and n.module}
   self.assertTrue(names<={'math','datetime','adapters','asyncio','collections','types','zoneinfo','provider_schemas','logging','json'})

if __name__=='__main__':unittest.main()

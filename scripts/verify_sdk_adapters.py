"""Actual async-rithmic 1.6.6 classes/protobufs, mocked IO and denied network.
Run with an independently installed async-rithmic==1.6.6 interpreter, -B. Imports SDK code only,
never V3 application/credentials. No provider connection or live certification.
"""
import ast,asyncio,hashlib,io,json,logging,socket,sys,tempfile,urllib.request
from pathlib import Path
from unittest.mock import patch
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT));checks=[]

def passed(name):checks.append({'check':name,'passed':True});print('PASS '+name,flush=True)
def forbidden(*a,**kw):raise AssertionError('Provider network / credentials forbidden')
# asyncio owns a local control socket pair, created before denying all later socket
# creation. These are scheduler plumbing only, not provider IO. No SDK imported yet.
loop=asyncio.SelectorEventLoop();loop_errors=[]
loop.set_exception_handler(lambda event_loop,context:loop_errors.append(context.get('message')))
with patch('socket.socket',forbidden),patch('socket.create_connection',forbidden),patch('socket.getaddrinfo',forbidden),patch('urllib.request.urlopen',forbidden),patch('os.getenv',lambda key,default=None:default),patch('os.environ',{}):
 import async_rithmic
 from async_rithmic.plants.ticker import TickerPlant
 from async_rithmic.plants.history import HistoryPlant
 from async_rithmic.plants.order import OrderPlant
 from async_rithmic.plants.pnl import PnlPlant
 from async_rithmic import protocol_buffers as pb
 from google.protobuf.descriptor_pb2 import FileDescriptorProto
 from engine.adapters import Adapter,SyntheticCredentials,TransportFailure
 from engine.provider_schemas import rithmic_payload
 from engine.provider_transports import RithmicTransport,immediate_offline
 from engine.recording import Store,Pipeline,normalize,replay
 assert async_rithmic.__version__=='1.6.6'
 lib=Path(async_rithmic.__file__).parent;hashes={}
 for name in ('last_trade','best_bid_offer','response_tick_bar_replay','response_login','request_tick_bar_replay'):
  path=lib/'protocol_buffers'/(name+'_pb2.py');hashes[str(path)]=hashlib.sha256(path.read_bytes()).hexdigest()
  tree=ast.parse(path.read_text());blob=next(ast.literal_eval(n.args[0]) for n in ast.walk(tree) if isinstance(n,ast.Call) and isinstance(n.func,ast.Attribute) and n.func.attr=='AddSerializedFile');d=FileDescriptorProto();d.ParseFromString(blob)
  if name=='last_trade':
   fields={f.name for f in d.message_type[0].field};assert 'trade_price' in fields and 'source_nsecs' in fields;assert 'trade_id' not in fields and 'sequence' not in fields
 passed('Pinned 1.6.6 installed descriptors inspected; no fabricated LastTrade ID/sequence')
 T=1700000000;wire=[]
 class OfflineTicker(TickerPlant):
  offline_test_double=True
  async def _send_request(self,**kwargs):
   request=self._build_request(**kwargs);request.SerializeToString();wire.append(('ticker',kwargs['template_id']))
   response=pb.last_trade_pb2.LastTrade(template_id=150,symbol='NQZ6',exchange='CME',presence_bits=1,trade_price=20002.25,trade_size=3,source_ssboe=T+1)
   await self._process_response(response)
 class OfflineHistory(HistoryPlant):
  offline_test_double=True
  async def _send_request(self,**kwargs):
   request=self._build_request(**kwargs);request.SerializeToString();wire.append(('history',kwargs['template_id']))
   key=kwargs['user_msg']
   data=pb.response_tick_bar_replay_pb2.ResponseTickBarReplay(template_id=207,user_msg=[key],rq_handler_rp_code=['0'],symbol='NQZ6',exchange='CME',type=1,sub_type=1,type_specifier='1',num_trades=1,volume=7,open_price=20001.25,high_price=20001.25,low_price=20001.25,close_price=20001.25,data_bar_ssboe=[T],data_bar_usecs=[123456],data_bar_seq_num=['opaque'])
   async def deliver():
    await self._process_response(data)
    await self._process_response(pb.response_tick_bar_replay_pb2.ResponseTickBarReplay(template_id=207,user_msg=[key],rp_code=['0']))
   # Model actual asynchronous receipt AFTER send returns; immediate delivery
   # would race SDK 1.6.6's historical request bookkeeping.
   loop.call_soon(lambda:loop.create_task(deliver()))
 with patch.object(async_rithmic.RithmicClient,'__init__',forbidden),patch.object(OrderPlant,'__init__',forbidden),patch.object(PnlPlant,'__init__',forbidden):
  t=RithmicTransport(ticker_factory=OfflineTicker,history_factory=OfflineHistory,clock=lambda:T+100,session='offline-sdk',credentials=SyntheticCredentials(('SYNTHETIC_PASSWORD',)),run_sync=loop.run_until_complete)
  with tempfile.TemporaryDirectory() as temp:
   store=Store(Path(temp)/'sdk.sqlite')
   try:
    p=Pipeline(Adapter('rithmic',t),store);assert p.startup('NQZ6',T,T+2,T+100)
    events=store.events();assert len(events)==2 and [e['size'] for e in events]==[7,3];assert replay(events,T+100)['volume']==10
    assert events[0]['source_context']['replayBarSequence']==['opaque'];assert events[0]['side'] is None
   finally:store.close()
  assert wire==[('history',206),('ticker',100)]
 passed('Actual SDK ticker/history construction, serialized requests, replay callbacks and LastTrade mapping with mocked sends only')
 m=pb.last_trade_pb2.LastTrade(template_id=150,symbol='NQZ6',exchange='CME',presence_bits=9,is_snapshot=True,trade_price=20000,trade_size=2,aggressor=2,source_ssboe=T,source_nsecs=123456789,volume=100)
 row=rithmic_payload(m,T+100,'offline')[0];assert row['kind']=='snapshot' and row['side']=='sell' and row['source_context']['exchangeTimeNs']==T*1000000000+123456789
 bbo=pb.best_bid_offer_pb2.BestBidOffer(template_id=151,symbol='ESZ6',exchange='CME',presence_bits=3,bid_price=6000,bid_size=2,ask_price=6000.25,ask_size=3,ssboe=T,usecs=12)
 row=rithmic_payload(bbo,T+100,'offline')[0];assert row['bid']==6000 and row['ask']==6000.25 and row['bid_size']==2
 passed('Generated protobuf snapshot/aggressor/source nanoseconds and BBO fields independently checked')
 for plant in t.plants.values():
  try:immediate_offline(plant._connect())
  except ValueError:pass
  else:raise AssertionError('Live connect gate failed')
  for template in (312,400,115,200):
   try:plant._build_request(template_id=template)
   except ValueError:pass
   else:raise AssertionError('Forbidden template accepted')
 passed('Actual SDK subclasses retain permanent connect/login/background gates and data wire allowlist')
 try:immediate_offline(t.plants['ticker']._process_response(pb.forced_logout_pb2.ForcedLogout(template_id=77)))
 except TransportFailure as exc:assert str(exc)=='ForcedLogout'
 else:raise AssertionError('ForcedLogout failed')
 assert t.stopped
 passed('Actual ForcedLogout protobuf halts before further SDK calls')
 log=io.StringIO();handler=logging.StreamHandler(log);handler.addFilter(t.redactor)
 logger=logging.getLogger('offline-sdk-redaction');logger.addHandler(handler);logger.setLevel(logging.ERROR)
 try:
  try:raise RuntimeError('SYNTHETIC_PASSWORD')
  except RuntimeError:logger.exception('failure SYNTHETIC_PASSWORD')
 finally:logger.removeHandler(handler)
 assert 'SYNTHETIC_PASSWORD' not in log.getvalue() and '[REDACTED]' in log.getvalue()
 passed('SDK redactor removes synthetic markers from message and exception trace')
loop.close();assert not loop_errors
report={'passed':True,'sdk':'async-rithmic==1.6.6','sourceCommit':'6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4','checks':checks,'descriptorHashes':hashes,'networkCalls':0,'schedulerControlSockets':'local asyncio control pair created before blocking all later socket creation; closed afterward','credentialsRead':False,'scope':'actual installed SDK/protobuf classes with injected offline send overrides; no real-wire acceptance'}
OUT=ROOT/'output/phase4';OUT.mkdir(parents=True,exist_ok=True);(OUT/'sdk-adapters.json').write_text(json.dumps(report,indent=2),encoding='utf-8')

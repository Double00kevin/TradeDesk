"""Injectable SDK/HTTP/stream wiring, offline IO only. No SDK/network imports.
Factories expose SDK 1.6.6 plant signatures; supplied objects MUST be test doubles.
Actual provider construction/connect/auth is disabled before any such operation.
"""
import asyncio,logging,json
from collections import deque
from datetime import datetime,timezone,timedelta
from types import SimpleNamespace
from zoneinfo import ZoneInfo
from .adapters import OfflineTransport,SyntheticCredentials,TransportFailure,TERMINAL,redact
from .provider_schemas import (SchemaError,rithmic_payload,rithmic_status,schwab_quote,
    schwab_history,schwab_chain,schwab_http_status,SchwabStreamMapper,SCHWAB_EQUITY_TABLE)

def immediate_offline(coroutine):
    """Drive immediate mocked SDK awaits without creating an IO/event-loop socket.
    A mock that yields real asynchronous waits needs an explicitly injected offline
    scheduler; this deployment never implicitly creates a network-capable loop.
    """
    iterator=coroutine.__await__()
    try:next(iterator)
    except StopIteration as done:return done.value
    finally:coroutine.close()
    raise ValueError('Offline asynchronous wait needs an injected scheduler')

class Event:
    """SDK pattern_kit Event-compatible injected callback contract."""
    def __init__(self):self.callbacks=[]
    def __iadd__(self,fn):self.callbacks.append(fn);return self
    async def call_async(self,*args):
        for fn in list(self.callbacks):
            value=fn(*args)
            if asyncio.iscoroutine(value):await value

def synthetic(credentials):
    if credentials is not None and not isinstance(credentials,SyntheticCredentials):raise ValueError('Synthetic credentials only')
    markers=credentials.markers if credentials else ()
    if any(not isinstance(s,str) or not s.startswith('SYNTHETIC_') for s in markers):raise ValueError('Synthetic marker prefix required')
    return markers

def require_mock(value):
    if getattr(value,'offline_test_double',False) is not True:raise ValueError('Injected offline test double required; live IO disabled')

class SDKRedactor(logging.Filter):
    def __init__(self,markers):super().__init__();self.markers=markers
    def filter(self,record):
        message=record.getMessage()
        if record.exc_info:message+='\n'+logging.Formatter().formatException(record.exc_info)
        if record.exc_text:message+='\n'+record.exc_text
        if record.stack_info:message+='\n'+record.stack_info
        record.msg=redact(message,self.markers);record.args=();record.exc_info=None;record.exc_text=None;record.stack_info=None
        return True

def sdk_redaction(markers):
    logger=logging.getLogger('rithmic');logger.setLevel(logging.INFO)
    redactor=SDKRedactor(markers)
    targets=[logger,logging.getLogger()]+[logging.getLogger(n) for n in logging.root.manager.loggerDict if n.startswith('rithmic.')]
    for target in targets:
        target.addFilter(redactor)
        for handler in target.handlers:handler.addFilter(redactor)
    return redactor

class DataOnlyPlant:
    def _build_request(self,**kwargs):
        templates={1:{10,12,14,16,18,100,113},3:{10,12,14,16,18,206}}
        template=kwargs.get('template_id')
        if template not in templates.get(int(self.infra_type),set()):raise ValueError('Forbidden plant/template')
        if any(k in kwargs for k in ('account_id','fcm_id','ib_id','user_type')):raise ValueError('Account fields forbidden')
        if template==10 and kwargs.get('infra_type')!=int(self.infra_type):raise ValueError('Forbidden login infrastructure')
        if template==100 and kwargs.get('update_bits') not in (1,2,3):raise ValueError('Depth/order book unsupported')
        return super()._build_request(**kwargs)
    async def _connect(self,*args,**kwargs):raise ValueError('Live connect disabled')
    async def _login(self,*args,**kwargs):raise ValueError('Live login disabled')
    async def _start_background_tasks(self,*args,**kwargs):raise ValueError('Live background tasks disabled')
    async def _process_response(self,response):
        try:rithmic_status(response)
        except TransportFailure as exc:
            self.client.stop(exc.code);raise
        if getattr(response,'template_id',None)==77:return True
        return await super()._process_response(response)

class RithmicTransport(OfflineTransport):
    def __init__(self,*,ticker_factory,history_factory,clock,session,credentials=None,sdk_version='1.6.6',queue_limit=256,max_pages=1,run_sync=immediate_offline):
        if sdk_version!='1.6.6':raise ValueError('Unvetted SDK version')
        if not callable(clock) or not isinstance(session,str) or not session or queue_limit<1 or not 1<=max_pages<=2:raise ValueError('Invalid offline context')
        for factory,infra in ((ticker_factory,1),(history_factory,3)):
            require_mock(factory)
            if not isinstance(factory,type) or getattr(factory,'infra_type',None)!=infra:raise ValueError('Ticker/history factories only')
        markers=synthetic(credentials)
        self.markers=(*markers,'SYNTHETIC_USER','SYNTHETIC_PASSWORD','SYNTHETIC_SYSTEM')
        self.clock=clock;self.session=session;self.run_sync=run_sync;self.queue_limit=queue_limit;self.max_pages=max_pages
        self.pending=deque();self.stopped=False;self.error=None;self.capture_failure=None;self._history_active=False
        self.redactor=sdk_redaction((*markers,'SYNTHETIC_USER','SYNTHETIC_PASSWORD','SYNTHETIC_SYSTEM'))
        self.instrument_map={}
        self.credentials={'user':'SYNTHETIC_USER','password':markers[0] if markers else 'SYNTHETIC_PASSWORD','system_name':'SYNTHETIC_SYSTEM','app_name':'TradeDesk_offline','app_version':'phase4','gateway':None}
        self.ssl_context=None;self.retry_settings=SimpleNamespace(max_retries=0,timeout=1,jitter_range=None)
        self.reconnection_settings=SimpleNamespace(max_retries=0,backoff_type='constant',interval=0,max_delay=0,jitter_range=None)
        for name in ('on_connected','on_disconnected','on_tick','on_time_bar','on_historical_tick','on_historical_time_bar'):
            setattr(self,name,Event())
        self.on_tick+=self._tick
        self.on_historical_tick+=self._history
        self.plants={}
        for factory,name in ((ticker_factory,'ticker'),(history_factory,'history')):
            cls=type('OfflineGuarded'+name,(DataOnlyPlant,factory),{})
            self.plants[name]=cls(self)
        sdk_redaction((*markers,'SYNTHETIC_USER','SYNTHETIC_PASSWORD','SYNTHETIC_SYSTEM'))
    def stop(self,code):self.error=code;self.stopped=code in TERMINAL
    def receive(self,payload,template=None,origin='ticker'):
        if self.stopped:raise TransportFailure('stopped')
        try:rows=rithmic_payload(payload,self.clock(),self.session,template)
        except TransportFailure as exc:self.stop(exc.code);raise
        if origin=='history' and self._history_active:return rows # returned SDK history list is authoritative once, callbacks are not double-counted
        for row in rows:
            row['source_context']['providerSymbol']=row['instrument']
            row['instrument']=self.instrument_map.get((row['source_context']['exchange'],row['instrument']),row['instrument'])
            if len(self.pending)>=self.queue_limit:self.capture_failure='capture-capacity';raise TransportFailure('transport')
            self.pending.append(row)
        return rows
    def _tick(self,data):
        kind=data.get('data_type') if isinstance(data,dict) else None
        template=150 if kind==1 else 151 if kind==2 else None
        return self.receive(data,template)
    def _history(self,data):return self.receive(data,207,'history')
    def request(self,operation,parameters):
        if self.stopped:raise TransportFailure('stopped')
        if self.capture_failure:raise TransportFailure('transport')
        if operation not in ('history','trade','quote'):raise ValueError('Forbidden data operation')
        limit=parameters.get('limit',self.queue_limit)
        if type(limit) is not int or not 1<=limit<=self.queue_limit:raise SchemaError()
        instrument=parameters['instrument'];exchange,sep,symbol=instrument.partition(':')
        if not sep:exchange='CME';symbol=instrument
        if not exchange or not symbol:raise SchemaError()
        previous=self.instrument_map.get((exchange,symbol))
        if previous is not None and previous!=instrument:raise SchemaError()
        self.instrument_map[(exchange,symbol)]=instrument
        if operation=='history':
            self._history_active=True
            try:
                rows=self.run_sync(self.plants['history'].get_historical_tick_data(symbol,exchange,
                    datetime.fromtimestamp(parameters['start'],timezone.utc),datetime.fromtimestamp(parameters['end'],timezone.utc),
                    wait=True,idle_timeout=1,max_pages=self.max_pages))
                if rows is None or len(rows)>parameters.get('limit',256):raise SchemaError()
                output=[]
                for payload in rows:
                    parsed=rithmic_payload(payload,self.clock(),self.session,207)
                    for row in parsed:
                        if row['instrument']!=symbol or row['source_context']['exchange']!=exchange:raise SchemaError()
                        row['source_context']['providerSymbol']=symbol;row['instrument']=instrument
                    output.extend(parsed)
                if len(output)>parameters.get('limit',256):raise SchemaError()
                return output
            except (TimeoutError,ConnectionError):raise TransportFailure('disconnect') from None
            except TransportFailure as exc:self.stop(exc.code);raise
            except Exception as exc:
                if type(exc).__name__=='RithmicErrorResponse':
                    self.stop('provider_rejected');raise TransportFailure('provider_rejected') from None
                raise
            finally:self._history_active=False
        try:self.run_sync(self.plants['ticker'].subscribe_to_market_data(symbol,exchange,1 if operation=='trade' else 2))
        except (TimeoutError,ConnectionError):raise TransportFailure('disconnect') from None
        except Exception as exc:
            if type(exc).__name__=='RithmicErrorResponse':
                self.stop('provider_rejected');raise TransportFailure('provider_rejected') from None
            raise
        limit=parameters.get('limit',self.queue_limit)
        if type(limit) is not int or not 1<=limit<=self.queue_limit:raise SchemaError()
        out=[];retained=deque()
        while self.pending:
            row=self.pending.popleft()
            context=row['source_context']
            if row['instrument']==instrument and context['exchange']==exchange and context['providerSymbol']==symbol and len(out)<limit:
                out.append(row)
            else:retained.append(row)
        self.pending=retained
        return out

class SchwabStreamTransport:
    """Actual SUBS envelope/field contract over injected send/recv IO.
    Offline authenticated context is synthetic; LOGIN/connect are never emitted.
    """
    offline_test_double=True
    FIELDS={'LEVELONE_EQUITIES':('0','1','2','3','4','5','34','35'),
            'LEVELONE_FUTURES':('0','1','2','3','4','5','10','11'),
            'CHART_EQUITY':tuple(str(n) for n in range(9)),
            'CHART_FUTURES':tuple(str(n) for n in range(7))}
    def __init__(self,wire,customer='SYNTHETIC_CUSTOMER',correlation='SYNTHETIC_CORRELATION',run_sync=immediate_offline):
        require_mock(wire)
        if not customer.startswith('SYNTHETIC_') or not correlation.startswith('SYNTHETIC_'):raise ValueError('Synthetic stream identity only')
        self.wire=wire;self.customer=customer;self.correlation=correlation;self.run_sync=run_sync;self.request_id=0;self.subscriptions=set()
    def connect(self):raise ValueError('Live stream connect/login disabled')
    def invoke(self,value):return self.run_sync(value) if asyncio.iscoroutine(value) else value
    def messages(self,*,services,instrument,limit):
        if type(limit) is not int or not 1<=limit<=12000:raise ValueError('Invalid frame bound')
        for service in services:
            if service not in self.FIELDS:raise ValueError('Forbidden stream service')
            if instrument.startswith('/')!=(service.endswith('FUTURES')):raise ValueError('Service instrument mismatch')
            key=(service,instrument)
            if key in self.subscriptions:continue
            self.request_id+=1
            request={'requests':[{'service':service,'command':'SUBS','requestid':str(self.request_id),
                    'SchwabClientCustomerId':self.customer,'SchwabClientCorrelId':self.correlation,
                    'parameters':{'keys':instrument,'fields':','.join(self.FIELDS[service])}}]}
            self.invoke(self.wire.send(json.dumps(request)));self.subscriptions.add(key)
        for _ in range(limit):
            raw=self.invoke(self.wire.recv())
            if raw is None:break # explicit end of finite offline frame fixture
            if isinstance(raw,str):
                if len(raw)>1048576:raise ValueError('Stream frame cap')
                raw=json.loads(raw)
            if not isinstance(raw,dict):raise SchemaError()
            yield raw

class SchwabTransport(OfflineTransport):
    def __init__(self,*,http,stream,clock,session,credentials=None,max_rows=12000,equity_schema=SCHWAB_EQUITY_TABLE):
        if http is not None:require_mock(http)
        if stream is not None:require_mock(stream)
        if not callable(clock) or not isinstance(session,str) or not session or max_rows<1:raise ValueError('Invalid offline context')
        self.http=http;self.stream=stream;self.clock=clock;self.session=session;self.markers=synthetic(credentials);self.max_rows=max_rows
        self.mapper=SchwabStreamMapper(session,equity_schema=equity_schema);self.stopped=False;self.error=None;self.error_context=None
    def request(self,operation,parameters):
        if self.stopped:raise TransportFailure('stopped')
        instrument=parameters['instrument'];received=self.clock()
        if operation not in ('quote','history','options','stream'):raise ValueError('Forbidden data operation')
        try:
            if operation=='stream':
                if self.stream is None:raise SchemaError()
                services=('LEVELONE_FUTURES','CHART_FUTURES') if instrument.startswith('/') else ('LEVELONE_EQUITIES','CHART_EQUITY')
                messages=self.stream.messages(services=services,instrument=instrument,limit=parameters.get('limit',256))
                rows=[]
                for message in messages:
                    rows.extend(self.mapper.parse(message,self.clock()))
                    if len(rows)>parameters.get('limit',256):raise SchemaError()
                return rows
            if self.http is None:raise SchemaError()
            if operation=='quote':path='/marketdata/v1/quotes';params={'symbols':instrument,'fields':'quote'}
            elif operation=='history':
                if instrument.startswith('/'):raise SchemaError()
                path='/marketdata/v1/pricehistory';params={'symbol':instrument,'frequencyType':'minute','frequency':1,'startDate':int(parameters['start']*1000),'endDate':int(parameters['end']*1000)}
            else:
                path='/marketdata/v1/chains';day=datetime.fromtimestamp(received,ZoneInfo('America/New_York')).date()
                params={'symbol':instrument,'strikeCount':80,'fromDate':day.isoformat(),'toDate':(day+timedelta(days=45)).isoformat()}
            headers={'Authorization':'Bearer '+self.markers[0]} if self.markers else {}
            response=self.http.get(path,params=params,headers=headers)
            self.error_context={'httpStatus':response.status_code,'classification':'HTTP 403 forbidden; exact entitlement/permission cause unknown' if response.status_code==403 else 'status only; no provider error body logged'}
            schwab_http_status(response.status_code);payload=response.json()
            if operation=='quote':rows=schwab_quote(payload,instrument,received,self.session)
            elif operation=='history':rows=schwab_history(payload,instrument,received,self.session)
            else:rows=schwab_chain(payload,instrument,received,self.session,self.max_rows)
            if len(rows)>parameters.get('limit',256):raise SchemaError()
            return rows
        except TransportFailure as exc:
            self.error=exc.code;self.stopped=exc.code in TERMINAL;raise
        except (TimeoutError,ConnectionError):raise TransportFailure('disconnect') from None

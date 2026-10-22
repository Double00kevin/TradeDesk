"""Provider-shaped parsers, with no SDK/network/auth import.
Rithmic: async-rithmic 1.6.6 protobuf descriptors and plants/history.py (V3 lock).
Schwab: V2 54bfd8178 broker/schwab_rest.py, schwab_streamer_async.py,
retained docs/info/SchwabStreamerAPI.md. Equity CHART mapping is V2 observed,
NOT asserted as the conflicting published table or real-wire certification.
"""
import math
from datetime import date
from .adapters import TransportFailure

RITHMIC_VERSION='async-rithmic==1.6.6'
V2_COMMIT='54bfd8178b4249c6d47d4638c5d31fa783601bdc'
V3_COMMIT='6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4'
SCHWAB_EQUITY_TABLE='schwab_chart_equity_retained_table_54bfd8178'
SCHWAB_EQUITY_V2='v2_observed_chart_equity_54bfd8178'

class SchemaError(ValueError):
    def __init__(self):super().__init__('Invalid/unsupported provider payload')

def get(value,name,default=None):return value.get(name,default) if isinstance(value,dict) else getattr(value,name,default)
def number(value,nullable=False,integer=False,strings=False):
    if value is None and nullable:return None
    if strings and isinstance(value,str):
        try:value=int(value) if integer else float(value)
        except ValueError:raise SchemaError() from None
    if type(value) not in (int,float) or not math.isfinite(value) or (integer and (type(value) is not int)):
        raise SchemaError()
    return value

def text(value):
    if not isinstance(value,str) or not value or len(value)>128:raise SchemaError()
    return value

def millis(value,nullable=False):
    n=number(value,nullable=nullable,integer=True)
    if n is None:return None
    if n==0 and nullable:return None
    if n<=0:raise SchemaError()
    return n/1000

def rithmic_status(payload):
    template=get(payload,'template_id')
    if template==77:raise TransportFailure('ForcedLogout')
    codes=list(get(payload,'rp_code',[]) or [])
    if codes and codes[0]!='0':
        if template==11:raise TransportFailure('auth')
        if codes[0]=='7':return 'no-data'
        # No authoritative entitlement-code table in vetted SDK. Refuse unknown
        # data rejects terminally; do not infer entitlement from raw error text.
        raise TransportFailure('provider_rejected')
    return 'ok'

def rithmic_payload(payload,received,session,template=None):
    template=template if template is not None else get(payload,'template_id')
    status=rithmic_status(payload)
    if status=='no-data':return []
    if template in (11,101):return []
    if template not in (150,151,207):raise SchemaError()
    if template==207 and not list(get(payload,'data_bar_ssboe',[]) or []) and list(get(payload,'rp_code',[]) or [])==['0']:return []
    symbol=text(get(payload,'symbol'));exchange=text(get(payload,'exchange'))
    context={'schema':RITHMIC_VERSION,'template':template,'exchange':exchange,'identity':'not supplied; exchange order IDs are not trade IDs','sequence':'no contiguous event sequence asserted','transport':'offline injected IO'}
    base={'instrument':symbol,'session':session,'receipt_time':received,'source_context':context}
    if template==207:
        seconds=list(get(payload,'data_bar_ssboe',[]) or []);micro=list(get(payload,'data_bar_usecs',[]) or [])
        if not seconds:
            if list(get(payload,'rp_code',[]) or [])==['0']:return []
            raise SchemaError()
        # SDK get_historical_tick_data requests REGULAR TICK_BAR specifier 1.
        if number(get(payload,'type'),integer=True)!=1 or number(get(payload,'sub_type'),integer=True)!=1 or str(get(payload,'type_specifier'))!='1' or number(get(payload,'num_trades'),integer=True,strings=True)!=1 or len(seconds)!=1 or len(micro)!=1:raise SchemaError()
        sec=number(seconds[0],integer=True);usec=number(micro[0],integer=True)
        if sec<=0 or not 0<=usec<1000000:raise SchemaError()
        values=[number(get(payload,k)) for k in ('open_price','high_price','low_price','close_price')]
        size=number(get(payload,'volume'),integer=True,strings=True)
        if len(set(values))!=1 or values[0]<=0 or size<=0:raise SchemaError()
        context.update(timeBasis='history tick timestamp',sourceTimeUs=sec*1000000+usec,replayBarSequence=list(get(payload,'data_bar_seq_num',[]) or []),aggressor='unavailable in tick replay schema')
        return [{**base,'kind':'trade','source_time':sec+usec/1000000,'price':values[0],'size':size,'side':None}]
    sec=number(get(payload,'source_ssboe',0),integer=True);ns=number(get(payload,'source_nsecs',0),integer=True);us=number(get(payload,'source_usecs',0),integer=True)
    server=number(get(payload,'ssboe',0),integer=True);serverus=number(get(payload,'usecs',0),integer=True)
    if min(sec,server)<0 or not 0<=ns<1000000000 or not 0<=us<1000000 or not 0<=serverus<1000000:raise SchemaError()
    source_ns=sec*1000000000+(ns or us*1000) if sec else None
    server_us=server*1000000+serverus if server else None
    source=source_ns/1000000000 if source_ns is not None else server_us/1000000 if server_us is not None else received
    context.update(timeBasis='exchange' if source_ns is not None else 'provider' if server_us is not None else 'receipt',exchangeTimeNs=source_ns,providerTimeUs=server_us)
    bits=number(get(payload,'presence_bits',0),integer=True)
    clear=number(get(payload,'clear_bits',0),integer=True)
    if bits<0 or clear<0 or type(get(payload,'is_snapshot',False)) is not bool:raise SchemaError()
    context['clearBits']=clear
    base['source_time']=source
    if template==150:
        if not bits&1 or clear&1:return []
        price=number(get(payload,'trade_price'));size=number(get(payload,'trade_size'),integer=True)
        if price<=0 or size<=0:raise SchemaError()
        side={1:'buy',2:'sell'}.get(get(payload,'aggressor'))
        kind='snapshot' if get(payload,'is_snapshot',False) is True else 'trade'
        if bits&8:context['cumulativeVolume']=number(get(payload,'volume'),integer=True,strings=True)
        return [{**base,'kind':kind,'price':price,'size':size,'side':side}]
    fields={};context['snapshot']=get(payload,'is_snapshot',False) is True
    for bit,prefix in ((1,'bid'),(2,'ask')):
        if bits&bit and not clear&bit:
            price=number(get(payload,prefix+'_price'));size=number(get(payload,prefix+'_size'),integer=True)
            if price<=0 or size<0:raise SchemaError()
            fields[prefix]=price;fields[prefix+'_size']=size
    if not fields and not clear:return []
    context['sizeUnits']='contracts';context['partial']='unmerged presence/clear fields'
    return [{**base,'kind':'quote',**fields}]

def schwab_http_status(status):
    if type(status) is not int:raise SchemaError()
    if status==401:raise TransportFailure('auth')
    if status==403:raise TransportFailure('permission_refused') # HTTP forbidden; entitlement vs permission unknown
    if status==429 or 500<=status<=599:raise TransportFailure('disconnect')
    if not 200<=status<300:raise TransportFailure('invalid_request')

def schwab_response_status(message):
    for response in message.get('response',[]):
        if not isinstance(response,dict) or not isinstance(response.get('content'),dict):raise SchemaError()
        code=number(response['content'].get('code'),integer=True)
        if response.get('service')=='ADMIN' and response.get('command')=='LOGOUT':raise TransportFailure('ForcedLogout')
        if code in (0,26,27,28,29):continue
        if code==3:raise TransportFailure('auth')
        if code==12:raise TransportFailure('connection_limit')
        if code==30:raise TransportFailure('provider_rejected') # STOP_STREAMING is not always an auth error.
        if code==11:raise TransportFailure('unsupported_service')
        raise TransportFailure('provider_rejected')

def schwab_quote(payload,instrument,received,session):
    if not isinstance(payload,dict) or instrument not in payload:raise SchemaError()
    item=payload[instrument];q=item.get('quote')
    if not isinstance(q,dict):raise SchemaError()
    asset=item.get('assetMainType')
    if asset not in ('EQUITY','ETF','INDEX','FUTURE','OPTION'):raise SchemaError()
    qt=millis(q.get('quoteTime',q.get('quoteTimeInLong')),True);tt=millis(q.get('tradeTime',q.get('tradeTimeInLong')),True)
    fields={}
    for raw,key in (('bidPrice','bid'),('askPrice','ask'),('lastPrice','price')):
        if raw in q:fields[key]=number(q[raw])
    if not fields or any(v<=0 for v in fields.values()):raise SchemaError()
    return [{'kind':'quote','instrument':instrument,'session':session,'source_time':qt or tt or received,'receipt_time':received,**fields,
             'source_context':{'schema':'Schwab REST marketdata v1','sourceCommit':V2_COMMIT,'asset':asset,'quoteTime':qt,'tradeTime':tt,'realtime':item.get('realtime',item.get('realTime')),'delayed':item.get('delayed',q.get('delayed')),'timeBasis':'quote' if qt else 'trade quote field' if tt else 'receipt','volumeMeaning':'last/total values are quote state, never a trade event','transport':'offline injected IO'}}]

def schwab_history(payload,instrument,received,session,interval=60):
    if not isinstance(payload,dict) or payload.get('symbol')!=instrument or not isinstance(payload.get('candles'),list) or instrument.startswith('/') or interval!=60:raise SchemaError()
    rows=[]
    for c in payload['candles']:
        if not isinstance(c,dict):raise SchemaError()
        start=millis(c.get('datetime',c.get('datetimeInLong')));end=start+interval
        row={'kind':'bar_final' if end<=received else 'bar_open','instrument':instrument,'session':session,'source_time':start,'receipt_time':received,'bar_start':start,'bar_end':end}
        for key in ('open','high','low','close','volume'):row[key]=number(c.get(key))
        validate_bar(row)
        row['source_context']={'schema':'Schwab REST pricehistory v1 equity minute','sourceCommit':V2_COMMIT,'timeBasis':'candle start','aggressor':'not supplied','finality':'closed interval at receipt; no provider final flag','transport':'offline injected IO'}
        rows.append(row)
    return rows

def validate_bar(row):
    if row['volume']<0 or row['low']<=0 or row['low']>min(row['open'],row['close']) or row['high']<max(row['open'],row['close']):raise SchemaError()

def schwab_chain(payload,instrument,received,session,max_contracts=12000):
    if not isinstance(payload,dict) or payload.get('symbol')!=instrument or instrument not in ('QQQ','SPY'):raise SchemaError()
    spot=number(payload.get('underlyingPrice'))
    if spot<=0:raise SchemaError()
    contracts=[]
    for name,side in (('callExpDateMap','CALL'),('putExpDateMap','PUT')):
        expiries=payload.get(name,{})
        if not isinstance(expiries,dict):raise SchemaError()
        for expkey,strikes in expiries.items():
            exp=text(expkey).split(':')[0]
            try:
                if date.fromisoformat(exp).isoformat()!=exp:raise SchemaError()
            except ValueError:raise SchemaError() from None
            if not isinstance(strikes,dict):raise SchemaError()
            for strike_key,values in strikes.items():
                if isinstance(values,dict):values=[values]
                if not isinstance(values,list):raise SchemaError()
                for c in values:
                    if len(contracts)>=max_contracts or not isinstance(c,dict):raise SchemaError()
                    strike=number(c.get('strikePrice',strike_key),strings=True)
                    if strike<=0 or c.get('putCall',side)!=side:raise SchemaError()
                    multiplier=number(c.get('multiplier'))
                    if multiplier<=0 or multiplier!=int(multiplier):raise SchemaError()
                    row={'symbol':text(c.get('symbol')),'expiration_date':exp,'put_call':side,'strike':strike,'multiplier':multiplier,'oiAsOf':'unknown'}
                    for key in ('delta','gamma','theta','vega','rho'):row[key]=number(c.get(key),nullable=True)
                    row['open_interest']=number(c.get('openInterest'),nullable=True,integer=True)
                    # Spec OptionContract names first (bidPrice/askPrice/lastPrice/markPrice), the V2-era bid/ask/last/mark accepted.
                    for key,names in (('bid',('bidPrice','bid')),('ask',('askPrice','ask')),('last',('lastPrice','last')),('mark',('markPrice','mark'))):
                        raw=next((c[n] for n in names if c.get(n) is not None),None);row[key]=number(raw,nullable=True)
                    if row['gamma'] is not None and row['gamma']<0:row['gamma']=None
                    if row['open_interest'] is not None and row['open_interest']<0:row['open_interest']=None
                    row['quoteTime']=millis(c.get('quoteTimeInLong',c.get('quoteTime')),True)
                    row['tradeTime']=millis(c.get('tradeTimeInLong',c.get('tradeTime')),True)
                    contracts.append(row)
    underlying=payload.get('underlying',{})
    if not isinstance(underlying,dict):raise SchemaError()
    # Chain capture source time is receipt; underlying/contract quote times remain separate.
    return [{'kind':'options_snapshot','instrument':instrument,'session':session,'source_time':received,'receipt_time':received,'spot':spot,'contracts':contracts,
             'source_context':{'schema':'Schwab REST chains v1','sourceCommit':V2_COMMIT,'underlyingQuoteTime':millis(underlying.get('quoteTime'),True),'underlyingTradeTime':millis(underlying.get('tradeTime'),True),'timeBasis':'receipt','greekSource':'provider supplied native Greeks; absent stays unknown','oiEffectiveDate':'unknown','projectionRatio':'not inferred from computation spot','realtime':payload.get('isChainRealtime'),'delayed':payload.get('isDelayed'),'expiryConvention':'market date only; exact expiry time unknown','transport':'offline injected IO'}}]

# CHART_EQUITY layouts (docs/SCHWAB_TRADER_API_REFERENCE.md §11.14; same table as server/desk/schwab.mjs).
CHART_EQUITY_LAYOUTS={SCHWAB_EQUITY_TABLE:('1','2','3','4','5'),SCHWAB_EQUITY_V2:('2','3','4','5','6')}
def chart_equity_layouts_matching(c,received_ms=None):
    """Layouts a live CHART_EQUITY record is consistent with (OHLC sane, volume >= 0, field 7 a whole minute containing the receipt)."""
    out=[]
    for name,idx in CHART_EQUITY_LAYOUTS.items():
        try:o,h,l,cl,v=(float(c[k]) for k in idx);t=int(c['7'])
        except (KeyError,TypeError,ValueError):continue
        if not all(math.isfinite(x) and x>0 for x in (o,h,l,cl)) or not (math.isfinite(v) and v>=0):continue
        if not (h>=max(o,cl) and min(o,cl)>=l) or t%60000:continue
        if received_ms is not None and not (t<=received_ms<t+180000):continue
        out.append(name)
    return out

class SchwabStreamMapper:
    SERVICES={'LEVELONE_EQUITIES','LEVELONE_FUTURES','CHART_EQUITY','CHART_FUTURES'}
    def __init__(self,session,max_symbols=16,equity_schema=SCHWAB_EQUITY_TABLE):
        if equity_schema not in (SCHWAB_EQUITY_TABLE,SCHWAB_EQUITY_V2):raise SchemaError()
        self.equity_schema=equity_schema;self.session=session;self.max_symbols=max_symbols;self.bars={};self.final={};self.revisions={} 
    def parse(self,message,received):
        if not isinstance(message,dict):raise SchemaError()
        schwab_response_status(message);rows=[]
        for block in message.get('data',[]):
            if not isinstance(block,dict) or block.get('service') not in self.SERVICES:raise SchemaError()
            service=block['service'];server=millis(block.get('timestamp'));content=block.get('content')
            if not isinstance(content,list):raise SchemaError()
            for c in content:
                if not isinstance(c,dict):raise SchemaError()
                symbol=text(c.get('key'))
                if symbol.startswith('/') != (service.endswith('FUTURES')):raise SchemaError()
                ctx={'schema':'Schwab retained streamer table; version/date unspecified','sourceCommit':V2_COMMIT,'service':service,'serverTime':server,'transport':'offline injected IO'}
                base={'instrument':symbol,'session':self.session,'receipt_time':received,'source_context':ctx}
                if service.startswith('LEVELONE'):
                    fields={}
                    for key,dest in (('1','bid'),('2','ask'),('3','price'),('4','bid_size'),('5','ask_size')):
                        if key in c:
                            fields[dest]=number(c[key]);
                            if fields[dest]<0 or (dest in ('bid','ask','price') and fields[dest]==0):raise SchemaError()
                    if not fields:continue
                    qkey,tkey=('10','11') if service=='LEVELONE_FUTURES' else ('34','35')
                    qt=millis(c.get(qkey),True);tt=millis(c.get(tkey),True)
                    ctx.update(quoteTime=qt,tradeTime=tt,timeBasis='quote' if qt else 'server message',sizeUnits='contracts' if service.endswith('FUTURES') else 'lots; no share conversion inferred',identity='quote state; no trade ID/aggressor inferred',partial='changed fields only; not merged')
                    rows.append({**base,'kind':'quote','source_time':qt or server,**fields});continue
                if symbol not in self.bars and len(self.bars)>=self.max_symbols:raise SchemaError()
                start=millis(c.get('7' if service=='CHART_EQUITY' else '1'))
                row={**base,'kind':'bar_open','source_time':start,'bar_start':start,'bar_end':start+60}
                indices=('1','2','3','4','5') if service=='CHART_EQUITY' and self.equity_schema==SCHWAB_EQUITY_TABLE else ('2','3','4','5','6')
                for key,raw in zip(('open','high','low','close','volume'),indices):row[key]=number(c.get(raw))
                validate_bar(row);ctx.update(timeBasis='chart start',chartSequence=c.get('6' if self.equity_schema==SCHWAB_EQUITY_TABLE else '1') if service=='CHART_EQUITY' else None,chartDay=c.get('8') if service=='CHART_EQUITY' else None,sequenceMeaning='equity minute/session sequence; not contiguous trade sequence',fieldLayout=self.equity_schema if service=='CHART_EQUITY' else 'schwab_chart_futures_retained_table_54bfd8178',schemaVerification='retained table has no version/date; current live layout unverified; no value-based schema detection',finality='open until later chart transition',aggressor='not supplied')
                prior=self.bars.get(symbol)
                if prior and start>prior['bar_start']:
                    if server>=prior['bar_end']:
                        final={**prior,'kind':'bar_final','receipt_time':received,'source_context':{**prior['source_context'],'finality':'later chart transition observed'}};rows.append(final);self.final[symbol]=final
                    self.bars[symbol]=row
                elif prior and start<prior['bar_start']:
                    final=self.final.get(symbol)
                    if final and start==final['bar_start']:
                        self.revisions[symbol]=self.revisions.get(symbol,0)+1
                        row['kind']='bar_correction';row['revision']=self.revisions[symbol];ctx['finality']='provider chart update for previously finalized interval';self.final[symbol]=row
                    else:raise SchemaError() # older history not retained by bounded mapper
                else:self.bars[symbol]=row
                rows.append(row)
        return rows

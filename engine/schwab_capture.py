"""Atomic finite REST snapshots, not an ongoing feed or finalized-bar recorder."""
import hashlib
import json
import sqlite3
import math
import uuid
import msvcrt
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from .schwab_rest import SafeFailure
from .prep import window, NY, CALENDAR
from .provider_schemas import validate_bar

MAX_CAPTURE_BYTES=8*1024*1024

def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False)
def identity(value):
    if isinstance(value,list):return [identity(v) for v in value]
    if isinstance(value,dict):
        return {k:identity(v) for k,v in value.items() if k not in ('receipt_time','receiptTime','ageSeconds') and not (k=='source_time' and (value.get('kind')=='options_snapshot' or (value.get('kind')=='quote' and value.get('source_context',{}).get('timeBasis')=='receipt' and not value.get('source_context',{}).get('quoteTime') and not value.get('source_context',{}).get('tradeTime'))))}
    return value

@contextmanager
def manual_owner(folder):
    folder=Path(folder);folder.mkdir(parents=True,exist_ok=True)
    handle=(folder/'schwab.lock').open('a+b')
    locked=False
    try:
        if handle.seek(0,2)==0:handle.write(b'0');handle.flush()
        handle.seek(0)
        try:msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1);locked=True
        except OSError:raise SafeFailure('owner-held') from None
        yield
    finally:
        if locked:handle.seek(0);msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1)
        handle.close()

def prepare(results,start,end):
    if any(type(v) not in (int,float) or not math.isfinite(v) for v in (start,end)) or not 0<end-start<=4*86400:
        raise SafeFailure('window-refused')
    if len(results)!=6 or {(r['symbol'],r['operation']) for r in results}!={(s,o) for s in ('QQQ','SPY') for o in ('quote','history','options')}:
        raise SafeFailure('incomplete-capture')
    excluded={};accepted=[]
    for result in results:
        if result['httpStatus']!=200:raise SafeFailure('response-refused')
        rowset=[];symbol=result['symbol'];operation=result['operation']
        if operation in ('quote','options') and len(result['rows'])!=1:raise SafeFailure('empty-response')
        for row in result['rows']:
            if row['instrument']!=symbol:raise SafeFailure('instrument-refused')
            if row['kind']!={'quote':'quote','history':'bar_open','options':'options_snapshot'}[operation]:raise SafeFailure('operation-refused')
            if operation=='history':
                if row['kind']!='bar_open':raise SafeFailure('finality-refused')
                if not start<=row['bar_start'] or row['bar_end']>end:
                    excluded[symbol]=excluded.get(symbol,0)+1;continue
            rowset.append(row)
        if operation=='history' and not rowset:raise SafeFailure('empty-history')
        accepted.append({**result,'rows':rowset})
    capture={'schemaVersion':1,'start':start,'end':end,'excludedOutsideWindow':excluded,'results':accepted}
    raw=canonical(capture)
    if len(raw.encode())>MAX_CAPTURE_BYTES:raise SafeFailure('capture-capacity')
    try:validate_capture(capture)
    except Exception:raise SafeFailure('capture-content-refused') from None
    digest=hashlib.sha256(canonical(identity(capture)).encode()).hexdigest()
    return digest,capture

def verified_capture(raw, capture_id):
    try:
        capture=json.loads(raw)
        validate_capture(capture)
        digest=hashlib.sha256(canonical(identity(capture)).encode()).hexdigest()
        if digest!=capture_id:raise ValueError('identity mismatch')
        return capture
    except Exception:raise SafeFailure('capture-integrity-refused') from None

def validate_capture(capture):
    start,end=capture['start'],capture['end']
    if capture.get('schemaVersion')!=1 or any(type(v) not in (int,float) or not math.isfinite(v) for v in (start,end)) or not 0<end-start<=4*86400:
        raise ValueError('invalid capture window')
    excluded=capture['excludedOutsideWindow']
    if not isinstance(excluded,dict) or any(s not in ('QQQ','SPY') or type(n) is not int or not 0<=n<=6000 for s,n in excluded.items()):raise ValueError('invalid exclusion audit')
    results=capture['results']
    if len(results)!=6 or {(r['symbol'],r['operation']) for r in results}!={(symbol,operation) for symbol in ('QQQ','SPY') for operation in ('quote','history','options')}:raise ValueError('incomplete capture')
    for result in results:
        symbol,operation=result['symbol'],result['operation'];received=result['receiptTime'];rows=result['rows']
        if result['httpStatus']!=200 or type(received) not in (int,float) or not math.isfinite(received) or received<=0 or not isinstance(rows,list) or not rows:raise ValueError('invalid response')
        if len(rows)>(6000 if operation=='history' else 1):raise ValueError('row cap')
        times=set()
        for row in rows:
            if row['instrument']!=symbol or row['kind']!={'quote':'quote','history':'bar_open','options':'options_snapshot'}[operation]:raise ValueError('invalid row identity')
            if not isinstance(row['source_context'],dict) or row['receipt_time']!=received or type(row['source_time']) not in (int,float) or not math.isfinite(row['source_time']) or row['source_time']<=0:raise ValueError('invalid timestamps')
            if operation=='history':
                t=row['bar_start']
                if type(t) not in (int,float) or not math.isfinite(t) or t%60 or row['bar_end']!=t+60 or row['source_time']!=t or t in times or not start<=t or row['bar_end']>end or received<t:raise ValueError('invalid history bounds')
                validate_bar(row);times.add(t)
            elif operation=='quote':
                fields=[row[k] for k in ('bid','ask','price') if k in row]
                if not fields or any(type(v) not in (int,float) or not math.isfinite(v) or v<=0 for v in fields):raise ValueError('invalid quote')
            else:
                if type(row['spot']) not in (int,float) or not math.isfinite(row['spot']) or row['spot']<=0 or not isinstance(row['contracts'],list) or len(row['contracts'])>12000:raise ValueError('invalid options')
    if len(canonical(capture).encode())>MAX_CAPTURE_BYTES:raise ValueError('capture cap')

class CaptureStore:
    def __init__(self,path):
        self.path=Path(path);self.path.parent.mkdir(parents=True,exist_ok=True)
        self.db=sqlite3.connect(self.path,timeout=2)
        self.db.execute('PRAGMA journal_mode=WAL');self.db.execute('PRAGMA synchronous=FULL')
        self.db.execute('CREATE TABLE IF NOT EXISTS captures(seq INTEGER PRIMARY KEY AUTOINCREMENT,id TEXT UNIQUE NOT NULL,body TEXT NOT NULL)')
        self.db.execute('CREATE TABLE IF NOT EXISTS latest(key TEXT PRIMARY KEY, capture_id TEXT NOT NULL, body TEXT NOT NULL)')
        self.db.commit()
    def save(self,results,start,end,*,fail=False):
        capture_id,capture=prepare(results,start,end)
        try:
            with self.db:
                prior=self.db.execute('SELECT body FROM captures WHERE id=?',(capture_id,)).fetchone()
                if prior:
                    saved=verified_capture(prior[0],capture_id)
                    if canonical(identity(saved))!=canonical(identity(capture)):raise SafeFailure('capture-integrity-refused')
                    # Exact semantic retry does not mutate immutable lineage or latest state.
                else:
                    if self.db.execute('SELECT count(*) FROM captures').fetchone()[0]>=16:raise SafeFailure('capture-capacity')
                    self.db.execute('INSERT INTO captures(id,body) VALUES (?,?)',(capture_id,canonical(capture)))
                    for result in capture['results']:
                        if result['operation'] in ('quote','options'):
                            key=result['symbol']+':'+result['operation']
                            current=self.db.execute('SELECT body FROM latest WHERE key=?',(key,)).fetchone()
                            # Newly committed observations are ordered by receipt; ties follow commit order.
                            if not current or result['receiptTime']>=json.loads(current[0])['receiptTime']:
                                self.db.execute('INSERT OR REPLACE INTO latest VALUES (?,?,?)',(key,capture_id,canonical(result)))
                if fail:raise OSError('injected disk failure')
        except Exception:raise SafeFailure('capture-not-committed') from None
        return capture_id
    def close(self):self.db.close()

def reopen_export(path,folder,capture_id=None):
    uri=Path(path).resolve().as_uri()+'?mode=ro'
    db=sqlite3.connect(uri,uri=True);db.execute('PRAGMA query_only=ON')
    try:
        row=db.execute('SELECT id,body FROM captures WHERE id=?',(capture_id,)).fetchone() if capture_id else db.execute('SELECT id,body FROM captures ORDER BY seq DESC LIMIT 1').fetchone()
    finally:db.close()
    if not row:raise SafeFailure('capture-unavailable')
    capture_id,raw=row;capture=verified_capture(raw,capture_id)
    target=Path(folder);target.mkdir(parents=True,exist_ok=True);ids=[]
    for result in capture['results']:
        if result['operation']!='history':continue
        symbol=result['symbol'];bars=[]
        for r in sorted(result['rows'],key=lambda r:r['bar_start']):
            day=datetime.fromtimestamp(r['bar_start'],NY).date().isoformat()
            cash=window(day,symbol)
            scope=CALENDAR+':'+day if cash and cash[0].timestamp()<=r['bar_start']<cash[1].timestamp() else None
            bars.append({'time':int(r['bar_start']),**{k:r[k] for k in ('open','high','low','close','volume')},
                'availableTime':r['receipt_time'],'receiptTime':r['receipt_time'],'finality':'unverified REST observation','observationScope':scope})
        if len({b['time'] for b in bars})!=len(bars):raise SafeFailure('duplicate-minute')
        dataset_id='schwab-'+symbol.lower()+'-'+capture_id[:16]
        received=datetime.fromtimestamp(result['receiptTime'],timezone.utc).isoformat()
        dataset={'id':dataset_id,'instrument':symbol,'contract':symbol,'kind':'recorded',
            'source':'Schwab finite REST capture; USD equity price / share volume','intervalSeconds':60,
            'quality':f'REST observations; completion unverified; received {received}; extended hours retained; OI date unknown; full session not certified',
            'bars':bars,'provenance':{'captureId':capture_id,'restObservation':True,'units':'USD per share; volume shares',
                'dayUTC':'Schwab capture '+datetime.fromtimestamp(capture['end'],timezone.utc).date().isoformat(),
                'requestedStart':capture['start'],'requestedEnd':capture['end'],
                'excludedOutsideWindow':capture['excludedOutsideWindow'].get(symbol,0),'receiptTime':result['receiptTime'],
                'durableSource':'new-app runtime/schwab/captures.sqlite','options':'stored independently; no verified overlay'}}
        temporary=target/(dataset_id+'.'+uuid.uuid4().hex+'.tmp');temporary.write_text(canonical(dataset),encoding='utf-8');temporary.replace(target/(dataset_id+'.json'));ids.append(dataset_id)
    return {'captureId':capture_id,'datasets':ids,'excludedOutsideWindow':capture['excludedOutsideWindow'],'source':'read-only durable reopen; no provider access'}

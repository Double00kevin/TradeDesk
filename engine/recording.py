"""Bounded, durable offline event store. Receipt order is distinct from source time.
No provider dependencies. SQLite transaction persists events, gaps, checkpoint and latest.
"""
import json, math, sqlite3
from collections import deque
from pathlib import Path
from .adapters import TransportFailure, TERMINAL

KINDS = {'trade', 'snapshot', 'quote', 'bar_final', 'bar_correction', 'bar_open'}

def normalize(raw, provider, received, origin='simulated'):
    allowed = {'kind','instrument','source_time','source_sequence','event_id','price','size',
               'side','bar_start','bar_end','open','high','low','close','volume','revision','target_id','session'}
    if set(raw) - allowed: raise ValueError('Unknown event field')
    e = dict(raw)
    if e.get('kind') not in KINDS or not isinstance(e.get('instrument'), str) or not e['instrument']:
        raise ValueError('Invalid event identity')
    for name in ('source_time',):
        if type(e.get(name)) not in (int,float) or not math.isfinite(e[name]): raise ValueError('Invalid time')
    if type(received) not in (int,float) or not math.isfinite(received): raise ValueError('Invalid receipt')
    if e.get('source_sequence') is not None and (type(e['source_sequence']) is not int or e['source_sequence'] < 0):
        raise ValueError('Invalid source sequence')
    if e.get('event_id') is not None and not isinstance(e['event_id'], str): raise ValueError('Invalid ID')
    for key in ('instrument','event_id','session','target_id'):
        if key in e and (not isinstance(e[key],str) or len(e[key])>128): raise ValueError('Invalid text')
    if e['kind'] == 'trade':
        for key in ('price','size'):
            if type(e.get(key)) not in (int,float) or not math.isfinite(e[key]) or e[key] <= 0: raise ValueError('Invalid trade')
        if e.get('side') not in ('buy','sell',None): raise ValueError('Invalid aggressor')
        e.setdefault('side',None)
    if e['kind'].startswith('bar_'):
        for key in ('bar_start','bar_end','open','high','low','close','volume'):
            if type(e.get(key)) not in (int,float) or not math.isfinite(e[key]): raise ValueError('Invalid bar')
        if e['bar_end'] <= e['bar_start'] or e['low'] > min(e['open'],e['close']) or e['high'] < max(e['open'],e['close']) or e['volume'] < 0: raise ValueError('Invalid OHLCV')
    e.update(provider=provider, received_at=received, available_at=max(received,e['source_time'],e.get('bar_end',e['source_time']) if e['kind'] in ('bar_final','bar_correction') else e['source_time']),
             provenance=origin, flags=[])
    if received < e['source_time']: e['flags'].append('clock_skew')
    e['wall_latency'] = None if received < e['source_time'] else received-e['source_time']
    return e

class Store:
    def __init__(self, path, max_events=10000, queue_limit=256, max_event_bytes=8192):
        if min(max_events,queue_limit,max_event_bytes)<1: raise ValueError('Invalid cap')
        self.path=Path(path); self.path.parent.mkdir(parents=True,exist_ok=True)
        self.db=sqlite3.connect(self.path)
        self.db.execute('PRAGMA journal_mode=WAL'); self.db.execute('PRAGMA synchronous=FULL')
        self.db.executescript('''CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, identity TEXT UNIQUE, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS latest(key TEXT PRIMARY KEY, seq INTEGER, body TEXT);
CREATE TABLE IF NOT EXISTS gaps(id INTEGER PRIMARY KEY, body TEXT);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, body TEXT);
CREATE TABLE IF NOT EXISTS owners(provider TEXT PRIMARY KEY, token TEXT NOT NULL);''')
        self.max_events=max_events; self.queue_limit=queue_limit; self.max_event_bytes=max_event_bytes
        self.queue=deque(); self.failure=None; self.rejected=0; self.duplicates=0
    def acquire(self, provider, token):
        try:
            with self.db: self.db.execute('INSERT INTO owners VALUES (?,?)',(provider,token))
        except sqlite3.IntegrityError: raise RuntimeError('New-app owner already held') from None
    def release(self, provider, token):
        with self.db: self.db.execute('DELETE FROM owners WHERE provider=? AND token=?',(provider,token))
    def enqueue(self, event):
        body=json.dumps(event,allow_nan=False,sort_keys=True)
        if len(body.encode())>self.max_event_bytes or len(self.queue)>=self.queue_limit:
            self.failure='capture-capacity';self.rejected+=1;return False
        self.queue.append(json.loads(body)); return True
    def flush(self, fail_disk=False):
        if not self.queue: return 0
        batch=list(self.queue)
        try:
            with self.db:
                if fail_disk: raise OSError('synthetic disk failure')
                count=self.db.execute('SELECT count(*) FROM events').fetchone()[0]
                for e in batch:
                    scope=f"{e['provider']}:{e.get('session','unknown')}:{e['instrument']}"
                    identity=f"{scope}:{e['kind']}:{e['event_id']}" if e.get('event_id') else None
                    if identity and self.db.execute('SELECT 1 FROM events WHERE identity=?',(identity,)).fetchone():
                        original=json.loads(self.db.execute('SELECT body FROM events WHERE identity=?',(identity,)).fetchone()[0])
                        same=all(original.get(k)==e.get(k) for k in ('price','size','side','source_time','revision','close','volume'))
                        if same: self.duplicates+=1;continue
                        e['flags'].append('conflicting_id');identity=None
                    if count >= self.max_events: raise OverflowError('Store cap; no deletion')
                    previous=self.db.execute('SELECT body FROM latest WHERE key=?',(scope,)).fetchone()
                    if previous:
                        p=json.loads(previous[0]);a=p.get('source_sequence');b=e.get('source_sequence')
                        if a is not None and b is not None and b>a+1:
                            gap={'scope':scope,'after':a,'before':b,'status':'unresolved','cause':'sequence'}
                            self.db.execute('INSERT INTO gaps(body) VALUES (?)',(json.dumps(gap),));e['flags'].append('gap')
                        if e['source_time']<p['source_time']: e['flags'].append('out_of_order')
                    if not e.get('event_id'):
                        e['flags'].append('identity_unknown')
                        if e['provenance']=='backfill':e['flags'].append('uncertain_overlap')
                    seq=self.db.execute('SELECT coalesce(max(seq),0)+1 FROM events').fetchone()[0]
                    e['sequence']=seq
                    body=json.dumps(e,sort_keys=True)
                    self.db.execute('INSERT INTO events VALUES (?,?,?)',(seq,identity,body));count+=1
                    if not previous or (e['source_time'],e.get('source_sequence') or -1)>=(p['source_time'],p.get('source_sequence') or -1):
                        self.db.execute('INSERT OR REPLACE INTO latest VALUES (?,?,?)',(scope,seq,body))
                    self.db.execute("INSERT OR REPLACE INTO meta VALUES ('checkpoint',?)",(json.dumps({'sequence':seq,'source_sequence':e.get('source_sequence'),'available_at':e['available_at']}),))
        except (OSError,sqlite3.Error,OverflowError):
            self.failure='disk-or-store-cap';return 0
        self.queue.clear();self.failure=None;return len(batch)
    def events(self): return [json.loads(r[0]) for r in self.db.execute('SELECT body FROM events ORDER BY seq')]
    def health(self):
        cp=self.db.execute("SELECT body FROM meta WHERE key='checkpoint'").fetchone()
        return {'mode':'offline','liveEnabled':False,'saved':self.db.execute('SELECT count(*) FROM events').fetchone()[0],
                'pending':len(self.queue),'failure':self.failure,'rejected':self.rejected,'duplicates':self.duplicates,
                'checkpoint':json.loads(cp[0]) if cp else None,'gaps':[json.loads(r[0]) for r in self.db.execute('SELECT body FROM gaps ORDER BY id')],
                'ownership':'new-app store only; legacy owners unknown','freshness':'historical/simulated; not market freshness',
                'roll':'explicit instrument/session; no automatic roll','limits':{'events':self.max_events,'queue':self.queue_limit,'eventBytes':self.max_event_bytes,'deletion':False}}
    def export(self, target):
        # SQLite backup creates a consistent transaction snapshot even with WAL present.
        dst=sqlite3.connect(target)
        try:self.db.backup(dst)
        finally:dst.close()
    def close(self): self.db.close()

def replay(events, cursor):
    trades=[];bars={};latest={}
    for e in events:
        if e['available_at']>cursor:continue
        key=(e['provider'],e['instrument'])
        previous=latest.get(key)
        if not previous or e['source_time']>=previous['source_time']:latest[key]=e
        if e['kind']=='trade':trades.append(e)
        if e['kind'] in ('bar_final','bar_correction'):
            bk=(*key,e['bar_start']);old=bars.get(bk)
            if not old or e.get('revision',0)>old.get('revision',0) or (e.get('revision',0)==old.get('revision',0) and e['sequence']>old['sequence']):bars[bk]=e
    return {'trades':trades,'bars':list(bars.values()),'latest':list(latest.values()),
            'volume':sum(e['size'] for e in trades),'unknownVolume':sum(e['size'] for e in trades if e['side'] is None)}

class Pipeline:
    def __init__(self,adapter,store,retry_limit=2,batch_limit=256):
        self.adapter,self.store=adapter,store;self.retry_limit=retry_limit;self.batch_limit=batch_limit
        self.state='idle';self.attempts=0
    def run(self,instrument,start,end,received):
        if self.state=='stopped' or self.adapter.stopped:return False
        if end<start:raise ValueError('Invalid backfill range')
        self.state='backfill'
        for attempt in range(self.retry_limit+1):
            self.attempts+=1
            try:
                rows=self.adapter.request('history',instrument=instrument,start=start,end=end,limit=self.batch_limit)
                if len(rows)>self.batch_limit:raise ValueError('Backfill exceeded cap')
                for raw in rows:
                    if not start<=raw['source_time']<=end or raw['instrument']!=instrument:raise ValueError('Backfill outside request')
                    e=normalize(raw,self.adapter.provider,received,'backfill')
                    if not self.store.enqueue(e):self.state='blocked';return False
                self.store.flush();self.state='ready' if self.store.failure is None else 'blocked';return self.state=='ready'
            except TransportFailure as exc:
                if exc.code in TERMINAL or exc.code=='stopped':self.state='stopped';return False
                self.state='reconnecting'
            except ValueError:
                self.state='stopped';return False
        self.state='stopped';return False

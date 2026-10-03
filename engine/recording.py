"""Bounded, durable offline event store. Receipt order is distinct from source time.
No provider dependencies. SQLite transaction persists events, gaps, checkpoint and latest.
"""
import json, math, sqlite3, uuid, hashlib, msvcrt
from collections import deque
from pathlib import Path
from .adapters import TransportFailure, TERMINAL

KINDS = {'trade', 'snapshot', 'quote', 'bar_final', 'bar_correction', 'bar_open','options_snapshot'}

def normalize(raw, provider, received, origin='simulated'):
    allowed = {'kind','instrument','source_time','source_sequence','event_id','price','size',
               'side','bar_start','bar_end','open','high','low','close','volume','revision','target_id','session','receipt_time','source_context','bid','ask','bid_size','ask_size','spot','contracts'}
    if set(raw) - allowed: raise ValueError('Unknown event field')
    if provider not in ('rithmic','schwab') or origin not in ('simulated','backfill','recorded'):
        raise ValueError('Invalid provenance')
    e = dict(raw)
    if 'receipt_time' in e:received=e.pop('receipt_time')
    if 'source_context' in e and (not isinstance(e['source_context'],dict) or len(json.dumps(e['source_context'],allow_nan=False))>4096):raise ValueError('Invalid source metadata')
    for key in ('bid','ask','bid_size','ask_size','spot'):
        if key in e and (type(e[key]) not in (int,float) or not math.isfinite(e[key]) or e[key]<0):raise ValueError('Invalid quote field')
    if e.get('kind')=='options_snapshot' and (not isinstance(e.get('contracts'),list) or len(e['contracts'])>12000):raise ValueError('Invalid options snapshot')
    if e.get('revision') is not None and (type(e['revision']) is not int or e['revision'] < 0): raise ValueError('Invalid revision')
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
    if e.get('source_context',{}).get('timeBasis')=='receipt':e['flags'].append('source_time_unknown')
    e['wall_latency'] = None if received < e['source_time'] else received-e['source_time']
    return e

class Store:
    def __init__(self, path, max_events=10000, queue_limit=256, max_event_bytes=8192):
        if min(max_events,queue_limit,max_event_bytes)<1: raise ValueError('Invalid cap')
        self.owner_handles={}
        self.ownership_root=Path(__file__).resolve().parents[1]/'runtime/phase4/ownership'
        self.ownership_root.mkdir(parents=True,exist_ok=True)
        self.path=Path(path); self.path.parent.mkdir(parents=True,exist_ok=True)
        self.db=sqlite3.connect(self.path)
        self.db.execute('PRAGMA journal_mode=WAL'); self.db.execute('PRAGMA synchronous=FULL')
        self.db.executescript('''CREATE TABLE IF NOT EXISTS events(seq INTEGER PRIMARY KEY, identity TEXT UNIQUE, body TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS latest(key TEXT PRIMARY KEY, seq INTEGER, body TEXT);
CREATE TABLE IF NOT EXISTS gaps(id INTEGER PRIMARY KEY, body TEXT);
CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY, body TEXT);
CREATE TABLE IF NOT EXISTS owners(provider TEXT PRIMARY KEY, token TEXT NOT NULL);''')
        self.max_events=max_events; self.queue_limit=queue_limit; self.max_event_bytes=max_event_bytes
        self.queue=deque(); self.failure=None; self.rejected=0; self.duplicates=0;self.write_errors=0
        row=self.db.execute("SELECT body FROM meta WHERE key='health'").fetchone()
        if row:
            saved=json.loads(row[0]);self.failure=saved['failure'];self.rejected=saved['rejected'];self.duplicates=saved['duplicates'];self.write_errors=saved.get('write_errors',0)
    def persist_health(self):
        try:
            with self.db:self.db.execute("INSERT OR REPLACE INTO meta VALUES ('health',?)",(json.dumps({'failure':self.failure,'rejected':self.rejected,'duplicates':self.duplicates,'write_errors':self.write_errors}),))
        except sqlite3.Error:pass  # Reporting itself can fail on a failed disk; in-memory status still visible.

    def acquire(self, provider, token):
        if provider not in ('rithmic','schwab') or provider in self.owner_handles:
            raise RuntimeError('New-app owner already held')
        handle=(self.ownership_root/(provider+'.lock')).open('a+b')
        try:
            if handle.seek(0,2)==0:handle.write(b'0');handle.flush()
            handle.seek(0);msvcrt.locking(handle.fileno(),msvcrt.LK_NBLCK,1)
        except OSError:
            handle.close();raise RuntimeError('New-app owner already held') from None
        try:
            # OS lifetime lock is authoritative. Once obtained, stale/copied advisory rows
            # may be replaced safely; no process metadata lookup or PID reuse assumption.
            with self.db:self.db.execute('INSERT OR REPLACE INTO owners VALUES (?,?)',(provider,token))
        except sqlite3.Error:
            handle.seek(0);msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1);handle.close();raise
        self.owner_handles[provider]=(token,handle)
    def release(self, provider, token):
        owner=self.owner_handles.get(provider)
        if not owner or owner[0]!=token:return
        try:
            with self.db:self.db.execute('DELETE FROM owners WHERE provider=? AND token=?',(provider,token))
        finally:
            handle=owner[1];handle.seek(0);msvcrt.locking(handle.fileno(),msvcrt.LK_UNLCK,1);handle.close();del self.owner_handles[provider]
    def enqueue(self, event):
        body=json.dumps(event,allow_nan=False,sort_keys=True)
        if len(body.encode())>self.max_event_bytes or len(self.queue)>=self.queue_limit:
            self.failure='capture-capacity';self.rejected+=1;self.persist_health();return False
        self.queue.append(json.loads(body)); return True
    def flush(self, fail_disk=False):
        if not self.queue: return 0
        batch=[json.loads(json.dumps(e)) for e in self.queue]  # Failed transactions must not mutate retry input.
        try:
            with self.db:
                if fail_disk: raise OSError('synthetic disk failure')
                count=self.db.execute('SELECT count(*) FROM events').fetchone()[0]
                duplicate_count=0
                for e in batch:
                    scope=f"{e['provider']}:{e.get('session','unknown')}:{e['instrument']}"
                    identity=f"{scope}:{e['kind']}:{e['event_id']}" if e.get('event_id') and e.get('session') else None
                    if identity and self.db.execute('SELECT 1 FROM events WHERE identity=?',(identity,)).fetchone():
                        original=json.loads(self.db.execute('SELECT body FROM events WHERE identity=?',(identity,)).fetchone()[0])
                        same=all(original.get(k)==e.get(k) for k in ('kind','instrument','source_time','source_sequence','price','size','side','bar_start','bar_end','open','high','low','close','volume','revision','target_id','session'))
                        if same: duplicate_count+=1;continue
                        e['flags'].append('conflicting_id')
                        payload={k:e.get(k) for k in ('kind','instrument','source_time','source_sequence','price','size','side','bar_start','bar_end','open','high','low','close','volume','revision','target_id','session')}
                        identity+=':conflict:'+hashlib.sha256(json.dumps(payload,sort_keys=True).encode()).hexdigest()
                        if self.db.execute('SELECT 1 FROM events WHERE identity=?',(identity,)).fetchone():
                            duplicate_count+=1;continue
                    if count >= self.max_events: raise OverflowError('Store cap; no deletion')
                    latest_key=scope+(':conflict' if 'conflicting_id' in e['flags'] else ':'+e['kind'])
                    previous=self.db.execute('SELECT body FROM latest WHERE key=?',(latest_key,)).fetchone()
                    if previous and 'conflicting_id' not in e['flags']:
                        p=json.loads(previous[0]);a=p.get('source_sequence');b=e.get('source_sequence')
                        if a is not None and b is not None and b>a+1:
                            gap={'scope':scope,'after':a,'before':b,'after_time':p['source_time'],'before_time':e['source_time'],'status':'unresolved','cause':'sequence'}
                            self.db.execute('INSERT INTO gaps(body) VALUES (?)',(json.dumps(gap),));e['flags'].append('gap')
                        if e['source_time']<p['source_time'] or (a is not None and b is not None and b<a): e['flags'].append('out_of_order')
                    if not identity:
                        e['flags'].append('identity_unknown')
                        if e['provenance']=='backfill':e['flags'].append('uncertain_overlap')
                    seq=self.db.execute('SELECT coalesce(max(seq),0)+1 FROM events').fetchone()[0]
                    e['sequence']=seq
                    body=json.dumps(e,sort_keys=True)
                    self.db.execute('INSERT INTO events VALUES (?,?,?)',(seq,identity,body));count+=1
                    if previous:p=json.loads(previous[0])
                    if not previous or (e['source_time'],e.get('source_sequence') or -1)>=(p['source_time'],p.get('source_sequence') or -1):
                        self.db.execute('INSERT OR REPLACE INTO latest VALUES (?,?,?)',(latest_key,seq,body))
                    # Sequence coverage may recover while ID-less trade completeness remains unknown.
                    for gid,gbody in self.db.execute('SELECT id,body FROM gaps').fetchall():
                        gap=json.loads(gbody)
                        if gap['scope']!=scope or gap['status']!='unresolved':continue
                        known={json.loads(r[0]).get('source_sequence') for r in self.db.execute('SELECT body FROM events') if json.loads(r[0])['provider']==e['provider'] and json.loads(r[0])['instrument']==e['instrument'] and json.loads(r[0]).get('session')==e.get('session')}
                        observed=sorted(n for n in known if n is not None and gap['after']<n<gap['before'])
                        gap['observed']=observed
                        if len(observed)==gap['before']-gap['after']-1:gap['status']='sequence-covered; event completeness unknown without source identity contract'
                        self.db.execute('UPDATE gaps SET body=? WHERE id=?',(json.dumps(gap),gid))
                    self.db.execute("INSERT OR REPLACE INTO meta VALUES ('checkpoint',?)",(json.dumps({'sequence':seq,'source_sequence':e.get('source_sequence'),'source_time':e['source_time'],'available_at':e['available_at']}),))
        except (OSError,sqlite3.Error,OverflowError):
            self.failure='disk-or-store-cap';self.write_errors+=1;self.persist_health();return 0
        self.duplicates+=duplicate_count;self.queue.clear();self.failure=None;self.persist_health();return len(batch)
    def events(self): return [json.loads(r[0]) for r in self.db.execute('SELECT body FROM events ORDER BY seq')]
    def health(self):
        cp=self.db.execute("SELECT body FROM meta WHERE key='checkpoint'").fetchone()
        return {'mode':'offline','liveEnabled':False,'saved':self.db.execute('SELECT count(*) FROM events').fetchone()[0],
                'pending':len(self.queue),'auditConflicts':sum('conflicting_id' in e['flags'] for e in self.events()),'failure':self.failure,'rejected':self.rejected,'duplicates':self.duplicates,'writeErrors':self.write_errors,
                'checkpoint':json.loads(cp[0]) if cp else None,'gaps':[json.loads(r[0]) for r in self.db.execute('SELECT body FROM gaps ORDER BY id')],
                'ownership':'OS lifetime locks in this repository runtime/phase4/ownership across new-app stores/trials; legacy owners unknown','freshness':'historical/simulated; not market freshness',
                'roll':'explicit instrument/session; no automatic roll','queueDurability':'buffered until commit; crash may lose pending entries','limits':{'events':self.max_events,'queue':self.queue_limit,'eventBytes':self.max_event_bytes,'deletion':False}}
    def export(self, target):
        # SQLite backup creates a consistent transaction snapshot even with WAL present.
        dst=sqlite3.connect(target)
        try:self.db.backup(dst)
        finally:dst.close()
    def close(self):
        for provider,(token,_) in list(self.owner_handles.items()):self.release(provider,token)
        self.db.close()

def replay(events, cursor):
    trades=[];bars={};latest={};conflicts=[]
    for e in events:
        if e['available_at']>cursor:continue
        if 'conflicting_id' in e['flags']:
            conflicts.append(e);continue
        key=(e['provider'],e['instrument'])
        previous=latest.get(key)
        if not previous or e['source_time']>=previous['source_time']:latest[key]=e
        if e['kind']=='trade':trades.append(e)
        if e['kind'] in ('bar_final','bar_correction'):
            bk=(*key,e['bar_start']);old=bars.get(bk)
            if not old or e.get('revision',0)>old.get('revision',0) or (e.get('revision',0)==old.get('revision',0) and e['sequence']>old['sequence']):bars[bk]=e
    return {'trades':trades,'bars':list(bars.values()),'latest':list(latest.values()),'conflicts':conflicts,
            'volume':sum(e['size'] for e in trades),'uncertainOverlapVolume':sum(e['size'] for e in trades if 'uncertain_overlap' in e['flags']),'volumeBasis':'retained observed event sizes; ID-less overlap may include uncertain duplicates','unknownVolume':sum(e['size'] for e in trades if e['side'] is None)}

class Pipeline:
    def __init__(self,adapter,store,retry_limit=2,batch_limit=256):
        self.adapter,self.store=adapter,store;self.retry_limit=retry_limit;self.batch_limit=batch_limit
        self.state='idle';self.attempts=0;self.token=uuid.uuid4().hex
    def run(self,instrument,start,end,received):
        return self.owned(lambda:self.backfill(instrument,start,end,received))
    def owned(self,action):
        if self.state=='stopped' or self.adapter.stopped:return False
        try:self.store.acquire(self.adapter.provider,self.token)
        except RuntimeError:self.state='owner-blocked';return False
        try:return action()
        finally:self.store.release(self.adapter.provider,self.token)
    def backfill(self,instrument,start,end,received):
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
            except (ValueError,KeyError,TypeError):
                self.state='stopped';return False
        self.state='stopped';return False

    def startup(self,instrument,start,end,received,overlap=1):
        return self.owned(lambda:self.startup_capture(instrument,start,end,received,overlap))
    def startup_capture(self,instrument,start,end,received,overlap=1):
        """Finite simulated backfill then ticker capture; never an external stream.
        Restart overlaps latest saved source time, preserving ID-less ambiguity.
        """
        history=[e['source_time'] for e in self.store.events() if e['instrument']==instrument and e['provider']==self.adapter.provider and 'conflicting_id' not in e['flags']]
        request_start=start
        if history:start=max(start,max(history)-overlap)
        unresolved=[g for g in self.store.health()['gaps'] if g['status']=='unresolved' and g['scope'].startswith(self.adapter.provider+':') and g['scope'].endswith(':'+instrument)]
        if unresolved:
            start=max(request_start,min(start,min(g.get('after_time',request_start) for g in unresolved)))
        if not self.backfill(instrument,start,end,received):return False
        if any(g['status']=='unresolved' and g['scope'].startswith(self.adapter.provider+':') and g['scope'].endswith(':'+instrument) for g in self.store.health()['gaps']):
            self.state='incomplete-backfill';return False
        self.state='capture'
        try:
            rows=self.adapter.request('trade' if self.adapter.provider=='rithmic' else ('stream' if getattr(self.adapter.transport,'mapper',None) is not None else 'quote'),instrument=instrument,limit=self.batch_limit)
            if len(rows)>self.batch_limit:raise ValueError('Capture exceeded cap')
            for raw in rows:
                if raw['instrument']!=instrument:raise ValueError('Capture instrument mismatch')
                if not self.store.enqueue(normalize(raw,self.adapter.provider,received,'simulated')):
                    self.state='blocked';return False
            self.store.flush();self.state='ready' if self.store.failure is None else 'blocked';return self.state=='ready'
        except TransportFailure as exc:
            # Finite simulation returns to explicit backfill, never fights another owner.
            self.state='stopped' if exc.code in TERMINAL else 'recovery-required';return False
        except (ValueError,KeyError,TypeError):
            self.state='stopped';return False

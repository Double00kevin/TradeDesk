"""Owned .NET plug-in recording contract. Importing this module performs no IO.
SDK observations are data, never instructions. No Protocol fallback or credentials here.
"""
import copy, json, math, time, uuid
from pathlib import Path
from .recording import Store

CONTRACTS = ('NQZ6', 'ESZ6')
KINDS = {'trade', 'quote', 'history_bar', 'history_end', 'book_begin', 'dbo', 'book_end', 'status'}
MAX_FRAME = 8192

def replace_snapshot(temporary, target, *, replace=None, sleep=time.sleep):
    replace=replace or (lambda:temporary.replace(target))
    for attempt in range(8):
        try:replace();return
        except PermissionError:
            if attempt==7:raise
            sleep(.02)  # Windows sharing violations; bounded, atomic, no partial-write fallback.

def number(value, integer=False, minimum=0):
    if type(value) not in ((int,) if integer else (int, float)) or not math.isfinite(value) or value < minimum:
        raise ValueError('invalid-number')
    if integer and value>9007199254740991:raise ValueError('integer-precision-limit')
    return value

def validate_frame(value):
    if not isinstance(value, dict) or len(json.dumps(value, allow_nan=False).encode()) > MAX_FRAME:
        raise ValueError('frame-limit')
    common = {'v', 'n', 'epoch', 'kind', 'instrument', 'source_time', 'source_basis', 'received_at', 'data'}
    if set(value) != common or type(value['v']) is not int or value['v'] != 1 or value['kind'] not in KINDS:
        raise ValueError('frame-contract')
    number(value['n'], True, 1); number(value['epoch'], True, 1)
    number(value['source_time']); number(value['received_at'])
    if value['source_basis'] not in ('exchange','provider','receipt'):raise ValueError('time-basis')
    if value['instrument'] not in CONTRACTS and not (value['kind'] == 'status' and value['instrument'] == 'bridge'):
        raise ValueError('instrument')
    d = value['data']
    if not isinstance(d, dict): raise ValueError('payload')
    keys = {
        'trade': {'price', 'size'}, 'quote': {'side', 'price', 'size', 'valid'},
        'history_bar': {'start', 'end', 'sdk_start', 'sdk_start_usecs', 'sdk_end', 'sdk_end_usecs', 'open', 'high', 'low', 'close', 'volume'},
        'history_end': {'start', 'end', 'rp'}, 'book_begin': {'aggregated'},
        'dbo': {'id', 'image', 'op', 'side', 'price', 'size', 'size_valid', 'priority', 'previous_price', 'update_type'},
        'book_end': {'rp'}, 'status': {'state', 'reason'}}
    if set(d) != keys[value['kind']]: raise ValueError('payload-contract')
    k = value['kind']
    if k == 'trade': number(d['price'], minimum=.000001); number(d['size'], True, 1)
    if k == 'quote':
        if d['side'] not in ('bid', 'ask') or type(d['valid']) is not bool: raise ValueError('quote')
        number(d['price']); number(d['size'], True)
        if d['valid'] and d['price'] <= 0: raise ValueError('quote-price')
    if k in ('history_bar', 'history_end'):
        number(d['start'], True); number(d['end'], True)
        if d['start'] % 60 or d['end'] <= d['start']: raise ValueError('history-range')
        if k == 'history_end': number(d['rp'], True)
        else:
            if d['end'] != d['start'] + 60: raise ValueError('history-minute')
            number(d['sdk_start'],True);number(d['sdk_start_usecs'],True)
            if not d['start']<=d['sdk_start']<d['end'] or d['sdk_start_usecs']>999999:raise ValueError('history-start')
            number(d['sdk_end'],True);number(d['sdk_end_usecs'],True)
            if d['sdk_end_usecs']>999999:raise ValueError('history-microseconds')
            for key in ('open', 'high', 'low', 'close'): number(d[key], minimum=.000001)
            number(d['volume'], True)
            if d['low'] > min(d['open'], d['close']) or d['high'] < max(d['open'], d['close']): raise ValueError('ohlc')
    if k == 'book_begin' and type(d['aggregated']) is not bool: raise ValueError('aggregator')
    if k == 'book_end': number(d['rp'], True)
    if k == 'dbo':
        if not isinstance(d['id'], str) or not 1 <= len(d['id']) <= 128 or any(ord(c)<32 for c in d['id']): raise ValueError('order-id')
        if type(d['image']) is not bool or type(d['size_valid']) is not bool or d['op'] not in ('upsert', 'delete') or d['side'] not in ('bid', 'ask', ''): raise ValueError('dbo')
        number(d['price'])
        if d['size_valid']: number(d['size'], True)
        if d['op'] == 'upsert' and (d['price'] <= 0 or d['side'] == ''): raise ValueError('dbo-fields')
        if not isinstance(d['priority'],str) or len(d['priority'])>128 or any(ord(c)<32 for c in d['priority']):raise ValueError('priority')
        if d['previous_price'] is not None:number(d['previous_price'])
        if d['update_type'] not in ('image','new','change','delete') or (d['update_type']=='image')!=d['image'] or (d['update_type']=='delete')!=(d['op']=='delete'):raise ValueError('dbo-update-type')
    if k == 'status':
        if d['state'] not in ('connecting', 'connected', 'reconnecting', 'stopped', 'blocked') or d['reason'] not in (
            'manual-start', 'login-complete', 'disconnect', 'operator-stop', 'forced-logout', 'login-rejected',
            'sdk-error', 'capacity', 'ipc-frame-capacity', 'callback-queue-capacity', 'output-pipe-failure', 'deadline', 'cleanup-returned', 'cleanup-incomplete', 'administrative-error', 'quiet-heartbeat'):
            raise ValueError('status')
    return copy.deepcopy(value)

class Projection:
    """Deterministic ordered projection, reconstructed only from committed observations.
    ID-less trades are never deduplicated with invented exchange IDs. History supersedes,
    rather than adds to, overlapping closed minute trade volume.
    """
    def __init__(self, history_start, history_end):
        if history_start % 60 or history_end % 60 or not 0 < history_end-history_start <= 3600: raise ValueError('window')
        self.history_start, self.history_end = history_start, history_end
        self.bars = {s: {} for s in CONTRACTS}; self.quotes = {s: {} for s in CONTRACTS}
        self.books = {}; self.history = {}; self.epoch = 0; self.state = 'stopped'; self.reason = 'not-started'
        self.gaps = []; self.sequence = 0; self.last_receipt = None; self.last_market_receipt = None; self.conflicts = 0;self.cleanup='unverified';self.terminal_reason=None
    def fork(self, frames):
        """Copy only mutable containers touched by this batch, not every order payload.
        Orders/history row values are replaced, never mutated by apply. Failed batch
        still discards all candidate mutations before any durable commit/publication.
        """
        result=copy.copy(self);result.gaps=list(self.gaps)
        result.bars=dict(self.bars);result.books=dict(self.books);result.quotes=dict(self.quotes);result.history=dict(self.history)
        touched={f['instrument'] for f in frames if f['kind'] in ('dbo','book_end')}
        for s in touched:
            if s in self.books:
                book=self.books[s];result.books[s]=dict(book)
                result.books[s]['orders']=dict(book['orders']);result.books[s]['touched']=set(book['touched'])
                if 'patches' in book:result.books[s]['patches']=dict(book['patches'])
        for s in {f['instrument'] for f in frames if f['kind'] in ('trade','history_end')}:
            result.bars[s]=copy.deepcopy(self.bars[s])
        for s in {f['instrument'] for f in frames if f['kind']=='quote'}:result.quotes[s]=dict(self.quotes[s])
        for s in {f['instrument'] for f in frames if f['kind'] in ('history_bar','history_end')}:
            if s in self.history:
                result.history[s]=dict(self.history[s]);result.history[s]['rows']=dict(self.history[s]['rows'])
        return result
    def apply(self, event):
        f = event['source_context']['frame']; k, s, d = f['kind'], f['instrument'], f['data']
        self.sequence = event['sequence']; self.last_receipt = f['received_at']
        if f['epoch'] != self.epoch:
            if self.epoch:
                self.gaps.append({'afterReceipt': self.last_epoch_receipt, 'beforeReceipt': f['received_at'], 'status': 'unresolved-tick-and-depth-coverage'})
            self.epoch = f['epoch']; self.books = {}; self.quotes = {s: {} for s in CONTRACTS}; self.history = {};self.cleanup='unverified';self.terminal_reason=None
        self.last_epoch_receipt = f['received_at']
        if k in ('trade','quote','dbo'): self.last_market_receipt = f['received_at']
        if k == 'status':
            self.state, self.reason = d['state'], d['reason']
            if d['reason'] in ('cleanup-returned','cleanup-incomplete'):self.cleanup=d['reason']
            elif d['state'] in ('stopped','blocked','reconnecting'):self.terminal_reason=d['reason']
            return
        if k == 'trade':
            minute = int(f['source_time']//60)*60
            bars = self.bars[s]; old = bars.get(minute)
            # Preserve observations in Store; a replayed historical bar remains authoritative
            # for this closed minute. Its overlap is explicitly unknown, never summed.
            if old and old['basis'] == 'history': old['overlapUnknown'] = True; return
            if old:
                old['high'] = max(old['high'], d['price']); old['low'] = min(old['low'], d['price'])
                if f['source_time'] >= old['lastTradeTime']: old['close'] = d['price']; old['lastTradeTime'] = f['source_time']
                if f['source_time'] < old['firstTradeTime']: old['open'] = d['price']; old['firstTradeTime'] = f['source_time']
                old['volume'] += d['size']; old['revision'] += 1; old['receiptTime'] = f['received_at']
                number(old['volume'],True)
            else:
                bars[minute] = dict(time=minute, open=d['price'], high=d['price'], low=d['price'], close=d['price'], volume=d['size'],
                    firstTradeTime=f['source_time'], lastTradeTime=f['source_time'], revision=0, basis='observed-trades', finality='forming',
                    availableTime=f['received_at'], receiptTime=f['received_at'], overlapUnknown=False)
            newest = max(bars)
            for start, bar in bars.items():
                if bar['basis'] != 'history': bar['finality'] = 'locally-closed; finality-unverified' if start < newest else 'forming'
            if len(bars) > 10000: raise ValueError('bar-cap')
        elif k == 'quote': self.quotes[s][d['side']] = {**d, 'receiptTime': f['received_at']}
        elif k == 'history_bar':
            if not self.history_start <= d['start'] < self.history_end: raise ValueError('history-outside-window')
            pending = self.history.setdefault(s, {'rows': {}, 'complete': False, 'rp': None})
            if pending['complete']: raise ValueError('history-after-terminal')
            old = pending['rows'].get(d['start'])
            if old and old != d: self.conflicts += 1; raise ValueError('history-conflict')
            pending['rows'][d['start']] = copy.deepcopy(d)
        elif k == 'history_end':
            if d['start'] != self.history_start or d['end'] != self.history_end: raise ValueError('history-terminal-range')
            pending = self.history.setdefault(s, {'rows': {}, 'complete': False, 'rp': None})
            if pending['complete']: raise ValueError('duplicate-history-terminal')
            pending['complete'] = True; pending['rp'] = d['rp']
            if d['rp'] == 0:
                for start, row in pending['rows'].items():
                    old = self.bars[s].get(start)
                    self.bars[s][start] = {k: row[k] for k in ('open','high','low','close','volume')}
                    self.bars[s][start].update(time=start, basis='history', finality='historical-observation; finality-unverified',
                        revision=(old or {}).get('revision', -1)+1, overlapUnknown=bool(old), availableTime=f['received_at'], receiptTime=f['received_at'])
        elif k == 'book_begin':
            if d['aggregated']: self.books[s] = {'state': 'unsupported-aggregated', 'orders': {}, 'touched': set()}; return
            self.books[s] = {'state': 'rebuilding', 'orders': {}, 'touched': set(), 'patches': {}, 'images': 0, 'updates': 0, 'deletes': 0}
        elif k == 'dbo':
            book = self.books.get(s)
            if not book or book['state'] not in ('rebuilding', 'ready', 'incomplete'): raise ValueError('dbo-before-rebuild')
            if d['image']:
                if book['state'] != 'rebuilding': raise ValueError('image-after-terminal')
                book['images'] += 1
                if d['id'] in book['touched'] and d['id'] not in book['patches']: return
            else:
                book['updates'] += 1
                if book['state'] == 'rebuilding': book['touched'].add(d['id'])
            if d['op'] == 'delete':
                book['orders'].pop(d['id'], None); book['patches'].pop(d['id'], None); book['deletes'] += 1
            else:
                order=copy.deepcopy(d)
                prior=book['orders'].get(d['id'])
                patch=book['patches'].get(d['id'])
                if d['image'] and patch:
                    order.update(patch)  # Live fields override image; absent fields come from image.
                elif not d['size_valid']:
                    if prior and prior['size_valid']: order['size']=prior['size'];order['size_valid']=True
                    else: order['size']=None
                if order['size_valid']:
                    book['patches'].pop(d['id'],None)
                else:
                    patch=copy.deepcopy(order);patch.pop('size');patch.pop('size_valid')
                    book['patches'][d['id']]=patch
                book['orders'][d['id']]=order
            if book['state'] in ('ready','incomplete'):
                book['state']='incomplete' if book['patches'] else 'ready'
            if len(book['orders']) > 100000 or len(book['touched']) > 100000: raise ValueError('book-cap')
        elif k == 'book_end':
            book = self.books.get(s)
            if not book or book['state'] != 'rebuilding': raise ValueError('book-terminal-unmatched')
            book['rp'] = d['rp']; book['state'] = ('incomplete' if book['patches'] else 'ready') if d['rp'] == 0 else 'error'; book['touched'].clear()
    def snapshot(self, now=None):
        now = time.time() if now is None else now
        datasets = []
        for s in CONTRACTS:
            bars = [copy.deepcopy(b) for _, b in sorted(self.bars[s].items())]
            datasets.append(dict(id='rithmic-'+s.lower(), instrument=s[:2], contract=s, kind='recorded', source='RApiPlus.NET plug-in observations',
                intervalSeconds=60, quality='bounded observations; finality and full-session completeness unverified', bars=bars,
                provenance={'provider':'rithmic', 'liveObservation': True, 'origin':'owned-plugin', 'noAutomaticRoll':True}))
        books = {}
        for s, b in self.books.items():
            books[s] = {k:v for k,v in b.items() if k not in ('orders','touched','patches')}
            unresolved=len(b.get('patches',{}))
            complete=not unresolved and all(o.get('size_valid') and type(o.get('size')) is int and o['size']>=0 for o in b['orders'].values())
            observed_state='incomplete' if b['state']=='ready' and not complete else b['state']
            usable=self.state=='connected' and observed_state=='ready' and complete
            books[s].update(observedState=observed_state,state=observed_state if self.state=='connected' else 'unavailable',usable=usable,
                unresolvedOrders=unresolved,activeOrders=len(b['orders']),
                bidVolume=sum(o['size'] for o in b['orders'].values() if o['side']=='bid') if usable else None,
                askVolume=sum(o['size'] for o in b['orders'].values() if o['side']=='ask') if usable else None, coverage='live observed DBO; implied excluded; sequence completeness unknown')
        quotes=copy.deepcopy(self.quotes)
        if self.state!='connected':
            for sides in quotes.values():
                for q in sides.values():q['observedValid']=q['valid'];q['valid']=False
        histories = {s: {'complete':p['complete'], 'rp':p['rp'], 'rows':len(p['rows']), 'missingSlots':(self.history_end-self.history_start)//60-len(p['rows'])} for s,p in self.history.items()}
        return dict(v=1, sequence=self.sequence, epoch=self.epoch, state=self.state, reason=self.reason, generatedAt=now, lastReceipt=self.last_receipt,
            datasets=datasets, quotes=quotes, books=books, history=histories, gaps=copy.deepcopy(self.gaps[-100:]), conflicts=self.conflicts,lastMarketReceipt=self.last_market_receipt,
            historyRange={'start':self.history_start,'end':self.history_end},cleanup=self.cleanup,terminalReason=self.terminal_reason,freshness='receipt age only; market/session completeness unknown')

class Capture:
    def __init__(self, root, start, end, *, max_events=2000000, publish=True):
        self.root = Path(root); self.root.mkdir(parents=True, exist_ok=True)
        self.store = Store(self.root/'events.sqlite', max_events=max_events, queue_limit=256, max_event_bytes=16384)
        self.token = uuid.uuid4().hex; self.owned = False; self.last_n = 0; self.last_epoch = 0; self.publish_enabled = publish
        self.projection = Projection(start, end); self.recent = []
        # On restart reconstruct prior epochs with their own saved range before admitting
        # a new connection. No synthetic restart finality or recovered tick-gap claim.
        saved_range = None
        for e in self.store.events():
            r = e['source_context'].get('historyRange')
            if r != saved_range:
                self.projection.history_start, self.projection.history_end = r['start'], r['end']; self.projection.history = {}; saved_range = r
            self.projection.apply(e); self.recent.append(e)
        self.recent = self.recent[-256:]; self.projection.history_start, self.projection.history_end = start, end; self.projection.history = {}
    def acquire(self): self.store.acquire('rithmic', self.token); self.owned = True
    def accept(self, raw):
        return self.accept_many([raw])
    def accept_many(self, raws):
        if not self.owned: raise RuntimeError('owner-required')
        if not 1<=len(raws)<=128: raise ValueError('batch-cap')
        # Validate all frames first, then fork only containers the batch may mutate.
        frames=[validate_frame(raw) for raw in raws]
        candidate = self.projection.fork(frames)
        last_epoch,last_n=self.last_epoch,self.last_n;events=[]
        seq = self.store.db.execute('SELECT coalesce(max(seq),0)+1 FROM events').fetchone()[0]
        for f in frames:
            if f['epoch'] < last_epoch or (f['epoch'] == last_epoch and f['n'] != last_n+1) or (f['epoch'] > last_epoch and f['n'] != 1): raise ValueError('ipc-order-gap')
            event = dict(kind=f['kind'], instrument=f['instrument'], provider='rithmic', session='connection-'+str(f['epoch']),
                source_time=f['source_time'], source_sequence=None, received_at=f['received_at'], available_at=f['received_at'],
                provenance='backfill' if f['kind'].startswith('history_') else 'recorded', flags=['identity_unknown'],
                source_context={'frame':f, 'historyRange':{'start':candidate.history_start,'end':candidate.history_end}, 'sourceSequence':'unknown; IPC ordinal is local only'})
            event['sequence'] = seq; candidate.apply(event);events.append(event);seq+=1;last_epoch,last_n=f['epoch'],f['n']
        for event in events:
            if not self.store.enqueue(event):raise RuntimeError('durable-write-failed')
        if self.store.flush()!=len(events) or self.store.failure:raise RuntimeError('durable-write-failed')
        self.last_n, self.last_epoch = last_n,last_epoch; self.projection = candidate
        # Publish the exact committed rows, including Store audit flags, rather
        # than the pre-transaction copies. Receipt order is still the DB sequence.
        committed=[json.loads(r[0]) for r in self.store.db.execute('SELECT body FROM events WHERE seq>=? AND seq<? ORDER BY seq',(seq-len(events),seq))]
        if len(committed)!=len(events):raise RuntimeError('committed-checkpoint-mismatch')
        self.recent.extend(committed); self.recent = self.recent[-256:]
    def publish(self, state=None, reason=None):
        if state: self.projection.state, self.projection.reason = state, reason
        if not self.publish_enabled: return
        value = self.projection.snapshot(); value['events'] = self.recent
        value['capture']={'pending':len(self.store.queue),'failure':self.store.failure,'rejected':self.store.rejected,'writeErrors':self.store.write_errors,'maxEvents':self.store.max_events}
        if hasattr(self,'diagnostic'):value['capture']['diagnostic']=copy.deepcopy(self.diagnostic)
        value['ownerToken'] = self.token  # Non-secret random run identity, not an auth credential.
        data = json.dumps(value, allow_nan=False, separators=(',',':'))
        if len(data.encode()) > 16*1024*1024: raise RuntimeError('snapshot-cap')
        temporary = self.root/('snapshot-'+self.token+'.tmp'); temporary.write_text(data, encoding='utf-8'); replace_snapshot(temporary,self.root/'snapshot.json')
    def close(self): self.store.close(); self.owned = False

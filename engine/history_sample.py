"""Bounded archive importer. All source arguments explicit; offline export reads own store only."""
import hashlib,json,math,sqlite3,uuid,subprocess
from datetime import datetime,timezone
from pathlib import Path

CONTRACTS=('NQZ6','ESZ6')
FINALITY='unverified archival observation'
UNITS=dict(price='index points',volume='contracts',time='Unix seconds UTC minute start')

def validate_window(start,end):
 if type(start) is not int or type(end) is not int or start%60 or end%60 or not 0<end-start<=86400:raise ValueError('invalid bounded selection window')

def retained_bar(row,provider,contract):
 if row.get('symbol')!=contract:raise ValueError('retained row contract mismatch')
 if 'interval_seconds' in row and (type(row['interval_seconds']) is not int or row['interval_seconds']!=60):raise ValueError('retained row interval mismatch')
 if provider=='databento':
  if row.get('provider')!='databento' or row.get('dataset')!='GLBX.MDP3' or row.get('schema')!='ohlcv-1m':raise ValueError('retained row provider/dataset/schema mismatch')
  dt=datetime.fromisoformat(row['timestamp'].replace('Z','+00:00'))
  if dt.tzinfo is None or dt.microsecond or dt.second:raise ValueError('retained row minute timestamp mismatch')
  time=int(dt.timestamp())
 else:
  if row.get('source')!='rithmic_paper_trading' or row.get('interval_seconds')!=60 or type(row.get('interval_seconds')) is not int:raise ValueError('retained row source/interval mismatch')
  if ('provider' in row and row['provider']!='rithmic') or ('schema' in row and row['schema']!='ohlcv-1m'):raise ValueError('retained row provider/schema mismatch')
  time_ms=row['bar_start_ms']
  if type(time_ms) is not int or time_ms%60000:raise ValueError('retained row millisecond minute timestamp mismatch')
  time=time_ms//1000
 return dict(time=time,**{k:row[k] for k in ('open','high','low','close','volume')})

def canonical(value):return json.dumps(value,sort_keys=True,separators=(',',':'),allow_nan=False)
def digest(path):
 h=hashlib.sha256()
 with Path(path).open('rb') as f:
  for block in iter(lambda:f.read(1024*1024),b''):h.update(block)
 return h.hexdigest()
def stamp(value):
 d=datetime.fromisoformat(value.replace('Z','+00:00'))
 if d.tzinfo is None:raise ValueError('UTC offset required')
 return int(d.timestamp())
def readonly(path):
 c=sqlite3.connect(Path(path).resolve().as_uri()+'?mode=ro',uri=True);c.row_factory=sqlite3.Row;c.execute('PRAGMA query_only=ON');c.execute('BEGIN');return c
def missing(bars,start,end):
 seen={b['time'] for b in bars};spans=[]
 for t in range(start,end,60):
  if t in seen:continue
  if spans and spans[-1]['endExclusive']==t:spans[-1]['endExclusive']+=60;spans[-1]['minutes']+=1
  else:spans.append(dict(start=t,endExclusive=t+60,minutes=1))
 return spans
def compare(left,right):
 a={b['time']:b for b in left};b={r['time']:r for r in right};common=sorted(a.keys()&b.keys());conflicts=[]
 for t in common:
  fields=[k for k in ('open','high','low','close','volume') if a[t][k]!=b[t][k]]
  if fields:conflicts.append(dict(time=t,fields=fields,left={k:a[t][k] for k in fields},right={k:b[t][k] for k in fields}))
 return dict(overlapMinutes=len(common),identicalMinutes=len(common)-len(conflicts),conflicts=conflicts,leftOnly=len(a.keys()-b.keys()),rightOnly=len(b.keys()-a.keys()),policy='Separate provider datasets; no merge, preference, repair or conflict suppression')
def validate_bar(b,start,end):
 if not start<=b['time']<end or b['time']%60:raise ValueError('invalid time')
 if not all(math.isfinite(b[k]) for k in ('open','high','low','close','volume')) or b['volume']<0 or b['low']>min(b['open'],b['close']) or b['high']<max(b['open'],b['close']) or b['low']>b['high']:raise ValueError('invalid OHLCV')

def import_sample(seed,rithmic,trades,raw_dir,out,start,end):
 start,end=stamp(start),stamp(end)
 if start%60 or end%60 or not 0<end-start<=86400:raise ValueError('sample capped at 24h, minute aligned')
 out=Path(out);out.mkdir(parents=True,exist_ok=True)
 store=out/'sample.sqlite'
 if store.exists():raise ValueError('sample exists; choose a new sample directory; no overwrite')
 paths=[Path(p).resolve() for p in (seed,rithmic,trades)]
 evidence=[]
 for p in paths:
  files=[q for q in (p,Path(str(p)+'-wal')) if q.exists()]
  evidence.append(dict(path=str(p),sourceCommit=subprocess.check_output(['git','rev-parse','HEAD'],cwd=p.parents[2],text=True).strip(),files=[dict(path=str(q),bytes=q.stat().st_size,sha256=digest(q)) for q in files],scope='Main and existing WAL bytes; not whole archive coverage or authenticity'))
 datasets=[];rows_by={};raw_lineage=[]
 for provider,path in zip(('databento','rithmic'),paths[:2]):
  c=readonly(path)
  try:
   for contract in CONTRACTS:
    if provider=='databento':
     begin=datetime.fromtimestamp(start,timezone.utc).isoformat();finish=datetime.fromtimestamp(end,timezone.utc).isoformat()
     rows=[dict(r) for r in c.execute("SELECT * FROM historical_bars WHERE provider='databento' AND dataset='GLBX.MDP3' AND schema='ohlcv-1m' AND symbol=? AND timestamp>=? AND timestamp<? ORDER BY timestamp LIMIT 1441",(contract,begin,finish))]
     bars=[dict(time=stamp(r['timestamp']),**{k:r[k] for k in ('open','high','low','close','volume')},finality=FINALITY) for r in rows]
     # Preserve the two selected daily DBNs and conversion/CSV lineage, never the whole archive.
     for manifest in Path(raw_dir).glob('*'+contract.lower()+'*conversion.json'):
      m=json.loads(manifest.read_text());hashes={r['source_file_sha256'] for r in rows}
      if m['csv_sha256'] not in hashes:continue
      for name,key in (('source_dbn','source_sha256'),('csv','csv_sha256')):
       p=manifest.parent/Path(m[name].replace('\\','/')).name
       if digest(p)!=m[key]:raise ValueError('raw lineage hash mismatch')
       dest=out/'raw'/p.name;dest.parent.mkdir(exist_ok=True);dest.write_bytes(p.read_bytes())
       raw_lineage.append(dict(file=str(dest.relative_to(out)),sha256=m[key],bytes=dest.stat().st_size,original=str(p),role=name))
      dest=out/'raw'/manifest.name;dest.write_bytes(manifest.read_bytes());raw_lineage.append(dict(file=str(dest.relative_to(out)),sha256=digest(dest),original=str(manifest),role='conversion metadata; historical assertions only'))
     if rows and not {r['source_file_sha256'] for r in rows} <= {r['sha256'] for r in raw_lineage}:raise ValueError('missing selected raw lineage')
    else:
     rows=[dict(r) for r in c.execute('SELECT * FROM rithmic_bars WHERE symbol=? AND interval_seconds=60 AND bar_start_ms>=? AND bar_start_ms<? ORDER BY bar_start_ms LIMIT 1441',(contract,start*1000,end*1000))]
     bars=[dict(time=r['bar_start_ms']//1000,**{k:r[k] for k in ('open','high','low','close','volume')},finality=FINALITY,archiveReceivedAt=r['received_at']) for r in rows]
    if len(rows)>1440:raise ValueError('row cap exceeded')
    for b in bars:validate_bar(b,start,end)
    if len({b['time'] for b in bars})!=len(bars):raise ValueError('duplicate minute; refusing silent overwrite')
    rows_by[(provider,contract)]=bars
    identity=hashlib.sha256(canonical(rows).encode()).hexdigest()
    d=dict(id='history-'+provider+'-'+contract.lower()+'-'+identity[:16],instrument=contract[:2],contract=contract,kind='recorded',source=provider+' owned archive sample',intervalSeconds=60,quality='Recorded archival observations; completion unverified; receipt not replay availability; no depth; bounded sample only; '+str(sum(x['minutes'] for x in missing(bars,start,end)))+' unobserved requested-window minutes (CME schedule unknown)',bars=bars,provenance=dict(archiveObservation=True,provider=provider,selection=dict(start=start,endExclusive=end),units=dict(price='index points',volume='contracts',time='Unix seconds UTC minute start'),replayTimeBasis='minute start plus 60 seconds is an artificial navigation clock, not observed completion or receipt',normalizedRowsSha256=identity,dayUTC='2026-09-23/24',missingPeriods=missing(bars,start,end),gapMeaning='Unobserved requested minutes; no CME calendar or reason inferred',sourceEvidence=evidence[0 if provider=='databento' else 1],receipt='Rithmic archiveReceivedAt is preserved row metadata; Databento imported_at is import time, not market receipt'))
    datasets.append((d,rows))
  finally:c.rollback();c.close()
 c=readonly(paths[2])
 try:
  trade_imports=[dict(r) for r in c.execute('SELECT * FROM imports WHERE symbol IN (?,?)',(CONTRACTS))]
  counts={s:c.execute('SELECT count(*) FROM ticks WHERE symbol=? AND ts_ms>=? AND ts_ms<?',(s,start*1000,end*1000)).fetchone()[0] for s in CONTRACTS}
  if trade_imports or any(counts.values()):raise ValueError('trade rows require separately reviewed bounded importer; no implicit bar conversion')
  trade_report=dict(counts=counts,imports=trade_imports,status='No exact NQZ6/ESZ6 trades in selected window or import ledger; other expiries never substituted',source=evidence[2],depth='No depth/MBO imported; unavailable')
 finally:c.rollback();c.close()
 for entry in evidence:
  for f in entry['files']:
   if digest(f['path'])!=f['sha256']:raise ValueError('source bytes changed during extraction')
 report=dict(schemaVersion=1,start=start,endExclusive=end,sourceEvidence=evidence,rawLineage=raw_lineage,trades=trade_report,comparison={s:compare(rows_by[('databento',s)],rows_by[('rithmic',s)]) for s in CONTRACTS},coverage={d['id']:dict(rows=len(d['bars']),unobservedMinutes=sum(x['minutes'] for x in d['provenance']['missingPeriods']),missingPeriods=d['provenance']['missingPeriods']) for d,_ in datasets},limitations='No full session/calendar/finality certification, tick replay, depth or bulk migration. Source originals preserved; file hashes do not authenticate providers.')
 temp=out/('sample.'+uuid.uuid4().hex+'.tmp.sqlite')
 with sqlite3.connect(temp) as db:
  db.execute('CREATE TABLE artifacts (id TEXT PRIMARY KEY, body TEXT NOT NULL, sha256 TEXT NOT NULL, original_rows TEXT NOT NULL)')
  db.execute('CREATE TABLE manifest (body TEXT NOT NULL, sha256 TEXT NOT NULL)')
  for d,rows in datasets:
   body=canonical(d);db.execute('INSERT INTO artifacts VALUES (?,?,?,?)',(d['id'],body,hashlib.sha256(body.encode()).hexdigest(),canonical(rows)))
  body=canonical(report);db.execute('INSERT INTO manifest VALUES (?,?)',(body,hashlib.sha256(body.encode()).hexdigest()))
 db.close();temp.replace(store);export_sample(out);return report

def validate_raw_lineage(folder,report,retained):
 required={}
 for contract,rows in retained.items():
  for row in rows:
   h=row.get('source_file_sha256')
   if not isinstance(h,str) or len(h)!=64 or any(c not in '0123456789abcdef' for c in h):raise ValueError('missing retained Databento source hash')
   required.setdefault(h,set()).add(contract)
 raw=folder/'raw';conversions=list(raw.glob('*.conversion.json'))
 if not required or len(conversions)!=len(required):raise ValueError('incomplete expected raw conversion set')
 expected={};seen=set()
 def owned(name):
  p=raw/Path(name.replace('\\','/')).name
  if p.resolve().parent!=raw.resolve() or not p.is_file():raise ValueError('missing owned raw file')
  return p
 def entry(p,role,h):
  file=str(p.relative_to(folder))
  if file in expected:raise ValueError('duplicate expected raw file')
  if digest(p)!=h:raise ValueError('owned raw lineage damaged')
  expected[file]=(role,h)
 for conversion in conversions:
  m=json.loads(conversion.read_text(encoding='utf-8'));csvhash=m.get('csv_sha256')
  if csvhash not in required or csvhash in seen:raise ValueError('duplicate or unrelated raw conversion')
  seen.add(csvhash);v=m.get('verification',{})
  if v.get('dataset')!='GLBX.MDP3' or v.get('schema')!='ohlcv-1m' or set(v.get('symbols',[]))!=required[csvhash] or v.get('verified') is not True:raise ValueError('raw conversion identity mismatch')
  csv=owned(m['csv']);dbn=owned(m['source_dbn'])
  if csv.suffix!='.csv' or dbn.suffix!='.dbn' or csv.stem!=dbn.stem or conversion.name!=csv.stem+'.conversion.json':raise ValueError('swapped raw conversion filenames')
  entry(csv,'csv',csvhash);entry(dbn,'source_dbn',m['source_sha256']);entry(conversion,'conversion metadata; historical assertions only',digest(conversion))
 if seen!=set(required):raise ValueError('incomplete raw source hash linkage')
 declared=report.get('rawLineage')
 if not isinstance(declared,list) or len(declared)!=len(expected):raise ValueError('incomplete declared raw lineage')
 files=set()
 for line in declared:
  file=line.get('file')
  if file in files or file not in expected or (line.get('role'),line.get('sha256'))!=expected[file]:raise ValueError('duplicate or swapped declared raw lineage')
  files.add(file)
  if 'bytes' in line and line['bytes']!=(folder/file).stat().st_size:raise ValueError('raw lineage size mismatch')
 if files!=set(expected):raise ValueError('incomplete declared raw lineage')

def export_sample(folder):
 folder=Path(folder);c=readonly(folder/'sample.sqlite')
 try:
  manifests=c.execute('SELECT body,sha256 FROM manifest').fetchall()
  if len(manifests)!=1:raise ValueError('exactly one manifest required')
  body,h=manifests[0]
  report=json.loads(body)
  if report.get('schemaVersion')!=1:raise ValueError('invalid manifest version')
  validate_window(report['start'],report['endExclusive'])
  if hashlib.sha256(body.encode()).hexdigest()!=h:raise ValueError('manifest integrity failure')
  artifacts=[];retained={}
  for r in c.execute('SELECT * FROM artifacts'):
   if hashlib.sha256(r['body'].encode()).hexdigest()!=r['sha256']:raise ValueError('dataset integrity failure')
   d=json.loads(r['body']);rows=json.loads(r['original_rows'])
   if hashlib.sha256(canonical(rows).encode()).hexdigest()!=d['provenance']['normalizedRowsSha256']:raise ValueError('row integrity failure')
   selection=d['provenance']['selection'];start,end=selection['start'],selection['endExclusive']
   validate_window(start,end)
   if selection!={'start':report['start'],'endExclusive':report['endExclusive']}:raise ValueError('artifact/manifest selection mismatch')
   if d['provenance'].get('units')!=UNITS:raise ValueError('invalid prescribed archive units')
   if r['id']!=d['id']:raise ValueError('stored artifact identity mismatch')
   if d['contract'] not in CONTRACTS or d['instrument']!=d['contract'][:2] or d['kind']!='recorded' or d['intervalSeconds']!=60 or not d['provenance']['archiveObservation']:raise ValueError('invalid artifact contract')
   provider=d['provenance']['provider']
   if provider not in ('databento','rithmic') or d['id']!='history-'+provider+'-'+d['contract'].lower()+'-'+d['provenance']['normalizedRowsSha256'][:16]:raise ValueError('invalid artifact identity')
   expected=[retained_bar(row,provider,d['contract']) for row in rows]
   actual=[{k:b[k] for k in ('time','open','high','low','close','volume')} for b in d['bars']]
   if expected!=actual or not actual or len(actual)>1440 or [b['time'] for b in actual]!=sorted({b['time'] for b in actual}):raise ValueError('artifact differs from retained original rows')
   for b in d['bars']:
    validate_bar(b,start,end)
    if b['finality']!=FINALITY or 'availableTime' in b:raise ValueError('invalid archival completion')
   if missing(d['bars'],start,end)!=d['provenance']['missingPeriods']:raise ValueError('invalid missing-period report')
   if provider=='databento':retained[d['contract']]=rows
   artifacts.append(d)
  pairs={(d['provenance']['provider'],d['contract']):d for d in artifacts}
  if len(artifacts)!=4 or set(pairs)!={(p,s) for p in ('databento','rithmic') for s in CONTRACTS}:raise ValueError('exact four provider/contract artifacts required')
  coverage={d['id']:dict(rows=len(d['bars']),unobservedMinutes=sum(x['minutes'] for x in missing(d['bars'],report['start'],report['endExclusive'])),missingPeriods=missing(d['bars'],report['start'],report['endExclusive'])) for d in artifacts}
  comparison={s:compare(pairs[('databento',s)]['bars'],pairs[('rithmic',s)]['bars']) for s in CONTRACTS}
  if canonical(report.get('coverage'))!=canonical(coverage):raise ValueError('manifest coverage mismatch')
  if canonical(report.get('comparison'))!=canonical(comparison):raise ValueError('manifest comparison mismatch')
  validate_raw_lineage(folder,report,retained)
 finally:c.rollback();c.close()
 target=folder/'datasets';target.mkdir(exist_ok=True)
 for d in artifacts:
  p=target/(d['id']+'.json');tmp=p.with_suffix('.tmp');tmp.write_text(canonical(d),encoding='utf-8');tmp.replace(p)
 (folder/'manifest.json').write_text(canonical(report),encoding='utf-8');return artifacts


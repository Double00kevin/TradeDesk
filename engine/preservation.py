"""Finite local archive preservation; SQLite backup from read-only sources, no provider/auth IO."""
import argparse,hashlib,json,os,re,shutil,sqlite3,subprocess,time,uuid
from pathlib import Path

SECRET_KEYS={'accesstoken','refreshtoken','clientsecret','password','passwd','access_token','refresh_token','client_secret','api_key','apikey','authorization','oauth_token','private_key'}
def canonical(v):return json.dumps(v,sort_keys=True,separators=(',',':'),allow_nan=False)
def hashfile(p):
 h=hashlib.sha256()
 with Path(p).open('rb') as f:
  for b in iter(lambda:f.read(4*1024*1024),b''):h.update(b)
 return h.hexdigest()
def scan_market_object(p):
 pattern=re.compile(rb'"(?:password|passwd|access_?token|refresh_?token|client_?secret|api_key|apikey|authorization|oauth_token|private_key)"\s*:',re.I)
 tail=b''
 with Path(p).open('rb') as f:
  for block in iter(lambda:f.read(4*1024*1024),b''):
   data=tail+block
   if pattern.search(data):raise ValueError('credential-shaped serialized content excluded')
   tail=data[-256:]

def safe_json(v):
 if isinstance(v,dict):
  if any(str(k).lower() in SECRET_KEYS for k in v):raise ValueError('credential key excluded')
  for x in v.values():safe_json(x)
 elif isinstance(v,list):
  for x in v:safe_json(x)
def ro(p):
 c=sqlite3.connect(Path(p).resolve().as_uri()+'?mode=ro',uri=True);c.execute('PRAGMA query_only=ON');return c
def schemas(c):
 rows=c.execute("SELECT name,sql FROM sqlite_master WHERE type='table' ORDER BY name").fetchall()
 if any(any(k in (n+' '+(s or '')).lower() for k in ('password','access_token','refresh_token','client_secret','credential','oauth')) for n,s in rows):raise ValueError('credential schema excluded')
 return rows
def table_counts(c,tables):return {n:c.execute('SELECT COUNT(*) FROM "'+n.replace('"','""')+'"').fetchone()[0] for n,_ in tables}
def persist(path,v):
 tmp=path.with_suffix('.tmp');tmp.write_text(canonical(v),encoding='utf-8');tmp.replace(path)
def stored(out,p,kind):
 h=hashfile(p);dest=out/'objects'/h[:2]/(h+('.sqlite' if kind=='sqlite' else '.blob'));dest.parent.mkdir(parents=True,exist_ok=True)
 if dest.exists():
  if hashfile(dest)!=h:raise ValueError('owned object hash mismatch')
 else:
  shutil.copyfile(p,dest)
  if hashfile(dest)!=h:raise ValueError('copy hash mismatch')
 return dict(object=str(dest.relative_to(out)),sha256=h,bytes=dest.stat().st_size,kind=kind)
def preserve(v2,v3,out):
 roots={'v2':Path(v2).resolve(),'v3':Path(v3).resolve()};out=Path(out).resolve();out.mkdir(parents=True,exist_ok=True)
 manifest=out/'manifest.json'
 if manifest.exists():raise ValueError('archive exists; verify/restore it; no implicit overwrite')
 selected=[];excluded=[]
 for repo,root in roots.items():
  scopes=[root/'data/historical',root/'data/forward_capture',root/'data/front_month',root/'data/menthorq'] if repo=='v2' else [root/'data/trades']
  for scope in scopes:
   for p in sorted(scope.rglob('*')):
    if not p.is_file():continue
    rel=str(p.relative_to(root))
    if p.is_symlink() or p.suffix in ('.lock','.log','.py','.md','.txt','.png') or p.name.endswith(('-shm','-wal','.coverage-tmp')) or p.name.startswith('.env') or p.stat().st_size==0:
     excluded.append(dict(repo=repo,path=rel,reason='nonmarket/coordination/empty/separate SQLite sidecar; not copied as a data object'));continue
    if p.suffix not in ('.sqlite3','.csv','.dbn','.gz','.json','.jsonl'):
     excluded.append(dict(repo=repo,path=rel,reason='extension not approved for preservation'));continue
    selected.append((repo,p,rel))
 total=sum(p.stat().st_size+ (Path(str(p)+'-wal').stat().st_size if Path(str(p)+'-wal').exists() else 0) for _,p,_ in selected)
 free=shutil.disk_usage(out).free
 if free<total*2+10*1024**3:raise ValueError('insufficient primary+backup headroom')
 report=dict(schemaVersion=1,kind='preserved-market-archive-not-ingested',createdAt=time.time(),sourceCommits={r:subprocess.check_output(['git','rev-parse','HEAD'],cwd=p,text=True).strip() for r,p in roots.items()},diskAudit=dict(sourceSelectedBytesUpperBound=total,freeBytesBefore=free,plannedCopies=2,minimumHeadroomBytes=10*1024**3),entries=[],excluded=excluded,scope='Market data + minimal inert reproducibility sources. No credentials/config/logs/environments/accounts/orders copied. Snapshot preserves observed rows, not completion or entitlement claims.')
 cache={};last=time.monotonic()
 for index,(repo,p,rel) in enumerate(selected,1):
  if index%100==0 or p.suffix=='.sqlite3':print(f'{index}/{len(selected)} {repo} {rel}',flush=True)
  try:
   if p.suffix in ('.json','.jsonl'):
    if p.suffix=='.json':safe_json(json.loads(p.read_text(encoding='utf-8-sig')))
    else:
     with p.open(encoding='utf-8-sig') as f:
      for line in f:
       if line.strip():safe_json(json.loads(line))
   main=hashfile(p);side=Path(str(p)+'-wal');wal=hashfile(side) if side.exists() else None
   source=dict(mainSha256=main,mainBytes=p.stat().st_size,walSha256=wal,walBytes=side.stat().st_size if side.exists() else 0)
   if p.suffix=='.sqlite3':
    key=(main,wal)
    if key in cache:artifact,detail=cache[key]
    else:
     c=ro(p);c.execute('BEGIN');tables=schemas(c);counts=table_counts(c,tables)
     temp=out/('snapshot-'+uuid.uuid4().hex+'.sqlite');d=sqlite3.connect(temp)
     try:
      c.backup(d,pages=8192,sleep=.01);d.execute('PRAGMA journal_mode=DELETE');d.commit()
     finally:d.close();c.rollback();c.close()
     check=ro(temp)
     try:
      integrity=check.execute('PRAGMA quick_check').fetchall()
      if integrity!=[('ok',)]:raise ValueError('snapshot quick_check failed')
      if table_counts(check,schemas(check))!=counts:raise ValueError('snapshot row counts differ')
     finally:check.close()
     artifact=stored(out,temp,'sqlite');temp.unlink();detail=dict(tables=counts,schemaSha256=hashlib.sha256(canonical(tables).encode()).hexdigest(),quickCheck='ok',snapshot='SQLite backup API from mode=ro/query_only transaction, WAL visible; no source checkpoint');cache[key]=(artifact,detail)
   else:artifact=stored(out,p,'raw');detail={}
   if main!=hashfile(p) or wal!=(hashfile(side) if side.exists() else None):raise ValueError('source bytes changed during copy')
   report['entries'].append(dict(repo=repo,sourcePath=rel,source=source,**artifact,**detail))
  except (ValueError,UnicodeError,json.JSONDecodeError,sqlite3.DatabaseError) as error:
   # No untrusted bodies/values printed; path and sanitized category only.
   report['excluded'].append(dict(repo=repo,path=rel,reason='validation refused',category=type(error).__name__));print('REFUSED '+rel+' '+type(error).__name__,flush=True)
  if index%10==0:persist(out/'progress.json',report)
 persist(manifest,report);return report

def object_path(out,entry):
 out=Path(out).resolve();h=entry.get('sha256');kind=entry.get('kind')
 if not isinstance(h,str) or len(h)!=64 or any(c not in '0123456789abcdef' for c in h) or kind not in ('raw','sqlite'):raise ValueError('invalid content-addressed object contract')
 expected=out/'objects'/h[:2]/(h+('.sqlite' if kind=='sqlite' else '.blob'));actual=(out/entry['object']).resolve()
 if actual!=expected.resolve() or not actual.is_relative_to(out/'objects') or (out/entry['object']).is_symlink():raise ValueError('object escaped or differs from content address')
 return actual

def verify(out,quick=True):
 out=Path(out).resolve();report=json.loads((out/'manifest.json').read_text());objects={}
 for entry in report['entries']:
  path=object_path(out,entry)
  if not path.resolve().is_relative_to(out/'objects') or path.is_symlink():raise ValueError('object escaped archive')
  if entry['object'] in objects:continue
  if path.stat().st_size!=entry['bytes'] or hashfile(path)!=entry['sha256']:raise ValueError('object integrity failure')
  if entry.get('scope')!='inert-source':scan_market_object(path)
  if entry['kind']=='sqlite':
   c=ro(path)
   try:
    if (quick and c.execute('PRAGMA quick_check').fetchall()!=[('ok',)]) or table_counts(c,schemas(c))!=entry['tables']:raise ValueError('snapshot reopen/count failure')
   finally:c.close()
  objects[entry['object']]=entry['bytes']
 return dict(entries=len(report['entries']),uniqueObjects=len(objects),uniqueBytes=sum(objects.values()),sqliteEntries=sum(e['kind']=='sqlite' for e in report['entries']),excluded=len(report['excluded']),manifestSha256=hashfile(out/'manifest.json'),allHashesReopened=True)
def backup(out,dest):
 out=Path(out).resolve();dest=Path(dest).resolve()
 if dest.exists():raise ValueError('backup destination already exists')
 if dest==out or dest.is_relative_to(out):raise ValueError('backup must be outside primary archive')
 report=json.loads((out/'manifest.json').read_text());needed=sum({e['object']:e['bytes'] for e in report['entries']}.values())
 dest.parent.mkdir(parents=True,exist_ok=True)
 if shutil.disk_usage(dest.parent).free<needed+10*1024**3:raise ValueError('backup disk headroom insufficient')
 dest.mkdir();seen=set()
 for i,e in enumerate(report['entries'],1):
  if e['object'] in seen:continue
  source=object_path(out,e)
  if e.get('scope')!='inert-source':scan_market_object(source)
  seen.add(e['object']);p=dest/e['object'];p.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(source,p)
  if hashfile(p)!=e['sha256']:raise ValueError('backup hash mismatch')
  if i%100==0:print('BACKUP '+str(i)+'/'+str(len(report['entries'])),flush=True)
 shutil.copyfile(out/'manifest.json',dest/'manifest.json');return verify(dest,quick=False)
def restore(out,key,dest):
 out=Path(out);report=json.loads((out/'manifest.json').read_text());entry=next((e for e in report['entries'] if (e['repo']+':'+e['sourcePath']).replace('\\','/')==key.replace('\\','/')),None)
 if not entry:raise ValueError('unknown archive key')
 p=object_path(out,entry);dest=Path(dest)
 if dest.exists():raise ValueError('restore refuses overwrite')
 if hashfile(p)!=entry['sha256']:raise ValueError('restore source integrity failure')
 dest.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(p,dest)
 if hashfile(dest)!=entry['sha256']:raise ValueError('restored hash mismatch')
 return entry

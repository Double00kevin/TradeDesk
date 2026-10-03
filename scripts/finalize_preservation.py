"""Add minimal provenance and own offline runtime to completed preservation; separate physical copy, not ingestion."""
import hashlib,json,sqlite3,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from engine.preservation import stored,persist,ro,schemas,table_counts,safe_json,scan_market_object,hashfile
out=ROOT/'runtime/preservation/archive';manifest=out/'manifest.json'
if not manifest.exists():raise SystemExit('Primary preservation must complete first')
r=json.loads(manifest.read_text());keys={(e['repo'],e['sourcePath']) for e in r['entries']}
provenance=ROOT/'runtime/preservation/source-provenance';p=json.loads((provenance/'manifest.json').read_text())
for e in p['entries']+p['commits']:
 file=provenance/e['object'];body=file.read_bytes()
 if e.get('role','').startswith('exact commit'):
  if hashlib.sha1(b'commit '+str(len(body)).encode()+b'\0'+body).hexdigest()!=e['commit']:raise ValueError('original commit bytes differ')
 logical=e['commit']+'/'+e.get('sourcePath',e['role']);key=('source-'+e['repo'],logical)
 if key in keys:continue
 a=stored(out,file,'raw');r['entries'].append(dict(repo=key[0],sourcePath=logical,scope='inert-source',sourceCommit=e['commit'],role=e['role'],**a));keys.add(key)
for scope in ('fixtures','history-sample','options','schwab','layouts','tools'):
 source=ROOT/'runtime'/scope
 for f in sorted(source.rglob('*')):
  if not f.is_file() or f.is_symlink() or f.name.endswith(('-wal','-shm','.lock','.log')) or f.suffix not in ('.json','.sqlite','.dbn','.csv','.js'):continue
  key=('own','runtime/'+str(f.relative_to(ROOT/'runtime')))
  if key in keys:continue
  scan_market_object(f)
  if f.suffix=='.json':safe_json(json.loads(f.read_text(encoding='utf-8-sig')))
  if f.suffix=='.sqlite':
   c=ro(f);c.execute('BEGIN');tables=schemas(c);counts=table_counts(c,tables);tmp=out/'own-runtime-snapshot.sqlite';d=sqlite3.connect(tmp);c.backup(d);d.execute('PRAGMA journal_mode=DELETE');d.close();c.rollback();c.close();a=stored(out,tmp,'sqlite');tmp.unlink();extra=dict(tables=counts,quickCheck='validated on full verify',snapshot='own offline runtime WAL-aware SQLite backup')
  else:a=stored(out,f,'raw');extra={}
  r['entries'].append(dict(repo='own',sourcePath=key[1],scope='own-offline-runtime',**a,**extra));keys.add(key)
for f in (ROOT/'runtime').glob('layout*.json'):
 if not f.is_file():continue
 key=('own','runtime/'+f.name)
 if key in keys:continue
 safe_json(json.loads(f.read_text()));scan_market_object(f);a=stored(out,f,'raw');r['entries'].append(dict(repo='own',sourcePath=key[1],scope='own-offline-runtime',**a));keys.add(key)
r['provenanceScope']='Exact V2 current and adopted historical commit objects, V3 commit object, tree/blob inventories and selected reproduction/formula/schema sources. Not complete Git history or a complete old application.'
r['ownRuntimeScope']='Owned recorded/synthetic chart/options/Schwab stores, layouts and installed trusted tools; no logs, credentials, environments or bulk ingestion.'
persist(manifest,r);print(json.dumps({'entries':len(r['entries']),'sourceEntries':sum(e['repo'].startswith('source-') for e in r['entries']),'ownRuntimeEntries':sum(e['repo']=='own' for e in r['entries'])}))

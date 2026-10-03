"""Explicit finite preserve/verify/backup/restore operations; never runtime source fallback."""
import argparse,json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from engine.preservation import preserve,verify,backup,restore
p=argparse.ArgumentParser();p.add_argument('operation',choices=['preserve','verify','backup','restore']);p.add_argument('--archive',type=Path,default=ROOT/'runtime/preservation/archive');p.add_argument('--v2',type=Path);p.add_argument('--v3',type=Path);p.add_argument('--destination',type=Path);p.add_argument('--key');a=p.parse_args()
if a.operation=='preserve':
 if not a.v2 or not a.v3:p.error('explicit source repositories required')
 r=preserve(a.v2,a.v3,a.archive);print(json.dumps({'entries':len(r['entries']),'excluded':len(r['excluded'])}))
elif a.operation=='verify':print(json.dumps(verify(a.archive)))
elif a.operation=='backup':
 if not a.destination:p.error('separate destination required')
 print(json.dumps(backup(a.archive,a.destination)))
else:
 if not a.destination or not a.key:p.error('restore key and new destination required')
 print(json.dumps(restore(a.archive,a.key,a.destination)))

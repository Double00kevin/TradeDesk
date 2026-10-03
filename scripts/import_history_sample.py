"""One manual bounded import; export-only never reads original archives or credentials."""
import argparse,json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from engine.history_sample import import_sample,export_sample
p=argparse.ArgumentParser();p.add_argument('--export-only',action='store_true');p.add_argument('--seed');p.add_argument('--rithmic');p.add_argument('--trades');p.add_argument('--raw-dir');p.add_argument('--start',default='2026-09-23T22:00:00Z');p.add_argument('--end',default='2026-09-24T20:00:00Z');a=p.parse_args()
out=ROOT/'runtime/history-sample'
if a.export_only:print(json.dumps({'datasets':[d['id'] for d in export_sample(out)]}))
else:
 if not all((a.seed,a.rithmic,a.trades,a.raw_dir)):p.error('explicit --seed --rithmic --trades --raw-dir required; no legacy fallback')
 r=import_sample(a.seed,a.rithmic,a.trades,a.raw_dir,out,a.start,a.end);print(json.dumps({'coverage':{k:v['rows'] for k,v in r['coverage'].items()},'tradeCounts':r['trades']['counts'],'overlap':{k:{'minutes':v['overlapMinutes'],'conflicts':len(v['conflicts'])} for k,v in r['comparison'].items()}}))

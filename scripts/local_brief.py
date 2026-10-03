"""Finite manual offline prep/review CLI; output confined to repository runtime/briefs."""
import argparse,json,sys
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1];sys.path.insert(0,str(ROOT))
from engine.prep import build,review,markdown
p=argparse.ArgumentParser();p.add_argument("mode",choices=["prep","review","demo"]);p.add_argument("--input",type=Path);p.add_argument("--prep",type=Path);a=p.parse_args()
def read(path):
 if path is None:raise ValueError("explicit input/prep path required")
 return json.loads(path.read_text(encoding="utf-8"))
out=ROOT/"runtime/briefs";out.mkdir(parents=True,exist_ok=True)
if a.mode=="demo":
 fixture=read(ROOT/"runtime/fixtures/desk-spy.json")
 from datetime import datetime,timezone,timedelta
 bars=[]
 for b in fixture["bars"]:
  t=datetime.fromtimestamp(b["time"],timezone.utc)
  bars.append({**b,"eventTime":t.isoformat(),"receiptTime":(t+timedelta(minutes=1)).isoformat(),"contract":"SPY"})
 inp={"schemaVersion":1,"source":{"label":fixture["source"],"provenance":fixture["provenance"]},"quality":"recorded 120-minute slice; receipt inferred at minute close, not recorded","instrument":"SPY","contract":"SPY","asof":"2026-09-21T12:00:00Z","targetSession":"2026-09-21","bars":bars}
 (out/"demo-input.json").write_text(json.dumps(inp,indent=2),encoding="utf-8")
 packet=build(inp);name="prep"
elif a.mode=="prep":packet=build(read(a.input));name="prep"
else:packet=review(read(a.prep),read(a.input));name="review"
(out/(name+".json")).write_text(json.dumps(packet,indent=2,allow_nan=False)+"\n",encoding="utf-8")
(out/(name+".md")).write_text(markdown(packet),encoding="utf-8")
print(out/(name+".md"))

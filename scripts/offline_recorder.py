"""Standalone recorder/reprocessor. Synthetic demo only; independent from Node/UI.
Runtime fixed inside TradeDesk; no credential, provider or environment input.
"""
import argparse,json,sys,time,uuid
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from engine.adapters import Adapter,FakeTransport
from engine.recording import Store,Pipeline,replay
ROOT=Path(__file__).resolve().parents[1];RUNTIME=ROOT/'runtime/phase4'

def publish(store,pipeline=None):
 data=store.health();data.update(generatedAt=time.time(),pipeline=pipeline.state if pipeline else 'reprocess',source='synthetic offline demonstration',adapterError=pipeline.adapter.error if pipeline else None,captureFailure=getattr(pipeline.adapter.transport,'capture_failure',None) if pipeline else None)
 target=RUNTIME/'diagnostics.json';temporary=target.with_suffix('.tmp');temporary.write_text(json.dumps(data,indent=2),encoding='utf-8');temporary.replace(target)
 return data

def main():
 parser=argparse.ArgumentParser();parser.add_argument('action',choices=['demo','inspect','export','reprocess']);args=parser.parse_args()
 store=Store(RUNTIME/'events.sqlite',max_events=1000,queue_limit=32)
 try:
  if args.action=='demo':
   rows=[{'kind':'trade','instrument':'NQZ6','session':'synthetic-phase4-v1','source_time':100+n,'source_sequence':n+1,'event_id':str(n),'price':20000+n*.25,'size':1,'side':None} for n in range(3)]
   times=[e['source_time'] for e in store.events() if e['instrument']=='NQZ6']
   rows=[e for e in rows if e['source_time']>=max(100,max(times,default=100)-1)]
   pipeline=Pipeline(Adapter('rithmic',FakeTransport([rows],['disconnect',None])),store,batch_limit=32)
   pipeline.startup('NQZ6',100,102,200);print(json.dumps(publish(store,pipeline)))
  elif args.action=='export':store.export(RUNTIME/('export-'+uuid.uuid4().hex+'.sqlite'));print(json.dumps(publish(store)))
  elif args.action=='reprocess':
   state=replay(store.events(),float('inf'));(RUNTIME/'reprocessed.json').write_text(json.dumps(state,indent=2),encoding='utf-8');print(json.dumps(publish(store)))
  else:print(json.dumps(publish(store)))
 finally:store.close()

if __name__=='__main__':main()

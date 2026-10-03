import argparse
parser=argparse.ArgumentParser();parser.add_argument('--source',type=str,required=True);args=parser.parse_args()
import sqlite3,json,math
from pathlib import Path
r=Path(__file__).resolve().parents[1];chains=json.loads((r/'runtime/options/chains.json').read_text())['chains'];p=Path(args.source);c=sqlite3.connect(p.as_uri()+'?mode=ro',uri=True);c.row_factory=sqlite3.Row;c.execute('PRAGMA query_only=ON');c.execute('BEGIN');results=[]
for chain in chains:
 s=c.execute('SELECT projection_ratio,signal_spot,trade_last,qqq_spot,spy_spot,nq_last,es_last FROM options_levels_snapshots WHERE snapshot_id=?',(chain['id'],)).fetchone();signal=s['qqq_spot' if chain['underlying']=='QQQ' else 'spy_spot'];trade=s['nq_last' if chain['underlying']=='QQQ' else 'es_last'];results.append({'id':chain['id'],'signalQuote':signal,'tradeQuote':trade,'optionUnderlyingSpot':s['signal_spot'],'storedRatio':s['projection_ratio'],'independentQuoteRatio':trade/signal,'matches':math.isclose(s['projection_ratio'],trade/signal,rel_tol=1e-12),'optionSpotRatioMatches':math.isclose(s['projection_ratio'],s['trade_last']/s['signal_spot'],rel_tol=1e-12)})
c.rollback();print(json.dumps({'allQuoteRatiosMatch':all(x['matches'] for x in results),'optionSpotMismatches':sum(not x['optionSpotRatioMatches'] for x in results)}));assert all(x['matches'] for x in results)
(r/'output/phase3-ratio.json').write_text(json.dumps(results,indent=2))
(r/'runtime/options/projection-inputs.json').write_text(json.dumps({'sourceCommit':'54bfd8178b4249c6d47d4638c5d31fa783601bdc','sourcePath':str(p),'table':'options_levels_snapshots','method':'saved futures quote last / saved ETF quote last, not options-computation underlying spot','quoteTimestamp':'not persisted separately in normalized snapshot; capturedAt is snapshot lineage, not exact quote event time','rows':results},indent=2))

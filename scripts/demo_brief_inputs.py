"""Complete synthetic examples only. Every price/time receipt is invented and labelled."""
from datetime import datetime,timedelta,timezone
from engine.prep import window
def bars(w,contract,base):
 start,end=w
 return [dict(eventTime=(start+timedelta(minutes=k)).isoformat(),receiptTime=(start+timedelta(minutes=k+1)).isoformat(),contract=contract,kind="bar_close",final=True,completedAt=(start+timedelta(minutes=k+1)).isoformat(),completionSource="synthetic explicit completed minute fixture",open=base,high=base+2,low=base-1,close=base+1) for k in range(int((end-start).total_seconds()/60))]
def quote(contract,price,t):return dict(contract=contract,price=price,eventTime=t,receiptTime=t,source="synthetic boundary fixture",quality="synthetic quote")
def inputs(instrument):
 contract=instrument+"Z6" if instrument in ("NQ","ES") else instrument
 etf="QQQ" if instrument in ("NQ","QQQ") else "SPY"
 anchor=20000 if instrument=="NQ" else 5000 if instrument=="ES" else 500
 t="2026-09-18T19:45:00Z";now="2026-09-21T13:29:59Z"
 prior_quotes=dict(futures=quote(contract,anchor,t),etf=quote(etf,500,t))
 current_quotes=dict(futures=quote(contract,anchor*1.1,now),etf=quote(etf,550,now))
 em=dict(model="atm-straddle-percent-v1",eventTime=t,receiptTime=t,anchorTime=t,expiry="2026-09-21",contract=contract,underlying=etf,anchor=anchor,percent=1,callMid=2,putMid=3,underlyingSpot=500,source="synthetic boundary fixture",coverage="paired-atm",quality="bid-ask-mid",quotePair=prior_quotes)
 inp=dict(schemaVersion=1,source="synthetic complete boundary fixture; no real observations",quality="synthetic",instrument=instrument,contract=contract,asof="2026-09-21T13:30:00Z",targetSession="2026-09-21",bars=bars(window("2026-09-18",instrument),contract,anchor),expectedMove=em,currentQuote=current_quotes["futures"])
 if instrument in ("NQ","ES"):
  inp["contractExpiry"]=dict(contract=contract,expiresAt="2026-12-18T14:30:00Z",source="synthetic contract metadata; not exchange certification",quality="synthetic")
  inp["projection"]=dict(model="quote-ratio-v1",underlying=etf,contract=etf,mapIdentity="synthetic-two-level-map-v1",nativeUnits="ETF dollars",gexUnits="USD per 100% move",source="synthetic boundary fixture",quality="synthetic",eventTime=now,receiptTime=now,levels={"support":540,"resistance":560},quotePair=current_quotes)
 review=dict(schemaVersion=1,source="synthetic complete review fixture; no real observations",quality="synthetic review OHLC",provenance={"fixture":"synthetic completed review minutes v1"},targetSession="2026-09-21",contract=contract,asof="2026-09-21T20:00:00Z",bars=bars(window("2026-09-21",instrument),contract,anchor+50))
 return inp,review

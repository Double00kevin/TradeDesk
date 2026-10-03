"""Deterministic offline cash-session prep. No IO, provider or calendar inference."""
import hashlib,json,math,re
from datetime import date,datetime,time,timedelta,timezone
from zoneinfo import ZoneInfo
NY=ZoneInfo("America/New_York")
CALENDAR="us-cash-reference-2026-v2"
NASDAQ_SOURCE="https://www.nasdaqtrader.com/trader.aspx?id=Calendar"
CME_SOURCE="https://www.cmegroup.com/markets/equities/nasdaq/e-mini-nasdaq-100.html"
PAIRS={"NQ":"QQQ","ES":"SPY","QQQ":"QQQ","SPY":"SPY"}
QUOTE_MAX_AGE=180
QUOTE_MAX_SKEW=5
def root_of(contract):
 if contract in PAIRS:return contract
 m=re.fullmatch(r"(NQ|ES)[HMUZ]6",contract)
 return m.group(1) if m else None
def identity(instrument,contract):
 return instrument in PAIRS and root_of(contract)==instrument and (instrument not in ("NQ","ES") or contract!=instrument)
SOURCE="https://www.nyse.com/trade/hours-calendars"
HOLIDAYS=set("2026-01-01 2026-01-19 2026-02-16 2026-04-03 2026-05-25 2026-06-19 2026-07-03 2026-09-07 2026-11-26 2026-12-25".split())
EARLY={"2026-11-27","2026-12-24"}
def stamp(value):
 d=datetime.fromisoformat(value.replace("Z","+00:00"))
 if d.tzinfo is None: raise ValueError("timezone required")
 return d.astimezone(timezone.utc)
def iso(d): return d.isoformat()
def window(day,instrument="SPY"):
 d=date.fromisoformat(day)
 day=d.isoformat()
 if d.year!=2026 or root_of(instrument) not in PAIRS: return None
 if d.weekday()>4 or day in HOLIDAYS: return None
 return (datetime.combine(d,time(9,30),NY).astimezone(timezone.utc),datetime.combine(d,time(13 if day in EARLY else 16),NY).astimezone(timezone.utc))
def prior(day):
 d=date.fromisoformat(day)-timedelta(days=1)
 while d.year==2026:
  if window(d.isoformat()): return d.isoformat()
  d-=timedelta(days=1)
 return None
def positive(x): return isinstance(x,(float,int)) and not isinstance(x,bool) and math.isfinite(x) and x>0
def unavailable(reason): return {"status":"unavailable","reason":reason}
def levels(bars,day,asof,instrument,explicit_window=None,definition=None):
 w=explicit_window or window(day,instrument)
 if not w:return unavailable("unsupported or closed cash session")
 start,end=w
 base={"definition":"completed US cash-reference RTH [09:30, cash close) ET; not full CME session" if root_of(instrument) in ("NQ","ES") else "completed equity cash RTH [open,close)","start":iso(start),"end":iso(end),"calendar":CALENDAR}
 if definition:base.update(definition=definition,calendar="cme-standard-overnight-2026-v1",timezone="America/Chicago",source=CME_SOURCE)
 if end>asof:return {**base,**unavailable("session not completed at asof")}
 rows={}
 candidates=0
 nonfinal=0
 for b in bars:
  t=stamp(b["eventTime"]);receipt=stamp(b["receiptTime"])
  if receipt<t:raise ValueError("receipt precedes event")
  if start<=t<end and t+timedelta(minutes=1)<=asof and receipt<=asof:
   if b.get("contract")!=instrument: continue
   candidates+=1
   if b.get("final") is not True or b.get("kind") not in ("bar_close","finalized_bar") or not isinstance(b.get("completionSource"),str) or not b["completionSource"].strip() or not b.get("completedAt"):
    nonfinal+=1
    continue
   completed=stamp(b["completedAt"])
   if not t+timedelta(minutes=1)<=completed<=receipt<=asof:
    nonfinal+=1
    continue
   if t.second or t.microsecond or not all(positive(b[k]) for k in ("open","high","low","close")):raise ValueError("invalid minute OHLC")
   if not b["low"]<=min(b["open"],b["close"])<=max(b["open"],b["close"])<=b["high"]:raise ValueError("invalid OHLC ordering")
   if t in rows:raise ValueError("duplicate minute")
   rows[t]=b
 expected=int((end-start).total_seconds()/60)
 complete=all(start+timedelta(minutes=i) in rows for i in range(expected))
 base.update(candidateMinutes=candidates,unverifiedCompletionMinutes=nonfinal,observedMinutes=len(rows),expectedMinutes=expected,eventTime=iso(max(rows)) if rows else None,receiptTime=iso(max(stamp(b["receiptTime"]) for b in rows.values())) if rows else None,asof=iso(asof))
 if not complete:return {**base,**unavailable("incomplete finalized minute coverage; completion evidence missing/open/inconsistent" if nonfinal else "incomplete finalized minute coverage; no full-session levels")}
 return {**base,"status":"available","high":max(b["high"] for b in rows.values()),"low":min(b["low"] for b in rows.values()),"close":rows[end-timedelta(minutes=1)]["close"]}
def expected_move(inp,target,asof,instrument):
 e=inp.get("expectedMove")
 if not e:return unavailable("no eligible options or IV input")
 p=prior(target);w=window(p) if p else None
 if not w:return unavailable("prior session unsupported")
 try:
  t=stamp(e["eventTime"]);r=stamp(e["receiptTime"])
  if not (w[1]-timedelta(minutes=30)<=t<w[1] and t<=r<=asof):return unavailable("stale, future or outside prior-close capture window")
  if date.fromisoformat(e["expiry"]).isoformat()!=target or e["contract"]!=instrument or e["underlying"]!=PAIRS.get(root_of(instrument)):return unavailable("wrong expiry, actual contract or ETF underlying")
  anchor=e["anchor"]
  if root_of(instrument) in ("NQ","ES"):
   q=pair(e.get("quotePair"),asof,instrument,reference=t)
   if not math.isclose(q["futuresPrice"],anchor,rel_tol=1e-12) or not math.isclose(q["etfPrice"],e.get("underlyingSpot",0),rel_tol=1e-12):return unavailable("prior-close ETF/futures quote mismatch")
  if stamp(e["anchorTime"])!=t or not positive(anchor):return unavailable("invalid or asynchronous prior-close anchor")
  if e.get("model")=="atm-straddle-percent-v1":
   if not e.get("source") or not all(positive(e.get(k)) for k in ("callMid","putMid","underlyingSpot")) or not math.isclose(e.get("percent",0),(e["callMid"]+e["putMid"])/e["underlyingSpot"]*100,rel_tol=1e-9):return unavailable("missing or inconsistent normalized straddle premiums")
   if e.get("coverage")!="paired-atm" or e.get("quality")!="bid-ask-mid" or not positive(e.get("percent")):return unavailable("ineligible options coverage or quality")
   if root_of(instrument) not in ("NQ","ES") and not math.isclose(anchor,e["underlyingSpot"],rel_tol=1e-12):return unavailable("native ETF anchor differs from captured spot")
   move=anchor*e["percent"]/100
   assumptions="captured paired ATM straddle percent; priced to target expiry, no probability claim"
  elif e.get("model")=="iv-252-v1":
   if not e.get("source") or e.get("ivSource")!=("VXN" if root_of(instrument) in ("NQ","QQQ") else "VIX") or not positive(e.get("ivPercent")):return unavailable("unsupported IV fallback")
   move=anchor*(e["ivPercent"]/100)/math.sqrt(252)
   assumptions="explicit VIX/VXN percent proxy; one trading session, 252 sessions/year; not ETF option IV"
  else:return unavailable("unsupported model")
  if move>=anchor:return unavailable("nonpositive lower estimate")
  return {"status":"available","label":"PRIOR-CLOSE anchored estimate (not morning forecast)","anchor":anchor,"units":"futures index points" if root_of(instrument) in ("NQ","ES") else "ETF dollars","reference":"prior-close captured quote, not official settlement","nativeEtfPoints":(e["callMid"]+e["putMid"]) if e.get("model")=="atm-straddle-percent-v1" else None,"projectionRatio":q["ratio"] if root_of(instrument) in ("NQ","ES") else 1,"points":move,"lower":anchor-move,"upper":anchor+move,"inputs":e,"assumptions":assumptions}
 except (KeyError,ValueError,TypeError):return unavailable("invalid expected-move input or timestamped quote pair")
def quote(q,asof,contract,reference=None):
 if not q or q.get("contract")!=contract or not q.get("source") or not q.get("quality") or not positive(q.get("price")):raise ValueError("missing/invalid explicit quote")
 t=stamp(q["eventTime"]);r=stamp(q["receiptTime"])
 if not t<=r<=asof:raise ValueError("future/reversed quote times")
 reference=asof if reference is None else reference
 if not 0<=(reference-t).total_seconds()<=QUOTE_MAX_AGE:raise ValueError("stale or future reference quote")
 return t
def pair(q,asof,contract,reference=None):
 if not q or root_of(contract) not in ("NQ","ES"):raise ValueError("no supported ETF/futures quote pair")
 f=q["futures"];e=q["etf"]
 ft=quote(f,asof,contract,reference);et=quote(e,asof,PAIRS[root_of(contract)],reference)
 if abs((ft-et).total_seconds())>QUOTE_MAX_SKEW:raise ValueError("asynchronous quote pair")
 return {"ratio":f["price"]/e["price"],"futuresPrice":f["price"],"etfPrice":e["price"],"quotes":q,"maxAgeSeconds":QUOTE_MAX_AGE,"maxSkewSeconds":QUOTE_MAX_SKEW}
def current_quote(q,asof,contract):
 try:
  quote(q,asof,contract)
  return {"status":"available","label":"current asof quote; separate from prior-close anchor","price":q["price"],"source":q["source"],"eventTime":q["eventTime"],"receiptTime":q["receiptTime"],"inputs":q}
 except (KeyError,ValueError,TypeError):return unavailable("missing/stale/invalid current quote")
def projection(inp,asof,contract):
 try:
  if not inp:return unavailable("no explicit current projection inputs")
  q=pair(inp["quotePair"],asof,contract)
  if inp.get("underlying")!=PAIRS.get(root_of(contract)) or inp.get("contract")!=PAIRS.get(root_of(contract)):raise ValueError("native map ETF identity missing or mismatched")
  if inp.get("model")!="quote-ratio-v1" or not inp.get("mapIdentity") or inp.get("nativeUnits")!="ETF dollars" or not inp.get("source") or not inp.get("quality"):raise ValueError("missing map/model/source/units")
  t=stamp(inp["eventTime"]);receipt=stamp(inp["receiptTime"])
  if not t<=receipt<=asof or not 0<=(asof-t).total_seconds()<=QUOTE_MAX_AGE:raise ValueError("future/stale native map")
  if abs((t-stamp(inp["quotePair"]["etf"]["eventTime"])).total_seconds())>QUOTE_MAX_SKEW:raise ValueError("map/quote mismatch")
  if not inp.get("levels") or not all(positive(x) for x in inp["levels"].values()):raise ValueError("missing native prices")
  if inp.get("gexUnits") not in (None,"USD per 100% move"):raise ValueError("GEX units must remain per 100%")
  return {"status":"available","label":"current quote-ratio projection; approximate, not a tick-accuracy claim","model":"quote-ratio-v1","mapIdentity":inp["mapIdentity"],"underlying":inp["underlying"],"contract":inp["contract"],"nativeUnits":"ETF dollars","projectedUnits":"futures index points","ratio":q["ratio"],"nativeLevels":inp["levels"],"projectedLevels":{k:v*q["ratio"] for k,v in inp["levels"].items()},"gexUnits":inp.get("gexUnits"),"inputs":inp}
 except (KeyError,ValueError,TypeError):return unavailable("missing/invalid/stale projection inputs or units")
def overnight(bars,day,asof,contract):
 return unavailable("full CME holiday/Globex calendar not verified; cash-reference windows do not define futures trade dates")
def input_metadata(inp):
 source=inp.get("source")
 if not ((isinstance(source,str) and source.strip()) or (isinstance(source,dict) and source)):raise ValueError("explicit input source required")
 if not isinstance(inp.get("quality"),str) or not inp["quality"].strip():raise ValueError("explicit input quality required")
 if "provenance" in inp and not isinstance(inp["provenance"],dict):raise ValueError("provenance must be an object")
 return {"source":source,"quality":inp["quality"],"provenance":inp.get("provenance",{}),"inputHash":hashlib.sha256(json.dumps(inp,sort_keys=True,allow_nan=False).encode()).hexdigest()}
def build(inp):
 if inp.get("schemaVersion")!=1:raise ValueError("input schemaVersion must be 1")
 for key in ("source","quality","contract","instrument","asof","targetSession","bars"):
  if key not in inp:raise ValueError("missing "+key)
 metadata=input_metadata(inp)
 if not identity(inp["instrument"],inp["contract"]):raise ValueError("unsupported instrument/actual contract identity")
 asof=stamp(inp["asof"]);target=date.fromisoformat(inp["targetSession"]).isoformat();w=window(target,inp["instrument"])
 if inp["instrument"] in ("NQ","ES"):
  expiry=inp.get("contractExpiry",{})
  if expiry.get("contract")!=inp["contract"] or not expiry.get("source") or not expiry.get("quality"):raise ValueError("explicit sourced contractExpiry required")
  if w and stamp(expiry["expiresAt"])<=max(w[1],asof):raise ValueError("actual contract expires before target window/asof; explicit roll required")
 p=prior(target) if w else None
 facts=[]
 for f in inp.get("macroFacts",[]):
  if not f.get("sourceUrl","").startswith("https://") or not f.get("text") or stamp(f["eventTime"])>stamp(f["receiptTime"]) or stamp(f["receiptTime"])>asof:raise ValueError("invalid cited macro fact")
  facts.append(f)
 packet={"schemaVersion":1,"kind":"offline-prep","asof":inp["asof"],"targetSession":target,"instrument":inp["instrument"],"contract":inp["contract"],"source":inp["source"],"quality":inp["quality"],"contractExpiry":inp.get("contractExpiry"),"inputHash":hashlib.sha256(json.dumps(inp,sort_keys=True,allow_nan=False).encode()).hexdigest(),"calendar":{"id":CALENDAR,"source":SOURCE,"timezone":"America/New_York","sources":[SOURCE,NASDAQ_SOURCE],"supported":"NQ/ES cash-reference RTH, QQQ/SPY equity RTH; 2026 only; not CME full session"},"priorSession":p,"levels":levels(inp["bars"],p,asof,inp["contract"]) if p else unavailable("unsupported target session"),"overnight":overnight(inp["bars"],target,asof,inp["contract"]),"expectedMove":expected_move(inp,target,asof,inp["contract"]) if w else unavailable("unsupported target session"),"macroFacts":facts,"macroStatus":"source-cited inputs supplied; not independently verified by this program" if facts else "absent","projection":projection(inp.get("projection"),asof,inp["contract"]),"currentQuote":current_quote(inp.get("currentQuote"),asof,inp["contract"]),"mapIdentity":(inp.get("projection") or {}).get("mapIdentity"),"liveEnabled":False}
 packet.update(metadata)
 packet["packetId"]=hashlib.sha256(json.dumps(packet,sort_keys=True,allow_nan=False).encode()).hexdigest()
 return packet
def validate(packet):
 if packet.get("schemaVersion")!=1 or packet.get("kind")!="offline-prep":raise ValueError("missing/invalid prep packet")
 copy=dict(packet);ident=copy.pop("packetId",None)
 if ident!=hashlib.sha256(json.dumps(copy,sort_keys=True,allow_nan=False).encode()).hexdigest():raise ValueError("prep packet integrity failure")
def review(packet,inp):
 validate(packet)
 metadata=input_metadata(inp)
 target=date.fromisoformat(inp["targetSession"]).isoformat()
 if inp.get("schemaVersion")!=1 or target!=packet["targetSession"] or inp.get("contract")!=packet["contract"]:raise ValueError("review/prep identity mismatch")
 asof=stamp(inp["asof"])
 if asof<stamp(packet["asof"]):raise ValueError("review precedes prep")
 # Keep the exact hashed prep immutable. Availability in it refers only to prep.asof.
 retained_quote=packet.get("currentQuote",{}).get("inputs")
 retained_projection=packet.get("projection",{}).get("inputs")
 return {"schemaVersion":1,"kind":"offline-session-review",**metadata,"prepPacketId":packet["packetId"],"targetSession":target,"contract":packet["contract"],"asof":inp["asof"],"prepContext":packet,"prepContextRole":"historical prep context; all original availability verdicts refer to prep asof only","prepAsof":packet["asof"],"reviewCurrentQuote":current_quote(retained_quote,asof,inp["contract"]),"reviewProjection":projection(retained_projection,asof,inp["contract"]),"session":levels(inp["bars"],target,asof,inp["contract"]),"verdict":"descriptive only; no edge claim"}
def markdown(packet):
 summary=""
 if packet["kind"]=="offline-prep":
  summary=f"Instrument: {packet['contract']} | Target: {packet['targetSession']} | As of: {packet['asof']}\n\nQuality: {packet['quality']}\n\nPrior cash session: {packet['levels']['status']}  -  {packet['levels'].get('reason','complete coverage')}\n\nExpected move: {packet['expectedMove']['status']}  -  {packet['expectedMove'].get('label',packet['expectedMove'].get('reason'))}\n\nMacro facts: {packet['macroStatus']}\n\n"
 if packet["kind"]=="offline-session-review":
  summary=f"Review data source: {packet['source']}\n\nReview data quality: {packet['quality']}\n\nReview input hash: {packet['inputHash']}\n\nHistorical prep asof: {packet['prepAsof']} (not review-time current)\n\nReview-time quote: {packet['reviewCurrentQuote']['status']}\n\nReview-time projection: {packet['reviewProjection']['status']}\n\n"
 return "# "+packet["kind"]+"\n\n"+summary+"```json\n"+json.dumps(packet,indent=2,allow_nan=False)+"\n```\n"

def html_report(packet):
 from html import escape
 def esc(v):return escape(str(v))
 def section(title,value):
  if value.get("status")=="unavailable":body="<p>Unavailable: "+esc(value["reason"])+"</p>"
  else:
   body="<dl>"+"".join("<dt>"+esc(k)+"</dt><dd>"+esc(v)+"</dd>" for k,v in value.items() if k not in ("inputs","quotes","prepContext") and not isinstance(v,(dict,list)))+"</dl>"
   for k in ("nativeLevels","projectedLevels"):
    if k in value:body+="<h3>"+esc(k)+"</h3><dl>"+"".join("<dt>"+esc(n)+"</dt><dd>"+esc(v)+"</dd>" for n,v in value[k].items())+"</dl>"
  return "<section><h2>"+esc(title)+"</h2>"+body+"</section>"
 prep=packet if packet["kind"]=="offline-prep" else packet["prepContext"]
 is_review=packet["kind"]=="offline-session-review"
 content=section("Historical prep cash-reference RTH" if is_review else "Prior cash-reference RTH",prep["levels"])+section("Completed overnight pre-cash window",prep["overnight"])+section("Historical prep prior-close expected move" if is_review else "Prior-close expected move",prep["expectedMove"])
 if is_review:
  for title,key in (("Historical prep quote","currentQuote"),("Historical prep ETF/futures projection","projection")):
   value=dict(prep[key])
   if value["status"]=="available":value.update(status="historical",availabilityAtPrep="available",prepAsof=prep["asof"],label="Retained historical prep context; not current at review asof")
   content+=section(title,value)
  content+=section("Review-time current quote",packet["reviewCurrentQuote"])+section("Review-time ETF/futures projection",packet["reviewProjection"])+section("Reviewed cash-reference session",packet["session"])
  source=packet["source"] if isinstance(packet["source"],str) else json.dumps(packet["source"],sort_keys=True)
  content=section("Independent review data provenance",{"status":"available","source":source,"quality":packet["quality"],"inputHash":packet["inputHash"]})+content
 else:content+=section("Current quote",prep["currentQuote"])+section("Current ETF/futures projection",prep["projection"])
 quality=("Review data quality: "+packet["quality"]+" | Historical prep quality: "+prep["quality"]+" | Historical prep asof: "+prep["asof"]) if is_review else prep["quality"]
 return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Offline brief</title><style>body{margin:auto;max-width:960px;padding:24px;background:#101923;color:#edf2f7;font:16px/1.5 system-ui}h1{font-size:28px}h2{font-size:21px}section{background:#1a2734;border:1px solid #405468;padding:20px;margin:16px 0;border-radius:8px}dl{display:grid;grid-template-columns:minmax(120px,1fr) minmax(0,2fr);gap:8px}dt{color:#b9cbdc}dd{margin:0;overflow-wrap:anywhere}pre{white-space:pre-wrap;overflow-wrap:anywhere}h3{font-size:17px}</style><body><h1>'+esc(packet["kind"])+': '+esc(packet["contract"])+ '</h1><p>Target '+esc(packet["targetSession"])+ ' | As of '+esc(packet["asof"])+ '</p><p>'+esc(quality)+ '</p><p>Descriptive offline context. No predictive edge claim. Macro facts: '+esc(prep["macroStatus"])+ '</p>'+content+'<details><summary>Versioned packet and provenance</summary><pre>'+esc(json.dumps(packet,indent=2,allow_nan=False))+'</pre></details></body></html>'

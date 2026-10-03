"""Deterministic offline cash-session prep. No IO, provider or calendar inference."""
import hashlib,json,math
from datetime import date,datetime,time,timedelta,timezone
from zoneinfo import ZoneInfo
NY=ZoneInfo("America/New_York")
CALENDAR="nyse-cash-2026-v1"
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
 if d.year!=2026 or instrument!="SPY": return None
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
def levels(bars,day,asof,instrument):
 w=window(day,instrument)
 if not w:return unavailable("unsupported or closed cash session")
 start,end=w
 base={"definition":"completed NYSE cash RTH [open,close)","start":iso(start),"end":iso(end),"calendar":CALENDAR}
 if end>asof:return {**base,**unavailable("session not completed at asof")}
 rows={}
 for b in bars:
  t=stamp(b["eventTime"]);receipt=stamp(b["receiptTime"])
  if receipt<t:raise ValueError("receipt precedes event")
  if start<=t<end and t+timedelta(minutes=1)<=asof and receipt<=asof:
   if b.get("contract")!=instrument: continue
   if t.second or t.microsecond or not all(positive(b[k]) for k in ("open","high","low","close")):raise ValueError("invalid minute OHLC")
   if not b["low"]<=min(b["open"],b["close"])<=max(b["open"],b["close"])<=b["high"]:raise ValueError("invalid OHLC ordering")
   if t in rows:raise ValueError("duplicate minute")
   rows[t]=b
 expected=int((end-start).total_seconds()/60)
 complete=all(start+timedelta(minutes=i) in rows for i in range(expected))
 base.update(observedMinutes=len(rows),expectedMinutes=expected)
 if not complete:return {**base,**unavailable("incomplete minute coverage; no full-session levels")}
 return {**base,"status":"available","high":max(b["high"] for b in rows.values()),"low":min(b["low"] for b in rows.values()),"close":rows[end-timedelta(minutes=1)]["close"]}
def expected_move(inp,target,asof,instrument):
 e=inp.get("expectedMove")
 if not e:return unavailable("no eligible options or IV input")
 p=prior(target);w=window(p) if p else None
 if not w:return unavailable("prior session unsupported")
 try:
  t=stamp(e["eventTime"]);r=stamp(e["receiptTime"])
  if not (w[1]-timedelta(minutes=30)<=t<w[1] and t<=r<=asof):return unavailable("stale, future or outside prior-close capture window")
  if e["expiry"]!=target or e["contract"]!=instrument or e["underlying"]!=instrument:return unavailable("wrong expiry, contract or projection unsupported")
  anchor=e["anchor"]
  if stamp(e["anchorTime"])!=t or not positive(anchor):return unavailable("invalid or asynchronous prior-close anchor")
  if e.get("model")=="atm-straddle-percent-v1":
   if not e.get("source") or not all(positive(e.get(k)) for k in ("callMid","putMid","underlyingSpot")) or not math.isclose(e.get("percent",0),(e["callMid"]+e["putMid"])/e["underlyingSpot"]*100,rel_tol=1e-9):return unavailable("missing or inconsistent normalized straddle premiums")
   if e.get("coverage")!="paired-atm" or e.get("quality")!="bid-ask-mid" or not positive(e.get("percent")):return unavailable("ineligible options coverage or quality")
   move=anchor*e["percent"]/100
   assumptions="captured paired ATM straddle percent; priced to target expiry, no probability claim"
  elif e.get("model")=="iv-252-v1":
   if not e.get("source") or e.get("ivSource")!="VIX" or not positive(e.get("ivPercent")):return unavailable("unsupported IV fallback")
   move=anchor*(e["ivPercent"]/100)/math.sqrt(252)
   assumptions="explicit VIX percent proxy; one trading session, 252 sessions/year; not ETF option IV"
  else:return unavailable("unsupported model")
  return {"status":"available","label":"PRIOR-CLOSE anchored estimate (not morning forecast)","anchor":anchor,"points":move,"lower":anchor-move,"upper":anchor+move,"inputs":e,"assumptions":assumptions}
 except (KeyError,ValueError,TypeError):return unavailable("invalid expected-move input")
def build(inp):
 if inp.get("schemaVersion")!=1:raise ValueError("input schemaVersion must be 1")
 for key in ("source","quality","contract","instrument","asof","targetSession","bars"):
  if key not in inp:raise ValueError("missing "+key)
 if not inp["source"] or not inp["quality"]:raise ValueError("source and quality required")
 if inp["instrument"]!=inp["contract"]:raise ValueError("explicit contract differs; rollover unsupported")
 asof=stamp(inp["asof"]);target=inp["targetSession"];w=window(target,inp["instrument"])
 p=prior(target) if w else None
 facts=[]
 for f in inp.get("macroFacts",[]):
  if not f.get("sourceUrl","").startswith("https://") or not f.get("text") or stamp(f["eventTime"])>stamp(f["receiptTime"]) or stamp(f["receiptTime"])>asof:raise ValueError("invalid cited macro fact")
  facts.append(f)
 packet={"schemaVersion":1,"kind":"offline-prep","asof":inp["asof"],"targetSession":target,"instrument":inp["instrument"],"contract":inp["contract"],"source":inp["source"],"quality":inp["quality"],"inputHash":hashlib.sha256(json.dumps(inp,sort_keys=True,allow_nan=False).encode()).hexdigest(),"calendar":{"id":CALENDAR,"source":SOURCE,"timezone":"America/New_York","supported":"SPY cash RTH, 2026 only"},"priorSession":p,"levels":levels(inp["bars"],p,asof,inp["contract"]) if p else unavailable("unsupported target session"),"overnight":unavailable("Globex calendar and product windows not verified"),"expectedMove":expected_move(inp,target,asof,inp["contract"]) if w else unavailable("unsupported target session"),"macroFacts":facts,"macroStatus":"source-cited inputs supplied; not independently verified by this program" if facts else "absent","mapIdentity":None,"liveEnabled":False}
 packet["packetId"]=hashlib.sha256(json.dumps(packet,sort_keys=True,allow_nan=False).encode()).hexdigest()
 return packet
def validate(packet):
 if packet.get("schemaVersion")!=1 or packet.get("kind")!="offline-prep":raise ValueError("missing/invalid prep packet")
 copy=dict(packet);ident=copy.pop("packetId",None)
 if ident!=hashlib.sha256(json.dumps(copy,sort_keys=True,allow_nan=False).encode()).hexdigest():raise ValueError("prep packet integrity failure")
def review(packet,inp):
 validate(packet)
 if inp.get("schemaVersion")!=1 or inp.get("targetSession")!=packet["targetSession"] or inp.get("contract")!=packet["contract"]:raise ValueError("review/prep identity mismatch")
 asof=stamp(inp["asof"])
 if asof<stamp(packet["asof"]):raise ValueError("review precedes prep")
 return {"schemaVersion":1,"kind":"offline-session-review","prepPacketId":packet["packetId"],"targetSession":packet["targetSession"],"contract":packet["contract"],"asof":inp["asof"],"prepContext":packet,"session":levels(inp["bars"],inp["targetSession"],asof,inp["contract"]),"verdict":"descriptive only; no edge claim"}
def markdown(packet):
 summary=""
 if packet["kind"]=="offline-prep":
  summary=f"Instrument: {packet['contract']} | Target: {packet['targetSession']} | As of: {packet['asof']}\n\nQuality: {packet['quality']}\n\nPrior cash session: {packet['levels']['status']} â€” {packet['levels'].get('reason','complete coverage')}\n\nExpected move: {packet['expectedMove']['status']} â€” {packet['expectedMove'].get('label',packet['expectedMove'].get('reason'))}\n\nMacro facts: {packet['macroStatus']}\n\n"
 return "# Offline "+packet["kind"]+"\n\n"+summary+"```json\n"+json.dumps(packet,indent=2,allow_nan=False)+"\n```\n"

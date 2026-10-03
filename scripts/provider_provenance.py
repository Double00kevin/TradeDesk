"""Read-only provider schema provenance and operation matrix. No credentials or IO SDK.
Retained official-origin Schwab document has no declared revision/date; pin its
V2 commit/hash, never claim the conflicting equity layouts are live-verified.
"""
import hashlib,json
from pathlib import Path
import argparse
p=argparse.ArgumentParser();p.add_argument('--v2',type=Path,required=True);p.add_argument('--v3',type=Path,required=True);args=p.parse_args()
ROOT=Path(__file__).resolve().parents[1];V2=args.v2.resolve();V3=args.v3.resolve();OUT=ROOT/'runtime/phase4';OUT.mkdir(parents=True,exist_ok=True)
files=[V2/'docs/info/SchwabStreamerAPI.md',V2/'src/trade_desk/broker/schwab_rest.py',V2/'src/trade_desk/broker/schwab_streamer_async.py',V2/'tests/test_schwab_streamer_async.py',V3/'feeds/rithmic/pyproject.toml',V3/'src/ttd_v3/rithmic/client.py',V3/'src/ttd_v3/rithmic/trades.py']
report={'status':'offline-implemented','liveEnabled':False,'acceptance':'schema/SDK mocks only; no real wire',
 'sources':[{'path':str(p),'sha256':hashlib.sha256(p.read_bytes()).hexdigest()} for p in files],
 'rithmic':{'sdk':'async-rithmic==1.6.6','sourceCommit':'6be0e858c71ae84c5391f9ca5ec4e761b98ca7b4','upstream':'https://github.com/rundef/async_rithmic/tree/v1.6.6',
 'implemented':['ticker/history injected factories','SDK subscribe_to_market_data and get_historical_tick_data wiring','serialized request guards 100/206','150 LastTrade and 151 BBO','207 REGULAR one-tick replay','77 ForcedLogout and 11 login response classification','exact ns/us context and explicit receipt fallback','callback/backfill no-double-delivery and multi-instrument queue'],
 'unsupported':['TimeBar/aggregate tick replay candles','depth','orders/PnL/accounts','unique LastTrade ID or contiguous sequence (not in schema)'],
 'remainingVerification':['actual provider connection/wire semantics and entitlements','authoritative distinction of unknown data rejection codes (terminal provider_rejected; no inferred entitlement cause)']},
 'schwab':{'api':'REST marketdata v1; retained streamer table unversioned','sourceCommit':'54bfd8178b4249c6d47d4638c5d31fa783601bdc','officialPortal':'https://developer.schwab.com/products/trader-api--individual/details/documentation/Retail%20Trader%20API%20Production',
 'implemented':['injected GET /marketdata/v1/quotes, /pricehistory, /chains','nested native option Greeks/OI and quote timestamps','numeric LEVELONE_EQUITIES/FUTURES quote state','CHART_EQUITY/FUTURES candle state and subsequent-transition finalization','explicit corrections for last finalized interval','actual data-only SUBS envelopes over injected send/recv','HTTP status/stream response classification and terminal stops'],
 'schemaProfiles':{'schwab_chart_equity_retained_table_54bfd8178':{'service':'CHART_EQUITY','source':'retained official-origin document lines 1003-1009','OHLCV':'1,2,3,4,5','sequence':'6','chartTime':'7','declaredVersion':'not supplied'},'v2_observed_chart_equity_54bfd8178':{'service':'CHART_EQUITY','source':'V2 parser around line 628 and test_schwab_streamer_async.py synthetic fixtures; source comment reports SPY 2026-05-26 observation','OHLCV':'2,3,4,5,6','sequence':'1','chartTime':'7'},'schwab_chart_futures_retained_table_54bfd8178':{'service':'CHART_FUTURES','source':'retained table lines 1066-1071; V2 parser agrees','OHLCV':'2,3,4,5,6','chartTime':'1'}},
 'unsupported':['REST futures candles','non-minute REST history','depth/advanced services/accounts','LEVELONE messages as actual trades/aggressor'],
 'remainingVerification':['current actual CHART_EQUITY wire profile (two conflicting retained sources; no heuristic detection)','real sessions/auth/entitlements','exact OI effective date (not provided)']},
 'connectionPolicy':'factory/HTTP/wire objects must be declared offline test doubles; connect/login/background creation remain disabled; no credential loader or real SDK default client binding',
 'limits':'recorder event byte cap may refuse a wide option snapshot; chain parser has 12000-contract cap; no deletion',
 'fullMapRawContracts':'saved full-map summaries lack raw contracts; raw recomputation unavailable'}
(OUT/'provider-adapters.json').write_text(json.dumps(report,indent=2),encoding='utf-8');print(json.dumps({'status':report['status'],'sources':len(files),'rithmicSDK':report['rithmic']['sdk'],'schwabProfiles':list(report['schwab']['schemaProfiles'])}))

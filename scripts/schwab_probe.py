"""Manual finite probe, existing auth only. Never refreshes or saves secrets."""
import argparse
import json
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.schwab_auth import NEW_SERVICE,TOKEN_ENTRY
from engine.schwab_oauth import windows_store
from engine.schwab_rest import MarketDataRest, failure_category, quote_freshness

def history_summary(rows, start, end):
    from zoneinfo import ZoneInfo
    days = {}
    ordered = sorted(r['source_time'] for r in rows)
    outside = sum(not start <= t <= end for t in ordered)
    for t in ordered:
        local = datetime.fromtimestamp(t, ZoneInfo('America/New_York'))
        central = datetime.fromtimestamp(t, ZoneInfo('America/Chicago'))
        minute = local.hour*60+local.minute
        bucket = 'premarket' if minute < 570 else 'cashReference' if minute < 960 else 'postmarket'
        day = days.setdefault(local.date().isoformat(), {'premarket':0,'cashReference':0,'postmarket':0,
            'firstNewYork':local.isoformat(),'lastNewYork':local.isoformat(),'lastCentral':central.isoformat()})
        day[bucket] += 1
        day['lastNewYork'] = local.isoformat()
        day['lastCentral'] = central.isoformat()
    return {'requestedStart':start,'requestedEnd':end,'outsideRequestedWindow':outside,
        'duplicateMinuteTimestamps':len(ordered)-len(set(ordered)),
        'gapsOverOneMinute':sum(b-a>60 for a,b in zip(ordered,ordered[1:])),
        'observedByDate':days,'completion':'unverified REST observation',
        'coverage':'counts describe observations; gaps/holiday/session completeness not certified'}

def options_summary(row, received):
    contracts = row['contracts']
    expiries = {}
    for c in contracts:
        expiry=expiries.setdefault(c['expiration_date'],{'contracts':0,'strikes':set()})
        expiry['contracts']+=1
        expiry['strikes'].add(c['strike'])
    context=row['source_context']
    timed=[c['quoteTime'] for c in contracts if c['quoteTime'] is not None]
    return {'contractCount':len(contracts),'underlyingQuoteTime':context['underlyingQuoteTime'],
        'underlyingTradeTime':context['underlyingTradeTime'],'chainRealtime':context['realtime'],
        'chainDelayed':context['delayed'],'oiEffectiveDate':'unknown',
        'gammaAndOiPresent':sum(c['gamma'] is not None and c['open_interest'] is not None for c in contracts),
        'missingContractQuoteTimes':len(contracts)-len(timed),
        'firstContractQuoteTime':min(timed) if timed else None,'lastContractQuoteTime':max(timed) if timed else None,
        'futureContractQuoteTimes':sum(t>received for t in timed),
        'expirations':{day:{'contracts':v['contracts'],'distinctStrikes':len(v['strikes'])} for day,v in sorted(expiries.items())},
        'fullMapSelectionVerified':False,'expiryConvention':context['expiryConvention']}

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--auth-check', action='store_true')
    args = parser.parse_args()
    report = {'schemaVersion': 1, 'asof': datetime.now(timezone.utc).isoformat(),
        'mode': 'auth-check' if args.auth_check else 'bounded-rest',
        'owner': 'manual TradeDesk Schwab probe; no scheduler or persistent feed',
        'streamingVerified': False, 'results': [],
        'limitations': ['Saturday responses cannot prove live streaming',
            'extended-hours coverage through 19:00 Central and futures overnight untested',
            'cash-reference prep calendar never filters this capture',
            'REST candle completion remains unverified']}
    complete = False
    try:
        store = windows_store()
        raw = store.get_password(NEW_SERVICE,TOKEN_ENTRY)
        stored = json.loads(raw) if raw else {}
        expiry = datetime.fromisoformat(stored['expires_at']) if stored else None
        report['auth'] = {'present': bool(raw), 'expiresAt': expiry.isoformat() if expiry else None}
        if expiry is None or expiry <= datetime.now(timezone.utc) + timedelta(seconds=60):
            report['gate'] = 'existing-access-token-unavailable-or-expired; operator auth action required; no refresh performed'
            report['failureCategory'] = 'auth'
        elif args.auth_check:
            report['gate'] = 'existing-access-token-unexpired; provider authentication not tested'
            complete = True
        else:
            client = MarketDataRest(stored['access_token'])
            now = datetime.now(timezone.utc)
            start=(now-timedelta(days=2)).timestamp()
            end=now.timestamp()
            for symbol in ('QQQ', 'SPY'):
                for operation in ('quote', 'history', 'options'):
                    result = client.request(operation, symbol, start=start, end=end)
                    rows = result.pop('rows')
                    result.update(symbol=symbol, operation=operation, rowCount=len(rows))
                    if operation == 'options':
                        result.update(options_summary(rows[0], result['receiptTime']))
                    elif rows:
                        result['firstSourceTime'] = min(r['source_time'] for r in rows)
                        result['lastSourceTime'] = max(r['source_time'] for r in rows)
                        if operation == 'history':
                            result.update(history_summary(rows, start, end))
                        if operation == 'quote':
                            result['prices'] = {k:rows[0][k] for k in ('bid','ask','price') if k in rows[0]}
                            result['quoteContext'] = rows[0]['source_context']
                            result.update(quote_freshness(rows[0], result['receiptTime']))
                    report['results'].append(result)
            report['gate'] = 'six-bounded-responses-parsed; no streaming or session acceptance'
            complete = len(report['results']) == 6
    except Exception as error:
        report['failureCategory'] = failure_category(error)
        report['gate'] = 'probe-stopped; sanitized failure; no retry or auth write'
    output = Path(__file__).resolve().parents[1] / 'runtime' / 'schwab'
    output.mkdir(parents=True, exist_ok=True)
    target = output / ('probe-' + datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%S%fZ') + '.json')
    target.write_text(json.dumps(report, indent=2), encoding='utf-8')
    print(json.dumps({'evidence': str(target), 'gate': report['gate'], 'responses': len(report['results'])}))
    return 0 if complete else 2

if __name__ == '__main__':
    sys.exit(main())

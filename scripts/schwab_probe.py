"""Manual finite probe, existing auth only. Never refreshes or saves secrets."""
import argparse
import json
import sys
from datetime import datetime, timezone, timedelta
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from engine.schwab_rest import MarketDataRest, failure_category, quote_freshness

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
        import keyring
        raw = keyring.get_password('com.kevinhillis.trade-desk-v2.schwab', 'oauth_token')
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
            for symbol in ('QQQ', 'SPY'):
                for operation in ('quote', 'history', 'options'):
                    result = client.request(operation, symbol, start=(now-timedelta(days=2)).timestamp(), end=now.timestamp())
                    rows = result.pop('rows')
                    result.update(symbol=symbol, operation=operation, rowCount=len(rows))
                    if operation == 'options':
                        result['contractCount'] = len(rows[0]['contracts'])
                        result['underlyingQuoteTime'] = rows[0]['source_context']['underlyingQuoteTime']
                        result['oiEffectiveDate'] = 'unknown'
                    elif rows:
                        result['firstSourceTime'] = min(r['source_time'] for r in rows)
                        result['lastSourceTime'] = max(r['source_time'] for r in rows)
                        if operation == 'quote':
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

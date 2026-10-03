"""Finite market-data REST boundary. No credential storage, OAuth or streams."""
import json
import math
import re
import urllib.request
import urllib.error
from datetime import datetime, timezone, timedelta
from .provider_schemas import schwab_quote, schwab_history, schwab_chain, schwab_http_status

BASE = 'https://api.schwabapi.com'
MAX_BYTES = 8 * 1024 * 1024

class SafeFailure(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise SafeFailure('redirect-refused')

def bounded_get(path, params, token):
    from urllib.parse import urlencode
    if path not in ('/marketdata/v1/quotes', '/marketdata/v1/pricehistory', '/marketdata/v1/chains'):
        raise SafeFailure('endpoint-refused')
    request = urllib.request.Request(BASE + path + '?' + urlencode(params),
        headers={'Authorization': 'Bearer ' + token, 'Accept': 'application/json'}, method='GET')
    # Ignore environment proxy configuration; redirects may never carry authorization.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())
    try:
        with opener.open(request, timeout=20) as response:
            status = response.status
            raw = response.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as error:
        raise SafeFailure('http-' + str(error.code)) from None
    except Exception:
        raise SafeFailure('network-failure') from None
    if len(raw) > MAX_BYTES:
        raise SafeFailure('response-cap')
    try:
        return status, json.loads(raw)
    except Exception:
        raise SafeFailure('invalid-json') from None

class MarketDataRest:
    def __init__(self, token, *, get=bounded_get, clock=lambda: datetime.now(timezone.utc), max_requests=6):
        if not isinstance(token, str) or not token or '\r' in token or '\n' in token:
            raise SafeFailure('invalid-auth-context')
        if type(max_requests) is not int or not 1 <= max_requests <= 6:
            raise SafeFailure('request-cap')
        self._token = token
        self.get = get
        self.clock = clock
        self.remaining = max_requests
        self.stopped = False

    def request(self, operation, symbol, *, start=None, end=None):
        if self.stopped or self.remaining <= 0:
            raise SafeFailure('stopped')
        if not isinstance(symbol, str) or not re.fullmatch(r'[A-Z][A-Z0-9.]{0,9}', symbol):
            raise SafeFailure('symbol-refused')
        now = self.clock()
        if operation == 'quote':
            path = '/marketdata/v1/quotes'
            params = {'symbols': symbol, 'fields': 'quote'}
        elif operation == 'history':
            if any(type(v) not in (int, float) or not math.isfinite(v) for v in (start, end)) or not 0 < end-start <= 4*86400 or end > now.timestamp():
                raise SafeFailure('history-window-refused')
            path = '/marketdata/v1/pricehistory'
            params = {'symbol': symbol, 'frequencyType': 'minute', 'frequency': 1,
                'startDate': int(start*1000), 'endDate': int(end*1000),
                'needExtendedHoursData': 'true', 'needPreviousClose': 'true'}
        elif operation == 'options' and symbol in ('QQQ', 'SPY'):
            from zoneinfo import ZoneInfo
            day = now.astimezone(ZoneInfo('America/New_York')).date()
            path = '/marketdata/v1/chains'
            params = {'symbol': symbol, 'strikeCount': 80, 'fromDate': day.isoformat(),
                'toDate': (day + timedelta(days=45)).isoformat(), 'includeUnderlyingQuote': 'true'}
        else:
            raise SafeFailure('operation-refused')
        self.remaining -= 1
        try:
            status, payload = self.get(path, params, self._token)
            received = self.clock().timestamp()  # receipt AFTER response, not request start
            schwab_http_status(status)
            if operation == 'quote':
                rows = schwab_quote(payload, symbol, received, 'bounded-rest')
            elif operation == 'history':
                if len(payload.get('candles', [])) > 6000:
                    raise SafeFailure('row-cap')
                rows = schwab_history(payload, symbol, received, 'bounded-rest')
            else:
                rows = schwab_chain(payload, symbol, received, 'bounded-rest', 12000)
            for row in rows:
                row['source_context']['transport'] = 'bounded Schwab REST response'
                row['source_context']['sessionCoverage'] = 'unfiltered provider response; extended hours requested for history'
                if operation == 'history':
                    row['kind'] = 'bar_open'
                    row['source_context']['finality'] = 'REST observation; completion not independently established'
            return {'httpStatus': status, 'receiptTime': received, 'rows': rows}
        except Exception:
            self.stopped = True
            raise SafeFailure('request-failed') from None

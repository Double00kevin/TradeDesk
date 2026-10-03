"""Offline-only data boundary. No provider SDK, environment/credential loader or socket.
V3 client.py at 6be0e858: ticker/history isolation, redaction, terminal ForcedLogout.
Only injected offline transports are executable; live connect remains disabled.
"""
from dataclasses import dataclass,field

CAPABILITIES = {
    'rithmic': {'plants': ('ticker', 'history'), 'operations': ('quote', 'trade', 'history'),
                'candles': False, 'depth': False, 'options': False},
    'schwab': {'plants': ('market-data',), 'operations': ('quote', 'options', 'history','stream'),
               'candles': True, 'depth': False, 'options': True, 'candleServices': ('CHART_EQUITY','CHART_FUTURES'), 'restCandles': 'equity minute only'},
}
TERMINAL = {'ForcedLogout', 'auth', 'entitlement', 'provider_rejected', 'connection_limit', 'unsupported_service', 'invalid_request','permission_refused'}

def redact(text, markers=()):
    for marker in sorted(set(markers), key=len, reverse=True):
        if marker: text = text.replace(marker, '[REDACTED]')
    return text

class TransportFailure(Exception):
    def __init__(self, code):
        self.code = code
        super().__init__(code)

@dataclass(frozen=True)
class SyntheticCredentials:
    """Test-only markers, never real credentials."""
    markers: tuple = field(default=(),repr=False)

class OfflineTransport:
    """Injectable test IO contract. No default network client or credential loader.
    Implementations must explicitly declare offline test IO; connection is gated.
    """
    offline = True
    def connect(self): raise ValueError('Live transport disabled')
    def request(self, operation, parameters): raise NotImplementedError

class FakeTransport(OfflineTransport):
    def __init__(self, batches=(), failures=()):
        self.batches = list(batches)
        self.failures = list(failures)
        self.calls = []
    def request(self, operation, parameters):
        self.calls.append((operation, parameters))
        if self.failures:
            code = self.failures.pop(0)
            if code: raise TransportFailure(code)
        return self.batches.pop(0) if self.batches else []

class Adapter:
    def __init__(self, provider, transport, credentials=None, live=False):
        if live or not isinstance(transport,OfflineTransport) or transport.offline is not True:
            raise ValueError('Live transport disabled; offline injection required')
        if provider not in CAPABILITIES: raise ValueError('Unsupported provider')
        if credentials is not None and type(credentials) is not SyntheticCredentials:
            raise ValueError('Only synthetic credential seam supported')
        self.provider, self.transport = provider, transport
        self.markers = (credentials.markers if credentials else ()) + tuple(getattr(transport,'markers',()))
        self.stopped = False
        self.error = None
    @property
    def capabilities(self): return CAPABILITIES[self.provider].copy()
    def request(self, operation, **parameters):
        if self.stopped: raise TransportFailure('stopped')
        if operation not in CAPABILITIES[self.provider]['operations']:
            raise ValueError('Unsupported data operation')
        # Fake requests carry market parameters only; secrets never passed to transport.
        if set(parameters) - {'instrument', 'start', 'end', 'limit'}:
            raise ValueError('Unsupported request field')
        try:
            result = self.transport.request(operation, parameters)
            if any(marker and marker in str(result) for marker in self.markers):
                raise ValueError('Synthetic secret in payload refused')
            return result
        except TransportFailure as exc:
            code = exc.code if exc.code in TERMINAL | {'disconnect'} else 'transport'
            self.error = code
            if code in TERMINAL: self.stopped = True
            raise TransportFailure(code) from None
        except (ValueError,KeyError,TypeError):
            self.error='invalid_request';self.stopped=True
            raise TransportFailure('invalid_request') from None
        except Exception:
            self.error = 'transport'
            raise TransportFailure('transport') from None

"""Offline-only data boundary. No provider SDK, environment/credential loader or socket.
V3 client.py at 6be0e858: ticker/history isolation, redaction, terminal ForcedLogout.
Only FakeTransport is executable; future transports require separately vetted deployment.
"""
from dataclasses import dataclass

CAPABILITIES = {
    'rithmic': {'plants': ('ticker', 'history'), 'operations': ('quote', 'trade', 'history'),
                'candles': False, 'depth': False, 'options': False},
    'schwab': {'plants': ('market-data',), 'operations': ('quote', 'options', 'history'),
               'candles': False, 'depth': False, 'options': True},
}
TERMINAL = {'ForcedLogout', 'auth', 'entitlement'}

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
    markers: tuple = ()

class FakeTransport:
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
        if live or type(transport) is not FakeTransport:
            raise ValueError('Live transport disabled; fake-only deployment')
        if provider not in CAPABILITIES: raise ValueError('Unsupported provider')
        if credentials is not None and type(credentials) is not SyntheticCredentials:
            raise ValueError('Only synthetic credential seam supported')
        self.provider, self.transport = provider, transport
        self.markers = credentials.markers if credentials else ()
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
        except Exception:
            self.error = 'transport'
            raise TransportFailure('transport') from None

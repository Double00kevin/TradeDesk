"""Schwab capabilities batch: Python parsers follow the documented field tables (offline fixtures)."""
import unittest
from engine.provider_schemas import schwab_chain, chart_equity_layouts_matching, SCHWAB_EQUITY_TABLE, SCHWAB_EQUITY_V2

T = 1_700_000_000

def chain(**prices):
    c = {'symbol': 'QQQ   231117C00500000', 'putCall': 'CALL', 'strikePrice': 500, 'multiplier': 100, 'delta': .5, 'gamma': .02, 'theta': -.1, 'vega': .2, 'rho': .03, 'openInterest': 1234, **prices}
    return {'symbol': 'QQQ', 'underlyingPrice': 501, 'isDelayed': False, 'underlying': {}, 'callExpDateMap': {'2023-11-17:3': {'500.0': [c]}}, 'putExpDateMap': {}}

class SchwabCapabilities(unittest.TestCase):
    def test_chain_reads_spec_price_names_first(self):
        c = schwab_chain(chain(bidPrice=1.2, askPrice=1.3, lastPrice=1.25, markPrice=1.25), 'QQQ', T, 'offline')[0]['contracts'][0]
        self.assertEqual((c['bid'], c['ask'], c['last'], c['mark']), (1.2, 1.3, 1.25, 1.25))
        c = schwab_chain(chain(bid=1.1, ask=1.2, last=1.15), 'QQQ', T, 'offline')[0]['contracts'][0]
        self.assertEqual((c['bid'], c['ask'], c['last'], c['mark']), (1.1, 1.2, 1.15, None))
        c = schwab_chain(chain(bidPrice=2, bid=9), 'QQQ', T, 'offline')[0]['contracts'][0]
        self.assertEqual(c['bid'], 2)

    def test_chart_equity_layout_check(self):
        minute = 1_791_000_000_000
        docs = {'1': 749.0, '2': 750.0, '3': 748.5, '4': 749.6, '5': 50000, '6': 641, '7': minute, '8': 20383}
        legacy = {'1': 641, '2': 749.0, '3': 750.0, '4': 748.5, '5': 749.6, '6': 50000, '7': minute, '8': 20383}
        self.assertEqual(chart_equity_layouts_matching(docs, minute + 20_000), [SCHWAB_EQUITY_TABLE])
        self.assertEqual(chart_equity_layouts_matching(legacy, minute + 20_000), [SCHWAB_EQUITY_V2])
        self.assertEqual(chart_equity_layouts_matching(docs, minute + 600_000), [])
        self.assertEqual(chart_equity_layouts_matching({**docs, '7': minute + 1}), [])

if __name__ == '__main__':
    unittest.main()

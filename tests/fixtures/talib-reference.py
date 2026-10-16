"""Independent reference values for the study library (tests/desk-studylib.test.mjs).

Generated with TA-Lib 0.8.1 (python wrapper of the TA-Lib C library) — an implementation
independent of ours. Bars: a fixed pseudo-random walk (LCG seed 12345), prices in ticks.
Run: python3 tests/fixtures/talib-reference.py > tests/fixtures/talib-reference.json
"""
import json, math
import numpy as np, talib

def bars(n=400, seed=12345):
    s = seed; rnd = []
    def r():
        nonlocal s
        s = (s * 1103515245 + 12345) % 2**31
        return s / 2**31
    out = []; price = 24000.0
    for i in range(n):
        o = price
        moves = [round((r() - 0.5) * 8) for _ in range(6)]
        path = [o]
        for m in moves: path.append(path[-1] + m)
        c = path[-1]; h = max(path); l = min(path); v = 1 + int(r() * 500)
        out.append(dict(open=o, high=h, low=l, close=c, volume=v))
        price = c
    return out

B = bars()
O = np.array([b['open'] for b in B], float); H = np.array([b['high'] for b in B], float)
L = np.array([b['low'] for b in B], float); C = np.array([b['close'] for b in B], float); V = np.array([b['volume'] for b in B], float)
def lst(a): return [None if (x is None or math.isnan(x)) else float(x) for x in a]
ref = {
  'generator': 'TA-Lib ' + talib.__version__, 'bars': B,
  'SMA20': lst(talib.SMA(C, 20)), 'EMA20': lst(talib.EMA(C, 20)), 'WMA20': lst(talib.WMA(C, 20)),
  'DEMA20': lst(talib.DEMA(C, 20)), 'TEMA20': lst(talib.TEMA(C, 20)), 'T3_5_07': lst(talib.T3(C, 5, 0.7)),
  'STDDEV20': lst(talib.STDDEV(C, 20, 1)),
  'BB_upper': lst(talib.BBANDS(C, 20, 2, 2, 0)[0]), 'BB_mid': lst(talib.BBANDS(C, 20, 2, 2, 0)[1]), 'BB_lower': lst(talib.BBANDS(C, 20, 2, 2, 0)[2]),
  'RSI14': lst(talib.RSI(C, 14)),
  'MACD': lst(talib.MACD(C, 12, 26, 9)[0]), 'MACD_signal': lst(talib.MACD(C, 12, 26, 9)[1]), 'MACD_hist': lst(talib.MACD(C, 12, 26, 9)[2]),
  'MOM10': lst(talib.MOM(C, 10)), 'ROC10': lst(talib.ROC(C, 10)),
  'ATR14': lst(talib.ATR(H, L, C, 14)), 'TRANGE': lst(talib.TRANGE(H, L, C)),
  'STOCH_k': lst(talib.STOCH(H, L, C, 14, 3, 0, 3, 0)[0]), 'STOCH_d': lst(talib.STOCH(H, L, C, 14, 3, 0, 3, 0)[1]),
  'WILLR14': lst(talib.WILLR(H, L, C, 14)), 'CCI20': lst(talib.CCI(H, L, C, 20)),
  'ADX14': lst(talib.ADX(H, L, C, 14)), 'PLUS_DI14': lst(talib.PLUS_DI(H, L, C, 14)), 'MINUS_DI14': lst(talib.MINUS_DI(H, L, C, 14)),
  'AROON_down25': lst(talib.AROON(H, L, 25)[0]), 'AROON_up25': lst(talib.AROON(H, L, 25)[1]), 'AROONOSC25': lst(talib.AROONOSC(H, L, 25)),
  'AD': lst(talib.AD(H, L, C, V)), 'ADOSC_3_10': lst(talib.ADOSC(H, L, C, V, 3, 10)),
  'LINEARREG20': lst(talib.LINEARREG(C, 20)), 'LINEARREG_SLOPE20': lst(talib.LINEARREG_SLOPE(C, 20)),
  'SAR': lst(talib.SAR(H, L, 0.02, 0.2)), 'MIDPRICE20': lst(talib.MIDPRICE(H, L, 20)),
  'MAX_H20': lst(talib.MAX(H, 20)), 'MIN_L20': lst(talib.MIN(L, 20)),
}
print(json.dumps(ref))

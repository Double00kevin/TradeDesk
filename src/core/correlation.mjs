// Correlation viewer calculation (docs/CORRELATION_AND_PREP.md#correlation): sampling, window, returns and missing-data modes.
// Pure; the hand-worked example in the doc is tests/desk-residuals-panels.test.mjs.

export const MISSING_MODES = [['ffill', 'Forward-fill gaps'], ['pairwise', 'Pairwise (drop gaps per pair)'], ['complete', 'Complete samples only (all instruments)']];
export const RETURN_KINDS = [['log', 'Log returns'], ['simple', 'Simple returns']];

/** Carry the last known price forward (a value before the window may be passed as `before`). */
export function forwardFill(prices, before = null) {
  let last = before; return prices.map(v => { if (v != null) last = v; return last; });
}

/** Returns between consecutive samples; index 0 is always null. A return needs both prices (> 0). */
export function returnsOf(prices, kind = 'log') {
  return prices.map((v, i) => {
    const p = prices[i - 1];
    if (i === 0 || v == null || p == null || !(p > 0) || !(v > 0)) return null;
    return kind === 'simple' ? v / p - 1 : Math.log(v / p);
  });
}

/** Pearson r over the positions where both values exist (and `mask` allows); null with < 3 samples or zero variance. */
export function pearsonN(a, b, mask = null) {
  let n = 0, sa = 0, sb = 0;
  const idx = [];
  for (let i = 0; i < Math.min(a.length, b.length); i++) { if (a[i] == null || b[i] == null || (mask && !mask[i])) continue; idx.push(i); n++; sa += a[i]; sb += b[i]; }
  if (n < 3) return { r: null, n };
  const ma = sa / n, mb = sb / n; let c = 0, va = 0, vb = 0;
  for (const i of idx) { const x = a[i] - ma, y = b[i] - mb; c += x * y; va += x * x; vb += y * y; }
  return { r: va > 0 && vb > 0 ? c / Math.sqrt(va * vb) : null, n };
}

/**
 * Correlation matrix of sampled prices. `series[k]` = price per interval (null = no trade in it); `before[k]` = the last price
 * before the window (forward-fill only). opts: { missing: 'ffill' | 'pairwise' | 'complete', returns: 'log' | 'simple',
 * samples: N (keep only the last N + 1 intervals) | null }.
 * @returns {{ r: (number|null)[][], n: number[][], prices: (number|null)[][], returns: (number|null)[][], complete: number | null }}
 */
export function correlationMatrix(series, opts = {}) {
  const missing = opts.missing || 'ffill', kind = opts.returns || 'log', before = opts.before || [];
  let prices = series.map((s, k) => missing === 'ffill' ? forwardFill(s, before[k] ?? null) : s.slice());
  if (opts.samples > 0) prices = prices.map(p => p.slice(Math.max(0, p.length - (opts.samples + 1))));
  const rets = prices.map(p => returnsOf(p, kind));
  const len = rets.length ? rets[0].length : 0;
  const mask = missing === 'complete' ? Array.from({ length: len }, (_, i) => rets.every(r => r[i] != null)) : null;
  const r = [], n = [];
  for (let i = 0; i < rets.length; i++) {
    r.push([]); n.push([]);
    for (let j = 0; j < rets.length; j++) {
      if (i === j) { const c = rets[i].filter((v, t) => v != null && (!mask || mask[t])).length; r[i].push(c >= 3 ? 1 : null); n[i].push(c); continue; }
      const x = pearsonN(rets[i], rets[j], mask); r[i].push(x.r); n[i].push(x.n);
    }
  }
  return { r, n, prices, returns: rets, complete: mask ? mask.filter(Boolean).length : null };
}

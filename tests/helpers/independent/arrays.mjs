// Array helpers for data-sized arrays (October 24, 2026). `Math.max(...xs)`, `Math.min(...xs)` and `a.push(...xs)` pass every
// element as a call argument: past ~10^5 elements V8 throws "RangeError: Maximum call stack size exceeded". A full recorded day
// holds millions of prints (the desk's 2026-10-23 replay crashed CHARTS-rewardRiskCheck, CHARTS-ownStudies and
// CHARTS-twoSessionChecks this way), so the harness uses these loops wherever an array grows with the data.

/** Largest of `xs` (or of `f(x)`), like Math.max(...xs): values as numbers, −Infinity when empty, NaN when any is NaN. */
export function maxOf(xs, f = null) {
  let m = -Infinity;
  for (let i = 0; i < xs.length; i++) { const v = +(f ? f(xs[i], i) : xs[i]); if (v > m) m = v; else if (v !== v) return NaN; }
  return m;
}
/** Smallest of `xs` (or of `f(x)`), like Math.min(...xs): values as numbers, Infinity when empty, NaN when any is NaN. */
export function minOf(xs, f = null) {
  let m = Infinity;
  for (let i = 0; i < xs.length; i++) { const v = +(f ? f(xs[i], i) : xs[i]); if (v < m) m = v; else if (v !== v) return NaN; }
  return m;
}
/** Appends every element of `src` to `dst` (like dst.push(...src), without the argument limit); returns `dst`. */
export function pushAll(dst, src) {
  for (let i = 0; i < src.length; i++) dst.push(src[i]);
  return dst;
}

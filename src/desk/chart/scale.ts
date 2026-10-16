/** Price-axis fit used by auto scale: the visible high/low with a margin, as { top, tickPx }. */
export function fitScale(hi: number, lo: number, plotH: number) {
  const range = Math.max(4, hi - lo), pad = range * 0.08 + 1;
  return { tickPx: plotH / (range + 2 * pad), top: hi + pad };
}
/**
 * The first view of a manual-scale chart (auto scale off) once it has data — a restored layout, or a
 * new instrument. The saved manual view is used when it shows any of the visible prices; otherwise
 * (no saved view — layouts saved before Oct 12 kept only `autoScale: false` — or a view of other
 * prices) the chart is fitted once and stays manual from there. Before this a restored manual chart
 * started at price 0 and drew its candles off screen (Oct 12 checkpoint).
 */
export function initialManualScale(saved: { top: number; tickPx: number } | undefined, hi: number, lo: number, plotH: number) {
  if (saved && Number.isFinite(saved.top) && saved.tickPx > 0 && Number.isFinite(saved.tickPx)) {
    const bottom = saved.top - plotH / saved.tickPx;
    if (saved.top >= lo && bottom <= hi) return { top: saved.top, tickPx: saved.tickPx, restored: true };
  }
  return { ...fitScale(hi, lo, plotH), restored: false };
}

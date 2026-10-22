// Overlay scales for comparing instruments (F17.05): percent change, indexed to 100, each on its own price scale, or
// mapped onto the first instrument's price scale by a stated ratio or an FX rate. Every mapping carries its anchor
// (time, prices) or its rate source/as-of and units, so a mapped line is never shown without how it was made.
// Pure; no IO; not a replay-engine source. Rules: docs/REFERENCE.md#overlay-scales.

export const SCALE_MODES = [['percent', '% change'], ['indexed', 'Indexed = 100'], ['price', 'Own price scales'], ['ratio', 'Mapped (ratio at anchor)'], ['fx', 'Mapped (FX rate)']];

/** First bucket where every series has a value (the common anchor), or −1. */
export function commonAnchor(series) {
  const n = Math.min(...series.map(s => s.length));
  for (let b = 0; b < n; b++) if (series.every(s => s[b] != null)) return b;
  return -1;
}

/**
 * Transform aligned price series (index 0 = base) for display.
 * opts: { mode, times (bucket start µs, for the anchor's time), insts [{symbol, currency, priceUnit}], fx: { rate, from,
 * to, source, asOf } (fx mode: 1 unit of `from` = rate units of `to`) }.
 * @returns {{ ok: boolean, reason?: string, mode: string, values: (number|null)[][], axes: { unit: string, series: number[] }[],
 *   anchor: { index: number, time: number|null, prices: (number|null)[] } | null, mappings: any[] }}
 */
export function overlay(series, opts = {}) {
  const mode = opts.mode || 'percent', insts = opts.insts || [], a = commonAnchor(series);
  const anchor = a < 0 ? null : { index: a, time: opts.times?.[a] ?? null, prices: series.map(s => s[a]) };
  const fail = reason => ({ ok: false, reason, mode, values: series.map(s => s.map(() => null)), axes: [], anchor, mappings: [] });
  if (!series.length) return fail('No instruments.');
  if (mode === 'price') {
    // Each series on its own scale, in its own units: no implied comparability.
    return { ok: true, mode, values: series.map(s => s.slice()), axes: series.map((_, i) => ({ unit: (insts[i]?.symbol || '#' + i) + ' price' + (insts[i]?.priceUnit ? ' (' + insts[i].priceUnit + ')' : ''), series: [i] })), anchor, mappings: [] };
  }
  if (!anchor) return fail('No common time where every instrument has a price: nothing to anchor to.');
  if (anchor.prices.some(p => !(p > 0)) && mode !== 'price') return fail('An anchor price is zero or negative: percent, index and ratio scales are undefined.');
  if (mode === 'percent') return { ok: true, mode, values: series.map((s, i) => s.map(v => v == null ? null : (v / anchor.prices[i] - 1) * 100)), axes: [{ unit: '% change from anchor', series: series.map((_, i) => i) }], anchor, mappings: [] };
  if (mode === 'indexed') return { ok: true, mode, values: series.map((s, i) => s.map(v => v == null ? null : v / anchor.prices[i] * 100)), axes: [{ unit: 'index (anchor = 100)', series: series.map((_, i) => i) }], anchor, mappings: [] };
  if (mode === 'ratio') {
    // Base price units; each other series multiplied by base_anchor / its_anchor (the ratio is shown with its time).
    const mappings = series.map((_, i) => ({ series: i, kind: i === 0 ? 'base' : 'ratio', factor: anchor.prices[0] / anchor.prices[i], anchorTime: anchor.time, units: (insts[0]?.symbol || 'base') + ' price units' }));
    return { ok: true, mode, values: series.map((s, i) => s.map(v => v == null ? null : v * mappings[i].factor)), axes: [{ unit: (insts[0]?.symbol || 'base') + ' price' + (insts[0]?.priceUnit ? ' (' + insts[0].priceUnit + ')' : ''), series: series.map((_, i) => i) }], anchor, mappings };
  }
  if (mode === 'fx') {
    const fx = opts.fx, base = insts[0]?.currency;
    const need = insts.slice(1).filter(x => x?.currency && x.currency !== base);
    if (!need.length) return fail('All instruments are in ' + (base || 'the same currency') + ': no FX mapping needed — use a ratio or percent scale.');
    if (!fx || !(fx.rate > 0) || !fx.source || !Number.isFinite(fx.asOf) || !fx.from || !fx.to) return fail('An FX mapping needs a positive rate with its currencies, source and as-of time.');
    if (fx.to !== base || need.some(x => x.currency !== fx.from)) return fail('The FX rate converts ' + fx.from + ' to ' + fx.to + '; the instruments need ' + [...new Set(need.map(x => x.currency))].join('/') + ' to ' + base + '.');
    const mappings = series.map((_, i) => ({ series: i, kind: i === 0 || insts[i]?.currency === base ? 'same currency' : 'fx', factor: i === 0 || insts[i]?.currency === base ? 1 : fx.rate, rate: fx.rate, pair: fx.from + '→' + fx.to, source: fx.source, asOf: fx.asOf, units: base + ' price' }));
    const stale = opts.times?.length && fx.asOf * 1000 < opts.times[0] ? ['The FX rate as-of time is before the window starts: it is a fixed rate, not a series.'] : [];
    return { ok: true, mode, values: series.map((s, i) => s.map(v => v == null ? null : v * mappings[i].factor)), axes: [{ unit: base + ' (FX ' + fx.from + '→' + fx.to + ' ' + fx.rate + ', ' + fx.source + ')', series: series.map((_, i) => i) }], anchor, mappings, warnings: stale };
  }
  return fail('Unknown scale mode ' + mode);
}

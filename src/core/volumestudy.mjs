// Volume — chart pane and DOM VP column (TradeDesk's own definition: docs/DEFINITIONS.md#volume-study). Pure.
//
// Per bar V = every counted print (cancelled left out; no-side included; auction prints already left out by the chart when
// it excludes them). Parts buy / sell / no side; a bar without sides (history) has unknown sides. Settings: colour
// ('delta' default, 'side', 'direction', 'plain'), no-side volume ('include' default, 'exclude' → buy + sell, unknown sides
// → null), average (simple, N bars, 0 = off). DOM: the same per price, colour 'plain' | 'side', units 'contracts' | 'percent'.

export const VOLUME_COLOURS = [['delta', 'By delta (buy − sell)'], ['side', 'Stacked buy / sell / no side'], ['direction', 'By bar direction (close vs open)'], ['plain', 'Plain']];
export const VOLUME_DEFAULTS = Object.freeze({ colour: 'delta', noSide: 'include', average: 0 });
export const DOM_VOLUME_DEFAULTS = Object.freeze({ colour: 'plain', noSide: 'include', unit: 'contracts' });

/** Saved pane settings read with defaults. */
export function readVolumeSettings(s) {
  const colour = VOLUME_COLOURS.some(c => c[0] === s?.colour) ? s.colour : 'delta';
  const average = Number.isFinite(Number(s?.average)) ? Math.max(0, Math.min(500, Math.floor(Number(s.average)))) : 0;
  return { colour, noSide: s?.noSide === 'exclude' ? 'exclude' : 'include', average };
}
/** Saved DOM column settings read with defaults. */
export function readDomVolumeSettings(s) {
  return { colour: s?.colour === 'side' ? 'side' : 'plain', noSide: s?.noSide === 'exclude' ? 'exclude' : 'include', unit: s?.unit === 'percent' ? 'percent' : 'contracts' };
}

/** A bar's parts: { volume, buy, sell, none } or, without sides, { volume, buy: null, sell: null, none: null, unknown: true }. */
export function volumeParts(b) {
  const volume = b.volume || 0;
  if (b.noAggressor || typeof b.buy !== 'number' || typeof b.sell !== 'number') return { volume, buy: null, sell: null, none: null, unknown: true };
  return { volume, buy: b.buy, sell: b.sell, none: Math.max(0, volume - b.buy - b.sell), unknown: false };
}

/**
 * Volume pane values of the bars: value (null = unknown), parts, colour key per bar ('up' | 'down' | 'neutral' | 'stack')
 * and the average. Units: the instrument's (contracts / shares).
 */
export function volumeSeries(bars, settings) {
  const s = readVolumeSettings(settings), n = bars.length;
  const value = new Array(n).fill(null), parts = new Array(n), colour = new Array(n), avg = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    const b = bars[i], p = volumeParts(b); parts[i] = p;
    value[i] = s.noSide === 'exclude' ? (p.unknown ? null : p.buy + p.sell) : p.volume;
    colour[i] = s.colour === 'side' ? 'stack' : s.colour === 'plain' ? 'neutral'
      : s.colour === 'direction' ? (b.close >= b.open ? 'up' : 'down')
      : p.unknown ? 'neutral' : p.buy - p.sell >= 0 ? 'up' : 'down';
  }
  if (s.average > 0) for (let i = s.average - 1; i < n; i++) {
    let sum = 0, ok = true; for (let k = i - s.average + 1; k <= i; k++) { if (value[k] == null) { ok = false; break; } sum += value[k]; }
    if (ok) avg[i] = sum / s.average;
  }
  return { value, parts, colour, avg, settings: s };
}

/**
 * DOM VP column: per price row [sell, buy, none] → the shown value, and (units 'percent') its share of the column total
 * with the same rule. Returns a function of a row plus the total used.
 */
export function domVolumeColumn(rows, settings) {
  const s = readDomVolumeSettings(settings), of = r => r ? (s.noSide === 'exclude' ? r[0] + r[1] : r[0] + r[1] + r[2]) : 0;
  let total = 0; for (const r of rows.values()) total += of(r);
  return {
    settings: s, total,
    value: r => of(r),
    text: (r, fmt) => { const v = of(r); if (!v) return ''; return s.unit === 'percent' ? (total ? (v / total * 100).toFixed(1) + '%' : '') : fmt(Math.round(v)); },
    /** Bar segments (fractions of `max`) for colour 'side': sell, buy, no side (no side only when included). */
    segments: (r, max) => !r ? [] : s.colour !== 'side' ? [{ kind: 'volume', w: of(r) / max }] : [{ kind: 'sell', w: r[0] / max }, { kind: 'buy', w: r[1] / max }, ...(s.noSide === 'exclude' ? [] : [{ kind: 'none', w: r[2] / max }])],
  };
}

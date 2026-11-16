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

/**
 * A bar's parts: { volume, buy, sell, none } or, without sides, { volume, buy: null, sell: null, none: null, unknown: true }.
 * A bar whose volume itself is not known (`volumeUnknown`, minuteVolumeBars) adds `missing: true`: it has no value at all.
 */
export function volumeParts(b) {
  if (b.volumeUnknown) return { volume: 0, buy: null, sell: null, none: null, unknown: true, missing: true };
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
    value[i] = p.missing ? null : s.noSide === 'exclude' ? (p.unknown ? null : p.buy + p.sell) : p.volume;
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
 * The Volume pane's bars on a market whose source sends no individual trades but does send one-minute bar volumes (Schwab
 * stocks, ETFs and futures: the tape holds last-price prints of size 0, so a bar built from it has volume 0 whatever traded).
 * `minutes`: minute start µs → volume (the store's minuteVolume). History bars (built from the source's own history rows)
 * are returned as they are. Every other bar becomes a copy holding only what the pane reads:
 *   - `seconds` a whole number of minutes: volume = the sum of the minutes inside [bar.start, bar.start + seconds) the source
 *     has sent. A bar joined from history rows and the tape (`mixed`) keeps its history part and adds only the minutes that
 *     end after `cutUs` (the first loaded print; the history rows cover the minutes that end at or before it).
 *   - no minute sent yet for the bar (the minute still forming), or `seconds` null (a bar size that minutes cannot build:
 *     seconds, tick, range, Renko, day / week / month): the volume is not known — `volumeUnknown`, drawn as nothing, never 0.
 * Buy and sell are unknown in every case (`noAggressor`): one neutral colour, no split.
 * @param {any[]} bars @param {Map<number, number>} minutes @param {{ seconds: number | null, cutUs?: number }} o
 */
export function minuteVolumeBars(bars, minutes, { seconds, cutUs = Infinity }) {
  const whole = seconds != null && seconds >= 60 && seconds % 60 === 0, period = whole ? seconds * 1e6 : 0;
  return bars.map(b => {
    if (b.history) return b;
    const held = b.mixed ? b.volume || 0 : 0; // the history part of a joined bar (its tape part has no sizes)
    let sum = 0, any = false;
    if (whole) for (let m = b.start; m < b.start + period; m += 60e6) {
      if (b.mixed && m + 60e6 <= cutUs) continue;
      const v = minutes.get(m); if (v != null) { sum += v; any = true; }
    }
    if (!any && !b.mixed) return { start: b.start, open: b.open, close: b.close, volume: 0, noAggressor: true, volumeUnknown: true };
    return { start: b.start, open: b.open, close: b.close, volume: held + sum, noAggressor: true };
  });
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

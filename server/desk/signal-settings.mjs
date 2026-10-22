// User-settable order-flow detection parameters (hub2 item 4: E17 absorption, E18 sweep / stop run, E14 synthetic icebergs).
// The defaults are SIGNAL_DEFAULTS (server/desk/signals.mjs), unchanged; a setting applies to live markets from the moment it is
// saved (signals already published are not recomputed) and to replays opened afterwards (each replay keeps the settings it was
// opened with; they are part of its keyframe context, so keyframes built with other settings are never reused).

import { SIGNAL_DEFAULTS } from './signals.mjs';

/** Each settable field: [kind, min, max, label] — sizes in contracts, times in the unit named. */
export const SIGNAL_FIELDS = {
  sweepLevels: ['int', 2, 20, 'Sweep: price levels one aggressive order trades through'],
  stopRunTicks: ['int', 1, 50, 'Stop run: ticks beyond the session high / low before the sweep'],
  absorptionWindowUs: ['us', 1e6, 120e6, 'Absorption: window (seconds)'],
  absorption: ['auto-int', 1, 1e6, 'Absorption: threshold (contracts, or auto)'],
  absorptionFactor: ['num', 0.5, 50, 'Absorption auto: × 99th percentile aggressive order size'],
  absorptionFloor: ['int', 1, 1e6, 'Absorption auto: at least (contracts)'],
  icebergMinFilled: ['int', 1, 1e5, 'Iceberg: minimum filled (contracts)'],
  synthetic: ['bool', 0, 1, 'Iceberg: detect synthetic (new-id) replenishment (hypothesis)'],
  synthWindowUs: ['us', 50e3, 5e6, 'Synthetic iceberg: new order within (seconds) of the fill-out'],
  synthMinRatio: ['num', 0.1, 1, 'Synthetic iceberg: new size at least × previous displayed'],
  synthMaxRatio: ['num', 1, 10, 'Synthetic iceberg: new size at most × previous displayed'],
  synthMinReloads: ['int', 1, 20, 'Synthetic iceberg: replacements before the signal'],
};

/**
 * The stored settings from a patch: only known fields, each checked (a wrong value throws with its label). Fields equal
 * to the default are dropped, so the stored object lists only what the user changed. `current` is the stored object.
 */
export function normaliseSignalSettings(patch, current = {}) {
  const out = { ...current };
  for (const [k, v] of Object.entries(patch || {})) {
    const f = SIGNAL_FIELDS[k]; if (!f) throw Error('Unknown signal setting ' + k);
    const [kind, min, max, label] = f;
    let x;
    if (v === null || v === undefined || v === '') { delete out[k]; continue; }
    if (kind === 'bool') { if (typeof v !== 'boolean') throw Error(label + ': true or false'); x = v; }
    else if (kind === 'auto-int' && v === 'auto') x = 'auto';
    else {
      x = Number(v);
      if (!Number.isFinite(x) || x < min || x > max) throw Error(label + ': ' + (kind === 'us' ? min / 1e6 + '–' + max / 1e6 + ' s' : min + '–' + max) + (kind === 'auto-int' ? ' or auto' : ''));
      if ((kind === 'int' || kind === 'auto-int') && !Number.isInteger(x)) throw Error(label + ': a whole number');
    }
    if (kind !== 'auto-int' && x === SIGNAL_DEFAULTS[k] || kind === 'auto-int' && x === SIGNAL_DEFAULTS[k]) delete out[k]; else out[k] = x;
  }
  if ((out.synthMinRatio ?? SIGNAL_DEFAULTS.synthMinRatio) > (out.synthMaxRatio ?? SIGNAL_DEFAULTS.synthMaxRatio)) throw Error('Synthetic iceberg: the minimum size ratio must not exceed the maximum');
  return out;
}

/** The detector options for stored settings (defaults filled in). */
export const signalOptions = stored => ({ ...SIGNAL_DEFAULTS, ...(stored || {}) });

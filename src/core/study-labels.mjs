// Settings names with units for the study registries' chart forms (F08.03 per-study settings / units; DEFINITIONS
// #study-units) and each output's unit in words. Labels only: setting keys, defaults and calculations are unchanged, so saved
// studies and Pattern Builder rules read exactly as before. Units of outputs come from studylib's outputUnit.

import { studyDef, outputUnit } from './studylib.mjs';

/** Unit words shown in the Studies dialog. */
export const UNIT_WORDS = { level: 'price', distance: 'price difference', volume: 'contracts', count: 'count', none: 'unit-free', mixed: 'mixed units', number: 'number' };

const ONOFF = ' (1 = on, 0 = off)';
/** Conventional settings by key (most keys mean the same in every study that has them). */
const BY_KEY = {
  auctions: 'Auction prints (opening/closing auction trades, where the feed marks them)',
  length: 'Length (bars)', type: 'Average type', offset: 'Offset (bars forward)', vfactor: 'Volume factor (0–1)', sample: 'Sample standard deviation ÷ (n − 1)' + ONOFF,
  mult: 'Multiplier (× standard deviation)', maType: 'Average type', smoothing: 'Smoothing', fast: 'Fast length (bars)', slow: 'Slow length (bars)', signal: 'Signal length (bars)',
  oscType: 'Oscillator averages', signalType: 'Signal average', roc1: 'ROC 1 length (bars)', roc2: 'ROC 2 length (bars)', roc3: 'ROC 3 length (bars)', roc4: 'ROC 4 length (bars)',
  sma1: 'ROC 1 smoothing (bars)', sma2: 'ROC 2 smoothing (bars)', sma3: 'ROC 3 smoothing (bars)', sma4: 'ROC 4 smoothing (bars)', width: 'Channel width', alpha: 'Alpha (smoothing factor 0–1)',
  lengthA: 'Cycle A length (bars)', lengthB: 'Cycle B length (bars)', atrLength: 'ATR length (bars)', bands: 'Band width from', smoothK: '%K smoothing (bars)', smoothD: '%D smoothing (bars)',
  smoothType: 'Smoothing average', conversion: 'Conversion line length (bars)', base: 'Base line length (bars)', spanB: 'Leading span B length (bars)', displacement: 'Displacement (bars)',
  start: 'Acceleration start', step: 'Acceleration step', max: 'Acceleration maximum', atrSmoothing: 'ATR smoothing', reversal: 'Reversal (ticks)', mode: 'Reversal measured in',
  percent: 'Reversal (% of the swing price)', atrMult: 'Reversal (× ATR)', method: 'Pivot method', period: 'Period', levels: 'Levels each side', time: 'Base time (HH:MM exchange time)',
  grow: 'Grow levels from the newest' + ONOFF, left: 'Bars to the left', right: 'Bars to the right', basis: 'Session basis', minTicks: 'Minimum size (ticks)', maxAge: 'Maximum age (bars)',
  osc: 'Oscillator', maxBars: 'Maximum bars between swings', hidden: 'Hidden divergences too' + ONOFF, window: 'Window (seconds)', value: 'Rolling length', anchor: 'Anchor (exchange time)',
  envelope: 'Envelopes', band: 'Envelope',
};
/** Per study where a key means something else there. */
const BY_STUDY = {
  'regchannel.mult': 'Width (× deviation)', 'keltner.mult': 'Band width (× ATR or range)', 'supertrend.mult': 'Band width (× ATR)', 'stdiff.mult': 'Band width (× ATR)',
  'adx.smoothing': 'ADX smoothing (bars)', 'pml.base': 'Base price', 'pml.step': 'Step (% or ticks, by mode)', 'pml.mode': 'Step measured in', 'pml.levels': 'Levels each side',
  'volswing.mode': 'Reversal measured in', 'volswing.percent': 'Reversal (% of the swing price)', 'adr.length': 'Length (periods)', 'adr.period': 'Range period',
  'divergence.length': 'Oscillator length (bars)', 'vwapx.mode': 'Period',
};
/** The register studies' settings (registerstudies.mjs). */
const REGISTER = {
  tdimportant: { prior: 'Prior session high / low / close' + ONOFF, profile: 'Prior session POC / VAH / VAL' + ONOFF, open: 'Session open' + ONOFF, current: 'Session high / low so far' + ONOFF,
    overnight: 'Overnight high / low (before the RTH open)' + ONOFF, touched: 'End a prior / overnight level after the bar that touched it' + ONOFF, vaPercent: 'Value area (% of volume)', custom: 'Typed levels ("price [label]; …", price units)' },
  tdabsolute: { step: 'Grid step (price units; 0 = auto, 100 ticks)', major: 'Major level every N steps', count: 'Grid levels drawn each side', extremes: 'Loaded high / low' + ONOFF, custom: 'Typed levels ("price [label]; …", price units)' },
  tddeltapct: { threshold: 'Highlight at |delta %| ≥ (%)', minVolume: 'Minimum bar volume (contracts)', side: 'Side', labels: 'Write the value at the mark' + ONOFF },
  tdratio: { minVolume: 'Minimum denominator row volume (contracts)', thin: 'Thin extreme at ratio ≤ (0 = off)', heavy: 'Heavy extreme at ratio ≥ (0 = off)' },
  tdbarpoc: { basis: 'POC by', tie: 'Tie rule', marks: 'Mark each bar POC' + ONOFF, naked: 'Extend naked bar POCs until traded' + ONOFF, keep: 'Naked POCs kept (newest)' },
  tdcvd: { mode: 'Values', reset: 'Reset (cumulative)', style: 'Drawn as' },
  tdimbtrack: { ratio: 'Imbalance ratio (×)', minVolume: 'Minimum volume (contracts)', stack: 'Stacked rows', compare: 'Comparison', zero: 'Opposite side zero', side: 'Side',
    endAtReset: 'End at the next session' + ONOFF, expire: 'Expire after (bars; 0 = never)', keep: 'Zones drawn (newest)', showFilled: 'Show revisited zones faded' + ONOFF },
  tdunfinished: { minVolume: 'Each side at the extreme ≥ (contracts)', side: 'Side', endAtReset: 'End at the next session' + ONOFF, expire: 'Expire after (bars; 0 = never)', keep: 'Levels drawn (newest)', showFilled: 'Show repaired levels faded' + ONOFF },
  tdmstats: { stat: 'Statistic', reset: 'Reset', bars: 'Bars (reset "bars": the last N)', quality: 'Also data-quality outputs' + ONOFF },
  tdcandlestats: { s1: 'First statistic', s2: 'Second statistic', s3: 'Third statistic', position: 'Written', minVolume: 'Only bars with volume ≥ (contracts)', every: 'Every Nth bar' },
  tdoverlay: { minutes: 'Higher period (minutes from the session open)' },
  tdnotes: { notes: 'Notes ("YYYY-MM-DD HH:MM | price | text; …", exchange time)', scope: 'Show' },
  tdtext: { text: 'Text', price: 'Price (price units; 0 = the newest close)', at: 'At', line: 'Line to the right edge' + ONOFF },
  tdprofvals: { basis: 'Profile', tie: 'POC tie rule', vaPercent: 'Value area (% of volume)', smooth: 'Node smoothing (± rows)', minPct: 'HVN at least (% of the POC)',
    poc: 'POC' + ONOFF, vah: 'VAH' + ONOFF, val: 'VAL' + ONOFF, hvn: 'HVN' + ONOFF, lvn: 'LVN' + ONOFF, high: 'Profile high' + ONOFF, low: 'Profile low' + ONOFF, mid: 'Profile midpoint' + ONOFF },
};
/** The form label of one setting (null: keep the label the form already has). */
export function paramLabel(id, key) { return REGISTER[id]?.[key] ?? BY_STUDY[id + '.' + key] ?? BY_KEY[key] ?? null; }
/** Each output's unit in words for the chosen input unit: "RSI — unit-free; …" (DEFINITIONS #study-units). */
export function studyUnitsLine(id, inputUnit = 'level') {
  const d = studyDef(id); if (!d) return '';
  return d.outputs.map(([k, label]) => label.split(' (')[0] + ' — ' + (UNIT_WORDS[outputUnit(id, k, inputUnit)] || outputUnit(id, k, inputUnit))).join('; ');
}

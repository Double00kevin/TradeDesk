// Drawing styles, the desk's drawing clipboard and annotation import for the chart panel (docs/CHART.md#drawings, F07.02,
// F07.03). Pure functions over the versioned libraries (../library.ts) and ../chart/drawings.ts, so they are tested
// without a browser.
import { loadLibrary, putItem, saveLibrary } from '../library';
import { exportAnnotations, parseAnnotations, placeDrawings, instKey, type Inst } from '../chart/drawings';
import type { Drawing, DrawingType } from '../chart/types';
import type { DrawingStyle } from '../chart/chart';

export type StyleBody = { color: string; width: number; dash: number; fill?: number; textSize?: number; extend?: boolean };
const STYLE_FIELDS = ['color', 'width', 'dash', 'fill', 'textSize', 'extend'] as const;

/** A style's values from a drawing (or form values): only the style fields, validated. */
export function styleOf(x: any): StyleBody {
  const n = (v: any, lo: number, hi: number, d: number) => Number.isFinite(Number(v)) ? Math.max(lo, Math.min(hi, Number(v))) : d;
  const out: StyleBody = { color: typeof x?.color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(x.color) ? x.color : '#3ec3ff', width: n(x?.width, 0.5, 6, 1.5), dash: n(x?.dash, 0, 8, 0) };
  if (x?.fill != null && x.fill !== '') out.fill = n(x.fill, 0, 1, 0.08);
  if (x?.textSize != null && x.textSize !== '') out.textSize = n(x.textSize, 8, 48, 12);
  if (x?.extend === true) out.extend = true;
  return out;
}
/** Named styles (not the per-type defaults). */
export function styleNames(): string[] { return Object.keys(loadLibrary('drawingStyles').lib.items).filter(k => !k.startsWith('default:')).sort(); }
export function saveStyle(name: string, values: any) { putItem('drawingStyles', name, styleOf(values)); }
/** Make a named style the default for new drawings of a type (null: back to the theme's). */
export function setDefaultStyle(type: DrawingType, name: string | null) {
  const { lib } = loadLibrary('drawingStyles');
  if (name) lib.items['default:' + type] = { body: { style: name }, saved: new Date().toISOString() }; else delete lib.items['default:' + type];
  saveLibrary('drawingStyles', lib);
}
/** The default style for new drawings of a type, with its name (Chart host drawingStyle). */
export function defaultStyleFor(type: DrawingType): DrawingStyle | null {
  const items = loadLibrary('drawingStyles').lib.items, name = items['default:' + type]?.body?.style, st = name ? items[name]?.body : null;
  return st ? { name, ...st } : null;
}
/** A drawing with a named style's values copied onto it (later changes to the style do not change it). */
export function withStyle(d: Drawing, name: string): Drawing {
  const st = loadLibrary('drawingStyles').lib.items[name]?.body; if (!st) return d;
  const out: any = { ...d, style: name }; for (const k of STYLE_FIELDS) { if (st[k] !== undefined) out[k] = st[k]; else if (k !== 'color' && k !== 'width' && k !== 'dash') delete out[k]; }
  return out;
}

// ---- clipboard (shared by every desk window through browser storage) ----------------------------------------------------
const CLIP_KEY = 'tradedesk.desk.drawingClipboard';
export function copyDrawings(drawings: Drawing[], inst: Inst) { try { localStorage.setItem(CLIP_KEY, exportAnnotations(drawings, inst)); return true; } catch { return false; } }
export function clipboardText(): string | null { try { return localStorage.getItem(CLIP_KEY); } catch { return null; } }

export type Incoming = { drawings: Drawing[]; problems: string[]; from: Inst | null; transformed: boolean; needsKeepPrices: boolean };
/**
 * Drawings from an annotation text (clipboard or file) placed on `to` (docs/CHART.md#drawings): file problems are reported,
 * another instrument needs keepPrices (needsKeepPrices says so), off-grid prices are refused.
 */
export function incoming(text: string | null, to: Inst, keepPrices: boolean, newId: () => string): Incoming {
  if (!text) return { drawings: [], problems: ['nothing to paste'], from: null, transformed: false, needsKeepPrices: false };
  const p = parseAnnotations(text);
  if ('error' in p) return { drawings: [], problems: [p.error], from: null, transformed: false, needsKeepPrices: false };
  const other = instKey(p.instrument) !== instKey(to);
  if (other && !keepPrices) return { drawings: [], problems: [...p.problems], from: p.instrument, transformed: false, needsKeepPrices: true };
  const placed = placeDrawings(p.drawings, p.instrument, to, keepPrices, newId);
  return { drawings: placed.drawings, problems: [...p.problems, ...placed.problems], from: p.instrument, transformed: placed.transformed, needsKeepPrices: false };
}

// Themes: every color used by DOM panels (CSS variables) and canvas renderers. Users can
// create fully custom themes in the theme editor; the active theme applies to every
// window (including pop-outs) because pop-outs re-read it on load and on 'storage'.

export type Theme = Record<string, string> & { name: string };

export const THEME_KEYS: { key: string; label: string; group: string }[] = [
  { key: 'appBg', label: 'Application background', group: 'Application' },
  { key: 'panelBg', label: 'Panel background', group: 'Application' },
  { key: 'panelBorder', label: 'Panel border', group: 'Application' },
  { key: 'headerBg', label: 'Header / toolbar', group: 'Application' },
  { key: 'text', label: 'Text', group: 'Application' },
  { key: 'textDim', label: 'Secondary text', group: 'Application' },
  { key: 'accent', label: 'Accent (active controls)', group: 'Application' },
  { key: 'accentText', label: 'Text on accent', group: 'Application' },
  { key: 'warn', label: 'Warning', group: 'Application' },
  { key: 'danger', label: 'Error', group: 'Application' },
  { key: 'chartBg', label: 'Chart background', group: 'Chart' },
  { key: 'grid', label: 'Grid', group: 'Chart' },
  { key: 'axisText', label: 'Axis text', group: 'Chart' },
  { key: 'crosshair', label: 'Crosshair', group: 'Chart' },
  { key: 'candleUp', label: 'Candle up', group: 'Chart' },
  { key: 'candleDown', label: 'Candle down', group: 'Chart' },
  { key: 'wickUp', label: 'Wick up', group: 'Chart' },
  { key: 'wickDown', label: 'Wick down', group: 'Chart' },
  { key: 'volume', label: 'Volume', group: 'Chart' },
  { key: 'lastPrice', label: 'Last price line', group: 'Chart' },
  { key: 'unknown', label: 'Unknown / no aggressor side', group: 'Chart' },
  { key: 'askRange1', label: 'Chart Ask Range 1 (weak)', group: 'Order flow' },
  { key: 'askRange2', label: 'Chart Ask Range 2', group: 'Order flow' },
  { key: 'askRange3', label: 'Chart Ask Range 3', group: 'Order flow' },
  { key: 'askRange4', label: 'Chart Ask Range 4', group: 'Order flow' },
  { key: 'askStrong', label: 'Chart Ask Range Strong', group: 'Order flow' },
  { key: 'bidRange1', label: 'Chart Bid Range 1 (weak)', group: 'Order flow' },
  { key: 'bidRange2', label: 'Chart Bid Range 2', group: 'Order flow' },
  { key: 'bidRange3', label: 'Chart Bid Range 3', group: 'Order flow' },
  { key: 'bidRange4', label: 'Chart Bid Range 4', group: 'Order flow' },
  { key: 'bidStrong', label: 'Chart Bid Range Strong', group: 'Order flow' },
  { key: 'imbalanceAsk', label: 'Imbalance (buyers)', group: 'Order flow' },
  { key: 'imbalanceBid', label: 'Imbalance (sellers)', group: 'Order flow' },
  { key: 'poc', label: 'Point of control', group: 'Order flow' },
  { key: 'profileVolume', label: 'Volume profile', group: 'Profiles' },
  { key: 'profileValueArea', label: 'Value area', group: 'Profiles' },
  { key: 'profileBuy', label: 'Profile buy volume', group: 'Profiles' },
  { key: 'profileSell', label: 'Profile sell volume', group: 'Profiles' },
  { key: 'domBid', label: 'DOM bid size', group: 'DOM' },
  { key: 'domAsk', label: 'DOM ask size', group: 'DOM' },
  { key: 'domBidBg', label: 'DOM bid column', group: 'DOM' },
  { key: 'domAskBg', label: 'DOM ask column', group: 'DOM' },
  { key: 'domPriceBg', label: 'DOM price column', group: 'DOM' },
  { key: 'domLast', label: 'DOM last traded price', group: 'DOM' },
  { key: 'bubbleBuy', label: 'Big trade buy', group: 'Trades' },
  { key: 'signalIceberg', label: 'Iceberg marker', group: 'Signals' },
  { key: 'signalSweep', label: 'Sweep / stop-run marker', group: 'Signals' },
  { key: 'signalAbsorption', label: 'Absorption marker', group: 'Signals' },
  { key: 'alertLine', label: 'Price alert line', group: 'Signals' },
  { key: 'bubbleSell', label: 'Big trade sell', group: 'Trades' },
  { key: 'bubbleUnknown', label: 'Big trade, no aggressor reported', group: 'Trades' },
  { key: 'heat1', label: 'Heatmap low', group: 'Heatmap' },
  { key: 'heat2', label: 'Heatmap 2', group: 'Heatmap' },
  { key: 'heat3', label: 'Heatmap 3', group: 'Heatmap' },
  { key: 'heat4', label: 'Heatmap 4', group: 'Heatmap' },
  { key: 'heat5', label: 'Heatmap 5', group: 'Heatmap' },
  { key: 'heat6', label: 'Heatmap high', group: 'Heatmap' },
  { key: 'vwap', label: 'VWAP', group: 'Studies' },
  { key: 'studyA', label: 'Study line A', group: 'Studies' },
  { key: 'studyB', label: 'Study line B', group: 'Studies' },
  { key: 'studyC', label: 'Study line C', group: 'Studies' },
  { key: 'drawing', label: 'Default drawing', group: 'Studies' },
];

/** Default dark theme modeled on the reference platform's look (black canvas, green/purple order flow). */
export const DEEP_DARK: Theme = {
  name: 'Deep Dark',
  appBg: '#050505', panelBg: '#0c0c0c', panelBorder: '#262626', headerBg: '#141414', text: '#d9d9d9', textDim: '#8a8a8a',
  accent: '#2ecc40', accentText: '#04140a', warn: '#e0a020', danger: '#ff4d4d',
  chartBg: '#0d0d0d', grid: '#1b1b1b', axisText: '#a0a0a0', crosshair: '#7a7a7a',
  candleUp: '#13d813', candleDown: '#8c38e0', wickUp: '#13d813', wickDown: '#8c38e0', volume: '#3a3a3a', lastPrice: '#e8e8e8', unknown: '#9e9e9e',
  askRange1: '#0d3b12', askRange2: '#11591a', askRange3: '#178a24', askRange4: '#1db82e', askStrong: '#22f03a',
  bidRange1: '#2a1340', bidRange2: '#3e1b63', bidRange3: '#5b2793', bidRange4: '#7a33c4', bidStrong: '#a24dff',
  imbalanceAsk: '#3dff52', imbalanceBid: '#c07bff', poc: '#ffd200',
  profileVolume: '#d8661c', profileValueArea: '#9a4a17', profileBuy: '#18b830', profileSell: '#7a33c4',
  domBid: '#5aa9ff', domAsk: '#ff6464', domBidBg: '#0e2238', domAskBg: '#381212', domPriceBg: '#161616', domLast: '#ffd200',
  bubbleBuy: '#19e63a', bubbleSell: '#9d4dff', bubbleUnknown: '#9e9e9e',
  signalIceberg: '#22d3ee', signalSweep: '#ff9f1a', signalAbsorption: '#f5f5f5', alertLine: '#ff4fa3',
  heat1: '#1a0f33', heat2: '#273c9e', heat3: '#16a3b8', heat4: '#3ad44a', heat5: '#f0d22a', heat6: '#ff3b1f',
  vwap: '#f2d01b', studyA: '#29b6f6', studyB: '#ff8a3d', studyC: '#e0e0e0', drawing: '#3ec3ff',
};

export const DEEP_LIGHT: Theme = {
  ...DEEP_DARK, name: 'Deep Light',
  appBg: '#e9e9e9', panelBg: '#f7f7f7', panelBorder: '#c8c8c8', headerBg: '#e1e1e1', text: '#1d1d1d', textDim: '#5c5c5c',
  chartBg: '#ffffff', grid: '#ececec', axisText: '#404040', crosshair: '#8a8a8a', lastPrice: '#202020', volume: '#c9c9c9',
  candleUp: '#0fa30f', candleDown: '#7a2fc8', wickUp: '#0fa30f', wickDown: '#7a2fc8',
  askRange1: '#d7f5da', askRange2: '#aeeab5', askRange3: '#79d986', askRange4: '#3fc252', askStrong: '#0f9e23',
  bidRange1: '#ecdcfb', bidRange2: '#d6b8f7', bidRange3: '#b88af0', bidRange4: '#9a5ce4', bidStrong: '#7a2fc8',
  domPriceBg: '#efefef', domBidBg: '#dbe9fb', domAskBg: '#fbdada', heat1: '#f1ecff',
  signalIceberg: '#0891b2', signalAbsorption: '#262626', bubbleUnknown: '#6b6b6b', unknown: '#6b6b6b',
};

/** High contrast: black canvas, white text, saturated up / down and a neutral grey for unknown (docs/CHART.md#workspace-objects). */
export const HIGH_CONTRAST: Theme = {
  ...DEEP_DARK, name: 'High Contrast',
  appBg: '#000000', panelBg: '#000000', panelBorder: '#ffffff', headerBg: '#000000', text: '#ffffff', textDim: '#d0d0d0', accent: '#ffff00', accentText: '#000000',
  chartBg: '#000000', grid: '#303030', axisText: '#ffffff', crosshair: '#ffffff', lastPrice: '#ffffff',
  candleUp: '#00ff00', candleDown: '#ff40ff', wickUp: '#00ff00', wickDown: '#ff40ff', unknown: '#a0a0a0',
  imbalanceAsk: '#00ff00', imbalanceBid: '#ff40ff', domBid: '#40a0ff', domAsk: '#ff5050', bubbleUnknown: '#a0a0a0',
};

export const BUILTIN_THEMES = [DEEP_DARK, DEEP_LIGHT, HIGH_CONTRAST];

/** WCAG contrast ratio of two #rrggbb colours (1 … 21). */
export function contrastRatio(a: string, b: string) {
  const lum = (hex: string) => { const [r, g, bl] = rgb(hex).map(v => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05);
}
/** RGB distance of two colours (0 … 441). */
export function colorDistance(a: string, b: string) { const p = rgb(a), q = rgb(b); return Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]); }
/**
 * Theme check (docs/CHART.md#workspace-objects F19.05): text below 4.5 : 1 contrast on its background, and up / down /
 * unknown colours closer than 60 in RGB distance (the semantic difference must stay visible).
 */
export function themeAudit(t: Theme): string[] {
  const out: string[] = [], full = { ...DEEP_DARK, ...t };
  for (const [fg, bg] of [['text', 'panelBg'], ['text', 'chartBg'], ['axisText', 'chartBg'], ['textDim', 'panelBg'], ['accentText', 'accent']] as [string, string][]) {
    const r = contrastRatio(full[fg], full[bg]); if (r < 4.5) out.push(fg + ' on ' + bg + ': contrast ' + r.toFixed(2) + ' : 1 (below 4.5 : 1)');
  }
  for (const [a, b] of [['candleUp', 'candleDown'], ['candleUp', 'unknown'], ['candleDown', 'unknown'], ['imbalanceAsk', 'imbalanceBid'], ['imbalanceAsk', 'unknown'], ['imbalanceBid', 'unknown'], ['domBid', 'domAsk']] as [string, string][]) {
    const d = colorDistance(full[a], full[b]); if (d < 60) out.push(a + ' and ' + b + ' are too close (RGB distance ' + d.toFixed(0) + ', below 60)');
  }
  return out;
}
const THEME_KEY = 'tradedesk.desk.themes.v1', ACTIVE_KEY = 'tradedesk.desk.theme.active.v1';

export function loadThemes(): Theme[] {
  try { const saved = JSON.parse(localStorage.getItem(THEME_KEY) || '[]'); if (Array.isArray(saved)) return [...BUILTIN_THEMES, ...saved.filter(t => t && typeof t.name === 'string' && !BUILTIN_THEMES.some(b => b.name === t.name))]; } catch { /* default */ }
  return [...BUILTIN_THEMES];
}
export function saveCustomThemes(themes: Theme[]) {
  try { localStorage.setItem(THEME_KEY, JSON.stringify(themes.filter(t => !BUILTIN_THEMES.some(b => b.name === t.name)))); } catch { /* storage unavailable */ }
}
export function activeTheme(): Theme {
  let name = DEEP_DARK.name; try { name = localStorage.getItem(ACTIVE_KEY) || name; } catch { /* default */ }
  return { ...DEEP_DARK, ...(loadThemes().find(t => t.name === name) || DEEP_DARK) };
}
export function setActiveTheme(name: string) { try { localStorage.setItem(ACTIVE_KEY, name); } catch { /* ignore */ } applyTheme(activeTheme()); }

let current: Theme = DEEP_DARK;
const listeners = new Set<(t: Theme) => void>();
export const theme = () => current;
export function onTheme(fn: (t: Theme) => void) { listeners.add(fn); return () => listeners.delete(fn); }
/** Apply to a document (main window or pop-out). */
export function applyTheme(t: Theme, doc: Document = document) {
  current = t;
  const root = doc.documentElement.style;
  for (const { key } of THEME_KEYS) root.setProperty('--' + key, t[key]);
  doc.documentElement.dataset.theme = t.name;
  for (const fn of listeners) fn(t);
}

/** Parse #rrggbb → [r,g,b]. */
export function rgb(hex: string): [number, number, number] {
  const h = hex.replace('#', '');
  const v = parseInt(h.length === 3 ? h.split('').map(c => c + c).join('') : h.slice(0, 6), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}
/**
 * Aggressor-side colour (F19.05): buy → `buy`, sell → `sell` keys, no side reported → the semantic `unknown` key. The DOM and
 * the tape use it so "unknown" looks the same everywhere (docs/DOM.md conventions).
 */
export function sideColor(t: Theme, side: number, buy = 'imbalanceAsk', sell = 'imbalanceBid') { return side > 0 ? t[buy] : side < 0 ? t[sell] : t.unknown; }
export function rgba(hex: string, alpha: number) { const [r, g, b] = rgb(hex); return `rgba(${r},${g},${b},${alpha})`; }
/** Pick a color from a 5-step range by intensity 0..1 (the order-flow "Range 1..Strong" scale). */
export function rangeColor(t: Theme, side: 'ask' | 'bid', intensity: number) {
  const keys = side === 'ask' ? ['askRange1', 'askRange2', 'askRange3', 'askRange4', 'askStrong'] : ['bidRange1', 'bidRange2', 'bidRange3', 'bidRange4', 'bidStrong'];
  return t[keys[Math.max(0, Math.min(4, Math.floor(intensity * 5)))]];
}
/** Heatmap gradient as a 256-entry RGBA lookup table. */
export function heatLut(t: Theme): Uint8ClampedArray {
  const stops = ['heat1', 'heat2', 'heat3', 'heat4', 'heat5', 'heat6'].map(k => rgb(t[k]));
  const lut = new Uint8ClampedArray(256 * 4);
  for (let i = 0; i < 256; i++) {
    const x = i / 255 * (stops.length - 1), k = Math.min(stops.length - 2, Math.floor(x)), f = x - k;
    const a = stops[k], b = stops[k + 1];
    lut[i * 4] = a[0] + (b[0] - a[0]) * f; lut[i * 4 + 1] = a[1] + (b[1] - a[1]) * f; lut[i * 4 + 2] = a[2] + (b[2] - a[2]) * f;
    lut[i * 4 + 3] = i === 0 ? 0 : Math.min(255, 70 + i * 1.2);
  }
  return lut;
}

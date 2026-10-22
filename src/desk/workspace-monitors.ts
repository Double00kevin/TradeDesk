// Monitor and DPI recovery for pop-out windows, and compact sizing (F19.08 code; docs/WORKSPACE.md#monitors and #compact;
// batch feat/residuals-platform2). clampToScreens is pure (hand-worked in tests/desk-residuals-workspace.test.mjs).
import type { ScreenArea } from './popout-placement';

export const TITLE_STRIP_PX = 40, MIN_VISIBLE_PX = 100;
export type WinRect = { left: number; top: number; width: number; height: number };
export type Clamped = WinRect & { changed: boolean; reason: 'kept' | 'oversize' | 'off-screen' | 'title bar unreachable' | 'no screens' };

const overlap = (a: WinRect, s: ScreenArea) => Math.max(0, Math.min(a.left + a.width, s.left + s.width) - Math.max(a.left, s.left)) * Math.max(0, Math.min(a.top + a.height, s.top + s.height) - Math.max(a.top, s.top));
const distance = (a: WinRect, s: ScreenArea) => {
  const cx = a.left + a.width / 2, cy = a.top + a.height / 2;
  const dx = cx < s.left ? s.left - cx : cx > s.left + s.width ? cx - (s.left + s.width) : 0, dy = cy < s.top ? s.top - cy : cy > s.top + s.height ? cy - (s.top + s.height) : 0;
  return Math.hypot(dx, dy);
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
/** The title-bar strip (top TITLE_STRIP_PX) lies on the screen with at least MIN_VISIBLE_PX of its width. */
export function titleReachable(r: WinRect, s: ScreenArea) {
  const w = Math.min(r.left + r.width, s.left + s.width) - Math.max(r.left, s.left);
  return w >= MIN_VISIBLE_PX && r.top >= s.top && r.top <= s.top + s.height - TITLE_STRIP_PX;
}
/** Where a window (outer rectangle) should be so it is reachable on the visible screens (rule: docs/WORKSPACE.md#monitors). */
export function clampToScreens(r: WinRect, screens: ScreenArea[] | null | undefined): Clamped {
  const list = (screens || []).filter(s => s && s.width > 0 && s.height > 0);
  if (!list.length) return { ...r, changed: false, reason: 'no screens' };
  let target = list[0], best = -1;
  for (const s of list) { const o = overlap(r, s); if (o > best) { best = o; target = s; } }
  const anyOverlap = best > 0;
  if (!anyOverlap) { let d = Infinity; for (const s of list) { const x = distance(r, s); if (x < d) { d = x; target = s; } } }
  const width = Math.min(r.width, target.width), height = Math.min(r.height, target.height);
  if (width !== r.width || height !== r.height) {
    return { left: clamp(r.left, target.left, target.left + target.width - width), top: clamp(r.top, target.top, target.top + target.height - height), width, height, changed: true, reason: 'oversize' };
  }
  if (list.some(s => titleReachable(r, s))) return { ...r, changed: false, reason: 'kept' };
  const left = clamp(r.left, target.left, target.left + target.width - width), top = clamp(r.top, target.top, target.top + target.height - height);
  return { left, top, width, height, changed: left !== r.left || top !== r.top, reason: anyOverlap ? 'title bar unreachable' : 'off-screen' };
}
/** The window's own screen work area (no permission needed; Chrome provides availLeft / availTop). */
export function ownScreen(win: any): ScreenArea | null {
  const s = win?.screen; if (!s || !(s.availWidth > 0)) return null;
  return { left: s.availLeft ?? 0, top: s.availTop ?? 0, width: s.availWidth, height: s.availHeight };
}
export type Recovery = { panels: string[]; reason: string; from: WinRect; to: WinRect; utc: string };
/**
 * Recover one opened pop-out: clamp it to the screens (listed with the permission, else its own screen) and move/resize it.
 * Returns the recovery made, or null when the window was kept.
 */
export async function recoverWindow(win: any, panels: string[], screens: () => Promise<ScreenArea[] | null>): Promise<Recovery | null> {
  if (!win || win.closed) return null;
  const listed = await screens().catch(() => null), own = ownScreen(win);
  const list = listed?.length ? listed : own ? [own] : null;
  const from = { left: win.screenX, top: win.screenY, width: win.outerWidth, height: win.outerHeight };
  if (!(from.width > 0 && from.height > 0)) return null;
  const to = clampToScreens(from, list);
  if (!to.changed) return null;
  try { if (to.width !== from.width || to.height !== from.height) win.resizeTo(to.width, to.height); win.moveTo(to.left, to.top); } catch { /* window closing */ }
  return { panels: [...panels], reason: to.reason, from, to: { left: to.left, top: to.top, width: to.width, height: to.height }, utc: new Date().toISOString() };
}
/**
 * Calls onChange(newRatio) whenever the window's devicePixelRatio changes (matchMedia resolution query, re-armed for the new
 * ratio each time). Returns stop().
 */
export function watchPixelRatio(win: any, onChange: (dpr: number) => void) {
  let mq: any = null, stopped = false;
  const arm = () => {
    if (stopped || !win?.matchMedia) return;
    const dpr = win.devicePixelRatio || 1;
    mq = win.matchMedia('(resolution: ' + dpr + 'dppx)');
    mq.addEventListener?.('change', fire, { once: true });
  };
  const fire = () => { if (stopped) return; try { onChange(win.devicePixelRatio || 1); } finally { arm(); } };
  arm();
  return () => { stopped = true; mq?.removeEventListener?.('change', fire); };
}
// ---- compact sizing ---------------------------------------------------------------------------------------------------
export const DENSITY_KEY = 'tradedesk.desk.density.v1';
export function compactSaved(storage: { getItem(k: string): string | null } | null | undefined) { try { return storage?.getItem(DENSITY_KEY) === 'compact'; } catch { return false; } }
/** Apply (and save, when storage is given) the density to a window's document. */
export function applyDensity(doc: Document, compact: boolean, storage?: { setItem(k: string, v: string): void } | null) {
  doc.documentElement?.classList?.toggle('compact', compact);
  try { storage?.setItem(DENSITY_KEY, compact ? 'compact' : 'normal'); } catch { /* storage unavailable: applies for this session */ }
}

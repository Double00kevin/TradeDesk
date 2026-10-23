// What a market panel last drew (inspection hook for acceptance checks, GPT rollout-v2 review finding 3): the store state
// it drew (version / tradesVersion / resets), when (the main window's performance.now(): panel code runs in the main
// window even when the panel sits in a pop-out) and what it showed (visible price window, bars or rows). A next-frame
// callback proves nothing; this records an actual completed draw of a known state.
export type RenderInfo = {
  at: number; draws: number; ready: boolean;
  version: number; tradesVersion: number; resets: number;
  /** chart: visible price window (ticks) of the main plot, bars built, auto scale; dom: visible ladder; tape: newest row drawn. */
  top?: number; bottom?: number; tickPx?: number; bars?: number; autoScale?: boolean;
  rows?: number; bid?: number | null; ask?: number | null; last?: number | null; newest?: number;
  /** Horizontal view drawn (chart: bar spacing px, right-edge bar index and its bar start µs; chart/dom: following the latest). */
  spacing?: number; rightIndex?: number; rightTime?: number | null; follow?: boolean;
  /** tape: the rows drawn, newest first (inspection only). */
  shown?: number[][];
  /** chart: plot, TD Regime band and lower panes as last drawn (CSS px of the canvas; inspection only). */
  layout?: { plot: { x: number; y: number; w: number; h: number }; regime: { x: number; y: number; w: number; h: number } | null; panes: { x: number; y: number; w: number; h: number; study: string | null }[] };
};
export function renderInfo(store: { version: number; tradesVersion: number; resets: number; ready: boolean } | null, prev: RenderInfo | null, extra: Partial<RenderInfo> = {}): RenderInfo {
  return { at: performance.now(), draws: (prev?.draws || 0) + 1, ready: Boolean(store?.ready), version: store?.version ?? -1, tradesVersion: store?.tradesVersion ?? -1, resets: store?.resets ?? -1, ...extra };
}

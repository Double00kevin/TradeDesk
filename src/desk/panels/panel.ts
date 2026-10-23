export type Panel = {
  element: HTMLElement;
  kind: string;
  state: () => any;
  dispose: () => void;
  setMarket?: (id: string) => void;
  /** Show this market without telling the panel's link group (a reopened replay's new id for the same instrument: replay-rebind.ts). */
  retarget?: (id: string) => void;
  /** The last completed draw of this panel (render-info.ts); absent for panels without a market drawing. */
  rendered?: () => import('../render-info').RenderInfo | null;
  /** Read-only: the price marks of a chart's library studies (the ?acceptance=1 hook's studyMarks). */
  studyMarks?: () => unknown;
};

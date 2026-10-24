// Library-study price marks (`_marks`) and their labels on the price pane (docs/STUDIES.md#mark-glyphs).
//
// Glyph: a mark of kind 'low' / 'bull' sits under its price and points UP at the bar (▲ — buying / bullish); kind 'high' /
// 'bear' sits over its price and points DOWN at the bar (▼ — selling / bearish). DEFINITIONS#delta-pct-highlight states it
// ("▲ under the low for buying, ▼ over the high for selling"); every other `lib:` study's marks follow the same rule (their
// labels already say ▲ / ▼ that way, e.g. Shift Candle "shift ▲" at the low, TD Pace "▲ pace" for buying).
//
// Labels: one shared space per chart frame (LabelSpace). A label that would overlap one already drawn is moved away from its
// bar by whole lines (up for marks over the bar, down for marks under it, at most MAX_NUDGE lines); if every place is taken it
// is not drawn (the glyph still is) and counted — zoom in to see them all. Placement goes newest first, so the newest events
// keep their labels.

export type MarkGlyph = { above: boolean; points: 'up' | 'down' };
/** Where a mark of `kind` is drawn relative to its price and which way its triangle points. */
export function markGlyph(kind: string): MarkGlyph {
  const above = kind === 'high' || kind === 'bear';
  return { above, points: above ? 'down' : 'up' };
}
/** The triangle's three points (canvas y grows downwards): centred on (x, y), apex towards the bar. */
export function markTriangle(x: number, y: number, kind: string): [number, number][] {
  const { points } = markGlyph(kind);
  return points === 'up' ? [[x, y - 5], [x - 5, y + 3], [x + 5, y + 3]] : [[x, y + 5], [x - 5, y - 3], [x + 5, y - 3]];
}

export type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const MAX_NUDGE = 2;

/** Label boxes already drawn in this frame; `place` finds a free spot or reports none. */
export class LabelSpace {
  boxes: Box[] = [];
  placed = 0;
  hidden = 0;
  /**
   * Place a box of w × h whose top-left is (x, y) or, if taken, moved by whole lines of `h` in direction `dir` (−1 up, +1 down)
   * up to `max` lines. Returns the y used, or null when every candidate overlaps a box already placed (then nothing is added).
   */
  place(x: number, y: number, w: number, h: number, dir: -1 | 1, max = MAX_NUDGE): number | null {
    for (let k = 0; k <= max; k++) {
      const box = { x, y: y + dir * k * h, w, h };
      if (!this.boxes.some(b => overlaps(b, box))) { this.boxes.push(box); this.placed++; return box.y; }
    }
    this.hidden++; return null;
  }
}

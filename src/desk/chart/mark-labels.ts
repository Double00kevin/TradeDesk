// Library-study price marks (`_marks`) and their labels on the price pane (docs/STUDIES.md#mark-glyphs).
//
// Glyph: a mark of kind 'low' / 'bull' sits under its price and points UP at the bar (▲ — buying / bullish); kind 'high' /
// 'bear' sits over its price and points DOWN at the bar (▼ — selling / bearish). DEFINITIONS#delta-pct-highlight states it
// ("▲ under the low for buying, ▼ over the high for selling"); every other `lib:` study's marks follow the same rule (their
// labels already say ▲ / ▼ that way, e.g. Shift Candle "shift ▲" at the low, TD Pace "▲ pace" for buying).
//
// Labels: one shared space per chart frame (LabelSpace). A label that would overlap one already drawn is moved away from its
// bar by whole lines (up for marks over the bar, down for marks under it), then tried at its alternative places; if every
// place is taken it is not drawn (the glyph still is) and counted — zoom in to see them all. Placement goes by priority
// (LABEL_PRIO: right-edge value labels, event marks, zone / level labels; round 4 review) and newest first within a study,
// so a crowded frame leaves out level labels before an event's value. A mark's label is centred on its own bar over (under)
// its glyph; one moved more than LEADER_GAP px from its glyph or band gets a leader line to it. No label is placed in the
// chart's header line (the bounds' `top`).
//
// Shape: a mark may name its own glyph (`glyph`): 'diamond' ◇ and 'cross' ✕ (TD Pace slowdown and exhaustion,
// DEFINITIONS#td-pace "▲/▼ acceleration, ◇ slowdown, ✕ exhaustion"); without one it is the ▲ / ▼ above. The shape is drawn on
// the bar itself, so the event reads even when its label is left out. Several glyphs on one side of one bar stack outwards.
//
// Inside the plot: a label is kept inside the price plot (fitLabelX) — a mark's label that would cross the price axis is
// drawn on the other side of its glyph, a zone's label is shifted left; vertically it stays between the plot's top and
// bottom. Labels are drawn after the price series and every other overlay of the frame, each on a background (the label
// space's `queue`, drawn by the chart at the end of the plot), so a later candle never covers one.
//
// Glyphs over everything (round 3 review, October 24): the glyphs too are queued (`glyphs`) and drawn by the chart's final
// pass, after the labels, each with a thin outline of the chart colour so a glyph on a candle of its own colour still reads.
// Every glyph's box is registered (`block`) before any label of the frame is placed, so a label (and its background) never
// lies over another mark's glyph — LabelSpace's no-overlap rule applies to glyph boxes as to labels. Each glyph's box is kept
// clear by GLYPH_CLEAR px (round 6: a ▲ squeezed between a chip and a level box read as a smaller glyph).
//
// Candle bodies (round 6 review, October 24): the visible bars' candle bodies are soft obstacles (`soft`) for mark and zone
// labels (`soft` on the pending label): a label is first placed where it covers no body (its place and nudges, then its place
// moved just past the bodies under it, outwards — at most MAX_CLEAR px — then its alternatives); only when none is free is it
// placed as before, over a body. An event mark's label wider than its bar's column (COMPACT_SPAN × the bar spacing: it would
// reach into a neighbour's body) is drawn short — its glyph and value, "▲ 3.3×" (compactLabel); the full text is in the bar's
// hover / Inspector ("Marks: …"). Every label is on an opaque chip (LABEL_CHIP_ALPHA), so a wick or line under it never
// crosses its text.
//
// Glyphs never hide glyphs (round 7 review, October 24: a ▼'s plate over a candle body hid a ▲ at a close price on the same
// bar): every glyph of a bar — both sides, every study — is kept GLYPH_GAP px clear of the glyphs already on that bar
// (`stackGlyph`: moved outwards, away from its price, by whole GLYPH_STACK steps), and the chart draws every plate before any
// glyph, so no plate lies over another glyph. A label's leader line goes to its own glyph's box (its `anchor`).

export type MarkGlyph = { above: boolean; points: 'up' | 'down' };
/** Where a mark of `kind` is drawn relative to its price and which way its triangle points. */
export function markGlyph(kind: string): MarkGlyph {
  const above = kind === 'high' || kind === 'bear';
  return { above, points: above ? 'down' : 'up' };
}
export type MarkShape = 'triangle' | 'diamond' | 'cross';
/** The glyph a mark is drawn with on its bar: its own `glyph` ('diamond' ◇ / 'cross' ✕), else the ▲ / ▼ triangle. */
export function markShape(m: { kind: string; glyph?: string | null }): MarkShape {
  return m.glyph === 'diamond' || m.glyph === 'cross' ? m.glyph : 'triangle';
}
/**
 * The glyph's outline as point runs, centred on (x, y): the triangle (3 points, closed, filled), the diamond ◇ (4 points,
 * closed, outlined) or the cross ✕ (two 2-point strokes).
 */
export function markPaths(x: number, y: number, m: { kind: string; glyph?: string | null }): { shape: MarkShape; runs: [number, number][][] } {
  const shape = markShape(m);
  if (shape === 'diamond') return { shape, runs: [[[x, y - 5], [x + 5, y], [x, y + 5], [x - 5, y]]] };
  if (shape === 'cross') return { shape, runs: [[[x - 4, y - 4], [x + 4, y + 4]], [[x - 4, y + 4], [x + 4, y - 4]]] };
  return { shape, runs: [markTriangle(x, y, m.kind)] };
}
/** Opacity of the chart-colour outline each glyph is drawn with (over a candle of its own colour it still reads). */
export const GLYPH_HALO_ALPHA = 0.9;
/** Opacity of the plate of the chart colour a glyph over a candle body is drawn on (round 4 review: a ▼ on a down candle read as an outline only). */
export const GLYPH_PLATE_ALPHA = 0.92;
/** A level band (one price: TD Wall, TD Reload, …) is drawn at least this wide once ended and this tall (px), so it is seen beside its label. */
export const MIN_BAND_W = 10, MIN_BAND_H = 4;
/** Opacity of the chart-colour chip every queued label (mark, zone, value, drawing) is drawn on (round 6: a wick under a wall label crossed its text at 0.82). */
export const LABEL_CHIP_ALPHA = 0.94;
/** Clear space kept around each glyph's box: no label chip comes nearer (px). */
export const GLYPH_CLEAR = 1;
/** A label moved past the candle bodies under it goes at most this far from its place (px); farther, it is placed over a body as before. */
export const MAX_CLEAR = 48;
/** An event mark's label wider than this many bar spacings reaches into a neighbour's candle body: it is drawn short (compactLabel). */
export const COMPACT_SPAN = 1.28;
/**
 * The short form of an event mark's label (round 6 review): its leading glyph (▲ ▼ ◇ ✕ ⚡ ↑ ↓) and its first value with that
 * value's unit (× or %) — "▲ pace 3.3× (b 20.0/s, P 0.69)" → "▲ 3.3×", "◇ slowdown 0.60×" → "◇ 0.60×". null when the label
 * has no leading glyph or no value (it is kept in full: a label such as "V 12 · Δ +4" has no single value to keep).
 */
export function compactLabel(text: string): string | null {
  const m = /^([▲▼◇✕⚡↑↓])\s/.exec(text); if (!m) return null;
  const v = /[+−-]?\d+(?:\.\d+)?(?:\s?[×%])?/.exec(text.slice(m[0].length)); if (!v) return null;
  const out = m[1] + ' ' + v[0].replace(/\s(?=[×%])/, '');
  return out.length < text.length ? out : null;
}
/** Vertical step between stacked glyphs on one side of one bar (px). */
export const GLYPH_STACK = 12;
/** Clear space kept between two glyphs' boxes on one bar, of any side or study (px; round 7). */
export const GLYPH_GAP = 2;
/** The triangle's three points (canvas y grows downwards): centred on (x, y), apex towards the bar. */
export function markTriangle(x: number, y: number, kind: string): [number, number][] {
  const { points } = markGlyph(kind);
  return points === 'up' ? [[x, y - 5], [x - 5, y + 3], [x + 5, y + 3]] : [[x, y + 5], [x - 5, y - 3], [x + 5, y - 3]];
}

export type Box = { x: number; y: number; w: number; h: number };
const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
export const MAX_NUDGE = 2;
/** Clear space kept between a label and the plot's edges (px). */
export const LABEL_PAD = 2;
/**
 * The x at which a label of width `w` meant to start at `x` is drawn inside a plot `W` wide: `x` when it fits; else `flipX`
 * (the label on the other side of its glyph) when that fits; else as near `x` as fits, flush with the right edge (never
 * left of the plot's left edge — a label wider than the plot starts at the left edge).
 */
export function fitLabelX(x: number, w: number, W: number, flipX: number | null = null): number {
  const lo = LABEL_PAD, hi = Math.max(lo, W - LABEL_PAD - w), fits = (v: number) => v >= lo && v + w <= W - LABEL_PAD;
  if (fits(x)) return x;
  if (flipX != null && fits(flipX)) return flipX;
  return Math.min(hi, Math.max(lo, x));
}
/** A label waiting to be drawn at the end of the frame's plot (on top of the price series), on a background; `leader`: a thin line from its glyph / band to it (x1, y1, x2, y2) when it was moved away from them. */
export type QueuedLabel = { text: string; x: number; y: number; w: number; h: number; color: string; leader?: [number, number, number, number] };
/** A glyph waiting to be drawn at the end of the frame's plot (after the labels): its outline runs and how it is painted; `plate`: drawn on a backing plate of the chart colour (it lies over a candle body). */
export type QueuedGlyph = { shape: MarkShape; runs: [number, number][][]; color: string; hollow: boolean; box: Box; plate?: boolean; bar?: number };
/** A place a label may take: its top-left and the direction it is nudged in when taken. */
export type LabelSpot = { x: number; y: number; dir: -1 | 1 };
/**
 * A label waiting to be placed: its wanted top-left (x already fitted inside the plot), height, nudge direction and its
 * study (`owner`, for the per-study inspection counts). Placed by `placePending` once every glyph of the frame is known.
 * `prio` (lower first, stable within one priority): LABEL_PRIO — value labels, then event marks, then zone (level) labels, so
 * a crowded frame leaves out level labels before an event's value. `alts`: further places tried (each with its nudges) when
 * the first and its nudges are all taken. `anchor`: the glyph's or band's box — a label placed more than LEADER_GAP px from it
 * gets a leader line to it, so it reads as that glyph's / band's even when moved. `max`: nudges per place (default MAX_NUDGE).
 * `soft`: keep off the space's soft obstacles (candle bodies) where any place allows it (round 6).
 */
export type PendingLabel = { text: string; x: number; y: number; w: number; h: number; dir: -1 | 1; color: string; owner: string; prio?: number; alts?: LabelSpot[]; anchor?: Box | null; max?: number; soft?: boolean };
/** Placement priorities (round 4 review): a right-edge value label, an event mark's label, a zone / level label. */
export const LABEL_PRIO = { value: 0, mark: 1, zone: 2 } as const;
/** A label farther than this from its anchor (px) is joined to it by a leader line. */
export const LEADER_GAP = 3;
/** The box a glyph's outline covers (its points' bounds). */
export function glyphBox(runs: [number, number][][]): Box {
  const xs = runs.flat().map(p => p[0]), ys = runs.flat().map(p => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}
/** The nearest points of two boxes (x1, y1 on `a`; x2, y2 on `b`) and the distance between them (0 when they touch or overlap). */
export function boxGap(a: Box, b: Box): { line: [number, number, number, number]; d: number } {
  const axis = (a0: number, a1: number, b0: number, b1: number): [number, number] => {
    if (a1 < b0) return [a1, b0]; if (b1 < a0) return [a0, b1];
    const m = (Math.max(a0, b0) + Math.min(a1, b1)) / 2; return [m, m];
  };
  const [x1, x2] = axis(a.x, a.x + a.w, b.x, b.x + b.w), [y1, y2] = axis(a.y, a.y + a.h, b.y, b.y + b.h);
  return { line: [x1, y1, x2, y2], d: Math.hypot(x2 - x1, y2 - y1) };
}

/** Label boxes already drawn in this frame; `place` finds a free spot or reports none. */
export class LabelSpace {
  boxes: Box[] = [];
  placed = 0;
  hidden = 0;
  /** Labels placed this frame, drawn by the chart after everything else in the price plot (top-left x / y of each box). */
  queue: QueuedLabel[] = [];
  /** Glyphs of this frame, drawn by the chart after the labels. */
  glyphs: QueuedGlyph[] = [];
  /** Labels waiting for `placePending` (in placement order). */
  pending: PendingLabel[] = [];
  /** Soft obstacles (the visible candle bodies): a `soft` label keeps off them where it can, else is placed as without them. */
  soft: Box[] = [];
  /**
   * The plot's size: candidate boxes are kept between its top (below `top`, the chart's header line: the OHLC readout is
   * drawn there and no label may cover it) and bottom (null: unbounded).
   */
  constructor(public bounds: { w: number; h: number; top?: number } | null = null) {}
  /** The y a label box of height `h` wanted at `v` is kept at (inside the bounds). */
  clampY(v: number, h: number) { const B = this.bounds; return B ? Math.min(Math.max(B.top ?? 0, B.h - h), Math.max(B.top ?? 0, v)) : v; }
  /** As `place`, without counting a failure. */
  private tryPlace(x: number, y: number, w: number, h: number, dir: -1 | 1, max: number, soft = false): number | null {
    for (let k = 0; k <= max; k++) {
      const box = { x, y: this.clampY(y + dir * k * h, h), w, h };
      if (!this.boxes.some(b => overlaps(b, box)) && !(soft && this.soft.some(b => overlaps(b, box)))) { this.boxes.push(box); return box.y; }
    }
    return null;
  }
  /**
   * The y a w × h box wanted at (x, y) takes once moved just past the soft obstacles (candle bodies) under it, in direction
   * `dir` (−1 up, +1 down), at most MAX_CLEAR px from y; null when that is not possible (or the box covers none: it is y then).
   */
  clearY(x: number, y: number, w: number, h: number, dir: -1 | 1): number | null {
    let v = this.clampY(y, h);
    for (let k = 0; k < 64; k++) {
      const box = { x, y: v, w, h }, hit = this.soft.filter(b => overlaps(b, box)); if (!hit.length) return Math.abs(v - y) <= MAX_CLEAR ? v : null;
      const nv = this.clampY(dir < 0 ? Math.min(...hit.map(b => b.y)) - h : Math.max(...hit.map(b => b.y + b.h)), h);
      if (nv === v) return null; v = nv;
    }
    return null;
  }
  /**
   * Place a box of w × h whose top-left is (x, y) or, if taken, moved by whole lines of `h` in direction `dir` (−1 up, +1 down)
   * up to `max` lines; with bounds, each candidate is kept inside the plot's height. Returns the y used, or null when every
   * candidate overlaps a box already placed (then nothing is added).
   */
  place(x: number, y: number, w: number, h: number, dir: -1 | 1, max = MAX_NUDGE): number | null {
    const at = this.tryPlace(x, y, w, h, dir, max);
    if (at == null) this.hidden++; else this.placed++;
    return at;
  }
  /** An obstacle no label may overlap (a glyph): kept in the space, not counted as a placed label. */
  block(box: Box) { this.boxes.push(box); }
  /** Queue a glyph for the final pass; its box becomes an obstacle when the pending labels are placed. */
  glyph(g: QueuedGlyph) { this.glyphs.push(g); }
  /**
   * The centre y at which a glyph of bar `bar` wanted at `y` is drawn (round 7): `y` when its box (`boxAt(y)`) is at least
   * GLYPH_GAP px from every glyph already queued on that bar (either side, any study); else moved outwards in `dir` (−1 up for
   * a glyph over its price, +1 down for one under it) by whole GLYPH_STACK steps until it is.
   */
  stackGlyph(bar: number, y: number, dir: -1 | 1, boxAt: (y: number) => Box): number {
    const on = this.glyphs.filter(g => g.bar === bar).map(g => g.box);
    if (!on.length) return y;
    const near = (b: Box) => { const e = { x: b.x - GLYPH_GAP, y: b.y - GLYPH_GAP, w: b.w + 2 * GLYPH_GAP, h: b.h + 2 * GLYPH_GAP }; return on.some(o => overlaps(e, o)); };
    for (let k = 0; k < 64; k++) { const v = y + dir * k * GLYPH_STACK; if (!near(boxAt(v))) return v; }
    return y + dir * 64 * GLYPH_STACK;
  }
  /**
   * Place the pending labels after blocking every queued glyph's box: by priority (value, mark, zone; stable), each at its
   * place or one of its `alts` (each moved by whole lines), or left out. Returns, per owner, how many were placed and left out.
   */
  placePending(): Map<string, { placed: number; hidden: number }> {
    for (const g of this.glyphs) this.block({ x: g.box.x - GLYPH_CLEAR, y: g.box.y - GLYPH_CLEAR, w: g.box.w + 2 * GLYPH_CLEAR, h: g.box.h + 2 * GLYPH_CLEAR });
    const out = new Map<string, { placed: number; hidden: number }>();
    const order = this.pending.map((l, i) => [l, i] as const).sort((p, q) => (p[0].prio ?? LABEL_PRIO.zone) - (q[0].prio ?? LABEL_PRIO.zone) || p[1] - q[1]);
    for (const [l] of order) {
      let c = out.get(l.owner); if (!c) out.set(l.owner, c = { placed: 0, hidden: 0 });
      if (this.addAt(l) == null) c.hidden++; else c.placed++;
    }
    this.pending = [];
    return out;
  }
  /** Place one pending label (its place, then its alternatives) and queue it; returns the y used, or null when left out. */
  addAt(l: PendingLabel): number | null {
    const spots: LabelSpot[] = [{ x: l.x, y: l.y, dir: l.dir }, ...(l.alts ?? [])], max = l.max ?? MAX_NUDGE;
    // Off the candle bodies first (each place with its nudges, then moved just past the bodies under it), then as before.
    const tries: (() => [LabelSpot, number | null])[] = [];
    if (l.soft && this.soft.length) for (const s of spots) {
      tries.push(() => [s, this.tryPlace(s.x, s.y, l.w, l.h, s.dir, max, true)]);
      tries.push(() => { const cy = this.clearY(s.x, s.y, l.w, l.h, s.dir); return [s, cy == null || cy === this.clampY(s.y, l.h) ? null : this.tryPlace(s.x, cy, l.w, l.h, s.dir, max, true)]; });
    }
    for (const s of spots) tries.push(() => [s, this.tryPlace(s.x, s.y, l.w, l.h, s.dir, max)]);
    for (const tr of tries) {
      const [s, at] = tr(); if (at == null) continue;
      this.placed++;
      const q: QueuedLabel = { text: l.text, x: s.x, y: at, w: l.w, h: l.h, color: l.color };
      if (l.anchor) { const g = boxGap(l.anchor, { x: s.x, y: at, w: l.w, h: l.h }); if (g.d > LEADER_GAP) q.leader = g.line; }
      this.queue.push(q); return at;
    }
    this.hidden++; return null;
  }
  /** Place a label (as `place`, x already fitted) and queue it for drawing; returns the y used, or null when left out. */
  add(text: string, x: number, y: number, w: number, h: number, dir: -1 | 1, color: string): number | null {
    const at = this.place(x, y, w, h, dir); if (at != null) this.queue.push({ text, x, y: at, w, h, color });
    return at;
  }
}

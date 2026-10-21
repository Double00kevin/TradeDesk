// Alert conditions on drawings and studies (PROJECT F08.08; rules in docs/STUDIES.md#alert-conditions). Pure and
// shared: the desk server evaluates them against each market's trade tape (server/desk/alerts.mjs); tests drive them
// with hand-made prints. Times are µs, prices ticks (a drawing's own units), so the condition never depends on a chart's
// zoom, bar type or pixel geometry.

export const CONDITIONS_VERSION = 1;
/** Drawing shapes an alert can follow and the conditions each offers. */
export const LINE_SHAPES = ['hline', 'hray', 'trend', 'ray'];
export const REGION_SHAPES = ['rect', 'channel'];
export const DRAWING_CONDITIONS = {
  line: { cross: 'Crosses (either way)', crossUp: 'Crosses up', crossDown: 'Crosses down', touch: 'Touches (trades at or through it)' },
  region: { enter: 'Enters', exit: 'Leaves', inside: 'Is inside', outside: 'Is outside' },
  time: { time: 'Time is reached' },
};
export const shapeKind = shape => LINE_SHAPES.includes(shape) ? 'line' : REGION_SHAPES.includes(shape) ? 'region' : shape === 'vline' ? 'time' : null;
/** The tick of line A–B at time t (linear in time; A and B at one time: A's tick). */
export const lineAt = (a, b, t) => b.time === a.time ? a.tick : a.tick + (b.tick - a.tick) * (t - a.time) / (b.time - a.time);

/**
 * The drawing's level (line shapes) at time t, or null where the drawing does not exist at t:
 * hline everywhere; hray from its point on; trend between its two points (extended: from A on, like a ray); ray from A on.
 */
export function levelAt(shape, points, t, extend = false) {
  const [a, b] = points;
  switch (shape) {
    case 'hline': return a.tick;
    case 'hray': return t >= a.time ? a.tick : null;
    case 'trend': { const lo = Math.min(a.time, b.time), hi = Math.max(a.time, b.time); return t < lo || (!extend && t > hi) ? null : lineAt(a, b, t); }
    case 'ray': return t >= Math.min(a.time, b.time) ? lineAt(a, b, t) : null;
  }
  return null;
}
/**
 * The drawing's price interval (region shapes) at time t, or null outside its time span: a rectangle between its two
 * corners (extended: to the right without end); a parallel channel between line A–B and the line through C parallel to
 * it, over A–B's time span (extended: from A on).
 */
export function regionAt(shape, points, t, extend = false) {
  const [a, b, c] = points, t0 = Math.min(a.time, b.time), t1 = Math.max(a.time, b.time);
  if (t < t0 || (!extend && t > t1)) return null;
  if (shape === 'rect') return { lo: Math.min(a.tick, b.tick), hi: Math.max(a.tick, b.tick) };
  if (shape === 'channel' && c) { const off = c.tick - lineAt(a, b, c.time), base = lineAt(a, b, t); return { lo: Math.min(base, base + off), hi: Math.max(base, base + off) }; }
  return null;
}

/**
 * One drawing condition followed print by print (docs/STUDIES.md#alert-conditions). `step(time, tick)` returns a hit
 * ({ condition, text, level | lo, hi }) or null. Rules:
 *  - Lines. The side of a print is above (tick > level), below, or at the line (tick = level exactly; a sloped line's
 *    level is fractional, so a print is then above or below it). A cross is a change of side between prints where the
 *    line exists: up = from below to at-or-above, down = from above to at-or-below. A print at the line is the cross; the
 *    prints after it at the line add nothing, and the next print beyond it on the same side adds nothing either.
 *  - Hysteresis (`rearmTicks` R > 0): a cross counts only when the last print at least R ticks from the line was on the
 *    side it comes from, and each counted cross uses that up (chop around the line inside R ticks counts once).
 *  - touch: a print at the line or a cross (either way); then not again until a print is at least max(1, R) ticks away.
 *  - Regions: enter / exit — a print inside (lo ≤ tick ≤ hi) after one outside where the region exists, and the reverse.
 *    Leaving the drawing's time span is not an exit. inside / outside — state conditions: fire on a print in that state
 *    once armed, then re-arm only after a print in the other state (a sustained state fires once). At arming the state
 *    already held does not fire: it must first be left.
 *  - time (vertical line): the first print at or after its time.
 * The first print seen only establishes the state: nothing fires for the print an alert was armed at, or before it.
 */
export class DrawingWatch {
  constructor({ shape, points, extend = false, condition, rearmTicks = 0 }) {
    this.shape = shape; this.points = points; this.extend = !!extend; this.condition = condition; this.rearm = Math.max(0, Number(rearmTicks) || 0);
    this.kind = shapeKind(shape); this.reset();
  }
  reset() { this.side = 0; this.onLine = false; this.far = 0; this.armed = true; this.seen = false; this.inside = null; }
  step(time, tick) {
    if (this.kind === 'line') return this.line(time, tick);
    if (this.kind === 'region') return this.region(time, tick);
    if (this.kind === 'time') {
      const t = this.points[0].time, first = !this.seen; this.seen = true;
      if (time < t) return null;
      const fire = this.armed && !first; this.armed = false;
      return fire ? { condition: 'time', text: 'time reached' } : null;
    }
    return null;
  }
  line(time, tick) {
    const level = levelAt(this.shape, this.points, time, this.extend);
    if (level === null) { this.side = 0; this.onLine = false; return null; } // outside the drawing: no state carried across its ends
    const d = tick - level, at = d === 0, dist = Math.abs(d), R = this.rearm;
    let dir = 0;
    if (at) { if (!this.onLine && this.side !== 0) { dir = -this.side; this.side = -this.side; } this.onLine = true; }
    else { const s = d > 0 ? 1 : -1; if (this.side !== 0 && s !== this.side) dir = s; this.side = s; this.onLine = false; }
    // Hysteresis: a cross counts only coming from a print ≥ R ticks away on the other side; each counted cross uses it up.
    let counted = dir !== 0 && (R === 0 || this.far === -dir);
    if (counted && R > 0) this.far = 0;
    if (R > 0 && dist >= R && !at) this.far = d > 0 ? 1 : -1;
    let hit = null;
    if (this.condition === 'touch') {
      if (this.armed && (at || dir !== 0)) { this.armed = false; hit = { condition: 'touch', level, text: 'touched' }; }
      else if (!this.armed && dist >= Math.max(1, R)) this.armed = true;
    } else if (counted && (this.condition === 'cross' || (this.condition === 'crossUp' && dir > 0) || (this.condition === 'crossDown' && dir < 0))) hit = { condition: this.condition, level, text: dir > 0 ? 'crossed up' : 'crossed down' };
    const first = !this.seen; this.seen = true;
    return first ? null : hit;
  }
  region(time, tick) {
    const r = regionAt(this.shape, this.points, time, this.extend);
    if (!r) { this.inside = null; return null; } // outside the time span: neither inside nor outside
    const inside = tick >= r.lo && tick <= r.hi, was = this.inside, first = !this.seen; this.inside = inside; this.seen = true;
    const c = this.condition;
    if (c === 'inside' || c === 'outside') {
      const want = c === 'inside' ? inside : !inside;
      if (!want) { this.armed = true; return null; }
      if (first) { this.armed = false; return null; } // the state at arming does not fire: it must be left first
      if (!this.armed) return null;
      this.armed = false; return { condition: c, lo: r.lo, hi: r.hi, text: c };
    }
    if (first || was === null) return null;
    if (c === 'enter' && inside && !was) return { condition: c, lo: r.lo, hi: r.hi, text: 'entered' };
    if (c === 'exit' && !inside && was) return { condition: c, lo: r.lo, hi: r.hi, text: 'left' };
    return null;
  }
}

/** Study alert conditions (on completed time bars) and what each needs. */
export const STUDY_CONDITIONS = {
  crossAbove: 'Crosses above', crossBelow: 'Crosses below', above: 'Is above', below: 'Is below', touch: 'Touches (bar range reaches it)', inside: 'Is inside the band', outside: 'Is outside the band',
};
/**
 * The Pattern Builder rule a study alert evaluates (src/core/pattern.mjs), so a study condition is the same calculation as
 * a rule on that study. subject 'price': the bar's close against the study output (touch: low ≤ study ≤ high; inside /
 * outside: close between the `lower` and `upper` outputs); subject 'value': the study output against the threshold.
 * Cross conditions fire on the crossing bar (trigger every); state conditions (above, below, inside, outside, touch) on
 * the first bar the state holds, then again only after it has not held (trigger edge).
 */
export function studyAlertRule({ study, p = {}, out, subject = 'price', condition, value = 0, upper, lower }) {
  const node = o => ({ k: 'study', s: study, p, off: 0, ...(o ? { out: o } : {}) }), close = { k: 'field', f: 'close', off: 0 }, num = { k: 'num', v: Number(value) };
  const a = subject === 'value' ? node(out) : close, b = subject === 'value' ? num : node(out);
  let expr;
  switch (condition) {
    case 'crossAbove': expr = { k: 'cross', dir: 'above', a, b }; break;
    case 'crossBelow': expr = { k: 'cross', dir: 'below', a, b }; break;
    case 'above': expr = { k: 'cmp', op: '>', a, b }; break;
    case 'below': expr = { k: 'cmp', op: '<', a, b }; break;
    case 'touch': expr = subject === 'value' ? { k: 'cmp', op: '==', a, b } : { k: 'and', args: [{ k: 'cmp', op: '<=', a: { k: 'field', f: 'low', off: 0 }, b: node(out) }, { k: 'cmp', op: '>=', a: { k: 'field', f: 'high', off: 0 }, b: node(out) }] }; break;
    case 'inside': expr = { k: 'and', args: [{ k: 'cmp', op: '>=', a: close, b: node(lower) }, { k: 'cmp', op: '<=', a: close, b: node(upper) }] }; break;
    case 'outside': expr = { k: 'or', args: [{ k: 'cmp', op: '<', a: close, b: node(lower) }, { k: 'cmp', op: '>', a: close, b: node(upper) }] }; break;
    default: throw Error('unknown study condition ' + condition);
  }
  return { version: 1, name: 'study alert', trigger: condition === 'crossAbove' || condition === 'crossBelow' ? 'every' : 'edge', expr };
}

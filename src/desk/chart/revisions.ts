// C6 corrections on the 11b bar studies (docs/DEFINITIONS.md#conventions C6; residuals batch 2): a trade cancel or
// correction rebuilds the bars and the studies recompute from them; a confirmed mark or zone the correction changed is not
// silently moved or removed — it is marked "revised (correction)" with its new values, or kept, faded, as "withdrawn
// (correction)". Marks and zones are matched across the rebuild by kind and the start time of their bar (bar indices may
// shift; start times do not). Only confirmed items are tracked (a provisional one may change by definition). Pure.

export type MarkLike = { index: number; tick: number; kind: string; glyph?: string; confirmed?: boolean; known: number; label?: string; revised?: boolean; withdrawn?: boolean };
export type ZoneLike = { from: number; to: number | null; top: number; bottom: number; kind: string; filled?: boolean; known: number; label?: string; revised?: boolean; withdrawn?: boolean };
export type Snapshot = { seq: number; marks: Map<string, { start: number; tick: number; kind: string; glyph?: string; label: string }>; zones: Map<string, { start: number; top: number; bottom: number; kind: string; label: string }> };
export type Revisions = { revised: Set<string>; withdrawnMarks: { start: number; tick: number; kind: string; glyph?: string; label: string }[]; withdrawnZones: { start: number; top: number; bottom: number; kind: string; label: string }[] };

// A mark's own glyph is part of its identity (TD Pace's ◇ slowdown and ✕ exhaustion share a bar and a side).
const markKey = (kind: string, start: number, glyph?: string) => 'm|' + kind + (glyph ? '/' + glyph : '') + '|' + start;
const zoneKey = (kind: string, start: number) => 'z|' + kind + '|' + start;

/** The confirmed marks and zones of a study result on these bars (a zone is confirmed once its bar is completed). */
export function confirmedSnapshot(values: any, starts: number[], seq: number): Snapshot {
  const n = starts.length, marks = new Map(), zones = new Map();
  for (const m of (values?._marks || []) as MarkLike[]) if (m.confirmed !== false && !m.withdrawn && m.index >= 0 && m.index < n && m.known < n - 1) marks.set(markKey(m.kind, starts[m.index], m.glyph), { start: starts[m.index], tick: m.tick, kind: m.kind, ...(m.glyph ? { glyph: m.glyph } : {}), label: m.label ?? '' });
  for (const z of (values?._zones || []) as ZoneLike[]) if (!z.withdrawn && z.from >= 0 && z.from < n && z.known < n - 1) zones.set(zoneKey(z.kind, starts[z.from]), { start: starts[z.from], top: z.top, bottom: z.bottom, kind: z.kind, label: z.label ?? '' });
  return { seq, marks, zones };
}

/** What a correction changed between two snapshots: items whose values changed (revised) or that are gone (withdrawn). */
export function diffSnapshots(before: Snapshot, after: Snapshot, into: Revisions = { revised: new Set(), withdrawnMarks: [], withdrawnZones: [] }): Revisions {
  for (const [k, m] of before.marks) { const x = after.marks.get(k); if (!x) { if (!into.withdrawnMarks.some(w => w.start === m.start && w.kind === m.kind && w.glyph === m.glyph)) into.withdrawnMarks.push(m); } else if (x.tick !== m.tick) into.revised.add(k); }
  for (const [k, z] of before.zones) { const x = after.zones.get(k); if (!x) { if (!into.withdrawnZones.some(w => w.start === z.start && w.kind === z.kind)) into.withdrawnZones.push(z); } else if (x.top !== z.top || x.bottom !== z.bottom) into.revised.add(k); }
  // An item that came back (a correction undone) is no longer withdrawn.
  into.withdrawnMarks = into.withdrawnMarks.filter(w => !after.marks.has(markKey(w.kind, w.start, w.glyph)));
  into.withdrawnZones = into.withdrawnZones.filter(w => !after.zones.has(zoneKey(w.kind, w.start)));
  return into;
}

/**
 * The study result with the revisions applied: revised items labelled "· revised (correction)", withdrawn ones added back
 * at their bar (found by start time; left out when the bar is gone) faded and labelled "· withdrawn (correction)".
 */
export function applyRevisions(values: any, starts: number[], rev: Revisions | undefined): any {
  if (!rev || (!rev.revised.size && !rev.withdrawnMarks.length && !rev.withdrawnZones.length)) return values;
  const indexOf = (start: number) => { let lo = 0, hi = starts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (starts[m] < start) lo = m + 1; else hi = m; } return lo < starts.length && starts[lo] === start ? lo : -1; };
  const tag = (label: string | undefined, what: string) => (label ? label + ' · ' : '') + what + ' (correction)';
  const marks = ((values._marks || []) as MarkLike[]).map(m => m.index >= 0 && m.index < starts.length && rev.revised.has(markKey(m.kind, starts[m.index], m.glyph)) ? { ...m, revised: true, label: tag(m.label, 'revised') } : m);
  const zones = ((values._zones || []) as ZoneLike[]).map(z => z.from >= 0 && z.from < starts.length && rev.revised.has(zoneKey(z.kind, starts[z.from])) ? { ...z, revised: true, label: tag(z.label, 'revised') } : z);
  for (const w of rev.withdrawnMarks) { const i = indexOf(w.start); if (i >= 0) marks.push({ index: i, tick: w.tick, kind: w.kind, ...(w.glyph ? { glyph: w.glyph } : {}), confirmed: true, known: i, label: tag(w.label, 'withdrawn'), withdrawn: true }); }
  for (const w of rev.withdrawnZones) { const i = indexOf(w.start); if (i >= 0) zones.push({ from: i, to: i, top: w.top, bottom: w.bottom, kind: w.kind, filled: true, known: i, label: tag(w.label, 'withdrawn'), withdrawn: true }); }
  return { ...values, ...(values._marks || rev.withdrawnMarks.length ? { _marks: marks } : {}), ...(values._zones || rev.withdrawnZones.length ? { _zones: zones } : {}) };
}

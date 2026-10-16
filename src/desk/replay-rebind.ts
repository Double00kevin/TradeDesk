// Restoring panels after a saved replay is reopened (GPT rollout-v2 review, finding 1).
//
// The desk gives a reopened replay a NEW group number (replay-N → replay-M), so a restored layout's panels still name
// the old market ids ("replay-N|CME:ESZ6") and showed nothing. The server reports, for each open replay, the earlier
// group names it replaced (newest first: status.replays[].replaced). A panel bound to one of those names is moved to
// the same instrument of the replay that replaced it — its own binding only, keeping its panel, settings, drawings,
// manual view, link group and window. Nothing else is touched: panels of other replay sessions (even with the same
// instruments), live/simulated panels, ids of a replay that is itself still open, and instruments the replacement
// does not hold.

export type ReplayInfo = { group: string; ids: string[]; replaced?: string[] };

/** Earlier group name → the open replay that replaced it. A name that is itself open is never mapped. */
export function replacementMap(replays: ReplayInfo[] | null | undefined): Map<string, ReplayInfo> {
  const out = new Map<string, ReplayInfo>(), open = new Set((replays || []).map(r => r.group));
  for (const r of replays || []) for (const g of r.replaced || []) if (!open.has(g) && !out.has(g)) out.set(g, r);
  return out;
}

/** The id a panel bound to `id` should show now, or null when it stays as it is. */
export function rebindId(id: string | null | undefined, map: Map<string, ReplayInfo>): string | null {
  if (!id || !id.startsWith('replay-')) return null;
  const bar = id.indexOf('|'); if (bar < 0) return null;
  const r = map.get(id.slice(0, bar)); if (!r) return null;
  const next = r.group + id.slice(bar);
  return r.ids.includes(next) ? next : null;
}

/** For a set of panels ({ id, marketId }), the rebinds to apply now: [{ panel, from, to }]. */
export function planRebind(panels: { id: string; marketId?: string | null }[], replays: ReplayInfo[] | null | undefined) {
  const map = replacementMap(replays), out: { panel: string; from: string; to: string }[] = [];
  if (!map.size) return out;
  for (const p of panels) { const to = rebindId(p.marketId, map); if (to) out.push({ panel: p.id, from: p.marketId!, to }); }
  return out;
}

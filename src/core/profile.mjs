// The desk's one POC / value-area definition (moved here from src/desk/studies.ts so core studies and the server can
// share it; studies.ts re-exports it with its type). Rules: see finishProfile in src/desk/studies.ts.

/**
 * POC and value area from per-price rows (tick → [sell, buy, unknown]): POC = most volume (ties → the lower price); the
 * value area grows from the POC two prices at a time toward the larger pair (equal sums: the upper pair; at the edge the
 * remaining single price counts as the pair) until ≥ valueArea of the total is inside.
 * @param {Map<number, number[]>} rows @param {number} total @param {number} [valueArea]
 */
export function finishProfile(rows, total, valueArea = 0.7) {
  if (!rows.size) return { rows, total: 0, max: 0, poc: null, vah: null, val: null };
  let poc = 0, max = -1;
  for (const [t, r] of rows) { const v = r[0] + r[1] + r[2]; if (v > max || (v === max && t < poc)) { max = v; poc = t; } }
  const vol = t => { const r = rows.get(t); return r ? r[0] + r[1] + r[2] : 0; };
  let hi = poc, lo = poc, inside = max, top = -Infinity, bottom = Infinity;
  for (const t of rows.keys()) { if (t > top) top = t; if (t < bottom) bottom = t; }
  while (inside < total * valueArea && (hi < top || lo > bottom)) {
    const up = hi < top ? vol(hi + 1) + vol(hi + 2) : -1, down = lo > bottom ? vol(lo - 1) + vol(lo - 2) : -1;
    if (up >= down) { hi = Math.min(top, hi + 2); inside += Math.max(0, up); } else { lo = Math.max(bottom, lo - 2); inside += Math.max(0, down); }
  }
  return { rows, total, max, poc, vah: hi, val: lo };
}

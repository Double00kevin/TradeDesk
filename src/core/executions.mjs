// Journal execution storage helpers (shared by the desk server and tests).

/** Identity of a fill for duplicate detection: time, symbol, side, quantity, price, account. */
export const executionKey = e => [e.time, e.symbol, e.side, e.qty, e.price, e.account || ''].join('|');

/**
 * Merge newly imported fills into the saved journal without double-counting a re-import.
 * Matching is by multiset: if the saved journal already holds n copies of a fill and the
 * import holds m, only max(0, m − n) are added. So importing the same file twice adds
 * nothing, while two genuinely identical fills inside one file (same ms, price and size)
 * are both kept. Saved fills are never modified or removed.
 */
export function mergeExecutions(existing, incoming) {
  const have = new Map();
  for (const e of existing) { const k = executionKey(e); have.set(k, (have.get(k) || 0) + 1); }
  const merged = existing.slice(); let added = 0, duplicates = 0;
  for (const e of incoming) {
    const k = executionKey(e), n = have.get(k) || 0;
    if (n > 0) { have.set(k, n - 1); duplicates++; continue; }
    merged.push(e); added++;
  }
  merged.sort((a, b) => a.time - b.time);
  return { executions: merged, added, duplicates };
}

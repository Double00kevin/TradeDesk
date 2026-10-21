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

// ---- Fill identity, duplicates and corrections (journal step 9a, October 21) -----------------------------------
// Identity of an imported fill, strongest first (docs/JOURNAL.md#fill-identity):
//  1. the platform's own fill/execution id (per account)            → 'fill:<account>|<fillId>'
//  2. an order id from an order-level export (one row per order)    → 'order:<account>|<orderId>'
//  3. no id in the file: the fill's content (executionKey, multiset) → 'content:<executionKey>'
// With an id, a re-imported row with the same content is a duplicate and one with different content is a
// CORRECTION: the newer row becomes the active version and the earlier one is kept, marked superseded (never
// edited or removed). Without an id, a changed row cannot be told from a new fill, so it is added (stated limit).

/** Identity key of one fill (see above). orderLevel = the export has one row per order (its id names the order). */
export function fillIdentity(e) {
  const account = e.account || '';
  if (e.fillId) return 'fill:' + account + '|' + e.fillId;
  if (e.orderLevel && e.orderId) return 'order:' + account + '|' + e.orderId;
  return 'content:' + executionKey(e);
}
/** The trading content of a fill (what a correction can change). */
export const fillContent = e => [e.time, e.symbol, e.side, e.qty, e.price, e.commission ?? '', e.account || ''].join('|');

/**
 * Merge incoming fills into saved ones. Saved fills are never modified except that a superseded one gains
 * status 'superseded' and supersededBy. newId() names each added fill. Resolves duplicates/corrections as above.
 * Returns { executions, added, duplicates, corrected, addedFills }.
 */
export function mergeFills(existing, incoming, newId, now = Date.now()) {
  const merged = existing.map(e => ({ ...e }));
  const byId = new Map(), contentCount = new Map();
  for (const e of merged) {
    if (e.status === 'superseded') continue;
    const k = fillIdentity(e);
    if (k.startsWith('content:')) contentCount.set(k, (contentCount.get(k) || 0) + 1); else byId.set(k, e);
  }
  let added = 0, duplicates = 0, corrected = 0; const addedFills = [];
  for (const raw of incoming) {
    const k = fillIdentity(raw);
    if (k.startsWith('content:')) {
      const n = contentCount.get(k) || 0;
      if (n > 0) { contentCount.set(k, n - 1); duplicates++; continue; }
      const e = { ...raw, id: newId(), revision: 1 }; merged.push(e); addedFills.push(e); added++; continue;
    }
    const prev = byId.get(k);
    if (prev && fillContent(prev) === fillContent(raw)) { duplicates++; continue; }
    const e = { ...raw, id: newId(), revision: prev ? (prev.revision || 1) + 1 : 1 };
    if (prev) { e.supersedes = prev.id; prev.status = 'superseded'; prev.supersededBy = e.id; prev.supersededAt = now; corrected++; } else added++;
    merged.push(e); addedFills.push(e); byId.set(k, e);
  }
  merged.sort((a, b) => a.time - b.time);
  return { executions: merged, added, duplicates, corrected, addedFills };
}

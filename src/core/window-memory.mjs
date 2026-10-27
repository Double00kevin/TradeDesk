// A desk window's JS heap report, worded the same in the hub log and the Diagnostics panel (Wave 1, October 27, 2026: the
// October 26 crash report asked for a bounded, measured check of the desk page's memory in Kevin's own window — Chrome's
// performance.memory, reported by the main window once a minute; its renderer's heap is shared with its pop-outs).

export const WINDOW_MEMORY_EVERY_MS = 60_000, WINDOW_MEMORY_LOG_MS = 30 * 60_000;
/** DEFINITIONS resource budgets: main window ≤ 1 GB (its pop-outs share the renderer's heap), each child ≤ 512 MB. */
export const WINDOW_HEAP_BUDGET = { main: 1024 * 1048576, child: 512 * 1048576 };
const MB = b => Math.round(b / 1048576).toLocaleString('en-US') + ' MB';
const budgetOf = w => (w?.label === 'child' ? WINDOW_HEAP_BUDGET.child : WINDOW_HEAP_BUDGET.main);

/** The report's used heap is over its window's budget. */
export function windowHeapOver(w) { return Number.isFinite(w?.used) && w.used > budgetOf(w); }

/**
 * `window main heap 512 MB (peak 530 MB; +12 MB/h over 2.5 h; budget 1,024 MB)`: the growth is from the connection's first
 * report, stated once the connection is 15 minutes old; `— OVER` after the budget when exceeded.
 */
export function windowMemoryText(w, now = Date.now()) {
  if (!w || !Number.isFinite(w.used)) return 'window ' + (w?.label || '?') + ' heap: no report';
  const hours = Math.max(0, (now - (Number.isFinite(w.since) ? w.since : now)) / 3600e3);
  const growth = Number.isFinite(w.first) && hours >= 0.25 ? Math.round((w.used - w.first) / 1048576 / hours) : null, budget = budgetOf(w);
  return 'window ' + w.label + ' heap ' + MB(w.used) + ' (peak ' + MB(Number.isFinite(w.peak) ? w.peak : w.used)
    + (growth == null ? '' : '; ' + (growth >= 0 ? '+' : '') + growth + ' MB/h over ' + Math.round(hours * 10) / 10 + ' h')
    + '; budget ' + MB(budget) + (w.used > budget ? ' — OVER' : '') + ')';
}

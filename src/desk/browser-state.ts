// The desk's browser-kept state mirrored to the hub (docs/DEFINITIONS.md#desk-backup, P1 "Browser mirror"), so that
// `TradeDesk.cmd backup` holds the current layout with every chart's drawings, the libraries, themes, preps and the
// corporate-actions table, and a restore can bring them back. Only the main desk window mirrors and applies.

type Store = { length: number; key(i: number): string | null; getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void };
type Request = (op: string, args?: Record<string, any>) => Promise<any>;

/** localStorage keys never mirrored: transient (sound claims, drawing clipboard) and the applied-restore marker. */
export const MIRROR_SKIP = new Set(['tradedesk.desk.alertSounded', 'tradedesk.desk.drawingClipboard', 'tradedesk.restore.applied']);
export const APPLIED_KEY = 'tradedesk.restore.applied';
export const MIRROR_EVERY_MS = 30000;

/** The mirrored keys of a store. */
export function collect(store: Store): Record<string, string> {
  const out: Record<string, string> = {};
  for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.startsWith('tradedesk.') && !MIRROR_SKIP.has(k)) { const v = store.getItem(k); if (v != null) out[k] = v; } }
  return out;
}

/**
 * Apply a restored browser state: keep this window's own keys on the hub first, then replace every mirrored key with the
 * restored ones and mark the restore applied. Returns true when the caller should reload the window.
 */
export async function applyRestore(store: Store, request: Request, id: string): Promise<boolean> {
  if (!id || store.getItem(APPLIED_KEY) === id) return false;
  const restored = await request('browser-state-load');
  if (!restored?.state?.keys) return false;
  await request('browser-state-keep', { id, keys: collect(store) });
  const keys: Record<string, string> = restored.state.keys, drop: string[] = [];
  for (let i = 0; i < store.length; i++) { const k = store.key(i); if (k && k.startsWith('tradedesk.') && !MIRROR_SKIP.has(k)) drop.push(k); }
  for (const k of drop) store.removeItem(k);
  for (const [k, v] of Object.entries(keys)) if (k.startsWith('tradedesk.') && !MIRROR_SKIP.has(k)) store.setItem(k, v);
  store.setItem(APPLIED_KEY, id);
  await request('browser-state-save', { keys: collect(store), applied: id });
  return true;
}

/**
 * Mirror the store to the hub: now, every MIRROR_EVERY_MS when it changed, and when asked (pagehide). A refused save
 * (a restore is pending that this window has not applied) calls onRestore with its id.
 */
export function startMirror(store: Store, request: Request, onRestore: (id: string) => void, { every = MIRROR_EVERY_MS, setTimer = (f: () => void, ms: number) => setInterval(f, ms) as unknown as number } = {}) {
  let last = '', running: Promise<void> = Promise.resolve();
  const once = async (force: boolean) => {
    const keys = collect(store), text = JSON.stringify(keys);
    if (!force && text === last) return;
    try {
      const r = await request('browser-state-save', { keys, applied: store.getItem(APPLIED_KEY) });
      if (r?.saved === false && r.restorePending) onRestore(r.restorePending); else last = text;
    } catch { /* hub not reachable: tried again next time */ }
  };
  /** One save at a time: a push waits for the one running. */
  const push = (force = false) => (running = running.then(() => once(force)));
  const timer = setTimer(() => void push(), every);
  void push();
  return { push, timer };
}

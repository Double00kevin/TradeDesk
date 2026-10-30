// What the desk's rules read beyond a market's own state (feat/rules-inputs-final; docs/DEFINITIONS.md#rules-inputs-final):
//  - AlertOrderFeeds (B1): the alert engine's own subscription to a market's per-order MBO feed (server/desk/order-feed.mjs),
//    a local OrderMirror fed by the same flush as browser windows. Kept while an alert reads it; released after RELEASE_MS.
//  - ServerStudyModules (B2): the trusted study modules of runtime/tools loaded in the hub too (src/core/runtime-studies.mjs),
//    so server alerts and saved rules see the same module studies as the chart. Untrusted modules are never run here.
//  - sourceChecker (B5): which source ids are registered on this desk.

import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { OrderMirror } from '../../src/core/orderfeed.mjs';
import { loadStudyModule, unregisterTool } from '../../src/core/runtime-studies.mjs';
import { catalog, catalogRevision } from '../catalog.mjs';

export const RELEASE_MS = 120000;
export const BUILTIN_SOURCES = ['rithmic', 'sim', 'schwab', 'alpaca'];

/** A source-id check for a desk: built-in sources and registered adapters (DEFINITIONS B5). */
export function sourceChecker(desk) {
  return id => typeof id === 'string' && (BUILTIN_SOURCES.includes(id) || Boolean(desk.adapters?.has(id) && desk.sources?.has(id)));
}

export class AlertOrderFeeds {
  /** @param {any} desk the DeskService (markets, orderSubs, orderFeedFor) */
  constructor(desk, { now = () => Date.now() } = {}) { this.desk = desk; this.now = now; this.subs = new Map(); }
  /**
   * The market's order feed as an OrderMirror (subscribing now when needed), or null when the market has no MBO book (the
   * feed would hold no orders: values would read 0 instead of unknown).
   */
  mirror(id) {
    const market = this.desk.markets.get(id);
    if (!market || market.mbo?.state !== 'ready') return null;
    let sub = this.subs.get(id);
    if (sub && (sub.gone || !this.desk.orderSubs.get(id)?.has(sub))) { this.drop(id); sub = null; }
    if (!sub) {
      const mirror = new OrderMirror();
      sub = { local: true, mirror, wanted: 0, gone: false, orders: new Set([id]), orderStale: false,
        send(m) { if (!m || m.t !== 'orders' || m.id !== id) return; if (m.gone) { sub.gone = true; return; } if (m.reset) mirror.reset(m); else mirror.append(m.rows || [], m.through); },
        ws: { bufferedAmount: 0, send(text) { sub.send(JSON.parse(text)); } } };
      let set = this.desk.orderSubs.get(id); if (!set) this.desk.orderSubs.set(id, set = new Set()); set.add(sub);
      sub.send({ t: 'orders', id, reset: true, ...this.desk.orderFeedFor(market).snapshot() });
      this.subs.set(id, sub);
    }
    sub.wanted = this.now();
    return sub.mirror;
  }
  /** Release subscriptions no alert has read for RELEASE_MS (a feed with no other subscriber stops). */
  sweep() { const t = this.now(); for (const [id, sub] of this.subs) if (t - sub.wanted > RELEASE_MS || sub.gone) this.drop(id); }
  drop(id) {
    const sub = this.subs.get(id); this.subs.delete(id); if (!sub) return;
    const set = this.desk.orderSubs.get(id); if (!set) return;
    set.delete(sub); if (!set.size) { this.desk.orderSubs.delete(id); const m = this.desk.markets.get(id); if (m) m.orderFeed = null; }
  }
}

export class ServerStudyModules {
  /** @param {string} root the tools folder (runtime/tools) */
  constructor(root, { importer = url => import(url), onChange = () => {} } = {}) { this.root = root; this.importer = importer; this.onChange = onChange; this.loaded = new Map(); this.revision = null; this.report = []; this.running = null; }
  /** Bring the registered modules in line with the catalog (only when its revision changed, unless forced). */
  refresh(force = false) {
    const run = async () => {
      const rev = await catalogRevision(this.root).catch(() => null);
      if (!force && rev !== null && rev === this.revision) return this.report;
      this.revision = rev;
      let list = [];
      try { list = (await catalog(this.root)).tools.filter(m => m.kind === 'study'); } catch (e) { console.warn('[studies] catalog unavailable: ' + e.message); return this.report; }
      for (const [tool, st] of [...this.loaded]) if (!list.some(m => m.id === tool && m.sha256 === st.sha)) { unregisterTool(tool); this.loaded.delete(tool); }
      for (const m of list) {
        if (this.loaded.has(m.id)) continue;
        if (m.trust === 'untrusted') { this.loaded.set(m.id, { tool: m.id, sha: m.sha256, state: 'refused', ids: [], errors: ['study modules must be installed trusted (never run in the hub otherwise)'] }); continue; }
        try {
          const mod = await this.importer(pathToFileURL(join(this.root, m.id, 'bundle.js')).href + '?sha=' + m.sha256);
          const r = loadStudyModule(m.id, m.version, mod);
          this.loaded.set(m.id, { tool: m.id, sha: m.sha256, state: r.ids.length ? 'registered' : 'failed', ids: r.ids, errors: r.errors });
          if (r.errors.length) console.warn('[studies] ' + m.id + ': ' + r.errors.join('; '));
        } catch (e) { this.loaded.set(m.id, { tool: m.id, sha: m.sha256, state: 'failed', ids: [], errors: [e.message] }); console.warn('[studies] ' + m.id + ' not loaded: ' + e.message); }
      }
      this.report = [...this.loaded.values()].map(x => ({ ...x }));
      try { this.onChange(this.report); } catch (e) { console.warn('[studies] ' + e.message); }
      return this.report;
    };
    const p = (this.running || Promise.resolve()).then(run, run); this.running = p.catch(() => {}); return p;
  }
}

// Read-only final-acceptance hook (docs/ACCEPTANCE.md; scripts/acceptance/*). Installed ONLY when the desk page is opened
// with the URL flag `?acceptance=1`; otherwise this module does nothing at all. It never changes desk state: it reads the
// stores, the panels' last draws and their inspection data, and measures the page (frame times per window, long tasks,
// input latency through the Event Timing API, live data latency from a print's receive time to a completed panel draw,
// JS heap). Every function returns plain JSON-safe values. Panels are opened and driven by the harness through the
// desk's own automation handle (window.tradedesk) and real input, never through this hook.

type Win = Window & typeof globalThis;
type WinRec = { win: Win; index: number; frames: number[]; lastTs: number | null; long: { start: number; duration: number }[]; events: { name: string; duration: number; id: number }[]; inputs: number; observers: PerformanceObserver[]; raf: number; closed: boolean };
type LatencyWait = { id: string; version: number; receiveUs: number; at: number };

const enabled = (() => { try { return new URLSearchParams(location.search).get('acceptance') === '1'; } catch { return false; } })();
const CAP = 200_000; // samples kept per series (oldest dropped)
const push = (a: number[] | any[], v: any) => { a.push(v); if (a.length > CAP) a.splice(0, a.length - CAP); };

function td(): any { return (window as any).tradedesk || {}; }
function parse(v: string) { const s = v.trim(); if ((s.startsWith('{') || s.startsWith('[')) && s.length < 2_000_000) { try { return JSON.parse(s); } catch { return v; } } return v; }

if (enabled) {
  const wins: WinRec[] = [];
  const latency: number[] = [], latencyWaits: LatencyWait[] = [];
  let latencyDropped = 0, since = performance.now();

  const watchWindow = (win: Win) => {
    if (wins.some(w => w.win === win)) return;
    const rec: WinRec = { win, index: wins.length, frames: [], lastTs: null, long: [], events: [], inputs: 0, observers: [], raf: 0, closed: false };
    wins.push(rec);
    const loop = (ts: number) => {
      if (rec.closed) return;
      if (rec.lastTs != null) push(rec.frames, ts - rec.lastTs);
      rec.lastTs = ts;
      try { rec.raf = win.requestAnimationFrame(loop); } catch { rec.closed = true; }
    };
    try { rec.raf = win.requestAnimationFrame(loop); } catch { rec.closed = true; }
    // A hidden window draws nothing: the gap after it becomes visible again is not a frame.
    try { win.document.addEventListener('visibilitychange', () => { rec.lastTs = null; }); } catch { /* closing */ }
    const PO = (win as any).PerformanceObserver as typeof PerformanceObserver | undefined;
    if (PO) {
      try { const o = new PO(list => { for (const e of list.getEntries()) push(rec.long, { start: e.startTime, duration: e.duration }); }); o.observe({ type: 'longtask', buffered: false } as any); rec.observers.push(o); } catch { /* unsupported */ }
      try {
        const o = new PO(list => { for (const e of list.getEntries() as any[]) if (e.interactionId) push(rec.events, { name: e.name, duration: e.duration, id: e.interactionId }); });
        o.observe({ type: 'event', durationThreshold: 16, buffered: false } as any); rec.observers.push(o);
      } catch { /* unsupported */ }
    }
    // Interactions counted directly: the Event Timing API reports only those of 16 ms or more (the rest are ≤ 16 ms).
    for (const type of ['pointerdown', 'keydown'] as const) try { win.addEventListener(type, () => { rec.inputs++; }, { capture: true, passive: true } as any); } catch { /* closing */ }
  };
  const windowsNow = () => {
    const ws = td().workspace, out = new Set<Win>([window as Win]);
    if (ws?.hosts) for (const host of ws.hosts.values()) { const w = host?.element?.ownerDocument?.defaultView; if (w && !w.closed) out.add(w); }
    return [...out];
  };
  const scan = () => {
    for (const w of windowsNow()) watchWindow(w);
    for (const r of wins) { let c = true; try { c = r.win.closed; } catch { c = true; } if (c && !r.closed) { r.closed = true; for (const o of r.observers) try { o.disconnect(); } catch { /* gone */ } } }
  };
  watchWindow(window as Win);
  window.setInterval(scan, 500);

  // Live data latency: a tick for a live market carrying print receive times (meta rows [index, aggressorId, passiveId,
  // receiveUs, condition]) waits until a panel showing that market completes a draw of the store version that holds it.
  const attachLatency = () => {
    const conn = td().conn, stores = td().stores; if (!conn || !stores) return false;
    conn.on((m: any) => {
      if (m?.t !== 'tick' || typeof m.id !== 'string' || m.id.startsWith('replay-') || !Array.isArray(m.meta) || !m.meta.length) return;
      const store = stores.stores.get(m.id); if (!store || !Number.isInteger(m.from)) return;
      // Only prints appended by this tick (index ≥ its `from`): rows merged earlier in the tape (trade-history back-fill)
      // carry their original receive times and are not live latency.
      let newest = 0; for (const row of m.meta) if (Number(row[0]) >= m.from && Number(row[3]) > newest) newest = Number(row[3]);
      if (!(newest > 0)) return;
      latencyWaits.push({ id: m.id, version: store.version, receiveUs: newest, at: performance.now() });
      if (latencyWaits.length > 5000) { latencyWaits.shift(); latencyDropped++; }
    });
    return true;
  };
  if (!attachLatency()) { const t = window.setInterval(() => { if (attachLatency()) window.clearInterval(t); }, 100); }
  const settleLatency = () => {
    if (!latencyWaits.length) return;
    const ws = td().workspace; if (!ws?.panels) return;
    const draws: { id: string; version: number; at: number }[] = [];
    for (const p of ws.panels.values()) {
      let st: any = null, r: any = null; try { st = p.state?.(); r = p.rendered?.(); } catch { continue; }
      if (st?.marketId && r) draws.push({ id: st.marketId, version: r.version, at: r.at });
    }
    for (let i = latencyWaits.length - 1; i >= 0; i--) {
      const w = latencyWaits[i];
      const d = draws.filter(x => x.id === w.id && x.version >= w.version && x.at >= w.at).sort((a, b) => a.at - b.at)[0];
      if (d) { push(latency, performance.timeOrigin + d.at - w.receiveUs / 1000); latencyWaits.splice(i, 1); } // ms
      else if (performance.now() - w.at > 10_000) { latencyWaits.splice(i, 1); latencyDropped++; } // no panel drew it (not shown)
    }
  };
  window.setInterval(settleLatency, 50);

  const pct = (xs: number[], p: number) => { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.max(0, Math.ceil(p / 100 * s.length) - 1))]; };
  const panelData = (el: Element) => {
    const out: Record<string, any> = {};
    el.querySelectorAll('*').forEach(n => {
      const ds = (n as HTMLElement).dataset; if (!ds) return;
      for (const k of Object.keys(ds)) { if (k === 'panelId' || k === 'panelKind') continue; const v = ds[k]; if (v == null || v === '') continue; if (!(k in out)) out[k] = parse(v); }
    });
    return out;
  };

  const api = {
    version: 1,
    enabled: true,
    /** True once the desk's server link is open and its first hello arrived. */
    ready: () => Boolean(td().conn?.state === 'open' && td().conn?.hello),
    hello: () => { const h = td().conn?.hello; return h ? { settings: h.settings, status: { sources: h.status?.sources } } : null; },
    status: () => td().stores?.status ?? null,
    windows: () => { scan(); return wins.map(r => { let title = '', w = 0, hgt = 0, closed = r.closed; try { title = r.win.document.title; w = r.win.innerWidth; hgt = r.win.innerHeight; closed = r.win.closed; } catch { closed = true; } return { index: r.index, title, width: w, height: hgt, closed, main: r.win === window }; }); },
    /** Every workspace panel: id, kind, market, link, window, last completed draw and its inspection data (data-* attributes). */
    panels: (withData = true) => {
      const ws = td().workspace; if (!ws?.hosts) return [];
      scan();
      const out: any[] = [];
      for (const [id, host] of ws.hosts) {
        const p = host.panel; let st: any = null, r: any = null; try { st = p?.state?.(); r = p?.rendered?.() ?? null; } catch { /* panel rebuilding */ }
        const el: HTMLElement = host.element, win = el?.ownerDocument?.defaultView;
        const rec = wins.find(x => x.win === win);
        out.push({ id, kind: host.kind, marketId: st?.marketId ?? null, link: st?.link ?? null, window: rec ? rec.index : null, visible: Boolean(el && el.offsetWidth > 0 && el.offsetHeight > 0),
          size: el ? { w: el.offsetWidth, h: el.offsetHeight } : null, rendered: r, health: (() => { try { return host.health?.(); } catch { return null; } })(),
          config: st?.config ? { spec: st.config.spec, style: st.config.style, profiles: st.config.profiles?.map((x: any) => x.column), panes: st.config.panes?.map((x: any) => x.study), stats: st.config.stats } : null,
          readout: withData ? (el?.querySelector('.readout')?.textContent ?? null) : undefined,
          data: withData && el ? panelData(el) : undefined });
      }
      return out;
    },
    /** Every market store the page holds (what panels draw from). */
    stores: () => {
      const s = td().stores; if (!s?.stores) return [];
      return [...s.stores.values()].map((m: any) => ({ id: m.id, ready: m.ready, source: m.source, symbol: m.inst?.symbol ?? null, exchange: m.inst?.exchange ?? null, tickSize: m.inst?.tickSize ?? null,
        replayAt: m.replayAt, tapeLength: m.tape?.length ?? 0, session: { ...m.session }, sessionStart: m.sessionStart, last: m.last, bbo: { ...m.bbo }, bookState: m.bookState, mboState: m.mboState, history: m.history, version: m.version, gaps: m.gaps }));
    },
    /** Order-independent digest of the store's tape rows with time ≥ fromUs (cancelled rows left out) — same formula as scripts/acceptance/lib/expect.mjs tapeDigest. */
    tapeDigest: (id: string, fromUs = -Infinity) => {
      const m = td().stores?.stores.get(id); if (!m) return null; const t = m.tape;
      let n = 0, volume = 0, buy = 0, sell = 0, sumT = 0n, sumP = 0n, mix = 0n;
      for (let i = 0; i < t.length; i++) {
        if (t.time[i] < fromUs || (t.flags[i] & 8)) continue;
        const tt = BigInt(Math.round(t.time[i])), k = BigInt(t.tick[i]), sz = BigInt(t.size[i]), d = BigInt(t.side[i]);
        n++; volume += t.size[i]; if (t.side[i] > 0) buy += t.size[i]; else if (t.side[i] < 0) sell += t.size[i];
        sumT += tt; sumP += k * sz; mix += (tt % 1000003n) * (k % 10007n + 1n) * (sz + 3n) * (d + 2n);
      }
      return { n, volume, buy, sell, sumT: String(sumT), sumP: String(sumP), mix: String(mix) };
    },
    /** Raw tape rows [time, tick, size, side, flags] from index `from` (at most 5,000), for diagnosing a difference. */
    tapeRows: (id: string, from = 0, count = 1000) => {
      const m = td().stores?.stores.get(id); if (!m) return null; const t = m.tape, out: number[][] = [];
      for (let i = Math.max(0, from); i < Math.min(t.length, from + Math.min(5000, count)); i++) out.push([t.time[i], t.tick[i], t.size[i], t.side[i], t.flags[i]]);
      return out;
    },
    metrics: {
      /** Forget every sample (start of a measured interval). */
      reset: () => { for (const r of wins) { r.frames.length = 0; r.long.length = 0; r.events.length = 0; r.inputs = 0; r.lastTs = null; } latency.length = 0; latencyDropped = 0; since = performance.now(); },
      /** Samples since the last reset, per window, plus live data latency and the main window's JS heap. */
      snapshot: (raw = false) => {
        scan();
        const elapsedMs = performance.now() - since;
        const windows = wins.map(r => {
          const f = r.frames, durations = r.events.map(e => e.duration);
          // Interactions below the API's 16 ms floor are not reported: counted as 16 ms (an upper bound) to fill the distribution.
          const interactions = new Set(r.events.map(e => e.id)).size, filled = [...new Map(r.events.map(e => [e.id, e.duration])).values()];
          while (filled.length < r.inputs) filled.push(16);
          return { index: r.index, main: r.win === window, closed: r.closed, frames: f.length, frameP50: pct(f, 50), frameP95: pct(f, 95), frameP99: pct(f, 99), frameMax: f.length ? Math.max(...f) : null,
            longTasks: r.long.length, longOver200: r.long.filter(x => x.duration > 200).length, longMax: r.long.length ? Math.max(...r.long.map(x => x.duration)) : null,
            inputs: r.inputs, interactionsOver16: interactions, inputP95: pct(filled, 95), inputP99: pct(filled, 99), inputMax: durations.length ? Math.max(...durations) : null,
            ...(raw ? { frameSamples: [...f], longSamples: [...r.long], eventSamples: [...r.events] } : {}) };
        });
        const mem = (performance as any).memory;
        return { elapsedMs, windows, dataLatency: { n: latency.length, p50: pct(latency, 50), p95: pct(latency, 95), p99: pct(latency, 99), max: latency.length ? Math.max(...latency) : null, pending: latencyWaits.length, dropped: latencyDropped, ...(raw ? { samples: [...latency] } : {}) },
          heap: mem ? { used: mem.usedJSHeapSize, total: mem.totalJSHeapSize, limit: mem.jsHeapSizeLimit } : null };
      },
    },
  };
  (window as any).__tdAcceptance = Object.freeze(api);
}

export {};

// Read-only final-acceptance hook (archive/process-2026-11/ACCEPTANCE.md; archive/process-2026-11/acceptance-robot/scripts/*). Installed ONLY when the desk page is opened
// with the URL flag `?acceptance=1`; otherwise this module does nothing at all. It never changes desk state: it reads the
// stores, the panels' last draws and their inspection data, and measures the page (frame times per window, long tasks,
// input latency through the Event Timing API, live data latency from a print's receive time to a completed panel draw,
// JS heap). Every function returns plain JSON-safe values. Panels are opened and driven by the harness through the
// desk's own automation handle (window.tradedesk) and real input, never through this hook.

import { regimeOf, regimeDisplayOf } from './chart/heat-derived';
import { regimeDisplayText } from '../core/regime.mjs';
import { domClockUs } from './dom';

type Win = Window & typeof globalThis;
type WinRec = { win: Win; index: number; frames: number[]; lastTs: number | null; long: { start: number; duration: number }[]; events: { name: string; duration: number; id: number }[]; inputs: number; observers: PerformanceObserver[]; raf: number; closed: boolean; hiddenMs: number; hiddenSince: number | null };
type LatencyWait = { id: string; version: number; receiveUs: number; at: number };
/** A slow live-latency sample kept whole: [market id, print receive time from the source line (µs), draw (epoch ms), tick arrival in the page (epoch ms)]. */
type SlowRow = [string, number, number, number];

const enabled = (() => { try { return new URLSearchParams(location.search).get('acceptance') === '1'; } catch { return false; } })();
const CAP = 200_000; // samples kept per series (oldest dropped)
// Live samples above this (source line → draw) are also kept whole (SlowRow), so the harness can take the part before the hub
// received the line out of them (archive/process-2026-11/acceptance-robot/scripts/lib/measure.mjs, from the recording's own receive times).
const SLOW_MS = 100;
const push = (a: number[] | any[], v: any) => { a.push(v); if (a.length > CAP) a.splice(0, a.length - CAP); };

function td(): any { return (window as any).tradedesk || {}; }
function parse(v: string) { const s = v.trim(); if ((s.startsWith('{') || s.startsWith('[')) && s.length < 2_000_000) { try { return JSON.parse(s); } catch { return v; } } return v; }

if (enabled) {
  const wins: WinRec[] = [];
  const latency: number[] = [], pageLatency: number[] = [], slow: SlowRow[] = [], latencyWaits: LatencyWait[] = [];
  let latencyDropped = 0, since = performance.now();

  const watchWindow = (win: Win) => {
    if (wins.some(w => w.win === win)) return;
    const rec: WinRec = { win, index: wins.length, frames: [], lastTs: null, long: [], events: [], inputs: 0, observers: [], raf: 0, closed: false, hiddenMs: 0, hiddenSince: null };
    try { if (win.document.visibilityState === 'hidden') rec.hiddenSince = performance.now(); } catch { /* closing */ }
    wins.push(rec);
    const loop = (ts: number) => {
      if (rec.closed) return;
      if (rec.lastTs != null) push(rec.frames, ts - rec.lastTs);
      rec.lastTs = ts;
      try { rec.raf = win.requestAnimationFrame(loop); } catch { rec.closed = true; }
    };
    try { rec.raf = win.requestAnimationFrame(loop); } catch { rec.closed = true; }
    // A hidden window draws nothing: the gap after it becomes visible again is not a frame.
    // Hidden time (minimised, or occluded: Chrome reports a fully covered window as hidden) is counted so the judge can leave
    // those minutes out of the visible-window budgets (DEFINITIONS: frame time per visible window).
    try {
      win.document.addEventListener('visibilitychange', () => {
        rec.lastTs = null; const now = performance.now();
        if (win.document.visibilityState === 'hidden') { if (rec.hiddenSince == null) rec.hiddenSince = now; }
        else if (rec.hiddenSince != null) { rec.hiddenMs += now - rec.hiddenSince; rec.hiddenSince = null; }
      });
    } catch { /* closing */ }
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
      if (d) {
        // Epoch time of the draw from the wall clock now (performance.timeOrigin + now drifts from the system clock over a long
        // run; the source line's receive time and the hub's recorder use the system clock).
        const nowMs = Date.now(), perfNow = performance.now(), drawMs = nowMs - (perfNow - d.at), ms = drawMs - w.receiveUs / 1000;
        push(latency, ms); push(pageLatency, d.at - w.at); // page: the tick's arrival in this window → the completed draw
        if (ms > SLOW_MS) push(slow, [w.id, w.receiveUs, drawMs, nowMs - (perfNow - w.at)]);
        latencyWaits.splice(i, 1);
      }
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
    /** Order-independent digest of the store's tape rows with time ≥ fromUs (cancelled rows left out) — same formula as tests/helpers/independent/expect.mjs tapeDigest. */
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
    /**
     * Heat column `back` places before the newest of the store's fine (250 ms) or coarse (2 s) series, decoded from its
     * keyframe / delta encoding to every level it holds: { t ms, levels [[tick, bid, ask]…], e, s, m, i, count, firstT }.
     * What the heatmap, book speed / spread panes and liquidity flow draw from (acceptance/flow F12 rows).
     */
    heat: (id: string, which: 'fine' | 'coarse' = 'fine', back = 0) => {
      const m = td().stores?.stores.get(id); if (!m) return null;
      const cols: any[] = which === 'coarse' ? m.coarse : m.fine, j = cols.length - 1 - Math.max(0, back); if (j < 0) return { count: cols.length, column: null };
      let k = j; while (k > 0 && !cols[k].k) k--;
      const lv = new Map<number, [number, number]>();
      for (let i = k; i <= j; i++) { const c = cols[i]; if (c.k) lv.clear(); for (let x = 0; x < c.r.length; x += 3) { if (c.r[x + 1] === 0 && c.r[x + 2] === 0) lv.delete(c.r[x]); else lv.set(c.r[x], [c.r[x + 1], c.r[x + 2]]); } }
      const c = cols[j];
      return { count: cols.length, firstT: cols[0]?.t ?? null, column: { t: c.t, e: c.e ?? null, s: c.s ?? null, m: c.m ?? null, i: c.i ?? 0, levels: [...lv].sort((a, b) => a[0] - b[0]).map(([t, [b, a]]) => [t, b, a]) } };
    },
    /** Times (ms) of the store's heat columns of one series (fine / coarse), oldest first. */
    heatTimes: (id: string, which: 'fine' | 'coarse' = 'fine') => { const m = td().stores?.stores.get(id); if (!m) return null; return (which === 'coarse' ? m.coarse : m.fine).map((c: any) => c.t); },
    /** The hub's order-flow signals the store holds (what the MBO panel, DOM Signals column and chart markers show). */
    /** The price marks of a chart panel's library studies (read-only: Chart.studyMarks; e.g. TD Pace events), or null for another panel. */
    /**
     * The market's TD Regime minutes as the chart's regime strip draws them (heat-derived.ts regimeOf, the chart's shared result):
     * per completed minute start (ms), status, the minute's depth / updates per second / range and the ratios d / u / v with the
     * class and regime (acceptance/looks E20: the desk's d / u / v beside the harness's). `pending` while still catching up.
     * `regime` / a minute's `regime`: the CURRENT regime (none after a gap or session start until confirmed again; td-regime v2);
     * `lastConfirmed`: the last confirmed one (history); `display`: the readout's state (CURRENT / STALE / MARKET CLOSED / …).
     */
    regime: (id: string, last = 30) => {
      const m = td().stores?.stores.get(id); if (!m) return null;
      const r: any = regimeOf(m);
      // The readout's display state at the market's data clock (the DOM's: replay position / hub replay clock, live now).
      const rp = id.startsWith('replay-') ? (td().stores?.status?.replays || []).find((x: any) => x.group === id.split('|')[0]) : null;
      const ds: any = regimeDisplayOf(m, domClockUs(id, m.replayAt?.clockUs, rp?.clockUs, Date.now()) / 1000, r);
      return { pending: Boolean(r.pending), regime: r.regime ?? null, lastConfirmed: r.lastConfirmed ?? null, lastConfirmedAt: r.lastConfirmedAt ?? null, provisional: r.provisional ?? null, mode: r.mode ?? null, gaps: (r.gaps || []).slice(-20),
        display: { state: ds.state, regime: ds.regime, market: ds.market, ageMs: ds.ageMs, lastConfirmed: ds.lastConfirmed, lastConfirmedAt: ds.lastConfirmedAt, text: regimeDisplayText(ds) },
        minutes: (r.minutes || []).slice(-Math.max(1, last)).map((x: any) => ({ start: x.start, status: x.status, depth: x.depth, u: x.u, range: x.range, d: x.d, uRatio: x.uRatio, v: x.v, cls: x.cls, regime: x.regime, lastConfirmed: x.lastConfirmed, restart: x.restart })) };
    },
    studyMarks: (panelId: string) => { const p: any = td().workspace?.hosts?.get(panelId)?.panel; try { return p?.studyMarks ? JSON.parse(JSON.stringify(p.studyMarks())) : null; } catch { return null; } },
    signals: (id: string) => { const m = td().stores?.stores.get(id); if (!m) return null; return [...m.signals.values()].map((s: any) => ({ id: s.id, kind: s.kind, time: s.time, at: s.at ?? null, tick: s.tick, side: s.side, size: s.size, hist: s.hist ?? null, histGap: s.histGap ?? null, detail: s.detail, withdrawn: s.withdrawn ?? null })); },
    /** The store's books: MBP levels [tick, size, orders] best first, MBO level totals [tick, size, orders], BBO, states. */
    book: (id: string) => {
      const m = td().stores?.stores.get(id); if (!m) return null;
      const side = (sz: Map<number, number>, n: Map<number, number>, desc: boolean) => [...sz].sort((a, b) => desc ? b[0] - a[0] : a[0] - b[0]).map(([t, s]) => [t, s, n.get(t) || 0]);
      return { bids: side(m.bids, m.bidsN, true), asks: side(m.asks, m.asksN, false), mboBids: side(m.mboBid, m.mboBidN, true), mboAsks: side(m.mboAsk, m.mboAskN, false), bbo: { ...m.bbo }, bookState: m.bookState, mboState: m.mboState };
    },
    metrics: {
      /** Forget every sample (start of a measured interval). */
      reset: () => { for (const r of wins) { r.frames.length = 0; r.long.length = 0; r.events.length = 0; r.inputs = 0; r.lastTs = null; r.hiddenMs = 0; if (r.hiddenSince != null) r.hiddenSince = performance.now(); } latency.length = 0; pageLatency.length = 0; slow.length = 0; latencyDropped = 0; since = performance.now(); },
      /** Samples since the last reset, per window, plus live data latency and the main window's JS heap. */
      snapshot: (raw = false) => {
        scan();
        const elapsedMs = performance.now() - since;
        const windows = wins.map(r => {
          const f = r.frames, durations = r.events.map(e => e.duration);
          // Interactions below the API's 16 ms floor are not reported: counted as 16 ms (an upper bound) to fill the distribution.
          const interactions = new Set(r.events.map(e => e.id)).size, filled = [...new Map(r.events.map(e => [e.id, e.duration])).values()];
          while (filled.length < r.inputs) filled.push(16);
          const hiddenMs = Math.round(r.hiddenMs + (r.hiddenSince != null ? performance.now() - r.hiddenSince : 0));
          return { index: r.index, main: r.win === window, closed: r.closed, hiddenMs, frames: f.length, frameP50: pct(f, 50), frameP95: pct(f, 95), frameP99: pct(f, 99), frameMax: f.length ? Math.max(...f) : null,
            longTasks: r.long.length, longOver200: r.long.filter(x => x.duration > 200).length, longMax: r.long.length ? Math.max(...r.long.map(x => x.duration)) : null,
            inputs: r.inputs, interactionsOver16: interactions, inputP95: pct(filled, 95), inputP99: pct(filled, 99), inputMax: durations.length ? Math.max(...durations) : null,
            ...(raw ? { frameSamples: [...f], longSamples: [...r.long], eventSamples: [...r.events] } : {}) };
        });
        const mem = (performance as any).memory;
        // dataLatency: source line receive time (T field 10 — for Rithmic the Rithmic system's own time stamp, not this PC's) →
        // completed draw; page: the tick's arrival in the page → completed draw; slow: the samples over SLOW_MS kept whole;
        // dropped: ticks no panel drew within 10 s (not in the samples).
        return { elapsedMs, windows, dataLatency: { n: latency.length, p50: pct(latency, 50), p95: pct(latency, 95), p99: pct(latency, 99), max: latency.length ? Math.max(...latency) : null, pending: latencyWaits.length, dropped: latencyDropped, slowMs: SLOW_MS,
          page: { n: pageLatency.length, p95: pct(pageLatency, 95), p99: pct(pageLatency, 99), max: pageLatency.length ? Math.max(...pageLatency) : null, ...(raw ? { samples: [...pageLatency] } : {}) },
          ...(raw ? { samples: [...latency], slow: slow.map(r => [...r]) } : {}) },
          heap: mem ? { used: mem.usedJSHeapSize, total: mem.totalJSHeapSize, limit: mem.jsHeapSizeLimit } : null };
      },
    },
  };
  (window as any).__tdAcceptance = Object.freeze(api);
}

export {};

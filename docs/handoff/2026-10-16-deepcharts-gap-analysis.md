# TradeDesk vs DeepCharts — architectural gap analysis

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** delivered; item 1 (3b + 1b) was then specified and measured (see "Later updates")

**Request:** compare the local workspace with DeepCharts on (1) the data pipeline against a quoted "0.015–0.017 s MBO processing path", (2) multi-threading and rendering, (3) database and caching, and give a blunt, action-oriented breakdown naming files to refactor.

**Method:** read the product path (`scripts/rithmic_bridge`, `server/desk`, `src/core`, `src/desk`, `docs/LIVE_PROTOCOL.md`, `STATUS.md`); web research for DeepCharts (no DeepCharts binary is available locally, so REA could not be used). Read-only; no code changed.

## Later updates (after this analysis)

- P0 measurement (`docs/handoff/2026-10-16-p0-seek-measurement.md`) showed the binary format could remove at most ~14–17% of the 58 s seek, below the 20–35% estimated in the item-1 spec. Heat sampling (35%) and history merges (21%) dominate the seek; neither was listed below.
- P0 also found that replay sweep signals depend on wall-clock timing (`server/desk/signals.mjs:90`, `:145`).

## First: the benchmark doesn't exist

The "0.015–0.017 s MBO processing path" could not be found anywhere. The only DeepCharts speed figure is a homepage stat, **"+0.015s Refresh Rate, Behind Candlesticks"**. It has no stated method, it isn't described as MBO processing, and nobody has tested it independently. "0.017" doesn't appear at all. Treat it as marketing, not a target to engineer against.

What DeepCharts does publish:

- **Developer:** Volumetrica Trading S.R.L. (Italy); ACFV Tech Solutions FZ-LLC (Dubai) markets and distributes it. It is the rebranded VolSys/Volumetrica line; dxFeed is the main feed partner.
- **Stack:** most likely C# on .NET Framework 4.8 (the install help asks for ".Net framework 4.8 or later"), Windows-only desktop, plus a separate browser client (deepcharts.app / DeepGamma Web, on dxFeed).
- **Feeds:** Rithmic (MBO and MBP; RAPI called the recommended protocol) and dxFeed (MBO with Level 2). R|Trader Pro plug-in mode is supported — the same path TradeDesk uses; their notes tell users to set the R|Trader Pro Quotes and Order Book performance sliders to "No Max". DeepCharts and DeepDOM share the "Volumetrica Bridge"; its internals are not published.
- **MBO history:** stored locally while the platform runs; it cannot be downloaded or backfilled from the provider.
- **Local database:** has a "Migrate / Compress" tool claiming up to 90% size reduction and faster startup. Engine and file format are not published.
- **Server-side history:** "MBO Replay: 2 weeks and counting" and "up to 24h of historical dom data"; tick replay of any session from yesterday or earlier; 400× replay speed (v15).
- **System requirements:** 8 GB RAM minimum, 16 GB recommended with DeepCharts + DeepDOM; ≥ 20 Mbps. CPU/GPU minimums not published.
- **Not published:** rendering technology, GPU use, threading, frame rates, throttling. Changelogs only say "performance enhancement" with no metrics.

Main sources: deepcharts.com (homepage, `/changelog/deepdom-beta`, `/changelog/v15.6`, `/changelog/v16`, `/pricing/deepdom`, `/features/deepdom`, `/terms-and-conditions`, help center), optimusfutures.com, dxfeed.com, intercom.help (Aquafutures FAQ), propfirmmap.com. All vendor or partner material; no independent benchmark exists.

## Where TradeDesk actually stands

Own measurement (`STATUS.md:40`): 12 CME instruments, 6 charts and 3 child windows over 60 minutes. Frame p95 was 6.5–11 ms, the longest task 148 ms, and there were zero gaps. **The live display path is not the weak spot.** The measured problems are replay and seek speed:

- Forward seek plus delivery took 57.3 s.
- A cold draw took 63.5 s; a warmed one took 15.4–15.9 s.

Both are in `STATUS.md:44-48`. The list below is ordered by that evidence, not by how impressive each fix sounds.

**Structural observations:**

- An in-process C# app has no IPC hop. TradeDesk's live path has four serialization steps, three of them JSON text:
  1. SDK callback, built into JSON text in C#
  2. stdout pipe, then `JSON.parse` in Node (`server/desk/bridge.mjs:71`)
  3. batched for 50 ms, then `JSON.stringify` per market for the WebSocket (`server/desk/service.mjs:27`, `:564`)
  4. `JSON.parse` again in the browser (`src/desk/net.ts:26`)
- The `FLUSH_MS = 50` batching window is the real display-latency floor, about 3× DeepCharts' advertised 15 ms. Lowering it is easy, but it only pays off after items 2 and 3 below; until then it just triples per-frame work.
- Pop-outs reuse the main window's stores (`src/desk/net.ts:1`), so **every chart in every window renders on one browser main thread**. This is the main structural limit compared with a native app.

## 1. Data pipeline

| # | File | Problem | Fix |
|---|---|---|---|
| 1a | `server/desk/recorder.mjs:123` | Every live line is parsed from bridge text, then **re-stringified** for the recorder: a second serialization on the hottest path. | Pass the raw bridge text through to the recorder: write `'[' + receiveUs + ',' + rawText.slice(1)`. |
| 1b | `server/desk/recorder.mjs:206` | Replay is gunzip plus `JSON.parse` per line on the main event loop. | Move replay decoding into `worker_threads` and add a binary segment format. (P0 later showed this is ~19% of the seek, not the main cost.) |
| 1c | `server/desk/service.mjs:129-134` | One event loop runs bridge ingest, the market engine, alerts every 250 ms, GEX every 2 s, recorder flushes, replay sessions and WebSocket fan-out. | Run replay sessions and GEX in workers first. Live ingest can stay where it is; it measures fine. |
| 1d | `src/core/book.mjs:106` | Each MBO event allocates a new order object (GC pressure in bursts). `level()` (`book.mjs:131`) scans every order and sorts. `bestBid`/`bestAsk` (`book.mjs:37`) scan every level. | Mutate orders in place. Keep a FIFO list of orders per price level for queue position. Use a dense typed-array book around the current price; ticks are already integers. |
| 1e | `scripts/rithmic_bridge/Output.cs:18` | `MarketDataLimit = 4,000,000` queued lines is hundreds of MB before shedding starts, so GAP recovery kicks in very late. | Cap by bytes (around 64 MB). |
| 1f | `scripts/rithmic_bridge/Worker.cs:28` | Every callback takes a lock and concatenates a key string twice. | Minor: use a `ConcurrentDictionary` keyed once. The C# bridge is sub-millisecond and **not** a bottleneck; don't rewrite it. |

## 2. Threading and rendering

| # | File | Problem | Fix |
|---|---|---|---|
| 2a | `src/desk/chart/chart.ts:445-488` | The heatmap is repainted from scratch on every dirty frame, and a frame is dirty whenever trades arrive (up to 20 Hz). Each repaint allocates a new full-plot `createImageData` (about 15 MB at 2560×1440, 4× at dpr 2), re-decodes columns from the keyframe and sorts a percentile sample. | Keep one persistent bitmap and blit only new 250 ms columns, scrolling when the time axis moves. Recompute the contrast percentile at most once per second. Next step: a WebGL texture with per-column `texSubImage2D` uploads. |
| 2b | `src/desk/chart/chart.ts:152`, `:607` | `combine()` rebuilds the whole bars array and clears `cache.studies` on every trade batch. That re-runs EMA, SMA, VWAP bands, imbalance zones, unfinished auctions and session levels **over all bars, up to 20× a second, per chart**. | Make `combine()` append-only (the history prefix doesn't change). Port the remaining studies to the resumable-cache pattern already used in `vwapxValues` and `deepDeltaValues`. TPO has the same issue (STATUS notes earlier sessions are recomputed on every new bar). |
| 2c | `src/desk/chart/chart.ts:382` | The footprint calls `fillText` for every cell of every visible bar on every frame; canvas text is the most expensive operation in a dense footprint. | Cache completed bars as bitmaps; redraw only the forming bar plus any bar whose `corrected`/`late` count changed. |
| 2d | `server/desk/market.mjs:445`, `src/desk/store.ts:81` | A snapshot sends the **whole session tape** plus every coarse heat column as JSON arrays. Coarse heat is kept indefinitely (`market.mjs:47`). For NQ, a resnapshot (history merge, correction, `INC`, or a client > 32 MB behind) is tens of MB parsed on the thread that renders all windows. | Send binary WebSocket frames: tape as raw `Float64`/`Int32` column buffers, snapshot in chunks, decoded in a dedicated Worker. `server/desk/ws.mjs` already handles binary frames on receive but only sends text. |

**Already good, don't touch:**

- `src/desk/panels/dom-panel.ts` draws only visible rows and keeps traded volume incrementally.
- The crosshair overlay is on its own canvas.
- The tape is columnar typed arrays.
- Heat columns are already delta-encoded with keyframes.

## 3. Database and caching

| # | File | Problem | Fix |
|---|---|---|---|
| 3a | `src/desk/panels/chart-panel.ts:110`, `server/desk/service.mjs:451-463` | **No history cache at any layer.** Every chart open, symbol change or session change asks Rithmic for days of minute bars with profiles (300 s timeout). Six NQ charts send six identical requests. | Server-side bar cache keyed by (source, key, type, period, day). Completed days never change: store as columnar files and share identical in-flight requests. |
| 3b | `server/desk/recorder.mjs` | The gzip NDJSON hour files are a good **raw journal** and match DeepCharts' "store MBO locally while running". There's no query-friendly layer on top (853 MB so far). | Add a derived per-day layer: trades in typed-array column files (the `Tape` layout), book keyframes every N minutes, so a seek becomes "load the nearest keyframe and replay at most N minutes". Columnar binary is also where a "compress up to 90%" style gain comes from. |
| 3c | `src/desk/store.ts` | Fine heat columns are trimmed at 8000 client-side, but coarse heat grows for the whole session in server and client. | Cap it, or page it from disk with the 3b layer. |

## Recommended order (as delivered)

1. **3b + 1b:** binary day files with keyframes, decoded in a worker — targets the only measured failure.
2. **2b + 2a:** incremental studies and incremental heatmap — frees main-thread time for every window.
3. **2d + 1a:** binary snapshots decoded in a worker; no re-stringify in the recorder.
4. **3a:** history bar cache.
5. Then lower `FLUSH_MS` toward 16 ms and **measure against the desk's own p95 harness**, not a vendor number.

**Notes:**

- The codebase already contains the right patterns in places: resumable caches in `src/core/vwap.mjs`, columnar `Tape`, delta-encoded heat. Most fixes apply those consistently rather than adding new architecture.
- Fixes that can't change any calculated value (1a, 2a, 2c, 3a, binary encodings) are the safest to land first, because the replay/causality tests (`tests/desk-replay-causal.test.mjs`) can prove byte-identical state.

Standing rules observed: code reading and web search only; no processes, commits or provider actions.

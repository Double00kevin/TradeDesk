# Live render — `perf/live-render`

October 22, 2026 · Claude Code cloud session · base `main` d75274d · **offline / container only (2 vCPU, headless Chromium, simulator feed): nothing here is acceptance.** Lane: `src/core/{tapeflow,heat-view,indicators}.mjs`, `src/desk/chart/chart.ts`, `src/desk/store.ts`, one new test file and helper. No engine, protocol or settings change. PROJECT.md not edited.

## Outcome

On Kevin's desk (live Rithmic, 12 instruments, 12/6/3 workload) the main window's thread was saturated: frame p95 760–845 ms, 496 tasks > 200 ms in 4 min, input p95 1.25–2.5 s, data latency p95 2.75 s. The desk's CPU profile put 87.7 % of samples in chart render: the heatmap 49 %, big-trade bubbles 35 %, GC 10 %. Both redid all their work on every frame. They now do work proportional to what changed, with the same results.

Container, same scenario before and after (hub on a temp runtime, built-in simulator at 3,000 messages/s per unit activity on 12 instruments, `budgets.mjs --phase live --headless --minutes 4 --profile 90 --ids <12 sim ids>`; main = d496ec0 built from `git archive`):

| | main (2 runs) | this branch (3 runs) | budget |
|---|---|---|---|
| Frame interval p95 / p99, every window | 350–370 / 485–535 ms | 33.5–50 / 55–85 ms (p50 and p75 16.75 ms) | 16.7 / 33 ms |
| Tasks > 200 ms in 4 min (main window) | 217–380 | 0–1 | ≤ 1 per 10 min |
| Input p95 / p99 | 460–530 / 620–720 ms | 90–120 / 140–240 ms | 50 ms |
| Live data latency p95 / p99 | > 60 s (histogram overflow: backlog) | 180–265 / 285–580 ms | 250 ms |
| Browser heap (shared main + pop-outs) | 371–623 MB | 127–166 MB | 1 GB / 512 MB |
| Main-thread profile | render 55 %, bubbles 41 %, GC 15 %, idle 2 % | render 6–12 %, GC 2–3 %, idle 22–57 % | |

The remaining frame misses in the container are CPU starvation, not JS: `top` during a run shows the box 0–4 % idle with the hub at 80–100 % of one vCPU (its own event-loop stalls > 1 s: 0–18 per run, and the browser figures track them) and Chromium's renderer at 70–90 %; a timeline trace has `Commit` (software canvas upload) at ~15 % of the main thread. The desk has neither limit; Claude re-measures there.

Micro-benchmarks (node, live-like synthetic data): bubbles on a 320,000-print tape, view 45 min back — from scratch 1.0–1.6 s per call, kept 0.55–1.0 ms per update (ids dropped oldest first throughout; first build 0.3–0.4 s; view one minute right 0.7 ms). Heatmap at desk size (4,245 fine columns × ≈ 800 levels) — 1.7 s per draw before, 7 ms per new column after.

## Causes and fixes

1. **Bubbles** (`core/tapeflow.mjs` `BigTradeTracker`, used by `drawBubbles`). Before: the cache key included the tape length, so every print regrouped every print from the scan start (string keys per print, a session lookup per group) and recomputed every minute's auto threshold by sorting 30 minutes of values. Now: closed groups that are no longer provisional are committed once; only the open tail is grouped again; thresholds come from per-minute value histograms, once per minute and session (a minute's threshold reads only earlier minutes, all committed); a later view start trims; aggressor ids the browser drops beyond 50,000 prints (oldest first) are regrouped in place — a changed rule is relabelled, a changed split updates histograms, the thresholds whose window reads that minute (by counts when the percentile cannot move) and the affected bubbles. Anything the assumptions do not cover starts over or falls back to `bigTradeBubbles`.
2. **Heatmap** (`core/heat-view.mjs` `HeatFrames`, chart `drawHeat`). Before: every frame decoded from the keyframe, projected every level of every visible column, sorted the scale sample with a comparator and filled a new image. Now: each column is decoded and projected once (compact rows of a tick window around the view); the image is kept; a new column or the newest column's edge repaints only from the first changed frame's pixel column; a changed scale or view repaints all; the percentile uses selection.
3. **Next in the profile once those were gone:** session VWAP recomputed over every bar on every print (`VwapKeeper` resumes at the newest bar), per-bar statistics (`statOf`, per bar object), the Time & Sales header's 7,200 speed samples per print (final samples kept on the index), `memoSegment` string keys and per-bar Intl calls on the time axis (numeric memos per minute), unchanged readout HTML and a blank overlay rewritten every frame, and the browser store's oldest-first trim of `tape.meta` restarting its iterator on every drop (kept iterator, as the hub's since `perf/replay-seek-budgets`).

Tried and dropped: a shared per-frame draw budget deferring data-only redraws — no gain in the container, higher data latency.

## Checks

- `tests/desk-perf-live-render.test.mjs` (13): tracker = `bigTradeBubbles` after every step of random live-like tapes (multi-print orders with/without ids, late, cancelled and corrected prints, ids dropped oldest first, every grouping / mode / filter / threshold / session rule, view following, jumping back, ahead and past the data, a straddling order, replaced tape and settings); `HeatFrames` = `aggregate()` (every projection setting, bucketed, growing and trimmed series); the chart's kept heat image pixel-for-pixel equal to the previous `drawHeat` (scrolling, zoom, scale and settings changes, wall clock); `heatScaleOf` = `heatScale`; `VwapKeeper` = `vwap`; kept speed samples = counting again; clock memo = Intl reading across the DST change; `statOf` = `barStats`; store meta trim = the old trim. Mutation checks on the tracker, frame cache and kept image: every mutation failed a test except ones that leave results unchanged (a decode-start shortcut, a cache reset that identity checks already cover) and the tail's multi-minute threshold branch, which non-decreasing placement makes unreachable.
- `npm run -s typecheck`, `npm run -s build`; full `npm test` 1,249: only the 12 known guarded failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3).

## Limits

- Container only; the figures above are not desk results. A view moved left (or a settings change) still computes bubbles once from scratch (≈ 0.3–0.4 s on a 320,000-print scan; was the cost of every frame).
- The offline hub at this rate holds ≈ 1.3 GB post-GC; a second workload in the same hub run hit its 2 GB heap (OOM) while re-adding instruments — hub side, outside this lane.

## Desk check

`node scripts\acceptance\budgets.mjs --phase live --channel chrome --minutes 15 --profile 120` during regular trading hours (12 instruments, 12/6/3); compare with today's 13:14 profile.

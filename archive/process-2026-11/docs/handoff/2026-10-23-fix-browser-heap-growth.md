# Browser heap growth — `fix/browser-heap-growth`

October 23, 2026 · Claude Code cloud session · base `main` 9bce07d, origin/main 787510b merged before the final checks · **offline / container only (2 vCPU, headless Chromium, simulator feed): nothing here is acceptance.** Lane: `src/desk/store.ts`, one line of `src/core/heat-view.mjs`, docs, one new test file. No hub, engine, protocol or settings change (`REPLAY_ENGINE_VERSION` unchanged, `desk-replay-engine-lock` passes).

## Outcome

The endurance run (desk, October 23, build 48bef16, 12/6/3 live) showed the shared JS heap of the main window and its same-origin pop-outs growing ≈ 190 MB/h for 6.5 h without levelling off (565 MB at hour 1 → 1506 MB at the end). Main had changed nothing relevant since 48bef16 (no change to `store.ts` or the heat path; the acceptance hook only gained bounded per-window hidden-time counters in PR #46).

**Cause:** the page builds each live 2 s **coarse heat column** itself from the 250 ms fine columns (`MarketStore.appendCoarse`), and stored every one as a **full keyframe** of the decoded book — every level of the ±400-tick window — kept for the whole session. That is the whole book every 2 s per market: on the desk ≈ 730 levels × 3 numbers × 4 bytes ≈ 8.8 KB × 1,800 columns/h × 12 markets ≈ **190 MB/h**, the endurance slope. The hub's own coarse series (and the coarse columns the page receives in a snapshot) are delta-encoded with a keyframe every 40 columns; only the page's live-built ones were not.

**Fix (store.ts):**

1. Live coarse columns are stored as **deltas against the previous coarse column built here** — levels whose (bid, ask) changed, (0, 0) for one that emptied or left the window — with a keyframe every `KEY_EVERY` (40) columns and as the first one after every snapshot (reconnect, replay seek). The book of each column is unchanged (the fine state at the triggering column); `t`, `e`, `s`, `m`, `i` are unchanged.
2. **Retention limits** (constants exported from `store.ts`, documented in [HEATMAP retention](../HEATMAP.md#retention), linked from DEFINITIONS "Resource budgets"): coarse at most 43,200 columns (24 h), trimmed at a keyframe past 45,000 — the session itself is kept whole; fine 7,200 / 8,000 as before (now named, = the hub's `FINE_KEEP`); signals the newest 4,000 per market by first arrival (= the hub's `SIGNAL_DEFAULTS.keep`; was 6,000 → 5,000, trimmed with a full key copy each time).
3. `projectColumn` returns rows in price order, so a book reached through deltas draws the same pixels as the same book from a keyframe (adjacent rows can share a boundary pixel row; the later-drawn one owns it, and the order of a decoded Map depends on the encoding).

Every reader of `store.coarse` already decodes from a keyframe (HeatCursor / HeatFrames / RegimeTracker / FlowTracker / rule-input trackers / the hook's `heat()`), or reads only `t` / `e` / `i` (coverage, gap flags) — the hub's coarse snapshots were already deltas, so all of them handle both.

## What grew, measured in the container

Scenario: hub from each tree on a temp runtime, built-in simulator at 600 msg/s per unit activity on 12 instruments with a **deep book preload** (scratchpad `simdeep.mjs`: 8,000 resting orders per instrument up to ±400 ticks, so columns hold ≈ 800 levels like the desk's), the 12/6/3 workload (`lib/workload.mjs`), scripted input every 10 s and the hook's `metrics.snapshot` / `reset` every minute (as `endurance.mjs`), CDP post-GC `JSHeapUsedSize` and the stores' structure sizes every minute (scratchpad `heapgrow.mjs`), heap snapshots aggregated by retaining path (`snapdiff.mjs`).

Heap snapshot at 5 min (shallow simulator book, main): `MarketStore.fine[].r` 6.7 MB and `coarse[].r` 2.4 MB of element storage, `tape.meta` 31 MB (bounded at 50,000 prints per market), `signals[].hist` 10 MB; typed-array tape storage outside the JS heap. Growth per structure (deep book, all 12 markets, numbers stored in column rows, 4 bytes each in Chrome):

| min 10 → 20, same window both trees | main 9bce07d | this branch |
|---|---|---|
| post-GC JS heap (fine columns still filling in both) | **577 MB/h** (630 / 569 MB/h over min 10 → 17 in two runs) | **434 MB/h** (467 over min 10 → 17) |
| JS heap at minute 20 | 255 MB | 199 MB |
| coarse rows | 45.7 M numbers/h (≈ 180 MB/h with array slack), 99.8 % keyframes | 18.2 M numbers/h (≈ 75 MB/h), 2.7 % keyframes |
| fine rows (filling to the 8,000 cap, then flat) | 37.7 M/h | 38.4 M/h |
| signals (until the 4,000 / 6,000 cap) | 25,100/h | 26,500/h |

After the fine columns are full (this branch, min 41 → 49): **180 MB/h** — coarse deltas ≈ 75, signals ≈ 75 (until their cap), the rest ≈ 30 (tape-sized and bar-sized data). Main could not be run that far here: its renderer was OOM-killed at minute 13 and 20 (container memory shared with another session's hub and browser); from the coarse difference (27.5 M numbers/h more) main's rate there is ≈ 330 MB/h (estimate, not measured).

The simulator's deep book is far noisier than a real one (its cancels pick the farther of two random orders, so far levels churn every 2 s): deltas are 38 % of full books here. On the desk the hub's own coarse series — the same columns, delta-encoded the same way — fits inside the hub's whole post-GC growth of 187 MB over 5.5 h (34 MB/h with Node's 8-byte elements, all hub structures included), so the page's coarse growth there should drop from ≈ 190 MB/h to ≤ ≈ 17 MB/h. **To be confirmed on the desk.**

## What stays and grows with the session (needed data, bounded)

- Coarse columns: the whole session, up to 24 h (the heatmap zoomed past 30 min, Regime, Liquidity flow, gap marks read them). Desk estimate ≤ ≈ 17 MB/h → ≤ ≈ 110 MB over RTH.
- Signals: up to 4,000 per market, ≈ 2.5–2.8 KB each (hist of up to 128 size changes from the hub) → at most ≈ 130 MB for 12 markets, reached after a few hours at the simulator's rate (desk rate not measured). Trimming hist would change what the MBO panel shows; not done.
- Tape typed arrays (outside the JS heap figure), chart bars and footprint cells: proportional to the session's prints / bars.
- Already bounded: fine columns (≈ 30 min), `tape.meta` (50,000 prints per market), order-feed mirror (`ORDER_KEEP` / `ORDER_SPAN_US`), alert log (300), DOM book-change history (70), chart memos (`sessionMemo` 200,000, `clockMemo` 100,000).
- Acceptance hook (`?acceptance=1`): every sample series capped at 200,000 and emptied by the sampler's `reset` every minute, waits ≤ 5,000, one record per window — bounded; not a measurement artifact.

## Checks

- `tests/desk-browser-heap-bounds.test.mjs` (4): live coarse columns vs an independent re-derivation of the old full-book columns from the fine stream (same t / e / s / m / i, same decoded book for every column, keyframe pattern, deltas well below full books, keyframe after a snapshot); aggregate() and the chart's kept HeatFrames equal on delta vs full-book columns for six projection settings and four views, same saturation; RegimeTracker minutes / gaps and FlowTracker steps equal; chart heat image pixel-for-pixel equal (four settings variants, three views); 26 h at 2 s: coarse ≤ 45,000 with ≥ 43,200 kept, first a keyframe, newest kept, base index right, fine ≤ 8,000, signals ≤ 4,000 over 50,000 arrivals, updates replace in place, constants = the hub's. Mutation checks: dropping the (0, 0) rows, comparing only the bid side, or not keyframing after a snapshot each fail a test.
- `npx tsc --noEmit -p .` 0, `npm run -s build` 0; full `npm test` on the merged tree: 1,389 tests, 1,377 pass, **only the 12 known guarded failures** (S02×2, S03×2, H08×2, M06, M07×2, A05×3). An earlier full run made while the container heap measurement ran beside it also failed three wall-clock tests (back-fill stall < 1 s, fan-out tick count in 3 s, keyframe read iterations); each passes alone and in the quiet full run.

## Limits

- Container only; the figures above are not desk results.
- The fixed branch still grew ≈ 180 MB/h in the container after the fine columns filled (coarse deltas ≈ 75 MB/h on the noisy simulator book, signals ≈ 75 MB/h until their cap, rest ≈ 30 MB/h) — the desk rate depends on how much a real book changes per 2 s and how many signals the hub publishes.

- **Budget trade-off (for Kevin / the desk re-run):** the growth budget is ≤ 15 % from hour 1 to the end; with ≈ 565 MB at hour 1 that is ≈ 85 MB over 5.5 h. Whole-session coarse columns (desk estimate ≤ ≈ 17 MB/h → ≤ ≈ 95 MB over 5.5 h) plus signals filling toward their cap (≤ ≈ 130 MB) can still exceed it although both are bounded and needed for what the desk shows. If the desk re-run still fails on growth alone, the choices are a shorter page retention for coarse columns (heatmap / Regime / Liquidity flow past that point would show no data in the page) or fewer kept signals / size changes per signal — not made here, since either changes what the desk shows.

## Desk check

`node scripts\acceptance\budgets.mjs --phase live --channel chrome --minutes 60` during RTH (12/6/3), then the next endurance run: browser growth hour 1 → end ≤ 15 %, main heap ≤ 1 GB. If coarse is still large, compare `__tdAcceptance.heat(id, 'coarse')` counts with the hub's.

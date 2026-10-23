# fix/hub-periodic-stalls — the ~1 s hub stalls of the October 23 endurance run

Cloud session, October 23, 2026 (container, 2 vCPU, shared with other sessions: timings are noisy). Branch from `main`
9bce07d. No replay-engine file or fingerprinted method changed (`REPLAY_ENGINE_VERSION` unchanged); no keyframe, checkpoint
or recording content changes. **All figures are container figures — not acceptance.** PROJECT row states unchanged.

## Evidence (desk, endurance 08:20–14:50 CT, build 48bef16)
- 28 stalls of 1.0–1.43 s (`hub.stalls`), none before 10:12. Spacing: clusters 64.0–64.7 s apart (10:12:38 → 10:13:42,
  11:28:26 → 11:29:29, 14:19:25 → 14:20:30 → 14:21:34 → 14:22:38; 12:30:21 → 12:32:28 → 12:34:37 = 2 × 63.5 / 64.3 s) and
  "15-minute" gaps of 14:55–15:00 = 14 × 64 s. One job on a ~64.2 s period whose time hovers around 1 s (the hub's
  cumulative `maxLagMs` was already 988 ms before the run started), crossing the 1 s threshold now and then.
- Around every stall the post-GC heap rises 10–30 MB (a GC ≈ 1.1 s before, then GCs reported at the stall's end): one
  synchronous piece allocating and holding a large structure for ~1 s. No sign of a long major GC.
- 48bef16 predates the stall-cause logging (`perf/start-and-live-budgets`), so the run does not name the job.
- `main` since 48bef16 changed no Schwab / gamma code path that would explain or remove it.

## Cause (code + container reproduction)
A **gamma chain refresh**: `GexService.chain()` (server/desk/gex.mjs) refetches a Schwab chain when it is ≥ 60 s old, checked
by the 2 s gamma tick (`service.mjs` `setInterval(… gex.tick() …, 2000)`) while a gamma view watches it — period
2 s × ⌈(60 s + fetch time) / 2 s⌉ = **64 s** for a 2–4 s chain fetch, as observed (the capture schedule, every 15 s, gives
75 s). The scheduled captures (`captureTick`, CAPTURE_TICK_MS 15 s, up to 6 symbols) run the same processing.
After the fetch, everything up to the capture write and then the analytics ran as one synchronous piece. Its cost was
**`selectChain` (src/core/gex.mjs)**: `optionExpiryMs` → `zonedTimeMs` → `tzOffsetMinutes` built **two
`Intl.DateTimeFormat` objects for every contract**, and `selectChain` runs twice per fetch (levels in `analyticsFor`, series
sample in `appendSample`) — 4 formatter constructions per contract (≈ 0.1–0.5 ms each).

Container, one chain refresh (fake Schwab returning a spec-shaped payload; `scratchpad/bench/gex-chain-bench.mjs`):

| chain | main: whole refresh / longest synchronous piece | branch: whole / longest piece |
|---|---|---|
| 2,240 contracts (SPY/QQQ size, 14 expiries × 80 strikes) | 1.6–2.8 s / **1.6–2.4 s** | 0.16–0.7 s / 32–61 ms (first run 297 ms, warm-up) |
| 5,120 contracts (32 expiries) | 5.0–6.2 s / **4.7–5.8 s** | 0.7–1.3 s / 0.23–0.59 s |
| 10,240 contracts ($SPX-like, two roots) | 10–11.7 s / **9.5–11.3 s** | 1.0–1.1 s / 0.24–0.30 s |

Main, stages for 2,240 contracts: `selectChain` 1,246 ms + `selectChain` (all) 1,206 ms; everything else ≤ 42 ms. The
desk runs ≈ 2.7× faster than this container (perf/start-and-live-budgets), so a SPY/QQQ chain was ≈ 0.6–0.9 s on the desk
and an index chain several seconds — consistent with the ~1.0–1.4 s stalls. The remaining longest piece on the branch
for the large chains is the payload's `JSON.parse` inside `res.json()` (150–200 ms for 11.7 MB here; ≈ 60–80 ms on the
desk), plus GC noise; it is not split (it would need the parse in a worker).

Not confirmed on the desk: the run does not name the job, and whether a gamma view was open on Kevin's own windows during
the run is not recorded. The 64 s period, the allocation pattern and the per-contract cost make this the cause; the next
desk run names it (below). The ~15-minute rhythm is the same 64 s job (14 periods); why only some periods exceed 1 s
(noise around a ~1 s cost) is not determined.

## Fix
- `src/core/gex.mjs`: one `Intl.DateTimeFormat` per zone, reused (`tzOffsetMinutes`, `nyDateOf`, `selectNear`);
  `zonedTimeMs` results remembered (pure; bounded memo of 4,096 entries, cleared when full). Same parts, same instants.
- `server/desk/gex.mjs`: the Chicago formatters (`parseExpiry` for CME option boards, the Schwab futures-option board)
  reused; `GexService.chain()` processes a chain **in pieces with an event-loop turn (`backgroundTurn`, turns.mjs) between
  them**: normalise | select + pack | capture write | unpack (`unpackChainInTurns`, 1,500 rows a piece) | selection +
  analytics | series sample (`analyticsInTurns`, the piecewise form of `analyticsFor`; same steps, same order). The board
  paths (≤ 240 contracts) keep the synchronous `analyticsFor`.
- `server/desk/schwab.mjs` `nyDate`, `server/desk/em-calibration.mjs` `nyDate`: formatter reused.
- **Instrumentation** (the desk's stall log and `/api/desk/metrics` `hub.stalls[].running`): an open activity
  `gamma chain <SYMBOL>` for the whole processing and each piece that runs ≥ 100 ms named with its time
  (`gamma chain QQQ normalise 140 ms`, `… unpack`, `… select`, `… analytics`, `… series sample`).

Results unchanged: `scratchpad/bench/gex-dump.mjs` hashes 277 outputs (selectChain under six selections, analytics, series
samples, heatmap tiles at DST edges and New York date changes, zonedTimeMs / nyDateOf grids, three service refreshes, the
messages sent, the chain entry, the series and the stored capture bytes) — **identical** on main and on the branch.

## Tests
- `tests/desk-gamma-chain-pieces.test.mjs` (3, new): zonedTimeMs / nyDateOf / optionExpiryMs equal a new formatter per call
  (DST edges, three zones, beyond the memo bound); selectChain + selectNear over 6,400 contracts build ≤ 1 formatter (main:
  25,610 — fails on main); a 6,400-contract chain through `GexService.chain()` takes ≥ 9 turns with other event-loop work
  between them, longest piece ≤ 100 ms (best of 3 runs), entry (chain, selected, packed, extra) and the stored capture equal
  one synchronous run, `unpackChainInTurns` equals `unpackChain` (fails on main).
- Re-run green: desk-gex, desk-options-hub2, options-step8b, desk-schwab, desk-schwab-capabilities, schwab-capture,
  options-map, options-profiles (73/73).
- `npx tsc --noEmit -p .`, `npm run -s build`: clean. Full `npm test`: 1,385 tests, 1,372 pass, 13 fail — the 12 known guarded-environment failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3) and `desk-feed-drop` "replay work on a synthetic day … no stall reaches 1 s" (a 1,024 ms stall *during idle*, while other sessions loaded the shared container); that file re-run alone: 8/8 pass.

## Open items
- `JSON.parse` of a large chain (`res.json()`) stays one piece (≈ 60–80 ms on the desk for an $SPX-size chain).
- `heatmapFor` (E28) does not cache a bucket whose capture has no recorded futures ratio, so it reloads those captures on
  every request (once a minute while a futures chart shows the GEX heatmap); each load is its own piece and is now cheap
  (no per-contract formatters), but the work grows with the session. Not changed here.
- Desk re-measure: the next endurance / live-budget run should show no `gamma chain …` stall over 1 s; any other stall is
  named in server.log (`[desk] event loop stalled … (running: …)`) and `samples.ndjson` `hub.stalls[].running`.

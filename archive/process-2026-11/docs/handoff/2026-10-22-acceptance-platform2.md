# Acceptance batch `acceptance/platform2` (B4) — platform rows left after `acceptance/platform`, and the F14.05 harness fix

October 23, 2026 · Claude Code cloud session · built on main feedc75 · plan: [remaining rows, section 4 row B4](2026-10-22-remaining-rows-plan.md) · **container / synthetic-fixture results only: harness checks, never acceptance.**

## Outcome

`node scripts/acceptance/run.mjs --suite platform` gains six checks (PL-REPLAY-PACING, PL-POPOUT-SIZE, PL-ASOF, PL-PREP,
PL-REVIEW, and the opt-in PL-RESTART). The F14.05 expected-move formula the harness printed (√(1/365), √(1/17520)) is replaced by
docs/OPTIONS.md §13's (h = 1/252 daily, 30/390/252 for 30 minutes) in `--print-expected platform` and in the matrix manual step.
`--tool-runtime` now defaults to the hub's own tool store, found on disk. Pass rules first: [DEFINITIONS P1–P5](../DEFINITIONS.md#acceptance-platform2)
(TradeDesk's own; Kevin may change them). No desk source changed; no engine change (REPLAY_ENGINE_SOURCES untouched).

| File | Change |
|---|---|
| `scripts/acceptance/checks/platform.mjs` | F14.05 formula (`expectedMoveOf`, print-expected); the six checks and their expected-side functions (`judgePacing`, `asOfList`, `captureAt`, `storedCaptures`, `readCapture`, `sessionLevels`, `firstTouchesOf`); tool-store discovery (`toolRuntimes`, restore deletes the probe where the hub put it and names the folder); PL-MARKET-STATE reads the replay primary's own status-bar chip (harness fix, below). Still imports nothing from `src/` or `server/`. |
| `scripts/acceptance/matrix.mjs` | 6 check ids; rows F14.05 (formula), F14.13 (PL-ASOF), F15.01 (PL-REPLAY-PACING), F19.01 (PL-POPOUT-SIZE, PL-RESTART), Manual prep and session review (PL-PREP, PL-REVIEW; data now rec, not user files). `docs/ACCEPTANCE.md` regenerated. |
| `scripts/acceptance/make-fixture.mjs` | `--later HH:MM --later-minutes N` (a second recording window of the first instruments, across the 16:00 close and 17:00 open) and `--chains` (synthetic QQQ captures every 15 min with NQ ratios, OPTIONS §9 store) — container input for PL-PREP / PL-REVIEW / PL-ASOF. |
| `docs/DEFINITIONS.md` | new section "Acceptance pass rules — platform batch B4" (P1 pacing, P2 pop-out size, P3 desk restart, P4 as-of, P5 prep / review). |
| `tests/acceptance-platform2.test.mjs` (new, 8 tests) | expected move hand example (S 100, IV 0.20 → 1.259882 / 0.349428) and the printed / matrix formula; pacing rule pass / fail cases; as-of rules and capture-file reading; prep levels = docs/SCANNER.md#prep worked example (POC 5000, VAH 5002, VAL 5000), coverage and first touches; tool-store candidates; matrix entries. |

## Rows automated (row → check ids)

| Row | Checks | What is compared |
|---|---|---|
| F14.05 / E26 | — (manual step; formula fixed) | `--print-expected platform` and the matrix now state √(1/252) and √(30/390/252) with the OPTIONS §13 hand values. Calibration (row class A) stays with build batch 5. |
| F14.13 | `PL-ASOF` | replay of NQ (else ES) after a stored QQQ (SPY) capture: gamma panel As-of list = capture files ≤ cap (that New York day + previous stored day); AS-OF line = latest capture ≤ cap (NY time, spot, ×ratio recorded with it to NQZ6 — the QQQ / NQ pair at one as-of); an earlier capture picked from the list shows that capture only; `gex-chain` between captures returns the earlier one with rows equal to the file, before the first returns none |
| F15.01 | `PL-REPLAY-PACING` (+ existing `PL-REPLAY-CONTROLS`) | 10× for 60 s wall, sampled every 250 ms in the page: rate 9–11×, every sliding 5-s window 25–75 replay s, store clock never unchanged > 1 s, chart redraws a newer version in each window the tape grew, tape = recording at the paused clock |
| F19.01 | `PL-POPOUT-SIZE`, `PL-RESTART` (+ `WS-POPOUT`, `PL-WORKSPACE`) | pop-out resized through the browser's window bounds, 3 page refreshes: content size ±2 px of the user's size each time (no drift), saved layout holds it · opt-in desk restart between Save and Open workspace: ids / kinds / instruments, pop-out size ±2 px, chart draws, reopened replay clock = before |
| Manual prep and session review | `PL-PREP`, `PL-REVIEW` | replay of the primary 00:00 UTC → next 17:00 CT open + 10 min: before the close "unavailable" (nothing guessed); prep saved with two key levels (v1); after the open the prior session's O/H/L/C/POC/VAH/VAL/volume/trades and coverage = the harness's levels from the recording; Review: session OHLC + volume, prep "written after the open", each key level's first touch (UTC) or "not touched" |

## Rows left manual (and why)

- **F14.05 / E26** — calibration from own captures is a code gap (plan batch 5); the band formula is the manual comparison.
- **F14.13 when no capture day qualifies** — PL-ASOF SKIPs (stated) when the store has no QQQ / SPY day before today with ≥ 2 captures and a recording of the future around the capture. Captures run every minute only since PR #19 (October 22): the October 22 RTH captures should qualify from October 23 on.
- **PL-POPOUT-SIZE in a headless run** — SKIP (headless pop-outs get a fixed emulated viewport); run it headed (command below).
- **PL-RESTART** — opt-in only; SKIP without `--with-restart`.
- **Journal trades in the Review panel** — Kevin's own journal (read only; the harness never imports into a non-empty journal).

## Container results (harness checks, not acceptance)

Hub from this branch on a temp runtime (`TRADEDESK_DESK_RUNTIME=<scratch>/rt`, `TRADEDESK_DESK_AUTOCONNECT=0`, port 8790), Chromium from `/opt/pw-browsers` (headed under `xvfb-run` for the pop-out checks), fixture `make-fixture.mjs --minutes 150 --later 20:20 --later-minutes 110 --chains` (12 instruments 13:20–15:50 UTC; ESZ6 / NQZ6 again 20:20–22:10 UTC; 9 QQQ captures 13:40–15:40 UTC; 1.23 M lines), `--source sim --at "2026-10-12 10:30:00"`.

- Full `--suite platform` (headed, without `--with-restart`): **34 PASS, 4 FAIL, 1 SKIP** + HARNESS-RESTORE PASS. New checks: PL-REPLAY-PACING PASS (rate 9.90×, longest store-clock hold 0.5 s), PL-POPOUT-SIZE PASS (791 × 805 → resized 947 × 884; 947 × 884 after each of 3 refreshes; saved 947 × 884), PL-ASOF PASS (QQQ / NQZ6, replay 15:40:30, AS-OF 11:40:00 EDT spot 609.2 ×41.0080; earlier 11:25:00 spot 608.35; list 9 = 9; gex-chain rows equal the file), PL-PREP PASS (unavailable at 15:30 CT; after 17:05 CT: 6486.25 / 6502.75 / 6485.50 / 6500.00, POC 6487.25, VAH 6493.75, VAL 6485.75, volume 476,058, trades 218,761, "partial (data starts 860 min after the session open)"), PL-REVIEW PASS (key level 6502.75 first at 20:10:52 UTC, 6552.75 not touched, prep v1 written after the open), PL-RESTART SKIP (opt-in). FAILs: PL-DAY-COVERAGE (correct: the fixture is not a full day), PL-JOURNAL-REVIEW / PL-JOURNAL-EXPORT (that run lacked the fixture's NQZ6 copy under `rithmic/`, which the journal's replay link needs; with it, the 5 journal checks + pattern checks re-ran **8/8 PASS**), PL-MARKET-STATE (harness ambiguity, fixed and re-run PASS — below).
- `--only PL-RESTART --with-restart --stop-command <POST /api/desk/shutdown> --start-command <start the test hub>` (headed): **PASS** — 17 panels same ids / kinds / instruments, replay-10 saved at the stop → reopened as replay-11 at 15:30:00.000 (clock equal), pop-out 791 × 805 before and after, chart draws; HARNESS-RESTORE PASS (workspace file removed, no replay or saved replay left).
- `--only PL-TOOL` on the isolated hub: PASS; restore found the probe in `<repo>/runtime/tool-store` (the isolated hub's tool store — see O2) and removed it there.
- **Deliberate failures:** `--perturb PL-REPLAY-PACING,PL-POPOUT-SIZE,PL-ASOF,PL-PREP,PL-REVIEW,PL-RESTART` with the same six `--only` and `--with-restart`: **all 6 FAIL**, HARNESS-RESTORE PASS.
- PL-REPLAY-PACING re-run with the final (sliding-window) rule while the full test suite loaded the container: PASS, rate 9.85×, 226 windows 39.9–50.3 replay s, longest store-clock hold 945 ms (0.5 s on an idle container) — close to the 1 s rule under load; watch it on the desk.
- Gates: `npm run -s typecheck` 0, `npm run -s build` 0, full `npm test` **1267 tests, 1255 pass, 12 fail** — exactly the 12 guarded-environment failures (S02 ×2, S03 ×2, H08 ×2, M06, M07 ×2, A05 ×3); the 8 new tests and tests/acceptance-harness.test.mjs (matrix current) pass.

## Desk defects and observations (not fixed here — for the PM)

No desk defect found by the new checks on the fixture.

- **O1 — two status-bar chips with the same symbol** (row F18.02). With a replay of ESZ6 and the desk's default live chart of ESZ6 both held, the status bar shows `ESZ6 open · overnight` (live store, wall clock) and `ESZ6 open · regular` (replay store, replay clock) with nothing telling them apart. Each chip is right for its own store; PL-MARKET-STATE took the first `ESZ6` chip and failed whenever the live and replay states differ (here at night). Harness fixed: it now reads the chip at the replay store's position in store order (the bar's own order: ready stores with an exchange, first 6). A "REPLAY" mark on replay chips would make this visible to Kevin too.
- **O2 — an isolated hub keeps runtime tools in the main runtime.** `server/hub.mjs:81` makes `ToolStore({ runtime })` from `<repo>/runtime` even when `TRADEDESK_DESK_RUNTIME` isolates desk state, so an isolated run's probe lands in `runtime\tool-store` of the main desk (October 22). The harness now finds and removes it there (and fails HARNESS-RESTORE, naming `--tool-runtime`, if the hub still lists it afterwards); giving an isolated hub its own tool store is a desk decision.

## Exact desk commands (PowerShell, `C:\Users\doubl\Projects\TradeDesk`, desk started with `TradeDesk.cmd`)

```powershell
node scripts\acceptance\run.mjs --suite platform --channel chrome --headless                       # all platform checks; PL-POPOUT-SIZE SKIPs headless, PL-RESTART SKIPs (opt-in)
node scripts\acceptance\run.mjs --suite platform --channel chrome --only PL-POPOUT-SIZE            # headed: real pop-out windows (3 page refreshes)
node scripts\acceptance\run.mjs --suite platform --channel chrome --only PL-RESTART --with-restart # PM: stops the desk with TradeDesk.cmd stop, then waits ≤ 600 s — start it with TradeDesk.cmd (detached)
node scripts\acceptance\run.mjs --suite platform --channel chrome --headless --only PL-ASOF,PL-PREP,PL-REVIEW,PL-REPLAY-PACING
node scripts\acceptance\run.mjs --print-expected platform                                           # F14.05: √(1/252), √(30/390/252)
```

Notes for the desk run:
- **PL-RESTART stops the desk.** The harness only runs `TradeDesk.cmd stop`; it never starts the desk (the launcher can prompt for the R|Trader / Schwab login — never answered by the harness). Start it yourself detached (`Invoke-CimMethod Win32_Process Create` as on October 22) within `--restart-wait` (600 s). Every replay open at the stop becomes a saved replay (Kevin's own included); the harness reopens only its own. The launcher opens its app window on start. Recording pauses for the restart. Run it outside RTH or when a recording gap is acceptable.
- **PL-ASOF** reads `runtime\options-chains` (the desk runtime) and a recording of NQ / ES on the capture's UTC day; it picks the latest qualifying day before today and opens a 1-hour replay there. SKIP (stated, with what it tried) when nothing qualifies.
- **PL-PREP / PL-REVIEW** open a replay of the primary for 2026-10-12 from 00:00 UTC to 17:10 CT (`--prep-day` for another day); they need the recording through 17:05 CT (SKIP otherwise). Prep and review are saved only in the harness's own browser profile; the journal is only read.
- **PL-REPLAY-PACING** plays 10 replay minutes from the target and returns to it.
- `--tool-runtime` now only overrides; by default the probe is removed from whichever of the desk runtime, `runtime\` or `runtime\acceptance\*` holds it, and the report names the folder.

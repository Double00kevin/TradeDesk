# fix/live-harness-oom — platform-live out of memory; live data latency measured from the wrong clock

October 22, 2026 · Claude Code cloud session · base `main` 4cfc951 · **offline / container only: nothing here is acceptance.** Lane: `scripts/acceptance/{lib/recording.mjs,lib/measure.mjs,checks/platform.mjs,budgets.mjs,endurance.mjs,matrix.mjs}`, `src/desk/acceptance-hook.ts` (harness hook only), two new test files, one frozen reference copy. No engine, protocol, replay or settings change.

## 1. platform-live PLL-WATCHLIST ran the harness out of its 4 GB heap

**Cause.** `liveTotals` (checks/platform.mjs, used by PLL-WATCHLIST and PLL-SCANNER for every live row) read the market's whole session (session start − 6 h → now + 5 s) with `readRecords` into one array, copied it (`slice`) and ran `tapeFrom` over it three times. The type filter already skipped book / MBO lines (`D`, `Q`, `QI` are matched by type and never parsed), but `TYPES` includes `BB`: every best-bid/offer change of a live ES / NQ day was parsed and held (≈ 10 BB lines per print on the 2026-10-12 recording), and each segment file was read whole into memory before decoding.

**Fix.**
- `lib/recording.mjs`: `forEachRecord` — readRecords' selection and order, one record at a time, segment files streamed from disk (`decodeSegmentFile`); `readRecords` is now a collector over it. `TapeBuilder` — tapeFrom's rules record by record (tapeFrom runs on it; a merged window's rows are released).
- `checks/platform.mjs` `liveTotals`: one streamed pass; only the current subscription's tape is held; the three ± 3 s cut-offs are read as the first record past each arrives (where tapeFrom stopped); every `HTO subscribe` at or before atUs restarts the tape and the cut-offs (= starting at the last one, as before). Same definition, same values.
- `Expected` (platform replay suite, a whole recorded day per instrument): `BB` / `TX` / `TR` records are kept as `[receiveUs, TYPE]` — tapeFrom reads only their time (its cut-off) and type (corrections count).
- Other suites: `platform-final` `dayFiles` and `coverageOf` already decode one segment at a time without holding records (bounded); charts / flow / run.mjs replay-day readers unchanged (not live).

**Tests** (`tests/acceptance-live-memory.test.mjs`): new = old on random live-like days (subscribe windows with reused request ids, newest-first history over the tape, HTF gap windows, late / image / size-0 / condition prints, TX, BB, D / Q / QE, receive clock stepping back, split parts, multi-member gzip) at random times and every edge of the ± 3 s cut-offs around each subscribe window; new = old on a `make-fixture.mjs` recording (simulator book / MBO / BBO / back-fill); old = the frozen reader of 4cfc951 (`tests/helpers/reference-4cfc951/recording.mjs`) and the old liveTotals body verbatim. Memory: on 40,000 prints with 400,000 depth lines, `JSON.parse` runs only for asked-for types and peak heap growth is 7 MB streamed vs 27 MB old (scales with BB + T lines). Mutation checks: dropping the subscribe restart or moving a cut-off to `≥` fails the equality test.

## 2. Live data latency p99 = 2000 ms (p95 85 ms)

**Verdict: a measurement artifact for the desk budget — the delay is real but happens before the hub receives the line; "2000" is a histogram bin edge.**

- The hook measured from the print's `T` field 10, documented as "set by the bridge on the same PC". The Rithmic bridge fills it from `Clock.Us(x.Ssboe, x.Usecs)` (`scripts/rithmic_bridge/Worker.cs` Trade): the Rithmic system's own time stamp of the message. DEFINITIONS defines the budget as **hub receive → painted**.
- Evidence from the real recording (2026-10-12 rithmic, 6EZ6 / 6SZ6 / RTYZ6; the recorder prefix is the hub's clock as it applies a line): field 10 − exchange time p50 0.3–0.4 ms (a Rithmic-side stamp), hub receive − field 10 p50 19 ms, **p95 75–83 ms, p99 1.8–3.0 s** (6EZ6: p95 82.5 / p99 2002 ms — the budgets run's 85 / 2000). The slow prints come in episodes across all instruments at once (16:13, 16:22, 16:42, 16:57 UTC …): the hub keeps receiving lines every 250 ms, but their lag grows ~1 s per second for 2–4 s and then a burst catches up — a source-side backlog (Rithmic → R|Trader Pro plug-in → bridge), not a hub stall (a stalled hub would receive nothing and then one batch) and not the browser.
- Percentiles are read from histograms: above 1 s the bins are 250 ms wide, so 2000 means 1750–2000 ms (now stated in the report). Undrawn ticks (no panel drew them within 10 s) were never in the percentiles; they are now reported (`dropped`, `pendingAtEnd`).

**Fix (harness only).** The hook keeps each sample over 100 ms whole (market, field 10, draw time, arrival in the page), takes draw epoch times from the wall clock (performance.timeOrigin + now drifts over long runs) and adds page latency (tick arrival in the page → draw). `lib/measure.mjs`: `hubReceiveTimes` finds each slow sample's print in the recording (first live T / TC of that market with that field 10) and `dataLatencyOf` replaces its value with draw − hub receive; samples ≤ 100 ms keep their source → draw value (an upper bound). BUD-DATALAT is judged on that; the report also gives `source` (field 10 → draw, what was reported before), `upstream` (hub receive − field 10), `page`, `dropped`, unmatched samples. budgets `--phase live` reads the recording 10 s after the run; `endurance summary` does the same (`--store`, default the run's). Tests: `tests/acceptance-latency.test.mjs`.

Container check (12 simulator instruments, 2 min, headless, own hub on a temp runtime): BUD-DATALAT 24,445 samples, 999 slow, all matched in the recording; hub → draw p95 95 / p99 120 ms; source → draw 100 / 135; page 43.5 / 70; upstream (sim) p50 13 ms. Not desk evidence.

**Open (not fixed here).** Where the 2–4 s source-side backlog sits (Rithmic plant, R|Trader Pro's plug-in relay, CPU contention on the PC, or the bridge's callback thread) needs the bridge's own receive time: a bridge field with `Clock.NowUs()` at the callback would split it. It belongs to the feed, not the desk's render path; the desk run should report it under `upstream`.

## Checks run

`npx tsc --noEmit -p .` (clean), `npm run -s build` (ok), `npm test` 1321 tests: 1309 pass, only the 12 guarded-environment failures (S02×2, S03×2, H08×2, M06, M07×2, A05×3), the new tests, the container budgets run above, mutation checks.

## Desk checklist

1. `node scripts/acceptance/run.mjs --suite platform-live --channel chrome` during RTH: PLL-WATCHLIST / PLL-SCANNER finish; harness heap stays well under its limit.
2. `node scripts/acceptance/budgets.mjs --phase live --channel chrome --minutes 10`: BUD-DATALAT `from` names the hub receive time, `matched` ≈ `slowSamples`; compare `source.p99` (old figure) with `p99` and `upstream`.

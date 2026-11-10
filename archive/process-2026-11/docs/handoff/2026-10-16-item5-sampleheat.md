# Item 5a — heat sampling (`Market.sampleHeat`): probe, proposal, digest-identical change

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** committed after the full suite; engine version 2

**Method:**
- The Oct 12 replay-4 range (12 CME instruments, cold seek to 16:58:00.604), run headless on the hash-verified scratch copy at below-normal priority, because the real desk was running.
- Persisted keyframes switched off in the harness, so the full cold engine work is measured.
- Old and new engines timed alternately under the same load; the old engine from an export of HEAD.
- Harness: scratchpad `p0/engine.mjs`, `p0/hwbench.mjs`.

## Probe: where `sampleHeat` time goes (current engine, wrappers add overhead)

| Part | Time | Calls | Per call |
|---|---|---|---|
| `sampleHeat` total | 17.9 s | 130,272 (12 markets × each 250 ms grid) | 137 µs |
| `heatWindow` (build the ±400-tick window from MBP + MBO) | 10.2 s | 130,200 | 78 µs |
| fine `sampleWindow` (delta) | 6.5 s | 126,936 | 52 µs |
| coarse `sampleWindow`, keyframes | 1.0 s | — | — |

Each sample walks about 1,130 MBP and 1,140 MBO price levels (MNQ at 16:50: about 4,060 MBP and 4,160 MBO) to build a window of about 530 levels.

## Proposal (as implemented)

`heatWindow` visits MBP bids, MBP asks, then MBO bids and MBO asks. For an MBO level inside the MBP range `[lowestBid, highestAsk]`, it reads the **MBP** sizes there, which the two MBP passes have already set. A Map keeps a key's first insertion position, so setting it again changes nothing; where MBP has no level, the size is 0 and nothing is set. Those MBO levels therefore can't change the result, and the change skips their lookups. Only MBO levels beyond the MBP range are processed, exactly as before. The output maps are identical in content and **in insertion order** (the order heat-column rows are written in), so the columns are identical.

**Considered and not adopted:**
- **Reusing the previous window when no book message arrived.** It was digest-identical on Oct 12, but it made sampling depend on message counters rather than on the book's contents. The existing randomized test (`desk-heat-window`, which edits book maps directly) correctly failed it, so it was removed.
- **A rewritten delta loop.** Equivalent, but no measurable gain (22.6 → 21.3 µs on a real book), so it was reverted.
- **Iterating map entries.** Slower (pair allocation).

## Gate and results

| Check | Result |
|---|---|
| **State digest at every 5-minute grid of the Oct 12 range, plus the final position** (`Market.stateDigest` + full signal-engine state, 12 markets × 10 times: 16:15–16:58, the recording starts about 16:10) | **120/120 identical** to the current engine |
| `heatWindow` on a real MNQ book (16:50 keyframe state): output vs HEAD | identical, including order |
| `heatWindow` per call, real MNQ book | **85 → 48 µs (−44%)** |
| `heatWindow` per call, whole cold seek (probe) | 99.6 → 67 µs (−33%) |
| `sampleHeat` total, cold seek (probe) | 22.9 → 17.9 s (−22%) |
| Cold seek, alternating timed runs under the same load | 57.8 / 57.4 s → 53.2 / 54.5 s (about −3.7 s, −6.5%) |
| Existing randomized equivalence test (`desk-heat-window`) | pass |
| Full suite | `node --test` 559: 550 pass, the 9 pre-existing guarded legacy failures; `tsc` 0; Python 227 with the same pre-existing failure |

`REPLAY_ENGINE_VERSION` is now **2** (fingerprint `35b0a140…1408`), so version-1 keyframes are no longer used. That includes those written by the desk currently running, which still has the old code loaded until it restarts. They are rebuilt by the next replays.

**Limit:** the remaining `heatWindow` cost is walking every MBP level, which keeps the window's row order. Removing it without changing that order would need the price book to keep its levels in a tick-ordered structure, a larger change not made here.

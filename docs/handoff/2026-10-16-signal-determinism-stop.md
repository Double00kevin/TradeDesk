# Item 2 — replay signal determinism: stopped before coding

**Date:** 2026-10-16 · **Author:** Claude (Code session) · **Status:** STOPPED per instruction ("if live is not behaviourally unchanged, stop and report before coding"). No code changed. Decision needed.

**Approved instruction:** `idle(nowUs)` already receives data time; stamp `group.arrived` with the event's `receiveUs` and compare against `nowUs` (25 ms in µs) instead of `performance.now()`. Live must stay behaviourally unchanged. Add a test that two cold replays with desk timers on publish identical signals.

## Finding: as specified, the change alters live behaviour

1. **`nowUs` is not a running clock.** `Market.flush()` calls `this.signals.idle(this.stats.lastTime)` (`server/desk/market.mjs:498`). `stats.lastTime` is the source time of that market's **last trade** (`market.mjs:228`; `:139` for level-1 prints). It only advances when a new print for that market arrives.
2. **Consequence for a data-time comparison in `idle()`.**
   - Between prints, `nowUs` equals the time of the group's last print, so `nowUs − arrived` is 0 and the group never closes from `idle()`.
   - When the next print arrives, `trade()` updates `arrived` to that print's time before the next flush, so the difference is still 0.
   - **Net effect: `idle()` would effectively never close a group.** Groups would close only on a key change in `trade()` (`server/desk/signals.mjs:88`).
3. **Live impact.**
   - **Emission delay.** A finished sweep is published only when that market's next differently-keyed print arrives. In a quiet market that can be seconds or minutes later; today it is about 25–75 ms (50 ms flush timer, 25 ms threshold).
   - **Grouping change.** Prints with the same aggressor order id that arrive more than 25 ms apart are split into two groups today, but would be merged.
   - Both change which sweeps are published and when. P0 rows 28–29 already show the effect: replays without the flush timer, which is the same as "`idle()` never closes", publish different NQ sweep signals from replays with it.
4. **`receiveUs` isn't available where the stamp would be taken.** The desk's receive time exists only in the recorder (`server/desk/recorder.mjs:88`, `Date.now()` in live) and as the recorded line prefix. `ReplaySession` strips it before `Market.apply` (`server/desk/replay.mjs:140`, `line.slice(1)`). `T` field 10 (`receiveTime`) is the provider's own timestamp (`Clock.Us(x.Ssboe, x.Usecs)` in `scripts/rithmic_bridge/Worker.cs`), not the desk's receipt.

"Live data time ≈ wall time" holds for the clocks themselves. It does not hold for `nowUs` as passed to `idle()`, because that value stops while no prints arrive.

## Proposal (for decision): leave live untouched; replay emulates live's flush deterministically

- **Live:** no change. `performance.now()` stamps and the 50 ms wall-clock flush calling `idle()` stay exactly as they are.
- **Replay:** decide group closing as a **pure function of recorded receive times**, emulating live's flush grid:
  - Live closes an open group at the first 50 ms flush that comes more than 25 ms after the group's last print. In replay, with recorded receive times standing in for wall time, that is the first multiple of 50 ms (on the replay's receive-time axis) strictly after `lastPrintReceiveUs + 25 ms`.
  - Before processing a new print at receive time `R`, and at each 250 ms heat grid tick `R = gridUs` (already deterministic), close the open group if that flush time is ≤ `R`.
  - No extra persisted state and no new timer. Checkpoints and restore are unaffected because the rule depends only on the stream.
  - Replay markets stop calling `idle()` from the wall-clock `Market.flush()`. Iceberg-order pruning (`orders.size > 20000`) moves to the same deterministic tick in replay.
- **Required plumbing:**
  - `ReplaySession` passes each line's `receiveUs` to its line listeners, as an extra argument; the existing signature is otherwise unchanged.
  - `replayLine` hands it to the market.
  - `SignalEngine` takes an optional replay clock. When none is given (live), the current `performance.now()` path runs unchanged.
- **Behaviour:** replay reproduces what live would have published, within live's own ±50 ms flush-phase jitter, and does it identically on every run, at any replay speed, and across resume.
- **Tests:**
  1. Two cold replays of the same range with desk timers on publish identical signals (the requested test).
  2. A resumed replay publishes the same signals as a cold one.
  3. With no replay clock (live), signals are unchanged against a fixed-input fixture.
- **Files:** `server/desk/signals.mjs`, `server/desk/market.mjs` (flush: skip `idle()` for replay markets), `server/desk/replay.mjs` (listener argument), `server/desk/service.mjs` (`replayLine`/`buildReplay` wiring), plus one new test file.
- **Note:** this touches replay-state files, so the P3 `REPLAY_ENGINE_VERSION` lock should start after it lands.

## Alternatives considered

- **Use the replay heat grid (250 ms) as the idle clock.** Simpler, but closes groups 25–275 ms after the last print instead of live's 25–75 ms, so replay would merge more prints than live did.
- **Apply the data-time rule to live too.** Rejected: it changes live behaviour as described above.

## Decision needed

Approve the replay-only emulation above (live unchanged), or specify another rule.

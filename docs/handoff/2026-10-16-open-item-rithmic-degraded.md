# Open item — Rithmic "degraded — service-error (market-data)" chip (not yet investigated)

**Date:** 2026-10-16 · **Seen by:** Kevin + Claude (chat session), during the real-desk replay acceptance · **Status:** OPEN, deliberately not chased on a Friday close

**Observed (live desk, ~15:38–15:48 CT):**
- Rithmic chip amber: "degraded — service-error (market-data)". Per `server/desk/service.mjs` `sourceState`, this means logged in with subscriptions working, but the SDK raised a service-error alert.
- Live ES trades flowed normally the whole time (Time & Sales updating, REC count climbing ~6.5 M msgs).
- The **live** ESZ6 DOM footer read `book empty + MBO · spread 1 tick · traded since session`, while a replay ESZ6 DOM read `book ready + MBO`. Depth numbers were displayed on the live DOM, so MBO was present; the MBP book image may not have arrived.

**Not done:** no log inspection, no bridge restart, no desk restart (standing rules; nothing was at stake for the replay work).

**Next check (at the next market open):** does the chip go green and the live DOM read `book ready`? If not, inspect the bridge's status lines for the service-error detail and whether the book image request for ES was refused. Possibly related to the "Rithmic degraded" note in RUNBOOK's live check.

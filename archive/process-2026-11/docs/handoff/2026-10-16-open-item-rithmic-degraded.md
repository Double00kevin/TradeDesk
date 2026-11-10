# Open item — Rithmic "degraded — service-error (market-data)" chip (closed October 21: market-depth entitlement)

**Date:** 2026-10-16 · **Seen by:** Kevin + Claude (chat session), during the real-desk replay acceptance · **Status:** CLOSED October 21 — Kevin updated the Rithmic market-depth subscription (CME); the desk then showed the chip green, the live DOM "book ready + MBO" and book images rp 0 with rows (STATUS, October 21 acceptance)

**Observed (live desk, ~15:38–15:48 CT):**
- Rithmic chip amber: "degraded — service-error (market-data)". Per `server/desk/service.mjs` `sourceState`, this means logged in with subscriptions working, but the SDK raised a service-error alert.
- Live ES trades flowed normally the whole time (Time & Sales updating, REC count climbing ~6.5 M msgs).
- The **live** ESZ6 DOM footer read `book empty + MBO · spread 1 tick · traded since session`, while a replay ESZ6 DOM read `book ready + MBO`. Depth numbers were displayed on the live DOM, so MBO was present; the MBP book image may not have arrived.

**Not done:** no log inspection, no bridge restart, no desk restart (standing rules; nothing was at stake for the replay work).

**Next check (at the next market open):** does the chip go green and the live DOM read `book ready`? If not, inspect the bridge's status lines for the service-error detail and whether the book image request for ES was refused. Possibly related to the "Rithmic degraded" note in RUNBOOK's live check.

**Checked October 18, 22:35 CT (Claude, read only; desk started by Kevin, no restart):** chip still amber, live ESZ6 DOM still `book empty + MBO`. Recordings show the market-by-price book is refused for all 12 subscribed futures since Oct 16: the book image (`QI`) returns rp 13 with no rows (twice per instrument) and no `Q` updates arrive; MBO (`DE` rp 0), best bid/ask and trades are normal. On Oct 12 the same bridge build (`runtime/rithmic-live/bin`, dated Oct 11) received images rp 0 (~790 bid / 460 ask rows) and `Q` updates every hour (6 K–131 K per hour overnight, 0.3–0.6 M per hour in the day). So the change is outside TradeDesk (inference, unconfirmed: rp 13 = not permitted — a market-depth entitlement change for this login). The bridge's `Alert` handler records only "service-error (market-data)", not the alert's text or code — fix listed in STATUS (October 18 fix batch). Count script: `runtime/claude-evidence/acceptance-20261018/rithmic_qi_count.py`.

**October 21 (branch `fix/oct18-acceptance-defects`, offline):** the bridge now carries the alert's text and code into the source status (chip tooltip, Connection dialog, desk log), and the live DOM says "price book refused (rp N)" when the book image is refused. Needs a bridge rebuild; check at the next desk start.

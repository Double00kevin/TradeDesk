# Credential helper refused the Alpaca keys — fix (`fix/credstore-alpaca-target`, October 31, 2026)

## What happened, in plain words

After the Alpaca feed was installed, Kevin ran `TradeDesk.cmd alpaca-keys`, typed his two keys, and got "Windows Credential Manager refused the write". Nothing was saved. The cause is not Windows and not Alpaca: TradeDesk's own small helper program that reads and writes secrets in Windows Credential Manager only accepts a fixed list of secret names, and that list named the Schwab token only. The Alpaca change (PR #109) added a new secret name but never added it to the helper's list, so the helper refused it. The fix adds the name to the list. The helper is rebuilt by the desk's start (its source is newer than the built copy), so the fix reaches the desk with the next install.

## Visible outcome

- `scripts/desk/CredStore.cs`: the `Allowed` list names `com.tradedesk.local.alpaca/api_keys` beside the Schwab token; a comment says what the list is and that a test checks it.
- `tests/desk-alpaca.test.mjs`: a new test reads the helper's source and asserts the `Allowed` list is exactly the two targets the desk code uses (`ALPACA_TARGET` from `server/desk/alpaca.mjs`, `SCHWAB_TARGET` from `server/desk/schwab.mjs`), so a future target cannot be added to the code without the helper. (The suite uses `MemoryCredStore`, which is why the fifteen reviews and the gate never saw this.)
- Nothing else changes: no credential is read or written by this fix; the helper's refusal of every other name is kept (exit 2).

## Checks actually run

- `tests/desk-alpaca.test.mjs`: 35/35 (the new test included).
- The helper compiled from the fixed source with the launcher's compiler (`csc.exe` v4.0.30319, the same command `Ensure-CredStore` in `scripts/desk/TradeDesk.ps1` uses) into a scratch folder, then run read-only:
  - `read com.tradedesk.local.alpaca/api_keys` → exit 1 (name allowed, nothing saved) — the installed October 10 helper answers `usage: read|write <allowlisted target>`, exit 2;
  - `read com.tradedesk.local.other/x` → usage, exit 2 (unknown names still refused).
  - No `write` was run: a write would create a credential entry, which is Kevin's action.
- `node scripts/ci/local-gate.mjs` on the branch head (posted on the PR).

## Limits

- The test is a source-text check of the C# allow list (the tests cannot compile C#); the compiled behaviour was checked by hand as above.
- The fix reaches the desk through an install (the operating policy changes the live checkout only that way). Once the fixed source is on the live checkout, `TradeDesk.cmd alpaca-keys` rebuilds the helper itself before saving (it calls the same `Ensure-CredStore`), and the running hub starts the helper afresh on every read, so no further restart is needed for the keys to be saved or seen; the launcher also rebuilds the helper at start when `CredStore.cs` is newer than `runtime\desk\bin\TradeDesk.CredStore.exe` (about a second). The install script's "no unprepared build" rule must allow this rebuild explicitly (the October 31 script refuses it) and assert afterwards that the built helper is newer than its source.
- After the install, Kevin runs `TradeDesk.cmd alpaca-keys` again and then switches the Alpaca source on (Alpaca off and on in Connection & recording, or a desk restart).

## Install result (added after the run, October 31, 10:24 CT)

Merged as `main` f5578ef (PR #113 pinned to 1d377e1) and installed on the live desk at 10:24 CT by the guarded procedure adapted for the helper rebuild inside the start (`runtime\claude-evidence\deploy-main-20261031b\install.ps1`, reviewed before the run): clean stop 10:24:46 CT, fast-forward e53cbee → f5578ef, start 10:24:52, helper rebuilt 10:24:54 (asserted newer than its source and than the start), hub 44272 healthy 10:24:55, Rithmic and Schwab connected, recorder 0 failures. Desk down 5.4 s; markets closed, nothing to lose. The installed helper now answers exit 1 ("nothing saved") for the Alpaca name and still refuses unknown names. Evidence: `runtime\claude-evidence\deploy-main-20261031b\REPORT.md` (desk PC, not in git). The "Limits" paragraph above describes the state before this install.

## Desk checklist

1. Install — **done (above)**. 2. Kevin: `.\TradeDesk.cmd alpaca-keys`, then Alpaca on. 3. The live Alpaca check on the next trading day.

# JSON responses declare `charset=utf-8` — October 30, 2026

**STATUS: IMPLEMENTED, focused checks below; merged / installed state in STATUS.** Branch `fix/json-charset`. Origin: the live desk check of the TraderBot snapshot endpoint ([handoff](2026-10-29-traderbot-snapshot.md), October 30): read from Windows PowerShell 5.1 (`powershell.exe`, the PowerShell every Windows PC has), the explanatory text fields showed mojibake ("â", "Ã") for every non-ASCII character (–, ×, ÷, Σ, →) because the hub sent `Content-Type: application/json` with no charset and `Invoke-RestMethod` then decodes the body as Latin-1. Numbers, codes and ids were never affected; PowerShell 7, curl and Node decoded correctly.

## Visible outcome

Every JSON response of the hub (`send` in `server/hub.mjs`, and the snapshot route's own success path in `server/desk/snapshot.mjs`) now carries `Content-Type: application/json; charset=utf-8`. Windows PowerShell 5.1 decodes the text fields correctly. No body, status, route or behaviour changes; requests are untouched (the hub's POST check still compares the request's `Content-Type` to `application/json`, as the desk's own fetches send it).

## Changes

| File | Change |
|---|---|
| `server/hub.mjs` | `send`: the JSON content type declares `charset=utf-8` (one line, with a comment). |
| `server/desk/snapshot.mjs` | The snapshot route's 200 path writes the same header. |
| `tests/desk-snapshot-route.test.mjs` | Header assertion updated; the Windows PowerShell 5.1 read now asserts that the em dash of `freshness.basis` survives the decode (fails on the undeclared charset). |
| `docs/SNAPSHOT_API.md` | One sentence under Commands: the charset is declared; what a reader of an older build can do. |

## Checks actually run

- `node --test tests/desk-snapshot-route.test.mjs` (scratch hub on its own port, the live desk untouched): **4/4**. Negative check: with the snapshot route's charset removed again the new assertion fails ("PowerShell 5.1 decoded the UTF-8 text fields"), then the fix restored and 4/4 again. The test's own PowerShell now writes UTF-8 to the pipe (`[Console]::OutputEncoding`): on the OEM code page a correctly decoded → is best-fit to a control byte, which broke the JSON on the pipe before the fix of the test.
- `node --test tests/desk-snapshot-read-model.test.mjs`: **11/11**; `tests/desk-replay-engine-lock.test.mjs`: 2/2 — the read model and the engine fingerprint unchanged.
- Nothing else in the repository compares a response `Content-Type` for equality (searched `tests/`, `src/`, `scripts/`).

## Limits

- Not installed by this batch: the live desk runs 00db8f2 (installed October 30, 08:14 CT). Installing needs one more guarded stop / fast-forward / start (about 9 s of recording per instrument, measured on the October 30 install) — Kevin's wave-level decision; the snapshot endpoint works on the installed build, only the PowerShell 5.1 text decoding is affected until then.
- Until installed, a PowerShell 5.1 reader gets correct text with `[Text.Encoding]::UTF8.GetString((Invoke-WebRequest http://127.0.0.1:8740/api/desk/snapshot).RawContentStream.ToArray()) | ConvertFrom-Json`, or by using PowerShell 7.

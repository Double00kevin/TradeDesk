# fix/looks-r8-harness — E10 held-wall search and an enlarged E20 strip (Wave 1, harness)

Acceptance looks harness only (`scripts/acceptance/checks/looks.mjs`, new `scripts/acceptance/lib/png.mjs`, tests). No desk, engine, study or budget change; no check loosened. The two open harness items of the [looks round 8 review](2026-10-25-looks-r8-review.md) listed in STATUS Wave 1.

## 1. E10 — the held band style (review open item 2)
The round-7 harness already took a second screenshot framed on a wall that ended **held or broken** (`findBook('wallHeldBroken')`); on both replay days that wall was a broken one, so the held style was in no picture and the reviewer could not judge it.

- New search kind **`wallHeld`** (`pickNow` / `pickScan`): a confirmed wall whose end is `held`, by the same session preference (RTH, then the overnight session, a post-close one only as a stated fallback); candidates, broken and pulled walls never qualify.
- `wallLook`: when no framed wall so far ended held, a **third screenshot** `looks-E10-wall-3-held.png` framed on one that did (the primary at the target, else the whole-day scans of every instrument), with the wall's readings; or the statement "no confirmed TD Wall that ended held was found on <day>" with where the harness looked. The E10 look's description names it.
- Test (`tests/acceptance-looks.test.mjs`, hand-built walls): the newest held RTH wall wins over an older one; broken / pulled / candidate never qualify; overnight, then post-close fallback; null when the day has none (so looks.md states it); `wallHeldBroken` still takes either.

## 2. E20 — the strip enlarged (review evidence notes)
The reviewer judged the strip cells on 3× / 8× nearest-neighbour crops made by hand from `looks-E20-regime.png`. The harness now writes that picture itself.

- `scripts/acceptance/lib/png.mjs`: a minimal PNG reader / writer (8-bit RGB or RGBA, not interlaced — what Chrome's screenshots are; anything else is refused, not guessed; zlib only, no dependency) with `enlarge` (every pixel an sx × sy block) and `enlargePng`.
- `stripZoom` in the E20 look: after the first screenshot, the chart canvas rows the strip occupies (`data-regime-strip` y / h, ± 2 px) are screenshotted with the pointer parked and written as `looks-E20-regime-strip-zoom.png` at **4× wide and 8× tall** — the same pixels as the first screenshot, nothing redrawn. looks.md says so, with the strip's height and each cell's width in the enlargement, or why no enlargement was made (no strip cells drawn; canvas not located).
- Tests (`tests/acceptance-png.test.mjs`, values by hand): CRC-32 check value; encode → decode round trips (RGBA 3 × 2, RGB 2 × 2); a PNG built by hand with one row per filter type (Sub, Up, Average, Paeth) decoded to the hand-computed pixels; enlargement of a 2 × 1 image by 3 × 2, directly and through the PNG form; a 16-bit PNG and a non-PNG refused.
- Checked on a real screenshot (desk PC, read only): `runtime\acceptance\2026-10-25\run-003435\screens\looks-E20-regime.png` decodes as 1575 × 771 RGB; its strip rows enlarged 4× / 8× show the cells readable (session scratch file, not kept).

## Checks actually run (desk PC, separate worktree; no browser, desk or live run)
- `node --check scripts/acceptance/checks/looks.mjs`: OK.
- `node --test tests/acceptance-png.test.mjs tests/acceptance-looks.test.mjs`: **36 / 36 pass**; `tests/acceptance-harness.test.mjs`: 17 / 17.
- The real-screenshot decode above.
- Not run: a looks run on the desk (the next round-9 run of E10 and E20 is the first real use; one job at a time, after the current PRs are installed).

## Limits
- A held wall may not exist on a replay day; then looks.md states it and the held style stays CANNOT-JUDGE for that day, as the review allowed.
- The enlargement is nearest neighbour by whole factors; cell edges are exact, text is blocky (it is for reading colours and styles, not labels).
- `docs/ACCEPTANCE.md` is unchanged: the look descriptions live in the harness, not in the generated matrix.

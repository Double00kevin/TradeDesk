# Looks round 8 — independent review (October 25, 2026)

Build `535632c` (PRs #80/#81). Two fresh reviewers that had not seen the code each judged one run. Their only inputs
were `looks.md`, `screens\`, DEFINITIONS, ACCEPTANCE and STUDIES, and the brief in the
[session handoff](2026-10-25-session-handoff.md). Claude then checked the verdicts against each look's "View" and
"Look for" in `looks.md` and the existing screenshots. No new capture or test was run. **No PROJECT / STATUS counts
changed.**

**Whole-look rule.** A look is PASS only when everything its "View" and "Look for" ask is visibly right **and** every
readable number agrees with the harness (display rounding allowed). A look where only some of that could be checked is
**CANNOT-JUDGE (incomplete)**. Its verified subchecks are listed, but they do not make the look PASS.

| Run | Replay day | PASS | FAIL | CANNOT-JUDGE |
|---|---|---|---|---|
| `runtime\acceptance\2026-10-24\run-235003` | 2026-10-23 | 17 | 0 | 2 (E10, confluence) |
| `runtime\acceptance\2026-10-25\run-003435` | 2026-10-12 | 13 | 0 | 6 (F13.03, E08, E18 day limits; E10, confluence, dom-important incomplete) |
| **Both** | | **30** | **0** | **8** |

Every readable number agreed with the harness, allowing for display rounding. No look FAILs.

**Corrections to this report's first version (commit `8a21ce5`):**
- The 10-12 table was miscounted: 16 PASS / 0 FAIL / 3 CANNOT-JUDGE, not 17.
- Three looks marked PASS had parts that were never verified, and are now CANNOT-JUDGE (incomplete): E10 on both days (held), confluence on 10-12 (hover member list), dom-important on 10-12 (the "PASS (current and overnight only)" label).
- E20's cell styles were listed as unverified. They are now verified on 10-12 from an enlarged crop of the existing screenshot (see E20 below).

## Verdicts per look
| Look | 10-23 | 10-12 | Verified subchecks / why incomplete |
|---|---|---|---|
| F07.01 drawings | PASS | PASS | All 14 types drawn as named. Fib / projection / fan / measure / R:R labels = harness, to the tick. "Undo exact" is the automated DRAW-TYPES check, not part of this look. |
| F07.04 crosshair | PASS | PASS | Linked line on the same instrument only. The crosshair tag is clear of the last-price tag and the countdown. "5m · CME time" is whole. |
| F09.06 TPO letters | PASS | PASS | Split columns, POC row colour, no "zoom". |
| F13.03 reload | PASS | CANNOT-JUDGE (day limit) | 10-23: ×2, pulled 0 / consumed 137, through, threshold 63. 10-12: no band anywhere that day. |
| F13.05 wall + DOM | PASS | PASS | Peak / threshold / state = harness. DOM W row outlined. |
| E10 walls | CANNOT-JUDGE (incomplete) | CANNOT-JUDGE (incomplete) | Look for: states held / broken / pulled. **Verified:** pulled (both days) and broken (10-23 7685.00, 10-12 MNQZ6 30860.00), with labels, thresholds and absorbed % = harness. **Not verified:** held. No held wall is in frame on either day, and the harness's day scan framed a broken one; it did not state that no held wall exists. |
| E04 swing hover | PASS | PASS | Tooltip = harness string exactly. Developing leg dashed and labelled. |
| E08 pace | PASS | CANNOT-JUDGE (day limit) | 10-23: all 15 marks = harness; 11:40 ▲ and ▼ both visible (round-7 defect fixed). 10-12: the 30-minute baseline is not full before the target (all 22 marks match anyway). |
| E18 stop spotter | PASS | CANNOT-JUDGE (day limit) | 10-23: one entry = harness. 10-12: only 2 sweeps. |
| E20 regime | PASS | PASS | Strip sequence, readout and every hover = harness on both days. **Cell styles, 10-12:** an enlarged crop of the existing `looks-E20-regime.png` shows each state the harness lists, each in its own style: warming 11:17–22 and 11:35–44 (dark, dotted centre line), provisional Active 11:23 (hollow, blue edge), provisional Normal 11:45 (hollow, grey edge — distinct from warming, the round-7 defect), no data 11:32–34 (hatched), confirmed cells filled. **10-23:** the harness's table lists every minute 11:17–11:56 as "strong: regime … current", so only confirmed cells exist there. The other styles were judged on 10-12. |
| delta-pct | PASS | PASS | |
| candle-stats | PASS | PASS | All 14 labels exact. |
| annotations | PASS | PASS | Note at its bar and price; count line steps 0 → 1 at 11:46; status "1 / 1". |
| text | PASS | PASS | Text at its price (harness 7678.50 / 7854.50). The line-style question is listed under "Not settled". |
| dom-volume | PASS | PASS | Plain / split / no-side / % session = harness. |
| ua-tracker | PASS | PASS | 10-23: all 30 levels checked by pixel position. |
| confluence | CANNOT-JUDGE (incomplete) | CANNOT-JUDGE (incomplete) | **Verified:** bands, label members and the status line = harness on both days. **Not verified:** DEFINITIONS "hover lists members". No hover screenshot exists on either day. On 10-23 the harness's hover read at the band returned nothing at all (`looks.md` line 413). On 10-12 no hover read named the band. |
| dom-important | PASS | CANNOT-JUDGE (incomplete) | 10-23: all 11 levels equal between chart and DOM, prior-session level framed in both (round-8 item). 10-12: the View needs a replay holding the previous session, and that day has none. **Verified on 10-12:** the current and overnight rows = chart. |
| F19.05 high contrast | PASS (first look) | PASS (first look) | Chart, DOM and pop-out legible. By its own Look for these screenshots are a first look; acceptance of F19.05 still needs Kevin's monitors. |

## Open items (none contradicts a number)
1. **Confluence hover member list — unproven, possible desk defect.** PR #81 claims the hover lists the members.
   The harness hover read at the band returned nothing, so no hover screenshot was taken. Members appear only by name
   in the band label. Next: check in the desk whether the hover shows members; if it does, fix the harness read
   point.
2. **E10 held state — not shown on either day.** The harness should search specifically for a held wall, or state
   that none exists, as its View allows.
3. **Bid/ask notch on a displaced tag** is not visible in any picture.
4. **Harness: E20 "≠" rows** at the start of its heat coverage (10-23 11:30; 10-12 11:30–11:31) come from the harness
   having no confirmed regime yet. The desk is right. The harness should skip the comparison until it has a regime.

## Cosmetic (residuals batch)
- Tooltips extend into the price-axis column and hide the crosshair price tag and axis labels: E04 on both days
  (Claude confirmed on 10-23), and the E20 hover at 11:57 on 10-12.
- Left-edge time labels drawn as fragments ("5:00", ":05", "4").
- Lower-pane axis tags abbreviated ("thresho. 64.0", "pric. 7676.50"). The values are readable, but this is not the "unclipped" look round 8 aimed for.
- Annotations "outside" series at the pane top edge hidden under the status text (10-23).
- Crosshair tags overprint grid labels (F07.04 10-12; known round-7 residual). UA-T open line through the OHLC
  header; the bottom price-axis label is cut by the pane divider; a broken-wall label is crossed by the forming candle.

## Not settled
- Text on Chart: the "line to the right edge" is drawn as a band about 2 ticks tall. Is that the intended style?
- No countdown on 1-minute charts at 11:58:00 (a bar with no prints yet), while RTY at 15:02 shows one.
- The dom-important DOM header reads "vol 1.21M (?37)"; the "(?37)" part is unexplained.
- E08 10-12, 11:53: whether a separate ▲ glyph is drawn under the "▲ 3.0×" plate can't be seen at 1:1.

## Evidence notes
- **Checked by Claude:**
  - every verdict, against its look's View / Look for in `looks.md`
  - the 10-23 confluence hover reading (`looks.md` line 413)
  - the 10-23 E04 tooltip claim (`looks-E04-swing-hover.png`)
  - the E20 strips on both days: enlarged nearest-neighbour crops of the existing `looks-E20-regime.png` (strip rows
    498–520 px, 3× wide, 8× tall), checked against the harness's per-minute table
- **The crops** are working files only, not committed. The original screenshots stay in `runtime\acceptance\` (not in git).
- **The other values quoted** rest on the reviewers' reading of the screenshots.

## Acceptance
These verdicts are proposals only. A look that PASSes here still needs the bookkeeping rule in the session handoff
(current build, checks PASS) before any PROJECT note or count changes. CANNOT-JUDGE (incomplete) looks need the missing
part shown before their rows can be accepted.

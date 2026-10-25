# Looks round 8 — independent review (October 25, 2026)

Build `535632c` (PRs #80/#81). Two fresh reviewers that had not seen the code, one per run. Their only inputs were
`looks.md`, `screens\`, DEFINITIONS, ACCEPTANCE and STUDIES, and the brief in the
[session handoff](2026-10-25-session-handoff.md). Claude spot-checked three things itself: the 10-23 confluence
CANNOT-JUDGE (against `looks.md`), the 10-12 E20 strip (against `looks-E20-regime.png`) and the 10-23 E04 tooltip
claim (against `looks-E04-swing-hover.png`). The three 10-12 CANNOT-JUDGE reasons match the day limits named in the
handoff. **No PROJECT / STATUS counts changed.**

| Run | Replay day | PASS | FAIL | CANNOT-JUDGE |
|---|---|---|---|---|
| `runtime\acceptance\2026-10-24\run-235003` | 2026-10-23 | 18 | 0 | 1 (confluence: hover members) |
| `runtime\acceptance\2026-10-25\run-003435` | 2026-10-12 | 17 | 0 | 3 (F13.03, E08, E18 — the expected day limits) |

Every number the reviewers could read agreed with the harness, allowing for display rounding.

## Verdicts per look
| Look | 10-23 | 10-12 | Notes |
|---|---|---|---|
| F07.01 drawings | PASS | PASS | Fib / projection / fan / measure / R:R labels = harness (tick rounding) |
| F07.04 crosshair | PASS | PASS | Crosshair tag clear of the last-price tag and countdown; "5m · CME time" whole |
| F09.06 TPO letters | PASS | PASS | Split columns, POC row colour, no "zoom" |
| F13.03 reload | PASS | CANNOT-JUDGE | 10-23: ×2, pulled 0 / consumed 137, through, thr 63. 10-12: no band that day |
| F13.05 wall + DOM | PASS | PASS | Peak / threshold / state = harness; DOM W row outlined |
| E10 walls | PASS | PASS | Broken and pulled shown; **held not in frame on either day** |
| E04 swing hover | PASS | PASS | Tooltip = harness string exactly |
| E08 pace | PASS | CANNOT-JUDGE | 10-23: all 15 marks; 11:40 ▲ and ▼ both visible (round-7 defect fixed). 10-12: baseline not full (all 22 marks match anyway) |
| E18 stop spotter | PASS | CANNOT-JUDGE | 10-12: only 2 sweeps |
| E20 regime | PASS | PASS | Strip sequence, readout and every hover = harness. Cell styles: see open items |
| delta-pct | PASS | PASS | |
| candle-stats | PASS | PASS | All 14 labels exact |
| annotations | PASS | PASS | Count line steps 0 → 1 at 11:46; status "1 / 1" |
| text | PASS | PASS | |
| dom-volume | PASS | PASS | Plain / split / no-side / % session = harness |
| ua-tracker | PASS | PASS | 10-23: all 30 levels checked by pixel position |
| confluence | CANNOT-JUDGE | PASS | Bands, labels and status = harness; **hover member list shown on neither day** |
| dom-important | PASS | PASS (current / overnight only) | 10-23: prior-session level framed in chart and DOM (round-8 item). 10-12: no prior session |
| F19.05 high contrast | PASS (first look) | PASS | |

## Open items (none contradicts a number)
1. **Confluence hover member list — unproven, possible desk defect.** DEFINITIONS says the hover lists members, and
   PR #81 claims to add them. On 10-23 the harness's hover read at the band (chart 3) returned **nothing at all**
   (`looks.md` line 413), so no hover screenshot was taken; on 10-12 none of the hover reads named the band. Members
   appear only by name in the band label. Next: check in the desk whether the hover shows members; if it does, fix
   the harness read point.
2. **E20 cell styles — not judgeable from these pictures (harness/view).** The strip is about 5 px tall at 1:1
   (Claude confirmed on `looks-E20-regime.png` for 10-12). On 10-23 the frame has no provisional, warming or no-data
   cells. Needed: a cropped / zoomed strip shot, and on 10-23 a frame just after a gap or session start.
3. **E10 held state** is not in frame on either day, although the harness search was added in PR #81.
4. **Bid/ask notch on a displaced tag** is not visible in any picture.
5. **Harness: E20 "≠" rows** at the start of its heat coverage (10-23 11:30; 10-12 11:30–11:31) come from the harness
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

## Acceptance
These verdicts are proposals only. Rows whose looks PASS here still need the bookkeeping rule in the session
handoff (current build, checks PASS) before any PROJECT note or count changes.

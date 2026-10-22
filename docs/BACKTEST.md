# Pattern Builder backtest — simulated costs and result export

Rows: PROJECT F15.05 / E13 (simulated costs decided by Kevin, October 17). Code: `simulateCosts`, `runRule`, `ruleReport` in `src/desk/backtest.ts`; settings validation `checkCosts` / `normalizeCosts` in `src/core/pattern.mjs` (`COSTS_VERSION` 1); panel `src/desk/panels/backtest-panel.ts`. Tests: `tests/desk-backtest-costs.test.mjs` (hand-worked values below, and the real panel under the fake DOM), `tests/desk-replay-causal.test.mjs`.

**Every result is hypothetical.** Both the no-cost result and the costed result are calculations on recorded or historical bars. Nothing is sent to a broker; no order exists. The panel, the JSON and the CSV say so on every result.

## The two results, side by side

- **No-cost** (unchanged, the original analysis): entry at the signal bar's close, exit at the close `horizon` bars later, every hit counts, no fees or slippage. Ticks per contract.
- **Costed** (new): the same hits, each simulated as a hypothetical order with the cost settings below. Shown beside the no-cost result for All / In-sample / Out-of-sample; the comparison table and its CSV gain costed columns.

Both use only complete bars up to the hit's exit bar. The forming bar is never read, and a hit whose exit bar is not complete is left out of both results (`exitPending`), so neither can use data after the replay position.

## Cost settings (saved with the rule)

`rule.costs` = `{ version: 1, quantity, feePerUnit, slippageTicks, fill, delayBars }`. Saved with the rule on the desk server (a change makes a new revision) and validated by `validateRule` on both client and server. A rule saved without costs runs with the defaults.

| Setting | Meaning | Range | Default |
|---|---|---|---|
| `quantity` | Contracts (futures) or shares (stocks) per hit | whole number 1–100000 | 1 |
| `feePerUnit` | Fee in the instrument's currency per contract/share **per side** (charged on the entry fills and again on the exit) | 0–10000 | 0 |
| `slippageTicks` | Ticks against the position on **each** fill (entry and exit) | whole number 0–1000 | 0 |
| `fill` | `touch`: a fill needs a trade at the order price; `through`: a fill needs a trade beyond it | `touch` · `through` | `touch` |
| `delayBars` | Complete bars after the signal bar during which the order cannot fill yet | whole number 0–500 | 0 |

## The simulated order (per hit)

1. **Order.** When signal bar *i* completes, a hypothetical limit order for `quantity` at the signal close *P* (the no-cost entry price) — a buy for long, a sell for short.
2. **Working bars.** Bars *i*+1+`delayBars` through the exit bar *j* = *i*+`horizon`, only while they are in the signal bar's session (`sessionOf` of the bar start equals the signal bar's). The order is cancelled at the end of its session, and at the end of bar *j*. The delay counts bars, not time: a data gap between bars is not a bar.
3. **Fill in a working bar** (long; short is the mirror, with high and "above"):
   - **Traded through** — the bar traded below *P* (`low < P`): the remaining quantity fills at *P*, under either rule. Every seller beyond *P* would have reached the order first. A gap through *P* is filled at *P*, never at the better gap price (conservative).
   - **Touched only** — the bar's low is exactly *P*: under `touch`, the fill is the smaller of the remaining quantity and the **volume traded at *P* in that bar** (footprint at that tick: buy + sell + unknown-side volume; cancelled trades are not in the footprint). Under `through`, nothing fills.
   - **Not reached** — `low > P`: nothing fills.
   - **Volume at the price unknown** — a touched-only bar under `touch` whose footprint is missing or incomplete (a history bar without its volume profile): the fill cannot be known. The hit's costed result is **unknown** and left out of the costed statistics (counted and flagged), never guessed.
   - Partial fills add up across working bars until the quantity is complete. It is assumed every contract traded at *P* reached this order (queue position is not modelled): an upper bound, flagged.
4. **Exit.** The filled quantity exits at the close of bar *j* (the no-cost exit), whatever the delay. Unfilled remainder is cancelled.
5. **Prices with slippage.** Entry fill = *P* + `slippageTicks` (long; − for short); exit fill = close(*j*) − `slippageTicks` (long; + for short).
6. **Status.** `filled` (all of `quantity`), `partial` (some), `unfilled` (none: reason `not-reached`, `delay-past-exit` when 1+`delayBars` > `horizon`, or `session-ended`), `unknown` (see 3).
7. **Money.** Tick value = tick size × point value (contract multiplier; 1 for shares). Per hit: gross ticks per unit = (exit fill − entry fill) × direction = no-cost ticks − 2 × `slippageTicks`; fees = 2 × `feePerUnit` × filled; value = gross ticks × tick value × filled − fees. Fee in ticks per unit = 2 × `feePerUnit` ÷ tick value.
8. **Costed statistics** use filled and partial hits only: their *ticks* are net ticks per contract/share filled (gross ticks − fee ticks), so averages compare directly with the no-cost ticks; *value* totals use the filled quantity. When the point value is unknown, fees cannot be converted: costed ticks are after slippage only, values are empty, and a flag says so. MFE/MAE are measured from the entry fill over the bars after the last fill bar through *j* (0 when the order filled in bar *j*).

### Hand-worked examples (the tests use these numbers)

Bars in ticks, ES (tick 0.25, point value 50 → tick value 12.50 USD), long, horizon 3, signal bar 0 close *P* = 100.

| Bar | Low–High | Volume at 100 | Close |
|---|---|---|---|
| 1 | 101–103 | — | 102 |
| 2 | 100–102 | 2 | 101 |
| 3 | 99–104 | 4 | 104 |

- No-cost: 104 − 100 = +4 ticks = 50.00 USD.
- Quantity 5, `touch`, delay 0: bar 1 not reached; bar 2 touched, 2 fill; bar 3 traded through, 3 fill → `filled` 5. With slippage 1 and fee 2.00: gross = 4 − 2 = 2 ticks; fees 2 × 2.00 × 5 = 20.00; value = 2 × 12.50 × 5 − 20 = 105.00 USD; net ticks per unit = 2 − 4 ÷ 12.50 = 1.68.
- `through`: bar 2 does nothing; bar 3 fills 5.
- Delay 2: only bar 3 works → 5 fill there (through). Delay 3: `delay-past-exit`, `unfilled`.
- Quantity 5, `touch`, and bar 3 instead 100–104 with 1 at 100: 2 + 1 = 3 → `partial`, value uses 3.
- Short at the same *P*: bar 1 (high 103 > 100) is through → fills all at 100 − slip; exit at bar 3's close + slip. With slip 1: entry 99, exit 105, (99 − 105) = −6 ticks (no-cost −4).
- NQ (tick 0.25 × 20 = 5.00 USD/tick), CL (0.01 × 1000 = 10.00), a stock (0.01 × 1 = 0.01 per share): value = ticks × tick value × quantity.

## Result export (journal import format, step 9b / F16.04)

**Export report (JSON)** writes one object. Its fields are additive to the earlier report; journal import (F16.04) reads this format:

```
format: "tradedesk.backtest-result", formatVersion: 1, hypothetical: true,
label: "Hypothetical results — simulated on recorded/historical bars; not real trades or fills",
kind, note, generatedAt, market, symbol, bars,
rule { id, name, revision, reads, definition, references? }   // definition includes costs
settings { direction, exitAfterBars, minGapBars, trigger, outOfSampleFrom,
           costs { version, quantity, feePerUnit, feeBasis: "per side", slippageTicks, slippageBasis: "per fill", fill, delayBars } }
instrument { tickSize, pointValue, currency, exchangeTimeZone, tickValue }
coverage { completeBars, evaluated, warmup, unavailable, exitPending, firstBar, lastCompleteBar, historyDays, ranAt, replayPosition }
results { all, inSample, outOfSample,                           // no-cost (ticks per contract)
          heldOut { rule, sessions, inSessions, heldOutFrom, inSample, heldOut } }   // step 7b, null with < 2 sessions (docs/PATTERN.md#heldout)
costed { all, inSample, outOfSample,                             // null samples when no split
         counts { filled, partial, unfilled, unknown, notReached, delayPastExit, sessionEnded },
         units, totalValue, totalFees, flags, heldOut { inSample, heldOut } }
flags                                                            // no-cost flags (data limits)
hits [{ time, timeExchange, sample, entry, exit, ticks, value, mfeTicks, maeTicks,
        costed { status, reason, quantity, filled, fills [[timeUtc, qty]], entryFill, exitFill,
                 grossTicks, netTicks, fees, value, mfeTicks, maeTicks } }]
```

- Times: ISO UTC; `timeExchange` on the exchange clock. Prices as strings in the instrument's price format; ticks are numbers; values in `instrument.currency`, null when unknown (never 0).
- A costed summary is `{ hits, winRate, avgTicks, medianTicks, totalTicks, avgMfeTicks, avgMaeTicks, profitFactor, units, totalValue, totalFees }` (ticks per unit filled; value and fees in currency).
- **Export hits (CSV)** keeps its first nine columns and appends `costed_status, costed_reason, costed_filled, costed_entry, costed_exit, costed_net_ticks, costed_value_<CUR>, costed_fees_<CUR>, hypothetical` (the last is always `yes`).
- A journal importer must keep these records apart from executions and out of P&L (as the existing analysis records are), and should refuse an unknown `format` or a higher `formatVersion`.
- **Send to journal** saves the analysis record with `costs`, `costedResults`, `tickValue` and, per hit, `costed` (prices in ticks, fill times in UTC µs); the journal keeps and shows them, hypothetical ([JOURNAL](JOURNAL.md#analysis-costed)).

## Not built / limits

- Bars only: within a bar the order of trades is unknown, so a fill and the exit in bar *j* are both assumed possible; no tick-by-tick replay of the order.
- No queue position, market-impact, exchange or broker fee schedule, tiered or minimum fees, borrow costs, or currency conversion.
- Exit is always a market order at the exit bar's close; no stop or target orders.
- Delay in seconds and fills from recorded prints with the exit on the triggering print: optional settings `delaySeconds` and `fills: 'prints'` ([DEFINITIONS R8](DEFINITIONS.md#r8-print-fills); residuals batch). Defaults keep the rules above, so earlier results are unchanged; exported settings and per-hit `basis` / `exitBasis` appear only when used. The hits CSV from the panel carries the journal-import columns ([R9](DEFINITIONS.md#r9-csv-import)).
- Offline evidence only; Windows/browser/desk acceptance remains (handoff checklist).

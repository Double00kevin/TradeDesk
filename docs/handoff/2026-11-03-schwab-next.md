# November 3, 2026 — Chains cut short, futures and pairs in the picker (`feat/schwab-next`)

Kevin: fully use the Schwab market-data APIs. Built from [what Schwab really sends](2026-11-03-schwab-samples.md). This is step 1 of 4: next are deeper chart history, wider chains, and futures and forex as desk markets.

## What you see

- **Gamma panel:** if Schwab says it cut a chain short, the reason line says so. Schwab's reply has this field and the desk never read it. Whether it is ever true is not known yet.
- **Instrument picker, Stocks / ETFs (Schwab):** typing a term with a slash finds futures (`/ES`, nearest contract first) and currency pairs (`EUR/USD`, `EUR/`). A click, or ⓘ, shows Schwab's details. They say "details only for now" and can't be selected, because they can't go on a chart yet.
- **Details of a future or a pair:** Instrument, Reference and Quote sections, including tick and point value on futures. Forex leaves out Schwab's 52-week figures, which equal the day's high and low.

## What changed

- `server/desk/schwab.mjs`: `normaliseChain` keeps `truncated`; the look returns the flag's value; `findInstruments`, `details` and the search reply handle these symbols; `sub` refuses them.
- `server/desk/gex.mjs`: the reason line.
- `server/desk/service.mjs`: `schwab-details` accepts these symbols.
- `src/desk/context.ts`, `src/desk/instrument-info.ts`: the picker and the dialog.

## Checks

The local gate and the review are reported on the PR. The tests in `tests/desk-schwab-market-data.test.mjs` drive the real picker and dialog under the fake browser, with reply shapes from the [samples](2026-11-03-schwab-samples.md).

## Limits

- `/ES.*` and `EUR/.*` were sampled, but the search the picker sends for a full contract (`/ESZ26.*`) was not. The live check does that.
- Symbols with a `#`, such as `EUR/MXN#`, and `$BTC/USD` are not sampled. Their rows show details or say why not.
- A cut-short chain is reported, not repaired.

## Desk checklist

1. The look at a SPY and a `$SPX` chain reports `isChainTruncated`.
2. Picker on Schwab: `/ES` lists contracts, nearest first; `/ESZ26` finds itself; `EUR/USD` finds itself.
3. A click shows real details; tick and point value on `/ESZ26` read 0.25 and 50.
4. Pressing Select with `/ESZ26` typed adds nothing.
5. Picking SPY still works.

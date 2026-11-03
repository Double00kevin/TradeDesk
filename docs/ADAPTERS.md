# Asset adapters — the contract for a new instrument source (F17.04)

TradeDesk's own rules, written before the code of `feat/residuals-platform2` (October 22, 2026). Code:
[`server/desk/adapters.mjs`](../server/desk/adapters.mjs) (registry, declaration check, conformance run, the simulator as
the reference adapter). Line formats are those of [LIVE_PROTOCOL](LIVE_PROTOCOL.md#bridge-lines-stdout); this page says
which of them an adapter must, may and must not send. Analysis only: an adapter never places orders and never handles
credentials on the desk's behalf (a provider login stays the provider's own tool, as with R|Trader Pro and Schwab).

<a id="shape"></a>
## 1. What an adapter is

An adapter is a plain object (adapter API **1**):

| Field | Meaning |
|---|---|
| `api` | `1`. Any other value is refused ("unsupported adapter API"). |
| `id` | Source id: `^[a-z][a-z0-9-]{1,31}$`, not starting `replay-` (replays name their own groups). It is the first part of every market id the source serves: `<id>\|<EXCHANGE>:<SYMBOL>`. `rithmic`, `sim`, `schwab` and `alpaca` are reserved for the built-in sources (Alpaca is itself registered through this registry as a built-in adapter, `server/desk/alpaca.mjs`). |
| `version` | `major.minor.patch` of the adapter. Shown with the source status. |
| `label` | What the instrument picker and the source status call it (≤ 60 characters). |
| `capabilities` | One entry for **every** capability of the matrix (`CAPS` in `src/core/capabilities.mjs`: trades, side, quotes, depth, mbo, orderIds, sequence, tradeHistory, barHistory, greeksOI, conditions, corrections, realtime, entitlement, session) as `[state, reason]`; state one of `yes · entitlement · conditional · not-implemented · no · synthetic · unknown` (`recorded` is the desk's own state for replays). The reason is the sentence the capability table shows. This declaration *is* the source's row set in the capability matrix: features (DOM, footprint, heatmap, …) are enabled, limited or disabled from it with that reason (`featureState`). |
| `exchanges` | Exchange codes it serves (`^[A-Z0-9]{2,10}$`), e.g. `['CME']`. |
| `example` | `{ ex, sym }`: one instrument the conformance run subscribes. |
| `latePrints` | `true` when the source can send a trade whose source time is earlier than the previous trade's (the desk then places it as a late print, LIVE_PROTOCOL "Late prints"). Default `false`: such a trade is a conformance error. |
| `connectOnWatch` | `true`: watching one of its instruments starts the source (as the simulator does). Default `false`: the operator connects it. |
| `create(options)` | Returns the **source object** (below). `options.clock` (µs since epoch, a function) is passed by the conformance run; an adapter that accepts it and exposes `pump()` runs deterministically there. |

The **source object** has the same interface as the Rithmic bridge supervisor (`server/desk/bridge.mjs`), the simulator and
the Schwab source, which is all `DeskService` uses:

- `onLine(fn)` → unsubscribe: every line the source produces, one JSON-able array per call.
- `start()` (may return a promise), `stop()` (may return a promise; ends with `['S','stopped',reason,detail]`).
- `send(command)` → `false` when the source cannot take commands now (not running); anything else = accepted.
- optional `ready()` → whether `start()` can work without the operator (no login needed).

## 2. Commands it receives

Objects with `op` and a request `id` (whole number), as the bridge takes them on stdin:

| op | Fields | Must answer |
|---|---|---|
| `sub` | ex, sym, depth, mbo | `ACK id sub ok error`; when ok: `REF` (reference row, field 8 point value), `INC` (tick table: rows `[from, op, to, op, tick, decimals]`, tick > 0), then a book **image** (`QI`, and for MBO `D … cb I` rows ended by `DE`) before any book update, then live lines. A refused instrument: `ACK … false <reason>`. |
| `unsub` | ex, sym | `ACK`; no more live lines for it. |
| `trades` | ex, sym, start (s), end (s) | `ACK`, then history `T` rows with cb `H` and field 13 = the request id, ended by `HTE id key code`. The desk asks for back-fill on every `sub`: a source whose `tradeHistory` is `no` answers `ACK id trades false unsupported…` (the desk then marks that back-fill failed and goes on live). |
| `bars` | ex, sym, type, period, start, end, profile | `ACK`, `BAR` rows, `BARE id key code`. Only when `barHistory` is not `no`. |
| `search`, `ref`, `exchanges`, `rebuild`, `chain`, `options`, `vap` | as the bridge | `ACK` (an unsupported op: `ACK id op false unsupported…`), then `SR` / `REF` / `EX` / a fresh image / … |
| `hb`, `stop` | — | Process-type adapters: stop by themselves after 20 s without `hb` (LIVE_PROTOCOL supervision). |

## 3. Lines it may emit (fields per LIVE_PROTOCOL)

- `S state reason detail [message code]` — state `connecting · connected · reconnecting · degraded · stopped · error · unavailable`; reason a short id (`login-complete`, `operator-stop`, …). The first line after `start()` is an `S`; no market line comes before the first `S connected`/`degraded`.
- `T`/`TC key cb sourceTime price size side aggressorOrderId passiveOrderId condition receiveTime volumeBought volumeSold requestId [tradeId]` — cb `U` live, `H` history, `I` image; times whole µs since epoch; size a positive whole number; **side `B`, `S` or `''` (unknown)** — never another value, and only `''` when `side` is declared `no`.
- `TX`/`TR` (cancel / correction) — only when `corrections` is not `no`.
- `LP key price time` (level-1 last price) and `MB key minuteStart open high low close volume` (a provider minute bar: volume only) — the desk's own lines from level-1 sources (Schwab, Alpaca). Alpaca's `MB` is also cross-checked against the desk's own prints of that minute; a difference is logged with its reason — prints excluded by the condition rule, or prints the stream never delivered, as on November 2, 2026 ([ALPACA_MARKET_DATA_REFERENCE §6](ALPACA_MARKET_DATA_REFERENCE.md#bar-cross-check)).
- `TS key minuteStart missingPrints subscribedInside` (Alpaca, tape short) — that minute's provider bar counts prints the source did not deliver. The desk asks for that minute back through the normal `trades` request (`repair: true`) in its own history window. Not recorded: the window's own lines are.
- `BB key side price size orders implied time cb`; `QI key rp time bids asks [venues]` (a level is `[price, size, orders, implied]`; an adapter may append a fifth element — the market makers behind the level — and a field 6, as the Schwab source does ([LIVE_PROTOCOL](LIVE_PROTOCOL.md#schwab-books)); the engine ignores both); `Q key side price size orders implied updateType cb time`, `QE`; `D key op side price size orderId priority previousPrice sourceTime cb`, `DE key rp`; `HI LO OP CL SP OI TV MM`; `BAR`/`BARE`; `REF INC SR EX OL IU VAP`; `HTE`; `ACK`; `AGG`; `GAP count` (lines shed: the desk rebuilds the book and back-fills); `SE key detail message code` (a service error about one instrument — a status line, not market data; [LIVE_PROTOCOL](LIVE_PROTOCOL.md) "SE").
- Any other line type is an error (the desk would drop it silently; the conformance run refuses it).

<a id="conformance"></a>
## 4. Conformance rules (`checkAdapter`)

`checkAdapter(adapter, { runMs = 2000 })` validates the declaration, creates the source with a desk-controlled clock, starts
it, subscribes `example`, asks for its trade history (when declared) and bars (when declared), runs `runMs` of source time
(calling `pump()` when the source has one, else waiting real time), unsubscribes and stops it. It returns
`{ ok, errors[], counts }`; each error names the rule and the first line that broke it. Rules:

| # | Rule | Error text starts with |
|---|---|---|
| A1 | Declaration complete and valid (§1). | `declaration:` |
| A2 | Every line is an array whose first element is a known line type (§3). | `unknown line type` |
| A3 | Nothing but `S`/`SE`/`AGG`/`ACK` before the first `S connected`/`degraded`. | `market line before connected` |
| A4 | Every command gets one `ACK` with its id. | `no ACK` |
| A5 | A subscribed instrument has a tick size (`INC`, tick > 0) and a point value (`REF` field 8 > 0) before its first trade. | `no tick size` / `no point value` |
| A6 | Book image before deltas: no `Q` for a key before its `QI`; no `D … cb U` before its `D … cb I` rebuild ended by `DE` (or an empty `DE`). | `book delta before image` / `MBO delta before rebuild` |
| A7 | Ordered per instrument: live (`cb U`) `T`/`TC`/`Q`/`D`/`BB` source times of one key never go back (unless `latePrints`, then counted). | `out-of-order source time` |
| A8 | Unknown aggressor side stays unknown: side ∈ {`B`,`S`,`''`}; `B`/`S` only when `side` is not declared `no`. | `invalid aggressor side` / `side assigned` |
| A9 | Only declared capabilities are used: `T`/`TC` need `trades`; `BB` needs `quotes`; `QI`/`Q` need `depth`; `D` needs `mbo`; history `T` (cb `H`) needs `tradeHistory`; `BAR` needs `barHistory`; `TX`/`TR` need `corrections` — each "not `no`". | `undeclared capability used` |
| A10 | History rows carry the request id (field 13) of an open `trades` request and that request ends with `HTE`. | `history row outside a request` / `no HTE` |
| A11 | Prices are finite numbers on the declared tick grid of `INC` (within 1e-9 × price). | `price off the tick grid` |
| A12 | `stop()` ends with `S stopped`. | `no S stopped after stop()` |

The simulator (`simAdapter`) is the reference: it passes every rule. Synthetic conformance says the adapter speaks the desk's
language; it is not acceptance of a real provider (AGENTS: never claim live acceptance from synthetic runs).

<a id="register"></a>
## 5. Registering a new source

- `AdapterRegistry.register(adapter)` checks the declaration (A1) and refuses a duplicate or reserved id. There is no
  instrument allowlist: any `EXCHANGE:SYMBOL` the adapter accepts in `sub` is a market (`<id>|EX:SYM`); the desk's market
  id check takes any registered source id (it used to accept only `rithmic|sim|schwab`).
- `new DeskService({ …, adapters: [adapter] })` adds the source next to the built-in three: its status starts
  `stopped / not-started`, carries `adapter: { id, version, label }` and `capabilities`, and `connect` / `disconnect`,
  watching, back-fill, bars, search and recording work through the same paths as the simulator. The built-in simulator is
  itself created through `simAdapter.create` (same object as before).
- The browser: the instrument picker lists every source whose status carries `adapter` (its label); the capability matrix of
  such a source is its declaration (`declareSourceCapabilities`, fed from the status), so the instrument details, scanner
  Data column and feature states follow it. An unregistered source stays "unknown: no capability is assumed".
- Alerts, journal analysis records and saved replays take a registered adapter source's market ids; a saved entry of a source not registered now is kept (Reopen says so), and the Replay panel lists every recorded source (DEFINITIONS [B5](DEFINITIONS.md#adapter-sources)).
- The hub (`server/hub.mjs`) passes no extra adapters today: adding one is a code change that passes it to `DeskService`
  (no runtime loading of server code from `runtime/`).

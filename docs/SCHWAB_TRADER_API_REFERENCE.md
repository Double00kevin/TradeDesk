# Schwab Trader API — Individual: Complete Reference

Captured from the Charles Schwab Developer Portal (`https://developer.schwab.com`, signed-in view) on **2026-10-13**. This file is a development reference for TradeDesk. It is **not** an approval to call Schwab, log in, place orders or touch credentials. The standing rules in [AGENTS.md](../AGENTS.md#oct10-reconciled-instructions) still apply.

**Spec versions (Kevin's full Schwab docs, October 21 review):** Market Data is **OpenAPI 3.0.3**; Accounts and Trading is **OpenAPI 3.0.1** (each spec's own `info.version` is `1.0.0`). Corrections from that review are folded into §5.6, §11.1, §11.11, §11.14, §13 and §14.

**How it was captured.** The two OpenAPI specs were pulled from the portal's Swagger UI as raw OpenAPI objects and converted to tables mechanically, so every path, parameter, enum value and schema field from the specs is included. The prose pages (product pages, the two Documentation pages, all 17 User Guides) were captured as page text. Wording is condensed in places; facts, values, limits and examples are kept.

**Sources (all under `https://developer.schwab.com`):**

| Page | Path |
|---|---|
| Trader API - Individual product page | `/products/trader-api--individual` |
| Accounts and Trading Production — Specifications (OpenAPI) | `/products/trader-api--individual/details/specifications/Retail%20Trader%20API%20Production` |
| Accounts and Trading Production — Documentation (OAuth + order samples) | `/products/trader-api--individual/details/documentation/Retail%20Trader%20API%20Production` |
| Market Data Production — Specifications (OpenAPI) | `/products/trader-api--individual/details/specifications/Market%20Data%20Production` |
| Market Data Production — Documentation (Streamer API) | `/products/trader-api--individual/details/documentation/Market%20Data%20Production` |
| User Guides (17 pages) | `/user-guides/...` (listed in §2) |
| Trader API - Commercial product page (for comparison only) | `/products/trader-api--commercial` |

**Not captured:** the Trader API - Individual "Terms and Conditions" document. The link opens a dialog whose link appears to deliver a file; it was not downloaded. Read it in the portal before production use.

**Reading this file.** Spec-derived tables are authoritative for names and types. Where the portal contradicts itself, both versions are shown and flagged in [§13 Inconsistencies and gotchas](#13-inconsistencies-and-gotchas). [§14](#14-tradedesk-cross-check) compares this reference with TradeDesk's current Schwab code.

## Contents

1. [Product overview and access model](#1-product-overview-and-access-model) — incl. [REST vs Streamer in plain terms](#11-rest-vs-streamer-in-plain-terms)
2. [Portal setup: account, role, app](#2-portal-setup-account-role-app)
3. [Callback URL (redirect_uri) rules](#3-callback-url-redirect_uri-rules)
4. [OAuth 2 authentication](#4-oauth-2-authentication)
5. [Common REST conventions](#5-common-rest-conventions)
6. [Accounts and Trading API — endpoints](#6-accounts-and-trading-api--endpoints)
7. [Order entry guide and samples](#7-order-entry-guide-and-samples)
8. [Accounts and Trading API — schemas](#8-accounts-and-trading-api--schemas)
9. [Market Data API — endpoints](#9-market-data-api--endpoints)
10. [Market Data API — schemas and response examples](#10-market-data-api--schemas-and-response-examples)
11. [Streamer API (WebSocket)](#11-streamer-api-websocket)
12. [Symbology and limits quick reference](#12-symbology-and-limits-quick-reference)
13. [Inconsistencies and gotchas](#13-inconsistencies-and-gotchas) — incl. [not documented at all](#131-not-documented-by-schwab-at-all-learn-from-live-data)
14. [TradeDesk cross-check](#14-tradedesk-cross-check)

---

## 1. Product overview and access model

**Trader API - Individual** (portal text): "allows you to create your own application for your own self-directed Brokerage account to accomplish your trading needs. Features available below will include getting authentication, market data, getting account information, getting order/transaction information, order entry, and an order preview screen." Contact: **TraderAPI@Schwab.com**. Can be used by: Individual Developers.

It contains two API products:

| API product (portal name) | Description | Base URL |
|---|---|---|
| Accounts and Trading Production (spec id `Retail Trader API Production`; spec title "Trader API - Account Access and User Preferences", v1.0.0) | APIs to access Account Balances & Positions, to perform trading activities | `https://api.schwabapi.com/trader/v1` |
| Market Data Production (spec title "Market Data", v1.0.0, "Trader API - Market data") | APIs to access Market Data | `https://api.schwabapi.com/marketdata/v1` |

OAuth endpoints are shared: `https://api.schwabapi.com/v1/oauth/authorize` and `https://api.schwabapi.com/v1/oauth/token`. The Streamer (WebSocket) URL is not fixed; it comes from `GET /trader/v1/userPreference` → `streamerInfo[].streamerSocketUrl`.

**Access-model facts:**

- A **Schwab brokerage account is required** to access the Trader APIs.
- Individual Developer role: **limited to creating a single App**.
- An App may subscribe to **only one API Product** (e.g. "Trader API - Individual"). Both Accounts and Trading and Market Data are inside that one product.
- API products are organised by Schwab Line of Business (LOB). Each LOB has its own access request form, approval process and agreement.
- Environments: Sandbox (test data) and Production (live data). Portal note on the Trader API: **"The Trader API Sandbox environments will be available later this year."** In practice the Trader API is production-only (this text is undated; see §13).
- Order entry is available **only for assetType `EQUITY` and `OPTION`** "as of this time".

**Trader API - Commercial** (not your case): for apps distributed to other Schwab brokerage account holders; usable by Retail Clients; requires a **Company** profile. Its products are "Accounts and Trading - Commercial Production" and "Market Data - Commercial Production". Throttle rules in §7 apply to both Individual and Commercial.

**Portal home benefits list (marketing):** easy to implement; OAuth 2.0 so clients never share credentials; real-time access; "Hashed inputs allow applications to match and receive data without sending sensitive non-public information" (this is the encrypted account number model, §5).


### 1.1 REST vs Streamer in plain terms

**REST = ask a question, get one answer.** Your program sends a request ("what is SPY's price?", "show my positions", "place this order") and Schwab replies once. To see a change you ask again.

**Streamer = open a live line and listen.** Your program opens one WebSocket, logs in, says which symbols and fields it wants, and Schwab pushes every update as it happens until you disconnect.

| | REST | Streamer |
|---|---|---|
| How it works | Request → one response | One open connection; Schwab pushes updates |
| Freshness | As fresh as your last request | Real time (or delayed, if not entitled) |
| Good for | Snapshots, history, option chains, account data, **all order actions** | Live quotes, Level 2 books, live 1-minute bars, live fills |
| Can place/cancel orders | **Yes (only way)** | No |
| History (past bars) | **Yes** (`/pricehistory`) | No — only from now on |
| Option chains with Greeks | **Yes** (`/chains`) | Per-contract Level 1 only |
| Level 2 / order book | No | **Yes** (NYSE_BOOK, NASDAQ_BOOK, OPTIONS_BOOK) |
| Limits | Order calls 0–120/min/account; no published market-data limit (expect HTTP 429) | **1 connection per user**; unpublished symbol limit |
| Complexity | Simple, stateless | Must log in, keep the connection alive, merge partial ("Change") updates, reconnect and resubscribe |
| Failure mode | One call fails; retry it | Connection drops; everything stops until you reconnect |

**Pros and cons:**
- **REST pros:** simple, easy to test, the only source for history, chains and orders. **Cons:** you must keep polling for live data; polling is slower, heavier and can hit rate limits.
- **Streamer pros:** instant updates, efficient for many symbols, only source for Level 2 and live fills. **Cons:** more code (login, heartbeats, reconnects), only one connection at a time (a second app/session kicks you off), sends only changed fields so you must keep your own cache, no history.

**How they fit together (the usual pattern):** use REST to start (log in via OAuth, get `userPreference`, load history and chains), then use the Streamer for live updates, and REST again for orders and for refilling gaps after a disconnect. TradeDesk already does this: it streams when it can and falls back to REST polling when the stream is down.

---

## 2. Portal setup: account, role, app

User Guide pages captured: Introduction, User Registration, How API Products are Organized, Requesting Product Access, Authenticate with OAuth, Company Roles, Create Company Profile, Edit Company Profile, Invite Developers to Join a Company, About the Individual Developer Role, Become an Individual Developer, Create an App, Modify an App, Test in Sandbox, Promoting Apps to Production, OAuth Restart vs. Refresh Token, App Callback URL Requirements and Limitations.

### 2.1 Getting started (5 steps from the portal)

1. **Register** a portal account. You receive an email with a time-sensitive link to validate the address and finish registration.
2. **Choose your profile:** create a company profile, join an existing company, or register as an Individual Developer. (For you: Individual Developer.)
3. **Discover:** review the API product catalogue.
4. **Build:** "Request Access" to the LOB. After approval, create your App.
5. **Deploy:** for products tested in lower environments, use "Promote to Production". Not applicable to the Trader API while it has no sandbox.

### 2.2 User registration

- Click **Register** (top right). Complete the form; all fields are required unless noted. Accept the Dev Portal Terms of Use and Privacy Policy. Submit. A validation email follows.
- Schwab employees skip registration and use "Use your Schwab Credentials" at login.
- Joining an existing company requires an invitation from that company's admin.

### 2.3 Individual Developer role

Gives access to the Trader APIs for your own existing Schwab brokerage accounts.

Add the role:
- **From the Welcome Page** (first login): find the **Individual Developer** card → **CONTINUE**.
- **From your User Profile:** main menu **Profile** → section **Individual Developer** → **Add Individual Developer Role**.

Remove the role: **Profile** → Roles table → **Remove** in the Actions column.

> **Warning:** removing the Individual Developer role removes every LOB subscription tied to that role and **deletes all Apps created for it. This cannot be undone.**

### 2.4 Requesting product access

- **API Products** → pick the LOB card → **Learn More** → **Request Access** at the top of the LOB home page.
- If no Request Access button appears, that LOB may not be available to your role.
- Agreements are often click-through. Some products need offline forms. Accepting binds everyone in the company (for an individual: you).
- Most requests are reviewed **within two business days**. It can take longer under high volume. The LOB may contact you for more information.

### 2.5 Create an App

Prerequisite: you are an Individual Developer (or company member) **and** approved for the API product.

1. **Dashboard** (main menu) → **Apps** → **Create App**.
2. Fill **App Name** and **Callback URL**.
3. Select the **API Product** (this subscribes the App to it).
4. **Submit**.

Field guide:
- **App Name** is shown to end users during consent (CAG). Use a name you recognise. In OAuth terms it is the **Display Name**.
- **Callback URL**: where users return after authorising. Rules are in §3.

**App statuses:**

| Status | Meaning |
|---|---|
| Pending | Awaiting admin review and approval |
| Sandbox | Approved sandbox access; ready for testing |
| Rejected/Denied | Not approved; contact Support |
| Active (Approved) | Approved and available for use |
| Inactive (Revoked) | Disabled until re-activated |

After approval, the App's **Client ID** (also called App Key / Consumer Key) and **Client Secret** are shown in **App Details**. "App Key and Secret should be considered highly confidential and should only be used to authenticate your application and make requests to APIs."

### 2.6 Modify, deactivate, activate an App

- **Modify:** Dashboard → Apps → **View Details** → **Modify** → edit **App Name** and/or **Callback URL** → **Modify**.
- **Deactivate** (pause): Dashboard → Apps → View Details → **Deactivate App** → confirm **Deactivate**.
- **Activate:** Dashboard → Apps → View Details → **Activate App** → confirm **Activate**.

### 2.7 Sandbox and promotion (general portal behaviour)

- The sandbox gives a "Try Now" style API explorer in the portal. It replicates the full OAuth 2.0 flow, including user authorisation. The resulting token is used automatically for calls. Test data simulates production, including error scenarios.
- **Promote to Production:** Dashboard → Apps → View Details on the sandbox App → **Promote to Production**. This creates a separate Production App and keeps the Sandbox App. It may need manual LOB approval and can take several days.
- The Trader API currently has no sandbox (§1).

### 2.8 Company features (not used by an Individual Developer)

- **Company Admin** (creator of the company profile): requests product access, accepts agreements, edits the profile, invites developers (only after at least one product is approved), promotes/demotes/removes developers, requests production promotion, performs periodic access attestation. An admin cannot remove themselves; another member must be promoted to admin first.
- **Company Developer**: creates and manages company Apps, reads docs, uses "Try Now", requests support.
- **Create Company Profile**: from the Welcome Page **New Company → Create**, or **Create Company** in the menu. Fields include Company Name, Business Address, Company Website, App Use Cases.
- **Edit Company Profile**: Company Dashboard → **Company Profile** → **Edit** → **Save**. The company name is locked; renaming needs a support request.
- **Invite developers**: Dashboard → **Invite User** field at the bottom → **Invite**. Invitations expire after **7 days** and can be re-sent from the Members table. With multiple roles or companies, pick the context from the **Role Selector** in the main menu first.

---

## 3. Callback URL (redirect_uri) rules

The Callback URL is required when creating an App. It is used in the OAuth `/authorize` step to send the user back from the Login Micro Site (LMS) after consent.

**Trader API rules (from the Accounts and Trading documentation page):**
- Callback URLs **must be HTTPS**.
- Multiple URLs are supported, **separated by commas**.
- **255-character limit** on the whole field, including all URLs.
- **A local-host Callback URL can be `https://127.0.0.1`.**

**General rules (User Guide):**
- Only the `authorization_code` grant uses a callback. **`authorization_code` is the only OAuth flow available for Schwab APIs.**
- All callback URLs are validated for basic URL structure and for special or unsupported characters.
- If no `redirect_uri` is sent in the OAuth flow, it defaults to the registered Callback URL. **If several URLs are registered and none is sent, an error may be returned** because Schwab can't choose one.
- The `redirect_uri` sent in the OAuth flow **must be identical to one of the registered URLs**.
- Multiple URLs: separate with a comma and **no space after the comma** (the guide's own example has a space — see §13). The guide states the field is limited to **256** characters (the Trader API page says 255 — see §13). Contact support for longer needs.

**Common callback errors (User Guide table):**

| Registered URL | URL sent in `/authorize` | Result |
|---|---|---|
| `https://host/path` | `https://host/path` | Success |
| `https://host/path` | `myapp://blah/bam` | Error: invalid URI specified — scheme does not match registered |
| `myapp://blah/bam` | `https://host/path` | Error: invalid URI specified — scheme does not match registered |
| `https://host/path` | `http://host/path` | Error: invalid URI specified — scheme does not match (`https` vs `http`) |
| `myapp://this/that` | `myapp://host/path` | Error: invalid URI specified — path does not match registered |
| `myapp://this/that` | `myapp://this/that` | Success |

Practical rule: compare scheme, host, port and path character for character, including any trailing slash and port.

---

## 4. OAuth 2 authentication

### 4.1 Model and terms

Schwab uses the OAuth 2 authorization framework (RFC 6749) with Bearer tokens (RFC 6750) over HTTPS. **Three-legged flow:** the user is sent to Schwab's **Login Micro Site (LMS)** to perform **Consent and Grant (CAG)**: log in, approve the application, and select which accounts to share. The user is then redirected back to the application with an authorisation code.

| Term | Meaning |
|---|---|
| App | The registration in the Dev Portal (owned by a Company, or by you as Individual Developer). Holds Client ID, Client Secret, Callback URL, Display Name, Environment, Product Subscription. |
| Client ID & Client Secret | Generated when the App is approved and registered with the OAuth server. Product permissions are tied to the App's Client ID. The secret is never exposed outside the OAuth flow and App management and must be stored securely. |
| Callback URL | `redirect_uri`; see §3. |
| Display Name | App name shown to the user during CAG. |
| Environment | Sandbox (test data) or Production (live data). |
| Product Subscription | One API product per App. |
| Third-Party Application (User-Agent) | Your actual program/website that uses the Bearer token. Not the same thing as the "App". |
| CAG | Consent and Grant: user approves access and selects accounts in LMS. |
| LMS | Login Micro Site: Schwab login site used from an application for CAG. |
| LOB | Line of Business that owns an API product. |
| Roles | OAuth's four roles (RFC 6749 §1.1), e.g. Resource Owner. |
| User | Resource Owner: the Schwab client. |
| Access Token | Used instead of username+password to access protected resources. **Trader API: valid for 30 minutes** (`expires_in: 1800`). |
| Bearer Token | The access token as sent in `Authorization: Bearer {access_token}`. |
| Refresh Token | Renews access without repeating the full flow. **Trader API: valid for 7 days.** When it expires, the full `authorization_code` flow (CAG/LMS) must be repeated. Issued with the first access token; store it. |

**Flow entities:** Resource Owner (User); OAuth Client (App, using Client ID and Secret); User-Agent (your third-party application); Authorization Server (issues tokens); Resource Server (hosts account data). The portal shows a sequence diagram (image, not reproduced).

### 4.2 Step 1 — App authorisation (browser)

Request template:

```
https://api.schwabapi.com/v1/oauth/authorize?client_id={CONSUMER_KEY}&redirect_uri={APP_CALLBACK_URL}
```

The user logs in to LMS and completes CAG. The browser is redirected to:

```
https://{APP_CALLBACK_URL}/?code={AUTHORIZATION_CODE_GENERATED}&session={SESSION_ID}
```

"The website will be redirected to a 404 page, but the address bar will contain 'code' needed for the next step." (True when nothing is listening on the callback, e.g. `https://127.0.0.1`.)

The Swagger UI's own security scheme uses a fuller form, which shows the accepted extra parameters:
`https://api.schwabapi.com/v1/oauth/authorize?response_type=code&client_id=<id>&scope=readonly&redirect_uri=https://developer.schwab.com/oauth2-redirect.html` (that client ID belongs to the portal's Swagger UI, not to you). The spec's operations declare security `oauth: [read, write]`, but `scopes` in the scheme is empty, and the token response returns `"scope": "api"`. Scope is effectively not something you configure.

### 4.3 Step 2 — Exchange the code for tokens

`POST https://api.schwabapi.com/v1/oauth/token`

- The `code` **must be URL-decoded** before use. For example it should end in `@`, not `%40`.
- The `redirect_uri` must match the one used in Step 1.

```bash
curl -X POST https://api.schwabapi.com/v1/oauth/token \
  -H 'Authorization: Basic {BASE64_ENCODED_Client_ID:Client_Secret}' \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -d 'grant_type=authorization_code&code={AUTHORIZATION_CODE_VALUE}&redirect_uri=https://example_url.com/callback_example'
```

Response:

```json
{
  "expires_in": 1800,
  "token_type": "Bearer",
  "scope": "api",
  "refresh_token": "{REFRESH_TOKEN_HERE}",
  "access_token": "{ACCESS_TOKEN_HERE}",
  "id_token": "{JWT_HERE}"
}
```

`expires_in` is seconds of access-token validity (30 min). Refresh token: 7 days. An `id_token` (JWT) is also returned.

### 4.4 Step 3 — Call the API

```
Authorization: Bearer {access_token}
```

Example from the portal: `Authorization: Bearer I0.kC95zyI039S-YTEw=`

### 4.5 Step 4 — Refresh the access token

`POST https://api.schwabapi.com/v1/oauth/token` — allowed **before or after** the access token expires, as long as the refresh token is valid.

```bash
curl -X POST https://api.schwabapi.com/v1/oauth/token \
  -H 'Authorization: Basic {BASE64_ENCODED_Client_ID:Client_Secret}' \
  -H 'Content-Type: application/x-www-form-urlencoded' \
  -d 'grant_type=refresh_token&refresh_token={REFRESH_TOKEN_GENERATED_FROM_PRIOR_STEP}'
```

Response shape matches Step 2 (`expires_in: 1800`, `token_type`, `scope: "api"`, `refresh_token`, new `access_token`, `id_token`). The response includes a `refresh_token` field. The docs do not say whether it is a new token or the same one, or whether the 7-day window restarts. Keep whatever is returned (see §13).

### 4.6 Refresh vs. restart the whole flow

**Refresh is enough when:**
- The access token expired normally (lifetime is in `expires_in`).
- The access token was lost but not compromised.
- You refresh early on purpose to avoid `401` near expiry. Schwab says this is common and acceptable "if this is not done excessively frequently". Refreshing before expiry avoids unnecessary 401s.
- A compromised or missing **access** token is fixed with a refresh. No restart needed.

**Restart (Steps 1–2, CAG again) when:**
- The refresh token has expired (7 days) or was invalidated, e.g. **user password reset**.
- The refresh token is compromised or malfunctioning.
- A scope value is needed that was not requested.
- Different accounts need to be authorised (mistake during CAG, or change of linked accounts).
- **The OAuth flow was restarted and abandoned after Step 1 was completed. This automatically invalidates the current access token.** Restart and complete the flow.
- The user manually revoked access, changed credentials or changed two-factor (TFA) setup.
- Schwab changed security or other policies (user/third party must accept new terms).
- Refresh endpoint technical problems; engage technical support if retries fail.

---
## 5. Common REST conventions

### 5.1 Requests

| Item | Value |
|---|---|
| Trader base | `https://api.schwabapi.com/trader/v1` |
| Market data base | `https://api.schwabapi.com/marketdata/v1` |
| Auth header | `Authorization: Bearer {access_token}` (every call) |
| Accept | `application/json` |
| Body content type | `application/json` (order POST/PUT, previewOrder) |
| Spec security | `oauth` (authorizationCode), requirement `["read","write"]` |

**Spec-only headers you do not send.** The Accounts and Trading spec defines component header parameters `ThirdPartyId`, `Accept`, `Content-Type`, `Schwab-Client-Channel` (e.g. `GW`), `Schwab-Client-CorrelId`, `Schwab-Resource-Version` (e.g. `1.0`), `Schwab-Client-AppId` (e.g. `AD00007919`) and `Schwab-RRBus-PilotRollout` (e.g. `Region=TUP`). The Market Data spec defines `Schwab-Resource-Version` (requested API version, e.g. `1`), `Schwab-Client-CorrelId` (per-call GUID), `Schwab-Client-AppId` (APM ID, e.g. `AD00001234`), `Schwab-Client-Channel` (2-letter, e.g. `Y2`) and `Schwab-Client-FunctionId` (page/source, e.g. `TR123`). **None of these is referenced by any operation.** They are internal gateway parameters. Clients send only the Bearer token (plus Accept/Content-Type).

### 5.2 Responses

- Most successful responses carry header **`Schwab-Client-CorrelId`** (correlation ID, auto-generated). Log it; Schwab support asks for it.
- `GET /instruments` and `GET /instruments/{cusip_id}` also return **`Schwab-Resource-Version`**.
- `POST .../orders` and `PUT .../orders/{orderId}` return **201 with an empty body** and a **`Location`** header: "Link to the newly created order". The new order ID is the last path segment.
- `DELETE .../orders/{orderId}` returns **200 with an empty body**.

### 5.3 Encrypted account numbers (mandatory)

"Account numbers in plain text cannot be used outside of headers or request/response bodies." **First call `GET /accounts/accountNumbers`.** It returns `[{accountNumber, hashValue}]`. Use **`hashValue`** as `{accountNumber}` in every path. Plain account numbers still appear inside response bodies.

### 5.4 Date/time formats

| Where | Format |
|---|---|
| Trader query params (`fromEnteredTime`, `toEnteredTime`, `startDate`, `endDate`) | ISO-8601 `yyyy-MM-dd'T'HH:mm:ss.SSSZ`, e.g. `2024-03-29T00:00:00.000Z` |
| Trader bodies (`enteredTime`, `closeTime`, …) | `date-time` |
| Market data `pricehistory` `startDate`/`endDate` | epoch **milliseconds** (int64) |
| Market data `chains` `fromDate`/`toDate`, `markets` `date` | `yyyy-MM-dd` |
| Market data quote/stream times | epoch milliseconds |
| Market hours `sessionHours` | ISO-8601 with offset, e.g. `2022-04-14T09:30:00-04:00` |

### 5.5 Error bodies

**Accounts and Trading → `ServiceError`:**

```json
{ "message": "string", "errors": ["string"] }
```

| Status | Component | Meaning |
|---|---|---|
| 400 | BadRequest | Validation problem with the request |
| 401 | NotAuthorized | Token invalid, **or no accounts the caller may view/trade are registered with this third-party application** |
| 403 | Forbidden | Caller is forbidden from this service |
| 404 | NotFound | Resource not found |
| 500 | InternalServerError | Unexpected server error |
| 503 | ServiceUnavailable | Temporary problem |

**Market Data → `ErrorResponse`:**

```json
{ "errors": [ { "id": "uuid", "status": "400", "title": "Missing header",
  "detail": "Search combination should not exceed 500.",
  "source": { "pointer": ["..."], "parameter": "fields", "header": "Schwab-Client-CorrelId" } } ] }
```

Statuses used: 400 (generic client error), 401 (Unauthorized), 404 (Not Found), 500 (Internal Server Error). `status` is a string enum `400|401|404|500`.

### 5.6 Rate limits stated in the docs

- **Order requests (PUT/POST/DELETE): 0–120 per minute per account.** The exact value is set per application during registration or follow-up. **GET order requests are unthrottled.** Contact TraderAPI@schwab.com to change it.
- **Streamer: 1 connection per user at any time** (code 12 `CLOSE_CONNECTION`). Subscription symbol limits exist (code 19 `REACHED_SYMBOL_LIMIT`) but the number is not published.
- **Quotes: max 500** combined symbols + cusips + ssids per request. Sources: the `QuoteRequest` schema descriptions and the example error text "Search combination should not exceed 500." `QuoteRequest` is a POST-body schema that no documented operation uses. Treat 500 as the practical cap for `GET /quotes?symbols=` too.
- **No REST market-data rate limit is published** (confirmed in the October 21 review). TradeDesk's **110 requests per minute is its own cap** (`SchwabApi` in `server/desk/schwab.mjs`), not a Schwab number. Handle HTTP 429 defensively anyway.
- **Movers return the top 10 only** (`GET /movers/{symbol_id}`).

---

## 6. Accounts and Trading API — endpoints

Base `https://api.schwabapi.com/trader/v1`. Tags: Accounts, Orders, Transactions, UserPreference. All operations can return `400/401/403/404/500/503` as `ServiceError` (§5.5).

### Endpoint summary

| # | Method | Path | operationId | Purpose |
|---|---|---|---|---|
| 1 | GET | `/accounts/accountNumbers` | getAccountNumbers | Plain ↔ encrypted account number pairs |
| 2 | GET | `/accounts` | getAccounts | All linked accounts: balances (+positions) |
| 3 | GET | `/accounts/{accountNumber}` | getAccount | One account: balances (+positions) |
| 4 | GET | `/accounts/{accountNumber}/orders` | getOrdersByPathParam | Orders for one account |
| 5 | POST | `/accounts/{accountNumber}/orders` | placeOrder | **Place order** |
| 6 | GET | `/accounts/{accountNumber}/orders/{orderId}` | getOrder | One order |
| 7 | DELETE | `/accounts/{accountNumber}/orders/{orderId}` | cancelOrder | **Cancel order** |
| 8 | PUT | `/accounts/{accountNumber}/orders/{orderId}` | replaceOrder | **Replace order** |
| 9 | GET | `/orders` | getOrdersByQueryParam | Orders for all accounts |
| 10 | POST | `/accounts/{accountNumber}/previewOrder` | previewOrder | Preview an order (no execution) |
| 11 | GET | `/accounts/{accountNumber}/transactions` | getTransactionsByPathParam | Transactions for one account |
| 12 | GET | `/accounts/{accountNumber}/transactions/{transactionId}` | getTransactionsById | One transaction |
| 13 | GET | `/userPreference` | getUserPreference | Preferences, **streamer info**, entitlements |

Items 5, 7 and 8 execute or change live orders. Under TradeDesk's rules they need Kevin's explicit per-action approval.

#### 1. GET /accounts/accountNumbers
Get the list of account numbers and their encrypted values. "As the first step consumers must invoke this service to retrieve the list of plain text/encrypted value pairs, and use encrypted account values for all subsequent calls for any accountNumber request."
- Params: none.
- 200: `array<AccountNumberHash>` = `[{ "accountNumber": "string", "hashValue": "string" }]`.

#### 2. GET /accounts
All linked account information for the logged-in user. Balances are returned by default. Positions are returned only when requested.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `fields` | query | | string | Possible value: `positions`. Example `fields=positions` |

- 200: `array<Account>`.

#### 3. GET /accounts/{accountNumber}
One account's balances, plus positions if requested.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID (`hashValue`) |
| `fields` | query | | string | `positions` to include positions |

- 200: `Account`.

#### 4. GET /accounts/{accountNumber}/orders
All orders for one account, filterable. **Maximum date range is 1 year.**

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID |
| `maxResults` | query | | integer(int64) | Max orders to retrieve. **Default 3000** |
| `fromEnteredTime` | query | **Y** | string | No orders entered before this time. ISO-8601 `yyyy-MM-dd'T'HH:mm:ss.SSSZ`, e.g. `2024-03-29T00:00:00.000Z`. `toEnteredTime` must also be set |
| `toEnteredTime` | query | **Y** | string | No orders entered after this time. Same format, e.g. `2024-04-28T23:59:59.000Z`. `fromEnteredTime` must also be set |
| `status` | query | | `apiOrderStatus` | Only orders with this status |

- 200: `array<Order>`.

#### 5. POST /accounts/{accountNumber}/orders — place order
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID |

- Body (required, `application/json`): `OrderRequest` ("The new Order Object"). Samples in §7.
- **201:** empty body; headers `Schwab-Client-CorrelId`, **`Location`** (link to the new order).

#### 6. GET /accounts/{accountNumber}/orders/{orderId}
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID |
| `orderId` | path | Y | integer(int64) | Order ID |

- 200: `Order`.

#### 7. DELETE /accounts/{accountNumber}/orders/{orderId} — cancel
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID |
| `orderId` | path | Y | integer(int64) | Order to cancel |

- 200: empty body (`Schwab-Client-CorrelId`).

#### 8. PUT /accounts/{accountNumber}/orders/{orderId} — replace
"Replace an existing order for an account. The existing order will be replaced by the new order. Once replaced, the old order will be canceled and a new order will be created."

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID |
| `orderId` | path | Y | integer(int64) | Order being replaced |

- Body (required): `OrderRequest`.
- **201:** empty body; `Location` points to the **new** order (new order ID).

#### 9. GET /orders — all accounts
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `maxResults` | query | | integer(int64) | Default 3000 |
| `fromEnteredTime` | query | **Y** | string | ISO-8601 `yyyy-MM-dd'T'HH:mm:ss.SSSZ`. **"Date must be within 60 days from today's date."** `toEnteredTime` must also be set |
| `toEnteredTime` | query | **Y** | string | Same format; `fromEnteredTime` must also be set |
| `status` | query | | `apiOrderStatus` | Filter by status |

- 200: `array<Order>` for all linked accounts.

#### 10. POST /accounts/{accountNumber}/previewOrder
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID |

- Body (required): typed in the spec as `PreviewOrder`, the same schema as the response. The portal gives no preview sample. Whether the endpoint also accepts a plain `OrderRequest` body is not documented (see §13). Test with one preview before relying on it.
- 200: `PreviewOrder` with `orderStrategy`, `orderValidationResult` (alerts/accepts/rejects/reviews/warns) and `commissionAndFee`.

#### 11. GET /accounts/{accountNumber}/transactions
All transactions for one account. **Max 3000 transactions per response. Max date range 1 year.**

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID |
| `startDate` | query | **Y** | string | ISO-8601 `yyyy-MM-dd'T'HH:mm:ss.SSSZ`, e.g. `2024-03-28T21:10:42.000Z`. `endDate` must also be set |
| `endDate` | query | **Y** | string | Same format, e.g. `2024-05-10T21:10:42.000Z`. `startDate` must also be set |
| `symbol` | query | | string | Filter by symbol. **URL-encode special characters** |
| `types` | query | **Y** | `TransactionType` | Transaction type filter (required) |

- 200: `array<Transaction>`.

#### 12. GET /accounts/{accountNumber}/transactions/{transactionId}
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `accountNumber` | path | Y | string | Encrypted account ID |
| `transactionId` | path | Y | integer(int64) | Transaction ID |

- 200: `array<Transaction>` (the spec says array even for one ID).

#### 13. GET /userPreference
User preference information for the logged-in user. **This is where Streamer connection info comes from.**
- Params: none.
- 200: `array<UserPreference>`, each `{ accounts[], streamerInfo[], offers[] }` (schemas in §8.9). Treat `streamerInfo` defensively as array or object (TradeDesk already does).

---

## 7. Order entry guide and samples

From the Accounts and Trading Documentation page ("Place Order Samples").

- **Order entry is only available for `assetType` `EQUITY` and `OPTION`.**
- **Throttle:** PUT/POST/DELETE order requests are limited per minute per account (0–120, set per application). GET order requests are unthrottled.

### 7.1 Option symbology (order entry and quotes)

Format: **Underlying (6 chars, space-padded) | Expiration YYMMDD (6) | C/P (1) | Strike (5 whole + 3 decimal = 8 digits)**

| Option symbol | Underlying | Expiration | Type | Strike |
|---|---|---|---|---|
| `XYZ   210115C00050000` | XYZ | 2021-01-15 | Call | $50.00 |
| `XYZ   210115C00055000` | XYZ | 2021-01-15 | Call | $55.00 |
| `XYZ   210115C00062500` | XYZ | 2021-01-15 | Call | $62.50 |

The portal page collapses the padding spaces in its text (`XYZ 210115C00050000`). Per the stated 6-character rule the root is padded to 6 characters (`XYZ` + 3 spaces). Streamer docs use the same layout: `RRRRRRYYMMDDsWWWWWddd`, e.g. `AAPL  251219C00200000`.

### 7.2 Instruction validity by asset type

| Instruction | EQUITY (stocks, ETFs) | OPTION |
|---|---|---|
| BUY | Accepted | Reject |
| SELL | Accepted | Reject |
| BUY_TO_OPEN | Reject | Accepted |
| BUY_TO_COVER | Accepted | Reject |
| BUY_TO_CLOSE | Reject | Accepted |
| SELL_TO_OPEN | Reject | Accepted |
| SELL_SHORT | Accepted | Reject |
| SELL_TO_CLOSE | Reject | Accepted |

(The `instruction` enum also contains `EXCHANGE` and `SELL_SHORT_EXEMPT`; they are not in the order-entry table.)

### 7.3 Samples (verbatim JSON from the portal)

**Buy Market: Stock.** Buy 15 shares of XYZ at market, good for the day.

```json
{
  "orderType": "MARKET",
  "session": "NORMAL",
  "duration": "DAY",
  "orderStrategyType": "SINGLE",
  "orderLegCollection": [
    { "instruction": "BUY", "quantity": 15, "instrument": { "symbol": "XYZ", "assetType": "EQUITY" } }
  ]
}
```

**Buy Limit: Single Option.** Buy to open 10 contracts of XYZ Mar 15 2024 $50 CALL, limit $6.45, day.

```json
{
  "complexOrderStrategyType": "NONE",
  "orderType": "LIMIT",
  "session": "NORMAL",
  "price": "6.45",
  "duration": "DAY",
  "orderStrategyType": "SINGLE",
  "orderLegCollection": [
    { "instruction": "BUY_TO_OPEN", "quantity": 10, "instrument": { "symbol": "XYZ 240315C00500000", "assetType": "OPTION" } }
  ]
}
```

(Portal sample as published. By the strike rule, `C00500000` is $500, not $50, and the root is not padded. See §13.)

**Buy Limit: Vertical spread** (portal title says "Vertical Call Spread", but the legs are puts). Buy to open 2 XYZ Mar 15 2024 $45 Put, sell to open 2 XYZ Mar 15 2024 $43 Put, net debit $0.10, day.

```json
{
  "orderType": "NET_DEBIT",
  "session": "NORMAL",
  "price": "0.10",
  "duration": "DAY",
  "orderStrategyType": "SINGLE",
  "orderLegCollection": [
    { "instruction": "BUY_TO_OPEN", "quantity": 2, "instrument": { "symbol": "XYZ 240315P00045000", "assetType": "OPTION" } },
    { "instruction": "SELL_TO_OPEN", "quantity": 2, "instrument": { "symbol": "XYZ 240315P00043000", "assetType": "OPTION" } }
  ]
}
```

**Conditional: One Triggers Another (1st Trigger Sequence).** Buy 10 XYZ limit $34.97 day; if filled, submit sell 10 XYZ limit $42.03 day.

```json
{
  "orderType": "LIMIT",
  "session": "NORMAL",
  "price": "34.97",
  "duration": "DAY",
  "orderStrategyType": "TRIGGER",
  "orderLegCollection": [
    { "instruction": "BUY", "quantity": 10, "instrument": { "symbol": "XYZ", "assetType": "EQUITY" } }
  ],
  "childOrderStrategies": [
    {
      "orderType": "LIMIT",
      "session": "NORMAL",
      "price": "42.03",
      "duration": "DAY",
      "orderStrategyType": "SINGLE",
      "orderLegCollection": [
        { "instruction": "SELL", "quantity": 10, "instrument": { "symbol": "XYZ", "assetType": "EQUITY" } }
      ]
    }
  ]
}
```

**Conditional: One Cancels Another (OCO).** Sell 2 XYZ limit $45.97, and sell 2 XYZ stop-limit (stop $37.03, limit $37.00). Both sent at once; when one fills the other is cancelled. Day.

```json
{
  "orderStrategyType": "OCO",
  "childOrderStrategies": [
    {
      "orderType": "LIMIT", "session": "NORMAL", "price": "45.97", "duration": "DAY", "orderStrategyType": "SINGLE",
      "orderLegCollection": [ { "instruction": "SELL", "quantity": 2, "instrument": { "symbol": "XYZ", "assetType": "EQUITY" } } ]
    },
    {
      "orderType": "STOP_LIMIT", "session": "NORMAL", "price": "37.00", "stopPrice": "37.03", "duration": "DAY", "orderStrategyType": "SINGLE",
      "orderLegCollection": [ { "instruction": "SELL", "quantity": 2, "instrument": { "symbol": "XYZ", "assetType": "EQUITY" } } ]
    }
  ]
}
```

**Conditional: One Triggers an OCO (1st Trigger OCO).** Buy 5 XYZ limit $14.97 day; once filled, send sell 5 limit $15.27 and sell 5 stop $11.27 as OCO, both GTC.

```json
{
  "orderStrategyType": "TRIGGER",
  "session": "NORMAL",
  "duration": "DAY",
  "orderType": "LIMIT",
  "price": 14.97,
  "orderLegCollection": [
    { "instruction": "BUY", "quantity": 5, "instrument": { "assetType": "EQUITY", "symbol": "XYZ" } }
  ],
  "childOrderStrategies": [
    {
      "orderStrategyType": "OCO",
      "childOrderStrategies": [
        {
          "orderStrategyType": "SINGLE", "session": "NORMAL", "duration": "GOOD_TILL_CANCEL", "orderType": "LIMIT", "price": 15.27,
          "orderLegCollection": [ { "instruction": "SELL", "quantity": 5, "instrument": { "assetType": "EQUITY", "symbol": "XYZ" } } ]
        },
        {
          "orderStrategyType": "SINGLE", "session": "NORMAL", "duration": "GOOD_TILL_CANCEL", "orderType": "STOP", "stopPrice": 11.27,
          "orderLegCollection": [ { "instruction": "SELL", "quantity": 5, "instrument": { "assetType": "EQUITY", "symbol": "XYZ" } } ]
        }
      ]
    }
  ]
}
```

**Sell Trailing Stop: Stock.** Sell 10 XYZ with a trailing stop $10 below (linked to BID). If XYZ goes from $110 to $130 the stop moves to $120; at $120 or below a market order is sent. Day.

```json
{
  "complexOrderStrategyType": "NONE",
  "orderType": "TRAILING_STOP",
  "session": "NORMAL",
  "stopPriceLinkBasis": "BID",
  "stopPriceLinkType": "VALUE",
  "stopPriceOffset": 10,
  "duration": "DAY",
  "orderStrategyType": "SINGLE",
  "orderLegCollection": [
    { "instruction": "SELL", "quantity": 10, "instrument": { "symbol": "XYZ", "assetType": "EQUITY" } }
  ]
}
```

Note the samples send `price`/`stopPrice` sometimes as strings (`"6.45"`) and sometimes as numbers (`14.97`). The schema types are `number(double)`.

### 7.4 Order field enums (request-relevant)

| Field | Values |
|---|---|
| `session` | NORMAL, AM, PM, SEAMLESS |
| `duration` | DAY, GOOD_TILL_CANCEL, FILL_OR_KILL, IMMEDIATE_OR_CANCEL, END_OF_WEEK, END_OF_MONTH, NEXT_END_OF_MONTH, UNKNOWN |
| `orderType` (request: `orderTypeRequest`, no UNKNOWN) | MARKET, LIMIT, STOP, STOP_LIMIT, TRAILING_STOP, CABINET, NON_MARKETABLE, MARKET_ON_CLOSE, EXERCISE, TRAILING_STOP_LIMIT, NET_DEBIT, NET_CREDIT, NET_ZERO, LIMIT_ON_CLOSE |
| `complexOrderStrategyType` | NONE, COVERED, VERTICAL, BACK_RATIO, CALENDAR, DIAGONAL, STRADDLE, STRANGLE, COLLAR_SYNTHETIC, BUTTERFLY, CONDOR, IRON_CONDOR, VERTICAL_ROLL, COLLAR_WITH_STOCK, DOUBLE_DIAGONAL, UNBALANCED_BUTTERFLY, UNBALANCED_CONDOR, UNBALANCED_IRON_CONDOR, UNBALANCED_VERTICAL_ROLL, MUTUAL_FUND_SWAP, CUSTOM |
| `orderStrategyType` | SINGLE, CANCEL, RECALL, PAIR, FLATTEN, TWO_DAY_SWAP, BLAST_ALL, OCO, TRIGGER |
| `requestedDestination` (on `Order` only, not `OrderRequest`) | INET, ECN_ARCA, CBOE, AMEX, PHLX, ISE, BOX, NYSE, NASDAQ, BATS, C2, AUTO |
| `stopPriceLinkBasis` / `priceLinkBasis` | MANUAL, BASE, TRIGGER, LAST, BID, ASK, ASK_BID, MARK, AVERAGE |
| `stopPriceLinkType` / `priceLinkType` | VALUE, PERCENT, TICK |
| `stopType` | STANDARD, BID, ASK, LAST, MARK |
| `taxLotMethod` | FIFO, LIFO, HIGH_COST, LOW_COST, AVERAGE_COST, SPECIFIC_LOT, LOSS_HARVESTER |
| `specialInstruction` | ALL_OR_NONE, DO_NOT_REDUCE, ALL_OR_NONE_DO_NOT_REDUCE |
| `instruction` | BUY, SELL, BUY_TO_COVER, SELL_SHORT, BUY_TO_OPEN, BUY_TO_CLOSE, SELL_TO_OPEN, SELL_TO_CLOSE, EXCHANGE, SELL_SHORT_EXEMPT |
| leg `positionEffect` | OPENING, CLOSING, AUTOMATIC |
| leg `quantityType` | ALL_SHARES, DOLLARS, SHARES |
| leg `divCapGains` | REINVEST, PAYOUT |
| leg `orderLegType` | EQUITY, OPTION, INDEX, MUTUAL_FUND, CASH_EQUIVALENT, FIXED_INCOME, CURRENCY, COLLECTIVE_INVESTMENT |
| `amountIndicator` | DOLLARS, SHARES, ALL_SHARES, PERCENTAGE, UNKNOWN |
| `settlementInstruction` | REGULAR, CASH, NEXT_DAY, UNKNOWN |

### 7.5 Order status values (`status` / `apiOrderStatus`)

AWAITING_PARENT_ORDER, AWAITING_CONDITION, AWAITING_STOP_CONDITION, AWAITING_MANUAL_REVIEW, ACCEPTED, AWAITING_UR_OUT, PENDING_ACTIVATION, QUEUED, WORKING, REJECTED, PENDING_CANCEL, CANCELED, PENDING_REPLACE, REPLACED, FILLED, EXPIRED, NEW, AWAITING_RELEASE_TIME, PENDING_ACKNOWLEDGEMENT, PENDING_RECALL, UNKNOWN.

---

## 8. Accounts and Trading API — schemas

Complete list from the spec's `components.schemas`. Types: `number(double)`, `integer(int64)` etc. as in the spec. "→ X" means a reference to schema X.

### 8.1 Accounts

**AccountNumberHash**: `accountNumber` string · `hashValue` string.

**Account**: `securitiesAccount` → SecuritiesAccount.

**SecuritiesAccount**: `oneOf` MarginAccount | CashAccount; discriminator `type` (`MARGIN`→MarginAccount, `CASH`→CashAccount).

**SecuritiesAccountBase** (discriminator `type`):

| Field | Type |
|---|---|
| `type` | string enum CASH, MARGIN |
| `accountNumber` | string |
| `roundTrips` | integer(int32) |
| `isDayTrader` | boolean (default false) |
| `isClosingOnlyRestricted` | boolean (default false) |
| `pfcbFlag` | boolean (default false) |
| `positions` | array → Position |

**MarginAccount** = SecuritiesAccountBase + `initialBalances` → MarginInitialBalance, `currentBalances` → MarginBalance, `projectedBalances` → MarginBalance.

**CashAccount** = SecuritiesAccountBase + `initialBalances` → CashInitialBalance, `currentBalances` → CashBalance, `projectedBalances` → CashBalance.

**MarginInitialBalance** (all number(double)): accruedInterest, availableFundsNonMarginableTrade, bondValue, buyingPower, cashBalance, cashAvailableForTrading, cashReceipts, dayTradingBuyingPower, dayTradingBuyingPowerCall, dayTradingEquityCall, equity, equityPercentage, liquidationValue, longMarginValue, longOptionMarketValue, longStockValue, maintenanceCall, maintenanceRequirement, margin, marginEquity, moneyMarketFund, mutualFundValue, regTCall, shortMarginValue, shortOptionMarketValue, shortStockValue, totalCash, isInCall, unsettledCash, pendingDeposits, marginBalance, shortBalance, accountValue.

**MarginBalance** (all number(double)): availableFunds, availableFundsNonMarginableTrade, buyingPower, buyingPowerNonMarginableTrade, dayTradingBuyingPower, dayTradingBuyingPowerCall, equity, equityPercentage, longMarginValue, maintenanceCall, maintenanceRequirement, marginBalance, regTCall, shortBalance, shortMarginValue, sma, isInCall, stockBuyingPower, optionBuyingPower.

**CashInitialBalance** (all number(double)): accruedInterest, cashAvailableForTrading, cashAvailableForWithdrawal, cashBalance, bondValue, cashReceipts, liquidationValue, longOptionMarketValue, longStockValue, moneyMarketFund, mutualFundValue, shortOptionMarketValue, shortStockValue, isInCall, unsettledCash, cashDebitCallValue, pendingDeposits, accountValue.

**CashBalance** (all number(double)): cashAvailableForTrading, cashAvailableForWithdrawal, cashCall, longNonMarginableMarketValue, totalCash, cashDebitCallValue, unsettledCash.

**Position** (number(double) unless noted): shortQuantity, averagePrice, currentDayProfitLoss, currentDayProfitLossPercentage, longQuantity, settledLongQuantity, settledShortQuantity, agedQuantity, `instrument` → AccountsInstrument, marketValue, maintenanceRequirement, averageLongPrice, averageShortPrice, taxLotAverageLongPrice, taxLotAverageShortPrice, longOpenProfitLoss, shortOpenProfitLoss, previousSessionLongQuantity, previousSessionShortQuantity, currentDayCost.

### 8.2 Account instruments

**AccountsBaseInstrument** (required: name, assetType): `assetType` enum EQUITY, OPTION, INDEX, MUTUAL_FUND, CASH_EQUIVALENT, FIXED_INCOME, CURRENCY, COLLECTIVE_INVESTMENT · `cusip` string · `symbol` string · `description` string · `instrumentId` integer(int64) · `netChange` number(double).

**AccountsInstrument**: `oneOf` with discriminator `assetType`: CASH_EQUIVALENT→AccountCashEquivalent, EQUITY→AccountEquity, FIXED_INCOME→AccountFixedIncome, MUTUAL_FUND→AccountMutualFund, OPTION→AccountOption.

| Subtype (all extend AccountsBaseInstrument) | Extra fields |
|---|---|
| AccountCashEquivalent | `type` enum SWEEP_VEHICLE, SAVINGS, MONEY_MARKET_FUND, UNKNOWN |
| AccountEquity | — |
| AccountFixedIncome | `maturityDate` date-time · `factor` double · `variableRate` double |
| AccountMutualFund | — |
| AccountOption | `optionDeliverables` array → AccountAPIOptionDeliverable · `putCall` enum PUT, CALL, UNKNOWN · `optionMultiplier` int32 · `type` enum VANILLA, BINARY, BARRIER, UNKNOWN · `underlyingSymbol` string |

**AccountAPIOptionDeliverable**: `symbol` string(int64) · `deliverableUnits` double · `apiCurrencyType` enum USD, CAD, EUR, JPY · `assetType` → assetType.

**assetType** (enum): EQUITY, MUTUAL_FUND, OPTION, FUTURE, FOREX, INDEX, CASH_EQUIVALENT, FIXED_INCOME, PRODUCT, CURRENCY, COLLECTIVE_INVESTMENT.

### 8.3 Orders (response)

**Order**:

| Field | Type |
|---|---|
| `session` | → session |
| `duration` | → duration |
| `orderType` | → orderType (includes UNKNOWN) |
| `cancelTime` | date-time |
| `complexOrderStrategyType` | → complexOrderStrategyType |
| `quantity` / `filledQuantity` / `remainingQuantity` | double |
| `requestedDestination` | → requestedDestination |
| `destinationLinkName` | string |
| `releaseTime` | date-time |
| `stopPrice` | double |
| `stopPriceLinkBasis` / `stopPriceLinkType` / `stopPriceOffset` / `stopType` | enums / double |
| `priceLinkBasis` / `priceLinkType` | enums |
| `price` | double |
| `taxLotMethod` | enum |
| `orderLegCollection` | array → OrderLegCollection |
| `activationPrice` | double |
| `specialInstruction` | enum |
| `orderStrategyType` | enum |
| `orderId` | int64 |
| `cancelable` / `editable` | boolean (default false) |
| `status` | → status |
| `enteredTime` / `closeTime` | date-time |
| `tag` | string |
| `accountNumber` | int64 (plain number in body) |
| `orderActivityCollection` | array → OrderActivity |
| `replacingOrderCollection` | array → Order |
| `childOrderStrategies` | array → Order |
| `statusDescription` | string |

**OrderRequest**: same fields as Order **except**: `orderType` → orderTypeRequest (no UNKNOWN); **no `requestedDestination` and no `tag`**; `replacingOrderCollection` and `childOrderStrategies` are arrays → OrderRequest. Read-only fields (`orderId`, `status`, `filledQuantity`, …) are in the schema but you send only the instruction fields (see §7 samples).

**OrderLegCollection**: `orderLegType` enum (EQUITY, OPTION, INDEX, MUTUAL_FUND, CASH_EQUIVALENT, FIXED_INCOME, CURRENCY, COLLECTIVE_INVESTMENT) · `legId` int64 · `instrument` → AccountsInstrument · `instruction` → instruction · `positionEffect` enum OPENING, CLOSING, AUTOMATIC · `quantity` double · `quantityType` enum ALL_SHARES, DOLLARS, SHARES · `divCapGains` enum REINVEST, PAYOUT · `toSymbol` string.

**OrderActivity** (discriminator `activityType`): `activityType` enum EXECUTION, ORDER_ACTION · `executionType` enum FILL · `quantity` double · `orderRemainingQuantity` double · `executionLegs` array → ExecutionLeg.

**ExecutionLeg**: `legId` int64 · `price` double · `quantity` double · `mismarkedQuantity` double · `instrumentId` int64 · `time` date-time.

**DateParam**: `date` string, ISO-8601 `yyyy-MM-dd'T'HH:mm:ss.SSSZ`.

### 8.4 Preview order

**PreviewOrder**: `orderId` int64 · `orderStrategy` → OrderStrategy · `orderValidationResult` → OrderValidationResult · `commissionAndFee` → CommissionAndFee.

**OrderStrategy**: `accountNumber` string · `advancedOrderType` enum NONE, OTO, OCO, OTOCO, OT2OCO, OT3OCO, BLAST_ALL, OTA, PAIR · `closeTime` date-time · `enteredTime` date-time · `orderBalance` → OrderBalance · `orderStrategyType` → orderStrategyType · `orderVersion` number · `session` → session · `status` → apiOrderStatus · `allOrNone` boolean · `discretionary` boolean · `duration` → duration · `filledQuantity` double · `orderType` → orderType · `orderValue` double · `price` double · `quantity` double · `remainingQuantity` double · `sellNonMarginableFirst` boolean · `settlementInstruction` → settlementInstruction · `strategy` → complexOrderStrategyType · `amountIndicator` → amountIndicator · `orderLegs` array → OrderLeg.

**OrderLeg**: askPrice, bidPrice, lastPrice, markPrice, projectedCommission, quantity (double) · `finalSymbol` string · `legId` number(long) · `assetType` → assetType · `instruction` → instruction.

**OrderBalance**: orderValue, projectedAvailableFund, projectedBuyingPower, projectedCommission (double).

**OrderValidationResult**: `alerts`, `accepts`, `rejects`, `reviews`, `warns` — each array → OrderValidationDetail.

**OrderValidationDetail**: `validationRuleName` string · `message` string · `activityMessage` string · `originalSeverity` → APIRuleAction · `overrideName` string · `overrideSeverity` → APIRuleAction.

**APIRuleAction** (enum): ACCEPT, ALERT, REJECT, REVIEW, UNKNOWN.

**CommissionAndFee**: `commission` → Commission · `fee` → Fees · `trueCommission` → Commission.
**Commission**: `commissionLegs` array → CommissionLeg. **CommissionLeg**: `commissionValues` array → CommissionValue. **CommissionValue**: `value` double · `type` → FeeType.
**Fees**: `feeLegs` array → FeeLeg. **FeeLeg**: `feeValues` array → FeeValue. **FeeValue**: `value` double · `type` → FeeType.

**FeeType** (enum): COMMISSION, SEC_FEE, STR_FEE, R_FEE, CDSC_FEE, OPT_REG_FEE, ADDITIONAL_FEE, MISCELLANEOUS_FEE, FTT, FUTURES_CLEARING_FEE, FUTURES_DESK_OFFICE_FEE, FUTURES_EXCHANGE_FEE, FUTURES_GLOBEX_FEE, FUTURES_NFA_FEE, FUTURES_PIT_BROKERAGE_FEE, FUTURES_TRANSACTION_FEE, LOW_PROCEEDS_COMMISSION, BASE_CHARGE, GENERAL_CHARGE, GST_FEE, TAF_FEE, INDEX_OPTION_FEE, TEFRA_TAX, STATE_TAX, UNKNOWN.

### 8.5 Order enums (as standalone schemas)

`session`, `duration`, `orderType`, `orderTypeRequest`, `complexOrderStrategyType`, `requestedDestination`, `stopPriceLinkBasis`, `stopPriceLinkType`, `stopPriceOffset` (number double), `stopType`, `priceLinkBasis`, `priceLinkType`, `taxLotMethod`, `specialInstruction`, `orderStrategyType`, `status`, `apiOrderStatus`, `amountIndicator`, `settlementInstruction`, `instruction`, `assetType` — values listed in §7.4, §7.5 and §8.2.

### 8.6 Transactions

**TransactionType** (enum; required `types` filter): TRADE, RECEIVE_AND_DELIVER, DIVIDEND_OR_INTEREST, ACH_RECEIPT, ACH_DISBURSEMENT, CASH_RECEIPT, CASH_DISBURSEMENT, ELECTRONIC_FUND, WIRE_OUT, WIRE_IN, JOURNAL, MEMORANDUM, MARGIN_CALL, MONEY_MARKET, SMA_ADJUSTMENT.

**Transaction** (discriminator `activityType`):

| Field | Type |
|---|---|
| `activityId` | int64 |
| `time` | date-time |
| `user` | → UserDetails |
| `description` | string |
| `accountNumber` | string |
| `type` | → TransactionType |
| `status` | enum VALID, INVALID, PENDING, UNKNOWN |
| `subAccount` | enum CASH, MARGIN, SHORT, DIV, INCOME, UNKNOWN |
| `tradeDate` / `settlementDate` | date-time |
| `positionId` / `orderId` | int64 |
| `netAmount` | double |
| `activityType` | enum ACTIVITY_CORRECTION, EXECUTION, ORDER_ACTION, TRANSFER, UNKNOWN |
| `transferItems` | array → TransferItem |

**UserDetails**: `cdDomainId` string · `login` string · `type` enum ADVISOR_USER, BROKER_USER, CLIENT_USER, SYSTEM_USER, UNKNOWN · `userId` int64 · `systemUserName` string · `firstName` string · `lastName` string · `brokerRepCode` string.

**TransferItem**: `instrument` → TransactionInstrument · `amount` double · `cost` double · `price` double · `feeType` enum COMMISSION, SEC_FEE, STR_FEE, R_FEE, CDSC_FEE, OPT_REG_FEE, ADDITIONAL_FEE, MISCELLANEOUS_FEE, FUTURES_EXCHANGE_FEE, LOW_PROCEEDS_COMMISSION, BASE_CHARGE, GENERAL_CHARGE, GST_FEE, TAF_FEE, INDEX_OPTION_FEE, UNKNOWN · `positionEffect` enum OPENING, CLOSING, AUTOMATIC, UNKNOWN.

### 8.7 Transaction instruments

**TransactionBaseInstrument** (required: name, assetType): same fields as AccountsBaseInstrument (`assetType`, `cusip`, `symbol`, `description`, `instrumentId`, `netChange`).

**TransactionInstrument**: `oneOf` with discriminator `assetType`: CASH_EQUIVALENT→TransactionCashEquivalent, COLLECTIVE_INVESTMENT→CollectiveInvestment, CURRENCY→Currency, EQUITY→TransactionEquity, FIXED_INCOME→TransactionFixedIncome, FOREX→Forex, FUTURE→Future, INDEX→Index, MUTUAL_FUND→TransactionMutualFund, OPTION→TransactionOption, PRODUCT→Product.

| Subtype | Extends | Extra fields |
|---|---|---|
| TransactionCashEquivalent | TransactionBaseInstrument | `type` enum SWEEP_VEHICLE, SAVINGS, MONEY_MARKET_FUND, UNKNOWN |
| CollectiveInvestment | TransactionBaseInstrument | `type` enum UNIT_INVESTMENT_TRUST, EXCHANGE_TRADED_FUND, CLOSED_END_FUND, INDEX, UNITS |
| Currency | TransactionBaseInstrument | — |
| TransactionEquity | TransactionBaseInstrument | `type` enum COMMON_STOCK, PREFERRED_STOCK, DEPOSITORY_RECEIPT, PREFERRED_DEPOSITORY_RECEIPT, RESTRICTED_STOCK, COMPONENT_UNIT, RIGHT, WARRANT, CONVERTIBLE_PREFERRED_STOCK, CONVERTIBLE_STOCK, LIMITED_PARTNERSHIP, WHEN_ISSUED, UNKNOWN |
| TransactionFixedIncome | TransactionBaseInstrument | `type` enum BOND_UNIT, CERTIFICATE_OF_DEPOSIT, CONVERTIBLE_BOND, COLLATERALIZED_MORTGAGE_OBLIGATION, CORPORATE_BOND, GOVERNMENT_MORTGAGE, GNMA_BONDS, MUNICIPAL_ASSESSMENT_DISTRICT, MUNICIPAL_BOND, OTHER_GOVERNMENT, SHORT_TERM_PAPER, US_TREASURY_BOND, US_TREASURY_BILL, US_TREASURY_NOTE, US_TREASURY_ZERO_COUPON, AGENCY_BOND, WHEN_AS_AND_IF_ISSUED_BOND, ASSET_BACKED_SECURITY, UNKNOWN · `maturityDate` date-time · `factor` double · `multiplier` double · `variableRate` double |
| Forex | TransactionBaseInstrument | `type` enum STANDARD, NBBO, UNKNOWN · `baseCurrency` → Currency · `counterCurrency` → Currency |
| Future | **TransactionInstrument** | `activeContract` boolean (default false) · `type` enum STANDARD, UNKNOWN · `expirationDate` date-time · `lastTradingDate` date-time · `firstNoticeDate` date-time · `multiplier` double |
| Index | **TransactionInstrument** | `activeContract` boolean (default false) · `type` enum BROAD_BASED, NARROW_BASED, UNKNOWN |
| TransactionMutualFund | TransactionBaseInstrument | `fundFamilyName` string · `fundFamilySymbol` string · `fundGroup` string · `type` enum NOT_APPLICABLE, OPEN_END_NON_TAXABLE, OPEN_END_TAXABLE, NO_LOAD_NON_TAXABLE, NO_LOAD_TAXABLE, UNKNOWN · `exchangeCutoffTime` / `purchaseCutoffTime` / `redemptionCutoffTime` date-time |
| TransactionOption | TransactionBaseInstrument | `expirationDate` date-time · `optionDeliverables` array → TransactionAPIOptionDeliverable · `optionPremiumMultiplier` int64 · `putCall` enum PUT, CALL, UNKNOWN · `strikePrice` double · `type` enum VANILLA, BINARY, BARRIER, UNKNOWN · `underlyingSymbol` string · `underlyingCusip` string · `deliverable` → TransactionInstrument |
| Product | TransactionBaseInstrument | `type` enum TBD, UNKNOWN |

**TransactionAPIOptionDeliverable**: `rootSymbol` string · `strikePercent` int64 · `deliverableNumber` int64 · `deliverableUnits` double · `deliverable` → TransactionInstrument · `assetType` → assetType.

### 8.8 Errors

**ServiceError**: `message` string · `errors` array<string>.

### 8.9 User preference (streamer bootstrap)

**UserPreference**: `accounts` array → UserPreferenceAccount · `streamerInfo` array → StreamerInfo · `offers` array → Offer.

**UserPreferenceAccount**: `accountNumber` string · `primaryAccount` boolean (default false) · `type` string · `nickName` string · `accountColor` string (Green | Blue) · `displayAcctId` string · `autoPositionEffect` boolean (default false).

**StreamerInfo** — the values the Streamer LOGIN and every request need:

| Field | Used as |
|---|---|
| `streamerSocketUrl` | WebSocket URL to connect to |
| `schwabClientCustomerId` | `SchwabClientCustomerId` on every request |
| `schwabClientCorrelId` | `SchwabClientCorrelId` on every request |
| `schwabClientChannel` | LOGIN `parameters.SchwabClientChannel` |
| `schwabClientFunctionId` | LOGIN `parameters.SchwabClientFunctionId` |

**Offer**: `level2Permissions` boolean (default false) · `mktDataPermission` string. Use these to tell whether you are entitled to Level 2 (BOOK services) and which market-data entitlement you have.

---
## 9. Market Data API — endpoints

Base `https://api.schwabapi.com/marketdata/v1`. Tags: Quotes, Option Chains, Option Expiration Chain, PriceHistory, Movers, MarketHours, Instruments. Errors use `ErrorResponse` (§5.5).

### Endpoint summary

| # | Method | Path | operationId | Purpose |
|---|---|---|---|---|
| 1 | GET | `/quotes` | getQuotes | Quotes for a list of symbols |
| 2 | GET | `/{symbol_id}/quotes` | getQuote | Quote for one symbol |
| 3 | GET | `/chains` | getChain | Option chain |
| 4 | GET | `/expirationchain` | getExpirationChain | Option expirations only (no contracts) |
| 5 | GET | `/pricehistory` | getPriceHistory | OHLCV candles |
| 6 | GET | `/movers/{symbol_id}` | getMovers | Top 10 movers for an index/exchange |
| 7 | GET | `/markets` | getMarketHours | Market hours, several markets |
| 8 | GET | `/markets/{market_id}` | getMarketHour | Market hours, one market |
| 9 | GET | `/instruments` | getInstruments | Instrument search / fundamentals |
| 10 | GET | `/instruments/{cusip_id}` | getInstrumentsByCusip | Instrument by CUSIP |

#### 1. GET /quotes
Get quotes by list of symbols.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `symbols` | query | | string | Comma-separated symbols. Example: `MRAD,EATOF,EBIZ,AAPL,BAC,AAAHX,AAAIX,$DJI,$SPX,MVEN,SOBS,TOITF,CNSWF,AMZN 230317C01360000,DJX 231215C00290000,/ESH23,./ADUF23C0.55,AUD/CAD` (equities, mutual funds, `$` indices, options, `/` futures, `./` futures options, `XXX/YYY` forex). Option examples are printed with one space; see §7.1 on padding |
| `fields` | query | | string, default `all` | Subset of root nodes, comma-separated: `quote`, `fundamental`, `extended`, `reference`, `regular`. E.g. `quote,reference`. Omit for the full response |
| `indicative` | query | | boolean | `true` adds the indicative quote for each ETF: request `ABC` → also returns `$ABC.IV` |

- 200: `QuoteResponse` = map `symbol → QuoteResponseObject` (+ `Schwab-Client-CorrelId`). Invalid symbols come back in a `QuoteError` object (`invalidSymbols`, `invalidCusips`, `invalidSSIDs`).
- Errors: 400, 401, 500.
- Defined in the spec but **not exposed** on this operation: `cusips` (e.g. `808524680,594918104`), `ssids` (Schwab security IDs, e.g. `1516105793,34621523`), `realtime` ("Only applicable if its Advisor token").

#### 2. GET /{symbol_id}/quotes
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `symbol_id` | path | Y | string | Symbol, e.g. `TSLA` |
| `fields` | query | | string, default `all` | Same as above |

- 200: `QuoteResponse`. Errors: 400, 401, 404, 500.

#### 3. GET /chains
Option chain for an optionable symbol, with contract details for each expiration.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `symbol` | query | **Y** | string | One symbol, e.g. `AAPL` |
| `contractType` | query | | enum CALL, PUT, ALL | Contract type |
| `strikeCount` | query | | integer | Number of strikes above or below the at-the-money price |
| `includeUnderlyingQuote` | query | | boolean | Include the underlying quote |
| `strategy` | query | | enum SINGLE, ANALYTICAL, COVERED, VERTICAL, CALENDAR, STRANGLE, STRADDLE, BUTTERFLY, CONDOR, DIAGONAL, COLLAR, ROLL | Default **SINGLE**. **ANALYTICAL** enables `volatility`, `underlyingPrice`, `interestRate`, `daysToExpiration` for theoretical values |
| `interval` | query | | number(double) | Strike interval for spread strategy chains |
| `strike` | query | | number(double) | Strike price |
| `range` | query | | string | Range (ITM/NTM/OTM etc.) |
| `fromDate` | query | | string(date) `yyyy-MM-dd` | From date |
| `toDate` | query | | string(date) `yyyy-MM-dd` | To date |
| `volatility` | query | | number(double) | ANALYTICAL only |
| `underlyingPrice` | query | | number(double) | ANALYTICAL only |
| `interestRate` | query | | number(double) | ANALYTICAL only |
| `daysToExpiration` | query | | integer(int32) | ANALYTICAL only |
| `expMonth` | query | | enum JAN, FEB, MAR, APR, MAY, JUN, JUL, AUG, SEP, OCT, NOV, DEC, ALL | Expiration month |
| `optionType` | query | | string | Option type (values not documented) |
| `entitlement` | query | | enum PN, NP, PP | Retail tokens only. PP = Paying Pro, NP = Non-Pro, PN = Non-Paying Pro |

- 200: `OptionChain`. Errors: 400, 401, 404, 500.
- Defined in the spec but not exposed on this operation: `isRealTimeRequest` ("Only applicable if its Advisor token, Get realtime Optionchain and skip entitlement check").

#### 4. GET /expirationchain
Expiration series for an optionable symbol, without individual contracts.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `symbol` | query | **Y** | string | One symbol, e.g. `AAPL` |

- 200: `ExpirationChain`. Errors: 400, 401, 404, 500.

#### 5. GET /pricehistory
Historical OHLCV for one symbol at a given frequency. Datetimes are epoch milliseconds.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `symbol` | query | **Y** | string | e.g. `AAPL` |
| `periodType` | query | | enum `day`, `month`, `year`, `ytd` | Chart period type |
| `period` | query | | integer(int32) | Number of periodTypes (table below) |
| `frequencyType` | query | | enum `minute`, `daily`, `weekly`, `monthly` | Bar unit (table below) |
| `frequency` | query | | integer(int32) | Bar size: minute → 1, 5, 10, 15, 30; daily/weekly/monthly → 1. **Default 1** |
| `startDate` | query | | integer(int64) epoch ms | e.g. `1451624400000`. Default: `endDate − period`, excluding weekends and holidays |
| `endDate` | query | | integer(int64) epoch ms | Default: **market close of the previous business day** |
| `needExtendedHoursData` | query | | boolean | Include extended hours |
| `needPreviousClose` | query | | boolean | Include previous close price/date |

Valid combinations:

| periodType | valid `period` (default) | valid `frequencyType` (default) |
|---|---|---|
| day | 1, 2, 3, 4, 5, 10 (**10**) | minute (**minute**) |
| month | 1, 2, 3, 6 (**1**) | daily, weekly (**weekly**) |
| year | 1, 2, 3, 5, 10, 15, 20 (**1**) | daily, weekly, monthly (**monthly**) |
| ytd | 1 (**1**) | daily, weekly (**weekly**) |

- 200: `CandleList`. Errors: 400, 401, 404, 500.
- Note the default `endDate`: without it you get **no current-day bars**. Send `endDate = now` for intraday.

#### 6. GET /movers/{symbol_id}
Top 10 securities by movement for an index or exchange.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `symbol_id` | path | **Y** | enum `$DJI`, `$COMPX`, `$SPX`, `NYSE`, `NASDAQ`, `OTCBB`, `INDEX_ALL`, `EQUITY_ALL`, `OPTION_ALL`, `OPTION_PUT`, `OPTION_CALL` | Index symbol (e.g. `$DJI`) |
| `sort` | query | | enum VOLUME, TRADES, PERCENT_CHANGE_UP, PERCENT_CHANGE_DOWN | Sort attribute |
| `frequency` | query | | integer enum 0, 1, 5, 10, 30, 60 (default **0**) | Spec text: "To return movers with the specified directions of up or down". By analogy with the SCREENER stream, it is the look-back window in minutes, 0 = all day (inference) |

- 200: `{ "screeners": [ Screener ] }`. Errors: 400, 401, 404, 500.

#### 7. GET /markets
Market hours for current or future dates across markets.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `markets` | query | **Y** | array of enum `equity`, `option`, `bond`, `future`, `forex` (unique) | Markets |
| `date` | query | | string(date) `YYYY-MM-DD` | **From today to 1 year ahead.** Default today |

- 200: map `market → product → Hours`. Errors: 400, 401, 500.

#### 8. GET /markets/{market_id}
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `market_id` | path | **Y** | enum `equity`, `option`, `bond`, `future`, `forex` | Market |
| `date` | query | | string(date) `YYYY-MM-DD` | From today to 1 year ahead; default today |

- 200: map `market → product → Hours`. Errors: 400, 401, 404, 500.

#### 9. GET /instruments
Instrument details by projection. `fundamental` returns fundamental data.

| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `symbol` | query | **Y** | string | Symbol or search text/regex |
| `projection` | query | **Y** | enum `symbol-search`, `symbol-regex`, `desc-search`, `desc-regex`, `search`, `fundamental` | Search mode |

- 200: `{ "instruments": [ InstrumentResponse ] }` (+ `Schwab-Resource-Version`, `Schwab-Client-CorrelId`). Errors: 400, 401, 500.

#### 10. GET /instruments/{cusip_id}
| Param | In | Req | Type | Description |
|---|---|---|---|---|
| `cusip_id` | path | **Y** | string | CUSIP |

- 200: `InstrumentResponse`. Errors: 400, 401, 404, 500.

---

## 10. Market Data API — schemas and response examples

### 10.1 Quotes

**QuoteResponse**: map `symbol → QuoteResponseObject` (e.g. key `SCHW`).

**QuoteResponseObject**: `oneOf` EquityResponse, OptionResponse, ForexResponse, FutureResponse, FutureOptionResponse, IndexResponse, MutualFundResponse, QuoteError. Switch on `assetMainType`.

**Per-asset response wrappers** (common: `assetMainType` → AssetMainType, `ssid` int64, `symbol` string, `realtime` boolean):

| Wrapper | Extra nodes |
|---|---|
| EquityResponse | `assetSubType` → EquityAssetSubType · `quoteType` → QuoteType · `extended` → ExtendedMarket · `fundamental` → Fundamental · `quote` → QuoteEquity · `reference` → ReferenceEquity · `regular` → RegularMarket |
| OptionResponse | `quote` → QuoteOption · `reference` → ReferenceOption |
| ForexResponse | `quote` → QuoteForex · `reference` → ReferenceForex |
| FutureResponse | `quote` → QuoteFuture · `reference` → ReferenceFuture |
| FutureOptionResponse | `quote` → QuoteFutureOption · `reference` → ReferenceFutureOption |
| IndexResponse | `quote` → QuoteIndex · `reference` → ReferenceIndex |
| MutualFundResponse | `assetSubType` → MutualFundAssetSubType · `fundamental` → Fundamental · `quote` → QuoteMutualFund · `reference` → ReferenceMutualFund |

**QuoteError**: `invalidCusips` array<string> · `invalidSSIDs` array<int64> · `invalidSymbols` array<string>.

**QuoteRequest** (POST body schema; no documented operation uses it): `cusips` array<string> · `fields` string · `ssids` array<int64 1..9999999999> · `symbols` array<string> · `realtime` boolean · `indicative` boolean. Max 500 of symbols + cusips + ssids combined.

**QuoteEquity**: `52WeekHigh`, `52WeekLow` double · `askMICId` string · `askPrice` double · `askSize` int32 · `askTime` int64 ms · `bidMICId` string · `bidPrice` double · `bidSize` int32 · `bidTime` int64 ms · `closePrice` (previous day) · `highPrice` · `lastMICId` string · `lastPrice` · `lastSize` int32 · `lowPrice` · `mark` · `markChange` · `markPercentChange` · `netChange` (last − prev close) · `netPercentChange` · `openPrice` · `quoteTime` int64 ms · `securityStatus` string (e.g. `Normal`) · `totalVolume` int64 (includes pre/post) · `tradeTime` int64 ms · `volatility` double.

**QuoteOption**: `52WeekHigh`, `52WeekLow`, `askPrice`, `askSize`, `bidPrice`, `bidSize`, `closePrice`, `delta`, `gamma`, `highPrice`, `indAskPrice`, `indBidPrice`, `indQuoteTime` (indicative fields: indicative option symbols only), `impliedYield`, `lastPrice`, `lastSize`, `lowPrice`, `mark`, `markChange`, `markPercentChange`, `moneyIntrinsicValue`, `netChange`, `netPercentChange`, `openInterest` (double), `openPrice`, `quoteTime`, `rho`, `securityStatus`, `theoreticalOptionValue`, `theta`, `timeValue`, `totalVolume`, `tradeTime`, `underlyingPrice`, `vega`, `volatility`.

**QuoteFuture**: `askMICId`, `askPrice`, `askSize`, `askTime`, `bidMICId`, `bidPrice`, `bidSize`, `bidTime`, `closePrice`, `futurePercentChange`, `highPrice`, `lastMICId`, `lastPrice`, `lastSize`, `lowPrice`, `mark`, `netChange`, `openInterest` int32, `openPrice`, `quoteTime`, `quotedInSession` boolean, `securityStatus`, `settleTime` int64 ms, `tick` (e.g. 0.25), `tickAmount` (e.g. 12.5), `totalVolume`, `tradeTime`.

**QuoteFutureOption**: `askMICId`, `askPrice`, `askSize`, `bidMICId`, `bidPrice`, `bidSize`, `closePrice`, `highPrice`, `lastMICId`, `lastPrice`, `lastSize`, `lowPrice`, `mark`, `markChange`, `netChange`, `netPercentChange`, `openInterest` int32, `openPrice`, `quoteTime`, `securityStatus`, `settlemetPrice` (sic — misspelled in the spec), `tick`, `tickAmount`, `totalVolume`, `tradeTime`.

**QuoteForex**: `52WeekHigh`, `52WeekLow`, `askPrice`, `askSize`, `bidPrice`, `bidSize`, `closePrice`, `highPrice`, `lastPrice`, `lastSize`, `lowPrice`, `mark`, `netChange`, `netPercentChange`, `openPrice`, `quoteTime`, `securityStatus`, `tick`, `tickAmount`, `totalVolume`, `tradeTime`.

**QuoteIndex**: `52WeekHigh`, `52WeekLow`, `closePrice`, `highPrice`, `lastPrice`, `lowPrice`, `netChange`, `netPercentChange`, `openPrice`, `securityStatus`, `totalVolume`, `tradeTime`.

**QuoteMutualFund**: `52WeekHigh`, `52WeekLow`, `closePrice`, `nAV`, `netChange`, `netPercentChange`, `securityStatus`, `totalVolume`, `tradeTime`.

**ExtendedMarket** (extended-hours quote): `askPrice`, `askSize`, `bidPrice`, `bidSize`, `lastPrice`, `lastSize`, `mark`, `quoteTime`, `totalVolume`, `tradeTime`.

**RegularMarket**: `regularMarketLastPrice`, `regularMarketLastSize` int32, `regularMarketNetChange`, `regularMarketPercentChange`, `regularMarketTradeTime` int64 ms.

**Fundamental** (quote node): `avg10DaysVolume` double · `avg1YearVolume` double · `declarationDate` date-time · `divAmount` · `divExDate` · `divFreq` → DivFreq · `divPayAmount` · `divPayDate` · `divYield` · `eps` · `fundLeverageFactor` · `fundStrategy` → FundStrategy · `nextDivExDate` · `nextDivPayDate` · `peRatio`.

**ReferenceEquity**: `cusip`, `description`, `exchange` (code, e.g. `q`), `exchangeName`, `fsiDesc`, `htbQuantity` int32, `htbRate` double, `isHardToBorrow` boolean, `isShortable` boolean, `otcMarketTier` string.

**ReferenceOption**: `contractType` → ContractType · `cusip` (e.g. `0AMZN.TK12300000`) · `daysToExpiration` int32 · `deliverables` string (e.g. `$6024.37 cash in lieu of shares, 212 shares of AZN`) · `description` · `exchange` (default `o`) · `exchangeName` · `exerciseType` → ExerciseType · `expirationDay` 1–31 · `expirationMonth` 1–12 · `expirationType` → ExpirationType · `expirationYear` · `isPennyPilot` boolean · `lastTradingDay` int64 ms · `multiplier` double · `settlementType` → SettlementType · `strikePrice` double · `underlying` string. (The live example also shows `uvExpirationType`, which is not in the schema.)

**ReferenceFuture**: `description` (e.g. `E-mini S&P 500 Index Futures,Jun-2021,ETH`) · `exchange` · `exchangeName` · `futureActiveSymbol` (e.g. `/ESM21`) · `futureExpirationDate` int64 ms · `futureIsActive` boolean · `futureMultiplier` double (e.g. 50) · `futurePriceFormat` (e.g. `D,D`) · `futureSettlementPrice` · `futureTradingHours` (e.g. `GLBX(de=1640;0=-1700151515301600;1=r-17001515r15301600d-15551640;7=d-16401555)`) · `product` (e.g. `/ES`). (The example also shows `futureIsTradable`, not in the schema.)

**ReferenceFutureOption**: `contractType` · `description` · `exchange` · `exchangeName` · `multiplier` · `expirationDate` int64 · `expirationStyle` string · `strikePrice` · `underlying`.

**ReferenceForex**: `description` (e.g. `Euro/USDollar Spot`) · `exchange` · `exchangeName` · `isTradable` boolean · `marketMaker` · `product` · `tradingHours`.

**ReferenceIndex**: `description` · `exchange` · `exchangeName`.

**ReferenceMutualFund**: `cusip` · `description` · `exchange` (default `m`) · `exchangeName` (default `MUTUAL_FUND`).

**Quote enums:**

| Schema | Values | Meaning |
|---|---|---|
| AssetMainType | BOND, EQUITY, FOREX, FUTURE, FUTURE_OPTION, INDEX, MUTUAL_FUND, OPTION | Instrument asset type |
| EquityAssetSubType | COE, PRF, ADR, GDR, CEF, ETF, ETN, UIT, WAR, RGT, (empty) | Only present if applicable |
| MutualFundAssetSubType | OEF, CEF, MMF, (empty) | Only present if applicable |
| ContractType | P, C | Put / Call |
| SettlementType | A, P | AM / PM settlement |
| ExpirationType | M, Q, S, W | M = end-of-month cycle (last business day of month); Q = quarterly (last business day of Mar/Jun/Sep/Dec); W = weekly (Friday short-term); S = 3rd Friday (regular) |
| ExerciseType | A, E | American / European |
| FundStrategy | A, L, P, Q, S, (empty) | Active, Leveraged, Passive, Quantitative, Short |
| DivFreq | 1, 2, 3, 4, 6, 11, 12, (empty) | Payments per year |
| QuoteType | NBBO, NFL, (empty) | NBBO = realtime; NFL = non-fee-liable quote |

### 10.2 Option chains

**OptionChain**: `symbol` · `status` · `underlying` → Underlying · `strategy` (enum as request) · `interval` · `isDelayed` boolean · `isIndex` boolean · `daysToExpiration` double · `interestRate` · `underlyingPrice` · `volatility` · `callExpDateMap` map<string, OptionContractMap> · `putExpDateMap` map<string, OptionContractMap>.

**OptionContractMap**: map<string, OptionContract>. Key structure is not documented in the spec. In practice: expiration key `"YYYY-MM-DD:DTE"` → strike key `"123.0"` → **array** of contracts (TradeDesk parses it this way; see §14).

**Underlying**: `ask`, `askSize`, `bid`, `bidSize`, `change`, `close`, `delayed`, `description`, `exchangeName` enum IND, ASE, NYS, NAS, NAP, PAC, OPR, BATS, `fiftyTwoWeekHigh`, `fiftyTwoWeekLow`, `highPrice`, `last`, `lowPrice`, `mark`, `markChange`, `markPercentChange`, `openPrice`, `percentChange`, `quoteTime`, `symbol`, `totalVolume`, `tradeTime`.

**OptionContract**: `putCall` enum PUT, CALL · `symbol` · `description` · `exchangeName` · `bidPrice` · `askPrice` · `lastPrice` · `markPrice` · `bidSize` · `askSize` · `lastSize` · `highPrice` · `lowPrice` · `openPrice` · `closePrice` · `totalVolume` · `tradeDate` · `quoteTimeInLong` · `tradeTimeInLong` · `netChange` · `volatility` · `delta` · `gamma` · `theta` · `vega` · `rho` · `timeValue` · `openInterest` · `isInTheMoney` · `theoreticalOptionValue` · `theoreticalVolatility` · `isMini` · `isNonStandard` · `optionDeliverablesList` array → OptionDeliverables · `strikePrice` · `expirationDate` string · `daysToExpiration` · `expirationType` → ExpirationType · `lastTradingDay` · `multiplier` · `settlementType` → SettlementType · `deliverableNote` · `isIndexOption` · `percentChange` · `markChange` · `markPercentChange` · `isPennyPilot` · `intrinsicValue` · `optionRoot`.

**OptionDeliverables**: `symbol`, `assetType`, `deliverableUnits`, `currencyType` (all strings).

**ExpirationChain**: `status` · `expirationList` array → Expiration.

**Expiration**: `daysToExpiration` int32 · `expiration` string · `expirationType` → ExpirationType · `standard` boolean · `settlementType` → SettlementType · `optionRoots` string. (The example uses `expirationDate`, not `expiration`; see §13.)

### 10.3 Price history

**CandleList**: `candles` array → Candle · `empty` boolean · `previousClose` double · `previousCloseDate` int64 ms · `previousCloseDateISO8601` string · `symbol` string.

**Candle**: `open`, `high`, `low`, `close` double · `volume` int64 · `datetime` int64 epoch ms · `datetimeISO8601` string.

### 10.4 Movers, market hours, instruments

**Screener** (one mover): `change` double (percent or value; default percent) · `description` · `direction` enum up, down · `last` double · `symbol` · `totalVolume` int64.

**Hours**: `date` · `marketType` (asset enum) · `exchange` · `category` · `product` · `productName` · `isOpen` boolean · `sessionHours` map<string, array → Interval> (keys seen: `preMarket`, `regularMarket`, `postMarket`).

**Interval**: `start`, `end` (ISO-8601 with offset).

TradeDesk use of **Hours** (October 22, server-residuals): while Schwab is connected the desk asks `GET /markets?markets=equity,option,future&date=` for today and the next 7 days, and for any other date from today to today + 365 days that its session rules need (one request at a time, ≤ 20 a minute; cached per date). The `equity` product (`EQ`) answers the exchange calendar's US-equities group: `isOpen` false on a weekday → closed; regular `09:30–16:00` ET → normal; a regular session ending before 16:00 ET → early close (`postMarket` end as the late-session close); other regular hours → "modified" (times stated, normal times used). Past dates always use the checked-in calendar. Futures hours are not used for the CME groups: they carry no CME holiday trade-date (merged) rule. ★ The equity product key (`EQ`) and the interval format are as documented, not yet observed live.

**InstrumentResponse**: `cusip` · `symbol` · `description` · `exchange` · `assetType` (enum BOND, EQUITY, ETF, EXTENDED, FOREX, FUTURE, FUTURE_OPTION, FUNDAMENTAL, INDEX, INDICATOR, MUTUAL_FUND, OPTION, UNKNOWN) · `bondFactor` · `bondMultiplier` · `bondPrice` · `fundamental` → FundamentalInst · `instrumentInfo` → Instrument · `bondInstrumentInfo` → Bond · `type` (same enum).

**Instrument**: `cusip`, `symbol`, `description`, `exchange`, `assetType`, `type`.

**Bond**: `cusip`, `symbol`, `description`, `exchange`, `assetType`, `bondFactor`, `bondMultiplier`, `bondPrice`, `type`.

**FundamentalInst** (projection=fundamental): `symbol`, `high52`, `low52`, `dividendAmount`, `dividendYield`, `dividendDate`, `peRatio`, `pegRatio`, `pbRatio`, `prRatio`, `pcfRatio`, `grossMarginTTM`, `grossMarginMRQ`, `netProfitMarginTTM`, `netProfitMarginMRQ`, `operatingMarginTTM`, `operatingMarginMRQ`, `returnOnEquity`, `returnOnAssets`, `returnOnInvestment`, `quickRatio`, `currentRatio`, `interestCoverage`, `totalDebtToCapital`, `ltDebtToEquity`, `totalDebtToEquity`, `epsTTM`, `epsChangePercentTTM`, `epsChangeYear`, `epsChange`, `revChangeYear`, `revChangeTTM`, `revChangeIn`, `sharesOutstanding`, `marketCapFloat`, `marketCap`, `bookValuePerShare`, `shortIntToFloat`, `shortIntDayToCover`, `divGrowthRate3Year`, `dividendPayAmount`, `dividendPayDate`, `beta`, `vol1DayAvg`, `vol10DayAvg`, `vol3MonthAvg`, `avg10DaysVolume`, `avg1DayVolume`, `avg3MonthVolume`, `declarationDate`, `dividendFreq`, `eps`, `corpactionDate`, `dtnVolume`, `nextDividendPayDate`, `nextDividendDate`, `fundLeverageFactor`, `fundStrategy`.

### 10.5 Errors

**ErrorResponse**: `errors` array → Error. **Error**: `id` uuid · `status` enum "400","401","404","500" · `title` · `detail` · `source` → ErrorSource. **ErrorSource**: `pointer` array<string> · `parameter` string · `header` string.

### 10.6 Response examples (from the spec)

**GET /instruments?symbol=AAPL,BAC&projection=symbol-search**

```json
{"instruments":[{"cusip":"037833100","symbol":"AAPL","description":"Apple Inc","exchange":"NASDAQ","assetType":"EQUITY"},{"cusip":"060505104","symbol":"BAC","description":"Bank Of America Corp","exchange":"NYSE","assetType":"EQUITY"}]}
```

**GET /instruments/{cusip}**

```json
{"cusip":"037833100","symbol":"AAPL","description":"Apple Inc","exchange":"NASDAQ","assetType":"EQUITY"}
```

**GET /markets/equity**

```json
{"equity":{"EQ":{"date":"2022-04-14","marketType":"EQUITY","exchange":"NULL","category":"NULL","product":"EQ","productName":"equity","isOpen":true,"sessionHours":{"preMarket":[{"start":"2022-04-14T07:00:00-04:00","end":"2022-04-14T09:30:00-04:00"}],"regularMarket":[{"start":"2022-04-14T09:30:00-04:00","end":"2022-04-14T16:00:00-04:00"}],"postMarket":[{"start":"2022-04-14T16:00:00-04:00","end":"2022-04-14T20:00:00-04:00"}]}}}}
```

**GET /markets?markets=equity,option**

```json
{"equity":{"EQ":{"date":"2022-04-14","marketType":"EQUITY","product":"EQ","productName":"equity","isOpen":true,"sessionHours":{"preMarket":[{"start":"2022-04-14T07:00:00-04:00","end":"2022-04-14T09:30:00-04:00"}],"regularMarket":[{"start":"2022-04-14T09:30:00-04:00","end":"2022-04-14T16:00:00-04:00"}],"postMarket":[{"start":"2022-04-14T16:00:00-04:00","end":"2022-04-14T20:00:00-04:00"}]}}},"option":{"EQO":{"date":"2022-04-14","marketType":"OPTION","product":"EQO","productName":"equity option","isOpen":true,"sessionHours":{"regularMarket":[{"start":"2022-04-14T09:30:00-04:00","end":"2022-04-14T16:00:00-04:00"}]}},"IND":{"date":"2022-04-14","marketType":"OPTION","product":"IND","productName":"index option","isOpen":true,"sessionHours":{"regularMarket":[{"start":"2022-04-14T09:30:00-04:00","end":"2022-04-14T16:15:00-04:00"}]}}}}
```

**GET /movers/$DJI** (placeholder values in the spec)

```json
{"screeners":[{"change":10,"description":"Dow jones","direction":"up","last":100,"symbol":"$DJI","totalVolume":100}]}
```

**GET /pricehistory?symbol=AAPL** (first candles)

```json
{"symbol":"AAPL","empty":false,"previousClose":174.56,"previousCloseDate":1639029600000,"candles":[{"open":175.01,"high":175.15,"low":175.01,"close":175.04,"volume":10719,"datetime":1639137600000},{"open":175.08,"high":175.09,"low":175.05,"close":175.05,"volume":500,"datetime":1639137660000}]}
```

**GET /expirationchain?symbol=AAPL** (first entries)

```json
{"expirationList":[{"expirationDate":"2022-01-07","daysToExpiration":2,"expirationType":"W","standard":true},{"expirationDate":"2022-01-21","daysToExpiration":16,"expirationType":"S","standard":true}]}
```

**GET /quotes — one object per asset type** (trimmed from the spec's MultiCriteriaSearch example; field sets are complete for each object shown):

```json
{
 "AAPL": {"assetMainType":"EQUITY","symbol":"AAPL","quoteType":"NBBO","realtime":true,"ssid":1973757747,
  "reference":{"cusip":"037833100","description":"Apple Inc","exchange":"Q","exchangeName":"NASDAQ"},
  "quote":{"52WeekHigh":169,"52WeekLow":1.1,"askMICId":"MEMX","askPrice":168.41,"askSize":400,"askTime":1644854683672,"bidMICId":"IEGX","bidPrice":168.4,"bidSize":400,"bidTime":1644854683633,"closePrice":177.57,"highPrice":169,"lastMICId":"XADF","lastPrice":168.405,"lastSize":200,"lowPrice":167.09,"mark":168.405,"markChange":-9.165,"markPercentChange":-5.1613,"netChange":-9.165,"netPercentChange":-5.1613,"openPrice":167.37,"quoteTime":1644854683672,"securityStatus":"Normal","totalVolume":22361159,"tradeTime":1644854683408,"volatility":0.0347},
  "regular":{"regularMarketLastPrice":168.405,"regularMarketLastSize":2,"regularMarketNetChange":-9.165,"regularMarketPercentChange":-5.1613,"regularMarketTradeTime":1644854683408},
  "fundamental":{"avg10DaysVolume":1,"avg1YearVolume":0,"divAmount":1.1,"divFreq":0,"divPayAmount":0,"divYield":1.1,"eps":0,"fundLeverageFactor":1.1,"peRatio":1.1}},
 "AAAIX": {"assetMainType":"MUTUAL_FUND","symbol":"AAAIX","realtime":true,"ssid":-1,
  "reference":{"cusip":"025085853","description":"American Century Strategic Allocation: Aggressive Fund - I Class","exchange":"3","exchangeName":"Mutual Fund"},
  "quote":{"52WeekHigh":9.24,"52WeekLow":7.48,"closePrice":9.12,"nAV":0,"netChange":-0.03,"netPercentChange":-0.3289,"securityStatus":"Normal","totalVolume":0,"tradeTime":0},
  "fundamental":{"avg10DaysVolume":0,"avg1YearVolume":0,"divAmount":0,"divFreq":0,"divPayAmount":0,"divYield":0.83059,"eps":0,"fundLeverageFactor":0,"peRatio":0}},
 "$SPX": {"assetMainType":"INDEX","symbol":"$SPX","realtime":true,"ssid":1819771877,
  "reference":{"description":"S&P DOW JONES INDEX S&P 500","exchange":"0","exchangeName":"Index"},
  "quote":{"52WeekHigh":4423.46,"52WeekLow":4385.52,"closePrice":4766.18,"highPrice":4423.46,"lastPrice":4396.2,"lowPrice":4385.52,"netChange":-369.98,"netPercentChange":-7.7626,"openPrice":4412.61,"securityStatus":"Unknown","totalVolume":628009977,"tradeTime":1644854683056}},
 "AMZN 220617C03170000": {"assetMainType":"OPTION","symbol":"AMZN 220617C03170000","realtime":true,"ssid":72507798,
  "reference":{"contractType":"C","daysToExpiration":123,"description":"Amazon.com Inc 06/17/2022 $3170 Call","exchange":"o","exchangeName":"OPR","expirationDay":17,"expirationMonth":6,"expirationYear":2022,"isPennyPilot":true,"lastTradingDay":1655510400000,"multiplier":100,"settlementType":"P","strikePrice":3170,"underlying":"AMZN","uvExpirationType":"S"},
  "quote":{"askPrice":223,"askSize":2,"askTime":0,"bidPrice":217.65,"bidSize":2,"bidTime":0,"closePrice":357.75,"delta":0.5106,"gamma":0.0007,"highPrice":0,"impliedYield":0.042,"indAskPrice":0,"indBidPrice":0,"indQuoteTime":0,"lastPrice":0,"lastSize":0,"lowPrice":0,"mark":220.325,"markChange":-137.425,"markPercentChange":-38.4137,"moneyIntrinsicValue":-40.795,"netChange":0,"netPercentChange":0,"openInterest":0,"openPrice":0,"quoteTime":1644854683379,"rho":4.5173,"securityStatus":"Normal","theoreticalOptionValue":221.4,"theta":-0.9619,"timeValue":220.325,"totalVolume":0,"tradeTime":0,"underlyingPrice":3129.205,"vega":7.1633,"volatility":32.8918}},
 "TOITF": {"assetMainType":"EQUITY","symbol":"TOITF","quoteType":"NBBO","realtime":true,"ssid":68444487,
  "reference":{"cusip":"89072T102","description":"TOPICUS COM INC","exchange":"9","exchangeName":"OTC Markets","otcMarketTier":"PC"}},
 "/ESZ21": {"assetMainType":"FUTURE","symbol":"/ESZ21","realtime":true,"ssid":0,
  "reference":{"description":"E-mini S&P 500 Index Futures,Dec-2021,ETH","exchange":"@","exchangeName":"XCME","futureActiveSymbol":"/ESZ21","futureExpirationDate":1639717200000,"futureIsActive":true,"futureIsTradable":true,"futureMultiplier":50,"futurePriceFormat":"D,D","futureSettlementPrice":4696,"futureTradingHours":"GLBX(de=1640;0=-17001600;1=r-17001600d-15551640;7=d-16401555)","product":"/ES"},
  "quote":{"askPrice":4694.5,"askSize":113,"askTime":0,"bidPrice":4694.25,"bidSize":57,"bidTime":0,"netChange":-1.5,"closePrice":4696,"futurePercentChange":-0.0003,"highPrice":4701,"lastPrice":4694.5,"lastSize":3,"lowPrice":4679.25,"mark":0,"openInterest":2328678,"openPrice":4696.5,"quoteTime":1637168671400,"securityStatus":"Unknown","settleTime":0,"tick":0.25,"tickAmount":12.5,"totalVolume":550778,"tradeTime":1637168671399}},
 "EUR/USD": {"assetMainType":"FOREX","symbol":"EUR/USD","ssid":1,"realtime":true,
  "reference":{"description":"Euro/USDollar Spot","exchange":"T","exchangeName":"GFT","isTradable":false,"marketMaker":"","product":"","tradingHours":""},
  "quote":{"52WeekHigh":1.135,"52WeekLow":1.1331,"askPrice":1.13456,"askSize":1000000,"bidPrice":1.13434,"bidSize":1000000,"netChange":0.00254,"closePrice":1.13191,"highPrice":1.135,"lastPrice":1.13445,"lastSize":0,"lowPrice":1.1331,"mark":1.13445,"openPrice":1.13324,"netPercentChange":0,"quoteTime":1637236739892,"securityStatus":"Unknown","tick":0,"tickAmount":0,"totalVolume":0,"tradeTime":1637236739892}}
}
```

(Long decimals are rounded here. The TOITF entry is trimmed to show the OTC `otcMarketTier` reference field; its quote is shaped like AAPL's. Option symbols are shown exactly as the spec prints them, with a single space. See §7.1 and §13 on padding.)

Observations from the examples: index quotes have no bid/ask; `securityStatus` may be `Unknown`; option `bidTime`/`askTime` can be 0; mutual funds return `ssid: -1`; futures `mark` can be 0.

---
## 11. Streamer API (WebSocket)

Source: Market Data Production → Documentation ("Schwab Streamer API").

The Streamer streams market data and account activity as **JSON over WebSockets**. Authentication and entitlements come from the **access token** (POST token endpoint). Connection details come from **GET `/trader/v1/userPreference`** → `streamerInfo` (§8.9). "Client" in this section means your application.

### 11.1 Connection sequence

1. `GET /trader/v1/userPreference` → take `streamerInfo` (`streamerSocketUrl`, `schwabClientCustomerId`, `schwabClientCorrelId`, `schwabClientChannel`, `schwabClientFunctionId`).
2. Open a WebSocket to `streamerSocketUrl`.
3. Send `ADMIN` / `LOGIN` with the access token. **Wait for the LOGIN response with `code: 0` before sending anything else.**
4. Send `SUBS`/`ADD` requests per service.
5. Read `response`, `notify` (heartbeats) and `data` messages.
6. `ADMIN` / `LOGOUT` to close.

**Limit: 1 Streamer connection per login at a time.** A second connection gets code 12 `CLOSE_CONNECTION` and is severed. Anything else streaming with the same Schwab login (another TradeDesk, an API app) competes for this one connection. TradeDesk reports code 12 as "another connection took over", stays on REST polling and does **not** reconnect by itself (that would close the other connection in turn); reconnecting Schwab takes it back.

### 11.2 Services

| Service | Description | Delivery type |
|---|---|---|
| LEVELONE_EQUITIES | Level 1 equities | Change |
| LEVELONE_OPTIONS | Level 1 options | Change |
| LEVELONE_FUTURES | Level 1 futures | Change |
| LEVELONE_FUTURES_OPTIONS | Level 1 futures options | Change |
| LEVELONE_FOREX | Level 1 forex | Change |
| NYSE_BOOK | Level 2 book, equities | Whole |
| NASDAQ_BOOK | Level 2 book, equities | Whole |
| OPTIONS_BOOK | Level 2 book, options | Whole |
| CHART_EQUITY | Chart candle, equities | All Sequence |
| CHART_FUTURES | Chart candle, futures | All Sequence |
| SCREENER_EQUITY | Advances/decliners, equities | Whole |
| SCREENER_OPTION | Advances/decliners, options | Whole |
| ACCT_ACTIVITY | Account activity (order fills, etc.) | All Sequence |

Plus `ADMIN` (LOGIN, LOGOUT).

**Delivery types:**

| Type | Meaning |
|---|---|
| All Sequence | Everything is streamed, **with a sequence number**. Not conflated by the streamer (the source may conflate). |
| Change | **Only subscribed fields that changed** are sent. Conflated by the streamer. Keep a per-symbol cache and merge. |
| Whole | The whole unit is sent, throttled. |

### 11.3 Request format

A message is either one request object or `{"requests": [ ... ]}`.

| Key | Required | Meaning |
|---|---|---|
| `service` | Y | `ADMIN`, `LEVELONE_EQUITIES`, … |
| `command` | Y | `LOGIN`, `SUBS`, `ADD`, `UNSUBS`, `VIEW`, `LOGOUT` |
| `requestid` | Y | Unique number for this request (examples send it as string or integer) |
| `SchwabClientCustomerId` | | `schwabClientCustomerId` from userPreference |
| `SchwabClientCorrelId` | | `schwabClientCorrelId` from userPreference: identifies the session / event chain |
| `parameters` | | `keys`, `fields`, `Authorization`, etc. |

**Commands:**

| Command | Behaviour |
|---|---|
| LOGIN | First request on a new connection. Must succeed before any other command. |
| SUBS | Subscribe to a set of keys for a service. **Overwrites all previous keys for that service** (`SUBS A,B,C` then `SUBS A` → only A remains). Convenient but inefficient for small changes. |
| ADD | Adds keys **without** removing existing ones. OK to use as the first subscription. (`ADD A,B` then `ADD C` → A, B, C.) |
| UNSUBS | Removes keys from the service's subscription. |
| VIEW | Changes the **field list** for a service; applies to all its symbols. |
| LOGOUT | Logs out; the Streamer closes the connection. |

Single-request example:

```json
{
  "requestid": "0",
  "service": "LEVELONE_EQUITIES",
  "command": "SUBS",
  "SchwabClientCustomerId": "Someone",
  "SchwabClientCorrelId": "3be0b7e7-5b8b-4fd3-9bed-7f49106cfe1",
  "parameters": {
    "keys": "AAPL",
    "fields": "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20,21,22,23,24,25,26,27,28,29,30,31,32,33,34,35,36,37,38,39,40,41,42,43,44,45,46,47,48,49,50,51,52,53,54"
  }
}
```

Multi-request example:

```json
{
  "requests": [
    {
      "requestid": "1", "service": "ADMIN", "command": "LOGIN",
      "SchwabClientCustomerId": "Someone", "SchwabClientCorrelId": "2be0b7e7-5b8b-4fd3-9bed-7f49106cfe1",
      "parameters": { "Authorization": "PN", "SchwabClientChannel": "IO", "SchwabClientFunctionId": "Tradeticket" }
    },
    {
      "requestid": "3", "service": "LEVELONE_EQUITIES", "command": "SUBS",
      "SchwabClientCustomerId": "Someone", "SchwabClientCorrelId": "2be0b7e7-5b8b-4fd3-9bed-7f49106cfe1",
      "parameters": { "keys": "AAPL", "fields": "0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19" }
    }
  ]
}
```

(As published. `"Authorization": "PN"` in this example is a placeholder; LOGIN needs the access token, §11.6. Sending LOGIN and SUBS in one batch risks code 20 — see §11.5.)

### 11.4 Response format

Three message types:

| Type | Meaning |
|---|---|
| `response` | Reply to a request |
| `notify` | Heartbeats |
| `data` | Streaming data |

Each item has `service`, `requestid`, `command`, `content` (plus `timestamp`, and `SchwabClientCorrelId` on responses).

```json
{"notify":[{"heartbeat":"1668715930582"}]}
```

```json
{
  "response": [
    {
      "service": "LEVELONE_EQUITIES", "command": "SUBS", "requestid": "0",
      "SchwabClientCorrelId": "3be0b7e7-5b8b-4fd3-9bed-7f49106cfe1",
      "timestamp": 1668715930582,
      "content": { "code": 0, "msg": "SUBS command succeeded" }
    }
  ]
}
```

```json
{
  "data": [
    {
      "service": "LEVELONE_EQUITIES", "timestamp": 1668715930585, "command": "SUBS",
      "content": [
        { "1": 149.81, "2": 149.82, "3": 149.811, "4": 4, "5": 2, "6": "Q", "7": "P", "8": 56049058, "9": 300,
          "10": 151.48, "11": 146.15, "12": " ", "13": 142.41, "14": "Q", "15": false, "16": "APPLE INC", "17": "D",
          "18": 146.43, "19": 7.401, "20": 182.94, "21": 129.04, "22": 0.04062, "23": 0, "24": 0, "25": 0,
          "26": "NASDAQ", "27": "", "28": true, "29": true, "30": 149.811, "31": 300, "32": 7.401, "33": "Normal",
          "34": 149.811, "35": 1668715930570, "36": 1668715930345, "37": 1668715930345, "38": 1668715930570,
          "39": 1668715930522, "40": "XNAS", "41": "ARCX", "42": "XADF", "43": 5.19696651, "44": 5.19696651,
          "45": 7.401, "46": 5.19696651, "key": "AAPL", "delayed": false }
      ]
    }
  ]
}
```

This sample's field numbering does **not** match the current LEVELONE_EQUITIES field table (e.g. here `"16": "APPLE INC"` and `"35"` is a timestamp). It looks like an older numbering. **Use the field tables below.** See §13.

### 11.5 Response codes

| Code | Name | Description | Connection severed | Notes |
|---|---|---|---|---|
| 0 | SUCCESS | Request succeeded | No | — |
| 3 | LOGIN_DENIED | Login denied | **Yes** | Reconnect and log in with a new token |
| 9 | UNKNOWN_FAILURE | Error of last resort | TBD | Contact TraderAPI@Schwab.com with the subscription's `schwabClientCorrelId` |
| 11 | SERVICE_NOT_AVAILABLE | Service not available | No | Unsupported service, or source not running. Contact Schwab with the correl ID |
| 12 | CLOSE_CONNECTION | Max connections reached | **Yes** | **Limit: 1 Streamer connection per user** |
| 19 | REACHED_SYMBOL_LIMIT | SUBS/ADD hit the total subscription symbol limit | No | Limit value not published |
| 20 | STREAM_CONN_NOT_FOUND | No connection found for user, or new session without login | TBD | Common causes: (1) a command sent right after LOGIN without waiting for the LOGIN response (race); (2) `SchwabClientCustomerId`/`SchwabClientCorrelId` changed after login; (3) Streamer disconnected while processing |
| 21 | BAD_COMMAND_FORMAT | Command does not match the specification | No | Fix the request format |
| 22 | FAILED_COMMAND_SUBS | SUBS failed | No | Common cause: two or more commands processed in parallel |
| 23 | FAILED_COMMAND_UNSUBS | UNSUBS failed | — | — |
| 24 | FAILED_COMMAND_ADD | ADD failed | — | — |
| 25 | FAILED_COMMAND_VIEW | VIEW failed | — | — |
| 26 | SUCCEEDED_COMMAND_SUBS | SUBS succeeded | No | — |
| 27 | SUCCEEDED_COMMAND_UNSUBS | UNSUBS succeeded | — | — |
| 28 | SUCCEEDED_COMMAND_ADD | ADD succeeded | — | — |
| 29 | SUCCEEDED_COMMAND_VIEW | VIEW succeeded | — | — |
| 30 | STOP_STREAMING | Streaming terminated by admin action, inactivity or slowness | **Yes** | Typical cause: **no subscriptions**. Read the message |

Practical rules: serialise commands (one in flight per service); never send SUBS before LOGIN code 0; subscribe soon after login (code 30 on idle connections); keep CustomerId/CorrelId fixed for the session.

### 11.6 ADMIN service

**LOGIN request:**

| Key | Type | Length | Value |
|---|---|---|---|
| `service` | String | var | `ADMIN` |
| `command` | String | var | `LOGIN` |
| `requestid` | Integer | var | Unique ID |
| `SchwabClientCustomerId` | String | var | from userPreference |
| `SchwabClientCorrelId` | String | var | from userPreference |
| `parameters.Authorization` | String | var | **Access token** from POST token. The docs show the raw token value, with no `Bearer ` prefix |
| `parameters.SchwabClientChannel` | String | 2 | Channel from userPreference |
| `parameters.SchwabClientFunctionId` | String | 5 | Page/source ID from userPreference (5 alphanumerics) |

```json
{
  "requests": [
    {
      "requestid": "1", "service": "ADMIN", "command": "LOGIN",
      "SchwabClientCustomerId": "Someone",
      "SchwabClientCorrelId": "5be0b7e7-5b8b-4fd3-9bed-7f49106cfe96",
      "parameters": { "Authorization": "Access Token", "SchwabClientChannel": "N9", "SchwabClientFunctionId": "APIAPP" }
    }
  ]
}
```

(`APIAPP` is 6 characters although the table says length 5. Use exactly what userPreference returns.)

**LOGIN response:** `response[].service = ADMIN`, `requestid`, `command = LOGIN`, `SchwabClientCorrelId`, `timestamp` (ms), `content.code` (0 = success, 3 = denied), `content.msg`:
- `server=hostname-instance` (for troubleshooting)
- `status=` **PN** (Non-Paying Pro), **NP** (Non-Pro), **PP** (Paying Pro)
- **No entitlements → you get NFL/delayed quotes.**
- An error message on failure.

```json
{"response":[{"service":"ADMIN","command":"LOGIN","requestid":"1","SchwabClientCorrelId":"5be0b7e7-5b8b-4fd3-9bed-7f49106cfe96","timestamp":1669828276886,"content":{"code":0,"msg":"server=s0166bdv-1;status=PN"}}]}
```

```json
{"response":[{"service":"ADMIN","command":"LOGIN","requestid":"1","SchwabClientCorrelId":"5be0b7e7-5b8b-4fd3-9bed-7f49106cfe96","timestamp":1669828982588,"content":{"code":3,"msg":"Login Denied.: token is invalid or has expired."}}]}
```

**LOGOUT request:** `service` ADMIN, `command` LOGOUT, `requestid`, `SchwabClientCustomerId`, `SchwabClientCorrelId`, `parameters` (may be empty). **Response:** `content.code` 0, `content.msg` `SUCCESS` or `FAILURE`.

```json
{"response":[{"service":"ADMIN","command":"LOGOUT","requestid":"0","SchwabClientCorrelId":"5be0b7e7-5b8b-4fd3-9bed-7f49106cfe95","timestamp":1669830137089,"content":{"code":0,"msg":"SUCCESS"}}]}
```

### 11.7 Common subscription request shape

All data services use the same request:

| Key | Value |
|---|---|
| `service` | service name |
| `command` | `SUBS`, `UNSUBS`, `ADD`, `VIEW` (ACCT_ACTIVITY: `SUBS`, `UNSUBS` only) |
| `requestid` | unique |
| `SchwabClientCustomerId`, `SchwabClientCorrelId` | from userPreference |
| `parameters.keys` | comma-separated upper-case symbols (format per service) |
| `parameters.fields` | comma-separated field numbers from the service's table |

```json
{
  "requests": [
    {
      "service": "LEVELONE_EQUITIES", "requestid": 1, "command": "SUBS",
      "SchwabClientCustomerId": "Someone", "SchwabClientCorrelId": "29bdf6d-b9d0-46dd-8786-424e1577bd",
      "parameters": { "keys": "SCHW,AAPL,SPY", "fields": "0,1,2,3,4,5,8,10" }
    }
  ]
}
```

**Extra keys returned with every Level 1 record** (not subscribable fields):

| Key | Type | Meaning |
|---|---|---|
| `key` | String | Usually the symbol |
| `delayed` | boolean | `false` = data from a **SIP** (consolidated feed). `true` = **NFL** (Non-Fee Liable): either delayed (typical for options, futures, futures options) or real-time from a subset of exchanges (typical for equities). Neither may show the most recent last or bid/ask |
| `assetMainType` | String | BOND, EQUITY, ETF, EXTENDED, FOREX, FUTURE, FUTURE_OPTION, FUNDAMENTAL, INDEX, INDICATOR, MUTUAL_FUND, OPTION, UNKNOWN |
| `assetSubType` | String | ADR, CEF, COE, ETF, ETN, GDR, OEF, PRF, RGT, UIT, WAR |
| `cusip` | String | 9-digit CUSIP |

LEVELONE_EQUITIES response example:

```json
{"data":[{"service":"LEVELONE_EQUITIES","timestamp":1714949592301,"command":"SUBS","content":[
 {"key":"SCHW","delayed":false,"assetMainType":"EQUITY","assetSubType":"COE","cusip":"808513105","1":76.08,"2":76.49,"3":76.44,"4":3,"5":1,"8":5414735,"10":76.47},
 {"key":"AAPL","delayed":false,"assetMainType":"EQUITY","assetSubType":"COE","cusip":"037833100","1":183.75,"2":183.8,"3":183.8,"4":1,"5":2,"8":163224109,"10":187},
 {"key":"SPY","delayed":false,"assetMainType":"EQUITY","assetSubType":"ETF","cusip":"78462F103","1":512.3,"2":512.32,"3":511.29,"4":8,"5":1,"8":72756709,"10":512.55}]}]}
```

### 11.8 LEVELONE_EQUITIES fields

Keys: equity symbols, upper case, comma-separated (e.g. `AAPL,TSLA,IBM`).

| # | Field | Type | Description / notes |
|---|---|---|---|
| 0 | Symbol | String | Ticker, upper case |
| 1 | Bid Price | double | Current bid |
| 2 | Ask Price | double | Current ask |
| 3 | Last Price | double | Last matched trade price |
| 4 | Bid Size | int | **Units are lots (typically 100 shares).** For NFL data it can be 0 with a non-zero bid, meaning under 100 shares |
| 5 | Ask Size | int | As bid size |
| 6 | Ask ID | char | Exchange with the ask |
| 7 | Bid ID | char | Exchange with the bid |
| 8 | Total Volume | long | Day's shares including pre/post. **Reset to zero at 7:28 am ET** |
| 9 | Last Size | long | Shares in last trade (units: shares) |
| 10 | High Price | double | Regular session only; 0 if no regular-session trade. **Reset to zero at 3:30 am ET** |
| 11 | Low Price | double | As high |
| 12 | Close Price | double | Previous day's close; updated from DB at 3:30 am ET |
| 13 | Exchange ID | char | Primary listing exchange (codes below) |
| 14 | Marginable | boolean | Eligible as margin collateral |
| 15 | Description | String | Company/index/fund name; loaded daily at 7:29:50 am ET |
| 16 | Last ID | char | Exchange of last trade |
| 17 | Open Price | double | Regular-session open; 0 if none; blank pre-market; reset to zero 3:30 am ET |
| 18 | Net Change | double | Last − Close (0 if close is 0) |
| 19 | 52 Week High | double | Intraday high merged with DB 52-week high |
| 20 | 52 Week Low | double | Intraday low merged with DB 52-week low |
| 21 | PE Ratio | double | Uses closing price, so does not stream intraday |
| 22 | Annual Dividend Amount | double | |
| 23 | Dividend Yield | double | |
| 24 | NAV | double | Mutual fund NAV; loaded after close |
| 25 | Exchange Name | String | Display name |
| 26 | Dividend Date | String | |
| 27 | Regular Market Quote | boolean | Last quote is a regular-market quote |
| 28 | Regular Market Trade | boolean | Last trade is a regular-market trade |
| 29 | Regular Market Last Price | double | Regular trades only |
| 30 | Regular Market Last Size | integer | "Currently realize/100", regular trades only |
| 31 | Regular Market Net Change | double | RegularMarketLastPrice − ClosePrice |
| 32 | Security Status | String | Normal, Halted, Closed |
| 33 | Mark Price | double | |
| 34 | Quote Time in Long | Long | Last bid/ask update, ms since epoch |
| 35 | Trade Time in Long | Long | Last trade, ms since epoch |
| 36 | Regular Market Trade Time in Long | Long | ms since epoch |
| 37 | Bid Time | long | ms since epoch |
| 38 | Ask Time | long | ms since epoch |
| 39 | Ask MIC ID | String | 4-char Market Identifier Code |
| 40 | Bid MIC ID | String | 4-char MIC |
| 41 | Last MIC ID | String | 4-char MIC |
| 42 | Net Percent Change | double | NetChange / ClosePrice × 100 |
| 43 | Regular Market Percent Change | double | RegularMarketNetChange / ClosePrice × 100 |
| 44 | Mark Price Net Change | double | e.g. 7.97 |
| 45 | Mark Price Percent Change | double | e.g. 4.2358 |
| 46 | Hard to Borrow Quantity | integer | −1 = NULL; ≥ 0 valid |
| 47 | Hard To Borrow Rate | double | null = NULL; range −99,999.999 to +99,999.999 |
| 48 | Hard to Borrow | integer | −1 NULL, 1 true, 0 false |
| 49 | shortable | integer | −1 NULL, 1 true, 0 false |
| 50 | Post-Market Net Change | double | PostMarketLastPrice − RegularMarketLastPrice (since regular close, typically 4:00 pm) |
| 51 | Post-Market Percent Change | double | PostMarketNetChange / RegularMarketLastPrice × 100 |

**Exchange ID codes (field 13):**

| Exchange | Code | Realtime/NFL |
|---|---|---|
| AMEX | A | Both |
| Indicator | : | Realtime only |
| Indices | 0 | Realtime only |
| Mutual Fund | 3 | Realtime only |
| NASDAQ | Q | Both |
| NYSE | N | Both |
| Pacific | P | Both |
| Pinks | 9 | Realtime only |
| OTCBB | U | Realtime only |

### 11.9 LEVELONE_OPTIONS fields

Keys: Schwab option symbols, upper case, comma-separated. Format `RRRRRRYYMMDDsWWWWWddd`: R = space-filled root (6), YYMMDD = expiration, s = C/P, WWWWW = whole strike, ddd = strike decimals. Example `AAPL  251219C00200000`. Requests and responses are shaped like LEVELONE_EQUITIES.

| # | Field | Type | Notes |
|---|---|---|---|
| 0 | Symbol | String | |
| 1 | Description | String | Loaded daily at 3:30 am ET |
| 2 | Bid Price | double | |
| 3 | Ask Price | double | |
| 4 | Last Price | double | |
| 5 | High Price | double | Regular session only; reset to 0 at 3:30 am ET |
| 6 | Low Price | double | As high |
| 7 | Close Price | double | Previous close; updated 7:29 am ET |
| 8 | Total Volume | long | Contracts incl. pre/post; reset 3:30 am ET |
| 9 | Open Interest | int | |
| 10 | Volatility | double | Implied volatility; reset to 0 at 3:30 am ET |
| 11 | Money Intrinsic Value | double | ITM positive, OTM negative |
| 12 | Expiration Year | int | |
| 13 | Multiplier | double | |
| 14 | Digits | int | Decimal places |
| 15 | Open Price | double | Regular session; set to 0 at 7:28 ET |
| 16 | Bid Size | int | Contracts |
| 17 | Ask Size | int | Contracts |
| 18 | Last Size | int | "Size in 100's" |
| 19 | Net Change | double | last − close if close > 0, else 0 |
| 20 | Strike Price | double | |
| 21 | Contract Type | char | |
| 22 | Underlying | String | |
| 23 | Expiration Month | int | |
| 24 | Deliverables | String | |
| 25 | Time Value | double | |
| 26 | Expiration Day | int | |
| 27 | Days to Expiration | int | |
| 28 | Delta | double | |
| 29 | Gamma | double | |
| 30 | Theta | double | |
| 31 | Vega | double | |
| 32 | Rho | double | |
| 33 | Security Status | String | Normal, Halted, Closed |
| 34 | Theoretical Option Value | double | |
| 35 | Underlying Price | double | |
| 36 | UV Expiration Type | char | |
| 37 | Mark Price | double | |
| 38 | Quote Time in Long | long | ms since epoch |
| 39 | Trade Time in Long | long | ms since epoch |
| 40 | Exchange | char | |
| 41 | Exchange Name | String | |
| 42 | Last Trading Day | long | |
| 43 | Settlement Type | char | |
| 44 | Net Percent Change | double | |
| 45 | Mark Price Net Change | double | |
| 46 | Mark Price Percent Change | double | |
| 47 | Implied Yield | double | |
| 48 | isPennyPilot | boolean | |
| 49 | Option Root | String | |
| 50 | 52 Week High | double | |
| 51 | 52 Week Low | double | |
| 52 | Indicative Ask Price | double | Index options only (0 otherwise) |
| 53 | Indicative Bid Price | double | Index options only |
| 54 | Indicative Quote Time | long | Index options only; ms since epoch |
| 55 | Exercise Type | char | |

### 11.10 LEVELONE_FUTURES fields

Keys: `'/' + root + month code + 2-digit year`, upper case, e.g. `/ESZ26`.

Month codes: F Jan, G Feb, H Mar, J Apr, K May, M Jun, N Jul, Q Aug, U Sep, V Oct, X Nov, Z Dec.
Common roots: ES (E-mini S&P 500), NQ (E-mini Nasdaq 100), CL (Light Sweet Crude), GC (Gold), HO (Heating Oil), BZ (Brent Crude), YM (Mini Dow).

| # | Field | Type | Updates RTH / ETH | Notes |
|---|---|---|---|---|
| 0 | Symbol | String | N/A | |
| 1 | Bid Price | double | Yes/Yes | Best bid |
| 2 | Ask Price | double | Yes/Yes | Best ask |
| 3 | Last Price | double | Yes/Yes | |
| 4 | Bid Size | long | Yes/Yes | Contracts |
| 5 | Ask Size | long | Yes/Yes | Contracts |
| 6 | Bid ID | char | Yes/Yes | Currently "?" (all CME) |
| 7 | Ask ID | char | Yes/Yes | Currently "?" |
| 8 | Total Volume | long | Yes/Yes | Incl. pre/post |
| 9 | Last Size | long | Yes/Yes | |
| 10 | Quote Time | long | Yes/Yes | ms since epoch |
| 11 | Trade Time | long | Yes/Yes | ms since epoch |
| 12 | High Price | double | Yes/Yes | |
| 13 | Low Price | double | Yes/Yes | |
| 14 | Close Price | double | N/A | Previous day's close |
| 15 | Exchange ID | char | N/A | Currently "?" |
| 16 | Description | String | N/A | |
| 17 | Last ID | char | Yes/Yes | |
| 18 | Open Price | double | Yes/Yes | |
| 19 | Net Change | double | Yes/Yes | last − close if close > 0, else 0 |
| 20 | Future Percent Change | double | Yes/Yes | (last − close)/close if close > 0, else 0 |
| 21 | Exchange Name | String | | |
| 22 | Security Status | String | Yes/Yes | Normal, Halted, Closed |
| 23 | Open Interest | int | Yes/Yes | |
| 24 | Mark | double | Yes/Yes | last if within spread, else (bid+ask)/2 |
| 25 | Tick | double | N/A | Minimum price increment |
| 26 | Tick Amount | double | N/A | Tick × multiplier |
| 27 | Product | String | N/A | |
| 28 | Future Price Format | String | N/A | `<numerator decimals>,<implied denominator>`; `D,D` = pure decimal (equity futures). Fixed income e.g. `3,32`: 101.8203125 = 101 + 26.25/32 → displayed `101'262` |
| 29 | Future Trading Hours | String | N/A | Day groups: 0 = Mon–Fri, 1 = Sunday, 7 = Saturday. `0=[-2000,1700]` → open, close; `1=[-1530,-1630,-1700,1515]` → open, close, open, close; `0=[-1800,1700,d,-1700,1900]` → open, close, DST flag, open, close |
| 30 | Future Is Tradable | boolean | N/A | |
| 31 | Future Multiplier | double | N/A | Point value |
| 32 | Future Is Active | boolean | Yes/Yes | |
| 33 | Future Settlement Price | double | Yes/Yes | Closing price |
| 34 | Future Active Symbol | String | N/A | Active contract symbol |
| 35 | Future Expiration Date | long | N/A | ms since epoch |
| 36 | Expiration Style | String | | |
| 37 | Ask Time | long | Yes/Yes | ms since epoch |
| 38 | Bid Time | long | Yes/Yes | ms since epoch |
| 39 | Quoted In Session | boolean | | Quoted during the active session |
| 40 | Settlement Date | long | N/A | ms since epoch (description text says "Expiration date of this contract") |

The portal refers to CME pages for fractional price display and DST trading hours (both links point to the same CME "Fractional Pricing - Display Examples" page).

### 11.11 LEVELONE_FUTURES_OPTIONS fields

Keys: `'.' + '/' + root + month code + 2-digit year + C/P + strike`, e.g. `./OZCZ23C565`.

**No Greeks and no implied volatility for futures options** (the table has none; confirmed October 21). TradeDesk models IV and gamma itself (Black-76, docs/OPTIONS.md §14).

| # | Field | Type | Updates RTH / ETH | Notes |
|---|---|---|---|---|
| 0 | Symbol | String | N/A | |
| 1 | Bid Price | double | Yes/Yes | |
| 2 | Ask Price | double | Yes/Yes | |
| 3 | Last Price | double | Yes/Yes | |
| 4 | Bid Size | long | Yes/Yes | |
| 5 | Ask Size | long | Yes/Yes | |
| 6 | Bid ID | char | Yes/Yes | "?" (CME) |
| 7 | Ask ID | char | Yes/Yes | "?" (CME) |
| 8 | Total Volume | long | Yes/Yes | |
| 9 | Last Size | long | Yes/Yes | |
| 10 | Quote Time | long | Yes/Yes | ms since epoch |
| 11 | Trade Time | long | Yes/Yes | ms since epoch |
| 12 | High Price | double | Yes/Yes | |
| 13 | Low Price | double | Yes/Yes | |
| 14 | Close Price | double | N/A | |
| 15 | Last ID | char | Yes/Yes | "?" (CME) |
| 16 | Description | String | N/A | |
| 17 | Open Price | double | Yes/Yes | |
| 18 | Open Interest | double | | |
| 19 | Mark | double | Yes/Yes | last if within spread, else mid |
| 20 | Tick | double | N/A | |
| 21 | Tick Amount | double | N/A | Tick × multiplier |
| 22 | Future Multiplier | double | N/A | Point value |
| 23 | Future Settlement Price | double | Yes/Yes | |
| 24 | Underlying Symbol | String | N/A | |
| 25 | Strike Price | double | | |
| 26 | Future Expiration Date | long | N/A | ms since epoch |
| 27 | Expiration Style | String | | |
| 28 | Contract Type | Char | | |
| 29 | Security Status | String | Yes/Yes | Normal, Halted, Closed |
| 30 | Exchange | char | Yes/Yes | |
| 31 | Exchange Name | String | Yes/Yes | |

### 11.12 LEVELONE_FOREX fields

Keys: currency pairs, upper case, e.g. `EUR/USD,USD/JPY,AUD/CAD`.

| # | Field | Type | Notes |
|---|---|---|---|
| 0 | Symbol | String | |
| 1 | Bid Price | double | |
| 2 | Ask Price | double | |
| 3 | Last Price | double | |
| 4 | Bid Size | long | |
| 5 | Ask Size | long | |
| 6 | Total Volume | long | |
| 7 | Last Size | long | |
| 8 | Quote Time | long | ms since epoch |
| 9 | Trade Time | long | ms since epoch |
| 10 | High Price | double | |
| 11 | Low Price | double | |
| 12 | Close Price | double | |
| 13 | Exchange | char | |
| 14 | Description | String | |
| 15 | Open Price | double | |
| 16 | Net Change | double | last − close if close > 0 |
| 17 | Percent Change | double | (last − close)/close if close > 0 |
| 18 | Exchange Name | String | |
| 19 | Digits | Int | Valid decimal places |
| 20 | Security Status | String | Normal, Halted, Closed |
| 21 | Tick | double | |
| 22 | Tick Amount | double | Tick × multiplier |
| 23 | Product | String | |
| 24 | Trading Hours | String | |
| 25 | Is Tradable | boolean | |
| 26 | Market Maker | String | |
| 27 | 52 Week High | double | |
| 28 | 52 Week Low | double | |
| 29 | Mark | double | |

### 11.13 BOOK services (NYSE_BOOK, NASDAQ_BOOK, OPTIONS_BOOK)

Level 2, delivery **Whole**. Keys: symbols, upper case, e.g. `AAPL,TSLA,IBM`. Commands: SUBS, UNSUBS, ADD, VIEW. Entitlement: see `offers[].level2Permissions` (§8.9).

**Book fields:**

| # | Field | Type | Description |
|---|---|---|---|
| 0 | Symbol | String | Ticker |
| 1 | Market Snapshot Time | long | ms since epoch |
| 2 | Bid Side Levels | Array | Bid price levels |
| 3 | Ask Side Levels | Array | Ask price levels |

**Price level sub-fields:**

| # | Field | Type | Description |
|---|---|---|---|
| 0 | Price | double | Price of this level |
| 1 | Aggregate Size | int | Total size at this level |
| 2 | Market Maker Count | int | Number of market makers at this level |
| 3 | Array of Market Makers | Array | Per-market-maker sizes |

**Market maker sub-fields:**

| # | Field | Type | Description |
|---|---|---|---|
| 0 | Market Maker ID | String | |
| 1 | Size | long | Market maker's size at this level |
| 2 | Quote Time | long | ms of this market maker's quote. **Measured November 2, 2026: the time of day in New York, not epoch** (36004176 at about 15:00:04 UTC is 10:00:04.176 New York) |

### 11.14 CHART_EQUITY fields

One-minute candles, delivery **All Sequence**. Keys: equity symbols.

**TradeDesk layout note (October 22).** Live data does NOT follow this table: on October 22 (Kevin's account, first live frame QQQ 12:23Z) the desk's layout check matched `legacy` — 1 sequence, 2–5 OHLC, 6 volume, 7 chart time, 8 chart day (TTD-V2's observation; the CHART_FUTURES order). TradeDesk therefore starts on `legacy` and, unless `settings.schwab.chartEquityLayout` pins `docs` or `legacy`, adopts whichever layout the first live frame that tells them apart matches (high ≥ open/close ≥ low, volume ≥ 0, chart time a whole minute containing the receive time). The result is written once to server.log as `[desk] schwab CHART_EQUITY layout check: … matches "<layout>"`, with `switched from …` when it adopted another layout and `MISMATCH` when a pinned layout differs.

| # | Field | Type | Notes |
|---|---|---|---|
| 0 | key | String | Symbol |
| 1 | Open Price | double | Minute open |
| 2 | High Price | double | Minute high |
| 3 | Low Price | double | Minute low |
| 4 | Close Price | double | Minute close |
| 5 | Volume | double | Minute volume |
| 6 | Sequence | long | Identifies the candle minute |
| 7 | Chart Time | long | ms since epoch |
| 8 | Chart Day | int | |

### 11.15 CHART_FUTURES fields

Keys: futures symbols (`/ESZ26` format, §11.10). **The field order differs from CHART_EQUITY.**

| # | Field | Type | Notes |
|---|---|---|---|
| 0 | key | String | Symbol |
| 1 | Chart Time | long | ms since epoch |
| 2 | Open Price | double | |
| 3 | High Price | double | |
| 4 | Low Price | double | |
| 5 | Close Price | double | |
| 6 | Volume | double | |

### 11.16 SCREENER services (SCREENER_EQUITY, SCREENER_OPTION)

Delivery **Whole**. Key format **`(PREFIX)_(SORTFIELD)_(FREQUENCY)`**:
- PREFIX — indices: `$COMPX`, `$DJI`, `$SPX`, `INDEX_ALL`; exchanges: `NYSE`, `NASDAQ`, `OTCBB`, `EQUITY_ALL`; options: `OPTION_PUT`, `OPTION_CALL`, `OPTION_ALL`
- SORTFIELD: `VOLUME`, `TRADES`, `PERCENT_CHANGE_UP`, `PERCENT_CHANGE_DOWN`, `AVERAGE_PERCENT_VOLUME`
- FREQUENCY (minutes): `0`, `1`, `5`, `10`, `30`, `60` (0 = all day)

Example key: `$SPX_VOLUME_0`.

| # | Field | Type | Description |
|---|---|---|---|
| 0 | symbol | String | Subscribed key |
| 1 | timestamp | long | Snapshot time, ms since epoch |
| 2 | sortField | String | As above |
| 3 | frequency | Integer | As above |
| 4 | Items | Array | Item objects below |

**Item fields:** `description` String · `lastPrice` double (≤ 2 dp) · `marketShare` double (≤ 2 dp) · `netChange` double (≤ 2 dp) · `netPercentChange` double (≤ 4 dp) · `symbol` String · `totalVolume` long · `trades` long (in frequency window) · `volume` long (in frequency window).

### 11.17 ACCT_ACTIVITY

Account activity such as fills; delivery **All Sequence**. The request table names the service `ACCOUNT_ACTIVITY`, but the services table and the example use **`ACCT_ACTIVITY`** — use `ACCT_ACTIVITY`. Commands: **SUBS, UNSUBS** only.

| Parameter | Value |
|---|---|
| `keys` | Any client string; the Streamer echoes it in updates. Only the first key is used |
| `fields` | Table says `"0"` expected; the example sends `0,1,2,3` |

```json
{
  "requests": [
    {
      "service": "ACCT_ACTIVITY", "requestid": "2", "command": "SUBS",
      "SchwabClientCustomerId": "Someone", "SchwabClientCorrelId": "f308b89-19a7-2d18-4a0a-1c5e7120336",
      "parameters": { "keys": "Account Activity", "fields": "0,1,2,3" }
    }
  ]
}
```

**Response fields:**

| Field | Name | Type | Meaning |
|---|---|---|---|
| `seq` | Sequence | Integer | Message number. After a reconnect, a repeated `seq` can be ignored as a duplicate |
| `key` | Key | String | Your key from the request |
| 1 | Account | String | Account number where the activity happened |
| 2 | Message Type | String | Determines the format of field 3 |
| 3 | Message Data | String | JSON describing the update, NULL in some cases, or plain text for ERROR |

The message-type catalogue and the field-3 JSON schemas are **not documented** on the portal.

---
## 12. Symbology and limits quick reference

### 12.1 Symbol formats

| Asset | Format | Example | Where documented |
|---|---|---|---|
| Equity / ETF | Ticker, upper case | `AAPL`, `SPY` | All |
| Index | `$` + name | `$SPX`, `$DJI`, `$COMPX` | Quotes, movers, screener |
| ETF indicative value | `$` + ETF + `.IV` | `$ABC.IV` (with `indicative=true`) | Quotes |
| Equity option | Root padded to 6 + `YYMMDD` + `C`/`P` + strike ×1000 in 8 digits | `AAPL  251219C00200000` ($200 call) | Orders §7.1, Streamer §11.9 |
| Future | `/` + root + month code + YY | `/ESZ26` | Streamer §11.10, quotes |
| Futures option | `./` + root + month code + YY + `C`/`P` + strike | `./OZCZ23C565` | Streamer §11.11 |
| Forex | `BASE/QUOTE` | `EUR/USD` | Quotes, Streamer §11.12 |
| Mutual fund | Ticker | `AAAIX` | Quotes |
| Movers / screener key | see §9 #6 and §11.16 | `$SPX`, `$SPX_VOLUME_0` | |

Futures month codes: F Jan · G Feb · H Mar · J Apr · K May · M Jun · N Jul · Q Aug · U Sep · V Oct · X Nov · Z Dec.

URL-encode symbols in query strings (`$` → `%24`, `/` → `%2F`, space → `%20`). The transactions endpoint says so explicitly.

### 12.2 Limits and timings

| Item | Value | Source |
|---|---|---|
| Access token lifetime | 30 min (`expires_in` 1800) | OAuth docs |
| Refresh token lifetime | 7 days, then full re-authorisation (CAG) | OAuth docs |
| Order PUT/POST/DELETE | 0–120 per minute per account, set per app | Order docs |
| Order GET | Unthrottled | Order docs |
| Streamer connections | 1 per user | Streamer code 12 |
| Streamer symbol limit | Exists (code 19); value not published | Streamer |
| Quotes per request | 500 symbols + cusips + ssids | QuoteRequest schema |
| `GET /accounts/{n}/orders` range | Max 1 year; `maxResults` default 3000 | Spec |
| `GET /orders` range | `fromEnteredTime` within 60 days of today | Spec |
| Transactions | Max 3000 per response; max 1 year range | Spec |
| Market hours `date` | Today to +1 year | Spec |
| Callback URL field | 255 chars (256 in one guide) | Portal |
| Individual Developer apps | 1 | Guide |
| Products per app | 1 | Guide |
| Access request review | Usually ≤ 2 business days | Guide |
| Company invites | Expire after 7 days | Guide |
| Asset types for order entry | EQUITY, OPTION only | Order docs |

### 12.3 Daily reset times stated for Level 1 data (ET)

| Item | Time |
|---|---|
| Equity high/low/open → 0 | 3:30 am |
| Equity close price loaded | 3:30 am |
| Equity total volume → 0 | 7:28 am |
| Equity description loaded | 7:29:50 am |
| Option description loaded; high/low/volume/volatility → 0 | 3:30 am |
| Option close price loaded | 7:29 am |
| Option open → 0 | 7:28 |
| Mutual fund NAV | After market close |

---

## 13. Inconsistencies and gotchas

Things the portal states in two ways, or that a client must handle defensively. Verify the ★ items with one real call before relying on them.

1. **Callback field length:** 255 characters (Trader doc, Create App guide) vs. 256 (Callback URL guide). Stay ≤ 255.
2. **Multiple callback URLs:** "do not separate the comma and the next URL with a space", but the guide's example has a space. Use no space.
3. **Sandbox:** "The Trader API Sandbox environments will be available later this year" — undated. Assume production only.
4. **Scopes:** the spec's operations declare `oauth: [read, write]`; the Swagger UI authorize URL uses `scope=readonly`; the token response returns `"scope": "api"`; the documented authorize template sends no scope. You don't choose scopes; what you can do depends on the app's product and the accounts selected at CAG.
5. **Refresh token rotation** ★: the refresh response contains `refresh_token`. Whether it is new and whether the 7-day window restarts is not stated. Always store the returned value. Plan for full re-auth every 7 days.
6. **Abandoned re-auth invalidates the current token:** starting Step 1 and not finishing it invalidates the current access token.
7. **Option symbol padding:** the rule is a 6-character space-padded root. The portal's sample text shows a single space (`XYZ 240315C00500000`), likely because HTML collapsed the spaces. Send the padded form.
8. **Option sample strike:** "XYZ March 15, 2024 $50 CALL" is written as `C00500000`, which encodes **$500** under the stated rule. $50 would be `C00050000`.
9. **"Vertical Call Spread" sample** actually uses puts (`P00045000` / `P00043000`) and `NET_DEBIT`.
10. **Price types:** samples send `price`/`stopPrice` sometimes as strings (`"6.45"`), sometimes as numbers (`14.97`). The schema says `number(double)`. Send numbers.
11. **LEVELONE_EQUITIES data example** uses an older field numbering (e.g. `"16": "APPLE INC"`, timestamps in `"35"`–`"39"`). The request example asks for fields up to 54, but the table ends at 51. Trust the table (§11.8).
12. **Service name:** `ACCOUNT_ACTIVITY` (request table) vs `ACCT_ACTIVITY` (service list, example). Use `ACCT_ACTIVITY`. Fields: table says `"0"`, example sends `"0,1,2,3"`.
13. **`SchwabClientFunctionId`** is listed as length 5; the example value `APIAPP` is 6. Use what userPreference returns.
14. **LOGOUT tables:** the request table describes `SchwabClientCustomerId` with function-ID text; the response table lists `command LOGIN`. The actual example shows `LOGOUT`.
15. **Multi-request example** puts `"Authorization": "PN"` in LOGIN. That is not a token. It also batches LOGIN with SUBS, which code 20's notes warn can race.
16. **CHART_EQUITY vs CHART_FUTURES field order differs** (§11.14 vs §11.15). Equity: 1–4 = OHLC, 5 = volume, 6 = sequence, 7 = time. Futures: 1 = time, 2–5 = OHLC, 6 = volume. ★ TradeDesk now follows the equity table and logs which layout the first live frame matches (§11.14 note).
17. **Level 1 equity sizes are in lots** (typically 100 shares). NFL bid/ask size can be 0 with a valid price. REST `QuoteEquity` sizes are described as "Number of shares". ★ Check units on a live frame before mixing REST and stream sizes.
18. **`ExpirationChain`:** the schema says `expiration`; the example returns `expirationDate`. ★ Accept both.
19. **`OptionContract` price field names** ★: the schema says `bidPrice`, `askPrice`, `lastPrice`, `markPrice`. TradeDesk reads those first and still accepts `bid`, `ask`, `last`, `mark` (October 22). Chain captures keep `markPrice` and the contract's `quoteTimeInLong` (ms) as Schwab's own quote time; the chain's quote time is the `underlying.quoteTime` (else the newest contract quote time), stored beside TradeDesk's receive time, which stays the as-of time (server-residuals, October 22). ★ Confirm on a live chain that `quoteTimeInLong` is epoch ms.
20. **Undocumented fields in examples:** `uvExpirationType` (option reference), `futureIsTradable` (future reference). The schema has a typo: `settlemetPrice` (QuoteFutureOption).
21. **`GET /accounts/{n}/transactions/{id}`** returns an **array** per the spec.
22. **`types` (transactions)** is required and typed as a single `TransactionType`. Whether a comma-separated list is accepted is not documented.
23. **`/orders` vs per-account orders:** 60-day window vs 1-year window.
24. **Movers `frequency`** is described as "directions of up or down", which is wrong. Values 0/1/5/10/30/60 match the screener minute windows.
25. **`previewOrder` body** is typed as `PreviewOrder` (same as the response). No sample is given. ★ Test one preview.
26. **`AccountsBaseInstrument` / `TransactionBaseInstrument`** list `name` as required, but no `name` property exists. Don't validate strictly against the spec.
27. **`userPreference`** is documented as an array, and `streamerInfo` as an array. Accept array or object.
28. **LEVELONE_FUTURES field 40 "Settlement Date"** is described as "Expiration date of this contract".
29. **Rate limits:** the only published REST limit is the order throttle. Treat 429 as possible on market data and back off. TradeDesk's 110/min is its own cap.
30. **Default `pricehistory` endDate** is the previous business day's close, so intraday requests must pass `endDate`.
31. **Spec-defined but unused parameters/headers** (`cusips`, `ssids`, `realtime`, Schwab-Client-* headers) are not part of the retail contract (§5.1, §9).
32. **Terms and Conditions** for Trader API - Individual were not captured (§ intro). Read them in the portal before production use.
33. **Screener items, seen on real data (November 3, 2026; not in Schwab's text):** `netPercentChange` is a fraction, not a percent (0.005086 for +0.51%), on equity and option rows. `totalVolume` is not the symbol's: on the volume and trades sorts it is one total on every row, and `marketShare` is `volume` as a percent of it; on the percent sorts it equalled the row's `volume`. `volume` is the symbol's own. Option lists can carry filler rows with the symbol `N/A`. `AVERAGE_PERCENT_VOLUME` sent nothing on the three keys tried in market hours. The REST `/movers` list reads the same way, has no `direction`, and came back in the same order for every sort and window tried on `$SPX`, `NYSE`, `NASDAQ`, `$COMPX`, `OPTION_CALL` and `EQUITY_ALL`. [Report](../archive/process-2026-11/docs/handoff/2026-11-03-schwab-movers-real-data.md).
34. **`indicative=true`, seen on real data (November 3, 2026):** the reply for SPY and QQQ carried no `$ABC.IV`. Asked for by name, `$SPY.IV`, `$IWM.IV`, `$DIA.IV` and `$XLK.IV` answer; `$QQQ.IV` has no quote.
35. **Chain sizes, seen on real data (November 3, 2026):** the reply has `isChainTruncated`, not in Schwab's text; it read false on every chain tried. A request with no limits failed on SPY (http-502). All strikes over 45 days answered on SPY, QQQ and META and failed on `$SPX` and `$NDX`. `$SPX` at 200 strikes failed. 80 strikes over 400 days answered on all five, up to 8,134 contracts, in under 5 seconds. Futures symbols are refused (http-400). [Report](../archive/process-2026-11/docs/handoff/2026-11-03-wider-chains.md). November 5: `$SPX` and `$NDX` all strikes over 45 days failed again as one request (http-502), and answered with `contractType` CALL and PUT asked separately, `$SPX` 7,244 each and `$NDX` 6,520 each, in about 4 seconds whether asked one after the other or at the same moment. `$SPX`'s four date ranges added up to the same 14,488, and on SPY, QQQ and META the two sides added up to the whole chain exactly. [Report](../archive/process-2026-11/docs/handoff/2026-11-05-schwab-all-strikes.md).


### 13.1 Not documented by Schwab at all (learn from live data)

These are gaps, not contradictions. No page on the portal answers them.

| # | Gap | What to do |
|---|---|---|
| U1 | ACCT_ACTIVITY message types (field 2) and the JSON format of field 3 | Log raw messages on first live use and document them |
| U2 | Streamer subscription symbol limit (code 19) | Log the count when code 19 first appears |
| U3 | Any REST market-data rate limit | Handle HTTP 429 with back-off; record when it happens |
| U4 | Whether a refresh returns a new refresh token and restarts the 7-day window | Compare the token and expiry after one refresh |
| U5 | Request body `previewOrder` actually accepts | Test one preview |
| U6 | Whether `types` (transactions) accepts several values | Test once |
| U7 | `optionType` values (chains) and `range` values beyond "ITM/NTM/OTM etc." | Test or leave unset |
| U8 | Exact key format of `callExpDateMap` / `putExpDateMap` | Seen in practice as `YYYY-MM-DD:DTE` → strike → array; confirm |
| U9 | Heartbeat interval and idle timeout on the Streamer | Measure on first live session |
| U10 | Which entitlement (`PN`/`NP`/`PP`) your account gets, and whether quotes are real time or delayed | Read LOGIN `status=` and the `delayed` flag on first live session |
| U11 | Trader API - Individual Terms and Conditions | Not captured (download link); read in the portal |

---

## 14. TradeDesk cross-check

Compared on 2026-10-13 against `server/desk/schwab.mjs`, `scripts/desk/schwab-login.mjs`, `scripts/schwab_auth.py`, `engine/schwab_auth.py`, `engine/schwab_oauth.py`, `engine/schwab_rest.py`, `server/desk/market.mjs`, `tests/desk-schwab.test.mjs`. This is a read-only comparison; no code was changed and no Schwab call was made.

**Matches the docs:**

| Area | TradeDesk | Docs |
|---|---|---|
| OAuth endpoints | `https://api.schwabapi.com/v1/oauth/authorize`, `/v1/oauth/token` | Same |
| Callback | Requires `https://127.0.0.1[:port]` (default `https://127.0.0.1:8182`) | HTTPS required; `https://127.0.0.1` allowed. Must match the registered URL **exactly, including port** (§3) |
| Refresh lifetime | `REFRESH_DAYS = 7` | 7 days |
| REST auth | `Authorization: Bearer`, `Accept: application/json`; 401 → one renew + retry; 429 → `throttle` | Matches §4.4, §4.6 |
| Quotes | `GET /marketdata/v1/quotes?symbols=…&fields=quote,reference` | Valid `fields` values |
| Price history | daily: `periodType=year&frequencyType=daily&frequency=1` + start/end; minute: `periodType=day&frequencyType=minute&frequency=1&needExtendedHoursData=true` + start/end | Valid combinations (§9 #5) |
| Chains | `symbol`, `strikeCount=80`, `fromDate`/`toDate` (`yyyy-MM-dd`, NY date), `includeUnderlyingQuote=true` | Valid params |
| Instruments | `projection=symbol-regex` / `desc-regex` | Valid enums |
| Streamer bootstrap | `GET /trader/v1/userPreference` → `streamerInfo` (array or object) | §8.9, §11.1 |
| LOGIN | `ADMIN`/`LOGIN` with `Authorization` = raw access token, `SchwabClientChannel`, `SchwabClientFunctionId`; **waits for LOGIN code 0 before ADD** | Matches; avoids code 20 race |
| Subscriptions | `ADD` per symbol (not `SUBS`) | ADD keeps existing keys (§11.3) |
| LEVELONE_EQUITIES fields | `0,1,2,3,4,5,8,34,35` → symbol, bid, ask, last, bid size, ask size, volume, quote time, trade time | Matches §11.8 |

**Updated October 22 (`feat/schwab-capabilities`):** items 1, 2, 4 and 5 below are addressed — CHART_EQUITY follows the documented layout with a logged live check; chain prices read the spec names first; the rate-limit comment says 110/min is TradeDesk's own cap; codes 12, 19 and 30 are reported (desk status, server.log, capability facts). TradeDesk now also uses `/expirationchain`, `/markets` (today to +1 year, cached per day), `/movers` (top 10), `pricehistory` `needPreviousClose`, LEVELONE_EQUITIES fields 9–12, 17, 18, 32, 33 with `delayed`, a small near-ATM LEVELONE_OPTIONS subset (SPY/QQQ), `$SPX`/`$NDX` chains behind a capability check (off since 2026-11-11 unless `settings.schwab.indexChains` is `true`: ES converts from SPY and NQ from QQQ), and NASDAQ_BOOK/NYSE_BOOK only with `level2Permissions` (throttled aggregated snapshots). Report: [docs/handoff/2026-10-22-schwab-capabilities.md](../archive/process-2026-11/docs/handoff/2026-10-22-schwab-capabilities.md).

**Mismatches and open items (as found on 2026-10-13):**

1. **CHART_EQUITY field indexes appear off by one (likely bug) ★.** `SchwabFeed.data()` emits `['MB', key, r['7']*1000, r['2'], r['3'], r['4'], r['5'], r['6']]`, i.e. it treats fields 2–5 as OHLC and **field 6 as volume**. `market.mjs` stores `m[7]` (that field 6) as the minute volume. Per §11.14, CHART_EQUITY field 6 is **Sequence** and volume is **field 5**; OHLC are 1–4. The mapping used matches the **CHART_FUTURES** layout (2–6), not CHART_EQUITY. The unit test fixture (`tests/desk-schwab.test.mjs` line 124) encodes the same assumption, so tests pass. **Effect if the docs are right:** streamed minute volume shows the candle sequence number, and the bar's OHLC is shifted. **Next step:** capture one live CHART_EQUITY frame (when Kevin approves a live session), confirm, then fix `data()` and the test fixture.
2. **Option-chain contract price names ★.** `normaliseChain()` reads `c.bid`, `c.ask`, `c.last`; the spec's `OptionContract` uses `bidPrice`, `askPrice`, `lastPrice`, `markPrice`. `isChainRealtime` (read by TradeDesk) is not in the spec; `isDelayed` is. Confirm against one real chain response. If the spec names are what Schwab sends, bid/ask/last come back as `null` today.
3. **Level 1 sizes are lots.** `level1()` passes bid/ask size through unchanged. Per §11.8 these are lots (usually ×100 shares), while REST quote sizes are documented as shares (★ §13 #17).
4. **Rate-limit comment.** `schwab.mjs` says "about 120 market-data requests per minute". The portal publishes 0–120/min **only for order requests per account**. No market-data limit is published. Keep the 429 handling.
5. **Streamer response codes.** TradeDesk treats LOGIN codes 3 and 30 as denied and closes on code 12. Codes 19 (symbol limit), 20, 21–25 (command failures) and 30 after login (stop streaming, e.g. no subscriptions) are not specifically handled. Consider surfacing them in desk status.
6. **Heartbeats.** `notify` heartbeat messages are ignored. A stall detector could use them.

---

*End of reference. Re-capture if Schwab changes the portal. Spec versions: Market Data OpenAPI 3.0.3, Accounts and Trading OpenAPI 3.0.1 (each `info.version` 1.0.0).*

<a id="live-test-findings"></a>
## Live test findings (TradeDesk, 2026-11-09 and 2026-11-10)

What the real API returned when asked through the running desk (`schwab-look`). Where this differs from the documentation above, this is what was observed.

- Real-time quotes work for $TICK, $TRIN, $ADVN, $DECN, $VIX, $VXN, $TNX, $SPX, $COMPX, /ES and /NQ.
- 2 trading days of 1-minute history work for $TICK, $ADVN, $DECN, $VIX and $VXN.
- Quirks:
  - $ADD returns 0, so compute it as ADVN − DECN.
  - $TNX is the yield × 10.
  - `:CGI` symbols are invalid.
  - /ES and /NQ come back keyed as the front month (/ESZ26).
  - Breadth symbols come back typed EQUITY/IND.
  - VIX/VXN history ends at 14:59 CT.
- **Market-hours check (2026-11-10, 10:50 CT, two quotes 67 s apart):**
  - $TICK updates live (204 → 194, new timestamp), and so do $ADVN and $DECN. Also live: $TRIN, $UVOL and $DVOL (NYSE up/down volume).
  - **Nasdaq breadth works under Schwab.com names, not thinkorswim names** (Kevin's tip, tested live 11:00 CT, two quotes a minute apart, all moving): $TICQE (TICK), $ADVQE (advancers), $DECQE (decliners), $TRIQE (TRIN), $UVOQE (up volume), $DVOQE (down volume), $VOLQE (total volume). Also live: $TICA (AMEX TICK).
  - **History needs start and end dates, not a "period"** (tested 11:19 CT). Asked with `startDate`/`endDate`, 1-minute history is current to the minute for every name. Asked with `period`, it stops at the previous close and the Nasdaq names come back empty. The desk's own chart requests already use dates.
  - How far back, 1-minute: $TICK about 43 days (13,232 bars). The Nasdaq names give **today only**, starting 6:00 CT, however far back is asked, and have no daily bars. Earlier days for Nasdaq must come from the desk's own recording.
  - Dead names (recognised but 0, or invalid): $ADVNDC, $DECNDC, $TICKQ, $ADVN/Q, $DECN/Q, $TICK/Q, $TRINQ, $UVOLQ, $DVOLQ, $TICT, $TICSE, $ADVT, $ADVQ, $DECQ, and $UNCQE and $ISSQE (on Schwab's old symbol list, but the API says invalid).
  - Not tested: whether live streaming (`LEVELONE_EQUITIES`) carries the Nasdaq names. The desk refuses to subscribe `$` names today, so testing it is a code change for the breadth board planning talk.
- **Breadth panel samples (2026-11-11, 15:09 CT, nine minutes after the close):**
  - $VOLD returns 0: compute it as $UVOL − $DVOL. $TRIN and $TRIQE answer.
  - $UVOQE returned 92233720368.54776 (a number-overflow value, not a real volume) while $DVOQE looked normal. Recheck in market hours; the reader must reject that value.
  - VIX futures are not available (/VX and /VXM are invalid). The indexes $VIX9D, $VIX, $VIX3M, $VIX6M and $VIX1D all answer with last, open and previous close, so term structure is $VIX against $VIX3M.
  - Quotes carry no VWAP field. Compute VWAP from today's 1-minute bars, which carry volume (SPY: 390 bars a day, regular hours).
  - Daily history gives 33 bars for a 45-day ask, enough for a 20-day average. Today's bar is included and is dated the evening before in CT.
  - 1-minute history for $VIX, $ADVN and $ADVQE is current to the last minute, so the 15-minute look-backs can refill after a restart.
  - QQQE trades thinly: its last trade was 5 minutes old at the sample.
- **Futures board samples (2026-11-11, 17:11 CT, eleven minutes after the reopen):**
  - /RTY and /YM answer in real time like /ES and /NQ, keyed by the front contract (/RTYZ26, /YMZ26). 1-minute history works for both (5 days asked, about 4,100 bars) and honours the start date.
  - A future's `closePrice` is the prior settlement and `netChange` is last − that. `openPrice` is the 17:00 CT open (it equalled the open of the 17:00 minute bar).
  - After the 17:00 CT reopen `closePrice` was still the day-before's settlement (ES 7544.25 against a 15:00 CT price near 7639). It changes when the final settlement arrives, later in the evening.
  - QQQ and SPY `lastPrice` follows after-hours trades (QQQ 683.44 against a regular close of 690.38); the regular close is the last regular-hours 1-minute bar (14:59 CT).
  - After the close both $UVOQE and $DVOQE returned the overflow value. Their 1-minute history held real numbers to 14:59 CT (up 12.26 billion, down 3.87 billion).
- **Market-hours recheck (2026-11-12, 08:34 CT, four minutes after the open):**
  - $UVOQE (Nasdaq up volume) still returned the overflow value as a quote, and its 1-minute history gave 173,974,208,512 for the 08:34 bar, which is not a real volume either (down volume was 1.74 billion). $DVOQE, $UVOL and $DVOL were normal. So Nasdaq VOLD cannot be taken from Schwab's up volume, in or out of market hours; the Internals panel shows "bad data" for it.
  - /ES, /NQ, /RTY and /YM matched the Futures panel within one tick a few seconds apart; the prior settlement had changed overnight to the 2026-11-11 settlement (ES 7640.5).
- **Macro panel samples (2026-11-12, 13:05 to 13:20 CT, regular hours):**
  - $TNX (10-year) and $TYX (30-year) come back typed INDEX with `lastPrice` = the yield × 10 (51.13 = 5.113%), a `tradeTime` that steps every 10 to 20 seconds and no `quoteTime`. `closePrice` is the prior day's last value (49.98). Both have 1-minute bars (volume 0) and daily bars.
  - Their 1-minute bars run 7:20 AM to 2:00 PM CT: asked without extended hours, the day before held 330 bars (8:30 AM to 1:59 PM CT); asked with them, today started 70 minutes earlier. So the yield indexes stop an hour before the stock close.
  - 2026-11-11 was Veterans Day (bond market closed, stocks open): $TNX sat at 49.98 in every bar that day.
  - UUP trades thinly: its last trade was 37 seconds old at one sample and its quote 14 seconds old at another, with the feed fine. HYG and QQQ were current to the second.
  - /CL, /GC, /BTC, /ZN and /6E answer in real time, keyed by the front contract (/CLZ26, /GCZ26, /BTCX26, /ZNZ26, /6EZ26: bitcoin's front month is the current month). `closePrice` is the prior settlement and `netChange` is last − that (/CL 88.62 against 86.53; /ZN 105.390625 against 106.03125).
  - All five have 1-minute history through the night: 30 hours asked gave /ZN 1,658 bars, /6E 1,733, /CL 1,739, /GC 1,741 and /BTC 1,289 (bitcoin skips quiet minutes).
  - Already known that day: $DXY, /DX and every 2-year yield symbol tried are invalid.
- **What Schwab gives a stock card (Saturday 2026-11-14, markets closed, Friday's numbers; NVDA, NMAX, SOUN, HOLO, BBAI):**
  - `marketCapFloat` was filled on all five (NMAX 21.5 million of 89.9 million shares, HOLO 21.9 of 22.5 million, SOUN 415.7 of 455.9 million). It carries no date.
  - `shortIntToFloat` and `shortIntDayToCover` were 0 on all five, as on the three of November 13. `reference.isHardToBorrow` is a real yes or no (true on the four small stocks, false on NVDA); `htbRate` was 0 everywhere.
  - The two requests disagree on the 10-day average volume: the quote's `fundamental.avg10DaysVolume` against `/instruments` `avg10DaysVolume` gave NMAX 717,006 and 770,017, NVDA 232.4 and 299.4 million. `/instruments` `avg1DayVolume` is the 1-year average under another name (NMAX 1,132,628 against the quote's `avg1YearVolume` 1,134,218). `avg3MonthVolume` is filled; `vol1DayAvg`, `vol10DayAvg` and `vol3MonthAvg` are 0; `dtnVolume` matched nothing.
  - After the close `quote.closePrice` is already that day's close and `quote.netPercentChange` is the after-hours move from it (NMAX −1.36%); the day's move is `regular.regularMarketPercentChange` (NMAX +31.4%). `regular.regularMarketTradeTime` read 3:00 PM CT on the Nasdaq stocks and 6:00 PM CT on the two NYSE stocks. `securityStatus` read "Closed" on three and "Normal" on two at the same moment.
  - Only `lastEarningsDate` is given; there is no next earnings date.
  - 1-minute bars with extended hours, asked for 60 days, came back from September 28 (48 days, about 34 sessions): 29,234 bars for SOUN, 6,073 for thin HOLO (a minute with no trade has no bar). 5-minute and 30-minute bars, asked for 120 days, came back from July 17. Daily bars: 276 sessions.
  - The 1-minute bars of a day add up to less than `quote.totalVolume`: NMAX 4,434,051 against 5,080,084, SOUN 17,415,024 against 18,949,747, SPY 30.0 against 38.7 million. The stock card's pace therefore compares bars with bars.
  - After the close `quote.highPrice` is the regular-hours high: SOUN's was 3.615 while its bars had a premarket high of 3.67 (and one regular-hours bar at 3.62, half a cent above Schwab's own high).
  - Not seen: whether `quote.highPrice` counts premarket trades while the session is open, and whether `quote.totalVolume` counts after-hours trades (SOUN's was 18,949,747 against 19,007,877 on the daily bar).
- **What Schwab gives a stock scanner (2026-11-13, 9:53 to 10:00 CT, regular hours):**
  - There is no scan with filters. The only market-wide lists are top-10 lists.
  - `GET /movers` ignored `sort` and `frequency`: for each of EQUITY_ALL, NASDAQ, NYSE, $COMPX and $SPX, all four requests (PERCENT_CHANGE_UP 0 and 5, VOLUME, TRADES) returned the same ten, the volume leaders, with stocks under $1 and leveraged funds among them.
  - The SCREENER_EQUITY stream does sort. `EQUITY_ALL_PERCENT_CHANGE_UP_0` gave ten real gainers, refreshed within seconds, each row with symbol, description, last, net change, % change, volume, trades and market share. Every row in the up and down lists was above $5, and a $5.80 stock up 98% that led the volume list (FCUV) was not in it, so the list has a floor the docs do not state (the prior close, as far as two lists show). Single-stock leveraged funds took about half the rows. `AVERAGE_PERCENT_VOLUME` returned nothing in 45 seconds for EQUITY_ALL, NASDAQ and NYSE.
  - Per stock, the quote's `fundamental` block carries `avg10DaysVolume`, `avg1YearVolume` and `sharesOutstanding`. `GET /instruments` with `projection=fundamental` adds `marketCapFloat`, which is the float in shares despite its name (NVDA 23.18 billion of 24.15 billion shares; NMAX 21.5 million of 89.9 million), plus `avg3MonthVolume`, `shortIntToFloat` (0 on all three samples) and `corpactionDate`. Before the open, `quote.totalVolume` is the premarket volume.
  - Symbol search by pattern: `A.*` was refused (http 400); `AA.*` found 29,083, mutual funds first. Not a clean way to list every stock.
  - Not tested: more than about 80 symbols in one quote request (the docs say 500), and several symbols in one `/instruments` request.
- **Stocks before the open (2026-11-13, 8:10 CT; NVDA, AAPL, MSFT, AMZN, GOOGL, META, TSLA, AVGO, QQQ):** `quote.lastPrice` and `quote.tradeTime` are the live premarket trade; `quote.closePrice` and `regular.regularMarketLastPrice` are the last regular close; `quote.netPercentChange` is the premarket move against that close. The `extended` block held an overnight trade (2:59 CT) and is not the live one. 1-minute bars with extended hours started at 6:00 CT; without them, none before the open. The Mega-caps panel reads its premarket and after-hours move from these fields.
- **Macro panel, the same afternoon (2026-11-12, 14:04 and 15:04 CT):**
  - $TNX and $TYX stopped at 13:59:54 CT: `tradeTime` stayed there and `lastPrice` stayed at the last value (51.03, 54.33) for the rest of the day. The Macro panel treats 90 seconds without a tick as stopped.
  - /CL and /GC kept the same `closePrice` (86.53, 4000.5) after their own afternoon settlement times: the prior settlement does not change during the trading day.
  - Four minutes after the stock close, /ZN, /6E, /CL, /GC and /BTC were all current to the second.
  - After the close UUP and HYG `lastPrice` follows after-hours trades (HYG 76.98 against a 15:00 CT close of 77.005), like QQQ and SPY: the regular close is the last regular-hours 1-minute bar.
  - Not seen yet: when `closePrice` of these five futures moves to the new settlement in the evening (assumed to behave like /ES), a morning before the open, and a weekend.
- **No symbol bug in the desk** (checked 2026-11-09): the running desk (`server/desk/schwab.mjs`) already takes `$` and `/` symbols. Asked live through its `schwab-look` command, it returned quotes for $TICK, $ADVN, $VIX, $TNX, /ES and /NQ and 391 one-minute $TICK bars. The refusal was in the old Python probe tool, which the desk never used.
- **Accounts and trades** (2026-11-15; shapes only, read with every value hidden). The desk reads `GET /accounts/accountNumbers`, `GET /accounts?fields=positions` and `GET /accounts/{hash}/transactions?types=TRADE` (`server/desk/schwab-account.mjs`), nothing else under `/trader/v1/accounts`.
  - `positions` is absent (not an empty list) on an account that holds none. An account also has `aggregatedBalance`, `isPortfolioMargin` and `isIntradayMargin`, which §8.1 does not list. A position's instrument has `uniformSymbol`; the cash sweep is a position with `assetType` CASH_EQUIVALENT.
  - Trades come newest first. `time` and `tradeDate` look like `2026-11-13T19:39:15+0000` (no colon in the offset). `activityId` is unique; one `orderId` is shared by an order's partial fills. No `user`, `description`, `positionId` or `activityType` was present.
  - A trade has one security item (`assetType` EQUITY, COLLECTIVE_INVESTMENT for funds, or FUTURE) with a signed `amount` (+ bought, − sold), `price`, `cost` and `positionEffect` OPENING or CLOSING; a short future opens with a negative amount. Fees are CURRENCY items with a `feeType` (COMMISSION, SEC_FEE, TAF_FEE, OPT_REG_FEE, FUTURES_EXCHANGE_FEE), often zero; other CURRENCY items have no `feeType`.
  - A FUTURE item has `quoteSymbol` and `rootSymbol` but **no multiplier**: the desk takes it from its product list, else from `cost ÷ amount ÷ price`.
  - `types=TRADE` over 10 days returned 300 rows for the active account: well under the 3000 cap.

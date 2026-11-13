# Anjoman crawl findings (for CropCycle, Telegraph Hackathon S2, Apps & Agents)

Crawled 2026-11-11/12 from WSL with `curl` + browser User-Agent. Anjoman is a Next.js (Turbopack) app; the
`/dashboard/hackathon/season-2/*` pages are server-rendered, so their text is in the raw HTML. The gated
pages (faucet, evaluators, registrations) render only a "Sign in" stub, so I read their behaviour out of
the `/_next/static/chunks/*.js` bundles. Chunk file names are per-build and will change on redeploy.

Legend: **[V]** verified directly (page text, live HTTP response, RPC call); **[C]** read from client JS
bundle (shows what the page does, not necessarily what the server enforces); **[U]** unverified / inferred.

Nothing was POSTed anywhere. The only non-GET/RPC-read calls were JSON-RPC `eth_call` simulations and
`eth_getBalance` against the public Sepolia RPC (no transactions sent). I did not read
`apps/cropcycle/.env`.

---

## 0. Site map (what actually exists)

Plain routes from the task do not exist: `/faucet`, `/hackathon`, `/build`, `/evaluators`, `/demand`,
`/api/faucet` all return 404. `/miners` 308-redirects to `/dashboard/explore/miners`; `/docs` 307-redirects to
`/docs/introduction`. [V]

Real navigation (sidebar, from https://anjoman.ai/dashboard and `chunks/1afuy35yiueht.js`) [V]:

| Group | Route |
|---|---|
| Use | `/dashboard` (Overview), `/dashboard/jobs`, `/dashboard/activity`, `/dashboard/account` (Account & Billing), `/dashboard/faucet` |
| Supply | `/dashboard/build`, `/dashboard/earn` (labelled "Miners"), `/dashboard/eval` (labelled "Evaluators"), `/dashboard/registrations`, `/dashboard/badges` |
| Network | `/dashboard/explore` (+ `/miners`, `/miners/leaderboard`, `/intents`, `/signals`, `/wasm`, `/validators`), `/dashboard/demand`, `/dashboard/apps` (+ `/apps/submit`), `/dashboard/integrations` |
| Validate | `/dashboard/validate` (node-operator application form; not relevant to us) |
| Hackathon | `/dashboard/hackathon` (Overview), `/dashboard/hackathon/season-1`, `/dashboard/hackathon/season-2` with sub-pages `why`, `how-it-works`, `tracks`, `missions`, `missions/<slug>`, `intents`, `rules`, `timeline`, `build` |
| Docs | `/docs/*` (Introduction, "Using Telegraph", Miners, Evaluator adapters, Bounties, Protocol reference) |

Header links: "Hackathon", "Protocol" (https://telegraphprotocol.com, unreachable from here), "How it works", "Wallet".
Login is Privy (app id `cmpjqd153013r0cjpv0zfv3yg` in `chunks/1t6dom1zb2oxq.js`) [C]; Anjoman then stores its own JWT in
`localStorage["tg_terminal_jwt"]` and sends it as `Authorization: Bearer` [C, `chunks/1c5dyb_rbr98m.js`].

The final H2 submission is NOT on Anjoman: the Overview page says "The final submission form opens later." and the
rules say "Final entries go through the H2 website" (hackathon.telegraphprotocol.com, unreachable from here). [V]

---

## 1. Faucet

### 1.1 Verdict

**The CropCycle wallet cannot be funded automatically with no human step.** Wallet
`0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd` (from `apps/cropcycle/wallet-address.txt`, which already existed, so no wait was
needed) holds **0 ETH and 0 test USDC** [V: `eth_getBalance` -> `0x0`, `balanceOf` -> `0`, publicnode RPC].

I did **not** call the Anjoman faucet because it is not an unauthenticated endpoint: an unauthenticated `GET` returns
`401 {"message":"Unauthorized","statusCode":401}` [V]. The rule you gave me ("only if plain unauthenticated, no login, no captcha") was not met.

What the Anjoman faucet dispenses: **test USDC on Sepolia only.** No Sepolia ETH, and no MACHINA (MACHINA is bought with
USDC at registration time, see below). [C, `chunks/3ozi4tjbobar4.js`; also page lead text, V]

Page text (V, https://anjoman.ai/dashboard/faucet): "Get test USDC on Sepolia, one claim per account every 24 hours. It pays for
requests, and when you register a miner or a scoring module it buys the MACHINA bond."

### 1.2 Exact HTTP calls the page makes [C, `chunks/3ozi4tjbobar4.js` + `chunks/2_j411g-51y-v.js`]

All calls go to the same origin under `/api` with the Bearer JWT from login.

Status check (page load):
```
GET https://anjoman.ai/api/faucet/usdc?address=<0x...>      (address param omitted for EMAIL accounts)
Authorization: Bearer <tg_terminal_jwt>
```
Response fields the UI reads: `amountUsdc` (falls back to 1 if absent), `nextClaimAt`, `available` (false => "The USDC faucet is empty right now"), `address`.

Claim (button click):
```
POST https://anjoman.ai/api/faucet/usdc
Authorization: Bearer <tg_terminal_jwt>
Content-Type: application/json
body (wallet/SIWE account): {"address":"0x<40 hex>"}
body (email account):       {}        -> sent to the account's own (smart) wallet; nothing to enter
```
Success response fields the UI reads: `address`, `txHash`, `amountUsdc`, `nextClaimAt`. Errors are `{message|error}`.

### 1.3 Gating and limits

| Item | Finding | Status |
|---|---|---|
| Login | Required. Anjoman sign-in (Privy: email, wallet, etc). The faucet page is wrapped in `SignedInOnly`; API answers 401 without JWT. | V |
| Captcha on the faucet call itself | None seen in the call (no captcha token in the body). | C |
| Captcha at login | Privy's login screen is flagged `isCaptchaRequired:true` in the bundled SDK, so the login step is probably captcha-gated. Cannot be automated and I did not try. | C/U |
| Wallet signature | Not for the faucet call. A wallet-type login does involve a SIWE signature at sign-in. | C |
| Amount | UI default 1 USDC per claim; the server may return a different `amountUsdc`. | C/U |
| Rate limit | "one claim per account every 24 hours" (per account, not per address). Server returns `nextClaimAt`. | V (text) |
| Recipient | Can be any EVM address for wallet-type accounts ("Use another address to fund a different wallet, such as the x402 address shown in your wallet panel"). | C |
| Gas | Faucet explicitly "doesn't cover gas. Wallet accounts need a little Sepolia ETH to send transactions; email accounts have gas sponsored." | C |

The Telegraph MCP docs corroborate: "Sign in at anjoman.ai/dashboard/faucet and send it to the address from step 1. One claim per account every 24 hours."
and tell users to get gas ETH from "any public Sepolia faucet ... for example Google's"
(https://anjoman.ai/docs/using/mcp-server). [V]

### 1.4 Other ways to get test USDC (important)

**Test USDC is permissionlessly mintable on-chain.** Docs (https://anjoman.ai/docs/using/consume-intelligence,
`/docs/protocol/addresses-and-params`, `/docs/whats-new-v2`): "Test USDC. Anyone can mint it":
```
cast send 0xcc194e1a843B658526D0D5C431f670028582Ae17 "mint(address,uint256)" <addr> 10000000 \
  --rpc-url https://ethereum-sepolia-rpc.publicnode.com --private-key <key>        # 10000000 = 10 USDC (6 decimals)
```
I verified there is no access control by simulating `mint(0x87ec..., 1000000)` with `eth_call` from the zero-balance wallet:
it returned `0x` (success, no revert) [V]. It still costs gas, so it needs a nonzero Sepolia ETH balance.
Current Sepolia `eth_gasPrice` is `0x40` (64 wei) [V], so a mint costs a few nanoETH; any dust amount of ETH is enough.

Other contract addresses from the docs (https://anjoman.ai/docs/protocol/addresses-and-params) [V as documented, not independently checked]:
Diamond `0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b`; test USDC `0xcc194e1a843B658526D0D5C431f670028582Ae17` (6 decimals, confirmed by `decimals()` call);
MACHINA `0xd68305cA83C7AF42A4F720144E7416fB53F8AaF4`; Uniswap SwapRouter02 `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E` (0.3% MACHINA/USDC pool).

**x402 payment is probably gasless for the buyer [U].** The test USDC exposes `DOMAIN_SEPARATOR()` and
`TRANSFER_WITH_AUTHORIZATION_TYPEHASH()` (returns the standard EIP-3009 hash `0x7c7c6cdb...2267`) [V, `eth_call`], and the x402 `exact` EVM
scheme signs EIP-712 typed data over the token's domain which a facilitator (`https://facilitator.x402.rs` on testnet, per
https://anjoman.ai/docs/using/x402-inference) submits. So a wallet holding only USDC should be able to buy per-request at $0.01 without ETH.
I did not test this end to end. Escrow deposit (`approve` + `depositUSDC`) and miner/adapter registration DO need ETH.

### 1.5 Recommended funding path for CropCycle (needs one human step)

1. Human signs in at https://anjoman.ai/auth (email or wallet) and claims USDC at `/dashboard/faucet`, entering `0x87ec...AbaFd` (wallet-type account), or
   uses an account whose wallet can forward it. For repeat/automated claims, copy `localStorage.tg_terminal_jwt` from the logged-in browser and call
   `POST https://anjoman.ai/api/faucet/usdc` with the body in 1.2 once per 24 h. JWT lifetime is unknown [U].
2. For gas ETH (only needed for escrow deposit / registration / minting): a human gets dust ETH from a faucet in 1.6, or a teammate sends ~0.001 Sepolia ETH
   (more than enough at 64 wei gas price). Then `mint()` more USDC at will.
3. Cheapest zero-ETH try: USDC from the Anjoman faucet, then pay per request by x402 (see 1.4, unverified).

### 1.6 Other public Sepolia faucets

Telegraph's own docs warn: "Most faucets ask you to sign in, solve a captcha or hold a little mainnet ETH." I did not attempt to bypass any gate.
Fetched with WebFetch (summaries of JS-rendered pages, so treat as indicative) plus web search.

| Faucet | URL | Login / captcha / mainnet balance | Amount / limit | Usable fully unattended with no login, captcha or mainnet ETH? |
|---|---|---|---|---|
| Google Cloud Web3 | https://cloud.google.com/application/web3/faucet/ethereum/sepolia | Page body not retrievable (JS shell, only "Sign in" link). Secondary sources conflict: some say Google sign-in, one directory says "no signup but 0.001 mainnet ETH". Telegraph's MCP doc recommends it. **Unverified.** | 0.05 ETH (secondary source), cooldown unknown | Unknown; likely needs a Google login |
| Alchemy | https://www.alchemy.com/faucets/ethereum-sepolia | "No account required" but needs **>= 0.001 ETH on Ethereum mainnet** plus some mainnet activity, and a low existing testnet balance | 0.1 ETH / 24 h per wallet | No (mainnet balance) |
| QuickNode | https://faucet.quicknode.com/ethereum/sepolia | No account for base drip; "complete the verification" (bot check); wallet needs a small mainnet balance; tweet optional (doubles drip) | one claim / 12 h / wallet / network | No (bot check + mainnet balance) |
| pk910 PoW | https://sepolia-faucet.pk910.de/ | No login, no mainnet balance. **But** live config (`GET /api/getFaucetConfig`, V) has `captcha.requiredForStart: true` (provider `custom`, served from faucets.pk910.de), plus a browser/CLI mining session (cryptonight, difficulty 11), and a Gitcoin Passport module is configured. Claim is only after mining enough. | minClaim 0.05 ETH, maxClaim 2.5 ETH, session timeout 24 h | No (captcha at session start; a human can do it in a browser, takes minutes of mining) |
| Chainlink | https://faucets.chain.link/sepolia | Page says "connect a compatible wallet (MetaMask, WalletConnect, Coinbase Wallet)"; no mention of captcha/login/mainnet balance in the fetched shell, but that shell is JS-rendered. **Unverified.** | 0.5 ETH shown (some sources say 0.1 ETH / 24 h) | Unknown; needs an interactive wallet connection, so not scriptable as-is |

Bottom line: no Sepolia ETH faucet found that is scriptable with no login/captcha/mainnet balance. A one-time human action (pk910 captcha, Google login, or a teammate transfer) is needed.

---

## 2. Hackathon (Season II)

Sources (all [V], server-rendered text): https://anjoman.ai/dashboard/hackathon, `/season-2`, `/season-2/rules`, `/season-2/timeline`, `/season-2/tracks`,
`/season-2/how-it-works`, `/season-2/missions`, `/season-2/missions/resources-and-agriculture`. Rubric numbers also confirmed in the client bundle
`chunks/1tk_qjzox2jj7.js` (`C={apps:{criteria:[...]}}`). Local cross-check: `refs/bounties/docs/H2.md`, `MISSIONS.md`, `REWARDS.md` (they do not restate the rubric).

### 2.1 Basics
- Season II: 1 Nov to 1 Dec 2026, network = testnet (Ethereum Sepolia). "Main competition deadline: December 1, 2026, at 23:59 UTC".
- Prize pool "$10,000 in prizes for H2: $7,000 for the main competition and $3,000 reserved for separate challenges announced in December."
- Tracks: (1) Apps & Agents, (2) Miners / Providers, (3) Evaluators. 15 commercial missions give direction to Apps & Agents only.
- Can enter alone or as a team; can enter more than one track; "Several teams can build for the same mission or Intent. Nobody gets exclusive rights to a mission by choosing it first."
- Pre-existing code is allowed (disclose major reused components); "H2-specific activity and transaction evidence must come from the event period."
- Overview page: "Already registered? No need to register again." "Register on the official H2 website" (not reachable here); "Guild roles are separate. Join on Guild"; "Bounty rewards and H2 prizes are separate."

### 2.2 Apps & Agents judging rubric (verbatim from https://anjoman.ai/dashboard/hackathon/season-2/rules, Section 06)

> "Only entries that meet Section 5 are scored. Every track is scored out of 100. To win, an entry needs at least 70/100 and must pass its track's technical minimum."

| Points | Criterion (verbatim) |
|---|---|
| 35 (minimum 24/35) | Technical quality and mainnet readiness |
| 25 | Commercial viability |
| 10 | Genuine independent adoption and retention |
| 5 | Telegraph network integration and usage quality |
| 5 | Reproducibility, demo/tutorial, and verifiable proof |
| 20 | Organic growth, education, and developer activation |
| **100** | total |

> "Minimum: 24/35 for technical quality, plus a working Telegraph purchase."

Notes (verbatim):
> "Commercial viability means there's a clear user or buyer, a genuine problem, a useful result, sensible costs, and a believable path to adoption. The short commercial summary in Section 8 helps judges assess this."
>
> "Adoption includes verified third-party use, retention, integrations, or independently funded customer activity. New apps are welcome; they are scored on the evidence they actually have. Testnet use is not presented as paying production usage."
>
> "Novelty can break a close tie for excellence awards after quality and repeatability are compared."

The 20 "Organic growth" points, split (verbatim criteria):

| Criterion | Pts | What judges look for (verbatim) |
|---|---|---|
| Content and education | 5 | "A clear public explanation or demonstration of the work (2); a useful technical tutorial, walkthrough, or breakdown that explains Telegraph's role (2); honest results, limitations, or lessons learned (1)." |
| Ease of adoption | 5 | "Steps another developer can follow, including prerequisites and an example (2); a working demo, sample, repository, endpoint, or safe equivalent that another developer can actually test or reproduce (2); clear troubleshooting, costs, and next steps (1)." |
| Organic distribution | 5 | "At least three meaningful original updates on separate dates covering progress and results (2); sharing relevant technical work with developers beyond the participant's own immediate team/Discord thread (2); genuine technical discussion, answers, or follow-up to feedback (1)." |
| Community growth and activation | 5 | "A specific invitation with a useful next step to try Telegraph, inspect its docs/GitHub/bounties, or contribute (1); evidence that an independent developer acted on the work, such as reproducing a Telegraph request, testing an integration, or submitting useful technical feedback (2); a further independently verified developer contribution, integration, or substantive repeat use attributable to the work (2)." |

Rules around it: tag `@Telegraphprotoc` on X; disclose hackathon participation/prize incentive in promo posts; stars/follows/reposts alone earn no points;
"No bought or coordinated engagement ... self-dealing presented as external demand".

Other tracks' rubrics (from the bundle, for reference): Miners = 35 independently evaluated quality (min 24), 15 reliability, 10 Intent coverage/enablement, 10 verified H2 mission-app
consumption, 5 cost/latency, 5 integration/docs, 20 growth. Evaluators = 40 measurement validity (min 28), 15 integrity/robustness, 10 reproducibility/protocol compatibility, 10 coverage/improvement, 5 docs, 20 growth.

### 2.3 Minimum requirements (Section 05 "What your entry must do", verbatim)

Every track must show:
1. "Something working. An app, a callable Provider service, or a valid Evaluator contribution."
2. "A real Telegraph integration. Use the supported interfaces and show genuine evidence for any claims about registration, requests, rankings, payment, accounting, or rewards."
3. "Repeatable results. Clear instructions that let reviewers try new inputs and reasonable error cases."
4. "Safe handling. Appropriate permissions, spending limits, error handling, and protection of private data, keys, and confidential evaluation material."
5. "Accurate claims. Say which network you used and what was actually verified. Testnet, production, internal testing, and real customer demand are different things."
6. "Star the bounties repo. Star the Telegraph bounties repository on GitHub (github.com/telegraphprotocol/bounties). This is required for every track and is part of your entry."

Apps & Agents specific: "Your app must make at least one genuinely autonomous machine-to-machine purchase or sale using the supported Telegraph flow, then use the intelligence to perform a meaningful task. A supported testnet implementation can qualify. Judges will also consider how close the app is to real-world use, given the features the network currently supports."

Mission acceptance ("A reviewer must be able to"): Run it (new, realistic input); Check it (useful result); Inspect it (the real Telegraph request and its available transaction/accounting evidence); Break it (a reasonable failure case); Reproduce it (follow your instructions). "An app can complete several missions, but each one needs its own meaningful, testable result."

### 2.4 Deadlines / milestones (all UTC; https://anjoman.ai/dashboard/hackathon/season-2/rules Section 03 and `/timeline`)

| Date | Event |
|---|---|
| Nov 1 | Season II opens |
| **Nov 14** | **First Integration Milestone (Apps & Agents)**: "Show your first working Telegraph intelligence request or purchase, an attempt, or what is blocking you. This is a progress check, not a submission deadline or a disqualification rule." Confirmed. Also: "A final Apps & Agents submission still needs a working purchase through Telegraph." |
| Nov 20 | Community showcase (working progress, uncovered missions) |
| Final week (Nov 24 - Dec 1) | Anjoman hands-on community session (details TBA) |
| **Dec 1, 23:59 UTC** | Season II closes; final deadline for all tracks |
| Dec 2-8 (planned) | Verification and judging |
| From Dec 9 (planned) | Provisional results; 72 h appeal window per participant |
| After Dec 1 | Separate December challenges using the reserved $3,000 (own rules/deadlines; not an extension) |

The Nov 14 page does not say how the milestone is submitted (probably Discord/H2 site); not stated on Anjoman [U].

### 2.5 What the final submission must contain (Section 08, "Submit through the official H2 website by December 1, 2026, at 23:59 UTC")
1. **Project details**: team/contact, track, project name, chosen missions or Intents, a working or reviewer-access link, and the GitHub username that starred the bounties repo.
2. **Short demo**: 2-5 minute video (screen recording is fine) showing real input, result and Telegraph integration.
3. **How to run it**: beginner-friendly steps, prerequisites, configuration, sample request, expected result, actual network, spending limits/costs, known limitations.
4. **Evidence**: real receipts, requests, accounting records, service endpoints, tests (sensitive material may go privately to judges).
5. **Short public summary**: what you built, which mission/Intent, what works, how others can try it.
6. **Showcase permission**: which text/images/recordings may be shared; whether buyer introductions are OK.
Plus links to your original H2 updates, tutorials, usable integration example and any independent-developer evidence (for the 20 growth points).
Apps & Agents also answer five short questions (who is it for; what does it improve; what does it do today with proof of Telegraph use, spending and latency; why adopt, what remains before production; how can someone try it, who maintains it). Suggested demo flow: Problem, Telegraph request, Intelligence and Provider evidence, Observed cost, Completed result, How to try it.
"Evidence for your track (Apps): identify each working app, its missions/Intents, purchased intelligence, and outcome."

### 2.6 Prizes for Apps & Agents (Section 04/07)
Track total $3,000: 8 "verified delivery" awards of $225 ($1,800) + excellence 1st $700 / 2nd $350 / 3rd $150 ($1,200). One team can win one delivery + one excellence award.
Delivery winners are chosen as a set that, in order, "Covers the most distinct completed missions", "Includes the most distinct accepted working apps", "Covers the most missions served by only one qualifying entrant group", then shared mission-critical capability enablement, app quality, technical correctness.
A mission and a distinct app count once each across winners. Payouts depend on country/identity/tax checks (terms "must be available before the competition opens"; not seen by me).
Verification levels used: Mission Verified (testnet reproduction), Production Verified, Commercially Validated, Competitive Supply Verified.

### 2.7 Mission 06 "Resources and Agriculture" (https://anjoman.ai/dashboard/hackathon/season-2/missions/resources-and-agriculture)
(Full text also in bundle `chunks/3zok_rtoeuva8.js`.)
- Sector: "Mines, cattle stations, grain growers."
- Problem: "Weather, logistics and land decisions carry board-level money, yet they are made on instinct and a weather app, and operating data is never shared because sharing means identifying yourself."
- What we want built: "Site-level decisions priced per request: days-to-impact, weeks of carrying capacity left, and yield forecasts published against the official number."
- "This mission has 3 buyers, each with its own three examples, so teams in the same mission do not build the same thing." **Example target buyers: Gold mines, Cattle farmers, Corn growers.** 9 example builds. Tags: Full = full flow works today; Mechanism = intelligence purchase real, action simulated or waits for mainnet.

| Buyer | Example build (tag) | Output | Intents it buys |
|---|---|---|---|
| Gold mines | Days-to-impact (Full) | days-to-impact per site, haulage pre-booked (BoM forecasts, satellite soil moisture, cyclone tracking, road/rail closures, port congestion keyed to mine geolocation) | WEATHER_FORECAST_VERIFY, SATELLITE_IMAGERY_ANALYSIS, LIVE_PORT_CONGESTION, ROUTE_ETA, TRAVEL_DISRUPTION |
| Gold mines | Auditable machine decisions (Mechanism) | hedge trigger with reconstructable audit trail ("audit trail is complete today; the hedge execution is simulated") | WEATHER_FORECAST_VERIFY, SHIPMENT_DELAY_RISK, ROUTE_ETA, STOCK_PRICE |
| Gold mines | Competitors trading intelligence anonymously (Full) | one mine publishes on-site sensor output as a miner; neighbours buy | SENSOR_TELEMETRY_VERIFY, AIR_QUALITY_INDEX, WEATHER_CHECK |
| Cattle farmers | The destocking clock (Full) | "Weeks of carrying capacity left" from satellite pasture biomass, water point telemetry, seasonal rainfall outlook, feed and freight prices | SATELLITE_IMAGERY_ANALYSIS, SENSOR_TELEMETRY_VERIFY, WEATHER_FORECAST_VERIFY, SHIP_RATE_ETA, LIVE_SHELF_PRICE |
| Cattle farmers | Provenance the buyer's machine can verify (Full) | chain-of-custody pack for export cattle that the importer's agent buys | SENSOR_TELEMETRY_VERIFY, DOCUMENT_AUTHENTICITY |
| Cattle farmers | Machine-negotiated agistment (Mechanism) | agistment booked machine to machine; "Money moving between two farms waits for mainnet" | SATELLITE_IMAGERY_ANALYSIS, SENSOR_TELEMETRY_VERIFY, WEATHER_FORECAST_VERIFY |
| Corn growers | Beating the official estimate (Full) | yield forecast ahead of the government report, "Publish the machine's number and the official number side by side after release" (soil moisture, growing degree days, pest/disease pressure, satellite crop health) | SATELLITE_IMAGERY_ANALYSIS, WEATHER_FORECAST_VERIFY, MACRO_ECONOMIC_INDICATOR, SENSOR_TELEMETRY_VERIFY |
| Corn growers | Autonomous input procurement (Mechanism) | input orders timed to weather window; "Order placement is simulated against live prices, so the saving is calculated rather than banked" | WEATHER_FORECAST_VERIFY, SHIP_RATE_ETA, LIVE_SHELF_PRICE |
| Corn growers | Parametric payout without an adjuster (Mechanism) | hail/drought event, grower and insurer agents agree on proved facts, payout settles ("payout is test-denominated until mainnet") | WEATHER_FORECAST_VERIFY, SATELLITE_IMAGERY_ANALYSIS, EVENT_OUTCOME_RESOLUTION |

Page's "Available from Telegraph" intents (with "shared by N missions"): WEATHER_FORECAST_VERIFY (deterministic, target <1s, shared by 5 missions), SATELLITE_IMAGERY_ANALYSIS (judgment, <12s, 3 missions),
SENSOR_TELEMETRY_VERIFY (deterministic, <400ms, 4), ROUTE_ETA (<500ms, 2), SHIP_RATE_ETA (hybrid, <1s, 3), LIVE_SHELF_PRICE (deterministic, <2s, 4). Local `refs/bounties/docs/MISSIONS.md` mission 06 "core starting Intents"
are WEATHER_FORECAST_VERIFY, SATELLITE_IMAGERY_ANALYSIS, SENSOR_TELEMETRY_VERIFY, LIVE_PORT_CONGESTION, VESSEL_TELEMETRY_VERIFY, ROUTE_ETA, SHIP_RATE_ETA, GRID_POWER_PRICE ("a coordination baseline, not a hard whitelist").
`refs/bounties/docs/H2.md` even uses the agriculture example: "an Agriculture app may compute a `destocking clock` ... The `destocking clock` is application logic; the reusable intelligence inputs are the Intents."

Live node check (GET `http://13.237.89.59:7148/engine/v1/intents`, 2026-11-12) [V]: 136 canonical intents, all with miners. Mission-06-relevant live names and miner counts:
`WEATHER_FORECAST_GENERAL` 26, `WEATHER_FORECAST_VERIFY_GENERAL` 23, `WEATHER_CHECK_TEMPERATURE` 31, `SATELLITE_IMAGERY_ANALYSIS_GENERAL` 15, `SENSOR_TELEMETRY_VERIFY_GENERAL` 21,
`AIR_QUALITY_INDEX_GENERAL` 21, `LIVE_PORT_CONGESTION_GENERAL` 14, `ROUTE_ETA_GENERAL` 18, `SHIP_RATE_ETA_GENERAL` 16, `SHIPMENT_DELAY_RISK_GENERAL` 13, `TRAVEL_DISRUPTION_GENERAL` 16,
`LIVE_SHELF_PRICE_GENERAL` 25, `MACRO_ECONOMIC_INDICATOR_GENERAL` 30, `STOCK_PRICE_US_EQUITY` 26, `GRID_POWER_PRICE_GENERAL` 27. So the mission page's bare names exist live only with a `_GENERAL` suffix (matches the memory note). Also live: `DOCUMENT_AUTHENTICITY_GENERAL` 19, `EVENT_OUTCOME_RESOLUTION_GENERAL` 36, `VESSEL_TELEMETRY_VERIFY_GENERAL` 17. There is no agriculture-specific intent (no soil, NDVI, crop, pest, growing-degree-day, hail, flood or fire intents in the 136); crop/pasture signals must come through `SATELLITE_IMAGERY_ANALYSIS_GENERAL` and `WEATHER_*`, so the corn example's "soil moisture, growing degree days, pest pressure" inputs have no dedicated intent today. Miner counts are not quality: a non-zero count does not mean the intent is ranked or accurate.

### 2.8 Competitive landscape (public `GET https://anjoman.ai/api/apps?limit=50`) [V]
28 apps are listed (listing is reviewed, optional). Tags: 4 "Weather" apps, all parametric-insurance or planning: StormPolicy ("Storm insurance that pays out on its own, when two independent sources agree"),
Nimbi ("Weather cover that only pays when oracles agree"), Amanat ("Parametric weather cover for shipping lanes"), OathCast Planning Desk ("Weather-aware planning for real decisions"). No agriculture-specific app is listed. Parametric payout (corn example 9) is therefore already covered by weather-insurance apps.

---

## 3. Build / Demand sections (how a builder registers an app, declares intents, logs demand)

**Build** (https://anjoman.ai/dashboard/build) [V]: "Use Telegraph's intelligence from your own software ... Start with one task, check it works, then do more." Tabs: Application / Agent / Human / Robot. Content:
- `POST /engine/v1/ask` ("Send a natural-language `query`, or name the intent and give its `params` to skip interpretation. ... You get a `402` quote for the exact body you send; pay it and resend the same body."). Example body `{"intent":"ACADEMIC_SEARCH_GENERAL","params":{"query":"..."}}`.
- `GET /engine/v1/intents/:intent` (params, response fields, on-chain slot layout); `POST /engine/v1/ask/:subnet_id` (skip routing, one miner; list IDs with `GET /engine/v1/miners`).
- WebSocket (page shows a malformed `wss://http://13.237.89.59:7148/ws`); links to x402 inference and WebSocket-signals docs. The page hard-codes the H2 node `13.237.89.59:7148`, whereas the docs use `https://devnode.telegraphprotocol.com` (unreachable from here).
- Six example apps with code + live links: TruthWire, TrustFilter, ScholarGuard, ReviewReward, SuperSignal, AdGuard.
- "Your connections: Managing connections here (keys, requests, cost, errors and limits per app) is not built yet."

**There is no "declare the intents your app needs" step anywhere on Anjoman.** Intents are named per request, and discovery is free (`GET /engine/v1/intents`, `/engine/v1/intents/{intent}/miners`, `GET /api/miners?intent=`; docs: https://anjoman.ai/docs/using/inference-paths).
Docs path summary: HTTP `ask` (auto-routed) / `ask/{id}` (one miner) with x402 or escrow; MCP server (`npx -y @telegraphprotocol/telegraph-protocol-mcp`, `setup` makes a wallet in `~/.telegraph/wallet.json`, `fund 1` moves USDC to escrow);
WebSocket (needs >= 1.00 USDC in escrow); ERC-8183 on-chain jobs. A request costs $0.01 flat. Every paid call returns a `signal_hash` (verify via `GET /engine/v1/signal/{hash}`); this is the receipt evidence the rubric asks for.
Requests are public (the question appears in the Daemon feed with `source: user`). Docs: https://anjoman.ai/docs/using/consume-intelligence, `/x402-inference`, `/escrow-inference`, `/engine-ask`, `/mcp-server`.

**Registering an app** (the only registry): `/dashboard/apps` ("Real apps routing requests through Telegraph Miners ... Submit your app") -> `/dashboard/apps/submit` ("We review each submission before it appears on the Apps page."). [V for text, C for API]
```
POST https://anjoman.ai/api/apps      (Authorization: Bearer <tg_terminal_jwt>, JSON)
{ "name" (<=80), "subtitle" (<=200), "description" (<=6000),
  "tag": one of ["AI detection","Security","Education","Commerce","Markets","On-chain","Weather","Agents"],
  "githubHref" (<=500, http/https), "liveHref" (<=500, http/https) }
```
Also `PATCH /api/apps/{id}`, `GET /api/apps/mine`. Requires login; moderated. This is optional marketing/listing, not the hackathon entry; the H2 entry goes through the H2 website.
Integrations page (`/dashboard/integrations`) lists MCP setups for Claude Desktop, Cursor, Claude Code (`claude mcp add telegraph -- npx -y telegraph-protocol-mcp`), Continue, Goose, OpenClaw, LangChain, ElizaOS.

**Demand** (https://anjoman.ai/dashboard/demand) [V]: read-only public dashboard, "Where requests are going: the intents and categories the network is asked for, and what miners are estimated to earn from them. Everything here is public."
Backed by public `GET /api/demand?days=N` (rows of `{miner, intent, requests, usd}`; 7-day sample had 9,012 signals scanned). Demand is derived automatically from paid requests; builders do not "log" it. There is no demand-submission form on Anjoman.
Blocked-demand route is GitHub: `refs/bounties/docs/DEMAND_INTAKE.md` and `H2.md` ("App declares / discovers required Intents -> Live use exposes weak supply ... -> Gap becomes / raises a bounty -> ... App retests"). Workflow: pick an open issue (`status:open`, `source:h2`, `mission:*` labels), comment `/claim`, keep a `/progress` update every 72 h, `/submit <link>` with evidence (https://anjoman.ai/docs/bounties/overview).
Anjoman Overview page (V): Step 01 pick an Intent from open bounties, 02 comment `/claim`, 03 submit evaluation material on the Evaluators page; "Tell us which Intent or mission you are picking and we will help you get started. If anything is blocking you, tag us on the issue."

---

## 4. Evaluators section (beyond "upload question pairs / truth sources")

`/dashboard/eval` is sign-in gated; text visible without login (V): "Evaluators do two things. Publish a scoring adapter for a family of intents: it replaces the live scorer only when it beats the incumbent on a hidden sample by the replacement margin. Or contribute the evaluation material those adapters are tested on. Both earn evaluator rewards."

Additional details from the docs (https://anjoman.ai/docs/scoring/contribute-evaluation-data, `/build-a-scoring-module`, `/train-a-scoring-adapter`, `/upgrade-shared-foundation`, `/docs/whats-new-v2`) and bundle endpoints:
- Three things an evaluator can ship: a **scoring adapter** (model/module; needs a MACHINA adapter bond, about 5 USD worth, "about 5.3 MACHINA" at doc time, returned on exit), **question rows** (`label_kind` = `preference_pair` | `ground_truth` | `graded_exemplar`, with `provenance`), and **truth sources** (a miner-style YAML describing a keyless public API, `label_kind: truth_source`).
- Uploading needs **no fee or bond and no Anjoman login**: it is an EIP-191 signed upload, `POST /api/evalpool/submissions?intent_id=<I>&submitter=<addr>` with headers `X-Evalpool-Signature` and `X-Evalpool-Nonce`, body NDJSON; signed message is `Telegraph eval-pool submission v1\nintent_id: ...\nbody_sha256: ...\nnonce: ...\nchain_id: 11155111`. Use `--data-binary`.
- Pool rules: each row lands in a hidden half ("Testing", used to decide adapter replacement, visible to no one outside validators) or a "Ranking" half (what miners are asked). Questions for an intent are only used once the pool has **>= 5 distinct contributors**; one truth source is enough. Samples draw evenly across contributors. Limits: 5,000 rows or 32 MiB per contributor per intent per UTC day; once a pool has 200 rows one contributor can hold at most half; prompts 16-16,000 chars; near-duplicates (>= 85% similar) rejected; rows are never shown back; row states quarantine -> admitted -> eligible (frozen snapshot).
- Rewards: protocol emissions V2 = 25% Validators, 50% Evaluators, 25% Treasury; within an intent's Evaluator share, 30% to the adapter and 70% to the evaluation material it used (docs/whats-new-v2). The Anjoman Overview page warns "On mainnet, eligible material used to evaluate miners can earn rewards over time ... subject to protocol rules"; a GitHub bounty approval does not itself make material admitted or an evaluator canonical (docs/bounties/evaluation-material).
- Other bundle endpoints the Evaluators page uses (login needed): `GET /api/evalpool/status?intent_id=`, `GET /api/evalpool/submissions/mine`, `/registrations/evalpool/submitter`, `/registrations/evalpool/sign`, `/registrations/wasm` (register scoring module), `/registrations/validate`, `/registrations/hash-remote`, `/registrations/bond/withdraw`, `/registrations/entitlements/claim`.
- Evaluator track scoring is in section 2.2. Several H2 GitHub bounties are the "open bounties" the Overview page recommends as the easiest start.
This does not affect CropCycle (Apps & Agents) directly, except that weak-ranked intents (e.g. `SATELLITE_IMAGERY_ANALYSIS_GENERAL`) are where an agriculture app is likeliest to hit a supply blocker that can be raised as a bounty.

---

## 5. Surprises / things to act on

1. **Faucet = USDC only and login-gated.** Not usable unattended. But test USDC is mint-for-anyone on-chain (verified by simulation), and gas price is ~64 wei, so a dust of Sepolia ETH unlocks everything. x402 buying may need no ETH at all (unverified).
2. **20 of 100 points are for public education/distribution/developer activation** (3+ public updates on separate dates, tutorial, independent developer reproducing a request). That is a build-in-public requirement, not just code. Start posting now.
3. **Star github.com/telegraphprotocol/bounties** is a hard entry requirement; the submission asks for the GitHub username that did it.
4. **Nov 14 is a progress check only** ("not a submission deadline or a disqualification rule") but a final entry still needs a real paid purchase through Telegraph; show a first paid `signal_hash` by then.
5. Delivery awards (8 x $225) reward **mission coverage and distinct apps**, then missions "served by only one qualifying entrant group". Mission 06 has no agriculture app in the public apps list yet, but 4 weather-tagged apps exist, mostly parametric insurance.
6. Mission example builds are tagged Full vs Mechanism; Mechanism ones accept simulated action as long as the Telegraph purchase and receipts are real. Judges explicitly like honest labelling ("do not overclaim").
7. Live intent names carry a `_GENERAL` suffix; Anjoman's mission page and local `MISSIONS.md` use bare names. Always read `GET /engine/v1/intents/{intent}` on the live node first.
8. Docs say `https://devnode.telegraphprotocol.com` and 1 h epochs; the Build page hard-codes `http://13.237.89.59:7148` (that is the one reachable from here). The Build page also shows a malformed WebSocket URL (`wss://http://...`).
9. Python `urllib` default User-Agent gets 403 from the publicnode Sepolia RPC; `curl` works. Anjoman itself serves curl with a browser UA fine.
10. Prize payouts depend on country/identity/tax terms "that must be available before the competition opens"; I could not find them on Anjoman, and the H2 site is unreachable here, so check the official H2 site for eligibility before investing heavily.

## 6. What I could not verify
- Whether the Anjoman faucet's server amount is 1 USDC, and the JWT lifetime. Whether Anjoman's own Privy login actually shows a captcha.
- Current requirements of the Google Cloud and Chainlink faucets (JS-rendered; secondary sources conflict).
- That x402 `exact` payments are gasless for the CropCycle wallet (EIP-3009 support confirmed on-chain; end-to-end not tested).
- Where the Nov 14 milestone evidence is submitted; the H2 registration/submission site (hackathon.telegraphprotocol.com), payout terms, Discord/Guild details.
- Season 1 pages (`/dashboard/hackathon/season-1`) were fetched but not analysed.

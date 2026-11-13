# Telegraph Hackathon Season II: Opportunity Research and Build Plan

My recommendation is a **Mining & Power curtailment and site-economics agent** as your main Apps & Agents entry, with a **Resources & Agriculture parametric-weather claims agent** as a second, separate app. The flagship Exchange listings-desk idea is already taken by at least four public repos, and the published rules send delivery awards to whichever set of entries covers the most distinct missions.

## TL;DR
- **Skip the crowded missions.** I found public Season II repos building token-listing risk, counterparty vetting and sanctions "guard" agents (Exchange, Web3/DeFi, Legal), plus code-review leaderboards (Model Economy). I found none for Mining & Power, Resources & Agriculture, Commodities, Conflict Intelligence, Autonomous Systems or Asset Management. Eight $225 delivery awards go to "the set that covers the most distinct completed missions", and a mission served by only one team is a tie-breaker.
- **Top pick: "CurtailDesk".** A Mining & Power agent that buys GRID_POWER_PRICE, MINING_HASHPRICE_VERIFY and WEATHER_FORECAST_VERIFY through Telegraph and returns a signed hourly "mine / curtail" decision with a cost line. The buyer pain is real: Riot earned $31.7M from curtailment credits plus demand response in a single month (August 2023).
- **Treat the network as beta and plan around it.** H2 runs on Ethereum Sepolia, not the Base Sepolia the docs' examples use. A contributor's live test of the docs found routing to dead miners, ID mismatches and a 404 validator. Get your first paid request working before the Nov 14 milestone and record every receipt.

---

## 1. What the rules actually reward (corrected from your prior notes)

The live rules page has changed since your earlier research. **The Apps & Agents rubric now has six criteria, not five:**

| Criterion | Points | Notes |
|---|---|---|
| Technical quality & mainnet readiness | 35 | Minimum 24/35 |
| Commercial viability | 25 | Was 30 in your notes |
| Genuine independent adoption & retention | 10 | Was 15 |
| Telegraph integration & usage quality | 5 | Was 10 |
| Reproducibility, demo/tutorial, verifiable proof | 5 | Was 10 |
| **Organic growth, education & developer activation** | **20** | **New.** Split into four 5-point parts: content, ease of adoption, organic distribution, community activation |

Source: https://hackathon.telegraphprotocol.com/rules

What follows from the rules:
- **Minimum to win:** 70/100 total, at least 24/35 on technical quality, and at least one "genuinely autonomous machine-to-machine purchase or sale using the supported Telegraph flow". A supported testnet implementation counts.\[1\]
- **The new 20 growth points are the easiest points to pick up.** You need at least three original public updates on separate dates, a tutorial that explains Telegraph's role, and a repo another developer can run. The points that count most go to evidence that an independent developer reproduced your Telegraph request or filed useful feedback. Tag @Telegraphprotoc and disclose the prize incentive.\[1\]
- **How delivery awards are picked (8 × $225), in order:** most distinct completed missions, then most distinct apps, then most missions served by only one entrant group, then shared mission-critical capabilities, then quality.\[1\]
- **One app tagged with several missions still counts as one app.** Each mission needs its own meaningful, testable result.\[1\] Two separate apps on two uncovered missions beat one app labelled with five missions.
- **Mission acceptance test:** a reviewer must be able to *Run it* with a new input, *Check* the result, *Inspect* the Telegraph request and its transaction evidence, *Break it* with a reasonable failure case, and *Reproduce* it.\[1\]
- **Submission package:**
  - project details
  - a 2–5 minute video following the flow: problem → Telegraph request → intelligence and Provider evidence → observed cost → result → how to try it\[1\]
  - run instructions, including network, spending limits and known limitations
  - evidence (receipts, requests, rankings)
  - a public summary that also answers five commercial questions
  - showcase permissions
- **Prize pool:** $7,000 for the main competition and $3,000 reserved for separate December challenges (4 × $500 for new missions and technical work, 2 × $500 for adoption). The December challenges are not extra time for Season II.\[1\]\[2\]

## 2. Discovery: the network, Intents and integration path

**What Telegraph says it is.** Each request resolves to an Intent, is served by the top-ranked provider, and is checked by validators. Evaluators run as deterministic WASM, with one canonical Evaluator per Intent that can be replaced. USDC settles per request, with a 2% protocol fee and 98% going to providers in Machina. Telegraph says a provider whose score drops 20% loses routing immediately (https://telegraphprotocol.com/). \[3\] The hackathon site claims 1,500 miners, 45 live use cases, 2,000 Season I developers and 130,000+ testnet transactions.\[4\] These are self-reported.

**Intent catalogue.** The bounties repo lists **103 Intents**, plus a mission map and a CLI: `./tb map` and `./tb mission <slug>` (https://github.com/telegraphprotocol/bounties). \[5\] Run `./tb map` on day one. It is the most reliable way to get the mission → Intent mapping, because the /intents page loads dynamically.

**H2 network settings.** These come from the bounty issues (e.g. https://github.com/telegraphprotocol/bounties/issues/45):
- Chain: Ethereum Sepolia (chain 11155111)
- Contract: `0x3624EB012B5E998BB57B6bE6C9Cfc9c4bc5eb99b`
- Node: `13.237.89.59:7148`\[6\]
- Live Intent list: `GET /engine/v1/intents`
- Active miners: `GET /api/miners?status=active&intent=<INTENT>`\[7\]
- **Warning from the issues:** "The docs' examples use the older Base Sepolia network" and "Don't use the register button on integrate.telegraphprotocol.com for H2."
- Costs: proposing an Intent or registering a miner needs a bond of about $1 in MACHINA.\[6\]\[7\]

**Buying intelligence (the M2M purchase).**
- The official MCP server lets any MCP client ask a question that the best-ranked miner answers, browse Intents, miners and rankings, and pay per ask in USDC from escrow or by x402. Asks cost about $0.01 (https://github.com/telegraphprotocol/telegraph-mcp). \[8\]
- The x402 flow: request → HTTP 402 → sign EIP-3009 → retry with a payment header.\[8\]
- Use a burner wallet. The MCP README's example endpoints (ports 8080/8081) are reported dead, so point at the live node.\[9\]

**Known platform defects.** A collaborator tested every docs page against the live beta 2 node (https://github.com/telegraphprotocol/telegraph-docs/pull/49) and found:
- `POST /engine/v1/ask/<slug>` quotes a price, then returns `404 miner not found` (it works by YAML id)
- "Intents without a truth source… have no ranking, so routing can pick dead miners"
- one miner has three different ids across receipt, reply and signal lookup
- the public validator returns 404
- Cloudflare blocks Python's built-in urllib on devnode
- FX_NOW_EUR answers are inverted\[9\]

**What this means for you:** build defensive client code (retries, miner-liveness checks, ID reconciliation) and say so in your docs. That is mainnet-readiness evidence in its own right.

**Mandatory Intents and their missions.** These come from bounty issue labels. Each Intent needs evaluation material and an evaluator adapter.

| Intent | Missions served |
|---|---|
| SANCTIONS_SCREENING_MATCH (#78) | Exchange, Stablecoin, Institutional Markets, Legal, Conflict Intelligence, Commodities.\[10\] Screens against OFAC, EU and UN lists; "5 app ideas" need it\[10\] |
| WEATHER_FORECAST_VERIFY (#76) | Conflict Intelligence, Resources & Agriculture, Commodities, Autonomous Systems, Mining & Power, Consumer Platform\[11\] ("8 app ideas")\[11\] |
| SATELLITE_IMAGERY_ANALYSIS (#75) | Autonomous Systems, Conflict Intelligence, Resources & Agriculture\[12\] |
| GRID_POWER_PRICE (#92) | Resources & Agriculture, Autonomous Systems, Mining & Power\[13\] |
| MINING_HASHPRICE_VERIFY (#103), DATACENTER_TELEMETRY_VERIFY (#102), VALIDATOR_PERFORMANCE_VERIFY (#108) | Mining & Power (the last two also Autonomous Systems / Asset Management)\[14\]\[15\]\[16\] |
| TRANSACTION_RISK (#117) | Stablecoin, Mining & Power\[17\] |
| VESSEL_TELEMETRY_VERIFY (#84), LIVE_PORT_CONGESTION (#93) | Commodities, Conflict Intelligence, Resources & Agriculture (+ Stablecoin)\[18\]\[19\] |
| MACRO_ECONOMIC_INDICATOR (#94) | Institutional Markets, Conflict Intelligence, Commodities, Mining & Power, Asset Management\[20\] |
| DOCUMENT_AUTHENTICITY (#80) | Stablecoin, Institutional Markets, Legal, Commodities, Autonomous Systems, Resources & Agriculture\[21\] |
| REGULATORY_FILING_MONITOR (#104), CORPORATE_REGISTRY_LOOKUP (#79) | Legal, Asset Management (+ Institutional Markets, Commodities)\[22\]\[23\] |
| WASH_TRADING_DETECTION (#83), SECURITY_REVIEW (#96), SMART_CONTRACT_AUDIT (#128) | Exchange, Web3/DeFi, Asset Management, Model Economy\[24\]\[25\]\[26\]\[27\] |
| EVENT_OUTCOME_RESOLUTION (#95) | Web3/DeFi\[28\] |
| COMMERCE_PURCHASE_VERIFY (#112), PAYMENT_METHOD_VERIFY (#116), PRODUCT_AUTHENTICITY (#90) | Consumer Automation / Consumer Platform\[29\] |
| CRYPTO_PRICE (#143), GAS_PRICE (#179) | Asset Management, Stablecoin\[30\]\[31\] |
| QUESTION_ANSWERING (#109), CODE_REVIEW (#111) | Personal Agent, Model Economy, Legal, Institutional Markets, Consumer Platform\[32\]\[33\] |

**Capabilities with no Intent yet.** The early "New capability needed" issues were withdrawn: "Closing this one. We posted it too early. The bounties are being rewritten around the mandatory Intents" (#45).\[6\] Even so, they show what the hidden mission example builds rely on:
- **Mining & Power:** forward power curves, demand-response event forecasts, energy site diligence, hardware performance, difficulty projection, counterparty credit exposure\[34\]\[35\]\[36\]\[37\]\[38\]\[39\]
- **Commodities / Agriculture / Conflict:** commodity spot prices ("5 app ideas"), bulk freight, industrial outages, seasonal climate outlook, growing degree days, government policy announcements, military movement corroboration\[7\]\[40\]\[41\]\[42\]\[43\]\[44\]\[45\]
- **Legal:** adverse media, litigation history, clause enforceability\[46\]\[47\]\[48\]
- **Asset Management:** industry datapoints, patent filings, private valuation signals\[6\]\[49\]\[50\]

**The takeaway:** design your MVP around mandatory Intents that already exist. Do not depend on proposed new ones.

**Coverage gap in this research.** I could not fetch the individual `/missions/<slug>` pages, so the verbatim example builds and named target buyers for 14 of the 15 missions are missing here. The only verbatim mission text I have is Exchange: "Check a token listing, counterparty, or market-integrity question."\[1\] Open each mission page yourself before you commit.

## 3. Market and competitive analysis

**Season I winners**
- **Miners:** TXlens (1st, 97.9), Chainsight Oracle, Oathcast Weather (WEATHER_FORECAST, 85.4).\[51\]\[52\]
- **Apps:**
  - Scam Shield (1st): Gmail extension plus SMS app.
  - Truvian Shield (2nd): a pre-signing check that "purchases four separate pieces of intelligence from live Telegraph Miners" and returns SAFE / CAUTION / BLOCK. Its author also ran a two-time-champion ONCHAIN_TX_LOOKUP scoring module (https://github.com/mrnetwork0001/Truvian). \[52\]\[53\]
  - ProofPact (3rd).\[52\]
- **Lesson:** winners shipped real user-facing surfaces and stacked tracks (miner + scorer + app).

**Season II entries already public (crowding signal)**

| Repo | Mission(s) |
|---|---|
| amnariaz007/Token-listing-risk-detecting-extension (six checks via x402, signed memo) | Exchange |
| peterkehinde673/sentinelx-telegraph-agent (listing risk reports) | Exchange |
| Nenzy10/telegraph-escrowscout-receiptcheck (counterparty vetting plus a RECEIPT_INTEGRITY_VERIFY miner) | Exchange\[54\] |
| georgeonweb3/tgp-guard (price sanity, sanctions, link safety, audit)\[55\] | Exchange / DeFi / Stablecoin (my inference) |
| jayhemnani9910/telegraph-receipts-desk (diligence packs, flight refund claims)\[56\] | Legal, likely Consumer Automation\[56\] |
| AndradeClaudio/mutante (pays code-review miners, ranks cost per bug caught) | Model Economy |
| GodSmasher/oracle-arena (4 agents compete on predictions) | Model Economy + Consumer Platform\[57\] |

**Crowding assessment.** This is a small, low-confidence sample.

| Level | Missions |
|---|---|
| **Crowded** | Exchange, Web3/DeFi, Model Economy |
| **Moderate** | Legal, Stablecoin, Consumer Automation, Consumer Platform, Personal Agent |
| **Underserved (no public repo found)** | Mining & Power, Resources & Agriculture, Commodities, Conflict Intelligence, Autonomous Systems, Asset Management, Institutional Markets |

The Nov 20 showcase will publish "uncovered missions".\[1\] Re-check then.

**External demand evidence**
- **Mining & Power.**
  - Riot's August 2023: $24.2M in curtailment credits plus $7.4M in ERCOT demand response, against 333 BTC mined worth about $8.9M (CryptoSlate).\[58\]
  - Texas mining load was about 4,288 MW in November 2025 (Spark).\[59\]
  - ERCOT's NPRR-1337 (filed May 26, 2026) would tighten ERS for price-responsive loads; about 52% of the ERS portfolio is bitcoin mining (OBM).\[60\]
  - So operators need auditable, explainable curtailment logic, and the rules are changing.
  - Core Scientific is winding down self-mining by Q4 2026 for AI hosting.\[61\] The buyer set includes hosting and AI data centres, not just miners.
- **Resources & Agriculture.**
  - Traditional crop-insurance claims take a long time (the Philippines averaged 67.5 days to process; ResearchGate study).\[62\] Parametric products pay on objective triggers, but only if the data is trustworthy.\[63\]\[64\]
  - Industry estimates put the parametric market at about $21–24B in 2026, growing roughly 13% a year (InsureTech Trends; secondary sources).\[65\]
- **Agent payments overall.**
  - x402 is real infrastructure, but much of its volume is not real commerce. One tracker cites about 167M cumulative transactions against roughly $28K a day of real commerce, with about 50% gamified (presenc.ai).\[66\]
  - Chainalysis says much of the late-2025 surge was meme-coin activity.\[67\]
  - Be honest in your commercial summary that testnet usage is not paying demand.

## 4. Opportunity scoring matrix

Scores are 1–5 (5 = best) against the rubric, with competition scored so that 5 means least crowded.

| # | Idea (mission) | Feasibility (3 wks, testnet) | Commercial | Adoption reachable | Telegraph depth | Proof | Competition | **Total /30** |
|---|---|---|---|---|---|---|---|---|
| A | CurtailDesk (Mining & Power) | 4 | 5 | 3 | 5 | 5 | 5 | **27** |
| B | ClaimTrigger parametric weather (Resources & Ag) | 4 | 4 | 3 | 4 | 5 | 5 | **25** |
| C | CargoScreen vessel/port/sanctions memo (Commodities) | 3 | 5 | 2 | 5 | 4 | 5 | **24** |
| D | NAV Sentinel fund diligence (Asset Management) | 4 | 4 | 3 | 4 | 4 | 4 | **23** |
| E | Grid-aware robot/fleet scheduler (Autonomous Systems) | 3 | 3 | 2 | 4 | 4 | 5 | **21** |
| F | Disruption Brief (Conflict Intelligence) | 3 | 4 | 2 | 4 | 3 | 5 | **21** |
| G | KYB Counterparty Pack (Institutional Markets) | 4 | 4 | 2 | 4 | 4 | 4 | **22** |
| H | Contract Red-Flag Reviewer (Legal) | 4 | 4 | 3 | 3 | 3 | 3 | **20** |
| I | Stablecoin Payee Pre-Check (Stablecoin) | 5 | 4 | 3 | 4 | 4 | 2 | **22** |
| J | Purchase-Verify Shopping Agent (Consumer Automation) | 4 | 3 | 4 | 3 | 4 | 3 | **21** |
| K | Personal "Ask-with-Receipts" Agent (Personal Agent) | 5 | 3 | 4 | 3 | 4 | 3 | **22** |
| L | Listing desk (Exchange) | 5 | 5 | 3 | 5 | 5 | 1 | 24, but crowded |

## 5. Use cases

**A. CurtailDesk (Mining & Power): top pick**
- **Problem:** miners and flexible-load sites decide hourly whether to run or curtail, and how to stack demand response, on fragmented data. ERCOT rule changes are penalising purely price-driven behaviour.
- **Buyer:** small and mid-size bitcoin miners, hosting providers, energy desks, AI data centres with flexible load.
- **Intents bought:** GRID_POWER_PRICE, MINING_HASHPRICE_VERIFY, WEATHER_FORECAST_VERIFY (temperature-driven demand), plus MACRO_ECONOMIC_INDICATOR or DATACENTER_TELEMETRY_VERIFY as optional extras.
- **M2M flow:** a scheduler fires each hour. The agent pays for three Intents in parallel via x402 or escrow under a per-run budget cap. It computes the breakeven ($/MWh vs hashprice × efficiency) and emits a signed MINE / CURTAIL / PARTIAL decision. The decision includes receipts (miner, rank, confidence) and a cost line, and can optionally hit a webhook or ASIC-pool API.
- **Differentiation:** every input is ranked and receipted, so the decision log is auditable for ERS performance disputes. The app never hardcodes a vendor.
- **Adoption:** open-source CLI plus a Telegram/Discord bot for hobby and small miners; post in mining communities.
- **Monetisation:** a per-site SaaS tier plus a markup per decision.

**B. ClaimTrigger (Resources & Agriculture)**
- **What it does:** an agent for MGAs, co-ops and microinsurers. Given a policy (GPS, crop window, rainfall or temperature trigger), it buys WEATHER_FORECAST_VERIFY and SATELLITE_IMAGERY_ANALYSIS, decides whether the trigger was breached, and writes a payout recommendation with receipts.
- **Failure case:** conflicting sources lead to "manual review".
- **Monetisation:** fee per policy-check.

**C. CargoScreen (Commodities)**
- **What it does:** a trade-desk memo built from VESSEL_TELEMETRY_VERIFY, LIVE_PORT_CONGESTION, SANCTIONS_SCREENING_MATCH (vessel, owner, counterparty) and DOCUMENT_AUTHENTICITY (bill of lading).
- **Buyers:** physical traders, trade-finance banks.
- **Trade-off:** high commercial value, but the miner supply may be thin.

**D. NAV Sentinel (Asset Management)**
- **What it does:** a daily fund-holdings check using CRYPTO_PRICE, REGULATORY_FILING_MONITOR, CORPORATE_REGISTRY_LOOKUP and VALIDATOR_PERFORMANCE_VERIFY for staked positions.
- **Buyers:** crypto fund administrators, family offices.

**E. Grid-aware Fleet Scheduler (Autonomous Systems)**
- **What it does:** schedules EV, robot or drone charging and missions with GRID_POWER_PRICE, WEATHER_FORECAST_VERIFY and SATELLITE_IMAGERY_ANALYSIS.
- **Advantage:** shares about 70% of its code with A, so it can be a second distinct app for little extra effort.

**F. Disruption Brief (Conflict Intelligence)**
- **What it does:** a route or country risk brief for logistics and insurers from SATELLITE_IMAGERY_ANALYSIS, LIVE_PORT_CONGESTION, SANCTIONS_SCREENING_MATCH and MACRO_ECONOMIC_INDICATOR.
- **Caution:** keep the scope to commercial supply-chain risk.

**G. KYB Counterparty Pack (Institutional Markets)**
- **What it does:** CORPORATE_REGISTRY_LOOKUP, SANCTIONS_SCREENING_MATCH and DOCUMENT_AUTHENTICITY produce a signed onboarding pack.

**H. Contract Red-Flag Reviewer (Legal)**
- **What it does:** QUESTION_ANSWERING plus REGULATORY_FILING_MONITOR and SANCTIONS_SCREENING_MATCH on the counterparties.

**I. Stablecoin Payee Pre-Check (Stablecoin)**
- **What it does:** TRANSACTION_RISK, SANCTIONS_SCREENING_MATCH and GAS_PRICE run before a USDC payout.
- **Caution:** overlaps Truvian Shield and tgp-guard.

**J. Purchase-Verify Agent (Consumer Automation)**
- **What it does:** PRODUCT_AUTHENTICITY, COMMERCE_PURCHASE_VERIFY and PAYMENT_METHOD_VERIFY run before an agent checks out.

**K. Ask-with-Receipts (Personal Agent)**
- **What it does:** an MCP skill that answers everyday questions through QUESTION_ANSWERING and WEATHER_FORECAST_VERIFY and shows the receipt and cost for each.
- **Advantage:** strongest on growth points, because other developers can install it.

**Miner-track idea: hashprice / grid-price provider.** Serve MINING_HASHPRICE_VERIFY and GRID_POWER_PRICE by wrapping public ERCOT/ISO price feeds and pool hashprice data in YAML. This supports A and E, and an entry that proves "a new mission-critical capability" can win a delivery award even while the apps using it are still being built.\[1\]

**Evaluator-track idea: GRID_POWER_PRICE / MINING_HASHPRICE_VERIFY evaluation material and WASM adapter.**
- **Material:** pairs of better and worse answers built from settled ISO prices, so the scoring is deterministic and checked against truth.\[68\]
- **Why it matters:** PR #49 shows that Intents without a truth source go unranked and get routed to dead miners.\[9\] Fixing that for your own Intents directly improves your app's reliability.
- **Precedent:** the SANCTIONS bounty attracted 204- and 64-pair submissions within days, so contributor competition there is already real (#78).\[10\]

## 6. Requirements and MVP scope (top 3)

**A. CurtailDesk**
- **User stories:**
  - As a site operator, I set my efficiency (J/TH), power contract and node, and get an hourly decision with reasons.
  - As an auditor, I open any decision and see each Telegraph receipt and its cost.
  - As a developer, I run one command against a new ERCOT node and reproduce a decision.
- **MVP:**
  - scheduler
  - parallel paid asks for three Intents
  - breakeven engine
  - signed JSON plus a Markdown memo
  - SQLite log
  - budget cap and kill switch
  - failure handling: no live miner leads to "HOLD – insufficient evidence"
- **Stretch:** webhook to a pool or ASIC controller, backtest page, an ERS-availability simulator.
- **Stack:** TypeScript/Node, `@x402/fetch` or Telegraph MCP as a library, viem for Sepolia, SQLite, Next.js dashboard.
- **Architecture:** Scheduler → Intent Planner (`GET /engine/v1/intents`, active-miner check) → Purchaser (x402 or escrow, retries, ID reconciliation) → Decision Engine (deterministic rules) → Signer (EIP-191) → Store / Explorer links → Bot / UI.

**B. ClaimTrigger**
- **MVP:** a policy JSON, two Intents, a trigger evaluator and a payout memo, plus a "manual review" path when sources conflict.
- **Stretch:** batch mode for 100 policies, NDVI chart.

**E. Fleet Scheduler**
- Reuses A's purchaser and engine.
- **MVP:** given a fleet charging window, return the cheapest and safest slots.
- **Purpose:** gives you a second distinct app on a different mission.

## 7. UX and agent workflow

- **Main screen:** a single "Decision Card" showing the verdict, confidence, three evidence rows (Intent → miner id → rank → confidence → price → tx link), total cost, and "what I could not check".
- **Agent workflow:** plan → check live miners → buy in parallel → validate schemas → decide → sign → notify. Every step is logged and replayable from the CLI.
- **Demo script:**
  1. Problem (20s)
  2. Live hourly run (60s)
  3. Receipts and Explorer (40s)
  4. Failure case with a dead miner (30s)
  5. Cost and economics (20s)
  6. How to try it (20s)

## 8. Development plan

| Dates | Goal |
|---|---|
| Nov 7–10 | Clone bounties and run `./tb map`. Fund a Sepolia burner (ETH + test USDC). Get one paid ask via MCP or x402 on the H2 node. Post update #1 (the problem). |
| Nov 11–14 | Parallel purchase of three Intents with receipts in SQLite. **Nov 14 milestone:** submit the working purchase, or document blockers.\[1\] |
| Nov 15–20 | Decision engine, signing, bot. **Nov 20 showcase:** demo; check the list of uncovered missions. Post update #2 (tutorial). |
| Nov 21–26 | Second app (E or B) on the shared core. Optional miner or evaluator entry. Recruit 3–5 outside developers to reproduce. |
| Nov 27–Dec 1 | Harden error cases. Video, README, evidence pack, commercial summary. Post update #3 (results and limitations). Submit before Dec 1, 23:59 UTC.\[1\] |

## 9. Testing and validation

- **Repeatability:** a `make demo` target taking a new-input flag; a recorded test matrix (normal, dead miner, budget exceeded, conflicting data); a receipt-to-tx-hash reconciliation script.
- **Evidence pack:** a CSV of request ids, miner ids, ranks, confidences, costs and Sepolia tx hashes; a screenshot from the Explorer; the evaluator or ranking epoch referenced.
- **Independent adoption:** ask miners and builders in Telegraph's Discord and in mining communities to run the CLI and file GitHub issues. Reproductions and PRs count far more than stars. No incentivised or coordinated engagement.\[1\]

## 10. Launch and go-to-market

- Three dated public posts on X (tagging @Telegraphprotoc), LinkedIn or a blog, and a tutorial titled "Buy ranked grid and hashprice intelligence in 30 lines".
- Publish the purchaser core as a reusable package. Other teams using it earns community-activation points.
- In the commercial summary:
  - **Buyer:** Texas and other flexible-load sites; the decision is made hourly.
  - **Improvement:** auditable curtailment.
  - **Status today:** testnet only.
  - **Why adopt:** no vendor lock-in.
  - **How to try:** CLI or bot.
- Opt into buyer introductions.

## 11. Risks and open questions

- **Miner supply:** there may be no live, ranked miners for GRID_POWER_PRICE or MINING_HASHPRICE_VERIFY. Fallback: run your own miner (Miner-track entry) and disclose it. Self-dealing must not be presented as outside demand.
- **Network instability:** see PR #49. Build retries, and log the platform issues you hit. The rules allow extensions for documented platform problems.\[1\]
- **Docs drift:** docs say Base Sepolia, H2 uses Ethereum Sepolia; the domain is moving between docs.telegraphprotocol.com and anjoman.ai.\[6\]\[10\]
- **Unverified items:** mission-page example builds and buyers, payout eligibility terms, and whether escrow or x402 is the "supported flow" judges prefer. Ask in Discord.
- **Self-reported figures:** Telegraph's traction numbers and the x402 volume figures should be treated as unaudited.
- **Regulation:** keep CurtailDesk advisory. Don't claim ERS qualification.

---

## Executive summary

- **What wins:** entries that complete distinct, less-contested missions, work against a flaky beta network, and show outside developers reproducing them. The new 20-point growth category and the mission-diversity rule for delivery awards outweigh building yet another listings desk.
- **Where the competition is:** clustered on Exchange, DeFi, sanctions and Model Economy. Mining & Power, Resources & Agriculture, Commodities, Autonomous Systems, Conflict Intelligence and Asset Management showed no public entries, and they map onto mandatory Intents that already exist (GRID_POWER_PRICE, MINING_HASHPRICE_VERIFY, WEATHER_FORECAST_VERIFY, SATELLITE_IMAGERY_ANALYSIS, VESSEL_TELEMETRY_VERIFY).
- **Recommendations:**
  - Build CurtailDesk (Mining & Power) as the main app.
  - Reuse its core for a second app on a different mission (Fleet Scheduler for Autonomous Systems, or ClaimTrigger for Resources & Agriculture).
  - If time allows, enter the Miner or Evaluator track for the grid and hashprice Intents you depend on.
  - Get your first paid Sepolia purchase working before Nov 14, re-check uncovered missions at the Nov 20 showcase, and submit a reproducible evidence pack before Dec 1, 23:59 UTC.

## Sources

1. [Official Rules](https://hackathon.telegraphprotocol.com/rules)
2. [Research: Nov 1 Telegraph H2 cash split, BCH BLAZE IP warning and source health by kaibuzz0 · Pull Request #234 · kaibuzz0/cipher-solving-suite · GitHub](https://github.com/kaibuzz0/cipher-solving-suite/pull/234)
3. [Telegraph - A network that turns intelligence into a graded commodity.](https://telegraphprotocol.com/)
4. [Telegraph Hackathon Season II](https://hackathon.telegraphprotocol.com/)
5. [GitHub - telegraphprotocol/bounties: Open contribution opportunities for Telegraph: AI providers, evaluators, apps, integrations, and tooling. Rewards stated per issue. · GitHub](https://github.com/telegraphprotocol/bounties)
6. [New capability needed: industry research datapoints · Issue #45 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/45)
7. [New capability needed: military movement corroboration · Issue #51 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/51)
8. [GitHub - telegraphprotocol/telegraph-mcp · GitHub](https://github.com/telegraphprotocol/telegraph-mcp)
9. [docs: test against the live node; fix broken examples, names, anchors and the miner-pay flow by 0xWick · Pull Request #49 · telegraphprotocol/telegraph-docs](https://github.com/telegraphprotocol/telegraph-docs/pull/49)
10. [SANCTIONS\_SCREENING\_MATCH: evaluation material and an evaluator adapter · Issue #78 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/78)
11. [WEATHER\_FORECAST\_VERIFY: evaluation material and an evaluator adapter · Issue #76 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/76)
12. [SATELLITE\_IMAGERY\_ANALYSIS: evaluation material and an evaluator adapter · Issue #75 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/75)
13. [GRID\_POWER\_PRICE: evaluation material and an evaluator adapter · Issue #92 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/92)
14. [VALIDATOR\_PERFORMANCE\_VERIFY: evaluation material and an evaluator adapter · Issue #108 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/108)
15. [DATACENTER\_TELEMETRY\_VERIFY: evaluation material and an evaluator adapter · Issue #102 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/102)
16. [MINING\_HASHPRICE\_VERIFY: evaluation material and an evaluator adapter · Issue #103 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/103)
17. [TRANSACTION\_RISK: evaluation material and an evaluator adapter · Issue #117 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/117)
18. [VESSEL\_TELEMETRY\_VERIFY: evaluation material and an evaluator adapter · Issue #84 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/84)
19. [LIVE\_PORT\_CONGESTION: evaluation material and an evaluator adapter · Issue #93 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/93)
20. [MACRO\_ECONOMIC\_INDICATOR: evaluation material and an evaluator adapter · Issue #94 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/94)
21. [DOCUMENT\_AUTHENTICITY: evaluation material and an evaluator adapter · Issue #80 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/80)
22. [CORPORATE\_REGISTRY\_LOOKUP: evaluation material and an evaluator adapter · Issue #79 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/79)
23. [REGULATORY\_FILING\_MONITOR: evaluation material and an evaluator adapter · Issue #104 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/104)
24. [WASH\_TRADING\_DETECTION: evaluation material and an evaluator adapter · Issue #83 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/83)
25. [SECURITY\_REVIEW: evaluation material and an evaluator adapter · Issue #96 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/96)
26. [SMART\_CONTRACT\_AUDIT: evaluation material and an evaluator adapter · Issue #128 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/128)
27. [GitHub - AndradeClaudio/mutante: A crash test for the code-review miners on the Telegraph network: proven planted bugs, paid reviews, on-chain receipts. · GitHub](https://github.com/AndradeClaudio/mutante)
28. [EVENT\_OUTCOME\_RESOLUTION: evaluation material and an evaluator adapter · Issue #95 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/95)
29. [COMMERCE\_PURCHASE\_VERIFY: evaluation material and an evaluator adapter · Issue #112 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/112)
30. [GAS\_PRICE: evaluation material and a comparator module · Issue #179 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/179)
31. [CRYPTO\_PRICE: evaluation material · Issue #143 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/143)
32. [CODE\_REVIEW: an evaluator adapter · Issue #111 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/111)
33. [QUESTION\_ANSWERING: evaluation material and an evaluator adapter · Issue #109 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/109)
34. [New capability needed: forward power curves · Issue #34 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/34)
35. [New capability needed: mining hardware performance data · Issue #53 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/53)
36. [New capability needed: energy site diligence · Issue #31 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/31)
37. [New capability needed: counterparty credit exposure · Issue #24 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/24)
38. [New capability needed: demand response event forecast · Issue #30 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/30)
39. [New capability needed: network difficulty projection · Issue #54 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/54)
40. [New capability needed: commodity spot prices · Issue #22 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/22)
41. [New capability needed: growing degree days · Issue #39 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/39)
42. [New capability needed: bulk freight rates · Issue #19 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/19)
43. [New capability needed: industrial outage reports · Issue #44 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/44)
44. [New capability needed: government policy announcements · Issue #37 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/37)
45. [New capability needed: seasonal climate outlook · Issue #67 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/67)
46. [New capability needed: adverse media screening · Issue #16 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/16)
47. [New capability needed: litigation history · Issue #49 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/49)
48. [New capability needed: clause benchmarking enforceability · Issue #20 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/20)
49. [New capability needed: patent filings · Issue #58 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/58)
50. [New capability needed: private company valuation signals · Issue #60 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/60)
51. [Telegraph Hackathon Season I Winners — First \$5,000 Awarded, \$10,000 Season II Next](https://telegraphprotocol.medium.com/telegraph-hackathon-season-i-winners-first-5-000-awarded-10-000-season-ii-next-eea466121c08)
52. [Telegraph Hackathon Season I Winners — First \$5,000 Awarded, \$10,000 Season II Next](https://medium.com/@telegraphprotocol/telegraph-hackathon-season-i-winners-first-5-000-awarded-10-000-season-ii-next-eea466121c08)
53. [GitHub - mrnetwork0001/Truvian: Exact on-chain truth engine for Telegraph Protocol (Season I hackathon): a deterministic Base/Ethereum miner serving ONCHAIN\_TX\_LOOKUP + GAS\_PRICE, and a two-time network-champion WASM scoring module that grades answers on verifiable facts instead of text similarity. · GitHub](https://github.com/mrnetwork0001/Truvian)
54. [GitHub - Nenzy10/telegraph-escrowscout-receiptcheck · GitHub](https://github.com/Nenzy10/telegraph-escrowscout-receiptcheck)
55. [Release tgp-guard demo — Telegraph Season II · georgeonweb3/tgp-guard · GitHub](https://github.com/georgeonweb3/tgp-guard/releases/tag/v2-season2-demo)
56. [GitHub - jayhemnani9910/telegraph-receipts-desk: Telegraph-backed diligence packs and flight refund claims, every answer checked against the official source · GitHub](https://github.com/jayhemnani9910/telegraph-receipts-desk)
57. [GitHub - GodSmasher/oracle-arena: Live pixel-art prediction market where 4 AI agents compete by buying intelligence through Telegraph Protocol. Telegraph Hackathon S2 · Apps & Agents track. · GitHub](https://github.com/GodSmasher/oracle-arena)
58. [Bitcoin miners saved Texas power grid from collapse, but their lucrative pivot to AI is stripping away the emergency brake](https://cryptoslate.com/bitcoin-miners-saved-the-texas-power-grid-from-collapse-but-their-lucrative-pivot-to-ai-is-stripping-away-the-emergency-brake/)
59. [Bitcoin Mining's Energy Mix in 2026: Renewables, Stranded Gas, and Grid Balancing](https://www.spark.money/research/bitcoin-mining-energy-mix-2026)
60. [NPRR-1337: What ERCOT’s Proposed ERS Changes Mean for Bitcoin Miners - OBM](https://obm.io/blog/nprr-1337-what-ercots-proposed-ers-changes-mean-for-bitcoin-miners/)
61. [Core Scientific to Wind Down Bitcoin Mining By Q4 2026 as AI Takes Over](https://coinpedia.org/news/core-scientific-to-wind-down-bitcoin-mining-by-q4-2026-as-ai-takes-over)
62. [Automating Parametric Crop Insurance Verification: A Rule-Based Approach Using Remote Sensing and Phenological Data](https://www.researchgate.net/publication/398572865_Automating_Parametric_Crop_Insurance_Verification_A_Rule-Based_Approach_Using_Remote_Sensing_and_Phenological_Data)
63. [Insuring the Uninsurable: How Parametric Insurance Uses Weather Data to Protect Farmers](https://openweather.co.uk/blog/post/insuring-uninsurable-how-parametric-insurance-uses-weather-data-protect-farmers)
64. [What is parametric crop insurance?](https://umbrex.com/resources/umbrex-explainers/agriculture-food-explainers/parametric-crop-insurance/)
65. [3 Parametric Insurance Innovations Closing the Climate Gap](https://insuretechtrends.com/parametric-insurance-climate-protection-gap-2026/)
66. [x402 Protocol Adoption Tracker 2026: Volume, Foundation Backers, Agent.market](https://presenc.ai/research/x402-protocol-adoption-tracker-2026)
67. [x402 Explained: The HTTP Payment Protocol for AI Agents](https://www.concordium.com/article/x402-explained-agentic-payments-identity)
68. [REGRESSION\_VERIFY: evaluation material and an evaluator adapter · Issue #123 · telegraphprotocol/bounties · GitHub](https://github.com/telegraphprotocol/bounties/issues/123)

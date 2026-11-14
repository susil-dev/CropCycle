# CropCycle: steps, decisions and assumptions

A running log of how this app was built, in order. Per-area detail is in [decisions/](decisions/): [data](decisions/data.md), [plan](decisions/plan.md), [monitor](decisions/monitor.md), [sell](decisions/sell.md), [evaluator](decisions/evaluator.md). Research on Anjoman and the hackathon rules is in [research/anjoman-findings.md](research/anjoman-findings.md).

## 1. Starting point (2026-11-12)

**What was checked first**

- The project already held three research docs (`../../docs/`) and a working Telegraph client (`../../experiments/telegraph-sample`).
- The live H2 node `http://13.237.89.59:7148` lists 136 intents, all with miners. Epochs are 3 hours.
- The official repos (`telegraph-docs`, `bounties`, `telegraph-mcp`) were cloned for the exact upload and proposal formats.

**What the live node says about the intents a farm app needs**

| Intent | Class | Ranked on 2026-11-12 | Evaluation pool |
|---|---|---|---|
| `WEATHER_FORECAST_GENERAL` | judgment | no | 75 rows, 1 contributor |
| `WEATHER_CHECK_TEMPERATURE` | deterministic | yes (top 0.90) | 6 rows, 5 contributors |
| `STORM_ALERT_GENERAL` | judgment | no | 66 rows, 1 contributor |
| `AIR_QUALITY_INDEX_GENERAL` | deterministic | yes (top 0.77) | 305 rows, 2 contributors |
| `SATELLITE_IMAGERY_ANALYSIS_GENERAL` | judgment | no | 197 rows, 1 contributor |
| `IMAGE_CAPTIONING_GENERAL` | judgment | no | empty |
| `NEWS_SEARCH_GENERAL` | judgment | yes (top 1.00) | 47 rows, 2 contributors |
| `WEB_SEARCH_GENERAL` | judgment | no | 305 rows, 3 contributors |
| `RESEARCH_QUERY_GENERAL` | judgment | no | 175 rows, 2 contributors |
| `CURRENCY_EXCHANGE_CONVERT` | deterministic | yes (top 1.00) | 67 rows, 5 contributors |
| `SHIP_RATE_ETA_GENERAL` | judgment | no | 199 rows, 1 contributor |
| `LIVE_PORT_CONGESTION_GENERAL` | judgment | yes (top 0.98) | empty |
| `WAREHOUSE_INVENTORY_GENERAL` | judgment | no | empty |
| `CARRIER_SERVICEABILITY_GENERAL` | judgment | yes (top 1.00) | 106 rows, 1 contributor |
| `SHIPMENT_DELAY_RISK_GENERAL` | judgment | no | 25 rows, 1 contributor |

A judgment pool is only used once 5 different contributors have added to it, which is why most of these are unranked. An unranked intent can route to any miner, including a dead one.

**Decisions**

- **D1. Mission: Resources & Agriculture, Apps & Agents track.** The earlier research found no public entries for it, and the mission's core intents (weather, satellite, port congestion, ship rate) match the farmer workflow asked for.
- **D2. One app, three stages (plan, monitor, sell), one shared gateway.** Every outside value goes through `buy()` in [src/gateway.ts](../src/gateway.ts), which writes a ledger row whether the value was paid for, cached, taken from a fallback or unavailable. This gives reviewers one place to inspect every Telegraph request and receipt.
- **D3. Decisions are rule-based.** Crop ranking, alerts and market verdicts are pure functions of the gathered data and a local rule database. A language model is only used to word an explanation. Reason: a reviewer must be able to re-run and check a result, and most farm-relevant intents are unranked, so their text answers cannot be trusted to decide anything on their own.
- **D4. Crop knowledge is a local rule database**, built from FAO ECOCROP and extension sources (`src/data/*.json`), not an intent. Reason: crop requirements are static reference data; buying them per request would add cost and no freshness. The live data (weather, air, soil, pests, prices, freight) is what gets bought.
- **D5. Every bought value has a free, key-less fallback where one exists** (Open-Meteo, SoilGrids, Frankfurter and others). A Telegraph answer is used only if every needed field is marked `ok` and it passes a sanity check; otherwise the fallback is used and the ledger says so. Reason: the node is a beta, a miner can answer 200 with an error inside and still bill, and the app must keep working when the wallet is empty.
- **D6. Stack: TypeScript on Node 24, run with `tsx`, SQLite through the built-in `node:sqlite`.** No build step and no database server. Two dependencies are native (`sharp` for images, `onnxruntime-node` for the photo model, about 560 MB installed); both ship prebuilt binaries for Linux, macOS and Windows, so `npm install` is still the only step.
- **D7. Spend cap.** `MAX_SPEND_USD` (default $1.00) limits what one process may spend. Asks cost about $0.01.

**Assumptions**

- A1. Testnet only. The wallet is a burner key generated for this app; it lives in `.env` (git-ignored) and its address is in `wallet-address.txt`.
- A2. Requests on Telegraph are public (they appear in the Daemon feed with the paying wallet), so farm locations are sent as place names or coordinates and no personal data is sent.
- A3. `SATELLITE_IMAGERY_ANALYSIS_GENERAL` returns written findings, not pixels, so "satellite imagery" in this app means that intent's text findings plus SoilGrids for soil.
- A4. No Anthropic API key was available, so photo diagnosis does not depend on Claude (see [decisions/monitor.md](decisions/monitor.md)).

## 2. How the work was organised

The planning and orchestration ran on Claude Fable; the parts were built by subagents on other models, each owning its own files and writing its own decisions file:

| Part | Model | Output |
|---|---|---|
| Anjoman and hackathon research | Sonnet | [research/anjoman-findings.md](research/anjoman-findings.md) |
| Rule database (crops, rotations, diseases, markets) | Sonnet | `src/data/*.json` |
| Plan stage | Opus | `src/stages/plan.ts`, `src/engine/cropScore.ts` |
| Monitor stage | Opus | `src/stages/monitor.ts`, `src/vision/` |
| Sell stage | Opus | `src/stages/sell.ts`, `src/engine/netback.ts` |
| Evaluation material and intent proposals | Sonnet | `evalpool/`, `intents/` |

The shared core (types, database, gateway, config) and a build brief ([BUILD_BRIEF.md](BUILD_BRIEF.md)) were written first so the parts could be built at the same time against one contract.

## 3. Wallet and funding

- **D8. A burner wallet was generated locally** and its key written straight to `.env` without being printed. Address: `0x87ecAc52bd59eD101845fF85cA2c005c5c4AbaFd`.
- **Finding: the wallet could not be funded automatically.** Anjoman's faucet needs a login and gives test USDC only; every public Sepolia ETH faucet checked has a login, captcha or mainnet-balance gate. Test USDC can be minted by anyone, but minting needs gas. So no paid ask and no intent proposal has been sent. This needs one human step (see [EVIDENCE.md](EVIDENCE.md)).
- **D9. The app was built to run fully without funds.** Every ask is quoted on the node (free), then answered from a fallback and labelled as such. The same code pays once the wallet has funds. Reason: development and review should not depend on a faucet.
- A5. No Anthropic key was used anywhere. `.env` holds the placeholder `dummy`, which the config treats as "not set".

## 4. Changes made while integrating the parts

Each of these came from running the app for real, not from the design.

| # | What happened | What was changed |
|---|---|---|
| D10 | A billed Telegraph answer that failed the field check was returned as a $0 fallback, so a report under-counted its cost. | The returned data point now carries the billed amount; the ledger keeps the rejected paid row separately. |
| D11 | `AIR_QUALITY_INDEX_GENERAL` and `IMAGE_CAPTIONING_GENERAL` refuse typed params (`400 no_input_schema`). | `buy()` gained a `query` option that sends `{intent, query}`. |
| D12 | Irrigation decides the Punjab plan: rain-fed, a dry-season ranking put cassava second; irrigated, it is all winter crops. | `Farm.irrigated` (yes, no, not known) was added to the database, CLI, API and dashboard. The demo Punjab farm is irrigated; Iowa and Nakuru are rain-fed. |
| D13 | The weather archive returned HTTP 500 once, and the plan then ranked cassava at 96/100 for a Punjab winter with only a caveat. | The plan now recommends nothing when season climate is missing and says why. Public-API fetches retry three times. A regression test covers it. |
| D14 | Rotation rules stack (rice then wheat earns a bonus and a penalty). | The summed rotation effect is clamped to -30..+20 points. |
| D15 | Wheat sown on 20 Oct was projected to mature in early January, because the estimate extrapolated the warm sowing month. | The harvest date is now projected day by day through 5-year climate normals; the recent pace is only the fallback. |
| D16 | The photo model had to be trained locally (Hugging Face was unreachable), which takes about an hour and needs Python. | The 17 MB model file is kept in the repo so the app runs after `npm install` alone. |
| D17 | `tsc` only checked `src`. | `scripts` and `test` are now type-checked too. |

## 5. Assumptions and limits that apply across the app

- A6. **Unpaid runs are not Telegraph results.** Everything in [EVIDENCE.md](EVIDENCE.md) so far ran on quotes and fallbacks. The paid path is tested with the real client against a fake node on localhost (`test/telegraph.test.ts`: escrow signature, x402 fallback, receipts, spend cap under parallel asks), not against the live network.
- A7. **Typed answers only.** A Telegraph answer is trusted only when it comes back in the intent's typed shape with the needed fields marked `ok`. Intents with no response format can be paid but their answers will not pass that check, so those values keep coming from fallbacks. This is deliberate: an untyped answer from an unranked miner is not something to plan a crop on.
- A8. **Text answers act only through keyword rules** (pest names, waterlogging words). In the unpaid runs these answers were unavailable, so the rules are exercised only by tests.
- A9. **Rule data is species-level.** Crop ranges come from FAO ECOCROP; growing-degree-day totals are textbook values and are the weakest numbers in the database (see [decisions/data.md](decisions/data.md)). Wheat's 1,800 degree days looks low for a Punjab winter crop: the projected harvest of mid-February is earlier than the usual April.
- A10. **Prices are world benchmarks unless a paid search answer yields a clear local price.** With the benchmark, all markets share one price and the ranking is a freight ranking.
- A11. **The photo classifier is a lab-photo model.** 96.5 % on held-out lab photos, 3 of 26 on field photos.
- A12. **Not committed to git.** The project folder is not a git repository; nothing has been committed or pushed.

## 6. What only a person can do

- Fund the wallet, then run the paid cycle and record the receipts.
- Send the five intent proposals (commands in [decisions/evaluator.md](decisions/evaluator.md)).
- Star `github.com/telegraphprotocol/bounties`, publish the repo, record the 2 to 5 minute demo video, and post the three public updates the growth criteria ask for.
- Get an independent developer to reproduce a request, and real farmers or advisers to try it: the adoption and growth criteria (30 of 100 points) cannot be earned by code.

## 7. Review round 1: an independent score of 34/100, and what was fixed

A different model (Opus), told to judge strictly and to verify by running the app, scored the entry 34/100 ([review/rubric-score-1.md](review/rubric-score-1.md)). Its defects and what was done:

| Defect found | Fix |
|---|---|
| Spend cap overrun: 8 parallel asks under a $0.02 cap paid $0.08 | The client reserves each ask's price before paying, synchronously; tested against a fake node (exactly 2 of 8 pay). |
| A web page could make the local server spend (cross-site POST, DNS rebinding) | Host must be localhost; POSTs need a JSON or image content type and a same-site origin. |
| A timeout after payment was retried, which could pay twice | Only errors returned by the node before delivery are retried. |
| "database is locked" with several processes | SQLite `busy_timeout` of 15 s. |
| Funding the wallet needed a server restart | The "unfunded" state clears after a minute; the spend cap does not. |
| Wheat at day 23 shown as stem elongation, harvest February | Day-length correction for long-day crops (CERES-Wheat factor) and stage bounds from the crop's cycle range: now tillering, harvest early April. |
| Berseem recommended for a Kansas winter | Crop-specific winter hardiness and a "too late to establish before winter" rule. |
| Scores tied at 100, soybean 18th at Sorriso | Scores peak at the middle of the optimal range, ties are named as ties, cycle shortening is limited. |
| A plan for the open Pacific | Land check (elevation around the point plus soil); polders and deltas still pass. |
| A plan taking 4 to 8 minutes when SoilGrids is slow | One 20 s soil budget. |
| Bad dates accepted (2026-02-30, "garbage", 1900) | Strict date checks in CLI, API, plan and monitor. |
| "No signs of late blight" read as late blight | Negation and hedge handling in caption and pest-news matching; no chemical remedies from free-text diagnoses. |
| Soybean from Brazil priced in Durban and Genoa, not China | Markets chosen by import share (UN Comtrade, key-less, with a 2024 snapshot as fallback), then distance. |
| No farm-to-port haul; FOB benchmark used as a destination price | Inland haul in every netback; each price labelled destination or world benchmark and netted back accordingly. |
| Daily job re-ran for farms west of Greenwich | Uses each farm's local date. |
| Docs claims that were false (cap, tests, native modules, funding banner) | Corrected. |
| `evidence` overwrote the previous export | Timestamped file names. |

Not fixable in code (needs a person): a paid request, a public repo, the video, public updates, outside users. Commercial answers drafted in [SUBMISSION.md](SUBMISSION.md).

Known remaining weaknesses, carried in the per-area decision files: irrigation-unknown farms at the start of a dry season still favour long-cycle crops; wheat's day-length sensitivity is tuned on one site; ocean freight on very long routes is overstated; SoilGrids is often unavailable; the photo model is unreliable on field photos.

## 8. Review round 2: 40/100, and what was fixed

The second independent score was 40/100 ([review/rubric-score-2.md](review/rubric-score-2.md)). Most round-1 fixes held; one caused a regression.

| Defect found | Fix |
|---|---|
| Iowa at planting time ranked berseem, potato and onion first, maize 58 | Cause: a cycle floor gave berseem a long, wet window; the planting month counted against warm-season crops; rotation rules stacked. Floor removed, rain ranges scaled to cycle length, planting month excluded from the worst-month term, only the strongest rotation bonus and penalty count, forage crops are main crops only for a fodder farm. Ames late April now gives sunflower, soybean, maize (a tie, reported as such). |
| Main regional crops ranked low (rice at Can Tho, soybean at Sorriso) | Paddy rice no longer marked down for wet-season rain; new "season use" and "farm scale" factors. Can Tho: rice first. Sorriso: soybean in a three-way tie at the top. |
| Ranking had no regression tests against real calendars | Five calendar tests on saved real 5-year normals (Ames, Ludhiana, Can Tho, Sorriso, Nakuru). |
| Lake Victoria passed the land check | Open-Meteo model soil moisture reads exactly 0 over water; checked at five points with elevation. |
| Open-Meteo 429 reported as "no data" | 429 retried (honouring Retry-After) and reported as rate-limiting; 5-year normals cached on disk. |
| Unknown irrigation in a dry season silently favoured long-cycle crops | Summary gives both lists: "If you cannot irrigate … If you can …". |
| Photo URL could reach internal addresses (SSRF) | Public-address check on the host and every redirect; size-limited streaming read. |
| A non-image upload was saved before checking | Bytes sniffed before anything is written. |
| `?limit=abc` and unknown signal gave 500; `lat: "0x10"` read as 16; country `XX` accepted | 400/404 with messages; decimal numbers only; real ISO country and currency codes only. |
| Spend cap lasted the server's whole life | Cap resets each UTC day. |

Remaining, by design or not fixable here: maize after maize at Ames is not in the top 3 (the rotation rules penalise continuous corn, which matches standard advice); climate alone cannot separate crops that all suit a place, so close scores are reported as ties; Nakuru's March-July normals are under maize's ECOCROP minimum, so the long-rains list is cabbage, mustard, onion; lakes smaller than the weather grid are not detected.

## 9. Review round 3: 41/100, and where iteration stopped

Third independent score: 41/100 ([review/rubric-score-3.md](review/rubric-score-3.md)). Fixed after it: an SSRF bypass through IPv6-embedded IPv4 hosts (`[::ffff:7f00:1]`, NAT64), the CLI reading `0x10` as a latitude, and `cycle` sowing "today" whatever the plan said (it now waits for the plan's sowing window and uses the farm's local date).

**D18. Iteration on code stopped here.** The score went 34, 40, 41: code changes have reached the point of small returns. What remains is of two kinds:

1. **A design gap in crop ranking.** Climate fit alone cannot tell which of several suitable crops a region actually grows: onion first for an 800 ha Saskatchewan farm, lentil tied first in Kano's rainy season, wheat outside Ludhiana's top 6, paddy rice first on a rain-fed farm. Each could be patched, but the sound fix is a regional prior (what is grown where, e.g. from crop-area statistics) combined with farm-scale and water-regime rules. That is a product decision, not a bug fix, and is left for the owner to decide.
2. **Items only a person can do**, worth about 25 to 30 points: a paid request with receipts (also the entry requirement), the public repo and video, public updates, and outside users.

## 10. Paid run and intent proposals, 2026-11-14

The user funded the wallet with 0.05 Sepolia ETH from the Google Cloud faucet. Everything after that was run from the command line; details and hashes are in [EVIDENCE.md](EVIDENCE.md).

- **Paid cycle for the three demo farms: 55 paid asks, $0.55, all x402 with on-chain settlement.** One receipt was checked by hand against the node's signal endpoint and the Sepolia transaction.
- **Finding: 34 of the 55 paid answers failed the app's checks.** They had required fields missing, or came back as raw text, often from a miner on an unrelated subject. Currency conversion, ship rate, shipment delay risk, weather forecast and observed temperature were usable; web search, news, research, storm alert, air quality, satellite and port congestion were not. The gateway billed them, marked them untrusted and fell back, as designed (D-series on `buy()`).
- **Consequence for the sell stage.** With no usable web-search price, the Kenya run could not read a destination price for any market and advised selling at home. The sell stage depends on the network's search miners improving, or on the proposed `FINANCIAL_DATA_COMMODITY_SPOT` intent.
- **D19. Escrow was not used.** The wallet paid by x402 for every ask; no deposit was made. Reason: x402 needs no setup transaction and settles each ask on chain, which gives a transaction hash per receipt. Escrow remains supported and tested.
- **Five intent proposals sent**, each with a bond of about 0.107 MACHINA bought with 6.25 test USDC. All five transactions succeeded. They wait for admin approval.
- **Two bugs fixed in `scripts/propose-intent.ts`** on the first attempt: it simulated the proposal before the public RPC had caught up with the approval, and it sent the proposal with an address in place of the local signer (so the RPC was asked to sign). Neither produced a failed transaction on chain. Known and left: the script's read-back of the stored proposal uses a guessed return layout and prints an empty record.
- **Assumption:** the demo database now has field pea sown on farm 1 and onion on farm 3 (the cycle command sows the plan's top crop). `npm run cc -- farm sow <farmId> <crop> [date]` changes it back.
- **The repository stays private** at the user's request; judges will need access before submission.

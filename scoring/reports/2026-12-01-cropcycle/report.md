# CropCycle: rubric score, round 5 (2026-12-01, commit 084e726)

Judge: `hackathon-scorer`, working in a clean worktree of `084e726`, not the main checkout. Findings are in [`findings.json`](findings.json); the miner scorecard is in [`miners.md`](miners.md) (node epoch 89). This file was saved from the scorer's final message.

**46 / 100** (R4: 44.5). Technical **26 / 35**, which meets the 24 minimum. Winning needs 70.

## 1. Score

| Criterion | Max | R4 | R5 | Justification |
|---|---:|---:|---:|---|
| A1 Technical quality and mainnet readiness | 35 | 25 | **26** | The R4-03, R4-04 and R4-07 fixes are verified. The R4-04 fixture replay shows no regressions in 8 calendar cases. 227 tests pass and typecheck is clean. An unreachable node falls back cleanly in Monitor. New problems: Dnipro maize and soybean are hard-rejected (R5-02), Sell cannot price the top-ranked crops (R5-03), and the direct-ask fallback pays intents known to be bad (R5-04). |
| A2 Commercial viability | 25 | 10 | **10** | Still no buyer and no price, and no paid answer has changed a decision. |
| A3 Independent adoption | 10 | 0 | **0** | The only wallet on the node is the app's own. |
| A4 Telegraph integration | 5 | 3 | **3.5** | Raw AQI answers are now read: a replay of paid rows 107, 152 and 127 gives aqi 158, 50 and 40. The chat alias works. The own miner works locally but returns 404 on the node, and the proposals are still stranded. |
| A5 Reproducibility / proof | 5 | 3.5 | **3.5** | Signal `0x341c…65c2` resolves with the app's wallet and tx. There is no video and no judge access. Two stale claims remain (G5). |
| A6 Growth | 20 | 3 | **3** | Nothing has been published. |

## 2. Gates

| Gate | Status |
|---|---|
| G1 Something working | **Pass.** 3 new farms: Rosario 400 ha on 1 Dec, Kano 5 ha on 10 Jun, Dnipro 1200 ha on 20 Apr. Also a Dnipro sunflower sell. |
| G2 Genuine evidence | **Pass.** `GET /engine/v1/signal/0x341cb6bb…65c2` returns wallet 0x87ecAc52…BaFd, zk-airtemp, WEATHER_CHECK_TEMPERATURE and tx 0x5d97fe86…3755. The ledger has 55 paid rows, 21 of them trusted, $0.55, all x402. |
| G3 Repeatable | **Pass.** With `TELEGRAPH_NODE_URL=http://127.0.0.1:9`, `daily 3` finished in 8 s on 5 fallbacks, and each row noted "quote failed: fetch failed". A future sowing date was refused. |
| G4 Safe handling | **Pass.** No key is committed. `stage-miner.sh` refuses to stage anything that looks secret. The spend-cap tests pass. |
| G5 Accurate claims | **Fail, fixable in docs (R5-01).** `SUBMISSION.md:35` says the proposals are "not yet sent: need gas". `STATUS.md:299` says the miner YAML is "registered". Every other figure checked matches: 55, $0.55, 21/34, 199 rows, 227 tests, the median latency, the Diamond 0x72a7… and the 402 networks. |
| G6 Bounties star | Not verified (human). |
| G7 Paid purchase used | **Weak pass.** Unchanged (R4-05). |

## 3. Status of previous findings

| Id | Claimed | Verified | Evidence |
|---|---|---|---|
| R4-01 | fixed | **partly** | The acceptance grep is clean and the test count is right. It missed `SUBMISSION.md:35` and `STATUS.md:299`, which are now R5-01. |
| R4-02 | fixed | **fixed** | Ledger replay: 107 gives 158, 152 gives 50, 127 gives 40; 116 and 158 (aqi null) are refused. It has not run in a paid ask yet. The phrasing it accepts is narrow (R5-06). |
| R4-03 | fixed | **fixed** | The QUOTE_ONLY counts 7/5/3/3/2 equal the paid rows. The full note prints. |
| R4-04 | fixed | **fixed** | Fixture replay, 1c0e08d against 084e726. Rosario: chickpea (1st) and potato (5th) are out of the top 5, and soybean is 3rd. Kano: lentil is out of the top 8. Sorriso: lentil is no longer 1st. Ames 400 ha: potato is no longer 1st. Ludhiana, Ames 50 ha, Nakuru and Can Tho are unchanged, so no regressions. |
| R4-06 | not_reproduced | **accepted** | `netback.ts:654` states that every market nets the same, and `sell.test.ts:475` asserts it. A small wording conflict is R5-08. |
| R4-07 | fixed | **fixed** | The 402 offers x402 on eip155:84532 and Solana, and escrow on eip155:11155111. `telegraph.ts:235` filters them; its 2 tests pass. |
| R4-10 | fixed | **fixed** | Row 154 now yields a reply. It has no effect while chat is QUOTE_ONLY. |
| R4-05, 08, 09, 12, 13, 14 | human | open | R4-08: `POST /engine/v1/ask/cropcycle-farm-signals` returns 404 `miner_not_found`. |
| R4-11 | – | not verified | |

## 4. New findings, most severe first

- **R5-01 (critical, code, 0.5).** Gate G5 fails on two claims: `SUBMISSION.md:35` ("not yet sent: need gas") and `STATUS.md:299` ("registered" YAML).
- **R5-02 (high, code, 1.0).** `STORED_SOIL_WATER_MM = 50` (`cropScore.ts:60`) hard-rejects maize (306 < 384 mm) and soybean (297 < 333 mm) for a rain-fed 1200 ha Dnipro farm sown 20 April, in one of Ukraine's main maize regions. The fix: estimate stored water from the rain before sowing or from the soil moisture the plan already fetches, and add a Dnipro fixture test.
- **R5-03 (medium, code, 0.5).** Sell cannot price sunflower, rapeseed or sesame (no series in `prices.ts`, and WEB_SEARCH is QUOTE_ONLY), although Plan ranks sunflower first at Dnipro and Rosario. The fix: derive benchmarks from the IMF oil series.
- **R5-04 (medium, code, 0.5).** `gateway.ts:196` re-routes a direct ask that was refused before payment. While the own miner is unregistered, every funded storm and news ask is paid to miners that scored 0/5 and 0/3. The fix: make these intents fall back to quote-only and remember the 404.
- **R5-07 (high, human, 2.0).** Staples are still missed: Kano maize (91.1) is not in the top 8, Ludhiana wheat is 7th, Rosario mustard is 5th in summer, and sunflower is 1st at Ames 400 ha. The fix is the regional prior, which needs the owner's yes.
- **R5-10 (medium, human, 2.25).** There has been no paid run since the redeploy: escrow, `rawAqi` and the direct ask are untested with real payment. There is no hosted deployment.
- **R5-09 (medium, human, 2.0).** Field-photo diagnosis gets 3 of 26 right (documented, not re-measured).
- **R5-05 (low, code, 0.5).** The x402 client signs only for eip155:11155111. Add Base Sepolia behind a flag.
- **R5-06 (low, code, 0.25).** `rawAqi` misses "AQI: 158", "US AQI is 72", "AQI=95" and "air quality index of 120".
- **R5-08 (low, code, 0).** The `sell.ts:265` wording ("ranked by ocean freight…") contradicts `netback.ts:654` (import share first).

## 5. Miner scorecard summary

| Verdict | Intents |
|---|---|
| PAY | CURRENCY_EXCHANGE_CONVERT (top score 1, 5/5 usable) |
| PROBE | WEATHER_CHECK_TEMPERATURE (now unranked), WEATHER_FORECAST_GENERAL, SHIP_RATE_ETA_GENERAL, SHIPMENT_DELAY_RISK_GENERAL |
| SKIP_PAID | AIR_QUALITY_INDEX_GENERAL, CHAT_COMPLETION_GENERAL, LIVE_PORT_CONGESTION_GENERAL, NEWS_SEARCH_GENERAL, RESEARCH_QUERY_GENERAL, SATELLITE_IMAGERY_ANALYSIS_GENERAL, STORM_ALERT_GENERAL, WEB_SEARCH_GENERAL |
| NO_SUPPLY | LAND_WATER_CHECK, SEASONAL_CLIMATE_NORMAL, SOIL_PROPERTY_LOOKUP, TRADE_FLOW_IMPORTS, WEATHER_DAILY_DETAIL, WEATHER_HISTORY_DAILY |

- The AQI SKIP_PAID verdict comes from the old ledger. With `rawAqi`, 3 of those 5 paid answers would now pass.
- The other ~30 rejections are miner faults.
- The no-supply intents are a network fault.
- Every leading miner on the skipped intents is below the 24/35 quality minimum.

## 6. Plan

**Code** (about +2.25): R5-02 (1.0), R5-01 (0.5), R5-03 (0.5), R5-04 (0.5), R5-05 (0.5), R5-06 (0.25), R5-08 (0).

**Needs a human:**

| Id | Pts | Item |
|---|---:|---|
| R4-14 | 24 | A buyer, a price, outside users |
| R4-13 | 17 | Posts, the tutorial, a developer invitation |
| R5-10 | 2.25 | An escrow-paid `cycle` with the evidence exported |
| R5-07 | 2.0 | Approve the regional prior |
| R5-09 | 2.0 | Photo model decision |
| R4-08 | 1.0 | Turn off Netlify protection and register the miner |
| R4-12 | 1.0 | Video and judge access |
| R4-05 | 1.0 | A paid answer that drives an alert or verdict |
| R4-09 | 0.5 | Re-send the proposals or drop the claim |

## 7. Not verified, and housekeeping

- **Not verified:**
  - The Netlify miner site: TLS verification failed from the sandbox. The handlers were tested in process instead.
  - R4-11.
  - Photo accuracy.
  - G6.
  - The `evalpool/` work was not scored under `evaluators.md`.
- SoilGrids timed out or had no data for Kano, Dnipro and Rosario, so the soil factors were left out of those plans.
- Runs used an empty `PRIVATE_KEY`, `MAX_SPEND_USD=0`, a scratch DB and a scratch normals cache. Nothing was spent, signed or sent. All scratch files were deleted.

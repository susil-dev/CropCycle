# CropCycle: rubric score, round 4 (2026-11-30)

Judge: the `hackathon-scorer` agent, using `scoring/rubrics/apps.md` and `miners.md`. Full findings with repros, files and acceptance checks are in [`findings.json`](findings.json); the miner scorecard is in [`miners.md`](miners.md). The scorer could not write this file itself, so it was assembled from the scorer's report.

**44.5 / 100** (R3: 41). Technical **25 / 35**: the 24 minimum is met for the first time. Winning needs 70.

## 1. Score

| Criterion | Max | R3 | R4 | Justification |
|---|---:|---:|---:|---|
| A1 Technical quality and mainnet readiness | 35 | 23 | **25** | The payment path ran for real: 55 x402 asks settled on chain, and the cap held. The SSRF bypass is fixed. `cycle` follows the plan. An unreachable node falls back cleanly. 217 tests pass and typecheck is clean. Crop ranking is still wrong in some real seasons (R4-04). |
| A2 Commercial viability | 25 | 10 | **10** | No buyer, no price, and no paid answer changed a recommendation. |
| A3 Independent adoption | 10 | 0 | **0** | No outside users. |
| A4 Telegraph integration | 5 | 2 | **3** | 21 paid answers were used, and a signal was verified on the live node. Paid air-quality answers are thrown away by the parser (R4-02). The proposals are stranded (R4-09). |
| A5 Reproducibility / proof | 5 | 3 | **3.5** | Receipts can now be verified by a stranger. There is no video, and the repo is private. |
| A6 Growth | 20 | 3 | **3** | Nothing has been published. |

## 2. Gates

| Gate | Status |
|---|---|
| G2 genuine evidence | **Pass.** Signal `0x822f…25e0` resolves on the node with the app's wallet, intent and tx. Tx `0x024d…d70d` is on Sepolia, block 12134012, a $0.01 USDC transfer. The Merkle proof returns 404 since the epoch reset. |
| G5 accurate claims | **Fail, fixable by editing docs (R4-01).** EVIDENCE says the 5 proposals are "awaiting approval", but they went to the retired Diamond. EVIDENCE says 201 tests; the suite has 217. TUTORIAL says x402 works on Ethereum Sepolia without escrow, but x402 there is now offered only on Base Sepolia and Solana. The app prints "0 of 22 paid answers usable" when only 7 were paid. |
| G7 paid purchase used for a task | **Weak pass.** Paid weather answers became daily records and degree-day counts. No paid answer changed a recommendation (R4-05). |

## 3. Miners: why 34 of 55 paid answers were rejected

| Fault | Count | Examples |
|---|---:|---|
| App | ~3 | Rows 107 and 152: the paid AQI answers 158 and 50 match the free fallback seconds later, but were refused as "raw" (`src/telegraph.ts:326`, R4-02). Row 154: chat text was under `answer`, not `reply` (R4-10). |
| Miner | ~31 | A global cyclone feed regardless of location; a Hacker News post as an onion price; Crossref metadata as web search. |
| Network | – | 6 intents the app asks have no supply at all (`NO_SUPPLY`). The app asks them quote-only and has never paid for them. |

The routing verdicts are in `miners.md`: `PAY` WEATHER_CHECK_TEMPERATURE; `SKIP_PAID` for 8 intents; `PROBE` for the rest.

## 4. Plan

**Code** (`codebase-updater`; worth about +5, bringing the total to about 49–50):

| Id | Pts | Fix |
|---|---:|---|
| R4-02 | 1.5 | Accept raw AQI answers: read `aqi` or parse "AQI … N", then apply the existing 0–500 check. |
| R4-04 | 1.5 | Lentil and chickpea temperature optimum about 25–27 °C. Penalise potato, onion and vegetables on rain-fed farms over 200 ha. Add calendar tests for Rosario in December and Kano in June. |
| R4-01 | 1.0 | Correct the stale claims under G5. |
| R4-03, R4-06, R4-07 | 0.5 each | Correct the paid counts in routing notes; say when every market nets the same; fix the x402 network and its error message. |
| R4-10 | 0.25 | Accept `answer` as an alias of `reply`. |

**Needs a human:**

| Id | Pts | Item |
|---|---:|---|
| R4-14 | 25 | A buyer conversation, a price, outside users |
| R4-13 | 17 | Public posts, the tutorial shared, a developer invitation |
| R4-12 | 1.5 | Demo video, judge access to the repo, star the bounties repo |
| R4-05 | 1.0 | Make one paid intent decide an outcome (a product choice) |
| R4-08 | 0.5 | Register the app's own miner |
| R4-09 | 0.5 | Re-send the proposals to the new Diamond (needs a MACHINA bond) |

## 5. Not verified, and housekeeping
- **R4-11 (not verified):** STATUS.md says a paid escrow ask was verified on 2026-11-30. The node shows one $0.01 escrow charge, but there is no matching ledger row.
- The tx receipt status could not be read, because the free RPCs return no receipt.
- New inputs run: Rosario (400 ha), Bursa (irrigated) and Kano plans; a Rosario soybean sell; an unreachable node; a bad latitude. All used a scratchpad DB with paying disabled. Nothing was spent or sent. The judge DB and the cache files the runs created were deleted.
- Other uncommitted work was going on in `apps/cropcycle` during this round, so line references may drift.

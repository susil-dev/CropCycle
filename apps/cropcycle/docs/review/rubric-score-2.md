# CropCycle: independent rubric score (review 2)

Reviewer: the same independent, strict judge as review 1, using the same rubric (`docs/research/anjoman-findings.md` §2.2-2.7) and the same method: verify by running. Date: 2026-11-12, about 11:00-11:40 UTC.
I did not take the team's change log (`docs/DECISIONS.md` §7, `docs/SUBMISSION.md`) on trust. Each round-1 defect was re-run, mostly with the same commands, on judge databases (`data/judge2*.db`, now deleted). The wallet is still unfunded, and that is scored as it is.

## 1. Score

| Criterion | Max | R1 | **R2** | One-line justification |
|---|---:|---:|---:|---|
| Technical quality and mainnet readiness | 35 | 19 | **22** | Real fixes to the spend cap, CSRF, dates, DB locking, latency, wheat phenology, the land check and the sell model; 191 tests pass. But there is still no settled payment, and the new scoring makes Berseem the top crop for Iowa corn-belt planting. |
| Commercial viability | 25 | 8 | **10** | SUBMISSION.md now names buyer hypotheses, per-season unit economics and production gaps. There is still no buyer conversation, no price point and no reason to pay Telegraph over the free sources, and the mission's corn grower gets a wrong plan. |
| Genuine independent adoption and retention | 10 | 0 | **0** | Unchanged: no users. |
| Telegraph integration and usage quality | 5 | 2 | **2** | Unchanged: the design is correct and the 199 evaluation rows are eligible, but there are 0 paid asks and 0 receipts. |
| Reproducibility, demo/tutorial, proof | 5 | 2 | **3** | A plan now takes 25-33 s instead of 4-8 min, bad inputs give clear errors and the docs were corrected. There is still no video, no public repo and no receipt to verify. |
| Organic growth, education, activation | 20 | 3 | **3** | Post drafts exist in SUBMISSION.md, but nothing has been published. |
| **Total** | 100 | 34 | **40** | **+6** |

### Hard requirements

| Requirement | Status |
|---|---|
| 70/100 | Not met (40). |
| Technical minimum 24/35 | Not met (22). |
| One autonomous paid M2M purchase through Telegraph | **Not met.** The wallet has not changed. Every run still ends with "escrow refused (insufficient escrow…) → x402 402 → fallback". |
| Something working | Met. |
| Real integration with evidence | Partly met (free quotes and eligible evaluation rows only). |
| Repeatable results, reasonable error cases | Met for most inputs. |
| Safe handling | Mostly met now. The cap is concurrency-safe and cross-site POSTs are refused. The photo-URL SSRF remains. |
| Accurate claims | Met. EVIDENCE and SUBMISSION mark unpaid items as "[you]" and do not claim payment. |
| Bounties-repo star, video, public summary, public links | Not done, and not verifiable here. |

## 2. Round-1 defects: status

| # | Round-1 defect | Status | What I saw in round 2 |
|---|---|---|---|
| S1 | Spend cap overrun under concurrency | **Fixed** | Same fake-node probe (8 parallel asks, cap $0.02): `fulfilled: 2 payments: 2 spentUsd: 0.02`. The price is reserved synchronously (`telegraph.ts:186-197`). |
| S2 | Cross-site / DNS-rebinding requests can spend | **Fixed** | Tested on my own server (port 8813). `text/plain` with a foreign Origin → 403. `text/plain` with no Origin → 415. Foreign Host → 403, on GET too. Foreign Origin with JSON → 403. `Origin: null` → 403. `Sec-Fetch-Site: cross-site` → 403. OPTIONS → 405, with no CORS headers granted (`server.ts:215-237`). |
| S3 | Photo URL SSRF; redirects followed | **Not fixed** | `POST /api/farms/1/photo {"image_url":"https://127.0.0.1:8813/api/status"}` → the server still fetches it. `src/vision/image.ts:17` is unchanged. |
| S4 | Sticky "not paying"; the cap is a process-lifetime cap | **Partly fixed** | "Unfunded" now clears after 60 s (`gateway.ts:65-73`). The cap still holds for the life of the server, now documented, so a long-running server stops paying for good once it has spent $1. |
| W1 | Wheat at day 23 shown as "stem elongation", harvest February | **Fixed** | `farm sow 1 wheat 2026-10-20; daily 1` → `Tillering`, 569 GDD, harvest 2027-04-08 on climate normals. That is plausible for Ludhiana. When weather data is thin, it now prints "UNRELIABLE … 4 % of days have weather" instead of a stage. |
| W2 | Berseem recommended for Kansas in November | **Fixed for Kansas, but see N1** | Kansas, 12 Nov: nothing viable ("too cold"). Kansas from 2027-09-25: barley 41, wheat 33, and berseem rejected for winter-kill. |
| W3 | Ties broken alphabetically; scores saturate; soybean 18th at Sorriso | **Partly fixed** | Ties are now named as ties ("score the same within the model's precision"). Sorriso: maize 98.7, pearl millet, okra, chili, sorghum, tomato, cotton, garlic; soybean 84.8 is still outside the top 8. Can Tho (Mekong): 8 crops tie at 95, and rice (90.5) is not in the top 8. |
| W4 | A negated caption becomes a confident diagnosis | **Fixed (minor residue)** | Same probe: now `status: uncertain`, with no remedy. Residue: the only candidate offered for "healthy … no signs of late blight" is "Tomato yellow leaf curl virus 0.4", and the leaf is still not reported as healthy. |
| W5 | Soy markets leave out China | **Fixed** | `sell 6 soybean 1500000` → China (Shanghai) first, then Egypt, Japan, Mexico, Durban, ranked by UN Comtrade import share. |
| W6 | No inland haul; FOB price used as a destination price | **Fixed** | Inland haul Sorriso→Santos 0.066 USD/kg (≈66 USD/t), subtracted from every option. The benchmark is labelled "FOB-parity" and ocean freight is no longer subtracted from it. |
| W7 | Over-alerting in the tropical wet season; two storm formulas | **Not re-verified** | The Sorriso plan showed no storm alert this time, but that depends on the forecast. I did not check whether the two formulas were unified. |
| W8 | Impossible sowing dates accepted | **Fixed** | CLI and API refuse 2026-02-30, 2026-13-45, 2026-02-31, 2030-01-01, 1800-01-01 and numeric dates. Tomorrow is accepted (one day of slack for time zones). |
| W9 | Invalid season start silently replaced by today; 1900 "retry in a few minutes" | **Fixed** | `garbage`, `2026-02-30` and `2026-99-99` → clear errors. 1900, 2099 and 2026-10-01 → "accepts at most 30 days back / 365 days ahead". |
| W10 | Unknown irrigation favours thirsty crops in the dry season | **Not fixed** | Acknowledged by the team as a known weakness. Not re-run. |
| W11 | Photo self-check lists unrelated crops | **Fixed** | It now asks which crop the photo shows. |
| W12 | A plan for the open ocean | **Partly fixed** | Pacific 0,-140 → "Not farmland: … 0 m in the elevation model". But an inland lake is planted: see N2. |
| R1 | `database is locked` | **Fixed** | 27 plans ran concurrently on DB copies, and several CLI processes shared `judge2.db`, with no lock errors (`busy_timeout 15000`, `db.ts:20`). |
| R2 | Plans take 4-8 min when SoilGrids is slow | **Fixed** | 25-33 s per plan. SoilGrids was down during my test (curl timed out at 30 s), so soil was left out and the plan said so. |
| R3 | Daily job compared a UTC date with a farm-local date | **Fixed (by reading the code)** | `server.ts:262-265` uses `farmLocalDate(farm)`. I did not run it over a day boundary. |
| R4 | 500s for bad `limit` and unknown signal; empty lat/lon became 0,0 | **Partly fixed** | Empty, null and boolean lat → 400. Still 500: `GET /api/ledger?limit=abc` → `datatype mismatch` (`server.ts:156`), and `GET /api/signal/0xdeadbeef` → 500 (`server.ts:166`). `lat:"0x10"` is accepted as 16. |
| R5 | CLI `farm add` validated nothing | **Mostly fixed** | `--area abc`, `--area -5` and country `Nigeria` are refused. Country `XX` is still accepted. |
| R6 | `cycle` ignores the plan's advice | **Not re-verified** | I did not run `cycle`. |
| D1-D8 | Docs that did not match behaviour | **Mostly fixed** | Native modules, the funding banner, cap wording and the timestamped `evidence` export are corrected. SUBMISSION.md claims "160+ tests" (the actual count is 191, which is fine). |

## 3. New defects (most severe first)

**N1. Regression: Iowa corn-belt planting is now ranked Berseem, Potato, Onion; maize and soybean are outside the top 8.** (Wrong output)
- Repro: `farm demo`, then `plan 2 --start 2027-04-25` (Ames, Iowa, rain-fed, previous crop maize). Summary: "Berseem clover (Egyptian clover) (92.4), Potato (92) and Onion (91.9) score the same…; next: Mustard, Cabbage". Soybean 66.7, wheat 60.7 and maize 58.2 are all "ranked below the top 8".
- This is the one buyer the mission names for this app (corn growers), at peak corn and soy planting, and the app recommends an Egyptian forage clover. Berseem also tops Nakuru (91). It wins wherever its wide ECOCROP ranges have midpoints near the local means.
- Likely cause: the new `centred()` scoring (`src/engine/cropScore.ts:110-123`, `OPT_EDGE_SCORE` at line 64). It rewards crops whose optimal-range midpoint matches the season mean and rain. Maize's midpoints (25.5 °C, 900 mm) sit above an Iowa summer, while berseem's (21.5 °C, 675 mm) fit. Cycle rain is also compared against ranges that are closer to annual. The fix for "everything scores 100" introduced this.
- Should: keep an in-range plateau, add a regional crop-calendar or yield prior, and add a regression test such as "Iowa late April → maize or soybean in the top 3". Do the same for Punjab November (wheat), Mekong November (rice) and Mato Grosso November (soybean).

**N2. The land check passes inland water: a farm in Lake Victoria gets a plan.** (Wrong output)
- Repro: `farm add "Lake Victoria" -1.0 33.0 TZ TZS --location "Lake Victoria"`, then `plan <id>` → "For Lake Victoria … Field pea (92.1) and Carrot (92) score the same…".
- Cause: "not farmland" is decided only when all five elevation points are exactly 0 m (sea level) and soil is missing (`src/fallback/weather.ts:182`, `src/stages/plan.ts:92`). The lake surface is at about 1,134 m. The same check will pass the Caspian Sea (−28 m), large reservoirs and the Great Lakes.
- Should: use a land/water mask (for example the Open-Meteo `land_sea`/`water` fields, or Natural Earth lakes), not elevation = 0.

**N3. The rice-delta and soy-belt cases still rank the region's main crop low.** (Wrong output)
- Can Tho, Mekong Delta, irrigated, previous rice, 12 Nov: eight crops tie at 95 (soybean, cowpea, groundnut, pigeon pea, sunflower, mung bean, okra, sesame), and rice (90.5) is not shown. The winter-spring rice crop is sown in Nov-Dec there.
- Sorriso: soybean is 84.8 and not shown (see W3).
- Same root cause as N1. There is no factor for what is actually grown or marketable.

**N4. Uploaded files are written to disk before they are checked.** (Robustness)
- `POST /api/farms/1/photo` with `Content-Type: image/jpeg` and README.md as the body → saved as `data/uploads/farm1-<ts>.jpg`, then reported as "unsupported image format". Every failed upload stays on disk (`server.ts:139-143`), up to 12 MB each.
- Should: sniff the magic bytes first (`vision/image.ts` already has `sniffMime`) and delete on failure.

**N5. Fragile under load on free Open-Meteo: HTTP 429 turns into "no recommendation".** (Robustness, scale)
- With about 25 plans in quick succession, Open-Meteo returned `429 Minutely API request limit exceeded`. Plans for Bishoftu, Pergamino, Canterbury, Salinas and Poltava-September answered "the climate archive has no data for this place and season start … retry". The daily stage reported "UNRELIABLE … 4 % of days".
- The behaviour is honest, but the message misstates the cause (it is a rate limit, not missing data). It also shows that an adviser running hundreds of farms (the buyer in SUBMISSION.md) would exceed the free tier every morning. That buyer story needs a paid or cached climate source, or Telegraph intents for normals and history.

**N6. Minor API leftovers.** `GET /api/ledger?limit=abc` → 500 (`server.ts:156`). Unknown signal → 500 instead of 404 (`server.ts:166`). `lat:"0x10"` is accepted as 16 (`server.ts:59`). The CLI accepts country `XX`.

## 4. Prioritised improvements

### Doable now in code/docs (agent)

| # | Item | Criterion | Points |
|---|---|---|---:|
| 1 | Fix the N1 and N3 ranking regression. Restore the in-range plateau, add a regional-calendar or yield×price prior, and add golden tests for Iowa-April (maize/soy), Punjab-Nov (wheat), Mekong-Nov (rice), Mato Grosso-Nov (soy) and Kansas-Sept (wheat). | Tech, Commercial | +3 to +4 |
| 2 | Re-centre the pitch on one mission example build, for example a corn yield forecast against USDA NASS using the GDD engine the app already has. Name the essential paid intents and explain why they cannot be replaced by the free sources. | Commercial | +4 to +6 (with #9) |
| 3 | Land/water mask instead of the elevation = 0 test (N2). | Tech | +0.5 |
| 4 | SSRF guard on photo URLs: no private or loopback IPs, no redirects. Check uploads before saving (N4). 4xx for bad `limit` or unknown signal. | Tech | +0.5 to +1 |
| 5 | Handle 429s distinctly: back off, cache normals per location and month, and say "rate-limited" rather than "no data" (N5). | Tech, Repro | +0.5 |
| 6 | Make the spend cap a rolling daily cap for the server instead of a lifetime cap (S4). | Tech | +0.5 |

### Needs a human

| # | Item | Criterion | Points |
|---|---|---|---:|
| 7 | Fund the wallet and run `cycle` on 2-3 farms. Record `signal_hash`, `receipt_hash`, the epoch and the Merkle proof in EVIDENCE.md. This is the eligibility gate. | Hard requirement, Tech, Integration, Repro | gate, plus about +6 |
| 8 | Make the repo public, star the bounties repo, and record the 2-5 min video (the script is already in SUBMISSION.md). | Repro, Growth | +6 |
| 9 | Publish the three drafted updates on separate dates (tag `@Telegraphprotoc`, disclose the prize), and invite developers to reproduce a paid request. | Growth | +5 to +7 |
| 10 | Get one outside developer to reproduce a paid request. Have 2-3 farmers or advisers try a plan and record what they say, and hold at least one buyer conversation. | Adoption, Growth, Commercial | +4 to +8 |

Realistic outlook: about 60-65 if items 1-9 are done well. Reaching 70 still needs item 10 (real outside use and a buyer signal).

## 5. Not verified, and housekeeping

- Not verified this round: the paid path end to end (unfunded); W7 storm-formula unification; R6 `cycle` behaviour; the daily job across a date boundary (checked in code only); soil effects on ranking (SoilGrids was down for the whole session); sells for Can Tho, Ethiopia, Pergamino and Salinas (the session ended before they finished).
- The round-2 session was interrupted once. I re-ran only the Punjab plan, Punjab daily and the Punjab sells to confirm W1, R2 and W6 before writing this.
- A server that I did not start (PID started 16:17 IST, port 8812, using a deleted `data/guard.db`, probably left over from the team's own guard testing) was still running. My first API probes went to it by mistake. It was writing to a deleted file, so no team data was touched. I left it running; the team may want to stop it.
- Cleaned up: all `data/judge2*.db*` files, the one file I uploaded (`data/uploads/farm1-1794481765266.jpg`) and the then-empty `data/uploads` folder. I stopped my own server on port 8813. No other project file was changed.

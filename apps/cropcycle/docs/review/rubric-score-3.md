# CropCycle: independent rubric score (review 3)

Reviewer: the same independent, strict judge, with the same rubric and the same verify-by-running method. This was an economical round. I re-ran each round-2 defect, then planned 5 new farms at their real sowing season (Regina in Saskatchewan, Kano in Nigeria, Dubbo in New South Wales, Chartres in France, and Bauchi in Nigeria with irrigation unknown). Runs used `data/judge3*.db`, now deleted. The wallet is unchanged and unfunded.

`npm test`: 201 pass, 0 fail. `tsc --noEmit`: clean.

## 1. Score

| Criterion | Max | R1 | R2 | **R3** | Justification |
|---|---:|---:|---:|---:|---|
| Technical quality and mainnet readiness | 35 | 19 | 22 | **23** | The round-2 robustness and security items are mostly fixed: land/water check, 429 handling, uploads, 4xx errors, ISO codes, daily cap, SSRF on most forms. Crop ranking is still wrong in several real seasons, there is an SSRF bypass, and the payment path has still never run. |
| Commercial viability | 25 | 8 | 10 | **10** | Unchanged. No buyer conversation, no price, and the paid intents are not essential to the decisions. |
| Genuine independent adoption | 10 | 0 | 0 | **0** | No users. |
| Telegraph integration quality | 5 | 2 | 2 | **2** | 0 paid asks. |
| Reproducibility / demo / proof | 5 | 2 | 3 | **3** | Plans take 6-24 s, and errors are clear. Still no video, repo or receipt. |
| Organic growth, education, activation | 20 | 3 | 3 | **3** | Nothing has been published. |
| **Total** | 100 | 34 | 40 | **41** | **+1 vs R2, +7 vs R1** |

### Hard requirements

| Requirement | Status |
|---|---|
| 70/100 | Not met (41). |
| Technical minimum 24/35 | Not met (23). |
| One autonomous paid M2M purchase | **Not met.** Every run still ends in escrow/x402 402, then the free fallback. |
| Working app; repeatable results; accurate claims | Met. |
| Safe handling | Mostly met (see the SSRF bypass, N1). |
| Bounties star, video, public summary and links | Not done. |

## 2. Round-2 defects: status

| Defect | Status | What I saw |
|---|---|---|
| Iowa late-April regression (Berseem first) | **Partly fixed** | `plan 2 --start 2027-04-25` (demo farm: rain-fed, 120 ha, previous maize): Potato 96, Sunflower 94.8, Soybean 93.6, Sesame, Chickpea, Common bean, Cowpea, Chili. Berseem is gone and soybean is 3rd. Maize is 86.2 and outside the top 8 (continuous-corn penalty, as the team says). The team's claimed "sunflower, soybean, maize" is not what the live plan gives. Their calendar test uses 50 ha and no soil or air data, not the demo farm. Potato first on a 120 ha corn-belt farm is still wrong. |
| Can Tho (rice ranked low) | **Partly fixed** | The team's test covers 1 July only. Live, 12 Nov, irrigated, previous rice: 8 crops tie at 96.2, including chickpea, lentil, cotton and garlic. Rice is 91.7 and outside the top 8. The winter-spring rice crop is sown in Nov-Dec there, and rice after rice is the norm in the delta. |
| Sorriso (soybean ranked low) | **Partly fixed** | Live, 12 Nov, previous soybean, rain-fed: "Rice (paddy) 98.5 and Maize 98.1 tie", then pearl millet, sorghum, cassava. Soybean (81.8) is outside the top 8. Their test passes only for 15 Oct after maize. "Paddy" rice ranked first on a declared rain-fed Cerrado farm is new and misleading (N3). |
| Lake Victoria passes the land check | **Fixed** | "Not farmland: … soil moisture exactly 0". No false positives: Sahara points read 0.01-0.05. |
| 429 reported as "no data" | **Fixed (code read, not load-tested)** | `RateLimitedError` and Retry-After handling (`fallback/weather.ts:20-40`). Normals are cached on disk. |
| Photo-URL SSRF | **Partly fixed** | Refused (400): `127.0.0.1`, `10.0.0.1`, `localhost`, decimal `2130706433`, `127.0.0.1.nip.io`. **Bypass:** `https://[::ffff:127.0.0.1]:8814/x` is fetched (see N1). |
| Non-image upload saved before checking | **Fixed** | README sent as `image/jpeg` → 415. Nothing is written to `data/uploads`. |
| 500s for `limit=abc` and unknown signal | **Fixed** | 400 "limit must be a whole number from 1 to 500"; 404 "the node has no signal". |
| `lat:"0x10"`, country `XX` | **Partly fixed** | The API refuses both. The CLI refuses `XX` and currency `ABC`, but `farm add "Bad lat" 0x10 10 NG NGN` still stores lat 16 (`cli.ts:264-275`). |
| Spend cap lasted the server's whole life | **Fixed (code read)** | The cap resets per UTC day (`telegraph.ts:98-100,189-191`; `gateway.ts:70`). |
| W10: unknown irrigation in the dry season | **Fixed** | Bauchi, 12 Nov, irrigation unknown: "If you cannot irrigate: no crop suits… If you can irrigate: Chickpea, Chili, Garlic." |
| R6: `cycle` ignores the plan's advice | **Not fixed** | `cli.ts:150-158` still sows `main[0]` "today" (UTC date). It ignores a delayed sow window and the "not advisable" alert, and does not record the previous crop. This is the command the paid demo will use. |
| W7: storm formulas | Not re-checked. | |

## 3. New defects (most severe first)

**N1. SSRF bypass through the IPv4-mapped IPv6 hex form.** (Security)
- Repro: `POST /api/farms/1/photo {"image_url":"https://[::ffff:127.0.0.1]:8814/x"}` → the server attempts the fetch; it failed only because the target spoke http. WHATWG `URL` normalises the host to `[::ffff:7f00:1]`, and `isPublicIp` matches only the dotted form `^::ffff:\d+\.\d+\.\d+\.\d+$` (`src/vision/image.ts:96`), so the hex form passes as public. The same applies to `[::ffff:a9fe:a9fe]` (cloud metadata) and NAT64 `64:ff9b::/96`.
- Fix: parse the address into bytes (or use `net.BlockList`) and reject mapped and NAT64 ranges in any notation.

**N2. Vegetables top large dryland farms; the farm-scale factor is too weak.** (Wrong output)
- Regina, Saskatchewan, 800 ha, rain-fed, after wheat, `--start 2027-05-05`: "best fit is Onion (93.7), followed by Cabbage (83.3) and Canola (82.8)". Wheat is 71.8 and outside the top 8.
- Dubbo, NSW, 1,500 ha, rain-fed, 10 May: Barley 95, **Onion 89.5**, Wheat 84.9.
- Onion's farm_scale score is 0.4, but the factor carries only 7 % weight (`src/engine/cropScore.ts:30,77-79,641`), so it costs about 4 points.
- Fix: for horticulture on large rain-fed farms, apply a hard limit or a much larger weight. At a minimum, never let a rain-fed vegetable top a farm over a few hundred hectares.

**N3. "Rice (paddy)" ranked first on a declared rain-fed farm.** (Wrong output)
- Sorriso (above): rice tops a rain-fed 500 ha soy farm. Its water score is 0.9 at 989 mm, and the paddy-flooding requirement is never checked. The round-2 change "paddy rice no longer marked down for wet-season rain" applies even when the farm is declared rain-fed.
- Fix: on rain-fed farms, require an upland-rice variant or apply a water-control penalty.

**N4. A cool-season pulse ties for first in the Sudan-savanna rainy season.** (Wrong output)
- Kano, 10 June, rain-fed: an 8-way tie at about 96 (okra, pigeon pea, sesame, cowpea, soybean, **lentil**, sweet potato, chili). Sorghum (87.3) and maize (91.1), the region's staples, are below the top 8.
- Lentil scores temperature 0.98 at a 26 °C season mean, because the rule data gives lentil an optimum of 15-29 °C (`src/data/crops.json`, lentil).
- Same pattern at Can Tho, where chickpea and lentil tie at the top. Climate-only scoring still cannot separate tropical lists. The team says so, but the outputs are what a farmer sees.

**N5. Punjab's main rabi crop is not shown.** (Wrong output, carried over)
- `plan 1` (Ludhiana, 12 Nov, irrigated, after rice): Field pea, Onion, Potato, Carrot, Lentil, Mustard. Wheat, about 80 % of the rabi area there, is not in the top 6.
- The calendar test only asserts that one of {wheat, mustard, chickpea, potato} is in the top 5 (`test/plan.test.ts:489-493`), so it passes without wheat.

## 4. Prioritised improvements

### Doable now (code/docs)

| # | Item | Criterion | Points |
|---|---|---|---:|
| 1 | Add a regional prior (published crop calendars or FAOSTAT area share per country/region and month) as a scored factor. Make the calendar tests use the live demo-farm settings and assert the main crop, e.g. "wheat in Ludhiana's top 3", "rice in Can Tho Nov", "soy in Sorriso Nov", "maize or soy first in Ames". This fixes N2-N5 together. | Tech, Commercial | +2 to +3 |
| 2 | Make `cycle` respect the plan: refuse when "not advisable", sow at the window's start date, use the farm-local date, record the previous crop (R6). | Tech | +0.5 |
| 3 | Fix the SSRF IP parsing for mapped and NAT64 ranges (N1). Make the CLI's `farm add` use the same strict decimal parser as the API. | Tech | +0.5 |
| 4 | Pick one mission example build with a named buyer, and make one paid intent essential to its decision. | Commercial | +4 to +6 (with #6-#9) |

### Needs a human

| # | Item | Criterion | Points |
|---|---|---|---:|
| 5 | Fund the wallet, run a paid `cycle`, and record receipts, signal hashes and the Merkle proof. This is the eligibility gate. | Gate, Tech, Integration, Repro | gate, plus about +6 |
| 6 | Make the repo public, star the bounties repo, and record the video. | Repro, Growth | +6 |
| 7 | Post the three drafted updates on separate dates. | Growth | +5 to +7 |
| 8 | Get one outside developer to reproduce a paid request. | Growth, Adoption | +2 to +4 |
| 9 | Get 2-3 farmers or advisers to try it, and hold one buyer conversation. | Adoption, Commercial | +3 to +5 |

Outlook is unchanged: about 60-65 with items 1-7, and 70 needs items 8-9.

## 5. Not verified, and housekeeping

- Not verified: the paid flow (unfunded); 429 behaviour under real load; the daily cap across a UTC midnight (both checked by reading the code only); W7 storm formulas; any sell runs this round.
- The judge server on port 8814 that answered my probes was started from my earlier (interrupted) round-3 session, pid 2071908. It is now stopped.
- The stray server noted in round 2 (port 8812, a deleted `guard.db`) is not mine; I left it running.
- Deleted: `data/judge3*.db*` and `data/cache/` (created by these runs; it did not exist before). Nothing was written to `data/uploads`. No other project file was changed.

# CropCycle: independent rubric score (review 1)

Reviewer: independent judge, strict mode. Date: 2026-11-12 (about 11:00 IST / 05:40 UTC).
Track: Apps & Agents, Mission 06 Resources & Agriculture. Rubric: `docs/research/anjoman-findings.md` section 2.2-2.7.
Everything below was run on separate judge databases (`data/judge*.db`, deleted afterwards). No wallet was funded, nothing was uploaded, no transaction was sent. `.env` was not read.

## 1. Score

| Criterion | Max | Score | One-line justification |
|---|---:|---:|---|
| Technical quality and mainnet readiness | 35 | **19** | Clean, well-documented, tested code with honest fallbacks; but no payment has ever settled, the payment client is untested, the spend cap can be overrun, the spending API has no CSRF protection, and several outputs are agronomically or economically wrong. |
| Commercial viability | 25 | **8** | No named buyer, no price, no customer; most of the value comes from free APIs, so the reason to pay Telegraph is weak; it does not match any of the mission's nine example builds or its three named buyers closely. |
| Genuine independent adoption and retention | 10 | **0** | No users, no third-party use, no integrations. |
| Telegraph network integration and usage quality | 5 | **2** | Correct quote/escrow/x402/field_status design and 199 accepted evaluation rows; but 0 paid asks, and the decision-critical inputs never come from Telegraph. |
| Reproducibility, demo/tutorial, verifiable proof | 5 | **2** | README and tutorial work from a clean start; no demo video, no public repo, no receipt to verify, and a plan can take 4-6 minutes. |
| Organic growth, education, developer activation | 20 | **3** | A good local tutorial and honest limitations, but nothing is public: no repo, no posts, no independent developer. |
| **Total** | **100** | **34** | |

### Hard requirements, today

| Requirement | Status |
|---|---|
| 70/100 to win | **Not met** (34). |
| Technical minimum 24/35 | **Not met** (19). |
| At least one genuinely autonomous paid machine-to-machine purchase through Telegraph | **Not met.** Ledger: 97 rows in the team DB, 0 paid (`mode`: 51 fallback, 46 unavailable). Wallet `0x87ec…AbaFd`: 0 ETH, 0 USDC, 0 escrow (`wallet status`). Every run I made also ended in "escrow refused … paying by x402 instead" then 402. |
| Something working | Met (CLI, API, dashboard all run). |
| Real Telegraph integration with genuine evidence | Partly: real free quotes and real evalpool uploads (verified on the node), but no request, receipt or accounting record of a purchase. |
| Repeatable results, reasonable error cases | Mostly met for the CLI; several error cases are silently accepted (see defects). |
| Safe handling (permissions, spending limits, errors, keys) | Partly: key handling is sound; the spend cap is not concurrency-safe and the spending API accepts cross-site requests. |
| Accurate claims | Mostly met (EVIDENCE.md is admirably honest about 0 paid asks); a few claims are wrong (see "docs do not match behaviour"). |
| Star the bounties repo | Not verifiable from here; no evidence in the repo. |
| Submission package (2-5 min video, public summary, showcase permission, public links) | None of it exists yet. |

## 2. Per criterion

### 2.1 Technical quality and mainnet readiness: 19/35

**What I ran**
- `npm test`: 151 pass, 0 fail (4 s). `npx tsc --noEmit`: clean.
- `farm demo`, `plan 1` on a fresh DB: works, 4 min 20 s wall time (SoilGrids timed out from Node; curl to the same URL answered in 3-8 s).
- Added 8 farms of my own and planned them: Sorriso (Mato Grosso, BR, tropical wet, southern hemisphere), Mildura (VIC, AU, arid, southern hemisphere, rain-fed), Tromsø (NO, 69.6 N), Kumasi (GH, humid tropics), Hays (Kansas, US, winter-wheat belt), the Pacific at 0,-140, the North Pole, and 10 N 10 E via the API. Plus `--start` 1900-01-01, 2099-06-01, 2026-02-30, `garbage`, Iowa 2027-04-25, Kansas 2027-10-01.
- `farm sow`, `daily` (Punjab wheat sown 2026-10-20, Sorriso soybean), `photo` on all 6 fixtures and bad files, `sell` (Punjab wheat 14 t, Punjab tomato 10 t, Sorriso soybean 1,500 t, edge quantities), node unreachable (`TELEGRAPH_NODE_URL=http://127.0.0.1:9`), the HTTP API on port 8811 with hostile inputs, and two in-process probes of my own (fake node) for the spend cap and caption parsing.

**What earned points**
- One choke point, `buy()` in `src/gateway.ts`, with a ledger row for every outcome (paid, cache, fallback, unavailable) and the reason. This is the best part of the entry and genuinely reusable.
- Honest degradation: with the node unreachable, `daily 3` finished in 5.7 s on Open-Meteo with each row saying "Telegraph ask failed: fetch failed". With the season climate unavailable, the plan refuses to rank (tested by the team and confirmed by reading `plan.ts:146-151`).
- Correct refusals where refusal is right: Tromsø in November ("too cold to establish", earliest window around 2027-05-11), Mildura rain-fed in late spring (nothing viable), Iowa in winter.
- Sensible results in several places: Punjab rabi crops in November; Kansas wheat harvest projected 19 Jun - 3 Jul (real: mid/late June); Punjab wheat export correctly loses to the MSP of Rs 2,585/q; tomato export blocked by shelf life.
- Input validation on the HTTP API is mostly right (lat/lon ranges, ISO codes, unknown crops, 12 MB body cap → 413, wrong methods → 404, JSON-object check). Path traversal attempts (`../`, `%2e%2e`, `..%2f`, `/uploads/..`) all 404. Duplicate concurrent `daily` on one farm: 3 × 409, 1 × 200. All dashboard text goes through `esc()`; I stored `<script>` and `<img onerror>` names and found no unescaped sink.
- Photo classifier works offline on the lab fixtures (5 of 6 confident and correct, apple scab reported as uncertain at 44 %), non-images are refused ("not an image"), and the model card limitation (3/26 on field photos) is disclosed.

**What lost points**
- **No paid request has ever succeeded.** The paid path in `src/telegraph.ts:169-218` (escrow signing, x402 payload, receipt header decoding) has no test at all: the tests replace the whole `Telegraph` class with a fake (`test/sell.test.ts:284`, `test/plan.test.ts:195`), so "the code path is written and unit-tested with a fake client" (EVIDENCE.md) overstates it. Mainnet readiness cannot be credited for an untried payment flow.
- **Spend cap is not safe under concurrency** (defect S1): reproduced 4× overspend.
- **Cross-site requests can spend the wallet** (defect S2).
- **Agronomic and economic errors a domain expert would catch at once** (defects W1-W7): berseem as the top crop in Kansas in November, a Punjab wheat harvest two months early, alphabetical tie-breaks presented as a ranking, a negated caption turned into a diagnosis, soybean markets that leave out China, netbacks that ignore inland haul and treat FOB prices as destination prices.
- **Operational robustness:** `database is locked` crashes when two processes write (no `busy_timeout`); a plan can take 4-6 min because SoilGrids retries 5 points × 4 attempts × 45 s; the server's daily job runs up to 6-10 times a UTC day for western-hemisphere farms; the "paying off" flag is sticky for the life of the server.

### 2.2 Commercial viability: 8/25

- **Buyer and problem.** The README never names who pays or how much. The mission names three buyers (gold mines, cattle farmers, corn growers) and wants "site-level decisions priced per request: days-to-impact, weeks of carrying capacity left, and yield forecasts published against the official number". CropCycle is a generic "which crop to sow, then where to export" assistant. It is closest to nothing on the list: it has no yield forecast, no destocking clock, no input-procurement timing, no comparison with an official number. For the one named buyer it could serve (corn growers), the Iowa demo farm gets "no crop recommended" and a sell ranking where all markets share the same CBOT/FOB price.
- **Is the pain real and is the result useful?** Crop choice from climate normals plus ECOCROP ranges is a well-known, free capability (FAO ECOCROP, national extension calendars). The outputs I checked are not yet trustworthy enough to act on (defects W1-W7), and the photo path is admitted to be 3/26 on field photos. A farmer or agronomist would not pay for the plan as it stands.
- **Unit economics.** At $0.01 per ask, a full cycle is about 30 asks (~$0.30), so cost is not the problem. The problem is the reverse: almost every number that drives a decision comes from a free API (Open-Meteo normals, SoilGrids, IMF prices, open.er-api FX, a distance formula), and the Telegraph answers that would be used are either cross-checked against that same free source (temperature, FX) and therefore redundant, or soft text that only moves a score by a few keyword points (pest news, satellite text, outlook). Port congestion and delay risk are the only values with no free equivalent, and the live SHIP_RATE_ETA miners are parcel tariffs, FAA and METAR feeds, not ocean freight. There is no argument in the docs for why a buyer should pay Telegraph rather than call Open-Meteo directly.
- **Path to a pilot (missing):** a named buyer type with a willingness-to-pay figure; one decision that is clearly better with paid data (e.g. a corn yield forecast published against USDA/NASS or a carrying-capacity clock); validated outputs against local calendars; a price per farm per season.
- Credit given for: clear rule-based decisions that a reviewer can audit, a careful honest assumptions list in every report, low and capped cost, and a sell stage that does compare against a real domestic floor (India MSP).

### 2.3 Genuine independent adoption and retention: 0/10

No users, no third-party integrations, no independently funded activity. All 97 team ledger rows are from 2026-11-12 between 00:28 and 05:31 UTC, by the team's own wallet. New apps are "scored on the evidence they actually have": there is none yet.

### 2.4 Telegraph network integration and usage quality: 2/5

- Verified on the node: 199 evaluation rows from the team wallet, all `eligible` (`GET /api/evalpool/submissions/mine?submitter=0x87ec…`), and STORM_ALERT_GENERAL's pool is at 126 rows / 2 submitters (5 needed), exactly as EVIDENCE.md says. That is a real, honest network contribution.
- Free discovery and quoting work and validate parameters (`quote STORM_ALERT_GENERAL … window_hours 9999` → "window_hours: 9999 is outside 1 to 240").
- The client follows the documented protocol: 402 challenge, escrow `X-PAYMENT` with the node's message template, x402 `PAYMENT-SIGNATURE`, receipt from `X-TELEGRAPH-RECEIPT` / `X-PAYMENT-RESPONSE`, `field_status` checked per needed field, `signal_hash` stored. Live intent names (`_GENERAL`) are used.
- Lost: 0 paid asks, 0 receipts, 0 signal hashes. The ledger also records "quotes" for four intents that do not exist (`SOIL_PROPERTY_LOOKUP`, `SEASONAL_CLIMATE_NORMAL`, `WEATHER_DAILY_DETAIL`, `WEATHER_HISTORY_DAILY`); every one of those "quotes" fails, so they add noise rather than evidence. Uploaded photos can never reach Telegraph (local files need a public URL), and the two no-schema intents (AIR_QUALITY, IMAGE_CAPTIONING) can never pass the field check, as the team itself notes.

### 2.5 Reproducibility, demo/tutorial, verifiable proof: 2/5

- From a clean start, README steps work: `npm install` (already done), `farm demo`, `plan 1`, `npm test`, tutorial steps 1, 2 and 6 behaved as written except where noted below.
- Lost: no demo video; no public repo (the folder is not a git repository); nothing to verify on-chain or on the node because nothing was paid; tutorial step "Set `MAX_SPEND_USD=0.02` … after two asks the cap is reached" is false for `plan` (up to 8 asks in flight); step 4-5 cannot be reproduced without funds; a single plan took 4 min 20 s to 6 min 18 s in my runs (Mildura 338 s, Kumasi 377 s), which a reviewer will read as a hang; `npm run cc -- evidence` with no argument overwrites the team's own `evidence/ledger.json`.

### 2.6 Organic growth, education, developer activation: 3/20

| Sub-criterion | Max | Score | Why |
|---|---:|---:|---|
| Content and education | 5 | 2 | TUTORIAL.md explains Telegraph's role well (+1, not public so not the full 2); honest limitations in README and EVIDENCE (+1). No public explanation or demo (0/2). |
| Ease of adoption | 5 | 1 | Prerequisites and examples exist locally (+1); no repo, endpoint or sample another developer can reach (0/2); troubleshooting/cost notes exist but are incomplete (banner and funding steps, see D-docs) (0/1). |
| Organic distribution | 5 | 0 | No public updates on any date. |
| Community growth and activation | 5 | 0 | No invitation, no independent developer action. |

## 3. Defects found (most severe first)

### 3.1 Security

**S1. MAX_SPEND_USD is not enforced for parallel asks (overspend by the degree of concurrency).**
- Repro: `/tmp/.../scratchpad/js/race.mts` (reproduced below in essence): construct `new Telegraph("http://fake", <random key>, "escrow", 0.02)` against a fake node that answers 402 then 200, and fire 8 `ask()` calls with `Promise.all`. Result: `cap $0.02; parallel asks: 8 fulfilled: 8 payments signed+sent: 8 spentUsd: 0.08`. Sequential: 2 payments, $0.02.
- Cause: `src/telegraph.ts:179` checks `spentUusdc + amount` before paying, but `spentUusdc` is only increased in `finish()` (`telegraph.ts:212`) after the paid response. `runPlan` fires 8 `buy()` calls at once (`src/stages/plan.ts:246`), `runSell` up to 4 (`sell.ts:65`), and the server runs different farms and stages concurrently.
- Should: reserve the amount synchronously before signing (`spentUusdc += amount` before the await, release on failure), so the cap is a hard ceiling.

**S2. The local API accepts cross-site and DNS-rebinding requests, so any web page the user visits can make the agent spend.**
- Repro: `curl -X POST http://127.0.0.1:8811/api/farms -H "Origin: http://evil.example" -H "Host: evil.example:8811" -H "Content-Type: text/plain" -d '{"name":"csrf",...}'` → 200, farm created. The same simple request works for `POST /api/farms/:id/plan|daily|sell`, which pay Telegraph when funded.
- Cause: `src/server.ts:190-200` parses any body as JSON regardless of `Content-Type` (so a no-preflight `text/plain` form post works), and `server.ts:202-217` checks neither `Origin` nor `Host`. Binding to 127.0.0.1 (`server.ts:238`) does not stop browser-originated requests.
- Should: require `Content-Type: application/json` on POST, reject any `Origin` that is not the dashboard's own, check `Host` against `localhost:<port>`/`127.0.0.1:<port>`, and ideally require a per-start random token in a header.

**S3. Server fetches arbitrary https URLs for photos (minor SSRF) and publishes them.**
- Repro: `POST /api/farms/2/photo` with `{"image_url":"https://127.0.0.1:8811/api/status"}` or `https://10.255.255.1/x.jpg` → server makes the request (10 s hang for the latter). Redirects are followed (`src/vision/image.ts:17`), so an https URL can bounce to http/internal hosts. When funded, the URL is also sent in a public Telegraph query.
- Should: refuse private/loopback addresses after DNS resolution, disable redirects or re-check them, and warn that the URL becomes public.

**S4. Spending state is sticky for the life of the server.** Once one ask returns 402 or the cap is hit, `payingOff` (`src/gateway.ts:56,138`) is never cleared, so after the wallet is funded the running dashboard still says "wallet has no test USDC" and never pays until restart; and once the lifetime cap ($1 default) is reached, the hourly daily job silently stops paying forever. The cap is per process lifetime, not per day or per run as the docs say ("limits what one run can pay").

### 3.2 Wrong or misleading output

**W1. Wheat growth stage and harvest date are badly wrong for Punjab.**
- Repro: `farm sow 1 wheat 2026-10-20` then `daily 1`. Output: `wheat: day 23, 569 of 1800 degree days, stage "Stem elongation", harvest about 2027-02-14`.
- Real: 23 days after sowing, Punjab wheat is at crown-root initiation / early tillering; an Oct-20 sowing is harvested in early-mid April, not mid-February. A farmer would dismiss the tool on this line.
- Cause: a spring-wheat GDD total (1800 °C·d, base 0, `src/data/crops.json` wheat) and fixed GDD fractions for stages (`stages[].gdd_fraction`), with no photoperiod or vernalisation term, applied to winter-sown subtropical wheat (`src/stages/monitor.ts:289-306`, `src/engine/gdd.ts`). The plan stage's own estimate for a Nov-12 sowing (harvest 18 Mar-1 Apr, 126 days) is also early and inconsistent with the daily stage.
- Should: use crop/region-specific thermal times or a photoperiod-adjusted model, and validate against at least two crop calendars per demo region before publishing a date.

**W2. Kansas in November: "best fit is Berseem clover".**
- Repro: `farm add "Kansas" 38.84 -99.33 US USD --location "Hays, Kansas, USA" --previous sorghum --irrigated no`, `plan <id>`. Output: berseem 56.6, barley 44.2, wheat 34.3.
- Real: berseem (Egyptian clover) is a subtropical winter annual that does not survive a Kansas winter; Hays is in the hard-red-winter-wheat belt. Cause: berseem is `frost_tolerant: true` with `temp_abs_min 3` and the only winter-hardiness test is a coldest-fortnight Tmin below -8 °C (`src/engine/cropScore.ts:46,397`), which a Kansas 5-year average does not trip. Also lentil is marked frost-sensitive (`frost_tolerant: false`), which is wrong for winter lentil.
- Should: add a per-crop winter-hardiness limit (minimum survivable temperature) to the rule DB.

**W3. Ties are broken alphabetically and presented as a ranking; scores saturate at 100 in warm climates.**
- Repro: `plan` for Sorriso, MT (farm above, `--previous soybean --irrigated no`). Summary: "the best fit is Maize (corn) (score 100/100), followed by Pearl millet (100) and Sorghum (100)", then chili 99.6, sweet potato, cotton, cassava, onion. Soybean, the dominant November crop in Sorriso, is 18th (82.8) and not shown.
- Cause: `rankCrops` sorts by score then name (`cropScore.ts:557`), and with temperature and rain both in range almost every warm-season crop scores 100. There is no yield, market or farming-system factor.
- Should: say "equally suitable" when scores tie, and add at least one discriminating factor (typical yield × price, or a regional crop-calendar prior).

**W4. A negated caption becomes a confident diagnosis with fungicide advice.**
- Repro (`scratchpad/js/neg.mts`): caption "This tomato leaf looks healthy and green, with no signs of tomato late blight or any other disease." → `status: confident, healthy: false, top: Tomato late blight 0.6`, chemical remedy "Protectant fungicides such as mancozeb or chlorothalonil…". Same for "There is no tomato early blight."
- Cause: `scoreText` (`src/vision/match.ts:92-132`) has no negation handling, and `readTextLabels` treats a keyword score ≥ 0.5 as a confident disease (`src/vision/index.ts:83-87`). This is the path a paid IMAGE_CAPTIONING answer takes, i.e. text written by an untrusted miner.
- Should: skip negated sentences (the plan's keyword rules already do this, `cropScore.ts:283`), and never mark a caption-only reading as "confident".

**W5. Export market list leaves out the main buyer; ranking is just "nearest port".**
- Repro: `sell 4 soybean 1500000` (Sorriso). Markets priced: Durban, Manzanillo, Valencia, Mombasa, Genoa. Shanghai is in `markets.json` for soybean but is never priced. China takes roughly 70 % of Brazil's soybean exports.
- Cause: `selectMarkets` keeps the 5 nearest ports (`src/stages/sell.ts:266-279`, `DEFAULT_MAX_MARKETS = 5`). With the fallback price (one world benchmark for every market) the ranking is then purely by freight distance, so it always recommends the nearest port.
- Should: rank candidate markets by import volume for the crop (FAOSTAT/UN Comtrade) before distance, or price all of them.

**W6. The netback model double-counts and under-counts costs.**
- The "destination price" fallback is often an origin export price: "Maize, US No.2 Yellow, FOB Gulf", "Sorghum … FOB Gulf", "Wheat … Kansas City", "Soybeans … CBOT" (`src/fallback/prices.ts:46-73`). Subtracting ocean freight from an FOB/US-inland price and calling it the netback at a destination is wrong in kind, not just in size.
- No inland haul from farm to port: handling is a flat 0.025 USD/kg for bulk (`src/engine/netback.ts:295-300`). Sorriso → Santos is ~2,000 km by road (typically USD 60-90/t, more than the ocean leg the model prices at USD 53/t); Iowa → New Orleans similar. Netbacks for inland farms are overstated by 15-25 %.
- The recommendation text then prints figures such as "total 3,056,909 BRL" with no uncertainty beyond a general assumptions list.

**W7. Over-alerting in the tropical wet season; two different storm formulas for the same intent.**
- Repro: `plan` for Sorriso → "Storm risk HIGH in the next 10 days (11-13, 11-14, 11-15, 11-17, 11-20) … do not sow or spray on those days", and sowing delayed to 21 Nov; `daily` for Sorriso → "[warning] storm: Storm risk HIGH … Bring harvest and equipment under cover". 30-40 mm days and thunder codes are normal in Mato Grosso in November; this is alert fatigue in the middle of the planting window.
- Plan uses a per-day formula (rain 10→70 mm/day, `src/fallback/weather.ts:107-114`), daily uses a 72-h total (20→100 mm, `src/fallback/current.ts:101-117`); both are labelled STORM_ALERT_GENERAL.
- Should: scale thresholds by local climatology (e.g. percentile of the 5-year normals the app already fetches).

**W8. Invalid or impossible sowing dates produce confident nonsense.**
- `farm sow 4 soybean 2026-02-30` (CLI) and `POST /api/farms/1/sow {"sown_on":"2026-02-31"}` (API) are accepted and stored verbatim. `daily 4` then reports `soybean: day 255, 16 of 1400 degree days, stage "Emergence", harvest about 2027-02-12`, because the history backfill failed (Open-Meteo 400) and "missing days count as zero". The stage and harvest date are shown as facts; the warning is only in `notes`. CLI also accepts `2030-01-01` and `2026-13-45` (`src/cli.ts:284-285`); API accepts `1800-01-01`.
- Should: validate real calendar dates (round-trip through `Date`), refuse future dates in the CLI too, and withhold stage/harvest when fewer than ~80 % of days are covered.

**W9. Silent substitution of an invalid season start.** `plan 1 --start garbage` and `POST /api/farms/1/plan {"season_start":"2026-99-99"}` both silently plan from today (`src/stages/plan.ts:39`; server regex at `server.ts:98` does not check the date is real). Should be a 400 / error. `plan 1 --start 1900-01-01` is accepted and ends with "the season climate data could not be fetched … run the plan again in a few minutes", which is wrong advice: the archive starts in 1940, so retrying can never work.

**W10. Plans default to "irrigation unknown" and then recommend thirsty crops at the start of a dry season.** API farm at 10 N 10 E (northern Nigeria, start of dry season), irrigation not given: "best fit is Sugarcane (score 69/100), followed by Potato and Cassava". Kumasi, declared rain-fed, 12 Nov (Harmattan dry season starting): cassava 100, turmeric 99.3, ginger 84 sown now. The rain deficit is only a ≤12-point penalty when irrigation is unknown (`cropScore.ts:44,435`). Should ask for irrigation on farm creation, or default to rain-fed.

**W12. A farm in the open ocean gets a crop plan.**
- Repro: `farm add "Pacific" 0 -140 XX USD --location "Pacific Ocean"`, `plan <id>`. Output: "For Pacific Ocean, sowing from 2026-11-12, the best fit is Cassava (score 62.7/100), followed by Ginger (61.5) and Pigeon pea (61.5)". SoilGrids returned no data (soil factor silently dropped) and Open-Meteo returns sea-surface weather, so nothing stops it. Country `XX` was also accepted by the CLI.
- Should: treat "SoilGrids has no data within 2 km" plus a land-mask check (or reverse geocoding) as "not farmland" and refuse.
- (The North Pole farm was correctly refused: "too cold to establish", Tmin -25.5 C.)

**W11. Photo self-check list is unrelated to the farm.** On a farm with no crop, a failed photo lists the first 12 rules in the DB (all tomato and potato) as "known problems" (`src/stages/monitor.ts:432`). Seen on the Nakuru maize farm.

### 3.3 Crash and robustness

**R1. `database is locked` when two processes write at once.** Running several CLI commands in parallel on one DB: 4 of 11 exited with `error: database is locked`. The same will happen when the server's hourly job and a CLI `daily`/`cycle` overlap. Cause: no `busy_timeout` (`src/db.ts:17`). Fix: `PRAGMA busy_timeout = 5000`.

**R2. Plan latency of 4-6 minutes when SoilGrids is slow.** Measured: Punjab 260 s, Mildura 338 s, Kumasi 377 s, Pole 409 s, Pacific 438 s, Punjab-1900 470 s (Kansas 23 s, Tromsø 99 s, Sorriso 110 s when SoilGrids answered). `soilGrids` tries 5 points (`src/fallback/soil.ts:87-101`), each through `getJson` with 3 retries and a 45 s timeout (`weather.ts:14-29`), worst case about 16 minutes, and the whole plan awaits it. The dashboard shows only "Working…". Fix: one overall deadline (e.g. 20 s) for soil, then proceed without it.

**R3. The server's daily job compares a UTC date with a farm-local date.** `dailyTick` checks `weather_log` for `new Date().toISOString().slice(0,10)` (`src/server.ts:222-224`) while `runDaily` writes the farm-local date from longitude (`monitor.ts:62,479`). For a farm at lon -93 (Iowa) the check misses for the first ~6 UTC hours of every day, so the job runs every hour in that window (up to 10 times for Hawaii-like longitudes). Cached paid answers soften the cost, but untrusted paid answers and every quote are repeated.

**R4. Small API errors return 500 with internal messages.** `GET /api/ledger?limit=abc` → 500 `datatype mismatch` (`server.ts:150`, `NaN` passed to SQLite). `GET /api/signal/0xdeadbeef` → 500 (should be 404). `POST /api/farms` with `"lat":"","lon":""` creates a farm at 0,0 in the Gulf of Guinea (`Number("") === 0`, `server.ts:56-57`).

**R5. CLI `farm add` validates almost nothing** (`src/cli.ts:260-275`): `--area abc` crashes with the raw SQLite message `NOT NULL constraint failed: farms.area_ha`; `--area -5`, `--previous unicorn`, country `Nigeria`, currency `naira` and country `XX` are all stored. The server validates these; the CLI that the README leads with does not. `sell 1 wheat 1e12` (a billion tonnes) is accepted and prints totals of 1.58e13 INR.

**R6. `cycle` ignores its own plan's advice.** It sows `plan.main[0]` "today" (UTC date, `cli.ts:156`) even when the plan says "Sowing now is not advisable" (fewer than 3 viable crops) or the crop's sow window is delayed by storm/frost, and it does not record the previous crop (unlike `farm sow`).

### 3.4 Docs do not match behaviour

- **D1.** TUTORIAL step 6: "Set `MAX_SPEND_USD=0.02` and run `cycle`: after two asks the cap is reached" — false, up to 8 asks are paid concurrently in `plan` (S1).
- **D2.** EVIDENCE.md: "The code path is written and unit-tested with a fake client" — the fake replaces `Telegraph` entirely; `ask()`, escrow signing, x402 and receipt parsing are untested.
- **D3.** DECISIONS D6: "No build step and no native modules" — `onnxruntime-node` and `sharp` are native modules (`package.json`).
- **D4.** Dashboard banner and README: "Fund the wallet (`npm run cc -- wallet mint 10`) and the same buttons pay Telegraph" — minting needs Sepolia ETH first, and a running server will not start paying until restarted (S4).
- **D5.** README "Spend cap … limits what one run can pay": in the server it is a lifetime cap for the process.
- **D6.** README "Run it in five minutes": the first `plan` took over 4 minutes on its own in my run.
- **D7.** `evidence [file]` defaults to `evidence/ledger.json`, the team's committed evidence file; a reviewer following the tutorial overwrites it with their own ledger. Not mentioned.
- **D8.** README: "It never invents a number" — the daily stage prints a growth stage and harvest date computed from 1 day of data out of 256 (W8), and the sell stage prints a netback with an FOB price as the destination price (W6). Not invented, but presented with more confidence than the inputs allow.

## 4. Prioritised improvements (points gained per unit of effort)

| # | Improvement | Criterion | Points (judgement) | Who |
|---|---|---|---:|---|
| 1 | **Fund the wallet and make real paid asks**: Sepolia ETH dust → `wallet mint` → `deposit`, then `cycle` on 2-3 farms; record `signal_hash`, `receipt_hash`, epoch, Merkle proof in EVIDENCE.md. Without this the entry is not eligible at all. | Hard requirement; Tech +3, Integration +2, Repro +1 | gate + ~6 | Human (funding), then agent |
| 2 | Publish the repo (public GitHub), star the bounties repo, add a 2-5 min demo video following the suggested flow (problem → request → evidence → cost → result → how to try). | Repro +2, Growth +4 | ~6 | Human |
| 3 | Post 3+ dated public updates (X with `@Telegraphprotoc`, Discord), one technical write-up of the `buy()` pattern, and an explicit invitation for another developer to reproduce a paid request. | Growth +5-7 | ~6 | Human |
| 4 | Fix the spend cap (reserve before signing), add CSRF/Origin/Host/content-type checks and a startup token on the API, clear `payingOff` on a timer or when the balance changes. Add tests that drive the real `Telegraph` class against a fake node (escrow, x402, receipt decode, cap under concurrency). | Tech +3 | ~3 | Agent, now |
| 5 | Fix the agronomy that a judge will check first: wheat thermal time / stage model for winter-sown crops, winter-hardiness limits (berseem, lentil), tie handling and a discriminating factor (yield × price or regional calendar), negation in caption matching, climatology-scaled storm thresholds. Validate each demo farm against a published crop calendar and put the comparison in EVIDENCE.md. | Tech +3, Commercial +2 | ~5 | Agent, now (plus a human agronomist sanity check if possible) |
| 6 | Re-centre on one mission example build with a named buyer, e.g. "Beating the official estimate" for corn growers (county yield forecast vs USDA NASS, using GDD the app already computes) or the cattle "destocking clock". State who pays, how much per site per season, and which Telegraph intents are essential (not cross-checked against a free copy). | Commercial +6-8 | ~7 | Agent (design/docs) + human (buyer conversations) |
| 7 | Sell stage: rank markets by import volume (include Shanghai for soy), add inland farm-to-port haul, stop treating FOB/US-inland prices as destination prices (or label the result "FOB-parity", not netback). | Tech +1, Commercial +1 | ~2 | Agent, now |
| 8 | Robustness: `PRAGMA busy_timeout`, a 20 s total deadline for SoilGrids, UTC/local date fix in `dailyTick`, strict date validation (CLI and API), CLI `farm add` validation, 4xx instead of 500 for bad `limit`/unknown signal, empty-string lat/lon rejected. | Tech +1-2 | ~2 | Agent, now |
| 9 | Docs: correct D1-D8; make `evidence` write to a timestamped file; add a troubleshooting section (SoilGrids slowness, funding needs ETH first, restart after funding, `database is locked`). | Repro +1, Growth +1 | ~2 | Agent, now |
| 10 | Get one independent developer to run the tutorial and make a paid request with their own wallet; get 2-3 real farmers/agronomists to try a plan and record their feedback. | Adoption +2-4, Growth +2-4 | ~5 | Human |

Realistic ceiling if items 1-9 are done well before 1 December: about 55-62. Reaching 70 requires items 6 and 10 (a credible buyer story and some real outside use), not just code.

## 5. What I could not verify

- The paid path end to end (escrow signing accepted by the node, x402 settlement, receipt header contents, Merkle proof): the wallet is unfunded and I was told not to fund it. My fake-node probe only shows the client produces and sends payloads.
- Whether a paid miner answer for any of the used intents passes the field and sanity checks in practice (quality of WEB_SEARCH price parsing, SHIP_RATE_ETA, LIVE_PORT_CONGESTION on real answers).
- Whether the bounties repo has been starred, and the team's registration on the H2 site.
- The dashboard in a real browser (I exercised its API and read its rendering code; I did not click through it).
- Photo accuracy on field photos (the team's 3/26 claim; the 26 photos are not in the repo).
- The 2099, 2026-02-30, Iowa-April and Kansas-October `--start` runs: they ran concurrently on one DB and died with `database is locked` (R1), so I have no result for them. The pole, ocean and 1900 runs finished on separate DB copies and are reported above.

## 6. Housekeeping

Judge databases (`data/judge*.db*`) and the one test photo I uploaded through the API (`data/uploads/farm2-…jpg`, plus the `data/uploads` folder it created) were deleted. The judge server on port 8811 was stopped. Opening the team's `data/cropcycle.db` read-only (to count ledger rows) left an empty `cropcycle.db-wal` and a `cropcycle.db-shm`; these are normal SQLite side files and harmless. No other project file was changed. Probe scripts are in the session scratchpad, not in the repo.
